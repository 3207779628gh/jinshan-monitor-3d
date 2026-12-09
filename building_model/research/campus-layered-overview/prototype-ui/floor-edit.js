/**
 * 楼层内的标注编辑：房间名增删改移 + 选墙删除。
 *
 * ## 为什么放在园区 3D 里，而不是只在核查页里改
 *
 * 核查页那个编辑器是**平面正射**的，适合对着源图补墙线；
 * 但"这间房叫什么"这种事，人是在 3D 里走着看着才想起来的
 * （用户 2026-08-31：「在这个系统里比如具体的某一层楼，地下车库我们还可以
 * 自己标注房间名，删除等功能」）。两个入口写的是**同一份修正文件**，
 * scope 也是同一个，所以在哪边改都一样。
 *
 * ## 存哪
 *
 * `research/_edits/<scope>.json`，非破坏性覆盖，产物一个字节不动。
 * 规则见 `research/_edits/README.md`；读写实现在 `_shared/manual-edits.js`，
 * 核查页和本页共用那一份。
 *
 * ## 一个必须知道的限制
 *
 * 墙在 3D 里是**整层合并成一个 BufferGeometry** 的（见 detailWallsMerged 的注释：
 * 地下 B2 内隔墙 1754 面，不合并就是 3700+ draw call）。合并之后单堵墙没有自己的
 * Object3D，射线打不到"某一堵"。所以选墙用的是一个**只在编辑模式建、退出即销毁**
 * 的 LineSegments 代理：每堵墙两个顶点，raycast 回来的 index 除以 2 就是墙的下标。
 * 一个对象、一次 draw call，不影响平时的性能。
 */

import {
  normalizeEdits,
  loadEdits, saveEdits, scopeChain,
  // 读不到修正时 loadEdits 返回的是**打了记号的空壳**，编辑器必须认出来并拒绝进场
  // —— 吃了它再保存就是整份覆盖（见 manual-edits.js 里 LOAD_FAILED 那段）。
  isLoadFailed,
  listEditHistory, restoreEditsVersion, revertEditsToBaseline, deleteEditsVersion,
  mmMapperFrom, sceneMapperFrom, labelKey, cameraKey, cameraMm,
  // 吸附引擎：**和核查页那支笔用的是同一份实现**，不在这里抄第二套
  // （抄了就会出现"核查页画的直、3D 里画的歪"这种查不完的分叉）。
  dominantAxisDeg, snapSegmentToAxis, nearestWallDirection,
  snapToNearestPoint, snapCollinear,
  MARK_STYLE,
} from "../../_shared/manual-edits.js";
// 地下换成 full3d 之后，"墙"是那份产物 solids 里的多边形面，不再是 wall_axes 的线段。
// 拾取代理和渲染侧必须用**同一个** id 算法，所以直接借这两个导出，不在这里抄。
import { full3dWallFaces } from "../../_shared/full3d-scene.js";

let ctx = null;          // 由 app.js 注入的上下文，见 initFloorEdit
let state = null;        // 当前编辑会话
// 换层时是不是要在新的一层把编辑模式续上。见 confirmLeaveFloorEdit。
let resumeOnNextFloor = false;

const dom = {};

function q(id) { return document.getElementById(id); }

export function initFloorEdit(context) {
  ctx = context;
  dom.root = q("floor-edit");
  dom.toggle = q("fe-toggle");
  dom.panel = q("fe-panel");
  dom.status = q("fe-status");
  dom.scope = q("fe-scope");
  dom.save = q("fe-save");
  dom.undo = q("fe-undo");
  dom.revert = q("fe-revert");
  dom.history = q("fe-history");
  dom.cam = q("fe-cam");
  dom.camName = q("fe-cam-name");
  dom.camState = q("fe-cam-state");
  dom.camMove = q("fe-cam-move");
  dom.camNote = q("fe-cam-note");
  dom.camDeg = q("fe-cam-deg");
  dom.camReset = q("fe-cam-reset");
  dom.camClear = q("fe-cam-clear");
  dom.camDelete = q("fe-cam-delete");
  dom.modeCamera = q("fe-mode-camera");
  dom.modeLabel = q("fe-mode-label");
  dom.modeHistory = q("fe-mode-history");
  dom.mine = q("fe-mine");
  dom.mineList = q("fe-mine-list");
  dom.mineCount = q("fe-mine-count");
  dom.add = q("fe-add");
  dom.addQ = q("fe-add-q");
  dom.addAll = q("fe-add-all");
  dom.addList = q("fe-add-list");
  dom.addCount = q("fe-add-count");
  dom.addNote = q("fe-add-note");
  dom.manual = q("fe-manual");
  dom.manualGb = q("fe-manual-gb");
  dom.manualName = q("fe-manual-name");
  dom.manualState = q("fe-manual-state");
  dom.manualCheck = q("fe-manual-check");
  dom.note = q("fe-note-input");
  dom.markDraw = q("fe-mark-draw");
  dom.markHint = q("fe-mark-hint");
  dom.mark = q("fe-mark");
  dom.markName = q("fe-mark-name");
  dom.markState = q("fe-mark-state");
  dom.markRename = q("fe-mark-rename");
  dom.markDelete = q("fe-mark-delete");
  dom.markClear = q("fe-mark-clear");
  dom.lab = q("fe-lab");
  dom.labName = q("fe-lab-name");
  dom.labState = q("fe-lab-state");
  dom.labColors = q("fe-lab-colors");
  dom.labRename = q("fe-lab-rename");
  dom.labDelete = q("fe-lab-delete");
  dom.labClear = q("fe-lab-clear");
  dom.historyList = q("fe-history-list");
  dom.historyCount = q("fe-history-count");
  if (!dom.root) return;
  dom.toggle.addEventListener("click", () => (state ? stopEdit() : startEdit()));
  // 三个并列入口（2026-09-15 两个，2026-09-20 加上历史版本）。同一个编辑会话，
  // 只是面板上露出哪几块不同。再点一次同一个入口 = 退出；点另一个 = 原地换模式，
  // **不重新加载 edits**（重载会把没保存的改动丢掉）。
  // 历史那一份只在切进去的时候拉一次，不是每次开面板都拉 —— 大多数时候
  // 人只是改个名字，不该白多一次请求。
  dom.modeCamera?.addEventListener("click", () => toggleMode("camera"));
  dom.modeLabel?.addEventListener("click", () => toggleMode("label"));
  dom.modeHistory?.addEventListener("click", () => toggleMode("history"));
  dom.save.addEventListener("click", save);
  dom.undo.addEventListener("click", undo);
  dom.revert.addEventListener("click", revertAll);
  window.addEventListener("keydown", onKey, true);

  // 点位校准
  dom.camMove?.addEventListener("click", toggleCameraMove);
  dom.camReset?.addEventListener("click", resetSelectedCamera);
  dom.camDelete?.addEventListener("click", deleteSelectedCamera);

  // 添加相机点位（2026-09-15）
  // 展开时才去拉名录：绝大多数编辑会话只是改个房间名，不该每次都多一次请求。
  dom.add?.addEventListener("toggle", () => {
    if (dom.add.open) refreshAddList();
  });
  dom.addAll?.addEventListener("change", () => refreshAddList());
  // 输入防抖：全库 1990 台，边打字边全量请求既浪费也会让列表跳个不停。
  let addTimer = null;
  dom.addQ?.addEventListener("input", () => {
    clearTimeout(addTimer);
    addTimer = setTimeout(() => refreshAddList(), 220);
  });
  // 搜索框里按 Esc 清空关键词，而不是退出整个编辑模式（onKey 那条会被
  // INPUT 判断挡掉，这里补上更合理的行为）。
  dom.manualCheck?.addEventListener("click", () => probeManualCode());
  dom.manualGb?.addEventListener("keydown", (event) => {
    event.stopPropagation();                 // 别让 Esc/Delete 冒到编辑器快捷键上
    if (event.key === "Enter") probeManualCode();
  });
  dom.manualName?.addEventListener("keydown", (event) => event.stopPropagation());
  // 边打字边给格式反馈：20 位数字这条不用等到点按钮才说
  dom.manualGb?.addEventListener("input", () => {
    const raw = (dom.manualGb.value || "").trim();
    if (!dom.manualState) return;
    if (!raw) { dom.manualState.textContent = ""; dom.manualState.className = "fe-manual-state"; return; }
    const ok = /^\d{20}$/.test(raw);
    dom.manualState.textContent = ok
      ? "格式对了，点「核验并选中」去平台核一次"
      : `国标码是 20 位数字，现在是 ${raw.length} 位`;
    dom.manualState.className = "fe-manual-state" + (ok ? " ok" : " warn");
  });
  dom.addQ?.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    if (dom.addQ.value) { dom.addQ.value = ""; refreshAddList(); }
    else dom.addQ.blur();
  });
  dom.markDraw?.addEventListener("change", () => {
    if (dom.markDraw.checked) startMarkDraw();
    else stopMarkDraw();
  });
  dom.markRename?.addEventListener("click", renameSelectedMark);
  dom.markDelete?.addEventListener("click", deleteSelectedMark);
  dom.markClear?.addEventListener("click", () => selectMark(null));
  dom.labRename?.addEventListener("click", renameSelectedLabel);
  dom.labDelete?.addEventListener("click", deleteSelectedLabel);
  dom.labClear?.addEventListener("click", () => selectLabel(null));
  dom.camClear?.addEventListener("click", () => selectCamera(null));
  dom.camDeg?.addEventListener("change", () => {
    const deg = Number(dom.camDeg.value);
    if (Number.isFinite(deg)) setCameraRotation(deg);
  });
  dom.root?.querySelectorAll("[data-cam-turn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const step = Number(btn.dataset.camTurn) || 0;
      setCameraRotation(currentCameraRotation() + step);
    });
  });
}

/**
 * 点侧边栏那两个入口之一。
 *   没在编辑 → 用这个模式开编辑
 *   在编辑、点的是当前模式 → 退出
 *   在编辑、点的是另一个   → 原地换模式（保留未保存的改动）
 */
function toggleMode(mode) {
  if (!state) { startEdit(mode); return; }
  if (state.panelMode === mode) { stopEdit(); return; }
  setPanelMode(mode);
}

/** 切换面板模式。CSS 按 `#fe-panel[data-mode]` 决定露哪几块。 */
function setPanelMode(mode) {
  if (!state) return;
  state.panelMode = mode;
  if (dom.panel) dom.panel.dataset.mode = mode;
  // 换模式时把另一边的选中态清掉，否则点空白楼板的意图会打架
  // （相机模式下点空白 = 放相机，房间名模式下点空白 = 加房间名）。
  // 换模式时把别的模式的选中态清掉，否则点空白楼板的意图会打架
  // （相机模式下点空白 = 放相机，房间名模式下点空白 = 加房间名）。
  if (mode === "camera") selectLabel(null);
  else { cancelPendingCamera(true); selectCamera(null); }
  // 历史模式不是"改东西"的模式：两边的选中态都清掉，免得人在看历史时
  // 手一滑点到楼板，又加出一条房间名来。真正拦住这件事的是
  // addLabelAtScenePoint / annotateCamera 里那道 panelMode 判断。
  if (mode === "history") { selectLabel(null); selectMark(null); }
  paintModeButtons();
  if (mode === "camera") { syncAddPanelVisibility(); renderMine(); refreshAddList(); }
  if (mode === "history") refreshHistory();
  refreshStatus();
}

/** 两个入口按钮的选中态与文案。 */
function paintModeButtons() {
  const on = state?.panelMode || null;
  const paint = (btn, mode, idle, active) => {
    if (!btn) return;
    btn.classList.toggle("fe-active", on === mode);
    btn.textContent = on === mode ? active : idle;
  };
  paint(dom.modeCamera, "camera", "📍 相机点位", "✓ 退出相机点位");
  paint(dom.modeLabel, "label", "✎ 房间名标注", "✓ 退出房间名");
  paint(dom.modeHistory, "history", "🕘 历史版本", "✓ 退出历史版本");
}

