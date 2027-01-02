import type { CanopyCells } from "./collision";

/**
 * Where the crowns around the camera stand, and how big they are: everything about them
 * but their drawing (crowns.ts), in plain JavaScript, so that the collision field and the
 * checks in tools/ can work out the canopy without a GPU. crowns.ts works out the same
 * numbers on the GPU from the same constants; a change here must be made there too.
 *
 * A crown stands in every cell of a grid over the valley floor, at a place, size and shape
 * picked from its cell's number. The ground's height and where crowns grow come from a map
 * made from the ground mesh when the world loads (CrownMap).
 */

/** Width of a grid cell, and so the spacing of the crowns, metres. */
export const CELL = 9;
/** The crowns end before the mountains past the rim, whose forest is shaded as distant (see MOUNTAINS in materials.ts), metres from the centre. */
export const EDGE_START = 2240;
export const EDGE_END = 2420;
/** How far the crowns sink into the ground mesh, so that no seam shows at their foot, metres. */
export const SINK = 1.4;
/**
 * Crowns grow fully where the ground in a texel and its neighbours (11 m across) differs by
 * less than the first height and not at all past the second, metres: everywhere in the valley,
 * where the sharpest ridges differ by about 31 m, and thinly on the steepest of the rim.
 */
const RELIEF = [32, 44] as const;
/**
 * On a slope a crown's foot is set this far from the ground at its centre toward the lowest
 * ground around it, so that it stands a little into the slope; the rest of the drop is covered
 * by its skirt, which reaches down to the ground (see crowns.ts). Any more and the crowns on
 * the steepest slopes sink out of sight.
 */
const SLOPE_SINK = 0.1;
/**
 * On steep ground the crowns grow up to SLOPE_SPREAD bigger (wider and taller), from no bigger
 * on the first slope to the most on the second (rise over run: 31 to 58 degrees). The crowns
 * stand on a level grid, so seen from across the valley a slope rises between one row of
 * crowns and the next, 14 m at 57 degrees: crowns of the size that closes the canopy on level
 * ground stood there in rows with bands of bare black ground between them, which read as
 * holes in the forest. Trees on a slope spread their crowns out over the drop below them.
 */
export const SLOPE_SPREAD = 0.45;
const STEEP = [0.6, 1.6] as const;
/**
 * Past the crown meshes the crowns are painted onto the ground (see paintedCanopy in
 * crowns.ts) while one pixel covers less than the first width, and melt into the forest's
 * average tone by the second, metres: one crown is then three pixels across.
 */
export const PAINTED_SEEN = [1.3, 3.2] as const;
/**
 * Seen from the side, a crown painted on the ground past the meshes (see paintedCanopy in
 * crowns.ts) covers at most this many times its width of the ground behind it.
 */
export const PAINTED_REACH = 1.6;
/** Broadleaf crowns bigger than this (of 0 to 1) are trees that stand out above the rest. */
export const EMERGENT = 0.94;
/**
 * Broadleaf crowns are drawn BROAD_SCALE times as wide as the spacing alone would make them,
 * so that they crowd together into a closed canopy rather than standing apart, and BROAD_FLAT
 * times as tall, a little flatter than round, as crowns pressed together grow.
 */
export const BROAD_SCALE = 1.12;
export const BROAD_FLAT = 0.9;
/**
 * Conifers grow in stands: a smooth pattern with blobs about STAND metres across, where one
 * tree in CONIFER[1] is a conifer, against one in CONIFER[0] elsewhere, as on the chunks.
 */
export const STAND = 40;
export const CONIFER = [0.05, 0.45] as const;
export const STAND_EDGE = [0.55, 0.75] as const;
/** A conifer is this many times as tall as it is wide at the base, from the first to the second. */
export const CONIFER_HEIGHT = [2.8, 3.8] as const;

/**
 * The canopy grid for collisions (see canopyGrid): the width of its cells, metres, and how
 * many it has on each side of the centre, which takes it past EDGE_END and the reach of the
 * last crowns there.
 */
const LID_STEP = CELL / 4;
const LID_CELLS = 1086;
/** What a cell holds where no crown reaches over it: far below any ground. */
const LID_NONE = -1000;
/**
 * How far canopyGrid keeps above the drawn crowns: for the GPU's own rounding, and for the
 * flat faces between the vertices of the domes, which lie a little outside the round shape
 * where it dips between two lumps (of the crown's height).
 */
