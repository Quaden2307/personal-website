/**
 * Turns a world's shape (shape.mjs here, or the volcano's) into what is drawn: a square of land at a time, each meshed
 * from samples of the shape, thinned to a few levels of detail, and given the light of its place (how much open sky each
 * point sees, and how much light comes to it off the walls across from it, or off what glows).
 */
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { rngFor } from "../lib/rng.mjs";
import { orientOutward, surfaceNets } from "../lib/mesher.mjs";
import { clamp, smoothstep } from "../lib/noise.mjs";

/** Toward a light: degrees clockwise from north, and up. */
export function toward({ azimuth, elevation }) {
  const a = (azimuth * Math.PI) / 180;
  const e = (elevation * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

/** Nothing is drawn below this, nor is there any rock above the top, metres. */
const LOW = -14;
const HIGH = 700;

/** Samples the shape over a square of land, a row of samples to spare before it: how many across and up, and the values, by height within x within z. */
function sample(canyon, { x, z, size }, h, hy) {
  const n = Math.round(size / h) + 2;
  const ny = Math.ceil((HIGH - LOW) / hy) + 1;
  const values = new Float32Array(n * ny * n);
  const line = new Float32Array(ny);
  const STRIDE = 4;
  for (let k = 0; k < n; k++)
    for (let i = 0; i < n; i++) {
      const c = canyon.column(x + (i - 1) * h, z + (k - 1) * h);
      // Every fourth height first; those between only where the surface can be near.
      for (let j = 0; j < ny; j += STRIDE) line[j] = canyon.at(c, LOW + j * hy);
      for (let j = 0; j < ny; j += STRIDE) {
        const a = line[j];
        const b = j + STRIDE < ny ? line[j + STRIDE] : a;
        const far = a < 0 === b < 0 && Math.min(Math.abs(a), Math.abs(b)) > 34;
        for (let m = 1; m < STRIDE && j + m < ny; m++) line[j + m] = far ? a : canyon.at(c, LOW + (j + m) * hy);
      }
      line[0] = -1;
      for (let j = 0; j < ny; j++) values[k * n * ny + j * n + i] = line[j];
    }
  return { n, ny, values };
}

/** Of a square's samples in the rock, those of pieces that do not reach the ground within it, piece by piece, each sample as its place in the whole lattice (LATTICE). */
export function afloat(canyon, square, h, hy) {
  const { n, ny, values } = sample(canyon, square, h, hy);
  const met = new Uint8Array(values.length);
  const steps = [1, -1, n, -n, n * ny, -n * ny];
  const list = new Int32Array(values.length);
  /** Everything joined to a sample, marked as met. */
  const piece = (from) => {
    let count = 1;
    list[0] = from;
    met[from] = 1;
    for (let at = 0; at < count; at++) {
      const v = list[at];
      const i = v % n, j = Math.floor(v / n) % ny, k = Math.floor(v / (n * ny));
      const inside = [i < n - 1, i > 0, j < ny - 1, j > 0, k < n - 1, k > 0];
      for (let s = 0; s < 6; s++) {
        const to = v + steps[s];
        if (!inside[s] || met[to] || values[to] >= 0) continue;
        met[to] = 1;
        list[count++] = to;
      }
    }
    return list.subarray(0, count);
  };
  // The lowest samples are all rock.
  piece(0);
  const [i0, k0] = [Math.round(square.x / h) - 1, Math.round(square.z / h) - 1];
  const pieces = [];
  for (let v = 0; v < values.length; v++) {
    if (met[v] || values[v] >= 0) continue;
    pieces.push(Array.from(piece(v), (at) => LATTICE.key(i0 + (at % n), Math.floor(at / n) % ny, k0 + Math.floor(at / (n * ny)))));
  }
  return pieces;
}

/** The pieces that hang on nothing in the whole land, of those `afloat` found in each of its squares, 400 m a side. */
export function looseOf(found, h) {
  // Squares share the samples along their edges: a piece that is part of the ground in the next square stays, and so does what it holds up.
  const across = Math.round(400 / h);
  const loose = new Map();
  found.forEach((pieces) => pieces.forEach((keys) => keys.forEach((key) => loose.set(key, (loose.get(key) ?? 0) + 1))));
  /** In how many squares a sample is: those at an edge and the row to spare are in two, or four. */
  const shares = (key) => {
    const i = (Math.floor(key / 1024) % 4096) - 2048, k = Math.floor(key / 4194304) - 2048;
    const own = (v) => 1 + (((v % across) + across) % across === 0 || (((v + 1) % across) + across) % across === 0 ? 1 : 0);
    const edge = 2400 / h;
    const inner = (v) => (v <= -edge || v >= edge - 1 ? 1 : own(v));
    return inner(i) * inner(k);
  };
  let pieces = found.flat();
  for (let was = -1; was !== pieces.length; ) {
    was = pieces.length;
    pieces = pieces.filter((keys) => {
      const held = keys.some((key) => loose.get(key) < shares(key));
      if (held) keys.forEach((key) => loose.set(key, loose.get(key) - 1));
      return !held;
    });
  }
  return pieces;
}

/** One number for a place in the lattice the land flown over is sampled on, counted from the middle and from LOW up. */
export const LATTICE = { low: LOW, key: (i, j, k) => ((k + 2048) * 4096 + i + 2048) * 1024 + j };

/** Meshes a square of land. Neighbouring squares meet exactly. */
export function meshSquare(canyon, square, h, hy) {
  const { n, ny, values } = sample(canyon, square, h, hy);
  const { x, z } = square;
  const { positions, indices } = surfaceNets({ values, dims: [n, ny, n], origin: [0, 0, 0], h: 1 });
  for (let v = 0; v < positions.length; v += 3) {
    positions[v] = x + (positions[v] - 1) * h;
    positions[v + 1] = LOW + positions[v + 1] * hy;
    positions[v + 2] = z + (positions[v + 2] - 1) * h;
  }
  const normals = slopes(canyon, positions, Math.max(1.3, h * 0.4));
  orientOutward(positions, indices, normals);
  return { positions, normals, indices };
}

function slopes(canyon, positions, e) {
  const normals = new Float32Array(positions.length);
  for (let v = 0; v < positions.length; v += 3) {
    const [x, y, z] = [positions[v], positions[v + 1], positions[v + 2]];
    const middle = canyon.column(x, z);
    const gx = canyon.at(canyon.column(x + e, z), y) - canyon.at(canyon.column(x - e, z), y);
    const gz = canyon.at(canyon.column(x, z + e), y) - canyon.at(canyon.column(x, z - e), y);
    const gy = canyon.at(middle, y + e) - canyon.at(middle, y - e);
    const length = Math.hypot(gx, gy, gz) || 1;
    normals[v] = gx / length;
    normals[v + 1] = gy / length;
    normals[v + 2] = gz / length;
  }
  return normals;
}

/** Keeps the triangles given and only the points they use, in the order they use them. */
function pack(mesh, indices) {
  const to = new Int32Array(mesh.positions.length / 3).fill(-1);
  const from = [];
  const out = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (to[v] < 0) {
      to[v] = from.length;
      from.push(v);
    }
    out[i] = to[v];
  }
  const positions = new Float32Array(from.length * 3);
  const normals = new Float32Array(from.length * 3);
  from.forEach((v, i) => {
    positions.set(mesh.positions.subarray(v * 3, v * 3 + 3), i * 3);
    normals.set(mesh.normals.subarray(v * 3, v * 3 + 3), i * 3);
  });
  return { positions, normals, indices: out };
}

/** The same surface to within `error` metres, in as few triangles as that takes; bends in its shading count too. */
export async function thin(mesh, error) {
  await MeshoptSimplifier.ready;
  // The simplifier measures places as shares of the mesh's extent but takes these as they are: so a shading that turns
  // by about half a radian counts as much as a surface moved by the whole error.
  let extent = 0;
  for (let a = 0; a < 3; a++) {
    let [low, high] = [Infinity, -Infinity];
    for (let v = a; v < mesh.positions.length; v += 3) {
      low = Math.min(low, mesh.positions[v]);
      high = Math.max(high, mesh.positions[v]);
    }
    extent = Math.max(extent, high - low);
  }
  const weight = (error * 1.15) / extent;
  const [indices] = MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3, mesh.normals, 3, [weight, weight, weight], null, 0, error, ["ErrorAbsolute"]);
  return pack(mesh, indices);
}

