import * as THREE from 'three';
import type { UnitRole } from '../config/balance';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';

export interface TransformingWeaponRig {
  pivot: THREE.Group;
  bladeUpper: THREE.Mesh;
  bladeLower: THREE.Mesh;
  barrelSlide: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  coreMat: THREE.MeshStandardMaterial;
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
  capeOrTail: THREE.Mesh;
  weapon: TransformingWeaponRig;
  primaryMats: THREE.MeshStandardMaterial[];
  controlRing: THREE.Mesh;
  selectRing: THREE.Mesh;
  animPhase: number;
  lastAttackTimer: number;
}

export interface EnemyRig {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  leftArm: THREE.Group | null;
  rightArm: THREE.Group | null;
  legs: THREE.Group[];
  coreRing: THREE.Mesh | null;
  weakPointMesh: THREE.Mesh | null;
  bindRing: THREE.Mesh;
  lockRing: THREE.Mesh;
  primaryMats: THREE.MeshStandardMaterial[];
  animPhase: number;
}

/**
 * Builds an articulated stylized humanoid rig with role-distinct armor silhouette, hair, and weapons.
 * All geometry is procedural (no external models).
 */
export function createHumanoidRig(u: Unit): HumanoidRig {
  const group = new THREE.Group();
  const primaryMats: THREE.MeshStandardMaterial[] = [];

  const mainMat = new THREE.MeshStandardMaterial({
    color: u.accentColor,
    roughness: 0.42,
    metalness: 0.22,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.65,
    metalness: 0.15,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xfde2c4,
    roughness: 0.55,
  });
  const hairColor = u.isLeader
    ? 0xfef08a
    : u.role === 'anchor'
      ? 0x93c5fd
      : u.role === 'striker'
        ? 0xfca5a5
        : 0x86efac;
  const hairMat = new THREE.MeshStandardMaterial({
    color: hairColor,
    roughness: 0.45,
  });
  const weaponMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    metalness: 0.65,
    roughness: 0.22,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: u.accentColor,
    emissive: u.accentColor,
    emissiveIntensity: 0.55,
    roughness: 0.3,
  });

  primaryMats.push(mainMat, darkMat, skinMat, hairMat, weaponMat, glowMat);

  // Pelvis pivot (center of body motion)
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.82;
  group.add(pelvis);

  // Waist / skirt armor
  const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.28, 8), darkMat);
  waist.position.y = -0.02;
  pelvis.add(waist);

  // Torso pivot
  const torso = new THREE.Group();
  torso.position.y = 0.12;
  pelvis.add(torso);

  const chest = new THREE.Mesh(
    new THREE.BoxGeometry(u.role === 'anchor' ? 0.46 : 0.38, 0.46, 0.26),
    mainMat,
  );
  chest.position.y = 0.24;
  torso.add(chest);

  // Shoulder pads for clear silhouette
  const padGeo = new THREE.BoxGeometry(0.16, 0.12, 0.22);
  const padL = new THREE.Mesh(padGeo, u.isLeader ? glowMat : mainMat);
  padL.position.set(-0.27, 0.43, 0);
  const padR = new THREE.Mesh(padGeo, u.isLeader ? glowMat : mainMat);
  padR.position.set(0.27, 0.43, 0);
  torso.add(padL, padR);

  // Back cape / scarf accent (Leader gets a slightly wider golden-accented cape)
  const capeOrTail = new THREE.Mesh(
    new THREE.BoxGeometry(u.isLeader ? 0.42 : 0.26, u.isLeader ? 0.62 : 0.42, 0.05),
    u.isLeader ? glowMat : darkMat,
  );
  capeOrTail.position.set(0, 0.14, 0.16);
  capeOrTail.rotation.x = 0.18;
  torso.add(capeOrTail);

  // Head pivot
  const head = new THREE.Group();
  head.position.y = 0.56;
  torso.add(head);

  const face = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), skinMat);
  face.position.y = 0.12;
  head.add(face);

  // Hair cap + back hair
  const hairTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.195, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
    hairMat,
  );
  hairTop.position.set(0, 0.14, 0.01);
  head.add(hairTop);

  const backHair = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.34, 7), hairMat);
  backHair.position.set(0, 0.04, 0.16);
  backHair.rotation.x = 0.35;
  head.add(backHair);

  // Left & Right Arms (pivoted at shoulder)
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.29, 0.42, 0);
  torso.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.29, 0.42, 0);
  torso.add(rightArm);

  const armMeshL = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.36, 4, 8), darkMat);
  armMeshL.position.y = -0.22;
  leftArm.add(armMeshL);

  const armMeshR = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.36, 4, 8), darkMat);
  armMeshR.position.y = -0.22;
  rightArm.add(armMeshR);

  // Role off-hand equipment (Anchor shield, Striker sub-dagger)
  if (u.role === 'anchor') {
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.84, 0.1), mainMat);
    shield.position.set(-0.08, -0.26, -0.18);
    const shieldTrim = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.72, 0.12), glowMat);
    shieldTrim.position.set(-0.08, -0.26, -0.18);
    leftArm.add(shield, shieldTrim);
  } else if (u.role === 'striker') {
    const bladeL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.65), weaponMat);
    bladeL.position.set(0, -0.34, -0.36);
    leftArm.add(bladeL);
  }

  // Articulated Transforming CHARM Weapon mounted on Right Wrist (mechanical sliding/folding parts)
  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(0, -0.35, -0.15);
  rightArm.add(weaponPivot);

  const coreMat = new THREE.MeshStandardMaterial({
    color: u.accentColor,
    emissive: u.accentColor,
    emissiveIntensity: 0.75,
    roughness: 0.25,
    metalness: 0.4,
  });
  primaryMats.push(coreMat);

  // Central receiver housing
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.56), darkMat);
  receiver.position.set(0, 0, -0.26);
  const magiCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), coreMat);
  magiCore.position.set(0, 0.02, -0.32);
  weaponPivot.add(receiver, magiCore);

  // Articulated upper & lower folding blades (extend forward in Melee, fold back as shroud in Ranged)
  const bladeLen = u.role === 'anchor' ? 1.2 : u.role === 'striker' ? 1.05 : 0.85;
  const bladeUpper = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.045, bladeLen),
    u.role === 'striker' ? glowMat : weaponMat,
  );
  bladeUpper.position.set(0, 0.05, -0.68);
  const bladeLower = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.035, bladeLen * 0.85), weaponMat);
  bladeLower.position.set(0, -0.05, -0.62);
  weaponPivot.add(bladeUpper, bladeLower);

  // Telescoping rifle barrel + muzzle tip (retracts in Melee, slides forward in Ranged)
  const barrelSlide = new THREE.Group();
  const barrelTube = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 1.0, 8), weaponMat);
  barrelTube.rotation.x = Math.PI / 2;
  barrelTube.position.set(0, 0, -0.45);
  const muzzleTip = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), coreMat);
  muzzleTip.position.set(0, 0, -0.96);
  barrelSlide.add(barrelTube, muzzleTip);
  weaponPivot.add(barrelSlide);

  // Mechanical locking guard wings (flare outward during mid-transform, snap shut on lock)
  const wingGeo = new THREE.BoxGeometry(0.18, 0.04, 0.34);
  const wingL = new THREE.Mesh(wingGeo, mainMat);
  wingL.position.set(-0.1, 0, -0.35);
  const wingR = new THREE.Mesh(wingGeo, mainMat);
  wingR.position.set(0.1, 0, -0.35);
  weaponPivot.add(wingL, wingR);

  const weapon: TransformingWeaponRig = {
    pivot: weaponPivot,
    bladeUpper,
    bladeLower,
    barrelSlide,
    wingL,
    wingR,
    coreMat,
  };

  // Left & Right Legs (pivoted at hip)
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.13, -0.05, 0);
  pelvis.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.13, -0.05, 0);
  pelvis.add(rightLeg);

  const thighGeo = new THREE.CapsuleGeometry(0.075, 0.34, 4, 8);
  const bootGeo = new THREE.BoxGeometry(0.14, 0.24, 0.22);

  const thighL = new THREE.Mesh(thighGeo, darkMat);
  thighL.position.y = -0.26;
  const bootL = new THREE.Mesh(bootGeo, mainMat);
  bootL.position.set(0, -0.62, -0.03);
  leftLeg.add(thighL, bootL);

  const thighR = new THREE.Mesh(thighGeo, darkMat);
  thighR.position.y = -0.26;
  const bootR = new THREE.Mesh(bootGeo, mainMat);
  bootR.position.set(0, -0.62, -0.03);
  rightLeg.add(thighR, bootR);

  // Controlled & Selection ground rings
  const controlRing = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.82, 24),
    new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide }),
  );
  controlRing.rotation.x = -Math.PI / 2;
  controlRing.position.y = 0.05;
  group.add(controlRing);

  const selectRing = new THREE.Mesh(
    new THREE.RingGeometry(0.85, 1.1, 24),
    new THREE.MeshBasicMaterial({ color: 0xc084fc, side: THREE.DoubleSide }),
  );
  selectRing.rotation.x = -Math.PI / 2;
  selectRing.position.y = 0.06;
  selectRing.visible = false;
  group.add(selectRing);

  return {
    group,
    pelvis,
    torso,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    capeOrTail,
    weapon,
    primaryMats,
    controlRing,
    selectRing,
    animPhase: (u.id.charCodeAt(0) + u.id.charCodeAt(1)) * 0.7,
    lastAttackTimer: 0,
  };
}

