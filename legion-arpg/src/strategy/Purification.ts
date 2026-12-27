import type { OperationConfig } from '../config/operation';
import { distVec2, type Vec2 } from '../core/Math2D';
import type { TerritoryNode } from './TerritoryNode';

export interface PurificationOutcome {
  capturedNodeId: string | null;
  purifyingNodeId: string | null;
  purifyingProgressRatio: number;
}

/**
 * Territory Purification State Machine (Section 22.4 & T36):
 * Hostile --(all guards defeated)--> Cleared
 * Cleared --(leader within 5m & not engaged)--> Purifying
 * Purifying --(3.0s held)--> Controlled (one-time polarity flip + 30% HP reward)
 * Purifying --(leader leaves or combat resumes)--> Cleared (progress resets to 0)
 */
export class PurificationController {
  update(
    nodes: TerritoryNode[],
    leaderPos: Vec2,
    isInActiveCombat: boolean,
    opConfig: OperationConfig,
    tickRate: number,
  ): PurificationOutcome {
    const requiredTicks = Math.max(1, Math.round(opConfig.purifyDurationSec * tickRate));
    let capturedNodeId: string | null = null;
    let purifyingNodeId: string | null = null;
    let purifyingProgressRatio = 0;

    for (const node of nodes) {
      if (node.kind !== 'nest') continue;
      if (node.state === 'Controlled' || node.state === 'Hostile') continue;

      const dist = distVec2(leaderPos, node.position);
      const inRange = dist <= opConfig.purifyRadius;

      if (node.state === 'Cleared') {
        if (inRange && !isInActiveCombat) {
          node.state = 'Purifying';
          node.captureProgressTicks = 1;
          purifyingNodeId = node.nodeId;
          purifyingProgressRatio = node.captureProgressTicks / requiredTicks;
        }
      } else if (node.state === 'Purifying') {
        if (!inRange || isInActiveCombat) {
          node.state = 'Cleared';
          node.captureProgressTicks = 0;
        } else {
          node.captureProgressTicks++;
          if (node.captureProgressTicks >= requiredTicks) {
            node.state = 'Controlled';
            node.ownerId = 'ally';
            node.captureProgressTicks = requiredTicks;
            capturedNodeId = node.nodeId;
          } else {
            purifyingNodeId = node.nodeId;
            purifyingProgressRatio = node.captureProgressTicks / requiredTicks;
          }
        }
      }
    }

    return { capturedNodeId, purifyingNodeId, purifyingProgressRatio };
  }
}
