/**
 * Builds everything for one pillar shape: the rock and canopy meshes at each
 * detail level, with lighting data baked into the vertices, and the list of
 * tree sites.
 *
 * Vertex colours (COLOR_0), 0..255:
 *   rock    R ambient occlusion   G sky visibility   B vegetation cover   A unused (255)
 *   canopy  R ambient occlusion   G sky visibility   B per-tree hue       A unused (255)
 */
import { createCanopy, findSites } from "./canopy.mjs";
import { SQUASHES, bakeDistanceGrid, bakeHeightMap } from "./collision.mjs";
import { dropSmallParts, simplifyMesh } from "./lod.mjs";
import { dropLooseParts, orientOutward, sampleGrid, sdfNormals, sdfOcclusion, skyVisibility, surfaceNets } from "./mesher.mjs";
import { clamp, smoothstep } from "./noise.mjs";
import { createPillar } from "./pillar.mjs";
import { createRng, hashString, mix32 } from "./rng.mjs";

/**
 * @typedef {object} ShapeOptions
 * @property {number} voxel         Grid spacing for the rock, metres.
 * @property {number} canopyVoxel   Grid spacing for the canopy, metres.
 * @property {{error: number, maxTriangles: number}[]} rockLods
 * @property {{error: number, maxTriangles: number}[]} canopyLods
 */

/**
 * @param {import("./pillar.mjs").PillarSpec} spec
 * @param {number} seed
 * @param {ShapeOptions} options
 */
export async function buildShape(spec, seed, options) {
  return buildSolid(createPillar(spec, seed), spec, seed, options);
}

/**
 * The same, for any solid: `solid` needs sdf(), bounds, height and skirtTop. It may also give
 * `clearings` (circles with no trees), `keepSite` (which tree sites to keep), `siteSdf` (another
 * shape to find the plants' places on than the one drawn), `clip` (a ground chunk's region),
 * `dropParts` (leave out separate parts of the rock smaller than this, metres),
 * `cover` (how much of the rock at a point is overgrown, 0 to 1, where its own plants do not say) and
 * `shade` (how much of the light reaches the rock at a point, 0 to 1, under trees the bake does not see).
 * @param {{sdf: Function, bounds: {min: number[], max: number[]}, height: number, skirtTop: number}} pillar
 */
