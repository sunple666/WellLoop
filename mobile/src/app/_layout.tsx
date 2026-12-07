import { Tabs } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
export default function Layout() {
  return <><StatusBar style="dark" /><Tabs screenOptions={{ tabBarActiveTintColor: '#174D38', headerStyle: { backgroundColor: '#FAF7EF' } }}>
    <Tabs.Screen name="index" options={{ title: '今日' }} />
    <Tabs.Screen name="review" options={{ title: '复盘' }} />
    <Tabs.Screen name="health" options={{ title: '健康信息' }} />
    <Tabs.Screen name="profile" options={{ title: '我的' }} />
  </Tabs></>;
}
