# D 模块实现与交接

负责人：徐雨翔（GitHub `x-yy-x`）  
日期：2026-12-08  
范围：审核内容、计划/草案/实例、Agent 工作流、自主权与撤销、规则问责事件。  
基线：`docs/api-contract.md`、`docs/development-plan.md` 第 6–7 节、`docs/tasks.md` D01–D07。

> 状态说明：以下“已完成”指代码、单元/接口测试和类型检查已通过；不代表已接入 C 的 SQLite、认证和正式路由，也不代表真实模型评估已完成。

## 1. 完成情况

| 任务 | 状态 | 已落地内容 | 仍需联调/补齐 |
|---|---|---|---|
| D01 内容库 | 代码完成，DB 待接 | 3 个主题、12 个审核行动版本、3 条健康内容；固定版本种子幂等加载；approved + effective 门禁；停用/回滚；主题/健康内容查询 | C 的 SQLite `ContentStore`、启动时种子加载；图形审核后台后移 |
| D02 计划与实例 | 代码完成，DB 待接 | 草案 30 分钟有效；`PlanCommitService`；`requestId` 幂等与结果查询；旧草案/旧代次/旧版本拒绝；计划版本不可变；7 个本地日确定性展开；暂停/恢复；推迟时段校验 | `PlanStore` 的 SQLite 实现；与 C03 记录合并 |
| D03 初始 Agent | 规则路径完成，模型待接 | 五工具边界（`getPreferences/searchApprovedActions/getStats/validateDraft/saveDraft`）；输出只允许审核行动；10 秒总期限、最多一次重试、规则降级；来源标注 `agent/rule_template` | 真实模型适配器、密钥、D03 真机时延/费用实测 |
| D04 障碍/复盘/调整 | 规则路径完成，模型待接 | 0/1–2/≥3 条样本分层；障碍假设最多 2 个、问题最多 2 个；周复盘只引用 C 的聚合；至少两个调整候选并服务端重算风险 | 已确认障碍摘要的持久化表/接口；真实模型质量评估 |
| D05 决定/授权/撤销 | 核心完成，M2 路由待契约 | 暂停/恢复；风险分级（时间平移/等价替换/实质变化）；未知风险转人工；单一 24h 撤销窗口；恢复旧版本；决定与审计 | `POST /plans/decisions`、`/plans/pause`、`/plans/resume`、`GET/PUT /autonomy` 的 M2 契约与路由 |
| D06 问责事件 | 服务完成，C 接入待做 | 3 次连续跳过、2 次正式拒绝、7 天无记录；完成/推迟/接受/修改重置；暂停不累计；多阈值合并；同事件仅主动提示一次；稍后/关闭/解决/反馈；操作 ID 去重 | C 在记录/决定事务中调用；M2 `/events*` 路由；A/B 实际展示反馈 |
| D07 评估 | 未执行 | 评估用例骨架 | 四类任务正常/边界/越界、P95、费用、重试、降级实测；不能把规则测试当作模型评估 |

## 2. 代码地图

```
packages/contracts/src/
  common.ts content.ts plans.ts agent.ts events.ts errors.ts index.ts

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
    service.ts            四类任务、10 秒期限、一次重试、来源标注
  changes.ts              风险变更、单一撤销窗口、撤销、审计
  events.ts               问责规则、合并、提示、反馈
  router.ts               M1 路由工厂（需 C 注入认证与上下文）
  module.ts               依赖装配 + 内存存储
  index.ts                导出
server/migrations/
  202612081200_d_content_and_plans.sql
  202612081201_d_accountability.sql
server/test/d-*.test.ts   D 模块测试
```

## 3. C 接入步骤

1. **迁移**：C01 的迁移执行器按文件名顺序执行 `server/migrations/202612081200_d_content_and_plans.sql` 与 `202612081201_d_accountability.sql`。已执行文件不再修改，后续用新迁移。表前缀 `d_`，C 不直接写这些表。
2. **实现两个存储接口**：`PlanStore`、`AccountabilityStore`。方法均为同步（`better-sqlite3`/`node:sqlite` 均可）；`withTransaction` 必须使用 C 传入的同一连接，不能嵌套开写事务。所有查询必须带 `user_id` 归属条件。
3. **种子**：启动时调用 `createSeededContent(clock)`，或把 `seed.ts` 的固定 ID/版本写入种子表；重复加载不得产生副本。不要用初始化脚本覆盖 D 表。
4. **认证与上下文**：`createDRouter` 需要 `resolveUserId(req)` 和 `loadContext(userId)`。后者返回 `CommitContext`（目标、偏好、`evidenceRevision`、`dataGeneration`、自主权）。身份只从 C 的 Bearer 会话取，不能读请求体里的 `userId`。
5. **挂载路由**：在 `app.ts` 的 404 兜底之前 `app.use(createDRouter(deps))`。当前 `app.ts` 故意未挂载，避免 D 在没有真实认证时暴露业务接口。
6. **证据失效钩子**：`createDModule({ onEvidenceInvalidated })`。回调在 D 的提交/暂停/变更/撤销事务内被调用，C 用它递增 `evidenceRevision`；C 不得在回调里再开写事务。
7. **记录与事件**：
   - C03 记录写入成功后调用 `accounts.onRecord({userId, goalId, operationId, status, at})`，`operationId` 用于去重。
   - 正式接受/修改/拒绝后调用 `onDecision({..., decision, confirmed, at})`。
   - 目标创建时调用 `registerGoal`；暂停计划时调用 `onPause`。
