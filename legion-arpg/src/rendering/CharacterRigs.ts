import * as THREE from 'three';
import type { UnitRole } from '../config/balance';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import {
  addAnimeOutline,
  createAnimeShaderMaterial,
  getAnimeFaceTexture,
  getMagicCircleTexture,
  setAnimeMaterialState,
  type AnimeMaterial,
} from './AnimeStyle';
import { modelLibrary, type ModelKey } from './ModelLibrary';

export interface TransformingWeaponRig {
  pivot: THREE.Group;
  bladeUpper: THREE.Object3D;
  bladeLower: THREE.Object3D;
  barrelSlide: THREE.Object3D;
  wingL: THREE.Object3D;
  wingR: THREE.Object3D;
  magiCore: THREE.Object3D;
  coreMat: AnimeMaterial;
}

export interface HumanoidRig {
  group: THREE.Group;
  pelvis: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  capeOrTail: THREE.Object3D;
  hairTail: THREE.Object3D | null;
  weapon: TransformingWeaponRig;
  primaryMats: AnimeMaterial[];
  controlRing: THREE.Mesh;
  selectRing: THREE.Mesh;
  animPhase: number;
  lastAttackTimer: number;
  usesGlbWeapon: boolean;
  usesRiggedGlb: boolean;
  mixer: THREE.AnimationMixer | null;
  actions: Map<string, THREE.AnimationAction>;
  activeClipName: string;
  lastComboStep: number;
  bones: {
    upperArmR: THREE.Object3D | null;
    forearmR: THREE.Object3D | null;
    handR: THREE.Object3D | null;
    cape: THREE.Object3D | null;
    hairTail: THREE.Object3D | null;
  };
}

export interface EnemyRig {
  group: THREE.Group;
  bodyPivot: THREE.Object3D;
  headPivot: THREE.Object3D;
  leftArm: THREE.Object3D | null;
  rightArm: THREE.Object3D | null;
  legs: THREE.Object3D[];
  wings: THREE.Object3D[];
  coreRing: THREE.Object3D | null;
  weakPointMesh: THREE.Object3D | null;
  bindRing: THREE.Mesh;
  lockRing: THREE.Mesh;
  primaryMats: AnimeMaterial[];
  animPhase: number;
  usesGlb: boolean;
}

interface CharacterAppearance {
  hairColor: number;
  eyeColor: number;
  uniformColor: number;
  trimColor: number;
  hairStyle: 'long' | 'ponytail' | 'twintail' | 'bob';
}

const APPEARANCE_BY_ID: Record<string, CharacterAppearance> = {
  A2: {
    hairColor: 0xfff1c1,
    eyeColor: 0x2563eb,
    uniformColor: 0xf8fafc,
    trimColor: 0xfacc15,
    hairStyle: 'long',
  },
  A1: {
    hairColor: 0x93c5fd,
    eyeColor: 0x1d4ed8,
    uniformColor: 0xe2e8f0,
    trimColor: 0x3b82f6,
    hairStyle: 'bob',
  },
  A3: {
    hairColor: 0xa5b4fc,
    eyeColor: 0x4f46e5,
    uniformColor: 0xe2e8f0,
    trimColor: 0x38bdf8,
    hairStyle: 'twintail',
  },
  S1: {
    hairColor: 0xfb7185,
    eyeColor: 0xe11d48,
    uniformColor: 0x1e293b,
    trimColor: 0xf43f5e,
    hairStyle: 'ponytail',
  },
  S2: {
    hairColor: 0xfda4af,
    eyeColor: 0xdb2777,
    uniformColor: 0x27273a,
    trimColor: 0xf97316,
    hairStyle: 'twintail',
  },
  S3: {
    hairColor: 0xfdba74,
    eyeColor: 0xd97706,
    uniformColor: 0x1e293b,
    trimColor: 0xf59e0b,
    hairStyle: 'bob',
  },
  R1: {
    hairColor: 0x6ee7b7,
    eyeColor: 0x059669,
    uniformColor: 0xf1f5f9,
    trimColor: 0x10b981,
    hairStyle: 'long',
  },
  R2: {
    hairColor: 0x67e8f9,
    eyeColor: 0x0284c7,
    uniformColor: 0xf1f5f9,
    trimColor: 0x06b6d4,
    hairStyle: 'twintail',
  },
  R3: {
    hairColor: 0xd8b4fe,
    eyeColor: 0x7c3aed,
    uniformColor: 0xf1f5f9,
    trimColor: 0xa855f7,
    hairStyle: 'ponytail',
  },
};

function getAppearance(u: Unit): CharacterAppearance {
  return (
    APPEARANCE_BY_ID[u.id] ?? {
      hairColor: 0xcbd5e1,
      eyeColor: u.accentColor,
      uniformColor: 0xf1f5f9,
      trimColor: u.accentColor,
      hairStyle: 'ponytail',
    }
  );
}

/**
 * Helper to mount the transforming CHARM weapon (GLB if available, procedural fallback otherwise)
 * onto any parent hand/arm object.
 */
