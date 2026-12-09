// 平面布置图全要素 3D —— 唯一一份几何构建代码。
//
// 由 t1-5f-plan-3d/viewer（金标准）抽取而来。抽出来的原因：
// multi-building-plan-3d/viewer 当初是把金标准整份 fork 过去改的，之后金标准
// 前进了一步（按现场实拍重做工位台面、新增水吧柜台），fork 那份没跟上，同一
// 个块在两个页面里长得不一样。园区总览要再接一次，就会有第三份继续分叉。
// 所以几何只留这一份，谁要用谁 import。
//
// 消费方：
//   research/t1-5f-plan-3d/viewer/app.js        单楼层金标准 viewer
//   research/multi-building-plan-3d/viewer/app.js 多楼栋 viewer
//   research/campus-layered-overview/prototype-ui/app.js 园区总览内嵌楼层
//
// 数据合同：`t1-5f-plan-3d/scene/2`（build.py 产物 *_plan_scene.json）。
// 坐标：scene[] 已是「以本层 bbox 中心为原点」的米制局部坐标，X 直取、
// Z 取负 Y。本模块只管把它建成 Group，**不做任何园区配准**——摆到哪由调用方定。

import * as THREE from "../_vendor/three.module.js";

export const PLAN_SCENE_SCHEMA = "t1-5f-plan-3d/scene/2";

export const PLAN_COLORS = {
  slab: 0x1a212b,
  wall: 0xb9c4d0,
  wallSide: 0x8e99a6,
  envelope: 0x4da3ff,
  // 幕墙的上压顶 / 底座。比玻璃亮一档、不透明 —— 它负责把"盒子的棱"画出来。
  envelopeRail: 0x9ec6f0,
  glass: 0x39d3e0,
  column: 0x77808c,
  door: 0xc77fa5,
  stair: 0x49c26b,
  platform: 0x2f8f57,
  railing: 0x9fd9b0,
  elevator: 0x3aa0a8,
  furn: 0xd9a05b,
  window: 0xe8eef4,
  camOn: 0x2ecc71,
  camDraft: 0xf0a83c,
};

// 家具配色。分类来自 build.py / furniture_kinds.py：块名 > 图层 > 世界尺寸+曲线占比。
// 低置信（kind_confidence=low）一律灰色轮廓挤出，不冒充具体家具。
export const FURN_COLORS = {
  // 工位/柜台按实拍取色：工位是白色台面（不是木色），柜台是浅灰柜体
  chair: 0x5d6b7a, sofa: 0x8f7a63, workstation: 0xdfe3e6, desk: 0xa98a5f,
  counter: 0x9ba1a7,
  conf_table: 0x9a7c50, coffee_table: 0xa98a5f, cabinet: 0x9298a1,
  tall_cabinet: 0x878d96, screen: 0xa7b0ba, plant: 0x3f8f50,
  sanitary: 0xe6ebf0, basin: 0xe6ebf0, console: 0x50617a, tv: 0x1f2833,
  elevator_car: 0x3aa0a8, generic: 0xb9a58a,
};

/** 层高：real = 图纸真实层高，standard = 2.8m 显示标准。 */
export function planWallHeight(S, wallMode = "real") {
  if (!S || !S.dimensions) return 2.8;
  return wallMode === "real"
    ? S.dimensions.floor_height_m
    : S.dimensions.wall_height_m;
}

/** 场景坐标的 [x,z] 多边形 -> Shape（Shape 建在 XY 平面，随后 rotateX(-90°)
 *  把 y 映射到 -z，所以这里先取 -z 抵消）。 */
function shapeOf(poly) {
  const s = new THREE.Shape();
  poly.ext.forEach((p, i) => (i ? s.lineTo(p[0], -p[1]) : s.moveTo(p[0], -p[1])));
  s.closePath();
  for (const h of poly.holes || []) {
    const hp = new THREE.Path();
    h.forEach((p, i) => (i ? hp.lineTo(p[0], -p[1]) : hp.moveTo(p[0], -p[1])));
    hp.closePath();
    s.holes.push(hp);
  }
  return s;
}

/** 有厚度的实体墙：build.py 已经把墙轴按各自厚度 buffer 后**求并集**，
 *  所以这里挤出的是一整块连通体，接头处没有内部面，也就不会出现
 *  「每面墙一个盒子」那种双层边（CLAUDE.md §6.7 当初禁用厚墙的理由）。 */
function buildSolid(g, polys, height, color, translucent) {
  if (!polys || !polys.length) return;
  const shapes = polys.map(shapeOf);
  let geo;
  try {
    geo = new THREE.ExtrudeGeometry(shapes, {
      depth: height, bevelEnabled: false, curveSegments: 1 });
  } catch (_) { return; }
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    color, roughness: translucent ? 0.15 : 0.88, metalness: 0.02,
    transparent: !!translucent, opacity: translucent ? 0.22 : 1.0,
    depthWrite: !translucent,
  });
  g.add(new THREE.Mesh(geo, mat));
  // 顶面轮廓线，让墙体在掠射角下也读得出边界
  const eg = new THREE.EdgesGeometry(geo, 30);
  g.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({
    color: translucent ? color : PLAN_COLORS.wallSide,
    transparent: true, opacity: translucent ? 0.7 : 0.35,
  })));
}

