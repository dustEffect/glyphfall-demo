// Synth voices: turns the step events of core/music.js into Web Audio notes (S:33): kick, sub,
// 2-operator FM pluck and bell, euclidean noise hats and percussion, quasi-Shepard pad and riser.

import { config } from '../core/config.js';
import { midiToFrequency, writeStepEvents } from '../core/music.js';
import { barToSeconds } from '../core/timeline.js';

/** Exponential ramps cannot reach 0; this is inaudible (-80 dB). */
const SILENT_GAIN = 0.0001;
const SEMITONES_PER_OCTAVE = 12;
/** Pad phase wraps at 1: one full Shepard cycle. */
const PHASE_CYCLE = 1;
const MONO = 1;
/** Noise in -1..1 from an rng in 0..1: scale and offset, not tuning. */
const NOISE_SCALE = 2;
const NOISE_OFFSET = 1;
const NO_NOTE = -1;

const { rootMidi } = config.music;
const synth = config.synth;
const secondsPerBar = barToSeconds(2) - barToSeconds(1);

/** Envelope and filter of each noise voice, built once. */
const hatShape = Object.freeze({
  peak: synth.mix.hat, decaySeconds: synth.noiseHitDecaySeconds,
  filterType: 'highpass', filterHz: synth.hatHighpassHz, filterQ: synth.filterQ.hat,
});
const percShape = Object.freeze({
  peak: synth.mix.perc, decaySeconds: synth.noiseHitDecaySeconds * synth.percDecayScale,
  filterType: 'bandpass', filterHz: synth.percBandpassHz, filterQ: synth.filterQ.perc,
});
/** Amplitude and FM index envelopes of each FM voice, built once. */
const pluckShape = Object.freeze({
  peak: synth.mix.pluck, decaySeconds: synth.pluckDecaySeconds, indexDecaySeconds: synth.fmIndexDecaySeconds,
});
const bellShape = Object.freeze({
  peak: synth.mix.bell, decaySeconds: synth.bellDecaySeconds,
  indexDecaySeconds: synth.bellDecaySeconds * synth.bellIndexDecayShare,
});

/** Peak then exponential decay on a gain param, starting at `time`. */
function decayGain(param, time, peak, decaySeconds) {
  param.setValueAtTime(peak, time);
  param.exponentialRampToValueAtTime(SILENT_GAIN, time + decaySeconds);
}

/** One-shot gain node into `destination`, decaying from `peak`. */
function createEnvelope(audioContext, destination, time, peak, decaySeconds) {
  const envelope = audioContext.createGain();
  decayGain(envelope.gain, time, peak, decaySeconds);
  envelope.connect(destination);
  return envelope;
}

function playKick(audioContext, destination, time) {
  const { kickStartHz, kickEndHz, kickPitchDropSeconds, kickDecaySeconds } = config.synth;
  const oscillator = audioContext.createOscillator();
  oscillator.frequency.setValueAtTime(kickStartHz, time);
  oscillator.frequency.exponentialRampToValueAtTime(kickEndHz, time + kickPitchDropSeconds);
  oscillator.connect(createEnvelope(audioContext, destination, time, synth.mix.kick, kickDecaySeconds));
  oscillator.start(time);
  oscillator.stop(time + kickDecaySeconds);
}

function playSub(audioContext, destination, midi, time) {
  const { subDecaySeconds } = config.synth;
  const oscillator = audioContext.createOscillator();
  oscillator.frequency.setValueAtTime(midiToFrequency(midi), time);
  oscillator.connect(createEnvelope(audioContext, destination, time, synth.mix.sub, subDecaySeconds));
  oscillator.start(time);
  oscillator.stop(time + subDecaySeconds);
}

/**
 * Two-operator FM: the modulator (ratio 1:fmRatio) drives the carrier frequency. The index is a
 * frequency deviation of index * modulator Hz, enveloped so the attack is bright and the tail pure.
 */
function playFm(audioContext, destination, midi, time, shape) {
  const { fmRatio, fmIndexPeak } = config.synth;
  const carrierHz = midiToFrequency(midi);
  const modulatorHz = carrierHz * fmRatio;
  const carrier = audioContext.createOscillator();
  const modulator = audioContext.createOscillator();
  const index = audioContext.createGain();
  carrier.frequency.setValueAtTime(carrierHz, time);
  modulator.frequency.setValueAtTime(modulatorHz, time);
  decayGain(index.gain, time, fmIndexPeak * modulatorHz, shape.indexDecaySeconds);
  modulator.connect(index);
  index.connect(carrier.frequency);
  carrier.connect(createEnvelope(audioContext, destination, time, shape.peak, shape.decaySeconds));
  const end = time + shape.decaySeconds;
  modulator.start(time);
  carrier.start(time);
  modulator.stop(end);
  carrier.stop(end);
}

/** Noise burst through a filter: hats (high-pass) and percussion (band-pass). */
function playNoiseHit(audioContext, voice, time, hit) {
  const source = audioContext.createBufferSource();
  source.buffer = voice.noiseBuffer;
  const filter = audioContext.createBiquadFilter();
  filter.type = hit.filterType;
  filter.frequency.value = hit.filterHz;
  filter.Q.value = hit.filterQ;
  source.connect(filter);
  filter.connect(createEnvelope(audioContext, voice.destination, time, hit.peak, hit.decaySeconds));
  // A seeded offset into the shared buffer, so consecutive hits are not identical clicks.
  const offset = voice.rng() * (voice.noiseBuffer.duration - hit.decaySeconds);
  source.start(time, Math.max(0, offset), hit.decaySeconds);
}

