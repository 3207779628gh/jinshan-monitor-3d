import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";

// Throwaway UI prototype: three views of the same fresh authority-DWG scene,
// switchable with ?variant=A|B|C. No production viewer or old drawing artifact is used.

const DATA_URL = "../output/authority_4f_scene.json";
const VARIANTS = {
  A: {
    name: "监控定位",
    purpose: "监控定位视角",
    clear: 0x07111f,
    camera: [76, 58, 82],
    target: [0, 0.6, 0],
    wallOpacity: 0.56,
    ids: false,
    top: false,
  },
  B: {
    name: "空间总览",
    purpose: "俯视空间总览",
    clear: 0xe1eef9,
    camera: [0, 108, 0.01],
    target: [0, 0, 0],
    wallOpacity: 0.72,
    ids: false,
    top: true,
  },
  C: {
    name: "定位校核",
    purpose: "源数据与定位校核",
    clear: 0x090e16,
    camera: [84, 70, 70],
    target: [0, 0.7, 0],
    wallOpacity: 0.48,
    ids: true,
    top: false,
  },
};

const requestedVariant = new URLSearchParams(window.location.search)
  .get("variant")
  ?.toUpperCase();
const variantKey = VARIANTS[requestedVariant] ? requestedVariant : "A";
const variant = VARIANTS[variantKey];
document.body.dataset.variant = variantKey;
document.querySelector("#variant-label").textContent =
  `${variantKey} — ${variant.name}`;
document.querySelector("#variant-purpose").textContent = variant.purpose;

const app = document.querySelector("#app");
const viewport = document.querySelector("#viewport");
const canvas = document.querySelector("#scene-canvas");
const hoverTip = document.querySelector("#hover-tip");
const interactionHint = document.querySelector("#interaction-hint");
const fatal = document.querySelector("#fatal-error");
const wallReviewPanel = document.querySelector("#wall-review-panel");
const WALL_OVERRIDE_KEY = "authority-4f-wall-overrides/v1";
const UNIT_WALL_PLANE = new THREE.PlaneGeometry(1, 1);
const WALL_REVIEW_HIT_WIDTH_M = 0.72;
const WALL_REVIEW_HIT_MATERIAL = new THREE.MeshBasicMaterial({
  transparent: true,
  opacity: 0,
  side: THREE.DoubleSide,
  depthWrite: false,
  colorWrite: false,
});
const CAMERA_HIT_GEOMETRY = new THREE.CircleGeometry(0.62, 18);
const CAMERA_HIT_MATERIAL = new THREE.MeshBasicMaterial({
  transparent: true,
  opacity: 0,
  side: THREE.DoubleSide,
  depthWrite: false,
  colorWrite: false,
});

let sceneData;
let renderer;
let scene;
let camera;
let controls;
let wallsGroup;
let outerWallsMesh;
let innerWallsMesh;
let doorGroup;
let labelGroup;
let cameraGroup;
let cameraIdGroup;
let cameraTargets = [];
let wallTargets = [];
let wallRootsById = new Map();
let selectedRoot = null;
let selectedWallRoot = null;
let wallEditMode = false;
let panMode = false;
let quickDeleteWalls = true;
let wallOverrides = { schema: "authority-4f-wall-overrides/v1", excluded: [] };
let wallActionHistory = [];
let pointer = new THREE.Vector2();
let raycaster = new THREE.Raycaster();
let frameHandle = 0;
let worldRadius = 50;

function setFatal(error) {
  fatal.hidden = false;
  document.querySelector("#fatal-message").textContent =
    error instanceof Error ? error.message : String(error);
  document.querySelector("#load-status").textContent = "载入失败";
  app.setAttribute("aria-busy", "false");
}

function setMetrics(data) {
  const reviewRequiredDoors = data.door_review_candidates.length;
  document.querySelector("#metric-cameras").textContent = data.cameras.length;
  document.querySelector("#metric-labels").textContent = data.labels.length;
  document.querySelector("#metric-walls").textContent = data.walls.length;
  document.querySelector("#metric-doors").textContent = data.doors.length;
  document.querySelector("#metric-door-review").textContent =
    reviewRequiredDoors;
  document.querySelector("#qa-alignment").textContent =
    `${data.alignment.max_anchor_residual_mm.toExponential(1)} mm`;
  document.querySelector("#qa-inside").textContent =
    `${data.metrics.cameras_inside_footprint}/${data.metrics.cameras}`;
  document.querySelector("#load-status").textContent =
    `${data.cameras.length} 个点位 · CAD 定位完成`;
  document.querySelector(".scene-status").classList.add("is-ready");
}

