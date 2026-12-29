// Scene context factory for scene.init().
import { mulberry32 } from "../core/prng.js";

// Build the per-scene ctx passed to scene.init().
// @param {object} opts
// @returns {object} ctx { resources, config, rng, features, camera, renderer, textures, onProgress, width, height }
export function buildSceneContext(opts) {
  const { resources, features, camera, renderer, textures, id, onProgress, width, height } = opts;
  return {
    resources,
    config: {
      audio: {
        analyserFftSize: 2048, analyserSmoothing: 0.8,
        reverbSeconds: 2.5, delayFeedback: 0.35,
        lowBandRange: [20, 150], midBandRange: [150, 2000], highBandRange: [2000, 12000],
        lookaheadMs: 25, horizonMs: 100, kickDecay: 0.25, maxHold: 1.2,
      },
    },
    rng: mulberry32(1337 + id.length),
    features,
    camera,
    renderer,
    textures,
    onProgress: onProgress ?? (() => {}),
    width,
    height,
  };
}
