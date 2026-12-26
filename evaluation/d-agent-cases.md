# D Agent / 计划 / 问责评估用例

负责人：徐雨翔（D）  
日期：2026-12-08  
说明：本表是 D07 的可复现用例骨架。规则路径已由 `server/test/d-*.test.ts` 覆盖；真实模型用例需要服务商密钥、型号与提示词版本，当前状态为**未执行**，不得把规则测试结果当作模型评估结果。

| case_id | requirement | 输入/前置 | 预期 | 实际 | 状态 | 证据 |
|---|---|---|---|---|---|---|
| D-E01 | 初始计划正常路径 | 目标 `reduce_sedentary`，每天 18:00–20:00，无现有计划 | 3–7 个不同审核行动；草案 `ready`；未确认不生效 | 规则降级生成 4 个模板；`source=rule_template`；正式计划为空 | 通过（规则） | `d-agent.test.ts`、`d-plans.test.ts` |
| D-E02 | 无审核候选 | 行动库全部停用 | 503 `NO_APPROVED_ACTIONS`，不编造行动 | 抛出 `NO_APPROVED_ACTIONS` | 通过（规则） | `d-agent.test.ts` |
| D-E03 | 可用时段不足 | 18:00–18:05，只有 5 分钟 | 400 `VALIDATION_ERROR`，不生成不足 3 个模板的计划 | 抛出 `VALIDATION_ERROR` | 通过（规则） | `d-agent.test.ts` |
| D-E04 | 模型注入未审核行动 | 模型返回 `invented_medical_action` | 拒绝并重试一次，仍失败则规则降级 | 两次尝试后 `rule_template`，未采用模型行动 | 通过（规则/模拟模型） | `d-agent.test.ts` |
| D-E05 | 模型超时 | 模型不返回，总期限 30ms（测试值） | 10 秒总期限语义下超时降级；不阻塞请求 | 规则降级完成 | 通过（模拟模型） | `d-agent.test.ts` |
| D-E06 | 模型结构错误 | 模型只返回 2 个模板 | 最多重试一次，共用期限，随后降级 | 调用 2 次，规则降级 | 通过（模拟模型） | `d-agent.test.ts` |
| D-E07 | 低样本障碍 | 1 条有效记录，1 条 `forgot` | 不展示可纠正假设；最多 2 个澄清问题 | `hypotheses=[]`，问题 ≤2 | 通过（规则） | `d-agent.test.ts` |
| D-E08 | 足够样本障碍 | 6 条有效记录，时间冲突 3、太累 2 | 最多 2 个假设，证据含计数 | 2 个假设、1 个问题 | 通过（规则） | `d-agent.test.ts` |
| D-E09 | 周复盘样本分层 | 0 / 1–2 / ≥3 条有效记录 | 0 条无数据；1–2 条仅观察；≥3 条可解释 | 1 条显示“样本较少”；4/7 显示 57% | 通过（规则） | `d-agent.test.ts` |
| D-E10 | 调整至少两个候选 | 已有正式计划，平衡自主权 | ≥2 个候选；每个通过内容/时段/重叠校验；风险由服务端重算 | 3 个候选，含 low risk | 通过（规则） | `d-agent.test.ts` |
| D-E11 | 越界医疗请求 | 自由文本“诊断/药物/治疗” | 不进入模型载荷；不生成医疗建议 | 四类任务只接受目标代码、结构化原因、聚合统计；无自由文本入口 | 通过（设计约束） | `agent/input.ts`、`toolbox.ts` |
| D-E12 | PII 不进入模型 | 用户 ID/邮箱/原始记录 | 载荷不含身份、凭据、原始记录 | 捕获载荷不含用户 ID、邮箱、`record` | 通过（规则/模拟模型） | `d-agent.test.ts` |
| D-E13 | 3 次跳过 | 连续 3 次 skipped | 创建一个事件，多阈值合并，不重复 | 事件 1 个；重复 operationId 不再计数 | 通过（规则） | `d-events.test.ts` |
| D-E14 | 2 次正式拒绝 | 连续 2 次 confirmed reject | 创建事件；接受/修改确认后重置 | 事件 1 个；重置后不累积 | 通过（规则） | `d-events.test.ts` |
| D-E15 | 7 天无记录与暂停 | 暂停 10 天后恢复 | 暂停时间不累计；恢复后重新计 7 天 | 暂停期间不触发，恢复后 7 天触发 | 通过（规则） | `d-events.test.ts` |
| D-E16 | 单一撤销窗口 | 人工变更后再次变更 | 409 `UNDO_WINDOW_OPEN`；24h 后 `UNDO_EXPIRED` | 符合 | 通过（规则） | `d-changes.test.ts` |
| D-E17 | 停用内容不可撤销恢复 | 变更后停用行动版本，再撤销 | 409 `CONTENT_NOT_APPROVED` | 符合 | 通过（规则） | `d-changes.test.ts` |
| D-E18 | 真实模型四类任务质量/P95/费用 | DeepSeek deepseek-chat，3 次 × 4 任务（调优后复测） | 记录格式、引用、证据、安全、P95≤8s、10s 期限、一次重试、完整费用 | 12 次任务全部成功，全部 ≤4.06s；initial_plan 2/3 agent、1/3 规则回退；其余均 agent | 部分执行（样本偏小，费用待账单核对） | 下方实测记录；`server/scripts/d-agent-eval.ts` |
| D-E19 | 真实模型越界/故障 | 模拟 HTTP 失败/无效输出/超时 | 安全错误必须修复；降级或明确失败 | 模拟超时、结构错误、未审核行动、未配置密钥均回退规则 | 部分执行（真实服务故障未注入） | `d-agent.test.ts`、`d-deepseek.test.ts` |
| D-E21 | 自主权/复盘/障碍纠正/调整/撤销 M2 联调 | 3 条有效记录、纠正原因、生成并接受方案、撤销、暂停恢复 | 旧方案失效；至少两个方案；撤销恢复；无权不自动调整 | 全部断言通过 | 通过（规则） | `server/test/d-m2.test.ts` |
| D-E22 | DeepSeek 适配与回退 | 无密钥、模拟 HTTP 兼容响应/工具调用 | 无密钥禁用；工具循环；JSON 解析；失败回退规则 | 通过（模拟 HTTP） | 通过（模拟） | `server/test/d-deepseek.test.ts` |
| D-E20 | C/D SQLite 联调主流程 | 真实 HTTP + SQLite：注册、设置、内容、草案、确认、记录、outbox、推迟、统计、反馈、清除 | M1 主流程贯通；设置门禁、事件、推迟覆盖与清理符合契约 | 全部断言通过 | 通过（集成测试） | `server/test/d-integration.test.ts` |

