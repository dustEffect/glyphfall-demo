// Procedural PBR textures, all from typed arrays (never fillRect).
// Height fields use integer-frequency sinusoids, so every map tiles.

import * as THREE from 'three';
import { mulberry32 } from '../core/prng.js';
import { makeNoise } from '../core/noise.js';
import { clamp } from '../core/easing.js';
import { SEED, TEXTURE_SIZE } from '../config.js';

function cellHash(cx, cy, seed) {
  let h = (cx * 374761393 + cy * 668265263 + seed * 974634771) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function sineHeightField(size, rng, octaves) {
  const waves = [];
  for (let i = 0; i < octaves * 3; i += 1) {
    waves.push({
      fx: 1 + Math.floor(rng() * (2 + i)),
      fy: 1 + Math.floor(rng() * (2 + i)),
      phase: rng() * Math.PI * 2,
      amplitude: 1 / (1 + i * 0.6),
    });
  }
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sum = 0;
      for (const wave of waves) sum += wave.amplitude * Math.sin((2 * Math.PI * (wave.fx * x + wave.fy * y) / size) + wave.phase);
      height[y * size + x] = 0.5 + 0.5 * sum / 3;
    }
  }
  return height;
}

export function voronoiEdge(size, cell, seed) {
  const edge = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      let first = 2;
      let second = 2;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const px = (cx + dx) * cell + cellHash(cx + dx, cy + dy, seed) * cell;
          const py = (cy + dy) * cell + cellHash(cx + dx, cy + dy, seed + 91) * cell;
          const distance = Math.hypot(x - px, y - py) / cell;
          if (distance < first) { second = first; first = distance; }
          else if (distance < second) second = distance;
        }
      }
      edge[y * size + x] = clamp(second - first, 0, 1);
    }
  }
  return edge;
}

export function makeConcreteHeight(size, rng) {
  const height = sineHeightField(size, rng, 4);
  const cracks = voronoiEdge(size, 128, SEED + 7);
  const holeGrid = 64;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      let value = height[index] - (1 - clamp(cracks[index] * 6, 0, 1)) * 0.35;
      const holeX = x % holeGrid;
      const holeY = y % holeGrid;
      if (Math.hypot(holeX - 32, holeY - 32) < 6) value -= 0.25;
      if (x % 128 < 2 || y % 128 < 2) value -= 0.18;
      height[index] = clamp(value, 0, 1);
    }
  }
  return height;
}

export function makeSteelHeight(size, rng) {
  const warp = sineHeightField(size, rng, 2);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const wx = (x + (warp[y * size + x] - 0.5) * 24 + size) % size;
      const brushed = 0.5 + 0.5 * Math.sin(wx * 0.35 + y * 0.03);
      let value = 0.45 + 0.35 * brushed + 0.2 * Math.sin(y * 0.05);
      if (Math.hypot(x % 32 - 16, y % 32 - 16) < 4) value -= 0.2;
      height[y * size + x] = clamp(value, 0, 1);
    }
  }
  return height;
}

export function makeRustMask(size, rng) {
  const warp = sineHeightField(size, rng, 3);
  const mask = new Float32Array(size * size);
  for (let i = 0; i < mask.length; i += 1) mask[i] = clamp((warp[i] - 0.55) * 3, 0, 1);
  return mask;
}

function heightToNormal(size, height, strength) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const left = height[y * size + (x + size - 1) % size];
      const right = height[y * size + (x + 1) % size];
      const down = height[((y + size - 1) % size) * size + x];
      const up = height[((y + 1) % size) * size + x];
      const dx = (left - right) * strength;
      const dy = (down - up) * strength;
      const length = Math.hypot(dx, dy, 1);
      const offset = (y * size + x) * 4;
      data[offset] = ((dx / length) * 0.5 + 0.5) * 255;
      data[offset + 1] = ((dy / length) * 0.5 + 0.5) * 255;
      data[offset + 2] = (1 / length) * 255;
      data[offset + 3] = 255;
    }
  }
  return data;
}

function toTexture(renderer, data, size, colorSpace) {
  const texture = new THREE.DataTexture(data, size, size);
  texture.needsUpdate = true;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  if (colorSpace) texture.colorSpace = colorSpace;
  return texture;
}

function fillMap(size, painter) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    const [r, g, b] = painter(i);
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return data;
}

function mixColor(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function makeConcreteSet(renderer, registry, size = TEXTURE_SIZE) {
  const rng = mulberry32(SEED + 1);
  const height = makeConcreteHeight(size, rng);
  const dark = [27, 28, 30];
  const light = [138, 135, 128];
  const set = {
    albedo: toTexture(renderer, fillMap(size, (i) => mixColor(dark, light, height[i]).map((v) => Math.round(v))), size, THREE.SRGBColorSpace),
    normalMap: toTexture(renderer, heightToNormal(size, height, 2.5), size),
    roughnessMap: toTexture(renderer, fillMap(size, (i) => [Math.round(200 + height[i] * 55), Math.round(200 + height[i] * 55), Math.round(200 + height[i] * 55)]), size),
    aoMap: toTexture(renderer, fillMap(size, (i) => [Math.round(110 + height[i] * 145), Math.round(110 + height[i] * 145), Math.round(110 + height[i] * 145)]), size),
  };
  for (const texture of Object.values(set)) registry.register(texture, 'textures');
  return set;
}

export function makeSteelSet(renderer, registry, size = TEXTURE_SIZE) {
  const rng = mulberry32(SEED + 2);
  const height = makeSteelHeight(size, rng);
  const rust = makeRustMask(size, rng);
  const base = [110, 104, 96];
  const rustColor = [181, 69, 27];
  const set = {
    albedo: toTexture(renderer, fillMap(size, (i) => mixColor(base, rustColor, rust[i] * 0.85).map((v) => Math.round(v * (0.85 + height[i] * 0.3)))), size, THREE.SRGBColorSpace),
    normalMap: toTexture(renderer, heightToNormal(size, height, 4), size),
    roughnessMap: toTexture(renderer, fillMap(size, (i) => [Math.round(90 + rust[i] * 160), Math.round(90 + rust[i] * 160), Math.round(90 + rust[i] * 160)]), size),
    aoMap: toTexture(renderer, fillMap(size, (i) => [Math.round(140 + height[i] * 115), Math.round(140 + height[i] * 115), Math.round(140 + height[i] * 115)]), size),
  };
  for (const texture of Object.values(set)) registry.register(texture, 'textures');
  return set;
}

function runeGlow(u, v) {
  const band = Math.sin(v * Math.PI * 10) > 0.55;
  const segment = Math.abs(Math.sin(u * Math.PI * 24 + v * 3)) < 0.12;
  const arc = Math.abs(Math.hypot(u - 0.5, v - 0.5) - 0.32) < 0.012;
  if (arc) return [255, 180, 90];
  if (band && segment) return [255, 155, 47];
  if (band) return [110, 170, 220];
  return [4, 4, 6];
}

export function makeEmissiveTexture(renderer, registry, size = 512) {
  const texture = toTexture(renderer, fillMap(size, (i) => runeGlow((i % size) / size, Math.floor(i / size) / size)), size, THREE.SRGBColorSpace);
  registry.register(texture, 'textures');
  return texture;
}

export function makeNoiseTexture(renderer, registry, size = 256) {
  const noise = makeNoise(SEED + 3);
  const texture = toTexture(renderer, fillMap(size, (i) => {
    const value = Math.round(noise.noise3((i % size) / size * 4, Math.floor(i / size) / size * 4, 0.5) * 255);
    return [value, value, value];
  }), size);
  registry.register(texture, 'textures');
  return texture;
}
