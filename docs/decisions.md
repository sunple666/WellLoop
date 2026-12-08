# 实施决策记录

|日期|决定|依据/备选|影响|验证|
|---|---|---|---|---|
|2026-12-07|npm workspaces、Node 24、官方 Expo TypeScript 模板|共用 TypeScript 工程|一个根 lockfile；新成员 npm ci|类型/测试/构建及移动 bundle|
|2026-12-08|锁定 M1 接口、可撤销 Bearer 会话、版本/幂等/代次规则、共享文件维护人和迁移命名|开工前消除调用方与实现方分歧；详见 api-contract/start-here|会话 7 天、草案 30 分钟、查询未来 7 个本地日、提醒上限 0–10 均为实施参数，不是提交稿原文；M2/M3 开始前补契约|本次为契约审查，业务行为尚未实现或验收|
|2026-12-08|统一 React/React DOM 到 SDK 58 的 19.3.0，根 overrides 固定、移动端显式声明对等依赖并重建 lockfile|Expo Doctor 发现两个 React 版本；仅 npm install/dedupe 未解决原有解析结果|重新解析兼容范围内的间接依赖；后续 SDK 升级同步更新两项约束，不用 Metro alias 掩盖重复包|检查记录见 dependency-notes|

新增业务决策时补充，不能把待验证目标写为已通过。
