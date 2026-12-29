// Shared camera motion for the four acts: path smoothing, FOV interpolation,
// kick-driven shake, and aspect tracking.
import * as THREE from "three";
import { sampleCameraPath, sampleFov } from "../core/camera.js";

export class CameraController {
  constructor(camera) {
    this.camera = camera;
    this.cameraTarget = { position: new THREE.Vector3(), lookAt: new THREE.Vector3() };
    this.cameraLookSmoothed = new THREE.Vector3(0, 0, 0);
    this.fovSmoothed = 60;
  }

  update(frame, actEntry, kick) {
    const sample = sampleCameraPath(actEntry.cameraPath, frame.bar);
    this.cameraTarget.position.set(sample.position[0], sample.position[1], sample.position[2]);
    this.cameraTarget.lookAt.set(sample.lookAt[0], sample.lookAt[1], sample.lookAt[2]);
    const k = 0.045;
    this.camera.position.lerp(this.cameraTarget.position, k);
    this.cameraLookSmoothed.lerp(this.cameraTarget.lookAt, k * 1.5);
    const shake = kick * 0.12;
    const t = frame.time ?? 0;
    this.camera.position.x += Math.sin(t * 47.3) * shake;
    this.camera.position.y += Math.sin(t * 39.1) * shake;
    this.camera.lookAt(this.cameraLookSmoothed);
    const targetFov = sampleFov(actEntry, frame.actProgress);
    this.fovSmoothed += (targetFov - this.fovSmoothed) * 0.04;
    if (Math.abs(this.camera.fov - this.fovSmoothed) > 0.01) {
      this.camera.fov = this.fovSmoothed;
      this.camera.updateProjectionMatrix();
    }
  }

  aspectResize(w, h) {
    if (this.camera.aspect !== w / h) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }
}
