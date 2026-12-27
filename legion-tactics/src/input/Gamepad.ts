import type { Vec2 } from '../core/Math2D';
import type { TacticalCommandType } from '../config/balance';

export interface GamepadSnapshot {
  connected: boolean;
  id: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

export interface GamepadState {
  connected: boolean;
  gamepadName: string;
  move: Vec2;
  aimDir: Vec2 | null;
  cameraYawDelta: number;
  tacticalHeld: boolean;
  comboPressed: boolean;
  parryPressed: boolean;
  evadePressed: boolean;
  tacticalCommand: TacticalCommandType | null;
  zoomDelta: number;
  pausePressed: boolean;
}

/**
 * Standard Gamepad API mapping (DualSense / standard layout) with v0.4 L2 Tactical Mode hysteresis:
 * - Left stick: axes[0], axes[1] -> Leader Move (LeaderCombat) / Anchor Move (LegionTactical)
 * - Right stick: axes[2], axes[3] -> 3rd-person camera yaw (LeaderCombat) / Tactical aim (LegionTactical)
 * - L2 (button 6): Hold for LegionTactical (press threshold 0.55, release threshold 0.40)
 * - R2 (button 7): Personal Attack (LeaderCombat) / Legion Combo (LegionTactical), press edge
 * - R1 (button 5): Personal Parry (LeaderCombat) / Unassigned (LegionTactical), press edge
 * - Cross X (button 0): Personal Evade (LeaderCombat) / Squad Evade (LegionTactical), press edge
 * - D-Pad Up/Down/Right/Left (buttons 12/13/15/14): HOLD/PUSH/FLANK/SPREAD (LegionTactical)
 * - OPTIONS (button 9): Pause
 */
export class DualSenseGamepadInput {
  private readonly deadzone: number;
  private readonly triggerThreshold: number;
  private readonly l2PressThreshold: number;
  private readonly l2ReleaseThreshold: number;

  private connected = false;
  private gamepadName = '';
  private lastAimDir: Vec2 = { x: 0, z: -1 };
  private l2TacticalLatched = false;

  // Previous frame button states for press-edge detection
  private prevR2 = false;
  private prevR1 = false;
  private prevCross = false;
  private prevUp = false;
  private prevDown = false;
  private prevRight = false;
  private prevLeft = false;
  private prevOptions = false;

  private boundConnect: (e: GamepadEvent) => void;
  private boundDisconnect: (e: GamepadEvent) => void;

  constructor(
    deadzone = 0.15,
    triggerThreshold = 0.5,
    l2PressThreshold = 0.55,
    l2ReleaseThreshold = 0.4,
  ) {
    this.deadzone = deadzone;
    this.triggerThreshold = triggerThreshold;
    this.l2PressThreshold = l2PressThreshold;
    this.l2ReleaseThreshold = l2ReleaseThreshold;

    this.boundConnect = (e) => {
      this.connected = true;
      this.gamepadName = e.gamepad.id;
    };
    this.boundDisconnect = () => {
      this.connected = false;
      this.gamepadName = '';
      this.resetEdges();
    };
  }

  attach(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('gamepadconnected', this.boundConnect);
      window.addEventListener('gamepaddisconnected', this.boundDisconnect);
    }
  }

