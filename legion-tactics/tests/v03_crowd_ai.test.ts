import { describe, expect, it } from 'vitest';
import { Simulation, createEmptyInput } from '../src/core/Simulation';
import { createDefaultBalance } from '../src/config/balance';
import type { WaveDefinition } from '../src/config/waves';
import { distVec2 } from '../src/core/Math2D';

const SINGLE_NORTH_WAVE_12: WaveDefinition = {
  waveNumber: 1,
  name: 'Single North 12',
  groups: [{ kind: 'small', count: 12, side: 'north', delaySec: 0.2 }],
};

describe('v0.3 Frontline-Directed Crowd AI (T01-T13)', () => {
  it('T01: single-direction 12 smalls against healthy frontline -> 0 unauthorized crossings, 0 flank bypasses, 0 false RingDefense', () => {
    const config = createDefaultBalance();
    const sim = new Simulation({
      seed: 301,
      mode: 'A',
      config,
      waves: [SINGLE_NORTH_WAVE_12],
    });

    for (let t = 0; t < 3600 && !sim.isGameOver; t++) {
      sim.step(createEmptyInput());
    }

    const r = sim.telemetry.getReport(sim.units);
    expect(r.victory).toBe(true);
    expect(r.unauthorizedCrossings).toBe(0);
    expect(r.flankBypasses).toBe(0);
    expect(r.encirclementTransitions).toBe(0);
    expect(r.ringDefenseTimeSec).toBe(0);
  });

  it('T02 & T03: 30 smalls vs 9 capacity -> 0 duplicate reservations, surplus enters Reserve, front-row death refills within 0.5s', () => {
    const config = createDefaultBalance();
    config.crowdAI.breachEnabled = false;
    const sim = new Simulation({ seed: 302, mode: 'A', config, waves: [] });

    // Disable ally auto-attacks temporarily so we control exact death timing
    for (const u of sim.units) u.attackCooldown = 999;

    const grp = sim.groupController.createGroup(
      { x: 0, z: -12 },
      sim.legion.effectiveAnchor,
      sim.frontlineSystem.getSegments(),
    );
    for (let i = 0; i < 30; i++) {
      const col = (i % 6) - 2.5;
      const row = Math.floor(i / 6);
      const e = sim.spawnEnemy('small', { x: col * 1.6, z: 4 - row * 1.8 }, grp.id);
      e.attackCooldown = 999;
    }

    // Step 120 ticks (2s) so front row engages and reserve queues behind
    for (let t = 0; t < 120; t++) sim.step(createEmptyInput());

    const slots = sim.engagementSlots.getSlots();
    const reservedBy = slots.filter((s) => s.reservedByEnemyId !== null).map((s) => s.reservedByEnemyId!);
    // Zero duplicate reservations
    expect(new Set(reservedBy).size).toBe(reservedBy.length);
    expect(sim.engagementSlots.reservationConflicts).toBe(0);

    const engaging = sim.enemies.filter((e) => e.isAlive && e.crowdState === 'Engage');
    const reserves = sim.enemies.filter((e) => e.isAlive && e.crowdState === 'Reserve');
    expect(engaging.length).toBeLessThanOrEqual(9);
    expect(reserves.length).toBeGreaterThanOrEqual(15);

    // Reserve pressure must contribute positively to segments (capped at reserveCap)
    const totalReserveP = sim.frontlineSystem
      .getSegments()
      .reduce((s, seg) => s + seg.reservePressure, 0);
    expect(totalReserveP).toBeGreaterThan(0);

    // T03: Kill 1 engaging front-row enemy and verify fast refill (<= 0.5s)
    const victim = engaging[0];
    victim.hp = 0;
    victim.state = 'dead';
    sim.engagementSlots.releaseEnemySlot(sim.tick, victim.id);

    for (let t = 0; t < 30; t++) sim.step(createEmptyInput());
    expect(sim.engagementSlots.refillTimeSamplesSec.length).toBeGreaterThan(0);
    expect(sim.engagementSlots.refillTimeSamplesSec[0]).toBeLessThanOrEqual(0.5);
  });

  it('T04, T05, T06: local Breach only opens with real passable gap, limits permitted count, and closes without teleporting BehindLine enemies', () => {
    const config = createDefaultBalance();
    config.v04.enabled = false; // v0.3 Breach test (v0.4 MagiRegion abolishes BreachTransit)
    const sim = new Simulation({ seed: 304, mode: 'B', config, waves: [] });
    for (const u of sim.units) u.attackCooldown = 999;

    const grp = sim.groupController.createGroup(
      { x: 0, z: -10 },
      sim.legion.effectiveAnchor,
      sim.frontlineSystem.getSegments(),
    );
    for (let i = 0; i < 12; i++) {
      const e = sim.spawnEnemy('small', { x: ((i % 4) - 1.5) * 1.4, z: 5 - Math.floor(i / 4) * 1.8 }, grp.id);
      e.attackCooldown = 999;
    }

    // T04: Healthy HOLD frontline (no ZOC gap: 6m spacing < 2*4m ZOC) -> 0 breaches even under crowding
    for (let t = 0; t < 90; t++) sim.step(createEmptyInput());
    expect(sim.breachSystem.getActiveBreaches().length).toBe(0);

    // T05: Widen frontline via SPREAD (8.5m spacing > 2*4m ZOC -> passable gap!)
    const spreadInp = createEmptyInput();
    spreadInp.tacticalCommand = 'SPREAD';
    sim.step(spreadInp);
    for (let t = 0; t < 150; t++) sim.step(createEmptyInput());

    expect(sim.breachSystem.totalPermitsIssued).toBeGreaterThan(0);
    for (const b of sim.breachSystem.getActiveBreaches()) {
      expect(b.permittedEnemyIds.size).toBeLessThanOrEqual(config.crowdAI.breachMaxSimultaneous);
    }

    // T06: Relieve front overload & close gap via HOLD -> Breach closes, BehindLine enemies stay behind line (no teleport)
    const holdInp = createEmptyInput();
    holdInp.tacticalCommand = 'HOLD';
    sim.step(holdInp);
    const behindBefore = sim.enemies
      .filter((e) => e.isAlive && e.crowdState === 'BehindLine')
      .map((e) => ({ id: e.id, pos: { ...e.position } }));

    // Clear remaining front-side attackers so the HOLD frontline closes the opening
    for (const e of sim.enemies) {
      if (e.isAlive && e.crowdState !== 'BehindLine') {
        e.hp = 0;
        e.state = 'dead';
        sim.engagementSlots.releaseEnemySlot(sim.tick, e.id);
      }
    }

    for (let t = 0; t < 240; t++) sim.step(createEmptyInput());
    expect(sim.breachSystem.getActiveBreaches().length).toBe(0);

    for (const prev of behindBefore) {
      const cur = sim.enemies.find((e) => e.id === prev.id);
      if (cur && cur.isAlive) {
        expect(cur.crowdState).toBe('BehindLine');
        // No teleportation back outside
        expect(distVec2(cur.position, prev.pos)).toBeLessThan(12);
      }
    }
  });

  it('T07 & T08: ally movement/evade keeps group direction stable; multi-direction reinforcements trigger v0.2 RingDefense', () => {
    const config = createDefaultBalance();
    const sim = new Simulation({ seed: 307, mode: 'D', config, waves: [] });
    for (const u of sim.units) u.attackCooldown = 999; // Keep all 3 directional groups alive for encirclement test
    const grpN = sim.groupController.createGroup(
      { x: 0, z: -16 },
      sim.legion.effectiveAnchor,
      sim.frontlineSystem.getSegments(),
    );
    const initDir = { ...grpN.approachDir };
    for (let i = 0; i < 6; i++) {
      const e = sim.spawnEnemy('small', { x: (i - 2.5) * 1.5, z: 2 }, grpN.id);
      e.attackCooldown = 999;
    }

    // Perform squad evade & slight lateral movement -> approach direction must NOT thrash
    const ev = createEmptyInput();
    ev.move = { x: 1, z: 0 };
    ev.evadePressed = true;
    sim.step(ev);
    for (let t = 0; t < 60; t++) sim.step(createEmptyInput());

    const dot = grpN.approachDir.x * initDir.x + grpN.approachDir.z * initDir.z;
    expect(dot).toBeGreaterThan(0.9); // Did not flip every tick

    // T08: Spawn independent reinforcement groups from South-East & South-West -> triggers v0.2 RingDefense!
    const center = sim.legion.effectiveAnchor;
    const grpSE = sim.groupController.createGroup({ x: center.x + 11, z: center.z + 6 }, center, sim.frontlineSystem.getSegments());
    const grpSW = sim.groupController.createGroup({ x: center.x - 11, z: center.z + 7 }, center, sim.frontlineSystem.getSegments());
    for (let i = 0; i < 3; i++) {
      sim.spawnEnemy('medium', { x: center.x + 8, z: center.z + 5 + i }, grpSE.id).attackCooldown = 999;
      sim.spawnEnemy('medium', { x: center.x - 8, z: center.z + 5 + i }, grpSW.id).attackCooldown = 999;
    }

    for (let t = 0; t < 90; t++) sim.step(createEmptyInput());
    expect(sim.groupController.getGroups().length).toBeGreaterThanOrEqual(3);
    expect(sim.legion.isRingDefenseActive).toBe(true);
  });

  it('T09, T10, T11: pressure has zero double-counting, far enemies contribute 0, no NaN or slot leaks on death/edge', () => {
    const config = createDefaultBalance();
    const sim = new Simulation({ seed: 309, mode: 'A', config, waves: [] });
    for (const u of sim.units) u.attackCooldown = 999;

    // Spawn 1 far enemy (25m away) -> must contribute 0 pressure
    const farEnemy = sim.spawnEnemy('medium', { x: 0, z: -26 });
    farEnemy.attackCooldown = 999;
    sim.step(createEmptyInput());

    const totalP = sim.frontlineSystem
      .getSegments()
      .reduce((s, seg) => s + seg.totalPressure, 0);
    expect(totalP).toBe(0);

    // Spawn 2 mediums + 1 large boss and verify no NaN and clean slot release on death
    const m1 = sim.spawnEnemy('medium', { x: -2, z: 6 });
    const m2 = sim.spawnEnemy('medium', { x: 2, z: 6 });
    const boss = sim.spawnEnemy('large', { x: 0, z: -5 });
    for (let t = 0; t < 60; t++) sim.step(createEmptyInput());

    for (const e of sim.enemies) {
      expect(Number.isNaN(e.position.x)).toBe(false);
      expect(Number.isNaN(e.position.z)).toBe(false);
    }

    // Kill all enemies -> zero remaining slot reservations (zero leaks)
    for (const e of [farEnemy, m1, m2, boss]) {
      e.hp = 0;
      e.state = 'dead';
      sim.engagementSlots.releaseEnemySlot(sim.tick, e.id);
    }
    sim.step(createEmptyInput());
    const remainingReserved = sim.engagementSlots
      .getSlots()
      .filter((s) => s.reservedByEnemyId !== null).length;
    expect(remainingReserved).toBe(0);
  });

  it('T12: compares v0.2 legacy AI vs v0.3 Crowd AI across 10 seeds on single-direction wave', () => {
    let v02RingTime = 0;
    let v03RingTime = 0;
    let v03UnauthCross = 0;

    for (let i = 0; i < 10; i++) {
      const seed = 5000 + i;

      const cfgOld = createDefaultBalance();
      cfgOld.crowdAI.enabled = false;
      const simOld = new Simulation({ seed, mode: 'A', config: cfgOld, waves: [SINGLE_NORTH_WAVE_12] });
      for (let t = 0; t < 2400 && !simOld.isGameOver; t++) simOld.step(createEmptyInput());
      v02RingTime += simOld.telemetry.ringDefenseTimeSec;

      const cfgNew = createDefaultBalance();
      cfgNew.crowdAI.enabled = true;
      const simNew = new Simulation({ seed, mode: 'A', config: cfgNew, waves: [SINGLE_NORTH_WAVE_12] });
      for (let t = 0; t < 2400 && !simNew.isGameOver; t++) simNew.step(createEmptyInput());
      v03RingTime += simNew.telemetry.ringDefenseTimeSec;
      v03UnauthCross += simNew.telemetry.unauthorizedCrossings;
    }

    expect(v03UnauthCross).toBe(0);
    // Single-direction wave must not trigger unintended RingDefense in v0.3
    expect(v03RingTime).toBeLessThanOrEqual(v02RingTime * 0.2);
  });
});