const LID_MARGIN = 0.3;
const LID_FACETS = 0.03;

/** The ground map: half its width in metres, its size in texels, and the height its values are stored from (for precision in half floats). */
export const MAP_HALF = 2750;
export const MAP_SIZE = 1024;
export const MAP_BASE = 200;

/** Cell numbers are offset to stay positive, then packed into one integer per cell; each random number per cell has its own stream. */
export const CELL_OFFSET = 1024;
export const CELL_ROW = 2048;
export const STREAM = 4_194_304;
/** The random numbers of each cell, by stream. */
export const R = { x: 0, z: 1, size: 2, shape: 3, turn: 4, hue: 5, oval: 6, lift: 7, kind: 8, stand: 9 } as const;

/**
 * Leaves the chunks by the viewpoint to their own trees: the boxes they fill on the ground,
 * as [x0, z0, x1, z1].
 */
export type ChunkArea = readonly [number, number, number, number];

function smooth(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const float32 = new Float32Array(1);
const bits32 = new Uint32Array(float32.buffer);

/** A number as a half float's bits (rounded to nearest), as the GPU stores the map. */
function toHalf(value: number): number {
  float32[0] = value;
  const x = bits32[0];
  const sign = (x >>> 16) & 0x8000;
  const exponent = ((x >>> 23) & 0xff) - 112;
  const mantissa = x & 0x7fffff;
  if (exponent <= 0) {
    if (exponent < -10) return sign;
    const shifted = (mantissa | 0x800000) >>> (1 - exponent);
    return sign | ((shifted + 0x1000) >>> 13);
  }
  if (exponent >= 31) return sign | 0x7c00;
  // Adding the rounding bit may carry into the exponent, which is still the right answer.
  return (sign | (exponent << 10) | (mantissa >>> 13)) + ((mantissa >>> 12) & 1);
}

/** A half float's bits as a number. */
function fromHalf(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >>> 10) & 0x1f;
  const mantissa = bits & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (mantissa / 1024);
  if (exponent === 31) return mantissa ? Number.NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + mantissa / 1024);
}

/**
 * Where crowns stand and how fully they grow, sampled on a square grid over the valley:
 * made from the ground mesh, read by the GPU to place the crowns (as `data`) and by
 * canopyGrid for collisions.
 */
/** Something built on the plain that changes how its forest grows there (the gate), at world x and z. */
export interface BuiltGround {
  /** How far the forest is cleared, from 0, not at all, to 1, wholly: crowns grow that much smaller there. */
  clearing(x: number, z: number): number;
  /** Height of ground raised above the plain, such as a bank of rock, for the crowns to stand on, metres; null where there is none. */
  ground(x: number, z: number): number | null;
}

export class CrownMap {
  /** The ground's height, metres. */
  readonly ground: Float32Array;
  /** Where a crown's foot goes: the ground, lowered on slopes (see SLOPE_SINK), metres. */
  readonly foot: Float32Array;
  /** How fully a crown grows, 0 to 1: not at all in the chunks, on cliffs or at the map's edge, and less where the forest is cleared. */
  readonly growth: Float32Array;
  /** How much bigger a crown grows for the steepness of the ground, 1 to 1 + SLOPE_SPREAD. */
  readonly spread: Float32Array;
  /** The ground less MAP_BASE, the growth, the foot less MAP_BASE and the spread in red, green, blue and alpha, as half floats. */
  readonly data: Uint16Array;

