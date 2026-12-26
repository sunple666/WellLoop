import { keepReasons } from '@wellloop/contracts/types';
import { Outcome, FeedbackList } from '../../../features/b/ReviewInsights';
import { OtherReason, useOtherReason } from '../../../components/OtherReason';
import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { Text, View, useWindowDimensions } from 'react-native';
import type {
  ReviewInsights,
  ReasonDetail,
  DecisionReason,
  ReasonCode,
  EventResolveInput,
  WeekStats,
} from '@wellloop/contracts/types';
import { colors, ui } from '../../../components/ui';
import { useToday } from '../../../features/today/TodayProvider';
import {
  ApiError,
  clearRequestId,
  confirmBarriers,
  deferEvent,
  fetchAdjustments,
  fetchCurrentChange,
  fetchCurrentPlan,
  fetchInsights,
  fetchEvents,
  fetchReview,
  fetchWeekStats,
  getOrCreateRequestId,
  isDemoMode,
  reportEventFeedback,
  resolveEvent,
  submitDecision,
} from '../../../features/b/api';
import { Button, Card, ChoiceGroup, Screen } from '../../../features/b/components/ui';
import { AdjustmentPicker, DecisionReasons } from '../../../features/b/AdjustmentPicker';
import {
  WeekChart,
  ReviewTabs,
  WeekPicker,
  shiftWeek,
  AnalysisEvidence,
} from '../../../features/b/WeekChart';
import { hasCorrectableHypothesis, sampleTier } from '../../../features/b/rules';
import {
  type AdjustmentOptionView as Option,
  type EventView,
  type ReviewView,
} from '../../../features/b/viewmodels';

const barriers: { code: ReasonCode; label: string }[] = [
  { code: 'time_conflict', label: '和上课或工作时间冲突' },
  { code: 'time_conflict', label: '临时有事打乱了安排' },
  { code: 'too_tired', label: '当时太累了' },
  { code: 'forgot', label: '忙起来就忘了' },
  { code: 'unsuitable', label: '行动难度太高' },
  { code: 'unsuitable', label: '安排得太频繁' },
  { code: 'unsuitable', label: '当时的环境不方便' },
  { code: 'other', label: '其他原因' },
];

type Stage = 'overview' | 'analysis' | 'options' | 'done';

export default function ReviewScreen() {
  const [retry, setRetry] = useState(0);
  return <ReviewFlow key={retry} reload={() => setRetry((n) => n + 1)} />;
}