/**
 * Updates procedural animation for a HumanoidRig based on Unit state, velocity, and combo step.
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
  }

  // Default neutral pose
  let pelvisY = 0.82;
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

  if (u.state === 'Evade') {
    // Low dashing step pose
    pelvisY = 0.66;
    pelvisPitch = 0.42;
    lArmX = -0.7;
    rArmX = -0.8;
    lLegX = 0.65;
    rLegX = -0.55;
  } else if (u.state === 'Defend' || u.parryWindowTimer > 0 || u.guardTimer > 0) {
    // Braced guard/parry stance: crouch slightly, thrust left shield / weapon forward
    pelvisY = 0.72;
    torsoPitch = 0.14;
    torsoYaw = u.role === 'anchor' ? 0.35 : -0.2;
    lArmX = 1.25;
    lArmZ = -0.45;
    rArmX = 0.65;
    lLegX = 0.28;
    rLegX = -0.25;
  } else if (isAttacking) {
    // Clear, readable attack motion by current WeaponMode (not fixed by role!)
    const prog = 1 - Math.min(1, u.stateTimer / 0.32);
    if (isRangedPose) {
      // Aimed rifle stance + recoil kickback
      const recoil = Math.sin(Math.min(1, prog * 2.2) * Math.PI) * 0.28;
      torsoPitch = -recoil * 0.45;
      torsoYaw = -0.22;
      rArmX = 1.48 - recoil;
      lArmX = 1.32 - recoil * 0.5;
      lArmZ = -0.35;
    } else {
      // Melee slash swing (alternating angles by comboStep)
      const swing = Math.sin(prog * Math.PI);
      const step = u.comboStep % 3;
      pelvisY = 0.76;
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
    // Crisp running animation
    const s = Math.sin(rig.animPhase);
    pelvisY = 0.8 + Math.abs(Math.cos(rig.animPhase)) * 0.07;
    torsoPitch = 0.18;
    lLegX = s * 0.68;
    rLegX = -s * 0.68;
    lArmX = u.role === 'anchor' ? 0.65 - s * 0.2 : -s * 0.55;
    rArmX = isRangedPose ? 1.08 + s * 0.12 : s * 0.55 + 0.25;
  } else {
    // Breathing combat-ready idle based on active WeaponMode
    const breath = Math.sin(rig.animPhase);
    pelvisY = 0.82 + breath * 0.025;
    if (isRangedPose) {
      rArmX = 1.26 + breath * 0.04;
      lArmX = u.role === 'anchor' ? 0.88 : 1.1;
      lArmZ = -0.3;
    } else if (u.role === 'anchor') {
      lArmX = 0.82 + breath * 0.05;
      lArmZ = -0.22;
      rArmX = 0.38 - breath * 0.04;
    } else {
      lArmX = 0.45 + breath * 0.05;
      rArmX = 0.52 - breath * 0.05;
    }
  }

  // Directional mechanical weapon-handling motion overlay during transform (works even while moving!)
  let wristRoll = 0;
  let wristPitch = 0;
  if (isTransforming) {
    if (u.lastTransformToRanged) {
      // Melee -> Ranged: snap arm up to shoulder-level rifle brace + crisp wrist twist
      rArmX = 1.05 + transformPulse * 0.55;
      rArmZ = -0.25 + transformPulse * 0.35;
      lArmX = Math.max(lArmX, 1.0 + transformPulse * 0.25);
      wristRoll = transformPulse * Math.PI * 0.65;
      wristPitch = -transformPulse * 0.35;
      torsoYaw -= transformPulse * 0.25;
    } else {
      // Ranged -> Melee: dramatic outward snap + 180-deg wrist flourish to deploy blade!
      rArmX = 0.75 + transformPulse * 0.85;
      rArmZ = -0.15 - transformPulse * 0.6;
      wristRoll = -transformProgress * Math.PI * 1.25;
      wristPitch = transformPulse * 0.45;
      torsoYaw += transformPulse * 0.32;
    }
  }

  // Animate mechanical CHARM weapon parts from weaponTransformBlend (0 = Melee, 1 = Ranged)
  const b = u.weaponTransformBlend;
  const w = rig.weapon;
  w.pivot.rotation.set(wristPitch, 0, wristRoll);
  // Blades slide backward & fold open slightly into barrel shrouds in Ranged mode
  w.bladeUpper.position.set(0, 0.045 + b * 0.06, -0.68 + b * 0.38);
  w.bladeUpper.rotation.x = b * 0.28;
  w.bladeLower.position.set(0, -0.045 - b * 0.06, -0.62 + b * 0.36);
  w.bladeLower.rotation.x = -b * 0.28;
  // Telescoping barrel extends forward in Ranged mode, retracts in Melee mode
  w.barrelSlide.position.z = 0.42 - b * 0.62;
  w.barrelSlide.scale.set(1, 1, 0.55 + b * 0.55);
  // Mechanical lock wings flare outward mid-transform and snap flush on lock
  const wingSpread = 0.1 + b * 0.04 + transformPulse * 0.16;
  w.wingL.position.x = -wingSpread;
  w.wingR.position.x = wingSpread;
  w.wingL.rotation.z = transformPulse * 0.65;
  w.wingR.rotation.z = -transformPulse * 0.65;
  w.coreMat.emissiveIntensity = 0.75 + transformPulse * 2.2;

  // Hit flinch overlay
  if (u.hitFlashTimer > 0) {
    torsoPitch -= 0.28;
  }

  rig.pelvis.position.y = pelvisY;
  rig.pelvis.rotation.x = pelvisPitch;
  rig.torso.rotation.y = torsoYaw;
  rig.torso.rotation.x = torsoPitch;
  rig.leftArm.rotation.set(lArmX, 0, lArmZ);
  rig.rightArm.rotation.set(rArmX, rArmY, rArmZ);
  rig.leftLeg.rotation.x = lLegX;
  rig.rightLeg.rotation.x = rLegX;
  rig.capeOrTail.rotation.x = 0.18 + Math.min(0.6, speed * 0.09) + Math.sin(rig.animPhase * 1.3) * 0.06;

  // Emissive status feedback & ghost-fade opacity
  const isGhosting = u.ghostTimer > 0;
  for (const m of rig.primaryMats) {
    m.transparent = isGhosting;
    m.opacity = isGhosting ? 0.3 : 1.0;
    if (u.hitFlashTimer > 0) {
      m.emissive.setHex(0xef4444);
      m.emissiveIntensity = 0.65;
    } else if (u.parryWindowTimer > 0 || u.guardTimer > 0) {
      m.emissive.setHex(0x38bdf8);
      m.emissiveIntensity = 0.45;
    } else if (u.state === 'LinkAttack' || u.state === 'Technique') {
      m.emissive.setHex(0xfbbf24);
      m.emissiveIntensity = 0.45;
    } else {
      m.emissive.setHex(0x000000);
      m.emissiveIntensity = 0;
    }
  }
}

/**
 * Builds distinct articulated enemy rigs for Small (quadruped stalker),
 * Medium (armored biped juggernaut), and Large (colossal horned titan with spinning core ring).
 */
