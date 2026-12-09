# CLAUDE.md — 金山园区监控可视化系统

公开面试版使用仓库根目录的 `启动监控系统.bat`，浏览器入口为 `http://127.0.0.1:18092/`。演示账号和数据范围见 [README.md](README.md)。以下现场工程记录保留原有目录和端口。


本文是本仓库的**唯一执行入口**：项目概览、架构、关键路径和执行规则都在这里。
原 `AGENTS.md` 的全部约束已并入本文第 6 章，`AGENTS.md` 只保留指针。

- 唯一正式项目根：`C:\监控管理max-shell`
- 与本文冲突时：以本文 + [当前项目交接.md](当前项目交接.md) 中较新的实测结论为准，
  并同步修正本文。

## 1. 快速定位

| 你要做什么 | 先读 |
|---|---|
| 接手项目 | 本文 → [README.md](README.md) → [当前项目交接.md](当前项目交接.md) |
| 开发实施细则 | [docs/项目实施与验收手册.md](docs/项目实施与验收手册.md) |
| 找图纸 / 楼栋 / 台账 | [docs/项目资料索引.md](docs/项目资料索引.md) |
| 3D 建模交接 | [docs/项目总交接-3D建模-2026-08-06.md](docs/项目总交接-3D建模-2026-08-06.md) |
| CAD → 3D 全流程 | [building_model/standards/CAD到监控3D全流程SOP.md](building_model/standards/CAD到监控3D全流程SOP.md) |
| 历史追溯 | [docs/历史文档索引.md](docs/历史文档索引.md) → `docs/archive/` |

## 2. 项目概览

集成 CAD 图纸处理、3D 建模、实时视频流、回放和园区/楼栋/楼层导航的监控可视化平台。

```mermaid
graph LR
    A[园区俯视总览] --> B[楼栋聚焦]
    B --> C[楼层炸开]
    C --> D[楼层 3D]
    D --> E[摄像头定位]
    E --> F1[实时画面]
    E --> F2[回放]
```

园区默认俯视、只显示地表；地下车库通过"地上园区 / 地下车库"按钮进入独立场景，
不表达上下对应关系。

### 已接入楼栋

| 对外编号 | 图纸代号 | 状态 | 楼层 | 相机数 |
|---|---|---|---|---|
| 1号楼 | T1 | 权威重建 | 1F / 4F / 5F | 71 / 73 / 69 |
| 2号楼 | T4 | 权威预览 | 6 层 | 105 |
| 5号楼 | P1 | 权威预览 | 5 层 | 446 |
| 8号楼 | T6 | 权威预览 | 15 层 | 201 |
| 9号楼 | T3 | 草稿 | 4 层 | 183 |
| 地下车库 | D | 已接入 | B2 / B3 / B4 | — |
| 室外 | outdoor | 已接入 | — | 94 / 101 |

3、6、7 号楼未确认图纸映射，**不做可视化、不猜测**；9 号楼缺建筑权威图。

## 3. 技术架构

**后端** Flask (`serve_live.py`) + go2rtc + VIID API + 宇视跨浏览器 SDK
**前端** React 18 (UMD) + Three.js + Babel Standalone + 原生 Canvas，**无打包步骤**
**数据处理** ezdxf + Shapely + ODA File Converter + Scrapling 0.4.8

```text
┌──────────────────────────────────────────────────────────┐
│ 浏览器  viewer.html (React UMD + Babel 运行时转译)          │
│   wall.jsx  campus.jsx  data.jsx  playback_sdk.js         │
│   geom.js (1.6 MB 生成产物)  campus_geom.js  wall.css      │
└──────────────────────────────────────────────────────────┘
                          │ HTTP
┌──────────────────────────────────────────────────────────┐
│ Flask  serve_live.py  :8090                               │
│   /                → zip/viewer.html                      │
│   /<path>          → zip/ 静态文件                         │
│   /api/play        → VIID 动态取流 → go2rtc 注册           │
│   /api/live/*      → 会话保活 / 释放 / 状态                │
│   /api/replay/slots/* → 回放并发槽位                       │
│   /vdapi/*  /VIID/*  /static/imosPlayer.min.js → 反向代理   │
└──────────────────────────────────────────────────────────┘
        │                  │                    │
   go2rtc :1984      VIID .201:8088       流媒体 .202
   (本机转换)         (动态 RTSP)          (生产, 只读)
```

### 数据流：实时

