import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  ExtrudeGeometry,
  Shape,
  Vector2,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Smooth a 2D polyline [[x, z], ...] with a Catmull-Rom curve; returns Vector2 samples. */
export function smoothPolyline(points, segmentsPerSpan = 8) {
  if (points.length < 2) {
    return points.map(([x, z]) => new Vector2(x, z));
  }

  const curve = new CatmullRomCurve3(
    points.map(([x, z]) => new Vector3(x, 0, z)),
    false,
    "catmullrom",
    0.4,
  );

  const sampleCount = Math.max(2, (points.length - 1) * segmentsPerSpan);
  return curve.getPoints(sampleCount).map((point) => new Vector2(point.x, point.z));
}

/** Flat road ribbon geometry along a polyline (width, y elevation), UV v = distance / width. */
export function createRoadRibbonGeometry(points, width, elevation = 0, segmentsPerSpan = 8) {
  const samples = smoothPolyline(points, segmentsPerSpan);
  const halfWidth = width / 2;
  const positions = [];
  const uvs = [];
  const normals = [];
  const indices = [];
  let distance = 0;

  samples.forEach((point, i) => {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.y - prev.y;
    const length = Math.hypot(dx, dz) || 1;
    const nx = -dz / length;
    const nz = dx / length;

    if (i > 0) {
      distance += Math.hypot(point.x - prev.x, point.y - prev.y);
    }

    positions.push(point.x + nx * halfWidth, elevation, point.y + nz * halfWidth);
    positions.push(point.x - nx * halfWidth, elevation, point.y - nz * halfWidth);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, distance / width, 1, distance / width);

    if (i < samples.length - 1) {
      const base = i * 2;
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Rounded-rect Shape with optional inflate and right-side cut (for tapered top floors). */
export function createFootprintShape(width, depth, radius, inflate = 0, cutRatio = 0) {
  const minX = -width / 2 - inflate;
  const maxX = width / 2 + inflate - cutRatio * width;
  const halfDepth = depth / 2 + inflate;
  const cornerRadius = Math.max(
    0.01,
    Math.min(radius + inflate, (maxX - minX) * 0.45, halfDepth * 0.9),
  );
  const shape = new Shape();
  shape.moveTo(minX + cornerRadius, -halfDepth);
  shape.lineTo(maxX - cornerRadius, -halfDepth);
  shape.quadraticCurveTo(maxX, -halfDepth, maxX, -halfDepth + cornerRadius);
  shape.lineTo(maxX, halfDepth - cornerRadius);
  shape.quadraticCurveTo(maxX, halfDepth, maxX - cornerRadius, halfDepth);
  shape.lineTo(minX + cornerRadius, halfDepth);
  shape.quadraticCurveTo(minX, halfDepth, minX, halfDepth - cornerRadius);
  shape.lineTo(minX, -halfDepth + cornerRadius);
  shape.quadraticCurveTo(minX, -halfDepth, minX + cornerRadius, -halfDepth);
  shape.closePath();
  return shape;
}

/** Extrude a Shape upward (Y) by depth, with optional bevel. */
export function extrudeShapeUp(shape, depth, bevel = 0) {
  const geometry = new ExtrudeGeometry(shape, {
    depth: depth,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
    curveSegments: 12,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.computeVertexNormals();
  return geometry;
}

export function ensureNonIndexed(geometry) {
  return geometry.index ? geometry.toNonIndexed() : geometry;
}

/** Merge geometries as non-indexed and dispose the inputs. */
export function mergeNonIndexed(geometries) {
  const nonIndexed = geometries.map(ensureNonIndexed);
  const merged = mergeGeometries(nonIndexed, false);
  if (!merged) {
    throw new Error("mergeNonIndexed: 几何体属性不一致，合并失败");
  }
  for (const geometry of geometries) {
    if (geometry !== merged) {
      geometry.dispose();
    }
  }
  for (const geometry of nonIndexed) {
    if (geometry !== merged) {
      geometry.dispose();
    }
  }
  return merged;
}

/** Centered rounded-rectangle Shape. */
export function createRoundedRectShape(width, depth, radius) {
  const halfWidth = width / 2;
  const halfDepth = depth / 2;
  const cornerRadius = Math.min(radius, halfWidth * 0.9, halfDepth * 0.9);
  const shape = new Shape();
  shape.moveTo(-halfWidth + cornerRadius, -halfDepth);
  shape.lineTo(halfWidth - cornerRadius, -halfDepth);
  shape.quadraticCurveTo(halfWidth, -halfDepth, halfWidth, -halfDepth + cornerRadius);
  shape.lineTo(halfWidth, halfDepth - cornerRadius);
  shape.quadraticCurveTo(halfWidth, halfDepth, halfWidth - cornerRadius, halfDepth);
  shape.lineTo(-halfWidth + cornerRadius, halfDepth);
  shape.quadraticCurveTo(-halfWidth, halfDepth, -halfWidth, halfDepth - cornerRadius);
  shape.lineTo(-halfWidth, -halfDepth + cornerRadius);
  shape.quadraticCurveTo(-halfWidth, -halfDepth, -halfWidth + cornerRadius, -halfDepth);
  shape.closePath();
  return shape;
}

export function setFloorIndexAttribute(geometry, floorIndex) {
  const vertexCount = geometry.attributes.position.count;
  const floorIndices = new Float32Array(vertexCount);
  floorIndices.fill(floorIndex);
  geometry.setAttribute("aFloorIndex", new BufferAttribute(floorIndices, 1));
  return geometry;
}
