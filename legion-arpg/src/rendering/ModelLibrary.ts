import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import {
  addAnimeOutline,
  createAnimeShaderMaterial,
  getAnimeFaceTexture,
  type AnimeMaterial,
} from './AnimeStyle';

export type ModelKey =
  | 'heroine_rigged'
  | 'charm_weapon'
  | 'enemy_small'
  | 'enemy_medium'
  | 'enemy_large';

const MODEL_URLS: Record<ModelKey, string> = {
  heroine_rigged: '/models/heroine_rigged.glb',
  charm_weapon: '/models/charm_weapon.glb',
  enemy_small: '/models/enemy_small.glb',
  enemy_medium: '/models/enemy_medium.glb',
  enemy_large: '/models/enemy_large.glb',
};

interface CachedGltf {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

export interface HeroinePalette {
  uniformColor: number;
  trimColor: number;
  hairColor: number;
  eyeColor: number;
  isLeader: boolean;
}

/**
 * Loads Blender-generated anime GLB assets (including rigged SkinnedMesh + AnimationClips)
 * via GLTFLoader and caches template scenes. Provides SkeletonUtils-cloned instances restyled
 * with our custom Skinning-capable Anime GLSL Cel-Shader + Ink Outlines!
 */
export class ModelLibrary {
  private readonly loader = new GLTFLoader();
  private readonly cache = new Map<ModelKey, CachedGltf>();
  private started = false;
  private version = 0;

  get loadedVersion(): number {
    return this.version;
  }

  preloadAll(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;

    for (const key of Object.keys(MODEL_URLS) as ModelKey[]) {
      this.loader.load(
        MODEL_URLS[key],
        (gltf) => {
          this.cache.set(key, {
            scene: gltf.scene,
            animations: gltf.animations ?? [],
          });
          this.version++;
        },
        undefined,
        () => {
          // Graceful fallback to procedural rig if GLB unavailable
        },
      );
    }
  }

  has(key: ModelKey): boolean {
    return this.cache.has(key);
  }

