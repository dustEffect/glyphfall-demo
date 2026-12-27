// Measures the mix for the visuals: AnalyserNode bands with auto-gain and the shared uKick
// envelope (C:11-12), written in place into AudioFeatures with no per-frame allocation.

import { config } from '../core/config.js';
import { averageBins, bandBinRange, createAutoGain, kickEnvelope } from '../core/bands.js';

/**
 * Kicks are scheduled up to the 100 ms lookahead ahead of the clock, at most one per beat, so a
 * few slots are plenty; the ring drops the oldest pending kick if it ever overflows.
 */
const PENDING_KICK_CAPACITY = 8;

/** Creates one band reader: a bin range of the analyser and its own auto-gain. */
function createBand([lowHz, highHz], sampleRate) {
  const { fftSize, autoGainDecayPerSecond, autoGainFloor } = config.analyser;
  const { start, end } = bandBinRange(lowHz, highHz, sampleRate, fftSize);
  const gain = createAutoGain({ decayPerSecond: autoGainDecayPerSecond, floor: autoGainFloor });
  return { start, end, gain };
}

/** Reads one band from the latest bins, normalized to 0..1. */
function readBand(band, bins, deltaSeconds) {
  return band.gain.normalize(averageBins(bins, band.start, band.end), deltaSeconds);
}

/**
 * Queue of scheduled kick times. Kicks are noted when scheduled (ahead of time) and only count
 * once audioContext.currentTime reaches them, so uKick flashes with the sound, not before it.
 */
function createKickQueue() {
  const times = new Float64Array(PENDING_KICK_CAPACITY);
  let head = 0;
  let count = 0;
  let lastReachedSeconds = -Infinity;
  return {
    push(timeSeconds) {
      if (count === PENDING_KICK_CAPACITY) {
        head = (head + 1) % PENDING_KICK_CAPACITY;
        count -= 1;
      }
      times[(head + count) % PENDING_KICK_CAPACITY] = timeSeconds;
      count += 1;
    },
    lastReached(nowSeconds) {
      while (count > 0 && times[head] <= nowSeconds) {
        lastReachedSeconds = times[head];
        head = (head + 1) % PENDING_KICK_CAPACITY;
        count -= 1;
      }
      return lastReachedSeconds;
    },
  };
}

/**
 * Creates the analyser on a node of the mix (normally effects.output). Bins are read into a buffer
 * allocated once here.
 * @param {{ audioContext: BaseAudioContext, input: AudioNode }} options
 * @returns {{ noteKick: (timeSeconds: number) => void,
 *   update: (features: { low: number, mid: number, high: number, kick: number },
 *     deltaSeconds: number) => void }}
 *   noteKick takes the audio time a kick will sound at, in seconds, in scheduling order. update
 *   writes low, mid, high and kick (all 0..1) into `features`; deltaSeconds is the frame time.
 */
export function createAnalyser({ audioContext, input }) {
  const { fftSize, smoothing, bandsHz } = config.analyser;
  const node = audioContext.createAnalyser();
  node.fftSize = fftSize;
  node.smoothingTimeConstant = smoothing;
  input.connect(node);
  const bins = new Uint8Array(node.frequencyBinCount);
  const low = createBand(bandsHz.low, audioContext.sampleRate);
  const mid = createBand(bandsHz.mid, audioContext.sampleRate);
  const high = createBand(bandsHz.high, audioContext.sampleRate);
  const kicks = createKickQueue();
  return {
    noteKick(timeSeconds) {
      kicks.push(timeSeconds);
    },
    update(features, deltaSeconds) {
      node.getByteFrequencyData(bins);
      features.low = readBand(low, bins, deltaSeconds);
      features.mid = readBand(mid, bins, deltaSeconds);
      features.high = readBand(high, bins, deltaSeconds);
      const now = audioContext.currentTime;
      features.kick = kickEnvelope(now - kicks.lastReached(now), config.kick.decaySeconds);
    },
  };
}
