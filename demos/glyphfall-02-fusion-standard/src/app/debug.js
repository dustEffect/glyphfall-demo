/**
 * Owns the sole window.__DEMO__ report, browser error hooks, and frame readback.
 * Sampling is rate-limited to one report per second.
 */

const PIXEL_WIDTH = 16;
const PIXEL_HEIGHT = 9;
const EMPTY_COUNTS = Object.freeze({
  drawCalls: 0,
  triangles: 0,
  textures: 0,
  geometries: 0,
});

function messageOf(error) {
  try { return Array.from(error, String).join(' '); } catch { return String(error); }
}

function readFrameLuma(renderer, rowPixels) {
  try {
    renderer.setRenderTarget(null);
    const gl = renderer.getContext();
    const width = PIXEL_WIDTH, height = PIXEL_HEIGHT;
    const sourceWidth = gl.drawingBufferWidth, sourceHeight = gl.drawingBufferHeight;
    if (!sourceWidth || !sourceHeight || rowPixels.length < sourceWidth * 4) return 0;
    let total = 0;
    for (let y = 0; y < height; y += 1) {
      const sourceY = Math.min(sourceHeight - 1, Math.floor((y + 0.5) * sourceHeight / height));
      gl.readPixels(0, sourceY, sourceWidth, 1, gl.RGBA, gl.UNSIGNED_BYTE, rowPixels);
      for (let x = 0; x < width; x += 1) {
        const offset = Math.floor((x + 0.5) * sourceWidth / width) * 4;
        total += (0.2126 * rowPixels[offset] + 0.7152 * rowPixels[offset + 1]
          + 0.0722 * rowPixels[offset + 2]) / 255;
      }
    }
    return total / (width * height);
  } catch {
    return 0;
  }
}

/**
 * Install debug reporting for one renderer and restore global hooks on disposal.
 * @param {{renderer:object,debug?:boolean,windowRef?:Window,documentRef?:Document}} options Browser references and renderer.
 * @returns {{report:object,setReady(boolean):void,update(object):void,dispose():void}} Report controls.
 */
export function createDebug({
  renderer,
  debug = false,
  windowRef = globalThis.window,
  documentRef = globalThis.document,
} = {}) {
  const report = {
    ready: false,
    glslErrors: [],
    consoleErrors: [],
    counts: { ...EMPTY_COUNTS },
    act: 1,
    scene: '',
    t: 0,
    bands: { low: 0, mid: 0, high: 0 },
    fps: 0,
    renderScale: 1,
    frameMeanLuma: 0,
    loadingProgress: 0,
    startupMs: null,
  };
  const output = documentRef.getElementById('demo-report') ?? documentRef.createElement('pre');
  output.id = 'demo-report';
  output.hidden = true;
  if (!output.parentNode) documentRef.body.append(output);
  windowRef.__DEMO__ = report;
  const originalError = console.error;
  const originalOnError = windowRef.onerror;
  let rowPixels = new Uint8Array(renderer.getContext().drawingBufferWidth * 4);
  let lastUpdate = -Infinity;
  function writeReport() {
    output.textContent = JSON.stringify(report);
  }
  const errorHandler = (...args) => {
    report.consoleErrors.push(messageOf(args));
    writeReport();
    return typeof originalOnError === 'function' ? originalOnError(...args) : false;
  };
  console.error = (...args) => {
    report.consoleErrors.push(messageOf(args));
    originalError.apply(console, args);
    writeReport();
  };
  windowRef.onerror = errorHandler;

  const previousShaderError = renderer.debug?.onShaderError;
  if (renderer.debug) {
    renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
      const logs = [gl.getShaderInfoLog(vertexShader), gl.getShaderInfoLog(fragmentShader)]
        .filter(Boolean);
      report.glslErrors.push(logs.join('\n') || 'Shader compilation failed.');
      previousShaderError?.(gl, program, vertexShader, fragmentShader);
    };
  }

  return {
    report,
    recordError(error) {
      report.consoleErrors.push(messageOf([error]));
      writeReport();
    },
    setLoadingProgress(progress) {
      report.loadingProgress = Math.max(0, Math.min(1, progress));
      if (debug) writeReport();
    },
    setStartupDuration(milliseconds) {
      report.startupMs = milliseconds;
      if (debug) writeReport();
    },
    setReady(ready) {
      report.ready = Boolean(ready);
      if (report.ready) documentRef.title = 'READY';
      writeReport();
    },
    update(metrics = {}) {
      const now = metrics.now ?? performance.now();
      if (now - lastUpdate < 1000) return;
      lastUpdate = now;
      const info = renderer.info ?? {};
      const sceneDiagnostics = metrics.sceneDiagnostics ?? {};
      if (rowPixels.length < renderer.getContext().drawingBufferWidth * 4) {
        rowPixels = new Uint8Array(renderer.getContext().drawingBufferWidth * 4);
      }
      report.act = metrics.act ?? report.act;
      report.scene = metrics.scene ?? report.scene;
      report.t = metrics.time ?? report.t;
      report.bands.low = metrics.bands?.low ?? 0;
      report.bands.mid = metrics.bands?.mid ?? 0;
      report.bands.high = metrics.bands?.high ?? 0;
      report.fps = metrics.fps ?? 0;
      report.renderScale = metrics.renderScale ?? 1;
      report.frameMeanLuma = readFrameLuma(renderer, rowPixels);
      if (Number.isFinite(sceneDiagnostics.particles)) report.counts.particles = sceneDiagnostics.particles;
      else delete report.counts.particles;
      if (Number.isFinite(sceneDiagnostics.instances)) report.counts.instances = sceneDiagnostics.instances;
      else delete report.counts.instances;
      if (Number.isFinite(sceneDiagnostics.particles) && typeof sceneDiagnostics.fallback === 'boolean') {
        report.counts.particleFallback = sceneDiagnostics.fallback;
      }
      else delete report.counts.particleFallback;
      report.counts.drawCalls = info.render?.calls ?? 0;
      report.counts.triangles = info.render?.triangles ?? 0;
      report.counts.textures = info.memory?.textures ?? 0;
      report.counts.geometries = info.memory?.geometries ?? 0;
      if (report.ready || debug) writeReport();
    },
    dispose() {
      console.error = originalError;
      windowRef.onerror = originalOnError;
      if (renderer.debug) renderer.debug.onShaderError = previousShaderError;
      delete windowRef.__DEMO__;
    },
  };
}
