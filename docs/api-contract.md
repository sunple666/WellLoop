# API 契约

## 已实现

`GET /health` 无需认证：200 `{"ok":true,"data":{"service":"wellloop-server","status":"ok"}}`。
未知路径：404 `NOT_FOUND`；非法 JSON：400 `INVALID_JSON`。其他业务路径均未注册。

## 契约状态与适用范围

以下为 2026-12-08 开工版实施约定，不是 Assignment 2 原文字段，也不是已经实现的接口。M1 路径和字段按本文开发；改动须先更新本文和共享类型，再由调用方审查。实际实现状态见 [任务清单](tasks.md)，未注册路径仍返回 404。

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

## 3. M1 路由（均待实现）

表中响应仅列 `data` 内容；注册创建返回 201，其他成功返回 200。调用方：账户与今日 A，设置和草案 B。

|方法/路径|负责|请求|成功 data|主要错误|
|---|---|---|---|---|
|POST `/auth/register`|C|`{email,password}`|Session|409 EMAIL_IN_USE；400 VALIDATION_ERROR|
|POST `/auth/login`|C|`{email,password}`|Session|401 INVALID_CREDENTIALS，不区分账户不存在/密码错误|
|POST `/auth/logout`|C|无请求体|`{loggedOut:true}`|撤销当前会话；客户端收到 401 也执行本地退出|
|GET `/content/topics`|D|无|`{items:[{code,title}]}`|只列有生效审核内容的目标/主题，空库返回空数组|
|GET `/content/items?topic=<code>`|D|topic 可选|`{items:[HealthContent]}`|仅生效审核信息；400 不合法查询；无匹配返回空数组；行动库由模型内部工具读取|
|GET `/goal`|C|无|`{goal:Goal或null}`|无目标是 200 空数据|
|PUT `/goal`|C|`{goalCode,baseRevision}`|`{goal:Goal}`|409 REVISION_CONFLICT；已有活动计划时 M1 返回 409 PLAN_CHANGE_REQUIRED，不静默换目标|
|GET `/preferences`|C|无|`{preferences:Preferences或null}`|无设置是 200 空数据|
|PUT `/preferences`|C|Preferences 的可编辑字段及 `baseRevision`，不提交 revision|`{preferences:Preferences}`|400 VALIDATION_ERROR；409 REVISION_CONFLICT；已有活动计划的 M1 编辑返回 PLAN_CHANGE_REQUIRED，M2 接入重校验/通知重排后解除限制|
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

## 4. 记录、幂等及统计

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
- reasonCode 首版：`time_conflict / too_tired / forgot / unsuitable / other`，仅跳过可非空，other 不附自由文本；其余状态为 null。不说明使用 null，不拼造原因。
- 推迟必须提供同一本地日、当前时刻之后的合法可用时点，不重叠、不跨日；C 调 D 校验并在同一事务更新实例时刻与记录，dueAt 随之更新。推迟不改变周模板，不计自动计划维护。其他状态 postponedTo=null。
- M1 客户端按实例串行提交；A 的离线阶段按实例排队，收到前一操作结果后用最新 revision 提交后一操作，不把相同旧 revision 发给多个写入。冲突后展示服务端当前记录，由用户明确选择；不能自动改编号覆盖。
- 去重作用域为当前账户加 operationId/requestId。先查原成功结果，再校验版本，避免重发被误判为旧 revision；同 ID 不同载荷返回 IDEMPOTENCY_CONFLICT。载荷比较采用结构化字段值，不依赖 JSON 键顺序。
- 版本/草案/内容/代次检查和成功结果存储必须与业务写入在同一数据库事务。清除使旧代次去重结果不可查询且旧操作失效；不得因优先查重泄露已清除内容。
- 冲突响应例：`{ok:false,error:{code:"REVISION_CONFLICT",message:"记录已更新，请确认",details:{currentInstance:Instance}}}`。公共类型已允许 details；具体错误类型随模块提交。
- 周范围由用户本地周一零时换算 UTC，再以 `[start,end)` 查询；截至 serverTime 已到期（dueAt <= serverTime）的非作废实例进入分母，已到期且 completed 进入分子。早完成的未来实例到期前不入完成率。
- validRecordCount 按本周所属有效实例去重，仅纳入已发生的有效记录；连续推迟或同步重试不增加样本。reasonCounts 只统计当前跳过记录的非空原因，未来无记录不推断原因。完成率输出 0–1 数值，百分比由前端格式化。
- reasonCounts 为 `{reasonCode,count}[]`，无原因返回 []；所有 count 为非负整数。接口空值用 null，集合空值用 []，不能让调用方猜测字段缺失的含义。
- 对历史保留的实例按其冻结 UTC 时刻归周，展示使用查询时用户时区；变更时区不回写历史。C 的 evidenceRevision 在有效记录、影响统计的计划版本和障碍摘要纠正时更新；D 的提交与纠正事务须调用 C 提供的 revision 方法。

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

路径在此锁定，字段尚未完成；相应任务开始时先由实现方补充请求/响应、状态机、错误和真实样例，再由调用方审查。不能在缺契约时各自实现。完整首版包含这些功能，M1 完成不等于项目完成。

|阶段|负责/调用方|接口|
|---|---|---|
|M2|D/B|POST `/agent/barriers`、`/barriers/confirm`、`/agent/weekly-review`、`/agent/adjustments`；障碍纠正复用 confirm 并递增修订|
|M2|D/B|POST `/plans/decisions`、`/plans/pause`、`/plans/resume`；GET/PUT `/autonomy`|
|M2|D/A、B|GET `/events`、`/changes/current`；POST `/events/:id/defer`、`/events/:id/resolve`、`/events/:id/feedback`、`/changes/:id/undo`|
|M3|C/B、A|POST `/auth/reauth`；GET `/data`；POST `/data/clear`；GET `/data/clear/:id`；DELETE `/account`；账户删除后用同一清理凭据查询清理状态，不依赖已撤销会话|

必须补充的细则：D 定义正式拒绝与关闭区别、事件去重及同问题合并键、实际提示反馈 ID、撤销边界和停用内容处理；C/D 定义清除范围、复核凭据有效期、删除任务状态、故障重试和备份删除保护。C 负责部署文档，A 负责真实设备通知/同步说明。
