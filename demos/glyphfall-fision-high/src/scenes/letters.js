// Act 1 scene (S:21, S:30): 400 extruded 5x7 glyphs rain on the kick under core/physics.js and the
// title letters gather into GLYPHFALL by bar 12, seen by the dolly-and-tilt camera.
import {
  Color, DirectionalLight, DynamicDrawUsage, ExtrudeGeometry, Float32BufferAttribute, HemisphereLight, InstancedBufferAttribute,
  InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Quaternion, Scene, Shape, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { config } from '../core/config.js';
import { clamp01, easeInOutCubic, lerp } from '../core/easing.js';
import { glyphBitmap } from '../core/glyphs.js';
import { writeStepEvents } from '../core/music.js';
import { createRng } from '../core/prng.js';
import { createLetterWorld, resetLetterWorld, spawnLetters, stepLetterWorld } from '../core/physics.js';
import { acts, barToSeconds } from '../core/timeline.js';
import { defineBlock } from '../gfx/glsl/defines.js';

const SCENE_ID = 'letters';
/** Cells per float of the glyph mask: 2^18 stays exact in a float's 24-bit mantissa. */
const MASK_WORD_BITS = 18, MASK_WORDS = 2;
/** Range of the 32-bit seed drawn from ctx.rng; every replay recreates the world rng from it. */
const UINT32_RANGE = 2 ** 32, TWO_PI = Math.PI * 2;
/** Floats per position (xyz) and per quaternion (xyzw) in the physics arrays; mask bits are base 2. */
const VECTOR_SIZE = 3, QUATERNION_SIZE = 4, BIT_BASE = 2;
const { lights, titleGlow } = config.letters;

/** Glyph shader patch: hides the cells of the 5x7 grid that the instance's glyph leaves empty. */
const GLYPH_MASK_DECLARATIONS = /* glsl */ `
attribute float aCell;
attribute vec2 aGlyphMask;
float glyphCellVisible(float cell, vec2 mask) {
  bool upper = cell >= MASK_WORD_BITS;
  return mod(floor((upper ? mask.y : mask.x) / exp2(upper ? cell - MASK_WORD_BITS : cell)), BIT_BASE);
}
`;

/** aGlyphMask words of every glyph, indexed like core/glyphs.js glyphIndex: bit i = cell i, row-major. */
function buildGlyphMaskTable() {
  const characters = config.glyphs.characters;
  const table = new Float32Array(characters.length * MASK_WORDS);
  for (let index = 0; index < characters.length; index += 1) {
    glyphBitmap(characters[index]).forEach((filled, cell) => {
      const word = cell < MASK_WORD_BITS ? 0 : 1;
      table[index * MASK_WORDS + word] += filled * BIT_BASE ** (cell - word * MASK_WORD_BITS);
    });
  }
  return table;
}

/** One beveled cube per cell of the 5x7 grid, merged, with aCell so the shader can drop cells. */
function buildGridGeometry() {
  const { gridColumns, gridRows, cellWorldSize, extrudeDepth, bevelSize, bevelSegments } = config.glyphs;
  // The square is inset by the bevel so neighbouring beveled cells meet edge to edge.
  const half = cellWorldSize / 2 - bevelSize;
  const shape = new Shape().moveTo(-half, -half).lineTo(half, -half).lineTo(half, half).lineTo(-half, half);
  const cell = new ExtrudeGeometry(shape, { depth: extrudeDepth, bevelEnabled: true, bevelSize, bevelThickness: bevelSize, bevelSegments });
  cell.translate(0, 0, -extrudeDepth / 2);
  // World UVs of ExtrudeGeometry: one paper/iron tile spans the width of a letter.
  const uvs = cell.getAttribute('uv');
  for (let index = 0; index < uvs.array.length; index += 1) uvs.array[index] /= gridColumns * cellWorldSize;
  const cells = Array.from({ length: gridColumns * gridRows }, (_, index) => {
    const column = index % gridColumns, row = Math.floor(index / gridColumns);
    const placed = cell.clone().translate((column - (gridColumns - 1) / 2) * cellWorldSize, ((gridRows - 1) / 2 - row) * cellWorldSize, 0);
    return placed.setAttribute('aCell', new Float32BufferAttribute(new Float32Array(placed.getAttribute('position').count).fill(index), 1));
  });
  const merged = mergeGeometries(cells);
  [cell, ...cells].forEach((temporary) => temporary.dispose());
  return merged;
}

/** Patches a standard material so every vertex of an empty glyph cell collapses to the origin. */
function applyGlyphMask(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = defineBlock({ MASK_WORD_BITS, BIT_BASE }) + shader.vertexShader
      .replace('#include <common>', `#include <common>\n${GLYPH_MASK_DECLARATIONS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed *= glyphCellVisible(aCell, aGlyphMask);');
  };
  return material;
}

/** Instanced letters: own geometry copy (per-mesh glyph mask), dynamic matrices, no culling (stale bounds). */
function createLetterMesh(own, gridGeometry, material, capacity) {
  const geometry = own(gridGeometry.clone());
  geometry.setAttribute('aGlyphMask', new InstancedBufferAttribute(new Float32Array(capacity * MASK_WORDS), MASK_WORDS).setUsage(DynamicDrawUsage));
  const mesh = own(new InstancedMesh(geometry, own(material), capacity));
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  return mesh;
}

/** Paper floor under the pile; UVs scaled in the geometry so the shared texture is not mutated. */
function createFloor(own, paper) {
  const size = config.letters.spawnSpread * config.letters.floorSpreadFactor;
  const geometry = own(new PlaneGeometry(size, size));
  geometry.rotateX(-Math.PI / 2);
  const uvs = geometry.getAttribute('uv');
  for (let index = 0; index < uvs.array.length; index += 1) uvs.array[index] *= size / config.letters.floorTileWorldSize;
  return new Mesh(geometry, own(new MeshStandardMaterial({
    map: paper.albedo, normalMap: paper.normal, roughnessMap: paper.roughness, aoMap: paper.ao,
  })));
}

/** Lights per scene: the title overlay is a separate scene and needs its own copy. */
function addLights(scene) {
  const paper = new Color(config.palette.paper), key = new DirectionalLight(paper, lights.keyIntensity);
  key.position.fromArray(lights.keyPosition);
  scene.add(new HemisphereLight(paper, new Color(config.palette.ink), lights.hemisphereIntensity), key);
}

/**
 * The act's timing in seconds from its first bar, read from the timeline data, and the spawn
 * schedule: letters per 16th step, on the kicks of music.js. Letters per kick is raised from
 * config.letters.lettersPerKick when needed so all config.letters.count letters fall in the act.
 */
function buildSchedule(act) {
  const { beatsPerBar, stepsPerBeat } = config.music;
  const stepsPerBar = beatsPerBar * stepsPerBeat;
  const kicks = new Uint8Array((act.endBar - act.startBar + 1) * stepsPerBar);
  const events = {};
  for (let index = 0; index < kicks.length; index += 1) {
    writeStepEvents(act.startBar + Math.floor(index / stepsPerBar), index % stepsPerBar, events);
    kicks[index] = events.kick ? 1 : 0;
  }
  const kickCount = kicks.reduce((sum, kick) => sum + kick, 0);
  const perKick = Math.max(config.letters.lettersPerKick, Math.ceil(config.letters.count / Math.max(kickCount, 1)));
  const startSeconds = barToSeconds(act.startBar);
  return {
    spawnPerSixteenth: kicks.map((kick) => kick * perKick),
    startSeconds,
    durationSeconds: barToSeconds(act.endBar + 1) - startSeconds,
    secondsPerSixteenth: (barToSeconds(act.startBar + 1) - startSeconds) / stepsPerBar,
    guidanceSeconds: barToSeconds(act.startBar + config.letters.guidanceStartActBar - 1) - startSeconds,
  };
}

/** Runs fixed physics steps up to `targetStep`, spawning on each kick 16th as it is crossed. */
function advanceWorld(sim, targetStep) {
  const { world, schedule } = sim;
  const dt = config.letters.fixedStepSeconds;
  while (sim.step < targetStep) {
    const seconds = sim.step * dt;
    const sixteenth = Math.floor(seconds / schedule.secondsPerSixteenth);
    if (sixteenth !== sim.lastSixteenth && sixteenth < schedule.spawnPerSixteenth.length) {
      sim.lastSixteenth = sixteenth;
      spawnLetters(world, schedule.spawnPerSixteenth[sixteenth]);
    }
    stepLetterWorld(world, seconds >= schedule.guidanceSeconds ? 1 : 0);
    sim.step += 1;
  }
}

/** Seeks replay from bar 1 with a fresh same-seed rng (ARCHITECTURE.md 5); play steps forward. */
function syncWorld(sim, frame) {
  const { schedule } = sim;
  const localSeconds = Math.min(Math.max(frame.timeSeconds - schedule.startSeconds, 0), schedule.durationSeconds);
  const targetStep = Math.floor(localSeconds / config.letters.fixedStepSeconds);
  if (frame.seeked || targetStep < sim.step) {
    resetLetterWorld(sim.world, createRng(sim.worldSeed));
    sim.step = 0; sim.lastSixteenth = -1;
    advanceWorld(sim, targetStep);
  } else {
    // Capped so a stalled frame cannot spiral; past the cap the picture lags, it never skips.
    advanceWorld(sim, Math.min(targetStep, sim.step + config.letters.maxStepsPerFrame));
  }
  return localSeconds;
}

/** Copies physics poses into the instance matrices; body i < guidedCount goes to the title mesh. */
function writeInstances(sim, meshes, pose) {
  const { world } = sim;
  for (let body = 0; body < world.activeCount; body += 1) {
    const isTitle = body < world.guidedCount;
    pose.position.fromArray(world.positions, body * VECTOR_SIZE);
    pose.quaternion.fromArray(world.quaternions, body * QUATERNION_SIZE);
    pose.matrix.compose(pose.position, pose.quaternion, pose.scale);
    (isTitle ? meshes.title : meshes.crowd).setMatrixAt(isTitle ? body : body - world.guidedCount, pose.matrix);
  }
  meshes.title.count = Math.min(world.activeCount, world.guidedCount);
  meshes.crowd.count = Math.max(world.activeCount - world.guidedCount, 0);
  meshes.title.instanceMatrix.needsUpdate = meshes.crowd.instanceMatrix.needsUpdate = true;
}

/** Writes the glyph masks of new bodies; a replay is deterministic, so older bodies keep theirs. */
function writeMasks(sim, meshes) {
  const { world, maskTable } = sim;
  for (let body = Math.min(sim.maskedCount, world.activeCount); body < world.activeCount; body += 1) {
    const isTitle = body < world.guidedCount;
    const attribute = (isTitle ? meshes.title : meshes.crowd).geometry.getAttribute('aGlyphMask');
    const glyph = world.glyphIndices[body] * MASK_WORDS;
    const slot = (isTitle ? body : body - world.guidedCount) * MASK_WORDS;
    attribute.array[slot] = maskTable[glyph];
    attribute.array[slot + 1] = maskTable[glyph + 1];
    attribute.needsUpdate = true;
  }
  sim.maskedCount = world.activeCount;
}

/** Camera path "dollyTilt" (S:30): lateral dolly to the centre over the act (progress 0..1), then a
 * tilt down to the floor from the guidance start (tiltProgress 0..1); kick shake on top. */
function placeDollyTiltCamera(camera, actProgress, tiltProgress, frame) {
  const { cameraDistance, cameraDollyWidth, cameraTiltRadians, spawnHeight, bodyRadius } = config.letters;
  const { shakeAmplitude, shakeFrequencyHz } = config.camera;
  const tilt = easeInOutCubic(tiltProgress);
  const angle = cameraTiltRadians * tilt;
  const lookX = -(cameraDollyWidth / 2) * (1 - easeInOutCubic(actProgress));
  const lookY = lerp(spawnHeight * config.letters.fallLookHeightShare, bodyRadius, tilt);
  const shake = shakeAmplitude * frame.features.kick;
  const phase = TWO_PI * shakeFrequencyHz * frame.timeSeconds;
  camera.position.set(lookX + shake * Math.sin(phase), lookY + cameraDistance * Math.sin(angle) + shake * Math.cos(phase),
    cameraDistance * Math.cos(angle));
  camera.lookAt(lookX, lookY, 0);
}

const CAMERA_PATHS = Object.freeze({ dollyTilt: placeDollyTiltCamera });

/** Materials: ink-iron crowd, signal title with the data-stripe emissive, both glyph-masked. */
function createMaterials(pbr) {
  return {
    crowd: applyGlyphMask(new MeshStandardMaterial({
      color: new Color(config.palette.ink), map: pbr.iron.albedo, normalMap: pbr.iron.normal,
      roughnessMap: pbr.iron.roughness, aoMap: pbr.iron.ao, metalness: config.letters.ironMetalness,
    })),
    title: applyGlyphMask(new MeshStandardMaterial({
      color: new Color(config.palette.signal), normalMap: pbr.signal.normal, roughnessMap: pbr.signal.roughness,
      emissive: new Color(config.palette.signal), emissiveMap: pbr.signal.emissive, emissiveIntensity: titleGlow.base,
    })),
  };
}

/** Builds the world, meshes, floor, lights and camera into `state` (scene contract init). */
function initScene(state, ctx) {
  state.registry = ctx.registry;
  const own = (resource) => { state.owned.push(ctx.registry.track(resource)); return resource; };
  const act = acts.find((candidate) => candidate.scene === SCENE_ID);
  state.placeCamera = CAMERA_PATHS[act.cameraPath];
  if (!state.placeCamera) throw new Error(`letters: unknown camera path "${act.cameraPath}"`);
  const worldSeed = Math.floor(ctx.rng() * UINT32_RANGE);
  const world = createLetterWorld(config.letters, createRng(worldSeed));
  state.sim = { world, worldSeed, schedule: buildSchedule(act), maskTable: buildGlyphMaskTable(), step: 0, lastSixteenth: -1, maskedCount: 0 };
  const gridGeometry = buildGridGeometry();
  state.materials = createMaterials(ctx.assets.pbr);
  state.meshes = {
    title: createLetterMesh(own, gridGeometry, state.materials.title, world.guidedCount),
    crowd: createLetterMesh(own, gridGeometry, state.materials.crowd, world.capacity - world.guidedCount),
  };
  gridGeometry.dispose();
  state.pileScene.background = new Color(config.palette.paper);
  state.pileScene.add(createFloor(own, ctx.assets.pbr.paper), state.meshes.crowd);
  state.titleScene.add(state.meshes.title);
  [state.pileScene, state.titleScene].forEach(addLights);
  state.camera = new PerspectiveCamera(config.letters.cameraFov, ctx.width / ctx.height, config.camera.near, config.camera.far);
  ctx.stats.instances = world.capacity;
}

/** Pile first; once guided, the title is drawn over it so GLYPHFALL stays readable at bar 12. */
function renderScene(state, renderer, target) {
  const autoClear = renderer.autoClear;
  renderer.setRenderTarget(target);
  renderer.render(state.pileScene, state.camera);
  if (state.sim.world.guidanceWeight > 0) renderer.clearDepth();
  renderer.autoClear = false;
  renderer.render(state.titleScene, state.camera);
  renderer.autoClear = autoClear;
  renderer.setRenderTarget(null);
}

/**
 * Creates the act 1 scene; init/update/render/resize/dispose follow the scene contract of
 * ARCHITECTURE.md section 3 (update reads only frame.timeSeconds, frame.seeked and frame.features).
 * @returns {{ id: string, init: Function, update: Function, render: Function, resize: Function, dispose: Function }}
 */
export function createLettersScene() {
  const state = { owned: [], pileScene: new Scene(), titleScene: new Scene(), registry: null,
    pose: { position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3(1, 1, 1), matrix: new Matrix4() } };
  return {
    id: SCENE_ID,
    init: (ctx) => initScene(state, ctx),
    update(frame) {
      const { sim, meshes, camera } = state;
      const localSeconds = syncWorld(sim, frame);
      writeInstances(sim, meshes, state.pose);
      writeMasks(sim, meshes);
      const { guidanceSeconds, durationSeconds } = sim.schedule;
      state.placeCamera(camera, localSeconds / durationSeconds, clamp01((localSeconds - guidanceSeconds) / (durationSeconds - guidanceSeconds)), frame);
      state.materials.title.emissiveIntensity = titleGlow.base + titleGlow.highGain * frame.features.high;
    },
    render: (renderer, target) => renderScene(state, renderer, target),
    resize: (width, height) => { state.camera.aspect = width / height; state.camera.updateProjectionMatrix(); },
    dispose() {
      state.owned.forEach((resource) => state.registry.release(resource));
      state.pileScene.clear();
      state.titleScene.clear();
    },
  };
}
