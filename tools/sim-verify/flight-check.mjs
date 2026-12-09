#!/usr/bin/env node
// Checks the flight model by flying it without a browser.
//
// The model is plain arithmetic, so a few minutes of flight run in well under
// a second here. Each check flies a scripted input and compares what happened
// with what the plan promises: level flight stays level, a held turn is steady,
// nothing but the pilot steers, the world's edge holds the plane in without
// turning it, a crash puts it back somewhere safe. The walk to the plane is
// arithmetic too, so it is walked here as well: from the plaza to the ticket
// booth, up the stairs and to the plane, and into everything in the way. So is
// the plane's run from the gate into the air, which is followed step by step,
// and the camera that follows the walker, which must neither jump nor show
// what lies under the floor.
//
//   npm run sim:flight-check
//
// Prints one line per check and exits with 1 if any of them fails.

import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { keysToward, wayFinder } from "./way.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const load = (file) => import(path.join(root, file));
const { createFlightState, stepFlight, resetFlight, wrapAngle, NEUTRAL, CRASH_FADE, EDGE_WARN } = await load("sim/flight/model.ts");
const { plane, carpet, dragon } = await load("sim/flight/profile.ts");
const { FlightPath, pullShare, upVector } = await load("sim/flight/path.ts");
const { BodyLine, PATH_LENGTH, RINGS, BODY_START, BODY_END } = await load("sim/flight/dragon/body.ts");
const { buildLayout, createCollision, SPAWN } = await load("sim/worlds/greybox/layout.ts");
const { createRng } = await load("sim/core/rng.ts");
const { planTakeoff, takeoffAt, emptyMoment } = await load("sim/flight/takeoff.ts");
const { createWalkState, placeWalker, stepWalk, within, WALK } = await load("sim/walk/motion.ts");
const { WalkCamera } = await load("sim/walk/camera.ts");
const gate = await load("sim/worlds/zhangjiajie/gate.ts");
const { createWalk } = gate;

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
  const { forest: gateForest } = await load("sim/worlds/zhangjiajie/gate.ts");
  const baked = path.join(root, "public/sim/zhangjiajie");
  const data = JSON.parse(await readFile(path.join(baked, "world.json"), "utf8"));
  const bytes = new Uint8Array(gunzipSync(await readFile(path.join(baked, "collision.bin"))));
  const terrain = createTerrain(data.seed);
  // The same cut-outs as the bake makes under the ground chunks.
  const cutouts = data.shapes
    .filter((shape) => shape.kind === "chunk")
    .map((shape) => ({ x0: shape.box[0], x1: shape.box[3], z0: shape.box[2], z1: shape.box[5], drop: 16 }));
  const ground = buildGround(terrain, data.seed, cutouts);
  // The crowns as the world lays them out: on the plain ground everywhere but in the chunks, which have their own trees,
  // and at the gate as its layout has them.
  const chunks = data.shapes.filter((shape) => shape.box).map((shape) => [shape.box[0], shape.box[2], shape.box[3], shape.box[5]]);
  const canopy = canopyGrid(new CrownMap(ground.positions, ground.indices, chunks, gateForest));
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

// ----- The run from the gate ---------------------------------------------------

/** The plane's wing tips are this far from its middle (m), and its origin stands this far above its wheels (m). */
const HALF_SPAN = 5.5;
const ABOVE_WHEELS = 1.5;

/**
 * A gate laid out for a run: level ground at 100 m that ends `ground` m ahead of the plane, which faces north, and a
 * takeoff point `ahead` m on. A `person` ([x, z]) stands on the ground, which leaves a gap in the floor around them.
 */
