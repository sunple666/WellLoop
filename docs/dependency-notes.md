# 依赖检查记录

Expo SDK 58 官方模板，Router 依赖通过 expo install 解析。类型、lint、后端 HTTP 测试、后端构建及 Android bundle 已验证。尚未进行 Android 真机验收。

npm audit 当前报告 Expo → @expo/fingerprint → minimatch 的 3 个 moderate 告警（同一条间接依赖链）。尝试限定修复版本未改变实际解析，已移除无效 override；未采用会回退 SDK 主版本的 audit fix --force。后续升级 Expo 时复查。

参考：https://github.com/advisories/GHSA-g3hv-75wg-m249 与 https://github.com/advisories/GHSA-c859-jr93-m5j4 。
