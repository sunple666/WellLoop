# C05 个人数据、清除与账户删除

[http.ts](http.ts) 接收请求，[service.ts](service.ts) 负责身份复核、清理、重试和状态查询。[guard.ts](guard.ts) 在监听前检查备份恢复进度。详见 [API 契约第 8 节](../../../../docs/api-contract.md#8-c05-数据生命周期)。

## 本分支的职责

独立运行仅处理 C 库中的账户、会话、设置、行为记录、操作结果、事件及证据。没有外部服务时个人数据中的 plan 和 autonomy 为 null。已接入其他服务或存在其他模块迁移记录时，必须通过 CleanupDependencies 提供以下同步方法。未提供完整接口时，数据查询及复核返回 503，未完成的清理保留重试状态。

|方法|时机和约束|
|---|---|
|read|在当前事务读取本人当前代次的计划和授权投影|
|pause|在受理事务、递增代次前暂停依赖原设置的计划。仅清空记录时跳过|
|cancel|受理后中止进行中的任务，失败重试时可能重复调用|
|purge|在清理事务内按范围和新代次清除关联内容。失败抛错，回滚当次清理。恢复重放也会调用|

各方法不得自行提交、开启嵌套事务或等待网络。异步任务落库前应使用同一事务校验当前代次及证据。联合运行时需另外验证实际计划处理、任务取消和审计清理。

## 手机端接入顺序

1. B 用 GET /data 显示账户资料，按 nextOffset 继续查看记录。确认前明确展示所选范围的后果。清除目标或偏好会移除依赖该设置的计划，保留另一项设置和独立历史记录。清除记录保留计划模板。清除全部业务数据保留登录账户。删除账户受理后立即退出。
2. 按 [OWASP 身份复核建议](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#require-re-authentication-for-sensitive-features)，POST /auth/reauth 用当前密码再次验证。A 在提交前安全保存 requestId 和 cleanupToken。复核最多有效 5 分钟且受当前会话到期时间限制。取消时丢弃凭据，不发执行请求。
3. 用户明确确认后，用原 Bearer 会话提交 POST /data/clear 或 DELETE /account。请求体示例如下，替换占位值并沿用复核时的范围和代次。

~~~json
{"requestId":"<复核返回的编号>","cleanupToken":"<复核返回的凭据>","scope":"goal","dataGeneration":0,"confirm":true}
~~~

4. 200 且状态为 completed 时显示完成。202 或网络中断时，使用 `Authorization: Cleanup <cleanupToken>` 查询 GET /data/clear/{requestId}，删除账户后仍可查。重发须沿用原请求。404 可能表示尚未受理、凭据有误或结果过期，不能据此显示成功。禁止把密码或凭据写入 URL、日志或分析事件。
5. A 停止旧队列同步，清理旧缓存和通知，清除后按服务端最新 dataGeneration 重新加载，禁止把旧操作改成新代次重发。账户删除时另清登录信息。完成状态最多保留 7 天，查完后移除本地清理凭据。

## 服务运行

受理事务递增代次，写入任务和独立保护记录。清理失败时回滚本次清理，维持账户访问限制。后台每秒检查一次，重试间隔从 1 秒递增至最多 5 分钟。活动库处理目标为 15 分钟，逾期仍重试。参数待 A/B 确认。

在仓库根目录运行 npm run test:c05。备份保护的验证边界见 [C05 实测](../../../../evaluation/C05.md)，部署前按 [C06 清单](../../../../docs/C06.md) 单独保存最新保护库。
