// Synth voices, all synthesized (no samples): sub, pad, wet percussion,
// hi-hat, drop kick/impact and act-4 drone/noise; seeded, deterministic.

import { CONFIG } from '../core/config.js';
import { createRng } from '../core/prng.js';
import { ROOT_NOTE, PAD_CHORD_OFFSETS, noteToMidi, midiToFrequency } from '../core/music.js';

// Per-voice shaping constants (named, not inline magic numbers).
const KICK_DECAY = 0.3;
const IMPACT_DECAY = 0.45;
const SUB_DECAY = 0.32;
const PAD_ATTACK = 0.5;
const PAD_FILTER_HZ = 900;
const PAD_OCTAVE = 24; // pads voice two octaves above the sub root
const PERC_BAND_HZ = 800;
const PERC_DECAY = 0.28;
const HAT_HZ = 7000;
const HAT_DECAY = 0.05;
const NOISE_HZ = 1200;
const NOISE_DECAY = 0.4;

/**
 * Creates the voice kit bound to a context and the fx/master destinations.
 * @param {AudioContext} ctx The audio context.
 * @param {object} destinations {master, reverbSend, delaySend, bassGain,
 *   padGain} nodes voices route into.
 * @returns {object} Trigger functions: kick, impact, sub, pad, perc, hat,
 *   drone, noise. Each takes (time, velocity[, note]) in audioContext time.
 */
export function createVoices(ctx, destinations) {
  // One seeded noise buffer shared by every noise voice; a seeded rng picks
  // playback offsets so repeats vary but stay deterministic.
  const noiseBuffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  const noiseRng = createRng((CONFIG.seed ^ 0x51a7) >>> 0);
  for (let i = 0; i < noiseData.length; i += 1) noiseData[i] = noiseRng() * 2 - 1;

  const noiseOffset = (duration) =>
    noiseRng() * Math.max(0, noiseBuffer.duration - duration - 0.01);

  // Percussive amplitude helper: hit at velocity, exponential decay to ~0.
  const decayTo = (param, time, velocity, decay) => {
    param.setValueAtTime(velocity, time);
    param.exponentialRampToValueAtTime(0.001, time + decay);
  };

  /** Drop kick: sine with a fast pitch drop into the master. */
  function kick(time, velocity) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, time);
    osc.frequency.exponentialRampToValueAtTime(45, time + 0.12);
    decayTo(gain.gain, time, velocity, KICK_DECAY);
    osc.connect(gain);
    gain.connect(destinations.master);
    osc.start(time);
    osc.stop(time + KICK_DECAY + 0.05);
  }

  /** Drop impact: noise burst swept down through a lowpass, wet tail. */
  function impact(time, velocity) {
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = noiseBuffer;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, time);
    filter.frequency.exponentialRampToValueAtTime(180, time + IMPACT_DECAY);
    decayTo(gain.gain, time, velocity * 0.8, IMPACT_DECAY);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(destinations.master);
    gain.connect(destinations.reverbSend);
    source.start(time, noiseOffset(IMPACT_DECAY));
    source.stop(time + IMPACT_DECAY + 0.05);
  }

  /** Sub bass: triangle on the root, ducked through the sidechain bass gain. */
  function sub(time, velocity, note) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = midiToFrequency(note);
    decayTo(gain.gain, time, velocity, SUB_DECAY);
    osc.connect(gain);
    gain.connect(destinations.bassGain);
    osc.start(time);
    osc.stop(time + SUB_DECAY + 0.05);
  }

  /** Pad: detuned saws through a lowpass, slow attack, phrygian chord. */
  function pad(time, velocity) {
    const rootMidi = noteToMidi(ROOT_NOTE) + PAD_OCTAVE;
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.value = PAD_FILTER_HZ;
    const peak = velocity * 0.6;
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(peak, time + PAD_ATTACK);
    gain.gain.setTargetAtTime(0.0001, time + PAD_ATTACK + 0.3, 0.6);
    filter.connect(gain);
    gain.connect(destinations.padGain);
    const stopAt = time + CONFIG.barSeconds * 1.5;
    for (const offset of PAD_CHORD_OFFSETS) {
      const frequency = midiToFrequency(rootMidi + offset);
      for (const detune of [-7, 7]) { // detuned pair per chord tone
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = frequency;
        osc.detune.value = detune;
        osc.connect(filter);
        osc.start(time);
        osc.stop(stopAt);
      }
    }
  }

  /** Wet percussion: noise burst through a bandpass with a long reverb send. */
  function perc(time, velocity) {
    const source = ctx.createBufferSource();
    const bandpass = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = noiseBuffer;
    bandpass.type = 'bandpass';
    bandpass.frequency.value = PERC_BAND_HZ;
    bandpass.Q.value = 1.1;
    decayTo(gain.gain, time, velocity, PERC_DECAY);
    source.connect(bandpass);
    bandpass.connect(gain);
    gain.connect(destinations.master);
    gain.connect(destinations.reverbSend); // the "percussao molhada" wetness

    gain.connect(destinations.delaySend); // a touch of delay echo on the wet perc
    source.start(time, noiseOffset(PERC_DECAY));
    source.stop(time + PERC_DECAY + 0.05);
  }

  /** Hi-hat: very short highpassed noise tick (jellyfish sync source). */
  function hat(time, velocity) {
    const source = ctx.createBufferSource();
    const highpass = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = noiseBuffer;
    highpass.type = 'highpass';
    highpass.frequency.value = HAT_HZ;
    decayTo(gain.gain, time, velocity, HAT_DECAY);
    source.connect(highpass);
    highpass.connect(gain);
    gain.connect(destinations.master);
    source.start(time, noiseOffset(HAT_DECAY));
    source.stop(time + HAT_DECAY + 0.02);
  }

  /** Sub drone: sustained root tone holding the bar (act 4 vent bed). */
  function drone(time, velocity, note) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const duration = CONFIG.barSeconds;
    osc.type = 'sine';
    osc.frequency.value = midiToFrequency(note);
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(velocity, time + 0.3);
    gain.gain.setTargetAtTime(0.0001, time + duration - 0.15, 0.3);
    osc.connect(gain);
    gain.connect(destinations.bassGain);
    osc.start(time);
    osc.stop(time + duration + 0.6);
  }

  /** Noise plume: dark lowpassed noise texture for the vent (act 4). */
  function noise(time, velocity) {
    const source = ctx.createBufferSource();
    const lowpass = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = noiseBuffer;
    lowpass.type = 'lowpass';
    lowpass.frequency.value = NOISE_HZ;
    decayTo(gain.gain, time, velocity, NOISE_DECAY);
    source.connect(lowpass);
    lowpass.connect(gain);
    gain.connect(destinations.master);
    gain.connect(destinations.reverbSend);
    source.start(time, noiseOffset(NOISE_DECAY));
    source.stop(time + NOISE_DECAY + 0.05);
  }

  return { kick, impact, sub, pad, perc, hat, drone, noise };
}