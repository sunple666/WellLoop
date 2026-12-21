# 移动端

A 维护基础、今日、同步与通知，B 维护复盘、健康信息、我的及计划交互。请按[团队开工文档](../docs/start-here.md)配置后端地址，从根目录执行 `npm ci` 和 `npm run dev:mobile`。

## A01 路由交接

|路径|文件位置（相对 src/app）|负责人|
|---|---|---|
|`/sign-in`|`sign-in.tsx`，登录与后端连通性检查|`A02`|
|`/register`|`register.tsx`，注册成功后进入今日页|`A02`|
|`/`|`(app)/(tabs)/index.tsx`|A03|
|`/review`、`/health`、`/profile`|`(app)/(tabs)/review.tsx`、`health.tsx`、`profile.tsx`|B|
| `/settings`、`/draft` | `(app)/settings.tsx`、`(app)/draft.tsx` |B|

已登录的业务页面放在 `(app)/`，仅四个常驻页面放在 `(tabs)/`。B 的子页面由外层 Stack 接管，因此无需增加底部标签。登录状态恢复期间显示等待页。退出或 401 会卸载受保护页面，返回登录入口。新用户从今日页进入目标与偏好设置，确认草案后回到今日。

## 共用请求与界面

- 从 `src/lib/use-session.ts` 引用 `request<T>(path, options)` 和 `useSession()`。请求默认附带 Bearer 凭据，登录或注册调用传入 `auth: 'none'`。`request` 返回响应中的 `data`，可通过 `ApiError` 读取错误 `code`、`status` 和 `details`。业务请求失败由页面提示，受保护接口 401 由会话模块统一处理。
- A02 在真实注册或登录成功后调用 `await setSession(data)`。退出时使用当前会话请求 `POST /auth/logout`，收到成功后调用 `await clearSession()`。若服务器返回 401，会话模块已自动清理。密码只用于认证请求，由调用页管理。
- 手机通过 Expo SecureStore 保存会话，服务端 401 会触发清理。浏览器预览用 sessionStorage 保存当前标签页的会话，刷新可恢复，关闭标签页后需要重新登录。浏览器限本机测试资料。
- A04/A05 在 `TodayProvider.tsx` 注册账户清理。主动退出前，若仍有未同步操作，需明确确认放弃。退出、过期及 401 都会清除该账户缓存、待同步队列和提醒。清理失败可重试。
- `src/components/ui.tsx` 提供共用颜色、按钮、卡片和加载/空数据/重试视图。下一个表单可在 A02 中补充字段组件。

## 四人联调

使用[联合验证记录](../evaluation/ABCD.md)中的启动方式。单独运行时需关闭 EXPO_PUBLIC_DEMO 并移除 EXPO_PUBLIC_PREVIEW_API_URL。

## A02 和 A03 独立样例（仅供早期界面检查）

本机预览用于在 C 的接口合入前检查 UI。它使用相同的请求路径与响应结构，将测试账户和记录保存在 `server/data/a-preview.json`。运行正式后端的方式见 [开工文档](../docs/start-here.md)。

1. 在仓库根目录运行 `node server/dev/a-preview.mjs`，预览服务使用 3001 端口。
2. 在 `mobile/.env` 设置 `EXPO_PUBLIC_PREVIEW_API_URL=http://<电脑局域网IP>:3001`，重启 Expo。该设置仅在开发模式生效，预览与正式服务使用不同的凭据存储。
3. 登录页点击「填入演示账号」后登录，检查今日三条样例行动。推迟会替换同一实例的时点。完成、跳过后为终态。退出再登录，或重新打开 App，记录应仍在。
4. 创建一个新 `@example.test` 测试邮箱账户，密码填 `WellLoopDemo!`，检查重复邮箱、错误密码、无计划和退出流程。

切换回真实后端时删掉 `EXPO_PUBLIC_PREVIEW_API_URL` 并重启 Expo。预览测试资料与服务均只供本机开发。示范行动会按日期轮换，临近午夜可能没有能推迟的时间。

电脑预览可将预览 API 地址改为 `http://127.0.0.1:3001`，在 mobile 目录执行 `npx expo start --web --localhost --port 8082`。手机不能用此回环地址访问电脑。

## A04 离线与冲突

- 手机上的 SQLite 按服务地址和用户 ID 保存今日快照与待同步队列，凭据不写入快照。浏览器预览使用 localStorage。首次登录需要联网，跨天不会把昨天的行动当成今天的行动。
- 断网前先打开今日页，断网后依次推迟、完成另一项、选择跳过原因。保持登录，彻底结束 App，再打开核对记录和待同步数量。联网后自动同步，也可点「重新同步」。在浏览器验证时只中断 API，保留打包服务连接。
- 已发出但未收到回复时，先查 `GET /operations/:operationId`。仅在结果不存在时，沿用原编号及载荷重发。按实例顺序处理，冲突不会阻塞其他行动。终态不能覆盖，过期推迟需重新选时段。能重新提交时，先核对双方记录，再按最新版本提交该行动最后一次选择。
- 在另一端修改同一实例后再同步，核对本机理由和服务端状态。确认清除后检查旧队列、缓存和提醒均已失效。整体清除任务仍依赖 C05。

## A05 Android 开发构建与验收

1. 电脑安装 Android SDK、JDK 并配置 adb，手机开启 USB 调试，运行 `adb devices` 确认设备已授权。按上文设置手机可访问的接口地址。若仅使用 USB，在电脑执行 `adb reverse tcp:3001 tcp:3001` 和 `adb reverse tcp:8081 tcp:8081`，手机预览地址可填 `http://127.0.0.1:3001`。
2. 从仓库根目录执行 `npm ci`，进入 mobile 后执行 `npx expo run:android --device`。原生依赖或插件更改后需重新构建。仅导出 JS 资源不能证明手机通知已送达。
3. 在「我的」开启提醒。先拒绝权限，验证今日仍能记录。再在系统设置中允许通知，返回应用开启提醒。核对当前计划、时区、每日上限和跨午夜免打扰。提醒最多安排今天起 7 个本地日，需定期打开应用更新。
4. 用未到时的行动验证送达和点击定位。推迟后原时点不应再次提醒，完成或跳过后应取消。暂停、恢复、换版、改变时区和偏好后刷新，核对重排。退出后不应残留该账号提醒。预算按已排程且到时的提醒保守扣减，系统实际是否展示需以设备记录核实。
5. 记录手机型号、系统版本、构建版本、时区、操作时间、预期及实际结果并附截图。当前未取得真机证据。

## B 与 D 的接入点

在受保护页面调用 `useToday()`。B 保存偏好、确认计划、暂停、恢复或撤销成功后调用 `await store.sync(true)`。清除任务确认完成后调用 `await clearLocalData()`，账户删除成功后还需 `await clearSession()`。无计划入口已接入设置页。

调用 `setPrompts(items)` 传入已合并的变更、复盘或问责项，类型见 `TodayPrompt`。今日页在前台且空闲时优先显示变更，每个 ID 通过 `onShown` 上报首次渲染，查看和稍后分别调用 `onOpen`、`onLater`。事件读取和反馈请求待 D 提供正式路由后接入，当前没有模拟用户反馈。

新增 Expo 依赖使用 `npx expo install`。当前 Android 和 iOS 使用的安全存储见 [SDK 58 SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)。
