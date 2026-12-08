/**
 * Collision data for the flight simulator.
 *
 * The plane needs to know how far it is from solid rock, trees and ground, many
 * times a frame, and the answer must never be too large: a field that says
 * "20 m clear" when rock is 15 m away lets the plane into the rock. So:
 *
 *   - Each pillar shape gets a coarse grid of signed distances (metres,
 *     positive in the air, negative inside), rock and the trees on it together.
 *     It is worked out from the same sampled solid that the meshes are made from:
 *     the solid is marked cell by cell, an exact distance transform gives the
 *     distance from every cell to the nearest solid cell, and that is sampled
 *     every few cells. Every value is lowered by what the sampling and the
 *     runtime's interpolation between samples can get wrong, so it never
 *     over-states the distance to the drawn surface.
 *   - Each ground chunk (the detailed ground near the viewpoint) gets a height
 *     map of its surface, tree tops included.
 *
 * The plain ground elsewhere needs nothing: the runtime reads it off the
 * ground mesh itself.
 */

/** Signed distances are stored in a byte: value = byte * STEP + LOW metres. */
export const DISTANCE_LOW = -16;
export const DISTANCE_STEP = 0.25;
const DISTANCE_HIGH = DISTANCE_LOW + 255 * DISTANCE_STEP; // 47.75 m: anything further is stored as this

/** Heights are stored as 16-bit integers: value = int * HEIGHT_STEP metres. */
export const HEIGHT_STEP = 0.05;

/**
 * The layout squashes many pillars to fit them under the height it wants (to as little as
 * 0.62 of their width scale) and stretches others, so a distance measured in a shape's own
 * frame does not scale to the world by one number. The grids therefore measure distance
 * with vertical steps counted at SQUASH of their length: for any pillar squashed no further
 * than that, a horizontal scale times this distance is never more than the true distance in
 * the world, and for one squashed exactly that far it is the true distance. The pillars also
 * change slowly upward, so the grids sample twice as far apart vertically.
 */
export const SQUASH = 0.6;

const FAR = 1e20;

/**
 * One-dimensional squared distance transform (Felzenszwalb and Huttenlocher): for each
 * q, out[q] = min over p of w2 (q - p)^2 + f[p]. `v` and `z` are scratch arrays.
 */
function transform1(f, n, out, v, z, w2) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + w2 * q * q - (f[v[k]] + w2 * v[k] * v[k])) / (2 * w2 * (q - v[k]));
    while (s <= z[k]) {
      k--;
      s = (f[q] + w2 * q * q - (f[v[k]] + w2 * v[k] * v[k])) / (2 * w2 * (q - v[k]));
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const d = q - v[k];
    out[q] = w2 * d * d + f[v[k]];
  }
}

/**
 * Squared distance, in cells, from every cell to the nearest site cell, with steps along y
 * counted `squash` times their length (see SQUASH).
 * @param {Uint8Array} solid  1 for solid cells.
 * @param {number[]} dims
 * @param {number} site       Which cells are the sites: 1 (solid) or 0 (air).
 * @param {number} squash
 */
function squaredDistances(solid, dims, site, squash) {
  const [nx, ny, nz] = dims;
  const grid = new Float32Array(nx * ny * nz);
  for (let i = 0; i < grid.length; i++) grid[i] = solid[i] === site ? 0 : FAR;
  const longest = Math.max(nx, ny, nz);
  const f = new Float64Array(longest);
  const out = new Float64Array(longest);
  const v = new Int32Array(longest);
  const z = new Float64Array(longest + 1);
  // Along x.
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      const base = (k * ny + j) * nx;
      for (let i = 0; i < nx; i++) f[i] = grid[base + i];
      transform1(f, nx, out, v, z, 1);
      for (let i = 0; i < nx; i++) grid[base + i] = out[i];
    }
  }
  // Along y.
  for (let k = 0; k < nz; k++) {
    for (let i = 0; i < nx; i++) {
      const base = k * ny * nx + i;
      for (let j = 0; j < ny; j++) f[j] = grid[base + j * nx];
      transform1(f, ny, out, v, z, squash * squash);
      for (let j = 0; j < ny; j++) grid[base + j * nx] = out[j];
    }
  }
  // Along z.
  const slab = nx * ny;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const base = j * nx + i;
      for (let k = 0; k < nz; k++) f[k] = grid[base + k * slab];
      transform1(f, nz, out, v, z, 1);
      for (let k = 0; k < nz; k++) grid[base + k * slab] = out[k];
    }
  }
  return grid;
}

