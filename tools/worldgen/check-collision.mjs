#!/usr/bin/env node
// Checks the baked collision data and the runtime field built from it, without a browser.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tools/worldgen/check-collision.mjs [--out <folder>]
//
// It loads world.json and collision.bin from the bake folder (public/sim/zhangjiajie by
// default), rebuilds the ground mesh the same way the bake does, lays out the tree crowns
// that stand on it as the world does (sim/worlds/zhangjiajie/crownLayout.ts), builds the
// field exactly as the world does (sim/worlds/zhangjiajie/collision.ts), and then:
//   - rebuilds a few shapes and measures every sample point's true distance to their drawn
//     surface (the nearest vertex of the finest meshes), for each of their pillars in the
//     layout: the field must never say more than that;
//   - does the same for the crowns, from points on their surface, and measures how close
//     above them the field keeps;
//   - checks the ground height against the ground mesh;
//   - flies the plane through the valley with the field and counts what it hits;
//   - asks at places all round the rock and the ground, all of it, whether the plane is let through wherever everything
//     drawn up close (the finest meshes of pillars.glb, the ground and the crowns) is well away;
//   - asks the same all along the last 100 m inside the edge of the world, and flies there with the controls let go;
//   - times the field.
// Prints one line per check and exits with 1 if any fails.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { toTriangle } from "./canyon/distance.mjs";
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
const layout = await load("sim/worlds/zhangjiajie/crownLayout.ts");
const { BOUNDS } = await load("sim/worlds/zhangjiajie/courses.ts");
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
// The crowns as the world lays them out: everywhere on the ground but in the chunks.
const crownStart = performance.now();
const chunkAreas = data.shapes.filter((shape) => shape.box).map((shape) => [shape.box[0], shape.box[2], shape.box[3], shape.box[5]]);
const crownMap = new layout.CrownMap(groundMeshData.positions, groundMeshData.indices, chunkAreas);
const mapTime = performance.now() - crownStart;
const canopy = layout.canopyGrid(crownMap);
const canopyTime = performance.now() - crownStart - mapTime;
// The field as the world builds it, and one without the crowns for the checks of the rock and the ground.
const field = createCollisionField({ shapes: data.shapes, instances: data.instances, bytes: bytes.slice(), ground: groundMesh, canopy });
// (The field decodes its bytes in place, so each takes its own copy.)
const bareField = createCollisionField({ shapes: data.shapes, instances: data.instances, bytes: bytes.slice(), ground: groundMesh });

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
        const f = bareField.distance(px, py, pz);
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

/** A crown as the GPU draws it at full size where it grows (see crowns.ts), with its skirt, which reaches down to the ground all round: points on its surface every `spacing` metres or so, and its top. */
function crownSurface(crown, spacing) {
  // How big it is drawn there: how fully it grows, and bigger on steep ground.
  const grow = layout.drawnSize(crownMap, crown);
  if (grow <= 0) return null;
  const [sx, sy, sz] = crown.stretch;
  const foot = crownMap.sample(crownMap.foot, crown.x, crown.z) - layout.SINK + crown.lift * grow;
  const c = Math.cos(crown.turn);
  const s = Math.sin(crown.turn);
  const size = Math.max(sx, sy, sz) * grow * 1.25;
  // The last ring but one, under the rim; from there the skin goes straight to the skirt's own ring, wherever that hangs.
  const rim = Math.PI / 2 + 0.1;
  const rings = Math.ceil((size * rim) / spacing);
  const points = [];
  let top = -Infinity;
  for (let a = 0; a <= rings + 1; a++) {
    const skirt = a > rings;
    const polar = skirt ? layout.SKIRT_POLAR : (a / rings) * rim;
    const from = points.length;
    // As many on the skirt as on the rim over it.
    const around = Math.max(1, Math.ceil((2 * Math.PI * size * Math.sin(Math.min(polar, rim))) / spacing));
    for (let b = 0; b < around; b++) {
      const turn = (b / around) * Math.PI * 2;
      const x = Math.sin(polar) * Math.cos(turn);
      const y = Math.cos(polar);
      const z = Math.sin(polar) * Math.sin(turn);
      const k = layout.domeLumps(x, y, z);
      let ux = x * k;
      let uy = y * k;
      let uz = z * k;
      if (crown.conifer) {
        // The dome drawn out into a cone, as on the GPU.
        const level = Math.min(1, Math.max(-0.3, uy));
        const length = Math.max(Math.hypot(ux, uz), 1e-4);
        const taper = (1 - Math.max(level, 0)) ** layout.CONE_TAPER;
        ux = (ux / length) * taper;
        uz = (uz / length) * taper;
        uy = level;
      }
      const lx = ux * sx * grow;
      const ly = uy * sy * grow;
      const lz = uz * sz * grow;
      const [wx, wz] = [crown.x + lx * c + lz * s, crown.z + lz * c - lx * s];
      points.push(wx, skirt ? Math.min(foot + ly, crownMap.sample(crownMap.ground, wx, wz) - layout.SINK - 0.5) : foot + ly, wz);
      top = Math.max(top, foot + ly);
    }
    if (!skirt) continue;
    // Down the skirt, from the point of the rim the same way out.
    for (let low = from, high = from - around * 3; high < from; low += 3, high += 3) {
      const long = points[high + 1] - points[low + 1];
      for (let d = spacing; d < long; d += spacing) points.push(...[0, 1, 2].map((v) => points[high + v] + ((points[low + v] - points[high + v]) * d) / long));
    }
  }
  return { points, top, grow };
}

