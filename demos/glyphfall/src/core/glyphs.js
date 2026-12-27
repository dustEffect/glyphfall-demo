// 5x7 glyph table (A-Z, 0-9, punctuation) and the packed SDF atlas
// generator: pure over (params, rng); no DOM, no three (core layer).

const GLYPH_WIDTH = 5;
const GLYPH_HEIGHT = 7;
const INK = "#";
const DEFAULT_CELL_SIZE = 64; // spec: one 64x64 SDF per glyph

/**
 * Glyph bitmaps: 7 rows of 5 cells, "#" ink and "." empty. Atlas order is
 * glyphOrder (object keys sort with numeric-like keys first, so consumers
 * must index through glyphOrder, never assume table order).
 */
export const GLYPHS = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".###."],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#...#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  0: [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  1: ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  2: [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  3: ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  4: ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  5: ["#####", "#....", "#....", "####.", "....#", "#...#", ".###."],
  6: [".###.", "#...#", "#....", "####.", "#...#", "#...#", ".###."],
  7: ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  8: [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  9: [".###.", "#...#", "#...#", ".####", "....#", "#...#", ".###."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  ",": [".....", ".....", ".....", ".....", ".##..", ".##..", ".#..."],
  ":": [".....", ".....", ".##..", ".##..", ".....", ".##..", ".##.."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  "?": [".###.", "#...#", "....#", "...#.", "..#..", ".....", "..#.."],
  "'": ["..#..", "..#..", ".#...", ".....", ".....", ".....", "....."],
};

/**
 * Generates the packed SDF atlas: one cellSize x cellSize signed distance
 * field per glyph, laid out row-major. Values are in [0, 1]: 0.5 marks the
 * glyph edge, above is inside the ink, below is outside; the field
 * saturates `spread` pixels from the edge. Wrap the result into a
 * DataTexture at the consumption site (generators stay pure).
 * @param {{ cellSize?: number, spread?: number }} [params] cellSize: cell edge in pixels (default 64); spread: pixels at which the field saturates (default cellSize / 8)
 * @param {() => number} _rng seeded generator; part of the (params, rng) generator contract, not consumed: SDFs are deterministic geometry
 * @returns {{ cellSize: number, columns: number, rows: number, width: number, height: number, glyphOrder: string[], data: Float32Array }} atlas data; cell of glyph i starts at ((i % columns) * cellSize, floor(i / columns) * cellSize)
 */
export function generateGlyphAtlas(params = {}, _rng) {
  const cellSize = params.cellSize ?? DEFAULT_CELL_SIZE;
  if (!Number.isInteger(cellSize) || cellSize <= 0) {
    throw new Error(`cellSize must be a positive integer, got ${cellSize}`);
  }
  const spread = params.spread ?? cellSize / 8;
  if (!(spread > 0)) {
    throw new Error(`spread must be positive, got ${spread}`);
  }
  const glyphOrder = Object.keys(GLYPHS);
  const columns = Math.ceil(Math.sqrt(glyphOrder.length));
  const rows = Math.ceil(glyphOrder.length / columns);
  const width = columns * cellSize;
  const height = rows * cellSize;
  const data = new Float32Array(width * height);
  glyphOrder.forEach((char, index) => {
    const originX = (index % columns) * cellSize;
    const originY = Math.floor(index / columns) * cellSize;
    fillGlyphCell(data, width, cellSize, originX, originY, GLYPHS[char], spread);
  });
  return { cellSize, columns, rows, width, height, glyphOrder, data };
}

// Rasterizes one bitmap into a cell and writes its signed SDF values.
// Distance search is brute force over boundary pixels only: the nearest
// opposite-class pixel of any pixel is always a boundary pixel, so the
// lists stay exact while being far smaller than the full cell.
function fillGlyphCell(data, atlasWidth, cellSize, originX, originY, bitmap, spread) {
  const mask = rasterize(bitmap, cellSize);
  const inkEdge = collectEdge(mask, cellSize, true);
  const outEdge = collectEdge(mask, cellSize, false);
  const saturation = spread * spread;
  for (let y = 0; y < cellSize; y += 1) {
    for (let x = 0; x < cellSize; x += 1) {
      const i = y * cellSize + x;
      const ink = mask[i] === 1;
      const edge = ink ? outEdge : inkEdge;
      let value;
      if (edge.length === 0) {
        value = ink ? 1 : 0; // whole cell of one class: saturate
      } else {
        let best = Infinity;
        for (let b = 0; b < edge.length; b += 2) {
          const dx = edge[b] - x;
          const dy = edge[b + 1] - y;
          const d2 = dx * dx + dy * dy;
          if (d2 < best) {
            best = d2;
          }
        }
        const t = best >= saturation ? (ink ? 1 : -1) : (ink ? 1 : -1) * Math.sqrt(best / saturation);
        value = 0.5 + 0.5 * t;
      }
      data[(originY + y) * atlasWidth + originX + x] = value;
    }
  }
}

// Maps the 5x7 bitmap onto the cell: cell (cx, cy) covers pixels
// [floor(cx * cellSize / 5), floor((cx + 1) * cellSize / 5)), so the
// glyph fills the cell exactly at any cellSize.
function rasterize(bitmap, cellSize) {
  const mask = new Uint8Array(cellSize * cellSize);
  for (let cy = 0; cy < GLYPH_HEIGHT; cy += 1) {
    const y0 = Math.floor((cy * cellSize) / GLYPH_HEIGHT);
    const y1 = Math.floor(((cy + 1) * cellSize) / GLYPH_HEIGHT);
    for (let cx = 0; cx < GLYPH_WIDTH; cx += 1) {
      if (bitmap[cy][cx] !== INK) {
        continue;
      }
      const x0 = Math.floor((cx * cellSize) / GLYPH_WIDTH);
      const x1 = Math.floor(((cx + 1) * cellSize) / GLYPH_WIDTH);
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          mask[y * cellSize + x] = 1;
        }
      }
    }
  }
  return mask;
}

// Collects boundary pixels of one class as flat [x, y, ...] pairs: ink
// pixels facing outside (wantInk true) or outside pixels facing ink.
// Pixels on the cell border count as facing the other class, which keeps
// glyphs that touch the border exact without special cases.
function collectEdge(mask, cellSize, wantInk) {
  const edge = [];
  for (let y = 0; y < cellSize; y += 1) {
    for (let x = 0; x < cellSize; x += 1) {
      const i = y * cellSize + x;
      if ((mask[i] === 1) !== wantInk) {
        continue;
      }
      let boundary = x === 0 || y === 0 || x === cellSize - 1 || y === cellSize - 1;
      for (let dy = -1; dy <= 1 && !boundary; dy += 1) {
        for (let dx = -1; dx <= 1 && !boundary; dx += 1) {
          if (dx === 0 && dy === 0) {
            continue;
          }
          const ny = y + dy;
          const nx = x + dx;
          if (nx < 0 || ny < 0 || nx >= cellSize || ny >= cellSize) {
            continue;
          }
          boundary = mask[ny * cellSize + nx] !== mask[i];
        }
      }
      if (boundary) {
        edge.push(x, y);
      }
    }
  }
  return edge;
}