// Transition mixer (C:16, S:27): blends the HDR renders of two scenes into one target with the
// act's transition type; inkSpread reads the live shared Gray-Scott state.
import { Color, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2 } from 'three';
import { config } from '../core/config.js';
import { defineBlock } from './glsl/defines.js';
import { fullscreenVertex } from './glsl/fullscreen.js';
import { glyphWipeFragment, inkSpreadFragment, noiseDissolveFragment } from './glsl/transitions.js';

/** Full-screen quad size in clip space. */
const CLIP_QUAD_SIZE = 2;

/** @returns {string} The #define block every transition shader shares (colours in linear light). */
function transitionDefines() {
  const { edgeWidth, glyphWipeCells, dissolveNoiseScale } = config.transitions;
  return defineBlock({
    EDGE_WIDTH: edgeWidth, GLYPH_WIPE_CELLS: glyphWipeCells, DISSOLVE_NOISE_SCALE: dissolveNoiseScale,
    GLYPH_COUNT: config.glyphs.characters.length,
    INK_COLOR: new Color(config.palette.ink).toArray(), SIGNAL_COLOR: new Color(config.palette.signal).toArray(),
  });
}

/** Uniforms every transition has; the per-type ones are added on top. */
function commonUniforms() {
  return { uSourceA: { value: null }, uSourceB: { value: null }, uProgress: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1 } };
}

/**
 * One material per transition type, keyed by the names timeline.acts uses.
 * @returns {Readonly<Record<string, ShaderMaterial>>}
 */
function createMaterials(registry, assets, grayScott) {
  const defines = transitionDefines();
  const { atlas } = assets.sdfAtlas;
  const material = (fragment, extraUniforms) => registry.track(new ShaderMaterial({
    vertexShader: fullscreenVertex, fragmentShader: defines + fragment, uniforms: { ...commonUniforms(), ...extraUniforms },
  }));
  return Object.freeze({
    inkSpread: material(inkSpreadFragment, { uGrayScott: { value: grayScott.texture } }),
    noiseDissolve: material(noiseDissolveFragment, { uNoiseVolume: { value: assets.noiseVolume } }),
    glyphWipe: material(glyphWipeFragment, {
      uSdfAtlas: { value: assets.sdfAtlas.texture }, uAtlasGrid: { value: [atlas.columns, atlas.height / atlas.glyphSize] },
    }),
  });
}

/**
 * Creates the mixer. main.js makes one and gives it to the scene manager.
 * @param {{ renderer: import('three').WebGLRenderer,
 *   registry: ReturnType<import('./resources.js').createResourceRegistry>,
 *   assets: import('./assets.js').Assets,
 *   grayScott: ReturnType<import('./grayScottGpu.js').createGrayScottGpu> }} context
 *   grayScott is the shared simulation; its current texture is the inkSpread mask.
 * @returns {{
 *   render: (type: string, textureA: import('three').Texture, textureB: import('three').Texture,
 *     progress: number, frame: object, target: import('three').WebGLRenderTarget | null) => void,
 *   resize: (width: number, height: number) => void, dispose: () => void }}
 *   render blends A (outgoing act) into B (incoming act) with `type` ('inkSpread', 'noiseDissolve'
 *   or 'glyphWipe', from timeline.acts) at progress 0..1 (0 = only A, 1 = only B) into target;
 *   it reads frame.timeSeconds. resize takes the target size in pixels.
 * @throws {TypeError} At creation without a grayScott; in render for an unknown type.
 */
export function createTransitionMixer({ renderer, registry, assets, grayScott }) {
  if (!grayScott) throw new TypeError('createTransitionMixer needs the shared grayScott simulation');
  const materials = createMaterials(registry, assets, grayScott);
  const geometry = registry.track(new PlaneGeometry(CLIP_QUAD_SIZE, CLIP_QUAD_SIZE));
  const quad = new Mesh(geometry, materials.inkSpread);
  const scene = new Scene();
  scene.add(quad);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mixer = {
    render(type, textureA, textureB, progress, frame, target) {
      const material = materials[type];
      if (!material) throw new TypeError(`unknown transition type: ${type}`);
      const { uniforms } = material;
      uniforms.uSourceA.value = textureA;
      uniforms.uSourceB.value = textureB;
      uniforms.uProgress.value = progress;
      uniforms.uTime.value = frame.timeSeconds;
      if (uniforms.uGrayScott) uniforms.uGrayScott.value = grayScott.texture;
      quad.material = material;
      const previousTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(previousTarget);
    },
    resize(width, height) {
      for (const material of Object.values(materials)) material.uniforms.uAspect.value = width / height;
    },
    dispose() {
      for (const material of Object.values(materials)) registry.release(material);
      registry.release(geometry);
    },
  };
  const size = renderer.getDrawingBufferSize(new Vector2());
  mixer.resize(size.x, size.y);
  return mixer;
}
