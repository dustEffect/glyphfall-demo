// Composition root: creates every module, wires the seams, runs the loop.
// Later tickets insert at the marked seams; keep this file <= 80 lines.
import { CONFIG } from './core/config.js';
import { createRng } from './core/prng.js';
import { createAudioFeatures } from './core/audioFeatures.js';
import { actByNumber } from './core/timeline.js';
import { createResourceRegistry } from './gfx/registry.js';
import { createRenderer } from './gfx/renderer.js';
import { createSceneManager } from './scenes/sceneManager.js';
import { SCENE_FACTORIES } from './scenes/registry.js';
import { createClock } from './app/clock.js';
import { createCameraDirector } from './app/cameraDirector.js';
import { createLoader } from './app/loader.js';
import { createDebug } from './app/debug.js';
import { createUi } from './app/ui.js';
import { createAssetTasks } from './assets/index.js';
import { createAudioEngine } from './audio/engine.js';

const params = new URLSearchParams(window.location.search);
const rng = createRng(CONFIG.seed);
const features = createAudioFeatures();
const uKick = { value: 0 }, focus = { x: 0, y: 0, z: 0 }, landmark = { x: 0, y: 0, z: 0 }; // T2 seam: engine writes uKick per kick; focus/landmark = scene landmarks the director reads (T6)
const registry = createResourceRegistry();
const clock = createClock({ features, uKick }); const cameraDirector = createCameraDirector({ config: CONFIG, uKick, focus, landmark });
const audio = createAudioEngine({ features, uKick, clock }); // T6 wires Start
// T3 seam: postfx + transitions on sceneManager; T6 seam: cameraDirector + ui.
const assetStore = createAssetTasks({ config: CONFIG, rng, registry, getRenderer: () => rendererApi }); // D39: store binds into sceneContext; snow born at the renderer seam (D8/D42)
const sceneManager = createSceneManager({
  sceneFactories: SCENE_FACTORIES, registry, config: CONFIG, rng, uKick, assets: assetStore.assets, focus, landmark, cameraDirector,
});
const debug = createDebug({ registry, sceneManager }); const ui = createUi({ audio, clock, getFps: () => debug.report.fps });

const frame = { t: 0, bar: 1, beat: 0, step: 0, act: null, sceneId: '', features, dt: 0 }; // one frame object, mutated in place: zero allocations per frame
let rendererApi = null, lastFrameMs = 0;
function onResize() { sceneManager.resize(window.innerWidth, window.innerHeight); }

function loop(nowMs) {
  requestAnimationFrame(loop);
  const dt = Math.min((nowMs - lastFrameMs) / 1000, CONFIG.debug.maxDeltaSeconds);
  lastFrameMs = nowMs;
  audio.update(); // decay uKick + refresh bands (no-op until start)
  clock.tick(nowMs);
  frame.t = clock.t; frame.bar = clock.bar; frame.beat = clock.beat;
  frame.step = clock.step; frame.act = clock.act; frame.sceneId = clock.sceneId; frame.dt = dt;
  rendererApi.renderer.info.reset(); // __DEMO__ counts then describe one frame
  sceneManager.update(frame);
  sceneManager.render(rendererApi.renderer);
  debug.tick(frame);
  ui.render(frame);
}

// ?act=N seeks to the act start; ?t=NN overrides (visual only, no audio).
function applyUrlSeeks() {
  const act = params.has('act') ? actByNumber(Number(params.get('act'))) : null;
  if (act) clock.seekToAct(act.id);
  const seconds = Number(params.get('t'));
  if (params.has('t') && Number.isFinite(seconds)) clock.seek(seconds);
  return act ? act.scene : 'descent';
}

async function boot() {
  const loader = createLoader(document.getElementById('overlay'), CONFIG.assets.yieldTimeoutMs);
  const started = await loader.run([
    { name: 'webgl2 renderer', weight: 1, run: (report) => {
      rendererApi = createRenderer(document.getElementById('canvas-host'), CONFIG);
      sceneManager.setRenderer(rendererApi);
      debug.attachRenderer(rendererApi.renderer);
      report(1);
    } },
    ...assetStore.tasks,
    { name: 'scene', weight: 1, run: (report) => {
      sceneManager.setScene(applyUrlSeeks());
      onResize(); // sizes renderer + HDR target before the first frame
      report(1);
    } }]);
  if (!started) return; // the loader overlay shows the failure (never blank)
  window.addEventListener('resize', onResize);
  loop(performance.now()); // first frame synchronously (boot paint + report); rAF takes later frames (D18)
}

boot();