/** Trilinear sample of a sampled grid (see mesher.mjs sampleGrid); outside it, `outside`. */
function sampleGridAt(grid, x, y, z, outside) {
  const { values, dims, origin, h } = grid;
  const fx = (x - origin[0]) / h;
  const fy = (y - origin[1]) / h;
  const fz = (z - origin[2]) / h;
  if (fx < 0 || fy < 0 || fz < 0 || fx > dims[0] - 1 || fy > dims[1] - 1 || fz > dims[2] - 1) return outside;
  const i = Math.min(Math.floor(fx), dims[0] - 2);
  const j = Math.min(Math.floor(fy), dims[1] - 2);
  const k = Math.min(Math.floor(fz), dims[2] - 2);
  const u = fx - i;
  const v = fy - j;
  const w = fz - k;
  const sx = 1;
  const sy = dims[0];
  const sz = dims[0] * dims[1];
  const a = k * sz + j * sy + i;
  const lerp = (p, q, t) => p + (q - p) * t;
  const c00 = lerp(values[a], values[a + sx], u);
  const c10 = lerp(values[a + sy], values[a + sy + sx], u);
  const c01 = lerp(values[a + sz], values[a + sz + sx], u);
  const c11 = lerp(values[a + sz + sy], values[a + sz + sy + sx], u);
  return lerp(lerp(c00, c10, v), lerp(c01, c11, v), w);
}

/**
 * A shape's distance grid.
 * @param {{values: Float32Array, dims: number[], origin: number[], h: number}} rockGrid  The sampled rock.
 * @param {{values: Float32Array, dims: number[], origin: number[], h: number} | null} canopyGrid  The sampled crowns.
 * @param {number} target  Wanted spacing of the samples across, metres, rounded to a whole number of
 *                         cells. Upward they are twice as far apart, unless `options.upward` says otherwise.
 * @param {{squash?: number, upward?: number}} [options]  For a shape the layout never squashes and that is
 *                         flown close to (the gate, whose arch the plane flies through): `squash` 1 measures
 *                         upward steps at their full length, and `upward` 1 samples as closely upward as
 *                         across, so that less is taken off the distances.
 * @returns {{origin: number[], dims: number[], step: number, stepY: number, squash: number, data: Uint8Array, boundary: number}}
 */
export function bakeDistanceGrid(rockGrid, canopyGrid, target, options = {}) {
  const squash = options.squash ?? SQUASH;
  const h = rockGrid.h;
  // The cells: the rock grid's lattice, widened to take in the crowns.
  const min = [...rockGrid.origin];
  const max = rockGrid.dims.map((n, a) => rockGrid.origin[a] + (n - 1) * h);
  if (canopyGrid) {
    for (let a = 0; a < 3; a++) {
      const cMin = canopyGrid.origin[a];
      const cMax = canopyGrid.origin[a] + (canopyGrid.dims[a] - 1) * canopyGrid.h;
      if (cMin < min[a]) min[a] = rockGrid.origin[a] - Math.ceil((rockGrid.origin[a] - cMin) / h) * h;
      if (cMax > max[a]) max[a] = rockGrid.origin[a] + Math.ceil((cMax - rockGrid.origin[a]) / h) * h;
    }
  }
  // A margin of air all round, so that the distance transform sees the outside.
  for (let a = 0; a < 3; a++) {
    min[a] -= 2 * h;
    max[a] += 2 * h;
  }
  const dims = min.map((m, a) => Math.round((max[a] - m) / h) + 1);
  const [nx, ny, nz] = dims;
  const offset = min.map((m, a) => Math.round((rockGrid.origin[a] - m) / h));

  const solid = new Uint8Array(nx * ny * nz);
  const [rx, ry, rz] = rockGrid.dims;
  for (let k = 0; k < nz; k++) {
    const z = min[2] + k * h;
    const rk = k - offset[2];
    for (let j = 0; j < ny; j++) {
      const y = min[1] + j * h;
      const rj = j - offset[1];
      for (let i = 0; i < nx; i++) {
        const ri = i - offset[0];
        let inside = false;
        if (ri >= 0 && rj >= 0 && rk >= 0 && ri < rx && rj < ry && rk < rz) inside = rockGrid.values[(rk * ry + rj) * rx + ri] < 0;
        if (!inside && canopyGrid) inside = sampleGridAt(canopyGrid, min[0] + i * h, y, z, 1) < 0;
        if (inside) solid[(k * ny + j) * nx + i] = 1;
      }
    }
  }

  const toSolid = squaredDistances(solid, dims, 1, squash);
  const toAir = squaredDistances(solid, dims, 0, squash);

  // Samples every `m` cells, in a box around the solid with two samples of air on each side:
  // the runtime works out the distance to anything outside the box from the box itself.
  const m = Math.max(1, Math.round(target / h + 1e-6));
  const step = m * h;
  const my = (options.upward ?? 2) * m;
  const stepY = my * h;
  const every = [m, my, m];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        if (!solid[(k * ny + j) * nx + i]) continue;
        if (i < lo[0]) lo[0] = i;
        if (i > hi[0]) hi[0] = i;
        if (j < lo[1]) lo[1] = j;
        if (j > hi[1]) hi[1] = j;
        if (k < lo[2]) lo[2] = k;
        if (k > hi[2]) hi[2] = k;
      }
    }
  }
  if (lo[0] === Infinity) throw new Error("bakeDistanceGrid: the shape has no solid cells");
  const start = lo.map((v, a) => Math.max(0, v - 2 * every[a]));
  const sdims = start.map((v, a) => Math.floor((Math.min(dims[a] - 1, hi[a] + 2 * every[a]) - v) / every[a]) + 1);
  const data = new Uint8Array(sdims[0] * sdims[1] * sdims[2]);
  // What can be wrong is taken off. The drawn surface can lie up to a cell from the centre of
  // the nearest solid cell (taken off each distance below), and between samples the runtime
  // interpolates, which can overshoot by up to about half a sample spacing near an edge.
  const margin = 0.5 * Math.max(step, squash * stepY);
  let n = 0;
  let boundary = Infinity;
  for (let k = 0; k < sdims[2]; k++) {
    for (let j = 0; j < sdims[1]; j++) {
      for (let i = 0; i < sdims[0]; i++) {
        const c = ((start[2] + k * m) * ny + start[1] + j * my) * nx + start[0] + i * m;
        const d = solid[c] ? -Math.sqrt(toAir[c]) * h : Math.sqrt(toSolid[c]) * h - h;
        const stored = Math.min(d - margin, DISTANCE_HIGH);
        const byte = Math.max(0, Math.min(255, Math.floor((stored - DISTANCE_LOW) / DISTANCE_STEP)));
        data[n++] = byte;
        // The bottom face is left out: the solid is cut off there, deep underground.
        const onFace = i === 0 || k === 0 || i === sdims[0] - 1 || j === sdims[1] - 1 || k === sdims[2] - 1;
        if (onFace) boundary = Math.min(boundary, byte * DISTANCE_STEP + DISTANCE_LOW);
      }
    }
  }
  const origin = start.map((v, a) => min[a] + v * h);
  // `boundary` is the least distance stored on the faces of the box: anything outside the box
  // (beside or above it) is at least that far from the solid, plus its distance from the box.
  return { origin, dims: sdims, step, stepY, squash, data, boundary };
}

