// Post-processing chain (C:14): HDR composite -> RenderPass -> UnrealBloom -> final ShaderPass
// (ACES, aberration, vignette, grain, glitch gated to kicks above the threshold on drop bars).
// Bloom and aberration follow max(kick, low) and the glitch is scaled by high (C:12, core/bands.js).
import { Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, UniformsUtils, Vector2 } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { config } from '../core/config.js';
import { lerp } from '../core/easing.js';
import { writePostDrive } from '../core/bands.js';
import { createRenderTarget } from './resources.js';
import { defineBlock } from './glsl/defines.js';
import { fullscreenVertex } from './glsl/fullscreen.js';
import { finalPassFragment } from './glsl/post.js';

/** Full-screen quad size in clip space. */
const CLIP_QUAD_SIZE = 2;
/** The composer works in drawing-buffer pixels (frame.width/height), so its own ratio is 1. */
const COMPOSER_PIXEL_RATIO = 1;

/** The scene the RenderPass draws: one quad copying the HDR composite unchanged. */
function createCompositeScene(registry) {
  const material = registry.track(new ShaderMaterial({
    vertexShader: fullscreenVertex, fragmentShader: CopyShader.fragmentShader, uniforms: UniformsUtils.clone(CopyShader.uniforms),
  }));
  const geometry = registry.track(new PlaneGeometry(CLIP_QUAD_SIZE, CLIP_QUAD_SIZE));
  const scene = new Scene();
  scene.add(new Mesh(geometry, material));
  return { scene, camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1), material, geometry };
}

/** The final ShaderPass with its material built here, so the registry owns it. */
function createFinalPass(registry) {
  const { chromaticAberrationMax, vignetteStrength, grainStrength, glitch, exposure } = config.post;
  const defines = defineBlock({
    EXPOSURE: exposure, CHROMATIC_ABERRATION_MAX: chromaticAberrationMax, VIGNETTE_STRENGTH: vignetteStrength,
    GRAIN_STRENGTH: grainStrength, GLITCH_BLOCK_ROWS: glitch.blockRows, GLITCH_MAX_SHIFT: glitch.maxShift,
    SCANLINE_DENSITY: glitch.scanlineDensity,
  });
  const material = registry.track(new ShaderMaterial({
    vertexShader: fullscreenVertex, fragmentShader: defines + finalPassFragment,
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uKick: { value: 0 }, uAberration: { value: 0 }, uHigh: { value: 0 }, uGlitch: { value: 0 } },
  }));
  return registry.track(new ShaderPass(material));
}

/**
 * Creates the post chain that draws the final image to the screen. All targets are HDR
 * (HalfFloatType) and the bloom threshold keeps whites from blowing out (C:14).
 * @param {{ renderer: import('three').WebGLRenderer,
 *   registry: ReturnType<import('./resources.js').createResourceRegistry> }} context
 * @returns {{ render: (sourceTexture: import('three').Texture, frame: object) => void,
 *   resize: (width: number, height: number) => void, dispose: () => void }}
 *   render(sourceTexture, frame) reads frame.features.kick, low and high, frame.isDrop,
 *   frame.timeSeconds and frame.deltaSeconds (seconds); resize takes drawing-buffer pixels.
 */
export function createPostChain({ renderer, registry }) {
  const size = renderer.getDrawingBufferSize(new Vector2());
  const { threshold, strengthMin, strengthMax, radius } = config.post.bloom;
  const composite = createCompositeScene(registry);
  const composerTarget = createRenderTarget(registry, size.x, size.y);
  const composer = registry.track(new EffectComposer(renderer, composerTarget));
  const bloom = registry.track(new UnrealBloomPass(size.clone(), strengthMin, radius, threshold));
  const finalPass = createFinalPass(registry);
  const renderPass = registry.track(new RenderPass(composite.scene, composite.camera));
  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(finalPass);
  composer.setPixelRatio(COMPOSER_PIXEL_RATIO);
  composer.setSize(size.x, size.y);
  const finalUniforms = finalPass.material.uniforms;
  const drive = { bloom: 0, aberration: 0, glitch: 0 };
  return {
    render(sourceTexture, frame) {
      writePostDrive(drive, frame.features, frame.isDrop, config.post.glitch.kickThreshold);
      composite.material.uniforms.tDiffuse.value = sourceTexture;
      bloom.strength = lerp(strengthMin, strengthMax, drive.bloom);
      finalUniforms.uTime.value = frame.timeSeconds;
      finalUniforms.uKick.value = frame.features.kick;
      finalUniforms.uAberration.value = drive.aberration;
      finalUniforms.uHigh.value = frame.features.high;
      finalUniforms.uGlitch.value = drive.glitch;
      composer.render(frame.deltaSeconds);
    },
    resize(width, height) {
      composer.setSize(width, height);
    },
    dispose() {
      for (const resource of [renderPass, finalPass, bloom, composer, composerTarget, composite.material, composite.geometry]) registry.release(resource);
    },
  };
}