function gateSite({ ahead = 80, up = 3, ground = 50, speed = 45, aside = 0, heading = 0, collision, person = null } = {}) {
  return {
    parked: { x: 0, y: 100 + ABOVE_WHEELS, z: 0, heading: 0 },
    ground: 100,
    takeoff: { position: [aside, 100 + ABOVE_WHEELS + up, -ahead], heading, speed },
    cruiseSpeed: plane.cruiseSpeed,
    slowestSpeed: plane.minSpeed,
    halfSpan: HALF_SPAN,
    // No floor under the plane itself, as at a real gate.
    floor: (x, z) => {
      if (Math.abs(x) < 6 && Math.abs(z) < 5) return null;
      if (person && Math.hypot(x - person[0], z - person[1]) < 0.6) return null;
      return z > -ground && z < 30 && Math.abs(x) < 20 ? 100 : null;
    },
    collision,
  };
}

/** Follows a run step by step, checking that it is one smooth motion. Returns what it found on the way. */
function followRun(run) {
  const now = emptyMoment();
  const steps = Math.ceil(run.duration / STEP);
  let last = { ...takeoffAt(run, 0, now) };
  expect(last.x === run.from.x && last.y === run.from.y && last.z === run.from.z && last.speed === 0, "the run does not start standing where the plane waits");
  let steepest = 0;
  let liftedAt = null;
  for (let i = 1; i <= steps; i++) {
    takeoffAt(run, i * STEP, now);
    const moved = Math.hypot(now.x - last.x, now.z - last.z);
    expect(now.speed >= last.speed - 1e-9, `the plane lost speed ${fmt(i * STEP, 2)} s into the run`);
    expect(moved <= Math.max(now.speed, last.speed) * STEP * 1.01 + 1e-9, `the plane jumped ${fmt(moved, 2)} m in one step ${fmt(i * STEP, 2)} s into the run`);
    expect(now.y >= last.y - 1e-9, `the plane sank ${fmt(i * STEP, 2)} s into the run`);
    expect(now.pitch >= 0, `the nose pointed down ${fmt(i * STEP, 2)} s into the run`);
    // The nose points along the way the plane is going.
    if (moved > 1e-6) expect(Math.abs(Math.atan2(now.y - last.y, moved) - (now.pitch + last.pitch) / 2) < 0.01, `the nose is off the path ${fmt(i * STEP, 2)} s into the run`);
    if (liftedAt === null && now.y > run.from.y + 1e-6) liftedAt = Math.hypot(last.x - run.from.x, last.z - run.from.z);
    steepest = Math.max(steepest, now.pitch);
    last = { ...now };
  }
  expect(Math.hypot(last.x - run.to.x, last.y - run.to.y, last.z - run.to.z) < 1e-9, "the run does not end at the takeoff point");
  expect(Math.abs(wrapAngle(last.yaw - run.endHeading)) < 1e-9, "the run does not end on the heading the flight leaves on");
  expect(Math.abs(last.speed - run.speed) < 1e-9 && last.done === 1, "the run does not end at its speed");
  return { liftedAt: liftedAt ?? run.length, steepest, end: last };
}

/** The flight as it is handed the plane at the end of a run (FlightSession.stepRun). */
function flightFromRun(run, end) {
  const s = createFlightState({ x: end.x, y: end.y, z: end.z, yaw: end.yaw }, plane);
  s.pitch = end.pitch;
  s.speed = end.speed / Math.cos(end.pitch);
  s.vx = -Math.sin(run.heading) * end.speed;
  s.vy = Math.tan(end.pitch) * end.speed;
  s.vz = -Math.cos(run.heading) * end.speed;
  return s;
}

