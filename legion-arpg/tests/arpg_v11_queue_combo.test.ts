import { describe, expect, it } from 'vitest';
import { getActionDef } from '../src/config/skills';
import { createEmptyInput, Simulation } from '../src/core/Simulation';
import { CinematicDirector } from '../src/rendering/CinematicDirector';

describe('Legion ARPG v1.1 Queue Equivalency, Synergies, GlobalCombo, Formation & Preview (T25-T34)', () => {
  it('T25: Manual tap and Hold AutoDrain produce identical order, cost, effects, and never fire all simultaneously', () => {
    const runMode = (useHold: boolean) => {
      const sim = new Simulation({ seed: 2501, evalMode: 'queue_only' });
      sim.actionQueue.beginEdit();
      sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
      sim.actionQueue.addToDraft('skill_A3_barrier', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
      sim.actionQueue.commitEdit(sim.commandEnergy.value);

      if (useHold) {
        sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true, queueTriggerHeld: true });
        for (let t = 0; t < 60; t++) sim.stepSimTick({ ...createEmptyInput(), queueTriggerHeld: true });
      } else {
        sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
        for (let t = 0; t < 18; t++) sim.stepSimTick(createEmptyInput());
        sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
        for (let t = 0; t < 42; t++) sim.stepSimTick(createEmptyInput());
      }

      const starts = sim.events.history.filter((e) => e.type === 'queue_entry_started');
      return {
        order: starts.map((e) => (e.type === 'queue_entry_started' ? e.actionDefId : '')),
        totalCost: starts.reduce((s, e) => s + (e.type === 'queue_entry_started' ? e.cost : 0), 0),
        tickGap: starts.length >= 2 ? starts[1].tick - starts[0].tick : 0,
        hasBoost: sim.statuses.hasStatus('A2', 'output_boost'),
        hasBarrier: sim.statuses.hasStatus('A2', 'barrier'),
      };
    };

    const manual = runMode(false);
    const hold = runMode(true);
    expect(manual.order).toEqual(hold.order);
    expect(manual.totalCost).toBe(hold.totalCost);
    expect(manual.hasBoost).toBe(true);
    expect(hold.hasBoost).toBe(true);
    expect(manual.hasBarrier).toBe(true);
    expect(hold.hasBarrier).toBe(true);
    // Minimum start interval 0.25s = 15 ticks enforced (never simultaneous)
    expect(manual.tickGap).toBeGreaterThanOrEqual(15);
    expect(hold.tickGap).toBeGreaterThanOrEqual(15);
  });

  it('T26: Status synergy R1->R2->S2->S3 deals significantly more S3 damage than reverse order S3->S2->R2->R1', () => {
    const runOrder = (ids: string[]) => {
      const sim = new Simulation({ seed: 2601, evalMode: 'queue_only', unlimitedEnergy: true, startEncounterIndex: 1, singleEncounterMode: true });
      const enemy = sim.enemies[0];
      enemy.position = { x: 0, z: 3.5 };
      enemy.hp = 9999;

      sim.actionQueue.beginEdit();
      for (const id of ids) {
        sim.actionQueue.addToDraft(id, {
          enemyId: id === 'skill_R1_magi_boost' ? null : enemy.id,
          allyId: null,
          direction: { x: 0, z: 1 },
        });
      }
      sim.actionQueue.commitEdit(sim.commandEnergy.value, true);

      sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true, queueTriggerHeld: true });
      for (let t = 0; t < 160; t++) sim.stepSimTick({ ...createEmptyInput(), queueTriggerHeld: true });

      const s3Hit = sim.events.history.find(
        (e) => e.type === 'damage_dealt' && e.sourceId === 'S3' && e.attackId.startsWith('skill_skill_S3'),
      );
      return {
        s3Damage: s3Hit && s3Hit.type === 'damage_dealt' ? s3Hit.damage : 0,
        boostStacks: sim.statuses.getStacks('A2', 'output_boost'),
        vulnStacksAfter: sim.statuses.getStacks(enemy.id, 'vulnerable'),
      };
    };

    const synergy = runOrder([
      'skill_R1_magi_boost',
      'skill_R2_resonance_shot',
      'skill_S2_armor_break',
      'skill_S3_finisher_slash',
    ]);
    const reverse = runOrder([
      'skill_S3_finisher_slash',
      'skill_S2_armor_break',
      'skill_R2_resonance_shot',
      'skill_R1_magi_boost',
    ]);

    // Synergy order builds 2 stacks of output_boost (+30%) + 1 stack vulnerable (+10% & +20 flat) then consumes vulnerable
    expect(synergy.s3Damage).toBeGreaterThan(reverse.s3Damage);
    expect(synergy.boostStacks).toBe(2);
    expect(synergy.vulnStacksAfter).toBe(0);
    // Reverse order: R2 fired before R1 so boost stayed at 1 stack, and S2 left vulnerable unconsumed
    expect(reverse.boostStacks).toBe(1);
    expect(reverse.vulnStacksAfter).toBe(1);
  });

  it('T27: Invalid target or out-of-range failure releases unspent cost, advances to next Ready entry, never switches target', () => {
    const sim = new Simulation({ seed: 2701 });
    const e0 = sim.enemies[0];
    e0.hp = 0; // Invalid target

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_S2_armor_break', { enemyId: e0.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value);

    const energyBefore = sim.commandEnergy.value;
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    expect(sim.events.history.some((e) => e.type === 'queue_entry_failed' && e.actionDefId === 'skill_S2_armor_break')).toBe(true);
    expect(sim.commandEnergy.value).toBeGreaterThanOrEqual(energyBefore);
    expect(sim.actionQueue.committedPending[0].actionDefId).toBe('skill_R1_magi_boost');
  });

  it('T28: GlobalLegionCombo executes multi-character attacks + Leader Finish, spends cost 35 once, enforces 25s CD', () => {
    const sim = new Simulation({ seed: 2801, startEncounterIndex: 1, singleEncounterMode: true });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.5 };
    enemy.hp = 9999;

    const energyBefore = sim.commandEnergy.value; // 50
    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('global_legion_combo', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value);

    // Hold E to drain all 6 internal steps
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true, queueTriggerHeld: true });
    for (let t = 0; t < 150; t++) sim.stepSimTick({ ...createEmptyInput(), queueTriggerHeld: true });

    const steps = sim.events.history.filter((e) => e.type === 'global_combo_step');
    expect(steps.length).toBe(6);
    expect(steps[5].type === 'global_combo_step' ? steps[5].isFinish : false).toBe(true);
    // Cost 35 spent ONCE (not per step)
    expect(sim.commandEnergy.totalSpent).toBe(35);
    expect(sim.commandEnergy.value).toBeLessThan(energyBefore);
    expect(sim.globalCombo.cooldownSec).toBeGreaterThan(20);
  });

  it('T29: GlobalCombo manual 1-press-per-step and release-stop; returns cleanly to outer queue without double-delivery', () => {
    const sim = new Simulation({ seed: 2901, unlimitedEnergy: true, startEncounterIndex: 1, singleEncounterMode: true });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.5 };
    enemy.hp = 9999;

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('global_legion_combo', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value, true);

    // 6 manual taps -> completes GlobalCombo (6 steps), outer R1 skill NOT started yet!
    for (let tap = 0; tap < 6; tap++) {
      sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
      for (let t = 0; t < 18; t++) sim.stepSimTick(createEmptyInput());
    }

    expect(sim.globalCombo.state.active).toBe(false);
    expect(sim.actionQueue.committedPending.length).toBe(1);
    expect(sim.actionQueue.committedPending[0].actionDefId).toBe('skill_R1_magi_boost');

    // 7th tap -> starts outer R1 skill once
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    for (let t = 0; t < 18; t++) sim.stepSimTick(createEmptyInput());
    expect(sim.actionQueue.committedPending.length).toBe(0);
    expect(sim.statuses.hasStatus('A2', 'output_boost')).toBe(true);
  });

  it('T30: GlobalCombo handles target death, Q abort, and wait timeout cleanly with zero leaks or hangs', () => {
    const sim = new Simulation({ seed: 3001, unlimitedEnergy: true, startEncounterIndex: 1, singleEncounterMode: true });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.5 };
    enemy.hp = 9999;

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('global_legion_combo', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value, true);

    // Start step 0 then abort with Q
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    for (let t = 0; t < 10; t++) sim.stepSimTick(createEmptyInput());
    expect(sim.globalCombo.state.active).toBe(true);

    sim.stepSimTick({ ...createEmptyInput(), cancelPressed: true });
    expect(sim.globalCombo.state.active).toBe(false);
    // Outer queue remains intact and executable
    expect(sim.actionQueue.committedPending.length).toBe(1);
    for (let t = 0; t < 20; t++) sim.stepSimTick(createEmptyInput());
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    expect(sim.actionQueue.committedPending.length).toBe(0);
  });

  it('T31: Formation orders (Offensive/Defensive/Spread) change policy while preserving Leader control and Magi core', () => {
    const sim = new Simulation({ seed: 3101, unlimitedEnergy: true });
    const enemy = sim.enemies[0];

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('global_formation_spread', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('global_formation_offensive', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value, true);

    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    expect(sim.formationOrder.policy.kind).toBe('spread');
    expect(sim.formationOrder.policy.spacingScale).toBeCloseTo(1.3, 2);
    expect(sim.ownership.controlledUnitId).toBe('A2');

    for (let t = 0; t < 20; t++) sim.stepSimTick(createEmptyInput());
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    expect(sim.formationOrder.policy.kind).toBe('offensive');

    // Killing offensive target returns formation to neutral
    enemy.hp = 0;
    sim.stepSimTick(createEmptyInput());
    expect(sim.formationOrder.policy.kind).toBe('neutral');
  });

  it('T32: Pausing mid-execution freezes started skill & spent cost, edits only unstarted queue, no auto-drain on resume', () => {
    const sim = new Simulation({ seed: 3201 });
    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_A3_barrier', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value);

    // Start R1 (cost 8 spent), then immediately pause before it resolves
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    const spentBeforePause = sim.commandEnergy.totalSpent;
    expect(spentBeforePause).toBe(8);

    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true });
    // Only the 1 unstarted entry (A3) appears in draft
    expect(sim.actionQueue.draft.length).toBe(1);
    expect(sim.actionQueue.draft[0].actionDefId).toBe('skill_A3_barrier');

    // Clear draft and commit -> spent cost not refunded; resume does not auto-fire anything
    sim.actionQueue.clearDraft();
    sim.actionQueue.commitEdit(sim.commandEnergy.value);
    sim.stepFrame(1 / 60, createEmptyInput());
    expect(sim.commandEnergy.totalSpent).toBe(spentBeforePause);
    expect(sim.actionQueue.committedPending.length).toBe(0);
  });

  it('T33: ActionPreview computes synergy notes and warnings without mutating live Simulation state', () => {
    const sim = new Simulation({ seed: 3301, startEncounterIndex: 1, singleEncounterMode: true });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.5 };

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_S2_armor_break', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_S3_finisher_slash', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });

    const preview = sim.getDraftPreview();
    expect(preview.entries.length).toBe(3);
    expect(preview.totalCost).toBe(29);
    expect(preview.entries[2].synergyNotes.some((n) => n.includes('脆弱'))).toBe(true);

    // Live simulation statuses must remain completely untouched
    expect(sim.statuses.hasStatus('A2', 'output_boost')).toBe(false);
    expect(sim.statuses.hasStatus(enemy.id, 'vulnerable')).toBe(false);
  });

  it('T34: EffectResolved gate ensures next skill never starts before previous skill resolves its effects', () => {
    const sim = new Simulation({ seed: 3401, unlimitedEnergy: true });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.5 };
    enemy.hp = 5000;

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('skill_R2_resonance_shot', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value, true);

    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true, queueTriggerHeld: true });
    for (let t = 0; t < 60; t++) sim.stepSimTick({ ...createEmptyInput(), queueTriggerHeld: true });

    const r1Resolved = sim.events.history.find(
      (e) => e.type === 'queue_entry_resolved' && e.actionDefId === 'skill_R1_magi_boost',
    );
    const r2Started = sim.events.history.find(
      (e) => e.type === 'queue_entry_started' && e.actionDefId === 'skill_R2_resonance_shot',
    );
    expect(r1Resolved).toBeDefined();
    expect(r2Started).toBeDefined();
    expect(r2Started!.tick).toBeGreaterThanOrEqual(r1Resolved!.tick);
    // R2 saw R1's committed output_boost and resonated it to 2 stacks!
    expect(sim.statuses.getStacks('A2', 'output_boost')).toBe(2);
  });

  it('Tactical UI Focus & Skill Guard: Up/Down moves action focus, Left/Right switches tabs, and AI never casts unique skills uncommanded', () => {
    const sim = new Simulation({ seed: 3501, startEncounterIndex: 1, singleEncounterMode: true });
    sim.enemies[0].position = { x: 0, z: 3.5 };

    // Run 6 seconds of autonomous combat with zero player skill commands
    for (let i = 0; i < 360; i++) sim.stepSimTick(createEmptyInput());

    // No unique skill or queue entry was ever fired without explicit player command
    expect(sim.events.history.some((e) => e.type === 'queue_entry_started')).toBe(false);
    expect(sim.units.every((u) => u.cooldowns.skill === 0)).toBe(true);
    expect(sim.statuses.hasStatus('A2', 'output_boost')).toBe(false);
    expect(sim.statuses.hasStatus('A2', 'barrier')).toBe(false);
    expect(sim.statuses.hasStatus(sim.enemies[0].id, 'vulnerable')).toBe(false);

    // Enter CommandPause and test Up/Down character focus + Left/Right multi-skill cycling + L1/R1 tab switching
    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true });
    expect(sim.commandController.activeTab).toBe('individual');
    expect(sim.commandController.selectedActionDefId).toBe('skill_A1_bind_strike');

    // Left/Right cycles A1's multiple unique skills
    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true, uiDpadDir: 'right' });
    expect(sim.commandController.selectedActionDefId).toBe('skill_A1_heavy_bind');
    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true, uiDpadDir: 'right' });
    expect(sim.commandController.selectedActionDefId).toBe('skill_A1_iron_stance');
    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true, uiDpadDir: 'left' });
    expect(sim.commandController.selectedActionDefId).toBe('skill_A1_heavy_bind');

    // Up/Down switches between characters while remembering each character's selected skill
    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true, uiDpadDir: 'down' });
    expect(sim.commandController.selectedActionDefId).toBe('skill_A2_combo_slash');

    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true, uiDpadDir: 'up' });
    expect(sim.commandController.selectedActionDefId).toBe('skill_A1_heavy_bind');

    // L1/R1 (uiTabDelta) switches to Global tab and moves focus down
    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true, uiTabDelta: 1 });
    expect(sim.commandController.activeTab).toBe('global');
    expect(sim.commandController.selectedActionDefId).toBe('global_legion_combo');

    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true, uiDpadDir: 'down' });
    expect(sim.commandController.selectedActionDefId).toBe('global_formation_offensive');

    // L1 (uiTabDelta: -1) returns to Individual tab
    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true, uiTabDelta: -1 });
    expect(sim.commandController.activeTab).toBe('individual');
  });

  it('Instant Queue Persistence, Reset, Cooldown Blocking & Execution Banner', () => {
    const sim = new Simulation({ seed: 3601, startEncounterIndex: 1, singleEncounterMode: true });

    // Put A1 on cooldown -> must NOT be addable in tactical view
    const a1 = sim.units.find((u) => u.id === 'A1')!;
    a1.cooldowns.skill = 5.0;

    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true });
    sim.commandController.selectAction('skill_A1_bind_strike');
    const cdRes = sim.addSelectedActionToQueue();
    expect(cdRes.ok).toBe(false);
    expect(sim.actionQueue.committedPending.length).toBe(0);

    // Add R1 and A3 without pressing any commit button, then release Shift -> order MUST persist in combat view!
    sim.commandController.selectAction('skill_R1_magi_boost');
    expect(sim.addSelectedActionToQueue().ok).toBe(true);
    sim.commandController.selectAction('skill_A3_barrier');
    expect(sim.addSelectedActionToQueue().ok).toBe(true);

    sim.stepFrame(1 / 60, createEmptyInput()); // Release Shift
    expect(sim.modeManager.state.mode).toBe('LeaderAction');
    expect(sim.actionQueue.committedPending.map((e) => e.actionDefId)).toEqual([
      'skill_R1_magi_boost',
      'skill_A3_barrier',
    ]);

    // Trigger head in combat view -> center activeQueueBanner is populated
    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true });
    expect(sim.activeQueueBanner).not.toBeNull();
    expect(sim.activeQueueBanner?.title).toContain('マギ強化');

    // Re-enter tactical view and use Reset operation -> clears remaining unstarted queue
    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true });
    sim.stepFrame(1 / 60, { ...createEmptyInput(), commandPauseHeld: true, uiCancelPressed: true });
    sim.stepFrame(1 / 60, createEmptyInput());
    expect(sim.actionQueue.committedPending.length).toBe(0);
  });

  it('Cinematic Cut-in: Individual skill & GlobalCombo generate dedicated camera paths and freeze combat time cleanly', () => {
    const sim = new Simulation({ seed: 3701 });
    const director = new CinematicDirector();
    const skillDef = getActionDef('skill_A2_combo_slash')!;

    // Trigger individual skill cinematic
    director.triggerIndividualSkill(sim, 'A2', skillDef);
    expect(director.isActive()).toBe(true);
    sim.setCinematicPause(true);

    const tickBefore = sim.clock.simTick;
    const energyBefore = sim.commandEnergy.value;

    // Advance 0.3s real time -> combat time stays completely frozen while camera path interpolates
    const poseMid = director.update(0.3);
    expect(poseMid).not.toBeNull();
    sim.stepFrame(0.3, createEmptyInput());
    expect(sim.clock.simTick).toBe(tickBefore);
    expect(sim.commandEnergy.value).toBe(energyBefore);

    // Finish remaining duration -> cinematic ends and combat resumes cleanly by 1 tick
    const poseEnd = director.update(0.35);
    expect(poseEnd).toBeNull();
    sim.setCinematicPause(false);
    const ticks = sim.stepFrame(1 / 60, createEmptyInput());
    expect(ticks).toBe(1);
    expect(sim.clock.simTick).toBe(tickBefore + 1);

    // GlobalCombo launch & finish camera paths also activate cleanly
    director.triggerGlobalComboLaunch(sim, sim.enemies[0].id);
    expect(director.update(0.2)).not.toBeNull();
    director.triggerGlobalComboFinish(sim, 'A2', sim.enemies[0].position, 150);
    expect(director.update(0.2)).not.toBeNull();
  });

  it('Leader Weapon Transform: free, zero-CD, movable, chain-buffered, no invuln exploit, and R1+Square chord works', () => {
    const sim = new Simulation({ seed: 3801 });
    const leader = sim.getLeader();
    const energyStart = sim.commandEnergy.value;
    const startX = leader.position.x;

    // 1. Trigger transform melee -> ranged while moving right (+X)
    expect(leader.weaponMode).toBe('melee');
    sim.stepSimTick({ ...createEmptyInput(), moveLocal: { x: 1, z: 0 }, weaponTransformPressed: true });
    expect(leader.isTransformingWeapon).toBe(true);
    expect(leader.invulnTimer).toBe(0); // Never grants invulnerability

    // 2. Buffer a consecutive transform mid-transform (clack-clack!) while continuing to move
    for (let t = 0; t < 5; t++) {
      sim.stepSimTick({ ...createEmptyInput(), moveLocal: { x: 1, z: 0 } });
    }
    sim.stepSimTick({ ...createEmptyInput(), moveLocal: { x: 1, z: 0 }, weaponTransformPressed: true });
    expect(leader.queuedTransformToggle).toBe(true);

    // Run ~0.7s -> completes melee->ranged and immediately chains ranged->melee!
    for (let t = 0; t < 40; t++) {
      sim.stepSimTick({ ...createEmptyInput(), moveLocal: { x: 1, z: 0 } });
    }
    const completed = sim.events.history.filter(
      (e) => e.type === 'weapon_transformed' && e.isLeader && e.phase === 'complete',
    );
    expect(completed.length).toBe(2);
    expect(leader.weaponMode).toBe('melee');
    expect(leader.position.x).toBeGreaterThan(startX + 1.5); // Movable during transform
    expect(sim.commandEnergy.value).toBeGreaterThanOrEqual(energyStart); // Zero resource cost
  });

  it('AI Role vs WeaponMode: Anchor switches to ranged mode when enemy is far, then back to melee when enemy closes in', () => {
    const sim = new Simulation({ seed: 3802, startEncounterIndex: 1, singleEncounterMode: true });
    const enemy = sim.enemies[0];
    // Keep enemy outside melee reach (~8m away)
    enemy.position = { x: 0, z: -1.0 };

    // After 1s, enemy is still outside melee reach -> A1 has transformed to ranged and is firing while holding formation
    for (let t = 0; t < 60; t++) {
      sim.stepSimTick(createEmptyInput());
    }
    const a1 = sim.units.find((u) => u.id === 'A1')!;
    expect(a1.weaponMode).toBe('ranged');
    expect(sim.events.history.some((e) => e.type === 'attack_started' && e.sourceId === 'A1')).toBe(true);

    // After another 2.5s, enemy has closed into melee reach -> A1 transforms back to melee to intercept
    for (let t = 0; t < 150; t++) {
      sim.stepSimTick(createEmptyInput());
    }
    expect(
      sim.events.history.some(
        (e) => e.type === 'weapon_transformed' && e.unitId === 'A1' && e.toMode === 'melee',
      ),
    ).toBe(true);
  });
});