function ReviewFlow({ reload }: { reload: () => void }) {
  const wide = useWindowDimensions().width >= 800;
  const [history, setHistory] = useState<WeekStats>();
  const [previous, setPrevious] = useState<WeekStats>();
  const [prior, setPrior] = useState<WeekStats>();
  const [weekError, setWeekError] = useState('');
  const [switching, setSwitching] = useState(false);
  const { store, state } = useToday();
  const [stage, setStage] = useState<Stage>('overview');
  const [stats, setStats] = useState<WeekStats>();
  const [insights, setInsights] = useState<ReviewInsights>();
  const [insightError, setInsightError] = useState(false);
  const insightId = useRef(0);
  const loadInsights = useCallback(() => {
    if (isDemoMode()) return;
    const id = ++insightId.current;
    setInsightError(false);
    fetchInsights()
      .then((data) => {
        if (id === insightId.current) setInsights(data);
      })
      .catch(() => {
        if (id === insightId.current) setInsightError(true);
      });
  }, []);
  const [review, setReview] = useState<ReviewView>();
  const [events, setEvents] = useState<EventView[]>([]);
  const [lockedUntil, setLockedUntil] = useState<string>();
  const [base, setBase] = useState<Option['templates']>();
  const [partial, setPartial] = useState(false);
  const [options, setOptions] = useState<Option[]>([]);
  const other = useOtherReason();
  const clearOther = other.set;
  const [reason, setReason] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const session = useRef(0);
  const [reading, setReading] = useState(false);
  const readId = useRef(0);
  const today = () => router.navigate('/');

  const onFocus = useCallback(() => {
    const token = ++session.current;
    setLockedUntil(undefined);
    setHistory(undefined);
    setPrevious(undefined);
    setPrior(undefined);
    setWeekError('');
    setSwitching(false);
    setLoading(true);
    setReading(false);
    setBusy(false);
    setStage('overview');
    setReview(undefined);
    setOptions([]);
    setEvents([]);
    setStats(undefined);
    setInsights(undefined);
    setInsightError(false);
    setNotice('');
    setError('');
    setReason(null);
    clearOther({});
    setCorrecting(false);
    setPartial(false);
    setChanged(false);
    const summary = isDemoMode() ? fetchReview().then((r) => r.stats) : fetchWeekStats();
    summary
      .then((result) => {
        if (token !== session.current) return;
        setStats(result);
        loadInsights();
        if (!isDemoMode())
          void fetchWeekStats(shiftWeek(result.weekStart, -1))
            .then((p) => {
              if (token === session.current) setPrevious(p);
            })
            .catch(() => {});
      })
      .catch((e) => {
        if (token === session.current)
          setError(
            e instanceof ApiError && e.code === 'SETTINGS_REQUIRED'
              ? '先设置一个目标，记录第一次行动后再来看看。'
              : '暂时无法读取本周统计，请重试。',
          );
      })
      .finally(() => {
        if (token === session.current) setLoading(false);
      });
    fetchEvents()
      .then((items) => {
        if (token === session.current)
          setEvents(items.filter((e) => e.status === 'pending' || e.status === 'deferred'));
      })
      .catch(() => {
        if (token === session.current) setNotice('跟进提醒暂时无法加载，仍可查看本周统计。');
      });
    return () => {
      session.current++;
      insightId.current++;
    };
  }, [clearOther, loadInsights]);
  useFocusEffect(onFocus);

  const tier = stats && sampleTier(stats.validRecordCount);
  const hypothesis = review?.narrative.find((s) => s.kind === 'barrier_hypothesis');
  const needsAnswer = review && hasCorrectableHypothesis(review);
  const source = review?.narrative.some((s) => s.source === 'agent')
    ? 'AI 分析'
    : '规则分析 · 根据本周记录整理';
  const isRaw = review?.narrative.every((s) => s.source === 'raw_stats');

  async function selectTab(tab: Exclude<Stage, 'done'>, refresh = false, fromEvent = false) {
    if (busy || (tab === stage && !refresh)) return;
    const id = ++readId.current;
    const token = session.current;
    const active = () => token === session.current && id === readId.current;
    go(tab);
    setReading(false);
    if (tab === 'overview' || (tab === 'analysis' && (tier !== 'analysis' || (!refresh && review)))) return;
    setReading(true);
    try {
      if (tab === 'analysis') {
        const data = await fetchReview();
        if (!active()) return;
        setStats(data.stats);
        setReview(data);
        setCorrecting(false);
        setPartial(false);
        setReason(null);
        other.reset();
      } else {
        setLockedUntil(undefined);
        const [change, plan] = await Promise.all([fetchCurrentChange(), fetchCurrentPlan()]);
        if (!active()) return;
        if (change?.undoable && change.planId === plan?.id) {
          setOptions([]);
          setLockedUntil(change.undoDeadline);
          return;
        }
        if (tier !== 'analysis' && !fromEvent && !options.length) return;
        if (!refresh && options.length && JSON.stringify(plan?.templates) === JSON.stringify(base)) return;
        const choices = await fetchAdjustments();
        if (!active()) return;
        if (choices.filter((o) => o.valid).length < 2)
          throw new Error('暂时没有足够的可用方案。原计划不变，请稍后再试。');
        setBase(plan?.templates);
        setOptions(choices);
      }
    } catch (e) {
      if (active()) {
        if (tab === 'options') setOptions([]);
        setError(e instanceof Error ? e.message : '加载失败，请稍后重试。');
      }
    } finally {
      if (active()) setReading(false);
    }
  }

  function go(next: Stage) {
    setError('');
    setNotice('');
    setStage(next);
  }
  async function run(task: (active: () => boolean) => Promise<void>) {
    if (busy) return;
    const token = session.current;
    const active = () => token === session.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task(active);
    } catch (e) {
      if (active()) setError(e instanceof Error ? e.message : '操作失败，请重试。');
    } finally {
      if (active()) setBusy(false);
    }
  }

  function confirm() {
    if (!hypothesis) return;
    return run(async (active) => {
      const text = hypothesis.text.replace(/^假设[：:]\s*/, '');
      if (
        !correcting &&
        hypothesis.source === 'rule_template' &&
        review?.stats.reasonCounts[0]?.reasonCode === 'other'
      ) {
        setCorrecting(true);
        setReason('其他原因');
        return;
      }
      const updated = await confirmBarriers({
        analysisId: review?.analysisId ?? hypothesis.id,
        reasonCode: correcting
          ? (barriers.find((item) => item.label === reason)?.code ?? null)
          : hypothesis.source === 'rule_template'
            ? (review?.stats.reasonCounts[0]?.reasonCode ?? null)
            : null,
        isCorrection: correcting,
        note: reason ? (partial ? '部分符合，主要原因是' : '') + reason : text,
        ...(reason === '其他原因' ? other.detail : {}),
      });
      if (!active()) return;
      setOptions([]);
      setReview(updated);
      loadInsights();
      setStats(updated.stats);
      setCorrecting(false);
      setPartial(false);
      setReason(null);
      other.reset();
    });
  }
  function decide(
    decision: 'accept' | 'modify' | 'keep' | 'reject',
    option: Option,
    reasonCode: DecisionReason | null,
    detail?: ReasonDetail,
  ) {
    return run(async (active) => {
      const scope = JSON.stringify([
        option.id,
        decision,
        reasonCode,
        detail,
        decision === 'modify' && option.templates,
      ]);
      const requestId = getOrCreateRequestId(scope);
      try {
        await submitDecision({
          requestId,
          optionId: option.id,
          decision,
          reasonCode,
          ...detail,
          ...(decision === 'modify' ? { revised: option.templates } : {}),
        });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'UNDO_WINDOW_OPEN' && active()) {
          setOptions([]);
          const change = await fetchCurrentChange();
          if (!active()) return;
          if (change?.undoable) {
            setLockedUntil(change.undoDeadline);
            return;
          }
          throw new Error('计划状态已更新，请重新检查可修改时间。');
        }
        if (e instanceof ApiError && e.code === 'NETWORK_ERROR') {
          throw new Error('暂时无法确认结果。请先检查今日计划，或联网后重试同一决定。');
        }
        throw e;
      }
      clearRequestId(scope);
      const applied = decision === 'accept' || decision === 'modify';
      if (applied && !isDemoMode()) void store.sync(true);
      if (!active()) return;
      setChanged(applied);
      go('done');
      setNotice(
        applied
          ? '已应用「' + option.title + '」，可以去今日查看新安排。'
          : decision === 'keep'
            ? '已保留原计划。下次复盘和生成方案时会参考你的反馈。'
            : '已拒绝这项建议，原计划未改变。下次复盘和生成方案时会参考你的反馈。',
      );
    });
  }

  async function switchWeek(start?: string) {
    const token = session.current;
    setWeekError('');
    if (!start || start === stats?.weekStart) {
      setHistory(undefined);
      return;
    }
    setSwitching(true);
    try {
      const [current, previousWeek] = await Promise.all([
        fetchWeekStats(start),
        fetchWeekStats(shiftWeek(start, -1)).catch(() => undefined),
      ]);
      if (token !== session.current) return;
      setHistory(current);
      setPrior(previousWeek);
    } catch {
      if (token === session.current) setWeekError('未能读取这一周，请重试。');
    } finally {
      if (token === session.current) setSwitching(false);
    }
  }
  const selected = history ?? stats;
  const picker = selected && !isDemoMode() && (
    <>
      <View pointerEvents={switching || busy ? 'none' : 'auto'}>
        <WeekPicker stats={selected} history={!!history} select={switchWeek} />
      </View>
      {switching && <Text style={ui.copy}>正在读取周报…</Text>}
      {!!weekError && <Text style={ui.copy}>{weekError}</Text>}
    </>
  );
  if (history)
    return (
      <Screen title="历史周报" wide={wide}>
        {picker}
        {history.dueCount || history.validRecordCount ? (
          <WeekChart key={history.weekStart} stats={history} previous={prior} wide={wide} />
        ) : (
          <Card title="这一周没有记录">
            <Text style={ui.copy}>可以切换到其他周，或回到本周继续记录。</Text>
          </Card>
        )}
        {history.dueCount > 0 && <AnalysisEvidence stats={history} />}
      </Screen>
    );

  const warning = error ? (
    <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 22 }}>
      {error}
    </Text>
  ) : null;
  return (
    <Screen
      title={stage === 'done' ? '本次决定' : '本周复盘'}
      wide={wide}
      demo={isDemoMode()}
      loading={loading}
    >
      {!stats && !loading && (
        <Card title={state.needsSettings ? '从一个小目标开始' : '暂无本周统计'}>
          {warning}
          {state.needsSettings ? (
            <Button label="设置目标与偏好" onPress={() => router.push('/settings')} />
          ) : (
            <Button label="重新加载" onPress={reload} />
          )}
        </Card>
      )}
      {stage !== 'done' && picker}
      {stats && stage !== 'done' && (
        <ReviewTabs selected={stage} onSelect={selectTab} disabled={busy || switching} />
      )}
      {reading && (
        <Text accessibilityLiveRegion="polite" style={ui.copy}>
          {stage === 'analysis' ? '正在整理本周记录…' : '正在检查计划并准备方案…'}
        </Text>
      )}
      {stats &&
        stage !== 'done' &&
        stage !== 'overview' &&
        tier !== 'analysis' &&
        !(stage === 'options' && (options.length || reading || lockedUntil || error)) && (
          <Card title="还需要一些记录">
            <Text style={ui.copy}>
              本周已记录 {stats.validRecordCount} 项行动。记录满 3 项后即可查看分析和建议。
            </Text>
          </Card>
        )}
      {!reading &&
        stage !== 'done' &&
        stage !== 'overview' &&
        !!error &&
        (stage === 'analysis' ? !review : !options.length) && (
          <>
            {warning}
            <Button label="重试" onPress={() => selectTab(stage, true, stage === 'options')} />
          </>
        )}
      {stage === 'overview' && stats && (
        <>
          {(tier !== 'none' || stats.dueCount > 0) && (
            <WeekChart stats={stats} previous={previous} wide={wide} />
          )}
          {warning}
          {tier !== 'analysis' && (
            <Card title={tier === 'none' ? '本周还没有记录' : '先积累几次记录'}>
              <Text style={ui.copy}>
                {tier === 'none'
                  ? '记录一次完成、跳过或推迟，就能在这里看到本周进度。'
                  : '再记录 ' +
                    (3 - stats.validRecordCount) +
                    ' 项不同的行动，就可以一起看看哪些安排适合你。'}
              </Text>
              <Button label="查看今日行动" onPress={today} />
            </Card>
          )}
          {!!notice && <Text style={ui.copy}>{notice}</Text>}
          {insights && (
            <View
              style={{
                gap: 16,
                flexDirection: wide ? 'row' : 'column',
                alignItems: wide ? 'flex-start' : 'stretch',
              }}
            >
              <View style={wide ? { flex: 1 } : undefined}>
                <Outcome impact={insights.impact} />
              </View>
              <View style={wide ? { flex: 1 } : undefined}>
                <FeedbackList
                  items={insights.feedback}
                  onSaved={(data) => {
                    insightId.current++;
                    setInsights(data);
                    setReview(undefined);
                    setOptions([]);
                  }}
                />
              </View>
            </View>
          )}
          {insightError && (
            <Button label="重新加载调整效果与反馈" variant="secondary" onPress={loadInsights} />
          )}
          {events.map((event) => (
            <FollowUp
              key={event.id}
              event={event}
              disabled={busy}
              onUpdate={(result, decision) => {
                if (decision === 'keep') {
                  loadInsights();
                  setReview(undefined);
                  setOptions([]);
                }
                setEvents((items) =>
                  items
                    .map((item) => (item.id === event.id ? result : item))
                    .filter((item) => item.status !== 'resolved'),
                );
                if (decision === 'pause' && !isDemoMode()) void store.sync(true);
                if (decision === 'adjust') {
                  if (tier === 'analysis') void selectTab('analysis');
                  else void selectTab('options', true, true);
                } else
                  setNotice(
                    decision === 'pause'
                      ? '计划已暂停。'
                      : decision === 'keep'
                        ? '已记录原因，继续当前计划。'
                        : '已保留待办，稍后可以继续处理。',
                  );
              }}
            />
          ))}
        </>
      )}
      {stage === 'analysis' && tier === 'analysis' && !reading && review && (
        <>
          <Card title="本周观察">
            <Text style={{ color: colors.accent, fontWeight: '600' }}>{isRaw ? '本周统计' : source}</Text>
            {review.confirmedSummary && (
              <Text style={ui.section}>你确认的原因 · {review.confirmedSummary}</Text>
            )}
            {review.narrative
              .filter((s) => s.kind !== 'barrier_hypothesis')
              .map((s, i) => (
                <Text key={i} style={ui.copy}>
                  {s.text}
                </Text>
              ))}
            {needsAnswer && hypothesis && (
              <>
                <Text style={ui.section}>
                  {review.questions[0] ??
                    '这周主要是因为「' + hypothesis.text.replace(/^假设[：:]/, '') + '」吗？'}
                </Text>
                {hypothesis.evidence?.map((line, i) => (
                  <Text key={i} style={ui.copy}>
                    {line}
                  </Text>
                ))}
              </>
            )}
            {isRaw && <Text style={ui.copy}>暂时无法分析原因，已保留本周统计。</Text>}
          </Card>
          {warning}
          {isRaw ? (
            <Button label="重新分析" loading={busy} onPress={() => selectTab('analysis', true)} />
          ) : needsAnswer || (correcting && hypothesis) ? (
            correcting ? (
              <Card title={partial ? '部分符合，哪项影响最大？' : '实际情况是怎样的？'}>
                <ChoiceGroup
                  compact
                  label="选择影响最大的一项"
                  options={barriers.map(({ label }) => ({ value: label, label }))}
                  value={reason}
                  onChange={setReason}
                  disabled={busy}
                />
                {reason === '其他原因' && <OtherReason state={other} disabled={busy} />}
                <Button
                  label="保存原因"
                  disabled={!reason || (reason === '其他原因' && !other.valid)}
                  loading={busy}
                  onPress={confirm}
                />
                <Button
                  label="返回原解释"
                  disabled={busy}
                  variant="secondary"
                  onPress={() => {
                    setReason(null);
                    other.reset();
                    setCorrecting(false);
                    setPartial(false);
                  }}
                />
              </Card>
            ) : (
              <>
                <Button label="是的，确认原因" onPress={confirm} loading={busy} />
                <Button
                  label="部分符合"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => {
                    setPartial(true);
                    setCorrecting(true);
                  }}
                />
                <Button
                  label="有其他原因"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => setCorrecting(true)}
                />
              </>
            )
          ) : (
            <>
              {!review.confirmedSummary && !hypothesis && (
                <Text style={ui.copy}>没有明确的阻碍，可以保持当前计划，也可以看看其他安排。</Text>
              )}
              {review.confirmedSummary && hypothesis && (
                <Button
                  label="纠正原因"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => setCorrecting(true)}
                />
              )}
            </>
          )}
          <AnalysisEvidence stats={review.stats} />
        </>
      )}
      {stage === 'options' && lockedUntil && !reading && (
        <Card title="暂时不能修改计划">
          <Text style={{ color: colors.warning, fontWeight: '700', fontSize: 16 }}>
            24 小时内只能修改一次计划
          </Text>
          <Text style={ui.copy}>上一次调整已生效，仍在 24 小时撤销期内。当前计划会继续执行。</Text>
          <Text style={ui.section}>下次可修改时间（设备当地时间）</Text>
          <Text style={{ color: colors.primary, fontSize: 22, fontWeight: '700' }}>
            {new Date(lockedUntil).toLocaleString('zh-CN', {
              month: 'long',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hour12: false,
            })}
          </Text>
          <Button label="查看上次调整与撤销" onPress={() => router.push('/change')} />
          <Button label="重新检查修改时间" variant="secondary" onPress={() => selectTab('options', true)} />
        </Card>
      )}
      {options.length > 0 && stage !== 'done' && (
        <View style={{ display: stage === 'options' && !reading ? 'flex' : 'none', gap: 16 }}>
          <AdjustmentPicker base={base} busy={busy} options={options} error={error} decide={decide} />
        </View>
      )}
      {stage === 'done' && (
        <Card title={changed ? '计划已更新' : '已保留原计划'}>
          <Text style={ui.copy}>{notice}</Text>
          <Button label="查看今日行动" onPress={today} />
          {changed && (
            <Button label="查看变更与撤销" variant="secondary" onPress={() => router.push('/change')} />
          )}
          <Button label="返回复盘" variant="secondary" onPress={reload} />
        </Card>
      )}
    </Screen>
  );
}

