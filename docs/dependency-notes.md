# 依赖检查记录

Expo SDK 58 官方模板，Router 依赖通过 expo install 解析。尚未进行 Android 真机验收。

## 2026-12-21 移动端界面与图表

通过 Expo 安装 react-native-svg 15.16.0，用于本地插画与进度环。按 SDK 58 要求更新 expo、expo-router 和 expo-notifications 的补丁版本。Expo Doctor 20/20、类型检查、Lint 和 Android JS 资源导出均通过。npm 报告 6 项中等级别告警，涉及 minimatch 和 css-what 依赖链。未使用会跨主版本降级的强制修复。

## 2026-12-16 移动端离线记录、提醒与 Web 预览

新增 SQLite、通知、网络状态和 Web 运行依赖，按 SDK 58 对齐 Expo、Router、StatusBar、React Native 和 Screens。Expo Doctor 20/20 通过，移动端 10 个测试、类型检查、Lint 和 Android JS 资源导出通过。npm 仍报告 3 个中等级别告警。手机 SQLite 重启恢复和系统通知送达待实机验证。

## 2026-12-08：React 重复版本修复

Expo Doctor 发现 mobile 内 React 19.3.0 与根目录 React 19.3.1 并存。SDK 58 的 bundledNativeModules 要求 React/React DOM 19.3.0；通过 expo install 显式声明移动端 react-dom，并在根 overrides 固定两者。原安装树的 install/dedupe 未消除版本分裂，因此在临时空工程中按相同 workspace 清单重新解析 lockfile，再干净安装与执行安装脚本。锁文件同时重新解析了兼容范围内的间接依赖。

后续升级 SDK 时同时检查 mobile 的直接依赖、根 overrides 及 lockfile，不单独升级 React。参考 [Expo monorepo 重复依赖说明](https://docs.expo.dev/guides/monorepos/#duplicate-native-packages-within-monorepos)。

修复后 `expo-doctor` 20/20 检查通过；lockfile 中 React 和 React DOM 各仅一个 19.3.0。新增/升级移动端依赖后，A 在 mobile 目录运行 `npx --yes expo-doctor` 并记录结果。

更新后类型检查、lint、后端 HTTP 测试、后端构建及 Android bundle 导出均通过；尚未真机运行。npm 安装仍提示官方 SDK 配套的 ESLint 9 已停止支持，保持兼容配置，A 在升级 Expo/eslint-config-expo 时共同复查，不单独强升 ESLint 主版本。

## 已知安全告警

2026-12-08 npm audit 报告 Expo → @expo/fingerprint → minimatch 的 3 个 moderate 告警（同一条间接依赖链），high/critical 为 0。此前尝试限定 minimatch 修复版本未改变实际解析，已移除该无效 override；未采用会回退 SDK 主版本的 audit fix --force。React overrides 与该告警无关。后续升级 Expo 时复查。

参考：https://github.com/advisories/GHSA-g3hv-75wg-m249 与 https://github.com/advisories/GHSA-c859-jr93-m5j4 。
