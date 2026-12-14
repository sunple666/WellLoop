import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import { colors } from '../../../components/ui';

export default function TabLayout() {
  return (
    <Tabs screenOptions={{
      tabBarActiveTintColor: colors.primary,
      tabBarInactiveTintColor: colors.muted,
      headerStyle: { backgroundColor: colors.background },
      headerTintColor: colors.primary,
    }}>
      <Tabs.Screen name="index" options={{
        title: '今日',
        tabBarIcon: ({ focused, size }) => <Ionicons name="today-outline" color={focused ? colors.primary : colors.muted} size={size} />,
      }} />
      <Tabs.Screen name="review" options={{
        title: '复盘',
        tabBarIcon: ({ focused, size }) => <Ionicons name="analytics-outline" color={focused ? colors.primary : colors.muted} size={size} />,
      }} />
      <Tabs.Screen name="health" options={{
        title: '健康信息',
        tabBarIcon: ({ focused, size }) => <Ionicons name="heart-outline" color={focused ? colors.primary : colors.muted} size={size} />,
      }} />
      <Tabs.Screen name="profile" options={{
        title: '我的',
        tabBarIcon: ({ focused, size }) => <Ionicons name="person-outline" color={focused ? colors.primary : colors.muted} size={size} />,
      }} />
    </Tabs>
  );
}
