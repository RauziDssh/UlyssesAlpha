import { describe, expect, it } from 'vitest';
import { Simulation, createEmptyInput } from '../src/core/Simulation';
import { createDefaultBalance, type EvaluationMode } from '../src/config/balance';
import { WAVES } from '../src/config/waves';

function runWave1(options: {
  seed: number;
  mode: EvaluationMode;
  zocEnabled?: boolean;
  scriptedTactics?: boolean;
  scriptedActions?: boolean;
}) {
  const config = createDefaultBalance();
  config.v04.enabled = false; // Evaluate A/B/C/D tactical/action matrix cleanly
  if (options.zocEnabled !== undefined) config.zocEnabled = options.zocEnabled;
  const sim = new Simulation({
    seed: options.seed,
    mode: options.mode,
    config,
    waves: [WAVES[0]],
  });

  // Run up to 90 seconds (5400 ticks)
  for (let t = 0; t < 5400 && !sim.isGameOver; t++) {
    const inp = createEmptyInput();
    if (options.scriptedTactics) {
      if (t === 120) inp.tacticalCommand = 'FLANK';
      if (t === 420) inp.tacticalCommand = 'PUSH';
    }
    if (options.scriptedActions) {
      const target = sim.enemies.find((e) => e.isAlive);
      if (target) {
        inp.aimWorldPos = { ...target.position };
        if (t % 20 === 0) inp.comboPressed = true;
      }
      // Attempt parry when an enemy attack is imminent
      const imminent = sim.activeAttacks.some(
        (a) => !a.resolved && a.sourceKind === 'enemy' && a.parryable && a.hitTick - sim.tick <= 8,
      );
      if (imminent) inp.parryPressed = true;
    }
    sim.step(inp);
  }
  return sim;
}

describe('MVP Acceptance & 4-Mode Evaluation', () => {
  it('Mode A (full autonomous) clears Wave 1 with 9 units intact and stable melee Anchors', () => {
    const sim = runWave1({ seed: 2026, mode: 'A' });
    const report = sim.telemetry.getReport(sim.units);

    expect(report.victory).toBe(true);
    expect(report.unitsRemaining).toBe(9);
    // Anchors must not exhibit chaotic back-and-forth oscillation during HOLD
    expect(report.directionReversalsByRole.anchor).toBeLessThan(12);
    expect(report.anchorDeviationTimeSec).toBeLessThan(5.0);
  });

  it('ZOC enabled reduces backline (Shooter) damage compared to ZOC disabled under identical seed', () => {
    const runWave2 = (zocEnabled: boolean) => {
      const config = createDefaultBalance();
      config.v04.magiRegionEnabled = false; // Isolate ZOC frontline value without MagiRegion
      config.zocEnabled = zocEnabled;
      const sim = new Simulation({
        seed: 3030,
        mode: 'A',
        config,
        waves: [WAVES[1]], // Wave 2: 18 small + 2 medium
      });
      for (let t = 0; t < 5400 && !sim.isGameOver; t++) {
        sim.step(createEmptyInput());
      }
      return sim.telemetry.getReport(sim.units);
    };

    const rWith = runWave2(true);
    const rWithout = runWave2(false);

    expect(rWith.totalBindTimeSec).toBeGreaterThan(0);
    expect(rWith.backlineDamageTaken).toBeLessThan(rWithout.backlineDamageTaken);
  });

  it('enforces A/B/C/D input restrictions and exports JSON/CSV telemetry', () => {
    const simA = runWave1({
      seed: 4040,
      mode: 'A',
      scriptedTactics: true,
      scriptedActions: true,
    });
    const rA = simA.telemetry.getReport(simA.units);
    expect(rA.tacticalCommandCount).toBe(0);
    expect(rA.comboInputs).toBe(0);

    const simB = runWave1({
      seed: 4040,
      mode: 'B',
      scriptedTactics: true,
      scriptedActions: true,
    });
    const rB = simB.telemetry.getReport(simB.units);
    expect(rB.tacticalCommandCount).toBeGreaterThan(0);
    expect(rB.comboInputs).toBe(0);

    const simC = runWave1({
      seed: 4040,
      mode: 'C',
      scriptedTactics: true,
      scriptedActions: true,
    });
    const rC = simC.telemetry.getReport(simC.units);
    expect(rC.tacticalCommandCount).toBe(0);
    expect(rC.comboInputs).toBeGreaterThan(0);

    const simD = runWave1({
      seed: 4040,
      mode: 'D',
      scriptedTactics: true,
      scriptedActions: true,
    });
    const rD = simD.telemetry.getReport(simD.units);
    expect(rD.tacticalCommandCount).toBeGreaterThan(0);
    expect(rD.comboInputs).toBeGreaterThan(0);

    // Different tactical commands (Mode B vs Mode A) change battle outcomes under same seed
    expect(rB.elapsedSec !== rA.elapsedSec || rB.totalDamageTaken !== rA.totalDamageTaken).toBe(true);

    // JSON & CSV export format check
    const json = JSON.parse(simD.telemetry.toJSON(simD.units));
    expect(json.report.seed).toBe(4040);
    expect(json.report.mode).toBe('D');
    const csvLines = simD.telemetry.toCSV(simD.units).split('\n');
    expect(csvLines.length).toBe(2);
    expect(csvLines[0]).toContain('backlineDamageTaken');
  });
});
