import type { BalanceConfig } from '../config/balance';
import type { ActiveCombatMode } from '../control/CombatMode';
import type { SimInputFrame } from '../core/Simulation';
import { lenVec2 } from '../core/Math2D';
import { DualSenseGamepadInput, type GamepadSnapshot } from './Gamepad';
import { KeyboardMouseInput } from './KeyboardMouse';

export interface RoutedInput {
  simInput: SimInputFrame;
  cameraYawDelta: number;
  zoomDelta: number;
  pauseTogglePressed: boolean;
  debugTogglePressed: boolean;
  gamepadConnected: boolean;
  gamepadDisconnected: boolean;
  gamepadName: string;
}

/**
 * Unifies KBM and DualSense Gamepad inputs for v1.1 (Section 5.2):
 * - LeaderAction: LeftClick/R2 = Leader Personal Attack ONLY, E/Square = Queue Trigger (tap=1, hold=AutoDrain),
 *   Q/Circle = Cancel Manual Buffer / Abort GlobalCombo, RightClick/R1 = Parry, Space/Cross = Evade.
 * - CommandPause: E/Square = Add selected action to draft queue (no AutoDrain), Space/Cross = Commit queue,
 *   RightClick/R1/Q/Circle = Cancel edit, Tab/Triangle = Cycle target, 1-9/D-Pad = UI navigation.
 * - Strict mode-boundary isolation: holding E/Square across pause/resume never triggers AutoDrain until released & re-pressed.
 */
export class InputRouter {
  readonly kbm: KeyboardMouseInput;
  readonly gamepad: DualSenseGamepadInput;

  /** Prevents held E/Square from leaking across mode switches (T04) */
  private prevMode: ActiveCombatMode = 'LeaderAction';
  private requireQueueTriggerRelease = false;

  constructor(config: BalanceConfig, isActionCameraActive?: () => boolean, onBlur?: () => void) {
    this.kbm = new KeyboardMouseInput(isActionCameraActive, onBlur);
    this.gamepad = new DualSenseGamepadInput(
      config.stickDeadzone,
      config.r2PressThreshold,
      config.l2PressThreshold,
      config.l2ReleaseThreshold,
    );
  }

  attach(canvas: HTMLElement): void {
    this.kbm.attach(canvas);
    this.gamepad.attach();
  }

  detach(): void {
    this.kbm.detach();
    this.gamepad.detach();
  }

  resetAll(): void {
    this.kbm.resetHeldState();
    this.gamepad.resetEdges();
    this.requireQueueTriggerRelease = true;
  }

  poll(
    currentMode: ActiveCombatMode,
    cameraYaw: number,
    injectedPad?: GamepadSnapshot | null,
  ): RoutedInput {
    const k = this.kbm.poll();
    const g = this.gamepad.poll(injectedPad);

    const rawQueueHeld = k.queueTriggerHeld || g.queueTriggerHeld;
    if (currentMode !== this.prevMode) {
      this.prevMode = currentMode;
      if (rawQueueHeld) {
        this.requireQueueTriggerRelease = true;
      }
    }
    if (!rawQueueHeld) {
      this.requireQueueTriggerRelease = false;
    }

    const move = lenVec2(g.move) > 0.05 ? g.move : k.move;
    const commandPauseHeld = k.commandPauseHeld || g.commandPauseHeld;
    const rawAttack = k.attackPressed || g.attackPressed;
    const rawParry = k.parryPressed || g.parryPressed;
    const rawEvade = k.evadePressed || g.evadePressed;
    const rawLock = k.lockTogglePressed || g.lockTogglePressed;
    const rawQueuePress = k.queueTriggerPressed || g.queueTriggerPressed;
    const rawCancel = k.cancelPressed || g.cancelPressed;

    const inCommand = currentMode === 'CommandPause';
    const effectiveQueueHeld = !inCommand && !this.requireQueueTriggerRelease && rawQueueHeld;
    const effectiveQueuePress = !this.requireQueueTriggerRelease && rawQueuePress;

    let uiTabDelta: -1 | 0 | 1 = 0;
    if (inCommand) {
      if (g.parryPressed || k.tabDelta === 1) uiTabDelta = 1;
      else if (g.l1Pressed || k.tabDelta === -1) uiTabDelta = -1;
    }

    const simInput: SimInputFrame = {
      moveLocal: move,
      cameraYaw,
      attackPressed: !inCommand && rawAttack,
      parryPressed: !inCommand && rawParry,
      evadePressed: !inCommand && rawEvade,
      lockTogglePressed: !inCommand && rawLock,
      queueTriggerPressed: !inCommand && effectiveQueuePress,
      queueTriggerHeld: effectiveQueueHeld,
      weaponTransformPressed: !inCommand && (k.weaponTransformPressed || g.weaponTransformPressed),
      cancelPressed: !inCommand && rawCancel,
      commandPauseHeld,
      // CommandPause UI inputs (L1/R1 or Z/C switch tabs; Left/Right switch character skills)
      uiAddPressed: inCommand && rawQueuePress,
      uiCommitPressed: inCommand && rawEvade,
      uiCancelPressed: inCommand && (k.parryPressed || rawCancel),
      uiCycleTargetPressed: inCommand && rawLock,
      uiDigitSelect: inCommand ? k.digitSelect : null,
      uiDpadDir: inCommand ? (g.dpadDir ?? k.navDir) : null,
      uiTabDelta,
      commandDirection: null,
    };

    return {
      simInput,
      cameraYawDelta: k.cameraYawDelta + g.cameraYawDelta,
      zoomDelta: k.zoomDelta,
      pauseTogglePressed: k.pausePressed || g.pausePressed,
      debugTogglePressed: k.debugTogglePressed,
      gamepadConnected: g.connected,
      gamepadDisconnected: g.disconnectedThisFrame,
      gamepadName: g.gamepadName,
    };
  }
}
