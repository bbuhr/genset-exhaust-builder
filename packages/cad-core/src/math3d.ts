import type { DirectionAxis } from './types.ts';

export const EPS = 1e-6;

export class Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;

  constructor(x: number, y: number, z: number) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  add(o: Vec3): Vec3 {
    return new Vec3(this.x + o.x, this.y + o.y, this.z + o.z);
  }

  sub(o: Vec3): Vec3 {
    return new Vec3(this.x - o.x, this.y - o.y, this.z - o.z);
  }

  scale(s: number): Vec3 {
    return new Vec3(this.x * s, this.y * s, this.z * s);
  }

  neg(): Vec3 {
    return new Vec3(-this.x, -this.y, -this.z);
  }

  dot(o: Vec3): number {
    return this.x * o.x + this.y * o.y + this.z * o.z;
  }

  cross(o: Vec3): Vec3 {
    return new Vec3(
      this.y * o.z - this.z * o.y,
      this.z * o.x - this.x * o.z,
      this.x * o.y - this.y * o.x,
    );
  }

  normSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }

  norm(): number {
    return Math.sqrt(this.normSq());
  }

  normalized(): Vec3 {
    const n = this.norm();
    if (n < EPS) {
      throw new Error('Vetor de comprimento nulo não pode ser normalizado.');
    }
    return new Vec3(this.x / n, this.y / n, this.z / n);
  }

  toTuple(): [number, number, number] {
    return [round6(this.x), round6(this.y), round6(this.z)];
  }
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function round6(n: number): number {
  return Math.round(n * 1000000) / 1000000;
}

export const DIRECTION_MAP: Record<DirectionAxis, Vec3> = {
  '+X': new Vec3(1, 0, 0),
  '-X': new Vec3(-1, 0, 0),
  '+Y': new Vec3(0, 1, 0),
  '-Y': new Vec3(0, -1, 0),
  '+Z': new Vec3(0, 0, 1),
  '-Z': new Vec3(0, 0, -1),
};

export function rotateRodrigues(v: Vec3, axis: Vec3, angleRad: number): Vec3 {
  const k = axis.normalized();
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  return v
    .scale(cosA)
    .add(k.cross(v).scale(sinA))
    .add(k.scale(k.dot(v) * (1 - cosA)));
}

export function anyPerpendicular(v: Vec3): Vec3 {
  const u = v.normalized();
  const ref = Math.abs(u.z) < 0.9 ? new Vec3(0, 0, 1) : new Vec3(1, 0, 0);
  return u.cross(ref).normalized();
}

export function segmentSegmentClosestPoints3D(
  p1: Vec3,
  q1: Vec3,
  p2: Vec3,
  q2: Vec3,
): { dist: number; s: number; t: number } {
  const d1 = q1.sub(p1);
  const d2 = q2.sub(p2);
  const r = p1.sub(p2);
  const a = d1.dot(d1);
  const e = d2.dot(d2);
  const f = d2.dot(r);

  if (a <= EPS && e <= EPS) {
    return { dist: p1.sub(p2).norm(), s: 0, t: 0 };
  }

  let s = 0;
  let t = 0;
  if (a <= EPS) {
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1.dot(r);
    if (e <= EPS) {
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }
  const c1 = p1.add(d1.scale(s));
  const c2 = p2.add(d2.scale(t));
  return { dist: c1.sub(c2).norm(), s, t };
}

export function segmentSegmentDistance3D(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number {
  return segmentSegmentClosestPoints3D(p1, q1, p2, q2).dist;
}
