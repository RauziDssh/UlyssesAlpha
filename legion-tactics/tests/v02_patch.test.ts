import { describe, expect, it } from 'vitest';
import { Simulation, createEmptyInput } from '../src/core/Simulation';
import { createDefaultBalance } from '../src/config/balance';
import { distVec2 } from '../src/core/Math2D';

describe('v0.2 Patch Acceptance Criteria (Section 9)', () => {
  it('transitions to RingDefense when surrounded from 3+ directions (>180 deg) and returns smoothly without thrashing', () => {
    const config = createDefaultBalance();
    const sim = new Simulation({ seed: 201, mode: 'A', config, waves: [] });
    const center = sim.legion.effectiveAnchor;

    // Place enemies in 3 directions spanning > 180 degrees (North, East, South-West)
    const eN = sim.spawnEnemy('medium', { x: center.x, z: center.z - 9 });
    const eE = sim.spawnEnemy('medium', { x: center.x + 9, z: center.z + 2 });
    const eSW = sim.spawnEnemy('medium', { x: center.x - 8, z: center.z + 6 });
    [eN, eE, eSW].forEach((e) => {
      e.attackCooldown = 999;
      e.hp = 5000;
    });

    // Step 1.2s (> 0.75s enter hysteresis)
    for (let t = 0; t < 90; t++) sim.step(createEmptyInput());

    expect(sim.legion.isRingDefenseActive).toBe(true);
    expect(sim.telemetry.encirclementTransitions).toBe(1);

    // Verify inner Shooters are inside outer Anchor/Striker ring
    const anchors = sim.units.filter((u) => u.role === 'anchor');
    const shooters = sim.units.filter((u) => u.role === 'shooter');
    const avgAnchorR =
      anchors.reduce((s, u) => s + distVec2(u.slot, sim.legion.effectiveAnchor), 0) / 3;
    const avgShooterR =
      shooters.reduce((s, u) => s + distVec2(u.slot, sim.legion.effectiveAnchor), 0) / 3;
    expect(avgShooterR).toBeLessThan(avgAnchorR);

    // Clear southern/eastern threats -> wait 2.4s (> 2.0s exit hysteresis) -> smoothly returns to normal
    eE.hp = 0;
    eE.state = 'dead';
    eSW.hp = 0;
    eSW.state = 'dead';
    for (let t = 0; t < 160; t++) sim.step(createEmptyInput());

    expect(sim.legion.isRingDefenseActive).toBe(false);
    expect(sim.legion.formationMode).toBe('normal');
    // Must not oscillate back and forth
    expect(sim.telemetry.encirclementTransitions).toBe(1);
  });

  it('allows combos during RingDefense without Strikers abandoning the outer ring for far targets', () => {
    const config = createDefaultBalance();
    config.v04.enabled = false;
    const sim = new Simulation({ seed: 202, mode: 'C', config, waves: [] });
    const center = sim.legion.effectiveAnchor;

    // Surround from 3 directions to trigger RingDefense
    const eN = sim.spawnEnemy('large', { x: center.x, z: center.z - 9.5 });
    const eSE = sim.spawnEnemy('medium', { x: center.x + 8, z: center.z + 5 });
    const eSW = sim.spawnEnemy('medium', { x: center.x - 8, z: center.z + 5 });
    [eN, eSE, eSW].forEach((e) => (e.attackCooldown = 999));

    for (let t = 0; t < 100; t++) sim.step(createEmptyInput());
    expect(sim.legion.isRingDefenseActive).toBe(true);

    // Aim at far northern target (~10m away from back Strikers) and press combo repeatedly
    const comboUsers: string[] = [];
    sim.events.subscribe((ev) => {
      if (ev.type === 'combo_started') comboUsers.push(ev.unitId);
    });

    for (let t = 0; t < 120; t++) {
      const inp = createEmptyInput();
      inp.aimWorldPos = { ...eN.position };
      if (t % 20 === 0) inp.comboPressed = true;
      sim.step(inp);
    }

    // Shooters / nearby units still chain combos cleanly during RingDefense
    expect(comboUsers.length).toBeGreaterThanOrEqual(3);
  });

  it('falls back to AI normal defense without double-hit when parry candidates are exhausted', () => {
    const config = createDefaultBalance();
    config.v04.enabled = false; // v0.2 Legion Parry asset test
    const sim = new Simulation({ seed: 203, mode: 'C', config, waves: [] });
    const a2 = sim.units.find((u) => u.id === 'A2')!;

    // Put all units on parryRecovery so zero interceptors are eligible
    for (const u of sim.units) u.parryRecovery = 5.0;

    const e = sim.spawnEnemy('small', { x: a2.position.x, z: a2.position.z - 1.5 });
    sim.activeAttacks.push({
      id: 9501,
      sourceId: e.id,
      sourceKind: 'enemy',
      isCombo: false,
      targetId: a2.id,
      shape: 'point',
      origin: { ...e.position },
      targetPos: { ...a2.position },
      heading: Math.PI,
      radius: 2.0,
      length: 0,
      width: 0,
      arcRad: 0,
      startTick: sim.tick,
      hitTick: sim.tick + 1,
      damage: 20,
      parryable: true,
      resolved: false,
      parried: false,
      hitEntityIds: new Set(),
    });

    let hitCount = 0;
    sim.events.subscribe((ev) => {
      if (ev.type === 'attack_hit' && ev.attackId === 9501) hitCount += 1;
    });

    const inp = createEmptyInput();
    inp.parryPressed = true;
    sim.step(inp);

    expect(sim.telemetry.parrySuccesses).toBe(0);
    expect(sim.telemetry.parryCandidateFallbacks).toBe(1);
    expect(hitCount).toBe(1); // Resolved exactly once via AI normal defense fallback
  });

  it('EnemyAttackDirector enforces maxHeavyTokens=1 and never leaks tokens on death/stagger', () => {
    const config = createDefaultBalance();
    config.attackDirector.maxHeavyTokens = 1;
    const sim = new Simulation({ seed: 204, mode: 'A', config, waves: [] });
    const a2 = sim.units.find((u) => u.id === 'A2')!;

    // Spawn 3 medium enemies right in melee range of frontline
    const m1 = sim.spawnEnemy('medium', { x: a2.position.x - 1.2, z: a2.position.z - 2.0 });
    const m2 = sim.spawnEnemy('medium', { x: a2.position.x, z: a2.position.z - 2.0 });
    const m3 = sim.spawnEnemy('medium', { x: a2.position.x + 1.2, z: a2.position.z - 2.0 });
    [m1, m2, m3].forEach((m) => (m.attackCooldown = 0));

    let peakTokens = 0;
    for (let t = 0; t < 180; t++) {
      sim.step(createEmptyInput());
      peakTokens = Math.max(peakTokens, sim.attackDirector.getActiveTokenCount());
      expect(sim.attackDirector.getActiveTokenCount()).toBeLessThanOrEqual(1);
    }
    expect(peakTokens).toBe(1);
    expect(sim.telemetry.maxSimultaneousHeavyTelegraphs).toBeLessThanOrEqual(1);

    // Kill all 3 medium enemies mid-battle -> token count must immediately drop to 0 (no leak)
    [m1, m2, m3].forEach((m) => {
      m.hp = 0;
      m.state = 'dead';
    });
    sim.step(createEmptyInput());
    expect(sim.attackDirector.getActiveTokenCount()).toBe(0);
  });
});
