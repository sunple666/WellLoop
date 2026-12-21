import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Tabs } from 'expo-router';
import { colors } from '../../../components/ui';

export default function TabLayout() {
  const { bottom } = useSafeAreaInsets();
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
    <Tabs screenOptions={{
      headerShown: false,
      tabBarStyle: { borderTopColor: colors.border, backgroundColor: colors.surface, height: 64 + bottom, paddingTop: 5, paddingBottom: bottom + 6 },
      tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
      tabBarActiveTintColor: colors.primary,
      tabBarInactiveTintColor: colors.muted,
      headerStyle: { backgroundColor: colors.background },
      headerTintColor: colors.primary,
    }}>
      <Tabs.Screen name="index" options={{
        title: '今日',
        tabBarIcon: ({ focused, size }) => <Ionicons name={focused ? 'today' : 'today-outline'} color={focused ? colors.primary : colors.muted} size={size} />,
      }} />
      <Tabs.Screen name="review" options={{
        title: '复盘',
        tabBarIcon: ({ focused, size }) => <Ionicons name={focused ? 'analytics' : 'analytics-outline'} color={focused ? colors.primary : colors.muted} size={size} />,
      }} />
      <Tabs.Screen name="health" options={{
        title: '健康信息',
        tabBarIcon: ({ focused, size }) => <Ionicons name={focused ? 'heart' : 'heart-outline'} color={focused ? colors.primary : colors.muted} size={size} />,
      }} />
      <Tabs.Screen name="profile" options={{
        title: '我的',
        tabBarIcon: ({ focused, size }) => <Ionicons name={focused ? 'person' : 'person-outline'} color={focused ? colors.primary : colors.muted} size={size} />,
      }} />
    </Tabs>
    </SafeAreaView>
  );
}
