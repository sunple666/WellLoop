# API 契约

## 已实现

`GET /health` 无需认证：200 `{"ok":true,"data":{"service":"wellloop-server","status":"ok"}}`。
未知路径：404 `NOT_FOUND`；非法 JSON：400 `INVALID_JSON`。

C01 本地已实现并测试：`POST /auth/register`、`POST /auth/login`、`POST /auth/logout`。C02 已注册 `GET/PUT /goal`、`GET/PUT /preferences`；C03 已注册 `GET /today`、`POST /records/sync`、`GET /operations/:operationId`、`GET /stats/week`。D01/D02 正式依赖尚未接入，需依赖的路径明确返回 503，缺时间偏好返回 SETTINGS_REQUIRED；实际范围见 [C02 验证](../evaluation/C02.md)、[C03 验证](../evaluation/C03.md)。认证证据见 [C01](../evaluation/C01.md)，实际接线和待验收项见 [C01—C03 交接](handoffs/C01-C03.md)；尚待团队审查合入及 A/B/D 联调。

C04 已新增 `GET /stats/feedback`，记录写入已持久保存 outbox，提供 dispatcher/worker、证据戳与幂等失效方法；M2 细则见第 7 节。D 真实消费者/反馈源及 A/B 队列/展示联调待完成，默认缺反馈源返回 503，未启动空消费者。最新证据见 [C04](../evaluation/C04.md)，交接文档已在原路径扩展到 C01—C04。

C05 的数据查询、身份复核、清除及删除见第 8 节和 [C05 验证](../evaluation/C05.md)。本分支只实现 C 负责的逻辑，跨模块清理需接入同步接口。

2026-12-19 `integration/cd`：在 C 基础上接入 D 的 `GET /content/topics`、`GET /content/items`、`POST /agent/initial-plan`、`GET /drafts/:id`、`POST /plans/confirm`、`GET /requests/:requestId`、`GET /plans/current`；D 提供 SQLite 存储、计划/实例/推迟适配、初始 Agent 规则降级、问责事件 outbox 消费、反馈读取和清理钩子。真实模型、M2 路由与手机端仍未完成，见 [D 角色交接](d-handoff.md)。

## 契约状态与适用范围

以下为开工版实施约定，不是 Assignment 2 原文字段。M1 路径和字段按本文开发；改动须先更新本文和共享类型，再由调用方审查。实际实现状态见上方及 [任务清单](tasks.md)，未注册路径仍返回 404。

## 1. 公共约定

- 基础地址没有 `/api` 前缀；开发地址 `http://<电脑局域网IP>:3000`。JSON 请求使用 `Content-Type: application/json`。
- 除 `/health`、注册、登录外，以下接口均要求 `Authorization: Bearer <sessionToken>`。令牌为服务端可撤销的不透明会话，C 实现、A 安全存储；不把客户端 `userId` 当身份，不把令牌放 URL。
- 注册字段 `email`、`password`；email 去首尾空格并小写，密码原样处理，长度 8–128 字符。C 使用成熟的带盐密码哈希实现，禁止明文存储或自创算法。注册成功直接建立会话；会话有效期首版固定 7 天，过期重新登录，不做刷新令牌体系。新登录撤销该账户旧会话，符合单活动设备范围；旧端在 401 后清理凭据/缓存/通知。此为实施参数。
- 资源 ID、`operationId`、`requestId` 为字符串；客户端操作 ID 使用 UUID，重复发送必须沿用原 ID 和原载荷。修订号和清除代次为非负整数，0 表示尚无该对象/首次代次；正式计划版本从 1 开始递增。
- 绝对时间为 ISO 8601 UTC 字符串（如 `2026-12-08T10:00:00.000Z`）；日/周查询用用户时区的 `YYYY-MM-DD`；时区用 IANA 名称（如 `Asia/Shanghai`），本地时段用 `HH:mm`。半开区间 `[start,end)`，周一为周起点，星期字段 1–7 为周一至周日。
- `serverTime` 是服务端时间；客户端倒计时不能决定撤销、草案或会话是否过期。金额/时长/计数不由模型推断。
- 成功：`{ok:true,data:T}`；失败：`{ok:false,error:{code,message,details?}}`。`details` 仅放可安全展示的校验或冲突信息，不放堆栈、凭据、其他账户对象。
- 个人接口 401=`UNAUTHENTICATED`；不属于当前用户的资源统一 404=`NOT_FOUND`；输入不合法 400=`VALIDATION_ERROR`；版本冲突 409；超限 413；模型/依赖不可用 503。M1 不使用 202 异步任务返回，模型在总期限内返回草案或明确失败。
- GET 无副作用。业务写入都做服务端输入/归属校验；草案和模型工具不能直接改活动计划。

- C01 认证实施参数：注册、登录和身份复核共享 SQLite 固定 15 分钟窗口，每个规范化邮箱最多 10 次、每个来源 IP 最多 30 次（成功与失败均计入；结构校验失败不计入）。超出返回 429 `RATE_LIMITED` 和秒数 `Retry-After`；重启不清空限流。当前不信任 `X-Forwarded-For`，反向代理部署须在 C06 配置可信代理和复核限流。
- 邮箱最多 254 字符；注册和登录只接受 email/password，额外字段返回 400。密码采用 Node scrypt（N=32768、r=8、p=3、16 字节随机盐、64 字节输出）；密码保留原样。令牌为 32 字节随机数的 base64url，数据库仅保存 SHA-256 摘要；认证响应带 `Cache-Control: no-store`。这些是 C01 实施约定，不新增生产部署已完成的声明。

## 2. M1 数据结构

下表字段均为必填，明确标记可空/可选的除外。模块实现时把对应请求/响应类型加入 `packages/contracts/src/` 并从 `index.ts` 导出，不在前后端重复定义。

