import type { ActionDef } from '../config/skills';
import { clamp, forwardFromHeading, lerp, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { Simulation } from '../core/Simulation';
import type { CinematicCameraPose } from './CameraController';
import type { EffectsRenderer } from './Effects';

export type CinematicKind = 'individual_skill' | 'global_combo_launch' | 'global_combo_finish';

export interface ActiveCinematic {
  kind: CinematicKind;
  title: string;
  subtitle: string;
  accentHex: string;
  durationSec: number;
  elapsedSec: number;
  startPos: { x: number; y: number; z: number };
  endPos: { x: number; y: number; z: number };
  startLook: { x: number; y: number; z: number };
  endLook: { x: number; y: number; z: number };
  startFov: number;
  endFov: number;
}

/**
 * Orchestrates short, punchy time-stopped cut-in cinematics for Individual Skills & Global Legion Combo:
 * - Freezes combat simulation identically to CommandPause while running dedicated camera paths + VFX in real time.
 * - Cleanly returns camera and combat time when finished (or immediately if user opens pause/tactical menu).
 */
export class CinematicDirector {
  active: ActiveCinematic | null = null;

  isActive(): boolean {
    return this.active !== null;
  }

  cancel(): void {
    this.active = null;
  }

  triggerIndividualSkill(
    sim: Simulation,
    actorId: string,
    def: ActionDef,
    effects?: EffectsRenderer,
  ): void {
    const actor = sim.units.find((u) => u.id === actorId);
    if (!actor) return;

    const target = sim.getActiveTargetEnemy();
    const fwd = target
      ? normalizeVec2({
          x: target.position.x - actor.position.x,
          z: target.position.z - actor.position.z,
        })
      : forwardFromHeading(actor.facing);
    const right = { x: -fwd.z, z: fwd.x };

    const accentHex =
      actor.role === 'anchor' ? '#38bdf8' : actor.role === 'striker' ? '#fb923c' : '#4ade80';
    const vfxColor =
      actor.role === 'anchor' ? 0x38bdf8 : actor.role === 'striker' ? 0xf97316 : 0x4ade80;

    // Close dramatic 3/4 front-low orbit around the acting character
    const startPos = {
      x: actor.position.x + fwd.x * 2.5 + right.x * 1.9,
      y: 1.55,
      z: actor.position.z + fwd.z * 2.5 + right.z * 1.9,
    };
    const endPos = {
      x: actor.position.x + fwd.x * 2.0 + right.x * 0.85,
      y: 1.3,
      z: actor.position.z + fwd.z * 2.0 + right.z * 0.85,
    };
    const look = { x: actor.position.x, y: 1.15, z: actor.position.z };

    this.active = {
      kind: 'individual_skill',
      title: `${actor.id} — ${def.name}`,
      subtitle: def.description,
      accentHex,
      durationSec: 0.56,
      elapsedSec: 0,
      startPos,
      endPos,
      startLook: look,
      endLook: { x: look.x + fwd.x * 0.6, y: 1.1, z: look.z + fwd.z * 0.6 },
      startFov: 50,
      endFov: 42,
    };

    // Trigger dedicated role/skill VFX that animate during the time-freeze
    if (effects) {
      if (def.targetType === 'party' || def.effects.healPartyAmount) {
        effects.spawnLightPillar(actor.position, vfxColor, 1.25, 7.0, 0.62);
      } else if (actor.role === 'shooter' && target) {
        effects.spawnChargeBeam(actor.position, target.position, vfxColor, 0.56);
      } else if (target) {
        effects.spawnCrossSlash(target.position, vfxColor, 1.45, 0.56);
        effects.spawnTracer(actor.position, target.position, vfxColor, 0.5, 1.1);
      } else {
        effects.spawnLightPillar(actor.position, vfxColor, 1.1, 6.0, 0.55);
      }
    }
  }

  triggerGlobalComboLaunch(sim: Simulation, enemyId: string | null, effects?: EffectsRenderer): void {
    const leader = sim.getLeader();
    const enemy =
      (enemyId ? sim.enemies.find((e) => e.id === enemyId && e.isAlive) : null) ??
      sim.getActiveTargetEnemy();
    const targetPos: Vec2 = enemy
      ? { x: enemy.position.x, z: enemy.position.z }
      : { x: leader.position.x, z: leader.position.z - 6.0 };

    const fwd = normalizeVec2({
      x: targetPos.x - leader.position.x,
      z: targetPos.z - leader.position.z,
    });
    const right = { x: -fwd.z, z: fwd.x };

    const midX = (leader.position.x + targetPos.x) * 0.5;
    const midZ = (leader.position.z + targetPos.z) * 0.5;

    // Dramatic sweep from Leader close-up out to wide battle framing
    this.active = {
      kind: 'global_combo_launch',
      title: 'LEGION COMBO — 全体決戦連携',
      subtitle: '9人のマギを収束し、連続攻撃リレーを開始！',
      accentHex: '#facc15',
      durationSec: 0.78,
      elapsedSec: 0,
      startPos: {
        x: leader.position.x + fwd.x * 2.8 + right.x * 2.4,
        y: 1.7,
        z: leader.position.z + fwd.z * 2.8 + right.z * 2.4,
      },
      endPos: {
        x: midX - fwd.x * 4.5 + right.x * 7.2,
        y: 4.8,
        z: midZ - fwd.z * 4.5 + right.z * 7.2,
      },
      startLook: { x: leader.position.x, y: 1.2, z: leader.position.z },
      endLook: { x: midX, y: 1.0, z: midZ },
      startFov: 44,
      endFov: 54,
    };

    if (effects) {
      effects.spawnConvergenceLines(
        sim.units.map((u) => u.position),
        targetPos,
        0xfacc15,
        0.8,
      );
    }
  }

  triggerGlobalComboFinish(
    sim: Simulation,
    actorId: string,
    enemyPos: Vec2,
    damage: number,
    effects?: EffectsRenderer,
  ): void {
    const actor = sim.units.find((u) => u.id === actorId) ?? sim.getLeader();
    const fwd = normalizeVec2({
      x: enemyPos.x - actor.position.x,
      z: enemyPos.z - actor.position.z,
    });
    const right = { x: -fwd.z, z: fwd.x };

    const midX = (actor.position.x + enemyPos.x) * 0.5;
    const midZ = (actor.position.z + enemyPos.z) * 0.5;

    // Low-angle impact pull-back framing both Leader and target explosion
    this.active = {
      kind: 'global_combo_finish',
      title: `★ LEGION FINISH — ${actor.id}`,
      subtitle: `フィニッシュ一撃！ (${damage} DMG)`,
      accentHex: '#fde047',
      durationSec: 0.68,
      elapsedSec: 0,
      startPos: {
        x: midX + right.x * 3.2 - fwd.x * 1.4,
        y: 1.35,
        z: midZ + right.z * 3.2 - fwd.z * 1.4,
      },
      endPos: {
        x: midX + right.x * 5.8 - fwd.x * 3.2,
        y: 2.6,
        z: midZ + right.z * 5.8 - fwd.z * 3.2,
      },
      startLook: { x: enemyPos.x, y: 1.25, z: enemyPos.z },
      endLook: { x: enemyPos.x, y: 1.0, z: enemyPos.z },
      startFov: 40,
      endFov: 52,
    };

    if (effects) {
      effects.spawnCrossSlash(enemyPos, 0xfacc15, 2.3, 0.72);
      effects.spawnLightPillar(enemyPos, 0xfef08a, 1.8, 9.5, 0.72);
    }
  }

  /**
   * Advances real-time cinematic timer and returns the interpolated camera pose while active.
   */
  update(realDt: number): CinematicCameraPose | null {
    if (!this.active) return null;

    this.active.elapsedSec += realDt;
    if (this.active.elapsedSec >= this.active.durationSec) {
      this.active = null;
      return null;
    }

    const rawT = clamp(this.active.elapsedSec / Math.max(0.05, this.active.durationSec), 0, 1);
    // Smooth ease-out curve for cinematic punch
    const t = 1 - (1 - rawT) * (1 - rawT);

    return {
      position: {
        x: lerp(this.active.startPos.x, this.active.endPos.x, t),
        y: lerp(this.active.startPos.y, this.active.endPos.y, t),
        z: lerp(this.active.startPos.z, this.active.endPos.z, t),
      },
      lookAt: {
        x: lerp(this.active.startLook.x, this.active.endLook.x, t),
        y: lerp(this.active.startLook.y, this.active.endLook.y, t),
        z: lerp(this.active.startLook.z, this.active.endLook.z, t),
      },
      fov: lerp(this.active.startFov, this.active.endFov, t),
    };
  }
}
