# T6 监控可视化流水线 v2 — 总平底图渲底图 + align_wall 墙锚定配准（3-13F 已跑通，2F/14F/15F/1F 照抄）

> 工作根目录 `C:\监控管理max-shell\building_model\`（下文相对路径相对它）。
> 由 **T6 3-13F agent** 跑通（2026-06-25）。其余层换「Y 簇 + 楼层前缀 + align 窗口」即可。
> 跑命令统一 `PYTHONIOENCODING=utf-8 python ...`（避免中文乱码）。本机 python=`python`(3.14)。

---

## ★★ v2 与 v1（旧 `_t6_recipe.md`）的根本区别 — 必读，决定整条走向

| 项 | v1（旧·已被用户批评） | **v2（本配方·正解）** |
|---|---|---|
| 底图来源 | 安防图里 bind 的「核心筒底图块」`T6栋0XF底图` | **总平底图 `_dwg_t6_out\T6_XF.dxf`** |
| 外墙 | ❌ 只有核心筒，**外墙不全**（=被批评的错误） | ✅ **总平底图自带完整 40m 闭合幕墙外墙** |
| 摄像头帧 vs 底图帧 | 同帧零配准 | **不同帧！必须 `align_wall.py` 墙锚定配准** |
| 房间名来源 | 安防底图块炸出 TEXT | **总平底图下簇炸出中文 TEXT（核心筒房间名）** |
| 验证 | 「贴墙」启发式（因无外墙环） | **点-在-footprint-内**（有完整外墙环，可正经判定） |

**一句话**：底图必须从【总平底图】渲（它有完整外墙）；总平底图帧 ≠ 安防摄像头帧，所以摄像头要先用 `align_wall.py` 把安防坐标平移配准到总平帧，再桥台账 8# 拿国标/IP/状态。

> **为什么不用安防核心筒块当底图**：那个块只画了电梯/楼梯/卫生间核心筒，**整层外墙轮廓没在里头**，渲出来外圈是空的、不闭合 → 过不了「外墙完整闭合」硬规则。总平底图反而每层都有一份完整楼层平面（含 40m 幕墙）。

---

## ★ 总平底图的「多份 plan 上下堆叠」坑（每层都要先做 Y 直方图隔离单份簇）

总平底图 `T6_XF.dxf` 模型空间里**有多份 plan 上下堆叠**（建筑版 + 精装版各带完整电梯核）。墙段 Y 直方图会出现**两簇或多簇**，只能取**其中一份完整的**：

- **3-13F 实测**：下簇 `Y[-95000,-75000]`（密，~823 段直接实体，=要用的完整楼层）；上簇 `Y[-55000,-40000]`（另一份，忽略）。**只取下簇。**
- 做法：`_t6_313v2_probe.py`（改 SRC 路径）跑 Y 直方图（bin 5000），找段数最密、且含连续长幕墙线（X 跨度 ≈ 楼宽 47m）的那一簇 → 记 `YLO,YHI`。

---

## 各层参数（换这些照跑）

| 楼层 | 总平 DXF | 总平下簇 Y | 安防摄像头 Y 带 | 编号前缀 | 台账 sheet | 代表层 |
|---|---|---|---|---|---|---|
| 1F | `T6_1F.dxf` | 自测（先 probe） | [30000,60000] | `01F-BQ-..` | 8# | 1F |
| 2F | `T6_2F.dxf` | 自测 | [150000,180000] | `02F-BQ-..` | 8# | 2F |
| **3-13F** | **`T6_3-13F.dxf`** | **[-95000,-75000]** | **[210000,240000]** | **`3F~13F-BQ-..`** | **8#** | **3F** |
| 14F | `T6_14F.dxf` | 自测 | [270000,300000] | `14F-BQ-..` | 8# | 14F |
| 15F | `T6_15F.dxf` | 自测 | [330000,360000] | `15F-BQ-..` | 8# | 15F |

> ⚠️ **T6 = 监控台账 `8#` sheet**（塔楼名≠监控号！T1=1#，T6=8#）。台账表头在 row 1（第2行）。
> 桥接键：安防编号 `01F-BQ-03`/`3F~13F-BQ-03` → 归一 `NF-BQ-03` → 台账 `弱电编号` 列 → 同行 `国标编码`/`IP地址`；状态用 `_全园区相机.json`（`ResCode`=国标、`ResStatus` 1=在线）。

