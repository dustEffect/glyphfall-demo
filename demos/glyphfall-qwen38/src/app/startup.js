/**
 * The startup sequence (ticket T10): the ordered generator list the loading
 * screen runs - the post chain, the three PBR sets, the SDF atlas, the
 * 3D noise volume and the cosine LUT, then the four scene inits and the
 * transition director - plus the
 * seek-mode derivation from the URL query. Every generator reports real
 * progress, yields the event loop between heavy tasks (the contract's
 * await new Promise(requestAnimationFrame) pattern), and writes its result
 * into the shared assets bag the composition root injects. A generator
 * failure propagates as a rejection: the loading screen shows the message
 * and aborts the rest (never a white screen).
 */
import { ACTS, timeForBar } from '../core/timeline.js';
import { TOTAL_SECONDS } from '../core/config.js';
import { yieldToEventLoop } from '../ui/loading.js';
import { createTransitionDirector } from './transitions.js';

/**
 * Derive the controller start options from the URL query string.
 * ?t=NN (seconds, clamped to the piece) wins over ?act=N (the first bar
 * of act N); with neither the app idles at the piece start until the
 * Start button arms the audio (contract: ?t= and ?act= seek without
 * audio).
 *
 * @param {string} search The location.search value, e.g. "?debug=1&act=2&t=40"
 * @returns {{ mode: 'seek'|'idle', seekTime: number }} mode 'seek' runs the
 *   synthetic clock from seekTime seconds; 'idle' parks at t=0.
 */
export function seekOptionsFromSearch(search) {
  const params = new URLSearchParams(search);
  const rawTime = params.get('t');
  const time = rawTime === null ? Number.NaN : Number(rawTime);
  if (Number.isFinite(time)) {
    return { mode: 'seek', seekTime: Math.min(Math.max(time, 0), TOTAL_SECONDS) };
  }
  const act = Number(params.get('act'));
  if (Number.isFinite(act)) {
    const entry = ACTS[act - 1];
    if (entry) return { mode: 'seek', seekTime: timeForBar(entry.startBar) };
  }
  return { mode: 'idle', seekTime: 0 };
}

/**
 * Build the ordered generator list for the loading screen.
 *
 * @param {{
 *   renderer: object,
 *   dispose: { register: (resource: object | function) => void },
 *   assets: { post: object|null, pbr: object|null, atlas: object|null, noise: object|null, noiseLut: object|null },
 *   scenes: Record<string, object>,
 *   initContext: object,
 *   factories: object,
 * }} options renderer and dispose are the shared seams; assets is the bag
 *   the generators fill; scenes is the registry; initContext is what every
 *   scene init receives ({ THREE, config, dispose }); factories are the
 *   injected gfx builders (contract rule 2 - no singletons), so the same
 *   list runs under node:test with mocks; the scenes init also receives the
 *   shared pbr set from the assets bag (the pbr-sets generator ran first).
 * @returns {{ name: string, run: (report: (fraction: number) => void) => Promise<void> }[] }
 *   One entry per generator, in load order. report(fraction) takes the
 *   generator's own progress in [0, 1]; the loading screen maps it onto
 *   the whole bar.
 */
// The post-chain generator: the bloom/final pass chain on the renderer.
function createPostProcessingGenerator({ renderer, dispose, assets, initContext, factories }) {
  return {
    name: 'post-processing',
    async run(report) {
      report(0);
      assets.post = await factories.createPostChain(initContext.THREE, renderer);
      dispose.register(assets.post.dispose);
      report(1);
    },
  };
}

// The pbr sets generator: the signal/ink texture sets, every texture
// uploaded and registered for the single teardown point.
function createPbrSetsGenerator({ renderer, dispose, assets, initContext, factories }) {
  return {
    name: 'pbr-sets',
    async run(report) {
      assets.pbr = await factories.createPbrTextureSets(initContext.THREE, renderer, {
        onProgress: report,
        yieldFrame: yieldToEventLoop,
      });
      for (const set of Object.values(assets.pbr)) {
        for (const texture of Object.values(set)) {
          renderer.initTexture(texture);
          dispose.register(texture);
        }
      }
    },
  };
}

// The SDF atlas generator: the glyph atlas data and its texture.
function createSdfAtlasGenerator({ renderer, dispose, assets, initContext, factories }) {
  return {
    name: 'sdf-atlas',
    async run(report) {
      report(0);
      const atlasData = factories.createSdfAtlasData({});
      assets.atlas = factories.createSdfAtlasTexture(initContext.THREE, renderer, atlasData);
      renderer.initTexture(assets.atlas);
      dispose.register(assets.atlas);
      report(1);
    },
  };
}

// The noise volume generator: the 3D noise and the cosine LUT textures.
function createNoiseVolumeGenerator({ renderer, dispose, assets, initContext, factories }) {
  return {
    name: 'noise-volume',
    async run(report) {
      report(0);
      assets.noise = factories.createNoiseVolumeTexture(initContext.THREE, factories.createNoiseVolumeData({}));
      assets.noiseLut = factories.createCosineLutTexture(initContext.THREE, factories.createCosineLutData({}));
      renderer.initTexture(assets.noise);
      dispose.register(assets.noise);
      renderer.initTexture(assets.noiseLut);
      dispose.register(assets.noiseLut);
      report(1);
    },
  };
}

// The scenes generator: every scene init (each gets the shared pbr set),
// then the transition director, which creation is cheap (no WebGL yet)
// and which needs the SDF atlas and the renderer this generator holds.
function createScenesGenerator({ renderer, dispose, assets, scenes, initContext }) {
  return {
    name: 'scenes',
    async run(report) {
      const entries = Object.entries(scenes);
      for (let index = 0; index < entries.length; index += 1) {
        report(index / entries.length);
        entries[index][1].init({ ...initContext, pbr: assets.pbr });
        // Yield between scene inits: the bar must paint between them.
        await yieldToEventLoop();
      }
      assets.transitions = createTransitionDirector({
        THREE: initContext.THREE,
        renderer,
        dispose,
        atlas: assets.atlas,
      });
      report(1);
    },
  };
}

export function buildStartupGenerators({ renderer, dispose, assets, scenes, initContext, factories }) {
  return [
    createPostProcessingGenerator({ renderer, dispose, assets, initContext, factories }),
    createPbrSetsGenerator({ renderer, dispose, assets, initContext, factories }),
    createSdfAtlasGenerator({ renderer, dispose, assets, initContext, factories }),
    createNoiseVolumeGenerator({ renderer, dispose, assets, initContext, factories }),
    createScenesGenerator({ renderer, dispose, assets, scenes, initContext }),
  ];
}
