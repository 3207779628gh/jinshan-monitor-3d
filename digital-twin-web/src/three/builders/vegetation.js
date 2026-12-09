import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  Object3D,
} from "three";
import { BUILDINGS } from "../../data/buildings";
import {
  FENCED_ZONES,
  LAWN_LOOP_PATH,
  PARK_BOUNDARY,
  ROADS,
  SITE_FEATURES,
  TREE_ZONES,
} from "../../data/parkLayout";
import { SURROUNDING_ROADS } from "../../data/surroundings";
import { getPodiumInflate } from "./buildingParts";
import { mergeNonIndexed } from "../utils/geometry";
import { createSeededRandom } from "../utils/random";

const TREE_BUILDING_CLEARANCE = 1.2;

const TREE_ROAD_CLEARANCE = 1.8;

const TREE_AREA_CLEARANCE = 1.5;

function distanceToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  const projection =
    lengthSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lengthSq)) : 0;
  return Math.hypot(px - (ax + projection * dx), pz - (az + projection * dz));
}

function distanceToPolyline(x, z, points) {
  let minDistance = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    minDistance = Math.min(
      minDistance,
      distanceToSegment(x, z, points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]),
    );
  }
  return minDistance;
}

/** Point-in-polygon test (ray casting). */
function isPointInParkPolygon(x, z, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i];
    const [xj, zj] = polygon[j];

    if (zi > z != zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function isPointInRotatedRect(x, z, center, size, rotation) {
  const dx = x - center[0];
  const dz = z - center[1];
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const localX = dx * cos - dz * sin;
  const localZ = dx * sin + dz * cos;
  return Math.abs(localX) <= size[0] / 2 && Math.abs(localZ) <= size[1] / 2;
}

const TREE_BLOCKING_ROADS = [
  ...ROADS.map((road) => ({
    points: road.points,
    half: road.width / 2,
  })),
  ...SURROUNDING_ROADS.map((road) => ({
    points: road.points,
    half: road.width / 2,
  })),
];

const TREE_BLOCKING_AREAS = [
  {
    center: SITE_FEATURES.pitch.center,
    size: SITE_FEATURES.pitch.size,
    rotation: 0,
  },
  {
    center: SITE_FEATURES.basketball.center,
    size: SITE_FEATURES.basketball.size,
    rotation: SITE_FEATURES.basketball.rotation,
  },
  {
    center: SITE_FEATURES.plaza.center,
    size: SITE_FEATURES.plaza.size,
    rotation: 0,
  },
];

/** True if a tree may be placed at (x, z): inside park, clear of buildings, roads, courts. */
function isTreeSpotFree(x, z) {
  if (!isPointInParkPolygon(x, z, PARK_BOUNDARY)) {
    return false;
  }
  for (const building of BUILDINGS) {
    const clearance = getPodiumInflate(building.kind) + TREE_BUILDING_CLEARANCE;
    if (
      isPointInRotatedRect(
        x,
        z,
        building.center,
        [building.size[0] + clearance * 2, building.size[1] + clearance * 2],
        building.rotation ?? 0,
      )
    ) {
      return false;
    }
  }
  for (const corridor of TREE_BLOCKING_ROADS) {
    if (distanceToPolyline(x, z, corridor.points) < corridor.half + TREE_ROAD_CLEARANCE) {
      return false;
    }
  }
  if (distanceToPolyline(x, z, LAWN_LOOP_PATH) < 1.8 + TREE_ROAD_CLEARANCE) {
    return false;
  }
  for (const area of TREE_BLOCKING_AREAS) {
    if (
      isPointInRotatedRect(
        x,
        z,
        area.center,
        [area.size[0] + TREE_AREA_CLEARANCE * 2, area.size[1] + TREE_AREA_CLEARANCE * 2],
        area.rotation,
      )
    ) {
      return false;
    }
  }
  for (const shelter of FENCED_ZONES) {
    if (
      isPointInRotatedRect(
        x,
        z,
        shelter.center,
        [shelter.size[0] + 2, shelter.size[1] + 2],
        shelter.rotation,
      )
    ) {
      return false;
    }
  }
  return true;
}

function pickTreeSpot(area, spread, random) {
  for (let attempt = 0; attempt < 26; attempt++) {
    const x = area.center[0] + (random() - 0.5) * area.size[0] * spread;
    const z = area.center[1] + (random() - 0.5) * area.size[1] * spread;
    if (isTreeSpotFree(x, z)) {
      return [x, z];
    }
  }
  return null;
}

function createPalmGeometry() {
  const trunk = new CylinderGeometry(0.17, 0.32, 9.4, 6, 1);
  trunk.translate(0, 4.7, 0);
  const fronds = [];
  const frondCount = 8;
  for (let i = 0; i < frondCount; i++) {
    const angle = (i / frondCount) * Math.PI * 2;
    const frond = new BoxGeometry(0.62, 0.07, 4.4);
    frond.translate(0, 0, 2);
    frond.rotateX(-0.42 - (i % 2) * 0.12);
    frond.rotateY(angle);
    frond.translate(0, 9.2, 0);
    fronds.push(frond);
  }
  const crown = new IcosahedronGeometry(0.75, 0);
  crown.translate(0, 9.2, 0);
  return mergeNonIndexed([trunk, ...fronds, crown]);
}

function createShrubGeometry() {
  return new IcosahedronGeometry(1, 1);
}

export function createVegetation(scene) {
  const group = new Group();
  group.name = "vegetation";
  scene.add(group);
  const random = createSeededRandom(19730808);

  const trunkMaterial = new MeshStandardMaterial({
    color: new Color("#6B5A44"),
    roughness: 0.95,
    metalness: 0,
  });

  const palmMaterial = new MeshStandardMaterial({
    color: new Color("#3F7A3A"),
    roughness: 0.9,
    metalness: 0,
    flatShading: true,
  });

  const shrubMaterial = new MeshStandardMaterial({
    color: new Color("#4A7A42"),
    roughness: 0.95,
    metalness: 0,
    flatShading: true,
  });

  const palmGeometry = createPalmGeometry();

  const palmCount = TREE_ZONES.reduce((sum, area) => sum + area.count, 0);

  const palms = new InstancedMesh(palmGeometry, palmMaterial, palmCount);
  palms.name = "palms";
  palms.castShadow = true;
  palms.receiveShadow = false;
  const dummy = new Object3D();
  let palmIndex = 0;
  for (const area of TREE_ZONES) {
    for (let i = 0; i < area.count; i++) {
      const spot = pickTreeSpot(area, 1, random);
      if (!spot) {
        continue;
      }
      dummy.position.set(spot[0], 0, spot[1]);
      dummy.rotation.set(0, random() * Math.PI * 2, 0);
      const scale = 0.78 + random() * 0.55;
      dummy.scale.set(scale, scale * (0.9 + random() * 0.3), scale);
      dummy.updateMatrix();
      palms.setMatrixAt(palmIndex++, dummy.matrix);
    }
  }
  palms.count = palmIndex;
  palms.instanceMatrix.needsUpdate = true;
  group.add(palms);
  const shrubGeometry = createShrubGeometry();
  const shrubCount = 150;
  const shrubs = new InstancedMesh(shrubGeometry, shrubMaterial, shrubCount);
  shrubs.name = "shrubs";
  shrubs.castShadow = true;
  let shrubIndex = 0;
  for (let i = 0; i < shrubCount; i++) {
    const area = TREE_ZONES[i % TREE_ZONES.length];
    const spot = pickTreeSpot(area, 1.15, random);
    if (!spot) {
      continue;
    }
    const scale = 1.1 + random() * 2.1;
    dummy.position.set(spot[0], scale * 0.62, spot[1]);
    dummy.rotation.set(random() * 0.4, random() * Math.PI * 2, random() * 0.4);
    dummy.scale.set(scale, scale * (0.6 + random() * 0.5), scale);
    dummy.updateMatrix();
    shrubs.setMatrixAt(shrubIndex++, dummy.matrix);
  }
  shrubs.count = shrubIndex;
  shrubs.instanceMatrix.needsUpdate = true;
  group.add(shrubs);

  const postMaterial = new MeshStandardMaterial({
    color: new Color("#5C6672"),
    roughness: 0.6,
    metalness: 0.5,
  });

  const roofMaterial = new MeshStandardMaterial({
    color: new Color("#8C97A3"),
    roughness: 0.55,
    metalness: 0.35,
    transparent: true,
    opacity: 0.82,
  });

  for (const shelter of FENCED_ZONES) {
    const shelterGroup = new Group();
    const postGeometry = new CylinderGeometry(0.09, 0.09, 2.6, 6);
    const postCount = Math.max(2, Math.round(shelter.size[0] / 7));
    for (let i = 0; i < postCount; i++) {
      const x = -shelter.size[0] / 2 + (i / (postCount - 1)) * shelter.size[0];
      for (const z of [-shelter.size[1] / 2, shelter.size[1] / 2]) {
        const post = new Mesh(postGeometry, postMaterial);
        post.position.set(x, 1.3, z);
        shelterGroup.add(post);
      }
    }
    const roof = new Mesh(
      new BoxGeometry(shelter.size[0], 0.1, shelter.size[1] + 1.2),
      roofMaterial,
    );
    roof.position.set(0, 2.68, 0);
    roof.castShadow = true;
    shelterGroup.add(roof);
    shelterGroup.position.set(shelter.center[0], 0, shelter.center[1]);
    shelterGroup.rotation.y = shelter.rotation;
    group.add(shelterGroup);
    postGeometry.dispose();
  }
  return {
    group: group,
    palmMaterial: palmMaterial,
    shrubMaterial: shrubMaterial,
    applyTheme(palette) {
      const isNight = palette.emissive.lamp.intensity > 0.3;
      palmMaterial.color.set(isNight ? "#1E3A20" : "#3F7A3A");
      shrubMaterial.color.set(isNight ? "#22401F" : "#4A7A42");
      trunkMaterial.color.set(isNight ? "#3A3228" : "#6B5A44");
    },
    dispose() {
      palmGeometry.dispose();
      shrubGeometry.dispose();
      trunkMaterial.dispose();
      palmMaterial.dispose();
      shrubMaterial.dispose();
      postMaterial.dispose();
      roofMaterial.dispose();

      group.traverse((child) => {
        if (child instanceof Mesh && child.geometry) {
          child.geometry.dispose();
        }
      });

      scene.remove(group);
    },
  };
}
