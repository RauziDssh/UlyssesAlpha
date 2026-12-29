import * as THREE from 'three';
import { getActionDef } from '../config/skills';
import type { Simulation } from '../core/Simulation';
import { preloadExternalVfxTextures } from './AnimeStyle';
import {
  animateEnemyRig,
  animateHumanoidRig,
  createEnemyRig,
  createHumanoidRig,
  type EnemyRig,
  type HumanoidRig,
} from './CharacterRigs';
import { EffectsRenderer } from './Effects';
import { modelLibrary } from './ModelLibrary';

/**
 * Three.js WebGL2 3D Arena, 9-unit articulated Party, 3-tier articulated Enemies,
 * MagiRegion, Attack Telegraphs, and Command Previews.
 */
export class CharacterRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly effects: EffectsRenderer;

  private unitRigs = new Map<string, HumanoidRig>();
  private enemyRigs = new Map<string, EnemyRig>();
  private lastModelVersion = -1;
  private magiLine: THREE.Line;
  private telegraphGroup = new THREE.Group();
  private commandPreviewGroup = new THREE.Group();
  private strategyGroup = new THREE.Group();
  private floorMesh: THREE.Mesh;
  private gridHelper: THREE.GridHelper;
  private wallLine: THREE.Line;
  private currentArenaHalfSize = 20;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1220);
    this.scene.fog = new THREE.Fog(0x0b1220, 35, 90);

    // Crisp anime cel-shading lighting rig (bright key + cool sky fill + subtle magenta/cyan rim)
    const hemi = new THREE.HemisphereLight(0xf0f9ff, 0x262942, 0.85);
    this.scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.35);
    keyLight.position.set(16, 28, 14);
    this.scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.55);
    rimLight.position.set(-16, 14, -18);
    this.scene.add(rimLight);

    // Flat Arena floor + grid (dynamically resized for 40m arena vs 120m operation field)
    const floorGeo = new THREE.PlaneGeometry(40, 40);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      roughness: 0.85,
      metalness: 0.1,
    });
    this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.scene.add(this.floorMesh);

    this.gridHelper = new THREE.GridHelper(40, 20, 0x334155, 0x1e293b);
    this.gridHelper.position.y = 0.01;
    this.scene.add(this.gridHelper);

    const wallPts = [
      new THREE.Vector3(-20, 0.06, -20),
      new THREE.Vector3(20, 0.06, -20),
      new THREE.Vector3(20, 0.06, 20),
      new THREE.Vector3(-20, 0.06, 20),
      new THREE.Vector3(-20, 0.06, -20),
    ];
    this.wallLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(wallPts),
      new THREE.LineBasicMaterial({ color: 0x475569 }),
    );
    this.scene.add(this.wallLine);

    // Magi Region perimeter line
    const magiGeo = new THREE.BufferGeometry();
    const magiMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.75,
    });
    this.magiLine = new THREE.Line(magiGeo, magiMat);
    this.scene.add(this.magiLine);

    this.scene.add(this.telegraphGroup);
    this.scene.add(this.commandPreviewGroup);
    this.scene.add(this.strategyGroup);
    this.effects = new EffectsRenderer(this.scene);

    // Preload generated anime VFX textures & Blender GLB models asynchronously
    preloadExternalVfxTextures();
    modelLibrary.preloadAll();
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height);
  }

  syncAndRender(sim: Simulation, camera: THREE.PerspectiveCamera, realDt: number): void {
    this.ensureFieldScale(sim.config.arenaHalfSize);

    // Hot-swap procedural fallback rigs to Blender GLB models as soon as they finish loading
    if (modelLibrary.loadedVersion !== this.lastModelVersion) {
      this.lastModelVersion = modelLibrary.loadedVersion;
      for (const [id, rig] of this.unitRigs.entries()) {
        if (
          (!rig.usesRiggedGlb && modelLibrary.has('heroine_rigged')) ||
          (!rig.usesGlbWeapon && modelLibrary.has('charm_weapon'))
        ) {
          this.scene.remove(rig.group);
          this.unitRigs.delete(id);
        }
      }
      for (const [id, rig] of this.enemyRigs.entries()) {
        if (!rig.usesGlb) {
          this.scene.remove(rig.group);
          this.enemyRigs.delete(id);
        }
      }
    }

    const isFrozen = sim.modeManager.isSimulationFrozen() || sim.cinematicPaused;
    this.syncUnits(sim, realDt, isFrozen);
    this.syncEnemies(sim, realDt, isFrozen);
    this.syncMagiRegion(sim);
    this.syncStrategyLandmarks(sim);
    this.syncTelegraphs(sim);
    this.syncCommandPreview(sim);

    // Animate VFX in real time during active gameplay AND during time-stopped skill cut-in cinematics
    if (!sim.modeManager.isSimulationFrozen()) {
      this.effects.update(realDt);
    }

    this.renderer.render(this.scene, camera);
  }

  private ensureFieldScale(halfSize: number): void {
    if (this.currentArenaHalfSize === halfSize) return;
    this.currentArenaHalfSize = halfSize;
    const scale = halfSize / 20;
    this.floorMesh.scale.set(scale, scale, 1);
    this.gridHelper.scale.set(scale, 1, scale);
    this.wallLine.scale.set(scale, 1, scale);
    this.scene.fog = new THREE.Fog(0x0b1220, halfSize > 30 ? 55 : 35, halfSize > 30 ? 155 : 90);
  }

  private syncStrategyLandmarks(sim: Simulation): void {
    while (this.strategyGroup.children.length > 0) {
      const c = this.strategyGroup.children[0] as THREE.Mesh;
      this.strategyGroup.remove(c);
      c.geometry.dispose();
      (c.material as THREE.Material).dispose();
    }
    if (sim.gameMode !== 'operation') return;

    const op = sim.operation;
    for (const node of op.nodes) {
      const color =
        node.state === 'Controlled'
          ? 0x38bdf8
          : node.state === 'Purifying'
            ? 0xfacc15
            : node.state === 'Cleared'
              ? 0xa3e635
              : node.kind === 'boss'
                ? 0xf43f5e
                : 0xef4444;

      // Ground territory ring (5m purify radius for nests/base, 8m for boss)
      const ringR = node.kind === 'boss' ? 8.0 : op.opConfig.purifyRadius;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(ringR - 0.35, ringR, 32),
        new THREE.MeshBasicMaterial({
          color,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.65,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(node.position.x, 0.04, node.position.z);
      this.strategyGroup.add(ring);

      // Vertical landmark beacon pillar
      const isWp = op.selectedWaypointId === node.nodeId;
      const pillarH = isWp ? 14 : 7.5;
      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.65, pillarH, 10, 1, true),
        new THREE.MeshBasicMaterial({
          color: isWp ? 0xfde047 : color,
          transparent: true,
          opacity: isWp ? 0.32 : 0.2,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      pillar.position.set(node.position.x, pillarH * 0.5, node.position.z);
      this.strategyGroup.add(pillar);
    }

    // Active temporary reversal field boundary ring (18m)
    const rev = op.reversal.state;
    if (rev.active) {
      const revRing = new THREE.Mesh(
        new THREE.RingGeometry(rev.radius - 0.45, rev.radius, 48),
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.72,
        }),
      );
      revRing.rotation.x = -Math.PI / 2;
      revRing.position.set(rev.center.x, 0.07, rev.center.z);
      this.strategyGroup.add(revRing);
    }
  }

  private syncUnits(sim: Simulation, realDt: number, isFrozen: boolean): void {
    const controlledId = sim.ownership.controlledUnitId;
    const selectedActionDef = sim.modeManager.isCommandPaused()
      ? getActionDef(sim.commandController.selectedActionDefId)
      : undefined;
    const selectedAllyId = selectedActionDef?.actorId ?? null;

    for (const u of sim.units) {
      let rig = this.unitRigs.get(u.id);
      if (!rig) {
        rig = createHumanoidRig(u);
        this.unitRigs.set(u.id, rig);
        this.scene.add(rig.group);
      }

      rig.group.position.set(u.position.x, 0, u.position.z);
      rig.group.rotation.y = -u.facing;
      animateHumanoidRig(rig, u, realDt, isFrozen);

      rig.controlRing.visible = u.id === controlledId;
      rig.selectRing.visible = u.id === selectedAllyId;
    }
  }

  private syncEnemies(sim: Simulation, realDt: number, isFrozen: boolean): void {
    const aliveIds = new Set<string>();
    const activeTarget = sim.getActiveTargetEnemy();
    const cmdEnemyId = sim.modeManager.isCommandPaused()
      ? sim.commandController.selectedEnemyId
      : null;

    // Identify enemies currently in the active strike swing frame of an attack
    const swingingEnemyIds = new Set<string>();
    for (const atk of sim.attackSystem.activeAttacks) {
      if (atk.sourceIsEnemy && !atk.finished && sim.clock.simTick >= atk.activeTick) {
        swingingEnemyIds.add(atk.sourceId);
      }
    }

    for (const e of sim.enemies) {
      if (!e.isAlive) continue;
      aliveIds.add(e.id);

      let rig = this.enemyRigs.get(e.id);
      if (!rig) {
        rig = createEnemyRig(e);
        this.enemyRigs.set(e.id, rig);
        this.scene.add(rig.group);
      }

      rig.group.position.set(e.position.x, e.launchHeight, e.position.z);
      rig.group.rotation.y = -e.facing;

      // Temporarily reflect 'Attack' pose during active strike ticks if still marked Windup
      const prevState = e.state;
      if (swingingEnemyIds.has(e.id) && e.state === 'Windup') {
        e.state = 'Attack';
      }
      animateEnemyRig(rig, e, realDt, isFrozen);
      e.state = prevState;

      const isLocked = activeTarget?.id === e.id || cmdEnemyId === e.id;
      rig.lockRing.visible = isLocked;
    }

    for (const [id, rig] of this.enemyRigs.entries()) {
      if (!aliveIds.has(id)) {
        this.scene.remove(rig.group);
        this.enemyRigs.delete(id);
      }
    }
  }

  private syncMagiRegion(sim: Simulation): void {
    this.magiLine.visible = sim.config.flags.enableMagiRegion;
    if (!this.magiLine.visible) return;

    const pts = sim.partyController.magiRegion.getOutlinePoints(36);
    const vecs = pts.map((p) => new THREE.Vector3(p.x, 0.09, p.z));
    this.magiLine.geometry.dispose();
    this.magiLine.geometry = new THREE.BufferGeometry().setFromPoints(vecs);
  }

  private syncTelegraphs(sim: Simulation): void {
    while (this.telegraphGroup.children.length > 0) {
      const c = this.telegraphGroup.children[0] as THREE.Mesh;
      this.telegraphGroup.remove(c);
      c.geometry.dispose();
      (c.material as THREE.Material).dispose();
    }

    for (const atk of sim.attackSystem.activeAttacks) {
      if (!atk.sourceIsEnemy || atk.finished || !atk.isHeavy) continue;
      if (sim.clock.simTick >= atk.activeTick) continue;

      if (atk.shape === 'circle') {
        const mesh = new THREE.Mesh(
          new THREE.CircleGeometry(atk.radius, 28),
          new THREE.MeshBasicMaterial({
            color: 0xef4444,
            transparent: true,
            opacity: 0.28,
            side: THREE.DoubleSide,
          }),
        );
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(atk.targetPos.x, 0.05, atk.targetPos.z);
        this.telegraphGroup.add(mesh);
      } else {
        const mesh = new THREE.Mesh(
          new THREE.CircleGeometry(atk.range, 20, -atk.coneHalfAngleRad, atk.coneHalfAngleRad * 2),
          new THREE.MeshBasicMaterial({
            color: 0xf97316,
            transparent: true,
            opacity: 0.3,
            side: THREE.DoubleSide,
          }),
        );
        mesh.rotation.x = -Math.PI / 2;
        mesh.rotation.z = Math.atan2(atk.direction.z, atk.direction.x);
        mesh.position.set(atk.origin.x, 0.05, atk.origin.z);
        this.telegraphGroup.add(mesh);
      }
    }
  }

  private syncCommandPreview(sim: Simulation): void {
    while (this.commandPreviewGroup.children.length > 0) {
      const c = this.commandPreviewGroup.children[0] as THREE.Mesh | THREE.Line;
      this.commandPreviewGroup.remove(c);
      c.geometry.dispose();
      (c.material as THREE.Material).dispose();
    }

    if (!sim.modeManager.isCommandPaused()) return;
    if (sim.commandController.selectedActionDefId === 'global_legion_evade') {
      const origin = sim.partyController.referenceFrame.origin;
      const dir = sim.commandController.selectedDirection;
      const dest = {
        x: origin.x + dir.x * sim.config.legionEvadeDist,
        z: origin.z + dir.z * sim.config.legionEvadeDist,
      };
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(origin.x, 0.3, origin.z),
          new THREE.Vector3(dest.x, 0.3, dest.z),
        ]),
        new THREE.LineBasicMaterial({ color: 0x38bdf8 }),
      );
      this.commandPreviewGroup.add(line);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.8, 2.1, 24),
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.65,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(dest.x, 0.08, dest.z);
      this.commandPreviewGroup.add(ring);
    }
  }
}