```text
点击摄像头 → 前端发 gb 码到 /api/play
  → Flask 调 VIID 拿临时 RTSP
  → 注册 go2rtc (ffmpeg #video=copy)
  → 返回 WebRTC/HLS → 浏览器播放
```

### 数据流：回放

```text
选时间段 → 加载宇视跨浏览器 SDK
  → 经本地代理 /vdapi/* 访问平台
  → 代理强制修正 TCP + ByMS=true
  → SDK 从 .202 动态端口池 (10000-30000) 取流并渲染
```

### 数据流：CAD → 页面（构建期，非运行期）

```text
建筑/精装 DWG ──┐
                ├─→ zip/<prefix>_jingzhuang.json  外墙/内墙几何
安防 DWG ───────┤    zip/<prefix>_outline.json    简化外轮廓
                │    zip/<prefix>_rooms.json      房间名
                │    zip/<prefix>_cam_symbols.json 相机符号+编号
                │    zip/<prefix>_meta.json       画幅 W/H
                └─→ zip/<prefix>_base.png         楼层底图
                              │
        design_tokens.json ───┤
                              ↓
              building_model/build_viewer_geom.py
                              ↓
                       zip/geom.js  (window.DTOK + 各楼层数据)
```

> **构建期 ≠ 运行期**：`zip/*_rooms.json`、`*_cam_symbols.json` 等运行时不被
> fetch，它们是 `build_viewer_geom.py` 的输入。改数据后必须重跑该脚本重新生成
> `geom.js`，否则页面不变。

## 4. 关键路径

```text
C:\监控管理max-shell\
├── building_model\
│   ├── serve_live.py               后端唯一启动入口
│   ├── vms_credentials.py          VIID 凭据加载（环境变量 / SecretManagement）
│   ├── design_tokens.json          视觉令牌单一真相源
│   ├── build_viewer_geom.py        geom.js 生成器（数据改动后必跑）
│   ├── zip\                        Flask 静态根 = 前端全部资源
│   │   ├── viewer.html            正式入口
│   │   ├── wall.jsx / wall.css    楼层 3D 与墙体渲染（当前主组件）
│   │   ├── campus.jsx             园区场景
│   │   ├── campus_geom.js         园区几何
│   │   ├── data.jsx               数据装配
│   │   ├── geom.js                楼层几何（生成产物，勿手改）
│   │   ├── playback_sdk.js        宇视 SDK 封装
│   │   ├── <prefix>_*.json/.png   各楼层构建期数据与底图
│   │   └── sdkdemo\               宇视 SDK 示例（回放排障参考）
│   ├── research\                   研究原型（与正式入口分离）
│   │   ├── 4f-authority-rebuild\             1号楼 4F 权威重建（金标准）
│   │   ├── t1-multifloor-authority-rebuild\  1号楼 1F/4F/5F
│   │   ├── multi-building-authority-rebuild\ 2/5/8/9 号楼
│   │   ├── campus-layered-overview\          园区分层总览原型
│   │   ├── t1-campus-floor-explosion\        楼层炸开
│   │   └── 4f-single-line-automation\        历史墙线试验
│   ├── standards\                  标准与 SOP
│   │   ├── CAD到监控3D全流程SOP.md
│   │   ├── CAD墙体图层标定SOP.md
│   │   ├── 手机扫描数字孪生与CAD配准SOP.md
│   │   ├── visual\style_T4_3F.png  底图视觉金标准
│   │   ├── schemas\                wall_geometry / semantic_mapping
│   │   └── T1\4F\                  4F 权威数据合同
│   ├── 检验图\<楼栋>\               校验图与验收证据
│   └── go2rtc\                     go2rtc 可执行文件（不入 Git）
├── docs\                           项目文档 + archive\ 历史材料
├── 备份\                           文档大整理前的快照（不入 Git）
├── 启动本地监控与研究页面.bat       统一启动脚本
├── README.md / AGENTS.md / CLAUDE.md / 当前项目交接.md
```

### 外部资源（不在仓库内）

```text
C:\Users\32077\Desktop\楼栋文件包\                              原始 CAD 图纸包
C:\Users\32077\Desktop\金山一期11号地块 智能化竣工图纸 2025\
C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx   台账
C:\工具调用\                                                     全局工具故障记录
```

## 5. 启动与网址