|结构|字段|说明/归属|
|---|---|---|
|Session|`sessionToken, expiresAt, user:{id,email}, dataGeneration`|C；只有注册/登录响应返回令牌|
|Goal|`id, goalCode, status, revision`|C；status=`active/paused`；目标代码取自 D 的内容主题，不接受自由文本作为模型输入|
|Preferences|`revision, timezone, availableSlots, reminderLimit, quietHours`|C；slots=`[{weekdays:[1,2,3,4,5],start:"18:00",end:"20:00"}]`；reminderLimit 为每日提醒上限整数 0–10；quietHours=`{start,end}` 或 null，可跨午夜|
|ActionRef|`actionId, actionVersion, title, durationMinutes, source:{title,url}, reviewedAt`|D；引用已审核版本；durationMinutes 为正整数|
|HealthContent|`id, version, topicCode, title, body, source:{title,url}, reviewedAt`|D；一般健康信息的审核正文，与可执行 ActionRef 分开维护；body 为纯文本，禁止客户端直接渲染未经处理的 HTML|
|Draft|`id, status, source, goalId, goalRevision, preferencesRevision, evidenceRevision, basePlanVersion, dataGeneration, expiresAt, templates`|D；status=`ready/committed/stale/expired`；可执行草案 source 仅 `agent/rule_template`，raw_stats 仅用于统计降级；templates 中每项为 `{...ActionRef,weekdays,startTime,rationale}`，3–7 个不同 actionId|
|Plan|`id, version, status, goalId, timezone, templates`|D；status=`active/paused`，templates 保存审核版本与确认后的周安排；初始 basePlanVersion=0|
|Instance|`id, planId, planVersion, action, scheduledAt, dueAt, recordRevision, record`|D 提供实例和 ActionRef，C 合并记录；record 无记录为 null；dueAt 为计划开始时刻加行动时长|
|Record|`status, reasonCode, postponedTo, recordedAt`|C；status 见 RecordStatus；reasonCode 可空；postponedTo 仅推迟时非空|

补充约束：availableSlots 非空、每天时段不重叠、start < end，跨日可用时段拆成两条；quietHours 的 start=end 非法，关闭用 null。模板行动必须完整落在可用时段且不互相重叠；提醒受预算和免打扰限制，提醒不足不删掉行动。通知预算不等于行动数量上限。

初始计划保存周模板；Plan.templates 与 Draft.templates 使用同一结构。D 提供按日期确定性展开实例的方法。实例 ID 由计划版本、模板和用户本地日期稳定确定并持久化，C 不能另造 ID；重复查询不增加实例。A 按需缓存已查询实例，通知只排已获取的未来实例。M1 支持用户今天起未来 7 个本地日的查询，后续按同一规则滚动展开，不因一周过去而失效；确认当天已过去的时点不补生成待执行实例。跨版本保留已有记录和已开始实例，只替换未来未开始实例。

M1 草案有效期为生成后 30 分钟，C/D 的 revision、generation 或内容审核状态变化会更早使其失效；确认时重校验。模型请求期间不持有 SQLite 写事务。上述限值是首版实施参数，可经契约变更调整。

## 3. M1 路由（实现状态见本文开头）

表中响应仅列 `data` 内容；注册创建返回 201，其他成功返回 200。调用方：账户与今日 A，设置和草案 B。

|方法/路径|负责|请求|成功 data|主要错误|
|---|---|---|---|---|
|POST `/auth/register`|C|`{email,password}`|Session|409 EMAIL_IN_USE；400 VALIDATION_ERROR|
|POST `/auth/login`|C|`{email,password}`|Session|401 INVALID_CREDENTIALS，不区分账户不存在/密码错误|
|POST `/auth/logout`|C|无请求体|`{loggedOut:true}`|撤销当前会话；客户端收到 401 也执行本地退出|
|GET `/content/topics`|D|无|`{items:[{code,title}]}`|只列有生效审核内容的目标/主题，空库返回空数组|
|GET `/content/items?topic=<code>`|D|topic 可选|`{items:[HealthContent]}`|仅生效审核信息；400 不合法查询；无匹配返回空数组；行动库由模型内部工具读取|
|GET `/goal`|C|无|`{goal:Goal或null}`|无目标是 200 空数据|
|PUT `/goal`|C|`{goalCode,baseRevision,dataGeneration?}`|`{goal:Goal}`|409 REVISION_CONFLICT；已有活动计划时 M1 返回 409 PLAN_CHANGE_REQUIRED，不静默换目标|
|GET `/preferences`|C|无|`{preferences:Preferences或null}`|无设置是 200 空数据|
|PUT `/preferences`|C|Preferences 的可编辑字段及 `baseRevision`、`dataGeneration?`，不提交 revision|`{preferences:Preferences}`|400 VALIDATION_ERROR；409 REVISION_CONFLICT；已有活动计划的 M1 编辑返回 PLAN_CHANGE_REQUIRED，M2 接入重校验/通知重排后解除限制|
|POST `/agent/initial-plan`|D|`{}`，服务端读取当前设置|`{draft:Draft}`|409 SETTINGS_REQUIRED/PLAN_ALREADY_EXISTS；503 NO_APPROVED_ACTIONS/GENERATION_UNAVAILABLE|
|GET `/drafts/:id`|D|无|`{draft:Draft}`|404 NOT_FOUND；过期状态仍可查看，不可确认|
|POST `/plans/confirm`|D|`{draftId,requestId,dataGeneration}`|`{requestId,plan:Plan}`|409 DRAFT_STALE/IDEMPOTENCY_CONFLICT/DATA_GENERATION_MISMATCH；基础校验失败 400 VALIDATION_ERROR|
|GET `/requests/:requestId`|D|无|`{requestId,plan:Plan}` 为该请求原提交结果|404 REQUEST_NOT_FOUND 不代表旧网络请求已停止，应重发同 ID 同载荷|
|GET `/plans/current`|D|无|`{plan:Plan或null}`|草案不出现在此接口|
|GET `/today?date=YYYY-MM-DD`|C|date 可选，默认用户今天|`{date,timezone,serverTime,dataGeneration,plan:Plan或null,instances:Instance[]}`|日期在用户今天起 7 日内；无计划返回 null 和 []；400 DATE_OUT_OF_RANGE|
|POST `/records/sync`|C|见下节，M1 单个操作|`{operationId,instance:Instance,evidenceRevision,dataGeneration}`|409 REVISION_CONFLICT/IDEMPOTENCY_CONFLICT/DATA_GENERATION_MISMATCH/INSTANCE_RETIRED|
|GET `/operations/:operationId`|C|无|该操作原成功 data|404 OPERATION_NOT_FOUND，同 ID 重发，不换编号|
|GET `/stats/week?weekStart=YYYY-MM-DD`|C|周一日期，默认本周|`{weekStart,timezone,dueCount,completedCount,completionRate,validRecordCount,reasonCounts,evidenceRevision}`|400 VALIDATION_ERROR；零分母 completionRate=null|