check("From the gate the plane runs along the ground, lifts off and reaches the takeoff point at speed, in one smooth motion", () => {
  const run = planTakeoff(gateSite());
  expect(typeof run !== "string", `no run was laid out: ${run}`);
  const { liftedAt, steepest, end } = followRun(run);
  expect(liftedAt <= 50 - 1.5 && liftedAt >= 0.15 * run.length, `the wheels left the ground ${fmt(liftedAt)} m along: the ground ends at 50 m`);
  expect(steepest * DEG <= 25, `the run climbs at ${fmt(steepest * DEG)}°`);
  // The flight model takes the plane from the end of the run without a jolt, and climbs away.
  const s = flightFromRun(run, end);
  const before = { x: s.x, y: s.y, z: s.z };
  stepFlight(s, NEUTRAL, plane, openAir, STEP);
  const first = Math.hypot(s.x - before.x, s.y - before.y, s.z - before.z);
  expect(Math.abs(first - s.speed * STEP) < 0.02 * s.speed * STEP, `the first step of flight moved ${fmt(first, 3)} m, not ${fmt(s.speed * STEP, 3)} m`);
  fly(s, plane, openAir, 6);
  expect(s.y > end.y + 1, `hands off after the run the plane rose only ${fmt(s.y - end.y)} m`);
  expect(Math.abs(s.pitch) < 0.01 && Math.abs(s.roll) < 1e-9, `six seconds on the plane is not level: pitch ${fmt(s.pitch * DEG)}°`);
  // A longer and a shorter gate, a higher takeoff point, one a little to the side, and one with people standing clear of the wheels.
  const others = [
    gateSite({ ahead: 160, ground: 120, up: 8 }),
    gateSite({ ahead: 32, ground: 30, up: 1 }),
    gateSite({ ahead: 60, ground: 20, up: 6 }),
    gateSite({ aside: 4, heading: 0.05 }),
    gateSite({ person: [3.4, -30] }),
    gateSite({ person: [-4, -12] }),
  ];
  for (const site of others) {
    const other = planTakeoff(site);
    expect(typeof other !== "string", `no run was laid out to a takeoff point ${-site.takeoff.position[2]} m ahead: ${other}`);
    followRun(other);
  }
  return `${fmt(run.length)} m in ${fmt(run.duration)} s: wheels up ${fmt(liftedAt)} m along, climbing ${fmt(steepest * DEG)}° at the end at ${fmt(end.speed)} m/s; then the flight rises ${fmt(s.y - end.y)} m more and levels off`;
});

check("Where a gate has no room for a run, the plane is told why", () => {
  const wall = { distance: (x, y, z) => Math.abs(z + 40) - 1, normal: (x, y, z, out) => out };
  const cases = [
    [gateSite({ ahead: 8 }), /too short/],
    [gateSite({ aside: 30 }), /off the way the plane faces/],
    [gateSite({ heading: 0.4 }), /off the line/],
    [gateSite({ up: -2 }), /lower/],
    [gateSite({ ground: 9 }), /too little level ground/],
    [gateSite({ person: [0.2, -30] }), /something stands on the ground 30 m along/],
    [gateSite({ person: [-2.2, -8] }), /something stands on the ground 8 m along/],
    [gateSite({ up: 40 }), /too high/],
    [gateSite({ collision: wall }), /rock stands in the way/],
  ];
  const reasons = [];
  for (const [site, wanted] of cases) {
    const answer = planTakeoff(site);
    expect(typeof answer === "string", "a run was laid out where there is no room for one");
    expect(wanted.test(answer), `the reason given was "${answer}"`);
    reasons.push(answer);
  }
  return reasons.join("; ");
});

