import type { Vec2 } from '../core/Math2D';
import type { TacticalCommandType } from '../config/balance';

export interface KBMState {
  move: Vec2;
  mouseNdc: { x: number; y: number } | null;
  cameraYawDelta: number;
  tacticalHeld: boolean;
  comboPressed: boolean;
  parryPressed: boolean;
  evadePressed: boolean;
  tacticalCommand: TacticalCommandType | null;
  zoomDelta: number;
  pausePressed: boolean;
  debugTogglePressed: boolean;
}

export class KeyboardMouseInput {
  private keysDown = new Set<string>();
  private mouseNdc: { x: number; y: number } | null = null;
  private lastMouseX: number | null = null;
  private cameraYawDelta = 0;
  private activeElement: HTMLElement | null = null;
  private isGameplayActive = () => true;

  // One-shot press edges consumed each tick
  private comboEdge = false;
  private parryEdge = false;
  private evadeEdge = false;
  private tacticalEdge: TacticalCommandType | null = null;
  private zoomDelta = 0;
  private pauseEdge = false;
  private debugEdge = false;

  // Track previous button states to guarantee edge-only firing (no hold-repeat across mode switches)
  private leftDown = false;
  private rightDown = false;

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundMouseMove: (e: MouseEvent) => void;
  private boundMouseDown: (e: MouseEvent) => void;
  private boundMouseUp: (e: MouseEvent) => void;
  private boundWheel: (e: WheelEvent) => void;
  private boundContextMenu: (e: MouseEvent) => void;
  private boundBlur: () => void;

  constructor(isGameplayActive?: () => boolean) {
    if (isGameplayActive) this.isGameplayActive = isGameplayActive;

    this.boundKeyDown = (e) => this.onKeyDown(e);
    this.boundKeyUp = (e) => this.onKeyUp(e);
    this.boundMouseMove = (e) => this.onMouseMove(e);
    this.boundMouseDown = (e) => this.onMouseDown(e);
    this.boundMouseUp = (e) => this.onMouseUp(e);
    this.boundWheel = (e) => this.onWheel(e);
    this.boundContextMenu = (e) => this.onContextMenu(e);
    this.boundBlur = () => this.resetHeldState();
  }

  attach(canvas: HTMLElement): void {
    this.activeElement = canvas;
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    canvas.addEventListener('mousemove', this.boundMouseMove);
    canvas.addEventListener('mousedown', this.boundMouseDown);
    window.addEventListener('mouseup', this.boundMouseUp);
    canvas.addEventListener('wheel', this.boundWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.boundContextMenu);
    window.addEventListener('blur', this.boundBlur);
  }

  detach(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    if (this.activeElement) {
      this.activeElement.removeEventListener('mousemove', this.boundMouseMove);
      this.activeElement.removeEventListener('mousedown', this.boundMouseDown);
      this.activeElement.removeEventListener('wheel', this.boundWheel);
      this.activeElement.removeEventListener('contextmenu', this.boundContextMenu);
    }
    window.removeEventListener('mouseup', this.boundMouseUp);
    window.removeEventListener('blur', this.boundBlur);
    this.activeElement = null;
  }

  resetHeldState(): void {
    this.keysDown.clear();
    this.leftDown = false;
    this.rightDown = false;
    this.lastMouseX = null;
    this.cameraYawDelta = 0;
    this.comboEdge = false;
    this.parryEdge = false;
    this.evadeEdge = false;
    this.tacticalEdge = null;
    this.zoomDelta = 0;
  }

  /** Programmatic key/mouse injection for unit testing */
  injectKeyDown(code: string, repeat = false): void {
    if (repeat) return;
    const wasDown = this.keysDown.has(code);
    this.keysDown.add(code);
    if (!wasDown) {
      if (code === 'Space') this.evadeEdge = true;
      else if (code === 'Digit1') this.tacticalEdge = 'HOLD';
      else if (code === 'Digit2') this.tacticalEdge = 'PUSH';
      else if (code === 'Digit3') this.tacticalEdge = 'FLANK';
      else if (code === 'Digit4') this.tacticalEdge = 'SPREAD';
      else if (code === 'Escape') this.pauseEdge = true;
      else if (code === 'Backquote' || code === 'F3') this.debugEdge = true;
    }
  }

  injectKeyUp(code: string): void {
    this.keysDown.delete(code);
  }

  injectMouseDown(button: number): void {
    if (button === 0 && !this.leftDown) {
      this.leftDown = true;
      this.comboEdge = true;
    } else if (button === 2 && !this.rightDown) {
      this.rightDown = true;
      this.parryEdge = true;
    }
  }

  injectMouseUp(button: number): void {
    if (button === 0) this.leftDown = false;
    if (button === 2) this.rightDown = false;
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (this.isGameplayActive() && e.code === 'Space') {
      e.preventDefault();
    }
    this.injectKeyDown(e.code, e.repeat);
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.injectKeyUp(e.code);
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.activeElement) return;
    const rect = this.activeElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    // Horizontal mouse delta for 3rd-person camera yaw rotation in LeaderCombat
    if (this.isGameplayActive()) {
      const dx =
        typeof e.movementX === 'number' && Math.abs(e.movementX) < 120
          ? e.movementX
          : this.lastMouseX !== null
            ? e.clientX - this.lastMouseX
            : 0;
      this.cameraYawDelta += dx * 0.0045;
    }
    this.lastMouseX = e.clientX;

    this.mouseNdc = {
      x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((e.clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  private onMouseDown(e: MouseEvent): void {
    if (!this.isGameplayActive()) return;
    if (e.button === 2) e.preventDefault();
    this.injectMouseDown(e.button);
  }

  private onMouseUp(e: MouseEvent): void {
    this.injectMouseUp(e.button);
  }

  private onWheel(e: WheelEvent): void {
    if (!this.isGameplayActive()) return;
    e.preventDefault();
    this.zoomDelta += Math.sign(e.deltaY) * 1.6;
  }

  private onContextMenu(e: MouseEvent): void {
    if (this.isGameplayActive()) {
      e.preventDefault();
    }
  }

  poll(): KBMState {
    let mx = 0;
    let mz = 0;
    if (this.keysDown.has('KeyW')) mz -= 1;
    if (this.keysDown.has('KeyS')) mz += 1;
    if (this.keysDown.has('KeyA')) mx -= 1;
    if (this.keysDown.has('KeyD')) mx += 1;

    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }

    // Q/E optional keyboard yaw assist in addition to mouse horizontal movement
    let yawDelta = this.cameraYawDelta;
    if (this.keysDown.has('KeyQ')) yawDelta -= 0.04;
    if (this.keysDown.has('KeyE')) yawDelta += 0.04;

    const tacticalHeld =
      this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');

    const state: KBMState = {
      move: { x: mx, z: mz },
      mouseNdc: this.mouseNdc ? { ...this.mouseNdc } : null,
      cameraYawDelta: yawDelta,
      tacticalHeld,
      comboPressed: this.comboEdge,
      parryPressed: this.parryEdge,
      evadePressed: this.evadeEdge,
      tacticalCommand: this.tacticalEdge,
      zoomDelta: this.zoomDelta,
      pausePressed: this.pauseEdge,
      debugTogglePressed: this.debugEdge,
    };

    // Consume one-shot edges
    this.cameraYawDelta = 0;
    this.comboEdge = false;
    this.parryEdge = false;
    this.evadeEdge = false;
    this.tacticalEdge = null;
    this.zoomDelta = 0;
    this.pauseEdge = false;
    this.debugEdge = false;

    return state;
  }
}
