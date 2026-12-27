// T11 architecture rules as a static import scan (contract: layering
// core -> audio|gfx -> scenes -> app, no audio<->scenes imports, no circular
// imports, __DEMO__ as the only window global). The scanner is a pure function
// over (path -> source) maps: fixture tests prove it catches violations, the
// real-tree test enforces them on src/.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RUN_DIR = fileURLToPath(new URL("..", import.meta.url));

// Layer of each source file, by path under src/. null = not a scanned layer.
const LAYERS = {
  "config.js": "config",
  "core/": "core",
  "assets/": "assets",
  "gfx/": "gfx",
  "audio/": "audio",
  "scenes/": "scenes",
  "app/": "app",
  "ui/": "app",
  "main.js": "app",
};

// Allowed import targets per layer (docs/ARCHITECTURE.md "Import rules").
const LAYER_RULES = {
  config: [],
  core: ["config"],
  assets: ["core", "config"],
  gfx: ["core", "config", "three"],
  audio: ["core", "config"],
  scenes: ["core", "gfx", "assets", "config", "three"],
  app: ["core", "config", "assets", "gfx", "audio", "scenes", "three"],
};

// The one file allowed to write the __DEMO__ global (contract rule 9).
const DEBUG_FILE = "src/app/debug.js";

function layerOf(path) {
  const relative = path.replace(/^src\//, "");
  for (const [prefix, layer] of Object.entries(LAYERS)) {
    if (prefix.endsWith("/") ? relative.startsWith(prefix) : relative === prefix) {
      return layer;
    }
  }
  return null;
}

// Resolves a relative specifier against the importing file; returns the
// normalized src/-relative path, or null when the file is not under src/.
function resolveSpecifier(importerPath, specifier) {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const base = importerPath.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "." || part === "") {
      continue;
    }
    if (part === "..") {
      base.pop();
    } else {
      base.push(part);
    }
  }
  const resolved = base.join("/");
  return resolved.startsWith("src/") ? resolved : null;
}

function extractSpecifiers(source) {
  const specifiers = [];
  // Static imports, including the multi-line `import {\n a,\n b\n} from "x"`.
  const patterns = [
    /import\s+(?!\()[^;]*?from\s*["']([^"']+)["']/g,
    /import\s*["']([^"']+)["']/g,
    /import\(\s*["']([^"']+)["']\s*\)/g, // dynamic imports count too
  ];
  for (const pattern of patterns) {
    let match = pattern.exec(source);
    while (match !== null) {
      specifiers.push(match[1]);
      match = pattern.exec(source);
    }
  }
  return specifiers;
}

// window/globalThis data-property writes: the property names written.
function extractGlobalWrites(source) {
  const writes = [];
  const pattern = /(?:window|globalThis)\s*\.\s*([A-Za-z_$][\w$]*)\s*=[^=]/g;
  let match = pattern.exec(source);
  while (match !== null) {
    writes.push(match[1]);
    match = pattern.exec(source);
  }
  return writes;
}

// Checks one file's imports and window writes; records into graph for cycles.
function scanFile(path, source, violations, graph) {
  const layer = layerOf(path);
  if (layer === null) {
    return;
  }
  const targets = [];
  for (const specifier of extractSpecifiers(source)) {
    if (specifier === "three" || specifier.startsWith("three/")) {
      if (!LAYER_RULES[layer].includes("three")) {
        violations.push(`${path}: layer "${layer}" must not import three`);
      }
      continue;
    }
    const resolved = resolveSpecifier(path, specifier);
    if (resolved === null) {
      violations.push(`${path}: unexpected external import "${specifier}"`);
      continue;
    }
    const targetLayer = layerOf(resolved);
    if (targetLayer === null) {
      violations.push(`${path}: import "${specifier}" leaves the scanned layers`);
      continue;
    }
    targets.push(resolved);
    // Same-layer imports (a scene's helpers, main.js -> app/*) never cross a layer.
    if (targetLayer !== layer && !LAYER_RULES[layer].includes(targetLayer)) {
      violations.push(`${path}: layer "${layer}" must not import layer "${targetLayer}" (${specifier})`);
    }
  }
  graph.set(path, targets);
  for (const property of extractGlobalWrites(source)) {
    if (property === "__DEMO__" && path === DEBUG_FILE) {
      continue;
    }
    if (property.startsWith("on")) {
      continue; // event handlers (window.onerror) are not data globals
    }
    violations.push(`${path}: window.${property} write outside the debug module (only __DEMO__ is allowed)`);
  }
}

// Circular imports: depth-first search with an in-progress mark.
function detectCycles(graph) {
  const violations = [];
  const state = new Map(); // path -> 1 in progress, 2 done
  const stack = [];
  function visit(path) {
    if (state.get(path) === 1) {
      const cycle = [...stack.slice(stack.indexOf(path)), path].join(" -> ");
      violations.push(`circular import: ${cycle}`);
      return;
    }
    if (state.get(path) === 2) {
      return;
    }
    state.set(path, 1);
    stack.push(path);
    for (const target of graph.get(path) ?? []) {
      visit(target);
    }
    stack.pop();
    state.set(path, 2);
  }
  for (const path of graph.keys()) {
    visit(path);
  }
  return violations;
}

/**
 * Scans a source tree for architecture violations.
 * @param {Map<string, string>} files path ("src/..." form) -> source text
 * @returns {string[]} human-readable violations, empty when the tree complies
 */
export function scanSources(files) {
  const violations = [];
  const graph = new Map(); // importer -> [resolved local targets]
  for (const [path, source] of files) {
    scanFile(path, source, violations, graph);
  }
  violations.push(...detectCycles(graph));
  return violations;
}

// Reads every .js file under src/ into a path -> source map.
function readSourceTree(root) {
  const files = new Map();
  for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (entry.endsWith(".js")) {
      files.set(`src/${entry}`, readFileSync(join(root, entry), "utf8"));
    }
  }
  return files;
}

