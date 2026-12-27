import type { EnemyKind } from './balance';

export type SpawnSide = 'north' | 'west' | 'east';

export interface WaveSpawnGroup {
  kind: EnemyKind;
  count: number;
  side: SpawnSide;
  delaySec: number;
}

export interface WaveDefinition {
  waveNumber: number;
  name: string;
  groups: WaveSpawnGroup[];
}

export const WAVES: WaveDefinition[] = [
  {
    waveNumber: 1,
    name: 'Wave 1: Vanguard Skirmish',
    groups: [
      { kind: 'small', count: 8, side: 'north', delaySec: 0.5 },
      { kind: 'small', count: 2, side: 'west', delaySec: 3.5 },
      { kind: 'small', count: 2, side: 'east', delaySec: 3.5 },
    ],
  },
  {
    waveNumber: 2,
    name: 'Wave 2: Heavy Pressure',
    groups: [
      { kind: 'small', count: 10, side: 'north', delaySec: 0.5 },
      { kind: 'medium', count: 2, side: 'north', delaySec: 2.0 },
      { kind: 'small', count: 4, side: 'west', delaySec: 4.5 },
      { kind: 'small', count: 4, side: 'east', delaySec: 4.5 },
    ],
  },
  {
    waveNumber: 3,
    name: 'Wave 3: Encirclement',
    groups: [
      { kind: 'small', count: 12, side: 'north', delaySec: 0.5 },
      { kind: 'medium', count: 2, side: 'north', delaySec: 2.0 },
      { kind: 'small', count: 6, side: 'west', delaySec: 3.0 },
      { kind: 'medium', count: 1, side: 'west', delaySec: 4.5 },
      { kind: 'small', count: 6, side: 'east', delaySec: 3.0 },
      { kind: 'medium', count: 1, side: 'east', delaySec: 4.5 },
    ],
  },
  {
    waveNumber: 4,
    name: 'Wave 4: Giga-Class Huge',
    groups: [
      { kind: 'large', count: 1, side: 'north', delaySec: 1.0 },
      { kind: 'small', count: 6, side: 'west', delaySec: 4.0 },
      { kind: 'small', count: 6, side: 'east', delaySec: 4.0 },
    ],
  },
];
