import { Color } from "three";

/** Day theme palette. */
export const DAY_THEME = {
  sky: {
    top: "#4A87C4",
    horizon: "#B7CEDF",
    ground: "#7C8B80",
  },
  fog: {
    color: "#A6C0D4",
    density: 0.00072 /* 72e-5 */,
  },
  light: {
    sun: {
      color: "#FFF3DE",
      intensity: 2.15,
      elevationDeg: 38,
      azimuthDeg: 128,
    },
    hemi: {
      sky: "#8FB6D8",
      ground: "#5A6858",
      intensity: 0.46,
    },
    ambient: 0.16,
  },
  material: {
    wall: "#A9A399",
    wallDark: "#7C766B",
    glass: "#2F5B85",
    glassEmissive: 0,
    roof: "#494F56",
    asphalt: "#33373C",
    paving: "#9A958C",
    track: "#8F3B24",
    grass: "#3F6B37",
    pitch: "#2F6428",
    water: "#24608E",
    metal: "#6F787F",
    mountain: "#57685A",
    trim: "#E9E7E2",
    block: "#8B8C86",
  },
  emissive: {
    sailStrip: {
      color: "#35D0E8",
      intensity: 0,
    },
    mediaFacade: {
      color: "#2F7BF6",
      intensity: 0.15,
    },
    hotelWarm: {
      color: "#FFB870",
      intensity: 0,
    },
    lamp: {
      color: "#FFE3B8",
      intensity: 0,
    },
    window: {
      color: "#9FC4E8",
      intensity: 0.05,
    },
    windowCool: {
      color: "#9FC4E8",
      intensity: 0.05,
    },
    bandWarm: {
      color: "#FFC98A",
      intensity: 0,
    },
    latticeWarm: {
      color: "#FFD3A0",
      intensity: 0,
    },
    finCool: {
      color: "#A9C8F0",
      intensity: 0,
    },
    crownRed: {
      color: "#E8342A",
      intensity: 0,
    },
    crownWhite: {
      color: "#FFFFFF",
      intensity: 0,
    },
    artworkRed: {
      color: "#C8102E",
      intensity: 0,
    },
    cityFar: {
      color: "#C8D6E4",
      intensity: 0,
    },
  },
  water: {
    shallow: "#3579AB",
    deep: "#16436C",
    specular: 1,
  },
  toneMappingExposure: 1.18,
};

/** Night theme palette. */
export const NIGHT_THEME = {
  sky: {
    top: "#060A18",
    horizon: "#12294A",
    ground: "#05080F",
  },
  fog: {
    color: "#0A1428",
    density: 0.00072 /* 72e-5 */,
  },
  light: {
    sun: {
      color: "#7FA8E0",
      intensity: 0.7,
      elevationDeg: 35,
      azimuthDeg: 300,
    },
    hemi: {
      sky: "#16305A",
      ground: "#080C14",
      intensity: 1.25,
    },
    ambient: 0.62,
  },
  material: {
    wall: "#4A545F",
    wallDark: "#333B45",
    glass: "#1B3A5C",
    glassEmissive: 0.25,
    roof: "#363E47",
    asphalt: "#22262C",
    paving: "#343A42",
    track: "#5A2E26",
    grass: "#24382A",
    pitch: "#263C24",
    water: "#0B1E38",
    metal: "#525A62",
    mountain: "#1B2622",
    trim: "#6B7280",
    block: "#2E3339",
  },
  emissive: {
    sailStrip: {
      color: "#35D0E8",
      intensity: 1.05,
    },
    mediaFacade: {
      color: "#2F7BF6",
      intensity: 1.15,
    },
    hotelWarm: {
      color: "#FFB870",
      intensity: 0.9,
    },
    lamp: {
      color: "#FFE3B8",
      intensity: 1,
    },
    window: {
      color: "#FFD9A8",
      intensity: 0.62,
    },
    windowCool: {
      color: "#CFE4FF",
      intensity: 0.3,
    },
    bandWarm: {
      color: "#FFC98A",
      intensity: 1.05,
    },
    latticeWarm: {
      color: "#FFD3A0",
      intensity: 0.55,
    },
    finCool: {
      color: "#A9C8F0",
      intensity: 0.62,
    },
    crownRed: {
      color: "#E8342A",
      intensity: 1.3,
    },
    crownWhite: {
      color: "#FFFFFF",
      intensity: 0.8,
    },
    artworkRed: {
      color: "#C8102E",
      intensity: 1.15,
    },
    cityFar: {
      color: "#5C7A9E",
      intensity: 0.16,
    },
  },
  water: {
    shallow: "#12365C",
    deep: "#050F1E",
    specular: 0.6,
  },
  toneMappingExposure: 1.02,
};