  /**
   * Instantiates a SkeletonUtils-cloned rigged heroine with per-character anime colors,
   * procedural anime face texture, skinning-aware cel shader, outlines, and all Action clips.
   */
  instantiateRiggedHeroine(
    palette: HeroinePalette,
    outlineColor = 0x121326,
  ): {
    root: THREE.Group;
    clips: Map<string, THREE.AnimationClip>;
    animeMats: AnimeMaterial[];
  } | null {
    const cached = this.cache.get('heroine_rigged');
    if (!cached) return null;

    const root = SkeletonUtils.clone(cached.scene) as THREE.Group;
    const animeMats: AnimeMaterial[] = [];

    const uniformMat = createAnimeShaderMaterial({
      color: palette.uniformColor,
      kind: 'cloth',
      rimColor: palette.trimColor,
    });
    const accentMat = createAnimeShaderMaterial({
      color: palette.trimColor,
      kind: 'cloth',
      rimColor: 0xffffff,
      rimStrength: 0.55,
    });
    const navyMat = createAnimeShaderMaterial({
      color: 0x1e253e,
      kind: 'cloth',
      rimColor: palette.trimColor,
    });
    const skinMat = createAnimeShaderMaterial({
      color: 0xffead6,
      kind: 'skin',
      rimColor: 0xfff1e0,
    });
    const faceTex = getAnimeFaceTexture(palette.eyeColor, palette.hairColor);
    const faceMat = createAnimeShaderMaterial({
      color: faceTex ? 0xffffff : 0xffead6,
      kind: 'skin',
      map: faceTex,
      rimStrength: 0.2,
    });
    const hairMat = createAnimeShaderMaterial({
      color: palette.hairColor,
      kind: 'hair',
      rimColor: 0xffffff,
      specStrength: 0.45,
      specThreshold: 0.84,
    });
    const glowMat = createAnimeShaderMaterial({
      color: palette.trimColor,
      kind: 'metal',
      emissive: palette.trimColor,
      emissiveIntensity: 0.65,
      rimColor: palette.trimColor,
    });

    animeMats.push(uniformMat, accentMat, navyMat, skinMat, faceMat, hairMat, glowMat);

    // Collect meshes first so adding sibling SkinnedMesh outlines doesn't mutate traversal mid-loop
    const meshes: THREE.Mesh[] = [];
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        meshes.push(obj);
      }
    });

    for (const mesh of meshes) {
      const srcMat = mesh.material as THREE.MeshStandardMaterial | undefined;
      const mName = srcMat?.name ?? '';

      if (mName.includes('Mat_Face')) {
        mesh.material = faceMat;
      } else if (mName.includes('Mat_Hair')) {
        mesh.material = hairMat;
      } else if (mName.includes('Mat_Skin')) {
        mesh.material = skinMat;
      } else if (mName.includes('Mat_Navy')) {
        mesh.material = navyMat;
      } else if (mName.includes('Mat_Accent')) {
        mesh.material = palette.isLeader || !mesh.name.includes('Cape') ? accentMat : navyMat;
      } else if (mName.includes('Mat_Glow')) {
        mesh.material = glowMat;
      } else {
        mesh.material = uniformMat;
      }

      if (!mName.includes('Mat_Glow') && !mesh.name.includes('Bang_')) {
        addAnimeOutline(mesh, 1.055, outlineColor);
      }
    }

    const clips = new Map<string, THREE.AnimationClip>();
    for (const clip of cached.animations) {
      clips.set(clip.name, clip);
    }

    return { root, clips, animeMats };
  }

  /**
   * Clones a loaded static/hierarchical GLB scene (weapons, enemies) and converts its materials
   * into our custom Anime GLSL Shader with inverted-hull ink outlines.
   */
  instantiate(
    key: Exclude<ModelKey, 'heroine_rigged'>,
    opts: {
      isEnemy: boolean;
      accentHex?: number;
      outlineColor: number;
      outlineThickness?: number;
    },
  ): { root: THREE.Group; animeMats: AnimeMaterial[]; coreMat: AnimeMaterial | null } | null {
    const cached = this.cache.get(key);
    if (!cached) return null;

    const root = cached.scene.clone(true);
    const animeMats: AnimeMaterial[] = [];
    let coreMat: AnimeMaterial | null = null;
    const thickness = opts.outlineThickness ?? 1.055;

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const srcMat = obj.material as THREE.MeshStandardMaterial | undefined;
      const matName = srcMat?.name ?? '';
      const isGlow =
        matName.includes('Glow') ||
        matName.includes('WeakCore') ||
        (srcMat?.emissiveIntensity ?? 0) > 0.5;
      const isAccent = matName.includes('Accent');

      const baseColor =
        isAccent && opts.accentHex !== undefined
          ? opts.accentHex
          : srcMat?.color
            ? srcMat.color.getHex()
            : 0xe2e8f0;

      if (isGlow) {
        const glowColor = matName.includes('WeakCore')
          ? 0xfde047
          : isAccent && opts.accentHex !== undefined
            ? opts.accentHex
            : srcMat?.emissive && srcMat.emissive.getHex() !== 0
              ? srcMat.emissive.getHex()
              : opts.accentHex ?? 0x38bdf8;
        const m = createAnimeShaderMaterial({
          color: glowColor,
          kind: 'metal',
          emissive: glowColor,
          emissiveIntensity: matName.includes('WeakCore') ? 0.95 : 0.65,
          rimColor: glowColor,
          rimStrength: 0.45,
        });
        obj.material = m;
        if (obj.name === 'MagiCore' || matName.includes('CHARM_Glow')) {
          coreMat = m;
        }
        return;
      }

      const animeMat = createAnimeShaderMaterial({
        color: baseColor,
        kind: opts.isEnemy ? 'enemy' : 'metal',
        rimColor: opts.isEnemy ? 0xf43f5e : opts.accentHex ?? 0x7dd3fc,
      });
      obj.material = animeMat;
      animeMats.push(animeMat);
      addAnimeOutline(obj, thickness, opts.outlineColor);
    });

    return { root, animeMats, coreMat };
  }
}

export const modelLibrary = new ModelLibrary();
