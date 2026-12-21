# records

负责人：C。C03/C04 的 C 侧实现与本地验证完成，待 D02/D06 正式接线及 A/B 联调。

路由在 http.ts：GET /today、POST /records/sync、GET /operations/:operationId（同路由器注册 /stats/week）。service.ts 提供 createRecordService；repository.ts 只操作 C 的当前记录。按账户/代次/操作 ID 去重，原成功结果独立保存；冲突和终态错误返回当前实例，旧代次结果不可查询。

dependencies.ts 的 PlanDependencies 由 D 实现，传入同一同步事务连接，C 不自行生成实例或访问 D 表。推迟由 C 做本地时间/可用时段校验，D 进一步验证重叠/生命周期并更新实例；与 C 记录/证据/原结果同事务。未接入返回 503 PLAN_DEPENDENCY_UNAVAILABLE。

C04 在 outbox.ts 提供同事务事件、持久消费收据、按账户/代次顺序重试、旧代次取消及可停止 worker。记录 HTTP 不等待模型/消费者；未接 D 时 pending 不确认，默认不启动空 worker。service.ts 补离线原操作/时段校验及 POSTPONE_EXPIRED；PostponeInput 增加原时刻/原安排，D 须在事务内复核。A 的持久队列与通知仍待联调。

字段与错误见 [契约](../../../../docs/api-contract.md)，实际导出/接线见 [C01—C04 交接](../../../../docs/handoffs/C01-C03.md)，测试证据见 [C03](../../../../evaluation/C03.md)、[C04](../../../../evaluation/C04.md)。
