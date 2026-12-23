// T06 asset generators: bounds, tileability seam, determinism (ticket contract).
// Pure logic only: no DOM, no three, runs under node --test.
import test from "node:test";
import assert from "node:assert/strict";
import { mulberry32 } from "../src/core/rng.js";
import { makeTileableNoise2D, generatePaperSet, generateInkIronSet, generateDataStripesSet, TEXTURE_SIZE } from "../src/assets/textures.js";
import { buildCosinePaletteLut, PALETTE_LUT_SIZE } from "../src/assets/palette.js";
import { generateNoiseVolume, NOISE_VOLUME_SIZE } from "../src/assets/noise.js";
import { PALETTE } from "../src/config.js";

// Small size keeps per-pixel generation fast; the full-size contract check
// lives in its own test below.
const TEST_SIZE = 64;

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function meanChannel(map, channel) {
  let sum = 0;
  let count = 0;
  for (let i = channel; i < map.length; i += 4) {
    sum += map[i];
    count += 1;
  }
  return sum / count;
}

test("paper set: bounds, types and map shape", () => {
  const set = generatePaperSet({ size: TEST_SIZE }, mulberry32(1));
  assert.equal(set.size, TEST_SIZE);
  assert.equal(set.auxiliaryKind, "ao");
  for (const map of [set.albedo, set.normal, set.roughness, set.auxiliary]) {
    assert.ok(map instanceof Uint8Array, "each PBR map must be a Uint8Array");
    assert.equal(map.length, TEST_SIZE * TEST_SIZE * 4);
  }
});

test("paper set: normal maps encode positive-z tangents", () => {
  const { normal } = generatePaperSet({ size: TEST_SIZE }, mulberry32(2));
  for (let i = 3; i < normal.length; i += 4) {
    assert.ok(normal[i] >= 128, `normal z byte ${normal[i]} at pixel ${i / 4} points away from viewer`);
  }
});

test("paper set: albedo centers on the paper palette color", () => {
  const { albedo } = generatePaperSet({ size: TEST_SIZE }, mulberry32(3));
  const [paperR, paperG, paperB] = hexToRgb(PALETTE.paper);
  // Independent source of truth: PALETTE from config.js, not the generator.
  assert.ok(Math.abs(meanChannel(albedo, 0) - paperR) <= 35, "mean red far from paper");
  assert.ok(Math.abs(meanChannel(albedo, 1) - paperG) <= 35, "mean green far from paper");
  assert.ok(Math.abs(meanChannel(albedo, 2) - paperB) <= 35, "mean blue far from paper");
});

test("paper set: deterministic per seed, diverges across seeds", () => {
  const a = generatePaperSet({ size: TEST_SIZE }, mulberry32(99));
  const b = generatePaperSet({ size: TEST_SIZE }, mulberry32(99));
  const c = generatePaperSet({ size: TEST_SIZE }, mulberry32(100));
  assert.deepEqual(a.albedo, b.albedo, "equal seeds must produce equal albedo");
  assert.deepEqual(a.normal, b.normal, "equal seeds must produce equal normals");
  assert.notDeepEqual(a.albedo, c.albedo, "different seeds must diverge");
});

test("tileable noise sampler is exactly periodic across the seam", () => {
  const sample = makeTileableNoise2D({ cellsX: 4, cellsY: 4, octaves: 3 }, mulberry32(7));
  for (let i = 0; i < 64; i += 1) {
    const u = i / 64;
    const v = ((i * 7) % 64) / 64;
    assert.equal(sample(u, v), sample(u + 1, v), `u seam differs at u=${u}`);
    assert.equal(sample(u, v), sample(u, v + 1), `v seam differs at v=${v}`);
    assert.equal(sample(u, v), sample(u - 1, v), `negative u seam differs at u=${u}`);
  }
});

test("tileable noise sampler stays in [0, 1)", () => {
  const sample = makeTileableNoise2D({ cellsX: 5, cellsY: 3, octaves: 4 }, mulberry32(11));
  for (let i = 0; i < 1000; i += 1) {
    const value = sample(i / 37, (i * 13) / 101);
    assert.ok(value >= 0 && value < 1, `sample ${i} out of range: ${value}`);
  }
});

