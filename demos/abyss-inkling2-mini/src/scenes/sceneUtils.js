// Shared scene helpers: water column background shader, gradient sky, and the
// shared particles/geometry references. Scene classes compose these.
import * as THREE from "three";
import { CHUNK_HASH, CHUNK_NOISE, CHUNK_FBM, CHUNK_CAUSTICS, CHUNK_PALETTE } from "../gfx/chunks.js";

// Water column background: Beer-Lambert per-channel absorption, god rays,
// caustics near the bottom. Big inverted sphere; depthWrite off.
// @returns {THREE.Mesh}
export function makeWaterColumn(palette = {}) {
  const uniforms = {
    uTime: { value: 0 },
    uKick: { value: 0 },
    uDepth: { value: 0 },       // camera depth (units, negative downward)
    uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
    uSurfaceColor: { value: new THREE.Color(palette.surface ?? "#9fe8ff") },
    uAbyss: { value: new THREE.Color(palette.abyss ?? "#020b14") },
    uMid: { value: new THREE.Color(palette.abyssMid ?? "#06304a") },
    uCaustics: { value: 1 },
  };
  const frag = /* glsl */ `
    precision highp float;
    varying vec3 vWorldPos;
    uniform float uTime;
    uniform float uKick;
    uniform float uDepth;
    uniform vec3 uBands;
    uniform vec3 uSurfaceColor;
    uniform vec3 uAbyss;
    uniform vec3 uMid;
    uniform float uCaustics;
    ${CHUNK_HASH}
    ${CHUNK_NOISE}
    ${CHUNK_FBM}
    ${CHUNK_CAUSTICS}
    void main() {
      vec3 dir = normalize(vWorldPos - cameraPosition);
      float depth = clamp(uDepth, 0.0, 60.0);
      float top = clamp(dir.y, 0.0, 1.0);
      // base gradient: bright surface, dark abyss
      vec3 base = uMid * (0.45 + 0.55 * top) * exp(-0.025 * depth * vec3(1.5, 1.0, 0.9));
      vec3 col = mix(base, uSurfaceColor * 0.5, top * top * 0.95);
      // god rays: noisy vertical stripes, stronger looking up
      // god rays: noisy vertical stripes, stronger looking up
      float ray = fbm3(vec3(dir.x * 18.0, dir.y * 2.0, uTime * 0.10), 2);
      float rays = smoothstep(0.5, 0.85, ray) * top * top;
      col += uSurfaceColor * rays * 0.55;
      // caustics on the lower half of the column
      if (uCaustics > 0.5 && dir.y < -0.15) {
        float c = caustic(dir.xz * 5.0 + vec2(uTime * 0.28, uTime * 0.22), uTime);
        col += vec3(0.35, 0.62, 0.72) * c * smoothstep(-0.15, -0.7, dir.y) * 0.32;
      }
      // abyss gradient
      col = mix(col, uAbyss, smoothstep(0.7, 1.6, depth / 60.0));
      col += vec3(0.06, 0.10, 0.12) * uKick;
      gl_FragColor = vec4(col, 1.0);
    }
  `;
  const vert = /* glsl */ `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vec4 mv = viewMatrix * wp;
      gl_Position = projectionMatrix * mv;
    }
  `;
  const geo = new THREE.SphereGeometry(160, 32, 24);
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: vert, fragmentShader: frag,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

// Small gradient sphere used as a subtle abyss marker.
export function makeMarker(color = "#1de9b6", radius = 0.9) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5 });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 10), mat);
  mesh.renderOrder = -9;
  return mesh;
}

