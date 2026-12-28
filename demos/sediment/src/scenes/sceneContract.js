// Scene contract. Every scene exposes exactly:
//
//   { id, scene, camera, init(ctx), update(frame), render(renderer,
//     target), resize(width, height), dispose() }
//
// `ctx` carries shared resources (registry, materials, geometries,
// particle system, sparks, shared uniforms). `frame` carries the
// song position, act, act progress, delta, elapsed time, features,
// attractor and camera path. No scene hard-codes bars or seconds;
// timing comes from the timeline data through the frame.

import * as THREE from 'three';

export function createCamera(fov) {
  return new THREE.PerspectiveCamera(fov, 1, 0.1, 300);
}

export function curveFromPoints(points) {
  return new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
}

export function makeGround(registry, material, size) {
  const geometry = new THREE.PlaneGeometry(size, size);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  registry.register(geometry, 'geometries');
  return mesh;
}
