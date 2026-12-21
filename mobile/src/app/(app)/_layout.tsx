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
      </Stack>
    </TodayProvider>
  );
}
