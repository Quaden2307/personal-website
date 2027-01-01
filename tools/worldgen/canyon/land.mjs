/** The land as a map of heights, without its arches, and how high the shade of it stands over each place. */
import { clamp } from "../lib/noise.mjs";
import { toLight } from "./mesh.mjs";

/** Two maps: the land flown over, and the whole of it, coarser. `half` metres to each side of the middle. */
export const MAPS = [{ half: 4800, count: 1024 }, { half: 12288, count: 512 }];

export function createLand(maps) {
  const shades = maps.map(({ half, count, heights }) => shadeOf(heights, half, count));
  const read = (lists) => (x, z) => {
    const m = Math.max(Math.abs(x), Math.abs(z)) < maps[0].half - 12 ? 0 : 1;
    const { half, count } = maps[m];
    const list = lists[m];
    const u = clamp(((x + half) / (2 * half)) * count - 0.5, 0, count - 1.001);
    const v = clamp(((z + half) / (2 * half)) * count - 0.5, 0, count - 1.001);
    const i = Math.floor(u), k = Math.floor(v), fx = u - i, fz = v - k, n = k * count + i;
    return (list[n] * (1 - fx) + list[n + 1] * fx) * (1 - fz) + (list[n + count] * (1 - fx) + list[n + count + 1] * fx) * fz;
  };
  return { height: read(maps.map((map) => map.heights)), shade: read(shades) };
}

/** Walks each place's line toward the light: the highest that what stands on it, less the light's own rise, comes to. */
function shadeOf(heights, half, count) {
  const cell = (2 * half) / count;
  const shade = new Float32Array(heights.length).fill(-100);
  const level = Math.hypot(toLight[0], toLight[2]);
  const [dx, dz, rise] = [toLight[0] / level, toLight[2] / level, (toLight[1] / level) * cell];
  const steps = Math.ceil(700 / rise);
  for (let k = 0; k < count; k++)
    for (let i = 0; i < count; i++) {
      let top = -100;
      for (let s = 1; s < steps; s++) {
        const x = Math.round(i + dx * s), z = Math.round(k + dz * s);
        if (x < 0 || z < 0 || x >= count || z >= count) break;
        const h = heights[z * count + x] - rise * s;
        if (h > top) top = h;
      }
      shade[k * count + i] = top;
    }
  return shade;
}
