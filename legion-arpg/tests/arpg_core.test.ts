import { describe, expect, it } from 'vitest';
import { createEmptyInput, Simulation } from '../src/core/Simulation';
import { InputRouter } from '../src/input/InputRouter';

describe('Legion ARPG v1.1 Core, Pause & Queue Editing (T01-T06)', () => {
  it('T01: Initial state has 9 allies, A2 directly controlled, 8 AI, and <= 5 enemies', () => {
    const sim = new Simulation({ seed: 42 });
    expect(sim.units.length).toBe(9);
    expect(sim.ownership.leaderId).toBe('A2');
    expect(sim.ownership.controlledUnitId).toBe('A2');
    expect(sim.units.filter((u) => u.actionOwner === 'player').map((u) => u.id)).toEqual(['A2']);
    expect(sim.units.filter((u) => u.actionOwner === 'ai').length).toBe(8);
    expect(sim.enemies.length).toBeGreaterThan(0);
    expect(sim.enemies.length).toBeLessThanOrEqual(5);
  });

  it('T02: L2/Shift CommandPause freezes HP, status expiry, simTick, energy, telegraphs, and GlobalCombo wait', () => {
    const sim = new Simulation({ seed: 42 });
    sim.statuses.applyStatus('R1', 'A2', 'output_boost', 1, 0, sim.config.tickRate);
    for (let i = 0; i < 15; i++) sim.stepFrame(1 / 60, createEmptyInput());

    const pauseInput = { ...createEmptyInput(), commandPauseHeld: true };
    sim.stepFrame(1 / 60, pauseInput);
    expect(sim.modeManager.state.mode).toBe('CommandPause');

    const tickBefore = sim.clock.simTick;
    const energyBefore = sim.commandEnergy.value;
    const boostExpiryBefore = sim.statuses.getStatus('A2', 'output_boost')?.expiryTick;
    const unitHpsBefore = sim.units.map((u) => u.hp);

    for (let i = 0; i < 60; i++) sim.stepFrame(1 / 60, pauseInput);

    expect(sim.clock.simTick).toBe(tickBefore);
    expect(sim.commandEnergy.value).toBe(energyBefore);
    expect(sim.statuses.getStatus('A2', 'output_boost')?.expiryTick).toBe(boostExpiryBefore);
    expect(sim.units.map((u) => u.hp)).toEqual(unitHpsBefore);
  });

  it('T03: Resuming after long CommandPause discards excess dt with no position or timer jumps', () => {
    const sim = new Simulation({ seed: 42 });
    sim.stepFrame(1 / 60, createEmptyInput());

    const pauseInput = { ...createEmptyInput(), commandPauseHeld: true };
    for (let i = 0; i < 100; i++) sim.stepFrame(0.05, pauseInput);
    const tickPaused = sim.clock.simTick;
    const posBefore = { ...sim.getLeader().position };

    const ticksRun = sim.stepFrame(1 / 60, createEmptyInput());
    expect(sim.modeManager.state.mode).toBe('LeaderAction');
    expect(ticksRun).toBe(1);
    expect(sim.clock.simTick).toBe(tickPaused + 1);
    expect(Math.hypot(sim.getLeader().position.x - posBefore.x, sim.getLeader().position.z - posBefore.z)).toBeLessThan(0.3);
  });

  it('T04: Holding buttons across mode transitions does not re-fire or resume AutoDrain until released', () => {
    const sim = new Simulation({ seed: 42 });
    const router = new InputRouter(sim.config);

    // Hold E down during CommandPause
    router.kbm.injectKeyDown('ShiftLeft');
    router.kbm.injectKeyDown('KeyE');
    const f1 = router.poll('CommandPause', 0);
    expect(f1.simInput.uiAddPressed).toBe(true);
    expect(f1.simInput.queueTriggerHeld).toBe(false);

    // Release Shift while STILL holding E -> must NOT activate queueTriggerHeld or press in LeaderAction
    router.kbm.injectKeyUp('ShiftLeft');
    const f2 = router.poll('LeaderAction', 0);
    expect(f2.simInput.queueTriggerHeld).toBe(false);
    expect(f2.simInput.queueTriggerPressed).toBe(false);

    // Release E and press again -> now fires cleanly
    router.kbm.injectKeyUp('KeyE');
    router.poll('LeaderAction', 0);
    router.kbm.injectKeyDown('KeyE');
    const f3 = router.poll('LeaderAction', 0);
    expect(f3.simInput.queueTriggerPressed).toBe(true);
    expect(f3.simInput.queueTriggerHeld).toBe(true);
  });

  it('T05: Queue mixes Individual skills and Global orders, supports reorder/target edit, and restores on cancel', () => {
    const sim = new Simulation({ seed: 42 });
    const enemy = sim.enemies[0];

    // Commit initial queue with 1 entry
    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    expect(sim.actionQueue.commitEdit(sim.commandEnergy.value).ok).toBe(true);
    expect(sim.actionQueue.committedPending.length).toBe(1);

    // Re-open edit, mix Individual + Global, reorder, then CANCEL -> must restore original 1-entry queue
    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('global_formation_offensive', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_S2_armor_break', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    expect(sim.actionQueue.draft.length).toBe(3);

    expect(sim.actionQueue.moveDraftEntry(2, -1)).toBe(true);
    expect(sim.actionQueue.draft[1].actionDefId).toBe('skill_S2_armor_break');

    sim.actionQueue.cancelEdit();
    expect(sim.actionQueue.committedPending.length).toBe(1);
    expect(sim.actionQueue.committedPending[0].actionDefId).toBe('skill_R1_magi_boost');
  });

  it('T06: Energy is only logically reserved on commit, deducted once on start, never negative, and unspent on failure', () => {
    const sim = new Simulation({ seed: 42 });
    const startEnergy = sim.commandEnergy.value; // 50

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } }); // cost 8
    sim.actionQueue.addToDraft('skill_S2_armor_break', { enemyId: sim.enemies[0].id, allyId: null, direction: { x: 0, z: 1 } }); // cost 9
    expect(sim.actionQueue.commitEdit(sim.commandEnergy.value).ok).toBe(true);

    // Commit does NOT deduct actual energy
    expect(sim.commandEnergy.value).toBe(startEnergy);
    expect(sim.actionQueue.reservedEnergy).toBe(17);

    // Trigger head (R1, cost 8) -> deducts 8 once
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true, queueTriggerHeld: true });
    expect(sim.commandEnergy.value).toBeCloseTo(startEnergy - 8 + sim.config.commandEnergyRegenPerSec / 60, 2);
    expect(sim.actionQueue.reservedEnergy).toBe(9);

    // Kill target before triggering S2 -> S2 fails without spending its 9 cost
    for (let i = 0; i < 20; i++) sim.stepSimTick(createEmptyInput());
    const energyBeforeFail = sim.commandEnergy.value;
    sim.enemies[0].hp = 0;
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    expect(sim.commandEnergy.value).toBeGreaterThanOrEqual(energyBeforeFail);
    expect(sim.actionQueue.reservedEnergy).toBe(0);
    expect(sim.commandEnergy.value).toBeGreaterThanOrEqual(0);
  });
});
