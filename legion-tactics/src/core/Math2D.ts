export interface Vec2 {
  x: number;
  z: number;
}

export function vec2(x = 0, z = 0): Vec2 {
  return { x, z };
}

export function cloneVec2(v: Vec2): Vec2 {
  return { x: v.x, z: v.z };
}

export function addVec2(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, z: a.z + b.z };
}

export function subVec2(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, z: a.z - b.z };
}

export function scaleVec2(v: Vec2, s: number): Vec2 {
  return { x: v.x * s, z: v.z * s };
}

export function lenSqVec2(v: Vec2): number {
  return v.x * v.x + v.z * v.z;
}

export function lenVec2(v: Vec2): number {
  return Math.hypot(v.x, v.z);
}

export function distSqVec2(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

export function distVec2(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function dotVec2(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.z * b.z;
}

export function normalizeVec2(v: Vec2): Vec2 {
  const l = Math.hypot(v.x, v.z);
  if (l < 1e-8) return { x: 0, z: 0 };
  return { x: v.x / l, z: v.z / l };
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clampVec2Arena(v: Vec2, halfSize: number, margin = 1.0): Vec2 {
  const limit = halfSize - margin;
  return {
    x: clamp(v.x, -limit, limit),
    z: clamp(v.z, -limit, limit),
  };
}

/**
 * Forward vector for heading theta (theta=0 -> North (0, -1), +PI/2 -> East (1, 0))
 */
export function forwardFromHeading(theta: number): Vec2 {
  return { x: Math.sin(theta), z: -Math.cos(theta) };
}

/**
 * Right vector for heading theta (theta=0 -> East (1, 0), +PI/2 -> South (0, 1))
 */
export function rightFromHeading(theta: number): Vec2 {
  return { x: Math.cos(theta), z: Math.sin(theta) };
}

/**
 * Compute heading theta from a direction vector (dx, dz) where (0, -1) => 0
 */
export function headingFromDir(dx: number, dz: number): number {
  return Math.atan2(dx, -dz);
}

/**
 * Shortest signed angular difference from a to b in [-PI, PI]
 */
export function angleDiff(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Transform formation offset (lateral, forward) into world XZ given anchor P and heading theta
 */
export function formationToWorld(anchor: Vec2, theta: number, lateral: number, forward: number): Vec2 {
  const fwd = forwardFromHeading(theta);
  const right = rightFromHeading(theta);
  return {
    x: anchor.x + right.x * lateral + fwd.x * forward,
    z: anchor.z + right.z * lateral + fwd.z * forward,
  };
}
