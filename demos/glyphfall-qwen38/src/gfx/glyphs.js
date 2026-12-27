/**
 * The demo's own vector font: 5x7 stroke polylines plus the small-beveled
 * extruded geometry Act 1's InstancedMesh falls. THREE is injected, never
 * imported.
 */

/** Columns of the glyph grid: strokes live at integer x in [0, 4]. */
export const GLYPH_GRID_WIDTH = 5;

/** Rows of the glyph grid: strokes live at integer y in [0, 6]. */
export const GLYPH_GRID_HEIGHT = 7;

/** Stroke span in grid units (one cell less than the grid, per axis). */
export const GRID_SPAN_X = GLYPH_GRID_WIDTH - 1;
export const GRID_SPAN_Y = GLYPH_GRID_HEIGHT - 1;

/** Half the stroke width in grid units; the SDF atlas shares it. */
export const STROKE_HALF_WIDTH = 0.21;

/**
 * The font table (A-Z, 0-9 and the data-stripe symbols). Each glyph is a
 * list of polyline paths; every path is flat [x0, y0, x1, y1, ...] on the
 * 5x7 grid, and a 2-point path is a dot.
 */
export const GLYPH_TABLE = Object.freeze({
  A: [[0, 6, 0, 1, 2, 0, 4, 1, 4, 6], [0, 3, 4, 3]],
  B: [[0, 6, 0, 0, 3, 0, 4, 1, 3, 3, 0, 3], [3, 3, 4, 4, 4, 5, 3, 6, 0, 6]],
  C: [[4, 1, 3, 0, 1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5]],
  D: [[0, 6, 0, 0, 2, 0, 4, 2, 4, 4, 2, 6, 0, 6]],
  E: [[4, 0, 0, 0, 0, 6, 4, 6], [0, 3, 3, 3]],
  F: [[0, 6, 0, 0, 4, 0], [0, 3, 3, 3]],
  G: [[4, 1, 3, 0, 1, 0, 0, 1, 0, 5, 1, 6, 4, 6, 4, 3, 2, 3]],
  H: [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]],
  I: [[0, 0, 4, 0], [2, 0, 2, 6], [0, 6, 4, 6]],
  J: [[0, 0, 4, 0, 4, 5, 3, 6, 1, 6, 0, 5]],
  K: [[0, 0, 0, 6], [4, 0, 1, 3, 4, 6]],
  L: [[0, 0, 0, 6, 4, 6]],
  M: [[0, 6, 0, 0, 2, 3, 4, 0, 4, 6]],
  N: [[0, 6, 0, 0, 4, 6, 4, 0]],
  O: [[1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0]],
  P: [[0, 6, 0, 0, 3, 0, 4, 1, 4, 2, 3, 3, 0, 3]],
  Q: [[1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0], [2, 4, 4, 6]],
  R: [[0, 6, 0, 0, 3, 0, 4, 1, 4, 2, 3, 3, 0, 3], [2, 3, 4, 6]],
  S: [[4, 0, 1, 0, 0, 1, 0, 2, 1, 3, 3, 3, 4, 4, 4, 5, 3, 6, 0, 6]],
  T: [[0, 0, 4, 0], [2, 0, 2, 6]],
  U: [[0, 0, 0, 5, 1, 6, 3, 6, 4, 5, 4, 0]],
  V: [[0, 0, 1, 4, 2, 6, 3, 4, 4, 0]],
  W: [[0, 0, 0, 6, 2, 3, 4, 6, 4, 0]],
  X: [[0, 0, 4, 6], [4, 0, 0, 6]],
  Y: [[0, 0, 2, 3, 4, 0], [2, 3, 2, 6]],
  Z: [[0, 0, 4, 0, 0, 6, 4, 6]],
  0: [[1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0], [1, 5, 3, 1]],
  1: [[1, 1, 2, 0, 2, 6], [0, 6, 4, 6]],
  2: [[0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 0, 6, 4, 6]],
  3: [[0, 0, 4, 0, 2, 3, 4, 3, 4, 5, 3, 6, 0, 6]],
  4: [[3, 6, 3, 0, 0, 4, 4, 4]],
  5: [[4, 0, 0, 0, 0, 3, 3, 3, 4, 4, 4, 5, 3, 6, 0, 6]],
  6: [[4, 0, 1, 0, 0, 2, 0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3]],
  7: [[0, 0, 4, 0, 1, 6]],
  8: [[1, 0, 3, 0, 4, 1, 4, 2, 3, 3, 1, 3, 0, 2, 0, 1, 1, 0], [1, 3, 3, 3, 4, 4, 4, 5, 3, 6, 1, 6, 0, 5, 0, 4, 1, 3]],
  9: [[4, 3, 1, 3, 0, 2, 0, 1, 1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 0, 6]],
  '.': [[2, 6]],
  ',': [[2, 5, 1, 6]],
  ':': [[2, 2], [2, 6]],
  ';': [[2, 2], [2, 5, 1, 6]],
  '!': [[2, 0, 2, 4], [2, 6]],
  '?': [[0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 2, 4, 2, 5], [2, 6]],
  '+': [[0, 3, 4, 3], [2, 1, 2, 5]],
  '-': [[0, 3, 4, 3]],
  '/': [[0, 6, 4, 0]],
  '(': [[3, 0, 1, 1, 0, 3, 1, 5, 3, 6]],
  ')': [[1, 0, 3, 1, 4, 3, 3, 5, 1, 6]],
});