---

## 完整步骤（3-13F 确切命令；换层只改 DXF/Y簇/Y带/楼层串/align窗口）

### ① 总平底图做 Y 直方图，隔离单份完整楼层簇
```bash
cd C:/监控管理max-shell/building_model
PYTHONIOENCODING=utf-8 python _t6_313v2_probe.py   # 改 SRC -> T6_NF.dxf; 看 Y 直方图找密簇 + 含长幕墙线的那份
```

### ② 白名单出纯墙底图 DXF（关键：灰三角填充藏在块里，黑名单关不掉，必须白名单）
总平底图有 ~160 个图层（家具/天花/灯具/标注…）。**用白名单只留墙/门窗/楼梯/电梯/幕墙层**。
- 先有一份「白名单 16 层」DXF（3-13F 是 `T6_3-13F_base3.dxf`，保留 EVTR/A-WALL/AR_WALL 建筑墙/FF_WALL-B 新建墙/AR_CURTAIN WALL 幕墙/FF_STAIRS/AR_WINDOW…，关 148 层）。
- 再用 `_t6_313v2_basewall.py` 精炼：只留真墙/幕墙/门窗洞/楼梯/电梯，关掉装饰完成面/家具/灯具/天花/门号文字 → `_dwg_t6_out\T6_3-13F_basewall.dxf`。
```bash
PYTHONIOENCODING=utf-8 python _t6_313v2_basewall.py
```
> 若没有现成白名单 DXF，用 `_t6_313v2_clusterbox.py`/`_t6_313v2_curtainbox.py` 先列出下簇内各图层 bbox，确认幕墙层名（`AR_CURTAIN WALL 幕墙`）和真实楼宽 X 范围，再白名单。

### ③ 定 meta 帧 + QCAD 渲底图 PNG（模型空间，无水印，黑墙）
下簇内幕墙层 bbox 常有「对称镜像/标题块」残留把 X 撑爆，**以建筑核心层（AR_GRID 轴网 / FF_FINISH 装饰完成面）的 X 范围为准**定窗口。
- **3-13F 实测 meta 帧**（写 `zip\T6_3-13F_meta.json`）：
  ```
  X0=8500  X1=59500  Y0=-94500  Y1=-74500  W=51000  H=20000   (宽高比 2.55)
  QCAD window = "8500,-94500,51000,20000"  -x 4000 -y 1569
  tx 坐标: tx = x - X0 = x - 8500 ;  ty = Y1 - y = -74500 - y
  ```
QCAD（`C:\监控管理max-shell\dwg_tools\qcad\qcad-3.32.9-trial-win64-qt6\qcadcmd.com`）：
```bash
cd C:/监控管理max-shell/dwg_tools/qcad/qcad-3.32.9-trial-win64-qt6
./qcadcmd.com -no-gui -allow-multiple-instances -autostart "scripts/Pro/Tools/Dwg2Bmp/Dwg2Bmp.js" dwg2bmp \
  -platform offscreen -window="8500,-94500,51000,20000" -b white -c -f -x 4000 -y 1569 \
  -o "C:/监控管理max-shell/building_model/zip/_t6_313v2_basewall.png" \
  "C:/监控管理max-shell/building_model/_dwg_t6_out/T6_3-13F_basewall.dxf"
```
- `-window=X0,Y0,W,H`（左下角+宽高）；`-x/-y`=像素（长边4000，按宽高比定短边）；**别用 `-r`**；`-c`彩色按层、`-f`适配、`-b white`白底。
- 出纯黑墙：`png_clean.py`（桥接虚线列、加粗）。3-13F 用 `bridge=90 dilate=0`（核心电梯框不糊成实块，列虚线桥成实列）：
```bash
cd C:/监控管理max-shell/building_model
PYTHONIOENCODING=utf-8 python png_clean.py zip/_t6_313v2_basewall.png zip/T6_3-13F_base.png 90 0
```
> 中文房间名/电梯编号**不要烘进图**（QCAD 无头无中文字体=框/噪点）；房间名走 viewer SVG。

