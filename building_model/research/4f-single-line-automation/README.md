# 1号楼 4F · CAD 直读房名与墙层重新标定试验

> 本目录保留 v1/v2 的历史试验、逐层标定和 Architecture 证据。当前运行合同
> 已切换到 `../4f-authority-rebuild/` 的 `authority-4f-scene/v3`：
> 234 面墙、20 个已验关闭门、29 个只读待核门、短悬空毛刺 0。下文旧数量不再
> 代表当前运行基线。

## 2026-07-31 墙层校正

逐层 `LAYWALK` 已证明 v1 的墙体来源合同存在过度排除：

- `S-CURTAIN WALL 幕墙` 单独形成连续完整的真实 H 型外包络；
- `S-S.WALL 墙（原有）` 和 `S-S.WALL 墙（新建）` 是内部墙面候选；
- 普通 `WALL` 只有零散片段，没有缺口证据前不启用；
- `W-CENTER LINE 墙体定位中线` 保留作对齐参照，不再宣称是唯一内墙权威。

因此旧的“手工 12 点 H + 89 条中线 = 101 面墙”和“幕墙整层默认关闭”只保留为历史 v1 试验。当前 active manifest 尚未切换；等待三层组合视图、自动简化二维图和 2.8 m 3D 全部通过后，再创建并批准 v2 语义映射。

通用流程和 4F 标定证据分别位于：

- `../../standards/CAD墙体图层标定SOP.md`
- `../../standards/T1/4F/wall_layer_calibration.v2.json`

## 当前结论

本目录是“把复杂 CAD 自动简化成监控值守用 3D 楼层”的可回滚试验，尚未并入正式 `viewer.html`。

当前操作员视图固定遵守以下约束：

- 73 个监控点直接使用 `T1_4F_cam_symbols.json` 的原始楼层坐标。
- 不允许人工平移、旋转、缩放或逐点校准。
- 自动验收最大坐标偏移 `0.0 mm`。
- 自动验收楼体外监控点数量 `0`。
- 外轮廓保持真实正交 H 型；v2 将从已标定的 `S-CURTAIN WALL 幕墙` 主形提取，面板格、竖梃和门窗细节不得改变楼体拓扑。
- 当前已选纯轮廓字体页的内部墙线仍固定为 `0`；新墙线方案先在独立试验页验收，未获确认前不替换该页。

## 两个版本

| 版本 | 用途 | 外轮廓顶点 | 可见内部墙线 | 房名数量 |
| --- | --- | ---: | ---: | ---: |
| A · 完整房名纯轮廓 | 较完整地显示可识别房名 | 12 | 0 | 50 |
| B · 精简房名纯轮廓 | 值守界面只显示主要房名 | 12 | 0 | 40 |

两版仅比较显示多少房名，不代表“大区域/普通房间/小房间”等字号层级。楼体轮廓和监控点坐标完全相同；生成器内部仍可计算墙体中心线用于诊断，但操作员页面和 Figma SVG 都禁止渲染这些线。

## 锯齿外轮廓的根因与防复发规则

旧版不是“CAD 不保真”，而是轮廓来源选择错误：

- `glass` 分类包含约 1.73 万条幕墙、窗格和玻璃细线。
- 旧算法把墙、隔断、玻璃、门和楼梯共同栅格化，再追踪最大外部像素轮廓。
- 仅使用 `glass` 数据也能复现同一个 41 顶点锯齿轮廓，因此根因已锁定为幕墙/窗格细节污染了建筑外轮廓。
- 单纯增大轮廓简化阈值会把锯齿变成斜边，最大正交误差超过 2.2 米，不是可接受修复。

v1 当时采用“四翼测量后吸附共享轴，再由三个矩形合成标准 H”来消除锯齿。它解决了细格污染，却过度绕开了真实幕墙外包络。v2 规则改为：从幕墙层识别连续主包络，只删除面板格、竖梃、小台阶和短毛刺；手工标准 H 仅作回归对照，不再覆盖 CAD 权威边界。

## 已选方向：低矮浮雕完整房名

2026-07-29 用户从三种真实初稿中选定“低矮浮雕”。房名不是平面 CSS 字，而是先从本机 HarmonyOS Sans SC Medium 提取字形轮廓，再由 Three.js `SVGLoader.createShapes` 和 `ExtrudeGeometry` 生成 180 mm 厚的网格。

当前 3D 页面不再使用 7 个概括性的“大区”名称，也不再读取派生平面图房名 JSON：

- 直接遍历权威建筑 DXF 的 `TEXT/MTEXT` 实体，递归应用 `INSERT` 完整变换，得到 86 个 CAD 房名候选；过滤后显示 50 个标注，共 30 种真实名称。
- 每条来源记录保留 CAD 实体类型、句柄、图层、样式、有效文字高度、旋转角和原始锚点，写入 `output/4f_cad_room_labels.json`。
- 继续执行既定过滤规则：排风井、空调风井、加压井、交换机房、冷媒井等技术井房名，以及移动收纳、橱窗、茶水柜等家具标注不进入监控视图。
- 当前进入 3D 的 50 条 CAD 文字有效高度全部为 `250 mm`；渲染只使用一个全局倍率 `0.0028 m/mm`，所以字号统一为 `0.7 m`，同时保留未来 CAD 原始高度比例。
- 禁止按房间类别分级字号，也禁止按相邻标签距离猜字号；每个房名沿用 CAD 原始 `x/y` 锚点和旋转，坐标偏移 `0.0 mm`。
- B、C 页面只作为历史方向参考；`3d_type_index.html` 只展示已选定的低矮浮雕。