/** app.js 在进出楼层时调用：决定这块 UI 显不显示。 */
export function setFloorEditAvailable(available, kind = "floor") {
  if (!dom.root) return;
  dom.root.hidden = !available;
  // ★ 走到这里时场景**已经换过去了**，再弹"有未保存的改动，确定退出？"已经晚了：
  //   用户答"不退"会留下一个挂在旧层上的会话（scope、进层快照全是旧的），
  //   接着在新层上的每一笔都写进旧层的文件。所以这里一律强制收掉，
  //   "要不要走"的问题在 confirmLeaveFloorEdit 里问 —— 那时还来得及中止跳转。
  if (!available && state) stopEdit(true);
  // 总览态这个按钮能做的只有点位校准，名字要说实话，不然点进去找不到"标注"。
  if (available && !state) {
    dom.toggle.textContent = kind === "outdoor" ? "✎ 校准室外点位" : "✎ 标注编辑";
    // 换层前正开着标注编辑：在新的一层自动续上，省得每换一层重点一次按钮。
    // 室外校准是另一件事，不接这个续。
    if (resumeOnNextFloor && kind === "floor") {
      resumeOnNextFloor = false;
      startEdit();
    } else if (kind !== "floor") {
      resumeOnNextFloor = false;
    }
  }
}

/**
 * 离开当前这一层之前，app.js 必须先调一次。
 *
 * ★ 编辑会话是**绑死在某一层**上的：scope、进层快照、待存修正全在 `state` 里，
 *   而换层只换场景，不会自己结束会话。不收这一刀的后果 2026-09-14 实测过：
 *   在 9号楼 2F 开着标注编辑点进 3F，面板照旧写着"存到 _edits/T3_2F.json"，
 *   在 3F 上加的房间名落进 **2F** 的文件；再点「撤销全部」，把 2F 退回到
 *   "你在 2F 打开编辑器那一刻"的样子 —— 用户看到的就是
 *   「撤销一下莫名其妙回退到很老的版本」。
 *
 * @param nextFloorId 要去的那一层（同一层就什么都不做）
 * @returns false = 用户选择留在当前层，调用方**必须中止这次跳转**
 */
export function confirmLeaveFloorEdit(nextFloorId = null) {
  if (!state) return true;
  if (!state.outdoor && nextFloorId && state.floor?.id === nextFloorId) return true;
  if (state.dirty) {
    const where = state.outdoor ? "室外点位" : (state.floor?.label ?? "当前层");
    if (!confirm(`「${where}」还有未保存的标注改动，离开这一层会丢掉它们。\n\n`
      + `想留着就先点「保存修正」。确定离开？`)) return false;
  }
  // 只有"从一层直接换到另一层"才自动续上编辑模式（那是连着干活）。
  // 退回楼栋/园区/地下总览时 nextFloorId 不传，编辑模式就到此为止 ——
  // 人都走出楼层了，下次再进某一层还自动弹出编辑器是很吓人的。
  resumeOnNextFloor = !state.outdoor && !!nextFloorId;
  stopEdit(true);
  return true;
}

export function isEditing() { return !!state; }

/**
 * 是不是正等着"在楼板上点一下"放置相机。
 *
 * ★ app.js 的 pointerClick 要用它**让路**：那边点相机点位会先被
 *   `annotateCameraInEdit`（选中做校准）吃掉，而楼层里点位很密
 *   （5号楼 1F 有 143 台），等放置时随手点一下多半正好打在某个已有点位上，
 *   于是"放置"永远轮不到 —— 表现是提示一直挂着"在楼板上点一下"，点了却没反应。
 */
export function isPlacingCamera() { return !!state?.pendingCamera; }

/* ============================ 会话 ============================ */

async function startEdit(mode = "label") {
  const target = ctx.currentTarget();
  if (!target) { ctx.showToast("先进到某一层再编辑"); return; }
  // 园区总览态给回来的是**室外上下文**：那里只有点位，没有墙也没有房间名，
  // 所以走一条精简分支（用户 2026-09-06 要"自助校准摄像头点位"，
  // 室外那 94 台以前是唯一够不着的一批）。
  if (target.outdoor) { startOutdoorEdit(target, mode); return; }
  const { floor, data, group } = target;
  const chain = scopeChain(data, floor.scene_source);
  const edits = normalizeEdits(await loadEdits(chain.labelScope), chain.labelScope);
  // 墙的删除要落到几何 scope 上（8号楼 3F~13F 共用一张图幅，见 scopeChain 注释）
  const wallEdits = chain.wallScope === chain.labelScope
    ? edits
    : normalizeEdits(await loadEdits(chain.wallScope), chain.wallScope);

  // ★ 读不到修正**绝不能进编辑**（2026-09-15，8号楼屋顶 31 条手画墙就是这么没的）。
  //   loadEdits 读失败会返回打了记号的空壳 —— 渲染吃它是对的（少画几条也要能开），
  //   但编辑器吃了它就会以为"这层本来没有修正"，人随手改一下再保存，
  //   盘上的东西就被整份覆盖了。典型触发窗口：服务重启的那几秒。
  if (isLoadFailed(edits) || isLoadFailed(wallEdits)) {
    ctx.showToast("读不到这一层的人工修正（服务可能正在重启），已阻止进入编辑 —— "
      + "现在保存会覆盖掉已有的修正。等几秒刷新页面再试。");
    return;
  }

  state = {
    floor, data, group, chain,
    edits, wallEdits,
    toMm: mmMapperFrom(data.coordinate_system),
    toScene: sceneMapperFrom(data.coordinate_system),
    axisDeg: 0, drawAxes: [], drawEndpoints: [],
    // 进编辑时已经在文件里的手工墙 —— 它们已并进 wall_mass，预览时要跳过
    savedWallIds: new Set((wallEdits.walls.added || []).map((w) => w.id)),
    // 进这一层时的样子（只用来告诉人"这次会话一共动了什么"，不是撤销的落点）。
    entrySnapshot: null,
    // ★ 撤销全部退回的是**上一次保存后的样子**，不是进层时的样子。
    //   见 revertAll 顶上的长注释：退到进层时会连本次已经存过盘的成果一起毁掉。
    savedSnapshot: null,
    history: [],
    selectedLabel: null,
    selectedCameraKey: null,
    selectedCamera: null,     // { key, cam } —— 选中的点位，见"点位校准"
    movingCamera: false,      // 是否正在挪位（画布交互被 app.js 接管）
    // 从名录里选中、正等着"在楼板上点一下"落位的那台相机（见"添加相机点位"）。
    // 它存在时，点空白楼板的意图是**放相机**而不是加房间名。
    pendingCamera: null,
    // 侧边栏是哪个入口进来的：camera=加/删点位，label=房间名标注。
    // 只影响**面板上露哪几块**，数据、保存、撤销、历史都是同一套。
    panelMode: mode,
    drawingMark: false,       // 是否在圈标记区
    selectedMark: null,       // { id, text, kind } —— 选中的标记区
    selectedLabel: null,      // { key, text, manual, x_mm, y_mm } —— 选中的房间名
    dirty: false,
  };
  if (!state.toMm) {
    ctx.showToast("这一层产物没有坐标系原点，标注改不了");
    state = null;
    return;
  }
  state.entrySnapshot = snapshot();
  state.savedSnapshot = state.entrySnapshot;   // 刚进来 = 和盘上那一版一致
  ctx.app.dataset.floorEdit = "on";
  ctx.expandDetailPanel?.();   // 面板折叠着的话，编辑区在里面，展不开就等于没反应
  dom.panel.hidden = false;
  dom.toggle.textContent = "✓ 退出标注编辑";
  dom.scope.textContent = `存到 _edits/${chain.labelScope}.json`
    + (chain.wallScope !== chain.labelScope ? `（墙存 ${chain.wallScope}.json）` : "");
  if (dom.markDraw) dom.markDraw.checked = false;
  if (dom.mark) dom.mark.hidden = true;
  if (dom.markHint) dom.markHint.textContent = "";
  bindLabelClicks();
  // 进编辑就把右侧监控看板收起来（2026-09-15 用户："两者不会同时进行"）。
  // ⚠ 收起会让画布变宽并触发 ResizeObserver，**不要在这之后立刻重新取景** ——
  //   那一刻 .canvas-stage 还在 300ms 过渡里，量出来的是中间态。
  ctx.collapseBoard?.();
  setPanelMode(mode);
  if (dom.historyCount) dom.historyCount.textContent = "";
  ctx.showToast(
    mode === "history" ? "历史版本：可回到任意一版；还原前系统会先归档当前版本"
    : mode === "camera" ? "相机点位已开启：搜一台相机 → 在楼板上点一下放置；点已有点位可校准或删除"
    : "房间名标注已开启：点房间名改名，点空白楼板加一条");
}

/** 室外点位校准：只开"选点位 → 挪位/改朝向"这一条。 */
async function startOutdoorEdit(target, mode = "camera") {
  const scope = target.scope;
  const raw = await loadEdits(scope);
  if (isLoadFailed(raw)) {
    ctx.showToast("读不到室外点位的人工修正（服务可能正在重启），已阻止进入编辑。"
      + "等几秒刷新页面再试。");
    return;
  }
  const edits = normalizeEdits(raw, scope);
  state = {
    outdoor: true,
    floor: null, data: null, group: null,
    chain: { labelScope: scope, wallScope: scope },
    edits, wallEdits: edits,
    toMm: mmMapperFrom(target.coordinate_system),
    entrySnapshot: null,
    savedSnapshot: null,
    history: [],
    selectedLabel: null, selectedCameraKey: null,
    selectedCamera: null, movingCamera: false,
    drawingMark: false, selectedMark: null,
    dirty: false,
  };
  if (!state.toMm) {
    ctx.showToast("园区总图没有坐标系原点，室外点位改不了");
    state = null;
    return;
  }
  state.entrySnapshot = snapshot();
  state.savedSnapshot = state.entrySnapshot;
  ctx.app.dataset.floorEdit = "on";
  ctx.app.dataset.floorEditScope = "outdoor";   // CSS 据此收起墙/房间名那两块
  ctx.expandDetailPanel?.();
  dom.panel.hidden = false;
  dom.toggle.textContent = "✓ 退出点位校准";
  dom.scope.textContent = `存到 _edits/${scope}.json（室外点位）`;
  ctx.collapseBoard?.();
  // 室外没有房间名，"改东西"只有点位这一件事 —— 但**历史版本是第三种模式**
  // （2026-09-20），它不改东西，室外照样要能看。原来这里写死 setPanelMode("camera")，
  // 表现是：在园区总览点「🕘 历史版本」，开出来的却是相机点位面板。
  const initial = mode === "history" ? "history" : "camera";
  setPanelMode(initial);
  if (dom.historyCount) dom.historyCount.textContent = "";
  ctx.showToast(initial === "history"
    ? "历史版本：可回到任意一版；还原前系统会先归档当前版本"
    : "室外点位已开启：可以加点位，也可以点已有点位挪位置 / 改朝向");
}

/**
 * 退出编辑会话。
 * @param force 跳过"有未保存改动"的确认。**只有上下文已经换掉时才传 true**
 *              （换层/退出楼层）：那时问已经晚了，答"不退"只会留下一个挂在
 *              旧层上的会话。人自己点「退出标注编辑」走的是 force=false。
 */
function stopEdit(force = false) {
  if (!force && state?.dirty && !confirm("有未保存的标注改动，确定退出？")) return;
  if (force && state?.dirty) ctx.showToast("已退出标注编辑，未保存的改动没有留下");
  stopCameraMove();          // 必须先还回画布：不然退出编辑后视角还是转不动
  stopMarkDraw();
  cancelPendingCamera(true); // 待放置的相机不能跨会话留着，否则下次进层点一下就落位
  if (dom.mark) dom.mark.hidden = true;
  if (dom.cam) dom.cam.hidden = true;
  unbindLabelClicks();
  ctx.app.dataset.floorEdit = "off";
  delete ctx.app.dataset.floorEditScope;
  dom.panel.hidden = true;
  dom.toggle.textContent = "✎ 标注编辑";
  state = null;
  paintModeButtons();
}

