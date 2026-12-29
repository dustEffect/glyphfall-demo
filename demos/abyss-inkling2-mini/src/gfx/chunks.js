// Shared GLSL chunks. Defined once, composed by import in shaders.
// Chunk names are exported as strings; compose with .join("\n").

export const CHUNK_HASH = /* glsl */ `
float hash1(float n) { return fract(sin(n) * 43758.5453123); }
float hash2(vec2 p) { return hash1(dot(p, vec2(127.1, 311.7))); }
float hash3(vec3 p) { return hash1(dot(p, vec3(127.1, 311.7, 74.7))); }
`;

export const CHUNK_NOISE = /* glsl */ `
float noise(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = hash3(i);
  float b = hash3(i + vec3(1.0, 0.0, 0.0));
  float c = hash3(i + vec3(0.0, 1.0, 0.0));
  float d = hash3(i + vec3(1.0, 1.0, 0.0));
  float e = hash3(i + vec3(0.0, 0.0, 1.0));
  float f1 = hash3(i + vec3(1.0, 0.0, 1.0));
  float g = hash3(i + vec3(0.0, 1.0, 1.0));
  float h = hash3(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y),
             mix(mix(e, f1, u.x), mix(g, h, u.x), u.y), u.z);
}
`;

export const CHUNK_PALETTE = /* glsl */ `
vec3 palette(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
  return a + b * cos(6.28318530718 * (c * t + d));
}
`;

export const CHUNK_ACES = /* glsl */ `
vec3 aces(vec3 v) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((v * (a * v + b)) / (v * (c * v + d) + e), 0.0, 1.0);
}
`;

export const CHUNK_SDF = /* glsl */ `
float sdSphere(vec3 p, float r) { return length(p) - r; }
float sdBox(vec3 p, vec3 b) { vec3 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0); }
float sdCylinder(vec3 p, vec2 h) { vec2 d = vec2(length(p.xz) - h.x, abs(p.y) - h.y); return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)); }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
`;

export const CHUNK_FBM = /* glsl */ `
float fbm3(vec3 p, int octaves) {
  float sum = 0.0; float amp = 0.5; float freq = 1.0;
  for (int i = 0; i < 6; i++) { if (i >= octaves) break; sum += amp * noise(p * freq); freq *= 2.0; amp *= 0.5; }
  return sum;
}
`;

export const CHUNK_CAUSTICS = /* glsl */ `
float caustic(vec2 p, float t) {
  float v = 0.0;
  v += sin(p.x * 3.1 + t * 1.3) * sin(p.y * 2.7 - t * 1.1);
  v += sin((p.x + p.y) * 5.3 + t * 2.0) * 0.5;
  v += sin(p.x * 8.7 - t * 1.7) * sin(p.y * 7.9 + t * 1.4) * 0.25;
  return clamp(v / 1.5 + 0.5, 0.0, 1.0);
}
`;
