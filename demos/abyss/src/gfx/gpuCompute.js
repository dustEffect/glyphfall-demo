// One GPUComputationRenderer lifecycle for every particle system: grid,
// initial textures, variables, dependencies, uniforms, init/compute checks.

import * as THREE from 'three';
import { GPUComputationRenderer } from 'three/addons/misc/GPUComputationRenderer.js';

/**
 * Builds one compute candidate: grid (texels) + optional HalfFloat data
 * type, one initial texture per variable, dependencies and uniforms, then
 * init, an error drain, the first compute and an error check (allocation
 * failures surface as GL errors there, D38). Uniforms are set before init()
 * (init merges the dependency samplers into the map). On any failure the
 * candidate is disposed and null is returned, so callers fall back (the D12
 * reduce ladder in snow/smoke, the static degrade in fish) without leaking
 * compute targets.
 * @param {object} deps {renderer: THREE.WebGLRenderer, gridX: number,
 *   gridY: number, halfFloat: boolean, variables: Array<{name: string,
 *   fragment: string, dependencies: number[], uniforms: Object<string, *>}>,
 *   fillInitial: (textures: object[]) => void}. `dependencies` are indices
 *   into `variables`; plain uniform values are wrapped as {value} here.
 * @returns {{gpu: object, variables: object[], textures: object[]}|null}
 *   The built candidate, or null when the GL stack cannot host it.
 */
export function buildComputeCandidate({ renderer, gridX, gridY, halfFloat, variables, fillInitial }) {
  const context = renderer.getContext();
  const gpu = new GPUComputationRenderer(gridX, gridY, renderer);
  if (halfFloat) gpu.setDataType(THREE.HalfFloatType);
  const textures = [];
  const built = [];
  for (const spec of variables) {
    const initial = gpu.createTexture();
    textures.push(initial);
    built.push(gpu.addVariable(spec.name, spec.fragment, initial));
  }
  fillInitial(textures);
  for (let i = 0; i < built.length; i += 1) {
    gpu.setVariableDependencies(built[i],
      variables[i].dependencies.map((index) => built[index]));
    const uniforms = built[i].material.uniforms;
    for (const name in variables[i].uniforms) {
      uniforms[name] = { value: variables[i].uniforms[name] };
    }
  }
  if (gpu.init() !== null) { gpu.dispose(); return null; }
  // Allocation failures surface as GL errors on the first compute (D38).
  context.getError(); // drain errors pending from earlier boot tasks
  gpu.compute();
  if (context.getError() !== 0) { gpu.dispose(); return null; }
  return { gpu, variables: built, textures };
}