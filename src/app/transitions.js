// Hero transitions between acts (contract: at least two techniques, never a
// cut, never a fade to black). Both mix two HDR scene targets in a shader:
//   ink-spread: the real Gray-Scott reaction-diffusion field (CPU step,
//     core/fields.js) reveals the incoming act like ink soaking into paper;
//   glyph-wipe: an SDF glyph-grid atlas (core/glyphs.js) expanding from the
//     centre, the wipe front shaped by the glyph edges.
import * as THREE from "three";
import { hashChunk } from "../gfx/glsl-chunks.js";
import { grayScottStep } from "../core/fields.js";

const INK_SIZE = 128; // reaction-diffusion field resolution
const INK_SEED_COUNT = 7; // seeded spots per window
const INK_SEED_RADIUS = 6; // cells
const INK_SEED_VALUE = 0.6; // initial v inside a spot
const INK_STEPS_PER_FRAME = 2; // CPU steps per mixed frame
const INK_FRONT_MAX = 1.2; // v stays below this: the front starts above the field
const INK_EDGE = 0.12; // reveal band width in field units
const INK_GLOW = 0.35; // signal glow on the front
const INK_FADE_IN = 0.15; // front glow fades in over this progress
const INK_FADE_OUT = 0.85; // front glow fades out from this progress
const INK_FULL_REVEAL = 0.8; // past this progress the reveal completes everywhere
const WIPE_GRID_X = 16; // glyph-grid cells across (16:9 keeps cells square)
const WIPE_GRID_Y = 9;
const WIPE_WAVE_OVERSHOOT = 1.6; // the wave must pass the corners (distance 1.414)
const WIPE_SHAPING = 3.0; // how hard the glyph SDF shapes the wave
const WIPE_EDGE = 0.1; // reveal band width in inkiness units
const WIPE_GLOW = 0.4;
const WIPE_FULL_REVEAL = 0.8; // empty glyph cells complete the reveal past this

// Signal red #ff3b1f in linear light, for the transition front glow.
const GLOW_COLOR = "vec3(1.0, 0.0437, 0.0137)";

const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const INK_FRAGMENT = /* glsl */ `
#define INK_FRONT_MAX ${INK_FRONT_MAX}
#define INK_EDGE ${INK_EDGE}
#define INK_GLOW ${INK_GLOW}
#define INK_FADE_IN ${INK_FADE_IN}
#define INK_FADE_OUT ${INK_FADE_OUT}
#define INK_FULL_REVEAL ${INK_FULL_REVEAL}
#define GLOW_COLOR ${GLOW_COLOR}
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform sampler2D uInk;
uniform float uProgress;
varying vec2 vUv;
void main() {
  float ink = texture2D(uInk, vUv).r;
  float threshold = (1.0 - uProgress) * INK_FRONT_MAX;
  float reveal = smoothstep(threshold, threshold + INK_EDGE, ink);
  // Empty field never reveals on its own; complete the reveal near the end.
  reveal = max(reveal, smoothstep(INK_FULL_REVEAL, 1.0, uProgress));
  // The glowing front band, fading at both ends of the transition.
  float front = smoothstep(threshold - INK_EDGE, threshold, ink)
              * (1.0 - smoothstep(threshold + INK_EDGE, threshold + 2.0 * INK_EDGE, ink));
  front *= smoothstep(0.0, INK_FADE_IN, uProgress) * (1.0 - smoothstep(INK_FADE_OUT, 1.0, uProgress));
  vec3 color = mix(texture2D(uFrom, vUv).rgb, texture2D(uTo, vUv).rgb, reveal);
  color += GLOW_COLOR * front * INK_GLOW;
  gl_FragColor = vec4(color, 1.0);
}
`;

