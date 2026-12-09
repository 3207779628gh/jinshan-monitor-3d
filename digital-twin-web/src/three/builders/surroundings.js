import {
  BoxGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Shape,
} from "three";
import { SURROUNDING_BLOCKS, SURROUNDING_ROADS } from "../../data/surroundings";
import { createRoadRibbonGeometry, extrudeShapeUp } from "../utils/geometry";
import { createSeededRandom } from "../utils/random";

const SURROUNDING_LEVELS = {
  block: 0.07,
  road: 0.18,
  dash: 0.2,
};

export function createSurroundings(scene, theme) {
  const group = new Group();
  group.name = "surroundings";
  scene.add(group);

  const roadMaterial = new MeshStandardMaterial({
    color: new Color(theme.material.asphalt),
    roughness: 0.9,
    metalness: 0.02,
  });

  const dashMaterial = new MeshStandardMaterial({
    color: new Color("#E8E4D8"),
    roughness: 0.7,
    metalness: 0,
  });

  const blockMaterial = new MeshStandardMaterial({
    color: new Color(theme.material.block),
    roughness: 0.95,
    metalness: 0,
  });

  for (const road of SURROUNDING_ROADS) {
    const roadMesh = new Mesh(
      createRoadRibbonGeometry(road.points, road.width, SURROUNDING_LEVELS.road, 10),
      roadMaterial,
    );
    roadMesh.name = `surrounding-road-${road.id}`;
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    if (road.arterial) {
      const dash = new Mesh(
        createRoadRibbonGeometry(road.points, 0.3, SURROUNDING_LEVELS.dash, 10),
        dashMaterial,
      );
      dash.name = `surrounding-road-dash-${road.id}`;
      group.add(dash);
    }
  }
  for (const block of SURROUNDING_BLOCKS) {
    const shape = new Shape();

    block.points.forEach(([x, z], index) => {
      if (index === 0) {
        shape.moveTo(x, -z);
      } else {
        shape.lineTo(x, -z);
      }
    });

    shape.closePath();
    const geometry = extrudeShapeUp(shape, 0.6);
    geometry.translate(0, SURROUNDING_LEVELS.block - 0.6, 0);
    const mesh = new Mesh(geometry, blockMaterial);
    mesh.name = `surrounding-block-${block.id}`;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return {
    group: group,
    setVisible(visible) {
      group.visible = visible;
    },
    applyTheme(palette) {
      roadMaterial.color.set(palette.material.asphalt);
      blockMaterial.color.set(palette.material.block);
    },
    dispose() {
      group.traverse((child) => {
        if (child instanceof Mesh) {
          child.geometry.dispose();
        }
      });

      roadMaterial.dispose();
      dashMaterial.dispose();
      blockMaterial.dispose();
      scene.remove(group);
    },
  };
}

export function createDistantCity(scene, theme) {
  const random = createSeededRandom(880912);
  const count = 260;
  const geometry = new BoxGeometry(1, 1, 1);

  const material = new MeshStandardMaterial({
    color: new Color("#5A6270"),
    roughness: 0.85,
    metalness: 0.1,
    emissive: new Color(theme.emissive.cityFar.color),
    emissiveIntensity: theme.emissive.cityFar.intensity,
  });

  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = "distant-city";
  const matrix = new Matrix4();
  for (let i = 0; i < count; i++) {
    const cluster = i % 3;
    const angle = cluster === 0 ? 0.15 : cluster === 1 ? 0.75 : 1.15;
    const distance = 900 + random() * 900;
    const jitter = (random() - 0.5) * 1600;
    const x = Math.cos(angle * Math.PI) * distance * -1 + jitter;
    const z = Math.sin(angle * Math.PI) * distance;
    const width = 18 + random() * 34;
    const depth = 18 + random() * 34;
    const height = 26 + random() * 130 * (random() > 0.82 ? 2.4 : 1);
    matrix.makeScale(width, height, depth);
    matrix.setPosition(x, height / 2 - 2, z);
    mesh.setMatrixAt(i, matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  scene.add(mesh);

  return {
    mesh: mesh,
    material: material,
    applyTheme(palette) {
      material.emissive.set(palette.emissive.cityFar.color);
      material.emissiveIntensity = palette.emissive.cityFar.intensity;

      material.color.set(palette.emissive.cityFar.intensity > 0.5 ? "#2A303C" : "#5A6270");
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      scene.remove(mesh);
    },
  };
}
