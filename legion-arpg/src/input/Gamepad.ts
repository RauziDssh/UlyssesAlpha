import type { CommandKind } from '../core/EventBus';
import type { Vec2 } from '../core/Math2D';

export interface GamepadSnapshot {
  connected: boolean;
  id: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

export interface GamepadState {
  connected: boolean;
  disconnectedThisFrame: boolean;
  gamepadName: string;
  move: Vec2;
  cameraYawDelta: number;
  commandPauseHeld: boolean;
  attackPressed: boolean;
  parryPressed: boolean;
  l1Pressed: boolean;
  evadePressed: boolean;
  lockTogglePressed: boolean;
  queueTriggerPressed: boolean;
  queueTriggerHeld: boolean;
  weaponTransformPressed: boolean;
  cancelPressed: boolean;
  dpadDir: 'up' | 'down' | 'left' | 'right' | null;
  pausePressed: boolean;
}

/**
 * DualSense / Standard Gamepad API mapping (Section 5.2):
 * - Left Stick (axes 0/1): Move / Command direction (deadzone 0.15)
 * - Right Stick (axes 2/3): Camera yaw
 * - L2 (button 6): CommandPause hold with hysteresis (press 0.55 / release 0.40)
 * - R2 (button 7): Attack / Relay (threshold 0.55, press edge only)
 * - R1 (button 5): Parry / Command cancel (press edge)
 * - Cross X (button 0): Evade / Command confirm (press edge)
 * - Square (button 2): Exit AllyAction to Leader (press edge)
 * - Triangle (button 3): Lock-on cycle / Command target cycle (press edge)
 * - D-Pad Up/Right/Down/Left (buttons 12/15/13/14): 4 Commands in CommandPause
 * - OPTIONS (button 9): SystemPause
 */
export class DualSenseGamepadInput {
  private readonly deadzone: number;
  private readonly r2Threshold: number;
  private readonly l2Press: number;
  private readonly l2Release: number;

  private connected = false;
  private gamepadName = '';
  private l2Latched = false;

  private prevR2 = false;
  private prevR1 = false;
  private prevL1 = false;
  private prevCross = false;
  private prevCircle = false;
  private prevSquare = false;
  private prevTriangle = false;
  private prevUp = false;
  private prevRight = false;
  private prevDown = false;
  private prevLeft = false;
  private prevOptions = false;
  private prevTransformChord = false;
  private prevStickNav: 'up' | 'down' | 'left' | 'right' | null = null;

  private disconnectPending = false;
  private boundConnect: (e: GamepadEvent) => void;
  private boundDisconnect: () => void;

  constructor(deadzone = 0.15, r2Threshold = 0.55, l2Press = 0.55, l2Release = 0.4) {
    this.deadzone = deadzone;
    this.r2Threshold = r2Threshold;
    this.l2Press = l2Press;
    this.l2Release = l2Release;

    this.boundConnect = (e) => {
      this.connected = true;
      this.gamepadName = e.gamepad.id;
    };
    this.boundDisconnect = () => {
      if (this.connected) this.disconnectPending = true;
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
    this.l2Latched = false;
    this.prevR2 = false;
    this.prevR1 = false;
    this.prevL1 = false;
    this.prevCross = false;
    this.prevCircle = false;
    this.prevSquare = false;
    this.prevTriangle = false;
    this.prevUp = false;
    this.prevRight = false;
    this.prevDown = false;
    this.prevLeft = false;
    this.prevOptions = false;
    this.prevTransformChord = false;
    this.prevStickNav = null;
  }

  /** Plays a short mechanical haptic pulse on DualSense / supported Gamepads */
  triggerTransformHaptic(toRanged: boolean): void {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const actuator = (
        p as Gamepad & {
          vibrationActuator?: {
            playEffect?: (
              type: string,
              params: { duration: number; strongMagnitude: number; weakMagnitude: number },
            ) => Promise<void>;
          };
        }
      ).vibrationActuator;
      if (actuator?.playEffect) {
        actuator
          .playEffect('dual-rumble', {
            duration: toRanged ? 48 : 68,
            strongMagnitude: toRanged ? 0.35 : 0.65,
            weakMagnitude: toRanged ? 0.55 : 0.4,
          })
          .catch(() => {});
        break;
      }
    }
  }

