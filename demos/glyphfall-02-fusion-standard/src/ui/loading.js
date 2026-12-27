// Normalize progress for the loading screen and timeline.

/**
 * @param {number} currentSeconds Elapsed time in seconds.
 * @param {number} durationSeconds Total duration in seconds.
 * @returns {number} Fraction between zero and one.
 */
export function getProgress(currentSeconds, durationSeconds) {
  const fraction = currentSeconds / durationSeconds;
  return durationSeconds > 0 && !Number.isNaN(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
}

/**
 * @param {HTMLElement} container Loading overlay.
 * @param {HTMLProgressElement} bar Loading progress bar.
 * @param {HTMLElement} label Percentage display.
 * @returns {(progress: number) => boolean} Render a fraction and return whether loading is complete.
 */
export function createLoading(container, bar, label) {
  return (progress) => {
    const fraction = Number.isFinite(progress) ? getProgress(progress, 1) : 0;
    const percentage = `${Math.round(fraction * 100)}%`;
    bar.value = fraction;
    bar.textContent = percentage;
    label.textContent = percentage;
    container.hidden = fraction === 1;
    return container.hidden;
  };
}