function refreshStatus() {
  if (!state) return;
  if (state.outdoor) {
    const cm = Object.keys(state.edits.cameras.moved).length;
    const ca = state.edits.cameras.added.length;
    dom.status.innerHTML =
      `室外点位：位置/朝向校准 <b>${cm}</b> 台`
      + (ca ? `　新增点位 <b>${ca}</b> 台` : "")
      + (state.dirty ? `<br><span class="fe-dirty">有未保存的改动</span>` : "");
    return;
  }
  const e = state.edits;
  const w = state.wallEdits;
  const n = e.labels.added.length + e.labels.removed.length
    + Object.keys(e.labels.edited).length;
  const wn = w.walls.removed.length + Object.keys(w.walls.moved).length
    + w.walls.added.length;
  const cm = Object.keys(e.cameras.moved).length;
  const ca = e.cameras.added.length;
  // 被产物覆盖的那几条要单独说出来，否则"存着但不显示"是无声的（见 shadowedAddedKeys）
  const shadowed = shadowedAddedKeys().length;
  renderMine();
  dom.status.innerHTML =
    `房间名改动 <b>${n}</b> 处（新增 ${e.labels.added.length} · 删除 `
    + `${e.labels.removed.length} · 改名/挪位 ${Object.keys(e.labels.edited).length}）<br>`
    + `新增相机点位 <b>${ca}</b> 台`
    + (shadowed
      ? `<span class="fe-shadowed">（其中 ${shadowed} 台图纸产物里已经有了，不再重复显示）</span>`
      : "")
    + `　位置/朝向校准 <b>${cm}</b> 台<br>`
    // 墙这一行现在是**只读的**：本面板 2026-09-15 起不再改墙线。留着是因为
    // "这一层被人工改过多少墙"仍然是判断渲染是否可信的重要信息；但必须写清楚
    // 去哪改，否则人会在这个面板上找一圈找不到入口。
    + `墙改动 <b>${wn}</b> 处（删除 ${w.walls.removed.length} · 新增 `
    + `${w.walls.added.length} · 挪动 ${Object.keys(w.walls.moved).length}）`
    + `<span class="fe-readonly">· 只读，改墙请去核查页</span><br>`
    + `标记区 <b>${e.marks.added.length}</b> 块`
    + (state.dirty ? `<br><span class="fe-dirty">有未保存的改动</span>` : "");
}

function snapshot() {
  return JSON.stringify({ e: state.edits, w: state.wallEdits });
}

function pushHistory() {
  state.history.push(snapshot());
  if (state.history.length > 60) state.history.shift();
  refreshUndoButtons();
}

function applySnapshot(raw) {
  const s = JSON.parse(raw);
  state.edits = normalizeEdits(s.e, state.chain.labelScope);
  // ★ 两个 scope 相同时（除 8号楼 3F~13F 外的所有层）这里必须还是**同一个对象**。
  //   app.js 的 mergePendingEdits 靠 `labelEdits !== wallEdits` 判断要不要再套
  //   第二遍，拆成两个内容相同的对象，`walls.added` / `labels.added` /
  //   `marks.added` 就会被各套一遍 —— 实测表现：点一下「撤销一步」，
  //   手工画的墙和加的房间名当场翻倍（9号楼 2F 21 个牌子变 29 个）。
  state.wallEdits = state.chain.wallScope === state.chain.labelScope
    ? state.edits
    : normalizeEdits(s.w, state.chain.wallScope);
}

/**
 * 记下"哪些手工墙已经存过盘"。存过的那些服务端已经并进 `wall_mass`，
 * 预览层必须跳过，否则同一堵墙两份叠着（见 manualWallsForPreview）。
 * ★ 口径固定为 `savedSnapshot`（盘上那一版），不是当前编辑中的状态 ——
 *   按当前状态算的话，刚画还没存的墙会被当成"已存"，直接从预览里消失。
 */
function syncSavedWallIds() {
  let saved = [];
  try {
    saved = JSON.parse(state.savedSnapshot || "{}")?.w?.walls?.added || [];
  } catch { /* 快照坏了就当没存过，宁可多画一层预览也别让墙凭空消失 */ }
  state.savedWallIds = new Set(saved.map((w) => w.id));
}

function undo() {
  if (!state?.history.length) return;
  applySnapshot(state.history.pop());
  state.dirty = snapshot() !== state.savedSnapshot;
  refreshUndoButtons();
  rebuild();
}

function refreshUndoButtons() {
  if (dom.undo) dom.undo.disabled = !state?.history.length;
}

/* ============================ 房间名 ============================ */

function labelItems() {
  return ctx.currentTarget()?.group?.userData?.roomLabels ?? [];
}

function bindLabelClicks() {
  labelItems().forEach((item) => {
    // 只有真正的房间名牌能改。交通核是图纸原文；标记区牌
    // 各有自己的入口，绑上去的话点一下会弹"改房间名"，写出一条对不上任何
    // 东西的 labels.edited 记录。
    if (item.kind && item.kind !== "room") return;
    item.el.__feClick = (event) => {
      event.stopPropagation();
      selectLabel(item);
    };
    item.el.addEventListener("click", item.el.__feClick);
    bindLabelDrag(item);
  });
  paintLabelSelection();
}

/* ── 房间名拖着挪位置（2026-09-07）──────────────────────────────
   数据结构本来就支持（`labels.edited[key].x_mm/y_mm`，applyLabelEdits 也认），
   只是一直**没有入口** —— 名字打错了能改，位置贴错了只能删了重加。

   房间名是**屏幕空间的 DOM 标签**，所以这里不走 3D 拾取：直接在元素上收
   pointer 事件，拖动时先改 CSS 位置做即时反馈，松手才换算成场景坐标提交。
   拖过 4px 才算拖动，否则松手仍然当"点击 = 改名"，不然想改名的人一手抖
   就把牌子挪走了。 */
const LABEL_DRAG_TOL_PX = 4;

function bindLabelDrag(item) {
  const el = item.el;
  el.__feDrag = (event) => {
    if (event.button !== 0 || !state) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    const onMove = (ev) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < LABEL_DRAG_TOL_PX) return;
      if (!moved) {
        moved = true;
        el.classList.add("rlab-dragging");
        // 拖动期间不让 updateRoomLabels 的碰撞剔除把它藏起来
        el.dataset.feDragging = "1";
      }
      ev.preventDefault();
      el.style.transform = `translate(-50%,-50%) translate(${ev.clientX - startX}px, ${ev.clientY - startY}px)`;
    };
    const onUp = (ev) => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      el.classList.remove("rlab-dragging");
      delete el.dataset.feDragging;
      el.style.transform = "";
      if (!moved) return;                       // 没拖动 = 让 click 走改名
      ev.stopPropagation();
      const at = ctx.floorPointAt(ev);
      if (!at) { ctx.showToast("这个位置落不到楼板上，没挪"); return; }
      moveLabelTo(item, at[0], at[1]);
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
  };
  el.addEventListener("pointerdown", el.__feDrag);
}

/** 把一条房间名挪到新的场景坐标。手工新增的改自己那条，产物里的走 edited。 */
function moveLabelTo(item, sceneX, sceneZ) {
  const [xMm, yMm] = state.toMm(sceneX, sceneZ);
  const key = labelKey(item.source, 0);
  const isManual = !!item.source?.manual_added;
  pushHistory();
  if (isManual) {
    const hit = state.edits.labels.added.find((a) => a.id === key);
    if (hit) { hit.x_mm = Math.round(xMm); hit.y_mm = Math.round(yMm); }
  } else {
    const prev = state.edits.labels.edited[key] || {};
    state.edits.labels.edited[key] = {
      ...prev,
      text: prev.text ?? (item.source?.text ?? item.el.textContent),
      x_mm: Math.round(xMm),
      y_mm: Math.round(yMm),
    };
  }
  state.dirty = true;
  ctx.showToast(`「${item.source?.text ?? item.el.textContent}」已挪位`);
  refreshStatus();
  rebuild();
}

function unbindLabelClicks() {
  labelItems().forEach((item) => {
    if (item.el.__feClick) {
      item.el.removeEventListener("click", item.el.__feClick);
      item.el.__feClick = null;
    }
    if (item.el.__feDrag) {
      item.el.removeEventListener("pointerdown", item.el.__feDrag);
      item.el.__feDrag = null;
    }
    item.el.classList.remove("rlab-selected", "rlab-dragging");
  });
}

/* ── 选中一条房间名（2026-09-13）────────────────────────────────
   以前点房间名＝直接弹改名框。用户要"编辑房间名称标签颜色"，就得先有
   **选中态**才有地方挂颜色，所以改成和「选中标记」一个样：
   点＝选中 → 面板里改名 / 改颜色 / 删除。

   ★ 只存 key 和文本，不存 item/DOM 引用：`rebuild()` 之后整层房间名是一批
     新 DOM，拿旧引用去改会改到已经不在页面上的元素（标记区那边踩过同样的坑）。 */
const LABEL_COLORS = [
  { key: "", name: "默认", css: "" },
  { key: "#ff8f6b", name: "橙" },
  { key: "#ffd166", name: "黄" },
  { key: "#7ae582", name: "绿" },
  { key: "#5ec5ff", name: "蓝" },
  { key: "#c79bff", name: "紫" },
  { key: "#ff7a9c", name: "粉" },
  { key: "#ffffff", name: "白" },
];

function selectLabel(item) {
  if (!state) return false;
  if (!item) { state.selectedLabel = null; renderLabelPanel(); paintLabelSelection(); return true; }
  const key = labelKey(item.source, 0);
  state.selectedLabel = {
    key,
    text: item.source?.text ?? item.el.textContent,
    manual: !!item.source?.manual_added,
    // 产物里这条的原始 mm 坐标，改名时要原样写回去（edited 是整条覆盖）
    x_mm: item.source?.x_mm ?? mmOfLabel(item),
    y_mm: item.source?.y_mm ?? mmOfLabel(item, true),
  };
  renderLabelPanel();
  paintLabelSelection();
  return true;
}

/** 选中的那块牌子加个描边，好知道自己点中了谁。 */
function paintLabelSelection() {
  const key = state?.selectedLabel?.key;
  labelItems().forEach((item) => {
    if (item.kind && item.kind !== "room") return;
    item.el.classList.toggle("rlab-selected", !!key && labelKey(item.source, 0) === key);
  });
}

/** 这条房间名当前的修正记录（手工新增的在 added 里，产物里的在 edited 里）。 */
function selectedLabelPatch() {
  const sel = state?.selectedLabel;
  if (!sel) return null;
  if (sel.manual) return state.edits.labels.added.find((a) => a.id === sel.key) || null;
  return state.edits.labels.edited[sel.key] || null;
}

/** 往选中这条上打一个补丁。产物里的那条是**整条覆盖**，所以要带齐 text/x/y。 */
function patchSelectedLabel(patch) {
  const sel = state.selectedLabel;
  if (!sel) return;
  pushHistory();
  if (sel.manual) {
    const hit = state.edits.labels.added.find((a) => a.id === sel.key);
    if (hit) Object.assign(hit, patch);
  } else {
    const prev = state.edits.labels.edited[sel.key] || {};
    state.edits.labels.edited[sel.key] = {
      ...prev,
      text: patch.text ?? prev.text ?? sel.text,
      x_mm: prev.x_mm ?? sel.x_mm,
      y_mm: prev.y_mm ?? sel.y_mm,
      ...patch,
    };
    // color 传空串＝恢复默认色，这时把键删掉而不是留一个空值，
    // 免得 isEmptyEdits 看到一条"什么都没改"的记录还当成有改动。
    const rec = state.edits.labels.edited[sel.key];
    if (rec.color === "") delete rec.color;
  }
  if (patch.text != null) sel.text = patch.text;
  state.dirty = true;
  refreshStatus();
  renderLabelPanel();
  rebuild();
}

function renameSelectedLabel() {
  const sel = state?.selectedLabel;
  if (!sel) return;
  const next = window.prompt("改房间名（清空并确定＝删除这条）：", sel.text || "");
  if (next === null) return;
  if (!next.trim()) { deleteSelectedLabel(); return; }
  patchSelectedLabel({ text: next.trim() });
}

function deleteSelectedLabel() {
  const sel = state?.selectedLabel;
  if (!sel) return;
  pushHistory();
  if (sel.manual) {
    state.edits.labels.added = state.edits.labels.added.filter((a) => a.id !== sel.key);
  } else {
    if (!state.edits.labels.removed.includes(sel.key)) state.edits.labels.removed.push(sel.key);
    delete state.edits.labels.edited[sel.key];
  }
  ctx.showToast(`已删除「${sel.text}」`);
  state.selectedLabel = null;
  state.dirty = true;
  refreshStatus();
  renderLabelPanel();
  rebuild();
}

function renderLabelPanel() {
  if (!dom.lab) return;
  const sel = state?.selectedLabel;
  dom.lab.hidden = !sel;
  if (!sel) return;
  dom.labName.textContent = sel.text || "（空）";
  const cur = selectedLabelPatch()?.color || "";
  dom.labState.textContent = sel.manual
    ? "这是人工加的房间名" : "来自图纸产物，改动只写 _edits，不动产物";
  if (!dom.labColors) return;
  dom.labColors.replaceChildren(...LABEL_COLORS.map((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "fe-swatch" + (c.key === cur ? " is-on" : "") + (c.key ? "" : " is-default");
    b.title = c.name;
    b.textContent = c.key ? "" : "默认";
    if (c.key) b.style.background = c.key;
    b.addEventListener("click", () => patchSelectedLabel({ color: c.key }));
    return b;
  }));
}

