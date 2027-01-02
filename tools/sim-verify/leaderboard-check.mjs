#!/usr/bin/env node
// Checks the leaderboard: what the server takes and refuses, and what it keeps.
//
// Everything that is written is written here, in files in a temporary folder: by
// the handlers and the store, with a clock set by hand, and by the site's own
// route. The running site is then asked over HTTP only for what leaves its
// boards alone (reads, and runs it must refuse), so no visitor's time is at risk.
//
//   npm run dev                                  (in one terminal)
//   npm run sim:leaderboard-check
//   npm run sim:leaderboard-check -- --url http://localhost:3001
//
// Prints one line per check and exits with 1 if any of them fails.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({ options: { url: { type: "string", default: "http://localhost:3000" } } });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// The site's imports leave out ".ts" and write the root as "@", which its bundler knows and Node does not. Anything
// outside the site's own files, three.js above all, must not be asked for.
const asked = new Set();
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("node:") || !/\.ts(\?|$)/.test(context.parentURL ?? "")) return next(specifier, context);
    asked.add(specifier);
    const file = specifier.startsWith("@/") ? pathToFileURL(path.join(root, specifier.slice(2))).href : new URL(specifier, context.parentURL).href;
    return next(`${file}.ts`, context);
  },
});
const load = (file, query = "") => import(pathToFileURL(path.join(root, file)).href + query);
const { createHandlers, POSTS } = await load("lib/leaderboard/handlers.ts");
const { FileStore, MOST } = await load("lib/leaderboard/store.ts");
const { cleanName, generatedName, isPilotId } = await load("lib/leaderboard/names.ts");
const { isBlocked } = await load("lib/leaderboard/blocklist.ts");
const { LEVELS, gameFinished, lockOf, medalsOf } = await load("sim/worlds/levels.ts");
const { SCHOOL } = await load("sim/worlds/zhangjiajie/school.ts");
const { CHALLENGES, DAILY_GRACE, dailyAt, mayBegin } = await load("sim/worlds/daily.ts");
/** Every level's courses, Zhangjiajie's first. */
const COURSES = LEVELS.flatMap((level) => level.courses);
const { bestKey, medalTimes, quickestTime } = await load("sim/flight/course.ts");
const { vehicles } = await load("sim/flight/profile.ts");
const { mostPoints } = await load("sim/flight/closeCall.ts");

const folder = await mkdtemp(path.join(tmpdir(), "leaderboard-check-"));
let files = 0;
const freshFile = () => path.join(folder, String(files++), "leaderboard.json");

const [course, other] = COURSES;
const gates = course.gates.length;
/** Times at every gate for a run this long. */
const splitsFor = (timeMs, count = gates) => Array.from({ length: count }, (_, i) => (i === count - 1 ? timeMs : i * 1000));
const runOf = (pilotId, name, timeMs, more = {}) => ({ courseId: course.id, vehicle: "plane", timeMs, splitsMs: splitsFor(timeMs), name, pilotId, ...more });

