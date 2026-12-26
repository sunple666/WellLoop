# WellLoop D 角色交接文档

负责人：徐雨翔（GitHub `x-yy-x`）  
日期：2026-12-21  
分支：`feat/d-m2`（基于 `integration/abcd-local` `09a6d20`）  
详细说明：[d-implementation.md](d-implementation.md)  
评估用例：[../evaluation/d-agent-cases.md](../evaluation/d-agent-cases.md)

## 1. 一句话状态

D 的 M1 已接入 C 并在 `integration/abcd-local` 跑通；本分支补齐第二阶段 M2：自主权、周复盘/障碍纠正、调整建议、决定/暂停恢复、24h 撤销、问责事件与反馈、7 天无记录调度，以及 DeepSeek 环境变量适配和规则回退。**未配置 DEEPSEEK_API_KEY 时仍使用规则模板；真实模型评估需密钥后执行。**

## 2. 联调完成内容

### 2.1 与 C 的接线

- 新增 `server/src/modules/d/sqlite/`：
  - `plan-store.ts`：`SqlitePlanStore` 实现 `PlanStore`，使用 C 的 `DatabaseSync` 与 `withTransaction`。
  - `accountability-store.ts`：`SqliteAccountabilityStore` 实现 `AccountabilityStore`。
  - `content.ts`：D 内容幂等种子、从数据库加载内容库、`isApprovedGoalCode` 审核目标查询。
  - `plan-dependencies.ts`：实现 C03 `PlanDependencies`：`getCurrentPlan`、`listInstances`、`getInstance`、`validateAndPostpone`。
  - `integration.ts`：`createDIntegration(db)` 装配 D 服务，并返回：
    - `SettingsDependencies`（当前是否有正式计划、目标代码是否审核有效）
    - `PlanDependencies`（计划/实例/推迟）
    - `FeedbackDependencies`（从 D 反馈表读取真实展示投影；目前为空表即真实空结果）
    - `CleanupDependencies`（`read`、`pause`、`cancel`、`purge`）
    - `RecordEventConsumer`（同步消费 `record.changed` 更新问责规则状态）
    - D 的 M1 路由
- `server/src/app.ts`：`createBackend` 支持 `dRouter`，在 C 的 404 兜底前用 `requireAuth(auth)` 挂载。
- `server/src/index.ts`：正式入口创建 `createDIntegration`，传入全部 C 依赖；启动记录事件 worker，关闭时先停 worker/清理定时器再关数据库。
- 证据失效：D 的计划提交/暂停/变更/撤销事务内调用 C 的 `invalidateEvidence`，使用同一连接和事务，失败一起回滚。
- 推迟：C03 在记录写事务中调用 D 的 `validateAndPostpone`；D 将新时刻写入 `d_instance_override`，保留原模板与版本。
- 清理：目标/偏好清除先暂停计划再清理 D 表；记录清除删除推迟覆盖、草案、事件与反馈，保留计划模板与自主权；`all`/`account` 清理授权及全部 D 数据。
- 晚返回任务：`AgentService.cancelUser` 取消仍在运行的任务；保存草案/提交前重新读取 C 的设置与证据修订，旧代次/旧证据拒绝写入。
- 共享类型合并：`packages/contracts` 统一导出 C 与 D 的类型，`plan-read.ts` 改为复用 `content.ts`/`plans.ts` 的权威声明，避免重名冲突。

### 2.2 新增迁移

- 原 D 迁移文件名已改为 C 迁移执行器要求的大写角色标记：
  - `server/migrations/202612081200_D_content_and_plans.sql`
  - `server/migrations/202612081201_D_accountability.sql`
- 新增联调迁移：
  - `server/migrations/202612190003_D_integration.sql`：`d_autonomy`、`d_instance_override`、反馈展示/响应/归因/修订表。

> 表前缀仍为小写 `d_`；C 迁移执行器要求的是文件名角色标记 `_D_`。旧数据库已执行的迁移记录不能改名覆盖，联调使用新临时库。

