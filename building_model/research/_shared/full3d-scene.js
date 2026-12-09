/* ============================================================
   full3d-scene.js —— `d-marking-full3d/v1` 产物的**唯一**渲染实现
   ------------------------------------------------------------
   产物由 `d-marking-3d/build_full3d.py` 生成：ezdxf 把整张 DXF 画一遍，
   我们接住线段 / 填充 / 文字，再按图层语义挤出墙、柱、减速带、护角、电梯门标，
   并按图纸签名认出电梯厅入口标识。方法与验收见 docs/SOP-整张图纸转全要素3D.md。

   ★ 两个页面共用这一份，**不要再写第二份**：
       research/d-marking-3d/                     独立核查页（全图层开关、三种视角）
       research/campus-layered-overview/prototype-ui/   园区 3D 的地下车库
     CLAUDE.md 里 `plan-scene-3d.js` 被复制成两份的教训就在眼前：
     改完 `_shared` 后浏览器实拍，外墙还是玻璃，因为那个页面走的是自己那份。

   坐标约定（与产物一致）：
     产物 x 向右、y 为图纸 Y（向上为正），单位米；
     three.js 里 **z = -y**，本模块统一在这里换，调用方不要再翻。
     `offsetX` / `offsetZ` 是**three.js 系**的平移（园区 3D 要把每层挪到原点居中）。
   ============================================================ */

export const FULL3D_SCHEMA = "d-marking-full3d/v1";

/** 文字贴图分辨率：0.4 m 高的字 → 32 px。再高图集页数会爆。 */
const PX_PER_M = 80;
const ATLAS_SIZE = 4096;
const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

/* ── 地面那一叠的深度策略（2026-09-01 重做）───────────────────────────
   用户实测："明明原图是直线，在咱们的系统里成了弯的"。实拍确认：本该是实线的
   车位分隔线渲染成断断续续、还发波的虚线。

   根因是 **z-fighting**，不是几何错（源图 22402 条线里 21386 条严格轴对齐，
   最大偏差 5.7 m 差 12 mm，是图纸自己就这样）。原来的做法是把 59 个填充组
   按绘制顺序每组抬 0.1 mm，靠深度缓冲分先后 —— 可 400 m 跨度、6000 m 远平面的
   深度缓冲根本分辨不了 0.1 mm，于是"谁在上面"变成逐像素抖动，直线就碎成了波浪。
   polygonOffset 只会让它更糟：偏移量按三角形的深度斜率算，而地面在屏幕上
   斜率处处不同，于是抖动还带梯度。

   现在：**地面要素全部放在同一个高度，且一律不写深度**（depthWrite:false），
   顺序完全交给 renderOrder（= 图纸绘制顺序）。同高 + 不写深度 = 深度上永远
   打平，后画的一定盖住先画的，和 CAD 的画法一模一样，物理上不可能再抖。
   立体件（墙/柱/减速带…）照常写深度，画在地面之后，所以仍然正确遮挡地面。
   ────────────────────────────────────────────────────────────────── */
const Z_GROUND = 0.004;      // 地面这一叠统一高度
const Z_TEXT = 0.006;        // 文字略高一点点，只为在正交俯视下不被地面反噬

/** renderOrder 分段：地面填充 < 地面线条 < 文字 < 立体件 < 电梯厅高亮 */
const ORDER_FILL = 10;
const ORDER_LINE = 2000;
const ORDER_TEXT = 3000;
const ORDER_SHADOW = 5;
const ORDER_SOLID = 4000;
const ORDER_LOBBY = 5000;

/* ── 地面配色：**只有一套，就是图纸原色** ──────────────────────────────
   一段来回值得记死在这里，别再走一遍：
   · 2026-09-01 用户说"整片彩色看着像图纸摊在地上"，选了"降饱和 + 打光"；
   · 我按 saturation 0.42 × lightness 0.40 压下去，又把分区色排到最底层，
     结果被灰底和黑车道盖住，**整层灰黑一片，哪块是几号楼完全看不出来**；
   · 2026-09-02 用户看实拍后：「你还是使用你最开始做的那版」「我最喜欢这一版，
     这里的透视关系、渲染是我最喜欢的」，并且「不需要加切换深色调的开关」。

   结论：**分区漆色是这张图最有信息量的东西**（一眼看出车位归哪栋楼），
   不能为了"像 3D"把它压没。纵深由接地阴影 + 墙柱受光去给，不靠压暗地面。
   降饱和那条路已整条删掉 —— 留着开关只会让下一个人再纠结一次。 */

