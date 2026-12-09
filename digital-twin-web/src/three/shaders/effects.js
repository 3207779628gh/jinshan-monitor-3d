export const markerVertexShader = `
attribute float aPhase;
attribute float aKind;
uniform float uTime;
varying vec2 vUv;
varying float vPhase;
varying float vKind;
void main() {
vUv = uv;
vPhase = aPhase;
vKind = aKind;
gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const markerFragmentShader = `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uTime;
uniform float uSpeed;
uniform float uMode;
varying vec2 vUv;
varying float vPhase;
varying float vKind;

void main() {
float lum;
float alpha;

if (vKind < 0.5) {
  // 光柱：底部实、顶部虚
  float grad = pow(1.0 - clamp(vUv.y, 0.0, 1.0), 1.7);
  if (uMode > 0.5) {
    float flash = 0.45 + 0.55 * sin(uTime * 5.2 + vPhase * 6.2831);
    lum = grad * 1.5 * flash;
    alpha = grad * 0.85 * flash;
  } else {
    float t = fract(uTime * uSpeed + vPhase);
    float pulse = smoothstep(0.3, 0.0, abs(vUv.y - t)) * 1.7;
    lum = grad * 0.5 + pulse;
    alpha = clamp(grad * 0.42 + pulse * 0.85, 0.0, 1.0);
  }
} else {
  // 地环：由内向外的扩散脉冲
  float r = length(vUv * 2.0 - 1.0);
  float base = smoothstep(1.0, 0.68, r) * 0.3;
  if (uMode > 0.5) {
    float flash = 0.35 + 0.65 * sin(uTime * 5.2 + vPhase * 6.2831);
    lum = base * 1.6 * flash;
    alpha = clamp(base * 0.7 * flash, 0.0, 1.0);
  } else {
    float t = fract(uTime * uSpeed + vPhase);
    float ring = smoothstep(0.07, 0.0, abs(r - (0.72 + t * 0.28)));
    lum = base + ring * 1.3;
    alpha = clamp(base * 0.55 + ring, 0.0, 1.0);
  }
}

gl_FragColor = vec4(uColor * lum * uIntensity, alpha * uIntensity);
}
`;

export const trafficFlowVertexShader = `
attribute vec3 aOrigin;
attribute vec3 aDelta;
attribute float aPhase;
attribute float aSpeed;
uniform float uTime;
uniform float uSize;
varying float vFade;
void main() {
float t = fract(uTime * aSpeed + aPhase);
vec3 p = aOrigin + aDelta * t;
vFade = sin(t * 3.14159);
vec4 mv = modelViewMatrix * vec4(p, 1.0);
gl_Position = projectionMatrix * mv;
gl_PointSize = uSize * (300.0 / max(1.0, -mv.z));
}
`;

export const trafficFlowFragmentShader = `
uniform vec3 uColor;
uniform float uIntensity;
varying float vFade;
void main() {
vec2 d = gl_PointCoord - 0.5;
float a = smoothstep(0.5, 0.08, length(d));
gl_FragColor = vec4(uColor * uIntensity, a * vFade * uIntensity);
}
`;

export const lightPoolVertexShader = `
varying vec2 vUv;
void main() {
vUv = uv;
gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const lightPoolFragmentShader = `
uniform vec3 uColor;
uniform float uIntensity;
varying vec2 vUv;

void main() {
vec2 d = vUv - 0.5;
float r = length(d) * 2.0;
float falloff = smoothstep(1.0, 0.0, r);
falloff = pow(falloff, 2.2);
gl_FragColor = vec4(uColor * uIntensity * falloff, falloff * uIntensity);
}
`;
