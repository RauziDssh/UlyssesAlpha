import { describe, expect, it } from 'vitest';
import { Simulation, createEmptyInput } from '../src/core/Simulation';
import { createDefaultBalance } from '../src/config/balance';
import { KeyboardMouseInput } from '../src/input/KeyboardMouse';
import { DualSenseGamepadInput, type GamepadSnapshot } from '../src/input/Gamepad';

describe('HP Rules, Win/Loss & Input Edge/Gamepad Handling', () => {
  it('keeps all 9 units active at HP=0 with capability floor multipliers and heals 30% on wave clear', () => {
    const config = createDefaultBalance();
    const sim = new Simulation({
      seed: 60,
      mode: 'A',
      config,
      waves: [
        { waveNumber: 1, name: 'W1', groups: [{ kind: 'small', count: 1, side: 'north', delaySec: 0 }] },
        { waveNumber: 2, name: 'W2', groups: [{ kind: 'small', count: 1, side: 'north', delaySec: 0 }] },
      ],
    });

    const a1 = sim.units.find((u) => u.id === 'A1')!;
    a1.hp = 0;
    expect(a1.attackPowerMultiplier(true)).toBeCloseTo(0.4, 5);
    expect(a1.frontlineMultiplier(true)).toBeCloseTo(0.35, 5);
    expect(a1.moveSpeedMultiplier(true)).toBeCloseTo(0.7, 5);
    expect(a1.attackPowerMultiplier(false)).toBe(1);

    // Spawn and immediately kill Wave 1 enemy
    sim.step(createEmptyInput());
    for (const e of sim.enemies) {
      e.hp = 0;
      e.state = 'dead';
    }
    sim.step(createEmptyInput());

    // Wave 1 cleared -> 30% heal applied to A1 (0 -> 60)
    expect(a1.hp).toBeCloseTo(a1.maxHp * 0.3, 3);
    expect(sim.units.length).toBe(9);
  });

  it('ends with defeat on time limit and victory when all waves are cleared', () => {
    const config = createDefaultBalance();
    config.timeLimitSec = 1.0;
    const simTimeout = new Simulation({
      seed: 61,
      mode: 'A',
      config,
      waves: [{ waveNumber: 1, name: 'W1', groups: [{ kind: 'large', count: 1, side: 'north', delaySec: 0 }] }],
    });
    for (let t = 0; t < 70; t++) simTimeout.step(createEmptyInput());
    expect(simTimeout.isGameOver).toBe(true);
    expect(simTimeout.victory).toBe(false);
    expect(simTimeout.gameOverReason).toBe('time_limit_exceeded');

    const simWin = new Simulation({
      seed: 62,
      mode: 'A',
      waves: [{ waveNumber: 1, name: 'W1', groups: [{ kind: 'small', count: 1, side: 'north', delaySec: 0 }] }],
    });
    simWin.step(createEmptyInput());
    simWin.enemies.forEach((e) => {
      e.hp = 0;
      e.state = 'dead';
    });
    simWin.step(createEmptyInput());
    expect(simWin.isGameOver).toBe(true);
    expect(simWin.victory).toBe(true);
  });

  it('fires KBM combo/evade strictly on press edge (no hold-repeat)', () => {
    const kbm = new KeyboardMouseInput();
    kbm.injectMouseDown(0);
    const p1 = kbm.poll();
    expect(p1.comboPressed).toBe(true);

    // Holding mouse down without releasing must NOT re-trigger
    kbm.injectMouseDown(0);
    const p2 = kbm.poll();
    expect(p2.comboPressed).toBe(false);

    // Release and press again -> triggers once
    kbm.injectMouseUp(0);
    kbm.injectMouseDown(0);
    const p3 = kbm.poll();
    expect(p3.comboPressed).toBe(true);
  });

  it('handles Gamepad deadzone, R2 trigger threshold, L2 zoom aim hold, and disconnect/reconnect', () => {
    const pad = new DualSenseGamepadInput(0.15, 0.5);
    const makeButtons = (overrides: Record<number, { pressed: boolean; value: number }> = {}) =>
      Array.from({ length: 16 }, (_, i) => overrides[i] ?? { pressed: false, value: 0 });

    // Below deadzone (0.1) and below trigger threshold (0.4)
    const s1: GamepadSnapshot = {
      connected: true,
      id: 'DualSense Wireless Controller',
      axes: [0.1, -0.05, 0.0, 0.0],
      buttons: makeButtons({ 7: { pressed: false, value: 0.4 } }),
    };
    const r1 = pad.poll(s1);
    expect(r1.move).toEqual({ x: 0, z: 0 });
    expect(r1.comboPressed).toBe(false);

    // Above deadzone & R2 above threshold (0.7) -> press edge fires once
    const s2: GamepadSnapshot = {
      connected: true,
      id: 'DualSense Wireless Controller',
      axes: [0.8, 0.0, 0.0, -1.0],
      buttons: makeButtons({ 7: { pressed: false, value: 0.7 } }),
    };
    const r2 = pad.poll(s2);
    expect(r2.move.x).toBeGreaterThan(0.5);
    expect(r2.comboPressed).toBe(true);
    expect(r2.aimDir).toEqual({ x: 0, z: -1 });

    // Still held -> no repeat
    const r3 = pad.poll(s2);
    expect(r3.comboPressed).toBe(false);

    // L2 hysteresis (0.55 enter / 0.40 release) -> activates LegionTactical & aims with right stick
    const sTac: GamepadSnapshot = {
      connected: true,
      id: 'DualSense Wireless Controller',
      axes: [0, 0, 0.8, 0.9],
      buttons: makeButtons({ 6: { pressed: true, value: 0.6 } }),
    };
    const rTac = pad.poll(sTac);
    expect(rTac.tacticalHeld).toBe(true);
    expect(rTac.zoomDelta).toBeGreaterThan(0);

    // L2 at 0.45 (between 0.40 and 0.55) stays latched in Tactical mode
    const sHold: GamepadSnapshot = { ...sTac, buttons: makeButtons({ 6: { pressed: false, value: 0.45 } }) };
    expect(pad.poll(sHold).tacticalHeld).toBe(true);

    // L2 at 0.35 (<= 0.40) releases Tactical mode cleanly
    const sRel: GamepadSnapshot = { ...sTac, buttons: makeButtons({ 6: { pressed: false, value: 0.35 } }) };
    expect(pad.poll(sRel).tacticalHeld).toBe(false);

    // Disconnect & Reconnect resets edge state cleanly
    const rDisc = pad.poll(null);
    expect(rDisc.connected).toBe(false);
    const rReconn = pad.poll(s2);
    expect(rReconn.connected).toBe(true);
    expect(rReconn.comboPressed).toBe(true);
  });
});