await check("The field never says a point is further from a crown than its drawn surface is, and keeps close above them", () => {
  const rng = createRng(11, "crown-check");
  const out = new Float64Array(2);
  let patches = 0;
  let tested = 0;
  let worst = -Infinity;
  const slack = [];
  const lidAbove = [];
  while (patches < 40) {
    // A crown somewhere in the valley, away from the chunks, where crowns grow fully.
    const a = rng() * Math.PI * 2;
    const r = 150 + rng() * 2000;
    const cx = Math.floor((Math.cos(a) * r) / layout.CELL);
    const cz = Math.floor((Math.sin(a) * r) / layout.CELL);
    const centre = layout.crownsAt(cx, cz);
    const surface = centre.map((crown) => crownSurface(crown, 0.35));
    if (surface.some((s) => !s || s.grow < 0.9)) continue;
    patches++;
    // Every crown that can reach the points tested, finely.
    const cloud = [];
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        for (const crown of layout.crownsAt(cx + dx, cz + dz)) {
          const s = crownSurface(crown, 0.35);
          if (s) for (const v of s.points) cloud.push(v);
        }
      }
    }
    const nearest = vertexIndex(Float32Array.from(cloud), 2);
    const crown = centre[0];
    const top = Math.max(...surface.map((s) => s.top));
    lidAbove.push(field.groundHeight(crown.x, crown.z) - top);
    const reach = Math.max(crown.stretch[0], crown.stretch[2]) * surface[0].grow * 1.25 + 6;
    for (let n = 0; n < 300; n++) {
      const px = crown.x + (rng() * 2 - 1) * reach;
      const pz = crown.z + (rng() * 2 - 1) * reach;
      const py = top - 8 + rng() * 22;
      if (py < groundMesh.sample(px, pz, out)[0] + 1) continue;
      const f = field.distance(px, py, pz);
      if (f <= 0) continue;
      const truth = nearest(px, py, pz, Math.min(f + 2, 16));
      // The field is exact for crowns nearer than six of its cells (13.5 m), and looks no further.
      if (!Number.isFinite(truth) || truth > 13) continue;
      tested++;
      worst = Math.max(worst, f - truth);
      if (truth < 10) slack.push(truth - f);
    }
  }
  slack.sort((a, b) => a - b);
  lidAbove.sort((a, b) => a - b);
  // Points on the surface every 0.35 m: the nearest can lie up to about 0.25 m further than the surface itself.
  expect(worst <= 0.3, `the field said ${fmt(worst, 2)} m more than the nearest point of a crown`);
  const median = slack[Math.floor(slack.length / 2)];
  const above = (q) => fmt(lidAbove[Math.floor(q * (lidAbove.length - 1))]);
  return (
    `${tested} points around ${patches} crowns; within 10 m of a crown the field is under the truth by ${fmt(median, 2)} m (median); ` +
    `over a crown's middle it is ${above(0.5)} m above its top (median, ${above(0.9)} m at 90%); ` +
    `the crown map took ${fmt(mapTime, 0)} ms and the canopy ${fmt(canopyTime, 0)} ms`
  );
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
    worst = Math.max(worst, Math.abs(bareField.groundHeight(x, z) - mesh));
  }
  expect(worst < 0.01, `the ground height is ${worst} m off the mesh`);
  const atView = bareField.groundHeight(view.x, view.z);
  expect(Math.abs(atView - view.ground) < 4, `the ground at the viewpoint is ${fmt(atView)} m; the bake says ${fmt(view.ground)} m`);
  const spawn = field.distance(40, 380, 1700);
  expect(spawn > 20, `the spawn point is only ${fmt(spawn)} m from anything`);
  return `ground within 1 cm of the mesh; ${fmt(atView)} m at the viewpoint; ${fmt(spawn)} m clear at the spawn`;
});

