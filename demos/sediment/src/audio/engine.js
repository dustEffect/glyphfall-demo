// Web Audio engine: lookahead sequencer (25 ms timer, 100 ms
// window) scheduled on audioContext.currentTime, synthesized
// instruments only. The visual timeline derives from the same
// clock in app.js. Features are written in place into the shared
// AudioFeatures object.

import { midiToFrequency, chordForBar, bassNoteForBar, arpNote, bjorklund, swingDelay } from '../core/music.js';
import { actAtBar } from '../core/timeline.js';
import { BAND_DEFINITIONS, bandBinRange, bandRms, normalizeBands } from '../core/bands.js';
import { BPM, SWING, ACTS, BARS_PER_CHORD, SEED } from '../config.js';
import { mulberry32 } from '../core/prng.js';

const audioRng = mulberry32(SEED + 77);

const STEP_SECONDS = 60 / BPM / 4;
const HAT_PATTERN = bjorklund(6, 16);
const CLAP_PATTERN = bjorklund(2, 16);

function createImpulseResponse(context, seconds, decay) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(2, Math.floor(rate * seconds), rate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = (audioRng() * 2 - 1) * Math.pow(1 - i / data.length, decay);
    }
  }
  return buffer;
}

export class AudioEngine {
  constructor(features, onStep) {
    this.features = features;
    this.onStep = onStep;
    this.peaks = [0, 0, 0];
    this.rawBands = [0, 0, 0];
    this.normalizedBands = [0, 0, 0];
    this.started = false;
  }

