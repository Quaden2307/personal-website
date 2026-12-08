#!/usr/bin/env node
// Checks the flight model by flying it without a browser.
//
// The model is plain arithmetic, so a few minutes of flight run in well under
// a second here. Each check flies a scripted input and compares what happened
// with what the plan promises: level flight stays level, a held turn is steady,
// nothing but the pilot steers, the world's edge holds the plane in without
// turning it, a crash puts it back somewhere safe. The walk to the plane is
// arithmetic too, so it is walked here as well: from the plaza to the ticket
// booth, up the stairs and to the plane, and into everything in the way.
//
//   npm run sim:flight-check
//
// Prints one line per check and exits with 1 if any of them fails.

import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const load = (file) => import(path.join(root, file));
const { createFlightState, stepFlight, resetFlight, wrapAngle, NEUTRAL, CRASH_FADE, EDGE_WARN } = await load("sim/flight/model.ts");
const { plane, carpet, dragon } = await load("sim/flight/profile.ts");
const { FlightPath, pullShare, upVector } = await load("sim/flight/path.ts");
const { BodyLine, PATH_LENGTH, RINGS, BODY_START, BODY_END } = await load("sim/flight/dragon/body.ts");
const { buildLayout, createCollision, SPAWN } = await load("sim/worlds/greybox/layout.ts");
const { createRng } = await load("sim/core/rng.ts");
const { createWalkState, placeWalker, stepWalk, within, WALK } = await load("sim/walk/motion.ts");
const { createWalk, AXIS_X, PLAZA, GATE_FLOOR } = await load("sim/worlds/zhangjiajie/gate.ts");

const STEP = 1 / 120;
const DEG = 180 / Math.PI;
const layout = buildLayout(createRng(1, "greybox/layout"));
const valley = {
  collision: createCollision(layout),
  bounds: { center: [0, 0], radius: 2600, ceiling: 900 },
  start: { x: SPAWN.x, y: SPAWN.y, z: SPAWN.z, yaw: 0 },
};
const openAir = { bounds: { center: [0, 0], radius: 1e9, ceiling: 1e9 }, start: { x: 0, y: 500, z: 0, yaw: 0 } };
const zhangjiajie = await loadZhangjiajie();

/**
 * Zhangjiajie's rock, built the way tools/worldgen/check-collision.mjs builds it: the pillars from the
 * baked distance grids, the ground rebuilt by the generator (the browser takes it from ground.glb),
 * and the tree crowns standing on that ground.
 */
async function loadZhangjiajie() {
  const { buildGround } = await load("tools/worldgen/lib/ground.mjs");
  const { createTerrain } = await load("tools/worldgen/lib/terrain.mjs");
  const { createCollisionField, GroundMesh } = await load("sim/worlds/zhangjiajie/collision.ts");
  const { CrownMap, canopyGrid } = await load("sim/worlds/zhangjiajie/crownLayout.ts");
  const baked = path.join(root, "public/sim/zhangjiajie");
  const data = JSON.parse(await readFile(path.join(baked, "world.json"), "utf8"));
  const bytes = new Uint8Array(gunzipSync(await readFile(path.join(baked, "collision.bin"))));
  const terrain = createTerrain(data.seed);
  // The same cut-outs as the bake makes under the ground chunks.
  const cutouts = data.shapes
    .filter((shape) => shape.kind === "chunk")
    .map((shape) => ({ x0: shape.box[0], x1: shape.box[3], z0: shape.box[2], z1: shape.box[5], drop: 16 }));
  const ground = buildGround(terrain, data.seed, cutouts);
  // The crowns as the world lays them out: on the plain ground everywhere but in the chunks, which have their own trees.
  const chunks = data.shapes.filter((shape) => shape.box).map((shape) => [shape.box[0], shape.box[2], shape.box[3], shape.box[5]]);
  const canopy = canopyGrid(new CrownMap(ground.positions, ground.indices, chunks));
  return {
    collision: createCollisionField({
      shapes: data.shapes,
      instances: data.instances,
      bytes,
      ground: new GroundMesh(ground.positions, ground.indices, 3000),
      canopy,
    }),
    // As in sim/worlds/zhangjiajie/index.ts.
    bounds: { center: [0, 0], radius: 2400, ceiling: 900 },
    start: { x: 40, y: 380, z: 1700, yaw: 0 },
  };
}

/** Flies for `seconds`, asking `control(time, state)` for the input at each step. Returns what happened. */
function fly(state, profile, env, seconds, control = () => NEUTRAL) {
  const tally = { grazes: 0, crashes: 0, respawns: 0 };
  const steps = Math.round(seconds / STEP);
  for (let i = 0; i < steps; i++) {
    const events = stepFlight(state, control(i * STEP, state) ?? NEUTRAL, profile, env, STEP);
    if (events.grazed) tally.grazes++;
    if (events.crashed) tally.crashes++;
    if (events.respawned) tally.respawns++;
    for (const key of ["x", "y", "z", "yaw", "pitch", "roll", "speed"]) {
      if (!Number.isFinite(state[key])) throw new Error(`${key} became ${state[key]} at ${(i * STEP).toFixed(2)} s`);
    }
  }
  return tally;
}

