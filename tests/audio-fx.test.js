// Pure parts of the audio FX layer: the code-generated conv reverb impulse,
// analyser band splitting and the adaptive auto-gain normalizer. No Web Audio,
// no DOM, no unseeded randomness -- deterministic under a seed.
import test from "node:test";
import assert from "node:assert/strict";
import { mulberry32 } from "../src/core/rng.js";
import {
  binForHz,
  splitBands,
  createBandNormalizer,
  generateImpulseResponse,
} from "../src/audio/fx.js";

const SAMPLE_RATE = 44100;
const FFT_SIZE = 2048;
const BIN_COUNT = FFT_SIZE / 2; // getByteFrequencyData length

test("binForHz maps a frequency to its analyser bin", () => {
  // One bin is SAMPLE_RATE / FFT_SIZE = 21.53 Hz wide at 44.1k / 2048.
  assert.equal(binForHz(0, SAMPLE_RATE, FFT_SIZE), 0);
  assert.equal(binForHz(107.66, SAMPLE_RATE, FFT_SIZE), 5, "5 bins up is ~107.66 Hz");
  assert.equal(binForHz(50000, SAMPLE_RATE, FFT_SIZE), BIN_COUNT - 1, "above Nyquist clamps to the last bin");
});

test("splitBands routes energy to the right band and nothing to the others", () => {
  const low = new Uint8Array(BIN_COUNT);
  low[3] = 200; // ~64 Hz -> low (20-150 Hz)
  const lowBands = splitBands(low, SAMPLE_RATE, FFT_SIZE);
  assert.ok(lowBands.low > 0, "low bin lands in the low band");
  assert.equal(lowBands.mid, 0);
  assert.equal(lowBands.high, 0);

  const mid = new Uint8Array(BIN_COUNT);
  mid[50] = 200; // ~1076 Hz -> mid (150-2000 Hz)
  const midBands = splitBands(mid, SAMPLE_RATE, FFT_SIZE);
  assert.ok(midBands.mid > 0, "mid bin lands in the mid band");
  assert.equal(midBands.low, 0);
  assert.equal(midBands.high, 0);

  const high = new Uint8Array(BIN_COUNT);
  high[500] = 200; // ~10766 Hz -> high (2-12 kHz)
  const highBands = splitBands(high, SAMPLE_RATE, FFT_SIZE);
  assert.ok(highBands.high > 0, "high bin lands in the high band");
  assert.equal(highBands.low, 0);
  assert.equal(highBands.mid, 0);
});

test("splitBands averages a flat spectrum to the same value in every band", () => {
  const flat = new Uint8Array(BIN_COUNT).fill(128);
  const bands = splitBands(flat, SAMPLE_RATE, FFT_SIZE);
  assert.equal(bands.low, 128);
  assert.equal(bands.mid, 128);
  assert.equal(bands.high, 128);
});

test("createBandNormalizer maps a fresh peak to 1 and quieter input below it", () => {
  const norm = createBandNormalizer({ decay: 0.9 });
  const first = norm.push({ low: 100, mid: 50, high: 25 });
  assert.equal(first.low, 1, "the first sample defines the peak -> normalized 1");
  assert.equal(first.mid, 1);
  assert.equal(first.high, 1);

  const second = norm.push({ low: 50, mid: 50, high: 25 });
  assert.ok(second.low > 0 && second.low < 1, "a quieter low sample normalizes below 1");
  assert.equal(second.mid, 1, "mid is unchanged so it stays at its peak");
});

test("createBandNormalizer auto-gain re-adapts after the peak decays away", () => {
  const norm = createBandNormalizer({ decay: 0.9 });
  norm.push({ low: 100, mid: 0, high: 0 });
  for (let i = 0; i < 40; i += 1) {
    norm.push({ low: 0, mid: 0, high: 0 }); // silence decays the tracked peak
  }
  const reAdapted = norm.push({ low: 10, mid: 0, high: 0 });
  assert.equal(reAdapted.low, 1, "once the old peak decays, a new small signal re-peaks to 1");
});

test("createBandNormalizer always outputs within 0..1", () => {
  const norm = createBandNormalizer({ decay: 0.95 });
  const rng = mulberry32(7);
  for (let i = 0; i < 200; i += 1) {
    const out = norm.push({ low: rng() * 255, mid: rng() * 255, high: rng() * 255 });
    for (const key of ["low", "mid", "high"]) {
      assert.ok(out[key] >= 0 && out[key] <= 1, `${key} out of range: ${out[key]}`);
    }
  }
});

test("generateImpulseResponse builds one decorrelated, decaying channel per channel count", () => {
  const ir = generateImpulseResponse({
    durationSeconds: 1,
    decaySeconds: 0.3,
    sampleRate: SAMPLE_RATE,
    rng: mulberry32(42),
    channels: 2,
  });
  assert.equal(ir.length, 2, "stereo IR has two channels");
  assert.equal(ir[0].length, SAMPLE_RATE, "one second at 44.1k");
  assert.equal(ir[1].length, SAMPLE_RATE);

  let firstQuarter = 0;
  let lastQuarter = 0;
  const quarter = Math.floor(SAMPLE_RATE / 4);
  for (let i = 0; i < ir[0].length; i += 1) {
    const v = ir[0][i];
    assert.ok(v >= -1 && v <= 1, `sample ${i} out of [-1, 1]: ${v}`);
    if (i < quarter) firstQuarter += Math.abs(v);
    if (i >= ir[0].length - quarter) lastQuarter += Math.abs(v);
  }
  assert.ok(firstQuarter > lastQuarter, "the impulse decays: early energy exceeds late energy");

  let differs = false;
  for (let i = 0; i < ir[0].length; i += 1) {
    if (ir[0][i] !== ir[1][i]) {
      differs = true;
      break;
    }
  }
  assert.ok(differs, "the two channels are decorrelated (independent noise)");
});

test("generateImpulseResponse is deterministic for a given seed", () => {
  const opts = { durationSeconds: 0.5, decaySeconds: 0.2, sampleRate: SAMPLE_RATE, channels: 1 };
  const a = generateImpulseResponse({ ...opts, rng: mulberry32(123) });
  const b = generateImpulseResponse({ ...opts, rng: mulberry32(123) });
  assert.equal(a.length, b.length);
  for (let i = 0; i < a[0].length; i += 1) {
    assert.equal(a[0][i], b[0][i], `sample ${i} differs between equal seeds`);
  }
});