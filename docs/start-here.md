# 团队开工与交接

更新：2026-12-08。本文是仓库开工入口；职责详见 [开发分工](development-plan.md)，字段以 [API 契约](api-contract.md) 为准。现有代码只实现导航占位页、健康检查与工程检查，不包含业务功能。

## 1. 开工前由团队填写

|事项|填写内容|负责人|
|---|---|---|
|人员认领|A：____；B：____；C：____；D：____，各自 GitHub 用户名|四人|
|仓库权限|三位组员已接受协作邀请，并能推送自己的功能分支|仓库所有者|
|联调环境|Android 设备/系统：____；后端电脑 IP：____|A/C|
|真实模型调用|服务商/型号：____；预算：____；密钥保管：____|D/团队负责人|
|源文件|四人均能访问指定 Assignment 2 提交目录或其团队共享副本|团队负责人|
|时间|首次联调：____；课堂展示：____；内部功能冻结：____|四人|

姓名、邀请和展示日期不能由仓库代码确定；没有代填，没有发送邀请或开启强制分支保护。A/B/C/D 是责任角色，不是四个独立项目。

没有模型密钥时 D 可以先做审核库、校验器、规则模板和工具验证，真实模型任务仍标记未完成。没有手机连接时可先通过类型/服务端验证，Android 验收仍标记未执行。

## 2. 每个人第一次启动

安装 Git、Node.js（与 `.nvmrc` 一致）后，在 PowerShell 中执行：

```powershell
git clone https://github.com/sunple666/WellLoop.git
Set-Location WellLoop
npm ci
Copy-Item server/.env.example server/.env
Copy-Item mobile/.env.example mobile/.env
```

只在首次创建时复制环境文件；已有 `.env` 不要覆盖。C 的后端地址写入 A/B 的 `mobile/.env` 中 `EXPO_PUBLIC_API_URL`。电脑与手机在可互通网络；手机填电脑 IP，Android 模拟器访问宿主机通常填 `10.0.2.2`。修改移动端环境变量后重启 Expo。

终端 1 在根目录运行 `npm run dev:server`，终端 2 运行 `npm run dev:mobile`。电脑先访问 `http://localhost:3000/health`，再用手机打开任一导航并点击“检查后端连接”。手机失败时依次检查后端 IP、网络隔离、端口 3000 的系统防火墙访问；Expo 隧道只解决打包服务访问，不会转发后端 3000 端口。

Expo Go/开发构建须匹配仓库 SDK。`npm run android` 启动 Expo 并尝试打开 Android 设备/模拟器，不会生成可分发 APK。通知、SQLite 和安全凭据依赖当前尚未安装，A 接入时用 `npx expo install` 并补充开发构建/真机说明；不能把 JS bundle 成功当作通知可用。

确认以下命令通过再开始分支任务：

```powershell
npm run typecheck
npm run lint
npm test
npm run build:server
```

仓库只有根 `package-lock.json`；安装依赖在根目录按 workspace 执行。Expo 依赖按 `mobile/AGENTS.md` 处理，不新建第二份 lockfile，不同时切换包管理器。

## 3. 第一天分别做什么

|角色|先做|交给谁|可以并行做|
|---|---|---|---|
|A|A01：登录态/统一请求接口、路由方案、凭据存储入口|B；认证错误约定与 C 对齐|A02 账户 UI、A03 今日空状态与样例展示|
|B|B01：目标/偏好页面、设置校验、初始化流程|C 的设置接口；A 的路由/请求|B02 草案卡片、加载/过期/失败状态|
|C|C01：SQLite、迁移执行器、认证、统一错误及会话|D 使用同一数据库/认证；A 登录|C02 设置、C03 记录与统计设计|
|D|D01：审核内容种子/主题、来源/版本和门禁|B 主题查询；C goalCode 校验|D02 计划/实例/草案类型；D03 五工具和模型调用|

A01/C01 先以小 PR 合入公共接口，避免 B/D 长期等待。页面样例必须与契约字段一致，保存在测试 fixture 或开发专用模块，禁止在正式页面/API 无提示地返回假成功。真接口就绪后删除临时接线，验收必须走真实依赖。

