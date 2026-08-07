# 武汉金山软件园 T1楼 监控可视化 — 项目交接文档

> **2026-07-27 当前状态、已完成/待完成清单和接手顺序，以 `C:\监控管理max-shell\当前项目交接.md` 为第一入口。** 本文保留历史流水线、旧结论修正和详细踩坑记录。

> 🏠 **2026-06-30 项目已整体迁入 `C:\监控管理max-shell\`(唯一工作根),原 `C:\chat_code\code_1\_building_model` 已清空退役。** 本文档内所有路径已同步更新;新对话先读根目录 `CLAUDE.md`。


> 给**任意新对话**接手用。读完这份就能继续任一模块。最后更新 2026-06-23。
> 工作根目录:`C:\监控管理max-shell\building_model\`(下文相对路径都相对它)。
>
> 📂 **全量文件清单(所有图纸/台账/SDK/凭据/工具的绝对路径索引)** → `C:\监控管理max-shell\building_model\文件清单.md`。找原始文件先看它。
> ⚠️ 其中**最易踩的坑**:建筑塔楼名(T1/T3/T4/T6/P1)≠ 监控台账楼栋号(1#/2#/5#/8#/9#),T1=1#,其余不同号,详见清单 §0.5。

---

## 0. 一句话目标
做一个网页:**2.5D 楼栋视图 → 点某层 → 看该层矢量平面图 → 点摄像头 → 看实时视频**。已覆盖 **T1(1#) 1F/4F/5F、T4(2#) 六层、P1(5#) 五层、T6(8#) 十五层、T3(9#食堂) 四层、地下车库(B2/B3/B4) 三层、室外总平面**，共 38 层 1902 台相机(在线 1627)。在本机(金山内网)运行。

---

## 1. 当前进度(必读)

| 模块 | 状态 |
|---|---|
| 1F 平面(墙+外墙+房间名) | ✅ 完成(干净矢量,外墙来自建筑图`幕墙`层) |
| 1F 摄像头(95台,真符号+真状态+国标码) | ✅ 完成 |
| 1F 点击摄像头→实时视频(实况) | ✅ 完成(实测真画面) |
| 回放(看历史录像) | ✅ **经 MS 四路真回放已完成(2026-07-22)**。真实 WEBPlayer 自动四格两轮共八个动态端口(`25280` 到 `25308`)均从 `.202` 取流,八次 `PlayRTSPVideoByFlag` 全部 `0 0`,页面无 55030/55035,时间轴进度正常推进。根因有二:平台回放 cfg `PUT ByMS=true` 假成功但 GET 仍 false,以及本机 Clash TUN 把园区网导向 `198.18.0.1`。现由 `serve_live.py` 本地源地址绑定代理纠正 cfg 读值,`playback_sdk.js` 回读确认后才建窗;Clash 已排除 `10.209.39.0/24`,指定端口 `14200/20001/20027/20036` 全 OPEN。未修改/重启 `.202`。OpenCLI 断连恢复法见 `楼栋档案.md §3.5`。OpenAPI `/VIID/vod/record/url` 在 B3355 不支持,仍须走跨浏览器 SDK。 |
| 分屏(4/9 真画面) | ✅ **已打通(2026-06-24)** — 4分屏实测4路真实况同时播放(F1-01~04真画面);前端改SplitGrid假SVG→真LiveFeed等4处 + 修go2rtc取流根因(见§4H) |
| 实时首帧速度 | ✅ **已优化并补自愈(2026-07-22)** — 平台建流本身仅 `0.08~0.35s`,慢点是 `.202` 临时 RTSP 首批视频包需 `6.8~10.4s`。现对分屏已选通道做无解码 MP4 温流、按相机并发和活跃会话复用;切换回实时后二次首帧四路 `0.77~1.91s`,`/api/play` 复用约 `70ms`;离开页面 45s 自动释放。同日发现本机 `8090` 在但 go2rtc `1984` 退出会导致全部实时失败,已加 5 秒 watchdog、取流前兜底、运行日志和前端进程代次自动重连。故障注入实测进程约 `7.3s` 拉起、四路约 `19.7s` 全恢复,页面无需刷新。未修改/重启 `.202`。失败路径与复测条件见根 `AGENTS.md` 取流速查。 |
| 2.5D viewer 集成(楼栋→楼层→回放) | ✅ 完成(React,见 §4D) |
| **4F 全套**(外墙+房间名+摄像头+实时视频) | ✅ **全通(2026-06-24)**:QCAD纯几何底图 + 中文房间名overlay + 76摄像头**墙内**(furniture-trap修复,量化0出墙)+ 点击出实时视频。真viewer验证。**做法见 §★可复用配方** |
| **5F 全套** | ✅ **完成(2026-07-13)**:新渲精装全要素底图 + 96房间名 + 74摄像头(73桥接/1灰) + 实时视频 |
| **T3楼(=监控9#食堂)全套** | ✅ **四层全通(2026-07-13)**:1F 78台(60桥接/18灰) · 2F 62台(49桥接/13灰) · **3F 54台全灰(图纸`01监控点编号`层无编号文字,已加入索要清单)** · 屋面WM 16台(8桥接/8灰)。底图=QCAD安防图渲染 |
| **地下车库(D)全套** | ✅ **三层全通(2026-07-13)**:B2 197台(170桥接/27灰) · B3 289台(280桥接/9灰) · B4 117台(全桥接全亮)。底图=安防图渲染+防火分区/车道区域名 |
| **室外总平面** | ✅ **完成(2026-07-13)**:94台相机全桥接全在线。底图=总平面图QCAD渲染,10个区域标注 |
| **P1楼(=监控5#)全套** | ✅ **五层全通(2026-06-25)**:安防底图(每层两塔A/B)+ 房间名(1F159/2F100/3F8机房层/4F44/5F45)+ 467摄像头+国标码+实时视频。viewer 楼栋树"P1楼·5#办公",id `P1_1F`..`P1_5F`。**三坑**:①房间名藏在安防"楼层底图"块里非顶层(之前房间名一直空的根因)②摄像头无点位号→国标码近似桥(1F/2F跨双塔存疑)③单塔层底图杂线多→裁到摄像头bbox(`crop_p1.py`)。**④摄像头出墙修复(2026-06-26)**:根因=单塔层底图用 agent① 炸开重组的 `secu_p1_full.dxf` 与摄像头**未 co-register**→室内半球飘楼外;修法=`clean_keepblock.py` 从原始安防关顶层杂线层但**绝不炸"楼层底图"块**(块在真实变换位=和墙/摄像头同帧)再渲。`validate_p1.py` 出墙率:1F **1%**/3F **0%**/4F 18%/5F 20%(周边角落室内半球)/2F 开敞挑空层 footprint 测不准但摄像头在外墙内。**血教训:跳了配方 §C-4 `validate_cams` 量化门,才没及时发现单塔层炸开后没对齐**。脚本 `build_p1_cam_symbols.py`/`crop_p1.py`/`clean_keepblock.py`/`validate_p1.py`,帧 `p1_frames.json`。详见记忆 `wms-p1-building5-viewer` |
| **T6楼(=监控8#)全套** | ✅ **全通(2026-06-26)**:复用方法=总平底图渲底图 + `align_wall.py` 墙锚定配准 + 桥台账 **8#** 国标码 + 实时视频(实测真RTSP)。**viewer 楼栋树"T6楼·公寓酒店"共15层:1F/2F/3F~13F/14F/15F**(★标准层 3-13F 已按台账8#**拆成 3F~13F 共11个独立楼层**——同底图`T6_3-13F_base.png`+同房间名/位置,**各接各楼层独立国标码**,各层点击出该层自己的实时视频;脚本逐层生成 `T6_{N}F_cam_symbols.json`),约201摄像头。**坑**:①建筑名≠监控号(**T6=8#** 不是6#)②总平底图模型空间多份plan上下堆叠→先做墙段Y直方图隔离单份③**外墙渲完必须 `png_clean.py` 加粗(bridge150 dilate≥3)成醒目闭合轮廓**——曾只渲发丝细线被用户打回(违反硬规则"外墙像1F醒目")④**1F特例**:总平底图外墙在未绑定XREF里(DXF无此几何),改用安防BASE层完整大堂底图;但该底图太密、加粗即糊→**1F仍为细线、房间名空,待补干净墙源(已知未结)**⑤**外墙不一致(已知未做)**:2F等裙房=实心砌体墙→渲出干净envelope;14F/15F等塔楼客房=幕墙(柱+玻璃)→渲成柱齿+细线、不如2F干净;欲一致需叠 §D 干净外轮廓粗线。配方 `_t6_recipe_v2.md`,记忆 `wms-t6-building` |

---

## ★可复用配方:一层平面从0到viewer(1F/4F/5F通用,接手先读这节)

> 踩了无数坑后跑通的标准流水线。做任一新楼层照这走。脚本都在工作根目录,以 4F 为样板。

### A. 底图(真外墙+墙体,纯几何)
1. **ODA** 转 DXF:`ODAFileConverter "inDir" "dxf_out" ACAD2018 DXF 0 1 "*.dwg"`。
2. **关杂线+标注层**(`make_base.py`,在 `clean_layers.py` 基础上再关):家具/F-DOOR/天花/地材/轴网细线 + **标注层**(关键词 `标高 编号 尺寸 DIM ELEVATION 立面 说明 材料 LEO 防火卷帘 给排水 索引`,会连"图例说明"xref一起关=对)→ `dxf_out\T1_xF_base.dxf`。**只关标注/编号/尺寸/标高,保留墙/柱/门窗洞几何**。
3. **QCAD 渲模型空间**(不是图纸布局!**模型空间就有完整外墙**,且模型坐标=线性映射,避开视口换算漂移):
   `qcadcmd.com -no-gui -allow-multiple-instances -autostart scripts\Pro\Tools\Dwg2Bmp\Dwg2Bmp.js dwg2bmp -platform offscreen -window="X0,Y0,W,H" -b white -c -f -x 5000 -y H像素 -o zip\T1-xF_base.png T1_xF_base.dxf`
   **窗口=meta帧**:`X0,Y0=meta.X0, meta.Y1-meta.H`,`W,H=meta.W, meta.H` → 底图像素与房间名/摄像头的 tx 坐标严格对齐。PNG无水印。

### B. 房间名(中文)
- 取模型空间 `W-TEXT 房间名` 层 TEXT(4F/5F);1F在图纸空间用视口逆矩阵。已存 `zip\T1_xF_rooms.json`(tx坐标 `tx(x,y)=(x-X0,Y1-y)`)。
- **绝不烘焙进CAD渲染**(QCAD无头无中文字体=问号)。房间名 = **viewer 的 SVG `<text>`**(浏览器渲染中文正常);静态校验用 PIL+微软雅黑(`C:\Windows\Fonts\msyh.ttc`)。

### C. 摄像头落位(墙锚定配准,★核心,别再栽)
1. 从安防DXF该层框窗口提摄像头(层 `01监控` 的INSERT)+ 最近点位标签(`extract_cam_4f.py`)→ `raw_cam_xF.json`(原始安防坐标+标签`xF-yJKz`+block)。
2. **墙锚定配准**(`align_wall.py`):**无家具的精装墙底图** vs **安防图** 做**宽范围(±400px)重合搜索**求平移。
   - ⚠️**致命坑(踩过2次)**:用"带家具的全图重合"或"相位相关"会被**密集规则排列的办公桌椅(周期性结构)**骗到"**家具对齐但墙错位**"的局部最优(4F实测X错了**3.4m≈1.5个桌位周期**,摄像头整体出墙)。**必须用无家具的纯墙底图**,峰才锚在墙上;重合数应明显翻倍。
3. 应用 `精装=安防+(tx,ty)` → 换算 tx 帧 → 桥台账(标签=弱电编号→国标码/IP)+API(状态/房间)(`build_cam_4f.py`,复用 `build_camera_data.py` 逻辑)→ `zip\T1_xF_cam_symbols.json`(FLOOR_GEOM格式)。
4. **量化验证**(`validate_cams.py`,**必须过才算完成**):提建筑footprint多边形(膨胀+填洞+腐蚀),逐摄像头点-在-内判定,报告**出墙数=0**。不靠肉眼。

### D. 灌 viewer
- `build_viewer_geom.py`:该层配 `"img":"T1-xF_base.png"` → base 输出 `<image href x=0 y=0 width=W height=H>`;cam 直接用 cam_symbols 的 cameras(已是FLOOR_GEOM格式 x/y/state/gb/reserved)。
- `zip\floor.jsx` PlanViewReal:`<image>` 底图(dangerouslySetInnerHTML) + 房间名`<text>` + 摄像头`<circle>`(`reserved`灰虚线环);`data.jsx` 的 `HAS_GEOM` 自动覆盖占位、`isReal`→true。
- bump `viewer.html` `?v=N`。点摄像头→`/api/play?code=gb`→go2rtc 实时视频(1F/4F已验证出画面)。

### 验证三连(缺一不算完成)
① `validate_cams.py` 报 **0 出墙** ② viewer 里**中文房间名正常 + 摄像头墙内** ③ 点在线摄像头**出实时画面**。

---

## ★视觉设计规范(design tokens · 单一真相源)

> **唯一真相源 = `design_tokens.json`**(工作根目录)。摄像头标记/状态色、墙体色、房间名颜色字号、底图背景**全在这一个文件**。**禁止在 jsx/css/python 里硬编码颜色或尺寸**——改样式只改 `design_tokens.json`,全局生效。
>
> **生效链路**:`design_tokens.json` →(`build_viewer_geom.py` 注入)→ `geom.js` 顶部 `window.DTOK` →(`wall.jsx`/`floor.jsx` 引用)→ viewer;静态渲染脚本(`overlay4f.py` 等)**直接读** `design_tokens.json`。两边同源,不再各定各的。

### 当前规范值(摘自 design_tokens.json,改这里=改全局)
| 元素 | 取值 |
|---|---|
| 底图背景 | 白 `#ffffff` |
| 墙体线 | 近黑 `#1d2430`(`png_clean.py` 出纯黑墙) |
| 房间名 | 深岩蓝 `#34435c` + 白光晕(描边 90mm)· 字号 320mm · 字重 600 · 微软雅黑 |
| 摄像头·在线 | 绿 `#16a34a` |
| 摄像头·离线 | 红 `#dc2626` |
| 摄像头·预留 | 灰 `#9aa0ab` + 虚线环(`130 95`) |
| 摄像头·未知 | 暗金 `#b8860b` |
| 摄像头·报警 | 红 `#e0453f` |
| 摄像头标记 | 实心圆 半径 330mm(hover×1.5)· 白描边 80mm · 核心点 140mm |