/* 幕墙压顶/底座的高度（米）。实测层高 3.5~4 m 下 0.3 m 足够读出"棱"；
   再厚就开始像实体墙，等于把"这一圈是玻璃"这件事说错。 */
const CURTAIN_RAIL_M = 0.3;

/**
 * 幕墙外壳（2026-09-13）。
 *
 * 用户看 5号楼 2F：「明明是一个长方体，你渲染出来一点都没有长方体的样子」。
 * 查下来外轮廓环本身是规整矩形（12 点、0 条非轴对齐边、环面积＝外接矩形的
 * 99.999%），提取没问题；问题是**整层外圈只有 opacity 0.22 的玻璃**，
 * 而玻璃没有可抓的边 —— 在 83×118 m 的楼板上，眼睛拿不到轮廓，整层就读成了
 * 一个敞口托盘。
 *
 * 判定不改（那 66% 的幕墙线是实测出来的，外圈确有幕墙，说成实体墙就是撒谎），
 * 改的是**画法**：玻璃本体略实一点，再加不透明的上压顶与底座。
 * 幕墙工程上本来就有上冒头/压顶，它给出的正是盒子的棱。
 */
function buildCurtainEnvelope(g, polys, height) {
  if (!polys || !polys.length) return;
  const shapes = polys.map(shapeOf);
  let body;
  try {
    body = new THREE.ExtrudeGeometry(shapes, {
      depth: height, bevelEnabled: false, curveSegments: 1 });
  } catch (_) { return; }
  body.rotateX(-Math.PI / 2);
  g.add(new THREE.Mesh(body, new THREE.MeshStandardMaterial({
    color: PLAN_COLORS.envelope, roughness: 0.15, metalness: 0.02,
    transparent: true, opacity: 0.3, depthWrite: false,
  })));
  // 洞口与转角的轮廓线：掠射角下靠它读边界，所以比室内玻璃那档亮。
  const eg = new THREE.EdgesGeometry(body, 30);
  g.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({
    color: PLAN_COLORS.envelopeRail, transparent: true, opacity: 0.85,
  })));
  const rail = Math.min(CURTAIN_RAIL_M, height / 4);
  let railGeo;
  try {
    railGeo = new THREE.ExtrudeGeometry(shapes, {
      depth: rail, bevelEnabled: false, curveSegments: 1 });
  } catch (_) { return; }
  railGeo.rotateX(-Math.PI / 2);
  const railMat = new THREE.MeshStandardMaterial({
    color: PLAN_COLORS.envelopeRail, roughness: 0.8, metalness: 0.05 });
  const top = new THREE.Mesh(railGeo, railMat);
  top.position.y = height - rail;
  g.add(top);
  g.add(new THREE.Mesh(railGeo, railMat));      // 底座，和楼板边接上
}

function buildSlab(g, S, opts) {
  const shape = new THREE.Shape();
  S.footprint.points.forEach((p, i) => {
    const [x, z] = p.scene;
    i ? shape.lineTo(x, -z) : shape.moveTo(x, -z);
  });
  shape.closePath();
  const t = S.dimensions.floor_thickness_m;
  const geo = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    color: opts.slabColor ?? PLAN_COLORS.slab,
    roughness: 0.95, metalness: 0.02,
    transparent: opts.slabOpacity != null,
    opacity: opts.slabOpacity ?? 1,
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.y = -t;
  g.add(m);
  const edge = new THREE.EdgesGeometry(geo, 20);
  const ls = new THREE.LineSegments(edge, new THREE.LineBasicMaterial({
    color: opts.slabEdgeColor ?? 0x5b7fa6, transparent: true, opacity: 0.6 }));
  ls.position.y = -t;
  g.add(ls);
}

/** 幕墙可开窗扇。用户确认语义：幕墙开口 + 可旋转实心窗扇，图上画的是旋开
 *  符号，数据里已"合上"贴到幕墙线。实心渲染，窗台高起、扇高为显示值。 */
function buildWindows(g, S) {
  const polys = S.window_mass || [];
  if (!polys.length) return;
  const sem = S.window_semantics || { sill_m: 0.5, leaf_height_m: 2.0 };
  const shapes = polys.map(shapeOf);
  let geo;
  try {
    geo = new THREE.ExtrudeGeometry(shapes, {
      depth: sem.leaf_height_m, bevelEnabled: false, curveSegments: 1 });
  } catch (_) { return; }
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    color: PLAN_COLORS.window, roughness: 0.35, metalness: 0.08 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = sem.sill_m;
  g.add(mesh);
  const eg = new THREE.EdgesGeometry(geo, 30);
  const ls = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({
    color: 0x8fa8c0, transparent: true, opacity: 0.6 }));
  ls.position.y = sem.sill_m;
  g.add(ls);
}

