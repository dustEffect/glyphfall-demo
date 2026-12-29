// Single source of truth for window.__DEMO__ + the DOM report writer.
// Captures console.error and window.onerror into consoleErrors, and wires
// renderer.debug.onShaderError into glslErrors.
import * as THREE from "three";

export class DebugWriter {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {object} opts { debug: boolean }
   */
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    this.debug = opts.debug === true;
    this.consoleErrors = [];
    this.glslErrors = [];
    this.renderer.debug.onShaderError = (gl, program, vertShader, fragShader) => {
      const lines = [];
      if (vertShader) lines.push("VERT: " + gl.getShaderInfoLog(vertShader));
      if (fragShader) lines.push("FRAG: " + gl.getShaderInfoLog(fragShader));
      const log = lines.join("\n").slice(0, 1200);
      if (log && log !== "\n") {
        this.glslErrors.push(log);
        console.error("GLSL ERROR: " + log);
      }
    };
    this._onConsoleError = (...args) => {
      this.consoleErrors.push(args.map(String).join(" ").slice(0, 300));
    };
    this._onError = (event) => {
      // window error event: report the real message and location when present
      const err = event && event.error;
      const msg = (event && event.message) || (err && err.message) || "unknown";
      const src = (event && event.filename) || "";
      const line = (event && event.lineno) || "";
      this.consoleErrors.push(`${msg} (${src}:${line})`);
    };
    console.error = this._onConsoleError;
    window.addEventListener("error", this._onError);
    this.frameLumaBuffer = new Uint8Array(16 * 9 * 4);
    this._gl = null;
    this.demo = {
      ready: false, glslErrors: [], consoleErrors: [],
      counts: { particles: 0, instances: 0, drawCalls: 0, triangles: 0, textures: 0, geometries: 0, reduced: false },
      act: 1, scene: "", t: 0, bands: { low: 0, mid: 0, high: 0 }, fps: 0, renderScale: 1, frameMeanLuma: 0,
    };
    window.__DEMO__ = this.demo;
  }

  // @param {number} scale effective render scale
  setResolution(width, height, scale) {
    this._w = width; this._h = height; this._scale = scale;
  }

  // @param {number} ms frame time
  setFps(ms) {
    if (ms <= 0) return;
    const inst = 1000 / ms;
    this.demo.fps = this.demo.fps * 0.7 + inst * 0.3;
  }

  // @param {object} counts { particles, instances, reduced }
  setCounts(counts) {
    this.demo.counts.particles = counts.particles ?? 0;
    this.demo.counts.instances = counts.instances ?? 0;
    this.demo.counts.reduced = counts.reduced === true;
  }

  setFinalTargetProvider(fn) { this._getFinalTarget = fn; }
  setGlContext(gl) { this._gl = gl; }

  // @param {number} textureCount
  setResourceCount(textureCount, geometryCount) {
    this.demo.counts.textures = textureCount;
    this.demo.counts.geometries = geometryCount;
  }

  // Debug: dump the canvas PNG (or luma) into the DOM. Called once per second.
  debugCanvasCapture(capture) {
    try {
      const gl = this._gl;
      const w = this.renderer.domElement.width, h = this.renderer.domElement.height;
      const buf = new Uint8Array(Math.min(w, 128) * Math.min(h, 72) * 4);
      gl.readPixels(0, 0, Math.min(w, 128), Math.min(h, 72), gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 4) sum += (buf[i] * 0.2126 + buf[i + 1] * 0.7152 + buf[i + 2] * 0.0722);
      const avg = sum / (buf.length / 4) / 255;
      const pre = document.getElementById("demo-pixels") ?? (() => { const p = document.createElement("pre"); p.id = "demo-pixels"; p.hidden = true; document.body.appendChild(p); return p; })();
      if (capture) {
        let dataUrl = "";
        try { dataUrl = this.renderer.domElement.toDataURL("image/png"); } catch (err) { dataUrl = "err:" + err.message; }
        pre.textContent = dataUrl;
      } else {
        pre.textContent = JSON.stringify({ lumaAvg: avg, w, h });
      }
    } catch {}
  }

  // Read the composed frame for the mean luma (16x9) - called 1x/s.
  updateFrame(frame, info) {
    const demo = this.demo;
    demo.t = frame.time;
    demo.act = frame.act;
    demo.scene = frame.sceneId;
    demo.bands.low = frame.features.low;
    demo.bands.mid = frame.features.mid;
    demo.bands.high = frame.features.high;
    demo.renderScale = this._scale ?? 1;
    demo.drawCalls = info.render.calls;
    demo.triangles = info.render.triangles;
    demo.glslErrors = this.glslErrors.slice(0, 20);
    demo.consoleErrors = this.consoleErrors.slice(0, 20);
    try {
      const lumaCanvas = this._lumaCanvas ?? (this._lumaCanvas = (() => {
        const c = document.createElement("canvas");
        c.width = 16; c.height = 9;
        return c;
      })());
      const ctx2d = lumaCanvas.getContext("2d");
      ctx2d.drawImage(this.renderer.domElement, 0, 0, 16, 9);
      const data = ctx2d.getImageData(0, 0, 16, 9).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        sum += (data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722) / 255;
      }
      demo.frameMeanLuma = sum / 144;
    } catch {
      demo.frameMeanLuma = 0;
    }
  }

  // Write the DOM report + update the title at least once a second.
  publish() {
    this.demo.ready = true;
    const pre = document.getElementById("demo-report");
    if (pre) pre.textContent = JSON.stringify(this.demo);
    document.title = "READY";
  }
}
