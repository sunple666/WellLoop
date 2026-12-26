import { Stack } from 'expo-router';
import { colors } from '../../components/ui';
import { TodayProvider } from '../../features/today/TodayProvider';

export default function AppLayout() {
  return (
    <TodayProvider>
      <Stack screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.primary,
      }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="article" options={{ title: '健康知识' }} />
        <Stack.Screen name="settings" options={{ title: '目标与偏好' }} />
        <Stack.Screen name="draft" options={{ title: '计划预览' }} />
        <Stack.Screen name="autonomy" options={{ title: '自主权' }} />
        <Stack.Screen name="change" options={{ title: '变更与撤销' }} />
      </Stack>
    </TodayProvider>
  );
}
