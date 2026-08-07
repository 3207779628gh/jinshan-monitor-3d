# 1号楼 4F 权威 DWG 全新重建原型

本目录是隔离的、可丢弃的 3D 验收原型，用来回答：

> 不读取此前任何轮廓、DXF、JSON、GLB、PNG 或 HTML，能否只从原始建筑 DWG 与原始安防 DWG，自动生成 1号楼 4F 的简化 H 型外轮廓、2.8 米全墙、CAD 房间名和摄像机点位？

## 唯一权威输入

- 建筑：`C:\Users\32077\Desktop\楼栋文件包\1楼\06-T1-4F-P-01~T1-4F-P-10 K-T1楼 四层平面图.dwg`
- 安防：`C:\Users\32077\Desktop\楼栋文件包\1楼\2-secu-安防平面-T1.dwg`

旧轮廓、旧 DXF/JSON/GLB、旧页面，以及 `T1_4F_TARGET_PLAN_RAW.dwg`、`T1_4F_WALL_CLEAN_WORKING.dwg` 均不作为输入。

## 数据链

```mermaid
flowchart LR
  A["原始建筑 DWG"] --> B["全新递归实体抽取"]
  C["原始安防 DWG"] --> D["编号与摄像机符号抽取"]
  B --> E["幕墙主轴生成简单 H 轮廓"]
  B --> F["跨图层双线归并为单轴墙"]
  B --> L["已知门块聚类<br/>插入点距墙 ≤ 250 mm<br/>证据门与待核门分流"]
  B --> G["读取 CAD 房间/区域文字"]
  D --> H["匈牙利算法一一匹配 73 个编号"]
  G --> I["相同文字锚点自动坐标配准"]
  H --> I
  E --> J["authority_4f_scene.json"]
  F --> J
  L --> J
  I --> J
  J --> K["隔离 Three.js 3D 验收页"]
  K -. "可撤销单击删墙/恢复" .-> M["浏览器审查覆盖 JSON"]
```

## 当前结果

- H 型外轮廓：12 段正交直线，由原建筑图幕墙主轴推导，不使用凸包/凹包。
- 全墙高度：2.8 米。
- 场景合同：`authority-4f-scene/v3`。
- 墙线：234 面逻辑单轴墙，其中外轮廓 12 面、内墙 222 面；跨图层疑似双墙归并后为 0。
- 拓扑清理：从 795 组闭合多段线中保留 67 组墙轴，拒绝 728 组非墙形状，
  删除 145 条闭合轮廓端帽；短悬空毛刺由 18 条降为 0。
- 运行渲染：每面逻辑墙只生成一张零厚度竖直平面，不再用有厚度盒子显示两层边。
- CAD 已验门：20 个，全部来自已知 `F-DOOR` 主块家族，插入锚点必须在
  250 mm 内绑定唯一真实墙轴；3D 中固定显示为关闭状态。
- 待核门候选：29 个，只显示红色审查标记，不切墙、不生成门、不改变通行关系。
  这条规则专门防止把附近任意墙线“吸附”为不存在的门。
- 每个门候选均保留图层、句柄、块名、插入点、包围盒和旋转等原始证据。
- 门高 `2.10 m` 是当前监控画面的显示标准，不是二维 CAD 中读出的真实高度；
  已通过 `height_source` 明确标注，不再宣称为 CAD 精确尺寸。
- CAD 房间/区域名称：50 个；井道、交换机房和家具说明已排除。
- 摄像机：73 个图纸编号，73/73 落在 H 型建筑内。
- 身份边界：全部保持 `gb=""`、`state="unknown"`、`draft=true`，不伪造视频流身份。
- 两份 DWG 配准：使用两个独立同名文字锚点，最大残差小于 `0.001 mm`。
- 两份权威 DWG 均已记录并复核 SHA-256；三份全新抽取 TSV 的哈希和
  `#COMPLETE` 结束标记也纳入合同测试。
- 墙体人工审查：默认开启“单击即删”，支持撤销、单条恢复、全部恢复和导出
  JSON；只写浏览器本地覆盖，不修改 CAD 或场景主数据。
