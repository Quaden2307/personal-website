#!/usr/bin/env node
// Checks the collision data of the canyon, of the volcano, of the ocean, of the glacier or of the warzone, against the land as it is drawn, without a browser.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tools/worldgen/canyon/check.mjs [--world volcano|ocean|glacier|warzone] [--out <folder>]
//
// It reads scenery.bin and collision.bin with the site's own readers (sim/worlds/canyon/data.ts) and builds the field
// as the world does (collision.ts). The truth is the distance to the very triangles that are drawn up close, and to the
// plants and boulders; on the volcano, to its lava and its basalt columns too;
// in the ocean and the warzone, to what is built there. The relics must stand on those triangles too. Prints one line per check and exits with 1 if any fails.
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { createRng } from "../lib/rng.mjs";
import { CLEAR, SAFE, toTriangle } from "./distance.mjs";
import { LATTICE, afloat, looseOf } from "./mesh.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { values: args } = parseArgs({ options: { world: { type: "string", default: "canyon" }, out: { type: "string" } } });
if (!["canyon", "volcano", "ocean", "glacier", "warzone"].includes(args.world)) throw new Error(`No world "${args.world}": there are canyon, volcano, ocean, glacier and warzone.`);
const volcano = args.world === "volcano";
const ocean = args.world === "ocean";
const glacier = args.world === "glacier";
const warzone = args.world === "warzone";
const folder = args.out ?? path.join(root, "public/sim", args.world);
const shape = await import(args.world === "canyon" ? "./shape.mjs" : `../${args.world}/shape.mjs`);
const { ARCHES } = shape;
// The site's sources leave the ending off what they import from beside them.
registerHooks({ resolve: (name, context, next) => next(/^\.\.?\//.test(name) && /\/sim\/.*\.ts$/.test(context.parentURL ?? "") && !path.extname(name) ? `${name}.ts` : name, context) });
const { readScenery, readLevel, readThings, readColumns, readDistances } = await import(path.join(root, "sim/worlds/canyon/data.ts"));
const { createCollisionField, WATER: RIVER } = await import(path.join(root, "sim/worlds/canyon/collision.ts"));
const { RELICS } = await import(path.join(root, "sim/worlds", args.world, "explore.ts"));
const { BOUNDS } = await import(path.join(root, "sim/worlds", args.world, "courses.ts"));
const { createFlightState, stepFlight } = await import(path.join(root, "sim/flight/model.ts"));
const { vehicles } = await import(path.join(root, "sim/flight/profile.ts"));
const { FOOT } = await import(path.join(root, "sim/flight/relics.ts"));
const unpack = async (name) => new Uint8Array(gunzipSync(await readFile(path.join(folder, name))));
const scenery = readScenery(await unpack("scenery.bin"));
/** The height of the river, of the sea (SEA in the worlds' index.ts), or of the frozen lake. */
const WATER = volcano || ocean || warzone ? 0 : glacier ? shape.LAKE : RIVER;
const { BUILT, offBuilt, withBuilt } = await import(path.join(root, "sim/worlds/ocean/built.ts"));
/** What is built there: the harbour and the wreck, or the ships. */
const built = ocean ? BUILT : warzone ? (await import(path.join(root, "sim/worlds/warzone/ships.ts"))).FLEET : [];
const bare = createCollisionField(readDistances(await unpack("collision.bin")), WATER);
const field = built.length ? withBuilt(bare, built) : bare;
const land = shape.createShape(1);

/** Nothing flies further from the middle than this (the world's radius), metres. */
const RADIUS = BOUNDS.radius;
/** Nor higher than this: the glacier's peaks go on above its ceiling and the plane's radius over that, and above the grids with them. */
const TOP = land.top ?? Infinity;
/** The field may be out by this much: positions are kept to a sixteenth of a metre. */
const SLACK = 0.1;
const CELL = 16;

// Every triangle drawn up close, and which of them lie in each cell of a grid.
const soups = [];
/** The triangles by what they are of, each as its list and its place in it, with the area of all up to and including it. */
const kinds = new Map();
const cells = new Map();
const key = (i, j, k) => (i + 512) * 1048576 + (j + 512) * 1024 + (k + 512);
/** Of the lists of triangles, those that close nothing in: the lava. */
const sheets = new Set();
/** Puts a list of triangles in, nine numbers each: what they are of is its `kind`, and with none no places are taken on them. Returns which it is. */
function add(soup, kind) {
  const s = soups.push(soup) - 1;
  if (kind && !kinds.has(kind)) kinds.set(kind, { at: [], sums: [], area: 0 });
  const all = kinds.get(kind) ?? { at: [], sums: [], area: 0 };
  for (let t = 0; t < soup.length; t += 9) {
    const [ax, ay, az, bx, by, bz] = [0, 1, 2, 3, 4, 5].map((c) => soup[t + 3 + c] - soup[t + (c % 3)]);
    all.area += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
    all.at.push(s, t);
    all.sums.push(all.area);
    const range = (a) => [Math.floor(Math.min(soup[t + a], soup[t + a + 3], soup[t + a + 6]) / CELL), Math.floor(Math.max(soup[t + a], soup[t + a + 3], soup[t + a + 6]) / CELL)];
    const [[i0, i1], [j0, j1], [k0, k1]] = [range(0), range(1), range(2)];
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const at = key(i, j, k);
      const list = cells.get(at);
      if (list) list.push(s, t);
      else cells.set(at, [s, t]);
    }
  }
  return s;
}
/** The finest triangles of a square, nine numbers each. */
const soupOf = (square) => {
  const { positions, indices } = readLevel(scenery, square.levels[0]);
  const soup = new Float32Array(indices.length * 3);
  indices.forEach((v, c) => {
    soup[c * 3] = square.x + positions[v * 4] * square.unit;
    soup[c * 3 + 1] = scenery.level + positions[v * 4 + 1] * square.unit;
    soup[c * 3 + 2] = square.z + positions[v * 4 + 2] * square.unit;
  });
  return soup;
};
for (const square of scenery.squares.filter((one) => one.zone === 0)) add(soupOf(square), "land");
if (volcano) {
  // A column's top is drawn a little narrower than its foot: taken here as wide as the foot, which is the nearer to any place.
  const columns = readColumns(scenery);
  const corner = (c, e) => [columns[c] + scenery.columns.radius * Math.sin((e * Math.PI) / 3), columns[c + 1] + scenery.columns.radius * Math.cos((e * Math.PI) / 3)];
  for (let c = 0; c < columns.length; c += 3) {
    const [x, z, top] = columns.subarray(c, c + 3);
    for (let e = 0; e < 6; e++) {
      const [[ax, az], [bx, bz]] = [corner(c, e), corner(c, e + 1)];
      add(Float32Array.of(x, top, z, ax, top, az, bx, top, bz, ax, top, az, ax, -8, az, bx, top, bz, bx, top, bz, ax, -8, az, bx, -8, bz), "columns");
    }
  }
  sheets.add(add(Float32Array.from(shape.lavaTriangles().flat(2)), "lava"));
}
for (const { solids } of built) for (const { triangles } of solids) add(Float32Array.from(triangles), "built");
// The land past the squares flown over, as far as anything here asks for it.
for (const square of scenery.squares.filter((one) => one.zone === 1 && one.levels[0])) {
  const soup = soupOf(square);
  const near = [];
  for (let t = 0; t < soup.length; t += 9) if ([0, 2].every((a) => Math.min(...[0, 3, 6].map((c) => Math.abs(soup[t + c + a]))) < RADIUS + 100)) near.push(...soup.subarray(t, t + 9));
  add(Float32Array.from(near), null);
}
/** The distance to the nearest triangle, or `limit` if none is nearer. */
function truth(x, y, z, limit) {
  let best = limit * limit;
  const r = (v, side) => Math.floor((v + side * limit) / CELL);
  for (let k = r(z, -1); k <= r(z, 1); k++) for (let j = r(y, -1); j <= r(y, 1); j++) for (let i = r(x, -1); i <= r(x, 1); i++) {
    const list = cells.get(key(i, j, k));
    for (let n = 0; list && n < list.length; n += 2) {
      const far = toTriangle(x, y, z, soups[list[n]], list[n + 1]);
      // A triangle thinned to a line has no distance.
      if (far < best) best = far;
    }
  }
  return Math.sqrt(best);
}
const rng = createRng(1, "canyon-check");
const KINDS = [...kinds.keys()];
/** A place on what is drawn of a kind, anywhere in the land flown over, every square metre of it as likely as any other. */
function onSurface(kind) {
  const { at, sums, area } = kinds.get(kind);
  for (;;) {
    const aim = rng() * area;
    let [low, high] = [0, sums.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sums[middle] > aim) high = middle;
      else low = middle + 1;
    }
    const [soup, t] = [soups[at[low * 2]], at[low * 2 + 1]];
    let [u, v] = [rng(), rng()];
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const p = [0, 1, 2].map((c) => soup[t + c] + (soup[t + 3 + c] - soup[t + c]) * u + (soup[t + 6 + c] - soup[t + c]) * v);
    if (Math.hypot(p[0], p[2]) < RADIUS && p[1] > WATER && p[1] < TOP) return p;
  }
}
/** The most the field says over the truth, at places up to 20 m off the rock; and how far under it, close by. */
function compare(distance, count) {
  let [worst, where, tested] = [-Infinity, null, 0];
  const under = [];
  while (tested < count) {
    // The land is most of what is flown by, so of every four places it has two or more.
    const p = onSurface(KINDS[tested % 4] ?? "land");
    const reach = 20 * rng() ** 2;
    const [a, b] = [rng() * Math.PI * 2, rng() * 2 - 1];
    const [x, y, z] = [p[0] + Math.cos(a) * Math.sqrt(1 - b * b) * reach, p[1] + b * reach, p[2] + Math.sin(a) * Math.sqrt(1 - b * b) * reach];
    if (land.at(land.column(x, z), y) < 0.5 || (built.length && offBuilt(x, y, z, 1, built) < 0)) continue;
    tested++;
    // The water is as hard as the rock, and not among the triangles.
    const real = Math.min(truth(x, y, z, 22), y - WATER);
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

if (args.world === "canyon")
  check("the river stands where it was cut", () => {
    expect(WATER === shape.WATER, `collision.ts has the water at ${WATER} m, shape.mjs at ${shape.WATER} m`);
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
  const says = [];
  for (const kind of KINDS) {
    const count = kind === "land" ? 600000 : 150000;
    let [worst, where] = [-Infinity, null];
    for (let n = 0; n < count; n++) {
      const p = onSurface(kind);
      const d = field.distance(...p);
      if (d > worst) [worst, where] = [d, p];
    }
    expect(worst <= SLACK, `${fmt(worst)} m of air on the ${kind} at ${where.map(fmt)}`);
    says.push(`${count} places on the ${kind}, the field at most ${fmt(worst)} m`);
  }
  return says.join("; ");
});
check("trees, bushes and boulders are hit", () => {
  // What grows on the islands is little and low, and the glacier carries stones only here and there.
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
  expect(count > (ocean || warzone ? 300 : glacier ? 500 : 1000) && worst < 0, `${count} of them, the field ${fmt(worst)} m at the middle of ${where}`);
  return `${count} of them, the field at most ${fmt(worst)} m at their middles`;
});
/** Whether a place well clear of all that is drawn is within it: as two of five lines up from there tell it, as the skirts at a square's edge throw the others out. */
const within = (x, y, z) => [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].filter(([dx, dz]) => depth(x + dx + 0.013, y, z + dz + 0.017) > 0).length > 1;
/** How many of the surfaces drawn over a place are left going up, less those entered. */
const depth = (x, y, z) => {
  let sum = 0;
  for (let j = Math.floor(y / CELL); j < 60; j++) {
    const list = cells.get(key(Math.floor(x / CELL), j, Math.floor(z / CELL))) ?? [];
    for (let n = 0; n < list.length; n += 2) {
      if (sheets.has(list[n])) continue;
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = soups[list[n]].subarray(list[n + 1], list[n + 1] + 9);
      const whole = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      const u = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / whole;
      const v = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / whole;
      const at = ay + (by - ay) * u + (cy - ay) * v;
      // A tall triangle is in a cell for each of its heights: counted in the one it is met in.
      if (u >= 0 && v >= 0 && u + v <= 1 && at > y && Math.floor(at / CELL) === j) sum += whole < 0 ? 1 : -1;
    }
  }
  return sum;
};
/** The boulders and the trees, each as the ball it is hit as (see build.mjs). */
const balls = scenery.squares.filter((square) => square.things).flatMap((square) => {
  const list = readThings(scenery, square);
  return square.things.kinds.flatMap((n, kind) => Array.from({ length: n }, () => kind)).map((kind, i) => [list[i * 4], list[i * 4 + 1] + (kind === 3 ? 0.2 : 0.75) * list[i * 4 + 3], list[i * 4 + 2], list[i * 4 + 3]]);
});
/** The places that stop the plane, by its own radius, though all that is drawn is `away`. */
const stops = (places, away) => {
  const wrong = [];
  for (const [x, y, z] of places) {
    if (Math.hypot(x, z) > RADIUS || y > TOP || y < WATER + away) continue;
    const felt = field.distance(x, y, z);
    if (felt <= CLEAR.plane && truth(x, y, z, away) >= away && !within(x, y, z) && !balls.some(([bx, by, bz, r]) => Math.hypot(x - bx, y - by, z - bz) - r < away)) wrong.push([x, y, z, felt]);
  }
  return wrong;
};
const told = (wrong) => `the plane is stopped by nothing at ${wrong.length} places, first at ${wrong[0]?.slice(0, 3).map(fmt)}: the field is ${fmt(wrong[0]?.[3] ?? 0)} m, and what is drawn ${fmt(wrong[0] ? truth(...wrong[0].slice(0, 3), 22) : 0)} m off`;
check("the plane is let through wherever all that is drawn is as far again as its radius, and the half metre kept off everything, away", () => {
  const away = CLEAR.plane * 2 + SAFE;
  const places = Array.from({ length: 400000 }, (_, n) => {
    const p = onSurface(KINDS[n % 4] ?? "land");
    const [a, b, out] = [rng() * Math.PI * 2, rng() * 2 - 1, away + rng() * 8];
    return [p[0] + Math.cos(a) * Math.sqrt(1 - b * b) * out, p[1] + b * out, p[2] + Math.sin(a) * Math.sqrt(1 - b * b) * out];
  });
  const wrong = stops(places, away);
  expect(!wrong.length, told(wrong));
  return `${places.length} places up to ${away + 8} m off the rock`;
});
check("nothing that is not drawn stops the plane in the last 100 m inside the edge of the world", () => {
  const { plane } = vehicles;
  const away = CLEAR.plane * 2 + SAFE;
  const top = Math.min(BOUNDS.ceiling, TOP);
  const places = Array.from({ length: 1000000 }, () => {
    const [a, out] = [rng() * Math.PI * 2, RADIUS - 100 * rng()];
    return [Math.cos(a) * out, WATER + away + rng() * (top - WATER - away), Math.sin(a) * out];
  });
  const wrong = stops(places, away);
  expect(!wrong.length, told(wrong));
  // And flown there with the controls let go: straight out from every half degree, and on along the edge it is held at.
  let met = 0;
  for (let n = 0; n < 2160; n++) {
    const [a, y] = [((n % 720) * Math.PI) / 360, WATER + 20 + rng() * (top - WATER - 40)];
    const start = { x: Math.cos(a) * (RADIUS - 100), y, z: Math.sin(a) * (RADIUS - 100), yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) + [0, 0.9, -0.9][Math.floor(n / 720)] };
    if (field.distance(start.x, y, start.z) < 20) continue;
    const s = createFlightState(start, plane);
    for (let i = 0; i < 480; i++) {
      const at = [s.x + s.vx / 120, s.y + s.vy / 120, s.z + s.vz / 120];
      const { grazed, crashed } = stepFlight(s, { turn: 0, pitch: 0, throttle: 0, strafe: 0, cameraYaw: 0, cameraPitch: 0 }, plane, { collision: field, bounds: BOUNDS, start }, 1 / 120);
      if (!grazed && !crashed) continue;
      met++;
      expect(Math.min(truth(...at, 22), at[1] - WATER) < away || within(...at), `flown from ${[start.x, y, start.z].map(fmt)} it is stopped at ${at.map(fmt)}, ${fmt(Math.hypot(at[0], at[2]))} m out, by nothing`);
      break;
    }
  }
  return `${places.length} places, and 2160 flights to the edge, of which ${met} met what is drawn there`;
});
if (glacier) {
  /** The pieces of rock drawn that are joined to nothing, by how much there is of each (m3): none is counted that reaches a square's edge, where the next square joins it. */
  const adrift = (soup, square) => {
    const ids = new Map(), to = [];
    const top = (a) => { while (to[a] !== a) a = to[a] = to[to[a]]; return a; };
    const corner = Uint32Array.from({ length: soup.length / 3 }, (_, c) => {
      const at = `${soup[c * 3]},${soup[c * 3 + 1]},${soup[c * 3 + 2]}`;
      if (!ids.has(at)) to.push(ids.set(at, to.length).get(at));
      return ids.get(at);
    });
    for (let c = 0; c < corner.length; c += 3) for (const o of [1, 2]) to[top(corner[c + o])] = top(corner[c]);
    const pieces = new Map();
    for (let c = 0; c < corner.length; c += 3) {
      const t = soup.subarray(c * 3, c * 3 + 9);
      const id = top(corner[c]);
      const piece = pieces.get(id) ?? pieces.set(id, { at: [...t.subarray(0, 3)], size: 0, edge: false }).get(id);
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = t.map((v, n) => v - piece.at[n % 3]);
      piece.size += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
      for (const o of [0, 3, 6]) if (Math.max(Math.abs(t[o] - square.x), Math.abs(t[o + 2] - square.z)) > square.size / 2 - land.fine.h) piece.edge = true;
    }
    return [...pieces.values()].filter(({ edge, size }) => !edge && size > 0);
  };
  const squares = scenery.squares.filter((one) => one.zone === 0);
  check("no rock hangs in the air on nothing", () => {
    // The thinning of the drawing may part a splinter from its foot; of that size it is taken for a stone.
    const all = squares.flatMap((square, n) => adrift(soups[n], square)).sort((a, b) => b.size - a.size);
    expect(!(all[0]?.size > 100), `${all.length} pieces, the largest ${fmt(all[0]?.size ?? 0)} m3 at ${all[0]?.at.map(fmt)}`);
    return `${all.length} splinters, the largest ${fmt(all[0]?.size ?? 0)} m3`;
  });
  check("the plane is let through wherever a piece that hung on nothing was left out", () => {
    const { h, hy } = land.fine;
    const list = [];
    for (let z = -2400; z < 2400; z += 400) for (let x = -2400; x < 2400; x += 400) list.push({ x, z, size: 400 });
    const pieces = looseOf(list.map((square) => afloat(land, square, h, hy)), h);
    const places = pieces.flat().map((key) => [((Math.floor(key / 1024) % 4096) - 2048) * h, LATTICE.low + (key % 1024) * hy, (Math.floor(key / 4194304) - 2048) * h]);
    expect(pieces.length > 50 && places.length > 1000, `only ${pieces.length} pieces and ${places.length} places to go by`);
    const wrong = stops(places, CLEAR.plane * 2);
    expect(!wrong.length, told(wrong));
    return `${places.length} places in ${pieces.length} pieces, over all ${list.length} squares`;
  });
}
if (glacier)
  check("the plane flown at a crest that had loose rock over it touches nothing before it is there", () => {
    const { plane } = vehicles;
    const start = { x: 746.667, y: 503, z: -2143.333, yaw: -Math.PI / 2 };
    const s = createFlightState(start, plane);
    const env = { collision: field, bounds: { center: [0, 0], radius: RADIUS, ceiling: TOP }, start };
    let steps = 0;
    for (; steps < 240; steps++) {
      const { grazed, crashed } = stepFlight(s, { turn: 0, pitch: 0, throttle: 0, strafe: 0, cameraYaw: 0, cameraPitch: 0 }, plane, env, 1 / 120);
      if (grazed || crashed) break;
    }
    const off = truth(s.x, s.y, s.z, 30);
    expect(off < plane.radius + 1.5, `it hits something on step ${steps + 1} at ${[s.x, s.y, s.z].map(fmt)}, ${fmt(off)} m from all that is drawn`);
    return `first touch on step ${steps + 1}, ${fmt(off)} m from what is drawn with a hull of ${plane.radius} m`;
  });
/** The middle of the way through the rock, each place with the height of its floor; only the part with a roof over it. */
const TUNNEL = volcano ? shape.TUBE.slice(2, 9) : ocean ? shape.channel.filter((_, i, { length }) => i > 14 && i < length - 15).map(([x, z]) => [x, z, 0]) : glacier ? shape.WAY.slice(2, 7) : [];
const tunnel = volcano ? "tube" : "cave";
if (TUNNEL.length) {
  // From the middle of the bore out to what is drawn, all round and all along: the surface met is the roof or a wall.
  /** The most air the field has on its roof and on its walls, and on how many places of each. */
  const inside = (distance) => {
    const found = { roof: [0, -Infinity, null], walls: [0, -Infinity, null] };
    for (let s = 0; s < TUNNEL.length - 1; s++) {
      const [[ax, az, ay], [bx, bz, by]] = [TUNNEL[s], TUNNEL[s + 1]];
      const long = Math.hypot(bx - ax, bz - az);
      for (let along = 0; along < long; along += 4) {
        const t = along / long;
        const from = [ax + (bx - ax) * t, ay + (by - ay) * t + shape.BORE.high * 0.45, az + (bz - az) * t];
        for (let i = 0; i <= 24; i++) {
          // From level on one side over the top to level on the other.
          const turn = (i / 24) * Math.PI;
          const way = [(Math.cos(turn) * (bz - az)) / long, Math.sin(turn), (-Math.cos(turn) * (bx - ax)) / long];
          let out = 0;
          let gap = Infinity;
          // Under the holes in the roof the way goes out into the sky.
          while (gap > 0.05 && out < 75) out += gap = truth(from[0] + way[0] * out, from[1] + way[1] * out, from[2] + way[2] * out, 20);
          if (gap > 0.05) continue;
          const p = from.map((v, c) => v + way[c] * out);
          const part = found[way[1] > 0.7 ? "roof" : "walls"];
          const d = distance(...p);
          part[0]++;
          if (d > part[1]) [part[1], part[2]] = [d, p];
        }
      }
    }
    return found;
  };
  check(`the ${tunnel}'s roof and its walls are hit from inside`, () => {
    const found = inside(field.distance);
    for (const [part, [count, worst, where]] of Object.entries(found)) expect(count > 1500 && worst <= SLACK, `${fmt(worst)} m of air on the ${part} at ${where?.map(fmt)}, of ${count} places`);
    return Object.entries(found).map(([part, [count, worst]]) => `${count} places on the ${part}, the field at most ${fmt(worst)} m`).join("; ");
  });
  check(`this check would see a piece of the ${tunnel}'s roof that is not hit`, () => {
    // 20 m of it along the way, over the bore's middle.
    const [hx, hz, from] = volcano ? [780, -470, 170] : ocean ? [-770, 330, 30] : [-76, 570, 76];
    const { roof } = inside((x, y, z) => (Math.hypot(x - hx, z - hz) < 10 && y > from ? 30 : field.distance(x, y, z)));
    expect(roof[1] > SLACK, "it did not");
    return `it sees ${fmt(roof[1])} m`;
  });
}
/** The most room there is at a place from one height to another. */
const room = (x, z, from, to) => {
  let most = -Infinity;
  for (let y = from; y < to; y += 2) most = Math.max(most, field.distance(x, y, z));
  return most;
};
if (warzone)
  check("the arches are open", () => {
    const rooms = ARCHES.map((arch) => room(arch.x, arch.z, WATER, WATER + arch.high));
    expect(Math.min(...rooms) > 20, `room of ${rooms.map(fmt)} m in the arches`);
    return `room of ${rooms.map(fmt).join(", ")} m`;
  });
if (volcano || ocean || glacier)
  check(`the arches and the ${tunnel} are open`, () => {
    const rooms = ARCHES.map((arch) => room(arch.x, arch.z, WATER, WATER + arch.high));
    const way = TUNNEL.filter((_, i) => !ocean || i % 10 === 0).map(([x, z, y]) => room(x, z, y, y + shape.BORE.high));
    expect(Math.min(...rooms) > 20 && Math.min(...way) > 15, `room of ${rooms.map(fmt)} m in the arches, ${way.map(fmt)} m in the ${tunnel}`);
    return `room of ${rooms.map(fmt).join(", ")} m in the arches, ${way.map(fmt).join(", ")} m down the ${tunnel}`;
  });
if (built.length) {
  check("what is built is hit by its faces and by nothing else", () => {
    let [count, worst] = [0, 0];
    for (let n = 0; n < 40000; n++) {
      const p = onSurface("built").map((v) => v + (rng() - 0.5) * 8);
      if (p[1] < 0 || offBuilt(...p, 20, built) < 0) continue;
      count++;
      let real = Infinity;
      for (const { solids } of built) for (const { ball, triangles } of solids) {
        if (Math.hypot(p[0] - ball[0], p[1] - ball[1], p[2] - ball[2]) - ball[3] > 8) continue;
        for (let t = 0; t < triangles.length; t += 9) real = Math.min(real, toTriangle(...p, triangles, t));
      }
      if (real < 64) worst = Math.max(worst, Math.abs(offBuilt(...p, 20, built) - Math.sqrt(real)));
    }
    expect(count > 10000 && worst < 0.05, `${fmt(worst)} m between what is felt and what is drawn`);
    return `${count} places up to 4 m from a wall, felt and drawn at most ${fmt(worst)} m apart`;
  });
}
if (volcano) {
  check("the lava is as hard as the rock", () => {
    // The streams run on under the sea's surface at their ends, where the sea is what is hit.
    let [count, worst] = [0, -Infinity];
    for (const { points } of [{ points: [[scenery.lava.lake.x, scenery.lava.lake.z, scenery.lava.lake.y]] }, ...scenery.lava.lines])
      for (const [x, z, y] of points) {
        if (y <= 0) continue;
        count++;
        worst = Math.max(worst, field.distance(x, y, z));
      }
    expect(count > 30 && worst <= SLACK, `${fmt(worst)} m of air on the lava, at ${count} places`);
    return `${count} places down the middle of it, the field at most ${fmt(worst)} m`;
  });
}
if (args.world === "canyon") check("the arches and the slot are open", () => {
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
/** The height of what is drawn under a place, or of the water. */
function drawnUnder(x, y, z) {
  let best = WATER;
  for (let j = Math.floor(y / CELL); j >= Math.floor((y - 30) / CELL); j--) {
    const list = cells.get(key(Math.floor(x / CELL), j, Math.floor(z / CELL))) ?? [];
    for (let n = 0; n < list.length; n += 2) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = soups[list[n]].subarray(list[n + 1], list[n + 1] + 9);
      const whole = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      const u = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / whole;
      const v = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / whole;
      if (!(u >= 0 && v >= 0 && u + v <= 1)) continue;
      const at = ay + (by - ay) * u + (cy - ay) * v;
      if (at < y && at > best) best = at;
    }
  }
  return best;
}
check("every relic stands on what is drawn, not over it and not sunk in it", () => {
  const foot = FOOT[RELICS.kind];
  // A cairn and an idol are broad below, and the frame of a bell more so; a float and a pole touch the ground in one place.
  const broad = { cairn: 1.1, idol: 1.1, bell: 2.6 }[RELICS.kind] ?? 0;
  const wrong = [];
  let [most, least] = [-Infinity, Infinity];
  for (const { id, position: [x, y, z] } of RELICS.spots) {
    const gaps = Array.from({ length: 9 }, (_, k) => y - foot - drawnUnder(x + (k && broad * Math.sin(k * Math.PI / 4)), y, z + (k && broad * Math.cos(k * Math.PI / 4))));
    const [under, sunk] = [Math.max(...gaps), -gaps[0]];
    [most, least] = [Math.max(most, under), Math.min(least, -sunk)];
    if (under > 0.1 || sunk > 1.2) wrong.push(`${id} has ${fmt(under)} m of air under it and is ${fmt(sunk)} m deep at its middle`);
  }
  expect(!wrong.length, wrong.join("; "));
  return `at most ${fmt(most)} m over it at any side, and at most ${fmt(-least)} m in it`;
});
check("the ground told under a place in the air is below it", () => {
  // The camera is kept over the ground told: a ground higher than the air it flies in would throw it up.
  let [worst, where, tested] = [-Infinity, null, 0];
  while (tested < 20000) {
    const p = onSurface(KINDS[tested % 4] ?? "land");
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
  const places = Array.from({ length: 1000 }, () => onSurface("land"));
  const from = performance.now();
  let sum = 0;
  for (let n = 0; n < 500000; n++) sum += field.distance(...places[n % 1000]);
  const each = ((performance.now() - from) * 1000) / 500000;
  expect(Number.isFinite(sum) && each < 2, `${each.toFixed(3)} microseconds`);
  return `${each.toFixed(3)} microseconds`;
});
process.exit(failed ? 1 : 0);
