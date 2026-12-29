// Timeline as data: acts, drops, camera paths. Pure.
// Scene ids are strings matched against the registry in scenes/index.js.
export const BARS = 70;
export const BPM = 140;

export const TIMELINE = [
  {
    id: "descent",
    startBar: 1,
    endBar: 14,
    scene: "descent",
    transition: "iris",
    cameraPath: [
      { bar: 1, position: [0, 40, 0], lookAt: [0, 0, 0] },
      { bar: 7, position: [2, 22, 3], lookAt: [0, 4, 0] },
      { bar: 14, position: [0, 2, 6], lookAt: [0, -6, 0] },
    ],
    fovStart: 55,
    fovEnd: 70,
  },
  {
    id: "reef",
    startBar: 15,
    endBar: 32,
    scene: "reef",
    transition: "voronoi",
    cameraPath: [
      { bar: 15, position: [0, 6, 24], lookAt: [0, 2.5, 0] },
      { bar: 23, position: [13, 6.5, 18], lookAt: [9, 3, 0] },
      { bar: 32, position: [26, 7, 14], lookAt: [9, 3, 0] },
    ],
    fovStart: 62,
    fovEnd: 66,
  },
  {
    id: "medusae",
    startBar: 33,
    endBar: 52,
    scene: "medusa",
    transition: "iris",
    cameraPath: [
      { bar: 33, position: [0, 2, 12], lookAt: [0, 2, 0] },
      { bar: 40, position: [14, 4, 8], lookAt: [10, 4, -10] },
      { bar: 46, position: [-8, 3.5, 10], lookAt: [-10, 4, -14] },
      { bar: 52, position: [0, 2.5, 13], lookAt: [0, 2, 0] },
    ],
    fovStart: 58,
    fovEnd: 64,
  },
  {
    id: "fissure",
    startBar: 53,
    endBar: 70,
    scene: "fissure",
    transition: "iris",
    cameraPath: [
      { bar: 53, position: [0, 3, 14], lookAt: [0, 4, 0] },
      { bar: 66, position: [0, 7, 10], lookAt: [0, 7, -20] },
      { bar: 70, position: [0, 10, 7], lookAt: [0, 6, 0] },
    ],
    fovStart: 55,
    fovEnd: 62,
  },
];

export const DROPS = [15, 33, 53];

// Find the act index containing a bar. Half-open: an act runs from its
// startBar up to (not including) the next act's startBar, so fractional bars
// in the integer gaps between acts belong to the previous act instead of
// falling through to the last one.
// @param {number} bar fractional bar number
// @returns {number} zero-based act index, clamped
export function actIndexForBar(bar) {
  for (let i = 0; i < TIMELINE.length; i++) {
    const next = TIMELINE[i + 1];
    if (bar >= TIMELINE[i].startBar && (!next || bar < next.startBar)) return i;
  }
  return bar < 1 ? 0 : TIMELINE.length - 1;
}

// Fractional progress through an act (0..1).
// @param {number} bar
// @param {number} actIndex
// @returns {number}
export function actProgress(bar, actIndex) {
  const act = TIMELINE[actIndex];
  const span = act.endBar - act.startBar + 1;
  return Math.min(1, Math.max(0, (bar - act.startBar) / span));
}

// Find the current drop (if any) for a bar: bar at or within 1 bar after a drop start.
// @param {number} bar
// @returns {boolean}
export function isDropBar(bar) {
  return DROPS.some((d) => bar >= d && bar < d + 1);
}