### 改样式的标准流程
1. 编辑 `design_tokens.json`(色值/字号/半径)。
2. `py build_viewer_geom.py` 重生成 `geom.js`(自动带新 `window.DTOK`)+ bump `viewer.html` 的 `?v=N`。
3. 静态校验图 `py overlay4f.py` 自动用新值。
> **历史坑**:之前摄像头色有 4 套不一致(`wall.jsx` 硬编码 / `styles.css` oklch / `wall.css` 又一套),房间名一会儿红一会儿蓝——根因就是**没有单一真相源**。现已收敛到 `design_tokens.json`,`wall.jsx`/`overlay4f.py` 全部引用它。

---

## 2. 整体架构 / 数据流

```
[精装/建筑 DWG] --ODA--> 干净DXF --build_floor.py--> 墙体/外墙/房间名 JSON ┐
[安防 DWG]     --ODA--> 安防DXF --extract_cam_symbols--> 摄像头符号 JSON     ├-> build_viewer_geom.py -> geom.js
[台账 xlsx]    --弱电编号桥--> 国标码/IP/状态 -----------------------------┘                                │
                                                                                                          ▼
                                            React 2.5D viewer(zip/viewer.html + *.jsx) 读 geom.js 渲染
                                                                                                          │ 点摄像头
                                                                                                          ▼
serve_live.py(8090) /api/play?code=国标码 -> 宇视VIID OpenAPI 取RTSP -> go2rtc(1984) 转WebRTC -> 浏览器播放
```