// Ground plane (displaced by shader noise): the seabed. Samples PBR-ish maps
// (albedo/normal/roughness) and adds caustics from the bands.
// @param {{ albedo: THREE.Texture, normal: THREE.Texture, roughness: THREE.Texture }} tex
// @param {object} opts { radius, segments, repeat, displacement, seed, ripple, caustics }
// @returns {THREE.Mesh}
export function makeGroundPlane(tex, opts = {}) {
  const { radius = 90, segments = 72, repeat = 8, displacement = 0.9, seed = 1, ripple = false, caustics = 1 } = opts;
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 2, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const uniforms = {
    uTime: { value: 0 },
    uRepeat: { value: repeat },
    uMap: { value: tex?.albedo ?? null },
    uNormalMap: { value: tex?.normal ?? null },
    uRoughnessMap: { value: tex?.roughness ?? null },
    uRepeat: { value: repeat },
    uDisplacement: { value: displacement },
    uSeed: { value: seed },
    uRipple: { value: ripple ? 1.0 : 0.0 },
    uCaustics: { value: caustics },
    uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
    uAbyss: { value: new THREE.Color("#020b14") },
    uSurface: { value: new THREE.Color("#9fe8ff") },
  };
  if (tex?.albedo) tex.albedo.repeat.set(repeat, repeat);
  if (tex?.normal) tex.normal.repeat.set(repeat, repeat);
  if (tex?.roughness) tex.roughness.repeat.set(repeat, repeat);
  const vert = /* glsl */ `
    uniform float uTime; uniform float uDisplacement; uniform float uSeed; uniform float uRipple;
    varying vec3 vWorld; varying vec2 vUv2; varying float vDisp;
    ${CHUNK_HASH}
    ${CHUNK_NOISE}
    ${CHUNK_FBM}
    void main() {
      vec3 pos = position;
      // anisotropic ripple along x (sand) or plain fBM (basalt)
      float disp = fbm3(vec3(pos.x * 0.08, pos.z * 0.08, uSeed), 3);
      if (uRipple > 0.5) {
        disp *= 1.0 + 0.9 * sin(pos.x * 2.4 + pos.z * 0.5 + uTime * 0.4) * 0.5;
      }
      pos.y += (disp - 0.5) * 2.0 * uDisplacement;
      vDisp = disp;
      vec4 wp = modelMatrix * vec4(pos, 1.0);
      vWorld = wp.xyz; vUv2 = uv;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
  const frag = /* glsl */ `
    precision highp float;
    uniform sampler2D uMap; uniform sampler2D uNormalMap; uniform sampler2D uRoughnessMap;
    uniform float uTime; uniform float uCaustics; uniform float uSeed; uniform float uRipple; uniform float uRepeat;
    uniform vec3 uBands; uniform vec3 uAbyss; uniform vec3 uSurface;
    varying vec3 vWorld; varying vec2 vUv2; varying float vDisp;
    ${CHUNK_CAUSTICS}
    void main() {
      vec2 uv = vUv2 * uRepeat;
      vec3 albedo = texture2D(uMap, uv).rgb;
      vec3 nrm = texture2D(uNormalMap, uv).rgb;
      vec3 n = normalize(vec3(nrm.r * 2.0 - 1.0, 0.5 + 0.5 * vDisp, nrm.b * 2.0 - 1.0));
      float rough = texture2D(uRoughnessMap, uv).r;
      vec3 lightDir = normalize(vec3(0.4, 0.9, 0.4));
      float dif = max(dot(n, lightDir), 0.0) * 0.55 + 0.25;
      float caustic = uCaustics * caustic(vec2(vWorld.x * 0.06, vWorld.z * 0.06) + vec2(uTime * 0.22, uTime * 0.16), uTime * 1.1);
      vec3 col = albedo * dif * (0.55 + 0.65 * uBands.y);
      col += uSurface * caustic * 0.22;
      // depth fog to abyss
      float dist = length(vWorld.xz);
      col = mix(col, uAbyss, smoothstep(28.0, 85.0, dist));
      // faint specular on ripples
      float spec = pow(max(dot(reflect(-lightDir, n), vec3(0.0, 0.7, 0.7)), 0.0), 24.0 * (1.0 - rough)) * (1.0 - rough);
      col += uSurface * spec * 0.35;
      gl_FragColor = vec4(col, 1.0);
    }
  `;
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: vert, fragmentShader: frag,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  return mesh;
}