| 用途 | 网址 | 日常使用 |
|---|---|---|
| **正式监控入口** | `http://127.0.0.1:8090/` | **是，唯一日常入口** |
| 园区 3D 原型 | `http://127.0.0.1:8092/campus-layered-overview/prototype-ui/` | 否，研究验收 |
| 4F 权威研究页 | `http://127.0.0.1:18120/viewer/?variant=B&v=20260803-verified-door-topology-v7` | 否，历史对照 |
| 1号楼多楼层 | `http://127.0.0.1:65360/building_model/research/t1-multifloor-authority-rebuild/viewer/?floor=4F` | 否，验收 |
| go2rtc 后端 | `http://127.0.0.1:1984/` | 否，不直接打开 |

启动：双击 `启动本地监控与研究页面.bat`（端口已监听时不重复拉起）。

```powershell
Invoke-WebRequest http://127.0.0.1:8090/ -UseBasicParsing
Invoke-WebRequest http://127.0.0.1:8090/api/live/status -UseBasicParsing   # 需 go2rtc.up=true
```

> 端口 200 不等于服务来自本目录。`8109` 等地址可能属于其他 worktree，
> 动手前先确认进程来源。

## 6. 执行规则

> 本章为原 `AGENTS.md` 全文整合，是硬约束。

### 6.1 项目边界

- 唯一正式项目根 `C:\监控管理max-shell`；项目本体 `building_model\`。
- `10.209.39.202` 是**正在使用的生产流媒体服务器**。默认只读；未经用户再次
  明确授权，不修改配置、不安装组件、不重启服务。
- 文档、日志、截图和 Git **不得**保存账号、密码、Cookie、Token、API Key 或
  Authorization 内容，一律写 `[REDACTED_SECRET]`。
- VIID 凭据只能由 `vms_credentials.py` 从配对环境变量或本机 SecretManagement
  读取，禁止回写进 Python / HTML / JSON / 日志 / Git。

### 6.2 Git 与 worktree

- 正式目录与各 worktree 可能**同时**有未提交改动。
- 动手前分别记录 `git status --short`、`git diff --stat`，并确认本机服务进程
  实际来自哪个目录。
- **禁止** `git reset --hard`、`git checkout --`、未经核对的批量覆盖、整目录复制。
- worktree 是隔离开发区，不自动等于正式版本；共享文件逐文件 diff 后由一个
  负责人收口。
- 未知改动默认属于用户，不擅自回退。
- 大型 DWG/DXF、SDK、ffmpeg、go2rtc、CAD 工具不依赖 Git 复制，按资料索引用
  绝对路径。

### 6.3 相机身份

唯一合法链路：

```text
图纸相机符号 → 图纸真实印刷编号 → 台账弱电/施工点位编号 → 国标码 → 画面 OSD 复核
```

- 有 LEADER 引线时**引线最权威**，优先于距离。
- 密集无引线点簇用**匈牙利算法**做全局最优双射；**禁止逐点贪心最近**
  （会把成对点位交叉绑反）。
- 扫描 DXF 编号必须递归展开 `INSERT` 并应用完整变换矩阵。
- 不同楼层可能用不同坐标系，先比 bbox 和已知变换，不能直接算距离。
- 没有真实编号时必须输出 `gb=""`、`state="unknown"`、`draft=true`，
  页面灰点、不可调流，并在资料索引登记缺失证据。宁可没有，也不能生成
  看似可用的错误绑定。
- 页面统一显示 `c.label || c.place`；`label` 是图纸施工点位编号，
  `place` 是台账位置标签（辅助）。
- **数据正确 ≠ 用户输出正确**：必须真实浏览器点击点位，读画面 OSD 复核。

### 6.4 楼层底图

- 视觉金标准：`building_model\standards\visual\style_T4_3F.png`
- 白底、全要素、统一细黑线；外墙与内墙/家具/楼梯/洁具同粗，**不加粗外墙**。
- 房间名纯黑 `#000000`、常规字重，可加细白描边。
- 外墙必须来自真实建筑/精装几何，**禁止凸包、凹包、形态学合成**。
- frame = 建筑 bbox ∪ 点位范围 + 边距，**禁止只按相机 bbox 裁图**
  （同帧时即使建筑被裁，"0 出墙" 仍可能假通过）。DXF 极大哨兵坐标要在
  bbox 计算前过滤。frame 改动后底图、房间名、相机坐标必须同步平移。