function buildDoors(g, S) {
  const doors = S.doors || [];
  if (!doors.length) return;
  const geo = new THREE.BoxGeometry(1, 1, 0.06);
  geo.translate(0, 0.5, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: PLAN_COLORS.door, roughness: 0.7, transparent: true, opacity: 0.92 });
  const im = new THREE.InstancedMesh(geo, mat, doors.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  doors.forEach((d, i) => {
    e.set(0, -THREE.MathUtils.degToRad(d.rotation_deg), 0);
    q.setFromEuler(e);
    m4.compose(new THREE.Vector3(d.scene[0], 0, d.scene[1]), q,
               new THREE.Vector3(d.width_mm / 1000, d.height_m, 1));
    im.setMatrixAt(i, m4);
  });
  im.instanceMatrix.needsUpdate = true;
  g.add(im);
}

// ---------- 图纸 2D 线稿（楼梯 / 电梯 / 家具）----------
//
// 用户 2026-09-03 决定：楼梯、电梯间统一显示成地下 B3 那种「图纸原样铺在地上」的
// 样子；9号楼与 1号楼 5F 的家具也不再用参数化 3D 低模，全部改成图纸 2D 线稿。
// 数据来自 `multi-building-plan-3d/build_plan_linework.py`（schema plan-linework/v1），
// 是 ezdxf drawing 前端按 CAD 可见性与绘制顺序画出的线段，带图纸原色，
// 已换算到与 plan_scene 同一套场景米制，这里只管铺上去。
//
// 深度策略照抄 `full3d-scene.js` 文件头那段：地面要素统一抬 4 mm、不写深度，
// 靠 renderOrder 压在楼板之上；否则和楼板 z-fighting 会把直线抖成波浪。

export const LINEWORK_SCHEMA = "plan-linework/v1";
const LW_Y = 0.004;
const LW_ORDER = 2000;

/** 图纸里的黑/近黑线在深色楼板上看不见，换成浅色；其余保留原色（黄椅子、青楼梯）。 */
export function lineworkColor(hex, group) {
  const s = String(hex || "#c0c0c0");
  const rgb = parseInt(s.slice(1, 7), 16);
  if (!Number.isFinite(rgb)) return 0xc0c0c0;
  const r = (rgb >> 16) & 255, gch = (rgb >> 8) & 255, b = rgb & 255;
  const lum = 0.299 * r + 0.587 * gch + 0.114 * b;
  if (lum < 70) return group === "furniture" ? 0xd8dee6 : 0xe6ecf2;
  return rgb;
}

/** 三角化一个「外环 + 洞」多边形（场景 [x,z]），返回顶点数组（三维，y=LW_Y）。 */
function _lwFill(THREE, rings, out) {
  if (!rings || !rings.length) return;
  const outer = rings[0].map(([x, z]) => new THREE.Vector2(x, -z));
  const holes = rings.slice(1).map((h) => h.map(([x, z]) => new THREE.Vector2(x, -z)));
  let tris;
  try { tris = THREE.ShapeUtils.triangulateShape(outer, holes); } catch (_) { return; }
  const all = outer.concat(...holes);
  for (const [a, b, c] of tris) {
    for (const i of [a, b, c]) out.push(all[i].x, LW_Y, -all[i].y);
  }
}

/**
 * 把线稿的若干组画进 g。
 * @param groups  要画哪几组，如 ["stair","elevator","furniture"]
 */
export function buildLinework(g, LW, groups) {
  if (!LW || LW.schema !== LINEWORK_SCHEMA) return { segments: 0 };
  let total = 0;
  for (const grp of groups) {
    // 先填充（座椅面、地台）再线，线压在填充上
    const fillPos = {};
    for (const f of LW.fills?.[grp] || []) {
      const key = lineworkColor(f.c, grp);
      fillPos[key] = fillPos[key] || [];
      for (const poly of f.p) _lwFill(THREE, poly, fillPos[key]);
    }
    for (const [key, pos] of Object.entries(fillPos)) {
      if (!pos.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: Number(key), transparent: true, opacity: 0.35,
        depthWrite: false, side: THREE.DoubleSide }));
      mesh.renderOrder = LW_ORDER - 1;
      mesh.name = `linework-fill-${grp}`;
      g.add(mesh);
    }
    for (const ent of LW.groups?.[grp] || []) {
      const xy = ent.xy;
      const n = xy.length / 4;
      if (!n) continue;
      const pos = new Float32Array(n * 6);
      for (let i = 0, j = 0; i < xy.length; i += 4, j += 6) {
        pos[j] = xy[i]; pos[j + 1] = LW_Y; pos[j + 2] = xy[i + 1];
        pos[j + 3] = xy[i + 2]; pos[j + 4] = LW_Y; pos[j + 5] = xy[i + 3];
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.LineBasicMaterial({
        color: lineworkColor(ent.c, grp), depthWrite: false,
        transparent: true, opacity: grp === "furniture" ? 0.9 : 1.0 });
      const obj = new THREE.LineSegments(geo, mat);
      obj.renderOrder = LW_ORDER;
      obj.name = `linework-${grp}`;
      g.add(obj);
      total += n;
    }
  }
  return { segments: total };
}

