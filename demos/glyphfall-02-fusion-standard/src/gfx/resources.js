/**
 * Adapts temporary browser resources to the shared disposable registry.
 */

/**
 * Register a temporary canvas and clear its backing store during cleanup.
 * @param {{ track(resource: { dispose(): void }): object }} resources Shared resource registry.
 * @param {HTMLCanvasElement} canvas Temporary canvas to release.
 * @returns {HTMLCanvasElement} The registered canvas.
 */
export function trackCanvas(resources, canvas) {
  if (!resources || typeof resources.track !== 'function') {
    throw new TypeError('Canvas cleanup requires a resource registry.');
  }
  if (!canvas || typeof canvas.width !== 'number' || typeof canvas.height !== 'number') {
    throw new TypeError('A temporary canvas must expose width and height.');
  }
  resources.track({
    dispose() {
      canvas.width = 0;
      canvas.height = 0;
    },
  });
  return canvas;
}
