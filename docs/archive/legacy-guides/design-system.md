# design-system.md — 宇视监控可视化 · 视觉宪法

> 所有 sub 动手前必须读本文件。这是并行开发的"共享大脑",冲突与不一致都靠它消除。
> 方向已定：**浅色专业化**——保留现有 oklch 色板与暗色视频块，只提升信息密度 / 对比层级 / 专业安防感，**不换主题色**。

## 1. 开发与验证方式（所有 sub 通用）

- 入口：`building_model/zip/监控查看桌面.html`（React 18 + Babel standalone，CDN 加载）。
- 7 个源文件：`data / icons / feeds / building / floor / playback / app .jsx` + `styles.css`。
- **改 jsx/css → 浏览器刷新即见效，无需 build。**（`1F_viewer.html` / `build_viewer*.py` 是 DXF 底图工具，另一条线，别碰。）
- 验证：playwright 打开 `file:///C:/监控管理max/building_model/zip/监控查看桌面.html` 截图；确认无 console 报错。
- 数据规模：3 层（F5/F4/F1），每层数十~95 个相机；状态由 `camStatusReal` 算（online/alarm/offline）。

## 2. 色板（沿用 styles.css `:root`，**勿改 token 名**，可新增）

| 用途 | token | 说明 |
|------|-------|------|
| 背景/表面 | `--bg` `--surface` `--surface-2/3` | 冷中性浅灰蓝 |
| 边框 | `--border` `--border-soft` `--border-strong` | |
| 文字 | `--text` `--text-dim` `--text-faint` | 三级灰 |
| 品牌蓝 | `--accent` `--accent-soft` `--accent-line` | 唯一品牌色 |
| 在线 | `--online` `--online-soft` | 绿 |
| 报警 | `--alarm` `--alarm-soft` | 红 |
| 离线 | `--offline` `--offline-soft` | 灰 |
| 预警 | `--warn` | 黄 |
| 视频块 | `--feed-0/1/edge` | 暗色（即便浅色主题，画面块也是深的） |

字体：`--sans`=Schibsted Grotesk；`--mono`=JetBrains Mono（**所有编号/数字/编码必须用 mono**）。
圆角 `--radius`(12)/`--radius-sm`(8)/`--radius-lg`(16)；阴影 `--shadow-1/2/3`。

## 3. ★ 摄像头表示规范（sub-cam 核心交付）

现状问题：平面图点位只是 `r=1.3` 小圆点，hover 才出锥；类型全不分；状态只靠颜色。要改成：

1. **按类型给不同图标**（`icons.jsx` 加 3 个 marker 生成器）：
   - `bullet` 枪机 = 矩形机身 + 镜头，定向、视野锥窄长。
   - `dome` 半球 = 半圆顶，吸顶广角，视野锥宽。
   - `ptz` 云台 = 圆 + 旋转弧标记，视野锥可较长。
2. **数据补类型**（`data.jsx`）：现所有 `type` 都是 `"dome"`。优先查 `_相机编码.json` 真实型号；查不到按 `place` 启发式：走廊/大堂/电梯厅/路演→`bullet` 或 `ptz`，会议/办公/机房→`dome`。给每个相机写定 `type`。
3. **视野锥常驻**（不只 hover）：方向取 `dir`，长短/张角体现覆盖范围（用 `conePath`，按类型给不同 reach/spread）；锥半透明，避免盖住房名。
4. **状态用形状编码（不只颜色）**：在线=实心；报警=双环光晕 + 脉冲；离线=虚线环 + 斜杠、**无锥**；`reserved:true` 预留点位=淡显虚线、明确"预留"。
5. **编号常驻**（小号 mono），hover/选中出名称气泡（复用 `.plan-tip`）。

视觉示例见会话中那张 `camera_marker_redesign_spec` 示意图。

## 4. 顶栏 / 外壳规范（sub-shell）

- 修 `.brand-text` 串字：约束 `.brand` 宽度、`b/span` 都 `white-space:nowrap`、必要时缩字号。
- 修 `.stat-pill`（报警/在线）文字换行错位：整体 `nowrap`、`flex-shrink:0`。
- 提密度：顶栏 56px 内紧凑排布；保持 KPI 一眼可读。
- 浅色专业化：加强分隔线/层级，不换 `--accent`。

## 5. ★ 文件边界与协作纪律（防 merge 冲突，铁律）

| sub · 分支 | 只能改这些文件 | 各自样式写到 |
|-----------|---------------|-------------|
| `sub-cam` · `ui-cam` | `icons.jsx` `floor.jsx` `data.jsx` | `styles-cam.css` |
| `sub-shell` · `ui-shell` | `app.jsx` `styles.css` `监控查看桌面.html` | `styles.css` |
| `sub-3d` · `ui-3d` | `building.jsx` | `styles-3d.css` |
| `sub-playback` · `ui-playback` | `playback.jsx` `feeds.jsx` | `styles-playback.css` |

- **只有 `sub-shell` 能改 `styles.css` 和入口 html。** 其他人新增样式一律写进自己的 `styles-X.css`（入口已挂载，勿动 link）。
- 同一个 jsx 不允许两个 sub 同时改。`data.jsx` 归 sub-cam，其他 sub 只读。
- 提交信息写清"改了什么、为什么"。

## 6. 每个 sub 的验收清单

- [ ] 按本文件规范实现，未越界改他人文件。
- [ ] playwright 截图佐证（至少 plan 视图 + 一个交互态）。
- [ ] 浏览器 console 无报错；三视图 plan/wall/dual 不崩。
- [ ] 返回：改动摘要 + 截图路径 + 自检结论。

## 7. ★ 校验图文字规范（数据生产验收用，2026-07-03 用户钦定）

> 校验图 = 数据生产过程中脚本渲出来**给人验收**的 PNG（`*_check.png` / `*_walls.png` / `png_clean.py` 产物等），不是 viewer 成品。以往各脚本各写各的文字色，深浅不一、验收时费眼。现固定：

- **区域 / 房间名文字：一律纯黑 `#000000`、常规字重（不加粗）**，字号 / 字重以金标准 `style_T4_3F.png` 为准（细黑线感，切勿加粗）。如需压在墙线 / 家具上，可加**细白描边**（`paintOrder=stroke` 或 matplotlib `path_effects`，**描边要细，不得使字显粗**）。**禁止灰色（如旧的 `#5a6472`）、彩色，也禁止加粗。**
- **例外——"信号色"不动**（这些元素靠颜色传达对错，全黑就失去校验意义）：
  - 出墙 / 报错标记 = **红**
  - 摄像头点 = **按状态色**（在线绿 / 报警红 / 离线灰）
  - 外墙轮廓 = 真实细墙线闭合（黑色，但**与内墙/家具同粗、不加粗**，以金标准 `style_T4_3F.png` 为准；早先"加粗/dilate"已废弃，做出来是丑粗线）
- 一句话原则：**中性的"名字类"文字统一纯黑；只有会传达对错的"信号类"元素才保留颜色。**
