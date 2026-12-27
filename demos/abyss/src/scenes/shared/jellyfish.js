// Jellyfish field: 12 bells + 480 tentacle ribbons with analytic cascade
// lag, distance-sorted 1x/frame; hi-hat-synced emissive pulses.

import * as THREE from 'three';
import { secondsPerBar } from '../../core/timeline.js';
import { generateKelpRibbon } from '../../assets/geometry.js';
import {
  BELL_VERTEX, BELL_FRAGMENT, TENTACLE_VERTEX, TENTACLE_FRAGMENT,
} from './jellyShaders.js';

const UP = new THREE.Vector3(0, 1, 0);
const PLACEMENT_ATTEMPTS = 24; // deterministic retry budget per field jelly

/** Distance from a point to a segment (both endpoints + point as arrays). */
function distanceToSegment(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const abLength2 = abx * abx + aby * aby + abz * abz;
  const t = abLength2 > 0
    ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / abLength2))
    : 0;
  const dx = px - ax - abx * t;
  const dy = py - ay - aby * t;
  const dz = pz - az - abz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** True when a candidate position violates any placement clearance. */
function placementBlocked(x, y, z, jellyConfig, ventPosition,
  pathSamples, clearanceSegments) {
  const ventX = x - ventPosition[0];
  const ventZ = z - ventPosition[1];
  if (ventX * ventX + ventZ * ventZ < jellyConfig.chimneyClearance ** 2) return true;
  for (let i = 0; i < pathSamples.length; i += 3) {
    const dx = x - pathSamples[i];
    const dy = y - pathSamples[i + 1];
    const dz = z - pathSamples[i + 2];
    if (dx * dx + dy * dy + dz * dz < jellyConfig.minPathDistance ** 2) return true;
  }
  for (let i = 0; i < clearanceSegments.length; i += 6) {
    if (distanceToSegment(x, y, z,
      clearanceSegments[i], clearanceSegments[i + 1], clearanceSegments[i + 2],
      clearanceSegments[i + 3], clearanceSegments[i + 4], clearanceSegments[i + 5])
      < jellyConfig.corridorClearance) {
      return true;
    }
  }
  return false;
}

function placeCluster(anchors, scales, phases, rng, jellyConfig, clusterCount,
  side, entryPoint, entryTangent) {
  for (let k = 0; k < clusterCount; k += 1) {
    const lateral = (k / (clusterCount - 1) - 0.5) * jellyConfig.clusterSpread;
    // One along-path jitter + one lift per jelly (shared x/z, not sheared).
    const ahead = jellyConfig.clusterAhead + (rng() - 0.5) * 0.8;
    const lift = (rng() - 0.5) * 0.8;
    anchors[k].set(
      entryPoint.x + side.x * lateral + entryTangent.x * ahead,
      entryPoint.y + lift,
      entryPoint.z + side.z * lateral + entryTangent.z * ahead);
    scales[k] = jellyConfig.clusterScaleMin + rng() * (jellyConfig.clusterScaleMax - jellyConfig.clusterScaleMin);
    phases[k] = rng();
  }
}

/**
 * Places the 12 jellies: `clusterCount` beside the entry point (framed by
 * the hero gaze), the rest over the vent field with clearance rejection.
 * Fills anchors/scales/phases in place; determinism comes from the rng.
 */
function placeJellies(anchors, scales, phases, rng, jellyConfig, count,
  floorY, entryPoint, entryTangent, pathSamples, clearanceSegments, ventPosition) {
  const side = new THREE.Vector3().crossVectors(UP, entryTangent).normalize();
  const clusterCount = Math.min(jellyConfig.clusterCount, count);
  placeCluster(anchors, scales, phases, rng, jellyConfig, clusterCount,
    side, entryPoint, entryTangent);
  for (let i = clusterCount; i < count; i += 1) {
    let placed = false;
    for (let attempt = 0; attempt < PLACEMENT_ATTEMPTS && !placed; attempt += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = jellyConfig.fieldRadius * Math.sqrt(rng());
      const x = Math.cos(angle) * radius;
      const y = floorY + jellyConfig.minY
        + rng() * (jellyConfig.maxY - jellyConfig.minY);
      const z = Math.sin(angle) * radius;
      if (!placementBlocked(x, y, z, jellyConfig, ventPosition,
        pathSamples, clearanceSegments)) {
        anchors[i].set(x, y, z);
        placed = true;
      }
    }
    if (!placed) {
      // Deterministic fallback: high over the field rim (no rng draws).
      const angle = (i / count) * Math.PI * 2;
      anchors[i].set(Math.cos(angle) * jellyConfig.fieldRadius * 1.2,
        floorY + jellyConfig.maxY + 1, Math.sin(angle) * jellyConfig.fieldRadius * 1.2);
    }
    scales[i] = jellyConfig.scaleMin + rng() * (jellyConfig.scaleMax - jellyConfig.scaleMin);
    phases[i] = rng();
  }
}

