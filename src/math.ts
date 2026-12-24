import type { Quat, Vec2, Vec3 } from './types';

export function vec(x: number, y: number): Vec2 {
  return { x, y };
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(a: Vec2, s: number): Vec2 {
  return { x: a.x * s, y: a.y * s };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function lenSq(a: Vec2): number {
  return a.x * a.x + a.y * a.y;
}

export function len(a: Vec2): number {
  return Math.hypot(a.x, a.y);
}

export function norm(a: Vec2): Vec2 {
  const l = Math.hypot(a.x, a.y);
  if (l < 1e-8) return { x: 0, y: 0 };
  return { x: a.x / l, y: a.y / l };
}

export function distSq(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const abLenSq = abX * abX + abY * abY;
  if (abLenSq < 1e-8) return { x: a.x, y: a.y };
  const t = clamp(((p.x - a.x) * abX + (p.y - a.y) * abY) / abLenSq, 0, 1);
  return {
    x: a.x + abX * t,
    y: a.y + abY * t,
  };
}

export function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export const IDENTITY_QUAT: Quat = [1, 0, 0, 0];

/**
 * Left-multiplies unit quaternion `q` by an incremental world-space rotation
 * given right-handed angular velocity `(wx, wy, wz)` over timestep `dt`.
 */
export function rotateQuatByAngularVel(
  q: Quat,
  wx: number,
  wy: number,
  wz: number,
  dt: number
): Quat {
  const mag = Math.hypot(wx, wy, wz);
  const angle = mag * dt;
  if (angle < 1e-7) return q;

  const half = angle * 0.5;
  const s = Math.sin(half) / mag;
  const dw = Math.cos(half);
  const dx = wx * s;
  const dy = wy * s;
  const dz = wz * s;

  const [qw, qx, qy, qz] = q;
  let w = dw * qw - dx * qx - dy * qy - dz * qz;
  let x = dw * qx + dx * qw + dy * qz - dz * qy;
  let y = dw * qy - dx * qz + dy * qw + dz * qx;
  let z = dw * qz + dx * qy - dy * qx + dz * qw;

  const normLen = Math.hypot(w, x, y, z) || 1;
  w /= normLen;
  x /= normLen;
  y /= normLen;
  z /= normLen;
  return [w, x, y, z];
}

/**
 * Converts a unit quaternion [w, x, y, z] to the 3 columns of its 3x3 rotation
 * matrix representing local (1,0,0), (0,1,0), (0,0,1) axes in world space.
 */
export function quatToBasis(q: Quat): { ex: Vec3; ey: Vec3; ez: Vec3 } {
  const [w, x, y, z] = q;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  return {
    ex: {
      x: 1 - 2 * (yy + zz),
      y: 2 * (xy + wz),
      z: 2 * (xz - wy),
    },
    ey: {
      x: 2 * (xy - wz),
      y: 1 - 2 * (xx + zz),
      z: 2 * (yz + wx),
    },
    ez: {
      x: 2 * (xz + wy),
      y: 2 * (yz - wx),
      z: 1 - 2 * (xx + yy),
    },
  };
}
