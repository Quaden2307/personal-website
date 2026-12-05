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
import { dropSmallParts, simplifyMesh } from "./lod.mjs";
import { orientOutward, sampleGrid, sdfNormals, sdfOcclusion, skyVisibility, surfaceNets } from "./mesher.mjs";
import { smoothstep } from "./noise.mjs";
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
 * The same, for any solid: `solid` needs sdf(), bounds, height and skirtTop.
 * @param {{sdf: Function, bounds: {min: number[], max: number[]}, height: number, skirtTop: number}} pillar
 */
export async function buildSolid(pillar, spec, seed, options) {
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
  let sites = findSites(full, pillar, rng, mix32(seed, hashString("sites:" + spec.id)));
  // Clearings: no trees there (the viewpoint itself, for one).
  for (const c of pillar.clearings ?? []) sites = sites.filter((site) => Math.hypot(site.x - c.x, site.z - c.z) > c.r + site.r);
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
      const cover = 1 - smoothstep(-0.2, 2.6, canopy.sdf(x, y, z));
      rock.colors[i * 4] = Math.round(ao[i] * 255);
      rock.colors[i * 4 + 1] = Math.round(sky[i] * 255);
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
  if (canopy.blobCount > 0) {
    const canopyGrid = sampleGrid(canopy.sdf, canopy.bounds, options.canopyVoxel);
    const canopyFull = surfaceNets(canopyGrid);
    const canopyNormals = sdfNormals(canopy.sdf, canopyFull.positions, 0.35);
    orientOutward(canopyFull.positions, canopyFull.indices, canopyNormals);
    lap("canopyMesh");
    const canopyBlank = new Uint8Array((canopyFull.positions.length / 3) * 4).fill(255);
    let mesh = await simplifyMesh(
      { positions: canopyFull.positions, normals: canopyNormals, colors: canopyBlank, indices: canopyFull.indices },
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
    timings,
  };
}
