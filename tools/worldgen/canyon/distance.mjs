/**
 * What the flight feels of the canyon: how far every point near the rock is from the surface drawn nearest the camera
 * (and from the trees and boulders on it), on a grid, kept only where the surface is near. Read back by
 * sim/worlds/canyon/collision.ts, in straight lines between the samples; where that would say more than the truth, the
 * samples round about are lowered until it does not. An eighth of a brick where that keeps the plane out of open
 * air is kept twice as fine.
 */
/** Metres between samples; samples along a brick's side less one; bricks along x and z, and up; where the first stands. */
export const GRID = { step: 8, cells: 8, across: 78, up: 10, x: -2496, y: -16, z: -2496 };
/** A byte holds `low` metres and up, in steps of `unit`. */
export const BYTE = { low: -12, unit: 0.5, far: 44 };
/** A brick is kept if its middle is within this of the edge of the world flown in, metres: half across its corners (45.3), and 40 for what is asked past the edge. */
const PAST = 86;
const FAR = BYTE.far;
/** Bricks worked out in one go, along x and z. */
export const BLOCK = 3;
const BAND = { coarse: FAR + 1, fine: 11 };
/** Taken off every distance: the surface drawn is within about this of the shape its sides are told by. */
export const SAFE = 0.5;
/** Times round all the places asked. */
const ROUNDS = 40;
/** The plane's radius (sim/flight/profile.ts); and how far from all that is drawn it must be let through, metres. */
export const CLEAR = { plane: 4, drawn: 7.5 };
/** Every eighth of a brick, a bit for each. */
export const ALL = 255;
/**
 * How every world's finer eighths are chosen, and how the glacier's were when it was published, which stays as it is:
 * `felt` is the least the field may say that far from all that is drawn, and `over` what is taken off besides between the
 * samples asked, metres; `blade` is how deep in rock the shape may have a place, as a share of its distance to what is
 * drawn, and yet be asked whether anything drawn closes it in; and `whole`, whether all eight go together.
 */
const EIGHTHS = { felt: CLEAR.plane + 0.5, over: 0.1, blade: 1, whole: false };
const PUBLISHED = { felt: CLEAR.plane, over: 0, blade: 0.5, whole: true };

