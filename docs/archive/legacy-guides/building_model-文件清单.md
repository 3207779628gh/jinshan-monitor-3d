# 武汉金山软件园监控可视化 — 全量文件清单 (File Manifest)

> 🏠 **2026-06-30 项目已整体迁入 `C:\监控管理max-shell\`(唯一工作根),原 `C:\chat_code\code_1\_building_model` 已清空退役。** 本文档内所有路径已同步更新;新对话先读根目录 `CLAUDE.md`。


> 单一索引,所有原始图纸/数据/脚本/凭据/工具的**绝对路径 + 用途**,方便找。
> 最后更新 2026-06-25。流水线细节见同目录 `项目交接文档.md`。

---

## 0. 一眼导航

| 项 | 路径 |
|---|---|
| 项目根 | `C:\监控管理max-shell\building_model\` |
| 成品入口 | `serve_live.py` 启动 → 浏览器开 `http://127.0.0.1:8090/`(或 `/viewer.html`) |
| 接手文档 | `C:\监控管理max-shell\building_model\项目交接文档.md`(目标/架构/流水线/坑/进度) |
| 本清单 | `C:\监控管理max-shell\building_model\文件清单.md` |

---

## ★ 0.5 关键映射:建筑塔楼名 ≠ 监控楼栋号(踩过的坑,务必先看)

- **园区建筑塔楼名**(图纸用):`P1 / T1 / T3 / T4 / T6` + `地下` + `室外`
- **监控台账 / 宇视平台楼栋号**(国标码/取流用):`1# / 2# / 5# / 8# / 9#食堂` + `地下(D#)` + `室外(0#/O#)`
- **两套编号不是同号!** 已确证 **T1 = 1#、T6 = 8#**。其余 `T3/T4/P1` 对应 `2#/5#/9#` 里的某个,**不能想当然按数字对**(我曾错搜"6#"→搜不到,以为 T6 无数据,实则 **T6=8#**)。
- **T6 = 8#(2026-06-25 已解决并完成接入)**:判别法 = `2-secu-安防平面-T6.dwg` 点位编号(`<楼层>-<类型>-<序号>`,如 `14F-BQ-05`,不带楼栋前缀)→ 台账哪个 sheet 含 `14F/15F/夹层` 高层点位,哪个就是它(T6 带夹层到 15F 的公寓/酒店塔 → 命中 `8#`)。**T6 五层(1F/2F/3-13F标准层/14F/15F)已做完并接入 viewer:真平面 + 真点位(81个,国标码桥到8#)+ 实时视频(实测出真RTSP)。** 做法见 `_t6_recipe.md`;3-13F/14F 是核心筒/设备层,安防图无整层外墙,按"禁合成"只渲核心筒。
- **平台实测**(`unisee_all.py`):全园区 **2003 个相机**,楼栋 `0/1/2/5/8/9#` + `D#`(地下 597)。点位类型缩写:`BQ`=半球, `QJ`=枪机, `YY`=楼梯间, `QX`=电梯/枪型, `WD`=屋顶。

---

## 1. 原始图纸 — 主图纸包(智能化弱电竣工图,含全部楼栋)★点位源

