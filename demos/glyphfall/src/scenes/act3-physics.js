// Act 3 pure logic: attractor morph weights, simulation uniform layout,
// particle auto-reduce rules, seed layout and palette/half-float encoders.
// No DOM, no three and no imports: everything here runs under `node --test`.

/** Morph schedule: each attractor holds for this fraction of its slot,
 * then smoothstep-morphs into the next one. */
export const ATTRACTOR_MORPH = Object.freeze({ holdFraction: 0.6 });

const ATTRACTOR_KEYS = Object.freeze(["lorenz", "aizawa", "thomas"]);

// Seed cloud: the wide z band covers the Lorenz basin; the other attractors
// pull everything into their own basins once the morph reaches them. Exported
// because the GLSL reseed in the scene shares these numbers (one source).
export const SEED_SPREAD_XY = 8; // world units, half width in x/y
export const SEED_Z_MIN = -6; // world units
export const SEED_Z_MAX = 26; // world units

/**
 * Blend weights of the three attractors at a morph phase: hold, then
 * smoothstep-morph into the next attractor; weights always sum to 1.
 * @param {number} phase morph phase in [0, 3] (3 = final hold on Thomas)
 * @param {{ lorenz: number, aizawa: number, thomas: number }} [out] preallocated target
 * @returns {{ lorenz: number, aizawa: number, thomas: number }} the weights (mutated `out` when given)
 */
export function attractorWeights(phase, out = { lorenz: 0, aizawa: 0, thomas: 0 }) {
  const p = Math.min(Math.max(phase, 0), 3);
  const from = Math.min(Math.floor(p), 2);
  const raw = Math.min(
    Math.max((p - from - ATTRACTOR_MORPH.holdFraction) / (1 - ATTRACTOR_MORPH.holdFraction), 0),
    1,
  );
  const eased = raw * raw * (3 - 2 * raw); // smoothstep
  out.lorenz = 0;
  out.aizawa = 0;
  out.thomas = 0;
  out[ATTRACTOR_KEYS[from]] = 1 - eased;
  out[ATTRACTOR_KEYS[Math.min(from + 1, 2)]] += eased;
  return out;
}

/**
 * Maps act-local seconds to the morph phase: one full pass through the three
 * attractors over the act duration, clamped at both ends.
 * @param {number} localSeconds seconds since the act start
 * @param {number} durationSeconds act duration in seconds
 * @returns {number} phase in [0, 3]
 */
export function morphPhase(localSeconds, durationSeconds) {
  const t = Math.min(Math.max(localSeconds, 0), durationSeconds);
  return (3 * t) / durationSeconds;
}

/**
 * Uniform layout of the attractor simulation pass, in binding order: the
 * scene builds its three.js uniforms from this data (one entry per uniform).
 */
export const SIM_UNIFORM_LAYOUT = Object.freeze([
  Object.freeze({ name: "uTime", type: "float" }),
  Object.freeze({ name: "uDelta", type: "float" }),
  Object.freeze({ name: "uWeights", type: "vec3" }),
]);

/** Creates the preallocated uniform holder (mutated in place every frame). */
export function createSimUniformHolder() {
  return { uTime: 0, uDelta: 0, uWeights: [0, 0, 0] };
}

/**
 * Writes one frame's simulation uniform values into the holder, in layout
 * order. Mutates and returns the holder: zero per-frame allocation.
 * @param {object} holder from createSimUniformHolder()
 * @param {number} time seconds since the piece start
 * @param {number} delta simulation delta in seconds (already clamped)
 * @param {{ lorenz: number, aizawa: number, thomas: number }} weights blend weights
 * @returns {object} the same holder
 */
export function writeSimUniforms(holder, time, delta, weights) {
  holder.uTime = time;
  holder.uDelta = delta;
  holder.uWeights[0] = weights.lorenz;
  holder.uWeights[1] = weights.aizawa;
  holder.uWeights[2] = weights.thomas;
  return holder;
}

/**
 * Simulation texture dimensions for a particle count: about 2:1 wide so both
 * edges stay far below typical max texture sizes.
 * @param {number} count particle count
 * @returns {{ width: number, height: number }} texel grid covering the count
 */
export function simTextureSize(count) {
  const width = Math.ceil(Math.sqrt(count * 2));
  const height = Math.ceil(count / width);
  return { width, height };
}

/**
 * Auto-reduce rule 1 (boot): halve the count until the simulation texture
 * fits the GPU max texture size. Returns the floor when even the floor does
 * not fit; the caller then treats the result as fatal.
 * @param {number} count starting particle count
 * @param {number} maxTextureSize renderer.capabilities.maxTextureSize
 * @returns {number} a count whose texture fits, or PARTICLE_PRESSURE.minParticles
 */