function buildStairs(g, S) {
  for (const s of S.stairs || []) {
    if (!s.scene || s.scene.length < 3) continue;
    const shape = new THREE.Shape();
    s.scene.forEach((p, i) => (i ? shape.lineTo(p[0], -p[1])
                                 : shape.moveTo(p[0], -p[1])));
    shape.closePath();
    // 散水是环形带，必须带上内孔，否则挤出后整层楼面被填成实心板
    for (const h of s.scene_holes || []) {
      const hp = new THREE.Path();
      h.forEach((p, i) => (i ? hp.lineTo(p[0], -p[1]) : hp.moveTo(p[0], -p[1])));
      hp.closePath();
      shape.holes.push(hp);
    }
    let geo;
    try {
      geo = new THREE.ExtrudeGeometry(shape, {
        depth: s.height_m, bevelEnabled: false });
    } catch (_) { continue; }
    geo.rotateX(-Math.PI / 2);
    const c = PLAN_COLORS[s.kind] || PLAN_COLORS.stair;
    g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: c, roughness: 0.85,
      transparent: s.kind === "elevator", opacity: 0.55 })));
  }
}

// ---------- 家具低模库（素材包 v2：按语义 kind 每类专属低模）----------

/** 把 three 内置几何合并进手拼数组（读 attribute + index）。 */
function _mergeGeo(pos, nor, idx, geo, mat4) {
  if (mat4) geo.applyMatrix4(mat4);
  const p = geo.attributes.position, n = geo.attributes.normal;
  const base = pos.length / 3;
  for (let i = 0; i < p.count; i++) {
    pos.push(p.getX(i), p.getY(i), p.getZ(i));
    nor.push(n.getX(i), n.getY(i), n.getZ(i));
  }
  const gi = geo.index;
  if (gi) for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i));
  else for (let i = 0; i < p.count; i++) idx.push(base + i);
  geo.dispose();
}

function _box(pos, nor, idx, x, y, z, sx, sy, sz) {
  _mergeGeo(pos, nor, idx, new THREE.BoxGeometry(sx, sy, sz),
            new THREE.Matrix4().makeTranslation(x, y, z));
}
function _cyl(pos, nor, idx, x, y, z, rTop, rBot, h, seg, sxz) {
  const m = new THREE.Matrix4().makeTranslation(x, y, z);
  if (sxz) m.multiply(new THREE.Matrix4().makeScale(sxz[0], 1, sxz[1]));
  _mergeGeo(pos, nor, idx, new THREE.CylinderGeometry(rTop, rBot, h, seg), m);
}
function _sph(pos, nor, idx, x, y, z, r, sy) {
  const m = new THREE.Matrix4().makeTranslation(x, y, z);
  if (sy) m.multiply(new THREE.Matrix4().makeScale(1, sy, 1));
  _mergeGeo(pos, nor, idx, new THREE.SphereGeometry(r, 10, 7), m);
}

/** kind -> 专属低模 BufferGeometry。w/d 为占地（米），back=[bx,bz] 靠背方向
 *  （场景系，来自块几何质心偏移；null 则用 -z）。几何以占地中心为原点。 */
