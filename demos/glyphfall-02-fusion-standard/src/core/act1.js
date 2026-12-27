// Deterministic glyph layout and fall timing for Act One.
import { createRandom } from './random.js';

/**
 * Lay out text across normalized scene coordinates.
 * @param {string} text Glyphs to place.
 * @param {number} seed Deterministic unsigned seed.
 * @returns {Array<{character:string,x:number,y:number,z:number,rotation:number,delay:number}>} Layout with delays in seconds.
 */
export function buildGlyphLayout(text, seed) {
  const random = createRandom(seed);
  return Array.from(text, (character, index) => ({
    character,
    x: text.length > 1 ? -0.8 + 1.6 * index / (text.length - 1) : 0,
    y: -0.65 + random() * 0.15,
    z: random() * 0.3 - 0.15,
    rotation: (random() - 0.5) * 0.2,
    delay: index * 0.5 + random() * 0.1,
  }));
}

/**
 * Evaluate a bounded fall without depending on frame rate.
 * @param {{y:number,delay:number}} layoutEntry Target height and delay in seconds.
 * @param {number} elapsedSeconds Elapsed seconds in the act.
 * @param {readonly number[]} kickTimes Sorted absolute kick times in seconds.
 * @returns {{y:number,settled:boolean}} Height and landing state.
 */
export function getGlyphDropPosition(layoutEntry, elapsedSeconds, kickTimes) {
  let index = 0;
  while (index < kickTimes.length && kickTimes[index] < layoutEntry.delay) index += 1;
  const elapsed = elapsedSeconds - (kickTimes[index] ?? Infinity);
  if (elapsed < 0) return { y: 1, settled: false };
  const fraction = Math.min(1, elapsed);
  const eased = 1 - (1 - fraction) * (1 - fraction);
  return { y: 1 + (layoutEntry.y - 1) * eased, settled: fraction === 1 };
}
