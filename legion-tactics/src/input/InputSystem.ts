import type { Vec2 } from '../core/Math2D';
import type { PlayerInputFrame } from '../core/Simulation';
import { KeyboardMouseInput } from './KeyboardMouse';
import { DualSenseGamepadInput } from './Gamepad';

export interface CombinedInputResult {
  simInput: PlayerInputFrame;
  cameraYawDelta: number;
  zoomDelta: number;
  pausePressed: boolean;
  debugTogglePressed: boolean;
  gamepadConnected: boolean;
  gamepadName: string;
}

export class InputSystem {
  readonly kbm: KeyboardMouseInput;
  readonly gamepad: DualSenseGamepadInput;

  constructor(
    isGameplayActive?: () => boolean,
    deadzone = 0.15,
    triggerThreshold = 0.5,
  ) {
    this.kbm = new KeyboardMouseInput(isGameplayActive);
    this.gamepad = new DualSenseGamepadInput(deadzone, triggerThreshold);
  }

  attach(canvas: HTMLElement): void {
    this.kbm.attach(canvas);
    this.gamepad.attach();
  }

  detach(): void {
    this.kbm.detach();
    this.gamepad.detach();
  }

  reset(): void {
    this.kbm.resetHeldState();
    this.gamepad.resetEdges();
  }

  poll(
    cameraYaw: number,
    raycastMouseToGround?: (ndc: { x: number; y: number }) => Vec2 | null,
  ): CombinedInputResult {
    const k = this.kbm.poll();
    const g = this.gamepad.poll();

    const move: Vec2 =
      Math.hypot(g.move.x, g.move.z) > 0.05 ? g.move : k.move;
    const tacticalHeld = k.tacticalHeld || g.tacticalHeld;
    const cameraYawDelta = g.connected && Math.abs(g.cameraYawDelta) > 0.001 ? g.cameraYawDelta : k.cameraYawDelta;

    let aimWorldPos: Vec2 | null = null;
    if (k.mouseNdc && raycastMouseToGround && !(g.connected && g.aimDir)) {
      aimWorldPos = raycastMouseToGround(k.mouseNdc);
    }

    return {
      simInput: {
        move,
        cameraYaw,
        tacticalHeld,
        aimWorldPos,
        aimDir: g.aimDir,
        comboPressed: k.comboPressed || g.comboPressed,
        parryPressed: k.parryPressed || g.parryPressed,
        evadePressed: k.evadePressed || g.evadePressed,
        tacticalCommand: k.tacticalCommand ?? g.tacticalCommand,
      },
      cameraYawDelta,
      zoomDelta: k.zoomDelta + g.zoomDelta,
      pausePressed: k.pausePressed || g.pausePressed,
      debugTogglePressed: k.debugTogglePressed,
      gamepadConnected: g.connected,
      gamepadName: g.gamepadName,
    };
  }
}
