# 1号楼多楼层权威 CAD 重建

本目录把已经在 4F 验证过的确定性路线参数化，用于生成 1F、4F、5F，并继续扩展
到其他楼层。正式输入始终是权威建筑 CAD 与安防 CAD；历史 PNG、旧 JSON、旧
GLB 和手工摆放坐标均禁止作为生产输入。

## 当前显示合同

- 墙高固定为 `2.8 m`，浏览器只显示一张竖直墙面，不显示双线墙皮。
- **运行结果完全没有门**：不画门扇、不画门框、不画门弧、不保留门洞，也不
  画待核门标记。
- CAD 门块只作为“这里存在门洞”的只读证据。生成器用它寻找同轴墙段之间的
  小缺口，然后补成连续墙；门对象不会进入运行 JSON。
- 摄像机以安防 CAD 的图块插入点为坐标，文字编号只参与全局最小代价配对；
  不允许人工移动、缩放或旋转点位。
- 房间名直接读 CAD。5F 来自模型空间；1F 的房间字实际画在 `PLAN` 布局，
  因此通过指定视口的比例、目标点和视图中心反算回模型坐标。

## 一键生成

```powershell
python building_model\research\t1-multifloor-authority-rebuild\build_t1_multifloor.py --all
python building_model\research\t1-multifloor-authority-rebuild\test_t1_multifloor_contract.py
```

DWG 由项目内已验收的 ODA 便携运行时自动转为临时 DXF；大体积临时 DXF 不
进入项目目录。每个楼层的范围、文字来源和相机数量只放在
`floor-configs/T1_*.json`，算法本身不写死楼层。

## 产物

- `output/T1_1F_scene.json`
- `output/T1_4F_scene.json`
- `output/T1_5F_scene.json`
- `output/T1_1F_qa.png`
- `output/T1_4F_qa.png`
- `output/T1_5F_qa.png`
- `source-cache/manifest.json`：源文件、临时转换物和哈希记录
- `viewer/`：同一查看器通过 `?floor=1F` / `?floor=4F` / `?floor=5F` 切换

## 扩楼层方法

1. 复制一份楼层配置，只改权威建筑图路径、建筑/安防范围和预期相机数。
2. 若房间字在模型空间，选 `model_space`；若在布局，填布局名与视口句柄。
3. 运行生成和合同测试。任何相机出 H 形、编号不唯一、短毛刺不为零或闭墙
   失败都会使构建失败，不能用手工挪点掩盖。
