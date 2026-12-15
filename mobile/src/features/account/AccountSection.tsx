import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, colors } from '../../components/ui';
import { ApiError, isPreview } from '../../lib/api';
import { clearSession, request, useSession } from '../../lib/use-session';

export function AccountSection() {
  const session = useSession();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (session.status !== 'signedIn') return null;

  async function signOut() {
    if (inFlight.current) return;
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
      <Button secondary label={busy ? '正在退出…' : '退出登录'} busy={busy} onPress={signOut} />
    </Card>
  );
}
