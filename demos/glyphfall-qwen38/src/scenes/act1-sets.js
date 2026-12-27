/**
 * The act 1 built sets: the letters (one InstancedMesh of SDF quads, plus
 * the per-letter look and spawn plan preallocated once so the pile can
 * settle into the word by swapping positions only, never glyphs), the
 * rain curtain (a preallocated point cloud the shader animates, so the
 * CPU never touches rain positions, with density a uniform from the kick)
 * and the paper floor (the grid plane the floor shader draws). Each
 * builder writes into the scene state record; dispose is the scene's.
 */
import { LETTER_COUNT, PALETTE, SDF_ATLAS_CELLS } from '../core/config.js';
import { mulberry32 } from '../core/prng.js';
import { GLYPH_LIST } from '../gfx/glyphs.js';
import { WORD } from './act1-word-layout.js';
import { createSdfAtlasData } from '../gfx/sdf-atlas.js';
import { letterVert, letterFrag, rainVert, rainFrag, floorVert, floorFrag } from '../gfx/shaders/act1.js';

const SPAWN_HALF_WIDTH_X = 6;
const SPAWN_HALF_WIDTH_Z = 2.5;
const SPAWN_HEIGHT_MIN = 8;
const SPAWN_HEIGHT_SPAN = 4;
const SPAWN_FALL_SPEED = 2; // letters/s downward at spawn
const LETTER_QUAD_WIDTH = 0.7;
const LETTER_QUAD_HEIGHT = 0.98; // the font's 5:7 grid aspect
const LETTER_LOOK_SEED = 1;

const RAIN_COUNT = 800;
const RAIN_HALF_WIDTH_X = 12;
const RAIN_HALF_WIDTH_Z = 8;
const RAIN_HEIGHT = 16;
const RAIN_SEED = 2;
const FLOOR_WIDTH = 60;
const FLOOR_DEPTH = 36;

/**
 * The spawn plan step: per-letter look and spawn slots, preallocated once
 * (see the module header for the why).
 * @param {object} state The act 1 scene state record.
 * @param {object} layout The createWordTargets output.
 */
export function buildSpawnPlan(state, layout) {
  const count = LETTER_COUNT;
  const rng = mulberry32(LETTER_LOOK_SEED);
  const positions = new Float32Array(count * 3);
  const velocity = new Float32Array(count * 3);
  const scale = new Float32Array(count);
  const spin = new Float32Array(count * 3);
  const glyph = new Float32Array(count);
  const seed = new Float32Array(count);
  for (let index = 0; index < count; index += 1) {
    const i3 = index * 3;
    positions[i3] = (rng() * 2 - 1) * SPAWN_HALF_WIDTH_X;
    positions[i3 + 1] = SPAWN_HEIGHT_MIN + rng() * SPAWN_HEIGHT_SPAN;
    positions[i3 + 2] = (rng() * 2 - 1) * SPAWN_HALF_WIDTH_Z;
    velocity[i3] = (rng() * 2 - 1) * 0.5;
    velocity[i3 + 1] = -SPAWN_FALL_SPEED;
    scale[index] = 0.85 + rng() * 0.3;
    spin[i3 + 2] = (rng() - 0.5) * 1.5;
    glyph[index] = GLYPH_LIST.indexOf(WORD[layout.glyphOfLetter[index]]);
    seed[index] = rng();
    const angle = (rng() - 0.5) * 0.8;
    state.world.orientations[index * 4 + 2] = Math.sin(angle / 2);
    state.world.orientations[index * 4 + 3] = Math.cos(angle / 2);
  }
  state.spawnPlan.positions = positions;
  state.spawnPlan.velocity = velocity;
  state.spawnPlan.scale = scale;
  state.spawnPlan.spin = spin;
  state.spawnPlan.glyph = glyph;
  state.spawnPlan.seed = seed;
}