/** 地下的房间名副本没有 x_mm/y_mm，只有米制 scene；这里换回 mm。 */
function mmOfLabel(item, wantY = false) {
  const s = item.source?.scene;
  if (!Array.isArray(s)) return 0;
  const [x, y] = state.toMm(s[0], s[1]);
  return wantY ? y : x;
}

/** 在楼板上点一下新建房间名。坐标由 app.js 射线求出的世界点转成本层局部坐标再转 mm。 */
export function addLabelAtScenePoint(sceneX, sceneZ) {
  if (!state) return false;
  // 历史版本模式：人是来看版本的，不是来改的。吃掉这一次点击但什么都不做 ——
  // 不拦的话，看历史时手一滑点到楼板就会弹出"新房间名"的输入框。
  if (state.panelMode === "history") return true;
  // ★ 放置相机的优先级最高：从名录里选中一台之后，点楼板的意图就是"放在这儿"，
  //   不是加房间名。室外也走这一条（室外能加点位但没有房间名）。
  if (state.pendingCamera && placePendingCamera(sceneX, sceneZ)) return true;
  // 室外没有"房间"，点空白只取消选中，别弹输入框。
  if (state.outdoor) {
    if (state.selectedCamera) { selectCamera(null); return true; }
    return false;
  }
  const text = prompt("新房间名：", "");
  if (!text || !text.trim()) return true;
  pushHistory();
  const [xMm, yMm] = state.toMm(sceneX, sceneZ);
  const id = `ml-${Date.now().toString(36)}-${Math.floor(performance.now() % 1e6).toString(36)}`;
  state.edits.labels.added.push({
    id, text: text.trim(), x_mm: xMm, y_mm: yMm, kind: "room",
  });
  state.dirty = true;
  // ★ 加完立刻**选中它**，理由是它可能根本看不见：房间名牌子有重叠剔除
  //   （updateRoomLabels 贪心占位，优先级 = 到最近一条房间名的距离），
  //   加在已有名字旁边的新牌子必然排最后、必然被判重叠藏掉。
  //   用户 2026-09-14：「加房间名第一次可能加不上去」—— 其实加上了、被藏了。
  //   选中的牌子在 updateRoomLabels 里豁免剔除，所以选中 = 一定看得见；
  //   再补一句 toast，人才知道这一下到底有没有生效。
  state.selectedLabel = { key: id, text: text.trim(), manual: true, x_mm: xMm, y_mm: yMm };
  ctx.showToast(`已加上「${text.trim()}」（白框是选中的那条，Esc 取消选中）`);
  rebuild();
  return true;
}

/* ============================ 墙线：本面板不再提供增删 ============================
   2026-09-15 用户：「标注编辑去掉对于墙线的修改」。

   原来这里有两套：「选墙删除」（墙在 3D 里是整层合并的，射线打不到单堵，所以要建
   一层只在编辑态存在的拾取代理）和「画墙」（端点吸附、垂直平行、拉正、共线归并）。
   整套撤掉，理由两条：

     · **语义**：这个面板管的是「标注」——房间名、标记区、点位校准。墙线是几何，
       正式入口是核查页 /research/wall-extraction-review/：2D 正射、对着源图描，
       看得见源线和轴线的偏差；在 3D 透视里点墙本来就对不准。
     · **风险**：误删一条墙是不可复现的损失。地下 B2 有 818 条手描墙、
       8号楼屋顶 31 条，都是一条条描出来的。

   ★ **数据一个字节没动**：`_edits/<scope>.json` 的 walls.added / removed / moved
     全部照常生效、照常渲染，`rebuild_edited_mass.py` 那条链路不变。撤掉的只是这个
     页面「产生」墙改动的入口。下面保留 manualWallsForPreview：它是**渲染**别处
     （核查页）画的、还没并进 wall_mass 的墙，不是编辑入口。
   ============================================================================== */

/* ============================ 存盘与重建 ============================ */

/* ============================================================
   点中一台相机
   ------------------------------------------------------------
   ★ 2026-09-13：**「写标注」整条去掉**（用户：「在标注编辑这里去掉写标注
     这个功能」）。它 2026-09-01 上线，到删掉为止**全库一条标注都没写过**，
     而它在面板上占一个按钮、在场景里占一层 📌 牌子、在状态栏占一行数字。
     点中相机现在只剩校准：挪位置 / 改朝向 / 复位。

   键仍然优先用**国标码**：它是这台相机的身份，产物重跑不会变；
   没有国标码（灰点、draft）才退回点位 id。
   ============================================================ */

/** app.js 在编辑模式下点到相机时调这个。返回 true 表示这一次点击已被吃掉。 */
export function annotateCamera(cameraData) {
  if (!state || !cameraData) return false;
  // 同上：历史模式下点相机不进选中态。返回 false 让 app.js 走它自己的
  // "点相机 = 拉实时流"那条路 —— 看历史的时候点一台相机想看画面是合理的。
  if (state.panelMode === "history") return false;
  if (!cameraKey(cameraData)) {
    ctx.showToast("这台相机既没有国标码也没有编号，改动没有可靠的落点");
    return true;
  }
  selectCamera(cameraData);
  return true;
}

/* ============================================================
   在 3D 里画墙（2026-09-07）
   ------------------------------------------------------------
   用户：「新增生成墙体的功能」。以前 3D 里只能删墙，画墙得去核查页。

   **吸附全部复用 `_shared/manual-edits.js`**（核查页那支笔用的是同一份）：
     ① 端点吸附   —— 吸到已有墙的端点上，接头不留缝
     ② 垂直/平行 —— 以**起笔点附近那堵墙**为基准，不是屏幕水平线
                     （楼栋在 CAD 里可能是斜的，T3/P1 就不是正南北）
     ③ 主轴拉正   —— 按整层墙的主轴把线拉直
     ④ 共线归并   —— 和附近同向墙严格共线
   按住 Alt 全部关掉，完全按手画的走。

   落库进 `walls.added`（bucket=wall），和核查页画的墙是同一份数据。
   保存后 serve_live 自动跑 `rebuild_edited_mass.py` 把它并进 3D 用的
   `wall_mass`；保存前由 app.js 的 manualWallPreview 画成淡蓝半透明块。
   ============================================================ */

const WALL_DRAW = {
  endpointTolM: 1.2,      // 端点吸附半径（场景米）。核查页按屏幕像素算，
                          // 3D 里视角在变，用世界尺度更稳。
  collinearTolMm: 250,
  perpRadiusMm: 4000,
};

/**
 * 把**本次会话新画的**墙换算成渲染要的形状（带 scene_start/scene_end）。
 *
 * ★ 只画新的，不画历史的。之前保存过的手工墙**已经并进 `wall_mass`**，
 *   再画一遍就是同一堵墙两份几何叠着（实测 T6_2F 一进编辑就有 22 块淡蓝
 *   压在正式墙上）。淡蓝的语义是"还没保存"，保存后就该交给 mass。
 */
function manualWallsForPreview() {
  const toScene = state?.toScene;
  if (!toScene) return [];
  // ★ 地下不画预览：那条链路的 `buildUndergroundFloorDetail` 把 `manual_walls`
  //   **不分存没存**全都挤成正式墙体了（地下没有 wall_mass 这一层，人工墙就是
  //   现挤的）。再叠一层淡蓝预览就是同一堵墙两份共面几何 —— z-fighting 闪烁。
  //   预览只对地上有意义：那边 3D 挤的是构建期的 wall_mass，没保存就真的看不见。
  if (state.data?.schema === "underground-parking-scene/v1") return [];
  const saved = state.savedWallIds || new Set();
  return state.wallEdits.walls.added
    .filter((w) => !saved.has(w.id))
    .filter((w) => Number.isFinite(w.x1_mm) && Number.isFinite(w.x2_mm))
    .map((w) => ({
      ...w,
      scene_start: toScene(w.x1_mm, w.y1_mm),
      scene_end: toScene(w.x2_mm, w.y2_mm),
    }));
}


/* ============================================================
   人工标记区（2026-09-08）
   ------------------------------------------------------------
   用户：「比如我要标注好地下车库电梯厅，楼栋的位置，让你通过某种手法高亮
   显示出来，但是现在我没有工具来标注」。

   房间名回答"这里叫什么"，是一块牌子；标记区回答**"这一片是什么"**，
   要有范围、要在 380 m 跨度里一眼看得见，所以画成半透明高亮体块 + 光晕 + 呼吸，
   和 full3d 自带的电梯厅高亮同一套观感（渲染在 app.js 的 attachMarks）。

   交互复用画墙那套指针管线（ctx.beginRectDraw）：点两下定对角。
   **没起笔时点中已有标记 = 选中它**，所以选中和新建共用一个开关，
   不用为"选"和"画"各摆一个复选框。

   落库进 `_edits/<scope>.json` 的 `marks.added`，产物一个字节不动。
   ============================================================ */

function startMarkDraw() {
  if (!state) return;
  if (!state.toMm) {
    ctx.showToast("这一层产物没有坐标系原点，标记不了");
    if (dom.markDraw) dom.markDraw.checked = false;
    return;
  }
  if (state.outdoor) {
    ctx.showToast("室外没有楼层平面，标记请进到某一层");
    if (dom.markDraw) dom.markDraw.checked = false;
    return;
  }
  state.drawingMark = true;
  ctx.beginRectDraw({
    onCommit: commitMark,
    onPickMark: (mark) => selectMark(mark),
    onTooSmall: () => ctx.showToast("圈得太小（<1 m²），没落标记"),
    onHover: (from, to, size) => {
      if (!dom.markHint) return;
      dom.markHint.textContent = from
        ? `${size.w.toFixed(1)} × ${size.d.toFixed(1)} m · 再点一下落标记 · Esc 取消这一笔`
        : "点一下定第一个角；点中已有标记＝选中它";
    },
  });
  if (dom.markHint) dom.markHint.textContent = "点一下定第一个角；点中已有标记＝选中它";
  ctx.showToast("标记区已开启：点两下圈一块；点中已有标记可改名/删除；Esc 取消");
  refreshStatus();
}

function stopMarkDraw() {
  if (!state) return;
  if (state.drawingMark) ctx.endWallDraw();
  state.drawingMark = false;
  if (dom.markDraw) dom.markDraw.checked = false;
  if (dom.markHint) dom.markHint.textContent = "";
  refreshStatus();
}

function commitMark(a, b) {
  const mmA = state.toMm(a[0], a[1]);
  const mmB = state.toMm(b[0], b[1]);
  if (![...mmA, ...mmB].every(Number.isFinite)) {
    ctx.showToast("这一块算出了无效坐标，没有落标记");
    return;
  }
  const text = window.prompt(`这一块叫什么？（${MARK_STYLE.label}）`, "");
  if (text === null) return;                       // 取消 = 不落
  pushHistory();
  const mark = {
    id: `mk-${Math.random().toString(16).slice(2, 10)}`,
    text: text.trim() || MARK_STYLE.label,
    x1_mm: Math.round(mmA[0]), y1_mm: Math.round(mmA[1]),
    x2_mm: Math.round(mmB[0]), y2_mm: Math.round(mmB[1]),
    at: new Date().toISOString().slice(0, 19).replace("T", " "),
  };
  state.edits.marks.added.push(mark);
  state.dirty = true;
  const w = Math.abs(b[0] - a[0]);
  const d = Math.abs(b[1] - a[1]);
  ctx.showToast(`已标记「${mark.text}」${w.toFixed(1)}×${d.toFixed(1)} m`);
  refreshStatus();
  rebuild();
}

/** 选中 / 取消选中一块标记区。传 null 取消。 */
function selectMark(mark) {
  if (!state) return false;
  if (!mark) { state.selectedMark = null; renderMarkPanel(); return true; }
  // ★ 只存 id 和当前文本，不存那个对象本身：重建整层之后场景里是**一批新对象**，
  //   拿旧引用去改会改到一个已经不在场景里的东西（点位校准踩过同样的坑）。
  state.selectedMark = { id: mark.id, text: mark.text };
  renderMarkPanel();
  ctx.showToast(`已选中标记「${mark.text}」，可改名或按 Delete 删除`);
  return true;
}

/** app.js 在编辑模式下点到标记区体块时调这个（非绘制态的那条路）。 */
export function pickMark(mark) {
  return selectMark(mark);
}

function selectedMarkRecord() {
  const id = state?.selectedMark?.id;
  if (!id) return null;
  return state.edits.marks.added.find((m) => m.id === id) || null;
}