const tmpLerpColorA = new Color();

const tmpLerpColorB = new Color();

/** Lerp two colors, returns "#rrggbb". */
export function lerpHexColor(fromColor, toColor, t) {
  tmpLerpColorA.set(fromColor);
  tmpLerpColorB.set(toColor);
  tmpLerpColorA.lerp(tmpLerpColorB, t);
  return `#${tmpLerpColorA.getHexString()}`;
}

function lerpNumber(from, to, t) {
  return from + (to - from) * t;
}

function lerpEmissives(from, to, t) {
  const result = Object.assign({}, from);
  for (const key of Object.keys(from)) {
    result[key] = {
      color: lerpHexColor(from[key].color, to[key].color, t),
      intensity: lerpNumber(from[key].intensity, to[key].intensity, t),
    };
  }
  return result;
}

/** Interpolate between two theme palettes (t in 0..1). */
export function lerpTheme(from, to, t) {
  return t <= 0
    ? from
    : t >= 1
      ? to
      : {
          sky: {
            top: lerpHexColor(from.sky.top, to.sky.top, t),
            horizon: lerpHexColor(from.sky.horizon, to.sky.horizon, t),
            ground: lerpHexColor(from.sky.ground, to.sky.ground, t),
          },
          fog: {
            color: lerpHexColor(from.fog.color, to.fog.color, t),
            density: lerpNumber(from.fog.density, to.fog.density, t),
          },
          light: {
            sun: {
              color: lerpHexColor(from.light.sun.color, to.light.sun.color, t),
              intensity: lerpNumber(from.light.sun.intensity, to.light.sun.intensity, t),
              elevationDeg: lerpNumber(from.light.sun.elevationDeg, to.light.sun.elevationDeg, t),
              azimuthDeg: lerpNumber(from.light.sun.azimuthDeg, to.light.sun.azimuthDeg, t),
            },
            hemi: {
              sky: lerpHexColor(from.light.hemi.sky, to.light.hemi.sky, t),
              ground: lerpHexColor(from.light.hemi.ground, to.light.hemi.ground, t),
              intensity: lerpNumber(from.light.hemi.intensity, to.light.hemi.intensity, t),
            },
            ambient: lerpNumber(from.light.ambient, to.light.ambient, t),
          },
          material: {
            wall: lerpHexColor(from.material.wall, to.material.wall, t),
            wallDark: lerpHexColor(from.material.wallDark, to.material.wallDark, t),
            glass: lerpHexColor(from.material.glass, to.material.glass, t),
            glassEmissive: lerpNumber(from.material.glassEmissive, to.material.glassEmissive, t),
            roof: lerpHexColor(from.material.roof, to.material.roof, t),
            asphalt: lerpHexColor(from.material.asphalt, to.material.asphalt, t),
            paving: lerpHexColor(from.material.paving, to.material.paving, t),
            track: lerpHexColor(from.material.track, to.material.track, t),
            grass: lerpHexColor(from.material.grass, to.material.grass, t),
            pitch: lerpHexColor(from.material.pitch, to.material.pitch, t),
            water: lerpHexColor(from.material.water, to.material.water, t),
            metal: lerpHexColor(from.material.metal, to.material.metal, t),
            mountain: lerpHexColor(from.material.mountain, to.material.mountain, t),
            trim: lerpHexColor(from.material.trim, to.material.trim, t),
            block: lerpHexColor(from.material.block, to.material.block, t),
          },
          emissive: lerpEmissives(from.emissive, to.emissive, t),
          water: {
            shallow: lerpHexColor(from.water.shallow, to.water.shallow, t),
            deep: lerpHexColor(from.water.deep, to.water.deep, t),
            specular: lerpNumber(from.water.specular, to.water.specular, t),
          },
          toneMappingExposure: lerpNumber(from.toneMappingExposure, to.toneMappingExposure, t),
        };
}

/** Sun height factor 0..1 for an hour of day (peak at 12:30). */
export function getSunHeightFactor(hour) {
  if (hour <= 6 || hour >= 19) {
    return 0;
  }
  const noon = 12.5;
  const halfSpan = hour < noon ? noon - 6 : 19 - noon;
  const distance = Math.abs(hour - noon) / halfSpan;
  return Math.max(0, 1 - distance * distance);
}

/** Night blend factor 0..1 for an hour of day (dusk 18–20.5, dawn 5.5–7). */
export function getNightFactor(hour) {
  return hour >= 7 && hour <= 18
    ? 0
    : hour > 20.5 || hour < 5.5
      ? 1
      : hour > 18 && hour <= 20.5
        ? (hour - 18) / 2.5
        : 1 - (hour - 5.5) / 1.5;
}

