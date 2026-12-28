// Timeline arithmetic. Acts are data (startBar inclusive, endBar
// exclusive); this module only interprets them, never hard-codes them.

export function secondsPerBeat(bpm) {
  return 60 / bpm;
}

export function secondsPerBar(bpm) {
  return secondsPerBeat(bpm) * 4;
}

export function secondsFromBar(bar, bpm) {
  return (bar - 1) * secondsPerBar(bpm);
}

export function barFromSeconds(seconds, bpm) {
  return 1 + seconds / secondsPerBar(bpm);
}

export function actAtBar(acts, bar) {
  for (const act of acts) {
    if (bar >= act.startBar && bar < act.endBar) return act;
  }
  return acts[acts.length - 1];
}

export function actAtSeconds(acts, seconds, bpm) {
  return actAtBar(acts, barFromSeconds(seconds, bpm));
}

export function actProgress(acts, seconds, bpm) {
  const act = actAtSeconds(acts, seconds, bpm);
  const start = secondsFromBar(act.startBar, bpm);
  const end = secondsFromBar(act.endBar, bpm);
  return Math.min(1, Math.max(0, (seconds - start) / (end - start)));
}

export function dropBars(acts) {
  return acts.filter((act) => act.startBar > 1).map((act) => act.startBar);
}

export function stepInBar(bar, beat, step16) {
  return (beat - 1) * 4 + step16;
}
