import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  Vector2,
  Vector3,
} from "three";
import { PARK_MODEL } from "../../data/parkModel";
import { mergeNonIndexed, smoothPolyline } from "../utils/geometry";

const WALKWAY_OFFSET_X = 11;

const WALKWAY_OFFSET_Z = -72;

const WALKWAY_SIMPLIFY_TOLERANCE = 0.1;

const WALKWAY_SMOOTH_SEGMENTS = 5;

const WALKWAY_TRIM_BOTTOM = 0.06;

const WALKWAY_TRIM_TOP = 0.26;

/** Distance from point (px, pz) to segment a-b. */
function pointSegmentDistance(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  const ratio =
    lengthSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lengthSq)) : 0;
  return Math.hypot(px - (ax + ratio * dx), pz - (az + ratio * dz));
}

/** Douglas-Peucker polyline simplification. */
function simplifyPolyline(points, tolerance) {
  const count = points.length;
  if (count < 3) {
    return points.map((point) => [point[0], point[1]]);
  }
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack = [[0, count - 1]];

  while (stack.length > 0) {
    const [startIndex, endIndex] = stack.pop();
    let maxDist = 0;
    let maxIndex = -1;
    for (let i = startIndex + 1; i < endIndex; i++) {
      const dist = pointSegmentDistance(
        points[i][0],
        points[i][1],
        points[startIndex][0],
        points[startIndex][1],
        points[endIndex][0],
        points[endIndex][1],
      );

      if (dist > maxDist) {
        maxDist = dist;
        maxIndex = i;
      }
    }

    if (maxIndex >= 0 && maxDist > tolerance) {
      keep[maxIndex] = 1;
      stack.push([startIndex, maxIndex], [maxIndex, endIndex]);
    }
  }

  const result = [];
  for (let i = 0; i < count; i++) {
    if (keep[i]) {
      result.push([points[i][0], points[i][1]]);
    }
  }
  return result;
}

/** Extrude a flat ribbon (box section) along a 2D path between bottomY and topY. */
function buildRibbonGeometry(path, halfWidth, bottomY, topY) {
  const count = path.length;
  const leftTop = [];
  const rightTop = [];
  const leftBottom = [];
  const rightBottom = [];
  for (let i = 0; i < count; i++) {
    const point = path[i];
    const prev = path[Math.max(0, i - 1)];
    const next = path[Math.min(count - 1, i + 1)];
    const tangentX = next.x - prev.x;
    const tangentY = next.y - prev.y;
    const tangentLength = Math.hypot(tangentX, tangentY) || 1;
    const normalX = -tangentY / tangentLength;
    const normalY = tangentX / tangentLength;
    const leftX = point.x + normalX * halfWidth;
    const leftZ = point.y + normalY * halfWidth;
    const rightX = point.x - normalX * halfWidth;
    const rightZ = point.y - normalY * halfWidth;
    leftTop.push(leftX, topY, leftZ);
    rightTop.push(rightX, topY, rightZ);
    leftBottom.push(leftX, bottomY, leftZ);
    rightBottom.push(rightX, bottomY, rightZ);
  }
  const positions = [];

  const pushTriangle = (va, vb, vc) => {
    positions.push(va[0], va[1], va[2], vb[0], vb[1], vb[2], vc[0], vc[1], vc[2]);
  };

  const vertexAt = (buffer, index) => [
    buffer[index * 3],
    buffer[index * 3 + 1],
    buffer[index * 3 + 2],
  ];

  for (let i = 0; i < count - 1; i++) {
    pushTriangle(vertexAt(leftTop, i), vertexAt(leftTop, i + 1), vertexAt(rightTop, i + 1));
    pushTriangle(vertexAt(leftTop, i), vertexAt(rightTop, i + 1), vertexAt(rightTop, i));
    pushTriangle(
      vertexAt(leftBottom, i),
      vertexAt(rightBottom, i + 1),
      vertexAt(leftBottom, i + 1),
    );
    pushTriangle(vertexAt(leftBottom, i), vertexAt(rightBottom, i), vertexAt(rightBottom, i + 1));
    pushTriangle(vertexAt(leftTop, i), vertexAt(leftBottom, i), vertexAt(leftTop, i + 1));
    pushTriangle(vertexAt(leftBottom, i), vertexAt(leftBottom, i + 1), vertexAt(leftTop, i + 1));
    pushTriangle(vertexAt(rightTop, i), vertexAt(rightTop, i + 1), vertexAt(rightBottom, i));
    pushTriangle(vertexAt(rightBottom, i), vertexAt(rightTop, i + 1), vertexAt(rightBottom, i + 1));
  }
  const last = count - 1;
  pushTriangle(vertexAt(leftTop, 0), vertexAt(rightTop, 0), vertexAt(rightBottom, 0));
  pushTriangle(vertexAt(leftTop, 0), vertexAt(rightBottom, 0), vertexAt(leftBottom, 0));
  pushTriangle(vertexAt(leftTop, last), vertexAt(leftBottom, last), vertexAt(rightBottom, last));
  pushTriangle(vertexAt(leftTop, last), vertexAt(rightBottom, last), vertexAt(rightTop, last));
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Cumulative arc lengths along a polyline. */
function cumulativeLengths(points) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1] + points[i].distanceTo(points[i - 1]));
  }
  return lengths;
}

