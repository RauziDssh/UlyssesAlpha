/**
 * Fixed-timestep 60Hz game loop with rAF rendering interpolation,
 * timeScale support, and automatic pause on tab hidden / blur.
 */
export class GameLoop {
  private readonly fixedDt: number;
  private readonly onTick: () => void;
  private readonly onRender: (alpha: number, frameMs: number) => void;
  private readonly onAutoPause?: () => void;

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private accumulator = 0;
  private paused = false;
  private timeScale = 1.0;
  private running = false;

  /** Rolling frame time stats (ms) for performance telemetry */
  frameTimesMs: number[] = [];
  private readonly maxFrameSamples = 600;

  private boundVisibilityHandler: () => void;
  private boundBlurHandler: () => void;

  constructor(options: {
    fixedDt: number;
    onTick: () => void;
    onRender: (alpha: number, frameMs: number) => void;
    onAutoPause?: () => void;
  }) {
    this.fixedDt = options.fixedDt;
    this.onTick = options.onTick;
    this.onRender = options.onRender;
    this.onAutoPause = options.onAutoPause;

    this.boundVisibilityHandler = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.handleFocusLoss();
      }
    };
    this.boundBlurHandler = () => {
      this.handleFocusLoss();
    };
  }

  private handleFocusLoss(): void {
    if (!this.paused) {
      this.paused = true;
      this.accumulator = 0;
      this.onAutoPause?.();
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTimestamp = performance.now();
    this.accumulator = 0;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundVisibilityHandler);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', this.boundBlurHandler);
    }

    const loop = (now: number) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);

      const rawMs = now - this.lastTimestamp;
      this.lastTimestamp = now;

      // Record frame time
      if (rawMs > 0 && rawMs < 500) {
        this.frameTimesMs.push(rawMs);
        if (this.frameTimesMs.length > this.maxFrameSamples) {
          this.frameTimesMs.shift();
        }
      }

      // Clamp large dt spikes (e.g. tab switch)
      const clampedDt = Math.min(rawMs / 1000, 0.1);

      if (!this.paused) {
        this.accumulator += clampedDt * this.timeScale;
        const maxSteps = 8;
        let steps = 0;
        while (this.accumulator >= this.fixedDt && steps < maxSteps) {
          this.onTick();
          this.accumulator -= this.fixedDt;
          steps++;
        }
        if (steps === maxSteps) {
          this.accumulator = 0;
        }
      }

      const alpha = this.paused ? 1 : Math.min(1, this.accumulator / this.fixedDt);
      this.onRender(alpha, rawMs);
    };

    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundVisibilityHandler);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('blur', this.boundBlurHandler);
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.accumulator = 0;
  }

  isPaused(): boolean {
    return this.paused;
  }

  setTimeScale(scale: number): void {
    this.timeScale = Math.max(0.25, Math.min(4.0, scale));
  }

  getTimeScale(): number {
    return this.timeScale;
  }

  getAverageFrameMs(): number {
    if (this.frameTimesMs.length === 0) return 16.67;
    const sum = this.frameTimesMs.reduce((a, b) => a + b, 0);
    return sum / this.frameTimesMs.length;
  }
}
