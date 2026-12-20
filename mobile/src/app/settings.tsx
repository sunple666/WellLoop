/**
 * B1 目标与偏好（任务 B01）。
 * - 单一主要目标从 D 的审核主题中选择，不接收自由文本。
 * - 可用时段、提醒上限、免打扰、时区接入 C 的 /goal、/preferences。
 * - 校验失败保留输入并给出明确反馈；自主权单独走 D 的 /autonomy，不被偏好接口覆盖。
 */
import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { AvailableSlot, ContentTopic, Goal, Preferences } from '@wellloop/contracts/types';
import {
  fetchGoal,
  fetchPreferences,
  fetchTopics,
  isDemoMode,
  saveGoal,
  savePreferences,
} from '../features/b/api';
import {
  Button,
  Card,
  ChoiceGroup,
  KeyValue,
  Screen,
  StateLine,
  statusIcon,
  ToggleRow,
} from '../features/b/components/ui';
import {
  toPreferencesUpdate,
  validatePreferencesDraft,
  type PreferencesDraft,
} from '../features/b/rules';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
const inputStyle = {
  borderWidth: 1,
  borderColor: '#8B9A90',
  borderRadius: 8,
  minHeight: 48,
  padding: 10,
  fontSize: 16,
  color: '#1F2A24',
  backgroundColor: '#FFFFFF',
};

