/**
 * Adapts the shared scene contract and centrally owns registered disposables.
 * This module has no browser, audio, or graphics-library dependencies.
 */

import { isScene } from './contracts.js';

/**
 * Create an idempotent registry that disposes resources in reverse acquisition
 * order, continuing cleanup if one resource fails.
 * @returns {{ track(resource: { dispose(): void }): object, dispose(): void }}
 */
export function createResourceRegistry() {
  const resources = [];
  const registered = new Set();
  let disposed = false;

  return Object.freeze({
    track(resource) {
      if (!resource || typeof resource.dispose !== 'function') {
        throw new TypeError('A registered resource must implement dispose().');
      }
      if (disposed) {
        throw new Error('Cannot register a resource after disposal.');
      }
      if (!registered.has(resource)) {
        registered.add(resource);
        resources.push(resource);
      }
      return resource;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const errors = [];
      for (let index = resources.length - 1; index >= 0; index -= 1) {
        try {
          resources[index].dispose();
        } catch (error) {
          errors.push(error);
        }
      }
      resources.length = 0;
      registered.clear();
      if (errors.length > 0) {
        throw new AggregateError(errors, 'One or more resources failed to dispose.');
      }
    },
  });
}

/**
 * Bind injected dependencies to a scene and forward its public lifecycle.
 * @param {import('./contracts.js').Scene} scene Scene implementing the shared contract.
 * @param {Record<string, unknown>} [dependencies={}] App-created dependencies.
 * @returns {import('./contracts.js').Scene & { context: object }}
 */
export function createSceneLifecycle(scene, dependencies = {}) {
  if (!isScene(scene)) {
    throw new TypeError('Scene does not implement the shared scene contract.');
  }
  if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) {
    throw new TypeError('Scene dependencies must be an object.');
  }

  const resources = createResourceRegistry();
  const context = Object.freeze({ ...dependencies, resources });
  let disposed = false;

  return Object.freeze({
    id: scene.id,
    context,
    init: () => scene.init(context),
    update: (frame) => scene.update(frame),
    render: (renderer, target) => scene.render(renderer, target),
    resize: (width, height) => scene.resize(width, height),
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        scene.dispose();
      } finally {
        resources.dispose();
      }
    },
  });
}