const WIPE_FRAGMENT =
  hashChunk +
  /* glsl */ `
#define WIPE_WAVE_OVERSHOOT ${WIPE_WAVE_OVERSHOOT}
#define WIPE_SHAPING ${WIPE_SHAPING}
#define WIPE_EDGE ${WIPE_EDGE}
#define WIPE_GLOW ${WIPE_GLOW}
#define WIPE_FULL_REVEAL ${WIPE_FULL_REVEAL}
#define GLOW_COLOR ${GLOW_COLOR}
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform sampler2D uAtlas;
uniform float uProgress;
uniform vec2 uGrid;
uniform vec2 uAtlasSize;
uniform float uGlyphCount;
varying vec2 vUv;
void main() {
  vec2 cell = floor(vUv * uGrid);
  vec2 cellUv = fract(vUv * uGrid);
  float glyph = floor(hash12(cell + 0.5) * uGlyphCount);
  vec2 atlasUv = vec2((mod(glyph, uAtlasSize.x) + cellUv.x) / uAtlasSize.x,
                      (floor(glyph / uAtlasSize.x) + cellUv.y) / uAtlasSize.y);
  float sdf = texture2D(uAtlas, atlasUv).r; // 0.5 marks the glyph edge
  float dist = length(vUv - 0.5) * 2.0;
  float wave = uProgress * WIPE_WAVE_OVERSHOOT;
  float inkiness = (sdf - 0.5) + (wave - dist) * WIPE_SHAPING;
  float reveal = smoothstep(-WIPE_EDGE, WIPE_EDGE, inkiness);
  // Empty glyph cells never reveal on their own; complete it near the end.
  reveal = max(reveal, smoothstep(WIPE_FULL_REVEAL, 1.0, uProgress));
  float front = clamp(1.0 - abs(inkiness) / WIPE_EDGE, 0.0, 1.0)
              * smoothstep(0.0, 0.1, uProgress) * (1.0 - smoothstep(0.9, 1.0, uProgress));
  vec3 color = mix(texture2D(uFrom, vUv).rgb, texture2D(uTo, vUv).rgb, reveal);
  color += GLOW_COLOR * front * WIPE_GLOW;
  gl_FragColor = vec4(color, 1.0);
}
`;

function createQuadRig() {
  const quadScene = new THREE.Scene();
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeometry = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeometry, null); // material set per mix
  quadMesh.frustumCulled = false;
  quadScene.add(quadMesh);
  return { quadScene, quadCamera, quadGeometry, quadMesh };
}

function createInkState() {
  const cells = INK_SIZE * INK_SIZE;
  const inkA = { u: new Float32Array(cells), v: new Float32Array(cells), width: INK_SIZE, height: INK_SIZE };
  const inkB = { u: new Float32Array(cells), v: new Float32Array(cells) };
  const inkBytes = new Uint8Array(cells * 4);
  const inkTexture = new THREE.DataTexture(inkBytes, INK_SIZE, INK_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  inkTexture.magFilter = THREE.LinearFilter;
  inkTexture.minFilter = THREE.LinearFilter;
  return { cells, inkA, inkB, inkCurrent: inkA, inkOther: inkB, inkBytes, inkTexture };
}

function createAtlasTexture(atlas) {
  const atlasTexture = new THREE.DataTexture(atlas.data, atlas.width, atlas.height, THREE.RedFormat, THREE.FloatType);
  atlasTexture.magFilter = THREE.NearestFilter; // R32F is not filterable
  atlasTexture.minFilter = THREE.NearestFilter;
  atlasTexture.needsUpdate = true;
  return atlasTexture;
}

function createInkMaterial(inkTexture) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uFrom: { value: null },
      uTo: { value: null },
      uInk: { value: inkTexture },
      uProgress: { value: 0 },
    },
    vertexShader: QUAD_VERTEX,
    fragmentShader: INK_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  });
}

function createWipeMaterial(atlasTexture, atlas) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uFrom: { value: null },
      uTo: { value: null },
      uAtlas: { value: atlasTexture },
      uProgress: { value: 0 },
      uGrid: { value: new THREE.Vector2(WIPE_GRID_X, WIPE_GRID_Y) },
      uAtlasSize: { value: new THREE.Vector2(atlas.columns, atlas.rows) },
      uGlyphCount: { value: atlas.glyphOrder.length },
    },
    vertexShader: QUAD_VERTEX,
    fragmentShader: WIPE_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  });
}

// Builds every GPU resource the rig owns and tracks it in the registry.
function createRigState({ width, height, atlas, rng, registry }) {
  const quad = createQuadRig();
  const ink = createInkState();
  const atlasTexture = createAtlasTexture(atlas);
  const inkMaterial = createInkMaterial(ink.inkTexture);
  const wipeMaterial = createWipeMaterial(atlasTexture, atlas);
  // Depth buffer on: act 1 and act 4 render 3D scenes into these targets.
  const targetOptions = {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    stencilBuffer: false,
  };
  const targetA = new THREE.WebGLRenderTarget(width, height, targetOptions);
  const targetB = new THREE.WebGLRenderTarget(width, height, targetOptions);
  for (const resource of [targetA, targetB, quad.quadGeometry, ink.inkTexture, atlasTexture, inkMaterial, wipeMaterial]) {
    registry.track(resource);
  }
  return { quad, ink, atlasTexture, inkMaterial, wipeMaterial, targetA, targetB, rng };
}

