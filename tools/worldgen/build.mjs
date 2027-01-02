#!/usr/bin/env node
// Bakes the Zhangjiajie scenery into public/sim/zhangjiajie/: world.json (the layout),
// pillars.glb (every shape's meshes), ground.glb, and collision.bin (a distance grid for
// each shape and a height map for each ground chunk, gzipped; see lib/collision.mjs).
// `node tools/worldgen/check-collision.mjs` checks the collision data afterwards.
//
//   node tools/worldgen/build.mjs            full quality (a few minutes)
//   node tools/worldgen/build.mjs --draft    coarser meshes, for quick looks
//
// Options
//   --layout           Keep the baked meshes; redo only the layout and the ground
//   --seed <integer>   Seed for everything random (1)
//   --only <a,b>       Rebuild only these shapes' meshes is not supported: all
//                      shapes share one file, so this limits the whole bake
//                      to the named shapes (for experiments)
//   --out <folder>     Where to write (public/sim/zhangjiajie)
//   --sites            Also write trees.bin, the list of every tree on every shape
//                      (eight floats a tree). Nothing reads it yet: the trees are
//                      part of the canopy meshes. It is for a later tree renderer
//                      and is not committed.
//   --jobs <n>         Worker threads (one per CPU core)

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";
import { QUALITY, SHAPES } from "./lib/catalogue.mjs";
import { writeGlb } from "./lib/glb.mjs";
import { buildGround } from "./lib/ground.mjs";
import { createLayout } from "./lib/layout.mjs";
import { orientOutward } from "./lib/mesher.mjs";
import { WORLD, createTerrain } from "./lib/terrain.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: {
    draft: { type: "boolean", default: false },
    layout: { type: "boolean", default: false },
    sites: { type: "boolean", default: false },
    seed: { type: "string", default: "1" },
    only: { type: "string" },
    out: { type: "string", default: path.resolve(here, "../../public/sim/zhangjiajie") },
    jobs: { type: "string", default: String(Math.max(1, os.cpus().length)) },
  },
});
const seed = Number(args.seed) >>> 0;
const quality = args.draft ? QUALITY.draft : QUALITY.full;
const only = args.only ? new Set(args.only.split(",")) : null;
const terrain = createTerrain(seed);
// Ground built in full detail, with every tree: the slopes below the viewpoint and the
// hills that the central group stands on. `lodScale` stretches the distances at which a
// chunk steps down in detail.
const view = terrain.viewpoint;
const chunks = [
  {
    id: "chunk-near",
    kind: "chunk",
    region: { x0: view.x - 210, x1: view.x + 210, z0: view.z - 292, z1: view.z + 30 },
    voxelScale: 2.4,
    canopyVoxelScale: 1.25,
    // The trees nearest the viewpoint are big broadleaf crowns, ten metres across, as in the photo.
    forestScale: 1.6,
    rockBudget: 1,
    budget: 5,
    lodScale: 1,
  },
  {
    id: "chunk-stage",
    kind: "chunk",
    region: { x0: view.x - 200, x1: view.x + 150, z0: view.z - 660, z1: view.z - 292 },
    voxelScale: 2.4,
    canopyVoxelScale: 1.6,
    forestScale: 1.45,
    rockBudget: 1,
    budget: 4,
    lodScale: 2.4,
  },
];
// The gate where the visit starts (lib/gate.mjs), baked in its own frame and stood on the plateau by
// the layout. A walker stands at its foot and under its arch, so it is meshed finer than the cliff
// blocks of the rim and keeps more triangles. The plane flies out through the arch, and can fly back
// through it, so its collision data is sampled more closely than a cliff block's, and as closely upward
// as across; the layout stands it as it is baked, so its upward distances need no squashing. Seen from the
// plaza, a shrub stuck to a sheer wall with a few triangles to it reads as a dark scrap of paper: the gate
// keeps none of those but in the bands of green it gives along its beds and over its tops (`crackPlants`,
// see lib/canopy.mjs, and `plantBand` in lib/gate.mjs), so that its green runs as it does in the photo, and
// its plants' triangles go to what shows (`buriedPlants`, see lib/shape.mjs).
const gate = {
  id: "gate",
  kind: "gate",
  voxelScale: 1.1,
  canopyVoxelScale: 1.1,
  rockBudget: 4,
  budget: 4,
  forestScale: 1.3,
  topTrees: 1.4,
  wallPlants: 1.2,
  crackPlants: 0,
  buriedPlants: 1.5,
  collisionStep: 2.6,
  // The walk was laid out on its field, and where a paper plane comes down rests on that: kept as it was.
  collisionGrid: { squash: 1, upward: 1, blanket: true },
};
const specs = [...SHAPES, ...chunks, gate].filter((spec) => !only || only.has(spec.id));
const outDir = path.resolve(args.out);
await mkdir(outDir, { recursive: true });