check("At Zhangjiajie's gate the plane's way out is clear: along the run where there is one, and hands off from the takeoff point", () => {
  const route = createWalk();
  const [x, ground, z] = route.plane.position;
  const run = planTakeoff({
    parked: { x, y: ground + ABOVE_WHEELS, z, heading: route.plane.heading },
    ground,
    takeoff: route.takeoff,
    cruiseSpeed: plane.cruiseSpeed,
    slowestSpeed: plane.minSpeed,
    halfSpan: HALF_SPAN,
    floor: route.floor,
    collision: zhangjiajie.collision,
  });
  let s;
  let note;
  if (typeof run === "string") {
    // No run: the flight starts at the takeoff point, at its speed.
    const [tx, ty, tz] = route.takeoff.position;
    s = createFlightState({ x: tx, y: ty, z: tz, yaw: route.takeoff.heading }, plane);
    s.speed = route.takeoff.speed ?? plane.cruiseSpeed;
    s.vx = -Math.sin(s.yaw) * s.speed;
    s.vz = -Math.cos(s.yaw) * s.speed;
    note = `no run (${run}): the plane flies from the takeoff point`;
  } else {
    const { liftedAt, steepest, end } = followRun(run);
    s = flightFromRun(run, end);
    note = `a run of ${fmt(run.length)} m in ${fmt(run.duration)} s, wheels up ${fmt(liftedAt)} m along, ${fmt(steepest * DEG)}° at the end`;
  }
  const clear = zhangjiajie.collision.distance(s.x, s.y, s.z);
  expect(clear > plane.radius, `the flight begins ${fmt(clear)} m from rock, nearer than the plane's ${plane.radius} m`);
  let nearest = clear;
  const tally = fly(s, plane, zhangjiajie, 8, (time, state) => {
    nearest = Math.min(nearest, zhangjiajie.collision.distance(state.x, state.y, state.z));
    return NEUTRAL;
  });
  expect(tally.crashes === 0 && tally.grazes === 0, `flown hands off from the gate the plane touched rock (${tally.grazes} scrapes, ${tally.crashes} crashes)`);
  return `${note}; hands off for 8 s it came no nearer than ${fmt(nearest)} m to rock`;
});

// ----- The walk to the plane -------------------------------------------------
//
// These checks know nothing of how the gate is laid out. They read only what the world tells the walk (where it
// starts, the floor, the ticket, the plane), find their own way across the floor (way.mjs), and then walk it with
// the keys.

/**
 * Walks to each point of `way` in turn the way someone at the keys would: turning to face it, then going forward.
 * Stops as soon as `arrived()` is true, checking every step that the walker is on the floor and was not thrown up
 * or down. Returns the seconds it took, or null if `seconds` passed first. `each(state)` is called after every step.
 */
function walkAlong(state, route, way, arrived, { run = false, seconds = 120, each = () => {} } = {}) {
  let time = 0;
  for (let index = 0; index < way.length; index++) {
    const [x, z] = way[index];
    const last = index === way.length - 1;
    while (time < seconds) {
      if (arrived()) return time;
      const dx = x - state.x;
      const dz = z - state.z;
      if (!last && Math.hypot(dx, dz) < 0.8) break;
      const before = state.y;
      stepWalk(state, { ...keysToward(state.x, state.z, state.heading, x, z), run }, route.floor, STEP);
      time += STEP;
      expect(Math.abs(state.y - before) <= WALK.maxStep, `the walker jumped ${fmt(state.y - before, 2)} m in one step at ${fmt(state.x)}, ${fmt(state.z)}`);
      expect(route.floor(state.x, state.z) === state.y, `the walker is off the floor at ${fmt(state.x)}, ${fmt(state.z)}`);
      each(state);
    }
  }
  return arrived() ? time : null;
}

