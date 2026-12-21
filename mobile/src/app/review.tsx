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
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import type { ReasonCode } from '@wellloop/contracts/types';
import {
  ApiError,
  confirmBarriers,
  deferEvent,
  fetchAdjustments,
  fetchEvents,
  fetchReview,
  fetchWeekStats,
  getOrCreateRequestId,
  isDemoMode,
  reportEventFeedback,
  resolveEvent,
  submitDecision,
} from '../features/b/api';
import {
  Button,
  Card,
  ChoiceGroup,
  KeyValue,
  Screen,
  SectionTitle,
  StateLine,
  statusIcon,
} from '../features/b/components/ui';
import {
  formatCompletionRate,
  hasCorrectableHypothesis,
  sampleTier,
  type SampleTier,
} from '../features/b/rules';
import type {
  AdjustmentOptionView,
  BarrierConfirmPayload,
  EventView,
  ReviewView,
} from '../features/b/viewmodels';
import {
  eventStatusLabels,
  outputSourceLabels,
  reasonCodeLabels,
} from '../features/b/viewmodels';

const REASON_CODES: ReasonCode[] = ['time_conflict', 'too_tired', 'forgot', 'unsuitable', 'other'];
const ADJUSTMENT_SCOPE = 'adjustment-decision';

function currentWeekStart(): string {
  const now = new Date();
  const day = now.getUTCDay();
  const diff = day === 0 ? 6 : day - 1;
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - diff));
  return monday.toISOString().slice(0, 10);
}

