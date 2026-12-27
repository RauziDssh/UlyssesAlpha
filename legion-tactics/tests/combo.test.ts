import { describe, expect, it } from 'vitest';
import { Simulation, createEmptyInput } from '../src/core/Simulation';
import { createDefaultBalance } from '../src/config/balance';

describe('Legion Combo System', () => {
  it('chains 5+ distinct Lilies actively without any enemy telegraph and forbids consecutive repeats', () => {
    const config = createDefaultBalance();
    config.v04.enabled = false; // Test Legion Combo directly in tactical context
    const sim = new Simulation({ seed: 11, mode: 'C', config, waves: [] });

    // Spawn a sturdy target right in front of frontline (no enemy telegraph needed!)
    const boss = sim.spawnEnemy('large', { x: 0, z: 7.2 });
    boss.attackCooldown = 999; // Guarantee zero enemy telegraphs

    const sequence: string[] = [];
    sim.events.subscribe((ev) => {
      if (ev.type === 'combo_started') {
        sequence.push(ev.unitId);
      }
    });

    // Press combo every 0.3s (18 ticks, > 0.25s min interval)
    for (let t = 0; t < 180; t++) {
      const input = createEmptyInput();
      input.aimWorldPos = { x: boss.position.x, z: boss.position.z };
      if (t % 18 === 2) {
        input.comboPressed = true;
      }
      sim.step(input);
    }

    // Must have started combo with no enemy telegraphs
    expect(sequence.length).toBeGreaterThanOrEqual(5);
    // At least 5 distinct Lilies participated
    expect(new Set(sequence).size).toBeGreaterThanOrEqual(5);
    // Never the same Lily twice in a row
    for (let i = 1; i < sequence.length; i++) {
      expect(sequence[i]).not.toBe(sequence[i - 1]);
    }
  });

  it('respects min input interval, input buffer expiration, and reports misfire on no target', () => {
    const config = createDefaultBalance();
    config.v04.enabled = false;
    const sim = new Simulation({ seed: 22, mode: 'C', config, waves: [] });

    const misfires: string[] = [];
    sim.events.subscribe((ev) => {
      if (ev.type === 'combo_misfire') misfires.push(ev.reason);
    });

    // Press combo with no enemies -> misfire 'no_target'
    const inp = createEmptyInput();
    inp.aimWorldPos = { x: 0, z: 0 };
    inp.comboPressed = true;
    sim.step(inp);
    expect(misfires).toContain('no_target');

    // Spawn enemy and verify buffer fires once min interval passes
    const e = sim.spawnEnemy('medium', { x: 0, z: 8 });
    const started: string[] = [];
    sim.events.subscribe((ev) => {
      if (ev.type === 'combo_started') started.push(ev.unitId);
    });

    // Step 20 ticks to clear minInterval from misfire
    for (let t = 0; t < 20; t++) {
      const i = createEmptyInput();
      i.aimWorldPos = { ...e.position };
      sim.step(i);
    }

    // Fire 1st combo
    const i1 = createEmptyInput();
    i1.aimWorldPos = { ...e.position };
    i1.comboPressed = true;
    sim.step(i1);
    expect(started.length).toBe(1);

    // Immediately press again 5 ticks later -> buffered (should not fire yet, fires at tick +15)
    for (let t = 0; t < 5; t++) {
      const i = createEmptyInput();
      i.aimWorldPos = { ...e.position };
      sim.step(i);
    }
    const i2 = createEmptyInput();
    i2.aimWorldPos = { ...e.position };
    i2.comboPressed = true;
    sim.step(i2);
    expect(started.length).toBe(1); // Still buffered

    // Wait 12 more ticks -> buffer consumed and 2nd combo fires!
    for (let t = 0; t < 12; t++) {
      const i = createEmptyInput();
      i.aimWorldPos = { ...e.position };
      sim.step(i);
    }
    expect(started.length).toBe(2);
  });

  it('prevents double damage when canceling windup AutoAttack into ComboAttack and handles target death cleanly', () => {
    const sim = new Simulation({ seed: 33, mode: 'C', waves: [] });
    const e = sim.spawnEnemy('small', { x: 0, z: 8.5 });
    e.hp = 500;

    // Advance until at least one unit enters AutoAttack windup
    let canceledUnitId: string | null = null;
    for (let t = 0; t < 120; t++) {
      const windupUnit = sim.units.find((u) => u.state === 'AutoAttack' && u.attackPhase === 'windup');
      const inp = createEmptyInput();
      inp.aimWorldPos = { ...e.position };
      if (windupUnit && !canceledUnitId) {
        canceledUnitId = windupUnit.id;
        inp.comboPressed = true;
      }
      sim.step(inp);
      if (canceledUnitId) break;
    }

    // Kill target mid-flight and step forward; ensure no errors and no double hit on same attackId
    const seenAttackIds = new Set<number>();
    let duplicateHit = false;
    sim.events.subscribe((ev) => {
      if (ev.type === 'attack_hit') {
        if (seenAttackIds.has(ev.attackId)) duplicateHit = true;
        seenAttackIds.add(ev.attackId);
      }
    });

    e.hp = 0;
    e.state = 'dead';
    for (let t = 0; t < 30; t++) {
      sim.step(createEmptyInput());
    }
    expect(duplicateHit).toBe(false);
  });

  it('launches a melee combo ghost without moving physical body out of slot and fades body while ghost is active', () => {
    const config = createDefaultBalance();
    config.v04.enabled = false;
    const sim = new Simulation({ seed: 44, mode: 'C', config, waves: [] });
    const s2 = sim.units.find((u) => u.id === 'S2')!;
    s2.attackCooldown = 10;
    for (const u of sim.units) {
      if (u.id !== 'S2') u.comboRecovery = 10;
    }
    const target = sim.spawnEnemy('large', { x: s2.slot.x, z: s2.slot.z - 6.0 });
    target.attackCooldown = 999;
    target.state = 'stagger';
    target.staggerTimer = 5.0;

    const startPos = { x: s2.position.x, z: s2.position.z };
    const hpBefore = target.hp;

    const inp = createEmptyInput();
    inp.aimWorldPos = { ...target.position };
    inp.comboPressed = true;
    sim.step(inp);

    expect(s2.state).toBe('ComboAttack');
    // Ghost is active (main body rendered translucent) while physical position stays at slot
    expect(s2.comboGhostTimer).toBeGreaterThan(0);
    expect(Math.hypot(s2.position.x - startPos.x, s2.position.z - startPos.z)).toBeLessThan(0.2);

    // Advance 45 ticks (~0.75s): ghost finishes strike & return, damage lands, unit returns to Hold
    for (let t = 0; t < 45; t++) {
      sim.step(createEmptyInput());
    }

    expect(target.hp).toBeLessThan(hpBefore);
    expect(s2.comboGhostTimer).toBe(0);
    expect(s2.state).toBe('Hold');
    expect(Math.hypot(s2.position.x - s2.slot.x, s2.position.z - s2.slot.z)).toBeLessThan(0.8);
  });
});
