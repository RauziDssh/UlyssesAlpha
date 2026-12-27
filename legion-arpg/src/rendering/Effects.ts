import * as THREE from 'three';
import type { Vec2 } from '../core/Math2D';

interface TimedEffect {
  object: THREE.Object3D;
  remaining: number;
  maxLife: number;
  kind: 'tracer' | 'ring' | 'slash' | 'custom';
  onUpdate?: (t: number) => void;
}

/**
 * Lightweight procedural Three.js VFX for co-op readability (Section 15.4):
 * - Color-coded tracers distinguishing Manual Relay (cyan), Auto Link (emerald), Command (violet), and Shots (yellow)
 * - Fast melee ghost projection (dash-in -> slash -> rapid disengage back to mid-line body)
 * - Hit rings, parry flashes, and evade trails
 */
export class EffectsRenderer {
  private readonly group = new THREE.Group();
  private effects: TimedEffect[] = [];

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
  }

  spawnTracer(from: Vec2, to: Vec2, color: number, duration = 0.28, height = 1.1): void {
    const pts = [
      new THREE.Vector3(from.x, height, from.z),
      new THREE.Vector3(to.x, height, to.z),
    ];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 });
    const line = new THREE.Line(geo, mat);
    this.group.add(line);
    this.effects.push({ object: line, remaining: duration, maxLife: duration, kind: 'tracer' });
  }

  spawnRing(pos: Vec2, radius: number, color: number, duration = 0.3): void {
    const geo = new THREE.RingGeometry(Math.max(0.1, radius * 0.7), radius, 24);
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, 0.08, pos.z);
    this.group.add(mesh);
    this.effects.push({ object: mesh, remaining: duration, maxLife: duration, kind: 'ring' });
  }

  spawnSlash(pos: Vec2, radius: number, color: number, duration = 0.18): void {
    const geo = new THREE.RingGeometry(radius * 0.35, radius, 16, 1, -Math.PI * 0.4, Math.PI * 0.8);
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.75,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, 0.9, pos.z);
    this.group.add(mesh);
    this.effects.push({ object: mesh, remaining: duration, maxLife: duration, kind: 'slash' });
  }

  /**
   * High-speed ghost projection (ported from legion-tactics & tuned for rapid melee -> disengage):
   * 0.00..0.32: rapid dash out from formation position to strikePos
   * 0.32..0.68: quick blade slash at strikePos
   * 0.68..1.00: rapid disengage snap back toward origin while fading out
   */
  spawnMeleeGhostStrike(
    origin: Vec2,
    targetPos: Vec2,
    role: 'anchor' | 'striker',
    color: number,
    lifetime = 0.34,
  ): void {
    const ghost = new THREE.Group();
    const facing = Math.atan2(targetPos.x - origin.x, -(targetPos.z - origin.z));
    ghost.rotation.y = -facing;
    ghost.position.set(origin.x, 0, origin.z);

    const bodyMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
    });
    // Stylized leaning humanoid silhouette (torso + head + legs)
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.56, 0.24), bodyMat);
    torso.position.set(0, 1.02, 0);
    torso.rotation.x = 0.28;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), bodyMat);
    head.position.set(0, 1.46, -0.08);
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.68, 0.14), bodyMat);
    legL.position.set(-0.12, 0.42, 0.14);
    legL.rotation.x = -0.35;
    const legR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.68, 0.14), bodyMat);
    legR.position.set(0.12, 0.42, -0.14);
    legR.rotation.x = 0.35;
    ghost.add(torso, head, legL, legR);

    const bladeGeo =
      role === 'anchor'
        ? new THREE.BoxGeometry(0.2, 0.12, 1.55)
        : new THREE.BoxGeometry(0.12, 0.1, 1.45);
    const bladeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.position.set(0.36, 1.02, -0.62);
    ghost.add(blade);

    // Midpoint wireframe afterimage & dash trail
    const mid: Vec2 = {
      x: (origin.x + targetPos.x) * 0.5,
      z: (origin.z + targetPos.z) * 0.5,
    };
    this.spawnAfterimage(mid, color, lifetime * 0.7);
    this.spawnTracer(origin, targetPos, color, lifetime * 0.85, 0.85);

    this.group.add(ghost);
    this.effects.push({
      object: ghost,
      remaining: lifetime,
      maxLife: lifetime,
      kind: 'custom',
      onUpdate: (t) => {
        if (t < 0.32) {
          const u = t / 0.32;
          const k = 1 - (1 - u) * (1 - u);
          ghost.position.x = origin.x + (targetPos.x - origin.x) * k;
          ghost.position.z = origin.z + (targetPos.z - origin.z) * k;
          bodyMat.opacity = 0.88;
          bladeMat.opacity = 0.95;
        } else if (t < 0.68) {
          const swing = (t - 0.32) / 0.36;
          ghost.position.x = targetPos.x;
          ghost.position.z = targetPos.z;
          blade.rotation.y = -0.9 + swing * 2.4;
          bodyMat.opacity = 0.92;
          bladeMat.opacity = 1.0;
        } else {
          // Rapid disengage back toward origin
          const ret = (t - 0.68) / 0.32;
          const k = 1 - ret * ret;
          ghost.position.x = origin.x + (targetPos.x - origin.x) * k;
          ghost.position.z = origin.z + (targetPos.z - origin.z) * k;
          const fade = 1 - ret;
          bodyMat.opacity = 0.78 * fade;
          bladeMat.opacity = 0.85 * fade;
        }
      },
    });
  }

  private spawnAfterimage(pos: Vec2, color: number, lifetime = 0.24): void {
    const geo = new THREE.CapsuleGeometry(0.36, 0.78, 4, 8);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.5,
      wireframe: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos.x, 0.85, pos.z);
    this.group.add(mesh);
    this.effects.push({
      object: mesh,
      remaining: lifetime,
      maxLife: lifetime,
      kind: 'custom',
      onUpdate: (t) => {
        mat.opacity = 0.5 * (1 - t);
      },
    });
  }

  /** Dramatic vertical light pillar + expanding magic circle (buffs, heals, finishers) */
  spawnLightPillar(pos: Vec2, color: number, radius = 1.1, height = 7.5, duration = 0.6): void {
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    const pillarMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.55, radius, height, 18, 1, true),
      pillarMat,
    );
    pillar.position.y = height * 0.5;
    group.add(pillar);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.85, radius * 1.15, 28), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.1;
    group.add(ring);

    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: duration,
      maxLife: duration,
      kind: 'custom',
      onUpdate: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        pillar.scale.set(0.6 + ease * 0.7, 0.4 + ease * 0.9, 0.6 + ease * 0.7);
        pillar.rotation.y += 0.08;
        ring.scale.setScalar(0.8 + ease * 1.1);
        ring.rotation.z += 0.06;
        const fade = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        pillarMat.opacity = 0.42 * fade;
        ringMat.opacity = 0.9 * fade;
      },
    });
  }

  /** Dramatic crossed dual slash arcs + impact burst (melee unique skills & GlobalCombo finish) */
  spawnCrossSlash(pos: Vec2, color: number, scale = 1.6, duration = 0.55): void {
    const group = new THREE.Group();
    group.position.set(pos.x, 1.2, pos.z);

    const mat1 = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const mat2 = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
    });

    const arcGeo = new THREE.RingGeometry(0.6 * scale, 1.45 * scale, 20, 1, -Math.PI * 0.45, Math.PI * 0.9);
    const arc1 = new THREE.Mesh(arcGeo, mat1);
    arc1.rotation.set(0.55, 0.4, 0.65);
    const arc2 = new THREE.Mesh(arcGeo, mat2);
    arc2.rotation.set(-0.55, -0.4, -0.65);
    group.add(arc1, arc2);

    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: duration,
      maxLife: duration,
      kind: 'custom',
      onUpdate: (t) => {
        const s = 0.45 + Math.sin(Math.min(1, t * 1.5) * Math.PI * 0.5) * 1.15;
        group.scale.setScalar(s);
        arc1.rotation.z += 0.14;
        arc2.rotation.z -= 0.14;
        const fade = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
        mat1.opacity = 0.92 * fade;
        mat2.opacity = 0.95 * fade;
      },
    });
    this.spawnRing(pos, 1.8 * scale, color, duration);
  }

  /** Thick charged beam + muzzle convergence ring (ranged unique skills) */
  spawnChargeBeam(from: Vec2, to: Vec2, color: number, duration = 0.52): void {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const dist = Math.max(0.5, Math.hypot(dx, dz));
    const yaw = Math.atan2(dx, -dz);

    const group = new THREE.Group();
    group.position.set(from.x, 1.15, from.z);
    group.rotation.y = -yaw;

    const beamMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, dist, 10), beamMat);
    beam.rotation.x = Math.PI / 2;
    beam.position.z = -dist * 0.5;
    group.add(beam);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, dist, 8), coreMat);
    core.rotation.x = Math.PI / 2;
    core.position.z = -dist * 0.5;
    group.add(core);

    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: duration,
      maxLife: duration,
      kind: 'custom',
      onUpdate: (t) => {
        const pulse = t < 0.3 ? 0.5 + (t / 0.3) * 0.9 : 1.4 - ((t - 0.3) / 0.7) * 0.9;
        beam.scale.set(pulse, 1, pulse);
        const fade = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
        beamMat.opacity = 0.88 * fade;
        coreMat.opacity = 0.95 * fade;
      },
    });
    this.spawnRing(to, 1.6, color, duration);
  }

  /** Metallic spark burst + Magi flash ring on CHARM weapon transform lock! */
  spawnTransformSparks(pos: Vec2, magiColor: number, toRanged: boolean, isLeader: boolean): void {
    const group = new THREE.Group();
    group.position.set(pos.x, 1.05, pos.z);

    const sparkCount = isLeader ? 14 : 7;
    const sparkMeshes: Array<{ mesh: THREE.Mesh; dir: THREE.Vector3; speed: number }> = [];
    const sparkMat = new THREE.MeshBasicMaterial({
      color: toRanged ? 0xfef08a : 0xfb923c,
      transparent: true,
      opacity: 1.0,
    });
    const sparkGeo = new THREE.BoxGeometry(0.035, 0.035, 0.22);

    for (let i = 0; i < sparkCount; i++) {
      const angle = (i / sparkCount) * Math.PI * 2 + (toRanged ? 0.2 : -0.2);
      const elev = 0.15 + ((i * 37) % 10) * 0.07;
      const dir = new THREE.Vector3(Math.cos(angle), elev, Math.sin(angle)).normalize();
      const mesh = new THREE.Mesh(sparkGeo, sparkMat);
      mesh.lookAt(dir);
      group.add(mesh);
      sparkMeshes.push({ mesh, dir, speed: (isLeader ? 2.6 : 1.7) + (i % 3) * 0.55 });
    }

    const flashMat = new THREE.MeshBasicMaterial({
      color: magiColor,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const flashRing = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.42, 20), flashMat);
    flashRing.rotation.x = -Math.PI / 2;
    group.add(flashRing);

    const lifetime = isLeader ? 0.34 : 0.24;
    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: lifetime,
      maxLife: lifetime,
      kind: 'custom',
      onUpdate: (t) => {
        for (const s of sparkMeshes) {
          const dist = s.speed * t * 0.42;
          s.mesh.position.set(
            s.dir.x * dist,
            s.dir.y * dist - t * t * 0.45,
            s.dir.z * dist,
          );
        }
        flashRing.scale.setScalar(1 + t * (isLeader ? 2.4 : 1.4));
        sparkMat.opacity = 1 - t;
        flashMat.opacity = (1 - t) * 0.85;
      },
    });
  }

  /** Converging energy links from all 9 allies onto target enemy (Global Legion Combo launch) */
  spawnConvergenceLines(origins: readonly Vec2[], targetPos: Vec2, color: number, duration = 0.78): void {
    for (const o of origins) {
      this.spawnTracer(o, targetPos, color, duration, 1.25);
    }
    this.spawnLightPillar(targetPos, color, 2.2, 8.5, duration);
  }

  update(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.remaining -= dt;
      if (fx.remaining <= 0) {
        this.group.remove(fx.object);
        disposeObject(fx.object);
        this.effects.splice(i, 1);
        continue;
      }
      const progress = 1 - fx.remaining / fx.maxLife;
      const ratio = fx.remaining / fx.maxLife;
      if (fx.onUpdate) {
        fx.onUpdate(progress);
        continue;
      }
      if (fx.kind === 'ring') {
        const scale = 1 + progress * 0.6;
        fx.object.scale.set(scale, scale, 1);
      }
      const mat = (fx.object as THREE.Mesh | THREE.Line).material as THREE.Material & {
        opacity?: number;
      };
      if (mat && typeof mat.opacity === 'number') {
        mat.opacity = ratio * 0.9;
      }
    }
  }

  clear(): void {
    for (const fx of this.effects) {
      this.group.remove(fx.object);
      disposeObject(fx.object);
    }
    this.effects.length = 0;
  }
}

function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const m = child as THREE.Mesh | THREE.Line;
    if (m.geometry) m.geometry.dispose();
    if (m.material) {
      if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
      else m.material.dispose();
    }
  });
}