反字根因也已锁定：FontTools 已把字形转换为 SVG 的 Y 向下坐标，旧运行时又将文字平面旋转 `-90°`，使字形顶部映射到场景 `+Z`，与俯视相机的 `-Z` 上方向相反。文字平面现改为 `+90°`，俯视和等轴测均按正常方向阅读。

## 墙线自动化试验

以下 101 面墙结果是 v1 历史产物，用于对照和定位旧错误；不得在 v2 几何生成前当作最终数量。

v1 墙线试验与当前纯轮廓字体页隔离，曾采用“精确图层映射 + 专用中线唯一启用”的来源契约：

- `W-CENTER LINE 墙体定位中线` 在通用 `CENTER/定位中线` 排除之前识别，避免再次误删权威墙线。
- 107 个专用层原始线段经裁切、合并和去重后形成 89 条蓝色可信墙线。
- 成对墙面推导线必须接入可信墙网；39 条初始候选中删除 26 条悬空误识别，保留的 13 条橙色线仍是禁用候选。
- 首版启用 89 条内部墙线 + 12 段标准 H 外墙，共 101 面墙。
- 墙厚统一为 `200 mm`，高度固定为 `2.8 m` 全墙。
- 门扇、门框、开门弧和家具不渲染；合并缝隙上限 `120 mm`，低于 `550 mm` 门洞下限。
- 19 条玻璃/幕墙候选曾被整体默认关闭；逐层标定证明其中的幕墙主包络必须进入 v2 外边界，内部玻璃仍保持待定。
- 旧关键词规则把 `F-DRAPERY 窗帘` 当玻璃，多制造了 43 条候选；现在改为精确图层映射并拒绝这些误判。
- 房间名仍直接来自 CAD，并在 3D 中随墙高自动保持在墙顶以上；73 个监控点坐标最大偏移保持 `0.0 mm`。

二维页用蓝/橙/青分色展示来源，橙色补线和青色玻璃默认关闭。三维页只生成 2.8 m 全墙，可切换合法玻璃候选、俯视和等轴测。两页由 `wall_trial_index.html` 同时展示，但正式的 `3d_type_index.html` 尚未被替换。

## 自动化流程

1. 只读读取权威建筑 DWG，并通过 ODA File Converter 缓存为 DXF。
2. 递归展开 `INSERT`，应用完整变换矩阵。
3. 同一次 CAD 遍历直接提取房名 `TEXT/MTEXT` 及其来源属性；几何按 `standards/T1/4F/semantic_mapping.json` 的精确图层语义分类。
4. v2 从已标定的 `S-CURTAIN WALL 幕墙` 提取连续 H 主包络，删除细格和短毛刺；手工标准 H 只作回归对照。
5. 家具、桌椅、门扇、墙线、技术井房名和碎片细节全部从操作员视图省略。
6. CAD 文字高度只乘同一个全局显示倍率；不允许语义分级或密度猜测。
7. 原值透传监控坐标，并执行哈希、最大偏移、出墙数量断言。
8. 新的组合图与 3D 验收通过后，才输出并批准 v2 墙几何、运行 JSON 和 Architecture 控制文件；旧 v1 产物不自动覆盖。

缓存已有 DXF 时，本机一次完整生成约需 30 秒。首次运行会多一次 DWG 转换。

## 运行

在项目 worktree 根目录执行：

```powershell
python .\building_model\research\4f-single-line-automation\build_4f_single_line.py
python .\building_model\research\4f-single-line-automation\build_4f_3d_typography.py
python .\building_model\research\4f-single-line-automation\build_4f_wall_trial.py
python .\building_model\research\4f-single-line-automation\build_4f_data_contracts.py
python .\building_model\research\4f-single-line-automation\build_4f_architecture_pilot.py
python .\building_model\research\4f-single-line-automation\build_architecture_wall_lisp.py
python .\building_model\research\4f-single-line-automation\test_operator_view_invariants.py
python .\building_model\research\4f-single-line-automation\test_3d_room_label_contract.py
python .\building_model\research\4f-single-line-automation\test_4f_data_contracts.py
python .\building_model\research\4f-single-line-automation\test_wall_trial_contract.py
python .\building_model\research\4f-single-line-automation\test_architecture_pilot_contract.py
powershell -NoProfile -ExecutionPolicy Bypass -File .\building_model\research\4f-single-line-automation\check_architecture_install.ps1
```

本轮隔离预览服务：