M1 不实现自动替换活动目标/偏好的隐式副作用，也不开放后续路由占位成功。B 在已有计划时明确显示对应编辑功能待接入，M2 必须完成再作为首版验收。

### C02 设置实施约定

- 四条设置接口复用 C01 Bearer 认证，响应 `Cache-Control: no-store`。账户从会话读取，拒绝请求体中的 userId、revision、status、自主权字段及其他额外字段。GET 空状态为 `{goal:null}` / `{preferences:null}`，不写默认设置。
- PUT 为完整替换可编辑字段，可编辑字段必填（quietHours 可为 null）。初始代次 0 可省略 dataGeneration，清除后须传最新代次。baseRevision 是非负安全整数，空对象版本为 0，首次保存为 1，每次成功保存加 1（包括相同值重存）。每账户至多一条目标和偏好；目标 ID 在编辑时保留，新建状态 active，公共接口不编辑 status。
- 时区须为 Intl 支持的 IANA 名称（含 UTC），拒绝数字偏移；本地时间严格 HH:mm（00:00–23:59）。weekdays 为不重复的 1–7 整数数组，非空；每周至少一条可用时段，start < end，同一天时段不能重叠，相邻允许。免打扰 start != end，可跨午夜；提醒上限为 0–10 整数。goalCode 为非空、无首尾空白的字符串，且必须通过 D 的当前生效审核主题校验。
- 修订检查、D 的正式计划门禁/主题校验和保存位于同一同步写事务。结构错误先返回 400；旧 baseRevision 返回 409 REVISION_CONFLICT，details 为 `{currentGoal:Goal或null}` 或 `{currentPreferences:Preferences或null}`；版本匹配但已有正式当前计划（active 或 paused）返回 409 PLAN_CHANGE_REQUIRED。随后校验目标代码并写入；未知/停用代码返回 400 VALIDATION_ERROR。
- `SettingsDependencies` 定义于 `server/src/modules/settings/service.ts`：D 提供 `hasCurrentPlan(connection,userId):boolean` 和 `isApprovedGoalCode(connection,goalCode):boolean`，均同步使用传入的同一连接，不开嵌套事务、不调用模型/网络。`createApp(db, now, dependencies)` 注入正式实现；不注入时依赖检查返回 503 SETTINGS_DEPENDENCY_UNAVAILABLE（details.dependency 为 hasCurrentPlan / isApprovedGoalCode）。不把未接入查询当作“没有计划”，不内置虚构目标白名单。偏好保存需要计划查询；目标保存还需要主题校验。
- C 导出 `readSettingsContext(connection,userId):SettingsContext`，返回 `{goal,preferences,dataGeneration}` 的一致快照，代次从 users 实时读取；不存在账户返回 401 UNAUTHENTICATED。D 在已有事务内传入同一连接读取，不开启嵌套事务；异步生成后须在提交事务内重新读取并比较目标/偏好 revision、dataGeneration。普通设置编辑不改变清除代次；清除/删除及旧队列保护属于 C05/C04。
- 共享类型见 `packages/contracts/src/settings.ts`；C02 本地测试的 D 替身仅存在于测试文件中。正式 D 服务、B 页面联调和 PR 审查合入未完成前，不将 C02 标为正式验收通过。

## 4. 记录、幂等及统计

**原因反馈** 选择 other 时，/records/sync、/barriers/confirm、/plans/decisions 和事件 resolve 要求 note 去空格后为 1–120 字，可传 topic（见 packages/contracts/src/reasons.ts），缺省由服务端分类。仅在提交成功后纳入分析。周报、障碍分析和调整建议接收当前用户、当前数据代次、同一目标近 28 天按场景、原因码、分类聚合的次数，按最近一次反馈排序。用户输入原文不传给模型。清除记录时同步清除反馈历史。

同步请求示例（reasonCode 暂不说明用 null）：

```json
{
  "operationId": "e129c3cd-9693-4cac-a96c-e04b72b977c2",
  "dataGeneration": 0,
  "instanceId": "instance-id-from-server",
  "baseRevision": 0,
  "status": "skipped",
  "reasonCode": null,
  "postponedTo": null,
  "recordedAt": "2026-12-08T10:00:00.000Z"
}
```