/**
 * The canonical font order (the atlas fills its cells in this order):
 * A-Z, 0-9, then the data-stripe symbols. Explicit because object key
 * order would sort the digit-like keys first.
 */
export const GLYPH_LIST = Object.freeze([
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  '.', ',', ':', ';', '!', '?', '+', '-', '/', '(', ')',
]);

function toWorld(gridX, gridY) {
  return [
    (gridX - GRID_SPAN_X / 2) / GRID_SPAN_Y,
    (GRID_SPAN_Y / 2 - gridY) / GRID_SPAN_Y,
  ];
}

function makeDotShape(THREE, gridX, gridY, radius) {
  const [centerX, centerY] = toWorld(gridX, gridY);
  const shape = new THREE.Shape();
  for (let point = 0; point < 8; point += 1) {
    const angle = (point / 8) * Math.PI * 2;
    const x = centerX + Math.cos(angle) * radius;
    const y = centerY + Math.sin(angle) * radius;
    if (point === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

/**
 * Turn the font's stroke polylines into closed outline shapes: every
 * segment becomes an offset quad (stroke thickness = 2 * STROKE_HALF_WIDTH)
 * and a 2-point path becomes an octagonal dot.
 * @param {object} THREE The injected three.js namespace (Shape).
 * @param {number[][]} paths The glyph's flat polyline paths.
 * @returns {THREE.Shape[]} One closed shape per stroke segment.
 */
function buildShapes(THREE, paths) {
  const shapes = [];
  const offset = STROKE_HALF_WIDTH;
  for (const path of paths) {
    if (path.length === 2) {
      shapes.push(makeDotShape(THREE, path[0], path[1], offset / GRID_SPAN_Y));
      continue;
    }
    for (let index = 0; index + 3 < path.length; index += 2) {
      const x1 = path[index], y1 = path[index + 1];
      const x2 = path[index + 2], y2 = path[index + 3];
      const length = Math.hypot(x2 - x1, y2 - y1) || 1;
      const nx = -((y2 - y1) / length) * offset;
      const ny = ((x2 - x1) / length) * offset;
      const shape = new THREE.Shape();
      const corners = [
        toWorld(x1 + nx, y1 + ny),
        toWorld(x2 + nx, y2 + ny),
        toWorld(x2 - nx, y2 - ny),
        toWorld(x1 - nx, y1 - ny),
      ];
      shape.moveTo(...corners[0]);
      for (let corner = 1; corner < corners.length; corner += 1) shape.lineTo(...corners[corner]);
      shape.closePath();
      shapes.push(shape);
    }
  }
  return shapes;
}

/**
 * Extrude one font glyph into the geometry Act 1's InstancedMesh
 * instances: the stroke shapes plus a small bevel.
 * @param {object} THREE The injected three.js namespace (Shape, ExtrudeGeometry).
 * @param {{ character: string, depth?: number, bevelSize?: number, bevelSegments?: number }} params The glyph and extrusion sizes in world units.
 * @returns {object} The THREE.ExtrudeGeometry of the glyph.
 */
export function createGlyphExtrudeGeometry(THREE, { character, depth = 0.13, bevelSize = 0.008, bevelSegments = 1 } = {}) {
  const paths = GLYPH_TABLE[character];
  if (!paths) throw new RangeError(`Unsupported glyph: ${character}`);
  const shapes = buildShapes(THREE, paths);
  return new THREE.ExtrudeGeometry(shapes, {
    depth,
    bevelEnabled: true,
    bevelSize,
    bevelThickness: bevelSize,
    bevelSegments,
    steps: 1,
  });
}