function footprintShape(points) {
  const shape = new THREE.Shape();
  points.forEach((point, index) => {
    const [x, z] = point.scene;
    if (index === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  return shape;
}

function createFloor(data) {
  const shape = footprintShape(data.footprint.points);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: data.dimensions.floor_thickness_m,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({
    color: variantKey === "B" ? 0xdcecf8 : 0x162c46,
    roughness: 0.82,
    metalness: 0.03,
    transparent: true,
    opacity: variantKey === "B" ? 0.93 : 0.9,
    side: THREE.DoubleSide,
  });
  const floor = new THREE.Mesh(geometry, material);
  floor.position.y = -data.dimensions.floor_thickness_m;
  floor.receiveShadow = true;
  floor.name = "authority-floor";
  scene.add(floor);

  const outlinePoints = data.footprint.points.map(
    (point) => new THREE.Vector3(point.scene[0], 0.03, point.scene[1]),
  );
  outlinePoints.push(outlinePoints[0].clone());
  const outline = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(outlinePoints),
    new THREE.LineBasicMaterial({
      color: variantKey === "B" ? 0x246cc4 : 0x3d94ff,
      transparent: true,
      opacity: 0.9,
    }),
  );
  scene.add(outline);
}

function doorIntervalsForWall(wall, data) {
  const wallLength = Math.hypot(
    wall.scene_end[0] - wall.scene_start[0],
    wall.scene_end[1] - wall.scene_start[1],
  );
  const intervals = data.doors
    .filter((door) => door.wall_id === wall.id)
    .map((door) => {
      const center = door.along_wall_mm / 1000;
      const half = door.width_m / 2;
      return {
        start: Math.max(0, center - half),
        end: Math.min(wallLength, center + half),
        height: Math.min(door.height_m, data.dimensions.wall_height_m),
      };
    })
    .filter((interval) => interval.end - interval.start > 0.05)
    .sort((first, second) => first.start - second.start);

  const merged = [];
  intervals.forEach((interval) => {
    const previous = merged.at(-1);
    if (previous && interval.start <= previous.end + 0.03) {
      previous.end = Math.max(previous.end, interval.end);
      previous.height = Math.max(previous.height, interval.height);
    } else {
      merged.push({ ...interval });
    }
  });
  return merged;
}

function addWallPlanePiece(
  root,
  wall,
  start,
  end,
  yCenter,
  height,
  material,
) {
  const length = end - start;
  if (length <= 0.01 || height <= 0.01) return;
  const [x1, z1] = wall.scene_start;
  const [x2, z2] = wall.scene_end;
  const wallLength = Math.hypot(x2 - x1, z2 - z1);
  const ux = (x2 - x1) / wallLength;
  const uz = (z2 - z1) / wallLength;
  const midpoint = (start + end) / 2;
  const mesh = new THREE.Mesh(UNIT_WALL_PLANE, material);
  mesh.position.set(x1 + ux * midpoint, yCenter, z1 + uz * midpoint);
  mesh.rotation.y = -Math.atan2(uz, ux);
  mesh.scale.set(length, height, 1);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.wallRoot = root;
  mesh.userData.baseMaterial = material;
  root.add(mesh);
}

function addWallReviewHitTarget(root, wall, length) {
  const [x1, z1] = wall.scene_start;
  const [x2, z2] = wall.scene_end;
  const hitTarget = new THREE.Mesh(UNIT_WALL_PLANE, WALL_REVIEW_HIT_MATERIAL);
  hitTarget.name = `${wall.id}-review-hit`;
  hitTarget.position.set((x1 + x2) / 2, 0.035, (z1 + z2) / 2);
  hitTarget.rotation.order = "YXZ";
  hitTarget.rotation.x = -Math.PI / 2;
  hitTarget.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
  hitTarget.scale.set(length, WALL_REVIEW_HIT_WIDTH_M, 1);
  hitTarget.userData.wallRoot = root;
  hitTarget.userData.reviewHitTarget = true;
  root.add(hitTarget);
  wallTargets.push(hitTarget);
}

function makeWallRoot(wall, data, material) {
  const root = new THREE.Group();
  root.name = wall.id;
  root.userData = { wallData: wall };
  const length = Math.hypot(
    wall.scene_end[0] - wall.scene_start[0],
    wall.scene_end[1] - wall.scene_start[1],
  );
  const openings = doorIntervalsForWall(wall, data);
  let cursor = 0;
  openings.forEach((opening) => {
    addWallPlanePiece(
      root,
      wall,
      cursor,
      opening.start,
      data.dimensions.wall_height_m / 2,
      data.dimensions.wall_height_m,
      material,
    );
    const headerHeight = data.dimensions.wall_height_m - opening.height;
    addWallPlanePiece(
      root,
      wall,
      opening.start,
      opening.end,
      opening.height + headerHeight / 2,
      headerHeight,
      material,
    );
    cursor = Math.max(cursor, opening.end);
  });
  addWallPlanePiece(
    root,
    wall,
    cursor,
    length,
    data.dimensions.wall_height_m / 2,
    data.dimensions.wall_height_m,
    material,
  );
  addWallReviewHitTarget(root, wall, length);
  return root;
}

function createWalls(data) {
  const outerMaterial = new THREE.MeshStandardMaterial({
    color: variantKey === "C" ? 0x2a91ff : 0x438dff,
    roughness: 0.45,
    metalness: 0.08,
    transparent: true,
    opacity: Math.min(0.86, variant.wallOpacity + 0.15),
    side: THREE.DoubleSide,
  });
  const innerMaterial = new THREE.MeshStandardMaterial({
    color: variantKey === "C" ? 0x8aa9c7 : 0xa6bdd5,
    roughness: 0.72,
    metalness: 0.01,
    transparent: true,
    opacity: variant.wallOpacity,
    side: THREE.DoubleSide,
  });
  outerWallsMesh = new THREE.Group();
  outerWallsMesh.name = "authority-curtain-envelope-single-planes";
  innerWallsMesh = new THREE.Group();
  innerWallsMesh.name = "authority-inner-walls-single-planes";
  wallTargets = [];
  wallRootsById = new Map();

  data.walls.forEach((wall) => {
    const root = makeWallRoot(
      wall,
      data,
      wall.outer ? outerMaterial : innerMaterial,
    );
    (wall.outer ? outerWallsMesh : innerWallsMesh).add(root);
    wallRootsById.set(wall.id, root);
  });
  wallsGroup = new THREE.Group();
  wallsGroup.name = "walls-2.8m-single-plane";
  wallsGroup.add(outerWallsMesh, innerWallsMesh);
  scene.add(wallsGroup);
  applyWallOverrides();
}

function createDoors(data) {
  doorGroup = new THREE.Group();
  doorGroup.name = "authority-cad-verified-doors-and-review";
  const verifiedGroup = new THREE.Group();
  verifiedGroup.name = "cad-verified-closed-doors";
  const cadVerifiedMaterial = new THREE.MeshStandardMaterial({
    color: variantKey === "B" ? 0xb56b13 : 0xffb84d,
    emissive: variantKey === "B" ? 0x2c1200 : 0x4a2200,
    emissiveIntensity: 0.28,
    roughness: 0.58,
    metalness: 0.04,
    transparent: true,
    opacity: variantKey === "B" ? 0.82 : 0.9,
    side: THREE.DoubleSide,
  });
  data.doors
    .filter((door) => door.state === "closed")
    .forEach((door) => {
      const [x1, z1] = door.scene_start;
      const [x2, z2] = door.scene_end;
      const dx = x2 - x1;
      const dz = z2 - z1;
      const length = Math.hypot(dx, dz);
      const nx = -dz / length;
      const nz = dx / length;
      const panel = new THREE.Mesh(UNIT_WALL_PLANE, cadVerifiedMaterial);
      panel.name = door.id;
      panel.position.set(
        (x1 + x2) / 2 + nx * 0.018,
        door.height_m / 2,
        (z1 + z2) / 2 + nz * 0.018,
      );
      panel.rotation.y = -Math.atan2(dz, dx);
      panel.scale.set(length, door.height_m, 1);
      panel.userData = { doorData: door };
      verifiedGroup.add(panel);
    });
  doorGroup.add(verifiedGroup);
  createDoorReviewCandidates(data, doorGroup);
  scene.add(doorGroup);
}

function createDoorReviewCandidates(data, parent) {
  const reviewGroup = new THREE.Group();
  reviewGroup.name = "door-review-candidates-no-wall-cut";
  const markerMaterial = new THREE.MeshBasicMaterial({
    color: 0xe11d48,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const lineMaterial = new THREE.LineBasicMaterial({
    color: 0xff1744,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });
  data.door_review_candidates.forEach((candidate) => {
    const [x, z] = candidate.scene;
    const root = new THREE.Group();
    root.name = candidate.id;
    root.position.set(x, 0.075, z);
    root.userData = { doorReviewCandidate: candidate };

    const marker = new THREE.Mesh(
      new THREE.RingGeometry(0.22, 0.38, 24),
      markerMaterial,
    );
    marker.rotation.x = -Math.PI / 2;
    root.add(marker);

    const cross = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-0.48, 0.01, 0),
        new THREE.Vector3(0.48, 0.01, 0),
        new THREE.Vector3(0, 0.01, -0.48),
        new THREE.Vector3(0, 0.01, 0.48),
      ]),
      lineMaterial,
    );
    root.add(cross);
    reviewGroup.add(root);
  });
  parent.add(reviewGroup);
  return reviewGroup;
}

