// Glyph table and SDF atlas contract: complete 5x7 table, deterministic
// bounded SDF data, values rise while approaching the ink.
import test from "node:test";
import assert from "node:assert/strict";
import { GLYPHS, generateGlyphAtlas } from "../src/core/glyphs.js";
import { mulberry32 } from "../src/core/rng.js";

const REQUIRED_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:-!?'".split("");

test("glyph table covers A-Z, 0-9 and the punctuation set", () => {
  for (const char of REQUIRED_CHARS) {
    assert.ok(Object.hasOwn(GLYPHS, char), `missing glyph: ${char}`);
  }
});

test("every bitmap is 7 rows of 5 cells drawn with # and .", () => {
  for (const [char, rows] of Object.entries(GLYPHS)) {
    assert.equal(rows.length, 7, `glyph ${char} must have 7 rows`);
    for (const row of rows) {
      assert.equal(row.length, 5, `glyph ${char} row must have 5 cells`);
      assert.match(row, /^[#.]{5}$/, `glyph ${char} row has invalid chars: ${row}`);
    }
  }
});

test("golden bitmaps pin A and the slashed zero", () => {
  assert.deepEqual(GLYPHS.A, [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"]);
  assert.deepEqual(GLYPHS["0"], [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."]);
});

test("atlas layout covers every glyph once at the spec cell size", () => {
  const atlas = generateGlyphAtlas({}, mulberry32(1));
  assert.equal(atlas.cellSize, 64);
  assert.equal(atlas.glyphOrder.length, Object.keys(GLYPHS).length);
  for (const char of REQUIRED_CHARS) {
    assert.ok(atlas.glyphOrder.includes(char), `glyph ${char} missing from atlas`);
  }
  assert.equal(atlas.data.length, atlas.width * atlas.height);
  assert.equal(atlas.width, atlas.columns * atlas.cellSize);
  assert.equal(atlas.height, atlas.rows * atlas.cellSize);
});

test("atlas SDF data is deterministic for equal inputs", () => {
  const a = generateGlyphAtlas({}, mulberry32(7));
  const b = generateGlyphAtlas({}, mulberry32(7));
  assert.deepEqual(a.data, b.data);
});

test("atlas values stay in [0, 1]", () => {
  const atlas = generateGlyphAtlas({ cellSize: 32 }, mulberry32(3));
  for (const value of atlas.data) {
    assert.ok(value >= 0 && value <= 1, `value out of range: ${value}`);
  }
});

test("each inked glyph cell contains both inside and outside values", () => {
  const atlas = generateGlyphAtlas({ cellSize: 32 }, mulberry32(3));
  const { cellSize, columns, width } = atlas;
  for (const [index, char] of atlas.glyphOrder.entries()) {
    const inked = GLYPHS[char].some((row) => row.includes("#"));
    if (!inked) {
      continue; // the space glyph is outside by design
    }
    const originX = (index % columns) * cellSize;
    const originY = Math.floor(index / columns) * cellSize;
    let hasInside = false;
    let hasOutside = false;
    for (let y = 0; y < cellSize && !(hasInside && hasOutside); y += 1) {
      for (let x = 0; x < cellSize; x += 1) {
        const value = atlas.data[(originY + y) * width + originX + x];
        if (value > 0.5) {
          hasInside = true;
        }
        if (value < 0.5) {
          hasOutside = true;
        }
      }
    }
    assert.ok(hasInside, `glyph ${char} has no inside values`);
    assert.ok(hasOutside, `glyph ${char} has no outside values`);
  }
});

test("SDF values rise monotonically while approaching the I stem", () => {
  const atlas = generateGlyphAtlas({ cellSize: 32 }, mulberry32(3));
  const index = atlas.glyphOrder.indexOf("I");
  const originX = (index % atlas.columns) * atlas.cellSize;
  const originY = Math.floor(index / atlas.columns) * atlas.cellSize;
  const middleRow = Math.floor(atlas.cellSize / 2);
  const values = [];
  for (let x = 0; x < atlas.cellSize; x += 1) {
    values.push(atlas.data[(originY + middleRow) * atlas.width + originX + x]);
  }
  const edge = values.findIndex((value) => value >= 0.5);
  assert.ok(edge > 0, "no ink edge found on the middle row");
  for (let x = 1; x < edge; x += 1) {
    assert.ok(values[x] >= values[x - 1], `value dropped approaching the stem at x=${x}`);
  }
});