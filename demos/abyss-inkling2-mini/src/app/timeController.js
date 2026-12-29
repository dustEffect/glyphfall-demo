// Time control: derived from the audio clock when running, or from the wall clock
// in skip/debug modes (audio off). Also computes the synthetic kick envelope.
import { BPM, SECONDS_PER_BAR } from "../config.js";
import { TIMELINE, actIndexForBar, actProgress, DROPS } from "../core/timeline.js";
import { secondsToBar, barToSeconds } from "../core/easing.js";

export class TimeController {
  constructor(opts) {
    this.audio = opts.audio;
    this.skipAudio = opts.skipAudio;
    this.startTime = opts.startTime;
    this.startTimeValue = opts.startTimeValue ?? 0;
    this.startAct = opts.startAct ?? 0;
    this.timeZero = opts.timeZero;
    this.time = 0;
  }

  setAudio(audio) {
    this.audio = { ctx: audio, startTime: this.startTimeValue };
  }

  getTime() {
    let time;
    if (this.audio) {
      time = this.audio.ctx.currentTime - this.audio.startTime;
    } else if (this.skipAudio) {
      const base = this.startAct > 0 ? barToSeconds(TIMELINE_START_BAR(this.startAct), BPM) : this.startTimeValue;
      time = base + (performance.now() - this.timeZero) / 1000;
    } else {
      time = 0; // paused until Start
    }
    this.time = time;
    return time;
  }

  frame() {
    const time = this.getTime();
    const bar = secondsToBar(time, BPM);
    const act = actIndexForBar(bar);
    const actProgressV = actProgress(bar, act);
    return { time, bar, act, actProgress: actProgressV };
  }

  kick(time) {
    let kick = 0;
    for (const dropBar of DROPS) {
      const dropTime = (dropBar - 1) * SECONDS_PER_BAR;
      const dt = time - dropTime;
      if (dt >= 0 && dt < 1.2) kick = Math.max(kick, Math.exp(-dt / 0.22));
    }
    return kick;
  }
}

function TIMELINE_START_BAR(act) {
  const entry = TIMELINE[act - 1];
  return entry ? entry.startBar : 1;
}