**根目录**:`C:\Users\32077\Desktop\金山一期11号地块 智能化竣工图纸 2025\`

每栋楼一个子文件夹,每个子文件夹固定 4~5 张图:
- **`2-secu-安防平面-X.dwg`** = ★**摄像头点位图**(层 `01监控`=半球/枪机符号、`01监控点编号`=点位编号文字、`01门禁`=门禁)——**这是落点位的坐标源**
- `1-comm-AP-X.dwg` / `1-comm-布线平面-X.dwg` = 无线AP / 综合布线
- `3-bas-楼控+能源管理平面-X.dwg` = 楼宇自控
- `5-rcu-酒店平面-X.dwg` = 酒店客控(仅 T4 / T6 有 → T4/T6 是酒店/公寓塔)

**各楼栋安防点位图绝对路径**(在上面根目录下):

| 建筑 | 安防点位图 | 备注 |
|---|---|---|
| P1 | `…\P1图纸\2-secu-安防平面-P1.dwg` | |
| T1 | `…\T1图纸\2-secu-安防平面-T1.dwg` | =监控 1#,已落地 |
| T3 | `…\T3图纸\2-secu-安防平面-T3.dwg` | |
| T4 | `…\T4图纸\2-secu-安防平面-T4.dwg` | 酒店塔 |
| **T6** | `…\T6图纸\2-secu-安防平面-T6.dwg` | **151 监控 + 137 门禁**,酒店塔(1F/2F/3-13F/14F/15F/夹层) |
| 地下 | `…\地下室图纸\2-secu-安防平面-D.dwg` | |
| 室外 | `…\室外图纸\2-secu-安防平面-室外.dwg` | |

**顶层系统图**(同根目录):`系统图-3-安防系统图-金山.dwg`、`系统图-2-内外网系统图.dwg`、`系统图-3-设备网-金山.dwg`、`系统图-4-楼控+能源管理系统图.dwg`、`0-sys-park-停车系统图（金山）.dwg`、`图纸目录.dwg`、`封面.dwg`。
> ⚠️ T6图纸内另有 `2-secu-安防平面-T1_recover(1~3).dwg` 等是崩溃恢复副本,别用,用主文件。

---

## 2. 建筑 / 精装平面图(楼层墙体 + 房间名,渲底图用)

| 楼栋/层 | 路径 | 备注 |
|---|---|---|
| T1 精装 1F/4F/5F | `C:\Users\32077\Desktop\精装平面图\03-T1-1F…dwg` / `06-T1-4F…dwg` / `07-T1-5F…dwg` | 另一份在 `楼栋文件包\`、`一号楼文件包\` |
| **T6 总平底图** 1F | `C:\监控管理max-shell\building_model\_dwg_t6_in\T6_1F.dwg`(工作副本) | 原文件用户从 Desktop 提供后已挪走 |
| T6 2F | `…\_dwg_t6_in\T6_2F.dwg` | |
| T6 3-13F(标准层) | `…\_dwg_t6_in\T6_3-13F.dwg` | 一张代表 3~13 层 |
| T6 14F | `…\_dwg_t6_in\T6_14F.dwg` | |
| T6 15F | `…\_dwg_t6_in\T6_15F.dwg` | |
| T6 已转 DXF | `C:\监控管理max-shell\building_model\_dwg_t6_out\T6_*.dxf` + `T6_secu.dxf` | ODA 转好,直接用 |

> T6 总平底图含图层:`AR_CURTAIN WALL 幕墙`(外墙)、`AR_WALL 建筑墙`、`FF_DIM 墙体定位`、房间名文字层、以及一个**空的** `002A视频监控设备层`(占位,无符号 → 点位仍须从安防图 T6_secu 抽)。

---

## 3. 台账(国标码 / IP / 弱电编号 —— 点位 ↔ 实时视频的桥)★

- **主**:`C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx`
- **副**:`C:\Users\32077\Desktop\楼栋文件包\武汉金山软件园监控信息表202501-V1.xlsx`
- **Sheet**:`1# / 2# / 5# / 8# / 9#食堂 / 地下 / 室外 / 点位清单 / 服务器 / 地址规划`
- **桥接列**:`弱电编号`(或 `施工点位编号`)= 安防图点位编号 → 同行 `国标编码` 列 = go2rtc 取流用国标码;另有 `位置标签`(含楼栋前缀如 `5#14F-BQ-01`)、`IP地址`。

---

## 4. viewer 成品(React 三栏 VMS 监控墙,2026-06-24 改版)

