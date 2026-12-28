// Procedural geometries: fluted lathe pillar, swept vault with
// ribs, fBm-displaced monolith. Pure functions of their parameters.

import * as THREE from 'three';
import { makeNoise } from '../core/noise.js';
import { SEED } from '../config.js';

function pillarProfile(height, radius) {
  const rows = [
    [0, 1.35], [0.02, 1.3], [0.06, 1.15], [0.12, 1.0],
    [0.5, 1.07], [0.88, 1.0], [0.94, 1.22], [0.98, 1.28], [1, 1.18],
  ];
  return rows.map(([t, scale]) => new THREE.Vector2(radius * scale, t * height));
}

export function makePillar({ height = 26, radius = 1, flutes = 16, segments = 48 }) {
  const geometry = new THREE.LatheGeometry(pillarProfile(height, radius), segments);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const theta = Math.atan2(z, x);
    const fade = Math.min(1, Math.min(y / 1.5, (height - y) / 1.5));
    const scale = 1 + 0.035 * Math.cos(flutes * theta) * fade;
    position.setX(i, x * scale);
    position.setZ(i, z * scale);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function mergeNonIndexed(geometries) {
  const converted = geometries.map((geometry) => (geometry.index ? geometry.toNonIndexed() : geometry));
  let vertexCount = 0;
  for (const geometry of converted) vertexCount += geometry.attributes.position.count;
  const indexCount = vertexCount;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(indexCount);
  let vertexOffset = 0;
  let indexOffset = 0;
  for (let g = 0; g < converted.length; g += 1) {
    const source = converted[g];
    positions.set(source.attributes.position.array, vertexOffset * 3);
    normals.set(source.attributes.normal.array, vertexOffset * 3);
    if (source.attributes.uv) uvs.set(source.attributes.uv.array, vertexOffset * 2);
    for (let i = 0; i < source.attributes.position.count; i += 1) indices[indexOffset + i] = vertexOffset + i;
    vertexOffset += source.attributes.position.count;
    indexOffset += source.attributes.position.count;
    if (converted[g] !== geometries[g]) converted[g].dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(Array.from(indices));
  return merged;
}

function vaultShell(curve, radius, segments, profileSteps) {
  const frames = curve.computeFrenetFrames(segments, false);
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  for (let s = 0; s <= segments; s += 1) {
    const t = s / segments;
    const point = curve.getPointAt(t);
    for (let p = 0; p <= profileSteps; p += 1) {
      const angle = Math.PI * (p / profileSteps);
      const offset = new THREE.Vector3(
        -Math.sin(angle) * radius,
        Math.cos(angle) * radius,
        0,
      ).applyMatrix4(new THREE.Matrix4().makeBasis(
        frames.normals[s], frames.binormals[s], frames.tangents[s],
      ));
      positions.push(point.x + offset.x, point.y + offset.y, point.z + offset.z);
      normals.push(Math.cos(angle), 0, Math.sin(angle));
      uvs.push(t * 4, p / profileSteps);
    }
  }
  for (let s = 0; s < segments; s += 1) {
    for (let p = 0; p < profileSteps; p += 1) {
      const a = s * (profileSteps + 1) + p;
      const b = a + profileSteps + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

function vaultRib(curve, radius, t, profileSteps) {
  const point = curve.getPointAt(t);
  const tangent = curve.getTangentAt(t);
  const side = new THREE.Vector3(-tangent.y, tangent.x, 0).normalize();
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  for (let p = 0; p <= profileSteps; p += 1) {
    const angle = Math.PI * (p / profileSteps);
    const normal = new THREE.Vector3(0, Math.cos(angle), Math.sin(angle));
    for (const ringRadius of [radius - 0.05, radius + 0.35]) {
      const offset = normal.clone().multiplyScalar(ringRadius);
      positions.push(point.x + offset.x, point.y + offset.y, point.z + offset.z);
      normals.push(normal.x, normal.y, normal.z);
      uvs.push(p / profileSteps, ringRadius);
    }
  }
  for (let p = 0; p < profileSteps; p += 1) {
    const a = p * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

export function makeVault({ radius = 6, length = 34, segments = 24, profileSteps = 12 }) {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-length / 2, 0, 0),
    new THREE.Vector3(-length / 4, 0, 2),
    new THREE.Vector3(length / 4, 0, 2),
    new THREE.Vector3(length / 2, 0, 0),
  ]);
  const parts = [vaultShell(curve, radius, segments, profileSteps)];
  for (let rib = 2; rib < segments; rib += 4) parts.push(vaultRib(curve, radius, rib / segments, profileSteps));
  return mergeNonIndexed(parts);
}

export function makeMonolith({ width = 3, height = 9, depth = 2, segments = 4, displacement = 0.25 }) {
  const noise = makeNoise(SEED + 11);
  const geometry = new THREE.BoxGeometry(width, height, depth, segments, segments * 2, segments);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const edgeFactor = Math.max(Math.abs(x) / (width / 2), Math.abs(y) / (height / 2), Math.abs(z) / (depth / 2));
    const bevel = edgeFactor > 0.92 ? 0.94 : 1;
    const amount = (noise.fbm3(x * 0.8, y * 0.8, z * 0.8, 3, 2, 0.5) - 0.5) * displacement * 2;
    position.setXYZ(i, x * bevel + amount * Math.sign(x || 1) * 0.2, y * bevel, z * bevel);
  }
  geometry.computeVertexNormals();
  return geometry;
}