/** The distance from a point to a triangle, squared (Ericson, Real-Time Collision Detection). */
export function toTriangle(px, py, pz, t, o) {
  const ax = t[o], ay = t[o + 1], az = t[o + 2];
  const abx = t[o + 3] - ax, aby = t[o + 4] - ay, abz = t[o + 5] - az;
  const acx = t[o + 6] - ax, acy = t[o + 7] - ay, acz = t[o + 8] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  const q = (u, v) => (apx - abx * u - acx * v) ** 2 + (apy - aby * u - acy * v) ** 2 + (apz - abz * u - acz * v) ** 2;
  if (d1 <= 0 && d2 <= 0) return q(0, 0);
  const d3 = d1 - (abx * abx + aby * aby + abz * abz), d4 = d2 - (abx * acx + aby * acy + abz * acz);
  if (d3 >= 0 && d4 <= d3) return q(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return q(d1 / (d1 - d3), 0);
  const d5 = d1 - (abx * acx + aby * acy + abz * acz), d6 = d2 - (acx * acx + acy * acy + acz * acz);
  if (d6 >= 0 && d5 <= d6) return q(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return q(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return q(1 - w, w);
  }
  const s = 1 / (va + vb + vc);
  return q(vb * s, vc * s);
}

/** Tells of a sample whether it is within what the triangles close in, by what stands straight over it. Each upright line is looked along once, when it is first asked about. */
function drawnOver(triangles, ox, oz, half, n, oy) {
  const lines = new Map();
  let rows = null;
  return (i, j, k) => {
    // The triangles by the rows they reach.
    if (!rows) {
      rows = Array.from({ length: n }, () => []);
      for (let t = 0; t < triangles.length; t += 9) {
        const [a, b, c] = [triangles[t + 2], triangles[t + 5], triangles[t + 8]];
        for (let r = Math.max(0, Math.floor((Math.min(a, b, c) - oz) / half)); r <= Math.min(n - 1, Math.ceil((Math.max(a, b, c) - oz) / half)); r++) rows[r].push(t);
      }
    }
    let line = lines.get(k * n + i);
    if (!line) {
      lines.set(k * n + i, (line = []));
      // A little aside, so as to meet no edge.
      const [x, z] = [ox + i * half + 0.013, oz + k * half + 0.017];
      for (const t of rows[k]) {
        const [ax, az, bx, bz, cx, cz] = [triangles[t] - x, triangles[t + 2] - z, triangles[t + 3] - x, triangles[t + 5] - z, triangles[t + 6] - x, triangles[t + 8] - z];
        const [u, v, w] = [bz * cx - bx * cz, cz * ax - cx * az, az * bx - ax * bz];
        if (!((u > 0 && v > 0 && w > 0) || (u < 0 && v < 0 && w < 0))) continue;
        line.push((u * triangles[t + 1] + v * triangles[t + 4] + w * triangles[t + 7]) / (u + v + w), Math.sign(u));
      }
    }
    const y = oy + j * half;
    let depth = 0;
    for (let c = 0; c < line.length; c += 2) if (line[c] > y) depth += line[c + 1];
    return depth > 0;
  };
}

/** The samples of a grid of `wide` by `high` by `wide` cells from a corner on, as bytes, and the places asked halfway between them. */
function bakeGrid(canyon, { step, wide, high, from: [ox, oy, oz] }, triangles, things) {
  const { over: margin, blade } = canyon.drop ? PUBLISHED : EIGHTHS;
  const n = wide * 2 + 1;
  const ny = high * 2 + 1;
  const half = step / 2;
  const d = new Float32Array(n * n * ny).fill(1e6);
  const at = (i, j, k) => (k * n + i) * ny + j;
  for (let t = 0; t < triangles.length; t += 9) {
    for (const [stride, band] of [[2, BAND.coarse], [1, BAND.fine]]) {
      const range = (a, origin, count) => {
        const lo = Math.min(triangles[t + a], triangles[t + a + 3], triangles[t + a + 6]) - band;
        const hi = Math.max(triangles[t + a], triangles[t + a + 3], triangles[t + a + 6]) + band;
        return [Math.max(0, Math.ceil((lo - origin) / (half * stride)) * stride), Math.min(count - 1, Math.floor((hi - origin) / (half * stride)) * stride)];
      };
      const [i0, i1] = range(0, ox, n);
      const [j0, j1] = range(1, oy, ny);
      const [k0, k1] = range(2, oz, n);
      if (i0 > i1 || j0 > j1 || k0 > k1) continue;
      const a = triangles.subarray(t, t + 9);
      let nx = (a[4] - a[1]) * (a[8] - a[2]) - (a[5] - a[2]) * (a[7] - a[1]);
      let nY = (a[5] - a[2]) * (a[6] - a[0]) - (a[3] - a[0]) * (a[8] - a[2]);
      let nz = (a[3] - a[0]) * (a[7] - a[1]) - (a[4] - a[1]) * (a[6] - a[0]);
      const size = Math.hypot(nx, nY, nz) || 1;
      nx /= size;
      nY /= size;
      nz /= size;
      const limit = band * band;
      for (let k = k0; k <= k1; k += stride)
        for (let i = i0; i <= i1; i += stride) {
          const px = ox + i * half, pz = oz + k * half;
          let m = at(i, j0, k);
          for (let j = j0; j <= j1; j += stride, m += stride) {
            const py = oy + j * half;
            const plane = (px - a[0]) * nx + (py - a[1]) * nY + (pz - a[2]) * nz;
            const best = Math.min(d[m], limit);
            if (plane * plane >= best) continue;
            const q = toTriangle(px, py, pz, a, 0);
            if (q < best) d[m] = q;
          }
        }
    }
  }
  /** Whether a sample is within what is drawn: as many of its surfaces are left going up from there as are entered, and one more. */
  const under = drawnOver(triangles, ox, oz, half, n, oy);
  // What is hard, where that is more than the rock drawn square by square (lava, say).
  const solid = canyon.solid ?? canyon.at;
  for (let k = 0; k < n; k++)
    for (let i = 0; i < n; i++) {
      const c = canyon.column(ox + i * half, oz + k * half);
      for (let j = 0, m = at(i, 0, k); j < ny; j++, m++) {
        const even = !((i | j | k) & 1);
        if (d[m] === 1e6 && !even) continue;
        const value = d[m] === 1e6 ? FAR + SAFE : Math.sqrt(d[m]);
        const air = solid(c, oy + j * half);
        // Much nearer to the open by the shape than to anything drawn: a blade of rock too thin for the drawing, perhaps.
        const rock = air < 0 && !(value > 3 && air > -blade * value && !under(i, j, k));
        d[m] = (rock ? -value : value) - SAFE;
      }
    }
  // The samples kept, lowered where a straight line between them would pass above the truth.
  const cn = wide + 1;
  const cy = high + 1;
  const kept = new Float32Array(cn * cn * cy);
  const lower = new Float32Array(kept.length);
  const ck = (i, j, k) => (k * cn + i) * cy + j;
  for (let k = 0; k < cn; k++) for (let i = 0; i < cn; i++) for (let j = 0; j < cy; j++) kept[ck(i, j, k)] = Math.min(d[at(i * 2, j * 2, k * 2)], FAR);
  const CORNERS = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => [c & 1, (c >> 1) & 1, c >> 2]);
  const mixed = (i, j, k, x, y, z) => CORNERS.reduce((sum, [a, b, c]) => sum + kept[ck(i + a, j + b, k + c)] * (a ? x : 1 - x) * (b ? y : 1 - y) * (c ? z : 1 - z), 0);
  const ask = (i, j, k, x, y, z, truth) => {
    const over = mixed(i, j, k, x, y, z) - truth;
    if (over <= 0) return;
    // All that is asked is weighed together below: lowered by as much at every corner, the far ones of a cell with a thin
    // crest in it would be felt as rock out where nothing is drawn.
    for (const [a, b, c] of CORNERS) asked.push(ck(i + a, j + b, k + c), (a ? x : 1 - x) * (b ? y : 1 - y) * (c ? z : 1 - z));
    overs.push(over);
  };
  /** The corners of every place asked with their shares in it, two numbers each, and by how much the line is over there. */
  const asked = [], overs = [];
  /**
   * The least lowering, by its squares, that meets every place asked (Hildreth's rounds): each in turn takes what it
   * still lacks from its corners by their shares, and gives back what the others have made needless.
   */
  const settle = () => {
    const taken = new Float64Array(overs.length);
    for (let round = 0; round <= ROUNDS; round++)
      for (let p = 0, o = 0; p < overs.length; p++, o += 16) {
        let lacks = overs[p], squares = 0;
        for (let c = o; c < o + 16; c += 2) {
          lacks -= lower[asked[c]] * asked[c + 1];
          squares += asked[c + 1] ** 2;
        }
        // The last round only takes, so that none is left short.
        const by = Math.max(lacks / squares, round === ROUNDS ? 0 : -taken[p]);
        taken[p] += by;
        for (let c = o; c < o + 16; c += 2) lower[asked[c]] += by * asked[c + 1];
      }
  };
  for (let k = 0; k < cn - 1; k++)
    for (let i = 0; i < cn - 1; i++)
      for (let j = 0; j < cy - 1; j++) {
        let least = FAR;
        for (const [a, b, c] of CORNERS) least = Math.min(least, Math.abs(kept[ck(i + a, j + b, k + c)]));
        if (least > 9) continue;
        for (let z = 0; z <= 2; z++)
          for (let x = 0; x <= 2; x++)
            for (let y = 0; y <= 2; y++) {
              const truth = d[at(i * 2 + x, j * 2 + y, k * 2 + z)];
              if (truth < 1e5) ask(i, j, k, x / 2, y / 2, z / 2, truth - margin);
            }
      }
  // Between the places asked above the surface may still stand out: so every triangle is asked too, all over, no two
  // places more than about two metres apart.
  const surface = (x, y, z) => {
    const [u, v, w] = [(x - ox) / step, (y - oy) / step, (z - oz) / step];
    const [i, j, k] = [Math.floor(u), Math.floor(v), Math.floor(w)];
    if (i >= 0 && j >= 0 && k >= 0 && i < cn - 1 && j < cy - 1 && k < cn - 1) ask(i, j, k, u - i, v - j, w - k, -0.3);
  };
  for (let t = 0; t < triangles.length; t += 9) {
    const a = triangles.subarray(t, t + 9);
    const longest = Math.max(Math.hypot(a[3] - a[0], a[4] - a[1], a[5] - a[2]), Math.hypot(a[6] - a[0], a[7] - a[1], a[8] - a[2]), Math.hypot(a[6] - a[3], a[7] - a[4], a[8] - a[5]));
    const parts = Math.ceil(longest / 2);
    for (let p = 0; p <= parts; p++)
      for (let q = 0; p + q <= parts; q++) {
        const [u, v] = [p / parts, q / parts];
        surface(a[0] + (a[3] - a[0]) * u + (a[6] - a[0]) * v, a[1] + (a[4] - a[1]) * u + (a[7] - a[1]) * v, a[2] + (a[5] - a[2]) * u + (a[8] - a[2]) * v);
      }
  }
  // A tree or a boulder is a ball, asked at its middle, its top and its sides; one across the edge of the block, at the edge.
  const within = (v, count) => Math.max(0, Math.min(v, count - 1.001));
  for (let t = 0; t < things.length; t += 4) {
    const r = things[t + 3];
    for (const [a, b, c] of [[0, 0, 0], [0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
      const x = within((things[t] + a * r - ox) / step, cn), y = within((things[t + 1] + b * r - oy) / step, cy), z = within((things[t + 2] + c * r - oz) / step, cn);
      const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
      ask(i, j, k, x - i, y - j, z - k, (a || b || c ? 0 : -r) - 0.1);
    }
  }
  settle();
  const byte = (i, j, k) => Math.max(0, Math.min(255, Math.floor((kept[ck(i, j, k)] - lower[ck(i, j, k)] - BYTE.low) / BYTE.unit)));
  return { byte, half: (i, j, k) => d[at(i, j, k)] };
}

/** One brick's samples, from a corner of a grid on. */
function brickOf(byte, i0, j0, k0) {
  const side = GRID.cells + 1;
  const bytes = new Uint8Array(side ** 3);
  for (let k = 0, o = 0; k < side; k++) for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) bytes[o++] = byte(i0 + i, j0 + j, k0 + k);
  return bytes;
}

/** Which of a brick's eighths would stop the plane at a place well clear of all that is drawn, a bit for each: looked for at its samples and halfway between them. */
function tooCoarse(bytes, half, felt) {
  const { cells } = GRID;
  const side = cells + 1;
  let parts = 0;
  for (let k = 0; k <= cells * 2; k++)
    for (let j = 0; j <= cells * 2; j++)
      for (let i = 0; i <= cells * 2; i++) {
        const drawn = half(i, j, k) + SAFE;
        if (drawn < CLEAR.drawn || drawn > 1e5) continue;
        let sum = 0;
        for (let c = 0; c < 8; c++) sum += bytes[(((k + (c >> 2)) >> 1) * side + ((j + ((c >> 1) & 1)) >> 1)) * side + ((i + (c & 1)) >> 1)];
        if (BYTE.low + (sum / 8) * BYTE.unit >= felt) continue;
        // A place on the face between two belongs to both.
        for (let part = 0; part < 8; part++) if ([i, j, k].every((v, a) => ((part >> a) & 1 ? v >= cells : v <= cells))) parts |= 1 << part;
      }
  return parts;
}

/**
 * The bricks of one block: [key, 729 bytes] for each that has the surface near, [key, one byte] for each all air or all
 * rock, and [key, bytes, parts] for each with eighths kept twice as fine: 729 bytes for the whole of it, unless every eighth
 * is finer, and then 729 for each that is. `radius` is how far from the middle the world is flown in (its BOUNDS), metres.
 */
export function bakeBlock(canyon, bx, bz, triangles, things, radius) {
  const { step, cells, up } = GRID;
  const from = [GRID.x + bx * cells * step, GRID.y, GRID.z + bz * cells * step];
  const { byte, half } = bakeGrid(canyon, { step, wide: BLOCK * cells, high: up * cells, from }, triangles, things);
  const bricks = [];
  for (let qz = 0; qz < BLOCK; qz++)
    for (let qx = 0; qx < BLOCK; qx++)
      for (let qy = 0; qy < up; qy++) {
        if (bx + qx >= GRID.across || bz + qz >= GRID.across) continue;
        const key = ((bz + qz) * GRID.across + bx + qx) * up + qy;
        const [i0, j0, k0] = [qx * cells, qy * cells, qz * cells];
        if (Math.hypot(from[0] + (i0 + cells / 2) * step, from[2] + (k0 + cells / 2) * step) > radius + PAST) {
          bricks.push([key, new Uint8Array(1)]);
          continue;
        }
        const bytes = brickOf(byte, i0, j0, k0);
        const how = canyon.drop ? PUBLISHED : EIGHTHS;
        let parts = tooCoarse(bytes, (i, j, k) => (from[1] + ((j0 * 2 + j) * step) / 2 > canyon.top ? 0 : half(i0 * 2 + i, j0 * 2 + j, k0 * 2 + k)), how.felt);
        if (parts && how.whole) parts = ALL;
        if (parts) bricks.push([key, finer(canyon, [from[0] + i0 * step, from[1] + j0 * step, from[2] + k0 * step], triangles, things, parts, bytes), parts]);
        else bricks.push([key, bytes.every((value) => value === bytes[0]) ? bytes.slice(0, 1) : bytes]);
      }
  return bricks;
}

/** The eighths of a brick asked for at half the step, after the brick itself if some are not. */
function finer(canyon, from, triangles, things, parts, whole) {
  const { step, cells } = GRID;
  const long = step * cells;
  const reaches = (lo, hi, a) => lo < from[a] + long && hi > from[a];
  const near = [];
  for (let t = 0; t < things.length; t += 4) if ([0, 1, 2].every((a) => reaches(things[t + a] - things[t + 3], things[t + a] + things[t + 3], a))) near.push(...things.slice(t, t + 4));
  const { byte } = bakeGrid(canyon, { step: step / 2, wide: cells * 2, high: cells * 2, from }, triangles, near);
  const out = parts === ALL ? [] : [whole];
  for (let part = 0; part < 8; part++) if ((parts >> part) & 1) out.push(brickOf(byte, (part & 1) * cells, ((part >> 1) & 1) * cells, (part >> 2) * cells));
  return Uint8Array.from(out.flatMap((bytes) => [...bytes]));
}
