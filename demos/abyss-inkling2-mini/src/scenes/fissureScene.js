// Fissure scene (act 4): raymarched chimney SDF + volumetric plume + smoke.
// The chimney is a full-view billboard plane with a 48-step raymarch
// (absorption-emission, blue-noise jitter).
import * as THREE from "three";
import { makeWaterColumn, makeGroundPlane } from "./sceneUtils.js";
import { buildParticlesGeometry, buildSmokeMaterial, buildSnowTargets } from "../gfx/particles.js";
import { PALETTE, COUNTS } from "../config.js";
import { CHUNK_HASH, CHUNK_NOISE, CHUNK_FBM, CHUNK_SDF } from "../gfx/chunks.js";

const CHIMNEY_X = 0;
const CHIMNEY_Z = -20;

const QUAD_VERT = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const QUAD_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uCam; uniform float uTime; uniform float uKick; uniform vec3 uBands;
  uniform float uAbsorb;
  varying vec3 vWorld;
  ${CHUNK_HASH}
  ${CHUNK_NOISE}
  ${CHUNK_FBM}
  ${CHUNK_SDF}
  float chimneySDF(vec3 p) {
    vec3 op = p - vec3(${CHIMNEY_X}, 0.0, ${CHIMNEY_Z});
    float tube = sdCylinder(op, vec2(1.7 + 0.5 * sin(op.y * 0.24) + 0.7 * fbm3(vec3(op.x * 0.2, op.y * 0.14, op.y * 0.09), 3), 9.0));
    float dist = tube;
    dist += (fbm3(op * 0.55 + vec3(0.0, uTime * 0.04, 0.0), 3) - 0.5) * 0.55;
    return dist;
  }
  vec3 colorAt(vec3 p, float hitDist) {
    vec3 op = p - vec3(${CHIMNEY_X}, 0.0, ${CHIMNEY_Z});
    float rock = 0.4 + 0.5 * fbm3(p * 0.32, 3);
    vec3 deepRed = vec3(0.22, 0.03, 0.08);
    vec3 rockCol = mix(deepRed, vec3(0.16, 0.15, 0.16), 0.35 + rock * 0.55);
    vec3 orange = vec3(1.0, 0.42, 0.09);
    float core = 1.0 - smoothstep(0.0, 1.6, hitDist);
    vec3 col = rockCol + orange * core * (0.6 + 0.9 * uKick);
    col *= 0.45 + 0.55 * smoothstep(-10.0, 18.0, op.y);
    col += vec3(1.0, 0.5, 0.18) * smoothstep(10.0, 24.0, op.y) * 0.10;
    return col;
  }
  void main() {
    vec3 rayOrigin = uCam;
    vec3 rayDir = normalize(vWorld - rayOrigin);
    float jitter = (hash2(gl_FragCoord.xy + floor(uTime * 24.0) * 17.0) - 0.5) * 0.6;
    float d = 0.5;
    vec3 color = vec3(0.01, 0.03, 0.06);
    bool hit = false;
    float dist = 1e9;
    for (int i = 0; i < 48; i++) {
      vec3 p = rayOrigin + rayDir * d;
      dist = chimneySDF(p);
      float step2 = max(0.05, dist);
      d += step2 * 0.9 + jitter * 0.05;
      if (dist < 0.05) { hit = true; break; }
      if (d > 140.0) break;
    }
    if (hit) {
      vec3 p = rayOrigin + rayDir * d;
      color = colorAt(p, dist);
      color *= 0.35 + 0.65 * exp(-d * 0.012);
    } else {
      vec3 op = rayOrigin + rayDir * 20.0 - vec3(${CHIMNEY_X}, 0.0, ${CHIMNEY_Z});
      float nearPlume = exp(-length(op.xz) * 0.09) * 0.3;
      color = vec3(0.02, 0.07, 0.11) + vec3(0.9, 0.42, 0.14) * nearPlume * 0.10;
    }
    float grain = hash1(floor(gl_FragCoord.x * 2.4) + floor(uTime * 33.0)) - 0.5;
    color += grain * 0.04;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export function createFissureScene() {
  const scene = new THREE.Scene();
  let ctxRef = null;
  const state = { bg: null, skylight: null, smoke: null, snow: null, quad: null, targets: null };

  async function init(ctx) {
    ctxRef = ctx;
    const bg = makeWaterColumn({ surface: "#2c5a70", abyss: PALETTE.abyss, abyssMid: PALETTE.abyssMid, caustics: 0 });
    scene.add(bg);
    ctx.resources.add(bg.geometry, "fissure bg geometry");
    ctx.resources.add(bg.material, "fissure bg material");
    state.bg = bg;

    // basalt column-floor around the chimney
    if (ctx.textures?.basalt) {
      const ground = makeGroundPlane(ctx.textures.basalt, { radius: 95, segments: 72, repeat: 14, displacement: 1.4, seed: 5, ripple: false, caustics: 0 });
      ground.position.y = -3;
      scene.add(ground);
      ctx.resources.add(ground.geometry, "fissure ground geometry");
      ctx.resources.add(ground.material, "fissure ground material");
      state.ground = ground;
    }

    // raymarch billboard plane (vertical, static)
    const quadMat = new THREE.ShaderMaterial({
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uTime: { value: 0 }, uKick: { value: 0 },
        uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uAbsorb: { value: 1.0 },
      },
      vertexShader: QUAD_VERT, fragmentShader: QUAD_FRAG,
      depthWrite: true, side: THREE.DoubleSide,
    });
    ctx.resources.add(quadMat, "fissure quad material");
    const quadGeo = new THREE.PlaneGeometry(90, 56);
    ctx.resources.add(quadGeo, "fissure quad geometry");
    const quad = new THREE.Mesh(quadGeo, quadMat);
    quad.position.set(CHIMNEY_X, 12, CHIMNEY_Z);
    quad.renderOrder = 8;
    quad.frustumCulled = false;
    if (globalThis.__HIDE_QUAD__ !== true) scene.add(quad);
    state.quad = quad;

    // smoke: 500k particles (or reduced by the budget logic)
    const smokeCount = COUNTS.smokeParticles;
    const smokeGeo = buildParticlesGeometry(smokeCount, ctx.rng);
    const smokeMat = buildSmokeMaterial();
    ctx.resources.add(smokeGeo, "fissure smoke geometry");
    ctx.resources.add(smokeMat, "fissure smoke material");
    const smoke = new THREE.Points(smokeGeo, smokeMat);
    if (globalThis.__HIDE_SMOKE__ !== true) scene.add(smoke);
    smoke.position.set(CHIMNEY_X, 4, CHIMNEY_Z + 2);
    smoke.frustumCulled = false;
    smoke.renderOrder = 2;
    scene.add(smoke);
    state.smoke = smoke;

    // marine snow converging to "ABYSS" near the end (bar >= 65)
    const snowCount = Math.min(COUNTS.snowParticles, 150000);
    const snowGeo = buildParticlesGeometry(snowCount, ctx.rng);
    // per-particle convergence target (0..1 normalized text coords)
    const canvasTargets = buildSnowTargets(snowCount, ctx.rng);
    const targetPos = new Float32Array(snowCount * 2);
    if (canvasTargets) {
      const n = canvasTargets.length / 2;
      for (let i = 0; i < snowCount; i++) {
        const j = Math.floor(ctx.rng() * n) * 2;
        targetPos[i * 2] = canvasTargets[j] / 30.0 + 0.5;      // x -> 0..1
        targetPos[i * 2 + 1] = canvasTargets[j + 1] / 9.0 + 0.5; // y -> 0..1
      }
    }
    snowGeo.setAttribute("aTarget", new THREE.BufferAttribute(targetPos, 2));
    const snowMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uKick: { value: 0 },
        uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uSize: { value: 3.4 }, uConverge: { value: 0 },
        uSurface: { value: new THREE.Color(PALETTE.surfaceLight) },
      },
      vertexShader: /* glsl */ `
        precision highp float;
        attribute float aSeed;
        attribute vec2 aTarget;
        uniform float uTime; uniform float uSize; uniform float uConverge;
        varying float vShow;
        void main() {
          float t = uTime * (0.35 + 0.35 * aSeed);
          vec3 pos = position * 46.0 - vec3(23.0, 0.0, 23.0);
          pos.y = fract(pos.y - t * 0.05) * 46.0 - 40.0;
          pos.x += sin(t * 0.8 + aSeed * 6.28) * 0.9;
          pos.z += cos(t * 0.7 + aSeed * 5.0) * 0.9;
          if (uConverge > 0.001) {
            vec3 goal = vec3((aTarget.x - 0.5) * 30.0, aTarget.y * 9.0 - 4.0, -14.0);
            pos = mix(pos, goal, uConverge);
          }
          vShow = 1.0;
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(uSize * (1.0 + 2.0 * sin(t * 2.0 + aSeed * 12.0)) * (26.0 / max(1.0, -mv.z * 0.9)), 10.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uBands; uniform vec3 uSurface;
        varying float vShow;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float d = length(p) * 2.0;
          float core = smoothstep(1.0, 0.0, d);
          vec3 col = uSurface * (0.65 + 0.5 * uBands.y);
          gl_FragColor = vec4(col, core * (0.7 + 0.3 * uBands.x));
        }
      `,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    ctx.resources.add(snowGeo, "fissure snow geometry");
    ctx.resources.add(snowMat, "fissure snow material");
    const snow = new THREE.Points(snowGeo, snowMat);
    snow.frustumCulled = false;
    snow.renderOrder = 3;
    if (globalThis.__HIDE_SNOW__ !== true) scene.add(snow);
    state.snow = snow;
    return state;
  }

  function update(frame) {
    const t = frame.time;
    state.bg.material.uniforms.uTime.value = t;
    state.bg.material.uniforms.uKick.value = frame.features.kick;
    state.bg.material.uniforms.uDepth.value = frame.cameraDepth;
    state.bg.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    if (state.ground) {
      state.ground.material.uniforms.uTime.value = t;
      state.ground.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    }

    const quad = state.quad;
    if (quad && ctxRef) {
      const cam = ctxRef.camera;
      quad.material.uniforms.uCam.value.copy(cam.position);
      quad.material.uniforms.uTime.value = t;
      quad.material.uniforms.uKick.value = frame.features.kick;
      quad.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    }
    if (state.smoke) {
      state.smoke.material.uniforms.uTime.value = t;
      state.smoke.material.uniforms.uKick.value = frame.features.kick;
      state.smoke.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    }
    if (state.snow) {
      state.snow.material.uniforms.uTime.value = t;
      state.snow.material.uniforms.uKick.value = frame.features.kick;
      state.snow.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
      // convergence: ramps 0 -> 1 between bars 65 and 70
      const startBar = COUNTS.textConvergenceStartBar; // 65
      const endBar = 70;
      const p = THREE.MathUtils.clamp((frame.bar - startBar) / (endBar - startBar), 0, 1);
      state.snow.material.uniforms.uConverge.value = p * p;
    }
  }

  function render(renderer, target) {
    renderer.setRenderTarget(target ?? null);
    renderer.render(scene, ctxRef.camera);
  }

  function resize(w, h) {}

  function dispose() {
    scene.remove(state.bg);
    scene.remove(state.quad);
    if (state.smoke) scene.remove(state.smoke);
    if (state.snow) scene.remove(state.snow);
  }

  return { id: "fissure", scene, async init(ctx) { ctxRef = ctx; return init(ctx); }, update, render, resize, dispose };
}