test("scan flags a core module importing scenes", () => {
  const files = new Map([["src/core/bad.js", 'import { act1Scene } from "../scenes/act1-typography.js";']]);
  const violations = scanSources(files);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /core.*must not import layer "scenes"/);
});

test("scan flags config importing anything", () => {
  const files = new Map([["src/config.js", 'import { mulberry32 } from "./core/rng.js";']]);
  assert.match(scanSources(files)[0], /config.*must not import/);
});

test("scan flags audio and scenes importing each other", () => {
  const files = new Map([
    ["src/audio/bad.js", 'import { act1Scene } from "../scenes/act1-typography.js";'],
    ["src/scenes/bad.js", 'import { createSequencer } from "../audio/sequencer.js";'],
  ]);
  const violations = scanSources(files);
  assert.equal(violations.length, 2);
  assert.ok(violations.some((v) => /audio.*must not import layer "scenes"/.test(v)));
  assert.ok(violations.some((v) => /scenes.*must not import layer "audio"/.test(v)));
});

test("scan flags core importing three and flags circular imports", () => {
  const files = new Map([
    ["src/core/bad.js", 'import * as THREE from "three";'],
    ["src/app/a.js", 'import "./b.js";'],
    ["src/app/b.js", 'import "./a.js";'],
  ]);
  const violations = scanSources(files);
  assert.ok(violations.some((v) => /core.*must not import three/.test(v)));
  assert.ok(violations.some((v) => v.startsWith("circular import:")));
});

test("scan allows only the debug module to write window globals", () => {
  const ok = new Map([["src/app/debug.js", "window.__DEMO__ = {};\nwindow.onerror = handler;"]]);
  assert.deepEqual(scanSources(ok), []);
  const bad = new Map([["src/app/other.js", "window.__DEMO__ = {};\nwindow.foo = 1;"]]);
  const violations = scanSources(bad);
  assert.equal(violations.length, 2);
});

test("scan follows dynamic imports (the scenes' lazy three import is legal)", () => {
  const files = new Map([["src/scenes/x.js", 'const THREE = await import("three");']]);
  assert.deepEqual(scanSources(files), []);
  const badCore = new Map([["src/core/y.js", 'const THREE = await import("three");']]);
  assert.match(scanSources(badCore)[0], /must not import three/);
});

test("scan allows same-layer imports (a scene's own helper modules)", () => {
  const files = new Map([["src/scenes/act3-attractors.js", 'import { createAct3Gpgpu } from "./act3-gpgpu.js";']]);
  assert.deepEqual(scanSources(files), []);
});

test("the source tree complies with every architecture rule", () => {
  const files = readSourceTree(join(RUN_DIR, "src"));
  assert.ok(files.size > 15, `expected the full source tree, found ${files.size} files`);
  assert.deepEqual(scanSources(files), []);
});