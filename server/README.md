# 后端

当前 `integration/cd` 入口运行 C01—C05 并接入 D 的内容库、正式计划/实例、初始 Agent 规则路径、问责事件、反馈读取与清理钩子（见 [D 角色交接](../docs/d-handoff.md)）。真实模型与 M2 路由尚未接入。见 [接口契约](../docs/api-contract.md)、[C01—C04 交接](../docs/handoffs/C01-C03.md) 和 [C05 验证](../evaluation/C05.md)。

## 启动

在仓库根目录安装依赖：`npm ci`。首次复制 `server/.env.example` 为 `server/.env`，已有环境文件不覆盖。运行：

```powershell
npm.cmd run dev:server
```

启动会自动建库并执行迁移。默认数据库为 `server/data/wellloop.sqlite`；`DATABASE_PATH` 相对 server/ 解析，也接受绝对路径。原有 .env 没有该变量时同样使用默认路径。数据文件及其 WAL/SHM 文件不提交 Git。

仅执行迁移（不启动 HTTP）：

```powershell
npm.cmd run db:migrate -w @wellloop/server
```

生产构建：根目录 `npm run build:server`，随后 `npm start -w @wellloop/server`。部署须包含 server/migrations/，数据库放持久磁盘。HTTPS/可信代理/备份恢复属于 C06，尚未完成。

## 手动验证认证

保持服务运行，在另一个 PowerShell 窗口执行下列示例。它会创建一个随机命名的本地测试账户，无预置账号。凭据只保存在当前终端变量里，不打印令牌。测试账户保留在开发数据库中，可按文末的 C05 流程删除。

```powershell
$baseUrl = 'http://localhost:3000'
$credentials = @{
  email = ('c01-' + [guid]::NewGuid().ToString('N') + '@example.test')
  password = ([guid]::NewGuid().ToString('N') + 'Aa9!')
} | ConvertTo-Json

$registered = Invoke-RestMethod -Method Post -Uri "$baseUrl/auth/register" -ContentType 'application/json' -Body $credentials
$registered.data.user

$loggedIn = Invoke-RestMethod -Method Post -Uri "$baseUrl/auth/login" -ContentType 'application/json' -Body $credentials
$headers = @{ Authorization = "Bearer $($loggedIn.data.sessionToken)" }
Invoke-RestMethod -Method Post -Uri "$baseUrl/auth/logout" -Headers $headers
```

退出返回 loggedOut=true。再次用同一个 headers 退出，应返回 HTTP 401。新登录同时撤销注册时建立的会话。连续测试受每邮箱 10 次/每 IP 30 次、15 分钟共享窗口限制。

## D 的接入

- `src/db/database.ts`：openDatabase、withTransaction、runMigrations。
- `src/modules/auth/service.ts`：createAuthService、AuthService、AuthContext。
- `src/modules/auth/http.ts`：requireAuth、getAuthContext、assertOwnedBy。
- 共享请求/响应：`@wellloop/contracts/types` 的 AuthCredentials、Session、SessionUser、LogoutResult。

同一后端使用一条共享连接。D 自己写模块迁移和数据访问，通过 createAuthService(db) 复用认证；不另建用户表。参见 [模块示例](src/modules/auth/README.md)。C03 已提供统计及证据版本方法，D 的正式调用和适配器接线待完成。

## C02 设置与上下文接入

