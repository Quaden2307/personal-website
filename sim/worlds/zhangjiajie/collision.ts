import type { CollisionField, Vec3Like } from "../../core/types";

/**
 * The solid world as a distance field, for the flight model: how far a point is
 * from the nearest rock, tree or ground.
 *
 * Four sources, three of them baked by tools/worldgen (see lib/collision.mjs there):
 *   - Each pillar shape has a coarse grid of signed distances in its own frame,
 *     rock and the trees on it together. Every pillar in the layout is that shape
 *     turned, scaled and moved, so a point is taken into the shape's frame,
 *     sampled there and the distance scaled back.
 *   - Each ground chunk (the detailed ground near the viewpoint) has a height map
 *     of its surface, tree tops included.
 *   - The plain ground elsewhere is read off the ground mesh that is drawn, so
 *     the plane meets the ground exactly where it is seen.
 *   - The tree crowns that stand on the plain ground come as the highest any of
 *     them reaches over each cell of a grid, worked out when the world loads
 *     (see crownLayout.ts): solid up to that height, like a block of forest, as the crowns' skirts are drawn down to the ground.
 *
 * The baked values are already lowered by what their sampling can get wrong,
 * so the field never says a point is further from the solid than it is.
 *
 * This file has no imports other than types, so a script can load it in Node.
 */

/** Where a shape's collision data lies in collision.bin and how to read it, as listed in world.json. */
export interface CollisionInfo {
  kind: "grid" | "height";
  /** Byte offset of the block in the unpacked collision.bin. */
  offset: number;
  /** Corner of the grid: [x, y, z] in the shape's frame for a grid, [x, z] in the world for a height map. */
  origin: number[];
  /** Samples along each axis: [x, y, z] for a grid, [x, z] for a height map. */
  dims: number[];
  /** Spacing of the samples, metres (across, for a grid). */
  step: number;
  /** Grids only: spacing of the samples upward, metres. */
  stepY?: number;
  /**
   * Grids only: the distances are measured with upward steps counted at this fraction of
   * their length, so that they scale to the world for pillars the layout has squashed.
   */
  squash?: number;
  /** Grids only: the least distance stored on the box's sides and top. */
  boundary?: number;
  /** Grids only: the same shape again for pillars squashed less, each with a greater `squash` than the one before. */
  more?: CollisionInfo[];
}

/** What the field is made from. */
export interface CollisionSource {
  shapes: readonly { kind: string; collision?: CollisionInfo }[];
  /** [shape index, x, y, z, turn, scale, vertical scale, tint] per pillar. */
  instances: readonly (readonly number[])[];
  /** collision.bin, unpacked. The grids in it are decoded in place. */
  bytes: Uint8Array;
  /** The plain ground. */
  ground: GroundMesh;
  /** The tree crowns standing on it. */
  canopy?: CanopyCells;
}

/**
 * Tree tops over the cells of a square grid: cell (i, j) covers x0 + i * step to x0 + (i + 1)
 * * step across, and z likewise, and holds the highest any crown reaches over it, metres (far
 * below the ground where none does).
 */
export interface CanopyCells {
  data: Float32Array;
  x0: number;
  z0: number;
  /** Cells along each side. */
  size: number;
  step: number;
}

/** Signed distances are stored in a byte: metres = byte * DISTANCE_STEP + DISTANCE_LOW (as in the bake). */
const DISTANCE_LOW = -16;
const DISTANCE_STEP = 0.25;
/** Heights are stored as 16-bit integers of this many metres. */
const HEIGHT_STEP = 0.05;

/**
 * How far the field looks for pillars. Beyond it the field may say less than the true
 * distance, never more: every pillar further than this from a point is left out of its
 * search, so the field reports at most this much unless the ground alone is nearer.
 */
const REACH = 64;
/** Side of a cell of the index that lists which pillars can be within REACH of a point. */
const INDEX_CELL = 40;
/**
 * The ground's distance is its height below the point, turned into a distance across the
 * slope of the triangle there. A neighbouring triangle can be nearer still in a hollow, so
 * a little is taken off.
 */
const GROUND_SAFETY = 0.92;
/**
 * The distance to the crowns is worked out exactly, as the distance to the cells' blocks, for
 * the blocks up to this many cells from the point's own: so it is never more than the truth
 * for a crown nearer than that many cells, which is all the flight model needs to touch them.
 * Crowns further off are left to the blocks around them.
 */
