import { getActionDef, STATUS_DEFS, type StatusId } from '../config/skills';
import { distVec2 } from '../core/Math2D';
import type { StatusEffectSystem } from '../combat/StatusEffectSystem';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { QueueEntry } from './ActionQueue';

export interface EntryPreview {
  entryId: string;
  actionName: string;
  actorLabel: string;
  cost: number;
  synergyNotes: string[];
  warnings: string[];
  estimatedDamage: number | null;
}

export interface QueuePreviewSummary {
  entries: EntryPreview[];
  totalCost: number;
  remainingEnergy: number;
  affordable: boolean;
}

/**
 * Non-destructive Tactical Queue Preview (Section 11.5 & T33):
 * - Simulates status generation, reference, consumption, and stack limits purely in memory
 *   without mutating any Simulation, Unit, Enemy, or StatusEffectSystem state.
 */
export function buildQueuePreview(
  entries: readonly QueueEntry[],
  units: readonly Unit[],
  enemies: readonly Enemy[],
  statuses: StatusEffectSystem,
  currentEnergy: number,
  unlimitedEnergy: boolean,
  relayAssaultMaxDist: number,
  costMultiplier = 1.0,
): QueuePreviewSummary {
  // Clone lightweight status counts per targetId
  const simPartyBoost = new Map<string, number>();
  for (const u of units) {
    simPartyBoost.set(u.id, statuses.getStacks(u.id, 'output_boost'));
  }

  const simEnemyStatus = new Map<string, Record<StatusId, number>>();
  const simEnemyStagger = new Map<string, number>();
  for (const e of enemies) {
    if (!e.isAlive) continue;
    simEnemyStatus.set(e.id, {
      output_boost: 0,
      vulnerable: statuses.getStacks(e.id, 'vulnerable'),
      bind: e.boundTimer > 0 || statuses.hasStatus(e.id, 'bind') ? 1 : 0,
      barrier: 0,
    });
    simEnemyStagger.set(e.id, e.state === 'Staggered' ? e.staggerMax : e.stagger);
  }

  const previews: EntryPreview[] = [];
  let totalCost = 0;

  for (const entry of entries) {
    const def = getActionDef(entry.actionDefId);
    if (!def) continue;
    const effectiveCost = Math.ceil(def.cost * costMultiplier);
    totalCost += effectiveCost;

    const synergyNotes: string[] = [];
    const warnings: string[] = [];
    let estimatedDamage: number | null = null;

    const actor = entry.actorId ? units.find((u) => u.id === entry.actorId) : undefined;
    const enemy = entry.targetSpec.enemyId
      ? enemies.find((e) => e.id === entry.targetSpec.enemyId && e.isAlive)
      : undefined;

    if (def.targetType === 'enemy' && !enemy) {
      warnings.push('対象敵が未選択/撃破済');
    }

    if (actor && enemy && def.scope === 'Individual') {
      const dist = distVec2(actor.position, enemy.position);
      const maxReach =
        actor.role === 'shooter'
          ? def.range + enemy.radius
          : def.range + enemy.radius + relayAssaultMaxDist;
      if (dist > maxReach) {
        warnings.push('現在距離では射程外');
      }
      if (actor.cooldowns.skill > 0) {
        warnings.push(`CD残り ${actor.cooldowns.skill.toFixed(1)}s`);
      }
    }

    if (def.scope === 'Individual') {
      const fx = def.effects;
      if (def.targetType === 'party' && fx.applyPartyStatus) {
        const sid = fx.applyPartyStatus.statusId;
        synergyNotes.push(`味方全体: ${STATUS_DEFS[sid].label}+${fx.applyPartyStatus.stacks}`);
        if (sid === 'output_boost') {
          for (const u of units) {
            const cur = simPartyBoost.get(u.id) ?? 0;
            simPartyBoost.set(u.id, Math.min(STATUS_DEFS.output_boost.stackLimit, cur + fx.applyPartyStatus.stacks));
          }
        }
      } else if (enemy) {
        const eStat = simEnemyStatus.get(enemy.id)!;
        const eStagger = simEnemyStagger.get(enemy.id) ?? 0;
        const atkBoost = actor ? (simPartyBoost.get(actor.id) ?? 0) * STATUS_DEFS.output_boost.magnitudePerStack : 0;
        const vulnBonus = eStat.vulnerable * STATUS_DEFS.vulnerable.magnitudePerStack;
        let condMult = 1.0;

        if (fx.breakMultiplier) {
          if (eStagger >= enemy.staggerMax) {
            condMult *= fx.breakMultiplier;
            synergyNotes.push(`ブレイク特効 ×${fx.breakMultiplier}`);
          } else {
            warnings.push('ブレイク未成立見込み');
          }
        }
        if (fx.boundMultiplier) {
          if (eStat.bind > 0) {
            condMult *= fx.boundMultiplier;
            synergyNotes.push(`拘束特効 ×${fx.boundMultiplier}`);
          } else {
            warnings.push('拘束未付与見込み');
          }
        }

        let flatBonus = 0;
        if (fx.bonusDamagePerEnemyStatus) {
          const st = eStat[fx.bonusDamagePerEnemyStatus.statusId];
          flatBonus = st * fx.bonusDamagePerEnemyStatus.perStack;
          if (st > 0) {
            synergyNotes.push(`${STATUS_DEFS[fx.bonusDamagePerEnemyStatus.statusId].label}${st}参照 (+${flatBonus})`);
          } else {
            warnings.push('脆弱stack 0見込み');
          }
        }

        if (fx.baseDamage) {
          const mult = Math.min(5.0, (1 + atkBoost) * (1 + vulnBonus) * condMult);
          estimatedDamage = Math.round((fx.baseDamage + flatBonus) * mult);
        }

        if (fx.consumeEnemyStatus && eStat[fx.consumeEnemyStatus] > 0) {
          synergyNotes.push(`${STATUS_DEFS[fx.consumeEnemyStatus].label}消費`);
          eStat[fx.consumeEnemyStatus] = 0;
        }

        if (fx.applyEnemyStatus) {
          const sid = fx.applyEnemyStatus.statusId;
          if (sid === 'bind' && enemy.kind === 'large') {
            synergyNotes.push('ボス耐性: 体勢+15へ変換');
            simEnemyStagger.set(enemy.id, eStagger + (fx.staggerDamage ?? 0) + 15);
          } else {
            eStat[sid] = Math.min(STATUS_DEFS[sid].stackLimit, eStat[sid] + fx.applyEnemyStatus.stacks);
            synergyNotes.push(`${STATUS_DEFS[sid].label}付与 (${eStat[sid]}/${STATUS_DEFS[sid].stackLimit})`);
            simEnemyStagger.set(enemy.id, eStagger + (fx.staggerDamage ?? 0));
          }
        } else if (fx.staggerDamage) {
          simEnemyStagger.set(enemy.id, eStagger + fx.staggerDamage);
        }

        if (fx.resonatePartyStatus) {
          let boostedCount = 0;
          for (const u of units) {
            const cur = simPartyBoost.get(u.id) ?? 0;
            if (cur > 0) {
              simPartyBoost.set(u.id, Math.min(STATUS_DEFS.output_boost.stackLimit, cur + fx.resonatePartyStatus.addStacks));
              boostedCount++;
            }
          }
          if (boostedCount > 0) {
            synergyNotes.push('共鳴: 出力強化+1stack');
          } else {
            warnings.push('共鳴対象の出力強化なし');
          }
        }

        if (fx.healPartyAmount) {
          synergyNotes.push(`全体HP+${fx.healPartyAmount}`);
        }
      }
    } else if (def.scope === 'GlobalCombo') {
      synergyNotes.push('最大6連撃リレー＋フィニッシュ');
      if (enemy) {
        const eStat = simEnemyStatus.get(enemy.id)!;
        if (eStat.vulnerable > 0) {
          synergyNotes.push(`フィニッシュ脆弱消費 (+${eStat.vulnerable * 15})`);
          eStat.vulnerable = 0;
        }
      }
    } else if (def.formationKind) {
      synergyNotes.push(`陣形切替: ${def.name}`);
    } else {
      synergyNotes.push('方向指定・部隊ステップ');
    }

    previews.push({
      entryId: entry.entryId,
      actionName: def.name,
      actorLabel: entry.actorId ?? '全体',
      cost: effectiveCost,
      synergyNotes,
      warnings,
      estimatedDamage,
    });
  }

  return {
    entries: previews,
    totalCost,
    remainingEnergy: Math.max(0, Math.floor(currentEnergy - totalCost)),
    affordable: unlimitedEnergy || totalCost <= currentEnergy + 1e-4,
  };
}
