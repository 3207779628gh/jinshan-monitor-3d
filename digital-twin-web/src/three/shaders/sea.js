export const seaVertexShader = `
uniform float uTime;
uniform float uWaveScale;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vWave;

float wave(vec2 p, vec2 dir, float freq, float speed, float t) {
return sin(dot(p, dir) * freq + t * speed);
}

// 未衰减的原始波高
float rawHeight(vec2 p, float t) {
float w = 0.0;
w += wave(p, normalize(vec2(1.0, 0.35)), 0.030, 0.9, t) * 1.35;
w += wave(p, normalize(vec2(-0.5, 1.0)), 0.052, 1.3, t) * 0.72;
w += wave(p, normalize(vec2(0.8, -0.7)), 0.115, 2.1, t) * 0.28;
w += wave(p, normalize(vec2(-0.2, -1.0)), 0.210, 2.8, t) * 0.13;
return w;
}

// 远处衰减：避免地平线附近出现摩尔纹，也省下无意义的顶点计算
float attenuation(vec2 p) {
return 1.0 - smoothstep(500.0, 1700.0, length(p));
}

void main() {
vec3 pos = position;
vec2 p = pos.xz;

float atten = attenuation(p);
float w = rawHeight(p, uTime) * uWaveScale * atten;
pos.y += w;

// 数值法线：对同一个已衰减的波高函数取偏导
float eps = 2.0;
float hx = rawHeight(p + vec2(eps, 0.0), uTime) * uWaveScale * attenuation(p + vec2(eps, 0.0));
float hz = rawHeight(p + vec2(0.0, eps), uTime) * uWaveScale * attenuation(p + vec2(0.0, eps));

vec3 n = normalize(vec3(-(hx - w) / eps, 1.0, -(hz - w) / eps));
vNormalW = normalize(mat3(modelMatrix) * n);
vWave = w;

vec4 world = modelMatrix * vec4(pos, 1.0);
vWorldPos = world.xyz;
gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const seaFragmentShader = `
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uSkyTop;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform float uSpecular;
uniform float uTime;
uniform vec3 uCameraPos;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vWave;

void main() {
vec3 viewDir = normalize(uCameraPos - vWorldPos);
vec3 n = normalize(vNormalW);

float fres = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 3.2);

// 深浅渐变 + 波峰提亮
float depthMix = clamp((vWorldPos.y + 6.0) / 12.0, 0.0, 1.0);
vec3 base = mix(uDeep, uShallow, depthMix * 0.7 + 0.3);

// 天空反射
vec3 skyCol = mix(uHorizon, uSkyTop, 0.5);
vec3 col = mix(base, skyCol, fres * 0.72);

// 太阳镜面高光带
vec3 h = normalize(normalize(uSunDir) + viewDir);
float spec = pow(max(dot(n, h), 0.0), 180.0);
col += uSpecular * spec * vec3(1.0, 0.95, 0.85) * 1.5;

// 波峰泡沫
float foam = smoothstep(1.1, 2.1, vWave);
col += foam * 0.10 * vec3(0.85, 0.93, 1.0);

gl_FragColor = vec4(col, 1.0);
}
`;
