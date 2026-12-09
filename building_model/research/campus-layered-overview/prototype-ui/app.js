import * as THREE from "../../_vendor/three.module.js";
import { OrbitControls } from "../../_vendor/OrbitControls.js";
// 播放器和旧 viewer 共用一份（zip/live-video.js，经 /monitor-assets/ 暴露），
// 和 playback_sdk.js 同一个约定，不要各自复制。
import { disposeLivePlayers } from "/monitor-assets/live-video.js";
// 全要素楼层（墙体块/幕墙/玻璃/门/楼梯/家具）的几何由共享模块建，
// 和 t1-5f-plan-3d、multi-building-plan-3d 两个 viewer 用的是同一份代码。
// 相机点位和房间名不走它——本页的点位要能点开实时流，得用本页的 cameraMarker。
import {
  PLAN_SCENE_SCHEMA,
  PLAN_LAYERS,
  PLAN_COLORS,
  LINEWORK_SCHEMA,
  buildPlanSceneLayers,
} from "../../_shared/plan-scene-3d.js";
// 人工修正（墙线/房间名）。产生修正的是核查页的墙线编辑器，本页负责消费；
// 两边共用 _shared/manual-edits.js 这一份实现，避免"那边改好了、这边没变"。
import {
  scopeChain, loadEditsChain, loadEdits, normalizeEdits, isEmptyEdits, wallSourcePreference,
  applyWallEdits, applyLabelEdits, applyCameraEdits, loadEditedMass,
  sceneMapperFrom, applyMarkEdits, MARK_STYLE,
} from "../../_shared/manual-edits.js";
// 地下车库的外形：整张地坪漆竣工图按 CAD 可见性渲染出来的那一份。
// ★ 唯一实现在 _shared/full3d-scene.js，独立核查页 research/d-marking-3d/ 用的是同一份。
import {
  buildFull3dScene,
  buildFull3dSceneAsync,
  full3dFootprintShapes,
  pulseLobbyMaterials,
  FULL3D_SCHEMA,
  LOBBY_STYLE,
} from "../../_shared/full3d-scene.js";
// 楼层内的标注编辑（房间名增删改移 + 选墙删除）。写的是同一份 _edits/<scope>.json，
// 所以核查页那个墙线编辑器和这里改的是同一份东西。
import {
  initFloorEdit, setFloorEditAvailable, isEditing as isFloorEditing, isPlacingCamera,
  annotateCamera as annotateCameraInEdit, confirmLeaveFloorEdit,
  addLabelAtScenePoint, pickMark,
} from "./floor-edit.js";

// 视角：等轴测鸟瞰。相机方向与水平面约成 38°，比原先接近正俯视的
// 10-15° 更能表达楼体高度和楼层炸开层次；仍为正交投影，保持平面比例。
const VIEW_CONFIG = {
  rotate: true,
  groundOpacity: 0.12,
  buildingScaleY: 1.0,
  surface: {
    camera: [300, 300, 330],
    target: [45, 0, 0],
    viewSpan: 470,
  },
  // 车库单层跨度可达 380m（比楼栋大一个量级）。
  // ★ 2026-09-01 三层改成**真正的垂直堆叠**之后，俯角必须压低：
  //   原来 (340,330,380) 的仰角约 35°，三层上下对齐后从那个角度看是糊成一坨的
  //   （层距 68 m 在 380 m 跨度上只占屏幕很小一段）。压到约 18° 才能看出
  //   "三块板一层压一层"，这也是分层轴测图的常规画法。
  underground: {
    camera: [300, 165, 430],
    target: [0, -68, 0],
    viewSpan: 640,
  },
};

const BUILDING_COLORS = {
  B1: 0x6de1ff,
  B2: 0x8ca7ff,
  B5: 0x62e2d0,
  B8: 0x76efca,
  B9: 0xffd47a,
};

const app = document.querySelector("#app");
const canvas = document.querySelector("#campus-canvas");
const pageHeading = document.querySelector(".topbar h1");
const detailTitle = document.querySelector("#detail-title");
// 2026-09-07：描述文字随右下角卡片一起删了（用户："这个卡片也全部删除"）。
// 这里给个空壳而不是逐处加判空：全文有十几处 `detailDescription.textContent = …`，
// 每处加 `?.` 只是把同一件事写十几遍，而且漏一处就是运行时报错。
const detailDescription = document.querySelector("#detail-description")
  || { textContent: "", style: {}, classList: { add() {}, remove() {}, toggle() {} } };
const floorActions = document.querySelector("#floor-actions");

/* ── 右下角信息面板的折叠（2026-09-06）──────────────────────────
   用户：「楼栋选择要可以折叠，而且设计小一点，不要遮挡 3D 模型」。
   折叠只藏内容、留标题条 —— 全隐藏的话用户会找不回来（画布上没有别的入口）。 */
// 2026-09-07：右下角浮动卡片改成左侧边栏，折叠逻辑照搬过来。
const detailPanel = document.querySelector("#side-rail");
const detailCollapseBtn = document.querySelector("#sr-collapse");
const DETAIL_COLLAPSE_KEY = "campus3d.sideRailCollapsed";

function setDetailCollapsed(on, remember = true) {
  if (!detailPanel) return;
  if (on) detailPanel.dataset.collapsed = "on";
  else delete detailPanel.dataset.collapsed;
  detailCollapseBtn?.setAttribute("aria-expanded", String(!on));
  detailCollapseBtn?.setAttribute("title", on ? "展开左侧栏" : "收起左侧栏");
  if (detailCollapseBtn) detailCollapseBtn.textContent = on ? "⟩" : "⟨";
  if (remember) {
    try { localStorage.setItem(DETAIL_COLLAPSE_KEY, on ? "1" : "0"); } catch { /* 隐私模式 */ }
  }
}

detailCollapseBtn?.addEventListener("click", () => {
  if (!detailPanel) return;
  setDetailCollapsed(detailPanel.dataset.collapsed !== "on");
});

/* ============================================================
   侧栏拖宽（2026-09-15）
   ------------------------------------------------------------
   用户：「目前左侧栏很窄，很难操作和看，最好可以手动调节」。
   208px 下相机名录一条要折三行，确实难读。

   ★ 关键约束：**侧栏是浮在画布上的**（`.side-rail` 是 absolute，
     而 `.canvas-stage` 的 left 是 0），所以拖宽它**不会**让 canvas 变小，
     `ResizeObserver(resize).observe(canvas)` 一声不吭 —— 相机 aspect、
     renderer 尺寸、取景全都不动，结果就是**模型被盖在侧栏底下且毫无征兆**。

   解法不是"拖完手动 resize 一次"，而是让画布真的让位。但又不能直接
   `left: var(--rail-w)` —— 那会改掉现在的默认观感（默认 208px 时 3D 是铺满的，
   CLAUDE.md 那条"收起后 3D 全屏"说的就是这个）。
   所以只让出**超过默认宽度的那部分**：
     默认 208px → --rail-push: 0   画布从 0 开始，和改之前一模一样
     拖到 400px → --rail-push: 192px 画布真的被推开，ResizeObserver 自动跟上
   ============================================================ */
const RAIL_WIDTH_KEY = "campus3d.sideRailWidth";
const RAIL_DEFAULT_PX = 250;
const RAIL_MIN_PX = 190;
const RAIL_MAX_PX = 460;

function applyRailWidth(px, remember = true) {
  const max = Math.min(RAIL_MAX_PX, Math.round(window.innerWidth * 0.42));
  const w = Math.max(RAIL_MIN_PX, Math.min(max, Math.round(px)));
  app.style.setProperty("--rail-w", `${w}px`);
  app.style.setProperty("--rail-push", `${Math.max(0, w - RAIL_DEFAULT_PX)}px`);
  // 窄到放不下两个并列按钮就改成上下排（CSS 里按这个属性切）
  if (detailPanel) {
    if (w < 215) detailPanel.dataset.narrow = "on";
    else delete detailPanel.dataset.narrow;
  }
  if (remember) {
    try { localStorage.setItem(RAIL_WIDTH_KEY, String(w)); } catch { /* 隐私模式 */ }
  }
  return w;
}

(function initRailResize() {
  const handle = document.querySelector("#sr-resize");
  try {
    const saved = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (Number.isFinite(saved) && saved > 0) applyRailWidth(saved, false);
    else applyRailWidth(RAIL_DEFAULT_PX, false);
  } catch { applyRailWidth(RAIL_DEFAULT_PX, false); }
  if (!handle || !detailPanel) return;

  let startX = 0;
  let startW = RAIL_DEFAULT_PX;

  const onMove = (event) => {
    applyRailWidth(startW + (event.clientX - startX));
  };
  const onUp = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    delete handle.dataset.dragging;
    delete app.dataset.railResizing;
  };
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();          // 别让它顺手开始选中页面文字
    startX = event.clientX;
    startW = detailPanel.getBoundingClientRect().width;
    handle.dataset.dragging = "on";
    app.dataset.railResizing = "on";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
  handle.addEventListener("dblclick", () => applyRailWidth(RAIL_DEFAULT_PX));
  // 窗口变小后原来的宽度可能超过 42% 上限，重夹一次
  window.addEventListener("resize", () => {
    applyRailWidth(detailPanel.getBoundingClientRect().width, false);
  });
})();

try {
  if (localStorage.getItem(DETAIL_COLLAPSE_KEY) === "1") setDetailCollapsed(true, false);
} catch { /* 隐私模式 */ }
const clearFocusButton = document.querySelector("#clear-focus");
const sceneSummary = document.querySelector("#scene-summary");
const spaceModeButtons = document.querySelectorAll("[data-space-mode]");
const hoverCard = document.querySelector("#hover-card");
const toast = document.querySelector("#toast");
const loading = document.querySelector("#loading");

let sceneData;
let spaceMode = "surface";
let viewMode = "campus";
/**
 * 当前视图态同时写到 `#app` 的 data 属性上（2026-09-13）。
 *
 * 有些边栏内容只属于**首页**：播放插件下载、登录态那一排（谁在用 / 用户管理 /
 * 退出）。用户：「左侧的播放插件下载只可以在首页进行下载，管理员用户退出这里也是」。
 * 进了楼层就该只剩这一层的事，装插件和退登录都不是这时候要做的。
 *
 * 用 data 属性而不是逐处 `el.hidden = ...`：视图态有四个入口（园区/楼栋/
 * 楼层/地下单层），逐处改就是四处都得记得改，漏一处就漏一个态。
 */
function setViewMode(mode) {
  viewMode = mode;
  app.dataset.viewMode = mode;
}
setViewMode(viewMode);
let focusedId = null;
let activeFloor = null;
let activeBuildingId = null;
let hoveredObject = null;
let floorHoverBuildingId = null;
let lastCameraRequest = null;
let toastTimer = 0;
let desiredCameraPosition = new THREE.Vector3();
let desiredTarget = new THREE.Vector3();
// 程序化取景动画是否仍在接管相机。为 false 时相机完全交给 OrbitControls，
// 否则每帧的 lerp 会把用户的旋转/平移/缩放拉回取景位，表现为"完全不能操作"。
let cameraMotionActive = false;
let cameraMotionElapsed = 0;

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2(4, 4);
const pickables = [];
const buildingGroups = new Map();
const undergroundGroups = new Map();
const floorMeshesByBuilding = new Map();
const floorSceneCache = new Map();
const floorDetailGroups = new Map();

function buildingFloors(building) {
  return building.floors_list ?? (building.id === "B1" ? sceneData.t1_floors : []);
}

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x07111e, 0.0013);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: "high-performance",
  // ★ 对数深度缓冲（2026-09-02，用户实拍「它会闪烁」）。
  //   地下单层态换成透视相机后，near=0.2 / far=6000 的 24 位深度在 420 m 处
  //   分辨率只剩 ~5 cm，而地面填充离楼板只有 1.4 cm，两者互相抢深度就是闪烁。
  //   实测：相机挪 2 cm，21.6% 的非黑像素变了色（正常应接近 0）。
  //   对数深度把分辨率摊平到 ~0.2 mm。四个渲染文件里没有自定义 ShaderMaterial，
  //   所以可以整机打开。别用 polygonOffset —— 见 _shared/full3d-scene.js 文件头。
  logarithmicDepthBuffer: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

/* ============================================================
   相机组（2026-09-02）
   ------------------------------------------------------------
   用户：「（独立核查页的）渲染方式、旋转平移也这里完全一样，这里的交互效果
   能感觉到很好，建议把这个搬到咱们的系统中」。

   差别的根子是**相机类型**：本页原来是正交相机，独立页是透视相机。
   用户说的"透视关系好"就是这个。

   ★ 2026-09-13 **全站换成透视**。用户看 5号楼 2F：「这根本不是正常的 3D
     透视关系」。正交投影没有灭点 —— 平行线永远平行、楼板远边和近边一样长、
     远处的墙和近处的墙一样高，园区和楼层都读成等轴测工程图而不是 3D 空间。
     原来只有地下单层是透视的（2026-09-02 那次），现在园区总览、楼栋态、
     地上楼层、地下总览全部走 `perspCamera`。
     **正交并没有从系统里消失**：CAD 俯视（`topCamera`）仍是正射，
     那个视图要的就是"看图纸"，有透视反而量不准。

   `camera` / `controls` 是 let：射线拾取、房间名投影、点位图标缩放都读这两个
   变量，切组之后自动跟着走，不用每处改。
   ============================================================ */
const perspCamera = new THREE.PerspectiveCamera(50, 1, 0.2, 6000);
let camera = perspCamera;
const perspControls = new OrbitControls(perspCamera, canvas);
let controls = perspControls;
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = true;
controls.maxPolarAngle = Math.PI / 2 - 0.01;      // 不钻到楼板底下
// 距离包络取代了原来的 zoom 包络。**必须完整覆盖所有取景函数算出来的距离**
// （楼层最近 ≈40 m、地下总览最远 ≈700 m），否则 OrbitControls.update() 每帧
// 把距离钳在边界、取景动画每帧又把它推向界外，滚轮净效果为零（正交时代
// 楼层态曾因此完全锁死）。除覆盖外还要留手动余量：贴边等于"进了楼层没得放大"。
controls.minDistance = 6;
controls.maxDistance = 4000;
controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
controls.touches.ONE = THREE.TOUCH.ROTATE;
controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
// 用户一接管就立刻停掉取景动画，不等它自己收敛。
controls.addEventListener("start", () => {
  cameraMotionActive = false;
});
// CAD 俯视：正交、只平移（独立页的 ctlO）。和本页的主正交相机分开，
// 免得它的 zoom 包络 / 取景动画掺进来。
const topCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 6000);
const topControls = new OrbitControls(topCamera, canvas);
topControls.enableRotate = false;
topControls.screenSpacePanning = true;
topControls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
topControls.enabled = false;
topControls.addEventListener("start", () => { cameraMotionActive = false; });

/** 当前地下单层的取景框：{center: Vector3, span: m}，三个视角按钮都从它算。 */
let undergroundFrame = null;
let undergroundView = "iso";

function useCameraRig(cam, ctl) {
  perspControls.enabled = ctl === perspControls;
  topControls.enabled = ctl === topControls;
  camera = cam;
  controls = ctl;
  cameraMotionActive = false;       // 切组等于用户接管，取景动画不许再拉
  if (ctl !== topControls) setNavMode(navMode);   // 旋转/平移模式同步到新控制器
  resize();
  syncUndergroundViewButtons();
}

function undergroundViewIso() {
  if (!undergroundFrame) return;
  const { center: c, span } = undergroundFrame;
  useCameraRig(perspCamera, perspControls);
  const d = span * 1.0;                                  // 与独立页 viewIso 同比例
  perspCamera.position.set(c.x + d * 0.55, c.y + d * 0.75, c.z + d * 0.6);
  perspCamera.up.set(0, 1, 0);
  perspControls.target.copy(c);
  perspControls.update();
  undergroundView = "iso";
  syncUndergroundViewButtons();
}

function undergroundViewEye() {
  if (!undergroundFrame) return;
  const { center: c } = undergroundFrame;
  useCameraRig(perspCamera, perspControls);
  perspCamera.position.set(c.x, c.y + 1.7, c.z + 40);
  perspCamera.up.set(0, 1, 0);
  perspControls.target.set(c.x, c.y + 1.5, c.z);
  perspControls.update();
  undergroundView = "eye";
  syncUndergroundViewButtons();
}

function undergroundViewTop() {
  if (!undergroundFrame) return;
  const { center: c, span } = undergroundFrame;
  useCameraRig(topCamera, topControls);
  topCamera.userData.half = span * 0.55;
  topCamera.zoom = 1;
  topCamera.position.set(c.x, c.y + 800, c.z);
  topCamera.up.set(0, 0, -1);                            // 屏幕上方 = 图纸北
  topCamera.lookAt(c.x, c.y, c.z);
  topControls.target.set(c.x, c.y, c.z);
  resize();
  topControls.update();
  undergroundView = "top";
  syncUndergroundViewButtons();
}

function syncUndergroundViewButtons() {
  document.querySelectorAll("[data-ug-view]").forEach((b) => {
    // 按钮已删（2026-09-07），这里对空集合遍历，留着不碍事
    b.classList.toggle("active", b.dataset.ugView === undergroundView);
  });
}

/**
 * 只算**看得见的**东西的包围盒。
 * ★ `Box3.setFromObject` 不管 visible，隐藏的图框层（图幅边框 + 标题栏，比车库
 *   大一圈）也会被算进去 —— 实测取景框跨度 459 m 而车库只有 380 m，镜头
 *   整个偏向东侧，楼板从右边裁掉一截。
 */
function visibleBox3(root) {
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  root.updateWorldMatrix(true, true);
  root.traverse((obj) => {
    if (!obj.visible) return;
    if (!obj.geometry) return;
    // 祖先链里有隐藏的也不算
    for (let p = obj.parent; p; p = p.parent) if (!p.visible) return;
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    if (!obj.geometry.boundingBox) return;
    tmp.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
    box.union(tmp);
  });
  return box;
}

/** 从地下单层的实际包围盒取景（透视），替代正交那套 zoom 计算。 */
function frameUndergroundFloorPersp(detailGroup) {
  const box = visibleBox3(detailGroup);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  // ★ 楼层进入单层态后还会**动**：渲染循环把 floorDetailGroups 的 position.y
  //   往 userData.targetY（=0）缓动，而此刻它还停在堆叠位（B3 是 -68）。
  //   按当前位置取景，相机会瞄着楼板将要离开的那个高度，楼板漂到屏幕上半截。
  //   所以取景要按它**落定后**的高度算。踩过：2026-09-02 实拍 target y=-68，
  //   楼板实际在 y≈0。
  const restY = Number.isFinite(detailGroup.userData?.targetY)
    ? detailGroup.userData.targetY : detailGroup.position.y;
  center.y = box.min.y + (restY - detailGroup.position.y);   // 绕楼板面转，不绕半空
  undergroundFrame = { center, span: Math.max(size.x, size.z, 40) };
  undergroundViewIso();
}

/* ============================================================
   显式导航模式：旋转 / 平移 互斥（CLAUDE.md §6.7）。
   右键平移本来就一直可用，但只用左键拖的人会认为"只能旋转"。这里把平移
   提成一等模式：左键即平移，触屏单指也跟着切，两者不会同时生效。
   注意平移改的是 controls.target，而取景动画每帧 lerp target —— 所以
   切模式和拖动时都必须确保 cameraMotionActive 已经让位，否则一松手就被拉回。
   ============================================================ */
let navMode = "orbit";
const navModeButtons = document.querySelectorAll("[data-nav-mode]");
const hintDrag = document.querySelector("#hint-drag");

function setNavMode(mode) {
  navMode = mode === "pan" ? "pan" : "orbit";
  const panning = navMode === "pan";
  controls.mouseButtons.LEFT = panning ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  controls.touches.ONE = panning ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  // 互斥：进平移模式就关掉旋转，避免右键/惯性把视角同时转走。
  controls.enableRotate = !panning && VIEW_CONFIG.rotate;
  controls.enablePan = true;
  // 切模式等于用户接管，取景动画必须立即让位。
  cameraMotionActive = false;
  navModeButtons.forEach((button) => {
    const active = button.dataset.navMode === navMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  if (hintDrag) hintDrag.textContent = panning ? "左键平移" : "左键旋转";
  canvas.style.cursor = panning ? "grab" : "";
}

navModeButtons.forEach((button) => {
  button.addEventListener("click", () => setNavMode(button.dataset.navMode));
});
// 平移模式下拖动给出抓手反馈，否则和旋转模式在视觉上分不出来。
canvas.addEventListener("pointerdown", () => {
  if (navMode === "pan") canvas.style.cursor = "grabbing";
});
addEventListener("pointerup", () => {
  if (navMode === "pan") canvas.style.cursor = "grab";
});

const hemisphere = new THREE.HemisphereLight(0xa9e7ff, 0x07101c, 2.1);
scene.add(hemisphere);
const keyLight = new THREE.DirectionalLight(0xdff8ff, 3.4);
keyLight.position.set(-160, 300, 210);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -260;
keyLight.shadow.camera.right = 260;
keyLight.shadow.camera.top = 260;
keyLight.shadow.camera.bottom = -260;
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x5e8cff, 1.5);
rimLight.position.set(220, 120, -240);
scene.add(rimLight);

const environmentRoot = new THREE.Group();
environmentRoot.name = "environment-root";
scene.add(environmentRoot);
const surfaceRoot = new THREE.Group();
surfaceRoot.name = "surface-buildings";
scene.add(surfaceRoot);
const siteDetailRoot = new THREE.Group();
siteDetailRoot.name = "surface-site-details";
surfaceRoot.add(siteDetailRoot);
const outdoorCameraRoot = new THREE.Group();
outdoorCameraRoot.name = "verified-outdoor-cameras";
surfaceRoot.add(outdoorCameraRoot);
const undergroundRoot = new THREE.Group();
undergroundRoot.name = "underground-layers";
scene.add(undergroundRoot);
const floorDetailRoot = new THREE.Group();
floorDetailRoot.name = "inline-floor-details";
floorDetailRoot.visible = false;
scene.add(floorDetailRoot);

const groundMaterial = new THREE.MeshStandardMaterial({
  color: 0x0d2b43,
  transparent: true,
  opacity: 0.18,
  roughness: 0.88,
  metalness: 0.08,
  depthWrite: false,
});
const ground = new THREE.Mesh(new THREE.PlaneGeometry(390, 246), groundMaterial);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.55;
ground.receiveShadow = true;
environmentRoot.add(ground);

const grid = new THREE.GridHelper(420, 42, 0x245474, 0x14344d);
grid.position.y = -0.45;
grid.material.transparent = true;
grid.material.opacity = 0.22;
environmentRoot.add(grid);
// 地下模式下网格纯属噪声：三层板本身就在不同高度，网格穿过板面反而搅乱层次。
// 用户 2026-09-01 明确要求去掉。切回地上园区时再打开。
function setGridVisible(on) { grid.visible = on; }

function polygonShape(points) {
  const shape = new THREE.Shape();
  points.forEach(([x, z], index) => {
    // ExtrudeGeometry 在 XY 平面构形；旋转后 localY = -worldZ。
    if (index === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  return shape;
}

function extrudedMesh(points, height, color, options = {}) {
  const geometry = new THREE.ExtrudeGeometry(polygonShape(points), {
    depth: height,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    color,
    transparent: true,
    opacity: options.opacity ?? 0.82,
    roughness: options.roughness ?? 0.48,
    metalness: options.metalness ?? 0.16,
    depthWrite: options.depthWrite ?? true,
  });
  material.userData.baseOpacity = material.opacity;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry, 25),
    new THREE.LineBasicMaterial({
      color: options.edgeColor ?? color,
      transparent: true,
      opacity: options.edgeOpacity ?? 0.72,
    }),
  );
  edges.material.userData.baseOpacity = edges.material.opacity;
  edges.raycast = () => {};
  mesh.add(edges);
  return mesh;
}

function centroid(points) {
  const total = points.reduce(
    (acc, [x, z]) => {
      acc.x += x;
      acc.z += z;
      return acc;
    },
    { x: 0, z: 0 },
  );
  return { x: total.x / points.length, z: total.z / points.length };
}

function textSprite(text, accent = "#dff7ff", scale = 1) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const labelCanvas = document.createElement("canvas");
  labelCanvas.width = 512 * ratio;
  labelCanvas.height = 128 * ratio;
  const context = labelCanvas.getContext("2d");
  context.scale(ratio, ratio);
  context.fillStyle = "rgba(5, 18, 31, .86)";
  context.strokeStyle = "rgba(129, 211, 255, .28)";
  context.lineWidth = 2;
  roundedRect(context, 6, 8, 244, 46, 12);
  context.fill();
  context.stroke();
  context.fillStyle = accent;
  context.font = '600 22px "Microsoft YaHei UI", sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, 128, 31);
  const texture = new THREE.CanvasTexture(labelCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    opacity: 0.95,
  });
  material.userData.baseOpacity = 0.95;
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(42 * scale, 10.5 * scale, 1);
  sprite.renderOrder = 20;
  sprite.raycast = () => {};
  return sprite;
}

function roundedRect(context, x, y, width, height, radius) {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
}

function registerPickable(mesh, userData) {
  mesh.userData = { ...mesh.userData, ...userData };
  pickables.push(mesh);
}

/** 反登记。编辑模式那个临时拾取代理退出时要摘干净，不然会留成幽灵拾取目标。 */
function unregisterPickable(mesh) {
  const at = pickables.indexOf(mesh);
  if (at >= 0) pickables.splice(at, 1);
}

const SITE_DETAIL_STYLES = {
  roads: { color: 0x4f82a6, opacity: 0.62, y: 0.012 },
  parking: { color: 0x708da0, opacity: 0.46, y: 0.018 },
  greenery: { color: 0x46a879, opacity: 0.5, y: 0.022 },
  paving: { color: 0x385d73, opacity: 0.3, y: 0.026 },
  entrances: { color: 0xffc761, opacity: 0.62, y: 0.032 },
};

function addSiteDetails(details) {
  details.line_groups.forEach((lineGroup) => {
    const style = SITE_DETAIL_STYLES[lineGroup.role];
    const positions = [];
    lineGroup.lines_scene_m.forEach(([start, end]) => {
      positions.push(start[0], style.y, start[1], end[0], style.y, end[1]);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const material = new THREE.LineBasicMaterial({
      color: style.color,
      transparent: true,
      opacity: style.opacity,
      depthWrite: false,
    });
    material.userData.baseOpacity = style.opacity;
    const lines = new THREE.LineSegments(geometry, material);
    lines.name = `site-detail-${lineGroup.role}`;
    lines.userData = { role: lineGroup.role, geometryCount: lineGroup.geometry_count };
    lines.renderOrder = 1;
    siteDetailRoot.add(lines);
  });
}

/* ============================================================
   监控点位标记：全项目唯一真相元
   ------------------------------------------------------------
   室外点位、楼栋楼层 3D、地下车库三条链路必须共用下面这一份 CAMERA_MARKER
   令牌和这一个 cameraMarker() 工厂。
   在此之前是三套各自为政的画法（室外锥体+光环、车库杆+球、楼层小杆+小球），
   同一个摄像机换个场景就换个样子，改一次配色要改三处、漏一处就不一致。
   **要改监控图标只改这里，禁止在别处再画第二套。**
   尺寸唯一由 cameraMarkerScale(跨度) 给出；朝向唯一由安防 CAD 的
   rotation_deg 给出，没有方向数据就保持 0，不编造朝向。
   ============================================================ */
const CAMERA_MARKER = {
  // 颜色语义：绿 = 已核、有国标码、可取流；橙 = 待核 / 无国标码，点了也取不到流。
  online: 0x38e3b1,
  draft: 0xffbf57,
  // 2026-08-24 起改成**屏幕恒定尺寸**的箭头图标（原为 1.75m 长 / 1.24m 粗的锥体
  // + 2m 直径地环 —— 比一张办公桌还大、比人还高，在楼层里盖住家具和墙，
  // 在园区级又互相糊成一团）。现在不管缩放到哪一级都占固定像素：
  // 楼层里不遮挡几何，园区级 94 个室外点位也不再叠成一坨。
  // 图标在屏幕上的高度（CSS 像素）。**运行时可改**，由下面的 CAMERA_SIZE_STEPS
  // 档位写入；updateCameraSprites 每帧读它，所以改完立刻生效，不用重建场景。
  // 2026-09-06 用户：「监控点位的监控有点小」——默认从 21 提到 30，并给出档位。
  screenPx: 30,
  hoverPx: 40,           // 悬停放大到这么大，代替原来的 emissive 高亮
  baseY: 0.16,
  opacity: 0.96,
};

/* ── 点位图标大小档位（2026-09-06）────────────────────────────────
   用户反馈默认 21px 太小。做成档位而不是写死一个更大的数，是因为"多大合适"
   跟用途走：在园区级看全局时大图标会糊成一团（这正是 2026-08-24 从 3D 锥体
   改成屏幕恒定 21px 的原因），而进到某一层挨个点相机时又嫌小。
   ★ 只改**屏幕像素**，不动世界尺寸 —— 图标依旧不随缩放变大变小，
     也依旧不会遮挡楼层几何的空间关系。 */
const CAMERA_SIZE_STEPS = [
  { key: "s", label: "小", px: 21, hover: 28 },   // 2026-08-24~09-06 的原值
  { key: "m", label: "中", px: 30, hover: 40 },   // 现默认
  { key: "l", label: "大", px: 42, hover: 54 },
  { key: "xl", label: "特大", px: 56, hover: 70 },
];
const CAMERA_SIZE_KEY = "campus3d.cameraMarkerSize";

function applyCameraMarkerSize(key) {
  const step = CAMERA_SIZE_STEPS.find((s) => s.key === key) ?? CAMERA_SIZE_STEPS[1];
  CAMERA_MARKER.screenPx = step.px;
  CAMERA_MARKER.hoverPx = step.hover;
  try { localStorage.setItem(CAMERA_SIZE_KEY, step.key); } catch { /* 隐私模式 */ }
  return step;
}

/* ── 登录态（2026-09-06）────────────────────────────────────────
   页面能打开就说明已经登录（服务端 before_request 会把没登录的转去 /login），
   这里只做三件事：显示是谁、给管理员一个入口、给所有人一个退出。

   ★ 可见范围由**服务端**裁剪后随 campus_scene 一起下发（无权的层
     availability="denied"），前端不自己算权限、也不缓存权限 —— 免得出现
     "界面显示能看、点了 403" 或者反过来的分叉。 */
async function initSessionBar() {
  const bar = document.querySelector("#session-bar");
  if (!bar) return;
  let info = null;
  try {
    info = await fetch("/api/auth/session", { cache: "no-store" }).then((r) => r.json());
  } catch (error) {
    return;                       // 拿不到就不显示，别把整页拖挂
  }
  if (!info?.authenticated) {
    location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
    return;
  }
  if (info.interview) {
    app.dataset.interview = "yes";
    document.querySelector(".eyebrow").textContent = "面试演示 · 示例点位，未连接视频平台";
  }
  bar.hidden = false;
  const who = document.querySelector("#session-user");
  who.textContent = info.display || info.username;
  who.title = info.role === "admin"
    ? "管理员：可见全部楼栋楼层"
    : `可见 ${info.scopes.length} 个楼层/区域`;
  const adminLink = document.querySelector("#session-admin");
  adminLink.hidden = info.role !== "admin";
  // 标注编辑那边据此说清楚"这次保存会不会同时更新交付版"：
  // 管理员存 = 在更新最初版本，普通用户存只动当前版本（见 serve_live 的 POST 处理）。
  app.dataset.role = info.role || "viewer";
  // 「添加相机点位」是一条可单独授予的能力（2026-09-15 用户要求），不等于角色。
  // ⚠ 这里只管**露不露那块 UI**；真闸门在 /api/camera-catalog 和保存那一侧，
  //   前端隐藏按钮从来挡不住任何人。
  app.dataset.canAddCamera = info.perms?.add_camera ? "yes" : "no";
  adminLink.addEventListener("click", () => location.assign("/admin"));
  document.querySelector("#session-logout").addEventListener("click", async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    location.assign("/login");
  });
}

/**
 * 点位图标大小。**2026-09-07 起固定为"中"(30px)，顶栏不再给下拉**
 * （用户："点位就选择中固定下来不用再有选项了"）。
 *
 * 档位机制（CAMERA_SIZE_STEPS）**保留**：要整体调大调小改这里传的 key 就行，
 * 比回头重做一套档位便宜。localStorage 里可能还留着上次选的档，**忽略它** ——
 * 否则之前选过"特大"的人会发现"固定成中"对他不生效。
 */
function initCameraSizeControl() {
  applyCameraMarkerSize("m");
}

/**
 * 点位图标贴图，按 `颜色+有无朝向` 缓存 —— 每个点位单独生成一张会做出上百张一样的纹理。
 *
 * ★ **没有朝向数据的点位不画箭头。** 画了就是编造方向：贴图里的箭头默认指向屏幕正上方，
 *   于是一整层的点位会整齐地朝同一个方向，看着像"都朝北"，其实是"我们不知道"。
 *   2026-08-24 用户就是这么发现地下车库的：「地下监控没有方向，都是一个方向」。
 *   根因是数据链路漏抄了 `rotation_deg`（见 build_parking_scene.py），
 *   但**即使补好了，B4 那 117 台在源图里本来就没有转角**，所以这条渲染规则要长期成立。
 *   与红线「没有真实编号宁可留空」同一个道理：缺失要看得出来是缺失。
 */
const _camTexCache = new Map();
function cameraArrowTexture(color, hasDirection = true, calibrated = false) {
  const key = `${color}|${hasDirection ? "dir" : "nodir"}|${calibrated ? "cal" : "raw"}`;
  if (_camTexCache.has(key)) return _camTexCache.get(key);
  const S = 128;
  const cv = document.createElement("canvas");
  cv.width = cv.height = S;
  const c = cv.getContext("2d");
  const hex = "#" + color.toString(16).padStart(6, "0");
  c.translate(S / 2, S / 2);
  c.beginPath();                       // 底盘（点位所在处）
  c.arc(0, 6, 30, 0, Math.PI * 2);
  c.fillStyle = "rgba(6,18,30,.72)";
  c.fill();
  c.lineWidth = 6;
  c.strokeStyle = hex;
  c.stroke();
  if (hasDirection) {
    c.beginPath();                     // 朝向箭头，贴图里默认指向屏幕正上方
    c.moveTo(0, -52);
    c.lineTo(26, -6);
    c.lineTo(0, -18);
    c.lineTo(-26, -6);
    c.closePath();
    c.fillStyle = hex;
    c.fill();
  }
  c.beginPath();
  c.arc(0, 6, hasDirection ? 9 : 12, 0, Math.PI * 2);   // 无朝向时中心点画大一点，不然太空
  c.fillStyle = hex;
  c.fill();
  // 人工校准过的点位画一圈白虚线。**位置被人改过必须看得出来** ——
  // 同一个红线："缺失要看得出来是缺失"，这里是"人改过要看得出来是人改的"，
  // 否则下一个人无从判断图上这个点是图纸原文还是有人挪过。
  if (calibrated) {
    // 线宽和虚线段长按**最小档（21px）仍看得出是虚线**来定：贴图 128px 画到
    // 21px 上是 1:6，5px 的线只剩 0.8px、7px 的段只剩 1.2px —— 实拍下就是
    // 一圈灰边，看不出"虚"。放到 9px / 12px 段后小档也认得出。
    c.beginPath();
    c.setLineDash([12, 9]);
    c.arc(0, 6, 44, 0, Math.PI * 2);
    c.lineWidth = 9;
    c.strokeStyle = "rgba(255,255,255,.95)";
    c.stroke();
    c.setLineDash([]);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  // ★ 这张贴图**跨楼层共享**（按颜色缓存，全项目只有绿/橙两张）。
  //   `规则-前端与3D.md §8` 的释放前提是"各工厂每个 mesh 自建纹理、不共享"，
  //   这里破了那个前提，所以必须打标记让 disposeObject3D() 跳过它。
  //   不打标记的后果实测：逛满 7 层触发 LRU 淘汰时 `gpu.textures` 从 9 掉到 8，
  //   共享贴图被 dispose。视觉上不坏（three 下一帧会从画布重传，自愈），
  //   但每淘汰一层就白传一次；而且一旦将来画布被回收就会真的变白块。
  tex.userData.shared = true;
  _camTexCache.set(key, tex);
  return tex;
}

// 所有在场的点位图标。每帧要重算世界尺寸才能保持"屏幕上恒定像素"
// （sizeAttenuation=false 只在透视相机下由 three 代劳，这里两种相机都要自己算，
// 因为 CAD 俯视那台是正交的），并把世界朝向投影成屏幕角度。
// disposeObject3D() 负责摘除。
const cameraSprites = new Set();

/**
 * @param {object} item      点位数据（需要 scene[]，可选 gb / draft / rotation_deg）
 * @param {string} kind      拾取语义：outdoor-camera / floor-camera / parking-camera
 * @param {number} scale     显示尺寸，来自 cameraMarkerScale()
 * @param {number} offsetX/offsetZ  展示坐标到居中坐标的平移（车库用）
 * @param {object} context   附加到 cameraData 的上下文（floorId / floorLabel）
 */
function cameraMarker(item, { kind, scale = 1, offsetX = 0, offsetZ = 0, context = {} }) {
  const playable = Boolean(item.gb) && !item.draft && !item.demo;
  const color = playable ? CAMERA_MARKER.online : CAMERA_MARKER.draft;

  // 朝向可能是 rotation_deg（安防图块转角，地上楼层与地下都用它）或旧场景的 rotation_rad。
  // **两个都没有 = 我们不知道这台朝哪**，画成无箭头的圆点，不拿默认 0 冒充"朝北"。
  const rotDeg = item.rotation_deg != null
    ? Number(item.rotation_deg)
    : (item.rotation_rad != null ? THREE.MathUtils.radToDeg(Number(item.rotation_rad)) : null);
  const hasDirection = Number.isFinite(rotDeg);

  const material = new THREE.SpriteMaterial({
    map: cameraArrowTexture(color, hasDirection, Boolean(item.manual_calibrated)),
    transparent: true,
    opacity: CAMERA_MARKER.opacity,
    depthTest: false,     // 点位永远可见：埋在墙里/家具后的相机也要能点到
    depthWrite: false,
  });
  material.userData.baseOpacity = CAMERA_MARKER.opacity;

  const sprite = new THREE.Sprite(material);
  sprite.position.set(
    item.scene[0] - offsetX,
    CAMERA_MARKER.baseY + 0.9 * scale,   // 悬空：抬离地面，别贴在楼板上
    item.scene[1] - offsetZ,
  );
  sprite.renderOrder = 24;
  // 朝向以世界方向存着，屏幕角度每帧算（正交相机下这个映射是全局线性的，
  // 但每个点位方向不同，还是得逐个投影）。无朝向的点位贴图里没有箭头，
  // 这里的 dir 只是个占位（转它也看不出来），但仍要有值，免得 updateCameraSprites 取空。
  const rad = THREE.MathUtils.degToRad(-(hasDirection ? rotDeg : 0));
  sprite.userData.dir = new THREE.Vector3(Math.sin(rad), 0, Math.cos(rad));
  sprite.userData.hasDirection = hasDirection;
  sprite.userData.isCameraSprite = true;
  // 点位校准要把"场景坐标"写回图标位置，而地下那条链路的图标是**减过中心偏移**的
  // （offsetX/offsetZ）。不把偏移记在图标上，校准时按未减偏移的坐标一放，
  // 地下的点位会整体飞到几百米外。
  sprite.userData.sceneOffset = [offsetX, offsetZ];
  sprite.userData.cameraKey = item.gb || item.id || item.place || null;
  registerPickable(sprite, { kind, cameraData: { ...item, ...context } });
  cameraSprites.add(sprite);
  return sprite;
}

const _cs = new THREE.Vector3();
const _cs2 = new THREE.Vector3();

/**
 * 每帧把点位图标压回固定屏幕尺寸，并把世界朝向投影成屏幕转角。
 *
 * 正交相机下 three 的 `sizeAttenuation:false` 不生效（着色器里那段补偿只在
 * `isPerspectiveMatrix(projectionMatrix)` 为真时执行），所以只能自己按 zoom 反算：
 *   屏幕像素 = 世界高 × zoom × 视口高 / 正交视高
 * 反解出世界高即可。这样拾取用的包围盒也跟着变，点击判定和看到的一致。
 */
/**
 * 这枝上有没有被隐藏的祖先 —— 楼层几何是"建一次缓存复用、进出只切 visible"
 * （见 FLOOR_DETAIL_LRU），所以 cameraSprites 里同时躺着最多 6 层的点位，
 * 其中只有一层真的在画。不判可见性就等于每帧替 5 层看不见的点位白算
 * 一遍 transformDirection + atan2。实测逛 4 层后集合已有 325 个精灵。
 */
function spriteRendered(sp) {
  for (let n = sp; n; n = n.parent) if (!n.visible) return false;
  return true;
}

const _spPos = new THREE.Vector3();

/* ── 方位罗盘（2026-09-06）──────────────────────────────────────
   用户："请你再标出东南西北，图标尽量小一点"。

   ★ 北的方向是**查出来的，不是默认的**。两张室外总图
     （6-esd-停车平面-室外 / 2-secu-安防平面-室外）里各有一个 `windrose`
     风玫瑰图块，插入点相同、**旋转角 0**，块内那个 "N" 字位于块基点的 +Y 方向
     （相对基点 dx=2.1 dy=27.0，即 85.6°）。所以 **CAD +Y = 正北**。
     场景映射是 `scene_z = -(CAD_Y - cy)`，于是场景里 **北 = -Z**。
     （DXF 头部的 `$NORTHDIRECTION` 三张图都是 0.0，那是**默认值**、
      没人改过，不能当证据 —— 风玫瑰块才是。）

   指针方向每帧重算：把世界方向 (0,0,-1) 投到屏幕上量角度。视角一转就跟着转，
   俯视时它指屏幕上方，转到侧面时它也跟着倒过来，不会骗人。 */
const compassRose = document.querySelector("#cp-rose");
const _northWorld = new THREE.Vector3(0, 0, -1);
const _northView = new THREE.Vector3();
let _compassDeg = null;

function updateCompass() {
  if (!compassRose) return;
  // 世界"北" → 相机视空间 → 屏幕方向。正交/透视都适用（只取方向，不取位置）。
  _northView.copy(_northWorld).transformDirection(camera.matrixWorldInverse);
  // 视空间 y 向上、屏幕 y 向下；atan2(x, y) = 从屏幕正上方顺时针量到北。
  const deg = THREE.MathUtils.radToDeg(Math.atan2(_northView.x, _northView.y));
  // 只在真的转了才写 DOM：每帧写 transform 会让这一个元素常驻合成层白跑。
  if (_compassDeg !== null && Math.abs(deg - _compassDeg) < 0.25) return;
  _compassDeg = deg;
  compassRose.setAttribute("transform", `rotate(${deg.toFixed(2)} 22 22)`);
}

/* ── 方位指示（2026-09-14 推倒重做）──────────────────────────────────
   这里原来是**四个平躺在地面上的大字**（注释自称 "2026-09-15 定稿"），摆在
   楼层包围盒外面。用户实拍否掉，报的四条毛病里有三条是同一个根因：

     ①「漂浮在建筑之上」 ← **楼板外面没有地面**。场景里只有那一块楼板，板外
                           是空的。所以"贴地字"一旦推到板外，它贴的不是地、
                           是虚空，必然看着像浮在画面上；而且远侧（北）那块
                           在透视里会投影到屋顶线**上方** —— 正是那张截图。
     ②「很容易出现在墙内」← frameFloorDetail() 取景只留 6% 余量，而字又必须在
                           包围盒外：两个要求在世界坐标里互相矛盾。pad 调小
                           就压进图里，调大就被画布切掉，没有两全的取值。
     ③「字太大」         ← 尺寸 max(size.x,size.z)*0.06*2.4 跟着楼层跨度走，
                           46 m 的楼层上单字高约 6.6 m，比一间办公室还大。
     ④「北是红的」       ← 硬编码 #ff7a7a，四个字里只有它一个特殊。

   ★ 结论：**方位字不能再放进世界坐标**。板外是虚空、板内是墙，没有第三块地方。
     所以除「地面罗盘」那一种以外，全部改成**屏幕空间 DOM**：字号恒定像素
     （不随楼层跨度变形）、位置按投影贴着楼层轮廓算、并且夹在画布安全框内
     （长条楼层上"东""西"被边缘切掉的老问题一并解决）。

   四种可选样式，**点左下角罗盘循环切换**，选择记在 localStorage：

     hug     贴边淡字   四个字贴在楼层投影轮廓外 22px（默认）
     edge    边缘刻度   四个字摊在画布安全框上，带一条发丝刻度线
     ground  地面罗盘   一个半透明小罗盘**画在楼板上**（不是板外），跟到最近的角
     compass 只留罗盘   场景里一个字都不放，方位全交给左下角那个盘

   四个字**同色**（不再有红色的北，用户要求）。北的实证依据没有变，仍是总图
   风玫瑰块坐实的 CAD +Y = 正北 ⇒ 场景 -Z，见上面 updateCompass() 那段注释。

   ⚠ 别再回头试这些（连同本次，已经否掉五种）：
     ✗ 30px 描边大字直接压在 3D 上        "这样的显示样式第一不好看"
     ✗ 深色胶囊摊在画布安全框边上          "这种标法我很不喜欢"（所以 edge 这一版
                                          只有发丝线 + 淡字，没有底板没有胶囊）
     ✗ 字按单一半径摆                      L 形平面上短边那头会插进图里
     ✗ 从中心拉到四方的十字线              线横穿平面，比它指示的方位更碍事
     ✗ 世界坐标里的贴地大字                就是本次删掉的这一版，理由见上 */

/** 北 = 场景 -Z。xz 是单位方向，用来取包围盒那一侧的中点。 */
const ORIENT_DIRS = [
  { t: "北", x: 0, z: -1 },
  { t: "东", x: 1, z: 0 },
  { t: "南", x: 0, z: 1 },
  { t: "西", x: -1, z: 0 },
];
const ORIENT_MODES = [
  { key: "hug", label: "贴边淡字" },
  { key: "edge", label: "边缘刻度" },
  { key: "ground", label: "地面罗盘" },
  { key: "compass", label: "只留罗盘" },
];
const ORIENT_MODE_KEY = "campus3d.orientMode";
const ORIENT_PAD_PX = 22;        // 贴边淡字离楼层投影轮廓多远（量的是**字的中心**）
const ORIENT_EDGE_INSET = 34;    // 边缘刻度的刻度线离画布边多远
const ORIENT_EDGE_GAP = 22;      // 边缘刻度里"字"再往内让多少
const ORIENT_SAFE_PX = 28;       // 任何样式都不许贴到画布边上被切掉
const ORIENT_ROSE_PX = 124;      // 地面罗盘的屏幕直径（世界尺寸每帧折算）

let orientMode = ORIENT_MODES[0].key;
try {
  const savedOrient = localStorage.getItem(ORIENT_MODE_KEY);
  if (savedOrient && ORIENT_MODES.some((m) => m.key === savedOrient)) {
    orientMode = savedOrient;
  }
} catch { /* 隐私模式 */ }

const orientHost = document.querySelector("#orient-marks");
/** 四个方位各一个"字"和一条"刻度线"，位置每帧由 JS 写 transform。 */
const orientMarks = !orientHost ? [] : ORIENT_DIRS.map((d) => {
  const el = document.createElement("b");
  el.className = "om-t";
  el.textContent = d.t;
  el.style.display = "none";
  const tick = document.createElement("i");
  tick.className = "om-tick";
  tick.style.display = "none";
  orientHost.append(el, tick);
  return { d, el, tick };
});
if (orientHost) orientHost.dataset.mode = orientMode;

function setOrientMode(key, announce = true) {
  const mode = ORIENT_MODES.find((m) => m.key === key) ?? ORIENT_MODES[0];
  orientMode = mode.key;
  if (orientHost) orientHost.dataset.mode = mode.key;
  hideOrientMarks();
  disposeOrientRose();            // 换样式先把 3D 那份收掉，免得两种叠着
  try { localStorage.setItem(ORIENT_MODE_KEY, mode.key); } catch { /* 隐私模式 */ }
  if (announce) showToast(`方位标注：${mode.label}`);
  return mode;
}

/** 点罗盘循环换样式。罗盘本身就是方位基准，顺手当开关，不再多加一块常驻 UI。 */
function initOrientControl() {
  setOrientMode(orientMode, false);
  const el = document.querySelector("#compass");
  if (!el) return;
  el.title = "正北（依据总图风玫瑰块，CAD +Y）· 点一下换一种方位标注样式";
  el.addEventListener("click", () => {
    const i = ORIENT_MODES.findIndex((m) => m.key === orientMode);
    setOrientMode(ORIENT_MODES[(i + 1) % ORIENT_MODES.length].key);
  });
}

const _omV = new THREE.Vector3();
const _omP = new THREE.Vector3();
const _omCenter = new THREE.Vector3();
const _omInv = new THREE.Matrix4();
const _omLocalBox = new THREE.Box3();
const _omBox = new THREE.Box3();
const _omA = { x: 0, y: 0 };
const _omB = { x: 0, y: 0 };
let _omFor = null;
let _omKids = -1;
let _omEmpty = true;

/** 当前"正在看的那一组"。★ 只有**进到某一层里面**才标方位：园区总览和地下
 *  三层叠着那个总览都只留罗盘（用户 2026-09-15：「这个页面不需要加这四个方向」）。 */
function orientTargetGroup() {
  if (viewMode !== "floor" && viewMode !== "underground") return null;
  let now = null;
  if (floorDetailRoot.visible) {
    floorDetailGroups.forEach((g) => { if (g.visible) now = g; });
  }
  if (!now && undergroundRoot.visible) now = undergroundRoot;
  return now;
}

function hideOrientMark(m) {
  m.el.style.display = "none";
  m.tick.style.display = "none";
}
function hideOrientMarks() {
  for (const m of orientMarks) hideOrientMark(m);
}

function placeOrientEl(el, x, y, rotDeg) {
  el.style.display = "block";
  el.style.transform =
    `translate(-50%,-50%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`
    + (rotDeg === undefined ? "" : ` rotate(${rotDeg.toFixed(1)}deg)`);
}

/**
 * 画布上**真正看得见**的那块矩形（画布本地像素）。
 *
 * ★ 画布是铺满 stage 的，左边栏和顶栏是**浮在它上面**的不透明面板 —— 按画布
 *   边界摆字，左边那两个会整个躲到边栏后面（实拍：2号楼 4F 的"西""南"消失）。
 *   所以安全框要扣掉边栏（整条竖着的，挡得最狠）和顶栏（`includeTop` 时）。
 *   边栏收起/展开会改宽度，所以每帧现读，不缓存。
 */
const _omRect = { x1: 0, y1: 0, x2: 0, y2: 0 };
function orientSafeRect(includeTop) {
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  _omRect.x1 = ORIENT_SAFE_PX;
  _omRect.y1 = ORIENT_SAFE_PX;
  _omRect.x2 = W - ORIENT_SAFE_PX;
  _omRect.y2 = H - ORIENT_SAFE_PX;
  const base = canvas.getBoundingClientRect();
  const rail = document.querySelector("#side-rail");
  const railBox = rail?.getBoundingClientRect();
  if (railBox?.width) {
    _omRect.x1 = Math.max(_omRect.x1, railBox.right - base.left + 12);
  }
  if (includeTop) {
    const topBox = document.querySelector(".topbar")?.getBoundingClientRect();
    if (topBox?.height) _omRect.y1 = Math.max(_omRect.y1, topBox.bottom - base.top + 10);
  }
  // 面板比画布还宽这种极端窗口下别把矩形翻过来
  if (_omRect.x2 <= _omRect.x1) _omRect.x2 = _omRect.x1 + 1;
  if (_omRect.y2 <= _omRect.y1) _omRect.y2 = _omRect.y1 + 1;
  return _omRect;
}

/** 这个画布坐标点是不是被常驻浮层压着（边栏 / 顶栏 / 右下角操作提示 / 看板）。 */
const ORIENT_BLOCKERS = "#side-rail, .topbar, .interaction-hint, #monitor-board";
function orientPointBlocked(p, pad = 8) {
  const base = canvas.getBoundingClientRect();
  const x = p.x + base.left;
  const y = p.y + base.top;
  for (const el of document.querySelectorAll(ORIENT_BLOCKERS)) {
    if (el.hidden) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (x >= r.left - pad && x <= r.right + pad
        && y >= r.top - pad && y <= r.bottom + pad) {
      return true;
    }
  }
  return false;
}

/** 世界点 → 画布像素。落在视锥外返回 null。 */
function projectToCanvas(v, out) {
  _omV.copy(v).project(camera);
  if (_omV.z < -1 || _omV.z > 1) return null;
  out.x = (_omV.x * 0.5 + 0.5) * canvas.clientWidth;
  out.y = (-_omV.y * 0.5 + 0.5) * canvas.clientHeight;
  return out;
}

/**
 * 每帧更新方位标注。包围盒只在**换了楼层组**时重算一次（地下一层有几万个
 * 对象，逐帧 setFromObject 会把帧率吃掉）；进层那 2 秒组还在做
 * scale 0.78→1 / y 落位的动画，所以存的是**局部**包围盒，每帧乘一次
 * matrixWorld 拿当前世界盒 —— 这两个组只有缩放和平移，乘完是精确的。
 *
 * ⚠ 除了"换了组"，还要盯 `children.length`：地下那条路是
 *   buildFull3dSceneAsync() 分帧往组里塞几何的，组先挂上去、内容后长出来。
 *   只按组的身份判就会拿着**建了一半**的包围盒用一整层（表现是四个字挤在
 *   楼层一角不动）。比一个整数的代价可以忽略。
 */
function updateOrientMarks() {
  const target = orientTargetGroup();
  const kids = target ? target.children.length : -1;
  if (target !== _omFor || kids !== _omKids) {
    const switched = target !== _omFor;
    _omFor = target;
    _omKids = kids;
    _omEmpty = true;
    if (target) {
      target.updateWorldMatrix(true, false);
      _omLocalBox.setFromObject(target);
      if (!_omLocalBox.isEmpty()) {
        _omInv.copy(target.matrixWorld).invert();
        _omLocalBox.applyMatrix4(_omInv);
        _omEmpty = false;
      }
    }
    // 只有**真的换了组**才收摊子。地下分帧建场景时 children 每帧都在涨，
    // 跟着 dispose 会把地面罗盘的贴图逐帧重生成一遍。
    if (switched) {
      hideOrientMarks();
      disposeOrientRose();
    }
  }
  if (!target || _omEmpty || orientMode === "compass") {
    if (orientRose) disposeOrientRose();
    return;
  }
  target.updateWorldMatrix(true, false);
  _omBox.copy(_omLocalBox).applyMatrix4(target.matrixWorld);
  if (orientMode === "ground") {
    hideOrientMarks();
    updateOrientRose(_omBox);
    return;
  }
  if (orientRose) disposeOrientRose();
  if (orientMode === "hug") layoutOrientHug(_omBox);
  else layoutOrientEdge();
}

/**
 * 样式 hug：四个字贴在**楼层投影轮廓外 22px**（量到字的中心）。
 *
 * ★ 关键一步是「楼板高和屋顶高各投一次，取离中心更远的那个」：
 *   远侧（北）必须用**屋顶高**才越得过墙头，否则字落在墙里面；
 *   近侧（南）必须用**楼板高**才压在墙脚下面，否则字爬到屋顶上。
 *   这样四个字永远紧贴建筑在屏幕上的外轮廓，既不进墙，也不飞到虚空里。
 */
function layoutOrientHug(box) {
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (W <= 0 || H <= 0) { hideOrientMarks(); return; }
  // 顶栏不算进来：它只是一条细横条，把"北"往下夹反而会把字推到楼上去；
  // 左边栏是整条竖着的不透明面板，躲进去就等于没画，必须扣。
  const safe = orientSafeRect(false);
  box.getCenter(_omCenter);
  const midY = (box.min.y + box.max.y) / 2;
  const anchor = projectToCanvas(_omP.set(_omCenter.x, midY, _omCenter.z), _omA);
  if (!anchor) { hideOrientMarks(); return; }
  const ax = anchor.x;
  const ay = anchor.y;
  for (const m of orientMarks) {
    const px = m.d.x ? (m.d.x > 0 ? box.max.x : box.min.x) : _omCenter.x;
    const pz = m.d.z ? (m.d.z > 0 ? box.max.z : box.min.z) : _omCenter.z;
    let bx = 0;
    let by = 0;
    let bdx = 0;
    let bdy = 0;
    let far = -1;
    for (const y of [box.min.y, box.max.y]) {
      const p = projectToCanvas(_omP.set(px, y, pz), _omB);
      if (!p) continue;
      const dx = p.x - ax;
      const dy = p.y - ay;
      const d = Math.hypot(dx, dy);
      if (d > far) { far = d; bx = p.x; by = p.y; bdx = dx; bdy = dy; }
    }
    // 退化（楼层小到投影成一个点）时不画，别乱指
    if (far < 1) { hideOrientMark(m); continue; }
    const k = ORIENT_PAD_PX / far;
    placeOrientEl(
      m.el,
      Math.min(Math.max(bx + bdx * k, safe.x1), safe.x2),
      Math.min(Math.max(by + bdy * k, safe.y1), safe.y2));
    m.tick.style.display = "none";
  }
}

/**
 * 样式 edge：四个字摊在画布安全框上，外侧一条 10px 发丝刻度线。
 * 位置只跟**方向**走（不跟楼层大小走），所以任何楼层都不会被切掉。
 * 和 2026-09-08 被否掉的那版的区别：没有底板、没有胶囊，只有线和淡字。
 */
function layoutOrientEdge() {
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (W <= 0 || H <= 0) { hideOrientMarks(); return; }
  // ★ 框是"看得见的那块"的框，不是画布的框：左边栏和顶栏浮在画布上，
  //   按画布边摆会把"西""南"整个塞到边栏后面（2026-09-14 实拍到过）。
  const safe = orientSafeRect(true);
  const cx = (safe.x1 + safe.x2) / 2;
  const cy = (safe.y1 + safe.y2) / 2;
  const rx = Math.max((safe.x2 - safe.x1) / 2 - ORIENT_EDGE_INSET, 12);
  const ry = Math.max((safe.y2 - safe.y1) / 2 - ORIENT_EDGE_INSET, 12);
  for (const m of orientMarks) {
    // 世界方向 → 相机视空间 → 屏幕方向（和罗盘同一套算法，正交/透视都适用）
    _omV.set(m.d.x, 0, m.d.z).transformDirection(camera.matrixWorldInverse);
    const sx = _omV.x;
    const sy = -_omV.y;                 // 视空间 y 向上、屏幕 y 向下
    const len = Math.hypot(sx, sy);
    // 这个方向几乎正对/背对相机时，它在屏幕上没有方向可言 —— 与其乱指不如不画
    if (len < 0.12) { hideOrientMark(m); continue; }
    const ux = sx / len;
    const uy = sy / len;
    const t = Math.min(
      Math.abs(ux) > 1e-4 ? rx / Math.abs(ux) : Infinity,
      Math.abs(uy) > 1e-4 ? ry / Math.abs(uy) : Infinity);
    if (!Number.isFinite(t)) { hideOrientMark(m); continue; }
    // 刻度线是一根竖条（长轴沿屏幕 +y ＝ CSS 90°），转到射线方向要减 90°
    placeOrientEl(m.tick, cx + ux * t, cy + uy * t,
      Math.atan2(uy, ux) * 180 / Math.PI - 90);
    placeOrientEl(m.el, cx + ux * (t - ORIENT_EDGE_GAP), cy + uy * (t - ORIENT_EDGE_GAP));
  }
}

/* ── 样式 ground：画在楼板上的半透明小罗盘 ──────────────────────────
   这是唯一还留在世界坐标里的一种，因为它**画在板上**（不是板外），所以不会
   出现"贴在虚空里"的漂浮感；跟着场景一起透视、一起转，像印在地坪上。
   直径按屏幕像素折算，不随楼层跨度变大；落点每帧跟到**离相机最近的那个角**
   并往板内缩一个半径，所以永远在前景空地上，不会盖住画面中央的房间。 */
let orientRose = null;

function orientRoseMesh() {
  if (orientRose) return orientRose;
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 256;
  const ctx = cv.getContext("2d");
  if (!ctx) return null;
  const R = 108;
  ctx.translate(128, 128);
  // 圈要画得动一点：这块贴图在屏幕上只有 ~110px，1~2px 的线再乘上材质透明度
  // 就什么都看不见了（第一版实拍就是只剩四个字飘着，圈完全没出现）。
  // 贴图 256px 宽的一条线，在屏幕上要除以 256 再乘罗盘直径(~124px)，
  // 再乘材质透明度 —— 4px 的线到屏幕上只剩不到 1px，实拍时圈整个没出现。
  ctx.strokeStyle = "rgba(196, 224, 245, 0.6)";
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(0, 0, R - 2, 0, Math.PI * 2);
  ctx.stroke();
  // 北向那个小三角**也用同一个颜色**（用户："把北的字改成和其他一样的颜色"）
  ctx.fillStyle = "rgba(196, 224, 245, 0.85)";
  ctx.beginPath();
  ctx.moveTo(0, -R + 4);
  ctx.lineTo(-11, -R + 26);
  ctx.lineTo(11, -R + 26);
  ctx.closePath();
  ctx.fill();
  ctx.font = "bold 44px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(226, 242, 255, 0.95)";
  const at = R - 42;
  ctx.fillText("北", 0, -at);
  ctx.fillText("东", at, 0);
  ctx.fillText("南", 0, at);
  ctx.fillText("西", -at, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  orientRose = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: tex, transparent: true, opacity: 0.72,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  // 绕 X 转 −90° 把平面放平。**不要再叠 Z 向 180°**：实测（量法线矩阵）只转 X 时
  // 贴图的「上」指向世界 −Z ＝ 正北、「右」指向 +X ＝ 正东，正是看图纸
  // 「上北下南左西右东」的习惯；再叠 180° 反而把字头转到朝南。
  orientRose.rotation.x = -Math.PI / 2;
  // 只关 depthTest 还不够：楼板是半透明的，three 把透明物体按 renderOrder →
  // 距离排序，不抬 renderOrder 仍可能被楼板盖住。
  orientRose.renderOrder = 9990;
  orientRose.name = "orient-rose";
  scene.add(orientRose);
  return orientRose;
}

function updateOrientRose(box) {
  const rose = orientRoseMesh();
  if (!rose) return;
  const vh = canvas.clientHeight || 1;
  box.getCenter(_omCenter);
  const y = box.min.y + 0.06;
  const spanMin = Math.min(box.max.x - box.min.x, box.max.z - box.min.z);
  // 四个角各算一遍"罗盘放在这儿会是多大、落在哪"。尺寸按**该角到相机的距离**
  // 折算（拿包围盒中心估会让大楼层上的罗盘明显偏小），再往板内缩一个半径多一点
  // —— 缩进去才算画在板上，画在板外就又是"贴在虚空里"。
  const cands = [];
  for (const x of [box.min.x, box.max.x]) {
    for (const z of [box.min.z, box.max.z]) {
      const dist = Math.max(_omP.set(x, y, z).distanceTo(camera.position), 1);
      const worldPerPx = camera.isPerspectiveCamera
        ? (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / vh
        : (camera.top - camera.bottom) / (vh * camera.zoom);
      // 小楼层上别把整块板占满：直径最多吃掉短边的 42%
      const size = Math.min(ORIENT_ROSE_PX * worldPerPx, Math.max(spanMin * 0.42, 1));
      const inset = size * 0.62;
      cands.push({
        dist, size,
        px: x + (x < _omCenter.x ? inset : -inset),
        pz: z + (z < _omCenter.z ? inset : -inset),
      });
    }
  }
  // 近的优先（前景那个角），但**最近的常常正好压在右下角那块"操作提示"底下**
  // （实拍：8号楼 15F 就是），所以挑第一个没被浮层压住的；全被压住才退回最近的。
  // ★ 判的是**罗盘自己落点**的投影，不是角点的投影 —— 两者差着一个半径，
  //   拿角点判会得出"没挡住"，实际画出来一半在提示框底下。
  cands.sort((a, b) => a.dist - b.dist);
  let pick = cands[0];
  for (const c of cands) {
    const p = projectToCanvas(_omP.set(c.px, y, c.pz), _omA);
    if (p && !orientPointBlocked(p, ORIENT_ROSE_PX * 0.5)) { pick = c; break; }
  }
  rose.position.set(pick.px, y, pick.pz);
  rose.scale.set(pick.size, pick.size, 1);
  rose.visible = true;
}

function disposeOrientRose() {
  if (!orientRose) return;
  orientRose.geometry.dispose();
  orientRose.material.map?.dispose();   // 贴图是自己生成的 canvas，要一起放
  orientRose.material.dispose();
  scene.remove(orientRose);
  orientRose = null;
}

function updateCameraSprites() {
  const vh = canvas.clientHeight || 1;
  const vw = canvas.clientWidth || 1;
  // 透视相机没有 top/bottom/zoom 这一套：屏幕恒定像素要按**每个图标到相机的距离**
  // 折算世界尺寸（2·d·tan(fov/2) / 视口高）。原来直接读 camera.top 会得到 NaN，
  // 表现是切到地下单层后所有点位图标消失。
  const isPersp = camera.isPerspectiveCamera;
  const orthoH = isPersp ? 0 : camera.top - camera.bottom;
  const spanX = isPersp ? 0 : camera.right - camera.left;
  const worldPerPxOrtho = isPersp ? 0 : orthoH / (vh * camera.zoom);
  const tanHalf = isPersp ? Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) : 0;
  for (const sp of cameraSprites) {
    if (!spriteRendered(sp)) continue;
    const px = sp.userData.hovered ? CAMERA_MARKER.hoverPx : CAMERA_MARKER.screenPx;
    let worldPerPx = worldPerPxOrtho;
    if (isPersp) {
      sp.getWorldPosition(_spPos);
      const d = Math.max(_spPos.distanceTo(camera.position), 0.5);
      worldPerPx = (2 * d * tanHalf) / vh;
    }
    const h = px * worldPerPx;
    sp.scale.set(h, h, 1);
    // 世界方向 -> 相机视空间 -> 屏幕像素方向
    _cs.copy(sp.userData.dir).transformDirection(camera.matrixWorldInverse);
    // 透视下视空间的 x/y 方向直接就是屏幕方向（图标很小，忽略近大远小带来的畸变）
    const sx = isPersp ? _cs.x * vw : (_cs.x / spanX) * vw;
    const sy = isPersp ? -_cs.y * vh : -(_cs.y / orthoH) * vh;   // 屏幕 y 向下
    // atan2(sx, -sy) = 从屏幕正上方**顺时针**量到朝向；Sprite 的 rotation 是逆时针，取负。
    sp.material.rotation = -Math.atan2(sx, -sy);
  }
}

/* ── 室外点位（园区级 94 台）────────────────────────────────────
   它们不属于任何楼层，所以走**自己的 scope**：`_edits/OUTDOOR.json`。
   2026-09-06 之前室外点位是唯一校准不了的一批 —— 编辑模式只在进到某一层
   之后才开，园区总览态没有入口，点了只会开画面。

   坐标换算要小心：campus_scene 的 `coordinate_contract.source_origin_m` 是
   **米**，而点位的 `raw_cad_mm` 是**毫米**（实测 814368451.5mm ÷ 1000
   − 814154.6368m = 213.8147 = 该点的 scene_x）。manual-edits 那套 mapper 统一
   吃 mm，所以这里把原点 ×1000 再喂进去，不然校准会差 1000 倍。 */
const OUTDOOR_SCOPE = "OUTDOOR";
let outdoorContract = null;

function outdoorCoordinateSystem() {
  const origin = sceneData?.coordinate_contract?.source_origin_m;
  if (!Array.isArray(origin) || origin.length < 2) return null;
  return { center_mm: [origin[0] * 1000, origin[1] * 1000] };
}

function addOutdoorCameras(contract) {
  outdoorContract = contract;
  contract.cameras.forEach((item) => {
    outdoorCameraRoot.add(cameraMarker(item, { kind: "outdoor-camera", scale: 1 }));
  });
}

/** 把室外点位按修正重画一遍。校准改的是位置，只能整组重建。 */
function rebuildOutdoorCameras(edits) {
  if (!outdoorContract) return;
  const cs = outdoorCoordinateSystem();
  const cams = applyCameraEdits(
    outdoorContract.cameras, edits, { toScene: cs ? sceneMapperFrom(cs) : null },
  );
  [...outdoorCameraRoot.children].forEach((child) => {
    cameraSprites.delete(child);
    unregisterPickable(child);
    outdoorCameraRoot.remove(child);
    disposeObject3D(child);
  });
  cams.forEach((item) => {
    outdoorCameraRoot.add(cameraMarker(item, { kind: "outdoor-camera", scale: 1 }));
  });
  outdoorContract = { ...outdoorContract, cameras: outdoorContract.cameras };
}

function updateSiteDetailLod() {
  // "离得近就多画一点"。正交时代读的是 camera.zoom；透视下 zoom 恒为 1，
  // 真正表达远近的是**相机到视点的距离**（近 150 m 全开、远 620 m 收到最简）。
  const viewDist = camera.position.distanceTo(controls.target);
  const nearFactor = 1 - THREE.MathUtils.smoothstep(viewDist, 150, 620);
  siteDetailRoot.children.forEach((lines) => {
    const role = lines.userData.role;
    const detailFactor = {
      roads: 0.72 + nearFactor * 0.28,
      entrances: 0.68 + nearFactor * 0.32,
      greenery: 0.38 + nearFactor * 0.62,
      parking: 0.18 + nearFactor * 0.82,
      paving: 0.08 + nearFactor * 0.92,
    }[role];
    const focusFactor = viewMode === "campus" ? 1 : viewMode === "building" ? 0.3 : 0.04;
    lines.material.opacity = lines.material.userData.baseOpacity * detailFactor * focusFactor;
  });
  const cameraFactor = viewMode === "campus" ? 1 : viewMode === "building" ? 0.42 : 0.03;
  setGroupOpacity(outdoorCameraRoot, cameraFactor);
}

/* ============================================================
   监控看板：统一走 imosPlayer 原生播放器取流。
   2026-09-03 起不再提供"实时 / 回放"切换 —— 看板只有一种工作方式：
   接入相机即用 imosPlayer 播当天录像区间并跳到当前时刻（打开就是实时画面，
   时间轴可回看历史），界面上也不再出现"实时/回放"字样。

   go2rtc 实时链路（mountLive / keepLiveAlive / liveFrames / setBoardMode 的
   live 分支）**代码保留但 UI 无入口**：board.mode 恒为 "playback"，
   setBoardMode 对任何非 playback 请求直接忽略。要恢复 9 路跨浏览器实时，
   把 HTML 的切换按钮与 app.js 的 mode 收敛改回去即可。

   当前链路的约束（决定看板限制）：
   - imosPlayer 是操作系统级悬浮窗，按 DOM 节点位置挖孔，不裁剪、不认
     z-index/transform；窗格必须显式 destroy 才还槽位。
   - 分屏 **1 / 4 / 9 / 16 / 24**（2026-09-06，用户要求扩到 16、24 路）。
     上限来自 serve_live 的 `REPLAY_MAX_SLOTS`（默认 24）。**那个数是自我保护阀，
     不是 imosPlayer 的硬限制** —— 本机实测 24 路全部起播，代价是
     FloatDecode 吃 9.3 GB 内存、CPU 74%（见 docs/规则-实时与回放 §3.0b）。
   - **配额按客户端算**：画面由每台访问者自己的电脑解码，serve_live 只记账。
     按全局算的后果是"主机开满后同事第一路就被拦"（§3.0）。
   - 建窗和销毁都**只能串行**：建 1~3 秒/路、销毁约 3.5 秒/路，
     所以高分屏要报排队进度，超时也必须由 SDK 内部计时（外面套 race 会假超时）。
   ============================================================ */

const canvasStage = document.querySelector("#canvas-stage");

const BOARD = {
  root: document.querySelector("#monitor-board"),
  body: document.querySelector("#mb-body"),
  rail: document.querySelector("#mb-rail"),
  railBadge: document.querySelector("#mb-rail-badge"),
  railChips: document.querySelector("#mb-rail-chips"),
  railEmpty: document.querySelector("#mb-rail-empty"),
  expand: document.querySelector("#mb-expand"),
  collapse: document.querySelector("#mb-collapse"),
  theater: document.querySelector("#mb-theater"),
  resize: document.querySelector("#mb-resize"),
  summary: document.querySelector("#mb-summary"),
  close: document.querySelector("#mb-close"),
  modeButtons: [...document.querySelectorAll("[data-board-mode]")],
  splitButtons: [...document.querySelectorAll("[data-split]")],
  grid: document.querySelector("#mb-grid"),
  clear: document.querySelector("#mb-clear"),
  playbackPanel: document.querySelector("#mb-playback"),
  prevDay: document.querySelector("#mb-prev-day"),
  nextDay: document.querySelector("#mb-next-day"),
  date: document.querySelector("#mb-date"),
  back10: document.querySelector("#mb-back10"),
  play: document.querySelector("#mb-play"),
  stop: document.querySelector("#mb-stop"),
  fwd10: document.querySelector("#mb-fwd10"),
  clock: document.querySelector("#mb-clock"),
  speed: document.querySelector("#mb-speed"),
  ruler: document.querySelector("#mb-ruler"),
  trackArea: document.querySelector("#mb-track-area"),
  align: document.querySelector("#mb-align"),
  channels: document.querySelector("#mb-channels"),
  playhead: document.querySelector("#mb-playhead"),
  note: document.querySelector("#mb-note"),
};

// go2rtc 播放页所在端口（正式监控页同样直连 1984）。
// ★ 不写死 127.0.0.1：页面从哪台机器加载就用哪个 host 连 go2rtc。
//   本机访问 → http://127.0.0.1:1984（不变）；
//   局域网同事从 http://<本机IP>:8092 打开 → 自动变成 http://<本机IP>:1984
//   （取流 WebSocket 直连这台机器的 go2rtc，前提是 serve_live 以 VMS_SHARE=1
//   启动、go2rtc 绑了 0.0.0.0:1984）。
//   go2rtc 配置里 origin:"*" 已放开跨源握手，跨源取流不会被 403 拦。
const GO2RTC_ORIGIN = `http://${location.hostname}:1984`;
const LIVE_KEEPALIVE_MS = 15000;
const LIVE_SPLIT_LIMIT = 9; // serve_live LIVE_MAX_STREAMS
// serve_live REPLAY_MAX_SLOTS（那边默认 24，可用 VMS_REPLAY_MAX_SLOTS 调）。
// 2026-09-06 用户要求「回放功能扩展到有 16、24 路」，从 4 放到 24。
// ★ 这个数只是**闸门**，不是保证：24 路能不能真的同时起来，取决于 imosPlayer
//   的原生解码器数量、平台并发配额和本机带宽。起不来的格子各自报错，
//   不会连累已经在播的（每格独立 createCell / 独立槽位）。
const PLAYBACK_SPLIT_LIMIT = 24;
// 分屏档位与它们的列数。24 不是完全平方数，所以列数不能再用 sqrt 现算，
// 必须查表 —— 否则 Math.round(sqrt(24))=5，5 列摆 24 格会多出半行空格。
const SPLIT_COLS = new Map([[1, 1], [4, 2], [9, 3], [16, 4], [24, 6]]);
function splitCols(n) {
  return SPLIT_COLS.get(n) ?? Math.ceil(Math.sqrt(n));
}
const GO2RTC_WATCH_MS = 5000;
const DAY_SECONDS = 86400;
const CHANNEL_GUTTER_PX = 78; // 时间轴左侧通道名列宽，和 .mb-chname 对齐
// 右侧每路时刻数字列宽，和 .mb-chtime 对齐。★ 加了这一列之后，全局红线的
// 定位必须同时减掉它，否则红线会比轨道右端多跑 54px —— 越靠近 24:00 偏得越明显。
const CHANNEL_TAIL_PX = 54;
// idx → { el, head, time }，renderChannels 建好后缓存，updatePlayhead 只改位置。
// 拖时间轴时每帧重建 24 行 DOM 是能感觉到的卡顿。
const channelRows = new Map();

// 看板四态。收纳(rail)与关闭(closed)的区别全在资源语义上：
// rail 退掉浏览器端解码但保留通道与服务端温流，closed 全部归还。
const board = {
  dock: "closed", // closed | rail | expanded | theater
  // 2026-09-03：不再有"实时 / 回放"两档，看板统一走 imosPlayer 取流。
  // go2rtc 实时链路（mountLive / keepLiveAlive / liveFrames / setBoardMode 的 live 分支）
  // 代码保留，但 UI 无入口、mode 恒为 "playback"，见 setBoardMode。
  mode: "playback",
  split: 4,
  cells: [null, null, null, null],
  selected: 0,
  dateStr: "",
  // 主时刻。新接入的通道从这里起播，"全部对齐"也对到这里。
  currentSec: 0,
  // ★ 每路自己的时刻（idx → sec）。2026-09-07 用户："可以不同监控查看不同
  //   时间点的画面，而不是一根红线同时只能看一个时刻"。
  //   没有条目 = 这路还没被单独挪过，跟随 currentSec（见 cellSecOf）。
  //   **不要把它初始化成全 0** —— 那样"跟随主时刻"和"被拖到 0 点"就分不清了。
  cellSec: {},
  playing: false,
  speed: 1,
  segs: {},
  liveCodes: [],
  generation: 0,
  busy: false,
  pbWasActive: false, // 收纳前回放是否在播，决定展开时要不要自动重建窗格
  closing: false, // 关闭进行中：停发保活，避免释放后又被 schedule_live 复活
  keepTimer: 0,
  tickTimer: 0,
  watchTimer: 0,
};

// idx -> {gb, stream, generation}；idx -> {cellId, gb}
const liveFrames = new Map();
const playbackCells = new Map();
// 取流失败的格子，边条上用琥珀色呼吸点提示，展开才处理
const cellErrors = new Set();

function isBoardVisible() {
  return board.dock !== "closed";
}

const RAIL_WIDTH_PX = 56;
const BOARD_WIDTH_KEY = "campus3d.boardWidth";

function boardWidthBounds() {
  return { min: 320, max: Math.max(360, Math.min(innerWidth * 0.62, innerWidth - 260)) };
}

function clampBoardWidth(px) {
  const { min, max } = boardWidthBounds();
  return Math.round(Math.max(min, Math.min(max, px)));
}

function savedExpandedWidth() {
  let saved = null;
  try {
    saved = localStorage.getItem(BOARD_WIDTH_KEY);
  } catch {
    /* 隐私模式下读不到就用默认值 */
  }
  const px = Number.parseInt(saved ?? "", 10);
  return clampBoardWidth(Number.isFinite(px) ? px : Math.min(560, innerWidth * 0.44));
}

function dockWidthPx(dock) {
  if (dock === "closed") return 0;
  if (dock === "rail") return RAIL_WIDTH_PX;
  if (dock === "theater") return Math.round(Math.min(innerWidth * 0.8, innerWidth - 240));
  return savedExpandedWidth();
}

/**
 * 看板几何唯一出口：画布 stage 的右偏移、看板宽度、以及给装饰性面板
 * (topbar / detail-panel / 交互提示) 用的 --board-w，全部由这里一次写定。
 * 宽度规则（钳制、吸附点、持久化、剧场态给小地图留 240px）都要算数，
 * 所以放在 JS 而不是散在 CSS 里。
 */
function applyDockGeometry(width) {
  app.style.setProperty("--board-w", `${width}px`);
  canvasStage.style.right = `${width}px`;
  BOARD.root.style.width = `${width}px`;
}

const pad2 = (value) => String(value).padStart(2, "0");

function fmtSec(sec) {
  const v = Math.max(0, Math.min(DAY_SECONDS - 1, Math.floor(sec)));
  return `${pad2(Math.floor(v / 3600))}:${pad2(Math.floor((v % 3600) / 60))}:${pad2(v % 60)}`;
}

function localDateStr(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function dayRange(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  return [
    new Date(year, month - 1, day, 0, 0, 0),
    new Date(year, month - 1, day, 23, 59, 59),
  ];
}

function secOfDay(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 0;
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
}

function setBoardNote(text, tone = "") {
  BOARD.note.textContent = text || "";
  BOARD.note.dataset.tone = tone;
}

function cellEl(idx) {
  return BOARD.grid.children[idx] ?? null;
}

function setCellMessage(idx, text, action = null) {
  const el = cellEl(idx);
  if (!el) return;
  const message = el.querySelector(".mb-cell-msg");
  // 用 textContent 不用 innerHTML：这里的文案有一部分是厂商 SDK 抛出来的
  // 错误串，当文本渲染是对的。要加链接就单独 append 一个元素。
  message.textContent = text || "";
  if (action) {
    const a = document.createElement("a");
    a.className = "mb-cell-action";
    a.href = action.href;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = action.label;
    message.append(document.createElement("br"), a);
  }
  message.hidden = !text;
}

/**
 * 这个失败是不是"观看者本机没装播放插件"。
 *
 * ★ 值得单独判一次，因为**报错里没有任何"插件"字样**：厂商只回
 *   `[55030]: 解码错误`，或者干脆超时。真正的线索藏在控制台里
 *   （`ws://127.0.0.1:14611/floatPlay` 连不上 —— 127.0.0.1 是**观看者自己**
 *   的机器，回放画面是本机原生播放器解码的，服务器不参与）。
 *   2026-09-07 用户的同事就卡在这儿，靠翻控制台才查出来。
 *   判出来就直接把下载页递到他面前，别让下一个人再排查一遍。
 */
function looksLikeMissingPlayer(msg) {
  return /55030|解码错误|decode\s*(always\s*)?error|原生播放器未响应|启动超时/i.test(
    String(msg || ""),
  );
}

/**
 * 把场景里各种来源的相机对象（室外台账 / 车库 / 楼层）归一成看板通道。
 * playable 只在有国标码且不是草模时为真——没有码就取不到流，不假装能播。
 */
function normalizeCamera(item, context = {}) {
  const gb = item.gb ?? null;
  const draft = Boolean(item.draft);
  return {
    id: item.id ?? item.weak_id ?? null,
    label: item.display_label || item.id || item.place || "未编号点位",
    place: item.place ?? "",
    gb,
    type: item.type ?? "",
    floorId: context.floorId ?? item.floorId ?? null,
    floorLabel: context.floorLabel ?? item.floorLabel ?? "",
    draft,
    demo: Boolean(item.demo),
    playable: Boolean(gb) && !draft && !item.demo,
  };
}

/* ---------- 通道占用与保活 ---------- */

function unavailableCameraMessage(cam) {
  if (cam.demo) return "演示点位 · 未连接视频平台";
  return cam.draft ? "草模点位 · 身份未核 · 不可取流" : "该点位无国标编码 · 不可取流";
}

function assignedCodes() {
  // 只给真能取流的点位占实时名额；草模/无码点位接进来只做展示。
  return [...new Set(board.cells.filter((cam) => cam?.playable).map((cam) => cam.gb))];
}

function postRelease(codes) {
  if (!codes.length) return Promise.resolve();
  return fetch("/api/live/release", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codes }),
    keepalive: true,
  }).catch(() => {});
}

/**
 * 释放并对账一次。
 * 服务端只在 0.25/0.75/1.5s 内重试三次，期间只要 go2rtc 上还有多于 warmer 的
 * consumer（刚拆掉的 iframe 的 WebRTC 会话可能慢一拍才断）就会跳过，那一路要等
 * 45s 空闲回收才归还。这里补一次对账，把漏网的再释放一遍，不阻塞调用方。
 */
function releaseCodes(codes) {
  if (!codes.length) return;
  postRelease(codes);
  setTimeout(async () => {
    try {
      const status = await fetch("/api/live/status", { cache: "no-store" }).then((r) => r.json());
      const stillMine = new Set(board.liveCodes);
      const left = (status.streams || [])
        .map((row) => row.code)
        .filter((code) => codes.includes(code) && !stillMine.has(code));
      if (left.length) postRelease(left);
    } catch {
      /* 对账失败就交给服务端的空闲回收 */
    }
  }, 2200);
}

/** 只回收不再出现在任何格子的码，避免同一路被两格共用时误释放。 */
function syncLiveReservation() {
  // 不在实时档就根本没有预留，不用对账（理由见 keepLiveAlive 顶上那段）。
  if (board.mode !== "live") { board.liveCodes = []; return; }
  const next = assignedCodes();
  const removed = board.liveCodes.filter((code) => !next.includes(code));
  board.liveCodes = next;
  releaseCodes(removed);
}

/**
 * 给 go2rtc 的实时流续期。
 *
 * ★ **2026-09-20 起：只在实时档才发。**
 *   原来的写法是"回放模式下也继续续期，这样切回实时时 producer 还在、不用重新
 *   等平台建流" —— 那个前提在 2026-09-03 就没了：看板取消了实时档、`board.mode`
 *   恒为 `"playback"`、UI 上再也切不回去。于是这份保活变成**纯浪费**：
 *   每接入一路就让服务端去建一条永远没人看的流。
 *
 *   在服务器上尤其难看（那台机器够不着媒体服务器）：一次启动后就攒了
 *   **790 次 `/api/play` + 783 次 `[live-warm] … 500`**，把真正有用的日志全淹了，
 *   排障时得先从一千多行噪音里扒。
 *
 *   ⚠ 哪天把实时档恢复回来（文档说改 HTML 的切换按钮 + mode 收敛即可），
 *   这里自动重新生效，不用回来改。代价是切回实时那一下要重新等平台建流 ——
 *   比常年空转一条没人看的流划算。
 */
function keepLiveAlive() {
  // 关闭流程一旦开始就不能再续期：销毁原生回放窗要几秒，这期间一次晚到的
  // keep 会让服务端 schedule_live 把刚释放掉的流重新建起来。
  if (board.closing) return;
  if (board.mode !== "live") return;
  const codes = assignedCodes();
  if (!codes.length) return;
  fetch("/api/live/keep", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codes }),
    keepalive: true,
  }).catch(() => {});
}

function releaseAllLive() {
  if (app.dataset.interview === "yes") return;
  const codes = board.liveCodes.slice();
  board.liveCodes = [];
  liveFrames.clear();
  releaseCodes(codes);
}

/* ---------- 单格挂载 / 卸载 ---------- */

async function unmountCell(idx, { keepReservation = false } = {}) {
  const el = cellEl(idx);
  if (el) {
    const surface = el.querySelector('[data-role="live"]');
    // 先显式关 ws/pc、清 srcObject，再摘 DOM。只 replaceChildren 的话解码器
    // 要等 GC 才还，切分屏切快了就会叠住不放。
    disposeLivePlayers(surface);
    surface.replaceChildren();
  }
  liveFrames.delete(idx);

  const entry = playbackCells.get(idx);
  playbackCells.delete(idx);
  syncPlaybackAnchorWatch();   // 没窗格了就把轮询关掉
  if (entry && window.PlaybackSDK) {
    try {
      await window.PlaybackSDK.destroyCell(entry.cellId);
    } catch (error) {
      console.warn("回放窗格释放失败", error);
    }
  }
  if (el) el.querySelector('[data-role="playback"]').replaceChildren();
  if (!keepReservation) syncLiveReservation();
}

async function mountLive(idx, generation) {
  const cam = board.cells[idx];
  const el = cellEl(idx);
  if (!cam || !el) return;
  setCellMessage(idx, "实时取流中…");
  try {
    const response = await fetch(`/api/play?code=${encodeURIComponent(cam.gb)}`);
    // 401/403 是登录/权限，不是取流故障。混着报会让人去查网络和平台，白费半天。
    if (response.status === 401) {
      location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
      return;
    }
    if (response.status === 403) {
      throw new Error("没有这个点位的查看权限，找管理员分配");
    }
    const payload = await response.json();
    if (generation !== board.generation || board.cells[idx] !== cam) return;
    if (!response.ok || !payload.stream) {
      throw new Error(payload.detail || payload.error || "平台取流失败");
    }
    const player = document.createElement("campus-video");
    player.className = "mb-cell-video";
    player.title = `实时画面 ${cam.gb}`;
    // 取不到画面时把话说出来：以前 iframe 里 go2rtc 自带 loading/error 提示，
    // 现在画面是本页自己的 <video>，不说的话格子只是一直黑着。
    player.addEventListener("livestall", () => {
      if (board.cells[idx] === cam) setCellMessage(idx, "画面无数据 · 正在重试…");
    });
    player.addEventListener("liveok", () => {
      if (board.cells[idx] === cam) setCellMessage(idx, "");
    });
    const surface = el.querySelector('[data-role="live"]');
    disposeLivePlayers(surface);
    surface.replaceChildren(player);
    // src 必须在入 DOM 之后设：VideoRTC.onconnect 以 isConnected 为前提，
    // 先赋 src 只会记下 wsURL 而不发起连接。
    player.src = `${GO2RTC_ORIGIN}/api/ws?src=${encodeURIComponent(payload.stream)}`;
    liveFrames.set(idx, {
      gb: cam.gb,
      stream: payload.stream,
      generation: payload.generation ?? 0,
      player,
    });
    setCellMessage(idx, "");
    cellErrors.delete(idx);
    paintCell(idx);
  } catch (error) {
    if (generation !== board.generation || board.cells[idx] !== cam) return;
    setCellMessage(idx, error.message || "实时取流失败");
    cellErrors.add(idx);
    setBoardNote(`实时最多同时 ${LIVE_SPLIT_LIMIT} 路；若已占满请先移除不看的通道。`, "warn");
    renderRail();
  }
}

/** 槽位被占满时，查清是"别人在用"还是"残留"，并给出可操作的提示。 */
const SLOT_STALE_SEC = 45;      // 大于 SDK 的 30s keepalive 周期，小于 90s TTL

async function explainPlaybackSlotLimit() {
  let status = null;
  try {
    // 带上本机 client：槽位配额是**每台电脑各自的**（见 serve_live 的
    // normalize_client_id），status 也只列自己的，不然会把同事的槽位说成"残留"。
    const cid = encodeURIComponent(window.PlaybackSDK?.clientId || "");
    status = await fetch(`/api/replay/slots/status?client=${cid}`, { cache: "no-store" })
      .then((r) => r.json());
  } catch (error) {
    setBoardNote(`画面已达 ${PLAYBACK_SPLIT_LIMIT} 路上限，且读不到槽位状态。`, "warn");
    return;
  }
  const slots = status?.slots ?? [];
  const busy = slots.filter((s) => s.idleSec < SLOT_STALE_SEC);
  if (busy.length) {
    setBoardNote(
      `你这台电脑已占用 ${status.used}/${status.limit} 路，还有一个开着的页面在用`
      + `（最近 ${Math.round(Math.min(...busy.map((s) => s.idleSec)))} 秒前仍在活动）。`
      + `找到那个浏览器标签页关掉，最多 ${status.ttlSec} 秒后自动释放。`,
      "warn",
    );
    return;
  }
  // 全都不活动了 = 残留，直接清掉并提示重试。不自动重挂：用户可能已经改了选择。
  try {
    const reset = await resetOwnPlaybackSlots();
    setBoardNote(
      `检测到 ${reset.freed} 个**残留**的播放窗格（占位的页面已经不在了），已自动清理，请再点一次。`,
      "warn",
    );
  } catch (error) {
    setBoardNote(`播放窗格疑似残留，但清理失败：${error.message}`, "warn");
  }
}

/** 只清**本机**的槽位。别人电脑上正在看的不能被这边一键抹掉（局域网共享时会）。 */
function resetOwnPlaybackSlots() {
  return fetch("/api/replay/slots/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client: window.PlaybackSDK?.clientId || "" }),
  }).then((r) => r.json());
}

/** 强制释放本机全部播放槽位。单机单用户工具，服务只监听 127.0.0.1。 */
async function forceReleasePlaybackSlots() {
  try {
    const reset = await resetOwnPlaybackSlots();
    setBoardNote(`已强制释放 ${reset.freed} 个播放窗格，可以重新点播了。`, "warn");
    return reset;
  } catch (error) {
    setBoardNote(`释放播放窗格失败：${error.message}`, "warn");
    return null;
  }
}

async function mountPlayback(idx, generation) {
  const cam = board.cells[idx];
  const el = cellEl(idx);
  if (!cam || !el) return;
  if (!window.PlaybackSDK) {
    setCellMessage(idx, "画面不可用：PlaybackSDK 未加载");
    setBoardNote("需要正式监控服务在线（8090），且仅支持 Windows + Chrome。", "warn");
    return;
  }
  // 原生窗只能串行建，16/24 分屏时后面的格子要排队，得说清楚它不是卡死了。
  const queued = window.PlaybackSDK.pendingCells?.() ?? 0;
  setCellMessage(idx, queued > 0 ? `排队中（前面还有 ${queued} 路）…` : "画面准备中…");
  // ★ 必须等动画停稳再挖孔，否则锚点矩形还在动 —— 见 boardAnimationsSettled 的注释。
  //   放在这一处就覆盖了所有建窗路径（开看板 / 换分屏 / 剧场 / 重挂），
  //   逐个调用方去加迟早会漏一个。动画已经结束时它是立即返回的，不花钱。
  await boardAnimationsSettled();
  try {
    // 原生播放器不在线时建窗会长时间悬挂（SDK 逐个探测本机端口），不加超时
    // 用户只能一直看转圈。★ 超时交给 SDK 内部做：它从"轮到这一格执行"才开始
    // 计时，外面套 Promise.race 的话计的是"排队+建窗"，24 分屏必然成片假超时。
    const cellId = await window.PlaybackSDK.createCell(
      el.querySelector('[data-role="playback"]'), `mb_${idx}`, { timeoutMs: 20000 },
    );
    if (generation !== board.generation || board.cells[idx] !== cam) {
      await window.PlaybackSDK.destroyCell(cellId);
      return;
    }
    playbackCells.set(idx, { cellId, gb: cam.gb });
    syncPlaybackAnchorWatch();   // 有原生窗了，开始盯窗口位置（见函数注释）
    setCellMessage(idx, "");
    cellErrors.delete(idx);
    paintCell(idx);
    await seekCell(idx, cellSecOf(idx));   // 这一路自己的时刻，不是主时刻
  } catch (error) {
    if (generation !== board.generation || board.cells[idx] !== cam) return;
    const failMsg = error.message || "画面启动失败";
    // 缺插件是最常见也最难自己看出来的一种失败，直接把下载页递过去。
    setCellMessage(
      idx,
      looksLikeMissingPlayer(failMsg) ? `${failMsg}｜多半是本机没装播放插件` : failMsg,
      looksLikeMissingPlayer(failMsg)
        ? { href: "/downloads", label: "→ 下载播放插件（装完重开 Chrome）" }
        : null,
    );
    cellErrors.add(idx);
    // ★ "已达到 4 路上限"这条要说清楚是**谁**占着，否则用户无从下手。
    //   4 路是全部预算，一个忘关的标签页就能占死；而 SDK 每 30s touch 一次、
    //   TTL 90s，**永远等不到过期**。实测踩过：四格全报上限，但页面上一个在播的都没有。
    //   分两种情形，处置完全不同：
    //     · 有槽位最近还在活动(idle<45s) → 真有另一个页面在用，只能让用户去关
    //     · 全部 idle>=45s              → 是残留(页面崩了/pagehide 没触发)，自动清掉
    if (/上限/.test(String(error.message || ""))) {
      void explainPlaybackSlotLimit();
    } else {
      setBoardNote(
        `同时最多 ${PLAYBACK_SPLIT_LIMIT} 路；原生播放器仅支持 Windows + Chrome。`,
        "warn",
      );
    }
    renderRail();
  }
}

async function mountCell(idx) {
  const cam = board.cells[idx];
  cellErrors.delete(idx);
  await unmountCell(idx, { keepReservation: true });
  if (!cam) {
    // 24 格时每格只有 55px 宽，"点击选中此格"会折成四行糊满格子。
    // 空格子本来就没有信息量，密排下只留选中的那一格说话。
    const dense = board.split >= 9;
    setCellMessage(
      idx,
      board.selected === idx
        ? (dense ? "已选中 · 点场景点位" : "已选中 · 点击场景点位接入")
        : (dense ? "" : "点击选中此格"),
    );
    paintCell(idx);
    return;
  }
  if (!cam.playable) {
    setCellMessage(
      idx,
      unavailableCameraMessage(cam),
    );
    setBoardNote(unavailableCameraMessage(cam), "warn");
    paintCell(idx);
    return;
  }
  paintCell(idx);
  const generation = board.generation;
  if (board.mode === "live") await mountLive(idx, generation);
  else await mountPlayback(idx, generation);
}

/* ---------- 格子渲染 ---------- */

function createCellEl(idx) {
  const el = document.createElement("div");
  el.className = "mb-cell";
  el.dataset.idx = String(idx);
  el.innerHTML =
    '<div class="mb-cell-surface" data-role="live"></div>' +
    '<div class="mb-cell-surface" data-role="playback"></div>' +
    '<div class="mb-cell-msg"></div>' +
    '<div class="mb-cell-ov">' +
    '<div class="mb-ov-top"><span class="mb-ov-code"></span><span class="mb-ov-rec off"></span></div>' +
    '<div><div class="mb-ov-name"></div><div class="mb-ov-sub"></div></div>' +
    "</div>" +
    `<span class="mb-cell-badge">${idx + 1}</span>` +
    '<button class="mb-cell-x" type="button" title="移除该通道">✕</button>';
  el.addEventListener("click", () => selectCell(idx));
  // 双击画面 = 该通道单画面剧场，和双击 3D 点位同一心智。
  el.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    const cam = board.cells[idx];
    if (cam) focusChannelSingle(cam);
  });
  el.addEventListener("mouseenter", () => setSceneHighlightByGb(board.cells[idx]?.gb, true));
  el.addEventListener("mouseleave", () => setSceneHighlightByGb(null, false));
  el.querySelector(".mb-cell-x").addEventListener("click", (event) => {
    event.stopPropagation();
    removeCell(idx);
  });
  return el;
}

function paintCell(idx) {
  const el = cellEl(idx);
  if (!el) return;
  const cam = board.cells[idx];
  el.classList.toggle("sel", idx === board.selected);
  const code = el.querySelector(".mb-ov-code");
  const rec = el.querySelector(".mb-ov-rec");
  const name = el.querySelector(".mb-ov-name");
  const sub = el.querySelector(".mb-ov-sub");
  const overlay = el.querySelector(".mb-cell-ov");
  overlay.hidden = !cam;
  if (!cam) return;

  code.textContent = cam.gb || "无国标码";
  name.textContent = cam.label;
  const live = liveFrames.get(idx);
  const playing = board.mode === "live" ? Boolean(live) : playbackCells.has(idx);
  rec.textContent = playing ? "● 播放中" : "未起播";
  rec.className = `mb-ov-rec ${playing ? "on" : "off"}`;
  sub.textContent = [cam.floorLabel, cam.place].filter(Boolean).join(" · ") || "—";
}

function updateSummary() {
  const filled = board.cells.filter(Boolean).length;
  BOARD.summary.textContent =
    `通道 ${filled}/${board.split} · 选中 #${board.selected + 1} · ` +
    (board.mode === "live" ? `同时最多 ${LIVE_SPLIT_LIMIT} 路` : `同时最多 ${PLAYBACK_SPLIT_LIMIT} 路`);
}

function paintAllCells() {
  board.cells.forEach((_, idx) => paintCell(idx));
  updateSummary();
  renderRail(); // 内部只在收纳态生效，放这里统一兜住各条状态变更路径
}

function selectCell(idx) {
  board.selected = idx;
  paintAllCells();
  if (!board.cells[idx]) setCellMessage(idx, "已选中 · 点击场景点位接入");
}

async function removeCell(idx) {
  if (board.busy) return;
  board.cells[idx] = null;
  setCellSec(idx, null);   // 独立时刻是跟着"这一路的相机"的，人走了偏移也带走
  board.selected = idx;
  await unmountCell(idx);
  await mountCell(idx);
  paintAllCells();
  renderChannels();
  refreshRecordSegments();
}

/* ---------- 分屏 / 模式 ---------- */

async function setSplit(next) {
  if (board.busy || next === board.split) return;
  const limit = board.mode === "live" ? LIVE_SPLIT_LIMIT : PLAYBACK_SPLIT_LIMIT;
  if (next > limit) {
    setBoardNote(`同时最多 ${limit} 路，请选更小的分屏档。`, "warn");
    return;
  }
  board.busy = true;
  try {
    // 缩屏前先把要消失的格子卸载干净，否则原生悬浮窗会失去锚点还占着槽位。
    for (let idx = next; idx < board.split; idx += 1) {
      // eslint-disable-next-line no-await-in-loop
      await unmountCell(idx, { keepReservation: true });
    }
    board.cells = Array.from({ length: next }, (_, idx) => board.cells[idx] ?? null);
    board.split = next;
    board.selected = Math.min(board.selected, next - 1);
    syncLiveReservation();
    await renderGrid();
  } finally {
    board.busy = false;
  }
  BOARD.splitButtons.forEach((button) => {
    button.classList.toggle("active", Number(button.dataset.split) === board.split);
  });
  // 高分屏在默认看板宽度下每格只有一两百像素。不自动改宽度：改宽会让所有原生
  // 悬浮窗失去锚点、必须整批重建（见 mb-resize 的注释），刚建好 24 个又全拆一遍
  // 是最糟的体验。改成告诉用户有 ⛶ 可用。
  if (board.split >= 9) {
    setBoardNote(
      `${board.split} 分屏：画面按需逐路启动，最后一路要排几十秒队；`
      + `格子太小可按 ⛶ 进剧场模式，或双击某一格单画面。`,
    );
  }
  renderChannels();
  refreshRecordSegments();
}

async function renderGrid() {
  // 收缩时逐个卸载再删节点；扩张时补空格。
  while (BOARD.grid.children.length > board.split) {
    const idx = BOARD.grid.children.length - 1;
    // eslint-disable-next-line no-await-in-loop
    await unmountCell(idx, { keepReservation: true });
    BOARD.grid.lastElementChild.remove();
  }
  while (BOARD.grid.children.length < board.split) {
    BOARD.grid.append(createCellEl(BOARD.grid.children.length));
  }
  const cols = splitCols(board.split);
  BOARD.grid.style.setProperty("--mb-cols", String(cols));
  BOARD.grid.style.setProperty("--mb-rows", String(Math.ceil(board.split / cols)));
  // 16 / 24 路时每格只有一两百像素高，角标和叠加信息按原尺寸会盖满画面。
  BOARD.grid.dataset.dense = board.split >= 9 ? "on" : "off";
  for (let idx = 0; idx < board.split; idx += 1) {
    // eslint-disable-next-line no-await-in-loop
    await mountCell(idx);
  }
  paintAllCells();
}

async function setBoardMode(mode) {
  // 2026-09-03：UI 已无实时档入口，看板统一 imosPlayer。防御性忽略任何
  // "切回 live"的调用（debug API / 旧页面状态恢复），mode 恒为 playback。
  // go2rtc 实时代码保留在下面，但不让任何入口把它唤起来。
  if (board.busy || mode !== "playback") return;
  board.busy = true;
  BOARD.modeButtons.forEach((button) => {
    button.disabled = true;
  });
  try {
    board.generation += 1;
    board.playing = false;
    for (let idx = 0; idx < board.split; idx += 1) {
      // eslint-disable-next-line no-await-in-loop
      await unmountCell(idx, { keepReservation: true });
    }
    board.mode = mode;
    syncPlaybackAnchorWatch();   // 切走回放模式时停掉轮询
    BOARD.modeButtons.forEach((button) => {
      const active = button.dataset.boardMode === mode;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    BOARD.playbackPanel.hidden = mode !== "playback";
    if (mode === "playback" && board.split > PLAYBACK_SPLIT_LIMIT) {
      for (let idx = PLAYBACK_SPLIT_LIMIT; idx < board.split; idx += 1) {
        // eslint-disable-next-line no-await-in-loop
        await unmountCell(idx, { keepReservation: true });
      }
      board.cells = board.cells.slice(0, PLAYBACK_SPLIT_LIMIT);
      board.split = PLAYBACK_SPLIT_LIMIT;
      board.selected = Math.min(board.selected, PLAYBACK_SPLIT_LIMIT - 1);
      setBoardNote(`画面最多同时 ${PLAYBACK_SPLIT_LIMIT} 路，已切为 ${PLAYBACK_SPLIT_LIMIT} 分屏。`);
    } else {
      setBoardNote("");
    }
    BOARD.splitButtons.forEach((button) => {
      button.classList.toggle("active", Number(button.dataset.split) === board.split);
    });
    syncLiveReservation();
    await renderGrid();
  } finally {
    board.busy = false;
    BOARD.modeButtons.forEach((button) => {
      button.disabled = false;
    });
  }
  updatePlayButton();
  renderChannels();
  refreshRecordSegments();
}

/* ---------- 回放时间轴 ---------- */

function renderRuler() {
  BOARD.ruler.replaceChildren();
  for (let i = 0; i <= 12; i += 1) {
    const mark = document.createElement("span");
    mark.textContent = `${pad2(i * 2)}:00`;
    mark.style.left = `${(i * 2 / 24) * 100}%`;
    BOARD.ruler.append(mark);
  }
}

function boardChannels() {
  return board.cells
    .map((cam, idx) => ({ cam, idx }))
    .filter((entry) => entry.cam?.playable);
}

function renderChannels() {
  const channels = boardChannels();
  BOARD.channels.replaceChildren();
  channelRows.clear();
  if (!channels.length) {
    const empty = document.createElement("div");
    empty.className = "mb-tl-empty";
    empty.textContent = "暂无通道 — 点击场景中的相机点位接入后显示画面时间轴";
    BOARD.channels.append(empty);
    updatePlayhead();
    return;
  }
  channels.forEach(({ cam, idx }) => {
    const row = document.createElement("div");
    row.className = "mb-chrow";
    const nameBox = document.createElement("div");
    nameBox.className = "mb-chname";
    const badge = document.createElement("span");
    badge.className = "mb-chbadge";
    badge.textContent = String(idx + 1);
    const nm = document.createElement("span");
    nm.className = "nm";
    nm.textContent = cam.label;
    nm.title = [cam.label, cam.place, cam.gb].filter(Boolean).join(" · ");
    nameBox.append(badge, nm);
    const track = document.createElement("div");
    track.className = "mb-chtrack";
    track.title = `拖动只定位这一路（${cam.label}）；拖上方标尺则所有路一起`;
    (board.segs[cam.gb] || []).forEach((seg) => {
      const bar = document.createElement("i");
      bar.style.left = `${(seg.s / DAY_SECONDS) * 100}%`;
      bar.style.width = `${Math.max(0.2, ((seg.e - seg.s) / DAY_SECONDS) * 100)}%`;
      track.append(bar);
    });
    // 这一路自己的游标（黄），和全局主时刻那根红线区分开。
    const head = document.createElement("b");
    track.append(head);
    bindChannelDrag(track, idx);
    const time = document.createElement("span");
    time.className = "mb-chtime";
    row.append(nameBox, track, time);
    BOARD.channels.append(row);
    channelRows.set(idx, { el: row, head, time });
  });
  updatePlayhead();
}

/**
 * 单路拖动定位：只改这一路，不碰别人，也不碰主时刻。
 *
 * ★ 这是"每路可以停在不同时刻"的落点。以前做不到，是因为有块 `.mb-hit`
 *   绝对定位盖在所有通道行上、z-index 2，把落在行上的指针事件全吃了 ——
 *   那块盖板已经删掉（见 index.html / styles.css 的注释）。
 */
function bindChannelDrag(track, idx) {
  let dragging = false;
  const secAt = (clientX) => {
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return clampSec(((clientX - rect.left) / rect.width) * DAY_SECONDS);
  };
  track.addEventListener("pointerdown", (event) => {
    const sec = secAt(event.clientX);
    if (sec === null) return;
    dragging = true;
    track.setPointerCapture(event.pointerId);
    // 拖动中只画不取流：每移动一像素就发一次 playRecord，原生播放器会被打爆。
    setCellSec(idx, sec);
    updatePlayhead();
    event.stopPropagation();
  });
  track.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    const sec = secAt(event.clientX);
    if (sec === null) return;
    setCellSec(idx, sec);
    updatePlayhead();
  });
  const finish = (event) => {
    if (!dragging) return;
    dragging = false;
    try { track.releasePointerCapture(event.pointerId); } catch { /* 已释放 */ }
    const sec = secAt(event.clientX);
    if (sec !== null) setCellSec(idx, sec);
    updatePlayhead();
    // 松手才真的跳。这一路没在播就先把它挂起来。
    if (playbackCells.has(idx)) seekCell(idx, cellSecOf(idx)).catch(() => {});
    else if (board.cells[idx]) startPlaybackCells().catch(() => {});
  };
  track.addEventListener("pointerup", finish);
  track.addEventListener("pointercancel", finish);
}

/* ---------- 每路各自的时刻 ---------- */

const clampSec = (sec) => Math.max(0, Math.min(DAY_SECONDS - 1, Math.round(sec || 0)));

/** 这一路现在停在几点。没被单独挪过就跟随主时刻。 */
function cellSecOf(idx) {
  const own = board.cellSec[idx];
  return own === undefined ? board.currentSec : own;
}

/** 记下这一路的时刻。传 null 表示"重新跟随主时刻"。 */
function setCellSec(idx, sec) {
  if (sec === null) delete board.cellSec[idx];
  else board.cellSec[idx] = clampSec(sec);
}

/** 有没有哪一路被单独挪开了 —— 决定"全部对齐"按钮亮不亮。 */
function anyCellOffset() {
  return Object.keys(board.cellSec).some(
    (k) => board.cellSec[k] !== board.currentSec && playbackCells.has(Number(k)),
  );
}

function updatePlayhead() {
  const span = `(100% - ${CHANNEL_GUTTER_PX}px - ${CHANNEL_TAIL_PX}px)`;
  const frac = Math.max(0, Math.min(1, board.currentSec / DAY_SECONDS));
  BOARD.playhead.style.left = `calc(${CHANNEL_GUTTER_PX}px + ${span} * ${frac})`;
  BOARD.clock.textContent = fmtSec(board.currentSec);
  // 每一行的游标与时间数字。行是 renderChannels 画的，这里只更新位置，
  // 免得拖一下就重建整棵 DOM（24 路时那是可感的卡顿）。
  channelRows.forEach((row, idx) => {
    const sec = cellSecOf(idx);
    const offset = sec !== board.currentSec;
    if (row.head) {
      row.head.style.left = `${(sec / DAY_SECONDS) * 100}%`;
      row.head.dataset.synced = offset ? "0" : "1";
    }
    if (row.time) row.time.textContent = fmtSec(sec);
    if (row.el) row.el.dataset.offset = offset ? "1" : "0";
  });
  if (BOARD.align) BOARD.align.disabled = !anyCellOffset();
}

/**
 * 检索真实录像段画时间轴绿条。查不到就是空，不画假的满格。
 */
async function refreshRecordSegments() {
  if (board.mode !== "playback" || !window.PlaybackSDK || !boardChannels().length) {
    board.segs = {};
    renderChannels();
    return;
  }
  const generation = board.generation;
  try {
    await window.PlaybackSDK.init();
  } catch (error) {
    setBoardNote(`取流链路不可用：${error.message || error}`, "warn");
    return;
  }
  const [start, end] = dayRange(board.dateStr);
  const next = {};
  for (const { cam } of boardChannels()) {
    if (next[cam.gb] !== undefined) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await window.PlaybackSDK.searchRecord(cam.gb, start, end);
      const records = (result && (result.Records || result.RecordList)) || [];
      next[cam.gb] = records.map((row) => ({
        s: secOfDay(row.beginTime || row.BeginTime || row.startTime),
        e: secOfDay(row.endTime || row.EndTime || row.stopTime),
      }));
    } catch {
      next[cam.gb] = [];
    }
  }
  if (generation !== board.generation) return;
  board.segs = next;
  renderChannels();
}

async function seekCell(idx, sec) {
  const entry = playbackCells.get(idx);
  if (!entry || !window.PlaybackSDK) return;
  setCellSec(idx, sec);   // 记下这一路停在哪，走时和重挂都按它来
  const [start, end] = dayRange(board.dateStr);
  const jump = new Date(start.getTime());
  jump.setSeconds(sec);
  await window.PlaybackSDK.playRecord(entry.cellId, entry.gb, start, end, sec > 0 ? jump : undefined);
  if (board.speed !== 1) {
    try {
      await window.PlaybackSDK.setSpeed(entry.cellId, board.speed);
    } catch {
      /* 倍速失败不影响播放 */
    }
  }
}

/**
 * 多通道同步定位：主时刻挪到 sec，**所有路一起跟过去**（各自的独立偏移被清掉）。
 * 拖顶部标尺、点日期、"全部对齐"走这里；拖单行轨道不走这里。
 */
async function seekAll(sec) {
  board.currentSec = clampSec(sec);
  board.cellSec = {};              // 全部回到"跟随主时刻"
  updatePlayhead();
  if (board.mode !== "playback") return;
  const targets = [...playbackCells.keys()];
  if (!targets.length) {
    await startPlaybackCells();
    return;
  }
  for (const idx of targets) {
    // eslint-disable-next-line no-await-in-loop
    await seekCell(idx, board.currentSec).catch(() => {});
  }
  board.playing = true;
  updatePlayButton();
}

/**
 * 相对位移：每一路从**自己当前的时刻**前后挪 delta 秒，各自的偏移保持不变。
 * ⟲10s / 10s⟳ 走这里 —— 用绝对定位的话，一按就把大家拉回同一时刻，
 * 等于把用户刚摆开的错位全毁了。
 */
async function nudgeAll(delta) {
  board.currentSec = clampSec(board.currentSec + delta);
  const targets = [...playbackCells.keys()];
  targets.forEach((idx) => setCellSec(idx, cellSecOf(idx) + delta));
  updatePlayhead();
  if (board.mode !== "playback") return;
  if (!targets.length) {
    await startPlaybackCells();
    return;
  }
  for (const idx of targets) {
    // eslint-disable-next-line no-await-in-loop
    await seekCell(idx, cellSecOf(idx)).catch(() => {});
  }
  board.playing = true;
  updatePlayButton();
}

/** ■ 停止：销毁所有回放窗格，真正把 4 个槽位还给服务端。 */
async function stopPlayback() {
  if (board.busy) return;
  board.busy = true;
  try {
    board.playing = false;
    const targets = [...playbackCells.keys()];
    let done = 0;
    reportUnmountProgress(0, targets.length);
    for (const idx of targets) {
      // eslint-disable-next-line no-await-in-loop
      await unmountCell(idx, { keepReservation: true });
      setCellMessage(idx, "已停止 · 点 ▶ 重新起播");
      reportUnmountProgress(++done, targets.length);
    }
    if (targets.length >= 4) setBoardNote("已停止，画面窗格已全部释放。");
    paintAllCells();
  } finally {
    board.busy = false;
  }
  updatePlayButton();
}

async function startPlaybackCells() {
  if (board.busy) return;
  board.busy = true;
  try {
    const generation = board.generation;
    for (let idx = 0; idx < board.split; idx += 1) {
      if (!board.cells[idx]?.playable || playbackCells.has(idx)) continue;
      // eslint-disable-next-line no-await-in-loop
      await mountPlayback(idx, generation);
    }
    board.playing = playbackCells.size > 0;
  } finally {
    board.busy = false;
  }
  paintAllCells();
  updatePlayButton();
}

function updatePlayButton() {
  BOARD.play.textContent = board.playing ? "⏸" : "▶";
}

async function togglePlayback() {
  if (board.mode !== "playback") return;
  if (!playbackCells.size) {
    await startPlaybackCells();
    return;
  }
  board.playing = !board.playing;
  for (const entry of playbackCells.values()) {
    try {
      window.PlaybackSDK.togglePlay(entry.cellId);
    } catch {
      /* 单格失败不影响其他通道 */
    }
  }
  updatePlayButton();
}

function setPlaybackDate(dateStr) {
  board.dateStr = dateStr;
  BOARD.date.value = dateStr;
  board.currentSec = 0;
  board.cellSec = {};   // 换了一天，各路的独立偏移不再有意义
  updatePlayhead();
  refreshRecordSegments();
  if (board.mode === "playback" && playbackCells.size) seekAll(0);
}

function shiftDay(delta) {
  const [year, month, day] = board.dateStr.split("-").map(Number);
  setPlaybackDate(localDateStr(new Date(year, month - 1, day + delta)));
}

/* ---------- 抓图 ---------- */

async function snapshotSelected() {
  const cam = board.cells[board.selected];
  const live = liveFrames.get(board.selected);
  if (board.mode !== "live" || !cam || !live) {
    setBoardNote("抓图需要选中格处于实时模式且已经出画面。", "warn");
    return;
  }
  const url = `${GO2RTC_ORIGIN}/api/frame.jpeg?src=${encodeURIComponent(live.stream)}`;
  const now = new Date();
  const safeLabel = cam.label.replace(/[\\/:*?"<>|]/g, "_"); // Windows 文件名禁用字符
  const filename = `${safeLabel}_${localDateStr(now)}_${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}.jpg`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const href = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(href), 5000);
    setBoardNote(`已抓拍 ${cam.label}，正在下载。`);
  } catch {
    // go2rtc 在 1984 是跨源，取不到 blob 时退化成新标签打开，仍能另存。
    window.open(url, "_blank", "noopener");
    setBoardNote("已在新标签打开抓图（跨源无法直接下载，可右键另存）。");
  }
}

/* ---------- 开关与接入 ---------- */

/* ---------- 收纳边条 ---------- */

function renderRail() {
  if (board.dock !== "rail") return; // 只在收纳态维护这段 DOM
  const chips = board.cells
    .map((cam, idx) => ({ cam, idx }))
    .filter((entry) => entry.cam);
  BOARD.railBadge.textContent =
    board.mode === "live"
      ? `画面\n${chips.length}路`
      : `画面\n${(board.dateStr || "").slice(5) || "—"}`;
  BOARD.railEmpty.hidden = chips.length > 0;
  BOARD.railChips.replaceChildren();
  chips.forEach(({ cam, idx }) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "mb-rail-chip";
    chip.dataset.idx = String(idx);
    if (cam.gb) chip.dataset.gb = cam.gb;
    chip.dataset.state = !cam.playable || cellErrors.has(idx) ? "warn" : "ok";
    chip.title =
      [cam.label, cam.floorLabel, cam.place, cam.gb || "无国标码"]
        .filter(Boolean)
        .join(" · ") + "\n单击展开看板并选中该格";
    const num = document.createElement("span");
    num.textContent = String(idx + 1);
    const dot = document.createElement("i");
    dot.className = "st";
    chip.append(num, dot);
    chip.addEventListener("click", () => {
      board.selected = idx;
      setDock("expanded");
    });
    chip.addEventListener("mouseenter", () => setSceneHighlightByGb(cam.gb, true));
    chip.addEventListener("mouseleave", () => setSceneHighlightByGb(cam.gb, false));
    BOARD.railChips.append(chip);
  });
}

/* ---------- 挂起 / 恢复：收纳态的资源语义 ---------- */

/**
 * 收纳/关闭时退掉浏览器端资源。
 * 实时只卸 iframe，不停 /api/live/keep —— serve_live 的 warmer 只维持连接不解码，
 * 温流留着，展开时 /api/play 走 reused 分支，出画在 1 秒级。
 * 回放的原生悬浮窗没有可靠的隐藏 API，锚点消失后会漂到屏幕上乱的位置，
 * 所以必须真销毁、真还槽位，只把时刻和倍速留成快照。
 */
async function suspendCells(fullRelease) {
  board.pbWasActive = playbackCells.size > 0;
  // 关看板 / 收纳同样要逐个销毁原生窗（24 路 ≈ 一分半）。不报进度的话，
  // 用户点了 × 看着界面不动，会以为卡死。setBoardNote 在 closed 分支会被清掉，
  // 那正好是"关完了"的时刻。
  const mounted = [...Array(board.split).keys()].filter(
    (i) => playbackCells.has(i) || liveFrames.has(i),
  );
  let done = 0;
  reportUnmountProgress(0, mounted.length);
  for (let idx = 0; idx < board.split; idx += 1) {
    // eslint-disable-next-line no-await-in-loop
    await unmountCell(idx, { keepReservation: true });
    if (mounted.includes(idx)) reportUnmountProgress(++done, mounted.length);
  }
  if (fullRelease) {
    board.cells = board.cells.map(() => null);
    board.cellSec = {};        // 通道全清，独立时刻一起清
    // 已经在网络上的那一次 keep 还可能落地；先让它落完，释放的 marker 才最新。
    await new Promise((resolve) => setTimeout(resolve, 250));
    releaseAllLive();
    board.segs = {};
    board.pbWasActive = false;
    board.playing = false;
    cellErrors.clear();
  }
}

async function resumeCells() {
  const generation = board.generation;
  for (let idx = 0; idx < board.split; idx += 1) {
    const cam = board.cells[idx];
    if (!cam) {
      setCellMessage(idx, idx === board.selected ? "已选中 · 点击场景点位接入" : "点击选中此格");
      continue;
    }
    if (!cam.playable) {
      setCellMessage(
        idx,
        unavailableCameraMessage(cam),
      );
      continue;
    }
    if (board.mode === "live") {
      // eslint-disable-next-line no-await-in-loop
      await mountLive(idx, generation);
    } else if (board.pbWasActive) {
      // eslint-disable-next-line no-await-in-loop
      await mountPlayback(idx, generation);
    } else {
      setCellMessage(idx, "已暂停 · 点 ▶ 继续");
    }
  }
  if (board.mode === "playback" && board.pbWasActive && playbackCells.size) {
    // 跳回收纳前的时刻，而不是从头播。★ 按**每路各自的**时刻恢复，
    // 否则收一次看板再展开，用户摆开的错位就被抹平了。
    for (const idx of [...playbackCells.keys()]) {
      // eslint-disable-next-line no-await-in-loop
      await seekCell(idx, cellSecOf(idx)).catch(() => {});
    }
    board.playing = true;
  }
  paintAllCells();
  updatePlayButton();
}

/**
 * 原生悬浮窗按 DOM 锚点几何定位，容器尺寸一变就必须销毁重建。
 * 分屏切换走 renderGrid 已经天然重建，这里管的是"通道不变但布局变了"
 * 的情况：拖宽、展开↔剧场。
 */
async function detachPlaybackForGeometry() {
  if (board.mode !== "playback" || !playbackCells.size) return [];
  const indices = [...playbackCells.keys()];
  for (const idx of indices) {
    // eslint-disable-next-line no-await-in-loop
    await unmountCell(idx, { keepReservation: true });
    setCellMessage(idx, "画面重建中…");
  }
  return indices;
}

async function reattachPlayback(indices) {
  if (!indices.length) return;
  // 快照主时刻**和每路的偏移**：重建原生窗要花几秒，期间走时循环还在推进，
  // 不快照的话每拖一次宽度、每切一次剧场，时刻就往前漂一截。
  const at = board.currentSec;
  const atCells = { ...board.cellSec };
  const generation = board.generation;
  for (const idx of indices) {
    // eslint-disable-next-line no-await-in-loop
    await mountPlayback(idx, generation);
  }
  board.currentSec = at;
  board.cellSec = atCells;
  for (const idx of [...playbackCells.keys()]) {
    // eslint-disable-next-line no-await-in-loop
    await seekCell(idx, cellSecOf(idx)).catch(() => {});
  }
  paintAllCells();
  updatePlayhead();
}

async function rebuildPlaybackGeometry() {
  const indices = await detachPlaybackForGeometry();
  await nextFrame();
  await reattachPlayback(indices);
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * 有原生悬浮窗在场时关掉几何过渡动画：那是操作系统级窗口，
 * 追不上 CSS 过渡的中间帧，会在动画期间漂到错误位置。
 */
function applyAnimGate() {
  if (board.mode === "playback" && playbackCells.size > 0) app.dataset.anim = "off";
  else delete app.dataset.anim;
}

/**
 * 等看板的过渡/入场动画跑完，再去建原生悬浮窗。
 *
 * ★ 上面那道 `applyAnimGate` 有个它自己防不住的缺口：条件是「**已经**有原生窗」，
 *   而**第一次挂载时 `playbackCells.size === 0`**，门是开的 —— 于是
 *   `.monitor-board` 正跑 `width 300ms`、每个格子正跑 `mbCellIn`（位移 300ms
 *   + 最多 95ms 错峰），偏偏就在这时候去 `createCell`。
 *
 *   imosPlayer 的悬浮窗是按 DOM 锚点的 `getBoundingClientRect()` 挖孔的，
 *   而**那个矩形是含 transform 的**：动画跑到一半量出来的位置是错的，
 *   窗要么挖歪、要么建不出来。用户报的「回放有时候放不出来」就是这个 ——
 *   **"有时候"正是竞态的签名**：机器快、动画早跑完就正常，慢一点就中招。
 *
 *   修法不是把动画关掉（那是用户 2026-09-06 专门要的平滑效果），而是
 *   **让动画先跑完再建窗**：动画期间格子显示「画面准备中…」占位，
 *   几何稳定后才挖孔。两边都要。
 *
 * 用 `getAnimations()` 等它们自己结束，比写死一个延时准 —— 以后改动画时长
 * 这里不用跟着改。两个必须的保护：
 *   ① 过滤掉 `iterations === Infinity`（「准备中…」的转圈是无限动画，会等到死）；
 *   ② 仍然设总上限，动画被别的东西卡住时不能连累取流。
 */
async function boardAnimationsSettled(capMs = 600) {
  if (typeof app.getAnimations !== "function") return;   // 老浏览器：直接放行
  const pending = app.getAnimations({ subtree: true })
    .filter((anim) => {
      const timing = anim.effect?.getTiming?.();
      return timing && timing.iterations !== Infinity;
    })
    .map((anim) => anim.finished.catch(() => {}));        // 被取消也算结束
  if (!pending.length) return;
  await Promise.race([
    Promise.all(pending),
    new Promise((resolve) => { setTimeout(resolve, capMs); }),
  ]);
}

/* ---------- 四态切换 ---------- */

async function setDock(next) {
  if (board.busy || next === board.dock) return;
  const prev = board.dock;
  board.busy = true;
  board.closing = next === "closed";
  try {
    // 先关动画门（此时原生窗还在，能正确判定），再动任何几何。
    applyAnimGate();
    const leavingVisible = next === "rail" || next === "closed";
    // 展开↔剧场：通道不变但容器尺寸变了，原生窗必须"先拆 → 布局到位 → 再建"。
    const detached = leavingVisible ? [] : await detachPlaybackForGeometry();
    if (leavingVisible) await suspendCells(next === "closed");

    board.dock = next;
    if (next === "closed") {
      BOARD.root.hidden = true;
      delete app.dataset.board;
      setBoardNote("");
    } else {
      BOARD.root.hidden = false;
      app.dataset.board = next;
    }
    applyDockGeometry(dockWidthPx(next));
    BOARD.rail.hidden = next !== "rail";
    BOARD.body.hidden = next === "rail" || next === "closed";
    BOARD.resize.hidden = next !== "expanded";
    BOARD.theater.classList.toggle("active", next === "theater");
    renderRail();

    if ((next === "expanded" || next === "theater") && (prev === "rail" || prev === "closed")) {
      await resumeCells();
    } else if (detached.length) {
      await nextFrame(); // 等新宽度落到布局上，原生窗才能量到正确锚点
      await reattachPlayback(detached);
    }
  } finally {
    board.busy = false;
  }
  // 画布宽度变了，正交相机必须重算；ResizeObserver 会覆盖过渡的每一帧。
  requestAnimationFrame(resize);
  updateSummary();
}

function closeBoard() {
  return setDock("closed");
}

/** B 键 / 收纳按钮：展开态收起，收纳态展开，关闭态直接展开。 */
function toggleDockShortcut() {
  if (board.dock === "closed") setDock("expanded");
  else if (board.dock === "rail") setDock("expanded");
  else setDock("rail");
}

/** Esc 逐级退：剧场 → 展开 → 收纳。收纳态不自动关闭，关闭要显式点 ×。 */
function stepDockDown() {
  if (board.dock === "theater") setDock("expanded");
  else if (board.dock === "expanded") setDock("rail");
}

/* ---------- 单画面剧场 ---------- */

/** 双击点位/画面：把该通道提到 1 分屏并进入剧场态。 */
async function focusChannelSingle(cam) {
  if (board.busy || !cam) return;
  board.busy = true;
  try {
    applyAnimGate();
    board.generation += 1;
    for (let idx = 0; idx < board.split; idx += 1) {
      // eslint-disable-next-line no-await-in-loop
      await unmountCell(idx, { keepReservation: true });
    }
    // 独立时刻跟着**相机**走，不跟着格子号走：这台原来在第 N 格、现在挪到第 0 格，
    // 它自己那个时刻必须跟过来，否则一进剧场就被弹回主时刻。
    const wasAt = board.cells.findIndex((c) => c && c.gb === cam.gb);
    const carried = wasAt >= 0 ? board.cellSec[wasAt] : undefined;
    board.cellSec = {};
    if (carried !== undefined) board.cellSec[0] = carried;
    board.cells = [cam];
    board.split = 1;
    board.selected = 0;
    syncLiveReservation();
    BOARD.splitButtons.forEach((button) => {
      button.classList.toggle("active", Number(button.dataset.split) === 1);
    });
    await renderGrid();
  } finally {
    board.busy = false;
  }
  await setDock("theater");
  renderChannels();
  refreshRecordSegments();
}

/* ---------- 3D ↔ 看板双向高亮 ---------- */

let boardHoverMesh = null;

function findCameraMesh(gb) {
  if (!gb) return null;
  return (
    pickables.find(
      (object) =>
        CAMERA_PICK_KINDS.has(object.userData?.kind) && object.userData?.cameraData?.gb === gb,
    ) ?? null
  );
}

/** 看板 → 3D：悬停格子/芯片时点亮场景里对应的相机点位。 */
function setSceneHighlightByGb(gb, active) {
  if (!active) {
    if (boardHoverMesh) setHoverHighlight(boardHoverMesh, false);
    boardHoverMesh = null;
    return;
  }
  const mesh = findCameraMesh(gb);
  if (!mesh || mesh === boardHoverMesh) return;
  if (boardHoverMesh) setHoverHighlight(boardHoverMesh, false);
  boardHoverMesh = mesh;
  setHoverHighlight(mesh, true);
}

/** 3D → 看板：悬停场景点位时高亮已接入的那一格与边条芯片。 */
function setBoardHighlightByGb(gb) {
  const targetIdx = gb ? board.cells.findIndex((cam) => cam?.gb === gb) : -1;
  [...BOARD.grid.children].forEach((el, idx) => {
    el.classList.toggle("hl", idx === targetIdx);
  });
  [...BOARD.railChips.children].forEach((chip) => {
    chip.classList.toggle("hl", Number(chip.dataset.idx) === targetIdx);
  });
}

/**
 * 批量卸载时报进度。
 *
 * 原生窗必须**一个一个**销毁（playStop → 让它吃掉命令 → 摘锚点 → 还槽位），
 * 实测单格约 3.5 秒；4 分屏时无所谓，24 分屏就是一分半。中间不说话，用户
 * 只会看到界面僵住，然后去点第二次、第三次 —— 每一次都排在同一条原生队列后面，
 * 越点越久。所以这里必须报进度。
 */
function reportUnmountProgress(done, total) {
  if (total < 4) return;                       // 小分屏一瞬间的事，不用打扰
  setBoardNote(`正在释放画面 ${done}/${total}…（原生播放器只能逐个关，请稍候）`);
}

async function clearAllChannels() {
  if (board.busy) return;
  board.busy = true;
  try {
    board.generation += 1;
    board.playing = false;
    const mounted = [...Array(board.split).keys()].filter(
      (i) => playbackCells.has(i) || liveFrames.has(i),
    );
    let done = 0;
    reportUnmountProgress(0, mounted.length);
    for (let idx = 0; idx < board.split; idx += 1) {
      // eslint-disable-next-line no-await-in-loop
      await unmountCell(idx, { keepReservation: true });
      if (mounted.includes(idx)) reportUnmountProgress(++done, mounted.length);
    }
    board.cells = board.cells.map(() => null);
    board.cellSec = {};        // 同上：停止即清空各路偏移
    board.selected = 0;
    syncLiveReservation();
    board.segs = {};
    await renderGrid();
    renderChannels();
  } finally {
    board.busy = false;
  }
  updatePlayButton();
  setBoardNote("已清空所有通道。");
}

function pulseCell(idx) {
  const el = cellEl(idx);
  if (!el) return;
  el.classList.remove("pulse");
  void el.offsetWidth; // 强制重排，连点同一格也能重放动画
  el.classList.add("pulse");
  setTimeout(() => el.classList.remove("pulse"), 700);
}

function pulseRailChip(idx) {
  const chip = BOARD.railChips.querySelector(`[data-idx="${idx}"]`);
  if (!chip) return;
  chip.classList.remove("just-added");
  void chip.offsetWidth; // 强制重排，连点同一格也能重放动画
  chip.classList.add("just-added");
  setTimeout(() => chip.classList.remove("just-added"), 700);
}

/** 接入到当前选中格，然后把选中位推到下一个空格（连点即可铺满）。 */
async function assignCamera(cam) {
  if (board.dock === "closed") await setDock("expanded");

  // 同一路已经在板上就不占第二格，这也让双击进剧场有唯一目标。
  // 注意：这里刻意不改 selected —— 早期版本把选中位挪到已占用的那一格，
  // 结果用户接入下一路新相机时直接把它覆盖掉了。只做提示，不动落点。
  const existing = cam.gb ? board.cells.findIndex((value) => value?.gb === cam.gb) : -1;
  if (existing >= 0) {
    if (board.dock === "rail") pulseRailChip(existing);
    else pulseCell(existing);
    showToast(`${cam.label} 已在通道 ${existing + 1}`);
    return;
  }

  const idx = board.selected;
  board.cells[idx] = cam;
  setCellSec(idx, null);   // 新接入的相机从主时刻起播，不继承上一位租客的偏移
  cellErrors.delete(idx);
  syncLiveReservation();
  let next = board.cells.findIndex((value, i) => i > idx && !value);
  if (next < 0) next = board.cells.findIndex((value) => !value);
  board.selected = next < 0 ? idx : next;

  if (board.dock === "rail") {
    // 收纳态只登记通道，不起浏览器端解码：3D 巡查与通道编排解耦，
    // 连点几个点位铺满后再展开看。
    renderRail();
    pulseRailChip(idx);
    showToast(`已接入通道 ${idx + 1} · ${cam.label}，点边条查看`);
  } else {
    await mountCell(idx);
    paintAllCells();
  }
  renderChannels();
  refreshRecordSegments();
}

/**
 * 车库/楼层相机点击入口。无国标码的点位取不到流，接入后直接说明原因，
 * 不假装能播。
 */
function openSceneCamera(item, context = {}) {
  const cam = normalizeCamera(item, context);
  lastCameraRequest = {
    id: cam.id,
    label: cam.label,
    place: cam.place,
    gb: cam.gb,
    type: cam.type,
    floor: cam.floorId,
    requestedAt: new Date().toISOString(),
  };
  window.dispatchEvent(
    new CustomEvent("campus:open-camera", { detail: { ...lastCameraRequest } }),
  );
  assignCamera(cam);
}

BOARD.close.addEventListener("click", () => {
  closeBoard();
});
BOARD.collapse.addEventListener("click", () => setDock("rail"));
BOARD.expand.addEventListener("click", () => setDock("expanded"));
// 整条收纳边条都可以点开 —— 原来只有那个 32px 的小箭头能点，
// 边条上其余 90% 的面积是死的，用户以为看板关掉就回不来了。
BOARD.rail.addEventListener("click", (event) => {
  if (event.target.closest("button")) return;   // 通道 chip 有自己的点击语义
  if (board.dock === "rail") setDock("expanded");
});
BOARD.theater.addEventListener("click", () =>
  setDock(board.dock === "theater" ? "expanded" : "theater"),
);
BOARD.modeButtons.forEach((button) => {
  button.addEventListener("click", () => setBoardMode(button.dataset.boardMode));
});
BOARD.splitButtons.forEach((button) => {
  button.addEventListener("click", () => setSplit(Number(button.dataset.split)));
});
BOARD.clear.addEventListener("click", () => clearAllChannels());
BOARD.prevDay.addEventListener("click", () => shiftDay(-1));
BOARD.nextDay.addEventListener("click", () => shiftDay(1));
BOARD.date.addEventListener("change", (event) => {
  if (event.target.value) setPlaybackDate(event.target.value);
});
BOARD.play.addEventListener("click", () => togglePlayback());
BOARD.stop.addEventListener("click", () => stopPlayback());
// 相对位移，各路保持自己的偏移（见 nudgeAll）。
BOARD.back10.addEventListener("click", () => nudgeAll(-10));
BOARD.fwd10.addEventListener("click", () => nudgeAll(10));
// 把被单独挪开的路全部拉回主时刻。
if (BOARD.align) {
  BOARD.align.addEventListener("click", () => seekAll(board.currentSec));
  BOARD.align.disabled = true;
}
BOARD.speed.addEventListener("change", (event) => {
  board.speed = Number.parseFloat(event.target.value) || 1;
  playbackCells.forEach((entry) => {
    try {
      window.PlaybackSDK.setSpeed(entry.cellId, board.speed);
    } catch {
      /* 单格失败不影响其他通道 */
    }
  });
});

// 标尺拖动 = **所有通道一起**定位（单路定位在 bindChannelDrag）。
// 这个手势原来挂在盖住全部通道行的 .mb-hit 上，那块盖板把行上的指针事件
// 全吃了，所以"只拖一路"做不出来。删掉盖板后，同步手势收到标尺这一条。
let timelineDragging = false;
function seekFromClientX(clientX) {
  const rect = BOARD.ruler.getBoundingClientRect();
  if (rect.width <= 0) return;
  seekAll(((clientX - rect.left) / rect.width) * DAY_SECONDS);
}
BOARD.ruler.addEventListener("pointerdown", (event) => {
  timelineDragging = true;
  BOARD.ruler.setPointerCapture(event.pointerId);
  seekFromClientX(event.clientX);
});
BOARD.ruler.addEventListener("pointermove", (event) => {
  if (!timelineDragging) return;
  const rect = BOARD.ruler.getBoundingClientRect();
  board.currentSec = clampSec(
    ((event.clientX - rect.left) / Math.max(rect.width, 1)) * DAY_SECONDS,
  );
  board.cellSec = {};   // 同步拖动时各路跟着走，别让旧偏移在松手前闪一下
  updatePlayhead();
});
BOARD.ruler.addEventListener("pointerup", (event) => {
  if (!timelineDragging) return;
  timelineDragging = false;
  BOARD.ruler.releasePointerCapture(event.pointerId);
  seekFromClientX(event.clientX);
});

/* ---------- 拖动改宽 ---------- */

/** 三个吸附点：最小、默认 44vw、宽 56vw。 */
function snapBoardWidth(px) {
  const targets = [360, Math.min(560, innerWidth * 0.44), innerWidth * 0.56];
  const hit = targets.find((target) => Math.abs(px - target) <= 24);
  return clampBoardWidth(hit ?? px);
}

function persistBoardWidth(px) {
  try {
    localStorage.setItem(BOARD_WIDTH_KEY, String(px));
  } catch {
    /* 隐私模式下写不进就算了，不影响功能 */
  }
}

let widthDrag = null;

BOARD.resize.addEventListener("pointerdown", (event) => {
  if (board.dock !== "expanded") return;
  event.preventDefault();
  // 回放且有原生窗在场时不跟手：只画预览线，松手一次性提交并重建窗格。
  const deferred = board.mode === "playback" && playbackCells.size > 0;
  widthDrag = { deferred, px: null, ghost: null, pointerId: event.pointerId };
  BOARD.resize.setPointerCapture(event.pointerId);
  BOARD.resize.classList.add("dragging");
  if (deferred) {
    const ghost = document.createElement("div");
    ghost.className = "mb-resize-ghost";
    document.body.append(ghost);
    widthDrag.ghost = ghost;
  }
});

BOARD.resize.addEventListener("pointermove", (event) => {
  if (!widthDrag) return;
  const px = clampBoardWidth(innerWidth - event.clientX);
  widthDrag.px = px;
  if (widthDrag.deferred) widthDrag.ghost.style.left = `${innerWidth - px}px`;
  else applyDockGeometry(px);
});

async function endWidthDrag(event) {
  if (!widthDrag) return;
  const drag = widthDrag;
  widthDrag = null;
  BOARD.resize.classList.remove("dragging");
  try {
    BOARD.resize.releasePointerCapture(drag.pointerId);
  } catch {
    /* 指针已经不在了 */
  }
  drag.ghost?.remove();
  const raw = drag.px ?? clampBoardWidth(innerWidth - (event?.clientX ?? 0));
  const snapped = snapBoardWidth(raw);
  persistBoardWidth(snapped);
  applyDockGeometry(snapped);
  requestAnimationFrame(resize);
  // 容器几何变了，原生悬浮窗必须按新锚点重建。
  if (!board.busy) await rebuildPlaybackGeometry();
}

BOARD.resize.addEventListener("pointerup", endWidthDrag);
BOARD.resize.addEventListener("pointercancel", endWidthDrag);
BOARD.resize.addEventListener("dblclick", async () => {
  try {
    localStorage.removeItem(BOARD_WIDTH_KEY);
  } catch {
    /* 同上 */
  }
  applyDockGeometry(dockWidthPx(board.dock));
  requestAnimationFrame(resize);
  if (!board.busy) await rebuildPlaybackGeometry();
});

/* ---------- 快捷键 ---------- */

window.addEventListener("keydown", (event) => {
  const target = event.target;
  if (target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key;
  if (key === "r" || key === "R") {
    event.preventDefault();
    setNavMode(navMode === "pan" ? "orbit" : "pan");
    return;
  }
  if (key === "b" || key === "B") {
    event.preventDefault();
    toggleDockShortcut();
    return;
  }
  if ((key === "t" || key === "T") && isBoardVisible()) {
    event.preventDefault();
    setDock(board.dock === "theater" ? "expanded" : "theater");
    return;
  }
  if (key === "Escape" && (board.dock === "theater" || board.dock === "expanded")) {
    event.preventDefault();
    stepDockDown();
    return;
  }
  if (key === " " && isBoardVisible() && board.mode === "playback") {
    event.preventDefault();
    togglePlayback();
    return;
  }
  if (/^[1-9]$/.test(key) && isBoardVisible()) {
    const idx = Number(key) - 1;
    if (idx >= board.split) return;
    event.preventDefault();
    if (board.dock === "rail") {
      board.selected = idx;
      setDock("expanded");
    } else {
      selectCell(idx);
    }
  }
});

// 关页/刷新时释放实时流与回放槽位，避免服务端上限被占死。
window.addEventListener("pagehide", () => {
  releaseAllLive();
  if (window.PlaybackSDK) {
    try {
      window.PlaybackSDK.destroyAll();
    } catch {
      /* 卸载阶段尽力而为 */
    }
  }
});

function initBoard() {
  applyDockGeometry(dockWidthPx(board.dock));
  board.dateStr = localDateStr(new Date());
  BOARD.date.value = board.dateStr;
  const now = new Date();
  board.currentSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  renderRuler();
  renderGrid();
  renderChannels();
  updatePlayButton();

  board.keepTimer = setInterval(keepLiveAlive, LIVE_KEEPALIVE_MS);
  // 回放游标本地推进：SDK 没有可靠的进度回读，图例里已注明这是推算值。
  board.tickTimer = setInterval(() => {
    if (board.mode !== "playback" || !board.playing) return;
    // 收纳/切剧场/拖宽期间正在拆建原生窗，画面并没有在放，游标也不能走——
    // 否则一次 5 秒的重建在 4 倍速下会把时刻推走 20 秒。
    if (board.busy) return;
    // 主时刻和**每一路各自的时刻**一起走。只推主时刻的话，被单独挪开的那几路
    // 数字会定住不动，看起来像卡死了。
    board.currentSec = (board.currentSec + board.speed) % DAY_SECONDS;
    Object.keys(board.cellSec).forEach((k) => {
      board.cellSec[k] = (board.cellSec[k] + board.speed) % DAY_SECONDS;
    });
    updatePlayhead();
  }, 1000);
  // go2rtc 重启后旧 iframe 不会自行恢复，检测到进程代次变化时重挂实时画面。
  // 收纳态没有观众，不做无谓的恢复：展开时按当时的 generation 重挂，天然自愈。
  board.watchTimer = setInterval(async () => {
    if (board.mode !== "live" || board.dock === "closed" || board.dock === "rail") return;
    if (board.busy || !liveFrames.size) return;
    let status;
    try {
      status = await fetch("/api/live/status", { cache: "no-store" }).then((r) => r.json());
    } catch {
      return;
    }
    if (!status?.go2rtc?.up) return;
    const generation = status.go2rtc.generation;
    const stale = [...liveFrames.entries()].filter(([, info]) => info.generation !== generation);
    for (const [idx] of stale) {
      // eslint-disable-next-line no-await-in-loop
      await mountLive(idx, board.generation);
    }
  }, GO2RTC_WATCH_MS);
}

function openVerifiedOutdoorCamera(item) {
  if (!item?.verified) return;
  if (window.parent !== window) {
    window.parent.postMessage(
      {
        type: "campus:open-camera",
        camera: {
          id: item.weak_id || item.place,
          label: item.display_label,
          place: item.place,
          gb: item.gb,
          type: item.type,
          requestedAt: new Date().toISOString(),
        },
      },
      "*",
    );
  }
  pageHeading.textContent = `室外摄像机 · ${item.display_label}`;
  detailTitle.textContent = item.display_label;
  detailDescription.textContent = `${item.place}。身份来自摄像机台账，位置与方向来自室外安防 CAD。`;
  floorActions.hidden = true;
  floorActions.replaceChildren();
  clearFocusButton.hidden = false;
  clearFocusButton.textContent = "返回园区";
  // 室外相机与车库/楼层相机走同一块看板，交互完全一致。
  openSceneCamera(
    {
      id: item.weak_id || item.display_label,
      display_label: item.display_label,
      place: item.place,
      gb: item.gb,
      type: item.type,
      draft: false,
    },
    { floorLabel: "室外" },
  );
}

function addBuilding(building) {
  const group = new THREE.Group();
  group.name = building.id;
  group.userData = { kind: "building-group", building };
  const center = centroid(building.scene_polygon_m);
  const floors = buildingFloors(building);
  const color = BUILDING_COLORS[building.id] ?? BUILDING_COLORS.B1;

  if (building.id === "B5" && building.floor_groups) {
    // 5号楼保留 P1 楼层组自动配准外形（局部包络，非逐层权威墙体）；
    // 逐层权威 3D 仍通过 floors_list 的 floor-actions 进入。
    //
    // 逐层组带 `draft` 标记：1F/2F 有权威闭合环（散水环 / 结构板边），
    // 3F 以上的塔楼没有——P1 是 AB 双塔且只有 A 塔图纸，那三层的轮廓是推的。
    // 推的部分必须一眼看出来，用和 9号楼草模同一套表达（琥珀边 + 更透），
    // 不许让它跟权威体块长得一样。
    // ★ 2026-09-07 用户："5号楼要有炸开的功能"。
    //   它走的是 floor_groups 这条分支（AB 双塔 + 裙房，每层形状不一样），
    //   而炸开靠的是 floorMeshesByBuilding 那张表 —— 这条分支从来没往里登记，
    //   所以 5号楼是唯一一栋点进去不炸开的楼。
    //
    //   不能改成走上面那条通用分支（那条按 building.scene_polygon_m 逐层拉薄片，
    //   会把 AB 双塔压成一个大方块，外形直接错）。正确做法是**保留分组形状**，
    //   只把每块按它所属的楼层登记进炸开表：同一层的 A/B 两块共用一个 floorIndex，
    //   炸开时一起抬，看起来就是"这一层整体升起来"。
    const b5Meshes = [];
    const floorOrder = floors.map((f) => f.label ?? f.id);
    building.floor_groups.forEach((floorGroup) => {
      const isDraft = Boolean(floorGroup.draft);
      const mesh = extrudedMesh(
        floorGroup.scene_polygon_m,
        floorGroup.height_m,
        color,
        {
          opacity: isDraft ? 0.62 : 0.8,
          edgeColor: isDraft ? 0xffd47a : 0x83f5df,
        },
      );
      mesh.position.y = floorGroup.base_y_m;
      mesh.userData.floorGroup = floorGroup.id;
      mesh.userData.draft = isDraft;
      // 这一块属于哪一层：floor_groups 里写着 `floor: "3F"`（A/B 两块同值）
      const label = floorGroup.floor ?? (floorGroup.floors || [])[0] ?? null;
      const index = label ? floorOrder.indexOf(label) : -1;
      const floor = index >= 0 ? floors[index] : null;
      mesh.userData.baseY = mesh.position.y;
      mesh.userData.targetY = mesh.position.y;
      mesh.userData.floorIndex = index >= 0 ? index : 0;
      mesh.userData.floorId = floor?.id ?? floorGroup.id;
      // ★ **5号楼做的一直是 A 塔**（用户 2026-09-13 澄清）：图纸、点位、房间名
      //   全部取自 A 塔那一幅，B 塔一份资料都没有。两座塔在 3D 里各是一块，
      //   之前点哪一块都进同一层 —— 于是点 B 塔会看到 A 塔的内容，是**错的信息**。
      //   B 塔现在和 3号楼一个待遇：点了只说"资料接入中"。
      const pendingTower = floorGroup.tower === "B";
      mesh.userData.pendingTower = pendingTower ? floorGroup.tower : null;
      registerPickable(mesh, pendingTower
        ? { kind: "tower-pending", building, tower: floorGroup.tower }
        : floor
          ? { kind: "building-floor", building, floor }
          : { kind: "building", building });
      group.add(mesh);
      if (index >= 0) b5Meshes.push(mesh);
    });
    if (b5Meshes.length) floorMeshesByBuilding.set(building.id, b5Meshes);
  } else if (floors.length > 0) {
    const floorHeight = building.height_m / floors.length;
    const meshes = [];
    // 楼栋级的 draft 要盖到每一层上：2号楼在总图的建筑轮廓线图层上根本没画，
    // 现在是按安防图范围摆的长方体占位（geometry_source=PLACEHOLDER_BOX）。
    // 它的楼层数据本身是真的（所以各层 floor.draft 是 false），
    // 但**外形是假的**——只看 floor.draft 会把占位体块画得和真楼一模一样。
    const shellIsDraft = Boolean(building.draft || building.placeholder_geometry);
    floors.forEach((floor, index) => {
      const isDraft = shellIsDraft || Boolean(floor.draft);
      const mesh = extrudedMesh(
        building.scene_polygon_m,
        floorHeight - Math.min(0.28, floorHeight * 0.2),
        color,
        { opacity: isDraft ? 0.62 : 0.8, edgeColor: isDraft ? 0xffd47a : color },
      );
      mesh.position.y = index * floorHeight;
      mesh.userData.baseY = mesh.position.y;
      mesh.userData.targetY = mesh.position.y;
      mesh.userData.floorIndex = index;
      mesh.userData.floorId = floor.id;
      // 楼层名不再做 3D 精灵：改由右侧面板按钮和悬停卡片承担，避免多层时密集堆叠。
      registerPickable(mesh, {
        kind: "building-floor",
        building,
        floor,
      });
      group.add(mesh);
      meshes.push(mesh);
    });
    floorMeshesByBuilding.set(building.id, meshes);
  } else {
    const mesh = extrudedMesh(
      building.scene_polygon_m,
      building.height_m,
      color,
      {
        opacity: building.draft ? 0.64 : 0.78,
        edgeColor: building.draft ? 0xffd47a : color,
      },
    );
    registerPickable(mesh, { kind: "building", building });
    group.add(mesh);
  }

  const label = textSprite(
    `${building.name} · ${building.floors}F`,
    building.draft ? "#ffd47a" : "#dcf6ff",
    0.95,
  );
  label.position.set(center.x, building.height_m + 6.5, center.z);
  group.userData.label = label;
  group.add(label);
  buildingGroups.set(building.id, group);
  surfaceRoot.add(group);
}

/**
 * 车库要素的实例化渲染。单层有上千个车位和柱子，逐个建 Mesh 会产生几千个
 * draw call；三层叠起来直接卡死。车位/柱用 InstancedMesh（各 1 个 draw call），
 * 车道和车位标线合并成单个 BufferGeometry。
 *
 * offsetX/offsetZ 把未居中的展示坐标平移到园区级包络的居中位置。
 */
/**
 * 垂直交通核（电梯厅 / 楼梯 / 前室）的配色与形态。
 *
 * 用户 2026-08-31：「地下车库每一层最重要的就是电梯厅，用电梯厅是最容易辨别
 * 地下车库的位置的」。确实：上千个车位和柱子长得一模一样，**只有电梯厅能和
 * 地上楼栋对上号**。所以它不能只是众多房间名里的一条，得是一眼看到的地标。
 *
 * 做法：地面一圈发光环 + 一根半透明光柱 + 常显文字牌。光柱高度取 12m，
 * 明显高于 2.8m 的墙和柱，俯视时不会被任何东西挡住。
 * 色值与核查页编辑器的 CORE_COLOR 保持一致，两处看到的是同一套颜色。
 */
const CORE_STYLE = {
  elevator_lobby: { color: 0xffd166, height: 13, radius: 3.2, label: "#ffd166", rank: 0 },
  stair:          { color: 0x7ee0a8, height: 9,  radius: 2.4, label: "#7ee0a8", rank: 1 },
  vestibule:      { color: 0x8fb6ff, height: 6,  radius: 1.8, label: "#8fb6ff", rank: 2 },
};

/**
 * 楼栋分区：该楼栋的电梯与前室在本层落在哪一片。
 *
 * ★ **这不是产权/管理分区。** 图纸上没有任何楼栋分区线，地下车道和车位是共用的。
 *   这个多边形是"该楼栋的电梯口都在这一带"的凸包，证据只到这一步。
 *   文案必须照这个口径写，写成"这块地属于X号楼"就是无中生有。
 *
 * 画法：地面一圈虚线描边 + 极淡填充。**不填实色** —— 一填就会盖住车位和车道，
 * 看起来像"这一片被划走了"，正是要避免的误读。
 */
const ZONE_COLORS = [0x7ee0a8, 0xffa8d2, 0x8fb6ff, 0xffd166, 0xa98bff];

/**
 * 这一层用哪份楼栋分区。
 *
 * ★ **图纸原文优先。** 地坪漆/交通设施竣工图在 `0-停车位` 图层上逐排车位写了
 *   「X号楼」，那是图纸自己说的；parking 那份是按电梯编号头部 P1/P2/T4 反推的，
 *   只能覆盖有电梯编号的那几个核。两份都在时用前者，并且**不叠着画**。
 */
function zonesFor(data) {
  const fromDrawing = data.__marking?.building_zones || [];
  if (fromDrawing.length) return fromDrawing;
  return data.building_zones || [];
}

function buildingZoneOverlay(data, floor, { dim = 1 } = {}) {
  const zones = zonesFor(data);
  const group = new THREE.Group();
  group.name = `${floor.id}-building-zones`;
  if (!zones.length) return group;
  const [offsetX, offsetZ] = floor.scene_center_m;
  const [extentX, extentZ] = floor.scene_extent_m ?? [200, 200];
  // 凸包只经过各核中心，直接画会紧贴电梯口。往外撑一点才像"一片区域"。
  const pad = THREE.MathUtils.clamp(Math.max(extentX, extentZ) * 0.035, 4, 12);

  zones.forEach((zone, index) => {
    let hull = (zone.hull_scene || []).map((p) => [p[0] - offsetX, p[1] - offsetZ]);
    // ★ 只有一个交通核的楼栋（2号楼在 B3/B4 就是这样）凸包退化成一个点，
    //   画不出多边形。补一个正八边形，让它也能被圈出来 —— 否则那栋楼在
    //   分区图上直接消失，看起来像"没查到"，其实是"只有一个电梯口"。
    if (hull.length === 1) {
      const [px, pz] = hull[0];
      const r = 6;
      hull = Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        return [px + Math.cos(a) * r, pz + Math.sin(a) * r];
      });
    }
    if (hull.length < 2) return;
    const cx = hull.reduce((a, p) => a + p[0], 0) / hull.length;
    const cz = hull.reduce((a, p) => a + p[1], 0) / hull.length;
    // 沿"离形心的方向"外扩，凸多边形上这等价于等距外扩，且不用做多边形 offset
    const grown = hull.map(([x, z]) => {
      const dx = x - cx;
      const dz = z - cz;
      const d = Math.hypot(dx, dz) || 1;
      return [x + (dx / d) * pad, z + (dz / d) * pad];
    });
    const color = zone.status === "owner_confirmed"
      ? ZONE_COLORS[index % ZONE_COLORS.length]
      : 0x8895a6;                       // 楼栋没确认的用中性灰，不给它一个"身份色"

    // 虚线描边。LineDashedMaterial 必须 computeLineDistances() 才有虚线效果。
    const pts = [];
    grown.forEach(([x, z]) => pts.push(x, 0.16, z));
    if (grown.length > 2) pts.push(grown[0][0], 0.16, grown[0][1]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    const line = new THREE.Line(geo, new THREE.LineDashedMaterial({
      color, dashSize: 3.2, gapSize: 2.2,
      transparent: true, opacity: 0.85 * dim, depthTest: false,
    }));
    line.computeLineDistances();
    line.material.userData.baseOpacity = 0.85 * dim;
    line.renderOrder = 9;
    line.raycast = () => {};
    group.add(line);

    // 极淡填充，只为了让"哪几块"一眼分得开。
    // ★ 有地坪漆区块时**不画**：那份是图纸漆线围出来的真实区域、而且已经按楼栋上了色，
    //   再叠一层凸包淡色只会把地面搞浑，而且凸包比真实区域大一圈，看着像越界。
    const hasPaint = (data.__marking?.paint_areas || []).length > 0;
    if (grown.length > 2 && !hasPaint) {
      const shape = new THREE.Shape();
      grown.forEach(([x, z], i) => (i ? shape.lineTo(x, z) : shape.moveTo(x, z)));
      shape.closePath();
      // 淡色填充的浓度按**分区块数**反比：分区少（2 块）时 0.13 才看得出，
      // 分区多（9 块，还互相有重叠）时同样的浓度叠起来会把整层洗成一片，
      // 车位车道全看不见了 —— B2 换成图纸原文分区后从 2 块变 6 块，就出过这个问题。
      const alpha = THREE.MathUtils.clamp(0.26 / Math.max(2, zones.length), 0.03, 0.13);
      const fill = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: alpha * dim,
          side: THREE.DoubleSide, depthWrite: false,
        }),
      );
      fill.material.userData.baseOpacity = alpha * dim;
      fill.rotation.x = Math.PI / 2;     // Shape 在 XY 平面上建，转到 XZ
      fill.position.y = 0.15;
      fill.renderOrder = 4;
      fill.raycast = () => {};
      group.add(fill);
    }
    group.userData.zones = zones;
  });
  return group;
}

/** 交通核标记。overview=true 时只画光柱不画字牌（总览态几十个字牌会糊成一片）。 */
function transportCoreMarkers(data, floor, { overview = false, dim = 1 } = {}) {
  const cores = data.transport_cores || [];
  const group = new THREE.Group();
  group.name = `${floor.id}-transport-cores`;
  if (!cores.length) return group;
  const [offsetX, offsetZ] = floor.scene_center_m;
  const [extentX, extentZ] = floor.scene_extent_m ?? [200, 200];
  // 380m 跨度的板上，按固定尺寸画的标记会小到看不见；按跨度放大。
  const s = THREE.MathUtils.clamp(Math.max(extentX, extentZ) / 200, 1, 2.4);

  cores.forEach((core) => {
    const style = CORE_STYLE[core.kind] || CORE_STYLE.vestibule;
    const x = core.scene[0] - offsetX;
    const z = core.scene[1] - offsetZ;

    // 光柱：双面 + 不写深度，从任何角度看都是一根通透的光。
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(style.radius * s, style.radius * s, style.height * s, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: style.color,
        transparent: true,
        opacity: 0.22 * dim,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    beam.material.userData.baseOpacity = 0.22 * dim;
    beam.position.set(x, (style.height * s) / 2, z);
    beam.renderOrder = 6;
    beam.raycast = () => {};
    group.add(beam);

    // 地面光环：告诉你"这根光柱落在哪个点上"，光柱本身在俯视时看不出落点。
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(style.radius * s * 0.92, style.radius * s * 1.25, 28),
      new THREE.MeshBasicMaterial({
        color: style.color,
        transparent: true,
        opacity: 0.75 * dim,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.material.userData.baseOpacity = 0.75 * dim;
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.09, z);
    ring.renderOrder = 7;
    ring.raycast = () => {};
    group.add(ring);

    // 光柱顶端一个实心小盘：俯视时光柱是一个圈，加个盘才有"这里有东西"的分量。
    const cap = new THREE.Mesh(
      new THREE.CircleGeometry(style.radius * s * 1.05, 24),
      new THREE.MeshBasicMaterial({
        color: style.color, transparent: true, opacity: 0.5 * dim,
        side: THREE.DoubleSide, depthWrite: false,
      }),
    );
    cap.material.userData.baseOpacity = 0.5 * dim;
    cap.rotation.x = -Math.PI / 2;
    cap.position.set(x, style.height * s, z);
    cap.renderOrder = 8;
    cap.raycast = () => {};
    group.add(cap);
  });
  return group;
}

/**
 * 楼栋分区的大字牌。挂在分区形心正上方，浮得比交通核还高。
 *
 * 文案分两档，**不能含糊**：
 *   「5号楼」          图纸电梯编号头部是 P1，映射到已确认的对外楼栋号
 *   「楼栋待确认」      有代号但代号本身没确认对应哪栋（P2/T5）
 * 副标题一律写「电梯分布区」，**不写"区域/地盘/管辖"** —— 证据只支持
 * "这些电梯口在这一带"，不支持"这块地是谁的"。
 */
function attachZoneLabels(group, data, floor, liftBase) {
  const zones = zonesFor(data);
  if (!zones.length) return;
  const [offsetX, offsetZ] = floor.scene_center_m;
  const [extentX, extentZ] = floor.scene_extent_m ?? [200, 200];
  const s = THREE.MathUtils.clamp(Math.max(extentX, extentZ) / 200, 1, 2.4);
  // 抬高只取 7×s：第一版取 22×s（≈28 m），等轴测投影下几块牌子全被推到画面
  // 中上方挤成一堆，看不出哪块牌子对应哪片区。贴着自己那片区才有意义。
  const attached = attachRoomLabels(
    group,
    zones.map((z) => ({ text: z.display_name, scene: z.scene_center })),
    liftBase + 7 * s,
    {
      className: "rlab zone-lab",
      priorityBoost: 9000,          // 高于电梯厅的 3000：永远不会被挤掉
      offsetX, offsetZ, append: true, kind: "zone",
    },
  );
  const start = attached.length - zones.length;
  zones.forEach((zone, i) => {
    const item = attached[start + i];
    if (!item) return;
    if (zone.status !== "owner_confirmed") item.el.classList.add("zone-unconfirmed");
    // 牌子的颜色跟地面那块区的颜色对上 —— 6 块区全一个绿色就分不清谁是谁。
    // 索引与 buildingZoneOverlay 里取色的索引必须是同一个（同一个 zones 数组顺序）。
    else {
      const hex = `#${ZONE_COLORS[i % ZONE_COLORS.length].toString(16).padStart(6, "0")}`;
      item.el.style.background = hex;
      item.el.style.borderColor = hex;
      item.el.style.boxShadow = `0 0 16px ${hex}55`;
    }
    const sub = document.createElement("span");
    sub.className = "zone-sub";
    // ★ 牌子上只放一句摘要，细节进 title。
    //   第一版把 21 台电梯编号全列在牌上，牌宽直接到 ~600px，
    //   贪心剔除时这一个框就压掉了十几个交通核字牌（17 个只剩 4 个）。
    //
    //   两种来源的措辞必须不一样，否则会把"图纸写的"和"我推的"混为一谈：
    //     drawing_text  图纸逐排车位写的「X号楼」→ 说"停车区"，给面积
    //     （缺省）      按电梯编号头部反推 → 只敢说"电梯分布区"
    sub.textContent = zone.source === "drawing_text"
      ? `停车区 · ${zone.label_count} 处标注${zone.area_m2 ? ` · ${zone.area_m2} m²` : ""}`
      : `电梯分布区 · ${zone.lift_code_count} 台`;
    item.el.appendChild(document.createElement("br"));
    item.el.appendChild(sub);
    item.el.title = `${zone.display_name}　电梯 ${zone.lift_code_count} 台\n`
      + `${zone.lift_codes_display}\n\n${zone.evidence}\n\n${zone.scope_note}`;
  });
}

/**
 * 交通核的文字牌走**屏幕空间 DOM**（和房间名同一套投影/剔除），不用 3D Sprite：
 * Sprite 的世界尺寸在 380m 跨度的板上要么小到看不清、要么大到糊住半层。
 * 优先级给一个很大的加成，保证它永远赢过普通房间名 —— 见 attachRoomLabels。
 */
function attachCoreLabels(group, data, floor, liftBase) {
  const cores = data.transport_cores || [];
  if (!cores.length) return;
  const [offsetX, offsetZ] = floor.scene_center_m;
  const [extentX, extentZ] = floor.scene_extent_m ?? [200, 200];
  const s = THREE.MathUtils.clamp(Math.max(extentX, extentZ) / 200, 1, 2.4);
  // 三类分别挂在自己光柱的顶上，高度和 CORE_STYLE 对齐
  ["elevator_lobby", "stair", "vestibule"].forEach((kind) => {
    const style = CORE_STYLE[kind];
    const items = cores.filter((c) => c.kind === kind);
    if (!items.length) return;
    const attached = attachRoomLabels(
      group,
      // display_name 已经带上了楼栋号（"5号楼·电梯厅"）或"（楼栋待确认）"，
      // 是构建期按**图纸上的电梯编号**判出来的，不是前端拼的。
      items.map((c) => ({ text: c.display_name || c.name, scene: c.scene })),
      liftBase + style.height * s + 1.6 * s,
      {
        className: `rlab core-lab core-${kind}`,
        // 电梯厅 3000 > 楼梯 2000 > 前室 1000 > 房间名（几十）
        priorityBoost: 3000 - style.rank * 1000,
        offsetX, offsetZ, append: true, kind: "core",
      },
    );
    // 第二行：这个核对应哪几台电梯（用户 2026-09-01 要求）。
    // 编号是图纸原文压缩来的（P1AD-01~07），**不是**前端拼出来的连号。
    const startCodes = attached.length - items.length;
    items.forEach((core, i) => {
      const item = attached[startCodes + i];
      if (!item || !core.lift_codes_display) return;
      const line = document.createElement("span");
      line.className = "core-lift-codes";
      line.textContent = core.lift_codes_display;
      item.el.appendChild(document.createElement("br"));
      item.el.appendChild(line);
    });
    // 凭什么说它是某号楼的：把图纸证据挂进 title，鼠标停上去能查。
    // 没有证据的核也要说清楚是"图上没写"，不能让人以为是程序没读到。
    const startAt = attached.length - items.length;
    items.forEach((core, i) => {
      const item = attached[startAt + i];
      if (!item) return;
      const ev = core.building_evidence || [];
      item.el.title = ev.length
        ? `楼栋依据：图纸电梯编号 ${ev.map((e) => e.text).join(" / ")}`
          + `（距本厅 ${Math.min(...ev.map((e) => e.dist_mm))}~${Math.max(...ev.map((e) => e.dist_mm))} mm）`
          + (core.building_owner_number
            ? ``
            : `\n图纸代号 ${core.building_drawing_code} 对应哪栋楼尚未确认，故不写楼号`)
        : `图纸上这个${core.name}周围没有电梯编号，无法判断属于哪栋楼`;
      attachCoreCameraLine(item, core, data.cameras);
    });
  });
}

/* ── 这个交通核有几台相机（2026-09-13）─────────────────────────────
   用户：「地下 3 层楼栋的电梯厅应该是有监控点位的，每一层都把电梯的监控点位加上」。

   ★ 先把事实摆清楚：**点位不缺**。地下三层产物里 603 台相机（583 台带真实国标码）
     一直在画、能点能取流，其中平台台账认定为电梯类的 88 台里已接入 86 台。
     缺的是**这台相机属于哪个电梯厅**这层关系 —— 交通核和相机是同一份产物里
     两个互不相干的数组，人站在电梯厅牌子前认不出旁边哪几个绿点是它的。

   关联直接按距离算，因为两者**在同一个产物、同一套场景坐标**里（不是跨产物配准，
   没有对不齐的风险）。半径是量出来的，不是拍的：

     有相机的电梯厅，最近的相机在 2.1~7.0 m
     没有的，最近的在 49 m 以外
     —— 中间是一个 40 m 的空档，取 8 m 落在空档里，怎么抖都不会误判。

   查不到就**明说"无点位"**，不留空白：空白会被读成"程序没算出来"，
   而这里的 0 是事实（6号楼那两个厅方圆 50 m 内确实一台都没有）。 */
const CORE_CAMERA_RADIUS_M = 8;
/** 电梯厅高亮块是个矩形，按它**外扩**这么多米收相机：装在门外几步的也算这个厅的。 */
const LOBBY_CAMERA_PAD_M = 4;

/** 把"几台点位"补成牌子的最后一行。`near` 由调用方按各自的形状算好。 */
function attachCameraCountLine(item, near, scopeText) {
  const line = document.createElement("span");
  line.className = near.length ? "core-cam-count" : "core-cam-none";
  line.textContent = near.length ? `📷 ${near.length} 台点位` : "📷 无点位";
  item.el.appendChild(document.createElement("br"));
  item.el.appendChild(line);
  const base = item.el.title ? `${item.el.title}\n` : "";
  item.el.title = base + (near.length
    ? `${scopeText}的点位：`
      + near.map((c) => `${c.place || c.id}${c.gb ? `（${c.gb}）` : "（无国标码）"}`).join("、")
    : `${scopeText}没有点位 —— 这是实情，不是没算出来`);
}

/** 交通核（点）：按半径收。用于没有 full3d 的层。 */
function attachCoreCameraLine(item, core, cameras) {
  const [cx, cz] = core.scene || [];
  if (!Number.isFinite(cx)) return;
  const near = (cameras || []).filter((cam) => {
    const s = cam.scene;
    return Array.isArray(s) && Math.hypot(s[0] - cx, s[1] - cz) <= CORE_CAMERA_RADIUS_M;
  });
  attachCameraCountLine(item, near, `${CORE_CAMERA_RADIUS_M} m 内`);
}

/**
 * full3d 的电梯厅高亮块（矩形）：按矩形外扩收。
 *
 * ★ 地下三层现在**全是 full3d**，而 `attachCoreLabels` 那条路在有 full3d 时
 *   整段不挂（免得和这里的楼栋号牌把"电梯厅"写两遍）。所以点位数必须挂在
 *   这块牌子上，挂在交通核牌子上等于没挂。
 *
 * 坐标：产物是 (x, y=图纸Y)，场景里 z = -y；相机的 `scene` 已经是场景系，
 * 两者同一套原点（实测相机确实落得进这些矩形），不需要再配准。
 */
function attachLobbyCameraLine(item, lobby, cameras) {
  const r = lobby.rect;
  if (!Array.isArray(r) || r.length < 4) return;
  const x0 = Math.min(r[0], r[2]) - LOBBY_CAMERA_PAD_M;
  const x1 = Math.max(r[0], r[2]) + LOBBY_CAMERA_PAD_M;
  const z0 = Math.min(-r[1], -r[3]) - LOBBY_CAMERA_PAD_M;
  const z1 = Math.max(-r[1], -r[3]) + LOBBY_CAMERA_PAD_M;
  const near = (cameras || []).filter((cam) => {
    const s = cam.scene;
    return Array.isArray(s) && s[0] >= x0 && s[0] <= x1 && s[1] >= z0 && s[1] <= z1;
  });
  attachCameraCountLine(item, near, `这一厅外扩 ${LOBBY_CAMERA_PAD_M} m 内`);
}

function parkingGeometry(data, floor, options = {}) {
  const { interactive = false, dim = 1 } = options;
  const [offsetX, offsetZ] = floor.scene_center_m;
  const group = new THREE.Group();
  group.name = `${floor.id}-parking`;

  // 车位：填充色块 + 描边。
  // 只画线框时，上千个亮蓝矩形在总览视角下和墙线混成一片，看起来就像"把车位
  // 标线当成了墙"。独立车库 viewer 的做法是深蓝填充块压住底、描边只做提亮，
  // 车位/车道/墙三层立刻分得开——这里对齐它。
  // 填充用 InstancedMesh 的扁平盒子（h=0.02），仍是 1 个 draw call。
  if (data.stalls.length > 0) {
    const stallFillMaterial = new THREE.MeshStandardMaterial({
      color: 0x2f5f8a,
      roughness: 0.72,
      metalness: 0.06,
      transparent: true,
      opacity: 0.9 * dim,
    });
    stallFillMaterial.userData.baseOpacity = 0.9 * dim;
    const stallFills = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      stallFillMaterial,
      data.stalls.length,
    );
    stallFills.name = `${floor.id}-stall-fills`;
    const fillMatrix = new THREE.Matrix4();
    data.stalls.forEach((stall, index) => {
      fillMatrix.makeScale(stall.width_m, 0.02, stall.depth_m);
      fillMatrix.setPosition(
        stall.scene[0] - offsetX,
        0.01,
        stall.scene[1] - offsetZ,
      );
      stallFills.setMatrixAt(index, fillMatrix);
    });
    stallFills.instanceMatrix.needsUpdate = true;
    // 车位编号：单层态把车位登记成可拾取，鼠标停上去出编号。
    // 一个 InstancedMesh 就够了 —— raycast 会给回 instanceId，据此反查是哪个车位。
    // （2069/2168 个车位有图纸编号，绑定规则见 build_parking_scene.py。）
    if (interactive) {
      registerPickable(stallFills, { kind: "parking-stall", floor, stalls: data.stalls });
    }
    group.add(stallFills);
  }

  // 车位标线：合并线段，一个 draw call。
  const stallPositions = [];
  data.stalls.forEach((stall) => {
    const hw = stall.width_m / 2;
    const hd = stall.depth_m / 2;
    const cx = stall.scene[0] - offsetX;
    const cz = stall.scene[1] - offsetZ;
    const corners = [
      [cx - hw, cz - hd],
      [cx + hw, cz - hd],
      [cx + hw, cz + hd],
      [cx - hw, cz + hd],
    ];
    for (let i = 0; i < 4; i += 1) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      stallPositions.push(a[0], 0.05, a[1], b[0], 0.05, b[1]);
    }
  });
  const stallGeometry = new THREE.BufferGeometry();
  stallGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(stallPositions, 3),
  );
  // 描边压到 0x6ea8d8：比填充亮一档即可，再亮就抢墙线。
  const stallMaterial = new THREE.LineBasicMaterial({
    color: 0x6ea8d8,
    transparent: true,
    opacity: 0.72 * dim,
  });
  stallMaterial.userData.baseOpacity = 0.72 * dim;
  const stallLines = new THREE.LineSegments(stallGeometry, stallMaterial);
  stallLines.name = `${floor.id}-stalls`;
  group.add(stallLines);

  // 结构柱：实例化。
  if (data.columns.length > 0) {
    const columnHeight = data.dimensions?.column_height_m ?? 2.8;
    const columnMaterial = new THREE.MeshStandardMaterial({
      color: 0x8b98a8,
      roughness: 0.82,
      transparent: true,
      opacity: 0.92 * dim,
    });
    columnMaterial.userData.baseOpacity = 0.92 * dim;
    const columns = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, columnHeight, 1),
      columnMaterial,
      data.columns.length,
    );
    columns.name = `${floor.id}-columns`;
    const matrix = new THREE.Matrix4();
    data.columns.forEach((column, index) => {
      matrix.makeScale(column.width_m, 1, column.depth_m);
      matrix.setPosition(
        column.scene[0] - offsetX,
        columnHeight / 2,
        column.scene[1] - offsetZ,
      );
      columns.setMatrixAt(index, matrix);
    });
    columns.instanceMatrix.needsUpdate = true;
    columns.castShadow = interactive;
    group.add(columns);
  }

  // 车道色带（行驶路径）：合并成单个三角面片集合。
  // 这是车库最该一眼看见的要素，原来 opacity 0.3 再乘 dim 只剩 0.25，压在深蓝
  // 底板上基本消失。抬到 0.62 并换成更黄的 0xffb03a，抬到车位填充之上。
  const laneVertices = [];
  const laneWidth = 4.4;
  data.lanes.forEach((lane) => {
    const points = lane.scene_points;
    for (let i = 0; i < points.length - 1; i += 1) {
      const x1 = points[i][0] - offsetX;
      const z1 = points[i][1] - offsetZ;
      const x2 = points[i + 1][0] - offsetX;
      const z2 = points[i + 1][1] - offsetZ;
      const dx = x2 - x1;
      const dz = z2 - z1;
      const length = Math.hypot(dx, dz);
      if (length < 0.05) continue;
      // 法向偏移出带宽
      const nx = (-dz / length) * (laneWidth / 2);
      const nz = (dx / length) * (laneWidth / 2);
      const y = 0.03;
      laneVertices.push(
        x1 - nx, y, z1 - nz, x2 - nx, y, z2 - nz, x2 + nx, y, z2 + nz,
        x1 - nx, y, z1 - nz, x2 + nx, y, z2 + nz, x1 + nx, y, z1 + nz,
      );
    }
  });
  if (laneVertices.length > 0) {
    const laneGeometry = new THREE.BufferGeometry();
    laneGeometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(laneVertices, 3),
    );
    const laneMaterial = new THREE.MeshBasicMaterial({
      color: 0xffb03a,
      transparent: true,
      opacity: 0.62 * dim,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    laneMaterial.userData.baseOpacity = 0.62 * dim;
    const lanes = new THREE.Mesh(laneGeometry, laneMaterial);
    lanes.name = `${floor.id}-lanes`;
    lanes.renderOrder = 3;
    group.add(lanes);
  }

  // ★ 墙**不在这里画了**（2026-09-01）。
  //   原来这里画的是零厚度单片四边形、色 0x5f8fbe，和地上楼层那套
  //   "按厚度挤出的实体、色 PLAN_COLORS.wall" 完全两个样子。
  //   用户要求以楼栋的墙为准，所以统一挪到 buildUndergroundFloorDetail() 里的
  //   undergroundWallMass() 一处收口。**总览态因此不画墙**——那个尺度上
  //   墙本来就只是噪声，车位/车道/交通核才是要看的。

  // 地坪漆 / 交通设施 / 涂装标识（车位类型、箭头、减速带、反光镜、电梯井）
  group.add(markingGeometry(data.__marking, floor, { dim }));
  // 楼栋分区：先画（在最底下），免得虚线框压住电梯光柱
  group.add(buildingZoneOverlay(data, floor, { dim }));
  // 垂直交通核。总览态也画（不画字牌）——三层堆叠时，光柱对齐与否本身就是
  // "这三层是不是同一栋楼的地下"最直观的证据。
  group.add(transportCoreMarkers(data, floor, { overview: !interactive, dim }));

  return group;
}

/* ============================================================
   车位编号的屏幕标签
   ------------------------------------------------------------
   B3 一层就有 1173 个车位，全部挂 DOM 标签会把每帧的投影和布局开销拉爆
   （房间名那套逐帧贪心剔除是按几十条设计的）。所以这里走三级 LOD：
     ① 车位在屏幕上小于 ~34px 宽时一个都不画（那个尺寸下字也看不清）
     ② 只画在视口内的
     ③ 最多 180 个，按离视口中心近的优先
   DOM 节点建一个池反复用，不每帧创建销毁。
   ============================================================ */
const stallLabelHost = document.querySelector("#floor-labels");
const stallLabelPool = [];
let stallLabelContext = null;    // {group, stalls, offsetX, offsetZ, liftY}

// 阈值是实测调的：34px 时要把 B3 一路放大到 8 倍才见字，太迟；
// 24px 下 10px 的字仍然清楚，且视口里最多也就一两百个，不会糊。
const STALL_LABEL_MAX = 240;
const STALL_LABEL_MIN_PX = 24;

function setStallLabelContext(ctx) {
  stallLabelContext = ctx;
  if (!ctx) stallLabelPool.forEach((el) => { el.style.display = "none"; });
}

function stallLabelEl(i) {
  while (stallLabelPool.length <= i) {
    const el = document.createElement("div");
    el.className = "stall-label";
    el.style.display = "none";
    stallLabelHost.appendChild(el);
    stallLabelPool.push(el);
  }
  return stallLabelPool[i];
}

const _sl = new THREE.Vector3();
const _sl2 = new THREE.Vector3();

function updateStallLabels() {
  const ctx = stallLabelContext;
  if (!ctx || !ctx.group.visible || !floorDetailRoot.visible) {
    if (stallLabelPool.length && stallLabelPool[0].style.display !== "none") {
      stallLabelPool.forEach((el) => { el.style.display = "none"; });
    }
    return;
  }
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (W <= 0 || H <= 0) return;

  // 一个 2.4m 宽的车位在屏幕上有多少像素：拿两个相距 2.4m 的点投影出来量。
  // ★ 必须量**屏幕上的二维距离**，不能只量 Δx。等轴测视角下世界 X 轴在屏幕上是斜的，
  //   只看 Δx 会把 2.4m 量成 1.7m，于是阈值永远够不着、编号一个都不出现
  //   （第一版就是这么写的，实测放到最大也是 0 个标签）。
  ctx.group.updateWorldMatrix(true, false);
  _sl.set(0, ctx.liftY, 0).applyMatrix4(ctx.group.matrixWorld).project(camera);
  _sl2.set(2.4, ctx.liftY, 0).applyMatrix4(ctx.group.matrixWorld).project(camera);
  const stallPx = Math.hypot((_sl2.x - _sl.x) * 0.5 * W, (_sl2.y - _sl.y) * 0.5 * H);
  if (stallPx < STALL_LABEL_MIN_PX) {
    stallLabelPool.forEach((el) => { el.style.display = "none"; });
    return;
  }

  const cand = [];
  for (const stall of ctx.stalls) {
    if (!stall.code) continue;
    _sl.set(stall.scene[0] - ctx.offsetX, ctx.liftY, stall.scene[1] - ctx.offsetZ)
      .applyMatrix4(ctx.group.matrixWorld).project(camera);
    if (_sl.z < -1 || _sl.z > 1) continue;
    const x = (_sl.x * 0.5 + 0.5) * W;
    const y = (-_sl.y * 0.5 + 0.5) * H;
    if (x < -20 || x > W + 20 || y < -12 || y > H + 12) continue;
    const dx = x - W / 2;
    const dy = y - H / 2;
    cand.push({ code: stall.code, x, y, d2: dx * dx + dy * dy });
  }
  cand.sort((a, b) => a.d2 - b.d2);
  const n = Math.min(cand.length, STALL_LABEL_MAX);
  for (let i = 0; i < n; i += 1) {
    const el = stallLabelEl(i);
    const c = cand[i];
    el.textContent = c.code;
    el.style.display = "";
    el.style.transform =
      `translate(-50%,-50%) translate(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px)`;
  }
  for (let i = n; i < stallLabelPool.length; i += 1) stallLabelPool[i].style.display = "none";
}

function addUnderground(floor, index) {
  const group = new THREE.Group();
  group.name = floor.id;
  group.userData = { kind: "underground-group", floor, index };

  // 地板：作为点击拾取面和视觉底座。车库要素叠在它上面。
  // 底色压到近黑（对齐独立车库 viewer 的 0x121e2c）：底板一深，黄色车道和
  // 蓝色车位才有对比，原来的 0x1d2a45 和车位填充是同一个蓝色调，整层糊住。
  const slabColor = floor.draft ? 0xc79b4b : 0x121e2c;
  const slab = extrudedMesh(floor.scene_polygon_m, 0.35, slabColor, {
    opacity: 0.86,
    edgeColor: floor.draft ? 0xffd47a : 0x88a1ff,
    edgeOpacity: 0.9,
    roughness: 0.9,
  });
  registerPickable(slab, { kind: "underground", floor, index });
  group.add(slab);
  // 真实轮廓的板在 ensureUndergroundPreview() 里补（要先拿到 full3d 数据），
  // 补上之后这块矩形板会被隐藏，只留它当点击拾取面。
  group.userData.bboxSlab = slab;

  const center = centroid(floor.scene_polygon_m);
  // 层牌浮起来：原来贴在 y=6.5，几乎贴着 2.8m 的墙，在 380m 跨度的板上等于沉在
  // 板面里。改成按层跨度换算高度和字号，浮到板上方并用一根细引线连回板面，
  // 既看得见又不丢"这块牌子属于哪一层"。
  const [labelExtentX, labelExtentZ] = floor.scene_extent_m ?? [120, 120];
  const labelSpan = Math.max(labelExtentX, labelExtentZ);
  const labelScale = THREE.MathUtils.clamp(labelSpan / 160, 0.9, 2.2);
  // 层距 58m（layoutUnderground 的 -index*58），抬到 42 仍不会顶到上一层板。
  const labelLift = THREE.MathUtils.clamp(labelSpan * 0.11, 16, 42);
  const labelColor = floor.draft ? "#ffd47a" : "#8ef1ff";
  const label = textSprite(
    `${floor.id} · ${floor.stall_count}车位 · ${floor.camera_count}点位`,
    labelColor,
    labelScale,
  );
  label.position.set(center.x, labelLift, center.z);
  group.userData.label = label;
  group.add(label);

  // 引线：从板面拉到牌子底边。depthTest:false 与层牌一致，避免被柱子截断。
  const leaderGeometry = new THREE.BufferGeometry();
  leaderGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [center.x, 0.4, center.z, center.x, labelLift - 5.2 * labelScale, center.z],
      3,
    ),
  );
  const leaderMaterial = new THREE.LineBasicMaterial({
    color: floor.draft ? 0xffd47a : 0x8ef1ff,
    transparent: true,
    opacity: 0.5,
    depthTest: false,
  });
  leaderMaterial.userData.baseOpacity = 0.5;
  const leader = new THREE.Line(leaderGeometry, leaderMaterial);
  leader.name = `${floor.id}-label-leader`;
  leader.renderOrder = 19;
  leader.raycast = () => {};
  group.userData.labelLeader = leader;
  group.add(leader);
  undergroundGroups.set(floor.id, group);
  undergroundRoot.add(group);
}

/**
 * 总览态的车库要素按需加载：三层各上千构件，一次性全建会让首屏卡顿，
 * 所以进入地下模式时才异步补齐。
 */
async function ensureUndergroundPreview(floor) {
  const group = undergroundGroups.get(floor.id);
  if (!group || group.userData.previewLoaded) return;
  group.userData.previewLoaded = true;
  try {
    const full3d = await loadUndergroundFull3d(floor);
    const preview = full3d
      ? await undergroundFull3dGroup(full3d, floor, { overview: true })
      // 没出全要素产物的层退回老口径，UI 不至于空一块（正常情况三层都有）
      : parkingGeometry(await loadFloorScene(floor), floor, { interactive: false, dim: 0.85 });
    preview.name = `${floor.id}-preview`;
    // 真实轮廓楼板：把原来那块包围盒矩形换掉（矩形留着但不可见，继续当拾取面，
    // 否则点击进层要重新登记一遍 pickable）
    if (full3d) {
      const shaped = undergroundFootprintSlab(full3d, floor, {
        thickness: 0.35, color: 0x121e2c, edgeColor: 0x88a1ff,
      });
      if (shaped) {
        shaped.traverse((child) => { child.raycast = () => {}; });
        group.add(shaped);
        const bbox = group.userData.bboxSlab;
        if (bbox) bbox.visible = false;
      }
    }
    // 抬到地板面上，避免与地板 z-fighting
    preview.position.y = 0.36;
    group.add(preview);
    group.userData.preview = preview;
    // 总览态不接收点击：点击交给地板，避免误点到某个车位上。
    preview.traverse((child) => {
      child.raycast = () => {};
    });
    // 预览是异步补齐的，很可能在 updateOpacity() 之后才挂上来：不补一次淡化，
    // 新挂的这一层就永远停在满不透明度。表现是"进了某一层，旁边那层还亮着"。
    updateOpacity();
  } catch (error) {
    group.userData.previewLoaded = false;
    console.error(`${floor.id} 车库预览加载失败`, error);
  }
}

/**
 * 权威墙体：**按外墙/内墙两桶各合并成一个 BufferGeometry**，返回一个 Group。
 *
 * 原来是每面墙 1 个 Mesh + 1 个 PlaneGeometry + 1 个 MeshStandardMaterial，
 * 且 `castShadow=true` 让阴影 pass 再画一遍，于是 draw call ≈ 墙数×2。
 * 地下层实测（改前）：
 *
 *     B2  内隔墙 1754 → drawCalls 3738   （1754×2 + 197 相机 + 33 杂项）
 *     B3  内隔墙 1826 → drawCalls 3974   （1826×2 + 289 相机 + 33 杂项）
 *     B4  内隔墙    0 → drawCalls  150   ← 对照组，说明大头就是墙
 *
 * 内隔墙占了 B2 的 99.1%、B3 的 91.9%。而车位/柱子/车道**早就实例化了**
 * （见 InstancedMesh 那两处），整个 parking 层统共才 ~5 个 draw call，
 * 不是瓶颈。9 路 1080p 解码和 3D 抢同一个 GPU 进程（`规则-前端与3D.md §7`），
 * 四千个 draw call 是实打实的风险。
 *
 * 合并的代价是**逐面墙不可拾取**。已确认无消费方：`userData.wallId` 全文件
 * 只写不读，射线拾取只认 `CAMERA_PICK_KINDS`（三种相机），地下层没有点墙的交互。
 * 将来若要点墙，改回 InstancedMesh（1 draw call 且 instanceId 仍可拾取）。
 *
 * @param {Array} walls        每项需 scene_start / scene_end / outer
 * @param {Function} heightFor 逐墙取高（地下副本是逐墙 height_m，楼层是整层统一值）
 */
/**
 * 墙线版楼层的墙。
 *
 * ★ 2026-09-07：从**单面纸片**改成**有厚度的实体块**（用户：5号楼 4F/5F
 *   "重新制作成 3D 墙线"）。产物自报 `runtime_wall_geometry:
 *   "single_vertical_plane"`，一堵墙就是一张零厚度的竖片 —— 侧看是一条线，
 *   斜看是一片片孤立的板，跟全要素层那种连续墙体完全不是一个观感。
 *   厚度取产物的 `dimensions.wall_thickness_m`（墙线版都写了，一般 0.2m）。
 *
 *   仍然是**一次合并成一个 BufferGeometry**：地下 B2 内隔墙 1754 条，
 *   逐堵一个 Mesh 就是 3700+ draw call（§8.0b 已经踩过一次）。
 *   每堵墙从 2 个三角（6 顶点）变成 6 个面 12 个三角（36 顶点），
 *   顶点数 ×6，实测 1754 堵 = 6.3 万顶点，仍是一次 draw call。
 *
 * @param thicknessM 墙厚（米）。传 0 或不传 = 保持老的单面画法。
 */
function detailWallsMerged(walls, heightFor, thicknessM = 0) {
  const group = new THREE.Group();
  const buckets = new Map([["outer", []], ["inner", []]]);
  for (const wall of walls) buckets.get(wall.outer ? "outer" : "inner").push(wall);
  const solid = thicknessM > 0.001;

  for (const [kind, list] of buckets) {
    if (!list.length) continue;
    // 单面：2 三角 × 3 顶点 × 3 分量 = 18；实体：12 三角 × 3 × 3 = 108
    const stride = solid ? 108 : 18;
    const position = new Float32Array(list.length * stride);
    const normal = new Float32Array(list.length * stride);
    let at = 0;
    for (const wall of list) {
      const [x1, z1] = wall.scene_start;
      const [x2, z2] = wall.scene_end;
      const dx = x2 - x1;
      const dz = z2 - z1;
      const length = Math.hypot(dx, dz) || 1e-6;
      const h = heightFor(wall);
      // 法线 = 墙向量在 XZ 平面内转 90°。材质是 DoubleSide，取向只影响受光。
      const nx = -dz / length;
      const nz = dx / length;
      if (solid) {
        // 以墙轴为中线向两侧各让半个厚度，拉成一个长方体。
        const half = (wall.thickness_m ?? wall.thickness_mm / 1000 ?? thicknessM) / 2
          || thicknessM / 2;
        const ox = nx * half;
        const oz = nz * half;
        // 8 个角：a/b 两端 × 左右两侧 × 上下
        const p = {
          al: [x1 + ox, 0, z1 + oz], ar: [x1 - ox, 0, z1 - oz],
          bl: [x2 + ox, 0, z2 + oz], br: [x2 - ox, 0, z2 - oz],
          alT: [x1 + ox, h, z1 + oz], arT: [x1 - ox, h, z1 - oz],
          blT: [x2 + ox, h, z2 + oz], brT: [x2 - ox, h, z2 - oz],
        };
        const ux = dx / length;
        const uz = dz / length;
        const faces = [
          // [四个角(逆时针), 法线]
          [[p.al, p.bl, p.blT, p.alT], [nx, 0, nz]],        // 左侧面
          [[p.br, p.ar, p.arT, p.brT], [-nx, 0, -nz]],      // 右侧面
          [[p.alT, p.blT, p.brT, p.arT], [0, 1, 0]],        // 顶面
          [[p.ar, p.br, p.bl, p.al], [0, -1, 0]],           // 底面
          [[p.ar, p.al, p.alT, p.arT], [-ux, 0, -uz]],      // 端头 A
          [[p.bl, p.br, p.brT, p.blT], [ux, 0, uz]],        // 端头 B
        ];
        for (const [quad4, n] of faces) {
          const tri = [quad4[0], quad4[1], quad4[2], quad4[0], quad4[2], quad4[3]];
          for (const [px, py, pz] of tri) {
            position[at] = px; position[at + 1] = py; position[at + 2] = pz;
            normal[at] = n[0]; normal[at + 1] = n[1]; normal[at + 2] = n[2];
            at += 3;
          }
        }
        continue;
      }
      const quad = [
        [x1, 0, z1], [x2, 0, z2], [x2, h, z2],
        [x1, 0, z1], [x2, h, z2], [x1, h, z1],
      ];
      for (const [px, py, pz] of quad) {
        position[at] = px; position[at + 1] = py; position[at + 2] = pz;
        normal[at] = nx; normal[at + 1] = 0; normal[at + 2] = nz;
        at += 3;
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    geometry.computeBoundingSphere();

    const isOuter = kind === "outer";
    const material = new THREE.MeshStandardMaterial({
      color: isOuter ? 0x47b9ff : 0x8ba9c1,
      transparent: true,
      opacity: isOuter ? 0.94 : 0.82,
      roughness: 0.7,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    // setGroupOpacity() 靠这个字段做淡化，合并后必须继续带着
    material.userData.baseOpacity = material.opacity;

    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { kind: "detail-wall-batch", wallKind: kind, wallCount: list.length };
    group.add(mesh);
  }
  return group;
}

/* ============================================================
   房间名标注：屏幕空间 DOM 标签 + 逐帧碰撞剔除
   ------------------------------------------------------------
   原来是浮空 Sprite 牌 + 引线，牌子的**世界**宽度 4.2~10.5m —— 比 1F 的一间
   面试间（约 3×4m）还大，几十间房必然叠成一片黑，这正是要解决的问题。
   3D Sprite 做不了"放不下就藏起来"，因为它不知道自己在屏幕上占多少像素。
   所以改成 DOM：
     - 字号恒定像素，拉远拉近都读得清，不再随房间大小变形
     - 逐帧投影后做贪心碰撞剔除，**保证零重叠**；放不下的按房间大小保大藏小
     - 去掉引线（用户要求），标签直接浮在房间上方
   重要度 = 到最近邻标签的距离：产物里没有房间面积，但"离别人远"本身就说明
   这间房大，用它排序既不用额外数据，也天然把大房间排在前面。
   ============================================================ */
const roomLabelHost = document.querySelector("#floor-labels");

/**
 * 给一个楼层详情组建一套房间名标签，挂在 group.userData.roomLabels 上。
 * 只建 DOM 和局部坐标，投影/剔除交给 updateRoomLabels() 每帧做。
 */
function attachRoomLabels(group, labels, lift, options = {}) {
  const {
    className = "rlab",
    // 优先级加成。垂直交通核要**永远**抢到位置：地下上千个车位长得一样，
    // 电梯厅是唯一能辨位的东西，被一个普通房间名挤掉就白做了。
    priorityBoost = 0,
    offsetX = 0,
    offsetZ = 0,
    append = false,
    kind = "room",
  } = options;
  const items = append ? (group.userData.roomLabels || []) : [];
  const pts = (labels ?? []).filter((r) => r && r.text && r.scene);
  pts.forEach((r, i) => {
    let nearest = Infinity;
    for (let j = 0; j < pts.length; j++) {
      if (i === j) continue;
      const dx = pts[j].scene[0] - r.scene[0];
      const dz = pts[j].scene[1] - r.scene[1];
      const d2 = dx * dx + dz * dz;
      if (d2 < nearest) nearest = d2;
    }
    const el = document.createElement("div");
    el.className = className + (r.manual_added || r.manual_edited ? " rlab-manual" : "");
    el.textContent = r.text;
    // 人工指定的标签颜色（2026-09-13）。来源是 _edits 的 labels.edited[key].color
    // / labels.added[].color，经 applyLabelEdits 带到这里；没设就不写，
    // 让 CSS 的主题默认色生效。字色跟着走，底色只淡淡染一层——
    // 整块牌子刷成纯色会盖掉"人工改过"那圈虚线边。
    if (r.color) {
      el.style.color = r.color;
      el.style.borderColor = r.color;
      el.dataset.tinted = "1";
    }
    el.style.display = "none";
    roomLabelHost.appendChild(el);
    items.push({
      el,
      kind,
      source: r,
      local: new THREE.Vector3(r.scene[0] - offsetX, lift, r.scene[1] - offsetZ),
      priority: (pts.length > 1 ? Math.sqrt(nearest) : 1e9) + priorityBoost,
    });
  });
  group.userData.roomLabels = items;
  return items;
}

/** 楼层组被回收时，把它的 DOM 标签一起摘掉（DOM 不在 three 的对象树里）。 */
function disposeRoomLabels(root) {
  root.traverse?.((obj) => {
    const items = obj.userData?.roomLabels;
    if (!items) return;
    items.forEach((it) => it.el.remove());
    obj.userData.roomLabels = null;
  });
}

const _rl = new THREE.Vector3();

/**
 * 逐帧：把当前可见楼层的房间名投影到屏幕，贪心剔除重叠的。
 * 只处理**可见**的那一组，其余的标签整组隐藏 —— 楼层详情有 LRU 缓存，
 * 不可见的组也还在场景里。
 */
function updateRoomLabels() {
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  let active = null;
  floorDetailGroups.forEach((group) => {
    const items = group.userData?.roomLabels;
    if (!items) return;
    if (group.visible && floorDetailRoot.visible) active = group;
    else items.forEach((it) => { it.el.style.display = "none"; });
  });
  if (!active || W <= 0 || H <= 0) return;

  active.updateWorldMatrix(true, false);
  const cand = [];
  for (const it of active.userData.roomLabels) {
    _rl.copy(it.local).applyMatrix4(active.matrixWorld).project(camera);
    if (_rl.z < -1 || _rl.z > 1) { it.el.style.display = "none"; continue; }
    const x = (_rl.x * 0.5 + 0.5) * W;
    const y = (-_rl.y * 0.5 + 0.5) * H;
    if (x < -120 || x > W + 120 || y < -40 || y > H + 40) {
      it.el.style.display = "none";
      continue;
    }
    cand.push({ it, x, y, depth: _rl.z });
  }
  // 重要度高的先占位；同级按离相机近的优先。
  // ★ **选中的那条排在最前**，保证它一定抢得到位置。原因见下面 rlab-selected
  //   那一行：刚加的房间名会被自动选中，而它按距离算的优先级必然是最低的。
  cand.sort((a, b) =>
    (Number(b.it.el.classList.contains("rlab-selected"))
      - Number(a.it.el.classList.contains("rlab-selected")))
    || (b.it.priority - a.it.priority) || (a.depth - b.depth));
  const taken = [];
  for (const c of cand) {
    const el = c.it.el;
    // ★ 正在被拖动的房间名跳过这一整套：位置由拖动逻辑写，碰撞剔除也不能藏它。
    //   不跳的话每帧都会把 transform 覆盖回投影位置 —— 表现就是"拖不动"。
    if (el.dataset.feDragging) { el.style.display = ""; continue; }
    // ★ 选中的那条**永不剔除**。房间名的优先级 = 到最近一条房间名的距离，
    //   所以"在已有名字旁边新加一条"算出来必然垫底、必然被判重叠藏掉 ——
    //   用户 2026-09-14 报的「加房间名第一次可能加不上去」就是这个：
    //   其实加上了，只是当场被藏了，人以为没生效。
    //   floor-edit 在新增后会自动选中它，配这条豁免，新加的一定看得见。
    const pinned = el.classList.contains("rlab-selected");
    el.style.display = "";
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const box = {
      x1: c.x - w / 2 - 3, y1: c.y - h / 2 - 2,
      x2: c.x + w / 2 + 3, y2: c.y + h / 2 + 2,
    };
    let hit = false;
    for (const t of taken) {
      if (box.x1 < t.x2 && box.x2 > t.x1 && box.y1 < t.y2 && box.y2 > t.y1) {
        hit = true;
        break;
      }
    }
    if (hit && !pinned) { el.style.display = "none"; continue; }
    taken.push(box);
    el.style.transform =
      `translate(-50%,-50%) translate(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px)`;
  }
}

/* ============================================================
   人工标记区（2026-09-08）
   ------------------------------------------------------------
   用户：「比如我要标注好地下车库电梯厅、楼栋的位置，让你通过某种手法高亮
   显示出来，但是现在我没有工具来标注」。

   房间名只是一块牌子，回答"这里叫什么"；标记区回答的是**"这一片是什么"**，
   所以它必须有**范围**。

   ★ 2026-09-13 改成**贴地的白色线框**（用户：「在圈标记区这里，换成白线，
     2D 的，而不是 3D 的，删除这三种类型」）。原来是三种颜色的半透明体块
     ＋地面光晕＋呼吸，照着 full3d 自带的电梯厅高亮做的；实际用下来，
     立在楼层里的体块会把底下的墙、车位、点位一起挡掉，圈得越多挡得越狠。
     线框只占地面，圈多少块都不挡视线。

   数据在 `_edits/<scope>.json` 的 `marks.added`，**产物一个字节不动** ——
   和墙线、房间名、点位校准同一个规矩。
   ============================================================ */
// 线框抬离楼板一点点，否则和楼板共面会 z-fighting（远看闪成虚线）。
const MARK_LINE_LIFT = 0.06;
// 线框**不做深度测试**：标记区的用处是"在整层里一眼找到它"，
// 被一堵墙挡住就失去意义了（体块时代靠的是高度，现在只剩这一招）。
const MARK_LABEL_LIFT = 0.9;

/**
 * 把这一层的标记区建成贴地白线框，挂进楼层组。
 *
 * @param opts.offsetX/offsetZ 组内局部坐标的平移（地下是 scene_center_m，地上是 0）
 * @param opts.baseY           贴地高度（楼板上表面）
 */
function attachMarks(group, marks, opts = {}) {
  const { offsetX = 0, offsetZ = 0, baseY = 0 } = opts;
  if (!marks?.length) return 0;
  const root = new THREE.Group();
  root.name = "manual-marks";
  root.position.y = baseY;
  const labels = [];
  for (const mark of marks) {
    const [x0, z0, x1, z1] = mark.rect;
    const w = x1 - x0;
    const d = z1 - z0;
    const cx = (x0 + x1) / 2 - offsetX;
    const cz = (z0 + z1) / 2 - offsetZ;
    // ★ 拾取面：白线本身太细，射线几乎点不中（LineBasicMaterial 的
    //   linewidth 在 WebGL 下恒为 1px，加粗也没用）。所以另铺一张
    //   **完全透明**的平面当选中目标 —— 看不见，但点得中，
    //   "点中已有标记＝选中它"这条交互才成立。
    const pickMat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
    });
    const pick = new THREE.Mesh(new THREE.PlaneGeometry(w, d), pickMat);
    pick.rotation.x = -Math.PI / 2;
    pick.position.set(cx, MARK_LINE_LIFT, cz);
    pick.renderOrder = 5199;
    pick.userData = { kind: "edit-mark", markId: mark.id, mark };
    root.add(pick);
    const hw = w / 2;
    const hd = d / 2;
    const ring = new THREE.BufferGeometry();
    ring.setAttribute("position", new THREE.Float32BufferAttribute([
      cx - hw, MARK_LINE_LIFT, cz - hd,
      cx + hw, MARK_LINE_LIFT, cz - hd,
      cx + hw, MARK_LINE_LIFT, cz + hd,
      cx - hw, MARK_LINE_LIFT, cz + hd,
    ], 3));
    const outline = new THREE.LineLoop(ring, new THREE.LineBasicMaterial({
      color: MARK_STYLE.line, transparent: true, opacity: 0.95, depthTest: false,
    }));
    outline.renderOrder = 5200;
    outline.raycast = () => {};
    root.add(outline);
    labels.push({
      text: mark.text, scene: [mark.center[0], mark.center[1]], mark_id: mark.id,
    });
    registerPickable(pick, pick.userData);
  }
  group.add(root);
  group.userData.markGroup = root;
  // 牌子优先级最高：标记区回答的是"我现在在哪栋楼底下"，
  // 比任何单个房间名都该被看见（和楼栋分区牌同一档）。
  attachRoomLabels(group, labels, baseY + MARK_LABEL_LIFT, {
    className: "rlab mark-label", priorityBoost: 9000,
    offsetX, offsetZ, append: true, kind: "mark",
  });
  return marks.length;
}

/* 画布里的东南西北方位标不在这里 —— 实现在文件上方 updateOrientMarks() 那一段，
   历代被否掉的五种做法（描边大字 / 深色胶囊 / 单一半径 / 十字线 / 世界坐标贴地大字）
   也都记在那段抬头的注释里，动手前先读它。 */

/**
 * 相机标记的**悬空高度**尺度。图标本身已经是屏幕恒定尺寸（见 CAMERA_MARKER），
 * 这个系数只用来决定点位抬离楼板多高：地下车库单层跨度可达 254m，
 * 用楼层的抬高量在那种尺度下会贴在地上看不出是悬空的。
 *
 * （原来还有一个 annotationScale(span) 管房间名牌的世界尺寸，
 *   房间名改成屏幕空间 DOM 标签后不再需要，已删除。）
 */
function cameraMarkerScale(span) {
  return THREE.MathUtils.clamp(span / 200, 1, 1.75);
}

// 车库相机标记 parkingCameraMarker() 和楼层相机标记 detailCameraMarker() 已删除。
// 三条链路统一走上面的 cameraMarker()（唯一真相元）；尺寸统一走 cameraMarkerScale()。

function detailDoorPanel(door) {
  const [x1, z1] = door.scene_start;
  const [x2, z2] = door.scene_end;
  const dx = x2 - x1;
  const dz = z2 - z1;
  const width = Math.hypot(dx, dz);
  const height = door.height_m ?? 2.1;
  const material = new THREE.MeshStandardMaterial({
    color: 0xffc56f,
    emissive: 0x6d3f12,
    emissiveIntensity: 0.22,
    roughness: 0.62,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  material.userData.baseOpacity = 1;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  mesh.position.set((x1 + x2) / 2, height / 2, (z1 + z2) / 2);
  mesh.rotation.y = -Math.atan2(dz, dx);
  mesh.userData = { kind: "detail-door", doorId: door.id };
  return mesh;
}

/** 楼层详情有两代数据合同并存，按 schema 分派：
 *  - `t1-5f-plan-3d/scene/2`   全要素（墙体块/幕墙/玻璃/门/楼梯/家具），走共享模块
 *  - 其余（t1-rebuild-v2/scene/1、multi-building-authority-preview-scene/v1）
 *    只有墙线，走下面这个老实现
 *  两代并存不是过渡态：8号楼 3F-13F、9号楼等楼层至今没有全要素产物，
 *  老实现要一直留着。哪层用哪代由 campus_scene.json 的 scene_schema 决定。 */
function buildFloorDetail(buildingId, floor, data) {
  return data.schema === PLAN_SCENE_SCHEMA
    ? buildPlanFloorDetail(buildingId, floor, data)
    : buildLegacyFloorDetail(buildingId, floor, data);
}

function buildLegacyFloorDetail(buildingId, floor, data) {
  const building = sceneData.buildings.find((item) => item.id === buildingId);
  const center = centroid(building.scene_polygon_m);
  const group = new THREE.Group();
  group.name = `inline-detail-${buildingId}-${floor.label}`;
  group.userData = {
    floor,
    buildingId,
    targetY: 0.22,
    targetScale: 1,
  };

  const footprint = data.footprint.points.map((point) => point.scene);
  const footprintXs = footprint.map((point) => point[0]);
  const footprintZs = footprint.map((point) => point[1]);
  const slab = extrudedMesh(footprint, data.dimensions.floor_thickness_m ?? 0.14, 0x173855, {
    opacity: 0.9,
    edgeColor: 0x69dfff,
    edgeOpacity: 0.9,
    roughness: 0.88,
  });
  slab.name = `${floor.label}-authority-floor`;
  group.add(slab);

  const wallHeight = data.dimensions.wall_height_m ?? 2.8;
  // 墙厚取产物自报值（墙线版都写了 dimensions.wall_thickness_m，一般 0.2m）。
  // 有厚度就画实体块，没有才退回老的单面片。
  const wallThickness = Number(data.dimensions?.wall_thickness_m) || 0.2;
  const walls = detailWallsMerged(data.walls, () => wallHeight, wallThickness);
  walls.name = `${floor.label}-authority-walls`;
  group.add(walls);

  // 房间名走屏幕空间 DOM 标签（浮在墙顶之上 1m），投影和碰撞剔除见 updateRoomLabels()
  attachRoomLabels(group, data.labels, (data.dimensions.wall_height_m ?? 2.8) + 1.0);

  const cameras = new THREE.Group();
  cameras.name = `${floor.label}-cad-cameras`;
  // 图标本身是屏幕恒定尺寸（21px），这里的 scale 只决定点位悬空多高。
  const floorMarkerScale = cameraMarkerScale(Math.max(
    Math.max(...footprintXs) - Math.min(...footprintXs),
    Math.max(...footprintZs) - Math.min(...footprintZs),
  ));
  data.cameras.forEach((item) =>
    cameras.add(
      cameraMarker(item, {
        kind: "floor-camera",
        scale: floorMarkerScale,
        context: {
          floorId: floor.id,
          floorLabel: `${building.name} · ${floor.label}`,
        },
      }),
    ),
  );
  group.add(cameras);
  group.userData.cameraGroup = cameras;

  // 门：用户 2026-08-24 要求园区总览里**所有楼层一律不画门**。
  // 数据仍在（`data.doors`），只是不渲染；要恢复把下面这段的注释去掉即可。
  // 全要素那条链路对应的是 buildPlanFloorDetail 里 skip 掉 PLAN_LAYERS.DOOR。
  // const doors = new THREE.Group();
  // doors.name = `${floor.label}-cad-verified-closed-doors`;
  // (data.doors ?? []).forEach((door) => doors.add(detailDoorPanel(door)));
  // group.add(doors);

  // 人工圈的标记区。地上楼层的组内局部坐标就是产物的场景坐标（不带偏移）。
  attachMarks(group, data.__marks || [], { baseY: 0.2 });

  const buildingMeshes = floorMeshesByBuilding.get(buildingId) ?? [];
  const selectedMesh = buildingMeshes.find((mesh) => mesh.userData.floorId === floor.id);
  group.position.set(center.x, selectedMesh?.position.y ?? 0.22, center.z);
  group.scale.setScalar(0.78);
  group.visible = false;
  floorDetailRoot.add(group);
  floorDetailGroups.set(floor.id, group);
  return group;
}

/**
 * 全要素楼层（`t1-5f-plan-3d/scene/2`）。
 *
 * 几何交给 _shared/plan-scene-3d.js —— 和单楼层 viewer 同一份代码，避免
 * 「同一个工位在两个页面里长得不一样」那种分叉。本函数只做三件本页专属的事：
 *   1. 楼板配色跟园区壳体走（共享模块默认的近黑色放进园区像个洞）
 *   2. 房间名用本页的浮空牌，跟 1 号楼旧版观感一致
 *   3. 相机点位**必须**用本页的 cameraMarker —— 它带 context，点了能拉实时流；
 *      共享模块那套锥体 InstancedMesh 拾取不到单个点位，接不上播放板。
 */
function buildPlanFloorDetail(buildingId, floor, data) {
  const building = sceneData.buildings.find((item) => item.id === buildingId);
  const center = centroid(building.scene_polygon_m);
  const group = new THREE.Group();
  group.name = `inline-detail-${buildingId}-${floor.label}`;
  group.userData = { floor, buildingId, targetY: 0.22, targetScale: 1 };

  const footprint = data.footprint.points.map((point) => point.scene);
  const footprintXs = footprint.map((point) => point[0]);
  const footprintZs = footprint.map((point) => point[1]);
  const span = Math.max(
    Math.max(...footprintXs) - Math.min(...footprintXs),
    Math.max(...footprintZs) - Math.min(...footprintZs),
  );

  const { group: planGroup, wallHeight } = buildPlanSceneLayers(data, {
    // 点位本页自己画（见上面注释第 3 条）；门按用户 2026-08-24 要求园区总览一律不画。
    // 只在**本页**跳过：`_shared/plan-scene-3d.js` 没动，两个单楼层 viewer 照常有门。
    skip: [PLAN_LAYERS.CAMERA, PLAN_LAYERS.DOOR],
    slabColor: 0x173855,                 // 与园区壳体同色系
    slabEdgeColor: 0x69dfff,
    // 图纸 2D 线稿：有就把楼梯/电梯画成图纸原样；家具是否也走 2D 由
    // campus_scene.json 每层的 furniture_2d 决定（build_campus_prototype_data.py 的 FURNITURE_2D_FLOORS）。
    linework: data.__linework || null,
    furniture2d: !!floor.furniture_2d,
  });
  group.add(planGroup);

  // 房间名走屏幕空间 DOM 标签。原来那套按"每平米几个房间名"缩小牌子的补丁不需要了
  // ——DOM 标签字号恒定、逐帧碰撞剔除，密不密都不会叠，密只会让被藏起来的多一些。
  // 抬高量跟真实层高走：图纸层高 4.5~5.5m 时按 2.8m 抬会把标签埋进墙里。
  attachRoomLabels(group, data.labels, wallHeight + 1.0);

  const cameras = new THREE.Group();
  cameras.name = `${floor.label}-cad-cameras`;
  const floorMarkerScale = cameraMarkerScale(span);
  (data.cameras ?? []).forEach((item) =>
    cameras.add(
      cameraMarker(item, {
        kind: "floor-camera",
        scale: floorMarkerScale,
        context: {
          floorId: floor.id,
          floorLabel: `${building.name} · ${floor.label}`,
        },
      }),
    ),
  );
  // ── 电梯轿厢相机（2026-09-13）────────────────────────────────────────
  // 用户：「把电梯里的监控按点位做完」。这批相机装在**轿厢里**，不属于哪一层，
  // 平台按楼栋归到「X号楼电梯」下面；图纸上它们也没有点位符号，
  // 只有电梯井旁边印的**电梯编号**（`K1D-01`…，D=电梯 / L=楼梯，成对出现）。
  //
  // 所以落点靠的是编号：`data/elevator_cameras.json` 把编号翻成国标码
  //（1号楼图纸写 K1D、平台写 T1D，用户 2026-09-13 确认「图纸中的 k1d 对应的就是
  // t1d」，其余楼栋前缀恒等），并给出每层算好的落点 `by_floor`。
  //
  // ★ **绝不跨层直接搬坐标**。实测场景坐标跨层对不齐：5号楼裙房层与塔楼层差
  //   43.7 m（两幅图原点不同），1号楼 1F/5F 差 1.1 m。图上没印编号的层，
  //   构建期走两档带闸门的推断（配本层电梯井 / 柱网配准求平移），
  //   推不出来就整层不放 —— 宁可没有，也不要放在错的位置。
  const liftCams = elevatorCamerasFor(data, floor.id);
  if (liftCams.length) {
    liftCams.forEach((item) =>
      cameras.add(cameraMarker(item, {
        kind: "floor-camera",
        scale: floorMarkerScale,
        context: {
          floorId: floor.id,
          floorLabel: `${building.name} · ${floor.label}`,
        },
      })));
  }
  // 点位坐在墙顶略上方，和单楼层 viewer 一致；否则高层高的楼里点位埋在墙中间。
  cameras.position.y = Math.max(0, wallHeight - 2.8);
  group.add(cameras);
  group.userData.cameraGroup = cameras;

  // 人工圈的标记区。地上楼层的组内局部坐标就是产物的场景坐标（不带偏移）。
  attachMarks(group, data.__marks || [], { baseY: 0.2 });

  const buildingMeshes = floorMeshesByBuilding.get(buildingId) ?? [];
  const selectedMesh = buildingMeshes.find((mesh) => mesh.userData.floorId === floor.id);
  group.position.set(center.x, selectedMesh?.position.y ?? 0.22, center.z);
  group.scale.setScalar(0.78);
  group.visible = false;
  floorDetailRoot.add(group);
  floorDetailGroups.set(floor.id, group);
  return group;
}

function wallsBoundingFootprint(walls) {
  const xs = [];
  const zs = [];
  walls.forEach((wall) => {
    xs.push(wall.scene_start[0], wall.scene_end[0]);
    zs.push(wall.scene_start[1], wall.scene_end[1]);
  });
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  return [
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ],
  ];
}

/**
 * 地下墙体：**按地上楼层那一套画**（用户 2026-09-01：「以楼栋的墙为准」）。
 *
 * 原来地上地下是两套完全不同的画法，看起来当然不一样：
 *   地上  `_shared/plan-scene-3d.js` 的 buildSolid()：把墙轴按厚度 buffer 成多边形，
 *         `ExtrudeGeometry` 挤出**有厚度的实体**，色 PLAN_COLORS.wall = 0xb9c4d0（浅灰蓝）
 *   地下  parkingGeometry 里一面墙一张**零厚度竖直四边形**，色 0x5f8fbe（偏蓝）
 *
 * 这里改成和地上同一个做法、同一套颜色。每堵墙按自己的厚度铺成矩形，
 * 所有矩形一次挤出成一个几何体 —— 一个 draw call，B2 那 2792 堵墙也扛得住。
 *
 * ★ 不画 EdgesGeometry。地上那份的多边形是构建期**求过并集**的，接头处没有内部面；
 *   地下这份是逐墙矩形、接头处必然重叠，描边会把每个接头画成双线。
 *   宁可没有描边，也不要满屏假接缝。
 */
function undergroundWallMass(walls, { height = 2.8, offsetX = 0, offsetZ = 0,
                                      color = PLAN_COLORS.wall } = {}) {
  const shapes = [];
  (walls || []).forEach((w) => {
    const a = w.scene_start || w.start;
    const b = w.scene_end || w.end;
    if (!Array.isArray(a) || !Array.isArray(b)) return;
    const x1 = a[0] - offsetX;
    const z1 = a[1] - offsetZ;
    const x2 = b[0] - offsetX;
    const z2 = b[1] - offsetZ;
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) return;
    // 半墙厚的法向偏移。thickness_m 缺省 0.2（名义墙厚，与地上同一个约定）
    const half = ((w.thickness_m ?? (w.thickness_mm ?? 200) / 1000) || 0.2) / 2;
    const nx = (-dz / len) * half;
    const nz = (dx / len) * half;
    const shape = new THREE.Shape();
    // 注意 Shape 建在 XY 平面、下面 rotateX(-90°) 转到 XZ，所以这里用 -z
    shape.moveTo(x1 + nx, -(z1 + nz));
    shape.lineTo(x2 + nx, -(z2 + nz));
    shape.lineTo(x2 - nx, -(z2 - nz));
    shape.lineTo(x1 - nx, -(z1 - nz));
    shape.closePath();
    shapes.push(shape);
  });
  if (!shapes.length) return null;
  let geo;
  try {
    geo = new THREE.ExtrudeGeometry(shapes, {
      depth: height, bevelEnabled: false, curveSegments: 1,
    });
  } catch (error) {
    console.warn("地下墙体挤出失败", error);
    return null;
  }
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color, roughness: 0.88, metalness: 0.02,
  }));
  return mesh;
}

async function buildUndergroundFloorDetail(floor, data, detail) {
  const group = new THREE.Group();
  group.name = `inline-underground-detail-${floor.id}`;
  group.userData = { floor, targetY: 0, targetScale: 1 };

  const [extentX, extentZ] = floor.scene_extent_m;
  const footprint = [
    [-extentX / 2, -extentZ / 2],
    [extentX / 2, -extentZ / 2],
    [extentX / 2, extentZ / 2],
    [-extentX / 2, extentZ / 2],
  ];
  // 地下单层跨度可达 380m，悬空高度要按跨度放大，否则点位贴在楼板上看不出离地。
  // 图标本身是屏幕恒定 21px，不随跨度变。
  const markerScale = cameraMarkerScale(Math.max(extentX, extentZ));

  // extrudedMesh 是从 y=0 向上挤出的，楼板实际占据 y ∈ [0, slabThickness]。
  const slabThickness = 0.14;
  // 楼板优先用车库真实轮廓；没有 full3d 的层退回包围盒矩形。
  const shapedSlab = data.__full3d
    ? undergroundFootprintSlab(data.__full3d, floor, {
      thickness: slabThickness, color: 0x121e2c, edgeColor: 0x88a1ff,
    })
    : null;
  const slab = shapedSlab || extrudedMesh(footprint, slabThickness, 0x121e2c, {
    opacity: 0.92,
    edgeColor: 0x88a1ff,
    edgeOpacity: 0.85,
    roughness: 0.92,
  });
  slab.name = `${floor.id}-parking-floor`;
  group.add(slab);

  // ── 外形：全要素 3D（2026-09-01 换）────────────────────────────
  // 有 full3d 就整份用它：车位、车道、柱、墙、地坪漆、箭头、减速带、
  // 车位编号、房间名、电梯厅高亮一次给全，和独立核查页长得一模一样。
  // 没有才退回老的 parkingGeometry。
  //
  // 必须整组抬到楼板上表面之上：地面要素贴着 y≈0 画，低于板厚 0.14，
  // 不抬就整个埋进楼板里，只会剩下露出板面的墙和柱子。
  const full3d = data.__full3d;
  const shell = full3d
    ? await undergroundFull3dGroup(full3d, floor,
      { overview: false, hiddenWallIds: data.__hidden_wall_ids })
    : parkingGeometry(data, floor, { interactive: true, dim: 1 });
  shell.position.y = slabThickness + 0.01;
  group.add(shell);

  // 相机标记：单层态必须可点击，这是打开实时/回放的入口。
  // 同样要站在车库地面之上，否则杆脚陷进楼板。
  const cameras = new THREE.Group();
  cameras.position.y = slabThickness + 0.01;
  cameras.name = `${floor.id}-parking-cameras`;
  const [offsetX, offsetZ] = floor.scene_center_m;
  data.cameras.forEach((item) => {
    cameras.add(
      cameraMarker(item, {
        kind: "parking-camera",
        scale: markerScale,
        offsetX,
        offsetZ,
        context: { floorId: floor.id, floorLabel: floor.name },
      }),
    );
  });
  group.add(cameras);
  group.userData.cameraGroup = cameras;


  // 权威墙体 + 房间名（脱敏副本，见 loadUndergroundDetail 的注释）。
  // 车位/柱/车道那套语义**不动**——地下二层确实有 465 个真车位，
  // 只是东端另有一整片食堂商业街，原先只画车位等于把那片抹掉了。
  // ★ 有了 `wall_axes` 就**不要**再画 detail 副本那份内隔墙。
  //   那份是另一条管线（build_underground_authority.py）把 WALL 图层的线
  //   逐条当墙输出的，B2 1754 条里 41% 短于 0.35 m —— 柱子的四条边被当成
  //   四堵小墙，就是所谓"墙海"；而且它和 parking 的墙互相重复描
  //   （B4 两份合计覆盖 105.2%，超过源图总长）。
  //   `wall_axes` 是双线配对出来的真墙轴，一堵墙一条，两者叠着画等于画三遍。
  // ── 墙：一处收口，**和地上楼层同一套画法与配色** ──────────────
  //
  // 用户 2026-09-01：「目前楼栋的墙和地下车库的墙不一样，以楼栋的墙为准」。
  // 原来地下有三条各自为政的渲染路（parking 的零厚度单片、detail 的单片、
  // 手工墙的绿色单片），而地上是 `_shared/plan-scene-3d.js` 的 buildSolid()：
  // 按厚度 buffer 成多边形再 ExtrudeGeometry 挤成**有厚度的实体**，
  // 色 PLAN_COLORS.wall = 0xb9c4d0。观感当然对不上。
  // 现在三条全归到 undergroundWallMass()，同一套几何、同一个颜色。
  //
  // 用哪份几何仍按既有优先级（这一步没变）：
  //   wall_source=manual → 老外墙 + detail 内隔墙 + 手工墙（B2 用户选的那套）
  //   有 wall_axes       → 只用墙轴（一堵墙一条，不叠 detail 那份"墙海"）
  //   都没有             → 老外墙 + detail 内隔墙
  // ★ 有 full3d 时**整段跳过**：那份自带 wall / wall_single 两类挤出体，
  //   再画一遍等于把同一堵墙描三遍（老外墙 + detail 内隔墙 + 墙轴）。
  const hasAxes = !!data.wall_axes?.length;
  const wallSet = [];
  if (full3d) wallSet.length = 0;
  if (full3d) {
    // 什么都不加：墙已经在 full3d 里
  } else if (hasAxes) {
    wallSet.push(...data.wall_axes);
  } else {
    (data.walls || []).forEach((w) => wallSet.push({
      scene_start: w.scene_start, scene_end: w.scene_end,
      thickness_m: 0.2, height_m: w.height_m,
    }));
    (detail?.walls || []).forEach((w) => wallSet.push({
      scene_start: w.start, scene_end: w.end,
      thickness_m: w.thickness_m ?? 0.2, height_m: w.height_m,
    }));
  }
  // 手工墙并进同一批一起挤出。**不再单独染成绿色** —— 用户选了以人工版为准之后，
  // 那批就是这一层的正式墙体，再标成"人工补的"反而显得它是异类。
  // 想知道哪些是人工的，核查页和 getState().floorWalls 都有数。
  if (!full3d) wallSet.push(...(data.manual_walls || []));
  if (wallSet.length && !full3d) {
    const mass = undergroundWallMass(wallSet, {
      height: data.dimensions?.wall_height_m ?? 2.8,
      offsetX, offsetZ,
    });
    if (mass) {
      mass.name = `${floor.id}-walls`;
      mass.position.y = slabThickness + 0.01;
      group.add(mass);
    }
  }
  // ★ 手工画的墙**任何情况下都要画**（2026-09-08 修）。上面那段有 full3d 时
  //   整段跳过，于是在地下画墙、保存，3D 里一堵都没有 —— 因为 full3d 是从
  //   图纸生成的，图纸里当然没有人后来画的那几堵。这里单独挤一份补上。
  //   （保存前的淡蓝预览走 manualWallPreview，那是"还没落库"的语义，两回事。）
  if (full3d && data.manual_walls?.length) {
    const manualMass = undergroundWallMass(data.manual_walls, {
      height: data.dimensions?.wall_height_m ?? 2.8,
      offsetX, offsetZ,
    });
    if (manualMass) {
      manualMass.name = `${floor.id}-manual-walls`;
      manualMass.position.y = slabThickness + 0.01;
      group.add(manualMass);
    }
  }

  // ★ 有 full3d 时不挂**图纸原文**的 DOM 房间名/分区牌/交通核牌：那些文字
  //   （房间名、坡道号、车位编号、电梯厅名）已经作为世界坐标贴图画在地面上了，
  //   再叠一层 DOM 就是同一句话写两遍。电梯厅改由 full3d 的青色高亮表达。
  //
  // ★★ 但**人自己加的房间名必须挂**（2026-09-08 修）。原来这里是"什么都不挂"，
  //    于是在地下随便点一下、输入房间名、确定 —— 画面上一点变化都没有，
  //    数据其实存进去了（用户 2026-09-08 报的就是这个）。图纸上没有的东西，
  //    地面贴图里当然也没有，只能靠 DOM 牌子。
  if (full3d) {
    // ── 电梯厅的楼栋号牌（2026-09-08）──────────────────────────────────
    // 用户圈着 B2 那 9 个电梯厅：「这里都是有楼栋号的，这里做一个高亮的显示」。
    // 高亮体块其实一直在（`lobbies`，B2 9 / B3 12 / B4 5 个），但**没有名字**，
    // 而图纸原文那个「X号楼」只有 0.4 m 高 —— 摊在 278~380 m 的整层里是亚像素，
    // 等于没有。所以这里补一块 DOM 牌子：它是屏幕恒定尺寸，多远都读得出。
    //
    // ★ 这不违反上面那条"有 full3d 就不挂图纸原文"的规矩：那条针对的是
    //   **成片重复**的地面文字（车位编号 1421 条、坡道号）。电梯厅是全层唯一
    //   能辨位的东西（§2.4），9~12 块牌子不是"同一句话写两遍"，是把看不见的
    //   那句话放大到看得见。
    // 优先级给到 8000：地下上千个车位长得一模一样，这几块牌子被普通房间名
    // 挤掉就等于白做（和人工标记区 9000 同一档，标记区是人特意圈的，更高）。
    const lobbySrc = (full3d.lobbies || [])
      .filter((lb) => lb?.name && Array.isArray(lb.center));
    const lobbyLabels = lobbySrc.map((lb) => ({
      // 产物是 (x, y=图纸Y)，场景里 z = -y；attachRoomLabels 再减本层中心偏移
      text: lb.subtitle ? `${lb.name} · ${lb.subtitle}` : lb.name,
      scene: [lb.center[0], -lb.center[1]],
    }));
    const attachedLobby = attachRoomLabels(group, lobbyLabels,
      slabThickness + LOBBY_STYLE.height + 1.4, {
        className: "rlab lobby-lab", priorityBoost: 8000,
        offsetX, offsetZ, append: true, kind: "lobby",
      });
    // 每块牌子补一行"这个电梯厅有几台点位"（2026-09-13，见 attachLobbyCameraLine）
    const lobbyStart = attachedLobby.length - lobbyLabels.length;
    lobbySrc.forEach((lb, i) => {
      const item = attachedLobby[lobbyStart + i];
      if (item) attachLobbyCameraLine(item, lb, data.cameras);
    });
    attachRoomLabels(group, data.__manual_labels || [], slabThickness + 3.8,
      { append: true, offsetX, offsetZ, priorityBoost: 5000 });
  } else if (detail) {
    // 房间名：地下二层那 73 个档口名就是"看得出这不只是车库"的关键
    attachRoomLabels(group, detail.labels,
      slabThickness + (detail.walls?.[0]?.height_m ?? 2.8) + 1.0, { append: true });
  } else {
    // 没有内隔墙副本的层（读失败或该层压根没有）：手工补的房间名照样要显示，
    // 否则人在这层加了标注却看不见，会以为没保存成功。
    attachRoomLabels(group, data.__labels_when_no_detail || [], slabThickness + 3.8,
      { append: true });
  }
  if (!full3d) {
    // 垂直交通核的字牌。**必须在房间名之后挂**（append 到同一个数组里），
    // 靠 priorityBoost 抢位置，保证任何视角下电梯厅都不会被普通房间名挤掉。
    attachCoreLabels(group, data, floor, slabThickness);
    // 楼栋分区的大字牌，浮在最高处、优先级最高：它回答的是"我现在在哪栋楼底下"，
    // 比任何单个房间名都重要。
    attachZoneLabels(group, data, floor, slabThickness);
  }

  // 车位编号的 DOM 标签：**有 full3d 就不要**。那份把图纸上的 PKNG-SIGN
  // 文字原样画在地面（B3 1421 条），DOM 再画一遍是同一个编号叠两次。
  group.userData.stallContext = full3d ? null : {
    group, stalls: data.stalls || [],
    offsetX, offsetZ, liftY: slabThickness + 0.4,
  };

  // 人工圈的标记区（电梯厅 / 楼栋 / 自定义区域）。见 attachMarks 的注释。
  attachMarks(group, data.__marks || [], {
    offsetX, offsetZ, baseY: slabThickness + 0.01,
  });

  group.visible = false;
  // ★ 兜底：同一层如果已经有一组挂着（两次进层的构建撞在一起，见
  //   ensureUndergroundDetailGroup），把先落地的那份整组回收掉。
  //   不回收的话它会**留在场景里而且是 visible 的** —— 几何、点位、DOM 牌子
  //   全都变成两份，实测就是"每个楼栋号牌子出现两次"。
  const stale = floorDetailGroups.get(floor.id);
  if (stale && stale !== group) {
    disposeRoomLabels(stale);
    disposeObject3D(stale);
    floorDetailRoot.remove(stale);
  }
  floorDetailRoot.add(group);
  floorDetailGroups.set(floor.id, group);
  return group;
}

/* ── 同一层只许建一次（2026-09-08）────────────────────────────────────
   `buildUndergroundFloorDetail` 是**异步**的（B3 全要素几何实测 4.8 秒）。
   原来两处调用都写成 `if (!floorDetailGroups.get(id)) await build(...)`，
   两次进层的调用撞在一起时**两边都查不到缓存**，于是各建一组：
   `floorDetailGroups` 只留下后建的那份，先建的那份留在 floorDetailRoot 里
   继续渲染 —— 整层几何画两遍，楼栋号牌子也出现两次（2026-09-08 实测）。

   用一张"在建中"的 Promise 表收口：同一层的第二个调用等第一个的结果。
   ──────────────────────────────────────────────────────────────────── */
const undergroundDetailBuilds = new Map();

function ensureUndergroundDetailGroup(floor, data, detail) {
  const existing = floorDetailGroups.get(floor.id);
  if (existing) return Promise.resolve(existing);
  let pending = undergroundDetailBuilds.get(floor.id);
  if (!pending) {
    pending = buildUndergroundFloorDetail(floor, data, detail)
      .finally(() => undergroundDetailBuilds.delete(floor.id));
    undergroundDetailBuilds.set(floor.id, pending);
  }
  return pending;
}

/**
 * 地下层的权威墙体 + 房间名。
 *
 * ★ 读的是 `data/underground_detail_<id>.json` 这份**脱敏副本**，
 *   不是 `underground-authority-rebuild/output/D_<id>_scene.json` 原件 ——
 *   原件里 466 台相机带内网 IP，直接 fetch 就是把内网地址
 *   发进浏览器，违反本项目"相机绝不携带内网 IP 进入前端数据"的硬合同。
 *   （注释里也不许写真实地址——`research/` 整棵树都在 :8092 的服务目录下，
 *     .js/.py 同样能被 fetch 到。）
 *   副本只含墙体和房间名，一台相机都不带；相机仍由 parking 产物提供。
 *
 * ★ 副本里的坐标已经换算到 parking 显示坐标系了。两套产物的 **Z 轴符号相反**，
 *   不是纯平移（纯平移假设下残差 max 270m，X平移+Z翻转后 0.1mm）。
 *   换算在构建期做掉，前端不需要知道这回事。
 */
const undergroundDetailCache = new Map();

async function fetchUndergroundDetailRaw(floor) {
  if (!floor.detail_scene_source) return null;      // 没有内隔墙副本的层
  const response = await fetch(floor.detail_scene_source, { cache: "no-store" });
  if (!response.ok) {
    console.warn(`${floor.id} 权威墙体读取失败：HTTP ${response.status}`);
    return null;                                     // 读不到就只画车位，不阻断
  }
  const data = await response.json();
  if (data.schema !== floor.detail_scene_schema) {
    console.warn(`${floor.id} 权威墙体数据合同不匹配：${data.schema}`);
    return null;
  }
  return data;
}

/**
 * 人工修正对地下是**跨两份产物**的：内隔墙和房间名在 detail 副本里，
 * 外墙和车位在 parking 那份里，但它们共用一个 scope（D_B2 之类）——
 * 对用户来说那就是同一层。坐标换算参数只有 parking 那份有，所以要把它传进来。
 */
function applyEditsToUndergroundDetail(detail, parking, edits) {
  if (!detail || !parking || isEmptyEdits(edits)) return detail;
  const toScene = sceneMapperFrom(parking.coordinate_system);
  detail.walls = applyWallEdits(detail.walls, edits, { toScene, skipAdded: true });
  detail.labels = applyLabelEdits(detail.labels, edits, { toScene });
  detail.__edited = true;
  return detail;
}

/* ============================================================
   地坪漆 / 交通设施 / 涂装标识（2026-09-01 接入）
   ------------------------------------------------------------
   源图是另一份竣工图（`D-marking.dxf`），经**柱阵配准**（纯平移
   X+800000mm，三层残差 0.0 mm）套到车库坐标系上，产物
   `D_<id>_marking.json` 与 parking 同一套 scene 坐标。

   它带来两样别处没有的东西：
     ① **楼栋分区是图纸直接写的**（`0-停车位` 图层 522 条「X号楼」文字），
        比 parking 那份"按电梯编号头部反推"实在得多，覆盖的楼栋也多得多。
     ② 电梯井（EVTR 图层）、车位类型（无障碍/充电/子母/侧方/微型）、
        地面导向箭头、减速带、反光镜 —— 让 2.5D 车库真的像个车库。
   ============================================================ */
/* ============================================================
   地下车库的全要素 3D（2026-09-01 换外形）
   ------------------------------------------------------------
   用户 2026-09-01：「完全抛弃现在的模式，完全还原这张 dwg 的所有元素」，
   并要求园区总览里那三块预览板的外形也跟着换。

   这里换掉的是**外形**：车位/车道/柱/墙/地坪漆/箭头/减速带/车位编号
   全部由 full3d 产物一次给出（图上有什么就有什么）。
   **相机不换** —— 那张地坪漆图上一台相机都没有，国标码全在安防图那条链路，
   仍从 D_<层>_parking.json 的 cameras 来。两份共用同一套 scene 坐标。

   `图框` 是图纸的图幅边框和标题栏，在园区场景里没有意义（还会让楼板显小
   24 m），整层不画。
   ============================================================ */
const UNDERGROUND_FULL3D_HIDDEN_LAYERS = new Set(["图框", "A图框交施", "SP-布局框"]);
const undergroundFull3dCache = new Map();
const undergroundLobbyMats = [];

/**
 * 地下楼板：**车库真实轮廓**（产物 footprint = 地面漆色块的并集），
 * 不是包围盒矩形。用户 2026-09-01：矩形托底四周一圈死区，像"图纸摊在板上"。
 * 没有 footprint 的产物返回 null，调用方退回原来的矩形楼板。
 */
function undergroundFootprintSlab(data, floor, { thickness, color, edgeColor }) {
  const [offsetX, offsetZ] = floor.scene_center_m;
  const shapes = full3dFootprintShapes(data, { THREE, offsetX, offsetZ });
  if (!shapes.length) return null;
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: thickness, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);                 // Shape 建在 XY 平面，转到 XZ
  geo.translate(0, thickness, 0);           // 转完板在 y ∈ [-t, 0]，抬回 [0, t]
  const group = new THREE.Group();
  group.name = `${floor.id}-footprint-slab`;
  // ★ 楼板**必须完全不透明**。踩过：给它 opacity 0.95 之后，three.js 把半透明
  //   对象排在**所有不透明对象之后**渲染，而地面填充为了防 z-fighting 是
  //   `depthWrite:false` 的（深度缓冲里没有它们的记录），于是楼板反过来盖在
  //   地面上，整层被那层深蓝刷暗 —— 用户 2026-09-02 报的"旋转有问题"里，
  //   单层态一片黑就是这个。总览态填充本身也是半透明（dim 0.85），
  //   两边同在透明队列里按 renderOrder 排序，反而看不出来。
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
    color, side: THREE.DoubleSide,
  }));
  mesh.renderOrder = 0;
  group.add(mesh);
  const edge = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 25),
    new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.85 }),
  );
  edge.renderOrder = 1;
  edge.raycast = () => {};
  group.add(edge);
  group.userData.pickTarget = mesh;
  return group;
}

async function loadUndergroundFull3d(floor) {
  if (!floor.full3d_source) return null;
  if (undergroundFull3dCache.has(floor.id)) return undergroundFull3dCache.get(floor.id);
  const response = await fetch(floor.full3d_source, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`${floor.name} 全要素几何读取失败：HTTP ${response.status}`);
  }
  const data = await response.json();
  if (data.schema !== FULL3D_SCHEMA) {
    throw new Error(`${floor.name} 全要素数据合同不匹配：${data.schema}`);
  }
  undergroundFull3dCache.set(floor.id, data);
  return data;
}

/**
 * 地上楼层的图纸 2D 线稿（楼梯/电梯/家具），`plan-linework/v1`。
 * 读不到不抛错——线稿是可选的观感层，缺了就退回 3D 体块，不能让整层打不开。
 */
const planLineworkCache = new Map();
async function loadPlanLinework(floor) {
  if (!floor.linework_source) return null;
  if (planLineworkCache.has(floor.id)) return planLineworkCache.get(floor.id);
  let data = null;
  try {
    const response = await fetch(floor.linework_source, { cache: "no-store" });
    if (response.ok) {
      const parsed = await response.json();
      if (parsed.schema === LINEWORK_SCHEMA) data = parsed;
      else console.warn(`${floor.label} 线稿 schema 不匹配：${parsed.schema}`);
    } else {
      console.warn(`${floor.label} 线稿读取失败：HTTP ${response.status}`);
    }
  } catch (error) {
    console.warn(`${floor.label} 线稿读取失败`, error);
  }
  planLineworkCache.set(floor.id, data);
  return data;
}

/**
 * 建一层地下车库的全要素几何。
 *
 * @param {object} opts
 *   - overview  总览态：压暗、只画大字（车位编号在那个尺度是亚像素，
 *               却要吃掉一整张 4096² 文字图集，三层就是三张）
 */
async function undergroundFull3dGroup(data, floor, opts = {}) {
  const { overview = false, hiddenWallIds = null } = opts;
  const [offsetX, offsetZ] = floor.scene_center_m;
  // ★ 分帧构建（2026-09-07）。实测进 B3 要 4.8 秒，其中单帧阻塞 1.5 秒 ——
  //   主线程冻死那么久，连"正在加载"都刷不出来，用户看到的就是"卡住了"。
  //   分帧不会更快，但每隔几十毫秒让出一次，提示能动、页面还活着。
  const built = await buildFull3dSceneAsync(data, {
    onProgress: ({ phase }) => setBusyDetail(phase),
    THREE,
    offsetX,
    offsetZ,
    dim: overview ? 0.85 : 1,
    texts: true,
    // 总览态只留 0.8 m 以上的大字（坡道号、楼栋名），车位编号那类 0.2~0.6 m 的全省。
    minTextHeightM: overview ? 0.8 : 0,
    lobbies: true,
    // 人工删掉的墙面（`_edits/<scope>.json` 的 walls.removed），见 full3dWallFaces
    hiddenWallIds,
    maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
  });
  // 图幅边框/标题栏不进园区场景
  data.layers.forEach((layer, i) => {
    if (UNDERGROUND_FULL3D_HIDDEN_LAYERS.has(layer.name)) built.layerGroups[i].visible = false;
  });
  if (built.lobbyMats) undergroundLobbyMats.push({ mats: built.lobbyMats, dim: overview ? 0.85 : 1 });
  built.group.userData.full3d = built;
  return built.group;
}

const undergroundMarkingCache = new Map();

async function loadUndergroundMarking(floor) {
  if (undergroundMarkingCache.has(floor.id)) return undergroundMarkingCache.get(floor.id);
  // 路径按约定从 parking 的 scene_source 推：同目录、同前缀，换后缀。
  // 这样新增楼层不用再改一处清单（手抄清单漏一项就静默失效，是本项目的老坑）。
  const url = String(floor.scene_source || "").replace(/_parking\.json$/, "_marking.json");
  if (!url.endsWith("_marking.json")) return null;
  let data = null;
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (r.ok) {
      const j = await r.json();
      if (j.schema === "underground-marking-scene/v1") data = j;
      else console.warn(`${floor.id} 标识图数据合同不匹配：${j.schema}`);
    }
  } catch (error) {
    console.warn(`${floor.id} 标识图读取失败`, error);
  }
  undergroundMarkingCache.set(floor.id, data);
  return data;
}

/**
 * 车形标的纹理：一次画好，上千个实例共用同一张。
 * 画的是俯视车轮廓（和图纸上那个白色车形标一个意思），不是照片级，
 * 只要在 2.5D 里一眼看出"这格是停车位"就够。
 */
let _carTex = null;
function carSymbolTexture() {
  if (_carTex) return _carTex;
  const S = 128;
  const cv = document.createElement("canvas");
  cv.width = S;
  cv.height = S;
  const g = cv.getContext("2d");
  g.clearRect(0, 0, S, S);
  g.strokeStyle = "#ffffff";
  g.lineWidth = 5;
  g.lineJoin = "round";
  // 车身（上北下南，车头朝上）
  const body = (x, y, w, h, r) => {
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y);
    g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r);
    g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r);
    g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
    g.stroke();
  };
  body(34, 14, 60, 100, 16);
  // 前后挡风
  g.lineWidth = 4;
  g.beginPath(); g.moveTo(44, 40); g.lineTo(84, 40); g.stroke();
  g.beginPath(); g.moveTo(44, 88); g.lineTo(84, 88); g.stroke();
  // 后视镜
  g.beginPath(); g.moveTo(30, 52); g.lineTo(34, 52); g.stroke();
  g.beginPath(); g.moveTo(94, 52); g.lineTo(98, 52); g.stroke();
  _carTex = new THREE.CanvasTexture(cv);
  _carTex.anisotropy = 4;
  return _carTex;
}

/** 车位类型的配色。运营上完全不是一回事，必须一眼分得开。 */
const STALL_TYPE_STYLE = {
  charging:   { color: 0x2ee6a0, label: "充电桩车位" },
  accessible: { color: 0x4d9dff, label: "无障碍车位" },
  tandem:     { color: 0xb98bff, label: "子母车位" },
  parallel:   { color: 0x00c8d4, label: "侧方车位" },
  micro:      { color: 0xffa23a, label: "微型车位" },
  visitor:    { color: 0xffd166, label: "访客车位" },
};

/**
 * 标识层几何：车位类型色块、导向箭头、减速带、反光镜、电梯井。
 * 全部合并成少数几个 draw call —— B3 一层有 731 个类型车位 + 244 个箭头，
 * 逐个 Mesh 会把 draw call 抬到四位数，和 9 路视频抢同一个 GPU 进程。
 */
function markingGeometry(marking, floor, { dim = 1 } = {}) {
  const group = new THREE.Group();
  group.name = `${floor.id}-marking`;
  if (!marking) return group;
  const [offsetX, offsetZ] = floor.scene_center_m;

  // ⓪ 地坪漆区块：图纸画出来的整片停车区轮廓，按所属楼栋上色。
  //    这是"车库像个车库"的底子 —— 边界是图纸漆线，不是我算出来的凸包。
  //    画在最底下（y 最低、renderOrder 最小），别盖住车位和车道。
  const paint = marking.paint_areas || [];
  if (paint.length) {
    const zoneColor = new Map();
    (marking.building_zones || []).forEach((z, i) => {
      zoneColor.set(z.display_name, ZONE_COLORS[i % ZONE_COLORS.length]);
    });
    // 同色的合并成一个几何体，一种楼栋一个 draw call
    const byColor = new Map();
    paint.forEach((a) => {
      const color = zoneColor.get(a.owner) ?? 0x5d7186;   // 不属于任何分区的用中性灰
      if (!byColor.has(color)) byColor.set(color, []);
      byColor.get(color).push(a);
    });
    byColor.forEach((areas, color) => {
      const verts = [];
      areas.forEach((a) => {
        const poly = a.polygon_scene;
        if (poly.length < 3) return;
        // 扇形三角化。地坪漆区块是凹多边形居多（一整排车位带缺口），
        // 扇形化在凹处会溢出一点 —— 用 THREE.Shape 走 earcut，形状才对。
        const shape = new THREE.Shape();
        poly.forEach((p, i) => {
          const x = p[0] - offsetX;
          const z = p[1] - offsetZ;
          if (i) shape.lineTo(x, z); else shape.moveTo(x, z);
        });
        shape.closePath();
        const g = new THREE.ShapeGeometry(shape);
        const pos = g.getAttribute("position");
        for (let i = 0; i < pos.count; i += 1) {
          verts.push(pos.getX(i), 0.035, pos.getY(i));
        }
        g.dispose();
      });
      if (!verts.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      const material = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.3 * dim,
        side: THREE.DoubleSide, depthWrite: false,
      });
      material.userData.baseOpacity = 0.3 * dim;
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = `${floor.id}-paint-${color.toString(16)}`;
      mesh.renderOrder = 2;
      mesh.raycast = () => {};
      group.add(mesh);
    });
  }

  // ① 车位类型：每种一个 InstancedMesh（扁盒子贴地）
  const byKind = new Map();
  (marking.stall_types || []).forEach((s) => {
    if (!byKind.has(s.kind)) byKind.set(s.kind, []);
    byKind.get(s.kind).push(s);
  });
  (marking.visitor_stalls || []).forEach((s) => {
    if (!byKind.has("visitor")) byKind.set("visitor", []);
    byKind.get("visitor").push({ ...s, kind: "visitor" });
  });
  byKind.forEach((items, kind) => {
    const style = STALL_TYPE_STYLE[kind];
    if (!style) return;
    const material = new THREE.MeshBasicMaterial({
      color: style.color, transparent: true, opacity: 0.55 * dim, depthWrite: false,
    });
    material.userData.baseOpacity = 0.55 * dim;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.02, 1),
      material, items.length);
    mesh.name = `${floor.id}-stall-${kind}`;
    const mat4 = new THREE.Matrix4();
    items.forEach((s, i) => {
      mat4.makeScale(s.w_m ?? 2.2, 1, s.d_m ?? 5.0);
      mat4.setPosition(s.scene[0] - offsetX, 0.065, s.scene[1] - offsetZ);
      mesh.setMatrixAt(i, mat4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.renderOrder = 5;
    mesh.raycast = () => {};
    group.add(mesh);
  });

  // ② 地面导向箭头：合并成一个三角面片集合
  const arrowVerts = [];
  (marking.arrows || []).forEach((a) => {
    const x = a.scene[0] - offsetX;
    const z = a.scene[1] - offsetZ;
    // 图上箭头 450mm 见方；这里画成 1.6m 长的三角形，缩得太小在 380m 的板上看不见
    const L = 1.6;
    const W = 0.9;
    const rad = ((a.angle_deg ?? 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const put = (dx, dz) => arrowVerts.push(
      x + dx * cos - dz * sin, 0.075, z + dx * sin + dz * cos);
    put(L / 2, 0); put(-L / 2, W / 2); put(-L / 2, -W / 2);
  });
  if (arrowVerts.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(arrowVerts, 3));
    const material = new THREE.MeshBasicMaterial({
      color: 0xfff2c4, transparent: true, opacity: 0.85 * dim,
      side: THREE.DoubleSide, depthWrite: false,
    });
    material.userData.baseOpacity = 0.85 * dim;
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `${floor.id}-arrows`;
    mesh.renderOrder = 6;
    mesh.raycast = () => {};
    group.add(mesh);
  }

  // ③ 减速带：黄色扁条
  const bumps = marking.speed_bumps || [];
  if (bumps.length) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xffc233, transparent: true, opacity: 0.8 * dim, depthWrite: false,
    });
    material.userData.baseOpacity = 0.8 * dim;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.09, 1),
      material, bumps.length);
    mesh.name = `${floor.id}-speed-bumps`;
    const mat4 = new THREE.Matrix4();
    bumps.forEach((b, i) => {
      mat4.makeScale(Math.max(b.w_m, 0.4), 1, Math.max(b.d_m, 0.4));
      mat4.setPosition(b.scene[0] - offsetX, 0.09, b.scene[1] - offsetZ);
      mesh.setMatrixAt(i, mat4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.renderOrder = 7;
    mesh.raycast = () => {};
    group.add(mesh);
  }

  // ④ 反光镜：立在杆上的小圆盘
  const mirrors = marking.mirrors || [];
  if (mirrors.length) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xcfe6ff, transparent: true, opacity: 0.9 * dim,
      side: THREE.DoubleSide, depthWrite: false,
    });
    material.userData.baseOpacity = 0.9 * dim;
    const mesh = new THREE.InstancedMesh(new THREE.CircleGeometry(0.5, 12),
      material, mirrors.length);
    mesh.name = `${floor.id}-mirrors`;
    const mat4 = new THREE.Matrix4();
    const tilt = new THREE.Matrix4().makeRotationX(-Math.PI / 2.4);
    mirrors.forEach((m, i) => {
      mat4.copy(tilt);
      mat4.setPosition(m.scene[0] - offsetX, 2.4, m.scene[1] - offsetZ);
      mesh.setMatrixAt(i, mat4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.renderOrder = 8;
    mesh.raycast = () => {};
    group.add(mesh);
  }

  // ③.5 车形标：图纸每个车位里画的那个车轮廓（`0-BN-CAR`）。
  //      用户 2026-09-01 指着 CAD 截图要"这里的图标"，这个最显眼。
  //      一层上千个，用**一张画布纹理 + 一个 InstancedMesh**：1 个 draw call。
  const cars = marking.car_symbols || [];
  if (cars.length) {
    const mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: carSymbolTexture(), transparent: true, opacity: 0.5 * dim,
        depthWrite: false,
      }),
      cars.length,
    );
    mesh.material.userData.baseOpacity = 0.5 * dim;
    mesh.name = `${floor.id}-car-symbols`;
    const mat4 = new THREE.Matrix4();
    const flat = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    const turn = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
    const scale = new THREE.Matrix4();
    cars.forEach((c, i) => {
      // 车标是细长的，`along` 说明长边在哪个轴上 —— 横竖画反了整层看着就是乱的
      scale.makeScale(c.w_m ?? 2.0, c.d_m ?? 4.6, 1);
      mat4.copy(flat);
      if (c.along === "z") mat4.multiply(turn);
      mat4.multiply(scale);
      mat4.setPosition(c.scene[0] - offsetX, 0.07, c.scene[1] - offsetZ);
      mesh.setMatrixAt(i, mat4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.renderOrder = 6;
    mesh.raycast = () => {};
    group.add(mesh);
  }

  // ④.5 柱护角：图纸 `护角` 图层，柱脚那圈橙红色防撞条。
  //      用户 2026-09-01 指着 CAD 截图要"这里的图标"，护角是里面最显眼的一种
  //      （橙红方框套在柱子上），B2/B3/B4 各 422/887/293 个。
  const guards = marking.corner_guards || [];
  if (guards.length) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xe8582a, transparent: true, opacity: 0.9 * dim, depthWrite: false,
    });
    material.userData.baseOpacity = 0.9 * dim;
    // 环形：柱边一圈，中间镂空，正好套在柱子外面
    const mesh = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.42, 0.62, 4, 1, Math.PI / 4),
      material, guards.length);
    mesh.name = `${floor.id}-corner-guards`;
    const mat4 = new THREE.Matrix4();
    const flat = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    guards.forEach((g, i) => {
      mat4.copy(flat);
      mat4.setPosition(g.scene[0] - offsetX, 0.11, g.scene[1] - offsetZ);
      mesh.setMatrixAt(i, mat4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.renderOrder = 8;
    mesh.raycast = () => {};
    group.add(mesh);
  }

  // ⑤ 电梯井：金色实体盒。用户 2026-09-01：「这里的电梯就很明显了」——
  //    这是图纸 EVTR 图层的井道本体，比按房间名推的电梯厅位置更硬。
  const lifts = marking.elevators || [];
  lifts.forEach((e) => {
    const w = Math.max(e.extent_m?.[0] ?? 2.5, 1.8);
    const d = Math.max(e.extent_m?.[1] ?? 2.5, 1.8);
    const h = 3.2;
    const material = new THREE.MeshStandardMaterial({
      color: 0xffd166, emissive: 0x6b4a00, roughness: 0.5,
      transparent: true, opacity: 0.55 * dim,
    });
    material.userData.baseOpacity = 0.55 * dim;
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    box.position.set(e.scene[0] - offsetX, h / 2 + 0.1, e.scene[1] - offsetZ);
    box.name = `${floor.id}-lift-shaft`;
    box.renderOrder = 9;
    box.raycast = () => {};
    group.add(box);
  });

  return group;
}

async function loadUndergroundDetail(floor) {
  if (!floor.detail_scene_source) return null;
  if (undergroundDetailCache.has(floor.id)) return undergroundDetailCache.get(floor.id);
  const data = await fetchUndergroundDetailRaw(floor);
  if (!data) return null;
  applyEditsToUndergroundDetail(data, floorSceneCache.get(floor.id),
    floorEditsCache.get(floor.id) || {});
  undergroundDetailCache.set(floor.id, data);
  return data;
}

/**
 * 副本读不到 / 该层没有副本时，手工加的房间名也得有地方落。
 * 挂到 parking 数据上，buildUndergroundFloorDetail 的 else 分支去取。
 */
function undergroundFallbackLabels(parking, edits) {
  if (!parking || !edits || isEmptyEdits(edits)) return [];
  const toScene = sceneMapperFrom(parking.coordinate_system);
  return applyLabelEdits([], edits, { toScene });
}

/* ---------- 楼层几何的 LRU 淘汰 ---------- */

/**
 * 楼层详图建一次就缓存复用（进出楼层只切 visible），所以**不漏**；
 * 但它从不释放，天花板很高。实测（2026-08-19，逛完全部 30 层再逛一遍）：
 *
 *   geometries 264 → 13822，textures 6 → 572，JS heap 12MB → 205MB，
 *   第二轮完全持平 —— 证明缓存复用是对的，涨的是"逛过多少层"的永久欠账。
 *
 * 这 200MB 和 1.3 万个 geometry 是和 9 路视频解码器抢同一个渲染/GPU 进程的，
 * 直接抬高崩溃前的水位线。所以只保留最近用过的若干层，其余整组释放。
 *
 * Three.js 不会自动回收 GPU 侧资源，必须手动 dispose，且**材质与纹理要分开处理**
 * （一张纹理可能被多个材质引用）。这里各工厂函数都是每个 mesh 新建自己的
 * geometry/material/texture，楼层之间没有共享，所以整组释放是安全的 ——
 * 将来若改成共享材质，这个假设就不成立了，必须同步改这里。
 */
const FLOOR_DETAIL_LRU = 6;
const floorDetailUsage = []; // floor.id，越靠后越新

function touchFloorDetail(floorId) {
  const at = floorDetailUsage.indexOf(floorId);
  if (at >= 0) floorDetailUsage.splice(at, 1);
  floorDetailUsage.push(floorId);
}

/** 整组释放：几何、材质、材质挂的所有纹理，外加拾取表里的登记。 */
function disposeObject3D(root) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    const materials = Array.isArray(obj.material)
      ? obj.material
      : obj.material
        ? [obj.material]
        : [];
    materials.forEach((material) => {
      // 纹理不随材质一起走，要自己找出来 dispose（map / alphaMap / ...）
      // 但**跨楼层共享的纹理不能动**（`tex.userData.shared`，见 cameraArrowTexture）：
      // 淘汰一层就把别层还在用的贴图 dispose 掉，是 §8 明文警告过的那种连累。
      Object.values(material).forEach((value) => {
        if (value && value.isTexture && !value.userData?.shared) value.dispose();
      });
      material.dispose();
    });
    // 射线拾取表持有 mesh 强引用；不摘掉的话既回收不了，
    // 之后 hitTest 还会打到已经 dispose 的几何上。
    const at = pickables.indexOf(obj);
    if (at >= 0) pickables.splice(at, 1);
    // 悬停高亮也可能正指着这个 mesh，留着就是悬挂引用
    if (obj === boardHoverMesh) boardHoverMesh = null;
    if (obj === hoveredObject) hoveredObject = null;
    // 点位图标每帧要遍历，回收时必须摘掉，否则是悬挂引用 + 白跑的计算
    cameraSprites.delete(obj);
  });
  // 屏幕空间房间名是 DOM，不在 three 的对象树里，得单独收
  disposeRoomLabels(root);
  root.parent?.remove(root);
}

/** 超出 LRU 上限就淘汰最久没用的，但绝不动当前正在看的那层。 */
function evictFloorDetails(keepId) {
  while (floorDetailUsage.length > FLOOR_DETAIL_LRU) {
    const victim = floorDetailUsage.find(
      (id) => id !== keepId && id !== activeFloor?.id,
    );
    if (!victim) break; // 都动不得，等下次
    floorDetailUsage.splice(floorDetailUsage.indexOf(victim), 1);
    const group = floorDetailGroups.get(victim);
    if (group) disposeObject3D(group);
    floorDetailGroups.delete(victim);
    // 原始 JSON 也一起丢：重进该层会重新 fetch（本地服务，几十毫秒）
    floorSceneCache.delete(victim);
  }
}

/* ============================================================
   人工修正的套用
   ------------------------------------------------------------
   产物 JSON 一个字节都不改，修正单独存在 research/_edits/<scope>.json，
   这里在**加载之后、建几何之前**叠上去。理由见 _edits/README.md：
   产物是脚本生成的，改产物下次重跑就没了，而且会污染 qa_gate 的基线。

   scope 从产物文件名推导（`scopeChain`），8号楼 3F~13F 那 11 层共用一张
   合并图幅，墙的修正挂在父 scope 上、房间名挂在本层，由 scopeChain 处理。
   ============================================================ */
const floorEditsCache = new Map();   // floor.id → 合并后的修正

async function editsForFloor(floor, data) {
  if (floorEditsCache.has(floor.id)) return floorEditsCache.get(floor.id);
  const chain = scopeChain(data, floor.scene_source);
  const edits = await loadEditsChain(chain.readOrder);
  edits.__chain = chain;
  floorEditsCache.set(floor.id, edits);
  return edits;
}

/** 楼层数据被改过后要重新拉修正 + 重建几何时调用。 */
function invalidateFloorEdits(floorId) {
  floorEditsCache.delete(floorId);
  floorSceneCache.delete(floorId);
  undergroundDetailCache.delete(floorId);
}

/**
 * 把重算好的墙体块顶掉产物那份。
 *
 * ★ 3D 挤出的是 `wall_mass`，不是 `walls`。人工修正只改 `walls`，
 *   所以必须另外把 `_edits/_derived/<scope>_mass.json` 叠上来，
 *   否则改了墙 3D 一点不变（用户 2026-09-02 报的就是这个）。
 */
function applyEditedMass(data, mass) {
  if (!mass) return data;
  if (mass.wall_mass) data.wall_mass = mass.wall_mass;
  if (mass.envelope_mass) data.envelope_mass = mass.envelope_mass;
  if (mass.glass_mass) data.glass_mass = mass.glass_mass;
  data.__edited_mass = mass.counts || true;
  return data;
}

function applyEditsToPlanScene(data, edits) {
  if (isEmptyEdits(edits)) return data;
  const toScene = sceneMapperFrom(data.coordinate_system);
  // 删除/挪动按 id 生效，三个桶都要过一遍（id 是全局唯一的，套三次不会误伤）；
  // 新增按 bucket 分流，默认进 walls。
  data.walls = applyWallEdits(data.walls, edits, { toScene, bucket: "wall" });
  data.envelope = applyWallEdits(data.envelope, edits, { toScene, bucket: "envelope" });
  data.glass = applyWallEdits(data.glass, edits, { toScene, bucket: "glass" });
  data.labels = applyLabelEdits(data.labels, edits, { toScene });
  // 点位校准（2026-09-06）：人挪过的相机按修正文件里的 mm 坐标重定位。
  data.cameras = applyCameraEdits(data.cameras, edits, { toScene });
  data.__marks = applyMarkEdits(edits, { toScene });
  data.__edited = true;
  return data;
}

async function fetchFloorRaw(floor) {
  // 楼层用 label，地下层用 name。
  const displayName = floor.label ?? floor.name ?? floor.id;
  const response = await fetch(floor.scene_source, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`${displayName} 场景读取失败：HTTP ${response.status}`);
  }
  const data = await response.json();
  if (data.schema !== floor.scene_schema) {
    throw new Error(`${displayName} 数据合同不匹配：${data.schema}`);
  }
  return data;
}

/**
 * 把修正套进刚 fetch 回来的原始产物。
 *
 * ★ 必须对着**原始产物**套，不能对着已经套过一次的缓存再套一次 ——
 *   删除是幂等的，但"挪动"和"新增"会叠加（同一堵手工墙会出现两遍）。
 *   所以编辑模式预览时走的是 fetchFloorRaw + 本函数，而不是改缓存。
 */
function applyEditsToFloorData(floor, data, edits) {
  if (data.schema === PLAN_SCENE_SCHEMA) {
    applyEditsToPlanScene(data, edits);
  } else if (data.schema === "multi-building-authority-preview-scene/v1") {
    // 墙线版（5号楼 3F/4F/5F 这类）。它只有一个 walls 桶，没有 envelope/glass；
    // 坐标原点字段名又是第三个（cad_origin_used_mm），由 sceneMapperFrom 统一认。
    // ★ 不给这一档写分支的后果是：在这些层上加房间名会"保存成功但看不见"，
    //   而且不报错 —— 这正是本项目最怕的那种静默失效。
    if (!isEmptyEdits(edits)) {
      const toScene = sceneMapperFrom(data.coordinate_system);
      data.walls = applyWallEdits(data.walls, edits, { toScene, bucket: "wall" });
      data.labels = applyLabelEdits(data.labels, edits, { toScene });
      data.cameras = applyCameraEdits(data.cameras, edits, { toScene });
          data.__marks = applyMarkEdits(edits, { toScene });
      data.__edited = true;
    }
  } else if (floor.scene_schema === "underground-parking-scene/v1") {
    // 地下 parking 产物的老口径墙没有 id 字段（只有 source_handle），
    // 编辑器给它们编的是 `pw-<handle>`，这里必须用同一套算法反查，否则删不掉。
    const toScene = sceneMapperFrom(data.coordinate_system);
    data.walls = applyWallEdits(data.walls, edits, {
      toScene,
      idOf: (w) => w.id || (w.source_handle ? `pw-${w.source_handle}` : null),
      skipAdded: true,        // 手工新增的墙单独走 manual_walls，见下
    });
    // 新口径墙轴自带稳定 id（端点指纹 `wa-xxxxxxxx`），删除/挪动照常生效。
    if (data.wall_axes) {
      data.wall_axes = applyWallEdits(data.wall_axes, edits, { toScene, skipAdded: true });
    }
    // ★ 这一层如果人工声明了以手工标注为准（`wall_source: "manual"`），
    //   就**整份丢掉自动墙轴**，回到"老外墙 + detail 内隔墙 + 手工墙"那套渲染 ——
    //   也就是用户当初手改时看到的那一套。两份都画会重叠闪烁。
    //   产物里的 wall_axes 不受影响，核查页仍可拿它做对照。
    if (wallSourcePreference(edits) === "manual") {
      data.wall_axes = [];
      data.__wall_source = "manual";
    } else {
      data.__wall_source = data.wall_axes?.length ? "auto" : "legacy";
    }
    // 手工新增的墙单独一组：它带厚度和层高，走 detailWallsMerged 那条渲染路，
    // 而 parking 的墙是单面片。放进同一个数组会长得不一样。
    data.manual_walls = applyWallEdits([], edits, { toScene, bucket: "wall" });
    // 相机点位标注：键是国标码（没有才退回 id），渲染时按这个键去找相机。
      data.cameras = applyCameraEdits(data.cameras, edits, { toScene });
    // ★ full3d 的墙面不在 `walls`/`wall_axes` 里，删除靠**渲染时按 id 跳过**
    //   （见 _shared/full3d-scene.js 的 full3dWallFaces）。整份 removed 传下去，
    //   那边只认自己的 `f3w-` 前缀，撞不上地上墙轴的 id。
    data.__hidden_wall_ids = new Set(edits.walls?.removed || []);
    // 人工新增的房间名单独留一份：有 full3d 时图纸原文已经画在地面上，
    // 不再挂 DOM 牌子，但**人自己加的那几条必须看得见**（见 buildUndergroundFloorDetail）。
    data.__manual_labels = applyLabelEdits([], edits, { toScene });
    data.__marks = applyMarkEdits(edits, { toScene });
    data.__edited = !isEmptyEdits(edits);
  }
  return data;
}

/**
 * 产物 → 可渲染的场景数据：套人工修正 + 挂各种派生件。
 *
 * ★ **首次进层和编辑期重建必须走同一条**，否则两边会静默分叉。
 *   2026-09-14 实测踩过：`rebuildActiveFloor` 当年只抄了"套修正"那一半，
 *   漏了 `applyEditedMass` 和 `__linework`。表现是在标注编辑里**随便做一个
 *   动作**（加个房间名、点一下撤销），整层当场变样：
 *     · 墙退回机器产物的 wall_mass —— 人工描的墙全成了单薄的预览片；
 *     · 楼梯/电梯/家具从图纸 2D 线稿变回粗糙 3D 块。
 *   用户看到的就是「点一下撤销，楼层回退到很老的版本」。
 *   所以这里收成一个函数，两边都调它，让它**加不起来**第二种口径。
 */
async function composeFloorScene(floor, raw, edits) {
  const data = applyEditsToFloorData(floor, raw, edits);
  // 人工改过墙的平面层：把重算好的墙体块顶上来（见 applyEditedMass 的注释）。
  if (data.schema === PLAN_SCENE_SCHEMA) {
    applyEditedMass(data, await loadEditedMass(scopeChain(data, floor.scene_source).wallScope));
    // 图纸 2D 线稿（楼梯/电梯/家具）。挂在场景数据上，随缓存一起走。
    data.__linework = await loadPlanLinework(floor);
  }
  // 地下层再挂一份标识图（有就用，没有就 null）。挂在场景数据上而不是另开缓存，
  // 是为了让 rebuildActiveFloor / LRU 淘汰跟着一起走，不会漏回收。
  if (floor.scene_schema === "underground-parking-scene/v1") {
    data.__marking = await loadUndergroundMarking(floor);
    data.__full3d = await loadUndergroundFull3d(floor);
  }
  return data;
}

async function loadFloorScene(floor) {
  if (floorSceneCache.has(floor.id)) return floorSceneCache.get(floor.id);
  const raw = await fetchFloorRaw(floor);
  const data = await composeFloorScene(floor, raw, await editsForFloor(floor, raw));
  floorSceneCache.set(floor.id, data);
  return data;
}

/**
 * 编辑模式下的即时预览：拿**还没保存**的修正重建当前这一层。
 *
 * 关键是从原始产物重新算，而不是在已经套过修正的缓存上再套一次
 * （见 applyEditsToFloorData 的注释：挪动和新增会叠加）。
 * 一层几百到两千面，重建一次几十毫秒，换来的是"改完立刻看见"。
 */
async function rebuildActiveFloor(pendingEdits) {
  const floor = currentFloorInView();
  if (!floor) return;
  const merged = mergePendingEdits(pendingEdits);
  // ★ 地下三层重建一次要好几秒（几何构建，见 §5.6 实测：进 B3 是 4.8 秒）。
  //   这几秒里旧的整组已经还掉、新的还没建好，画面是**全黑的**——
  //   人刚点完「撤销」，看到楼层黑掉再回来，会读成"它把我的东西弄没了"。
  //   和进层同一套浮层，把这段空窗遮住并拦住交互。
  //   地上层几十毫秒，闪一下浮层反而碍事，所以只给地下挂。
  const heavy = floor.scene_schema === "underground-parking-scene/v1";
  if (heavy) await showBusy(`正在重建 ${floor.name ?? floor.id}`);
  try {
    await rebuildActiveFloorInner(floor, merged);
  } finally {
    if (heavy) hideBusy();
  }
}

async function rebuildActiveFloorInner(floor, merged) {
  // 先把旧的整组还掉，包括它的 DOM 标签和拾取登记
  const old = floorDetailGroups.get(floor.id);
  if (old) {
    disposeRoomLabels(old);
    disposeObject3D(old);
    floorDetailRoot.remove(old);
    floorDetailGroups.delete(floor.id);
  }
  floorSceneCache.delete(floor.id);
  undergroundDetailCache.delete(floor.id);

  // ★ 必须走 composeFloorScene，和首次进层同一条路。这里曾经只做了"套修正"
  //   那一半，漏掉人工墙体块和 2D 线稿 —— 于是编辑里随便点一下，整层就退回
  //   更老更糙的样子（见 composeFloorScene 顶上的注释）。
  const data = await composeFloorScene(floor, await fetchFloorRaw(floor), merged);
  floorSceneCache.set(floor.id, data);

  let group;
  if (floor.scene_schema === "underground-parking-scene/v1") {
    const detail = applyEditsToUndergroundDetail(
      await fetchUndergroundDetailRaw(floor), data, merged);
    if (detail) undergroundDetailCache.set(floor.id, detail);
    else data.__labels_when_no_detail = undergroundFallbackLabels(data, merged);
    group = await buildUndergroundFloorDetail(floor, data, detail);
    const host = undergroundGroups.get(floor.id);
    if (host) {
      group.position.set(host.position.x, host.position.y + 0.05, host.position.z);
    }
    setStallLabelContext(group.userData.stallContext || null);
  } else {
    group = buildFloorDetail(activeBuildingId, floor, data);
    const meshes = floorMeshesByBuilding.get(activeBuildingId) ?? [];
    const selected = meshes.find((mesh) => mesh.userData.floorId === floor.id);
    group.position.y = selected?.position.y ?? 0.22;
    group.userData.targetY = 0.22;
    group.userData.targetScale = 1;
    group.scale.setScalar(1);
  }
  floorDetailRoot.visible = true;
  floorDetailGroups.forEach((g, id) => { g.visible = id === floor.id; });
  updateOpacity();
}

/**
 * 当前正在看的是哪一层。
 *
 * ★ **不能只看 `activeFloor`**：`focusUnderground()` 从来不设它
 *   （地下单层态靠 `viewMode==="underground"` + `floorDetailRoot.visible` 判定），
 *   所以地上层 activeFloor 有值、地下层永远是 null。
 *   标注编辑靠它取当前层，只认 activeFloor 的话地下三层一进去就报
 *   "先进到某一层再编辑标注" —— 实测踩过。
 *   改成以**可见的那个楼层详情组**为准，两种情况都成立。
 */
function currentFloorInView() {
  if (!floorDetailRoot.visible) return null;
  for (const [, group] of floorDetailGroups) {
    if (group.visible && group.userData?.floor) return group.userData.floor;
  }
  return activeFloor ?? null;
}

/** 把编辑器手上的两份（房间名 scope / 墙 scope）合成一份给渲染用。 */
function mergePendingEdits(pending) {
  // ★ **每加一个修正桶，这里必须同步加一行**，否则新桶在"改完立刻看见"这条
  //   路径上被静默丢掉：保存到文件里是对的，但编辑时预览不出来，
  //   看起来像"点了没反应"。`wall_source` 和 `cameras.moved` 都在这里栽过。
  const base = { walls: { added: [], removed: [], moved: {} },
                 labels: { added: [], removed: [], edited: {} },
                 cameras: { moved: {}, added: [] },
                 marks: { added: [] } };
  const take = (src) => {
    if (!src) return;
    base.walls.added.push(...(src.walls?.added ?? []));
    base.walls.removed.push(...(src.walls?.removed ?? []));
    Object.assign(base.walls.moved, src.walls?.moved ?? {});
    base.labels.added.push(...(src.labels?.added ?? []));
    base.labels.removed.push(...(src.labels?.removed ?? []));
    Object.assign(base.labels.edited, src.labels?.edited ?? {});
    // 点位校准（2026-09-06）。★ 上面那条规矩在加 moved 时踩过一次：
    //   编辑面板上计数在涨、场景里点位纹丝不动。
    //   往修正结构里加任何新键，这个函数都要跟着加一行。
    Object.assign(base.cameras.moved, src.cameras?.moved ?? {});
    // 人工标记区（2026-09-08）。同一条规矩第三次：加桶必须在这里加一行，
    // 不加的表现是"圈完了、计数涨了、场景里什么都没有"。
    base.marks.added.push(...(src.marks?.added ?? []));
    // 人工新增相机点位（2026-09-15）。第四次。不加这行的表现是
    // "从名录里选了一台、点了楼板、计数涨了，但场景里那台相机不出现"。
    base.cameras.added.push(...(src.cameras?.added ?? []));
    if (src.wall_source === "manual") base.wall_source = "manual";
  };
  // 两个 scope 相同时（绝大多数楼层）是**同一个对象**，套两次会把新增的墙
  // 和房间名各加一遍。只有 8号楼 3F~13F 那 11 层才真的是两份。
  take(pending?.wallEdits);
  if (pending?.labelEdits !== pending?.wallEdits) take(pending?.labelEdits);
  // ★ 再按 id 去一次重。上面那个身份判断**已经栽过一次**：floor-edit 的
  //   applySnapshot 把 edits/wallEdits 拆成了两个内容相同的对象，`!==` 成立，
  //   于是「撤销一步」之后手工墙和房间名当场翻倍（9号楼 2F 21 个牌子变 29 个）。
  //   身份判断那边已经修好，但这层兜底要留着：靠对象身份保证唯一性太脆，
  //   而 id 本来就是唯一的，去重不会误伤任何合法数据。
  dedupeById(base.walls.added);
  dedupeById(base.labels.added);
  dedupeById(base.marks.added);
  dedupeById(base.cameras.added);
  return base;
}

/** 就地按 id 去重，保留第一条。没有 id 的原样留着（不该有，但不能因此丢数据）。 */
function dedupeById(list) {
  if (!Array.isArray(list) || list.length < 2) return list;
  const seen = new Set();
  let write = 0;
  for (const item of list) {
    const id = item?.id;
    if (id != null) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    list[write] = item;
    write += 1;
  }
  list.length = write;
  return list;
}

function hideFloorDetails() {
  setStallLabelContext(null);
  // 先关（会结束正在进行的编辑会话，scope 变了不能续用），再按新语境决定开不开。
  setFloorEditAvailable(false);
  // 地上总览态仍然可编辑 —— 那里能做的只有**室外点位校准**（见 currentTarget）。
  // 地下总览是三层叠着的，没有唯一的落点层，不开。
  if (spaceMode === "surface") setFloorEditAvailable(true, "outdoor");
  // 离开单层态回到主相机组（CAD 俯视那台是另一回事，别让它跟出来）
  if (camera !== perspCamera) useCameraRig(perspCamera, perspControls);
  undergroundFrame = null;
  floorDetailGroups.forEach((group) => {
    group.visible = false;
  });
  floorDetailRoot.visible = false;
  undergroundGroups.forEach((group) => {
    group.visible = true;
  });
  activeFloor = null;
}

function applyViewConfig() {
  // 经 setNavMode 收口：平移模式必须保持 enableRotate=false，不能被这里覆盖回去。
  setNavMode(navMode);
  groundMaterial.opacity = VIEW_CONFIG.groundOpacity;
  surfaceRoot.scale.y = VIEW_CONFIG.buildingScaleY;
  layoutUnderground();
  resize();
}

// 层距：单层跨度 170~230 m，等轴视角下 68 m 的间距刚好能三层全露、又不脱节。
const UNDERGROUND_FLOOR_GAP_M = 68;

/* ============================================================
   车位搜索 → 定位 + 找最近监控
   ------------------------------------------------------------
   用户 2026-09-02：「给地下车库加一个根据搜索的车位自动定位到附近监控的功能」。

   实际场景是：接到的信息只有一个车位号（"F085 那边刮蹭了"），
   要回答的是"该调哪几路监控"。所以搜索结果不是只跳过去，而是**直接把
   最近的几台相机列出来**，点一下就出画面。

   索引从三层的 parking 产物建（stalls[].code + scene，cameras[].gb + scene），
   进地下模式时懒加载一次，之后常驻。B3 一层就有 1173 个车位，
   三层 2168 个 —— 全量放内存没问题，但**不要每次搜索都重新 fetch**。
   ============================================================ */
const STALL_INDEX = { ready: false, loading: null, stalls: [], byFloor: new Map() };
const STALL_SEARCH_LIMIT = 8;
const NEAR_CAMERA_COUNT = 4;
/* 「够得着」的距离。**不是过滤阈值** —— 早先版本按 60 m 硬截断，结果 B2
   445 个车位里 137 个直接返回"没有监控"，等于把人晾在那儿。
   实测三层车位到最近相机的距离：B2 中位 40.4 m、9 成位 80.4 m、最远 95.1 m。
   所以现在永远给最近几台，只是超过这个距离时标出来"可能拍不到"。 */
const CAMERA_USEFUL_M = 35;

async function ensureStallIndex() {
  if (STALL_INDEX.ready) return STALL_INDEX;
  if (STALL_INDEX.loading) return STALL_INDEX.loading;
  STALL_INDEX.loading = (async () => {
    for (const floor of sceneData.underground) {
      // 没权限的层直接跳过，不去 fetch：产物会 403，硬拉只会在控制台刷一堆
      // "场景读取失败"，让排障的人以为数据坏了。搜不到那层的车位是**正确**结果。
      if (floor.availability === "denied") continue;
      try {
        const data = await loadFloorScene(floor);
        const [ox, oz] = floor.scene_center_m;
        const cams = (data.cameras || []).map((c) => ({
          gb: c.gb || "", id: c.id, place: c.place || "", state: c.state,
          type: c.type, rotation_deg: c.rotation_deg,
          x: c.scene[0], z: c.scene[1], raw: c,
        }));
        STALL_INDEX.byFloor.set(floor.id, { floor, cams, ox, oz });
        const seen = new Set();
        for (const st of data.stalls || []) {
          if (!st.code) continue;
          const key = String(st.code).toUpperCase();
          seen.add(key);
          STALL_INDEX.stalls.push({
            code: String(st.code), key,
            floorId: floor.id, floorName: floor.name,
            x: st.scene[0], z: st.scene[1], source: "parking",
          });
        }
        /* ★ 车位编号有**两个来源**，覆盖不一样，必须都收：
             parking 产物（4-esd 停车平面图）  B2 445 / B3 1102 / B4 522
             地坪漆图的 PKNG-SIGN 文字          B2 546 / B3 1421 / B4 528
           交集只有 B3 948、B2 359 —— 也就是说光用 parking 那份，
           用户照着 3D 上看到的号（画的是地坪漆那份）搜，**大半搜不到**。
           实测 "F085" 就是这种：3D 上明明有，parking 里没有。
           parking 那份优先（它连着车位几何），地坪漆只补 parking 没有的。 */
        const f3 = data.__full3d;
        if (f3) {
          const names = f3.layers.map((l) => l.name);
          const CODE = /^[A-Za-z]\d{3}$/;
          for (const t of f3.texts || []) {
            if (names[t.l] !== "PKNG-SIGN") continue;
            const code = String(t.t || "").trim();
            if (!CODE.test(code)) continue;
            const key = code.toUpperCase();
            if (seen.has(key)) continue;
            seen.add(key);
            const q = t.q;
            // 产物 y 是图纸 Y（向上为正），展示坐标 z = -y
            STALL_INDEX.stalls.push({
              code, key, floorId: floor.id, floorName: floor.name,
              x: (q[0] + q[2] + q[4] + q[6]) / 4,
              z: -(q[1] + q[3] + q[5] + q[7]) / 4,
              source: "marking",
            });
          }
        }
      } catch (error) {
        console.error(`${floor.id} 车位索引建立失败`, error);
      }
    }
    STALL_INDEX.ready = true;
    return STALL_INDEX;
  })();
  return STALL_INDEX.loading;
}

/** 离某个车位最近的几台相机（同层）。距离是平面直线距离，不穿墙判断。 */
function nearestCameras(stall) {
  const bucket = STALL_INDEX.byFloor.get(stall.floorId);
  if (!bucket) return [];
  return bucket.cams
    .map((c) => ({ ...c, distM: Math.hypot(c.x - stall.x, c.z - stall.z) }))
    .sort((a, b) => a.distM - b.distM)
    .slice(0, NEAR_CAMERA_COUNT);
}

function searchStalls(q) {
  const key = q.trim().toUpperCase();
  if (!key) return [];
  const exact = [];
  const prefix = [];
  const contains = [];
  for (const st of STALL_INDEX.stalls) {
    if (st.key === key) exact.push(st);
    else if (st.key.startsWith(key)) prefix.push(st);
    else if (st.key.includes(key)) contains.push(st);
    if (exact.length + prefix.length >= STALL_SEARCH_LIMIT * 3) break;
  }
  return [...exact, ...prefix, ...contains].slice(0, STALL_SEARCH_LIMIT);
}

/* 车位高亮：一个会呼吸的青色环，跟着定位一起出现。
   不用 DOM 标签 —— 它要跟着 3D 一起转，而且必须能被墙挡住才看得出深度。 */
let stallMarker = null;

function highlightStall(stall) {
  const bucket = STALL_INDEX.byFloor.get(stall.floorId);
  const group = floorDetailGroups.get(stall.floorId);
  if (!bucket || !group) return null;
  if (stallMarker) {
    disposeObject3D(stallMarker);
    stallMarker.parent?.remove(stallMarker);
    stallMarker = null;
  }
  const g = new THREE.Group();
  g.name = "stall-marker";
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.6, 2.3, 40),
    new THREE.MeshBasicMaterial({
      color: 0x5cff9d, transparent: true, opacity: 0.9,
      side: THREE.DoubleSide, depthWrite: false, depthTest: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 9000;
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.16, 6, 10),
    new THREE.MeshBasicMaterial({
      color: 0x5cff9d, transparent: true, opacity: 0.5,
      depthWrite: false, depthTest: false,
    }),
  );
  beam.position.y = 3;
  beam.renderOrder = 9000;
  g.add(ring, beam);
  g.position.set(stall.x - bucket.ox, 0.5, stall.z - bucket.oz);
  g.traverse((o) => { o.raycast = () => {}; });
  group.add(g);
  stallMarker = g;
  return g;
}

function pulseStallMarker(seconds) {
  if (!stallMarker) return;
  const k = 0.5 + 0.5 * Math.sin(seconds * 3.1);
  stallMarker.scale.setScalar(1 + 0.14 * k);
  stallMarker.children.forEach((c) => {
    if (c.material) c.material.opacity = (c.geometry.type === "RingGeometry" ? 0.55 : 0.3) + 0.4 * k;
  });
}

/** 飞到某个车位：先进它所在的那一层，再把镜头压到车位上方。 */
async function gotoStall(stall) {
  const bucket = STALL_INDEX.byFloor.get(stall.floorId);
  if (!bucket) return;
  if (spaceMode !== "underground") setSpaceMode("underground");
  const already = currentFloorInView()?.id === stall.floorId;
  if (!already) await focusUnderground(bucket.floor);
  // focusUnderground 是异步的，楼层组建好之后才能挂标记
  for (let i = 0; i < 40 && !floorDetailGroups.get(stall.floorId); i += 1) {
    await new Promise((r) => setTimeout(r, 80));
  }
  const group = floorDetailGroups.get(stall.floorId);
  if (!group) return;
  highlightStall(stall);
  group.updateWorldMatrix(true, false);
  const local = new THREE.Vector3(stall.x - bucket.ox, 0, stall.z - bucket.oz);
  const world = local.clone().applyMatrix4(group.matrixWorld);
  setCamera(
    [world.x + 26, world.y + 34, world.z + 30],
    [world.x, world.y, world.z],
    2.6,
  );
}

/* ---------- 车位搜索的 DOM ---------- */
const stallQ = document.querySelector("#stall-q");
const stallHits = document.querySelector("#stall-hits");

function hideStallHits() {
  if (stallHits) { stallHits.hidden = true; stallHits.replaceChildren(); }
}

function renderStallHits(list) {
  if (!stallHits) return;
  stallHits.replaceChildren();
  if (!list.length) {
    const d = document.createElement("div");
    d.className = "empty";
    d.textContent = STALL_INDEX.ready
      // 不写死"三层"：有权限限制的用户可能只看得到其中一层，
      // 说"三层共 632 个"会让他以为系统丢了数据。
      ? `没有匹配的车位号（你可见的 ${STALL_INDEX.byFloor.size} 层里共 `
        + STALL_INDEX.stalls.length + " 个有编号）"
      : "正在建立车位索引…";
    stallHits.appendChild(d);
    stallHits.hidden = false;
    return;
  }
  list.forEach((st) => {
    const cams = nearestCameras(st);
    const row = document.createElement("div");
    row.className = "stall-hit";
    const b = document.createElement("b");
    b.textContent = st.code;
    const fl = document.createElement("span");
    fl.className = "floor";
    fl.textContent = st.floorName;
    const sub = document.createElement("span");
    sub.className = "sub";
    const far = cams.length && cams[0].distM > CAMERA_USEFUL_M;
    sub.textContent = (cams.length
      ? (far
        ? `最近的监控在 ${cams[0].distM.toFixed(0)} m 外，可能拍不到这个车位`
        : `最近 ${cams[0].distM.toFixed(1)} m`)
      : "这一层没有监控点位")
      // 只在地坪漆图上有的号，位置取自图上文字而不是车位几何，误差略大，说清楚
      + (st.source === "marking" ? "　·　位置来自地坪漆图车位号" : "");
    row.append(b, fl, sub);
    if (cams.length) {
      const box = document.createElement("div");
      box.className = "cams";
      cams.forEach((c) => {
        const chip = document.createElement("span");
        // 没有国标码的点位调不出流，颜色上就要分开，别让人点了才发现
        // 灰 = 没有国标码调不出流；淡 = 太远，够不着
        chip.className = "cam" + (c.gb ? "" : " gray")
          + (c.distM > CAMERA_USEFUL_M ? " far" : "");
        chip.textContent = `${c.place || c.id} · ${c.distM.toFixed(0)}m`;
        chip.title = c.gb ? `国标码 ${c.gb}` : "这台没有国标码，调不出画面";
        chip.addEventListener("click", (ev) => {
          ev.stopPropagation();
          gotoStall(st);
          if (c.gb) {
            openSceneCamera(c.raw, { floorId: st.floorId, floorLabel: st.floorName });
          } else {
            showToast(`${c.place || c.id} 没有国标码，调不出画面`);
          }
          hideStallHits();
        });
        box.appendChild(chip);
      });
      row.appendChild(box);
    }
    row.addEventListener("click", () => { gotoStall(st); hideStallHits(); });
    stallHits.appendChild(row);
  });
  stallHits.hidden = false;
}

if (stallQ) {
  let timer = null;
  stallQ.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = stallQ.value;
      if (!q.trim()) { hideStallHits(); return; }
      await ensureStallIndex();
      renderStallHits(searchStalls(q));
    }, 140);
  });
  stallQ.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") { stallQ.value = ""; hideStallHits(); stallQ.blur(); }
    if (ev.key === "Enter") {
      const first = stallHits?.querySelector(".stall-hit");
      if (first) first.click();
    }
  });
  document.addEventListener("pointerdown", (ev) => {
    if (!ev.target.closest("#stall-search")) hideStallHits();
  });
}

function layoutUnderground() {
  // ★ **真正的垂直堆叠**（2026-09-01 改）。
  //
  // 原来是 `position.set(0, -index*58, index*132)` 外加每层转 0.012 rad ——
  // Y 下沉表达层序、Z 后错开表达分层。用户实测：「目前的三层是没有垂直落在
  // 一起的，现在的样子太难看了，三层之间这样子的叠是不合理的」。确实：
  // 地下三层在现实里是**上下重叠**的，横向错开 132 m 再各转一点，
  // 既不真实也读不出"哪块压在哪块上"。
  //
  // 现在只留 Y 向层距。三层能真正对齐的前提是每层的 scene_center_m 已经
  // 折进了柱阵配准出来的层间平移（build_campus_prototype_data.py，
  // B2 匹配 97.7% / B4 100%），否则光把 Z 归零也只是"错开的三块摞起来"。
  sceneData.underground.forEach((floor, index) => {
    const group = undergroundGroups.get(floor.id);
    if (!group) return;
    group.position.set(0, -index * UNDERGROUND_FLOOR_GAP_M, 0);
    group.rotation.y = 0;
  });
}

/** 地下总览按三层堆叠后的真实包围盒取景，避免硬编码 span 在不同层尺寸下失准。 */
function frameUndergroundOverview(immediate = false) {
  undergroundRoot.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(undergroundRoot);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const aspect = Math.max(canvas.clientWidth / Math.max(canvas.clientHeight, 1), 0.2);
  // 等轴测下屏幕占用近似为 (x+z) 的投影，取两者组合作为特征跨度。
  const span = Math.max(size.x, size.z, (size.x + size.z) * 0.62, 40);
  const baseSpan = VIEW_CONFIG.underground.viewSpan;
  // 1.42 留白系数：顶部有信息栏、底部有图例，比纯几何贴边多留一点。
  const zoom = THREE.MathUtils.clamp(
    (baseSpan * Math.min(aspect, 1.9)) / (span * 1.42),
    0.25,
    3.2,
  );
  const config = VIEW_CONFIG.underground;
  const direction = new THREE.Vector3(...config.camera).normalize().multiplyScalar(520);
  setCamera(
    [center.x + direction.x, center.y + direction.y, center.z + direction.z],
    [center.x, center.y, center.z],
    zoom,
    immediate,
  );
}

function setSpaceMode(nextMode, immediate = false) {
  if (!['surface', 'underground'].includes(nextMode)) return;
  // 回总览同样是"离开这一层"，未保存的标注改动要先问一句。
  if (!confirmLeaveFloorEdit()) return;
  spaceMode = nextMode;
  app.dataset.space = spaceMode;
  spaceModeButtons.forEach((button) => {
    const active = button.dataset.spaceMode === spaceMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  clearHoverState();
  setViewMode("campus");
  focusedId = null;
  hideFloorDetails();
  collapseAllFloors();
  surfaceRoot.visible = spaceMode === "surface";
  undergroundRoot.visible = spaceMode === "underground";
  environmentRoot.visible = true;
  // 地下不画地面网格：三层板各在不同高度，网格穿过板面只会搅乱层次
  setGridVisible(spaceMode === "surface");
  // 车位搜索只在地下有意义
  const stallBox = document.querySelector("#stall-search");
  if (stallBox) {
    stallBox.hidden = spaceMode !== "underground";
    if (spaceMode === "underground") ensureStallIndex();
    else hideStallHits();
  }
  if (spaceMode === "surface") {
    sceneSummary.textContent =
      // 楼栋数从数据来，别写死：2026-08-24 落位修正后多了 3号楼（K-T2），
      // 写死的"5 栋"当场就成了错的。
      `${sceneData.buildings.length} 栋 · ${sceneData.outdoor_cameras.positioned_official}/${sceneData.outdoor_cameras.official_total} 室外点位`;
  } else {
    const stalls = sceneData.underground.reduce((sum, item) => sum + item.stall_count, 0);
    const cameras = sceneData.underground.reduce((sum, item) => sum + item.camera_count, 0);
    sceneSummary.textContent = `3 层 · ${stalls} 车位 · ${cameras} 点位`;
  }
  updateOpacity();
  showCampusDetails();
  const config = VIEW_CONFIG[spaceMode];
  setCamera(config.camera, config.target, 1, immediate);
  resize();

  if (spaceMode === "underground") {
    // 车库要素按需加载：三层各上千构件，首屏不建，进入地下模式时补齐，
    // 加载完再按真实包围盒取景。
    //
    // ★ 这一步会卡（用户 2026-09-15："每次切换到这里的时候会卡一下"）。
    //   实测耗时**全在几何构建**，不在 fetch（见 规则-前端与3D §5.6：
    //   进地下 B3 的 4.8 秒里 fetch+parse 只占 173ms）。总时长消不掉，
    //   所以这里做两件事：① 先把浮层画出来再开工，人知道在忙什么；
    //   ② 浮层**拦住交互**，别让人在掉帧的几秒里拖拽或误点。
    //   `showBusy` 内部有 `await nextPaint()`，保证浮层真的先画出来了。
    const token = ++_ugBuildToken;
    const total = sceneData.underground.length;
    let done = 0;
    showBusy("正在加载地下车库").then(() => {
      setBusyDetail(`0/${total} 层`);
      return Promise.all(sceneData.underground.map((f) =>
        ensureUndergroundPreview(f).then((r) => {
          done += 1;
          // 进度要写出来：这一步动辄几秒，只转个圈人会以为卡死了
          if (token === _ugBuildToken) setBusyDetail(`${done}/${total} 层`);
          return r;
        })));
    }).then(() => {
      // 中途又切回地上、或者又点了一次：这一轮的结果作废，别抢后一轮的浮层
      if (token !== _ugBuildToken) return;
      if (spaceMode === "underground" && viewMode === "campus") {
        frameUndergroundOverview(immediate);
      }
    }).finally(() => {
      if (token === _ugBuildToken) hideBusy();
    });
  } else {
    // 切回地上时把可能还挂着的地下浮层收掉
    _ugBuildToken += 1;
    hideBusy();
  }
}

/** 地下预览构建的轮次号。用来作废"切走之后才回来的"那一轮。 */
let _ugBuildToken = 0;

/**
 * 取景。`zoom` 沿用各取景函数算了很久的那套倍率语义，这里折算成**距离**。
 *
 * 正交时代 zoom 的含义是"可见世界跨度 = `viewSpan / zoom`"。全站换透视之后
 * 那批倍率仍然是有效的取景判断（哪栋楼该占多大画面、地下总览该退多远），
 * 只是要换成透视的表达：可见高度 = 2·D·tan(fov/2)，于是
 *
 *     D = (viewSpan / zoom) / (2·tan(fov/2))
 *
 * 这样调用方一行不用改，取到的景也和调了很久的那一版基本一致
 * （实测 surface 总览 504 m vs 原来位置向量长 514 m）。
 *
 * `position` 只用来取**方向**：它原来那个长度是正交下随便给的，
 * 正交相机离多远不影响成像，透视相机差一米都不一样。
 */
function setCamera(position, target, zoom = 1, immediate = false) {
  desiredTarget.set(...target);
  const dir = new THREE.Vector3(...position).sub(desiredTarget);
  if (dir.lengthSq() < 1e-6) dir.set(0.55, 0.62, 0.6);
  dir.normalize();
  const span = (VIEW_CONFIG[spaceMode].viewSpan) / Math.max(zoom, 0.01);
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov ?? 50) / 2);
  const dist = THREE.MathUtils.clamp(
    span / (2 * tanV), controls.minDistance ?? 6, controls.maxDistance ?? 4000);
  desiredCameraPosition.copy(desiredTarget).addScaledVector(dir, dist);
  if (immediate) {
    camera.position.copy(desiredCameraPosition);
    controls.target.copy(desiredTarget);
    controls.update();
    cameraMotionActive = false;
    return;
  }
  cameraMotionActive = true;
  cameraMotionElapsed = 0;
}

/**
 * 按楼层真实包围盒取景。避免用 1 号楼参数套到尺寸差异很大的其他楼栋。
 *
 * ★ 2026-09-13 改成**透视**。用户看 5号楼 2F：「这根本不是正常的 3D 透视关系」。
 *
 * 当时整站挂在一台正交相机上，而**正交投影没有灭点**：平行线永远平行，
 * 楼板的远边和近边一样长、远处的墙和近处的墙一样高。于是整层读成一张等轴测
 * 工程图，而不是"站在楼里看"的 3D —— 这跟外壳画得清不清楚是两件事，
 * 外壳只是让轮廓有边，投影方式决定了它有没有纵深。现在主相机是透视的
 * （见文件上方"相机组"），这里只负责**退到多远**。
 *
 * 和 `setCamera` 的区别：那边按 `viewSpan / zoom` 折算，适合总览这种
 * "大概占多大画面"的场合；楼层要的是**一个都不许出框**，所以按包围盒八个角反算。
 */
function frameFloorDetail(detailGroup) {
  const box = new THREE.Box3().setFromObject(detailGroup);
  const size = box.getSize(new THREE.Vector3());
  // ★ 这一组进层瞬间**还在动**：scale 0.78→1、position.y 从堆叠高度落到 0.22。
  //   按当前状态取景 = 瞄着它将要离开的地方（地下那条路踩过同一个坑）。
  const scaleNow = detailGroup.scale.x || 1;
  const k = (detailGroup.userData.targetScale ?? scaleNow) / scaleNow;
  const restY = Number.isFinite(detailGroup.userData?.targetY)
    ? detailGroup.userData.targetY : detailGroup.position.y;
  // 落定后的坐标：组**绕自己的 position 缩放**，且 y 还要落到 restY，
  // 所以 settled = (P.x, restY, P.z) + k·(now − P)。
  const p = detailGroup.position;
  const settled = (x, y, z) => new THREE.Vector3(
    p.x + (x - p.x) * k, restY + (y - p.y) * k, p.z + (z - p.z) * k);
  const lo = settled(box.min.x, box.min.y, box.min.z);
  const hi = settled(box.max.x, box.max.y, box.max.z);
  // ★ 瞄**几何包围盒中心**，不瞄楼栋轮廓质心：楼层图幅和总图轮廓不是同一个东西，
  //   两者能差十几米，瞄错的表现是"楼板压在画面一角、另一半出框"。
  const cx = (lo.x + hi.x) / 2;
  const cz = (lo.z + hi.z) / 2;
  const focusY = lo.y + Math.min((hi.y - lo.y) * 0.35, 3.2);
  useCameraRig(perspCamera, perspControls);

  // 取景距离**反算**，不用"span 乘个系数"：5号楼 83×118 m 和 8号楼 71×24 m
  // 差太远，一个系数套不住，表现是一边出框、另一边空半屏。
  // 相机在 target + dir·D 处看 −dir；把 8 个角换到相机基下得 (a,b,c)，
  // 要全部落进视锥就得 |a| ≤ tanH·(D−c) 且 |b| ≤ tanV·(D−c)，
  // 于是 D ≥ max(|a|/tanH + c, |b|/tanV + c)。取所有角的最大值即可。
  const aspect = Math.max(canvas.clientWidth / Math.max(canvas.clientHeight, 1), 0.2);
  const tanV = Math.tan(THREE.MathUtils.degToRad(perspCamera.fov) / 2);
  const tanH = tanV * aspect;
  const zA = new THREE.Vector3(0.55, 0.62, 0.6).normalize();
  const xA = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), zA).normalize();
  const yA = new THREE.Vector3().crossVectors(zA, xA).normalize();
  const target = new THREE.Vector3(cx, focusY, cz);
  const v = new THREE.Vector3();
  let need = 0;
  for (const x of [lo.x, hi.x]) {
    for (const y of [lo.y, hi.y]) {
      for (const z of [lo.z, hi.z]) {
        v.set(x, y, z).sub(target);
        const c = v.dot(zA);
        need = Math.max(need, Math.abs(v.dot(xA)) / tanH + c, Math.abs(v.dot(yA)) / tanV + c);
      }
    }
  }
  const dist = Math.max(need * 1.06, 20);      // 1.06 = 一圈呼吸余量
  perspCamera.position.copy(target).addScaledVector(zA, dist);
  perspCamera.up.set(0, 1, 0);
  perspControls.target.copy(target);
  perspControls.update();
  cameraMotionActive = false;           // 正交那套取景动画不认这台相机
}

/** 悬停高亮：只改 emissive，不动几何和坐标。 */
function setHoverHighlight(mesh, active) {
  if (!mesh?.material) return;
  // 车位是一整个 InstancedMesh 共用一份材质：改 emissive 会让**整层上千个车位**
  // 一起发光，看起来像整层被选中了。悬停反馈交给 hoverCard 上的编号文字。
  if (mesh.userData?.kind === "parking-stall") return;
  // 点位图标是 Sprite，SpriteMaterial 没有 emissive，走"放大一档"这条反馈路径
  // （尺寸由 updateCameraSprites() 每帧按这个标志重算）。
  if (mesh.userData?.isCameraSprite) {
    mesh.userData.hovered = active;
    return;
  }
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  materials.forEach((material) => {
    if (!("emissive" in material)) return;
    if (material.userData.baseEmissive === undefined) {
      material.userData.baseEmissive = material.emissiveIntensity ?? 0;
      material.userData.baseEmissiveHex = material.emissive.getHex();
    }
    material.emissiveIntensity = active ? 0.42 : material.userData.baseEmissive;
    material.emissive.setHex(active ? 0xffffff : material.userData.baseEmissiveHex);
    material.needsUpdate = true;
  });
}

/** 点击涟漪：在命中点生成一圈短命扩散环，给出"点到了"的即时反馈。 */
const clickRipples = [];
function spawnClickRipple(point) {
  const geometry = new THREE.RingGeometry(0.6, 1.15, 40);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color: 0x8fe9ff,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(geometry, material);
  ring.position.copy(point).add(new THREE.Vector3(0, 0.35, 0));
  ring.userData.age = 0;
  scene.add(ring);
  clickRipples.push(ring);
}

function updateClickRipples() {
  for (let index = clickRipples.length - 1; index >= 0; index -= 1) {
    const ring = clickRipples[index];
    ring.userData.age += 1;
    const progress = ring.userData.age / 26;
    const scale = 1 + progress * 5.5;
    ring.scale.setScalar(scale);
    ring.material.opacity = Math.max(0, 0.85 * (1 - progress));
    if (progress >= 1) {
      scene.remove(ring);
      ring.geometry.dispose();
      ring.material.dispose();
      clickRipples.splice(index, 1);
    }
  }
}

function clearHoverState() {
  hoveredObject = null;
  floorHoverBuildingId = null;
  hoverCard.hidden = true;
  canvas.style.cursor = "grab";
}

function focusBuilding(building) {
  // 退出楼层态也是"离开这一层"，未保存的标注改动要先问一句。
  if (!confirmLeaveFloorEdit()) return;
  clearHoverState();
  setViewMode("building");
  focusedId = building.id;
  hideFloorDetails();
  environmentRoot.visible = true;
  surfaceRoot.visible = true;
  undergroundRoot.visible = false;
  buildingGroups.forEach((group) => {
    group.visible = true;
  });
  const center = centroid(building.scene_polygon_m);
  const config = VIEW_CONFIG.surface;
  const viewDirection = new THREE.Vector3(...config.camera)
    .sub(new THREE.Vector3(...config.target))
    .normalize();
  const hasFloors = floorMeshesByBuilding.has(building.id);

  // 取景按“楼栋占地 + 炸开后总高”计算，避免 8 号楼 15 层炸开后冲出画面。
  const points = building.scene_polygon_m;
  const xs = points.map((point) => point[0]);
  const zs = points.map((point) => point[1]);
  const footprintSpan = Math.max(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...zs) - Math.min(...zs),
    20,
  );
  const meshes = floorMeshesByBuilding.get(building.id);
  const gap = meshes ? explodeGap(meshes) : 0;
  const levels = meshes
    ? (new Set(meshes.map((m) => m.userData.floorIndex)).size || meshes.length)
    : 0;
  const explodedHeight = hasFloors
    ? building.height_m + Math.max(0, levels - 1) * gap
    : building.height_m;
  const span = Math.max(footprintSpan, explodedHeight * 1.25);
  const zoom = THREE.MathUtils.clamp((config.viewSpan * 0.62) / span, 1.15, 4.2);

  collapseAllFloors();
  setFloorExploded(building.id, hasFloors);
  setCamera(
    [
      center.x + viewDirection.x * span * 1.6,
      viewDirection.y * span * 1.6 + explodedHeight * 0.45,
      center.z + viewDirection.z * span * 1.6,
    ],
    [center.x, explodedHeight * 0.42, center.z],
    zoom,
  );
  updateOpacity();
  showBuildingDetails(building);
}

async function focusUnderground(floor) {
  // 没权限的地下层：点了只提示，不进场景（服务端也会 403，这里是把话说清楚）。
  if (floor.availability === "denied") {
    showToast(`没有地下 ${floor.id} 的查看权限，找管理员分配`);
    return;
  }
  // 换层前先把标注编辑收干净，有未保存的改动要先问一句（见 confirmLeaveFloorEdit）。
  if (!confirmLeaveFloorEdit(floor.id)) return;
  clearHoverState();
  await showBusy(`正在加载 ${floor.name ?? floor.id}`);
  setViewMode("underground");
  focusedId = floor.id;
  hideFloorDetails();
  environmentRoot.visible = true;
  surfaceRoot.visible = false;
  undergroundRoot.visible = true;
  buildingGroups.forEach((group) => {
    group.visible = true;
  });
  const group = undergroundGroups.get(floor.id);
  const center = centroid(floor.scene_polygon_m);
  const worldCenter = new THREE.Vector3(center.x, 0, center.z).add(group.position);
  const config = VIEW_CONFIG.underground;
  const offset = new THREE.Vector3(...config.camera)
    .sub(new THREE.Vector3(...config.target))
    .normalize()
    .multiplyScalar(280);
  setCamera(
    [worldCenter.x + offset.x, worldCenter.y + 190, worldCenter.z + offset.z],
    [worldCenter.x, worldCenter.y, worldCenter.z],
    1.55,
  );
  collapseAllFloors();
  updateOpacity();
  showUndergroundDetails(floor);

  if (floor.availability !== "ready") return;
  try {
    const data = await loadFloorScene(floor);
    // 权威墙体+房间名是脱敏副本，取不到不阻断（只画车位语义）
    const detail = await loadUndergroundDetail(floor).catch(() => null);
    if (!detail) {
      data.__labels_when_no_detail =
        undergroundFallbackLabels(data, floorEditsCache.get(floor.id));
    }
    let detailGroup = floorDetailGroups.get(floor.id);
    if (!detailGroup) detailGroup = await ensureUndergroundDetailGroup(floor, data, detail);
    floorDetailRoot.visible = true;
    floorDetailGroups.forEach((detail, id) => {
      detail.visible = id === floor.id;
    });
    // 车位编号标签跟着当前这一层走（LOD 逻辑见 updateStallLabels）
    setStallLabelContext(detailGroup.userData.stallContext || null);
    detailGroup.position.set(group.position.x, group.position.y + 0.05, group.position.z);
    group.visible = false;
    // 地下单层态：换成透视相机组，取景与独立核查页的"等轴 3D"完全一致。
    detailGroup.updateWorldMatrix(true, true);
    frameUndergroundFloorPersp(detailGroup);
    setFloorEditAvailable(true);
  } catch (error) {
    console.error(error);
    showToast(`${floor.name} 车库加载失败：${error.message}`);
  } finally {
    // 成功失败都要收：卡在遮罩上比慢更糟。
    hideBusy();
  }
}

function clearFocus() {
  buildingGroups.forEach((group) => {
    group.visible = true;
  });
  setSpaceMode(spaceMode);
}

/** 炸开间距按**楼层数**算，不按块数。5号楼一层有 A/B 两块，
 *  用块数算会把 5 层当成 8 层，层距被无谓地压窄。 */
function explodeGap(meshes) {
  const levels = new Set(meshes.map((m) => m.userData.floorIndex)).size || meshes.length;
  return levels > 10 ? 2.6 : levels > 6 ? 3.6 : 7.2;
}

function setFloorExploded(buildingId, exploded) {
  if (viewMode === "floor" || !buildingId) return;
  const meshes = floorMeshesByBuilding.get(buildingId);
  if (!meshes) return;
  // 层数多时收窄层距，保证 15 层的 8 号楼炸开后仍在视野内。
  const gap = explodeGap(meshes);
  meshes.forEach((mesh) => {
    mesh.userData.targetY =
      mesh.userData.baseY + (exploded ? mesh.userData.floorIndex * gap : 0);
  });
  const group = buildingGroups.get(buildingId);
  if (group?.userData.label) {
    group.userData.label.visible = !exploded;
  }
}

function collapseAllFloors() {
  floorMeshesByBuilding.forEach((meshes, buildingId) => {
    setFloorExploded(buildingId, false);
  });
}

function updateOpacity() {
  buildingGroups.forEach((group, id) => {
    const dimmed = viewMode === "floor" || (focusedId && focusedId !== id);
    setGroupOpacity(group, dimmed ? (viewMode === "floor" ? 0.025 : 0.09) : 1);
  });
  undergroundGroups.forEach((group, id) => {
    const dimmed = viewMode === "floor" || (focusedId && focusedId !== id);
    setGroupOpacity(group, dimmed ? (viewMode === "floor" ? 0.015 : 0.045) : 1);
  });
  updateSiteDetailLod();
}

function setGroupOpacity(group, multiplier) {
  group.traverse((object) => {
    if (!object.material) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => {
      if (!material.transparent && multiplier < 1) material.transparent = true;
      const base = material.userData.baseOpacity ?? 1;
      material.opacity = base * multiplier;
      material.needsUpdate = true;
    });
  });
}

function showCampusDetails() {
  if (spaceMode === "surface") {
    pageHeading.textContent = "金山园区 · 地上园区";
    detailTitle.textContent = "地上园区";
    detailDescription.textContent =
      // 楼栋清单和点位数都从数据算，不写死 —— 上一版写死"1、2、5、8、9号楼"，
      // 落位修正后多了 3号楼，文案当场就成了错的。
      `显示${sceneData.buildings.map((b) => b.name.replace("号楼", "")).join("、")}号楼` +
      `与${sceneData.outdoor_cameras.positioned_official}个已核室外点位。` +
      "楼栋位置、道路、停车、绿地、铺装和通行边界来自6-esd；摄像机坐标与方向来自室外安防CAD。";
  } else {
    pageHeading.textContent = "金山园区 · 地下车库";
    detailTitle.textContent = "地下车库";
    detailDescription.textContent =
      "B2、B3、B4在独立地下场景中查看，不再表达与地表楼栋的上下对应关系。";
  }
  floorActions.hidden = true;
  floorActions.replaceChildren();
  clearFocusButton.hidden = true;
}

function renderFloorActions(building, selectedFloor = null) {
  floorActions.hidden = false;
  floorActions.replaceChildren();
  buildingFloors(building).forEach((floor) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = floor.label;
    // 服务端已经把无权的层标成 availability:"denied"（见 auth.filter_campus_scene）。
    // ★ 这里只是**说清楚**，不是权限本身 —— 真闸门在服务端，改这行 JS 绕不过去。
    const denied = floor.availability === "denied";
    button.dataset.state =
      selectedFloor?.id === floor.id ? "active" : floor.draft ? "draft" : floor.availability;
    if (denied) button.textContent = `🔒 ${floor.label}`;
    button.title = denied
      ? `没有 ${floor.label} 的查看权限，找管理员分配`
      : floor.draft
        ? `${floor.label} 安防图草模：待建筑CAD复核`
        : floor.availability === "ready"
          ? `在当前场景聚焦 ${floor.label}`
          : "资料接入中 · 敬请期待";
    button.addEventListener("click", () => focusFloorInScene(building, floor));
    floorActions.append(button);
  });
}

function showBuildingDetails(building) {
  pageHeading.textContent = `${building.name} · 楼层总览`;
  detailTitle.textContent = building.name;
  const floors = buildingFloors(building);
  detailDescription.textContent = floors.length
    ? `已在当前场景炸开${floors.length}层；点击可用楼层会继续聚焦，不会离开本页面。${building.draft ? "（部分楼层为安防图草模，待建筑CAD复核）" : ""}`
    : "楼栋已聚焦；该楼栋的逐层数据尚未接入。";
  clearFocusButton.hidden = false;
  clearFocusButton.textContent = "返回园区";
  if (floors.length) {
    renderFloorActions(building);
  } else {
    floorActions.hidden = true;
    floorActions.replaceChildren();
  }
}

function showUndergroundDetails(floor) {
  pageHeading.textContent = `地下 ${floor.id} · 分层查看`;
  detailTitle.textContent = `地下 ${floor.id}`;
  detailDescription.textContent =
    floor.availability === "ready"
      ? "完整单轴墙、CAD房间名和摄像机点位已在当前场景显示。该层位于独立地下车库场景，不用于判断与地表楼栋的上下对应关系。"
      : "该层位于独立地下车库场景，不用于判断与地表楼栋的上下对应关系。";
  // 2026-09-07 用户要求去掉「CAD 俯视 / 等轴 3D / 人视角」三个按钮。
  // 取景函数本身保留（debug API 的 ugView 还在用，进层时仍按等轴取景），
  // 只是界面上不再摆按钮 —— 地下单层态默认就是等轴 3D，鼠标可以自己转。
  floorActions.replaceChildren();
  floorActions.hidden = true;
  clearFocusButton.hidden = false;
  clearFocusButton.textContent = "返回园区";
}

function showFloorDetails(building, floor) {
  const full = floor.detail_level === "full_elements";
  pageHeading.textContent = `${building.name} · ${floor.label} ${full ? "完整3D" : "墙线3D"}`;
  detailTitle.textContent = `${building.name} · ${floor.label}`;
  // 三代数据混排，必须让人一眼看出这层是哪一代，不能让低一级的冒充高一级的。
  // 注意 draft + full 这一档是真实存在的：9号楼零建筑图，四层全要素产物是从
  // **安防图里 xref 的建筑底图**导出的，要素齐全但只是参照级。
  // 原来这里 draft 分支写死成"墙线为渲染候选轴线"——那是描述旧像素扫描产物的说法，
  // 套到新产物上就是错的。
  detailDescription.textContent = floor.draft
    ? full
      ? "安防图导出（参照级）：实体墙、门、楼梯、家具、房间名和点位都在，但墙线来自安防平面图里 xref 的建筑底图，**不是**建筑专业权威图，缺墙不会有报错征兆。等建筑图到位后需重做。"
      : "安防图草模：墙线为渲染候选轴线，尚无独立建筑CAD复核；房间名和相机坐标已在当前场景显示。"
    : full
      // 门已按用户 2026-08-24 要求在园区总览里不渲染，所以这句不再提门（提了就是假的）。
      ? "平面布置图全要素：实体墙、幕墙、玻璃隔断、楼梯电梯、家具、CAD房间名和摄像机点位都在当前场景里。"
      : "墙线版：本层尚无平面布置图全要素产物，显示的是建筑权威图的墙线、房间名和摄像机点位。";
  renderFloorActions(building, floor);
  clearFocusButton.hidden = false;
  clearFocusButton.textContent = `返回${building.name}楼层总览`;
}

async function focusFloorInScene(building, floor) {
  if (floor.availability === "denied") {
    showToast(`没有 ${building.name} ${floor.label} 的查看权限，找管理员分配`);
    return;
  }
  if (floor.availability !== "ready") {
    showToast(`${floor.label} 资料接入中 · 敬请期待`);
    return;
  }
  // ★ 楼层之间直接换是**唯一一条不经过 hideFloorDetails() 的换层路径**，
  //   所以编辑会话不会自己结束。不收这一刀，编辑器就会挂在上一层上：
  //   在新层加的房间名落进**上一层**的 _edits 文件，点「撤销全部」把上一层
  //   退回你打开编辑器那一刻 —— 用户看到的"莫名其妙回退到很老的版本"。
  if (!confirmLeaveFloorEdit(floor.id)) return;
  showToast(`正在当前场景加载 ${building.name} ${floor.label}…`);
  try {
    clearHoverState();
    const data = await loadFloorScene(floor);
    let detailGroup = floorDetailGroups.get(floor.id);
    if (!detailGroup) detailGroup = buildFloorDetail(building.id, floor, data);
    // 记一笔最近使用，并把逛得太久远的楼层整组还给 GPU
    touchFloorDetail(floor.id);
    evictFloorDetails(floor.id);

    setViewMode("floor");
    focusedId = building.id;
    activeFloor = floor;
    activeBuildingId = building.id;
    setStallLabelContext(null);       // 地上楼层没有车位
    floorDetailRoot.visible = true;
    floorDetailGroups.forEach((group) => {
      group.visible = group === detailGroup;
    });
    const buildingMeshes = floorMeshesByBuilding.get(building.id) ?? [];
    const selectedMesh = buildingMeshes.find((mesh) => mesh.userData.floorId === floor.id);
    detailGroup.position.y = selectedMesh?.position.y ?? 0.22;
    detailGroup.userData.targetY = 0.22;
    detailGroup.scale.setScalar(0.78);
    detailGroup.userData.targetScale = 1;

    buildingGroups.get(building.id).visible = false;
    setFloorExploded(building.id, false);
    updateOpacity();
    // 按该层实际包围盒取景：5号楼 111×130m 与 8号楼 71×24m 不能共用一套相机参数。
    detailGroup.visible = true;
    detailGroup.updateWorldMatrix(true, true);
    frameFloorDetail(detailGroup);
    showFloorDetails(building, floor);
    setFloorEditAvailable(true);
    showToast(`${building.name} ${floor.label} 已在当前场景展开`);
  } catch (error) {
    console.error(error);
    showToast(`${floor.label} 加载失败：${error.message}`);
  }
}

function returnToBuilding() {
  if (!confirmLeaveFloorEdit()) return;
  const buildingId = activeBuildingId ?? "B1";
  const building = sceneData.buildings.find((item) => item.id === buildingId);
  hideFloorDetails();
  buildingGroups.get(buildingId).visible = true;
  activeBuildingId = null;
  focusBuilding(building);
}

function navigateBack() {
  if (viewMode === "floor") {
    returnToBuilding();
    return;
  }
  clearFocus();
}

/* ── 加载浮层（2026-09-07）────────────────────────────────────────
   用户："地下点位打开的时候会很卡顿，不平滑，我要过度动态效果"。

   进地下一层要建几万个对象（B3 的 full3d 是 18.4MB / 52 图层），实测 4.8 秒。
   这个时间**消不掉**（活就是那么多），能改的是两件事：
     ① 让它**说话** —— 分帧之后主线程有空隙，提示画得出来、转圈能转；
     ② 让它**平滑落地** —— 建完不是"啪"地出现，而是遮罩淡出、场景淡入。

   ★ 必须在开始构建**之前**把提示画出来（showBusy 后让两帧），
     否则提示和构建挤在同一帧里，等构建完了提示才刚要画，等于没有。 */
const busyVeil = document.querySelector("#busy");
const busyText = document.querySelector("#busy-text");
const busyDetail = document.querySelector("#busy-detail");

function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

async function showBusy(text) {
  if (!busyVeil) return;
  if (busyText) busyText.textContent = text;
  if (busyDetail) busyDetail.textContent = "";
  busyVeil.hidden = false;
  busyVeil.dataset.state = "in";
  await nextPaint();          // 关键：先让浏览器真的把它画出来，再去干重活
}

function setBusyDetail(text) {
  if (busyDetail) busyDetail.textContent = text || "";
}

function hideBusy() {
  if (!busyVeil || busyVeil.hidden) return;
  busyVeil.dataset.state = "out";        // CSS 负责淡出，视觉上就是场景淡入
  setTimeout(() => {
    if (busyVeil.dataset.state === "out") busyVeil.hidden = true;
  }, 380);
}

/**
 * 屏幕左侧的状态信息条，停 5 秒（2026-09-20）。
 *
 * 用户：「每次保存修正的时候等有状态信息的时候给屏幕左侧要有 5s 的状态信息更新显示」。
 * 原来是底部居中、2.4 秒 —— 人在左侧面板点完「保存修正」，眼睛在左边，
 * 提示闪在屏幕下方正中，很容易整条错过，于是不确定到底存没存上。
 * 位置由 CSS 贴到侧栏右缘（跟 --rail-w 联动），这里只管内容和时长。
 */
const TOAST_MS = 5000;
function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), TOAST_MS);
}

const CAMERA_PICK_KINDS = new Set(["parking-camera", "floor-camera", "outdoor-camera"]);

/* ── 电梯轿厢相机（2026-09-13）──────────────────────────────────────────
   `data/elevator_cameras.json`：
     `by_draw_code`  图纸电梯编号 → {gb, name}
     `by_floor`      逐层落位（build_elevator_cameras.py 算好的场景坐标）

   ★ 落位为什么要在构建期算、不在浏览器里算：
     图上没印电梯编号的层要靠推断（配本层电梯井 / 柱网配准），那是带闸门的几何
     计算，结果必须可复现、可审计、能在产物里看到是怎么来的（每层都记了
     `source` / `from_floor` / `residual_m`）。前端只负责把算好的点摆出来。 */
let elevatorCameraMap = {};
let elevatorPlacements = {};
const ELEVATOR_CODE_RE = /^(K1D|K6D|K3D|T4D|T2D|P1AD|P1BD)-?\d+$/i;

function liftMarker(key, scene, from) {
  const hit = elevatorCameraMap[key];
  if (!hit) return null;
  return {
    id: `lift-${key}`,
    label: key,
    gb: hit.gb,
    state: "online",
    place: hit.name,
    cam_type: "elevator_car",
    draft: false,
    scene,
    rotation_deg: 0,
    identity_source: `图纸电梯编号 → data/elevator_cameras.json → 平台国标码（${from}）`,
  };
}

/**
 * 本层的电梯轿厢相机点位（形状与产物 cameras[] 一致）。
 *
 * 先查构建期算好的 `by_floor[floorId]`（覆盖"图上印了编号"和"推断出来"两种）；
 * 查不到再退回扫本层产物的 `code_labels` —— 那条路只认本层自己印的编号，
 * **绝不跨层搬坐标**：各层图纸原点不同，5号楼裙房与塔楼实测差 43.7 m。
 */
function elevatorCamerasFor(data, floorId) {
  if (!Object.keys(elevatorCameraMap).length) return [];
  const placed = floorId && elevatorPlacements[floorId];
  if (placed && placed.codes) {
    const from = placed.inferred ? placed.source : "图纸编号";
    return Object.entries(placed.codes)
      .map(([key, v]) => liftMarker(key, v.scene, from))
      .filter(Boolean);
  }
  const codes = data?.code_labels;
  if (!Array.isArray(codes)) return [];
  const center = (data.coordinate_system || {}).center_mm;
  if (!Array.isArray(center)) return [];
  const seen = new Set();
  const out = [];
  for (const c of codes) {
    const raw = String(c?.text ?? "").trim();
    if (!ELEVATOR_CODE_RE.test(raw)) continue;
    // 图上写法有 `K1D-01` 也有 `K3D01`，统一成带横杠两位数再查表
    const m = raw.match(/^([A-Za-z0-9]+?)-?(\d+)$/);
    const key = `${m[1].toUpperCase()}-${String(Number(m[2])).padStart(2, "0")}`;
    if (seen.has(key)) continue;              // 一层里同一部电梯可能印两次
    // 产物是 (x_mm, y_mm)，场景里 x=(x−cx)/1000、z=−(y−cy)/1000（与 build.py 同口径）
    const mk = liftMarker(key, [(c.x_mm - center[0]) / 1000,
                                -(c.y_mm - center[1]) / 1000], "图纸编号");
    if (!mk) continue;
    seen.add(key);
    out.push(mk);
  }
  return out;
}
// 单层态里除了相机，还允许拾取车位（只为了 hover 出编号，点了不做任何跳转）。
// 车位面贴在 y≈0.15、相机图标悬在半空，射线先打到相机，所以不会抢点位的点击。
const FLOOR_EXTRA_PICK_KINDS = new Set(["parking-stall"]);

/**
 * 拾取范围随视图态切换：
 * - 楼层/单层车库态（floor / underground+已进入某层）：只拾取相机点位，
 *   楼板和构件不参与，避免误点；旋转平移缩放仍然可用。
 * - 总览态：拾取楼栋/楼层体块/地下层板，按 spaceMode 分流。
 *
 * 之前这里在 viewMode==="floor" 时直接返回 null，导致进入楼层后相机点位
 * 完全点不开，这是本轮要修的核心问题。
 */
/** 视点处 1 屏幕像素等于多少世界米。透视下随距离变，所以按到 target 的距离算。 */
function worldPerPixelAtTarget() {
  const d = Math.max(camera.position.distanceTo(controls.target), 0.5);
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov ?? 50) / 2);
  return (2 * d * tanV) / (canvas.clientHeight || 1);
}

function hitTestDetailed(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  // 选墙用的是一条 LineSegments 代理，射线对线的容差默认是 1 个世界单位（1 m）。
  // 楼层缩得远时 1 m 还不到 2 个像素，等于点不中；这里换算成"屏幕 7 px"，
  // 缩放到哪一档都一样好点。非编辑态恢复默认，免得影响别的拾取。
  raycaster.params.Line.threshold = isFloorEditing()
    ? Math.max(0.05, 7 * worldPerPixelAtTarget())
    : 1;

  const insideFloorDetail =
    viewMode === "floor" || (viewMode === "underground" && floorDetailRoot.visible);
  const activePickables = pickables.filter((object) => {
    const kind = object.userData.kind;
    if (insideFloorDetail) {
      // 标注编辑模式下还要能打到"墙拾取代理"和楼板本身（点空白加房间名）
      if (isFloorEditing() && (kind === "edit-wall-proxy" || kind === "underground")) return true;
      // 标记区体块是半透明的大盒子，平时可拾取会把里面的相机点位整片挡住 ——
      // 只在"圈标记区"开着的时候才让它进拾取表。
      if (kind === "edit-mark") return app.dataset.markDraw === "on";
      if (!CAMERA_PICK_KINDS.has(kind) && !FLOOR_EXTRA_PICK_KINDS.has(kind)) return false;
      // 只认当前可见详情组内的相机，别的层的相机不能被穿透点到。
      let node = object;
      while (node) {
        if (node === floorDetailRoot) return true;
        if (floorDetailGroups.has(node.userData?.floor?.id) && !node.visible) return false;
        node = node.parent;
      }
      return false;
    }
    // 楼层外（园区总览 / 地下三层总览）：标记区一律不可拾取。
    // three 的射线**不看 visible**（本函数上面那段可见性回溯就是为此而写），
    // 不挡掉的话，藏起来的楼层组里那些大盒子会在总览态吃掉点楼栋的点击。
    if (kind === "edit-mark") return false;
    return spaceMode === "surface"
      ? kind !== "underground"
      : kind === "underground";
  });
  return raycaster.intersectObjects(activePickables, false)[0] ?? null;
}

function hitTest(event) {
  return hitTestDetailed(event)?.object ?? null;
}

function pointerMove(event) {
  // 用 Detailed 版：车位是 InstancedMesh，要靠 intersection.instanceId 才知道是哪个车位。
  const intersection = hitTestDetailed(event);
  const hit = intersection?.object ?? null;
  if (hit !== hoveredObject) {
    setHoverHighlight(hoveredObject, false);
    setHoverHighlight(hit, true);
  }
  hoveredObject = hit;
  const overBuildingId = hit?.userData.kind === "building-floor" ? hit.userData.building.id : null;
  if (floorHoverBuildingId && floorHoverBuildingId !== overBuildingId && floorHoverBuildingId !== focusedId) {
    setFloorExploded(floorHoverBuildingId, false);
  }
  floorHoverBuildingId = overBuildingId;
  if (overBuildingId) setFloorExploded(overBuildingId, true);
  if (focusedId && floorMeshesByBuilding.has(focusedId)) setFloorExploded(focusedId, true);
  canvas.style.cursor = hit ? "pointer" : "grab";

  // 3D → 看板：悬停已接入的点位时，对应格子/边条芯片同步亮起。
  const hoverGb = CAMERA_PICK_KINDS.has(hit?.userData?.kind)
    ? hit.userData.cameraData?.gb ?? null
    : null;
  setBoardHighlightByGb(hoverGb);

  if (!hit) {
    hoverCard.hidden = true;
    return;
  }
  const { kind, building, floor, cameraData } = hit.userData;
  // 编辑期才存在的拾取目标（墙代理、标记区体块）没有 floor/building，
  // 落到下面最后那个 else 会读 `floor.id` 直接抛 TypeError，
  // 而 pointermove 里抛错的表现是"鼠标一划过某块地方，整个悬停卡片就死了"。
  if (kind === "edit-wall-proxy" || kind === "edit-mark") {
    hoverCard.hidden = true;
    return;
  }
  let title = "";
  let subline = "";
  if (kind === "tower-pending") {
    title = `${building.name} · ${hit.userData.tower} 塔`;
    subline = "资料接入中 · 敬请期待";
  } else if (kind === "building-floor") {
    title = `${building.name} · ${floor.label}`;
    subline = floor.draft
      ? "安防图草模 · 可进入查看"
      : floor.availability === "ready" ? "可进入权威楼层 3D" : "资料接入中 · 敬请期待";
  } else if (kind === "building") {
    title = building.name;
    subline = `${building.floors}F · 点击聚焦`;
  } else if (kind === "outdoor-camera") {
    title = cameraData.display_label;
    subline = cameraData.demo ? "演示点位 · 未连接视频平台" : `${cameraData.place} · 点击查看画面`;
  } else if (kind === "parking-camera" || kind === "floor-camera") {
    title = cameraData.id ?? cameraData.place ?? "未编号点位";
    const playable = Boolean(cameraData.gb) && !cameraData.draft;
    const where = cameraData.floorLabel ? `${cameraData.floorLabel} · ` : "";
    subline = cameraData.demo ? "演示点位 · 未连接视频平台" : playable
      ? `${where}点击查看画面`
      : `${where}无国标编码 · 不可取流`;
  } else if (kind === "parking-stall") {
    const stall = hit.userData.stalls?.[intersection.instanceId ?? -1];
    // 编号为空是**图纸上就没绑上**，不是这里没读到 —— 说法要准，
    // 否则下一个人会去查前端 bug（真实原因见 build_parking_scene 的 stall_codes 诊断）。
    title = stall?.code || "无编号车位";
    subline = stall?.code
      ? `${floor.name ?? floor.id} · 车位编号来自图纸`
      : `${floor.name ?? floor.id} · 图纸上这个车位没有绑到编号`;
  } else {
    title = `地下 ${floor.id}`;
    subline =
      floor.availability === "ready"
        ? `${floor.stall_count} 车位 · ${floor.camera_count} 点位 · 点击进入`
        : "CAD 包络待复核";
  }
  hoverCard.innerHTML = `<strong>${title}</strong>${subline}`;
  hoverCard.hidden = false;
  hoverCard.style.left = `${Math.min(event.clientX + 14, innerWidth - 180)}px`;
  hoverCard.style.top = `${Math.min(event.clientY + 14, innerHeight - 90)}px`;
}

/**
 * 编辑模式下"点空白楼板"的落点。
 *
 * 不能只靠 raycaster 打拾取表：**地上楼层的楼板压根没登记成可拾取**
 * （单层态只让相机可点，见 hitTestDetailed），所以点空白处永远是 null。
 * 这里改成打一个**数学平面**——平面就在当前楼层组所在的高度上，
 * 无论那一层有没有实体楼板都能算出交点。
 *
 * @returns [sceneX, sceneZ]（该层自己的场景坐标，未减中心偏移）或 null
 */
const _editPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _surfaceHit = new THREE.Vector3();

/** 园区总览态的落点：世界 y=0 平面。用于室外点位校准。 */
function editSurfacePoint(event) {
  if (spaceMode !== "surface") return null;
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  _editPlane.set(new THREE.Vector3(0, 1, 0), 0);
  if (!raycaster.ray.intersectPlane(_editPlane, _surfaceHit)) return null;
  return [_surfaceHit.x, _surfaceHit.z];
}
const _editHit = new THREE.Vector3();
const _editUp = new THREE.Vector3(0, 1, 0);
const _editWorldPos = new THREE.Vector3();

function editFloorPoint(event, intersection) {
  const floor = currentFloorInView();
  const group = floorDetailGroups.get(floor?.id);
  // 园区总览态没有"楼层组"，落点直接打世界 y=0 平面 —— 室外点位就画在那儿
  // （surfaceRoot 只缩放 Y，不平移，所以世界 x/z 就是场景 x/z）。
  if (!group) return floor ? null : editSurfacePoint(event);
  const [ox, oz] = floor.scene_center_m ?? [0, 0];
  // 已经打到东西了（车位面/地下楼板）就直接用那个点，最准
  if (intersection?.point
      && ["underground", "parking-stall"].includes(intersection.object?.userData?.kind)) {
    const local = group.worldToLocal(intersection.point.clone());
    return [local.x + ox, local.z + oz];
  }
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  group.updateWorldMatrix(true, false);
  _editPlane.set(_editUp, -group.getWorldPosition(_editWorldPos).y);
  if (!raycaster.ray.intersectPlane(_editPlane, _editHit)) return null;
  const local = group.worldToLocal(_editHit.clone());
  return [local.x + ox, local.z + oz];
}

/* ============================================================
   点位校准的拖动模式（2026-09-06）
   ------------------------------------------------------------
   用户：「要有可以自助校准摄像头点位的功能」。图纸上的相机符号画的是**设计位**，
   现场施工挪过是常态；运维一眼就知道该往哪挪，以前却没有工具改。

   为什么做成"显式的挪位模式"，而不是"选中后直接拖"：
   OrbitControls 也绑在同一个 canvas 上，pointerdown 一落它就开始转视角。
   要在同一次按下里分辨"拖点位"和"转视角"，只能靠抢事件顺序，脆且难调。
   显式模式一进来就 `controls.enabled = false`，整块画布这段时间只干一件事，
   误触也就不存在了。退出（完成 / Esc / 退出编辑）必须恢复，见 endCameraCalibrate。

   本模块只管**交互与预览**；写进修正文件、撤销、保存都在 floor-edit.js。
   ============================================================ */
let camCalib = null;   // { key, onCommit, prevEnabled, dragging }

/** 按修正键找到当前场景里的那个点位图标。楼层最多几百个，直接遍历。 */
function cameraSpriteByKey(key) {
  if (!key) return null;
  for (const sp of cameraSprites) {
    if (sp.userData.cameraKey === key && spriteRendered(sp)) return sp;
  }
  return null;
}

/** 把图标挪到某个**该层场景坐标**（未减中心偏移，与产物 cameras[].scene 同口径）。 */
function moveCameraSpriteTo(key, sceneX, sceneZ) {
  const sp = cameraSpriteByKey(key);
  if (!sp) return false;
  const [ox, oz] = sp.userData.sceneOffset ?? [0, 0];
  sp.position.x = sceneX - ox;
  sp.position.z = sceneZ - oz;
  return true;
}

/** 只改朝向的预览（面板上按 ±15° 时用），不动位置。 */
function turnCameraSprite(key, rotationDeg) {
  const sp = cameraSpriteByKey(key);
  if (!sp) return false;
  const rad = THREE.MathUtils.degToRad(-rotationDeg);
  sp.userData.dir.set(Math.sin(rad), 0, Math.cos(rad));
  sp.userData.hasDirection = true;
  return true;
}

function beginCameraCalibrate(key, onCommit) {
  endCameraCalibrate();
  camCalib = { key, onCommit, prevEnabled: controls.enabled, dragging: false };
  controls.enabled = false;
  canvas.style.cursor = "crosshair";
  app.dataset.cameraCalibrate = "on";
}

function endCameraCalibrate() {
  if (!camCalib) return;
  controls.enabled = camCalib.prevEnabled;
  canvas.style.cursor = navMode === "pan" ? "grab" : "";
  delete app.dataset.cameraCalibrate;
  camCalib = null;
}

function calibratePointerDown(event) {
  if (!camCalib || event.button !== 0) return;
  const at = editFloorPoint(event, hitTestDetailed(event));
  if (!at) return;
  camCalib.dragging = true;
  // 指针捕获只是"拖出画布也不断"的锦上添花，抓不到不能连累挪位本身 ——
  // setPointerCapture 对没有活动指针的 id 会抛 NotFoundError。
  try { canvas.setPointerCapture?.(event.pointerId); } catch { /* 捕获不到就算了 */ }
  moveCameraSpriteTo(camCalib.key, at[0], at[1]);
  event.preventDefault();
}

function calibratePointerMove(event) {
  if (!camCalib?.dragging) return;
  const at = editFloorPoint(event, null);
  if (at) moveCameraSpriteTo(camCalib.key, at[0], at[1]);
}

function calibratePointerUp(event) {
  if (!camCalib?.dragging) return;
  camCalib.dragging = false;
  try { canvas.releasePointerCapture?.(event.pointerId); } catch { /* 没抓到就没得放 */ }
  const at = editFloorPoint(event, null);
  // 松手才提交一次：拖动途中每帧写修正会把撤销栈灌满几百条，
  // 而人心里的一次操作就是"把它拖到那儿"。
  if (at) camCalib.onCommit?.(at[0], at[1]);
}

canvas.addEventListener("pointerdown", calibratePointerDown);
canvas.addEventListener("pointermove", calibratePointerMove);
canvas.addEventListener("pointerup", calibratePointerUp);
canvas.addEventListener("pointercancel", () => { if (camCalib) camCalib.dragging = false; });

/* ============================================================
   在 3D 里画墙（2026-09-07）
   ------------------------------------------------------------
   用户：「新增生成墙体的功能」。在此之前 3D 里只能**删**墙，画墙必须去
   核查页（那边是平面正射，对着源图灰线画）。两边写的是同一份
   `_edits/<scope>.json` 的 `walls.added`，所以画在哪边都一样 ——
   区别只是**看着什么画**：核查页看源图，这里看 3D 里的实际空间。

   两点成墙：点一下起点 → 移动看预览 → 再点一下落墙。按 Esc 取消当前这一笔。
   吸附全部复用 `_shared/manual-edits.js` 里那套（核查页用的是同一份实现）：
   端点吸附 → 垂直/平行 → 主轴拉正 → 共线归并。按住 Alt 完全关掉吸附。

   ★ 画完在保存前也**看得见**：3D 挤的是 `wall_mass`（构建期算好的），
     人工墙只进 `walls`，所以这里另外画一组"人工墙体块"顶上。
     保存后服务端 `rebuild_edited_mass.py` 会把它并进 mass，那组临时体块
     退出编辑就销毁，不会长期两份。
   ============================================================ */
let wallDraw = null;   // { onCommit, onPreview, prevEnabled, start, thicknessMm, heightM }
const wallDrawRoot = new THREE.Group();
wallDrawRoot.name = "manual-wall-draw";
scene.add(wallDrawRoot);

/** 当前楼层组：画墙的坐标要落在它的本地坐标系里。 */
function activeFloorGroup() {
  const floor = currentFloorInView();
  return floor ? floorDetailGroups.get(floor.id) ?? null : null;
}

function clearWallDrawPreview() {
  [...wallDrawRoot.children].forEach((child) => {
    wallDrawRoot.remove(child);
    disposeObject3D(child);
  });
}

/**
 * 圈标记区的矩形预览（2026-09-08）。两个角点定一个轴对齐矩形。
 * 和 drawWallPreview 同一套坐标口径与挂载位置。
 */
function drawRectPreview(a, b) {
  clearWallDrawPreview();
  const group = activeFloorGroup();
  if (!group || !a || !b) return;
  group.updateWorldMatrix(true, false);
  const floor = currentFloorInView();
  const [ox, oz] = floor?.scene_center_m ?? [0, 0];
  const x0 = Math.min(a[0], b[0]);
  const x1 = Math.max(a[0], b[0]);
  const z0 = Math.min(a[1], b[1]);
  const z1 = Math.max(a[1], b[1]);
  const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]].map((c) => {
    const v = new THREE.Vector3(c[0] - ox, 0, c[1] - oz);
    return group.localToWorld(v);
  });
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(corners),
    new THREE.LineBasicMaterial({
      color: 0x6de1ff, depthTest: false, transparent: true, opacity: 0.95,
    }),
  );
  line.renderOrder = 40;
  line.raycast = () => {};
  wallDrawRoot.add(line);
}

/**
 * 画一条预览线（含端点小球）。坐标是**该层场景坐标**，和产物 walls[].scene_start 同口径。
 * 预览挂在世界根上而不是楼层组里：楼层组随炸开动画在动，挂进去会跟着漂。
 */
function drawWallPreview(a, b, snapped) {
  clearWallDrawPreview();
  const group = activeFloorGroup();
  if (!group || !a || !b) return;
  group.updateWorldMatrix(true, false);
  const floor = currentFloorInView();
  const [ox, oz] = floor?.scene_center_m ?? [0, 0];
  const toWorld = (p) => {
    const v = new THREE.Vector3(p[0] - ox, 0, p[1] - oz);
    group.localToWorld(v);
    v.y += 0.05;
    return v;
  };
  const p1 = toWorld(a);
  const p2 = toWorld(b);
  const color = snapped ? 0x6de1ff : 0xffbf57;   // 吸上了给蓝，没吸上是橙：一眼看出是不是自由手画
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([p1, p2]),
    new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }),
  );
  line.renderOrder = 40;
  line.raycast = () => {};
  wallDrawRoot.add(line);
  [p1, p2].forEach((point) => {
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 10, 8),
      new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }),
    );
    dot.position.copy(point);
    dot.renderOrder = 41;
    dot.raycast = () => {};
    wallDrawRoot.add(dot);
  });
}

/**
 * 把人工墙画成**带厚度的实体块**，挂在当前楼层组里。
 *
 * 为什么需要它：3D 挤的是构建期算好的 `wall_mass`，人工墙只进 `walls`，
 * 所以刚画完的墙在保存前一点都看不见（保存后服务端 `rebuild_edited_mass.py`
 * 才把它并进 mass）。没有这一步，画墙就变成"点两下、什么也没发生"。
 *
 * 用**淡蓝半透明**画，和产物里的墙区分开：一眼能看出哪几堵是人手加的。
 * 退出编辑即销毁，正常渲染由 mass 接管，不会长期存在两份。
 */
function manualWallPreview(walls) {
  const group = activeFloorGroup();
  const old = group?.userData.manualWallGroup;
  if (old) {
    group.remove(old);
    disposeObject3D(old);
    group.userData.manualWallGroup = null;
  }
  if (!group || !walls?.length) return 0;
  const floor = currentFloorInView();
  const [ox, oz] = floor?.scene_center_m ?? [0, 0];
  const box = new THREE.Group();
  box.name = "manual-walls-preview";
  walls.forEach((wall) => {
    const a = wall.scene_start;
    const b = wall.scene_end;
    if (!a || !b) return;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-4) return;
    const thickness = Math.max(0.05, (wall.thickness_mm ?? 200) / 1000);
    const height = wall.height_m ?? 2.8;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(length, height, thickness),
      new THREE.MeshStandardMaterial({
        color: 0x9fd9ff, transparent: true, opacity: 0.72,
        roughness: 0.75, metalness: 0.05,
        emissive: 0x1b4a6b, emissiveIntensity: 0.45,
      }),
    );
    mesh.position.set((a[0] + b[0]) / 2 - ox, height / 2, (a[1] + b[1]) / 2 - oz);
    mesh.rotation.y = -Math.atan2(dz, dx);
    mesh.raycast = () => {};
    box.add(mesh);
  });
  group.add(box);
  group.userData.manualWallGroup = box;
  return box.children.length;
}

/**
 * 画笔占住左键，视角还给右键（2026-09-13）。
 *
 * 原来一进画墙就 `controls.enabled = false`，整块画布这段时间只剩画笔，
 * 视角彻底锁死 —— 用户：「画墙的时候要可以旋转而不是固定到一个视角上」。
 * 一堵墙该落在哪，常常要绕到侧面看一眼才定得下来，锁死视角等于逼人
 * 退出画墙 → 转视角 → 再进画墙，一堵墙来回三趟。
 *
 * 不能简单地把 `enabled` 留成 true：左键一按 OrbitControls 就开始转视角，
 * 而左键正是落点键，两个意图会在同一次按下里打架。所以只把**左键**从
 * OrbitControls 手里拿走，右键改成旋转、中键平移、滚轮照常缩放。
 */
function takeCanvasForDrawing() {
  const prev = {
    ctl: controls,                       // 画到一半切了相机组也要还对人
    enabled: controls.enabled,
    left: controls.mouseButtons.LEFT,
    right: controls.mouseButtons.RIGHT,
    middle: controls.mouseButtons.MIDDLE,
    rotate: controls.enableRotate,
    touchOne: controls.touches.ONE,
  };
  controls.enabled = true;
  controls.mouseButtons.LEFT = null;     // 左键＝落点，OrbitControls 收不到
  controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
  controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
  // CAD 俯视那组是**故意**不许转的（正射看图纸），别在这里给它开权限。
  controls.enableRotate = controls !== topControls && VIEW_CONFIG.rotate;
  controls.touches.ONE = -1;             // 单指＝落点；双指仍然可平移/缩放
  return prev;
}

function giveCanvasBack(prev) {
  if (!prev?.ctl) return;
  const ctl = prev.ctl;
  ctl.enabled = prev.enabled;
  ctl.mouseButtons.LEFT = prev.left;
  ctl.mouseButtons.RIGHT = prev.right;
  ctl.mouseButtons.MIDDLE = prev.middle;
  ctl.enableRotate = prev.rotate;
  ctl.touches.ONE = prev.touchOne;
}

function beginWallDraw(handlers) {
  endWallDraw();
  wallDraw = {
    ...handlers,
    mode: "wall",
    prevControls: takeCanvasForDrawing(),
    start: null,
  };
  app.dataset.wallDraw = "on";
}

/**
 * 圈一个矩形（2026-09-08，给人工标记区用）。
 *
 * 和画墙**共用同一套指针管线**（`wallDraw` 那一份），只是提交的是两个角点、
 * 预览画的是矩形。两套并存的话，"controls.enabled 谁来还"这种事就要维护两遍，
 * 而漏还一次的表现是视角彻底转不动。
 *
 * 落笔前先看这一下点没点中已有的标记区：点中就交给 `onPickMark`，不起笔。
 * 否则"选中已有标记"和"开始画新标记"要占两个开关，用起来很别扭。
 */
function beginRectDraw(handlers) {
  endWallDraw();
  wallDraw = {
    ...handlers,
    mode: "rect",
    prevControls: takeCanvasForDrawing(),
    start: null,
  };
  app.dataset.wallDraw = "on";
  app.dataset.markDraw = "on";
}

function endWallDraw() {
  if (!wallDraw) return;
  giveCanvasBack(wallDraw.prevControls);
  delete app.dataset.wallDraw;
  delete app.dataset.markDraw;
  wallDraw = null;
  clearWallDrawPreview();
}

/** 当前这一笔作废，但继续留在画墙模式里（Esc 的语义）。 */
function cancelWallStroke() {
  if (!wallDraw) return false;
  const had = Boolean(wallDraw.start);
  wallDraw.start = null;
  clearWallDrawPreview();
  return had;
}

function wallDrawPointerDown(event) {
  if (!wallDraw || event.button !== 0) return;
  const intersection = hitTestDetailed(event);
  if (wallDraw.mode === "rect") {
    // 还没起笔时先让"点中已有标记 = 选中它"优先，见 beginRectDraw 的注释
    if (!wallDraw.start && intersection?.object?.userData?.kind === "edit-mark") {
      event.preventDefault();
      wallDraw.onPickMark?.(intersection.object.userData.mark);
      return;
    }
    const p = editFloorPoint(event, intersection);
    if (!p) return;
    event.preventDefault();
    if (!wallDraw.start) {
      wallDraw.start = p;
      drawRectPreview(p, p);
      return;
    }
    const a0 = wallDraw.start;
    const area = Math.abs(p[0] - a0[0]) * Math.abs(p[1] - a0[1]);
    if (area < 1) { wallDraw.onTooSmall?.(); return; }
    wallDraw.start = null;
    clearWallDrawPreview();
    wallDraw.onCommit?.(a0, p);
    return;
  }
  const at = editFloorPoint(event, intersection);
  if (!at) return;
  event.preventDefault();
  const snapped = wallDraw.onSnap?.(at, wallDraw.start, event.altKey) ?? { point: at, snapped: false };
  if (!wallDraw.start) {
    wallDraw.start = snapped.point;
    drawWallPreview(snapped.point, snapped.point, snapped.snapped);
    return;
  }
  const a = wallDraw.start;
  const b = snapped.point;
  // 太短的一笔多半是手抖或误点，落下去只会变成一堆碎墙。
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.25) {
    wallDraw.onTooShort?.();
    return;
  }
  wallDraw.start = null;
  clearWallDrawPreview();
  wallDraw.onCommit?.(a, b);
}

function wallDrawPointerMove(event) {
  if (!wallDraw) return;
  // 右键（2）或中键（4）按着 = 正在转视角/平移（见 takeCanvasForDrawing）。
  // 这时候预览跟着指针跑，看着像"落点自己在动"，转完一圈还得重新瞄。
  if (event.buttons & 6) return;
  const at = editFloorPoint(event, null);
  if (!at) return;
  if (wallDraw.mode === "rect") {
    if (wallDraw.start) {
      drawRectPreview(wallDraw.start, at);
      const w = Math.abs(at[0] - wallDraw.start[0]);
      const d = Math.abs(at[1] - wallDraw.start[1]);
      wallDraw.onHover?.(wallDraw.start, at, { w, d });
    } else {
      wallDraw.onHover?.(null, at, null);
    }
    return;
  }
  const snapped = wallDraw.onSnap?.(at, wallDraw.start, event.altKey) ?? { point: at, snapped: false };
  if (wallDraw.start) drawWallPreview(wallDraw.start, snapped.point, snapped.snapped);
  else drawWallPreview(snapped.point, snapped.point, snapped.snapped);
  wallDraw.onHover?.(wallDraw.start, snapped.point, snapped);
}

canvas.addEventListener("pointerdown", wallDrawPointerDown);
canvas.addEventListener("pointermove", wallDrawPointerMove);

function pointerClick(event) {
  if (event.button !== 0) return;
  // 挪位/画墙模式下画布的这一次按下已经被各自那组处理掉了（含"点一下就定位"），
  // 再往下走会顺手又去开标注框或加房间名。
  if (camCalib || wallDraw) return;
  const intersection = hitTestDetailed(event);
  const hit = intersection?.object ?? null;

  // ── 标注编辑模式 ────────────────────────────────────────────
  // 在楼板上加房间名、点相机校准，都在这里截住，不再往下走普通的聚焦/取流逻辑。
  // 「选墙」那一支 2026-09-15 已撤（用户：「标注编辑去掉对于墙线的修改」），
  // 墙线编辑回到核查页那个正式入口，见 floor-edit.js 里的说明。
  if (isFloorEditing()) {
    // 点相机 → 选中它做点位校准，不去开实时画面。
    // ★ 但**正等着放置新点位时要让路**：那时人的意图是"放在这儿"，不是
    //   "选中这台"。楼层里点位很密（5号楼 1F 有 143 台），不让路的话随手一点
    //   多半打在某个已有点位上，放置永远轮不到 —— 提示一直挂着、点了没反应。
    if (CAMERA_PICK_KINDS.has(hit?.userData?.kind) && !isPlacingCamera()) {
      if (annotateCameraInEdit(hit.userData.cameraData)) return;
    }
    const addAt = editFloorPoint(event, intersection);
    if (addAt && addLabelAtScenePoint(addAt[0], addAt[1])) return;
  }

  if (!hit) {
    // 楼层/单层车库态里点空白不退出（否则拖动视角一松手就被弹回总览）。
    if (viewMode === "floor" || viewMode === "underground") return;
    clearFocus();
    return;
  }
  const { kind, building, floor, cameraData } = hit.userData;
  // 车位只做 hover 提示，点了不跳转也不涟漪：它铺满整层，
  // 一涟漪就变成"点哪里都在闪"，而且会把"单层态点空白什么都不发生"这条规矩破坏掉。
  if (kind === "parking-stall") return;
  // 标记区同理：它是编辑期的东西，非编辑态点它不该有任何跳转。
  if (kind === "edit-mark") return;
  spawnClickRipple(intersection.point);
  if (kind === "tower-pending") {
    // B 塔没有任何资料（图纸、点位、房间名全是 A 塔那一幅），
    // 点进去只会看到 A 塔的内容 —— 宁可说"没有"，也不给错的。
    showToast(`${building.name} ${hit.userData.tower} 塔资料接入中 · 敬请期待`);
  } else if (kind === "building-floor") {
    if (focusedId !== building.id) focusBuilding(building);
    else focusFloorInScene(building, floor);
  } else if (kind === "building") {
    focusBuilding(building);
  } else if (kind === "outdoor-camera") {
    openVerifiedOutdoorCamera(cameraData);
  } else if (kind === "parking-camera" || kind === "floor-camera") {
    openSceneCamera(cameraData);
  } else if (kind === "underground") {
    focusUnderground(floor);
  }
}

let lastViewportAspect = null;
const _resizeVec = new THREE.Vector3();

function resize() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= 0 || height <= 0) return; // 看板过渡中可能量到 0，跳过这一帧
  const aspect = Math.max(width / Math.max(height, 1), 0.2);
  // 视口宽度变化（看板开合 / 拖宽 / 剧场）时保持**水平可见范围**不变：
  // 聚焦对象只会多留白，绝不会被看板挤出画面。
  // 正交时代这件事靠改 zoom；透视下水平可见宽度 = 2·D·tan(fov/2)·aspect，
  // 所以按 1/ratio 改**距离**是同一件事（视口变窄就后退）。
  if (lastViewportAspect && Math.abs(aspect - lastViewportAspect) > 1e-4) {
    const ratio = aspect / lastViewportAspect;
    _resizeVec.copy(camera.position).sub(controls.target);
    camera.position.copy(controls.target).addScaledVector(_resizeVec, 1 / ratio);
    if (cameraMotionActive) {
      _resizeVec.copy(desiredCameraPosition).sub(desiredTarget);
      desiredCameraPosition.copy(desiredTarget).addScaledVector(_resizeVec, 1 / ratio);
    }
  }
  lastViewportAspect = aspect;
  perspCamera.aspect = width / Math.max(height, 1);
  perspCamera.updateProjectionMatrix();
  const half = topCamera.userData.half || 200;
  topCamera.left = -half * aspect;
  topCamera.right = half * aspect;
  topCamera.top = half;
  topCamera.bottom = -half;
  topCamera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

/**
 * 帧率无关的指数平滑：给定"每秒收敛比例"，换算成本帧系数。
 * 固定系数的 lerp 在高刷屏上会明显变快，也容易出现起步猛、收尾拖的生硬感。
 */
function smoothFactor(perSecond, delta) {
  return 1 - Math.pow(1 - perSecond, Math.min(delta, 0.1) * 60);
}

let lastFrameTime = performance.now();

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const delta = Math.min((now - lastFrameTime) / 1000, 0.1);
  lastFrameTime = now;

  // 地下电梯厅高亮的呼吸。节奏由 _shared/full3d-scene.js 统一给，
  // 和独立核查页闪得一样 —— 同一个东西在两处节奏不同最容易被当成 bug。
  for (const { mats, dim } of undergroundLobbyMats) pulseLobbyMaterials(mats, now / 1000, dim);
  pulseStallMarker(now / 1000);

  const floorEase = smoothFactor(0.16, delta);
  floorMeshesByBuilding.forEach((meshes) => {
    meshes.forEach((mesh) => {
      mesh.position.y += (mesh.userData.targetY - mesh.position.y) * floorEase;
    });
  });
  floorDetailGroups.forEach((group) => {
    if (!group.visible) return;
    group.position.y += (group.userData.targetY - group.position.y) * floorEase;
    const nextScale =
      group.scale.x + (group.userData.targetScale - group.scale.x) * floorEase;
    group.scale.setScalar(nextScale);
  });

  // 相机比楼层动画略慢，形成"镜头跟随"而不是同步弹射的观感。
  // 只在程序化取景未收敛时接管；收敛、超时或用户接管后立即交还 OrbitControls，
  // 否则用户的旋转/平移/缩放会被每帧拉回（= 视角完全不能操作）。
  if (cameraMotionActive && camera === perspCamera) {
    cameraMotionElapsed += delta;
    const cameraEase = smoothFactor(0.11, delta);
    camera.position.lerp(desiredCameraPosition, cameraEase);
    controls.target.lerp(desiredTarget, cameraEase);
    const settled =
      camera.position.distanceToSquared(desiredCameraPosition) < 0.01 &&
      controls.target.distanceToSquared(desiredTarget) < 0.01;
    // 超时兜底：万一取景目标落在距离包络外永远收敛不了，也不能把相机锁死。
    if (settled || cameraMotionElapsed > 2.2) {
      camera.position.copy(desiredCameraPosition);
      controls.target.copy(desiredTarget);
      cameraMotionActive = false;
    }
  }
  controls.update();
  updateClickRipples();
  updateSiteDetailLod();
  // 这两个都依赖当前相机状态，必须放在 controls.update() 之后、渲染之前：
  // 点位图标要按 zoom 压回固定屏幕尺寸，房间名要投影后做碰撞剔除。
  updateCameraSprites();
  updateRoomLabels();
  updateStallLabels();
  updateCompass();
  updateOrientMarks();
  renderer.render(scene, camera);
}

async function boot() {
  const response = await fetch("../data/campus_scene.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`数据读取失败：HTTP ${response.status}`);
  sceneData = await response.json();
  // 电梯轿厢相机的「图纸编号 → 国标码」对照。读不到就当没有电梯相机，不拦启动。
  try {
    const lift = await fetch("../data/elevator_cameras.json", { cache: "no-store" });
    if (lift.ok) {
      const payload = await lift.json();
      elevatorCameraMap = payload.by_draw_code || {};
      elevatorPlacements = payload.by_floor || {};
    }
  } catch (error) {
    console.warn("电梯相机对照表读不到，本次不画电梯点位", error);
  }
  addSiteDetails(sceneData.site_details);
  addOutdoorCameras(sceneData.outdoor_cameras);
  // 室外点位的人工校准（_edits/OUTDOOR.json）。读不到就当没有，不拦启动。
  try {
    const outdoorEdits = normalizeEdits(await loadEdits(OUTDOOR_SCOPE), OUTDOOR_SCOPE);
    if (Object.keys(outdoorEdits.cameras.moved).length) rebuildOutdoorCameras(outdoorEdits);
  } catch (error) {
    console.warn("室外点位校准读取失败", error);
  }
  sceneData.buildings.forEach(addBuilding);
  sceneData.underground.forEach(addUnderground);

  applyViewConfig();
  setSpaceMode("surface", true);
  initCameraSizeControl();   // 点位图标大小档位（记在 localStorage，刷新后保持）
  initOrientControl();       // 方位标注样式（点左下角罗盘循环切换，记在 localStorage）
  initSessionBar();          // 当前登录人 / 退出 / 管理员入口
  initBoard();
  // 楼层标注编辑。上下文显式传进去 —— 那个模块不 import app.js，
  // 避免循环依赖，也让"它到底能碰哪些东西"一眼看得完。
  initFloorEdit({
    THREE,
    app,
    PLAN_SCENE_SCHEMA,
    showToast,
    registerPickable,
    unregisterPickable,
    undergroundDetail: (floor) => undergroundDetailCache.get(floor.id) || null,
    currentTarget: () => {
      const floor = currentFloorInView();
      // 园区总览态（没进任何一层）：给出**只能校准点位**的室外上下文。
      // 室外没有墙、没有房间名，所以 floor-edit 会自动收起那两块 UI。
      if (!floor && spaceMode === "surface" && outdoorContract) {
        const cs = outdoorCoordinateSystem();
        if (!cs) return null;
        return {
          outdoor: true,
          scope: OUTDOOR_SCOPE,
          coordinate_system: cs,
          cameras: outdoorContract.cameras,
        };
      }
      if (!floor) return null;
      const group = floorDetailGroups.get(floor.id);
      const data = floorSceneCache.get(floor.id);
      if (!group || !data) return null;
      return { floor, data, group };
    },
    // 返回 Promise：floor-edit 必须 await 之后再去绑新标签的点击，
    // 否则会绑到刚被 dispose 掉的那批 DOM 上（改完看着没反应）。
    rebuildActiveFloor: (pending) =>
      rebuildActiveFloor(pending).catch((error) => {
        console.error(error);
        showToast(`重建楼层失败：${error.message}`);
      }),
    // 点位校准：拖动模式的开关与"不重建整层"的即时预览。
    // 真正写进 _edits 的活在 floor-edit.js，这里只借出画布交互和那一个图标。
    rebuildOutdoorCameras,
    beginCameraCalibrate,
    endCameraCalibrate,
    beginWallDraw,
    beginRectDraw,
    endWallDraw,
    // 房间名是屏幕空间的 DOM 标签，拖动它要把鼠标位置换算成本层场景坐标。
    floorPointAt: (event) => editFloorPoint(event, null),
    cancelWallStroke,
    manualWallPreview,
    // 编辑面板长在这块信息面板里；面板正折叠着的话，点"标注编辑"会像没反应。
    expandDetailPanel: () => setDetailCollapsed(false),
    // 进编辑就把右侧监控看板收起来（2026-09-15 用户："一旦进入加，删除点位，
    // 编辑房间名功能自动收起右侧监控栏，因为两者不会同时进行"）。
    // ★ 收到 `rail` 不是 `closed`：rail 退掉浏览器端解码但**保留已接入的通道**，
    //   编辑完展开还在；closed 会把人辛苦拖进来的那几路全还回去。
    // ★ 已经是 closed 就别动它 —— 那是人自己关的，替他打开成 rail 是多管闲事。
    collapseBoard: () => {
      if (board.dock === "expanded" || board.dock === "theater") setDock("rail");
    },
    moveCameraSpriteTo,
    turnCameraSprite,
  });
  // ★ 必须放在 initFloorEdit 之后：在那之前 floor-edit 还没拿到 DOM，
  //   setFloorEditAvailable 会直接 return，园区总览态就看不到"校准室外点位"。
  setFloorEditAvailable(spaceMode === "surface", "outdoor");
  loading.classList.add("done");
  window.__campusPrototype = {
    // 排障出口：没有它，"某个角度下地面变暗"这类问题只能靠截图猜。
    // 只读引用，不改行为。
    debug: { scene, renderer, camera: () => camera, controls: () => controls, THREE,
             undergroundRoot, floorDetailRoot,
             rigs: { perspCamera, topCamera, perspControls, topControls },
             ugView: { iso: undergroundViewIso, eye: undergroundViewEye, top: undergroundViewTop } },
    getState: () => ({
      viewMode,
      spaceMode,
      focusedId,
      activeFloor: activeFloor?.label ?? null,
      activeBuildingId,
      visibleFloorDetail:
        [...floorDetailGroups.entries()].find(([, group]) => group.visible)?.[0] ?? null,
      lastCameraRequest,
      outdoorCameraCount: outdoorCameraRoot.children.length,
      // 图标统一性的可观测出口：三条链路必须是同一种几何、同一组颜色。
      // 只看截图分辨不出"是不是同一个工厂画的"，必须读这里。
      cameraMarkers: pickables
        .filter((mesh) => CAMERA_PICK_KINDS.has(mesh.userData.kind))
        .reduce((acc, mesh) => {
          const kind = mesh.userData.kind;
          const entry = (acc[kind] ??= {
            count: 0, visible: 0, geometries: {}, colors: {}, screenPx: {},
          });
          entry.count += 1;
          // ★ count 里含**缓存着但没在画**的楼层点位（LRU 最多 6 层同时躺着），
          //   所以 count ≠ 当前这一层有几个点位。断言"某层有 N 台"必须读 visible。
          //   踩过：5号楼1F 场景文件明明 155 台，count 报 167 —— 多的 12 个
          //   是上一层 8号楼3F 留在缓存里的，白查了一轮。
          if (spriteRendered(mesh)) entry.visible += 1;
          entry.geometries[mesh.geometry.type] =
            (entry.geometries[mesh.geometry.type] ?? 0) + 1;
          // 点位改成 Sprite 之后颜色语义搬进了贴图，material.color 恒为白，
          // 读它只会得到 94 个 #ffffff。绿/橙的判据回到数据本身：有没有国标码。
          const cam = mesh.userData.cameraData ?? {};
          const hex = cam.gb && !cam.draft
            ? `#${CAMERA_MARKER.online.toString(16).padStart(6, "0")}`
            : `#${CAMERA_MARKER.draft.toString(16).padStart(6, "0")}`;
          entry.colors[hex] = (entry.colors[hex] ?? 0) + 1;
          // 屏幕恒定尺寸的可观测出口：不管缩放到哪一级，这里都应该是 CAMERA_MARKER.screenPx。
          // 正交相机下 three 不做 sizeAttenuation 补偿，是 updateCameraSprites() 自己算的，
          // 算错了截图上看不出来（只会觉得"有点小"），只能读这个数。
          // 透视相机（地下单层态）下按距离折算，公式和 updateCameraSprites 互为逆运算
          let px;
          if (camera.isPerspectiveCamera) {
            const d = Math.max(mesh.getWorldPosition(new THREE.Vector3()).distanceTo(camera.position), 0.5);
            const worldPerPx = (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
              / (canvas.clientHeight || 1);
            px = Math.round(mesh.scale.y / worldPerPx);
          } else {
            px = Math.round(
              (mesh.scale.y * camera.zoom * (canvas.clientHeight || 1)) /
                ((camera.top - camera.bottom) || 1),
            );
          }
          entry.screenPx[px] = (entry.screenPx[px] ?? 0) + 1;
          return acc;
        }, {}),
      siteDetailGroups: siteDetailRoot.children.length,
      url: location.href,
      rendererCount: 1,
      // GPU 侧资源的可观测出口。楼层几何是"建一次就缓存复用"，进出楼层只切 visible，
      // 所以这几个数应当随访问过的楼层数收敛到一个上限、而不是一路涨。
      // 判"3D 有没有泄漏"只能看这里 —— JS heap 看不见 geometry/texture 的显存。
      gpu: {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs?.length ?? null,
        drawCalls: renderer.info.render.calls,
      },
      caches: {
        floorScene: floorSceneCache.size,
        floorDetail: floorDetailGroups.size,
        underground: undergroundGroups.size,
      },
      // 当前这一层的墙从哪来、各有多少。三份来源（老外墙 / detail 内隔墙 /
      // 自动墙轴）加手工墙互相排斥又互相兜底，只看 3D 分不出是哪一份在起作用，
      // 也验不出"人工优先"的开关有没有生效 —— 必须能读到数。
      floorWalls: (() => {
        const floor = currentFloorInView();
        if (!floor) return null;
        const data = floorSceneCache.get(floor.id);
        if (!data) return null;
        const detail = undergroundDetailCache.get(floor.id);
        return {
          floorId: floor.id,
          source: data.__wall_source ?? (data.schema === PLAN_SCENE_SCHEMA ? "plan" : "?"),
          wallAxes: data.wall_axes?.length ?? null,
          legacyOuter: data.walls?.length ?? null,
          detailInner: detail?.walls?.length ?? null,
          manual: data.manual_walls?.length ?? null,
          // 平面层的手工墙是**并进 walls 桶**的（不走 manual_walls），
          // 真正决定 3D 长相的是这里：重算过的墙体块顶掉产物那份没有。
          editedMass: data.__edited_mass ?? null,
          wallMassParts: data.wall_mass?.length ?? null,
          planBuckets: data.schema === PLAN_SCENE_SCHEMA
            ? { walls: data.walls?.length, envelope: data.envelope?.length,
                glass: data.glass?.length } : null,
        };
      })(),
      // 相机状态必须可读：视角被取景动画锁死时 DOM 断言全都通过，
      // 只有这里能验出"滚轮/旋转/平移无效"。
      camera: {
        position: camera.position.toArray().map((value) => Number(value.toFixed(3))),
        target: controls.target.toArray().map((value) => Number(value.toFixed(3))),
        // 透视下"远近"是距离，不是 zoom（zoom 恒为 1）。断言要读这个。
        distance: Number(camera.position.distanceTo(controls.target).toFixed(2)),
        perspective: camera.isPerspectiveCamera === true,
        fov: camera.fov ?? null,
        motionActive: cameraMotionActive,
        distanceRange: [controls.minDistance, controls.maxDistance],
        // 导航模式同样只能靠读数值验：DOM 上按钮高亮了不代表 controls 真的切了。
        navMode,
        enableRotate: controls.enableRotate,
        enablePan: controls.enablePan,
        leftButton: controls.mouseButtons.LEFT === THREE.MOUSE.PAN ? "PAN" : "ROTATE",
      },
      board: {
        dock: board.dock,
        open: isBoardVisible(),
        canvasWidth: canvas.clientWidth,
        boardWidth: BOARD.root.getBoundingClientRect().width,
        mode: board.mode,
        split: board.split,
        selected: board.selected,
        channels: board.cells.map((cam) =>
          cam ? { label: cam.label, gb: cam.gb, playable: cam.playable } : null,
        ),
        liveMounted: [...liveFrames.keys()],
        playbackMounted: [...playbackCells.keys()],
        reservedCodes: board.liveCodes.slice(),
        dateStr: board.dateStr,
        currentSec: board.currentSec,
        playing: board.playing,
        speed: board.speed,
        segmentCounts: Object.fromEntries(
          Object.entries(board.segs).map(([gb, list]) => [gb, list.length]),
        ),
        // 双向高亮的可观测出口：看板侧当前点亮的场景点位 / 场景侧点亮的格子
        sceneHighlightGb: boardHoverMesh?.userData?.cameraData?.gb ?? null,
        highlightedCells: [...BOARD.grid.children]
          .map((el, idx) => (el.classList.contains("hl") ? idx : -1))
          .filter((idx) => idx >= 0),
      },
    }),
    openSceneCamera: (item, context = {}) => {
      openSceneCamera(item, context);
      return window.__campusPrototype.getState();
    },
    /**
     * 回放窗定位诊断：**在真实 Chrome 里跑**（Playwright 是无头窗口，量不到原生窗）。
     * 挂一路回放后在 Console 敲：
     *     copy(JSON.stringify(__campusPrototype.playbackDiag(), null, 2))
     * 把结果贴回来就能判断是 offset 过期还是 scale 不对。
     *
     * 判读：原生窗屏幕坐标 = 锚点DOM位置 × scale + offset。
     *   · 画面**整体平移**、大小和间距都对   → offset 过期（窗口移动过）
     *   · 画面**大小和间距一起被缩放**、且离屏幕原点越远偏得越多 → scale 不对
     */
    playbackDiag: () => {
      const S = window.PlaybackSDK || {};
      const cells = [];
      for (const [idx, entry] of playbackCells) {
        const host = cellEl(idx)?.querySelector('[data-role="playback"]');
        const r = host?.getBoundingClientRect();
        const native = host?.firstElementChild?.getBoundingClientRect();
        cells.push({
          格: idx, gb: entry.gb,
          锚点DOM: r && [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
          原生窗DOM: native && [Math.round(native.left), Math.round(native.top),
                                Math.round(native.width), Math.round(native.height)],
        });
      }
      return {
        SDK: { offset: S.offset, scale: S.scale, appliedScale: S.appliedScale, ready: S.ready },
        窗口: {
          screenX: window.screenX, screenY: window.screenY,
          outerW: window.outerWidth, outerH: window.outerHeight,
          innerW: window.innerWidth, innerH: window.innerHeight,
          devicePixelRatio: window.devicePixelRatio,
          // offset 应当约等于这个：内容区左上角在屏幕上的位置
          期望offset: [window.screenX + (window.outerWidth - window.innerWidth) / 2,
                       window.screenY + (window.outerHeight - window.innerHeight)],
        },
        锚点轮询: { 开着: !!playbackAnchorWatch, 上次快照: playbackAnchorLast },
        窗格: cells,
      };
    },
    /** 验收用：把某个国标码的场景点位投影成屏幕坐标，好让自动化真去 hover 它。 */
    projectCamera: (gb) => {
      const mesh = findCameraMesh(gb);
      if (!mesh) return null;
      const point = new THREE.Vector3();
      mesh.getWorldPosition(point).project(camera);
      const rect = canvas.getBoundingClientRect();
      return {
        x: Math.round(rect.left + ((point.x + 1) / 2) * rect.width),
        y: Math.round(rect.top + ((1 - point.y) / 2) * rect.height),
        onScreen: Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1,
      };
    },
    board: {
      setDock: async (next) => {
        await setDock(next);
        return window.__campusPrototype.getState();
      },
      focusSingle: async (gb) => {
        const idx = board.cells.findIndex((cam) => cam?.gb === gb);
        if (idx < 0) throw new Error(`该国标码不在看板上：${gb}`);
        await focusChannelSingle(board.cells[idx]);
        return window.__campusPrototype.getState();
      },
      setMode: async (mode) => {
        await setBoardMode(mode);
        return window.__campusPrototype.getState();
      },
      setSplit: async (n) => {
        await setSplit(n);
        return window.__campusPrototype.getState();
      },
      selectCell,
      removeCell: async (idx) => {
        await removeCell(idx);
        return window.__campusPrototype.getState();
      },
      clear: async () => {
        await clearAllChannels();
        return window.__campusPrototype.getState();
      },
      close: async () => {
        await closeBoard();
        return window.__campusPrototype.getState();
      },
      seek: async (sec) => {
        await seekAll(sec);
        return window.__campusPrototype.getState();
      },
      stop: async () => {
        await stopPlayback();
        return window.__campusPrototype.getState();
      },
    },
    focusBuilding: (id) => {
      const building = sceneData.buildings.find((item) => item.id === id);
      if (!building) throw new Error(`未知楼栋：${id}`);
      focusBuilding(building);
      return id;
    },
    focusFloor: async (label, buildingId = "B1") => {
      const building = sceneData.buildings.find((item) => item.id === buildingId);
      if (!building) throw new Error(`未知楼栋：${buildingId}`);
      const floor = buildingFloors(building).find((item) => item.label === label);
      if (!floor) throw new Error(`未知楼层：${buildingId} ${label}`);
      await focusFloorInScene(building, floor);
      return window.__campusPrototype.getState();
    },
    back: navigateBack,
    reset: clearFocus,
    setSpaceMode: (mode) => {
      setSpaceMode(mode);
      return window.__campusPrototype.getState();
    },
    searchStall: async (q) => {
      await ensureStallIndex();
      return searchStalls(q).map((st) => ({
        code: st.code, floor: st.floorId,
        cams: nearestCameras(st).map((c) => ({
          place: c.place || c.id, gb: c.gb, distM: Number(c.distM.toFixed(2)),
        })),
      }));
    },
    gotoStall: async (code) => {
      await ensureStallIndex();
      const hit = searchStalls(code)[0];
      if (!hit) throw new Error(`没有车位 ${code}`);
      await gotoStall(hit);
      return { code: hit.code, floor: hit.floorId, cams: nearestCameras(hit).length };
    },
    focusUnderground: async (floorId) => {
      const floor = sceneData.underground.find((item) => item.id === floorId);
      if (!floor) throw new Error(`未知地下层：${floorId}`);
      if (spaceMode !== "underground") setSpaceMode("underground");
      await focusUnderground(floor);
      return window.__campusPrototype.getState();
    },
    openOutdoorCamera: (label) => {
      const item = sceneData.outdoor_cameras.cameras.find(
        (cameraItem) => cameraItem.display_label === label || cameraItem.weak_id === label,
      );
      if (!item) throw new Error(`未知或未定位的室外摄像机：${label}`);
      openVerifiedOutdoorCamera(item);
      return window.__campusPrototype.getState();
    },
  };
  animate();
}

canvas.addEventListener("pointermove", pointerMove);
canvas.addEventListener("pointerleave", () => {
  hoveredObject = null;
  hoverCard.hidden = true;
  if (floorHoverBuildingId && floorHoverBuildingId !== focusedId) {
    setFloorExploded(floorHoverBuildingId, false);
  }
  floorHoverBuildingId = null;
});

// 拖动判定：旋转/平移松手时不能算点击，否则转个视角就误开相机。
let pointerDownAt = null;
const DRAG_TOLERANCE_PX = 5;
canvas.addEventListener("pointerdown", (event) => {
  pointerDownAt = { x: event.clientX, y: event.clientY, button: event.button };
});
canvas.addEventListener("pointerup", (event) => {
  const start = pointerDownAt;
  pointerDownAt = null;
  if (!start || start.button !== 0) return;
  const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
  if (moved > DRAG_TOLERANCE_PX) return;
  pointerClick(event);
});

// 双击点位 = 该通道单画面剧场。第一次点击已经把它接入（重复点同一路会被
// assignCamera 去重成"选中"），所以这里只需把它提成 1 分屏。
canvas.addEventListener("dblclick", (event) => {
  const hit = hitTest(event);
  if (!hit || !CAMERA_PICK_KINDS.has(hit.userData?.kind)) return;
  const gb = hit.userData.cameraData?.gb;
  const idx = gb ? board.cells.findIndex((cam) => cam?.gb === gb) : -1;
  if (idx < 0) return;
  focusChannelSingle(board.cells[idx]);
});
let playbackResizeTimer = null;
window.addEventListener("resize", () => {
  // 剧场/展开宽度都是视口相关的，窗口一变就得按新视口重算。
  applyDockGeometry(dockWidthPx(board.dock));
  resize();
  // ★ 回放的原生悬浮窗按 DOM 锚点定位、且**不受 CSS 裁剪**：视口一变它就留在旧位置，
  //   画面糊到格子外面。拖宽(:1858)和切收纳态(:1871)都调了 rebuildPlaybackGeometry()，
  //   唯独 window resize 这条路漏了。
  //   实测（1280×800 → 1000×700，挂一路回放）：原生窗停在 [742,106,258,276]，
  //   容器已到 [582,106,198,210] —— 右移 160px、大出 60×66px。
  //   同一次测试里普通 DOM 子元素跟着容器走，所以**不是 CSS 问题**。
  applyAnimGate();          // 先关过渡再动几何，和 setDock(:1508) 一个道理
  clearTimeout(playbackResizeTimer);
  playbackResizeTimer = setTimeout(() => {
    // resize 会连发几十次，等停下来再重建一次。
    // 250ms 是刻意大于 .monitor-board 的 200ms 宽度过渡——短了会重建在过渡中间帧上，等于白重建。
    if (!board.busy) rebuildPlaybackGeometry();
  }, 250);
});
/* ★ 窗口"被移动"不触发任何事件，但原生回放窗会因此整体漂走。
 *
 * 原生窗的屏幕坐标 = DOM 锚点 × `scale` + `offset`，其中 `offset` 是
 * **浏览器内容区左上角在屏幕上的位置**，只在 `imosPlayer.init()` 时传一次
 * （见 `zip/playback_sdk.js` 的注释）。所以：
 *
 *   - 窗口 resize → 有 resize 事件 → 上面那段已经重建（2026-08-24 修）
 *   - 窗口**被拖动 / 最大化还原 / 换到另一块显示器 / 开关书签栏 / F11**
 *     → **一个事件都不触发**，`offset` 当场过期，所有回放窗按旧原点定位，
 *       整体平移一个"窗口移动量"，且**永远不会自己恢复**（除非刷新页面）
 *
 * 用户 2026-08-24 报的就是这个形态：四路回放整体偏到格子左上方、彼此还叠着。
 * 没有事件可监听，只能在**有回放窗在场时**轮询窗口位置。代价极小
 * （两次整数比较 / 500ms），而且只在回放模式且真有窗格时才跑。
 *
 * `devicePixelRatio` 一起看：换到不同 DPI 的显示器或改浏览器缩放时它会变，
 * 那会让 `scale` 也失效（`playback_sdk.js` 里 scale 变了会重调 `cssScale`，
 * 但那条依赖播放器**主动再发一次消息**，不保证一定发——这里兜一道底）。
 */
let playbackAnchorWatch = null;
let playbackAnchorLast = null;
let playbackAnchorTimer = null;

function playbackAnchorSnapshot() {
  return [window.screenX, window.screenY, Math.round(window.devicePixelRatio * 1000)];
}

function syncPlaybackAnchorWatch() {
  const needed = board.mode === "playback" && playbackCells.size > 0;
  if (needed && !playbackAnchorWatch) {
    playbackAnchorLast = playbackAnchorSnapshot();
    playbackAnchorWatch = window.setInterval(() => {
      const now = playbackAnchorSnapshot();
      if (!playbackAnchorLast || now.every((v, i) => v === playbackAnchorLast[i])) return;
      playbackAnchorLast = now;
      // 和 resize 那条一样：先关过渡，再防抖等窗口停下来，最后整体重建。
      applyAnimGate();
      clearTimeout(playbackAnchorTimer);
      playbackAnchorTimer = window.setTimeout(() => {
        if (!board.busy && playbackCells.size > 0) rebuildPlaybackGeometry();
      }, 260);
    }, 500);
  } else if (!needed && playbackAnchorWatch) {
    clearInterval(playbackAnchorWatch);
    clearTimeout(playbackAnchorTimer);
    playbackAnchorWatch = null;
    playbackAnchorLast = null;
  }
}

// 看板开合会改画布宽度，但不触发 window resize；直接观察 canvas 尺寸最可靠。
// setSize(..., false) 不写 style，所以不会自激成循环。
new ResizeObserver(resize).observe(canvas);
document.querySelector("#reset-view").addEventListener("click", clearFocus);
clearFocusButton.addEventListener("click", navigateBack);
spaceModeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setSpaceMode(button.dataset.spaceMode);
  });
});

boot().catch((error) => {
  console.error(error);
  loading.querySelector("p").textContent = `原型启动失败：${error.message}`;
  loading.querySelector(".loading-mark").style.animation = "none";
  loading.querySelector(".loading-mark").style.borderColor = "#ff8f8f";
});
