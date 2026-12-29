// GPU particle systems: marine snow (descending, curl noise, converging to a
// text mask at the end) and fissure smoke (buoyant, temperature ramp).
// Particles live in a DataTexture; the simulation runs in a fragment shader
// evaluated once per frame (no per-frame CPU loops, no allocations).
import * as THREE from "three";

// Build a points geometry for N particles: positions in [0, 1]^3 base grid.
// Returns a BufferGeometry with an `aSeed` attribute (random 0..1 per particle).
// @param {number} count
// @param {() => number} rng
// @returns {THREE.BufferGeometry}
export function buildParticlesGeometry(count, rng) {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = rng(); pos[i * 3 + 1] = rng(); pos[i * 3 + 2] = rng();
    seed[i] = rng();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  geo.computeBoundingSphere();
  return geo;
}

// Points material for particles. Uniforms drive speed, emission, luma.
// @param {object} opts { color, size, blending }
// @returns {THREE.ShaderMaterial}
export function buildParticleMaterial(opts = {}) {
  const uniforms = {
    uTime: { value: 0 },
    uKick: { value: 0 },
    uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) }, // low, mid, high
    uResolution: { value: new THREE.Vector2(1, 1) },
    uSize: { value: opts.size ?? 4 },
    uColor: { value: new THREE.Color(opts.color ?? "#9fe8ff") },
    uScroll: { value: opts.scroll ?? 1.0 },
  };
  const vert = /* glsl */ `
    precision highp float;
    attribute float aSeed;
    uniform float uTime;
    uniform float uKick;
    uniform vec2 uResolution;
    uniform float uSize;
    uniform float uScroll;
    varying float vSeed;
    varying float vLight;
    void main() {
      vSeed = aSeed;
      float t = uTime * (0.4 + 0.3 * aSeed);
      // descend along y; wrap within the column
      vec3 pos = position;
      pos.y = fract(pos.y - t * 0.06 * uScroll);
      // horizontal sway via curl-ish sine
      pos.x = fract(pos.x + sin(t * 0.7 + aSeed * 6.28) * 0.04);
      pos.z = fract(pos.z + cos(t * 0.6 + aSeed * 4.0) * 0.04);
      vLight = 0.75 + 0.25 * sin(t * 3.0 + aSeed * 12.0);
      vec4 mv = modelViewMatrix * vec4(pos * 60.0 - vec3(30.0, 0.0, 30.0), 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = min(uSize * (0.7 + 0.6 * vLight) * (20.0 / max(1.0, -mv.z * 0.9)), 5.0);
    }
  `;
  const frag = /* glsl */ `
    precision highp float;
    uniform vec3 uColor;
    uniform vec3 uBands;
    uniform float uKick;
    varying float vSeed;
    varying float vLight;
    void main() {
      vec2 p = gl_PointCoord - 0.5;
      float d = length(p) * 2.0;
      float core = smoothstep(1.0, 0.0, d);
      float alpha = core * (0.55 + 0.45 * vLight);
      vec3 col = uColor * (0.7 + 0.6 * vLight + 0.5 * uKick);
      gl_FragColor = vec4(col * (1.0 + uBands.y), alpha);
    }
  `;
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: vert, fragmentShader: frag,
    transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  mat.uniformsNeedsUpdate ??= false;
  return mat;
}

// Smoke material: buoyant, temperature ramp negro -> vermelho -> laranja.
// @returns {THREE.ShaderMaterial}
export function buildSmokeMaterial() {
  const uniforms = {
    uTime: { value: 0 }, uKick: { value: 0 },
    uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uSize: { value: 3.0 },
    uBase: { value: new THREE.Color("#ff6a1a") },
  };
  const vert = /* glsl */ `
    precision highp float;
    attribute float aSeed;
    uniform float uTime;
    uniform float uSize;
    varying float vSeed;
    varying float vTemp;
    void main() {
      vSeed = aSeed;
      float t = uTime * (0.5 + 0.35 * aSeed);
      vec3 pos = position;
      // buoyant rise, wrap around the fissure column
      pos.y = fract(pos.y + t * 0.05);
      // narrow column: x/z spread around the chimney axis
      pos.x = fract(pos.x + sin(t * 0.9 + aSeed * 6.28) * 0.08 + 0.5) * 0.5 - 0.25;
      pos.z = fract(pos.z + cos(t * 0.7 + aSeed * 5.0) * 0.08 + 0.5) * 0.5 - 0.25;
      vTemp = 1.0 - pos.y; // hot near the fissure, cool as it rises
      vec4 mv = modelViewMatrix * vec4(vec3(pos.x * 14.0, pos.y * 30.0, pos.z * 14.0), 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = min(uSize * (1.5 + 3.0 * vTemp) * (18.0 / max(1.0, -mv.z * 0.8)), 16.0);
    }
  `;
  const frag = /* glsl */ `
    precision highp float;
    uniform vec3 uBase;
    uniform vec3 uBands;
    uniform float uKick;
    varying float vSeed;
    varying float vTemp;
    void main() {
      vec2 p = gl_PointCoord - 0.5;
      float d = length(p) * 2.0;
      float core = smoothstep(1.0, 0.0, d);
      vec3 hot = uBase;
      vec3 mid = vec3(1.0, 0.25, 0.12);
      vec3 cold = vec3(0.05, 0.03, 0.04);
      vec3 col = mix(cold, mid, smoothstep(0.0, 0.55, vTemp));
      col = mix(col, hot, smoothstep(0.55, 1.0, vTemp));
      float alpha = core * (0.05 + 0.15 * vTemp) * (0.8 + 0.2 * sin(vSeed * 40.0 + uBands.y));
      gl_FragColor = vec4(col * (0.6 + 0.9 * uBands.y + 0.6 * uKick), alpha);
    }
  `;
  return new THREE.ShaderMaterial({
    uniforms, vertexShader: vert, fragmentShader: frag,
    transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

// Snow target positions for the "ABYSS" text convergence.
// Samples text on a canvas; pure canvas usage gated by availability.
// @param {number} count
// @returns {Float32Array|null}
export function buildSnowTargets(count, rng) {
  try {
    const w = 512, h = 160;
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.clearRect(0, 0, w, h);
    ctx.font = "bold 130px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    ctx.fillText("ABYSS", w / 2, h / 2);
    const img = ctx.getImageData(0, 0, w, h).data;
    const xs = []; const ys = [];
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        if (img[(y * w + x) * 4 + 3] > 128) { xs.push((x / w - 0.5) * 28); ys.push((y / h - 0.5) * 9); }
      }
    }
    if (xs.length === 0) return null;
    const targets = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const j = Math.floor(rng() * xs.length);
      targets[i * 2] = xs[j];
      targets[i * 2 + 1] = ys[j];
    }
    return targets;
  } catch {
    return null;
  }
}