function buildTransformingCharmWeapon(
  parent: THREE.Object3D,
  u: Unit,
  app: CharacterAppearance,
  inkColor: number,
  primaryMats: AnimeMaterial[],
  isBoneMount: boolean,
): { weapon: TransformingWeaponRig; usesGlbWeapon: boolean } {
  const weaponPivot = new THREE.Group();
  if (isBoneMount) {
    // Hand_R bone +Y points along the forearm/hand direction; +PI/2 around X maps weapon forward (-Z) -> +Y!
    // Thus when the arm aims forward in Ranged mode, the rifle barrel points straight forward,
    // and during Melee swings the blade extends naturally along the arm arc.
    weaponPivot.position.set(0, 0.04, 0.0);
    weaponPivot.rotation.set(Math.PI * 0.5, 0, 0);
  } else {
    weaponPivot.position.set(0, -0.42, -0.12);
  }
  parent.add(weaponPivot);

  const glbWeapon = modelLibrary.instantiate('charm_weapon', {
    isEnemy: false,
    accentHex: app.trimColor,
    outlineColor: inkColor,
    outlineThickness: 1.06,
  });

  const fallbackGlow = createAnimeShaderMaterial({
    color: app.trimColor,
    kind: 'metal',
    emissive: app.trimColor,
    emissiveIntensity: 0.7,
    rimColor: app.trimColor,
  });

  if (glbWeapon) {
    const scaleFactor = u.role === 'anchor' ? 1.12 : u.role === 'striker' ? 1.02 : 0.92;
    glbWeapon.root.scale.setScalar(scaleFactor);
    weaponPivot.add(glbWeapon.root);
    primaryMats.push(...glbWeapon.animeMats);

    return {
      usesGlbWeapon: true,
      weapon: {
        pivot: weaponPivot,
        bladeUpper: glbWeapon.root.getObjectByName('BladeUpper') ?? new THREE.Group(),
        bladeLower: glbWeapon.root.getObjectByName('BladeLower') ?? new THREE.Group(),
        barrelSlide: glbWeapon.root.getObjectByName('BarrelSlide') ?? new THREE.Group(),
        wingL: glbWeapon.root.getObjectByName('WingL') ?? new THREE.Group(),
        wingR: glbWeapon.root.getObjectByName('WingR') ?? new THREE.Group(),
        magiCore: glbWeapon.root.getObjectByName('MagiCore') ?? new THREE.Group(),
        coreMat: glbWeapon.coreMat ?? fallbackGlow,
      },
    };
  }

  // Procedural fallback weapon
  const metalMat = createAnimeShaderMaterial({ color: 0xe2e8f0, kind: 'metal', rimColor: app.trimColor });
  const gunmetalMat = createAnimeShaderMaterial({ color: 0x28324a, kind: 'metal', rimColor: app.trimColor });
  const accentMat = createAnimeShaderMaterial({ color: app.trimColor, kind: 'cloth', rimColor: 0xffffff });
  const bladeEdgeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.96 });
  primaryMats.push(metalMat, gunmetalMat, accentMat, fallbackGlow);

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.58), gunmetalMat);
  receiver.position.set(0, 0, -0.26);
  addAnimeOutline(receiver, 1.08, inkColor);

  const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.045, 0.52), metalMat);
  railTop.position.set(0, 0.085, -0.28);
  addAnimeOutline(railTop, 1.08, inkColor);

  const magiCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), fallbackGlow);
  magiCore.position.set(0, 0.01, -0.34);
  weaponPivot.add(receiver, railTop, magiCore);

  const bladeLen = u.role === 'anchor' ? 1.32 : u.role === 'striker' ? 1.18 : 0.96;

  const bladeUpper = new THREE.Group();
  const buBody = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.055, bladeLen), metalMat);
  buBody.position.z = -bladeLen * 0.5;
  addAnimeOutline(buBody, 1.08, inkColor);
  const buTip = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.28, 4), metalMat);
  buTip.rotation.x = -Math.PI / 2;
  buTip.position.z = -bladeLen - 0.14;
  addAnimeOutline(buTip, 1.08, inkColor);
  const buGlow = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.072, bladeLen * 0.94), bladeEdgeMat);
  buGlow.position.set(0, 0.015, -bladeLen * 0.52);
  bladeUpper.add(buBody, buTip, buGlow);
  bladeUpper.position.set(0, 0.055, -0.18);
  weaponPivot.add(bladeUpper);

  const bladeLower = new THREE.Group();
  const blBody = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.045, bladeLen * 0.85), gunmetalMat);
  blBody.position.z = -bladeLen * 0.42;
  addAnimeOutline(blBody, 1.08, inkColor);
  const blGlow = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.058, bladeLen * 0.8), fallbackGlow);
  blGlow.position.set(0, -0.012, -bladeLen * 0.42);
  bladeLower.add(blBody, blGlow);
  bladeLower.position.set(0, -0.055, -0.18);
  weaponPivot.add(bladeLower);

  const barrelSlide = new THREE.Group();
  const barrelMain = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.042, 1.05, 8), metalMat);
  barrelMain.rotation.x = Math.PI / 2;
  barrelMain.position.set(0, 0, -0.5);
  addAnimeOutline(barrelMain, 1.09, inkColor);
  const muzzleBrake = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.16), gunmetalMat);
  muzzleBrake.position.set(0, 0, -1.02);
  addAnimeOutline(muzzleBrake, 1.09, inkColor);
  const muzzleGlow = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), fallbackGlow);
  muzzleGlow.position.set(0, 0, -1.1);
  barrelSlide.add(barrelMain, muzzleBrake, muzzleGlow);
  weaponPivot.add(barrelSlide);

  const wingL = new THREE.Group();
  const wLPlate = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.045, 0.4), accentMat);
  addAnimeOutline(wLPlate, 1.08, inkColor);
  wingL.add(wLPlate);
  wingL.position.set(-0.11, 0, -0.34);

  const wingR = new THREE.Group();
  const wRPlate = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.045, 0.4), accentMat);
  addAnimeOutline(wRPlate, 1.08, inkColor);
  wingR.add(wRPlate);
  wingR.position.set(0.11, 0, -0.34);
  weaponPivot.add(wingL, wingR);

  return {
    usesGlbWeapon: false,
    weapon: {
      pivot: weaponPivot,
      bladeUpper,
      bladeLower,
      barrelSlide,
      wingL,
      wingR,
      magiCore,
      coreMat: fallbackGlow,
    },
  };
}

/**
 * Builds an anime cel-shaded articulated humanoid rig:
 * - Primary path (Step 2): Blender-rigged SkinnedMesh heroine with 11 Action clips driven by
 *   Three.js AnimationMixer crossfades + Hand_R mounted transforming CHARM weapon + procedural overlays.
 * - Fallback path (Step 1): Multi-joint procedural anime rig with smooth damped interpolation.
 */
