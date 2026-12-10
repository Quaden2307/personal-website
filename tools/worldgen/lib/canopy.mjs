/**
 * Vegetation on a pillar.
 *
 * Trees and shrubs grow wherever the rock is flat enough to hold soil: the
 * tops, the ledges between beds, the talus skirt, and here and there a crack
 * in a wall. `findSites` picks those places from the rock mesh. `createCanopy`
 * turns them into one lumpy solid, which is meshed like the rock and drawn
 * with a foliage material. A broadleaf tree is one crown-shaped blob. A conifer
 * is a stack of blobs that narrows to a tip, so that its outline breaks the
 * skyline, and it is given a dark `hue` so that the material paints it darker
 * than the broadleaves around it.
 */
import { createNoise, clamp, hash3, lerp, smin, smoothstep } from "./noise.mjs";

/**
 * @typedef {object} Site
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} r      Crown radius in metres.
 * @property {number} ry     Crown half-height. For a conifer, the full height of the crown.
 * @property {0|1} kind      0 = broadleaf, 1 = conifer.
 * @property {number} hue    0..1, colour variation between trees.
 * @property {number} flat   How flat and well supported the spot is, 0..1.
 * @property {number} [lift] How far the crown is raised above its usual height, for trees that stand taller than their neighbours.
 * @property {boolean} [sheer] A shrub rooted in a crack of a sheer wall (not on a ledge, the ground or the skirt).
 * @property {number} [band] Where the shape says where its walls are green (`plantBand`): how far in that green the plant stands, 0..1.
 */

const RING = Array.from({ length: 8 }, (_, i) => [Math.cos((i / 8) * Math.PI * 2), Math.sin((i / 8) * Math.PI * 2)]);
/** Ground with at least this share of rock round it is broad (a summit, a wide shelf), not a narrow ledge. */
const BROAD = 0.75;
/** How much fuller a shrub grows in the middle of a band of green than on its own. */
const BAND_GROWTH = 1.35;
/** A spot with rock within WALL_OVER metres of the point OPEN_ABOVE metres over it is a ledge on a wall, not a top. */
const OPEN_ABOVE = 6;
const WALL_OVER = 3.6;

/**
 * @param {{positions: Float32Array, indices: Uint32Array}} mesh  The full-detail rock mesh.
 * @param {{sdf: Function, skirtTop: number, height: number, plantBand?: (x: number, y: number, z: number) => number, spec?: {treeScale?: number, wallPlants?: number, crackPlants?: number, forestScale?: number, topTrees?: number}}} pillar
 * @param {ReturnType<import("./rng.mjs").createRng>} rng
 * @param {number} noiseSeed
 * @returns {Site[]}
 */