const CANOPY_WINDOW = 6;

/** The ground mesh, triangle by triangle, findable by position. */
export class GroundMesh {
  private readonly cells: Int32Array;
  private readonly items: Int32Array;
  private readonly size: number;
  private readonly cell: number;
  private readonly x0: number;
  private readonly z0: number;
  private readonly tri: Float64Array;
  /** The highest corner of the triangles listed in each cell, metres (-Infinity where none). */
  private readonly tops: Float64Array;

  /**
   * @param positions World-space vertex positions, three numbers each.
   * @param indices   Three vertex numbers per triangle.
   * @param radius    How far from the world's centre to index: the ground beyond is never reached.
   */
  constructor(positions: ArrayLike<number>, indices: ArrayLike<number>, radius: number, cell = 32) {
    this.cell = cell;
    this.size = Math.ceil((2 * radius) / cell);
    this.x0 = -radius;
    this.z0 = -radius;
    const triangles = indices.length / 3;
    // Per triangle: the three corners' x, z, y.
    this.tri = new Float64Array(triangles * 9);
    const counts = new Int32Array(this.size * this.size + 1);
    const span = (t: number): [number, number, number, number] | null => {
      const base = t * 9;
      const xs = [this.tri[base], this.tri[base + 3], this.tri[base + 6]];
      const zs = [this.tri[base + 1], this.tri[base + 4], this.tri[base + 7]];
      const i0 = Math.floor((Math.min(...xs) - this.x0) / cell);
      const i1 = Math.floor((Math.max(...xs) - this.x0) / cell);
      const j0 = Math.floor((Math.min(...zs) - this.z0) / cell);
      const j1 = Math.floor((Math.max(...zs) - this.z0) / cell);
      if (i1 < 0 || j1 < 0 || i0 >= this.size || j0 >= this.size) return null;
      return [Math.max(0, i0), Math.min(this.size - 1, i1), Math.max(0, j0), Math.min(this.size - 1, j1)];
    };
    for (let t = 0; t < triangles; t++) {
      for (let c = 0; c < 3; c++) {
        const v = indices[t * 3 + c] * 3;
        this.tri[t * 9 + c * 3] = positions[v];
        this.tri[t * 9 + c * 3 + 1] = positions[v + 2];
        this.tri[t * 9 + c * 3 + 2] = positions[v + 1];
      }
      const s = span(t);
      if (!s) continue;
      for (let j = s[2]; j <= s[3]; j++) for (let i = s[0]; i <= s[1]; i++) counts[j * this.size + i + 1]++;
    }
    for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
    this.cells = counts;
    this.items = new Int32Array(counts[counts.length - 1]);
    const fill = counts.slice(0, -1);
    this.tops = new Float64Array(this.size * this.size).fill(-Infinity);
    for (let t = 0; t < triangles; t++) {
      const s = span(t);
      if (!s) continue;
      const top = Math.max(this.tri[t * 9 + 2], this.tri[t * 9 + 5], this.tri[t * 9 + 8]);
      for (let j = s[2]; j <= s[3]; j++) {
        for (let i = s[0]; i <= s[1]; i++) {
          this.items[fill[j * this.size + i]++] = t;
          this.tops[j * this.size + i] = Math.max(this.tops[j * this.size + i], top);
        }
      }
    }
  }

  /**
   * The least the distance from (x, y, z) to the mesh can be, judging by heights alone: no
   * triangle within a cell's width across reaches higher than the cells around the point.
   * Over a steep triangle the slope estimate of the distance can be a small share of the
   * truth well above it; this bounds it from below.
   */
  clearance(x: number, y: number, z: number): number {
    const ci = Math.floor((x - this.x0) / this.cell);
    const cj = Math.floor((z - this.z0) / this.cell);
    // The 3 x 3 cells around the point reach at least one cell's width from it, the 5 x 5 at least two.
    let near = -Infinity;
    let wide = -Infinity;
    for (let j = Math.max(0, cj - 2); j <= Math.min(this.size - 1, cj + 2); j++) {
      for (let i = Math.max(0, ci - 2); i <= Math.min(this.size - 1, ci + 2); i++) {
        const top = this.tops[j * this.size + i];
        wide = Math.max(wide, top);
        if (Math.abs(i - ci) <= 1 && Math.abs(j - cj) <= 1) near = Math.max(near, top);
      }
    }
    return Math.max(0, Math.min(this.cell, y - near), Math.min(2 * this.cell, y - wide));
  }