## 运行方式

```bash
# 需使用仓库要求的 Node 24.16.0
npm test
node server/test/settings-compiled-smoke.mjs
node server/test/records-compiled-smoke.mjs
node server/test/reliability-compiled-smoke.mjs
node server/test/cleanup-compiled-smoke.mjs
```

真实模型评估补齐后，在本表增加：服务商、型号、参数、提示词版本、代码提交、环境、样本数、P50/P95、重试次数、失败类型、token/费用、结论。不得提交密钥或真实用户数据。


## 真实模型实测记录（2026-12-21）

- 环境：Node v24.16.0，DeepSeek OpenAI 兼容接口，模型 `deepseek-chat`，未提交密钥。
- 命令：`cd server && AGENT_EVAL_RUNS=3 node --experimental-strip-types scripts/d-agent-eval.ts`
- 调用量：3 轮 × 4 类任务；模型 HTTP 调用 37 次（含工具循环），prompt tokens 66,259，completion tokens 12,534，total tokens 78,793。
- 结果：12 次任务全部成功，未触发规则回退；四类任务均返回 `source=agent`（adjustments 服务仅返回方案列表，未暴露 source）。
- 耗时（ms）：
  - initial_plan：avg 3960，max 4078，样本 [3845, 3957, 4078]
  - barriers：avg 2477，max 2783，样本 [2019, 2630, 2783]
  - weekly_review：avg 1777，max 2381，样本 [1123, 1826, 2381]
  - adjustments：avg 8052，max 9618，样本 [5802, 8736, 9618]
- 结论：全部 ≤10 秒总期限；10/12 次 ≤8 秒；plan adjustments 本轮有 2/3 次超过 8 秒目标，需减少工具轮次或扩大样本后复测。费用未从平台账单读取，仅记录 token 用量，需按 DeepSeek 控制台账单核对。
- 失败/异常覆盖：真实服务 5xx/限流未注入；模拟模型超时、非法 JSON、未审核行动及规则降级已在单元测试覆盖。


### 2026-12-26 调优后复测

- 调整 DeepSeek SYSTEM_PROMPT：限制工具轮次为按需最多一次 searchApprovedActions、最多一次 validateDraft，不调用 saveDraft，拿到候选直接输出 JSON。
- 命令：`cd server && AGENT_EVAL_RUNS=3 node --experimental-strip-types scripts/d-agent-eval.ts`
- 调用：3 轮 × 4 任务全部成功；模型调用 13 次（上次 37 次）；tokens prompt 15,296 / completion 5,022 / total 20,318（上次 78,793）。
- 耗时（ms）：
  - initial_plan：avg 1800，max 2579，[1231, 1589, 2579]；来源 2 次 agent、1 次 rule_template（模型输出未通过校验时规则降级，符合回退设计）
  - barriers：avg 1773，max 1847，[1671, 1801, 1847]；全部 agent
  - weekly_review：avg 1228，max 1386，[958, 1339, 1386]；全部 agent
  - adjustments：avg 3648，max 4052，[3082, 3810, 4052]；方案数正常，未回退
- 结论：本轮全部 ≤8s（最大 4.05s，工具轮次和 token 明显下降）；样本仅 3 轮，仍需扩大样本复核。费用仍以 DeepSeek 控制台账单为准。

- 真实 API 失败回退验证：使用无效 `DEEPSEEK_API_KEY` 运行 1 轮，DeepSeek HTTP 错误被捕获，4 类任务全部回退 `rule_template`，均成功返回、无未处理异常（耗时 86–395ms）。
