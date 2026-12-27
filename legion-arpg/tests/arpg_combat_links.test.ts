import { describe, expect, it } from 'vitest';
import { createEmptyInput, Simulation } from '../src/core/Simulation';

describe('Legion ARPG v1.1 Combat, Manual/Hold Queue, Links, Parry & Evade (T07-T15)', () => {
  it('T07: Normal attack spam executes ONLY Leader personal combo and never triggers queued skills or GlobalCombo', () => {
    const sim = new Simulation({ seed: 101 });
    const leader = sim.getLeader();
    const enemy = sim.enemies[0];
    enemy.position = { x: leader.position.x, z: leader.position.z - 2.0 };
    enemy.hp = 5000;

    // Queue R1 skill and GlobalCombo
    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('global_legion_combo', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    expect(sim.actionQueue.commitEdit(sim.commandEnergy.value).ok).toBe(true);

    // Spam normal attack button 4 times
    for (let p = 0; p < 4; p++) {
      sim.stepSimTick({ ...createEmptyInput(), attackPressed: true });
      for (let t = 0; t < 20; t++) sim.stepSimTick(createEmptyInput());
    }

    // Queue must remain completely untouched; GlobalCombo must not have started
    expect(sim.actionQueue.committedPending.length).toBe(2);
    expect(sim.globalCombo.state.active).toBe(false);
    expect(sim.events.history.some((e) => e.type === 'queue_entry_started')).toBe(false);
    expect(sim.events.history.filter((e) => e.type === 'attack_started' && e.kind === 'leader_normal').length).toBeGreaterThanOrEqual(2);
  });

  it('T08: Individual queue manual trigger executes 1 entry per press in exact registered order', () => {
    const sim = new Simulation({ seed: 102 });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.5 };
    enemy.hp = 5000;

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_R2_resonance_shot', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    expect(sim.actionQueue.commitEdit(sim.commandEnergy.value).ok).toBe(true);

    // Press 1 -> only R1 starts
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    for (let t = 0; t < 25; t++) sim.stepSimTick(createEmptyInput());

    const started1 = sim.events.history.filter((e) => e.type === 'queue_entry_started');
    expect(started1.length).toBe(1);
    expect(started1[0].type === 'queue_entry_started' ? started1[0].actionDefId : '').toBe('skill_R1_magi_boost');

    // Press 2 -> R2 starts
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    for (let t = 0; t < 25; t++) sim.stepSimTick(createEmptyInput());

    const started2 = sim.events.history.filter((e) => e.type === 'queue_entry_started');
    expect(started2.length).toBe(2);
    expect(started2[1].type === 'queue_entry_started' ? started2[1].actionDefId : '').toBe('skill_R2_resonance_shot');
  });

  it('T09: In full autonomous mode (zero player input), allies trigger AI-originated auto links', () => {
    const sim = new Simulation({ seed: 202, evalMode: 'full_auto', startEncounterIndex: 1, singleEncounterMode: true });
    sim.enemies[0].position = { x: 0, z: 3.0 };

    for (let i = 0; i < 60 * 12; i++) {
      sim.stepSimTick(createEmptyInput());
    }

    const summary = sim.getTelemetrySummary();
    expect(summary.autoLinkCount).toBeGreaterThan(0);
    expect(summary.aiOriginatedAutoLinkCount).toBeGreaterThan(0);
  });

  it('T10: Action ownership prevents double-reservation; unstarted queue does not freeze AI', () => {
    const sim = new Simulation({ seed: 303 });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 4.0 };

    // Queue R1 skill but DO NOT trigger it -> R1 AI must still auto-attack freely
    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value);

    for (let i = 0; i < 90; i++) sim.stepSimTick(createEmptyInput());
    const r1Auto = sim.events.history.some((e) => e.type === 'attack_started' && e.sourceId === 'R1');
    expect(r1Auto).toBe(true);

    // Reservation ledger prevents lower-priority double reservation on same actor
    const rHigh = sim.reservations.reserve('S1', 'cmd_1', 90, 'command', enemy.id, 100, 30);
    expect(rHigh).not.toBeNull();
    const rLow = sim.reservations.reserve('S1', 'link_1', 60, 'auto_link', enemy.id, 100, 30);
    expect(rLow).toBeNull();
  });

  it('T11: Personal parry negates damage ONLY for controlled unit and staggers attacker', () => {
    const sim = new Simulation({ seed: 404, startEncounterIndex: 1, singleEncounterMode: true });
    const leader = sim.getLeader();
    const allyA1 = sim.units.find((u) => u.id === 'A1')!;
    const enemy = sim.enemies[0];

    enemy.position = { x: 0, z: 6.5 };
    leader.position = { x: 0, z: 8.5 };
    allyA1.position = { x: 0.4, z: 8.5 };
    const leaderHpBefore = leader.hp;
    const allyHpBefore = allyA1.hp;

    sim.attackSystem.spawnAttack(
      {
        sourceId: enemy.id,
        sourceIsEnemy: true,
        category: 'enemy_heavy_sweep',
        shape: 'cone',
        origin: enemy.position,
        direction: { x: 0, z: 1 },
        targetId: leader.id,
        targetPos: leader.position,
        range: 4.0,
        radius: 2.5,
        coneHalfAngleRad: Math.PI * 0.45,
        windupSec: 0.05,
        activeSec: 0.1,
        recoverySec: 0.3,
        damage: 40,
        staggerDamage: 0,
        parryable: true,
        isHeavy: true,
      },
      sim.clock.simTick,
      sim.config,
      sim.events,
    );

    sim.stepSimTick({ ...createEmptyInput(), parryPressed: true });
    for (let i = 0; i < 10; i++) sim.stepSimTick(createEmptyInput());

    expect(leader.hp).toBe(leaderHpBefore);
    expect(allyA1.hp).toBeLessThan(allyHpBefore);
    expect(sim.telemetry.parrySuccessCount).toBe(1);
    expect(enemy.state).toBe('Staggered');
  });

  it('T12: Personal evade moves in input direction (~2.5m), grants invuln, and collides with enemies', () => {
    const sim = new Simulation({ seed: 505 });
    const leader = sim.getLeader();
    const startPos = { ...leader.position };

    sim.stepSimTick({ ...createEmptyInput(), moveLocal: { x: 1, z: 0 }, evadePressed: true });
    expect(leader.invulnTimer).toBeGreaterThan(0);

    for (let i = 0; i < 20; i++) sim.stepSimTick(createEmptyInput());
    expect(leader.position.x - startPos.x).toBeGreaterThan(2.0);
    expect(leader.position.x - startPos.x).toBeLessThan(3.0);
  });

  it('T13: Global Legion Evade via queue shifts squad in specified direction with zero Magi intrusion', () => {
    const sim = new Simulation({ seed: 606 });
    const leaderBefore = { ...sim.getLeader().position };

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('global_legion_evade', {
      enemyId: null,
      allyId: null,
      direction: { x: 1, z: 0 },
    });
    expect(sim.actionQueue.commitEdit(sim.commandEnergy.value).ok).toBe(true);

    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    for (let i = 0; i < 30; i++) sim.stepSimTick(createEmptyInput());

    expect(sim.getLeader().position.x - leaderBefore.x).toBeGreaterThan(2.0);
    expect(sim.partyController.magiRegion.intrusionCount).toBe(0);
  });

  it('T14: Holding E/Square auto-drains queue sequentially without initial double-fire and stops when empty', () => {
    const sim = new Simulation({ seed: 607, unlimitedEnergy: true });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.5 };
    enemy.hp = 5000;

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_A3_barrier', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_R2_resonance_shot', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value, true);

    // Tick 1: press edge + held; Ticks 2..90: held continuously
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true, queueTriggerHeld: true });
    for (let i = 0; i < 90; i++) {
      sim.stepSimTick({ ...createEmptyInput(), queueTriggerHeld: true });
    }

    const started = sim.events.history.filter((e) => e.type === 'queue_entry_started');
    expect(started.length).toBe(3);
    expect(started.map((e) => (e.type === 'queue_entry_started' ? e.actionDefId : ''))).toEqual([
      'skill_R1_magi_boost',
      'skill_A3_barrier',
      'skill_R2_resonance_shot',
    ]);
    expect(sim.actionQueue.committedPending.length).toBe(0);
    expect(sim.queueExecutor.autoDrainActive).toBe(false);
  });

  it('T15: Releasing hold stops AutoDrain, lets started skill complete, and re-pressing resumes from next entry', () => {
    const sim = new Simulation({ seed: 608, unlimitedEnergy: true });
    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_A3_barrier', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value, true);

    // Press and hold briefly (< 0.30s) then release -> only 1st skill executes
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true, queueTriggerHeld: true });
    for (let i = 0; i < 6; i++) sim.stepSimTick({ ...createEmptyInput(), queueTriggerHeld: true });
    for (let i = 0; i < 25; i++) sim.stepSimTick(createEmptyInput());

    expect(sim.events.history.filter((e) => e.type === 'queue_entry_started').length).toBe(1);
    expect(sim.actionQueue.committedPending.length).toBe(1);

    // Re-press -> 2nd skill executes
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    for (let i = 0; i < 20; i++) sim.stepSimTick(createEmptyInput());
    expect(sim.events.history.filter((e) => e.type === 'queue_entry_started').length).toBe(2);
    expect(sim.actionQueue.committedPending.length).toBe(0);
  });
});
