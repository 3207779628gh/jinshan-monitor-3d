import {
  AdditiveBlending,
  BoxGeometry,
  Euler,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Quaternion,
  RingGeometry,
} from "three";
import { PERIMETER_ARC, SITE_FEATURES } from "../../data/parkLayout";

const ARTWORK_DIMENSIONS = {
  width: 10.08,
  height: 12.06,
  depth: 8,
  tube: 0.05,
  grid: 0.4,
  archWidth: 4,
  archHeight: 4.8,
};

const ARTWORK_HEAD_PROFILE = [
  [0.27, 0],
  [0.275, 0.045],
  [0.31, 0.085],
  [0.365, 0.145],
  [0.415, 0.225],
  [0.455, 0.315],
  [0.485, 0.415],
  [0.5, 0.515],
  [0.5, 0.615],
  [0.482, 0.705],
  [0.44, 0.795],
  [0.365, 0.875],
  [0.255, 0.945],
  [0.13, 0.988],
  [0, 1],
  [-0.13, 0.988],
  [-0.255, 0.945],
  [-0.365, 0.875],
  [-0.44, 0.795],
  [-0.482, 0.705],
  [-0.5, 0.615],
  [-0.5, 0.515],
  [-0.485, 0.415],
  [-0.455, 0.315],
  [-0.415, 0.225],
  [-0.365, 0.145],
  [-0.31, 0.085],
  [-0.275, 0.045],
  [-0.27, 0],
];

