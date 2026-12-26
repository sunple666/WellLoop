# D 模块实现与交接

负责人：徐雨翔（GitHub `x-yy-x`）  
日期：2026-12-21  
范围：审核内容、计划/草案/实例、Agent 工作流、自主权与撤销、规则问责事件。  
基线：`docs/api-contract.md`、`docs/development-plan.md` 第 6–7 节、`docs/tasks.md` D01–D07。  
联调说明：`docs/d-handoff.md`、C 交接 `docs/handoffs/C01-C03.md`。

> 当前 `feat/d-m2` 分支在 `integration/abcd-local` 上补齐 M2 路由、自主权、障碍纠正、调整/决定/撤销、事件反馈、7 天调度与 DeepSeek 适配；无密钥仍回退规则模板。

## 1. 完成情况

| 任务 | 状态 | 已落地内容 | 仍需补齐 |
|---|---|---|---|
| D01 内容库 | 已接入 SQLite | 3 主题、12 审核行动版本、3 条健康内容；固定版本幂等种子；approved + effective 门禁；停用/回滚；库表种子与加载 | 图形审核后台后移 |
| D02 计划与实例 | 已接入 SQLite | 草案 30 分钟有效；`PlanCommitService` 事务内复核设置/证据/代次/版本；`requestId` 幂等与结果查询；不可变版本；确定性展开；`d_instance_override` 保存推迟时刻；暂停/恢复；`PlanDependencies` 四项适配 | 若团队要求逐实例物理行再补表 |
| D03 初始 Agent | 规则路径已接入，模型待接 | 五工具边界；输出只信任审核行动 ID/版本与时间；10 秒期限、一次重试、规则降级；来源标注；取消与代次复核 | 真实模型适配器、密钥、D03 时延/费用实测 |
| D04 障碍/复盘/调整 | 规则路径完成，模型待接 | 0/1–2/≥3 样本分层；最多 2 个假设/问题；至少两个调整候选；服务端重算风险 | 已确认障碍摘要持久化；真实模型质量评估 |
| D05 决定/授权/撤销 | 服务完成，M2 路由待契约 | 暂停/恢复；风险分级；未知风险转人工；单一 24h 撤销窗口；恢复旧版本；审计；变更幂等 | M2 `/plans/decisions`、`/plans/pause`、`/plans/resume`、`/autonomy` 路由 |
| D06 问责事件 | 服务已接入 worker | 3 次跳过/2 次拒绝/7 天无记录；重置、暂停、多阈值合并、仅主动提示一次；通过 C outbox 消费并去重 | 7 天无记录定时检查/目标创建基线；M2 `/events*` 路由；A/B 展示反馈写入 |
| D07 评估 | 部分 | 规则路径与集成链路有自动测试，用例表已写 | 真实模型四类任务、P95、费用、越界/故障实测 |

## 2. 代码地图

```
packages/contracts/src/
  common.ts content.ts plans.ts agent.ts events.ts errors.ts index.ts
  auth.ts settings.ts records.ts reliability.ts feedback.ts cleanup.ts plan-read.ts

server/src/modules/d/
  content.ts              内容库门禁、版本、停用/回滚
  seed.ts                 固定版本种子
  errors.ts               DomainError + HTTP 状态
  time.ts                 时区、本地日期、UTC 换算
  stats.ts                C→D 聚合统计接口
  hooks.ts                D→C evidenceRevision 失效钩子
  plans/
    validation.ts         3–7、审核、时长、时段、重叠、目标
    instances.ts          确定性展开与稳定实例 ID
    risk.ts               变更风险分级
    store.ts              PlanStore 接口 + 内存实现
    service.ts            草案、提交、幂等、暂停/恢复、推迟校验
  agent/
    input.ts              脱敏模型载荷
    normalize.ts          只信任 actionId/version + 时间，内容字段回填
    toolbox.ts            五工具边界与调用次数上限
    rules.ts              初始计划/障碍/复盘/调整规则降级
    service.ts            四类任务、10 秒期限、一次重试、来源标注、取消
  changes.ts              风险变更、单一撤销窗口、撤销、审计
  events.ts               问责规则、合并、提示、反馈
  router.ts               M1 路由；认证由 C 中间件提供，错误兼容 C ApiError
  module.ts               内存装配（单测）
  sqlite/
    content.ts            内容库写库/读库/审核目标查询
    plan-store.ts         SqlitePlanStore
    accountability-store.ts SqliteAccountabilityStore
    plan-dependencies.ts  C03 PlanDependencies 适配
    integration.ts        createDIntegration：C 依赖、清理、消费者、路由装配
    m2.ts                 M2Service：自主权、复盘、障碍、调整、决定、撤销、事件、调度、自动维护
  m2-router.ts            M2 路由
  agent/deepseek.ts       DeepSeek OpenAI 兼容适配器
  index.ts                导出

server/migrations/
  202612081200_D_content_and_plans.sql
  202612081201_D_accountability.sql
  202612190003_D_integration.sql
  202612210001_D_m2.sql

server/test/
  d-*.test.ts             D 单元测试
  d-integration.test.ts   C/D HTTP+SQLite 联调主流程
```

## 3. 已完成的 C 接入

