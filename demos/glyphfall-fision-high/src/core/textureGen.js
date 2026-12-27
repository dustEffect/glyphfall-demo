// Pure, seeded generators of the procedural textures (S:15-18, C:58): PBR map sets as RGBA bytes,
// the 3D noise volume and the cosine palette LUT. gfx/assets.js only wraps the results in textures.
import { config } from './config.js';
import { createNoise, fbm2 } from './noise.js';
import { glyphBitmap } from './glyphs.js';
import { randomInt } from './prng.js';
import { smoothstep } from './easing.js';

const RGBA = 4;
const MAX_BYTE = 255;
const TWO_PI = Math.PI * 2;
/** Byte layout of a #rrggbb colour: string offset of each channel, two hex digits each. */
const HEX = Object.freeze({ channelOffsets: [1, 3, 5], digits: 2, radix: 16 });
/** sRGB transfer function (IEC 61966-2-1), for maps that three reads as linear. */
const SRGB = Object.freeze({ knee: 0.04045, slope: 12.92, offset: 0.055, scale: 1.055, gamma: 2.4 });
/** Height slopes are measured per 1/256 of the tile, so normals look alike at 512 and 1024. */
const NORMAL_SLOPE_TEXELS = 256;
/** Octaves of the 3D noise volume: few, because shaders add their own detail on top. */
const VOLUME_OCTAVES = 3;
const VOLUME_LACUNARITY = 2;
/** Paper look: how much each layer moves the height around its 0.5 rest level. */
const PAPER = Object.freeze({
  grainAmount: 0.12, fiberAmount: 0.06, fiberWarp: 1.5, warpOctaves: 2, fiberSharpness: 4,
  creaseAmount: 0.22, creaseWidth: 0.004, creaseSlopeRange: 3, creaseOcclusion: 0.45,
  shadeVariation: 0.35, roughnessBase: 0.82, roughnessVariation: 0.12,
});
/** Matte ink-iron look: broad blotches plus small pits that catch dirt and light. */
const IRON = Object.freeze({
  blotchAmount: 0.1, pitFrequency: 4, pitThreshold: 0.35, pitDepth: 0.25, pitOcclusion: 0.5,
  oxideLift: 0.06, roughnessBase: 0.62, roughnessVariation: 0.15, pitRoughness: 0.2,
});
/** Signal set: glyph cells of the data stripes, embossed and lit in signal red. */
const SIGNAL = Object.freeze({
  glyphMargin: 0.1, stripeIntensityMin: 0.35, embossHeight: 0.18, grainAmount: 0.04,
  albedoTint: 0.4, roughnessBase: 0.5, glyphGloss: 0.25, gutterOcclusion: 0.15,
});

// sRGB [red, green, blue] in 0..1 of a #rrggbb palette colour.
function parseHexColor(hex) {
  return HEX.channelOffsets.map((offset) => parseInt(hex.slice(offset, offset + HEX.digits), HEX.radix) / MAX_BYTE);
}

// Linear light of one sRGB channel (0..1), for maps not tagged sRGB (C:28).
const srgbToLinear = (channel) =>
  (channel <= SRGB.knee ? channel / SRGB.slope : ((channel + SRGB.offset) / SRGB.scale) ** SRGB.gamma);

const toByte = (value) => Math.min(MAX_BYTE, Math.max(0, Math.round(value * MAX_BYTE)));
const fract = (value) => value - Math.floor(value);
function writeRgb(map, pixel, red, green, blue) {
  const offset = pixel * RGBA;
  map[offset] = toByte(red);
  map[offset + 1] = toByte(green);
  map[offset + 2] = toByte(blue);
  map[offset + 3] = MAX_BYTE;
}

// Runs samplePixel(u, v, out) over the tile and collects the maps; out gets height, albedo,
// roughness, ao and emissive in 0..1. u, v run over [0, 1) and u = 1 is u = 0 again, so periodic
// samplers tile. The normal map comes from the sampled height.
function sampleTile(settings, samplePixel, withEmissive) {
  const { size, normalStrength } = settings;
  const pixelCount = size * size;
  const height = new Float32Array(pixelCount);
  const newMap = () => new Uint8Array(pixelCount * RGBA);
  const maps = { albedo: newMap(), roughness: newMap(), ao: newMap(), ...(withEmissive && { emissive: newMap() }) };
  const sample = { height: 0, albedo: [0, 0, 0], roughness: 0, ao: 1, emissive: [0, 0, 0] };
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    samplePixel((pixel % size) / size, Math.floor(pixel / size) / size, sample);
    height[pixel] = sample.height;
    writeRgb(maps.albedo, pixel, sample.albedo[0], sample.albedo[1], sample.albedo[2]);
    writeRgb(maps.roughness, pixel, sample.roughness, sample.roughness, sample.roughness);
    writeRgb(maps.ao, pixel, sample.ao, sample.ao, sample.ao);
    if (withEmissive) writeRgb(maps.emissive, pixel, sample.emissive[0], sample.emissive[1], sample.emissive[2]);
  }
  maps.normal = heightToNormalMap(height, size, normalStrength);
  return maps;
}

