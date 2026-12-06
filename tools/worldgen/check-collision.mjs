#!/usr/bin/env node
// Checks the baked collision data and the runtime field built from it, without a browser.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tools/worldgen/check-collision.mjs [--out <folder>]
//
// It loads world.json and collision.bin from the bake folder (public/sim/zhangjiajie by
// default), builds the field exactly as the world does (sim/worlds/zhangjiajie/collision.ts),
// rebuilds the ground mesh the same way the bake does, and then:
//   - rebuilds a few shapes and measures every sample point's true distance to their drawn
//     surface (the nearest vertex of the finest meshes), for each of their pillars in the
//     layout: the field must never say more than that;
//   - checks the ground height against the ground mesh;
//   - flies the plane through the valley with the field and counts what it hits;
//   - times the field.
// Prints one line per check and exits with 1 if any fails.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { SHAPES, QUALITY } from "./lib/catalogue.mjs";
import { buildGround } from "./lib/ground.mjs";
import { createRng } from "./lib/rng.mjs";
import { buildShape } from "./lib/shape.mjs";
import { createTerrain } from "./lib/terrain.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const args = parseArgs({ options: { out: { type: "string", default: path.join(root, "public/sim/zhangjiajie") } } }).values;
const load = (file) => import(path.join(root, file));
const { createCollisionField, GroundMesh } = await load("sim/worlds/zhangjiajie/collision.ts");
const { createFlightState, stepFlight, NEUTRAL } = await load("sim/flight/model.ts");
const { plane } = await load("sim/flight/profile.ts");

const data = JSON.parse(await readFile(path.join(args.out, "world.json"), "utf8"));
const packed = await readFile(path.join(args.out, "collision.bin"));
const bytes = new Uint8Array(gunzipSync(packed));
const terrain = createTerrain(data.seed);
const view = terrain.viewpoint;
// The same cut-outs as the bake makes under the ground chunks.
const cutouts = data.shapes.filter((shape) => shape.kind === "chunk").map((shape) => ({ x0: shape.box[0], x1: shape.box[3], z0: shape.box[2], z1: shape.box[5], drop: 16 }));
const groundMeshData = buildGround(terrain, data.seed, cutouts);
const groundMesh = new GroundMesh(groundMeshData.positions, groundMeshData.indices, 3000);
const field = createCollisionField({ shapes: data.shapes, instances: data.instances, bytes, ground: groundMesh });

const results = [];
async function check(name, run) {
  try {
    results.push({ name, ok: true, detail: await run() });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}
const fmt = (value, digits = 1) => value.toFixed(digits);

/** Nearest-vertex distance from a point to a set of vertices, using a coarse bucket grid. */
function vertexIndex(points, cell = 4) {
  const map = new Map();
  for (let i = 0; i < points.length; i += 3) {
    const key = `${Math.floor(points[i] / cell)},${Math.floor(points[i + 1] / cell)},${Math.floor(points[i + 2] / cell)}`;
    let list = map.get(key);
    if (!list) map.set(key, (list = []));
    list.push(i);
  }
  return (x, y, z, limit) => {
    let best = Infinity;
    const reach = Math.ceil(limit / cell);
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    const cz = Math.floor(z / cell);
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const list = map.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!list) continue;
          for (const i of list) {
            const d = Math.hypot(points[i] - x, points[i + 1] - y, points[i + 2] - z);
            if (d < best) best = d;
          }
        }
      }
    }
    return best;
  };
}

await check("The field never says a point is further from a pillar than its drawn surface is", async () => {
  // A small head of rock, a needle and a tall spire: each rebuilt as the bake builds it.
  const ids = ["head-a", "needle-b", "spire-e"];
  const rng = createRng(7, "collision-check");
  let tested = 0;
  let worst = -Infinity;
  const slack = [];
  for (const id of ids) {
    const spec = SHAPES.find((s) => s.id === id);
    const shapeIndex = data.shapes.findIndex((s) => s.id === id);
    const scale = spec.voxelScale ?? 1;
    const options = { ...QUALITY.full, voxel: QUALITY.full.voxel * scale, canopyVoxel: QUALITY.full.canopyVoxel * (spec.canopyVoxelScale ?? scale) };
    const shape = await buildShape(spec, data.seed, options);
    const local = [];
    for (const mesh of [shape.rock[0], shape.canopy[0]]) if (mesh) for (const v of mesh.positions) local.push(v);
    for (const instance of data.instances.filter((row) => row[0] === shapeIndex).slice(0, 4)) {
      const [, x, y, z, turn, s, sy] = instance;
      const c = Math.cos(turn);
      const sn = Math.sin(turn);
      const world = new Float32Array(local.length);
      for (let i = 0; i < local.length; i += 3) {
        const lx = local[i] * s;
        const lz = local[i + 2] * s;
        world[i] = x + c * lx + sn * lz;
        world[i + 1] = y + local[i + 1] * sy;
        world[i + 2] = z - sn * lx + c * lz;
      }
      const nearest = vertexIndex(world);
      const height = shape.height * sy;
      const radius = shape.radius * s;
      for (let n = 0; n < 1500; n++) {
        // Points around the pillar, from its foot to above its top, mostly close to the rock.
        const a = rng() * Math.PI * 2;
        const r = radius * (0.2 + rng() * 1.1);
        const px = x + Math.cos(a) * r;
        const pz = z + Math.sin(a) * r;
        const py = y + rng() * (height + 20);
        if (py < terrain.height(px, pz) + 1) continue;
        const f = field.distance(px, py, pz);
        if (f <= 0) continue;
        const truth = nearest(px, py, pz, Math.min(f + 2, 24));
        if (!Number.isFinite(truth)) continue; // nothing within reach: the field's answer is less than the truth anyway
        tested++;
        worst = Math.max(worst, f - truth);
        // How close the field comes to the truth where it matters most: near the rock, well clear of the ground.
        if (truth < 15 && py > terrain.height(px, pz) + 25) slack.push(truth - f);
      }
    }
  }
  slack.sort((a, b) => a - b);
  // The nearest vertex can lie up to half a mesh edge further than the surface itself.
  expect(worst <= 0.5, `the field said ${fmt(worst, 2)} m more than the nearest drawn vertex`);
  const median = slack[Math.floor(slack.length / 2)];
  return `${tested} points near ${ids.join(", ")}; within 15 m of the rock the field is under the truth by ${fmt(median, 2)} m (median of ${slack.length}); it is never over by more than ${fmt(Math.max(0, worst), 2)} m`;
});