## 4. 修改边界与冲突处理

|文件/能力|主维护人|协作规则|
|---|---|---|
|根 package.json、lockfile、CI、server/src/app.ts、数据库初始化/迁移执行器|C|所属负责人实现模块路由后交 C 注册；跨角色依赖安装提前沟通，小 PR 合入|
|mobile/package.json、app.json、src/app/_layout.tsx、src/lib、公共会话/缓存/通知|A|B 复用公共接口，不另建 fetch/登录状态/导航体系|
|src/app/(app)/(tabs)/index.tsx、账户路由和今日相关组件|A|B 的计划和设置页按[移动端路由清单](../mobile/README.md)接入|
|src/app/(app)/(tabs)/ 的 review.tsx、health.tsx、profile.tsx 及目标、草案、设置和撤销页面|B|登录后业务页面放 src/app/(app)，非页面组件放 src/features 或 src/components，共享组件修改与 A 对齐|
|packages/contracts、docs/api-contract.md|C 协调、模块负责人维护|按 auth/settings/records/plans 拆文件并从 index.ts 导出；提供方与调用方一起审查，不由 C 包办 D 的类型|
|各 server/src/modules 目录及其数据访问|C/D 按分工归属|禁止直接写对方表；D 的迁移由 D 编写，C 仅提供统一执行入口|

数据库迁移约定：C01 建立 `server/migrations/` 单一入口，文件用 `YYYYMMDDHHmm_<role>_<description>.sql`，合入时检查重名和依赖顺序；执行记录存数据库，已执行文件不可修改，用新迁移变更。迁移与初始化种子分离；内容种子 ID/版本固定、重复加载不产生副本。C 不得一次初始化脚本覆盖 D 的表。

新增公共依赖由相应主维护人执行安装并提交 lockfile；其他人先拉取，再 npm ci。多人同时改 lockfile 时由其中一人基于合并后的 package.json 重新生成，不手工删改其中冲突条目。

## 5. 联调顺序和退出条件

1. **基础交接**：A/B 手机可连 `/health`；C01 可建空库、注册登录；D 能复用 C 的认证/事务。每个人能从自己的分支提 PR。
2. **设置与内容**：D01 提供有效主题，B 保存 C02 的目标和偏好，重启可读回；无内容时显示明确空状态。
3. **草案与确认**：D03 返回真实生成或明确标注的规则草案；B02 预览后调用 D02 确认。返回/关闭不生效、重复确认只生成一个版本。
4. **今日与记录**：C03 查询 D 的正式实例；A03 完成/推迟/跳过后可查回，重启持久；重复 operationId 不重复计数，另一个账户访问被拒绝。
5. **M1 联合验收**：新账户→设置→生成→确认→今日记录→周统计→重启恢复，记录版本、设备和结果。走通后才进入 M2；演示假数据不算通过。

之后按 M2（离线/通知/复盘/调整/问责/授权/撤销）、M3（清理/恢复/评估）推进，每轮先补齐对应字段和样例。[任务清单](tasks.md) 是进度入口，不因初始分工中写了“交付”就标记完成。

## 6. PR 与完成标准

从最新 main 建分支，例如 `feat/a-account`、`feat/d-plan-commit`，任务编号填 PR 模板。A/B 互查页面，C/D 互查数据与后端；接口变更另请调用方审查。main 不作为四人的日常开发分支，不强推共享分支。

只有实现合入、对应接口状态更新、实际验收证据齐备，才勾选任务。完成记录包含 PR、commit、环境、输入/步骤、预期/实际、未执行项。CI 只证明当前工程检查通过，不能代替真机、模型、离线或业务联调。每日同步当前任务、已交接能力、阻塞所需的具体接口。

本次检查见 [仓库审查](readiness-review.md)。原 Word 分工为职责参考，开发字段与任务状态以仓库文档为准，避免继续使用散落聊天或旧 Word 里的候选字段。
