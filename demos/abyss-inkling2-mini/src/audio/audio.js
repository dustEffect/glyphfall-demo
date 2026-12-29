// Audio engine: synthesized soundtrack for ABYSS. Sequencer with lookahead
// (25 ms timer, 100 ms horizon), Web Audio only, F# Phrygian.
// Owns the shared AudioFeatures object; scenes never see this module.
import { BPM } from "../config.js";
import { barPattern, midiToHz } from "../core/scales.js";
const STEP = 60 / BPM / 4; // 16th note, seconds

export class AudioEngine {
  /**
   * @param {object} config (from config.js) audio section
   * @param {object} features shared AudioFeatures (from features.js)
   * @param {object} callbacks { onStep(bar, beat, step16) }
   */
  constructor(config, features, callbacks = {}, rng) {
    this.config = config.audio ?? config;
    this.features = features;
    this.rng = rng;
    this.onStep = callbacks.onStep ?? (() => {});
    this.ctx = null;
    this.sources = [];
    this.timer = null;
    this.nextNoteTime = 0;
    this.stepIndex = 0; // global 16th step
    this.running = false;
    this.bar = 1;
    this.kickEnvelope = 0;
    this.pulses = [];
  }

  // Build the context and voices.
  async start() {
    if (this.ctx) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    master.connect(comp);
    comp.connect(ctx.destination);
    this.master = master;
    // dry bus: what the analyser and the beat-driven visuals listen to,
    // before the reverb/delay wash is folded back in
    this.dry = ctx.createGain();
    this.dry.connect(master);

    // analyser (bands)
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = this.config.analyserFftSize ?? 2048;
    this.analyser.smoothingTimeConstant = this.config.analyserSmoothing ?? 0.8;
    this.dry.connect(this.analyser);

    // reverb
    this.reverb = ctx.createConvolver();
    this.reverb.normalize = true;
    this.reverb.buffer = this.makeImpulse(this.config.reverbSeconds ?? 2.5);
    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.value = 0.2;
    // sends come from the dry bus: returning into master would feed the fx
    // input again (master -> fx -> master loop gain > 1 -> runaway noise)
    this.dry.connect(this.reverbGain);
    this.reverbGain.connect(this.reverb);
    this.reverb.connect(master);

    // delay with low-pass in feedback
    this.delay = ctx.createDelay(1.0);
    // dotted eighth at this BPM: echoes land on the grid, not 350 ms off it
    this.delay.delayTime.value = STEP * 3;
    this.delayFilter = ctx.createBiquadFilter();
    this.delayFilter.type = "lowpass";
    this.delayFilter.frequency.value = 2400;
    this.delayFeedback = ctx.createGain();
    this.delayFeedback.gain.value = this.config.delayFeedback ?? 0.35;
    this.dry.connect(this.delay);
    this.delay.connect(this.delayFilter);
    this.delayFilter.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delay);
    this.delay.connect(master);

    // voices group (for sidechain ducking)
    this.bassDuck = ctx.createGain();
    this.padDuck = ctx.createGain();
    this.bassDuck.gain.value = 1;
    this.padDuck.gain.value = 1;
    this.bassDuck.connect(this.dry);
    this.padDuck.connect(this.dry);

    // (per-note voices are created in kickAt/bassNote/padNote; the duck
    // groups above are their targets)

