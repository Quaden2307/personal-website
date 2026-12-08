/**
 * Turns a signed distance function into a triangle mesh.
 *
 * The function is sampled on a regular grid and meshed with surface nets: one
 * vertex in every grid cell the surface passes through, placed at the average
 * of the surface crossings on the cell's edges, and one quad for every grid
 * edge that crosses the surface. Unlike a height map this handles overhangs
 * and ledges, and the triangles come out evenly shaped.
 */

/**
 * @typedef {object} Grid
 * @property {Float32Array} values
 * @property {[number, number, number]} dims     Samples along x, y, z.
 * @property {[number, number, number]} origin   Position of sample (0, 0, 0).
 * @property {number} h                          Spacing between samples.
 */

/**
 * @param {(x: number, y: number, z: number) => number} sdf
 * @param {{min: number[], max: number[]}} bounds
 * @param {number} h
 * @returns {Grid}
 */
export function sampleGrid(sdf, bounds, h) {
  const nx = Math.ceil((bounds.max[0] - bounds.min[0]) / h) + 1;
  const ny = Math.ceil((bounds.max[1] - bounds.min[1]) / h) + 1;
  const nz = Math.ceil((bounds.max[2] - bounds.min[2]) / h) + 1;
  const values = new Float32Array(nx * ny * nz);
  const [ox, oy, oz] = bounds.min;
  let n = 0;
  for (let k = 0; k < nz; k++) {
    const z = oz + k * h;
    for (let j = 0; j < ny; j++) {
      const y = oy + j * h;
      for (let i = 0; i < nx; i++) {
        values[n++] = sdf(ox + i * h, y, z);
      }
    }
  }
  return { values, dims: [nx, ny, nz], origin: [ox, oy, oz], h };
}

/**
 * Empties the separate parts of the solid in a grid that are smaller than `minSize` metres across:
 * each group of samples inside the solid that touch one another, other than the largest, is made
 * air. The mesh made from the grid and the collision data baked from it then agree that the part
 * is not there.
 * @param {Grid} grid
 * @param {number} minSize
 * @returns {number} How many parts were emptied.
 */
export function dropLooseParts(grid, minSize) {
  const { values, dims, h } = grid;
  const [nx, ny, nz] = dims;
  const steps = [1, -1, nx, -nx, nx * ny, -nx * ny];
  // 0 for a sample not yet reached, else the number of its part, from 1.
  const part = new Int32Array(values.length);
  const queue = new Int32Array(values.length);
  const parts = [];
  for (let start = 0; start < values.length; start++) {
    if (values[start] >= 0 || part[start] !== 0) continue;
    const id = parts.length + 1;
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    part[start] = id;
    while (head < tail) {
      const n = queue[head++];
      const i = n % nx;
      const j = Math.floor(n / nx) % ny;
      const k = Math.floor(n / (nx * ny));
      if (i < box[0]) box[0] = i;
      if (j < box[1]) box[1] = j;
      if (k < box[2]) box[2] = k;
      if (i > box[3]) box[3] = i;
      if (j > box[4]) box[4] = j;
      if (k > box[5]) box[5] = k;
      for (let s = 0; s < 6; s++) {
        // Not across the grid's faces: a step along x must stay in its row, and so on.
        if ((s === 0 && i === nx - 1) || (s === 1 && i === 0) || (s === 2 && j === ny - 1) || (s === 3 && j === 0) || (s === 4 && k === nz - 1) || (s === 5 && k === 0)) continue;
        const m = n + steps[s];
        if (values[m] < 0 && part[m] === 0) {
          part[m] = id;
          queue[tail++] = m;
        }
      }
    }
    parts.push({ count: tail, size: h * Math.hypot(box[3] - box[0] + 1, box[4] - box[1] + 1, box[5] - box[2] + 1) });
  }
  let largest = 0;
  for (let p = 1; p < parts.length; p++) if (parts[p].count > parts[largest].count) largest = p;
  const drop = parts.map((p, index) => index !== largest && p.size < minSize);
  for (let n = 0; n < values.length; n++) {
    if (part[n] !== 0 && drop[part[n] - 1]) values[n] = Math.max(-values[n], 0.05 * h);
  }
  return drop.filter(Boolean).length;
}

/**
 * Surface nets.
 * @param {Grid} grid
 * @returns {{positions: Float32Array, indices: Uint32Array}}
 */
