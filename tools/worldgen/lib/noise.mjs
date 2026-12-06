/**
 * Gradient noise (Perlin's improved noise) in 2D and 3D, with a seeded
 * permutation table, plus the fractal sums built on it. Returns roughly
 * [-1, 1].
 */
import { createRng } from "./rng.mjs";

const GRAD3 = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1,
  -1, 1, 1, 0, 0, -1, 1, -1, 1, 0, 0, -1, -1,
]);

export function createNoise(seed) {
  const rng = createRng(seed);
  const perm = new Uint8Array(512);
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = base[i];
    base[i] = base[j];
    base[j] = t;
  }
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255];

  function noise3(x, y, z) {
    const xf = Math.floor(x);
    const yf = Math.floor(y);
    const zf = Math.floor(z);
    const X = xf & 255;
    const Y = yf & 255;
    const Z = zf & 255;
    x -= xf;
    y -= yf;
    z -= zf;
    const u = x * x * x * (x * (x * 6 - 15) + 10);
    const v = y * y * y * (y * (y * 6 - 15) + 10);
    const w = z * z * z * (z * (z * 6 - 15) + 10);
    const A = perm[X] + Y;
    const AA = perm[A] + Z;
    const AB = perm[A + 1] + Z;
    const B = perm[X + 1] + Y;
    const BA = perm[B] + Z;
    const BB = perm[B + 1] + Z;
    const g = (hash, gx, gy, gz) => {
      const h = (hash & 15) * 3;
      return GRAD3[h] * gx + GRAD3[h + 1] * gy + GRAD3[h + 2] * gz;
    };
    const x1 = x - 1;
    const y1 = y - 1;
    const z1 = z - 1;
    const n000 = g(perm[AA], x, y, z);
    const n100 = g(perm[BA], x1, y, z);
    const n010 = g(perm[AB], x, y1, z);
    const n110 = g(perm[BB], x1, y1, z);
    const n001 = g(perm[AA + 1], x, y, z1);
    const n101 = g(perm[BA + 1], x1, y, z1);
    const n011 = g(perm[AB + 1], x, y1, z1);
    const n111 = g(perm[BB + 1], x1, y1, z1);
    const nx00 = n000 + u * (n100 - n000);
    const nx10 = n010 + u * (n110 - n010);
    const nx01 = n001 + u * (n101 - n001);
    const nx11 = n011 + u * (n111 - n011);
    const nxy0 = nx00 + v * (nx10 - nx00);
    const nxy1 = nx01 + v * (nx11 - nx01);
    return nxy0 + w * (nxy1 - nxy0);
  }

  function noise2(x, y) {
    return noise3(x, y, 0.37);
  }

  /** Fractal sum of `octaves` layers, each `lacunarity` times finer and `gain` times weaker. */
  function fbm3(x, y, z, octaves = 4, lacunarity = 2.03, gain = 0.5) {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise3(x, y, z);
      norm += amp;
      amp *= gain;
      x = x * lacunarity + 19.1;
      y = y * lacunarity + 7.3;
      z = z * lacunarity + 3.7;
    }
    return sum / norm;
  }

  function fbm2(x, y, octaves = 4, lacunarity = 2.03, gain = 0.5) {
    return fbm3(x, y, 0.37, octaves, lacunarity, gain);
  }

  /** Ridged fractal: sharp crests, in [0, 1]. */
  function ridged3(x, y, z, octaves = 4, lacunarity = 2.1, gain = 0.5) {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      const n = 1 - Math.abs(noise3(x, y, z));
      sum += amp * n * n;
      norm += amp;
      amp *= gain;
      x = x * lacunarity + 11.7;
      y = y * lacunarity + 5.1;
      z = z * lacunarity + 9.2;
    }
    return sum / norm;
  }

  /**
   * Cellular noise: space is split into irregular cells around one random point per unit
   * cube. Returns the distances to the nearest and the second-nearest point in `out`
   * ([F1, F2]); F2 - F1 is 0 on the boundary between two cells. Used for fractures that
   * split rock into blocks.
   */
  const cellSalt = perm[17] * 7919 + perm[101];
  function cells3(x, y, z, out = [0, 0]) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    let f1 = 1e9;
    let f2 = 1e9;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = xi + dx;
          const cy = yi + dy;
          const cz = zi + dz;
          const px = cx + hash3(cx, cy, cz, cellSalt) - x;
          const py = cy + hash3(cx, cy, cz, cellSalt + 1) - y;
          const pz = cz + hash3(cx, cy, cz, cellSalt + 2) - z;
          const d = px * px + py * py + pz * pz;
          if (d < f1) {
            f2 = f1;
            f1 = d;
          } else if (d < f2) {
            f2 = d;
          }
        }
      }
    }
    out[0] = Math.sqrt(f1);
    out[1] = Math.sqrt(f2);
    return out;
  }

  /**
   * Cellular noise in 2D, for joints that break rock into blocks. Fills `out` with: the
   * distance to the nearest edge between cells (exact, so a crack drawn from it keeps its
   * width), the nearest cell's own random number in [0, 1), and the offset from the point
   * to that cell's centre. `salt` gives an independent pattern for each value.
   */
  function edges2(x, y, salt, out = [0, 0, 0, 0]) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const s = cellSalt + 7 + salt * 5;
    // First pass: the nearest centre.
    let best = 1e9;
    let gx = 0;
    let gy = 0;
    let rx = 0;
    let ry = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const px = dx + hash2(xi + dx, yi + dy, s) - fx;
        const py = dy + hash2(xi + dx, yi + dy, s + 1) - fy;
        const d = px * px + py * py;
        if (d < best) {
          best = d;
          gx = dx;
          gy = dy;
          rx = px;
          ry = py;
        }
      }
    }
    // Second pass: distance to the bisector between that centre and each neighbour.
    let edge = 1e9;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const cx = gx + dx;
        const cy = gy + dy;
        const px = cx + hash2(xi + cx, yi + cy, s) - fx;
        const py = cy + hash2(xi + cx, yi + cy, s + 1) - fy;
        const ex = px - rx;
        const ey = py - ry;
        const len2 = ex * ex + ey * ey;
        if (len2 < 1e-6) continue;
        const len = Math.sqrt(len2);
        const d = ((rx + px) * 0.5 * ex + (ry + py) * 0.5 * ey) / len;
        if (d < edge) edge = d;
      }
    }
    out[0] = edge;
    out[1] = hash2(xi + gx, yi + gy, s + 2);
    out[2] = rx;
    out[3] = ry;
    return out;
  }

  return { noise3, noise2, fbm3, fbm2, ridged3, cells3, edges2 };
}

/** Deterministic hash of an integer lattice point in 3D to [0, 1). */
export function hash3(ix, iy, iz, seed = 0) {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(iz | 0, 0x1b873593) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Deterministic hash of an integer lattice point to [0, 1). */
export function hash2(ix, iy, seed = 0) {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Smooth minimum (polynomial), blending over a width of `k`. */
export const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a, b, k) => -smin(-a, -b, k);
