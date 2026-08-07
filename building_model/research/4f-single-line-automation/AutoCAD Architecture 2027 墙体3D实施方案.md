# AutoCAD Architecture 2027 墙体 3D 实施方案

> 状态：2026-07-31 执行版，供 1号楼 4F 隔离试验和后续自动化复用。  
> 边界：不修改权威 DWG，不接入正式 viewer，不改本机服务或生产系统。  
> 文档口径：AutoCAD 2027 通用命令引用 Autodesk 2027 帮助；Architecture 专用流程引用 Autodesk 当前可访问的 2025/2026 官方帮助，安装完成后再以 2027 简体中文界面做一次命令和菜单复核。

> **墙层校正**：逐层 `LAYWALK` 已确认 `S-CURTAIN WALL 幕墙` 是完整 H 型外包络源，两个 `S-S.WALL` 是内部墙面源。下文中的 101 面墙、手工标准 H 和“幕墙默认关闭”均为 v1 历史输入，不能直接作为 v2 最终输入。

> **2026-08-03 执行状态**：Architecture 对照当前被本机 AutoCAD 2027
> 基础启动故障阻断。官方 Architecture、官方“作为 AutoCAD”、
> `/nohardware`、`/safemode` 四条空白启动路径均在未打开 DWG 前约 5 秒进入
> `AutoCAD 错误中断`。因此当前不能把“未生成 Architecture 对照 DWG”解释为
> 4F 几何失败；正式运行继续使用已通过合同与浏览器验收的
> `authority-4f-scene/v3` → Three.js。

## 1. 结论

用户坚持的“在 CAD 副本里手工删除无关图层”是可行的，而且很适合做第一次图层标定，但应把它定义为：

- 人工只确认“哪些图层有用”，不手描墙、不修监控坐标；
- 永远先 `SAVEAS` 成工作副本，只在副本中删除；
- 人工确认结果要沉淀成楼栋级图层白名单，后续楼层由程序自动复用；
- Architecture 负责把已经干净的单线基准转成智能墙、楼板和多层建筑；
- 本地监控系统仍以确定性的墙线 JSON/Three.js 为运行主链。Architecture 是建模验证器和交换格式来源，不是 GLB 运行时。

Architecture 官方支持把 `LINE / ARC / CIRCLE / POLYLINE` 转换成墙，也能在转换后编辑墙属性；它不会自动判断 CAD 中哪一层是墙。[Autodesk：从线条和 3D 对象创建墙](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Architecture/files/GUID-F21A81B7-0E67-4201-BF9E-9DA79BF5FCB7.htm)

## 2. 当前 4F 基线

### 2.1 v2 已确认的图层职责

| 图层 | 几何职责 | v2 处理 |
|---|---|---|
| `S-CURTAIN WALL 幕墙` | 真实 H 型外包络 | 保留主形，简化为一条干净外包络；不逐条挤出面板格和竖梃 |
| `S-S.WALL 墙（原有）` | 原有内部墙面 | 推导简单内墙线 |
| `S-S.WALL 墙（新建）` | 新建内部墙面 | 推导简单内墙线 |
| `W-CENTER LINE 墙体定位中线` | 对齐参照 | 比较和补强，不再是唯一权威源 |
| `WALL` | 零散历史片段 | 默认关闭，只有真实缺口证据才能补入 |

### 2.2 v1 历史产物

| 项目 | 当前结果 |
|---|---:|
| 外轮廓 | 12 段标准正交 H 型 |
| 专用墙体中线原始段 | 107 |
| 清理、合并后的可信中线 | 89 |
| 双线墙面推导补缺 | 13，禁用候选 |
| 首版启用内部墙线 | 89 |
| 外墙线 | 12 |
| 首版启用墙总数 | 101 |
| 统一墙厚 | 200 mm |
| 墙高 | 2.8 m，全墙 |
| 合法玻璃候选 | 19，默认关闭 |
| 已拒绝旧误判 | 43（`F-DRAPERY 窗帘` 被误当玻璃） |
| 监控点 | 73，最大坐标偏移 0.0 mm |

