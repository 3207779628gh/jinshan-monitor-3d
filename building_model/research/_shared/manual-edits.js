/**
 * 人工修正（墙线 / 房间名）的**唯一实现**。
 *
 * 核查页（wall-extraction-review）负责**产生**修正，园区 3D（campus-layered-overview）
 * 负责**消费**修正。两边必须用同一份代码，否则会出现"核查页上改好了、
 * 3D 里没变"或者"两边坐标算法差一个符号"这种查半天的分叉 ——
 * CLAUDE.md 已经为 `plan-scene-3d.js` 被复制了一份而吃过一次亏。
 *
 * ## 定位：非破坏性覆盖
 *
 * 产物 JSON 一个字节都不改。修正单独存 `research/_edits/<scope>.json`，
 * 页面加载产物后把修正叠上去。好处：
 *   · 产物重跑不会冲掉人工劳动（产物是脚本生成的，人工改进去下次就没了）；
 *   · `qa_gate` / `qa_regression` 的基线仍然对着**机器产物**，不被人工改动污染；
 *   · 人改了什么一目了然，可以单独审计、单独撤销。
 *
 * ## 坐标约定（唯一真相）
 *
 * 修正文件里的坐标一律是 **CAD 世界坐标 mm**，和地上产物 `walls[].x1_mm` 同一套。
 * 各消费方自己把 mm 换成自己的场景米制，换算参数**从产物里读**，不写死：
 *
 *     地上 plan scene   coordinate_system.center_mm       → x=(x_mm-cx)/1000, z=-(y_mm-cy)/1000
 *     地下 parking      coordinate_system.source_origin_mm → 同上
 *
 * 之所以统一用 mm 而不是米：地下有两份产物（parking + detail 副本）用同一个
 * 显示坐标系但不同字段名，地上 plan scene 的 `scene_start` 是构建期算好的，
 * 只有 mm 是三者都有、且不会随渲染口径变的那一层。
 */

export const EDITS_SCHEMA = "manual-edits/v1";
const EDITS_BASE = "/api/edits";

/** 空修正。所有消费方都应该能吃下这个而什么都不改。 */
export function emptyEdits(scope = "") {
  return {
    schema: EDITS_SCHEMA,
    scope,
    walls: { added: [], removed: [], moved: {} },
    labels: { added: [], removed: [], edited: {} },
    // 相机点位的标注：{ "<国标码或点位id>": { text, at } }。
    // 用户 2026-09-01：「标注编辑功能要可以在任意一个点位来进行标注」——
    // 房间名解决的是"这块地方叫什么"，点位标注解决的是"这台相机有什么要交代的"
    // （挡住了、待更换、朝向不对……），是运维真正会写的东西。
    // 键用国标码优先：它是这台相机的身份，产物重跑不变；没有国标码才退回 id。
    //
    // moved 是**点位校准**（2026-09-06，用户：「要有可以自助校准摄像头点位的功能」）：
    //   { "<国标码或id>": { x_mm, y_mm, rotation_deg, at, gb, place, note } }
    // 图纸上的点位符号和相机的实际安装位置常常差几米（施工时挪过、图纸画的是
    // 设计位），运维一眼就知道该往哪挪，但没有工具改。校准写在这里而不是改产物，
    // 理由和墙线一样：产物重跑不冲掉人工劳动，QA 基线仍对着机器产物。
    // ★ 坐标同样是 CAD 世界坐标 mm，与 walls/labels 同一套，不存场景米制 ——
    //   存米制的话换一代产物（原点变了）校准就会整体错位。
    // 只有校准（位置/朝向）。**写标注 2026-09-13 按用户要求整条去掉** ——
    // 那个功能从 2026-09-01 上线到删掉，全库一条标注都没写过。
    //
    // added 是**人工新增点位**（2026-09-15，用户：「让用户输入一些关于相机的
    // 一些信息之后就可以将这个监控点位添加到咱们的 3d 场景中」）。
    //   [{ id, gb, place, label, x_mm, y_mm, rotation_deg, state, symbol_type, at }]
    //
    // 为什么需要它：图纸上没画到的相机，以前只能重跑整条 CAD 管线才能进场景。
    // 全库实测有 133 台"平台里有、3D 里没有"的相机（`data/camera_catalog.json`），
    // 它们的国标码、位置、在线状态都是现成的，缺的只是**一个落点坐标**。
    //
    // ★ `gb` 是这条记录的灵魂：回放链路认且只认国标码（playback_sdk.js 的
    //   playRecord 只传 camera:<国标码>）。没有 gb 的新增点位画得出来但播不了，
    //   所以新增时 gb 必填 —— 这跟"图纸提取的点位允许 gb='' 留灰点"是两回事：
    //   那边是"图上有这个符号但查不到编号"，这边是人主动加的，没编号就没有意义。
    // ★ 坐标同样是 CAD 世界坐标 mm，和 walls/labels 一套。
    cameras: { moved: {}, added: [] },
    // 人工标记区（2026-09-08）。用户：「我要标注好地下车库电梯厅、楼栋的位置，
    // 让你通过某种手法高亮显示出来，但是现在我没有工具来标注」。
    //
    // 房间名只是一块牌子，回答"这里叫什么"；标记区回答的是**"这一片是什么"** ——
    // 电梯厅、某号楼底下的那片车位、消防登高面。它要圈出范围、要在几百米跨度的
    // 车库里一眼看得见，所以渲染成半透明高亮体块 + 光晕（和 full3d 自带的
    // 电梯厅高亮同一套观感，见 full3d-scene.js 的 LOBBY_STYLE）。
    //
    // { id, text, kind:"lobby"|"building"|"area", x1_mm,y1_mm,x2_mm,y2_mm,
    //   height_m, at }
    // ★ 坐标同样是 CAD 世界坐标 mm，和 walls/labels 一套 —— 存场景米制的话
    //   换一代产物（原点变了）标记会整体错位。
    marks: { added: [] },
  };
}

