import { BufferAttribute, Path } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  createFootprintShape,
  createRoundedRectShape,
  ensureNonIndexed,
  extrudeShapeUp,
} from "../utils/geometry";

/** Collects per-material geometries (with aFloorIndex) and merges them. */
export class FloorGeometryBatch {
  map = new Map();
  add(materialKey, geometry, floorIndex) {
    const prepared = ensureNonIndexed(geometry);
    const vertexCount = prepared.attributes.position.count;

    if (!prepared.attributes.normal) {
      prepared.computeVertexNormals();
    }

    if (!prepared.attributes.uv) {
      prepared.setAttribute("uv", new BufferAttribute(new Float32Array(vertexCount * 2), 2));
    }

    const floorIndices = new Float32Array(vertexCount);
    floorIndices.fill(floorIndex);
    prepared.setAttribute("aFloorIndex", new BufferAttribute(floorIndices, 1));
    const bucket = this.map.get(materialKey);

    if (bucket) {
      bucket.push(prepared);
    } else {
      this.map.set(materialKey, [prepared]);
    }
  }
  merge() {
    const merged = new Map();
    for (const [materialKey, geometries] of this.map) {
      if (!geometries.length) {
        continue;
      }
      const geometry = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);

      if (geometry) {
        merged.set(materialKey, geometry);
      }
    }
    return merged;
  }
}

export const BUILDING_KIND_STYLES = {
  canteen: {
    corner: 3,
    glassRatio: 0.5,
    glassProtrude: 0.55,
    slabProtrude: 0.95,
    slabHeight: 1.15,
    finSpacing: 0,
    sailStrips: 0,
    warmBands: false,
    parapet: 1.3,
    podiumFloors: 0,
    podiumInflate: 0,
  },
  officeLow: {
    corner: 2,
    glassRatio: 0.46,
    glassProtrude: 0.32,
    slabProtrude: 0.55,
    slabHeight: 0.8,
    finSpacing: 0,
    sailStrips: 0,
    warmBands: false,
    parapet: 1.05,
    podiumFloors: 1,
    podiumInflate: 3.2,
    topStepFloors: 1,
    topStepInset: 3.5,
  },
  hotel: {
    corner: 2.4,
    glassRatio: 0.4,
    glassProtrude: 0.5,
    slabProtrude: 0.9,
    slabHeight: 1,
    finSpacing: 0,
    sailStrips: 0,
    warmBands: true,
    parapet: 1.2,
    podiumFloors: 2,
    podiumInflate: 3.6,
    topStepFloors: 1,
    topStepInset: 4,
  },
  podium: {
    corner: 1.6,
    glassRatio: 0.28,
    glassProtrude: 0.25,
    slabProtrude: 0.5,
    slabHeight: 0.75,
    finSpacing: 0,
    sailStrips: 0,
    warmBands: false,
    parapet: 1.5,
    podiumFloors: 0,
    podiumInflate: 0,
  },
  tower: {
    corner: 1.4,
    glassRatio: 0.62,
    glassProtrude: 0.26,
    slabProtrude: 0.45,
    slabHeight: 0.62,
    finSpacing: 2.6,
    sailStrips: 3,
    warmBands: false,
    parapet: 1.1,
    podiumFloors: 2,
    podiumInflate: 5.5,
    balconyProtrude: 0.9,
    balconyCorner: 4.2,
    balconyRail: 0.62,
  },
  towerSlab: {
    corner: 1.6,
    glassRatio: 0.6,
    glassProtrude: 0.3,
    slabProtrude: 0.5,
    slabHeight: 0.64,
    finSpacing: 2.8,
    sailStrips: 4,
    warmBands: false,
    parapet: 1.1,
    podiumFloors: 2,
    podiumInflate: 5.5,
  },
};

/** Sample points along a footprint edge with outward normals (used for fins / strips). */
function sampleFootprintEdges(width, depth, inflate, cutRatio = 0) {
  const samples = [];
  const minX = -width / 2 - inflate;
  const maxX = width / 2 + inflate - cutRatio * width;
  const halfDepth = depth / 2 + inflate;
  const spanX = maxX - minX;
  const countX = Math.max(2, Math.round(spanX / 2.6));
  const countZ = Math.max(2, Math.round(depth / 2.6));
  for (let i = 0; i < countX; i++) {
    const x = minX + ((i + 0.5) * spanX) / countX;

    samples.push({
      x: x,
      z: halfDepth,
      nx: 0,
      nz: 1,
    });

    samples.push({
      x: x,
      z: -halfDepth,
      nx: 0,
      nz: -1,
    });
  }
  for (let i = 0; i < countZ; i++) {
    const z = -depth / 2 + ((i + 0.5) * depth) / countZ;

    samples.push({
      x: maxX,
      z: z,
      nx: 1,
      nz: 0,
    });

    samples.push({
      x: minX,
      z: z,
      nx: -1,
      nz: 0,
    });
  }
  return samples;
}

/** Ring shape: outer footprint shape with an inner hole inset by thickness. */
export function createRingShape(shapeAt, inflate, thickness, atHeight) {
  const outer = shapeAt(inflate, atHeight);
  const innerPoints = shapeAt(inflate - thickness, atHeight).getPoints(16);
  const hole = new Path();
  hole.moveTo(innerPoints[0].x, innerPoints[0].y);
  for (let i = 1; i < innerPoints.length; i++) {
    hole.lineTo(innerPoints[i].x, innerPoints[i].y);
  }
  hole.closePath();
  outer.holes.push(hole);
  return outer;
}

export function createBuildingFootprint(building) {
  const [width, depth] = building.size;
  const corner = BUILDING_KIND_STYLES[building.kind].corner;
  const topCutFloors = building.topCutFloors ?? 0;
  const floorHeight = building.height / building.floorCount;
  const taperStartY = building.height - topCutFloors * floorHeight;

  const taperAt = (y) => {
    if (topCutFloors <= 0 || y <= taperStartY) {
      return 0;
    }
    const progress = Math.min(1, (y - taperStartY) / (building.height - taperStartY));
    return Math.sin(progress * Math.PI * 0.5) * 0.42;
  };

  return building.kind === "towerSlab" || topCutFloors > 0
    ? {
        shapeAt: (inflate, atHeight = 0) =>
          createFootprintShape(width, depth, corner, inflate, taperAt(atHeight)),
        outerArc:
          building.kind === "towerSlab"
            ? sampleFootprintEdges(width, depth, 0).filter((sample) => sample.nz === 1)
            : null,
        edgeSamples: (inflate, atHeight = 0) =>
          sampleFootprintEdges(width, depth, inflate, taperAt(atHeight)),
      }
    : {
        shapeAt: (inflate) =>
          createRoundedRectShape(width + inflate * 2, depth + inflate * 2, corner + inflate),
        outerArc: null,
        edgeSamples: (inflate) => sampleFootprintEdges(width, depth, inflate),
      };
}

export function computeShapeCenterOffset(shape) {
  const geometry = extrudeShapeUp(shape, 1);
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;

  const offset = {
    x: -(box.min.x + box.max.x) / 2,
    z: -(box.min.z + box.max.z) / 2,
  };

  geometry.dispose();
  return offset;
}

export function getPodiumInflate(kind) {
  return BUILDING_KIND_STYLES[kind].podiumInflate;
}
