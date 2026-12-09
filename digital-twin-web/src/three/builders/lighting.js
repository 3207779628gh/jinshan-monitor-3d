import {
  AdditiveBlending,
  AmbientLight,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
} from "three";
import { BUILDINGS } from "../../data/buildings";
import { ARTERIAL_ROADS, SITE_FEATURES } from "../../data/parkLayout";
import { lightPoolFragmentShader, lightPoolVertexShader } from "../shaders/effects";
import { ensureNonIndexed, mergeNonIndexed, smoothPolyline } from "../utils/geometry";

function sunDirectionFromAngles(elevationDeg, azimuthDeg) {
  const elevation = (elevationDeg * Math.PI) / 180;
  const azimuth = (azimuthDeg * Math.PI) / 180;
  return new Vector3(
    Math.cos(elevation) * Math.sin(azimuth),
    Math.sin(elevation),
    -Math.cos(elevation) * Math.cos(azimuth),
  ).normalize();
}

/** True if (x, z) lies within `margin` of any building footprint. */
function isNearBuilding(x, z, margin) {
  for (const building of BUILDINGS) {
    const dx = x - building.center[0];
    const dz = z - building.center[1];
    const rotation = building.rotation ?? 0;
    const localX = dx * Math.cos(rotation) - dz * Math.sin(rotation);
    const localZ = dx * Math.sin(rotation) + dz * Math.cos(rotation);
    if (
      Math.abs(localX) < building.size[0] / 2 + margin &&
      Math.abs(localZ) < building.size[1] / 2 + margin
    ) {
      return true;
    }
  }
  return false;
}

