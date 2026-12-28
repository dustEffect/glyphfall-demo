// Sole writer of window.__DEMO__. Captures console.error and
// window.onerror, hooks renderer shader errors, and publishes the
// report JSON into <pre id="demo-report"> when ready (and with
// ?debug=1). Updated once per second from app.js.

export class DebugReporter {
  constructor(renderer, options) {
    this.renderer = renderer;
    this.debugMode = options.debugMode;
    this.consoleErrors = [];
    this.glslErrors = [];
    this.report = {
      ready: false,
      glslErrors: this.glslErrors,
      consoleErrors: this.consoleErrors,
      counts: { particles: 0, instances: 0, drawCalls: 0, triangles: 0, textures: 0, geometries: 0 },
      act: '',
      scene: '',
      t: 0,
      bands: { low: 0, mid: 0, high: 0 },
      fps: 0,
      renderScale: 1,
      frameMeanLuma: 0,
    };
    window.__DEMO__ = this.report;
    const originalError = console.error.bind(console);
    console.error = (...args) => {
      if (this.consoleErrors.length < 20) this.consoleErrors.push(args.map(String).join(' '));
      originalError(...args);
    };
    window.addEventListener('error', (event) => {
      if (this.consoleErrors.length < 20) this.consoleErrors.push(String(event.message));
    });
    renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
      const log = [gl.getShaderInfoLog(vertexShader), gl.getShaderInfoLog(fragmentShader)].filter(Boolean).join(' | ');
      if (this.glslErrors.length < 20) this.glslErrors.push(log || 'shader error');
    };
    this.preElement = document.getElementById('demo-report');
    this.lastPublish = -1;
  }

  setReady() {
    this.report.ready = true;
    this.publish();
  }

  update(state, nowSeconds) {
    Object.assign(this.report.counts, state.counts);
    this.report.act = state.act;
    this.report.scene = state.scene;
    this.report.t = state.t;
    this.report.bands = state.bands;
    this.report.fps = state.fps;
    this.report.renderScale = state.renderScale;
    this.report.frameMeanLuma = state.frameMeanLuma;
    if (nowSeconds - this.lastPublish >= 1) {
      this.lastPublish = nowSeconds;
      this.publish();
    }
  }

  publish() {
    if ((this.debugMode || this.report.ready) && this.preElement) {
      this.preElement.textContent = JSON.stringify(this.report);
      if (this.report.ready) document.title = 'READY';
    }
  }
}
