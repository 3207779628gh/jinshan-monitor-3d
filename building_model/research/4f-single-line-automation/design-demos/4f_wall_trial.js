import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";

const ASSET_VERSION = "20260731-101walls-v1";
const stage = document.getElementById("stage");
const errorBox = document.getElementById("error");
const wallCount = document.getElementById("wall-count");

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07111c);
scene.fog = new THREE.Fog(0x07111c, 150, 330);

const camera = new THREE.PerspectiveCamera(34, innerWidth / innerHeight, 0.1, 500);
camera.position.set(91, 74, 102);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.065;
controls.minDistance = 40;
controls.maxDistance = 220;
controls.maxPolarAngle = Math.PI * 0.49;
controls.target.set(0, 0, 0);

scene.add(new THREE.HemisphereLight(0xcce6ff, 0x172536, 1.75));
const keyLight = new THREE.DirectionalLight(0xffffff, 3.8);
keyLight.position.set(54, 88, 38);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -70;
keyLight.shadow.camera.right = 70;
keyLight.shadow.camera.top = 70;
keyLight.shadow.camera.bottom = -70;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x74bfff, 1.45);
rimLight.position.set(-55, 34, -58);
scene.add(rimLight);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(240, 240),
  new THREE.MeshStandardMaterial({ color: 0x0a1825, roughness: 0.94, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.03;
ground.receiveShadow = true;
scene.add(ground);

const grid = new THREE.GridHelper(190, 38, 0x294862, 0x152d40);
grid.position.y = 0.01;
grid.material.opacity = 0.32;
grid.material.transparent = true;
scene.add(grid);

let modelData;
let centerX = 0;
let centerZ = 0;
let wallGroup;
let glassGroup;
let labelGroup;
let activeHeightMode = "full";

function setCamera(mode) {
  if (mode === "top") {
    camera.up.set(0, 0, -1);
    // The trial is embedded beside the 2D evidence panel, so its viewport is
    // substantially narrower than the standalone typography page.
    camera.position.set(0, 210, 0.01);
  } else {
    camera.up.set(0, 1, 0);
    camera.position.set(91, 74, 102);
  }
  controls.target.set(0, 0, 0);
  controls.update();
}

function colorForState(state) {
  if (state === "online") return new THREE.Color(0x15d790);
  if (state === "offline") return new THREE.Color(0x8da1b2);
  return new THREE.Color(0xf0a43a);
}

function createCameraPins(data, slabHeight) {
  const group = new THREE.Group();
  group.name = "73 cameras · unchanged CAD-frame coordinates";
  const bodyGeometry = new THREE.CylinderGeometry(0.15, 0.2, 0.42, 10);
  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.38,
    metalness: 0.08,
    vertexColors: true
  });
  const bodies = new THREE.InstancedMesh(bodyGeometry, bodyMaterial, data.length);
  const matrix = new THREE.Matrix4();

  data.forEach((item, index) => {
    const x = item.x - centerX;
    const z = -(item.z - centerZ);
    matrix.makeTranslation(x, slabHeight + 0.21, z);
    bodies.setMatrixAt(index, matrix);
    bodies.setColorAt(index, colorForState(item.state));

    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.29, 0.045, 8, 20),
      new THREE.MeshStandardMaterial({
        color: colorForState(item.state),
        emissive: colorForState(item.state),
        emissiveIntensity: 0.32,
        roughness: 0.4
      })
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.set(x, slabHeight + 0.47, z);
    group.add(halo);
  });
  bodies.castShadow = true;
  bodies.receiveShadow = true;
  group.add(bodies);
  return group;
}