/** 把任意形状的修正对象补全成完整结构（老文件缺字段时不炸）。 */
export function normalizeEdits(raw, scope = "") {
  const base = emptyEdits(scope);
  if (!raw || typeof raw !== "object") return base;
  const w = raw.walls || {};
  const l = raw.labels || {};
  return {
    ...base,
    ...raw,
    scope: raw.scope || scope,
    walls: {
      added: Array.isArray(w.added) ? w.added : [],
      removed: Array.isArray(w.removed) ? w.removed : [],
      moved: w.moved && typeof w.moved === "object" ? w.moved : {},
    },
    cameras: {
      moved: (raw.cameras && typeof raw.cameras.moved === "object" && raw.cameras.moved) || {},
      added: Array.isArray(raw.cameras?.added) ? raw.cameras.added : [],
    },
    labels: {
      added: Array.isArray(l.added) ? l.added : [],
      removed: Array.isArray(l.removed) ? l.removed : [],
      edited: l.edited && typeof l.edited === "object" ? l.edited : {},
    },
    marks: {
      added: Array.isArray(raw.marks?.added) ? raw.marks.added : [],
    },
  };
}

/**
 * 这一层的墙以谁为准：`"manual"` = 人工标注，`"auto"`/缺省 = 自动提取。
 *
 * ★ 显式开关，**不做启发式**。曾经想过"有手工墙就自动让位给人工"，
 *   那会误伤：有人只补两堵墙堵个缺口，不该因此把整层自动提取关掉。
 *   哪一层以谁为准是人的决定，就该显式写在修正文件里、可审计、可反悔。
 *   （地下 B2 用户 2026-09-01 决定用人工版；B3/B4 没这个键，用自动墙轴。）
 */
export function wallSourcePreference(edits) {
  const value = edits?.wall_source;
  return value === "manual" ? "manual" : "auto";
}

export function isEmptyEdits(edits) {
  const e = normalizeEdits(edits);
  return e.walls.added.length === 0 && e.walls.removed.length === 0
    && Object.keys(e.walls.moved).length === 0
    && e.labels.added.length === 0 && e.labels.removed.length === 0
    && Object.keys(e.labels.edited).length === 0
    && Object.keys(e.cameras.moved).length === 0
    && e.cameras.added.length === 0
    && e.marks.added.length === 0;
}

/**
 * 产物文件名 → 修正 scope。**两个页面都调这一个函数**，不各自手抄映射表。
 *   T4_1F_plan_scene.json          → T4_1F        （核查页的 key 就是这个）
 *   T6_3F_grafted_plan_scene.json  → T6_3F_grafted
 *   B5_P1_3F_scene.json            → B5_P1_3F
 *   D_B2_parking.json              → D_B2
 */
export function scopeFromSceneSource(source) {
  const file = String(source || "").split("/").pop();
  return file
    .replace(/_plan_scene\.json$/, "")
    .replace(/_parking\.json$/, "")
    .replace(/_scene\.json$/, "")
    .replace(/\.json$/, "")
    .replace(/[^A-Za-z0-9_-]/g, "_");
}

/**
 * 一个楼层要套用哪几个 scope，按**先父后子**的顺序返回。
 *
 * 8号楼 3F~13F 是 11 层共用一张合并图幅：几何来自 `T6_3F-13F`，
 * 房间名和相机是逐层嫁接的。所以**墙改在父 scope**（一次改，11 层同时对），
 * **房间名改在本层 scope**（每层的房间名本来就不一样）。
 * 父 scope 从产物自己的 `camera_graft.geometry_from` 推，不手抄。
 */
export function scopeChain(sceneData, sceneSource) {
  const own = scopeFromSceneSource(sceneSource);
  const parentFile = sceneData?.camera_graft?.geometry_from;
  const parent = parentFile ? scopeFromSceneSource(parentFile) : null;
  return {
    own,
    parent: parent && parent !== own ? parent : null,
    /** 墙改往哪存：有父就存父（共享图幅） */
    wallScope: parent && parent !== own ? parent : own,
    /** 房间名改往哪存：永远是本层 */
    labelScope: own,
    /** 读取顺序：父的先套，本层的后套（本层可以覆盖父） */
    readOrder: parent && parent !== own ? [parent, own] : [own],
  };
}

/* ---------- 读写 ---------- */

/* ============================================================
   ★ 读不到修正时，返回的空壳必须打记号（2026-09-15，事故后加）
   ------------------------------------------------------------
   原来这里读失败就静默 `return emptyEdits(scope)`，理由写在注释里：
   "不能因为修正读不到就把整层 3D 打不开"。**对渲染来说这是对的**，
   少画几条人工墙也比整层打不开强。

   但**对编辑器是致命的**：编辑器拿到空壳后，以为"这一层本来就没有修正"，
   人接着改点什么、一保存，就把盘上真实的内容**整份覆盖**掉了。

   2026-09-15 实测复现：让 `/api/edits/T1_4F` 失败一次再开编辑，
   状态栏从「房间名 40 处 · 墙 51 处」变成**全 0，而且毫无提示**。
   8号楼屋顶 `T6_WD` 那 31 条手画墙 + 42 条删墙记录就是这么没的 ——
   写坏那一版**没有 `produced_by` / `coordinate_note` / `axis_deg`**
   （完好版有，核查页写的），而 `normalizeEdits` 是 `{...base, ...raw}`、
   会保留额外键，所以那一版的来源只能是 `emptyEdits()`，不是磁盘上的文件。
   触发窗口就是一次服务重启。

   所以现在：**渲染照旧宽容，编辑器必须拒绝拿着空壳进场**。
   ============================================================ */
/** 读不到修正时返回的空壳上打这个记号。 */
export const LOAD_FAILED = "__load_failed";

function failedEdits(scope, why) {
  const e = emptyEdits(scope);
  e[LOAD_FAILED] = why || "unknown";
  return e;
}

/** 这份修正是不是"读失败后的空壳"（而不是真的没有修正）。 */
export function isLoadFailed(edits) {
  return Boolean(edits && edits[LOAD_FAILED]);
}

