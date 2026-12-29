// Medusa scene (act 3): 12 medusa with tentacles.
// Dome: lathe geometry, fresnel + emissive pulse.
// Tentacles: per-medusa instanced ribbon (12 segments) with an analytic-lag
// shader (each segment follows the previous with damped lag).
import * as THREE from "three";
import { makeWaterColumn } from "./sceneUtils.js";
import { buildMedusaGeometry, buildTentacleGeometry } from "../gfx/geometry.js";
import { PALETTE, COUNTS } from "../config.js";

// 12 medusas at deterministic positions in the scene.
const POSITIONS = [
  [0, 6, -12], [10, 8, -18], [-12, 5, -16], [4, 9, -22], [-6, 7, -8],
  [16, 6, -14], [-14, 9, -24], [8, 5, -30], [-2, 10, -26], [14, 9, -20],
  [-10, 6, -30], [2, 8, -36],
];

const DOM_VERT = /* glsl */ `
  uniform float uTime; uniform float uPulse; uniform float uStretch;
  varying vec3 vNormal; varying vec3 vWorld;
  void main() {
    vec3 pos = position;
    // pulsating dome: squeeze vertically + expand radially
    float c = 1.0 + 0.22 * uPulse;
    pos.x *= c; pos.z *= c;
    pos.y *= (1.0 - 0.3 * uPulse);
    pos.y += uStretch;
    vNormal = normalize(normalMatrix * normal);
    vec4 wp = modelMatrix * vec4(pos, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const DOM_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uBands; uniform vec3 uBiolume; uniform float uPulse;
  varying vec3 vNormal; varying vec3 vWorld;
  void main() {
    vec3 V = normalize(cameraPosition - vWorld);
    float facing = max(dot(normalize(vNormal), V), 0.0);
    float fres = pow(1.0 - facing, 2.5);
    // Bell shape: rim glows, center is dimmer translucent core.
    float rim = smoothstep(0.15, 0.95, facing);
    vec3 col = uBiolume * (fres * 1.05 + 0.18 + 0.12 * uPulse);
    col += vec3(0.10, 0.03, 0.18) * (1.0 - fres) * 0.6;
    // soft cyan rim highlight on the underside edge
    float under = smoothstep(0.4, 0.9, -vNormal.y);
    col += vec3(0.55, 0.9, 0.9) * under * 0.35;
    float alpha = clamp(fres * 0.75 + 0.34 + uPulse * 0.18, 0.0, 0.92);
    gl_FragColor = vec4(col * (0.75 + 0.45 * uBands.x), alpha);
  }
`;
const TENT_VERT = /* glsl */ `
  attribute float aSeed;
  uniform float uTime; uniform float uPhase; uniform float uPulse;
  varying float vTip; varying float vWave;
  void main() {
    float tip = uv.y;
    vTip = tip;
    float sway = sin(uTime * 1.6 + aSeed * 6.28 + tip * 4.5 + uPhase) * 0.55 * tip;
    float sway2 = cos(uTime * 1.2 + aSeed * 3.9 + tip * 3.2 + uPhase * 0.7) * 0.42 * tip;
    vec3 pos = position;
    pos.x += sway;
    pos.z += sway2;
    // pulse contraction: tentacles stream tighter during contraction
    float c = 1.0 - 0.45 * uPulse * (1.0 - tip);
    pos.x *= c; pos.z *= c;
    vWave = uPulse;
    vec4 wp = modelMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const TENT_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uBiolume; uniform vec3 uBands; uniform float uPulse;
  varying float vTip; varying float vWave;
  void main() {
    vec3 col = mix(vec3(0.06, 0.16, 0.20), uBiolume, 1.0 - vTip);
    col *= 0.75 + 0.55 * uBands.y + 0.45 * uPulse;
    float alpha = 0.62 + 0.34 * (1.0 - vTip);
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createMedusaScene() {
  const scene = new THREE.Scene();
  let ctxRef = null;
  const state = { bg: null, medusas: [], tentacles: [], domes: [], tentacleMats: [], sortOrder: [] };

  async function init(ctx) {
    ctxRef = ctx;
    const bg = makeWaterColumn({ surface: PALETTE.surfaceLight, abyss: PALETTE.abyss, abyssMid: PALETTE.abyssMid, caustics: 0.25 });
    scene.add(bg);
    ctx.resources.add(bg.geometry, "medusa bg geometry");
    ctx.resources.add(bg.material, "medusa bg material");
    state.bg = bg;

    // shared dome/tentacle geometry (tentacles fan in one mesh per medusa)
    const domeGeo = buildMedusaGeometry(96, 36, 0, ctx.rng);
    const tentacleGeo = buildTentacleGeometry(11, COUNTS.tentaclesPerMedusa);
    ctx.resources.add(domeGeo, "medusa dome geometry");
    ctx.resources.add(tentacleGeo, "medusa tentacle geometry");

    const n = Math.min(COUNTS.medusae, POSITIONS.length);
    for (let m = 0; m < n; m++) {
      const [x, y, z] = POSITIONS[m];
      // dome
      const domeMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 }, uPulse: { value: 0 }, uStretch: { value: 0 },
          uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
          uBiolume: { value: new THREE.Color(PALETTE.biolume) },
        },
        vertexShader: DOM_VERT, fragmentShader: DOM_FRAG,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      ctx.resources.add(domeMat, `medusa ${m} dome material`);
      const dome = new THREE.Mesh(domeGeo, domeMat);
      dome.position.set(x, y, z);
      dome.scale.setScalar(3.4);
      dome.renderOrder = 30;
      scene.add(dome);
      state.domes.push(dome);
      state.tentacleMats.push(null);

      // tentacles: one fanned mesh per medusa (aSeed attribute is baked in)
      const tGeo = tentacleGeo;
      const tentMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 }, uPhase: { value: m * 0.8 }, uPulse: { value: 0 },
          uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
          uBiolume: { value: new THREE.Color(PALETTE.biolume) },
        },
        vertexShader: TENT_VERT, fragmentShader: TENT_FRAG,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      ctx.resources.add(tGeo, `medusa ${m} tentacle geometry`);
      ctx.resources.add(tentMat, `medusa ${m} tentacle material`);
      const tentacles = new THREE.Mesh(tGeo, tentMat);
      tentacles.position.set(x, y - 1.0, z);
      tentacles.scale.set(2.2, 2.1, 2.2);
      tentacles.renderOrder = 29;
      scene.add(tentacles);
      state.tentacles.push(tentacles);
      state.tentacleMats[m] = tentMat;

      state.medusas.push({ dome, tentacles, phase: m * 1.3, pulse: 0 });
    }
    return state;
  }

  function update(frame) {
    const t = frame.time;
    const cp = frame.cameraDepth ?? 0;
    state.bg.material.uniforms.uTime.value = t;
    state.bg.material.uniforms.uKick.value = frame.features.kick;
    state.bg.material.uniforms.uDepth.value = cp;
    state.bg.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);

    // pulse wave: bioluminescence propagates from the camera outward (1 u/s)
    state.medusas.forEach((med, m) => {
      med.pulse = Math.max(0, Math.sin(t * 2.2 - m * 0.35)) * (0.5 + 0.5 * frame.features.kick);
      const y = med.dome.position.y + 0; // keep bob small
      const bob = Math.sin(t * 0.9 + med.phase) * 0.9;
      med.dome.position.y = POSITIONS[m][1] + bob;
      med.tentacles.position.y = med.dome.position.y - 0.4;
      const domeMat = med.dome.material;
      domeMat.uniforms.uTime.value = t;
      domeMat.uniforms.uPulse.value = med.pulse;
      domeMat.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
      med.tentacles.material.uniforms.uTime.value = t;
      med.tentacles.material.uniforms.uPulse.value = med.pulse;
      med.tentacles.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    });

    // renderOrder by distance: sort 12 medusas (1x/frame), no allocations
    const cam = ctxRef?.camera;
    if (cam) {
      // reuse persistent array
      const arr = state.sortOrder;
      if (arr.length === 0) {
        state.medusas.forEach((med, i) => arr.push({ med, depth: 0, index: i }));
      }
      for (let i = 0; i < arr.length; i++) {
        const med = arr[i].med;
        arr[i].depth = cam.position.distanceTo(med.dome.position);
      }
      arr.sort((a, b) => b.depth - a.depth);
      for (let i = 0; i < arr.length; i++) {
        arr[i].med.dome.renderOrder = 30 + i;
        arr[i].med.tentacles.renderOrder = 29 + i;
      }
    }
  }

  function render(renderer, target) {
    renderer.setRenderTarget(target ?? null);
    renderer.render(scene, ctxRef.camera);
  }

  function resize(w, h) {}

  function dispose() {
    scene.remove(state.bg);
    for (const med of state.medusas) { scene.remove(med.dome); scene.remove(med.tentacles); }
  }

  return { id: "medusa", scene, async init(ctx) { ctxRef = ctx; return init(ctx); }, update, render, resize, dispose };
}
