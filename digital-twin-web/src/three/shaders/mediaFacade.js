export const mediaFacadeVertexShader = `
#include <clipping_planes_pars_vertex>
attribute float aFloorIndex;
uniform float uExplode;
varying vec2 vUv;
varying float vFloorIndex;

void main() {
  vUv = uv;
  vFloorIndex = aFloorIndex;
  vec3 transformed = position;
  transformed.y += aFloorIndex * uExplode;
  #include <clipping_planes_vertex>
  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
}
`;

export const mediaFacadeFragmentShader = `
#include <clipping_planes_pars_fragment>
uniform float uTime;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uIntensity;
uniform vec2 uGrid;
varying vec2 vUv;
varying float vFloorIndex;

float hash21(vec2 p) {
return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
#include <clipping_planes_fragment>
vec2 uv = vUv * uGrid;
vec2 cell = floor(uv);
vec2 f = fract(uv);
// 像素块内留缝，形成 LED 点阵感
float px = step(0.07, f.x) * step(f.x, 0.93) * step(0.07, f.y) * step(f.y, 0.93);

float t = uTime * 0.32;
// 斜向波：媒体幕墙的主旋律
float wave = sin(cell.x * 0.44 - t * 2.0 + cell.y * 0.19) * 0.5 + 0.5;
// 竖向扫描
float scan = smoothstep(0.15, 1.0, sin(vUv.y * 3.4 - t * 1.5) * 0.5 + 0.5);
// 随机闪烁
float twinkle = step(0.63, fract(hash21(cell) + t * 0.55));

float v = wave * 0.62 + scan * 0.34 + twinkle * 0.32;
vec3 col = mix(uColorA, uColorB, clamp(wave, 0.0, 1.0));
float a = px * clamp(v, 0.0, 1.5) * uIntensity;
gl_FragColor = vec4(col * a, a);
}
`;