export async function loadEdits(scope) {
  if (!scope) return emptyEdits("");
  try {
    const r = await fetch(`${EDITS_BASE}/${encodeURIComponent(scope)}`, { cache: "no-store" });
    if (!r.ok) return failedEdits(scope, `HTTP ${r.status}`);
    return normalizeEdits(await r.json(), scope);
  } catch (error) {
    return failedEdits(scope, error?.message || "fetch failed");
  }
}

/** 按 scopeChain.readOrder 读多份并合并（父在前、本层在后）。 */
export async function loadEditsChain(scopes) {
  const parts = await Promise.all(scopes.map(loadEdits));
  return mergeEdits(parts);
}

export function mergeEdits(list) {
  const out = emptyEdits(list.map((e) => e?.scope).filter(Boolean).join("+"));
  list.forEach((raw) => {
    const e = normalizeEdits(raw);
    out.walls.added.push(...e.walls.added);
    out.walls.removed.push(...e.walls.removed);
    Object.assign(out.walls.moved, e.walls.moved);
    out.labels.added.push(...e.labels.added);
    out.labels.removed.push(...e.labels.removed);
    Object.assign(out.labels.edited, e.labels.edited);
    Object.assign(out.cameras.moved, e.cameras.moved);
    out.cameras.added.push(...e.cameras.added);
    out.marks.added.push(...e.marks.added);
    // ★ 合并时必须把 walls/labels **以外**的决策键也带过来。
    //   这里只搬 walls/labels 的话，`wall_source: "manual"` 会被静默丢掉，
    //   表现是"开关写了但没生效"，而且不报错 —— 2026-09-01 实测踩过：
    //   B2 声明了以人工为准，实际却把自动墙轴和手工墙**两份叠着画**。
    //   任一 scope 说 manual 就按 manual（人工优先，不会被父 scope 覆盖回去）。
    if (raw?.wall_source === "manual") out.wall_source = "manual";
    // 链上任何一段读失败，合并结果就是不可信的 —— 8号楼 3F~13F 要读两个 scope
    // （墙在父、房间名在本层），只坏一个也不能让编辑器拿去覆盖。
    if (raw && raw[LOAD_FAILED]) out[LOAD_FAILED] = raw[LOAD_FAILED];
  });
  return out;
}

/**
 * @param opts.confirmShrink 明确同意"这次保存会让修正大幅减少"。
 *   服务端有一道**掉量闸门**（2026-09-15 加，起因是 T6_WD 的 31 条手画墙被一次
 *   保存静默写空）：某个桶的条目数掉一半以上就回 409。带上这个标志才放行。
 *   ★ 别为了"省事"默认传 true —— 那等于把闸门拆了。
 */
