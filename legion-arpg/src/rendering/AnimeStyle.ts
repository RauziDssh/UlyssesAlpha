import * as THREE from 'three';

/**
 * High-Grade Anime Cel-Shading & Procedural Material System:
 * - Custom GLSL Anime ShaderMaterial with:
 *   * Crisp 2-3 band cel shading with artist-tinted shadow color (warm peach for skin, indigo for cloth, crimson-violet for enemies)
 *   * View-dependent Fresnel Rim Light (anime backlight edge highlight)
 *   * Stylized Specular Band (angel-ring hair highlight / sharp metallic glint)
 *   * Dynamic runtime uniforms for hitFlash, status emissive tint, and ghost opacity
 * - Inverted-hull ink outlines attached directly to meshes
 * - Procedural high-res anime face CanvasTexture + fallback VFX textures (upgraded by PNG textures when loaded)
 */

export interface AnimeMaterialOptions {
  color: number;
  shadowColor?: number;
  rimColor?: number;
  rimPower?: number;
  rimStrength?: number;
  specStrength?: number;
  specThreshold?: number;
  kind?: 'skin' | 'cloth' | 'hair' | 'metal' | 'enemy';
  map?: THREE.Texture | null;
  emissive?: number;
  emissiveIntensity?: number;
}

export interface AnimeShaderUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uBaseColor: THREE.IUniform<THREE.Color>;
  uShadowColor: THREE.IUniform<THREE.Color>;
  uRimColor: THREE.IUniform<THREE.Color>;
  uRimPower: THREE.IUniform<number>;
  uRimStrength: THREE.IUniform<number>;
  uSpecStrength: THREE.IUniform<number>;
  uSpecThreshold: THREE.IUniform<number>;
  uLightDir: THREE.IUniform<THREE.Vector3>;
  uEmissive: THREE.IUniform<THREE.Color>;
  uEmissiveIntensity: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
  uUseMap: THREE.IUniform<number>;
  uMap: THREE.IUniform<THREE.Texture | null>;
}

export type AnimeMaterial = THREE.ShaderMaterial & {
  userData: {
    isAnimeShader: true;
    baseEmissiveHex: number;
    baseEmissiveIntensity: number;
  };
};

const ANIME_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;