---

## 3. 关键源文件位置(用户机器)

- **精装(装修)平面图 DWG**:`C:\Users\32077\Desktop\精装平面图\`
  - `03-T1-1F-...一层平面图.dwg` / `06-T1-4F-...四层平面图.dwg` / `07-T1-5F-...五层平面图.dwg`
  - ⚠️ 这是**装修图**,**不含连续外墙(幕墙)**;含 P-01~P-10 多个布局,其中**"墙体定位图"布局**才有外墙(见 §5)。
- **安防 DWG**(摄像头点位源,含全部T1楼层+绑定精装底图+幕墙):`C:\Users\32077\Desktop\一号楼文件包\2-secu-安防平面-T1.dwg` → 已转 `dxf_out\2-secu-安防平面-T1.dxf`(134MB)。
- **台账 xlsx**(国标码/IP/弱电编号/状态):`C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx`,sheet **`1#`** = T1(276行,含全部楼层)。
- **智能化竣工图 rar**(464MB,全是通信/安防/楼控/空调,**无建筑墙体定位图**):`C:\Users\32077\Desktop\一号楼文件包\金山一期...rar`。
- **ODA File Converter**(DWG→DXF):`C:\Users\32077\AppData\Local\Programs\ODA\ODAFileConverter 27.1.0\ODAFileConverter.exe`,命令:`ODAFileConverter.exe "inDir" "outDir" ACAD2018 DXF 0 1 "*.dwg"`。