- 一个实例只有一份当前有效记录，revision 初始 0，每次实际状态写入加 1；推迟后完成可再次提交，新 operationId 配最新 baseRevision。已完成/跳过的更正入口后置，不在 M1 私自覆盖终态。
- 终态再次修改返回 409 RECORD_FINALIZED。recordedAt 用于保留离线操作时间，服务端另保存接收时间，不允许凭客户端时间改变身份、清除代次、撤销期限或草案有效性。M2 的离线推迟须验证原操作时刻与原时段；若目标时间重连时已过，不安排过去通知，保持未完成并返回最新状态。
- reasonCode 首版：`time_conflict / too_tired / forgot / unsuitable / other`，仅跳过可非空，other 必填 note，允许 topic；其余状态为 null。不说明使用 null，不拼造原因。
- 推迟必须提供同一本地日、当前时刻之后的合法可用时点，不重叠、不跨日；C 调 D 校验并在同一事务更新实例时刻与记录，dueAt 随之更新。推迟不改变周模板，不计自动计划维护。其他状态 postponedTo=null。
- M1 客户端按实例串行提交；A 的离线阶段按实例排队，收到前一操作结果后用最新 revision 提交后一操作，不把相同旧 revision 发给多个写入。冲突后展示服务端当前记录，由用户明确选择；不能自动改编号覆盖。
- 去重作用域为当前账户加 operationId/requestId。先查原成功结果，再校验版本，避免重发被误判为旧 revision；同 ID 不同载荷返回 IDEMPOTENCY_CONFLICT。载荷比较采用结构化字段值，不依赖 JSON 键顺序。
- 版本/草案/内容/代次检查和成功结果存储必须与业务写入在同一数据库事务。清除使旧代次去重结果不可查询且旧操作失效；不得因优先查重泄露已清除内容。
- 冲突响应例：`{ok:false,error:{code:"REVISION_CONFLICT",message:"记录已更新，请确认",details:{currentInstance:Instance}}}`。公共类型已允许 details；具体错误类型随模块提交。
- 周范围由用户本地周一零时换算 UTC，再以 `[start,end)` 查询；截至 serverTime 已到期（dueAt <= serverTime）的非作废实例进入分母，已到期且 completed 进入分子。早完成的未来实例到期前不入完成率。
- validRecordCount 按本周所属有效实例去重，仅纳入已发生的有效记录；连续推迟或同步重试不增加样本。reasonCounts 只统计当前跳过记录的非空原因，未来无记录不推断原因。完成率输出 0–1 数值，百分比由前端格式化。
- reasonCounts 为 `{reasonCode,count}[]`，无原因返回 []；所有 count 为非负整数。接口空值用 null，集合空值用 []，不能让调用方猜测字段缺失的含义。
- 对历史保留的实例按其冻结 UTC 时刻归周，展示使用查询时用户时区；变更时区不回写历史。C 的 evidenceRevision 在有效记录、影响统计的计划版本和障碍摘要纠正时更新；D 的提交与纠正事务须调用 C 提供的 revision 方法。

### C03 实施约定（C 侧，待 D 正式接入）

- 新增 GET /today、POST /records/sync、GET /operations/:operationId、GET /stats/week，使用 C01 认证和 no-store。请求字段严格校验；operationId 为 UUID（规范为小写），baseRevision/dataGeneration 为非负安全整数，时间为有效 UTC ISO 字符串（允许省略毫秒，入库规范为毫秒格式）；拒绝未知字段。reasonCode/postponedTo 必填，可为 null，且遵守状态约束。
- 用户时区来自已保存偏好；today、week 及推迟缺偏好返回 409 SETTINGS_REQUIRED。date/weekStart 只接受单个 YYYY-MM-DD 参数，未知/重复参数拒绝；today 允许用户今天到第 6 个未来日，越界 DATE_OUT_OF_RANGE；weekStart 必须周一。周范围由本地日期边界换算 UTC，允许夏令时导致 23/25 小时的一天。
- D 的同步接口见 server/src/modules/records/dependencies.ts：getCurrentPlan、listInstances（UTC 半开范围，按 scheduledAt 归属）、getInstance、validateAndPostpone。读取只能返回正式计划/稳定实例，历史/已开始实例应保留；实例快照含 ownerUserId/dataGeneration/retired。C 不生成实例 ID，不直接访问 D 表。
- createApp 的第 4 参数注入 PlanDependencies；默认不接线，需调用 D 的路径返回 503 PLAN_DEPENDENCY_UNAVAILABLE（details.dependency 指明方法）。操作结果查询只依赖 C 自己的存储。测试适配器不用于正式启动。
- 同步顺序：结构校验 → 读取当前代次并比较 → 当前代次内查同 operationId 原成功结果 → 获取实例并校验归属/代次/有效性 → 比较 baseRevision → 检查终态 → 推迟校验/更新 → 保存记录、递增 evidenceRevision、保存原成功响应，全部在同一个同步写事务内。相同操作返回原响应，不受后来版本变化影响；同 ID 不同规范化字段值返回 IDEMPOTENCY_CONFLICT。失败不保存成功结果、不消耗修订。
- 不存在或非当前账户实例返回 404 NOT_FOUND；旧代次请求返回 409 DATA_GENERATION_MISMATCH，details={dataGeneration}，旧代次结果查询返回 404 OPERATION_NOT_FOUND；失效/旧代次实例返回 409 INSTANCE_RETIRED。REVISION_CONFLICT 和 RECORD_FINALIZED 的 details={currentInstance}；后者禁止 M1 更正已完成/跳过记录。
- 推迟由 C 校验目标在原实例同一本地日、服务端当前时刻之后、完整落在可用时段内且不跨日；D 的 validateAndPostpone 还须检查正式实例/重叠/生命周期，使用传入事务原子更新 scheduledAt/dueAt，不改周模板。D 返回值必须保留身份/版本/行动引用，时间须符合原行动时长；失败时 D 与 C 的修改一起回滚。
- 周统计只用当前代次非作废实例，按冻结 scheduledAt 在用户查询时区归周，dueAt <= serverTime 才进入分母，已到期且当前有效记录 completed 才进分子。validRecordCount/reasonCounts 按实例当前记录去重，以服务端 receivedAt 判定记录已被接收，不允许客户端 recordedAt 改变周边界或服务端期限。未来实例可提前完成，但到期前不进入完成率；零分母 completionRate=null。
- evidenceRevision 初始 0，按账户/清除代次隔离；每个实际记录写入递增，同步重发不变。C03 提供 readEvidenceRevision/bumpEvidenceRevision；C04 补齐可靠事件、服务端离线过期保护、反馈汇总与幂等 invalidateEvidence（见第 7 节）。D 的真实消费/反馈及 A 队列接线待完成；同一业务变更不要同时 bump 和 invalidate 双加。
- 共享读投影位于 packages/contracts/src/plan-read.ts（按现有契约提出，待 D 审查），C 的记录/响应类型在 records.ts；正式 D 服务接线、A/B 联调、审查合入仍属待验收项。

## 5. C/D 内部交接

同一进程内调用类型化服务，不通过 localhost HTTP。实现者在对应模块导出服务，调用方不直接写对方表。

