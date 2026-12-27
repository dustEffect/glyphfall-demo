// Gesture-started synthesized composition, audio-clock timeline and band output.

import { createBandAnalyzer, mapFrequencyBands } from "./bands.js";
import { createAudioStepDispatcher, createLookaheadSequencer, createSeededRandom, midiFrequency } from "./sequencer.js";

const BPM = 120, TOTAL_BARS = 60;
/**
 * Create an engine whose AudioContext is constructed only by the explicit
 * user-gesture `start()` call; all timeline values are in seconds or bars.
 * @param {object} options AudioContext class, seed, swing and step callback.
 * @returns {object} Start, update, stop, dispose, features and timeline controls.
 */
export function createAudioEngine({
  AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext,
  seed = 0x474C5950,
  onStep = () => {},
  swing = 0,
} = {}) {
  const features = { low: 0, mid: 0, high: 0, kick: 0, bar: 0, beat: 0, step: 0 };
  const position = { time: 0, bar: 0, beat: 0, step16: 0 };
  const bandOptions = { sampleRate: 0, fftSize: 0, peaks: null, deltaSeconds: 0 };
  const random = createSeededRandom(seed);
  const resources = new Set();
  let context = null;
  let sequencer = null;
  let starting = null;
  let analysis = null;
  let bus = null, dryBus = null;
  let lowGain = null;
  let padGains = [];
  let padOscillators = [];
  let kickTime = -Infinity;
  let disposed = false;

  function keep(node) {
    resources.add(node);
    return node;
  }

  function buildGraph() {
    const master = keep(context.createGain());
    analysis = createBandAnalyzer(context);
    keep(analysis.analyser);
    const convolver = keep(context.createConvolver()), delay = keep(context.createDelay(1));
    const feedback = keep(context.createGain()), feedbackFilter = keep(context.createBiquadFilter());
    bus = keep(context.createGain());
    dryBus = keep(context.createGain());
    lowGain = keep(context.createGain());
    lowGain.gain.value = 0.85;
    master.gain.value = 0.75;
    feedback.gain.value = 0.28;
    feedbackFilter.type = "lowpass";
    feedbackFilter.frequency.value = 3200;
    delay.delayTime.value = 0.375;
    bus.connect(master);
    dryBus.connect(master);
    lowGain.connect(bus);
    bus.connect(convolver);
    convolver.connect(master);
    bus.connect(delay);
    delay.connect(master);
    delay.connect(feedbackFilter);
    feedbackFilter.connect(feedback);
    feedback.connect(delay);
    master.connect(analysis.analyser);
    analysis.analyser.connect(context.destination);

    const length = context.sampleRate * 2;
    const impulse = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
      const samples = impulse.getChannelData(channel);
      for (let index = 0; index < length; index += 1) {
        samples[index] = (random() * 2 - 1) * (1 - index / length) ** 2.4;
      }
    }
    convolver.buffer = impulse;
  }
  function cleanVoice(source, nodes) {
    source.onended = () => {
      for (const node of nodes) {
        resources.delete(node);
        try { node.disconnect(); } catch {}
      }
    };
  }

  function envelope(gain, start, peak, duration, release = 0.08) {
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration + release);
  }

  function tone({ time, frequency, duration, wave = "sine", volume = 0.1, destination = bus }) {
    const oscillator = keep(context.createOscillator());
    const gain = keep(context.createGain());
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, time);
    envelope(gain, time, volume, duration);
    oscillator.connect(gain);
    gain.connect(destination);
    cleanVoice(oscillator, [oscillator, gain]);
    oscillator.start(time); oscillator.stop(time + duration + 0.1);
  }

  function kick(time) {
    const oscillator = keep(context.createOscillator());
    const gain = keep(context.createGain());
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(145, time);
    oscillator.frequency.exponentialRampToValueAtTime(43, time + 0.13);
    envelope(gain, time, 0.8, 0.11, 0.09);
    oscillator.connect(gain);
    gain.connect(dryBus);
    cleanVoice(oscillator, [oscillator, gain]);
    oscillator.start(time); oscillator.stop(time + 0.25);
    kickTime = time;
    for (const target of [lowGain, ...padGains]) {
      target.gain.cancelScheduledValues(time);
      target.gain.setTargetAtTime(0.32, time, 0.012);
      target.gain.setTargetAtTime(0.85, time + 0.16, 0.12);
    }
  }
  function fmPluck(time, frequency, volume = 0.045) {
    const carrier = keep(context.createOscillator());
    const modulator = keep(context.createOscillator());
    const modulation = keep(context.createGain());
    const output = keep(context.createGain());
    carrier.type = "sine";
    modulator.type = "sine";
    carrier.frequency.setValueAtTime(frequency, time);
    modulator.frequency.setValueAtTime(frequency * 3.5, time);
    modulation.gain.setValueAtTime(frequency * 2.2, time);
    modulation.gain.exponentialRampToValueAtTime(frequency * 0.05, time + 0.28);
    envelope(output, time, volume, 0.22, 0.18);
    modulator.connect(modulation);
    modulation.connect(carrier.frequency);
    carrier.connect(output);
    output.connect(bus);
    cleanVoice(carrier, [carrier, modulator, modulation, output]);
    carrier.start(time); modulator.start(time);
    carrier.stop(time + 0.5); modulator.stop(time + 0.5);
  }

  function noiseHit(time, duration, volume, frequency) {
    const length = Math.ceil(context.sampleRate * duration);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < length; index += 1) samples[index] = random() * 2 - 1;
    const source = keep(context.createBufferSource());
    const filter = keep(context.createBiquadFilter());
    const gain = keep(context.createGain());
    source.buffer = buffer;
    filter.type = "highpass";
    filter.frequency.setValueAtTime(frequency, time);
    envelope(gain, time, volume, duration * 0.45, duration * 0.45);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    cleanVoice(source, [source, filter, gain]);
    source.start(time); source.stop(time + duration);
  }

  function startPad(time) {
    padOscillators = [];
    padGains = [0.06, 0.08, 0.055].map((volume, index) => {
      const oscillator = keep(context.createOscillator());
      const gain = keep(context.createGain());
      oscillator.type = "sine";
      oscillator.frequency.value = 55 * 2 ** index;
      gain.gain.value = volume;
      oscillator.connect(gain);
      gain.connect(bus);
      oscillator.start(time);
      padOscillators.push(oscillator);
      return gain;
    });
  }

  function crossfadePad(bar, time) {
    const phase = (bar % 12) / 12 * Math.PI * 2;
    for (let index = 0; index < padGains.length; index += 1) {
      const level = 0.035 + 0.055 * (0.5 + 0.5 * Math.sin(phase - index * 2.1));
      padGains[index].gain.setTargetAtTime(level, time, 0.45);
      padOscillators[index].frequency.setTargetAtTime(55 * 2 ** (index + (bar % 12) / 12), time, 0.45);
    }
  }

  function riser(time) {
    const duration = 2;
    const length = Math.ceil(context.sampleRate * duration);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < length; index += 1) {
      samples[index] = (random() * 2 - 1) * (index / length) ** 0.65;
    }
    const source = keep(context.createBufferSource());
    const filter = keep(context.createBiquadFilter());
    const gain = keep(context.createGain());
    source.buffer = buffer;
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(250, time);
    filter.frequency.exponentialRampToValueAtTime(9000, time + duration);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.14, time + duration * 0.85);
    gain.gain.linearRampToValueAtTime(0.001, time + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    cleanVoice(source, [source, filter, gain]);
    source.start(time); source.stop(time + duration);
  }

  const dispatchStep = createAudioStepDispatcher({
    random,
    layers: {
      pad: crossfadePad,
      riser,
      kick,
      sub: (time) => {
        tone({ time, frequency: midiFrequency(33), duration: 0.32, volume: 0.11, destination: lowGain });
      },
      hat: (time) => noiseHit(time, 0.035, 0.025, 6500),
      percussion: (time) => noiseHit(time, 0.11, 0.055, 1800),
      arp: (time, note) => fmPluck(time, midiFrequency(note), 0.035),
      fm: (time, note) => fmPluck(time, midiFrequency(note), 0.025),
      drop: (time) => fmPluck(time, midiFrequency(45), 0.065),
    },
  });

  function start() {
    if (disposed) throw new Error("Audio engine has been disposed");
    if (sequencer) return Promise.resolve(sequencer.getPosition());
    if (starting) return starting;
    if (!AudioContextClass) {
      return Promise.reject(new Error("Web Audio is not available in this browser"));
    }
    try {
      context = new AudioContextClass();
      buildGraph();
      startPad(context.currentTime);
    } catch (error) {
      return stop().catch(() => {}).then(() => { throw error; });
    }
    starting = (async () => {
      await context.resume();
      sequencer = createLookaheadSequencer({
        context,
        bpm: BPM,
        totalBars: TOTAL_BARS,
        swing,
        onStep,
        scheduleStep: (time, step) => dispatchStep(step.bar, step.beat, step.step16, time),
      });
      sequencer.start();
      return sequencer.getPosition();
    })().catch(async (error) => {
      starting = null;
      try { await stop(); } catch {}
      throw error;
    });
    return starting;
  }

  function update(deltaSeconds = 1 / 60) {
    if (!context || !analysis) return features;
    analysis.analyser.getByteFrequencyData(analysis.spectrum);
    bandOptions.sampleRate = context.sampleRate;
    bandOptions.fftSize = analysis.analyser.fftSize;
    bandOptions.peaks = analysis.peaks;
    bandOptions.deltaSeconds = deltaSeconds;
    mapFrequencyBands(analysis.spectrum, bandOptions, features);
    const kickElapsed = context.currentTime - kickTime;
    features.kick = kickElapsed < 0 ? 0 : Math.exp(-kickElapsed / 0.25);
    if (sequencer) {
      sequencer.getPosition(position);
      features.bar = position.bar;
      features.beat = position.beat;
      features.step = position.step16;
    }
    return features;
  }

  async function stop() {
    if (starting) await starting.catch(() => {});
    sequencer?.stop();
    sequencer = null;
    for (const resource of resources) {
      try {
        if (typeof resource.stop === "function") resource.stop();
        if (typeof resource.disconnect === "function") resource.disconnect();
      } catch {}
    }
    resources.clear();
    padGains = [];
    padOscillators = [];
    if (context && context.state !== "closed") await context.close();
    context = null;
    analysis = null;
    position.time = position.bar = position.beat = position.step16 = 0;
    starting = null;
  }

  return {
    features,
    start,
    update,
    stop,
    dispose: async () => { disposed = true; await stop(); },
    getPosition: () => sequencer?.getPosition(position) ?? position,
  };
}