  detach(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepadconnected', this.boundConnect);
      window.removeEventListener('gamepaddisconnected', this.boundDisconnect);
    }
  }

  resetEdges(): void {
    this.l2TacticalLatched = false;
    this.prevR2 = false;
    this.prevR1 = false;
    this.prevCross = false;
    this.prevUp = false;
    this.prevDown = false;
    this.prevRight = false;
    this.prevLeft = false;
    this.prevOptions = false;
  }

  poll(injected?: GamepadSnapshot | null): GamepadState {
    let pad: GamepadSnapshot | null = injected ?? null;

    if (injected === undefined && typeof navigator !== 'undefined' && navigator.getGamepads) {
      const pads = navigator.getGamepads();
      for (const p of pads) {
        if (p && p.connected) {
          pad = {
            connected: true,
            id: p.id,
            axes: p.axes,
            buttons: p.buttons,
          };
          break;
        }
      }
    }

    if (!pad || !pad.connected) {
      if (this.connected) {
        this.connected = false;
        this.gamepadName = '';
        this.resetEdges();
      }
      return {
        connected: false,
        gamepadName: '',
        move: { x: 0, z: 0 },
        aimDir: null,
        cameraYawDelta: 0,
        tacticalHeld: false,
        comboPressed: false,
        parryPressed: false,
        evadePressed: false,
        tacticalCommand: null,
        zoomDelta: 0,
        pausePressed: false,
      };
    }

    this.connected = true;
    this.gamepadName = pad.id;

    // Left stick move with radial deadzone
    const lx = pad.axes[0] ?? 0;
    const ly = pad.axes[1] ?? 0;
    const move = this.applyDeadzone(lx, ly);

    // L2 hysteresis for Tactical Mode (0.55 enter / 0.40 release)
    const l2Val = pad.buttons[6]?.value ?? (pad.buttons[6]?.pressed ? 1 : 0);
    if (!this.l2TacticalLatched) {
      if (l2Val >= this.l2PressThreshold) this.l2TacticalLatched = true;
    } else {
      if (l2Val <= this.l2ReleaseThreshold) this.l2TacticalLatched = false;
    }

    // Right stick: camera yaw in LeaderCombat; tactical aim/zoom in LegionTactical
    const rx = pad.axes[2] ?? 0;
    const ry = pad.axes[3] ?? 0;
    const rStick = this.applyDeadzone(rx, ry);

    let zoomDelta = 0;
    let aimDir: Vec2 | null = null;
    let cameraYawDelta = 0;

    if (this.l2TacticalLatched) {
      // Tactical mode: right stick aims (preserving last direction when neutral); zoom via vertical stick if held
      if (Math.hypot(rStick.x, rStick.z) > 0.01) {
        const len = Math.hypot(rStick.x, rStick.z);
        this.lastAimDir = { x: rStick.x / len, z: rStick.z / len };
      }
      aimDir = { ...this.lastAimDir };
      zoomDelta = rStick.z * 0.6;
    } else {
      // LeaderCombat: right stick X rotates 3rd-person camera freely
      cameraYawDelta = rStick.x * 0.055;
      if (Math.hypot(rStick.x, rStick.z) > 0.01) {
        const len = Math.hypot(rStick.x, rStick.z);
        this.lastAimDir = { x: rStick.x / len, z: rStick.z / len };
        aimDir = { ...this.lastAimDir };
      }
    }

    // Buttons & triggers (press edge only)
    const r2Val = pad.buttons[7]?.value ?? 0;
    const r2Down = r2Val >= this.triggerThreshold || Boolean(pad.buttons[7]?.pressed);
    const r1Down = Boolean(pad.buttons[5]?.pressed);
    const crossDown = Boolean(pad.buttons[0]?.pressed);
    const upDown = Boolean(pad.buttons[12]?.pressed);
    const downDown = Boolean(pad.buttons[13]?.pressed);
    const leftDown = Boolean(pad.buttons[14]?.pressed);
    const rightDown = Boolean(pad.buttons[15]?.pressed);
    const optionsDown = Boolean(pad.buttons[9]?.pressed);

    const comboPressed = r2Down && !this.prevR2;
    const parryPressed = r1Down && !this.prevR1;
    const evadePressed = crossDown && !this.prevCross;
    const pausePressed = optionsDown && !this.prevOptions;

    let tacticalCommand: TacticalCommandType | null = null;
    if (upDown && !this.prevUp) tacticalCommand = 'HOLD';
    else if (downDown && !this.prevDown) tacticalCommand = 'PUSH';
    else if (rightDown && !this.prevRight) tacticalCommand = 'FLANK';
    else if (leftDown && !this.prevLeft) tacticalCommand = 'SPREAD';

    this.prevR2 = r2Down;
    this.prevR1 = r1Down;
    this.prevCross = crossDown;
    this.prevUp = upDown;
    this.prevDown = downDown;
    this.prevRight = rightDown;
    this.prevLeft = leftDown;
    this.prevOptions = optionsDown;

    return {
      connected: true,
      gamepadName: this.gamepadName,
      move,
      aimDir,
      cameraYawDelta,
      tacticalHeld: this.l2TacticalLatched,
      comboPressed,
      parryPressed,
      evadePressed,
      tacticalCommand,
      zoomDelta,
      pausePressed,
    };
  }

  private applyDeadzone(x: number, y: number): Vec2 {
    const mag = Math.hypot(x, y);
    if (mag < this.deadzone) return { x: 0, z: 0 };
    const scaled = Math.min(1, (mag - this.deadzone) / (1 - this.deadzone));
    return {
      x: (x / mag) * scaled,
      z: (y / mag) * scaled,
    };
  }
}