/* ── 地面漆的叠放顺序与配色（2026-09-01，对着 CAD 看图王的实际观感调）──
   用户给了一张 CAD 里的截图当参照：**分区漆只在停车岛四周露出一条边**，
   中间的行车道和车位区是深灰，白线压在最上面。我们原来的顺序是按
   "实体在 DXF 里首次出现"排的 —— 那是**块遍历顺序**，不是 CAD 的绘制顺序，
   于是分区色盖住了行车道，整层变成一片橙红。

   这里对四个地面漆图层写死顺序（数字小的在底下），其余组保持自然顺序排在上面。
   同时按用户要求把**机动车行驶轨道涂成黑色**，让车怎么走一眼看得出来。 */
/** 地面漆色一律用图纸原色，不再覆盖。
    历史：2026-09-01 曾按要求把 `0-行车道` 涂黑（0x0e1116）。2026-09-02 用户改口：
    「图纸里机动车道是灰色的，而我们的没有显示出来」——之前它"没显示"的真因是
    提取器没按 CAD 的 SORTENTSTABLE 绘制顺序画，行车道被后画的分区色 100% 盖住
    （见 build_full3d.py 的 entities_in_redraw_order）。顺序修好后行车道本身就是
    图纸的灰 #b2ada9，所以这里清空。要再涂黑就加回 `"0-行车道": 0x0e1116` 一行。 */
export const GROUND_COLOR_OVERRIDE = {};

export const FULL3D_KIND_LABEL = {
  line: "线条", fill: "填充", text: "文字",
  wall: "墙体", wall_single: "单线墙(薄板)", column: "柱",
  evdoor: "电梯门标", shaft: "电梯井", bump: "减速带", guard: "护角",
  lobby: "电梯厅高亮", shadow: "接地阴影",
};

/** 立体件配色。`bump: null` = 用图纸自己的颜色（减速带就是黄黑相间的）。 */
export const FULL3D_SOLID_STYLE = {
  wall: { color: 0xcfd6de, opacity: 1 },
  wall_single: { color: 0x8fa3b8, opacity: 0.85 },
  column: { color: 0xaeb7c2, opacity: 1 },
  evdoor: { color: 0xffd23f, opacity: 0.7 },
  shaft: { color: 0xffd23f, opacity: 0.35 },
  bump: null,
  guard: { color: 0xe03b3b, opacity: 1 },
};

/** 拉层高滑杆时该跟着变的类别（平铺要素不跟着长高）。 */
export const FULL3D_HEIGHT_KINDS = new Set(["wall", "wall_single", "column", "evdoor", "shaft"]);

/* ── 墙面的身份（2026-09-08）────────────────────────────────────────────
   地下换成 full3d 之后，墙不再是 `wall_axes` 里那种"一堵一条、自带 id"的线段，
   而是 `solids` 里按 (类别, 图层) 分组的**多边形面**，产物**没有给它们 id**。
   于是园区 3D 的"选墙删除"点的是早已不渲染的老墙轴 —— 用户 2026-09-08 报的
   「画墙和选墙删除功能有问题」就是这个：选中的东西和看见的东西不是一回事。

   id 用**几何指纹**（外环包围盒中心，厘米）而不是数组下标：产物重跑之后
   下标会整体错位（删一堵墙变成删另一堵），几何没变则指纹不变。
   ★ floor-edit.js 的拾取代理和这里的隐藏判定必须用同一个函数算 id，
     各抄一份的表现是"点得中却删不掉"。
   ──────────────────────────────────────────────────────────────────── */
export const FULL3D_WALL_KINDS = new Set(["wall", "wall_single"]);

export function full3dWallFaceId(kind, ring) {
  if (!ring?.length) return null;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return null;
  const cx = Math.round(((minX + maxX) / 2) * 100);
  const cy = Math.round(((minY + maxY) / 2) * 100);
  // ★ 中心点**不足以**区分：B2/B3/B4 各有一对墙面共用同一个包围盒中心
  //   （同一堵墙上下叠着的两段）。三层实测加上尺寸后 1434/855/317 面全部唯一。
  const w = Math.round((maxX - minX) * 100);
  const h = Math.round((maxY - minY) * 100);
  return `f3w-${kind === "wall_single" ? "s" : "w"}-${cx}-${cy}-${w}x${h}`;
}

/**
 * 产物里所有**墙面**，摊平成一条条可拾取、可删除的记录。
 * 给园区 3D 的"选墙删除"用；渲染侧靠同样的 id 决定隐藏哪一块。
 *
 * @returns [{id, kind, layer, rings, z, h, rect:[minX,minY,maxX,maxY]}]（产物坐标，米）
 */
