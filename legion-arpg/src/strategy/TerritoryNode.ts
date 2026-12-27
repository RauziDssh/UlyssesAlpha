import type { NodeKind, TerritoryNodeDef, TerritoryState } from '../config/operation';
import type { Vec2 } from '../core/Math2D';

export interface TerritoryNode {
  nodeId: string;
  name: string;
  kind: NodeKind;
  ownerId: string; // 'ally' | 'enemy' (extensible for multi-legion P1)
  position: Vec2;
  state: TerritoryState;
  guardEnemyIds: string[];
  captureProgressTicks: number;
  sourceId: string;
  rewardGranted: boolean;
}

export function createTerritoryNode(def: TerritoryNodeDef): TerritoryNode {
  return {
    nodeId: def.nodeId,
    name: def.name,
    kind: def.kind,
    ownerId: def.initialState === 'Controlled' ? 'ally' : 'enemy',
    position: { x: def.position.x, z: def.position.z },
    state: def.initialState,
    guardEnemyIds: def.guards.map((g) => `${def.nodeId}_${g.idSuffix}`),
    captureProgressTicks: 0,
    sourceId: `src_${def.nodeId}`,
    rewardGranted: def.initialState === 'Controlled',
  };
}