export function findSites(mesh, pillar, rng, noiseSeed) {
  const { positions, indices } = mesh;
  const noise = createNoise(noiseSeed);
  const treeScale = pillar.spec?.treeScale ?? 1;
  const wallPlants = pillar.spec?.wallPlants ?? 1;
  // The share of the shrubs in cracks of the sheer walls that are kept (all, unless the shape says otherwise).
  // The gate's cliff is seen from a hundred metres or two by a walker, and there a shrub stuck to a sheer wall
  // reads as a dark scrap of paper; in the photos of it the green runs along the ledges, the walls bare between.
  const crackPlants = pillar.spec?.crackPlants ?? 1;
  const forestScale = pillar.spec?.forestScale ?? 1;
  // The trees on the rock's flat ground (its summit and the broader ledges) can be grown
  // larger than the shrubs on its walls: seen from across the valley, a tower in the photos
  // wears a cap of crowns and tiers of them down its sides, not a fringe of shrubs.
  const topTrees = pillar.spec?.topTrees ?? 1;
  /** @type {Site[]} */
  const candidates = [];

  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) continue;
    const area = len / 2;
    const up = ny / len;
    const yMid = (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3;
    if (yMid < -12) continue;

    // Flat ground gets trees; walls get the odd shrub rooted in a crack. The talus skirt is
    // forest all over, however steep.
    const skirt = yMid < pillar.skirtTop + 8;
    // On a shape with few wall plants (a bare head of rock), the steps down its walls are
    // ledges like any other, not ground: only the top is.
    const shelf = wallPlants < 1 && !skirt && yMid < pillar.height * 0.85;
    const ground = (up > 0.6 && !shelf) || (skirt && up > 0.3);
    // Off the flat ground the densities are upper limits: each candidate is then kept or
    // dropped by how well its spot suits a shrub (see below).
    let density;
    if (ground) density = 0.2;
    else if (up > 0.25) density = 0.26;
    else if (up > -0.1) density = 0.2;
    else continue;
    let count = area * density;
    count = Math.floor(count) + (rng() < count - Math.floor(count) ? 1 : 0);
    for (let n = 0; n < count; n++) {
      let s = rng();
      let w = rng();
      if (s + w > 1) {
        s = 1 - s;
        w = 1 - w;
      }
      const x = positions[a] + ux * s + vx * w;
      const y = positions[a + 1] + uy * s + vy * w;
      const z = positions[a + 2] + uz * s + vz * w;

      // A shape may say itself where its walls are green (the gate: in bands along its beds, as in the photo
      // of the real one), 0 to 1; -1 where it does not.
      const band = pillar.plantBand ? pillar.plantBand(x, y, z) : -1;
      if (!ground) {
        let suits;
        if (band >= 0) {
          suits = band * wallPlants;
        } else {
          // Shrubs on the walls gather where water does: in the clefts between columns, and
          // in patches that run down the wall. Between the patches the rock is bare.
          const out = 2.2 / len;
          const cleft = 1 - smoothstep(0.7, 1.9, pillar.sdf(x + nx * out, y + ny * out, z + nz * out));
          // Plants hang on the walls in long patches, as they do in the photos: whole strips of
          // a tower are green, the rock between them bare.
          const patch = smoothstep(-0.25, 0.3, noise.noise3(x / 14 + 5.1, y / 30, z / 14));
          suits = Math.min(1, 0.18 + 0.6 * cleft + 0.9 * patch) * (up > 0.25 ? 1 : 0.75) * wallPlants;
        }
        if (rng() > suits) continue;
      }

      // Support: how much ground there is around the spot, one stride out and a little down.
      let support = 0;
      for (const [dx, dz] of RING) if (pillar.sdf(x + dx * 3.4, y - 1.6 - (skirt ? 3 : 0), z + dz * 3.4) < 0) support++;
      support /= 8;
      const flat = clamp((up - 0.25) / 0.5, 0, 1) * support;
      // Where the shape says where the green is, a narrow ledge's trees keep to it too; broad ground keeps its
      // own, and so does the top of a column, however narrow: a ledge has its wall close over it, a top has not.
      if (band >= 0 && ground && !skirt && support < BROAD && pillar.sdf(x, y + OPEN_ABOVE, z) < WALL_OVER && rng() > band) continue;

      // Bare patches: tops are mostly covered, but not completely.
      const patch = noise.noise3(x / 21, y / 30, z / 21);
      // A shape with few wall plants has a barer top too.
      if (ground && patch < lerp(0.3, -0.5, wallPlants) && !skirt) continue;

      // Sizes: a forest is a mix of many middling crowns and a few big ones. On the rock the
      // trees are smaller, but in the photos a summit still reads as a mass: it carries a cap of
      // crowns. A ledge has a bush, a crack in the wall a shrub, kept small because a pass close
      // by shows a big one as a lump.
      let r;
      if (ground && skirt) r = lerp(1.6, 3.6, Math.pow(support, 1.3)) * lerp(0.6, 1.15, Math.pow(rng(), 0.7)) * forestScale;
      else if (ground) r = lerp(1.9, 4.4, Math.pow(support, 1.3)) * rng.range(0.75, 1.25) * treeScale * topTrees;
      else if (up > 0.25) r = rng.range(1.3, 2.8) * treeScale;
      else r = rng.range(1.0, 2.2) * treeScale;
      // In a band of green the shrubs grow fuller, and run together into one mass.
      if (band > 0 && !ground) r *= lerp(1, BAND_GROWTH, band);

      // Conifers: dark, pointed trees. They take the exposed rims of the tops, where they
      // stand against the sky, and grow in stands here and there through the forest.
      const exposed = ground && support > 0.3 && support < 0.85 && !skirt;
      const stand = ground && noise.noise3(x / 34 + 9.3, 4.4, z / 34) > 0.18;
      const kind = exposed && rng.chance(0.35) ? 1 : ground && rng.chance(stand ? 0.45 : 0.05) ? 1 : 0;
      if (kind === 1) {
        // The radius is that of the lowest branches; the crown is three to four times as tall.
        r *= rng.range(0.7, 1.0);
        candidates.push({ x, y, z, r, ry: r * rng.range(2.8, 3.8), lift: 0, kind, hue: rng() * 0.22, flat });
      } else {
        // One tree in five stands clear above its neighbours.
        const lift = ground ? r * (rng.chance(0.2) ? rng.range(0.5, 0.9) : rng.range(0, 0.3)) : 0;
        // On the rock the trees are hardy, dark-leaved kinds, and they stand in each other's
        // shade on the ledges: in the photos the plants on the pillars are a darker green than
        // the forest below.
        const hue = skirt ? 0.4 + rng() * 0.6 : 0.12 + rng() * 0.6;
        candidates.push({ x, y, z, r, ry: r * (ground ? rng.range(0.9, 1.25) : rng.range(0.85, 1.2)), lift, kind, hue, flat, sheer: !ground && up <= 0.25 && !skirt, ...(band >= 0 ? { band } : {}) });
      }
    }
  }

  // Thin out: shuffle, then keep a tree only if it is not crowded by one already kept.
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = candidates[i];
    candidates[i] = candidates[j];
    candidates[j] = tmp;
  }
  // Big trees first, so that small ones fill the gaps between them.
  candidates.sort((p, q) => q.r - p.r);
  const cellSize = 7;
  /** @type {Map<string, Site[]>} */
  const cells = new Map();
  /** @type {Site[]} */
  const kept = [];
  for (const site of candidates) {
    const ix = Math.floor(site.x / cellSize);
    const iy = Math.floor(site.y / cellSize);
    const iz = Math.floor(site.z / cellSize);
    let crowded = false;
    for (let dz = -1; dz <= 1 && !crowded; dz++) {
      for (let dy = -1; dy <= 1 && !crowded; dy++) {
        for (let dx = -1; dx <= 1 && !crowded; dx++) {
          const list = cells.get(`${ix + dx},${iy + dy},${iz + dz}`);
          if (!list) continue;
          for (const other of list) {
            const min = (site.r + other.r) * 0.56;
            const d2 = (site.x - other.x) ** 2 + (site.y - other.y) ** 2 + (site.z - other.z) ** 2;
            if (d2 < min * min) {
              crowded = true;
              break;
            }
          }
        }
      }
    }
    if (crowded) continue;
    kept.push(site);
    const key = `${ix},${iy},${iz}`;
    const list = cells.get(key);
    if (list) list.push(site);
    else cells.set(key, [site]);
  }
  // The shrubs on the sheer walls are thinned last, by a hash of where each stands rather than by the random
  // numbers above, so that every other plant stays just where it would be. One well inside a band of green is
  // part of its mass, not a scrap on bare rock, and stays.
  if (crackPlants < 1) return kept.filter((site) => !site.sheer || (site.band ?? 0) > 0.5 || hash3(Math.floor(site.x * 8), Math.floor(site.y * 8), Math.floor(site.z * 8), 7121) < crackPlants);
  return kept;
}

