import type { TacticalCommandType } from './balance';

export interface FormationOffset {
  /** Positive = right (+X at theta=0) */
  lateral: number;
  /** Positive = forward (-Z at theta=0) */
  forward: number;
}

export type UnitId = 'A1' | 'A2' | 'A3' | 'S1' | 'S2' | 'S3' | 'R1' | 'R2' | 'R3';

export const UNIT_IDS: readonly UnitId[] = [
  'A1', 'A2', 'A3',
  'S1', 'S2', 'S3',
  'R1', 'R2', 'R3',
] as const;

export const FORMATIONS: Record<TacticalCommandType, Record<UnitId, FormationOffset>> = {
  HOLD: {
    A1: { lateral: -6, forward: 4 },
    A2: { lateral: 0, forward: 4 },
    A3: { lateral: 6, forward: 4 },
    S1: { lateral: -9, forward: 0 },
    S2: { lateral: 0, forward: 0 },
    S3: { lateral: 9, forward: 0 },
    R1: { lateral: -6, forward: -5 },
    R2: { lateral: 0, forward: -5 },
    R3: { lateral: 6, forward: -5 },
  },
  PUSH: {
    A1: { lateral: -5, forward: 5.5 },
    A2: { lateral: 0, forward: 6.0 },
    A3: { lateral: 5, forward: 5.5 },
    S1: { lateral: -7.5, forward: 2.0 },
    S2: { lateral: 0, forward: 1.5 },
    S3: { lateral: 7.5, forward: 2.0 },
    R1: { lateral: -5, forward: -3.5 },
    R2: { lateral: 0, forward: -3.5 },
    R3: { lateral: 5, forward: -3.5 },
  },
  FLANK: {
    A1: { lateral: -5.5, forward: 4.0 },
    A2: { lateral: 0, forward: 4.2 },
    A3: { lateral: 5.5, forward: 4.0 },
    S1: { lateral: -12.5, forward: 3.5 },
    S2: { lateral: 12.5, forward: 3.5 },
    S3: { lateral: -10.5, forward: -1.5 },
    R1: { lateral: -5.5, forward: -5.0 },
    R2: { lateral: 0, forward: -5.0 },
    R3: { lateral: 5.5, forward: -5.0 },
  },
  SPREAD: {
    A1: { lateral: -8.5, forward: 2.5 },
    A2: { lateral: 0, forward: 2.5 },
    A3: { lateral: 8.5, forward: 2.5 },
    S1: { lateral: -11.5, forward: -2.0 },
    S2: { lateral: 0, forward: -2.5 },
    S3: { lateral: 11.5, forward: -2.0 },
    R1: { lateral: -9.0, forward: -7.5 },
    R2: { lateral: 0, forward: -8.0 },
    R3: { lateral: 9.0, forward: -7.5 },
  },
};