### 2.3 业务能力（原有 D 实现 + 联调）

- **D01 内容库**：3 主题、12 审核行动版本、3 条健康内容；固定版本幂等种子；approved + effective 门禁；停用/回滚。
- **D02 计划/实例**：草案 30 分钟有效；提交事务内复核目标/偏好/证据/代次/基础版本；`requestId` 幂等与结果查询；不可变计划版本；按版本+模板+本地日期确定性展开实例；暂停/恢复；推迟时段校验。
- **D03 初始 Agent**：五工具边界；模型输出只信任 `actionId/version` 与时间，内容字段回填审核库；10 秒总期限、一次重试、规则降级；来源标注。
- **D04 障碍/复盘/调整**：少于 3 条有效记录不输出可纠正假设；最多 2 个假设/问题；至少两个调整候选并服务端重算风险。
- **D05 授权/变更/撤销**：风险分级；未知风险转人工；单一 24 小时撤销窗口；恢复旧版本；审计；变更幂等。
- **D06 问责事件**：连续 3 次跳过、连续 2 次正式拒绝、7 天无记录；重置/暂停/合并/仅主动提示一次；记录事件通过 C outbox 同步消费，操作 ID 去重。
- **D07 评估**：用例骨架已写，规则路径有测试；真实模型评估未执行。

## 3. 验证结果

使用仓库要求的 Node 24.16.0 运行（Node 22.14 的 `node:sqlite` 行为不同，不能作为 C/D 测试环境）：

```bash
npm run typecheck      # mobile/server/contracts 全部通过
npm test               # 94 个测试全部通过
npm run build:server   # 通过
# 编译 smoke（使用 Node 24）：
node server/test/settings-compiled-smoke.mjs
node server/test/records-compiled-smoke.mjs
node server/test/reliability-compiled-smoke.mjs
node server/test/cleanup-compiled-smoke.mjs
```

新增 `server/test/d-integration.test.ts` 走真实 HTTP + SQLite 流程：注册 → 保存目标/偏好 → 内容门禁 → 初始草案 → 确认计划 → 设置门禁 409 → 今日实例 → 同步完成/跳过记录 → outbox 消费产生问责事件 → 离线推迟 → 周统计 → 反馈投影 → 目标清除 → 重新设置目标。

编译 smoke 覆盖：设置/记录/可靠事件/证据/反馈及 C05 备份恢复与删除保护。C 原有测试中仅更新了“迁移数量 5→8”和混合 schema 下清理依赖的测试夹具，没有删减断言。

## 4. 仍需团队确认/后续

| # | 事项 | 当前状态 | 需要谁确认 | 建议 |
|---|---|---|---|---|
| 1 | 实例的持久化形态 | 不建每个实例的物理行；持久化不可变计划版本 + `d_instance_override` 保存推迟后的时刻，其他实例按版本/模板/日期确定性重建 | C/B | 当前已满足 C03/C04/推迟/历史查询；若 B 需要逐实例可编辑或列表物化，再补 `d_plan_instance` |
| 2 | 人工变更的撤销窗口 | 人工变更和自动维护都开 24h 窗口 | B/C | 若只允许自动维护撤销，人工变更改为只审计 |
| 3 | 7 天无记录触发 | 规则服务支持，但 C 目标创建没有 D 回调，也尚无周期调度任务；当前只在记录事件消费/显式检查时评估 | C/D | M2 前补目标创建通知或定时检查 worker，并接入 `onPause` 同步计划暂停 |
| 4 | 真实模型 | 未接服务商/密钥，全部走规则降级 | 全组 | 确定服务商、型号、费用与密钥保管人；D 写适配器并跑 D03/D07 |
| 5 | M2 路由与契约 | 服务方法已具备，路由尚未注册 | B/C/D | 先补 `docs/api-contract.md` 的 M2 字段/状态机，再注册 `/agent/barriers`、`/events*`、`/changes*`、`/autonomy` |
| 6 | 反馈原始上报 | C 的 `/stats/feedback` 已接 D 的读投影；D 表可存，但实际展示/响应写入路由待 M2，A/B 尚未上报 | A/B/D | M2 定 presentation/响应/接受-撤销 ID 规则后补写入接口与测试 |
| 7 | 已确认障碍摘要 | 规则/模型能产出假设，但确认后的摘要尚未持久化 | B/D | 补摘要表与纠正接口，纠正时调用 `barrier_corrected` 证据失效 |
| 8 | 移动端 tsconfig | 为共享 contracts 的 `.ts` 导出加了 `allowImportingTsExtensions` | A | 确认不影响 Expo 构建 |
| 9 | 跨进程任务取消 | `cancelUser` 只取消当前进程内 Agent 任务；尚未持久化模型任务表 | D | 引入持久化任务队列后按代次取消；未入队前晚返回已由代次/证据复核拦截 |