/** A server of its own over `file`, asked as the page asks, on Vercel or not. */
function server(file = freshFile(), { vercel = false } = {}) {
  const clock = { now: 1_000_000 };
  const was = process.env.VERCEL;
  if (vercel) process.env.VERCEL = "1";
  else delete process.env.VERCEL;
  const { GET, POST, PUT } = createHandlers(new FileStore(file), () => clock.now);
  if (was === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = was;
  const answer = async (response) => ({ status: response.status, body: await response.json(), headers: response.headers });
  return {
    file,
    clock,
    post: async (body, { type = "application/json", headers = {}, put = false } = {}) =>
      answer(await (put ? PUT : POST)(new Request("http://test/api/leaderboard", { method: put ? "PUT" : "POST", headers: { ...(type && { "content-type": type }), ...headers }, body: typeof body === "string" || body instanceof ReadableStream ? body : JSON.stringify(body), duplex: "half" }))),
    get: async (query) => answer(await GET(new Request(`http://test/api/leaderboard?${new URLSearchParams(query)}`))),
  };
}
const board = { course: course.id, vehicle: "plane" };

const results = [];
async function check(name, run) {
  try {
    results.push({ name, ok: true, detail: (await run()) ?? "" });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
}

await check("Every kind of run that could not have been flown, or is not one, is refused, and leaves nothing behind", async () => {
  const site = server();
  const id = randomUUID();
  const good = runOf(id, "Ada", 48_000);
  const swapped = splitsFor(48_000);
  [swapped[3], swapped[4]] = [swapped[4], swapped[3]];
  const floor = (vehicle) => Math.ceil(quickestTime(course, vehicles[vehicle]) * 1000);
  const cases = [
    ["an unknown course", { ...good, courseId: "zhangjiajie/nowhere" }],
    // As long and with as many gates as the lesson has, so that only what it is can be refused.
    ...SCHOOL.map(({ course }) => [`the lesson ${course.name}`, { ...good, courseId: course.id, timeMs: 30_000, splitsMs: splitsFor(30_000, course.gates.length) }]),
    ["a course named __proto__", { ...good, courseId: "__proto__" }],
    ["an unknown vehicle", { ...good, vehicle: "rocket" }],
    ["a vehicle named constructor", { ...good, vehicle: "constructor" }],
    ["a vehicle in a list", { ...good, vehicle: ["plane"] }],
    ["a split too few", { ...good, splitsMs: splitsFor(48_000, gates - 1) }],
    ["a split too many", { ...good, splitsMs: splitsFor(48_000, gates + 1) }],
    ["no splits", { ...good, splitsMs: undefined }],
    ["splits that are no list", { ...good, splitsMs: { length: gates } }],
    ["splits out of order", { ...good, splitsMs: swapped }],
    ["two splits alike", { ...good, splitsMs: splitsFor(48_000).with(4, 3000) }],
    ["a split that is text", { ...good, splitsMs: splitsFor(48_000).with(4, "4000") }],
    ["a split that is no whole number", { ...good, splitsMs: splitsFor(48_000).with(4, 4000.5) }],
    ["a first split after 0", { ...good, splitsMs: splitsFor(48_000).with(0, 10) }],
    ["a last split that is not the time", { ...good, splitsMs: splitsFor(47_990) }],
    ["a time that is no whole number", runOf(id, "Ada", 48_000.5)],
    ["a time that is text", { ...good, timeMs: "48000" }],
    ["no time", { ...good, timeMs: null }],
    ["a time nothing could fly", runOf(id, "Ada", floor("plane") - 1)],
    ["a time over ten minutes", runOf(id, "Ada", 600_010)],
    ["a negative time", runOf(id, "Ada", -48_000)],
    ["a pilot id that is no UUID", { ...good, pilotId: "me" }],
    ["no pilot id", { ...good, pilotId: undefined }],
    ["a name too short", { ...good, name: "A" }],
    ["a name too long", { ...good, name: "A".repeat(17) }],
    ["a name with markup", { ...good, name: "<b>Ada</b>" }],
    ["a name that is no text", { ...good, name: { toString: "Ada" } }],
    ["a list", [good]],
    ["null", "null"],
    ["text that is no JSON", "{"],
    ["an empty body", ""],
  ];
  for (const [what, body] of cases) {
    const { status, body: said } = await site.post(body);
    assert.equal(status, 400, `${what} was answered ${status}`);
    assert.deepEqual(Object.keys(said), ["error"], `${what}: the answer holds ${Object.keys(said)}`);
    assert.ok(!/rocket|nowhere|<b>/.test(JSON.stringify(said)), `${what} was sent back: ${said.error}`);
  }
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonp", null]) {
    assert.equal((await site.post(JSON.stringify(good), { type })).status, 415, `a body sent as ${type} was not refused`);
  }
  const long = JSON.stringify({ ...good, more: "x".repeat(2048) });
  assert.equal((await site.post(long)).status, 413, "a body over 2 KB was taken");
  const bytes = new TextEncoder().encode(long);
  const inPieces = new ReadableStream({ start: (pipe) => (pipe.enqueue(bytes.slice(0, 1500)), pipe.enqueue(bytes.slice(1500)), pipe.close()) });
  assert.equal((await site.post(inPieces)).status, 413, "a body over 2 KB that does not say how long it is was taken");
  assert.equal((await site.post(JSON.stringify({ ...good, more: "é".repeat(1000) }))).status, 413, "the body is counted in letters, not bytes");
  assert.ok(!existsSync(site.file), "a refused run was written");
  for (const query of [{}, { course: course.id }, { ...board, vehicle: "toString" }, { ...board, course: "x" }, { ...board, pilot: "me" }, { ...board, pilot: "" }]) {
    assert.equal((await site.get(query)).status, 400, `the query ${JSON.stringify(query)} was taken`);
  }
  // At the very edges of what is plausible, and with the charset browsers may add.
  assert.equal((await site.post(runOf(id, "Ada", 600_000), { type: "Application/JSON; charset=utf-8" })).status, 200, "ten minutes flat was refused");
  assert.equal((await site.post(runOf(id, "Ada", floor("plane")))).status, 200, "the quickest there could be was refused");
  // What was taken when the limit was 70% of gold still is.
  assert.equal((await site.post(runOf(id, "Ada", 35_000))).status, 200, "35 s was refused");
  // The carpet is slower.
  assert.equal((await site.post(runOf(id, "Ada", 40_000, { vehicle: "carpet" }))).status, 400, "the carpet was let fly as fast as the plane");
  return `${cases.length} bad runs, 4 types, 3 long bodies and 6 bad queries refused; ${floor("plane") / 1000} s and 600 s taken, a thousandth less and 600.01 s not`;
});

await check("Every course has a board in every vehicle: the quickest runs flown by script are taken, and what no vehicle could fly is not", async () => {
  // The quickest that tools/sim-verify/flight-check.mjs flies: plane, carpet and dragon. The judge's own carpet was round Lantern Festival in 64.02 s.
  const quickest = {
    "valley-loop": [44.89, 75.9, 53.66],
    "pillar-slalom": [44.8, 62.95, 48.89],
    "updraft-alley": [43.01, 68.69, 50.05],
    "stone-needles": [47.07, 66.17, 53.48],
    "lantern-festival": [52.7, 64.02, 54.17],
    "river-run": [51.96, 88.38, 61.6],
    arches: [58.84, 96.69, 70.43],
    "rim-thermals": [73.2, 105.87, 78.35],
    "black-coast": [66.2, 112.46, 77.36],
    "fire-tube": [63.51, 107.17, 78.32],
    "crater-rim": [66.02, 106.31, 75.33],
    "low-water": [61.42, 103.73, 73.02],
    "wreck-and-cave": [69.98, 115.49, 81.61],
    "into-the-storm": [90.81, 152.01, 107.66],
    "black-ice": [60.34, 97.69, 70.58],
    "jet-stream": [76.55, 120.5, 87.27],
    "under-the-seracs": [86.5, 129.78, 94.84],
    "picket-line": [43.3, 64.91, 47.09],
    "flight-deck": [65.04, 105.14, 74.71],
    "the-flagship": [88.15, 137.55, 101.89],
  };
  let taken = 0;
  let least = Infinity;
  for (const each of COURSES) {
    // A server each: one lets through only so many posts a minute.
    const site = server();
    for (const [i, vehicle] of ["plane", "carpet", "dragon"].entries()) {
      const post = async (timeMs) => (await site.post(runOf(randomUUID(), "Ada", timeMs, { courseId: each.id, vehicle, splitsMs: splitsFor(timeMs, each.gates.length) }))).status;
      const timeMs = Math.round(quickest[each.id.split("/")[1]][i] * 1000);
      assert.equal(await post(timeMs), 200, `${timeMs / 1000} s on ${each.name} in the ${vehicle} was refused`);
      assert.equal(await post(Math.round(timeMs * 0.85)), 200, `a run 15% quicker than any flown on ${each.name} in the ${vehicle} was refused`);
      const floor = Math.ceil(quickestTime(each, vehicles[vehicle]) * 1000);
      assert.equal(await post(floor - 1), 400, `${(floor - 1) / 1000} s on ${each.name} in the ${vehicle} was taken`);
      assert.equal(await post(floor), 200, `${floor / 1000} s on ${each.name} in the ${vehicle} was refused`);
      // By hand, and not by the same sum: the straight ways between the rings at twice the vehicle's top speed.
      const straight = each.gates.slice(1).reduce((sum, { position }, n) => sum + Math.hypot(...position.map((v, k) => v - each.gates[n].position[k])), 0);
      assert.equal(await post(Math.round((straight / (2 * vehicles[vehicle].maxSpeed)) * 1000)), 400, `${each.name} at twice the ${vehicle}'s top speed was taken`);
      least = Math.min(least, timeMs / floor);
      taken++;
    }
  }
  return `${taken} boards; the quickest flown are at least ${Math.round((least - 1) * 100)}% over what is refused`;
});

await check("A board is in order, with a row for each pilot, and only a faster run replaces theirs", async () => {
  const site = server();
  const ids = Array.from({ length: 25 }, () => randomUUID());
  // In no order.
  for (let i = 0; i < ids.length; i++) {
    const { status, body } = await site.post(runOf(ids[i], `Flyer ${i}`, 50_000 + ((i * 7) % 25) * 100));
    assert.equal(status, 200);
    assert.equal(body.you.total, i + 1);
  }
  const top = (await site.get(board)).body;
  assert.equal(top.rows.length, 20, `${top.rows.length} rows came back`);
  assert.equal(top.you, null);
  top.rows.forEach((row, i) => {
    assert.equal(row.rank, i + 1);
    assert.equal(row.timeMs, 50_000 + i * 100);
    assert.deepEqual(Object.keys(row).sort(), ["at", "name", "rank", "timeMs"], `a row gives away ${Object.keys(row)}`);
  });
  assert.ok(!ids.some((id) => JSON.stringify(top).includes(id)), "a board gives away a pilot's id");
  const last = ids[ids.findIndex((_, i) => (i * 7) % 25 === 24)];
  const theirs = (await site.get({ ...board, pilot: last })).body.you;
  assert.deepEqual([theirs.rank, theirs.total, theirs.timeMs], [25, 25, 52_400]);
  // Slower, and level: nothing changes, the name and the day included.
  site.clock.now += 1000;
  for (const time of [52_500, 52_400]) {
    const { body } = await site.post(runOf(last, "Renamed", time));
    assert.deepEqual(body.you, theirs, `a run of ${time} changed the row to ${JSON.stringify(body.you)}`);
  }
  // Faster: into the middle, with the two either side.
  const { body } = await site.post(runOf(last, "Renamed", 50_450));
  assert.deepEqual([body.you.rank, body.you.total, body.you.name, body.you.at], [6, 25, "Renamed", site.clock.now]);
  assert.deepEqual(body.around.map((row) => row.rank), [4, 5, 6, 7, 8]);
  // Level with another pilot: the earlier stays ahead.
  const tied = (await site.post(runOf(randomUUID(), "Tied", 50_000))).body;
  assert.equal(tied.you.rank, 2);
  assert.deepEqual(tied.around.map((row) => row.rank), [1, 2, 3, 4, 5]);
  // Other boards know nothing of it.
  assert.equal((await site.get({ ...board, vehicle: "dragon" })).body.rows.length, 0);
  assert.equal((await site.get({ ...board, course: other.id })).body.rows.length, 0);
  // Another server over the same file finds the same.
  assert.deepEqual((await server(site.file).get(board)).body, (await site.get(board)).body);
  return "25 pilots, 20 rows shown, slower and level runs left the row alone, a faster one moved it from 25th to 6th";
});

await check("Many runs at once all go in", async () => {
  const site = server();
  await Promise.all(Array.from({ length: 50 }, (_, i) => site.post(runOf(randomUUID(), "Crowd", 50_000 + i * 10))));
  const held = JSON.parse(await readFile(site.file, "utf8"));
  assert.equal(held[`${course.id}:plane`].length, 50);
  assert.deepEqual(await readdir(path.dirname(site.file)), ["leaderboard.json"], "a file half written was left");
  return "50 posts together, 50 rows, no file left over";
});

await check("What a run or a board is answered with is of one moment, however many come at once", async () => {
  const site = server();
  // Each faster than those before it, so that every one moves the rows the others are answered with.
  const pilots = Array.from({ length: 40 }, (_, i) => ({ id: randomUUID(), name: `Racer ${i}`, timeMs: 60_000 - i * 100 }));
  const answers = await Promise.all(pilots.flatMap(({ id, name, timeMs }) => [site.post(runOf(id, name, timeMs)), site.get({ ...board, pilot: id })]));
  let seen = 0;
  answers.forEach(({ status, body }, i) => {
    assert.equal(status, 200);
    const { name, timeMs } = pilots[i >> 1];
    if (i % 2 === 1 && body.you === null) return;
    const mine = (body.around ?? body.rows).find((row) => row.rank === body.you.rank);
    if (!mine && body.you.rank > 20) return;
    assert.deepEqual([mine?.name, mine?.timeMs], [name, timeMs], `${name} was shown ${mine?.name}'s row as theirs`);
    seen++;
  });
  assert.ok(seen >= pilots.length, `only ${seen} answers could be told`);
  return `${pilots.length} runs and ${pilots.length} looks together, each with the pilot's own row at their rank`;
});

await check("A board of 10,000 is read once, kept in order, and read again when something else changes the file", async () => {
  const site = server();
  const many = Array.from({ length: 10_000 }, (_, i) => ({ pilotId: randomUUID(), name: `Flyer ${i}`, timeMs: 40_000 + ((i * 7919) % 10_000) * 10, at: i }));
  const slow = many.slice(0, 50).map((row) => ({ ...row, timeMs: 500_000 }));
  await mkdir(path.dirname(site.file), { recursive: true });
  const put = (rows) => writeFile(site.file, JSON.stringify({ [`${course.id}:plane`]: rows }));
  await put([...slow, ...many, ...slow]);
  const last = many.find((row) => row.timeMs === 139_990);
  const first = performance.now();
  assert.deepEqual((({ rank, total }) => [rank, total])((await site.get({ ...board, pilot: last.pilotId })).body.you), [10_000, 10_000]);
  const loaded = performance.now() - first;
  const then = performance.now();
  for (let i = 0; i < 200; i++) await site.get({ ...board, pilot: many[i].pilotId });
  const each = (performance.now() - then) / 200;
  // About a hundred times what it takes: a file read again for each look takes longer than this.
  assert.ok(each < 3, `a look took ${each.toFixed(2)} ms`);
  const { body } = await site.post(runOf(last.pilotId, "Flyer last", 90_005 - 5));
  assert.deepEqual([body.you.rank, body.you.total], [5002, 10_000]);
  const held = JSON.parse(await readFile(site.file, "utf8"))[`${course.id}:plane`];
  assert.ok(held.every((row, i) => i === 0 || row.timeMs >= held[i - 1].timeMs), "the file is out of order");
  await put(many.slice(0, 3));
  assert.equal((await site.get(board)).body.rows.length, 3, "a file changed by something else was not read again");
  return `loaded in ${loaded.toFixed(0)} ms, then ${each.toFixed(3)} ms a look`;
});

await check(`A full board holds ${MOST} pilots: a faster run takes the slowest one's place, a slower one is told it has none`, async () => {
  const site = server();
  const many = Array.from({ length: MOST + 5 }, (_, i) => ({ pilotId: randomUUID(), name: `Flyer ${i}`, timeMs: 50_000 + i * 10, at: i }));
  await mkdir(path.dirname(site.file), { recursive: true });
  await writeFile(site.file, JSON.stringify({ [`${course.id}:plane`]: many }));
  const standing = async (run) => (await site.get({ ...board, pilot: run.pilotId })).body.you;
  assert.equal((await standing(many[0])).total, MOST, "a longer file was not cut");
  assert.equal(await standing(many[MOST]), null);
  const slow = await site.post(runOf(randomUUID(), "Slow", 200_000));
  assert.deepEqual([slow.status, slow.body.you, slow.body.around], [200, null, []]);
  const fast = await site.post(runOf(randomUUID(), "Fast", 49_000));
  assert.deepEqual([fast.body.you.rank, fast.body.you.total], [1, MOST]);
  assert.equal(await standing(many[MOST - 1]), null, "the slowest is still there");
  // The one now last gets faster: nobody else has to go.
  const last = await site.post(runOf(many[MOST - 2].pilotId, "Last", 48_000));
  assert.deepEqual([last.body.you.rank, last.body.you.total], [1, MOST]);
  assert.equal((await standing(many[MOST - 3])).rank, MOST);
  assert.equal(JSON.parse(await readFile(site.file, "utf8"))[`${course.id}:plane`].length, MOST);
  return "200.00 s turned away, 49.00 s in for the slowest";
});

await check("Names: any script's letters, digits, space, _ and -, 2 to 16 of them, trimmed; blocked ones are replaced, not refused", async () => {
  for (const [typed, kept] of [["  Ada   Lovelace ", "Ada Lovelace"], ["天门飞行员", "天门飞行员"], ["Zoë_7-x", "Zoë_7-x"], ["हिन्दी", "हिन्दी"], ["Ωμέγα", "Ωμέγα"], ["e\u0301a", "\u00e9a"], ["𠮷".repeat(16), "𠮷".repeat(16)], ["a\tb", "a b"]]) {
    assert.equal(cleanName(typed), kept, `"${typed}" became ${cleanName(typed)}`);
  }
  for (const bad of ["", " ", "a", " a ", "a".repeat(17), "a.b", "a/b", "a<b", "a&b", "😀😀", "a\u202eb", "a\u200bb", "\u3164\u3164", "a\u0000b", `z${"\u0335".repeat(8)}a`, "\u0301\u0301", "\ud800a", 42, null, undefined, ["Ada"]]) {
    assert.equal(cleanName(bad), null, `${JSON.stringify(bad)} was taken`);
  }
  const blocked = ["fuck", "FUCK", "F_u-c K", "fuuuck", "5h1t", "sh1thead", "n1gg3r", "N1GGA", "a55", "a55h0le", "Ass 99", "big d1ck", "fück", "ｆｕｃｋ", "wh0re", "s1ut", "f u c k you", "5 h 1 t", "fu ck", "Nig ger", "bullshit", "Shitty", "Dick Head", "D1ck", "cuntface", "xXn1ggaXx"];
  const fine = ["Ada", "Classy", "Dickens", "Cassandra", "Niger", "Raccoon", "Titan", "Assam Tea", "Peacock", "Analyst", "Pilot 4821", "Document", "Grape", "天门", "Hello", "1234", "Matsushita", "Shiitake", "Scunthorpe", "Dick Van Dyke", "Dick", "As 5", "Pilot 455", "Yoshitaka", "Therapist", "Siriporn", "Ana L", "Who Rex"];
  for (const name of blocked) assert.ok(isBlocked(name), `"${name}" got past`);
  for (const name of fine) assert.ok(!isBlocked(name), `"${name}" was blocked`);
  const site = server();
  const id = randomUUID();
  const { status, body } = await site.post(runOf(id, "5h1t h3ad", 48_000));
  assert.equal(status, 200);
  assert.match(generatedName(id), /^Pilot [1-9]\d{3}$/);
  assert.equal(body.you.name, generatedName(id));
  assert.ok(!(await readFile(site.file, "utf8")).includes("5h1t"), "a blocked name was kept");
  assert.equal(body.name, generatedName(id), "the page is not told the name it got");
  // The row keeps its name until a faster run, but the page is told what the name just sent is.
  assert.deepEqual((({ you, name }) => [you.name, name])((await site.post(runOf(id, "Ada", 49_000))).body), [generatedName(id), "Ada"]);
  for (let i = 1000; i < 10_000; i++) assert.ok(!isBlocked(`Pilot ${i}`), `the made-up name "Pilot ${i}" is blocked`);
  for (let i = 0; i < 2000; i++) {
    const each = randomUUID();
    assert.ok(isPilotId(each) && cleanName(generatedName(each)) === generatedName(each));
  }
  return `${blocked.length} blocked, ${fine.length} let by, and "5h1t h3ad" went up as ${body.you.name}`;
});

await check("A missing or corrupt file is an empty board, a corrupt one is kept aside, and bad rows in a good one are left out", async () => {
  const site = server();
  assert.deepEqual((await site.get(board)).body, { rows: [], you: null });
  const id = randomUUID();
  await site.post(runOf(id, "Ada", 48_000));
  for (const bad of ['{"half":[', "", "[]", "null", "7"]) {
    await writeFile(site.file, bad);
    assert.deepEqual((await site.get(board)).body.rows, [], `a file holding ${bad} gave rows`);
    assert.equal((await site.post(runOf(id, "Ada", 48_000))).status, 200);
    assert.equal(await readFile(`${site.file}.corrupt`, "utf8"), bad);
    assert.equal((await site.get(board)).body.rows.length, 1);
  }
  const row = { pilotId: randomUUID(), name: "Bea", timeMs: 47_000, at: 5 };
  const rows = [null, 7, {}, { ...row, name: "<i>" }, { ...row, name: null, timeMs: 40_000 }, { ...row, name: 7 }, { ...row, pilotId: "x" }, { ...row, timeMs: "1" }, { ...row, timeMs: -1 }, { ...row, at: null }, { ...row, timeMs: 49_000 }, row];
  await writeFile(site.file, JSON.stringify({ [`${course.id}:plane`]: rows, [`${course.id}:carpet`]: "none", __proto__: 1 }));
  assert.deepEqual((await site.get(board)).body.rows, [{ rank: 1, name: "Bea", timeMs: 47_000, at: 5 }]);
  return "5 broken files and 10 broken rows, one with no name and a better time for the same pilot";
});

await check("Where the file cannot be written the boards are kept in memory, and go into the file once it can be", async () => {
  // A file where the folder should be: nothing can be written there, as on a read-only disk.
  const blocker = path.join(folder, "blocked");
  const site = server(path.join(blocker, "deeper", "leaderboard.json"));
  const [ada, bea] = [randomUUID(), randomUUID()];
  await chmod(folder, 0o500);
  try {
    assert.equal((await site.post(runOf(ada, "Ada", 48_000))).status, 200);
    assert.equal((await site.post(runOf(bea, "Bea", 47_000))).body.you.rank, 1);
    assert.ok(!existsSync(site.file), "the folder let itself be written to: the check means nothing");
    assert.deepEqual((await site.get({ ...board, pilot: ada })).body.rows.map((row) => row.name), ["Bea", "Ada"]);
  } finally {
    await chmod(folder, 0o700);
  }
  // Meanwhile another server has written a better time for one of them: it must not be lost to the older one in memory.
  const elsewhere = server(path.join(blocker, "deeper", "leaderboard.json"));
  await elsewhere.post(runOf(ada, "Ada", 46_000));
  await site.post(runOf(randomUUID(), "Cy", 50_000));
  const held = JSON.parse(await readFile(site.file, "utf8"))[`${course.id}:plane`];
  assert.deepEqual(held.map((row) => [row.name, row.timeMs]), [["Ada", 46_000], ["Bea", 47_000], ["Cy", 50_000]]);
  // A file that is there but cannot be read is not taken for an empty one by a server that has not read it yet.
  const newcomer = server(site.file);
  await chmod(site.file, 0o000);
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal((await newcomer.get(board)).status, 503);
    assert.equal((await newcomer.post(runOf(ada, "Ada", 45_000))).status, 503);
  } finally {
    console.error = quiet;
    await chmod(site.file, 0o600);
  }
  assert.equal(JSON.parse(await readFile(site.file, "utf8"))[`${course.id}:plane`].length, 3, "a file that could not be read was written over");
  return "2 pilots in memory, merged with the file's later; an unreadable file answers 503 and is left alone";
});

