import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial } from "three";
import { BUILDINGS } from "../../data/buildings";
import { buildArtworkHead } from "./artwork";
import { applyBrandSignTheme, buildBrandMarks } from "./brandMarks";
import {
  BUILDING_KIND_STYLES,
  FloorGeometryBatch,
  computeShapeCenterOffset,
  createBuildingFootprint,
  createRingShape,
} from "./buildingParts";
import { createBuildingMaterials } from "../materials/buildingMaterials";
import { createMediaFacadeMaterial } from "../materials/mediaFacadeMaterial";
import { createRoundedRectShape, extrudeShapeUp, setFloorIndexAttribute } from "../utils/geometry";
import { createSeededRandom } from "../utils/random";

function addSailStrips(batch, footprint, style, floor, baseY, floorHeight, offset) {
  const protrude = style.slabProtrude + 0.82;
  const stripGeometry = new BoxGeometry(0.55, floorHeight * 0.94, 0.32);
  stripGeometry.translate(0, floorHeight * 0.47, 0);

  const samples = footprint.outerArc
    ? footprint.edgeSamples(0, baseY + floorHeight).filter((sample) => sample.nz === 1)
    : footprint.edgeSamples(0, baseY + floorHeight);

  const anchors = [];
  for (let i = 0; i < style.sailStrips; i++) {
    const index = Math.min(
      samples.length - 1,
      Math.round(((i + 0.5) / style.sailStrips) * (samples.length - 1)),
    );
    anchors.push(samples[index]);
  }
  for (const anchor of anchors) {
    const strip = stripGeometry.clone();
    strip.rotateY(Math.atan2(anchor.nx, anchor.nz));
    strip.translate(
      anchor.x + anchor.nx * protrude + offset.x,
      baseY,
      anchor.z + anchor.nz * protrude + offset.z,
    );
    batch.add("sail", strip, floor);
  }
  stripGeometry.dispose();
}

const INVISIBLE_PICK_MATERIAL = new MeshBasicMaterial({
  visible: false,
});

