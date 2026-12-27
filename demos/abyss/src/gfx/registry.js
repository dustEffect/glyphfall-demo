// Single dispose registry: every disposable resource goes through here;
// also owns the acceptance counters (particles, instances).

/**
 * Creates the resource registry.
 * @returns {{register: (resource: object) => object,
 *   disposeAll: () => void,
 *   countParticles: (count: number) => void,
 *   countInstances: (count: number) => void,
 *   particleCount: number, instanceCount: number}} Registry API.
 */
export function createResourceRegistry() {
  const resources = [];
  let particleCount = 0;
  let instanceCount = 0;

  function isCanvas(resource) {
    return typeof resource.getContext === 'function'
      && typeof resource.width === 'number'
      && typeof resource.height === 'number';
  }

  /**
   * Registers a disposable resource and returns it (chainable).
   * @param {object} resource Anything with .dispose(), or a canvas.
   * @returns {object} The same resource.
   */
  function register(resource) {
    resources.push(resource);
    return resource;
  }

  /** Disposes every registered resource; canvases are zeroed, not disposed. */
  function disposeAll() {
    for (const resource of resources) {
      if (isCanvas(resource)) {
        // Contract: temp canvases are zeroed after use to free their memory.
        resource.width = 0;
        resource.height = 0;
      } else if (typeof resource.dispose === 'function') {
        resource.dispose();
      }
    }
    resources.length = 0;
  }

  /**
   * Adds to the particle acceptance counter.
   * @param {number} count Particles a system contributes.
   */
  function countParticles(count) {
    particleCount += count;
  }

  /**
   * Adds to the instance acceptance counter.
   * @param {number} count Instances a system contributes.
   */
  function countInstances(count) {
    instanceCount += count;
  }

  return {
    register,
    disposeAll,
    countParticles,
    countInstances,
    get particleCount() {
      return particleCount;
    },
    get instanceCount() {
      return instanceCount;
    },
  };
}