const results = [];
function check(name, run) {
  try {
    const detail = run();
    results.push({ name, ok: true, detail });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}
const hold = (input) => () => ({ ...NEUTRAL, ...input });
const fmt = (value, digits = 1) => value.toFixed(digits);

// ---------------------------------------------------------------------------

check("Hands off, the plane flies straight and level at cruise speed", () => {
  const s = createFlightState(openAir.start, plane);
  fly(s, plane, openAir, 8);
  expect(Math.abs(s.y - 500) < 0.01, `altitude drifted to ${s.y}`);
  expect(Math.abs(s.yaw) < 1e-9, `heading drifted to ${s.yaw}`);
  expect(Math.abs(s.speed - plane.cruiseSpeed) < 0.01, `speed is ${s.speed}`);
  return `${fmt(s.speed)} m/s, covered ${fmt(-s.z, 0)} m in 8 s`;
});

check("A held turn leans in quickly, then holds a steady rate without losing height", () => {
  const s = createFlightState(openAir.start, plane);
  let leanTime = null;
  fly(s, plane, openAir, 2, (time, state) => {
    if (leanTime === null && state.roll > plane.maxBank * 0.9 / DEG) leanTime = time;
    return { ...NEUTRAL, turn: 1 };
  });
  expect(leanTime !== null && leanTime < 0.9, `took ${leanTime} s to reach 90% of the bank`);
  const before = s.yaw;
  fly(s, plane, openAir, 1, hold({ turn: 1 }));
  let turned = before - s.yaw;
  if (turned < 0) turned += Math.PI * 2;
  const rate = turned * DEG;
  const radius = s.speed / turned;
  expect(rate > 20 && rate < 60, `turn rate is ${rate}°/s`);
  expect(Math.abs(s.y - 500) < 0.01, `altitude changed to ${s.y}`);
  // A full circle, and the plane is back where it began the circle.
  return `90% of the bank in ${fmt(leanTime, 2)} s, then ${fmt(rate)}°/s, a circle ${fmt(radius * 2, 0)} m across`;
});

check("Letting go of a turn levels the wings", () => {
  const s = createFlightState(openAir.start, plane);
  fly(s, plane, openAir, 3, hold({ turn: -1 }));
  let levelTime = null;
  fly(s, plane, openAir, 4, (time, state) => {
    if (levelTime === null && Math.abs(state.roll) < 3 / DEG) levelTime = time;
    return NEUTRAL;
  });
  expect(levelTime !== null && levelTime < 1.5, `took ${levelTime} s to level`);
  expect(Math.abs(s.roll) < 0.001, `still banked ${s.roll * DEG}° after 4 s`);
  return `wings within 3° of level after ${fmt(levelTime, 2)} s`;
});

check("Climbing costs speed and diving gains it, within limits", () => {
  const up = createFlightState(openAir.start, plane);
  fly(up, plane, openAir, 8, hold({ pitch: 1 }));
  const down = createFlightState({ ...openAir.start, y: 5000 }, plane);
  fly(down, plane, openAir, 8, hold({ pitch: -1 }));
  expect(up.pitch * DEG > plane.maxClimb * 0.9, `climb angle only reached ${up.pitch * DEG}°`);
  expect(up.speed < plane.cruiseSpeed - 2 && up.speed > plane.slowSpeed - 4, `climbing at ${up.speed} m/s`);
  expect(down.speed > plane.cruiseSpeed + 2 && down.speed <= plane.maxSpeed, `diving at ${down.speed} m/s`);
  return `climb ${fmt(up.pitch * DEG, 0)}° at ${fmt(up.speed)} m/s (${fmt(up.vy)} m/s up), dive ${fmt(-down.pitch * DEG, 0)}° at ${fmt(down.speed)} m/s`;
});

check("Boost and slow reach their speeds", () => {
  const fast = createFlightState(openAir.start, plane);
  fly(fast, plane, openAir, 10, hold({ throttle: 1 }));
  const slow = createFlightState(openAir.start, plane);
  fly(slow, plane, openAir, 10, hold({ throttle: -1 }));
  expect(Math.abs(fast.speed - plane.boostSpeed) < 0.5, `boost settles at ${fast.speed}`);
  expect(Math.abs(slow.speed - plane.slowSpeed) < 0.5, `slow settles at ${slow.speed}`);
  const s = createFlightState(openAir.start, plane);
  let reach = null;
  fly(s, plane, openAir, 10, (time, state) => {
    if (reach === null && state.speed > plane.cruiseSpeed + 0.8 * (plane.boostSpeed - plane.cruiseSpeed)) reach = time;
    return { ...NEUTRAL, throttle: 1 };
  });
  return `boost ${fmt(fast.speed)} m/s (80% of the way in ${fmt(reach)} s), slow ${fmt(slow.speed)} m/s`;
});

check("Slow and climbing hard, the nose eases down and the plane keeps flying (no stall)", () => {
  const s = createFlightState(openAir.start, plane);
  fly(s, plane, openAir, 30, hold({ pitch: 1, throttle: -1 }));
  expect(s.speed >= plane.minSpeed, `speed fell to ${s.speed}`);
  expect(s.pitch * DEG < plane.maxClimb - 2, `nose stayed at ${s.pitch * DEG}°`);
  expect(s.vy > 0, "the plane stopped climbing altogether");
  return `settles at ${fmt(s.speed)} m/s with the nose at ${fmt(s.pitch * DEG, 0)}°, still climbing ${fmt(s.vy)} m/s`;
});

check("The ceiling cannot be flown through", () => {
  const s = createFlightState(valley.start, plane);
  let highest = 0;
  fly(s, plane, { ...valley, collision: undefined }, 240, (time, state) => {
    highest = Math.max(highest, state.y);
    return { ...NEUTRAL, pitch: 1, turn: 0.3 };
  });
  expect(highest < valley.bounds.ceiling + 5, `reached ${highest} m with a ceiling of ${valley.bounds.ceiling} m`);
  return `held full climb for 4 minutes: highest point ${fmt(highest, 0)} m of ${valley.bounds.ceiling} m`;
});

check("The edge of the world holds each vehicle in like a wall, warns first, and never turns it", () => {
  const open = { ...valley, collision: undefined };
  const radius = valley.bounds.radius;
  const notes = [];
  for (const profile of [plane, carpet, dragon]) {
    // Straight out to the east at full boost, never turning.
    const s = createFlightState({ x: 0, y: 400, z: 0, yaw: -Math.PI / 2 }, profile);
    const yaw = s.yaw;
    let farthest = 0;
    let warned = null;
    fly(s, profile, open, 150, (time, state) => {
      const out = Math.hypot(state.x, state.z);
      farthest = Math.max(farthest, out);
      if (warned === null && state.edge > 0.2) warned = out;
      return { ...NEUTRAL, throttle: 1 };
    });
    expect(farthest <= radius + 0.01, `the ${profile.id} got ${fmt(farthest, 2)} m out with the edge at ${radius} m`);
    expect(s.yaw === yaw && Math.abs(s.roll) < 1e-12, `the edge turned the ${profile.id} by ${fmt(wrapAngle(s.yaw - yaw) * DEG, 2)}°`);
    expect(warned !== null && warned < radius - 150, `the ${profile.id} was told to turn back only ${warned} m out`);
    // Turned round by the pilot, it leaves the wall and the notice goes.
    fly(s, profile, open, 20, (time, state) => {
      const facing = (-Math.sin(state.yaw) * state.x - Math.cos(state.yaw) * state.z) / Math.hypot(state.x, state.z);
      return facing > -0.95 ? { ...NEUTRAL, turn: 1 } : NEUTRAL;
    });
    fly(s, profile, open, 6);
    expect(s.edge < 0.2 && Math.hypot(s.x, s.z) < radius - 50, `turned back, the ${profile.id} is still at the edge (${fmt(Math.hypot(s.x, s.z), 0)} m)`);
    notes.push(`${profile.id} warned at ${fmt(warned, 0)} m, held at ${fmt(farthest, 1)} m`);
  }
  // Met at an angle, the wall lets the plane slide along it. (It is round, so further on the plane faces into it.)
  const slide = createFlightState({ x: radius - 300, y: 400, z: 0, yaw: -Math.PI / 4 }, plane);
  let farthest = 0;
  let along = null;
  fly(slide, plane, open, 25, (time, state) => {
    const out = Math.hypot(state.x, state.z);
    farthest = Math.max(farthest, out);
    if (along === null && out > radius - 5) along = Math.abs(state.vx * state.z - state.vz * state.x) / out;
    return NEUTRAL;
  });
  expect(farthest <= radius + 0.01, `sliding, the plane got ${fmt(farthest, 2)} m out`);
  expect(along !== null && along > plane.cruiseSpeed * 0.5, `met at about 40°, the wall slowed the plane along it to ${along} m/s`);
  return `edge at ${radius} m, notice from ${fmt(radius * EDGE_WARN, 0)} m: ${notes.join("; ")}; met at about 40° the plane slides along it at ${fmt(along)} m/s`;
});

check("Hands off, nothing steers: flown at a pillar the plane holds its line until it hits", () => {
  const target = [...layout.pillars].sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
  let hit = 0;
  let approaches = 0;
  const trials = 24;
  for (let i = 0; i < trials; i++) {
    const bearing = (i / trials) * Math.PI * 2;
    const from = { x: target.x + Math.sin(bearing) * 600, y: target.height * 0.5, z: target.z + Math.cos(bearing) * 600, yaw: bearing };
    // Only use approaches that start in the clear.
    if (valley.collision.distance(from.x, from.y, from.z) < 60) continue;
    approaches++;
    const s = createFlightState(from, plane);
    const line = { yaw: s.yaw, x: s.x, y: s.y, z: s.z };
    let touched = false;
    const tally = fly(s, plane, valley, 16, (time, state) => {
      if (state.shake > 0 || state.crash > 0) touched = true;
      if (!touched) {
        // Still on the line it started on: same heading, wings and nose level, exactly.
        expect(state.yaw === line.yaw && state.roll === 0 && state.pitch === 0, `the plane turned at ${fmt(time, 2)} s with no input`);
        expect(Math.abs(state.y - line.y) < 1e-9, `the plane climbed or sank at ${fmt(time, 2)} s with no input`);
      }
      return NEUTRAL;
    });
    if (tally.crashes + tally.grazes > 0) hit++;
  }
  expect(hit === approaches, `${approaches - hit} of ${approaches} dead-centre approaches missed the pillar`);
  return `${approaches} dead-centre approaches from all sides: each held its heading, height and level wings to the pillar and hit it`;
});

check("Hands off low among Zhangjiajie's pillars, nothing steers the vehicles and rock never holds them", () => {
  const field = zhangjiajie.collision;
  const random = createRng(5, "flight-check/zhangjiajie");
  const starts = [];
  while (starts.length < 40) {
    const distance = 1700 * Math.sqrt(random());
    const angle = random() * Math.PI * 2;
    const x = Math.cos(angle) * distance;
    const z = Math.sin(angle) * distance;
    const y = field.groundHeight(x, z) + 40 + 160 * random();
    const yaw = random() * Math.PI * 2;
    if (field.distance(x, y, z) >= 60) starts.push({ x, y, z, yaw });
  }
  const counts = [];
  for (const profile of [plane, carpet, dragon]) {
    let crashes = 0;
    let inside = 0;
    let steered = 0;
    for (const start of starts) {
      const s = createFlightState(start, profile);
      const yaw = s.yaw;
      let touched = false;
      crashes += fly(s, profile, zhangjiajie, 60, (time, state) => {
        if (state.crash <= 0 && field.distance(state.x, state.y, state.z) < -1) inside++;
        if (state.shake > 0 || state.crash > 0) touched = true;
        if (!touched && (state.yaw !== yaw || state.roll !== 0 || state.pitch !== 0)) steered++;
        return NEUTRAL;
      }).crashes;
    }
    expect(steered === 0, `the ${profile.id} was turned or pitched with no input on ${steered} steps before touching rock`);
    expect(inside === 0, `the ${profile.id} was inside rock on ${inside} steps`);
    counts.push(`${profile.id} ${crashes}`);
  }
  return `${starts.length} one-minute flights each, 40 to 200 m above the ground or the treetops: none turned before touching rock, never inside rock; crashes ${counts.join(", ")}`;
});

check("A wing scraped along a pillar bounces off and flies on", () => {
  const target = layout.pillars[0];
  // Aim to pass with the centre of the plane just inside the pillar's surface.
  const mid = target.height * 0.5;
  const surface = target.baseRadius * (1 - (1 - 0.8) * 0.5);
  const s = createFlightState({ x: target.x + surface - 1, y: mid, z: target.z + 300, yaw: 0 }, plane);
  const tally = fly(s, plane, valley, 9);
  expect(tally.grazes > 0, "the plane never touched the pillar");
  expect(tally.crashes === 0, "a glancing touch counted as a crash");
  expect(valley.collision.distance(s.x, s.y, s.z) > plane.radius, "the plane ended up inside rock");
  return `glancing pass: ${tally.grazes} contact steps, no crash, flying on at ${fmt(s.speed)} m/s`;
});

check("A head-on hit fades out and puts the plane back on a safe stretch of its path", () => {
  const target = [...layout.pillars].sort((a, b) => Math.hypot(a.x, a.z - 600) - Math.hypot(b.x, b.z - 600))[0];
  const s = createFlightState({ x: target.x, y: target.height * 0.5, z: target.z + 500, yaw: 0 }, plane);
  let crashAt = null;
  let crashPoint = null;
  let backAt = null;
  const steps = Math.round(20 / STEP);
  for (let i = 0; i < steps; i++) {
    const events = stepFlight(s, NEUTRAL, plane, valley, STEP);
    if (events.crashed && crashAt === null) {
      crashAt = i * STEP;
      crashPoint = { x: s.x, y: s.y, z: s.z };
    }
    if (events.respawned && backAt === null) {
      backAt = i * STEP;
      const back = Math.hypot(s.x - crashPoint.x, s.y - crashPoint.y, s.z - crashPoint.z);
      expect(back > 60, `put back only ${back} m from the crash`);
      expect(valley.collision.distance(s.x, s.y, s.z) > 20, "put back too close to rock");
      expect(Math.abs(s.roll) < 1e-9 && Math.abs(s.pitch) < 1e-9, "not put back level");
    } else if (backAt !== null && i * STEP - backAt < 3) {
      // Put back where the way ahead is clear for a few seconds: time for the pilot to turn.
      expect(!events.crashed && !events.grazed, `hit rock ${fmt(i * STEP - backAt)} s after being put back`);
    }
  }
  expect(crashAt !== null, "the plane never crashed");
  expect(backAt !== null, "the plane was never put back");
  expect(Math.abs(backAt - crashAt - CRASH_FADE) < 0.02, `the fade took ${backAt - crashAt} s`);
  return `crash at ${fmt(crashAt)} s, flying again ${fmt(backAt - crashAt, 2)} s later, clear of rock for the next 3 s`;
});

check("The ground: a shallow touch skims, a steep dive crashes", () => {
  const flat = { ...valley, collision: { distance: (x, y) => y, normal: (x, y, z, out) => ((out.x = 0), (out.y = 1), (out.z = 0), out) } };
  const shallow = createFlightState({ x: 0, y: 30, z: 0, yaw: 0 }, plane);
  const skim = fly(shallow, plane, flat, 8, (time) => ({ ...NEUTRAL, pitch: time < 3 ? -0.25 : 0 }));
  const steep = createFlightState({ x: 0, y: 300, z: 0, yaw: 0 }, plane);
  const dive = fly(steep, plane, flat, 12, hold({ pitch: -1 }));
  expect(skim.grazes > 0 && skim.crashes === 0, `shallow touch: ${skim.grazes} grazes, ${skim.crashes} crashes`);
  expect(dive.crashes === 1, `steep dive: ${dive.crashes} crashes`);
  // A dive let go: the nose levels by itself and the plane flies on level, nothing more.
  const released = createFlightState({ x: 0, y: 200, z: 0, yaw: 0 }, plane);
  let lowest = Infinity;
  const glide = fly(released, plane, flat, 30, (time, state) => {
    lowest = Math.min(lowest, state.y);
    return { ...NEUTRAL, pitch: time < 4 ? -0.6 : 0 };
  });
  expect(glide.crashes === 0 && glide.grazes === 0, "a dive let go at 200 m reached the ground");
  expect(Math.abs(released.pitch) < 1e-3 && Math.abs(released.vy) < 0.05, `let go, the nose is still at ${fmt(released.pitch * DEG, 2)}°`);
  return `skim bounces, 40° dive crashes; a dive let go at 200 m levels out ${fmt(lowest, 0)} m above the ground`;
});

check("The same inputs give exactly the same flight", () => {
  const run = () => {
    const s = createFlightState(valley.start, plane);
    fly(s, plane, valley, 45, (time) => ({
      pitch: Math.sin(time * 0.7) * 0.6,
      turn: Math.sin(time * 0.31) > 0 ? 1 : -0.5,
      throttle: Math.sin(time * 0.13),
      strafe: 0,
    }));
    return [s.x, s.y, s.z, s.yaw, s.pitch, s.roll, s.speed].join(",");
  };
  const first = run();
  expect(first === run(), "two runs with the same inputs ended differently");
  return "two 45 s flights with the same inputs end on identical numbers";
});

check("The carpet can stop, turn on the spot, rise straight up and slide sideways", () => {
  const s = createFlightState(openAir.start, carpet);
  fly(s, carpet, openAir, 8, hold({ throttle: -1 }));
  expect(s.speed < 0.2, `still moving at ${s.speed} m/s`);
  const parked = { x: s.x, y: s.y, z: s.z, yaw: s.yaw };
  fly(s, carpet, openAir, 3, hold({ throttle: -1 }));
  expect(Math.hypot(s.x - parked.x, s.y - parked.y, s.z - parked.z) < 0.5, "drifted while hovering");
  fly(s, carpet, openAir, 2, hold({ throttle: -1, turn: 1 }));
  let turned = parked.yaw - s.yaw;
  if (turned < 0) turned += Math.PI * 2;
  expect(Math.abs((turned * DEG) / 2 - carpet.hoverYawRate) < 12, `turned ${(turned * DEG) / 2}°/s on the spot`);
  const before = s.y;
  fly(s, carpet, openAir, 3, hold({ throttle: -1, pitch: 1 }));
  const rise = (s.y - before) / 3;
  expect(rise > carpet.hoverClimb * 0.7, `rose at ${rise} m/s`);
  expect(Math.abs(s.pitch) < 0.05, "the nose pitched up while hovering");
  const at = { x: s.x, z: s.z };
  fly(s, carpet, openAir, 3, hold({ throttle: -1, strafe: 1 }));
  const slid = Math.hypot(s.x - at.x, s.z - at.z) / 3;
  expect(slid > carpet.slide * 0.7, `slid at ${slid} m/s`);
  return `stops in under 8 s, turns ${fmt((turned * DEG) / 2, 0)}°/s on the spot, rises ${fmt(rise)} m/s, slides ${fmt(slid)} m/s`;
});

check("The dragon flies level hands off, and can stop, turn on the spot and rise like the carpet", () => {
  const s = createFlightState(openAir.start, dragon);
  fly(s, dragon, openAir, 8);
  expect(Math.abs(s.y - 500) < 0.01 && Math.abs(s.yaw) < 1e-9, `drifted to ${s.y} m, heading ${s.yaw * DEG}°`);
  expect(Math.abs(s.speed - dragon.cruiseSpeed) < 0.01, `cruising at ${s.speed} m/s`);
  const cruising = s.speed;
  fly(s, dragon, openAir, 8, hold({ throttle: -1 }));
  expect(s.speed < 0.2, `still moving at ${s.speed} m/s`);
  const yaw = s.yaw;
  fly(s, dragon, openAir, 2, hold({ throttle: -1, turn: 1 }));
  let turned = yaw - s.yaw;
  if (turned < 0) turned += Math.PI * 2;
  expect(Math.abs((turned * DEG) / 2 - dragon.hoverYawRate) < 12, `turned ${(turned * DEG) / 2}°/s on the spot`);
  const before = s.y;
  fly(s, dragon, openAir, 3, hold({ throttle: -1, pitch: 1 }));
  const rise = (s.y - before) / 3;
  expect(rise > dragon.hoverClimb * 0.7, `rose at ${rise} m/s`);
  return `cruises level at ${fmt(cruising)} m/s, stops, turns ${fmt((turned * DEG) / 2, 0)}°/s on the spot, rises ${fmt(rise)} m/s`;
});

/**
 * Flies the dragon as the page does: the flight model, the path it leaves
 * (pulled round behind it when slow), and the body laid along that path.
 */
function flyDragon(legs, start = openAir.start) {
  const s = createFlightState(start, dragon);
  const path = new FlightPath(PATH_LENGTH);
  path.reset(s.x, s.y, s.z, s.yaw);
  const trail = [[s.x, s.y, s.z]];
  for (const [seconds, input] of legs) {
    const steps = Math.round(seconds / STEP);
    for (let i = 0; i < steps; i++) {
      const [fromX, fromY, fromZ] = [s.x, s.y, s.z];
      stepFlight(s, { ...NEUTRAL, ...input }, dragon, openAir, STEP);
      // As sim/flight/session.ts does it.
      const share = pullShare(s.speed, dragon.cruiseSpeed);
      path.carry(s.x - fromX, s.y - fromY, s.z - fromZ, share);
      path.record(s.x, s.y, s.z, s.yaw, s.pitch, s.roll);
      if (share > 0) path.pullBehind(s.x, s.y, s.z, s.yaw, s.pitch, s.roll, share, STEP);
      trail.push([s.x, s.y, s.z]);
    }
  }
  const body = new BodyLine();
  const up = upVector(s.yaw, s.pitch, s.roll, { x: 0, y: 1, z: 0 });
  const head = {
    x: s.x,
    y: s.y,
    z: s.z,
    forwardX: -Math.sin(s.yaw) * Math.cos(s.pitch),
    forwardY: Math.sin(s.pitch),
    forwardZ: -Math.cos(s.yaw) * Math.cos(s.pitch),
    upX: up.x,
    upY: up.y,
    upZ: up.z,
  };
  body.update(head, path, { dt: 1 / 60, speed: s.speed, boost: 0 });
  return { s, path, body, head, trail };
}

/** The tightest bend along the body, as a share of the body's own radius there: below 1 the body would fold through itself. */
function tightestBend(body) {
  let tightest = Infinity;
  let at = 0;
  for (let i = 1; i < RINGS - 1; i++) {
    const [a, b, c] = [(i - 1) * 3, i * 3, (i + 1) * 3];
    const u = [0, 1, 2].map((k) => body.centre[b + k] - body.centre[a + k]);
    const v = [0, 1, 2].map((k) => body.centre[c + k] - body.centre[b + k]);
    const lu = Math.hypot(...u);
    const lv = Math.hypot(...v);
    const angle = Math.acos(Math.min(1, Math.max(-1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / lu / lv)));
    const ratio = angle > 1e-9 ? (0.5 * (lu + lv)) / angle / body.radius[i] : Infinity;
    if (ratio < tightest) {
      tightest = ratio;
      at = body.s[i];
    }
  }
  return { ratio: tightest, at };
}

/** Distance from a point to the nearest stretch of a polyline. */
function distanceToLine(point, line) {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ap = [point[0] - a[0], point[1] - a[1], point[2] - a[2]];
    const t = Math.min(1, Math.max(0, (ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2]) / Math.max(1e-12, ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
    best = Math.min(best, Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t));
  }
  return best;
}

check("In flight the dragon's body lies along the path the head has flown, at its full length", () => {
  // Straight, then a hard turn, then a climbing turn the other way: the body ends up across all three.
  const { body, trail } = flyDragon([
    [2, {}],
    [1.5, { turn: 1 }],
    [1.2, { turn: -1, pitch: 0.6 }],
  ]);
  let length = 0;
  let farthest = 0;
  for (let i = 0; i < RINGS; i++) {
    const at = i * 3;
    if (i > 0) length += Math.hypot(...[0, 1, 2].map((k) => body.onPath[at + k] - body.onPath[at - 3 + k]));
    // Past the neck, where the body leaves the head's own line, the rings sit on the flown path itself.
    if (body.s[i] > 5) farthest = Math.max(farthest, distanceToLine([body.onPath[at], body.onPath[at + 1], body.onPath[at + 2]], trail.slice(-1000)));
  }
  const wanted = BODY_END - BODY_START;
  expect(Math.abs(length - wanted) < wanted * 0.01, `the body is ${length} m long along the path, not ${wanted} m`);
  expect(farthest < 0.05, `a ring sits ${farthest} m off the flown path`);
  // The wave moves the body about the path, but only by its own size.
  let wave = 0;
  for (let i = 0; i < RINGS; i++) {
    const at = i * 3;
    if (body.s[i] > 5) wave = Math.max(wave, Math.hypot(...[0, 1, 2].map((k) => body.centre[at + k] - body.onPath[at + k])));
  }
  expect(wave < 1.6, `the wave moves the body ${wave} m off the path`);
  const bend = tightestBend(body);
  expect(bend.ratio > 1.5, `the body bends to ${bend.ratio} times its radius at ${bend.at} m`);
  return `${fmt(length, 2)} m along the path (of ${fmt(wanted, 2)}), rings within ${fmt(farthest * 100, 1)} cm of it, the wave within ${fmt(wave, 2)} m, tightest bend ${fmt(bend.ratio)}× the body's radius`;
});

check("Turning on the spot, rising or sliding, the dragon's body swings round behind its head without folding", () => {
  const hover = [[2, {}], [6, { throttle: -1 }]];
  const cases = [
    ["half turn", [...hover, [3.4, { throttle: -1, turn: 1 }]]],
    ["full spin for 20 s", [...hover, [20, { throttle: -1, turn: -1 }]]],
    ["rise", [...hover, [3, { throttle: -1, pitch: 1 }]]],
    ["slide", [...hover, [3, { throttle: -1, strafe: 1 }]]],
    ["sink, slide and turn", [...hover, [3, { throttle: -1, pitch: -1, strafe: -1, turn: 0.5 }]]],
  ];
  const notes = [];
  for (const [name, legs] of cases) {
    const { body, head } = flyDragon(legs);
    const bend = tightestBend(body);
    expect(bend.ratio > 1.0, `${name}: the body bends to ${fmt(bend.ratio, 2)} times its radius at ${fmt(bend.at)} m`);
    // Down the neck the body leads away behind the head, not back past it. (Further on it may coil round beside the head.)
    const i = Math.round(((3 - BODY_START) / (BODY_END - BODY_START)) * (RINGS - 1));
    const toward = [body.centre[i * 3] - head.x, body.centre[i * 3 + 1] - head.y, body.centre[i * 3 + 2] - head.z];
    const behind = -(toward[0] * head.forwardX + toward[1] * head.forwardY + toward[2] * head.forwardZ) / Math.hypot(...toward);
    expect(behind > 0.6, `${name}: 3 m down the neck the body points only ${fmt(behind, 2)} of the way back from the head`);
    notes.push(`${name} ${fmt(bend.ratio)}×`);
  }
  return `neck leads away behind the head in every case; tightest bend as a share of the body's radius: ${notes.join(", ")}`;
});

check("Moved rather than flown, the dragon's body starts again straight behind its head", () => {
  const { path } = flyDragon([[2, {}], [2, { turn: 1 }]]);
  // A jump far away, as when the pilot starts again.
  path.record(5000, 400, 5000, 0.5, 0, 0);
  const point = { x: 0, y: 0, z: 0, upX: 0, upY: 0, upZ: 0 };
  const last = path.point(path.count - 1, point);
  const back = Math.hypot(last.x - 5000, last.y - 400, last.z - 5000);
  const wanted = (path.count - 1) * path.spacing;
  expect(Math.abs(back - wanted) < 1e-6, `the oldest point is ${back} m from the new spot, not ${wanted} m`);
  const along = (last.x - 5000) * Math.sin(0.5) + (last.z - 5000) * Math.cos(0.5);
  expect(Math.abs(along - wanted) < 1e-6, "the new path is not straight behind the new heading");
  return `${path.count} points laid ${fmt(wanted, 2)} m straight back from the new spot`;
});

// ----- The walk to the plane -------------------------------------------------

/**
 * Walks toward (x, z) the way someone at the keys would: turning to face it, then going forward. Stops within
 * `near` metres of it or after `seconds`. Returns the seconds it took, or null if it never got there.
 */
function walkTo(state, floor, [x, z], { near = 0.6, seconds = 60, run = false } = {}) {
  const steps = Math.round(seconds / STEP);
  for (let i = 0; i < steps; i++) {
    const dx = x - state.x;
    const dz = z - state.z;
    if (Math.hypot(dx, dz) <= near) return i * STEP;
    // The heading that faces the target, and how far off it the walker is. Positive `turn` turns right.
    const off = wrapAngle(Math.atan2(-dx, -dz) - state.heading);
    const turn = Math.max(-1, Math.min(1, -off * 4));
    stepWalk(state, { forward: Math.abs(off) < 0.5 ? 1 : 0, turn, run }, floor, STEP);
  }
  return null;
}

/** Walks straight ahead on `heading` from (x, z) for `seconds`. Returns the state it ends in. */
function walkInto(route, [x, z], heading, seconds = 6, run = true) {
  const y = route.floor(x, z);
  expect(y !== null, `there is no floor at ${x}, ${z} to start from`);
  const state = createWalkState({ position: [x, y, z], heading });
  const steps = Math.round(seconds / STEP);
  for (let i = 0; i < steps; i++) {
    stepWalk(state, { forward: 1, turn: 0, run }, route.floor, STEP);
    const floor = route.floor(state.x, state.z);
    expect(floor !== null, `the walker left the floor at ${fmt(state.x)}, ${fmt(state.z)}`);
    expect(Math.abs(floor - state.y) < 1e-6, `the walker is ${fmt(state.y - floor, 2)} m off the floor at ${fmt(state.x)}, ${fmt(state.z)}`);
  }
  return state;
}

check("On foot at Zhangjiajie's gate, the walk from the plaza reaches the ticket booth, climbs the stairs and gets to the plane", () => {
  const route = createWalk();
  const notes = [];
  for (const run of [false, true]) {
    const state = createWalkState(route.start);
    expect(route.floor(state.x, state.z) === state.y, "the walk does not start on its floor");
    expect(!within(state, route.ticket.position, route.ticket.reach), "the walk starts within reach of the ticket booth");
    expect(!within(state, route.plane.position, route.plane.reach), "the walk starts within reach of the plane");
    let time = 0;
    // To the booth's window; then to the foot of the stairs, their top, and on toward the plane until it is within reach.
    const near = (x, z) => () => Math.hypot(state.x - x, state.z - z) < 1;
    const legs = [
      { name: "the ticket booth", to: [route.ticket.position[0], route.ticket.position[2]], done: () => within(state, route.ticket.position, route.ticket.reach) },
      { name: "the foot of the stairs", to: [AXIS_X, PLAZA.north + 1.5], done: near(AXIS_X, PLAZA.north + 1.5) },
      { name: "the top of the stairs", to: [AXIS_X, GATE_FLOOR.south - 1.5], done: near(AXIS_X, GATE_FLOOR.south - 1.5) },
      { name: "the plane", to: [route.plane.position[0], route.plane.position[2]], done: () => within(state, route.plane.position, route.plane.reach) },
    ];
    let highest = state.y;
    let lowest = state.y;
    for (const leg of legs) {
      let reached = false;
      for (let i = 0; i < 90 / STEP && !reached; i++) {
        const dx = leg.to[0] - state.x;
        const dz = leg.to[1] - state.z;
        const off = wrapAngle(Math.atan2(-dx, -dz) - state.heading);
        const before = state.y;
        stepWalk(state, { forward: Math.abs(off) < 0.5 ? 1 : 0, turn: Math.max(-1, Math.min(1, -off * 4)), run }, route.floor, STEP);
        expect(Math.abs(state.y - before) <= WALK.maxStep, `the walker jumped ${fmt(state.y - before, 2)} m in one step at ${fmt(state.x)}, ${fmt(state.z)}`);
        expect(route.floor(state.x, state.z) === state.y, `the walker is off the floor at ${fmt(state.x)}, ${fmt(state.z)}`);
        highest = Math.max(highest, state.y);
        lowest = Math.min(lowest, state.y);
        time += STEP;
        reached = leg.done();
      }
      expect(reached, `${run ? "running" : "walking"}, the walker never got within reach of ${leg.name}: stopped at ${fmt(state.x)}, ${fmt(state.y)}, ${fmt(state.z)}`);
      if (leg.name === "the plane") {
        expect(Math.abs(state.y - route.plane.position[1]) < 0.01, `the walker reached the plane at ${fmt(state.y)} m, not on the plane's floor at ${fmt(route.plane.position[1])} m`);
        expect(highest - lowest > 1, "the walk to the plane climbed nothing: where are the stairs?");
      }
    }
    // The climb is meant to be short: the whole walk should take under a minute, and half that at a run.
    expect(time < (run ? 32 : 55), `${run ? "running" : "walking"}, the walk took ${fmt(time)} s`);
    notes.push(`${run ? "running" : "walking"} ${fmt(time)} s`);
  }
  const takeoff = route.takeoff;
  expect(takeoff.position[1] > route.plane.position[1], "the takeoff point is not above the floor the plane waits on");
  return `plaza to ticket to plane: ${notes.join(", ")}; the plane then leaves from ${takeoff.position.map((v) => fmt(v)).join(", ")} at ${takeoff.speed} m/s`;
});

check("On foot, the walker cannot leave the floor: not off the plaza, off the side of the stairs, into the booth or into the plane", () => {
  const route = createWalk();
  const start = route.start.position;
  const tried = [];
  // Off each side of the plaza and its back, running straight at the edge and along it at a slant.
  for (const heading of [Math.PI / 2, -Math.PI / 2, Math.PI, Math.PI * 0.75, -Math.PI * 0.75, Math.PI / 4, -Math.PI / 4]) {
    const end = walkInto(route, [start[0], start[2]], heading, 12);
    tried.push(end);
  }
  // Off the side of the stairs half way up, both ways.
  const top = route.plane.position[1];
  let half = null;
  for (let z = start[2]; z > route.plane.position[2] && half === null; z -= 0.25) {
    const y = route.floor(start[0], z);
    if (y !== null && y > start[1] + (top - start[1]) * 0.25 && y < start[1] + (top - start[1]) * 0.4) half = z;
  }
  expect(half !== null, "found no stairs between the plaza and the plane's floor on the walk's axis");
  for (const heading of [Math.PI / 2, -Math.PI / 2]) tried.push(walkInto(route, [start[0], half], heading, 6));
  // Into the booth from in front of its window, and into the plane from every side.
  const [bx, , bz] = route.ticket.position;
  const state = createWalkState(route.start);
  expect(walkTo(state, route.floor, [bx - 1, bz], { seconds: 60 }) !== null, "the walker could not reach the booth's window");
  for (const heading of [-Math.PI / 2, -Math.PI / 2 + 0.6, -Math.PI / 2 - 0.6]) tried.push(walkInto(route, [state.x, state.z], heading, 6));
  const [px, , pz] = route.plane.position;
  for (const [ox, oz, heading] of [[0, 12, 0], [0, -12, Math.PI], [12, 0, Math.PI / 2], [-12, 0, -Math.PI / 2], [9, 9, Math.PI / 4]]) {
    const end = walkInto(route, [px + ox, pz + oz], heading, 6);
    expect(route.floor(px, pz) === null, "the plane does not stand in the walker's way: there is floor under it");
    expect(Math.hypot(end.x - px, end.z - pz) > 1, `the walker walked into the plane, to ${fmt(end.x)}, ${fmt(end.z)}`);
    tried.push(end);
  }
  // Wherever they ended up, they have room to stand and can still walk away.
  for (const end of tried) {
    const y = route.floor(end.x, end.z);
    expect(y !== null && Math.abs(y - end.y) < 1e-6, `the walker ended off the floor at ${fmt(end.x)}, ${fmt(end.z)}`);
    const back = { ...end };
    placeWalker(back, [end.x, end.y, end.z], end.heading + Math.PI);
    for (let i = 0; i < 2 / STEP; i++) stepWalk(back, { forward: 1, turn: 0, run: false }, route.floor, STEP);
    expect(Math.hypot(back.x - end.x, back.z - end.z) > 2, `the walker is stuck at ${fmt(end.x)}, ${fmt(end.z)}: turned round, they got ${fmt(Math.hypot(back.x - end.x, back.z - end.z))} m in 2 s`);
  }
  return `ran at ${tried.length} edges and walls: held on the floor at every one, and walked away again`;
});

check("The same keys give exactly the same walk", () => {
  const route = createWalk();
  const walk = () => {
    const state = createWalkState(route.start);
    for (let i = 0; i < 40 / STEP; i++) {
      const t = i * STEP;
      stepWalk(state, { forward: Math.sin(t * 0.7) > -0.6 ? 1 : -1, turn: Math.sin(t * 1.3), run: Math.sin(t * 0.31) > 0 }, route.floor, STEP);
    }
    return state;
  };
  const a = walk();
  const b = walk();
  for (const key of Object.keys(a)) expect(a[key] === b[key], `${key} differs between two identical walks: ${a[key]} and ${b[key]}`);
  return `40 s of turning, backing up and running ended at ${fmt(a.x, 3)}, ${fmt(a.y, 3)}, ${fmt(a.z, 3)} both times`;
});

// ---------------------------------------------------------------------------

let failed = 0;
for (const result of results) {
  if (!result.ok) failed++;
  console.log(`${result.ok ? "ok  " : "FAIL"} ${result.name}\n     ${result.detail}`);
}
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exit(failed > 0 ? 1 : 0);