export function furnitureGeometry(kind, w, d, P, back) {
  const pos = [], nor = [], idx = [];
  const bx = back ? back[0] : 0, bz = back ? -back[1] : -1;   // 图纸v+ -> 场景-z
  const bL = Math.hypot(bx, bz) || 1;
  const ux = bx / bL, uz = bz / bL;                            // 靠背单位方向
  const rmin = Math.min(w, d) / 2;
  switch (kind) {
    case "chair": {
      const sh = P.seat_h ?? 0.44, bh = P.back_h ?? 0.88;
      _cyl(pos, nor, idx, 0, 0.03, 0, rmin * 0.75, rmin * 0.85, 0.05, 8); // 五星盘
      _cyl(pos, nor, idx, 0, sh / 2, 0, 0.03, 0.03, sh - 0.09, 6);        // 气杆
      _box(pos, nor, idx, 0, sh, 0, w * 0.8, 0.07, d * 0.8);              // 座
      _box(pos, nor, idx, ux * w * 0.36, (sh + bh) / 2 + 0.03,
           uz * d * 0.36, Math.abs(uz) * w * 0.75 + Math.abs(ux) * 0.07,
           bh - sh, Math.abs(ux) * d * 0.75 + Math.abs(uz) * 0.07);       // 背
      break;
    }
    case "sofa": {
      const sh = P.seat_h ?? 0.42, bh = P.back_h ?? 0.78;
      _box(pos, nor, idx, 0, sh / 2 + 0.05, 0, w, sh, d);                 // 座体
      _box(pos, nor, idx, ux * w * 0.38, (sh + bh) / 2,
           uz * d * 0.38, Math.abs(uz) * w + Math.abs(ux) * d * 0.24,
           bh - sh, Math.abs(ux) * d + Math.abs(uz) * d * 0.24);          // 背
      // 扶手沿垂直于背的方向
      const ax = uz, az = -ux;
      for (const sgn of [-1, 1]) {
        _box(pos, nor, idx, sgn * ax * w * 0.44, sh / 2 + 0.12,
             sgn * az * d * 0.44,
             Math.abs(az) * w * 0.12 + Math.abs(ax) * w * 0.12,
             sh + 0.14,
             Math.abs(ax) * d * 0.8 + Math.abs(az) * d * 0.12 + (Math.abs(az) > 0.5 ? d * 0.68 : 0));
      }
      break;
    }
    case "workstation": {
      // 现场实拍（5F 工位区）：整块白色台面 + 台下 T 形铁腿 + 可移动矮柜，
      // 屏风**不在这里画**——CAD 里屏风是独立的 screen 块（1200x100 高1.35），
      // 原来这里再画一个十字隔屏就成了双份，也和实物不符。
      const th = P.top_h ?? 0.74, tt = 0.032;
      _box(pos, nor, idx, 0, th, 0, w, tt, d);                            // 台面
      const lx = w * 0.5 - 0.12, lz = d * 0.5 - 0.12;
      for (const sx of [-1, 1]) {
        _box(pos, nor, idx, sx * lx, (th - tt) / 2, 0, 0.045, th - tt, 0.045);
        _box(pos, nor, idx, sx * lx, 0.02, 0, 0.06, 0.04, d * 0.72);      // 横脚
        _box(pos, nor, idx, sx * lx, th - tt - 0.03, 0, 0.05, 0.03, d * 0.72);
      }
      // 台下移动柜（靠一侧，宽 0.4/深 0.5/高 0.6），实拍每个工位都有
      _box(pos, nor, idx, -w * 0.5 + 0.26, 0.31, lz * 0.15,
           Math.min(0.40, w * 0.32), 0.58, Math.min(0.50, d * 0.55));
      break;
    }
    case "counter": {
      // 水吧/茶水区柜台：柜体内收留踢脚，台面出挑，前脸分格门缝。
      const H = P.h ?? 0.85, tt = P.top_t ?? 0.04;
      const oh = P.overhang ?? 0.02, toe = P.toe_h ?? 0.08;
      const bw = w - 2 * oh, bd = d - 2 * oh;
      _box(pos, nor, idx, 0, toe + (H - tt - toe) / 2, 0,
           bw, H - tt - toe, bd);                                         // 柜体
      _box(pos, nor, idx, 0, toe / 2, 0, bw - 0.10, toe, bd - 0.10);      // 踢脚内收
      _box(pos, nor, idx, 0, H - tt / 2, 0, w, tt, d);                    // 台面出挑
      // 门缝：沿长边等分，缝宽 8 mm，凹 6 mm
      const alongX = w >= d;
      const span = alongX ? w : d;
      const n = Math.max(2, Math.round(span / 0.6));
      for (let i = 1; i < n; i++) {
        const t = -span / 2 + span * i / n;
        _box(pos, nor, idx, alongX ? t : 0, toe + (H - tt - toe) / 2,
             alongX ? 0 : t,
             alongX ? 0.008 : bd + 0.004, H - tt - toe - 0.04,
             alongX ? bd + 0.004 : 0.008);
      }
      break;
    }
    case "desk": {
      const th = P.top_h ?? 0.74;
      _box(pos, nor, idx, 0, th, 0, w, 0.05, d);                          // 桌面
      _box(pos, nor, idx, -w * 0.34, th * 0.48, 0, w * 0.28, th * 0.92, d * 0.9); // 侧柜
      _box(pos, nor, idx, w * 0.46, th / 2, 0, 0.05, th, d * 0.9);        // 腿板
      break;
    }
    case "conf_table": {
      const th = P.top_h ?? 0.74;
      if (w / d < 1.3 && d / w < 1.3) {                                   // 圆桌
        _cyl(pos, nor, idx, 0, th, 0, 0.5, 0.5, 0.06, 20, [w, d]);
        _cyl(pos, nor, idx, 0, th / 2, 0, 0.09, 0.09, th, 8);
        _cyl(pos, nor, idx, 0, 0.04, 0, rmin * 0.55, rmin * 0.6, 0.07, 12);
      } else {                                                            // 长条
        _box(pos, nor, idx, 0, th, 0, w, 0.06, d);
        _box(pos, nor, idx, -w * 0.38, th / 2, 0, 0.06, th, d * 0.8);
        _box(pos, nor, idx, w * 0.38, th / 2, 0, 0.06, th, d * 0.8);
      }
      break;
    }
    case "coffee_table": {
      const th = P.top_h ?? 0.45;
      if (w / d < 1.25 && d / w < 1.25) {                                 // 圆几
        _cyl(pos, nor, idx, 0, th, 0, 0.5, 0.5, 0.05, 16, [w, d]);
        _cyl(pos, nor, idx, 0, th / 2, 0, 0.05, 0.05, th, 8);
      } else {
        _box(pos, nor, idx, 0, th, 0, w, 0.05, d);
        _box(pos, nor, idx, 0, 0.12, 0, w * 0.85, 0.04, d * 0.85);        // 下层板
      }
      break;
    }
    case "cabinet": case "tall_cabinet": {
      const h = P.h ?? (kind === "tall_cabinet" ? 2.0 : 1.2);
      _box(pos, nor, idx, 0, h / 2, 0, w, h, d);                          // 柜体
      // 门缝：前脸两扇微凸 8mm（前脸取靠背反方向=开门面）
      const fx = -ux, fz = -uz;
      for (const sgn of [-1, 1]) {
        _box(pos, nor, idx,
             fx * (Math.abs(fx) > 0.5 ? w / 2 : 0) + (Math.abs(fz) > 0.5 ? sgn * w * 0.24 : 0),
             h * 0.52,
             fz * (Math.abs(fz) > 0.5 ? d / 2 : 0) + (Math.abs(fx) > 0.5 ? sgn * d * 0.24 : 0),
             Math.abs(fz) > 0.5 ? w * 0.44 : 0.016,
             h * 0.9,
             Math.abs(fx) > 0.5 ? d * 0.44 : 0.016);
      }
      break;
    }
    case "screen": {
      const h = P.h ?? 1.35;
      _box(pos, nor, idx, 0, h / 2, 0, w, h, Math.max(d, 0.05));
      _box(pos, nor, idx, -w * 0.45, 0.04, 0, 0.06, 0.08, Math.max(d * 3, 0.3));
      _box(pos, nor, idx, w * 0.45, 0.04, 0, 0.06, 0.08, Math.max(d * 3, 0.3));
      break;
    }
    case "plant": {
      const h = P.h ?? 1.4, pot = P.pot_h ?? 0.45;
      _cyl(pos, nor, idx, 0, pot / 2, 0, rmin * 0.5, rmin * 0.38, pot, 10);
      _cyl(pos, nor, idx, 0, pot + (h - pot) * 0.25, 0, 0.03, 0.04,
           (h - pot) * 0.5, 6);                                           // 干
      _sph(pos, nor, idx, 0, pot + (h - pot) * 0.68, 0, rmin * 0.85, 1.15); // 冠
      break;
    }
    case "sanitary": {
      _box(pos, nor, idx, ux * w * 0.28, 0.55, uz * d * 0.28,
           Math.abs(uz) * w * 0.9 + Math.abs(ux) * w * 0.4,
           0.4,
           Math.abs(ux) * d * 0.9 + Math.abs(uz) * d * 0.4);              // 水箱
      _cyl(pos, nor, idx, -ux * w * 0.12, 0.4, -uz * d * 0.12,
           0.5, 0.5, 0.06, 12, [w * 0.62, d * 0.62]);                     // 座圈
      _box(pos, nor, idx, -ux * w * 0.12, 0.2, -uz * d * 0.12,
           w * 0.4, 0.34, d * 0.4);                                       // 底座
      break;
    }
    case "basin": {
      _box(pos, nor, idx, 0, 0.82, 0, w, 0.05, d);                        // 台面
      _cyl(pos, nor, idx, 0, 0.76, 0, 0.42, 0.3, 0.14, 12, [w * 0.8, d * 0.8]); // 盆
      _cyl(pos, nor, idx, 0, 0.38, 0, 0.06, 0.08, 0.72, 8);               // 立柱
      break;
    }
    case "console": {
      const th = P.top_h ?? 0.75, sc = P.screen_h ?? 1.30;
      _box(pos, nor, idx, 0, th / 2, 0, w, th, d);                        // 台体
      for (const sgn of [-1, 0, 1]) {                                     // 三联屏
        _box(pos, nor, idx, sgn * w * 0.3 + ux * w * 0.3,
             (th + sc) / 2 + 0.06, uz * d * 0.3,
             Math.abs(uz) * w * 0.27 + 0.02, sc - th,
             Math.abs(ux) * d * 0.27 + 0.02);
      }
      break;
    }
    case "tv": {
      const b = P.bottom ?? 0.9, h = P.h ?? 0.75;
      _box(pos, nor, idx, 0, b + h / 2, 0, w, h, Math.max(d, 0.07));
      break;
    }
    default:
      return null;                                                       // 轮廓挤出
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function buildFurniture(g, S) {
  const instances = S.furniture_instances || [];
  const blocks = S.furniture_blocks || [];
  if (!instances.length || !blocks.length) return;
  const byBlock = new Map();
  instances.forEach((it) => {
    if (!byBlock.has(it.b)) byBlock.set(it.b, []);
    byBlock.get(it.b).push(it);
  });
  const cx = S.coordinate_system.center_mm[0];
  const cy = S.coordinate_system.center_mm[1];
  const m4 = new THREE.Matrix4();
  for (const [bi, list] of byBlock) {
    const blk = blocks[bi];
    if (!blk || !blk.polys.length) continue;
    const conf = blk.kind_confidence || "medium";
    const kind = conf === "low" ? "generic" : (blk.kind || "generic");
    const w = (blk.size_mm ? blk.size_mm[0] : 600) / 1000;
    const d = (blk.size_mm ? blk.size_mm[1] : 600) / 1000;
    let geo = null;
    if (kind !== "generic" && kind !== "elevator_car") {
      geo = furnitureGeometry(kind, w, d, blk.kind_params || {}, blk.back_dir);
    }
    const isParam = !!geo;                    // 走了参数化低模的块
    if (!geo) {
      // generic / 低置信 / 电梯轿厢：真实轮廓挤出（灰色，不冒充具体家具）
      const shapes = blk.polys.map((p) => {
        const sp = new THREE.Shape();
        p.ext.forEach((v, i) => (i ? sp.lineTo(v[0] * 0.001, v[1] * 0.001)
                                   : sp.moveTo(v[0] * 0.001, v[1] * 0.001)));
        sp.closePath();
        for (const h of p.holes || []) {
          const hp = new THREE.Path();
          h.forEach((v, i) => (i ? hp.lineTo(v[0] * 0.001, v[1] * 0.001)
                                 : hp.moveTo(v[0] * 0.001, v[1] * 0.001)));
          hp.closePath();
          sp.holes.push(hp);
        }
        return sp;
      });
      try {
        geo = new THREE.ExtrudeGeometry(shapes, {
          depth: blk.height_m, bevelEnabled: false });
      } catch (_) { continue; }
      geo.rotateX(-Math.PI / 2);
    }
    // 镜像实例占 37%~51%（插入矩阵负行列式）会翻转绕序，单面材质会被剔除
    // 看穿，必须 DoubleSide。
    const mat = new THREE.MeshStandardMaterial({
      color: FURN_COLORS[kind] ?? FURN_COLORS.generic,
      roughness: 0.8, metalness: 0.03, side: THREE.DoubleSide });
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => {
      let [a, b, c, dd, tx, ty] = it.m;
      // 镜像实例（det<0，全楼占 37%~51%）会翻转绕序、法线反向，受光面
      // 渲染成一团黑。参数化低模全部左右对称：把矩阵沿局部 x 再镜像一次
      // （a,b 取反）即可"去镜像"，摆放视觉等价、法线恢复正确。
      // 轮廓挤出的 generic 形状不对称，不能翻，只靠 DoubleSide。
      if (isParam && (a * dd - b * c) < 0) { a = -a; b = -b; }
      const Tx = (tx - cx) / 1000, Tz = -(ty - cy) / 1000;
      // 局部(u,h,-v) -> 场景。推导见 build.py 里 furniture_instances 的注释。
      m4.set(a, 0, -c, Tx,
             0, 1, 0, 0,
             -b, 0, dd, Tz,
             0, 0, 0, 1);
      im.setMatrixAt(i, m4);
    });
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  }
}

/** 相机点位（锥体 InstancedMesh）。园区总览不用这个——它有自己的点位实现，
 *  点击要能拉实时流，锥体拾取不到 gb。单楼层 viewer 用。 */
function buildCameras(g, S, H) {
  const camList = S.cameras || [];
  if (!camList.length) return null;
  const geo = new THREE.ConeGeometry(0.34, 0.9, 12);
  geo.rotateX(Math.PI);
  geo.translate(0, 0.45, 0);
  // three r160：片元着色器的 vColor varying 只在 USE_COLOR 下声明，而 USE_COLOR
  // 来自 material.vertexColors。要让 instanceColor 生效必须 vertexColors=true，
  // 但此时顶点着色器会执行 vColor *= color，缺 color 属性时缺省为 (0,0,0)，
  // 整批实例渲染成纯黑。补一条全白顶点色即可。
  const white = new Float32Array(geo.attributes.position.count * 3).fill(1);
  geo.setAttribute("color", new THREE.BufferAttribute(white, 3));
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.5, metalness: 0.15, vertexColors: true });
  const im = new THREE.InstancedMesh(geo, mat, camList.length);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  camList.forEach((c, i) => {
    m4.makeTranslation(c.scene[0], H, c.scene[1]);
    im.setMatrixAt(i, m4);
    col.setHex(c.gb ? PLAN_COLORS.camOn : PLAN_COLORS.camDraft);
    im.setColorAt(i, col);
  });
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  g.add(im);
  return im;
}