/** Sun/hemi/ambient lights plus street lamps, court lights and park dot lights with ground glow pools. */
export function createLighting(scene, theme) {
  const group = new Group();
  group.name = "lighting";
  scene.add(group);
  const ambientLight = new AmbientLight(new Color("#FFFFFF"), theme.light.ambient);
  group.add(ambientLight);
  const hemiLight = new HemisphereLight(
    new Color(theme.light.hemi.sky),
    new Color(theme.light.hemi.ground),
    theme.light.hemi.intensity,
  );
  group.add(hemiLight);
  const sunLight = new DirectionalLight(
    new Color(theme.light.sun.color),
    theme.light.sun.intensity,
  );
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1536, 1536);
  sunLight.shadow.bias = -0.0008 /* -8e-4 */;
  sunLight.shadow.normalBias = 0.6;
  const shadowCamera = sunLight.shadow.camera;
  shadowCamera.left = -300;
  shadowCamera.right = 300;
  shadowCamera.top = 280;
  shadowCamera.bottom = -280;
  shadowCamera.near = 1;
  shadowCamera.far = 1400;
  shadowCamera.updateProjectionMatrix();
  group.add(sunLight);
  group.add(sunLight.target);
  const lampSpots = [];
  for (const road of ARTERIAL_ROADS) {
    const samples = smoothPolyline(road.points, 10);
    const spacing = road.arterial ? 30 : 40;
    const offset = road.width / 2 + 1.8;
    let distanceSinceLamp = 0;
    for (let i = 1; i < samples.length; i++) {
      const prev = samples[i - 1];
      const curr = samples[i];
      const segmentLength = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      distanceSinceLamp += segmentLength;

      if (distanceSinceLamp < spacing) {
        continue;
      }

      distanceSinceLamp = 0;
      const dx = curr.x - prev.x;
      const dz = curr.y - prev.y;
      const length = Math.hypot(dx, dz) || 1;
      const normalX = -dz / length;
      const normalZ = dx / length;
      lampSpots.push({
        x: curr.x + normalX * offset,
        z: curr.y + normalZ * offset,
        rot: Math.atan2(-dx, dz),
        nx: normalX,
        nz: normalZ,
      });
    }
  }

  const courts = [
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
  ];

  const roadLampCount = lampSpots.length;
  for (const court of courts) {
    const rotation = court.rotation;
    const halfWidth = court.size[0] / 2 + 3;
    const halfDepth = court.size[1] / 2 + 3;
    for (const [signX, signZ] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const localX = halfWidth * signX;
      const localZ = halfDepth * signZ;
      const lampX = court.center[0] + localX * Math.cos(rotation) + localZ * Math.sin(rotation);
      const lampZ = court.center[1] - localX * Math.sin(rotation) + localZ * Math.cos(rotation);
      lampSpots.push({
        x: lampX,
        z: lampZ,
        rot: Math.atan2(court.center[0] - lampX, court.center[1] - lampZ),
        nx: 0,
        nz: 0,
      });
    }
  }

  const poleMaterial = new MeshStandardMaterial({
    color: new Color("#3C444E"),
    roughness: 0.55,
    metalness: 0.6,
  });

  const headMaterial = new MeshStandardMaterial({
    color: new Color("#C9D2DA"),
    roughness: 0.4,
    metalness: 0.3,
    emissive: new Color(theme.emissive.lamp.color),
    emissiveIntensity: theme.emissive.lamp.intensity,
  });

  const poleGeometry = new CylinderGeometry(0.1, 0.16, 7.2, 6);
  poleGeometry.translate(0, 3.6, 0);
  const armGeometry = new CylinderGeometry(0.07, 0.07, 2, 5);
  armGeometry.rotateZ(Math.PI / 2);
  armGeometry.translate(1, 7.1, 0);
  const headGeometry = new PlaneGeometry(0.9, 0.34);
  headGeometry.rotateX(-Math.PI / 2);
  headGeometry.translate(1.95, 7, 0);
  const lampPoleGeometry = mergeNonIndexed([poleGeometry, armGeometry]);
  const lampHeadGeometry = ensureNonIndexed(headGeometry);
  headGeometry.dispose();
  const lampPoles = new InstancedMesh(lampPoleGeometry, poleMaterial, lampSpots.length);
  lampPoles.name = "lamp-poles";
  lampPoles.castShadow = true;
  const lampHeads = new InstancedMesh(lampHeadGeometry, headMaterial, lampSpots.length);
  lampHeads.name = "lamp-heads";
  const dummy = new Object3D();

  lampSpots.forEach((spot, index) => {
    dummy.position.set(spot.x, 0, spot.z);
    dummy.rotation.set(0, spot.rot, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    lampPoles.setMatrixAt(index, dummy.matrix);
    lampHeads.setMatrixAt(index, dummy.matrix);
  });

  lampPoles.instanceMatrix.needsUpdate = true;
  lampHeads.instanceMatrix.needsUpdate = true;
  group.add(lampPoles);
  group.add(lampHeads);
  const poolGeometries = [];
  for (const spot of lampSpots) {
    const pool = new PlaneGeometry(15, 15);
    pool.rotateX(-Math.PI / 2);
    pool.translate(spot.x - spot.nx * 2, 0.28, spot.z - spot.nz * 2);
    poolGeometries.push(pool);
  }
  const poolGeometry = poolGeometries.length ? mergeNonIndexed(poolGeometries) : null;

  const poolMaterial = new ShaderMaterial({
    vertexShader: lightPoolVertexShader,
    fragmentShader: lightPoolFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
    uniforms: {
      uColor: {
        value: new Color(theme.emissive.lamp.color),
      },
      uIntensity: {
        value: theme.emissive.lamp.intensity * 0.85,
      },
    },
  });

  let pools = null;

  if (poolGeometry) {
    pools = new Mesh(poolGeometry, poolMaterial);
    pools.name = "lamp-pools";
    pools.renderOrder = 5;
    group.add(pools);
  }

  const courtPoolGeometries = [];
  for (let i = roadLampCount; i < lampSpots.length; i++) {
    const spot = lampSpots[i];
    const pool = new PlaneGeometry(28, 28);
    pool.rotateX(-Math.PI / 2);
    pool.translate(spot.x, 0.29, spot.z);
    courtPoolGeometries.push(pool);
  }
  const courtPoolGeometry = mergeNonIndexed(courtPoolGeometries);

  const courtPoolMaterial = new ShaderMaterial({
    vertexShader: lightPoolVertexShader,
    fragmentShader: lightPoolFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
    uniforms: {
      uColor: {
        value: new Color(theme.emissive.lamp.color),
      },
      uIntensity: {
        value: theme.emissive.lamp.intensity * 0.45,
      },
    },
  });

  const courtPools = new Mesh(courtPoolGeometry, courtPoolMaterial);
  courtPools.name = "court-pools";
  courtPools.renderOrder = 5;
  group.add(courtPools);
  const dotSpots = [];
  for (let x = -125; x <= 135; x += 22) {
    for (let z = -200; z <= 48; z += 22) {
      if (!isNearBuilding(x, z, 5)) {
        dotSpots.push([x, z]);
      }
    }
  }
  const dotGeometry = new CylinderGeometry(0.5, 0.5, 0.1, 10);
  dotGeometry.translate(0, 0.32, 0);

  const dotMaterial = new MeshStandardMaterial({
    color: new Color("#9AA3AB"),
    roughness: 0.42,
    metalness: 0.1,
    emissive: new Color(theme.emissive.lamp.color),
    emissiveIntensity: theme.emissive.lamp.intensity * 1.6,
  });

  const dotLights = new InstancedMesh(dotGeometry, dotMaterial, dotSpots.length);
  dotLights.name = "park-dot-lights";

  dotSpots.forEach(([x, z], index) => {
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    dotLights.setMatrixAt(index, dummy.matrix);
  });

  dotLights.instanceMatrix.needsUpdate = true;
  group.add(dotLights);
  const dotPoolGeometries = [];
  for (const [x, z] of dotSpots) {
    const pool = new PlaneGeometry(12, 12);
    pool.rotateX(-Math.PI / 2);
    pool.translate(x, 0.27, z);
    dotPoolGeometries.push(pool);
  }
  const dotPoolGeometry = mergeNonIndexed(dotPoolGeometries);

  const dotPoolMaterial = new ShaderMaterial({
    vertexShader: lightPoolVertexShader,
    fragmentShader: lightPoolFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
    uniforms: {
      uColor: {
        value: new Color(theme.emissive.lamp.color),
      },
      uIntensity: {
        value: theme.emissive.lamp.intensity * 0.4,
      },
    },
  });

  const dotPools = new Mesh(dotPoolGeometry, dotPoolMaterial);
  dotPools.name = "park-dot-pools";
  dotPools.renderOrder = 4;
  group.add(dotPools);
  const applySun = (palette) => {
    const direction = sunDirectionFromAngles(
      palette.light.sun.elevationDeg,
      palette.light.sun.azimuthDeg,
    );
    sunLight.position.copy(direction).multiplyScalar(620);
    sunLight.target.position.set(0, 0, 0);
    sunLight.target.updateMatrixWorld();
    sunLight.color.set(palette.light.sun.color);
    sunLight.intensity = palette.light.sun.intensity;
  };
  applySun(theme);

  return {
    group: group,
    sun: sunLight,
    hemi: hemiLight,
    ambient: ambientLight,
    applyTheme(palette) {
      ambientLight.intensity = palette.light.ambient;
      hemiLight.color.set(palette.light.hemi.sky);
      hemiLight.groundColor.set(palette.light.hemi.ground);
      hemiLight.intensity = palette.light.hemi.intensity;
      applySun(palette);
      headMaterial.emissive.set(palette.emissive.lamp.color);
      headMaterial.emissiveIntensity = palette.emissive.lamp.intensity;
      poolMaterial.uniforms.uIntensity.value = palette.emissive.lamp.intensity * 0.85;
      dotMaterial.emissive.set(palette.emissive.lamp.color);
      dotMaterial.emissiveIntensity = palette.emissive.lamp.intensity * 1.6;
      dotPoolMaterial.uniforms.uIntensity.value = palette.emissive.lamp.intensity * 0.4;
      courtPoolMaterial.uniforms.uIntensity.value = palette.emissive.lamp.intensity * 0.45;
    },
    setLampsVisible(visible) {
      lampPoles.visible = visible;
      lampHeads.visible = visible;

      if (pools) {
        pools.visible = visible;
      }

      dotLights.visible = visible;
      dotPools.visible = visible;
      courtPools.visible = visible;
    },
    dispose() {
      lampPoleGeometry.dispose();
      lampHeadGeometry.dispose();
      poolGeometry?.dispose();
      poleMaterial.dispose();
      headMaterial.dispose();
      poolMaterial.dispose();
      dotGeometry.dispose();
      dotMaterial.dispose();
      dotPoolGeometry.dispose();
      dotPoolMaterial.dispose();
      courtPoolGeometry.dispose();
      courtPoolMaterial.dispose();
      scene.remove(group);
    },
  };
}
