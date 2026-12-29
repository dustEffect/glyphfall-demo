// Single owner of resource disposal. Registers textures, geometries, materials,
// render targets and canvases; disposes them in dispose().
import * as THREE from "three";

export class ResourceRegistry {
  constructor() { this.items = []; }
  // @param {THREE.Texture|THREE.BufferGeometry|THREE.Material|THREE.WebGLRenderTarget|HTMLCanvasElement} item
  // @param {string} label kept for logs (disposed once)
  add(item, label = "") {
    if (!item) return;
    this.items.push({ item, label });
    return item;
  }
  // Same as add() for an array of items.
  addAll(items, label = "") { for (const i of items) this.add(i, label); }
  dispose() {
    for (const { item } of this.items) {
      try {
        if (item && typeof item.dispose === "function") item.dispose();
        else if (item && item.width !== undefined) { item.width = 1; item.height = 1; }
      } catch { /* disposed already */ }
    }
    this.items = [];
  }
}