/** Atmosphere keyframes by hour (fog / sun / sky tint / clouds). */
const ATMOSPHERE_KEYFRAMES = [
  {
    hour: 5,
    fogScale: 1.7,
    fogColor: "#C6D3DE",
    fogMix: 0.8,
    sunColor: "#FFD2A8",
    sunMix: 0.55,
    skyTint: "#D9C4B4",
    skyMix: 0.3,
    cloudCover: 0.12,
    cloudTint: "#DCE6EE",
  },
  {
    hour: 8.5,
    fogScale: 1.05,
    fogColor: "#CBD8E2",
    fogMix: 0.8,
    sunColor: "#FFE6C4",
    sunMix: 0.3,
    skyTint: "#CFDCE6",
    skyMix: 0.2,
    cloudCover: 0.2,
    cloudTint: "#E8EFF4",
  },
  {
    hour: 11,
    fogScale: 0.72,
    fogColor: "#B4C9DC",
    fogMix: 0.7,
    sunColor: "#FFF3DE",
    sunMix: 0.1,
    skyTint: "#9CC0DE",
    skyMix: 0.15,
    cloudCover: 0.45,
    cloudTint: "#F4F8FA",
  },
  {
    hour: 14,
    fogScale: 0.5,
    fogColor: "#A6C0D4",
    fogMix: 0.7,
    sunColor: "#FFF6E6",
    sunMix: 0,
    skyTint: "#5C97D4",
    skyMix: 0.25,
    cloudCover: 0.66,
    cloudTint: "#FFFFFF",
  },
  {
    hour: 16.5,
    fogScale: 0.7,
    fogColor: "#B8C6D2",
    fogMix: 0.75,
    sunColor: "#FFE8C8",
    sunMix: 0.3,
    skyTint: "#E8C79A",
    skyMix: 0.35,
    cloudCover: 0.7,
    cloudTint: "#FFF0DC",
  },
  {
    hour: 18.4,
    fogScale: 1.6,
    fogColor: "#E0A87C",
    fogMix: 0.85,
    sunColor: "#FFB070",
    sunMix: 0.75,
    skyTint: "#F09A5E",
    skyMix: 0.62,
    cloudCover: 0.78,
    cloudTint: "#FFB07A",
  },
  {
    hour: 19.6,
    fogScale: 1.4,
    fogColor: "#7E6A74",
    fogMix: 0.6,
    sunColor: "#C98A78",
    sunMix: 0.5,
    skyTint: "#8A6E8E",
    skyMix: 0.45,
    cloudCover: 0.5,
    cloudTint: "#C08C7E",
  },
  {
    hour: 21,
    fogScale: 1,
    fogColor: "#0F1A2A",
    fogMix: 0,
    sunColor: "#FFF3DE",
    sunMix: 0,
    skyTint: "#0F1A2A",
    skyMix: 0,
    cloudCover: 0.3,
    cloudTint: "#5C6E88",
  },
  {
    hour: 29,
    fogScale: 1,
    fogColor: "#0F1A2A",
    fogMix: 0,
    sunColor: "#FFF3DE",
    sunMix: 0,
    skyTint: "#0F1A2A",
    skyMix: 0,
    cloudCover: 0.3,
    cloudTint: "#5C6E88",
  },
];

export const FOG_DENSITY_SCALE = 0.5;

/** Sample atmosphere keyframes for an hour of day. */
export function sampleAtmosphere(hour) {
  const wrappedHour = hour < 5 ? hour + 24 : hour;
  for (let i = 1; i < ATMOSPHERE_KEYFRAMES.length; i++) {
    const prev = ATMOSPHERE_KEYFRAMES[i - 1];
    const next = ATMOSPHERE_KEYFRAMES[i];
    if (wrappedHour > next.hour) {
      continue;
    }
    const ratio = (wrappedHour - prev.hour) / (next.hour - prev.hour);
    return {
      hour: wrappedHour,
      fogScale: lerpNumber(prev.fogScale, next.fogScale, ratio),
      fogColor: lerpHexColor(prev.fogColor, next.fogColor, ratio),
      fogMix: lerpNumber(prev.fogMix, next.fogMix, ratio),
      sunColor: lerpHexColor(prev.sunColor, next.sunColor, ratio),
      sunMix: lerpNumber(prev.sunMix, next.sunMix, ratio),
      skyTint: lerpHexColor(prev.skyTint, next.skyTint, ratio),
      skyMix: lerpNumber(prev.skyMix, next.skyMix, ratio),
      cloudCover: lerpNumber(prev.cloudCover, next.cloudCover, ratio),
      cloudTint: lerpHexColor(prev.cloudTint, next.cloudTint, ratio),
    };
  }
  return ATMOSPHERE_KEYFRAMES[ATMOSPHERE_KEYFRAMES.length - 1];
}
