// Update the post-processing controls from the shared normalized audio features.
/**
 * @param {object} uniforms Final-pass uniforms.
 * @param {object} bloom Bloom pass.
 * @param {number} time Time in seconds.
 * @param {number} kick Kick envelope in 0..1.
 * @param {{low:number,mid:number,high:number}} bands Normalized audio bands.
 * @param {boolean} drop Whether a drop is active.
 */
export function updatePostEffects(uniforms, bloom, time, kick, bands, drop) {
  uniforms.uTime.value = time;
  uniforms.uKick.value = kick;
  uniforms.uBandEnergy.value = ((bands.low ?? 0) + (bands.mid ?? 0) + (bands.high ?? 0)) / 3;
  uniforms.uDrop.value = drop ? 1 : 0;
  bloom.strength = 0.4 + (bands.high ?? 0) * 0.3;
}
