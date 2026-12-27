import * as THREE from 'three';
import type { BalanceConfig, UnitRole } from '../config/balance';
import type { ActiveCombatMode } from '../control/CombatMode';
import { clamp, lerp, type Vec2 } from '../core/Math2D';

/**
 * ARPG Camera Controller (Section 15.1 & T24):
 * - LeaderAction: 3rd-person follow behind controlled Leader (dist 6m, height 3m, FOV 55 deg).
 * - CommandPause: Oblique overview of party core & nearby enemies (dist 18m, pitch 60 deg).
 * - AllyAction: Follows controlled ally (Shooter uses over-the-shoulder dist 3m, height 1.85m).
 * - Smooth 0.3s real-time interpolation preserving horizontal yaw; continues interpolating during CommandPause.
 * - Never switches follow target on manual Legion Combo relays (only on explicit AllyAction transfer/return).
 */
export interface CinematicCameraPose {
  position: { x: number; y: number; z: number };
  lookAt: { x: number; y: number; z: number };
  fov: number;
}

export class CameraController {
  readonly camera: THREE.PerspectiveCamera;
  followTargetUnitId = 'A2';

  private currentLook = new THREE.Vector3(0, 1.2, 9);
  private yaw = 0;
  private commandBlend = 0; // 0 = Action, 1 = CommandPause overview
  private shooterBlend = 0; // 0 = Standard 3rd-person, 1 = Shooter over-the-shoulder
  private zoomOffset = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(55, aspect, 0.35, 220);
    this.camera.position.set(0, 3.0, 15.0);
    this.camera.lookAt(0, 1.2, 9.0);
  }

  getYaw(): number {
    return this.yaw;
  }

  getCommandBlend(): number {
    return this.commandBlend;
  }

  rotateYaw(deltaRad: number): void {
    if (Math.abs(deltaRad) < 1e-5) return;
    this.yaw += deltaRad;
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
  }

  applyZoom(delta: number): void {
    this.zoomOffset = clamp(this.zoomOffset + delta, -5, 14);
  }

  resize(width: number, height: number): void {
    if (height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  update(
    mode: ActiveCombatMode,
    controlledUnitId: string,
    controlledRole: UnitRole,
    controlledPos: Vec2,
    partyCoreCenter: Vec2,
    config: BalanceConfig,
    realDt: number,
    cinematicPose: CinematicCameraPose | null = null,
  ): void {
    this.followTargetUnitId = controlledUnitId;

    if (cinematicPose && mode !== 'CommandPause') {
      const blend = 1 - Math.exp(-16 * realDt);
      this.camera.position.x = lerp(this.camera.position.x, cinematicPose.position.x, blend);
      this.camera.position.y = lerp(this.camera.position.y, cinematicPose.position.y, blend);
      this.camera.position.z = lerp(this.camera.position.z, cinematicPose.position.z, blend);
      this.currentLook.x = lerp(this.currentLook.x, cinematicPose.lookAt.x, blend);
      this.currentLook.y = lerp(this.currentLook.y, cinematicPose.lookAt.y, blend);
      this.currentLook.z = lerp(this.currentLook.z, cinematicPose.lookAt.z, blend);
      const nextFov = lerp(this.camera.fov, cinematicPose.fov, blend);
      if (Math.abs(this.camera.fov - nextFov) > 0.05) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }
      this.camera.lookAt(this.currentLook);
      return;
    }

    const transSpeed = 1 / Math.max(0.05, config.cameraTransitionSec);
    const targetCmdBlend = mode === 'CommandPause' ? 1 : 0;
    const targetShooterBlend = mode === 'AllyAction' && controlledRole === 'shooter' ? 1 : 0;

    this.commandBlend = moveToward(this.commandBlend, targetCmdBlend, transSpeed * realDt);
    this.shooterBlend = moveToward(this.shooterBlend, targetShooterBlend, transSpeed * realDt);

    const cb = smoothstep(this.commandBlend);
    const sb = smoothstep(this.shooterBlend);

    const smooth = 1 - Math.exp(-11 * realDt);
    const desiredLookX = lerp(controlledPos.x, partyCoreCenter.x, cb);
    const desiredLookY = lerp(lerp(1.2, 1.5, sb), 0.2, cb);
    const desiredLookZ = lerp(controlledPos.z, partyCoreCenter.z, cb);

    this.currentLook.x = lerp(this.currentLook.x, desiredLookX, smooth);
    this.currentLook.y = lerp(this.currentLook.y, desiredLookY, smooth);
    this.currentLook.z = lerp(this.currentLook.z, desiredLookZ, smooth);

    // Compute camera offset behind yaw
    const backX = -Math.sin(this.yaw);
    const backZ = Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = Math.sin(this.yaw);

    const actionBack = lerp(config.cameraThirdPersonDist, config.cameraShooterDist, sb);
    const actionHeight = lerp(config.cameraThirdPersonHeight, config.cameraShooterHeight, sb);
    const shoulderRight = lerp(0, 0.75, sb) * (1 - cb);

    const cmdPitchRad = (config.cameraCommandPitchDeg * Math.PI) / 180;
    const cmdDist = config.cameraCommandDist + this.zoomOffset;
    const cmdBack = Math.cos(cmdPitchRad) * cmdDist;
    const cmdHeight = Math.sin(cmdPitchRad) * cmdDist;

    const back = lerp(actionBack, cmdBack, cb);
    const height = lerp(actionHeight, cmdHeight, cb);

    const maxBound = config.arenaHalfSize + 5;
    const camX = clamp(this.currentLook.x + backX * back + rightX * shoulderRight, -maxBound, maxBound);
    const camZ = clamp(this.currentLook.z + backZ * back + rightZ * shoulderRight, -maxBound, maxBound);

    const targetFov = lerp(config.cameraThirdPersonFov, config.cameraCommandFov, cb);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.set(camX, height, camZ);
    this.camera.lookAt(this.currentLook);
  }
}

function moveToward(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(target, current + maxDelta);
  if (current > target) return Math.max(target, current - maxDelta);
  return target;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}
