// Application loop: owns the song clock (audioContext time when
// audio runs, a virtual clock otherwise), drives the SceneManager,
// post pipeline, dynamic resolution and the debug reporter.
// Asset construction reports real loading progress and yields the
// event loop between heavy generators.

import * as THREE from 'three';
import { ResourceRegistry } from '../gfx/registry.js';
import { createSharedUniforms, createNaveMaterials } from '../gfx/materials.js';
import { makeConcreteSet, makeSteelSet, makeEmissiveTexture, makeNoiseTexture } from '../gfx/textures.js';
import { makePillar, makeVault, makeMonolith } from '../gfx/geometries.js';
import { ParticleSystem } from '../gfx/particles.js';
import { Sparks } from '../gfx/sparks.js';
import { PostPipeline } from '../gfx/post.js';
import { buildPillarPlacements, createNaveScene } from '../scenes/naveScene.js';
import { createRiverScene } from '../scenes/riverScene.js';
import { createCoreScene } from '../scenes/coreScene.js';
import { createTitleScene } from '../scenes/titleScene.js';
import { SceneManager } from '../scenes/sceneManager.js';
import { AudioEngine } from '../audio/engine.js';
import { actAtSeconds, actProgress, secondsFromBar, secondsPerBar } from '../core/timeline.js';
import { ACTS, BPM, PILLAR_COUNT, PILLAR_HEIGHT, NAVE_RADIUS, VAULT_COUNT, MONOLITH_COUNT, SPARK_COUNT, KICK_DECAY_SECONDS, MIN_RENDER_SCALE, MAX_PIXEL_RATIO } from '../config.js';

const STEP_SECONDS = 60 / BPM / 4;
const LUMA_WIDTH = 16;
const LUMA_HEIGHT = 9;

export class App {
  constructor(renderer, ui, features, debug, params) {
    this.renderer = renderer;
    this.ui = ui;
    this.features = features;
    this.debug = debug;
    this.params = params;
    this.registry = new ResourceRegistry();
    this.uniforms = createSharedUniforms();
    this.clock = new THREE.Clock();
    this.renderScale = 1;
    this.frameTimeAverage = 16;
    this.highTime = 0;
    this.lowTime = 0;
    this.lastKickStep = -1;
    this.virtualClock = params.t ?? 0;
    this.seeked = false;
    this.audioEngine = new AudioEngine(features, (bar, beat, step) => {
      features.bar = bar;
      features.beat = beat;
      features.step = step;
    });
    this.lumaBuffer = new Uint8Array(LUMA_WIDTH * LUMA_HEIGHT * 4);
    this.lumaTimer = 0;
    this.fpsAccumulator = 0;
    this.fpsFrames = 0;
    this.fps = 60;
  }