1. **迁移**：文件名角色标记改为大写 `_D_`；C 的 `runMigrations` 顺序执行 D 三个迁移。已执行迁移不能改名覆盖，联调使用新库。
2. **连接与事务**：`SqlitePlanStore`、`SqliteAccountabilityStore` 使用 C 传入的同一个 `DatabaseSync`；`withTransaction` 在已有事务中直接复用，不嵌套开事务。
3. **认证与上下文**：`server/src/app.ts` 在 404 前用 `requireAuth(auth)` 挂载 D 路由；D 通过 `getAuthContext(res)` 取会话用户；`loadContext` 用 C 的 `readSettingsContext` + `readEvidenceRevision` + `d_autonomy` 组装 `CommitContext`。
4. **内容种子**：`createDIntegration` 启动时调用 `seedContentDatabase`（INSERT OR IGNORE）并 `loadContentLibraryFromDb`；`SettingsDependencies.isApprovedGoalCode` 查询 D 审核库。
5. **提交校验**：`PlanService` 增加 `validateNewDraft`、`validateCommitContext`、`isDraftCurrent`；`commitPlan` 在单个事务内先复查 C 设置/证据，再重校验草案与内容，再写计划并调用 `invalidateEvidence`。
6. **计划/实例/推迟**：`createPlanDependencies` 实现 C03 四个同步方法；实例按不可变版本展开，推迟写入 `d_instance_override`，供 `/today`、记录同步、周统计、反馈后续执行查询共用。
7. **事件**：`index.ts` 启动 `createRecordEventDispatcher(db, d.recordConsumer)` 与 `startRecordEventWorker`；消费者同步调用问责服务并写同一连接；退出时停止 worker、清理定时器后再关库。
8. **清理**：`CleanupDependencies` 实现 `read`、`pause`、`cancel`、`purge`；`index.ts` 为 `createCleanup` 提供 `hasExternalServices`。编译 smoke 已覆盖备份恢复保护与账户删除。
9. **证据失效**：计划提交/暂停/变更/撤销在 D 事务内调用 C 的 `invalidateEvidence`（`cause: plan_changed`，代次从 `users` 当前行读取）；清理场景随外层回滚/清除。

## 4. 验证

必须使用 Node 24.16.0（仓库 `.nvmrc`）；Node 22.14 的 `node:sqlite` 不支持 `db.location()` 等当前 C 代码行为。

```bash
npm run typecheck
npm test
npm run build:server
```

本轮结果：

- `npm run typecheck`：mobile/server/contracts 全部通过。
- 测试：94 项全部通过（C 原有测试 + D 单测 + `d-integration.test.ts` 真实 HTTP/SQLite 主流程）。
- 编译 smoke：settings、records、reliability、cleanup 四项通过。
- 集成测试覆盖：注册 → 内容主题 → 保存目标/偏好 → 初始草案 → 确认计划 → 设置 409 → 今日实例 → 完成/跳过同步 → outbox 问责事件 → 推迟 → 周统计 → 反馈空投影 → 目标清除 → 重新设置目标。

## 5. 仍需联调/补齐

| 事项 | 原因 | 需要谁 |
|---|---|---|
| 真实模型适配器与 D07 | 无服务商/密钥 | 全组确定后 D 实现并实测 |
| M2 路由 `/agent/barriers`、`/events*`、`/changes*`、`/autonomy` | 契约字段未锁定，`docs/api-contract.md` 要求先补契约 | D 出草案，B/C 审查 |
| 已确认障碍摘要持久化 | 需要新增表与 B 的确认/纠正流程 | D/B |
| 反馈原始上报与展示 | C 读投影已接，D 写入表已建，但展示/响应/接受-撤销写入路由待 M2 | D/A/B |
| 7 天无记录周期触发 | 当前仅在记录事件/显式 check 时评估；目标创建无 D 回调 | C/D |
| 跨进程任务取消 | `cancelUser` 仅当前进程；未持久化模型任务表 | D |
| 真机验收/通知重排 | A 的移动端与通知 | A |

## 6. 需要团队确认的实现决策

1. **实例逻辑持久化 + 推迟覆盖表**：不建逐实例物理行；`d_plan` 保存不可变版本，`d_instance_override` 只保存被推迟的实例新时刻。旧版本历史按版本时间段重建，新版本替换未来未开始实例。若 B/C 需要逐实例编辑/列表物化，再补 `d_plan_instance`。
2. **撤销窗口范围**：人工变更与自动维护都开 24h 窗口；若只允许自动维护撤销，人工变更改为只审计。
3. **反馈空投影**：`/stats/feedback` 读取 D 反馈表；没有写入时返回真实 0/null，不是假数据；正式展示与响应写入在 M2 接入。
4. **7 天无记录基线**：规则从 `registerGoal`/首次记录起算；当前集成尚无目标创建回调和周期任务，需要在 M2 前补。
5. **移动端 tsconfig**：为共享 contracts 的 `.ts` 导出增加 `allowImportingTsExtensions`，需 A 确认 Expo 构建无影响。


## 8. 2026-12-26 联调修复

- 合并 B 最新整合分支后启用完整 M2 路由；新增调整预览接口 `POST /agent/adjustments/preview`，方案视图附带 `templates`。
- 事件 API 对齐 B 约定：重复 defer 幂等；keep 必填原因；同决定重试幂等；feedback 可只上报 displayed，response 可选并按状态校验。
- 正式接受/修改方案时写入 C 反馈投影的 accepted 响应和 followUps，后续执行指标不再恒为 0。
- B 复盘页和 Today 页在真实展示事件时上报 displayed；无密钥/规则回退的 barrier_hypothesis 可纠正。
- DeepSeek prompt 减少工具轮次；见 `evaluation/d-agent-cases.md` 复测记录。
