import type { CollisionField, Vec3Like } from "../../core/types";
import type { DistanceData } from "./data";

/** The height of the river, metres (WATER in tools/worldgen/canyon/shape.mjs). */
export const WATER = 6;
/** The steps the ground is looked for in, metres. */
const RISE = 3;

/**
 * The canyon (or the volcano, with its sea at `water`) as the flight feels it: distances to the rock, its trees and its boulders, baked on a grid from the
 * surface as it is drawn (tools/worldgen/canyon/distance.mjs), read in straight lines between the samples.
 */
export function createCollisionField(data: DistanceData, water = WATER): CollisionField {
  const { step, cells, across, up, bricks, parts, samples, low, unit, fine } = data;
  const side = cells + 1;
  const size = side ** 3;
  const width = across * cells;
  const height = up * cells;

  const toRock = (x: number, y: number, z: number): number => {
    // Outside the grid: as at its edge, which nothing flown reaches. Above it there is only air.
    const gx = Math.min(Math.max((x - data.x) / step, 0), width - 1e-6);
    const gy = Math.min(Math.max((y - data.y) / step, 0), height - 1e-6);
    const gz = Math.min(Math.max((z - data.z) / step, 0), width - 1e-6);
    const bx = Math.floor(gx / cells);
    const by = Math.floor(gy / cells);
    const bz = Math.floor(gz / cells);
    let brick = bricks[(bz * across + bx) * up + by];
    let cx = gx - bx * cells;
    let cy = gy - by * cells;
    let cz = gz - bz * cells;
    if (brick <= -fine) {
      const hx = Math.floor((cx * 2) / cells);
      const hy = Math.floor((cy * 2) / cells);
      const hz = Math.floor((cz * 2) / cells);
      brick = parts[-fine - brick + hx + hy * 2 + hz * 4];
      if (brick < 0) brick = -brick - 1;
      else {
        cx = cx * 2 - hx * cells;
        cy = cy * 2 - hy * cells;
        cz = cz * 2 - hz * cells;
      }
    } else if (brick < 0) return low + (-brick - 1) * unit;
    const i = Math.floor(cx);
    const j = Math.floor(cy);
    const k = Math.floor(cz);
    const fx = cx - i;
    const fy = cy - j;
    const fz = cz - k;
    const at = brick * size + (k * side + j) * side + i;
    const plane = (from: number) => {
      const a = samples[from] + (samples[from + 1] - samples[from]) * fx;
      const b = samples[from + side] + (samples[from + side + 1] - samples[from + side]) * fx;
      return a + (b - a) * fy;
    };
    const near = plane(at);
    return low + (near + (plane(at + side * side) - near) * fz) * unit;
  };

  // The water is as hard as the rock.
  const distance = (x: number, y: number, z: number) => Math.min(toRock(x, y, z), y - water);

  return {
    distance,
    normal<T extends Vec3Like>(x: number, y: number, z: number, out: T): T {
      const e = 2;
      const nx = distance(x + e, y, z) - distance(x - e, y, z);
      const ny = distance(x, y + e, z) - distance(x, y - e, z);
      const nz = distance(x, y, z + e) - distance(x, y, z - e);
      const length = Math.hypot(nx, ny, nz);
      // Where it is the same all round (deep in rock, or far from it), up is as good a way out as any.
      out.x = length > 0 ? nx / length : 0;
      out.y = length > 0 ? ny / length : 1;
      out.z = length > 0 ? nz / length : 0;
      return out;
    },
    // The foot of the lowest air over a place, found from the bottom up: under an arch or a leaning wall, the floor there and not the rock overhead.
    groundHeight(x, z) {
      const top = data.y + height * step;
      let before = 0;
      for (let y = water; y < top; y += RISE) {
        const free = distance(x, y, z);
        // Nor is it any nearer than there is air: where a finer part of the grid meets a coarser one, the line between the two would say so.
        if (free > 0) return y === water ? y : y - Math.max(free, (RISE * free) / (free - before));
        before = free;
      }
      return top;
    },
  };
}
