// Composition root (C:48, C:53): creates every dependency once, injects it and starts the demo.
// ?t / ?act start silent at once; otherwise the Start click starts audio and timeline together.
import { config } from './core/config.js';
import { createRng } from './core/prng.js';
import { acts } from './core/timeline.js';
import { buildAssets } from './gfx/assets.js';
import { createResourceRegistry } from './gfx/resources.js';
import { createGrayScottGpu } from './gfx/grayScottGpu.js';
import { createPostChain } from './gfx/post.js';
import { createTransitionMixer } from './gfx/transitions.js';
import { createEffects } from './audio/effects.js';
import { createVoices } from './audio/voices.js';
import { createAnalyser } from './audio/analyser.js';
import { createSequencer } from './audio/sequencer.js';
import { createAudioClock, createDirector, createSilentClock, parseLaunchOptions } from './app/director.js';
import { createSceneManager } from './app/sceneManager.js';
import { sceneFactories } from './app/sceneRegistry.js';
import { createFrameYield, createLoadingScreen } from './app/loading.js';
import { createHud } from './app/hud.js';
import { createDebugReporter } from './app/debug.js';
import { createRenderer, createViewport } from './app/viewport.js';
import { startFrameLoop } from './app/loop.js';

/** prng streams derived from config.seed, one per subsystem (scenes from sceneBase up); assets fill 70% of the bar. */
const RNG_STREAMS = Object.freeze({ assets: 1, simulation: 2, audio: 3, sceneBase: 10 });
const ASSETS_SHARE = 0.7;
const streamRng = (stream) => createRng(config.seed + stream);
const nextFrame = createFrameYield({ requestFrame: requestAnimationFrame, setTimer: setTimeout, timeoutMs: config.budgets.yieldTimeoutMs });

/** Audio graph (effects -> destination, analyser on the mix) and the audio-clock director. */
function createAudioDirector(features) {
  const audioContext = new AudioContext();
  const effects = createEffects(audioContext, streamRng(RNG_STREAMS.audio));
  effects.output.connect(audioContext.destination);
  const voices = createVoices(audioContext, effects, streamRng(RNG_STREAMS.audio));
  const analyser = createAnalyser({ audioContext, input: effects.output });
  const clock = createAudioClock(audioContext, 0);
  const sequencer = createSequencer({ clock: () => audioContext.currentTime, setTimer: setTimeout, clearTimer: clearTimeout,
    onStep: (bar, beat, step16, time) => director.onStep(bar, beat, step16, time) });
  const director = createDirector({ clock, features, silent: false, readFeatures: (out, seconds, delta) => analyser.update(out, delta),
    onStepEvents: (bar, beat, step16, time) => voices.playStep(bar, step16, time).kick && analyser.noteKick(time),
    onSeek: () => sequencer.start(clock.originSeconds) });
  sequencer.start(clock.originSeconds);
  return director;
}

/** Builds assets, simulations, post, scenes, HUD and viewport, then starts silent or waits for Start. */
async function run(options, { loading, registry, renderer, debug }) {
  const features = { low: 0, mid: 0, high: 0, kick: 0, bar: 1, beat: 0, step: 0 };
  const stats = { particles: 0, instances: 0 };
  const assets = await buildAssets({ renderer, registry, rng: streamRng(RNG_STREAMS.assets), nextFrame,
    onProgress: (fraction, label) => loading.setProgress(fraction * ASSETS_SHARE, label) });
  const grayScott = createGrayScottGpu({ renderer, registry, rng: streamRng(RNG_STREAMS.simulation) });
  const transitions = createTransitionMixer({ renderer, registry, assets, grayScott });
  const post = createPostChain({ renderer, registry });
  const sceneManager = createSceneManager({ renderer, registry, sceneFactories, acts, transitions, post, simulations: [grayScott] });
  const live = { director: null };
  const begin = (director) => {
    live.director = director;
    startFrameLoop({ director, sceneManager, viewport, debug, hud, stats });
  };
  const hud = createHud(document.getElementById('hud'), { registry,
    onStart: () => live.director || begin(createAudioDirector(features)), onSkipAct: () => live.director?.skipAct() });
  const viewport = createViewport({ renderer, onResize: (width, height, ratio) => { sceneManager.resize(width, height); hud.resize(ratio); } });
  await sceneManager.init({ renderer, registry, assets, grayScott, stats, warn: debug.warn, nextFrame, width: viewport.width,
    height: viewport.height, createRng: (index) => streamRng(RNG_STREAMS.sceneBase + index) },
  (fraction, label) => loading.setProgress(ASSETS_SHARE + fraction * (1 - ASSETS_SHARE), label));
  window.addEventListener('pagehide', () => { sceneManager.dispose(); registry.disposeAll(); renderer.dispose(); });
  loading.hide();
  if (options.silent) begin(createDirector({ clock: createSilentClock(options.seekSeconds), features }));
  else hud.showStart();
}

const options = parseLaunchOptions(window.location.search);
const registry = createResourceRegistry();
const renderer = createRenderer(document.getElementById('stage'));
const debug = createDebugReporter({ renderer, enabled: options.debug, reportElement: document.getElementById('demo-report') });
debug.install();
const loading = createLoadingScreen(document.getElementById('loading'), { budgetSeconds: config.budgets.startupSeconds, warn: debug.warn });
run(options, { loading, registry, renderer, debug }).catch((error) => { loading.fail(error.message); debug.fail(error.message); });
