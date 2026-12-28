// SceneManager: knows only the scene contract. It tracks the
// current act, starts a timed transition when the act changes, and
// updates both scenes while one is running. Rendering stays with
// the app and PostPipeline.

import { easeInOutCubic } from '../core/easing.js';

export const TRANSITION_SECONDS = 2;

export class SceneManager {
  constructor(scenesById, acts) {
    this.scenesById = scenesById;
    this.acts = acts;
    this.current = null;
    this.previous = null;
    this.transitionProgress = 1;
    this.transitionType = 'none';
  }

  snapTo(act) {
    this.current = this.scenesById[act.scene];
    this.previous = null;
    this.transitionProgress = 1;
  }

  update(frame) {
    const act = frame.act;
    const target = this.scenesById[act.scene];
    if (!this.current) {
      this.current = target;
      this.current.update(frame);
      return { transitioning: false, scene: this.current };
    }
    if (target !== this.current && this.transitionProgress >= 1) {
      this.previous = this.current;
      this.current = target;
      this.transitionProgress = 0;
      this.transitionType = act.transition;
    }
    if (this.transitionProgress < 1) {
      this.transitionProgress = Math.min(1, this.transitionProgress + frame.delta / TRANSITION_SECONDS);
      this.previous.update(frame);
      this.current.update(frame);
      return {
        transitioning: this.transitionProgress < 1,
        from: this.previous,
        to: this.current,
        progress: easeInOutCubic(this.transitionProgress),
        type: this.transitionType,
      };
    }
    this.previous = null;
    this.current.update(frame);
    return { transitioning: false, scene: this.current };
  }

  resize(width, height) {
    for (const scene of Object.values(this.scenesById)) scene.resize(width, height);
  }

  dispose() {
    for (const scene of Object.values(this.scenesById)) scene.dispose();
  }
}