  poll(injected?: GamepadSnapshot | null): GamepadState {
    let pad: GamepadSnapshot | null = injected ?? null;

    if (injected === undefined && typeof navigator !== 'undefined' && navigator.getGamepads) {
      const pads = navigator.getGamepads();
      for (const p of pads) {
        if (p && p.connected) {
          pad = { connected: true, id: p.id, axes: p.axes, buttons: p.buttons };
          break;
        }
      }
    }

    if (!pad || !pad.connected) {
      const justDisconnected = this.connected || this.disconnectPending;
      this.disconnectPending = false;
      if (this.connected) {
        this.connected = false;
        this.gamepadName = '';
        this.resetEdges();
      }
      return {
        connected: false,
        disconnectedThisFrame: justDisconnected,
        gamepadName: '',
        move: { x: 0, z: 0 },
        cameraYawDelta: 0,
        commandPauseHeld: false,
        attackPressed: false,
        parryPressed: false,
        l1Pressed: false,
        evadePressed: false,
        lockTogglePressed: false,
        queueTriggerPressed: false,
        queueTriggerHeld: false,
        weaponTransformPressed: false,
        cancelPressed: false,
        dpadDir: null,
        pausePressed: false,
      };
    }

    this.connected = true;
    this.gamepadName = pad.id;
    this.disconnectPending = false;

    const move = this.applyDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    const rs = this.applyDeadzone(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    const cameraYawDelta = rs.x * 0.045;

    // L2 hysteresis
    const l2Val = pad.buttons[6]?.value ?? (pad.buttons[6]?.pressed ? 1 : 0);
    if (!this.l2Latched && l2Val >= this.l2Press) this.l2Latched = true;
    else if (this.l2Latched && l2Val <= this.l2Release) this.l2Latched = false;

    const r2Val = pad.buttons[7]?.value ?? (pad.buttons[7]?.pressed ? 1 : 0);
    const r2Now = r2Val >= this.r2Threshold;
    const l1Now = Boolean(pad.buttons[4]?.pressed);
    const r1Now = Boolean(pad.buttons[5]?.pressed);
    const crossNow = Boolean(pad.buttons[0]?.pressed);
    const circleNow = Boolean(pad.buttons[1]?.pressed);
    const squareNow = Boolean(pad.buttons[2]?.pressed);
    const triangleNow = Boolean(pad.buttons[3]?.pressed);
    const upNow = Boolean(pad.buttons[12]?.pressed);
    const downNow = Boolean(pad.buttons[13]?.pressed);
    const leftNow = Boolean(pad.buttons[14]?.pressed);
    const rightNow = Boolean(pad.buttons[15]?.pressed);
    const optionsNow = Boolean(pad.buttons[9]?.pressed);

    // R1 + Square chord triggers dedicated Leader weapon transform without misfiring parry/queue
    const transformChordNow = r1Now && squareNow;
    const weaponTransformPressed = transformChordNow && !this.prevTransformChord;

    const attackPressed = r2Now && !this.prevR2;
    const l1Pressed = l1Now && !this.prevL1;
    const parryPressed = !transformChordNow && r1Now && !this.prevR1;
    const evadePressed = crossNow && !this.prevCross;
    const cancelPressed = circleNow && !this.prevCircle;
    const queueTriggerPressed = !transformChordNow && squareNow && !this.prevSquare;
    const lockTogglePressed = triangleNow && !this.prevTriangle;
    const pausePressed = optionsNow && !this.prevOptions;

    let dpadDir: 'up' | 'down' | 'left' | 'right' | null = null;
    if (upNow && !this.prevUp) dpadDir = 'up';
    else if (rightNow && !this.prevRight) dpadDir = 'right';
    else if (downNow && !this.prevDown) dpadDir = 'down';
    else if (leftNow && !this.prevLeft) dpadDir = 'left';

    // Also emit discrete navigation edges from Left Stick for CommandPause menu navigation
    let stickNavNow: 'up' | 'down' | 'left' | 'right' | null = null;
    if (Math.abs(move.z) >= 0.65 && Math.abs(move.z) >= Math.abs(move.x)) {
      stickNavNow = move.z < 0 ? 'up' : 'down';
    } else if (Math.abs(move.x) >= 0.65) {
      stickNavNow = move.x < 0 ? 'left' : 'right';
    } else if (Math.abs(move.x) < 0.35 && Math.abs(move.z) < 0.35) {
      this.prevStickNav = null;
    }
    if (!dpadDir && stickNavNow && stickNavNow !== this.prevStickNav) {
      dpadDir = stickNavNow;
      this.prevStickNav = stickNavNow;
    }

    this.prevR2 = r2Now;
    this.prevL1 = l1Now;
    this.prevR1 = r1Now;
    this.prevCross = crossNow;
    this.prevCircle = circleNow;
    this.prevSquare = squareNow;
    this.prevTriangle = triangleNow;
    this.prevUp = upNow;
    this.prevRight = rightNow;
    this.prevDown = downNow;
    this.prevLeft = leftNow;
    this.prevOptions = optionsNow;
    this.prevTransformChord = transformChordNow;

    return {
      connected: true,
      disconnectedThisFrame: false,
      gamepadName: this.gamepadName,
      move,
      cameraYawDelta,
      commandPauseHeld: this.l2Latched,
      attackPressed,
      parryPressed,
      l1Pressed,
      evadePressed,
      lockTogglePressed,
      queueTriggerPressed,
      queueTriggerHeld: !transformChordNow && squareNow,
      weaponTransformPressed,
      cancelPressed,
      dpadDir,
      pausePressed,
    };
  }

  private applyDeadzone(x: number, y: number): Vec2 {
    const mag = Math.hypot(x, y);
    if (mag < this.deadzone) return { x: 0, z: 0 };
    const scaled = Math.min(1, (mag - this.deadzone) / (1 - this.deadzone));
    return { x: (x / mag) * scaled, z: (y / mag) * scaled };
  }
}