export function full3dWallFaces(data) {
  const out = [];
  for (const entry of data?.solids || []) {
    if (!FULL3D_WALL_KINDS.has(entry.k)) continue;
    for (const it of entry.items || []) {
      const rings = it.r;
      const id = full3dWallFaceId(entry.k, rings?.[0]);
      if (!id) continue;
      let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
      for (const [x, y] of rings[0]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      out.push({
        id, kind: entry.k, layer: entry.l, rings,
        z: it.z || 0, h: it.h, rect: [minX, minY, maxX, maxY],
      });
    }
  }
  return out;
}

/** 电梯厅入口标识的统一高亮。青色刻意避开地坪漆的五种分区色（橙/红/绿/紫/鲑红）。
 *
 * ★ 2026-09-08 调强。原来 `boxAlpha 0.16 / haloPad 0.45`，在整层俯视
 *   （B2 跨 278 m、B3 跨 380 m）下**基本看不见** —— 用户圈着 B2 那 9 个
 *   电梯厅问"这里做一个高亮的显示"，其实高亮一直在，只是弱到看不出来。
 *   一个 5×7 m 的框放在 380 m 的图里本来就只有几个像素，光靠体块不够，
 *   所以同时补了**楼栋号的 DOM 牌子**（见 app.js buildUndergroundFloorDetail）。
 *   人工标记区那边踩的是同一个坑（0.17 → 0.24）。
 */
export const LOBBY_STYLE = {
  color: 0x5cc8ff, edge: 0xbfefff, height: 3.2, boxAlpha: 0.26, haloPad: 1.3,
};

/* ---------- 小工具 ---------- */

/** "#RRGGBB" / "#RRGGBBAA" → {rgb, a}。产物里的颜色是 ezdxf 解析 CAD 后的结果。 */
export function parseFull3dColor(hex) {
  const s = String(hex || "#ffffff");
  const rgb = parseInt(s.slice(1, 7), 16);
  const a = s.length >= 9 ? parseInt(s.slice(7, 9), 16) / 255 : 1;
  return { rgb: Number.isFinite(rgb) ? rgb : 0xffffff, a };
}

function ringArea(r) {
  let s = 0;
  for (let i = 0, n = r.length; i < n; i += 1) {
    const [x1, y1] = r[i];
    const [x2, y2] = r[(i + 1) % n];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

/**
 * 多边形（外环 + 洞）三角化。外环统一逆时针、洞统一顺时针，
 * 否则 ShapeUtils 会把洞当成外环，填充出现"补丁"。
 */
function triangulate(THREE, poly) {
  let outer = poly[0];
  if (!outer || outer.length < 3) return null;
  if (ringArea(outer) < 0) outer = outer.slice().reverse();
  const holes = poly.slice(1)
    .filter((h) => h.length >= 3)
    .map((h) => (ringArea(h) > 0 ? h.slice().reverse() : h));
  const contour = outer.map(([x, y]) => new THREE.Vector2(x, y));
  const holesV = holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
  let tris;
  try {
    tris = THREE.ShapeUtils.triangulateShape(contour, holesV);
  } catch (error) {
    return null;
  }
  if (!tris.length) return null;
  return { pts: contour.concat(...holesV), tris, rings: [contour, ...holesV] };
}

/* ---------- 忠实层：线段 ---------- */

function buildLines(THREE, entry, ctx) {
  const xy = entry.xy;
  const n = xy.length / 4;
  const pos = new Float32Array(n * 6);
  for (let i = 0, j = 0; i < xy.length; i += 4, j += 6) {
    pos[j] = xy[i] - ctx.offsetX; pos[j + 1] = Z_GROUND; pos[j + 2] = -xy[i + 1] - ctx.offsetZ;
    pos[j + 3] = xy[i + 2] - ctx.offsetX; pos[j + 4] = Z_GROUND; pos[j + 5] = -xy[i + 3] - ctx.offsetZ;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const { rgb, a } = parseFull3dColor(entry.c);
  const mat = new THREE.LineBasicMaterial({
    color: rgb,
    transparent: a * ctx.dim < 1,
    opacity: a * ctx.dim,
    depthWrite: false,        // ★ 和填充同高，靠 renderOrder 压在填充之上，见文件头
  });
  const obj = new THREE.LineSegments(geo, mat);
  obj.renderOrder = ORDER_LINE;
  return { obj, count: n };
}

/* ---------- 忠实层：填充 ---------- */

function buildFills(THREE, entry, groupIndex, ctx) {
  const pos = [];
  const idx = [];
  // 全部同高（见文件头的深度策略）；叠放顺序完全交给 renderOrder，
  // 而 renderOrder 就是产物里的组序 = 实体在 DXF 里首次出现的顺序。
  let count = 0;
  for (const poly of entry.p) {
    const t = triangulate(THREE, poly);
    if (!t) continue;
    const base = pos.length / 3;
    for (const p of t.pts) pos.push(p.x - ctx.offsetX, Z_GROUND, -p.y - ctx.offsetZ);
    for (const [a, b, c] of t.tris) idx.push(base + a, base + b, base + c);
    count += 1;
  }
  if (!count) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const { rgb, a } = parseFull3dColor(entry.c);
  // 一律图纸原色（GROUND_COLOR_OVERRIDE 现在是空的，留着接口以备覆盖）
  const color = (entry.g && ctx.layerName in GROUND_COLOR_OVERRIDE)
    ? GROUND_COLOR_OVERRIDE[ctx.layerName]
    : rgb;
  const mat = new THREE.MeshBasicMaterial({
    color, side: THREE.DoubleSide,
    transparent: a * ctx.dim < 1, opacity: a * ctx.dim,
    depthWrite: false,        // ★ 关键：同高 + 不写深度 = 不可能 z-fighting
  });
  const obj = new THREE.Mesh(geo, mat);
  // 叠放顺序完全照产物里的组序（= 实体在 DXF 里首次出现的顺序），
  // 就是图纸自己的画法。**不要重排** —— 重排会把分区色埋掉。
  obj.renderOrder = ORDER_FILL + groupIndex;
  return { obj, count };
}

/* ---------- 忠实层：文字（canvas 图集） ---------- */

/**
 * 文字**不转字形轮廓**：中文字形每个几百个点，几千条文字会比整张图还大。
 * 产物给的是字符串 + 世界坐标四边形，这里用 canvas 画进图集再贴上去，
 * 位置 / 大小 / 旋转 / 宽度因子都忠实，只有字体换成了系统黑体。
 */
class TextAtlas {
  constructor(size = ATLAS_SIZE) {
    this.size = size;
    this.pages = [];
    this.newPage();
  }

  newPage() {
    const c = document.createElement("canvas");
    c.width = this.size;
    c.height = this.size;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "alphabetic";
    const page = { canvas: c, ctx, x: 0, y: 0, rowH: 0, texture: null };
    this.pages.push(page);
    return page;
  }

  alloc(w, h) {
    const pad = 2;
    let page = this.pages[this.pages.length - 1];
    if (page.x + w + pad > this.size) { page.x = 0; page.y += page.rowH + pad; page.rowH = 0; }
    if (page.y + h + pad > this.size) { page = this.newPage(); }
    const slot = { page: this.pages.length - 1, x: page.x, y: page.y, w, h };
    page.x += w + pad;
    page.rowH = Math.max(page.rowH, h);
    return slot;
  }
}

function buildTexts(THREE, texts, ctx) {
  if (!texts?.length) return { objects: [], count: 0, pages: 0 };
  const atlas = new TextAtlas();
  const measureCtx = document.createElement("canvas").getContext("2d");
  measureCtx.font = `100px ${FONT}`;
  const batches = new Map();   // `${layer}|${page}` → 顶点数组
  let count = 0;
  for (const t of texts) {
    const q = t.q;
    const W = Math.hypot(q[2] - q[0], q[3] - q[1]);
    const H = Math.hypot(q[4] - q[2], q[5] - q[3]);
    if (!(W > 0.01) || !(H > 0.01)) continue;
    if (ctx.minTextHeightM && H < ctx.minTextHeightM) continue;
    const m = measureCtx.measureText(t.t);
    const w100 = (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || 0);
    const h100 = (m.actualBoundingBoxAscent || 0) + (m.actualBoundingBoxDescent || 0);
    if (!(w100 > 0) || !(h100 > 0)) continue;
    const Hpx = Math.min(96, Math.max(10, Math.round(H * PX_PER_M)));
    const Wpx = Math.min(3000, Math.max(4, Math.round((Hpx * W) / H)));
    const slot = atlas.alloc(Wpx, Hpx);
    const page = atlas.pages[slot.page];
    const c2d = page.ctx;
    c2d.save();
    c2d.translate(slot.x, slot.y);
    c2d.scale(Wpx / w100, Hpx / h100);
    c2d.font = `100px ${FONT}`;
    c2d.fillStyle = "#ffffff";
    c2d.fillText(t.t, m.actualBoundingBoxLeft || 0, m.actualBoundingBoxAscent || 0);
    c2d.restore();

    const key = `${t.l}|${slot.page}`;
    let b = batches.get(key);
    if (!b) { b = { pos: [], uv: [], col: [], idx: [], layer: t.l, page: slot.page }; batches.set(key, b); }
    const S = atlas.size;
    const u0 = slot.x / S;
    const u1 = (slot.x + Wpx) / S;
    const vTop = 1 - slot.y / S;
    const vBot = 1 - (slot.y + Hpx) / S;
    const { rgb } = parseFull3dColor(t.c);
    const cr = ((rgb >> 16) & 255) / 255;
    const cg = ((rgb >> 8) & 255) / 255;
    const cb = (rgb & 255) / 255;
    const base = b.pos.length / 3;
    // q 的四点是 (minx,miny)(maxx,miny)(maxx,maxy)(minx,maxy) = 左下 右下 右上 左上
    const uvs = [[u0, vBot], [u1, vBot], [u1, vTop], [u0, vTop]];
    for (let i = 0; i < 4; i += 1) {
      b.pos.push(q[i * 2] - ctx.offsetX, Z_TEXT, -q[i * 2 + 1] - ctx.offsetZ);
      b.uv.push(uvs[i][0], uvs[i][1]);
      b.col.push(cr, cg, cb);
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    count += 1;
  }
  const maxAniso = ctx.maxAnisotropy || 1;
  for (const page of atlas.pages) {
    page.texture = new THREE.CanvasTexture(page.canvas);
    page.texture.colorSpace = THREE.SRGBColorSpace;
    page.texture.anisotropy = maxAniso;
    page.texture.generateMipmaps = true;
    page.texture.minFilter = THREE.LinearMipmapLinearFilter;
  }
  const objects = [];
  for (const b of batches.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(b.col, 3));
    geo.setIndex(b.idx);
    const mat = new THREE.MeshBasicMaterial({
      map: atlas.pages[b.page].texture,
      transparent: true, alphaTest: 0.08, depthWrite: false,
      side: THREE.DoubleSide, vertexColors: true, opacity: ctx.dim,
    });
    const obj = new THREE.Mesh(geo, mat);
    obj.renderOrder = ORDER_TEXT;
    objects.push({ obj, layer: b.layer });
  }
  return { objects, count, pages: atlas.pages.length };
}

/* ---------- 立体层 ---------- */

function extrudeInto(THREE, poly, z0, h, out, ctx) {
  const t = triangulate(THREE, poly);
  if (!t) return false;
  const { pos, idx } = out;
  const zt = z0 + h;
  let base = pos.length / 3;
  for (const p of t.pts) pos.push(p.x - ctx.offsetX, zt, -p.y - ctx.offsetZ);      // 顶盖
  for (const [a, b, c] of t.tris) idx.push(base + a, base + b, base + c);
  for (const ring of t.rings) {                                                    // 侧面
    const n = ring.length;
    for (let i = 0; i < n; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      base = pos.length / 3;
      pos.push(
        a.x - ctx.offsetX, z0, -a.y - ctx.offsetZ,
        b.x - ctx.offsetX, z0, -b.y - ctx.offsetZ,
        b.x - ctx.offsetX, zt, -b.y - ctx.offsetZ,
        a.x - ctx.offsetX, zt, -a.y - ctx.offsetZ,
      );
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return true;
}

function solidMaterial(THREE, kind, color, ctx) {
  const style = FULL3D_SOLID_STYLE[kind];
  if (style) {
    if (!ctx.solidMats[kind]) {
      const opacity = style.opacity * ctx.dim;
      ctx.solidMats[kind] = new THREE.MeshLambertMaterial({
        color: style.color, transparent: opacity < 1, opacity, side: THREE.DoubleSide,
      });
    }
    return ctx.solidMats[kind];
  }
  const { rgb } = parseFull3dColor(color);
  let m = ctx.rawMats.get(rgb);
  if (!m) {
    m = new THREE.MeshLambertMaterial({
      color: rgb, side: THREE.DoubleSide,
      transparent: ctx.dim < 1, opacity: ctx.dim,
    });
    ctx.rawMats.set(rgb, m);
  }
  return m;
}

function buildSolids(THREE, entry, ctx) {
  const out = { pos: [], idx: [] };
  let count = 0;
  // 人工删掉的墙面整块不建（见 full3dWallFaces 的注释）。非墙类别不受影响 ——
  // 柱子/减速带不在"选墙删除"的语义里，误伤了就得重跑产物才能找回来。
  const hidden = ctx.hiddenWallIds;
  const checkHidden = hidden?.size && FULL3D_WALL_KINDS.has(entry.k);
  for (const it of entry.items) {
    if (checkHidden && hidden.has(full3dWallFaceId(entry.k, it.r?.[0]))) continue;
    if (extrudeInto(THREE, it.r, it.z || 0, it.h, out, ctx)) count += 1;
  }
  if (!count) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(out.pos, 3));
  geo.setIndex(out.idx);
  geo.computeVertexNormals();
  const obj = new THREE.Mesh(geo, solidMaterial(THREE, entry.k, entry.c, ctx));
  obj.renderOrder = ORDER_SOLID;
  return { obj, count };
}

/* ---------- 接地阴影 ----------
   平地面在平行光下处处一样亮，光照本身给不了纵深；纵深感来自竖直物体
   **在地上留下的影子**。真影子要开 shadowMap，园区场景已经 900+ draw call，
   代价太大。这里用一层廉价的假影：把墙/柱的底面轮廓朝背光方向平移一点点、
   画成半透明黑贴在地上。一个合并网格、一次 draw call，观感提升却很明显。 */
const SHADOW_KINDS = new Set(["wall", "wall_single", "column"]);
const SHADOW_OFFSET = [0.45, 0.32];   // 朝右后方，和 sun 的方向一致
const SHADOW_OPACITY = 0.33;

function buildContactShadows(THREE, solids, ctx) {
  const pos = [];
  const idx = [];
  let count = 0;
  for (const entry of solids) {
    if (!SHADOW_KINDS.has(entry.k)) continue;
    const hidden = ctx.hiddenWallIds;
    const checkHidden = hidden?.size && FULL3D_WALL_KINDS.has(entry.k);
    for (const it of entry.items) {
      // 墙没了影子也要跟着没 —— 只删墙不删影，地上会留一块"没有主人的黑斑"
      if (checkHidden && hidden.has(full3dWallFaceId(entry.k, it.r?.[0]))) continue;
      const t = triangulate(THREE, it.r);
      if (!t) continue;
      const base = pos.length / 3;
      for (const p of t.pts) {
        pos.push(
          p.x - ctx.offsetX + SHADOW_OFFSET[0],
          Z_GROUND,
          -p.y - ctx.offsetZ + SHADOW_OFFSET[1],
        );
      }
      for (const [a, b, c] of t.tris) idx.push(base + a, base + b, base + c);
      count += 1;
    }
  }
  if (!count) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x000000, transparent: true, opacity: SHADOW_OPACITY * ctx.dim,
    depthWrite: false, side: THREE.DoubleSide,
  });
  const obj = new THREE.Mesh(geo, mat);
  // 画在地面所有东西之上、立体件之下：影子要盖住地漆，但不能盖住墙自己
  obj.renderOrder = ORDER_TEXT + 1;
  return { obj, count };
}

/* ---------- 电梯厅入口高亮 ---------- */

function buildLobbies(THREE, lobbies, ctx) {
  const items = [];
  if (!lobbies?.length) return { items, mats: null };
  const boxMat = new THREE.MeshBasicMaterial({
    color: LOBBY_STYLE.color, transparent: true, opacity: LOBBY_STYLE.boxAlpha * ctx.dim,
    depthWrite: false, side: THREE.DoubleSide,
  });
  const edgeMat = new THREE.LineBasicMaterial({
    color: LOBBY_STYLE.edge, transparent: true, opacity: 0.95 * ctx.dim,
  });
  const haloMat = new THREE.MeshBasicMaterial({
    color: LOBBY_STYLE.color, transparent: true, opacity: 0.4 * ctx.dim, depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  lobbies.forEach((lb, i) => {
    const [x0, y0, x1, y1] = lb.rect;
    const w = x1 - x0;
    const d = y1 - y0;
    const cx = (x0 + x1) / 2 - ctx.offsetX;
    const cz = -((y0 + y1) / 2) - ctx.offsetZ;
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, LOBBY_STYLE.height, d), boxMat);
    box.position.set(cx, LOBBY_STYLE.height / 2, cz);
    box.renderOrder = ORDER_LOBBY;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), edgeMat);
    edges.position.copy(box.position);
    edges.renderOrder = ORDER_LOBBY + 1;
    const halo = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 2 * LOBBY_STYLE.haloPad, d + 2 * LOBBY_STYLE.haloPad), haloMat,
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.set(cx, Z_GROUND + 0.002, cz);
    halo.renderOrder = ORDER_LOBBY - 1;
    items.push({
      index: i, lobby: lb, meshes: [box, edges, halo],
      anchor: new THREE.Vector3(cx, LOBBY_STYLE.height + 0.4, cz),
    });
  });
  return { items, mats: { boxMat, edgeMat, haloMat } };
}

