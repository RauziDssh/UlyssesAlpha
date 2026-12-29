import type { CommandKind } from '../core/EventBus';
import type { Vec2 } from '../core/Math2D';

export interface KBMState {
  move: Vec2;
  mouseNdc: { x: number; y: number } | null;
  cameraYawDelta: number;
  commandPauseHeld: boolean;
  attackPressed: boolean;
  parryPressed: boolean;
  evadePressed: boolean;
  lockTogglePressed: boolean;
  queueTriggerPressed: boolean;
  queueTriggerHeld: boolean;
  weaponTransformPressed: boolean;
  cancelPressed: boolean;
  digitSelect: number | null;
  navDir: 'up' | 'down' | 'left' | 'right' | null;
  tabDelta: -1 | 0 | 1;
  zoomDelta: number;
  pausePressed: boolean;
  debugTogglePressed: boolean;
}

/**
 * Keyboard & Mouse input with strict press-edge handling (Section 5.2 & T04/T23):
 * - WASD: Move / Command direction
 * - Mouse: Camera yaw (Pointer Lock supported in action modes; free cursor in CommandPause)
 * - Left Click: Attack / Relay / Command UI select
 * - Right Click: Parry / Guard / Command cancel
 * - Space: Evade / Command confirm
 * - Shift (hold): CommandPause
 * - E: Exit AllyAction back to Leader
 * - Tab: Lock-on cycle / Command target cycle
 * - 1-4: Select 4 commands in CommandPause
 * - Esc: SystemPause
 * - F3 / Backquote: DebugOverlay toggle
 */
export class KeyboardMouseInput {
  private keysDown = new Set<string>();
  private mouseNdc: { x: number; y: number } | null = null;
  private lastMouseX: number | null = null;
  private cameraYawDelta = 0;
  private activeElement: HTMLElement | null = null;
  private isActionCameraActive = () => true;
  private onBlurCallback?: () => void;

  private attackEdge = false;
  private parryEdge = false;
  private evadeEdge = false;
  private lockEdge = false;
  private queueTriggerEdge = false;
  private weaponTransformEdge = false;
  private cancelEdge = false;
  private digitSelectEdge: number | null = null;
  private navDirEdge: 'up' | 'down' | 'left' | 'right' | null = null;
  private tabDeltaEdge: -1 | 0 | 1 = 0;
  private zoomDelta = 0;
  private pauseEdge = false;
  private debugEdge = false;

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

  constructor(isActionCameraActive?: () => boolean, onBlur?: () => void) {
    if (isActionCameraActive) this.isActionCameraActive = isActionCameraActive;
    this.onBlurCallback = onBlur;

    this.boundKeyDown = (e) => this.onKeyDown(e);
    this.boundKeyUp = (e) => this.onKeyUp(e);
    this.boundMouseMove = (e) => this.onMouseMove(e);
    this.boundMouseDown = (e) => this.onMouseDown(e);
    this.boundMouseUp = (e) => this.onMouseUp(e);
    this.boundWheel = (e) => this.onWheel(e);
    this.boundContextMenu = (e) => e.preventDefault();
    this.boundBlur = () => {
      this.resetHeldState();
      this.onBlurCallback?.();
    };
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
    this.attackEdge = false;
    this.parryEdge = false;
    this.evadeEdge = false;
    this.lockEdge = false;
    this.queueTriggerEdge = false;
    this.weaponTransformEdge = false;
    this.cancelEdge = false;
    this.digitSelectEdge = null;
    this.navDirEdge = null;
    this.tabDeltaEdge = 0;
    this.zoomDelta = 0;
  }

  injectKeyDown(code: string, repeat = false): void {
    if (repeat) return;
    const wasDown = this.keysDown.has(code);
    this.keysDown.add(code);
    if (!wasDown) {
      if (code === 'Space') this.evadeEdge = true;
      else if (code === 'Tab') this.lockEdge = true;
      else if (code === 'KeyE') this.queueTriggerEdge = true;
      else if (code === 'KeyV') this.weaponTransformEdge = true;
      else if (code === 'KeyQ') this.cancelEdge = true;
      else if (code === 'KeyW' || code === 'ArrowUp') this.navDirEdge = 'up';
      else if (code === 'KeyS' || code === 'ArrowDown') this.navDirEdge = 'down';
      else if (code === 'KeyA' || code === 'ArrowLeft') this.navDirEdge = 'left';
      else if (code === 'KeyD' || code === 'ArrowRight') this.navDirEdge = 'right';
      else if (code === 'KeyZ' || code === 'BracketLeft' || code === 'PageUp') this.tabDeltaEdge = -1;
      else if (code === 'KeyC' || code === 'BracketRight' || code === 'PageDown') this.tabDeltaEdge = 1;
      else if (code >= 'Digit1' && code <= 'Digit9') this.digitSelectEdge = Number(code.slice(5));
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
      this.attackEdge = true;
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
    if (e.code === 'Space' || e.code === 'Tab') {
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

    if (this.isActionCameraActive()) {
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
    this.injectMouseDown(e.button);
  }

  private onMouseUp(e: MouseEvent): void {
    this.injectMouseUp(e.button);
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.zoomDelta += Math.sign(e.deltaY) * 1.5;
  }

  poll(): KBMState {
    let mx = 0;
    let mz = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) mx -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) mx += 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) mz -= 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) mz += 1;

    const len = Math.hypot(mx, mz);
    const move: Vec2 = len > 1e-4 ? { x: mx / len, z: mz / len } : { x: 0, z: 0 };

    const state: KBMState = {
      move,
      mouseNdc: this.mouseNdc ? { ...this.mouseNdc } : null,
      cameraYawDelta: this.cameraYawDelta,
      commandPauseHeld: this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight'),
      attackPressed: this.attackEdge,
      parryPressed: this.parryEdge,
      evadePressed: this.evadeEdge,
      lockTogglePressed: this.lockEdge,
      queueTriggerPressed: this.queueTriggerEdge,
      queueTriggerHeld: this.keysDown.has('KeyE'),
      weaponTransformPressed: this.weaponTransformEdge,
      cancelPressed: this.cancelEdge,
      digitSelect: this.digitSelectEdge,
      navDir: this.navDirEdge,
      tabDelta: this.tabDeltaEdge,
      zoomDelta: this.zoomDelta,
      pausePressed: this.pauseEdge,
      debugTogglePressed: this.debugEdge,
    };

    // Consume one-shot edges
    this.cameraYawDelta = 0;
    this.attackEdge = false;
    this.parryEdge = false;
    this.evadeEdge = false;
    this.lockEdge = false;
    this.queueTriggerEdge = false;
    this.weaponTransformEdge = false;
    this.cancelEdge = false;
    this.digitSelectEdge = null;
    this.navDirEdge = null;
    this.tabDeltaEdge = 0;
    this.zoomDelta = 0;
    this.pauseEdge = false;
    this.debugEdge = false;

    return state;
  }
}
