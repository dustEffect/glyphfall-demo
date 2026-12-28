// 20 000 instanced spark quads, stretched along velocity. CPU
// physics on preallocated arrays; the dummy Object3D is reused for
// every instance, so the update allocates nothing.

import * as THREE from 'three';
import { mulberry32 } from '../core/prng.js';
import { SEED, SPARK_COUNT, PALETTE } from '../config.js';

export class Sparks {
  constructor(registry, count = SPARK_COUNT) {
    this.count = count;
    const rng = mulberry32(SEED + 31);
    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    for (let i = 0; i < count; i += 1) this.respawn(i, rng, true);
    const geometry = new THREE.PlaneGeometry(1, 1);
    const material = new THREE.MeshBasicMaterial({
      color: PALETTE.amber, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    this.mesh.frustumCulled = false;
    this.dummy = new THREE.Object3D();
    this.target = new THREE.Vector3();
    this.velocityVector = new THREE.Vector3();
    registry.register(geometry, 'geometries');
    registry.register(material, 'materials');
  }

  respawn(index, rng = mulberry32(SEED + index), anywhere = false) {
    const base = index * 3;
    const angle = rng() * Math.PI * 2;
    const radius = anywhere ? rng() * 38 : 4 + rng() * 6;
    this.positions[base] = Math.cos(angle) * radius;
    this.positions[base + 1] = anywhere ? rng() * 18 + 1 : 1 + rng() * 3;
    this.positions[base + 2] = Math.sin(angle) * radius;
    this.velocities[base] = (rng() - 0.5) * 8;
    this.velocities[base + 1] = 2 + rng() * 6;
    this.velocities[base + 2] = (rng() - 0.5) * 8;
    this.life[index] = 0.5 + rng() * 1.5;
  }

  update(delta, visible) {
    this.mesh.visible = visible;
    if (!visible) return;
    const rng = mulberry32(SEED + 999);
    for (let i = 0; i < this.count; i += 1) {
      const base = i * 3;
      this.life[i] -= delta;
      this.velocities[base + 1] -= 9.8 * delta;
      this.positions[base] += this.velocities[base] * delta;
      this.positions[base + 1] += this.velocities[base + 1] * delta;
      this.positions[base + 2] += this.velocities[base + 2] * delta;
      if (this.life[i] <= 0 || this.positions[base + 1] < 0.2) this.respawn(i, rng);
      const speed = Math.hypot(this.velocities[base], this.velocities[base + 1], this.velocities[base + 2]);
      this.dummy.position.set(this.positions[base], this.positions[base + 1], this.positions[base + 2]);
      this.velocityVector.set(this.velocities[base], this.velocities[base + 1], this.velocities[base + 2]);
      this.target.copy(this.dummy.position).add(this.velocityVector);
      this.dummy.lookAt(this.target);
      this.dummy.scale.set(0.15 + speed * 0.12, 0.04, 0.04);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.visible = false;
  }
}