  /**
   * Height of the mesh at (x, z), and the upward part of its normal there (1 on flat
   * ground). Writes [height, upward] into `out`; the height is -Infinity off the mesh.
   */
  sample(x: number, z: number, out: Float64Array): Float64Array {
    out[0] = -Infinity;
    out[1] = 1;
    const i = Math.floor((x - this.x0) / this.cell);
    const j = Math.floor((z - this.z0) / this.cell);
    if (i < 0 || j < 0 || i >= this.size || j >= this.size) return out;
    const tri = this.tri;
    const cell = j * this.size + i;
    for (let n = this.cells[cell]; n < this.cells[cell + 1]; n++) {
      const b = this.items[n] * 9;
      const ax = tri[b];
      const az = tri[b + 1];
      const bx = tri[b + 3];
      const bz = tri[b + 4];
      const cx = tri[b + 6];
      const cz = tri[b + 7];
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (det === 0) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
      const ay = tri[b + 2];
      const by = tri[b + 5];
      const cy = tri[b + 8];
      out[0] = l1 * ay + l2 * by + l3 * cy;
      // The triangle's normal, from two of its edges.
      const ux = bx - ax;
      const uy = by - ay;
      const uz = bz - az;
      const vx = cx - ax;
      const vy = cy - ay;
      const vz = cz - az;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      out[1] = Math.abs(ny) / (Math.hypot(nx, ny, nz) || 1);
      return out;
    }
    return out;
  }
}

/** A pillar shape's distance grid, decoded. */
interface ShapeGrid {
  data: Uint8Array;
  ox: number;
  oy: number;
  oz: number;
  nx: number;
  ny: number;
  nz: number;
  step: number;
  stepY: number;
  squash: number;
  boundary: number;
  /** Furthest the box reaches from the shape's axis, metres. */
  radius: number;
}

/** A ground chunk's height map. */
interface HeightMap {
  data: Int16Array;
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  step: number;
  /** The highest the map reaches in blocks of cells, coarser and coarser (see blockTops). */
  tops: BlockTops[];
}

/** The highest a height map reaches over each block of `cells` x `cells` of its cells, metres (-Infinity off the map). */
interface BlockTops {
  cells: number;
  /** Width of a block, metres. */
  size: number;
  nbx: number;
  nbz: number;
  data: Float32Array;
}

/**
 * Block sizes, in metres, for the height maps' block tops. Over a steep cell the slope estimate of
 * the distance (height above times the upward part of the normal) can be a tiny share of the truth
 * well above the cell: nothing within a block's width across is higher than the blocks around the
 * point, which bounds the distance from below by the height above them.
 */
const TOP_BLOCKS = [8, 32, 64];
/** And how many of a height map's cells are looked at one by one on each side of a point's own, where the blocks do not reach as far. */
const TOPS_WINDOW = 5;

function blockTops(data: Int16Array, nx: number, nz: number, step: number, size: number): BlockTops {
  const cells = Math.max(1, Math.round(size / step));
  const nbx = Math.ceil((nx - 1) / cells);
  const nbz = Math.ceil((nz - 1) / cells);
  const tops = new Float32Array(nbx * nbz).fill(-Infinity);
  for (let bj = 0; bj < nbz; bj++) {
    for (let bi = 0; bi < nbx; bi++) {
      let top = -Infinity;
      // A block's cells run from its first sample to the first sample of the next block, inclusive.
      for (let j = bj * cells; j <= Math.min(nz - 1, (bj + 1) * cells); j++) {
        for (let i = bi * cells; i <= Math.min(nx - 1, (bi + 1) * cells); i++) top = Math.max(top, data[j * nx + i] * HEIGHT_STEP);
      }
      tops[bj * nbx + bi] = top;
    }
  }
  return { cells, size: cells * step, nbx, nbz, data: tops };
}

/** One pillar of the layout, ready for sampling. */
interface Pillar {
  grid: ShapeGrid;
  x: number;
  y: number;
  z: number;
  cos: number;
  sin: number;
  invScale: number;
  invScaleY: number;
  /**
   * Distances in the shape's frame become world distances: times these, outside and inside.
   * See createCollisionField for why each is never too much.
   */
  outsideScale: number;
  insideScale: number;
  reach2: number;
}

