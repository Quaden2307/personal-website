import type { CollisionField, Vec3Like } from "../../core/types";

/** One column of the test valley: a cone frustum standing on the ground. */
export interface Pillar {
  x: number;
  z: number;
  height: number;
  baseRadius: number;
  topRadius: number;
}

export interface GreyboxLayout {
  pillars: Pillar[];
  /** Pillars stand within this distance of the origin. */
  radius: number;
}

/** Where the vehicle starts, kept clear of pillars. */
export const SPAWN = { x: 0, y: 260, z: 1500 } as const;

/** Every pillar's top is this fraction of its base, so one shared mesh can draw them all. */
export const TAPER = 0.8;

const FIELD_RADIUS = 1900;
const PILLAR_COUNT = 150;

/**
 * Scatters pillars in loose clusters with open corridors between them, the way
 * Zhangjiajie's pillars stand, so that flying between them can be practised
 * before the real scenery exists.
 */
export function buildLayout(rng: () => number): GreyboxLayout {
  const clusters = Array.from({ length: 11 }, () => {
    const distance = FIELD_RADIUS * 0.85 * Math.sqrt(rng());
    const angle = rng() * Math.PI * 2;
    return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance, spread: 170 + rng() * 190 };
  });
  // Roughly normal, from two uniform numbers.
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(rng() * Math.PI * 2);

  const pillars: Pillar[] = [];
  for (let attempt = 0; attempt < 6000 && pillars.length < PILLAR_COUNT; attempt++) {
    let x: number;
    let z: number;
    if (rng() < 0.8) {
      const cluster = clusters[Math.floor(rng() * clusters.length)];
      x = cluster.x + gaussian() * cluster.spread;
      z = cluster.z + gaussian() * cluster.spread;
    } else {
      const distance = FIELD_RADIUS * Math.sqrt(rng());
      const angle = rng() * Math.PI * 2;
      x = Math.cos(angle) * distance;
      z = Math.sin(angle) * distance;
    }
    const baseRadius = 14 + 28 * Math.pow(rng(), 1.6);
    const height = 120 + 210 * rng();
    const gap = 42 + 50 * rng();

    if (Math.hypot(x, z) > FIELD_RADIUS) continue;
    // Keep the first seconds of flight clear: a lane running north from the spawn point.
    if (Math.abs(x - SPAWN.x) < 110 + baseRadius && z < SPAWN.z + 250 && z > SPAWN.z - 900) continue;
    if (pillars.some((other) => Math.hypot(other.x - x, other.z - z) < other.baseRadius + baseRadius + gap)) continue;

    pillars.push({ x, z, height, baseRadius, topRadius: baseRadius * TAPER });
  }
  return { pillars, radius: FIELD_RADIUS };
}

/** Exact distance from a point to an upright cone frustum whose base sits on y = 0. */
function pillarDistance(pillar: Pillar, x: number, y: number, z: number): number {
  const half = pillar.height / 2;
  const qx = Math.hypot(x - pillar.x, z - pillar.z);
  const qy = y - half;
  const r1 = pillar.baseRadius;
  const r2 = pillar.topRadius;

  const k2x = r2 - r1;
  const k2y = 2 * half;
  const cax = qx - Math.min(qx, qy < 0 ? r1 : r2);
  const cay = Math.abs(qy) - half;
  const t = Math.min(1, Math.max(0, ((r2 - qx) * k2x + (half - qy) * k2y) / (k2x * k2x + k2y * k2y)));
  const cbx = qx - r2 + k2x * t;
  const cby = qy - half + k2y * t;
  const sign = cbx < 0 && cay < 0 ? -1 : 1;
  return sign * Math.sqrt(Math.min(cax * cax + cay * cay, cbx * cbx + cby * cby));
}

const CELL = 200;

/**
 * The valley as a distance field: flat ground plus the pillars. Pillars are
 * looked up through a grid, so a query costs the same however many there are.
 * Far from every pillar the answer is capped, which under-estimates and never
 * over-estimates, as the contract asks.
 */
export function createCollision(layout: GreyboxLayout): CollisionField {
  const largest = layout.pillars.reduce((radius, pillar) => Math.max(radius, pillar.baseRadius), 0);
  // A pillar outside the 3 by 3 cells around a point is at least this far away.
  const cap = CELL - largest;
  const cells = new Map<number, Pillar[]>();
  const key = (cx: number, cz: number) => cx * 4096 + cz;
  for (const pillar of layout.pillars) {
    const k = key(Math.floor(pillar.x / CELL), Math.floor(pillar.z / CELL));
    const list = cells.get(k);
    if (list) list.push(pillar);
    else cells.set(k, [pillar]);
  }

  const distance = (x: number, y: number, z: number): number => {
    let nearest = Math.min(y, cap);
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = cells.get(key(cx + dx, cz + dz));
        if (!list) continue;
        for (const pillar of list) {
          const d = pillarDistance(pillar, x, y, z);
          if (d < nearest) nearest = d;
        }
      }
    }
    return nearest;
  };

  const e = 0.5;
  return {
    distance,
    normal<T extends Vec3Like>(x: number, y: number, z: number, out: T): T {
      const nx = distance(x + e, y, z) - distance(x - e, y, z);
      const ny = distance(x, y + e, z) - distance(x, y - e, z);
      const nz = distance(x, y, z + e) - distance(x, y, z - e);
      const length = Math.hypot(nx, ny, nz);
      if (length < 1e-6) {
        out.x = 0;
        out.y = 1;
        out.z = 0;
      } else {
        out.x = nx / length;
        out.y = ny / length;
        out.z = nz / length;
      }
      return out;
    },
    groundHeight: () => 0,
  };
}