export default function SettingsScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [topics, setTopics] = useState<ContentTopic[]>([]);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);

  const [goalCode, setGoalCode] = useState<string | null>(null);
  const [draft, setDraft] = useState<PreferencesDraft>({
    timezone: 'Asia/Shanghai',
    availableSlots: [{ weekdays: [1, 2, 3, 4, 5], start: '18:00', end: '19:00' }],
    reminderLimit: 2,
    quietHours: null,
  });
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('07:00');

  const [savingGoal, setSavingGoal] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const [loadedTopics, loadedGoal, loadedPreferences] = await Promise.all([
          fetchTopics(),
          fetchGoal(),
          fetchPreferences(),
        ]);
        if (!active) return;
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
          setQuietEnabled(loadedPreferences.quietHours !== null);
          if (loadedPreferences.quietHours) {
            setQuietStart(loadedPreferences.quietHours.start);
            setQuietEnd(loadedPreferences.quietHours.end);
          }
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
  }, []);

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

  async function handleSaveGoal() {
    if (!goalCode) {
      setFieldErrors((previous) => ({ ...previous, goalCode: '请选择一个主要目标主题' }));
      return;
    }
    setSavingGoal(true);
    setActionError(null);
    setNotice(null);
    try {
      const saved = await saveGoal({ goalCode, baseRevision: goal?.revision ?? 0 });
      setGoal(saved);
      setNotice(`目标已保存：${saved.goalCode}（revision ${saved.revision}）`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '目标保存失败');
    } finally {
      setSavingGoal(false);
    }
  }

  async function handleSavePreferences() {
    const errors = validatePreferencesDraft(draft);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setActionError('存在校验错误，输入内容已保留，请修正后再保存');
      return;
    }
    setSavingPrefs(true);
    setActionError(null);
    setNotice(null);
    try {
      const saved = await savePreferences(toPreferencesUpdate(draft, preferences?.revision ?? 0));
      setPreferences(saved);
      setNotice('偏好已保存，服务端 revision 已更新');
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '偏好保存失败');
    } finally {
      setSavingPrefs(false);
    }
  }

  return (
    <Screen
      title="目标与偏好"
      subtitle="设置单一主要目标与行动时段。校验失败会保留输入；自主权需单独设置。"
      demo={isDemoMode()}
      loading={loading}
      error={loadError}
      onRetry={() => {
        setLoadError(null);
        setLoading(true);
      }}
    >
      <Card title="主要目标">
        {topics.length === 0 ? (
          <StateLine
            tone="warning"
            icon={statusIcon.empty}
            text="暂无审核通过的目标主题，不能使用自由文本目标；请稍后重试。"
          />
        ) : (
          <ChoiceGroup
            label="选择一个主要目标"
            options={topics.map((topic) => ({ value: topic.code, label: topic.title }))}
            value={goalCode}
            onChange={(value) => {
              setGoalCode(value);
              setFieldErrors({});
            }}
          />
        )}
        {fieldErrors.goalCode ? (
          <StateLine tone="error" icon={statusIcon.error} text={fieldErrors.goalCode} />
        ) : null}
        <Button label="保存目标" onPress={handleSaveGoal} loading={savingGoal} />
      </Card>

      <Card title="时区与提醒">
        <Text style={{ fontSize: 15 }}>时区（IANA 名称）</Text>
        <TextInput
          accessibilityLabel="时区"
          value={draft.timezone}
          onChangeText={(value) => updateDraft({ timezone: value })}
          autoCapitalize="none"
          style={inputStyle}
        />
        {fieldErrors.timezone ? (
          <StateLine tone="error" icon={statusIcon.error} text={fieldErrors.timezone} />
        ) : null}
        <Text style={{ fontSize: 15 }}>每日提醒上限（0–10）</Text>
        <TextInput
          accessibilityLabel="提醒上限"
          value={String(draft.reminderLimit)}
          onChangeText={(value) => updateDraft({ reminderLimit: Number(value) })}
          keyboardType="number-pad"
          style={inputStyle}
        />
        {fieldErrors.reminderLimit ? (
          <StateLine tone="error" icon={statusIcon.error} text={fieldErrors.reminderLimit} />
        ) : null}
      </Card>

      <Card title="可用时段">
        {draft.availableSlots.map((slot, index) => (
          <View key={`slot-${index}`} style={{ gap: 6 }}>
            <Text style={{ fontSize: 15, fontWeight: '600' }}>时段 {index + 1}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {WEEKDAYS.map((day) => {
                const selected = slot.weekdays.includes(day);
                return (
                  <Button
                    key={day}
                    label={`${selected ? '✓' : '○'} 周${day}`}
                    variant={selected ? 'primary' : 'secondary'}
                    onPress={() => toggleWeekday(index, day)}
                  />
                );
              })}
            </View>
            <TextInput
              accessibilityLabel={`时段 ${index + 1} 开始时间`}
              value={slot.start}
              onChangeText={(value) => updateSlot(index, { start: value })}
              placeholder="HH:mm"
              style={inputStyle}
            />
            <TextInput
              accessibilityLabel={`时段 ${index + 1} 结束时间`}
              value={slot.end}
              onChangeText={(value) => updateSlot(index, { end: value })}
              placeholder="HH:mm"
              style={inputStyle}
            />
            <Button
              label="删除该时段"
              variant="secondary"
              onPress={() => updateDraft({ availableSlots: draft.availableSlots.filter((_, i) => i !== index) })}
            />
          </View>
        ))}
        <Button
          label="添加时段"
          variant="secondary"
          onPress={() =>
            updateDraft({
              availableSlots: [
                ...draft.availableSlots,
                { weekdays: [1, 2, 3, 4, 5], start: '18:00', end: '19:00' },
              ],
            })
          }
        />
        {fieldErrors.availableSlots ? (
          <StateLine tone="error" icon={statusIcon.error} text={fieldErrors.availableSlots} />
        ) : null}
      </Card>

      <Card title="免打扰（可跨午夜）">
        <ToggleRow
          label="启用免打扰"
          value={quietEnabled}
          canEnable
          onChange={(enabled) => {
            setQuietEnabled(enabled);
            setActionError(null);
            if (enabled) {
              const quietHours = { start: quietStart, end: quietEnd };
              setDraft((previous) => ({ ...previous, quietHours }));
            } else {
              setDraft((previous) => ({ ...previous, quietHours: null }));
            }
          }}
        />
        {quietEnabled ? (
          <>
            <TextInput
              accessibilityLabel="免打扰开始时间"
              value={quietStart}
              onChangeText={(value) => {
                setQuietStart(value);
                setDraft((previous) => ({ ...previous, quietHours: { start: value, end: quietEnd } }));
              }}
              placeholder="HH:mm"
              style={inputStyle}
            />
            <TextInput
              accessibilityLabel="免打扰结束时间"
              value={quietEnd}
              onChangeText={(value) => {
                setQuietEnd(value);
                setDraft((previous) => ({ ...previous, quietHours: { start: quietStart, end: value } }));
              }}
              placeholder="HH:mm"
              style={inputStyle}
            />
          </>
        ) : null}
        {fieldErrors.quietHours ? (
          <StateLine tone="error" icon={statusIcon.error} text={fieldErrors.quietHours} />
        ) : null}
      </Card>

      <Button label="保存偏好" onPress={handleSavePreferences} loading={savingPrefs} />
      {actionError ? <StateLine tone="error" icon={statusIcon.error} text={actionError} /> : null}
      {notice ? <StateLine tone="success" icon={statusIcon.success} text={notice} /> : null}

      <Card title="自主权（单独设置）">
        <KeyValue label="当前策略" value="在“我的 → 自主权”查看" />
        <Button label="前往自主权设置" variant="secondary" onPress={() => router.push('/autonomy')} />
      </Card>
    </Screen>
  );
}
