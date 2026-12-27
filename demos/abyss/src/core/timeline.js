// The visual timeline as data plus pure lookup math: scenes receive
// bar/beat/step and act data through the frame context, never constants.

import { CONFIG } from './config.js';

/**
 * Floor-relative camera point restated relative to the chimney mouth
 * (mouth = vent.position in xz, floorY + vent.height in y), so act-4
 * framing follows the published landmark instead of repeating coordinates.
 * @param {number[]} point Floor-relative [x, y, z] camera point.
 * @returns {number[]} Mouth-relative [x, y, z] offset.
 */
function mouthOffset(point) {
  return [
    point[0] - CONFIG.vent.position[0],
    point[1] - CONFIG.vent.height,
    point[2] - CONFIG.vent.position[1],
  ];
}

/**
 * Act table (the only timeline data). `transition` is the transition used
 * when ENTERING the act (decision D10); `cameraPath` descriptors are read
 * by the camera director (T6) and by act-1 scenes today.
 * @type {Array<{number: number, id: string, startBar: number, endBar: number,
 *   scene: string, transition: string, cameraPath: object}>}
 */
export const ACTS = [
  {
    number: 1,
    id: 'descida',
    startBar: 1,
    endBar: 14,
    scene: 'descent',
    transition: 'none',
    cameraPath: {
      type: 'spiralDescent',
      fovFrom: CONFIG.camera.descentFovFrom,
      fovTo: CONFIG.camera.descentFovTo,
      speed: CONFIG.camera.descentSpeed,
      spiralRadius: CONFIG.camera.spiralRadius,
      spiralTurns: CONFIG.camera.spiralTurns,
    },
  },
  {
    number: 2,
    id: 'recife',
    startBar: 15,
    endBar: 32,
    scene: 'reef',
    transition: 'pressureDissolve',
    cameraPath: {
      type: 'followSchool', smoothedLookAt: true, fov: CONFIG.camera.reefFov,
      // Single source for school and camera (decision D41): the fish boids
      // are attracted to this loop and the act-2 camera follows it, so the
      // two can never disagree.
      attractor: CONFIG.camera.attractor,
      followDistance: CONFIG.reef.camera.followDistance,
      followHeight: CONFIG.reef.camera.height,
      // LookAt lead from the school toward the loop center (fraction): the
      // browser school rides the attractor, so the lead is a few degrees;
      // headless runs step the boids ~once, leaving the school in its spawn
      // ball around the center, where the lead keeps it framed (T6).
      lookAtLead: CONFIG.camera.lookAtLead,
      smoothing: CONFIG.reef.camera.smoothing,
    },
  },
  {
    number: 3,
    id: 'medusas',
    startBar: 33,
    endBar: 52,
    scene: 'abyss',
    transition: 'voronoiClose',
    cameraPath: {
      type: 'slalom', curve: 'closedCatmullRom',
      fov: CONFIG.abyss.camera.fov,
      loopPoints: CONFIG.abyss.camera.loopPoints,
      loopPeriodBars: CONFIG.abyss.camera.loopPeriodBars,
      lingerSeconds: CONFIG.abyss.camera.lingerSeconds,
      lingerFraction: CONFIG.abyss.camera.lingerFraction,
      lookAhead: CONFIG.abyss.camera.lookAhead,
      // Gaze lead from the path look-ahead toward the published chimney
      // (the jelly field center): the slalom takes the field in (T6).
      gazeCenterBias: CONFIG.camera.gazeCenterBias,
      smoothing: CONFIG.abyss.camera.smoothing,
    },
  },
  {
    number: 4,
    id: 'fenda',
    startBar: 53,
    endBar: 70,
    scene: 'abyss',
    transition: 'none',
    cameraPath: {
      type: 'approachChimney', finalPullUp: true,
      fov: CONFIG.abyss.camera.fov,
      approachFraction: CONFIG.abyss.camera.approachFraction,
      gazeFraction: CONFIG.abyss.camera.gazeFraction,
      lookAhead: CONFIG.abyss.camera.lookAhead,
      // Framing anchored to the chimney mouth (ctx.landmark): the offsets
      // derive from the same CONFIG points the jelly placement clearance
      // uses, so camera and field can never disagree (mouthOffset helper).
      closeOffset: mouthOffset(CONFIG.abyss.camera.closePosition),
      closeLookOffset: mouthOffset(CONFIG.abyss.camera.closeLookAt),
      pullUpRise: CONFIG.abyss.camera.pullUpRise,
      pullUpBack: CONFIG.abyss.camera.pullUpBack,
      pullUpLookOffset: mouthOffset(CONFIG.abyss.camera.pullUpLookAt),
      smoothing: CONFIG.abyss.camera.smoothing,
    },
  },
];

