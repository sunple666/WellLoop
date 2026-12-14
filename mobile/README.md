# 移动端

A 维护基础、今日、同步与通知，B 维护复盘、健康信息、我的及计划交互。请按[团队开工文档](../docs/start-here.md)配置后端地址，从根目录执行 `npm ci` 和 `npm run dev:mobile`。

## A01 路由交接

|路径|文件位置（相对 src/app）|负责人|
|---|---|---|
|`/sign-in`|`sign-in.tsx`，当前提供登录前的连通性检查|A02|
|`/register`|后续增加 `register.tsx`，注册到根 Stack 的访客组|A02|
|`/`|`(app)/(tabs)/index.tsx`|A03|
|`/review`、`/health`、`/profile`|`(app)/(tabs)/review.tsx`、`health.tsx`、`profile.tsx`|B|
|`/setup`、`/plans/drafts/[id]`|建议在 `(app)/setup.tsx` 和 `(app)/plans/drafts/[id].tsx` 添加页面|B|

已登录的业务页面放在 `(app)/`，仅四个常驻页面放在 `(tabs)/`。B 的子页面由外层 Stack 接管，因此无需增加底部标签。登录状态恢复期间显示等待页。退出或 401 会卸载受保护页面，返回登录入口。请在 B 的设置页落地后再接入首次登录导航。

## 共用请求与界面

- 从 `src/lib/use-session.ts` 引用 `request<T>(path, options)` 和 `useSession()`。请求默认附带 Bearer 凭据，登录或注册调用传入 `auth: 'none'`。`request` 返回响应中的 `data`，可通过 `ApiError` 读取错误 `code`、`status` 和 `details`。业务请求失败由页面提示，受保护接口 401 由会话模块统一处理。
- A02 在真实注册或登录成功后调用 `await setSession(data)`。退出时使用当前会话请求 `POST /auth/logout`，收到成功后调用 `await clearSession()`。若服务器返回 401，会话模块已自动清理。密码只用于认证请求，由调用页管理。
- 手机通过 Expo SecureStore 保存会话，启动会恢复有效期内的会话，服务端 401 会立即转入清理。浏览器开发预览的会话仅保存在内存中，刷新后需要重新登录。
- A04/A05 接入缓存、待同步队列或通知后，用 `registerAccountCleanup(async userId => { ... })` 注册按用户清理的方法。清理器作为模块级依赖注册并支持重复执行，不能随页面卸载。清理失败会显示重试入口，清理完成后才允许进入下一次登录。
- `src/components/ui.tsx` 提供共用颜色、按钮、卡片和加载/空数据/重试视图。下一个表单可在 A02 中补充字段组件。

认证表单和真实认证联调归 A02/C01。SQLite、离线同步与通知调度由 A04/A05 接入。

新增 Expo 依赖使用 `npx expo install`。当前 Android 和 iOS 使用的安全存储见 [SDK 58 SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)。
