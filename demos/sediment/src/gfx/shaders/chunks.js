// Shared GLSL chunks, defined once and composed by import. Every
// shader in the demo is built from these pieces; duplicating a hash
// or noise function across files is a defect.

export const hashChunk = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

export const noiseChunk = /* glsl */ `
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
// Ashima 3D simplex noise, adapted from the public-domain snoise.
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
vec3 gradFromSeed(float seed) {
  return normalize(vec3(
    hash13(vec3(seed, seed * 1.7, seed * 0.3)) * 2.0 - 1.0,
    hash13(vec3(seed * 0.3, seed, seed * 1.7)) * 2.0 - 1.0,
    hash13(vec3(seed * 1.7, seed * 0.3, seed)) * 2.0 - 1.0));
}
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = vec3(mix(l.z, g.x, g.x), mix(l.x, g.y, g.y), mix(l.y, g.z, g.z));
  vec3 i2 = vec3(mix(l.y, g.z, g.z), mix(l.y, g.x, g.x), mix(l.x, g.y, g.y));
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p0 = permute(permute(permute(i.x + vec4(0.0, i1.x, i2.x, 1.0))
    + vec4(0.0, i1.y, i2.y, 1.0)) + vec4(0.0, i1.z, i2.z, 1.0));
  float n0 = max(0.6 - dot(x0, x0), 0.0);
  float n1 = max(0.6 - dot(x1, x1), 0.0);
  float n2 = max(0.6 - dot(x2, x2), 0.0);
  float n3 = max(0.6 - dot(x3, x3), 0.0);
    vec3 grad0 = gradFromSeed(p0.x);
  vec3 grad1 = gradFromSeed(p0.y);
  vec3 grad2 = gradFromSeed(p0.z);
  vec3 grad3 = gradFromSeed(p0.w);
  return n0 * n0 * n0 * n0 * dot(grad0, x0)
    + n1 * n1 * n1 * n1 * dot(grad1, x1)
    + n2 * n2 * n2 * n2 * dot(grad2, x2)
    + n3 * n3 * n3 * n3 * dot(grad3, x3);
}
float fbm3(vec3 p, int octaves) {
  float sum = 0.0;
  float amplitude = 0.5;
  float total = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= octaves) break;
    sum += amplitude * snoise(p);
    total += amplitude;
    p = p * 2.02 + vec3(11.3, 7.1, 5.7);
    amplitude *= 0.5;
  }
  return 0.5 + 0.5 * sum / max(total, 0.001);
}
`;

export const paletteChunk = /* glsl */ `
// Cosine palette (I. Quilez): a + b * cos(2 * PI * (c * t + d)).
vec3 sedimentPalette(float t) {
  return 0.5 + 0.5 * cos(6.28318530718 * (vec3(1.0, 0.95, 0.9) * t
    + vec3(0.0, 0.08, 0.35)));
}
`;

export const acesChunk = /* glsl */ `
// Narkowicz ACES approximation, applied manually in the final pass.
vec3 acesTonemap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
`;

export const sdfChunk = /* glsl */ `
float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}
float sdCylinder(vec3 p, float h, float r) {
  vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
mat2 rot2(float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return mat2(c, -s, s, c);
}
`;
