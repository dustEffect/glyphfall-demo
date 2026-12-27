// Generate procedural assets, compose scenes, and own the browser render loop.
import * as THREE from 'three';
import { createAct1GlyphGeometries, createAct1Scene } from '../scenes/act1.js';
import { createAct2 } from '../scenes/act2.js';
import { createAct3 } from '../scenes/act3.js';
import { createAct4 } from '../scenes/act4.js';
import { createAudioEngine } from '../audio/engine.js';
import { createAdaptiveResolution, createRenderer } from '../gfx/renderer.js';
import { createGlyphSdfAtlasData, createGlyphSdfTextData } from '../gfx/glyphs.js';
import { createGrayScottMaskState, stepGrayScottMask, writeGrayScottMask } from '../gfx/gray-scott-mask.js';
import { createPbrTextureSets } from '../gfx/pbr-textures.js';
import { createCosinePaletteLutTexture, createNoiseVolumeTexture } from '../gfx/volume-textures.js';
import { createPostProcessing } from '../gfx/postprocessing.js';
import { mountUI } from '../ui/hud.js';
import { createAppController, resolveEntry } from './controller.js';
import { createDebug } from './debug.js';
import { GLYPH_WIPE_GLSL } from '../core/glyph-wipe.js';

const SEED = 0x474C5950;
const MASK_SIDE = 64;
const ACT_SCENES = ['typography', 'mandelbulb', 'attractors', 'gray-scott'];

function yieldFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function makeTexture(THREERef, data, width, height, format) {
  const texture = new THREERef.DataTexture(data, width, height, format, THREERef.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREERef.LinearFilter;
  texture.wrapS = texture.wrapT = THREERef.ClampToEdgeWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

function rgbaFromMask(mask) {
  const rgba = new Uint8Array(mask.length * 4);
  for (let index = 0; index < mask.length; index += 1) {
    const offset = index * 4;
    rgba[offset] = rgba[offset + 1] = rgba[offset + 2] = mask[index];
    rgba[offset + 3] = 255;
  }
  return rgba;
}

function sceneDiagnostics(scenes, act) {
  return scenes[ACT_SCENES[act - 1]]?.diagnostics;
}

function disposeAll(resources) {
  for (let index = resources.length - 1; index >= 0; index -= 1) {
    try { resources[index].dispose(); } catch {}
  }
  resources.length = 0;
}

function showFailure(error) {
  const label = document.getElementById('loading-percent');
  if (label) label.textContent = `Unable to start: ${error.message}`;
  document.getElementById('loading').hidden = false;
  const reload = document.getElementById('reload-demo');
  reload.hidden = false;
  reload.addEventListener('click', () => location.reload(), { once: true });
}

async function prepareAssets(ui, renderer, owned, debug) {
  const report = (progress) => {
    const fraction = Math.max(0, Math.min(0.9, progress));
    ui.setLoading(fraction);
    debug.setLoadingProgress(fraction);
  };
  report(0.04);
  const atlas = createGlyphSdfAtlasData(64, (fraction) => report(0.04 + fraction * 0.12));
  const titleData = createGlyphSdfTextData('GLYPHFALL', 256);
  const atlasTexture = makeTexture(THREE, atlas.data, atlas.width, atlas.height, THREE.RedFormat);
  const titleTexture = makeTexture(THREE, rgbaFromMask(titleData), 256, 256, THREE.RGBAFormat);
  owned.push(atlasTexture, titleTexture);
  report(0.16);
  const glyphGeometries = createAct1GlyphGeometries(THREE, (fraction) => report(0.16 + fraction * 0.07));
  report(0.23);
  owned.push(...Object.values(glyphGeometries));
  await yieldFrame();
  const noiseVolumeTexture = createNoiseVolumeTexture(THREE, { track: (resource) => owned.push(resource) && resource }, SEED);
  const paletteLutTexture = createCosinePaletteLutTexture(THREE, { track: (resource) => owned.push(resource) && resource });
  report(0.25);
  const pbrTextureSets = await createPbrTextureSets(THREE, renderer, {
    seed: SEED,
    onProgress: (fraction) => report(0.25 + fraction * 0.4),
  });
  for (const set of Object.values(pbrTextureSets)) owned.push(...Object.values(set));
  const maskState = createGrayScottMaskState(MASK_SIDE, SEED);
  const maskData = new Uint8Array(MASK_SIDE * MASK_SIDE * 4);
  writeGrayScottMask(maskState, maskData);
  const grayScottTexture = makeTexture(THREE, maskData, MASK_SIDE, MASK_SIDE, THREE.RGBAFormat);
  owned.push(grayScottTexture);
  report(0.79);
  await yieldFrame();
  return { atlasTexture, glyphCount: atlas.glyphs.length, titleTexture, noiseVolumeTexture, paletteLutTexture, pbrTextureSets,
    glyphGeometries, maskState, maskData, grayScottTexture };
}

/** Start the demo after real generated assets have yielded progress to the page. */
export async function startDemo() {
  const startupStart = performance.now();
  let controller, debug, ui, renderer, post, raf = 0, disposed = false, resize;
  const owned = [];
  const canvas = document.createElement('canvas');
  document.getElementById('scene').append(canvas);
  const scenes = {
    typography: createAct1Scene(), mandelbulb: createAct2(), attractors: createAct3(), 'gray-scott': createAct4(),
  };
  const entry = resolveEntry(location.search);
  const audio = createAudioEngine();
  const adaptive = createAdaptiveResolution();
  const compositeScene = new THREE.Scene();
  const compositeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const plane = new THREE.PlaneGeometry(2, 2);
  const compositeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      from: { value: null }, to: { value: null }, amount: { value: 0 }, paperLift: { value: 0.015 },
      transitionMask: { value: null }, useGrayScottMask: { value: 0 },
      glyphAtlas: { value: null }, glyphCount: { value: 1 }, useGlyphWipe: { value: 0 },
    },
    vertexShader: 'varying vec2 vUv; void main(){vUv=position.xy*0.5+0.5;gl_Position=vec4(position.xy,0.0,1.0);}',
    fragmentShader: `uniform sampler2D from;uniform sampler2D to;uniform sampler2D transitionMask;
      uniform sampler2D glyphAtlas;uniform float glyphCount;uniform float useGlyphWipe;
      uniform float amount;uniform float paperLift;uniform float useGrayScottMask;varying vec2 vUv;
      ${GLYPH_WIPE_GLSL}
      void main(){float blend=amount;
        if(useGrayScottMask>0.5){float ink=texture2D(transitionMask,vUv).r;
          float masked=smoothstep(1.0-amount-0.045,1.0-amount+0.045,ink);
          blend=mix(masked,amount,smoothstep(0.85,1.0,amount));}
        if(useGlyphWipe>0.5) blend=glyphWipe(vUv,amount);
        vec4 color=mix(texture2D(from,vUv),texture2D(to,vUv),blend);
        color.rgb=mix(color.rgb,vec3(0.9137,0.8941,0.8471),paperLift);gl_FragColor=color;}`,
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  compositeScene.add(new THREE.Mesh(plane, compositeMaterial));
  owned.push(plane, compositeMaterial);
  let targets = [];

  try {
    ui = mountUI({ onStart: () => controller.start(), onActSkip: (delta) => controller.skipAct(delta) });
    ui.setLoading(0.01);
    await yieldFrame();
    renderer = createRenderer({ THREE, canvas, width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio });
    renderer.setClearColor(0xe9e4d8, 1);
    renderer.info.autoReset = false;
    debug = createDebug({ renderer, debug: entry.debug });
    debug.setReady(false);
    const assets = await prepareAssets(ui, renderer, owned, debug);
    controller = createAppController({
      scenes, audio, initialSeconds: entry.seconds, visualOnly: entry.visualOnly,
      dependencies: {
        THREE, renderer, glyphSdfTexture: assets.titleTexture, glyphSdfAtlasTexture: assets.atlasTexture,
        glyphGeometries: assets.glyphGeometries, pbrTextureSets: assets.pbrTextureSets,
        noiseVolumeTexture: assets.noiseVolumeTexture, paletteLutTexture: assets.paletteLutTexture,
        grayScottTexture: assets.grayScottTexture, onWarning: (message) => ui.showWarning(message),
      },
    });
    targets = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RGBAFormat }));
    owned.push(...targets);
    compositeMaterial.uniforms.transitionMask.value = assets.grayScottTexture;
    compositeMaterial.uniforms.glyphAtlas.value = assets.atlasTexture;
    compositeMaterial.uniforms.glyphCount.value = assets.glyphCount;
    post = createPostProcessing(THREE, renderer, compositeScene, compositeCamera, innerWidth, innerHeight);
    const renderLayers = (state) => {
      for (let index = 0; index < state.layers.length; index += 1) state.layers[index].scene.render(renderer, targets[index]);
      compositeMaterial.uniforms.from.value = targets[0].texture;
      compositeMaterial.uniforms.to.value = targets[state.layers.length - 1].texture;
      compositeMaterial.uniforms.amount.value = state.layers.length === 2 ? state.mix : 0;
      compositeMaterial.uniforms.useGrayScottMask.value = state.layers.length === 2
        && state.layers[0].scene.id === 'act1' && state.layers[1].scene.id === 'act2' ? 1 : 0;
      compositeMaterial.uniforms.useGlyphWipe.value = state.layers.length === 2
        && state.layers[0].scene.id === 'act3' && state.layers[1].scene.id === 'act4' ? 1 : 0;
    };
    resize = () => {
      renderer.setSize(innerWidth, innerHeight, false);
      adaptive.resize(renderer, innerWidth, innerHeight, devicePixelRatio);
      controller.resize(innerWidth, innerHeight);
      post.resize(innerWidth, innerHeight);
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      targets.forEach((target) => target.setSize(size.x, size.y));
    };
    addEventListener('resize', resize);
    resize();
    ui.setLoading(0.91);
    debug.setLoadingProgress(0.91);
    await yieldFrame();
    renderer.info.reset();
    const initial = controller.update(0);
    renderLayers(initial);
    post.setEffects(initial.time, initial.bands.kick ?? 0, initial.bands, false);
    post.render();
    debug.update({
      now: performance.now(), time: initial.time, act: initial.position.act, scene: initial.layers[0].scene.id,
      bands: initial.bands, renderScale: adaptive.scale, sceneDiagnostics: sceneDiagnostics(scenes, initial.position.act),
    });
    debug.setStartupDuration(performance.now() - startupStart);
    ui.setLoading(1);
    debug.setLoadingProgress(1);
    debug.setReady(true);
    let previous = 0;
    let renderScale = adaptive.scale;
    let maskElapsed = 0;
    const uiState = { act: 1, progress: 0, fps: 0 };
    const metrics = { now: 0, time: 0, act: 1, scene: '', bands: null, fps: 0, renderScale: 1, sceneDiagnostics: null };
    const draw = (timestamp) => {
      if (disposed) return;
      renderer.info.reset();
      const frameSeconds = previous ? (timestamp - previous) / 1000 : 0;
      previous = timestamp;
      const state = controller.update(Math.min(frameSeconds, 0.1));
      maskElapsed += Math.min(frameSeconds, 0.1);
      while (maskElapsed >= 1 / 60) {
        stepGrayScottMask(assets.maskState);
        maskElapsed -= 1 / 60;
      }
      writeGrayScottMask(assets.maskState, assets.maskData);
      assets.grayScottTexture.needsUpdate = true;
      renderLayers(state);
      const isDrop = Math.abs(state.time - 24) < 0.2 || Math.abs(state.time - 56) < 0.2
        || Math.abs(state.time - 88) < 0.2;
      post.setEffects(state.time, state.bands.kick ?? 0, state.bands, isDrop);
      post.render();
      const scale = adaptive.update(frameSeconds * 1000, renderer, innerWidth, innerHeight, devicePixelRatio);
      if (scale !== renderScale) { renderScale = scale; resize(); }
      uiState.act = state.position.act;
      uiState.progress = state.position.progress;
      uiState.fps = frameSeconds ? 1 / frameSeconds : 0;
      ui.update(uiState);
      metrics.now = performance.now();
      metrics.time = state.time;
      metrics.act = state.position.act;
      metrics.scene = state.layers[state.layers.length - 1].scene.id;
      metrics.bands = state.bands;
      metrics.fps = uiState.fps;
      metrics.renderScale = adaptive.scale;
      metrics.sceneDiagnostics = sceneDiagnostics(scenes, state.position.act);
      debug.update(metrics);
      raf = requestAnimationFrame(draw);
    };
    const shutdown = () => {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
      ui.dispose();
      debug.dispose();
      void controller.dispose();
      post.dispose();
      disposeAll(owned);
      renderer.dispose();
      canvas.remove();
      removeEventListener('pagehide', shutdown);
    };
    addEventListener('pagehide', shutdown, { once: true });
    raf = requestAnimationFrame(draw);
  } catch (error) {
    showFailure(error);
    debug?.recordError(error);
    if (ui) ui.dispose();
    if (debug) debug.dispose();
    if (controller) void controller.dispose();
    if (post) post.dispose();
    disposeAll(owned);
    renderer?.dispose();
    canvas.remove();
    throw error;
  }
}
