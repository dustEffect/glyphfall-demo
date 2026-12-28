// Nave materials. Height fog and the dissolve front live in
// onBeforeCompile on standard materials, so the nave keeps PBR
// lighting. Uniform objects are shared by reference, never copied.

import * as THREE from 'three';
import { noiseChunk } from './shaders/chunks.js';
import { FOG, PALETTE } from '../config.js';

function injectFogAndDissolve(shader, uniforms, options) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader.replace(
    '#include <common>',
    '#include <common>\nvarying vec3 vSedimentWorldPosition;',
  );
  shader.vertexShader = shader.vertexShader.replace(
    '#include <worldpos_vertex>',
    `#include <worldpos_vertex>
    vec4 sedimentWorld = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      sedimentWorld = instanceMatrix * sedimentWorld;
    #endif
    vSedimentWorldPosition = (modelMatrix * sedimentWorld).xyz;`,
  );
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <common>',
    `#include <common>
    varying vec3 vSedimentWorldPosition;
    uniform float uDissolve;
    uniform float uFogDensity;
    uniform float uFogHeight;
    uniform float uTime;
    uniform float uKick;
    ${noiseChunk}`,
  );
  if (options.dissolve !== false) shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    `#include <opaque_fragment>
    float sedimentNoise = fbm3(vSedimentWorldPosition * 0.22 + vec3(0.0, uTime * 0.03, 0.0), 3);
    if (sedimentNoise < uDissolve - 0.06) discard;
    float sedimentEdge = smoothstep(uDissolve + 0.10, uDissolve - 0.04, sedimentNoise);
    gl_FragColor.rgb += vec3(1.0, 0.61, 0.18) * sedimentEdge * 1.6 * (0.4 + uKick);`,
  );
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <fog_fragment>',
    `#include <fog_fragment>
    float sedimentHeightFactor = exp(-max(vSedimentWorldPosition.y - uFogHeight, 0.0) * 0.18);
    float sedimentFog = 1.0 - exp(-uFogDensity * uFogDensity * length(vSedimentWorldPosition - cameraPosition) * length(vSedimentWorldPosition - cameraPosition) * sedimentHeightFactor);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.35, 0.37, 0.40), clamp(sedimentFog, 0.0, 0.85));`,
  );
  shader.customProgramCacheKey = () => `sediment-${options.key}`;
}

function pbrMaterial(set, uniforms, key, extra = {}, options = {}) {
  const material = new THREE.MeshStandardMaterial({
    map: set.albedo,
    normalMap: set.normalMap,
    roughnessMap: set.roughnessMap,
    aoMap: set.aoMap,
    metalness: 0.15,
    ...extra,
  });
  material.onBeforeCompile = (shader) => injectFogAndDissolve(shader, uniforms, { key, ...options });
  return material;
}

// Shared uniform objects. App mutates .value; shaders see the change.
export function createSharedUniforms() {
  return {
    uDissolve: { value: 0 },
    uTime: { value: 0 },
    uKick: { value: 0 },
    uBandLow: { value: 0 },
    uBandMid: { value: 0 },
    uBandHigh: { value: 0 },
    uFogDensity: { value: FOG.density },
    uFogHeight: { value: FOG.height },
  };
}

export function createNaveMaterials(textures, uniforms, registry) {
  const fogUniforms = {
    uDissolve: uniforms.uDissolve, uTime: uniforms.uTime, uKick: uniforms.uKick,
    uFogDensity: uniforms.uFogDensity, uFogHeight: uniforms.uFogHeight,
  };
  const concrete = pbrMaterial(textures.concrete, fogUniforms, 'concrete');
  const steel = pbrMaterial(textures.steel, fogUniforms, 'steel', { metalness: 0.85, roughness: 0.55 });
  const ground = pbrMaterial(textures.concrete, fogUniforms, 'ground', {}, { dissolve: false });
  ground.map = textures.concrete.albedo.clone();
  ground.map.repeat.set(8, 8);
  ground.map.needsUpdate = true;
  registry.register(ground.map, 'textures');
  const emissive = new THREE.MeshStandardMaterial({
    color: 0x111111, roughness: 0.6, metalness: 0.2,
    emissiveMap: textures.emissive, emissive: new THREE.Color(PALETTE.amber),
    emissiveIntensity: 1.2,
  });
  emissive.onBeforeCompile = (shader) => {
    shader.uniforms.uBandLow = uniforms.uBandLow;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>', '#include <common>\nuniform float uBandLow;',
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance *= 0.55 + 1.1 * uBandLow;`,
    );
    shader.customProgramCacheKey = () => 'sediment-emissive';
  };
  for (const material of [concrete, steel, ground, emissive]) registry.register(material, 'materials');
  return { concrete, steel, ground, emissive };
}