/** Metres for each stored byte. */
const METRES = new Float64Array(256);
for (let i = 0; i < 256; i++) METRES[i] = i * DISTANCE_STEP + DISTANCE_LOW;

/** Trilinear sample of a shape grid at a point in the grid's own sample units, which must lie inside it. */
function trilinear(g: ShapeGrid, fx: number, fy: number, fz: number): number {
  const i = Math.min(Math.floor(fx), g.nx - 2);
  const j = Math.min(Math.floor(fy), g.ny - 2);
  const k = Math.min(Math.floor(fz), g.nz - 2);
  const u = fx - i;
  const v = fy - j;
  const w = fz - k;
  const sy = g.nx;
  const sz = g.nx * g.ny;
  const a = k * sz + j * sy + i;
  const d = g.data;
  const c00 = METRES[d[a]] + (METRES[d[a + 1]] - METRES[d[a]]) * u;
  const c10 = METRES[d[a + sy]] + (METRES[d[a + sy + 1]] - METRES[d[a + sy]]) * u;
  const c01 = METRES[d[a + sz]] + (METRES[d[a + sz + 1]] - METRES[d[a + sz]]) * u;
  const c11 = METRES[d[a + sz + sy]] + (METRES[d[a + sz + sy + 1]] - METRES[d[a + sz + sy]]) * u;
  const c0 = c00 + (c10 - c00) * v;
  const c1 = c01 + (c11 - c01) * v;
  return c0 + (c1 - c0) * w;
}

/** Signed distance from a point in a shape's frame to the shape, in that frame's metres with upward steps squashed. */
function shapeDistance(g: ShapeGrid, x: number, y: number, z: number): number {
  const fx = (x - g.ox) / g.step;
  const fy = (y - g.oy) / g.stepY;
  const fz = (z - g.oz) / g.step;
  const mx = g.nx - 1;
  const my = g.ny - 1;
  const mz = g.nz - 1;
  if (fx >= 0 && fy >= 0 && fz >= 0 && fx <= mx && fy <= my && fz <= mz) return trilinear(g, fx, fy, fz);
  // Outside the box: everything solid is inside it. At least as far as the box, plus the
  // least distance on the box's faces; and no less than the distance at the nearest point
  // of the box, less the way from there (which keeps the field continuous at the box).
  const cx = Math.min(Math.max(fx, 0), mx);
  const cy = Math.min(Math.max(fy, 0), my);
  const cz = Math.min(Math.max(fz, 0), mz);
  const away = Math.hypot((fx - cx) * g.step, (fy - cy) * g.stepY * g.squash, (fz - cz) * g.step);
  const atBox = trilinear(g, cx, cy, cz);
  // Below the box the shape is cut off, deep underground: the faces' least distance does not hold there.
  const viaFaces = fy < 0 ? away : away + g.boundary;
  return Math.max(viaFaces, atBox - away);
}