export function clampCountToMaxTexture(count, maxTextureSize) {
  let next = count;
  for (;;) {
    const { width, height } = simTextureSize(next);
    if (width <= maxTextureSize && height <= maxTextureSize) {
      return next;
    }
    if (next <= PARTICLE_PRESSURE.minParticles) {
      return next;
    }
    next = Math.max(Math.floor(next * PARTICLE_PRESSURE.stepFactor), PARTICLE_PRESSURE.minParticles);
  }
}

/**
 * Auto-reduce rule 2 (runtime): frame-pressure limits. The threshold matches
 * the contract's resolution scaler (22 ms); sustained slow frames halve the
 * particle count down to the floor, where the act stays visible.
 */
export const PARTICLE_PRESSURE = Object.freeze({
  frameMeanThresholdMs: 22,
  sustainSeconds: 1,
  stepFactor: 0.5,
  minParticles: 62500, // 500000 / 2^3
});

/**
 * Creates the pressure reducer: a deterministic state machine fed one frame
 * at a time. Per-frame durations above the threshold must persist for
 * sustainSeconds (a calm frame resets the window) before the count halves.
 * @param {number} initialCount particle count to start from (after the boot clamp)
 * @param {object} [limits] rule values; defaults to PARTICLE_PRESSURE
 * @returns {{ count: number, observe: (frameMs: number, dtSeconds: number) => boolean }}
 */
export function createPressureReducer(initialCount, limits = PARTICLE_PRESSURE) {
  let count = initialCount;
  let overSeconds = 0;
  return {
    get count() {
      return count;
    },
    /**
     * @param {number} frameMs this frame's duration in ms (audio clock based)
     * @param {number} dtSeconds seconds since the previous frame
     * @returns {boolean} true when this frame triggered a reduction
     */
    observe(frameMs, dtSeconds) {
      if (frameMs <= limits.frameMeanThresholdMs || count <= limits.minParticles) {
        overSeconds = 0;
        return false;
      }
      overSeconds += dtSeconds;
      if (overSeconds < limits.sustainSeconds) {
        return false;
      }
      overSeconds = 0;
      count = Math.max(Math.floor(count * limits.stepFactor), limits.minParticles);
      return true;
    },
  };
}

/**
 * Initial particle cloud: deterministic under the seed, spread across the
 * seed cloud so the attractors pull it into their basins during the act.
 * @param {number} count texel count to seed
 * @param {() => number} rng seeded generator (floats in [0, 1))
 * @returns {Float32Array} count*4 RGBA seeds (xyz position, w = 1)
 */
export function buildSeedPositions(count, rng) {
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    const b = i * 4;
    data[b] = (rng() * 2 - 1) * SEED_SPREAD_XY;
    data[b + 1] = (rng() * 2 - 1) * SEED_SPREAD_XY;
    data[b + 2] = SEED_Z_MIN + rng() * (SEED_Z_MAX - SEED_Z_MIN);
    data[b + 3] = 1; // w unused by the simulation; kept at 1
  }
  return data;
}

/**
 * sRGB hex to linear-light RGB (the HDR targets and bloom work in linear).
 * @param {string} hex "#rrggbb"
 * @returns {number[]} [r, g, b] linear light, 0..1
 */
export function paletteLinear(hex) {
  const n = parseInt(hex.slice(1), 16);
  const toLinear = (channel) => {
    const v = channel / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return [toLinear((n >> 16) & 255), toLinear((n >> 8) & 255), toLinear(n & 255)];
}

/**
 * Encodes float32 values as IEEE binary16 (the HalfFloatType fallback for
 * GPUs without EXT_color_buffer_float). Mantissa truncates; overflow becomes
 * infinity and subnormals flush to zero (seed data never needs them).
 * @param {Float32Array} floats values to encode
 * @returns {Uint16Array} half-float encoded values
 */
export function encodeHalfFloats(floats) {
  const out = new Uint16Array(floats.length);
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  for (let i = 0; i < floats.length; i += 1) {
    f32[0] = floats[i];
    const bits = u32[0];
    const sign = (bits >>> 16) & 0x8000;
    const exponent = (bits >>> 23) & 0xff;
    const fraction = bits & 0x7fffff;
    if (exponent === 0xff) {
      out[i] = sign | 0x7c00 | (fraction ? 0x200 : 0); // infinity / NaN
    } else {
      const halfExponent = exponent - 127 + 15;
      if (halfExponent >= 0x1f) {
        out[i] = sign | 0x7c00; // overflow -> infinity
      } else if (halfExponent > 0) {
        out[i] = sign | (halfExponent << 10) | (fraction >> 13);
      } else {
        out[i] = sign; // zero or underflow
      }
    }
  }
  return out;
}
