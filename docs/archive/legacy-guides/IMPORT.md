# 项目导入说明（基线）

## 来源
本项目从 **对接问题主对话1** 的工作目录导入：
- `C:\监控管理max-shell\building_model\` → `building_model/`
- `C:\监控管理max-shell\dwg_tools\` → `dwg_tools/`

导入时间：2026-06-17。

这是一个**楼栋监控可视化系统**：用 Python 脚本处理 DWG/PDF 楼层图 + 相机点位数据，
生成在楼层平面图上叠加摄像头点位的静态 HTML viewer；视频流对接宇视科技 VM5.0（Unisee）平台。

## 已排除（未纳入版本库，留在 code_1 原处）
| 排除项 | 体积 | 原因 |
|--------|------|------|
| `rar/` | 685 MB | 原始图纸压缩包，原料 |
| `dxf_out/` | 209 MB | 脚本生成的 DXF，中间产物，可再生 |
| `dwg_in* / arch_in/` | ~31 MB | 原始 DWG/CAD 图纸输入 |
| `unisee_sdk/` | 18 MB | 宇视第三方播放 SDK，重接视频时再拷 |

需要这些时：从 `C:\监控管理max-shell\building_model\` 对应目录复制回来即可。

## 分支约定
- `main`：原始基线，**只读对照**，不直接改。
- `ui-rework`：侧分支，在此重做有问题的 UI（摄像头表示形式、布局、配色等），
  改完审 diff 再 merge 回 main。

## 前端入口
- `building_model/zip/1F_viewer.html` —— 主视图（一层，含点位，361KB）
- `building_model/zip/1F_viewerB.html` —— viewer B 版
- `building_model/zip/T1_1F_plan.html` —— T1 一层平面
- `building_model/zip/监控查看桌面.html` —— 最初的 demo
- `building_model/zip/styles.css` —— 样式

## 数据
- `building_model/_全园区相机.json`（600KB，全园区相机）
- `building_model/_cams_norm.json`（归一化点位）
- `building_model/_相机编码.json`（相机编码）
