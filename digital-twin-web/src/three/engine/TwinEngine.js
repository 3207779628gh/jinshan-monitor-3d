import {
  ACESFilmicToneMapping,
  Mesh,
  PCFShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  Plane,
  Raycaster,
  SRGBColorSpace,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { buildBuildings } from "../builders/buildings";
import { createMarkers } from "../builders/markers";
import { buildCoveredWalkway } from "../builders/walkway";
import { createWorld } from "../builders/world";
import {
  DAY_THEME,
  FOG_DENSITY_SCALE,
  NIGHT_THEME,
  getNightFactor,
  getSunHeightFactor,
  lerpHexColor,
  lerpTheme,
  sampleAtmosphere,
} from "./themes";
import { createPostProcessing } from "../postprocessing/composer";

/** easeInOutCubic */
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export const LOW_FPS_THRESHOLD = 32;

/** Main three.js engine: renderer, scene, camera tweening, picking, theme blending, auto quality. */
export class TwinEngine {
  renderer;
  scene;
  camera;
  controls;
  world;
  buildings;
  walkway;
  markers;
  container;
  postfx;
  lastFrameTime = 0;
  elapsedTime = 0;
  raycaster = new Raycaster();
  pointer = new Vector2();
  pointerDownAt = null;
  resizeObserver;
  opts;
  themeCurrent;
  themeFrom;
  themeTo;
  themeProgress = 1;
  themeDuration = 900;
  flight = null;
  pickables = [];
  hovered = null;
  lastPointerScreen = {
    x: 0,
    y: 0,
  };
  pmrem;
  envScene;
  envTarget = null;
  envDirty = true;
  envAccum = 0;
  statsFrames = 0;
  statsElapsed = 0;
  lowFpsSince = null;
  quality = "high";
  autoQuality = true;
  running = false;
  disposed = false;
  constructor(options) {
    this.opts = options;
    this.container = options.container;
    const width = Math.max(1, options.container.clientWidth);
    const height = Math.max(1, options.container.clientHeight);

    this.renderer = new WebGLRenderer({
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
      stencil: false,
    });

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height, false);
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = DAY_THEME.toneMappingExposure;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.localClippingEnabled = true;
    this.renderer.info.autoReset = false;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.style.touchAction = "none";
    options.container.appendChild(this.renderer.domElement);
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(46, width / height, 0.6, 4200);
    this.camera.position.set(11, 168, 380);
    this.camera.lookAt(0, 36, 0);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);

    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.rotateSpeed = 0.62;
    this.controls.panSpeed = 0.85;
    this.controls.zoomSpeed = 0.9;
    this.controls.minDistance = 33;
    this.controls.maxDistance = 1320;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minPolarAngle = 0.12;
    this.controls.target.set(0, 36, 0);
    this.controls.autoRotateSpeed = 0.45;
    this.controls.update();
    this.themeCurrent = DAY_THEME;
    this.themeFrom = DAY_THEME;
    this.themeTo = DAY_THEME;
    this.world = createWorld(this.scene, DAY_THEME);
    this.buildings = buildBuildings(this.scene, DAY_THEME);
    this.walkway = buildCoveredWalkway(this.scene, this.buildings.materials);
    this.markers = createMarkers(this.scene, DAY_THEME);
    this.setPickables([this.buildings.group]);
    this.pmrem = new PMREMGenerator(this.renderer);
    this.envScene = new Scene();
    const envSky = new Mesh(this.world.sky.mesh.geometry, this.world.sky.material);
    envSky.frustumCulled = false;
    this.envScene.add(envSky);
    this.rebuildEnvironment();
    this.postfx = createPostProcessing(this.renderer, this.scene, this.camera, DAY_THEME);
    this.postfx.setSize(width, height, this.renderer.getPixelRatio());

    this.resizeObserver = new ResizeObserver(() => this.handleResize());

    this.resizeObserver.observe(options.container);
    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    this.controls.addEventListener("start", this.onControlStart);
  }
  setPickables(objects) {
    this.pickables = objects;
  }
  getPickables() {
    return this.pickables;
  }
  start() {
    if (!this.running && !this.disposed) {
      this.running = true;
      this.lastFrameTime = performance.now();
      this.renderer.setAnimationLoop(this.tick);
    }
  }
  stop() {
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }
  setHour(hour) {
    const theme = lerpTheme(DAY_THEME, NIGHT_THEME, getNightFactor(hour));
    const sunFactor = getSunHeightFactor(hour);
    theme.light.sun.elevationDeg = 3 + sunFactor * 52;
    theme.light.sun.azimuthDeg = 90 + ((hour - 6) / 13) * 180;
    const atmosphere = sampleAtmosphere(hour);
    theme.fog.density *= atmosphere.fogScale * FOG_DENSITY_SCALE;
    theme.fog.color = lerpHexColor(theme.fog.color, atmosphere.fogColor, atmosphere.fogMix);
    theme.light.sun.color = lerpHexColor(
      theme.light.sun.color,
      atmosphere.sunColor,
      atmosphere.sunMix,
    );
    theme.sky.top = lerpHexColor(theme.sky.top, atmosphere.skyTint, atmosphere.skyMix);
    theme.sky.horizon = lerpHexColor(
      theme.sky.horizon,
      atmosphere.skyTint,
      atmosphere.skyMix * 0.8,
    );
    this.world.sky.setClouds(atmosphere.cloudCover, atmosphere.cloudTint);
    this.themeFrom = this.themeCurrent;
    this.themeTo = theme;
    this.themeProgress = 0;
  }
  setThemeImmediate(theme) {
    this.themeCurrent = theme;
    this.themeFrom = theme;
    this.themeTo = theme;
    this.themeProgress = 1;
    this.applyTheme(theme);
  }
  applyTheme(theme) {
    this.world.applyTheme(theme);
    this.buildings.applyTheme(theme);
    this.markers.applyTheme(theme);
    this.postfx.setTheme(theme);
    this.renderer.toneMappingExposure = theme.toneMappingExposure;
    this.renderer.shadowMap.needsUpdate = true;
    this.envDirty = true;
  }
  rebuildEnvironment() {
    const renderTarget = this.pmrem.fromScene(this.envScene, 0.02, 1, 4000 /* 4e3 */);
    this.envTarget?.dispose();
    this.envTarget = renderTarget;
    this.scene.environment = renderTarget.texture;
    this.envDirty = false;
  }
  flyTo(position, target, duration = 1200) {
    this.flight = {
      fromPos: this.camera.position.clone(),
      toPos: new Vector3(...position),
      fromTarget: this.controls.target.clone(),
      toTarget: new Vector3(...target),
      elapsed: 0,
      duration: duration,
    };
  }
  flyToBuilding(building, duration = 1100) {
    const [centerX, centerZ] = building.center;
    const distance = Math.max(46, building.height * 1.5 + building.size[0] * 0.9);
    const cameraY = Math.max(26, building.height * 0.72);
    this.flyTo(
      [centerX + distance * 0.55, cameraY, centerZ + distance * 0.84],
      [centerX, building.height * 0.42, centerZ],
      duration,
    );
  }
  setAutoRotate(enabled) {
    this.controls.autoRotate = enabled;
  }
  setCruiseSpeed(speedIndex) {
    this.controls.autoRotateSpeed = [0.45, 0.9, 1.7][speedIndex];
  }
  applyViewPreset(preset) {
    this.flyTo(preset.position, preset.target, preset.duration ?? 1200);
  }
  cancelFlight() {
    this.flight = null;
  }
  setSelection(objects) {
    this.postfx.setSelection(objects);
  }
  selectBuilding(buildingId) {
    this.postfx.setSelection(buildingId ? this.buildings.getBuildingObjects(buildingId) : []);
  }
  setSection(axis, position) {
    if (!axis) {
      this.buildings.setClippingPlanes([]);
      return;
    }
    const normal =
      axis === "x"
        ? new Vector3(-1, 0, 0)
        : axis === "z"
          ? new Vector3(0, 0, -1)
          : new Vector3(0, -1, 0);
    this.buildings.setClippingPlanes([new Plane(normal, position)]);
  }
  setExplode(amount) {
    this.buildings.setExplode(amount);
  }
  setFocusFloor(floor) {
    this.buildings.setFocusFloor(floor);
  }
  setLayerVisible(layer, visible) {
    switch (layer) {
      case "buildings": {
        this.buildings.group.visible = visible;
        break;
      }
      case "lamps": {
        this.world.lighting.setLampsVisible(visible);
        break;
      }
      case "surroundings": {
        this.world.surroundings.setVisible(visible);
        break;
      }
      case "gates":
      case "chargers":
      case "cameras":
      case "alarms":
      case "trafficFlow": {
        this.markers.setLayerVisible(layer, visible);
        break;
      }
    }
  }
  setAlarmBuildings(buildingIds) {
    this.markers.setAlarmBuildings(new Set(buildingIds));
  }
  setBuildingStatuses(statuses) {
    this.markers.setBuildingStatuses(statuses);
  }
  pulseBuilding(buildingId) {
    this.markers.pulseBuilding(buildingId);
  }
  setQuality(quality, manual = true) {
    if (manual) {
      this.autoQuality = false;
    }

    if (this.quality === quality) {
      return;
    }

    this.quality = quality;
    this.postfx.setQuality(quality);
    const maxPixelRatio = quality === "high" ? 1.5 : quality === "medium" ? 1.25 : 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
    this.handleResize();
  }
  setAutoQuality(enabled) {
    this.autoQuality = enabled;
  }
  getQuality() {
    return this.quality;
  }
  handleResize() {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.postfx.setSize(width, height, this.renderer.getPixelRatio());
  }
  onControlStart = () => {
    this.flight = null;
    this.opts.onUserInteract?.();
  };
  onPointerDown = (event) => {
    this.pointerDownAt = {
      x: event.clientX,
      y: event.clientY,
      time: performance.now(),
    };
  };
  onPointerMove = (event) => {
    this.updatePointer(event);

    if (this.pointerDownAt) {
      const dx = Math.abs(event.clientX - this.pointerDownAt.x);
      const dy = Math.abs(event.clientY - this.pointerDownAt.y);
      if (dx > 5 || dy > 5) {
        if (this.hovered) {
          this.hovered = null;
          this.opts.onHover?.(null);
        }

        return;
      }
    }

    const hit = this.pick();

    if (
      (hit?.id ?? null) !== (this.hovered?.id ?? null) ||
      (hit === null) != (this.hovered === null)
    ) {
      this.hovered = hit;
      this.opts.onHover?.(hit);
    }
  };
  onPointerUp = (event) => {
    if (!this.pointerDownAt) {
      return;
    }
    const dx = Math.abs(event.clientX - this.pointerDownAt.x);
    const dy = Math.abs(event.clientY - this.pointerDownAt.y);
    const pressDuration = performance.now() - this.pointerDownAt.time;
    this.pointerDownAt = null;

    if (!(dx > 5 || dy > 5 || pressDuration > 700)) {
      this.updatePointer(event);
      this.opts.onPick?.(this.pick());
    }
  };
  updatePointer(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();

    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );

    this.lastPointerScreen = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }
  onPointerLeave = () => {
    this.pointerDownAt = null;

    if (this.hovered) {
      this.hovered = null;
      this.opts.onHover?.(null);
    }
  };
  pick() {
    if (!this.pickables.length) {
      return null;
    }
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, true);
    for (const hit of hits) {
      let object = hit.object;

      while (object) {
        const pickId = object.userData?.pickId;
        if (pickId) {
          const pickKind = object.userData?.pickKind ?? "building";
          return {
            id: pickId,
            kind: pickKind,
            point: hit.point.clone(),
            world: hit.point.clone(),
            screen: this.lastPointerScreen,
          };
        }
        object = object.parent;
      }
    }
    return null;
  }
  tick = () => {
    if (this.disposed) {
      return;
    }
    const now = performance.now();
    const rawDelta = (now - this.lastFrameTime) / 1000; /* 1e3 */
    const delta = Math.min(rawDelta, 0.1);
    this.lastFrameTime = now;
    this.elapsedTime += delta;
    const elapsed = this.elapsedTime;

    if (this.themeProgress < 1) {
      this.themeProgress = Math.min(
        1,
        this.themeProgress + (delta * 1000) /* 1e3 */ / this.themeDuration,
      );

      this.themeCurrent = lerpTheme(
        this.themeFrom,
        this.themeTo,
        easeInOutCubic(this.themeProgress),
      );

      this.applyTheme(this.themeCurrent);
    }

    if (this.envDirty) {
      this.envAccum += delta;

      (this.themeProgress >= 1 || this.envAccum > 0.12) &&
        ((this.envAccum = 0), this.rebuildEnvironment());
    }

    if (this.flight) {
      const flight = this.flight;
      flight.elapsed += delta * 1000 /* 1e3 */;
      const progress = Math.min(1, flight.elapsed / flight.duration);
      const eased = easeInOutCubic(progress);
      this.camera.position.lerpVectors(flight.fromPos, flight.toPos, eased);
      this.controls.target.lerpVectors(flight.fromTarget, flight.toTarget, eased);

      if (progress >= 1) {
        this.flight = null;
      }
    }

    this.controls.update();
    this.renderer.info.reset();
    this.world.update(elapsed, this.camera);
    this.buildings.update(elapsed);
    this.markers.update(elapsed);
    this.world.sky.update(elapsed);
    this.postfx.composer.render(delta);
    this.measureFps(rawDelta);
  };
  measureFps(delta) {
    if (
      delta <= 0 ||
      ((this.statsFrames += 1), (this.statsElapsed += delta), this.statsElapsed < 0.5)
    ) {
      return;
    }
    const fps = this.statsFrames / this.statsElapsed;
    this.statsFrames = 0;
    this.statsElapsed = 0;
    const renderInfo = this.renderer.info.render;

    this.opts.onStats?.({
      fps: Math.round(fps),
      quality: this.quality,
      drawCalls: renderInfo.calls,
      triangles: renderInfo.triangles,
    });

    if (!!this.autoQuality) {
      if (fps < LOW_FPS_THRESHOLD) {
        this.lowFpsSince = this.lowFpsSince ?? performance.now();
        const lowFpsDuration = performance.now() - this.lowFpsSince;

        if (lowFpsDuration > 2500 && this.quality === "high") {
          this.quality = "medium";
          this.postfx.setQuality("medium");

          this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));

          this.handleResize();
          this.lowFpsSince = performance.now();
        } else if (lowFpsDuration > 2500 && this.quality === "medium") {
          this.quality = "low";
          this.postfx.setQuality("low");
          this.renderer.setPixelRatio(1);
          this.handleResize();
          this.lowFpsSince = performance.now();
        }
      } else {
        this.lowFpsSince = null;
      }
    }
  }
  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stop();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointerdown", this.onPointerDown);
    canvas.removeEventListener("pointermove", this.onPointerMove);
    canvas.removeEventListener("pointerup", this.onPointerUp);
    canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.controls.removeEventListener("start", this.onControlStart);
    this.controls.dispose();
    this.resizeObserver.disconnect();
    this.postfx.dispose();
    this.buildings.dispose();
    this.walkway.dispose();
    this.markers.dispose();
    this.world.dispose();
    this.envTarget?.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();

    if (canvas.parentElement) {
      canvas.parentElement.removeChild(canvas);
    }
  }
}