/** The finest meshes of pillars.glb by name, each as its triangles, nine numbers each, in the shape's own frame. */
async function finestMeshes() {
  await MeshoptDecoder.ready;
  const file = await readFile(path.join(args.out, "pillars.glb"));
  const long = file.readUInt32LE(12);
  const gltf = JSON.parse(file.subarray(20, 20 + long));
  const body = file.subarray(28 + long);
  const view = (accessor) => {
    const { count, byteStride, byteOffset = 0, byteLength, mode } = gltf.bufferViews[accessor.bufferView].extensions.EXT_meshopt_compression;
    const out = new Uint8Array(count * byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, count, byteStride, body.subarray(byteOffset, byteOffset + byteLength), mode);
    return { out, byteStride };
  };
  const meshes = new Map();
  for (const { name, mesh, translation: t, scale: s } of gltf.nodes) {
    if (!name?.endsWith("_lod0")) continue;
    const { attributes, indices } = gltf.meshes[mesh].primitives[0];
    const places = view(gltf.accessors[attributes.POSITION]);
    const at = new DataView(places.out.buffer);
    const order = view(gltf.accessors[indices]);
    const list = order.byteStride === 2 ? new Uint16Array(order.out.buffer) : new Uint32Array(order.out.buffer);
    const soup = new Float32Array(list.length * 3);
    list.forEach((v, c) => [0, 1, 2].forEach((a) => (soup[c * 3 + a] = (at.getInt16(v * places.byteStride + a * 2, true) / 32767) * s[a] + t[a])));
    meshes.set(name.slice(0, -5), soup);
  }
  return meshes;
}

/** Triangles found by where they are, and a place on them, every square metre as likely as any other. */
class Drawn {
  cells = new Map();
  sums = [];
  constructor(soup, cell = 16) {
    Object.assign(this, { soup, cell });
    let area = 0;
    for (let t = 0; t < soup.length; t += 9) {
      const [ax, ay, az, bx, by, bz] = [0, 1, 2, 3, 4, 5].map((c) => soup[t + 3 + c] - soup[t + (c % 3)]);
      this.sums.push((area += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2));
      const [[i0, i1], [j0, j1], [k0, k1]] = [0, 1, 2].map((a) => [Math.min, Math.max].map((of) => Math.floor(of(soup[t + a], soup[t + a + 3], soup[t + a + 6]) / cell)));
      for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const key = `${i},${j},${k}`;
        if (!this.cells.get(key)?.push(t)) this.cells.set(key, [t]);
      }
    }
  }
  /** How far the nearest is from a place, or `limit` if none is nearer, all of them drawn `s` times as wide and `sy` times as high. */
  near(x, y, z, limit, s = 1, sy = 1) {
    const range = (v, by) => [Math.floor((v - limit) / by / this.cell), Math.floor((v + limit) / by / this.cell)];
    const [[i0, i1], [j0, j1], [k0, k1]] = [range(x, s), range(y, sy), range(z, s)];
    const big = new Float32Array(9);
    let least = limit * limit;
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++)
      for (const t of this.cells.get(`${i},${j},${k}`) ?? []) {
        for (let c = 0; c < 9; c++) big[c] = this.soup[t + c] * (c % 3 === 1 ? sy : s);
        const far = toTriangle(x, y, z, big, 0);
        // A triangle thinned to a line has no distance.
        if (far < least) least = far;
      }
    return Math.sqrt(least);
  }
  /** How many of the surfaces straight over a place are left going up, less those entered. */
  over(x, y, z) {
    const { soup } = this;
    let sum = 0;
    for (let j = Math.floor(y / this.cell); j < 60; j++)
      for (const t of this.cells.get(`${Math.floor(x / this.cell)},${j},${Math.floor(z / this.cell)}`) ?? []) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = soup.subarray(t, t + 9);
        const whole = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
        const u = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / whole;
        const v = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / whole;
        const at = ay + (by - ay) * u + (cy - ay) * v;
        if (u >= 0 && v >= 0 && u + v <= 1 && at > y && Math.floor(at / this.cell) === j) sum += whole < 0 ? 1 : -1;
      }
    return sum;
  }
  somewhere(rng) {
    const aim = rng() * this.sums[this.sums.length - 1];
    let [low, high] = [0, this.sums.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.sums[middle] > aim) high = middle;
      else low = middle + 1;
    }
    let [u, v] = [rng(), rng()];
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const t = low * 9;
    return [0, 1, 2].map((c) => this.soup[t + c] + (this.soup[t + 3 + c] - this.soup[t + c]) * u + (this.soup[t + 6 + c] - this.soup[t + c]) * v);
  }
}

