# stats

负责人：C。C03/C04 的 C 侧周统计、证据戳/幂等失效、反馈汇总已实现并本地验证，待 D02/D06 正式接线。

service.ts 导出 createStatsService，提供 GET /stats/week 的确定性统计：用户时区周一半开范围、非作废当前代次实例、dueAt <= serverTime 才进分母，零分母 completionRate=null，样本和原因基于实例当前记录。receivedAt 为服务端时间，客户端 recordedAt 不决定周边界或服务端期限。

evidence.ts 保留 readEvidenceRevision/bumpEvidenceRevision；新增 captureEvidenceStamp/assertEvidenceCurrent 比较目标/偏好/证据修订与代次，立即拒绝旧摘要/草案；invalidateEvidence 在 D 同步事务中按 changeId 幂等递增，失败一起回滚。同一业务变更不要同时 bump 和 invalidate 双加。

feedback.ts/feedback-http.ts 提供 GET /stats/feedback，通过 D 的 FeedbackDependencies 读取实际展示/反馈投影，同事务结合 C 记录和 D 正式实例计算后续执行。窗口是实际展示队列，响应观察到当前 asOf；各分母/去重/接受-撤销关联见契约。缺 D 源 503，不返回假零；原始反馈仍由 D 维护。

接口字段见 [契约](../../../../docs/api-contract.md)，接线见 [C01—C04 交接](../../../../docs/handoffs/C01-C03.md)，跨周/DST/故障与指标验证见 [C03](../../../../evaluation/C03.md)、[C04](../../../../evaluation/C04.md)。