/** A band of rock hung from the edge of a square, turned in under the surface, that hides the crack where the next square is drawn in other detail. */
export function skirt(mesh, depth) {
  const count = mesh.positions.length / 3;
  const edges = new Map();
  const { indices } = mesh;
  for (let t = 0; t < indices.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = indices[t + e];
      const b = indices[t + ((e + 1) % 3)];
      if (!edges.delete(b * count + a)) edges.set(a * count + b, [a, b]);
    }
  const copy = new Map();
  const positions = [];
  const from = [];
  const hung = (v) => {
    let own = copy.get(v);
    if (own === undefined) {
      copy.set(v, (own = count + from.length));
      from.push(v);
      for (let a = 0; a < 3; a++) positions.push(mesh.positions[v * 3 + a] - mesh.normals[v * 3 + a] * depth);
    }
    return own;
  };
  const extra = [];
  for (const [a, b] of edges.values()) extra.push(b, a, hung(a), b, hung(a), hung(b));
  const grow = (list, items, more) => {
    const all = new list.constructor(list.length + more.length);
    all.set(list);
    all.set(more, list.length);
    return all;
  };
  return {
    positions: grow(mesh.positions, 3, positions),
    normals: grow(mesh.normals, 3, from.flatMap((v) => [...mesh.normals.subarray(v * 3, v * 3 + 3)])),
    masks: grow(mesh.masks, 4, from.flatMap((v) => [...mesh.masks.subarray(v * 4, v * 4 + 4)])),
    indices: grow(indices, 3, extra),
  };
}

