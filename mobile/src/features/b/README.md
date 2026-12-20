# B：计划管理与 Agent 交互界面（实现说明）

对应《WellLoop_项目开发分工说明》第 4 章 B1–B5，以及 `docs/tasks.md` 的 B01–B06。
本目录与 `src/app/{settings,draft,review,autonomy,change,health,profile}.tsx` 为 B 的交付范围。
不修改 A 的公共请求/会话/导航职责，不实现 C/D 的后端逻辑。

## 1. 页面与职责

|页面|B 任务|关键行为|
|---|---|---|
|`settings.tsx`|B01 / B1|单一目标（从审核主题选择）、可用时段、提醒上限、免打扰、时区；校验失败保留输入；自主权单独入口|
|`draft.tsx`|B02 / B2|草案预览（行动/时长/时段/来源版本/理由/输出来源）；未生效标识；确认携带 draftId/requestId；关闭不确认；失败保留草案；结果未知按 requestId 查询|
|`review.tsx`|B04 / B3–B4|统计/假设/建议分层；agent/rule_template/raw_stats 标识；0 条无数据、1–2 条仅观察、≥3 条可纠正；模型失败保留 raw_stats；至少两个调整选项与风险差异；稍后非阻塞；问责与周复盘合并提示|
|`autonomy.tsx`|B05 / B4–B5|保守/平衡/积极三级；单项开关按级别上限收窄；实质变化不在此页静默改动|
|`change.tsx`|B05 / B5|自动维护变更前后差异、原因、服务端撤销期限、固定撤销入口；联网撤销后提示刷新|
|`health.tsx`|B03 / B5|主题筛选与审核内容列表；来源/版本/审核日期；非医疗定位；不可用返回列表；不生成无来源替代内容|
|`profile.tsx`|B06 / B5|数据查看、目标/必要偏好/整体清除、账户删除的确认与身份复核；处理中/结果反馈；固定设置入口|

## 2. 共享契约与临时契约的边界

- **已锁定（M1）**：Goal、Preferences、Draft、Plan、Instance、Record、HealthContent、
  ActionRef、WeekStats 及公共枚举，已按 `docs/api-contract.md` 第 2 节加入
  `packages/contracts/src/`，从 `@wellloop/contracts/types` 导出。
- **临时契约（M2/M3）**：复盘叙述、调整选项、问责事件、自主权、变更、数据概览的字段
  尚未在 `docs/api-contract.md` 第 6 节锁定，按该节要求应由 D/C 补齐并经 B 审查。
  当前视图模型放在 `viewmodels.ts` 并显式标注为临时；`api.ts` 的对应调用集中在一处，
  契约确定后只需改视图模型与调用处，界面结构不变。

## 3. 演示模式（默认关闭）

后端业务接口尚未实现（`docs/api-contract.md` 标注“均待实现”），为便于界面评审，
提供显式开启的演示数据：

- 在 `mobile/.env` 设置 `EXPO_PUBLIC_DEMO=1` 开启；**未设置时不返回任何演示数据**。
- 演示模式下的每个页面顶部持续显示“演示数据 · 非真实提交”标识（文字 + 图形符号）。
- 演示数据全为占位值（`fixtures.ts`），不含真实个人数据，来源指向 example.invalid。
- 演示成功**不代表验收通过**；真接口就绪后关闭开关，按 `docs/start-here.md` 第 5 节走真实依赖验收。

## 4. 会话桥接

B 不自建登录态。A 在公共会话模块中调用 `configureSession({ getToken, onUnauthorized })` 注入
令牌读取与 401 回调；未注入时请求按未认证处理，界面给出明确错误，不伪造登录成功。

## 5. 验证记录（本次实际执行）

|检查|命令|结果|
|---|---|---|
|类型检查|`npm run typecheck`|通过（三个 workspace）|
|移动端 lint|`npm run lint`|通过，0 error 0 warning|
|B 规则单测|`npm run test -w @wellloop/mobile`|7/7 通过|
|后端测试|`npm test`|1/1 通过（已有健康检查）|
|后端构建|`npm run build:server`|通过|
|Android bundle|`cd mobile && npx expo export --platform android`|通过（1141 modules）|

## 6. 未完成 / 待联调（不冒充已实现）

- C 的业务接口（goal/preferences/topics/items/stats/today/data 等）与 D 的 Agent、计划、
  自主权、变更、问责接口尚未实现；B 已按锁定/临时契约接线，但未做真实端到端验收。
- M2/M3 的请求/响应字段需由 D/C 补齐后替换 `viewmodels.ts` 的临时结构。
- 账户删除后的本地缓存/队列/凭据/通知清理由 A 完成；本页只提示，不实现。
- 导出、完整来源详情、完整计划历史、通知快捷操作为后置范围，界面明确标注未实现。
- 撤销期限用服务端值展示；客户端不据此决定有效性。稍后处理不改计划、不重置计数。
- 5 名目标用户任务观察、Android 真机、字体放大与屏幕阅读实测尚未执行（需真实环境）。
