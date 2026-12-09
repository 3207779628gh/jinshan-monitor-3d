import {
  BoxGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  RingGeometry,
  Shape,
} from "three";
import { ARTERIAL_ROADS, GARAGES, PARK_BOUNDARY, SITE_FEATURES } from "../../data/parkLayout";
import { createRoadRibbonGeometry, extrudeShapeUp } from "../utils/geometry";

const PAVING_LEVELS = {
  base: 0.04,
  plaza: 0.08,
  lawn: 0.1,
  pitch: 0.13,
  road: 0.2,
  mark: 0.15,
};

function createPavingRoundedRect(width, depth, radius) {
  const halfWidth = width / 2;
  const halfDepth = depth / 2;
  const shape = new Shape();
  shape.moveTo(-halfWidth + radius, -halfDepth);
  shape.lineTo(halfWidth - radius, -halfDepth);
  shape.quadraticCurveTo(halfWidth, -halfDepth, halfWidth, -halfDepth + radius);
  shape.lineTo(halfWidth, halfDepth - radius);
  shape.quadraticCurveTo(halfWidth, halfDepth, halfWidth - radius, halfDepth);
  shape.lineTo(-halfWidth + radius, halfDepth);
  shape.quadraticCurveTo(-halfWidth, halfDepth, -halfWidth, halfDepth - radius);
  shape.lineTo(-halfWidth, -halfDepth + radius);
  shape.quadraticCurveTo(-halfWidth, -halfDepth, -halfWidth + radius, -halfDepth);
  shape.closePath();
  return shape;
}

const PARK_CENTROID = PARK_BOUNDARY.reduce(
  (sum, point) => [
    sum[0] + point[0] / PARK_BOUNDARY.length,
    sum[1] + point[1] / PARK_BOUNDARY.length,
  ],
  [0, 0],
);

export function createParkOutlineShape(scale) {
  const [centerX, centerZ] = PARK_CENTROID;
  const shape = new Shape();

  PARK_BOUNDARY.forEach(([x, z], index) => {
    const scaledX = centerX + (x - centerX) * scale;
    const scaledZ = centerZ + (z - centerZ) * scale;

    if (index === 0) {
      shape.moveTo(scaledX, -scaledZ);
    } else {
      shape.lineTo(scaledX, -scaledZ);
    }
  });

  shape.closePath();
  return shape;
}

function createGroundSlab(shape, y, material, name) {
  const geometry = extrudeShapeUp(shape, 0.6);
  geometry.translate(0, y - 0.6, 0);
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  return mesh;
}

function createLineFrame(width, depth, lineWidth, material, y) {
  const group = new Group();
  const horizontalGeometry = new BoxGeometry(width, 0.03, lineWidth);
  const verticalGeometry = new BoxGeometry(lineWidth, 0.03, depth);

  const addLine = (geometry, x, z) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = false;
    group.add(mesh);
    return mesh;
  };

  addLine(horizontalGeometry, 0, -depth / 2);
  addLine(horizontalGeometry, 0, depth / 2);
  addLine(verticalGeometry, -width / 2, 0);
  addLine(verticalGeometry, width / 2, 0);
  return group;
}