/** A run's recording as a browser sends it, by hand: ten samples a second and one at the finish, each six 16-bit numbers, of a flight along x. `change` may write others. */
function trackOf(timeMs, change = () => {}, samples = Math.ceil(timeMs / 100) + 1) {
  const track = Int16Array.from({ length: samples * 6 }, (_, i) => [Math.floor(i / 6), 300 * 12, -500 * 12, 15_708, 0, 2000][i % 6]);
  change(track);
  return Buffer.from(track.buffer).toString("base64");
}

await check("The leader's ghost: taken for the run that is the board's first, given out with its name, replaced by the next leader's, and nobody's once its run is beaten", async () => {
  const site = server();
  const [ada, bea] = [randomUUID(), randomUUID()];
  const ghostOf = async () => (await site.get({ ...board, ghost: "1" })).body;
  assert.deepEqual(await ghostOf(), { ghost: null });
  const sent = (id, timeMs, more) => ({ courseId: course.id, vehicle: "plane", pilotId: id, timeMs, splitsMs: splitsFor(timeMs), track: trackOf(timeMs), ...more });
  const put = (body) => site.post(body, { put: true });
  assert.equal((await put(sent(ada, 48_120))).status, 409, "a ghost of no run was kept");
  await site.post(runOf(ada, "Ada", 48_120));
  assert.equal((await put(sent(bea, 48_120))).status, 409, "a ghost of somebody else's run was kept");
  assert.equal((await put(sent(ada, 48_110))).status, 409, "a ghost of another time was kept");
  assert.equal((await put(sent(ada, 48_120))).status, 200);
  assert.deepEqual(await ghostOf(), { ghost: { name: "Ada", timeMs: 48_120, splitsMs: splitsFor(48_120), track: trackOf(48_120) } });
  assert.deepEqual((await site.get({ ...board, vehicle: "dragon", ghost: "1" })).body, { ghost: null }, "another vehicle's board has it too");
  assert.deepEqual((await server(site.file).get({ ...board, ghost: "1" })).body.ghost.name, "Ada", "another server over the same files has not got it");
  // Someone slower is no leader, and a new leader whose ghost has not come, or is refused, leaves none of the old one's.
  await site.post(runOf(bea, "Bea", 49_000));
  assert.equal((await put(sent(bea, 49_000))).status, 409, "a ghost of the second on the board was kept");
  await site.post(runOf(bea, "Bea", 47_000));
  assert.deepEqual(await ghostOf(), { ghost: null }, "a beaten run's ghost is given out");
  assert.equal((await put(sent(bea, 47_000))).status, 200);
  assert.deepEqual([(await ghostOf()).ghost.name, (await ghostOf()).ghost.timeMs], ["Bea", 47_000]);
  assert.deepEqual(await readdir(path.join(path.dirname(site.file), "ghosts")), [`${course.id.replace("/", "-")}-plane.json`], "more than the one ghost was kept");
  const said = JSON.stringify(await ghostOf());
  assert.ok(!said.includes(bea) && !said.includes("pilotId"), "the leader's id was given out");
  return "kept for 48.12 s, gone when 47.00 s beat it, and there again for that";
});

