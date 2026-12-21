import type { Instance, ReasonCode, RecordState, RecordStatus, TodayResult } from '@wellloop/contracts/types';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, ScreenState, colors } from '../../components/ui';
import { isPreview } from '../../lib/api';
import { useToday } from './TodayProvider';
import { visibleDay } from './offline';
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


function describe(record: RecordState | null, zone: string) {
  if (!record) return '待执行';
  if (record.postponedTo) return '推迟到 ' + localTime(record.postponedTo, zone);
  const reason = reasons.find(item => item.code === record.reasonCode);
  return statusLabels[record.status] + (record.status === 'skipped' ? ' · ' + reason?.label : '');
}

export function TodayScreen() {
  const { state, store, prompts, setPrompts, foreground } = useToday();
  const { reminder } = useLocalSearchParams<{ reminder?: string }>();
  const { queue, goalTitle, error, message } = state;
  const today = visibleDay(state);
  const [selection, setSelection] = useState<Selection>();
  const [focused, setFocused] = useState(false);
  const shown = useRef(new Set<string>());
  const prompt = foreground && focused && !selection && !state.running && !queue.some(entry => entry.issue)
    ? prompts.find(item => item.kind === 'change') ?? prompts[0] : undefined;

  function dismiss(open: boolean) {
    if (!prompt) return;
    setPrompts(prompts.filter(item => item.id !== prompt.id));
    if (open) prompt.onOpen();
    else prompt.onLater();
  }

  const refresh = useCallback(() => {
    setSelection(undefined);
    void store.sync(true);
  }, [store]);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    if (!store.getState().running) void store.sync(true);
    return () => { setFocused(false); setSelection(undefined); };
  }, [store]));

  function record(instance: Instance, status: RecordStatus, reasonCode: ReasonCode | null = null, postponedTo: string | null = null) {
    setSelection(undefined);
    store.record(instance, { status, reasonCode, postponedTo });
  }
  function showPostpone(instance: Instance, day: TodayResult) {
    if (!state.preferences) return;
    setSelection({ id: instance.id, kind: 'postpone', times: postponeOptions(day, instance, state.preferences) });
  }

  const syncInfo = <>
    {error !== '' && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {queue.length > 0 ? <Text accessibilityLiveRegion="polite" style={styles.body}>
      {state.running ? '正在同步' : '本机待同步'} · {queue.length} 条操作
    </Text> : message !== '' && <Text accessibilityLiveRegion="polite" style={styles.body}>{message}</Text>}
    {queue.map(entry => {
      if (!entry.issue) return null;
      const edits = queue.filter(item => item.operation.instanceId === entry.operation.instanceId);
      const last = edits[edits.length - 1].operation;
      const current = entry.issue.current;
      const zone = state.today?.timezone ?? 'UTC';
      return <Card key={entry.operation.operationId}>
        <Text style={styles.subtitle}>需要确认 · {entry.title}</Text>
        <Text style={styles.error}>{entry.issue.message}</Text>
        <Text style={styles.body}>本机 · {edits.map(item => describe(item.operation, zone)).join(' → ')}</Text>
        <Text style={styles.body}>服务端 · {current ? describe(current.record, zone) : '此操作不可应用'}</Text>
        {entry.issue.canRetry && (!last.postponedTo || last.postponedTo > (state.syncedAt ?? '')) &&
          <Button label="按最新版本提交本机最后一次选择" disabled={state.running} onPress={() => store.resolve(entry, true)} />}
        <Button secondary label="放弃该行动的本机修改" disabled={state.running} onPress={() => store.resolve(entry, false)} />
      </Card>;
    })}
    <Button secondary label={queue.length ? '重新同步' : '刷新今日安排'} busy={state.running} onPress={refresh} />
  </>;

  if (!today) {
    if (!state.needsSettings && !error && !queue.length && !state.today && !message) {
      return <ScreenState loading message="正在加载今日安排…" />;
    }
    return <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Card>
        <Text style={styles.subtitle}>{state.needsSettings ? '还没有时间偏好' : '暂时没有今日安排'}</Text>
        <Text style={styles.body}>{state.needsSettings ? '需要先设置目标和可用时段，再确认计划。' : '请联网获取今天的安排。'}</Text>
        {state.needsSettings && <Button secondary label="设置目标与偏好" onPress={() => router.push('/settings')} />}
      </Card>
      {syncInfo}
    </ScrollView>;
  }

  const instances = [...today.instances].sort((left, right) => Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt));
  const completed = instances.filter(instance => instance.record?.status === 'completed').length;
  const duration = instances.reduce((total, instance) => total + instance.action.durationMinutes, 0);
  const next = today.plan?.status === 'active' ? instances.find(instance =>
    instance.record?.status !== 'completed' && instance.record?.status !== 'skipped') : undefined;
  const target = instances.findIndex(item => item.id === reminder);
  if (target > 0) instances.unshift(...instances.splice(target, 1));

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={state.running} onRefresh={refresh} />}>
      <View style={styles.heading}>
        <Text style={styles.body}>{today.date} · {today.timezone}{isPreview ? ' · 本机预览' : ''}</Text>
        <Text accessibilityRole="header" style={styles.title}>{goalTitle ?? '今日安排'}</Text>
      </View>
      {today.plan ? (
        <Card>
          <Text style={styles.subtitle}>{today.plan.status === 'paused' ? '计划已暂停' : `已完成 ${completed} / ${instances.length}`}</Text>
          <Text style={styles.body}>今日预计投入 {duration} 分钟 · 计划 v{today.plan.version}</Text>
          {next && <Text style={styles.body}>下一项 · {localTime(next.scheduledAt, today.timezone)} {next.action.title}</Text>}
        </Card>
      ) : (
        <Card>
          <Text style={styles.subtitle}>还没有计划</Text>
          <Text style={styles.body}>设置目标并确认计划后，今日行动会显示在这里。</Text>
          <Button secondary label="设置目标与偏好" onPress={() => router.push('/settings')} />
        </Card>
      )}
      {syncInfo}
      {prompt && <Card key={prompt.id}>
        <View onLayout={() => {
          if (shown.current.has(prompt.id)) return;
          shown.current.add(prompt.id);
          prompt.onShown();
        }}>
          <Text style={styles.subtitle}>{prompt.title}</Text>
          <Text style={styles.body}>{prompt.message}</Text>
        </View>
        <Button label="查看详情" onPress={() => dismiss(true)} />
        <Button secondary label="稍后再看" onPress={() => dismiss(false)} />
      </Card>}
      {today.plan && instances.length === 0 &&
        <Card><Text style={styles.body}>今天没有需要执行的行动。</Text></Card>}
      {instances.map(instance => {
        const status = instance.record?.status;
        const pending = queue.filter(entry => entry.operation.instanceId === instance.id);
        const editable = !pending.some(entry => entry.issue) && today.plan?.status === 'active' && status !== 'completed' && status !== 'skipped';
        return (
          <Card key={instance.id}>
            {instance.id === reminder && <Text style={styles.body}>本次提醒</Text>}
            <Text style={styles.subtitle}>{instance.action.title}</Text>
            <Text style={styles.body}>{localTime(instance.scheduledAt, today.timezone)} · {instance.action.durationMinutes} 分钟 · {status ? statusLabels[status] : '待执行'}</Text>
            {pending.length > 0 && <Text style={styles.body}>{pending.some(item => item.issue)
              ? '有冲突，请在上方处理' : state.running ? '同步中…' : '已保存在本机 · 待同步'}</Text>}
            {instance.record?.reasonCode && <Text style={styles.body}>跳过原因 · {reasons.find(reason => reason.code === instance.record?.reasonCode)?.label}</Text>}
            {editable && (
              <View style={styles.actions}>
                <View style={styles.action}><Button label="完成" onPress={() => record(instance, 'completed')} /></View>
                <View style={styles.action}><Button secondary label="推迟" disabled={!state.preferences} onPress={() => showPostpone(instance, today)} /></View>
                <View style={styles.action}><Button secondary label="跳过" onPress={() => setSelection({ id: instance.id, kind: 'skip' })} /></View>
              </View>
            )}
            {editable && selection?.id === instance.id && (
              <View style={styles.heading}>
                <Text style={styles.body}>{selection.kind === 'skip' ? '选择跳过原因' : '选择今天的可用时间'}</Text>
                {selection.kind === 'skip' ? reasons.map(reason =>
                  <Button key={reason.code ?? 'none'} secondary label={reason.label}
                    onPress={() => record(instance, 'skipped', reason.code)} />
                ) : selection.times.map(time =>
                  <Button key={time} secondary label={localTime(time, today.timezone)}
                    onPress={() => record(instance, 'postponed', null, time)} />
                )}
                {selection.kind === 'postpone' && selection.times.length === 0 &&
                  <Text style={styles.body}>今天已没有可推迟的时段。</Text>}
                <Button secondary label="取消" onPress={() => setSelection(undefined)} />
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