function FollowUp({
  event,
  disabled,
  onUpdate,
}: {
  event: EventView;
  disabled: boolean;
  onUpdate: (event: EventView, choice: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<'pause' | 'keep'>();
  const other = useOtherReason();
  useEffect(() => {
    if (!event.prompted) void reportEventFeedback(event.id, { displayed: true }).catch(() => {});
  }, [event.id, event.prompted]);
  const [why, setWhy] = useState<EventResolveInput['reasonCode']>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const locked = disabled || pending;
  async function respond(action: 'adjust' | 'pause' | 'keep' | 'defer') {
    setPending(true);
    setMessage('');
    try {
      const result =
        action === 'defer'
          ? await deferEvent(event.id)
          : await resolveEvent(event.id, {
              decision: action,
              reasonCode: action === 'keep' ? why : null,
              ...(action === 'keep' && why === 'other' ? other.detail : {}),
            });
      void reportEventFeedback(event.id, {
        displayed: true,
        response: action === 'defer' ? 'deferred' : 'accepted',
      }).catch(() => {});
      setChoice(undefined);
      setOpen(false);
      onUpdate(result, action);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '处理失败，请重试。');
    } finally {
      setPending(false);
    }
  }
  if (!open)
    return (
      <Button
        label={(event.status === 'deferred' ? '稍后待办 · ' : '跟进 · ') + event.title}
        variant="secondary"
        disabled={locked}
        onPress={() => setOpen(true)}
      />
    );
  return (
    <Card title={event.title}>
      <Text style={ui.copy}>{event.detail}</Text>
      {!!message && <Text style={{ color: colors.danger }}>{message}</Text>}
      {choice ? (
        <>
          {choice === 'keep' ? (
            <>
              <DecisionReasons
                mode="keep"
                value={why}
                onChange={(value) => {
                  if (Object.hasOwn(keepReasons, value)) setWhy(value as keyof typeof keepReasons);
                }}
                disabled={locked}
              />
              {why === 'other' && <OtherReason state={other} disabled={locked} />}
            </>
          ) : (
            <Text style={ui.copy}>暂停后将停止后续行动提醒，确定暂停吗？</Text>
          )}
          <Button
            label={choice === 'keep' ? '确认保持' : '确认暂停'}
            disabled={locked || (choice === 'keep' && (!why || (why === 'other' && !other.valid)))}
            onPress={() => respond(choice)}
          />
          <Button label="返回" variant="secondary" disabled={locked} onPress={() => setChoice(undefined)} />
        </>
      ) : (
        <>
          <Button label="一起看看怎么调整" disabled={locked} onPress={() => respond('adjust')} />
          <Button
            label="保持当前计划"
            variant="secondary"
            disabled={locked}
            onPress={() => {
              other.reset();
              setWhy(null);
              setChoice('keep');
            }}
          />
          <Button label="暂停计划" variant="secondary" disabled={locked} onPress={() => setChoice('pause')} />
          <Button
            label={event.status === 'deferred' ? '收起' : '稍后处理'}
            variant="secondary"
            disabled={locked}
            onPress={() => (event.status === 'deferred' ? setOpen(false) : respond('defer'))}
          />
        </>
      )}
    </Card>
  );
}
