# 移动端

A 维护基础、今日、同步与通知；B 维护复盘/健康信息/我的及计划交互。路由在 src/app，公共组件在 src/components，网络方法在 src/lib。请从根目录 npm ci，再 npm run dev:mobile。

按 [Expo Router 安装文档](https://docs.expo.dev/router/installation/) 使用匹配 SDK 的依赖；新增原生能力使用 expo install。当前未接入 SQLite、通知或认证。

B 的计划/复盘/健康/数据管理界面实现与演示模式见 `src/features/b/README.md`。后端业务接口未实现时，可在 `mobile/.env` 设置 `EXPO_PUBLIC_DEMO=1` 查看占位数据（页面会持续显示“演示数据 · 非真实提交”），该数据不用于验收。

B 的纯规则单测：`npm run test -w @wellloop/mobile`（从仓库根目录执行）。