|提供方 → 调用方|必须提供的能力|交接/失败规则|
|---|---|---|
|C → D|认证中间件；数据库连接/事务；读取目标偏好/代次；统计与 evidenceRevision|C01/C02 合入前给出导出类型；共享事务传入同一连接，禁止嵌套开启写事务|
|D → C|读取正式计划、按日展开/查询实例、推迟时段校验|D02 与 C03 联调；C 合并记录，不写计划模板或绕过 PlanCommitService|
|C → D|记录变更事件，含用户/实例/操作 ID/证据版本|M1 预留调用契约；M2 用同事务持久化待处理事件，D 消费幂等、失败重试；不能先响应再仅内存触发而丢事件|
|D → C|计划变化与障碍纠正的证据失效钩子|提交事务内更新 evidenceRevision；返回 A 刷新计划/通知所需版本|
|D → C|暂停/撤销 AI 任务、清理 D 所属数据|M3 清除事务协调，不保留可关联审计例外；晚返回任务提交前检查代次|

## 6. M2/M3 路由与契约门槛

下表列出预定路径，M3 数据清理字段见第 8 节。其他未完成的字段由实现方补充后交调用方审查。不能在缺契约时各自实现。完整首版包含这些功能，M1 完成不等于项目完成。

|阶段|负责/调用方|接口|
|---|---|---|
|M2|D/B|POST `/agent/barriers`、`/barriers/confirm`、`/agent/weekly-review`、`/agent/adjustments`；障碍纠正复用 confirm 并递增修订|
|M2|D/B|POST `/plans/decisions`、`/plans/pause`、`/plans/resume`；GET/PUT `/autonomy`|
|M2|D/A、B|GET `/events`、`/changes/current`；POST `/events/:id/defer`、`/events/:id/resolve`、`/events/:id/feedback`、`/changes/:id/undo`|
|M3|C/B、A|POST `/auth/reauth`；GET `/data`；POST `/data/clear`；GET `/data/clear/:id`；DELETE `/account`；账户删除后用同一清理凭据查询清理状态，不依赖已撤销会话|

必须补充的细则：D 定义正式拒绝与关闭区别、事件去重及同问题合并键、实际提示反馈 ID、撤销边界和停用内容处理；清除范围、凭据、重试和恢复约定见第 8 节。C 负责部署文档，A 负责真实设备通知/同步说明。

## 7. C04 的 M2 实施契约（C 提供，待 A/D 联调审查）

### 7.1 离线同步与过期推迟

沿用 C03 单操作请求和去重/冲突/代次顺序，不自动换编号、合并终态或改写代次。对推迟额外验证：recordedAt 不晚于 serverTime、postponedTo > recordedAt；再检查目标与原 scheduledAt 在用户同一本地日且完整落在可用时段，可提前操作未来日实例。D 的 PostponeInput 新增 recordedAt/originalScheduledAt/originalDueAt，须在同一事务重核原安排/版本及原操作时刻的合法性。C 只接受可识别的当前正式实例，旧实例或清除前操作不能借客户端时间恢复。

若上述原操作/时段合法，但 postponedTo <= serverTime，返回 409 POSTPONE_EXPIRED，details={currentInstance,serverTime}；保持原实例和当前记录，不新增成功结果/证据/事件，不创建过去通知。原始输入错误仍为 400；原成功操作重复发送优先返回原结果，即使目标时间已过。A 展示最新状态，由用户决定后续操作；不能将过期推迟自动标为完成。

### 7.2 记录事件的持久交接

- 每次新的成功记录写入，C 在同一个 SQLite 事务保存 record.changed outbox，含稳定 id、userId/dataGeneration、operationId/instanceId、recordRevision/evidenceRevision、previousStatus、record、服务端 receivedAt。同步重发不再创建事件；插入事件失败则 D 实例、C 记录/证据/操作结果一起回滚。迁移前的 C03 历史操作不伪造补发；D 首次接入需从真实当前记录初始化规则状态。
- C 导出 createRecordEventDispatcher(db,consumer,now).drain(limit)，单批 1–100，默认 50。D 实现 RecordEventConsumer.consume(connection,event) 同步处理，只写同一数据库内的规则状态/待处理任务，不发网络/模型调用、不自行开事务、不写活动计划。需要解释时持久化 D 的任务后另行执行；记录 HTTP 响应不等待消费者或模型。
- D 的业务修改、C 的幂等收据、事件 delivered 标记在同一事务提交。消费失败回滚全部消费效果，安全错误码 CONSUMER_FAILED；按 1s、2s、4s…上限 5min 重试，不永久丢弃。每账户/代次按 outbox 序号顺序交接，早期失败阻塞同账户后续事件，不阻塞其他账户。多进程通过共享 SQLite 写事务串行取件，不需要进程内锁或一次性内存通知。
- 旧代次/账户已清除的待处理事件不交付，标 cancelled；用户删除由外键级联清理 C 表。receipt 使已确认事件即使再次进入派发也不重复应用。D 不再用自己的其他通道重复累计相同记录；如有外部副作用，另持久化并按事件 id 幂等处理。
- 未接入 D 消费者时 drain 返回 503 EVENT_CONSUMER_UNAVAILABLE，保留待处理项，不将其确认。startRecordEventWorker 提供可停止的定时 drain；正式入口只在接入真实 consumer 后启动。D 消费者与生产 worker 接线/调度验证尚待联调及 C06，不能把测试消费者视为已运行服务。

### 7.3 证据失效

保留 C03 readEvidenceRevision/bumpEvidenceRevision，新增 captureEvidenceStamp/assertEvidenceCurrent，比较 dataGeneration、goalRevision、preferencesRevision、evidenceRevision；代次不符为 DATA_GENERATION_MISMATCH，其他不符为 409 EVIDENCE_STALE，details.currentEvidence 返回当前戳。D 在草案/摘要读取和最终提交时检查，不能仅等待异步事件后再拒绝旧证据。

invalidateEvidence(connection,userId,{changeId,dataGeneration,cause}) 要求调用方已有事务，cause 仅 plan_changed/barrier_corrected、changeId 为 UUID；同 changeId 同 cause 只递增一次，返回该次原 evidenceRevision，不同 cause 复用 ID 返回 IDEMPOTENCY_CONFLICT；代次先于查重检查。D 的计划/障碍变更与失效记录一起提交/回滚。C 不直接改 D 的草案或摘要表。