/** Builds the field. The grids in `source.bytes` are decoded in place, so pass each buffer once. */
export function createCollisionField(source: CollisionSource): CollisionField & { pillarCount: number } {
  const grids = new Map<number, ShapeGrid[]>();
  const maps: HeightMap[] = [];
  source.shapes.forEach((shape, index) => {
    const info = shape.collision;
    if (!info) return;
    if (info.kind === "height") {
      const [nx, nz] = info.dims;
      const data = new Int16Array(source.bytes.buffer, source.bytes.byteOffset + info.offset, nx * nz);
      maps.push({ data, x0: info.origin[0], z0: info.origin[1], nx, nz, step: info.step, tops: TOP_BLOCKS.map((size) => blockTops(data, nx, nz, info.step, size)) });
      return;
    }
    grids.set(index, [info, ...(info.more ?? [])].map((info) => {
    const [nx, ny, nz] = info.dims;
    const data = source.bytes.subarray(info.offset, info.offset + nx * ny * nz);
    // Undo the bake's packing: each byte was stored as its difference from the one before it along x.
    for (let row = 0; row < data.length; row += nx) {
      let value = 0;
      for (let x = 0; x < nx; x++) {
        value = (value + data[row + x]) & 255;
        data[row + x] = value;
      }
    }
    const [ox, oy, oz] = info.origin;
    const far = (a: number, b: number) => Math.max(Math.abs(a), Math.abs(b));
    const radius = Math.hypot(far(ox, ox + (nx - 1) * info.step), far(oz, oz + (nz - 1) * info.step));
    return {
      data,
      ox,
      oy,
      oz,
      nx,
      ny,
      nz,
      step: info.step,
      stepY: info.stepY ?? info.step,
      squash: info.squash ?? 1,
      boundary: info.boundary ?? 0,
      radius,
    };
    }));
  });

  // A shape's distances count upward steps at `squash` of their length. For a pillar scaled
  // by s across and sy upward (ratio r = sy / s), a true world distance is s times a distance
  // that counts upward steps at r. Outside the rock, counting them at squash instead is
  // never more than counting them at r when r >= squash, and at most squash / r times it
  // when r < squash; inside, the depth can be up to r / squash times the stored one when
  // r > squash. Hence the two scales below.
  const pillars: Pillar[] = [];
  for (const [shapeIndex, x, y, z, turn, scale, scaleY] of source.instances) {
    const ratio = scaleY / scale;
    const own = grids.get(shapeIndex);
    // The layout's numbers are rounded.
    const grid = own?.findLast(({ squash }) => squash <= ratio + 0.002) ?? own?.[0];
    if (!grid) continue;
    const reach = grid.radius * scale + REACH;
    pillars.push({
      grid,
      x,
      y,
      z,
      cos: Math.cos(turn),
      sin: Math.sin(turn),
      invScale: 1 / scale,
      invScaleY: 1 / scaleY,
      outsideScale: scale * Math.min(1, ratio / grid.squash),
      insideScale: scale * Math.max(1, ratio / grid.squash),
      reach2: reach * reach,
    });
  }

  // The index: for each cell of a grid over the layout, the pillars that can be within REACH of it.
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const p of pillars) {
    const r = Math.sqrt(p.reach2);
    minX = Math.min(minX, p.x - r);
    minZ = Math.min(minZ, p.z - r);
    maxX = Math.max(maxX, p.x + r);
    maxZ = Math.max(maxZ, p.z + r);
  }
  const ix0 = Math.floor(minX / INDEX_CELL);
  const iz0 = Math.floor(minZ / INDEX_CELL);
  const columns = Math.max(1, Math.floor(maxX / INDEX_CELL) - ix0 + 1);
  const rows = Math.max(1, Math.floor(maxZ / INDEX_CELL) - iz0 + 1);
  const lists: number[][] = Array.from({ length: columns * rows }, () => []);
  pillars.forEach((p, n) => {
    const r = Math.sqrt(p.reach2);
    const i0 = Math.floor((p.x - r) / INDEX_CELL) - ix0;
    const i1 = Math.floor((p.x + r) / INDEX_CELL) - ix0;
    const j0 = Math.floor((p.z - r) / INDEX_CELL) - iz0;
    const j1 = Math.floor((p.z + r) / INDEX_CELL) - iz0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) lists[j * columns + i].push(n);
  });
  const cellStart = new Int32Array(lists.length + 1);
  lists.forEach((list, i) => (cellStart[i + 1] = cellStart[i] + list.length));
  const cellItems = new Int32Array(cellStart[lists.length]);
  lists.forEach((list, i) => cellItems.set(list, cellStart[i]));

  const sample = new Float64Array(2);

  /** Height of the ground (tree tops on a chunk) at (x, z); writes [height, upward part of its normal]. */
  const groundAt = (x: number, z: number, out: Float64Array): Float64Array => {
    source.ground.sample(x, z, out);
    for (const map of maps) {
      const fx = (x - map.x0) / map.step;
      const fz = (z - map.z0) / map.step;
      if (fx < 0 || fz < 0 || fx > map.nx - 1 || fz > map.nz - 1) continue;
      const i = Math.min(Math.floor(fx), map.nx - 2);
      const j = Math.min(Math.floor(fz), map.nz - 2);
      const u = fx - i;
      const v = fz - j;
      const a = map.data[j * map.nx + i] * HEIGHT_STEP;
      const b = map.data[j * map.nx + i + 1] * HEIGHT_STEP;
      const c = map.data[(j + 1) * map.nx + i] * HEIGHT_STEP;
      const d = map.data[(j + 1) * map.nx + i + 1] * HEIGHT_STEP;
      const height = a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
      if (height <= out[0]) continue;
      // The slope of the map's cell at the point.
      const gx = (b - a + (a - b - c + d) * v) / map.step;
      const gz = (c - a + (a - b - c + d) * u) / map.step;
      out[0] = height;
      out[1] = 1 / Math.sqrt(1 + gx * gx + gz * gz);
    }
    return out;
  };

  /** Distance to the blocks of forest within CANOPY_WINDOW cells of the point's, inside them how far below their top. */
  const canopy = source.canopy;
  const canopyDistance = (x: number, y: number, z: number, best: number): number => {
    if (!canopy) return best;
    const { data, x0, z0, size, step } = canopy;
    const ci = Math.floor((x - x0) / step);
    const cj = Math.floor((z - z0) / step);
    const half = step / 2;
    for (let j = Math.max(0, cj - CANOPY_WINDOW); j <= Math.min(size - 1, cj + CANOPY_WINDOW); j++) {
      const dz = Math.max(0, Math.abs(z - (z0 + (j + 0.5) * step)) - half);
      if (dz >= best) continue;
      for (let i = Math.max(0, ci - CANOPY_WINDOW); i <= Math.min(size - 1, ci + CANOPY_WINDOW); i++) {
        const dx = Math.max(0, Math.abs(x - (x0 + (i + 0.5) * step)) - half);
        if (dx >= best) continue;
        const below = y - data[j * size + i];
        if (dx === 0 && dz === 0 && below < 0) {
          // Inside the block over the point: how far below its top, so the way out is up.
          best = Math.min(best, below);
          continue;
        }
        const dy = Math.max(0, below);
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < best) best = d;
      }
    }
    return best;
  };

  /**
   * Height of the crowns at (x, z), or -Infinity off the grid: smoothly between the corners of
   * the point's cell, each the highest of the four cells around it, so never below the block
   * the point is in. (For the camera, which is kept above it, and the height above the trees.)
   */
  const canopyHeight = (x: number, z: number): number => {
    if (!canopy) return -Infinity;
    const { data, x0, z0, size, step } = canopy;
    const fx = (x - x0) / step;
    const fz = (z - z0) / step;
    if (fx < 0 || fz < 0 || fx >= size || fz >= size) return -Infinity;
    const ci = Math.floor(fx);
    const cj = Math.floor(fz);
    const cell = (i: number, j: number) => (i < 0 || j < 0 || i >= size || j >= size ? -Infinity : data[j * size + i]);
    const corner = (i: number, j: number) => Math.max(cell(i - 1, j - 1), cell(i, j - 1), cell(i - 1, j), cell(i, j));
    const a = corner(ci, cj);
    const b = corner(ci + 1, cj);
    const c = corner(ci, cj + 1);
    const d = corner(ci + 1, cj + 1);
    const u = fx - ci;
    const v = fz - cj;
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };

  /**
   * The least the distance from a point `above` metres over a height map's surface at (x, z) can be:
   * for each size of block, nothing within a block's width across is higher than the 3 x 3 blocks
   * around the point, so the surface is at least as far as the lesser of that width and the height
   * over them. Close by, no less than the cells themselves are off.
   */
  const clearOfTops = (map: HeightMap, x: number, y: number, z: number): number => {
    let least = 0;
    for (const level of map.tops) {
      const bi = Math.floor((x - map.x0) / level.size);
      const bj = Math.floor((z - map.z0) / level.size);
      let top = -Infinity;
      for (let j = Math.max(0, bj - 1); j <= Math.min(level.nbz - 1, bj + 1); j++) {
        for (let i = Math.max(0, bi - 1); i <= Math.min(level.nbx - 1, bi + 1); i++) top = Math.max(top, level.data[j * level.nbx + i]);
      }
      least = Math.max(least, Math.min(level.size, y - top));
    }
    if (least >= TOPS_WINDOW * map.step) return least;
    // Beside something steep the blocks are too wide to tell: the distance to the cells round about, each solid up to its highest corner.
    const ci = Math.floor((x - map.x0) / map.step);
    const cj = Math.floor((z - map.z0) / map.step);
    // (What lies past the map's edge is not in it.)
    const edge = Math.min(x - map.x0, z - map.z0, map.x0 + (map.nx - 1) * map.step - x, map.z0 + (map.nz - 1) * map.step - z);
    let near = Math.max(0, Math.min(TOPS_WINDOW * map.step, edge)) ** 2;
    for (let j = Math.max(0, cj - TOPS_WINDOW); j <= Math.min(map.nz - 2, cj + TOPS_WINDOW); j++) {
      const dz = Math.max(0, map.z0 + j * map.step - z, z - (map.z0 + (j + 1) * map.step));
      for (let i = Math.max(0, ci - TOPS_WINDOW); i <= Math.min(map.nx - 2, ci + TOPS_WINDOW); i++) {
        const dx = Math.max(0, map.x0 + i * map.step - x, x - (map.x0 + (i + 1) * map.step));
        const across = dx * dx + dz * dz;
        if (across >= near) continue;
        const at = j * map.nx + i;
        const dy = Math.max(0, y - Math.max(map.data[at], map.data[at + 1], map.data[at + map.nx], map.data[at + map.nx + 1]) * HEIGHT_STEP);
        near = Math.min(near, across + dy * dy);
      }
    }
    // A peak between the samples may stand a step nearer than any of them.
    return Math.max(least, Math.sqrt(near) - map.step);
  };

  const distance = (x: number, y: number, z: number): number => {
    let best = REACH;
    source.ground.sample(x, z, sample);
    if (sample[0] > -Infinity) {
      const above = y - sample[0];
      let estimate = above > 0 ? above * sample[1] * GROUND_SAFETY : above;
      if (above > 0 && estimate < best) estimate = Math.max(estimate, source.ground.clearance?.(x, y, z) ?? 0);
      best = Math.min(best, estimate);
    }
    // Each chunk's tree tops on their own: the slope estimate over the point's cell, raised to what the blocks around allow.
    for (const map of maps) {
      const fx = (x - map.x0) / map.step;
      const fz = (z - map.z0) / map.step;
      if (fx < 0 || fz < 0 || fx > map.nx - 1 || fz > map.nz - 1) continue;
      const i = Math.min(Math.floor(fx), map.nx - 2);
      const j = Math.min(Math.floor(fz), map.nz - 2);
      const u = fx - i;
      const v = fz - j;
      const a = map.data[j * map.nx + i] * HEIGHT_STEP;
      const b = map.data[j * map.nx + i + 1] * HEIGHT_STEP;
      const c = map.data[(j + 1) * map.nx + i] * HEIGHT_STEP;
      const d = map.data[(j + 1) * map.nx + i + 1] * HEIGHT_STEP;
      const above = y - (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
      if (above <= 0) {
        best = Math.min(best, above);
        continue;
      }
      const gx = (b - a + (a - b - c + d) * v) / map.step;
      const gz = (c - a + (a - b - c + d) * u) / map.step;
      let estimate = (above / Math.sqrt(1 + gx * gx + gz * gz)) * GROUND_SAFETY;
      if (estimate < best) estimate = Math.max(estimate, clearOfTops(map, x, y, z));
      best = Math.min(best, estimate);
    }
    best = canopyDistance(x, y, z, best);
    const i = Math.floor(x / INDEX_CELL) - ix0;
    const j = Math.floor(z / INDEX_CELL) - iz0;
    if (i < 0 || j < 0 || i >= columns || j >= rows) return best;
    const cell = j * columns + i;
    for (let n = cellStart[cell]; n < cellStart[cell + 1]; n++) {
      const p = pillars[cellItems[n]];
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz > p.reach2) continue;
      const local = shapeDistance(p.grid, (p.cos * dx - p.sin * dz) * p.invScale, (y - p.y) * p.invScaleY, (p.sin * dx + p.cos * dz) * p.invScale);
      const world = local >= 0 ? local * p.outsideScale : local * p.insideScale;
      if (world < best) best = world;
    }
    return best;
  };

  const E = 0.75;
  return {
    pillarCount: pillars.length,
    distance,
    normal<T extends Vec3Like>(x: number, y: number, z: number, out: T): T {
      const nx = distance(x + E, y, z) - distance(x - E, y, z);
      const ny = distance(x, y + E, z) - distance(x, y - E, z);
      const nz = distance(x, y, z + E) - distance(x, y, z - E);
      const length = Math.hypot(nx, ny, nz);
      if (length < 1e-9) {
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
    groundHeight(x: number, z: number): number {
      const height = Math.max(groundAt(x, z, sample)[0], canopyHeight(x, z));
      return height > -Infinity ? height : 0;
    },
  };
}