  /**
   * @param positions World-space vertex positions of the ground mesh, three numbers each.
   * @param indices   Three vertex numbers per triangle.
   * @param chunks    Areas where no crowns grow.
   * @param built     What is built on the plain: where it clears the forest, and ground it raises for the
   *                  crowns to stand on. Left out, the forest grows on the ground mesh alone.
   */
  constructor(positions: ArrayLike<number>, indices: ArrayLike<number>, chunks: readonly ChunkArea[], built?: BuiltGround) {
    const size = MAP_SIZE;
    const texel = (2 * MAP_HALF) / size;
    const heights = new Float32Array(size * size).fill(Number.NaN);
    // Each triangle of the mesh fills the texels whose centres it covers.
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t] * 3;
      const b = indices[t + 1] * 3;
      const c = indices[t + 2] * 3;
      const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
      const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
      const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) + MAP_HALF) / texel - 0.5));
      const i1 = Math.min(size - 1, Math.floor((Math.max(ax, bx, cx) + MAP_HALF) / texel - 0.5));
      const j0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) + MAP_HALF) / texel - 0.5));
      const j1 = Math.min(size - 1, Math.floor((Math.max(az, bz, cz) + MAP_HALF) / texel - 0.5));
      if (i0 > i1 || j0 > j1) continue;
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-9) continue;
      for (let j = j0; j <= j1; j++) {
        const pz = -MAP_HALF + (j + 0.5) * texel;
        for (let i = i0; i <= i1; i++) {
          const px = -MAP_HALF + (i + 0.5) * texel;
          const u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / det;
          const v = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / det;
          const w = 1 - u - v;
          if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
          heights[j * size + i] = u * ay + v * by + w * cy;
        }
      }
    }
    // The mesh covers the whole map but for the chunks' cut-outs, where no crowns grow:
    // any texel it missed takes its neighbour's height.
    for (let i = 0; i < heights.length; i++) if (Number.isNaN(heights[i])) heights[i] = heights[i - 1] ?? MAP_BASE;
    // Ground built up over the mesh takes its place.
    if (built) {
      for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
          const raised = built.ground(-MAP_HALF + (i + 0.5) * texel, -MAP_HALF + (j + 0.5) * texel);
          if (raised !== null && raised > heights[j * size + i]) heights[j * size + i] = raised;
        }
      }
    }

    const data = new Uint16Array(size * size * 4);
    this.ground = new Float32Array(size * size);
    this.foot = new Float32Array(size * size);
    this.growth = new Float32Array(size * size);
    this.spread = new Float32Array(size * size);
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        // The lowest and highest ground in the texels around: the foot goes part of the way down
        // to the lowest, and no crown grows where they differ too much (the cliffs of the rim);
        // and the steepness of the ground, rise over run, from the texels on either side.
        let low = Infinity;
        let high = -Infinity;
        let riseX = 0;
        let riseZ = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const h = heights[Math.min(size - 1, Math.max(0, j + dj)) * size + Math.min(size - 1, Math.max(0, i + di))];
            low = Math.min(low, h);
            high = Math.max(high, h);
            if (dj === 0) riseX += di * h;
            if (di === 0) riseZ += dj * h;
          }
        }
        const steep = Math.hypot(riseX, riseZ) / (2 * texel);
        const k = j * size + i;
        const x = -MAP_HALF + (i + 0.5) * texel;
        const z = -MAP_HALF + (j + 0.5) * texel;
        let grow = Math.min(i, j, size - 1 - i, size - 1 - j) < 2 ? 0 : 1 - smooth(RELIEF[0], RELIEF[1], high - low);
        for (const [x0, z0, x1, z1] of chunks) {
          if (x > x0 && x < x1 && z > z0 && z < z1) grow = 0;
        }
        if (built && grow > 0) grow *= 1 - Math.min(1, Math.max(0, built.clearing(x, z)));
        data[k * 4] = toHalf(heights[k] - MAP_BASE);
        data[k * 4 + 1] = toHalf(grow);
        data[k * 4 + 2] = toHalf(heights[k] + (low - heights[k]) * SLOPE_SINK - MAP_BASE);
        data[k * 4 + 3] = toHalf(1 + SLOPE_SPREAD * smooth(STEEP[0], STEEP[1], steep));
        // Kept as the GPU will read them, so that the canopy is worked out where the crowns are drawn.
        this.ground[k] = fromHalf(data[k * 4]) + MAP_BASE;
        this.growth[k] = fromHalf(data[k * 4 + 1]);
        this.foot[k] = fromHalf(data[k * 4 + 2]) + MAP_BASE;
        this.spread[k] = fromHalf(data[k * 4 + 3]);
      }
    }
    this.data = data;
  }

  /** Bilinear sample of one of the maps at (x, z), as the GPU samples the texture. */
  sample(channel: Float32Array, x: number, z: number): number {
    return this.blend(channel, this.texelsAt(x, z));
  }

  /** Where (x, z) falls among the map's texels, for blend: the first of the four texels around it, and how far it lies across them. */
  texelsAt(x: number, z: number): { k: number; u: number; v: number } {
    const size = MAP_SIZE;
    const fx = Math.min(size - 1, Math.max(0, ((x + MAP_HALF) / (2 * MAP_HALF)) * size - 0.5));
    const fz = Math.min(size - 1, Math.max(0, ((z + MAP_HALF) / (2 * MAP_HALF)) * size - 0.5));
    const i = Math.min(Math.floor(fx), size - 2);
    const j = Math.min(Math.floor(fz), size - 2);
    this.at.k = j * size + i;
    this.at.u = fx - i;
    this.at.v = fz - j;
    return this.at;
  }

  /** One of the maps blended across the four texels found by texelsAt. */
  blend(channel: Float32Array, { k, u, v }: { k: number; u: number; v: number }): number {
    const a = channel[k];
    const b = channel[k + 1];
    const c = channel[k + MAP_SIZE];
    const d = channel[k + MAP_SIZE + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  /** Reused by texelsAt, which is called for every crown. */
  private readonly at = { k: 0, u: 0, v: 0 };
}

/** TSL's hash (PCG), in JavaScript: the same number for the same seed as on the GPU. */
function pcg(seed: number): number {
  const state = (Math.imul(seed >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return Math.fround(((word >>> 22) ^ word) >>> 0) / 4294967296;
}

const cellKey = (cx: number, cz: number) => (cx + CELL_OFFSET + (cz + CELL_OFFSET) * CELL_ROW) >>> 0;

/** The stand pattern at (x, z), 0 to 1: smooth noise from random numbers at the corners of a STAND-metre lattice. */
function standAt(x: number, z: number): number {
  const fx = x / STAND;
  const fz = z / STAND;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = smooth(0, 1, fx - ix);
  const tz = smooth(0, 1, fz - iz);
  const corner = (dx: number, dz: number) => pcg((cellKey(ix + dx, iz + dz) + R.stand * STREAM) >>> 0);
  const top = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * tx;
  const bottom = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * tx;
  return top + (bottom - top) * tz;
}

/** The chance that a tree at (x, z) is a conifer. */
function coniferChance(x: number, z: number): number {
  return CONIFER[0] + (CONIFER[1] - CONIFER[0]) * smooth(STAND_EDGE[0], STAND_EDGE[1], standAt(x, z));
}

/**
 * How far out a broadleaf crown's surface stands from its centre in each direction, for a unit
 * dome: a sphere with a few broad lumps, so that no two turned copies look alike from above.
 * (x, y, z) is a point of the unit sphere, y up. crowns.ts builds the domes from this, and
 * the cards of leaves on them follow it on the GPU.
 */
export function domeLumps(x: number, y: number, z: number): number {
  const around = Math.atan2(z, x);
  return 1 + 0.1 * Math.cos(3 * around + 1.3) * (1 - y) + 0.07 * Math.cos(5 * around - 0.4) * Math.sqrt(Math.max(0, 1 - y * y)) + 0.05 * Math.cos(7 * y + 2 * around);
}

/** How far below its rim a dome reaches (its skirt), as an angle down from straight up. */
export const SKIRT_POLAR = Math.PI / 2 + 0.28;
/** A conifer is the dome drawn out into a cone whose sides curve in like this toward the top: a little full in the middle, as a spruce is. */
export const CONE_TAPER = 0.85;

/** One crown as drawn at full size: where it stands, its kind, size and turn, metres and radians. */
export interface Crown {
  x: number;
  z: number;
  conifer: boolean;
  /** The unit dome or cone is scaled by these across (x), upward and across (z) before it is turned. */
  stretch: readonly [number, number, number];
  /** How far a broadleaf crown is lifted clear of the rest; conifers stand on the ground. */
  lift: number;
  /** Its turn about the vertical, in radians: x' = x cos + z sin, z' = z cos - x sin. */
  turn: number;
}

/**
 * The crown of a cell, as crowns.ts draws it. A crown whose kind is too close to call (the
 * GPU works in less precision) is given as both.
 */
export function crownsAt(cx: number, cz: number): Crown[] {
  const key = cellKey(cx, cz);
  const random = (stream: number) => pcg((key + stream * STREAM) >>> 0);
  const x = (cx + 0.5 + (random(R.x) - 0.5) * 0.8) * CELL;
  const z = (cz + 0.5 + (random(R.z) - 0.5) * 0.8) * CELL;
  const size = random(R.size);
  const shape = random(R.shape);
  const lift = random(R.lift);
  const pick = random(R.kind) - coniferChance(x, z);
  const turn = random(R.turn) * Math.PI * 2;
  // Many middling crowns and a few big ones, as in a real forest.
  const radius = (CELL / 2) * (0.8 + 0.85 * size * Math.sqrt(size));
  const out: Crown[] = [];
  if (pick < 1e-3) {
    // Conifer: narrower, three to four times as tall as it is wide, standing on the ground.
    const narrow = radius * (0.5 + 0.25 * shape);
    const height = narrow * (CONIFER_HEIGHT[0] + (CONIFER_HEIGHT[1] - CONIFER_HEIGHT[0]) * lift);
    out.push({ x, z, conifer: true, stretch: [narrow, height, narrow], lift: 0, turn });
  }
  if (pick > -1e-3) {
    // Broadleaf: round, a little oval, some lifted clear of the rest; the biggest are bigger still.
    const broad = radius * BROAD_SCALE * (size > EMERGENT ? 1.25 : 1);
    const oval = random(R.oval) * 0.36 - 0.18;
    const height = broad * (0.75 + 0.4 * shape) * BROAD_FLAT * (size > EMERGENT ? 1.1 : 1);
    out.push({ x, z, conifer: false, stretch: [broad * (1 + oval), height, broad * (1 - oval)], lift: broad * 0.9 * lift * lift * lift, turn });
  }
  return out;
}

/** The painted crowns' table (see paintedCrownTable) covers cells from -PAINTED_CELLS to PAINTED_CELLS - 1 along each axis: past EDGE_END and the cells around the last crowns. */
export const PAINTED_CELLS = 271;

/**
 * Every crown as the ground paints it past the crown meshes (see paintedCanopy in crowns.ts),
 * worked out once, so that the GPU reads each of the nine crowns around a pixel from a table
 * instead of working it out from its cell's number at every pixel. The same numbers as
 * crowns.ts works out on the GPU (crownOf), to a GPU's rounding. A row of cells per row of the
 * table, two texels a cell, side by side:
 * - its middle (x, z), how far across the ground from its middle it can make any difference to a
 *   pixel (see paintedReach), and its foot's height;
 * - its width and height as drawn (negative width for a conifer), how far it is lifted, and its
 *   shade of green, plus 2 where it grows too little to be painted.
 * Four numbers a texel, for a texture of 4 * PAINTED_CELLS by 2 * PAINTED_CELLS RGBA floats.
 */
export function paintedCrownTable(map: CrownMap): Float32Array {
  /**
   * How far across the ground from a painted crown's middle a pixel can be and still be
   * changed by it, metres, from its width as drawn (0 where none grows) and its size before
   * the ground scales it. A pixel is covered by a crown where it lies within its width of the
   * crown's middle, measured across the line of sight, which seen from the side reaches out
   * PAINTED_REACH times as far over the ground; and the crown's rim is softened across half a
   * pixel either side, a pixel being at most the second of PAINTED_SEEN across. The GPU looks
   * no further than this for each crown, and never further than the biggest crown of its size
   * could reach (it once looked that far for every crown).
   */
  const paintedReach = (width: number, base: number) =>
    Math.min(PAINTED_REACH * (Math.abs(width) + PAINTED_SEEN[1] / 2), base * (CELL / 2) * BROAD_SCALE * 1.25 * PAINTED_REACH * (1 + SLOPE_SPREAD));
  const side = 2 * PAINTED_CELLS;
  const table = new Float32Array(side * side * 8);
  for (let j = 0; j < side; j++) {
    const cz = j - PAINTED_CELLS;
    for (let i = 0; i < side; i++) {
      const cx = i - PAINTED_CELLS;
      const key = cellKey(cx, cz);
      const x = (cx + 0.5 + (pcg((key + R.x * STREAM) >>> 0) - 0.5) * 0.8) * CELL;
      const z = (cz + 0.5 + (pcg((key + R.z * STREAM) >>> 0) - 0.5) * 0.8) * CELL;
      const size = pcg((key + R.size * STREAM) >>> 0);
      const base = 0.8 + 0.85 * size * Math.sqrt(size);
      const k = (j * side + i) * 8;
      const texels = map.texelsAt(x, z);
      table[k] = x;
      table[k + 1] = z;
      table[k + 2] = paintedReach(0, base);
      table[k + 3] = map.blend(map.foot, texels);
      // Where no crown grows (outside the forest, in the chunks, on cliffs) it is drawn no size at all.
      const grow = map.blend(map.growth, texels) * (1 - smooth(EDGE_START, EDGE_END, Math.sqrt(x * x + z * z)));
      if (grow <= 0) {
        table[k + 7] = 2;
        continue;
      }
      const radius = (CELL / 2) * base * map.blend(map.spread, texels);
      const random = (stream: number) => pcg((key + stream * STREAM) >>> 0);
      const shape = random(R.shape);
      const lift = random(R.lift);
      // As the GPU decides it: a conifer where the random number falls below the chance.
      const conifer = random(R.kind) < coniferChance(x, z);
      let width: number;
      let height: number;
      let raise = 0;
      if (conifer) {
        width = radius * (0.5 + 0.25 * shape);
        height = width * (CONIFER_HEIGHT[0] + (CONIFER_HEIGHT[1] - CONIFER_HEIGHT[0]) * lift);
      } else {
        const emergent = size > EMERGENT;
        width = radius * BROAD_SCALE * (emergent ? 1.25 : 1);
        height = width * (0.75 + 0.4 * shape) * BROAD_FLAT * (emergent ? 1.1 : 1);
        raise = width * 0.9 * lift * lift * lift;
      }
      const hue = conifer ? random(R.hue) * 0.22 : random(R.hue) * 0.87 + 0.13;
      table[k + 4] = (conifer ? -width : width) * grow;
      table[k + 2] = paintedReach(width * grow, base);
      table[k + 5] = height * grow;
      table[k + 6] = raise * grow;
      table[k + 7] = hue + (grow > 0.02 ? 0 : 2);
    }
  }
  return table;
}

/** How fully crowns grow at (x, z) by distance from the world's centre: they fade out toward the rim. */
export function edgeFade(x: number, z: number): number {
  return 1 - smooth(EDGE_START, EDGE_END, Math.hypot(x, z));
}

/**
 * How big a crown is drawn where it grows, as a share of its size in crownsAt: how fully it
 * grows there, toward the rim and on steep ground (see SLOPE_SPREAD). 0 where none grows.
 * Its stretch and lift are both scaled by this.
 */
export function drawnSize(map: CrownMap, crown: Crown): number {
  const grow = map.sample(map.growth, crown.x, crown.z) * edgeFade(crown.x, crown.z);
  return grow > 0 ? grow * map.sample(map.spread, crown.x, crown.z) : 0;
}

/**
 * The highest a unit crown's surface stands at each distance from its centre or further, for
 * canopyGrid: PROFILE_STEPS steps out to 1.25 (past the widest lump), the dome's from its own
 * shape and the cone's from its curve. `sides` is the dome's again for each of SIDES ways out from
 * its centre: between two lumps it is up to a third narrower than over the widest.
 */
const PROFILE_STEPS = 128;
const PROFILE_END = 1.25;
const SIDES = 96;
let profiles: { dome: Float32Array; cone: Float32Array; sides: Float32Array[] } | null = null;

function crownProfiles(): NonNullable<typeof profiles> {
  if (profiles) return profiles;
  const dome = new Float32Array(PROFILE_STEPS + 1);
  const cone = new Float32Array(PROFILE_STEPS + 1);
  const sides = Array.from({ length: SIDES }, () => new Float32Array(PROFILE_STEPS + 1).fill(-Infinity));
  const bin = (distance: number) => Math.min(PROFILE_STEPS, Math.floor((distance / PROFILE_END) * PROFILE_STEPS));
  // Every point of the dome, finely: the highest in each step of distance from the centre.
  dome.fill(-Infinity);
  for (let a = 0; a <= 400; a++) {
    const polar = (a / 400) * SKIRT_POLAR;
    for (let b = 0; b < 720; b++) {
      const around = (b / 720) * Math.PI * 2;
      const x = Math.sin(polar) * Math.cos(around);
      const y = Math.cos(polar);
      const z = Math.sin(polar) * Math.sin(around);
      const k = domeLumps(x, y, z);
      const step = bin(k * Math.sin(polar));
      dome[step] = Math.max(dome[step], k * y);
      const side = sides[Math.floor((b / 720) * SIDES)];
      side[step] = Math.max(side[step], k * y);
    }
  }
  // The cone's sides: the height at the inner edge of each step.
  for (let step = 0; step <= PROFILE_STEPS; step++) {
    const distance = (step / PROFILE_STEPS) * PROFILE_END;
    cone[step] = distance < 1 ? 1 - distance ** (1 / CONE_TAPER) : -Infinity;
  }
  // From the outside in, each step takes the highest of itself and every step beyond it, so a
  // point at a distance in a step is never higher than its value; then room for the facets
  // and the finite sampling.
  for (const profile of [dome, cone, ...sides]) {
    for (let step = PROFILE_STEPS - 1; step >= 0; step--) profile[step] = Math.max(profile[step], profile[step + 1]);
    for (let step = 0; step <= PROFILE_STEPS; step++) if (profile[step] > -Infinity) profile[step] += LID_FACETS;
  }
  profiles = { dome, cone, sides };
  return profiles;
}

/**
 * crownTopAt looks this many cells either way of the point's for crowns that reach over it. The biggest crown at full
 * growth and spread reaches 22.2 m from its middle (see crownsAt: an emergent broadleaf, oval, on a steep slope, and
 * PROFILE_END), and a crown three cells off stands at least 2.1 cells (18.9 m) away, four cells off 27.9 m.
 */
const TOP_CELLS = 3;
/** A crown as crownTopAt measures it, as drawn on its map: its middle, how far it reaches, its foot and height. */
interface CrownTop {
  x: number;
  z: number;
  across: number;
  reach: number;
  foot: number;
  height: number;
  conifer: boolean;
}

/**
 * For each map, the crowns crownTopAt has measured, by cell: each point it is asked about needs the 49 cells round it,
 * and working out a cell's crowns and their size on the map anew each time costs some microseconds and makes garbage.
 */
const measured = new WeakMap<CrownMap, Map<number, CrownTop[]>>();

/** The crowns of a cell as drawn on the map, measured once (see measured). */
function crownTops(map: CrownMap, cx: number, cz: number): CrownTop[] {
  let cells = measured.get(map);
  if (!cells) measured.set(map, (cells = new Map()));
  const key = cellKey(cx, cz);
  let tops = cells.get(key);
  if (!tops) {
    tops = [];
    for (const crown of crownsAt(cx, cz)) {
      const drawn = drawnSize(map, crown);
      if (drawn <= 0) continue;
      const across = Math.max(crown.stretch[0], crown.stretch[2]) * drawn;
      tops.push({
        x: crown.x,
        z: crown.z,
        across,
        reach: across * (crown.conifer ? 1 : PROFILE_END),
        foot: map.sample(map.foot, crown.x, crown.z) - SINK + crown.lift * drawn,
        height: crown.stretch[1] * drawn,
        conifer: crown.conifer,
      });
    }
    cells.set(key, tops);
  }
  return tops;
}

/**
 * The highest any crown's surface reaches over the point (x, z), metres, or -Infinity where none does: as canopyGrid
 * works it out for a cell, but at the point itself, so not up to a cell's width out from the crown. For what comes
 * down near the walk at the gate, where a crown drawn beside the stairs stands a few metres from where a cell of the
 * grid would put it.
 */
export function crownTopAt(map: CrownMap, x: number, z: number): number {
  const { dome, cone } = crownProfiles();
  const cx0 = Math.floor(x / CELL);
  const cz0 = Math.floor(z / CELL);
  let top = -Infinity;
  for (let cz = cz0 - TOP_CELLS; cz <= cz0 + TOP_CELLS; cz++) {
    for (let cx = cx0 - TOP_CELLS; cx <= cx0 + TOP_CELLS; cx++) {
      for (const crown of crownTops(map, cx, cz)) {
        const distance = Math.hypot(x - crown.x, z - crown.z);
        if (distance >= crown.reach) continue;
        const profile = crown.conifer ? cone : dome;
        top = Math.max(top, crown.foot + crown.height * profile[Math.floor((distance / crown.across / PROFILE_END) * PROFILE_STEPS)]);
      }
    }
  }
  return top;
}

/**
 * The top of the canopy for collisions: for each cell of a grid LID_STEP metres wide, the
 * highest any crown's surface reaches over it, from the nearest point of the cell to the
 * crown's middle and in the lumpy oval it is drawn as, so never lower than the crown itself. Crowns are taken at full size
 * wherever they grow, however far from the camera. Under its rim a crown is solid to the ground, as its skirt is drawn
 * down to there on every slope (crownNodes in crowns.ts).
 */
export function canopyGrid(map: CrownMap): CanopyCells {
  const { dome, cone, sides } = crownProfiles();
  const size = 2 * LID_CELLS;
  const origin = -LID_CELLS * LID_STEP;
  const half = LID_STEP / 2;
  const tops = new Float32Array(size * size).fill(LID_NONE);
  const cells = Math.ceil(-origin / CELL) + 2;
  for (let cz = -cells; cz < cells; cz++) {
    for (let cx = -cells; cx < cells; cx++) {
      for (const crown of crownsAt(cx, cz)) {
        const drawn = drawnSize(map, crown);
        if (drawn <= 0) continue;
        const [sx, sy, sz] = crown.stretch;
        // A crown and its lumps reach at most this far from its middle, each way in its own shares of its width and its depth.
        const wide = crown.conifer ? 1 : PROFILE_END;
        const reach = Math.max(sx, sz) * drawn * wide;
        const c = Math.cos(crown.turn);
        const s = Math.sin(crown.turn);
        // How far a cell's corners are from its middle along the crown's own axes.
        const corner = half * (Math.abs(c) + Math.abs(s));
        const profile = crown.conifer ? cone : dome;
        const foot = map.sample(map.foot, crown.x, crown.z) - SINK + crown.lift * drawn;
        const height = sy * drawn;
        const spread = (corner * Math.SQRT2) / (Math.min(sx, sz) * drawn);
        const i0 = Math.max(0, Math.floor((crown.x - reach - origin) / LID_STEP));
        const i1 = Math.min(size - 1, Math.floor((crown.x + reach - origin) / LID_STEP));
        const j0 = Math.max(0, Math.floor((crown.z - reach - origin) / LID_STEP));
        const j1 = Math.min(size - 1, Math.floor((crown.z + reach - origin) / LID_STEP));
        for (let j = j0; j <= j1; j++) {
          const dz = origin + (j + 0.5) * LID_STEP - crown.z;
          for (let i = i0; i <= i1; i++) {
            const dx = origin + (i + 0.5) * LID_STEP - crown.x;
            // The cell's nearest point to the crown's middle, or a little nearer.
            const a = dx * c - dz * s;
            const b = dx * s + dz * c;
            const u = Math.max(0, Math.abs(a) - corner) / (sx * drawn);
            const v = Math.max(0, Math.abs(b) - corner) / (sz * drawn);
            const distance = Math.sqrt(u * u + v * v);
            if (distance >= wide) continue;
            const step = Math.floor((distance / PROFILE_END) * PROFILE_STEPS);
            let top = foot + height * profile[step] + LID_MARGIN;
            if (top <= tops[j * size + i]) continue;
            // Further in than this the dome is much the same all round; out here, as it is the ways the cell lies.
            if (!crown.conifer && distance > 0.6) {
              const way = (Math.atan2(b / sz, a / sx) / (2 * Math.PI)) * SIDES;
              // The cell's half width seen from the middle, in SIDES: never less than it is, as an arcsine is at most pi / 2 times its sine.
              const aside = (Math.min(1, spread / distance) / 4) * SIDES;
              let unit = -Infinity;
              for (let w = Math.floor(way - aside); w <= Math.floor(way + aside); w++) unit = Math.max(unit, sides[(w + 2 * SIDES) % SIDES][step]);
              top = foot + height * unit + LID_MARGIN;
            }
            if (top > tops[j * size + i]) tops[j * size + i] = top;
          }
        }
      }
    }
  }
  return { data: tops, x0: origin, z0: origin, size, step: LID_STEP };
}
