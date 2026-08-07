import * as THREE from "../../4f-authority-rebuild/viewer/vendor/three.module.js";
import { OrbitControls } from "../../4f-authority-rebuild/viewer/vendor/OrbitControls.js";

const VIEW_CONFIG = {
  rotate: true,
  groundOpacity: 0.12,
  buildingScaleY: 0.8,
  surface: {
    camera: [180, 520, 210],
    target: [45, 0, 0],
    orthoSpan: 440,
  },
  underground: {
    camera: [150, 470, 185],
    target: [0, -10, 12],
    orthoSpan: 430,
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
const detailDescription = document.querySelector("#detail-description");
const floorActions = document.querySelector("#floor-actions");
const clearFocusButton = document.querySelector("#clear-focus");
const sceneSummary = document.querySelector("#scene-summary");
const spaceModeButtons = document.querySelectorAll("[data-space-mode]");
const hoverCard = document.querySelector("#hover-card");
const toast = document.querySelector("#toast");
const loading = document.querySelector("#loading");

let sceneData;
let spaceMode = "surface";
let viewMode = "campus";
let focusedId = null;
let activeFloor = null;
let hoveredObject = null;
let t1Hover = false;
let lastCameraRequest = null;
let toastTimer = 0;
let desiredCameraPosition = new THREE.Vector3();
let desiredTarget = new THREE.Vector3();
let desiredZoom = 1;

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2(4, 4);
const pickables = [];
const buildingGroups = new Map();
const undergroundGroups = new Map();
const t1FloorMeshes = [];
const floorSceneCache = new Map();
const floorDetailGroups = new Map();

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x07111e, 0.0013);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const camera = new THREE.OrthographicCamera(-200, 200, 120, -120, 0.1, 1500);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.screenSpacePanning = true;
controls.minZoom = 0.55;
controls.maxZoom = 4.6;
controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
controls.touches.ONE = THREE.TOUCH.ROTATE;
controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;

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

function outdoorCameraMarker(item) {
  const group = new THREE.Group();
  group.position.set(item.scene[0], 0.16, item.scene[1]);
  group.rotation.y = THREE.MathUtils.degToRad(-item.rotation_deg);

  const color = 0x39e2b5;
  const material = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.5,
    roughness: 0.38,
    transparent: true,
    opacity: 0.94,
  });
  material.userData.baseOpacity = 0.94;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.75, 10), material);
  head.rotation.x = Math.PI / 2;
  head.position.set(0, 0.82, -0.35);
  head.castShadow = true;
  registerPickable(head, { kind: "outdoor-camera", cameraData: item });
  group.add(head);

  const ringMaterial = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  ringMaterial.userData.baseOpacity = 0.42;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1.02, 20), ringMaterial);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.05;
  ring.raycast = () => {};
  group.add(ring);
  return group;
}

function addOutdoorCameras(contract) {
  contract.cameras.forEach((item) => {
    outdoorCameraRoot.add(outdoorCameraMarker(item));
  });
}

