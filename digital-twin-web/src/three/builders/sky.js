import { BackSide, Color, FogExp2, Mesh, ShaderMaterial, SphereGeometry } from "three";
import { skyFragmentShader, skyVertexShader } from "../shaders/sky";

const SKY_RADIUS = 1600;

export function createSky(scene, theme) {
  const geometry = new SphereGeometry(SKY_RADIUS, 40, 24);

  const material = new ShaderMaterial({
    vertexShader: skyVertexShader,
    fragmentShader: skyFragmentShader,
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: {
        value: new Color(theme.sky.top),
      },
      uHorizon: {
        value: new Color(theme.sky.horizon),
      },
      uGround: {
        value: new Color(theme.sky.ground),
      },
      uSunDir: {
        value: new Color(1, 1, 1),
      },
      uSunIntensity: {
        value: 1,
      },
      uSunElevation: {
        value: 0.8,
      },
      uCloudCover: {
        value: 0.45,
      },
      uCloudTint: {
        value: new Color("#FFFFFF"),
      },
      uTime: {
        value: 0,
      },
    },
  });

  const mesh = new Mesh(geometry, material);
  mesh.name = "sky-dome";
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000 /* -1e3 */;
  scene.add(mesh);
  const fog = new FogExp2(new Color(theme.fog.color), theme.fog.density);
  scene.fog = fog;

  return {
    mesh: mesh,
    material: material,
    applyTheme(palette) {
      material.uniforms.uTop.value.set(palette.sky.top);
      material.uniforms.uHorizon.value.set(palette.sky.horizon);
      material.uniforms.uGround.value.set(palette.sky.ground);
      fog.color.set(palette.fog.color);
      fog.density = palette.fog.density;
    },
    setSun(x, y, z, elevation) {
      material.uniforms.uSunDir.value.setRGB(x, y, z);
      material.uniforms.uSunElevation.value = elevation;
    },
    setClouds(cover, tint) {
      material.uniforms.uCloudCover.value = cover;
      material.uniforms.uCloudTint.value.set(tint);
    },
    update(time) {
      material.uniforms.uTime.value = time;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      scene.remove(mesh);
    },
  };
}
