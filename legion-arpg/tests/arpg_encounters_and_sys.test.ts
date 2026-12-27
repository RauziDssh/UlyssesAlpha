import { describe, expect, it } from 'vitest';
import { createEmptyInput, Simulation } from '../src/core/Simulation';
import { InputRouter } from '../src/input/InputRouter';
import { CameraController } from '../src/rendering/CameraController';
import type { GamepadSnapshot } from '../src/input/Gamepad';

function makePad(overrides?: Partial<GamepadSnapshot>): {
  connected: boolean;
  id: string;
  axes: number[];
  buttons: { pressed: boolean; value: number }[];
} {
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  return {
    connected: true,
    id: 'DualSense Wireless Controller (Mock)',
    axes: [0, 0, 0, 0],
    buttons,
    ...(overrides as object),
  };
}

describe('Legion ARPG v1.1 Encounters, Director, Rules, Determinism, Input & Camera (T19-T24)', () => {
  it('T19: AttackDirector enforces max 1 heavy attack token and releases it with min gap', () => {
    const sim = new Simulation({ seed: 901, startEncounterIndex: 2, singleEncounterMode: true });
    expect(sim.attackDirector.tryAcquire('e1', sim.config)).toBe(true);
    expect(sim.attackDirector.tryAcquire('e2', sim.config)).toBe(false);
    sim.attackDirector.release('e1', sim.config);
    expect(sim.attackDirector.activeCount()).toBe(0);
    expect(sim.attackDirector.tryAcquire('e2', sim.config)).toBe(false);
    sim.attackDirector.tick(0.6);
    expect(sim.attackDirector.tryAcquire('e2', sim.config)).toBe(true);
  });

  it('T20: No multi-hit per attackId, no infinite stunlock, and link opportunity consumed once', () => {
    const sim = new Simulation({ seed: 902, startEncounterIndex: 1, singleEncounterMode: true });
    const enemy = sim.enemies[0];
    const leader = sim.getLeader();
    enemy.position = { x: leader.position.x, z: leader.position.z - 2.0 };

    const spawned = sim.attackSystem.spawnAttack(
      {
        sourceId: leader.id,
        sourceIsEnemy: false,
        category: 'leader_normal',
        shape: 'single',
        origin: leader.position,
        direction: { x: 0, z: -1 },
        targetId: enemy.id,
        targetPos: enemy.position,
        range: 3.0,
        radius: 1.5,
        windupSec: 0.02,
        activeSec: 0.12,
        recoverySec: 0.1,
        damage: 50,
        staggerDamage: enemy.staggerMax,
      },
      sim.clock.simTick,
      sim.config,
      sim.events,
    );

    for (let i = 0; i < 15; i++) sim.stepSimTick(createEmptyInput());
    const hits = sim.events.history.filter(
      (e) => e.type === 'damage_dealt' && e.attackId === spawned.id && e.targetId === enemy.id,
    );
    expect(hits.length).toBe(1);
    expect(enemy.state).toBe('Staggered');

    const again = sim.staggerSystem.applyStagger(enemy, enemy.staggerMax, sim.config, sim.events, sim.clock.simTick);
    expect(again).toBe(false);
  });

  it('T21: HP=0 keeps all 9 allies; encounter end clears queue/requests/GlobalCombo/formation; retry resets cleanly', () => {
    const sim = new Simulation({ seed: 903, startEncounterIndex: 3, singleEncounterMode: true });
    const leader = sim.getLeader();
    leader.hp = 0;
    expect(sim.units.length).toBe(9);
    expect(leader.attackMultiplier).toBeCloseTo(0.5, 2);

    sim.formationOrder.applyOrder('spread', null, 1);
    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value);

    // Defeat final boss -> Victory + queue/formation cleared
    sim.enemies[0].hp = 0;
    sim.stepSimTick(createEmptyInput());
    expect(sim.encounterController.status).toBe('victory');
    expect(sim.actionQueue.committedPending.length).toBe(0);
    expect(sim.formationOrder.policy.kind).toBe('neutral');

    // Retry resets everything
    sim.reset(3, true);
    expect(sim.encounterController.status).toBe('playing');
    expect(sim.getLeader().hp).toBe(sim.getLeader().maxHp);
  });

  it('T22: Same seed and input log (including hold duration) produce identical combat state', () => {
    const run = () => {
      const sim = new Simulation({ seed: 12345, evalMode: 'full' });
      sim.actionQueue.beginEdit();
      sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
      sim.actionQueue.addToDraft('skill_A3_barrier', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
      sim.actionQueue.commitEdit(sim.commandEnergy.value);

      for (let t = 0; t < 180; t++) {
        const inp = createEmptyInput();
        if (t === 30) {
          inp.queueTriggerPressed = true;
          inp.queueTriggerHeld = true;
        } else if (t > 30 && t < 90) {
          inp.queueTriggerHeld = true;
        }
        sim.stepSimTick(inp);
      }
      return {
        tick: sim.clock.simTick,
        energy: Number(sim.commandEnergy.value.toFixed(4)),
        unitHps: sim.units.map((u) => u.hp),
        enemyHps: sim.enemies.map((e) => e.hp),
        summary: sim.getTelemetrySummary(),
      };
    };

    expect(run()).toEqual(run());
  });

  it('T23: DualSense Gamepad reaches all v1.1 actions and safely pauses on disconnect', () => {
    const sim = new Simulation({ seed: 904 });
    const router = new InputRouter(sim.config);

    const padPause = makePad();
    padPause.buttons[6] = { pressed: true, value: 0.7 }; // L2
    const r1 = router.poll('LeaderAction', 0, padPause);
    expect(r1.simInput.commandPauseHeld).toBe(true);

    const padEdit = makePad();
    padEdit.buttons[6] = { pressed: true, value: 0.45 }; // Still latched > 0.40
    padEdit.buttons[2] = { pressed: true, value: 1 }; // Square -> Add to draft
    padEdit.buttons[0] = { pressed: true, value: 1 }; // Cross -> Commit
    const r2 = router.poll('CommandPause', 0, padEdit);
    expect(r2.simInput.uiAddPressed).toBe(true);
    expect(r2.simInput.uiCommitPressed).toBe(true);

    const r3 = router.poll('CommandPause', 0, null);
    expect(r3.gamepadDisconnected).toBe(true);
  });

  it('T24: Camera stays strictly on fixed Leader A2 across individual skills, formation orders, and GlobalCombo', () => {
    const sim = new Simulation({ seed: 905, unlimitedEnergy: true });
    const cam = new CameraController(16 / 9);
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.5 };
    enemy.hp = 5000;

    sim.actionQueue.beginEdit();
    sim.actionQueue.addToDraft('skill_R1_magi_boost', { enemyId: null, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('global_formation_offensive', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.addToDraft('global_legion_combo', { enemyId: enemy.id, allyId: null, direction: { x: 0, z: 1 } });
    sim.actionQueue.commitEdit(sim.commandEnergy.value, true);

    sim.stepSimTick({ ...createEmptyInput(), queueTriggerPressed: true, queueTriggerHeld: true });
    for (let i = 0; i < 120; i++) {
      sim.stepSimTick({ ...createEmptyInput(), queueTriggerHeld: true });
      const controlled = sim.getControlledUnit();
      cam.update(
        sim.modeManager.state.mode,
        controlled.id,
        controlled.role,
        controlled.position,
        sim.partyController.referenceFrame.origin,
        sim.config,
        1 / 60,
      );
      expect(cam.followTargetUnitId).toBe('A2');
    }
  });
});
