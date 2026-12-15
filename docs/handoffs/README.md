# WellLoop

面向青年健康习惯的移动端助手：计划、记录、复盘、受控调整与撤销。

当前阶段：C01 本地实现，C02—C04 的 C 侧实现与自动验证完成。已有 SQLite/认证、设置、今日/同步/周统计，C04 新增可靠 outbox/重试、证据戳/幂等失效、离线过期保护和反馈汇总。D 正式主题/计划/实例/消费者/反馈源尚未接入，缺依赖明确返回 503，默认不启动空消费者；详见 [C01—C04 交接](docs/handoffs/C01-C03.md) 和 [C04 验证](evaluation/C04.md)。手机仍为四导航占位页；真实队列/通知、Agent、清除和部署待开发。无预置账户或健康建议种子数据，C01—C04 均待真实服务/手机联调及审查合入。

**组员开工先读 [团队开工与交接](docs/start-here.md)**，再按 [任务清单](docs/tasks.md) 认领编号任务。该入口包含第一天安排、公共文件负责人、接口依赖和联调顺序。

## 快速开始

使用 Node.js 24（版本见 `.nvmrc`）、npm 和 Git。在仓库根目录执行：

```sh
npm ci
```

复制 `server/.env.example` 为 `server/.env`，`mobile/.env.example` 为 `mobile/.env`。手机使用电脑可访问的局域网 IP，不能将手机的 localhost 当成电脑。Expo 公共环境变量只放服务地址，禁止放模型密钥。

两个终端分别运行：

```sh
npm run dev:server
npm run dev:mobile
```

后端 `GET http://localhost:3000/health`；手机“检查后端连接”用于真实联调。Expo SDK 来自官方模板；真机需使用匹配 SDK 的 Expo Go 或开发构建。Android 为主要验收平台；iOS 本机构建需要 macOS。LAN HTTP 仅供开发，部署使用 HTTPS。

## 分工

|角色|范围|主要目录|
|---|---|---|
|A|App 基础、今日、记录、离线、通知、构建|mobile|
|B|目标、计划/复盘/问责界面、健康信息、自主权和删除入口|mobile|
|C|认证、记录/同步/统计、清理、后端基础和部署|server|
|D|内容库、Agent、计划提交/版本/撤销、事件/授权|server|

成员姓名和 GitHub 账号尚未绑定，不预设 CODEOWNERS。

## 文档

- [团队开工与交接](docs/start-here.md)
- [详细开发分工](docs/development-plan.md)
- [架构与设计基线](docs/architecture.md)
- [接口契约与实现状态](docs/api-contract.md)
- [协作规范](CONTRIBUTING.md)
- [首轮任务清单](docs/tasks.md)
- [验证与评估](evaluation/README.md)
- [开工前检查与剩余事项](docs/readiness-review.md)

## 检查

```sh
npm run typecheck
npm run lint
npm test
npm run build:server
```

CI 检查共享类型、手机端/后端类型、健康检查/错误返回测试及后端构建；不代表 Android 真机和业务已验收。