export function createEnemyRig(e: Enemy): EnemyRig {
  const group = new THREE.Group();
  const primaryMats: THREE.MeshStandardMaterial[] = [];

  const armorColor = e.kind === 'large' ? 0x3b0a18 : e.kind === 'medium' ? 0x5c1122 : 0x7f1d1d;
  const accentColor = e.kind === 'large' ? 0xe11d48 : e.kind === 'medium' ? 0xf43f5e : 0xef4444;

  const armorMat = new THREE.MeshStandardMaterial({
    color: armorColor,
    roughness: 0.45,
    metalness: 0.4,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.6,
    metalness: 0.3,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    emissive: accentColor,
    emissiveIntensity: 0.9,
  });
  primaryMats.push(armorMat, darkMat);

  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const headPivot = new THREE.Group();
  let leftArm: THREE.Group | null = null;
  let rightArm: THREE.Group | null = null;
  const legs: THREE.Group[] = [];
  let coreRing: THREE.Mesh | null = null;
  let weakPointMesh: THREE.Mesh | null = null;

  if (e.kind === 'small') {
    // Quadruped predatory creature
    bodyPivot.position.y = 0.62;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.44, 1.15), armorMat);
    bodyPivot.add(body);

    // Dorsal spikes
    for (let i = 0; i < 3; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 5), darkMat);
      spike.position.set(0, 0.32, -0.25 + i * 0.3);
      spike.rotation.x = 0.25;
      bodyPivot.add(spike);
    }

    headPivot.position.set(0, 0.14, -0.68);
    bodyPivot.add(headPivot);
    const skull = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.56, 6), armorMat);
    skull.rotation.x = -Math.PI / 2;
    headPivot.add(skull);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), eyeMat);
    eye.position.set(0, 0.08, -0.18);
    headPivot.add(eye);

    // 4 articulated legs
    const legOffsets: Array<[number, number]> = [
      [-0.36, -0.36],
      [0.36, -0.36],
      [-0.36, 0.36],
      [0.36, 0.36],
    ];
    for (const [lx, lz] of legOffsets) {
      const leg = new THREE.Group();
      leg.position.set(lx, -0.1, lz);
      const limb = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.16), darkMat);
      limb.position.y = -0.26;
      leg.add(limb);
      bodyPivot.add(leg);
      legs.push(leg);
    }
  } else if (e.kind === 'medium') {
    // Heavy armored bipedal juggernaut
    bodyPivot.position.y = 1.3;
    const torso = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 0.8), armorMat);
    torso.position.y = 0.45;
    bodyPivot.add(torso);

    // Broad shoulder plates
    const shL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.42, 0.72), darkMat);
    shL.position.set(-0.78, 0.92, 0);
    const shR = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.42, 0.72), darkMat);
    shR.position.set(0.78, 0.92, 0);
    bodyPivot.add(shL, shR);

    // Horned head
    headPivot.position.set(0, 1.18, -0.1);
    bodyPivot.add(headPivot);
    const helm = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.44, 0.5), darkMat);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.08), eyeMat);
    visor.position.set(0, 0.02, -0.25);
    headPivot.add(helm, visor);

    // Arms with massive right cleaver weapon
    leftArm = new THREE.Group();
    leftArm.position.set(-0.82, 0.85, 0);
    bodyPivot.add(leftArm);
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.95, 0.28), armorMat);
    armL.position.y = -0.42;
    leftArm.add(armL);

    rightArm = new THREE.Group();
    rightArm.position.set(0.82, 0.85, 0);
    bodyPivot.add(rightArm);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.95, 0.3), armorMat);
    armR.position.y = -0.42;
    const cleaver = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 1.65), darkMat);
    cleaver.position.set(0, -0.82, -0.78);
    const cleaverEdge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 1.55), eyeMat);
    cleaverEdge.position.set(0, -0.82, -0.84);
    rightArm.add(armR, cleaver, cleaverEdge);

    // Two heavy legs
    for (const lx of [-0.36, 0.36]) {
      const leg = new THREE.Group();
      leg.position.set(lx, -0.12, 0);
      const limb = new THREE.Mesh(new THREE.BoxGeometry(0.34, 1.15, 0.4), darkMat);
      limb.position.y = -0.56;
      leg.add(limb);
      bodyPivot.add(leg);
      legs.push(leg);
    }

    // Exposed weak point core on chest
    weakPointMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.3, 0),
      new THREE.MeshBasicMaterial({ color: 0xfde047 }),
    );
    weakPointMesh.position.set(0, 0.48, -0.48);
    bodyPivot.add(weakPointMesh);
  } else {
    // Large Boss: Colossal Titan with crowned head, massive arms, dorsal wings, and spinning weak core
    bodyPivot.position.y = 2.05;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.82, 2.0, 8), armorMat);
    torso.position.y = 0.8;
    bodyPivot.add(torso);

    // Dorsal armored fins/wings
    const wingL = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.5, 0.18), darkMat);
    wingL.position.set(-1.35, 1.45, 0.65);
    wingL.rotation.z = 0.35;
    const wingR = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.5, 0.18), darkMat);
    wingR.position.set(1.35, 1.45, 0.65);
    wingR.rotation.z = -0.35;
    bodyPivot.add(wingL, wingR);

    // Crowned head
    headPivot.position.set(0, 2.05, -0.2);
    bodyPivot.add(headPivot);
    const skull = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), darkMat);
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.18, 0.15), eyeMat);
    eye.position.set(0, 0.05, -0.48);
    const hornL = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.9, 5), armorMat);
    hornL.position.set(-0.42, 0.55, 0);
    hornL.rotation.z = 0.4;
    const hornR = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.9, 5), armorMat);
    hornR.position.set(0.42, 0.55, 0);
    hornR.rotation.z = -0.4;
    headPivot.add(skull, eye, hornL, hornR);

    // Massive articulated arms
    leftArm = new THREE.Group();
    leftArm.position.set(-1.45, 1.55, 0);
    bodyPivot.add(leftArm);
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.85, 0.58), armorMat);
    armL.position.y = -0.82;
    const clawL = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.1, 5), eyeMat);
    clawL.rotation.x = -Math.PI / 2;
    clawL.position.set(0, -1.65, -0.5);
    leftArm.add(armL, clawL);

    rightArm = new THREE.Group();
    rightArm.position.set(1.45, 1.55, 0);
    bodyPivot.add(rightArm);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(0.58, 1.85, 0.58), armorMat);
    armR.position.y = -0.82;
    const giantBlade = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.4, 2.8), darkMat);
    giantBlade.position.set(0, -1.55, -1.25);
    const bladeGlow = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 2.65), eyeMat);
    bladeGlow.position.set(0, -1.55, -1.32);
    rightArm.add(armR, giantBlade, bladeGlow);

    // Heavy titan legs
    for (const lx of [-0.68, 0.68]) {
      const leg = new THREE.Group();
      leg.position.set(lx, -0.15, 0);
      const limb = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.9, 0.68), darkMat);
      limb.position.y = -0.92;
      leg.add(limb);
      bodyPivot.add(leg);
      legs.push(leg);
    }

    // Glowing Weak Point Core + rotating energy ring
    weakPointMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.55, 0),
      new THREE.MeshBasicMaterial({ color: 0xfde047 }),
    );
    weakPointMesh.position.set(0, 0.95, -1.05);
    bodyPivot.add(weakPointMesh);

    coreRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.75, 0.07, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xfef08a }),
    );
    coreRing.position.set(0, 0.95, -1.05);
    bodyPivot.add(coreRing);
  }

  // Blue bind constraint ring (visible when Anchor binds enemy)
  const bindRing = new THREE.Mesh(
    new THREE.TorusGeometry(e.radius + 0.25, 0.07, 8, 24),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 }),
  );
  bindRing.rotation.x = Math.PI / 2;
  bindRing.position.y = e.kind === 'large' ? 1.5 : 0.9;
  bindRing.visible = false;
  group.add(bindRing);

  // Target lock-on ring
  const lockRing = new THREE.Mesh(
    new THREE.RingGeometry(e.radius + 0.15, e.radius + 0.35, 28),
    new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide }),
  );
  lockRing.rotation.x = -Math.PI / 2;
  lockRing.position.y = 0.06;
  lockRing.visible = false;
  group.add(lockRing);

  return {
    group,
    bodyPivot,
    headPivot,
    leftArm,
    rightArm,
    legs,
    coreRing,
    weakPointMesh,
    bindRing,
    lockRing,
    primaryMats,
    animPhase: e.id.length * 1.1,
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

  const baseBodyY = e.kind === 'large' ? 2.05 : e.kind === 'medium' ? 1.3 : 0.62;
  let bodyY = baseBodyY;
  let bodyPitch = 0;
  let bodyRoll = 0;
  let lArmX = 0.2;
  let lArmZ = 0.1;
  let rArmX = 0.25;
  let rArmZ = -0.1;

  if (e.state === 'Staggered') {
    // Hunched forward and swaying clearly -> obvious stagger / weak-point exposure!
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
    // Unmistakable attack windup telegraph!
    const shake = Math.sin(rig.animPhase * 9.0) * 0.04;
    if (e.kind === 'small') {
      // Crouch low and coil back to pounce
      bodyY = baseBodyY * 0.72;
      bodyPitch = -0.25;
      bodyRoll = shake;
    } else {
      // Raise weapon arm(s) high in a dramatic telegraph
      bodyPitch = -0.18;
      bodyRoll = shake;
      rArmX = 2.35;
      rArmZ = -0.45;
      lArmX = e.kind === 'large' ? 1.8 : 0.7;
      lArmZ = 0.35;
    }
  } else if (e.state === 'Attack') {
    // Forward strike slam / sweep
    bodyPitch = 0.32;
    rArmX = -0.55;
    rArmZ = 0.4;
    lArmX = 0.3;
  } else if (speed > 0.25) {
    // Walking / stalking stride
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
    // Breathing idle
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

  if (rig.coreRing && !isFrozen) {
    rig.coreRing.rotation.z += dt * (e.state === 'Windup' ? 5.0 : 1.6);
  }
  if (rig.weakPointMesh && !isFrozen) {
    rig.weakPointMesh.rotation.y += dt * 2.2;
    const pulse = e.state === 'Staggered' ? 1.25 + Math.sin(rig.animPhase * 4) * 0.18 : 1.0;
    rig.weakPointMesh.scale.setScalar(pulse);
  }

  rig.bindRing.visible = e.boundTimer > 0;
  if (rig.bindRing.visible && !isFrozen) {
    rig.bindRing.rotation.z += dt * 3.0;
  }

  // Emissive state tinting
  for (const m of rig.primaryMats) {
    if (e.hitFlashTimer > 0) {
      m.emissive.setHex(0xffffff);
      m.emissiveIntensity = 0.7;
    } else if (e.state === 'Staggered') {
      m.emissive.setHex(0xf59e0b);
      m.emissiveIntensity = 0.55;
    } else if (e.boundTimer > 0) {
      m.emissive.setHex(0x3b82f6);
      m.emissiveIntensity = 0.45;
    } else if (e.state === 'Windup') {
      m.emissive.setHex(0xdc2626);
      m.emissiveIntensity = 0.55;
    } else {
      m.emissive.setHex(0x1f0a14);
      m.emissiveIntensity = 0.15;
    }
  }
}

export type { UnitRole };