await check("A ghost that is no recording of its run is refused, and the run keeps its place", async () => {
  const site = server();
  const id = randomUUID();
  const timeMs = 48_120;
  await site.post(runOf(id, "Ada", timeMs));
  const good = { courseId: course.id, vehicle: "plane", pilotId: id, timeMs, splitsMs: splitsFor(timeMs), track: trackOf(timeMs) };
  const { radius, ceiling } = LEVELS[0].bounds;
  const at = (i, v) => (track) => (track[i] = v);
  const falling = splitsFor(timeMs);
  [falling[3], falling[4]] = [falling[4], falling[3]];
  const cases = [
    ["no track", { ...good, track: undefined }],
    ["a track that is no text", { ...good, track: [1, 2, 3] }],
    ["an empty track", { ...good, track: "" }],
    ["a track that is no base64", { ...good, track: `${good.track.slice(0, -1)}!` }],
    ["a track with padding", { ...good, track: `${good.track.slice(0, -2)}==` }],
    ["a sample too few", { ...good, track: trackOf(timeMs, undefined, 482) }],
    ["a sample too many", { ...good, track: trackOf(timeMs, undefined, 484) }],
    ["a place outside the level", { ...good, track: trackOf(timeMs, at(600, (radius + 20) * 12)) }],
    ["a place over the level's ceiling", { ...good, track: trackOf(timeMs, at(601, (ceiling + 20) * 12)) }],
    ["a place far under the ground", { ...good, track: trackOf(timeMs, at(601, -300 * 12)) }],
    ["a heading past a half turn", { ...good, track: trackOf(timeMs, at(603, 32_000)) }],
    ["a nose past straight up", { ...good, track: trackOf(timeMs, at(604, 16_000)) }],
    ["splits out of order", { ...good, splitsMs: falling }],
    ["a last split that is not the time", { ...good, splitsMs: splitsFor(timeMs - 10) }],
    ["a pilot id that is no UUID", { ...good, pilotId: "me" }],
  ];
  for (const [what, body] of cases) {
    // Each a minute after the last, or the pilot's own limit would stop them.
    site.clock.now += POSTS.windowMs;
    const { status, body: said } = await site.post(body, { put: true });
    assert.equal(status, 400, `${what} was answered ${status}`);
    assert.deepEqual(Object.keys(said), ["error"]);
    assert.deepEqual((await site.get({ ...board, ghost: "1" })).body, { ghost: null }, `${what} was kept`);
  }
  assert.equal((await site.post({ ...good, more: "x".repeat(60_000) }, { put: true })).status, 413, "a body over the cap was taken");
  assert.equal((await site.post(JSON.stringify(good), { put: true, type: "text/plain" })).status, 415);
  assert.equal((await site.get({ ...board, pilot: id })).body.you.rank, 1, "the run lost its place");
  assert.equal((await site.post({ ...good, track: trackOf(timeMs, at(605, -32_768)) }, { put: true })).status, 200, "one with a crash in it was refused");
  for (let i = 1; i < POSTS.pilot; i++) await site.post(good, { put: true });
  assert.equal((await site.post(good, { put: true })).status, 429, "ghosts are not counted with the pilot's posts");
  return `${cases.length + 2} refused, and the pilot is first all the while`;
});