function renameSelectedMark() {
  const rec = selectedMarkRecord();
  if (!rec) return;
  const next = window.prompt("改标记名（清空并确定＝删除这块标记）：", rec.text || "");
  if (next === null) return;
  if (!next.trim()) { deleteSelectedMark(); return; }
  pushHistory();
  rec.text = next.trim();
  state.selectedMark.text = rec.text;
  state.dirty = true;
  refreshStatus();
  renderMarkPanel();
  rebuild();
}

function deleteSelectedMark() {
  const rec = selectedMarkRecord();
  if (!rec) return;
  pushHistory();
  state.edits.marks.added = state.edits.marks.added.filter((m) => m.id !== rec.id);
  state.selectedMark = null;
  state.dirty = true;
  ctx.showToast(`已删除标记「${rec.text}」`);
  refreshStatus();
  renderMarkPanel();
  rebuild();
}

function renderMarkPanel() {
  if (!dom.mark) return;
  const rec = selectedMarkRecord();
  dom.mark.hidden = !rec;
  if (!rec) return;
  dom.markName.textContent = rec.text;
  const w = Math.abs(rec.x2_mm - rec.x1_mm) / 1000;
  const d = Math.abs(rec.y2_mm - rec.y1_mm) / 1000;
  dom.markState.textContent = `${w.toFixed(1)} × ${d.toFixed(1)} m`;
}

/* ============================================================
   点位校准（2026-09-06）
   ------------------------------------------------------------
   用户：「要有可以自助校准摄像头点位的功能」。

   落点是 `_edits/<scope>.json` 的 `cameras.moved`，键用国标码
   （国标码优先，见 _shared/manual-edits.js 的 cameraKey）。**产物不动** ——
   跟墙线、房间名同一个规矩：产物重跑不冲掉人工劳动，QA 基线仍对着机器产物。

   为什么位置和朝向都存在同一条记录里：它们回答的是同一个问题
   「这台相机实际装在哪、朝哪」，分成两处的话撤销/复位就得做两遍。
   ============================================================ */

/** 选中 / 取消选中一个点位。传 null 取消。 */
function selectCamera(cameraData) {
  if (!state) return;
  // 换选或取消时，先把可能开着的挪位模式关掉，否则拖的还是上一台。
  if (state.movingCamera) stopCameraMove();
  if (!cameraData) {
    state.selectedCamera = null;
    renderCameraPanel();
    return;
  }
  state.selectedCamera = { key: cameraKey(cameraData), cam: cameraData };
  renderCameraPanel();
  // ★ 点位面板在这条长侧栏的中段，多半在视口外。不滚过去的话，
  //   "本想点空白加房间名、结果打中了点位"就是一次**完全无声**的失败
  //   （9号楼 2F 有 183 台相机，图标又比实际点位大，很容易打中）。
  //   用户 2026-09-14 报的"加房间名第一次可能加不上去"，这是其中一条路。
  dom.cam?.scrollIntoView({ block: "nearest" });
  const who = cameraData.gb || cameraData.place || cameraData.label || "（无编号）";
  ctx.showToast(`已选中点位 ${who}`
    + (state.outdoor ? "" : "；要加房间名请点没有点位图标的地方"));
}

function currentCameraRotation() {
  const sel = state?.selectedCamera;
  const cam = sel?.cam;
  if (!cam) return 0;
  // ★ 先读校准记录，再读产物。重建整层之后 selectedCamera.cam 还是**改之前**
  //   那个对象（重建换了一批新对象，这里没有换引用），只读它的话连点两次 ↻
  //   第二次会从旧角度再加 15°，等于第一次白点。
  const patch = cameraPatch(sel.key);
  if (Number.isFinite(Number(patch?.rotation_deg))) return Number(patch.rotation_deg);
  if (Number.isFinite(Number(cam.rotation_deg))) return Number(cam.rotation_deg);
  if (Number.isFinite(Number(cam.rotation_rad))) {
    return (Number(cam.rotation_rad) * 180) / Math.PI;
  }
  return 0;
}

/** 这台相机当前的校准记录（没有就 null）。 */
function cameraPatch(key) {
  return state?.edits.cameras.moved[key] ?? null;
}

/**
 * 写一条校准记录。位置和朝向都可选，缺的沿用**当前值**（可能来自上一次校准，
 * 也可能来自图纸），这样"只改朝向"不会把已经校好的位置丢掉。
 */
function writeCameraPatch({ xMm, yMm, rotationDeg }) {
  const sel = state?.selectedCamera;
  if (!sel) return;
  const base = cameraPatch(sel.key) || {};
  const origin = cameraMm(sel.cam) || [];
  const next = {
    ...base,
    x_mm: Number.isFinite(xMm) ? Math.round(xMm) : base.x_mm,
    y_mm: Number.isFinite(yMm) ? Math.round(yMm) : base.y_mm,
    rotation_deg: Number.isFinite(rotationDeg)
      ? ((Math.round(rotationDeg) % 360) + 360) % 360
      : base.rotation_deg,
    at: new Date().toISOString().slice(0, 19).replace("T", " "),
    gb: sel.cam.gb || "",
    place: sel.cam.place || sel.cam.label || "",
  };
  // 位置还没校过时，把**图纸原位**一并记下来。产物换代后原位会变，
  // 有这一条才能事后回答"当年是从哪挪到哪的"，也是复位的兜底。
  if (!base.from_mm && origin.length === 2) next.from_mm = origin;
  if (!Number.isFinite(next.x_mm) && origin.length === 2) {
    [next.x_mm, next.y_mm] = origin;
  }
  pushHistory();
  state.edits.cameras.moved[sel.key] = next;
  state.dirty = true;
  refreshStatus();
}

function toggleCameraMove() {
  if (!state?.selectedCamera) return;
  if (state.movingCamera) { stopCameraMove(); return; }
  if (!state.toMm) { ctx.showToast("这一层产物没有坐标系原点，点位挪不了"); return; }
  const sel = state.selectedCamera;
  state.movingCamera = true;
  ctx.beginCameraCalibrate(sel.key, async (sceneX, sceneZ) => {
    const [xMm, yMm] = state.toMm(sceneX, sceneZ);
    writeCameraPatch({ xMm, yMm });
    // 重建之后图标会带上"人工校准"的白虚线圈；挪位模式不受重建影响
    // （图标是按国标码找的，重建出来的新图标照样能找到）。
    await rebuild();
    renderCameraPanel();
  });
  renderCameraPanel();
  ctx.showToast("挪位中：在楼板上点一下或拖动，把这台相机放到实际安装位置");
}

function stopCameraMove() {
  if (!state) return;
  state.movingCamera = false;
  ctx.endCameraCalibrate();
  renderCameraPanel();
}

function setCameraRotation(deg) {
  if (!state?.selectedCamera) return;
  const value = ((Math.round(deg) % 360) + 360) % 360;
  writeCameraPatch({ rotationDeg: value });
  ctx.turnCameraSprite(state.selectedCamera.key, value);   // 重建前先给个即时反馈
  rebuild().then(renderCameraPanel);
}

function resetSelectedCamera() {
  const sel = state?.selectedCamera;
  if (!sel || !cameraPatch(sel.key)) return;
  pushHistory();
  delete state.edits.cameras.moved[sel.key];
  state.dirty = true;
  refreshStatus();
  rebuild().then(renderCameraPanel);
}

function renderCameraPanel() {
  if (!dom.cam) return;
  const sel = state?.selectedCamera;
  dom.cam.hidden = !sel;
  if (!sel) return;
  const cam = sel.cam;
  dom.camName.textContent = cam.label || cam.id || cam.place || sel.key;
  const patch = cameraPatch(sel.key);
  const origin = patch?.from_mm || cameraMm(cam);
  let moved = "";
  if (patch && Number.isFinite(patch.x_mm) && Array.isArray(origin)) {
    const d = Math.hypot(patch.x_mm - origin[0], patch.y_mm - origin[1]) / 1000;
    moved = `已挪 ${d.toFixed(2)} m`;
  }
  const bits = [
    cam.gb ? `国标码 ${cam.gb}` : "无国标码（键用点位编号，产物重跑后可能对不上）",
    moved,
    patch?.rotation_deg != null ? `朝向已改为 ${patch.rotation_deg}°` : "",
  ].filter(Boolean);
  dom.camState.innerHTML = bits.join(" · ");
  dom.camDeg.value = String(Math.round(currentCameraRotation()));
  dom.camMove.textContent = state.movingCamera ? "✓ 完成挪位" : "◎ 挪动位置";
  dom.camMove.classList.toggle("fe-active", !!state.movingCamera);
  dom.camReset.disabled = !patch;
  // 删除只对**人工加的**点位开放，图纸提取的点位在这里删不了（见 HTML 注释）。
  // ★ 两种情况文案不能一样：选中的这台**可能是产物的**，只是恰好有一条同码的
  //   人工记录被覆盖着（见 shadowedAddedKeys）。那时删掉的是那条看不见的记录，
  //   点位本身不会消失 —— 不说清楚的话，人点完会以为"删除坏了"。
  if (dom.camDelete) {
    const hasEntry = addedEntryIndex(sel.key) >= 0;
    dom.camDelete.hidden = !hasEntry;
    const shadowed = hasEntry && !cam.manual_added;
    dom.camDelete.textContent = shadowed ? "🗑 清理重复的人工记录" : "🗑 删除这个点位";
    dom.camDelete.title = shadowed
      ? "图纸产物里已经有这台了，这条人工记录不再显示。删掉它只是清理记录，点位本身留着。"
      : "删掉这个人工添加的点位";
  }
  if (dom.camState && cam.manual_added) {
    dom.camState.innerHTML += (dom.camState.innerHTML ? " · " : "") + "人工添加";
  }
}

/* ============================================================
   添加相机点位（2026-09-15）
   ------------------------------------------------------------
   用户：「让用户输入一些关于相机的一些信息之后就可以将这个监控点位添加到
   咱们的 3d 场景中」。

   以前图纸上没画到的相机要进场景，只能重跑整条 CAD 管线。实测全库有 133 台
   "平台里有、3D 里没有"的相机，它们的国标码 / 位置 / 在线状态都是现成的
   （`data/camera_catalog.json`），缺的只是一个落点坐标。

   ★ 三条设计决定：
     ① **不让人敲国标码**。回放只认 20 位国标码，但让人手抄是不现实的，
        所以搜名录：搜位置编号、搜中文房间名、搜国标码都行。
     ② **平台里没有的不让加**（`addable=false`，列表里灰掉）。加了也播不出来
        —— 平台会明确回「摄像机不存在」。让人加一个注定黑屏的点位，
        比不让他加更糟。
     ③ **落点由人在楼板上点**。名录只知道"这台在 4 层"，不知道在 4 层的哪儿；
        那个信息只有现场的人有。
   ============================================================ */

/** 这个 key 在 `cameras.added` 里的下标，不是人工加的返回 -1。 */
function addedEntryIndex(key) {
  if (!state || !key) return -1;
  return state.edits.cameras.added.findIndex((row) => cameraKey(row) === key);
}

/**
 * 哪些人工新增的点位**已经被图纸产物覆盖**了（存着但不再显示）。
 *
 * ★ 这是"产物优先"去重的必然副作用，必须让它可见（2026-09-15）：
 *   今天手工加了一台图纸上没有的相机，明天那层图纸补测重跑、产物里有了同一个
 *   国标码，`concatAddedCameras()` 就会让人工那条隐身。如果计数还照旧显示
 *   "新增 N 台"，人看到的是"我存的东西消失了"，然后再加一遍 —— 本项目
 *   "计数在涨、场景里什么都没有"那个坑的镜像版。
 *
 * 判据：`state.data.cameras` 是**被 applyCameraEdits 就地覆盖过**的数组
 * （app.js:5802 那行），里面产物和人工混在一起；人工那条带 `manual_added`，
 * 所以"产物原有的" = 没有这个标记的那些。
 */
function shadowedAddedKeys() {
  if (!state) return [];
  const added = state.edits.cameras.added;
  if (!added.length) return [];
  const produced = new Set(
    (state.data?.cameras || [])
      .filter((cam) => !cam.manual_added)
      .map(cameraKey)
      .filter(Boolean));
  return added.map(cameraKey).filter((key) => key && produced.has(key));
}

/**
 * 这个人能不能加相机点位。来自 `/api/auth/session` 的 perms（app.js 写进 dataset）。
 *
 * ⚠ 这只决定**露不露那块 UI**。真正的闸门有两道、都在服务端：
 *   `/api/camera-catalog` 无权直接 403；`POST /api/edits/<scope>` 发现
 *   `cameras.added` 有新增而调用者没权限，同样 403。
 * 前端隐藏按钮挡不住任何人 —— 这条规矩在 `规则-登录与权限` 里写着。
 */
