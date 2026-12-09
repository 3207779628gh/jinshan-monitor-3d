import { AdditiveBlending, Color, DoubleSide, ShaderMaterial, Vector2 } from "three";
import { mediaFacadeFragmentShader, mediaFacadeVertexShader } from "../shaders/mediaFacade";

/** LED media-facade ShaderMaterial wrapper. */
export function createMediaFacadeMaterial(theme) {
  const material = new ShaderMaterial({
    vertexShader: mediaFacadeVertexShader,
    fragmentShader: mediaFacadeFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    clipping: true,
    uniforms: {
      uTime: {
        value: 0,
      },
      uColorA: {
        value: new Color(theme.emissive.mediaFacade.color),
      },
      uColorB: {
        value: new Color("#7BE3FF"),
      },
      uIntensity: {
        value: theme.emissive.mediaFacade.intensity,
      },
      uGrid: {
        value: new Vector2(46, 26),
      },
      uExplode: {
        value: 0,
      },
    },
  });
  return {
    material: material,
    setGrid(columns, rows) {
      material.uniforms.uGrid.value.set(columns, rows);
    },
    update(time) {
      material.uniforms.uTime.value = time;
    },
    applyTheme(nextTheme) {
      material.uniforms.uColorA.value.set(nextTheme.emissive.mediaFacade.color);
      material.uniforms.uIntensity.value = nextTheme.emissive.mediaFacade.intensity;
    },
    setExplodeUniform(explodeUniform) {
      material.uniforms.uExplode = explodeUniform;
    },
    dispose() {
      material.dispose();
    },
  };
}
