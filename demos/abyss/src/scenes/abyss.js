// Acts 3-4 "abyss": the jellyfish field over the hydrothermal vent field;
// publishes ctx.camera/ctx.landmark for the director, times from the frame.

import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { actByScene, secondsPerBar } from '../core/timeline.js';
import { waterTintAtDepth } from '../core/water.js';
import { createJellyfishField } from './shared/jellyfish.js';
import { createVent } from './shared/vent.js';
import { createVentSmoke } from './shared/smoke.js';
import { sampleTextTargets } from './shared/textSampler.js';

// The timeline act whose id drives the vent systems (act 4 data, not a bar).
const VENT_ACT_ID = 'fenda';
const PATH_SAMPLES = 96; // loop samples for the jelly placement rejection

/** Clones a T4 texture with its own repeat (scenes never mutate shared state). */
function cloneWithRepeat(ctx, texture, repeat) {
  const clone = texture.clone(); // shares the GPU source; own repeat/wrapping
  clone.repeat.set(repeat, repeat);
  clone.needsUpdate = true;
  return ctx.registry.register(clone);
}

/**
 * Creates the abyss scene (contract: id, init, update, render, resize,
 * dispose).
 * @returns {object} The scene instance.
 */
export function createAbyssScene() {
  let scene = null, camera = null, field = null;
  let vent = null, smoke = null, ventLight = null, sceneCtx = null;
  let loopCurve = null, heroWaveStart = 0, ignitionDelays = null;
  let pathSamples = null, lastTime = 0, ventActiveLast = false;
  // Preallocated vectors (zero per-frame allocations).
  const entryPoint = new THREE.Vector3(), entryTangent = new THREE.Vector3();
  const curvePoint = new THREE.Vector3();
  const tangentProbeA = new THREE.Vector3(), tangentProbeB = new THREE.Vector3();
  const closePosition = new THREE.Vector3(), closeLookAt = new THREE.Vector3();
  const pullUpLookAt = new THREE.Vector3();

  return {
    id: 'abyss',

    /** Builds the abyss: floor, vent systems, jellyfish field, hero wave. */
    init(ctx) {
      sceneCtx = ctx;
      const config = ctx.config;
      const abyss = config.abyss;
      const cameraConfig = abyss.camera;
      const floorY = abyss.floorY;
      const barSeconds = secondsPerBar();
      scene = new THREE.Scene();
      // Water column: the shared core water model at the abyss depth.
      const tint = waterTintAtDepth(-floorY, { r: 0, g: 0, b: 0 });
      const fogColor = new THREE.Color().setRGB(tint.r, tint.g, tint.b);
      scene.background = fogColor;
      scene.fog = new THREE.FogExp2(fogColor, abyss.fog.density);
      camera = new THREE.PerspectiveCamera(
        cameraConfig.fov, 1, CONFIG.camera.near, CONFIG.camera.far);
      ctx.camera = camera; // the director places it (T6)
      scene.add(camera);

      // Act-3 slalom loop + act-4 approach geometry (config data only).
      loopCurve = new THREE.CatmullRomCurve3(cameraConfig.loopPoints.map(
        ([radius, height, angleDeg]) => new THREE.Vector3(
          Math.cos(angleDeg * Math.PI / 180) * radius,
          floorY + height,
          Math.sin(angleDeg * Math.PI / 180) * radius)), true);
      loopCurve.getPoint(0, entryPoint);
      loopCurve.getPoint(0.004, tangentProbeA);
      loopCurve.getPoint(0.996, tangentProbeB);
      entryTangent.subVectors(tangentProbeA, tangentProbeB).normalize();
      pathSamples = new Float32Array(PATH_SAMPLES * 3);
      for (let i = 0; i < PATH_SAMPLES; i += 1) {
        loopCurve.getPoint(i / PATH_SAMPLES, curvePoint);
        pathSamples[i * 3] = curvePoint.x;
        pathSamples[i * 3 + 1] = curvePoint.y;
        pathSamples[i * 3 + 2] = curvePoint.z;
      }
      closePosition.set(cameraConfig.closePosition[0],
        floorY + cameraConfig.closePosition[1], cameraConfig.closePosition[2]);
      closeLookAt.set(cameraConfig.closeLookAt[0],
        floorY + cameraConfig.closeLookAt[1], cameraConfig.closeLookAt[2]);
      pullUpLookAt.set(cameraConfig.pullUpLookAt[0],
        floorY + cameraConfig.pullUpLookAt[1], cameraConfig.pullUpLookAt[2]);
      // Act-4 corridor: placement clearance for the jellyfish field.
      const pullUpEnd = closePosition.clone().add(new THREE.Vector3(
        0, cameraConfig.pullUpRise, cameraConfig.pullUpBack));
      const clearanceSegments = new Float32Array([
        entryPoint.x, entryPoint.y, entryPoint.z, closePosition.x, closePosition.y, closePosition.z,
        closePosition.x, closePosition.y, closePosition.z, pullUpEnd.x, pullUpEnd.y, pullUpEnd.z,
      ]);

      // Vent field: raymarched chimney + plume, 500k smoke, vent light.
      vent = createVent({ registry: ctx.registry, config, floorY, assets: ctx.assets });
      smoke = createVentSmoke({
        renderer: ctx.renderer, registry: ctx.registry, config, rng: ctx.rng,
        mouth: vent.mouth, plumeHeight: vent.plumeTopY - vent.mouth.y,
      });
      ventLight = new THREE.PointLight(config.palette.ventCore, 0, abyss.light.ventDistance);
      ventLight.position.set(vent.mouth.x, vent.mouth.y, vent.mouth.z);
      Object.assign(ctx.landmark, vent.mouth); // the chimney for the director (T6)
      scene.add(ventLight);
      scene.add(new THREE.AmbientLight(config.palette.abyssMid, abyss.light.ambientIntensity));

      // Abyss floor: T4 basalt PBR + a sand sediment patch around the vent.
      const floorGeometry = new THREE.PlaneGeometry(
        abyss.floorSize, abyss.floorSize, abyss.floorSegments, abyss.floorSegments);
      floorGeometry.rotateX(-Math.PI / 2);
      const floor = new THREE.Mesh(floorGeometry, ctx.registry.register(
        new THREE.MeshStandardMaterial({
          map: cloneWithRepeat(ctx, ctx.assets.basalt.albedo, abyss.basaltRepeat),
          normalMap: cloneWithRepeat(ctx, ctx.assets.basalt.normal, abyss.basaltRepeat),
          roughnessMap: cloneWithRepeat(ctx, ctx.assets.basalt.roughness, abyss.basaltRepeat),
        })));
      floor.position.y = floorY;
      scene.add(floor);
      const sandGeometry = new THREE.CircleGeometry(abyss.sandPatchRadius, 48);
      sandGeometry.rotateX(-Math.PI / 2);
      const sand = new THREE.Mesh(sandGeometry, ctx.registry.register(
        new THREE.MeshStandardMaterial({
          map: cloneWithRepeat(ctx, ctx.assets.sand.albedo, abyss.sandRepeat),
          normalMap: cloneWithRepeat(ctx, ctx.assets.sand.normal, abyss.sandRepeat),
          roughnessMap: cloneWithRepeat(ctx, ctx.assets.sand.roughness, abyss.sandRepeat),
        })));
      sand.position.set(vent.mouth.x, floorY + 0.03, vent.mouth.z);
      scene.add(sand);

      // Jellyfish field: hero cluster + scattered field (clearance-aware).
      field = createJellyfishField({
        registry: ctx.registry, config, rng: ctx.rng, assets: ctx.assets,
        floorY, fogColor, entryPoint, entryTangent, pathSamples, clearanceSegments,
      });
      scene.add(field.group);
      // The vent composite lives in this scene (renderOrder -2); act 4 gates
      // its visibility in update(), so act 3 never draws it.
      scene.add(vent.composite);

      // Hero chain wave: origin = the entry camera position; per-jelly
      // delay = distance / wave speed (spec: 1 unit/s); timing from the
      // timeline (act 3 start bar), never a hardcoded second.
      heroWaveStart = (actByScene('abyss').startBar - 1) * barSeconds;
      ignitionDelays = new Float32Array(config.jellyfish);
      for (let i = 0; i < field.anchors.length; i += 1) {
        const anchor = field.anchors[i];
        const dx = anchor.x - entryPoint.x;
        const dy = anchor.y - entryPoint.y;
        const dz = anchor.z - entryPoint.z;
        ignitionDelays[i] = Math.sqrt(dx * dx + dy * dy + dz * dz) / abyss.heroWave.speed;
      }

      // Late act 4: snow convergence targets from the "ABYSS" canvas text
      // (DOM in the scenes layer, decision D8). One upload; the weight ramps
      // per frame through setConvergeWeight.
      const convergence = abyss.convergence;
      const targets = sampleTextTargets(convergence.text, {
        canvasWidth: convergence.canvasWidth, canvasHeight: convergence.canvasHeight,
        threshold: convergence.threshold, font: convergence.font, targetCount: ctx.snow.count,
        width: convergence.textWidth, height: convergence.textHeight, jitter: convergence.targetJitter,
      }, {
        center: [vent.mouth.x, vent.mouth.y + convergence.textRise, vent.mouth.z + convergence.textZ],
        right: [1, 0, 0], up: [0, 1, 0],
      }, ctx.rng);
      ctx.snow.convergeTo(targets, 0);
    },

    /** Hero wave + subsystem stepping (the camera is the director's, T6). */
    update(frame) {
      lastTime = frame.t;
      const config = sceneCtx.config;
      const abyss = config.abyss;
      const barSeconds = secondsPerBar();
      const act = frame.act;
      const ventActive = Boolean(act) && act.id === VENT_ACT_ID;
      ventActiveLast = ventActive;
      vent.composite.visible = ventActive;
      const actStart = ventActive ? (act.startBar - 1) * barSeconds : 0;
      const actEnd = ventActive ? act.endBar * barSeconds : 1;
      const actProgress = ventActive
        ? Math.min(1, Math.max(0, (frame.t - actStart) / (actEnd - actStart))) : 0;

      // Hero chain wave: ignition = (elapsed - delay) / ramp, held after.
      const waveElapsed = frame.t - heroWaveStart;
      for (let i = 0; i < ignitionDelays.length; i += 1) {
        field.setIgnition(i, Math.min(1, Math.max(0,
          (waveElapsed - ignitionDelays[i]) / abyss.heroWave.ramp)));
      }

      field.update(frame);
      field.sortByDistance(camera.position);
      ventLight.intensity = ventActive ? abyss.light.ventIntensity : 0;
      smoke.update(frame, ventActive);

      // The shared snow advances with the scene (decision D8); the act-4
      // convergence weight ramps with act progress (timeline data, no bars).
      if (sceneCtx.snow) {
        sceneCtx.snow.update(frame);
        if (ventActive) {
          const start = abyss.convergence.startProgress;
          sceneCtx.snow.setConvergeWeight(Math.min(1, Math.max(0,
            (actProgress - start) / (1 - start))));
        }
      }
    },

    /** Draws the scene (the vent composite draws inside it), then smoke + snow. */
    render(renderer, target) {
      // Raymarch first: the composite quad (renderOrder -2 in this scene)
      // samples the half-resolution target during the scene render, so the
      // transparent creatures blend over the chimney instead of under it.
      if (ventActiveLast) vent.raymarch(renderer, camera, lastTime);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      smoke.render(renderer, target, camera);
      if (sceneCtx.snow) sceneCtx.snow.render(renderer, target, camera);
    },

    /** Updates camera aspect and the half-resolution vent target. */
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      vent.resize(width, height);
      smoke.resize(width, height);
    },

    /** Frees the smoke compute; registered resources go through the registry. */
    dispose() {
      if (smoke) smoke.dispose();
      smoke = field = vent = ventLight = scene = camera = sceneCtx = null;
      loopCurve = ignitionDelays = pathSamples = null;
    },
  };
}