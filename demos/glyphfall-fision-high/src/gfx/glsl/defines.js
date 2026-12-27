// Turns config numbers into GLSL #define lines, so shaders carry no magic numbers (C:56)
// and every tunable still lives only in src/core/config.js.

/** GLSL vector sizes a JS array may map to. */
const MIN_VECTOR_SIZE = 2;
const MAX_VECTOR_SIZE = 4;
/** Macro names: upper snake case, so they never clash with camelCase GLSL identifiers. */
const NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;

/**
 * Float literal that GLSL ES 3.0 reads as float: always with a dot, in parentheses when
 * negative so `a-NAME` cannot turn into the `--` operator after macro expansion.
 * @param {number} value Finite number.
 * @returns {string}
 */
function formatFloat(value) {
  if (!Number.isFinite(value)) throw new RangeError(`GLSL define needs a finite number, got ${value}`);
  let text = String(value);
  if (!text.includes('.')) {
    const exponentAt = text.indexOf('e');
    text = exponentAt < 0 ? `${text}.0` : `${text.slice(0, exponentAt)}.0${text.slice(exponentAt)}`;
  }
  return value < 0 ? `(${text})` : text;
}

/**
 * GLSL text of one define value.
 * @param {string} name Macro name, for the error message.
 * @param {number | bigint | boolean | number[]} value
 * @returns {string}
 */
function formatValue(name, value) {
  if (typeof value === 'number') return formatFloat(value);
  if (typeof value === 'bigint') return value < 0n ? `(${value})` : String(value);
  if (typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.length >= MIN_VECTOR_SIZE && value.length <= MAX_VECTOR_SIZE) {
    return `vec${value.length}(${value.map(formatFloat).join(', ')})`;
  }
  throw new TypeError(`GLSL define ${name}: unsupported value ${String(value)}`);
}

/**
 * Builds `#define NAME value` lines for a shader prefix.
 * Numbers always become floats (`8` -> `8.0`); pass a BigInt (`BigInt(config.mandelbulb.maxSteps)`)
 * for an int such as a loop bound; booleans become true/false; arrays of 2-4 numbers become vecN.
 * @param {Record<string, number | bigint | boolean | number[]>} constants Upper snake case names.
 * @returns {string} One line per constant, ending with a newline.
 * @throws {TypeError} On a bad name or an unsupported value.
 */
export function defineBlock(constants) {
  return Object.entries(constants).map(([name, value]) => {
    if (!NAME_PATTERN.test(name)) throw new TypeError(`GLSL define name must be UPPER_SNAKE_CASE: ${name}`);
    return `#define ${name} ${formatValue(name, value)}\n`;
  }).join('');
}