8. **今日/通知**：C 调 `plans.getInstances(userId, planId, date, days)` 取实例并合并记录；A 只调度正式实例。推迟写入前调 `plans.validatePostpone`。

## 4. 验证命令

```bash
npm run typecheck
npm test
npm run build:server
```

本地当前结果（Node 22.14，仓库要求 Node 24）：

- `npm run typecheck`：mobile/server/contracts 全部通过。
- `npm test`：30 个测试通过（D 新增 29 个，含内容门禁、草案/提交/幂等、实例稳定性、推迟校验、模型输出校验/超时/降级、五工具、障碍/复盘/调整、问责阈值与合并、变更/撤销、证据失效钩子、路由契约）。
- `npm run build:server`：通过。

测试使用内存存储和固定时钟，不依赖数据库、模型密钥或手机。

## 5. 不能单独完成的部分

| 事项 | 原因 | 需要谁/什么 |
|---|---|---|
| SQLite 版 `PlanStore`/`AccountabilityStore` | C 拥有连接、事务、迁移执行器 | C01/C02 提供连接与类型后，D 补实现并联调 |
| 真实模型调用 | 没有模型密钥/服务商选择 | 团队确定服务商、型号、费用与密钥保管；D 写适配器并跑 D03/D07 |
| M2 路由 `/agent/barriers`、`/events*`、`/changes*`、`/autonomy` | 契约字段未锁定，`docs/api-contract.md` 要求先补契约 | D 出契约草案，B/C 审查后再注册 |
| 已确认障碍摘要持久化 | 需要新增摘要表/纠正接口，涉及 B 的确认流程 | D 与 B 定字段，补迁移 |
| 数据清除/取消晚返回任务 | M3 跨模块事务 | C 牵头，D 提供 D 表清理与任务取消钩子 |
| 真机验收/通知重排 | A 的移动端与通知 | A 接入后联调 |
| D07 模型评估 | 无真实调用，不能虚构指标 | 密钥 + 评估集运行，记录环境、版本、P95、费用 |

## 6. 需要团队确认的实现决策

1. **实例的逻辑持久化**：当前不建 `d_plan_instance` 行，而是持久化不可变计划版本，按“计划版本 + 模板 + 本地日期”确定性重建实例；实例 ID 稳定，重复查询不新增。理由是减少写放大，并让旧版本实例在调整后仍可追溯。若 C 要求物理实例行（例如要单独更新推迟后的 `dueAt`），需要补表和迁移，再改 `getInstances`。
2. **撤销窗口范围**：当前人工变更和自动维护都开 24h 窗口。若产品只允许自动维护撤销，人工变更应改为只审计、不开放撤销；请 B/C 确认。
3. **7 天无记录基线**：从 `registerGoal` 时开始计时；C 必须在目标创建时调用，否则不会触发。
4. **`mobile/tsconfig.json`**：为共享 contracts 的 `.ts` 导出增加了 `allowImportingTsExtensions`，只影响类型检查，需 A 确认无构建影响。
5. **计划变更的风险口径**：时间平移、等价替换、实质变化由 D 服务端重算；模型返回的 `risk` 不采信。人工确认可以应用高风险变更，但不能绕过内容/时段/重叠/目标校验。

## 7. 交接清单

- [ ] C 实现 `PlanStore`、`AccountabilityStore` 并通过同一测试集（可将 `createDModule` 的存储替换为 SQLite 实现）。
- [ ] C 挂载 `createDRouter`，用真实会话解析 `userId`，用 C02 的上下文实现 `loadContext`。
- [ ] C 接入 `onEvidenceInvalidated`、`onRecord`、`onDecision`、`onPause`、`registerGoal`。
- [ ] C 执行两个 D 迁移，启动时幂等加载内容种子。
- [ ] D 提供模型适配器与密钥配置（密钥只进环境变量，不进仓库）。
- [ ] D 与 B 锁定 M2 契约后注册障碍/复盘/事件/变更路由。
- [ ] D 补已确认障碍摘要表与纠正失效逻辑。
- [ ] D 跑 D07 评估并记录真实 P95/费用/降级结果。
- [ ] A 验证今日实例、通知重排、撤销后刷新。
