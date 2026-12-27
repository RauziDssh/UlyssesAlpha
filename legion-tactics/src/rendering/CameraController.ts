import * as THREE from 'three';
import { clamp, lerp, type Vec2 } from '../core/Math2D';
import type { BalanceConfig, CombatMode } from '../config/balance';

/**
 * v0.4 Dual-Mode CameraController (Section 7):
 * - LeaderCombat (blend=0): 3rd-person follow behind Leader (dist 6m, height 3m, FOV 55 deg, free yaw).
 * - LegionTactical (blend=1): Oblique overview of Legion center (dist 18m, pitch 60 deg, FOV 45 deg).
 * - Smooth 0.3s transition preserving horizontal yaw; reverses cleanly mid-transition without jumps or inverted controls.
 */
export class CameraController {
  readonly camera: THREE.PerspectiveCamera;
  private currentTarget = new THREE.Vector3(0, 1.2, 10);
  private yaw = 0; // 0 = looking North (-Z)
  private modeBlend = 0; // 0 = LeaderCombat, 1 = LegionTactical
  private tacticalZoomOffset = 0;
  private readonly minZoomOffset = -6;
  private readonly maxZoomOffset = 18;

  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private rayHit = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(55, aspect, 0.4, 200);
    this.applyCameraPose(0, 0, 14, 0, 10, 6, 3, 55, 18, 60, 45, 30);
  }

  getYaw(): number {
    return this.yaw;
  }

  getModeBlend(): number {
    return this.modeBlend;
  }

  rotateYaw(deltaRad: number): void {
    if (Math.abs(deltaRad) < 1e-5) return;
    this.yaw += deltaRad;
    // Keep yaw wrapped in [-PI, PI]
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
  }

  resize(width: number, height: number): void {
    if (height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  applyZoom(delta: number): void {
    if (Math.abs(delta) < 1e-4) return;
    this.tacticalZoomOffset = clamp(
      this.tacticalZoomOffset + delta,
      this.minZoomOffset,
      this.maxZoomOffset,
    );
  }

  snapTo(targetXZ: Vec2): void {
    this.currentTarget.set(targetXZ.x, 1.1, targetXZ.z);
  }

  updateDualMode(
    mode: CombatMode,
    leaderPos: Vec2,
    legionAnchor: Vec2,
    config: BalanceConfig,
    dt: number,
  ): void {
    const cfg = config.v04;
    const targetBlend = mode === 'LegionTactical' || !cfg.enabled ? 1 : 0;
    const transSpeed = 1 / Math.max(0.05, cfg.cameraTransitionSec);

    if (this.modeBlend < targetBlend) {
      this.modeBlend = Math.min(targetBlend, this.modeBlend + transSpeed * dt);
    } else if (this.modeBlend > targetBlend) {
      this.modeBlend = Math.max(targetBlend, this.modeBlend - transSpeed * dt);
    }

    // Smoothstep for pleasant non-jumpy acceleration/deceleration
    const b = this.modeBlend * this.modeBlend * (3 - 2 * this.modeBlend);
    const smooth = 1 - Math.exp(-10 * dt);

    const desiredLookX = lerp(leaderPos.x, legionAnchor.x, b);
    const desiredLookY = lerp(1.15, 0.0, b);
    const desiredLookZ = lerp(leaderPos.z, legionAnchor.z, b);

    this.currentTarget.x = lerp(this.currentTarget.x, desiredLookX, smooth);
    this.currentTarget.y = lerp(this.currentTarget.y, desiredLookY, smooth);
    this.currentTarget.z = lerp(this.currentTarget.z, desiredLookZ, smooth);

    this.applyCameraPose(
      b,
      this.currentTarget.x,
      this.currentTarget.z,
      this.currentTarget.y,
      this.yaw,
      cfg.cameraThirdPersonDist,
      cfg.cameraThirdPersonHeight,
      cfg.cameraThirdPersonFov,
      cfg.cameraTacticalDist + this.tacticalZoomOffset,
      cfg.cameraTacticalPitchDeg,
      cfg.cameraTacticalFov,
      config.arenaHalfSize,
    );
  }

  private applyCameraPose(
    b: number,
    lookX: number,
    lookZ: number,
    lookY: number,
    yaw: number,
    tpDist: number,
    tpHeight: number,
    tpFov: number,
    tacDist: number,
    tacPitchDeg: number,
    tacFov: number,
    arenaHalfSize: number,
  ): void {
    // Third-person camera sits behind yaw (forward = (sin(yaw), -cos(yaw)), back = (-sin(yaw), cos(yaw)))
    const backX = -Math.sin(yaw);
    const backZ = Math.cos(yaw);

    const tpBack = tpDist;
    const tpY = tpHeight;

    const tacPitchRad = (tacPitchDeg * Math.PI) / 180;
    const tacBack = Math.cos(tacPitchRad) * tacDist;
    const tacY = Math.sin(tacPitchRad) * tacDist;

    const back = lerp(tpBack, tacBack, b);
    const height = lerp(tpY, tacY, b);

    // Light arena-wall camera collision avoidance in 3rd-person
    const maxCam = arenaHalfSize + 4;
    const camX = clamp(lookX + backX * back, -maxCam, maxCam);
    const camZ = clamp(lookZ + backZ * back, -maxCam, maxCam);

    const fov = lerp(tpFov, tacFov, b);
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.set(camX, height, camZ);
    this.camera.lookAt(lookX, lookY, lookZ);
  }

  raycastGround(ndc: { x: number; y: number }): Vec2 | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this.rayHit);
    if (!hit) return null;
    return { x: hit.x, z: hit.z };
  }
}
