# P1 (5号楼) 1F 换底重烘生产笔记 — restyle-floors 打样

> agent: restyle-floors worktree | 日期: 2026-07-03 | 范围: **仅 P1 1F 打样**
> 铁律执行: 既有坐标数据 `zip/T1-P1_1F_rooms.json` / `zip/T1-P1_1F_cam_symbols.json` **一字节未改**(仅读)。

## ⚠️ 必须先看的一个矛盾(请主 agent 定夺)
任务卡说 P1 1F 底图是"旧的纯墙简化版",但**实测部署底图 `zip/T1-P1_1F_base.png` 本来就是全要素图**
(篮球场/家具/楼梯/电梯/植物齐全),不是纯墙。真正的纯墙版是中间产物 `p1_slimrender_1F.png`(外墙虚线不闭合),**没有被 viewer 使用**(`build_viewer_geom.py:31` 用的是 `T1-P1_1F_base.png`)。
- 因此本次"换底重烘"实际修的是旧全要素图相对金标准的**三处差距**,而非"纯墙→精装":
  1. **外墙不够醒目粗实/非明显闭合**(CLAUDE.md #1 硬规则) → 已加粗闭合
  2. **掺入建筑外场地杂线 + 一条贯穿全图斜线杂线** → 斜线已清除(场地线保留,与旧图持平,详见"待议")
  3. **分辨率仅 1600px 偏糊** → 提到 4000px
- **待主 agent 明确**: 若你真正想 restyle 的是"真·纯墙层"(如 2号楼 T4、T6-1F 那种外墙不全的),P1 1F 不属于此类,请改派楼层。本次按"升级到金标准"的精神先把 P1 1F 做成打样样板。

## 坐标系(零漂移的关键)
既有 cam/room 锚定在**安防 DXF 世界帧**(来源 `build_p1_cam_symbols.py`):
- 帧 `X0=708000, Y0=75703, W=120000, H=129267` (= `p1_frames.json` 的 1F; `p1_frames_auto.json` 那份是废弃候选,勿用)
- 变换 `tx = x_world − 708000`; `ty = (75703+129267) − y_world = 204970 − y_world` (Y 翻转)
- cam/room 的 x/y 就是 tx/ty(0..W, 0..H)。**新底图在同一帧渲 → 点位自动对齐,无需 align_wall。**

## 数据来源与图层
- **源** = `dxf_p1_out/2-secu-安防平面-P1.dxf`(537MB) 的 `P1一层底图` 块(递归炸开,与旧 base 同源)。
  安防底图块本就内嵌整套精装图,旧 slim 把家具/洁具剥掉了。
- **精装白名单(保留)**: `01底图` / `F-FURN 活动家具`(旧图漏渲的工位家具) / `S-S.WALL 墙(原有/新建)` /
  `F-DOOR 门`·`!PboDS-门`·`FF-门`·`门套` / `S-STAIRS 电梯` / `S-HANDRIL 栏杆` / `S-STEPS` / `F-SAN 洁具` / `S-FIN.LINE`。
- **丢弃噪声**: `ZX-中心线` `RC-天花` `FF-平面人物` `Defpoints` `PUB_HATCH填充` `FC-地材/地漏` `P-给水` `尺寸/文字/编号`。
- **外墙加粗法(不违反禁令)**: 单独抽真实 `S-S.WALL` 线(2060段)加粗描,是**真墙线加粗**,**非** concave_hull/morphology 合成近似外墙。

## 产物(全部 `_p1restyle_` 前缀,旁置,未改 geom.js/viewer)
- `zip/_p1restyle_1F_base.png` — 新底图 **4000×4309**(帧/宽高比与旧图严格一致,drop-in 替换)
- `zip/_p1restyle_1F_check.png` — 叠既有183点位+房名校验图(肉眼三连)
- `zip/_p1restyle_1F_compare.png` — 旧|新|金标准 三联对比
- 大中间产物(gitignore,留主工作区): `_p1restyle_1F_full.dxf` / `_p1restyle_1F_walls.dxf`
- 脚本: `_p1restyle_1f_census.py`(图层普查) `_extract.py`(抽取) `_render.py`(渲染) `_verify.py`(校验) `_montage.py`(对比图)

## 验收三连(达标)
1. **出墙量化 `validate_p1` 同款算法: 新图 183点位 出墙=0 (0%)** ✅ (旧图为 5/2%,因旧外墙细不闭合导致 footprint 填充破碎;新粗实闭合外墙 footprint 1255万像素 vs 旧212万)
2. 房间名全部落在对应房间内(check.png 已核) ✅
3. 点位坐标未动,国标码桥接不受影响(仅换底图像素) ✅

## 主 agent 集成(仅需一步,不动坐标)
`build_viewer_geom.py:31` 把 `"img":"T1-P1_1F_base.png"` 改为 `"img":"_p1restyle_1F_base.png"`
(或直接用新文件覆盖同名旧 base)。W/H 不变(120000/129267)。**无需改任何 geom 坐标/cam/room。**

## 待议(留给主 agent 决定,本打样未强行处理)
- 建筑外场地线(左侧停车位/道路)当前**保留**(与旧图持平)。若要更贴金标准"纯建筑"观感,
  可加"drop 世界 x<735500 的段"(该区无任何点位,安全)。一句参数即可,未擅自删。
- 外墙加粗当前 bold=0.85pt(≈3.8px)。可按主 agent 审美再调 `_render.py` 的 THIN/BOLD 两参数。