/**
 * A height map of the highest surface of some meshes, for a ground chunk.
 * @param {{positions: Float32Array, indices: Uint32Array}[]} meshes
 * @param {{x0: number, x1: number, z0: number, z1: number}} region
 * @param {number} step  Spacing in metres.
 * @returns {{origin: number[], dims: number[], step: number, data: Int16Array}}
 */
export function bakeHeightMap(meshes, region, step) {
  const nx = Math.ceil((region.x1 - region.x0) / step) + 1;
  const nz = Math.ceil((region.z1 - region.z0) / step) + 1;
  const heights = new Float32Array(nx * nz).fill(-Infinity);
  for (const mesh of meshes) {
    if (!mesh) continue;
    const p = mesh.positions;
    const idx = mesh.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3;
      const b = idx[t + 1] * 3;
      const c = idx[t + 2] * 3;
      const ax = (p[a] - region.x0) / step;
      const az = (p[a + 2] - region.z0) / step;
      const bx = (p[b] - region.x0) / step;
      const bz = (p[b + 2] - region.z0) / step;
      const cx = (p[c] - region.x0) / step;
      const cz = (p[c + 2] - region.z0) / step;
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-9) continue;
      const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 1e-6));
      const i1 = Math.min(nx - 1, Math.floor(Math.max(ax, bx, cx) + 1e-6));
      const j0 = Math.max(0, Math.ceil(Math.min(az, bz, cz) - 1e-6));
      const j1 = Math.min(nz - 1, Math.floor(Math.max(az, bz, cz) + 1e-6));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const l1 = ((bz - cz) * (i - cx) + (cx - bx) * (j - cz)) / det;
          const l2 = ((cz - az) * (i - cx) + (ax - cx) * (j - cz)) / det;
          const l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const y = l1 * p[a + 1] + l2 * p[b + 1] + l3 * p[c + 1];
          const at = j * nx + i;
          if (y > heights[at]) heights[at] = y;
        }
      }
    }
  }
  // A grid point that no triangle covered (none should, inside the region) takes its neighbours' height.
  for (let pass = 0; pass < 4; pass++) {
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        if (heights[j * nx + i] > -Infinity) continue;
        let best = -Infinity;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di;
          const jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii < nx && jj < nz) best = Math.max(best, heights[jj * nx + ii]);
        }
        heights[j * nx + i] = best;
      }
    }
  }
  const data = new Int16Array(nx * nz);
  for (let i = 0; i < data.length; i++) data[i] = Number.isFinite(heights[i]) ? Math.round(heights[i] / HEIGHT_STEP) : 0;
  return { origin: [region.x0, region.z0], dims: [nx, nz], step, data };
}
