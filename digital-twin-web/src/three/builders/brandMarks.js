import kingsoftLogoUrl from "../../assets/kingsoft-logo.jpg";
import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Shape,
} from "three";
import { BUILDINGS } from "../../data/buildings";

const KINGSOFT_LOGO_URL = kingsoftLogoUrl;

const BRAND_RED = "#e70012";

const SIGNPOST_BODY_COLOR = "#f2f3ef";

const BRAND_DARK_TEXT_COLOR = "#1b1b1b";

const LOGO_ISLAND_COLOR = "#e9ebe5";

const SIGNPOST_POSITION = [20, 40];

const SIGNPOST_ROTATION = -Math.PI / 4;

const LOGO_ISLAND_POSITION = [15, -172];

const BRAND_LATIN_TEXT = "KINGSOFT";

const BRAND_CN_TEXT = "金山";

const logoImage = new Image();

let logoImageLoaded = false;

const logoRedrawCallbacks = [];

logoImage.onload = () => {
  logoImageLoaded = true;
  for (const listener of logoRedrawCallbacks) {
    listener();
  }
};

logoImage.src = KINGSOFT_LOGO_URL;

function traceRoundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawLogoImage(ctx, x, y, size) {
  ctx.save();
  traceRoundedRect(ctx, x, y, size, size, size * 0.16);
  ctx.clip();
  const drawSize = size * 1.06;
  ctx.drawImage(
    logoImage,
    x + (size - drawSize) / 2,
    y + (size - drawSize) / 2,
    drawSize,
    drawSize,
  );
  ctx.restore();
}

function drawLogoBadge(ctx, x, y, size) {
  ctx.fillStyle = BRAND_RED;
  traceRoundedRect(ctx, x, y, size, size, size * 0.16);
  ctx.fill();

  if (logoImageLoaded) {
    drawLogoImage(ctx, x, y, size);
  }
}