void main() {
  vUv = uv;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>

  vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const ANIME_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uBaseColor;
uniform vec3 uShadowColor;
uniform vec3 uRimColor;
uniform float uRimPower;
uniform float uRimStrength;
uniform float uSpecStrength;
uniform float uSpecThreshold;
uniform vec3 uLightDir;
uniform vec3 uEmissive;
uniform float uEmissiveIntensity;
uniform float uOpacity;
uniform float uUseMap;
uniform sampler2D uMap;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 H = normalize(L + V);

  vec3 albedo = uBaseColor;
  if (uUseMap > 0.5) {
    vec4 tex = texture2D(uMap, vUv);
    albedo *= tex.rgb;
  }

  // Crisp anime 2-band cel shading with soft transition edge
  float ndotl = dot(N, L);
  float litBand = smoothstep(0.02, 0.12, ndotl);
  float midBand = smoothstep(-0.28, -0.18, ndotl);

  vec3 deepShadow = albedo * uShadowColor * 0.82;
  vec3 midShadow = albedo * mix(uShadowColor, vec3(1.0), 0.42);
  vec3 litColor = albedo * 1.06;

  vec3 col = mix(deepShadow, midShadow, midBand);
  col = mix(col, litColor, litBand);

  // Stylized anime specular highlight band (angel-ring / crisp metal glint)
  float ndoth = max(dot(N, H), 0.0);
  float spec = smoothstep(uSpecThreshold, uSpecThreshold + 0.03, ndoth) * litBand * uSpecStrength;
  col += vec3(1.0, 0.99, 0.96) * spec;

  // View-dependent anime Fresnel rim light (stronger on lit side)
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), uRimPower);
  float rimMask = smoothstep(0.28, 0.52, fresnel) * (0.45 + 0.55 * litBand);
  col += uRimColor * rimMask * uRimStrength;

  // Emissive glow (exceeds 1.0 to trigger UnrealBloomPass selectively!)
  col += uEmissive * uEmissiveIntensity;

  gl_FragColor = vec4(col, uOpacity);
}
`;

const SHARED_LIGHT_DIR = new THREE.Vector3(0.45, 0.82, 0.36).normalize();

export function createAnimeShaderMaterial(opts: AnimeMaterialOptions): AnimeMaterial {
  const kind = opts.kind ?? 'cloth';
  const defaultShadow =
    kind === 'skin'
      ? 0xe8b4a8
      : kind === 'enemy'
        ? 0x6b2852
        : kind === 'metal'
          ? 0x6f84ad
          : 0x7a82ad;
  const defaultRim =
    kind === 'enemy'
      ? 0xf43f5e
      : kind === 'hair'
        ? 0xfff7d6
        : kind === 'metal'
          ? 0xbae6fd
          : 0x93c5fd;

  const uniforms: AnimeShaderUniforms = {
    uBaseColor: { value: new THREE.Color(opts.color) },
    uShadowColor: { value: new THREE.Color(opts.shadowColor ?? defaultShadow) },
    uRimColor: { value: new THREE.Color(opts.rimColor ?? defaultRim) },
    uRimPower: { value: opts.rimPower ?? (kind === 'enemy' ? 2.6 : 3.0) },
    uRimStrength: { value: opts.rimStrength ?? (kind === 'skin' ? 0.28 : kind === 'enemy' ? 0.72 : 0.48) },
    uSpecStrength: {
      value:
        opts.specStrength ??
        (kind === 'metal' ? 0.65 : kind === 'hair' ? 0.42 : kind === 'enemy' ? 0.48 : 0.12),
    },
    uSpecThreshold: {
      value: opts.specThreshold ?? (kind === 'metal' ? 0.92 : kind === 'hair' ? 0.86 : 0.95),
    },
    uLightDir: { value: SHARED_LIGHT_DIR },
    uEmissive: { value: new THREE.Color(opts.emissive ?? 0x000000) },
    uEmissiveIntensity: { value: opts.emissiveIntensity ?? 0 },
    uOpacity: { value: 1.0 },
    uUseMap: { value: opts.map ? 1.0 : 0.0 },
    uMap: { value: opts.map ?? null },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: ANIME_VERTEX_SHADER,
    fragmentShader: ANIME_FRAGMENT_SHADER,
  }) as AnimeMaterial;

  mat.userData = {
    isAnimeShader: true,
    baseEmissiveHex: opts.emissive ?? 0x000000,
    baseEmissiveIntensity: opts.emissiveIntensity ?? 0,
  };
  return mat;
}

export function setAnimeMaterialState(
  mat: AnimeMaterial,
  emissiveHex: number | null,
  emissiveIntensity: number,
  opacity = 1.0,
): void {
  const u = mat.uniforms as AnimeShaderUniforms;
  if (emissiveHex !== null) {
    u.uEmissive.value.setHex(emissiveHex);
    u.uEmissiveIntensity.value = emissiveIntensity;
  } else {
    u.uEmissive.value.setHex(mat.userData.baseEmissiveHex);
    u.uEmissiveIntensity.value = mat.userData.baseEmissiveIntensity;
  }
  u.uOpacity.value = opacity;
  mat.transparent = opacity < 0.99;
}

const outlineMatCache = new Map<number, THREE.MeshBasicMaterial>();
const skinnedOutlineMatCache = new Map<string, THREE.ShaderMaterial>();

export function getOutlineMaterial(color = 0x121326): THREE.MeshBasicMaterial {
  let m = outlineMatCache.get(color);
  if (!m) {
    m = new THREE.MeshBasicMaterial({
      color,
      side: THREE.BackSide,
    });
    outlineMatCache.set(color, m);
  }
  return m;
}

const SKINNED_OUTLINE_VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform float uOutlineWidth;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  transformed += normalize(objectNormal) * uOutlineWidth;
  #include <skinning_vertex>
  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
}
`;

const SKINNED_OUTLINE_FRAG = /* glsl */ `
uniform vec3 uColor;
void main() {
  gl_FragColor = vec4(uColor, 1.0);
}
`;

/**
 * Adds a crisp inverted-hull anime ink outline child to a Mesh or SkinnedMesh.
 * For SkinnedMesh, uses normal-extrusion skinning shader bound to the exact same skeleton!
 */
