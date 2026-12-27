// GPU Gray-Scott shaders: one explicit Euler step and the seed writer, the same rule as the
// CPU reference in src/core/grayScott.js (state packed as u in red, v in green).

/**
 * One reaction-diffusion step of the whole grid, the exact rule of stepGrayScott:
 * 3x3 Laplacian with wrap-around neighbours, du = Du lap(u) - u v^2 + feed (1 - u),
 * dv = Dv lap(v) + u v^2 - (feed + kill) v, then u and v clamped to 0..1.
 * texelFetch keeps the step independent of the texture filter; the wrap is done here in
 * integer cells so it matches the CPU torus exactly.
 * Needs the defines SIM_SIZE (int), DIFFUSION_U, DIFFUSION_V, FEED, KILL, TIME_STEP,
 * LAPLACIAN_CENTER, LAPLACIAN_EDGE, LAPLACIAN_CORNER (floats). Uniform: uState.
 * @type {string}
 */
export const grayScottStepFragment = /* glsl */ `
uniform sampler2D uState;

vec2 stateAt(ivec2 cell) {
  ivec2 wrapped = (cell + SIM_SIZE) % SIM_SIZE;
  return texelFetch(uState, wrapped, 0).rg;
}

void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  vec2 center = stateAt(cell);
  vec2 edges = stateAt(cell + ivec2(-1, 0)) + stateAt(cell + ivec2(1, 0))
    + stateAt(cell + ivec2(0, -1)) + stateAt(cell + ivec2(0, 1));
  vec2 corners = stateAt(cell + ivec2(-1, -1)) + stateAt(cell + ivec2(1, -1))
    + stateAt(cell + ivec2(-1, 1)) + stateAt(cell + ivec2(1, 1));
  vec2 laplacian = LAPLACIAN_CENTER * center + LAPLACIAN_EDGE * edges + LAPLACIAN_CORNER * corners;
  float reaction = center.x * center.y * center.y;
  float deltaU = DIFFUSION_U * laplacian.x - reaction + FEED * (1.0 - center.x);
  float deltaV = DIFFUSION_V * laplacian.y + reaction - (FEED + KILL) * center.y;
  vec2 next = clamp(center + TIME_STEP * vec2(deltaU, deltaV), 0.0, 1.0);
  gl_FragColor = vec4(next, 0.0, 1.0);
}
`;

/**
 * Copies the state and writes the seed values into seed discs and, optionally, where a mask
 * is above a threshold (the title SDF). A disc covers the cells whose distance to the centre
 * (in cells) is <= the radius and does not wrap, like seedCircle.
 * Needs the defines SIM_SIZE (int), MAX_SEEDS (int), SEED_STATE (vec2: u, v inside a seed)
 * and MASK_THRESHOLD (float). Uniforms: uState, uMask, uUseMask (0 or 1), uSeedCenters
 * (cells), uSeedCount, uSeedRadius (cells).
 * @type {string}
 */
export const grayScottSeedFragment = /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uMask;
uniform float uUseMask;
uniform vec2 uSeedCenters[MAX_SEEDS];
uniform float uSeedCount;
uniform float uSeedRadius;

bool insideSeedDisc(vec2 cell) {
  for (int index = 0; index < MAX_SEEDS; index++) {
    if (float(index) >= uSeedCount) break;
    if (distance(cell, uSeedCenters[index]) <= uSeedRadius) return true;
  }
  return false;
}

void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  vec2 state = texelFetch(uState, cell, 0).rg;
  float mask = texture2D(uMask, (vec2(cell) + 0.5) / float(SIM_SIZE)).r;
  bool insideMask = uUseMask > 0.5 && mask > MASK_THRESHOLD;
  bool seeded = insideMask || insideSeedDisc(vec2(cell));
  gl_FragColor = vec4(seeded ? SEED_STATE : state, 0.0, 1.0);
}
`;