/**
 * The letters step: one InstancedMesh of SDF quads; the per-instance glyph
 * index and seed drive the atlas lookup, so 400 different letterforms
 * stay one draw call.
 * @param {object} state The act 1 scene state record.
 */
export function buildLettersSet(state) {
  state.letterGeometry = new state.three.PlaneGeometry(LETTER_QUAD_WIDTH, LETTER_QUAD_HEIGHT);
  state.letterGeometry.setAttribute('aGlyph', new state.three.InstancedBufferAttribute(state.spawnPlan.glyph, 1));
  state.letterGeometry.setAttribute('aSeed', new state.three.InstancedBufferAttribute(state.spawnPlan.seed, 1));
  state.letterMaterial = new state.three.ShaderMaterial({
    uniforms: {
      uAtlas: { value: null },
      uAtlasCells: { value: SDF_ATLAS_CELLS },
      uKick: { value: 0 },
      uEmissive: { value: null },
      uHigh: { value: 0 },
      uInk: { value: new state.three.Color(PALETTE.ink) },
      uSignal: { value: new state.three.Color(PALETTE.signal) },
    },
    vertexShader: letterVert,
    fragmentShader: letterFrag,
    side: state.three.DoubleSide,
    extensions: { derivatives: true },
  });
  state.lettersMesh = new state.three.InstancedMesh(state.letterGeometry, state.letterMaterial, LETTER_COUNT);
  state.lettersMesh.instanceMatrix.setUsage(state.three.DynamicDrawUsage);
  state.lettersMesh.frustumCulled = false;
  state.atlasData = createSdfAtlasData({});
}

/**
 * The rain step: the seeded positions and per-point seed, the point cloud
 * and its material.
 * @param {object} state The act 1 scene state record.
 */
export function buildRainSet(state) {
  const rng = mulberry32(RAIN_SEED);
  const positions = new Float32Array(RAIN_COUNT * 3);
  const seed = new Float32Array(RAIN_COUNT);
  for (let index = 0; index < RAIN_COUNT; index += 1) {
    positions[index * 3] = (rng() * 2 - 1) * RAIN_HALF_WIDTH_X;
    positions[index * 3 + 1] = rng() * RAIN_HEIGHT;
    positions[index * 3 + 2] = (rng() * 2 - 1) * RAIN_HALF_WIDTH_Z;
    seed[index] = rng();
  }
  state.rainGeometry = new state.three.BufferGeometry();
  state.rainGeometry.setAttribute('position', new state.three.BufferAttribute(positions, 3));
  state.rainGeometry.setAttribute('aSeed', new state.three.BufferAttribute(seed, 1));
  state.rainMaterial = new state.three.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uKick: { value: 0 },
      uRainHeight: { value: RAIN_HEIGHT },
      uInk: { value: new state.three.Color(PALETTE.ink) },
    },
    vertexShader: rainVert,
    fragmentShader: rainFrag,
    transparent: true,
    depthWrite: false,
  });
  state.rainPoints = new state.three.Points(state.rainGeometry, state.rainMaterial);
  state.rainPoints.frustumCulled = false;
}

/**
 * The floor step: the grid plane rotated flat, with the floor material
 * (grid lines and paper grain from the shared chunks).
 * @param {object} state The act 1 scene state record.
 */
export function buildFloorSet(state) {
  state.floorGeometry = new state.three.PlaneGeometry(FLOOR_WIDTH, FLOOR_DEPTH);
  state.floorMaterial = new state.three.ShaderMaterial({
    uniforms: {
      uPaper: { value: new state.three.Color(PALETTE.paper) },
      uInk: { value: new state.three.Color(PALETTE.ink) },
    },
    vertexShader: floorVert,
    fragmentShader: floorFrag,
  });
  state.floorMesh = new state.three.Mesh(state.floorGeometry, state.floorMaterial);
  state.floorMesh.rotation.x = -Math.PI / 2;
}
