// Procedural geometry builders. Pure: (params, rng) -> BufferGeometry.
import * as THREE from "three";

// Fish loft: body from a profile curve, 24 rings x 12 segments, plus tail and dorsal fin.
// The mesh is unit-ish (length ~1) and animated in the vertex shader.
// @param {{ seed: number, rings?: number, segments?: number }} params
// @param {() => number} rng deterministic generator
// @returns {THREE.BufferGeometry}
export function buildFishGeometry({ seed = 0, rings = 24, segments = 12 } = {}, rng) {
  const rand = rng;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const bodyCount = rings * segments;
  const profile = [];
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1); // 0 = head, 1 = tail
    // spine height curve: belly swell near 0.35, tapering to tail
    const swell = Math.sin(Math.min(1, t * 1.6) * Math.PI) * 0.9;
    const profileH = 0.028 + 0.055 * swell * (1 - 0.55 * t);
    const profileW = 0.014 + 0.05 * swell * (1 - 0.55 * t);
    profile.push({ t, h: profileH, w: profileW });
  }
  for (let i = 0; i < rings; i++) {
    const { t, h, w } = profile[i];
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      const x = (t - 0.5) * 1.0; // along body
      const y = Math.sin(a) * h;
      const z = Math.cos(a) * w;
      positions.push(x, y, z);
      // normal approx outward
      const n = new THREE.Vector3(0, Math.sin(a), Math.cos(a)).normalize();
      normals.push(n.x, n.y, n.z);
      uvs.push(t, j / segments);
    }
  }
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const j2 = (j + 1) % segments;
      const a = i * segments + j, b = i * segments + j2;
      const c = (i + 1) * segments + j, d = (i + 1) * segments + j2;
      indices.push(a, c, b, b, c, d);
    }
  }
  // close head: fan from head ring to a point at the nose (x = -0.5)
  const headCenter = positions.length / 3;
  positions.push(-0.5, 0, 0);
  normals.push(-1, 0, 0);
  uvs.push(0, 0);
  for (let j = 0; j < segments; j++) {
    const a = j, b = (j + 1) % segments;
    indices.push(headCenter, b, a);
  }
  // tail fin: two vertical quads at the tail tip (x = +0.5..+0.5+len)
  const tailStart = positions.length / 3;
  const tailLen = 0.36, tailH = 0.19;
  positions.push(0.5, 0, 0); normals.push(0, 0, 1); uvs.push(1, 0.5);                    // root
  positions.push(0.5 + tailLen, 0, 0); normals.push(0, 0, 1); uvs.push(1, 0.5);          // tip
  positions.push(0.5, tailH, 0); normals.push(0, 0, 1); uvs.push(1, 1.0);                // upper edge
  positions.push(0.5 + tailLen, tailH * 0.9, 0); normals.push(0, 0, 1); uvs.push(1, 0.9); // upper tip
  positions.push(0.5, -tailH, 0); normals.push(0, 0, 1); uvs.push(1, 0.0);               // lower edge
  positions.push(0.5 + tailLen, -tailH * 0.9, 0); normals.push(0, 0, 1); uvs.push(1, 0.1); // lower tip
  // connect tail ring to root
  for (let j = 0; j < segments; j++) {
    const a = (rings - 1) * segments + j, b = (rings - 1) * segments + (j + 1) % segments;
    indices.push(a, b, tailStart);
  }
  // tail fin blades (upper and lower)
  indices.push(tailStart, tailStart + 1, tailStart + 2);
  indices.push(tailStart + 2, tailStart + 1, tailStart + 3);
  indices.push(tailStart, tailStart + 4, tailStart + 1);
  indices.push(tailStart + 4, tailStart + 1, tailStart + 5);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// Kelp ribbon: tapered strip 12 segments, height 1, drawn up the y axis.
// @returns {THREE.BufferGeometry}
export function buildKelpGeometry(segments = 12) {
  const positions = []; const normals = []; const uvs = []; const indices = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments; // 0 bottom, 1 tip
    const halfW = 0.075 * (1 - 0.6 * t) + 0.012;
    const y = t;
    positions.push(-halfW, y, 0); normals.push(0, 0, 1); uvs.push(0, t);
    positions.push(halfW, y, 0); normals.push(0, 0, 1); uvs.push(1, t);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
    indices.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// Medusa dome: lathe from a noisy silhouette (>= 64 segments guess).
// @returns {THREE.BufferGeometry}
export function buildMedusaGeometry(segments = 96, points = 36, seed = 0, rng) {
  const prof = [];
  for (let i = 0; i <= points; i++) {
    const t = i / points; // 0 top, 1 bottom rim
    // bell silhouette: narrow top, wide rim, rounded profile
    const r = 0.55 * Math.pow(Math.sin(t * Math.PI * 0.52), 0.72);
    const y = 0.52 - t * 0.66;
    prof.push(new THREE.Vector2(Math.max(0.001, r), y));
  }
  const geo = new THREE.LatheGeometry(prof, segments);
  return geo;
}

// Tentacle fan: a ribbon strip per tentacle, hanging from the dome rim
// and fanning outward. 12 segments per tentacle, 12 tentacles.
// @returns {THREE.BufferGeometry}
export function buildTentacleGeometry(segments = 12, count = 12) {
  const positions = []; const normals = []; const uvs = [];
  const indices = [];
  const aSeed = [];
  let vertexOffset = 0;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + 0.37;
    const baseR = 0.38;
    const baseX = Math.cos(angle) * baseR;
    const baseZ = Math.sin(angle) * baseR;
    const outwardX = Math.cos(angle) * 0.45;
    const outwardZ = Math.sin(angle) * 0.45;
    const seed = i * 0.83;
    for (let j = 0; j <= segments; j++) {
      const t = j / segments;
      const spread = 0.45 * t * t; // fans out as it descends
      const w = 0.16 * (1 - t * 0.78) + 0.012;
      const x = baseX + outwardX * spread;
      const z = baseZ + outwardZ * spread;
      positions.push(x - w, -t * 0.95, z); normals.push(0, 0, 1); uvs.push(0, t); aSeed.push(seed);
      positions.push(x + w, -t * 0.95, z); normals.push(0, 0, 1); uvs.push(1, t); aSeed.push(seed);
    }
    for (let j = 0; j < segments; j++) {
      const a = vertexOffset + j * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
    vertexOffset += (segments + 1) * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("aSeed", new THREE.Float32BufferAttribute(aSeed, 1));
  geo.setIndex(indices);
  return geo;
}


