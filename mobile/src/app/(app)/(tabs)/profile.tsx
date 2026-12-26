import { useCallback, useState } from 'react';
import { Text, View, TextInput } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import type { CleanupProof, CleanupScope } from '@wellloop/contracts/types';
import { colors, ui } from '../../../components/ui';
import { clearSession } from '../../../lib/use-session';
import { AccountSection } from '../../../features/account/AccountSection';
import { useToday } from '../../../features/today/TodayProvider';
import { supported } from '../../../features/today/notifications';
import {
  ApiError, cleanupStatus, submitCleanup, fetchDataSummary, isDemoMode, reauthenticate, setPlanPaused,
} from '../../../features/b/api';
import { Button, Card, ChoiceGroup, KeyValue, Screen, StateLine, statusIcon } from '../../../features/b/components/ui';
import type { DataSummary } from '../../../features/b/viewmodels';

export default function ProfileScreen() {
  const router = useRouter();
  const { state, enabled, reminderStatus, toggleReminders, clearLocalData, store } = useToday();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<DataSummary | null>(null);
  const [manage, setManage] = useState(false);
  const [pending, setPending] = useState<CleanupScope | null>(null);
  const [password, setPassword] = useState('');
  const [proof, setProof] = useState<CleanupProof | null>(null);
  const [busy, setBusy] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const reload = useCallback(() => {
    if (submitted) return;
    let active = true;
    setLoading(true);
    setSummary(null);
    setError(null);
    fetchDataSummary()
      .then(data => { if (active) setSummary(data); })
      .catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      setPassword('');
    };
  }, [submitted]);
  useFocusEffect(reload);

  function cancelPending() {
    setProof(null);
    setPassword('');
    setPending(null);
    setManage(false);
    setActionError(null);
    setSubmitted(false);
  }

  async function togglePlanPaused() {
    if (planBusy || !summary?.planVersion) return;
    setPlanBusy(true);
    setError(null);
    setNotice(null);
    try {
      const paused = state.today?.plan?.status === 'paused';
      await setPlanPaused(!paused);
      await store.sync(true);
      reload();
      setNotice(paused ? '计划已恢复，今日行动重新生效。' : '计划已暂停，不再生成新的行动和提醒。');
    } catch (e) {
      setError(e instanceof Error ? e.message : '计划状态更新失败');
    } finally {
      setPlanBusy(false);
    }
  }

  async function handleReauth() {
    if (!summary || !pending || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      setProof(await reauthenticate(password, pending, summary.dataGeneration));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '身份复核失败');
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  async function handleExecute(query: boolean) {
    if (!proof || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const result = query ? await cleanupStatus(proof) : await submitCleanup(proof);
      if (result.state !== 'completed') {
        setSubmitted(true);
        setNotice('任务已受理，请稍后查询处理结果。');
        return;
      }
      if (proof.scope === 'account') {
        await clearSession();
        return;
      }
      await clearLocalData();
      cancelPending();
      setNotice('清除已完成，本机数据已更新。');
      if (!submitted) reload();
      void store.sync(true);
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'NETWORK_ERROR' || e.code === 'INVALID_RESPONSE' || e.status === 503)) {
        setSubmitted(true);
        setNotice('暂时无法确认结果，请查询原任务。');
      } else if (e instanceof ApiError && query && e.status === 404) {
        setSubmitted(false);
        setNotice('未查到任务，可使用原凭据重试或取消。');
      } else {
        setActionError(e instanceof Error ? e.message : '清理失败');
        if (e instanceof ApiError && e.code === 'REAUTH_REQUIRED') setProof(null);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title="账户与设置"
      demo={isDemoMode()}
      loading={loading}
      error={error}
      onRetry={reload}
    >
      <AccountSection />
      <Card title="我的计划">
        {summary && <>
          <KeyValue label="当前目标" value={summary.goalCode ? state.goalTitle ?? '已选择' : '未设置'} />
          <KeyValue label="计划状态" value={summary.planVersion ? state.today?.plan?.status === 'paused' ? '已暂停' : '已确认' : '尚未确认'} />
          <KeyValue label="累计记录" value={summary.recordCount + ' 项'} />
          {summary.preferences && <KeyValue label="时区" value={summary.preferences.timezone} />}
        </>}
        <Button label="目标与偏好" variant="secondary" onPress={() => router.push('/settings')} />
        {!summary?.planVersion && summary?.goalCode && summary.preferences &&
          <Button label="预览初始计划" onPress={() => router.push('/draft')} />}
        {summary?.planVersion && <>
          <Button label={state.today?.plan?.status === 'paused' ? '恢复计划' : '暂停计划'} variant="secondary"
            loading={planBusy} onPress={() => void togglePlanPaused()} />
          <Button label="自主权" variant="secondary" onPress={() => router.push('/autonomy')} />
          <Button label="变更与撤销" variant="secondary" onPress={() => router.push('/change')} />
        </>}
      </Card>
      {!isDemoMode() && <Card title="行动提醒">
        <StateLine icon="i" text={supported ? reminderStatus : '可在 Android 设备上开启本地提醒。'} />
        {state.preferences && <KeyValue label="每日上限" value={state.preferences.reminderLimit + ' 次'} />}
        {state.preferences?.quietHours && <KeyValue label="免打扰" value={state.preferences.quietHours.start + '–' + state.preferences.quietHours.end} />}
        {supported && <Button label={enabled ? '关闭本机提醒' : '开启本机提醒'} onPress={toggleReminders} />}
      </Card>}
      {!isDemoMode() && summary && !submitted && <View style={{ gap: 10, paddingTop: 12, borderTopWidth: 1, borderColor: colors.border }}>
        <Text style={ui.section}>数据与隐私</Text>
        <Text style={ui.copy}>清除记录和删除账户都需要再次验证密码。操作完成后无法恢复。</Text>
        {!pending && <Button label={manage ? '收起管理选项' : '管理个人数据'} variant="secondary" onPress={() => setManage(!manage)} />}
      </View>}
      {!isDemoMode() && summary && !submitted && manage && (!pending ? (
        <Card title="清除与删除">
          <Text style={{ color: colors.danger, fontWeight: '600' }}>仅选择操作不会删除数据</Text>
          <ChoiceGroup
            label="选择操作"
            options={[
              { value: 'goal', label: '清除目标' },
              { value: 'preferences', label: '清除时间偏好' },
              { value: 'records', label: '清除行动记录' },
              { value: 'all', label: '整体清除' },
              { value: 'account', label: '删除账户（不可恢复）' },
            ]}
            value={null}
            onChange={(value) => {
              setPending(value as CleanupScope);
              setNotice(null);
              setActionError(null);
            }}
          />
        </Card>
      ) : (
        <Card title={pending === 'account' ? '删除前请确认' : '确认清除数据'}>
          <StateLine
            tone="error"
            icon="!"
            text={
              pending === 'account'
                ? '删除账户将清除会话、目标/偏好/记录以及关联的计划与审计数据，且不可恢复。'
                : pending === 'all'
                  ? '这将删除目标、偏好、计划和记录。未同步操作也将失效。'
                  : pending === 'records' ? '将删除行动记录，保留目标、偏好和计划。未同步操作也将失效。'
                  : `将清除${pending === 'goal' ? '目标' : '必要偏好'}和当前计划，保留历史记录。未同步操作将失效。`
            }
          />
          {!proof ? (
            <>
              <TextInput
                accessibilityLabel="账户密码"
                value={password}
                onChangeText={setPassword}
                editable={!busy}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                placeholder="输入账户密码进行身份复核"
                style={ui.field}
              />
              <Button label="验证密码" disabled={!password} onPress={handleReauth} loading={busy} />
            </>
          ) : (
            <StateLine tone="success" icon={statusIcon.success} text="身份复核通过" />
          )}
          <Button label="取消" variant="secondary" disabled={busy} onPress={cancelPending} />
          {proof && <Button
            label={busy ? '提交中…' : pending === 'account' ? '确认删除账户' : '确认执行清除'}
            variant="danger"
            onPress={() => handleExecute(false)}
            loading={busy}
          />}
        </Card>
      ))}
      {submitted && <Card title="查询清理状态">
        <Button label="查询处理结果" loading={busy} onPress={() => handleExecute(true)} />
      </Card>}
      {actionError && <StateLine tone="error" icon="!" text={actionError} />}
      {notice ? <StateLine tone="info" icon={statusIcon.info} text={notice} /> : null}
    </Screen>
  );
}