  yield() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
  }

  async init() {
    try {
      this.ui.setLoading(0.05, 'Generating concrete');
      await this.yield();
      const concrete = makeConcreteSet(this.renderer, this.registry);
      this.ui.setLoading(0.2, 'Generating steel');
      await this.yield();
      const steel = makeSteelSet(this.renderer, this.registry);
      const emissive = makeEmissiveTexture(this.renderer, this.registry);
      makeNoiseTexture(this.renderer, this.registry);
      this.ui.setLoading(0.35, 'Building geometries');
      await this.yield();
      const pillarGeometry = this.registry.register(makePillar({ height: PILLAR_HEIGHT, radius: 1.1 }), 'geometries');
      const vaultGeometry = this.registry.register(makeVault({}), 'geometries');
      const monolithGeometry = this.registry.register(makeMonolith({}), 'geometries');
      const pillarMatrices = buildPillarPlacements(PILLAR_COUNT, PILLAR_HEIGHT, NAVE_RADIUS);
      this.ui.setLoading(0.5, 'Building particle targets');
      await this.yield();
      const particles = new ParticleSystem(this.renderer, this.registry, this.uniforms, pillarGeometry, pillarMatrices);
      particles.init();
      this.particles = particles;
      this.ui.setLoading(0.65, 'Creating materials and scenes');
      await this.yield();
      const materials = createNaveMaterials({ concrete, steel, emissive }, this.uniforms, this.registry);
      const sparks = new Sparks(this.registry);
      this.sparks = sparks;
      const ctx = { registry: this.registry, materials, pillarGeometry, vaultGeometry, monolithGeometry, particles, sparks, uniforms: this.uniforms, pillarMatrices };
      const scenes = {
        nave: createNaveScene(), river: createRiverScene(),
        core: createCoreScene(), title: createTitleScene(),
      };
      for (const scene of Object.values(scenes)) scene.init(ctx);
      this.sceneManager = new SceneManager(scenes, ACTS);
      this.post = new PostPipeline(this.renderer, this.registry, this.uniforms);
      this.applySize();
      if (this.params.act !== undefined) {
        const byNumber = Number.isInteger(this.params.act) && this.params.act >= 1 && this.params.act <= ACTS.length ? ACTS[this.params.act - 1] : undefined;
        const act = byNumber || ACTS.find((candidate) => candidate.startBar === this.params.act);
        if (act) {
          if (this.params.t === undefined) this.virtualClock = secondsFromBar(act.startBar, BPM);
          this.sceneManager.snapTo(act);
        }
      }
      this.ui.setLoading(1, 'Ready');
      this.debug.setReady();
      if (this.isInspection()) {
        this.startLoop();
      } else {
        this.ui.showStart(false);
      }
    } catch (error) {
      this.ui.showError(String(error.message));
      throw error;
    }
  }

  isInspection() {
    return this.params.t !== undefined || this.params.act !== undefined;
  }

  start() {
    if (!this.isInspection()) this.audioEngine.start();
    this.startLoop();
  }

  startLoop() {
    if (this.loopStarted) return;
    this.loopStarted = true;
    this.clock.start();
    this.tick();
  }

  skipToNextAct() {
    const current = actAtSeconds(ACTS, this.songSeconds(), BPM);
    const index = ACTS.indexOf(current);
    const next = ACTS[Math.min(index + 1, ACTS.length - 1)];
    this.virtualClock = secondsFromBar(next.startBar, BPM);
    this.seeked = true;
    this.sceneManager.snapTo(next);
  }

  songSeconds() {
    if (this.audioEngine.started && !this.seeked) return this.audioEngine.songPosition();
    return this.virtualClock;
  }

  applySize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO) * this.renderScale;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.sceneManager.resize(width, height);
    this.post.resize(width, height, pixelRatio);
  }

  updateFeatures(seconds, delta) {
    if (this.audioEngine.started && !this.seeked) {
      this.audioEngine.updateBands();
    } else {
      this.features.low = this.uniforms.uKick.value;
      this.features.mid = 0.4 + 0.3 * Math.sin(seconds * 3.7);
      this.features.high = 0.3 + 0.2 * Math.sin(seconds * 5.3);
    }
    const stepIndex = Math.floor(seconds / STEP_SECONDS);
    if (stepIndex !== this.lastKickStep) {
      this.lastKickStep = stepIndex;
      if (stepIndex % 4 === 0) this.uniforms.uKick.value = 1;
    }
    this.uniforms.uKick.value *= Math.exp(-delta / KICK_DECAY_SECONDS);
    this.uniforms.uTime.value = seconds;
    this.uniforms.uBandLow.value = this.features.low;
    this.uniforms.uBandMid.value = this.features.mid;
    this.uniforms.uBandHigh.value = this.features.high;
    this.features.kick = this.uniforms.uKick.value;
  }

  tick() {
    requestAnimationFrame(() => this.tick());
    const delta = Math.min(this.clock.getDelta(), 0.05);
    if (!this.audioEngine.started || this.seeked) this.virtualClock += delta;
    const seconds = this.songSeconds();
    this.updateFeatures(seconds, delta);
    const act = actAtSeconds(ACTS, seconds, BPM);
    const frame = {
      act, progress: actProgress(ACTS, seconds, BPM), actDurationSeconds: (act.endBar - act.startBar) * secondsPerBar(BPM), delta, time: seconds,
      features: this.features, uniforms: this.uniforms,
      particles: this.particles, sparks: this.sparks,
    };
    if (this.sceneManager) {
      const result = this.sceneManager.update(frame);
      this.render(result, act);
      this.post.setGlitch(act.startBar > 1 && frame.progress < 0.15);
      this.applyShake(seconds, result.scene || result.to);
    }
    this.ui.setAct(`${act.label} - bar ${Math.floor(seconds / secondsPerBar(BPM)) + 1} / 64`, seconds / (64 * secondsPerBar(BPM)));
    this.ui.drawScroller();
    this.updateResolution(delta);
    this.updateStats(delta, seconds);
  }

  render(result, act) {
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    if (result.transitioning) {
      this.post.renderTransition(result.from, result.to, result.progress, result.type);
    } else if (result.scene.id === 'core') {
      this.post.renderToBuffer(result.scene);
    } else {
      this.post.useScene(result.scene);
      this.post.render();
    }
    void act;
  }

  applyShake(seconds, scene) {
    if (!scene) return;
    const amplitude = this.uniforms.uKick.value * 0.02;
    scene.camera.position.x += Math.sin(seconds * 31.7) * amplitude + Math.sin(seconds * 7.3) * amplitude * 0.5;
    scene.camera.position.y += Math.cos(seconds * 27.1) * amplitude;
  }

  updateResolution(delta) {
    this.frameTimeAverage = this.frameTimeAverage * 0.95 + delta * 1000 * 0.05;
    if (this.frameTimeAverage > 22) {
      this.highTime += delta;
      this.lowTime = 0;
      if (this.highTime >= 1 && this.renderScale > MIN_RENDER_SCALE) {
        this.renderScale = Math.max(MIN_RENDER_SCALE, this.renderScale - 0.1);
        this.highTime = 0;
        this.applySize();
      }
    } else if (this.frameTimeAverage < 14) {
      this.lowTime += delta;
      if (this.lowTime >= 3 && this.renderScale < 1) {
        this.renderScale = Math.min(1, this.renderScale + 0.1);
        this.lowTime = 0;
        this.applySize();
      }
    } else {
      this.highTime = 0;
      this.lowTime = 0;
    }
  }

  updateStats(delta, seconds) {
    this.fpsAccumulator += delta;
    this.fpsFrames += 1;
    this.lumaTimer += delta;
    if (this.lumaTimer >= 1) {
      this.fps = this.fpsFrames / Math.max(this.fpsAccumulator, 0.001);
      this.fpsAccumulator = 0;
      this.fpsFrames = 0;
      this.lumaTimer = 0;
      this.ui.setFps(this.fps);
    }
    if (this.debug) {
      const gl = this.renderer.getContext();
      const width = this.renderer.domElement.width;
      const height = this.renderer.domElement.height;
      gl.readPixels(Math.floor(width / 2 - LUMA_WIDTH / 2), Math.floor(height / 2 - LUMA_HEIGHT / 2), LUMA_WIDTH, LUMA_HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, this.lumaBuffer);
      let sum = 0;
      for (let i = 0; i < this.lumaBuffer.length; i += 4) sum += 0.299 * this.lumaBuffer[i] + 0.587 * this.lumaBuffer[i + 1] + 0.114 * this.lumaBuffer[i + 2];
      this.frameMeanLuma = sum / (LUMA_WIDTH * LUMA_HEIGHT * 255);
    }
    this.elapsedSeconds = (this.elapsedSeconds || 0) + delta;
    this.debug.update({
      counts: {
        particles: this.particles ? this.particles.count : 0,
        instances: PILLAR_COUNT + VAULT_COUNT + MONOLITH_COUNT + 48 + SPARK_COUNT,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        textures: this.registry.counts().textures,
        geometries: this.registry.counts().geometries,
      },
      act: actAtSeconds(ACTS, seconds, BPM).id,
      scene: this.sceneManager && this.sceneManager.current ? this.sceneManager.current.id : '',
      t: seconds,
      bands: { low: this.features.low, mid: this.features.mid, high: this.features.high },
      fps: this.fps,
      renderScale: this.renderScale,
      frameMeanLuma: this.frameMeanLuma || 0,
    }, this.elapsedSeconds);
  }
}
