import * as THREE from "three";
import { TOTAL_SECONDS, BPM, FX, POST } from "../config.js";
import { TIMELINE, actIndexForBar } from "../core/timeline.js";
import { secondsToBar, barToSeconds } from "../core/easing.js";
import { mulberry32 } from "../core/prng.js";
import { SCENES } from "../scenes/index.js";
import { AudioEngine } from "../audio/audio.js";
import { createFeatures } from "../audio/features.js";
import { PostPipeline } from "../gfx/post.js";
import { ResourceRegistry } from "../gfx/resources.js";
import { DebugWriter } from "../debug/debug.js";
import { buildTextures, countResources, totalInstances, totalParticles } from "./buildTextures.js";
import { buildSceneContext } from "./sceneContext.js";
import { TimeController } from "./timeController.js";
import { UI } from "./ui.js";
import { CameraController } from "./cameraController.js";
import { ScaleController } from "./scaler.js";
const QUERY = new URLSearchParams(window.location.search);
const SKIP_AUDIO = QUERY.has("t") || QUERY.has("act") || QUERY.has("debug");
const START_TIME = parseFloat(QUERY.get("t")) || 0;
const START_ACT = parseInt(QUERY.get("act"), 10) || 0;
const IS_DEBUG = QUERY.has("debug");
export class App {
  constructor() {
    const hide = new URLSearchParams(window.location.search).get("hide");
    if (hide) {
      globalThis.__HIDE_QUAD__ = hide.includes("quad");
      globalThis.__HIDE_SMOKE__ = hide.includes("smoke");
      globalThis.__HIDE_SNOW__ = hide.includes("snow");
    }
    this.sceneObjects = new Map();
    this.post = null;
    this.debug = null;
    this.ui = null;
    this.renderer = null;
    this.camera = new THREE.PerspectiveCamera(60, 1.78, 0.1, 200);
    this.cameraController = null;
    this.resources = new ResourceRegistry();
    this.features = createFeatures();
    this.rng = mulberry32(1337);
    this.audio = null;
    this.debug = null;
    this.ready = false;
    this.transition = null;
    this.lastAct = -1;
    this.scaler = new ScaleController();
    this.renderScale = 1.0;
    this.frameTimes = [];
    this.time = 0;
    this.audioStarted = false;
    this.startTime = performance.now();
    this.timeController = null;
    this.textures = {};
    this.debugReportsAt = 0;
  }

  onSceneProgress(sceneId, progress) {
    this._sceneProgress = this._sceneProgress || new Map();
    this._sceneProgress.set(sceneId, progress);
    const weights = { descent: 0.2, reef: 0.6, medusa: 0.1, fissure: 0.1 };
    let total = 0;
    for (const [id, w] of Object.entries(weights)) total += w * (this._sceneProgress.get(id) ?? 0);
    if (this.ui) this.ui.setLoading(total, "ABYSS - LOADING - " + sceneId.toUpperCase());
  }