**根目录**:`C:\监控管理max-shell\building_model\zip\`

| 文件 | 用途 |
|---|---|
| `viewer.html` | 入口。⚠️**标题必须纯 ASCII**(预览面板会用非UTF-8重存,中文会毁掉`</title>`致页面失效) |
| `wall.jsx` | 三栏 App 全部组件(树/真平面/视频墙/回放面板/LiveFeed) |
| `wall.css` | 浅色工业风样式 |
| `geom.js` | 真几何 `window.FLOOR_GEOM={F1/F4/F5:{W,H,base,rooms,cams}}` |
| `data.jsx` | 真数据(FLOORS/getFloorCameras/floorStats),覆盖到 geom |
| `zip\_backup_before_redesign\` | 旧多页版本备份(app/building/floor/playback/console/feeds/icons.jsx+styles.css) |
| `T1_1F/4F/5F_*.json` | 各层墙体/外轮廓/房间名/摄像头符号数据 |

**后端 / 流媒体**:
- `C:\监控管理max-shell\building_model\serve_live.py`(Flask 8090,`/api/play?code=国标码`→宇视取RTSP→注册go2rtc)
- `C:\监控管理max-shell\building_model\go2rtc\go2rtc.exe`(1984,RTSP→WebRTC)+ `go2rtc.yaml`
- `C:\监控管理max-shell\building_model\ffmpeg\`

---

## 5. 流水线脚本(`C:\监控管理max-shell\building_model\` 根,详细分工见交接文档 §4 / §★配方)

- **平面**:`build_floor.py`、`clean_layers.py`、`make_base.py`、`build_viewer_geom.py`、`verify_plan.py`
- **点位**:`extract_cam_symbols.py`、`build_camera_data.py`、`align_wall.py`、`align_secu_to_jingzhuang.py`、`build_cam_4f.py`、`validate_cams.py`
- **平台查询**:`unisee_all.py`(枚举全园区相机 → `_全园区相机.json`)、`unisee_api.py`
- **产物**:`_全园区相机.json`(2003 相机全量,含 ResName/ResCode国标码/ResStatus)、`_taizhang_scan.json`(台账 sheet 扫描)

---

## 6. SDK / 接口文档

| 内容 | 路径 |
|---|---|
| 跨浏览器播放 SDK(回放) | `C:\监控管理max-shell\building_model\跨浏览器SDK\` 和 `…\unisee_sdk\` |
| OpenAPI 文档 + demo | `C:\监控管理max-shell\building_model\_openapi_doc\` |
| SDK 原始 zip | `C:\Users\32077\Desktop\楼栋文件包\20260126_IMOS_跨浏览器播放接口_V2.01.zip` |
| OpenAPI 说明书 zip | `C:\Users\32077\Desktop\楼栋文件包\OpenAPI pro接口说明书（感知联网平台）V1.23 (1).zip` |
| 全量竣工图 rar(464MB) | `C:\Users\32077\Desktop\楼栋文件包\金山一期11号地块 智能化竣工图纸 2025.07.09.rar`(已解压=主图纸包,见 §1) |

---

## 7. 平台凭据 / 网络

| 项 | 值 |
|---|---|
- 凭据或认证值：`[REDACTED_SECRET]`（从本机安全配置读取，不写入文档）
| MS / 流媒体 RTSP | `10.209.39.202:32554` |
| 回放 SDK 服务(vdapi) | `http://10.209.39.201:8093`(`imosPlayer.min.js` 待厂商装补丁) |
| 本地服务 | go2rtc `127.0.0.1:1984` / serve_live `127.0.0.1:8090` |
| 本机代理 | Clash mixed-port `127.0.0.1:7897` |

---

## 8. 工具

| 工具 | 路径 | 用途 |
|---|---|---|
| ODA File Converter | `C:\Users\32077\AppData\Local\Programs\ODA\ODAFileConverter 27.1.0\ODAFileConverter.exe` | DWG→DXF(`"in" "out" ACAD2018 DXF 0 1 "*.dwg"`) |
| QCAD | `C:\监控管理max-shell\dwg_tools\qcad\qcad-3.32.9-trial-win64-qt6\qcadcmd.com` | 渲布局/模型空间出无水印 PNG 底图 |

---

## 9. 项目文档

- `C:\监控管理max-shell\building_model\项目交接文档.md` —— 目标/架构/流水线/坑/进度(接手必读)
- `C:\监控管理max-shell\building_model\给宇视售后的需求清单.md` —— 回放补丁需求
- `C:\监控管理max-shell\building_model\文件清单.md` —— 本文件
