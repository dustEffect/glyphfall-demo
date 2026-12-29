// Procedural PBR textures. DataTexture-based, deterministic per seed.
// All generators are pure functions: (size, seed) -> { albedo, normal, roughness }
// where each is a THREE.DataTexture (RGBA-ish).
import * as THREE from "three";
import { makeNoise } from "../core/noise.js";

const RGBA = THREE.RGBAFormat;
const UNSIGNED_BYTE = THREE.UnsignedByteType;

// Convert a height grid into a normal map (RGB) via central differences.
// @param {Float32Array} h heights, row-major WxH
// @param {number} w, h
// @param {number} strength strength in tangent space
// @returns {Uint8Array} RGBA bytes
function normalFromHeight(h, w, hgt, strength = 2.2) {
  const out = new Uint8Array(w * hgt * 4);
  for (let y = 0; y < hgt; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const xm = (y * w + ((x - 1 + w) % w)) * 1;
      const xp = (y * w + ((x + 1) % w)) * 1;
      const ym = ((y - 1 + hgt) % hgt) * w + x;
      const yp = ((y + 1) % hgt) * w + x;
      const dx = (h[xp] - h[xm]) * strength;
      const dy = (h[yp] - h[ym]) * strength;
      let nx = -dx, ny = -dy, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      out[i] = ((nx / len * 0.5 + 0.5) * 255) | 0;
      out[i + 1] = ((ny / len * 0.5 + 0.5) * 255) | 0;
      out[i + 2] = ((nz / len * 0.5 + 0.5) * 255) | 0;
      out[i + 3] = 255;
    }
  }
  return out;
}

function heightToRgba(h, w, strength = 0.55) {
  const out = new Uint8Array(w * w * 4);
  for (let i = 0; i < w * w; i++) {
    const v = 128 + h[i] * 128 * strength;
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = Math.max(0, Math.min(255, v)) | 0;
    out[i * 4 + 3] = 255;
  }
  return out;
}

function makeTex(data, w, h, srgb = false) {
  const tex = new THREE.DataTexture(data, w, h, RGBA, UNSIGNED_BYTE);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.flipY = false;
  return tex;
}

// Sand: anisotropic ripples along x.
// @returns {{ albedo: THREE.DataTexture, normal: THREE.DataTexture, roughness: THREE.DataTexture }}
export function buildSandTextures(size = 1024, seed = 42) {
  const noise = makeNoise(seed);
  const h = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const nx = x / size, ny = y / size;
      // stretched coordinates -> ripples along the x axis
      const ripple = Math.sin(nx * 40 + noise.noise2(nx * 6, ny * 2) * 1.4) * 0.5 + 0.5;
      const base = noise.fbm2(nx * 8, ny * 8, 4, 2, 0.5);
      const height = 0.55 * base + 0.45 * ripple * 0.35;
      h[i] = height;
      const warm = 0.62 + 0.18 * height;
      albedo[i * 4] = (warm * 214) | 0;
      albedo[i * 4 + 1] = (warm * 192) | 0;
      albedo[i * 4 + 2] = (warm * 150) | 0;
      albedo[i * 4 + 3] = 255;
      const r = 0.55 + 0.4 * height;
      rough[i * 4] = rough[i * 4 + 1] = rough[i * 4 + 2] = (r * 255) | 0;
      rough[i * 4 + 3] = 255;
    }
  }
  return {
    albedo: makeTex(albedo, size, size, true),
    normal: makeTex(normalFromHeight(h, size, size), size, size),
    roughness: makeTex(rough, size, size),
  };
}

// Basalt columns: Voronoi F2-F1 edge pattern + noise.
// @returns {{ albedo, normal, roughness }}
export function buildBasaltTextures(size = 1024, seed = 7) {
  const noise = makeNoise(seed);
  const grid = 14; // columns per row
  const cell = size / grid;
  // deterministic feature points per cell
  const pts = [];
  for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) {
    const r = (x * 13.77 + y * 7.31 + seed) % 1;
    pts.push({ x: (x + 0.25 + 0.5 * frac(Math.sin(r * 12.9898) * 43758.5453)) * cell, y: (y + 0.25 + 0.5 * frac(Math.sin(r * 78.233) * 12578.248)) * cell });
  }
  const h = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // find 2 nearest feature points (wrap-around)
      let f1 = 1e9, f2 = 1e9;
      for (let j = 0; j < pts.length; j++) {
        const px = ((pts[j].x - x + size * 1.5) % size) - size / 2;
        const py = ((pts[j].y - y + size * 1.5) % size) - size / 2;
        const d = Math.hypot(px, py);
        if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
      }
      const edge = Math.min(1, (f2 - f1) / 6);
      const base = noise.fbm2(x / 512, y / 512, 3, 2, 0.5);
      const height = 0.35 * base + 0.65 * edge;
      h[i] = height;
      const ccol = 0.32 + 0.3 * height;
      albedo[i * 4] = (ccol * 190) | 0;
      albedo[i * 4 + 1] = (ccol * 170) | 0;
      albedo[i * 4 + 2] = (ccol * 175) | 0;
      albedo[i * 4 + 3] = 255;
      const r = 0.75 + 0.2 * (1 - height);
      rough[i * 4] = rough[i * 4 + 1] = rough[i * 4 + 2] = (r * 255) | 0;
      rough[i * 4 + 3] = 255;
    }
  }
  return {
    albedo: makeTex(albedo, size, size, true),
    normal: makeTex(normalFromHeight(h, size, size, 3.2), size, size),
    roughness: makeTex(rough, size, size),
  };
}

function frac(x) { return x - Math.floor(x); }

// Simple 1D LUT texture (256 px RGBA) for translucency.
// @returns {THREE.DataTexture}
export function buildTranslucencyLut(size = 256) {
  const data = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    const t = i / (size - 1);
    // bright band with soft tail
    const v = Math.pow(1 - t, 1.6);
    data[i * 4] = (v * 255) | 0;
    data[i * 4 + 1] = (Math.min(1, v * 1.1) * 255) | 0;
    data[i * 4 + 2] = (Math.max(0, v - 0.1) * 255) | 0;
    data[i * 4 + 3] = 255;
  }
  return makeTex(data, size, 1);
}

// 3D tileable noise volume for volumetrics.
// @returns {THREE.Data3DTexture}
export function buildVolumeNoise(size = 32, seed = 17) {
  const noise = makeNoise(seed);
  const data = new Float32Array(size * size * size * 4);
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const fi = ((z * size + y) * size + x) * 4;
        const nx = x / size * Math.PI * 2;
        const ny = y / size * Math.PI * 2;
        const nz = z / size * Math.PI * 2;
        // 2D-ish lookup on the 3D grid (periodic-ish via sin/cos remap)
        const v = noise.noise3(Math.cos(nx) * 2 + 3, Math.cos(ny) * 2 + 3, Math.cos(nz) * 2 + 3);
        data[fi] = v; data[fi + 1] = v; data[fi + 2] = v; data[fi + 3] = 1;
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, size, size, size, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  return tex;
}
