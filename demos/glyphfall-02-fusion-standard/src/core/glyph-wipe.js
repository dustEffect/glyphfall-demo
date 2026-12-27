// Center-out timing shared by the CPU reference and SDF-grid transition shader.
const GRID_SIDE = 8;

function smoothstep(low, high, value) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluate the SDF-grid transition at normalized screen coordinates.
 * @param {number} x Horizontal position in 0..1.
 * @param {number} y Vertical position in 0..1.
 * @param {number} progress Transition progress in 0..1.
 * @param {number} sdf Glyph SDF sample in 0..1.
 * @returns {number} Incoming scene coverage in 0..1.
 */
export function glyphWipeCoverage(x, y, progress, sdf) {
  const gx = x * GRID_SIDE, gy = y * GRID_SIDE;
  const cx = Math.floor(gx), cy = Math.floor(gy);
  const radius = Math.hypot(cx + 0.5 - 4, cy + 0.5 - 4) / Math.hypot(4, 4);
  const scale = Math.max(0, Math.min(1, progress * 2 - radius));
  const u = (gx - cx - 0.5) / Math.max(scale, 0.001) + 0.5;
  const v = (gy - cy - 0.5) / Math.max(scale, 0.001) + 0.5;
  const mask = scale > 0 && u >= 0 && u <= 1 && v >= 0 && v <= 1 ? smoothstep(0.46, 0.54, sdf) : 0;
  const finish = smoothstep(0.85, 1, progress);
  return mask + (1 - mask) * finish;
}

/** GLSL equivalent of glyphWipeCoverage, sampling the packed vertical SDF atlas. */
export const GLYPH_WIPE_GLSL = /* glsl */ `
float glyphWipe(vec2 uv, float progress) {
  vec2 grid = uv * 8.0;
  vec2 cell = floor(grid);
  float radius = length(cell + 0.5 - vec2(4.0)) / length(vec2(4.0));
  float scale = clamp(progress * 2.0 - radius, 0.0, 1.0);
  vec2 glyphUv = (fract(grid) - 0.5) / max(scale, 0.001) + 0.5;
  float inside = step(0.0, glyphUv.x) * step(glyphUv.x, 1.0)
    * step(0.0, glyphUv.y) * step(glyphUv.y, 1.0) * step(0.00001, scale);
  float index = mod(cell.y * 8.0 + cell.x, glyphCount);
  vec2 atlasUv = vec2(clamp(glyphUv.x, 0.001, 0.999),
    (index + clamp(glyphUv.y, 0.001, 0.999)) / glyphCount);
  float glyph = smoothstep(0.46, 0.54, texture2D(glyphAtlas, atlasUv).r) * inside;
  return mix(glyph, 1.0, smoothstep(0.85, 1.0, progress));
}`;
