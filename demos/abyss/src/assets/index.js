// Asset task registration: the loader runs these tasks with real progress
// and rAF yields; scenes consume the returned store via the scene context.

import { createDataTextures } from '../gfx/dataTextures.js';
import { createGrayScottAssets } from './grayScott.js';
import {
  generateSandPbr,
  generateBasaltPbr,
  generateNoise3D,
  generateTranslucencyLut,
  hexToRgb01,
} from './textures.js';
import {
  generateKelpRibbon,
  generateFishLoft,
  generateJellyBellProfile,
} from './geometry.js';

/** PBR set -> {albedo, normal, roughness} DataTextures (sRGB only on albedo). */
function pbrTextures(textures, set) {
  return {
    albedo: textures.create2D(set.albedo, { srgb: true }),
    normal: textures.create2D(set.normal),
    roughness: textures.create2D(set.roughness),
  };
}

// Param builders: the CONFIG assets blocks ARE the params (spread as-is);
// the builders add size/chunk fields and parse the color pairs. This is
// the wiring layer: config meets params here, keeping the generators pure.

/** Sand PBR params from CONFIG (the single tuning home). */
function createSandPbrParams(config) {
  const s = config.assets.sand;
  return { width: config.textures.pbr, height: config.textures.pbr,
    chunkRows: config.assets.chunkRows, ...s,
    albedoLow: hexToRgb01(s.albedoDeep), albedoHigh: hexToRgb01(s.albedoLight) };
}

/** Basalt PBR params from CONFIG (the single tuning home). */
function createBasaltPbrParams(config) {
  const b = config.assets.basalt;
  return { width: config.textures.pbr, height: config.textures.pbr,
    chunkRows: config.assets.chunkRows, ...b,
    albedoLow: hexToRgb01(b.albedoCrack), albedoHigh: hexToRgb01(b.albedoTop) };
}

/** Noise3D params from CONFIG; origin shifts the sampling (tiling variety). */
function createNoise3DParams(config) {
  return { size: config.textures.volumeNoise, ...config.assets.noise3D,
    origin: [0, 0, 0] };
}

/** LUT params from CONFIG (palette-driven jellyfish translucency ramp). */
function createLutParams(config) {
  const lut = config.assets.lut;
  return { size: config.textures.lut, chunkRows: config.assets.chunkRows,
    // Thin (t=0) glows bioluminescent; thick (t=1) fades to deep water.
    from: hexToRgb01(config.palette.bioluminescence),
    to: hexToRgb01(config.palette.abyssMid),
    alphaFrom: lut.alphaFrom, alphaTo: lut.alphaTo, gamma: lut.gamma };
}

/**
 * Creates the loader task list for every procedural asset plus the store
 * the tasks fill.
 * @param {object} deps {config: object, rng: () => number, registry: object,
 *   getRenderer: () => object} - getRenderer resolves lazily because the
 *   renderer is created by the loader's first task.
 * @returns {{tasks: Array<{name: string, weight: number,
 *   run: (report: (fraction: number) => void) => Promise<void>}>,
 *   assets: object}} Tasks and the in-place-filled assets store.
 */
export function createAssetTasks({ config, rng, registry, getRenderer }) {
  const assets = {
    noise3D: null,
    sand: null,
    basalt: null,
    coral: null,
    lut: null,
    kelp: null,
    fish: null,
    jellyBell: null,
  };
  let dataTextures = null;

  /** The adapter is built once, when the first task needs it (renderer live). */
  function adapter() {
    if (!dataTextures) {
      dataTextures = createDataTextures({ renderer: getRenderer().renderer, registry });
    }
    return dataTextures;
  }

  // Chunk yield: rAF first (real browsers: frame-aligned, wins the race at
  // ~16 ms); the timeout fallback keeps headless virtual-time runs moving
  // (no frame cadence there - D18); first resolve wins, the other is a no-op.
  const yieldFrame = () => new Promise((resolve) => {
    requestAnimationFrame(resolve);
    setTimeout(resolve, config.assets.yieldTimeoutMs);
  });

  /** Wraps the loader's sync report so generators can yield rAF per chunk. */
  function yieldingReport(report) {
    return async (fraction) => {
      report(fraction);
      await yieldFrame();
    };
  }

  const geometry = config.assets.geometry;
  const coralConfig = config.assets.coral;
  const tasks = [
    {
      name: 'volume noise 3D', weight: 1,
      run: (report) => generateNoise3D(createNoise3DParams(config), rng, yieldingReport(report))
        .then((field) => { assets.noise3D = adapter().create3D(field); }),
    },
    {
      name: 'sand PBR', weight: 4,
      run: (report) => generateSandPbr(createSandPbrParams(config), rng, yieldingReport(report))
        .then((set) => { assets.sand = pbrTextures(adapter(), set); }),
    },
    {
      name: 'basalt PBR', weight: 4,
      run: (report) => generateBasaltPbr(createBasaltPbrParams(config), rng, yieldingReport(report))
        .then((set) => { assets.basalt = pbrTextures(adapter(), set); }),
    },
    {
      name: 'coral Gray-Scott', weight: 4,
      run: (report) => {
        const grayScott = createGrayScottAssets({
          renderer: getRenderer().renderer,
          registry,
          config,
          rng,
          coral: {
            albedoLow: hexToRgb01(coralConfig.albedoLow),
            albedoHigh: hexToRgb01(coralConfig.albedoHigh),
            gamma: coralConfig.gamma,
          },
        });
        return grayScott.run(yieldingReport(report))
          .then((coral) => { assets.coral = coral; });
      },
    },
    {
      name: 'jellyfish LUT', weight: 1,
      run: (report) => generateTranslucencyLut(createLutParams(config), yieldingReport(report))
        .then((lut) => { assets.lut = adapter().createLut(lut); }),
    },
    {
      name: 'kelp geometry', weight: 1,
      run: async (report) => {
        report(0.25);
        await yieldFrame();
        assets.kelp = generateKelpRibbon(geometry.kelp, rng);
        report(1);
      },
    },
    {
      name: 'fish geometry', weight: 1,
      run: async (report) => {
        report(0.25);
        await yieldFrame();
        assets.fish = generateFishLoft(geometry.fish, rng);
        report(1);
      },
    },
    {
      name: 'jelly bell profile', weight: 1,
      run: async (report) => {
        report(0.25);
        await yieldFrame();
        assets.jellyBell = generateJellyBellProfile(geometry.jellyBell, rng);
        report(1);
      },
    },
  ];

  return { tasks, assets };
}