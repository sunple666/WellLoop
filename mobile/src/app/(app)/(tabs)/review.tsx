/**
 * B3/B4 复盘、障碍纠正、调整与问责（任务 B04）。
 *
 * 关键规则（分工说明 B3/B4、系统设计说明书 5.3/5.7/5.8）：
 * - 事实（统计）、假设（agent/规则解释）、建议分层展示；raw_stats 仅用于降级。
 * - 0 条显示无数据；1–2 条只展示观察；≥3 条不同实例才展示可纠正的障碍假设。
 * - 模型失败仍显示统计；纠正后依赖旧解释的草案失效（由服务端保证）。
 * - 至少两个调整选项，展示当前值/建议值/依据/风险；修改后重新预览校验。
 * - 关闭/取消不等于正式拒绝或保持；稍后不改计划、不算正式决定、不阻塞记录。
 * - 问责在阈值触发后下次进入页面且无其他操作时展示；同问题合并问责与周复盘。
 */
import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Text, TextInput, View } from 'react-native';
import { normalizeReview } from '../../../features/b/review';
import { ProgressRing } from '../../../components/Illustration';
import { colors, ui } from '../../../components/ui';
import type { AdjustmentPreviewView, PlanTemplate, ReasonCode, WeekStats } from '@wellloop/contracts/types';
import {
  ApiError,
  confirmBarriers,
  deferEvent,
  fetchAdjustments,
  fetchEvents, reportEventFeedback,
  fetchReview,
  previewAdjustment,
  getOrCreateRequestId,
  isDemoMode,
  clearRequestId,
  resolveEvent,
  submitDecision,
} from '../../../features/b/api';
import {
  Button,
  Card,
  ChoiceGroup,
  KeyValue,
  Screen,
  SectionTitle,
  StateLine,
  statusIcon,
} from '../../../features/b/components/ui';
import {
  hasChoices, previewSchedule,
  hasCorrectableHypothesis,
  sampleTier,
  type SampleTier,
} from '../../../features/b/rules';
import type {
  AdjustmentOptionView,
  BarrierConfirmPayload,
  EventView,
  ReviewView,
} from '../../../features/b/viewmodels';
import {
  eventStatusLabels,
  outputSourceLabels,
  reasonCodeLabels,
} from '../../../features/b/viewmodels';

const REASON_CODES: ReasonCode[] = ['time_conflict', 'too_tired', 'forgot', 'unsuitable', 'other'];
const ADJUSTMENT_SCOPE = 'adjustment-decision';

function WeekChart({ stats }: { stats: WeekStats }) {
  const { completionRate, validRecordCount, completedCount, dueCount, reasonCounts } = stats;
  const total = reasonCounts.reduce((sum, reason) => sum + reason.count, 0);
  return <>
    <View style={[ui.row, { backgroundColor: colors.primary, borderRadius: 22, padding: 20, gap: 16 }]}>
      <ProgressRing value={completionRate} size={102} label={completionRate === null ? '暂无到期行动' : '完成率 ' + Math.round(completionRate*100)+'%'} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={{ color: colors.lime, fontWeight: '600', fontSize: 15 }}>本周完成率</Text>
        <Text style={{ color: '#FFF', fontSize: 21, fontWeight: '800' }}>{dueCount ? '完成 ' + completedCount + ' / ' + dueCount + ' 项' : '暂无到期行动'}</Text>
        <Text style={{ color: '#F1F8EA', lineHeight: 21 }}>已记录 {validRecordCount} 项行动</Text>
      </View>
    </View>
    <Card title="已到期行动">
      <View style={{ flexDirection: 'row', height: 16, backgroundColor: '#EDF0EA', borderRadius: 8, overflow: 'hidden' }}>
        {!!dueCount && <>
          <View style={{ backgroundColor: colors.primary, flex: completedCount }} />
          <View style={{ backgroundColor: '#ECB763', flex: dueCount - completedCount }} />
        </>}
      </View>
      <View style={[ui.row, { flexWrap: 'wrap' }]}>
        <Text style={ui.copy}><Text style={{ color: colors.primary }}>● </Text> 已完成 {completedCount}</Text>
        <Text style={ui.copy}><Text style={{ color: '#96600B' }}>◆ </Text> 未完成 {dueCount - completedCount}</Text>
      </View>
      <Text style={ui.copy}>完成率只统计已到期的行动。提前完成的行动会在到期后计入。</Text>
    </Card>
    {total > 0 && <Card title="跳过原因">
      {reasonCounts.map(item => <View key={item.reasonCode} style={{gap: 7}}>
        <KeyValue label={reasonCodeLabels[item.reasonCode] ?? item.reasonCode} value={item.count + ' 次'} />
        <View style={{ height: 9, backgroundColor: '#EDF0EA', borderRadius: 6 }}>
          <View style={{ height: 9, backgroundColor: colors.accent, borderRadius: 6, width: `${100*item.count/total}%` }} />
        </View>
      </View>)}
    </Card>}
  </>;
}

