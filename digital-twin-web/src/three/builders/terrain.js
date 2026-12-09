import { Color, ConeGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, Shape } from "three";
import { LAND_OUTLINE, SHORELINE_POINTS } from "../../data/surroundings";
import { createRoadRibbonGeometry, extrudeShapeUp, mergeNonIndexed } from "../utils/geometry";
import { createSeededRandom } from "../utils/random";

function createLandShape() {
  const shape = new Shape();

  LAND_OUTLINE.forEach(([x, z], index) => {
    if (index === 0) {
      shape.moveTo(x, -z);
    } else {
      shape.lineTo(x, -z);
    }
  });

  shape.closePath();
  return shape;
}

export function createTerrain(scene, theme) {
  const group = new Group();
  group.name = "terrain";
  scene.add(group);
  const landGeometry = extrudeShapeUp(createLandShape(), 6);
  landGeometry.translate(0, -6, 0);

  const landMaterial = new MeshStandardMaterial({
    color: new Color(theme.material.grass),
    roughness: 0.95,
    metalness: 0,
    flatShading: false,
  });

  const land = new Mesh(landGeometry, landMaterial);
  land.name = "land";
  land.receiveShadow = true;
  group.add(land);
  const beachGeometry = createRoadRibbonGeometry(SHORELINE_POINTS, 20, -0.35, 8);

  const beachMaterial = new MeshStandardMaterial({
    color: new Color("#B9A57F"),
    roughness: 1,
    metalness: 0,
  });

  const beach = new Mesh(beachGeometry, beachMaterial);
  beach.name = "beach";
  group.add(beach);
  const mountains = new Group();
  mountains.name = "mountains";
  const random = createSeededRandom(20260924);

  const ranges = [
    {
      center: [120, -1500],
      spread: 1500,
      count: 22,
      base: 220,
    },
    {
      center: [1350, -500],
      spread: 1100,
      count: 16,
      base: 190,
    },
    {
      center: [-1400, -900],
      spread: 900,
      count: 12,
      base: 170,
    },
  ];

  const mountainMaterial = new MeshStandardMaterial({
    color: new Color(theme.material.mountain),
    roughness: 1,
    metalness: 0,
    flatShading: true,
  });

  const cones = [];
  for (const range of ranges) {
    for (let i = 0; i < range.count; i++) {
      const height = range.base * (0.55 + random() * 0.85);
      const radius = height * (0.7 + random() * 0.7);
      const cone = new ConeGeometry(radius, height, 5 + Math.floor(random() * 3), 1);

      cone.applyMatrix4(
        new Matrix4()
          .makeScale(1, 1, 0.6 + random() * 0.5)
          .premultiply(new Matrix4().makeRotationY(random() * Math.PI))
          .premultiply(
            new Matrix4().makeTranslation(
              range.center[0] + (random() - 0.5) * range.spread,
              height / 2 - 6,
              range.center[1] + (random() - 0.5) * range.spread * 0.45,
            ),
          ),
      );

      cones.push(cone);
    }
  }
  mountains.add(new Mesh(mergeNonIndexed(cones), mountainMaterial));
  group.add(mountains);

  return {
    group: group,
    land: land,
    beach: beach,
    mountains: mountains,
    applyTheme(palette) {
      landMaterial.color.set(palette.material.grass);
      mountainMaterial.color.set(palette.material.mountain);
    },
    dispose() {
      landGeometry.dispose();
      landMaterial.dispose();
      beachGeometry.dispose();
      beachMaterial.dispose();
      mountainMaterial.dispose();

      mountains.traverse((child) => {
        if (child instanceof Mesh) {
          child.geometry.dispose();
        }
      });

      scene.remove(group);
    },
  };
}