function normalizeWallOverrides(raw) {
  if (!raw || raw.schema !== "authority-4f-wall-overrides/v1") {
    return { schema: "authority-4f-wall-overrides/v1", excluded: [] };
  }
  const excluded = Array.isArray(raw.excluded)
    ? raw.excluded.filter((record) => typeof record?.wall_id === "string")
    : [];
  return { schema: raw.schema, excluded };
}

function loadWallOverrides() {
  try {
    wallOverrides = normalizeWallOverrides(
      JSON.parse(localStorage.getItem(WALL_OVERRIDE_KEY) || "null"),
    );
  } catch {
    wallOverrides = { schema: "authority-4f-wall-overrides/v1", excluded: [] };
  }
}

function saveWallOverrides() {
  localStorage.setItem(WALL_OVERRIDE_KEY, JSON.stringify(wallOverrides));
}

function updateWallReviewUI() {
  const unresolved = wallOverrides.excluded.filter(
    (record) => !wallRootsById.has(record.wall_id),
  );
  document.querySelector("#excluded-wall-count").textContent =
    wallOverrides.excluded.length;
  document.querySelector("#unresolved-wall-count").textContent =
    unresolved.length;
  document.querySelector("#wall-edit-count").textContent =
    wallOverrides.excluded.length;
  document.querySelector("#undo-wall-action").disabled =
    wallActionHistory.length === 0;

  const list = document.querySelector("#excluded-wall-list");
  list.replaceChildren();
  wallOverrides.excluded.forEach((record) => {
    const row = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = record.wall_id;
    const restore = document.createElement("button");
    restore.type = "button";
    restore.textContent = "恢复";
    restore.addEventListener("click", () => restoreWall(record.wall_id));
    row.append(label, restore);
    list.append(row);
  });
}

