import { PlaceholderScreen } from '../components/PlaceholderScreen';
import { useSession } from '../lib/use-session';

export default function SignIn() {
  const session = useSession();
  const expired = session.status === 'signedOut' && session.reason === 'expired';
  return (
    <PlaceholderScreen
      title={expired ? '登录已失效' : '欢迎使用 WellLoop'}
      description="登录页面开发中。可以先检查后端连接。"
    />
  );
}
