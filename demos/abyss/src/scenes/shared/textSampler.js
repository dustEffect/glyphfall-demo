// "ABYSS" text target sampler: glyph pixels of an offscreen canvas become
// world-space convergence targets; deterministic cycling with seeded jitter.

/**
 * Fills world-space targets in place: deterministic cycling through the
 * glyph pixels (scanline order) with seeded jitter.
 * @param {Float32Array} targets Output buffer (targetCount * 3), mutated.
 * @param {number[]} glyphPixels Flat [x, y, ...] pairs of glyph pixels.
 * @param {object} params Sampler params (canvas sizes, width, height, jitter,
 *   targetCount).
 * @param {object} placement Plane basis {center, right, up} in world space.
 * @param {() => number} rng Seeded PRNG (deterministic jitter).
 */
function fillTargets(targets, glyphPixels, params, placement, rng) {
  const { center, right, up } = placement;
  const pointCount = glyphPixels.length / 2;
  for (let i = 0; i < params.targetCount; i += 1) {
    // Deterministic cycling through the glyph pixels (scanline order).
    const pixel = (i % pointCount) * 2;
    const localX = (glyphPixels[pixel] / params.canvasWidth - 0.5) * params.width
      + (rng() - 0.5) * params.jitter;
    // Canvas y grows downward; the plane's up axis grows upward.
    const localY = (0.5 - glyphPixels[pixel + 1] / params.canvasHeight) * params.height
      + (rng() - 0.5) * params.jitter;
    targets[i * 3] = center[0] + right[0] * localX + up[0] * localY;
    targets[i * 3 + 1] = center[1] + right[1] * localX + up[1] * localY;
    targets[i * 3 + 2] = center[2] + right[2] * localX + up[2] * localY;
  }
}

/**
 * Samples text glyph pixels into world-space plane targets.
 * @param {string} text Text to render (e.g. "ABYSS").
 * @param {object} params {canvasWidth: number, canvasHeight: number,
 *   threshold: number (0..255 glyph alpha), font: string, targetCount:
 *   number, width: number (plane metres), height: number, jitter: number
 *   (metres)}.
 * @param {object} placement {center: number[3], right: number[3],
 *   up: number[3]} - the plane basis in world space.
 * @param {() => number} rng Seeded PRNG (deterministic jitter).
 * @returns {Float32Array} targetCount * 3 world-space targets.
 * @throws {Error} When no glyph pixel passes the threshold (the loader
 *   error path shows the message; the demo never shows a blank screen).
 */
export function sampleTextTargets(text, params, placement, rng) {
  const canvas = document.createElement('canvas');
  canvas.width = params.canvasWidth;
  canvas.height = params.canvasHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#000000';
  context.fillRect(0, 0, params.canvasWidth, params.canvasHeight);
  context.fillStyle = '#ffffff';
  context.font = params.font;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, params.canvasWidth / 2, params.canvasHeight / 2);
  const pixels = context.getImageData(
    0, 0, params.canvasWidth, params.canvasHeight).data;
  // Zero the temp canvas immediately (contract: free temp canvas memory).
  canvas.width = 0;
  canvas.height = 0;

  const glyphPixels = [];
  for (let y = 0; y < params.canvasHeight; y += 1) {
    for (let x = 0; x < params.canvasWidth; x += 1) {
      if (pixels[(y * params.canvasWidth + x) * 4] >= params.threshold) {
        glyphPixels.push(x, y);
      }
    }
  }
  const pointCount = glyphPixels.length / 2;
  if (pointCount === 0) {
    throw new Error('text sampler: no glyph pixels found for "' + text + '"');
  }

  const targets = new Float32Array(params.targetCount * 3);
  fillTargets(targets, glyphPixels, params, placement, rng);
  return targets;
}