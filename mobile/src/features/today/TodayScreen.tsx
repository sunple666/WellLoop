import type { Instance, Preferences, ReasonCode, RecordOperation, RecordOperationData, RecordStatus, TodayData } from '@wellloop/contracts/types';
import { randomUUID } from 'expo-crypto';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, ScreenState, colors } from '../../components/ui';
import { ApiError, isPreview } from '../../lib/api';
import { request } from '../../lib/use-session';
import { localTime, postponeOptions } from './schedule';

const reasons: { code: ReasonCode | null; label: string }[] = [
  { code: null, label: '暂不说明' },
  { code: 'time_conflict', label: '时间冲突' },
  { code: 'too_tired', label: '太累了' },
  { code: 'forgot', label: '忘记了' },
  { code: 'unsuitable', label: '行动不合适' },
  { code: 'other', label: '其他' },
];
const statusLabels = { completed: '已完成', skipped: '已跳过', postponed: '已推迟' };
type Selection = { id: string; kind: 'skip' } | { id: string; kind: 'postpone'; times: string[] };

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试。';
}

function outcomeUnknown(error: unknown) {
  return error instanceof ApiError &&
    (error.code === 'NETWORK_ERROR' || error.code === 'INVALID_RESPONSE' || (error.status ?? 0) >= 500);
}

async function lookupOperation(operationId: string) {
  try {
    return await request<RecordOperationData>(`/operations/${operationId}`);
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'OPERATION_NOT_FOUND' || error.status === 404)) return null;
    throw error;
  }
}

