#!/usr/bin/env node
// Checks the canyon's collision data against the land as it is drawn, without a browser.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tools/worldgen/canyon/check.mjs [--out <folder>]
//
// It reads scenery.bin and collision.bin with the site's own readers (sim/worlds/canyon/data.ts) and builds the field
// as the world does (collision.ts). The truth is the distance to the very triangles that are drawn up close, and to the
// plants and boulders. Prints one line per check and exits with 1 if any fails.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { createRng } from "../lib/rng.mjs";
import { toTriangle } from "./distance.mjs";
import { ARCHES, WATER as SHAPE_WATER, createCanyon } from "./shape.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { values: args } = parseArgs({ options: { out: { type: "string", default: path.join(root, "public/sim/canyon") } } });
const { readScenery, readLevel, readThings, readDistances } = await import(path.join(root, "sim/worlds/canyon/data.ts"));
const { createCollisionField, WATER } = await import(path.join(root, "sim/worlds/canyon/collision.ts"));
const unpack = async (name) => new Uint8Array(gunzipSync(await readFile(path.join(args.out, name))));
const scenery = readScenery(await unpack("scenery.bin"));
const field = createCollisionField(readDistances(await unpack("collision.bin")));
const canyon = createCanyon(1);

/** Nothing flies further from the middle than this (the world's radius), metres. */
const RADIUS = 2400;
/** The field may be out by this much: positions are kept to a sixteenth of a metre. */
const SLACK = 0.1;
const CELL = 16;

// Every triangle drawn up close, and which of them lie in each cell of a grid.
const soups = [];
const cells = new Map();
const key = (i, j, k) => (i + 512) * 1048576 + (j + 512) * 1024 + (k + 512);
for (const square of scenery.squares.filter((one) => one.zone === 0)) {
  const { positions, indices } = readLevel(scenery, square.levels[0]);
  const soup = new Float32Array(indices.length * 3);
  indices.forEach((v, c) => {
    soup[c * 3] = square.x + positions[v * 4] * square.unit;
    soup[c * 3 + 1] = scenery.level + positions[v * 4 + 1] * square.unit;
    soup[c * 3 + 2] = square.z + positions[v * 4 + 2] * square.unit;
  });
  const s = soups.push(soup) - 1;
  for (let t = 0; t < soup.length; t += 9) {
    const range = (a) => [Math.floor(Math.min(soup[t + a], soup[t + a + 3], soup[t + a + 6]) / CELL), Math.floor(Math.max(soup[t + a], soup[t + a + 3], soup[t + a + 6]) / CELL)];
    const [[i0, i1], [j0, j1], [k0, k1]] = [range(0), range(1), range(2)];
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const at = key(i, j, k);
      const list = cells.get(at);
      if (list) list.push(s, t);
      else cells.set(at, [s, t]);
    }
  }
}
/** The distance to the nearest triangle, or `limit` if none is nearer. */
function truth(x, y, z, limit) {
  let best = limit * limit;
  const r = (v, side) => Math.floor((v + side * limit) / CELL);
  for (let k = r(z, -1); k <= r(z, 1); k++) for (let j = r(y, -1); j <= r(y, 1); j++) for (let i = r(x, -1); i <= r(x, 1); i++) {
    const list = cells.get(key(i, j, k));
    for (let n = 0; list && n < list.length; n += 2) best = Math.min(best, toTriangle(x, y, z, soups[list[n]], list[n + 1]));
  }
  return Math.sqrt(best);
}
const rng = createRng(1, "canyon-check");
/** A place on a triangle drawn, anywhere in the land flown over. */
function onSurface() {
  for (;;) {
    const soup = soups[Math.floor(rng() * soups.length)];
    const t = Math.floor((rng() * soup.length) / 9) * 9;
    let [u, v] = [rng(), rng()];
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const p = [0, 1, 2].map((c) => soup[t + c] + (soup[t + 3 + c] - soup[t + c]) * u + (soup[t + 6 + c] - soup[t + c]) * v);
    if (Math.hypot(p[0], p[2]) < RADIUS && p[1] > WATER) return p;
  }
}
/** The most the field says over the truth, at places up to 20 m off the rock; and how far under it, close by. */
function compare(distance, count) {
  let [worst, where, tested] = [-Infinity, null, 0];
  const under = [];
  while (tested < count) {
    const p = onSurface();
    const reach = 20 * rng() ** 2;
    const [a, b] = [rng() * Math.PI * 2, rng() * 2 - 1];
    const [x, y, z] = [p[0] + Math.cos(a) * Math.sqrt(1 - b * b) * reach, p[1] + b * reach, p[2] + Math.sin(a) * Math.sqrt(1 - b * b) * reach];
    if (canyon.at(canyon.column(x, z), y) < 0.5) continue;
    tested++;
    const real = truth(x, y, z, 22);
    const over = distance(x, y, z) - real;
    if (over > worst) [worst, where] = [over, [x, y, z]];
    if (real < 15) under.push(-over);
  }
  under.sort((a, b) => a - b);
  return { worst, where, tested, median: under[under.length >> 1], most: under[Math.floor(under.length * 0.95)] };
}

