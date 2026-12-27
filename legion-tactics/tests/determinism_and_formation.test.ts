import { describe, expect, it } from 'vitest';
import { Simulation, createEmptyInput } from '../src/core/Simulation';
import { createDefaultBalance } from '../src/config/balance';
import { FrontlineSystem } from '../src/legion/FrontlineSystem';
import { distVec2 } from '../src/core/Math2D';

describe('Determinism, Formation & Frontline ZOC', () => {
  it('produces identical combat results for identical seed and inputs', () => {
    const runSim = () => {
      const sim = new Simulation({ seed: 4242, mode: 'D' });
      for (let t = 0; t < 600; t++) {
        const input = createEmptyInput();
        if (t === 60) input.tacticalCommand = 'FLANK';
        if (t === 180) input.tacticalCommand = 'PUSH';
        if (t >= 120 && t < 180) input.move = { x: 0.4, z: -0.6 };
        if (t % 30 === 0 && sim.enemies.some((e) => e.isAlive)) {
          const target = sim.enemies.find((e) => e.isAlive)!;
          input.aimWorldPos = { ...target.position };
          input.comboPressed = true;
        }
        sim.step(input);
      }
      return {
        report: sim.telemetry.getReport(sim.units),
        positions: sim.units.map((u) => ({ id: u.id, x: u.position.x, z: u.position.z, hp: u.hp })),
      };
    };

    const a = runSim();
    const b = runSim();
    expect(a.report).toEqual(b.report);
    expect(a.positions).toEqual(b.positions);
  });

  it('spawns 9 units in 3/3/3 roles and keeps shooters behind frontline', () => {
    const sim = new Simulation({ seed: 100, mode: 'B' });
    expect(sim.units.length).toBe(9);
    expect(sim.units.filter((u) => u.role === 'anchor').length).toBe(3);
    expect(sim.units.filter((u) => u.role === 'striker').length).toBe(3);
    expect(sim.units.filter((u) => u.role === 'shooter').length).toBe(3);

    // Move forward aggressively with PUSH
    for (let t = 0; t < 180; t++) {
      const input = createEmptyInput();
      if (t === 1) input.tacticalCommand = 'PUSH';
      input.move = { x: 0, z: -1 };
      sim.step(input);
    }

    const avgAnchorZ =
      sim.units.filter((u) => u.role === 'anchor').reduce((s, u) => s + u.position.z, 0) / 3;
    const shooters = sim.units.filter((u) => u.role === 'shooter');
    for (const r of shooters) {
      // North is -Z, so shooters being behind frontline means slot.z > avgAnchorZ
      expect(r.slot.z).toBeGreaterThan(avgAnchorZ);
    }
  });

  it('prevents duplicate ZOC binding and respects small bind capacity overflow', () => {
    const config = createDefaultBalance();
    const sim = new Simulation({ seed: 1, mode: 'A', config, waves: [] });
    // Position 5 small enemies directly on A2 (capacity 3)
    const a2 = sim.units.find((u) => u.id === 'A2')!;
    for (let i = 0; i < 5; i++) {
      sim.spawnEnemy('small', { x: a2.position.x + (i - 2) * 0.2, z: a2.position.z - 1.2 });
    }

    sim.step(createEmptyInput());

    // Check no enemy is bound by more than one anchor
    const boundIds = sim.units
      .filter((u) => u.role === 'anchor')
      .flatMap((a) => a.boundEnemyIds);
    expect(new Set(boundIds).size).toBe(boundIds.length);

    // A2 binds at most 3 smalls; overflow enemies remain unbound
    expect(a2.boundEnemyIds.length).toBeLessThanOrEqual(config.zoc.smallBindCapacity);
    const unbound = sim.enemies.filter((e) => e.isAlive && e.binderId === null);
    expect(unbound.length).toBeGreaterThanOrEqual(2);
  });

  it('applies pressure thresholds and 0.1 hysteresis cleanly', () => {
    const config = createDefaultBalance();
    const fl = new FrontlineSystem();

    // Rising transitions
    expect(fl.evaluateFrontlineStatus('stable', 0.79, config)).toBe('stable');
    expect(fl.evaluateFrontlineStatus('stable', 0.8, config)).toBe('contested');
    expect(fl.evaluateFrontlineStatus('contested', 1.05, config)).toBe('retreat');
    expect(fl.evaluateFrontlineStatus('retreat', 1.4, config)).toBe('breached');

    // Hysteresis prevents immediate drop at boundary
    expect(fl.evaluateFrontlineStatus('contested', 0.75, config)).toBe('contested');
    expect(fl.evaluateFrontlineStatus('contested', 0.69, config)).toBe('stable');
    expect(fl.evaluateFrontlineStatus('breached', 1.35, config)).toBe('breached');
    expect(fl.evaluateFrontlineStatus('breached', 1.25, config)).toBe('retreat');
  });

  it('deforms frontline locally on high pressure and recovers once pressure clears', () => {
    const config = createDefaultBalance();
    const sim = new Simulation({ seed: 7, mode: 'A', config, waves: [] });
    const a2 = sim.units.find((u) => u.id === 'A2')!;

    // Spawn 2 medium enemies (200 pressure > 100 defense -> rho >= 1.4)
    const m1 = sim.spawnEnemy('medium', { x: a2.position.x - 0.5, z: a2.position.z - 1.5 });
    const m2 = sim.spawnEnemy('medium', { x: a2.position.x + 0.5, z: a2.position.z - 1.5 });

    for (let t = 0; t < 90; t++) {
      sim.step(createEmptyInput());
    }
    const retreatedDist = distVec2(a2.retreatOffset, { x: 0, z: 0 });
    expect(retreatedDist).toBeGreaterThan(0.2);

    // Clear enemies and verify retreat offset recovers
    m1.hp = 0;
    m1.state = 'dead';
    m2.hp = 0;
    m2.state = 'dead';
    for (let t = 0; t < 180; t++) {
      sim.step(createEmptyInput());
    }
    const recoveredDist = distVec2(a2.retreatOffset, { x: 0, z: 0 });
    expect(recoveredDist).toBeLessThan(retreatedDist);
  });
});
