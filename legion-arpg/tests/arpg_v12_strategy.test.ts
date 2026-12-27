import { describe, expect, it } from 'vitest';
import { INDIVIDUAL_ACTIONS } from '../src/config/skills';
import { createEmptyInput, Simulation } from '../src/core/Simulation';
import { computeEffectiveActionCost } from '../src/strategy/MagiEconomy';

function runTicks(sim: Simulation, ticks: number, input = createEmptyInput()): void {
  const dt = 1 / sim.config.tickRate;
  for (let i = 0; i < ticks; i++) {
    sim.stepFrame(dt, input);
  }
}

function teleportLeaderAndFormation(sim: Simulation, x: number, z: number): void {
  const leader = sim.getLeader();
  const dx = x - leader.position.x;
  const dz = z - leader.position.z;
  for (const u of sim.units) {
    u.position.x += dx;
    u.position.z += dz;
  }
  sim.partyController.referenceFrame.origin.x += dx;
  sim.partyController.referenceFrame.origin.z += dz;
}

describe('Legion ARPG MVP v1.2 — Magi Territory Operation Tests (T35-T46)', () => {
  it('T35: MagiField calculation matches spec formula at B/W/E/H (out-of-range=0, clamp[-1,1], multipliers)', () => {
    const sim = new Simulation({ seed: 1201, gameMode: 'operation' });
    const op = sim.operation;

    // 1. Base B (0, -45): P=1.6 from B, W/E dist = sqrt(32^2+35^2)=47.42 -> N_W=N_E=0.85*(1-47.42/100)=0.4469 -> rawN~0.894, M~+0.706
    const sB = op.sampleAt({ x: 0, z: -45 }, 0);
    expect(sB.rawP).toBeCloseTo(1.6, 2);
    expect(sB.net).toBeGreaterThan(0.65);
    expect(sB.net).toBeLessThan(0.75);
    expect(sB.recoveryMultiplier).toBeGreaterThan(1.5);
    expect(sB.costMultiplier).toBeLessThan(0.82);

    // 2. Boss H (0, 38) with W & E Hostile:
    // dist(H, B)=83 > 50 -> P=0; dist(H, W)=dist(H, E)=sqrt(32^2+48^2)=57.69 < 64
    // rawN = 1.05 + 2 * 0.85 * (1 - 57.69/64) = 1.05 + 0.1675 = 1.2175 -> M = clamp(-1.2175) = -1.0
    const sHInitial = op.sampleAt({ x: 0, z: 38 }, 0);
    expect(sHInitial.rawP).toBeCloseTo(0, 4);
    expect(sHInitial.net).toBeCloseTo(-1.0, 2);
    expect(sHInitial.recoveryMultiplier).toBeCloseTo(0.2, 2);
    expect(sHInitial.costMultiplier).toBeCloseTo(1.3, 2);
    expect(computeEffectiveActionCost(35, sHInitial)).toBe(46);

    // 3. Out-of-range point far from all sources returns 0
    const sFar = op.sampleAt({ x: 500, z: 500 }, 0);
    expect(sFar.rawP).toBe(0);
    expect(sFar.rawN).toBe(0);
    expect(sFar.net).toBe(0);
    expect(sFar.recoveryMultiplier).toBe(1);
    expect(sFar.costMultiplier).toBe(1);

    // 4. Flipping W and E to Controlled flips H into positive advantage!
    op.magiField.setSourcePolarity('src_W', 1, 1.7, 100, 'ally');
    op.magiField.setSourcePolarity('src_E', 1, 1.7, 100, 'ally');
    const sHBothControlled = op.sampleAt({ x: 0, z: 38 }, 0);
    // P = 2 * 1.7 * (1 - 57.69/100) = 1.438, N = 1.05 -> M = +0.388
    expect(sHBothControlled.net).toBeGreaterThan(0.3);
    expect(sHBothControlled.net).toBeLessThan(0.5);
    expect(sHBothControlled.costMultiplier).toBeLessThan(0.92);
    expect(computeEffectiveActionCost(35, sHBothControlled)).toBeLessThanOrEqual(32);
  });

  it('T36: Nest W guard clear -> 5m/3s purification -> Controlled flips polarity and grants one-time 30% heal', () => {
    const sim = new Simulation({ seed: 1202, gameMode: 'operation' });
    const nodeW = sim.operation.getNode('W')!;
    expect(nodeW.state).toBe('Hostile');

    // Move leader into Nest W trigger zone (18m)
    teleportLeaderAndFormation(sim, nodeW.position.x, nodeW.position.z);
    runTicks(sim, 2);
    expect(sim.operation.activation.activeNodeId).toBe('W');
    expect(sim.enemies.length).toBeGreaterThan(0);

    // Damage leader to test 30% one-time heal
    const leader = sim.getLeader();
    leader.hp = Math.floor(leader.maxHp * 0.4);
    const hpBeforePurify = leader.hp;

    // Defeat all Nest W guards
    for (const e of sim.enemies) {
      e.applyDamage(999999);
    }
    runTicks(sim, 2);
    expect(nodeW.state === 'Cleared' || nodeW.state === 'Purifying').toBe(true);
    expect(sim.operation.activation.activeNodeId).toBeNull();

    // Stand inside 5m for 3.2s -> becomes Controlled
    runTicks(sim, 200);
    expect(nodeW.state).toBe('Controlled');
    expect(nodeW.rewardGranted).toBe(true);

    // Polarity flipped to positive
    const sW = sim.operation.sampleAt(nodeW.position, sim.clock.simTick);
    expect(sW.rawP).toBeGreaterThan(1.5);
    expect(sW.net).toBeGreaterThan(0.5);

    // One-time 30% heal applied
    expect(leader.hp).toBeGreaterThan(hpBeforePurify);
    const hpAfterCapture = leader.hp;

    // Leaving and re-entering W does not grant duplicate heal or duplicate capture
    teleportLeaderAndFormation(sim, 0, -45);
    runTicks(sim, 10);
    leader.hp = hpAfterCapture - 20;
    teleportLeaderAndFormation(sim, nodeW.position.x, nodeW.position.z);
    runTicks(sim, 200);
    expect(leader.hp).toBe(hpAfterCapture - 20);
    expect(sim.operation.captureOrder.filter((id) => id === 'W').length).toBe(1);
  });

  it('T37: Direct assault from B to H without capturing W/E wins immediately upon Boss H defeat', () => {
    const sim = new Simulation({ seed: 1203, gameMode: 'operation' });
    expect(sim.operation.getNode('W')!.state).toBe('Hostile');
    expect(sim.operation.getNode('E')!.state).toBe('Hostile');

    const nodeH = sim.operation.getNode('H')!;
    teleportLeaderAndFormation(sim, nodeH.position.x, nodeH.position.z - 8);
    runTicks(sim, 3);
    expect(sim.operation.activation.activeNodeId).toBe('H');
    expect(sim.enemies.some((e) => e.kind === 'large')).toBe(true);

    // Defeat Boss H and escort
    for (const e of sim.enemies) {
      e.applyDamage(999999);
    }
    runTicks(sim, 2);

    expect(sim.getMatchStatus()).toBe('victory');
    expect(sim.operation.getNode('W')!.state).toBe('Hostile');
    expect(sim.operation.getNode('E')!.state).toBe('Hostile');
  });

  it('T38: Economy & Softlock prevention: positive recovers faster, worst negative >= 0.4/s, energy=0 allows move/attack/evade', () => {
    const simPos = new Simulation({ seed: 1204, gameMode: 'operation' });
    simPos.commandEnergy.value = 0;
    // At Base B (positive advantage, M~+0.706 -> recovery ~3.13/s)
    runTicks(simPos, 60);
    expect(simPos.commandEnergy.value).toBeGreaterThan(3.0);
    expect(simPos.commandEnergy.value).toBeLessThan(3.3);

    const simNeg = new Simulation({ seed: 1204, gameMode: 'operation' });
    teleportLeaderAndFormation(simNeg, 0, 38); // Boss H worst negative (M=-1.0 -> recovery 0.4/s)
    simNeg.commandEnergy.value = 0;
    runTicks(simNeg, 60);
    expect(simNeg.commandEnergy.value).toBeGreaterThanOrEqual(0.39);
    expect(simNeg.commandEnergy.value).toBeLessThanOrEqual(0.5);

    // Even at energy = 0, leader can move, attack, and evade
    simNeg.commandEnergy.value = 0;
    const leader = simNeg.getLeader();
    const startX = leader.position.x;
    const moveInp = createEmptyInput();
    moveInp.moveLocal = { x: 1, z: 0 };
    runTicks(simNeg, 15, moveInp);
    expect(Math.abs(leader.position.x - startX)).toBeGreaterThan(0.3);

    const evadeInp = createEmptyInput();
    evadeInp.evadePressed = true;
    runTicks(simNeg, 1, evadeInp);
    expect(leader.state).toBe('Evade');
  });

  it('T39: Local Temporary Reversal validation, 18m/10s conversion, expiry without ownership flip, 35s CD', () => {
    const sim = new Simulation({ seed: 1205, gameMode: 'operation' });
    // Test rawN < 0.4 rejection: with W/E neutralized at Base B, rawN is 0 < 0.4
    const simSafe = new Simulation({ seed: 1205, gameMode: 'operation' });
    simSafe.operation.magiField.setSourcePolarity('src_W', 1, 1.7, 100, 'ally');
    simSafe.operation.magiField.setSourcePolarity('src_E', 1, 1.7, 100, 'ally');
    runTicks(simSafe, 2);
    expect(simSafe.operation.currentSample.rawN).toBeLessThan(0.4);
    expect(simSafe.confirmReversalReservation().ok).toBe(false);

    // Move to Boss H (rawN > 1.0 >= 0.4), open CommandPause, confirm reversal, then resume
    teleportLeaderAndFormation(sim, 0, 38);
    runTicks(sim, 2);
    const beforeSample = sim.operation.currentSample;
    expect(beforeSample.net).toBeCloseTo(-1.0, 2);

    const pauseInp = createEmptyInput();
    pauseInp.commandPauseHeld = true;
    runTicks(sim, 1, pauseInp);

    sim.commandEnergy.value = 50;
    const res = sim.confirmReversalReservation();
    expect(res.ok).toBe(true);

    // Release CommandPause -> executes on first resumed tick
    runTicks(sim, 1, createEmptyInput());
    expect(sim.operation.reversal.state.active).toBe(true);
    expect(sim.commandEnergy.value).toBeLessThanOrEqual(35.1); // paid fixed 15 (not scaled by 1.3x)

    const duringSample = sim.operation.sampleAt({ x: 0, z: 38 }, sim.clock.simTick);
    expect(duringSample.net).toBeGreaterThan(beforeSample.net);
    expect(duringSample.inReversal).toBe(true);

    // Advance 10.2s -> reversal expires, returns to negative, node H remains Hostile
    runTicks(sim, 612);
    expect(sim.operation.reversal.state.active).toBe(false);
    expect(sim.operation.getNode('H')!.state).toBe('Hostile');
    const afterSample = sim.operation.sampleAt({ x: 0, z: 38 }, sim.clock.simTick);
    expect(afterSample.net).toBeCloseTo(-1.0, 1);

    // Cooldown (~35s from activation -> ~25s remaining) blocks immediate re-use
    expect(sim.operation.reversal.getCooldownRemainingSec(sim.clock.simTick, sim.config.tickRate)).toBeGreaterThan(20);
  });

  it('T40: CommandPause freezes purification progress, reversal expiry, and energy; unconfirmed reversal does not fire', () => {
    const sim = new Simulation({ seed: 1206, gameMode: 'operation' });
    const nodeW = sim.operation.getNode('W')!;
    teleportLeaderAndFormation(sim, nodeW.position.x, nodeW.position.z);
    runTicks(sim, 2);
    for (const e of sim.enemies) e.applyDamage(999999);
    runTicks(sim, 60); // 1 second of purifying

    expect(nodeW.state).toBe('Purifying');
    const progBeforePause = nodeW.captureProgressTicks;
    const energyBeforePause = sim.commandEnergy.value;
    const tickBeforePause = sim.clock.simTick;

    // Hold CommandPause for 3 seconds (180 frames)
    const pauseInp = createEmptyInput();
    pauseInp.commandPauseHeld = true;
    runTicks(sim, 180, pauseInp);

    expect(sim.clock.simTick).toBe(tickBeforePause);
    expect(nodeW.captureProgressTicks).toBe(progBeforePause);
    expect(sim.commandEnergy.value).toBe(energyBeforePause);

    // Releasing without confirming reversal does not activate reversal
    runTicks(sim, 2, createEmptyInput());
    expect(sim.operation.reversal.state.active).toBe(false);
  });

  it('T41: Dynamic cost fluctuation quotes at edit time, pays effectiveCost at start tick, holds up to 2s on shortage then fails unspent', () => {
    const sim = new Simulation({ seed: 1207, gameMode: 'operation' });
    // Move to Boss H where costMultiplier = 1.3 (GlobalCombo base 35 -> effective 46)
    teleportLeaderAndFormation(sim, 0, 38);
    runTicks(sim, 2);
    expect(sim.operation.currentSample.costMultiplier).toBeCloseTo(1.3, 2);

    // Queue a skill costing base 10 -> effective 13 at Boss H
    const pauseInp = createEmptyInput();
    pauseInp.commandPauseHeld = true;
    runTicks(sim, 1, pauseInp);
    const firstSkill = INDIVIDUAL_ACTIONS[0];
    sim.commandController.setTab('individual');
    sim.commandController.selectAction(firstSkill.id);
    const addRes = sim.addSelectedActionToQueue();
    expect(addRes.ok).toBe(true);

    // Set energy to 5 (insufficient for 16 even after 2s at 0.4/s recovery)
    sim.commandEnergy.value = 5;
    // Release pause and hold queueTrigger (AutoDrain) so executor holds up to 2s on shortage then fails unspent
    const holdInp = createEmptyInput();
    holdInp.queueTriggerPressed = true;
    holdInp.queueTriggerHeld = true;
    runTicks(sim, 1, holdInp);

    const contHold = createEmptyInput();
    contHold.queueTriggerHeld = true;
    runTicks(sim, 160, contHold);
    expect(sim.actionQueue.committedPending.length).toBe(0);
    expect(sim.commandEnergy.value).toBeGreaterThanOrEqual(5); // unspent (actually recovered slightly)
    expect(sim.getTelemetrySummary().queueFailedCount).toBeGreaterThanOrEqual(1);
  });

  it('T42: Encounter activation/disengage: active enemies <= 5, disengage after 2s outside 28m preserves HP/defeats', () => {
    const sim = new Simulation({ seed: 1208, gameMode: 'operation' });
    const nodeW = sim.operation.getNode('W')!;
    teleportLeaderAndFormation(sim, nodeW.position.x, nodeW.position.z);
    runTicks(sim, 2);
    expect(sim.enemies.length).toBeGreaterThan(0);
    expect(sim.enemies.length).toBeLessThanOrEqual(5);

    // Defeat first enemy and wound second enemy
    sim.enemies[0].applyDamage(999999);
    const secondId = sim.enemies[1].id;
    sim.enemies[1].applyDamage(120);
    const savedHp = sim.enemies[1].hp;
    const totalInitial = sim.enemies.length;

    // Retreat outside 28m (to Base B) and wait > 2s (140 ticks)
    teleportLeaderAndFormation(sim, 0, -45);
    runTicks(sim, 140);
    expect(sim.operation.activation.activeNodeId).toBeNull();
    expect(sim.enemies.length).toBe(0);

    // Re-enter Nest W -> surviving enemies restored with preserved HP
    teleportLeaderAndFormation(sim, nodeW.position.x, nodeW.position.z);
    runTicks(sim, 2);
    expect(sim.operation.activation.activeNodeId).toBe('W');
    expect(sim.enemies.length).toBe(totalInitial - 1);
    const restoredSecond = sim.enemies.find((e) => e.id === secondId);
    expect(restoredSecond).toBeDefined();
    expect(restoredSecond!.hp).toBe(savedHp);
  });

  it('T43: Protection core (MagiRegion) remains independent at M=-1, energy=0, and during Reversal (0 intrusions)', () => {
    const sim = new Simulation({ seed: 1209, gameMode: 'operation' });
    teleportLeaderAndFormation(sim, 0, 38); // M = -1
    sim.commandEnergy.value = 0;
    runTicks(sim, 120); // 2 seconds of combat at worst negative + 0 energy
    expect(sim.partyController.magiRegion.intrusionCount).toBe(0);

    // Also test during Reversal
    const pauseInp = createEmptyInput();
    pauseInp.commandPauseHeld = true;
    runTicks(sim, 1, pauseInp);
    sim.commandEnergy.value = 30;
    sim.confirmReversalReservation();
    runTicks(sim, 120, createEmptyInput());
    expect(sim.partyController.magiRegion.intrusionCount).toBe(0);
  });

  it('T44: Strategy UI controller switches tabs, selects nodes, sets waypoint, and preserves queue draft', () => {
    const sim = new Simulation({ seed: 1210, gameMode: 'operation' });
    const pauseInp = createEmptyInput();
    pauseInp.commandPauseHeld = true;
    runTicks(sim, 1, pauseInp);

    // Add an action to draft
    sim.commandController.setTab('individual');
    sim.commandController.selectAction(INDIVIDUAL_ACTIONS[0].id);
    expect(sim.addSelectedActionToQueue().ok).toBe(true);
    expect(sim.actionQueue.draft.length).toBe(1);

    // Cycle tab to global -> strategy
    sim.commandController.cycleTab(1, true);
    expect(sim.commandController.activeTab).toBe('global');
    sim.commandController.cycleTab(1, true);
    expect(sim.commandController.activeTab).toBe('strategy');

    // Select node via D-pad down and set waypoint
    const beforeNode = sim.commandController.selectedNodeId;
    sim.commandController.cycleNodeSelection(
      sim.operation.nodes.map((n) => n.nodeId),
      1,
    );
    expect(sim.commandController.selectedNodeId).not.toBe(beforeNode);
    sim.operation.setWaypoint(sim.commandController.selectedNodeId);
    expect(sim.operation.selectedWaypointId).toBe(sim.commandController.selectedNodeId);

    // Return to individual tab -> queue draft preserved
    sim.commandController.setTab('individual');
    expect(sim.actionQueue.draft.length).toBe(1);
  });

  it('T45: Operation victory/timeout: same-tick boss defeat beats timeout; retry resets all strategic state', () => {
    const sim = new Simulation({ seed: 1211, gameMode: 'operation' });
    const nodeH = sim.operation.getNode('H')!;
    teleportLeaderAndFormation(sim, nodeH.position.x, nodeH.position.z - 6);
    runTicks(sim, 2);

    // Force simTick to 1 tick before 600s time limit so next tick crosses 600s simultaneously with boss defeat
    sim.clock.simTick = sim.operation.opConfig.timeLimitSec * sim.config.tickRate - 1;
    sim.clock.combatTimeSec = sim.clock.simTick * sim.clock.fixedDt;
    for (const e of sim.enemies) e.applyDamage(999999);
    runTicks(sim, 1);

    // Boss defeat must beat timeout on the same tick
    expect(sim.getMatchStatus()).toBe('victory');

    // Separate timeout test
    const simTimeout = new Simulation({ seed: 1211, gameMode: 'operation' });
    simTimeout.clock.simTick = simTimeout.operation.opConfig.timeLimitSec * simTimeout.config.tickRate;
    simTimeout.clock.combatTimeSec = simTimeout.clock.simTick * simTimeout.clock.fixedDt;
    runTicks(simTimeout, 1);
    expect(simTimeout.getMatchStatus()).toBe('timeout');

    // Fresh retry resets all nodes, reversal, and snapshots
    const simRetry = new Simulation({ seed: 1211, gameMode: 'operation' });
    expect(simRetry.getMatchStatus()).toBe('playing');
    expect(simRetry.operation.getNode('W')!.state).toBe('Hostile');
    expect(simRetry.operation.getNode('H')!.state).toBe('Hostile');
    expect(simRetry.operation.reversalUseCount).toBe(0);
  });

  it('T46: Determinism & strategyEnvironmentEnabled comparison flag (false -> multipliers 1.0 on same map)', () => {
    const runScenario = (envEnabled: boolean) => {
      const sim = new Simulation({
        seed: 1212,
        gameMode: 'operation',
        strategyEnvironmentEnabled: envEnabled,
      });
      teleportLeaderAndFormation(sim, 0, 38); // Boss H
      sim.commandEnergy.value = 20;
      runTicks(sim, 60);
      return {
        energy: sim.commandEnergy.value,
        sample: sim.operation.currentSample,
        leaderPos: { ...sim.getLeader().position },
      };
    };

    const runA = runScenario(true);
    const runB = runScenario(true);
    expect(runA.energy).toBeCloseTo(runB.energy, 6);
    expect(runA.sample.net).toBeCloseTo(runB.sample.net, 6);
    expect(runA.leaderPos.x).toBeCloseTo(runB.leaderPos.x, 6);

    const runOff = runScenario(false);
    expect(runOff.sample.recoveryMultiplier).toBe(1);
    expect(runOff.sample.costMultiplier).toBe(1);
    // With env OFF, recovery is 2.0/s vs 0.4/s with env ON at Boss H
    expect(runOff.energy).toBeGreaterThan(runA.energy + 1.0);
  });
});