function updateSiteDetailLod() {
  const nearFactor = THREE.MathUtils.smoothstep(camera.zoom, 0.75, 2.35);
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

function openVerifiedOutdoorCamera(item) {
  if (!item?.verified) return;
  lastCameraRequest = {
    id: item.weak_id || item.place,
    label: item.display_label,
    place: item.place,
    gb: item.gb,
    type: item.type,
    requestedAt: new Date().toISOString(),
  };
  window.dispatchEvent(
    new CustomEvent("campus:open-camera", { detail: { ...lastCameraRequest } }),
  );
  if (window.parent !== window) {
    window.parent.postMessage(
      { type: "campus:open-camera", camera: { ...lastCameraRequest } },
      "*",
    );
  }
  pageHeading.textContent = `室外摄像机 · ${item.display_label}`;
  detailTitle.textContent = item.display_label;
  detailDescription.textContent = `${item.place}。身份来自摄像机台账，位置与方向来自室外安防 CAD；已向正式媒体适配层发出打开请求。`;
  floorActions.hidden = true;
  floorActions.replaceChildren();
  clearFocusButton.hidden = false;
  clearFocusButton.textContent = "返回园区";
  showToast(`${item.display_label} 已请求媒体适配层`);
}

function addBuilding(building) {
  const group = new THREE.Group();
  group.name = building.id;
  group.userData = { kind: "building-group", building };
  const center = centroid(building.scene_polygon_m);

  if (building.id === "B1") {
    const floorHeight = building.height_m / 5;
    sceneData.t1_floors.forEach((floor, index) => {
      const mesh = extrudedMesh(
        building.scene_polygon_m,
        floorHeight - 0.28,
        BUILDING_COLORS.B1,
        { opacity: 0.8 },
      );
      mesh.position.y = index * floorHeight;
      mesh.userData.baseY = mesh.position.y;
      mesh.userData.targetY = mesh.position.y;
      mesh.userData.floorIndex = index;
      mesh.userData.floorId = floor.id;
      const label = textSprite(floor.label, floor.availability === "ready" ? "#dffaff" : "#7d91a4", 0.6);
      label.position.set(center.x, floorHeight + 1.2, center.z);
      label.visible = false;
      mesh.add(label);
      mesh.userData.floorLabel = label;
      registerPickable(mesh, {
        kind: "t1-floor",
        building,
        floor,
      });
      group.add(mesh);
      t1FloorMeshes.push(mesh);
    });
  } else if (building.id === "B5" && building.floor_groups) {
    building.floor_groups.forEach((floorGroup) => {
      const mesh = extrudedMesh(
        floorGroup.scene_polygon_m,
        floorGroup.height_m,
        BUILDING_COLORS.B5,
        { opacity: 0.8, edgeColor: 0x83f5df },
      );
      mesh.position.y = floorGroup.base_y_m;
      mesh.userData.floorGroup = floorGroup.id;
      registerPickable(mesh, { kind: "building", building });
      group.add(mesh);
    });
  } else {
    const mesh = extrudedMesh(
      building.scene_polygon_m,
      building.height_m,
      BUILDING_COLORS[building.id],
      {
        opacity: building.draft ? 0.64 : 0.78,
        edgeColor: building.draft ? 0xffd47a : BUILDING_COLORS[building.id],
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

function addUnderground(floor, index) {
  const group = new THREE.Group();
  group.name = floor.id;
  group.userData = { kind: "underground-group", floor, index };
  const color = floor.draft ? 0xc79b4b : 0x536ec5;
  const slab = extrudedMesh(floor.scene_polygon_m, 2.1, color, {
    opacity: floor.draft ? 0.22 : 0.18,
    edgeColor: floor.draft ? 0xffd47a : 0x88a1ff,
    edgeOpacity: 0.78,
    depthWrite: false,
    roughness: 0.7,
  });
  registerPickable(slab, { kind: "underground", floor, index });
  group.add(slab);

  const center = centroid(floor.scene_polygon_m);
  const label = textSprite(
    `${floor.id} · 地下层`,
    floor.draft ? "#ffd47a" : "#aebfff",
    0.86,
  );
  label.position.set(center.x, 4.2, center.z);
  group.userData.label = label;
  group.add(label);
  undergroundGroups.set(floor.id, group);
  undergroundRoot.add(group);
}

function detailWallMesh(wall, height) {
  const [x1, z1] = wall.scene_start;
  const [x2, z2] = wall.scene_end;
  const dx = x2 - x1;
  const dz = z2 - z1;
  const length = Math.hypot(dx, dz);
  const geometry = new THREE.PlaneGeometry(length, height);
  const material = new THREE.MeshStandardMaterial({
    color: wall.outer ? 0x47b9ff : 0x8ba9c1,
    transparent: true,
    opacity: wall.outer ? 0.94 : 0.82,
    roughness: 0.7,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  material.userData.baseOpacity = material.opacity;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set((x1 + x2) / 2, height / 2, (z1 + z2) / 2);
  mesh.rotation.y = -Math.atan2(dz, dx);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData = { kind: "detail-wall", wallId: wall.id };
  return mesh;
}

function floorPlaqueTexture(text) {
  const plaque = document.createElement("canvas");
  plaque.width = 768;
  plaque.height = 192;
  const context = plaque.getContext("2d");
  context.fillStyle = "rgba(220, 241, 255, .92)";
  context.strokeStyle = "rgba(63, 136, 183, .42)";
  context.lineWidth = 5;
  roundedRect(context, 8, 8, 752, 176, 30);
  context.fill();
  context.stroke();
  context.fillStyle = "#103c63";
  context.font = '600 46px "Microsoft YaHei UI", sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, 384, 98, 710);
  const texture = new THREE.CanvasTexture(plaque);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}

function floorPlaqueMesh(label) {
  const width = THREE.MathUtils.clamp(3.2 + [...label.text].length * 0.42, 4.2, 10.5);
  const geometry = new THREE.PlaneGeometry(width, 1.7);
  const material = new THREE.MeshBasicMaterial({
    map: floorPlaqueTexture(label.text),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  material.userData.baseOpacity = 1;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(label.scene[0], 0.19, label.scene[1]);
  mesh.renderOrder = 8;
  return mesh;
}

function detailCameraMarker(item) {
  const group = new THREE.Group();
  const color = item.placement === "exterior_perimeter" ? 0xffbf57 : 0x38e3b1;
  const material = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.28,
    roughness: 0.42,
  });
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.58, 8), material);
  stem.position.y = 0.29;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 8), material);
  head.position.y = 0.72;
  group.add(stem, head);
  group.position.set(item.scene[0], 0.12, item.scene[1]);
  group.userData = { kind: "detail-camera", cameraData: item };
  return group;
}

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

function buildFloorDetail(floor, data) {
  const building = sceneData.buildings.find((item) => item.id === "B1");
  const center = centroid(building.scene_polygon_m);
  const group = new THREE.Group();
  group.name = `inline-detail-${floor.label}`;
  group.userData = {
    floor,
    targetY: 0.22,
    targetScale: 1,
  };

  const footprint = data.footprint.points.map((point) => point.scene);
  const slab = extrudedMesh(footprint, data.dimensions.floor_thickness_m ?? 0.14, 0x173855, {
    opacity: 0.9,
    edgeColor: 0x69dfff,
    edgeOpacity: 0.9,
    roughness: 0.88,
  });
  slab.name = `${floor.label}-authority-floor`;
  group.add(slab);

  const walls = new THREE.Group();
  walls.name = `${floor.label}-authority-walls`;
  data.walls.forEach((wall) => {
    walls.add(detailWallMesh(wall, data.dimensions.wall_height_m ?? 2.8));
  });
  group.add(walls);

  const labels = new THREE.Group();
  labels.name = `${floor.label}-cad-room-labels`;
  data.labels.forEach((label) => labels.add(floorPlaqueMesh(label)));
  group.add(labels);

  const cameras = new THREE.Group();
  cameras.name = `${floor.label}-cad-cameras`;
  data.cameras.forEach((item) => cameras.add(detailCameraMarker(item)));
  group.add(cameras);

  const doors = new THREE.Group();
  doors.name = `${floor.label}-cad-verified-closed-doors`;
  (data.doors ?? []).forEach((door) => doors.add(detailDoorPanel(door)));
  group.add(doors);

  const selectedMesh = t1FloorMeshes.find((mesh) => mesh.userData.floorId === floor.id);
  group.position.set(center.x, selectedMesh?.position.y ?? 0.22, center.z);
  group.scale.setScalar(0.78);
  group.visible = false;
  floorDetailRoot.add(group);
  floorDetailGroups.set(floor.id, group);
  return group;
}

async function loadFloorScene(floor) {
  if (floorSceneCache.has(floor.id)) return floorSceneCache.get(floor.id);
  const response = await fetch(floor.scene_source, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`${floor.label} 场景读取失败：HTTP ${response.status}`);
  }
  const data = await response.json();
  if (data.schema !== floor.scene_schema) {
    throw new Error(`${floor.label} 数据合同不匹配：${data.schema}`);
  }
  floorSceneCache.set(floor.id, data);
  return data;
}

function hideFloorDetails() {
  floorDetailGroups.forEach((group) => {
    group.visible = false;
  });
  floorDetailRoot.visible = false;
  activeFloor = null;
}

function applyViewConfig() {
  controls.enableRotate = VIEW_CONFIG.rotate;
  groundMaterial.opacity = VIEW_CONFIG.groundOpacity;
  surfaceRoot.scale.y = VIEW_CONFIG.buildingScaleY;
  layoutUnderground();
  resize();
}

function layoutUnderground() {
  sceneData.underground.forEach((floor, index) => {
    const group = undergroundGroups.get(floor.id);
    if (!group) return;
    group.position.set(0, -index * 11, index * 18);
    group.rotation.y = -0.022 * index;
  });
}

function setSpaceMode(nextMode, immediate = false) {
  if (!['surface', 'underground'].includes(nextMode)) return;
  spaceMode = nextMode;
  app.dataset.space = spaceMode;
  spaceModeButtons.forEach((button) => {
    const active = button.dataset.spaceMode === spaceMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  clearHoverState();
  viewMode = "campus";
  focusedId = null;
  hideFloorDetails();
  setT1Exploded(false);
  surfaceRoot.visible = spaceMode === "surface";
  undergroundRoot.visible = spaceMode === "underground";
  environmentRoot.visible = true;
  sceneSummary.textContent =
    spaceMode === "surface"
      ? `5 栋 · ${sceneData.outdoor_cameras.positioned_official}/${sceneData.outdoor_cameras.official_total} 室外点位`
      : "B2 / B3 / B4";
  updateOpacity();
  showCampusDetails();
  const config = VIEW_CONFIG[spaceMode];
  setCamera(config.camera, config.target, 1, immediate);
  resize();
}

function setCamera(position, target, zoom = 1, immediate = false) {
  desiredCameraPosition.set(...position);
  desiredTarget.set(...target);
  desiredZoom = zoom;
  if (immediate) {
    camera.position.copy(desiredCameraPosition);
    controls.target.copy(desiredTarget);
    camera.zoom = desiredZoom;
    camera.updateProjectionMatrix();
    controls.update();
  }
}

function clearHoverState() {
  hoveredObject = null;
  t1Hover = false;
  hoverCard.hidden = true;
  canvas.style.cursor = "grab";
}

function focusBuilding(building) {
  clearHoverState();
  viewMode = "building";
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
  const cameraOffset = new THREE.Vector3(...config.camera)
    .sub(new THREE.Vector3(...config.target))
    .normalize()
    .multiplyScalar(300);
  setCamera(
    [center.x + cameraOffset.x, 250 + cameraOffset.y * 0.32, center.z + cameraOffset.z],
    [center.x, building.height_m * 0.3, center.z],
    building.id === "B1" ? 2.0 : 1.75,
  );
  setT1Exploded(building.id === "B1");
  updateOpacity();
  showBuildingDetails(building);
}

function focusUnderground(floor) {
  clearHoverState();
  viewMode = "underground";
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
  setT1Exploded(false);
  updateOpacity();
  showUndergroundDetails(floor);
}

function clearFocus() {
  buildingGroups.forEach((group) => {
    group.visible = true;
  });
  setSpaceMode(spaceMode);
}

function setT1Exploded(exploded) {
  if (viewMode === "floor") return;
  const gap = 7.2;
  t1FloorMeshes.forEach((mesh) => {
    mesh.userData.targetY =
      mesh.userData.baseY + (exploded ? mesh.userData.floorIndex * gap : 0);
    mesh.userData.floorLabel.visible = exploded;
  });
  const group = buildingGroups.get("B1");
  if (group?.userData.label) {
    group.userData.label.visible = !exploded;
  }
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
      "显示1、2、5、8、9号楼与94个已核室外点位。楼栋位置、道路、停车、绿地、铺装和通行边界来自6-esd；摄像机坐标与方向来自室外安防CAD。";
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

function renderFloorActions(selectedFloor = null) {
  floorActions.hidden = false;
  floorActions.replaceChildren();
  sceneData.t1_floors.forEach((floor) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = floor.label;
    button.dataset.state =
      selectedFloor?.id === floor.id ? "active" : floor.availability;
    button.title =
      floor.availability === "ready"
        ? `在当前场景聚焦 ${floor.label}`
        : "资料接入中 · 敬请期待";
    button.addEventListener("click", () => focusFloorInScene(floor));
    floorActions.append(button);
  });
}

function showBuildingDetails(building) {
  pageHeading.textContent = `${building.name} · 楼层总览`;
  detailTitle.textContent = building.name;
  detailDescription.textContent =
    building.id === "B1"
      ? "已在当前场景炸开1F—5F；点击可用楼层会继续聚焦，不会离开本页面。"
      : "楼栋已聚焦；该楼栋的逐层数据尚未接入。";
  clearFocusButton.hidden = false;
  clearFocusButton.textContent = "返回园区";
  if (building.id === "B1") {
    renderFloorActions();
  } else {
    floorActions.hidden = true;
    floorActions.replaceChildren();
  }
}

function showUndergroundDetails(floor) {
  pageHeading.textContent = `地下 ${floor.id} · 分层查看`;
  detailTitle.textContent = `地下 ${floor.id}`;
  detailDescription.textContent =
    "该层位于独立地下车库场景，不用于判断与地表楼栋的上下对应关系。";
  floorActions.hidden = true;
  floorActions.replaceChildren();
  clearFocusButton.hidden = false;
  clearFocusButton.textContent = "返回园区";
}

function showFloorDetails(floor) {
  pageHeading.textContent = `1号楼 · ${floor.label} 完整3D`;
  detailTitle.textContent = `1号楼 · ${floor.label}`;
  detailDescription.textContent =
    "完整墙线、CAD房间名和摄像机点位已在当前场景显示；没有发生网页跳转。";
  renderFloorActions(floor);
  clearFocusButton.hidden = false;
  clearFocusButton.textContent = "返回1号楼楼层总览";
}

async function focusFloorInScene(floor) {
  if (floor.availability !== "ready") {
    showToast(`${floor.label} 资料接入中 · 敬请期待`);
    return;
  }
  showToast(`正在当前场景加载 1号楼 ${floor.label}…`);
  try {
    clearHoverState();
    const data = await loadFloorScene(floor);
    let detailGroup = floorDetailGroups.get(floor.id);
    if (!detailGroup) detailGroup = buildFloorDetail(floor, data);

    viewMode = "floor";
    focusedId = "B1";
    activeFloor = floor;
    floorDetailRoot.visible = true;
    floorDetailGroups.forEach((group) => {
      group.visible = group === detailGroup;
    });
    const selectedMesh = t1FloorMeshes.find((mesh) => mesh.userData.floorId === floor.id);
    detailGroup.position.y = selectedMesh?.position.y ?? 0.22;
    detailGroup.userData.targetY = 0.22;
    detailGroup.scale.setScalar(0.78);
    detailGroup.userData.targetScale = 1;

    const building = sceneData.buildings.find((item) => item.id === "B1");
    const center = centroid(building.scene_polygon_m);
    buildingGroups.get("B1").visible = false;
    setT1Exploded(false);
    updateOpacity();
    setCamera(
      [center.x + 75, 72, center.z + 80],
      [center.x, 1.2, center.z],
      3.45,
    );
    showFloorDetails(floor);
    showToast(`1号楼 ${floor.label} 已在当前场景展开`);
  } catch (error) {
    console.error(error);
    showToast(`${floor.label} 加载失败：${error.message}`);
  }
}

function returnToBuilding() {
  const building = sceneData.buildings.find((item) => item.id === "B1");
  hideFloorDetails();
  buildingGroups.get("B1").visible = true;
  focusBuilding(building);
}

function navigateBack() {
  if (viewMode === "floor") {
    returnToBuilding();
    return;
  }
  clearFocus();
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 2400);
}

function hitTest(event) {
  if (viewMode === "floor") return null;
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const activePickables = pickables.filter((object) =>
    spaceMode === "surface"
      ? object.userData.kind !== "underground"
      : object.userData.kind === "underground",
  );
  return raycaster.intersectObjects(activePickables, false)[0]?.object ?? null;
}

function pointerMove(event) {
  const hit = hitTest(event);
  hoveredObject = hit;
  const overT1 = hit?.userData.kind === "t1-floor";
  t1Hover = overT1;
  setT1Exploded(focusedId === "B1" || (overT1 && !focusedId));
  canvas.style.cursor = hit ? "pointer" : "grab";

  if (!hit) {
    hoverCard.hidden = true;
    return;
  }
  const { kind, building, floor, cameraData } = hit.userData;
  let title = "";
  let subline = "";
  if (kind === "t1-floor") {
    title = `1号楼 · ${floor.label}`;
    subline = floor.availability === "ready" ? "可进入权威楼层 3D" : "资料接入中 · 敬请期待";
  } else if (kind === "building") {
    title = building.name;
    subline = `${building.floors}F · 点击聚焦`;
  } else if (kind === "outdoor-camera") {
    title = cameraData.display_label;
    subline = `${cameraData.place} · 点击请求监控画面`;
  } else {
    title = `地下 ${floor.id}`;
    subline = floor.draft ? "CAD 包络待复核" : "点击聚焦地下层";
  }
  hoverCard.innerHTML = `<strong>${title}</strong>${subline}`;
  hoverCard.hidden = false;
  hoverCard.style.left = `${Math.min(event.clientX + 14, innerWidth - 180)}px`;
  hoverCard.style.top = `${Math.min(event.clientY + 14, innerHeight - 90)}px`;
}

function pointerClick(event) {
  if (event.button !== 0) return;
  const hit = hitTest(event);
  if (!hit) {
    if (viewMode === "floor") return;
    clearFocus();
    return;
  }
  const { kind, building, floor, cameraData } = hit.userData;
  if (kind === "t1-floor") {
    if (focusedId !== "B1") focusBuilding(building);
    else focusFloorInScene(floor);
  } else if (kind === "building") {
    focusBuilding(building);
  } else if (kind === "outdoor-camera") {
    openVerifiedOutdoorCamera(cameraData);
  } else if (kind === "underground") {
    focusUnderground(floor);
  }
}

function resize() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const aspect = Math.max(width / Math.max(height, 1), 0.2);
  const span = VIEW_CONFIG[spaceMode].orthoSpan;
  camera.left = (-span * aspect) / 2;
  camera.right = (span * aspect) / 2;
  camera.top = span / 2;
  camera.bottom = -span / 2;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

function animate() {
  requestAnimationFrame(animate);
  t1FloorMeshes.forEach((mesh) => {
    mesh.position.y += (mesh.userData.targetY - mesh.position.y) * 0.11;
  });
  floorDetailGroups.forEach((group) => {
    if (!group.visible) return;
    group.position.y += (group.userData.targetY - group.position.y) * 0.11;
    const nextScale =
      group.scale.x + (group.userData.targetScale - group.scale.x) * 0.11;
    group.scale.setScalar(nextScale);
  });
  camera.position.lerp(desiredCameraPosition, 0.075);
  controls.target.lerp(desiredTarget, 0.075);
  camera.zoom += (desiredZoom - camera.zoom) * 0.08;
  camera.updateProjectionMatrix();
  controls.update();
  updateSiteDetailLod();
  renderer.render(scene, camera);
}

async function boot() {
  const response = await fetch("../data/campus_scene.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`数据读取失败：HTTP ${response.status}`);
  sceneData = await response.json();
  addSiteDetails(sceneData.site_details);
  addOutdoorCameras(sceneData.outdoor_cameras);
  sceneData.buildings.forEach(addBuilding);
  sceneData.underground.forEach(addUnderground);

  applyViewConfig();
  setSpaceMode("surface", true);
  loading.classList.add("done");
  window.__campusPrototype = {
    getState: () => ({
      viewMode,
      spaceMode,
      focusedId,
      activeFloor: activeFloor?.label ?? null,
      lastCameraRequest,
      outdoorCameraCount: outdoorCameraRoot.children.length,
      siteDetailGroups: siteDetailRoot.children.length,
      url: location.href,
      rendererCount: 1,
    }),
    focusBuilding: (id) => {
      const building = sceneData.buildings.find((item) => item.id === id);
      if (!building) throw new Error(`未知楼栋：${id}`);
      focusBuilding(building);
      return id;
    },
    focusFloor: async (label) => {
      const floor = sceneData.t1_floors.find((item) => item.label === label);
      if (!floor) throw new Error(`未知楼层：${label}`);
      await focusFloorInScene(floor);
      return window.__campusPrototype.getState();
    },
    back: navigateBack,
    reset: clearFocus,
    setSpaceMode: (mode) => {
      setSpaceMode(mode);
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
  t1Hover = false;
  hoverCard.hidden = true;
  setT1Exploded(focusedId === "B1");
});
canvas.addEventListener("pointerup", pointerClick);
window.addEventListener("resize", resize);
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
