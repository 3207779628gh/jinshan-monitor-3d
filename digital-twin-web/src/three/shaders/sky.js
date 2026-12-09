export const skyVertexShader = `
varying vec3 vWorldPos;
void main() {
  vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const skyFragmentShader = `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform float uSunIntensity;
uniform float uSunElevation;
uniform float uCloudCover;
uniform vec3 uCloudTint;
uniform float uTime;
varying vec3 vWorldPos;

float skyHash21(vec2 p) {
p = fract(p * vec2(123.34, 345.45));
p += dot(p, p + 34.345);
return fract(p.x * p.y);
}

float skyNoise(vec2 p) {
vec2 i = floor(p);
vec2 f = fract(p);
vec2 u = f * f * (3.0 - 2.0 * f);
return mix(
  mix(skyHash21(i), skyHash21(i + vec2(1.0, 0.0)), u.x),
  mix(skyHash21(i + vec2(0.0, 1.0)), skyHash21(i + vec2(1.0, 1.0)), u.x),
  u.y
);
}

float skyFbm(vec2 p) {
float s = 0.0;
float a = 0.5;
for (int i = 0; i < 4; i++) {
  s += a * skyNoise(p);
  p *= 2.03;
  a *= 0.5;
}
return s;
}

void main() {
vec3 dir = normalize(vWorldPos);
float h = dir.y;

vec3 col;
if (h > 0.0) {
  col = mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.55));
} else {
  col = mix(uHorizon, uGround, pow(clamp(-h, 0.0, 1.0), 0.45));
}

float sd = max(dot(dir, normalize(uSunDir)), 0.0);

// 日轮：低仰角时更大更红
float discPower = mix(1400.0, 320.0, clamp(1.0 - uSunElevation, 0.0, 1.0));
vec3 discTint = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.97, 0.9), clamp(uSunElevation, 0.0, 1.0));
col += uSunIntensity * pow(sd, discPower) * discTint * 1.6;

// 大气散射光晕
col += uSunIntensity * 0.22 * pow(sd, 5.0) * vec3(1.0, 0.84, 0.64);

// 地平线雾带，让远景自然消隐
// 地平线暖带：不要做得太亮，否则会形成一条生硬的白色横线
float band = exp(-abs(h) * 34.0);
float horizonBlend = clamp(uSunElevation * 1.2, 0.0, 1.0);
col = mix(col, uHorizon * 1.06, band * 0.30 * horizonBlend);

// 云层：视线方向投影到 y=1 平面做 2D fBm。云量由时间轴控制（午后蓝天白云、傍晚晚霞染云）。
if (uCloudCover > 0.002 && h > 0.01) {
  vec2 uv = dir.xz / max(h, 0.08) * 2.6 + vec2(uTime * 0.004, uTime * 0.0016);
  float n = skyFbm(uv);
  float edge = 1.0 - uCloudCover * 0.9;
  float cov = smoothstep(edge, edge + 0.34, n);
  // 靠近地平线变薄，避免出现一条硬边
  cov *= smoothstep(0.015, 0.2, h);
  // 向阳一侧更亮，云才有体积
  float lit = 0.72 + 0.5 * pow(max(dot(dir, normalize(uSunDir)), 0.0), 2.0);
  col = mix(col, uCloudTint * lit, cov * 0.92);
}

gl_FragColor = vec4(col, 1.0);
}
`;