test("ink/iron set: bounds, types and map shape", () => {
  const set = generateInkIronSet({ size: TEST_SIZE }, mulberry32(4));
  assert.equal(set.size, TEST_SIZE);
  assert.equal(set.auxiliaryKind, "metalness");
  for (const map of [set.albedo, set.normal, set.roughness, set.auxiliary]) {
    assert.ok(map instanceof Uint8Array, "each PBR map must be a Uint8Array");
    assert.equal(map.length, TEST_SIZE * TEST_SIZE * 4);
  }
});

test("ink/iron set: albedo stays dark (dull ink/iron, spec)", () => {
  const { albedo } = generateInkIronSet({ size: TEST_SIZE }, mulberry32(5));
  const meanLuma = (meanChannel(albedo, 0) + meanChannel(albedo, 1) + meanChannel(albedo, 2)) / 3;
  assert.ok(meanLuma <= 80, `mean luma ${meanLuma} too bright for dull ink/iron`);
});

test("ink/iron set: deterministic per seed", () => {
  const a = generateInkIronSet({ size: TEST_SIZE }, mulberry32(99));
  const b = generateInkIronSet({ size: TEST_SIZE }, mulberry32(99));
  assert.deepEqual(a.albedo, b.albedo, "equal seeds must produce equal albedo");
  assert.deepEqual(a.auxiliary, b.auxiliary, "equal seeds must produce equal metalness");
});

test("data stripes set: bounds, types and map shape", () => {
  const set = generateDataStripesSet({ size: TEST_SIZE }, mulberry32(6));
  assert.equal(set.size, TEST_SIZE);
  assert.equal(set.auxiliaryKind, "emissive");
  for (const map of [set.albedo, set.normal, set.roughness, set.auxiliary]) {
    assert.ok(map instanceof Uint8Array, "each PBR map must be a Uint8Array");
    assert.equal(map.length, TEST_SIZE * TEST_SIZE * 4);
  }
});

test("data stripes set: emissive map contains signal-red glyph pixels", () => {
  const { auxiliary } = generateDataStripesSet({ size: TEST_SIZE }, mulberry32(7));
  const [sigR, sigG, sigB] = hexToRgb(PALETTE.signal);
  // Thresholds derive from PALETTE.signal (independent source); dim bands
  // still count because MIN band glow keeps every band visible.
  let redPixels = 0;
  for (let i = 0; i < auxiliary.length; i += 4) {
    if (auxiliary[i] >= sigR * 0.35 && auxiliary[i + 1] <= sigG * 1.3 && auxiliary[i + 2] <= sigB * 1.6) {
      redPixels += 1;
    }
  }
  assert.ok(redPixels > TEST_SIZE, `only ${redPixels} signal-red pixels in the emissive map`);
});

test("data stripes set: deterministic per seed, diverges across seeds", () => {
  const a = generateDataStripesSet({ size: TEST_SIZE }, mulberry32(99));
  const b = generateDataStripesSet({ size: TEST_SIZE }, mulberry32(99));
  const c = generateDataStripesSet({ size: TEST_SIZE }, mulberry32(100));
  assert.deepEqual(a.auxiliary, b.auxiliary, "equal seeds must produce equal emissive");
  assert.notDeepEqual(a.auxiliary, c.auxiliary, "different seeds must diverge");
});

test("every set generates at the contract size 1024 by default", () => {
  // The spec fixes 1024x1024; default params must honor it without arguments.
  assert.equal(TEXTURE_SIZE, 1024);
  for (const generate of [generatePaperSet, generateInkIronSet, generateDataStripesSet]) {
    const set = generate({}, mulberry32(11));
    assert.equal(set.size, TEXTURE_SIZE, `${generate.name} default size must be TEXTURE_SIZE`);
    assert.equal(set.albedo.length, TEXTURE_SIZE * TEXTURE_SIZE * 4);
    assert.equal(set.normal.length, TEXTURE_SIZE * TEXTURE_SIZE * 4);
    assert.equal(set.roughness.length, TEXTURE_SIZE * TEXTURE_SIZE * 4);
    assert.equal(set.auxiliary.length, TEXTURE_SIZE * TEXTURE_SIZE * 4);
  }
});