- 视角平移：点击“平移”后，按住鼠标左键拖动画面；再次点击或按 `Esc` 退出。
  平移与删墙互斥，避免拖动画面时误删墙。
- 浏览器实测：A/B/C 三个方案均为单 Canvas、控制台无 error/warn；平移、
  单击删墙、撤销和恢复全部均通过，恢复后的删墙计数为 0。

## Architecture 对照状态

2026-08-03 的原生 Architecture 对照被本机 AutoCAD 2027 基础启动故障阻断：
官方 Architecture 快捷方式、官方“作为 AutoCAD”快捷方式，以及
`/nohardware`、`/safemode` 四种空白启动均在未打开 DWG 前约 5 秒进入
`AutoCAD 错误中断`，COM 文档集合也未建立。

这已经排除 4F DWG、建墙 LISP、显卡路径和可执行扩展作为本轮直接原因。它只
阻断 Architecture 人眼对照，不阻断正式的“规范化 JSON → Three.js”主链。
诊断矩阵见
`architecture-comparison/results/startup-diagnostic-20260803.md`。

## 手机扫描数字孪生扩展状态

截至 2026-08-05，已经完成“手机扫描如何落入 CAD 坐标系”的技术调研，但
尚未执行 4F 实拍样板：

- 当前 `authority-4f-scene/v3` 继续作为绝对坐标、墙体拓扑、房名和 73 个
  摄像机点位的权威基线。
- LingBot-Map、RoomPlan 或其他手机重建输出只作为现场外观和 as-built
  几何证据，不能直接覆盖 CAD 墙、门或摄像机坐标。
- 首次扫描拟采用“楼栋/楼层候选 + 墙面几何全局配准 + 房名语义消歧 +
  ICP 精配准”的路线，输出一个独立、可审计的
  `scan_to_cad_transform.json`。
- 扫描结果存在对称区域、180° 反向或尺度不确定时必须拒绝静默发布，并回退
  到一次起点/朝向确认或固定锚点。
- 本工作树尚无 4F 手机视频推理产物、扫描点云、CAD 配准矩阵、视觉参考地图
  或正式 viewer 集成；这些不得写成“已完成”。

完整流程、验收字段、技术边界和来源见：

`building_model\standards\手机扫描数字孪生与CAD配准SOP.md`

## 一条命令启动

在项目根执行：

```powershell
python -m http.server 18120 --bind 127.0.0.1 --directory "building_model\research\4f-authority-rebuild"
```

打开：

- `http://127.0.0.1:18120/viewer/`
- `?variant=A`：监控定位
- `?variant=B`：俯视空间总览
- `?variant=C`：源数据定位校核

本轮最终验收入口：

`http://127.0.0.1:18120/viewer/?variant=B&v=20260803-verified-door-topology-v7`

### 网页操作

- **平移视角**：点击“平移”，按住鼠标左键拖动；再次点击“平移”或按
  `Esc` 返回普通旋转视角。
- **直接删墙**：点击“删墙”，保持“单击即删”勾选，然后直接单击墙体。
- **防误删**：可立即点击“撤销上一步”或按 `Ctrl+Z`；也可单条恢复或
  “恢复全部”。
- **保存审查结果**：刷新后本机草稿仍保留；需要交接时导出审查 JSON。草稿
  只存在浏览器 `localStorage`，不会改写 DWG 或
  `output\authority_4f_scene.json`。

## 重建与校验

```powershell
python "building_model\research\4f-authority-rebuild\build_authority_4f.py"
python "building_model\research\4f-authority-rebuild\test_authority_4f_contract.py"
```

`output\authority_4f_alignment_qa.png` 是二维配准校验图；`output\authority_4f_scene.json` 是本原型唯一运行数据。
`output\browser-qa-variant-b-v7.png` 是本轮真实浏览器验收截图。
当前合同套件共 `13` 项。

通用流程见：

`building_model\standards\CAD到监控3D全流程SOP.md`