function createTextMesh(text, glyph, config, sizeMeters) {
  const loader = new SVGLoader();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${glyph.path}" fill="#fff"/></svg>`;
  const parsed = loader.parse(svg);
  const shapes = parsed.paths.flatMap((path) => SVGLoader.createShapes(path));
  if (!shapes.length) throw new Error(`无法生成字形：${text}`);

  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth: config.depthMeters,
    steps: 1,
    curveSegments: 3,
    bevelEnabled: true,
    bevelThickness: Math.min(0.035, config.depthMeters * 0.16),
    bevelSize: 0.02,
    bevelSegments: 2
  });
  geometry.rotateX(Math.PI / 2);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const center = bounds.getCenter(new THREE.Vector3());
  geometry.translate(-center.x, -bounds.min.y, -center.z);
  geometry.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geometry,
    [
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(config.topColor),
        roughness: 0.46,
        metalness: 0.06
      }),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(config.sideColor),
        roughness: 0.6,
        metalness: 0.04
      })
    ]
  );
  mesh.scale.set(sizeMeters ?? config.sizeMeters, 1, sizeMeters ?? config.sizeMeters);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createWallMesh(item, wallHeight, wallThickness, material) {
  const dx = item.x2 - item.x1;
  const dz = item.z2 - item.z1;
  const length = Math.hypot(dx, dz);
  const geometry = new THREE.BoxGeometry(length, wallHeight, wallThickness);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `${item.category} · ${item.source} · ${item.id}`;
  mesh.position.set(
    (item.x1 + item.x2) / 2 - centerX,
    modelData.slabHeightMeters + wallHeight / 2,
    -((item.z1 + item.z2) / 2 - centerZ)
  );
  // Scene Z is the negative of CAD Y. This Y rotation maps the box's local
  // X axis onto the source centerline without changing the source coordinates.
  mesh.rotation.y = Math.atan2(dz, dx);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.source = item.source;
  mesh.userData.sourceCoordinates = {
    x1: item.x1,
    z1: item.z1,
    x2: item.x2,
    z2: item.z2
  };
  return mesh;
}

function disposeGroup(group) {
  if (!group) return;
  group.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
  });
  scene.remove(group);
}

function buildWalls(wallHeight) {
  disposeGroup(wallGroup);
  disposeGroup(glassGroup);

  const outerMaterial = new THREE.MeshStandardMaterial({
    color: 0x4f7898,
    roughness: 0.62,
    metalness: 0.03
  });
  const directMaterial = new THREE.MeshStandardMaterial({
    color: 0x3b8ed8,
    roughness: 0.55,
    metalness: 0.04
  });
  const supplementMaterial = new THREE.MeshStandardMaterial({
    color: 0xd98a3b,
    roughness: 0.58,
    metalness: 0.03
  });
  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x6cd9e5,
    transparent: true,
    opacity: 0.33,
    roughness: 0.18,
    metalness: 0,
    transmission: 0.18,
    depthWrite: false
  });

  wallGroup = new THREE.Group();
  wallGroup.name = "canonical outer walls + approved internal walls";
  modelData.outerWalls.forEach((item) => {
    wallGroup.add(
      createWallMesh(item, wallHeight, modelData.wallThicknessMeters, outerMaterial)
    );
  });
  modelData.internalWalls.forEach((item) => {
    const material =
      item.source === "cad_centerline" ? directMaterial : supplementMaterial;
    wallGroup.add(
      createWallMesh(item, wallHeight, modelData.wallThicknessMeters, material)
    );
  });
  scene.add(wallGroup);

  glassGroup = new THREE.Group();
  glassGroup.name = "glass candidates · deferred and default off";
  modelData.glassCandidates.forEach((item) => {
    glassGroup.add(
      createWallMesh(item, wallHeight, modelData.wallThicknessMeters, glassMaterial)
    );
  });
  glassGroup.visible = false;
  scene.add(glassGroup);
}

function setWallHeight(mode) {
  if (mode !== "full") throw new Error(`首版只允许 2.8m 全墙：${mode}`);
  activeHeightMode = mode;
  const wallHeight = modelData.wallHeightsMeters[mode];
  buildWalls(wallHeight);
  // Labels remain just above the approved 2.8 m wall top.
  labelGroup.position.y = modelData.slabHeightMeters + wallHeight + 0.08;
  document.getElementById("full-wall").setAttribute("aria-pressed", String(mode === "full"));
  const glassVisible =
    document.getElementById("glass-toggle").getAttribute("aria-pressed") === "true";
  glassGroup.visible = glassVisible;
}