/** 图层名 —— 调用方用它做显隐开关和 skip 列表，必须与 build* 一一对应。 */
export const PLAN_LAYERS = {
  SLAB: "楼板",
  WALL: "隔墙",
  ENVELOPE: "幕墙外壳",
  GLASS: "玻璃隔断",
  WINDOW: "窗扇",
  DOOR: "门",
  STAIR: "楼梯电梯",
  FURNITURE: "家具",
  CAMERA: "相机",
};

/**
 * 把一份 plan_scene/2 数据建成分图层的 THREE.Group。
 *
 * @param {object} S       *_plan_scene.json 解析后的对象
 * @param {object} opts
 *   - wallMode   "real"(默认，图纸层高) | "standard"(2.8m)
 *   - skip       不建的图层名数组，例如 ["相机"]（园区总览自己画点位）
 *   - slabColor / slabOpacity / slabEdgeColor  楼板样式覆盖（园区总览要跟壳体配色）
 *   - linework     同层的 `*_plan_linework.json`（plan-linework/v1）。给了就把楼梯/电梯
 *                  画成图纸 2D 线稿（全系统统一，用户 2026-09-03）
 *   - furniture2d  true 时家具也用线稿代替 3D 低模（9号楼全部、1号楼 5F）
 * @returns {{group: THREE.Group, layers: Object<string,THREE.Group>, cameraMesh: ?THREE.InstancedMesh, wallHeight: number}}
 *   group 里所有 geometry/material 都挂在子对象上，调用方 traverse dispose 即可回收。
 */