// Caller params over the texture tuning of config, so tests can shrink the size.
function textureSettings(params) {
  return { ...config.textures, size: config.textures.pbrSize, ...params };
}

/**
 * Tangent-space normal map from a tiling height field (OpenGL convention: +y along rows,
 * which DataTexture uploads as +v). Neighbours wrap, so the normals tile too.
 * @param {Float32Array} height size * size heights in 0..1, row-major.
 * @param {number} size Tile side in pixels.
 * @param {number} strength Slope multiplier (config.textures.normalStrength).
 * @returns {Uint8Array} RGBA bytes, xyz encoded as 0.5 + 0.5 * n.
 */
export function heightToNormalMap(height, size, strength) {
  const normal = new Uint8Array(size * size * RGBA);
  const slopeScale = (strength * size) / (2 * NORMAL_SLOPE_TEXELS);
  for (let y = 0; y < size; y += 1) {
    const up = ((y + 1) % size) * size;
    const down = ((y - 1 + size) % size) * size;
    for (let x = 0; x < size; x += 1) {
      const slopeX = (height[y * size + ((x + 1) % size)] - height[y * size + ((x - 1 + size) % size)]) * slopeScale;
      const slopeY = (height[up + x] - height[down + x]) * slopeScale;
      const length = Math.hypot(slopeX, slopeY, 1);
      writeRgb(normal, y * size + x, 0.5 - (0.5 * slopeX) / length, 0.5 - (0.5 * slopeY) / length, 0.5 + 0.5 / length);
    }
  }
  return normal;
}

/** One PBR set, RGBA bytes of size * size pixels each; albedo sRGB, every other map linear.
 * @typedef {{ albedo: Uint8Array, normal: Uint8Array, roughness: Uint8Array, ao: Uint8Array, emissive?: Uint8Array }} PbrMaps */

// Crease lines that wrap around the tile: integer slopes keep a*u + b*v periodic.
function createCreases(count, rng) {
  const creases = [];
  const randomSlope = () => randomInt(rng, -PAPER.creaseSlopeRange, PAPER.creaseSlopeRange + 1);
  while (creases.length < count) {
    const slopeU = randomSlope();
    const slopeV = randomSlope();
    // A random sign makes some creases ridges and some valleys.
    if (slopeU !== 0 || slopeV !== 0) creases.push({ slopeU, slopeV, offset: rng(), sign: rng() < 0.5 ? -1 : 1, length: Math.hypot(slopeU, slopeV) });
  }
  return creases;
}

// Summed crease profile at (u, v) into out: signed for the height, unsigned for the occlusion.
function sampleCreases(creases, u, v, out) {
  out.signed = 0;
  out.depth = 0;
  for (const crease of creases) {
    const distance = Math.abs(fract(crease.slopeU * u + crease.slopeV * v + crease.offset) - 0.5) / crease.length;
    const profile = Math.exp(-((distance / PAPER.creaseWidth) ** 2));
    out.signed += crease.sign * profile;
    out.depth += profile;
  }
}

/**
 * Paper set: directional fibres, grain and a few creases (S:17).
 * @param {{ size?: number }} params Side in pixels (default config.textures.pbrSize); any config.textures key.
 * @param {() => number} rng Stream from createRng.
 * @returns {PbrMaps} Without emissive.
 */