const meshes = await finestMeshes();
const drawn = data.shapes.map(({ id }) => [`rock_${id}`, `canopy_${id}`].map((name) => meshes.get(name)).filter(Boolean).map((soup) => new Drawn(soup)));
// Only the ground flown over: it goes on to the horizon.
const under = Array.from({ length: groundMeshData.indices.length / 3 }, (_, t) => t * 3).filter((t) => [0, 2].every((a) => Math.abs(groundMeshData.positions[groundMeshData.indices[t] * 3 + a]) < 2500));
const plain = new Drawn(Float32Array.from(under.flatMap((t) => [0, 1, 2].flatMap((c) => [0, 1, 2].map((a) => groundMeshData.positions[groundMeshData.indices[t + c] * 3 + a])))), 32);
const stands = data.instances.map(([shape, x, y, z, turn, s, sy]) => ({ shape, x, y, z, c: Math.cos(turn), n: Math.sin(turn), s, sy, reach: data.shapes[shape].radius * s }));
/** A place in a pillar's own frame, still at its size in the world. */
const into = ({ x, y, z, c, n }, p) => [c * (p[0] - x) - n * (p[2] - z), p[1] - y, n * (p[0] - x) + c * (p[2] - z)];
/** How far all that is drawn of the rock and the ground is from a place, or `limit` if it is further, or of some pillars alone; and whether the place is within one. */
const drawnFrom = (p, limit, some = stands) => {
  let least = some === stands ? plain.near(...p, limit) : limit;
  let within = false;
  for (const stand of some) {
    if (Math.hypot(p[0] - stand.x, p[2] - stand.z) > stand.reach + limit + 20) continue;
    const q = into(stand, p);
    for (const part of drawn[stand.shape]) least = part.near(...q, least, stand.s, stand.sy);
    // As two of five lines up from there tell it.
    const [rock] = drawn[stand.shape];
    within ||= [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].filter(([dx, dz]) => rock.over((q[0] + dx + 0.013) / stand.s, q[1] / stand.sy, (q[2] + dz + 0.017) / stand.s) > 0).length > 1;
  }
  return { least, within };
};
/** Places from `near` to `far` metres off the pillars, each of them as likely as any other, and off the ground, which has one in four. */
function* around(rng, count, near, far) {
  const out = new Float64Array(2);
  for (let n = 0; n < count; n++) {
    let p;
    if (n % 4) {
      const { shape, x, y, z, c, n: sn, s, sy } = stands[Math.floor(rng() * stands.length)];
      const q = drawn[shape][Math.floor(rng() * drawn[shape].length)].somewhere(rng);
      p = [x + (c * q[0] + sn * q[2]) * s, y + q[1] * sy, z + (c * q[2] - sn * q[0]) * s];
    } else p = plain.somewhere(rng);
    const [a, b, reach] = [rng() * Math.PI * 2, rng() * 2 - 1, near + rng() * (far - near)];
    p = [p[0] + Math.cos(a) * Math.sqrt(1 - b * b) * reach, p[1] + b * reach, p[2] + Math.sin(a) * Math.sqrt(1 - b * b) * reach];
    if (Math.hypot(p[0], p[2]) < 2400 && p[1] > groundMesh.sample(p[0], p[2], out)[0]) yield p;
  }
}

await check("And by the triangles themselves, of every pillar, all over", () => {
  // The chunks and the ground are told from their height under a place, and not from a steep crown beside it.
  const pillars = stands.filter(({ shape }) => data.shapes[shape].kind !== "chunk");
  let [worst, where, tested] = [-Infinity, null, 0];
  for (const p of around(createRng(17, "all-drawn"), 60000, 0, 12)) {
    const felt = bareField.distance(...p);
    if (felt <= 0) continue;
    tested++;
    const over = felt - drawnFrom(p, 20, pillars).least;
    if (over > worst) [worst, where] = [over, p];
  }
  expect(worst <= 0.1, `the field said ${fmt(worst, 2)} m more than there is at ${where.map((v) => fmt(v, 2))}`);
  return `${tested} places up to 12 m off them, the field at most ${fmt(worst, 2)} m over`;
});