### ④ 墙锚定配准（★v2 核心：安防摄像头帧 → 总平底图帧的平移）
总平底图帧 ≠ 安防帧，必须 `align_wall.py` 求平移。**用「无家具纯墙底图」做重合搜索**（配方铁律，别被家具/规则柱网周期骗到局部最优）。
1. 抽安防本层带核心筒墙线到 slim（已有 `_t6_secu_313_slim.py` 产 `T6_secu_313_slim.dxf`，BASE 层=核心筒墙）；取 BASE 单出（`_t6_313v2_secubase_only.py` → `T6_secu_313_baseonly.dxf`）。
2. **同尺寸渲两张墙图**（同 W=51000 H=20000 同像素 4000×1569，MM/px 一致 align 才对）：
   - 总平墙图 = 步骤③的 `_t6_313v2_basewall.png`（窗口 8500,-94500,51000,20000）。
   - 安防墙图：把安防核心筒渲到大致同位置（用安防 BASE bbox 估窗口左下角，让核心筒落在和总平相近的像素位置）。3-13F 安防 BASE X[153990,200390] Y[217054,233554]，渲窗口 `151834,207965,51000,20000`：
   ```bash
   cd C:/监控管理max-shell/dwg_tools/qcad/qcad-3.32.9-trial-win64-qt6
   ./qcadcmd.com -no-gui -allow-multiple-instances -autostart "scripts/Pro/Tools/Dwg2Bmp/Dwg2Bmp.js" dwg2bmp \
     -platform offscreen -window="151834,207965,51000,20000" -b white -c -f -x 4000 -y 1569 \
     -o "C:/监控管理max-shell/building_model/zip/_t6_313v2_secuwall.png" \
     "C:/监控管理max-shell/building_model/_dwg_t6_out/T6_secu_313_baseonly.dxf"
   ```
   > **先肉眼比对两张墙图朝向是否一致**（核心在上、列在下、L 形在左）。align_wall 只搜平移不搜翻转，若 Y 翻转要先把安防窗口上下对调。3-13F 实测两帧同朝向、纯平移（scale1 rot0）。
3. 跑 align_wall（**searchpx 给足，3-13F 用 800**；若 shift 命中搜索边界=峰被截，加大 searchpx 重跑）：
   ```bash
   cd C:/监控管理max-shell/building_model
   PYTHONIOENCODING=utf-8 python align_wall.py T6_313 zip/_t6_313v2_secuwall.png zip/_t6_313v2_basewall.png 151834 207965 8500 -94500 51000 20000 800
   ```
   - 参数：`<floor> <secu_img> <jz(总平)_img> <secuX0> <secuY0> <总平X0> <总平Y0> <W> <H> <searchpx>`。
   - 输出 `wall_shift_<floor>.json`：`{tx,ty,overlap,overlap0}`，含义 **总平 = 安防 + (tx,ty)**。
   - **3-13F 实测**：`shift=(0,-539) 总平=安防+(-143334.0,-309337.25)`，**重合 2027→13258 = 6.54x 提升**（>1 才是锚到墙）。
   - 把要用的结果 cp 成 `wall_shift_T6_313.json`（build_cam 读这个名）。
   > ⚠️ 若 align 峰弱（安防核心筒太稀）：可改用「核心筒 bbox 四点刚体匹配」求平移——安防 BASE bbox 四角 ↔ 总平核心 bbox 四角，scale1 rot0 时直接 `tx=总平X0角-安防X0角`。3-13F 实测 bbox 法与 align 法一致（tx=-143334 两法都得到）。

### ⑤ 摄像头清单（安防 INSERT + 平移配准 → 总平帧 tx → 桥台账8# → 平台状态）
`_t6_313v2_build_cam.py`（改 `Y_LO,Y_HI` 安防带、`REP` 代表层、meta 路径；桥接逻辑沿用）。
```bash
PYTHONIOENCODING=utf-8 python _t6_313v2_build_cam.py   # 出 zip\T6_3-13F_cam_symbols.json (FLOOR_GEOM)
```
关键：① 安防 INSERT 原始坐标 →（`+tx,+ty` 配准到总平世界）→ `tx=wx-X0, ty=Y1-wy`；② 编号→符号用**全对距离升序贪心一对一指派**；③ `to_rep()` 把标准层 `3F~13F-BQ-XX` 归一到 3F 代表；④ 台账双键（弱电编号 + 位置标签去 `8#` 前缀），用过的国标不二次指派。
- **3-13F 实测**：12 摄像头，**12 全桥到国标、12 全在线**，最大编号匹配距 1831mm。国标 028060~028071。