const AROUND = 16;
const OUT = [5, 12, 24, 42, 68, 105, 155, 225, 320, 450, 640, 900];

/** The light of each point: open sky, sunlight back off the walls (or, where a world glows by itself, the light of that), how hollow the place is, and how far it is from level. Bytes. */
export function light(canyon, mesh, land) {
  const { toLight } = canyon;
  const count = mesh.positions.length / 3;
  const masks = new Uint8Array(count * 4);
  for (let v = 0; v < count; v++) {
    const [x, y, z] = mesh.positions.subarray(v * 3, v * 3 + 3);
    const [nx, ny, nz] = mesh.normals.subarray(v * 3, v * 3 + 3);
    let sky = 0;
    let bounce = 0;
    let most = 0;
    // Where a roof ends the sky comes in at one step. A world may have it eased over some metres along the surface (soft).
    const level = Math.hypot(nx, nz) || 1;
    for (const along of canyon.soft ?? [0]) for (let a = 0; a < AROUND; a++) {
      const angle = ((a + 0.5) / AROUND) * 2 * Math.PI;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      let horizon = 0;
      let lit = 0;
      const faces = dx * nx + dz * nz;
      for (const out of OUT) {
        const px = x + nx * 2 + dx * out - (nz / level) * along;
        const pz = z + nz * 2 + dz * out + (nx / level) * along;
        const rise = (land.height(px, pz) - y - 1) / out;
        if (rise > horizon) {
          // What comes into view here stands over what was in view before: does the sun reach it?
          const share = Math.atan(rise) - Math.atan(horizon);
          const middle = y + 1 + out * (rise + horizon) * 0.5;
          lit += share * smoothstep(-12, 12, middle - land.shade(px, pz)) * Math.max(0, -(dx * toLight[0] + dz * toLight[2]) * 0.6 + 0.4 * -1 + 1);
          horizon = rise;
        }
      }
      // Of the quarter of sky on this side, by how squarely the surface faces it.
      const rim = Math.atan(horizon);
      const facing = (up) => Math.max(0, faces * Math.cos(up) + ny * Math.sin(up));
      for (let s = 0; s < 4; s++) {
        const up = ((s + 0.5) / 4) * (Math.PI / 2);
        const f = facing(up) * Math.cos(up);
        most += f;
        if (up > rim) sky += f;
      }
      bounce += lit * Math.max(0, faces * 0.8 + 0.2);
    }
    const c = canyon.column(x + nx * 5, z + nz * 5);
    const open = canyon.at(c, y + ny * 5);
    masks[v * 4] = Math.round(255 * clamp(most > 0 ? sky / most : 1, 0, 1));
    masks[v * 4 + 1] = Math.round(255 * clamp(canyon.glow ? canyon.glow([x, y, z], [nx, ny, nz], land) : bounce / 5, 0, 1));
    masks[v * 4 + 2] = Math.round(255 * clamp(0.5 + (open - 5) / 16, 0, 1));
    masks[v * 4 + 3] = 255;
  }
  return masks;
}

/** What grows and lies on a square of land: a list of x, y, z, size, kind (numbered as THINGS in sim/worlds/canyon/data.ts). */
export function scatter(canyon, mesh, seed, key) {
  const random = rngFor(seed, `canyon/plants/${key}`);
  const out = [];
  const { positions: p, normals: n, indices } = mesh;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const twice = Math.hypot(cx, cy, cz);
    const level = cy / (twice || 1);
    if (level < 0.62) continue;
    const mx = (p[a] + p[b] + p[c]) / 3, my = (p[a + 1] + p[b + 1] + p[c + 1]) / 3, mz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
    // So many of each kind to a hectare.
    const wants = canyon.grows(mx, my, mz, level);
    if (!wants) continue;
    for (let kind = 0; kind < 4; kind++) {
      let count = (wants[kind] * twice * 0.5) / 10000;
      for (count += random(); count >= 1; count--) {
        let r = random(), s = random();
        if (r + s > 1) [r, s] = [1 - r, 1 - s];
        const size = canyon.sizes(random)[kind];
        out.push(p[a] + ux * r + vx * s, p[a + 1] + uy * r + vy * s, p[a + 2] + uz * r + vz * s, size, kind);
      }
    }
  }
  return out;
}