function applyWallOverrides() {
  const excludedIds = new Set(
    wallOverrides.excluded.map((record) => record.wall_id),
  );
  wallRootsById.forEach((root, id) => {
    root.visible = !excludedIds.has(id);
  });
  updateWallReviewUI();
  syncInteractionDiagnostics();
}

function setWallHighlight(root, active) {
  root?.traverse((object) => {
    if (!object.isMesh || !object.userData.baseMaterial) return;
    if (!object.userData.highlightMaterial) {
      object.userData.highlightMaterial = new THREE.MeshBasicMaterial({
        color: 0xff6474,
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthTest: false,
      });
    }
    object.material = active
      ? object.userData.highlightMaterial
      : object.userData.baseMaterial;
    object.renderOrder = active ? 20 : 0;
  });
}

function clearWallSelection() {
  setWallHighlight(selectedWallRoot, false);
  selectedWallRoot = null;
  document.querySelector("#wall-review-empty").hidden = false;
  document.querySelector("#wall-review-data").hidden = true;
}

function selectWall(root) {
  if (!root?.userData?.wallData || !root.visible) return;
  setWallHighlight(selectedWallRoot, false);
  selectedWallRoot = root;
  setWallHighlight(root, true);
  const wall = root.userData.wallData;
  const length = Math.hypot(
    wall.scene_end[0] - wall.scene_start[0],
    wall.scene_end[1] - wall.scene_start[1],
  );
  document.querySelector("#wall-review-empty").hidden = true;
  document.querySelector("#wall-review-data").hidden = false;
  document.querySelector("#review-wall-id").textContent = wall.id;
  document.querySelector("#review-wall-source").textContent = wall.source_layer;
  document.querySelector("#review-wall-method").textContent = wall.method;
  document.querySelector("#review-wall-length").textContent =
    `${length.toFixed(2)} m`;
  document.querySelector("#review-wall-type").textContent = wall.outer
    ? "外轮廓 / 幕墙轴"
    : "室内墙轴";
}

function exclusionRecord(root) {
  const wall = root.userData.wallData;
  return {
    wall_id: wall.id,
    source_layer: wall.source_layer,
    method: wall.method,
    outer: Boolean(wall.outer),
    geometry_mm: [
      wall.x1_mm,
      wall.y1_mm,
      wall.x2_mm,
      wall.y2_mm,
    ],
    excluded_at: new Date().toISOString(),
    reason: "operator_review",
  };
}

function excludeSelectedWall() {
  if (!selectedWallRoot) return false;
  const record = exclusionRecord(selectedWallRoot);
  if (wallOverrides.excluded.some((item) => item.wall_id === record.wall_id)) {
    return false;
  }
  wallOverrides.excluded.push(record);
  wallActionHistory.push({ type: "exclude", records: [record] });
  saveWallOverrides();
  clearWallSelection();
  applyWallOverrides();
  return true;
}

function restoreWall(wallId, recordHistory = true) {
  const records = wallOverrides.excluded.filter(
    (record) => record.wall_id === wallId,
  );
  if (!records.length) return false;
  wallOverrides.excluded = wallOverrides.excluded.filter(
    (record) => record.wall_id !== wallId,
  );
  if (recordHistory) {
    wallActionHistory.push({ type: "restore", records });
  }
  saveWallOverrides();
  applyWallOverrides();
  return true;
}

function restoreAllWalls() {
  if (!wallOverrides.excluded.length) return false;
  const records = wallOverrides.excluded.map((record) => ({ ...record }));
  wallOverrides.excluded = [];
  wallActionHistory.push({ type: "restore", records });
  saveWallOverrides();
  clearWallSelection();
  applyWallOverrides();
  return true;
}

function undoWallAction() {
  const action = wallActionHistory.pop();
  if (!action) return false;
  if (action.type === "exclude") {
    const ids = new Set(action.records.map((record) => record.wall_id));
    wallOverrides.excluded = wallOverrides.excluded.filter(
      (record) => !ids.has(record.wall_id),
    );
  } else {
    const existing = new Set(
      wallOverrides.excluded.map((record) => record.wall_id),
    );
    action.records.forEach((record) => {
      if (!existing.has(record.wall_id)) wallOverrides.excluded.push(record);
    });
  }
  saveWallOverrides();
  clearWallSelection();
  applyWallOverrides();
  return true;
}