/** Runs straight ahead on `heading` from (x, z) for `seconds`, checking every step that the walker is on the floor. Returns the state it ends in. */
function walkInto(route, [x, z], heading, seconds = 6, run = true) {
  const y = route.floor(x, z);
  expect(y !== null, `there is no floor at ${fmt(x)}, ${fmt(z)} to start from`);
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

/**
 * Walks the whole visit: from the start to within reach of the ticket, then to within reach of the plane. Returns
 * the seconds each part took, and where the walker stood every `every` seconds along the way.
 */
function walkTheVisit(route, run, every = 4) {
  const state = createWalkState(route.start);
  const stops = [[state.x, state.z]];
  let sinceStop = 0;
  const each = () => {
    sinceStop += STEP;
    if (sinceStop >= every) {
      stops.push([state.x, state.z]);
      sinceStop = 0;
    }
  };
  const { findWay } = wayFinder(route.floor, WALK.maxStep);
  const places = [route.start.position, route.ticket.position, route.plane.position];
  const legs = [
    { name: "the ticket booth", at: route.ticket },
    { name: "the plane", at: route.plane },
  ];
  const times = [];
  const reached = [];
  for (const leg of legs) {
    const [tx, ty, tz] = leg.at.position;
    // A way to a spot comfortably within reach, then walked until the walk itself says it is in reach.
    const way = findWay(places, [state.x, state.z], (x, y, z) => Math.hypot(x - tx, z - tz) <= leg.at.reach - 0.6 && Math.abs(y - ty) < 3);
    expect(way !== null, `there is no way across the floor from ${fmt(state.x)}, ${fmt(state.z)} to within reach of ${leg.name}`);
    const time = walkAlong(state, route, way, () => within(state, leg.at.position, leg.at.reach), { run, each });
    expect(time !== null, `${run ? "running" : "walking"}, the walker never got within reach of ${leg.name}: stopped at ${fmt(state.x)}, ${fmt(state.y)}, ${fmt(state.z)}`);
    times.push(time);
    reached.push([state.x, state.z]);
  }
  return { state, times, stops, reached };
}

check("On foot at Zhangjiajie's gate, the walk from where it starts reaches the ticket booth, climbs to the gate and gets to the plane", () => {
  const route = createWalk();
  const start = createWalkState(route.start);
  expect(route.floor(start.x, start.z) === start.y, "the walk does not start on its floor");
  expect(!within(start, route.ticket.position, route.ticket.reach), "the walk starts within reach of the ticket booth");
  expect(!within(start, route.plane.position, route.plane.reach), "the walk starts within reach of the plane");
  expect(route.floor(route.plane.position[0], route.plane.position[2]) === null, "the plane does not stand in the walker's way: there is floor under it");
  const notes = [];
  for (const run of [false, true]) {
    const { state, times } = walkTheVisit(route, run);
    expect(Math.abs(state.y - route.plane.position[1]) < 0.01, `the walker reached the plane at ${fmt(state.y)} m, not on the plane's floor at ${fmt(route.plane.position[1])} m`);
    expect(state.y - start.y > 1, "the walk to the plane climbed nothing: where are the stairs?");
    // The way up is meant to be short: the whole walk should take under a minute, and about half that at a run.
    const time = times[0] + times[1];
    expect(time < (run ? 35 : 60), `${run ? "running" : "walking"}, the walk took ${fmt(time)} s`);
    notes.push(`${run ? "running" : "walking"} ${fmt(time)} s`);
  }
  const takeoff = route.takeoff;
  expect(takeoff.position[1] > route.plane.position[1], "the takeoff point is not above the floor the plane waits on");
  return `start to ticket to plane: ${notes.join(", ")}; the plane then leaves from ${takeoff.position.map((v) => fmt(v)).join(", ")} at ${takeoff.speed} m/s`;
});

check("On foot, the walker cannot leave the floor: running every way from all along the walk, at the booth and at the plane", () => {
  const route = createWalk();
  const { stops, reached } = walkTheVisit(route, false);
  const tried = [];
  // Eight ways from where the walker stood every few seconds of the walk: off edges, down the sides of stairs, into walls and people.
  for (const [x, z] of stops) {
    for (let k = 0; k < 8; k++) tried.push(walkInto(route, [x, z], (k / 8) * Math.PI * 2, 8));
  }
  // At the booth's window from where the ticket came within reach, straight and at a slant.
  const [bx, , bz] = route.ticket.position;
  const [atBoothX, atBoothZ] = reached[0];
  const toBooth = Math.atan2(-(bx - atBoothX), -(bz - atBoothZ));
  for (const slant of [0, 0.6, -0.6]) tried.push(walkInto(route, [atBoothX, atBoothZ], toBooth + slant, 6));
  // At the plane from every side there is floor on.
  const [px, , pz] = route.plane.position;
  let sides = 0;
  for (let k = 0; k < 8; k++) {
    const angle = (k / 8) * Math.PI * 2;
    const x = px + Math.cos(angle) * 12;
    const z = pz + Math.sin(angle) * 12;
    if (route.floor(x, z) === null) continue;
    const end = walkInto(route, [x, z], Math.atan2(-(px - x), -(pz - z)), 6);
    expect(Math.hypot(end.x - px, end.z - pz) > 1, `the walker walked into the plane, to ${fmt(end.x)}, ${fmt(end.z)}`);
    tried.push(end);
    sides++;
  }
  expect(sides >= 3, `there is floor on only ${sides} of eight sides of the plane, 12 m from it`);
  // Wherever they ended up, they have room to stand and can still walk away.
  for (const end of tried) {
    const y = route.floor(end.x, end.z);
    expect(y !== null && Math.abs(y - end.y) < 1e-6, `the walker ended off the floor at ${fmt(end.x)}, ${fmt(end.z)}`);
    const back = { ...end };
    placeWalker(back, [end.x, end.y, end.z], end.heading + Math.PI);
    for (let i = 0; i < 2 / STEP; i++) stepWalk(back, { forward: 1, turn: 0, run: false }, route.floor, STEP);
    expect(Math.hypot(back.x - end.x, back.z - end.z) > 2, `the walker is stuck at ${fmt(end.x)}, ${fmt(end.z)}: turned round, they got ${fmt(Math.hypot(back.x - end.x, back.z - end.z))} m in 2 s`);
  }
  return `ran ${tried.length} ways from ${stops.length} places along the walk, at the booth and at ${sides} sides of the plane: held on the floor every time, and walked away again`;
});

check("Walking at a slant into an edge, whichever way the edge lies, the walker slides along it", () => {
  let widest = 0;
  let tried = 0;
  for (let lies = 0; lies < 180; lies += 15) {
    // The floor is everything on one side of a straight edge through the origin; (nx, nz) points off the floor.
    const nx = Math.cos(lies / DEG);
    const nz = Math.sin(lies / DEG);
    const floor = (x, z) => (x * nx + z * nz <= 0 ? 0 : null);
    const walkFrom = (wx, wz, seconds) => {
      const state = createWalkState({ position: [-nx * 2, 0, -nz * 2], heading: Math.atan2(-wx, -wz) });
      const places = [];
      for (let i = 0; i < seconds / STEP; i++) {
        stepWalk(state, { forward: 1, turn: 0, run: false }, floor, STEP);
        expect(floor(state.x, state.z) !== null, `the walker left the floor over an edge lying at ${lies}°`);
        places.push([state.x, state.z]);
      }
      return places;
    };
    for (const slant of [15, 30, 45, 60, 75]) {
      for (const side of [1, -1]) {
        // The way walked: along the edge, to one side or the other, turned toward the edge by `slant`.
        const tx = -nz * side;
        const tz = nx * side;
        const places = walkFrom(tx * Math.cos(slant / DEG) + nx * Math.sin(slant / DEG), tz * Math.cos(slant / DEG) + nz * Math.sin(slant / DEG), 5);
        // The last two seconds are spent at the edge: how fast the walker went along it, and how near it they kept.
        const [x0, z0] = places[places.length - 1 - Math.round(2 / STEP)];
        const [x1, z1] = places[places.length - 1];
        const along = ((x1 - x0) * tx + (z1 - z0) * tz) / 2;
        const slide = WALK.walk * Math.cos(slant / DEG);
        expect(Math.abs(along - slide) < WALK.walk * 0.03, `at ${slant}° to an edge lying at ${lies}°, the walker went ${fmt(along, 2)} m/s along it: a slide is ${fmt(slide, 2)} m/s`);
        const room = -(x1 * nx + z1 * nz);
        expect(room > WALK.radius * 0.85 && room < WALK.radius + 0.05, `at ${slant}° to an edge lying at ${lies}°, the walker ended ${fmt(room, 2)} m from it`);
        widest = Math.max(widest, Math.abs(along - slide));
        tried++;
      }
    }
    // Straight at the edge there is nowhere to slide to: the walker stops.
    const places = walkFrom(nx, nz, 4);
    const [x0, z0] = places[places.length - 1 - Math.round(1 / STEP)];
    const [x1, z1] = places[places.length - 1];
    expect(Math.hypot(x1 - x0, z1 - z0) < 0.01, `walking straight at an edge lying at ${lies}°, the walker kept moving`);
  }
  return `${tried} slants into edges lying 12 ways: along the edge within ${fmt(widest, 3)} m/s of a slide every time; straight at it the walker stops`;
});

// The camera on foot. A sixtieth of a second a frame, in a wide window and on a phone held upright.
const FRAME = 1 / 60;
const WINDOWS = [
  ["a wide window", 1920 / 929],
  ["a phone held upright", 390 / 844],
];

/**
 * A stand-in for the page's camera: the walk's camera only moves it, aims it and reads the shape of its view. It
 * draws nothing nearer than `near` metres, 2 as at Zhangjiajie's gate.
 */
function standInCamera(aspect, near = 2) {
  return {
    aspect,
    near,
    fov: 50,
    position: {
      x: 0,
      y: 0,
      z: 0,
      set(x, y, z) {
        this.x = x;
        this.y = y;
        this.z = z;
      },
    },
    up: { set() {} },
    aim: [0, 0, 0],
    lookAt(x, y, z) {
      this.aim = [x, y, z];
    },
    updateProjectionMatrix() {},
  };
}

/**
 * How far under the floor the bottom edge of the view dips before the near plane, metres: 0 if nowhere. Where it
 * does, the floor there is too near to be drawn and whatever lies under it shows along the bottom of the screen.
 */
function floorCut(eye, floor) {
  const { x, y, z } = eye.position;
  let fx = eye.aim[0] - x;
  let fy = eye.aim[1] - y;
  let fz = eye.aim[2] - z;
  const length = Math.hypot(fx, fy, fz);
  fx /= length;
  fy /= length;
  fz /= length;
  const level = Math.hypot(fx, fz);
  const tanUp = Math.tan((eye.fov * Math.PI) / 360);
  const tanAcross = tanUp * eye.aspect;
  let deepest = 0;
  for (const side of [-1, 0, 1]) {
    // Along the bottom edge of the view, by depth into it: forward, down by half the view, and to one side.
    const ax = fx + ((fx * fy) / level) * tanUp - (fz / level) * tanAcross * side;
    const ay = fy - level * tanUp;
    const az = fz + ((fz * fy) / level) * tanUp + (fx / level) * tanAcross * side;
    for (let depth = 0.1; depth <= eye.near + 1e-9; depth += 0.1) {
      const under = floor(x + ax * depth, z + az * depth);
      if (under !== null) deepest = Math.max(deepest, under - (y + ay * depth));
    }
  }
  return deepest;
}

/**
 * Follows a walker through `steps`, each a place in the gate's frame and a heading, a frame apart. Returns the
 * most the camera's height over the walker's feet and its distance from them changed in one frame, and the
 * deepest the bottom of its view cut the floor.
 */
function followWalker(route, steps, aspect) {
  const eye = standInCamera(aspect);
  const camera = new WalkCamera(eye, zhangjiajie.collision, route.floor, route.landmark);
  const most = { height: 0, distance: 0, cut: 0 };
  let last = null;
  steps.forEach(([gx, gz, heading], i) => {
    const [x, z] = gate.toWorld(gx, gz);
    const y = route.floor(x, z);
    expect(y !== null, `the check's own path leaves the floor at ${fmt(gx)}, ${fmt(gz)} in the gate's frame`);
    camera.update({ x, y, z, heading }, { yaw: 0, pitch: 0 }, i === 0 ? 0 : FRAME);
    const now = { height: eye.position.y - y, distance: Math.hypot(eye.position.x - x, eye.position.z - z) };
    if (last) {
      most.height = Math.max(most.height, Math.abs(now.height - last.height));
      most.distance = Math.max(most.distance, Math.abs(now.distance - last.distance));
    }
    most.cut = Math.max(most.cut, floorCut(eye, route.floor));
    last = now;
  });
  return most;
}

/** Straight down the stairs at x in the gate's frame, from z to z, facing the way they go, at `speed` m/s; cut short where something stands in the way. */
function walkDown(route, gx, from, to, speed) {
  const steps = [];
  for (let gz = from; gz <= to; gz += speed * FRAME) {
    if (route.floor(...gate.toWorld(gx, gz)) === null) break;
    steps.push([gx, gz, gate.HEADING + Math.PI]);
  }
  return steps;
}

/** Standing at (x, z) in the gate's frame facing the gate: turn round at the walk's own rate, wait, turn back and wait. */
function turnRound(gx, gz) {
  const steps = [];
  const turning = Math.ceil(Math.PI / WALK.turn / FRAME);
  const turn = (from, to) => {
    for (let i = 0; i <= turning; i++) steps.push([gx, gz, gate.HEADING + from + ((to - from) * i) / turning]);
    for (let i = 0; i < 1.5 / FRAME; i++) steps.push([gx, gz, gate.HEADING + to]);
  };
  turn(0, Math.PI);
  turn(Math.PI, 0);
  return steps;
}

check("On foot at Zhangjiajie's gate, the camera never jumps, and walking down the stairs the bottom of its view never cuts the floor", () => {
  const route = createWalk();
  const { PLAZA, FLOOR, STAIRS, FLIGHT_RUN, PEOPLE } = gate;
  const onStairs = PEOPLE.filter((person) => person.z > FLOOR.south && person.z < PLAZA.north && Math.abs(person.x) < STAIRS.halfWidth);
  expect(onStairs.length > 0, "nobody stands on the stairs for the camera to pass over");
  const lowerFlight = PLAZA.north - FLIGHT_RUN / 2;
  // Walking and running down: the whole way on the stairs' middle line, and from just below each person standing
  // on them, which carries the camera over where they stand.
  const walks = [];
  for (const speed of [WALK.walk, WALK.run]) {
    walks.push(walkDown(route, 0, FLOOR.south - 2, PLAZA.north + 12, speed));
    for (const person of onStairs) walks.push(walkDown(route, person.x, person.z + 0.6, PLAZA.north + 12, speed));
  }
  // Turning round: half way up the lower flight in its middle and beside its wall, on the landing, and at the
  // foot of the stairs.
  const turns = [turnRound(0, lowerFlight), turnRound(STAIRS.halfWidth - 0.8, lowerFlight), turnRound(1, PLAZA.north - FLIGHT_RUN - STAIRS.landing / 2), turnRound(0, PLAZA.north + 1.8)];
  const notes = [];
  for (const [window, aspect] of WINDOWS) {
    const most = { height: 0, distance: 0, cut: 0 };
    for (const steps of walks) {
      const found = followWalker(route, steps, aspect);
      expect(found.cut < 0.01, `in ${window}, walking down the stairs, the bottom of the view dips ${fmt(found.cut, 2)} m under the steps before the near plane: what lies under them would show`);
      for (const key of Object.keys(most)) most[key] = Math.max(most[key], found[key]);
    }
    for (const steps of turns) {
      const found = followWalker(route, steps, aspect);
      most.height = Math.max(most.height, found.height);
      most.distance = Math.max(most.distance, found.distance);
    }
    expect(most.height < 0.3, `in ${window} the camera's height changes by ${fmt(most.height, 2)} m in one frame`);
    expect(most.distance < 0.5, `in ${window} the camera's distance from the walker changes by ${fmt(most.distance, 2)} m in one frame`);
    notes.push(`${window}: height ${fmt(most.height * 100)} cm and distance ${fmt(most.distance * 100)} cm at most in a frame`);
  }
  return `${walks.length} walks down the stairs (walking and running, from the top and from below each of the ${onStairs.length} people standing on them) and ${turns.length} turns round on and by them; ${notes.join("; ")}; the view's bottom edge stays over the steps`;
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