- 是否有家具必须查 DXF 图层和实体数，**不能靠文件名猜**。
- 每层完成必须同时满足：底图完整、房间名正确、0 出墙、真实浏览器点开画面。
- 校验图归档到 `building_model\检验图\<楼栋>\`。

### 6.5 楼栋映射

`T1=1号楼`、`T4=2号楼`、`P1=5号楼`、`T6=8号楼`、`T3=9号楼`。
3、6、7 号楼在建立完整资料映射前**禁止猜测**。
对外界面只显示业主楼栋号，不显示 T/P 图纸代号。

### 6.6 实时与回放

- 实时用 VIID 动态建流 + 本机 go2rtc，**不使用 YAML 中的历史临时会话 ID**。
- 保留 ffmpeg `#video=copy` 包装（直接原生 RTSP 曾返回空画面体）。
- go2rtc 动态注册可能先成功再返回 YAML 400：回读 producer，URL 一致即成功。
- 排查实时失败必须同时看 `8090` 和 `1984`，不能只看首页 200。
- 回放用跨浏览器 SDK，经本地代理确保 SDK 回读到 `TCP + ByMS=true`，
  否则禁止创建播放器。
- `10000-30000` 是**动态端口池**，不能用少量端口推断整段全开或全关。
- OpenAPI `/VIID/vod/record/url` 在现有平台不是有效回放路线。
- **不得**执行 `Get-Process python | Stop-Process` 这类批量结束命令。

### 6.7 前端与 3D

- 楼层播放器和取流链路继续复用，不因园区 3D 重写视频栈。
- 园区轮廓用本地 Three.js：`ExtrudeGeometry + EdgesGeometry + Raycaster + OrbitControls`。
- 楼体高度在没有立面/BIM 前只能标为示意值。
- 场景卸载必须释放 animation frame、监听器、geometry、material、texture、renderer。
- **只允许一个 Canvas**；像素比设上限，避免多显示器/高分屏导致 GPU 内存失控。
- 墙体用单张零厚度竖直 `PlaneGeometry`；`200 mm` 只作工程名义墙厚，
  不用有厚度盒子（会显示两层边）。
- 内墙必须**跨图层**重复共线合并 + 成对墙面折叠，直到疑似平行双墙计数为 `0`。
- 每面逻辑墙按标准化端点生成稳定 `wall_id`。
- 网页删墙必须是**非破坏审查覆盖**：稳定 ID、localStorage 持久化、撤销/
  `Ctrl+Z`、单条恢复、全部恢复、未解析 ID 提示、JSON 导出，缺一不可。
  正式数据只在导出文件人工批准并通过合同测试后更新。
- 必须有显式"平移"模式，与删墙互斥。

### 6.8 从原始 DWG 重建的来源合同

- 用户要求"从头重建"时，输入白名单必须写入运行 JSON；旧轮廓、旧 DXF/JSON/
  GLB/PNG/HTML 和人工清理副本默认全部禁止作为输入。
- 墙体和房间文字只从原始建筑 DWG 读；相机符号和编号只从原始安防 DWG 读。
- 两图坐标不同**不得手动拖拽校准**：用 ≥2 个独立同名 CAD 文字锚点求刚性变换，
  并把锚点、偏移量、最大残差写进运行数据。
- 简化外轮廓只能从权威外墙/幕墙实体的主共线轴推导。
- 新重建结果先在独立端口和目录验收，**不能直接覆盖正式 viewer**。

### 6.9 浏览器与三屏

- 用户使用**三块显示器**。截图和白屏判断前先读取所有显示器编号、坐标、
  分辨率，再分别截图，文件名用 `display-1/2/3`。
- 报告必须说明 VMS / 播放器位于哪一屏。
- 真实播放器验收优先绑定用户当前 Chrome 会话；OpenCLI/桥接故障**不能**
  误判为业务白屏——先核验后端、端口和扩展状态。

### 6.10 工具故障

