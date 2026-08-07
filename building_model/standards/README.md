# 监控 3D 楼层金标准

本目录保存已经确认的视觉标准、CAD 语义映射、墙体几何合同和验收结果。它们是自动化流水线的输入/基准，不是临时试验输出。

```mermaid
flowchart LR
    A["权威源：CAD DWG"] --> B["解析层：semantic_mapping.json"]
    A --> C["解析层：wall_geometry.json"]
    B --> D["运行主数据：JSON"]
    C --> D
    D --> E["应用：Three.js 监控系统"]
    E -. "只读比对" .-> F["验证：AutoCAD Architecture"]
```

读图重点：DWG 永远是事实源；两个解析 JSON 把“图层含义”和“可挤出的墙线”分开；Three.js 只读取运行 JSON；Architecture 只负责验证，不把人工修改反写成权威几何。

## 目录约定

- `visual/`：跨楼层共用的视觉金标准。
- `schemas/`：机器可验证的数据格式。
- `CAD到监控3D全流程SOP.md`：从权威 DWG、单轴墙、门、房名和摄像机到 Three.js 与非破坏审查的完整流程。
- `CAD墙体图层标定SOP.md`：跨楼栋复用的首次墙层标定流程。
- `<楼栋代号>/<楼层>/source-manifest.json`：外部权威文件的绝对路径、大小与哈希，不复制大型 DWG。
- `<楼栋代号>/<楼层>/wall_layer_calibration.<版本>.json`：逐层目视证据、几何/材料/细节三类职责和下一步验收状态；它本身不自动成为运行标准。
- `<楼栋代号>/<楼层>/semantic_mapping.json`：CAD 图层到监控语义的明确映射。
- `<楼栋代号>/<楼层>/wall_geometry.json`：已批准的墙体几何、禁用候选与坐标变换。
- `<楼栋代号>/<楼层>/acceptance.json`：生成与验收证据。

## 版本规则

1. `status=approved` 的标准不可原地改含义；需要调整时创建新版本并在 `manifest.json` 中切换。
2. 外部 DWG 只读，任何清理、转换、挤出都写入派生副本。
3. 禁用候选不得进入运行主数据或 Architecture 首版墙体。
4. 摄像机位置必须沿用 CAD/台账坐标，禁止人工拖点校准。
5. 视觉金标准原路径 `style_T4_3F.png` 已由本目录的 `visual/style_T4_3F.png` 取代。
6. 人工标定记录必须先完成“单层观察 → 候选层组合 → 自动几何 → 3D”四级验收，才能生成并批准新的 `semantic_mapping`；标定中的候选不得提前切换 manifest。