/* ---------- 主入口 ---------- */

/**
 * 把一份 `d-marking-full3d/v1` 产物建成 three.js 场景。
 *
 * @param {object} data     产物 JSON
 * @param {object} opts
 *   - THREE            three 命名空间（调用方各自 import，避免这里再引一份）
 *   - offsetX/offsetZ  three.js 系的平移（园区 3D 用 scene_center_m 把每层挪到原点）
 *   - dim              整体不透明度系数（总览态压暗用，1 = 原样）
 *   - texts            是否画文字（总览态可关：那个尺度上字是亚像素，白白吃一张 4096² 图集）
 *   - minTextHeightM   只画高于这个字高的文字（介于全开全关之间的中间档）
 *   - lobbies          是否画电梯厅高亮
 *   - solids           是否画立体件
 *   - hiddenWallIds    Set，人工删掉的墙面 id（见 full3dWallFaces）。只作用于墙，
 *                      柱/减速带等不受影响
 *   - maxAnisotropy    renderer.capabilities.getMaxAnisotropy()
 * @returns {{group, layerGroups, objects, lobbyItems, lobbyMats, solidMats, counts}}
 *   objects 里每项是 `{obj, layer, kind}`，layer 为 null 表示不属于任何图层（电梯厅高亮）。
 */