function latinFont(fontSize) {
  return `700 ${fontSize}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
}

function chineseFont(fontSize) {
  return `600 ${fontSize}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`;
}

function drawChineseText(ctx, x, y, fontSize, color) {
  ctx.fillStyle = color;
  ctx.font = chineseFont(fontSize);
  ctx.textBaseline = "middle";
  const letterSpacing = fontSize * 0.06;
  let cursorX = x;
  for (const char of BRAND_CN_TEXT) {
    ctx.fillText(char, cursorX, y);
    cursorX += ctx.measureText(char).width + letterSpacing;
  }
  return cursorX - letterSpacing - x;
}

function measureChineseText(ctx, fontSize) {
  ctx.font = chineseFont(fontSize);
  const letterSpacing = fontSize * 0.06;
  let width = 0;
  for (const char of BRAND_CN_TEXT) {
    width += ctx.measureText(char).width + letterSpacing;
  }
  return width - letterSpacing;
}

function measureLatinText(ctx, fontSize) {
  ctx.font = latinFont(fontSize);
  const letterSpacing = fontSize * 0.07;
  let width = 0;
  for (const char of BRAND_LATIN_TEXT) {
    width += ctx.measureText(char).width + letterSpacing;
  }
  return width - letterSpacing;
}

function drawLatinText(ctx, x, y, fontSize, color) {
  ctx.fillStyle = color;
  ctx.font = latinFont(fontSize);
  ctx.textBaseline = "middle";
  const letterSpacing = fontSize * 0.07;
  let cursorX = x;
  for (const char of BRAND_LATIN_TEXT) {
    ctx.fillText(char, cursorX, y);
    cursorX += ctx.measureText(char).width + letterSpacing;
  }
  return cursorX - letterSpacing - x;
}

/** Canvas texture with Kingsoft logo + "金山 KINGSOFT" wordmark; redrawn when the logo image loads. */
function createLogoTexture(color, layout) {
  const latinFontSize = layout === "stacked" ? 81.92 : 133.12;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("canvas 2d context unavailable");
  }
  const cnWidth = measureChineseText(ctx, 143.36);
  const latinWidth = measureLatinText(ctx, latinFontSize);
  const textWidth =
    layout === "stacked" ? Math.max(cnWidth, latinWidth) : cnWidth + 256 * 0.1 + latinWidth;
  const canvasWidth = Math.ceil(248 + 35.84 + textWidth + 8);
  canvas.width = canvasWidth;
  canvas.height = 256;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  const redraw = () => {
    ctx.clearRect(0, 0, canvasWidth, 256);
    drawLogoBadge(ctx, 8, 8, 240);
    const textX = 248 + 35.84;

    if (layout === "stacked") {
      drawChineseText(ctx, textX, 256 * 0.33, 143.36, color);
      drawLatinText(ctx, textX, 256 * 0.73, latinFontSize, color);
    } else {
      drawChineseText(ctx, textX, 256 / 2, 143.36, color);
      drawLatinText(ctx, textX + cnWidth + 256 * 0.1, 256 / 2, latinFontSize, color);
    }

    texture.needsUpdate = true;
  };
  redraw();
  logoRedrawCallbacks.push(redraw);

  return {
    texture: texture,
    aspect: canvasWidth / 256,
  };
}

const brandSignMaterials = [];

export function applyBrandSignTheme(theme) {
  for (const entry of brandSignMaterials) {
    entry.mat.emissive.set(theme.emissive[entry.key].color);
    entry.mat.emissiveIntensity = theme.emissive[entry.key].intensity;
  }
}

function createSignMaterial(texture, _unused) {
  const material = new MeshStandardMaterial({
    map: texture,
    alphaTest: 0.5,
    side: DoubleSide,
    roughness: 0.55,
    metalness: 0.05,
  });
  material.emissive.set("#ffffff");
  material.emissiveMap = texture;
  material.emissiveIntensity = 0;

  brandSignMaterials.push({
    mat: material,
    key: "crownWhite",
  });

  return material;
}

function createSignGeometry(texture, aspect, width) {
  const geometry = new PlaneGeometry(width, width / aspect);
  geometry.userData.texture = texture;
  return geometry;
}

function createPlainMaterial(color, roughness, metalness = 0.05) {
  return new MeshStandardMaterial({
    color: color,
    roughness: roughness,
    metalness: metalness,
  });
}

function addCrownSign(parent, logo) {
  const building = BUILDINGS.find((item) => item.id === "b7");
  if (!building) {
    return;
  }
  const signWidth = 12;
  const halfWidth = building.size[0] / 2;
  const signY = 84;
  const gap = 2.45;
  const sign = new Mesh(
    createSignGeometry(logo.texture, logo.aspect, signWidth),
    createSignMaterial(logo.texture),
  );
  sign.name = "brand-crown-sign";
  sign.castShadow = false;
  sign.receiveShadow = false;
  sign.userData.pickId = building.id;
  sign.userData.pickKind = "building";
  const crown = new Group();
  crown.name = "brand-crown";
  crown.position.set(building.center[0], 0, building.center[1]);
  crown.rotation.y = building.rotation ?? 0;
  sign.position.set(-halfWidth - gap, signY, 0);
  sign.rotation.y = -Math.PI / 2;
  crown.add(sign);
  parent.add(crown);
}

function addBrandSignpost(parent, logo) {
  const signpost = new Group();
  signpost.name = "brand-signpost";
  signpost.position.set(SIGNPOST_POSITION[0], 0, SIGNPOST_POSITION[1]);
  signpost.rotation.y = SIGNPOST_ROTATION;
  const plinthShape = new Shape();
  plinthShape.moveTo(-5.2 / 2, 0);
  plinthShape.lineTo(5.2 / 2, 0);
  plinthShape.lineTo(4.2 / 2, 3);
  plinthShape.lineTo(-4.2 / 2, 3);
  plinthShape.closePath();
  const plinthGeometry = new ExtrudeGeometry(plinthShape, {
    depth: 0.5,
    bevelEnabled: false,
  });
  plinthGeometry.translate(0, 0, -0.5 / 2);
  const plinth = new Mesh(plinthGeometry, createPlainMaterial(SIGNPOST_BODY_COLOR, 0.62));
  plinth.position.y = 0.6;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  signpost.add(plinth);
  const base = new Mesh(new BoxGeometry(6, 0.6, 1.4), createPlainMaterial(BRAND_RED, 0.5, 0.1));
  base.position.y = 0.3;
  base.castShadow = true;
  base.receiveShadow = true;
  signpost.add(base);
  const signWidth = 3.4;
  const face = new Mesh(
    createSignGeometry(logo.texture, logo.aspect, signWidth),
    createSignMaterial(logo.texture),
  );
  face.name = "brand-signpost-face";
  face.position.set(0, 0.6 + 3 * 0.52, 0.5 / 2 + 0.03);
  signpost.add(face);
  parent.add(signpost);
}

function addLogoIsland(parent, logo) {
  const island = new Group();
  island.name = "brand-island";
  island.position.set(LOGO_ISLAND_POSITION[0], 0, LOGO_ISLAND_POSITION[1]);
  const islandHeight = 0.9;
  const islandBase = new Mesh(
    new CylinderGeometry(1, 1.12, islandHeight, 40),
    createPlainMaterial(LOGO_ISLAND_COLOR, 0.95),
  );
  islandBase.scale.set(7, 1, 4.5);
  islandBase.position.y = islandHeight / 2;
  islandBase.receiveShadow = true;
  island.add(islandBase);
  const signWidth = 7;
  const face = new Mesh(
    createSignGeometry(logo.texture, logo.aspect, signWidth),
    createSignMaterial(logo.texture),
  );
  face.name = "brand-island-face";
  face.position.set(0, islandHeight + 0.4, -3.6);
  face.rotation.y = Math.PI;
  island.add(face);
  parent.add(island);
}

export function buildBrandMarks() {
  const group = new Group();
  group.name = "brand-marks";
  addCrownSign(group, createLogoTexture("#ffffff", "stacked"));
  addBrandSignpost(group, createLogoTexture(BRAND_DARK_TEXT_COLOR, "inline"));
  addLogoIsland(group, createLogoTexture("#ffffff", "inline"));
  return group;
}
