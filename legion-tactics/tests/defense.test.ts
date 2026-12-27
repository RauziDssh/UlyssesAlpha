import { describe, expect, it } from 'vitest';
import { Simulation, createEmptyInput } from '../src/core/Simulation';
import { createDefaultBalance } from '../src/config/balance';

describe('v0.2 Legion Parry, Squad Evade & Autonomous Defense', () => {
  it('handles simultaneous attacks with distinct interceptors without selecting individual Lilies', () => {
    const config = createDefaultBalance();
    config.v04.enabled = false; // v0.2 Legion Parry asset test (disabled in v0.4 default)
    const sim = new Simulation({ seed: 50, mode: 'C', config, waves: [] });
    const a2 = sim.units.find((u) => u.id === 'A2')!;

    const e1 = sim.spawnEnemy('small', { x: a2.position.x - 1.0, z: a2.position.z - 1.5 });
    const e2 = sim.spawnEnemy('small', { x: a2.position.x + 1.0, z: a2.position.z - 1.5 });

    sim.activeAttacks.push(
      {
        id: 9001,
        sourceId: e1.id,
        sourceKind: 'enemy',
        isCombo: false,
        targetId: a2.id,
        shape: 'point',
        origin: { ...e1.position },
        targetPos: { ...a2.position },
        heading: Math.PI,
        radius: 2.0,
        length: 0,
        width: 0,
        arcRad: 0,
        startTick: sim.tick,
        hitTick: sim.tick + 6,
        damage: 25,
        parryable: true,
        resolved: false,
        parried: false,
        hitEntityIds: new Set(),
      },
      {
        id: 9002,
        sourceId: e2.id,
        sourceKind: 'enemy',
        isCombo: false,
        targetId: a2.id,
        shape: 'point',
        origin: { ...e2.position },
        targetPos: { ...a2.position },
        heading: Math.PI,
        radius: 2.0,
        length: 0,
        width: 0,
        arcRad: 0,
        startTick: sim.tick,
        hitTick: sim.tick + 8,
        damage: 25,
        parryable: true,
        resolved: false,
        parried: false,
        hitEntityIds: new Set(),
      },
    );

    const parries: Array<{ attackId: number; unitId: string }> = [];
    sim.events.subscribe((ev) => {
      if (ev.type === 'parry_success') {
        parries.push({ attackId: ev.attackId, unitId: ev.unitId });
      }
    });

    const inp = createEmptyInput();
    inp.parryPressed = true;
    sim.step(inp);

    expect(parries.map((p) => p.attackId)).toEqual([9001, 9002]);
    // Distinct interceptors must be reserved (same unit cannot parry both simultaneous attacks)
    expect(parries[0].unitId).not.toBe(parries[1].unitId);
    expect(e1.state).toBe('stagger');
    expect(e2.state).toBe('stagger');
  });

  it('ignores non-parryable attacks and enforces legion parry cooldown against spam', () => {
    const sim = new Simulation({ seed: 51, mode: 'C', waves: [] });
    const a2 = sim.units.find((u) => u.id === 'A2')!;
    const boss = sim.spawnEnemy('large', { x: a2.position.x, z: a2.position.z - 4.0 });

    sim.activeAttacks.push({
      id: 9101,
      sourceId: boss.id,
      sourceKind: 'enemy',
      isCombo: false,
      targetId: null,
      shape: 'circle',
      origin: { ...boss.position },
      targetPos: { ...a2.position },
      heading: Math.PI,
      radius: 6.0,
      length: 0,
      width: 0,
      arcRad: 0,
      startTick: sim.tick,
      hitTick: sim.tick + 5,
      damage: 60,
      parryable: false,
      resolved: false,
      parried: false,
      hitEntityIds: new Set(),
    });

    const inp = createEmptyInput();
    inp.parryPressed = true;
    sim.step(inp);
    expect(sim.telemetry.parrySuccesses).toBe(0);
    expect(sim.telemetry.parryWindowsOpened).toBe(1);

    // Spamming parry immediately during 0.6s legion cooldown must NOT open a new window
    for (let t = 0; t < 15; t++) {
      const spam = createEmptyInput();
      spam.parryPressed = true;
      sim.step(spam);
    }
    expect(sim.telemetry.parryWindowsOpened).toBe(1);
  });

  it('executes Squad Directional Evade and provides autonomous AI defense with zero input', () => {
    const config = createDefaultBalance();
    config.v04.enabled = false; // Direct Squad Evade test
    const sim = new Simulation({ seed: 52, mode: 'D', config, waves: [] });
    const startAnchorX = sim.legion.effectiveAnchor.x;

    // Neutral evade with no danger must NOT consume cooldown
    const neutral = createEmptyInput();
    neutral.evadePressed = true;
    sim.step(neutral);
    expect(sim.legion.isSquadEvading).toBe(false);
    expect(sim.legion.squadEvadeCooldown).toBe(0);

    // Directional evade right (+X)
    const dirEvade = createEmptyInput();
    dirEvade.move = { x: 1, z: 0 };
    dirEvade.evadePressed = true;
    sim.step(dirEvade);
    expect(sim.legion.isSquadEvading).toBe(true);
    expect(sim.legion.squadEvadeCooldown).toBeGreaterThan(0);

    for (let t = 0; t < 30; t++) sim.step(createEmptyInput());
    expect(sim.legion.effectiveAnchor.x).toBeGreaterThan(startAnchorX + 2.0);
    expect(sim.legion.isSquadEvading).toBe(false);

    // Autonomous AI defense test (Mode A, zero player input)
    const simAuto = new Simulation({ seed: 53, mode: 'A', waves: [] });
    const autoA2 = simAuto.units.find((u) => u.id === 'A2')!;
    const small = simAuto.spawnEnemy('small', { x: autoA2.position.x, z: autoA2.position.z - 1.5 });
    simAuto.activeAttacks.push({
      id: 9202,
      sourceId: small.id,
      sourceKind: 'enemy',
      isCombo: false,
      targetId: autoA2.id,
      shape: 'point',
      origin: { ...small.position },
      targetPos: { ...autoA2.position },
      heading: Math.PI,
      radius: 2.0,
      length: 0,
      width: 0,
      arcRad: 0,
      startTick: simAuto.tick,
      hitTick: simAuto.tick + 5,
      damage: 20,
      parryable: true,
      resolved: false,
      parried: false,
      hitEntityIds: new Set(),
    });

    const hpBefore = autoA2.hp;
    for (let t = 0; t < 6; t++) simAuto.step(createEmptyInput());
    expect(hpBefore - autoA2.hp).toBeLessThan(20);
  });
});
