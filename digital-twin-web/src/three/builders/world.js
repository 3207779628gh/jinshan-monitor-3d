import { Group, Vector3 } from "three";
import { createLighting } from "./lighting";
import { createPaving } from "./paving";
import { createSky } from "./sky";
import { createDistantCity, createSurroundings } from "./surroundings";
import { createTerrain } from "./terrain";
import { createVegetation } from "./vegetation";
import { createWater } from "./water";

/** Builds the whole static environment and aggregates theme/update/dispose. */
export function createWorld(scene, theme) {
  const group = new Group();
  group.name = "world";
  scene.add(group);
  const sky = createSky(scene, theme);
  const water = createWater(scene, theme);
  const terrain = createTerrain(scene, theme);
  const distantCity = createDistantCity(scene, theme);
  const paving = createPaving(scene, theme);
  const vegetation = createVegetation(scene);
  const surroundings = createSurroundings(scene, theme);
  const lighting = createLighting(scene, theme);
  const cameraPosition = new Vector3();

  const applySunDirection = (palette) => {
    const elevation = (palette.light.sun.elevationDeg * Math.PI) / 180;
    const azimuth = (palette.light.sun.azimuthDeg * Math.PI) / 180;
    const x = Math.cos(elevation) * Math.sin(azimuth);
    const y = Math.sin(elevation);
    const z = -Math.cos(elevation) * Math.cos(azimuth);
    sky.setSun(x, y, z, Math.max(0, y));
    water.setSun(x, y, z);
  };

  applySunDirection(theme);

  return {
    group: group,
    sky: sky,
    water: water,
    terrain: terrain,
    distantCity: distantCity,
    paving: paving,
    vegetation: vegetation,
    surroundings: surroundings,
    lighting: lighting,
    applyTheme(palette) {
      sky.applyTheme(palette);
      water.applyTheme(palette);
      water.setSky(palette.sky.top, palette.sky.horizon);
      terrain.applyTheme(palette);
      distantCity.applyTheme(palette);
      paving.applyTheme(palette);
      vegetation.applyTheme(palette);
      surroundings.applyTheme(palette);
      lighting.applyTheme(palette);
      applySunDirection(palette);
    },
    update(time, camera) {
      camera.getWorldPosition(cameraPosition);
      water.update(time, cameraPosition);
    },
    dispose() {
      sky.dispose();
      water.dispose();
      terrain.dispose();
      distantCity.dispose();
      paving.dispose();
      vegetation.dispose();
      surroundings.dispose();
      lighting.dispose();
      scene.remove(group);
    },
  };
}
