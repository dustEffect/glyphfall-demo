// UI: loading screen with real progress, discreet Start button,
// monospace title, horizontal sine-wave scroller on a 2D canvas,
// act/scene indicator, thin progress bar, FPS counter and an
// act-skip button. No scroll: the root is 100vw x 100vh.

export class UI {
  constructor(elements) {
    this.elements = elements;
    this.scrollerOffset = 0;
    this.scrollText = 'SEDIMENT  -  BRUTALISM  -  POEIRA  -  NUCLEO  -  128 BPM  -  D DORIAN  -  ';
  }

  setLoading(progress, label) {
    this.elements.loadingBar.style.width = `${Math.round(progress * 100)}%`;
    this.elements.loadingLabel.textContent = label;
    if (progress >= 1) this.elements.loadingScreen.classList.add('hidden');
  }

  showError(message) {
    this.elements.loadingLabel.textContent = `Error: ${message}`;
    this.elements.loadingScreen.classList.remove('hidden');
  }

  showStart(inspectionMode) {
    this.elements.startButton.hidden = false;
    this.elements.startButton.textContent = inspectionMode ? 'Inspection mode (visual only)' : 'Start Demo';
  }

  setAct(label, progress) {
    this.elements.actLabel.textContent = label;
    this.elements.progressBar.style.width = `${Math.round(progress * 100)}%`;
  }

  setFps(value) {
    this.elements.fpsLabel.textContent = `${Math.round(value)} fps`;
  }

  drawScroller() {
    const { scroller } = this.elements;
    const context = scroller.getContext('2d');
    const width = scroller.width;
    const height = scroller.height;
    context.clearRect(0, 0, width, height);
    context.font = '12px monospace';
    context.fillStyle = '#ff9b2f';
    const text = this.scrollText.repeat(3);
    const segmentWidth = 110;
    for (let x = -this.scrollerOffset; x < width + segmentWidth; x += segmentWidth) {
      const start = Math.floor((x + this.scrollerOffset) / segmentWidth) * 15 % text.length;
      const segment = text.slice(start, start + 15);
      const y = height / 2 + Math.sin((x + this.scrollerOffset) * 0.02) * 6;
      context.fillText(segment, x, y);
    }
    this.scrollerOffset += 1.2;
  }
}