- 低矮浮雕 CAD 直读房名：<http://127.0.0.1:18104/3d_type_index.html?v=20260729-cad-text-v1>
- 低矮浮雕直接页：<http://127.0.0.1:18104/4f_3d_relief.html?v=20260729-cad-text-v1>
- 墙线二维 + 三维成果：<http://127.0.0.1:18104/wall_trial_index.html?v=20260731-101walls-v1>
- 墙线二维放大核对：<http://127.0.0.1:18104/4f_wall_overlay.html?v=20260729-wall-v4>
- 墙线三维直接页：<http://127.0.0.1:18104/4f_wall_trial.html?v=20260731-101walls-v1>
- 纯轮廓平面对照：<http://127.0.0.1:18104/index.html>
- Figma：<https://www.figma.com/design/ceIn7J8EhxGHO4hVsjvqNM>

## 主要输出

- `output/metrics.json`：自动验收与精度指标。
- `output/4f_cad_room_labels.json`：直接从权威 DXF 读取的房名及 CAD 来源属性；不使用派生平面图房名 JSON。
- `output/4f_wall_candidates.json`：标准 H 外墙、内墙候选、来源、默认显隐和墙体契约。
- `../../standards/T1/4F/semantic_mapping.json`：CAD 精确图层语义；未知层只报告，不自动建墙。
- `../../standards/T1/4F/wall_layer_calibration.v2.json`：当前四层目视标定、三职责划分和待验收状态；尚未切换 active manifest。
- `../../standards/T1/4F/wall_geometry.json`：101 面批准墙与禁用/拒绝候选的双坐标合同。
- `runtime/T1_4F_monitor_runtime.json`：Three.js 直接读取的运行主数据。
- `output/4f_wall_overlay.svg`：CAD 专用中线、双线补缺和玻璃候选的二维分色证据。
- `architecture-pilot/T1_4F_ARCHITECTURE_BASELINES_WORLD.dxf`：保持原 CAD 世界坐标的 Architecture 启用输入，含 89 条直读内墙、12 条 H 型外墙和 1 条闭合楼板边界。
- `architecture-pilot/T1_4F_ARCHITECTURE_DISABLED_CANDIDATES_WORLD.dxf`：13 条补线与 19 条合法玻璃的只读候选叠加。
- `architecture-pilot/T1_4F_ARCHITECTURE_CAMERA_CONTROL_WORLD.dxf`：独立只读叠加的 73 个监控控制点和图纸编号标签；不含 IP/国标码，不参与墙转换或 IFC 导出。
- `architecture-pilot/architecture-pilot-manifest.json`：Architecture 墙厚、墙高、图层、坐标和排除项的机器可读契约。
- `build_architecture_wall_lisp.py` / `architecture-pilot/T1_4F_CREATE_AEC_WALLS.lsp`：从控制 DXF 确定性生成 101 面、2800 mm 高的原生 Architecture 墙。
- `architecture-pilot/oda-roundtrip/`：ODA 27.1 的 DXF→DWG→DXF 实测产物、哈希和独立回读验收；73 个监控点坐标偏移为 `0.0 mm`。
- `check_architecture_install.ps1`：一次性检查安装进度、`acad.exe`、Architecture 组件、启动快捷方式、窗口响应和重启要求。
- `AutoCAD Architecture 2027 墙体3D实施方案.md`：智能墙、楼板、多楼层、自动化与导出路线的官方资料调研。
- `scrapling-cache/README.md`：Scrapling 0.4.8 抓取的 11 个 Autodesk 官方帮助正文、来源 URL、大小和 SHA-256 清单。
- `output/4f_precision.svg`：完整房名纯轮廓矢量。
- `output/4f_monitor-clean.svg`：精简房名纯轮廓矢量。
- `output/4f_precision_figma.svg`、`output/4f_monitor-clean_figma.svg`：Figma 保守 SVG 子集。
- `design-demos/4f_3d_scene.json`：12 顶点轮廓、73 个监控点和 50 个 CAD 直读房名。
- `design-demos/4f_3d_glyphs.json`：完整房名中文矢量字形；当前激活方向为 `relief`。
- `output/3d-relief-cad-text-iso.png`：CAD 直读房名等轴测验收截图。
- `output/3d-relief-cad-text-top.png`：CAD 直读房名俯视验收截图。
- `direction-approved.md`：三方向展示证据和用户选择原话。
- `decision-log.md`：已确认决定、待定意见和不得复发的需求误判记录。
- `CAD墙线图层清理操作卡.md`：当前 4F 实操卡；先用 `WBLOCK` 空间隔离，再用 `LAYWALK` 逐层和组合标定，不要求手描补墙。
- `design-demos/archive-v1/`：修复前的旧版页面，仅供问题追溯。

## 技术依据

- Three.js `SVGLoader`：把 SVG 路径转换为可用于网格的形状。
  <https://github.com/mrdoob/three.js/blob/dev/docs/pages/SVGLoader.html>
- Three.js `ExtrudeGeometry`：把二维形状挤出成有厚度的几何体。
  <https://github.com/mrdoob/three.js/blob/dev/docs/pages/ExtrudeGeometry.html>

在已有 CAD 矢量和同坐标系监控点的条件下，本试验使用确定性几何规则。Figma 负责视觉对照，不承担 CAD 对齐、外轮廓推断或监控点校准。
