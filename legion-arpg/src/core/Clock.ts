/**
 * Separates real-time (UI/camera) from combat simulation time (60Hz fixed ticks).
 * CommandPause and SystemPause completely freeze combat time and discard accumulated dt on resume.
 */
export class SimulationClock {
  readonly fixedDt: number;
  readonly tickRate: number;

  simTick = 0;
  combatTimeSec = 0;
  realTimeSec = 0;
  commandPauseTimeSec = 0;
  systemPauseTimeSec = 0;

  private accumulator = 0;

  constructor(tickRate = 60) {
    this.tickRate = tickRate;
    this.fixedDt = 1 / tickRate;
  }

  reset(): void {
    this.simTick = 0;
    this.combatTimeSec = 0;
    this.realTimeSec = 0;
    this.commandPauseTimeSec = 0;
    this.systemPauseTimeSec = 0;
    this.accumulator = 0;
  }

  /** Discard any accumulated real-time delta (called on pause/resume to prevent tick bursts). */
  discardAccumulator(): void {
    this.accumulator = 0;
  }

  /**
   * Advances real-time and returns how many fixed combat ticks should run this frame.
   * When paused, combat ticks = 0 and accumulator is kept at 0.
   */
  advanceFrame(
    realDt: number,
    isCommandPaused: boolean,
    isSystemPaused: boolean,
    maxTicksPerFrame = 4,
  ): number {
    const clampedDt = Math.min(Math.max(realDt, 0), 0.1);
    this.realTimeSec += clampedDt;

    if (isSystemPaused) {
      this.systemPauseTimeSec += clampedDt;
      this.accumulator = 0;
      return 0;
    }

    if (isCommandPaused) {
      this.commandPauseTimeSec += clampedDt;
      this.accumulator = 0;
      return 0;
    }

    this.accumulator += clampedDt;
    let ticks = 0;
    while (this.accumulator >= this.fixedDt && ticks < maxTicksPerFrame) {
      this.accumulator -= this.fixedDt;
      ticks++;
    }
    if (ticks >= maxTicksPerFrame) {
      this.accumulator = 0;
    }
    return ticks;
  }

  stepSimTick(): void {
    this.simTick++;
    this.combatTimeSec = this.simTick * this.fixedDt;
  }

  secToTicks(sec: number): number {
    return Math.max(1, Math.round(sec * this.tickRate));
  }
}
