# 移动端

A 维护基础、今日、同步与通知，B 维护复盘、健康信息、我的及计划交互。请按[团队开工文档](../docs/start-here.md)配置后端地址，从根目录执行 `npm ci` 和 `npm run dev:mobile`。

## A01 路由交接

|路径|文件位置（相对 src/app）|负责人|
|---|---|---|
|`/sign-in`|`sign-in.tsx`，登录与后端连通性检查|`A02`|
|`/register`|`register.tsx`，注册成功后进入今日页|`A02`|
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

## A02 和 A03 本机预览

本机预览用于在 C 的接口合入前检查 UI。它使用相同的请求路径与响应结构，将测试账户和记录保存在 `server/data/a-preview.json`。运行正式后端的方式见 [开工文档](../docs/start-here.md)。

1. 在仓库根目录运行 `node server/dev/a-preview.mjs`，预览服务使用 3001 端口。
2. 在 `mobile/.env` 设置 `EXPO_PUBLIC_PREVIEW_API_URL=http://<电脑局域网IP>:3001`，重启 Expo。该设置仅在开发模式生效，预览与正式服务使用不同的凭据存储。
3. 登录页点击「填入演示账号」后登录，检查今日三条样例行动。推迟会替换同一实例的时点。完成、跳过后为终态。退出再登录，或重新打开 App，记录应仍在。
4. 创建一个新 `@example.test` 测试邮箱账户，密码填 `WellLoopDemo!`，检查重复邮箱、错误密码、无计划和退出流程。

切换回真实后端时删掉 `EXPO_PUBLIC_PREVIEW_API_URL` 并重启 Expo。预览测试资料与服务均只供本机开发。示范行动会按日期轮换，临近午夜可能没有能推迟的时间。

在今日页下拉刷新。若保存结果不明确，点击「查询并重试保存」，会沿用原操作编号。没有计划时可从今日页前往「我的」。B 接入目标设置后，将这个入口指向设置页，并在保留 `AccountSection` 的情况下扩展「我的」。离线队列和通知由 A04/A05 接入。

新增 Expo 依赖使用 `npx expo install`。当前 Android 和 iOS 使用的安全存储见 [SDK 58 SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)。
