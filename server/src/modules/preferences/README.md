# preferences

负责人：C。C02 的 GET/PUT /preferences 已在共享 [settings 服务](../settings/service.ts) 实现，字段校验见 [validation.ts](../settings/validation.ts)，请求/响应见 [共享类型](../../../../packages/contracts/src/settings.ts)。

保存时区、非空且同日不重叠的可用时段、0–10 提醒预算及可跨午夜/可关闭的免打扰。拒绝自主权及未知字段。偏好有独立 revision，GET 空状态为 null；冲突返回当前偏好，事务内检查 D 的正式计划门禁，缺依赖返回 503。

D 使用 readSettingsContext(connection,userId) 读取一致快照与最新 dataGeneration，不直接访问 C 表；普通设置编辑不改变代次。职责见 [开发分工](../../../../docs/development-plan.md)，字段见 [契约](../../../../docs/api-contract.md)，证据及联调缺口见 [C02](../../../../evaluation/C02.md)。
