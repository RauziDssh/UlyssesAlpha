import * as THREE from 'three';
import type { Vec2 } from '../core/Math2D';
import { getMagicCircleTexture, getSlashArcTexture, getStarFlareTexture } from './AnimeStyle';

interface TimedEffect {
  object: THREE.Object3D;
  remaining: number;
  maxLife: number;
  kind: 'tracer' | 'ring' | 'slash' | 'custom';
  onUpdate?: (t: number) => void;
}

/**
 * Anime-Style 3D Action VFX Renderer:
 * - Additive-blended 3D glowing energy tracers & charged beams with hot white cores
 * - Starburst cross-flares & shockwave rings on hits, parries, and breaks
 * - Sharp multi-layered crescent slash arcs & dual cross-slashes
 * - Rotating luminous Magi magic circles & rising particle pillars
 * - High-speed translucent anime ghost projection with luminous slash ribbons
 * - Metallic spark bursts + Magi flash flares for CHARM mechanical weapon transforms
 */
export class EffectsRenderer {
  private readonly group = new THREE.Group();
  private effects: TimedEffect[] = [];

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
  }

  /** Glowing 3D energy tracer beam (outer colored aura + hot white core) */
  spawnTracer(from: Vec2, to: Vec2, color: number, duration = 0.28, height = 1.1): void {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const dist = Math.max(0.25, Math.hypot(dx, dz));
    const yaw = Math.atan2(dx, -dz);

    const group = new THREE.Group();
    group.position.set(from.x, height, from.z);
    group.rotation.y = -yaw;

    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.075, dist, 6), outerMat);
    outer.rotation.x = Math.PI / 2;
    outer.position.z = -dist * 0.5;

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.025, dist, 6), coreMat);
    core.rotation.x = Math.PI / 2;
    core.position.z = -dist * 0.5;

    group.add(outer, core);
    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: duration,
      maxLife: duration,
      kind: 'custom',
      onUpdate: (t) => {
        const w = Math.max(0.15, 1.15 - t * 0.9);
        outer.scale.set(w, 1, w);
        core.scale.set(w, 1, w);
        outerMat.opacity = 0.78 * (1 - t);
        coreMat.opacity = 0.95 * (1 - t);
      },
    });
  }

  /** Additive shockwave ring + anime 4-point starburst hit flare */
  spawnRing(pos: Vec2, radius: number, color: number, duration = 0.3): void {
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(Math.max(0.08, radius * 0.68), radius, 28),
      ringMat,
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.12;
    group.add(ring);

    const flareTex = getStarFlareTexture();
    let flareMat: THREE.SpriteMaterial | null = null;
    let flareSprite: THREE.Sprite | null = null;
    if (flareTex) {
      flareMat = new THREE.SpriteMaterial({
        map: flareTex,
        color,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      flareSprite = new THREE.Sprite(flareMat);
      flareSprite.position.set(0, 1.05, 0);
      const baseScale = Math.min(2.6, Math.max(0.95, radius * 1.15));
      flareSprite.scale.set(baseScale, baseScale, 1);
      group.add(flareSprite);
    }

    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: duration,
      maxLife: duration,
      kind: 'custom',
      onUpdate: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        const s = 0.65 + ease * 0.95;
        ring.scale.set(s, s, 1);
        ringMat.opacity = 0.9 * (1 - t);
        if (flareSprite && flareMat) {
          const fs = (1.15 - t * 0.55) * Math.min(2.6, Math.max(0.95, radius * 1.15));
          flareSprite.scale.set(fs, fs, 1);
          flareMat.opacity = Math.max(0, 1 - t * 1.35);
        }
      },
    });
  }

  /** Sharp anime crescent sword slash arc (colored outer crescent + white hot core) */
  spawnSlash(pos: Vec2, radius: number, color: number, duration = 0.2): void {
    const group = new THREE.Group();
    group.position.set(pos.x, 1.02, pos.z);
    group.rotation.y = (pos.x * 1.7 + pos.z * 2.3) % (Math.PI * 2);

    const slashTex = getSlashArcTexture();
    const outerMat = new THREE.MeshBasicMaterial({
      color,
      map: slashTex ?? undefined,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: slashTex ?? undefined,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const planeSize = radius * 2.1;
    const outer = new THREE.Mesh(
      slashTex
        ? new THREE.PlaneGeometry(planeSize, planeSize)
        : new THREE.RingGeometry(radius * 0.35, radius, 20, 1, -Math.PI * 0.45, Math.PI * 0.9),
      outerMat,
    );
    outer.rotation.x = -Math.PI / 2 + 0.16;

    const core = new THREE.Mesh(
      slashTex
        ? new THREE.PlaneGeometry(planeSize * 0.88, planeSize * 0.88)
        : new THREE.RingGeometry(radius * 0.55, radius * 0.92, 20, 1, -Math.PI * 0.4, Math.PI * 0.8),
      coreMat,
    );
    core.rotation.x = -Math.PI / 2 + 0.16;
    core.position.y = 0.03;

    group.add(outer, core);
    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: duration,
      maxLife: duration,
      kind: 'custom',
      onUpdate: (t) => {
        const s = 0.72 + Math.sin(Math.min(1, t * 1.4) * Math.PI * 0.5) * 0.48;
        group.scale.setScalar(s);
        group.rotation.y += 0.22;
        const fade = 1 - t;
        outerMat.opacity = 0.92 * fade;
        coreMat.opacity = 0.95 * fade * fade;
      },
    });
  }

  /**
   * High-speed anime ghost projection (dash-in -> luminous crescent slash -> rapid disengage):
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
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.62, 8), bodyMat);
    torso.position.set(0, 1.02, 0);
    torso.rotation.x = 0.32;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), bodyMat);
    head.position.set(0, 1.46, -0.1);
    const cape = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.75, 6), bodyMat);
    cape.position.set(0, 0.95, 0.25);
    cape.rotation.x = -0.65;
    ghost.add(torso, head, cape);

    const bladeGeo =
      role === 'anchor'
        ? new THREE.BoxGeometry(0.14, 0.1, 1.65)
        : new THREE.BoxGeometry(0.1, 0.08, 1.5);
    const bladeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.position.set(0.36, 1.02, -0.66);
    ghost.add(blade);

    const mid: Vec2 = {
      x: (origin.x + targetPos.x) * 0.5,
      z: (origin.z + targetPos.z) * 0.5,
    };
    this.spawnAfterimage(mid, color, lifetime * 0.7);
    this.spawnTracer(origin, targetPos, color, lifetime * 0.85, 0.9);
    this.spawnSlash(targetPos, role === 'anchor' ? 2.0 : 1.75, color, lifetime * 0.75);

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
          bodyMat.opacity = 0.82;
          bladeMat.opacity = 0.96;
        } else if (t < 0.68) {
          const swing = (t - 0.32) / 0.36;
          ghost.position.x = targetPos.x;
          ghost.position.z = targetPos.z;
          blade.rotation.y = -1.0 + swing * 2.6;
          bodyMat.opacity = 0.88;
          bladeMat.opacity = 1.0;
        } else {
          const ret = (t - 0.68) / 0.32;
          const k = 1 - ret * ret;
          ghost.position.x = origin.x + (targetPos.x - origin.x) * k;
          ghost.position.z = origin.z + (targetPos.z - origin.z) * k;
          const fade = 1 - ret;
          bodyMat.opacity = 0.75 * fade;
          bladeMat.opacity = 0.85 * fade;
        }
      },
    });
  }

  private spawnAfterimage(pos: Vec2, color: number, lifetime = 0.24): void {
    const geo = new THREE.CapsuleGeometry(0.32, 0.78, 4, 8);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      wireframe: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos.x, 0.88, pos.z);
    this.group.add(mesh);
    this.effects.push({
      object: mesh,
      remaining: lifetime,
      maxLife: lifetime,
      kind: 'custom',
      onUpdate: (t) => {
        mat.opacity = 0.45 * (1 - t);
      },
    });
  }

  /** Anime Magi Light Pillar + rotating hexagram magic circle + rising glowing motes */
  spawnLightPillar(pos: Vec2, color: number, radius = 1.1, height = 8.0, duration = 0.65): void {
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    const pillarMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.55, radius * 0.95, height, 20, 1, true),
      pillarMat,
    );
    pillar.position.y = height * 0.5;
    group.add(pillar);

    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerPillar = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.2, radius * 0.36, height, 14, 1, true),
      innerMat,
    );
    innerPillar.position.y = height * 0.5;
    group.add(innerPillar);

    const mcTex = getMagicCircleTexture();
    const circleMat = new THREE.MeshBasicMaterial({
      color,
      map: mcTex ?? undefined,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const magicCircle = new THREE.Mesh(
      mcTex
        ? new THREE.PlaneGeometry(radius * 2.8, radius * 2.8)
        : new THREE.RingGeometry(radius * 0.85, radius * 1.15, 28),
      circleMat,
    );
    magicCircle.rotation.x = -Math.PI / 2;
    magicCircle.position.y = 0.12;
    group.add(magicCircle);

    // Rising Magi motes
    const motes: Array<{ mesh: THREE.Mesh; speed: number; baseY: number }> = [];
    const moteMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const moteGeo = new THREE.OctahedronGeometry(0.11, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r = radius * (0.45 + (i % 3) * 0.25);
      const mote = new THREE.Mesh(moteGeo, moteMat);
      const baseY = 0.3 + (i % 4) * 0.45;
      mote.position.set(Math.cos(a) * r, baseY, Math.sin(a) * r);
      group.add(mote);
      motes.push({ mesh: mote, speed: 3.5 + (i % 3) * 1.5, baseY });
    }

    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: duration,
      maxLife: duration,
      kind: 'custom',
      onUpdate: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        pillar.scale.set(0.55 + ease * 0.75, 0.35 + ease * 0.95, 0.55 + ease * 0.75);
        innerPillar.scale.set(0.45 + ease * 0.6, 0.45 + ease * 0.85, 0.45 + ease * 0.6);
        pillar.rotation.y += 0.09;
        magicCircle.scale.setScalar(0.75 + ease * 0.85);
        magicCircle.rotation.z += 0.07;
        for (const m of motes) {
          m.mesh.position.y = m.baseY + t * m.speed;
          m.mesh.rotation.y += 0.2;
        }
        const fade = t < 0.68 ? 1 : 1 - (t - 0.68) / 0.32;
        pillarMat.opacity = 0.48 * fade;
        innerMat.opacity = 0.42 * fade;
        circleMat.opacity = 0.95 * fade;
        moteMat.opacity = 0.9 * fade;
      },
    });
  }

  /** Dramatic anime dual cross-slash with crescent textures + starburst burst */
  spawnCrossSlash(pos: Vec2, color: number, scale = 1.6, duration = 0.55): void {
    const group = new THREE.Group();
    group.position.set(pos.x, 1.25, pos.z);

    const slashTex = getSlashArcTexture();
    const mat1 = new THREE.MeshBasicMaterial({
      color,
      map: slashTex ?? undefined,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mat2 = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: slashTex ?? undefined,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const geo = slashTex
      ? new THREE.PlaneGeometry(3.2 * scale, 3.2 * scale)
      : new THREE.RingGeometry(0.6 * scale, 1.45 * scale, 20, 1, -Math.PI * 0.45, Math.PI * 0.9);
    const arc1 = new THREE.Mesh(geo, mat1);
    arc1.rotation.set(0.55, 0.4, 0.65);
    const arc2 = new THREE.Mesh(geo, mat2);
    arc2.rotation.set(-0.55, -0.4, -0.65);
    group.add(arc1, arc2);

    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: duration,
      maxLife: duration,
      kind: 'custom',
      onUpdate: (t) => {
        const s = 0.48 + Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5) * 1.1;
        group.scale.setScalar(s);
        arc1.rotation.z += 0.16;
        arc2.rotation.z -= 0.16;
        const fade = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
        mat1.opacity = 0.95 * fade;
        mat2.opacity = 0.98 * fade;
      },
    });
    this.spawnRing(pos, 1.85 * scale, color, duration);
  }

  /** Thick anime charged Magi beam + muzzle magic circle + impact flare */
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
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.3, dist, 12), beamMat);
    beam.rotation.x = Math.PI / 2;
    beam.position.z = -dist * 0.5;
    group.add(beam);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, dist, 8), coreMat);
    core.rotation.x = Math.PI / 2;
    core.position.z = -dist * 0.5;
    group.add(core);

    const mcTex = getMagicCircleTexture();
    let muzzleMat: THREE.MeshBasicMaterial | null = null;
    let muzzleCircle: THREE.Mesh | null = null;
    if (mcTex) {
      muzzleMat = new THREE.MeshBasicMaterial({
        color,
        map: mcTex,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      muzzleCircle = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), muzzleMat);
      muzzleCircle.position.z = -0.6;
      group.add(muzzleCircle);
    }

    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: duration,
      maxLife: duration,
      kind: 'custom',
      onUpdate: (t) => {
        const pulse = t < 0.25 ? 0.55 + (t / 0.25) * 0.95 : 1.5 - ((t - 0.25) / 0.75) * 1.05;
        beam.scale.set(pulse, 1, pulse);
        core.scale.set(pulse * 0.85, 1, pulse * 0.85);
        const fade = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
        beamMat.opacity = 0.85 * fade;
        coreMat.opacity = 0.98 * fade;
        if (muzzleCircle && muzzleMat) {
          muzzleCircle.rotation.z += 0.14;
          muzzleMat.opacity = 0.95 * fade;
        }
      },
    });
    this.spawnRing(to, 1.75, color, duration);
  }

  /** Metallic spark burst + anime starburst flare + Magi ring on CHARM weapon transform lock */
  spawnTransformSparks(pos: Vec2, magiColor: number, toRanged: boolean, isLeader: boolean): void {
    const group = new THREE.Group();
    group.position.set(pos.x, 1.08, pos.z);

    const sparkCount = isLeader ? 18 : 8;
    const sparkMeshes: Array<{ mesh: THREE.Mesh; dir: THREE.Vector3; speed: number }> = [];
    const sparkMat = new THREE.MeshBasicMaterial({
      color: toRanged ? 0xfef08a : 0xfb923c,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparkGeo = new THREE.BoxGeometry(0.032, 0.032, 0.3);

    for (let i = 0; i < sparkCount; i++) {
      const angle = (i / sparkCount) * Math.PI * 2 + (toRanged ? 0.22 : -0.22);
      const elev = 0.12 + ((i * 37) % 10) * 0.075;
      const dir = new THREE.Vector3(Math.cos(angle), elev, Math.sin(angle)).normalize();
      const mesh = new THREE.Mesh(sparkGeo, sparkMat);
      mesh.lookAt(dir);
      group.add(mesh);
      sparkMeshes.push({ mesh, dir, speed: (isLeader ? 3.1 : 1.9) + (i % 3) * 0.65 });
    }

    const flashMat = new THREE.MeshBasicMaterial({
      color: magiColor,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const flashRing = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.48, 24), flashMat);
    flashRing.rotation.x = -Math.PI / 2;
    group.add(flashRing);

    const flareTex = getStarFlareTexture();
    let flareMat: THREE.SpriteMaterial | null = null;
    let flareSprite: THREE.Sprite | null = null;
    if (flareTex) {
      flareMat = new THREE.SpriteMaterial({
        map: flareTex,
        color: toRanged ? 0x7dd3fc : 0xfdba74,
        transparent: true,
        opacity: 1.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      flareSprite = new THREE.Sprite(flareMat);
      const fSize = isLeader ? 1.85 : 1.1;
      flareSprite.scale.set(fSize, fSize, 1);
      group.add(flareSprite);
    }

    const lifetime = isLeader ? 0.36 : 0.24;
    this.group.add(group);
    this.effects.push({
      object: group,
      remaining: lifetime,
      maxLife: lifetime,
      kind: 'custom',
      onUpdate: (t) => {
        for (const s of sparkMeshes) {
          const dist = s.speed * t * 0.45;
          s.mesh.position.set(s.dir.x * dist, s.dir.y * dist - t * t * 0.48, s.dir.z * dist);
        }
        flashRing.scale.setScalar(1 + t * (isLeader ? 2.6 : 1.5));
        sparkMat.opacity = 1 - t;
        flashMat.opacity = (1 - t) * 0.9;
        if (flareSprite && flareMat) {
          const fs = (isLeader ? 1.85 : 1.1) * (1.15 - t * 0.65);
          flareSprite.scale.set(fs, fs, 1);
          flareMat.opacity = Math.max(0, 1 - t * 1.45);
        }
      },
    });
  }

  /** Converging luminous Magi energy streams from all 9 allies onto target enemy */
  spawnConvergenceLines(origins: readonly Vec2[], targetPos: Vec2, color: number, duration = 0.78): void {
    for (const o of origins) {
      this.spawnTracer(o, targetPos, color, duration, 1.25);
    }
    this.spawnLightPillar(targetPos, color, 2.3, 9.0, duration);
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
    const m = child as THREE.Mesh | THREE.Line | THREE.Sprite;
    if ('geometry' in m && m.geometry) m.geometry.dispose();
    if ('material' in m && m.material) {
      if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
      else m.material.dispose();
    }
  });
}