await check("Where no file can be written the leader's ghost is kept in memory, and one in a broken file is none", async () => {
  const blocker = path.join(folder, "blocked-ghost");
  const site = server(path.join(blocker, "leaderboard.json"));
  const id = randomUUID();
  const ghost = { courseId: course.id, vehicle: "plane", pilotId: id, timeMs: 48_000, splitsMs: splitsFor(48_000), track: trackOf(48_000) };
  await chmod(folder, 0o500);
  try {
    await site.post(runOf(id, "Ada", 48_000));
    assert.equal((await site.post(ghost, { put: true })).status, 200);
    assert.ok(!existsSync(blocker), "the folder let itself be written to: the check means nothing");
    assert.equal((await site.get({ ...board, ghost: "1" })).body.ghost.track, ghost.track);
  } finally {
    await chmod(folder, 0o700);
  }
  await site.post(runOf(id, "Ada", 47_000));
  await site.post({ ...ghost, timeMs: 47_000, splitsMs: splitsFor(47_000), track: trackOf(47_000) }, { put: true });
  const [file] = await readdir(path.join(blocker, "ghosts"));
  assert.equal((await site.get({ ...board, ghost: "1" })).body.ghost.timeMs, 47_000, "the one in memory hides the newer one in the file");
  for (const bad of ["", "{", "null", "[]", '{"timeMs":47000}']) {
    await writeFile(path.join(blocker, "ghosts", file), bad);
    const { status, body } = await site.get({ ...board, ghost: "1" });
    assert.deepEqual([status, body], [200, { ghost: null }], `a file holding ${bad || "nothing"} was answered ${status}`);
  }
  return "in memory on a read-only disk, in its file later, and 5 broken files give none";
});

await check("Posts are limited for each pilot, for each address on Vercel and for all together, and let through again a minute later", async () => {
  const site = server();
  const id = randomUUID();
  for (let i = 0; i < POSTS.pilot; i++) assert.equal((await site.post(runOf(id, "Ada", 48_000))).status, 200, `post ${i + 1} was refused`);
  const over = await site.post(runOf(id, "Ada", 47_000));
  assert.equal(over.status, 429);
  assert.equal(over.headers.get("retry-after"), "60");
  assert.equal((await site.get({ ...board, pilot: id })).body.you.timeMs, 48_000, "a run over the limit was kept");
  assert.equal((await site.post(runOf(randomUUID(), "Bea", 48_000))).status, 200, "one pilot's limit stopped another");
  site.clock.now += POSTS.windowMs;
  assert.equal((await site.post(runOf(id, "Ada", 47_000))).status, 200, "the limit did not lift");
  // On Vercel by the address it gives, whatever the sender puts in the other header. Bad runs count too.
  const hosted = server(freshFile(), { vercel: true });
  const from = (address, i = 0) => ({ headers: { "x-vercel-forwarded-for": address, "x-forwarded-for": `10.0.0.${i}` } });
  for (let i = 0; i < POSTS.address; i++) assert.equal((await hosted.post("{", from("192.0.2.1", i))).status, 400);
  assert.equal((await hosted.post(runOf(randomUUID(), "Cy", 48_000), from("192.0.2.1", 99))).status, 429);
  assert.equal((await hosted.post(runOf(randomUUID(), "Cy", 48_000), from("192.0.2.2"))).status, 200, "one address's limit stopped another");
  assert.ok(!(await readFile(hosted.file, "utf8")).includes("192.0.2"), "an address was kept");
  // And with everyone's: a sender with an address and a pilot for every post is stopped too. Those over their own limit do not count.
  const taken = POSTS.address + 1;
  for (let i = taken; i < POSTS.everyone; i++) assert.equal((await hosted.post("{", from(`2001:db8::${i}`))).status, 400, `post ${i + 1} was refused`);
  assert.equal((await hosted.post(runOf(randomUUID(), "Cy", 48_000), from("2001:db8::ffff"))).status, 429, "new addresses got past the limit for everyone");
  // Anywhere else both headers are the sender's word: a new address each time gets nobody past the limit for everyone.
  const plain = server();
  for (let i = 0; i < POSTS.everyone; i++) assert.equal((await plain.post("{", from(`192.0.2.${i}`, i))).status, 400, `post ${i + 1} was refused`);
  assert.equal((await plain.post(runOf(randomUUID(), "Cy", 48_000), from("198.51.100.1"))).status, 429, "a made-up address got past the limit");
  plain.clock.now += POSTS.windowMs;
  assert.equal((await plain.post(runOf(randomUUID(), "Cy", 48_000))).status, 200, "the limit did not lift");
  return `a minute: ${POSTS.pilot} for a pilot, ${POSTS.address} for an address on Vercel, ${POSTS.everyone} for everyone`;
});

await check("A run in a later level goes up on that course's own board, and nowhere on Zhangjiajie's", async () => {
  for (const courseId of ["canyon/river-run", "volcano/black-coast", "ocean/low-water", "glacier/black-ice", "warzone/picket-line"]) {
    const site = server();
    const run = COURSES.find(({ id }) => id === courseId);
    const { status, body } = await site.post(runOf(randomUUID(), "Ada", 70_000, { courseId, splitsMs: splitsFor(70_000, run.gates.length) }));
    assert.equal(status, 200, `a run on ${run.name} was refused: ${body.error}`);
    assert.equal(body.you.rank, 1);
    const there = (await site.get({ course: courseId, vehicle: "plane" })).body.rows;
    assert.deepEqual(there.map(({ name, timeMs }) => [name, timeMs]), [["Ada", 70_000]]);
    assert.equal((await site.get(board)).body.rows.length, 0, "it is on Valley Loop's board too");
  }
  return "first of one on River Run, on Black Coast, on Low Water and on Black Ice";
});

let visits = 0;
/** One visit to the page, as far as its side of the leaderboard goes: with what its storage holds, a clock that is `off` the server's by so much (ms), and a server that may be out of reach. */
async function visit(site, { kept = {}, off = 0, reach = true }, run) {
  const had = { window: globalThis.window, fetch: globalThis.fetch, now: Date.now };
  const storage = Object.assign(Object.create({ getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; }, setItem(key, text) { this[key] = String(text); }, removeItem(key) { delete this[key]; } }), kept);
  const asked = [];
  globalThis.window = { localStorage: storage };
  Date.now = () => site.clock.now + off;
  globalThis.fetch = async (address, { method = "GET", body } = {}) => {
    asked.push(method);
    if (!reach) throw new TypeError("fetch failed");
    const { status, body: said } = method === "GET" ? await site.get(Object.fromEntries(new URL(address, "http://test").searchParams)) : await site.post(body, { put: method === "PUT" });
    return Response.json(said, { status, headers: { date: new Date(site.clock.now).toUTCString() } });
  };
  try {
    return await run(await load("components/sim/leaderboardClient.ts", `?visit=${++visits}`), storage, asked);
  } finally {
    Object.assign(globalThis, { window: had.window, fetch: had.fetch });
    Date.now = had.now;
  }
}

const call = LEVELS[1].closeCall;
const scoreOf = (pilotId, name, score, more = {}) => ({ courseId: call.id, vehicle: "plane", timeMs: 90_000, score, name, pilotId, ...more });

await check("A score run has a board for each level and vehicle, the most points first; only a better score replaces a pilot's, and what nothing could score is refused", async () => {
  const site = server();
  const wanted = { course: "canyon/close-call", vehicle: "plane" };
  const [ada, bea, cleo] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [id, name, score] of [[ada, "Ada", 9000], [bea, "Bea", 12_000], [cleo, "Cleo", 9000], [bea, "Bea", 7000], [ada, "Ada", 9500]]) {
    site.clock.now += 1000;
    const { status, body } = await site.post(scoreOf(id, name, score));
    assert.equal(status, 200, body.error);
  }
  const { rows, you } = (await site.get({ ...wanted, pilot: cleo })).body;
  assert.deepEqual(rows.map(({ rank, name, score }) => [rank, name, score]), [[1, "Bea", 12_000], [2, "Ada", 9500], [3, "Cleo", 9000]]);
  assert.deepEqual([you.rank, you.score], [3, 9000]);
  // Read back from the file by another server, in the same order; a row whose score is spoiled is left out.
  const held = JSON.parse(await readFile(site.file, "utf8"));
  held["canyon/close-call:plane"].push({ pilotId: randomUUID(), name: "Dot", timeMs: 90_000, score: "99999", at: 1 });
  await writeFile(site.file, JSON.stringify(held));
  assert.deepEqual((await server(site.file).get(wanted)).body.rows.map(({ name }) => name), ["Bea", "Ada", "Cleo"]);
  // The ceiling by hand: 5 x 88 m/s x 90 s = 39600, less 1500 while the multiplier grows, and 4200 in bonuses.
  assert.equal((await site.post(scoreOf(randomUUID(), "Max", 42_300))).status, 200, "the best there could be was refused");
  assert.equal((await site.post(scoreOf(randomUUID(), "Max", 42_301))).status, 400, "a point more than there could be was taken");
  const wrong = [
    ["over the ceiling", { score: 42_301 }],
    ["none", { score: 0 }],
    ["below none", { score: -5 }],
    ["part of a point", { score: 100.5 }],
    ["text", { score: "9000" }],
    ["left out", { score: undefined }],
    ["a run cut short", { timeMs: 89_999 }],
    ["a run drawn out", { timeMs: 90_001 }],
    ["no time", { timeMs: undefined }],
    ["no such level", { courseId: "moon/close-call" }],
    ["no such vehicle", { vehicle: "rocket" }],
    ["an inherited vehicle", { vehicle: "constructor" }],
  ];
  const fresh = server();
  for (const [what, more] of wrong) {
    const { status, body } = await fresh.post(scoreOf(randomUUID(), "Eve", 9000, more));
    assert.deepEqual([status, Object.keys(body)], [400, ["error"]], `${what} was answered with ${status}`);
  }
  assert.equal((await fresh.post({ ...scoreOf(ada, "Ada", 9000), splitsMs: [0, 90_000], track: "AAAA" }, { put: true })).status, 400, "a score run's ghost was taken");
  assert.equal(existsSync(fresh.file), false, "something refused was kept");
  // A score does not get a run onto a course's board any higher.
  await fresh.post(runOf(bea, "Bea", 48_000));
  await fresh.post(runOf(ada, "Ada", 60_000, { score: 40_000 }));
  assert.deepEqual((await fresh.get(board)).body.rows.map(({ name, score }) => [name, score]), [["Bea", undefined], ["Ada", undefined]], "a score counts on a course's board");
  for (const level of LEVELS) {
    for (const [id, profile] of Object.entries(vehicles)) {
      const most = mostPoints(level.closeCall, profile);
      const there = { courseId: level.closeCall.id, vehicle: id };
      fresh.clock.now += 1000;
      assert.equal((await fresh.post(scoreOf(randomUUID(), "Ada", Math.floor(most), there))).status, 200, `${level.name}, ${id}`);
      assert.equal((await fresh.post(scoreOf(randomUUID(), "Ada", Math.floor(most) + 1, there))).status, 400, `${level.name}, ${id}: over its ceiling`);
    }
  }
  return `${wrong.length} that could not have been flown refused; the ceiling to the point on all ${LEVELS.length * Object.keys(vehicles).length} boards`;
});