let failed = 0;
function check(name, run) {
  try {
    console.log(`ok    ${name}: ${run()}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${error.message}`);
  }
}
const expect = (fine, message) => {
  if (!fine) throw new Error(message);
};
const fmt = (n) => n.toFixed(2);

check("the river stands where it was cut", () => {
  expect(WATER === SHAPE_WATER, `collision.ts has the water at ${WATER} m, shape.mjs at ${SHAPE_WATER} m`);
  return `${WATER} m`;
});
check("the field never says more than the distance to what is drawn", () => {
  const { worst, where, tested, median, most } = compare(field.distance, 60000);
  expect(worst <= SLACK, `${fmt(worst)} m too much at ${where.map(fmt)}`);
  expect(median < 3, `it keeps ${fmt(median)} m off the rock: too far to fly close`);
  return `${tested} places, at most ${fmt(worst)} m over; under by ${fmt(median)} m (median), ${fmt(most)} m (95 in 100)`;
});
check("this check would see a field a metre too generous", () => {
  const { worst } = compare((x, y, z) => field.distance(x, y, z) + 1, 5000);
  expect(worst > SLACK, "it did not");
  return `it sees ${fmt(worst)} m`;
});
check("every surface drawn is hit", () => {
  let [worst, where] = [-Infinity, null];
  for (let n = 0; n < 300000; n++) {
    const p = onSurface();
    const d = field.distance(...p);
    if (d > worst) [worst, where] = [d, p];
  }
  expect(worst <= SLACK, `${fmt(worst)} m of air on a surface at ${where.map(fmt)}`);
  return `300000 places on it, the field at most ${fmt(worst)} m`;
});
check("trees, bushes and boulders are hit", () => {
  let [count, worst, where] = [0, -Infinity, null];
  for (const square of scenery.squares) {
    if (!square.things) continue;
    const list = readThings(scenery, square);
    let from = 0;
    square.things.kinds.forEach((n, kind) => {
      for (let i = from; i < from + n * 4; i += 4) {
        const [x, y, z, size] = list.subarray(i, i + 4);
        if (kind === 1 || size <= 1.5 || Math.hypot(x, z) > RADIUS) continue;
        count++;
        const d = field.distance(x, y + (kind === 3 ? 0.2 : 0.75) * size, z);
        if (d > worst) [worst, where] = [d, [x, y, z, size, kind]];
      }
      from += n * 4;
    });
  }
  expect(count > 1000 && worst < 0, `${count} of them, the field ${fmt(worst)} m at the middle of ${where}`);
  return `${count} of them, the field at most ${fmt(worst)} m at their middles`;
});
check("the arches and the slot are open", () => {
  const rooms = ARCHES.map((arch) => {
    let best = -Infinity;
    for (let y = arch.floor; y < arch.floor + arch.high; y += 2) best = Math.max(best, field.distance(arch.x, y, arch.z));
    return best;
  });
  const slot = [[1120, 330], [1055, 130], [1040, -60], [950, -230]].map(([x, z]) => {
    let best = -Infinity;
    for (let dx = -25; dx <= 25; dx += 5) best = Math.max(best, field.distance(x + dx, 230, z));
    return best;
  });
  expect(Math.min(...rooms) > 12 && Math.min(...slot) > 12, `room of ${rooms.map(fmt)} m in the arches, ${slot.map(fmt)} m in the slot`);
  return `room of ${rooms.map(fmt).join(", ")} m in the arches, ${slot.map(fmt).join(", ")} m in the slot`;
});
check("the ground told under a place in the air is below it", () => {
  // The camera is kept over the ground told: a ground higher than the air it flies in would throw it up.
  let [worst, where, tested] = [-Infinity, null, 0];
  while (tested < 20000) {
    const p = onSurface();
    const [x, y, z] = [p[0] + (rng() - 0.5) * 30, p[1] + rng() * 20, p[2] + (rng() - 0.5) * 30];
    if (field.distance(x, y, z) < 4) continue;
    tested++;
    const over = field.groundHeight(x, z) + 1.5 - y;
    if (over > worst) [worst, where] = [over, [x, y, z]];
  }
  expect(worst < 0, `${fmt(worst)} m over it at ${where.map(fmt)}`);
  return `20000 places, never nearer than ${fmt(-worst)} m`;
});
check("a look at the field is quick", () => {
  const places = Array.from({ length: 1000 }, onSurface);
  const from = performance.now();
  let sum = 0;
  for (let n = 0; n < 500000; n++) sum += field.distance(...places[n % 1000]);
  const each = ((performance.now() - from) * 1000) / 500000;
  expect(Number.isFinite(sum) && each < 2, `${each.toFixed(3)} microseconds`);
  return `${each.toFixed(3)} microseconds`;
});
process.exit(failed ? 1 : 0);