  async init() {
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: true });
    if (!renderer.capabilities.isWebGL2) {
      this.ui = new UI({});
      this.ui.showError("WebGL2 is not available");
      return;
    }
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.id = "scene-canvas";
    renderer.domElement.style.position = "fixed";
    renderer.domElement.style.inset = "0";
    renderer.domElement.style.width = "100vw";
    renderer.domElement.style.height = "100vh";
    renderer.domElement.style.zIndex = "0";
    renderer.domElement.style.pointerEvents = "none";
    document.body.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.debug = new DebugWriter(renderer, { debug: IS_DEBUG });
    this.debug.setGlContext(renderer.getContext());
    this.debug.setFinalTargetProvider(() => this.post?.composer?.readBuffer ?? null);
    renderer.info.autoReset = false;
    this.ui = new UI({
      onStart: () => this.handleStart(),
      onSkip: () => this.handleSkip(),
      title: "ABYSS",
    });

    // textures (heavy, deterministic)
    this.ui.setLoading(0.02, "ABYSS - GENERATING TEXTURES");
    const built = await buildTextures(() => this.onSceneProgress("textures", 0.5));
    this.textures.sand = built.sand;
    this.textures.basalt = built.basalt;
    this.textures.lut = built.lut;
    this.textures.volume = built.volume;
    for (const tex of Object.values(this.textures.sand)) this.resources.add(tex, "sand texture");
    for (const tex of Object.values(this.textures.basalt)) this.resources.add(tex, "basalt texture");
    this.resources.add(this.textures.lut, "translucency LUT");
    this.resources.add(this.textures.volume, "volume noise");
    this.ui.setLoading(0.25, "ABYSS - TEXTURES READY");
    await new Promise((r) => setTimeout(r, 0));

    // scenes (sequential init; each yields to rAF)
    for (const [id, factory] of Object.entries(SCENES)) {
      this.ui.setLoading(0.05, `ABYSS - CREATING ${id.toUpperCase()}`);
      const scene = factory();
      this.sceneObjects.set(id, scene);
      const ctx = buildSceneContext({ resources: this.resources, features: this.features, camera: this.camera, renderer, textures: this.textures, id, onProgress: (p) => this.onSceneProgress(id, p), width: window.innerWidth, height: window.innerHeight });
      try {
        await scene.init(ctx);
      } catch (err) {
        this.ui.showError(`${id}: ${err.message}`);
        return;
      }
      this.onSceneProgress(id, 1);
    }

    this.post = new PostPipeline(renderer, null, null, this.camera, { width: window.innerWidth, height: window.innerHeight, bloomStrength: POST.bloomStrength, bloomRadius: POST.bloomRadius, bloomThreshold: POST.bloomThreshold, grain: FX.grain, vignette: FX.vignette, ca: FX.chromaticAberration, scanlineThreshold: FX.scanlineThreshold, glitchMax: FX.glitchMax });
    this.post.applyScene(this.sceneObjects.get("descent"), null);
    this.post.setTransition(1, 0);
    this.post.setUniforms({ kick: 0, time: 0, resolution: { x: window.innerWidth, y: window.innerHeight } });

    this.totalInstances = totalInstances();
    this.totalParticles = totalParticles();
    const resourceTypes = countResources(this.resources.items);
    this.debug.setCounts({ particles: this.totalParticles, instances: this.totalInstances, reduced: false });
    this.debug.setResourceCount(resourceTypes.textures, resourceTypes.geometries);

    this.timeZero = performance.now();
    this.timeController = new TimeController({ audio: null, skipAudio: SKIP_AUDIO, startTime: performance.now(), startTimeValue: START_TIME, startAct: START_ACT, timeZero: this.timeZero });
    this.cameraController = new CameraController(this.camera);
    this.cameraController.aspectResize(window.innerWidth, window.innerHeight);
    this.ready = true;
    this.ui.setReady();
    window.__APP__ = this;
    this.debug.publish();
    this.lastAct = -1;
    this.startTime = performance.now();
    this.animate();
  }

  handleStart() {
    if (this.audioStarted) return;
    const audio = new AudioEngine(
      { analyserFftSize: 2048, analyserSmoothing: 0.8, reverbSeconds: 2.5, delayFeedback: 0.35, lookaheadMs: 25, horizonMs: 100, kickDecay: 0.25, maxHold: 1.2, lowBandRange: [20, 150], midBandRange: [150, 2000], highBandRange: [2000, 12000] },
      this.features,
      { onStep: () => {} },
      this.rng
    );
    this.audio = audio;
    audio.start().then(() => {
      this.audioStarted = true;
      this.ui.hideStart();
      this.startTime = audio.ctx.currentTime - (this.time || 0);
      this.timeController.audio = { ctx: audio.ctx, startTime: this.startTime };
    });
  }

  handleSkip() {
    // jump to the next act
    const bar = secondsToBar(this.time, BPM);
    const act = actIndexForBar(bar);
    const nextAct = Math.min(TIMELINE.length - 1, act + 1);
    const next = TIMELINE[nextAct];
    this.timeZero = performance.now() - barToSeconds(next.startBar, BPM) * 1000;
    this.timeController.timeZero = this.timeZero;
    this.lastAct = nextAct;
    this.transition = null;
  }

  getFrame() {
    return this.timeController.frame();
  }

  animate = () => {
    if (!this.ready) return;
    try {
      this._frame();
    } catch (err) {
      console.error("ANIMATE_CRASH: " + (err && err.stack || err));
    }
    setTimeout(() => this.animate(), 16);
  };

  _frame() {
    const now = performance.now();
    this.renderer.info.reset();
    const frame = this.getFrame();
    if (frame.act !== this.lastAct && this.lastAct >= 0) {
      // begin a transition from this.lastAct's scene into the new act
      const transition = TIMELINE[this.lastAct].transition;
      this.transition = { name: transition, mix: 0, sceneFrom: TIMELINE[this.lastAct].scene, sceneTo: TIMELINE[frame.act].scene };
    }
    const features = this.features;
    features.bar = frame.bar;
    features.beat = Math.floor((frame.bar - 1) * 4) % 4;
    features.step = Math.floor((frame.bar - 1) * 16) % 16;
    if (this.audioStarted) this.audio.update(0.016);
    else features.kick = this.timeController.kick(frame.time);
    if (!this.audioStarted) {
      // nominal bands when audio is silent (?t/?act/skip mode) so scenes stay alive
      features.low = 0.55 + 0.15 * Math.sin(frame.time * 0.7);
      features.mid = 0.5 + 0.15 * Math.sin(frame.time * 1.1 + 1.3);
      features.high = 0.45 + 0.2 * Math.sin(frame.time * 1.7 + 2.9);
    }

    // scenes update
    const curScene = this.sceneObjects.get(TIMELINE[frame.act].scene);
    const fromScene = this.transition ? this.sceneObjects.get(this.transition.sceneFrom) : null;
    const actEntry = TIMELINE[frame.act];
    const tf = { time: frame.time, delta: 1 / 60, features, bar: frame.bar, act: frame.act, actProgress: frame.actProgress, sceneId: TIMELINE[frame.act].scene, cameraDepth: Math.max(0, 40 - this.camera.position.y) };
    if (curScene) curScene.update(tf);
    if (fromScene) fromScene.update(tf);

    // camera
    this.cameraController.update(frame, actEntry, this.features.kick);

    // transition mix
    if (this.transition) {
      this.transition.mix += 1 / 90;
      if (this.transition.mix >= 1) this.transition = null;
    }
    const mix = this.transition ? smooth(this.transition.mix) : 1;
    const mode = transitionMode(this.transition ? this.transition.name : actEntry.transition);
    this.post.setTransition(mix, mode);
    this.post.setUniforms({ kick: features.kick, time: frame.time, resolution: { x: this.renderer.domElement.width, y: this.renderer.domElement.height } });
    if (this.transition) {
      const A = this.sceneObjects.get(this.transition.sceneFrom);
      const B = this.sceneObjects.get(this.transition.sceneTo);
      this.post.applyScene(A, B);
    } else {
      this.post.applyScene(curScene, null);
    }

    const SKIP_POST = new URLSearchParams(window.location.search).has("nopost");
    if (SKIP_POST) {
      this.sceneObjects.get(TIMELINE[frame.act].scene)?.render(this.renderer, null);
    } else {
      this.post.render();
    }

    // frame time scaler + debug
    const dt = now - (this._lastFrameTime ?? now);
    this._lastFrameTime = now;
    if (dt > 0 && dt < 500) {
      this.frameTimes.push(dt);
      if (this.frameTimes.length > 60) this.frameTimes.shift();
    }
    this.scalerTick(dt);
    this.debug.setFps(dt);
    const recieved = now - this.debugReportsAt;
    if (recieved >= 1000) {
      this.debugReportsAt = now;
      this.debug.updateFrame({ ...tf, act: frame.act + 1, sceneId: TIMELINE[frame.act].scene }, this.renderer.info);
      this.debug.publish();
      const capture = new URLSearchParams(window.location.search).has("capture");
      this.debug.debugCanvasCapture(capture);
    }

    this.ui.updateHUD({ title: "ABYSS", actIndex: frame.act, actName: actEntry.id.toUpperCase(), progress: frame.time / TOTAL_SECONDS, fps: this.debug.demo.fps });
    this.lastAct = frame.act;
  };

  scalerTick(dt) {
    this.scaler.tick(dt, () => this.applyScale());
  }

  applyScale() {
    const r = this.renderer;
    const scale = this.scaler.renderScale;
    this.renderScale = scale;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * scale);
    const w = window.innerWidth, h = window.innerHeight;
    r.setSize(w, h, false);
    this.post?.resize(w, h, scale);
  }

  handleResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.cameraController.aspectResize(w, h);
    this.renderer.setSize(w, h, false);
    this.post?.resize(w, h, this.renderScale);
    for (const scene of this.sceneObjects.values()) scene.resize(w, h);
  }

  dispose() {
    this.audio?.stop();
    this.resources.dispose();
    this.post?.dispose();
    for (const scene of this.sceneObjects.values()) scene.dispose?.();
    this.renderer.dispose();
  }
}

function smooth(t) { return t * t * (3 - 2 * t); }
function transitionMode(name) { return name === "iris" ? 1 : 0; }
