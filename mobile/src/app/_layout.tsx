import { Tabs } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

/**
 * 四个主导航沿用 A 的既有结构：今日、复盘、健康信息、我的。
 * B 的业务页面（目标/偏好、草案、自主权、变更撤销）为栈内页面，
 * 用 href:null 隐藏底部标签，仍可通过 router.push 从“我的”等入口进入。
 */
export default function Layout() {
  return (
    <>
      <StatusBar style="dark" />
      <Tabs
        screenOptions={{
          tabBarActiveTintColor: '#174D38',
          headerStyle: { backgroundColor: '#FAF7EF' },
        }}
      >
        <Tabs.Screen name="index" options={{ title: '今日' }} />
        <Tabs.Screen name="review" options={{ title: '复盘' }} />
        <Tabs.Screen name="health" options={{ title: '健康信息' }} />
        <Tabs.Screen name="profile" options={{ title: '我的' }} />
        {/* B4/B5 栈内页面：不属于四个主导航，隐藏标签但保留路由。 */}
        <Tabs.Screen name="settings" options={{ title: '目标与偏好', href: null }} />
        <Tabs.Screen name="draft" options={{ title: '初始计划草案', href: null }} />
        <Tabs.Screen name="autonomy" options={{ title: '自主权', href: null }} />
        <Tabs.Screen name="change" options={{ title: '变更与撤销', href: null }} />
      </Tabs>
    </>
  );
}
