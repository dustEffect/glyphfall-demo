/**
 * The composition root (ticket T10): creates every dependency and injects
 * it; startup generates the assets, then the director loop runs.
 */
import * as THREE from 'three';
// Preload the post-chain addons before any WebGL context exists: under the
// headless SwiftShader context, a dynamic import after renderer creation
// races the GPU process and fails to fetch (module graph is warm by then).
import 'three/addons/postprocessing/EffectComposer.js';
import 'three/addons/postprocessing/ShaderPass.js';
import 'three/addons/postprocessing/UnrealBloomPass.js';
import { createRenderer } from './gfx/renderer.js';
import { createPostChain } from './gfx/postprocessing.js';
import { createPbrTextureSets } from './gfx/pbr.js';
import { createSdfAtlasData, createSdfAtlasTexture } from './gfx/sdf-atlas.js';
import { createCosineLutData, createCosineLutTexture, createNoiseVolumeData, createNoiseVolumeTexture } from './gfx/volume.js';
import { createAudioFeatures, createFrameContext } from './core/contracts.js';
import { createDisposeRegistry } from './core/dispose.js';
import { createAudioEngine } from './audio/engine.js';
import { SEQUENCER_WINDOW_MS } from './core/config.js';
import { timeForBar } from './core/timeline.js';
import { createHud } from './ui/hud.js';
import { createScroller } from './ui/scroller.js';
import { createResolutionScaler } from './ui/scaler.js';
import { createLoadingScreen } from './ui/loading.js';
import { createDebugSurface } from './app/debug.js';
import { createController } from './app/controller.js';
import { buildStartupGenerators, seekOptionsFromSearch } from './app/startup.js';
import { createKineticTypographyScene } from './scenes/act1.js';
import { createMandelbulbScene } from './scenes/act2.js';
import { createAttractorsScene } from './scenes/act3.js';
import { createLivingSkinScene } from './scenes/act4.js';
import * as config from './core/config.js';

const AUDIO_SEED = 7; // every audio PRNG stream (score, noise, reverb)
let controller = null; const root = document.getElementById('app-root');
const canvas = document.createElement('canvas');
canvas.style.cssText = 'position: fixed; inset: 0; width: 100vw; height: 100vh; display: block;';
root.appendChild(canvas);

const dispose = createDisposeRegistry(); const features = createAudioFeatures();
const frame = createFrameContext(features); const assets = { post: null, pbr: null, atlas: null, noise: null, noiseLut: null };
const renderer = createRenderer({ THREE, canvas, width: window.innerWidth, height: window.innerHeight, pixelRatio: window.devicePixelRatio || 1 });
renderer.info.autoReset = false; // the controller resets info once per frame
const scenes = Object.freeze({
  'kinetic-typography': createKineticTypographyScene(),
  mandelbulb: createMandelbulbScene(),
  attractors: createAttractorsScene(),
  'living-skin': createLivingSkinScene(),
});
const hud = createHud(root, { onSkipAct: (act) => { if (controller) controller.seekTo(timeForBar(act.startBar)); }, onStart: startDemo });
const scroller = createScroller(hud.canvas); const scaler = createResolutionScaler();
const debug = createDebugSurface({ renderer, features, frame, scenes, hud, scaler });
debug.install(); dispose.register(debug.dispose);

function startDemo() {
  const context = new AudioContext();
  const engine = createAudioEngine({ context, seed: AUDIO_SEED, features, onStep: () => {} }); // no-op: the director derives the grid from the audio clock
  const pieceStartAt = context.currentTime + SEQUENCER_WINDOW_MS / 1000; // the sequencer arms one window ahead of now
  controller.setAudio({ engine, pieceStartAt });
  hud.dismissStart();
  engine.start().catch((error) => console.error(`Audio start rejected: ${error}`));
}

window.addEventListener('resize', () => { if (controller) controller.resize(); });

async function boot() {
  const generators = buildStartupGenerators({ renderer, dispose, assets, scenes, initContext: { THREE, config, dispose },
    factories: { createPostChain, createPbrTextureSets, createSdfAtlasData, createSdfAtlasTexture, createNoiseVolumeData, createCosineLutData, createNoiseVolumeTexture, createCosineLutTexture } });
  const result = await createLoadingScreen(root).run(generators);
  if (!result.ok) { console.error(`Startup failed at ${result.failedAt}: ${result.message}`); return; }
  controller = createController({ renderer, canvas, scenes, features, frame,
    post: assets.post, hud, scroller, scaler, debug, transitions: assets.transitions,
    onFirstFrame: () => { debug.setStarted(true); debug.markReady(); } });
  controller.start(seekOptionsFromSearch(window.location.search));
}

boot();