### 7.4 反馈汇总

新增 C 路由 GET /stats/feedback?from=YYYY-MM-DD&to=YYYY-MM-DD，两参数均省略为用户本周，提供时必须成对，from 含、to 不含，最多 90 个本地日；未知/重复参数拒绝。复用 Bearer/no-store，缺偏好 SETTINGS_REQUIRED。D 的 FeedbackDependencies.readFeedback(connection,userId,range) 返回 feedbackRevision 和实际展示投影（共享 feedback.ts），缺服务返回 503 FEEDBACK_DEPENDENCY_UNAVAILABLE，不能返回假零。

展示样本为当前账户/代次 shownAt 在 [startAt,endAt) 且不晚于 asOf 的不同 presentationId，必须是 A/B 实际展示后由 D 保存的服务器事实；没有实际展示的不进分母。响应观察到服务器当前 asOf，可能晚于展示窗口；窗口表示展示队列，不表示响应截止时间。相同事实 ID 去重，矛盾的相同 ID/跨展示响应/非法接受-撤销关联拒绝为 503 FEEDBACK_DATA_INVALID。D 投影不带自由文本或其他账户数据。

|字段|定义/分母|
|---|---|
|shownCount|不同实际 presentationId 数|
|deferredCount / dismissedCount / remindersDisabledCount / acceptedCount|至少有一条对应有效响应的展示数，同展示同类重复只计一次|
|deferRate / dismissRate / remindersDisabledRate / acceptRate|对应展示数 / shownCount，零分母 null|
|undoneCount / undoRate|有明确关联 accepted 响应的撤销展示数 / acceptedCount，零分母 null；稍后/关闭不算接受或正式拒绝|
|followUpDueCount|D 明确归因到未撤销接受的正式实例，按 instanceId 去重；当前代次非作废、scheduledAt 不早于该接受、dueAt <= asOf|
|followUpCompletedCount / followUpCompletionRate|上述到期实例中，当前记录为 completed、服务器接收不早于接受且不晚于 asOf 的实例数 / followUpDueCount，零分母 null|

同一展示可包含多类响应，各比例不相加为 1；同实例被多个展示关联只计一次。输出 FeedbackStats 含 from/to、timezone、UTC startAt/endAt、asOf、dataGeneration、feedbackRevision/evidenceRevision 和所有计数/比例。D 必须提供明确的 acceptanceId→instanceId 关联，C 不按时间接近推断因果；不把接受率当有效性结论。汇总是当前一致快照，历史展示窗口随后续响应/执行变化，不能当作任意历史时点恢复；复核须保存输入事实快照与版本。

D 的原始上报/反馈写入、展示去重和正式拒绝定义仍属 D06/A/B；C04 只接收上述读投影。查询后续执行需要 D02 的 getInstance（缺依赖仍 503）。这些内部契约与新增只读路由不代做 D 的 M2 业务路由。

## 8. C05 数据生命周期

共享类型在 packages/contracts/src/cleanup.ts。纯 C 库只管理账户、设置、记录和关联的同步数据，plan 和 autonomy 返回 null。下表的计划、授权、外部任务与审计处理是联合接入要求。联合模式须提供 CleanupDependencies，缺少清理依赖时返回 503 CLEANUP_UNAVAILABLE，不能报告跨模块清理成功。以下为本地实施参数，待 A/B 确认。接口使用统一响应、HTTPS 部署及 no-store。除状态查询外使用当前 Bearer 会话，禁止提交 userId。请求严格校验字段，清除和删除必须经用户明确确认。

|请求|成功 data 及调用约定|
|---|---|
|GET /data?offset=0|PersonalData，含本人资料、目标、偏好、正式计划、自主权、记录总数及每页最多 50 条记录。nextOffset 为空时结束。cleanup 显示范围与时限。|
|POST /auth/reauth|ReauthRequest，示例 {"password":"<当前密码>","scope":"preferences","dataGeneration":0}。返回 CleanupProof，服务端生成 requestId 和 cleanupToken。复核绑定当前账户、会话、范围和代次，有效期最多 5 分钟且不超过当前会话，首次提交只能执行一次。重新复核替代上一份未使用凭据。|
|POST /data/clear|CleanupRequest，例如 {"requestId":"<复核返回的 UUID>","cleanupToken":"<复核返回的凭据>","scope":"preferences","dataGeneration":0,"confirm":true}。只允许 goal、preferences、records、all。|
|DELETE /account|同上，scope 限 account。受理即撤销全部会话，随后凭清理凭据查询。|
|GET /data/clear/:id|id 是复核返回的 requestId。只接受 Authorization 头中的 Cleanup 加空格及 cleanupToken，不使用 URL 参数传密钥。未提交、凭据不符或结果到期统一返回 404。|

B 先显示影响范围，A 在最终提交前安全保存编号和凭据。用户取消时不调用执行接口。请求超时先查状态，重试使用原编号和原凭据。相同请求返回原任务当前状态，不能再次执行。凭据只能在原会话内首次提交，受理后仅能读取原任务结果。任务状态不含用户、邮箱或原始内容。

|范围|必须在确认前展示的影响|
|---|---|
|goal / preferences|清除选中的设置，保留另一项。暂停并移除依赖旧设置的计划、实例、草案及个性化衍生数据。历史行为保留为独立记录，可在 /data 查看，不再归入新计划。重新设置后需要重新确认计划。|
|records|清空记录、同步历史、推迟覆盖及衍生统计、事件、草案。保留目标、偏好、已确认的计划模板和自主权。|
|all|清除账户内全部业务数据与授权，保留登录账户。|
|account|删除账户、会话、个人业务数据及可关联审计。状态收据限时保留，备份需按恢复保护规则处理。|

开始受理后代次加一，旧同步、确认、草案和晚返回任务不得回写。数据清除保留当前登录，处理中暂时阻止业务读写。A 清理旧队列、缓存和通知，按最新代次重新加载。删除账户另清登录凭据。已有清除代次的设置写入须携带最新 dataGeneration，初始代次兼容未传的旧请求。

