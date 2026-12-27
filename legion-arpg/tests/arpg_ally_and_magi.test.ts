import { describe, expect, it } from 'vitest';
import { createEmptyInput, Simulation } from '../src/core/Simulation';
import { distVec2 } from '../src/core/Math2D';

describe('Legion ARPG v1.1 Magi Boundary, Melee Occupancy & Formation Integrity (T16-T18 + Regressions)', () => {
  it('T16: Magi boundary guarantees 0 enemy intrusions across movement, charge, spawn, and dynamic updates', () => {
    const sim = new Simulation({ seed: 808, startEncounterIndex: 2, singleEncounterMode: true });
    const magi = sim.partyController.magiRegion;
    const enemy = sim.enemies[0];

    const constrained = magi.sweptConstrainMove(
      { x: magi.shape.center.x, z: magi.shape.center.z - 12 },
      { x: magi.shape.center.x, z: magi.shape.center.z },
      enemy.radius,
      sim.config.arenaHalfSize,
    );
    expect(magi.isEnemyIntruding(constrained.position, enemy.radius)).toBe(false);

    for (let i = 0; i < 60 * 8; i++) {
      sim.stepSimTick({ ...createEmptyInput(), moveLocal: { x: 0, z: -1 } });
    }

    expect(sim.partyController.magiRegion.intrusionCount).toBe(0);
    for (const e of sim.enemies) {
      if (!e.isAlive) continue;
      expect(magi.isEnemyIntruding(e.position, e.radius)).toBe(false);
    }
  });

  it('T17: Frontline allies remain within enemy melee reach and AoE attacks can hit across Magi boundary', () => {
    const sim = new Simulation({ seed: 809, startEncounterIndex: 3, singleEncounterMode: true });
    const boss = sim.enemies[0];
    const leader = sim.getLeader();
    const hpBefore = leader.hp;

    const frontPoint = sim.partyController.magiRegion.projectPointOutside(
      { x: leader.position.x, z: leader.position.z - 1.5 },
      boss.radius,
      sim.config.arenaHalfSize,
    );
    boss.position = frontPoint;

    const dist = distVec2(boss.position, leader.position);
    expect(dist).toBeLessThanOrEqual(boss.attackRange + leader.radius + 1.5);

    sim.attackSystem.spawnAttack(
      {
        sourceId: boss.id,
        sourceIsEnemy: true,
        category: 'enemy_heavy_aoe',
        shape: 'circle',
        origin: boss.position,
        direction: { x: 0, z: 1 },
        targetId: leader.id,
        targetPos: { ...leader.position },
        range: 6.0,
        radius: 3.8,
        windupSec: 0.05,
        activeSec: 0.1,
        recoverySec: 0.2,
        damage: 30,
        staggerDamage: 0,
        parryable: false,
        isHeavy: true,
      },
      sim.clock.simTick,
      sim.config,
      sim.events,
    );
    for (let i = 0; i < 10; i++) sim.stepSimTick(createEmptyInput());
    expect(leader.hp).toBeLessThan(hpBefore);
  });

  it('T18: Melee slot reservation caps simultaneous melee attackers per enemy with no duplicates', () => {
    const sim = new Simulation({ seed: 810, startEncounterIndex: 1, singleEncounterMode: true });
    sim.enemies[0].position = { x: 0, z: 4.5 };

    for (let i = 0; i < 180; i++) sim.stepSimTick(createEmptyInput());

    const occ = sim.partyController.positioning.getAllOccupancy();
    for (const o of occ) {
      expect(o.unitIds.length).toBeLessThanOrEqual(sim.config.maxMeleePerEnemy);
      expect(new Set(o.unitIds).size).toBe(o.unitIds.length);
    }
  });

  it('Regression: AI allies yield to player Leader, keep wide frontline spacing, and Strikers use ghost strikes', () => {
    const sim = new Simulation({ seed: 813, startEncounterIndex: 1, singleEncounterMode: true });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.5 };

    for (let i = 0; i < 60 * 5; i++) sim.stepSimTick(createEmptyInput(0));

    const a1 = sim.units.find((u) => u.id === 'A1')!;
    const a3 = sim.units.find((u) => u.id === 'A3')!;
    const leader = sim.getLeader();
    expect(distVec2(a1.position, a3.position)).toBeGreaterThan(5.0);
    expect(distVec2(a1.position, leader.position)).toBeGreaterThan(3.0);
    expect(sim.events.history.filter((e) => e.type === 'ghost_strike').length).toBeGreaterThan(0);
  });

  it('Regression: Player walking toward an enemy never pushes the enemy backward', () => {
    const sim = new Simulation({ seed: 814, startEncounterIndex: 1, singleEncounterMode: true });
    const enemy = sim.enemies[0];
    enemy.position = { x: 0, z: 3.0 };
    enemy.state = 'Staggered';
    enemy.stateTimer = 5.0;
    const enemyStartZ = enemy.position.z;

    for (let i = 0; i < 120; i++) {
      sim.stepSimTick({ ...createEmptyInput(0), moveLocal: { x: 0, z: -1 } });
    }
    expect(enemy.position.z).toBeCloseTo(enemyStartZ, 3);
    expect(sim.partyController.magiRegion.intrusionCount).toBe(0);
  });
});
