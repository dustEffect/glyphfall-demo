// UI layer: loading screen with real progress, start button, HUD (title,
// sine-scroller, act indicator, progress bar, fps, act-skip button).
export class UI {
  /**
   * @param {object} opts { onStart, onSkip, title }
   */
  constructor(opts = {}) {
    this.opts = opts;
    this.loading = document.getElementById("loading");
    this.loadingBar = document.querySelector("#loading .bar-fill");
    this.loadingLabel = document.querySelector("#loading label");
    this.title = document.querySelector("#hud .title");
    this.scroller = document.getElementById("scroller");
    this.scrollerCanvas = document.getElementById("scroller-canvas");
    this.actIndicator = document.querySelector("#hud .act");
    this.progress = document.querySelector("#hud .progress-fill");
    this.fpsEl = document.querySelector("#hud .fps");
    this.startBtn = document.getElementById("start");
    this.skipBtn = document.getElementById("skip");
    this.scrollerCtx = this.scrollerCanvas ? this.scrollerCanvas.getContext("2d") : null;
    this.scrollerOffset = 0;
    this.scrollerText = "ABYSS - F# PHRYGIAN - 140 BPM - DEEP OCEAN - ";
    this.textWidth = 0;
    if (this.scrollerCanvas) {
      this.scrollerCanvas.width = 640;
      this.scrollerCanvas.height = 24;
      if (this.scrollerCtx) {
        this.scrollerCtx.font = "11px monospace";
        this.textWidth = this.scrollerCtx.measureText(this.scrollerText).width || 200;
      }
    }
    this.startBtn?.addEventListener("click", () => this.opts.onStart?.());
    this.skipBtn?.addEventListener("click", () => this.opts.onSkip?.());
  }

  // Hide/show the loading screen.
  setLoading(progress, label) {
    if (!this.loading) return;
    this.loading.classList.toggle("hidden", progress >= 1);
    if (this.loadingBar) this.loadingBar.style.width = `${Math.round(progress * 100)}%`;
    if (this.loadingLabel) this.loadingLabel.textContent = label ?? "";
  }

  // Set the loading error message (faulty generators surface here).
  showError(message) {
    if (this.loadingLabel) this.loadingLabel.textContent = `LOAD ERROR: ${message}`;
    this.loading?.classList.remove("hidden");
  }

  // HUD update, called every frame.
  updateHUD({ title, actIndex, actName, progress, fps }) {
    if (this.title && title) this.title.textContent = title;
    if (this.actIndicator) {
      this.actIndicator.textContent = `ACT ${actIndex + 1} - ${actName ?? ""}`;
    }
    if (this.progress) this.progress.style.width = `${Math.round(progress * 100)}%`;
    if (this.fpsEl) this.fpsEl.textContent = `${Math.round(fps)} FPS`;
    this.drawScroller();
  }

  // Horizontal scroller with sine wave displacement.
  drawScroller() {
    const ctx = this.scrollerCtx;
    if (!ctx) return;
    const w = this.scrollerCanvas.width, h = this.scrollerCanvas.height;
    this.scrollerOffset -= 1.1;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(158, 232, 255, 0.22)";
    ctx.font = "11px monospace";
    ctx.textBaseline = "middle";
    const step = Math.max(80, this.textWidth);
    for (let x = this.scrollerOffset % step; x < w; x += step) {
      const wobble = Math.sin((x + this.scrollerOffset) * 0.035) * 3;
      ctx.fillText(this.scrollerText, x, h / 2 + wobble);
    }
  }

  setReady() {
    this.loading?.classList.add("hidden");
    this.startBtn?.classList.remove("hidden");
    this.skipBtn?.classList.remove("hidden");
  }

  // Hide the start button once the demo is running.
  hideStart() {
    this.startBtn?.classList.add("hidden");
  }
}