首次提交返回 CleanupStatus。立即完成为 200，等待重试为 202。pending → completed，失败进入 retrying，1 秒起指数退避至最多 5 分钟，重启续跑。受理后 15 分钟为活动库处理目标，逾期标记 overdue 并继续重试。完成后 7 天可查。目标时间不代表已清空所有历史备份。

错误包括 400 VALIDATION_ERROR、401 INVALID_CREDENTIALS / UNAUTHENTICATED、403 REAUTH_REQUIRED、409 DATA_GENERATION_MISMATCH / IDEMPOTENCY_CONFLICT / CLEANUP_PENDING、429 RATE_LIMITED、503 CLEANUP_UNAVAILABLE。身份复核沿用认证限流。客户端不打印原始凭据，清除结果未知不能显示成功。

## 9. D M2 接口契约（2026-12-21，2026-12-26 联调修正）

共享类型在 `packages/contracts/src/m2.ts`，路径与第二阶段要求一致。全部接口需要 `Authorization: Bearer <sessionToken>`，成功返回 `{ok:true,data}`，错误沿用统一结构。所有写操作必须由服务端重新校验内容审核、时段、证据修订、代次和授权；页面确认不能绕过门禁。

|方法/路径|请求|成功 data|主要错误/语义|
|---|---|---|---|
|GET `/autonomy`|无|`AutonomyView`（直接返回，不包外层 key）|默认 `conservative`、三项关闭、`revision=0`|
|PUT `/autonomy`|`AutonomyUpdateRequest` `{level,allowTimeShift,allowReminderFix,allowEquivalentSwap,baseRevision}`|`AutonomyView`，`revision+1`|400 `VALIDATION_ERROR`（字段/级别上限，单项开关不得超过级别上限）；409 `REVISION_CONFLICT`（details.currentAutonomy）|
|POST `/agent/weekly-review`|`{weekStart?}` 或 `{}`|`ReviewView`（直接返回）|缺设置 409 `SETTINGS_REQUIRED`；统计数据来自 C；低于 3 条有效记录不输出障碍假设；最多 2 个问题；每次生成保存分析，`analysisId` 用于确认/纠正|
|POST `/agent/barriers`|`{}`|`{analysis: BarrierAnalysisView}`|同上，不生成叙述；保存分析 `analysisId`|
|POST `/barriers/confirm`|`BarrierConfirmRequest` `{analysisId,reasonCode,isCorrection,note?}`|`ReviewView`|404 分析不存在；409 `EVIDENCE_STALE`（分析已过期/代次变化）；确认/纠正递增 `evidenceRevision`（cause=`barrier_corrected`），旧调整方案和旧草案立即失效|
|POST `/agent/adjustments`|`{}`|`{proposalId, options: AdjustmentOptionView[]}`；至少 2 个|409 `PLAN_CHANGE_REQUIRED`（无正式计划或暂停）；503 `GENERATION_UNAVAILABLE`；每个选项重新校验并服务端重算风险；有效期 30 分钟；每个选项返回 `templates` 供客户端修改预览，服务端同时保存选项供确认|
|POST `/agent/adjustments/preview`|`{templates: PlanTemplate[]}`|`AdjustmentPreviewView`：`{valid, changes, risks, requiresExplicitConfirm, templates, invalidReason?}`|按当前计划/偏好/授权重新校验修改后的模板；不修改任何计划或保存选项；无效时 `valid=false` 并返回 `invalidReason`|
|POST `/plans/decisions`|`PlanDecisionInput` `{requestId,optionId,decision,reasonCode,revised?}`|`{requestId, plan}`|decision=`accept|modify|reject|keep|pause`；accept/modify 必须带有效 optionId（modify 可带 `revised` 模板重新校验）；`requestId` 幂等（同 ID 不同载荷 409 `IDEMPOTENCY_CONFLICT`）；旧方案/证据变化 409 `EVIDENCE_STALE`；已有撤销窗口未关闭 409 `UNDO_WINDOW_OPEN`；reject/keep 支持 rejectReasons 和 keepReasons 对应原因，记录决定和原因，不改变计划|
|POST `/plans/pause`|`{}`|`{plan}`|无计划 404；幂等：已暂停返回当前计划；暂停时同步问责暂停计时，停止新实例|
|POST `/plans/resume`|`{}`|`{plan}`|无计划 404；幂等：已激活返回当前计划；恢复时暂停时间不计入 7 天无记录|
|GET `/changes/current`|无|`{change: CurrentChangeView \| null}`|只返回仍有 open 撤销窗口的最新变更；`undoable` 按服务器当前时间计算；包含差异 `changes`、原因、风险、来源和 `undoDeadline`|
|POST `/changes/:id/undo`|`{requestId}`|`{requestId, plan}`|撤销创建恢复前一有效计划的新版本；`requestId` 幂等；窗口过期/已撤销 409 `UNDO_EXPIRED`；停用内容不可恢复 409 `CONTENT_NOT_APPROVED`|
|GET `/events`|无|`{events: EventView[]}`|包含 pending/deferred/resolved；`prompted` 仅在实际上报展示后为 true；多阈值合并为同一事件|
|POST `/events/:id/defer`|`{}`|`{event}`|稍后不改计划、不算正式决定、不重置计数；事件进入 deferred 保留待办；重复 defer 幂等，不延长等待时间；已解决事件 400|
|POST `/events/:id/resolve`|`{decision:'adjust'|'pause'|'keep', reasonCode}`|`{event}`|事件 resolved；decision=pause 同时暂停当前计划；keep 必须提供有效原因（含 keepReasons），adjust/pause 必须传 null；同决定重试返回原回执，已解决后改成另一决定返回 400|
|POST `/events/:id/feedback`|`{displayed:boolean, response?:'deferred'|'closed'|'accepted'|'dismissed'}`|`{feedbackId: string \| null}`|`displayed=true` 才创建展示事实并标记 prompted，只传 `displayed:true`（无 response）时只记录已展示；response 映射到 C 反馈投影（closed/dismissed→dismissed）；accepted 只能在事件 resolved 后、deferred 只能在事件 deferred 后上报；同一事件合并展示，重复反馈不重复创建展示|

### 9.1 示例