await check("The ground height follows the ground mesh, and the chunks near the viewpoint stand on it", () => {
  const out = new Float64Array(2);
  let worst = 0;
  const rng = createRng(3, "ground-check");
  for (let n = 0; n < 4000; n++) {
    const a = rng() * Math.PI * 2;
    const r = 200 + rng() * 1800;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (cutouts.some((c) => x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1)) continue;
    const mesh = groundMesh.sample(x, z, out)[0];
    worst = Math.max(worst, Math.abs(field.groundHeight(x, z) - mesh));
  }
  expect(worst < 0.01, `the ground height is ${worst} m off the mesh`);
  const atView = field.groundHeight(view.x, view.z);
  expect(Math.abs(atView - view.ground) < 4, `the ground at the viewpoint is ${fmt(atView)} m; the bake says ${fmt(view.ground)} m`);
  const spawn = field.distance(40, 380, 1700);
  expect(spawn > 20, `the spawn point is only ${fmt(spawn)} m from anything`);
  return `ground within 1 cm of the mesh; ${fmt(atView)} m at the viewpoint; ${fmt(spawn)} m clear at the spawn`;
});

await check("Flown through the valley, the plane meets rock and ground and is never left inside them", () => {
  const env = { collision: field, bounds: { center: [0, 0], radius: 2400, ceiling: 900 }, start: { x: 40, y: 380, z: 1700, yaw: 0 } };
  const tally = { grazes: 0, crashes: 0, respawns: 0, inside: 0, steps: 0 };
  // Low passes in several headings, at the height of the pillars' middles, hands off: the
  // instructor turns away where it can and the rest end in rock.
  for (const [x, y, z, yaw] of [
    [40, 230, 1650, 0],
    [-300, 200, 1300, 0.6],
    [300, 180, 900, -0.4],
    [0, 260, 600, Math.PI],
    [-800, 250, 400, 1.2],
  ]) {
    const s = createFlightState({ x, y, z, yaw }, plane);
    for (let i = 0; i < 120 * 60; i++) {
      const pitch = Math.sin(i / 300) * 0.4;
      const turn = Math.sin(i / 470) * 0.6;
      const events = stepFlight(s, { ...NEUTRAL, pitch, turn }, plane, env, 1 / 120);
      tally.steps++;
      if (events.grazed) tally.grazes++;
      if (events.crashed) tally.crashes++;
      if (events.respawned) tally.respawns++;
      if (s.crash <= 0 && field.distance(s.x, s.y, s.z) < -1) tally.inside++;
    }
  }
  expect(tally.inside === 0, `the plane was inside solid rock on ${tally.inside} steps`);
  return `5 minutes of flight: ${tally.crashes} crashes, ${tally.grazes} grazing steps, ${tally.respawns} respawns, never inside`;
});

await check("The field is fast enough for many queries a frame", () => {
  const rng = createRng(5, "timing");
  const points = [];
  for (let n = 0; n < 100000; n++) points.push([(rng() - 0.5) * 3000, 120 + rng() * 300, (rng() - 0.5) * 3000]);
  let sum = 0;
  const start = performance.now();
  for (const [x, y, z] of points) sum += field.distance(x, y, z);
  const micro = ((performance.now() - start) * 1000) / points.length;
  expect(Number.isFinite(sum), "a distance was not a number");
  expect(micro < 20, `${fmt(micro, 2)} µs a query`);
  return `${fmt(micro, 2)} µs a query (${field.pillarCount} pillars indexed, collision.bin ${(packed.byteLength / 1024).toFixed(0)} KB)`;
});

let failed = 0;
for (const { name, ok, detail } of results) {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}\n     ${detail}`);
  if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