/** Point-in-polygon test (ray casting). */
function isPointInPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];

    if (yi > y != yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** Whether (x, y) lies inside the artwork arch opening. */
function isInsideArchOpening(x, y) {
  const radius = ARTWORK_DIMENSIONS.archWidth / 2;
  const springY = ARTWORK_DIMENSIONS.archHeight - radius;
  if (y <= springY) {
    return Math.abs(x) <= radius;
  }
  const dy = y - springY;
  return x * x + dy * dy <= radius * radius;
}

function resamplePolygon(polygon, step) {
  const points = [];
  for (let i = 0; i < polygon.length; i++) {
    const [x0, y0] = polygon[i];
    const [x1, y1] = polygon[(i + 1) % polygon.length];
    const length = Math.hypot(x1 - x0, y1 - y0);
    const count = Math.max(1, Math.round(length / step));
    for (let j = 0; j < count; j++) {
      const ratio = j / count;
      points.push([x0 + (x1 - x0) * ratio, y0 + (y1 - y0) * ratio]);
    }
  }
  points.push([polygon[0][0], polygon[0][1]]);
  return points;
}

function createArchOutline(step) {
  const radius = ARTWORK_DIMENSIONS.archWidth / 2;
  const springY = ARTWORK_DIMENSIONS.archHeight - radius;

  const points = [
    [-radius, 0],
    [-radius, springY],
  ];

  const arcLength = Math.PI * radius;
  const segments = Math.max(6, Math.round(arcLength / step));
  for (let i = 0; i <= segments; i++) {
    const angle = Math.PI * (1 - i / segments);
    points.push([radius * Math.cos(angle), springY + radius * Math.sin(angle)]);
  }
  points.push([radius, 0]);
  return points;
}

function scanColumnSpans(x, outline, step) {
  const spans = [];
  const maxHeight = ARTWORK_DIMENSIONS.height;
  let spanStart = null;
  for (let y = 0; y <= maxHeight + step * 0.5; y += step) {
    const inside = isPointInPolygon(x, y, outline) && !isInsideArchOpening(x, y);

    if (inside && spanStart === null) {
      spanStart = y;
    } else if (!inside && spanStart !== null) {
      spans.push([spanStart, Math.min(y - step, maxHeight)]);
      spanStart = null;
    }
  }

  if (spanStart !== null) {
    spans.push([spanStart, maxHeight]);
  }

  return spans;
}

function scanRowSpans(y, outline, step) {
  const spans = [];
  const halfWidth = ARTWORK_DIMENSIONS.width / 2;
  let spanStart = null;
  for (let x = -5.04; x <= halfWidth + step * 0.5; x += step) {
    const inside = isPointInPolygon(x, y, outline) && !isInsideArchOpening(x, y);

    if (inside && spanStart === null) {
      spanStart = x;
    } else if (!inside && spanStart !== null) {
      spans.push([spanStart, Math.max(x - step, -5.04)]);
      spanStart = null;
    }
  }

  if (spanStart !== null) {
    spans.push([spanStart, halfWidth]);
  }

  return spans;
}

/** Kingsoft "head" artwork sculpture made of instanced square tubes. */
export function buildArtworkHead(materials) {
  const group = new Group();
  group.name = "artwork-head";
  const [centerX, centerZ] = SITE_FEATURES.art.center;
  group.position.set(centerX, 0, centerZ);
  const [targetX, targetZ] = PERIMETER_ARC.center;
  group.rotation.y = Math.atan2(targetX - centerX, targetZ - centerZ);

  const guideMaterial = new MeshBasicMaterial({
    color: 16777215,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    blending: AdditiveBlending,
  });

  const guideRing = new Mesh(new RingGeometry(6.6, 7.6, 72), guideMaterial);
  guideRing.name = "artwork-click-guide";
  guideRing.rotation.x = -Math.PI / 2;
  guideRing.position.y = 0.14;
  guideRing.userData.pickId = "artwork";
  guideRing.userData.pickKind = "device";

  guideRing.onBeforeRender = () => {
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.0016);
    guideMaterial.opacity = 0.16 + 0.26 * pulse;
    guideRing.scale.setScalar(1 + 0.035 * pulse);
  };

  group.add(guideRing);
  const { width, height, depth, tube, grid } = ARTWORK_DIMENSIONS;

  const outline = ARTWORK_HEAD_PROFILE.map(([u, v]) => [u * width, v * height]);

  const step = grid / 8;
  const halfDepth = depth / 2;
  const tubes = [];
  for (const z of [-halfDepth, halfDepth]) {
    for (let x = -width / 2; x <= width / 2 + 0.000001 /* 1e-6 */; x += grid) {
      for (const [start, end] of scanColumnSpans(x, outline, step)) {
        if (end - start >= tube * 3) {
          tubes.push({
            x: x,
            y: (start + end) / 2,
            z: z,
            length: end - start,
            rollZ: 0,
            alongZ: false,
            thickness: tube,
          });
        }
      }
    }
    for (let y = 0; y <= height + 0.000001 /* 1e-6 */; y += grid) {
      for (const [start, end] of scanRowSpans(y, outline, step)) {
        if (end - start >= tube * 3) {
          tubes.push({
            x: (start + end) / 2,
            y: y,
            z: z,
            length: end - start,
            rollZ: -Math.PI / 2,
            alongZ: false,
            thickness: tube,
          });
        }
      }
    }
  }
  const sampleStep = grid / 2;
  const contour = [
    ...resamplePolygon(outline, sampleStep),
    ...resamplePolygon(createArchOutline(sampleStep), sampleStep),
  ];
  for (const z of [-halfDepth, halfDepth]) {
    for (let i = 0; i < contour.length - 1; i++) {
      const [x0, y0] = contour[i];
      const [x1, y1] = contour[i + 1];
      const dx = x1 - x0;
      const dy = y1 - y0;
      const length = Math.hypot(dx, dy);

      if (length >= tube * 2) {
        tubes.push({
          x: (x0 + x1) / 2,
          y: (y0 + y1) / 2,
          z: z,
          length: length,
          rollZ: Math.atan2(-dx, dy),
          alongZ: false,
          thickness: tube,
        });
      }
    }
  }
  for (let i = 0; i < contour.length; i += 4) {
    const [x, y] = contour[i];
    tubes.push({
      x: x,
      y: y,
      z: 0,
      length: depth,
      rollZ: 0,
      alongZ: true,
      thickness: tube,
    });
  }
  const unitBox = new BoxGeometry(1, 1, 1);
  const tubeMesh = new InstancedMesh(unitBox, materials.artwork, tubes.length);
  tubeMesh.name = "artwork-tubes";
  const dummy = new Object3D();
  const quaternion = new Quaternion();
  const euler = new Euler();

  tubes.forEach((tube, i) => {
    if (tube.alongZ) {
      euler.set(Math.PI / 2, 0, 0);
    } else {
      euler.set(0, 0, tube.rollZ);
    }

    quaternion.setFromEuler(euler);
    dummy.position.set(tube.x, tube.y, tube.z);
    dummy.quaternion.copy(quaternion);
    dummy.scale.set(tube.thickness, tube.length, tube.thickness);
    dummy.updateMatrix();
    tubeMesh.setMatrixAt(i, dummy.matrix);
  });

  tubeMesh.instanceMatrix.needsUpdate = true;
  tubeMesh.castShadow = true;
  tubeMesh.receiveShadow = true;
  tubeMesh.userData.pickId = "artwork";
  tubeMesh.userData.pickKind = "device";
  group.add(tubeMesh);
  return group;
}
