// Composition root: builds the renderer, UI, shared features and
// debug reporter, then hands everything to the App. Dependencies
// flow in one direction; nothing here is imported by other modules.

import * as THREE from 'three';
import { App } from './app/app.js';
import { UI } from './app/ui.js';
import { DebugReporter } from './debug/debug.js';

const params = new URLSearchParams(location.search);
const parsed = {
  t: params.has('t') ? Number(params.get('t')) : undefined,
  act: params.has('act') ? Number(params.get('act')) : undefined,
  debug: params.get('debug') === '1',
};

const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.setClearColor(0x0d0e10, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const ui = new UI({
  loadingScreen: document.getElementById('loading-screen'),
  loadingBar: document.getElementById('loading-bar'),
  loadingLabel: document.getElementById('loading-label'),
  startButton: document.getElementById('start-button'),
  scroller: document.getElementById('scroller'),
  actLabel: document.getElementById('act-label'),
  progressBar: document.getElementById('progress-bar'),
  fpsLabel: document.getElementById('fps-label'),
});

const features = { low: 0, mid: 0, high: 0, kick: 0, bar: 1, beat: 1, step: 0 };
const debug = new DebugReporter(renderer, { debugMode: parsed.debug });
const app = new App(renderer, ui, features, debug, parsed);

ui.elements.startButton.addEventListener('click', () => {
  ui.elements.startButton.hidden = true;
  app.start();
});
document.getElementById('skip-button').addEventListener('click', () => app.skipToNextAct());
window.addEventListener('resize', () => app.applySize());

app.init().catch((error) => console.error('Sediment failed to start:', error));
