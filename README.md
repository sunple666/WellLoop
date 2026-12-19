# WellLoop

面向青年健康习惯的移动端助手：计划、记录、复盘、受控调整与撤销。

当前 `integration/cd` 分支在 C01—C05 基础上接入 D 的内容库、正式计划/实例、初始 Agent（规则降级）、问责事件、反馈读取与清理钩子；M1 主流程已用真实 SQLite 跑通。真实模型、M2 路由、手机端和通知重排尚待联调。见 [C01—C04 交接](docs/handoffs/C01-C03.md)、[D 角色交接](docs/d-handoff.md)、[C05 验证](evaluation/C05.md) 和 [C06 部署准备](docs/C06.md)。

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
- [D 模块实现与交接](docs/d-implementation.md)
- [D 角色交接清单](docs/d-handoff.md)
- [协作规范](CONTRIBUTING.md)
- [首轮任务清单](docs/tasks.md)
- [验证与评估](evaluation/README.md)
- [D Agent 评估用例](evaluation/d-agent-cases.md)
- [开工前检查与剩余事项](docs/readiness-review.md)

## 检查

```sh
npm run typecheck
npm run lint
npm test
npm run build:server
npm run test:c05
```

CI 检查共享类型、手机端/后端类型、健康检查/错误返回测试及后端构建；不代表 Android 真机和业务已验收。
