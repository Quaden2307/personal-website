#!/usr/bin/env node
// Bakes a world's scenery, the canyon's, the volcano's, the ocean's or the glacier's, into public/sim/<world>/: scenery.bin (the land, square by square in a
// few levels of detail, its plants and boulders, and a map of its heights) and collision.bin (distances to it). Both are gzipped;
// sim/worlds/canyon/data.ts reads them. check.mjs checks the collision data afterwards.
//
//   node tools/worldgen/canyon/build.mjs                      half a minute to two minutes on a laptop
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tools/worldgen/canyon/build.mjs --world volcano
//   node tools/worldgen/canyon/build.mjs --draft              coarser, for quick looks
//
// Options
//   --seed <integer>   Seed for everything random (1)
//   --out <folder>     Where to write (public/sim/<world>)
//
// It needs nothing installed beyond the site itself: the mesh simplifier comes with three.js.
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";
import { gzipSync } from "node:zlib";
import { MAPS } from "./land.mjs";
import { BLOCK, BYTE, GRID } from "./distance.mjs";
import { packCollision, packScenery } from "./pack.mjs";

const { values: args } = parseArgs({
  options: {
    seed: { type: "string", default: "1" },
    draft: { type: "boolean", default: false },
    world: { type: "string", default: "canyon" },
    out: { type: "string" },
  },
});
/** Where each world's shape is told. */
const SHAPES = { canyon: "./shape.mjs", volcano: "../volcano/shape.mjs", ocean: "../ocean/shape.mjs", glacier: "../glacier/shape.mjs" };
if (!SHAPES[args.world]) throw new Error(`No world "${args.world}": there are ${Object.keys(SHAPES).join(", ")}.`);
const shape = new URL(SHAPES[args.world], import.meta.url).href;
const folder = args.out ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../public/sim", args.world);
const seed = Number(args.seed) >>> 0;
const started = performance.now();
const say = (text) => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)} s  ${text}`);

const workers = Array.from({ length: Math.max(1, os.cpus().length - 2) }, () => new Worker(new URL("./worker.mjs", import.meta.url), { workerData: { seed, shape } }));
let next = 0;
const ask = (worker, kind, job) =>
  new Promise((resolve, reject) => {
    const id = next++;
    const heard = (message) => {
      if (message.id !== id) return;
      worker.off("message", heard);
      worker.off("error", reject);
      resolve(message.result);
    };
    worker.on("message", heard);
    worker.once("error", reject);
    worker.postMessage({ id, kind, job });
  });
async function all(kind, list) {
  const results = new Array(list.length);
  let at = 0;
  await Promise.all(
    workers.map(async (worker) => {
      while (at < list.length) {
        const i = at++;
        results[i] = await ask(worker, kind, typeof list[i] === "function" ? list[i]() : list[i]);
      }
    }),
  );
  return results;
}

const coarse = args.draft ? 2 : 1;
const world = (await import(shape)).createShape(seed);

// --- What hangs on nothing -----------------------------------------------------------------------
// Beds that jut out leave pieces of rock in the air over a crest. A world that can drop them (drop) does so before
// anything is made of its shape, so that the drawing, the light and the flight never have them.
if (world.drop) {
  const { h, hy } = world.fine;
  const list = [];
  for (let z = -2400; z < 2400; z += 400) for (let x = -2400; x < 2400; x += 400) list.push({ square: { x, z, size: 400 }, h, hy });
  const found = await all("afloat", list);
  // Squares share the samples along their edges: a piece that is part of the ground in the next square stays, and so does what it holds up.
  const across = Math.round(400 / h);
  const loose = new Map();
  found.forEach((pieces, n) => pieces.forEach((keys) => keys.forEach((key) => loose.set(key, (loose.get(key) ?? 0) + 1))));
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
  const keys = [...new Set(pieces.flat())];
  await Promise.all(workers.map((worker) => ask(worker, "drop", { keys })));
  say(`${pieces.length} pieces that hung on nothing dropped (${keys.length} samples)`);
}

// --- The heights ---------------------------------------------------------------------------------
const heights = [];
for (const [map, { count }] of MAPS.entries()) {
  const rows = [];
  for (let from = 0; from < count; from += 16) rows.push({ map, from, to: Math.min(count, from + 16) });
  const list = new Float32Array(new SharedArrayBuffer(count * count * 4));
  (await all("rows", rows)).forEach((part, i) => list.set(part, rows[i].from * count));
  heights.push(list);
}
await Promise.all(workers.map((worker) => ask(worker, "land", { heights })));
say("heights");

// --- The land: fine where it is flown over, coarser past the edge, coarse to the horizon -----------
/** How near the drawing keeps to the land past the edge and to the horizon, metres: a world of many peaks keeps less near. */
const further = world.further ?? [[2.6, 9], [7]];
const ZONES = [
  { size: 400, half: 2400, inner: 0, h: 4 * coarse, hy: 2.6 * coarse, errors: [0.9 * coarse, 2.4, 7], ...(coarse === 1 ? world.fine : {}), hang: [5, 9, 20], plants: true },
  { size: 800, half: 4800, inner: 2400, h: 11.1111, hy: 5.5, errors: further[0], hang: [18, 36], plants: false },
  { size: 2400, half: 12000, inner: 4800, h: 32, hy: 11, errors: further[1], hang: [60], plants: false },
];
const squares = [];
for (const [zone, { size, half, inner, ...rest }] of ZONES.entries())
  for (let z = -half; z < half; z += size)
    for (let x = -half; x < half; x += size) {
      if (x >= -inner && x + size <= inner && z >= -inner && z + size <= inner) continue;
      squares.push({ ...rest, square: { x, z, size }, key: `${zone}:${x}:${z}`, zone });
    }
const land = await all("square", squares);
land.forEach((piece, i) => (piece.zone = squares[i].zone));
// Squares that lie wholly under the water show nothing.
for (const piece of land) if (piece.levels[0] && piece.levels[0].positions.every((v, i) => i % 3 !== 1 || v < -2)) piece.levels = [];
const triangles = (level, zone) => land.reduce((sum, piece) => sum + (piece.zone === zone && piece.levels[level] ? piece.levels[level].indices.length / 3 : 0), 0);
say(`${land.length} squares; triangles by level: near ${[0, 1, 2].map((l) => triangles(l, 0)).join(" / ")}, middle ${[0, 1].map((l) => triangles(l, 1)).join(" / ")}, far ${triangles(0, 2)}; before thinning ${land.reduce((s, p) => s + p.full, 0)}`);

// --- What the flight feels -------------------------------------------------------------------------
const near = land.filter((piece) => piece.zone < 2 && piece.levels[0]);
// What is hard besides the land's own squares.
near.push(...(world.hard?.() ?? []));
const reach = BYTE.far + 4;
const side = BLOCK * GRID.cells * GRID.step;
const blocks = [];
for (let bz = 0; bz < GRID.across; bz += BLOCK)
  for (let bx = 0; bx < GRID.across; bx += BLOCK)
    blocks.push(() => {
      const x0 = GRID.x + bx * GRID.cells * GRID.step, z0 = GRID.z + bz * GRID.cells * GRID.step;
      const parts = [], things = [];
      for (const { square, levels, things: own } of near) {
        if (square.x > x0 + side + reach + 12 || square.x + square.size < x0 - reach - 12 || square.z > z0 + side + reach + 12 || square.z + square.size < z0 - reach - 12) continue;
        const soup = levels[0].soup;
        for (let t = 0; t < soup.length; t += 9) {
          if (Math.max(soup[t], soup[t + 3], soup[t + 6]) < x0 - reach || Math.min(soup[t], soup[t + 3], soup[t + 6]) > x0 + side + reach) continue;
          if (Math.max(soup[t + 2], soup[t + 5], soup[t + 8]) < z0 - reach || Math.min(soup[t + 2], soup[t + 5], soup[t + 8]) > z0 + side + reach) continue;
          parts.push(soup.subarray(t, t + 9));
        }
        for (let t = 0; t < own.length; t += 5) {
          const [x, y, z, size, kind] = own.slice(t, t + 5);
          // A ball about the crown of a tree, or the boulder itself; sage is too low and soft to hit.
          if (kind !== 1 && size > 1.5 && x > x0 - size && x < x0 + side + size && z > z0 - size && z < z0 + side + size) things.push(x, y + (kind === 3 ? 0.2 : 0.75) * size, z, kind === 3 ? size : size * 0.95);
        }
      }
      const soup = new Float32Array(parts.length * 9);
      parts.forEach((part, i) => soup.set(part, i * 9));
      return { bx, bz, triangles: soup, things };
    });
const bricks = (await all("block", blocks)).flat();
say(`${bricks.length} bricks, ${bricks.filter(([, b]) => b.length > 1).length} with the surface near`);
await Promise.all(workers.map((worker) => worker.terminate()));

await mkdir(folder, { recursive: true });
for (const [name, bytes] of [["scenery.bin", packScenery(seed, land, heights, world.extra)], ["collision.bin", packCollision(bricks)]]) {
  const packed = gzipSync(bytes, { level: 9 });
  await writeFile(path.join(folder, name), packed);
  say(`${name}: ${(packed.length / 1e6).toFixed(2)} MB (${(bytes.length / 1e6).toFixed(1)} MB unpacked)`);
}
