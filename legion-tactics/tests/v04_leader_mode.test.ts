import { describe, expect, it } from 'vitest';
import { Simulation, createEmptyInput } from '../src/core/Simulation';
import { createDefaultBalance } from '../src/config/balance';
import { distVec2 } from '../src/core/Math2D';
import { CameraController } from '../src/rendering/CameraController';

describe('v0.4 Fixed Leader Action & Tactical Mode (T01-T16)', () => {
  it('T01, T02, T03, T04: fixed Leader A2 direct control, hold-only Tactical switch, edge-gating, and state continuity', () => {
    const sim = new Simulation({ seed: 401, mode: 'D', waves: [] });
    const leader = sim.getLeader()!;
    expect(leader.id).toBe('A2');
    expect(sim.legion.combatMode).toBe('LeaderCombat');

    // T01: Move Leader directly without pressing Shift/L2
    const startZ = leader.position.z;
    for (let t = 0; t < 20; t++) {
      const inp = createEmptyInput();
      inp.move = { x: 0, z: -1 };
      sim.step(inp);
    }
    expect(leader.position.z).toBeLessThan(startZ - 0.8);

    // T02, T03, T04: Switch to LegionTactical with simultaneous comboPressed -> gated on switch tick, HP/CD preserved
    leader.hp = 150;
    leader.leaderEvadeCooldown = 0.5;
    const target = sim.spawnEnemy('medium', { x: 0, z: 2 });
    target.attackCooldown = 999;

    const switchInp = createEmptyInput();
    switchInp.tacticalHeld = true;
    switchInp.aimWorldPos = { ...target.position };
    switchInp.comboPressed = true; // Must be gated on mode-switch tick (T03)
    sim.step(switchInp);

    expect(sim.legion.combatMode).toBe('LegionTactical');
    expect(sim.telemetry.comboInputs).toBe(0); // No double/misfire on switch tick
    expect(leader.hp).toBe(150); // State preserved (T04)
    expect(leader.leaderEvadeCooldown).toBeGreaterThan(0.4);

    // Release Shift/L2 -> immediately returns to LeaderCombat with same Leader A2
    const releaseInp = createEmptyInput();
    releaseInp.tacticalHeld = false;
    sim.step(releaseInp);
    expect(sim.legion.combatMode).toBe('LeaderCombat');
    expect(sim.getLeader()!.id).toBe('A2');
  });

  it('T05 & T06: elastic companion formation catches up within 2s after 10m Leader move; personal evade does not force squad evade', () => {
    const sim = new Simulation({ seed: 405, mode: 'D', waves: [] });
    const leader = sim.getLeader()!;

    // T06: Personal evade moves only Leader (no forced squad evade)
    const evadeInp = createEmptyInput();
    evadeInp.move = { x: 1, z: 0 };
    evadeInp.evadePressed = true;
    sim.step(evadeInp);
    expect(leader.state).toBe('Evade');
    expect(sim.legion.isSquadEvading).toBe(false);
    expect(sim.units.filter((u) => u.state === 'Evade').length).toBe(1);

    // Finish evade
    for (let t = 0; t < 30; t++) sim.step(createEmptyInput());

    // T05: Move Leader ~10m North (3.5 m/s * 3.0s = 10.5m), then stop for 2.0s (120 ticks)
    for (let t = 0; t < 180; t++) {
      const inp = createEmptyInput();
      inp.move = { x: 0, z: -1 };
      sim.step(inp);
    }
    for (let t = 0; t < 120; t++) {
      sim.step(createEmptyInput());
    }

    // All companions within 1.5m of their formation slot
    for (const u of sim.units) {
      if (u.id === leader.id) continue;
      expect(distVec2(u.position, u.slot)).toBeLessThan(1.5);
    }
  });

  it('T07: personal parry succeeds ONLY on attacks hitting Leader and never negates attacks aimed at other allies', () => {
    const sim = new Simulation({ seed: 407, mode: 'D', waves: [] });
    const leader = sim.getLeader()!;
    const a1 = sim.units.find((u) => u.id === 'A1')!;

    const e1 = sim.spawnEnemy('small', { x: a1.position.x, z: a1.position.z - 2.0 });
    const e2 = sim.spawnEnemy('small', { x: leader.position.x, z: leader.position.z - 2.0 });

    // Attack 1 targets A1 (NOT Leader); Attack 2 targets Leader A2
    sim.activeAttacks.push(
      {
        id: 9701,
        sourceId: e1.id,
        sourceKind: 'enemy',
        isCombo: false,
        targetId: a1.id,
        shape: 'point',
        origin: { ...e1.position },
        targetPos: { ...a1.position },
        heading: Math.PI,
        radius: 2.0,
        length: 0,
        width: 0,
        arcRad: 0,
        startTick: sim.tick,
        hitTick: sim.tick + 4,
        damage: 20,
        parryable: true,
        resolved: false,
        parried: false,
        hitEntityIds: new Set(),
      },
      {
        id: 9702,
        sourceId: e2.id,
        sourceKind: 'enemy',
        isCombo: false,
        targetId: leader.id,
        shape: 'point',
        origin: { ...e2.position },
        targetPos: { ...leader.position },
        heading: Math.PI,
        radius: 2.0,
        length: 0,
        width: 0,
        arcRad: 0,
        startTick: sim.tick,
        hitTick: sim.tick + 5,
        damage: 20,
        parryable: true,
        resolved: false,
        parried: false,
        hitEntityIds: new Set(),
      },
    );

    const parriedIds: number[] = [];
    sim.events.subscribe((ev) => {
      if (ev.type === 'parry_success') parriedIds.push(ev.attackId);
    });

    const inp = createEmptyInput();
    inp.parryPressed = true;
    sim.step(inp);

    // ONLY Leader's attack (9702) is parried; A1's attack (9701) is untouched!
    expect(parriedIds).toEqual([9702]);
    const atk1 = sim.activeAttacks.find((a) => a.id === 9701);
    expect(atk1).toBeDefined();
    expect(atk1!.parried).toBe(false);
  });

  it('T08, T09, T10, T16: MagiRegion enforces 0 enemy intrusions across small/medium/large, dynamic advance, overload, while attacks still reach inside', () => {
    const sim = new Simulation({ seed: 408, mode: 'D', waves: [] });
    const center = sim.legion.effectiveAnchor;

    // Attempt to spawn small, medium, and large directly inside the MagiRegion -> enforced outside!
    const s = sim.spawnEnemy('small', { x: center.x, z: center.z });
    const m = sim.spawnEnemy('medium', { x: center.x + 1, z: center.z });
    const l = sim.spawnEnemy('large', { x: center.x - 1, z: center.z });
    expect(sim.magiRegion.isEnemyIntruding(s.position, s.radius)).toBe(false);
    expect(sim.magiRegion.isEnemyIntruding(m.position, m.radius)).toBe(false);
    expect(sim.magiRegion.isEnemyIntruding(l.position, l.radius)).toBe(false);

    // T09: Advance Leader forward into enemies + T10 overload -> 0 intrusions, no teleportation
    for (let t = 0; t < 120; t++) {
      const inp = createEmptyInput();
      inp.move = { x: 0, z: -1 };
      sim.step(inp);
    }
    expect(sim.magiRegion.intrusionCount).toBe(0);
    expect(sim.breachSystem.getActiveBreaches().length).toBe(0);

    // T16: Enemy outside MagiRegion can still damage allies inside via melee/AoE attack (formation is not invincible!)
    const leader = sim.getLeader()!;
    const hpBefore = leader.hp;
    sim.activeAttacks.push({
      id: 9801,
      sourceId: m.id,
      sourceKind: 'enemy',
      isCombo: false,
      targetId: leader.id,
      shape: 'circle',
      origin: { ...m.position },
      targetPos: { ...leader.position },
      heading: Math.PI,
      radius: 3.0,
      length: 0,
      width: 0,
      arcRad: 0,
      startTick: sim.tick,
      hitTick: sim.tick + 1,
      damage: 35,
      parryable: true,
      resolved: false,
      parried: false,
      hitEntityIds: new Set(),
    });
    sim.step(createEmptyInput());
    expect(leader.hp).toBeLessThan(hpBefore);
  });

  it('T12 & T13: Tactical mode supports 5+ Lily Legion Combo and Squad Directional Evade', () => {
    const sim = new Simulation({ seed: 412, mode: 'D', waves: [] });
    const boss = sim.spawnEnemy('large', { x: 0, z: 5.5 });
    boss.attackCooldown = 999;

    const participants = new Set<string>();
    sim.events.subscribe((ev) => {
      if (ev.type === 'combo_started') participants.add(ev.unitId);
    });

    // Hold tactical mode (tacticalHeld=true) and chain combos
    for (let t = 0; t < 180; t++) {
      const inp = createEmptyInput();
      inp.tacticalHeld = true;
      inp.aimWorldPos = { ...boss.position };
      if (t > 2 && t % 18 === 0) inp.comboPressed = true;
      sim.step(inp);
    }
    expect(participants.size).toBeGreaterThanOrEqual(5);

    // T13: Squad Directional Evade in Tactical mode
    const anchorXBefore = sim.legion.effectiveAnchor.x;
    const ev = createEmptyInput();
    ev.tacticalHeld = true;
    ev.move = { x: 1, z: 0 };
    ev.evadePressed = true;
    sim.step(ev);
    expect(sim.legion.isSquadEvading).toBe(true);
    for (let t = 0; t < 30; t++) {
      const hold = createEmptyInput();
      hold.tacticalHeld = true;
      sim.step(hold);
    }
    expect(sim.legion.effectiveAnchor.x).toBeGreaterThan(anchorXBefore + 2.0);
  });

  it('T14 & T15: Camera interpolates smoothly without jumps on rapid toggles; RingDefense keeps Leader control & zero intrusion', () => {
    const config = createDefaultBalance();
    const cam = new CameraController(16 / 9);
    cam.rotateYaw(0.7);
    const yawBefore = cam.getYaw();

    // Toggle LeaderCombat -> LegionTactical mid-transition -> back to LeaderCombat
    cam.updateDualMode('LegionTactical', { x: 0, z: 10 }, { x: 0, z: 14 }, config, 0.15);
    const midBlend = cam.getModeBlend();
    expect(midBlend).toBeGreaterThan(0.3);
    expect(midBlend).toBeLessThan(0.7);
    expect(cam.getYaw()).toBeCloseTo(yawBefore, 5); // Preserves horizontal yaw!

    cam.updateDualMode('LeaderCombat', { x: 0, z: 10 }, { x: 0, z: 14 }, config, 0.15);
    expect(cam.getModeBlend()).toBeLessThan(midBlend); // Smooth reverse without jump!

    // T15: Multi-direction reinforcements -> RingDefense activates while Leader stays directly controllable & 0 intrusions
    const sim = new Simulation({ seed: 415, mode: 'D', config, waves: [] });
    for (const u of sim.units) u.attackCooldown = 999;
    const c = sim.legion.effectiveAnchor;
    sim.spawnEnemy('medium', { x: c.x, z: c.z - 10 }).attackCooldown = 999;
    sim.spawnEnemy('medium', { x: c.x + 10, z: c.z + 6 }).attackCooldown = 999;
    sim.spawnEnemy('medium', { x: c.x - 10, z: c.z + 6 }).attackCooldown = 999;

    for (let t = 0; t < 90; t++) sim.step(createEmptyInput());
    expect(sim.legion.isRingDefenseActive).toBe(true);
    expect(sim.legion.combatMode).toBe('LeaderCombat');
    expect(sim.magiRegion.intrusionCount).toBe(0);
  });
});