export default function ReviewScreen() {
  const [focused, setFocused] = useState(false);
  const [retry, setRetry] = useState(0);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  return focused ? <ReviewContent key={retry} reload={() => setRetry(n => n + 1)} /> : null;
}

function ReviewContent({ reload }: { reload: () => void }) {
  const router = useRouter();
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [eventError, setEventError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewView | null>(null);
  const [events, setEvents] = useState<EventView[]>([]);
  const [options, setOptions] = useState<AdjustmentOptionView[]>([]);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [reasonCode, setReasonCode] = useState<ReasonCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const statsUnavailable = review?.narrative.some(segment => segment.source === 'raw_stats');
  const [reasons, setReasons] = useState<Record<string, ReasonCode>>({});
  const [decisionReason, setDecisionReason] = useState<ReasonCode | null>(null);
  const [time, setTime] = useState('');
  const [minutes, setMinutes] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [editedTemplates, setEditedTemplates] = useState<PlanTemplate[] | null>(null);
  const [templatePreview, setTemplatePreview] = useState<AdjustmentPreviewView | null>(null);
  const selected = options.find(o => o.id === selectedOption);
  const openEvents = events.filter(event => event.status !== 'resolved');
  const edited = !!(time || minutes);
  const modified = !isDemoMode() && !!selected?.templates && !!editedTemplates &&
    JSON.stringify(editedTemplates) !== JSON.stringify(selected.templates);
  const hasEdit = isDemoMode() ? edited : modified;
  const reasonChoices = REASON_CODES.map(value => ({ value, label: reasonCodeLabels[value] }));
  function select(id: string | null) {
    const option = options.find(o => o.id === id);
    setSelectedOption(id);
    setDecisionReason(null);
    setPreview(null);
    setTemplatePreview(null);
    setEditedTemplates(option?.templates ? option.templates.map(t => ({ ...t, weekdays: [...t.weekdays], source: { ...t.source } })) : null);
    setTime('');
    setMinutes('');
    setError(null);
    setNotice(null);
  }

  useEffect(() => {
    let active = true;
    void fetchEvents().then(items => {
      if (active) { setEvents(items); setEventsLoaded(true); }
    }).catch(() => { if (active) setEventError(true); });
    void fetchReview()
      .then(result => { if (active) setReview(result); })
      .catch(err => { if (active) setError(err instanceof Error ? err.message : '复盘加载失败'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!eventsLoaded) return;
    const unseen = events.filter(event => event.status !== 'resolved' && !event.prompted);
    if (!unseen.length) return;
    let active = true;
    void Promise.all(unseen.map(event =>
      reportEventFeedback(event.id, { displayed: true }).catch(() => {}),
    )).then(() => {
      if (active) {
        setEvents(previous => previous.map(event =>
          unseen.some(item => item.id === event.id) ? { ...event, prompted: true } : event,
        ));
      }
    });
    return () => { active = false; };
  }, [eventsLoaded, events]);

  const tier: SampleTier = review ? sampleTier(review.stats.validRecordCount) : 'none';
  const canCorrect = review ? hasCorrectableHypothesis(review) : false;


  async function handleDefer(event: EventView) {
    setError(null);
    setBusy(true);
    setNotice(null);
    try {
      const updated = await deferEvent(event.id);
      void reportEventFeedback(event.id, { displayed: true, response: 'deferred' }).catch(() => {});
      setEvents((previous) => previous.map((item) => (item.id === event.id ? updated : item)));
      setNotice('已稍后处理：待办保留，计划未改变，计数未重置，不阻塞记录');
    } catch (e) {
      setError(e instanceof Error ? e.message : '稍后操作失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleResolve(event: EventView, decision: 'adjust' | 'pause' | 'keep') {
    setError(null);
    setBusy(true);
    setNotice(null);
    try {
      const reasonCode = decision === 'keep' ? reasons[event.id] : null;
      if (decision === 'keep' && !reasonCode) return setError('请先选择保持计划的原因');
      const updated = await resolveEvent(event.id, { decision, reasonCode });
      void reportEventFeedback(event.id, { displayed: true, response: 'accepted' }).catch(() => {});
      setEvents((previous) => previous.map((item) => (item.id === event.id ? updated : item)));
      if (decision === 'pause') {
        setNotice('已处理暂停请求');
      } else if (decision === 'adjust') {
        setNotice('已记录调整意向，计划尚未改变。方案可用后需另行确认。');
      } else {
        setNotice('已记录保持原计划及原因');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '处理失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmBarrier() {
    if (!review?.analysisId || !canCorrect) return;
    const payload: BarrierConfirmPayload = {
      analysisId: review.analysisId,
      reasonCode,
      isCorrection: reasonCode !== null,
      note: reasonCode ? reasonCodeLabels[reasonCode] : undefined,
    };
    setError(null);
    setBusy(true);
    setNotice(null);
    try {
      const updated = await confirmBarriers(payload);
      select(null);
      setOptions([]);
      if (updated.analysisId !== review.analysisId || !updated.confirmedSummary ||
          updated.stats.weekStart !== review.stats.weekStart || updated.stats.validRecordCount < 3) {
        throw new Error('确认结果已变化，请重新加载复盘。');
      }
      setReview(normalizeReview(updated, updated.stats));
      setReasonCode(null);
      setNotice('障碍摘要已保存；依赖旧解释的草案将由服务端失效，请重新生成调整方案');
    } catch (e) {
      setError(e instanceof Error ? e.message : '障碍确认失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadAdjustments() {
    setError(null);
    setBusy(true);
    setNotice(null);
    try {
      select(null);
      setOptions([]);
      if (!review || tier !== 'analysis') return;
      const loaded = await fetchAdjustments();
      if (hasChoices(loaded)) setOptions(loaded);
      else setNotice('暂时没有两个不同的方案可供比较，请稍后重试。');
    } catch (e) {
      setError(e instanceof Error ? e.message : '方案生成失败');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    if (busy) return;
    if (!isDemoMode()) {
      if (!editedTemplates) return;
      setBusy(true);
      setError(null);
      try {
        const result = await previewAdjustment(editedTemplates);
        setTemplatePreview(result);
        if (!result.valid) setError(result.invalidReason ?? '修改后的方案未通过校验');
      } catch (e) {
        setTemplatePreview(null);
        setError(e instanceof Error ? e.message : '方案预览失败');
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!selected) return;
    const value = previewSchedule(time, minutes);
    setPreview(value);
    setError(value ? null : '请输入 HH:mm 和正整数分钟，结束时间不能跨日。');
  }

  async function handleDecision(decision: 'accept' | 'modify' | 'reject' | 'keep') {
    if (!selectedOption) {
      setError('请先选择一个方案');
      return;
    }
    const option = options.find((item) => item.id === selectedOption);
    if (!option) return;
    if ((decision === 'accept' || decision === 'modify') && !option.valid) {
      setError('该方案未通过校验，请重新生成');
      return;
    }
    if (busy || !hasChoices(options)) return;
    if (decision === 'modify' && isDemoMode() && (!preview || preview !== previewSchedule(time, minutes))) return;
    if (decision === 'modify' && !isDemoMode() && (!modified || !templatePreview?.valid)) return;
    if (decision === 'accept' && hasEdit) return;
    const reasonCode = decision === 'keep' || decision === 'reject' ? decisionReason : null;
    if ((decision === 'keep' || decision === 'reject') && !reasonCode) return setError('请先选择原因');
    const revised = decision === 'modify' ? (isDemoMode() ? { time, minutes: Number(minutes) } : editedTemplates) : undefined;
    const scope = JSON.stringify([ADJUSTMENT_SCOPE, option.id, decision, reasonCode, revised]);
    const id = getOrCreateRequestId(scope);
    setError(null);
    setBusy(true);
    setNotice(null);
    try {
      await submitDecision({ requestId: id, optionId: option.id, decision, reasonCode, revised });
      clearRequestId(scope);
      select(null);
      setOptions([]);
      setNotice(isDemoMode() ? '演示完成，实际计划未更改。' :
        reasonCode ? '已记录决定，保留原计划。' : '调整已确认，可前往今日查看最新计划。');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NETWORK_ERROR') {
        setNotice(`结果未知：请稍后用 requestId=${id} 查询，不要重新提交新请求`);
      } else {
        setError(e instanceof Error ? e.message : '决定提交失败，草案已保留');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title="本周复盘"
      subtitle={review ? '本周从 ' + review.stats.weekStart + ' 开始 · ' + review.stats.timezone : undefined}
      demo={isDemoMode()}
      loading={loading}
      error={error}
      onRetry={review || busy ? undefined : reload}
    >
      {review ? (
        <>
          <WeekChart stats={review.stats} />
          {tier === 'none' && <Card title="本周还没有记录">
            <Text style={ui.copy}>完成、推迟或跳过一项行动后，就能在这里看到记录。</Text>
            <Button label="查看今日行动" onPress={() => router.navigate('/')} />
          </Card>}
          {statsUnavailable && tier !== 'none' && <>
            <Text style={ui.copy}>以上为已同步记录的统计。本次未能获取智能解读。</Text>
            <Button label="重新加载复盘" variant="secondary" disabled={busy} onPress={reload} />
          </>}
          {tier === 'observation' ? (
            <StateLine
              tone="info"
              icon={statusIcon.info ?? 'i'}
              text={`仅 ${review.stats.validRecordCount} 条记录，继续记录后再观察规律`}
            />
          ) : null}
          {canCorrect && !statsUnavailable ? (
            <StateLine tone="success" icon={statusIcon.success} text="有效记录达到 3 条，可查看并纠正障碍假设" />
          ) : null}

          {!statsUnavailable && tier === 'analysis' && <Card title="解释与依据（假设，非结论）">
            {review.narrative.filter(s => s.kind !== 'barrier_hypothesis' || (canCorrect && ['agent', 'rule_template'].includes(s.source))).map((segment, index) => (
              <StateLine
                key={segment.id + index}
                tone={segment.source === 'raw_stats' ? 'warning' : 'info'}
                icon={segment.kind === 'barrier_hypothesis' ? '?' : statusIcon.info ?? 'i'}
                text={`[${outputSourceLabels[segment.source] ?? segment.source} / ${segment.kind}] ${segment.text}`}
              />
            ))}
            {review.confirmedSummary ? (
              <KeyValue label="已确认摘要" value={review.confirmedSummary} />
            ) : null}
          </Card>}

          {canCorrect ? (
            <Card title="确认或纠正障碍归因">
              {review.questions.length > 0 ? (
                <>
                  <SectionTitle>澄清问题（最多 2 个）</SectionTitle>
                  {review.questions.map((question, index) => (
                    <StateLine key={index} tone="info" icon="?" text={question} />
                  ))}
                </>
              ) : null}
              <ChoiceGroup
                label="结构化原因（可留空表示确认原解释）"
                options={REASON_CODES.map((code) => ({ value: code, label: reasonCodeLabels[code] ?? code }))}
                value={reasonCode}
                disabled={busy} onChange={value => setReasonCode(value === reasonCode ? null : value)}
              />
              <Button label="保存确认/纠正" onPress={handleConfirmBarrier} loading={busy} />
            </Card>
          ) : null}
        </>
      ) : null}

      {eventError && !selected && <Card title="待办暂时无法加载">
        <Button label="重试加载待办" variant="secondary" disabled={busy}
          onPress={async () => {
            setBusy(true);
            try { setEvents(await fetchEvents()); setEventsLoaded(true); setEventError(false); }
            catch { setEventError(true); }
            finally { setBusy(false); }
          }} />
      </Card>}
      {!edited && !selected && !eventError && eventsLoaded && !openEvents.length &&
        <StateLine tone="info" icon="✓" text="暂无待处理事项" />}
      {!edited && !selected && !eventError && openEvents.length > 0 ? (
        <Card title="支持性问责（稍后处理不阻塞今日计划）">
          {events
            .filter((event) => event.status === 'pending' || event.status === 'deferred')
            .map((event) => (
              <Card key={event.id} title={event.title}>
                <StateLine
                  tone="warning"
                  icon="!"
                  text={`${eventStatusLabels[event.status] ?? event.status} · ${event.detail}`}
                />
                {event.mergedWithWeeklyReview ? (
                  <StateLine tone="info" icon="+" text="已与本周复盘合并，请单独选择本次原因" />
                ) : null}
                <Button
                  disabled={event.status === "deferred"} label={event.status === "deferred" ? "已保留待办" : "稍后处理"}
                  variant="secondary"
                  loading={busy}
                  onPress={() => void handleDefer(event)}
                />
                <Button label="提出调整意向" loading={busy} onPress={() => void handleResolve(event, 'adjust')} />
                <Button label="确认暂停当前计划" variant="secondary" loading={busy} onPress={() => void handleResolve(event, 'pause')} />
                <ChoiceGroup<ReasonCode> label="保持计划的原因" options={reasonChoices}
                  value={reasons[event.id] ?? null} disabled={busy}
                  onChange={value => setReasons(prev => ({ ...prev, [event.id]: value }))} />
                <Button label="保持并说明原因" variant="secondary" loading={busy} onPress={() => void handleResolve(event, 'keep')} />
                <KeyValue label="触发时间" value={event.createdAt} />
              </Card>
            ))}
        </Card>
      ) : null}

      {tier === 'analysis' && !statsUnavailable && <Card title="比较调整方案">
        <Button label="生成调整方案" onPress={handleLoadAdjustments} loading={busy} />
        {options.length > 0 ? (
          <>
            <ChoiceGroup
              label="选择方案"
              options={options.map((option) => ({
                value: option.id,
                label: `${option.title}${option.valid ? '' : '（校验未通过）'}`,
              }))}
              value={selectedOption}
              disabled={busy} onChange={select}
            />
            {options.map((option) => (
              <Card key={option.id} title={option.title}>
                {option.changes.map((change, index) => (
                  <KeyValue
                    key={`${change.field}-${index}`}
                    label={change.field}
                    value={`${change.before} → ${change.after}`}
                  />
                ))}
                <StateLine tone="info" icon="i" text={`依据：${option.rationale}`} />
                {option.risks.map((risk, index) => (
                  <StateLine key={index} tone="warning" icon="!" text={`风险：${risk}`} />
                ))}
                {option.valid ? null : (
                  <StateLine tone="error" icon={statusIcon.error} text={option.invalidReason ?? '方案校验未通过'} />
                )}
              </Card>
            ))}
            {selected && <Card title={'已选 · ' + selected.title}>
              {isDemoMode() ? <>
              <Text style={ui.copy}>可直接确认建议，或输入新的时间和时长后预览。退出不会提交决定。</Text>
              <TextInput style={ui.field} editable={!busy} accessibilityLabel="开始时间" placeholder="开始时间，如 18:30"
                value={time} onChangeText={v => { setTime(v); setPreview(null); setError(null); }} />
              <TextInput style={ui.field} editable={!busy} accessibilityLabel="时长（分钟）" placeholder="时长（分钟）"
                keyboardType="number-pad" value={minutes} onChangeText={v => { setMinutes(v); setPreview(null); setError(null); }} />
              {edited && <Button label="检查并预览" variant="secondary" disabled={busy} onPress={handlePreview} />}
              {preview && <StateLine tone="warning" icon="!" text={'演示预览 ' + preview + '，仅检查时间格式。'} />}
              </> : selected.templates?.length && editedTemplates ? <>
              <Text style={ui.copy}>可直接确认建议，或修改各行动的开始时间和时长，预览通过后再提交。退出不会提交决定。</Text>
              {editedTemplates.map((template, index) => (
                <View key={template.actionId}>
                  <Text style={ui.copy}>{template.title}</Text>
                  <TextInput style={ui.field} editable={!busy} accessibilityLabel={template.title + '开始时间'}
                    placeholder="HH:mm" value={template.startTime}
                    onChangeText={v => {
                      setEditedTemplates(previous => previous?.map((item, i) => i === index ? { ...item, startTime: v } : item) ?? null);
                      setTemplatePreview(null); setError(null);
                    }} />
                  <TextInput style={ui.field} editable={!busy} accessibilityLabel={template.title + '时长（分钟）'}
                    placeholder="分钟" keyboardType="number-pad" value={String(template.durationMinutes)}
                    onChangeText={v => {
                      setEditedTemplates(previous => previous?.map((item, i) => i === index ? { ...item, durationMinutes: Number(v) } : item) ?? null);
                      setTemplatePreview(null); setError(null);
                    }} />
                </View>
              ))}
              {modified && <Button label="检查并预览" variant="secondary" disabled={busy} onPress={handlePreview} />}
              {templatePreview && <StateLine tone={templatePreview.valid ? 'info' : 'warning'} icon={templatePreview.valid ? 'i' : '!'}
                text={templatePreview.valid
                  ? '预览通过' + (templatePreview.changes.length ? '：' + templatePreview.changes.map(change => change.field + ' ' + change.before + ' → ' + change.after).join('；') : '')
                  : (templatePreview.invalidReason ?? '修改后的方案未通过校验')} />}
              </> : <Text style={ui.copy}>请核对变更和风险后确认。当前方案不支持修改，可重新生成方案。</Text>}
              <Button label={(hasEdit ? '确认修改' : '确认接受建议') + (isDemoMode() ? '（演示）' : '')} loading={busy}
                disabled={!selected.valid || (hasEdit && !(isDemoMode() ? preview : templatePreview?.valid))}
                onPress={() => handleDecision(hasEdit ? 'modify' : 'accept')} />
              <Button label="取消选择" variant="secondary" disabled={busy} onPress={() => select(null)} />
              <ChoiceGroup<ReasonCode> label="拒绝或保持的原因" options={reasonChoices} disabled={busy}
                value={decisionReason} onChange={setDecisionReason} />
              <Button label="拒绝方案" variant="secondary" disabled={!decisionReason} loading={busy} onPress={() => handleDecision('reject')} />
              <Button label="保持原计划" variant="secondary" disabled={!decisionReason} loading={busy} onPress={() => handleDecision('keep')} />
            </Card>}
          </>
        ) : null}
      </Card>}

      {notice ? <StateLine tone="info" icon={statusIcon.processing} text={notice} /> : null}
    </Screen>
  );
}