function canAddCamera() {
  return ctx?.app?.dataset?.canAddCamera === "yes";
}

/** 按权限决定「添加相机点位」那块显不显示。startEdit / startOutdoorEdit 都要调。 */
function syncAddPanelVisibility() {
  if (!dom.add) return;
  const allowed = canAddCamera();
  dom.add.hidden = !allowed;
  if (!allowed) dom.add.open = false;
}

/** 拉候选并渲染。展开面板、改关键词、勾选"搜全部"、加完一台之后都会调。 */
async function refreshAddList() {
  if (!dom.addList || !state) return;
  if (state.outdoor) {
    // 室外走的是 OUTDOOR scope，名录里那 6 台室外候选也能加，口径一样。
    // 这里不另做分支，下面统一用 editScope。
  }
  const editScope = state.outdoor ? "OUTDOOR" : state.chain.labelScope;
  const params = new URLSearchParams({
    edit_scope: editScope,
    mode: dom.addAll?.checked ? "all" : "floor",
    limit: "80",
  });
  const q = (dom.addQ?.value || "").trim();
  if (q) params.set("q", q);
  dom.addList.textContent = "查询中…";
  let payload = null;
  try {
    const r = await fetch(`/api/camera-catalog?${params}`);
    payload = await r.json();
    if (!r.ok) {
      dom.addList.textContent = payload?.error || `名录读取失败（HTTP ${r.status}）`;
      if (payload?.detail) dom.addNote.textContent = payload.detail;
      return;
    }
  } catch (error) {
    dom.addList.textContent = `名录读取失败：${error.message}`;
    return;
  }
  renderAddList(payload);
}

function renderAddList(payload) {
  const rows = payload.cameras || [];
  dom.addList.innerHTML = "";
  if (dom.addCount) {
    const n = state?.edits.cameras.added.length || 0;
    dom.addCount.textContent = n ? `（本层已加 ${n} 台）` : "";
  }
  // 楼层翻译失败 = 这个 scope 不对应单独一层（8号楼 3F~13F 的父 scope），
  // 说清楚而不是给一个空列表 —— 空列表看起来像"没有候选"。
  if (!payload.scope_resolved && payload.mode !== "all") {
    dom.addNote.textContent = "这一层的 scope 认不出对应楼层，勾上「搜全部楼层」再试";
  } else {
    dom.addNote.textContent = "";
  }
  if (!rows.length) {
    dom.addList.textContent = payload.query
      ? `没搜到「${payload.query}」`
      : "本层没有可加的相机了（平台里有的都已经在场景里）";
    return;
  }
  // ★ 把「没有楼层归属」的排到后面并单独起一段（2026-09-15）。
  //   服务端会把 scope=null 的那 70 台（电梯轿厢相机、未建模的夹层…）一并发给
  //   管理员 —— 那是对的，全屏蔽掉它们就永远加不进来。但**混在本层候选里
  //   没有任何标记**，等于邀请人把「1栋A梯」的电梯相机放到 8号楼屋顶上，
  //   而落位一旦存下去就是一条"看起来很正经"的错数据。
  const here = rows.filter((c) => c.scope);
  const homeless = rows.filter((c) => !c.scope);
  for (const cam of here) {
    dom.addList.appendChild(buildCandidateRow(cam, false));
  }
  if (homeless.length) {
    const head = document.createElement("div");
    head.className = "fe-add-group";
    head.innerHTML = `未登记楼层的 <b>${homeless.length}</b> 台`
      + `<span>电梯轿厢 / 未建模的夹层等，<b>不属于这一层</b>；`
      + `要放到这层得你自己确认位置</span>`;
    dom.addList.appendChild(head);
    for (const cam of homeless) {
      dom.addList.appendChild(buildCandidateRow(cam, true));
    }
  }
  if (payload.matched > rows.length) {
    const more = document.createElement("p");
    more.className = "fe-note";
    more.textContent = `还有 ${payload.matched - rows.length} 台没列出来，搜得再细一点`;
    dom.addList.appendChild(more);
  }
}

/**
 * 「本层已加的点位」列表（2026-09-15 用户：「能添加相机就要有对应的删除的功能」）。
 *
 * 原来删除只有一条路：在 3D 里点中那个点位 → 面板上出现删除按钮。问题是
 * **加完之后看不到自己加过什么** —— 加和删不对称，想删还得先在几百个点位里
 * 找出哪个是自己加的。这里把本层加过的都列出来，每条自带删除。
 */
function renderMine() {
  if (!dom.mine || !dom.mineList) return;
  const rows = state?.edits.cameras.added || [];
  dom.mine.hidden = !rows.length;
  if (dom.mineCount) dom.mineCount.textContent = rows.length ? `共 ${rows.length} 台` : "";
  dom.mineList.innerHTML = "";
  if (!rows.length) return;
  const shadowed = new Set(shadowedAddedKeys());
  rows.forEach((row) => {
    const key = cameraKey(row);
    const hidden = key && shadowed.has(key);
    const el = document.createElement("div");
    el.className = "fe-mine-item";
    if (hidden) el.dataset.shadowed = "yes";
    const main = document.createElement("div");
    main.innerHTML =
      `<div class="fe-mine-main">${escapeHtml(row.place || row.gb || "（无编号）")}</div>`
      + `<div class="fe-mine-sub">${escapeHtml(
        hidden ? "图纸产物里已经有了，这条不再显示"
               : shortName({ name: row.label, place: row.place, gb: row.gb }))}</div>`;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "fe-mine-del";
    del.textContent = "删除";
    del.title = hidden
      ? "清理这条重复的人工记录（点位本身留着）"
      : `删除人工添加的点位 ${row.place || row.gb}`;
    del.addEventListener("click", () => deleteAddedByKey(key, hidden));
    el.append(main, del);
    // 点一下这一行 = 在 3D 里选中它，人能看见自己加的那台在哪
    main.style.cursor = "pointer";
    main.addEventListener("click", () => {
      const cam = (state?.data?.cameras || []).find((c) => cameraKey(c) === key);
      if (cam) selectCamera(cam);
      else ctx.showToast("这台还没画到场景里（多半是图纸产物里已经有同一个国标码了）");
    });
    dom.mineList.appendChild(el);
  });
}

/** 按 key 删掉一条人工新增点位。列表和面板两个入口共用它。 */
function deleteAddedByKey(key, shadowed) {
  if (!state || !key) return;
  const idx = addedEntryIndex(key);
  if (idx < 0) return;
  const row = state.edits.cameras.added[idx];
  const question = shadowed
    ? `图纸产物里已经有「${row.place || row.gb}」了，这条人工记录一直没在显示。\n`
      + `清理掉它？（点位本身留着，不受影响）`
    : `删除人工添加的点位「${row.place || row.gb}」？`;
  if (!confirm(question)) return;
  pushHistory();
  state.edits.cameras.added.splice(idx, 1);
  // ★ 被产物覆盖的那种不能删 moved：那时 moved 作用在**产物那台**上
  //   （键是同一个国标码），删掉等于把一次真实的点位校准也抹了。
  if (!shadowed) delete state.edits.cameras.moved[key];
  state.dirty = true;
  if (state.selectedCamera?.key === key) state.selectedCamera = null;
  refreshStatus();
  rebuild().then(() => {
    renderCameraPanel();
    renderMine();
    refreshAddList();
  });
}

/**
 * 候选列表里的一行。
 *
 * @param homeless 这台**没有楼层归属**（电梯轿厢、未建模的夹层…）。必须在行里
 *   说明白：服务端会把这些一并发给管理员（对的，全屏蔽掉它们就永远加不进来），
 *   但混在本层候选里不加标记，等于邀请人把「1栋A梯」的电梯相机放到 8号楼屋顶上 ——
 *   落位一旦存下去就是一条"看起来很正经"的错数据。
 */
function buildCandidateRow(cam, homeless) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "fe-add-item";
  row.disabled = !cam.addable;
  // 国标码放 dataset 上：选中高亮、排障和自动化测试都按它找，
  // 不要去解析显示文本（那个是给人看的，随时会改）。
  row.dataset.gb = cam.gb;
  if (homeless) row.dataset.homeless = "yes";
  const why = !cam.on_platform
    ? "平台里没有这台，加了也放不出画面"
    : cam.in_scene ? "已经在 3D 场景里了"
    : homeless ? "未登记楼层 —— 确认它真在这一层再放" : "";
  row.title = [cam.name, cam.gb, why].filter(Boolean).join("\n");
  const dot = cam.online ? "online" : "offline";
  row.innerHTML =
    `<span class="fe-add-dot fe-add-${dot}"></span>`
    + `<span class="fe-add-main">${escapeHtml(cam.place || cam.name || cam.gb)}</span>`
    + `<span class="fe-add-sub">${escapeHtml(shortName(cam))}</span>`
    + (why ? `<span class="fe-add-why">${escapeHtml(why)}</span>` : "");
  if (cam.addable) row.addEventListener("click", () => pickCandidate(cam));
  return row;
}

/** 平台名字里常带一段括号说明（`1#4F-BQ-16（1栋4层茶水间3）`），列表里显示那一段。 */
function shortName(cam) {
  const name = cam.name || "";
  const m = name.match(/[（(]([^）)]+)[）)]\s*$/);
  if (m) return m[1];
  if (name && name !== cam.place) return name;
  return cam.floor_label ? `${cam.building_name || ""}${cam.floor_label}` : cam.gb;
}

/* ============================================================
   手动输入国标码（2026-09-15）
   ------------------------------------------------------------
   用户：「还是没有实现只需要国标码等手动输入的信息来达成添加相机」。

   名录（camera_catalog.json）是**构建期产物**，平台上新装的相机它不知道。
   搜名录解决的是"我知道大概叫什么、帮我找出来"；这条解决的是
   "我手上就有这个码，名录里没有也要能加"。

   ★ 核验用的是**真去平台要一次流**（/api/camera-probe?verify=1），
     不是查名录 —— 只有它能回答"点了会不会有画面"。名录只能回答
     "我这份快照里有没有它"，而快照恰恰是可能过期的那一环。
   ============================================================ */
async function probeManualCode() {
  if (!state || !dom.manualGb) return;
  const gb = (dom.manualGb.value || "").trim();
  const setState = (text, cls) => {
    if (!dom.manualState) return;
    dom.manualState.textContent = text;
    dom.manualState.className = "fe-manual-state" + (cls ? ` ${cls}` : "");
  };
  if (!/^\d{20}$/.test(gb)) {
    setState(`国标码是 20 位数字，现在是 ${gb.length} 位`, "warn");
    return;
  }
  if (addedEntryIndex(gb) >= 0) {
    setState("这台你在本层已经加过了", "warn");
    return;
  }
  dom.manualCheck.disabled = true;
  setState("正在去平台核验…", "");
  let info = null;
  try {
    const r = await fetch(`/api/camera-probe?code=${encodeURIComponent(gb)}&verify=1`);
    info = await r.json();
    if (!r.ok) {
      setState(info?.error || `核验失败（HTTP ${r.status}）`, "warn");
      return;
    }
  } catch (error) {
    setState(`核验失败：${error.message}`, "warn");
    return;
  } finally {
    dom.manualCheck.disabled = false;
  }

  if (info.in_scene) {
    setState(`这个码已经在 3D 场景里了（${info.scene_scope || "别的层"}），不用重复加`, "warn");
    return;
  }
  const label = (dom.manualName?.value || "").trim() || info.name || info.place || gb;
  if (!info.playable) {
    // ★ 核验没过也让人能加，但**必须说清楚代价**：平台里查不到的码，
    //   点了就是黑屏。不给这条路的话，"平台刚加、名录和平台都还没同步"
    //   这种真实情况就没救了。
    const go = confirm(
      `平台里核验不通过：${info.verify_error || "查不到这个码"}\n\n`
      + `现在加进去，点了很可能放不出画面。\n`
      + `只有一种情况值得继续：你确定这台刚装好、平台那边还没同步过来。\n\n`
      + `仍然添加「${label}」？`);
    if (!go) { setState("已取消", ""); return; }
  }
  const cam = {
    gb,
    place: info.place || "",
    name: label,
    scope: info.scope || null,
    online: Boolean(info.online),
    on_platform: Boolean(info.playable || info.on_platform),
    in_scene: false,
    addable: true,
    manual_input: true,
  };
  setState(info.playable
    ? `核验通过${info.online ? "（在线）" : ""}：${label}`
    : `未通过核验，仍会加上：${label}`, info.playable ? "ok" : "warn");
  pickCandidate(cam);
}