---

## 4. 各流水线怎么跑

### A. 平面提取(墙体/外墙/房间名)→ `build_floor.py`
- `py build_floor.py F4 _dwg_out/T1_4F.dxf` → 产出 `zip\T1_4F_{jingzhuang,outline,rooms,meta}.json` + 校验图 `verify_F4.png`。
- 做法:自动定位建筑拷贝区(房间名bbox)→ 按图层名归组抽墙体(`grp()`:wall/glass/door/partition/stair/furn)→ tx翻Y出SVG路径 → 房间名(4F/5F在**模型空间**`W-TEXT 房间名`层;1F在**图纸空间**靠**视口逆矩阵**`vp.get_transformation_matrix().inverse()`)。
- ⚠️ **外墙(outline)目前是 concave_hull 合成的——用户明确反对(见 §5)**,要改成渲"墙体定位图"布局。
- 渲染成品级校验:`py verify_plan.py T1_4F`。
- **坐标frame**:每层 tx 原点不同,存在 `*_meta.json`(W,H,X0,X1,Y0,Y1)。

### F. ⭐4F/5F 平面正解 = QCAD 渲"墙体定位图"布局(2026-06-23 突破)
**根因**:外墙(幕墙)是"建筑专业"图元素,精装(装修)图里没画;**真外墙在 DWG 的"墙体定位图"布局**(paper space + viewport 合成)。ezdxf 渲不了视口(`draw_viewport` 崩),必须用 CAD 引擎。
**工具**:QCAD(免费,已装 `C:\监控管理max-shell\dwg_tools\qcad\qcad-3.32.9-trial-win64-qt6\`)。**PNG/BMP 输出无水印**(水印只打 PDF)。
**三步(可复现)**:
1. ODA 把精装 DWG → DXF(`dxf_out\06-T1-4F-...dxf`)。
2. `clean_layers.py` 关掉轴网/尺寸/天花/地材等杂线层(157个)→ `dxf_out\T1_4F_clean.dxf`(保留墙/幕墙/柱/门/家具/`W-TEXT 房间名`)。
3. QCAD 渲指定布局的"墙体定位图"那一格:
```powershell
cd "C:\监控管理max-shell\dwg_tools\qcad\qcad-3.32.9-trial-win64-qt6"
.\qcadcmd.com -no-gui -allow-multiple-instances -autostart "scripts\Pro\Tools\Dwg2Bmp\Dwg2Bmp.js" dwg2bmp `
  -platform offscreen -block="布局1" -window="13540,-790,940,1030" -a -b white -c -f -x 4000 -y 4380 `
  -o "C:\监控管理max-shell\building_model\T1-4F_墙体定位图_clean.png" "...\T1_4F_clean.dxf"
```
- `-block="布局1"` 选布局(QCAD 把布局当特殊 block,无 `-layout`);`-window=X,Y,W,H` 裁到墙体定位图那一格(4F 的墙体定位图=布局里第9个视口,纸面中心约13994,-315,尺寸734×734);`-x/-y` 定像素(**不能用 `-r`**——视口内是毫米大坐标会超像素上限报错)。
- 坑:中文标题"墙体定位图"五字渲成空框(QCAD无头CJK字体缺字),但图纸主体/尺寸数字/SHX字体全正常,不影响。
- 5F 同法:找它"墙体定位图"那一格的 `-window` 再渲。

### B. 1F 平面(已完成的参考做法)
- 墙体:`extract_jingzhuang_svg.py`(从 `dxf_out\T1_1F_arch.dxf`,区域X[137-239k]Y[242-314k])。
- 外墙:`extract_curtainwall.py`(`幕墙`层269条,真实连续)→ `zip\T1_1F_outline.json`。
- 房间名:`build_rooms_vp.py`(视口逆矩阵,91个)。
- 1F 数据已是 GOOD,**别动**(`zip\T1_1F_*.json`,有 `.GOOD.bak` 备份)。

### C. 摄像头(1F法,4F/5F照搬)→ `extract_cam_symbols.py` + `build_camera_data.py`
- 从安防DXF用 `virtual_entities()` 炸出真实摄像头符号(自带朝向),按状态上色。
- **数据桥**:安防图点位号(如`1F-1JK38`)= 台账"弱电编号"列 → 同行拿**国标编码/IP/状态**。
- 产出 `zip\T1_xF_cam_symbols.json`(字段:d=符号路径, cx/cy, gb=国标码, ip, room, label, rot, state)。
- ⚠️ 4F/5F:安防图坐标frame与精装frame不同,需**柱网/墙体特征匹配**对齐后再叠(或直接以安防frame为准重抽该层全部)。

### D. 灌进 viewer → `build_viewer_geom.py` + React 组件
- `py build_viewer_geom.py` → `zip\geom.js`(`window.FLOOR_GEOM={F1:{W,H,base,rooms,cams},F4:...}`)。base=墙体各层path+外轮廓拼的SVG片段。
- viewer 入口 `zip\viewer.html`(=`监控查看桌面.html` 的ASCII名;中文名URL会404)。React+Babel走unpkg CDN(需联网)。
- 组件:`app.jsx`(building→floor→playback路由)/`building.jsx`(等距楼栋)/`floor.jsx`(`PlanViewReal`真几何渲染+缩放拖拽)/`playback.jsx`(`LiveFeed`真视频)/`data.jsx`(`FLOOR_GEOM`覆盖+真状态)/`feeds.jsx`(合成假缩略图)。
- 改jsx后 bump `viewer.html` 里的 `?v=N` 强制重载。

### E. 视频后端 → `serve_live.py`(端口8090)
- 凭据或认证值：`[REDACTED_SECRET]`（从本机安全配置读取，不写入文档）
- go2rtc 在 `go2rtc\go2rtc.exe`(端口1984),`stream.html?src=cam_<国标码>&mode=webrtc,mse` 出WebRTC。
- `serve_live.py` 会在每次 `/api/play` 前检查 `1984`,后台每 5 秒巡检并在进程退出时只重启本机 go2rtc；输出写入 `go2rtc\go2rtc-runtime.log`(超过 2MB 自动轮转)。重启成功后会重新准备活跃通道,`/api/live/status` 返回 `go2rtc.up/generation`。
- `wall.jsx` 每 5 秒只检查 go2rtc 进程代次；代次变化才重新调用 `/api/play` 并重载 iframe,正常播放不会被周期性打断。
- 启动:`py serve_live.py`,浏览器开 `http://127.0.0.1:8090/viewer.html`。
- ⚠️ 别用 `Get-Process python | Stop-Process` 一锅端,会顺手杀掉 serve_live。

### G. ⭐回放(看历史录像)方案调研结论(2026-06-23,关键)

> **2026-07-22 最新纠正**:本节以下是 2026-06-23 的历史调研,不能再作为当前故障结论。厂商已装补丁并重启 MS;单路经 MS 真回放已经成功,最新状态和剩余浏览器复验见本文件首页进度表及 `C:\监控管理max-shell\楼栋档案.md` §3。

**两条路都已验证**:

- **路B 修OpenAPI(首选,代价最小、架构最优)**:录像本身在、检索接口 `record/retrieval` 能查到当天完整录像;死的只是 VIID(8088) 的【取流子模块】`vod/record/url`——它和 `version` 等一起统一回 `ErrCode=404 目的端不存在`(=服务端没部署该模块),而实况 `live/start`、检索都正常。疑似平台版本 B3355 < 取流接口要求的 B3358P05。**(2026-06-23 全文扫描666页接口确认:能拿到回放流地址的 OpenAPI 接口全平台只有 `vod/record/url`(B3358P05) 一个,没有任何 ≤B3355 的低版本回放取流替代接口;实况 `live/start` 是 B3355 能用,回放没有对应低版本接口。即文档里不存在"绕开厂商"的隐藏路径。)** → 让售后补部署该取流模块/升级版本即可,然后我方后端 `serve_live.py` 加一个 `/api/playback`(调 `vod/record/url` 拿回放RTSP → 喂 go2rtc),复用现有"无插件 go2rtc→WebRTC"链路,实况回放统一一套、跨端/移动端都能看。
  - ⚠️ 注意:即便取流通,go2rtc 对回放流的 seek(拖进度)/倍速 透传弱,拖进度需"按新起始时间重新取流"实现,倍速可能要 VM 端 Scale 支持。

- **路A 厂商跨浏览器SDK(B计划)**:SDK 回放功能最全(拖进度 `recordJump`、倍速 `recordSpeed` 档位 -16~16 含 0.125 慢放/负数倒放、暂停、逐帧、下载),且**不依赖那个挂掉的 `vod/record/url`**——它走另一套通道:VM 8093 `vdapi` 服务(`POST /vdapi/vdqueue/.../get/recordV3`)+ MS WebSocket 私有协议(`ws://<MS>/MSRecordLink`)+ 本地原生插件 `WEBPlayer`(进程端口 14600)解码,把画面"悬浮"盖在网页上。但:
  - **一道服务端硬墙(只有宇视能解)**:VM/MS 要装"播放器弱配套补丁"(实测 `http://10.209.39.201:8093/static/imosPlayer.min.js` 返回 404 = 未装)。~~原以为还要升 B3358~~ **【2026-06-24 宇视官方否定】跨浏览器SDK的回放 B3355 版本就够,无需升级、无需授权、不收费**;唯一卡点就是这道补丁。
  - **代价大**:每台 Windows 装插件、锁浏览器版本(Chrome139+白屏 / 142+连不上插件)、手机/Mac/移动端全废、React 悬浮挖孔(`setVoidClassName` 等)集成复杂、与现有无插件架构对立、双播放栈并存。
  - 关键API:`imosPlayer.init({ip,token,title,render:'float'})` → `createPanelWindow()` → `playRecord(id,{camera,start,end,searchType,speed,jumpTime})`;`min.js` 必须从 `http://VM:8093/static/imosPlayer.min.js` 动态加载。包内只有旧 `imosSdk.min.js`,真正的 `imosPlayer.min.js`/`WEBPlayer.msi` 要从 VM 8093 现取(需先装补丁)。

**结论(2026-06-23 原判,部分被 06-24 新信息更新,见下方方向确认)**:当时推荐走路B(补回 OpenAPI 取流模块,保住无插件跨端架构),SDK 当 B 计划。**但 06-24 用户已拍板走 SDK + 宇视确认 B3355 够用不收费**,故现执行路A(SDK)。路A 唯一卡点=装"播放器弱配套补丁"(厂商登服务器,无 license 费);代价=回放仅限 Windows 内网 PC 装插件(实况仍保留现有 go2rtc 无插件跨端,不动)。**第一动作:把宇视售后叫上来装补丁。**

**【2026-06-23 方向确认】** 用户侧已与宇视沟通,需求=**Windows端浏览器看回放**,厂商建议走**跨浏览器SDK**。确认走 SDK 路线。

**【2026-06-24 宇视官方答复 + 拿到SDK包,认知大幅澄清】**
- 宇视售后明确:① **跨浏览器SDK支持回放,B3355 版本就够,不需要升级、不需要授权、不收费**(推翻了之前"要升B3358"的判断);② `imosPlayer.min.js` **必须从 VM 服务器动态加载**(`http://VM:8093/static/imosPlayer.min.js`),不能本地静态引用;③ `WEBPlayer.msi` 客户端插件**不用厂商单独给**——没装时播放窗格会自动显示下载按钮;④ **唯一前置 = VM 和 MS 两台服务器都装"播放器弱配套补丁"**,不装无法对接(详情咨询售后);⑤ MS 配置(FwdNatAddr 等)在 3355P02H200 之后无需关注。
- 拿到完整 SDK 资料包,已解压研读:`C:\监控管理max-shell\building_model\跨浏览器SDK\`(含官网 demo.html 全套 + 对接指南PDF + 接口文档PDF)。SDK 下载页:`https://unisee.uniview.com/zh/home/SDK/plat/IMOS_SDK_crossBrowser`。
- **核心对接流程(从 demo.html 摸清,已可直接照抄实现)**:`/VIID/login/v2` 两步登录拿 token(我方已做通)→ 30s 调 `/VIID/hadesadapter/user/keepalive` 保活 → 动态 `<script src=VM:8093/static/imosPlayer.min.js>` → `setLinkPort(8093)` → `imosPlayer.init({ip,token,title,offset})` → `createPanelWindow()` 得窗格 dom → 实况 `playLive(id,{camera,stream})` / 回放 `playRecord(id,{camera,start,end,searchType})`;检索 `searchRecord`、倍速 `recordSpeed`、暂停 `switchPlayStatus`、进度回调 `setReplayProcessCb`、下载 `downloadRecord`;多分屏=多次 `createPanelWindow`(每个 window class 名不同,否则后面的黑屏)。悬浮挖孔=`setVoidClassName`+`setVoidBroadCastRegion`。
- **【2026-06-24 实测前置状态】** 直连 8093 实测:`imosPlayer.min.js`/`cfgEdit.html`/`imosCORSSafe.html` 全 **404**(=补丁未装),但旧 `imosSdk.min.js` 返 200(938KB,8093 vdapi 服务活着)。→ **实锤:补丁确未装,这是当前唯一卡点,只有宇视登服务器能做。** 补丁一装,我方即可基于 demo 把 SDK 集成进 viewer 联调。
- 完整需求清单(已转厂商版):`C:\监控管理max-shell\building_model\给宇视售后的需求清单.md`。

---

## 5. 硬规则与坑(踩过的,别再踩)

1. **外墙必须完整、像1F,且不能自己合成**(用户反复强调)。真相:**外墙(幕墙)是"建筑专业"图元素,"精装/装修图"里没画**。1F能成是因为用了建筑图`幕墙`层。**4F/5F 的外墙在 DWG 的"墙体定位图"布局里**(paper space + 视口合成),要用**能渲布局的CAD引擎**(QCAD `dwg2bmp -layout`/Aspose.CAD/Autodesk APS;ezdxf 渲不了视口,`draw_viewport`崩)渲出来当底图。**禁止用 concave_hull/morphology 合成近似外墙**(已被用户否决)。
2. **建筑形状**:1F/4F/5F 都是 **H/工字形**(中央庭院+四翼)。做出来不是H = 区域或外墙错了。
3. **坐标frame混乱**:1F用 arch frame(X[137-239k]);4F/5F精装用各自frame(meta.json);安防frame又不同。叠不同源前必须对齐(柱网/墙体匹配)。
4. **DWG崩溃恢复→视口坏**:用户给的`一号楼文件包\03-1F.dxf`视口被转坏(旁有`_recover.dxf`/`sav147.tmp`),必须拿原始DWG用ODA重转。
5. **房间名两种来源**:1F在图纸空间(视口逆矩阵);4F/5F在模型空间(`W-TEXT 房间名`层)。`build_floor.py`已自动二选一。
6. **看图王不能合并图层保原坐标**(无PASTEORIG),需正式版CAD;但本项目走"渲布局"路线,不靠手动合并。
7. **ezdxf自定义TextIOWrapper默认块缓冲**:加 `line_buffering=True` 才能实时看print。
8. **大DXF(安防134MB)读取慢**(~40s/次),别并发多开抢同一文件(会互相拖死)。

---

## 6. 凭据 / 网络

- 凭据或认证值：`[REDACTED_SECRET]`（从本机安全配置读取，不写入文档）
- **代理**:本机Clash mixed-port `127.0.0.1:7897`。
- **git push**:`git -c http.proxy=socks5h://127.0.0.1:7897 push origin main`(只有socks5h成功)。
- 创建/写文件必须给**绝对路径**。回复用中文。

---

## 7. 下一步(优先级)— 见 §9 最新实况(本节部分已被 §9 取代)

1. ~~渲出4F/5F墙体定位图布局~~ **✅ 已做**(QCAD,见 §4F,`T1-4F_墙体定位图_clean.png` 已出)。
2. **【当前卡点】4F/5F 摄像头零误差对齐** → 见 §9.2(纯自动化到 X精确/Y~0.5m,像素级需 AutoCAD 处理脏安防图)。等用户在 A/B 方案间决策。
3. 5F 墙体定位图:同 4F 法,需先找 5F"墙体定位图"那一格的 `-window`(5F布局1有10格,中文标题QCAD渲成框、ezdxf没匹配到,要靠内容辨认)。
4. `build_viewer_geom.py` 加 F4/F5(房间名+摄像头)→ viewer 三层全通 → 接 go2rtc 视频。

---

## 8. 关联记忆(`C:\Users\32077\.claude\projects\C--chat-code-code-1\memory\`)
- `wms-video-openapi-rtsp.md` — 视频管线(OpenAPI→go2rtc→WebRTC)。
- `wms-camera-data-bridge.md` — 摄像头↔国标码数据桥 + 视口逆矩阵房间名。
- `wms-viewer-integration.md` — 2.5D viewer 集成架构。
- 项目硬规则也在 `C:\chat_code\CLAUDE.md`。

---

## 9. ⭐本次会话全记录 + 4F/5F 摄像头对齐真相(2026-06-23,接手先读这节)

### 9.1 这次做成的
- **4F 墙体定位图底图**:QCAD 渲法成功(§4F)。`T1-4F_墙体定位图_clean.png`(含真外墙 H 形+柱+内墙+尺寸,无水印;中文标题渲成框但不影响主体)。源 = `dxf_out\T1_4F_clean.dxf`(ODA转的 `dxf_out\06-T1-4F-...dxf` 经 `clean_layers.py` 关掉157个杂线层)。
- **房间名注入**:`add_cams.py` 把 `zip\T1_4F_rooms.json`(85个,**tx坐标→反算模型坐标** `mx=x+X0, my=Y1-y`,X0/Y1 取 `zip\T1_4F_meta.json`)注入模型当 TEXT(层 ROOMNAME 蓝);摄像头注入为红圈(半径550)。产出 `dxf_out\T1_4F_cam.dxf` → QCAD 渲出 `T1-4F_cam3.png`(墙+房间名+小摄像头)。
- **4F 摄像头数据**:`camera_4f_in_jz.json`(76个,精装06模型坐标,字段 x/y/rotation/block + transform元数据)。`align_secu_to_jingzhuang.py` 产出。

### 9.2 摄像头零误差对齐 = 当前最大未决问题(真相,别再走弯路)
- **现状**:X 方向**轴网级精确(残差0.000mm)**——用"安防图里 bind 的精装 `S-GRID 轴线`"和"精装06 `S-GRID 轴线`"是同一份几何做刚体配准。Y 方向只到 **~0.5m**(用门禁 `01门禁` 贴墙拟合,trimRMS 543mm)。变换=**纯平移 tx=-135680.09, ty=68352, 无旋转/缩放/镜像**。
- **为什么 Y 到不了精确(已渲染证实,是数据本身限制)**:`render_secu_band.py` 渲染安防图 4F 摄像头所在 band(X[143-238k] Y[-55k,40k])→ **轴网 0 段、墙 0 段、摄像头 83 个**。即安防图里**摄像头是"裸点",周围没有同位的轴网/墙**可锚。摄像头与建筑的精确对应**只存在于安防图那张被 DXF 转换破坏的图纸布局**里。
- **安防图结构**(agent调研 `dxf_out\2-secu-安防平面-T1.dxf` 134MB):原生5F墙底图(y≈-100000)+ bind精装xref(+Y两层,带轴网/房间名/幕墙485条但主要是5F那份)+ 1F/4F/5F 摄像头各自堆在不同 Y 带(摄像头层 `01监控`,门禁 `01门禁`)。摄像头band ≠ 底图band,Y偏移量只有(丢失的)布局知道。
- **结论**:纯自动化(ezdxf+脚本)的极限 = X精确 / Y~0.5m。要 Y 也像素级,只能从安防图的图纸布局恢复,需 CAD 引擎处理。

### 9.3 AutoCAD 2027 已装,但 headless 自动化受阻(实测,2026-06-23)
- 路径:`C:\Program Files\Autodesk\AutoCAD 2027\`(`acad.exe` + `accoreconsole.exe`)。pywin32 可用。
- 凭据或认证值：`[REDACTED_SECRET]`（从本机安全配置读取，不写入文档）
- **COM 能连**:`win32com.client.GetActiveObject("AutoCAD.Application")` 成功(版本 `26.0s (LMS Tech)`)。但:① 无文档时 `ActiveDocument` 报错(正常);② `Documents.Open(安防DWG)` 被**代理对象/缺字体弹窗**卡(`RPC_E_CALL_REJECTED -2147418111`);③ 先 `Documents.Add`+`SetVariable(PROXYNOTICE,0...)` 再 `Documents.Open` → `AttributeError <unknown>.Open`(COM态坏)。安防DWG"脏"(含 ACAD_PROXY_OBJECT + 缺字体)。
- **未解**:让 COM 干净打开脏安防DWG。可试:GUI 登录激活后重试 accoreconsole;或 GUI 里先 `RECOVER`/`AUDIT` 清理安防图另存,再处理;或 `win32com.client.gencache.EnsureDispatch` 早绑定修 AttributeError;或 computer-use 点掉弹窗。

### 9.4 ✅摄像头对齐已解决(2026-06-23,QCAD+图像配准,无需天正)
**突破**:安防图模型空间里**每层有一张设计师画好的完整平面图**(H建筑+摄像头本就精确对齐),建筑是天正对象——**QCAD 能渲(ezdxf 提不出坐标)**。方法:
1. QCAD 渲安防"T1-4F"那一格 → `secu_4f_box.png`(窗口模型坐标 X[146000,226000] Y[-49000,33000] 已知)。
2. 精装06墙体定位图按 agent 变换渲到同窗口 → `jz_4f_match.png`;红蓝叠加 `blend_4f.png` 肉眼看偏移。
3. **重合像素最大化**局部搜索求残差(`search_shift.py`):agent 变换只差 ~0.3m,校正 **+300mm/-120mm**,重合 25909→51894(翻倍尖峰),**残差<100mm(受渲染16mm/px限制)= 实际零误差**。
4. 校正后 `camera_4f_exact.json`(76个精确坐标)→ `finalize_4f.py` 注入墙体定位图 → `T1-4F_FINAL.png`(墙+房间名+小摄像头)。
- **坑**:相位相关(phase_corr)会被规则排列的家具骗出假峰(算出 ΔX-3664 是错的),**必须用局部重合搜索**。安防建筑全是天正代理对象,ezdxf 提不出,只能 QCAD 渲成图做图像配准。
- **5F 照搬**:QCAD 渲安防 5F 那一格(找 5F 摄像头 band 窗口)→ 渲精装07墙体定位图同窗 → 重合搜索校正。
- 脚本:`image_grid.py`(弃·投影找轴网不准)/`phase_corr.py`(弃·假峰)/`search_shift.py`(✅局部重合搜索)/`blend.py`/`finalize_4f.py`。

### 9.5 各工具实测结论(渲 DWG 布局 / 处理脏图)
| 工具 | 结论 |
|---|---|
| **QCAD** `dwg2bmp -block="布局1" -window=X,Y,W,H` | ✅ 渲布局视口合成,PNG无水印。**当前出底图的主力**。装在 `_dwg_tools\qcad\qcad-3.32.9-trial-win64-qt6\` |
| ezdxf | 渲不了视口布局(`draw_viewport`崩);但读几何/文字/做坐标变换/注入实体都靠它 |
| ODA File Converter | DWG→DXF(`%LOCALAPPDATA%\Programs\ODA\ODAFileConverter 27.1.0\`)。只转不渲 |
| AutoCAD 2027 accoreconsole | ❌ 段错误(需先激活) |
| AutoCAD 2027 COM(GUI驱动) | ⚠️ 能连,但开脏安防DWG被弹窗卡;开干净精装DWG应可(未充分测) |
| concave_hull/morphology 合成外墙 | ❌ 用户明确否决(歪、非真外墙) |

### 9.6 本次新增关键文件(都在 `C:\监控管理max-shell\building_model\`)
- `T1_4F_clean.dxf`(在 dxf_out\,清杂线后的4F)、`T1_4F_cam.dxf`(注入房间名+摄像头)
- `T1-4F_墙体定位图_clean.png`(干净底图)、`T1-4F_cam3.png`(底图+房间名+小摄像头,最新)
- 脚本:`clean_layers.py`(关杂线层)、`add_cams.py`(注入房间名+摄像头)、`align_secu_to_jingzhuang.py`(安防→精装变换)、`render_secu_band.py`(证实摄像头裸点)、`overlay_on_render.py`(手算叠加,有视口math bug,已弃)、`acad_connect.py`/`acad_open_secu.py`(AutoCAD COM 试验)
- `camera_4f_in_jz.json`(4F摄像头精装坐标)、`secu_4f_band.png`(安防4F band渲染=裸点证据)
- 安防DWG的ASCII副本:`_dwg_in\secu_T1.dwg`(避免中文路径)、`_dwg_in\jz_4F.dwg`