function exportWallOverrides() {
  const payload = {
    ...wallOverrides,
    scene_schema: sceneData.schema,
    building: sceneData.building,
    exported_at: new Date().toISOString(),
    note: "Non-destructive review overrides; source CAD and scene JSON unchanged.",
  };
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "T1_4F_wall_review_overrides.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function syncInteractionDiagnostics() {
  canvas.dataset.interactionMode = wallEditMode
    ? "wall-delete"
    : panMode
      ? "pan"
      : "orbit";
  if (!camera || !controls) return;
  canvas.dataset.cameraPosition = camera.position
    .toArray()
    .map((value) => value.toFixed(5))
    .join(",");
  canvas.dataset.cameraTarget = controls.target
    .toArray()
    .map((value) => value.toFixed(5))
    .join(",");
  delete canvas.dataset.qaWallId;
  delete canvas.dataset.qaWallPoint;
  const rect = canvas.getBoundingClientRect();
  camera.updateMatrixWorld();
  const projectedWallCandidates = [];
  for (const root of wallRootsById.values()) {
    if (!root.visible) continue;
    const wall = root.userData.wallData;
    const point = new THREE.Vector3(
      (wall.scene_start[0] + wall.scene_end[0]) / 2,
      0.035,
      (wall.scene_start[1] + wall.scene_end[1]) / 2,
    ).project(camera);
    if (
      point.z < -1 ||
      point.z > 1 ||
      Math.abs(point.x) > 0.86 ||
      Math.abs(point.y) > 0.82
    ) {
      continue;
    }
    projectedWallCandidates.push({
      id: wall.id,
      x: rect.left + ((point.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - point.y) / 2) * rect.height,
      centerDistance: Math.hypot(point.x, point.y),
    });
  }
  projectedWallCandidates.sort(
    (first, second) =>
      first.centerDistance - second.centerDistance ||
      first.id.localeCompare(second.id),
  );
  const qaWall = projectedWallCandidates[0];
  if (qaWall) {
    canvas.dataset.qaWallId = qaWall.id;
    canvas.dataset.qaWallPoint = [qaWall.x, qaWall.y]
      .map((value) => value.toFixed(2))
      .join(",");
  }
}

function updateInteractionHint() {
  if (wallEditMode) {
    interactionHint.textContent = quickDeleteWalls
      ? "删墙模式：单击墙体立即删除 · 可撤销 · Esc 退出"
      : "墙体审查：单击选中，再确认删除 · Esc 退出";
    interactionHint.hidden = false;
    syncInteractionDiagnostics();
    return;
  }
  if (panMode) {
    interactionHint.textContent = "平移模式：按住左键拖动画面 · Esc 退出";
    interactionHint.hidden = false;
    syncInteractionDiagnostics();
    return;
  }
  interactionHint.hidden = true;
  syncInteractionDiagnostics();
}

function setPanMode(active) {
  const next = Boolean(active);
  if (next && wallEditMode) setWallEditMode(false);
  panMode = next;
  document.body.classList.toggle("pan-mode", panMode);
  document
    .querySelector("#pan-mode-toggle")
    .classList.toggle("is-active", panMode);
  if (controls) {
    controls.enabled = !wallEditMode;
    controls.mouseButtons.LEFT = panMode
      ? THREE.MOUSE.PAN
      : THREE.MOUSE.ROTATE;
    controls.touches.ONE = panMode ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  }
  hoverTip.style.display = "none";
  updateInteractionHint();
}

function setWallEditMode(active) {
  if (active && panMode) setPanMode(false);
  wallEditMode = Boolean(active);
  wallReviewPanel.hidden = !wallEditMode;
  document.body.classList.toggle("wall-edit-mode", wallEditMode);
  document
    .querySelector("#wall-edit-toggle")
    .classList.toggle("is-active", wallEditMode);
  if (wallEditMode) {
    wallsGroup.visible = true;
    if (controls) controls.enabled = false;
    document
      .querySelector('[data-toggle="walls"]')
      .classList.add("is-active");
  } else {
    if (controls) controls.enabled = true;
    clearWallSelection();
  }
  hoverTip.style.display = "none";
  updateInteractionHint();
  updateWallReviewUI();
}

function roundedRect(context, x, y, width, height, radius) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.fill();
  context.stroke();
}

function makePlaqueTexture(text) {
  const textLength = [...text].length;
  const width = Math.max(420, Math.min(1080, 150 + textLength * 92));
  const height = 180;
  const plate = document.createElement("canvas");
  plate.width = width;
  plate.height = height;
  const context = plate.getContext("2d");
  context.fillStyle =
    variantKey === "B" ? "rgba(255,255,255,.96)" : "rgba(224,240,255,.92)";
  context.strokeStyle =
    variantKey === "B" ? "rgba(54,107,164,.45)" : "rgba(55,143,230,.55)";
  context.lineWidth = 5;
  roundedRect(context, 5, 5, width - 10, height - 10, 28);
  context.fillStyle = variantKey === "B" ? "#285175" : "#2c5d88";
  context.font =
    '800 88px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, width / 2, height / 2 + 2);
  const texture = new THREE.CanvasTexture(plate);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return { texture, aspect: width / height };
}

function createRoomPlaques(data) {
  labelGroup = new THREE.Group();
  labelGroup.name = "cad-room-labels-low-relief";
  data.labels.forEach((label) => {
    const { texture, aspect } = makePlaqueTexture(label.text);
    // Whole-floor viewing needs names to remain readable without turning them into
    // screen-space annotations. Keep them as shallow floor plaques, but make the
    // physical plate large enough to survive the 70 m building overview.
    const width = Math.min(8.5, Math.max(3.4, 0.92 * [...label.text].length));
    const depth = Math.max(1.15, width / aspect);
    const plaqueGroup = new THREE.Group();
    plaqueGroup.position.set(label.scene[0], 0.055, label.scene[1]);
    plaqueGroup.rotation.y = label.rotation_rad || 0;
    plaqueGroup.userData = { label };

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(width, 0.045, depth),
      new THREE.MeshStandardMaterial({
        color: variantKey === "B" ? 0xf4f9fe : 0xbcd5ed,
        roughness: 0.72,
        metalness: 0.02,
        transparent: true,
        opacity: 0.72,
      }),
    );
    base.position.y = 0.012;
    plaqueGroup.add(base);

    const textPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(width * 0.96, depth * 0.9),
      new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    textPlane.rotation.x = -Math.PI / 2;
    textPlane.position.y = 0.048;
    textPlane.renderOrder = 3;
    plaqueGroup.add(textPlane);
    labelGroup.add(plaqueGroup);
  });
  scene.add(labelGroup);
}