function uploadInk(ink) {
  const v = ink.inkCurrent.v;
  for (let i = 0; i < ink.cells; i += 1) {
    ink.inkBytes[i * 4] = Math.min(255, Math.max(0, v[i] * 255));
  }
  ink.inkTexture.needsUpdate = true;
}

/** Re-seeds the ink field: uniform u, v = 0, plus seeded spots (the window's rising edge calls this). */
function seedInk(ink, rng) {
  ink.inkA.u.fill(1);
  ink.inkA.v.fill(0);
  for (let k = 0; k < INK_SEED_COUNT; k += 1) {
    const cx = rng() * INK_SIZE;
    const cy = rng() * INK_SIZE;
    const radius = INK_SEED_RADIUS * (0.6 + rng() * 0.8);
    for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
      for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= radius * radius) {
          const i = ((y + INK_SIZE) % INK_SIZE) * INK_SIZE + ((x + INK_SIZE) % INK_SIZE);
          ink.inkA.v[i] = INK_SEED_VALUE;
        }
      }
    }
  }
  ink.inkCurrent = ink.inkA;
  ink.inkOther = ink.inkB;
  uploadInk(ink);
}

function stepInk(ink) {
  for (let i = 0; i < INK_STEPS_PER_FRAME; i += 1) {
    grayScottStep(ink.inkCurrent, {}, ink.inkOther);
    const swap = ink.inkCurrent;
    ink.inkCurrent = ink.inkOther;
    ink.inkOther = swap;
  }
  uploadInk(ink);
}

// Renders the mix into out; "ink-spread" steps the reaction field, else glyph-wipe.
function mixPass(rig, renderer, technique, progress, from, to, out) {
  const { quad, ink, inkMaterial, wipeMaterial } = rig;
  if (technique === "glyph-wipe") {
    wipeMaterial.uniforms.uFrom.value = from;
    wipeMaterial.uniforms.uTo.value = to;
    wipeMaterial.uniforms.uProgress.value = progress;
    quad.quadMesh.material = wipeMaterial;
  } else {
    stepInk(ink);
    inkMaterial.uniforms.uFrom.value = from;
    inkMaterial.uniforms.uTo.value = to;
    inkMaterial.uniforms.uProgress.value = progress;
    quad.quadMesh.material = inkMaterial;
  }
  renderer.setRenderTarget(out);
  renderer.render(quad.quadScene, quad.quadCamera);
}

function disposeRig(rig) {
  rig.targetA.dispose();
  rig.targetB.dispose();
  rig.quad.quadGeometry.dispose();
  rig.ink.inkTexture.dispose();
  rig.atlasTexture.dispose();
  rig.inkMaterial.dispose();
  rig.wipeMaterial.dispose();
}

/**
 * Creates the transition rig: two HDR scene targets, the ink field and the
 * glyph atlas, and the mix that renders one of the two techniques.
 * @param {object} options rig options
 * @param {number} options.width initial buffer width in px
 * @param {number} options.height initial buffer height in px
 * @param {object} options.atlas the glyph atlas from generateGlyphAtlas()
 * @param {() => number} options.rng seeded generator (ink seeding)
 * @param {object} options.registry the dispose registry (rig resources are tracked)
 * @returns {{
 *   targetA: object, targetB: object,
 *   seedInk: () => void,
 *   mix: (renderer: object, technique: string, progress: number, from: object, to: object, out: object) => void,
 *   resize: (width: number, height: number) => void,
 *   dispose: () => void
 * }} the rig
 */
export function createTransitionRig({ width, height, atlas, rng, registry }) {
  const rig = createRigState({ width, height, atlas, rng, registry });
  return {
    targetA: rig.targetA,
    targetB: rig.targetB,
    seedInk: () => seedInk(rig.ink, rig.rng),
    /**
     * Renders the mix of two scene textures into out; "ink-spread" steps the
     * real reaction-diffusion field as the reveal mask, anything else is the
     * glyph-wipe. See mixPass() for the parameters.
     */
    mix: (renderer, technique, progress, from, to, out) => mixPass(rig, renderer, technique, progress, from, to, out),
    /** @param {number} width buffer width in px @param {number} height buffer height in px */
    resize: (width, height) => {
      rig.targetA.setSize(width, height);
      rig.targetB.setSize(width, height);
    },
    dispose: () => disposeRig(rig),
  };
}