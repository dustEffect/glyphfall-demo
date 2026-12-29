// Camera path interpolation from timeline data. Pure: data -> { position, lookAt }.
// No three.js, no DOM. LookAt and position returned as plain [x, y, z] arrays.

// @param {Array<{bar: number, position: [number,number,number], lookAt: [number,number,number]}>} path
// @param {number} bar fractional bar
// @returns {{ position: [number,number,number], lookAt: [number,number,number] }}
export function sampleCameraPath(path, bar) {
  if (!path || path.length === 0) return { position: [0, 0, 0], lookAt: [0, 0, -1] };
  if (path.length === 1) return { position: [...path[0].position], lookAt: [...path[0].lookAt] };
  if (bar <= path[0].bar) return { position: [...path[0].position], lookAt: [...path[0].lookAt] };
  if (bar >= path[path.length - 1].bar) {
    const last = path[path.length - 1];
    return { position: [...last.position], lookAt: [...last.lookAt] };
  }
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    if (bar >= a.bar && bar <= b.bar) {
      const span = b.bar - a.bar;
      const t = span <= 0 ? 0 : (bar - a.bar) / span;
      const e = t * t * (3 - 2 * t); // smoothstep interpolation
      const pos = [0, 1, 2].map((k) => a.position[k] + (b.position[k] - a.position[k]) * e);
      const look = [0, 1, 2].map((k) => a.lookAt[k] + (b.lookAt[k] - a.lookAt[k]) * e);
      return { position: pos, lookAt: look };
    }
  }
  return { position: [...path[0].position], lookAt: [...path[0].lookAt] };
}

// FOV interpolation for an act: lerp between fovStart and fovEnd by act progress.
// @param {{ fovStart?: number, fovEnd?: number }} act
// @param {number} progress 0..1
// @returns {number} fov degrees
export function sampleFov(act, progress) {
  const start = act.fovStart ?? 60;
  const end = act.fovEnd ?? start;
  const p = Math.min(1, Math.max(0, progress));
  return start + (end - start) * p;
}