function makeIdSprite(text) {
  const plate = document.createElement("canvas");
  plate.width = 420;
  plate.height = 112;
  const context = plate.getContext("2d");
  context.fillStyle = "rgba(4,18,30,.88)";
  context.strokeStyle = "rgba(61,220,172,.8)";
  context.lineWidth = 4;
  roundedRect(context, 5, 5, 410, 102, 22);
  context.fillStyle = "#eafff8";
  context.font = '700 43px "Microsoft YaHei UI", sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, 210, 58);
  const texture = new THREE.CanvasTexture(plate);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(2.5, 0.67, 1);
  return sprite;
}

function cameraColor(cameraData) {
  if (cameraData.symbol_type.includes("预留")) return 0xffca68;
  if (cameraData.symbol_type.includes("枪")) return 0x53d5ff;
  return 0x22d69a;
}

function createCameras(data) {
  cameraGroup = new THREE.Group();
  cameraGroup.name = "authority-cad-cameras";
  cameraIdGroup = new THREE.Group();
  cameraIdGroup.name = "camera-id-labels";
  cameraIdGroup.visible = variant.ids;
  cameraTargets = [];

  data.cameras.forEach((cameraData) => {
    const color = cameraColor(cameraData);
    const root = new THREE.Group();
    root.name = cameraData.id;
    root.position.set(cameraData.scene[0], 0.12, cameraData.scene[1]);
    root.rotation.y = cameraData.rotation_rad || 0;
    root.userData = { cameraData, baseScale: 1 };

    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.23, 0.23, 0.15, 18),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.45,
        roughness: 0.35,
        metalness: 0.16,
      }),
    );
    base.userData.cameraRoot = root;
    base.castShadow = true;
    root.add(base);
    cameraTargets.push(base);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.34, 0.035, 8, 24),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.8,
      }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.04;
    ring.userData.cameraRoot = root;
    root.add(ring);
    cameraTargets.push(ring);

    const direction = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 0.5, 4),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.24,
        roughness: 0.45,
      }),
    );
    direction.rotation.z = -Math.PI / 2;
    direction.position.set(0.43, 0.02, 0);
    direction.userData.cameraRoot = root;
    root.add(direction);
    cameraTargets.push(direction);

    const hitTarget = new THREE.Mesh(
      CAMERA_HIT_GEOMETRY,
      CAMERA_HIT_MATERIAL,
    );
    hitTarget.name = `${cameraData.id}-click-hit`;
    hitTarget.rotation.x = -Math.PI / 2;
    hitTarget.position.y = -0.02;
    hitTarget.userData.cameraRoot = root;
    root.add(hitTarget);
    cameraTargets.push(hitTarget);

    cameraGroup.add(root);

    const sprite = makeIdSprite(cameraData.id);
    sprite.position.set(cameraData.scene[0], 0.88, cameraData.scene[1]);
    sprite.userData.cameraRoot = root;
    cameraIdGroup.add(sprite);
  });
  scene.add(cameraGroup, cameraIdGroup);
}

function createEnvironment(data) {
  const footprint = data.footprint.points.map((point) => point.scene);
  const maxRadius = Math.max(
    ...footprint.map(([x, z]) => Math.hypot(x, z)),
  );
  worldRadius = Math.max(45, maxRadius);
  const grid = new THREE.GridHelper(
    Math.ceil(worldRadius * 2.35),
    28,
    variantKey === "B" ? 0x7da4ca : 0x1e496d,
    variantKey === "B" ? 0xa6c3dd : 0x15314b,
  );
  grid.position.y = -data.dimensions.floor_thickness_m - 0.005;
  grid.material.transparent = true;
  grid.material.opacity = variantKey === "B" ? 0.24 : 0.33;
  scene.add(grid);

  scene.add(new THREE.HemisphereLight(0xd9efff, 0x07121f, 1.3));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-35, 52, 24);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -55;
  key.shadow.camera.right = 55;
  key.shadow.camera.top = 55;
  key.shadow.camera.bottom = -55;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x5ab8ff, 0.8);
  rim.position.set(35, 18, -30);
  scene.add(rim);
}

function setCameraView(kind, selectedCamera = null) {
  document
    .querySelectorAll("[data-view]")
    .forEach((button) =>
      button.classList.toggle("is-active", button.dataset.view === kind),
    );
  if (kind === "top") {
    camera.position.set(0, worldRadius * 2.25, 0.01);
    controls.target.set(0, 0, 0);
  } else if (kind === "focus" && selectedCamera) {
    const [x, z] = selectedCamera.scene;
    camera.position.set(x + 10, 13, z + 12);
    controls.target.set(x, 0.4, z);
  } else {
    camera.position.set(...variant.camera);
    controls.target.set(...variant.target);
  }
  controls.update();
}