await check("The page's side of a score run: the best waits for the server, goes up once it is back, and is offered to a board that lacks it", async () => {
  const site = server();
  const key = "fly:pending:canyon/close-call:plane";
  let storage;
  await visit(site, { reach: false }, async (client, kept) => {
    storage = kept;
    client.namePilot("Ada");
    for (const score of [8000, 9000, 7000]) assert.equal(await client.postRun(call, { vehicle: "plane", timeMs: 90_000, score }), "later");
    assert.equal(JSON.parse(kept[key]).score, 9000, "the best of three is not the one that waits");
  });
  await visit(site, { kept: { ...storage } }, async (client, kept, asked) => {
    await client.sendWaiting([...LEVELS[1].courses, call]);
    assert.deepEqual([kept[key], asked], ["null", ["POST"]], "it waits still, or a ghost was sent after it");
    assert.equal(client.bestPlace([...COURSES, call])?.course.id, "canyon/close-call");
  });
  assert.deepEqual((await site.get({ course: call.id, vehicle: "plane" })).body.rows.map(({ name, score }) => [name, score]), [["Ada", 9000]]);
  // A server that has lost its boards is given the best kept here.
  const empty = server();
  await visit(empty, { kept: { "fly:pilot": storage["fly:pilot"], "fly:score:canyon/close-call:plane": '{"score":9000}' } }, async (client) => {
    assert.deepEqual((await client.fetchBoard(call, "plane")).rows.map(({ score }) => score), [9000], "the best was not offered");
  });
  return "9000 of three waits, goes up, and is offered again";
});

await check("The day's challenge has a board of its own for its day: only that course, with that twist, in that vehicle, on that day, and for a few minutes after midnight", async () => {
  const site = server();
  const DAY = 86_400_000;
  const noon = Date.UTC(2027, 0, 1, 12);
  const [before, today, after] = [-1, 0, 1].map((n) => dailyAt(noon + n * DAY).course);
  /** A run on a challenge that nothing is wrong with but what `more` changes. */
  const daily = (course, more = {}, timeMs = 200_000) => runOf(randomUUID(), "Ada", timeMs, { courseId: course.id, vehicle: course.vehicle, splitsMs: splitsFor(timeMs, course.gates.length), ...more });
  const post = async (run, at = noon, more) => {
    // Each in a minute of its own, as far as the limits go.
    site.clock.now = at;
    return (await site.post(run, more)).status;
  };
  assert.equal(await post(daily(today)), 200, "today's was refused");
  assert.equal(await post(daily(before)), 400, "yesterday's was taken at noon");
  assert.equal(await post(daily(after)), 400, "tomorrow's was taken");
  const [, day] = today.id.split("/");
  const named = ({ level, base, twist }) => `daily/${day}/${base.id}/${twist.id}`;
  const wrong = CHALLENGES.map(named).filter((id) => id !== today.id);
  assert.equal(wrong.length, CHALLENGES.length - 1);
  for (const courseId of wrong) assert.equal(await post(daily(today, { courseId, splitsMs: splitsFor(200_000, COURSES.find(({ id }) => courseId.includes(`/${id}/`)).gates.length) })), 400, `${courseId} was taken on the day of ${today.id}`);
  for (const vehicle of Object.keys(vehicles).filter((id) => id !== today.vehicle)) assert.equal(await post(daily(today, { vehicle })), 400, `it was taken in the ${vehicle}`);
  for (const courseId of ["daily", "daily/", `daily/${day}`, `${today.id}/`, "__proto__"]) assert.equal(await post(daily(today, { courseId })), 400, `${courseId} was taken`);
  // Flown as it is, twist and all: the floor of this very course in this very vehicle.
  for (const at of Array.from({ length: CHALLENGES.length }, (_, n) => noon + n * DAY)) {
    const { course } = dailyAt(at);
    const floor = Math.ceil(quickestTime(course, vehicles[course.vehicle]) * 1000);
    // A wind behind can carry a run faster than still air lets it go, so a time a little too quick for that must be taken.
    const { crosswind, ...still } = course;
    if (crosswind) assert.equal(await post(daily(course, {}, Math.ceil(quickestTime(still, vehicles[course.vehicle]) * 1000) - 100), at), 200, `a run with the wind behind was refused on ${course.id}`);
    assert.equal(await post(daily(course, {}, floor - 1), at), 400, `${floor - 1} ms on ${course.id} was taken`);
    assert.equal(await post(daily(course, {}, floor), at), 200, `${floor} ms on ${course.id} was refused`);
    const straight = course.gates.slice(1).reduce((sum, { position }, n) => sum + Math.hypot(...position.map((v, k) => v - course.gates[n].position[k])), 0);
    assert.equal(await post(daily(course, {}, Math.round((straight / (2 * vehicles[course.vehicle].maxSpeed)) * 1000)), at), 400, `${course.id} at twice the vehicle's top speed was taken`);
  }
  // Around midnight: what was in the air goes on the board of the day it was begun on.
  const midnight = Date.UTC(2027, 0, 2);
  assert.ok(DAILY_GRACE >= 60_000 && DAILY_GRACE <= 15 * 60_000, `the day before is open for ${DAILY_GRACE} ms`);
  assert.equal(await post(daily(after), midnight - 1), 400, "the next day's was taken a moment early");
  assert.equal(await post(daily(after), midnight), 200, "the new day's was refused at midnight");
  assert.equal(await post(daily(today), midnight), 200, "a run over midnight was refused");
  assert.equal(await post(daily(today), midnight + DAILY_GRACE - 1), 200, "a run a few minutes after midnight was refused");
  assert.equal(await post(daily(today), midnight + DAILY_GRACE), 400, "the day before stayed open");
  assert.equal(await post(daily(before), midnight), 400, "the day before yesterday was open at midnight");
  return `${wrong.length} other challenges, 2 other days and 2 other vehicles refused; floors of all ${CHALLENGES.length}; the day before open for ${DAILY_GRACE / 60_000} minutes`;
});

await check("A challenge's board starts empty each day, old days' make way, and it keeps no ghost and touches no other board", async () => {
  const site = server();
  const DAY = 86_400_000;
  await site.post(runOf(randomUUID(), "Ada", 48_000));
  for (let n = 0; n < 40; n++) {
    site.clock.now = Date.UTC(2027, 0, 1 + n, 12);
    const { course } = dailyAt(site.clock.now);
    const query = { course: course.id, vehicle: course.vehicle };
    assert.deepEqual((await site.get(query)).body, { rows: [], you: null }, `${course.id} did not start empty`);
    const pilotId = randomUUID();
    const run = runOf(pilotId, "Ada", 200_000, { courseId: course.id, vehicle: course.vehicle, splitsMs: splitsFor(200_000, course.gates.length) });
    assert.equal((await site.post(run)).body.you.rank, 1);
    assert.equal((await site.get({ ...query, pilot: pilotId })).body.you.rank, 1);
    const { status, body } = await site.post({ ...run, track: trackOf(200_000) }, { put: true });
    assert.deepEqual([status, Object.keys(body)], [400, ["error"]], "a challenge's ghost was kept");
  }
  const held = Object.keys(JSON.parse(await readFile(site.file, "utf8")));
  assert.ok(held.length <= 3 && held.includes(`${course.id}:plane`), `after 40 days the file holds ${held}`);
  assert.equal((await site.get(board)).body.rows.length, 1, "a course's own board was touched");
  return `after 40 days the file holds ${held.length} boards, one of them a course's own`;
});