export function createHumanoidRig(u: Unit): HumanoidRig {
  const group = new THREE.Group();
  const primaryMats: AnimeMaterial[] = [];
  const app = getAppearance(u);
  const inkColor = 0x121326;

  // Ground rings (shared by rigged & fallback paths)
  const controlRing = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.82, 28),
    new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    }),
  );
  controlRing.rotation.x = -Math.PI / 2;
  controlRing.position.y = 0.05;
  group.add(controlRing);

  const selectRing = new THREE.Mesh(
    new THREE.RingGeometry(0.85, 1.12, 28),
    new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    }),
  );
  selectRing.rotation.x = -Math.PI / 2;
  selectRing.position.y = 0.06;
  selectRing.visible = false;
  group.add(selectRing);

  // Try Blender rigged SkinnedMesh + AnimationMixer first!
  const rigged = modelLibrary.instantiateRiggedHeroine(
    {
      uniformColor: app.uniformColor,
      trimColor: app.trimColor,
      hairColor: app.hairColor,
      eyeColor: app.eyeColor,
      isLeader: u.isLeader,
    },
    inkColor,
  );

  if (rigged) {
    group.add(rigged.root);
    primaryMats.push(...rigged.animeMats);

    const mixer = new THREE.AnimationMixer(rigged.root);
    const actions = new Map<string, THREE.AnimationAction>();
    const oneShotClips = new Set(['Melee1', 'Melee2', 'Melee3', 'RangedFire', 'Evade', 'Skill', 'Hit']);

    for (const [name, clip] of rigged.clips.entries()) {
      const action = mixer.clipAction(clip);
      if (oneShotClips.has(name)) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      actions.set(name, action);
    }

    const idleAct = actions.get('Idle');
    if (idleAct) {
      idleAct.play();
    }

    const handR = rigged.root.getObjectByName('Hand_R') ?? rigged.root;
    const handL = rigged.root.getObjectByName('Hand_L');
    const { weapon, usesGlbWeapon } = buildTransformingCharmWeapon(
      handR,
      u,
      app,
      inkColor,
      primaryMats,
      true,
    );

    // Role off-hand accent on Hand_L (no shield for Anchor)
    if (handL && u.role === 'striker') {
      const metalMat = createAnimeShaderMaterial({ color: 0xe2e8f0, kind: 'metal', rimColor: app.trimColor });
      primaryMats.push(metalMat);
      const subBlade = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.65, 4), metalMat);
      subBlade.position.set(0, 0.34, 0);
      addAnimeOutline(subBlade, 1.09, inkColor);
      handL.add(subBlade);
    } else if (handL && u.role === 'shooter') {
      const ringMat = createAnimeShaderMaterial({
        color: app.trimColor,
        kind: 'metal',
        emissive: app.trimColor,
        emissiveIntensity: 0.65,
      });
      primaryMats.push(ringMat);
      const stabRing = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.016, 6, 16), ringMat);
      stabRing.position.set(0, 0.08, 0);
      handL.add(stabRing);
    }

    const dummy = new THREE.Group();
    return {
      group,
      pelvis: dummy,
      torso: dummy,
      head: dummy,
      leftArm: dummy,
      rightArm: dummy,
      leftLeg: dummy,
      rightLeg: dummy,
      capeOrTail: dummy,
      hairTail: null,
      weapon,
      primaryMats,
      controlRing,
      selectRing,
      animPhase: (u.id.charCodeAt(0) + u.id.charCodeAt(1)) * 0.7,
      lastAttackTimer: 0,
      usesGlbWeapon,
      usesRiggedGlb: true,
      mixer,
      actions,
      activeClipName: 'Idle',
      lastComboStep: -1,
      bones: {
        upperArmR: rigged.root.getObjectByName('UpperArm_R') ?? null,
        forearmR: rigged.root.getObjectByName('Forearm_R') ?? null,
        handR: rigged.root.getObjectByName('Hand_R') ?? null,
        cape: rigged.root.getObjectByName('Cape') ?? null,
        hairTail: rigged.root.getObjectByName('HairTail') ?? null,
      },
    };
  }

  // Fallback procedural anime rig (while heroine_rigged.glb is loading)
  const uniformMat = createAnimeShaderMaterial({
    color: app.uniformColor,
    kind: 'cloth',
    rimColor: app.trimColor,
  });
  const accentMat = createAnimeShaderMaterial({
    color: app.trimColor,
    kind: 'cloth',
    rimColor: 0xffffff,
    rimStrength: 0.6,
  });
  const navyMat = createAnimeShaderMaterial({
    color: 0x1e253e,
    kind: 'cloth',
    rimColor: app.trimColor,
  });
  const skinMat = createAnimeShaderMaterial({
    color: 0xffead6,
    kind: 'skin',
    rimColor: 0xfff1e0,
  });
  const hairMat = createAnimeShaderMaterial({
    color: app.hairColor,
    kind: 'hair',
    rimColor: 0xffffff,
    specStrength: 0.46,
    specThreshold: 0.84,
  });
  const metalMat = createAnimeShaderMaterial({
    color: 0xe2e8f0,
    kind: 'metal',
    rimColor: app.trimColor,
  });
  const gunmetalMat = createAnimeShaderMaterial({
    color: 0x28324a,
    kind: 'metal',
    rimColor: app.trimColor,
  });
  const glowMat = createAnimeShaderMaterial({
    color: app.trimColor,
    kind: 'metal',
    emissive: app.trimColor,
    emissiveIntensity: 0.65,
    rimColor: app.trimColor,
    rimStrength: 0.55,
  });
  const bladeEdgeMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.96,
  });

  primaryMats.push(uniformMat, accentMat, navyMat, skinMat, hairMat, metalMat, gunmetalMat, glowMat);

  // Pelvis pivot
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.86;
  group.add(pelvis);

  // Layered pleated anime battle skirt + accent hem trim + waist belt
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.34, 0.32, 14), navyMat);
  skirt.position.y = -0.06;
  addAnimeOutline(skirt, 1.055, inkColor);
  pelvis.add(skirt);

  const skirtTrim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.325, 0.35, 0.045, 14, 1, true),
    accentMat,
  );
  skirtTrim.position.y = -0.2;
  pelvis.add(skirtTrim);

  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.18, 0.065, 14), accentMat);
  belt.position.y = 0.08;
  addAnimeOutline(belt, 1.055, inkColor);
  pelvis.add(belt);

  // Torso pivot
  const torso = new THREE.Group();
  torso.position.y = 0.1;
  pelvis.add(torso);

  const upperBody = new THREE.Mesh(
    new THREE.CylinderGeometry(u.role === 'anchor' ? 0.19 : 0.17, 0.145, 0.42, 12),
    uniformMat,
  );
  upperBody.position.y = 0.22;
  addAnimeOutline(upperBody, 1.055, inkColor);
  torso.add(upperBody);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.23, 0.11, 12), navyMat);
  collar.position.set(0, 0.38, 0.02);
  addAnimeOutline(collar, 1.05, inkColor);
  torso.add(collar);

  const chestRibbon = new THREE.Mesh(new THREE.OctahedronGeometry(0.068, 0), glowMat);
  chestRibbon.position.set(0, 0.31, -0.175);
  chestRibbon.scale.set(1.2, 0.85, 0.45);
  torso.add(chestRibbon);

  const padGeo = new THREE.BoxGeometry(0.14, 0.09, 0.2);
  const padL = new THREE.Mesh(padGeo, u.isLeader ? glowMat : accentMat);
  padL.position.set(-0.23, 0.4, 0);
  padL.rotation.z = 0.25;
  addAnimeOutline(padL, 1.08, inkColor);
  const padR = new THREE.Mesh(padGeo, u.isLeader ? glowMat : accentMat);
  padR.position.set(0.23, 0.4, 0);
  padR.rotation.z = -0.25;
  addAnimeOutline(padR, 1.08, inkColor);
  torso.add(padL, padR);

  // Flowing back cape
  const capePivot = new THREE.Group();
  capePivot.position.set(0, 0.39, 0.14);
  const capeMat = createAnimeShaderMaterial({
    color: u.isLeader ? app.trimColor : 0x1e253e,
    kind: 'cloth',
    rimColor: app.trimColor,
  });
  capeMat.side = THREE.DoubleSide;
  primaryMats.push(capeMat);
  const capeMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(
      u.isLeader ? 0.16 : 0.11,
      u.isLeader ? 0.34 : 0.22,
      u.isLeader ? 0.72 : 0.46,
      10,
      1,
      true,
      -Math.PI * 0.38,
      Math.PI * 0.76,
    ),
    capeMat,
  );
  capeMesh.position.set(0, u.isLeader ? -0.34 : -0.22, 0.06);
  capeMesh.rotation.y = Math.PI;
  capePivot.add(capeMesh);
  torso.add(capePivot);

  // Neck + Head pivot
  const head = new THREE.Group();
  head.position.y = 0.47;
  torso.add(head);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.1, 8), skinMat);
  neck.position.y = 0.03;
  head.add(neck);

  // Anime face sphere with procedural eyes/brows/blush texture
  const faceTex = getAnimeFaceTexture(app.eyeColor, app.hairColor);
  const faceMat = createAnimeShaderMaterial({
    color: faceTex ? 0xffffff : 0xffead6,
    kind: 'skin',
    map: faceTex,
    rimStrength: 0.22,
  });
  primaryMats.push(faceMat);

  const face = new THREE.Mesh(new THREE.SphereGeometry(0.185, 20, 16), faceMat);
  face.position.y = 0.2;
  face.scale.set(0.96, 1.02, 0.94);
  face.rotation.y = Math.PI / 2;
  addAnimeOutline(face, 1.05, inkColor);
  head.add(face);

  // Anime Hair
  const hairCrown = new THREE.Mesh(
    new THREE.SphereGeometry(0.202, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.6),
    hairMat,
  );
  hairCrown.position.set(0, 0.22, 0.015);
  addAnimeOutline(hairCrown, 1.05, inkColor);
  head.add(hairCrown);

  const bangConfigs: Array<[number, number, number, number]> = [
    [-0.095, 0.27, -0.155, 0.2],
    [-0.032, 0.28, -0.175, 0.06],
    [0.035, 0.28, -0.175, -0.06],
    [0.098, 0.27, -0.155, -0.2],
  ];
  for (const [bx, by, bz, rz] of bangConfigs) {
    const bang = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.14, 6), hairMat);
    bang.position.set(bx, by, bz);
    bang.rotation.set(Math.PI + 0.18, 0, rz);
    head.add(bang);
  }

  for (const sx of [-0.155, 0.155]) {
    const sideLock = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.26, 6), hairMat);
    sideLock.position.set(sx, 0.13, -0.07);
    sideLock.rotation.x = Math.PI;
    addAnimeOutline(sideLock, 1.07, inkColor);
    head.add(sideLock);
  }

  const headband = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.018, 6, 18, Math.PI), glowMat);
  headband.position.set(0, 0.235, -0.01);
  headband.rotation.x = -0.3;
  head.add(headband);

  const hairTail = new THREE.Group();
  hairTail.position.set(0, 0.21, 0.16);
  head.add(hairTail);

  if (app.hairStyle === 'long') {
    const backSheet = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.56, 10), hairMat);
    backSheet.position.set(0, -0.22, 0.04);
    backSheet.rotation.x = Math.PI - 0.18;
    addAnimeOutline(backSheet, 1.055, inkColor);
    hairTail.add(backSheet);
  } else if (app.hairStyle === 'ponytail') {
    const tie = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), accentMat);
    tie.position.set(0, 0.05, 0.04);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.48, 8), hairMat);
    tail.position.set(0, -0.16, 0.14);
    tail.rotation.x = Math.PI - 0.42;
    addAnimeOutline(tail, 1.065, inkColor);
    hairTail.add(tie, tail);
  } else if (app.hairStyle === 'twintail') {
    for (const sx of [-0.18, 0.18]) {
      const tie = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), accentMat);
      tie.position.set(sx, 0.03, 0.02);
      const twin = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.46, 8), hairMat);
      twin.position.set(sx * 1.25, -0.18, 0.06);
      twin.rotation.set(Math.PI - 0.18, 0, sx > 0 ? 0.25 : -0.25);
      addAnimeOutline(twin, 1.065, inkColor);
      hairTail.add(tie, twin);
    }
  } else {
    const bob = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.2, 12), hairMat);
    bob.position.set(0, -0.06, -0.05);
    addAnimeOutline(bob, 1.055, inkColor);
    hairTail.add(bob);
  }

  // Arms
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.24, 0.38, 0);
  torso.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.24, 0.38, 0);
  torso.add(rightArm);

  const buildArm = (armGroup: THREE.Group) => {
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.18, 4, 8), uniformMat);
    upper.position.y = -0.12;
    addAnimeOutline(upper, 1.08, inkColor);
    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.17, 4, 8), navyMat);
    forearm.position.y = -0.32;
    addAnimeOutline(forearm, 1.08, inkColor);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.056, 0.04, 8), accentMat);
    cuff.position.y = -0.23;
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), skinMat);
    hand.position.y = -0.44;
    armGroup.add(upper, forearm, cuff, hand);
  };
  buildArm(leftArm);
  buildArm(rightArm);

  // Role Off-hand equipment (no bulky shield for Anchor; Striker keeps sub-dagger, Shooter keeps stabilizer)
  if (u.role === 'striker') {
    const subBlade = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.72, 4), metalMat);
    subBlade.rotation.x = -Math.PI / 2;
    subBlade.position.set(0, -0.38, -0.44);
    addAnimeOutline(subBlade, 1.09, inkColor);
    const subEdge = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.065, 0.62), bladeEdgeMat);
    subEdge.position.set(0, -0.38, -0.44);
    leftArm.add(subBlade, subEdge);
  } else if (u.role === 'shooter') {
    const stabRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.018, 6, 16), glowMat);
    stabRing.position.set(-0.06, -0.36, -0.16);
    leftArm.add(stabRing);
  }

  // Transforming CHARM Weapon on Right Hand (uses Blender-sculpted GLB if loaded!)
  const { weapon, usesGlbWeapon } = buildTransformingCharmWeapon(
    rightArm,
    u,
    app,
    inkColor,
    primaryMats,
    false,
  );

  // Legs
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.115, -0.06, 0);
  pelvis.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.115, -0.06, 0);
  pelvis.add(rightLeg);

  const buildLeg = (legGroup: THREE.Group) => {
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.18, 4, 8), skinMat);
    thigh.position.y = -0.18;
    addAnimeOutline(thigh, 1.075, inkColor);
    const stocking = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.24, 4, 8), navyMat);
    stocking.position.y = -0.42;
    addAnimeOutline(stocking, 1.075, inkColor);
    const boot = new THREE.Mesh(
      new THREE.BoxGeometry(0.125, 0.22, 0.21),
      u.isLeader ? uniformMat : accentMat,
    );
    boot.position.set(0, -0.68, -0.03);
    addAnimeOutline(boot, 1.08, inkColor);
    legGroup.add(thigh, stocking, boot);
  };
  buildLeg(leftLeg);
  buildLeg(rightLeg);

  return {
    group,
    pelvis,
    torso,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    capeOrTail: capePivot,
    hairTail,
    weapon,
    primaryMats,
    controlRing,
    selectRing,
    animPhase: (u.id.charCodeAt(0) + u.id.charCodeAt(1)) * 0.7,
    lastAttackTimer: 0,
    usesGlbWeapon,
    usesRiggedGlb: false,
    mixer: null,
    actions: new Map(),
    activeClipName: '',
    lastComboStep: -1,
    bones: {
      upperArmR: null,
      forearmR: null,
      handR: null,
      cape: null,
      hairTail: null,
    },
  };
}

