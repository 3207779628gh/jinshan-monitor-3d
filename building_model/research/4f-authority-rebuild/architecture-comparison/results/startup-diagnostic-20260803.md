# AutoCAD Architecture 2027 启动诊断（2026-08-03）

## 结论

当前阻断边界在本机 AutoCAD 2027 基础安装、运行时或用户配置初始化，而不是
1号楼 4F DWG、建墙 LISP、显卡路径或可执行扩展。

## 受控矩阵

| 路径 | 是否打开 DWG | 结果 |
|---|---:|---|
| 官方 AutoCAD Architecture 快捷方式 | 否 | 约 5 秒出现 `AutoCAD 错误中断` |
| 官方“作为 AutoCAD”快捷方式 | 否 | 同上 |
| “作为 AutoCAD” + `/nohardware` | 否 | 同上 |
| “作为 AutoCAD” + `/safemode` | 否 | 同上 |

四条路径均未建立可用 COM 文档集合。`/nohardware` 没有改变结果，排除当前
显卡路径；`/safemode` 没有改变结果，排除当前可执行扩展加载路径。崩溃转储
中没有发现本轮探针插件或 4F 自动化脚本被加载。

## 证据位置

- 有界启动反馈环：`..\Test-AcaStartup.ps1`
- Windows CER 文本：
  `C:\Users\32077\AppData\Local\Autodesk\CER\...\cer.log`
- 本机转储：
  `C:\ProgramData\Autodesk\CER\acminidump_big.dmp`
- AutoCAD 错误摘要：项目根 `acad.err`

`acad.err` 的核心异常为 `.NET E0434352`。这只能把边界定位到基础应用/运行时，
不能据此断言某一个具体安装组件损坏。

## 后续恢复门槛

1. 先通过“空白启动 60 秒、无致命窗口、COM Documents 可读”的基础验收。
2. 再打开一个无脚本的空白 DWG。
3. 最后才运行 v3 规范墙线的 Architecture 对照。

基础验收通过前，不再重复加载 4F DWG 或执行建墙脚本。正式浏览器主链保持为
规范化 JSON → Three.js，不等待 Architecture 修复。
