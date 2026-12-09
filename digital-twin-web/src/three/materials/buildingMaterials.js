import { Color, DoubleSide, FrontSide, MeshStandardMaterial } from "three";

function applyEmissiveStyle(material, style) {
  material.color.set(style.color);
  material.emissive.set(style.color);
  material.emissiveIntensity = style.intensity;
}

const FLOOR_EXPLODE_PROGRAM_KEY = "building-floor-explode";

/** Patch a MeshStandardMaterial for floor explode / focus floor / lit window grid. */
function patchFloorExplodeMaterial(material, uniforms, windowMask = false, twinkle = false) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uExplode = uniforms.uExplode;
    shader.uniforms.uFocusFloor = uniforms.uFocusFloor;
    shader.uniforms.uFocusMix = uniforms.uFocusMix;
    shader.uniforms.uTime = uniforms.uTime;

    shader.uniforms.uWindowMask = {
      value: windowMask ? 1 : 0,
    };

    shader.uniforms.uTwinkle = {
      value: twinkle ? 1 : 0,
    };

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
         attribute float aFloorIndex;
         uniform float uExplode;
         varying float vFloorIndex;
         varying float vWinU;
         varying float vWinV;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         // 窗格坐标取物体空间（不含爆炸位移），保证爆炸/剖切时图案不滑动。
         // 依据法线选轴，使图案沿每个立面自身水平方向排布。
         vWinU = abs(normal.x) > abs(normal.z) ? position.z : position.x;
         vWinV = position.y;
         transformed.y += aFloorIndex * uExplode;
         vFloorIndex = aFloorIndex;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
         uniform float uFocusFloor;
         uniform float uFocusMix;
         uniform float uWindowMask;
         uniform float uTwinkle;
         uniform float uTime;
         varying float vFloorIndex;
         varying float vWinU;
         varying float vWinV;
         float winHash(float a, float b) {
           return fract(sin(a * 12.9898 + b * 78.233) * 43758.5453);
         }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
         // 幕墙窗格：按 3.2m 开间 × 3.4m 层高分格，哈希决定该格是否亮灯。
         // 没有这层，整条玻璃带会均匀发光，夜里变成“斑马纹”。
         if (uWindowMask > 0.5) {
           float cellU = floor(vWinU / 3.2);
           float cellV = floor(vWinV / 3.4);
           float h = winHash(cellU, cellV);
           float lit = step(0.34, h);
           // 星闪（7、9 号楼）：极少数格子随时间脉动，做出玻璃幕墙“星光”感。
           if (uTwinkle > 0.5) {
             float tw = 0.5 + 0.5 * sin(uTime * 1.7 + h * 63.0);
             lit = clamp(lit * (0.55 + 0.45 * tw) + step(0.94, h) * tw, 0.0, 1.0);
           }
           totalEmissiveRadiance *= mix(0.06, 1.0, lit);
         }
         float isFocus = step(abs(vFloorIndex - uFocusFloor), 0.001) * uFocusMix;
         totalEmissiveRadiance += vec3(0.09, 0.62, 0.78) * isFocus * 2.4;
         diffuseColor.rgb = mix(diffuseColor.rgb * 0.18, diffuseColor.rgb,
                               1.0 - uFocusMix * (1.0 - isFocus));`,
      );
  };

  material.customProgramCacheKey = () => FLOOR_EXPLODE_PROGRAM_KEY;
}

/** Build the building material set for a night-lighting profile. */
export function createBuildingMaterials(theme, profile = "neutral", sharedUniforms) {
  const uniforms = sharedUniforms ?? {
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

  const windowKey = profile === "lattice" || profile === "vertical" ? "windowCool" : "window";
  const twinkle = profile === "lattice";

  const wall = new MeshStandardMaterial({
    color: new Color(theme.material.wall),
    roughness: 0.78,
    metalness: 0.06,
  });

  const wallDark = new MeshStandardMaterial({
    color: new Color(theme.material.wallDark),
    roughness: 0.82,
    metalness: 0.05,
  });

  const glass = new MeshStandardMaterial({
    color: new Color(theme.material.glass),
    roughness: 0.16,
    metalness: 0.62,
    emissive: new Color(theme.emissive[windowKey].color),
    emissiveIntensity: theme.emissive[windowKey].intensity,
    transparent: false,
  });

  const metal = new MeshStandardMaterial({
    color: new Color(theme.material.metal),
    roughness: 0.42,
    metalness: 0.75,
  });

  const roof = new MeshStandardMaterial({
    color: new Color(theme.material.roof),
    roughness: 0.9,
    metalness: 0.12,
  });

  const sail = new MeshStandardMaterial({
    color: new Color(theme.emissive.sailStrip.color),
    roughness: 0.3,
    metalness: 0.2,
    emissive: new Color(theme.emissive.sailStrip.color),
    emissiveIntensity: theme.emissive.sailStrip.intensity,
  });

  const hotelWarm = new MeshStandardMaterial({
    color: new Color(theme.emissive.hotelWarm.color),
    roughness: 0.5,
    metalness: 0.1,
    emissive: new Color(theme.emissive.hotelWarm.color),
    emissiveIntensity: theme.emissive.hotelWarm.intensity,
    side: DoubleSide,
  });

  const makeEmissive = (key, side = FrontSide) =>
    new MeshStandardMaterial({
      color: new Color(theme.emissive[key].color),
      roughness: 0.4,
      metalness: 0.15,
      emissive: new Color(theme.emissive[key].color),
      emissiveIntensity: theme.emissive[key].intensity,
      side: side,
    });

  const band = makeEmissive("bandWarm");
  const lattice = makeEmissive("latticeWarm");
  const fin = makeEmissive("finCool");
  const crownRed = makeEmissive("crownRed", DoubleSide);
  const crownWhite = makeEmissive("crownWhite", DoubleSide);

  const trimWhite = new MeshStandardMaterial({
    color: new Color(theme.material.trim),
    roughness: 0.7,
    metalness: 0.03,
  });

  const artwork = new MeshStandardMaterial({
    color: new Color(theme.emissive.artworkRed.color),
    roughness: 0.46,
    metalness: 0.28,
    emissive: new Color(theme.emissive.artworkRed.color),
    emissiveIntensity: theme.emissive.artworkRed.intensity,
  });

  const all = [
    wall,
    wallDark,
    glass,
    metal,
    roof,
    sail,
    hotelWarm,
    band,
    lattice,
    fin,
    crownRed,
    crownWhite,
    trimWhite,
    artwork,
  ];
  for (const material of all) {
    if (material !== artwork) {
      patchFloorExplodeMaterial(
        material,
        uniforms,
        material === glass,
        twinkle && material === glass,
      );
    }
  }
  return {
    profile: profile,
    wall: wall,
    wallDark: wallDark,
    glass: glass,
    metal: metal,
    roof: roof,
    sail: sail,
    hotelWarm: hotelWarm,
    band: band,
    lattice: lattice,
    fin: fin,
    crownRed: crownRed,
    crownWhite: crownWhite,
    trimWhite: trimWhite,
    artwork: artwork,
    all: all,
    uniforms: uniforms,
    applyTheme(nextTheme) {
      wall.color.set(nextTheme.material.wall);
      wallDark.color.set(nextTheme.material.wallDark);
      glass.color.set(nextTheme.material.glass);
      glass.emissive.set(nextTheme.emissive[windowKey].color);
      glass.emissiveIntensity = nextTheme.emissive[windowKey].intensity;
      metal.color.set(nextTheme.material.metal);
      roof.color.set(nextTheme.material.roof);
      applyEmissiveStyle(sail, nextTheme.emissive.sailStrip);
      applyEmissiveStyle(hotelWarm, nextTheme.emissive.hotelWarm);
      applyEmissiveStyle(band, nextTheme.emissive.bandWarm);
      applyEmissiveStyle(lattice, nextTheme.emissive.latticeWarm);
      applyEmissiveStyle(fin, nextTheme.emissive.finCool);
      applyEmissiveStyle(crownRed, nextTheme.emissive.crownRed);
      applyEmissiveStyle(crownWhite, nextTheme.emissive.crownWhite);
      trimWhite.color.set(nextTheme.material.trim);
      applyEmissiveStyle(artwork, nextTheme.emissive.artworkRed);
    },
    setClippingPlanes(planes) {
      for (const material of all) {
        material.clippingPlanes = planes.length ? planes : null;
        material.clipShadows = true;
        material.needsUpdate = true;
      }
    },
    setExplode(amount) {
      uniforms.uExplode.value = amount;
    },
    setFocusFloor(floor) {
      uniforms.uFocusFloor.value = floor ?? -1;
      uniforms.uFocusMix.value = floor === null ? 0 : 1;
    },
    dispose() {
      for (const material of all) {
        material.dispose();
      }
    },
  };
}
