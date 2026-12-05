#!/usr/bin/env node
// Bakes the Zhangjiajie scenery into public/sim/zhangjiajie/.
//
//   node tools/worldgen/build.mjs            full quality (a few minutes)
//   node tools/worldgen/build.mjs --draft    coarser meshes, for quick looks
//
// Options
//   --seed <integer>   Seed for everything random (1)
//   --only <a,b>       Rebuild only these shapes' meshes is not supported: all
//                      shapes share one file, so this limits the whole bake
//                      to the named shapes (for experiments)
//   --out <folder>     Where to write (public/sim/zhangjiajie)
//   --jobs <n>         Worker threads (one per CPU core)

import { mkdir, writeFile } from "node:fs/promises";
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
    seed: { type: "string", default: "1" },
    only: { type: "string" },
    out: { type: "string", default: path.resolve(here, "../../public/sim/zhangjiajie") },
    jobs: { type: "string", default: String(Math.max(1, os.cpus().length)) },
  },
});
const seed = Number(args.seed) >>> 0;
const quality = args.draft ? QUALITY.draft : QUALITY.full;
const only = args.only ? new Set(args.only.split(",")) : null;
const specs = SHAPES.filter((spec) => !only || only.has(spec.id));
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
const shapeTable = shapes.map((shape) => {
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
await writeFile(path.join(outDir, "trees.bin"), new Uint8Array(sites.buffer));

// --- Layout and ground ---------------------------------------------------------------------------
const terrain = createTerrain(seed);
const layout = createLayout(shapeTable, terrain, seed);
const ground = buildGround(terrain, seed);
orientOutward(ground.positions, ground.indices, ground.normals);
const groundGlb = await writeGlb([{ name: "ground", ...ground }]);
await writeFile(path.join(outDir, "ground.glb"), groundGlb);

await writeFile(
  path.join(outDir, "world.json"),
  JSON.stringify({
    generator: "tools/worldgen",
    seed,
    quality: args.draft ? "draft" : "full",
    world: WORLD,
    viewpoint: layout.viewpoint,
    siteStride: 8,
    shapes: shapeTable,
    counts: layout.counts,
    instanceFields: ["shape", "x", "y", "z", "turn", "scale", "scaleY", "tint"],
    instances: layout.instances,
  }),
);
console.log(`layout: ${JSON.stringify(layout.counts)}, viewpoint ${JSON.stringify(layout.viewpoint)}; ground ${ground.indices.length / 3} triangles, ${(groundGlb.byteLength / 1024).toFixed(0)} KB`);

function round(value) {
  return Math.round(value * 100) / 100;
}

console.log(`pillars.glb ${(glb.byteLength / 1024).toFixed(0)} KB, trees.bin ${(sites.byteLength / 1024).toFixed(0)} KB, ${((Date.now() - started) / 1000).toFixed(1)} s`);
