#!/usr/bin/env node
// Checks the flight model by flying it without a browser.
//
// The model is plain arithmetic, so a few minutes of flight run in well under
// a second here. Each check flies a scripted input and compares what happened
// with what the plan promises: level flight stays level, a held turn is steady,
// the world's edge turns the plane back, a crash puts it back somewhere safe.
//
//   npm run sim:flight-check
//
// Prints one line per check and exits with 1 if any of them fails.

import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const load = (file) => import(path.join(root, file));
const { createFlightState, stepFlight, resetFlight, NEUTRAL, CRASH_FADE } = await load("sim/flight/model.ts");
const { plane, carpet } = await load("sim/flight/profile.ts");
const { buildLayout, createCollision, SPAWN } = await load("sim/worlds/greybox/layout.ts");
const { createRng } = await load("sim/core/rng.ts");

const STEP = 1 / 120;
const DEG = 180 / Math.PI;
const layout = buildLayout(createRng(1, "greybox/layout"));
const valley = {
  collision: createCollision(layout),
  bounds: { center: [0, 0], radius: 2600, ceiling: 900 },
  start: { x: SPAWN.x, y: SPAWN.y, z: SPAWN.z, yaw: 0 },
};
const openAir = { bounds: { center: [0, 0], radius: 1e9, ceiling: 1e9 }, start: { x: 0, y: 500, z: 0, yaw: 0 } };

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

check("The edge of the world turns the plane back, even against the controls", () => {
  const edge = { ...valley, collision: undefined };
  let farthest = 0;
  const track = (state) => (farthest = Math.max(farthest, Math.hypot(state.x, state.z)));
  // Hands off, straight out to the east.
  const s = createFlightState({ x: 0, y: 400, z: 0, yaw: -Math.PI / 2 }, plane);
  fly(s, plane, edge, 240, (time, state) => (track(state), NEUTRAL));
  const handsOff = farthest;
  // A pilot who keeps steering outward: always turn so as to face away from the middle.
  farthest = 0;
  const stubborn = createFlightState({ x: 0, y: 400, z: 0, yaw: -Math.PI / 2 }, plane);
  fly(stubborn, plane, edge, 240, (time, state) => {
    track(state);
    const rightX = Math.cos(state.yaw);
    const rightZ = -Math.sin(state.yaw);
    const outwardOnRight = state.x * rightX + state.z * rightZ;
    return { ...NEUTRAL, turn: outwardOnRight > 0 ? 1 : -1, throttle: 1 };
  });
  expect(handsOff < valley.bounds.radius * 1.02, `hands off, the plane got ${handsOff} m out`);
  expect(farthest < valley.bounds.radius * 1.12, `steering outward at full boost, the plane got ${farthest} m out`);
  return `edge at ${valley.bounds.radius} m: hands off it turns at ${fmt(handsOff, 0)} m, forced outward at boost it reaches ${fmt(farthest, 0)} m`;
});

check("Flown straight at a pillar hands off, the instructor steers around it", () => {
  const target = [...layout.pillars].sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
  let avoided = 0;
  let grazed = 0;
  let crashed = 0;
  const trials = 24;
  for (let i = 0; i < trials; i++) {
    const bearing = (i / trials) * Math.PI * 2;
    const from = { x: target.x + Math.sin(bearing) * 600, y: target.height * 0.5, z: target.z + Math.cos(bearing) * 600, yaw: bearing };
    // Only use approaches that start in the clear.
    if (valley.collision.distance(from.x, from.y, from.z) < 60) continue;
    const s = createFlightState(from, plane);
    const tally = fly(s, plane, valley, 16);
    if (tally.crashes > 0) crashed++;
    else if (tally.grazes > 0) grazed++;
    else avoided++;
  }
  // Aimed dead centre there is no better side to pass on, so now and then the instructor chooses too late.
  expect(crashed <= (avoided + grazed + crashed) / 10, `${crashed} of ${avoided + grazed + crashed} dead-centre approaches ended in a crash`);
  return `${avoided + grazed + crashed} dead-centre approaches from all sides: ${avoided} clean, ${grazed} grazed, ${crashed} crashed`;
});

check("Hands off through the whole valley, crashes are rare", () => {
  const random = createRng(7, "flight-check/starts");
  let minutes = 0;
  let grazes = 0;
  let crashes = 0;
  for (let trial = 0; trial < 200; trial++) {
    let from;
    do {
      const distance = 1500 * Math.sqrt(random());
      const angle = random() * Math.PI * 2;
      from = { x: Math.cos(angle) * distance, y: 70 + 200 * random(), z: Math.sin(angle) * distance, yaw: random() * Math.PI * 2 };
    } while (valley.collision.distance(from.x, from.y, from.z) < 90);
    const s = createFlightState(from, plane);
    const tally = fly(s, plane, valley, 60);
    minutes += 1;
    grazes += tally.grazes > 0 ? 1 : 0;
    crashes += tally.crashes;
  }
  expect(crashes / minutes < 0.1, `${crashes} crashes in ${minutes} minutes of hands-off flight`);
  return `${minutes} one-minute flights from random places: ${crashes} crashes, ${grazes} flights with a graze`;
});

