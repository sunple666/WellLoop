# goals

负责人：C。C02 的 GET/PUT /goal 已在共享 [settings 服务](../settings/service.ts) 实现，认证路由见 [http.ts](../settings/http.ts)，请求/响应见 [共享类型](../../../../packages/contracts/src/settings.ts)。

每账户至多一个目标，首次 revision=1，编辑保留 ID，按 baseRevision 防止覆盖。目标代码由 D 的 isApprovedGoalCode 校验；当前正式计划由 hasCurrentPlan 门禁阻止 M1 直接编辑。两者使用同一事务连接；未接入依赖返回 503。C 不实现 D 的内容库/计划服务。

职责见 [开发分工](../../../../docs/development-plan.md)，字段与错误优先级见 [契约](../../../../docs/api-contract.md)，验证与正式联调缺口见 [C02](../../../../evaluation/C02.md)。
