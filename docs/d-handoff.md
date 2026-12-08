# WellLoop D 角色交接文档

负责人：徐雨翔（GitHub `x-yy-x`）  
日期：2026-12-08  
分支：`feat/d-module`  
详细说明：[d-implementation.md](d-implementation.md)  
评估用例：[../evaluation/d-agent-cases.md](../evaluation/d-agent-cases.md)

## 1. 一句话状态

D 负责的内容库、计划/草案/实例、四类 Agent 工作流、风险变更/撤销、问责事件已经用内存存储实现并通过测试；**尚未接入 C 的 SQLite/认证/正式路由，也没有跑真实模型评估**。当前分支不能单独作为完整后端运行。

## 2. 这次做了什么

### 2.1 内容库（D01）

- 3 个主题：`reduce_sedentary`、`regular_breaks`、`bedtime_prep`。
- 12 个审核行动版本，字段包含行动 ID、版本、目标、名称、时长、适用条件、来源、审核状态、生效时间、等价组。
- 3 条一般健康内容，与可执行行动分开维护。
- 固定 ID/版本幂等种子；只返回 `approved` 且已生效的行动/内容；支持停用与回滚。
- 无审核候选时明确失败，不允许模型生成新行动绕过门禁。

### 2.2 计划、草案、实例（D02）

- 草案生成后 30 分钟有效；`GET /drafts/:id` 会把过期草案标为 `expired`。
- `PlanCommitService` 提交时校验：身份由 C 注入、草案状态、目标/偏好/证据修订号、`dataGeneration`、基础计划版本、内容审核、时长、可用时段、模板重叠、目标一致性。
- `requestId` 幂等：同 ID 同载荷返回原成功结果；同 ID 不同载荷返回 `IDEMPOTENCY_CONFLICT`。
- 计划版本不可变；暂停/恢复生成新版本。
- 7 个本地日滚动展开实例；实例 ID 由计划版本、日期、行动稳定确定；重复查询不新增；当天已过去的时点不补生成。
- 提供 C03 使用的 `getInstances` 和 `validatePostpone`（同本地日、未来、可用时段内、不重叠）。

### 2.3 Agent 工作流（D03/D04）

- 初始计划、障碍分析、周复盘、计划调整四类任务。
- 五个模型工具：`getPreferences`、`searchApprovedActions`、`getStats`、`validateDraft`、`saveDraft`；没有 SQL、confirm、undo、delete、活动计划写权限。
- 模型载荷只含目标代码、时间偏好摘要、聚合统计、结构化原因、候选行动 ID、当前模板摘要；不含用户 ID、邮箱、凭据、原始记录、自由文本。
- 模型返回的行动必须命中审核库；标题、时长、来源、审核日期由服务端回填，不信任模型。
- 10 秒总期限、最多一次重试、超时/结构错误/未审核行动时降级到规则模板；输出标注 `agent` 或 `rule_template`。
- 障碍分析：少于 3 条有效记录不输出可纠正假设；最多 2 个假设、2 个问题。
- 周复盘：0 条无数据；1–2 条只观察；≥3 条可解释，只引用 C 的聚合统计。
- 调整：至少两个候选；每个候选重新校验并服务端重算风险，不采信模型给的风险标签。

### 2.4 授权、变更、撤销（D05）

- 风险分级：
  - 时间平移、提醒冲突修正、审核等价组内同目标同时长替换 → 低风险，是否自动由自主权开关决定。
  - 每周实例数、每天负担、行动结构、可用时段实质变化 → 必须人工确认。
  - 未知风险 → 转人工。
- 单一 24 小时撤销窗口；窗口未关闭时拒绝再次变更。
- 撤销创建恢复前一有效计划的新版本，保留执行记录；停用内容不可恢复为可执行。
- 变更保存前后值、风险、授权、服务端期限和审计。
- 变更请求支持 `requestId` 幂等。

### 2.5 问责事件（D06）

- 连续 3 次跳过、连续 2 次正式拒绝、活动目标 7 天无记录。
- 完成/推迟重置跳过序列；接受/修改并确认重置拒绝序列；暂停不累计无记录时间。
- 同一目标的多阈值合并为一个事件；同一事件只主动提示一次。
- 支持稍后、关闭、解决、展示反馈；稍后不改计划、不阻塞记录。
- 通过 `operationId` 去重，重复同步不重复计数。

### 2.6 持久化与审计