/** Procedural building: floors, glass bands, fins, roof units, canopy, details, LED facade. */
function buildBuilding(building, materials, theme) {
  const style = BUILDING_KIND_STYLES[building.kind];
  const footprint = createBuildingFootprint(building);

  const { floorCount, height, detail } = building;

  const floorHeight = building.height / floorCount;
  const random = createSeededRandom(building.id.charCodeAt(1) * 7919 + 13);
  const batch = new FloorGeometryBatch();
  const offset = computeShapeCenterOffset(footprint.shapeAt(0));

  const place = (geometry, y) => {
    geometry.translate(offset.x, y, offset.z);
    return geometry;
  };

  if (style.podiumFloors > 0) {
    const podiumHeight = floorHeight * style.podiumFloors;
    batch.add(
      "wallDark",
      place(extrudeShapeUp(footprint.shapeAt(style.podiumInflate), podiumHeight), 0),
      1,
    );

    batch.add(
      "metal",
      place(extrudeShapeUp(footprint.shapeAt(style.podiumInflate + 1.6), 1), podiumHeight),
      style.podiumFloors,
    );

    batch.add(
      "glass",
      place(
        extrudeShapeUp(footprint.shapeAt(style.podiumInflate * 0.55), podiumHeight * 0.55),
        podiumHeight * 0.28,
      ),
      1,
    );
  }
  const glassHeight = floorHeight * style.glassRatio;
  const glassSill = floorHeight * (1 - style.glassRatio) * 0.55;
  const finGeometry = new BoxGeometry(0.42, floorHeight, 1.15);
  finGeometry.translate(0, floorHeight / 2, 0);
  const stepFloors = building.stepFloors ?? style.topStepFloors ?? 0;
  const stepInset = style.topStepInset ?? 0;

  const insetForFloor = (floor) =>
    stepFloors > 0 && floor > floorCount - stepFloors ? stepInset : 0;

  const balconyProtrude = style.balconyProtrude ?? 0;

  const finKey =
    materials.profile === "lattice"
      ? "lattice"
      : materials.profile === "vertical"
        ? "wallDark"
        : "metal";

  const finInflate =
    materials.profile === "vertical" && balconyProtrude > 0
      ? balconyProtrude + 0.45
      : style.slabProtrude + 0.55;

  const pierSamples =
    materials.profile === "warmH" && building.id === "b6"
      ? footprint.edgeSamples(style.slabProtrude + 0.2).filter((sample, index) => index % 2 === 0)
      : [];

  const pierGeometry = new BoxGeometry(0.3, floorHeight, 0.3);
  pierGeometry.translate(0, floorHeight / 2, 0);
  for (let floor = 1; floor <= floorCount; floor++) {
    const floorBase = (floor - 1) * floorHeight;
    const floorTop = floorBase + floorHeight;
    const inset = insetForFloor(floor);

    batch.add(
      "wallDark",
      place(
        extrudeShapeUp(footprint.shapeAt(style.slabProtrude + inset, floorTop), style.slabHeight),
        floorBase,
      ),
      floor,
    );

    batch.add(
      "wall",
      place(extrudeShapeUp(footprint.shapeAt(inset, floorTop), floorHeight), floorBase),
      floor,
    );
    batch.add(
      "glass",
      place(
        extrudeShapeUp(footprint.shapeAt(style.glassProtrude + inset, floorTop), glassHeight),
        floorBase + glassSill,
      ),
      floor,
    );

    if (balconyProtrude > 0 && floor > style.podiumFloors) {
      const balconyCorner = style.balconyCorner ?? 3;
      const railHeight = style.balconyRail ?? 0.6;
      const balconyWidth = building.size[0] + balconyProtrude * 2;
      const balconyDepth = building.size[1] + balconyProtrude * 2;
      batch.add(
        "wall",
        place(
          extrudeShapeUp(createRoundedRectShape(balconyWidth, balconyDepth, balconyCorner), 0.24),
          floorBase,
        ),
        floor,
      );

      batch.add(
        "glass",
        place(
          extrudeShapeUp(
            createRoundedRectShape(balconyWidth - 0.16, balconyDepth - 0.16, balconyCorner - 0.08),
            railHeight,
          ),
          floorBase + 0.24,
        ),
        floor,
      );
    }

    if (style.warmBands && floor <= 2) {
      batch.add(
        "hotelWarm",
        place(
          extrudeShapeUp(
            footprint.shapeAt(style.slabProtrude + 0.12, floorTop),
            floorHeight * 0.42,
          ),
          floorBase + floorHeight * 0.12,
        ),
        floor,
      );
    }

    if (style.finSpacing > 0) {
      footprint.edgeSamples(finInflate, floorTop).forEach((sample, index) => {
        const fin = finGeometry.clone();
        fin.rotateY(Math.atan2(sample.nx, sample.nz));
        fin.translate(sample.x + offset.x, floorBase, sample.z + offset.z);
        const key = materials.profile === "vertical" && index % 4 === 0 ? "fin" : finKey;
        batch.add(key, fin, floor);
      });
    }

    if (materials.profile === "warmH") {
      batch.add(
        "band",
        place(
          extrudeShapeUp(
            createRingShape(footprint.shapeAt, style.glassProtrude + 0.16 + inset, 0.22, floorTop),
            floorHeight * 0.13,
          ),
          floorBase + glassSill + glassHeight * 0.95,
        ),
        floor,
      );
    }

    for (const sample of pierSamples) {
      const pier = pierGeometry.clone();
      pier.rotateY(Math.atan2(sample.nx, sample.nz));
      pier.translate(sample.x + offset.x, floorBase, sample.z + offset.z);
      batch.add("band", pier, floor);
    }

    if (style.sailStrips > 0) {
      addSailStrips(batch, footprint, style, floor, floorBase, floorHeight, offset);
    }
  }
  finGeometry.dispose();
  pierGeometry.dispose();
  const topCutFloors = building.topCutFloors ?? 0;
  if (topCutFloors > 0) {
    for (let floor = floorCount - topCutFloors + 1; floor <= floorCount; floor++) {
      const topY = floor * floorHeight;

      batch.add(
        "wallDark",
        place(
          extrudeShapeUp(footprint.shapeAt(style.slabProtrude + 0.35, topY), style.parapet),
          topY,
        ),
        floor,
      );

      batch.add(
        "roof",
        place(extrudeShapeUp(footprint.shapeAt(style.slabProtrude - 0.4, topY), 0.5), topY - 0.5),
        floor,
      );

      batch.add(
        "crownWhite",
        place(
          extrudeShapeUp(
            createRingShape(footprint.shapeAt, style.slabProtrude + 0.45, 0.32, topY),
            0.45,
          ),
          topY + style.parapet,
        ),
        floor,
      );
    }
  } else {
    const roofInset = stepFloors > 0 ? stepInset : 0;

    batch.add(
      "wallDark",
      place(
        extrudeShapeUp(footprint.shapeAt(style.slabProtrude + 0.35 + roofInset), style.parapet),
        height,
      ),
      floorCount,
    );

    batch.add(
      "roof",
      place(
        extrudeShapeUp(footprint.shapeAt(style.slabProtrude - 0.4 + roofInset), 0.5),
        height - 0.5,
      ),
      floorCount,
    );
  }

  if (materials.profile === "vertical") {
    batch.add(
      "band",
      place(
        extrudeShapeUp(createRingShape(footprint.shapeAt, style.slabProtrude + 0.5, 0.45), 0.45),
        height + style.parapet,
      ),
      floorCount,
    );
  }

  if (building.id === "b9") {
    batch.add(
      "crownRed",
      place(
        extrudeShapeUp(
          createRingShape(footprint.shapeAt, style.slabProtrude + 0.4, 0.9, height),
          0.9,
        ),
        height - 0.25,
      ),
      floorCount,
    );
  }

  const roofUnitCount = building.roofUnits ?? 3;
  const roofY =
    topCutFloors > 0
      ? (floorCount - topCutFloors) * floorHeight + style.parapet
      : height + style.parapet;
  const roofShiftX = topCutFloors > 0 ? building.size[0] * 0.16 : 0;
  const spreadX = building.size[0] * 0.5 - (stepFloors > 0 ? stepInset : 0);
  const spreadZ = building.size[1] * 0.5 - (stepFloors > 0 ? stepInset : 0);
  for (let i = 0; i < roofUnitCount; i++) {
    const unitWidth = 3.4 + random() * 3.6;
    const unitDepth = 3 + random() * 3.2;
    const unitHeight = 1.8 + random() * 2.4;
    const unitX = (random() - 0.5) * spreadX - roofShiftX + offset.x;
    const unitZ = (random() - 0.5) * spreadZ + offset.z;
    const unitGeometry = new BoxGeometry(unitWidth, unitHeight, unitDepth);
    unitGeometry.translate(unitX, unitHeight / 2, unitZ);
    batch.add("roof", place(unitGeometry, roofY), floorCount);
    const fanGeometry = new CylinderGeometry(1, 1, 0.7, 10);
    fanGeometry.translate(unitX + 1.2, unitHeight + 0.35, unitZ);
    batch.add("metal", place(fanGeometry, roofY), floorCount);
  }
  const canopyHeight = Math.min(5.4, floorHeight * 1.15);
  const canopyWidth = Math.min(building.size[0] * 0.44, 22);
  const canopyGeometry = new BoxGeometry(canopyWidth, 0.7, 6.5);
  canopyGeometry.translate(0, 0, building.size[1] / 2 + 3.2);
  batch.add("metal", place(canopyGeometry, canopyHeight), 1);
  for (const x of [-canopyWidth / 2 + 1.2, canopyWidth / 2 - 1.2]) {
    const column = new CylinderGeometry(0.34, 0.34, canopyHeight, 8);
    column.translate(x, canopyHeight / 2, building.size[1] / 2 + 5.4);
    batch.add("metal", place(column, 0), 1);
  }
  if (detail) {
    const halfWidth = building.size[0] / 2;
    const halfDepth = building.size[1] / 2;
    if (detail.canopy) {
      const canopy = detail.canopy;
      const canopyBox = new BoxGeometry(canopy.width, canopy.y1 - canopy.y0, canopy.depth);
      canopyBox.translate(0, 0, halfDepth + canopy.depth / 2);
      batch.add("metal", place(canopyBox, canopy.y0), 1);
    }

    if (detail.roofOverhang) {
      batch.add(
        "roof",
        place(extrudeShapeUp(footprint.shapeAt(detail.roofOverhang, height), 0.9), height - 0.9),
        floorCount,
      );
    }

    if (detail.facadeTrim) {
      const trimWidth = Math.min(1.4, building.size[1] * 0.07);
      const trimGeometry = new BoxGeometry(trimWidth, building.height, 0.6);
      trimGeometry.translate(0, building.height / 2, 0);

      footprint.edgeSamples(0.35).forEach((sample, index) => {
        if (index % 2 !== 0 || (sample.nz === 1 && Math.abs(sample.x) < 7)) {
          return;
        }
        const trim = trimGeometry.clone();
        trim.rotateY(Math.atan2(sample.nx, sample.nz));
        trim.translate(sample.x + offset.x, 0, sample.z + offset.z);
        batch.add("trimWhite", trim, 1);
      });

      trimGeometry.dispose();
      const crownInflate = (detail.roofOverhang ?? 0) + 0.06;
      batch.add(
        "crownWhite",
        place(
          extrudeShapeUp(createRingShape(footprint.shapeAt, crownInflate, 0.36, height), 0.42),
          height - 0.62,
        ),
        floorCount,
      );
    }

    if (detail.door) {
      const door = detail.door;
      const faceX = (door.face ?? "x") === "x";
      const faceOffset = faceX ? halfWidth : halfDepth;
      const doorGeometry = new BoxGeometry(
        faceX ? 0.5 : door.width,
        door.height,
        faceX ? door.width : 0.5,
      );

      if (faceX) {
        doorGeometry.translate(faceOffset + 0.35, door.height / 2, 0);
      } else {
        doorGeometry.translate(0, door.height / 2, faceOffset + 0.35);
      }

      batch.add("glass", place(doorGeometry, 0), 1);

      if (detail.steps) {
        for (let s = 0; s < detail.steps; s++) {
          const stepGeometry = new BoxGeometry(
            faceX ? 0.5 : door.width,
            0.1,
            faceX ? door.width : 0.5,
          );

          const stepOffset = faceOffset + 1 + s * 0.5;

          if (faceX) {
            stepGeometry.translate(stepOffset, 0, 0);
          } else {
            stepGeometry.translate(0, 0, stepOffset);
          }

          batch.add("metal", place(stepGeometry, (detail.steps - s) * 0.1 - 0.1), 1);
        }
      }
    }
    if (detail.poolRatio) {
      const poolScale = 0.7 * Math.sqrt(detail.poolRatio);
      const poolGeometry = new BoxGeometry(
        building.size[0] * poolScale,
        0.35,
        building.size[1] * poolScale,
      );
      poolGeometry.translate(-building.size[0] * 0.16, 0, building.size[1] * 0.11);
      batch.add("glass", place(poolGeometry, height + style.parapet * 0.15), floorCount);
    }
  }
  const group = new Group();
  group.name = `building-${building.id}`;
  group.position.set(building.center[0], 0, building.center[1]);

  if (building.rotation) {
    group.rotation.y = building.rotation;
  }

  group.userData.pickId = building.id;
  group.userData.pickKind = "building";
  for (const [key, geometry] of batch.merge()) {
    const mesh = new Mesh(geometry, materials[key]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `${building.id}-${key}`;
    group.add(mesh);
  }
  const pickProxy = new Mesh(
    new BoxGeometry(building.size[0] + 7, building.height + 8, building.size[1] + 7),
    INVISIBLE_PICK_MATERIAL,
  );
  pickProxy.position.set(offset.x, building.height / 2, offset.z);
  pickProxy.name = `${building.id}-pick`;
  pickProxy.userData.pickId = building.id;
  pickProxy.userData.pickKind = "building";
  group.add(pickProxy);
  let media = null;
  if (building.detail?.led) {
    const { y0, y1, width } = building.detail.led;
    media = createMediaFacadeMaterial(theme);
    const ledGeometry = new BoxGeometry(0.4, y1 - y0, width);
    ledGeometry.translate(building.size[0] / 2 + 0.55, (y0 + y1) / 2, 0);
    const ledMesh = new Mesh(setFloorIndexAttribute(ledGeometry, 2), media.material);
    ledMesh.name = `${building.id}-media`;
    ledMesh.userData.pickId = building.id;
    ledMesh.userData.pickKind = "building";
    group.add(ledMesh);

    media.setGrid(Math.max(8, Math.round(width / 2.4)), Math.max(4, Math.round((y1 - y0) / 2.4)));
  }
  return {
    group: group,
    media: media,
  };
}

function buildSkybridge(materials, fromId, toId) {
  const group = new Group();
  group.name = `skybridge-${fromId}-${toId}`;

  const from = BUILDINGS.find((building) => building.id === fromId);

  const to = BUILDINGS.find((building) => building.id === toId);

  const dx = from.center[0] - to.center[0];
  const dz = from.center[1] - to.center[1];
  const length = Math.hypot(dx, dz);
  const midX = (from.center[0] + to.center[0]) / 2;
  const midZ = (from.center[1] + to.center[1]) / 2;
  const deckY = 8;
  const width = 8;
  const angle = -Math.atan2(dz, dx);
  const deck = new BoxGeometry(length, 0.7, width);
  deck.rotateY(angle);
  deck.translate(midX, deckY, midZ);
  group.add(new Mesh(deck, materials.wallDark));
  const enclosure = new BoxGeometry(length, 3.2, width - 0.4);
  enclosure.rotateY(angle);
  enclosure.translate(midX, deckY + 2, midZ);
  group.add(new Mesh(enclosure, materials.glass));
  const roof = new BoxGeometry(length + 1.2, 0.5, width + 0.8);
  roof.rotateY(angle);
  roof.translate(midX, deckY + 3.9, midZ);
  group.add(new Mesh(roof, materials.metal));
  for (const child of group.children) {
    child.castShadow = true;
    child.receiveShadow = true;
    child.userData.pickId = `skybridge-${fromId}-${toId}`;
    child.userData.pickKind = "device";
  }
  return group;
}

function buildLinkBlock(materials, fromId, toId) {
  const group = new Group();
  group.name = `link-${fromId}-${toId}`;

  const from = BUILDINGS.find((building) => building.id === fromId);

  const to = BUILDINGS.find((building) => building.id === toId);

  const dx = to.center[0] - from.center[0];
  const dz = to.center[1] - from.center[1];
  const length = Math.hypot(dx, dz) - (from.size[0] + to.size[0]) / 2;
  const depth = Math.min(from.size[1], to.size[1]);
  const linkHeight = Math.min(from.height, to.height);
  const midX = (from.center[0] + to.center[0]) / 2;
  const midZ = (from.center[1] + to.center[1]) / 2;
  const angle = Math.atan2(-dz, dx);
  const body = new BoxGeometry(length, linkHeight, depth);
  body.rotateY(angle);
  body.translate(midX, linkHeight / 2, midZ);
  group.add(new Mesh(body, materials.wall));
  const glassBand = new BoxGeometry(length - 0.6, 2.6, depth + 0.3);
  glassBand.rotateY(angle);
  glassBand.translate(midX, linkHeight * 0.62, midZ);
  group.add(new Mesh(glassBand, materials.glass));
  const roof = new BoxGeometry(length + 0.9, 0.6, depth + 0.9);
  roof.rotateY(angle);
  roof.translate(midX, linkHeight + 0.3, midZ);
  group.add(new Mesh(roof, materials.metal));
  for (const child of group.children) {
    child.castShadow = true;
    child.receiveShadow = true;
    child.userData.pickId = `link-${fromId}-${toId}`;
    child.userData.pickKind = "device";
  }
  return group;
}

/** Build all park buildings, skybridges, artwork and brand marks; returns control API. */
export function buildBuildings(scene, theme) {
  const sharedUniforms = {
    uExplode: {
      value: 0,
    },
    uFocusFloor: {
      value: -1,
    },
    uFocusMix: {
      value: 0,
    },
    uTime: {
      value: 0,
    },
  };

  const materialSets = {
    warmH: createBuildingMaterials(theme, "warmH", sharedUniforms),
    lattice: createBuildingMaterials(theme, "lattice", sharedUniforms),
    vertical: createBuildingMaterials(theme, "vertical", sharedUniforms),
    neutral: createBuildingMaterials(theme, "neutral", sharedUniforms),
  };

  const allSets = Object.values(materialSets);
  const neutralMaterials = materialSets.neutral;
  const rootGroup = new Group();
  rootGroup.name = "buildings";
  const mediaFacades = [];
  const groupsById = new Map();
  for (const building of BUILDINGS) {
    const { group, media } = buildBuilding(
      building,
      materialSets[building.nightStyle ?? "neutral"],
      theme,
    );

    if (media) {
      media.setExplodeUniform(sharedUniforms.uExplode);
      mediaFacades.push(media);
    }

    groupsById.set(building.id, group);
    rootGroup.add(group);
  }
  rootGroup.add(buildSkybridge(neutralMaterials, "b2", "b3"));
  rootGroup.add(buildSkybridge(neutralMaterials, "b4", "b5"));
  rootGroup.add(buildLinkBlock(neutralMaterials, "b6", "b7"));
  rootGroup.add(buildArtworkHead(neutralMaterials));
  rootGroup.add(buildBrandMarks());
  scene.add(rootGroup);

  return {
    group: rootGroup,
    materials: neutralMaterials,
    pickables: [rootGroup],
    applyTheme(nextTheme) {
      applyBrandSignTheme(nextTheme);
      for (const set of allSets) {
        set.applyTheme(nextTheme);
      }
      for (const media of mediaFacades) {
        media.applyTheme(nextTheme);
      }
    },
    update(time) {
      sharedUniforms.uTime.value = time;
      for (const media of mediaFacades) {
        media.update(time);
      }
    },
    setExplode(amount) {
      sharedUniforms.uExplode.value = amount;
    },
    setFocusFloor(floor) {
      sharedUniforms.uFocusFloor.value = floor ?? -1;
      sharedUniforms.uFocusMix.value = floor === null ? 0 : 1;
    },
    setClippingPlanes(planes) {
      for (const set of allSets) {
        set.setClippingPlanes(planes);
      }
      for (const media of mediaFacades) {
        media.material.clippingPlanes = planes.length ? planes : null;
        media.material.needsUpdate = true;
      }
    },
    getBuildingObjects(buildingId) {
      const buildingGroup = groupsById.get(buildingId);
      return buildingGroup
        ? buildingGroup.children.filter((child) => child.name !== `${buildingId}-pick`)
        : [];
    },
    dispose() {
      for (const media of mediaFacades) {
        media.dispose();
      }
      for (const set of allSets) {
        set.dispose();
      }

      rootGroup.traverse((object) => {
        if (object instanceof Mesh && object.geometry) {
          object.geometry.dispose();
        }
      });

      scene.remove(rootGroup);
    },
  };
}
