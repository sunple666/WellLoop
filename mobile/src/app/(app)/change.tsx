/**
 * B5 自动维护变更与撤销（任务 B05）。
 * - 即时展示变更前后差异、原因、服务端计算的撤销期限与固定撤销入口。
 * - 撤销须联网执行；成功后刷新计划与提醒（由 A 的调度入口完成），失败保留真实状态可重试。
 * - 页面只展示期限，不以客户端倒计时决定撤销是否有效。
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import type { Plan } from '@wellloop/contracts/types';
import {
  ApiError,
  fetchCurrentChange,
  getOrCreateRequestId,
  isDemoMode,
  undoChange,
} from '../../features/b/api';
import {
  Button,
  Card,
  KeyValue,
  Screen,
  StateLine,
  statusIcon,
} from '../../features/b/components/ui';
import { formatUndoDeadline } from '../../features/b/rules';
import type { ChangeView } from '../../features/b/viewmodels';
import { outputSourceLabels } from '../../features/b/viewmodels';

const UNDO_SCOPE = 'change-undo';

export default function ChangeScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [change, setChange] = useState<ChangeView | null>(null);
  const [serverTime, setServerTime] = useState(new Date().toISOString());
  const [undoing, setUndoing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const current = await fetchCurrentChange();
      setChange(current);
      // 期限的判断是否来自服务端由接口提供；客户端仅记录展示时的服务端时间。
      setServerTime(new Date().toISOString());
    } catch (e) {
      setError(e instanceof Error ? e.message : '变更加载失败');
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
        const current = await fetchCurrentChange();
        if (active) {
          setChange(current);
          setServerTime(new Date().toISOString());
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : '变更加载失败');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  async function handleUndo() {
    if (!change) return;
    const requestId = getOrCreateRequestId(UNDO_SCOPE);
    setUndoing(true);
    setError(null);
    setNotice(null);
    try {
      const plan: Plan = await undoChange(change.id, requestId);
      setNotice(`撤销成功：已恢复到前一有效计划 v${plan.version}，请返回今日刷新行动与提醒`);
      setChange(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NETWORK_ERROR') {
        setNotice(`撤销结果未知：请稍后用同一 requestId=${requestId} 重试查询，避免重复撤销`);
      } else if (e instanceof ApiError && (e.code === 'UNDO_WINDOW_CLOSED' || e.code === 'UNDO_EXPIRED')) {
        setError('撤销窗口已按服务端时间关闭，无法撤销');
      } else {
        setError(e instanceof Error ? e.message : '撤销失败，当前计划保持不变，可重试');
      }
    } finally {
      setUndoing(false);
    }
  }

  return (
    <Screen
      title="自动维护与撤销"
      subtitle="自动变更生效后立即告知；当前版本与撤销期限持续可见。"
      demo={isDemoMode()}
      loading={loading}
      error={error}
      onRetry={() => void load()}
    >
      {!change ? (
        <Card title="当前没有可撤销的自动变更">
          <StateLine tone="info" icon={statusIcon.empty} text="计划发生自动维护后，差异与撤销入口会显示在这里。" />
          <Button label="返回今日" variant="secondary" onPress={() => router.back()} />
        </Card>
      ) : (
        <>
          <StateLine
            tone="warning"
            icon="!"
            text={`已生效的自动维护：来源 ${outputSourceLabels[change.source] ?? change.source}，目标计划 v${change.nextPlanVersion}`}
          />
          <Card title="变更前后对比">
            {change.changes.map((item, index) => (
              <KeyValue
                key={`${item.field}-${index}`}
                label={item.field}
                value={`${item.before} → ${item.after}`}
              />
            ))}
            <StateLine tone="info" icon="i" text={`变更原因：${change.reason}`} />
          </Card>

          <Card title="撤销">
            <StateLine
              tone="info"
              icon="◷"
              text={formatUndoDeadline(change.undoDeadline, serverTime)}
            />
            <KeyValue label="撤销期限（服务端）" value={change.undoDeadline} />
            {change.undoable ? (
              <Button
                label={undoing ? '撤销中…' : '一键撤销并刷新计划'}
                variant="danger"
                onPress={handleUndo}
                loading={undoing}
                accessibilityHint="撤销联网执行；成功后需要返回今日页刷新行动与提醒"
              />
            ) : (
              <StateLine tone="neutral" icon={statusIcon.canceled} text="该变更不可撤销" />
            )}
          </Card>

          {notice ? <StateLine tone="info" icon={statusIcon.processing} text={notice} /> : null}
          <Button label="返回今日" variant="secondary" onPress={() => router.back()} />
        </>
      )}
    </Screen>
  );
}