function createSceneModel(data, glyphData, config) {
  modelData = data;
  const points = data.outlineMeters;
  const minX = Math.min(...points.map((point) => point[0]));
  const maxX = Math.max(...points.map((point) => point[0]));
  const minZ = Math.min(...points.map((point) => point[1]));
  const maxZ = Math.max(...points.map((point) => point[1]));
  centerX = (minX + maxX) / 2;
  centerZ = (minZ + maxZ) / 2;

  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  points.slice(1).forEach(([x, z]) => shape.lineTo(x, z));
  shape.closePath();
  const slabGeometry = new THREE.ExtrudeGeometry(shape, {
    depth: data.slabHeightMeters,
    steps: 1,
    bevelEnabled: false,
    curveSegments: 1
  });
  slabGeometry.rotateX(-Math.PI / 2);
  slabGeometry.computeBoundingBox();
  const slabBounds = slabGeometry.boundingBox;
  const slabCenter = slabBounds.getCenter(new THREE.Vector3());
  slabGeometry.translate(-slabCenter.x, -slabBounds.min.y, -slabCenter.z);
  slabGeometry.computeVertexNormals();

  const slab = new THREE.Mesh(
    slabGeometry,
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(config.slabColor),
      roughness: 0.72,
      metalness: 0.03
    })
  );
  slab.name = "canonical 12-vertex orthogonal H slab";
  slab.castShadow = true;
  slab.receiveShadow = true;
  scene.add(slab);

  const edge = new THREE.LineSegments(
    new THREE.EdgesGeometry(slabGeometry, 10),
    new THREE.LineBasicMaterial({
      color: new THREE.Color(config.accentColor),
      transparent: true,
      opacity: 0.86
    })
  );
  scene.add(edge);
  scene.add(createCameraPins(data.cameras, data.slabHeightMeters));

  labelGroup = new THREE.Group();
  labelGroup.name = "direct CAD room labels · always above wall tops";
  data.labels.forEach((label) => {
    const mesh = createTextMesh(
      label.text,
      glyphData.labels[label.text],
      config,
      label.sizeMeters
    );
    mesh.position.set(label.x - centerX, 0, -(label.z - centerZ));
    mesh.rotation.y = -THREE.MathUtils.degToRad(label.cadRotationDeg ?? 0);
    mesh.userData.cadText = {
      entityType: label.cadEntityType,
      handle: label.cadHandle,
      heightMm: label.cadTextHeightMm,
      layer: label.cadLayer,
      rotationDeg: label.cadRotationDeg,
      style: label.cadStyle
    };
    labelGroup.add(mesh);
  });
  scene.add(labelGroup);
  setWallHeight("full");

  wallCount.textContent = `${data.contract.renderedTotalWallCount} 面启用墙（12 外 + 89 内）`;
  window.__qa = {
    renderedInternalWallCount: data.contract.renderedInternalWallCount,
    renderedOuterWallCount: data.contract.renderedOuterWallCount,
    glassCandidateCount: data.contract.glassCandidateCount,
    cameraCount: data.contract.cameraCount,
    cameraCoordinateMaxDeltaMm: data.contract.cameraCoordinateMaxDeltaMm,
    labelCount: data.contract.labelCount,
    labelSource: data.contract.labelSource,
    roomLabelsAboveWalls: data.contract.roomLabelsAboveWalls,
    wallThicknessMm: data.contract.wallThicknessMm,
    activeWallHeightMeters: data.wallHeightsMeters[activeHeightMode]
  };
}

Promise.all([
  fetch(`../runtime/T1_4F_monitor_runtime.json?v=${ASSET_VERSION}`).then((response) => {
    if (!response.ok) throw new Error(`墙体场景数据 HTTP ${response.status}`);
    return response.json();
  }),
  fetch(`./4f_3d_glyphs.json?v=${ASSET_VERSION}`).then((response) => {
    if (!response.ok) throw new Error(`字形数据 HTTP ${response.status}`);
    return response.json();
  })
])
  .then(([data, allGlyphs]) => {
    const config = allGlyphs.variants.relief;
    createSceneModel(data, config, config);
    setCamera("iso");
    window.__ready = true;
  })
  .catch((error) => {
    errorBox.hidden = false;
    errorBox.textContent = error.message;
    window.__error = error.message;
    window.__ready = true;
  });

document.getElementById("full-wall").addEventListener("click", () => setWallHeight("full"));
document.getElementById("glass-toggle").addEventListener("click", (event) => {
  const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
  event.currentTarget.setAttribute("aria-pressed", String(next));
  glassGroup.visible = next;
});
document.getElementById("iso").addEventListener("click", () => setCamera("iso"));
document.getElementById("top").addEventListener("click", () => setCamera("top"));

function render() {
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(render);
}
render();

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