/** 从列表里选中一台，进入"等着在楼板上点一下"的状态。 */
function pickCandidate(cam) {
  if (!state) return;
  if (!state.toMm) { ctx.showToast("这一层产物没有坐标系原点，点位放不上去"); return; }
  state.pendingCamera = cam;
  // 选中一台的同时把别的选中态清掉，否则点楼板时几个意图会打架。
  selectLabel(null);
  selectCamera(null);
  if (dom.add) dom.add.open = true;
  paintPendingCandidate();
  ctx.showToast(`已选 ${cam.place || cam.gb}：现在在楼板上点一下，把它放到实际位置（Esc 取消）`);
}

function cancelPendingCamera(quiet = false) {
  if (!state?.pendingCamera) return false;
  state.pendingCamera = null;
  paintPendingCandidate();
  if (!quiet) ctx.showToast("已取消放置");
  return true;
}

/** 把"待放置"这件事画出来：选中的那行高亮 + 顶上一句提示。 */
function paintPendingCandidate() {
  const pending = state?.pendingCamera;
  dom.addList?.querySelectorAll(".fe-add-item").forEach((el) => {
    el.classList.toggle("fe-add-picked", !!pending && el.dataset.gb === pending.gb);
  });
  if (dom.addNote) {
    dom.addNote.textContent = pending
      ? `→ 在楼板上点一下，放置「${pending.place || pending.gb}」（Esc 取消）`
      : "";
  }
}

/**
 * 真正落位。由 addLabelAtScenePoint 在"点空白楼板"时调用。
 * @returns {boolean} 是否吃掉了这一次点击
 */
function placePendingCamera(sceneX, sceneZ) {
  const cam = state?.pendingCamera;
  if (!cam || !state.toMm) return false;
  const [xMm, yMm] = state.toMm(sceneX, sceneZ);
  if (!Number.isFinite(xMm) || !Number.isFinite(yMm)) {
    ctx.showToast("这个位置换算不出图纸坐标，换个地方点");
    return true;
  }
  // 同一台相机不许在本层加两次 —— 重复国标码会让两个点位指向同一路流，
  // 其中一个位置必然是错的（CLAUDE.md 的硬红线）。
  if (addedEntryIndex(cam.gb) >= 0) {
    ctx.showToast(`${cam.place || cam.gb} 已经加过了`);
    cancelPendingCamera(true);
    return true;
  }
  pushHistory();
  state.edits.cameras.added.push({
    id: `mc-${Date.now().toString(36)}-${Math.floor(performance.now() % 1e6).toString(36)}`,
    gb: cam.gb,
    place: cam.place || "",
    label: cam.name || cam.place || cam.gb,
    x_mm: Math.round(xMm),
    y_mm: Math.round(yMm),
    // 朝向人工加的时候不知道，留空 —— cameraMarker 会画成无箭头的圆点，
    // 不拿默认 0 冒充"朝北"。选中之后可以用现成的朝向控件转。
    rotation_deg: null,
    state: cam.online ? "online" : "offline",
    source: "manual-catalog",
    at: new Date().toISOString().slice(0, 19).replace("T", " "),
  });
  state.dirty = true;
  state.pendingCamera = null;
  refreshStatus();
  ctx.showToast(`已放置 ${cam.place || cam.gb}；点它可以改朝向，记得保存`);
  rebuild().then(() => {
    // 加完刷新候选：这一台应该从列表里消失（in_scene 是服务端现算的）。
    refreshAddList();
    renderMine();
  });
  return true;
}

/** 删除一个人工加的点位。图纸提取的点位走不到这里（按钮是隐藏的）。 */
function deleteSelectedCamera() {
  const sel = state?.selectedCamera;
  if (!sel) return;
  // 和「本层已加」列表里那个删除是同一件事，走同一个实现 ——
  // 两份实现迟早会分叉（比如只有一边记得不去动 cameras.moved）。
  deleteAddedByKey(sel.key, !sel.cam.manual_added);
}

/* ============================================================
   版本控制
   ------------------------------------------------------------
   用户 2026-09-01：「给这个系统内引入版本控制，因为这个系统是给客户使用的，
   要让它可以还原到原来的版本」。

   历史本来就在攒 —— serve_live 每次保存/撤销前都把当前版本存一份带时间戳的
   到 `_edits/_history/`（留 20 份；2026-09-01 手描的 818 条墙差点被单个 .bak
   槽位覆盖掉，之后才改成多份）。这里只是把它接到界面上。

   ★ 还原前会先把**当前版本**归档，所以还原是可回退的，点错了不会没救。
   ============================================================ */
/** 备注是人写的，可能带尖括号，插进 innerHTML 前必须转义。 */
function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}

async function refreshHistory() {
  if (!dom.historyList) return;
  if (!state) { dom.historyList.textContent = "先进入标注编辑再看历史"; return; }
  dom.historyList.textContent = "读取中…";
  const scope = state.chain.labelScope;
  const info = await listEditHistory(scope);
  if (info.unsupported) {
    dom.historyList.textContent = "服务端没有历史接口（serve_live 版本较旧）";
    return;
  }
  const versions = info.versions || [];
  dom.historyCount.textContent = versions.length ? `${versions.length} 版` : "无";
  // ★ 历史里存的都是**归档的旧版本**（保存前 / 撤销前 / 还原前），
  //   刚写的备注要等下一次保存被归档才会出现在里面。所以顶部单列一行
  //   "当前版本"，否则用户写完备注保存，翻遍历史都找不到自己刚写的那句。
  let currentRow = "";
  try {
    const cur = await loadEdits(scope);
    const note = (cur && cur.note) || "";
    currentRow = `<div class="fe-ver fe-ver-current">
      <div class="fe-ver-main"><b>当前版本</b> <span class="fe-ver-tag">正在用</span></div>
      ${note ? `<div class="fe-ver-note">${escapeHtml(note)}</div>` : ""}
      <div class="fe-ver-sub">${cur?.updated_at ? "保存于 " + String(cur.updated_at).replace("T", " ") : "尚未保存过"}</div>
    </div>`;
  } catch (err) { /* 读不到就不显示这一行，不影响历史本身 */ }
  // ★ 出厂基线单列一行，而且排在最上面（2026-09-13）。
  //   它不在 _history/ 里（那里只有"被覆盖掉的旧版"），可客户最常想回的
  //   恰恰是它 —— 「我把这层改乱了，退回刚拿到手的样子」。
  const b = info.baseline;
  let baseRow = "";
  if (b?.exists) {
    const bits = [
      b.walls_added && `墙+${b.walls_added}`,
      b.walls_removed && `墙-${b.walls_removed}`,
      b.labels_added && `名+${b.labels_added}`,
      b.labels_edited && `名改${b.labels_edited}`,
      b.camera_moved && `点位校准${b.camera_moved}`,
      b.marks_added && `标记区${b.marks_added}`,
    ].filter(Boolean).join(" · ") || "空";
    // 管理员保存会把最初版本一起推到当前这一版，所以这两行**通常是一样的**。
    // 不说清楚的话，人会以为"最初版本"是个很旧的东西，不敢点。
    const sameAsCurrent = ctx.app.dataset.role === "admin";
    baseRow = `<div class="fe-ver fe-ver-base">
      <div class="fe-ver-main"><b>最初版本</b> <span class="fe-ver-tag">${
        sameAsCurrent ? "＝当前版本（你保存时一起更新）" : "系统交付时"}</span></div>
      <div class="fe-ver-sub">${bits}</div>
      <button type="button" class="secondary-action" data-baseline="1">还原到最初版本</button>
    </div>`;
  }
  if (!versions.length) {
    dom.historyList.innerHTML = currentRow + baseRow
      + `<p class="fe-note">${scope} 还没有更早的历史版本。每次保存或还原前，`
      + `系统会自动把当前版本归档（最多留 ${info.keep ?? 20} 份）。</p>`;
    bindBaselineButton();
    return;
  }
  const rows = versions.map((v) => {
    const parts = [
      v.walls_added && `墙+${v.walls_added}`,
      v.walls_removed && `墙-${v.walls_removed}`,
      v.walls_moved && `墙挪${v.walls_moved}`,
      v.labels_added && `名+${v.labels_added}`,
      v.labels_removed && `名-${v.labels_removed}`,
      v.labels_edited && `名改${v.labels_edited}`,
      v.camera_moved && `点位校准${v.camera_moved}`,
    ].filter(Boolean).join(" · ") || "空";
    // tag: overwrite=被后来的保存覆盖掉的那一版；delete=被整层撤销掉的；
    //      restore=还原前的那一版；其余是人工归档的
    const tagText = { overwrite: "保存前", delete: "撤销前", restore: "还原前" }[v.tag] || v.tag;
    const note = v.note ? `<div class="fe-ver-note">${escapeHtml(v.note)}</div>` : "";
    return `<div class="fe-ver">
      <div class="fe-ver-main"><b>${v.saved_at}</b> <span class="fe-ver-tag">${tagText}</span></div>
      ${note}
      <div class="fe-ver-sub">${parts}</div>
      <div class="fe-ver-ops">
        <button type="button" class="secondary-action" data-version="${v.version}">还原到这一版</button>
        <button type="button" class="secondary-action fe-ver-del" data-del="${v.version}">删除</button>
      </div>
    </div>`;
  }).join("");
  dom.historyList.innerHTML = currentRow + baseRow + rows;
  dom.historyList.querySelectorAll("button[data-version]").forEach((btn) => {
    btn.addEventListener("click", () => restoreVersion(btn.dataset.version));
  });
  dom.historyList.querySelectorAll("button[data-del]").forEach((btn) => {
    btn.addEventListener("click", () => deleteVersion(btn.dataset.del));
  });
  bindBaselineButton();
}

/**
 * 删掉某一份历史版本（2026-09-20 用户要求）。
 *
 * ⚠ 和「还原」不是一回事：还原点错了还能再还原回来（还原前会先归档当前版本），
 *   **删除没有后悔药** —— `_history/` 里那一份就是备份本身。
 *   2026-09-15 那次 31 条手画墙被静默写空，就是从这个目录里捞回来的。
 *   所以这里把"这一版里有什么"摆进确认框，让人看清再点。
 *   删不到当前版本和出厂基线：那两个不在 `_history/` 里，服务端也够不着。
 */
async function deleteVersion(version) {
  if (!state) return;
  const row = dom.historyList?.querySelector(`button[data-del="${CSS.escape(version)}"]`)
    ?.closest(".fe-ver");
  const what = row?.querySelector(".fe-ver-sub")?.textContent?.trim() || "";
  const note = row?.querySelector(".fe-ver-note")?.textContent?.trim() || "";
  if (!confirm(
    `删除这一份历史存档？

`
    + `${version}
`
    + (note ? `备注：${note}
` : "")
    + (what ? `内容：${what}
` : "")
    + `
⚠ 和「还原」不同，删除**没有后悔药** —— 这一份是备份本身，删了就没了。
`
    + `（当前版本和最初版本不受影响，删不掉。）`,
  )) return;
  try {
    await deleteEditsVersion(state.chain.labelScope, version);
    await refreshHistory();
    ctx.showToast(`已删除历史存档 ${version}`);
  } catch (err) {
    ctx.showToast(err.message);
  }
}

/** 「还原到最初版本」走 restoreBaseline，**不是**「撤销全部」那条（两者语义不同）。 */
function bindBaselineButton() {
  dom.historyList?.querySelector("button[data-baseline]")
    ?.addEventListener("click", () => restoreBaseline());
}

async function restoreVersion(version) {
  if (!state) return;
  if (state.dirty && !confirm("当前有未保存的改动，还原会丢掉它们。继续？")) return;
  if (!confirm(
    `确定还原到 ${version}？\n\n`
    + `当前版本会先被自动归档，所以还原之后仍然可以再还原回来。`,
  )) return;
  try {
    const scope = state.chain.labelScope;
    await restoreEditsVersion(scope, version);
    // 还原后必须**重新读**并重建这一层，否则界面还停在旧数据上
    const fresh = normalizeEdits(await loadEdits(scope), scope);
    state.edits = fresh;
    if (state.chain.wallScope === scope) state.wallEdits = fresh;
    state.history = [];
    state.dirty = false;
    // 还原出来的这一版就是盘上的那一版，撤销全部的落点跟着挪过来。
    state.savedSnapshot = snapshot();
    syncSavedWallIds();
    selectCamera(null);
    selectMark(null);
    selectLabel(null);
    refreshStatus();
    await rebuild();
    await refreshHistory();
    ctx.showToast(`已还原到 ${version}`);
  } catch (err) {
    ctx.showToast(err.message);
  }
}

