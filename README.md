# 金山园区监控可视化系统

CAD 图纸处理、3D 建模、实时视频流、回放和园区/楼栋/楼层导航的监控可视化平台。

```mermaid
graph LR
    A[园区俯视总览] --> B[楼栋聚焦]
    B --> C[楼层炸开]
    C --> D[楼层 3D]
    D --> E[摄像头定位]
    E --> F1[实时画面]
    E --> F2[回放]
```

## 快速开始

```powershell
Set-Location C:\监控管理max-shell
.\启动本地监控与研究页面.bat
```

脚本只在目标端口未监听时才启动服务，不会重复拉起第二套视频后端；启动后自动
打开正式入口。也可以只启动正式监控页面：`.\启动监控系统.bat`。

手动启动后端（脚本内部即此调用）：

```powershell
python building_model\serve_live.py
```

启动后检查：

```powershell
Invoke-WebRequest http://127.0.0.1:8090/ -UseBasicParsing
Invoke-WebRequest http://127.0.0.1:8090/api/live/status -UseBasicParsing   # 需 go2rtc.up=true
```

## 网址

| 用途 | 网址 | 日常使用 |
|---|---|---|
| **正式监控入口** | http://127.0.0.1:8090/ | **是，唯一日常入口** |
| 园区 3D 原型 | http://127.0.0.1:8092/campus-layered-overview/prototype-ui/ | 否，研究验收 |
| 1号楼多楼层研究页 | http://127.0.0.1:65360/building_model/research/t1-multifloor-authority-rebuild/viewer/?floor=4F | 否，历史对照 |
| go2rtc（视频转换后端） | http://127.0.0.1:1984/ | 否，不直接打开 |

其余历史研究端口和用途见 [CLAUDE.md 第 5 章](CLAUDE.md#5-启动与网址)。

## 已接入楼栋

| 对外编号 | 图纸代号 | 状态 |
|---|---|---|
| 1号楼 | T1 | 权威重建（1F/4F/5F） |
| 2号楼 | T4 | 权威预览 |
| 5号楼 | P1 | 权威预览 |
| 8号楼 | T6 | 权威预览 |
| 9号楼 | T3 | 草稿 |
| 地下车库 | D | 已接入（B2/B3/B4） |
| 室外 | Outdoor | 已接入 |

3、6、7 号楼未确认图纸映射，不做可视化。

## 文档入口

| 文档 | 用途 |
|---|---|
| [CLAUDE.md](CLAUDE.md) | **项目唯一执行入口**：架构、关键路径、完整执行规则、故障排查 |
| [AGENTS.md](AGENTS.md) | 指向 CLAUDE.md 的指针（历史遗留，内容已合并） |
| [当前项目交接.md](当前项目交接.md) | 当前状态、断点和下一步 |
| [docs/项目实施与验收手册.md](docs/项目实施与验收手册.md) | 开发实施细则 |
| [docs/项目资料索引.md](docs/项目资料索引.md) | 图纸、台账、工具的权威路径 |
| [building_model/standards/CAD到监控3D全流程SOP.md](building_model/standards/CAD到监控3D全流程SOP.md) | CAD → 监控 3D 全流程标准作业 |
| [docs/历史文档索引.md](docs/历史文档索引.md) | 历史材料追溯入口 |

## 版本管理约定

- 本仓库不维护多份并存的 README；当前状态始终以本文件 + `CLAUDE.md` +
  `当前项目交接.md` 为准，历史决策通过 `git log` 和 `docs/archive/` 追溯，
  不通过复制旧 README 保留。
- 每次功能性改动完成后，检查是否需要同步更新：本文件（网址/启动方式变化时）、
  `CLAUDE.md`（架构/规则/关键路径变化时）、`当前项目交接.md`（状态/断点变化时）。
- 大型 DWG/DXF、SDK、ffmpeg、go2rtc 等大体积或第三方资产不入 Git，按
  `docs/项目资料索引.md` 的绝对路径在本机使用或重新生成。
- 文档、日志、截图和 Git 不得保存密码、Token、Cookie、API Key 或
  Authorization 内容，统一写 `[REDACTED_SECRET]`。

## 子项目：园区数字孪生交互系统（Web 三维大屏）

[`digital-twin-web/`](digital-twin-web/) 是一个基于 React + Three.js 的珠海金山软件园数字孪生大屏，建筑与场景全部程序化生成，含昼夜时间轴、楼层剖切和 AI 告警处置演示。

- 在线预览：<https://3207779628gh.github.io/jinshan-monitor-3d/>
- 说明与运行方式见 [`digital-twin-web/README.md`](digital-twin-web/README.md)