/** Filtered noise sweeping up over the dropout bars before a drop, gain rising into it. */
function playRiser(audioContext, voice, time) {
  const { riserStartHz, riserEndHz, dropoutBars } = config.synth;
  const end = time + dropoutBars * secondsPerBar;
  const source = audioContext.createBufferSource();
  source.buffer = voice.noiseBuffer;
  source.loop = true;
  const filter = audioContext.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = synth.filterQ.riser;
  filter.frequency.setValueAtTime(riserStartHz, time);
  filter.frequency.exponentialRampToValueAtTime(riserEndHz, end);
  const gain = audioContext.createGain();
  gain.gain.setValueAtTime(SILENT_GAIN, time);
  gain.gain.linearRampToValueAtTime(synth.mix.riser, end);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(voice.destination);
  source.start(time);
  source.stop(end);
}

/** Seeded white noise, generated once and shared by every noise voice. */
function createNoiseBuffer(audioContext, rng) {
  const length = Math.round(config.synth.noiseBufferSeconds * audioContext.sampleRate);
  const buffer = audioContext.createBuffer(MONO, length, audioContext.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < length; index += 1) data[index] = rng() * NOISE_SCALE - NOISE_OFFSET;
  return buffer;
}

/**
 * Quasi-Shepard pad: `padOctaves` sines an octave apart, each sweeping up one octave per cycle
 * with a raised-sine gain that is 0 at both ends, so the wrap back down is silent and the pad
 * seems to rise forever. Scheduled one bar ahead at each bar start.
 */
function createShepardPad(audioContext, destination) {
  const { padOctaves, padCycleBars, padGain } = config.synth;
  const baseHz = midiToFrequency(rootMidi + SEMITONES_PER_OCTAVE * synth.padBaseOctave);
  const voices = [];
  let started = false;
  for (let octave = 0; octave < padOctaves; octave += 1) {
    const oscillator = audioContext.createOscillator();
    oscillator.type = 'triangle';
    const gain = audioContext.createGain();
    gain.gain.value = 0;
    oscillator.connect(gain);
    gain.connect(destination);
    voices.push({ oscillator, gain });
  }
  const frequencyAt = (phase) => baseHz * 2 ** (phase * padOctaves);
  const gainAt = (phase) => padGain * Math.sin(Math.PI * phase) ** 2;
  return function scheduleBar(bar, time) {
    if (!started) for (const voice of voices) voice.oscillator.start(time);
    started = true;
    for (let octave = 0; octave < padOctaves; octave += 1) {
      const voice = voices[octave];
      // Unwrapped end phase: gainAt is periodic, so a sweep across the wrap stays continuous.
      const phase = ((bar - 1) / padCycleBars + octave / padOctaves) % PHASE_CYCLE;
      const phaseEnd = phase + PHASE_CYCLE / padCycleBars;
      voice.oscillator.frequency.setValueAtTime(frequencyAt(phase), time);
      voice.oscillator.frequency.exponentialRampToValueAtTime(frequencyAt(phaseEnd), time + secondsPerBar);
      voice.gain.gain.setValueAtTime(gainAt(phase), time);
      voice.gain.gain.linearRampToValueAtTime(gainAt(phaseEnd), time + secondsPerBar);
    }
  };
}

/** Plays the drums of one step; the kick also ducks the bass and pad bus. */
function playDrums(audioContext, voice, events, time) {
  if (events.kick) {
    playKick(audioContext, voice.destination, time);
    voice.effects.duck(time);
  }
  if (events.hat) playNoiseHit(audioContext, voice, time, hatShape);
  if (events.perc) playNoiseHit(audioContext, voice, time, percShape);
}

/** Plays the pitched parts of one step: sub on the ducked bus, FM pluck and bell on the main bus. */
function playPitched(audioContext, voice, events, time) {
  if (events.subMidi !== NO_NOTE) playSub(audioContext, voice.effects.duckedInput, events.subMidi, time);
  if (events.arpMidi !== NO_NOTE) playFm(audioContext, voice.destination, events.arpMidi, time, pluckShape);
  if (events.bellMidi !== NO_NOTE) playFm(audioContext, voice.destination, events.bellMidi, time, bellShape);
}

/**
 * Creates the voices. Dropout bars need no voice of their own: the patterns already silence the
 * drums and sub there, and the riser fills the gap.
 * @param {BaseAudioContext} audioContext
 * @param {{ input: AudioNode, duckedInput: AudioNode, duck: (timeSeconds: number) => void }} effects
 *   Bus from createEffects.
 * @param {() => number} rng Seeded prng in [0, 1) for the noise buffer and hit offsets.
 * @returns {{ playStep: (bar: number, step16: number, timeSeconds: number) => { kick: boolean } }}
 *   playStep schedules every note of a step (bar 1-based, step16 0..15) at an audio time in
 *   seconds; it returns the step events (one reused object), so the caller can note kicks.
 */
export function createVoices(audioContext, effects, rng) {
  const voice = {
    effects,
    rng,
    destination: effects.input,
    noiseBuffer: createNoiseBuffer(audioContext, rng),
  };
  const events = {
    kick: false, hat: false, perc: false, subMidi: NO_NOTE, arpMidi: NO_NOTE, bellMidi: NO_NOTE,
    dropout: false, riser: false,
  };
  const schedulePadBar = createShepardPad(audioContext, effects.duckedInput);
  return {
    playStep(bar, step16, timeSeconds) {
      writeStepEvents(bar, step16, events);
      if (step16 === 0) schedulePadBar(bar, timeSeconds);
      if (events.riser) playRiser(audioContext, voice, timeSeconds);
      playDrums(audioContext, voice, events, timeSeconds);
      playPitched(audioContext, voice, events, timeSeconds);
      return events;
    },
  };
}