await check("The page goes by the server's day: a challenge's time that waits is sent while its board is open, however wrong the computer's clock, and given up only once the server's says that the board has closed", async () => {
  const MINUTE = 60_000;
  const midnight = Date.UTC(2027, 0, 2);
  const { course } = dailyAt(midnight - MINUTE);
  const key = `fly:pending:${course.id}:${course.vehicle}`;
  const kept = () => ({ [key]: JSON.stringify({ timeMs: 200_000, splitsMs: splitsFor(200_000, course.gates.length), pilotId: randomUUID(), name: "Ada" }) });
  const waits = (storage) => (storage[key] ?? "null") !== "null";
  const rows = async (site) => (await site.get({ course: course.id, vehicle: course.vehicle })).body.rows?.length;
  // 00:09, and the computer's clock a little fast, far fast and far slow.
  for (const off of [2 * MINUTE, 3 * 86_400_000, -3 * 86_400_000]) {
    const site = server();
    site.clock.now = midnight + 9 * MINUTE;
    await visit(site, { kept: kept(), off }, async (client, storage) => {
      await client.settleDailies();
      assert.equal(await rows(site), 1, `with the clock ${off / MINUTE} minutes off, the time was not sent`);
      assert.ok(!waits(storage), "it was sent, and waits still");
    });
  }
  // Out of reach there is no telling what day it is.
  const site = server();
  site.clock.now = midnight + 9 * MINUTE;
  await visit(site, { kept: kept(), off: 3 * 86_400_000, reach: false }, async (client, storage) => {
    await client.settleDailies();
    assert.ok(waits(storage), "a time was given up without the server being asked");
  });
  site.clock.now = midnight + 11 * MINUTE;
  await visit(site, { kept: kept(), off: -5 * MINUTE }, async (client, storage, asked) => {
    await client.settleDailies();
    assert.deepEqual([key in storage, asked], [false, ["GET"]], "a time for a board that has closed was kept, or sent");
  });
  // Begun, or begun again, only on its day; anything else whenever.
  assert.deepEqual([midnight - 1, midnight, midnight + MINUTE].map((at) => mayBegin(course, at)), [true, false, false], "a challenge may be begun after its day");
  assert.ok(mayBegin(COURSES[0], midnight), "a course of a level may not be begun");
  return "sent at 00:09 with the clock 2 minutes fast and 3 days off either way; kept with the server out of reach; given up at 00:11";
});

await check("A challenge begun a day early by a clock set wrong, with the server out of reach, waits for its day and goes up on it", async () => {
  const MINUTE = 60_000;
  const midnight = Date.UTC(2027, 0, 2);
  const site = server();
  site.clock.now = midnight - 30 * MINUTE;
  const { course } = dailyAt(midnight);
  const key = `fly:pending:${course.id}:${course.vehicle}`;
  const waits = (storage) => (storage[key] ?? "null") !== "null";
  await visit(site, { off: 60 * MINUTE }, async (client, storage) => {
    const posted = await client.postRun(course, { courseId: course.id, vehicle: course.vehicle, timeMs: 200_000, splitsMs: splitsFor(200_000, course.gates.length) });
    assert.deepEqual([posted, waits(storage)], ["later", true], "tomorrow's run was given up as refused");
    await client.settleDailies();
    assert.ok(waits(storage), "tomorrow's run was forgotten with those of days gone by");
    site.clock.now = midnight + MINUTE;
    await client.settleDailies();
    assert.ok(!waits(storage), "its day has come, and it waits still");
    assert.equal((await site.get({ course: course.id, vehicle: course.vehicle })).body.rows?.length, 1, "it is not on the board");
    // One of a day gone by is refused for good.
    site.clock.now = midnight + 2 * 86_400_000;
    assert.equal(await client.postRun(course, { courseId: course.id, vehicle: course.vehicle, timeMs: 190_000, splitsMs: splitsFor(190_000, course.gates.length) }), "refused");
    assert.ok(!waits(storage), "a run for a board that has closed waits");
  });
  return "kept at 23:30 the day before, sent at 00:01, and refused once its day is past";
});

await check("A challenge's time the board will never take is refused on its day, not kept: the day before's, waiting for its last minutes, still goes up", async () => {
  const MINUTE = 60_000;
  const midnight = Date.UTC(2027, 0, 2);
  const site = server();
  const [yesterday, today] = [dailyAt(midnight - 1).course, dailyAt(midnight).course];
  const runFor = (course, timeMs) => ({ courseId: course.id, vehicle: course.vehicle, timeMs, splitsMs: splitsFor(timeMs, course.gates.length) });
  const waits = (storage, course) => (storage[`fly:pending:${course.id}:${course.vehicle}`] ?? "null") !== "null";
  site.clock.now = midnight + 2 * MINUTE;
  await visit(site, {}, async (client, storage) => {
    // Too long for any board.
    assert.equal(await client.postRun(today, runFor(today, 700_000)), "refused", "the page says the leaderboard is out of reach");
    assert.ok(!waits(storage, today), "it is kept, to be refused on every visit");
  });
  // One kept by the page as it was before: it is sent first, and must not hold up the other.
  const pilotId = randomUUID();
  const pending = (course, timeMs) => ({ [`fly:pending:${course.id}:${course.vehicle}`]: JSON.stringify({ ...runFor(course, timeMs), pilotId, name: "Ada" }) });
  await visit(site, { kept: { ...pending(today, 700_000), ...pending(yesterday, 200_000) } }, async (client, storage) => {
    await client.settleDailies();
    assert.deepEqual([waits(storage, today), waits(storage, yesterday)], [false, false], "one of them waits still");
  });
  assert.equal((await site.get({ course: yesterday.id, vehicle: yesterday.vehicle })).body.rows?.length, 1, "yesterday's is not on its board");
  return "700 s refused at 00:02, and yesterday's 200 s taken after it";
});

await check("What storage would not take is kept for the visit until another tab saves there: then that holds, but of two runs the faster", async () => {
  const had = globalThis.window;
  const disk = new Map();
  let full = false;
  globalThis.window = { localStorage: { getItem: (key) => disk.get(key) ?? null, setItem: (key, text) => { if (full) throw new Error("full"); disk.set(key, text); } } };
  try {
    const { keep, kept } = await load("sim/core/kept.ts", "?check");
    const run = (timeMs) => JSON.stringify({ timeMs, splitsMs: [0, timeMs] });
    keep("best", run(60_000));
    full = true;
    assert.equal(keep("best", run(55_000)), false);
    assert.equal(kept("best"), run(55_000), "the storage's older run came back");
    disk.set("best", run(58_000));
    assert.equal(kept("best"), run(55_000), "a slower run from another tab won");
    disk.set("best", run(50_000));
    assert.equal(kept("best"), run(50_000), "a slower run held here hides a faster one on disk");
    // Of two scores the higher.
    const score = (points) => JSON.stringify({ score: points });
    keep("score", score(900));
    disk.set("score", score(500));
    assert.equal(kept("score"), score(900), "a lower score from another tab won");
    disk.set("score", score(1000));
    assert.equal(kept("score"), score(1000), "a lower score held here hides a higher one on disk");
    // What is no run: the newer, and what was sent stays sent until something else is there.
    keep("best", "null");
    assert.equal(kept("best"), "null");
    disk.set("best", run(70_000));
    assert.equal(kept("best"), run(70_000));
    keep("name", "Ada");
    assert.equal(kept("name"), "Ada");
    disk.set("name", "Bea");
    assert.equal(kept("name"), "Bea", "an old name hides what another tab saved");
  } finally {
    globalThis.window = had;
  }
  return "a best, one sent, and a name";
});

