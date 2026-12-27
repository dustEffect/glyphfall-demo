// Render target set: HalfFloat HDR scene + transition A/B targets and the
// UnsignedByte postfx output; all registered, all rebuilt by resize().

import * as THREE from 'three';

const HDR_OPTIONS = {
  type: THREE.HalfFloatType,
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
};

const OUTPUT_OPTIONS = {
  type: THREE.UnsignedByteType,
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
};

/**
 * Creates the render target set.
 * @param {object} registry Resource registry (disposes the targets).
 * @returns {{resize: (width: number, height: number) => void,
 *   scene: object|null, transitionA: object|null, transitionB: object|null,
 *   output: object|null}} Live fields; null until the first resize().
 */
export function createTargets(registry) {
  let scene = null;
  let transitionA = null;
  let transitionB = null;
  let output = null;

  function make(width, height, options) {
    return registry.register(new THREE.WebGLRenderTarget(width, height, options));
  }

  /**
   * (Re)builds or resizes every target to the scaled drawing-buffer size.
   * @param {number} width Buffer pixels.
   * @param {number} height Buffer pixels.
   */
  function resize(width, height) {
    if (!scene) {
      scene = make(width, height, HDR_OPTIONS);
      transitionA = make(width, height, HDR_OPTIONS);
      transitionB = make(width, height, HDR_OPTIONS);
      output = make(width, height, OUTPUT_OPTIONS);
      return;
    }
    scene.setSize(width, height);
    transitionA.setSize(width, height);
    transitionB.setSize(width, height);
    output.setSize(width, height);
  }

  return {
    resize,
    get scene() {
      return scene;
    },
    get transitionA() {
      return transitionA;
    },
    get transitionB() {
      return transitionB;
    },
    get output() {
      return output;
    },
  };
}