/**
 * The single resource-management point (contract rule 8): every texture,
 * geometry, material, render target and temporary canvas is registered
 * here, and teardown disposes each one exactly once.
 */

/**
 * Create a dispose registry.
 *
 * A resource is an object with a dispose() method (three.js types) or a
 * plain function (e.g. zeroing a temporary canvas' width and height).
 * dispose() runs every registered resource once, in registration order,
 * then empties the registry: a second dispose() is a no-op, and a later
 * register() re-arms it.
 *
 * @returns {{ register: (resource: object | function) => void, dispose: () => void }}
 */
export function createDisposeRegistry() {
  const registered = [];

  return {
    register(resource) {
      registered.push(resource);
    },

    dispose() {
      for (const resource of registered) {
        if (typeof resource === 'function') {
          resource();
        } else {
          resource.dispose();
        }
      }
      registered.length = 0;
    },
  };
}
