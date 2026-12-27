/**
 * The Act 3 simulation's FBO/uniform pipeline (the extraction of
 * gfx/simulations/attractors.js's pipeline steps): the state ping-pong
 * grid with auto-reduction when a framebuffer is incomplete, the shared
 * uniform record every pass reads, and the particle points geometry
 * (zeros positions as the draw-count carrier, aUv picking each
 * particle's texel). Pure THREE-object plumbing; no rendering happens
 * here, and no three or audio is imported (THREE is injected).
 */

/** Smallest state-grid side the simulation will attempt (64 px = 4096 particles). */
const MIN_STATE_SIDE = 64;

/**
 * A #rrggbb hex to [r, g, b] in 0..1 (same approach as gfx/pbr.js and
 * gfx/shaders/attractors.js, which keep their copies private).
 * @param {string} hex
 * @returns {number[]}
 */
const hexToRgb01 = (hex) => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];

/**
 * Create the state ping-pong (two FBOs, integration only): the budget's
 * side is halved, with a warning, until both framebuffers are complete
 * or the minimum side is passed, where an error is thrown instead.
 * @param {object} THREE The injected three.js namespace.
 * @param {object} renderer The renderer (render target calls, GL context).
 * @param {object} budget The resolveParticleBudget output.
 * @returns {{ targets: object[], side: number }}
 */
export function createStateGrid(THREE, renderer, budget) {
  const gl = renderer.getContext();
  const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const stateOptions = {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  };
  let targets = null;
  let side = budget.width;
  for (;;) {
    const first = new THREE.WebGLRenderTarget(side, side, stateOptions);
    const second = new THREE.WebGLRenderTarget(side, side, stateOptions);
    renderer.setRenderTarget(first);
    const firstComplete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(second);
    const secondComplete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(null);
    if (firstComplete && secondComplete) {
      targets = [first, second];
      break;
    }
    first.dispose();
    second.dispose();
    const nextSide = side >> 1;
    if (nextSide < MIN_STATE_SIDE) {
      throw new Error(
        `The attractor state grid cannot fit this GPU (minimum ${MIN_STATE_SIDE} px side, MAX_TEXTURE_SIZE ${maxTextureSize}).`,
      );
    }
    side = nextSide;
    console.warn(
      `[glyphfall] Act 3 state grid reduced to ${side}x${side}: the framebuffer was incomplete at ${side * 2} px.`,
    );
  }
  return { targets, side };
}

/**
 * The particle count the grid actually holds, with the warning that
 * reports any reduction below the configured count.
 * @param {object} budget The resolveParticleBudget output.
 * @param {number} side The state grid side that fit.
 * @param {number} particleCount The configured count.
 * @returns {number}
 */
export function resolveSimCount(budget, side, particleCount) {
  const count = Math.min(budget.count, side * side);
  if (count < particleCount) {
    console.warn(
      `[glyphfall] Act 3 attractor simulation reduced from ${particleCount} to ${count} particles (state grid ${side}x${side}).`,
    );
  }
  return count;
}

/**
 * The shared uniform record: every pass reads the same object, so the
 * scene updates a uniform once and all passes see it (kick, band,
 * morph, camera basis, sim size, counts and the bound textures).
 * @param {object} THREE The injected three.js namespace.
 * @param {{ count: number, side: number, backgroundColor: string }} sim
 *   The resolved count, grid side and background hex.
 * @returns {object} The shared uniform record.
 */
export function createSharedUniforms(THREE, sim) {
  const backgroundChannels = hexToRgb01(sim.backgroundColor);
  return {
    uMorph: { value: 0 },
    uKick: { value: 0 },
    uBand: { value: 0 },
    uTanHalfFov: { value: 0.5 },
    uCameraPosition: { value: new THREE.Vector3(0, 0, 10) },
    uCameraRight: { value: new THREE.Vector3(1, 0, 0) },
    uCameraUp: { value: new THREE.Vector3(0, 1, 0) },
    uCameraForward: { value: new THREE.Vector3(0, 0, -1) },
    uCount: { value: sim.count },
    uFirstFrame: { value: 1 },
    uSimSize: { value: new THREE.Vector2(sim.side, sim.side) },
    uState: { value: null },
    uTrail: { value: null },
    uBackground: { value: new THREE.Vector3(...backgroundChannels) },
    uPointScale: { value: 1 },
  };
}

/**
 * The particle points geometry: the position attribute is all zeros
 * (the draw-count carrier), aUv selects each particle's texel in the
 * state grid, so every particle fetches its own state in the vertex
 * stage.
 * @param {object} THREE The injected three.js namespace.
 * @param {number} count The particle count.
 * @param {number} side The state grid side.
 * @returns {object} The BufferGeometry.
 */
export function createPointsGeometry(THREE, count, side) {
  const positionData = new Float32Array(count * 3);
  const uvData = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    uvData[i * 2] = ((i % side) + 0.5) / side;
    uvData[i * 2 + 1] = ((Math.floor(i / side) + 0.5) / side);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positionData, 3));
  geometry.setAttribute('aUv', new THREE.Float32BufferAttribute(uvData, 2));
  return geometry;
}

/**
 * Create the trail feedback pair (exactly two FBOs, linear filters for
 * the accumulation) at the given size.
 * @param {object} THREE The injected three.js namespace.
 * @param {{ width: number, height: number }} size The pending trail size.
 * @returns {object[]} The two render targets.
 */
export function createTrailTargets(THREE, size) {
  return [0, 1].map(() => new THREE.WebGLRenderTarget(size.width, size.height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  }));
}
