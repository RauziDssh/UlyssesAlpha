export type RequestSource = 'manual' | 'hold';

export interface PendingStartRequest {
  token: number;
  source: RequestSource;
  createdTick: number;
  expiryTick: number;
}

/**
 * Unified Manual + Hold AutoDrain Queue Executor (Section 7.2, 7.3, 7.4 & T08/T14/T15/T25/T34):
 * - Single press edge queues 1 manual start request (early input buffer max 1, expiry 0.30s).
 * - Holding trigger >= 0.30s activates AutoDrain (no double-fire on initial press edge).
 * - Release immediately stops AutoDrain and cancels auto-originated unstarted requests while
 *   keeping any already-started action running and preserving valid manual request until expiry.
 * - Enforces shared minimum start interval (0.25s) and EffectResolved gate before next start.
 */
export class QueueExecutor {
  pendingRequest: PendingStartRequest | null = null;
  autoDrainActive = false;
  holdElapsedSec = 0;
  nextEligibleTick = 0;

  /** True until the most recently started queue action emits EffectResolved (Section 7.1 & T34) */
  awaitingEffectResolved = false;
  activeBlockingActionId: string | null = null;

  /** Temporary hold timer (max 2.0s) when head entry is temporarily blocked by busy actor/defense */
  headHoldStartedTick: number | null = null;
  lastStatusNote = '';

  private nextToken = 1;
  private prevHeld = false;

  readonly holdThresholdSec = 0.3;
  readonly earlyBufferSec = 0.3;
  readonly minIntervalSec = 0.25;
  readonly tempHoldLimitSec = 2.0;

  reset(): void {
    this.pendingRequest = null;
    this.autoDrainActive = false;
    this.holdElapsedSec = 0;
    this.nextEligibleTick = 0;
    this.awaitingEffectResolved = false;
    this.activeBlockingActionId = null;
    this.headHoldStartedTick = null;
    this.lastStatusNote = '';
    this.prevHeld = false;
  }

  /** Called on pause, focus loss, disconnect, or encounter end to clear hold/buffer safely */
  clearInputAndAutoDrain(): void {
    this.autoDrainActive = false;
    this.holdElapsedSec = 0;
    this.prevHeld = false;
    this.pendingRequest = null;
  }

  cancelManualBuffer(): void {
    if (this.pendingRequest && this.pendingRequest.source === 'manual') {
      this.pendingRequest = null;
    }
  }

  /**
   * Updates hold state and produces at most 1 pendingRequest per legal step.
   * Both manual press and AutoDrain feed the exact same pendingRequest consumed by Simulation.tryStartQueueStep().
   */
  updateInput(
    pressedEdge: boolean,
    held: boolean,
    hasWorkToDrain: boolean,
    currentTick: number,
    dt: number,
    tickRate: number,
  ): void {
    // Expire stale request
    if (this.pendingRequest && currentTick >= this.pendingRequest.expiryTick) {
      this.pendingRequest = null;
    }

    if (!hasWorkToDrain) {
      this.autoDrainActive = false;
      this.holdElapsedSec = 0;
      this.prevHeld = held;
      this.pendingRequest = null;
      this.headHoldStartedTick = null;
      return;
    }

    const bufferTicks = Math.max(1, Math.round(this.earlyBufferSec * tickRate));

    // Manual press edge: 1 request (max 1 buffered)
    if (pressedEdge) {
      this.pendingRequest = {
        token: this.nextToken++,
        source: 'manual',
        createdTick: currentTick,
        expiryTick: currentTick + bufferTicks,
      };
      this.holdElapsedSec = 0;
    }

    if (held) {
      if (this.prevHeld || pressedEdge) {
        this.holdElapsedSec += dt;
        if (this.holdElapsedSec >= this.holdThresholdSec) {
          this.autoDrainActive = true;
        }
      }
      // AutoDrain only queues a new hold request when no request is pending and gate is eligible
      if (
        this.autoDrainActive &&
        !this.pendingRequest &&
        !this.awaitingEffectResolved &&
        currentTick >= this.nextEligibleTick
      ) {
        this.pendingRequest = {
          token: this.nextToken++,
          source: 'hold',
          createdTick: currentTick,
          expiryTick: currentTick + bufferTicks,
        };
      }
    } else {
      // Released: immediately stop AutoDrain and cancel auto-originated unstarted request (T15)
      this.autoDrainActive = false;
      this.holdElapsedSec = 0;
      if (this.pendingRequest && this.pendingRequest.source === 'hold') {
        this.pendingRequest = null;
      }
    }

    this.prevHeld = held;
  }

  canAttemptStart(currentTick: number): boolean {
    if (!this.pendingRequest) return false;
    if (this.awaitingEffectResolved) return false;
    if (currentTick < this.nextEligibleTick) return false;
    return true;
  }

  consumeRequestAndLockGate(
    blockingActionId: string | null,
    currentTick: number,
    tickRate: number,
  ): RequestSource {
    const src = this.pendingRequest?.source ?? 'manual';
    this.pendingRequest = null;
    this.headHoldStartedTick = null;
    this.nextEligibleTick = currentTick + Math.max(1, Math.round(this.minIntervalSec * tickRate));
    if (blockingActionId) {
      this.awaitingEffectResolved = true;
      this.activeBlockingActionId = blockingActionId;
    }
    return src;
  }

  notifyEffectResolved(actionId?: string): void {
    if (!this.awaitingEffectResolved) return;
    if (!actionId || actionId === this.activeBlockingActionId) {
      this.awaitingEffectResolved = false;
      this.activeBlockingActionId = null;
    }
  }

  /** Tracks temporary hold duration (max 2.0s) and returns true if timed out */
  trackTemporaryHold(currentTick: number, tickRate: number, reason: string): boolean {
    this.lastStatusNote = reason;
    if (this.headHoldStartedTick === null) {
      this.headHoldStartedTick = currentTick;
      return false;
    }
    const elapsedTicks = currentTick - this.headHoldStartedTick;
    return elapsedTicks >= Math.round(this.tempHoldLimitSec * tickRate);
  }

  clearTemporaryHold(): void {
    this.headHoldStartedTick = null;
  }
}
