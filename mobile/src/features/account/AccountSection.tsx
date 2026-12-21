import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, colors } from '../../components/ui';
import { ApiError, isPreview } from '../../lib/api';
import { clearSession, request, useSession } from '../../lib/use-session';
import { useToday } from '../today/TodayProvider';

export function AccountSection() {
  const session = useSession();
  const { state, store } = useToday();
  const [confirmLoss, setConfirmLoss] = useState(false);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (session.status !== 'signedIn') return null;

  async function signOut() {
    if (inFlight.current) return;
    if (store.getState().queue.length && !confirmLoss) {
      setConfirmLoss(true);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await request<{ loggedOut: true }>('/auth/logout', { method: 'POST' });
      await clearSession();
    } catch (failure) {
      if (!(failure instanceof ApiError && failure.status === 401)) {
        setError(failure instanceof Error ? failure.message : '退出失败，请重试。');
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text style={{ color: colors.text }}>{session.session.user.email}</Text>
      {isPreview && <Text style={{ color: colors.muted }}>本机预览账号</Text>}
      {error !== '' && <Text accessibilityRole="alert" style={{ color: '#963523' }}>{error}</Text>}
      {confirmLoss && state.queue.length > 0 && <>
        <Text style={{ color: '#963523' }}>退出会删除本机 {state.queue.length} 条未同步操作，建议先回到今日页同步。</Text>
        <Button label="取消退出" disabled={busy} onPress={() => setConfirmLoss(false)} />
      </>}
      <Button secondary label={busy ? '正在退出…' : confirmLoss && state.queue.length ? '放弃未同步操作并退出' : '退出登录'} busy={busy} onPress={signOut} />
    </Card>
  );
}
