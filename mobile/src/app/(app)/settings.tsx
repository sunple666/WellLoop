/**
 * B1 目标与偏好（任务 B01）。
 * - 单一主要目标从 D 的审核主题中选择，不接收自由文本。
 * - 可用时段、提醒上限、免打扰、时区接入 C 的 /goal、/preferences。
 * - 校验失败保留输入并给出明确反馈；自主权单独走 D 的 /autonomy，不被偏好接口覆盖。
 */
import { useEffect, useState } from 'react';
import { colors, ui } from '../../components/ui';
import { useToday } from '../../features/today/TodayProvider';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { AvailableSlot, Topic, Goal, Preferences } from '@wellloop/contracts/types';
import {
  fetchDataSummary,
  fetchGoal,
  fetchPreferences,
  fetchTopics,
  isDemoMode,
  saveGoal,
  savePreferences,
} from '../../features/b/api';
import {
  Button,
  Card,
  ChoiceGroup,
  KeyValue,
  Screen,
  StateLine,
  statusIcon,
  ToggleRow,
} from '../../features/b/components/ui';
import { TimeField } from '../../features/b/components/TimeField';
import {
  toPreferencesUpdate,
  validatePreferencesDraft,
  type PreferencesDraft,
} from '../../features/b/rules';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
const days = ['一', '二', '三', '四', '五', '六', '日'];

function TimeRange({ disabled, label, start, end, onChange }: {
  disabled: boolean; label: string; start: string; end: string;
  onChange: (value: {start: string; end: string}) => void;
}) {
  return <View style={ui.row}>
    <View style={{ flex: 1, minWidth: 0 }}>
      <TimeField label={label + '开始时间'} disabled={disabled} value={start}
        onChange={value => onChange({ start: value, end })} />
    </View>
    <Text style={ui.copy}>至</Text>
    <View style={{ flex: 1, minWidth: 0 }}>
      <TimeField label={label + '结束时间'} disabled={disabled} value={end}
        onChange={value => onChange({ start, end: value })} />
    </View>
  </View>;
}

function defaultSlot(): { start: string; end: string } {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai', hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date());
    const hour = Number(parts.find(part => part.type === 'hour')?.value ?? 18);
    const minute = Number(parts.find(part => part.type === 'minute')?.value ?? 0);
    let start = Math.ceil((hour * 60 + minute + 5) / 15) * 15;
    let end = start + 30;
    if (end > 23 * 60 + 55) {
      if (start <= 23 * 60 + 30) end = 23 * 60 + 55;
      else { start = 8 * 60; end = 9 * 60; }
    }
    const format = (value: number) => String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
    return { start: format(start), end: format(end) };
  } catch {
    return { start: '18:00', end: '19:00' };
  }
}

