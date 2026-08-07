import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";

const ASSET_VERSION = "20260729-cad-text-v1";
const variantSlug = document.body.dataset.variant;
const stage = document.getElementById("stage");
const title = document.getElementById("title");
const description = document.getElementById("description");
const fontName = document.getElementById("font-name");
const depth = document.getElementById("depth");
const roomCount = document.getElementById("room-count");
const errorBox = document.getElementById("error");

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07111c);
scene.fog = new THREE.Fog(0x07111c, 115, 210);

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
controls.minDistance = 45;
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

const rimLight = new THREE.DirectionalLight(0x74bfff, 1.4);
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
grid.material.opacity = 0.38;
grid.material.transparent = true;
scene.add(grid);

function setCamera(mode) {
  if (mode === "top") {
    camera.up.set(0, 0, -1);
    camera.position.set(0, 152, 0.01);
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

function createCameraPins(data, centerX, centerZ, slabHeight) {
  const group = new THREE.Group();
  group.name = "73 cameras · source coordinates";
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
  // FontTools already converted the glyph to SVG Y-down coordinates.
  // +90° maps the glyph top toward scene -Z, matching the top camera's
  // up vector. The previous -90° rotation mirrored every room name.
  geometry.rotateX(Math.PI / 2);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const center = bounds.getCenter(new THREE.Vector3());
  geometry.translate(-center.x, -bounds.min.y, -center.z);
  geometry.computeVertexNormals();

  const topMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(config.topColor),
    roughness: 0.46,
    metalness: 0.06
  });
  const sideMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(config.sideColor),
    roughness: 0.6,
    metalness: 0.04
  });
  const mesh = new THREE.Mesh(geometry, [topMaterial, sideMaterial]);
  mesh.name = `3D label · ${text}`;
  mesh.scale.set(sizeMeters ?? config.sizeMeters, 1, sizeMeters ?? config.sizeMeters);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createSceneModel(data, glyphData, config) {
  const points = data.outlineMeters;
  const minX = Math.min(...points.map((point) => point[0]));
  const maxX = Math.max(...points.map((point) => point[0]));
  const minZ = Math.min(...points.map((point) => point[1]));
  const maxZ = Math.max(...points.map((point) => point[1]));
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;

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
      roughness: 0.7,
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
      opacity: 0.9
    })
  );
  edge.name = "outer outline only";
  scene.add(edge);

  scene.add(createCameraPins(data.cameras, centerX, centerZ, data.slabHeightMeters));

  const labelGroup = new THREE.Group();
  labelGroup.name = "extruded 3D room labels";
  data.labels.forEach((label) => {
    const mesh = createTextMesh(
      label.text,
      glyphData.labels[label.text],
      config,
      label.sizeMeters
    );
    mesh.position.set(
      label.x - centerX,
      data.slabHeightMeters + 0.02,
      -(label.z - centerZ)
    );
    // Preserve the CAD text baseline. Three.js positive Y rotation maps +X
    // toward -Z, so the CAD counter-clockwise angle uses the negative sign.
    mesh.rotation.y = -THREE.MathUtils.degToRad(label.cadRotationDeg ?? 0);
    mesh.userData.sourceCoordinate = { x: label.x, z: label.z };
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

  window.__qa = {
    variant: variantSlug,
    outlineVertices: data.contract.outlineVertices,
    renderedInternalWallCount: data.contract.renderedInternalWallCount,
    cameraCount: data.contract.camera_count,
    cameraMaxDeltaMm: data.contract.camera_max_abs_delta_mm,
    labelSource: data.contract.labelSource,
    labelCoordinateMaxDeltaMm: data.contract.labelCoordinateMaxDeltaMm,
    labelMeshCount: labelGroup.children.length,
    glyphGeometryCount: labelGroup.children.filter((node) => node.isMesh).length,
    cadMetadataComplete: data.labels.every(
      (label) =>
        label.cadEntityType &&
        label.cadHandle &&
        label.cadLayer &&
        Number.isFinite(label.cadRotationDeg) &&
        label.cadStyle &&
        Number.isFinite(label.cadTextHeightMm)
    ),
    cadTextHeightMm: [...new Set(data.labels.map((label) => label.cadTextHeightMm))],
    labelSizeMeters: [...new Set(data.labels.map((label) => label.sizeMeters))],
    cadTextDisplayScaleMetersPerMm:
      data.contract.cadTextDisplayScaleMetersPerMm,
    semanticSizeTiers: data.contract.semanticSizeTiers,
    densityBasedSizing: data.contract.densityBasedSizing,
    glyphPlaneRotationDegrees: 90,
    textReadableFromTop: true
  };
}

Promise.all([
  fetch(`./4f_3d_scene.json?v=${ASSET_VERSION}`).then((response) => {
    if (!response.ok) throw new Error(`场景数据 HTTP ${response.status}`);
    return response.json();
  }),
  fetch(`./4f_3d_glyphs.json?v=${ASSET_VERSION}`).then((response) => {
    if (!response.ok) throw new Error(`字形数据 HTTP ${response.status}`);
    return response.json();
  })
])
  .then(([data, allGlyphs]) => {
    const config = allGlyphs.variants[variantSlug];
    if (!config) throw new Error(`未知字体方向：${variantSlug}`);
    title.textContent = config.name;
    description.textContent = config.description;
    fontName.textContent = config.fontLabel;
    depth.textContent = `${Math.round(config.depthMeters * 1000)} mm 真挤出`;
    if (roomCount) roomCount.textContent = `${data.labels.length} 个具体房间名`;
    document.documentElement.style.setProperty("--accent", config.accentColor);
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
