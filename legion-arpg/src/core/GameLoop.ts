/**
 * Browser requestAnimationFrame loop measuring real frame delta and frame times.
 */
export class GameLoop {
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private running = false;

  start(onFrame: (realDtSec: number, frameTimeMs: number) => void): void {
    if (this.running) return;
    this.running = true;
    this.lastTimestamp = performance.now();

    const tick = (now: number) => {
      if (!this.running) return;
      const frameMs = Math.max(0, now - this.lastTimestamp);
      this.lastTimestamp = now;
      const realDtSec = Math.min(frameMs / 1000, 0.1);
      onFrame(realDtSec, frameMs);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