/** Ground paving: park base, lawn, football pitch, basketball court, plaza, roads, parking. */
export function createPaving(scene, theme) {
  const group = new Group();
  group.name = "paving";
  scene.add(group);
  const materials = {
    base: new MeshStandardMaterial({
      color: new Color(theme.material.grass),
      roughness: 1,
      metalness: 0,
    }),
    paving: new MeshStandardMaterial({
      color: new Color(theme.material.paving),
      roughness: 0.92,
      metalness: 0,
    }),
    road: new MeshStandardMaterial({
      color: new Color(theme.material.asphalt),
      roughness: 0.88,
      metalness: 0.02,
    }),
    lawn: new MeshStandardMaterial({
      color: new Color(theme.material.grass),
      roughness: 1,
      metalness: 0,
    }),
    pitch: new MeshStandardMaterial({
      color: new Color(theme.material.pitch),
      roughness: 1,
      metalness: 0,
    }),
    track: new MeshStandardMaterial({
      color: new Color(theme.material.track),
      roughness: 0.9,
      metalness: 0,
    }),
    court: new MeshStandardMaterial({
      color: new Color("#4A8046"),
      roughness: 0.95,
      metalness: 0,
    }),
    courtLine: new MeshStandardMaterial({
      color: new Color("#A5554A"),
      roughness: 0.92,
      metalness: 0,
    }),
    mark: new MeshStandardMaterial({
      color: new Color("#F2F4F0"),
      roughness: 0.7,
      metalness: 0,
    }),
  };
  group.add(
    createGroundSlab(createParkOutlineShape(1.07), PAVING_LEVELS.base, materials.base, "park-base"),
  );
  const perimeterShape = createParkOutlineShape(1.07);
  perimeterShape.holes.push(createParkOutlineShape(1.035));
  group.add(
    createGroundSlab(perimeterShape, PAVING_LEVELS.base + 0.02, materials.paving, "park-perimeter"),
  );
  const lawnShape = createPavingRoundedRect(
    SITE_FEATURES.lawn.size[0],
    SITE_FEATURES.lawn.size[1],
    30,
  );
  const lawn = createGroundSlab(lawnShape, PAVING_LEVELS.lawn, materials.lawn, "central-lawn");
  lawn.position.set(SITE_FEATURES.lawn.center[0], 0, SITE_FEATURES.lawn.center[1]);
  group.add(lawn);
  const [pitchWidth, pitchDepth] = SITE_FEATURES.pitch.size;
  const pitch = createGroundSlab(
    createPavingRoundedRect(pitchWidth, pitchDepth, 2),
    PAVING_LEVELS.pitch,
    materials.pitch,
    "football-pitch",
  );
  pitch.position.set(SITE_FEATURES.pitch.center[0], 0, SITE_FEATURES.pitch.center[1]);
  group.add(pitch);
  const pitchOutline = createLineFrame(
    pitchWidth - 2,
    pitchDepth - 2,
    0.14,
    materials.mark,
    PAVING_LEVELS.mark,
  );
  pitchOutline.position.set(SITE_FEATURES.pitch.center[0], 0, SITE_FEATURES.pitch.center[1]);
  group.add(pitchOutline);
  const halfwayLine = new Mesh(new BoxGeometry(pitchWidth - 2, 0.03, 0.14), materials.mark);
  halfwayLine.position.set(
    SITE_FEATURES.pitch.center[0],
    PAVING_LEVELS.mark,
    SITE_FEATURES.pitch.center[1],
  );
  group.add(halfwayLine);
  const centerCircle = new Mesh(new RingGeometry(2.9, 3.1, 48), materials.mark);
  centerCircle.rotation.x = -Math.PI / 2;
  centerCircle.position.set(
    SITE_FEATURES.pitch.center[0],
    PAVING_LEVELS.mark,
    SITE_FEATURES.pitch.center[1],
  );
  group.add(centerCircle);
  for (const side of [-1, 1]) {
    const penaltyBox = createLineFrame(7, 13, 0.14, materials.mark, PAVING_LEVELS.mark);

    penaltyBox.position.set(
      SITE_FEATURES.pitch.center[0] + side * ((pitchWidth - 2) / 2 - 3.5),
      0,
      SITE_FEATURES.pitch.center[1],
    );

    group.add(penaltyBox);
  }
  const [courtWidth, courtDepth] = SITE_FEATURES.basketball.size;
  const court = new Group();
  court.position.set(SITE_FEATURES.basketball.center[0], 0, SITE_FEATURES.basketball.center[1]);
  court.rotation.y = SITE_FEATURES.basketball.rotation;
  const courtSurface = createGroundSlab(
    createPavingRoundedRect(courtWidth, courtDepth, 1.5),
    PAVING_LEVELS.pitch,
    materials.court,
    "basketball-court",
  );
  court.add(courtSurface);
  const courtBorder = createLineFrame(
    courtWidth + 1,
    courtDepth + 1,
    1,
    materials.courtLine,
    PAVING_LEVELS.mark,
  );
  court.add(courtBorder);
  const courtLines = createLineFrame(
    courtWidth - 1.2,
    courtDepth - 1.2,
    0.12,
    materials.mark,
    PAVING_LEVELS.mark,
  );
  court.add(courtLines);
  const courtCircle = new Mesh(new RingGeometry(1.7, 1.82, 32), materials.mark);
  courtCircle.rotation.x = -Math.PI / 2;
  courtCircle.position.y = PAVING_LEVELS.mark;
  court.add(courtCircle);
  const hoopPostGeometry = new BoxGeometry(0.16, 3.2, 0.16);
  for (const side of [-1, 1]) {
    const hoopPost = new Mesh(hoopPostGeometry, materials.road);
    hoopPost.position.set(side * (courtWidth / 2 - 1.2), 1.6, 0);
    hoopPost.castShadow = true;
    court.add(hoopPost);
  }
  group.add(court);
  const plazaShape = createPavingRoundedRect(
    SITE_FEATURES.plaza.size[0],
    SITE_FEATURES.plaza.size[1],
    6,
  );
  const plaza = createGroundSlab(
    plazaShape,
    PAVING_LEVELS.plaza,
    materials.paving,
    "headquarters-plaza",
  );
  plaza.position.set(SITE_FEATURES.plaza.center[0], 0, SITE_FEATURES.plaza.center[1]);
  group.add(plaza);
  for (const road of ARTERIAL_ROADS) {
    const roadGeometry = createRoadRibbonGeometry(road.points, road.width, PAVING_LEVELS.road, 10);
    const roadMesh = new Mesh(roadGeometry, materials.road);
    roadMesh.name = `road-${road.id}`;
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    if (road.arterial) {
      const dashGeometry = createRoadRibbonGeometry(
        road.points,
        0.28,
        PAVING_LEVELS.road + 0.02,
        10,
      );

      const dashMaterial = new MeshStandardMaterial({
        color: new Color("#E8E4D8"),
        roughness: 0.7,
        metalness: 0,
      });

      const dash = new Mesh(dashGeometry, dashMaterial);
      dash.name = `road-dash-${road.id}`;
      group.add(dash);
    }
  }

  const slotMaterial = new MeshStandardMaterial({
    color: new Color("#D8D4C8"),
    roughness: 0.8,
    metalness: 0,
  });

  const parkingLots = [];
  const slotGeometry = new BoxGeometry(0.16, 0.02, 5.2);

  const slotCount = parkingLots.reduce((sum, lot) => sum + Math.floor(lot.size[0] / 2.8), 0);

  const parkingSlots = new InstancedMesh(slotGeometry, slotMaterial, slotCount);
  parkingSlots.name = "parking-slots";
  const dummy = new Object3D();
  const matrix = new Matrix4();
  let slotIndex = 0;
  for (const lot of parkingLots) {
    const lotMesh = createGroundSlab(
      createPavingRoundedRect(lot.size[0], lot.size[1], 2),
      PAVING_LEVELS.plaza,
      materials.road,
      "parking-lot",
    );
    lotMesh.position.set(lot.center[0], 0, lot.center[1]);
    lotMesh.rotation.y = lot.rot;
    group.add(lotMesh);
    const slots = Math.floor(lot.size[0] / 2.8);
    for (let i = 0; i < slots; i++) {
      dummy.position.set(-lot.size[0] / 2 + 1.4 + i * 2.8, PAVING_LEVELS.plaza + 0.03, 0);
      dummy.rotation.set(0, lot.rot, 0);
      dummy.updateMatrix();
      matrix.copy(dummy.matrix);

      matrix.setPosition(
        lot.center[0] + Math.cos(lot.rot) * dummy.position.x,
        PAVING_LEVELS.plaza + 0.03,
        lot.center[1] - Math.sin(lot.rot) * dummy.position.x,
      );

      parkingSlots.setMatrixAt(slotIndex++, matrix);
    }
  }
  parkingSlots.count = slotIndex;
  parkingSlots.instanceMatrix.needsUpdate = true;
  parkingSlots.receiveShadow = true;
  group.add(parkingSlots);
  const signMaterial = new MeshStandardMaterial({
    color: new Color("#3A4450"),
    roughness: 0.7,
    metalness: 0.4,
  });
  for (const entrance of GARAGES) {
    const post = new Mesh(new BoxGeometry(0.5, 3.4, 0.5), signMaterial);
    post.position.set(entrance.center[0], 1.7, entrance.center[1]);
    post.castShadow = true;
    group.add(post);
    const arm = new Mesh(new BoxGeometry(4.2, 0.18, 0.18), signMaterial);
    arm.position.set(entrance.center[0] + 2.1, 3.2, entrance.center[1]);
    arm.castShadow = true;
    group.add(arm);
  }
  return {
    group: group,
    applyTheme(palette) {
      materials.base.color.set(palette.material.grass);
      materials.paving.color.set(palette.material.paving);
      materials.road.color.set(palette.material.asphalt);
      materials.lawn.color.set(palette.material.grass);
      materials.pitch.color.set(palette.material.pitch);
      materials.track.color.set(palette.material.track);
    },
    dispose() {
      group.traverse((child) => {
        if (child instanceof Mesh) {
          child.geometry.dispose();
        }
      });
      for (const material of Object.values(materials)) {
        material.dispose();
      }
      slotMaterial.dispose();
      signMaterial.dispose();
      scene.remove(group);
    },
  };
}