/**
 * 构建步骤（生成器）。**同步版和分帧版共用这一份**，不许再抄第二套 ——
 * 两套实现意味着"独立页好好的、园区页少一层"这种查半天的分叉。
 *
 * 每个 `yield` 是一个可以让出主线程的安全点：那里没有半成品状态，
 * 停在任何一个 yield 上，已建好的部分都是完整可用的。
 */
function* buildFull3dSteps(data, opts = {}) {
  const THREE = opts.THREE;
  if (!THREE) throw new Error("buildFull3dScene 需要传入 THREE");
  if (data?.schema !== FULL3D_SCHEMA) {
    throw new Error(`full3d 数据合同不匹配：${data?.schema}`);
  }
  const ctx = {
    offsetX: opts.offsetX || 0,
    offsetZ: opts.offsetZ || 0,
    dim: opts.dim ?? 1,
    minTextHeightM: opts.minTextHeightM || 0,
    maxAnisotropy: opts.maxAnisotropy || 1,
    // 人工删掉的墙面 id 集合（`_edits/<scope>.json` 的 walls.removed）。
    // 传进来的是整份 removed，里面还混着地上墙轴的 id —— 无所谓，
    // 命名空间不同（`f3w-` 前缀），撞不上。
    hiddenWallIds: opts.hiddenWallIds instanceof Set ? opts.hiddenWallIds : null,
    solidMats: {},
    rawMats: new Map(),
  };
  const withTexts = opts.texts !== false;
  const withLobbies = opts.lobbies !== false;
  const withSolids = opts.solids !== false;
  const withShadows = opts.shadows !== false;

  const group = new THREE.Group();
  group.name = `full3d-${data.floor}`;
  const layerGroups = data.layers.map((l) => {
    const g = new THREE.Group();
    g.name = l.name;
    group.add(g);
    return g;
  });
  const objects = [];
  const counts = { line: 0, fill: 0, text: 0 };

  const CHUNK = opts.chunk ?? 4;      // 每建几组让出一次
  let step = 0;
  for (const e of data.lines) {
    const built = buildLines(THREE, e, ctx);
    layerGroups[e.l].add(built.obj);
    objects.push({ obj: built.obj, layer: e.l, kind: "line" });
    counts.line += built.count;
    if ((step += 1) % CHUNK === 0) yield { phase: "线", done: step };
  }
  step = 0;
  for (let i = 0; i < data.fills.length; i += 1) {
    const e = data.fills[i];
    ctx.layerName = data.layers[e.l].name;
    const built = buildFills(THREE, e, i, ctx);
    if (built) {
      layerGroups[e.l].add(built.obj);
      objects.push({ obj: built.obj, layer: e.l, kind: "fill" });
      counts.fill += built.count;
    }
    if ((step += 1) % CHUNK === 0) yield { phase: "填充", done: step };
  }
  yield { phase: "文字" };
  let textPages = 0;
  if (withTexts) {
    const built = buildTexts(THREE, data.texts, ctx);
    for (const { obj, layer } of built.objects) {
      layerGroups[layer].add(obj);
      objects.push({ obj, layer, kind: "text" });
    }
    counts.text = built.count;
    textPages = built.pages;
  }
  yield { phase: "体块" };
  if (withSolids) {
    if (withShadows) {
      const shadow = buildContactShadows(THREE, data.solids, ctx);
      if (shadow) {
        group.add(shadow.obj);
        objects.push({ obj: shadow.obj, layer: null, kind: "shadow" });
        counts.shadow = shadow.count;
      }
    }
    let sstep = 0;
    for (const e of data.solids) {
      const built = buildSolids(THREE, e, ctx);
      if (built) {
        layerGroups[e.l].add(built.obj);
        objects.push({ obj: built.obj, layer: e.l, kind: e.k });
        counts[e.k] = (counts[e.k] || 0) + built.count;
      }
      if ((sstep += 1) % CHUNK === 0) yield { phase: "体块", done: sstep };
    }
  }
  yield { phase: "电梯厅" };
  let lobbyItems = [];
  let lobbyMats = null;
  if (withLobbies) {
    const built = buildLobbies(THREE, data.lobbies, ctx);
    lobbyItems = built.items;
    lobbyMats = built.mats;
    if (lobbyItems.length) {
      const lobbyGroup = new THREE.Group();
      lobbyGroup.name = "lobbies";
      group.add(lobbyGroup);
      for (const item of lobbyItems) {
        for (const mesh of item.meshes) {
          lobbyGroup.add(mesh);
          objects.push({ obj: mesh, layer: null, kind: "lobby" });
        }
      }
      counts.lobby = lobbyItems.length;
    }
  }

  return { group, layerGroups, objects, lobbyItems, lobbyMats,
    solidMats: ctx.solidMats, counts, textPages };
}