/**
 * Updates animation for a HumanoidRig:
 * - Step 2 (Rigged SkinnedMesh): drives Three.js AnimationMixer with smooth crossfades across
 *   all 11 Blender keyframed clips + Step 1 procedural overlays (CHARM weapon transform flourish,
 *   cape/hair wind flow, mechanical sliding parts).
 * - Step 1 (Procedural fallback): smooth damped joint interpolation.
 */
export function animateHumanoidRig(
  rig: HumanoidRig,
  u: Unit,
  dt: number,
  isFrozen: boolean,
): void {
  const speed = Math.hypot(u.velocity.x, u.velocity.z);
  if (!isFrozen) {
    rig.animPhase += dt * (speed > 0.35 ? 10.5 : 2.8);
    rig.weapon.magiCore.rotation.y += dt * (u.isTransformingWeapon ? 14.0 : 2.6);
    rig.weapon.magiCore.rotation.x += dt * 1.4;
  }

  const isAttacking =
    u.state === 'ManualAttack' ||
    u.state === 'AutoAttack' ||
    u.state === 'LinkAttack' ||
    u.state === 'Technique';
  const isRangedPose = u.weaponMode === 'ranged';
  const isTransforming = u.isTransformingWeapon;
  const transformProgress = isTransforming
    ? 1 - u.weaponTransformTimer / Math.max(0.05, u.weaponTransformDuration)
    : 0;
  const transformPulse = isTransforming ? Math.sin(transformProgress * Math.PI) : 0;

  // Drive mechanical CHARM weapon parts regardless of rig type (compact barrel shroud in Ranged mode)
  const b = u.weaponTransformBlend;
  const w = rig.weapon;
  w.bladeUpper.position.set(0, 0.055 + b * 0.025, -0.18 + b * 0.06);
  w.bladeUpper.rotation.x = b * 0.08;
  w.bladeLower.position.set(0, -0.055 - b * 0.025, -0.18 + b * 0.05);
  w.bladeLower.rotation.x = -b * 0.08;
  w.barrelSlide.position.z = 0.24 - b * 0.42;
  w.barrelSlide.scale.set(1, 1, 0.65 + b * 0.45);
  const wingSpread = 0.1 + b * 0.03 + transformPulse * 0.14;
  w.wingL.position.x = -wingSpread;
  w.wingR.position.x = wingSpread;
  w.wingL.rotation.z = transformPulse * 0.65;
  w.wingR.rotation.z = -transformPulse * 0.65;
  setAnimeMaterialState(w.coreMat, null, 0.7 + transformPulse * 1.1, 1.0);

  // Path A: SkinnedMesh + AnimationMixer (Step 2 + Step 1 procedural overlays)
  if (rig.usesRiggedGlb && rig.mixer) {
    let desiredClip = isRangedPose ? 'RangedIdle' : 'Idle';
    let fadeSec = 0.14;
    let timeScale = 1.0;

    if (u.hitFlashTimer > 0.04) {
      desiredClip = 'Hit';
      fadeSec = 0.05;
    } else if (u.state === 'Evade') {
      desiredClip = 'Evade';
      fadeSec = 0.06;
      timeScale = 1.35;
    } else if (u.state === 'Defend' || u.parryWindowTimer > 0 || u.guardTimer > 0) {
      desiredClip = 'Guard';
      fadeSec = 0.07;
    } else if (u.state === 'Technique' || u.state === 'LinkAttack') {
      desiredClip = isRangedPose ? 'RangedFire' : 'Skill';
      fadeSec = 0.07;
      timeScale = 1.25;
    } else if (isAttacking) {
      if (isRangedPose) {
        desiredClip = 'RangedFire';
        fadeSec = 0.05;
        timeScale = 1.3;
      } else {
        const step = u.comboStep % 3;
        desiredClip = step === 1 ? 'Melee1' : step === 2 ? 'Melee2' : 'Melee3';
        fadeSec = 0.06;
        timeScale = 1.35;
      }
    } else if (speed > 0.35) {
      desiredClip = 'Run';
      fadeSec = 0.12;
      timeScale = Math.min(1.5, Math.max(0.85, speed / 5.2));
    }

    const comboChanged = isAttacking && !isRangedPose && u.comboStep !== rig.lastComboStep;
    rig.lastComboStep = u.comboStep;

    if (desiredClip !== rig.activeClipName || comboChanged) {
      const prev = rig.actions.get(rig.activeClipName);
      const next = rig.actions.get(desiredClip) ?? rig.actions.get('Idle');
      if (next) {
        if (prev && prev !== next) {
          prev.fadeOut(fadeSec);
        }
        next.reset();
        next.timeScale = timeScale;
        next.fadeIn(fadeSec).play();
        rig.activeClipName = desiredClip;
      }
    } else {
      const cur = rig.actions.get(rig.activeClipName);
      if (cur) cur.timeScale = timeScale;
    }

    if (!isFrozen) {
      rig.mixer.update(dt);
    }

    // Procedural Step 1 overlay on top of bone pose: CHARM weapon transform wrist flourish!
    let wristRoll = 0;
    let wristPitch = 0;
    if (isTransforming) {
      if (u.lastTransformToRanged) {
        wristRoll = transformPulse * Math.PI * 0.65;
        wristPitch = -transformPulse * 0.35;
      } else {
        wristRoll = -transformProgress * Math.PI * 1.25;
        wristPitch = transformPulse * 0.45;
      }
      if (rig.bones.forearmR) {
        rig.bones.forearmR.rotation.x += transformPulse * 0.55;
      }
    }
    w.pivot.rotation.set(Math.PI * 0.5 + wristPitch, 0, wristRoll);

    // Subtle wind flutter overlay on Cape & HairTail bones (negative X sweeps backward away from torso)
    const wind = Math.sin(rig.animPhase * 1.4) * 0.08 + Math.min(0.35, speed * 0.05);
    if (rig.bones.cape) rig.bones.cape.rotation.x -= wind;
    if (rig.bones.hairTail) rig.bones.hairTail.rotation.x -= wind * 0.7;

    const opacity = u.ghostTimer > 0 ? 0.32 : 1.0;
    for (const m of rig.primaryMats) {
      if (m === w.coreMat) continue;
      if (u.hitFlashTimer > 0) {
        setAnimeMaterialState(m, 0xef4444, 0.85, opacity);
      } else if (u.parryWindowTimer > 0 || u.guardTimer > 0) {
        setAnimeMaterialState(m, 0x38bdf8, 0.75, opacity);
      } else if (u.state === 'LinkAttack' || u.state === 'Technique') {
        setAnimeMaterialState(m, 0xfbbf24, 0.75, opacity);
      } else {
        setAnimeMaterialState(m, null, 0, opacity);
      }
    }
    return;
  }

  // Path B: Smoothly damped procedural fallback (while heroine_rigged.glb loads)
  let pelvisY = 0.86;
  let pelvisPitch = 0;
  let torsoYaw = 0;
  let torsoPitch = 0;
  let lArmX = 0.15;
  let lArmZ = 0.12;
  let rArmX = 0.25;
  let rArmY = 0;
  let rArmZ = -0.12;
  let lLegX = 0;
  let rLegX = 0;

  if (u.state === 'Evade') {
    pelvisY = 0.7;
    pelvisPitch = 0.42;
    lArmX = -0.7;
    rArmX = -0.8;
    lLegX = 0.65;
    rLegX = -0.55;
  } else if (u.state === 'Defend' || u.parryWindowTimer > 0 || u.guardTimer > 0) {
    pelvisY = 0.76;
    torsoPitch = 0.14;
    torsoYaw = -0.2;
    lArmX = 1.1;
    lArmZ = -0.35;
    rArmX = 0.85;
    lLegX = 0.28;
    rLegX = -0.25;
  } else if (isAttacking) {
    const prog = 1 - Math.min(1, u.stateTimer / 0.32);
    if (isRangedPose) {
      const recoil = Math.sin(Math.min(1, prog * 2.2) * Math.PI) * 0.28;
      torsoPitch = -recoil * 0.45;
      torsoYaw = -0.22;
      rArmX = 1.48 - recoil;
      lArmX = 1.32 - recoil * 0.5;
      lArmZ = -0.35;
    } else {
      const swing = Math.sin(prog * Math.PI);
      const step = u.comboStep % 3;
      pelvisY = 0.8;
      torsoPitch = 0.24 * swing;
      if (step === 1) {
        torsoYaw = -0.65 + prog * 1.45;
        rArmX = 1.25;
        rArmY = -0.9 + prog * 2.0;
        lArmX = 0.5;
      } else if (step === 2) {
        torsoYaw = 0.25 * swing;
        rArmX = 2.4 - prog * 2.5;
        lArmX = 0.9 - prog * 0.8;
      } else {
        torsoYaw = 0.65 - prog * 1.4;
        rArmX = 1.75 - prog * 1.6;
        rArmZ = -0.35 + prog * 0.7;
        lArmX = 0.45;
      }
      lLegX = 0.32 * swing;
      rLegX = -0.28 * swing;
    }
  } else if (speed > 0.35) {
    const s = Math.sin(rig.animPhase);
    pelvisY = 0.84 + Math.abs(Math.cos(rig.animPhase)) * 0.07;
    torsoPitch = 0.18;
    lLegX = s * 0.68;
    rLegX = -s * 0.68;
    lArmX = -s * 0.55;
    rArmX = isRangedPose ? 1.08 + s * 0.12 : s * 0.55 + 0.25;
  } else {
    const breath = Math.sin(rig.animPhase);
    pelvisY = 0.86 + breath * 0.025;
    if (isRangedPose) {
      rArmX = 1.26 + breath * 0.04;
      lArmX = 1.1;
      lArmZ = -0.3;
    } else {
      lArmX = 0.42 + breath * 0.05;
      rArmX = 0.52 - breath * 0.05;
    }
  }

  let wristRoll = 0;
  let wristPitch = 0;
  if (isTransforming) {
    if (u.lastTransformToRanged) {
      rArmX = 1.05 + transformPulse * 0.55;
      rArmZ = -0.25 + transformPulse * 0.35;
      lArmX = Math.max(lArmX, 1.0 + transformPulse * 0.25);
      wristRoll = transformPulse * Math.PI * 0.65;
      wristPitch = -transformPulse * 0.35;
      torsoYaw -= transformPulse * 0.25;
    } else {
      rArmX = 0.75 + transformPulse * 0.85;
      rArmZ = -0.15 - transformPulse * 0.6;
      wristRoll = -transformProgress * Math.PI * 1.25;
      wristPitch = transformPulse * 0.45;
      torsoYaw += transformPulse * 0.32;
    }
  }

  w.pivot.rotation.set(wristPitch, 0, wristRoll);

  if (u.hitFlashTimer > 0) {
    torsoPitch -= 0.28;
  }

  const blend = isFrozen ? 1 : 1 - Math.exp(-18 * dt);
  rig.pelvis.position.y += (pelvisY - rig.pelvis.position.y) * blend;
  rig.pelvis.rotation.x += (pelvisPitch - rig.pelvis.rotation.x) * blend;
  rig.torso.rotation.y += (torsoYaw - rig.torso.rotation.y) * blend;
  rig.torso.rotation.x += (torsoPitch - rig.torso.rotation.x) * blend;
  rig.leftArm.rotation.x += (lArmX - rig.leftArm.rotation.x) * blend;
  rig.leftArm.rotation.z += (lArmZ - rig.leftArm.rotation.z) * blend;
  rig.rightArm.rotation.x += (rArmX - rig.rightArm.rotation.x) * blend;
  rig.rightArm.rotation.y += (rArmY - rig.rightArm.rotation.y) * blend;
  rig.rightArm.rotation.z += (rArmZ - rig.rightArm.rotation.z) * blend;
  rig.leftLeg.rotation.x += (lLegX - rig.leftLeg.rotation.x) * blend;
  rig.rightLeg.rotation.x += (rLegX - rig.rightLeg.rotation.x) * blend;

  const flowPitch = 0.16 + Math.min(0.65, speed * 0.1) + Math.sin(rig.animPhase * 1.3) * 0.07;
  rig.capeOrTail.rotation.x = flowPitch;
  if (rig.hairTail) {
    rig.hairTail.rotation.x = flowPitch * 0.65;
  }

  const opacity = u.ghostTimer > 0 ? 0.32 : 1.0;
  for (const m of rig.primaryMats) {
    if (m === w.coreMat) continue;
    if (u.hitFlashTimer > 0) {
      setAnimeMaterialState(m, 0xef4444, 0.85, opacity);
    } else if (u.parryWindowTimer > 0 || u.guardTimer > 0) {
      setAnimeMaterialState(m, 0x38bdf8, 0.75, opacity);
    } else if (u.state === 'LinkAttack' || u.state === 'Technique') {
      setAnimeMaterialState(m, 0xfbbf24, 0.75, opacity);
    } else {
      setAnimeMaterialState(m, null, 0, opacity);
    }
  }
}

