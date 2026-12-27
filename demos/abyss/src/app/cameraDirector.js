// Per-act camera direction from timeline cameraPath data (spiral descent,
// school follow, slalom, chimney approach + pull-up, uKick shake).

import * as THREE from 'three';
import { ACTS, attractorAt, secondsPerBar } from '../core/timeline.js';
import { smoothstep } from '../core/easing.js';

/** Travel-probe lead time (s) for the act-2 finite-difference direction. */
const TRAVEL_PROBE_SECONDS = 0.15;

/**
 * Creates the camera director.
 * @param {object} deps {config: object, uKick: {value: number},
 *   focus: {x: number, y: number, z: number},
 *   landmark: {x: number, y: number, z: number}} Scene landmark points
 *   published by the scenes (fish school attractor, vent chimney mouth).
 * @returns {{apply: (frame: object, camera: THREE.PerspectiveCamera) => void}}
 */
export function createCameraDirector({ config, uKick, focus, landmark }) {
  const shake = config.camera.shake;
  const floorY = config.abyss.floorY;
  const act3Path = ACTS[2].cameraPath;
  // Act-3 slalom loop: the closed CatmullRom the jelly field is placed around.
  const loopCurve = new THREE.CatmullRomCurve3(act3Path.loopPoints.map(
    ([radius, height, angleDeg]) => new THREE.Vector3(
      Math.cos(angleDeg * Math.PI / 180) * radius, floorY + height,
      Math.sin(angleDeg * Math.PI / 180) * radius)), true);
  const entryPoint = loopCurve.getPoint(0, new THREE.Vector3());

  // Preallocated scratch (zero per-frame allocations).
  const pose = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const closePose = new THREE.Vector3();
  const closeAim = new THREE.Vector3();
  const pullUpAim = new THREE.Vector3();
  const travelAhead = { x: 0, y: 0, z: 0 };
  const centerAim = new THREE.Vector3();
  const smoothedPose = new THREE.Vector3();
  const smoothedAim = new THREE.Vector3();
  let snapped = false;

  /**
   * Act progress 0..1 across the act's bars (act data, no hardcoded times).
   * @param {number} startBar First bar of the act.
   * @param {number} endBar Last bar of the act.
   * @param {number} t Seconds since the timeline start.
   * @returns {number} Progress in [0, 1].
   */
  function actProgress(startBar, endBar, t) {
    const start = (startBar - 1) * secondsPerBar();
    const end = endBar * secondsPerBar();
    return Math.min(1, Math.max(0, (t - start) / (end - start)));
  }

  /**
   * Act 1: vertical descent with a slight spiral; returns the fov for the
   * frame (fovFrom -> fovTo across the act).
   * @param {object} path Act-1 cameraPath.
   * @param {number} t Seconds since the timeline start.
   * @returns {number} The fov in degrees.
   */
  function descentPose(path, t) {
    const progress = actProgress(ACTS[0].startBar, ACTS[0].endBar, t);
    const angle = progress * path.spiralTurns * Math.PI * 2;
    pose.set(Math.cos(angle) * path.spiralRadius, -t * path.speed,
      Math.sin(angle) * path.spiralRadius);
    return path.fovFrom + (path.fovTo - path.fovFrom) * progress;
  }

  /**
   * Act 2: travelling follow: the camera trails the school from behind along
   * its travel direction (the focus point is the published attractor; the
   * direction is its finite difference), with a smoothed lookAt.
   * @param {object} path Act-2 cameraPath.
   * @param {number} t Seconds since the timeline start.
   */
  function followPose(path, t) {
    attractorAt(path, t + TRAVEL_PROBE_SECONDS, travelAhead);
    const dx = travelAhead.x - focus.x;
    const dy = travelAhead.y - focus.y;
    const dz = travelAhead.z - focus.z;
    const length = Math.hypot(dx, dy, dz) || 1;
    pose.set(
      focus.x - (dx / length) * path.followDistance,
      focus.y + path.followHeight,
      focus.z - (dz / length) * path.followDistance);
    // The lookAt leads from the school toward the loop center (cameraPath
    // lookAtLead): a few degrees in the browser, and the margin that keeps
    // the school framed while the camera swings past it.
    const lead = path.lookAtLead;
    aim.set(
      focus.x + (path.attractor.center[0] - focus.x) * lead,
      focus.y + (path.attractor.center[1] - focus.y) * lead,
      focus.z + (path.attractor.center[2] - focus.z) * lead);
  }

  /**
   * Act 3: slalom on the closed loop; a slow linger at the entry keeps the
   * hero cluster framed while the chain wave sweeps the window.
   * @param {object} path Act-3 cameraPath.
   * @param {number} t Seconds since the timeline start.
   */
  function slalomPose(path, t) {
    const elapsed = t - (ACTS[2].startBar - 1) * secondsPerBar();
    const loopSeconds = path.loopPeriodBars * secondsPerBar();
    let u;
    if (elapsed < path.lingerSeconds) {
      u = (elapsed / path.lingerSeconds) * path.lingerFraction;
    } else {
      u = path.lingerFraction
        + ((elapsed - path.lingerSeconds)
          / (loopSeconds - path.lingerSeconds)) * (1 - path.lingerFraction);
    }
    loopCurve.getPoint(u % 1, pose);
    loopCurve.getPoint((u + path.lookAhead) % 1, aim);
    // Take the field in while slaloming: lead the gaze from the path
    // look-ahead toward the published chimney (the field center).
    centerAim.set(landmark.x, landmark.y, landmark.z);
    aim.lerp(centerAim, path.gazeCenterBias);
  }

  /**
   * Act 4: slow approach to the chimney (the published landmark) and the
   * final pull-up; the gaze blends from the path onto the chimney, then up.
   * @param {object} path Act-4 cameraPath.
   * @param {number} t Seconds since the timeline start.
   */
  function approachPose(path, t) {
    const progress = actProgress(ACTS[3].startBar, ACTS[3].endBar, t);
    closePose.set(landmark.x + path.closeOffset[0],
      landmark.y + path.closeOffset[1], landmark.z + path.closeOffset[2]);
    closeAim.set(landmark.x + path.closeLookOffset[0],
      landmark.y + path.closeLookOffset[1], landmark.z + path.closeLookOffset[2]);
    pullUpAim.set(landmark.x + path.pullUpLookOffset[0],
      landmark.y + path.pullUpLookOffset[1], landmark.z + path.pullUpLookOffset[2]);
    if (progress < path.approachFraction) {
      pose.lerpVectors(entryPoint, closePose,
        smoothstep(progress / path.approachFraction));
      loopCurve.getPoint(path.lookAhead, ahead);
      aim.copy(ahead).lerp(closeAim, smoothstep(progress / path.gazeFraction));
    } else {
      const pullUp = (progress - path.approachFraction)
        / (1 - path.approachFraction);
      pose.set(closePose.x, closePose.y + pullUp * path.pullUpRise,
        closePose.z + pullUp * path.pullUpBack);
      aim.copy(closeAim).lerp(pullUpAim, pullUp);
    }
  }

  /**
   * Places the camera for one frame: act pose, exponential smoothing
   * (frame-rate aware), uKick shake on the drops, and the fov.
   * @param {object} frame Frame context (t, act, dt).
   * @param {THREE.PerspectiveCamera} camera The active scene camera.
   */
  function apply(frame, camera) {
    const act = frame.act;
    if (!act) return;
    const path = act.cameraPath;
    let fov = path.fov;
    if (path.type === 'spiralDescent') {
      fov = descentPose(path, frame.t);
      aim.set(pose.x, pose.y - 10, pose.z); // straight down: the descent axis
      smoothedPose.copy(pose); // acts 2-4 smooth from the act-1 exit pose
      smoothedAim.copy(aim);
      camera.position.copy(pose);
      camera.lookAt(aim);
    } else {
      if (path.type === 'followSchool') followPose(path, frame.t);
      else if (path.type === 'slalom') slalomPose(path, frame.t);
      else approachPose(path, frame.t);
      // Frame-rate independent smoothing; the first frame snaps (partial
      // blends flatten the headless seek view).
      const blend = snapped ? 1 - Math.exp(-path.smoothing * frame.dt) : 1;
      snapped = true;
      smoothedPose.lerp(pose, blend);
      smoothedAim.lerp(aim, blend);
      camera.position.copy(smoothedPose);
      camera.lookAt(smoothedAim);
    }
    if (uKick.value > 0) {
      // Shake offset/roll proportional to the kick envelope (it decays with
      // it); the jitter is a deterministic function of the timeline time.
      const wobble = Math.sin(frame.t * shake.frequency);
      camera.position.x += wobble * uKick.value * shake.position;
      camera.position.y += Math.cos(frame.t * shake.frequency * 1.7)
        * uKick.value * shake.position;
      camera.rotateZ(wobble * uKick.value * shake.roll);
    }
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  return { apply };
}