`POST /agent/weekly-review` 返回 data：

```json
{
  "stats": {
    "weekStart": "2026-12-07",
    "timezone": "Asia/Shanghai",
    "dueCount": 4,
    "completedCount": 1,
    "completionRate": 0.25,
    "validRecordCount": 3,
    "reasonCounts": [
      { "reasonCode": "time_conflict", "count": 2 },
      { "reasonCode": "too_tired", "count": 1 }
    ],
    "evidenceRevision": 4
  },
  "narrative": [
    { "id": "weekly_uuid", "source": "rule_template", "kind": "observation", "text": "本周到期 4 个，完成 1 个，完成率 25%。", "evidence": ["到期行动 4 个"] },
    { "id": "an_uuid", "source": "rule_template", "kind": "barrier_hypothesis", "text": "假设：时间冲突", "evidence": ["本周结构化原因中出现 2 次", "有效记录 3 条"] }
  ],
  "questions": ["本周最影响执行的是「时间冲突」吗？"],
  "confirmedSummary": null,
  "analysisId": "an_uuid"
}
```

`POST /barriers/confirm`：

```json
{ "analysisId": "an_uuid", "reasonCode": "time_conflict", "isCorrection": true, "note": "时间冲突" }
```

`POST /agent/adjustments` 返回 data：

```json
{
  "proposalId": "prop_uuid",
  "options": [
    {
      "id": "opt_uuid",
      "title": "整体后移 15 分钟",
      "summary": "基于当前周模板与可用时段；只移动时间，不改变行动与频率。",
      "changes": [
        { "field": "桌边站立一会儿时段", "before": "18:00 · 2 分钟", "after": "18:15 · 2 分钟" }
      ],
      "rationale": "基于当前周模板与可用时段；只移动时间，不改变行动与频率。",
      "risks": ["低风险：不改变行动结构与频率", "只移动时间，不改变行动和频率"],
      "requiresExplicitConfirm": true,
      "valid": true
    }
  ]
}
```

`POST /plans/decisions` 接受方案：

```json
{ "requestId": "uuid", "optionId": "opt_uuid", "decision": "accept", "reasonCode": "time_conflict" }
```

`POST /events/:id/feedback`：

```json
{ "displayed": true }
```

只上报展示时不产生 response 行；随后处理事件时再上报 `{ "displayed": true, "response": "closed" }`。

`POST /agent/adjustments/preview`：

```json
{ "templates": [ { "actionId": "stand_desk_2m", "actionVersion": 1, "weekdays": [1,2,3,4,5], "startTime": "18:15", "rationale": "调整后可执行", "title": "桌边站立一会儿", "durationMinutes": 2, "source": {"title": "WHO", "url": "https://example"}, "reviewedAt": "2026-12-01T00:00:00.000Z" } ] }
```

### 9.2 自主权与自动维护

- 默认保守；`PUT /autonomy` 按级别上限校验：保守三项全关；平衡允许 `allowTimeShift`、`allowReminderFix`；积极再允许 `allowEquivalentSwap`。单项开关不能超过级别上限，`baseRevision` 冲突返回 409。
- `M2Service.runAutomaticMaintenance(userId)` 只在选项低风险且 `allow*` 授权时调用 `PlanChangeService(mode=auto)` 生成计划新版本、审计和 24h 撤销窗口；未授权时返回 `applied=false` 不改计划。
- 正式接受/修改调整时，D 在 `d_feedback_presentation`/`d_feedback_response` 写入明确的 accepted 响应，并把新计划版本下一周内未来实例作为 `followUps` 归因写入 `d_feedback_followup`；C 的 `/stats/feedback` 可据此统计后续到期/完成数。
- 7 天无记录由 `M2Service.checkAccountability(now)` 周期执行（入口 `ACCOUNTABILITY_INTERVAL_MS`，默认 60000ms）；读取 C 当前目标/最新记录时间，计划或目标暂停时不计时；同一目标只保留一个未解决事件，多阈值合并。
- 真实模型通过环境变量配置：`DEEPSEEK_API_KEY`（必需才启用）、`DEEPSEEK_MODEL`（默认 `deepseek-chat`）、`DEEPSEEK_BASE_URL`（默认 `https://api.deepseek.com`）。未配置或模型失败/超时按 Agent 服务规则回退 `rule_template`，不阻塞记录接口。

### 复盘方案编辑

POST /agent/adjustments 的每个选项可附带 templates（PlanTemplate[]）。POST /plans/adjustment-preview 接收 { optionId, revised: PlanTemplate[] }，复用归属、时效、计划版本和排期检查，仅返回 AdjustmentOptionView，不提交变更。用户明确确认后才向 POST /plans/decisions 发送 modify 和预览过的 revised，缺少 revised 返回 400。

### 每周统计明细

GET /stats/week 沿用 weekStart（当地周一），返回 WeekStats.breakdown。daily 按周一至周日列出 date、due、completed、skipped，periods 按本地计划开始时间 0–12、12–18、18–24 点分段，actions 按 actionId 和 title 汇总。各组仅统计已到期有效实例，推迟不计完成。longestStreak 为该周连续至少完成一项已到期行动的最长自然日数，today 为用户时区日期。记录数和原因仍包含提前提交的记录。历史周仅查统计，不改当前计划。

### 复盘效果与个性化反馈

- GET /review/insights 返回 ReviewInsights。impact 只比较当前计划及其紧邻的上一版本，撤销后不沿用上一次结果。仅计已到期行动，按偏好时区排除调整当天及尚未结束的今天，两侧截取相同数量的完整自然日，最多 7 天。分母为零不展示百分比。
- feedback 只返回当前账号、当前数据代次、当前目标最近 28 天的反馈类别、原因码、日期、场景和反馈标识。原始说明不返回。
- POST /review/feedback/:id 支持 action=correct（附 reasonCode，other 要求 note，可选 topic）或 remove。过期或不属于当前用户的反馈返回 404。成功后原分析和未应用的旧方案失效，返回最新 ReviewInsights。原始行动统计和已应用的计划不变。
- /agent/adjustments 中的 source 标明 agent 或 rule_template，rationale 说明生成依据。