/**
 * Builds anime cel-shaded articulated enemy rigs, using Blender-sculpted GLB models
 * when loaded (with automatic custom Anime GLSL shader + ink outlines) and falling back
 * to procedural anime rigs until loaded.
 */
export function createEnemyRig(e: Enemy): EnemyRig {
  const group = new THREE.Group();
  const primaryMats: AnimeMaterial[] = [];
  const inkColor = 0x16040e;

  const bindRing = new THREE.Mesh(
    new THREE.TorusGeometry(e.radius + 0.25, 0.075, 8, 28),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
    }),
  );
  bindRing.rotation.x = Math.PI / 2;
  bindRing.position.y = e.kind === 'large' ? 1.5 : 0.9;
  bindRing.visible = false;
  group.add(bindRing);

  const lockRing = new THREE.Mesh(
    new THREE.RingGeometry(e.radius + 0.15, e.radius + 0.36, 32),
    new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide }),
  );
  lockRing.rotation.x = -Math.PI / 2;
  lockRing.position.y = 0.06;
  lockRing.visible = false;
  group.add(lockRing);

  const modelKey: ModelKey =
    e.kind === 'large' ? 'enemy_large' : e.kind === 'medium' ? 'enemy_medium' : 'enemy_small';
  const glb = modelLibrary.instantiate(modelKey, {
    isEnemy: true,
    outlineColor: inkColor,
    outlineThickness: e.kind === 'large' ? 1.045 : 1.06,
  });

  if (glb) {
    group.add(glb.root);
    primaryMats.push(...glb.animeMats);

    const bodyPivot = glb.root.getObjectByName('Body') ?? glb.root;
    const headPivot = glb.root.getObjectByName('Head') ?? new THREE.Group();
    const leftArm = glb.root.getObjectByName('ArmL') ?? null;
    const rightArm = glb.root.getObjectByName('ArmR') ?? null;
    const legs: THREE.Object3D[] = [];
    for (const ln of ['LegFL', 'LegFR', 'LegBL', 'LegBR', 'LegL', 'LegR']) {
      const leg = glb.root.getObjectByName(ln);
      if (leg) legs.push(leg);
    }
    const wings: THREE.Object3D[] = [];
    const wL = glb.root.getObjectByName('WingL');
    const wR = glb.root.getObjectByName('WingR');
    if (wL && wR) wings.push(wL, wR);

    const weakPointMesh = glb.root.getObjectByName('WeakCore') ?? null;
    let coreRing: THREE.Object3D | null = null;
    if (e.kind === 'large') {
      const coreGroup = new THREE.Group();
      coreGroup.position.set(0, 1.05, -1.12);
      const ringMesh = new THREE.Mesh(
        new THREE.TorusGeometry(0.84, 0.065, 8, 28),
        new THREE.MeshBasicMaterial({ color: 0xfef08a }),
      );
      coreGroup.add(ringMesh);
      const mcTex = getMagicCircleTexture();
      if (mcTex) {
        const mc = new THREE.Mesh(
          new THREE.PlaneGeometry(2.3, 2.3),
          new THREE.MeshBasicMaterial({
            map: mcTex,
            color: 0xf43f5e,
            transparent: true,
            opacity: 0.85,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        coreGroup.add(mc);
      }
      bodyPivot.add(coreGroup);
      coreRing = coreGroup;
    }

    return {
      group,
      bodyPivot,
      headPivot,
      leftArm,
      rightArm,
      legs,
      wings,
      coreRing,
      weakPointMesh,
      bindRing,
      lockRing,
      primaryMats,
      animPhase: e.id.length * 1.1,
      usesGlb: true,
    };
  }

  // Procedural Anime Fallback while GLB is loading
  const carapaceColor = e.kind === 'large' ? 0x450a24 : e.kind === 'medium' ? 0x6b1230 : 0x881337;
  const glowColor = e.kind === 'large' ? 0xf43f5e : e.kind === 'medium' ? 0xfb7185 : 0xef4444;

  const armorMat = createAnimeShaderMaterial({ color: carapaceColor, kind: 'enemy' });
  const darkMat = createAnimeShaderMaterial({ color: 0x1e1429, kind: 'enemy' });
  const boneMat = createAnimeShaderMaterial({ color: 0xe7e5e4, kind: 'cloth', rimColor: glowColor });
  const eyeMat = createAnimeShaderMaterial({
    color: 0xffffff,
    kind: 'metal',
    emissive: glowColor,
    emissiveIntensity: 2.4,
  });

  primaryMats.push(armorMat, darkMat, boneMat);

  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);
  const headPivot = new THREE.Group();
  let leftArm: THREE.Group | null = null;
  let rightArm: THREE.Group | null = null;
  const legs: THREE.Group[] = [];
  const wings: THREE.Group[] = [];
  let coreRing: THREE.Object3D | null = null;
  let weakPointMesh: THREE.Mesh | null = null;

  if (e.kind === 'small') {
    bodyPivot.position.y = 0.64;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.72, 6, 10), armorMat);
    body.rotation.x = Math.PI / 2;
    addAnimeOutline(body, 1.06, inkColor);
    bodyPivot.add(body);

    headPivot.position.set(0, 0.18, -0.68);
    bodyPivot.add(headPivot);
    const skull = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.62, 6), darkMat);
    skull.rotation.x = -Math.PI / 2;
    addAnimeOutline(skull, 1.07, inkColor);
    headPivot.add(skull);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), eyeMat);
    eye.position.set(0, 0.08, -0.2);
    headPivot.add(eye);
  } else if (e.kind === 'medium') {
    bodyPivot.position.y = 1.32;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.46, 1.18, 8), armorMat);
    torso.position.y = 0.45;
    addAnimeOutline(torso, 1.055, inkColor);
    bodyPivot.add(torso);
    headPivot.position.set(0, 1.22, -0.08);
    bodyPivot.add(headPivot);
    const helm = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), darkMat);
    addAnimeOutline(helm, 1.07, inkColor);
    headPivot.add(helm);
    rightArm = new THREE.Group();
    rightArm.position.set(0.84, 0.85, 0);
    bodyPivot.add(rightArm);
    const cleaver = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.3, 1.85), darkMat);
    cleaver.position.set(0, -0.82, -0.86);
    rightArm.add(cleaver);
  } else {
    bodyPivot.position.y = 2.08;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 0.78, 2.05, 8), armorMat);
    torso.position.y = 0.82;
    addAnimeOutline(torso, 1.05, inkColor);
    bodyPivot.add(torso);
    headPivot.position.set(0, 2.15, -0.22);
    bodyPivot.add(headPivot);
    const skull = new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 0), darkMat);
    addAnimeOutline(skull, 1.06, inkColor);
    headPivot.add(skull);
    weakPointMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), eyeMat);
    weakPointMesh.position.set(0, 1.05, -1.1);
    bodyPivot.add(weakPointMesh);
  }

  return {
    group,
    bodyPivot,
    headPivot,
    leftArm,
    rightArm,
    legs,
    wings,
    coreRing,
    weakPointMesh,
    bindRing,
    lockRing,
    primaryMats,
    animPhase: e.id.length * 1.1,
    usesGlb: false,
  };
}