/**
 * The broadleaf canopy as one solid: a crown blob per tree, a few smaller
 * blobs bulging out of the bigger crowns, all slightly melted together.
 *
 * @param {Site[]} sites
 * @param {number} noiseSeed
 * @param {ReturnType<import("./rng.mjs").createRng>} rng
 */
export function createCanopy(sites, noiseSeed, rng) {
  const noise = createNoise(noiseSeed);
  /** Blobs as flat arrays: centre, inverse radii, and the tree they belong to. */
  const blobs = [];
  sites.forEach((site, treeIndex) => {
    if (site.kind === 1) {
      // A conifer: a stack of blobs that shrink toward the tip, a little off the plumb line.
      const tiers = 4;
      const leanX = rng.range(-0.06, 0.06);
      const leanZ = rng.range(-0.06, 0.06);
      for (let i = 0; i < tiers; i++) {
        const t = i / (tiers - 1);
        const rr = site.r * lerp(1, 0.3, Math.pow(t, 0.8));
        const up = site.ry * (0.16 + 0.76 * t);
        blobs.push({ x: site.x + leanX * up, y: site.y + up, z: site.z + leanZ * up, rx: rr, ry: Math.max(rr, site.ry * 0.2), tree: treeIndex });
      }
      return;
    }
    // Some crowns stand a little higher than their neighbours, on a longer trunk.
    const cy = site.y + site.ry * 0.9 + (site.lift ?? 0);
    blobs.push({ x: site.x, y: cy, z: site.z, rx: site.r, ry: site.ry, tree: treeIndex });
    if (site.r > 2.6) {
      // Boughs: sub-crowns that give a big tree its cauliflower outline.
      const n = Math.round(lerp(3, 7, clamp((site.r - 2.6) / 3, 0, 1)));
      for (let i = 0; i < n; i++) {
        const a = rng() * Math.PI * 2;
        const e = rng.range(-0.25, 0.75);
        const dist = site.r * rng.range(0.5, 0.78);
        const rr = site.r * rng.range(0.42, 0.62);
        blobs.push({
          x: site.x + Math.cos(a) * Math.cos(e) * dist,
          y: cy + Math.sin(e) * dist * (site.ry / site.r),
          z: site.z + Math.sin(a) * Math.cos(e) * dist,
          rx: rr,
          ry: rr * 0.85,
          tree: treeIndex,
        });
      }
    }
  });

  const count = blobs.length;
  const bx = new Float32Array(count);
  const by = new Float32Array(count);
  const bz = new Float32Array(count);
  const brx = new Float32Array(count);
  const bry = new Float32Array(count);
  const btree = new Int32Array(count);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  blobs.forEach((blob, i) => {
    bx[i] = blob.x;
    by[i] = blob.y;
    bz[i] = blob.z;
    brx[i] = blob.rx;
    bry[i] = blob.ry;
    btree[i] = blob.tree;
    min[0] = Math.min(min[0], blob.x - blob.rx);
    min[1] = Math.min(min[1], blob.y - blob.ry);
    min[2] = Math.min(min[2], blob.z - blob.rx);
    max[0] = Math.max(max[0], blob.x + blob.rx);
    max[1] = Math.max(max[1], blob.y + blob.ry);
    max[2] = Math.max(max[2], blob.z + blob.rx);
  });
  const MARGIN = 3;
  for (let a = 0; a < 3; a++) {
    min[a] -= MARGIN;
    max[a] += MARGIN;
  }

  // A coarse grid of which blobs can matter where.
  const cell = 6;
  const gx = Math.max(1, Math.ceil((max[0] - min[0]) / cell));
  const gy = Math.max(1, Math.ceil((max[1] - min[1]) / cell));
  const gz = Math.max(1, Math.ceil((max[2] - min[2]) / cell));
  const reach = 2.2; // smoothing plus displacement
  const lists = Array.from({ length: gx * gy * gz }, () => /** @type {number[]} */ ([]));
  for (let i = 0; i < count; i++) {
    const x0 = clamp(Math.floor((bx[i] - brx[i] - reach - min[0]) / cell), 0, gx - 1);
    const x1 = clamp(Math.floor((bx[i] + brx[i] + reach - min[0]) / cell), 0, gx - 1);
    const y0 = clamp(Math.floor((by[i] - bry[i] - reach - min[1]) / cell), 0, gy - 1);
    const y1 = clamp(Math.floor((by[i] + bry[i] + reach - min[1]) / cell), 0, gy - 1);
    const z0 = clamp(Math.floor((bz[i] - brx[i] - reach - min[2]) / cell), 0, gz - 1);
    const z1 = clamp(Math.floor((bz[i] + brx[i] + reach - min[2]) / cell), 0, gz - 1);
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) lists[(z * gy + y) * gx + x].push(i);
  }

  const FAR = 3;
  /** Distance to the canopy, and (through `nearest`) which tree is closest. */
  let nearestTree = -1;
  /** The crowns as smooth shapes, without the leafy lumps: what the light on a crown as a whole follows. */
  function smoothSdf(x, y, z) {
    if (x < min[0] || y < min[1] || z < min[2] || x >= max[0] || y >= max[1] || z >= max[2]) {
      nearestTree = -1;
      return FAR;
    }
    const list = lists[(Math.floor((z - min[2]) / cell) * gy + Math.floor((y - min[1]) / cell)) * gx + Math.floor((x - min[0]) / cell)];
    if (list.length === 0) {
      nearestTree = -1;
      return FAR;
    }
    let d = FAR;
    let best = FAR;
    nearestTree = -1;
    for (let n = 0; n < list.length; n++) {
      const i = list[n];
      const dx = (x - bx[i]) / brx[i];
      const dy = (y - by[i]) / bry[i];
      const dz = (z - bz[i]) / brx[i];
      const k0 = Math.sqrt(dx * dx + dy * dy + dz * dz);
      // Distance to an ellipsoid, exact enough near its surface.
      const di = (k0 - 1) * Math.min(brx[i], bry[i]);
      if (di < best) {
        best = di;
        nearestTree = btree[i];
      }
      d = smin(d, di, 0.55);
    }
    return d;
  }
  function sdf(x, y, z) {
    const d = smoothSdf(x, y, z);
    if (d > 2.4) return d;
    // Leafy lumps.
    return d + 0.5 * noise.fbm3(x / 2.7, y / 2.7, z / 2.7, 2) + 0.22 * noise.noise3(x / 1.15 + 9.1, y / 1.15, z / 1.15);
  }

  return {
    sdf,
    smoothSdf,
    /** The tree whose crown is closest to the last point passed to sdf(), or -1. */
    lastNearestTree: () => nearestTree,
    bounds: { min, max },
    blobCount: count,
  };
}