export function addAnimeOutline(
  mesh: THREE.Mesh,
  thicknessScale = 1.055,
  outlineColor = 0x121326,
): THREE.Mesh {
  if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
    const sm = mesh as THREE.SkinnedMesh;
    const width = Math.max(0.008, (thicknessScale - 1.0) * 0.22);
    const key = `${outlineColor}_${width.toFixed(4)}`;
    let mat = skinnedOutlineMatCache.get(key);
    if (!mat) {
      mat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(outlineColor) },
          uOutlineWidth: { value: width },
        },
        vertexShader: SKINNED_OUTLINE_VERT,
        fragmentShader: SKINNED_OUTLINE_FRAG,
        side: THREE.BackSide,
      });
      skinnedOutlineMatCache.set(key, mat);
    }
    const outline = new THREE.SkinnedMesh(sm.geometry, mat);
    outline.bind(sm.skeleton, sm.bindMatrix);
    outline.renderOrder = -1;
    sm.parent?.add(outline);
    return outline;
  }

  const outline = new THREE.Mesh(mesh.geometry, getOutlineMaterial(outlineColor));
  outline.scale.setScalar(thicknessScale);
  outline.renderOrder = -1;
  mesh.add(outline);
  return outline;
}

const faceTexCache = new Map<string, THREE.CanvasTexture>();
let magicCircleTex: THREE.Texture | null = null;
let slashArcTex: THREE.Texture | null = null;
let starFlareTex: THREE.Texture | null = null;
let externalVfxLoaded = false;

/**
 * Loads high-resolution generated PNG VFX textures from /textures/ if available,
 * seamlessly upgrading the procedural CanvasTexture fallbacks.
 */
export function preloadExternalVfxTextures(): void {
  if (externalVfxLoaded || typeof window === 'undefined') return;
  externalVfxLoaded = true;
  const loader = new THREE.TextureLoader();

  const tryLoad = (url: string, assign: (tex: THREE.Texture) => void) => {
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        assign(tex);
      },
      undefined,
      () => {
        // Keep procedural fallback if PNG not present
      },
    );
  };

  tryLoad('/textures/vfx_magic_circle.png', (t) => {
    magicCircleTex = t;
  });
  tryLoad('/textures/vfx_slash_arc.png', (t) => {
    slashArcTex = t;
  });
  tryLoad('/textures/vfx_star_flare.png', (t) => {
    starFlareTex = t;
  });
}

/**
 * Generates an anime face CanvasTexture with crisp eyes, gradient irises, specular catchlights,
 * eyelashes, brows, soft cheek blush, and a determined mouth.
 */