export function TodayScreen() {
  const [today, setToday] = useState<TodayData>();
  const [goalTitle, setGoalTitle] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [selection, setSelection] = useState<Selection>();
  const [pending, setPending] = useState<RecordOperation>();
  const [conflict, setConflict] = useState(false);
  const running = useRef(false);

  const refresh = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setRefreshing(true);
    setSelection(undefined);
    setError('');
    try {
      const current = await request<TodayData>('/today');
      setToday(current);
      setConflict(false);
      setGoalTitle(undefined);
      if (current.plan) {
        const [goal, topics] = await Promise.allSettled([
          request<{ goal: { id: string; goalCode: string } | null }>('/goal'),
          request<{ items: { code: string; title: string }[] }>('/content/topics'),
        ]);
        if (goal.status === 'fulfilled' && topics.status === 'fulfilled' &&
            goal.value.goal?.id === current.plan.goalId) {
          const code = goal.value.goal.goalCode;
          setGoalTitle(topics.value.items.find(topic => topic.code === code)?.title);
        }
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      running.current = false;
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  function acceptResult(result: RecordOperationData) {
    setToday(current => current && current.dataGeneration === result.dataGeneration
      ? {
          ...current,
          instances: current.instances.map(instance =>
            instance.id === result.instance.id && instance.recordRevision <= result.instance.recordRevision
              ? result.instance : instance),
        }
      : current);
    setSelection(undefined);
    setPending(undefined);
    setFeedback('行动记录已保存。');
  }

  async function submit(operation: RecordOperation, retry = false) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setFeedback('');
    let refreshAfter = false;
    try {
      const previous = retry ? await lookupOperation(operation.operationId) : null;
      const result = previous ?? await request<RecordOperationData>('/records/sync', { method: 'POST', body: operation });
      acceptResult(result);
    } catch (failure) {
      if (outcomeUnknown(failure)) {
        let result: RecordOperationData | null = null;
        try { result = await lookupOperation(operation.operationId); } catch { /* Keep the original ID for retry. */ }
        if (result) {
          acceptResult(result);
        } else {
          setPending(operation);
          setSelection(undefined);
          setError('暂时无法确认保存结果，请查询并重试。');
        }
      } else {
        setPending(undefined);
        const stale = failure instanceof ApiError && failure.status === 409;
        if (stale) {
          setConflict(true);
          setSelection(undefined);
          refreshAfter = true;
        }
        setError(errorMessage(failure));
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
    if (refreshAfter) {
      await refresh();
      setFeedback('请核对当前行动状态，再决定是否重新记录。');
    }
  }

  function record(instance: Instance, status: RecordStatus, reasonCode: ReasonCode | null = null, postponedTo: string | null = null) {
    if (!today || pending || conflict) return;
    void submit({
      operationId: randomUUID(),
      dataGeneration: today.dataGeneration,
      instanceId: instance.id,
      baseRevision: instance.recordRevision,
      status, reasonCode, postponedTo,
      recordedAt: new Date().toISOString(),
    });
  }

  async function showPostpone(instance: Instance, current: TodayData) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setFeedback('');
    setSelection(undefined);
    try {
      const { preferences } = await request<{ preferences: Preferences | null }>('/preferences');
      const options = preferences ? postponeOptions(current, instance, preferences) : [];
      setSelection({ id: instance.id, kind: 'postpone', times: options });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  if (!today) {
    return <ScreenState loading={!error} message={error || '正在加载今日安排…'} onRetry={error ? refresh : undefined} />;
  }

  const instances = [...today.instances].sort((left, right) => Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt));
  const completed = instances.filter(instance => instance.record?.status === 'completed').length;
  const duration = instances.reduce((total, instance) => total + instance.action.durationMinutes, 0);
  const next = today.plan?.status === 'active' ? instances.find(instance =>
    instance.record?.status !== 'completed' && instance.record?.status !== 'skipped') : undefined;
  const disabled = busy || refreshing || Boolean(pending) || conflict;

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} enabled={!busy} />}>
      <View style={styles.heading}>
        <Text style={styles.body}>{today.date}{isPreview ? ' · 本机预览' : ''}</Text>
        <Text accessibilityRole="header" style={styles.title}>{goalTitle ?? '今日安排'}</Text>
      </View>
      {today.plan ? (
        <Card>
          <Text style={styles.subtitle}>{today.plan.status === 'paused' ? '计划已暂停' : `已完成 ${completed} / ${instances.length}`}</Text>
          <Text style={styles.body}>今日预计投入 {duration} 分钟</Text>
          {next && <Text style={styles.body}>下一项 · {localTime(next.scheduledAt, today.timezone)} {next.action.title}</Text>}
        </Card>
      ) : (
        <Card>
          <Text style={styles.subtitle}>还没有计划</Text>
          <Text style={styles.body}>设置目标并确认计划后，今日行动会显示在这里。</Text>
          <Button secondary label="前往我的" onPress={() => router.navigate('/profile')} />
        </Card>
      )}
      {error !== '' && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {feedback !== '' && <Text accessibilityLiveRegion="polite" style={styles.body}>{feedback}</Text>}
      {pending && <Button label="查询并重试保存" disabled={busy || refreshing} onPress={() => submit(pending, true)} />}
      {error !== '' && !pending && <Button secondary label="刷新今日安排" busy={refreshing} disabled={busy} onPress={refresh} />}
      {today.plan && instances.length === 0 &&
        <Card><Text style={styles.body}>今天没有需要执行的行动。</Text></Card>}
      {instances.map(instance => {
        const status = instance.record?.status;
        const editable = today.plan?.status === 'active' && status !== 'completed' && status !== 'skipped';
        return (
          <Card key={instance.id}>
            <Text style={styles.subtitle}>{instance.action.title}</Text>
            <Text style={styles.body}>{localTime(instance.scheduledAt, today.timezone)} · {instance.action.durationMinutes} 分钟 · {status ? statusLabels[status] : '待执行'}</Text>
            {editable && (
              <View style={styles.actions}>
                <View style={styles.action}><Button label="完成" disabled={disabled} onPress={() => record(instance, 'completed')} /></View>
                <View style={styles.action}><Button secondary label="推迟" disabled={disabled} onPress={() => showPostpone(instance, today)} /></View>
                <View style={styles.action}><Button secondary label="跳过" disabled={disabled} onPress={() => setSelection({ id: instance.id, kind: 'skip' })} /></View>
              </View>
            )}
            {editable && selection?.id === instance.id && (
              <View style={styles.heading}>
                <Text style={styles.body}>{selection.kind === 'skip' ? '选择跳过原因' : '选择今天的可用时间'}</Text>
                {selection.kind === 'skip' ? reasons.map(reason =>
                  <Button key={reason.code ?? 'none'} secondary label={reason.label} disabled={disabled}
                    onPress={() => record(instance, 'skipped', reason.code)} />
                ) : selection.times.map(time =>
                  <Button key={time} secondary label={localTime(time, today.timezone)} disabled={disabled}
                    onPress={() => record(instance, 'postponed', null, time)} />
                )}
                {selection.kind === 'postpone' && selection.times.length === 0 &&
                  <Text style={styles.body}>今天已没有可推迟的时段。</Text>}
                <Button secondary label="取消" disabled={busy} onPress={() => setSelection(undefined)} />
              </View>
            )}
          </Card>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 600, alignSelf: 'center', padding: 20, gap: 16 },
  heading: { gap: 8 },
  title: { fontSize: 27, fontWeight: '700', color: colors.primary },
  subtitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  body: { color: colors.muted, lineHeight: 22 },
  error: { color: '#963523' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: { minWidth: 78, flexGrow: 1 },
});