export async function buildSolid(pillar, spec, seed, options) {
  // A ground chunk's solid does not carry its spec; the tree settings are read from it.
  if (!pillar.spec) pillar = { ...pillar, spec };
  const timings = {};
  let clock = Date.now();
  const lap = (name) => {
    timings[name] = Date.now() - clock;
    clock = Date.now();
  };

  const rng = createRng(mix32(seed, hashString("shape:" + spec.id)));
  const budgetScale = spec.budget ?? 1;
  const rockBudget = spec.rockBudget ?? budgetScale;

  // --- Rock --------------------------------------------------------------------------------
  const grid = sampleGrid(pillar.sdf, pillar.bounds, options.voxel);
  // Flakes of rock left hanging in the air are taken out of the grid, and so out of the mesh and the collisions (the gate).
  if (pillar.dropParts) dropLooseParts(grid, pillar.dropParts);
  lap("rockGrid");
  const full = surfaceNets(grid);
  if (pillar.clip) {
    // A ground chunk ends at the edge of its region: the grid's margin is cut away.
    const { x0, x1, z0, z1 } = pillar.clip;
    const kept = [];
    const p = full.positions;
    for (let i = 0; i < full.indices.length; i += 3) {
      const a = full.indices[i] * 3;
      const b = full.indices[i + 1] * 3;
      const c = full.indices[i + 2] * 3;
      const cx = (p[a] + p[b] + p[c]) / 3;
      const cz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
      if (cx >= x0 && cx <= x1 && cz >= z0 && cz <= z1) kept.push(full.indices[i], full.indices[i + 1], full.indices[i + 2]);
    }
    full.indices = new Uint32Array(kept);
  }
  const fullNormals = sdfNormals(pillar.sdf, full.positions, 0.3);
  orientOutward(full.positions, full.indices, fullNormals);
  lap("rockMesh");

  // --- Vegetation --------------------------------------------------------------------------
  // A solid may have its plants found on another shape than the one that is drawn (the gate): that shape is
  // meshed the same way, for this alone.
  let planted = full;
  if (pillar.siteSdf) {
    const siteGrid = sampleGrid(pillar.siteSdf, pillar.bounds, options.voxel);
    if (pillar.dropParts) dropLooseParts(siteGrid, pillar.dropParts);
    planted = surfaceNets(siteGrid);
    orientOutward(planted.positions, planted.indices, sdfNormals(pillar.siteSdf, planted.positions, 0.3));
  }
  let sites = findSites(planted, pillar.siteSdf ? { ...pillar, sdf: pillar.siteSdf } : pillar, rng, mix32(seed, hashString("sites:" + spec.id)));
  // Clearings: no trees there (the viewpoint itself, for one).
  for (const c of pillar.clearings ?? []) sites = sites.filter((site) => Math.hypot(site.x - c.x, site.z - c.z) > c.r + site.r);
  // And none where the solid itself says so (the gate's stairs and floor).
  if (pillar.keepSite) sites = sites.filter(pillar.keepSite);
  if (pillar.clip) {
    const { x0, x1, z0, z1 } = pillar.clip;
    sites = sites.filter((site) => site.x >= x0 && site.x <= x1 && site.z >= z0 && site.z <= z1);
  }
  const canopy = createCanopy(sites, mix32(seed, hashString("canopy:" + spec.id)), rng);
  lap("sites");

  const combined = (x, y, z) => Math.min(pillar.sdf(x, y, z), canopy.sdf(x, y, z));

  // --- Rock detail levels ------------------------------------------------------------------
  const blank = new Uint8Array((full.positions.length / 3) * 4).fill(255);
  const rockLevels = [];
  let rock = await simplifyMesh(
    { positions: full.positions, normals: fullNormals, colors: blank, indices: full.indices },
    { error: options.rockLods[0].error, maxTriangles: options.rockLods[0].maxTriangles * rockBudget },
  );
  {
    const ao = sdfOcclusion(combined, rock.positions, rock.normals);
    const sky = skyVisibility(combined, rock.positions, rock.normals);
    for (let i = 0; i < ao.length; i++) {
      const x = rock.positions[i * 3];
      const y = rock.positions[i * 3 + 1];
      const z = rock.positions[i * 3 + 2];
      let cover = 1 - smoothstep(-0.2, 2.6, canopy.sdf(x, y, z));
      if (pillar.cover) cover = Math.max(cover, pillar.cover(x, y, z));
      const shade = pillar.shade ? pillar.shade(x, y, z) : 1;
      rock.colors[i * 4] = Math.round(ao[i] * shade * 255);
      rock.colors[i * 4 + 1] = Math.round(sky[i] * shade * 255);
      rock.colors[i * 4 + 2] = Math.round(cover * 255);
      rock.colors[i * 4 + 3] = 255;
    }
  }
  rockLevels.push(rock);
  for (let l = 1; l < options.rockLods.length; l++) {
    rock = await simplifyMesh(rock, { error: options.rockLods[l].error, maxTriangles: options.rockLods[l].maxTriangles * rockBudget });
    rockLevels.push(rock);
  }
  lap("rockLods");

  // --- Canopy ------------------------------------------------------------------------------
  const canopyLevels = [];
  let canopyGrid = null;
  if (canopy.blobCount > 0) {
    canopyGrid = sampleGrid(canopy.sdf, canopy.bounds, options.canopyVoxel);
    const canopyFull = surfaceNets(canopyGrid);
    // Shading normals: on a big crown mostly those of the smooth crown, so that it is lit on
    // the side toward the light and shaded on the other, with some of the leafy lumps mixed
    // in. A small shrub is all leafy lumps: given a smooth crown's shading it reads as a
    // green balloon. The material adds the finer clumps and sprays of leaves.
    const lumpy = sdfNormals(canopy.sdf, canopyFull.positions, 0.35);
    const canopyNormals = sdfNormals(canopy.smoothSdf, canopyFull.positions, 0.8);
    const cp = canopyFull.positions;
    for (let i = 0; i < canopyNormals.length; i += 3) {
      canopy.smoothSdf(cp[i], cp[i + 1], cp[i + 2]);
      const tree = canopy.lastNearestTree();
      const r = tree >= 0 ? sites[tree].r : 2;
      const smooth = clamp((r - 0.6) / 2.2, 0.2, 0.62);
      const nx = canopyNormals[i] * smooth + lumpy[i] * (1 - smooth);
      const ny = canopyNormals[i + 1] * smooth + lumpy[i + 1] * (1 - smooth);
      const nz = canopyNormals[i + 2] * smooth + lumpy[i + 2] * (1 - smooth);
      const length = Math.hypot(nx, ny, nz) || 1;
      canopyNormals[i] = nx / length;
      canopyNormals[i + 1] = ny / length;
      canopyNormals[i + 2] = nz / length;
    }
    orientOutward(canopyFull.positions, canopyFull.indices, canopyNormals);
    lap("canopyMesh");
    const canopyBlank = new Uint8Array((canopyFull.positions.length / 3) * 4).fill(255);
    // The crowns are whole solids, and those on a wall are half buried in it. A shape that asks for it
    // (the gate, whose triangles are all needed where a walker sees its plants from close by) leaves out
    // the triangles buried deeper than `buriedPlants` metres in the rock, which nobody sees, so that the
    // budget below goes to the plants' outer skin.
    let canopyIndices = canopyFull.indices;
    if (spec.buriedPlants) {
      const cp = canopyFull.positions;
      const deep = -spec.buriedPlants;
      // How far each corner stands out of the rock, metres (less than 0 inside it).
      const out = new Float32Array(cp.length / 3);
      for (let i = 0; i < out.length; i++) out[i] = pillar.sdf(cp[i * 3], cp[i * 3 + 1], cp[i * 3 + 2]);
      const kept = [];
      for (let t = 0; t < canopyIndices.length; t += 3) {
        const [a, b, c] = [canopyIndices[t], canopyIndices[t + 1], canopyIndices[t + 2]];
        if (!(out[a] < deep && out[b] < deep && out[c] < deep)) kept.push(a, b, c);
      }
      canopyIndices = new Uint32Array(kept);
      // The line where a plant comes out of the rock is its outline on a wall, and drawn with a few long
      // triangles it is a few straight cuts with sharp corners: the simplifier keeps it better when it weighs
      // how far each corner stands out. That goes in the first baked mask, which simplifyMesh weighs and the
      // ambient occlusion below then overwrites.
      for (let i = 0; i < out.length; i++) canopyBlank[i * 4] = Math.round(clamp(0.5 + out[i] / 2, 0, 1) * 255);
    }
    let mesh = await simplifyMesh(
      { positions: canopyFull.positions, normals: canopyNormals, colors: canopyBlank, indices: canopyIndices },
      { error: options.canopyLods[0].error, maxTriangles: options.canopyLods[0].maxTriangles * budgetScale },
    );
    const ao = sdfOcclusion(combined, mesh.positions, mesh.normals, [0.7, 1.5, 3.2, 7]);
    const sky = skyVisibility(combined, mesh.positions, mesh.normals, 40);
    for (let i = 0; i < ao.length; i++) {
      const x = mesh.positions[i * 3];
      const y = mesh.positions[i * 3 + 1];
      const z = mesh.positions[i * 3 + 2];
      canopy.sdf(x, y, z);
      const tree = canopy.lastNearestTree();
      mesh.colors[i * 4] = Math.round(ao[i] * 255);
      mesh.colors[i * 4 + 1] = Math.round(sky[i] * 255);
      mesh.colors[i * 4 + 2] = Math.round((tree >= 0 ? sites[tree].hue : 0.5) * 255);
      mesh.colors[i * 4 + 3] = 255;
    }
    canopyLevels.push(mesh);
    for (let l = 1; l < options.canopyLods.length; l++) {
      // From a distance the shrubs on the walls are specks: the coarse levels leave them out.
      if (l >= 2) mesh = dropSmallParts(mesh, l === 2 ? 7 : 14);
      mesh = await simplifyMesh(mesh, { error: options.canopyLods[l].error, maxTriangles: options.canopyLods[l].maxTriangles * budgetScale });
      canopyLevels.push(mesh);
    }
    lap("canopyLods");
  }

  // --- Collision: a distance grid for a pillar, a height map for a ground chunk -------------
  // Pillar grids are spaced by the shape's size: fine for the small heads near the viewpoint,
  // coarse for the cliff blocks of the rim, unless the shape asks for its own. See collision.mjs.
  const collision = pillar.clip
    ? { kind: "height", ...bakeHeightMap([rockLevels[0], canopyLevels[0]], pillar.clip, 2) }
    : { kind: "grid", grids: (spec.collisionGrid ? [spec.collisionGrid] : SQUASHES.map((squash) => ({ squash }))).map((options) => bakeDistanceGrid(grid, canopyGrid, canopyLevels[0], spec.collisionStep ?? Math.max(1.4, Math.min(4.4, 2.8 * (spec.voxelScale ?? 1))), options)) };
  lap("collision");

  // --- Tree sites: where each tree stands, kept for `--sites` and for the tree counts ------
  const siteData = new Float32Array(sites.length * 8);
  sites.forEach((site, i) => {
    siteData.set([site.x, site.y, site.z, site.r, site.ry, site.kind, site.hue, site.flat], i * 8);
  });

  // Horizontal reach, for culling and for the layout's spacing.
  let radius = 0;
  let top = 0;
  const p0 = rockLevels[0].positions;
  for (let i = 0; i < p0.length; i += 3) {
    if (p0[i + 1] > 0) radius = Math.max(radius, Math.hypot(p0[i], p0[i + 2]));
    top = Math.max(top, p0[i + 1]);
  }

  // The box around rock and trees together: ground chunks are found by it, not by an axis.
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const mesh of [rockLevels[0], canopyLevels[0]]) {
    if (!mesh) continue;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      for (let a = 0; a < 3; a++) {
        const v = mesh.positions[i + a];
        if (v < box[a]) box[a] = v;
        if (v > box[a + 3]) box[a + 3] = v;
      }
    }
  }

  return {
    id: spec.id,
    kind: spec.kind,
    height: top,
    radius,
    box,
    skirtTop: Number.isFinite(pillar.skirtTop) ? pillar.skirtTop : 0,
    rock: rockLevels,
    canopy: canopyLevels,
    sites: siteData,
    collision,
    timings,
  };
}