/** 同步构建（原行为）。d-marking-3d 独立核查页用它 —— 那页一次开一张图，
 *  没有"点进去要马上有反应"的诉求。 */
export function buildFull3dScene(data, opts = {}) {
  const it = buildFull3dSteps(data, opts);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

/**
 * 分帧构建（2026-09-07）。用户："地下点位打开的时候会很卡顿，不平滑"。
 *
 * 实测进地下 B3 耗时 **4827 ms**，单帧阻塞 **1583 / 1536 ms** —— 主线程冻死
 * 一秒半，连"正在加载"四个字都刷不出来。
 * ★ 瓶颈**不在** fetch/parse（B4 5.3MB 实测下载 118ms + 解析 55ms），
 *   全在几何构建。
 *
 * 分帧不会让总时长变短（活还是那么多），但主线程每隔几十毫秒喘一口，
 * 加载提示画得出来、动画不僵、用户知道系统还活着。
 *
 * @param opts.onProgress ({phase, done}) 每让出一帧回调一次
 */
export async function buildFull3dSceneAsync(data, opts = {}) {
  const it = buildFull3dSteps(data, opts);
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
  let r = it.next();
  while (!r.done) {
    if (r.value && opts.onProgress) opts.onProgress(r.value);
    await nextFrame();
    r = it.next();
  }
  return r.value;
}

/**
 * 电梯厅高亮的呼吸动画。调用方每帧传当前秒数。
 * 抽出来是为了两个页面的节奏一致 —— 同一个东西在两处闪得不一样最容易被当成 bug。
 */
export function pulseLobbyMaterials(mats, seconds, dim = 1) {
  if (!mats) return;
  const k = 0.5 + 0.5 * Math.sin(seconds * 2.2);
  mats.boxMat.opacity = LOBBY_STYLE.boxAlpha * (0.75 + 0.5 * k) * dim;
  mats.haloMat.opacity = (0.26 + 0.26 * k) * dim;
}

/**
 * 车库真实轮廓 → three.js 的 Shape 列表（含洞），可直接 ExtrudeGeometry 成楼板。
 *
 * 用户 2026-09-01：楼板拿包围盒矩形托底，四周一圈死区，看着就像"图纸摊在板上"。
 * 产物的 `footprint` 是地面漆色块的并集，就是车库自己的形状。
 *
 * @returns {THREE.Shape[]} 空数组表示这份产物没有轮廓，调用方该退回包围盒
 */
export function full3dFootprintShapes(data, opts = {}) {
  const THREE = opts.THREE;
  const offsetX = opts.offsetX || 0;
  const offsetZ = opts.offsetZ || 0;
  const shapes = [];
  for (const rings of data.footprint || []) {
    if (!rings.length || rings[0].length < 3) continue;
    // 产物是 (x, y=图纸Y)；three.js 的 Shape 在 XZ 平面上用 (x, z)，所以 z = -y
    const shape = new THREE.Shape(
      rings[0].map(([x, y]) => new THREE.Vector2(x - offsetX, -y - offsetZ)),
    );
    for (let i = 1; i < rings.length; i += 1) {
      if (rings[i].length < 3) continue;
      shape.holes.push(new THREE.Path(
        rings[i].map(([x, y]) => new THREE.Vector2(x - offsetX, -y - offsetZ)),
      ));
    }
    shapes.push(shape);
  }
  return shapes;
}

/** 产物 URL 约定：与 parking 产物同名不同目录。给园区 3D 用。 */
export function full3dSourceFor(floorId) {
  return `../../d-marking-3d/output/D_${floorId}_full3d.json`;
}
