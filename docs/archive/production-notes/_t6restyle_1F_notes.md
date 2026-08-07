# T6 (8号楼) 1F 换底重烘生产笔记 — t6-restyle 打样

> agent: t6-restyle worktree | 2026-07-03 | 范围: **仅 T6-1F 打样**
> 金标准 = `C:\监控管理max-shell\style_T4_1F.png`(白底细黑线·全要素·房名细黑常规字重·外墙闭合)
> 铁律执行: 既有 `zip/T6_1F_cam_symbols.json`(28摄像头) **一字节未改**(仅读)。`zip/T6_1F_rooms.json`(空`[]`) 也未动——见下"房间名矛盾"。

## 一句话成果
旧 T6-1F 底图是**安防 BASE 纯墙**(无家具/房名空/外墙细),这次换成**精装全要素**(家具/洁具/楼梯/电梯核心筒/装饰完成面)+补齐**25个中文房间名**,风格对齐金标准。**摄像头坐标零改动、零漂移**(同一安防帧渲染)。

## 数据源(关键: 全部落在安防帧, 零平移, 与既有 cam 自动对齐)
既有 cam 锚定在**安防世界帧**: `X0=129500 Y0=31500 W=73000 H=31000` (Y1=62500), 变换 `tx=x-X0, ty=Y1-y`。
新底图在**同一帧**渲 → 点位零漂移, 无需 align_wall。数据来自两个源:
- **精装全要素** = `_dwg_t6_out/T6_secu.dxf` 的 `T6栋01层底图` 块(递归炸开)。**这个块内嵌整套精装 XREF**(`00-精装-1-平面布置-T6$0$F-FURN 活动家具` 等已 bind, 可炸开), 旧版脚本把它 slim 成纯墙了。
  - 白名单保留: `F-FURN 活动家具`(925段) / `FF_FUR1 固定家具`(300) / `F-DOOR 门`(171) / `S-FIN.LINE 装饰完成面`(403) / `S-S.WALL 墙原有`(226) / `S-WALL 墙新建`(86) / `F-SAN 洁具` / `S-STAIR/S-STEP/S-HANDRIL 楼梯栏杆`。
  - 丢弃噪声: 幕墙节点大样(PJ/五金配件/铝材断面/@F01_Section_AL/STEEL/背栓/胶泡沫棒, 坐标在远处负值) + 天花填充(TCH/HATCH) + 标注(DIM/尺寸) + `0`层(267万实体全是幕墙五金大样, 太脏不要)。
- **外墙+核心筒+入口楼梯** = `_dwg_t6_out/T6_1F_secubaseonly.dxf`(安防 BASE 层 4488线, recipe v2 §1F 已证含**完整闭合大堂外墙**)。这是 T6-1F 的解: 精装图/总平图的 1F 外墙都在未绑定 XREF 里缺失, 只有安防设计师描进 BASE 层的那份是完整闭合的。
- **房间名** = 底图块内 `A_TEXT` 层中文 TEXT(25个, 落帧内): 入户大堂/物业服务中心/桌球/表演舞台/阅读区/休息等候区/水吧区接待台/男卫/女卫/无障碍卫生间/电梯厅/消防电梯厅/理发美甲室/储藏间/设备间/走道… 均落对应房内。

## 渲染(matplotlib, 非 QCAD → 线宽可控 + 帧精确)
- DPI=400, 4000×1699px(严格匹配帧 73000/31000 宽高比 → 世界坐标线性映射, 点位零漂移)。
- full 全要素 `THIN=0.32pt`; wall 外墙+核心筒 `BOLD=0.6pt`(真墙线略加粗, 双线闭合自然醒目; **非** concave_hull/morphology 合成)。白底纯黑线。
- **清杂线**: 安防 BASE 层混入了室外台阶/挑檐嵌套矩形/图框引线, 在 render 阶段删除"外墙主体之外"的 wall 段(顶部 world y>57500、底部 y<32900、超出帧左右 X[127500,204500]), 共删 82 段。只清 wall, 不动 full。外墙顶/底/左右边界线(其一端在主体内)全部保留。

## 验收三连(达标)
1. **出墙量化**(`_t6restyle_1f_verify.py`, footprint DIL=50): 28摄像头 **出墙=2**(BQ-24/BQ-25), 与旧版完全一致。这2点是**入口台阶贴墙点**(recipe v2 §1F 原验收即记 "BQ-24 220mm / BQ-25 387mm 入口贴墙<1200mm 可接受"), 非底图缺陷。新 footprint 完整闭合。
2. **房间名**: 25个全部落对应房间内(check.png 已核) ✅
3. **点位坐标未动**: cam_symbols 一字节未改, 国标码桥接不受影响(仅换底图像素) ✅

## ⚠️ 房间名矛盾——请主 agent 定夺
- 铁律说 `rooms.json` 不许改, 但既有 `zip/T6_1F_rooms.json` 是**空 `[]`**(旧版"房间名空"缺陷)。金标准/校验要求房间名(viewer 靠 rooms.json 叠加渲, base 不烘字)。
- 我**没碰**原 `T6_1F_rooms.json`(严守铁律), 而是把25个房间名生成到**旁置文件** `zip/_t6restyle_1F_rooms.json`(tx坐标), 并在 check.png 上叠加展示效果。
- **建议**: 采纳这份房间名(复制/改名为 `T6_1F_rooms.json`), 否则 viewer 里 T6-1F 仍无房间名、达不到金标准。个别功能标注(如"微波炉")主 agent 可按需删。**是否采纳由主 agent 决定。**

