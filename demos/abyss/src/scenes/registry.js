// Scene id -> factory map: adding a scene = 1 new file + 1 line here +
// 1 timeline entry.

import { createDescentScene } from './descent.js';
import { createReefScene } from './reef.js';
import { createAbyssScene } from './abyss.js';

export const SCENE_FACTORIES = {
  descent: createDescentScene,
  reef: createReefScene,
  abyss: createAbyssScene,
};