  start() {
    if (this.started) return;
    this.context = new AudioContext();
    this.masterGain = this.context.createGain();
    this.masterGain.gain.value = 0.8;
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;
    this.masterGain.connect(this.analyser);
    this.analyser.connect(this.context.destination);
    this.bassGain = this.context.createGain();
    this.padGain = this.context.createGain();
    this.bassGain.connect(this.masterGain);
    this.padGain.connect(this.masterGain);
    this.reverb = this.context.createConvolver();
    this.reverb.buffer = createImpulseResponse(this.context, 2.5, 2.6);
    this.reverb.connect(this.masterGain);
    this.delay = this.context.createDelay(1);
    this.delay.delayTime.value = STEP_SECONDS * 3;
    const feedback = this.context.createGain();
    feedback.gain.value = 0.35;
    const delayFilter = this.context.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 2200;
    this.delay.connect(delayFilter);
    delayFilter.connect(feedback);
    feedback.connect(this.delay);
    this.delay.connect(this.masterGain);
    this.delaySend = this.context.createGain();
    this.delaySend.gain.value = 0.4;
    this.delaySend.connect(this.delay);
    this.noiseBuffer = this.context.createBuffer(1, this.context.sampleRate * 2, this.context.sampleRate);
    const noiseData = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseData.length; i += 1) noiseData[i] = audioRng() * 2 - 1;
    this.frequencyData = new Uint8Array(this.analyser.fftSize);
    this.startTime = this.context.currentTime + 0.1;
    this.nextStep = 0;
    this.nextNoteTime = this.startTime;
    this.started = true;
    this.timer = setInterval(() => this.scheduleAhead(), 25);
    this.scheduleAhead();
  }

  songPosition() {
    return this.started ? this.context.currentTime - this.startTime : 0;
  }

  scheduleAhead() {
    while (this.nextNoteTime < this.context.currentTime + 0.1) {
      this.scheduleStep(this.nextStep, this.nextNoteTime);
      this.nextNoteTime += STEP_SECONDS;
      this.nextStep += 1;
    }
  }

  scheduleStep(step, time) {
    const bar = Math.floor(step / 64) + 1;
    const beat = Math.floor((step % 64) / 16) + 1;
    const step16 = step % 16;
    const delayed = time + swingDelay(step16, SWING, STEP_SECONDS * 4);
    const act = actAtBar(ACTS, bar).id;
    this.onStep(bar, beat, step16, delayed);
    if (step16 % 4 === 0) this.kick(delayed, act === 'nave' ? 0.6 : 1);
    if (step16 === 0 || step16 === 8) this.sub(delayed, bassNoteForBar(bar, BARS_PER_CHORD) - 12);
    if (act !== 'nave' && [0, 3, 6, 10, 12].includes(step16)) this.acidBass(delayed, bassNoteForBar(bar, BARS_PER_CHORD) + 24);
    if (act !== 'core' && HAT_PATTERN[step16]) this.hat(delayed, step16 === 14);
    if (act !== 'nave' && act !== 'core' && CLAP_PATTERN[step16]) this.clap(delayed);
    if (step % 64 === 0) this.pad(delayed, chordForBar(bar, BARS_PER_CHORD).notes, bar === 64 ? 8 : STEP_SECONDS * 32);
    if (act !== 'core' || step16 % 2 === 0) this.arp(delayed, arpNote(step16, bar, BARS_PER_CHORD));
    if (bar === 33 && step % 64 === 0) this.riser(delayed, STEP_SECONDS * 32);
  }

  duck(time) {
    for (const gainNode of [this.bassGain, this.padGain]) {
      gainNode.gain.cancelScheduledValues(time);
      gainNode.gain.setTargetAtTime(0.3, time, 0.01);
      gainNode.gain.setTargetAtTime(1, time + 0.15, 0.12);
    }
  }

  kick(time, gainScale) {
    this.duck(time);
    const oscillator = this.context.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(150, time);
    oscillator.frequency.exponentialRampToValueAtTime(45, time + 0.12);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(gainScale, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.25);
    oscillator.connect(gain);
    gain.connect(this.masterGain);
    oscillator.start(time);
    oscillator.stop(time + 0.3);
    const click = this.context.createBufferSource();
    click.buffer = this.noiseBuffer;
    const filter = this.context.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 3000;
    const clickGain = this.context.createGain();
    clickGain.gain.setValueAtTime(0.3, time);
    clickGain.gain.exponentialRampToValueAtTime(0.001, time + 0.03);
    click.connect(filter);
    filter.connect(clickGain);
    clickGain.connect(this.masterGain);
    click.start(time);
    click.stop(time + 0.05);
  }

  sub(time, note) {
    const oscillator = this.context.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.value = midiToFrequency(note);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.5, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.4);
    oscillator.connect(gain);
    gain.connect(this.masterGain);
    oscillator.start(time);
    oscillator.stop(time + 0.45);
  }

  acidBass(time, note) {
    const oscillator = this.context.createOscillator();
    oscillator.type = 'sawtooth';
    oscillator.frequency.value = midiToFrequency(note);
    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 12;
    filter.frequency.setValueAtTime(200, time);
    filter.frequency.exponentialRampToValueAtTime(1800, time + 0.08);
    filter.frequency.exponentialRampToValueAtTime(200, time + 0.3);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.35, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.32);
    oscillator.connect(filter);
    filter.connect(gain);
    gain.connect(this.bassGain);
    oscillator.start(time);
    oscillator.stop(time + 0.35);
  }

  hat(time, open) {
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = this.context.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 8000;
    const gain = this.context.createGain();
    const duration = open ? 0.3 : 0.05;
    gain.gain.setValueAtTime(0.25, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    source.start(time, audioRng() * 0.5);
    source.stop(time + duration + 0.05);
  }

  clap(time) {
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1200;
    filter.Q.value = 1.2;
    const gain = this.context.createGain();
    for (let burst = 0; burst < 3; burst += 1) {
      gain.gain.setValueAtTime(0.4, time + burst * 0.011);
      gain.gain.exponentialRampToValueAtTime(0.001, time + burst * 0.011 + 0.01);
    }
    gain.gain.setValueAtTime(0.4, time + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.35);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    gain.connect(this.reverb);
    source.start(time, audioRng() * 0.5);
    source.stop(time + 0.4);
  }

  pad(time, notes, duration) {
    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.connect(this.padGain);
    const lfo = this.context.createOscillator();
    lfo.frequency.value = 0.1;
    const lfoGain = this.context.createGain();
    lfoGain.gain.value = 350;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start(time);
    lfo.stop(time + duration + 0.5);
    for (const note of notes) {
      for (const detune of [-6, 0, 6]) {
        const oscillator = this.context.createOscillator();
        oscillator.type = 'sawtooth';
        oscillator.frequency.value = midiToFrequency(note);
        oscillator.detune.value = detune;
        const gain = this.context.createGain();
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(0.06, time + 0.5);
        gain.gain.setValueAtTime(0.06, time + duration - 0.5);
        gain.gain.linearRampToValueAtTime(0, time + duration);
        oscillator.connect(gain);
        gain.connect(filter);
        oscillator.start(time);
        oscillator.stop(time + duration + 0.1);
      }
    }
  }

  arp(time, note) {
    const oscillator = this.context.createOscillator();
    oscillator.type = 'triangle';
    oscillator.frequency.value = midiToFrequency(note);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.18, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
    oscillator.connect(gain);
    gain.connect(this.masterGain);
    gain.connect(this.delaySend);
    oscillator.start(time);
    oscillator.stop(time + 0.18);
  }

  riser(time, duration) {
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(200, time);
    filter.frequency.exponentialRampToValueAtTime(6000, time + duration);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(0.35, time + duration * 0.8);
    gain.gain.linearRampToValueAtTime(0, time + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    source.start(time);
    source.stop(time + duration + 0.1);
  }

  updateBands() {
    if (!this.started) return;
    this.analyser.getByteFrequencyData(this.frequencyData);
    for (let i = 0; i < BAND_DEFINITIONS.length; i += 1) {
      const [start, end] = bandBinRange(this.analyser.fftSize, this.context.sampleRate, BAND_DEFINITIONS[i].minimumHz, BAND_DEFINITIONS[i].maximumHz);
      this.rawBands[i] = bandRms(this.frequencyData, start, end);
    }
    normalizeBands(this.rawBands, this.peaks, 0.995, this.normalizedBands);
    this.features.low = this.normalizedBands[0];
    this.features.mid = this.normalizedBands[1];
    this.features.high = this.normalizedBands[2];
  }
}
