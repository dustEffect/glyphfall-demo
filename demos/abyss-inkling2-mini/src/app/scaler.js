// Dynamic resolution scaler: backs off if frames are slow, recovers when fast.
import { POST } from "../config.js";

export class ScaleController {
  constructor() {
    this.renderScale = 1.0;
    this.check = { fast: 0, slow: 0 };
  }

  // @returns {boolean} true if the scale changed this tick
  tick(dt, apply) {
    if (dt > POST.frameTimeSlowMs * 2) {
      this.check.slow += dt;
      this.check.fast = 0;
    } else if (dt > 0 && dt < POST.frameTimeFastMs * 2) {
      this.check.fast += dt;
      this.check.slow = 0;
    }
    if (this.check.slow > POST.slowSustainMs && this.renderScale > POST.minRenderScale) {
      this.renderScale = Math.max(POST.minRenderScale, this.renderScale - 0.1);
      this.check.slow = 0;
      apply();
      return true;
    }
    if (this.check.fast > POST.fastSustainMs && this.renderScale < 1) {
      this.renderScale = Math.min(1, this.renderScale + 0.1);
      this.check.fast = 0;
      apply();
      return true;
    }
    return false;
  }
}
