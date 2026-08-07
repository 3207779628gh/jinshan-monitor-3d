# 2、5、8、9 号楼多楼层权威来源 3D 批量验收

本任务按 1 号楼样板的 SOP 扩展，生成 30 个楼层场景：

| 楼栋 | 楼层范围 | 来源状态 |
|---|---|---|
| 2 号楼（T4） | 1F、2F、夹层、3F、4F、屋面 | 建筑 + 安防双源预览 |
| 5 号楼（P1） | 1F–5F | 建筑 + 安防双源预览；2F 建筑源标记 recover |
| 8 号楼（T6） | 1F–15F | 建筑 + 安防双源预览；1F 标记 XREF 缺失 |
| 9 号楼（T3） | 1F、2F、3F、屋面 | 仅安防图草模，等待独立建筑 CAD |

## 运行

```powershell
& 'C:\Users\32077\AppData\Local\Python\pythoncore-3.14-64\python.exe' `
  'building_model\research\multi-building-authority-rebuild\build_multibuilding.py'

& 'C:\Users\32077\AppData\Local\Python\pythoncore-3.14-64\python.exe' `
  'building_model\research\multi-building-authority-rebuild\test_multibuilding_contract.py'
```

浏览器验收页：

`/building_model/research/multi-building-authority-rebuild/viewer/?scene=B2_T4_1F`

楼栋和楼层按钮由 `output/manifest.json` 自动生成；墙体删除只保存在当前浏览器的本层 localStorage，可一键恢复。门不进入运行几何，门位按连续墙处理。

## 几何边界

本批次使用“权威 CAD 渲染底图 → 长水平/垂直轴 → 合并双线 → 拒绝短毛刺”的确定性预览方法，并从 `*_meta.json` 恢复各图纸的毫米画布尺寸。它解决了墙体、区域名和相机坐标的同空间展示，但仍是中间预览产物，不是最终金标准矢量墙体：AutoCAD Architecture 的代理墙对象尚未全部直接解析。

9 号楼没有独立建筑/装修 DWG，因此只能展示安防图派生的草模，不能宣称建筑墙线已验收。若要升级为 `authority_ready`，需要工程部门提供 T3 对应楼层的建筑或装修 CAD。

## 验收重点

- 所有场景墙高固定 2.8 m，运行门数量固定为 0。
- 摄像机坐标直接来自现有安防派生 JSON，不手动平移、缩放或旋转。
- `B9_T3_*` 必须保持 `security_only_draft`。
- `B8_T6_1F` 的 XREF 缺失只作为质量标记，不隐藏事实。
- 任何升级墙体算法的改动，都必须同时更新源记录、合同测试和 QA PNG。
