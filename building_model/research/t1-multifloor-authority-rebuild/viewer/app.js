import * as THREE from "three";
import { OrbitControls } from "../../4f-authority-rebuild/viewer/vendor/OrbitControls.js";

const canvas = document.querySelector("#scene-canvas");
const stage = document.querySelector(".stage");
const loading = document.querySelector("#loading");
const tooltip = document.querySelector("#tooltip");
const params = new URLSearchParams(window.location.search);
const requestedFloor = params.get("floor");
const floor = ["1F", "4F", "5F"].includes(requestedFloor) ? requestedFloor : "1F";

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbcd9f1);
scene.fog = new THREE.Fog(0xbcd9f1, 95, 185);

const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 18;
controls.maxDistance = 180;

scene.add(new THREE.HemisphereLight(0xffffff, 0x557392, 2.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-30, 70, 24);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);

const root = new THREE.Group();
scene.add(root);
const wallMeshes = [];
const cameraMeshes = [];
let data;
let deleteMode = false;
let panMode = false;
const deletedWallIds = new Set(
  JSON.parse(localStorage.getItem(`t1-${floor}-deleted-walls`) || "[]"),
);

function floorShape(points) {
  const shape = new THREE.Shape();
  points.forEach((point, index) => {
    const [x, z] = point.scene;
    if (index === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({
    color: 0xeaf5fe,
    roughness: 0.92,
    metalness: 0,
    transparent: true,
    opacity: 0.96,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.position.y = -0.02;
  return mesh;
}

function wallMesh(wall, height) {
  const [x1, z1] = wall.scene_start;
  const [x2, z2] = wall.scene_end;
  const dx = x2 - x1;
  const dz = z2 - z1;
  const length = Math.hypot(dx, dz);
  const geometry = new THREE.PlaneGeometry(length, height);
  const material = new THREE.MeshStandardMaterial({
    color: wall.outer ? 0x2e66a4 : 0x6c8eb0,
    transparent: true,
    opacity: wall.outer ? 0.9 : 0.72,
    roughness: 0.76,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set((x1 + x2) / 2, height / 2, (z1 + z2) / 2);
  mesh.rotation.y = -Math.atan2(dz, dx);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.kind = "wall";
  mesh.userData.wallId = wall.id;
  mesh.userData.outer = Boolean(wall.outer);
  mesh.visible = !deletedWallIds.has(wall.id);
  return mesh;
}

function labelTexture(text) {
  const canvas2d = document.createElement("canvas");
  canvas2d.width = 512;
  canvas2d.height = 128;
  const context = canvas2d.getContext("2d");
  context.clearRect(0, 0, 512, 128);
  context.fillStyle = "rgba(234, 245, 254, 0.94)";
  context.strokeStyle = "rgba(67, 112, 153, 0.55)";
  context.lineWidth = 4;
  context.beginPath();
  context.roundRect(8, 10, 496, 108, 18);
  context.fill();
  context.stroke();
  context.font = "600 42px Microsoft YaHei, sans-serif";
  context.fillStyle = "#214a71";
  context.textAlign = "center";
  context.textBaseline = "middle";
  const fitted = text.length > 12 ? text.slice(0, 12) : text;
  context.fillText(fitted, 256, 65);
  const texture = new THREE.CanvasTexture(canvas2d);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}

function labelMesh(label) {
  const width = THREE.MathUtils.clamp(2.6 + label.text.length * 0.34, 3.2, 7.8);
  const geometry = new THREE.PlaneGeometry(width, 1.45);
  const material = new THREE.MeshBasicMaterial({
    map: labelTexture(label.text),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(label.scene[0], 0.035, label.scene[1]);
  mesh.renderOrder = 4;
  return mesh;
}

function cameraMarker(item) {
  const group = new THREE.Group();
  const exterior = item.placement === "exterior_perimeter";
  const color = exterior ? 0xf59e0b : 0x00a86b;
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.11, 0.55, 10),
    new THREE.MeshStandardMaterial({ color, roughness: 0.5 }),
  );
  stem.position.y = 0.31;
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 16, 10),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.15 }),
  );
  head.position.y = 0.68;
  group.add(stem, head);
  group.position.set(item.scene[0], 0, item.scene[1]);
  group.userData.kind = "camera";
  group.userData.camera = item;
  group.traverse((child) => {
    child.userData.kind = "camera";
    child.userData.camera = item;
  });
  return group;
}

function fitView(kind = "iso") {
  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.z, 30);
  controls.target.copy(center);
  if (kind === "top") {
    camera.position.set(center.x, span * 1.15, center.z + 0.01);
  } else {
    camera.position.set(center.x + span * 0.72, span * 0.72, center.z + span * 0.78);
  }
  camera.near = 0.1;
  camera.far = span * 8;
  camera.updateProjectionMatrix();
  controls.update();
}

function persistDeletedWalls() {
  localStorage.setItem(`t1-${floor}-deleted-walls`, JSON.stringify([...deletedWallIds]));
}

function populate(sceneData) {
  data = sceneData;
  document.querySelector("#floor-title").textContent = sceneData.building.floor;
  document.querySelector("#metric-walls").textContent = sceneData.walls.length;
  document.querySelector("#metric-labels").textContent = sceneData.labels.length;
  document.querySelector("#metric-cameras").textContent = sceneData.cameras.length;
  document.querySelector("#source-status").textContent =
    `门证据 ${sceneData.door_policy.source_door_entities_read_only} 个，闭墙补段 ${sceneData.door_policy.door_gap_closures} 处；坐标未人工校准。`;
  document.querySelectorAll("[data-floor]").forEach((button) => {
    button.classList.toggle("active", button.dataset.floor === floor);
  });

  root.add(floorShape(sceneData.footprint.points));
  sceneData.walls.forEach((wall) => {
    const mesh = wallMesh(wall, sceneData.dimensions.wall_height_m);
    wallMeshes.push(mesh);
    root.add(mesh);
  });
  sceneData.labels.forEach((label) => root.add(labelMesh(label)));
  sceneData.cameras.forEach((item) => {
    const marker = cameraMarker(item);
    cameraMeshes.push(marker);
    root.add(marker);
  });
  fitView("iso");
  loading.remove();
  document.querySelector("#app").setAttribute("aria-busy", "false");
}

document.querySelectorAll("[data-floor]").forEach((button) => {
  button.addEventListener("click", () => {
    const url = new URL(window.location.href);
    url.searchParams.set("floor", button.dataset.floor);
    window.location.href = url.toString();
  });
});
document.querySelector("#view-iso").addEventListener("click", () => fitView("iso"));
document.querySelector("#view-top").addEventListener("click", () => fitView("top"));
document.querySelector("#pan-mode").addEventListener("click", (event) => {
  panMode = !panMode;
  controls.mouseButtons.LEFT = panMode ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  event.currentTarget.textContent = `左键平移：${panMode ? "开" : "关"}`;
  event.currentTarget.classList.toggle("active", panMode);
});
document.querySelector("#delete-mode").addEventListener("click", (event) => {
  deleteMode = !deleteMode;
  event.currentTarget.textContent = `点墙删除：${deleteMode ? "开" : "关"}`;
  event.currentTarget.classList.toggle("active", deleteMode);
  canvas.style.cursor = deleteMode ? "crosshair" : "grab";
});
document.querySelector("#restore-walls").addEventListener("click", () => {
  deletedWallIds.clear();
  wallMeshes.forEach((mesh) => { mesh.visible = true; });
  persistDeletedWalls();
});

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
function updatePointer(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
}
canvas.addEventListener("click", (event) => {
  if (!deleteMode) return;
  updatePointer(event);
  const hit = raycaster.intersectObjects(wallMeshes.filter((mesh) => mesh.visible), false)[0];
  if (!hit) return;
  hit.object.visible = false;
  deletedWallIds.add(hit.object.userData.wallId);
  persistDeletedWalls();
});
canvas.addEventListener("pointermove", (event) => {
  if (!data) return;
  updatePointer(event);
  const targets = [];
  cameraMeshes.forEach((marker) => marker.traverse((child) => {
    if (child.isMesh) targets.push(child);
  }));
  const hit = raycaster.intersectObjects(targets, false)[0];
  if (!hit) {
    tooltip.style.display = "none";
    return;
  }
  const item = hit.object.userData.camera;
  tooltip.textContent = `${item.id} · ${item.placement === "exterior_perimeter" ? "外围" : "室内"}`;
  tooltip.style.left = `${event.clientX - stage.getBoundingClientRect().left}px`;
  tooltip.style.top = `${event.clientY - stage.getBoundingClientRect().top}px`;
  tooltip.style.display = "block";
});

function resize() {
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / Math.max(height, 1);
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();

fetch(`../output/T1_${floor}_scene.json?v=20260805-no-door-v1`)
  .then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  })
  .then(populate)
  .catch((error) => {
    loading.textContent = `加载失败：${error.message}`;
    loading.style.color = "#b42318";
    console.error(error);
  });
