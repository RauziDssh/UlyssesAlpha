import * as THREE from 'three';
import type { Vec2 } from '../core/Math2D';
import type { SimEvent } from '../core/EventBus';
import { SoundEffects } from './SoundEffects';

interface TransientEffect {
  object: THREE.Object3D;
  age: number;
  lifetime: number;
  onUpdate?: (t: number) => void;
}

export class EffectsManager {
  readonly group = new THREE.Group();
  readonly sfx = new SoundEffects();
  private effects: TransientEffect[] = [];

  /** Purely visual hitstop timer (seconds) that freezes VFX/shake without affecting 60Hz sim timers */
  visualHitstopTimer = 0;

  handleEvents(events: readonly SimEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'attack_started': {
          if (ev.sourceKind === 'unit' && ev.role) {
            if (ev.role === 'shooter') {
              this.spawnTracer(ev.origin, ev.targetPos, ev.isCombo ? 0x6bff9e : 0x3ad977, ev.isCombo ? 0.24 : 0.12);
            } else {
              this.spawnSlash(
                ev.targetPos,
                ev.role === 'anchor' ? 0x4da6ff : 0xff9f43,
                ev.isCombo ? 2.1 : 1.25,
                ev.isCombo ? 0.26 : 0.16,
              );
            }
            if (!ev.isCombo) {
              this.sfx.playAutoAttack(ev.role);
            }
          }
          break;
        }
        case 'combo_started': {
          const color =
            ev.role === 'anchor' ? 0x5bc0ff : ev.role === 'striker' ? 0xffa94d : 0x69f0ae;
          this.spawnRelayBeam(ev.origin, ev.targetPos, color);
          if (ev.role === 'striker' || ev.role === 'anchor') {
            this.spawnMeleeGhostStrike(
              ev.origin,
              ev.targetPos,
              ev.role,
              color,
              ev.ghostDurationSec ?? 0.44,
            );
          }
          this.visualHitstopTimer = 0.035;
          this.sfx.playCombo(ev.chainCount);
          break;
        }
        case 'combo_misfire': {
          this.sfx.playMisfire();
          break;
        }
        case 'attack_hit': {
          if (ev.damage > 0) {
            this.spawnImpactRing(
              ev.position,
              ev.isCombo ? 0xffe066 : 0xffffff,
              ev.isCombo ? 1.8 : 0.9,
              0.2,
            );
          }
          break;
        }
        case 'parry_success': {
          this.spawnImpactRing(ev.position, 0x66f7ff, 3.2, 0.35);
          this.spawnImpactRing(ev.position, 0xffffff, 2.0, 0.22);
          this.visualHitstopTimer = 0.055;
          this.sfx.playParry();
          break;
        }
        case 'evade_triggered': {
          if (ev.byPlayer) {
            this.sfx.playEvade();
          }
          break;
        }
        case 'striker_disengage': {
          this.spawnAfterimage(ev.origin, 0xffb366);
          this.spawnTracer(ev.origin, ev.targetSlot, 0xff9f43, 0.22);
          break;
        }
        case 'squad_evade_started': {
          this.sfx.playEvade();
          break;
        }
        case 'magi_boundary_contact': {
          this.spawnImpactRing(ev.position, 0x38bdf8, 0.85, 0.18);
          break;
        }
        case 'enemy_spawn_warning': {
          this.spawnWarningRing(ev.position, ev.kind === 'large' ? 3.5 : 1.4, 0.8);
          break;
        }
        case 'tactical_command': {
          if (ev.byPlayer) this.sfx.playTactic();
          break;
        }
        case 'wave_cleared': {
          this.sfx.playWaveClear();
          break;
        }
      }
    }
  }

  update(dt: number): void {
    if (this.visualHitstopTimer > 0) {
      this.visualHitstopTimer = Math.max(0, this.visualHitstopTimer - dt);
    }

    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.age += dt;
      const t = Math.min(1, fx.age / fx.lifetime);
      fx.onUpdate?.(t);

      if (fx.age >= fx.lifetime) {
        this.group.remove(fx.object);
        this.disposeObject(fx.object);
        this.effects.splice(i, 1);
      }
    }
  }

  private spawnTracer(from: Vec2, to: Vec2, color: number, lifetime: number): void {
    const points = [
      new THREE.Vector3(from.x, 1.0, from.z),
      new THREE.Vector3(to.x, 0.9, to.z),
    ];
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 });
    const line = new THREE.Line(geo, mat);
    this.group.add(line);
    this.effects.push({
      object: line,
      age: 0,
      lifetime,
      onUpdate: (t) => {
        mat.opacity = 1 - t;
      },
    });
  }

  private spawnRelayBeam(from: Vec2, to: Vec2, color: number): void {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.max(0.4, Math.hypot(dx, dz));
    const geo = new THREE.PlaneGeometry(0.32, len);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = -Math.atan2(dx, -dz);
    mesh.position.set((from.x + to.x) * 0.5, 0.85, (from.z + to.z) * 0.5);
    this.group.add(mesh);
    this.effects.push({
      object: mesh,
      age: 0,
      lifetime: 0.26,
      onUpdate: (t) => {
        mat.opacity = 0.8 * (1 - t);
        mesh.scale.set(1 + t * 0.8, 1, 1);
      },
    });
  }

  private spawnSlash(pos: Vec2, color: number, radius: number, lifetime: number): void {
    const geo = new THREE.RingGeometry(radius * 0.55, radius, 16, 1, 0, Math.PI * 1.1);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = Math.random() * Math.PI * 2;
    mesh.position.set(pos.x, 0.9, pos.z);
    this.group.add(mesh);
    this.effects.push({
      object: mesh,
      age: 0,
      lifetime,
      onUpdate: (t) => {
        mat.opacity = 0.9 * (1 - t);
        mesh.scale.setScalar(0.8 + t * 0.5);
      },
    });
  }

  /**
   * High-speed 3D ghost strike: zips from origin -> targetPos -> holds strike -> zips back to origin.
   */
  private spawnMeleeGhostStrike(
    origin: Vec2,
    targetPos: Vec2,
    role: 'anchor' | 'striker',
    color: number,
    lifetime: number,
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
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.38, 0.85, 6, 10), bodyMat);
    body.position.y = 0.82;
    ghost.add(body);

    const bladeGeo =
      role === 'anchor'
        ? new THREE.BoxGeometry(0.22, 0.16, 1.6)
        : new THREE.BoxGeometry(0.14, 0.14, 1.45);
    const bladeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
    });
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.position.set(0.42, 0.9, -0.5);
    ghost.add(blade);

    // Subtle speed-trail afterimage at midpoint
    const mid: Vec2 = {
      x: (origin.x + targetPos.x) * 0.5,
      z: (origin.z + targetPos.z) * 0.5,
    };
    this.spawnAfterimage(mid, color);

    this.group.add(ghost);
    this.effects.push({
      object: ghost,
      age: 0,
      lifetime,
      onUpdate: (t) => {
        // 0..0.38: high-speed dash out (ease-out)
        // 0.38..1.00: strike swing at target, then vanish (main body instantly reappears at slot)
        let k: number;
        if (t < 0.38) {
          const u = t / 0.38;
          k = 1 - (1 - u) * (1 - u);
          bodyMat.opacity = 0.88;
          bladeMat.opacity = 0.95;
        } else {
          k = 1;
          const swing = (t - 0.38) / 0.62;
          blade.rotation.y = -0.8 + swing * 2.2;
          const fadeOut = swing > 0.75 ? 1 - (swing - 0.75) / 0.25 : 1;
          bodyMat.opacity = 0.92 * fadeOut;
          bladeMat.opacity = 1.0 * fadeOut;
        }
        ghost.position.x = origin.x + (targetPos.x - origin.x) * k;
        ghost.position.z = origin.z + (targetPos.z - origin.z) * k;
      },
    });
  }

  private spawnAfterimage(pos: Vec2, color: number): void {
    const geo = new THREE.CapsuleGeometry(0.38, 0.8, 4, 8);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      wireframe: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos.x, 0.9, pos.z);
    this.group.add(mesh);
    this.effects.push({
      object: mesh,
      age: 0,
      lifetime: 0.3,
      onUpdate: (t) => {
        mat.opacity = 0.55 * (1 - t);
      },
    });
  }

  private spawnImpactRing(pos: Vec2, color: number, maxRadius: number, lifetime: number): void {
    const geo = new THREE.RingGeometry(0.3, 0.55, 24);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, 0.3, pos.z);
    this.group.add(mesh);
    this.effects.push({
      object: mesh,
      age: 0,
      lifetime,
      onUpdate: (t) => {
        const s = 0.5 + t * maxRadius * 2;
        mesh.scale.setScalar(s);
        mat.opacity = 0.95 * (1 - t);
      },
    });
  }

  private spawnWarningRing(pos: Vec2, radius: number, lifetime: number): void {
    const geo = new THREE.RingGeometry(radius * 0.75, radius, 24);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff4d6d,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, 0.08, pos.z);
    this.group.add(mesh);
    this.effects.push({
      object: mesh,
      age: 0,
      lifetime,
      onUpdate: (t) => {
        const pulse = 0.4 + 0.6 * Math.abs(Math.sin(t * Math.PI * 3));
        mat.opacity = pulse * (1 - t * 0.3);
      },
    });
  }

  private disposeObject(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).geometry) {
        (child as THREE.Mesh).geometry.dispose();
      }
      const mat = (child as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
  }

  clear(): void {
    for (const fx of this.effects) {
      this.group.remove(fx.object);
      this.disposeObject(fx.object);
    }
    this.effects = [];
  }
}