## 产物(全部 `_t6restyle_` 前缀, 旁置, 未改任何现有 viewer/geom/坐标)
- `zip/_t6restyle_1F_base.png` — 新底图 4000×1699(帧/宽高比与旧图一致, drop-in 替换)
- `zip/_t6restyle_1F_check.png` — 叠28点位+25房名校验图
- `zip/_t6restyle_1F_compare.png` — 旧|新|金标准 style_T4_1F 三联对比
- `zip/_t6restyle_1F_rooms.json` — 25房间名(旁置, 待主 agent 定夺采纳)
- 大中间产物(gitignore, 留主工作区): `_t6restyle_1F_full.dxf` / `_t6restyle_1F_walls.dxf`
- 脚本: `_t6restyle_1f_census.py`(普查) `_extract.py`(抽取) `_render.py`(渲染+清杂线) `_verify.py`(量化+校验图) `_montage.py`(对比图)
- 归档: `检验图/T6/T6-1F_check.png` + `检验图/T6/T6-1F_compare_旧新金标.png`

## 主 agent 集成(不动坐标)
1. `build_viewer_geom.py` 里 T6-1F 的 `"img"` 从 `T6_1F_base.png` 改为 `_t6restyle_1F_base.png`(或用新文件覆盖同名旧 base)。W/H 不变(73000/31000)。
2. (可选但建议) 采纳 `_t6restyle_1F_rooms.json` 为 T6-1F 房间名。
3. **无需改任何 geom 坐标 / cam_symbols**。

## 待议(留给主 agent)
- 外墙线宽 `BOLD=0.6pt`: 金标准 T4 实际是细双线不加粗、design-system §7/memory 也倾向"闭合非加粗", 但 CLAUDE.md 硬规则写"醒目粗实/png_clean加粗"。当前取折中(真墙线略加粗成双线闭合)。若要更粗/更细, `_t6restyle_1f_render.py` 的 `THIN/BOLD` 两参数一行可调。
- 底部/右侧仍有极少量短线头(world 主体内的墙延伸), 无伤大雅; 若要更净可再收紧清理阈值。

---

## 细线返工 addendum (2026-07-03, 对齐新金标准 T4-3F)

> 背景: `ab14d02` 那次 restyle 对齐的是**旧金标准 T4-1F(加粗版)**, 用 `BOLD=0.6pt` 外墙。`9fabdda` 之后金标准改为 **T4-3F 纯细线版, 全线废弃"外墙加粗/dilate"**。本次照新标准返工。

**改动(极小)**: `_t6restyle_1f_render.py 4000 0.32 0.32` — 把外墙 `BOLD` 从 0.6 降到 0.32 = 与 `THIN` 同粗 → **全线统一细线、外墙不加粗**。要素/清杂线/帧/坐标全不变。
- full segs=4761, wall segs=4406 (clean_wall 删 82 外部杂线), 1s 渲完。
- 外墙仍是安防 BASE 的真实细双线自然闭合(非 dilate/concave_hull 合成), 与内墙/家具同粗。

**真正换底图(本次做了, 上次只旁置没做)**: `zip/_t6restyle_1F_base.png` → 覆盖 `zip/T6_1F_base.png`(viewer 经 `build_viewer_geom.py:14` 加载此名)。W/H=73000/31000 不变, `build_viewer_geom.py` 未动(集成由主 agent, 但同名覆盖无需改代码)。cam_symbols(28)/meta/rooms 三坐标文件 git 状态确认**一字节未动**。

**验收三连(达标)**:
- 出墙: 28 摄像头, **26 墙内 + 2 入口贴墙(BQ-24/BQ-25, <1200mm, 配方 v2 §1F 已定性可接受)** = 0 真出墙。与旧 base 完全一致(重烘未引入新出墙)。
- 房名: 25 个全落对应房间内(check.png 核实), 纯黑常规字重+细白描边。
- 点位: 同安防帧零漂移, 绿点全对齐。

**三联对比图金标准已换**: `_t6restyle_1f_montage.py` 的 GOLD 改 `style_T4_1F.png` → `style_T4_3F.png`; OLD panel 指向线上纯墙快照 `_t6_1f_base_OLD_backup.png`。

**房名采纳悬案(仍未决, 再次上报主 agent)**: `zip/T6_1F_rooms.json` 仍是空 `[]`(本次严守"_rooms.json 一字节不改"未动)。25 房名在旁置 `zip/_t6restyle_1F_rooms.json`。**viewer 里 T6-1F 目前仍无房名**, 要达金标准须主 agent 采纳(把 `_t6restyle_1F_rooms.json` 复制为 `T6_1F_rooms.json` 并重建 geom)。校验图已证房名就位可用。

**⚠️ 撞车提醒**: 返工期间发现同目录有另一路 `_t6_1f_restyle_probe/hist/flatten` + `_t6_1f_arch_preview.png` 活跃写入(时间戳 16:25~16:34), 疑似并行 agent 也在做 T6-1F(走 arch flatten 路线)。两路都会写 `T6_1F_base.png`, 需用户/主 agent 择一, 避免互相覆盖。