/**
 * Creates the jellyfish field.
 * @param {object} deps {registry: object, config: object, rng: () => number,
 *   assets: {jellyBell: profile, lut: THREE.Texture}, floorY: number,
 *   fogColor: THREE.Color, entryPoint: THREE.Vector3 (act-3 entry camera
 *   position), entryTangent: THREE.Vector3 (entry look direction),
 *   pathSamples: Float32Array (96*3 loop samples), clearanceSegments:
 *   Float32Array (act-4 corridor, 6 floats per segment)}.
 * @returns {{group: THREE.Group, anchors: THREE.Vector3[],
 *   update: (frame: object) => void,
 *   sortByDistance: (cameraPosition: THREE.Vector3) => void,
 *   setIgnition: (index: number, value: number) => void}} Field API; every
 *   disposable is registered (no dispose needed).
 */
export function createJellyfishField({
  registry, config, rng, assets, floorY, fogColor,
  entryPoint, entryTangent, pathSamples, clearanceSegments,
}) {
  const jellyConfig = config.abyss.jellyfish;
  const count = config.jellyfish;
  const pulseSeconds = jellyConfig.pulsePeriodBars * secondsPerBar();
  const anchors = [];
  const scales = new Float32Array(count);
  const phases = new Float32Array(count);
  for (let i = 0; i < count; i += 1) anchors.push(new THREE.Vector3());
  placeJellies(anchors, scales, phases, rng, jellyConfig, count, floorY,
    entryPoint, entryTangent, pathSamples, clearanceSegments, config.vent.position);

  // Shared bell geometry: lathe from the T4 noised profile (>= 64 samples).
  const profile = assets.jellyBell;
  const lathePoints = [];
  for (let i = 0; i < profile.samples; i += 1) {
    lathePoints.push(new THREE.Vector2(profile.radii[i], profile.heights[i]));
  }
  const bellGeometry = registry.register(
    new THREE.LatheGeometry(lathePoints, config.assets.geometry.jellyBell.latheSegments));
  const rimRadius = profile.radii[profile.samples - 1];
  const rimY = profile.heights[profile.samples - 1];

  const group = new THREE.Group();
  const bells = [];
  const bellMaterials = [];
  for (let i = 0; i < count; i += 1) {
    const material = registry.register(new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: phases[i] },
        uPulsePeriod: { value: pulseSeconds },
        uIgnition: { value: 0 },
        uHigh: { value: 0 },
        uStepPhase: { value: 0 },
        uContract: { value: jellyConfig.contract },
        uStretch: { value: jellyConfig.stretch },
        uBobAmp: { value: jellyConfig.bobAmplitude },
        uBobFreq: { value: jellyConfig.bobFrequency },
        uLut: { value: assets.lut },
        uFresnelPower: { value: jellyConfig.fresnelPower },
        uRimGain: { value: jellyConfig.rimGain },
        uOpacity: { value: jellyConfig.opacity },
        uFogDensity: { value: config.abyss.fog.density },
        uEmissiveBase: { value: jellyConfig.emissiveBase },
        uPulseEmissive: { value: jellyConfig.pulseEmissive },
        uHighBoost: { value: jellyConfig.highBoost },
        uIgnitionHold: { value: jellyConfig.ignitionHold },
        uIgnitionFlash: { value: jellyConfig.ignitionFlash },
        uGlowColor: { value: new THREE.Color(config.palette[jellyConfig.glowKey]) },
        uRimColor: { value: new THREE.Color(config.palette[jellyConfig.rimKey]) },
        uAmbientColor: { value: new THREE.Color(config.palette.abyssMid) },
        uFogColor: { value: fogColor },
      },
      vertexShader: BELL_VERTEX,
      fragmentShader: BELL_FRAGMENT,
      transparent: true,
      side: THREE.DoubleSide, // the bell is an open dome: inside faces count
      depthWrite: false,
    }));
    const mesh = new THREE.Mesh(bellGeometry, material);
    mesh.position.copy(anchors[i]);
    mesh.scale.setScalar(scales[i]);
    mesh.frustumCulled = false;
    group.add(mesh);
    bells.push(mesh);
    bellMaterials.push(material);
  }

  // Tentacles: one instanced draw for all 480 ribbons (D4).
  const ribbon = generateKelpRibbon(config.assets.geometry.tentacle, rng);
  const perJelly = config.tentaclesPerJellyfish;
  const tentacleCount = count * perJelly;
  const tentacleGeometry = new THREE.InstancedBufferGeometry();
  tentacleGeometry.setIndex(new THREE.BufferAttribute(ribbon.indices, 1));
  tentacleGeometry.setAttribute('position', new THREE.BufferAttribute(ribbon.positions, 3));
  tentacleGeometry.setAttribute('normal', new THREE.BufferAttribute(ribbon.normals, 3));
  tentacleGeometry.setAttribute('along', new THREE.BufferAttribute(ribbon.along, 1));
  const aAnchor = new Float32Array(tentacleCount * 3);
  const aPhase = new Float32Array(tentacleCount);
  const aAzimuth = new Float32Array(tentacleCount);
  const aSeed = new Float32Array(tentacleCount);
  const aScale = new Float32Array(tentacleCount);
  for (let j = 0; j < count; j += 1) {
    for (let t = 0; t < perJelly; t += 1) {
      const instance = j * perJelly + t;
      aAnchor[instance * 3] = anchors[j].x;
      aAnchor[instance * 3 + 1] = anchors[j].y;
      aAnchor[instance * 3 + 2] = anchors[j].z;
      aPhase[instance] = phases[j];
      aAzimuth[instance] = (t / perJelly) * Math.PI * 2 + (rng() - 0.5) * 0.25;
      aSeed[instance] = rng();
      aScale[instance] = scales[j];
    }
  }
  tentacleGeometry.setAttribute('aAnchor', new THREE.InstancedBufferAttribute(aAnchor, 3));
  tentacleGeometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(aPhase, 1));
  tentacleGeometry.setAttribute('aAzimuth', new THREE.InstancedBufferAttribute(aAzimuth, 1));
  tentacleGeometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 1));
  tentacleGeometry.setAttribute('aScale', new THREE.InstancedBufferAttribute(aScale, 1));
  tentacleGeometry.instanceCount = tentacleCount;
  registry.register(tentacleGeometry);

  const tentacleMaterial = registry.register(new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulsePeriod: { value: pulseSeconds },
      uSway: { value: jellyConfig.tentacleSway },
      uLag: { value: jellyConfig.tentacleLag },
      uSwayFreq: { value: jellyConfig.tentacleSwayFreq },
      uRimY: { value: rimY },
      uRimRadius: { value: rimRadius },
      uContract: { value: jellyConfig.contract },
      uBobAmp: { value: jellyConfig.bobAmplitude },
      uBobFreq: { value: jellyConfig.bobFrequency },
      uColorDeep: { value: new THREE.Color(config.palette[jellyConfig.tentacleDeepKey]) },
      uColorGlow: { value: new THREE.Color(config.palette[jellyConfig.tentacleGlowKey]) },
      uGlowColor: { value: new THREE.Color(config.palette[jellyConfig.glowKey]) },
      uAmbientColor: { value: new THREE.Color(config.palette.abyssMid) },
      uFogColor: { value: fogColor },
      uFogDensity: { value: config.abyss.fog.density },
    },
    vertexShader: TENTACLE_VERTEX,
    fragmentShader: TENTACLE_FRAGMENT,
    transparent: true,
    side: THREE.DoubleSide, // T4 note: ribbon winding is arbitrary
    depthWrite: false,
  }));
  const tentacles = new THREE.Mesh(tentacleGeometry, tentacleMaterial);
  tentacles.frustumCulled = false;
  tentacles.renderOrder = -1; // ribbons draw before the sorted bells
  group.add(tentacles);
  registry.countInstances(tentacleCount); // D15 acceptance counter

  // Preallocated sort state (decision D4: 1x/frame, zero allocations).
  const sortDistances = new Float32Array(count);
  const sortOrder = Array.from({ length: count }, (_, i) => i);

  /** Pushes the frame-driven uniforms (time, hi-hat band, beat-step phase). */
  function update(frame) {
    const stepPhase = (frame.step % config.beatsPerBar) / config.beatsPerBar;
    for (let i = 0; i < count; i += 1) {
      const uniforms = bellMaterials[i].uniforms;
      uniforms.uTime.value = frame.t;
      uniforms.uHigh.value = frame.features.high;
      uniforms.uStepPhase.value = stepPhase;
    }
    tentacleMaterial.uniforms.uTime.value = frame.t;
  }

  /** Orders the 12 bells farthest-first by squared distance (insertion sort). */
  function sortByDistance(cameraPosition) {
    for (let i = 0; i < count; i += 1) {
      const dx = anchors[i].x - cameraPosition.x;
      const dy = anchors[i].y - cameraPosition.y;
      const dz = anchors[i].z - cameraPosition.z;
      sortDistances[i] = dx * dx + dy * dy + dz * dz;
    }
    for (let i = 1; i < count; i += 1) {
      const key = sortOrder[i];
      const keyDistance = sortDistances[key];
      let j = i - 1;
      while (j >= 0 && sortDistances[sortOrder[j]] < keyDistance) {
        sortOrder[j + 1] = sortOrder[j];
        j -= 1;
      }
      sortOrder[j + 1] = key;
    }
    for (let rank = 0; rank < count; rank += 1) {
      bells[sortOrder[rank]].renderOrder = rank;
    }
  }

  /** Writes one jelly's hero ignition (0 unlit .. 1 fully ignited). */
  function setIgnition(index, value) {
    bellMaterials[index].uniforms.uIgnition.value = value;
  }

  return { group, anchors, update, sortByDistance, setIgnition };
}