这些数量只描述已经生成的 v1 对照文件。v2 不把复杂原图全量送去建墙，但会先按已标定的三个图层重建简化几何；在新的二维组合图和 3D 通过前，不沿用 101 作为最终墙数。73 个监控点仍放在只读控制数据中，不混入墙文件。

## 3. 推荐主流程

```mermaid
flowchart LR
    A["权威 4F DWG<br/>只读保留"] --> B["WBLOCK 空间隔离<br/>基点 0,0,0"]
    B --> C["LAYWALK 逐层标定<br/>几何 / 材料 / 细节"]
    C --> D["v2 确定性提取程序"]
    D --> E["启用基准线 DXF<br/>数量由新几何计算"]
    D --> L["待定与拒绝报告<br/>不进入启用墙"]
    E --> F["ODA：DXF ↔ DWG"]
    F --> G["Architecture 2027<br/>智能墙 + H 型楼板"]
    G --> H["Architecture 3D 人工验收"]
    G --> I["IFC / 3D DWF / AEC 展开副本"]
    D --> J["墙线 JSON / Three.js<br/>监控系统正式运行"]
    J --> K["园区聚焦、楼层展开、监控点击"]
```

读图重点：人工只做首次图层语义标定；生产时不要求每层重复手工清理，也不把 Architecture 导出文件直接当浏览器运行数据。

## 4. 用户现在只需要做什么

| 用户动作 | 要做 | 不要做 |
|---|---|---|
| 安装 | 已完成；只需参与最终目视验收 | 不再并行启动第二个安装器 |
| 建工作副本 | 已完成 `WBLOCK` 空间隔离，并另存 `T1_4F_WALL_CLEAN_WORKING.dwg` | 不覆盖原图 |
| 标定图层 | 用 `LAYWALK` 逐层和组合查看候选层，记录职责 | 当前不运行 `LAYDEL`，不按肉眼重画墙 |
| 保留坐标 | 保持模型空间原坐标 | 禁止 `MOVE / SCALE / ROTATE / ALIGN` |
| 验收 | 看一次程序生成的蓝/橙分色墙线和 Architecture 3D | 不逐个校准 73 个监控点 |

第一次标定建议保留：

| 层级 | 图层 | 用途 |
|---|---|---|
| 必须 | `S-CURTAIN WALL 幕墙` | H 型外包络权威源；只保留主形 |
| 必须 | `S-S.WALL 墙（原有）`、`S-S.WALL 墙（新建）` | 内部墙面源 |
| 诊断保留 | `W-CENTER LINE 墙体定位中线`、`S-FIN.LINE 装饰完成面` | 对齐、比较和补缺，不单独决定最终墙网 |
| 可选 | `S-WIN 玻璃隔断` | 内部玻璃继续单独候选 |
| 删除 | 门、门套、家具、尺寸、填充、轴网、机电、打印图框等 | 不进入值守 3D |

井道房名可以省略，但包围井道的墙仍是墙，不应因为房间用途而删除墙体中线。

