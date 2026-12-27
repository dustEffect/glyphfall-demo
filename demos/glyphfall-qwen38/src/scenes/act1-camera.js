/**
 * The act 1 camera path (pure): the dolly-then-tilt pose for the
 * timeline's cameraPath - a lateral dolly across the falling rain, then
 * a tilt down to the floor for the word. Any other cameraPath type (or
 * none) parks the camera at the start pose: the timeline data, not this
 * scene, picks the behavior. Writes into `out` when given, so the
 * per-frame call allocates nothing.
 */

/** Fallback fov in degrees when the cameraPath carries none (near-ortho). */
export const CAMERA_FOV_FALLBACK = 20;
/** Camera shake amplitude at full uKick, in world units. */
export const CAMERA_SHAKE_UNITS = 0.15;
/** Keyframes of the dolly-then-tilt path, in world units. */
export const CAMERA_POSES = Object.freeze({
  start: Object.freeze({ position: Object.freeze({ x: -10, y: 10, z: 40 }), target: Object.freeze({ x: 0, y: 6, z: 0 }) }),
  mid: Object.freeze({ position: Object.freeze({ x: 10, y: 6, z: 32 }), target: Object.freeze({ x: 0, y: 2.5, z: 0 }) }),
  end: Object.freeze({ position: Object.freeze({ x: 0, y: 3.4, z: 36 }), target: Object.freeze({ x: 0, y: 1.4, z: 0 }) }),
});

/** Act progress at which the dolly ends and the tilt to the floor begins. */
const DOLLY_END_PROGRESS = 0.55;

/**
 * The camera pose for the Act 1 path: a lateral dolly across the falling
 * rain, then a tilt down to the floor for the word. Any other cameraPath
 * type (or none) parks the camera at the start pose: the timeline data,
 * not this scene, picks the behavior. Writes into `out` when given, so
 * the per-frame call allocates nothing.
 *
 * @param {number} progress Act progress in [0, 1].
 * @param {{ type: string, fov?: number } | null} cameraPath The act's timeline cameraPath.
 * @param {{ position: {x: number, y: number, z: number}, target: {x: number, y: number, z: number}, fovDegrees: number }} [out]
 *   Preallocated pose to write into; a fresh one is created when omitted.
 * @returns {{ position: {x: number, y: number, z: number}, target: {x: number, y: number, z: number}, fovDegrees: number }}
 */
export function dollyThenTilt(progress, cameraPath, out) {
  const target =
    out ?? { position: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 }, fovDegrees: 0 };
  const clamped = Math.min(Math.max(progress, 0), 1);
  const factor = cameraPath && cameraPath.type === 'dolly-then-tilt' ? clamped : 0;
  const dolly = smoothstep01(factor / DOLLY_END_PROGRESS);
  const tilt = smoothstep01((factor - DOLLY_END_PROGRESS) / (1 - DOLLY_END_PROGRESS));
  if (dolly < 1) mixPose(CAMERA_POSES.start, CAMERA_POSES.mid, dolly, target);
  else mixPose(CAMERA_POSES.mid, CAMERA_POSES.end, tilt, target);
  target.fovDegrees =
    cameraPath && Number.isFinite(cameraPath.fov) ? cameraPath.fov : CAMERA_FOV_FALLBACK;
  return target;
}

function smoothstep01(value) {
  const t = Math.min(Math.max(value, 0), 1);
  return t * t * (3 - 2 * t);
}

function mixPose(from, to, mix, out) {
  if (mix <= 0) copyPose(from, out);
  else if (mix >= 1) copyPose(to, out);
  else {
    out.position.x = from.position.x + (to.position.x - from.position.x) * mix;
    out.position.y = from.position.y + (to.position.y - from.position.y) * mix;
    out.position.z = from.position.z + (to.position.z - from.position.z) * mix;
    out.target.x = from.target.x + (to.target.x - from.target.x) * mix;
    out.target.y = from.target.y + (to.target.y - from.target.y) * mix;
    out.target.z = from.target.z + (to.target.z - from.target.z) * mix;
  }
}

function copyPose(from, out) {
  out.position.x = from.position.x;
  out.position.y = from.position.y;
  out.position.z = from.position.z;
  out.target.x = from.target.x;
  out.target.y = from.target.y;
  out.target.z = from.target.z;
}