export function surfaceNets(grid) {
  const { values, dims, origin, h } = grid;
  const [nx, ny, nz] = dims;
  const sx = 1;
  const sy = nx;
  const sz = nx * ny;
  const cellVertex = new Int32Array(nx * ny * nz).fill(-1);

  let positions = new Float32Array(1 << 16);
  let vCount = 0;
  const corner = new Float32Array(8);

  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      let base = k * sz + j * sy;
      for (let i = 0; i < nx - 1; i++, base++) {
        const v0 = values[base];
        const v1 = values[base + sx];
        const v2 = values[base + sy];
        const v3 = values[base + sy + sx];
        const v4 = values[base + sz];
        const v5 = values[base + sz + sx];
        const v6 = values[base + sz + sy];
        const v7 = values[base + sz + sy + sx];
        const mask =
          (v0 < 0 ? 1 : 0) | (v1 < 0 ? 2 : 0) | (v2 < 0 ? 4 : 0) | (v3 < 0 ? 8 : 0) | (v4 < 0 ? 16 : 0) | (v5 < 0 ? 32 : 0) | (v6 < 0 ? 64 : 0) | (v7 < 0 ? 128 : 0);
        if (mask === 0 || mask === 255) continue;

        corner[0] = v0;
        corner[1] = v1;
        corner[2] = v2;
        corner[3] = v3;
        corner[4] = v4;
        corner[5] = v5;
        corner[6] = v6;
        corner[7] = v7;
        let px = 0;
        let py = 0;
        let pz = 0;
        let crossings = 0;
        // The 12 edges of the cell, as pairs of corner indices (bit 0 = x, bit 1 = y, bit 2 = z).
        for (let e = 0; e < 12; e++) {
          const a = EDGE_A[e];
          const b = EDGE_B[e];
          const va = corner[a];
          const vb = corner[b];
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          px += (a & 1) + ((b & 1) - (a & 1)) * t;
          py += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          pz += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t;
          crossings++;
        }
        const inv = 1 / crossings;
        if (vCount * 3 + 3 > positions.length) {
          const bigger = new Float32Array(positions.length * 2);
          bigger.set(positions);
          positions = bigger;
        }
        positions[vCount * 3] = origin[0] + (i + px * inv) * h;
        positions[vCount * 3 + 1] = origin[1] + (j + py * inv) * h;
        positions[vCount * 3 + 2] = origin[2] + (k + pz * inv) * h;
        cellVertex[base] = vCount++;
      }
    }
  }

  let indices = new Uint32Array(1 << 17);
  let iCount = 0;
  const pushQuad = (a, b, c, d, flip) => {
    if (iCount + 6 > indices.length) {
      const bigger = new Uint32Array(indices.length * 2);
      bigger.set(indices);
      indices = bigger;
    }
    // Split along the shorter diagonal.
    const ac = dist2(positions, a, c);
    const bd = dist2(positions, b, d);
    if (ac <= bd) {
      if (flip) {
        indices[iCount++] = a; indices[iCount++] = c; indices[iCount++] = b;
        indices[iCount++] = a; indices[iCount++] = d; indices[iCount++] = c;
      } else {
        indices[iCount++] = a; indices[iCount++] = b; indices[iCount++] = c;
        indices[iCount++] = a; indices[iCount++] = c; indices[iCount++] = d;
      }
    } else if (flip) {
      indices[iCount++] = b; indices[iCount++] = a; indices[iCount++] = d;
      indices[iCount++] = b; indices[iCount++] = d; indices[iCount++] = c;
    } else {
      indices[iCount++] = b; indices[iCount++] = d; indices[iCount++] = a;
      indices[iCount++] = b; indices[iCount++] = c; indices[iCount++] = d;
    }
  };

  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      let base = k * sz + j * sy + 1;
      for (let i = 1; i < nx - 1; i++, base++) {
        const v = values[base];
        const inside = v < 0;
        // Edge along +x: shared by the four cells around it in y and z.
        if (inside !== values[base + sx] < 0) {
          const a = cellVertex[base - sy - sz];
          const b = cellVertex[base - sz];
          const c = cellVertex[base];
          const d = cellVertex[base - sy];
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) pushQuad(a, b, c, d, !inside);
        }
        // Edge along +y.
        if (inside !== values[base + sy] < 0) {
          const a = cellVertex[base - sx - sz];
          const b = cellVertex[base - sx];
          const c = cellVertex[base];
          const d = cellVertex[base - sz];
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) pushQuad(a, b, c, d, !inside);
        }
        // Edge along +z.
        if (inside !== values[base + sz] < 0) {
          const a = cellVertex[base - sx - sy];
          const b = cellVertex[base - sy];
          const c = cellVertex[base];
          const d = cellVertex[base - sx];
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) pushQuad(a, b, c, d, !inside);
        }
      }
    }
  }

  return { positions: positions.slice(0, vCount * 3), indices: indices.slice(0, iCount) };
}

const EDGE_A = new Uint8Array([0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3]);
const EDGE_B = new Uint8Array([1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7]);

