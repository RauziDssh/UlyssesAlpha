import { clamp, distVec2, type Vec2 } from '../core/Math2D';

export interface MagiSource {
  sourceId: string;
  ownerId: string;
  sign: 1 | -1;
  amplitude: number;
  radius: number;
  center: Vec2;
  active: boolean;
}

export interface ReversalFieldParams {
  active: boolean;
  center: Vec2;
  radius: number;
  conversionFraction: number;
}

export interface MagiFieldSample {
  /** Raw positive contribution P(x) before reversal */
  rawP: number;
  /** Raw negative contribution N(x) before reversal */
  rawN: number;
  /** Effective positive contribution P_eff(x) after reversal */
  p: number;
  /** Effective negative contribution N_eff(x) after reversal */
  n: number;
  /** Net clamped field value M(x) in [-1, +1] */
  net: number;
  recoveryMultiplier: number;
  costMultiplier: number;
  regionLabel: string;
  inReversal: boolean;
  tick: number;
}

/**
 * Deterministic Strategic Magi Field Sampler (Section 22.3 & 22.5, T35):
 * - Separately sums positive (P) and negative (N) linear-falloff sources so reversal converts raw N accurately.
 * - Independent of rendering; same sampler drives both combat economy and Strategy Map visualization.
 */
export class MagiField {
  sources: MagiSource[] = [];

  reset(initialSources: MagiSource[] = []): void {
    this.sources = initialSources.map((s) => ({
      ...s,
      center: { x: s.center.x, z: s.center.z },
    }));
  }

  getSource(sourceId: string): MagiSource | undefined {
    return this.sources.find((s) => s.sourceId === sourceId);
  }

  updateSourceCenter(sourceId: string, pos: Vec2): void {
    const s = this.getSource(sourceId);
    if (s) {
      s.center.x = pos.x;
      s.center.z = pos.z;
    }
  }

  setSourcePolarity(sourceId: string, sign: 1 | -1, amplitude: number, radius: number, ownerId: string): void {
    const s = this.getSource(sourceId);
    if (s) {
      s.sign = sign;
      s.amplitude = Math.max(0, amplitude);
      s.radius = Math.max(1, radius);
      s.ownerId = ownerId;
      s.active = true;
    }
  }

  deactivateSource(sourceId: string): void {
    const s = this.getSource(sourceId);
    if (s) s.active = false;
  }

  sample(
    pos: Vec2,
    tick: number,
    reversal: ReversalFieldParams | null = null,
    environmentEnabled = true,
  ): MagiFieldSample {
    let rawP = 0;
    let rawN = 0;

    for (const s of this.sources) {
      if (!s.active || s.radius <= 0 || s.amplitude <= 0) continue;
      const d = distVec2(pos, s.center);
      if (d >= s.radius) continue;
      const g = s.amplitude * Math.max(0, 1 - d / s.radius);
      if (s.sign > 0) rawP += g;
      else rawN += g;
    }

    let p = rawP;
    let n = rawN;
    let inReversal = false;

    if (reversal && reversal.active && reversal.radius > 0) {
      const dRev = distVec2(pos, reversal.center);
      if (dRev < reversal.radius) {
        inReversal = true;
        const w = Math.max(0, 1 - dRev / reversal.radius);
        const q = reversal.conversionFraction * w;
        p = rawP + q * rawN;
        n = (1 - q) * rawN;
      }
    }

    const net = clamp(p - n, -1, 1);

    const recoveryMultiplier = environmentEnabled ? clamp(1.0 + 0.8 * net, 0.2, 1.8) : 1.0;
    const costMultiplier = environmentEnabled ? clamp(1.0 - 0.3 * net, 0.7, 1.3) : 1.0;

    let regionLabel = '中立';
    if (net <= -0.75) regionLabel = '強汚染';
    else if (net < -0.15) regionLabel = '負優勢';
    else if (net > 0.15) regionLabel = '正優勢';
    if (inReversal) regionLabel += ' (反転中)';

    return {
      rawP,
      rawN,
      p,
      n,
      net,
      recoveryMultiplier,
      costMultiplier,
      regionLabel,
      inReversal,
      tick,
    };
  }
}