export function generatePaperMaps(params, rng) {
  const settings = textureSettings(params);
  const noise = createNoise(rng);
  const creases = createCreases(settings.paperCreaseCount, rng);
  const paper = parseHexColor(config.palette.paper);
  const period = settings.noisePeriod;
  const fiberLines = period * settings.paperFiberStretch;
  const crease = { signed: 0, depth: 0 };
  return sampleTile(settings, (u, v, out) => {
    const grain = fbm2(noise, u * period, v * period, settings.noiseOctaves, period);
    const warp = fbm2(noise, u * period + period / 2, v * period, PAPER.warpOctaves, period);
    const fiber = (0.5 + 0.5 * Math.sin(TWO_PI * (v * fiberLines + warp * PAPER.fiberWarp))) ** PAPER.fiberSharpness;
    sampleCreases(creases, u, v, crease);
    out.height = 0.5 + grain * PAPER.grainAmount + fiber * PAPER.fiberAmount + crease.signed * PAPER.creaseAmount;
    const shade = 1 + (out.height - 0.5) * PAPER.shadeVariation;
    for (let channel = 0; channel < 3; channel += 1) out.albedo[channel] = paper[channel] * shade;
    out.roughness = PAPER.roughnessBase + grain * PAPER.roughnessVariation;
    out.ao = 1 - Math.min(1, crease.depth) * PAPER.creaseOcclusion;
  }, false);
}

/**
 * Ink-iron set: dark, matte metal with blotches and pits (S:17 "tinta/ferro baco").
 * @param {{ size?: number }} params As generatePaperMaps.
 * @param {() => number} rng Stream from createRng.
 * @returns {PbrMaps} Without emissive.
 */
export function generateIronMaps(params, rng) {
  const settings = textureSettings(params);
  const noise = createNoise(rng);
  const ink = parseHexColor(config.palette.ink);
  const period = settings.noisePeriod;
  const pitPeriod = period * IRON.pitFrequency;
  return sampleTile(settings, (u, v, out) => {
    const blotch = fbm2(noise, u * period, v * period, settings.noiseOctaves, period);
    const pit = smoothstep(IRON.pitThreshold, 1, noise.noise2(u * pitPeriod, v * pitPeriod, pitPeriod));
    out.height = 0.5 + blotch * IRON.blotchAmount - pit * IRON.pitDepth;
    for (let channel = 0; channel < 3; channel += 1) out.albedo[channel] = ink[channel] + IRON.oxideLift * (0.5 + 0.5 * blotch);
    out.roughness = IRON.roughnessBase + blotch * IRON.roughnessVariation + pit * IRON.pitRoughness;
    out.ao = 1 - pit * IRON.pitOcclusion;
  }, false);
}

// Data stripes (S:17): each row of cells is a stripe with its own brightness, each cell holds
// a random glyph of the font or nothing (-1).
function createDataStripes(settings, rng) {
  const characters = config.glyphs.characters;
  const { dataStripeColumns: columns, dataStripeRows: rows } = settings;
  const cells = new Int16Array(columns * rows);
  const rowIntensity = new Float32Array(rows);
  for (let row = 0; row < rows; row += 1) {
    rowIntensity[row] = SIGNAL.stripeIntensityMin + (1 - SIGNAL.stripeIntensityMin) * rng();
    for (let column = 0; column < columns; column += 1) {
      cells[row * columns + column] = rng() < settings.dataStripeFill ? randomInt(rng, 0, characters.length) : -1;
    }
  }
  return { columns, rows, cells, rowIntensity, bitmaps: Array.from(characters, (character) => glyphBitmap(character)) };
}

// Stripe brightness at (u, v): the row intensity on lit glyph cells, 0 on unlit cells and -1
// in the gutter around each glyph (for occlusion).
function sampleDataStripes(stripes, u, v) {
  const { gridColumns, gridRows } = config.glyphs;
  const cellU = u * stripes.columns;
  const cellV = v * stripes.rows;
  const column = Math.floor(cellU);
  const row = Math.floor(cellV);
  const glyphHeight = 1 - 2 * SIGNAL.glyphMargin;
  const glyphWidth = (glyphHeight * gridColumns) / gridRows;
  const glyphU = (cellU - column - (1 - glyphWidth) / 2) / glyphWidth;
  const glyphV = (cellV - row - SIGNAL.glyphMargin) / glyphHeight;
  if (glyphU < 0 || glyphU >= 1 || glyphV < 0 || glyphV >= 1) return -1;
  const glyph = stripes.cells[row * stripes.columns + column];
  if (glyph < 0) return 0;
  // v grows upward in the texture, so the bitmap's top row sits at the top of the cell.
  const bitmapRow = gridRows - 1 - Math.floor(glyphV * gridRows);
  const bitmapColumn = Math.floor(glyphU * gridColumns);
  return stripes.bitmaps[glyph][bitmapRow * gridColumns + bitmapColumn] === 1 ? stripes.rowIntensity[row] : 0;
}