    this.running = true;
    this.bar = 1;
    this.stepIndex = 0;
    this.nextNoteTime = ctx.currentTime + 0.08;
    this.kickEnvelope = 0;
    this.pulses = [];
    this.timer = setInterval(() => this.schedule(), this.config.lookaheadMs ?? 25);
  }

  // Generate a synthetic stereo reverb impulse (noise * exponential decay).
  // @returns {AudioBuffer}
  makeImpulse(seconds) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const buffer = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const noise = this.rng() * 2 - 1;
        data[i] = noise * Math.pow(1 - t, 2.2);
      }
    }
    return buffer;
  }

  // The 16th-step scheduler. onStep fires exactly when a note starts.
  schedule() {
    if (!this.running) return;
    const ahead = this.ctx.currentTime + (this.config.horizonMs ?? 100) / 1000;
    while (this.nextNoteTime < ahead) {
      this.scheduleStep(this.stepIndex, this.nextNoteTime);
      this.nextNoteTime += STEP;
      this.stepIndex++;
    }
  }

  scheduleStep(globalStep, time) {
    const bar = Math.floor(globalStep / 16) + 1;
    const step16 = globalStep % 16;
    const pattern = barPattern(Math.max(0, bar - 1));
    const hit = pattern[step16];
    const isDrop = [15, 33, 53].includes(bar);
    // kick on quarter beats (and every 16th at drops)
    const isKick = step16 % 4 === 0 || (isDrop && step16 % 2 === 0);
    if (isKick) {
      this.kickAt(time, isDrop ? 1.0 : 0.7);
      // the visual pulse fires when the kick sounds (update pops this queue)
      this.pulses.push(time);
    }
    // wet percussion "molhada": filtered noise on off-beats
    if (isDrop && step16 % 2 === 1) this.wetTick(time, 0.5);
    // bass: follow pattern note root
    if (hit && hit.note !== null && step16 % 4 === 0) {
      const midi = hit.note - 24; // two octaves down for bass
      this.bassNote(time, midiToHz(midi), isDrop ? 0.85 : 0.6);
    }
    // pad: chord during act transitions
    if (step16 === 0) this.padNote(time, bar);
    this.bar = bar;
    this.onStep(bar, Math.floor(step16 / 4), step16);
  }

  kickAt(time, velocity) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(120, time);
    osc.frequency.exponentialRampToValueAtTime(38, time + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(velocity, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + (this.config.kickDecay ?? 0.25));
    osc.connect(g);
    g.connect(this.dry);
    // sidechain ducking: duck bass + pad
    [this.bassDuck, this.padDuck].forEach((duck) => {
      const t0 = time;
      const v = duck.gain;
      v.cancelScheduledValues(t0);
      v.setValueAtTime(1, t0);
      v.setValueAtTime(0.35, t0 + 0.03);
      v.linearRampToValueAtTime(1, t0 + 0.3);
    });
    osc.start(time);
    osc.stop(time + 0.3);
  }

  wetTick(time, velocity) {
    const ctx = this.ctx;
    const noiseBuf = this.noiseBuffer ?? (this.noiseBuffer = this.makeNoiseBuffer());
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = 2400; bp.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(velocity, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.32);
    src.connect(bp); bp.connect(g); g.connect(this.reverbGain);
    g.connect(this.dry);
    src.start(time);
    src.stop(time + 0.4);
  }

  bassNote(time, freq, velocity) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator(); osc.type = "sine"; osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(velocity, time + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.55);
    osc.connect(g); g.connect(this.bassDuck);
    osc.start(time); osc.stop(time + 0.6);
  }

  padNote(time, bar) {
    const ctx = this.ctx;
    const root = midiToHz(54); // F#3
    const accent = [15, 33, 53].includes(bar);
    const gain = accent ? 0.28 : 0.18;
    [0, 7].forEach((semis, i) => {
      const osc = ctx.createOscillator(); osc.type = "sawtooth";
      osc.frequency.value = root * Math.pow(2, semis / 12) * (1 + (i ? 0.003 : -0.003));
      const filt = ctx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.value = 700;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, time);
      g.gain.linearRampToValueAtTime(gain, time + 0.9);
      g.gain.linearRampToValueAtTime(0, time + 4.5);
      osc.connect(filt); filt.connect(g); g.connect(this.padDuck);
      osc.start(time); osc.stop(time + 4.6);
    });
  }

  makeNoiseBuffer() {
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * 0.5);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = this.rng() * 2 - 1;
    return buf;
  }

  // Kick pulses fire at their audible time: the scheduler runs up to 100 ms
  // ahead, so setting the envelope at schedule time made the visual beat lead
  // the audio by up to a sixteenth.
  firePulses() {
    const now = this.ctx ? this.ctx.currentTime : 0;
    while (this.pulses.length && this.pulses[0] <= now) {
      this.kickEnvelope = 1.0;
      this.pulses.shift();
    }
  }

  // Called once per frame: decays the kick envelope and mirrors bands.
  update(dt) {
    this.firePulses();
    this.kickEnvelope *= Math.pow(0.02, dt / (this.config.kickDecay ?? 0.25));
    this.features.kick = this.kickEnvelope;
    // band analysis
    if (this.analyser) {
      const n = this.analyser.fftSize;
      this.analyser.getFloatFrequencyData(this._freqBuf ?? (this._freqBuf = new Float32Array(n / 2)));
      const freqs = this._freqs ?? (this._freqs = new Array(n / 2));
      for (let i = 0; i < n / 2; i++) freqs[i] = (i / (n / 2)) * this.ctx.sampleRate;
      const [lo, hi] = this.config.lowBandRange ?? [20, 150];
      const [midLo, midHi] = this.config.midBandRange ?? [150, 2000];
      const [hiLo, hiHi] = this.config.highBandRange ?? [2000, 12000];
      let low = 0, mid = 0, high = 0, nl = 0, nm = 0, nh = 0;
      for (let i = 0; i < n / 2; i++) {
        const f = freqs[i];
        // silent analyser bins are -Infinity; clamp so they cannot poison
        // the band sums with Infinity (which later became NaN and blacked out
        // every shader that reads uBands)
        const v = Math.max(0, this._freqBuf[i] + 120); // dB -> 0..1
        if (f >= lo && f < hi) { low += v; nl++; }
        else if (f >= midLo && f < midHi) { mid += v; nm++; }
        else if (f >= hiLo && f < hiHi) { high += v; nh++; }
      }
      // full-scale dB range is 120 wide (-120..0); /60 pegged every band at
      // 1.0 with real audio and flattened the music->visual coupling
      const norm = (sum, count) => count ? Math.min(1, sum / count / 120) : 0;
      const lowV = norm(low, nl), midV = norm(mid, nm), highV = norm(high, nh);
      // raw bands: the old peak-hold divided each band by its own running
      // peak, pinning every band at 1.0 so the scenes had no musical dynamics
      this.features.low = Math.min(1, Math.max(0, lowV));
      this.features.mid = Math.min(1, Math.max(0, midV));
      this.features.high = Math.min(1, Math.max(0, highV));
    }
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.ctx) this.ctx.close().catch(() => {});
    this.ctx = null;
  }
}