// A metre more than the baked worlds are held to (canyon/check.mjs): the cliff blocks' samples are 4.3 m apart and 8.6 m upward.
const AWAY = plane.radius * 2 + 1.5;
/** Whether all that is drawn is AWAY or more from a place, and it is not in rock. The crowns are as drawn, with their skirts, which hang to the ground under them all round (see crowns.ts). */
const inTheOpen = (p) => {
  const { least, within } = drawnFrom(p, AWAY);
  if (within || least < AWAY) return false;
  // A crown is felt as columns 2.25 m wide, down from its highest in each.
  const wider = AWAY + 2.25 * Math.SQRT2;
  const [cx, cz] = [p[0], p[2]].map((v) => Math.floor(v / layout.CELL));
  const wide = Math.ceil((wider + 12) / layout.CELL);
  for (let dz = -wide; dz <= wide; dz++) for (let dx = -wide; dx <= wide; dx++) for (const crown of layout.crownsAt(cx + dx, cz + dz)) {
    const points = crownSurface(crown, 0.8)?.points ?? [];
    for (let i = 0; i < points.length; i += 3) if (Math.hypot(points[i] - p[0], points[i + 1] - p[1], points[i + 2] - p[2]) < wider) return false;
  }
  return true;
};
/** Of the places, those where the plane is stopped by nothing drawn: none, or this throws. */
const openTo = (places) => {
  const wrong = [];
  for (const p of places) {
    const felt = field.distance(...p);
    if (felt <= plane.radius && inTheOpen(p)) wrong.push([...p, felt]);
  }
  expect(!wrong.length, `the plane is stopped by nothing at ${wrong.length} places, first at ${wrong[0]?.slice(0, 3).map((v) => fmt(v, 2))}, where the field is ${fmt(wrong[0]?.[3] ?? 0, 2)} m`);
};
/** Flies with the controls let go until something is touched, and returns where, or null after `seconds`: touched in the open, this throws. */
const letGo = (start, seconds) => {
  const s = createFlightState(start, plane);
  for (let i = 0; i < 120 * seconds; i++) {
    const at = [s.x + s.vx / 120, s.y + s.vy / 120, s.z + s.vz / 120];
    const { grazed, crashed } = stepFlight(s, NEUTRAL, plane, { collision: field, bounds: BOUNDS, start }, 1 / 120);
    if (!grazed && !crashed) continue;
    expect(!inTheOpen(at), `let go at ${[start.x, start.y, start.z].map((v) => fmt(v, 2))}, the plane is stopped after ${i + 1} steps at ${at.map((v) => fmt(v, 2))} by nothing`);
    return at;
  }
  return null;
};

await check("The plane is let through wherever all that is drawn is as far again as its radius, and a metre and a half, away", () => {
  const count = 400000;
  openTo(around(createRng(13, "open-air"), count, AWAY, AWAY + 8));
  return `${count} places up to ${AWAY + 8} m off the rock and the ground, stopped by nothing at none`;
});

await check("Nor is it stopped short of the crowns on the steep slope where it once was", () => {
  // At (1155, 152, -242.5) the widest lump of a crown 24 m off was felt all round it.
  const at = letGo({ x: 1155.375, y: 152, z: -392.45, yaw: Math.PI }, 4);
  expect(at && at[2] > -241, `it is stopped at ${at?.map((v) => fmt(v, 2))}`);
  return `it flies on to the crown's skirt at ${at.map((v) => fmt(v, 1))}`;
});

await check("Nothing that is not drawn stops the plane in the last 100 m inside the edge of the world", () => {
  const rng = createRng(19, "edge");
  const count = 300000;
  const out = new Float64Array(2);
  const ring = function* () {
    for (let n = 0; n < count; n++) {
      const [a, r] = [rng() * Math.PI * 2, BOUNDS.radius - 100 * rng()];
      const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
      const ground = groundMesh.sample(x, z, out)[0];
      // Half of them low, by the crowns; the rest up to the ceiling.
      yield [x, ground + AWAY + rng() * (n % 2 ? 50 : Math.max(50, BOUNDS.ceiling - ground)), z];
    }
  };
  openTo(ring());
  let met = 0;
  for (let n = 0; n < 720; n++) {
    const a = (n * Math.PI) / 360;
    const [x, z] = [Math.cos(a) * (BOUNDS.radius - 100), Math.sin(a) * (BOUNDS.radius - 100)];
    const y = groundMesh.sample(x, z, out)[0] + 40 + rng() * 200;
    if (y > BOUNDS.ceiling - 20 || field.distance(x, y, z) < 20) continue;
    if (letGo({ x, y, z, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) + [0, 0.9, -0.9][n % 3] }, 4)) met++;
  }
  return `${count} places, and 720 flights to the edge, of which ${met} met what is drawn there`;
});

await check("Flown through the valley, the plane meets rock and ground and is never left inside them", () => {
  const env = { collision: field, bounds: BOUNDS, start: { x: 40, y: 380, z: 1700, yaw: 0 } };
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