async function save(opts = {}) {
  if (!state) return;
  dom.save.disabled = true;
  const note = (dom.note?.value || "").trim();
  try {
    await saveEdits(state.chain.labelScope, state.edits, note, opts);
    if (state.chain.wallScope !== state.chain.labelScope) {
      await saveEdits(state.chain.wallScope, state.wallEdits, note, opts);
    }
    if (dom.note) dom.note.value = "";        // 备注是一次性的，别让它粘到下一版
    state.dirty = false;
    // ★ 存盘成功 = 「撤销全部」的落点往前挪到这里。不挪的话它会一直盯着
    //   打开编辑器那一刻，越干越久、退得越狠（见 revertAll 顶上的 v3 那段）。
    state.savedSnapshot = snapshot();
    // 保存后这些墙进了 mass，预览层要把它们让出去，否则和正式墙体两份叠着
    syncSavedWallIds();
    state.history = [];                       // 存过的东西不该再被「撤销一步」翻出来
    refreshUndoButtons();
    // 管理员保存 = 同时把最初版本推到这一版（用户：「当前版本就应该等于最初版本，
    // 我们现在做的一切都是只是在更新最初版本而已」）。说出来，免得人以为两者会分叉。
    ctx.showToast(ctx.app.dataset.role === "admin"
      ? `已保存，最初版本同步更新到这一版（_edits/${state.chain.labelScope}.json）`
      : `已保存到 _edits/${state.chain.labelScope}.json`);
    if (dom.history?.open) refreshHistory();
  } catch (err) {
    // 掉量闸门（服务端）拦下了：这次保存会让已有的人工修正大幅减少。
    // ★ 必须把**少了什么**摆到人眼前让他自己决定，不能只弹一句"保存失败"——
    //   2026-09-15 T6_WD 那 31 条手画墙就是被静默写空的，全程 200、没人看见。
    if (err.code === "shrink_guard" && !opts.confirmShrink) {
      const go = confirm(
        `⚠ 这次保存会让这一层已有的人工修正大幅减少：\n\n`
        + `    ${err.detail}\n\n`
        + `这些是一条条手工描出来的，重跑脚本再也生不回来。\n`
        + `多半是编辑器里的内容没加载全，建议先「取消」，退出编辑重进一次看看。\n\n`
        + `确定就按现在屏幕上的样子存盘吗？`);
      if (!go) {
        ctx.showToast("已取消保存，盘上那一版没有被动过");
        return;
      }
      await save({ confirmShrink: true });
      return;
    }
    if (err.code === "forbidden" && err.need === "add_camera") {
      ctx.showToast("你没有「添加相机点位」的权限，这一层的其他改动也没保存；"
        + "请联系管理员在「用户与权限」里开通");
      return;
    }
    ctx.showToast(err.message);
  } finally {
    dom.save.disabled = false;
    refreshStatus();
  }
}

/**
 * 撤销全部 = 丢掉**还没保存的那些改动**，退回上一次「保存修正」之后的样子。
 *
 * 这个按钮已经走过三版，前两版错在动的范围比人以为的大，第三版错在
 * **会毁掉已经保存的成果**：
 *   v1  DELETE 整份 `_edits/<scope>.json` → 连我们交付前描的墙一起清零；
 *   v2  还原到出厂基线 → 弹窗把整份修正（9号楼 3F 那 274 条墙）列一遍说
 *       "会被整体覆盖"，人以为自己没做过的东西要被毁；
 *   v3  退回 `entrySnapshot`（打开编辑器那一刻），**并把它写回服务端**。
 *       用户 2026-09-14：「点击撤销一步、撤销全部的时候会回退到之前很老的版本」。
 *       实测就是它：在一层里连着改一小时、中途存过好几次，点一下撤销全部，
 *       这一小时连同已经落盘的那几版一起没，文件被写回一小时前那一版。
 *       会话开得越久，"回退得越老"。
 *
 * 现在的规矩，两条，都是为了让这个按钮**永远不可能毁掉已保存的东西**：
 *   ① 落点是 `savedSnapshot`（上次保存后的样子），不是进层时的样子；
 *   ② **一个字节都不写服务端** —— 它只丢弃内存里没存的改动。
 * 于是"撤销全部"最坏的结果就是"白改了这一会儿"，而不是"把存好的毁了"。
 *
 * 要退回更早的版本仍然有路，而且是**显式的**：
 * 「历史版本 → 还原到这一版 / 还原到最初版本」，那条路才碰服务端。
 */
async function revertAll() {
  if (!state) return;
  const base = state.savedSnapshot || state.entrySnapshot;
  if (!base) { ctx.showToast("这一层没有可撤销的会话记录"); return; }
  if (snapshot() === base) {
    ctx.showToast("没有未保存的改动可撤销。想退回更早的版本，用下面的「历史版本」。");
    return;
  }
  const before = JSON.parse(base);
  const was = normalizeEdits(before.e, state.chain.labelScope);
  const wasWall = normalizeEdits(before.w, state.chain.wallScope);
  // ★ 只报**差额**，不报整份文件。人要判断的是"我这会儿干了啥"，
  //   把交付版那几百条也列出来，只会让人以为它们要一起没。
  const diff = (now, prev) => now - prev;
  const counts = [
    [diff(state.wallEdits.walls.added.length, wasWall.walls.added.length), "画的墙", "条"],
    [diff(state.wallEdits.walls.removed.length, wasWall.walls.removed.length), "删的墙", "条"],
    [diff(Object.keys(state.wallEdits.walls.moved).length,
      Object.keys(wasWall.walls.moved).length), "挪的墙", "条"],
    [diff(state.edits.labels.added.length, was.labels.added.length), "加的房间名", "条"],
    [diff(state.edits.labels.removed.length, was.labels.removed.length), "删的房间名", "条"],
    [diff(Object.keys(state.edits.labels.edited).length,
      Object.keys(was.labels.edited).length), "改的房间名", "条"],
    [diff(Object.keys(state.edits.cameras.moved).length,
      Object.keys(was.cameras.moved).length), "校准的点位", "台"],
    [diff(state.edits.marks.added.length, was.marks.added.length), "圈的标记区", "块"],
  ].filter(([n]) => n !== 0)
    .map(([n, what, unit]) => `${what} ${n > 0 ? n : `回退 ${-n}`} ${unit}`);
  const what = counts.length ? `· ${counts.join("\n· ")}` : "（改动互相抵消了，净变化为 0）";
  if (!confirm(`丢掉还没保存的改动，退回你上次「保存修正」之后的样子：\n\n${what}\n\n`
    + `已经保存过的内容不会动，文件也不会被改写。确定？`)) return;

  applySnapshot(base);
  syncSavedWallIds();
  state.history = [];
  state.dirty = false;
  selectCamera(null);
  selectMark(null);
  selectLabel(null);
  refreshUndoButtons();
  ctx.showToast("已丢掉未保存的改动，回到上次保存后的样子");
  await rebuild();
}

/**
 * 还原到出厂基线（交付版）。入口只有「历史版本 → 还原到最初版本」这一个，
 * 和「撤销全部」是**两件事**：那个只管你这次干了啥，这个把整层退回交付状态。
 */
async function restoreBaseline() {
  if (!state) return;
  const scopes = state.chain.wallScope === state.chain.labelScope
    ? [state.chain.labelScope]
    : [state.chain.labelScope, state.chain.wallScope];
  if (!confirm(
    `这会把 ${scopes.join(" / ")} 整层还原到**最初版本**（系统交付时的那一版）。\n\n`
    + `你之后对这一层做过的改动都会被它覆盖`
    + (state.dirty ? "（包括这次还没保存的）" : "")
    + `。\n还原前的版本会先归档到历史，可以再还原回来。\n\n确定继续？`,
  )) return;
  try {
    // 没保存的活先存一版再退，否则它连进历史的机会都没有（手描的墙不可复现）
    if (state.dirty) {
      await saveEdits(state.chain.labelScope, state.edits, "还原最初版本前的自动存档");
      if (state.chain.wallScope !== state.chain.labelScope) {
        await saveEdits(state.chain.wallScope, state.wallEdits, "还原最初版本前的自动存档");
      }
    }
    for (const s of scopes) await revertEditsToBaseline(s);
  } catch (err) {
    ctx.showToast(err.message);
    return;
  }
  // 还原后必须**重新读**：基线里有什么只有服务端知道，本地不能凭空造。
  const scope = state.chain.labelScope;
  state.edits = normalizeEdits(await loadEdits(scope), scope);
  state.wallEdits = state.chain.wallScope === scope
    ? state.edits
    : normalizeEdits(await loadEdits(state.chain.wallScope), state.chain.wallScope);
  state.entrySnapshot = snapshot();      // 还原后的这一版成为新的"进来时的样子"
  state.savedSnapshot = state.entrySnapshot;
  syncSavedWallIds();
  state.history = [];
  state.dirty = false;
  selectCamera(null);
  selectMark(null);
  selectLabel(null);
  refreshUndoButtons();
  ctx.showToast("已还原到最初版本（系统交付时的那一版）");
  await rebuild();
  if (dom.history?.open) refreshHistory();
}

/**
 * 改完立刻重建这一层的几何。
 *
 * 直接重建整组是最笨但最不会错的做法：房间名、墙、手工墙互相有依赖
 * （删一堵墙不影响标签，但加一条标签要重新做碰撞剔除），逐项打补丁很容易出现
 * "看着改了、其实数据没改"的假象。一层几百到两千面，重建耗时几十毫秒，值。
 */
async function rebuild() {
  refreshStatus();
  if (state?.outdoor) {
    // 室外只有点位，整组重画即可，没有墙代理和房间名标签要重绑。
    ctx.rebuildOutdoorCameras(state.edits);
    return;
  }
  unbindLabelClicks();
  // 必须 await：重建是异步的（要重新 fetch 原始产物），不等就会去绑
  // 刚被 dispose 掉的旧 DOM 标签，表现成"改完点不动了"。
  await ctx.rebuildActiveFloor({
    labelEdits: state.edits,
    wallEdits: state.wallEdits,
  });
  if (!state) return;                  // 重建期间用户退出了编辑
  bindLabelClicks();
  // 重建换了一批新 DOM 牌子，选中态要按 key 重新刷上去 —— 不刷的话
  // "刚加的那条永远可见"这条豁免就落不到新牌子上（表现：加完一闪就没）。
  paintLabelSelection();
  renderLabelPanel();
  // 手画的墙在保存前不在 wall_mass 里，得自己画一层，否则"点两下什么也没发生"。
  // ★ 传进去之前必须自己把 mm 换成场景坐标：`walls.added` 里存的是**修正原文**
  //   （只有 x1_mm/y1_mm…），`scene_start` 是 applyWallEdits 才加的派生字段。
  //   直接把原文喂给渲染，预览组会建出来但里面一个块都没有 —— 静默失败。
  ctx.manualWallPreview?.(manualWallsForPreview());
  // 标记区是重建出来的新对象，面板上那份快照要跟着刷新（尺寸/名字可能刚改过）
  renderMarkPanel();
}

function onKey(event) {
  if (!state) return;
  if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
  // Esc 逐级退：先退挪位模式（画布还回视角操作），再退选中，最后才退整个编辑。
  if (event.key === "Escape") {
    // 画墙时 Esc 先撤这一笔，再按才退出画墙模式 —— 画到一半按 Esc
    // 直接退出整个编辑是最容易丢东西的做法。
    if (state.drawingMark) {
      // 和画墙同一条规矩：Esc 先撤这一笔，再按才退出圈标记模式
      if (ctx.cancelWallStroke()) {
        if (dom.markHint) dom.markHint.textContent = "点一下定第一个角；点中已有标记＝选中它";
        return;
      }
      stopMarkDraw();
      return;
    }
    // 待放置的相机排在选中态前面：它是"下一次点击会干什么"，
    // 比任何选中态都更需要先退掉。
    if (cancelPendingCamera()) return;
    if (state.selectedMark) { selectMark(null); return; }
    if (state.selectedLabel) { selectLabel(null); return; }
    if (state.movingCamera) { stopCameraMove(); return; }
    if (state.selectedCamera) { selectCamera(null); return; }
    stopEdit();
    return;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    if (state.selectedMark) { event.preventDefault(); deleteSelectedMark(); }
    else if (state.selectedLabel) { event.preventDefault(); deleteSelectedLabel(); }
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    undo();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    save();
  }
}
