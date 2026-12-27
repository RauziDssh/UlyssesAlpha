import { describe, it } from 'vitest';
import { Simulation, createEmptyInput } from '../src/core/Simulation';
import { createDefaultBalance, type EvaluationMode } from '../src/config/balance';

function runCampaign(mode: EvaluationMode, zocEnabled = true, seed = 2026) {
  const config = createDefaultBalance();
  config.zocEnabled = zocEnabled;
  const sim = new Simulation({ seed, mode, config });

  const startMs = performance.now();
  const maxTicks = Math.round(config.timeLimitSec * config.tickRate) + 60;

  for (let t = 0; t < maxTicks && !sim.isGameOver; t++) {
    const inp = createEmptyInput();

    // v0.4 Hybrid script for Mode D (75% LeaderCombat, 25% LegionTactical for combos/tactics)
    const inTacticalWindow = mode === 'D' && t % 240 >= 180;
    inp.tacticalHeld = mode === 'B' || inTacticalWindow;

    // Scripted RTS tactics for B / D (when in tactical mode)
    if ((mode === 'B' || mode === 'D') && inp.tacticalHeld) {
      const hasDangerAoe = sim.activeAttacks.some(
        (a) => !a.resolved && a.sourceKind === 'enemy' && a.shape !== 'point' && !a.parryable,
      );
      if (hasDangerAoe) {
        inp.tacticalCommand = 'SPREAD';
      } else if (t % 360 === 60) {
        inp.tacticalCommand = 'FLANK';
      } else if (t % 360 === 240) {
        inp.tacticalCommand = 'HOLD';
      }
    }

    // Scripted Actions for C / D
    if (mode === 'C' || mode === 'D') {
      const alive = sim.enemies.filter((e) => e.isAlive);
      if (alive.length > 0) {
        const target = alive.find((e) => e.kind === 'large') ?? alive[0];
        inp.aimWorldPos = { ...target.position };
        if (t % 22 === 0) {
          inp.comboPressed = true;
        }
      }
      const imminentParry = sim.activeAttacks.some(
        (a) => !a.resolved && a.sourceKind === 'enemy' && a.parryable && a.hitTick - sim.tick <= 8,
      );
      if (imminentParry) inp.parryPressed = true;

      const imminentAoe = sim.activeAttacks.some(
        (a) => !a.resolved && a.sourceKind === 'enemy' && !a.parryable && a.hitTick - sim.tick <= 14,
      );
      if (imminentAoe) inp.evadePressed = true;
    }

    sim.step(inp);
  }

  const wallMs = performance.now() - startMs;
  return { report: sim.telemetry.getReport(sim.units), ticks: sim.tick, wallMs };
}

describe('4-Mode Campaign Baseline Report', () => {
  it('runs Modes A/B/C/D and ZOC-off comparison on full 4-wave campaign', () => {
    const cases: Array<{ label: string; mode: EvaluationMode; zoc: boolean }> = [
      { label: 'Mode A (Auto, ZOC ON)', mode: 'A', zoc: true },
      { label: 'Mode A (Auto, ZOC OFF)', mode: 'A', zoc: false },
      { label: 'Mode B (RTS only)', mode: 'B', zoc: true },
      { label: 'Mode C (Action only)', mode: 'C', zoc: true },
      { label: 'Mode D (Full)', mode: 'D', zoc: true },
    ];

    const rows = cases.map((c) => {
      const { report, ticks, wallMs } = runCampaign(c.mode, c.zoc, 2026);
      const usPerTick = Math.round((wallMs * 1000) / Math.max(1, ticks));
      return {
        label: c.label,
        victory: report.victory,
        waves: report.wavesCleared,
        timeSec: report.elapsedSec,
        dmgTotal: report.totalDamageTaken,
        dmgBack: report.backlineDamageTaken,
        breaches: report.frontlineBreaches,
        bindSec: report.totalBindTimeSec,
        maxChain: report.maxComboChain,
        parries: report.parrySuccesses,
        evades: report.evadeSuccesses,
        anchorRev: report.directionReversalsByRole.anchor,
        usPerTick,
      };
    });

    console.table(rows);
  }, 15000);
});