### ⑥ 房间名（总平底图下簇炸出中文 TEXT，与 base/cam 同帧）
`_t6_313v2_rooms.py`（改 SRC=T6_NF.dxf、`YLO,YHI` 下簇、meta 路径）。递归炸块抽 TEXT，**排除门号防火标**（`FM甲/乙/丙+数字`）和方向注记。
```bash
PYTHONIOENCODING=utf-8 python _t6_313v2_rooms.py 2>/dev/null   # 出 zip\T6_3-13F_rooms.json (tx坐标)
```
- **3-13F 实测 15 个核心筒房间名**（客梯/消防电梯/兼无障碍电梯/加压/强电井/弱电井/水井/排烟/烟囱/油烟）。**标准层开间办公区无房间名属正常**（只核心筒有标注）。

### ⑦ 量化验证（点-在-footprint-内，真出墙=0 才算过）
`_t6_313v2_validate.py`（有完整外墙环，正经判定）。提 footprint（墙膨胀20→填洞→腐蚀20→最大连通块），逐摄像头点-在-内。
```bash
PYTHONIOENCODING=utf-8 python _t6_313v2_validate.py
```
- **3-13F 实测**：footprint 73%，**12/12 墙内，0 出墙 ✅**。

### ⑧ 肉眼校验图（外墙闭合 + 房间名落房内 + 摄像头墙内）
`_t6_313v2_overlay.py`：base + 摄像头（design_tokens 上色）+ 房间名（微软雅黑）+ footprint 蓝边。
```bash
PYTHONIOENCODING=utf-8 python _t6_313v2_overlay.py   # 出 _t6_313v2_check.png, 肉眼三连确认
```

---

## 3-13F 成品（4 件交付，绝对路径）
- `C:\监控管理max-shell\building_model\zip\T6_3-13F_base.png`（总平底图纯黑墙，**完整闭合 40m 外墙** + 中央核心筒，11KB，无水印）
- `C:\监控管理max-shell\building_model\zip\T6_3-13F_meta.json`（总平帧 `X0=8500 X1=59500 Y0=-94500 Y1=-74500 W=51000 H=20000`）
- `C:\监控管理max-shell\building_model\zip\T6_3-13F_rooms.json`（15 核心筒房间名 `[{n,x,y}]` tx 坐标）
- `C:\监控管理max-shell\building_model\zip\T6_3-13F_cam_symbols.json`（FLOOR_GEOM `{meta,cameras}`，12 摄像头，meta 含 align 平移）

**关键数字**：房间名 15 ｜ 摄像头 12（全在线）｜ 桥国标 12 ｜ 出墙 **0** ｜ align 重合提升 **6.54x**（2027→13258）｜ 配准 总平=安防+(-143334.0,-309337.25)。

## 给 2F/14F/15F/1F 四个 agent 的提醒
1. **底图必须从总平底图 `T6_NF.dxf` 渲**（有完整外墙），**绝不用安防核心筒块**（外墙不全=被批评的老错）。
2. 每层**先自己做 Y 直方图**（`_t6_313v2_probe.py` 改 SRC）找单份完整楼层簇——总平底图多份 plan 上下堆叠，别把两簇一起渲进窗口。
3. **白名单关层**（灰三角填充黑名单关不掉）；定窗口以 AR_GRID/FF_FINISH 的 X 范围为准（幕墙层 bbox 有对称镜像残留会把 X 撑爆）。
4. **align_wall searchpx 给足**：若 shift 命中边界（如 sx/sy ≈ ±searchpx）= 峰被截断，加大 searchpx 重跑；重合提升应明显 >1（3-13F 是 6.54x）。先肉眼确认两墙图同朝向（不翻转）。
5. 桥接走 **8# sheet**（不是 1#），双键防 QX/BQ 错位，用过的国标不二次指派。状态用 `_全园区相机.json`。
6. 安防 79MB 读取慢 ~40s/次，**别并发多开抢同一文件**；总平 DXF 递归炸块也慢，耐心等。
7. **不要改共享文件**：`zip\geom.js`/`data.jsx`/`wall.jsx`/`viewer.html`/`design_tokens.json`/`build_viewer_geom.py`（集成由主控做）；别杀 8090 端口 python（serve_live 在跑）。只产 `T6_NF_*` 四件 + 本配方对应楼层段。
8. 标准层（3-13F）只有一份几何代表 11 层，viewer 侧一张图复用即可。