/** Sample position + normal on a polyline at a given arc distance. */
function samplePolylineAt(points, lengths, distance) {
  let segment = 0;

  while (segment < points.length - 2 && lengths[segment + 1] < distance) {
    segment++;
  }

  const segmentLength = Math.max(0.000001 /* 1e-6 */, lengths[segment + 1] - lengths[segment]);
  const ratio = Math.min(1, Math.max(0, (distance - lengths[segment]) / segmentLength));
  const start = points[segment];
  const end = points[segment + 1];
  const before = points[Math.max(0, segment - 1)];
  const after = points[Math.min(points.length - 1, segment + 2)];
  const tangentX = after.x - before.x;
  const tangentY = after.y - before.y;
  const tangentLength = Math.hypot(tangentX, tangentY) || 1;
  return {
    x: start.x + (end.x - start.x) * ratio,
    z: start.y + (end.y - start.y) * ratio,
    nx: -tangentY / tangentLength,
    nz: tangentX / tangentLength,
  };
}

/** Ensure normal/uv and add a zeroed aFloorIndex attribute so walkway pieces share building materials. */
function prepareWalkwayGeometry(geometry) {
  const vertexCount = geometry.attributes.position.count;

  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }

  if (!geometry.attributes.uv) {
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array(vertexCount * 2), 2));
  }

  geometry.setAttribute("aFloorIndex", new BufferAttribute(new Float32Array(vertexCount), 1));
  return geometry;
}