function selectCamera(root) {
  if (!root?.userData?.cameraData) return;
  if (selectedRoot) selectedRoot.scale.setScalar(1);
  selectedRoot = root;
  selectedRoot.scale.setScalar(1.65);
  const data = root.userData.cameraData;
  document.querySelector("#inspector-empty").hidden = true;
  const inspectorData = document.querySelector("#inspector-data");
  inspectorData.hidden = false;
  document.querySelector("#selected-id").textContent = data.id;
  document.querySelector("#selected-type").textContent = data.symbol_type;
  document.querySelector("#selected-x").textContent =
    `${data.x_mm.toFixed(1)} mm`;
  document.querySelector("#selected-y").textContent =
    `${data.y_mm.toFixed(1)} mm`;
  document.querySelector("#selected-distance").textContent =
    `${data.label_to_symbol_distance_mm.toFixed(1)} mm`;
  document.querySelector("#selected-state").textContent =
    data.gb ? "已绑定" : "未绑定 · 灰态";
  setCameraView("focus", data);
}

function clearSelection() {
  if (selectedRoot) selectedRoot.scale.setScalar(1);
  selectedRoot = null;
  document.querySelector("#inspector-empty").hidden = false;
  document.querySelector("#inspector-data").hidden = true;
  setCameraView(variant.top ? "top" : "iso");
}

function rootFromIntersection(object) {
  let current = object;
  while (current) {
    if (current.userData?.cameraRoot) return current.userData.cameraRoot;
    if (current.userData?.cameraData) return current;
    current = current.parent;
  }
  return null;
}

function wallRootFromIntersection(object) {
  let current = object;
  while (current) {
    if (current.userData?.wallRoot) return current.userData.wallRoot;
    if (current.userData?.wallData) return current;
    current = current.parent;
  }
  return null;
}

function intersectionsAt(event, targets) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObjects(targets, false);
}

function bindPointerInteractions() {
  canvas.addEventListener("pointermove", (event) => {
    if (panMode) {
      canvas.style.cursor = "move";
      hoverTip.style.display = "none";
      return;
    }
    const targets = wallEditMode
      ? wallTargets.filter((target) => target.parent?.visible)
      : cameraTargets;
    const hit = intersectionsAt(event, targets)[0];
    const root = hit
      ? wallEditMode
        ? wallRootFromIntersection(hit.object)
        : rootFromIntersection(hit.object)
      : null;
    canvas.style.cursor = root
      ? wallEditMode
        ? "crosshair"
        : "pointer"
      : wallEditMode
        ? "crosshair"
        : "grab";
    if (!root) {
      hoverTip.style.display = "none";
      return;
    }
    const data = wallEditMode
      ? root.userData.wallData
      : root.userData.cameraData;
    hoverTip.textContent = wallEditMode
      ? `${data.id} · ${data.outer ? "外轮廓" : "室内墙"}`
      : `${data.id} · ${data.symbol_type}`;
    hoverTip.style.left = `${event.clientX - canvas.getBoundingClientRect().left}px`;
    hoverTip.style.top = `${event.clientY - canvas.getBoundingClientRect().top}px`;
    hoverTip.style.display = "block";
  });
  canvas.addEventListener("pointerleave", () => {
    hoverTip.style.display = "none";
  });
  canvas.addEventListener("click", (event) => {
    if (panMode) return;
    if (wallEditMode) {
      const targets = wallTargets.filter((target) => target.parent?.visible);
      const hit = intersectionsAt(event, targets)[0];
      const root = hit ? wallRootFromIntersection(hit.object) : null;
      if (root) {
        selectWall(root);
        if (quickDeleteWalls) excludeSelectedWall();
      }
      return;
    }
    const hit = intersectionsAt(event, cameraTargets)[0];
    const root = hit ? rootFromIntersection(hit.object) : null;
    if (root) selectCamera(root);
  });
}

function bindToolbar() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.view === "focus") {
        setCameraView("iso");
      } else {
        setCameraView(button.dataset.view);
      }
    });
  });
  const toggleTargets = {
    walls: () => wallsGroup,
    doors: () => doorGroup,
    labels: () => labelGroup,
    cameras: () => cameraGroup,
    cameraIds: () => cameraIdGroup,
  };
  document.querySelectorAll("[data-toggle]").forEach((button) => {
    if (button.dataset.toggle === "cameraIds" && variant.ids) {
      button.classList.add("is-active");
    }
    button.addEventListener("click", () => {
      if (button.dataset.toggle === "walls" && wallEditMode) {
        setWallEditMode(false);
      }
      const target = toggleTargets[button.dataset.toggle]();
      target.visible = !target.visible;
      button.classList.toggle("is-active", target.visible);
    });
  });
  document
    .querySelector("#return-overview")
    .addEventListener("click", clearSelection);
  document
    .querySelector("#wall-edit-toggle")
    .addEventListener("click", () => setWallEditMode(!wallEditMode));
  document
    .querySelector("#pan-mode-toggle")
    .addEventListener("click", () => setPanMode(!panMode));
  document
    .querySelector("#wall-review-close")
    .addEventListener("click", () => setWallEditMode(false));
  document
    .querySelector("#exclude-selected-wall")
    .addEventListener("click", excludeSelectedWall);
  document
    .querySelector("#undo-wall-action")
    .addEventListener("click", undoWallAction);
  document
    .querySelector("#restore-all-walls")
    .addEventListener("click", restoreAllWalls);
  document
    .querySelector("#export-wall-overrides")
    .addEventListener("click", exportWallOverrides);
  document
    .querySelector("#quick-delete-walls")
    .addEventListener("change", (event) => {
      quickDeleteWalls = Boolean(event.currentTarget.checked);
      clearWallSelection();
      updateInteractionHint();
    });
  window.addEventListener("keydown", (event) => {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement ||
      event.target?.isContentEditable
    ) {
      return;
    }
    if (event.key === "Delete" && wallEditMode) {
      event.preventDefault();
      excludeSelectedWall();
    }
    if (
      wallEditMode &&
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === "z"
    ) {
      event.preventDefault();
      undoWallAction();
    }
    if (event.key === "Escape") {
      if (wallEditMode) setWallEditMode(false);
      if (panMode) setPanMode(false);
    }
  });
}

