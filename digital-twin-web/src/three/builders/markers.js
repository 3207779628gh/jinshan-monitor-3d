import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  RingGeometry,
  ShaderMaterial,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BUILDINGS } from "../../data/buildings";
import { ARTERIAL_ROADS, CHARGING_STATIONS, ENTRANCES, GARAGES } from "../../data/parkLayout";
import {
  markerFragmentShader,
  markerVertexShader,
  trafficFlowFragmentShader,
  trafficFlowVertexShader,
} from "../shaders/effects";
import { ensureNonIndexed, smoothPolyline } from "../utils/geometry";

const ALERT_RING_COLORS = {
  warning: "#FBBF24",
  alarm: "#FF5A3C",
};

const FOCUS_RING_COLOR = "#5BFFD0";

function getAlertRingRadius(height) {
  return Math.min(22, Math.max(7, 6 + height * 0.16));
}

/** Fill a per-vertex attribute with a constant scalar/vector value. */
function fillConstantAttribute(geometry, attributeName, itemSize, value) {
  const vertexCount = geometry.attributes.position.count;
  const data = new Float32Array(vertexCount * itemSize);
  if (Array.isArray(value)) {
    for (let i = 0; i < vertexCount; i++) {
      for (let j = 0; j < itemSize; j++) {
        data[i * itemSize + j] = value[j];
      }
    }
  } else {
    data.fill(value);
  }
  geometry.setAttribute(attributeName, new BufferAttribute(data, itemSize));
  return geometry;
}

function ensureUvAttribute(geometry) {
  const vertexCount = geometry.attributes.position.count;

  if (!geometry.attributes.uv) {
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array(vertexCount * 2), 2));
  }

  return geometry;
}

/** Beacon geometry: vertical light pillar + ground ring, tagged with aPhase/aKind. */
function createBeaconGeometry(x, z, height, phase) {
  const pillar = ensureNonIndexed(new CylinderGeometry(0.36, 0.36, height, 8, 1, true));
  pillar.translate(x, height / 2 + 0.3, z);
  ensureUvAttribute(pillar);
  fillConstantAttribute(pillar, "aPhase", 1, phase);
  fillConstantAttribute(pillar, "aKind", 1, 0);
  const ring = ensureNonIndexed(new RingGeometry(1.8, 3.1, 26));
  ring.rotateX(-Math.PI / 2);
  ring.translate(x, 0.42, z);
  ensureUvAttribute(ring);
  fillConstantAttribute(ring, "aPhase", 1, phase);
  fillConstantAttribute(ring, "aKind", 1, 1);
  const merged = mergeGeometries([pillar, ring], false);
  pillar.dispose();
  ring.dispose();

  if (!merged) {
    throw new Error("markerGeometry: 几何体属性不一致，合并失败");
  }

  return merged;
}

function createBeaconMaterial(color, intensity, speed, mode) {
  return new ShaderMaterial({
    vertexShader: markerVertexShader,
    fragmentShader: markerFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
    uniforms: {
      uColor: {
        value: new Color(color),
      },
      uIntensity: {
        value: intensity,
      },
      uTime: {
        value: 0,
      },
      uSpeed: {
        value: speed,
      },
      uMode: {
        value: mode,
      },
    },
  });
}

