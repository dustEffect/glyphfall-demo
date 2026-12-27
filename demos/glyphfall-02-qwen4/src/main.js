// main.js - composition root: creates and injects every dependency, boots the
// piece behind the loading screen, and starts the frame loop. No singletons.
import * as THREE from "three";
import { mulberry32 } from "./core/rng.js";
import { createRegistry } from "./core/registry.js";
import { createAudioFeatures } from "./audio/sequencer.js";
import { act1Scene } from "./scenes/act1-typography.js";
import { createAct2Scene } from "./scenes/act2-mandelbulb.js";
import { createAct3Scene } from "./scenes/act3-attractors.js";
import { createAct4Scene } from "./scenes/act4-grayscott.js";
import { createLoadingScreen, runAssetGenerators } from "./ui/loading.js";
import { createTitle } from "./ui/title.js";
import { createHud, createResolutionScaler } from "./ui/hud.js";
import { createComposer } from "./app/composer.js";
import { createTransitionRig } from "./app/transitions.js";
import { createSceneManager } from "./app/scene-manager.js";
import { createLoop } from "./app/loop.js";
import { createDebug } from "./app/debug.js";
import { createAudioEngine } from "./app/audio-engine.js";

const SEED = 0x9114; // fixed seed: the demo is deterministic run to run
const params = new URLSearchParams(location.search);
const registry = createRegistry();
const rng = mulberry32(SEED);
const features = createAudioFeatures();
const loading = createLoadingScreen(document);
const debug = createDebug({ params });
const engine = createAudioEngine();
const scaler = createResolutionScaler();
const viewport = { width: window.innerWidth, height: window.innerHeight };
// __DEMO__ counts input; mutated in place every frame (zero allocation).
const sample = { act: "", scene: "", time: 0, bands: features, renderScale: 1, particles: 0, textureSets: 0 };
let manager = null;
const composer = createComposer(document.getElementById("demo-canvas"), {
  width: viewport.width,
  height: viewport.height,
  drawInto: (renderer, target) => manager.renderInto(renderer, target),
});
debug.attachRenderer(composer.renderer);
debug.captureErrors();

async function boot() {
  try {
    const assets = await runAssetGenerators(rng, loading.setProgress);
    sample.textureSets = assets.textureSets;
    const rig = createTransitionRig({ width: viewport.width, height: viewport.height, atlas: assets.atlas, rng, registry });
    manager = createSceneManager({ registry, rig, onError: debug.recordError });
    registry.registerScene(act1Scene);
    registry.registerScene(createAct2Scene(THREE));
    registry.registerScene(createAct3Scene());
    registry.registerScene(createAct4Scene(THREE));
    await manager.init({ registry, audio: features, rng });
    sample.particles = registry.getScene("act3").particleCount;
    sample.instances = registry.getScene("act1").instanceCount;
    const hud = createHud({ document, onStart: () => loop.start(), onSkip: () => loop.skipToNextAct() });
    const title = createTitle(document.getElementById("title-host"));
    const loop = createLoop({ viewport, composer, manager, engine, scaler, hud, title, debug, features, sample });
    loading.hide();
    hud.show();
    loop.applyRenderScale();
    // URL params: ?t=NN seeks the silent clock; ?act=N seeks to an act start.
    if (params.has("t") || params.has("act")) {
      const seconds = params.has("t") ? Number(params.get("t")) : manager.actStartSeconds(Number(params.get("act")));
      if (Number.isFinite(seconds)) {
        loop.seek(seconds);
      }
    }
    addEventListener("resize", () => {
      viewport.width = window.innerWidth;
      viewport.height = window.innerHeight;
      loop.applyRenderScale();
    });
    debug.setReady();
    loop.run();
  } catch (error) {
    // Clean failure path: show the message, never a white screen.
    loading.fail(error instanceof Error ? error.message : String(error));
    debug.recordError(error);
  }
}
boot();