// Review round 1, finding 3: the per-frame audio path must not allocate
// (contract audio: zero allocations in the loop). splitBands and the band
// normalizer write into a caller-provided out object and return it; the
// analyser reader hands them preallocated ones, so read() returns the same
// object every frame. Pure parts only, like tests/audio-fx.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { splitBands, createBandNormalizer, createAnalyserBands } from "../src/audio/fx.js";

const SAMPLE_RATE = 44100;
const FFT_SIZE = 2048;
const BIN_COUNT = FFT_SIZE / 2; // getByteFrequencyData length

test("splitBands writes the bands into a provided out object and returns it", () => {
  const spectrum = new Uint8Array(BIN_COUNT).fill(128);
  const out = { low: -1, mid: -1, high: -1 };
  // bands omitted: the default Hz ranges apply, only the out seam is under test.
  const result = splitBands(spectrum, SAMPLE_RATE, FFT_SIZE, undefined, out);
  assert.equal(result, out, "the out object is returned, not a fresh one");
  assert.equal(out.low, 128);
  assert.equal(out.mid, 128);
  assert.equal(out.high, 128);
});

test("the band normalizer writes into a provided out object and returns it", () => {
  const norm = createBandNormalizer({ decay: 0.9 });
  const out = { low: -1, mid: -1, high: -1 };
  const result = norm.push({ low: 100, mid: 50, high: 25 }, out);
  assert.equal(result, out, "the out object is returned, not a fresh one");
  assert.equal(out.low, 1, "the first sample defines the peak -> normalized 1");
  assert.equal(out.mid, 1);
  assert.equal(out.high, 1);
});

test("createAnalyserBands.read reuses one preallocated object across frames", () => {
  // Minimal analyser stand-in: read() only needs getByteFrequencyData and
  // the sample rate; no Web Audio, matching this suite's pure-parts rule.
  const spectrum = new Uint8Array(BIN_COUNT);
  const audioContext = {
    sampleRate: SAMPLE_RATE,
    createAnalyser: () => ({
      fftSize: FFT_SIZE,
      smoothingTimeConstant: 0,
      frequencyBinCount: BIN_COUNT,
      getByteFrequencyData: (target) => target.set(spectrum),
    }),
  };
  const bands = createAnalyserBands(audioContext);
  const first = bands.read();
  const second = bands.read();
  assert.equal(first, second, "read() reuses one preallocated object, zero allocations per frame");
  assert.deepEqual(Object.keys(first).sort(), ["high", "low", "mid"], "the band shape is unchanged");
});