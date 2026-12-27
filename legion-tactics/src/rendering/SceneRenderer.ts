import * as THREE from 'three';
import { lerp } from '../core/Math2D';
import type { Simulation } from '../core/Simulation';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import { CameraController } from './CameraController';
import { EffectsManager } from './Effects';

interface UnitVisual {
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  charmMat: THREE.MeshStandardMaterial;
  hpBarFill: THREE.Mesh;
  guardDome: THREE.Mesh;
  candidateRing: THREE.Mesh;
}

interface EnemyVisual {
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  hpBarFill: THREE.Mesh;
}

export class SceneRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly cameraController: CameraController;
  readonly effects = new EffectsManager();

  debugDrawEnabled = false;

  private unitVisuals = new Map<string, UnitVisual>();
  private enemyVisuals = new Map<string, EnemyVisual>();
  private zocRings = new Map<string, THREE.Mesh>();
  private frontlineLine!: THREE.Line;
  private magiOutline!: THREE.Line;
  private leaderRing!: THREE.Mesh;
  private effectiveAnchorMarker!: THREE.Mesh;
  private requestedAnchorMarker!: THREE.Mesh;
  private aimReticle!: THREE.Mesh;
  private targetLockRing!: THREE.Mesh;

  private telegraphGroup = new THREE.Group();
  private debugGroup = new THREE.Group();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f1622);
    this.scene.fog = new THREE.Fog(0x0f1622, 55, 120);

    this.cameraController = new CameraController(window.innerWidth / Math.max(1, window.innerHeight));

    this.setupLights();
    this.setupArena();
    this.setupGroundIndicators();

    this.scene.add(this.telegraphGroup);
    this.scene.add(this.debugGroup);
    this.scene.add(this.effects.group);
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height);
    this.cameraController.resize(width, height);
  }

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0xcce4ff, 0x1b2638, 0.9);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 1.0);
    dir.position.set(18, 35, 22);
    this.scene.add(dir);
  }

  private setupArena(): void {
    // 60m x 60m flat arena floor
    const floorGeo = new THREE.PlaneGeometry(60, 60);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x182233,
      roughness: 0.9,
      metalness: 0.1,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(60, 30, 0x2c3e5a, 0x202d42);
    grid.position.y = 0.01;
    this.scene.add(grid);

    // Arena boundary outline
    const borderPts = [
      new THREE.Vector3(-30, 0.05, -30),
      new THREE.Vector3(30, 0.05, -30),
      new THREE.Vector3(30, 0.05, 30),
      new THREE.Vector3(-30, 0.05, 30),
      new THREE.Vector3(-30, 0.05, -30),
    ];
    const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
    const borderLine = new THREE.Line(
      borderGeo,
      new THREE.LineBasicMaterial({ color: 0x4b6a94 }),
    );
    this.scene.add(borderLine);
  }

  private setupGroundIndicators(): void {
    // Frontline line connecting the 3 Anchors
    const flGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-6, 0.08, 10),
      new THREE.Vector3(0, 0.08, 10),
      new THREE.Vector3(6, 0.08, 10),
    ]);
    this.frontlineLine = new THREE.Line(
      flGeo,
      new THREE.LineBasicMaterial({ color: 0x4da6ff, transparent: true, opacity: 0.85 }),
    );
    this.scene.add(this.frontlineLine);

    // v0.4 MagiRegion boundary outline (subtle in LeaderCombat, crisp in LegionTactical)
    const magiGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-5, 0.09, 10),
      new THREE.Vector3(5, 0.09, 10),
    ]);
    this.magiOutline = new THREE.Line(
      magiGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 }),
    );
    this.scene.add(this.magiOutline);

    // v0.4 Fixed Leader (A2) ground ring highlight
    this.leaderRing = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.82, 24),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
    );
    this.leaderRing.rotation.x = -Math.PI / 2;
    this.leaderRing.position.y = 0.08;
    this.scene.add(this.leaderRing);

    // Effective Legion Anchor marker
    this.effectiveAnchorMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.7, 24),
      new THREE.MeshBasicMaterial({ color: 0x66e0ff, side: THREE.DoubleSide, transparent: true, opacity: 0.8 }),
    );
    this.effectiveAnchorMarker.rotation.x = -Math.PI / 2;
    this.effectiveAnchorMarker.position.y = 0.05;
    this.scene.add(this.effectiveAnchorMarker);

    // Requested Legion Anchor marker (debug)
    this.requestedAnchorMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 0.42, 16),
      new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide, transparent: true, opacity: 0.7 }),
    );
    this.requestedAnchorMarker.rotation.x = -Math.PI / 2;
    this.requestedAnchorMarker.position.y = 0.06;
    this.scene.add(this.requestedAnchorMarker);

    // Aim reticle
    this.aimReticle = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.55, 20),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.7 }),
    );
    this.aimReticle.rotation.x = -Math.PI / 2;
    this.aimReticle.position.y = 0.07;
    this.scene.add(this.aimReticle);

    // Locked target ring
    this.targetLockRing = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1.05, 24),
      new THREE.MeshBasicMaterial({ color: 0xffe066, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
    );
    this.targetLockRing.rotation.x = -Math.PI / 2;
    this.targetLockRing.position.y = 0.09;
    this.targetLockRing.visible = false;
    this.scene.add(this.targetLockRing);
  }

  resetVisuals(): void {
    for (const v of this.unitVisuals.values()) this.scene.remove(v.group);
    this.unitVisuals.clear();
    for (const v of this.enemyVisuals.values()) this.scene.remove(v.group);
    this.enemyVisuals.clear();
    for (const r of this.zocRings.values()) this.scene.remove(r);
    this.zocRings.clear();
    this.effects.clear();
  }

  render(sim: Simulation, alpha: number, dt: number): void {
    // Process events into transient VFX & SE
    const drained = sim.events.drainTickEvents();
    if (drained.length > 0) {
      this.effects.handleEvents(drained);
    }
    this.effects.update(dt);

    // Dual-mode camera tracking (LeaderCombat 3rd-person <-> LegionTactical overview)
    const leader = sim.getLeader();
    const leaderPos = leader
      ? {
          x: lerp(leader.prevPosition.x, leader.position.x, alpha),
          z: lerp(leader.prevPosition.z, leader.position.z, alpha),
        }
      : sim.legion.effectiveAnchor;

    this.cameraController.updateDualMode(
      sim.legion.combatMode,
      leaderPos,
      sim.legion.effectiveAnchor,
      sim.config,
      dt,
    );

    // Sync Leader highlight ring & MagiRegion boundary outline
    this.leaderRing.visible = sim.config.v04.enabled && Boolean(leader);
    if (leader) {
      this.leaderRing.position.set(leaderPos.x, 0.08, leaderPos.z);
    }

    this.magiOutline.visible = sim.config.v04.enabled && sim.config.v04.magiRegionEnabled;
    if (this.magiOutline.visible) {
      const outlinePts = sim.magiRegion.getOutlinePoints(36);
      const pts3 = outlinePts.map((p) => new THREE.Vector3(p.x, 0.1, p.z));
      this.magiOutline.geometry.dispose();
      this.magiOutline.geometry = new THREE.BufferGeometry().setFromPoints(pts3);
      const mat = this.magiOutline.material as THREE.LineBasicMaterial;
      mat.opacity = sim.legion.combatMode === 'LegionTactical' ? 0.9 : 0.3;
    }

    // Sync units
    const topCandId = sim.topComboCandidate?.unit.id ?? null;
    for (const u of sim.units) {
      this.syncUnit(u, alpha, u.id === topCandId);
    }

    // Sync enemies
    const aliveIds = new Set<string>();
    for (const e of sim.enemies) {
      if (!e.isAlive) continue;
      aliveIds.add(e.id);
      this.syncEnemy(e, alpha);
    }
    for (const [id, vis] of this.enemyVisuals) {
      if (!aliveIds.has(id)) {
        this.scene.remove(vis.group);
        this.enemyVisuals.delete(id);
      }
    }

    // Sync frontline line & ZOC circles
    this.syncFrontlineAndZoc(sim, alpha);

    // Sync anchor & aim indicators
    this.effectiveAnchorMarker.position.set(sim.legion.effectiveAnchor.x, 0.05, sim.legion.effectiveAnchor.z);
    this.requestedAnchorMarker.visible = this.debugDrawEnabled;
    this.requestedAnchorMarker.position.set(sim.legion.requestedAnchor.x, 0.06, sim.legion.requestedAnchor.z);
    this.aimReticle.position.set(sim.legion.aimWorldPos.x, 0.07, sim.legion.aimWorldPos.z);

    const aimedEnemy = sim.getAimedEnemy();
    if (aimedEnemy) {
      this.targetLockRing.visible = true;
      const ex = lerp(aimedEnemy.prevPosition.x, aimedEnemy.position.x, alpha);
      const ez = lerp(aimedEnemy.prevPosition.z, aimedEnemy.position.z, alpha);
      this.targetLockRing.position.set(ex, 0.09, ez);
      this.targetLockRing.scale.setScalar(Math.max(1, aimedEnemy.radius * 1.1));
    } else {
      this.targetLockRing.visible = false;
    }

    // Sync telegraphs & debug overlays
    this.syncTelegraphs(sim);
    this.syncDebugOverlay3D(sim);

    this.renderer.render(this.scene, this.cameraController.camera);
  }

  private syncUnit(u: Unit, alpha: number, isTopCandidate: boolean): void {
    let vis = this.unitVisuals.get(u.id);
    if (!vis) {
      vis = this.createUnitVisual(u);
      this.unitVisuals.set(u.id, vis);
      this.scene.add(vis.group);
    }

    const x = lerp(u.prevPosition.x, u.position.x, alpha);
    const z = lerp(u.prevPosition.z, u.position.z, alpha);
    vis.group.position.set(x, 0, z);
    vis.group.rotation.y = -u.facing;

    // While melee combo ghost is out, dim/fade the main body to convey high-speed departure
    if (u.comboGhostTimer > 0) {
      vis.bodyMat.opacity = 0.2;
      vis.charmMat.opacity = 0.16;
      vis.bodyMat.emissive.setHex(u.role === 'anchor' ? 0x38bdf8 : 0xff9f43);
      vis.bodyMat.emissiveIntensity = 0.25;
    } else {
      vis.bodyMat.opacity = 1.0;
      vis.charmMat.opacity = 1.0;
      // Highlight active combo attacker (e.g., Shooter) or Evade
      if (u.state === 'ComboAttack') {
        vis.bodyMat.emissive.setHex(0xffffff);
        vis.bodyMat.emissiveIntensity = 0.55;
      } else if (u.state === 'Evade') {
        vis.bodyMat.emissive.setHex(0x66e0ff);
        vis.bodyMat.emissiveIntensity = 0.4;
      } else {
        vis.bodyMat.emissive.setHex(0x000000);
        vis.bodyMat.emissiveIntensity = 0;
      }
    }

    vis.guardDome.visible = u.state === 'Defend' || u.guardTimer > 0;
    vis.candidateRing.visible = isTopCandidate;

    // HP bar scale
    const ratio = Math.max(0.02, u.hpRatio);
    vis.hpBarFill.scale.x = ratio;
    vis.hpBarFill.position.x = -(1 - ratio) * 0.55;
  }

  private createUnitVisual(u: Unit): UnitVisual {
    const group = new THREE.Group();
    const color =
      u.role === 'anchor' ? 0x3b82f6 : u.role === 'striker' ? 0xf97316 : 0x22c55e;

    // Capsule body (transparent enabled for ghost-strike fade)
    const bodyMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.45,
      metalness: 0.2,
      transparent: true,
      opacity: 1.0,
    });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.36, 0.85, 6, 12), bodyMat);
    body.position.y = 0.82;
    group.add(body);

    // Simplified CHARM weapon (distinct shape per role)
    const charmMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.65,
      roughness: 0.25,
      transparent: true,
      opacity: 1.0,
    });
    const charmGeo =
      u.role === 'anchor'
        ? new THREE.BoxGeometry(0.18, 0.14, 1.45) // Heavy greatsword / lance
        : u.role === 'striker'
          ? new THREE.BoxGeometry(0.1, 0.1, 1.25) // High-speed blade
          : new THREE.CylinderGeometry(0.06, 0.08, 1.35, 8); // Rifle
    const charm = new THREE.Mesh(charmGeo, charmMat);
    if (u.role === 'shooter') charm.rotation.x = Math.PI / 2;
    charm.position.set(0.42, 0.9, -0.45);
    group.add(charm);

    // Guard dome
    const guardDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.85, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0x60d5ff, transparent: true, opacity: 0.3, wireframe: true }),
    );
    guardDome.position.y = 0.85;
    guardDome.visible = false;
    group.add(guardDome);

    // Combo Candidate Ring
    const candidateRing = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 0.9, 24),
      new THREE.MeshBasicMaterial({ color: 0xffe066, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }),
    );
    candidateRing.rotation.x = -Math.PI / 2;
    candidateRing.position.y = 0.06;
    candidateRing.visible = false;
    group.add(candidateRing);

    // Floating ID + HP bar
    const hpBg = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 0.14),
      new THREE.MeshBasicMaterial({ color: 0x111827, side: THREE.DoubleSide }),
    );
    hpBg.position.set(0, 2.05, 0);
    hpBg.rotation.x = -0.6;
    group.add(hpBg);

    const hpBarFill = new THREE.Mesh(
      new THREE.PlaneGeometry(1.1, 0.1),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
    );
    hpBarFill.position.set(0, 2.06, 0.01);
    hpBarFill.rotation.x = -0.6;
    group.add(hpBarFill);

    // ID sprite label
    const labelSprite = this.createTextSprite(u.id, '#ffffff');
    labelSprite.position.set(0, 2.45, 0);
    labelSprite.scale.set(1.2, 0.6, 1);
    group.add(labelSprite);

    return { group, bodyMat, charmMat, hpBarFill, guardDome, candidateRing };
  }

  private syncEnemy(e: Enemy, alpha: number): void {
    let vis = this.enemyVisuals.get(e.id);
    if (!vis) {
      vis = this.createEnemyVisual(e);
      this.enemyVisuals.set(e.id, vis);
      this.scene.add(vis.group);
    }

    const x = lerp(e.prevPosition.x, e.position.x, alpha);
    const z = lerp(e.prevPosition.z, e.position.z, alpha);
    vis.group.position.set(x, 0, z);
    vis.group.rotation.y = -e.facing;

    if (e.state === 'stagger') {
      vis.bodyMat.emissive.setHex(0x66e0ff);
      vis.bodyMat.emissiveIntensity = 0.65;
    } else if (e.kind === 'large' && e.armorExposedTimer > 0) {
      vis.bodyMat.emissive.setHex(0xffd166);
      vis.bodyMat.emissiveIntensity = 0.6;
    } else if (e.state === 'windup') {
      vis.bodyMat.emissive.setHex(0xff4444);
      vis.bodyMat.emissiveIntensity = 0.45;
    } else {
      vis.bodyMat.emissive.setHex(0x000000);
      vis.bodyMat.emissiveIntensity = 0;
    }

    const ratio = Math.max(0.01, e.hpRatio);
    vis.hpBarFill.scale.x = ratio;
    const width = e.kind === 'large' ? 3.2 : e.kind === 'medium' ? 1.8 : 1.0;
    vis.hpBarFill.position.x = -(1 - ratio) * (width * 0.5);
  }

  private createEnemyVisual(e: Enemy): EnemyVisual {
    const group = new THREE.Group();
    let geo: THREE.BufferGeometry;
    let color: number;
    let yOffset: number;
    let barY: number;
    let barW: number;

    if (e.kind === 'small') {
      geo = new THREE.OctahedronGeometry(0.55, 0);
      color = 0xef4444;
      yOffset = 0.65;
      barY = 1.5;
      barW = 1.0;
    } else if (e.kind === 'medium') {
      geo = new THREE.DodecahedronGeometry(1.05, 0);
      color = 0xa855f7;
      yOffset = 1.15;
      barY = 2.5;
      barW = 1.8;
    } else {
      geo = new THREE.IcosahedronGeometry(2.35, 1);
      color = 0xbe123c;
      yOffset = 2.4;
      barY = 5.3;
      barW = 3.2;
    }

    const bodyMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.5,
      metalness: 0.35,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(geo, bodyMat);
    mesh.position.y = yOffset;
    group.add(mesh);

    const hpBg = new THREE.Mesh(
      new THREE.PlaneGeometry(barW + 0.08, 0.16),
      new THREE.MeshBasicMaterial({ color: 0x111827, side: THREE.DoubleSide }),
    );
    hpBg.position.set(0, barY, 0);
    hpBg.rotation.x = -0.6;
    group.add(hpBg);

    const hpBarFill = new THREE.Mesh(
      new THREE.PlaneGeometry(barW, 0.11),
      new THREE.MeshBasicMaterial({ color: 0xf87171, side: THREE.DoubleSide }),
    );
    hpBarFill.position.set(0, barY + 0.01, 0.01);
    hpBarFill.rotation.x = -0.6;
    group.add(hpBarFill);

    return { group, bodyMat, hpBarFill };
  }

  private syncFrontlineAndZoc(sim: Simulation, alpha: number): void {
    const anchors = sim.units.filter((u) => u.role === 'anchor');
    const pts: THREE.Vector3[] = [];

    for (const a of anchors) {
      const ax = lerp(a.prevPosition.x, a.position.x, alpha);
      const az = lerp(a.prevPosition.z, a.position.z, alpha);
      pts.push(new THREE.Vector3(ax, 0.08, az));

      let ring = this.zocRings.get(a.id);
      if (!ring) {
        const geo = new THREE.RingGeometry(
          sim.config.zoc.radius - 0.14,
          sim.config.zoc.radius,
          36,
        );
        const mat = new THREE.MeshBasicMaterial({
          color: 0x3b82f6,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.35,
        });
        ring = new THREE.Mesh(geo, mat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.03;
        this.zocRings.set(a.id, ring);
        this.scene.add(ring);
      }

      ring.visible = sim.config.zocEnabled;
      ring.position.set(ax, 0.03, az);
      const mat = ring.material as THREE.MeshBasicMaterial;
      if (a.frontlineStatus === 'breached') {
        mat.color.setHex(0xef4444);
        mat.opacity = 0.65;
      } else if (a.frontlineStatus === 'retreat') {
        mat.color.setHex(0xf97316);
        mat.opacity = 0.55;
      } else if (a.frontlineStatus === 'contested') {
        mat.color.setHex(0xfacc15);
        mat.opacity = 0.45;
      } else {
        mat.color.setHex(0x3b82f6);
        mat.opacity = this.debugDrawEnabled ? 0.5 : 0.28;
      }
    }

    if (pts.length >= 2) {
      this.frontlineLine.geometry.dispose();
      this.frontlineLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    }
  }

  private syncTelegraphs(sim: Simulation): void {
    // Rebuild active enemy telegraph meshes cleanly
    while (this.telegraphGroup.children.length > 0) {
      const child = this.telegraphGroup.children.pop()!;
      this.disposeMesh(child);
    }

    for (const atk of sim.activeAttacks) {
      if (atk.resolved || atk.sourceKind !== 'enemy') continue;
      const totalTicks = Math.max(1, atk.hitTick - atk.startTick);
      const progress = Math.min(1, (sim.tick - atk.startTick) / totalTicks);
      const mesh = this.createTelegraphMesh(atk, progress);
      if (mesh) this.telegraphGroup.add(mesh);
    }
  }

  private createTelegraphMesh(atk: AttackInstance, progress: number): THREE.Object3D | null {
    // Heavy/Director attacks get higher visual priority and brighter pulse than normal small attacks
    const isHeavy = Boolean(atk.isHeavy);
    const color = atk.parryable
      ? isHeavy
        ? 0xfbbf24
        : 0xd97706
      : isHeavy
        ? 0xff2e54
        : 0xef4444;
    const opacity = isHeavy ? 0.34 + progress * 0.48 : 0.16 + progress * 0.28;

    if (atk.shape === 'circle' || atk.shape === 'point') {
      const r = atk.shape === 'point' ? Math.max(1.0, atk.radius * 0.65) : atk.radius;
      const geo = new THREE.CircleGeometry(r, 28);
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(atk.targetPos.x, 0.04, atk.targetPos.z);
      return mesh;
    }

    if (atk.shape === 'cone') {
      const geo = new THREE.CircleGeometry(atk.radius, 24, -atk.arcRad * 0.5, atk.arcRad);
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = Math.PI / 2 - atk.heading;
      mesh.position.set(atk.origin.x, 0.04, atk.origin.z);
      return mesh;
    }

    if (atk.shape === 'rect') {
      const geo = new THREE.PlaneGeometry(atk.width, atk.length);
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = -atk.heading;
      const midX = (atk.origin.x + atk.targetPos.x) * 0.5;
      const midZ = (atk.origin.z + atk.targetPos.z) * 0.5;
      mesh.position.set(midX, 0.04, midZ);
      return mesh;
    }

    return null;
  }

  private syncDebugOverlay3D(sim: Simulation): void {
    while (this.debugGroup.children.length > 0) {
      const child = this.debugGroup.children.pop()!;
      this.disposeMesh(child);
    }

    // Always show subtle RingDefense perimeter when RingDefense is active
    if (sim.legion.isRingDefenseActive) {
      const ringGeo = new THREE.RingGeometry(
        sim.config.ringDefense.outerRadius - 0.12,
        sim.config.ringDefense.outerRadius,
        40,
      );
      const ringMesh = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.45,
        }),
      );
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.set(sim.legion.effectiveAnchor.x, 0.04, sim.legion.effectiveAnchor.z);
      this.debugGroup.add(ringMesh);
    }

    if (!this.debugDrawEnabled) return;

    // Debug: 8 Threat Sectors around Legion Anchor
    const enc = sim.legion.getEncirclementSnapshot();
    const N = sim.config.encirclement.sectorCount;
    const threatR = sim.config.encirclement.threatRadius;
    for (let i = 0; i < N; i++) {
      const angle = (i / N) * Math.PI * 2;
      const active = enc.sectorWeights[i] >= sim.config.encirclement.minSectorThreatWeight;
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(sim.legion.effectiveAnchor.x, 0.06, sim.legion.effectiveAnchor.z),
          new THREE.Vector3(
            sim.legion.effectiveAnchor.x + Math.sin(angle) * threatR,
            0.06,
            sim.legion.effectiveAnchor.z - Math.cos(angle) * threatR,
          ),
        ]),
        new THREE.LineBasicMaterial({
          color: active ? 0xf87171 : 0x334155,
          transparent: true,
          opacity: active ? 0.75 : 0.3,
        }),
      );
      this.debugGroup.add(line);
    }

    // Debug: v0.3 Engagement/Reserve slots & Active Breaches
    if (sim.config.crowdAI.enabled) {
      for (const slot of sim.engagementSlots.getSlots()) {
        if (!slot.reservedByEnemyId) continue;
        const dot = new THREE.Mesh(
          new THREE.CircleGeometry(slot.kind === 'engage' ? 0.24 : 0.16, 10),
          new THREE.MeshBasicMaterial({
            color: slot.kind === 'engage' ? 0xf59e0b : 0x64748b,
            side: THREE.DoubleSide,
          }),
        );
        dot.rotation.x = -Math.PI / 2;
        dot.position.set(slot.position.x, 0.06, slot.position.z);
        this.debugGroup.add(dot);
      }

      for (const breach of sim.breachSystem.getActiveBreaches()) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(breach.gapWidth * 0.4, breach.gapWidth * 0.55, 20),
          new THREE.MeshBasicMaterial({
            color: 0xe879f9,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.85,
          }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(breach.gapCenter.x, 0.08, breach.gapCenter.z);
        this.debugGroup.add(ring);
      }
    }

    // Draw formation slots, sightlines, and movement trails
    for (const u of sim.units) {
      const slotMarker = new THREE.Mesh(
        new THREE.RingGeometry(0.18, 0.28, 12),
        new THREE.MeshBasicMaterial({ color: 0x94a3b8, side: THREE.DoubleSide }),
      );
      slotMarker.rotation.x = -Math.PI / 2;
      slotMarker.position.set(u.slot.x, 0.05, u.slot.z);
      this.debugGroup.add(slotMarker);

      // Trail
      const trail = sim.telemetry.trails.get(u.id);
      if (trail && trail.length > 1) {
        const pts = trail.map((p) => new THREE.Vector3(p.x, 0.07, p.z));
        const trailColor =
          u.role === 'anchor' ? 0x3b82f6 : u.role === 'striker' ? 0xf97316 : 0x22c55e;
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(pts),
          new THREE.LineBasicMaterial({ color: trailColor, transparent: true, opacity: 0.6 }),
        );
        this.debugGroup.add(line);
      }

      // Sightline to current attack target
      if (u.targetId) {
        const target = sim.enemies.find((e) => e.id === u.targetId && e.isAlive);
        if (target) {
          const line = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([
              new THREE.Vector3(u.position.x, 0.9, u.position.z),
              new THREE.Vector3(target.position.x, 0.9, target.position.z),
            ]),
            new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.35 }),
          );
          this.debugGroup.add(line);
        }
      }
    }
  }

  private createTextSprite(text: string, color: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(24, 10, 80, 44);
    ctx.fillStyle = color;
    ctx.fillText(text, 64, 34);

    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
    return new THREE.Sprite(mat);
  }

  private disposeMesh(obj: THREE.Object3D): void {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) mat.dispose();
  }
}