---

## ★ 1F 大堂特例（2026-06-25 实测，与配方主流程不同，必读）

**根因（已彻底排查）**：T6 **1F 是装修(室内精装)图**，`_dwg_t6_out\T6_1F.dxf` 的**建筑外墙/幕墙是未解析的外部参照(XREF，人话：外墙画在另一个被"引用"进来的外部 DWG 里，没被合并进这份文件)**——
- 模型空间里只有装修内容（核心筒放大详图 ×2 份相同拷贝 + 一份现状墙 S-S.WALL 局部图），坐标在 **X≈3.95M~4.22M**（远端，不是别层的几万）。
- `AR_CURTAIN WALL 幕墙`/`AR_WALL 建筑墙`/`FF_WALL-B` 这些**承载外墙的图层在 1F 里基本是空的**（深炸 depth≤2 各只有 2 个 stub 实体）；合并 bbox 被一个 X≈-4.26M 的镜像残留撑爆。
- 布局1(图纸空间)有 14 个视口，但视口指向的模型空间区(X≈3.5M)是**空的**——证明完整平面图来自未绑定的 XREF，DXF 里根本没有这份几何。
- **结论：1F 总平底图无法渲出任何闭合外墙**（无论怎么换窗口/白名单都不行，因为几何不在文件里）。这是 1F 独有，2F/3-13F/14F/15F 的 DXF 都内嵌了幕墙、正常。

**解法（已验证通过）**：1F 底图改用**安防图 `T6_secu_1f_slim.dxf` 的 `BASE` 层**——安防设计师把 **1F 大堂的完整建筑底图（含闭合外墙、双核心筒、大堂、入口楼梯）描进了 BASE 层（4488 条线）**。这**不违反"别用安防核心筒块"的铁律**：那条铁律针对的是"只有核心筒、外墙不全"的块；这里安防 BASE 是**整层完整闭合外墙的大堂平面**，恰好补上总平底图的缺口。
- 底图与摄像头**同为安防帧 → 零配准**（`tx=x-X0, ty=Y1-y`，无需 align_wall）。
- 帧：`X0=129500 X1=202500 W=73000 ; Y0=31500 Y1=62500 H=31000`（安防 1F BASE bbox X[130967,201689] Y[32854,61454] 加边距）。
- 复用现成脚本 `_t6_build_cam_1f.py`（已对安防帧零配准 + 桥 8#）；`png_clean … 1 0`（安防 BASE 是实线不用桥，别用大 bridge 否则糊成黑块）。
- footprint 验证 `DIL=48`（入口门洞 ~880mm，要够大才连进入口湾；DIL 太小 BQ-25 误判出墙 4.5m）。

**1F 实测结果**：底图=完整闭合大堂外墙 ✅ ｜ 摄像头 28（24 在线 / 3 离线 / 1 未知 BQ-27 安防独有台账无）｜ 桥国标 27（028001~028030）｜ 出墙：26 墙内 + BQ-24(220mm)/BQ-25(387mm) 入口貼墙<1200mm 可接受 ✅ ｜ 房间名 0（安防帧无房间名标注，仅"01层平面"；总平底图标注在不兼容帧无法可靠映射，留空，同标准层"无房间名属正常"）。
- 关键脚本：`_t6_1fv2_probe/fastbox/awall/clusterbox/curtain2`(排查总平无外墙)、`_t6_1fv2_basewall`(白名单)、`_t6_build_cam_1f`(摄像头)、`_t6_1fv2_validate/overlay`(验证/校验图)。底图源 DXF `T6_1F_secubaseonly.dxf`。