export default function SettingsScreen() {
  const router = useRouter();
  const [generation, setGeneration] = useState(0);
  const [retry, setRetry] = useState(0);
  const [activePlan, setActivePlan] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);

  const [goalCode, setGoalCode] = useState<string | null>(null);
  const [draft, setDraft] = useState<PreferencesDraft>({
    timezone: 'Asia/Shanghai',
    availableSlots: [{ weekdays: [...WEEKDAYS], ...defaultSlot() }],
    reminderLimit: 2,
    quietHours: null,
  });
  const { store } = useToday();
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const [loadedTopics, loadedGoal, loadedPreferences, overview] = await Promise.all([
          fetchTopics(),
          fetchGoal(),
          fetchPreferences(),
          fetchDataSummary(),
        ]);
        if (!active) return;
        setGeneration(overview.dataGeneration);
        setActivePlan(!isDemoMode() && overview.planVersion !== null);
        setTopics(loadedTopics);
        setGoal(loadedGoal);
        setPreferences(loadedPreferences);
        if (loadedGoal) setGoalCode(loadedGoal.goalCode);
        if (loadedPreferences) {
          setDraft({
            timezone: loadedPreferences.timezone,
            availableSlots: loadedPreferences.availableSlots.map((slot) => ({
              ...slot,
              weekdays: [...slot.weekdays],
            })),
            reminderLimit: loadedPreferences.reminderLimit,
            quietHours: loadedPreferences.quietHours
              ? { ...loadedPreferences.quietHours }
              : null,
          });

        }
      } catch (error) {
        if (active) setLoadError(error instanceof Error ? error.message : '加载失败');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [retry]);

  function updateDraft(patch: Partial<PreferencesDraft>) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setFieldErrors({});
    setActionError(null);
  }

  function toggleWeekday(index: number, day: number) {
    const slots = draft.availableSlots.map((slot) => ({ ...slot, weekdays: [...slot.weekdays] }));
    const weekdays = slots[index].weekdays;
    const position = weekdays.indexOf(day);
    if (position >= 0) weekdays.splice(position, 1);
    else weekdays.push(day);
    weekdays.sort((a, b) => a - b);
    updateDraft({ availableSlots: slots });
  }

  function updateSlot(index: number, patch: Partial<AvailableSlot>) {
    const slots = draft.availableSlots.map((slot) => ({ ...slot }));
    slots[index] = { ...slots[index], ...patch };
    updateDraft({ availableSlots: slots });
  }

  async function preview() {
    if (saving) return;
    const errors = validatePreferencesDraft(draft);
    if (!goalCode) errors.goalCode = '请先选择一个目标';
    setFieldErrors(errors);
    if (Object.keys(errors).length || !goalCode) {
      setActionError('请检查上方标红的设置后再保存。');
      return;
    }
    setSaving(true);
    setActionError(null);
    let savedGoal = false;
    try {
      if (goal?.goalCode !== goalCode) {
        const saved = await saveGoal({ goalCode, baseRevision: goal?.revision ?? 0, dataGeneration: generation });
        setGoal(saved);
        savedGoal = true;
      }
      const update = toPreferencesUpdate(draft, preferences?.revision ?? 0);
      if (!preferences || JSON.stringify(update) !== JSON.stringify(toPreferencesUpdate(preferences, preferences.revision))) {
        const saved = await savePreferences({ ...update, dataGeneration: generation });
        setPreferences(saved);
      }
      if (!isDemoMode()) void store.sync(true);
      router.push('/draft');
    } catch (e) {
      setActionError((savedGoal ? '目标已保存，偏好未保存。' : '') + (e instanceof Error ? e.message : '保存失败，请重试。'));
    } finally {
      setSaving(false);
    }
  }

  const selected = topics.find(item => item.code === goalCode);
  const quiet = draft.quietHours;
  const errorLine = (field: string) => fieldErrors[field] ?
    <StateLine tone="error" icon={statusIcon.error} text={fieldErrors[field]} /> : null;
  return (
    <Screen title={activePlan ? '当前安排' : '你的习惯计划'}
      subtitle={activePlan ? '计划已生效，目前可查看已保存的设置。' : '第 1 步，共 2 步 · 选择目标和时间'}
      demo={isDemoMode()} loading={loading} error={loadError} onRetry={() => setRetry(value => value + 1)}>
      {!loadError && (activePlan ? <>
        <Card title={selected?.title ?? '我的目标'}>
          {draft.availableSlots.map((slot, i) =>
            <KeyValue key={i} label={slot.weekdays.length === 7 ? '每天' : '周' + slot.weekdays.map(day => days[day-1]).join('、')}
              value={slot.start + ' – ' + slot.end} />)}
          <KeyValue label="时区" value={draft.timezone} />
          <KeyValue label="每日提醒上限" value={draft.reminderLimit + ' 次'} />
          <KeyValue label="免打扰" value={quiet ? quiet.start + ' – ' + quiet.end : '未开启'} />
        </Card>
        <Button label="返回今日" onPress={() => router.dismissTo('/')} />
      </> : <>
        <Card title="想从哪件事开始？">
          {topics.length ? <ChoiceGroup label="选一个主要目标" disabled={saving}
            options={topics.map(topic => ({ value: topic.code, label: topic.title }))}
            value={goalCode} onChange={value => { setGoalCode(value); setActionError(null); setFieldErrors({}); }} />
            : <StateLine tone="warning" icon="!" text="暂无可选目标，请稍后再试。" />}
          {errorLine('goalCode')}
        </Card>
        <Card title="什么时候有空？">
          <Text style={ui.copy}>只安排确认之后的行动。想今天开始，请选择今天稍后的时段；如果今天已过所选时段，今天不会补生成行动，计划从下一个匹配日期开始。</Text>
          {draft.availableSlots.map((slot, index) =>
            <View key={index} style={{ gap: 10 }}>
              <Text style={{ color: colors.primary, fontWeight: '700' }}>时段 {index+1} · 每周重复</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {WEEKDAYS.map(day => {
                  const checked = slot.weekdays.includes(day);
                  return <Pressable key={day} accessibilityRole="checkbox" accessibilityLabel={'周' + days[day-1]}
                    accessibilityState={{ checked, disabled: saving }} disabled={saving} onPress={() => toggleWeekday(index,day)}
                    style={{ flexGrow: 1, minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center',
                      borderRadius: 12, backgroundColor: checked ? colors.primary : colors.mint }}>
                    <Text style={{ fontWeight: '600', color: checked ? '#FFF' : colors.primary }}>{checked ? '✓ ' : ''}周{days[day-1]}</Text>
                  </Pressable>;
                })}
              </View>
              <TimeRange disabled={saving} label={'时段 ' + (index+1) + ' '} start={slot.start} end={slot.end} onChange={value => updateSlot(index,value)} />
              {draft.availableSlots.length > 1 && <Button label="删除这个时段" variant="secondary" disabled={saving}
                onPress={() => updateDraft({ availableSlots: draft.availableSlots.filter((_,i) => i !== index) })} />}
            </View>)}
          {errorLine('availableSlots')}
          <Button label="＋ 添加时段" variant="secondary" disabled={saving}
            onPress={() => updateDraft({ availableSlots: [...draft.availableSlots, { weekdays: [...WEEKDAYS], start: '08:00', end: '09:00' }] })} />
        </Card>
        <Card title="提醒与时区">
          <View style={ui.row}>
            <Text style={[ui.copy,{flex:1}]}>每天最多提醒</Text>
            <Button label="−" variant="secondary" disabled={saving || draft.reminderLimit === 0}
              onPress={() => updateDraft({reminderLimit: draft.reminderLimit - 1})} />
            <Text accessibilityLiveRegion="polite" style={ui.section}>{draft.reminderLimit} 次</Text>
            <Button label="＋" variant="secondary" disabled={saving || draft.reminderLimit === 10}
              onPress={() => updateDraft({reminderLimit: draft.reminderLimit + 1})} />
          </View>
          <ToggleRow label="开启免打扰" value={!!quiet}
            onChange={on => updateDraft({quietHours: on ? {start: '22:00',end: '07:00'} : null})} />
          {quiet && <TimeRange disabled={saving} label="免打扰" start={quiet.start} end={quiet.end}
            onChange={value => updateDraft({quietHours: value})} />}
          {errorLine('quietHours')}
          <Text style={ui.copy}>时区</Text>
          <TextInput style={ui.field} editable={!saving} accessibilityLabel="时区" autoCapitalize="none" value={draft.timezone}
            onChangeText={timezone => updateDraft({timezone})} />
          {errorLine('timezone')}
        </Card>
        {actionError && <StateLine tone="error" icon="!" text={actionError} />}
        <Button label="保存并预览计划" loading={saving} disabled={!topics.length} onPress={preview} />
        <Text style={ui.copy}>这会保存目标和偏好。下一步确认后，计划才会生效。</Text>
      </>)}
    </Screen>
  );
}