function runShape(spec) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./lib/shape-worker.mjs", import.meta.url), { workerData: { spec, seed, options: quality } });
    worker.once("message", resolve);
    worker.once("error", reject);
  });
}

async function pool(items, jobs, run) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(jobs, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await run(items[index]);
      }
    }),
  );
  return results;
}

const started = Date.now();
let shapeTable;
let bakedQuality = args.draft ? "draft" : "full";
if (args.layout) {
  const previous = JSON.parse(await readFile(path.join(outDir, "world.json"), "utf8"));
  shapeTable = previous.shapes;
  bakedQuality = previous.quality;
  console.log(`Keeping the ${shapeTable.length} baked shapes; redoing the layout`);
} else {
  shapeTable = await bakeShapes();
}

async function bakeShapes() {
  console.log(`Baking ${specs.length} shapes (${args.draft ? "draft" : "full"} quality, seed ${seed}) with ${args.jobs} workers`);
  const shapes = await pool(specs, Number(args.jobs), async (spec) => {
    const shape = await runShape(spec);
    const tri = (levels) => levels.map((mesh) => mesh.indices.length / 3).join("/");
    console.log(`  ${shape.id.padEnd(10)} rock ${tri(shape.rock)}  canopy ${tri(shape.canopy)}  trees ${shape.sites.length / 8}  ${JSON.stringify(shape.timings)}`);
    return shape;
  });

  // --- Meshes ----------------------------------------------------------------------------------
  const meshes = [];
  for (const shape of shapes) {
    shape.rock.forEach((mesh, level) => meshes.push({ name: `rock_${shape.id}_lod${level}`, ...mesh }));
    shape.canopy.forEach((mesh, level) => meshes.push({ name: `canopy_${shape.id}_lod${level}`, ...mesh }));
  }
  const glb = await writeGlb(meshes);
  await writeFile(path.join(outDir, "pillars.glb"), glb);

  // --- Tree sites: one block of floats per shape -----------------------------------------------
  const siteBlocks = [];
  let siteOffset = 0;
  const table = shapes.map((shape) => {
    const entry = {
      id: shape.id,
      kind: shape.kind,
      height: round(shape.height),
      radius: round(shape.radius),
      skirtTop: round(shape.skirtTop),
      rockLods: shape.rock.length,
      canopyLods: shape.canopy.length,
      sites: { offset: siteOffset, count: shape.sites.length / 8 },
    };
    // Ground chunks are built where they stand: the runtime finds them by their box.
    if (shape.kind === "chunk") {
      entry.box = shape.box.map(round);
      entry.lodScale = chunks.find((chunk) => chunk.id === shape.id)?.lodScale ?? 1;
    }
    siteBlocks.push(shape.sites);
    siteOffset += shape.sites.length / 8;
    return entry;
  });
  const sites = new Float32Array(siteOffset * 8);
  {
    let o = 0;
    for (const block of siteBlocks) {
      sites.set(block, o);
      o += block.length;
    }
  }
  if (args.sites) await writeFile(path.join(outDir, "trees.bin"), new Uint8Array(sites.buffer));

  // --- Collision: a block for each grid and height map, the whole file gzipped -----------------------------------
  // A distance grid is stored as the difference of each byte from the one before it along x
  // (wrapping at 256): the values change slowly, so the differences are small numbers that
  // compress far better. See lib/collision.mjs.
  const collisionBlocks = [];
  let collisionLength = 0;
  shapes.forEach((shape, i) => {
    const { kind, grids = [shape.collision] } = shape.collision;
    const [first, ...more] = grids.map((c) => {
      let bytes;
      if (kind === "grid") {
        bytes = new Uint8Array(c.data.length);
        const nx = c.dims[0];
        for (let row = 0; row < c.data.length; row += nx) {
          let previous = 0;
          for (let x = 0; x < nx; x++) {
            const value = c.data[row + x];
            bytes[row + x] = (value - previous) & 255;
            previous = value;
          }
        }
      } else {
        bytes = new Uint8Array(c.data.buffer, c.data.byteOffset, c.data.byteLength);
      }
      const entry = { kind, offset: collisionLength, origin: c.origin.map((v) => Math.round(v * 1000) / 1000), dims: c.dims, step: Math.round(c.step * 1e6) / 1e6 };
      if (kind === "grid") Object.assign(entry, { stepY: Math.round(c.stepY * 1e6) / 1e6, squash: c.squash, boundary: c.boundary });
      collisionBlocks.push(bytes);
      collisionLength += Math.ceil(bytes.byteLength / 4) * 4;
      return entry;
    });
    table[i].collision = more.length ? { ...first, more } : first;
  });
  const collisionData = new Uint8Array(collisionLength);
  {
    let o = 0;
    for (const block of collisionBlocks) {
      collisionData.set(block, o);
      o += Math.ceil(block.byteLength / 4) * 4;
    }
  }
  const collisionFile = gzipSync(collisionData, { level: 9 });
  await writeFile(path.join(outDir, "collision.bin"), collisionFile);
  console.log(`collision.bin ${(collisionFile.byteLength / 1024).toFixed(0)} KB (${(collisionLength / 1024).toFixed(0)} KB unpacked)`);
  console.log(`pillars.glb ${(glb.byteLength / 1024).toFixed(0)} KB, ${siteOffset} trees${args.sites ? `, trees.bin ${(sites.byteLength / 1024).toFixed(0)} KB` : ""}`);

  return table;
}

