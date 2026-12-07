# API 契约

## 已实现

`GET /health` 无需认证：200 `{"ok":true,"data":{"service":"wellloop-server","status":"ok"}}`。
未知路径：404 `NOT_FOUND`；非法 JSON：400 `INVALID_JSON`。其他业务路径均未注册。

## 待实现

详细接口候选见 [分工第9节](development-plan.md)。C：auth、goal、preferences、today、records/sync、stats/week、data/clear、account。D：四类 agent、drafts、plans、events/feedback、autonomy、changes/undo、content。

实现前填充：方法/路径、负责人/调用方、认证、请求字段、返回字段、成功/失败样例、状态码、幂等与版本规则、实际状态。禁止通过未认证占位路由返回用户数据；没有实现的路径继续返回 404。

公共返回和状态类型位于 packages/contracts/src/index.ts；个人身份从服务端会话获得，不能信任客户端 userId。operationId 用于同步去重，requestId 用于计划提交去重；二者不可混淆。