/**
 * Updates procedural animation for an EnemyRig so telegraph windups, attacks, walks, and staggers are unmistakable.
 */
export function animateEnemyRig(
  rig: EnemyRig,
  e: Enemy,
  dt: number,
  isFrozen: boolean,
): void {
  const speed = Math.hypot(e.velocity.x, e.velocity.z);
  if (!isFrozen) {
    rig.animPhase += dt * (speed > 0.3 ? (e.kind === 'small' ? 11.0 : 5.5) : 2.6);
  }

  const baseBodyY = e.kind === 'large' ? 2.08 : e.kind === 'medium' ? 1.32 : 0.64;
  let bodyY = baseBodyY;
  let bodyPitch = 0;
  let bodyRoll = 0;
  let lArmX = 0.2;
  let lArmZ = 0.1;
  let rArmX = 0.25;
  let rArmZ = -0.1;

  if (e.state === 'Staggered') {
    bodyY = baseBodyY * 0.78;
    bodyPitch = 0.42;
    bodyRoll = Math.sin(rig.animPhase * 2.5) * 0.14;
    lArmX = -0.45;
    rArmX = -0.45;
  } else if (e.state === 'Launched') {
    bodyPitch = -0.55;
    bodyRoll = Math.sin(rig.animPhase * 4.0) * 0.35;
  } else if (e.state === 'Bound') {
    bodyY = baseBodyY * 0.92;
    bodyRoll = Math.sin(rig.animPhase * 5.0) * 0.06;
  } else if (e.state === 'Windup') {
    const shake = Math.sin(rig.animPhase * 9.0) * 0.04;
    if (e.kind === 'small') {
      bodyY = baseBodyY * 0.72;
      bodyPitch = -0.25;
      bodyRoll = shake;
    } else {
      bodyPitch = -0.18;
      bodyRoll = shake;
      rArmX = 2.35;
      rArmZ = -0.45;
      lArmX = e.kind === 'large' ? 1.8 : 0.7;
      lArmZ = 0.35;
    }
  } else if (e.state === 'Attack') {
    bodyPitch = 0.32;
    rArmX = -0.55;
    rArmZ = 0.4;
    lArmX = 0.3;
  } else if (speed > 0.25) {
    const s = Math.sin(rig.animPhase);
    bodyY = baseBodyY + Math.abs(Math.cos(rig.animPhase)) * (e.kind === 'large' ? 0.14 : 0.08);
    bodyPitch = 0.1;
    bodyRoll = s * 0.05;
    lArmX = -s * 0.45;
    rArmX = s * 0.45 + 0.2;
    for (let i = 0; i < rig.legs.length; i++) {
      const phaseSign = i % 2 === 0 ? 1 : -1;
      rig.legs[i].rotation.x = s * 0.6 * phaseSign;
    }
  } else {
    bodyY = baseBodyY + Math.sin(rig.animPhase) * 0.05;
    for (const leg of rig.legs) {
      leg.rotation.x *= 0.85;
    }
  }

  if (e.hitFlashTimer > 0) {
    bodyPitch -= 0.16;
  }

  rig.bodyPivot.position.y = bodyY;
  rig.bodyPivot.rotation.x = bodyPitch;
  rig.bodyPivot.rotation.z = bodyRoll;
  if (rig.leftArm) {
    rig.leftArm.rotation.set(lArmX, 0, lArmZ);
  }
  if (rig.rightArm) {
    rig.rightArm.rotation.set(rArmX, 0, rArmZ);
  }

  if (rig.wings.length === 2) {
    const wingBase = e.state === 'Windup' ? 0.45 : 0.15;
    const flap = Math.sin(rig.animPhase * (e.state === 'Windup' ? 3.5 : 1.4)) * 0.16;
    rig.wings[0].rotation.y = wingBase + flap;
    rig.wings[1].rotation.y = -(wingBase + flap);
  }

  if (rig.coreRing && !isFrozen) {
    rig.coreRing.rotation.z += dt * (e.state === 'Windup' ? 5.2 : 1.8);
  }
  if (rig.weakPointMesh && !isFrozen) {
    rig.weakPointMesh.rotation.y += dt * 2.4;
    const pulse = e.state === 'Staggered' ? 1.28 + Math.sin(rig.animPhase * 4) * 0.2 : 1.0;
    rig.weakPointMesh.scale.setScalar(pulse);
  }

  rig.bindRing.visible = e.boundTimer > 0;
  if (rig.bindRing.visible && !isFrozen) {
    rig.bindRing.rotation.z += dt * 3.0;
  }

  for (const m of rig.primaryMats) {
    if (e.hitFlashTimer > 0) {
      setAnimeMaterialState(m, 0xffffff, 1.1, 1.0);
    } else if (e.state === 'Staggered') {
      setAnimeMaterialState(m, 0xf59e0b, 0.75, 1.0);
    } else if (e.boundTimer > 0) {
      setAnimeMaterialState(m, 0x3b82f6, 0.65, 1.0);
    } else if (e.state === 'Windup') {
      setAnimeMaterialState(m, 0xdc2626, 0.85, 1.0);
    } else {
      setAnimeMaterialState(m, null, 0, 1.0);
    }
  }
}

export type { UnitRole };