/**
 * Signal set: ink ground with red emissive "data stripes" of random glyphs (S:17). The
 * scene modulates the emissive map by the high band at runtime.
 * @param {{ size?: number }} params As generatePaperMaps.
 * @param {() => number} rng Stream from createRng.
 * @returns {PbrMaps} With emissive (linear signal red).
 */
export function generateSignalMaps(params, rng) {
  const settings = textureSettings(params);
  const noise = createNoise(rng);
  const stripes = createDataStripes(settings, rng);
  const ink = parseHexColor(config.palette.ink);
  const signal = parseHexColor(config.palette.signal);
  const signalLinear = signal.map((channel) => srgbToLinear(channel));
  const period = settings.noisePeriod;
  return sampleTile(settings, (u, v, out) => {
    const stripe = sampleDataStripes(stripes, u, v);
    const lit = Math.max(0, stripe);
    const grain = fbm2(noise, u * period, v * period, settings.noiseOctaves, period);
    out.height = 0.5 + (lit > 0 ? SIGNAL.embossHeight : 0) + grain * SIGNAL.grainAmount;
    for (let channel = 0; channel < 3; channel += 1) {
      out.albedo[channel] = ink[channel] + (signal[channel] - ink[channel]) * lit * SIGNAL.albedoTint;
      out.emissive[channel] = signalLinear[channel] * lit;
    }
    out.roughness = SIGNAL.roughnessBase - lit * SIGNAL.glyphGloss;
    out.ao = stripe < 0 ? 1 - SIGNAL.gutterOcclusion : 1;
  }, true);
}

// 3D fbm in [-1, 1]: octave k has frequency and period 2^k (so it tiles) and amplitude 2^-k.
function fbm3(noise, x, y, z, period) {
  let sum = 0;
  let amplitudeSum = 0;
  for (let octave = 0, frequency = 1; octave < VOLUME_OCTAVES; octave += 1, frequency *= VOLUME_LACUNARITY) {
    sum += noise.noise3(x * frequency, y * frequency, z * frequency, period * frequency) / frequency;
    amplitudeSum += 1 / frequency;
  }
  return sum / amplitudeSum;
}

/**
 * Tiling 3D value-noise volume for the volumetric effects and the noise dissolve (S:18).
 * @param {{ size?: number, noisePeriod?: number }} params Side in texels (default
 *   config.textures.noiseVolumeSize) and lattice period (default config.textures.noisePeriod).
 * @param {() => number} rng Stream from createRng.
 * @returns {Uint8Array} size^3 bytes, x fastest then y then z; 128 is the noise zero.
 */
export function generateNoiseVolume(params, rng) {
  const { size, noisePeriod: period } = { ...config.textures, size: config.textures.noiseVolumeSize, ...params };
  const noise = createNoise(rng);
  const volume = new Uint8Array(size ** 3);
  const scale = period / size;
  for (let texel = 0; texel < volume.length; texel += 1) {
    const x = texel % size;
    const y = Math.floor(texel / size) % size;
    const z = Math.floor(texel / (size * size));
    volume[texel] = toByte(0.5 + 0.5 * fbm3(noise, x * scale, y * scale, z * scale, period));
  }
  return volume;
}

/**
 * 1D LUT of the cosine palette a + b * cos(2 * pi * (c * t + d)) for orbit-trap colouring (S:18).
 * @param {{ size?: number, palette?: { offset: number[], amplitude: number[], frequency: number[], phase: number[] } }} params
 *   Entries (default config.textures.paletteLutSize) and palette (default config.cosinePalette).
 * @returns {Uint8Array} size RGBA entries, entry i at t = i / (size - 1); linear values.
 */
export function generatePaletteLut(params) {
  const size = params.size ?? config.textures.paletteLutSize;
  const { offset, amplitude, frequency, phase } = params.palette ?? config.cosinePalette;
  const lut = new Uint8Array(size * RGBA);
  const channelAt = (channel, t) =>
    offset[channel] + amplitude[channel] * Math.cos(TWO_PI * (frequency[channel] * t + phase[channel]));
  for (let entry = 0; entry < size; entry += 1) {
    const t = entry / (size - 1);
    writeRgb(lut, entry, channelAt(0, t), channelAt(1, t), channelAt(2, t));
  }
  return lut;
}