- 所有工具故障统一收口到 `C:\工具调用\`，总索引 `ISSUES.md`。
- 同一根因更新原问题；新根因按该目录规则建单。记录必须脱敏。
- 能安全修复的本机问题当场修复并重跑原验证。
- 自动诊断不得修改、安装或重启生产服务器。

### 6.11 交付

- 创建或修改文件时报告**完整绝对路径**。
- 当前状态写 `当前项目交接.md`；规则写实施手册；资料入口写资料索引。
- 批次证据和被取代的结论放入 `docs\archive\`，不得继续堆在根目录或
  `building_model` 根。
- 最终验收必须到用户实际看到的页面，不能停在 JSON、DOM 或端口层。
- **每次功能性改动完成后**，检查是否需要同步更新：
  - `README.md`（网址、启动方式、已接入楼栋列表变化时）
  - 本文（架构、关键路径、执行规则、已知不一致变化时）
  - `当前项目交接.md`（状态、断点、下一步变化时）
  - 不新建"某版本 README"或复制旧版全局文档；版本历史交给 `git log` 和
    `docs\archive\`，全局文档只保留当前唯一真相。

## 7. 完成定义

一项楼层/前端任务**同时**满足下列全部条件才算完成：

1. 正式数据文件已更新（不存在"临时完成、正式为空"）。
2. 建筑底图完整，frame 未裁切。
3. 房间名落在正确房间。
4. 摄像头量化检查通过，且身份链路有真实编号证据。
5. 真实浏览器看到正确编号和真实画面。
6. 实时和回放没有回归。
7. 三块显示器分别截图，确认目标页面所在屏幕。
8. 报告中没有遗留给"主 agent"的隐蔽未完成项。

### 白屏 / 闪退 / 内存验收

复现顺序：16 分屏多路实时 → 删除若干窗口 → 打开不同摄像头 →
实时/回放切换 → 重复切换点位 → 进出园区 3D ≥20 次。
记录浏览器内存、Canvas 数、视频会话、监听器、WebGL 资源。
标准：不白屏、不闪退；关闭视频或退出场景后资源不持续增长；
内存不再无界爬升到约 6 GB。

## 8. 核心数据合同：1号楼 4F 权威重建（金标准）

**目录** `building_model/research/4f-authority-rebuild/`　**Schema** `authority-4f-scene/v3`

输入：
- 建筑权威图 `C:\Users\32077\Desktop\楼栋文件包\1楼\06-T1-4F-P-01~T1-4F-P-10 K-T1楼 四层平面图.dwg`
- 安防权威图 `C:\Users\32077\Desktop\楼栋文件包\1楼\2-secu-安防平面-T1.dwg`

输出 `output/authority_4f_scene.json`：

| 项 | 值 |
|---|---|
| 墙体 | 234 面（12 外墙 + 222 内墙），疑似双墙 0 |
| 墙厚 / 墙高 | 200 mm / 2.8 m |
| 房间文字 | 86 候选保留 50 条，30 种名称 |
| 相机 | 73 个，原坐标透传，最大偏移 0.0 mm，出墙 0 |
| 门 | 20 个 CAD 已验关闭门 + 29 个待核标记（不切墙、不生成门） |

验证：`python test_authority_4f_contract.py`（13/13 通过）

其余合同测试见各 research 子目录的 `test_*_contract.py`。

## 9. 故障排查

**实时取流失败**（按序）
1. `8090` 是否监听、首页是否 200
2. `1984` 是否监听、`/api/live/status` 的 `go2rtc.up` 是否 true
3. `/api/play` 是否拿到动态 URL
4. go2rtc producer 是否存在且 URL 一致
5. 浏览器播放器是否创建、是否被旧 iframe/会话占用

**回放失败**
- SDK 必须回读到 `TCP=true + ByMS=true`
- 本地代理 `/vdapi/player/replay/cfg` 会强制纠正该配置
- `14200/20001/20027/20036` 连通只证明这些服务端口可达，不代表端口池状态

**页面改了数据没变化**
- 检查是否漏跑 `build_viewer_geom.py` 重新生成 `geom.js`
- 检查 `viewer.html` 里的 `?v=` 版本号是否需要递增（浏览器缓存）

## 10. 已知不一致与待办

- `docs/项目实施与验收手册.md` §1 仍把 `app.jsx / building.jsx / floor.jsx /
  playback.jsx` 列为前端组件；实际 `viewer.html` 加载的是
  `wall.jsx / campus.jsx / data.jsx / campus_geom.js / geom.js / playback_sdk.js`。
  前一组属于旧入口 `zip/监控查看桌面.html`。
- 手册 §3.1 与旧 `AGENTS.md` 把视觉金标准写成根目录 `style_T4_3F.png`，
  该路径不存在；实际在 `building_model/standards/visual/style_T4_3F.png`。
- `当前项目交接.md` 更新于 2026-07-27，其中引用的 `0a31` worktree 已不在
  `git worktree list` 中，内容需要重新核对。
- 正式 `viewer.html` 与 research 原型的集成待逐文件审查。
- 部分楼层相机身份绑定未完成（灰点）。