export async function saveEdits(scope, edits, note = "", opts = {}) {
  const payload = normalizeEdits(edits, scope);
  // 这是**运行期记号**，不是修正内容。normalizeEdits 会把 raw 的额外键原样带过来
  // （`{...base, ...raw}`），不删的话它会落进 _edits 文件里。
  delete payload[LOAD_FAILED];
  if (opts.confirmShrink) payload.confirm_shrink = true;
  // 备注跟着这一版一起存，历史列表靠它区分"哪一版是我要的那版"。
  // 不进 normalizeEdits 的结构里：它是**这一次保存**的说明，不是修正内容本身。
  if (note) payload.note = String(note).slice(0, 80);
  const r = await fetch(`${EDITS_BASE}/${encodeURIComponent(scope)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) {
    let body = null;
    try { body = await r.json(); } catch { /* 非 JSON 响应，下面退回 HTTP 码 */ }
    const err = new Error(`保存失败：${body?.error || `HTTP ${r.status}`}`);
    // 结构化信息原样带上去：调用方要靠 code 区分"该弹确认框"还是"该报错"。
    // 只丢一个字符串的话，掉量闸门就只能变成一句看不懂的 toast。
    err.status = r.status;
    err.code = body?.code || null;
    err.detail = body?.detail || "";
    err.shrink = body?.shrink || null;
    err.need = body?.need || null;
    throw err;
  }
  return r.json();
}

/* ── 版本控制（2026-09-01）──────────────────────────────────────────
   用户：「给这个系统内引入版本控制，因为这个系统是给客户使用的，
   要让它可以还原到原来的版本」。

   历史本来就在攒 —— serve_live 每次保存/撤销前都会把当前版本存一份带时间戳的
   到 `_edits/_history/`（2026-09-01 用户手描的 818 条墙差点被单个 .bak 槽位
   覆盖掉，之后才改成留 20 份）。这两个函数只是把它接出来给界面用。

   ★ 还原**本身也会先归档当前版本**，所以点错了还能再还原回来。
   ────────────────────────────────────────────────────────────────── */

/* ── 人工修正后重新合成的 3D 墙体块 ──────────────────────────────────
   平面场景产物里墙有**两份**表达，用途完全不同：
     walls[]     线段    ← 语义层：相机绑定、核查页 2D 编辑器、人工修正都对着它
     wall_mass[] 多边形  ← 渲染层：**3D 实际挤出的就是它**
   `applyWallEdits` 只改前者，**改不到后者** —— 于是"核查页画了墙、保存了、
   核查页也显示了，园区 3D 里一点没变"（用户 2026-09-02 报的就是这个）。

   `rebuild_edited_mass.py` 按构建期同一套算法（带状 buffer 求并集）重算，
   写到 `_edits/_derived/<scope>_mass.json`。产物一个字节不改，
   派生文件是可重算的中间产物，删了重跑就有。
   ★ 改完墙必须重跑那个脚本，否则 3D 还是旧的。
   ────────────────────────────────────────────────────────────────── */
const DERIVED_BASE = "/research/_edits/_derived";

export async function loadEditedMass(scope) {
  if (!scope) return null;
  try {
    const r = await fetch(`${DERIVED_BASE}/${encodeURIComponent(scope)}_mass.json`,
                          { cache: "no-store" });
    if (!r.ok) return null;                 // 这一层没改过墙，正常情况
    const d = await r.json();
    return d?.schema === "plan-scene-edited-mass/v1" ? d : null;
  } catch {
    return null;                            // 服务没起也不能让整层 3D 打不开
  }
}

/** 某一层的历史版本，新的在前。服务端不支持时返回空列表，不抛错。 */
export async function listEditHistory(scope) {
  if (!scope) return { scope: "", current: null, versions: [] };
  try {
    const r = await fetch(`${EDITS_BASE}/${encodeURIComponent(scope)}/history`, { cache: "no-store" });
    if (!r.ok) return { scope, current: null, versions: [], unsupported: true };
    return await r.json();
  } catch {
    return { scope, current: null, versions: [], unsupported: true };
  }
}

/** 还原到某一份历史版本。成功后调用方应重新 loadEdits 并重建当前层。 */
export async function restoreEditsVersion(scope, version) {
  const r = await fetch(`${EDITS_BASE}/${encodeURIComponent(scope)}/restore`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version }),
  });
  if (!r.ok) {
    let detail = `HTTP ${r.status}`;
    try { detail = (await r.json()).error || detail; } catch { /* 保持 HTTP 码 */ }
    throw new Error(`还原失败：${detail}`);
  }
  return r.json();
}

/**
 * 删掉某一份历史版本（2026-09-20）。
 *
 * ⚠ 删的是**备份本身**，没有第二份。`_history/` 就是 2026-09-15 那次
 *   「31 条手画墙被静默写空」唯一的救命稻草。调用方必须先让人确认一次。
 *   删不到当前版本和出厂基线 —— 那两个不在 `_history/` 里。
 */
export async function deleteEditsVersion(scope, version) {
  const r = await fetch(
    `${EDITS_BASE}/${encodeURIComponent(scope)}/history/${encodeURIComponent(version)}`,
    { method: "DELETE" },
  );
  if (!r.ok) {
    let detail = `HTTP ${r.status}`;
    try { detail = (await r.json()).error || detail; } catch { /* 保持 HTTP 码 */ }
    throw new Error(`删除失败：${detail}`);
  }
  return r.json();
}

export async function deleteEdits(scope) {
  const r = await fetch(`${EDITS_BASE}/${encodeURIComponent(scope)}`, { method: "DELETE" });
  if (!r.ok) throw new Error(`撤销失败：HTTP ${r.status}`);
  return r.json();
}

/**
 * 撤销全部 = 还原到**出厂基线**（2026-09-13）。
 *
 * 和 deleteEdits 的区别就是这次改动的全部意义：deleteEdits 把这一层的人工修正
 * 清零到机器产物，客户点一下，我们交付前描的墙和改的房间名一起没；
 * 这个接口只把客户自己的改动退掉，退到**他拿到系统时的样子**。
 * 服务端会先把当前版本归档，所以退错了还能从历史里回来。
 */
export async function revertEditsToBaseline(scope) {
  const r = await fetch(`${EDITS_BASE}/${encodeURIComponent(scope)}/revert`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  if (!r.ok) {
    let detail = `HTTP ${r.status}`;
    try { detail = (await r.json()).error || detail; } catch { /* 保持 HTTP 码 */ }
    throw new Error(`还原失败：${detail}`);
  }
  return r.json();
}

export async function editsIndex() {
  try {
    const r = await fetch(EDITS_BASE, { cache: "no-store" });
    if (!r.ok) return {};
    return (await r.json()).scopes || {};
  } catch {
    return {};
  }
}

/* ---------- 套用 ---------- */

/**
 * mm → 场景米制的换算器。传产物的 `coordinate_system`，返回一个函数。
 * 地上用 `center_mm`，地下用 `source_origin_mm`，**两者数学上完全一样**，
 * 只是字段名不同 —— 所以这里两个都认，不给调用方留"该传哪个"的判断题。
 */
export function sceneMapperFrom(coordinateSystem) {
  // 三套产物给这个原点起了三个名字。**都认**，不给调用方留"该传哪个"的判断题 ——
  // 漏认一个的表现是"这一层的修正保存了但看不见"，而且不报错。
  //   center_mm          地上全要素 t1-5f-plan-3d/scene/2
  //   source_origin_mm   地下 underground-parking-scene/v1
  //   cad_origin_used_mm 墙线版 multi-building-authority-preview-scene/v1
  const origin = coordinateSystem?.center_mm
    || coordinateSystem?.source_origin_mm
    || coordinateSystem?.cad_origin_used_mm;
  if (!Array.isArray(origin) || origin.length < 2) return null;
  const [cx, cy] = origin;
  return (xMm, yMm) => [
    Math.round(((xMm - cx) / 1000) * 1e4) / 1e4,
    Math.round((-(yMm - cy) / 1000) * 1e4) / 1e4,
  ];
}

/**
 * 反向：场景米制 → CAD mm。在 3D 里点一下要新建房间名时用。
 * 和 sceneMapperFrom 必须严格互逆，所以放在一起写，改一个就得改另一个。
 */
export function mmMapperFrom(coordinateSystem) {
  // 三套产物给这个原点起了三个名字。**都认**，不给调用方留"该传哪个"的判断题 ——
  // 漏认一个的表现是"这一层的修正保存了但看不见"，而且不报错。
  //   center_mm          地上全要素 t1-5f-plan-3d/scene/2
  //   source_origin_mm   地下 underground-parking-scene/v1
  //   cad_origin_used_mm 墙线版 multi-building-authority-preview-scene/v1
  const origin = coordinateSystem?.center_mm
    || coordinateSystem?.source_origin_mm
    || coordinateSystem?.cad_origin_used_mm;
  if (!Array.isArray(origin) || origin.length < 2) return null;
  const [cx, cy] = origin;
  return (sceneX, sceneZ) => [
    Math.round(cx + sceneX * 1000),
    Math.round(cy - sceneZ * 1000),
  ];
}

/**
 * 把修正套到墙数组上。
 *
 * @param walls   产物里的墙（plan scene 的 walls / envelope / glass，或地下 parking 的 walls）
 * @param edits   normalizeEdits 后的修正
 * @param opts.toScene   mm → [x,z] 的换算器（sceneMapperFrom 产出）。给了就同时写 scene_start/scene_end
 * @param opts.bucket    只套用属于这一桶的手工墙（"wall" | "envelope" | "glass"）；不传则全要
 * @param opts.idOf      取墙 id 的方法，默认 w => w.id
 * @param opts.mmOf      取墙 mm 端点的方法，默认读 x1_mm/y1_mm/x2_mm/y2_mm
 */
export function applyWallEdits(walls, edits, opts = {}) {
  const e = normalizeEdits(edits);
  const idOf = opts.idOf || ((w) => w.id);
  const toScene = opts.toScene || null;
  const removed = new Set(e.walls.removed);
  const moved = e.walls.moved;

  const writeGeom = (target, mm) => {
    target.x1_mm = mm.x1_mm; target.y1_mm = mm.y1_mm;
    target.x2_mm = mm.x2_mm; target.y2_mm = mm.y2_mm;
    if (mm.thickness_mm != null) target.thickness_mm = mm.thickness_mm;
    if (toScene) {
      target.scene_start = toScene(mm.x1_mm, mm.y1_mm);
      target.scene_end = toScene(mm.x2_mm, mm.y2_mm);
      // 地下 detail 副本用 start/end 这两个名字；两套都写，消费方读哪个都对。
      target.start = target.scene_start;
      target.end = target.scene_end;
    }
    return target;
  };

  const out = [];
  (walls || []).forEach((w) => {
    const id = idOf(w);
    if (id && removed.has(id)) return;
    if (id && moved[id]) {
      out.push(writeGeom({ ...w, manual_moved: true }, { ...w, ...moved[id] }));
      return;
    }
    out.push(w);
  });

  if (opts.skipAdded) return out;      // 只要"删除/挪动"，新增的墙由调用方另外渲染
  e.walls.added.forEach((m) => {
    if (opts.bucket && (m.bucket || "wall") !== opts.bucket) return;
    out.push(writeGeom({
      id: m.id,
      kind: m.kind || "partition",
      thickness_mm: m.thickness_mm ?? 200,
      height_m: m.height_m ?? 2.8,
      outer: !!m.outer,
      runtime_geometry: "single_vertical_plane",
      manual_added: true,
      note: m.note || "",
    }, m));
  });
  return out;
}

/**
 * 把修正套到房间名数组上。房间名产物字段是 `{id, text, x_mm, y_mm, scene}`；
 * 地下 detail 副本只有 `{text, scene}`（没有 id、没有 mm），
 * 所以那边用 `位置指纹` 当 id —— 见 labelKey()。
 */
export function labelKey(label, index) {
  if (label?.id) return label.id;
  const s = label?.scene;
  if (Array.isArray(s)) return `pos:${s[0].toFixed(2)},${s[1].toFixed(2)}`;
  return `idx:${index}`;
}

export function applyLabelEdits(labels, edits, opts = {}) {
  const e = normalizeEdits(edits);
  const toScene = opts.toScene || null;
  const removed = new Set(e.labels.removed);
  const edited = e.labels.edited;

  const out = [];
  (labels || []).forEach((lab, i) => {
    const key = labelKey(lab, i);
    if (removed.has(key)) return;
    const patch = edited[key];
    if (!patch) { out.push(lab); return; }
    const next = { ...lab, manual_edited: true };
    if (patch.text != null) next.text = patch.text;
    // 标签颜色（2026-09-13，用户："加一个编辑房间名称标签颜色的功能"）。
    // 空串/缺失＝跟随主题默认色，所以只有非空才写，别把 "" 传给渲染层。
    if (patch.color) next.color = patch.color;
    if (patch.x_mm != null) {
      next.x_mm = patch.x_mm; next.y_mm = patch.y_mm;
      if (toScene) next.scene = toScene(patch.x_mm, patch.y_mm);
    }
    out.push(next);
  });

  e.labels.added.forEach((m) => {
    const next = {
      id: m.id, text: m.text, kind: m.kind || "room",
      x_mm: m.x_mm, y_mm: m.y_mm, manual_added: true,
    };
    if (m.color) next.color = m.color;
    next.scene = toScene ? toScene(m.x_mm, m.y_mm) : (m.scene || [0, 0]);
    out.push(next);
  });
  return out;
}

/* ---------- 点位校准（2026-09-06）---------- */

/**
 * 一台相机在修正文件里的键。**国标码优先** —— 它是这台相机的身份，
 * 产物重跑、图纸换代都不变；没有国标码（灰点 / draft）才退回点位 id。
 * floor-edit.js 直接借这个函数，不另写一份：抄一份就会出现"这边按 A 键存、
 * 那边按 B 键读"，同一台相机被拆成两条。
 */
export function cameraKey(cam) {
  if (!cam) return null;
  return cam.gb || cam.id || cam.place || null;
}

/**
 * 把点位校准套到相机数组上。
 *
 * 三种产物的相机字段名不一样，这里**按原字段回写**，不强行统一：
 *   全要素 plan scene   x_mm / y_mm      + rotation_deg
 *   墙线版 preview      x_mm / y_mm      + rotation_rad
 *   地下 parking        center_mm[2]     + rotation_deg
 * 场景坐标 `scene` 三家都有，由 toScene 统一从 mm 重算 —— 渲染只认它。
 *
 * ★ 校准过的点位打 `manual_calibrated: true`，渲染方据此标出来。
 *   人挪过的位置必须看得出是人挪的，否则下一个人无从判断"图上这个点
 *   到底是图纸原文还是有人改过"。
 *
 * @param cameras 产物里的相机数组
 * @param edits   normalizeEdits 后的修正
 * @param opts.toScene mm → [x,z] 换算器（sceneMapperFrom 产出）
 */
export function applyCameraEdits(cameras, edits, opts = {}) {
  const e = normalizeEdits(edits);
  const moved = e.cameras.moved;
  const added = e.cameras.added;
  const toScene = opts.toScene || null;
  const base = Array.isArray(cameras) ? cameras : [];
  if (!Object.keys(moved).length && !added.length) return base;

  // ① 先把人工新增的点位并进来，② 再统一套校准 —— 顺序不能反。
  //    人加完一台相机常常紧接着挪它一下，那一挪写的是 `moved`；先 concat 再 map
  //    才能让 moved 同时管住产物点位和新增点位。反过来写的表现是"新加的点位挪不动"。
  const withAdded = added.length ? concatAddedCameras(base, added, toScene) : base;
  if (!Object.keys(moved).length) return withAdded;
  return withAdded.map((cam) => {
    const patch = moved[cameraKey(cam)];
    if (!patch) return cam;
    const next = { ...cam, manual_calibrated: true };
    if (Number.isFinite(patch.x_mm) && Number.isFinite(patch.y_mm)) {
      if (Array.isArray(cam.center_mm)) next.center_mm = [patch.x_mm, patch.y_mm];
      if (cam.x_mm != null) { next.x_mm = patch.x_mm; next.y_mm = patch.y_mm; }
      // 两个 mm 字段都没有的老产物：至少把 scene 改对，渲染就对了。
      if (toScene) next.scene = toScene(patch.x_mm, patch.y_mm);
    }
    if (Number.isFinite(patch.rotation_deg)) {
      next.rotation_deg = patch.rotation_deg;
      // 墙线版产物读的是 rotation_rad。只写 deg 的话 cameraMarker 确实也能用
      // （它优先读 deg），但产物里两个字段会互相矛盾，导出/复核时会踩坑。
      if (cam.rotation_rad != null) next.rotation_rad = (patch.rotation_deg * Math.PI) / 180;
    }
    return next;
  });
}

/**
 * 把 `cameras.added` 并进相机数组，返回新数组（不改入参）。
 *
 * ★ **按 cameraKey 去重，产物优先**。这不是洁癖，是硬红线：CLAUDE.md 写着
 *   「同一场景内出现重复国标码 = 直接不通过（不是告警）…点了会出别处的画面，
 *   错的信息比缺失的信息更糟」。人工新增的点位迟早会和产物撞上 —— 今天图纸上
 *   没画这台相机，所以人手工加了；明天图纸补测重跑，产物里就有了。那一刻
 *   如果两条都画，场景里会出现两个同码点位，其中一个位置必然是错的。
 *   让产物赢，人工那条自动隐身（文件里还留着，删不删由人决定）。
 *
 * @param {Array}  base    产物里的相机
 * @param {Array}  added   edits.cameras.added
 * @param {Function} toScene mm → [x,z]；没有它就算不出落点，整条跳过
 */
function concatAddedCameras(base, added, toScene) {
  const seen = new Set();
  base.forEach((cam) => {
    const k = cameraKey(cam);
    if (k) seen.add(k);
  });
  const extra = [];
  added.forEach((row) => {
    if (!row) return;
    const key = cameraKey(row);
    if (key && seen.has(key)) return;      // 产物里已经有了 → 让位
    const x = Number(row.x_mm);
    const y = Number(row.y_mm);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    // 没有 mm→场景 的换算器就画不到正确位置。宁可不画，也不要拿 [0,0] 顶上 ——
    // 那会让点位堆在楼层原点，看起来像"加错地方了"而不是"加不了"。
    if (!toScene) return;
    if (key) seen.add(key);
    extra.push({
      ...row,
      scene: toScene(x, y),
      x_mm: x,
      y_mm: y,
      // 人工放的落点，本质上就是"100% 校准过的位置"，复用同一个白虚线圈，
      // 让人一眼看出"这个点不是图纸上的"。
      manual_calibrated: true,
      manual_added: true,
    });
  });
  return extra.length ? base.concat(extra) : base;
}

/**
 * 相机的原始 CAD mm 坐标 —— 校准时要拿它当"复位"的目标，也用来算挪了多远。
 * 三种产物字段名不同，认全，认不出就返回 null（调用方据此禁用校准）。
 */
export function cameraMm(cam) {
  if (!cam) return null;
  if (Number.isFinite(cam.x_mm) && Number.isFinite(cam.y_mm)) return [cam.x_mm, cam.y_mm];
  if (Array.isArray(cam.center_mm) && cam.center_mm.length >= 2) {
    return [Number(cam.center_mm[0]), Number(cam.center_mm[1])];
  }
  if (Array.isArray(cam.raw_cad_mm) && cam.raw_cad_mm.length >= 2) {
    return [Number(cam.raw_cad_mm[0]), Number(cam.raw_cad_mm[1])];
  }
  return null;
}

/* ---------- 吸附引擎（画墙时用） ---------- */

/**
 * 从一批墙里量出**主轴角度**（0~90°）。
 *
 * 用户要的是"我画的线自动跟已有墙对齐"，而不是"跟屏幕水平线对齐" ——
 * 楼栋在 CAD 里可能是斜的（园区里 T3/P1 就不是正南北）。所以吸附的基准
 * 必须是**已有墙自己的角度**：按长度加权做 1° 直方图，取最高的那格。
 * 全部墙都很短或数量为 0 时返回 0（退化成正南北），不假装量到了。
 */
export function dominantAxisDeg(walls, mmOf) {
  const get = mmOf || ((w) => [w.x1_mm, w.y1_mm, w.x2_mm, w.y2_mm]);
  // ★ 精度要求比直觉高得多。第一版用 1° 直方图 + 三格重心，对着一份**实际
  //   精确 0.0°** 的地下图量出了 0.50° —— 因为"取 bin 中心 best+0.5"在数据
  //   正好压在 bin 下边界时是个恒定的 +0.5° 偏置。0.5° 在一条 77 m 的墙上
  //   就是末端偏 670 mm，画长墙会明显不贴源线。
  //   改成：0.02° 细直方图找峰 → 峰值 ±0.3° 内做长度加权均值精修。
  //   与 build_parking_scene.py 的 principal_axis_deg() 是同一套算法，
  //   两边量出来必须是同一个数（人手画的和自动提的要对得上）。
  const BINS = 4500;                             // 0.02° 一格
  const hist = new Float64Array(BINS);
  const entries = [];
  let total = 0;
  (walls || []).forEach((w) => {
    const [x1, y1, x2, y2] = get(w);
    if (![x1, y1, x2, y2].every(Number.isFinite)) return;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 300) return;                       // 30cm 以下的碎段不参与定轴
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    deg = ((deg % 90) + 90) % 90;                // 折到 [0,90)
    hist[Math.floor((deg / 90) * BINS) % BINS] += len;
    entries.push([deg, len]);
    total += len;
  });
  if (total <= 0) return { deg: 0, confidence: 0, sampled_len_m: 0 };
  let peakBin = 0;
  for (let i = 1; i < BINS; i += 1) if (hist[i] > hist[peakBin]) peakBin = i;
  const peak = (peakBin * 90) / BINS;
  // 0 和 90 是同一个方向，精修时要处理环绕：把差折到 (-45,45]
  const wrap = (d) => (d > 45 ? d - 90 : d < -45 ? d + 90 : d);
  let num = 0;
  let den = 0;
  entries.forEach(([deg, len]) => {
    const d = wrap(deg - peak);
    if (Math.abs(d) <= 0.3) { num += d * len; den += len; }
  });
  const axis = (((peak + (den ? num / den : 0)) % 90) + 90) % 90;
  // 集中度 = 有多少长度真的贴着这个轴（±0.05°）
  let aligned = 0;
  entries.forEach(([deg, len]) => {
    if (Math.abs(wrap(deg - axis)) <= 0.05) aligned += len;
  });
  return { deg: axis, confidence: aligned / total, sampled_len_m: Math.round(total / 1000) };
}

/**
 * 把一条线段吸到主轴上。
 *
 * @param a,b        端点 {x,y}（mm）
 * @param axisDeg    主轴角度（dominantAxisDeg 的结果）
 * @param opts.angleTolDeg  夹角容差，超过就不吸（默认 12°）
 * @param opts.allow45      允许吸到 45° 斜向（默认 false）
 * @returns {b:{x,y}, snappedTo:number|null}  snappedTo = 吸到的绝对角度
 *
 * 做法：把 b 绕 a 投影到目标方向的射线上（保长度的投影，不是保端点），
 * 这样"拉正"之后墙的长度是**沿目标方向的投影长**，不会因为拉正凭空变长。
 */
export function snapSegmentToAxis(a, b, axisDeg = 0, opts = {}) {
  const tol = opts.angleTolDeg ?? 12;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) {
    return { b: { ...b }, snappedTo: null, deltaDeg: 0, base: null, offset: null };
  }
  const cur = (Math.atan2(dy, dx) * 180) / Math.PI;
  const fam = [0, 90, 180, 270];
  if (opts.allow45) fam.push(45, 135, 225, 315);

  /* ── 候选基准角 ───────────────────────────────────────────────────
     ① `refDeg`：**起笔那条已有墙**的方向（用户 2026-09-02 要的"画垂直墙"）。
        它优先于全局主轴，而且容差更大 —— 人想接的是眼前这堵墙，
        不是整层加权平均出来的那个方向。楼里常有几度的局部歪斜，
        只按主轴拉正的话，新墙和它要接的那堵墙就是差几度的"看着像直角"。
     ② `axisDeg`：全局主轴，老行为，兜底。
     ── `stickyDeg` 是迟滞：上一帧已经吸在某个角上时，容差放大到
        `tol * stickyFactor` 才允许掉出来。用户原话是"角度不会那么容易
        增大或者减小"—— 没有迟滞的话，手抖一两度就在吸住/不吸住之间跳。
     ────────────────────────────────────────────────────────────── */
  const cands = [];
  if (Number.isFinite(opts.refDeg)) {
    const refTol = opts.refTolDeg ?? Math.max(tol, 20);
    fam.forEach((d) => cands.push({ target: opts.refDeg + d, tol: refTol, kind: "ref", offset: d }));
  }
  fam.forEach((d) => cands.push({ target: axisDeg + d, tol, kind: "axis", offset: d }));

  const sticky = Number.isFinite(opts.stickyDeg) ? opts.stickyDeg : null;
  const stickyFactor = opts.stickyFactor ?? 1.7;

  let best = null;
  for (const c of cands) {
    const diff = ((cur - c.target + 540) % 360) - 180;   // 折到 (-180,180]
    const isSticky = sticky !== null
      && Math.abs(((c.target - sticky + 540) % 360) - 180) < 0.51;
    const limit = isSticky ? c.tol * stickyFactor : c.tol;
    if (Math.abs(diff) > limit) continue;
    // 同样在容差内时：先看是不是上一帧吸住的那个（迟滞），再看 ref 优先，最后比角差
    const rank = (isSticky ? 0 : 1) * 1000 + (c.kind === "ref" ? 0 : 100) + Math.abs(diff);
    if (best === null || rank < best.rank) best = { ...c, diff, rank };
  }
  if (best === null) {
    return { b: { ...b }, snappedTo: null, deltaDeg: 0, base: null, offset: null };
  }
  const rad = (best.target * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const proj = dx * ux + dy * uy;                    // 沿目标方向的投影长（可为负）
  return {
    b: { x: a.x + ux * proj, y: a.y + uy * proj },
    snappedTo: ((best.target % 360) + 360) % 360,
    deltaDeg: best.diff,
    base: best.kind,                 // "ref" = 相对起笔那条墙；"axis" = 全局主轴
    offset: best.offset,             // 相对基准的 0/45/90/…，90 或 270 就是垂直
  };
}

/**
 * 找离某点最近的已有墙，返回它的方向角（度，0~180）和距离。
 *
 * 画垂直墙要的"基准"就是它：人是贴着某堵墙起笔的，想要的直角是相对**那一堵**，
 * 不是相对整层的平均主轴。
 *
 * @param {{x:number,y:number}} p
 * @param {Array<{x1,y1,x2,y2}>} axes
 * @param {number} radiusMm 只认这个半径内的墙
 */
export function nearestWallDirection(p, axes, radiusMm) {
  let best = null;
  for (const w of axes || []) {
    const dx = w.x2 - w.x1;
    const dy = w.y2 - w.y1;
    const L2 = dx * dx + dy * dy;
    if (L2 < 1) continue;
    let t = ((p.x - w.x1) * dx + (p.y - w.y1) * dy) / L2;
    t = Math.max(0, Math.min(1, t));
    const qx = w.x1 + t * dx;
    const qy = w.y1 + t * dy;
    const d = Math.hypot(p.x - qx, p.y - qy);
    if (d > radiusMm) continue;
    if (best === null || d < best.distMm) {
      best = { distMm: d, deg: ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 180, wall: w };
    }
  }
  return best;
}

/**
 * 端点吸附：找 `tolMm` 内最近的已有端点。找不到返回 null。
 * `points` 是扁平的 [x,y,x,y,...]，由调用方一次建好复用（每帧重建会卡）。
 */
export function snapToNearestPoint(x, y, points, tolMm) {
  let bestI = -1;
  let bestD2 = tolMm * tolMm;
  for (let i = 0; i < points.length; i += 2) {
    const dx = points[i] - x;
    const dy = points[i + 1] - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; bestI = i; }
  }
  return bestI < 0 ? null : { x: points[bestI], y: points[bestI + 1], dist: Math.sqrt(bestD2) };
}

/**
 * 共线吸附：一条**已经拉正**的线段，把它整体挪到与附近同向墙严格共线的位置。
 *
 * 场景：用户沿着一堵已有墙的延长线补一段，肉眼看是齐的，数值上差 30mm。
 * 3D 里这 30mm 会变成一条缝。这里在垂直于自身方向上找最近的同向墙轴，
 * 差值在 tolMm 内就整体平移过去。
 *
 * @param seg   {x1,y1,x2,y2}（mm，已拉正）
 * @param axes  [{x1,y1,x2,y2}]，已有墙
 * @returns {seg, movedMm} 或 null（没找到可吸的）
 */
export function snapCollinear(seg, axes, tolMm) {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;                     // 法线
  const ny = ux;
  const selfOffset = seg.x1 * nx + seg.y1 * ny;

  let best = null;
  for (const w of axes) {
    const wdx = w.x2 - w.x1;
    const wdy = w.y2 - w.y1;
    const wlen = Math.hypot(wdx, wdy);
    if (wlen < 1) continue;
    // 只认同向（含反向）的墙：叉积归一化后的正弦值小于 sin(1.5°)
    const sin = Math.abs((ux * wdy - uy * wdx) / wlen);
    if (sin > 0.026) continue;
    const off = w.x1 * nx + w.y1 * ny;
    const d = off - selfOffset;
    if (Math.abs(d) <= tolMm && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  }
  if (best === null) return null;
  return {
    seg: {
      x1: seg.x1 + nx * best, y1: seg.y1 + ny * best,
      x2: seg.x2 + nx * best, y2: seg.y2 + ny * best,
    },
    movedMm: best,
  };
}

/* ---------- 人工标记区（2026-09-08）---------- */

/**
 * 标记区只有一种画法：**贴地的白色线框**（2026-09-13，用户：「在圈标记区这里，
 * 换成白线，2D 的，而不是 3D 的，删除这三种类型」）。
 *
 * 原来分电梯厅/楼栋/区域三种语义，各带一套颜色和体块高度，画成会呼吸的
 * 半透明高亮体块。问题是：①"标一块地方"这一件事被拆成三个选项，圈之前
 * 先得选类型；②体块立在楼层里会挡住底下的墙、车位和点位，圈得越多挡得越狠。
 * 白线框只占地面，圈多少块都不挡视线。
 *
 * 旧记录里的 `kind` / `height_m` **不删也不迁移** —— 修正文件是人工劳动的
 * 唯一载体，读的时候不认它就够了（产物一个字节不动，同一条规矩）。
 */
export const MARK_STYLE = { label: "标记区", line: 0xffffff };

/**
 * 把标记区换算成渲染要的形状。**没有产物侧的原文**（标记区完全是人加的），
 * 所以不像 applyWallEdits 那样"套到数组上"，而是直接产出一份新数组。
 *
 * @param edits    normalizeEdits 后的修正
 * @param opts.toScene mm → [x,z] 换算器（sceneMapperFrom 产出）
 * @returns [{id, text, rect:[minX,minZ,maxX,maxZ], center:[x,z], ...}]
 *   rect 已经按**场景坐标**取过 min/max —— mm 的 y 轴到场景 z 是翻转的，
 *   不重新取 min/max 的话宽高会算成负数，盒子直接消失。
 */
export function applyMarkEdits(edits, opts = {}) {
  const e = normalizeEdits(edits);
  const toScene = opts.toScene;
  if (!toScene) return [];
  const out = [];
  for (const m of e.marks.added) {
    const mm = [m.x1_mm, m.y1_mm, m.x2_mm, m.y2_mm];
    if (!mm.every(Number.isFinite)) continue;
    const a = toScene(m.x1_mm, m.y1_mm);
    const b = toScene(m.x2_mm, m.y2_mm);
    const rect = [
      Math.min(a[0], b[0]), Math.min(a[1], b[1]),
      Math.max(a[0], b[0]), Math.max(a[1], b[1]),
    ];
    if (rect[2] - rect[0] < 0.05 || rect[3] - rect[1] < 0.05) continue;
    out.push({
      id: m.id,
      text: String(m.text || "").trim() || MARK_STYLE.label,
      rect,
      center: [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2],
      manual_added: true,
      at: m.at || "",
    });
  }
  return out;
}