## 5. 交接检查清单

- [x] D 的 SQLite `PlanStore`、`AccountabilityStore` 实现。
- [x] `createDRouter` 用 C 会话认证与 C 设置上下文挂载。
- [x] 证据失效、记录事件消费、清理暂停/取消/清理方法接线。
- [x] D 迁移使用大写 `_D_` 角色标记并被 C 迁移执行器执行。
- [x] 启动时幂等 seed 内容库。
- [ ] 真实模型适配器与 D07 评估。
- [ ] M2 契约与路由（障碍/复盘/事件/变更/自主权/反馈写入）。
- [ ] 已确认障碍摘要表与纠正失效。
- [ ] 7 天无记录定时/目标创建基线接线。
- [ ] A/B 真机与页面联调、通知重排。


## 8. 2026-12-21 M2 增量

### 接口与共享类型

- 新增 `packages/contracts/src/m2.ts` 并从 `index.ts` 导出：`AutonomyView`、`ReviewView`、`BarrierAnalysisView`、`AdjustmentOptionView`、`CurrentChangeView`、`EventView` 等。
- `docs/api-contract.md` 新增第 9 节 M2 契约与 JSON 示例。
- 路由在 `server/src/modules/d/m2-router.ts`，与 M1 路由一起由 `createDIntegration` 返回并挂载：
  - GET/PUT `/autonomy`
  - POST `/agent/weekly-review`、`/agent/barriers`、`/barriers/confirm`、`/agent/adjustments`
  - POST `/plans/decisions`、`/plans/pause`、`/plans/resume`
  - GET `/changes/current`；POST `/changes/:id/undo`
  - GET `/events`；POST `/events/:id/defer`、`/resolve`、`/feedback`

### 存储与行为

- 迁移 `202612210001_D_m2.sql`：自主权 `revision`、`d_barrier_analysis`、`d_barrier_summary`、`d_adjustment_option`、`d_event_presentation`、变更来源/原因/时间列。
- 自主权默认保守；PUT 校验级别上限和 `baseRevision`（409 `REVISION_CONFLICT`）；集成上下文实时读取。
- 周复盘/障碍分析保存 `analysisId`；确认/纠正调用 C `invalidateEvidence(cause=barrier_corrected)`，旧调整方案返回 409 `EVIDENCE_STALE`，旧草案按证据戳失效。
- 调整建议每次保存为服务端选项（30 分钟有效），至少两个；`POST /plans/decisions` 接受/修改通过 `PlanChangeService` 人工路径，拒绝/保持记录决定与原因，`requestId` 幂等。
- 自动维护：`M2Service.runAutomaticMaintenance` 只在低风险且自主权允许时应用并开 24h 撤销窗口；未授权不改计划。
- 事件反馈写入 C 的反馈展示投影表并递增 `feedbackRevision`；`displayed=true` 才记 prompted；closed/dismissed 映射为 dismissed。
- 7 天无记录：`M2Service.checkAccountability` 读取 C 目标/最新记录时间，暂停目标或计划不计时；入口按 `ACCOUNTABILITY_INTERVAL_MS`（默认 60s）周期运行，同一目标合并为一个事件。
- B 页面已接线：`fetchReview` 调用 `/agent/weekly-review`，复盘页事件列表和调整卡片在非演示模式也加载，`hasCorrectableHypothesis` 接受 agent/rule_template。

