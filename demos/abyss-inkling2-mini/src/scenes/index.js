// Scene registry. Adding a 4th scene = one new file + one entry below + one
// timeline entry (core/timeline.js).
import { createDescentScene } from "./descentScene.js";
import { createReefScene } from "./reefScene.js";
import { createMedusaScene } from "./medusaScene.js";
import { createFissureScene } from "./fissureScene.js";

export const SCENES = {
  descent: createDescentScene,
  reef: createReefScene,
  medusa: createMedusaScene,
  fissure: createFissureScene,
};

export const SCENE_IDS = Object.keys(SCENES);
