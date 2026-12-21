# WellLoop D 角色交接文档

负责人：徐雨翔（GitHub `x-yy-x`）  
日期：2026-12-19  
联调分支：`integration/cd`（基于 `c-backend` `9578f83` 与 `feat/d-module` `78cf2e6` 合并）  
详细说明：[d-implementation.md](d-implementation.md)  
评估用例：[../evaluation/d-agent-cases.md](../evaluation/d-agent-cases.md)

## 1. 一句话状态

D 负责的内容库、正式计划/实例、四类 Agent 工作流、风险变更/撤销、问责事件已经用 SQLite 持久化并接入 C 的认证、设置、记录同步、统计、反馈投影、清理和事件 outbox。M1 主流程已在真实数据库上跑通；**真实模型调用和 M2 路由仍未接入**。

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
