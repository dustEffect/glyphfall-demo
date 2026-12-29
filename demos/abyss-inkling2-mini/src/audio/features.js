// AudioFeatures: the shared, in-place-mutated object that couples audio to
// scenes and to the post-processing pipeline (never imported by scenes).
// All values guarded 0..1 unless noted.

// @returns {{ low: number, mid: number, high: number, kick: number, bar: number, beat: number, step: number }}
export function createFeatures() {
  return {
    low: 0, mid: 0, high: 0,
    kick: 0,
    bar: 1, beat: 0, step: 0,
  };
}