- 新增两个 D 迁移：
  - `server/migrations/202612081200_d_content_and_plans.sql`
  - `server/migrations/202612081201_d_accountability.sql`
- 新增 D→C 证据失效钩子：提交/暂停/变更/撤销时在事务内通知 C 递增 `evidenceRevision`。
- 计划决定、变更、撤销、审计记录有独立表/内存实现。

## 3. 验证结果

```bash
npm run typecheck    # mobile/server/contracts 全部通过
npm test             # 全仓 30 个测试通过（D 新增 29 个）
npm run build:server # 通过
```

覆盖：内容门禁与幂等、草案过期/旧版本/旧代次、提交幂等、实例稳定 ID、推迟边界、模型输出注入/超时/重试/降级、五工具权限、障碍低样本、复盘分层、至少两个调整候选、问责阈值/合并/重置/暂停、24h 撤销/停用内容/变更幂等、证据失效钩子、M1 路由契约。

## 4. 怎么接进主分支

按顺序：

1. C 执行两个 D 迁移，启动时幂等加载 `createSeededContent()`。
2. C 用 SQLite 实现 `PlanStore`、`AccountabilityStore`；`withTransaction` 使用同一连接，不嵌套写事务。
3. C 提供 `resolveUserId(req)` 和 `loadContext(userId)`，在 `app.ts` 的 404 兜底前挂 `createDRouter(deps)`。
4. C 接入 `onEvidenceInvalidated`、`onRecord`、`onDecision`、`onPause`、`registerGoal`。
5. C03 用 `plans.getInstances` 合并记录，用 `plans.validatePostpone` 校验推迟。
6. D 补真实模型适配器并跑 D07 评估。
7. B 在 M2 契约锁定后接 `/agent/barriers`、`/events*`、`/changes*`、`/autonomy`。

具体接口签名和调用时机见 [d-implementation.md](d-implementation.md) 第 3 节。

## 5. 需要团队确认的事

| # | 事项 | 当前实现 | 需要谁确认 | 建议 |
|---|---|---|---|---|
| 1 | 实例是否要物理持久化 | 只持久化不可变计划版本，实例按版本+模板+日期确定性重建；不建 `d_plan_instance` 行 | C | 先按逻辑持久化联调；若 C03 需要单独更新推迟后的 `dueAt`，再补表 |
| 2 | 人工变更是否也开放 24h 撤销 | 人工变更和自动维护都开窗口 | B/C | 若产品只允许自动维护撤销，人工变更改为只审计 |
| 3 | 7 天无记录从何时起算 | 从 `registerGoal` 起算 | C | C 必须在目标创建时调用 `registerGoal`，否则不会触发 |
| 4 | 模型服务商、型号、密钥、费用 | 未接真实模型，全部走规则降级 | 全组 | 先定服务商和密钥保管人，再写适配器；密钥只进环境变量 |
| 5 | M2 路由字段 | 服务已实现，路由未注册 | B/C/D | 先补 `docs/api-contract.md` 的 M2 字段和状态机，再注册路由 |
| 6 | 移动端 tsconfig | 为共享 contracts 的 `.ts` 导出加了 `allowImportingTsExtensions` | A | 确认不影响 Expo 构建；只影响类型检查 |
| 7 | 已确认障碍摘要 | 规则/模型都能产出假设，但确认后的摘要未持久化 | B/D | 补摘要表和纠正接口，旧解释失效时让相关草案过期 |

## 6. 未完成/未验证

- SQLite 版 `PlanStore`/`AccountabilityStore`。
- 真实模型调用、D03 真机时延、D07 的 P95/费用/重试/越界评估。
- M2 路由与契约。
- 已确认障碍摘要持久化。
- M3 数据清除、晚返回任务取消、D 表清理钩子。
- 真机通知重排、A/B 的展示反馈。
- 当前分支未挂载 `app.ts`，直接启动只会有 `/health`。

## 7. 接手检查清单

- [ ] 拉取 `feat/d-module`，跑 `npm run typecheck && npm test && npm run build:server`。
- [ ] 阅读 `docs/d-implementation.md` 第 3 节，确认 C 的接入点。
- [ ] 确认第 5 节 7 个决策，尤其是实例持久化和模型密钥。
- [ ] 在 C 的 SQLite 分支上替换内存存储，跑同一套 D 测试。
- [ ] 真实模型跑通后，把 `evaluation/d-agent-cases.md` 的“未执行”改成实际结果并附证据。