/** Additive points flowing along arterial roads (traffic flow effect). */
function createTrafficFlow(theme) {
  const origins = [];
  const deltas = [];
  const phases = [];
  const speeds = [];
  const positions = [];
  for (const road of ARTERIAL_ROADS) {
    const samples = smoothPolyline(road.points, 6);
    const laneCount = road.arterial ? 3 : 2;
    for (let i = 1; i < samples.length; i++) {
      const prev = samples[i - 1];
      const curr = samples[i];
      const segmentLength = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      if (segmentLength < 6) {
        continue;
      }
      const dirX = (curr.x - prev.x) / segmentLength;
      const dirZ = (curr.y - prev.y) / segmentLength;
      for (let lane = 0; lane < laneCount; lane++) {
        const side = lane % 2 === 0 ? 1 : -1;
        const offsetX = -dirZ * side * 2.4;
        const offsetZ = dirX * side * 2.4;
        origins.push(prev.x + offsetX, 0.75, prev.y + offsetZ);
        deltas.push((curr.x - prev.x) * side, 0, (curr.y - prev.y) * side);
        phases.push((i * 0.31 + lane * 0.37) % 1);

        speeds.push((road.arterial ? 0.05 : 0.032) * (0.7 + ((i * 7 + lane * 3) % 5) * 0.14));

        positions.push(prev.x + offsetX, 0.75, prev.y + offsetZ);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("aOrigin", new BufferAttribute(new Float32Array(origins), 3));
  geometry.setAttribute("aDelta", new BufferAttribute(new Float32Array(deltas), 3));
  geometry.setAttribute("aPhase", new BufferAttribute(new Float32Array(phases), 1));
  geometry.setAttribute("aSpeed", new BufferAttribute(new Float32Array(speeds), 1));

  const material = new ShaderMaterial({
    vertexShader: trafficFlowVertexShader,
    fragmentShader: trafficFlowFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
    uniforms: {
      uTime: {
        value: 0,
      },
      uSize: {
        value: 5.5,
      },
      uColor: {
        value: new Color(theme.emissive.lamp.color),
      },
      uIntensity: {
        value: 0,
      },
    },
  });

  const points = new Points(geometry, material);
  points.name = "traffic-flow";
  points.frustumCulled = false;

  return {
    points: points,
    mat: material,
  };
}

/** Park markers: gates, chargers, cameras, alarm beacons, status rings, pulse ring, traffic flow. */
export function createMarkers(scene, theme) {
  const group = new Group();
  group.name = "markers";
  scene.add(group);

  const gateGeometries = ENTRANCES.map((gate, index) =>
    createBeaconGeometry(gate.center[0], gate.center[1], 15, index / ENTRANCES.length),
  );

  const gateGeometry = mergeGeometries(gateGeometries, false);
  for (const geometry of gateGeometries) {
    geometry.dispose();
  }
  const gateMaterial = createBeaconMaterial("#35D0E8", 0.9, 0.35, 0);
  const gateMesh = new Mesh(gateGeometry, gateMaterial);
  gateMesh.name = "marker-gates";
  group.add(gateMesh);

  const chargerBodyMaterial = new MeshStandardMaterial({
    color: "#2E3841",
    roughness: 0.6,
    metalness: 0.5,
  });

  const chargerScreenMaterial = new MeshStandardMaterial({
    color: "#0B3A2A",
    emissive: new Color("#3BE8A0"),
    emissiveIntensity: 1.4,
    roughness: 0.3,
  });

  const chargerBodyGeometry = new BoxGeometry(1, 1.5, 0.55);
  chargerBodyGeometry.translate(0, 0.75, 0);
  const chargerScreenGeometry = new PlaneGeometry(0.5, 0.24);
  chargerScreenGeometry.translate(0, 1.16, 0.29);
  const chargerSpots = [];
  for (const station of CHARGING_STATIONS) {
    if (station.kind === "ground") {
      for (let i = 0; i < station.count; i++) {
        chargerSpots.push([
          station.center[0] + (i - (station.count - 1) / 2) * 3.2,
          station.center[1] + (i % 2 ? 1.8 : -1.8),
        ]);
      }
    }
  }
  const chargers = new Group();
  chargers.name = "marker-chargers";
  const dummy = new Object3D();
  const chargerBodies = new InstancedMesh(
    chargerBodyGeometry,
    chargerBodyMaterial,
    chargerSpots.length,
  );
  const chargerScreens = new InstancedMesh(
    chargerScreenGeometry,
    chargerScreenMaterial,
    chargerSpots.length,
  );

  chargerSpots.forEach(([x, z], index) => {
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, (index * 1.7) % 6.28, 0);
    dummy.updateMatrix();
    chargerBodies.setMatrixAt(index, dummy.matrix);
    chargerScreens.setMatrixAt(index, dummy.matrix);
  });

  chargerBodies.instanceMatrix.needsUpdate = true;
  chargerScreens.instanceMatrix.needsUpdate = true;
  chargerBodies.castShadow = true;
  chargers.add(chargerBodies, chargerScreens);
  for (const station of CHARGING_STATIONS) {
    if (station.kind !== "underground") {
      continue;
    }
    const canopy = new Mesh(new BoxGeometry(6.5, 0.28, 0.5), chargerScreenMaterial);
    canopy.position.set(station.center[0], 3.4, station.center[1]);
    const leftPost = new Mesh(new CylinderGeometry(0.16, 0.16, 3.4, 6), chargerBodyMaterial);
    leftPost.position.set(station.center[0] - 2.8, 1.7, station.center[1]);
    const rightPost = leftPost.clone();
    rightPost.position.x = station.center[0] + 2.8;
    chargers.add(canopy, leftPost, rightPost);
  }
  group.add(chargers);

  const cameraMaterial = new MeshStandardMaterial({
    color: "#39424C",
    roughness: 0.5,
    metalness: 0.6,
  });

  const poleGeometry = new CylinderGeometry(0.11, 0.15, 4.6, 6);
  poleGeometry.translate(0, 2.3, 0);
  const armGeometry = new CylinderGeometry(0.09, 0.09, 1.1, 5);
  armGeometry.rotateZ(Math.PI / 2);
  armGeometry.translate(0.55, 4.5, 0);
  const headGeometry = new BoxGeometry(0.9, 0.36, 0.4);
  headGeometry.translate(1.15, 4.4, 0);
  const cameraGeometry = mergeGeometries(
    [poleGeometry, armGeometry, headGeometry].map(ensureNonIndexed),
    false,
  );
  poleGeometry.dispose();
  armGeometry.dispose();
  headGeometry.dispose();

  const cameraSpots = [
    ...ENTRANCES.map((gate) => [gate.center[0], gate.center[1], gate.rotation]),
    ...GARAGES.map((entrance) => [entrance.center[0], entrance.center[1], 0]),
  ];

  const cameras = new InstancedMesh(cameraGeometry, cameraMaterial, cameraSpots.length);
  cameras.name = "marker-cameras";
  cameras.castShadow = true;

  cameraSpots.forEach(([x, z, rotation], index) => {
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, rotation + (index % 3) * 0.7, 0);
    dummy.updateMatrix();
    cameras.setMatrixAt(index, dummy.matrix);
  });

  cameras.instanceMatrix.needsUpdate = true;
  group.add(cameras);
  const alarmMaterial = createBeaconMaterial("#FF5A3C", 1.5, 0.9, 1);
  const alarms = new Group();
  alarms.name = "marker-alarms";
  const alarmBeacons = new Map();
  for (const building of BUILDINGS) {
    const beaconGeometry = createBeaconGeometry(
      building.center[0],
      building.center[1],
      Math.min(26, building.height * 0.5),
      (building.id.charCodeAt(1) % 7) / 7,
    );

    const beacon = new Mesh(beaconGeometry, alarmMaterial);
    beacon.visible = false;
    beacon.userData.buildingId = building.id;
    alarms.add(beacon);
    alarmBeacons.set(building.id, beacon);
  }
  group.add(alarms);
  const statusRings = new Map();
  const statusRingMaterials = [];
  for (const building of BUILDINGS) {
    const radius = getAlertRingRadius(building.height);
    const ringGeometry = new RingGeometry(radius * 0.84, radius, 44);
    ringGeometry.rotateX(-Math.PI / 2);
    ringGeometry.translate(building.center[0], 0.5, building.center[1]);

    const ringMaterial = new MeshBasicMaterial({
      color: ALERT_RING_COLORS.warning,
      transparent: true,
      opacity: 0.5,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      fog: false,
    });

    const ring = new Mesh(ringGeometry, ringMaterial);
    ring.visible = false;
    ring.renderOrder = 4;
    statusRings.set(building.id, ring);
    statusRingMaterials.push(ringMaterial);
    alarms.add(ring);
  }
  const pulseGeometry = new RingGeometry(0.88, 1, 48);
  pulseGeometry.rotateX(-Math.PI / 2);

  const pulseMaterial = new MeshBasicMaterial({
    color: FOCUS_RING_COLOR,
    transparent: true,
    opacity: 0,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
  });

  const pulseRing = new Mesh(pulseGeometry, pulseMaterial);
  pulseRing.visible = false;
  pulseRing.renderOrder = 6;
  group.add(pulseRing);
  const pulseDuration = 1.7;
  let pulseElapsed = -1;
  const trafficFlow = createTrafficFlow(theme);
  group.add(trafficFlow.points);
  const layers = {
    gates: gateMesh,
    chargers: chargers,
    cameras: cameras,
    alarms: alarms,
    trafficFlow: trafficFlow.points,
  };
  let elapsed = 0;
  return {
    group: group,
    applyTheme(nextTheme) {
      gateMaterial.uniforms.uIntensity.value = 0.45 + nextTheme.emissive.lamp.intensity * 0.75;
      alarmMaterial.uniforms.uIntensity.value = 0.9 + nextTheme.emissive.lamp.intensity * 0.5;
      trafficFlow.mat.uniforms.uColor.value.set(nextTheme.emissive.lamp.color);
      trafficFlow.mat.uniforms.uIntensity.value = nextTheme.emissive.lamp.intensity * 0.85;
      chargerScreenMaterial.emissiveIntensity = 0.5 + nextTheme.emissive.lamp.intensity * 0.9;
    },
    update(delta) {
      elapsed += delta;
      gateMaterial.uniforms.uTime.value = elapsed;
      alarmMaterial.uniforms.uTime.value = elapsed;
      trafficFlow.mat.uniforms.uTime.value = elapsed;

      if (pulseElapsed >= 0) {
        pulseElapsed += delta;
        const progress = pulseElapsed / pulseDuration;

        if (progress >= 1) {
          pulseElapsed = -1;
          pulseRing.visible = false;
          pulseMaterial.opacity = 0;
        } else {
          pulseRing.scale.multiplyScalar(1 + delta * 1.6);
          pulseMaterial.opacity = (1 - progress) * 0.85;
        }
      }
    },
    setLayerVisible(layer, visible) {
      layers[layer].visible = visible;
    },
    setAlarmBuildings(buildingIds) {
      for (const [buildingId, beacon] of alarmBeacons) {
        beacon.visible = buildingIds.has(buildingId);
      }
    },
    setBuildingStatuses(statuses) {
      for (const [buildingId, ring] of statusRings) {
        const status = statuses[buildingId];
        const color = status ? ALERT_RING_COLORS[status] : undefined;
        if (!color) {
          ring.visible = false;
          continue;
        }
        ring.material.color.set(color);
        ring.visible = true;
      }
    },
    pulseBuilding(buildingId) {
      const building = BUILDINGS.find((item) => item.id === buildingId);
      if (!building) {
        return;
      }
      pulseRing.position.set(building.center[0], 0.6, building.center[1]);
      const radius = getAlertRingRadius(building.height);
      pulseRing.scale.setScalar(radius * 0.55);
      pulseMaterial.opacity = 0.85;
      pulseRing.visible = true;
      pulseElapsed = 0;
    },
    dispose() {
      gateGeometry.dispose();
      gateMaterial.dispose();
      chargerBodyGeometry.dispose();
      chargerScreenGeometry.dispose();
      chargerBodyMaterial.dispose();
      chargerScreenMaterial.dispose();
      cameraGeometry.dispose();
      cameraMaterial.dispose();

      alarms.traverse((child) => {
        if (child instanceof Mesh) {
          child.geometry.dispose();
        }
      });

      alarmMaterial.dispose();
      for (const material of statusRingMaterials) {
        material.dispose();
      }
      pulseGeometry.dispose();
      pulseMaterial.dispose();
      trafficFlow.points.geometry.dispose();
      trafficFlow.mat.dispose();
      scene.remove(group);
    },
  };
}
