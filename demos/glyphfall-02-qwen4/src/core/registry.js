// Scene list plus the single resource dispose registry (contract rules 2, 3, 8).
// One instance per run, created in main.js and injected; never a module singleton.

const SCENE_CONTRACT_METHODS = ["init", "update", "render", "resize", "dispose"];

/**
 * Validates a scene against the scene contract {id, init, update, render, resize, dispose}.
 * @param {unknown} scene candidate scene object
 * @throws {Error} if the scene does not honor the contract
 */
function assertSceneContract(scene) {
  if (scene === null || typeof scene !== "object") {
    throw new Error("scene must be an object");
  }
  const id = scene.id;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error("scene.id must be a non-empty string");
  }
  for (const method of SCENE_CONTRACT_METHODS) {
    if (typeof scene[method] !== "function") {
      throw new Error(`scene "${id}" is missing contract method ${method}()`);
    }
  }
}

// Per-registry state: created once by createRegistry and mutated by the
// module-level helpers below, so no factory body exceeds the size cap.
function createRegistryState() {
  return { scenes: new Map(), resources: [] };
}

/**
 * Registers a scene; the app shell calls this once per act (one line per
 * scene). Rejects contract violations and duplicate ids.
 * @param {object} registry per-registry state
 * @param {object} scene scene honoring the scene contract
 * @returns {object} the registered scene
 */
function registerScene(registry, scene) {
  assertSceneContract(scene);
  if (registry.scenes.has(scene.id)) {
    throw new Error(`duplicate scene id: ${scene.id}`);
  }
  registry.scenes.set(scene.id, scene);
  return scene;
}

/**
 * Looks a scene up by id.
 * @param {object} registry per-registry state
 * @param {string} id scene id
 * @returns {object | null} the scene, or null when unknown
 */
function getScene(registry, id) {
  return registry.scenes.get(id) ?? null;
}

/**
 * Lists scenes in registration order (a copy; the list stays private).
 * @param {object} registry per-registry state
 * @returns {object[]} registered scenes
 */
function listScenes(registry) {
  return Array.from(registry.scenes.values());
}

/**
 * Tracks a disposable resource: texture, geometry, material, render target
 * or canvas-like object exposing dispose(). For a bare canvas, track a
 * wrapper whose dispose() zeroes width/height after last use.
 * @param {object} registry per-registry state
 * @param {{ dispose(): void }} disposable resource to dispose at teardown
 * @returns {{ dispose(): void }} the same resource, for chaining
 */
function trackResource(registry, disposable) {
  if (disposable === null || typeof disposable.dispose !== "function") {
    throw new Error("track() expects an object with a dispose() method");
  }
  registry.resources.push(disposable);
  return disposable;
}

/**
 * Disposes every tracked resource, last tracked first (dependents before
 * dependencies), then clears the list. One failing dispose never stops the
 * rest; failures are rethrown together so teardown stays observable.
 * @param {object} registry per-registry state
 * @throws {AggregateError} when at least one dispose() threw
 */
function disposeAllResources(registry) {
  const errors = [];
  for (let i = registry.resources.length - 1; i >= 0; i -= 1) {
    try {
      registry.resources[i].dispose();
    } catch (error) {
      errors.push(error);
    }
  }
  registry.resources.length = 0;
  if (errors.length > 0) {
    throw new AggregateError(errors, `disposeAll: ${errors.length} resource(s) failed to dispose`);
  }
}

/**
 * Creates the run's registry: the scene list plus the single dispose registry.
 * @returns {{
 *   registerScene: (scene: object) => object,
 *   getScene: (id: string) => object | null,
 *   listScenes: () => object[],
 *   track: (disposable: { dispose(): void }) => object,
 *   disposeAll: () => void
 * }} the registry instance
 */
export function createRegistry() {
  const registry = createRegistryState();
  return {
    registerScene: (scene) => registerScene(registry, scene),
    getScene: (id) => getScene(registry, id),
    listScenes: () => listScenes(registry),
    track: (disposable) => trackResource(registry, disposable),
    disposeAll: () => disposeAllResources(registry),
  };
}