test("palette LUT: contract shape", () => {
  const lut = buildCosinePaletteLut();
  assert.ok(lut instanceof Uint8Array, "LUT must be a Uint8Array");
  assert.equal(lut.length, PALETTE_LUT_SIZE * 3, "LUT must hold size RGB entries");
});

test("palette LUT: endpoints hit the first and last palette stops exactly", () => {
  const lut = buildCosinePaletteLut();
  // Independent source of truth: PALETTE from config.js, not the generator.
  assert.deepEqual([...lut.slice(0, 3)], hexToRgb(PALETTE.ink), "t=0 must be ink");
  assert.deepEqual([...lut.slice(-3)], hexToRgb(PALETTE.paper), "t=1 must be paper");
});

test("palette LUT: passes through the signal and gold stops", () => {
  const lut = buildCosinePaletteLut();
  for (const stop of [PALETTE.signal, PALETTE.gold]) {
    const [r, g, b] = hexToRgb(stop);
    let closest = Infinity;
    for (let i = 0; i < lut.length; i += 3) {
      const distance = Math.abs(lut[i] - r) + Math.abs(lut[i + 1] - g) + Math.abs(lut[i + 2] - b);
      closest = Math.min(closest, distance);
    }
    assert.ok(closest <= 6, `no LUT entry near ${stop} (closest manhattan distance ${closest})`);
  }
});

test("palette LUT: deterministic and size-parameterized", () => {
  assert.deepEqual(buildCosinePaletteLut(), buildCosinePaletteLut(), "LUT must be deterministic");
  const lut = buildCosinePaletteLut(64);
  assert.equal(lut.length, 64 * 3);
  assert.deepEqual([...lut.slice(0, 3)], hexToRgb(PALETTE.ink), "endpoints hold at any size");
  assert.deepEqual([...lut.slice(-3)], hexToRgb(PALETTE.paper), "endpoints hold at any size");
});

test("noise volume: contract shape and range", () => {
  // The spec fixes the 3D noise volume at 32^3 voxels.
  assert.equal(NOISE_VOLUME_SIZE, 32);
  const volume = generateNoiseVolume({}, mulberry32(21));
  assert.ok(volume instanceof Float32Array, "volume must be a Float32Array");
  assert.equal(volume.length, 32 * 32 * 32);
  for (let i = 0; i < volume.length; i += 1) {
    assert.ok(volume[i] >= 0 && volume[i] <= 1, `voxel ${i} out of range: ${volume[i]}`);
  }
});

test("noise volume: tileable seam is no jumpier than interior steps", () => {
  // The volume stores one period of the field; a tiled texture must not
  // expose a seam, so the wrap-edge step is no jumpier than interior steps.
  const size = NOISE_VOLUME_SIZE;
  const volume = generateNoiseVolume({ octaves: 2 }, mulberry32(22));
  const at = (x, y, z) => volume[(z * size + y) * size + x];
  let seamMax = 0;
  let interiorMax = 0;
  for (let z = 0; z < size; z += 1) {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const value = at(x, y, z);
        for (const [dx, dy, dz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
          const step = Math.abs(at((x + dx) % size, (y + dy) % size, (z + dz) % size) - value);
          const wraps = dx !== 0 ? x + dx === size : dy !== 0 ? y + dy === size : z + dz === size;
          if (wraps) seamMax = Math.max(seamMax, step);
          else interiorMax = Math.max(interiorMax, step);
        }
      }
    }
  }
  assert.ok(seamMax <= interiorMax, `wrap seam step ${seamMax} exceeds worst interior step ${interiorMax}: visible tile seam`);
});

test("noise volume: deterministic per seed, diverges across seeds", () => {
  const a = generateNoiseVolume({ size: 16 }, mulberry32(31));
  const b = generateNoiseVolume({ size: 16 }, mulberry32(31));
  const c = generateNoiseVolume({ size: 16 }, mulberry32(32));
  assert.deepEqual(a, b, "equal seeds must produce equal volumes");
  assert.notDeepEqual(a, c, "different seeds must diverge");
});