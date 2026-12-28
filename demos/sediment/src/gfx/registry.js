// Single point of resource management. Everything disposable is
// registered here; disposeAll walks it in reverse creation order.

export class ResourceRegistry {
  constructor() {
    this.entries = [];
    this.kindCounts = { textures: 0, geometries: 0, materials: 0, renderTargets: 0 };
  }

  register(resource, kind) {
    if (kind && kind in this.kindCounts) this.kindCounts[kind] += 1;
    this.entries.push(resource);
    return resource;
  }

  counts() {
    return { ...this.kindCounts };
  }

  disposeAll() {
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      const resource = this.entries[i];
      try {
        if (resource && typeof resource.dispose === 'function') resource.dispose();
        if (resource && resource.isCanvas) {
          resource.width = 0;
          resource.height = 0;
        }
      } catch {
        // Disposal must never abort the rest of the teardown.
      }
    }
    this.entries = [];
  }
}