export default function ReviewScreen() {
  const router = useRouter();
  const weekStart = useMemo(() => currentWeekStart(), []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewView | null>(null);
  const [events, setEvents] = useState<EventView[]>([]);
  const [options, setOptions] = useState<AdjustmentOptionView[]>([]);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [reasonCode, setReasonCode] = useState<ReasonCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [statsUnavailable, setStatsUnavailable] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    setStatsUnavailable(false);
    try {
      // 统计由 C 提供，先加载；D 的解释失败也不影响统计展示。
      await fetchWeekStats(weekStart);
      const [reviewData, eventData] = await Promise.all([
        fetchReview(weekStart),
        fetchEvents(),
      ]);
      setReview(reviewData);
      setEvents(eventData);
    } catch (e) {
      if (e instanceof ApiError && ['GENERATION_UNAVAILABLE', 'NO_APPROVED_ACTIONS'].includes(e.code)) {
        setStatsUnavailable(true);
        try {
          const stats = await fetchWeekStats(weekStart);
          setReview({
            stats,
            narrative: [{ id: 'raw', source: 'raw_stats', kind: 'raw_stats', text: '解释暂不可用，仅展示原始统计。' }],
            questions: [],
            confirmedSummary: null,
          });
        } catch (statsError) {
          setError(statsError instanceof Error ? statsError.message : '统计加载失败');
        }
      } else {
        setError(e instanceof Error ? e.message : '复盘加载失败');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    // 问责提示只在本页空闲时展示；加载中不弹提示，记录/编辑/确认时不插入。
    (async () => {
      setLoading(true);
      setError(null);
      setStatsUnavailable(false);
      try {
        await fetchWeekStats(weekStart);
        const [reviewData, eventData] = await Promise.all([
          fetchReview(weekStart),
          fetchEvents(),
        ]);
        if (active) {
          setReview(reviewData);
          setEvents(eventData);
        }
      } catch (e) {
        if (!active) return;
        if (e instanceof ApiError && ['GENERATION_UNAVAILABLE', 'NO_APPROVED_ACTIONS'].includes(e.code)) {
          setStatsUnavailable(true);
          try {
            const stats = await fetchWeekStats(weekStart);
            if (active) {
              setReview({
                stats,
                narrative: [{ id: 'raw', source: 'raw_stats', kind: 'raw_stats', text: '解释暂不可用，仅展示原始统计。' }],
                questions: [],
                confirmedSummary: null,
              });
            }
          } catch (statsError) {
            if (active) setError(statsError instanceof Error ? statsError.message : '统计加载失败');
          }
        } else {
          setError(e instanceof Error ? e.message : '复盘加载失败');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
    // load 保留给“重试”按钮；首屏加载逻辑内联于此，避免 effect 内同步 setState。
  }, [weekStart]);

  const tier: SampleTier = review ? sampleTier(review.stats.validRecordCount) : 'none';
  const canCorrect = review ? hasCorrectableHypothesis(review) : false;

  async function reportDisplayed(event: EventView) {
    try {
      await reportEventFeedback(event.id, { displayed: true, response: 'dismissed' });
    } catch {
      // 反馈失败不阻塞页面使用。
    }
  }

  async function handleDefer(event: EventView) {
    setBusy(true);
    setNotice(null);
    try {
      await deferEvent(event.id);
      setEvents((previous) => previous.map((item) => (item.id === event.id ? { ...item, status: 'deferred' } : item)));
      setNotice('已稍后处理：待办保留，计划未改变，计数未重置，不阻塞记录');
    } catch (e) {
      setError(e instanceof Error ? e.message : '稍后操作失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleResolve(event: EventView, decision: 'adjust' | 'pause' | 'keep') {
    setBusy(true);
    setNotice(null);
    try {
      await resolveEvent(event.id, { decision, reasonCode });
      setEvents((previous) => previous.map((item) => (item.id === event.id ? { ...item, status: 'resolved' } : item)));
      if (decision === 'pause') {
        setNotice('已提交暂停：具体暂停由服务端确认后生效并停止后续提醒');
      } else if (decision === 'adjust') {
        setNotice('已记录调整决定；请在下节选择并确认方案');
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
    if (!review) return;
    const hypothesis = review.narrative.find((segment) => segment.kind === 'barrier_hypothesis');
    if (!hypothesis) return;
    const payload: BarrierConfirmPayload = {
      analysisId: hypothesis.id,
      reasonCode,
      isCorrection: reasonCode !== null,
      note: reasonCode ? reasonCodeLabels[reasonCode] : undefined,
    };
    setBusy(true);
    setNotice(null);
    try {
      const updated = await confirmBarriers(payload);
      setReview(updated);
      setNotice('障碍摘要已保存；依赖旧解释的草案将由服务端失效，请重新生成调整方案');
    } catch (e) {
      setError(e instanceof Error ? e.message : '障碍确认失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadAdjustments() {
    setBusy(true);
    setNotice(null);
    try {
      const loaded = await fetchAdjustments();
      setOptions(loaded);
      if (loaded.length > 0) setSelectedOption(loaded[0].id);
      if (loaded.length < 2) {
        setNotice('本次仅返回 1 个方案，服务端应提供至少两个；未满足时不提交');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '方案生成失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleDecision(decision: 'accept' | 'modify' | 'reject' | 'keep') {
    if (!selectedOption) {
      setError('请先选择一个方案');
      return;
    }
    const option = options.find((item) => item.id === selectedOption);
    if (!option) return;
    if ((decision === 'accept' || decision === 'modify') && !option.valid) {
      setError('该方案未通过基础校验，修正后才能接受；页面确认不能绕过门禁');
      return;
    }
    const id = getOrCreateRequestId(ADJUSTMENT_SCOPE);
    setBusy(true);
    setNotice(null);
    try {
      await submitDecision({
        requestId: id,
        optionId: option.id,
        decision,
        reasonCode,
      });
      setNotice(
        decision === 'keep'
          ? '已正式保持原计划并记录原因（关闭本页不算正式保持）'
          : decision === 'reject'
            ? '已正式拒绝并记录原因（关闭本页不算正式拒绝）'
            : `决定已提交，服务端确认后生效；requestId=${id}`,
      );
      const refreshed = await fetchAdjustments();
      setOptions(refreshed);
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
      title="复盘与调整"
      subtitle={`周次 ${weekStart} · 事实、假设与建议分层展示`}
      demo={isDemoMode()}
      loading={loading}
      error={error}
      onRetry={() => void load()}
    >
      {statsUnavailable ? (
        <StateLine tone="warning" icon={statusIcon.degraded} text="解释服务暂不可用；以下仅显示确定性统计与原始记录。" />
      ) : null}

      {review ? (
        <>
          <Card title="事实与统计">
            <KeyValue label="已到期" value={String(review.stats.dueCount)} />
            <KeyValue label="已完成" value={String(review.stats.completedCount)} />
            <KeyValue label="完成率" value={formatCompletionRate(review.stats.completionRate)} />
            <KeyValue label="有效记录数（按实例去重）" value={String(review.stats.validRecordCount)} />
            <KeyValue label="证据版本" value={`v${review.stats.evidenceRevision}`} />
            {review.stats.reasonCounts.length > 0 ? (
              <SectionTitle>原因分布</SectionTitle>
            ) : null}
            {review.stats.reasonCounts.map((item) => (
              <KeyValue
                key={item.reasonCode}
                label={reasonCodeLabels[item.reasonCode] ?? item.reasonCode}
                value={`${item.count} 次`}
              />
            ))}
          </Card>

          {tier === 'none' ? (
            <StateLine
              tone="info"
              icon={statusIcon.empty}
              text="暂无记录：不展示完成率与障碍结论，可在今日页完成一次行动后再查看"
            />
          ) : null}
          {tier === 'observation' ? (
            <StateLine
              tone="info"
              icon={statusIcon.info ?? 'i'}
              text={`仅 ${review.stats.validRecordCount} 条有效记录：只展示观察，不产生确定归因`}
            />
          ) : null}
          {tier === 'analysis' ? (
            <StateLine tone="success" icon={statusIcon.success} text="有效记录达到 3 条，可查看并纠正障碍假设" />
          ) : null}

          <Card title="解释与依据（假设，非结论）">
            {review.narrative.map((segment) => (
              <StateLine
                key={segment.id}
                tone={segment.source === 'raw_stats' ? 'warning' : 'info'}
                icon={segment.kind === 'barrier_hypothesis' ? '?' : statusIcon.info ?? 'i'}
                text={`[${outputSourceLabels[segment.source] ?? segment.source} / ${segment.kind}] ${segment.text}`}
              />
            ))}
            {review.confirmedSummary ? (
              <KeyValue label="已确认摘要" value={review.confirmedSummary} />
            ) : null}
          </Card>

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
                onChange={setReasonCode}
              />
              <Button label="保存确认/纠正" onPress={handleConfirmBarrier} loading={busy} />
            </Card>
          ) : null}
        </>
      ) : null}

      {events.filter((event) => event.status === 'pending').length > 0 ? (
        <Card title="支持性问责（稍后处理不阻塞今日计划）">
          {events
            .filter((event) => event.status === 'pending')
            .map((event) => (
              <Card key={event.id} title={event.title}>
                <StateLine
                  tone="warning"
                  icon="!"
                  text={`${eventStatusLabels[event.status] ?? event.status} · ${event.detail}`}
                />
                {event.mergedWithWeeklyReview ? (
                  <StateLine tone="info" icon="+" text="已与本周复盘合并，可复用原因并允许纠正" />
                ) : null}
                <Button
                  label="稍后处理"
                  variant="secondary"
                  loading={busy}
                  onPress={() => void handleDefer(event)}
                />
                <Button label="调整为计划" loading={busy} onPress={() => void handleResolve(event, 'adjust')} />
                <Button label="暂停计划" variant="secondary" loading={busy} onPress={() => void handleResolve(event, 'pause')} />
                <Button label="保持并说明原因" variant="secondary" loading={busy} onPress={() => void handleResolve(event, 'keep')} />
                <Button
                  label="查看依据"
                  variant="secondary"
                  onPress={() => {
                    void reportDisplayed(event);
                    router.push('/review');
                  }}
                />
              </Card>
            ))}
        </Card>
      ) : null}

      <Card title="受控调整（至少两个选项）">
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
              onChange={setSelectedOption}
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
            <StateLine
              tone="warning"
              icon="!"
              text="修改方案后必须重新预览校验；关闭/取消不等于正式拒绝或保持"
            />
            <Button label="接受并确认" onPress={() => void handleDecision('accept')} loading={busy} />
            <Button label="修改后重新校验" variant="secondary" loading={busy} onPress={() => void handleDecision('modify')} />
            <Button label="正式拒绝（记录原因）" variant="secondary" loading={busy} onPress={() => void handleDecision('reject')} />
            <Button label="保持原计划（记录原因）" variant="secondary" loading={busy} onPress={() => void handleDecision('keep')} />
          </>
        ) : null}
      </Card>

      {notice ? <StateLine tone="info" icon={statusIcon.processing} text={notice} /> : null}
    </Screen>
  );
}
