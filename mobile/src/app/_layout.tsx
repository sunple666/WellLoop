import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { colors, ScreenState } from '../components/ui';
import { retrySessionRestore, useSessionLifecycle } from '../lib/use-session';
// Register account cleanup even if restored credentials expire before protected routes mount.
import '../features/today/TodayProvider';

export default function RootLayout() {
  const session = useSessionLifecycle();
  if (session.status === 'loading') {
    return <ScreenState loading message="正在读取登录状态…" />;
  }
  if (session.status === 'error') {
    return <ScreenState message={session.message} onRetry={retrySessionRestore} />;
  }

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.primary,
        contentStyle: { backgroundColor: colors.background },
      }}>
        <Stack.Protected guard={session.status === 'signedOut'}>
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
          <Stack.Screen name="register" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={session.status === 'signedIn'}>
          <Stack.Screen name="(app)" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}
