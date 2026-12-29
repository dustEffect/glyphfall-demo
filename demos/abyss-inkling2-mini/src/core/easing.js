// Pure easing functions. All take t in [0, 1] unless noted.
// Smoothstep.
export function smoothstep(t) { return t * t * (3 - 2 * t); }
// Cubic ease-out.
export function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
// Cubic ease-in-out.
export function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
// Linear.
export function linear(t) { return t; }
// Bar-to-seconds conversion. 140 BPM, 4/4: beat = 60/bpm, bar = 4 beats.
// @param {number} bar
// @param {number} bpm
// @returns {number} seconds
export function barToSeconds(bar, bpm) { return bar * (4 * 60 / bpm); }
// Seconds to bar (fractional).
export function secondsToBar(seconds, bpm) { return seconds / (4 * 60 / bpm); }
