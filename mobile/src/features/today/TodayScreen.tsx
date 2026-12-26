import {OtherReason,useOtherReason} from '../../components/OtherReason';
import type { Instance, ReasonCode, RecordState, RecordStatus, TodayResult } from '@wellloop/contracts/types';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Landscape, ProgressRing } from '../../components/Illustration';
import { Button, Card, ScreenState, colors, ui } from '../../components/ui';
import { isPreview } from '../../lib/api';
import { request } from '../../lib/use-session';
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
type Selection = { id: string; kind: 'skip'; other?: boolean } | { id: string; kind: 'postpone'; times: string[] };


function describe(record: RecordState | null, zone: string) {
  if (!record) return '待执行';
  if (record.postponedTo) return '推迟到 ' + localTime(record.postponedTo, zone);
  const reason = reasons.find(item => item.code === record.reasonCode);
  return statusLabels[record.status] + (record.status === 'skipped' ? ' · ' + reason?.label : '');
}

export function TodayScreen() {
  const other = useOtherReason();
  const { state, store, prompts, setPrompts, foreground } = useToday();
  const { reminder } = useLocalSearchParams<{ reminder?: string }>();
  const { queue, goalTitle, error, message } = state;
  const today = visibleDay(state);
  const [selection, setSelection] = useState<Selection>();
  const [focused, setFocused] = useState(false);
  const [nextAction, setNextAction] = useState<{ date: string; timezone: string; instance: Instance } | null>(null);
  const shown = useRef(new Set<string>());
  const currentDate = today?.date;
  const currentTimezone = today?.timezone;
  const planKey = today?.plan ? today.plan.id + ':' + today.plan.version : '';
  const todayCount = today?.instances.length ?? 0;
  const prompt = foreground && focused && !selection && !state.running && !queue.some(entry => entry.issue)
    ? prompts.find(item => item.kind === 'change') ?? prompts[0] : undefined;

  function dismiss(open: boolean) {
    if (!prompt) return;
    setPrompts(prompts.filter(item => item.id !== prompt.id));
    if (open) prompt.onOpen();
    else prompt.onLater();
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      if (!currentDate || !currentTimezone || !planKey || todayCount > 0) {
        setNextAction(null);
        return;
      }
      const base = Date.parse(currentDate + 'T00:00:00.000Z');
      for (let offset = 1; offset <= 7; offset += 1) {
        const date = new Date(base + offset * 86400000).toISOString().slice(0, 10);
        try {
          const result = await request<TodayResult>(`/today?date=${date}`);
          if (!active) return;
          if (result.instances.length > 0) {
            const first = [...result.instances].sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))[0];
            setNextAction({ date, timezone: result.timezone, instance: first });
            return;
          }
        } catch {
          return;
        }
      }
      if (active) setNextAction(null);
    })();
    return () => { active = false; };
  }, [currentDate, currentTimezone, planKey, todayCount]);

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
    store.record(instance, { status, reasonCode, postponedTo, ...(reasonCode==='other'?other.detail:{}) });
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
    {(error || queue.length > 0) && <Button secondary label={queue.length ? '重新同步' : '重新加载'} busy={state.running} onPress={refresh} />}
  </>;

  const refreshButton = <Pressable accessibilityRole="button" accessibilityLabel="刷新今日安排"
    disabled={state.running} onPress={refresh} style={styles.refresh}>
    {state.running ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="refresh" size={22} color={colors.primary} />}
  </Pressable>;

  if (!today && !state.needsSettings && !error && !queue.length && !state.today && !message) {
    return <ScreenState loading message="正在加载今日安排…" />;
  }
  if (!today || !today.plan) {
    const setup = state.needsSettings || !!today;
    return <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <View style={styles.between}><Text style={ui.title}>今日计划</Text>{refreshButton}</View>
      {setup ? <Card>
        <View style={{ width: '100%', aspectRatio: 1.9, borderRadius: 16, overflow: 'hidden' }}><Landscape /></View>
        <Text style={ui.title}>从一个小目标开始</Text>
        <Text style={ui.copy}>选择想改善的习惯和空闲时间。预览每项行动，确认后再开始。</Text>
        <Button label="设置目标与偏好" onPress={() => router.push('/settings')} />
      </Card> : <Card>
        <Ionicons name="cloud-offline-outline" size={32} color={colors.primary} />
        <Text style={ui.section}>暂时没有今日安排</Text>
        <Text style={ui.copy}>请联网获取今天的安排。</Text>
      </Card>}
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
      <View style={styles.between}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.body}>{Number(today.date.slice(5,7))} 月 {Number(today.date.slice(-2))} 日 · 星期{'日一二三四五六'[new Date(today.date).getUTCDay()]}{isPreview ? ' · 本机预览' : ''}</Text>
          <Text accessibilityRole="header" style={ui.title}>今日计划</Text>
        </View>
        {refreshButton}
      </View>
      <View style={styles.hero}>
        <View style={styles.between}>
          <View style={{ flex: 1, gap: 7 }}>
            <Text style={{ color: colors.lime, fontWeight: '700', fontSize: 15 }}>{goalTitle ?? '我的目标'}</Text>
            <Text style={styles.progress}>{today.plan.status === 'paused' ? '计划已暂停' : `已完成 ${completed} / ${instances.length}`}</Text>
            <Text style={styles.light}>预计 {duration} 分钟 · 已跳过 {instances.filter(i => i.record?.status === 'skipped').length} 项</Text>
          </View>
          <ProgressRing value={instances.length ? completed / instances.length : null} label={`今天已完成 ${completed} 项，共 ${instances.length} 项`} />
        </View>
        {today.plan.status === 'active' && instances.length > 0 && <View style={styles.next}>
          <Ionicons name={next ? 'time-outline' : 'checkmark-circle-outline'} size={19} color={colors.lime} />
          <Text style={[styles.light, { flex: 1 }]}>{next ? '下一项 · ' + localTime(next.scheduledAt, today.timezone) + '  ' + next.action.title :
            completed === instances.length ? '今天的行动全部完成了' : '今天的行动都已记录'}</Text>
        </View>}
      </View>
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
        <Card>
          <Text style={styles.body}>今天剩余时段没有可执行的行动。</Text>
          {nextAction
            ? <Text style={styles.body}>下一项：{nextAction.date} {localTime(nextAction.instance.scheduledAt, nextAction.timezone)} · {nextAction.instance.action.title}</Text>
            : <Text style={styles.body}>计划会按每周模板继续进行。</Text>}
          <Text style={styles.body}>如果今天的可用时段已过，系统不会补生成今天的行动。</Text>
        </Card>}
      {!!instances.length && <View style={styles.between}>
        <Text style={ui.section}>行动清单</Text><Text style={styles.body}>{today.timezone}</Text>
      </View>}
      {instances.map(instance => {
        const status = instance.record?.status;
        const pending = queue.filter(entry => entry.operation.instanceId === instance.id);
        const editable = !pending.some(entry => entry.issue) && today.plan?.status === 'active' && status !== 'completed' && status !== 'skipped';
        return (
          <Card key={instance.id}>
            {instance.id === reminder && <Text style={styles.body}>本次提醒</Text>}
            <View style={ui.row}>
              <View style={[styles.icon, status === 'skipped' && { backgroundColor: '#FAEBD9' }]}>
                <Ionicons size={23} color={status === 'skipped' ? colors.warning : colors.primary}
                  name={status === 'completed' ? 'checkmark-circle' : status === 'skipped' ? 'play-skip-forward-outline' :
                    status === 'postponed' ? 'time-outline' : 'leaf-outline'} />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={ui.section}>{instance.action.title}</Text>
                <Text style={styles.body}>{localTime(instance.scheduledAt, today.timezone)} · {instance.action.durationMinutes} 分钟</Text>
              </View>
              <Text style={{ color: status === 'skipped' ? colors.warning : colors.primary, fontWeight: '600' }}>{status ? statusLabels[status] : '待执行'}</Text>
            </View>
            {pending.length > 0 && <Text style={styles.body}>{pending.some(item => item.issue)
              ? '有冲突，请在上方处理' : state.running ? '同步中…' : '已保存在本机 · 待同步'}</Text>}
            {instance.record?.reasonCode && <Text style={styles.body}>跳过原因 · {reasons.find(reason => reason.code === instance.record?.reasonCode)?.label}</Text>}
            {editable && selection?.id !== instance.id && (
              <View style={styles.actions}>
                <View style={styles.action}><Button label="完成" onPress={() => record(instance, 'completed')} /></View>
                <View style={styles.action}><Button secondary label="推迟" disabled={!state.preferences} onPress={() => showPostpone(instance, today)} /></View>
                <View style={styles.action}><Button secondary label="跳过" onPress={() => setSelection({ id: instance.id, kind: 'skip' })} /></View>
              </View>
            )}
            {editable && selection?.id === instance.id && (
              <View style={styles.heading}>
                <Text style={styles.body}>{selection.kind === 'skip' ? '选择跳过原因' : '选择今天的可用时间'}</Text>
                <View style={styles.actions}>
                {selection.kind === 'skip' ? reasons.map(reason =>
                  <Button key={reason.code ?? 'none'} secondary label={reason.label}
                    onPress={() => {
                      if(reason.code==='other'){other.reset();setSelection({id:instance.id,kind:'skip',other:true});}
                      else record(instance,'skipped',reason.code);
                    }} />
                ) : selection.times.map(time =>
                  <Button key={time} secondary label={localTime(time, today.timezone)}
                    onPress={() => record(instance, 'postponed', null, time)} />
                )}
                </View>
                {selection.kind==='skip' && selection.other && <>
                  <OtherReason state={other} />
                  <Button label="确认跳过" disabled={!other.valid} onPress={()=>record(instance,'skipped','other')} />
                </>}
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
  between: { ...ui.row, justifyContent: 'space-between' },
  hero: { backgroundColor: colors.primary, borderRadius: 24, padding: 20, gap: 16 },
  progress: { fontSize: 24, color: '#FFFFFF', fontWeight: '800' },
  light: { color: '#EFF7EC', fontSize: 14, lineHeight: 21 },
  next: { ...ui.row, gap: 8, paddingTop: 13, borderTopColor: '#417865', borderTopWidth: 1 },
  refresh: { width: 48, height: 48, backgroundColor: colors.mint, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 44, height: 44, backgroundColor: colors.mint, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  page: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 600, alignSelf: 'center', padding: 18, paddingBottom: 36, gap: 14 },
  heading: { gap: 8 },
  title: { fontSize: 27, fontWeight: '700', color: colors.primary },
  subtitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  body: { color: colors.muted, lineHeight: 22 },
  error: { color: '#963523' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: { minWidth: 66, flex: 1 },
});
