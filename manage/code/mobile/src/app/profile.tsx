/**
 * B5/B06 我的：固定入口与数据管理（任务 B06）。
 * - 目标/时间偏好、提醒、自主权、变更记录集中为固定入口。
 * - 数据查看、目标/必要偏好清除及账户删除需确认与身份复核，展示处理中/结果反馈。
 * - 账户删除后由 A 清理本地缓存/队列/凭据；本页不自建本地清理实现。
 */
import { useEffect, useState } from 'react';
import { TextInput } from 'react-native';
import { useRouter } from 'expo-router';
import {
  clearData,
  deleteAccount,
  fetchDataSummary,
  fetchCurrentChange,
  isDemoMode,
  reauthenticate,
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
import type { DataSummary } from '../features/b/viewmodels';

type PendingAction = 'goal' | 'preferences' | 'all' | 'account' | null;

export default function ProfileScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<DataSummary | null>(null);
  const [hasChange, setHasChange] = useState(false);
  const [pending, setPending] = useState<PendingAction>(null);
  const [password, setPassword] = useState('');
  const [reauthToken, setReauthToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [data, change] = await Promise.all([
        fetchDataSummary(),
        fetchCurrentChange().catch(() => null),
      ]);
      setSummary(data);
      setHasChange(change !== null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '数据概览加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const [data, change] = await Promise.all([
          fetchDataSummary(),
          fetchCurrentChange().catch(() => null),
        ]);
        if (active) {
          setSummary(data);
          setHasChange(change !== null);
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : '数据概览加载失败');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  function cancelPending() {
    setPending(null);
    setPassword('');
    setReauthToken(null);
    setNotice('已取消，未提交任何清除或删除请求');
  }

  async function handleReauth() {
    if (!password) {
      setError('请输入账户密码以进行身份复核');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await reauthenticate(password);
      setReauthToken(result.reauthToken);
      setPassword('');
      setNotice('身份复核通过，请再次确认要执行的操作');
    } catch (e) {
      setError(e instanceof Error ? e.message : '身份复核失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleExecute() {
    if (!pending || !reauthToken) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (pending === 'account') {
        const result = await deleteAccount({ reauthToken });
        setTaskId(result.taskId);
        setNotice('账户删除请求已提交；本地凭据、缓存、队列和通知应由 A 的清理入口同步处理');
      } else {
        const result = await clearData({ reauthToken, scope: pending });
        setTaskId(result.taskId);
        setNotice('清除请求已提交；处理中的任务可通过状态入口查询，完成后请返回刷新');
      }
      setPending(null);
      setReauthToken(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '提交失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      title="我的"
      subtitle="固定入口：目标与偏好、提醒、自主权、变更记录与数据管理。"
      demo={isDemoMode()}
      loading={loading}
      error={error}
      onRetry={() => void load()}
    >
      <Card title="设置入口">
        <Button label="目标与偏好" variant="secondary" onPress={() => router.push('/settings')} />
        <Button label="自主权" variant="secondary" onPress={() => router.push('/autonomy')} />
        <Button
          label={hasChange ? '变更与撤销（有新的自动维护）' : '变更与撤销'}
          variant={hasChange ? 'primary' : 'secondary'}
          onPress={() => router.push('/change')}
        />
        <Button label="初始计划草案" variant="secondary" onPress={() => router.push('/draft')} />
      </Card>

      <Card title="个人数据">
        {summary ? (
          <>
            <KeyValue label="数据代次" value={String(summary.dataGeneration)} />
            <KeyValue label="当前目标" value={summary.goalCode ?? '未设置'} />
            <KeyValue
              label="偏好"
              value={summary.preferences
                ? `${summary.preferences.timezone} · 可用时段 ${summary.preferences.availableSlotsCount} 个 · 提醒上限 ${summary.preferences.reminderLimit}`
                : '未设置'}
            />
            <KeyValue label="有效记录数" value={String(summary.recordCount)} />
            <KeyValue label="计划版本" value={summary.planVersion ? `v${summary.planVersion}` : '无'} />
            <StateLine
              tone="info"
              icon="i"
              text="导出功能尚未实现（首版后置）；本页仅提供查看。"
            />
          </>
        ) : (
          <StateLine tone="neutral" icon={statusIcon.empty} text="暂无个人数据概览" />
        )}
      </Card>

      {!pending ? (
        <Card title="清除与删除">
          <SectionTitle>清除范围</SectionTitle>
          <ChoiceGroup
            label="选择操作"
            options={[
              { value: 'goal', label: '清除目标' },
              { value: 'preferences', label: '清除必要偏好' },
              { value: 'all', label: '整体清除' },
              { value: 'account', label: '删除账户（不可恢复）' },
            ]}
            value={null}
            onChange={(value) => {
              setPending(value as PendingAction);
              setNotice(null);
              setError(null);
            }}
          />
        </Card>
      ) : (
        <Card title={pending === 'account' ? '确认删除账户' : '确认清除数据'}>
          <StateLine
            tone="error"
            icon="!"
            text={
              pending === 'account'
                ? '删除账户将清除会话、目标/偏好/记录以及关联的计划与审计数据，且不可恢复。'
                : pending === 'all'
                  ? '整体清除将同时暂停计划并使旧同步操作失效。'
                  : `将清除${pending === 'goal' ? '目标' : '必要偏好'}，计划变化需另行确认。`
            }
          />
          {!reauthToken ? (
            <>
              <TextInput
                accessibilityLabel="账户密码"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                placeholder="输入账户密码进行身份复核"
                style={{
                  borderWidth: 1,
                  borderColor: '#8B9A90',
                  borderRadius: 8,
                  minHeight: 48,
                  padding: 10,
                  fontSize: 16,
                  color: '#1F2A24',
                  backgroundColor: '#FFFFFF',
                }}
              />
              <Button label="身份复核" onPress={handleReauth} loading={busy} />
            </>
          ) : (
            <StateLine tone="success" icon={statusIcon.success} text="身份复核通过" />
          )}
          <Button label="取消" variant="secondary" onPress={cancelPending} />
          <Button
            label={busy ? '提交中…' : pending === 'account' ? '确认删除账户' : '确认执行清除'}
            variant="danger"
            onPress={handleExecute}
            loading={busy || !reauthToken}
          />
        </Card>
      )}

      {taskId ? (
        <Card title="处理状态">
          <KeyValue label="任务编号" value={taskId} />
          <StateLine
            tone="info"
            icon={statusIcon.processing}
            text="处理中：完整状态查询入口尚未实现（后置范围），请稍后重新登录查看结果。"
          />
        </Card>
      ) : null}
      {notice ? <StateLine tone="info" icon={statusIcon.info} text={notice} /> : null}
    </Screen>
  );
}