export function getAnimeFaceTexture(eyeHex: number, hairHex: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const key = `${eyeHex.toString(16)}_${hairHex.toString(16)}`;
  const cached = faceTexCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffead6';
  ctx.fillRect(0, 0, 256, 256);

  const chinGrad = ctx.createLinearGradient(0, 195, 0, 256);
  chinGrad.addColorStop(0, 'rgba(225, 168, 145, 0)');
  chinGrad.addColorStop(1, 'rgba(215, 148, 128, 0.32)');
  ctx.fillStyle = chinGrad;
  ctx.fillRect(0, 195, 256, 61);

  const eyeColor = `#${eyeHex.toString(16).padStart(6, '0')}`;
  const hairColor = `#${hairHex.toString(16).padStart(6, '0')}`;

  const drawEye = (cx: number, cy: number, flip: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(flip, 1);

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(0, 2, 18, 20, 0, 0, Math.PI * 2);
    ctx.fill();

    const irisGrad = ctx.createLinearGradient(0, -14, 0, 18);
    irisGrad.addColorStop(0, '#161b33');
    irisGrad.addColorStop(0.45, eyeColor);
    irisGrad.addColorStop(1, '#ffffff');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.ellipse(1, 2, 13, 16, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#111526';
    ctx.beginPath();
    ctx.ellipse(1, 2, 5.5, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-4.5, -5, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(5.5, 7, 2.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#1a1528';
    ctx.lineWidth = 5.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 5, 20, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(40, 28, 48, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 2, 18, Math.PI * 0.2, Math.PI * 0.8);
    ctx.stroke();

    ctx.strokeStyle = hairColor;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(-16, -24);
    ctx.quadraticCurveTo(0, -29, 15, -21);
    ctx.stroke();

    ctx.restore();
  };

  drawEye(96, 132, 1);
  drawEye(160, 132, -1);

  const drawBlush = (cx: number, cy: number) => {
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, 18);
    g.addColorStop(0, 'rgba(255, 128, 148, 0.36)');
    g.addColorStop(1, 'rgba(255, 128, 148, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.fill();
  };
  drawBlush(76, 160);
  drawBlush(180, 160);

  ctx.fillStyle = 'rgba(180, 118, 98, 0.55)';
  ctx.beginPath();
  ctx.arc(128, 156, 2.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#9f5a5a';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(118, 178);
  ctx.quadraticCurveTo(128, 183, 138, 178);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  faceTexCache.set(key, tex);
  return tex;
}

export function getMagicCircleTexture(): THREE.Texture | null {
  if (magicCircleTex) return magicCircleTex;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 256, 256);
  ctx.translate(128, 128);

  const rad = ctx.createRadialGradient(0, 0, 60, 0, 0, 122);
  rad.addColorStop(0, 'rgba(255,255,255,0)');
  rad.addColorStop(0.75, 'rgba(255,255,255,0.22)');
  rad.addColorStop(0.92, 'rgba(255,255,255,0.95)');
  rad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = rad;
  ctx.beginPath();
  ctx.arc(0, 0, 122, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(0, 0, 112, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 94, 0, Math.PI * 2);
  ctx.stroke();

  const drawTri = (rot: number, r: number) => {
    ctx.beginPath();
    for (let i = 0; i <= 3; i++) {
      const a = rot + (i * Math.PI * 2) / 3;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };
  ctx.lineWidth = 2.6;
  drawTri(0, 94);
  drawTri(Math.PI / 3, 94);

  ctx.lineWidth = 2;
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI * 2) / 12;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 96, Math.sin(a) * 96);
    ctx.lineTo(Math.cos(a) * 110, Math.sin(a) * 110);
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(0, 0, 48, 0, Math.PI * 2);
  ctx.stroke();

  magicCircleTex = new THREE.CanvasTexture(canvas);
  magicCircleTex.needsUpdate = true;
  return magicCircleTex;
}

export function getSlashArcTexture(): THREE.Texture | null {
  if (slashArcTex) return slashArcTex;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 256, 256);
  ctx.translate(128, 128);

  const segs = 48;
  const startA = -Math.PI * 0.72;
  const endA = Math.PI * 0.45;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const a0 = startA + (endA - startA) * t0;
    const a1 = startA + (endA - startA) * t1;
    const alpha = Math.pow(t1, 1.4) * Math.sin(Math.min(1, t1 * 1.15) * Math.PI);
    const outerR = 118;
    const innerR = 118 - (12 + 54 * Math.sin(t1 * Math.PI));

    ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, alpha * 1.15).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(0, 0, outerR, a0, a1);
    ctx.arc(0, 0, Math.max(20, innerR), a1, a0, true);
    ctx.closePath();
    ctx.fill();
  }

  slashArcTex = new THREE.CanvasTexture(canvas);
  slashArcTex.needsUpdate = true;
  return slashArcTex;
}

export function getStarFlareTexture(): THREE.Texture | null {
  if (starFlareTex) return starFlareTex;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 128, 128);
  ctx.translate(64, 64);

  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 52);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.35, 'rgba(255,255,255,0.65)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 52, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  const drawSpike = (rx: number, ry: number) => {
    ctx.beginPath();
    ctx.moveTo(0, -ry);
    ctx.quadraticCurveTo(rx * 0.25, -ry * 0.25, rx, 0);
    ctx.quadraticCurveTo(rx * 0.25, ry * 0.25, 0, ry);
    ctx.quadraticCurveTo(-rx * 0.25, ry * 0.25, -rx, 0);
    ctx.quadraticCurveTo(-rx * 0.25, -ry * 0.25, 0, -ry);
    ctx.closePath();
    ctx.fill();
  };
  drawSpike(60, 10);
  drawSpike(10, 60);

  starFlareTex = new THREE.CanvasTexture(canvas);
  starFlareTex.needsUpdate = true;
  return starFlareTex;
}