// --- Layout and ground ---------------------------------------------------------------------------
const layout = createLayout(shapeTable, terrain, seed);
const ground = buildGround(
  terrain,
  seed,
  chunks.filter((chunk) => shapeTable.some((shape) => shape.id === chunk.id)).map((chunk) => ({ ...chunk.region, drop: 16 })),
);
orientOutward(ground.positions, ground.indices, ground.normals);
const groundGlb = await writeGlb([{ name: "ground", ...ground }]);
await writeFile(path.join(outDir, "ground.glb"), groundGlb);

await writeFile(
  path.join(outDir, "world.json"),
  JSON.stringify({
    generator: "tools/worldgen",
    seed,
    quality: bakedQuality,
    world: WORLD,
    viewpoint: { x: round(view.x), z: round(view.z), ground: round(view.ground) },
    siteStride: 8,
    shapes: shapeTable,
    counts: layout.counts,
    instanceFields: ["shape", "x", "y", "z", "turn", "scale", "scaleY", "tint"],
    instances: layout.instances,
  }),
);
console.log(`layout: ${JSON.stringify(layout.counts)}, viewpoint ${JSON.stringify(view)}; ground ${ground.indices.length / 3} triangles, ${(groundGlb.byteLength / 1024).toFixed(0)} KB`);

function round(value) {
  return Math.round(value * 100) / 100;
}

console.log(`done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