四条路由为 GET/PUT /goal、GET/PUT /preferences，均要求 Bearer 会话。GET 无数据返回 null，不创建默认值。PUT 完整字段见 [契约 C02 约定](../docs/api-contract.md#c02-设置实施约定)，baseRevision 从 0 开始；冲突返回当前账户的最新设置。首次保存 revision=1，每次保存递增。M1 当前正式计划含 paused 状态时禁止直接编辑，返回 PLAN_CHANGE_REQUIRED。

`src/modules/settings/service.ts` 导出 createSettingsService、readSettingsContext、SettingsDependencies。D 需实现以下同步方法并在组合入口调用 `createApp(db, Date.now, dependencies)`：

|方法|要求|
|---|---|
|hasCurrentPlan(connection,userId)|从 D 的正式计划服务读取；active/paused 均返回 true，没有当前正式计划才为 false|
|isApprovedGoalCode(connection,goalCode)|仅当前有生效审核内容的目标主题返回 true，未知/停用返回 false|

二者在 C 的设置写事务内使用传入 connection，只做同步查询，不自行开事务、网络或模型调用。生产组合入口 `src/index.ts` 目前尚未注入 D，因此格式/修订合法的设置写入会返回 503 SETTINGS_DEPENDENCY_UNAVAILABLE。接线时同时更新该入口；不使用测试适配器填充正式入口。

D 在生成/确认时调用 `readSettingsContext(connection,userId)` 得到 `{goal,preferences,dataGeneration}`；可在自己的 withTransaction 内调用，不会开启嵌套事务。调用方以认证 userId 为参数，不直接使用客户端身份；模型调用在事务外，提交前在事务内重新校验 revision 和代次。该读取不会向模型自动发送账户信息。

本地验证可运行 `npm test`；编译进程的保存/重启/读回检查：

```powershell
npm.cmd run build:server
node server/test/settings-compiled-smoke.mjs
```

以上命令在仓库根目录运行。脚本使用明确的测试用 D 适配器，数据库仅在 server/data/ 的受控临时目录，结束后清理。正式内容主题、计划查询及手机页面尚待联调。

## C03 今日、同步与统计

路由：GET /today、POST /records/sync、GET /operations/:operationId、GET /stats/week，均要求 Bearer 会话。请求/响应采用共享 records.ts 和 plan-read.ts 类型；GET /today、/stats/week 需要已保存偏好，缺少返回 SETTINGS_REQUIRED。today 日期只允许用户今天起 7 个本地日；weekStart 为本地周一。完整字段/错误顺序见 API 契约 C03 约定。

D 在 src/modules/records/dependencies.ts 的 PlanDependencies 下提供 getCurrentPlan、listInstances、getInstance、validateAndPostpone。全部同步使用 C 传入的事务连接；正式组合入口通过 `createApp(db, Date.now, settingsDependencies, planDependencies)` 接线。默认入口尚未传入 D，调用依赖时返回 PLAN_DEPENDENCY_UNAVAILABLE。操作原结果查询只读取 C 存储，按账户/当前代次隔离。

src/modules/records/service.ts 导出 createRecordService；src/modules/stats/service.ts 导出 createStatsService。同步同 ID 同载荷返回原响应，其他载荷 IDEMPOTENCY_CONFLICT；baseRevision 冲突返回 currentInstance。记录/原结果/证据与 D 推迟同事务提交，D 不自行提交嵌套事务。

src/modules/stats/evidence.ts 保留 readEvidenceRevision/bumpEvidenceRevision；C04 新增证据戳与幂等 invalidateEvidence，D 真实接线见下文。同一变更不要同时 bump 和 invalidate 双加；外层 D 事务失败一起回滚。

编译后的 C03 同步/进程重启/重发/今日/统计检查，在根目录先 build:server 后运行：

```powershell
node server/test/records-compiled-smoke.mjs
```

该脚本的 D 读投影与 server/test/fixtures/plans.ts 的持久化替身仅供测试。真实 D/B/A 联调顺序及待验收项见 [C01—C03 交接](../docs/handoffs/C01-C03.md)。

## C04 可靠交接、证据与反馈

src/modules/records/outbox.ts 导出 createRecordEventDispatcher、startRecordEventWorker 和 RecordEventConsumer。每次新成功同步与记录/操作结果/证据同事务创建 record.changed，重发不重复入队。D consume 同步使用传入连接，规则状态/待办、C 收据和确认同事务；失败回滚、按账户/代次顺序退避重试，其他账户可继续，旧代次取消。不允许在 consume 内调用模型或网络，异步任务先持久化。

默认入口未接 D 消费者，不启动空 worker。真实接入后调用 createRecordEventDispatcher(db, consumer) 和 startRecordEventWorker(dispatcher)，后者返回 stop()；在停服/启动失败关闭数据库前停止 worker。worker 和单批 drain 已实现，生产接线/运行平台/监控待 D/C06；当前不是已运行的生产任务。缺消费者手动 drain 返回 EVENT_CONSUMER_UNAVAILABLE，保留 pending。C03 升级前历史记录不补造事件，D 启用前应从真实状态初始化。

captureEvidenceStamp/assertEvidenceCurrent 在读取/提交时立即检查目标/偏好/证据修订及代次，不等事件交付才拒绝过时结果。D 在计划/障碍变更事务内调用 invalidateEvidence(connection,userId,{changeId,dataGeneration,cause})；changeId 为稳定 UUID，cause 为 plan_changed/barrier_corrected，同 ID 同 cause 幂等。

GET /stats/feedback 的成对 from/to 为本地展示窗口（最多 90 日，缺省本周），反馈/后续执行观察到当前 asOf；计数按实际 presentationId 和明确 acceptanceId→instanceId 关联去重，各分母及零值规则见 API 第 7 节。原始事实由 D 维护，通过 createApp 第 5 参数的 FeedbackDependencies.readFeedback 提供；D 源未接入返回 FEEDBACK_DEPENDENCY_UNAVAILABLE，不返回假零。依赖的 D02 实例服务也必须真实接线。

C04 离线推迟原操作时刻/时段校验和 POSTPONE_EXPIRED 已补充，当前状态会随 409 返回且无新写入；A 手机队列/通知和 D 原安排复核尚待接入。清理后的代次处理见 C05。

在根目录先构建，再运行编译 C04 崩溃恢复/证据/反馈检查：

```powershell
node server/test/reliability-compiled-smoke.mjs
```

脚本仅使用受控临时数据库和测试 D 适配器。完整接线要求与 53 项测试证据见 [C01—C04 交接](../docs/handoffs/C01-C03.md) 和 [C04 验证](../evaluation/C04.md)。

## 迁移与事务

文件放 server/migrations/，使用 YYYYMMDDHHmm_C_description.sql 或 YYYYMMDDHHmm_D_description.sql，时间编号不得重复。执行记录含 SHA-256；已执行文件缺失或被修改会阻止启动。结构变化新增迁移，不改旧文件；种子数据单独维护。

迁移 SQL 不自行 BEGIN/COMMIT/ROLLBACK。每个迁移独立事务，失败时该文件的表结构与执行记录一起回滚；已成功的前序迁移保留。

withTransaction(db, tx => ...) 是同步事务入口；回调不能 async、返回 Promise、包含网络/模型调用或开启嵌套事务。调用方将 tx 传给各模块的同步数据访问方法。异步计算在事务外完成，进入写事务后重新校验状态。

## 验证

根目录运行 typecheck、lint、test、build:server。测试使用内存或临时 SQLite，不改开发账户。服务重启保留数据；Ctrl+C 等待 HTTP 请求结束后关闭数据库。

## C05 清除与删除

从仓库根目录执行 npm run test:c05。测试使用临时数据库和合成账户。个人数据查询、身份复核、清除、删除与状态查询见 [接入顺序](src/modules/data-delete/README.md)。

服务启动前先校验独立保护库，再启动清理重试。磁盘主库默认使用相邻的 `<DATABASE_PATH>.guard.sqlite`。部署时用 CLEANUP_GUARD_PATH 指定独立持久路径，恢复主库时保留最新保护库。纯 C 分支请使用独立数据库。不要拿包含其他模块迁移的联调数据库直接启动，也不要删除历史迁移记录来绕过校验。

createBackend(db, now, options) 返回 app 和 cleanup。外部服务接入时，在 options 中提供 cleanupDependencies。createApp 仍可用原有五个参数，第六个参数可传同步清理接口。常驻服务需像 [入口](src/index.ts) 一样调用 cleanup.start()，并在关闭连接前停止定时器。

## D M2 与模型配置

M2 路由：`/autonomy`、`/agent/weekly-review|barriers|adjustments`、`/barriers/confirm`、`/plans/decisions|pause|resume`、`/changes/current`、`/changes/:id/undo`、`/events` 及事件动作。契约见 `docs/api-contract.md` 第 9 节。

模型通过 `server/.env` 配置，只需 `DEEPSEEK_API_KEY`（可选 `DEEPSEEK_MODEL`、`DEEPSEEK_BASE_URL`）；未配置时使用规则模板。7 天无记录检查间隔用 `ACCOUNTABILITY_INTERVAL_MS`（默认 60000）。
