import { Color, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from "three";
import { seaFragmentShader, seaVertexShader } from "../shaders/sea";

const SEA_LEVEL = -2.4;

export function createWater(scene, theme) {
  const geometry = new PlaneGeometry(3600, 3600, 150, 150);
  geometry.rotateX(-Math.PI / 2);

  const material = new ShaderMaterial({
    vertexShader: seaVertexShader,
    fragmentShader: seaFragmentShader,
    fog: false,
    uniforms: {
      uTime: {
        value: 0,
      },
      uWaveScale: {
        value: 1,
      },
      uShallow: {
        value: new Color(theme.water.shallow),
      },
      uDeep: {
        value: new Color(theme.water.deep),
      },
      uSkyTop: {
        value: new Color(theme.sky.top),
      },
      uHorizon: {
        value: new Color(theme.sky.horizon),
      },
      uSunDir: {
        value: new Vector3(0.5, 0.6, 0.6),
      },
      uSpecular: {
        value: theme.water.specular,
      },
      uCameraPos: {
        value: new Vector3(),
      },
    },
  });

  const mesh = new Mesh(geometry, material);
  mesh.name = "sea";
  mesh.position.y = SEA_LEVEL;
  mesh.receiveShadow = false;
  mesh.renderOrder = -900;
  scene.add(mesh);

  return {
    mesh: mesh,
    material: material,
    applyTheme(palette) {
      material.uniforms.uShallow.value.set(palette.water.shallow);
      material.uniforms.uDeep.value.set(palette.water.deep);
      material.uniforms.uSpecular.value = palette.water.specular;
    },
    setSky(skyTop, horizon) {
      material.uniforms.uSkyTop.value.set(skyTop);
      material.uniforms.uHorizon.value.set(horizon);
    },
    setSun(x, y, z) {
      material.uniforms.uSunDir.value.set(x, y, z).normalize();
    },
    update(time, cameraPosition) {
      material.uniforms.uTime.value = time;
      material.uniforms.uCameraPos.value.copy(cameraPosition);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      scene.remove(mesh);
    },
  };
}