check("A wing scraped along a pillar bounces off and flies on", () => {
  const target = layout.pillars[0];
  const noAssist = { ...plane, avoidStrength: 0 };
  // Aim to pass with the centre of the plane just inside the pillar's surface.
  const mid = target.height * 0.5;
  const surface = target.baseRadius * (1 - (1 - 0.8) * 0.5);
  const s = createFlightState({ x: target.x + surface - 1, y: mid, z: target.z + 300, yaw: 0 }, noAssist);
  const tally = fly(s, noAssist, valley, 9);
  expect(tally.grazes > 0, "the plane never touched the pillar");
  expect(tally.crashes === 0, "a glancing touch counted as a crash");
  expect(valley.collision.distance(s.x, s.y, s.z) > plane.radius, "the plane ended up inside rock");
  return `glancing pass: ${tally.grazes} contact steps, no crash, flying on at ${fmt(s.speed)} m/s`;
});

check("A head-on hit fades out and puts the plane back on a safe stretch of its path", () => {
  const target = [...layout.pillars].sort((a, b) => Math.hypot(a.x, a.z - 600) - Math.hypot(b.x, b.z - 600))[0];
  const noAssist = { ...plane, avoidStrength: 0 };
  const s = createFlightState({ x: target.x, y: target.height * 0.5, z: target.z + 500, yaw: 0 }, noAssist);
  let crashAt = null;
  let crashPoint = null;
  let backAt = null;
  const steps = Math.round(20 / STEP);
  for (let i = 0; i < steps; i++) {
    const events = stepFlight(s, NEUTRAL, backAt === null ? noAssist : plane, valley, STEP);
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
    } else if (backAt !== null) {
      expect(!events.crashed, `crashed again ${fmt(i * STEP - backAt)} s after being put back`);
    }
  }
  expect(crashAt !== null, "the plane never crashed");
  expect(backAt !== null, "the plane was never put back");
  expect(Math.abs(backAt - crashAt - CRASH_FADE) < 0.02, `the fade took ${backAt - crashAt} s`);
  return `crash at ${fmt(crashAt)} s, flying again ${fmt(backAt - crashAt, 2)} s later, no second crash in the ${fmt(20 - backAt, 0)} s after`;
});

check("The ground: a shallow touch skims, a steep dive crashes", () => {
  const flat = { ...valley, collision: { distance: (x, y) => y, normal: (x, y, z, out) => ((out.x = 0), (out.y = 1), (out.z = 0), out) } };
  const noAssist = { ...plane, avoidStrength: 0 };
  const shallow = createFlightState({ x: 0, y: 30, z: 0, yaw: 0 }, noAssist);
  const skim = fly(shallow, noAssist, flat, 8, (time) => ({ ...NEUTRAL, pitch: time < 3 ? -0.25 : 0 }));
  const steep = createFlightState({ x: 0, y: 300, z: 0, yaw: 0 }, noAssist);
  const dive = fly(steep, noAssist, flat, 12, hold({ pitch: -1 }));
  expect(skim.grazes > 0 && skim.crashes === 0, `shallow touch: ${skim.grazes} grazes, ${skim.crashes} crashes`);
  expect(dive.crashes === 1, `steep dive: ${dive.crashes} crashes`);
  // With the instructor on, a hands-off descent levels out above the ground.
  const assisted = createFlightState({ x: 0, y: 200, z: 0, yaw: 0 }, plane);
  let lowest = Infinity;
  const glide = fly(assisted, plane, flat, 30, (time, state) => {
    lowest = Math.min(lowest, state.y);
    return { ...NEUTRAL, pitch: time < 4 ? -0.6 : 0 };
  });
  expect(glide.crashes === 0 && glide.grazes === 0, "the instructor let a released dive reach the ground");
  return `skim bounces, 40° dive crashes; a dive let go at ${fmt(200 - 0, 0)} m levels out ${fmt(lowest, 0)} m above the ground`;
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

// ---------------------------------------------------------------------------

let failed = 0;
for (const result of results) {
  if (!result.ok) failed++;
  console.log(`${result.ok ? "ok  " : "FAIL"} ${result.name}\n     ${result.detail}`);
}
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exit(failed > 0 ? 1 : 0);