### 真实模型（DeepSeek）

- 新增 `server/src/modules/d/agent/deepseek.ts`：OpenAI 兼容 `/chat/completions`，支持五工具调用循环、10 秒总期限/一次重试（由 AgentService 控制）、超时/故障回退规则。
- 环境变量（只放 `server/.env`，不提交）：
  - `DEEPSEEK_API_KEY`：唯一必需项，未设置则不启用模型
  - `DEEPSEEK_MODEL`：可选，默认 `deepseek-chat`
  - `DEEPSEEK_BASE_URL`：可选，默认 `https://api.deepseek.com`
- 未配置密钥时所有任务走 `rule_template`；配置后首次真实调用的时延/费用需按 D07 记录。
- 2026-12-21 已用环境中的 DeepSeek 密钥跑 3 轮 × 4 类任务：12/12 成功，10/12 ≤8s，adjustments 最大 9.62s 超过 8s 目标；usage 78,793 tokens，费用待平台账单核对。详见 `evaluation/d-agent-cases.md`。

### 新增验证

- `server/test/d-m2.test.ts`：自主权校验/冲突、周复盘、障碍纠正后旧方案失效、调整方案、接受/重放幂等、当前变更、撤销、暂停/恢复、合并事件、反馈投影、自动维护与未授权拦截。
- `server/test/d-deepseek.test.ts`：无密钥禁用、OpenAI 兼容请求格式、工具调用循环与 JSON 回退解析。


## 9. 2026-12-26 修复与整合

- 分支 `integration/m2-fix` 合并 `integration/abcd-local`（dfe7ca9）与 `feat/d-m2`（3ccc977），并补齐以下功能问题：
  1. 合并后完整 M2 后端启用，删除重复的临时 event-router，统一使用 M2Service/m2-router。
  2. 无模型密钥或模型失败时规则版障碍假设显示为 `rule_template`，B 复盘页可正常展示/纠正。
  3. 新增 `POST /agent/adjustments/preview`，调整方案返回 `templates`，B 真实模式可编辑行动时间/时长并预览校验后提交 modify。
  4. 重复 defer 幂等，不再延长 24h 等待；resolve 的 keep 必须带原因，adjust/pause 必须 null，同决定重试返回原回执，改判 400。
  5. 事件只上报 displayed 也记录展示并标记 prompted；Today 页新增未提示事件的站内提示（显示后上报，避免重复主动提示）。
  6. 接受/修改调整时写入 accepted 反馈展示与 followUps，C 的后续执行指标可统计；已用测试验证 followUpDueCount/followUpCompletedCount。
  7. DeepSeek prompt 限制工具轮次，3 轮复测 12/12 成功、最大 4.05s、20,318 tokens。
- 仍未完成/需决定：系统级推送（应用未打开时送达 7 天提示）需要 A 的推送/后台任务方案或 Push 服务；费用需在 DeepSeek 控制台账单核对；真实模型故障注入和大样本 P95 待补。

## 10. 2026-12-26 界面实测修复

- 目标选项来自 D 审核内容主题（当前种子库 3 个：减少久坐、规律休息、睡前准备），属于内容门禁特性，不支持自由文本目标。
- 设置页与调整修改页的时间输入改为可选小时/分钟的选择器（时间无需手输 HH:mm）；设置页默认时段按当前时间选择最近的未来时段。
- 模型生成的初始计划 weekdays 会对齐到匹配可用时段的完整星期，避免周末无行动。
- 今日为空时显示原因及下一项即将到来的行动，不再只显示空白卡片。
- 个人页在真实模式显示暂停/恢复计划、自主权、变更与撤销入口；暂停/恢复版本使用新的生效时间戳。
- Node 24 下 typecheck、服务端 99 项测试、移动端 26 项测试、lint、构建及 4 项编译 smoke 通过。