function bindVariantSwitcher() {
  const keys = Object.keys(VARIANTS);
  const cycle = (step) => {
    const current = keys.indexOf(variantKey);
    const next = keys[(current + step + keys.length) % keys.length];
    const url = new URL(window.location.href);
    url.searchParams.set("variant", next);
    window.location.replace(url);
  };
  document
    .querySelector("#variant-prev")
    .addEventListener("click", () => cycle(-1));
  document
    .querySelector("#variant-next")
    .addEventListener("click", () => cycle(1));
  window.addEventListener("keydown", (event) => {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement ||
      event.target?.isContentEditable
    ) {
      return;
    }
    if (event.key === "ArrowLeft") cycle(-1);
    if (event.key === "ArrowRight") cycle(1);
  });
}

function resizeRenderer() {
  if (!renderer || !camera) return;
  const { width, height } = viewport.getBoundingClientRect();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(Math.max(1, width), Math.max(1, height), false);
  camera.aspect = Math.max(1, width) / Math.max(1, height);
  camera.updateProjectionMatrix();
}

function animate() {
  frameHandle = requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

async function boot() {
  sceneData = await fetch(DATA_URL, { cache: "no-store" }).then((response) => {
    if (!response.ok) throw new Error(`场景 JSON 请求失败：HTTP ${response.status}`);
    return response.json();
  });
  if (
    sceneData.schema !== "authority-4f-scene/v3" ||
    sceneData.prohibited_inputs?.used !== false ||
    sceneData.cameras.length !== 73 ||
    !Array.isArray(sceneData.doors) ||
    !Array.isArray(sceneData.door_review_candidates)
  ) {
    throw new Error("权威数据合同未通过，已停止渲染。");
  }

  loadWallOverrides();
  setMetrics(sceneData);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(variant.clear);
  scene.fog = new THREE.Fog(variant.clear, 110, 205);
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = variantKey === "B" ? 1.05 : 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  camera = new THREE.PerspectiveCamera(38, 1, 0.1, 350);
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.maxPolarAngle = Math.PI / 2.01;
  controls.minDistance = 12;
  controls.maxDistance = 180;
  controls.screenSpacePanning = true;
  controls.addEventListener("change", syncInteractionDiagnostics);

  createEnvironment(sceneData);
  createFloor(sceneData);
  createWalls(sceneData);
  createDoors(sceneData);
  createRoomPlaques(sceneData);
  createCameras(sceneData);
  setCameraView(variant.top ? "top" : "iso");
  bindPointerInteractions();
  bindToolbar();
  bindVariantSwitcher();
  resizeRenderer();
  new ResizeObserver(resizeRenderer).observe(viewport);
  animate();
  app.setAttribute("aria-busy", "false");

  window.__authority4f = {
    schema: sceneData.schema,
    sources: sceneData.authority_sources,
    counts: {
      walls: sceneData.walls.length,
      doors: sceneData.doors.length,
      doorsReviewRequired: sceneData.door_review_candidates.length,
      labels: sceneData.labels.length,
      cameras: sceneData.cameras.length,
    },
    dimensions: sceneData.dimensions,
    alignment: sceneData.alignment,
    camerasInside: sceneData.metrics.cameras_inside_footprint,
    variant: variantKey,
    selectCamera: (id) => {
      const root = cameraGroup.children.find(
        (child) => child.userData.cameraData?.id === id,
      );
      if (root) selectCamera(root);
      return Boolean(root);
    },
    wallReview: {
      setEditMode: setWallEditMode,
      selectWall: (id) => {
        const root = wallRootsById.get(id);
        if (!root || !root.visible) return false;
        setWallEditMode(true);
        selectWall(root);
        return true;
      },
      excludeWall: (id) => {
        const root = wallRootsById.get(id);
        if (!root || !root.visible) return false;
        setWallEditMode(true);
        selectWall(root);
        return excludeSelectedWall();
      },
      restoreWall,
      restoreAll: restoreAllWalls,
      undo: undoWallAction,
      getState: () => JSON.parse(JSON.stringify(wallOverrides)),
      setQuickDelete: (active) => {
        quickDeleteWalls = Boolean(active);
        document.querySelector("#quick-delete-walls").checked =
          quickDeleteWalls;
        updateInteractionHint();
        return quickDeleteWalls;
      },
    },
    interaction: {
      setPanMode,
      getState: () => ({
        panMode,
        wallEditMode,
        quickDeleteWalls,
        camera: camera.position.toArray(),
        target: controls.target.toArray(),
      }),
    },
    setView: setCameraView,
  };
}

window.addEventListener("beforeunload", () => cancelAnimationFrame(frameHandle));
boot().catch(setFatal);