export function buildPlanSceneLayers(S, opts = {}) {
  const skip = new Set(opts.skip || []);
  const group = new THREE.Group();
  group.name = `plan-scene-${S.building?.drawing_code ?? "?"}-${S.floor ?? "?"}`;
  const layers = {};
  const H = planWallHeight(S, opts.wallMode ?? "real");

  const layer = (name) => {
    const g = new THREE.Group();
    g.name = name;
    group.add(g);
    layers[name] = g;
    return g;
  };

  const L = PLAN_LAYERS;
  if (!skip.has(L.SLAB)) buildSlab(layer(L.SLAB), S, opts);
  if (!skip.has(L.WALL)) {
    buildSolid(layer(L.WALL), S.wall_mass, H, PLAN_COLORS.wall, false);
  }
  if (!skip.has(L.ENVELOPE)) {
    // ★ 外壳不一定是幕墙。原来这里写死 translucent=true（opacity 0.22），
    //   于是**所有**楼层的外圈在 3D 里都是一层玻璃鬼影 —— 用户看到的就是
    //   "外墙没了"，红笔圈着外圈问"墙体定位图标出来的是墙，为什么不显示"。
    //   而外轮廓环是 pick_ring 按**面积最大**取的，图层名只做记录不做筛选
    //   （对"选环"是对的），结果全库 18 层里环真正落在幕墙线上的只有一半：
    //   T4 1F 的环在 `A_GEN_HID`、T4 4F 在 `FF-活动家具`、P1 3F 在天花造型层。
    //   build.py 现在按几何实测（幕墙线贴环覆盖率）判定并写进
    //   footprint.envelope_kind。缺这个字段的旧场景**维持原样按幕墙渲染**。
    //   幕墙那一支 2026-09-13 改成 buildCurtainEnvelope：玻璃照旧，
    //   但加不透明压顶/底座，否则整层读不成一个体（见那个函数的注释）。
    const solidEnv = S.footprint?.envelope_kind === "solid";
    if (solidEnv) {
      buildSolid(layer(L.ENVELOPE), S.envelope_mass,
                 S.dimensions.envelope_height_m, PLAN_COLORS.wall, false);
    } else {
      buildCurtainEnvelope(layer(L.ENVELOPE), S.envelope_mass,
                           S.dimensions.envelope_height_m);
    }
  }
  if (!skip.has(L.GLASS)) {
    buildSolid(layer(L.GLASS), S.glass_mass, Math.min(H, 2.8),
               PLAN_COLORS.glass, true);
  }
  if (!skip.has(L.WINDOW)) buildWindows(layer(L.WINDOW), S);
  if (!skip.has(L.DOOR)) buildDoors(layer(L.DOOR), S);
  // ── 楼梯 / 电梯 / 家具：有图纸线稿就铺 2D，没有才退回 3D 体块 ─────────
  // 用户 2026-09-03：楼梯、电梯**全系统**改成地下 B3 那种图纸原样；
  // 家具是否改 2D 由调用方按楼层决定（opts.furniture2d），缺省仍是 3D 低模。
  const LW = opts.linework && opts.linework.schema === LINEWORK_SCHEMA ? opts.linework : null;
  const lwGroups = [];
  if (!skip.has(L.STAIR)) {
    if (LW && (LW.groups?.stair?.length || LW.groups?.elevator?.length)) {
      lwGroups.push("stair", "elevator");
    } else {
      buildStairs(layer(L.STAIR), S);
    }
  }
  if (!skip.has(L.FURNITURE)) {
    if (LW && opts.furniture2d && LW.groups?.furniture?.length) {
      lwGroups.push("furniture");
    } else {
      buildFurniture(layer(L.FURNITURE), S);
    }
  }
  if (lwGroups.length) {
    const gStair = lwGroups.includes("stair") ? layer(L.STAIR) : null;
    const gFurn = lwGroups.includes("furniture") ? layer(L.FURNITURE) : null;
    if (gStair) buildLinework(gStair, LW, ["stair", "elevator"]);
    if (gFurn) buildLinework(gFurn, LW, ["furniture"]);
  }

  let cameraMesh = null;
  if (!skip.has(L.CAMERA)) {
    cameraMesh = buildCameras(layer(L.CAMERA), S, H + 0.05);
  }

  return { group, layers, cameraMesh, wallHeight: H };
}