await check("The pilot's place on the day's board counts among their places until that board closes", async () => {
  const site = server();
  const noon = Date.UTC(2027, 0, 1, 12);
  site.clock.now = noon;
  const { course: daily } = dailyAt(noon);
  await visit(site, {}, async (client, storage) => {
    client.namePilot("Ada");
    const posted = await client.postRun(daily, { courseId: daily.id, vehicle: daily.vehicle, timeMs: 200_000, splitsMs: splitsFor(200_000, daily.gates.length) });
    assert.equal(posted.you?.rank, 1);
    assert.deepEqual([client.bestPlace([...COURSES, daily])?.rank, client.bestPlace([...COURSES, daily])?.course.id, client.bestPlace(COURSES)], [1, daily.id, null], "the place on the day's board is not among them");
    site.clock.now = noon + 86_400_000;
    await client.postRun(course, { courseId: course.id, vehicle: "plane", timeMs: 48_000, splitsMs: splitsFor(48_000) });
    assert.deepEqual(Object.keys(JSON.parse(storage["fly:places"])), [`${course.id}:plane`], "the place on a board that has closed is still kept");
  });
  return "first on the day's board, and the day after only on a course's own";
});

await check("A level opens with its medals: one counts for each course in each vehicle, whatever the metal; other levels' medals, slow runs and spoiled ones count for nothing", () => {
  const [first, canyon, volcano, ocean, glacier, warzone] = ["zhangjiajie", "canyon", "volcano", "ocean", "glacier", "warzone"].map((id) => LEVELS.find((level) => level.id === id));
  assert.equal(new Set(COURSES.map(({ id }) => id)).size, COURSES.length, "two courses have one id");
  for (const level of LEVELS) {
    assert.ok(level.courses.every(({ id }) => id.startsWith(`${level.id}/`)), `a course of ${level.name} has another level's id`);
    assert.ok(existsSync(path.join(root, "public", level.still)), `${level.name} has no picture`);
  }
  const kept = new Map();
  const keep = (course, vehicle, timeMs) => kept.set(bestKey(course, vehicle), JSON.stringify({ timeMs, splitsMs: splitsFor(timeMs, course.gates.length) }));
  const look = (key) => kept.get(key) ?? null;
  const more = () => lockOf(canyon, look)?.more ?? 0;
  assert.equal(lockOf(first, look), null, "the first level is locked");
  assert.deepEqual([more(), medalsOf(first, look)], [3, { held: 0, offered: 15 }]);
  const [a, b] = first.courses;
  keep(a, "plane", medalTimes(a, vehicles.plane.boostSpeed).gold);
  keep(a, "dragon", medalTimes(a, vehicles.dragon.boostSpeed).bronze);
  assert.equal(more(), 1, "a gold and a bronze on one course in two vehicles are not two medals");
  keep(b, "plane", medalTimes(b, vehicles.plane.boostSpeed).bronze + 10);
  assert.equal(more(), 1, "a run over the bronze time counted");
  keep(canyon.courses[0], "plane", 60_000);
  assert.equal(more(), 1, "a medal from the canyon opened the canyon");
  kept.set(bestKey(b, "carpet"), "{not json");
  assert.equal(more(), 1, "something unreadable counted");
  keep(b, "plane", medalTimes(b, vehicles.plane.boostSpeed).bronze);
  assert.equal(lockOf(canyon, look), null, "three medals do not open the canyon");
  // The one medal in the canyon so far counts for the next level, and Zhangjiajie's three do not.
  assert.deepEqual([lockOf(volcano, look)?.more, lockOf(volcano, look)?.from.id], [2, "canyon"]);
  for (const vehicle of ["carpet", "dragon"]) keep(canyon.courses[0], vehicle, medalTimes(canyon.courses[0], vehicles[vehicle].boostSpeed).bronze);
  assert.equal(lockOf(volcano, look), null, "three medals in the canyon do not open the volcano");
  // Nor do the canyon's three count for the ocean, and the volcano's own do.
  assert.deepEqual([lockOf(ocean, look)?.more, lockOf(ocean, look)?.from.id], [3, "volcano"]);
  for (const vehicle of ["plane", "carpet", "dragon"]) keep(volcano.courses[1], vehicle, medalTimes(volcano.courses[1], vehicles[vehicle].boostSpeed).bronze);
  assert.equal(lockOf(ocean, look), null, "three medals on the volcano do not open the ocean");
  assert.deepEqual([lockOf(glacier, look)?.more, lockOf(glacier, look)?.from.id], [3, "ocean"]);
  for (const vehicle of ["plane", "carpet", "dragon"]) keep(ocean.courses[2], vehicle, medalTimes(ocean.courses[2], vehicles[vehicle].boostSpeed).bronze);
  assert.equal(lockOf(glacier, look), null, "three medals on the ocean do not open the glacier");
  assert.deepEqual([lockOf(warzone, look)?.more, lockOf(warzone, look)?.from.id], [3, "glacier"]);
  for (const vehicle of ["plane", "carpet", "dragon"]) keep(glacier.courses[0], vehicle, medalTimes(glacier.courses[0], vehicles[vehicle].boostSpeed).bronze);
  assert.equal(lockOf(warzone, look), null, "three medals on the glacier do not open the warzone");
  // The game is finished by its last course alone, at any time and in any vehicle.
  assert.equal(gameFinished(look), false, "a game is finished with its last course unflown");
  for (const course of warzone.courses.slice(0, -1)) keep(course, "plane", medalTimes(course, vehicles.plane.boostSpeed).gold);
  assert.equal(gameFinished(look), false, "a game is finished by another course than the last");
  const last = warzone.courses.at(-1);
  keep(last, "dragon", medalTimes(last, vehicles.dragon.boostSpeed).bronze + 60_000);
  assert.equal(gameFinished(look), true, "the last course finished, outside its medals, does not finish the game");
  return "each locked at 0, 1 and 2 medals in the level before it, open at 3";
});

await check("The server's part asks for nothing but the site's own plain files: no three.js, no packages", () => {
  const strangers = [...asked].filter((each) => !/^(@\/(sim|lib)\/|\.\.?\/)/.test(each));
  assert.deepEqual(strangers, []);
  return [...asked].join(", ");
});

await check("The site's own route keeps its boards in .data, and two pilots stand in the order of their times", async () => {
  // The route opens its store in the folder it is started from: here a temporary one.
  const home = await mkdtemp(path.join(folder, "site-"));
  process.chdir(home);
  const { GET, POST } = await load("app/api/leaderboard/route.ts");
  const post = (body) => POST(new Request("http://test/api/leaderboard", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  const look = async (pilot) => (await GET(new Request(`http://test/api/leaderboard?${new URLSearchParams({ ...board, pilot })}`))).json();
  const [ada, bea, between] = [randomUUID(), randomUUID(), randomUUID()];
  for (const run of [runOf(ada, "Ada", 35_030), runOf(between, "Cy", 35_020), runOf(bea, "Bea", 35_010)]) assert.equal((await post(run)).status, 200);
  const [adas, beas] = [await look(ada), await look(bea)];
  assert.deepEqual([adas.you.name, beas.you.name], ["Ada", "Bea"]);
  assert.ok(beas.you.rank < adas.you.rank, `Bea, who was faster, is number ${beas.you.rank} and Ada ${adas.you.rank}`);
  assert.ok(existsSync(path.join(home, ".data", "leaderboard.json")), "nothing was written in .data");
  process.chdir(root);
  return `number ${beas.you.rank} and number ${adas.you.rank}, with another pilot between them`;
});

await check(`Over HTTP, at ${options.url}, without writing anything`, async () => {
  const api = `${options.url.replace(/\/+$/, "")}/api/leaderboard`;
  const id = randomUUID();
  const post = (body, type = "application/json") => fetch(api, { method: "POST", headers: { "content-type": type }, body: JSON.stringify(body) });
  const got = await fetch(`${api}?${new URLSearchParams({ ...board, pilot: id })}`);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("cache-control"), "no-store");
  const { rows, you } = await got.json();
  assert.equal(you, null);
  assert.ok(rows.length <= 20 && rows.every((row, i) => row.rank === i + 1 && (i === 0 || row.timeMs >= rows[i - 1].timeMs)), "the board is out of order");
  assert.equal((await fetch(`${api}?course=x&vehicle=plane`)).status, 400);
  // Everything about this one is right but the name, which is the last thing looked at: the body came through whole.
  assert.deepEqual(await (await post(runOf(id, "<b>", 48_000))).json(), { error: "name is not a pilot's name" });
  assert.equal((await post(runOf(id, "Ada", 1000))).status, 400);
  assert.equal((await post(runOf(id, "Ada", 48_000), "text/plain")).status, 415);
  assert.equal((await post({ ...runOf(id, "Ada", 48_000), more: "x".repeat(4000) })).status, 413);
  assert.equal((await fetch(api, { method: "DELETE" })).status, 405);
  return `${rows.length} rows in order; 400, 415, 413 and 405 as they should be`;
});

await rm(folder, { recursive: true, force: true });

let failed = 0;
for (const result of results) {
  if (!result.ok) failed++;
  console.log(`${result.ok ? "ok  " : "FAIL"} ${result.name}\n     ${result.detail}`);
}
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exit(failed > 0 ? 1 : 0);