`LAYDEL` 会删除目标层的全部对象，也会修改包含该层对象的块定义，所以只能在副本里使用。[Autodesk 2027：LAYDEL](https://help.autodesk.com/cloudhelp/2027/CHS/AutoCAD-Core/files/GUID-A24D1310-E176-4A1E-943C-47211C07F94A.htm)  
不确定时先用 `QSELECT` 按图层建立选择集检查对象，不要直接删。[Autodesk 2027：QSELECT](https://help.autodesk.com/view/ACD/2027/ENU/?caas=caas%2Fdocumentation%2FACD%2F2014%2FENU%2Ffiles%2FGUID-40893D34-ADBE-406A-8993-9035F2771F1D-htm.html)  
`SAVEAS` 会以新名称保存副本并把新文件设为当前图，原文件不会被本次编辑覆盖。[Autodesk 2027：保存图形](https://help.autodesk.com/cloudhelp/2027/ENU/AutoCAD-LT/files/GUID-5692ECA7-091D-446B-B946-BC8FF893E296.htm)

## 5. Architecture 4F 试验的可执行步骤

本节的墙样式、墙高和清理规则继续有效；其中引用的
`T1_4F_ARCHITECTURE_BASELINES_WORLD.dxf`、101 次建墙和 89+12 数量是 v1
历史文件。必须等 v2 简化基准线生成后再执行，不能直接把旧文件当最终成果。

### 5.1 先建立一个极简墙样式

在“样式管理器 → 建筑对象 → 墙样式”中复制一个最简单的单构件墙样式，命名：

`MON-WALL-200`

固定设置：

| 设置 | 值 | 原因 |
|---|---:|---|
| 构件数 | 1 | 监控值守不需要砖、保温、饰面多层结构 |
| 构件宽度 | 200 mm | 与当前 4F 墙体契约一致 |
| 基线位置 | 构件中心 | 输入线已经是墙体中心线 |
| 材质 | 单一浅色 | 只表达空间关系 |
| 端盖 | 直线 | 不增加施工细节 |

墙样式控制构件、宽度、材料和显示；墙工具还可以预设高度、基线、偏移和清理。[Autodesk：墙样式](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Architecture/files/GUID-A3FDD8B8-4818-4E80-80FC-58755AE0E8C7.htm) [Autodesk：Architecture 工具](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-E9A068D0-1658-45C7-BFB2-A03B6A09B23D.htm)

### 5.2 只建一个首版墙工具

| 工具 | 高度 | 宽度 | 对正 | 偏移 | 默认用途 |
|---|---:|---:|---|---:|---|
| `MON-WALL-FULL` | 2800 mm | 200 mm | Center | 0 | 首版唯一墙体 |

2.8 m 是用户确认的监控展示高度；没有层高表、剖面或 BIM 时不能标成真实建筑高度。`WALLADD` 官方命令支持 Style、Width、Height、Offset、Justify、Match 等参数。[Autodesk：WALLADD](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-DD528447-398B-4EDA-9FD6-29663496C451.htm)

### 5.3 将规范单线转换为智能墙

首选自动步骤：

1. 打开 `T1_4F_ARCHITECTURE_BASELINES_WORLD.dxf`；
2. 加载 `T1_4F_CREATE_AEC_WALLS.lsp`；
3. 运行 `MONBUILD4F`；
4. 命令必须回显 `MON_AEC_HEIGHT_MM=2800` 和 `MON_AEC_WALL_COUNT=101`；
5. 保留原控制线用于端点核对，另存为派生 DWG。

手工回退步骤：

1. 在“设计”工具选项板找到 `MON-WALL-FULL`；
2. 右键墙工具，选择 **Apply Tool Properties to Linework（将工具特性应用到线条）**；
3. 只选择 `MON-INNER-WALL-CAD` 与 `MON-OUTER-WALL-BASELINE` 两层；
4. 第一次转换保留原线条；
5. 禁止选择 `MON-INNER-WALL-SUPPLEMENT` 或 `MON-GLASS-CANDIDATE`。

门洞依靠基准线原有缺口保留，不创建门扇、门框或开门弧。

墙和楼板生成后，将 `T1_4F_ARCHITECTURE_CAMERA_CONTROL_WORLD.dxf` 作为只读外部参照叠加。它只含 73 个精确坐标点和图纸编号标签，不含 IP、国标码等敏感字段；不得转换为墙，也不得并入 IFC/GLB 导出。

### 5.4 墙连接清理

全部墙使用同一清理组 `MON-WALL`。规范化程序已经让应该相交的中心线真正相交，因此首选：

- 自动清理：开；
- 对正线：中心；
- 严格诊断时先设 `0`，用来暴露本应相交却没有相交的中心线；
- 正常显示若仍需容差，先用半墙厚 `100 mm`，最大不超过一墙厚 `200 mm`；
- 不继续扩大清理半径去“修补”错误几何；墙段长度必须大于清理半径。

这里的 `0` 是本项目的严格诊断值，不是 Autodesk 的通用推荐值。Autodesk 说明：半径为 0 时，对正线必须真正接触；一般清理建议是半墙厚到一墙厚，并且墙段要长于清理半径。[Autodesk：单墙清理设置](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Architecture/files/GUID-B340E45B-55A4-4B87-9FAB-A600E1AD02EF.htm) [Autodesk：成功清理墙的原则](https://help.autodesk.com/cloudhelp/2019/ENU/AutoCAD-Architecture/files/GUID-D607C907-C06F-4CB7-A836-4C3874C4FCC1.htm)

当前墙宽为 200 mm，正常门洞下限为 550 mm；即使门洞两端都使用 200 mm 清理圆，总影响范围也小于门洞下限。但仍以视觉和门洞数量回归为准，不能只凭算术推断。

### 5.5 从 H 型闭合多段线创建楼板

建立单构件楼板样式 `MON-SLAB-150`：

- 厚度：150 mm，试验值；
- 坡度：0；
- 边缘：普通直边；
- 材质：半透明或浅色；
- 楼板顶面放在本层标高，墙从同一标高向上生长。

操作：

1. 使用程序输出的 12 点闭合 H 型多段线；
2. 右键楼板工具，选择 **Apply Tool Properties to Linework and Walls**；
3. 选择该闭合多段线；
4. 选择 Direct；
5. 选择 Top 对正；
6. 第一次保留原多段线用于核对。

Autodesk 官方说明闭合多段线可直接转换成一块楼板，转换时可以选择 Direct/Projected 与 Top/Center/Bottom 对正。[Autodesk：从多段线创建楼板](https://help.autodesk.com/cloudhelp/2022/ENU/AutoCAD-Architecture/files/GUID-4BF76D05-76A8-408A-9927-55010AB0C4F0.htm)  
楼板样式可以统一控制厚度、构件、材料和显示。[Autodesk：楼板与屋面板样式](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-Architecture/files/GUID-D227EF40-B1FC-46FD-9363-C4A4DD1006EA.htm)

## 6. 多楼层：何时使用 Project Navigator

4F 单层试验阶段不要先建立复杂项目结构。4F 验收通过后，再创建一个 1号楼 Architecture Project：

1. 在 Project Navigator 的 Project 页建立楼层，填写楼层标高和层高；
2. 每层建立一个 Construct，并分配到对应 Level；
3. 每层墙和楼板保留同一世界 XY 坐标，仅由楼层标高控制 Z；
4. 建一个全楼 3D View 引用各层 Constructs，专供整楼核对；
5. 浏览器运行时仍按楼层分别加载，便于点击楼层、拉开和释放资源。

Construct 是项目中的基础 DWG，并由配套 XML 保存项目、楼层和分区关系；不要在资源管理器里改名、移动或删除 Project Navigator 文件。[Autodesk：Project Navigator](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-BDA8F9DF-B9C2-4014-B783-E12C9CAC90CD.htm) [Autodesk：Constructs](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-24051115-1562-42B1-B617-B2A54F61061F.htm)

只有墙体布局绝对相同的楼层才共享一个 Element；监控点、房名或墙体不同的楼层仍使用独立 Construct。Autodesk 支持复制楼层和 Constructs，也明确指出普通复制后每层需要分别修改。[Autodesk：Levels](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Architecture/files/GUID-67BE542D-88D2-47B4-9C1E-3DF3A5D6BDF6.htm)

## 7. 自动化路线

| 阶段 | 方法 | 适用性 | 限制 |
|---|---|---|---|
| P0 | 人工删层 + 工具选项板转换 | 最快验证 Architecture 效果 | 仍需一次选择和点击 |
| P1 | Python/ODA 生成规范 DXF/DWG + AutoLISP 调用 `WALLADD/AECWALLADD` | 推荐；按 89+12 条端点确定性建墙 | 需要在 2027 中文版实测命令提示顺序 |
| P1.5 | 用户自定义 Command Tool | 可把 Architecture 命令、AutoLISP 或 `.scr` 包装成一个按钮 | 命令序列依赖当前状态，不宜承担复杂判定 |
| P2 | Windows Managed .NET / ObjectARX 插件 | 适合批量项目、事务、日志和对象属性 | 开发与版本维护成本最高，P0 不需要 |

Architecture 官方允许用户命令工具执行 AutoCAD/Architecture 命令、AutoLISP、VBA 和脚本。[Autodesk：用户自定义命令工具](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-6AD502DC-267A-4FB5-8347-6254B3C4615F.htm)  
AutoCAD 2027 Windows 官方支持 AutoLISP、ObjectARX、Managed .NET、ActiveX 和 VBA。[Autodesk 2027：支持的编程接口](https://help.autodesk.com/cloudhelp/2027/ENU/AutoCAD-Customization/files/GUID-E6429154-36DF-4D84-8ABC-9FCA15B66158.htm)

推荐先做 P1 AutoLISP，而不是立即开发 .NET 插件。AutoLISP 只读取规范输出层上的线段端点，逐条调用建墙命令；图层分类、补缺和门洞判断继续由现有 Python 回归测试负责。自定义程序必须放在 `TRUSTEDPATHS` 中，避免被 `SECURELOAD` 拒绝。

P1 的第一版已生成：

- `build_architecture_wall_lisp.py` 从控制 DXF 读取端点；
- `T1_4F_CREATE_AEC_WALLS.lsp` 固定生成 12 段外墙和 89 段 CAD 内墙；
- 墙宽 `200 mm`、中心对正；`MONBUILD4F` 只生成用户确认的 `2800 mm` 全高墙；
- 外墙和可信内墙分别写入两个 AEC 结果层；
- 13 段补线与 19 段玻璃只存在于独立禁用候选 DXF；
- 源线保留，不覆盖权威 DWG。

生成器已通过 Python 语法、101 次建墙调用、DXF 端点逐项一致和世界坐标回归。最终是否能直接执行，仍以 AutoCAD Architecture 2027 简体中文版实际命令行回显和生成的 AEC 对象计数为准，不能用脚本生成成功替代运行验收。

### 7.1 不同楼层图层名不一致时怎样自动化

不把某一个中文层名硬编码成全园区唯一真理。首次人工删层后，程序建立“语义图层登记表”：

| 语义 | 已确认别名 | 自动动作 |
|---|---|---|
| `outer_envelope_source` | `S-CURTAIN WALL 幕墙` 等 | 提取连续主外包络，过滤幕墙细格 |
| `wall_faces_source` | `S-S.WALL` 等 | 推导简单内墙线 |
| `wall_center_reference` | `W-CENTER LINE 墙体定位中线` 等 | 对齐、比较和漏墙诊断 |
| `glass_reference` | `S-WIN` 等 | 内部玻璃独立保存，默认关闭 |
| `door_exclude` | 门、门扇、门框、门套等 | 不建 3D 对象，只保留墙线缺口 |
| `furniture_exclude` | 家具、桌椅、柜体、洁具等 | 删除 |

自动匹配顺序固定为：

1. 已确认的完整层名精确匹配；
2. 大小写、全半角、空格和标点归一化后匹配；
3. 同一图纸家族的别名匹配；
4. 未匹配图层只生成候选报告，不自动删除、不自动建墙；
5. 用户只确认第一次出现的未知别名，确认结果写回登记表。

精确匹配优先于所有提示规则。`F-DRAPERY 窗帘` 已被明确映射为排除项；不得再因名称包含“窗”而归类成玻璃。旧关键词规则产生的 62 段玻璃候选已拆分为 19 段合法候选与 43 段已拒绝误判。

此前 1号楼 1F 与 4F 只读盘点已确认 112 个公共图层，`W-CENTER LINE`、`S-S.WALL`、`S-FIN.LINE`、`S-WIN`、`S-CURTAIN WALL` 及门类核心层名称一致。因此 1号楼可以先按同一图纸家族复用，遇到未知层再增量确认，不要求每层从零手工删一次。

对象类型、线长、线色和空间分布只能用于提示“可能是什么”，不能绕过人工确认直接删除；这样既保留自动化效率，也避免换楼栋时把命名相似的设备线误当成墙。

## 8. 导出到本地 Three.js / GLB 的现实边界

| 路径 | 能保留什么 | 主要限制 | 本项目定位 |
|---|---|---|---|
| IFC | 墙、楼板、楼层等 BIM 语义 | 只导出当前活动图；显示配置决定几何；关闭/冻结图层不等于不导出；不是 GLB | 交换和归档候选 |
| 3D DWF/DWFx | 3D 模型，可选对象和属性集 | Autodesk 发布/查看格式；不是 Three.js/GLB | Architecture 侧验收 |
| `AECEXPORTTOAUTOCAD` / `EXPORTTOAUTOCAD` | 把 AEC 对象展开成 AutoCAD 基本对象 | 永久失去 AEC 智能；可能产生大量 primitives，影响性能 | 只在导出副本测试 |
| ACIS SAT / STL | 3D 实体或三角网格 | 墙/楼层/监控语义不足；仍需外部转换到 GLB | 仅几何备选 |
| ODA File Converter | DWG/DXF 版本与类型转换、可审计 | 不识别 2D 墙、不生成 Architecture 智能墙、不输出 GLB | DWG↔DXF 基础设施 |
| 现有墙线 JSON → Three.js | 来源、楼层、墙线、房名和监控坐标均可控 | 需要我们维护简单挤出逻辑 | **正式运行推荐** |

IFC 导出会使用当前显示配置决定图形信息，而且通常可显示的对象即使图层被冻结或关闭仍可能导出；因此用户若选择 IFC 路线，必须在导出副本中真正删除无关对象，不能只关层。[Autodesk：导出 IFC](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-4E70F535-6258-49D8-BCBA-041CBE6C0134.htm)

3D DWF 可选择整个模型或选定模型空间对象，并可带属性集。[Autodesk：发布 3D DWF/DWFx](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Architecture/files/GUID-0BF9E315-C874-4587-901F-6CC4CAC6D573.htm)

`AECEXPORTTOAUTOCAD` 会创建不影响原图的新文件，但所有 AEC 对象会展开成基本对象，且复杂模型可能产生大量 primitive 对象；重新打开不能恢复智能对象。[Autodesk：导出到 AutoCAD](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-Architecture/files/GUID-A007AC42-9011-4CED-873F-1660492A03E5.htm)

AutoCAD 2027 官方 `EXPORT` 列出的 3D 路径包括 3D DWF/DWFx、ACIS SAT、IGES 和 STL，没有直接 GLB/glTF 输出。[Autodesk 2027：EXPORT](https://help.autodesk.com/cloudhelp/2027/ENU/AutoCAD-Core/files/GUID-A72DB257-3410-4792-B548-6B9FC1DED72B.htm)

ODA File Converter 官方定位仅是不同版本 DWG/DXF 的批量加载、审计和另存，不是 2D→BIM 或 GLB 转换器。[ODA File Converter](https://www.opendesign.com/cn/guestfiles/oda_file_converter)

本项目已于 2026-07-30 实测 `控制 DXF → ACAD2018 DWG → ACAD2018 DXF`。两段转换均正常退出。2026-07-31 当前首版回读合同进一步固定为 12 条外墙、89 条 CAD 内墙和闭合 H 型楼板边界；13 条补线、19 条合法玻璃及 73 个监控坐标分别放在只读控制文件，监控坐标偏移 `0.0 mm`。ODA 只承担格式桥接，不承担墙语义识别。

因此生产建议是：

1. 保持 `standards/T1/4F/wall_geometry.json` 为批准墙几何，运行时读取 `runtime/T1_4F_monitor_runtime.json`；
2. Three.js 按墙中心线、统一厚度和显示高度生成简单长方体墙；
3. 每层独立对象组，楼层展开时只改变组的 Z 偏移；
4. 需要 GLB 时，从同一份确定性数据另行打包 GLB，而不是从 Architecture 反向猜回墙和监控坐标；
5. Architecture 输出只用于人眼验真、IFC 交换和第三方建模协作。

## 9. 4F v2 试验验收条件

Architecture 方案只有同时满足以下条件才算通过：

1. 外包络来自 `S-CURTAIN WALL 幕墙` 的连续主形，不来自凸包、凹包或手工覆盖；
2. 内墙来自两个 `S-S.WALL` 层，`W-CENTER LINE` 仅作对齐和漏墙比较；
3. 三层组合图先通过，最终墙数由 v2 自动几何重新计算，不预设为 101；
4. Architecture 中所有启用墙高度固定为 2.8 m，XY 不改变；
5. 墙统一 200 mm，中心对正，门洞未被清理半径封死；
6. H 型外包络没有幕墙面板格、竖梃、小台阶或短毛刺；
7. 门扇、家具、洁具和井道名称不进入启用墙；
8. 73 个监控坐标与原值最大偏移仍为 `0.0 mm`；
9. 俯视和等轴测中，房名仍直接读取原 CAD，不由 Architecture 副本重新猜；
10. 导出副本与原始 DWG 文件哈希/时间不混淆，原图始终可恢复；
11. IFC、3D DWF、AEC 展开三条路径各做一次对象数、文件大小和视觉核对后，再决定是否保留；
12. 正式网页仍以 Three.js 简化几何验收园区聚焦、楼层展开和监控点击。

## 10. 决策

- **接受用户手工删层方案**，但只做一次楼栋/图纸家族的图层标定。
- **不要求用户手描墙**；外包络由程序从已标定幕墙主形简化，内墙由已标定墙面层推导。
- **先试 Architecture 智能墙与楼板，不先做 Project Navigator 全楼工程**。
- **不把 Architecture 当直接 GLB 生成器**；正式值守运行继续走确定性墙线 JSON → Three.js。
- Architecture 修复前不再做无差别启动重试；修复后只用空白启动验收通过的
  同一环境读取 v3 规范墙线做对照，不在原始复杂 CAD 上直接全选建墙。

## 11. Scrapling 实抓复核

2026-07-30 使用本机 Scrapling 0.4.8 对 11 个 Autodesk Help 官方页面做了 `--ai-targeted` 正文抓取，全部返回 HTTP 200。缓存和 SHA-256 清单位于 `scrapling-cache/README.md`。

实抓正文进一步确认：

- 线、弧、圆和多段线都可转换为墙，第一次可保留原线条；
- 3D 实体转墙必须使用单构件墙样式；
- `WALLADD` 的 Width、Height、Justify、Offset 等参数可承担后续脚本自动化；
- 清理半径 0 只适用于对正线真正接触的严格模式；通常建议半墙厚到一墙厚；
- 闭合 H 型多段线可用 Direct + Top 方式生成一块楼板；
- IFC 不会因为简单关层/冻结就排除通常可显示的对象，因此用户手工删层对 IFC 导出副本确实有价值；
- `EXPORTTOAUTOCAD` 会把智能 AEC 对象永久展开为基础图元，只能作为派生副本。