/** Build the covered walkway (corridor 13): roof, trims, fins and leaning columns. */
export function buildCoveredWalkway(scene, materials) {
  const group = new Group();
  group.name = "covered-walkway";
  scene.add(group);

  const corridor = PARK_MODEL.corridors.find((item) => item.id === "13");

  const route = corridor?.route ?? [];
  if (!corridor || route.length < 2) {
    return {
      group: group,
      dispose: () => disposeWalkwayGroup(scene, group),
    };
  }
  const width = corridor.width_m ?? 3;

  const roof = corridor.roof ?? {
    z0: 3.4,
    thickness_m: 0.4,
    overhang_m: 0.6,
  };

  const columns = corridor.columns ?? {
    spacing_m: 6,
    size_m: 0.5,
    lean_m: 1,
  };

  const routePoints = route.map((node) => [
    WALKWAY_OFFSET_X + node.pos[0],
    WALKWAY_OFFSET_Z - node.pos[1],
  ]);

  const path = smoothPolyline(
    simplifyPolyline(routePoints, WALKWAY_SIMPLIFY_TOLERANCE),
    WALKWAY_SMOOTH_SEGMENTS,
  );
  const lengths = cumulativeLengths(path);
  const totalLength = lengths[lengths.length - 1];
  const buckets = new Map();

  const addPiece = (materialKey, pieceGeometry) => {
    const prepared = prepareWalkwayGeometry(pieceGeometry);
    const bucket = buckets.get(materialKey);

    if (bucket) {
      bucket.push(prepared);
    } else {
      buckets.set(materialKey, [prepared]);
    }
  };

  addPiece(
    "trimWhite",
    buildRibbonGeometry(path, width / 2, WALKWAY_TRIM_BOTTOM, WALKWAY_TRIM_TOP),
  );
  const roofHalfWidth = width / 2 + roof.overhang_m;
  addPiece("roof", buildRibbonGeometry(path, roofHalfWidth, roof.z0, roof.z0 + roof.thickness_m));

  const offsetPath = (points, offset) =>
    points.map((point, index) => {
      const prev = points[Math.max(0, index - 1)];
      const next = points[Math.min(points.length - 1, index + 1)];
      const tangentX = next.x - prev.x;
      const tangentY = next.y - prev.y;
      const tangentLength = Math.hypot(tangentX, tangentY) || 1;
      return new Vector2(
        point.x + (-tangentY / tangentLength) * offset,
        point.y + (tangentX / tangentLength) * offset,
      );
    });

  const finY = roof.z0 + roof.thickness_m;
  for (const side of [-1, 1]) {
    addPiece(
      "fin",
      buildRibbonGeometry(offsetPath(path, side * (roofHalfWidth - 0.14)), 0.1, finY, finY + 0.07),
    );
  }
  const columnCount = Math.max(1, Math.round(totalLength / columns.spacing_m));
  const columnSpacing = totalLength / columnCount;
  const lean = Math.min(columns.lean_m, roofHalfWidth - 0.05);
  const baseOffset = roofHalfWidth - lean;
  const columnLength = Math.hypot(lean, roof.z0);
  const up = new Vector3(0, 1, 0);
  const unitScale = new Vector3(1, 1, 1);
  const base = new Vector3();
  const top = new Vector3();
  const direction = new Vector3();
  const quaternion = new Quaternion();
  const matrix = new Matrix4();
  for (let i = 0; i <= columnCount; i++) {
    const sample = samplePolylineAt(path, lengths, i * columnSpacing);
    for (const sideSign of [-1, 1]) {
      const offsetX = sample.nx * sideSign;
      const offsetZ = sample.nz * sideSign;
      base.set(sample.x + offsetX * baseOffset, 0, sample.z + offsetZ * baseOffset);
      top.set(sample.x + offsetX * roofHalfWidth, roof.z0, sample.z + offsetZ * roofHalfWidth);
      direction.subVectors(top, base).normalize();
      quaternion.setFromUnitVectors(up, direction);
      matrix.compose(base, quaternion, unitScale);
      const columnGeometry = new BoxGeometry(columns.size_m, columnLength, columns.size_m);
      columnGeometry.translate(0, columnLength / 2, 0);
      columnGeometry.applyMatrix4(matrix);
      addPiece("metal", columnGeometry);
    }
  }
  for (const [materialKey, geometries] of buckets) {
    const mesh = new Mesh(mergeNonIndexed(geometries), materials[materialKey]);
    mesh.name = `covered-walkway-${materialKey}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return {
    group: group,
    dispose: () => disposeWalkwayGroup(scene, group),
  };
}

/** Dispose all mesh geometries in a group and remove it from the scene. */
function disposeWalkwayGroup(scene, group) {
  group.traverse((child) => {
    if (child instanceof Mesh) {
      child.geometry.dispose();
    }
  });

  scene.remove(group);
}
