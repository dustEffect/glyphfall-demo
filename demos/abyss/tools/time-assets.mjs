// Startup-budget measurement (T4 acceptance criterion 4): times the pure
// generators at the real CONFIG sizes (1024^2 PBR sets, 32^3 noise, ...)
// with node timers, sequentially like the loader runs them. The GPU
// Gray-Scott task needs WebGL and is covered by the headless browser
// check instead (full boot verified green). Run from the run folder:
//   node tools/time-assets.mjs
import { performance } from 'node:perf_hooks';
import { CONFIG } from '../src/core/config.js';
import { createRng } from '../src/core/prng.js';
import {
  generateSandPbr,
  generateBasaltPbr,
  generateNoise3D,
  generateTranslucencyLut,
  hexToRgb01,
} from '../src/assets/textures.js';
import {
  generateKelpRibbon,
  generateFishLoft,
  generateJellyBellProfile,
} from '../src/assets/geometry.js';

// One shared rng consumed in task order, exactly like main.js wires it.
const rng = createRng(CONFIG.seed);

// Param construction mirrors src/assets/index.js (the wiring layer).
const pbr = CONFIG.textures.pbr;
const chunkRows = CONFIG.assets.chunkRows;
const sandParams = {
  width: pbr, height: pbr, chunkRows, ...CONFIG.assets.sand,
  albedoLow: hexToRgb01(CONFIG.assets.sand.albedoDeep),
  albedoHigh: hexToRgb01(CONFIG.assets.sand.albedoLight),
};
const basaltParams = {
  width: pbr, height: pbr, chunkRows, ...CONFIG.assets.basalt,
  albedoLow: hexToRgb01(CONFIG.assets.basalt.albedoCrack),
  albedoHigh: hexToRgb01(CONFIG.assets.basalt.albedoTop),
};
const noiseParams = {
  size: CONFIG.textures.volumeNoise, ...CONFIG.assets.noise3D, origin: [0, 0, 0],
};
const lutParams = {
  size: CONFIG.textures.lut, chunkRows,
  from: hexToRgb01(CONFIG.palette.bioluminescence),
  to: hexToRgb01(CONFIG.palette.abyssMid),
  alphaFrom: CONFIG.assets.lut.alphaFrom,
  alphaTo: CONFIG.assets.lut.alphaTo,
  gamma: CONFIG.assets.lut.gamma,
};
const geometry = CONFIG.assets.geometry;

const steps = [
  ['volume noise 3D', () => generateNoise3D(noiseParams, rng)],
  ['sand PBR', () => generateSandPbr(sandParams, rng)],
  ['basalt PBR', () => generateBasaltPbr(basaltParams, rng)],
  ['jellyfish LUT', () => generateTranslucencyLut(lutParams)],
  ['kelp geometry', () => generateKelpRibbon(geometry.kelp, rng)],
  ['fish geometry', () => generateFishLoft(geometry.fish, rng)],
  ['jelly bell profile', () => generateJellyBellProfile(geometry.jellyBell, rng)],
];

let totalMs = 0;
let chain = Promise.resolve();
for (const [label, run] of steps) {
  chain = chain.then(() => {
    const start = performance.now();
    // Geometry generators are sync; Promise.resolve normalizes both kinds.
    return Promise.resolve(run()).then(() => {
      const ms = performance.now() - start;
      totalMs += ms;
      console.log(label.padEnd(20), ms.toFixed(1).padStart(8) + ' ms');
    });
  });
}
chain.then(() => {
  const budgetMs = CONFIG.startupBudgetSeconds * 1000;
  console.log('-'.repeat(30));
  console.log('TOTAL pure generators'.padEnd(20), totalMs.toFixed(1).padStart(8) + ' ms');
  console.log('budget'.padEnd(20), String(budgetMs).padStart(8) + ' ms',
    totalMs < budgetMs ? '(within budget)' : '(OVER BUDGET)');
  console.log('GPU Gray-Scott (800 iterations) runs in the browser;');
  console.log('the headless boot check covers it (see docs/PREFLIGHT.md).');
});