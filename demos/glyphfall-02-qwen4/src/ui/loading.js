// Loading screen with real progress and the clean failure path (contract:
// each generator reports progress and yields the event loop; a failed
// generator shows its message instead of a white screen).
import { generatePaperSet, generateInkIronSet, generateDataStripesSet, TEXTURE_SIZE } from "../assets/textures.js";
import { generateGlyphAtlas } from "../core/glyphs.js";
import { createNoiseVolume } from "../core/fields.js";

/**
 * Creates the loading screen controller over the index.html markup.
 * @param {Document} document the page document
 * @returns {{ setProgress: (fraction: number, label: string) => void, fail: (message: string) => void, hide: () => void }}
 */
export function createLoadingScreen(document) {
  const root = document.getElementById("loading");
  const fill = document.getElementById("loading-fill");
  const label = document.getElementById("loading-label");
  const error = document.getElementById("loading-error");
  return {
    /**
     * @param {number} fraction boot progress in [0, 1]
     * @param {string} label name of the running generator
     */
    setProgress(fraction, labelText) {
      const clamped = Math.min(Math.max(fraction, 0), 1);
      fill.style.width = `${(clamped * 100).toFixed(1)}%`;
      label.textContent = `${labelText.toUpperCase()} ${(clamped * 100).toFixed(0)}%`;
    },
    /** Shows the failure message; the demo aborts cleanly (never white). */
    fail(message) {
      error.textContent = message;
      label.textContent = "LOADING FAILED";
    },
    hide() {
      root.style.display = "none";
    },
  };
}

/**
 * Runs the boot generators sequentially with real progress: each task reports
 * before it runs and the event loop is yielded (requestAnimationFrame) between
 * tasks so the loading screen paints (contract: < 6 s boot budget, no freeze).
 * @param {{ label: string, run: () => unknown }[]} tasks generators in boot order
 * @param {(fraction: number, label: string) => void} report progress reporter
 * @returns {Promise<unknown[]>} task results in order
 */
export async function runGenerators(tasks, report) {
  const results = [];
  for (let i = 0; i < tasks.length; i += 1) {
    report(i / tasks.length, tasks[i].label);
    results.push(await tasks[i].run());
    // Yield to the event loop; rAF or the timeout wins, whichever comes first
    // (headless virtual-time mode fires rAF only sporadically).
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
      setTimeout(resolve, 50);
    });
  }
  report(1, "ready");
  return results;
}

/**
 * The boot asset pipeline: the three PBR sets, the SDF glyph atlas and the
 * 3D noise volume, run through runGenerators with real progress. main.js
 * stays the thin composition root; the generator list lives with the loading
 * screen that reports it.
 * @param {() => number} rng seeded generator shared by the generators
 * @param {(fraction: number, label: string) => void} report progress reporter
 * @returns {Promise<{atlas: object, textureSets: number}>} the glyph atlas and the generated asset group count
 */
export async function runAssetGenerators(rng, report) {
  const results = await runGenerators(
    [
      { label: "paper PBR set", run: () => generatePaperSet({ size: TEXTURE_SIZE }, rng) },
      { label: "ink/iron PBR set", run: () => generateInkIronSet({ size: TEXTURE_SIZE }, rng) },
      { label: "data stripes PBR set", run: () => generateDataStripesSet({ size: TEXTURE_SIZE }, rng) },
      { label: "SDF glyph atlas", run: () => generateGlyphAtlas() },
      { label: "3D noise volume", run: () => createNoiseVolume({}, rng) },
    ],
    report,
  );
  return { atlas: results[3], textureSets: results.length };
}