function dist2(p, a, b) {
  const dx = p[a * 3] - p[b * 3];
  const dy = p[a * 3 + 1] - p[b * 3 + 1];
  const dz = p[a * 3 + 2] - p[b * 3 + 2];
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Unit normals from the gradient of the distance function.
 * @param {(x: number, y: number, z: number) => number} sdf
 * @param {Float32Array} positions
 * @param {number} eps
 */
export function sdfNormals(sdf, positions, eps) {
  const n = positions.length / 3;
  const normals = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    let gx = sdf(x + eps, y, z) - sdf(x - eps, y, z);
    let gy = sdf(x, y + eps, z) - sdf(x, y - eps, z);
    let gz = sdf(x, y, z + eps) - sdf(x, y, z - eps);
    const len = Math.hypot(gx, gy, gz) || 1;
    normals[i * 3] = gx / len;
    normals[i * 3 + 1] = gy / len;
    normals[i * 3 + 2] = gz / len;
  }
  return normals;
}

/**
 * Makes triangles face outward, away from the solid. Returns true if it had to flip them.
 */
export function orientOutward(positions, indices, normals) {
  let agree = 0;
  const step = Math.max(1, Math.floor(indices.length / 3 / 2000));
  for (let t = 0; t < indices.length / 3; t += step) {
    const a = indices[t * 3];
    const b = indices[t * 3 + 1];
    const c = indices[t * 3 + 2];
    const ux = positions[b * 3] - positions[a * 3];
    const uy = positions[b * 3 + 1] - positions[a * 3 + 1];
    const uz = positions[b * 3 + 2] - positions[a * 3 + 2];
    const vx = positions[c * 3] - positions[a * 3];
    const vy = positions[c * 3 + 1] - positions[a * 3 + 1];
    const vz = positions[c * 3 + 2] - positions[a * 3 + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    agree += nx * normals[a * 3] + ny * normals[a * 3 + 1] + nz * normals[a * 3 + 2] > 0 ? 1 : -1;
  }
  if (agree >= 0) return false;
  for (let t = 0; t < indices.length; t += 3) {
    const tmp = indices[t + 1];
    indices[t + 1] = indices[t + 2];
    indices[t + 2] = tmp;
  }
  return true;
}

/**
 * Ambient occlusion from the distance function: how enclosed each vertex is.
 * Looks along the normal at growing distances and compares the open space
 * found with the open space a flat wall would have. 1 = open, 0 = buried.
 */
export function sdfOcclusion(sdf, positions, normals, distances = [0.8, 1.8, 4, 9, 18]) {
  const n = positions.length / 3;
  const ao = new Float32Array(n);
  let weightSum = 0;
  const weights = distances.map((_, i) => {
    const w = 1 / (1 + i * 0.55);
    weightSum += w;
    return w;
  });
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const nx = normals[i * 3];
    const ny = normals[i * 3 + 1];
    const nz = normals[i * 3 + 2];
    let occ = 0;
    for (let s = 0; s < distances.length; s++) {
      const dist = distances[s];
      const d = sdf(x + nx * dist, y + ny * dist, z + nz * dist);
      occ += weights[s] * Math.min(Math.max(1 - d / dist, 0), 1);
    }
    ao[i] = 1 - occ / weightSum;
  }
  return ao;
}

/**
 * How much of the sky a vertex can see: a few rays into the upper hemisphere,
 * marched through the distance function. 1 = open sky, 0 = none.
 */
export function skyVisibility(sdf, positions, normals, maxDist = 60) {
  const n = positions.length / 3;
  const vis = new Float32Array(n);
  const dirs = [];
  // One ray straight up and two rings of tilted rays.
  dirs.push([0, 1, 0]);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    dirs.push([Math.cos(a) * 0.62, 0.78, Math.sin(a) * 0.62]);
  }
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * Math.PI * 2;
    dirs.push([Math.cos(a) * 0.93, 0.36, Math.sin(a) * 0.93]);
  }
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3] + normals[i * 3] * 0.6;
    const y = positions[i * 3 + 1] + normals[i * 3 + 1] * 0.6;
    const z = positions[i * 3 + 2] + normals[i * 3 + 2] * 0.6;
    let sum = 0;
    let wsum = 0;
    for (const dir of dirs) {
      // Rays below the surface's own horizon count as blocked.
      const cos = dir[0] * normals[i * 3] + dir[1] * normals[i * 3 + 1] + dir[2] * normals[i * 3 + 2];
      const w = dir[1] + 0.2;
      wsum += w;
      if (cos <= 0.05) continue;
      let t = 0.5;
      let open = 1;
      for (let s = 0; s < 14 && t < maxDist; s++) {
        const d = sdf(x + dir[0] * t, y + dir[1] * t, z + dir[2] * t);
        if (d < 0.05) {
          open = 0;
          break;
        }
        // Soft edge: grazing past rock dims the ray a little.
        open = Math.min(open, (d * 6) / t + 0.2);
        t += Math.max(d * 0.9, 0.6);
      }
      sum += w * Math.min(open, 1) * Math.min(cos * 2.5, 1);
    }
    vis[i] = sum / wsum;
  }
  return vis;
}