/**
 * Length of one bar in seconds (120/70 at 140 BPM, 4/4).
 * @returns {number} Seconds per bar.
 */
export function secondsPerBar() {
  return CONFIG.barSeconds;
}

/**
 * Act containing a bar; out-of-range bars clamp to the first/last act.
 * @param {number} bar Bar number (1-based).
 * @returns {object} The act data entry.
 */
export function actAtBar(bar) {
  const clamped = Math.min(Math.max(bar, 1), CONFIG.bars);
  for (const act of ACTS) {
    if (clamped >= act.startBar && clamped <= act.endBar) return act;
  }
  return ACTS[ACTS.length - 1];
}

/**
 * Start bar of an act, looked up by its id.
 * @param {string} actId Act id (descida/recife/medusas/fenda).
 * @returns {number} Start bar (1 when the id is unknown).
 */
export function barOfAct(actId) {
  const act = ACTS.find((candidate) => candidate.id === actId);
  return act ? act.startBar : 1;
}

/**
 * Act by its 1-based number (used by ?act=N).
 * @param {number} actNumber Act number.
 * @returns {object|null} The act data entry, or null when unknown.
 */
export function actByNumber(actNumber) {
  return ACTS.find((candidate) => candidate.number === actNumber) || null;
}

/**
 * First act whose scene matches a scene id (scenes read their camera data).
 * @param {string} sceneId Scene id (descent/reef/abyss).
 * @returns {object|null} The act data entry, or null when unknown.
 */
export function actByScene(sceneId) {
  return ACTS.find((candidate) => candidate.scene === sceneId) || null;
}

/**
 * Evaluates an act cameraPath's school attractor loop at time t, writing
 * into `out` in place (zero allocations). Decision D41: this path is the
 * single source both the fish boids and the act-2 camera read, so the
 * camera follows the school by construction.
 * @param {object} cameraPath Act cameraPath data (needs .attractor).
 * @param {number} t Seconds since the timeline start.
 * @param {{x: number, y: number, z: number}} out Output point, mutated in place.
 * @returns {{x: number, y: number, z: number}} The same `out` object.
 */
export function attractorAt(cameraPath, t, out) {
  const { center, radii, speed, phase } = cameraPath.attractor;
  const angle = speed * t + phase;
  out.x = center[0] + radii[0] * Math.cos(angle);
  out.y = center[1] + radii[1] * Math.sin(2 * angle);
  out.z = center[2] + radii[2] * Math.sin(angle);
  return out;
}

/**
 * Bar number at a time in seconds; clamped to the timeline.
 * @param {number} t Seconds since the timeline start.
 * @returns {number} Bar number (1-based, 1..CONFIG.bars).
 */
export function barAtTime(t) {
  const bar = Math.floor(t / secondsPerBar()) + 1;
  return Math.min(Math.max(bar, 1), CONFIG.bars);
}

/**
 * Whether a bar is a drop (act start; drops at bars 15, 33, 53).
 * @param {number} bar Bar number (1-based).
 * @returns {boolean} True on drop bars only.
 */
export function isDrop(bar) {
  return CONFIG.drops.includes(bar);
}