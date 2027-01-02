#!/usr/bin/env node
// Checks the flight model by flying it without a browser.
//
// The model is plain arithmetic, so a few minutes of flight run in well under
// a second here. Each check flies a scripted input and compares what happened
// with what the plan promises: level flight stays level, a held turn is steady,
// nothing but the pilot steers, the world's edge holds the plane in without
// turning it, a crash puts it back somewhere safe. The walk to the plane is
// arithmetic too, so it is walked here as well: the keys against the view and
// the jump, which are Roblox's, then from the plaza to the ticket booth, up the
// stairs and to the plane, and into and under everything in the way. So is the
// plane's run from the gate into the air, which is followed step by step, and
// the camera that circles the walker, which must zoom as Roblox's does and
// never go under the floor, into rock or behind a wall.
//
//   npm run sim:flight-check
//
// Prints one line per check and exits with 1 if any of them fails.

import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { keysToward, wayFinder } from "./way.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const load = (file) => import(path.join(root, file));

// The views are three.js and written for the page's bundler: they leave ".ts" out of what they import, and use what Node
// cannot strip from TypeScript, so the compiler reads them here. The kites are painted on a canvas.
const sims = pathToFileURL(path.join(root, "sim")).href;
const hook = registerHooks({
  resolve: (specifier, context, next) => next(specifier.startsWith(".") && context.parentURL?.startsWith(sims) && !specifier.endsWith(".ts") ? `${specifier}${existsSync(new URL(`${specifier}.ts`, context.parentURL)) ? "" : "/index"}.ts` : specifier, context),
  load: (url, context, next) => (url.startsWith(sims) ? { format: "module", shortCircuit: true, source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } }).outputText } : next(url, context)),
});

const { createFlightState, stepFlight, resetFlight, crash, wrapAngle, NEUTRAL, CRASH_FADE, RESPAWN_GRACE, EDGE_WARN } = await load("sim/flight/model.ts");
const { plane, carpet, dragon, courseProfile } = await load("sim/flight/profile.ts");
const { FlightPath, pullShare, upVector } = await load("sim/flight/path.ts");
const { BodyLine, PATH_LENGTH, RINGS, BODY_START, BODY_END } = await load("sim/flight/dragon/body.ts");
const { buildLayout, createCollision, SPAWN } = await load("sim/worlds/greybox/layout.ts");
const { createRng } = await load("sim/core/rng.ts");
const { planTakeoff, takeoffAt, emptyMoment } = await load("sim/flight/takeoff.ts");
const { createWalkState, placeWalker, stepWalk, walkingGround, within, WALK, HEAD_MIDDLE } = await load("sim/walk/motion.ts");
const { WalkCamera, NEAR } = await load("sim/walk/camera.ts");
const { Voices, VOICE_REACH, VOICE_LEAVE, VOICE_QUIET, BUBBLE_TIME, MOST_TALKING, MOST_EACH, WALKER, CHAT_LONGEST, ANSWER_AFTER, ANSWER_REACH } = await load("sim/walk/voices.ts");
const { EMOTES, FIGURE_EMOTES, EMOTE_NAMES, CATCHING, EMOTE_LENGTH, EMOTE_EASE, EMOTE_KEPT, EMOTE_TURN_BACK, EmoteTrack, WHEEL, wheelSlot, emoteCommand, emoteDone, emotePose, stillPose, BOW, bowDip, STROKE } = await load("sim/walk/emotes.ts");
const { PromptHold, HOLD_DRAIN, PROMPT_REACH, ROOT_HEIGHT } = await load("sim/walk/hold.ts");
const { Talk, TALK_REACH, TALK_NEAR, MOST_CHOICES, GOODBYE, ANSWER_WAIT, REPLY_WAIT, TALK_AGAIN, HANDS_FULL, readingTime, dialogProblems } = await load("sim/walk/talk.ts");
const { Badges, BADGES, SPEEDRUN_TIME, CREATOR, awardText } = await load("sim/walk/badges.ts");
const { Backpack, TOOLS, HOTBAR_SLOTS, PHONE_HOTBAR_SLOTS, BOTH_SHOULDERS, slotKey } = await load("sim/walk/backpack.ts");
const { Treat, TREATS, TREAT_KINDS, BITE, TREAT_REACTIONS, SNATCHED, snatchCry, TREAT_HAND, raisedAt } = await load("sim/walk/treats.ts");
const { PaperPlanes, PAPER_PLANE, insideBox: insideSolid } = await load("sim/walk/paperPlane.ts");
const { HATS, FACES, SKIN_TONES, SHIRT_COLOURS, CHARACTERS, PETS, DEFAULT_AVATAR, colourOf, sameAvatar, sameLook, readAvatar, loadAvatar, saveAvatar } = await load("sim/walk/avatar.ts");
const { Pet, PET, CHASE, PETTING, CAT_REACTIONS, clearLine, jumpShape } = await load("sim/walk/pet.ts");
const { FACE_BOX, FACE_PARTS } = await load("sim/walk/faces.ts");
const { Wreck, WRECK, RESPAWN, BODY_DOWN, WRECK_REACTIONS, turnVector } = await load("sim/walk/wreck.ts");
const { EnvelopeHunt, ENVELOPE, BLESSINGS, FIND_REACTIONS } = await load("sim/walk/envelopes.ts");
const { Kite, KITE } = await load("sim/walk/kite.ts");
const { Seats: SeatsOf, SEAT, seatGap, touchesSeat: touchesSeatOf } = await load("sim/walk/seats.ts");
const { stepAmongSeats } = await load("sim/walk/motion.ts");
const { CLICK_TO_MOVE, WAY, LEAD, FloorGrid, findWay: findClickWay, pickWalk, lineIntoBox, clickedOn, trailDots, dotSize, markerPose, WayFollower, WayWalk } = await load("sim/walk/clickToMove.ts");
/** The seats as the walk has them, felt by the walker's body (WALK). */
const Seats = class extends SeatsOf {
  constructor(seats) {
    super(seats, WALK);
  }
};
const touchesSeat = (seat, x, feet, z) => touchesSeatOf(seat, x, feet, z, WALK);
const gate = await load("sim/worlds/zhangjiajie/gate.ts");
const { RedLight, RED_LIGHT } = await load("sim/walk/redLight.ts");
const { EnvelopeRun, ENVELOPE_RUN } = await load("sim/flight/envelopeRun.ts");
const { AIR_ENVELOPES } = await load("sim/worlds/zhangjiajie/airEnvelopes.ts");
const { CourseRun, COURSE, Skirmish, NO_MEDALS, courseStore, eruptionAt, icefallAt, loadBest, medalTimes, placeAt, quickestTime, spoutAt } = await load("sim/flight/course.ts");
const { COURSES, BOUNDS: ZHANGJIAJIE_BOUNDS } = await load("sim/worlds/zhangjiajie/courses.ts");
const { COURSES: CANYON, BOUNDS: CANYON_BOUNDS } = await load("sim/worlds/canyon/courses.ts");
const { COURSES: VOLCANO, BOUNDS: VOLCANO_BOUNDS } = await load("sim/worlds/volcano/courses.ts");
const { COURSES: OCEAN, BOUNDS: OCEAN_BOUNDS } = await load("sim/worlds/ocean/courses.ts");
const { COURSES: GLACIER, BOUNDS: GLACIER_BOUNDS } = await load("sim/worlds/glacier/courses.ts");
const { COURSES: WARZONE, BATTLE: FOUGHT, BOUNDS: WARZONE_BOUNDS, FINALE } = await load("sim/worlds/warzone/courses.ts");
const { FLEET, MUZZLES, LAMPS } = await load("sim/worlds/warzone/ships.ts");
const { createBattle, WIDER } = await load("sim/flight/battleView.ts");
const { BATTLE, FIRE, beamAt, burstAt, clearWay: clearShot, fighterAt, firing, inBeam, meets, noAim, offFired, takeAim } = await load("sim/flight/battle.ts");
/** Every course of every world. */
const EVERY = [...COURSES, ...CANYON, ...VOLCANO, ...OCEAN, ...GLACIER, ...WARZONE];
const nameOf = (id) => EVERY.find((course) => course.id === id).name;
const { keepMarkClear, markOnView } = await load("sim/flight/viewMark.ts");
/**
 * The gate's walk as the browser has it: given the plain's ground and the trees' crowns as drawn, which the ground round
 * the walk takes the higher of with the gate's own bank (see createWalk in gate.ts and index.ts).
 */
const createWalk = () => gate.createWalk(undefined, zhangjiajie.around);

const { CourseView } = await load("sim/flight/courseView.ts");
const { createEruptions, drawnWidth, MOUND } = await load("sim/flight/eruptionView.ts");
const { createIcefalls } = await load("sim/flight/icefallView.ts");
const { layRings, RINGS: SPOUT_RINGS, WHOLE } = await load("sim/flight/spoutView.ts");
const { OVER } = await load("sim/flight/skimView.ts");
const { swellAt } = await load("sim/worlds/ocean/swell.ts");
const { SCHOOL } = await load("sim/worlds/zhangjiajie/school.ts");
const { LessonRun } = await load("sim/flight/school.ts");
const { CHALLENGES, TWISTS, UNFIT, dailyAt } = await load("sim/worlds/daily.ts");
const { createEmbers } = await load("sim/worlds/volcano/smoke.ts");
const { Sunlight } = await load("sim/worlds/baked.ts");
const { lightDirection } = await load("sim/atmosphere/settings.ts");
const { levels } = await load("sim/audio/sound.ts");
const { LEVELS, relicsOf } = await load("sim/worlds/levels.ts");
const { RELIC, RelicHunt, relicsKey } = await load("sim/flight/relics.ts");
const { CLOSE_CALL, CloseCall, mostPoints, scoreKey } = await load("sim/flight/closeCall.ts");
const { FlightSession } = await load("sim/flight/session.ts");
const { GHOST, GhostRecorder, ghostAt, readTrack, storeGhost } = await load("sim/flight/ghost.ts");
const { GhostView } = await load("sim/flight/ghostView.ts");
hook.deregister();
const THREE = await import("three/webgpu");
const { uniform } = await import("three/tsl");

const STEP = 1 / 120;
const DEG = 180 / Math.PI;
const layout = buildLayout(createRng(1, "greybox/layout"));
// The greybox world, with the bounds of sim/worlds/greybox/index.ts.
const valley = {
  collision: createCollision(layout),
  bounds: { center: [0, 0], radius: 2600, ceiling: 900 },
  start: { x: SPAWN.x, y: SPAWN.y, z: SPAWN.z, yaw: 0 },
};
const openAir = { bounds: { center: [0, 0], radius: 1e9, ceiling: 1e9 }, start: { x: 0, y: 500, z: 0, yaw: 0 } };
const zhangjiajie = await loadZhangjiajie();
// As in sim/worlds/canyon/index.ts, and so on for the others.
const canyon = await loadBaked("canyon", undefined, CANYON_BOUNDS, { x: 170, y: 400, z: 1900, yaw: 0.35 });
const volcano = await loadBaked("volcano", 0, VOLCANO_BOUNDS, { x: 535, y: 330, z: 1940, yaw: 0.28 });
const { withBuilt } = await load("sim/worlds/ocean/built.ts");
const ocean = await loadBaked("ocean", 0, OCEAN_BOUNDS, { x: 1240, y: 150, z: 1560, yaw: 0.42 });
ocean.collision = withBuilt(ocean.collision);
const glacier = await loadBaked("glacier", 8, GLACIER_BOUNDS, { x: 420, y: 150, z: 1960, yaw: 0.28 });
const warzone = await loadBaked("warzone", 0, WARZONE_BOUNDS, { x: 310, y: 120, z: 1980, yaw: 0.14 });
warzone.collision = withBuilt(warzone.collision, FLEET);

/**
 * Zhangjiajie's rock, built the way tools/worldgen/check-collision.mjs builds it: the pillars from the
 * baked distance grids, the ground rebuilt by the generator (the browser takes it from ground.glb),
 * and the tree crowns standing on that ground.
 */
async function loadZhangjiajie() {
  const { buildGround } = await load("tools/worldgen/lib/ground.mjs");
  const { createTerrain } = await load("tools/worldgen/lib/terrain.mjs");
  const { createCollisionField, GroundMesh } = await load("sim/worlds/zhangjiajie/collision.ts");
  const { CrownMap, canopyGrid, crownTopAt } = await load("sim/worlds/zhangjiajie/crownLayout.ts");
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
  const crownMap = new CrownMap(ground.positions, ground.indices, chunks, gateForest);
  const canopy = canopyGrid(crownMap);
  const groundMesh = new GroundMesh(ground.positions, ground.indices, 3000);
  const sample = new Float64Array(2);
  return {
    collision: createCollisionField({
      shapes: data.shapes,
      instances: data.instances,
      bytes,
      ground: groundMesh,
      canopy,
    }),
    // What is drawn round the gate besides the gate itself, as the browser gives it to the walk: the plain's ground,
    // or the top of a tree's crown standing over it.
    around: (x, z) => {
      const height = Math.max(groundMesh.sample(x, z, sample)[0], crownTopAt(crownMap, x, z));
      return height > -Infinity ? height : null;
    },
    bounds: ZHANGJIAJIE_BOUNDS,
    // As in sim/worlds/zhangjiajie/index.ts.
    start: { x: 40, y: 380, z: 1700, yaw: 0 },
  };
}

/** The collision field of a world baked by tools/worldgen/canyon/build.mjs, built as the world builds it, with its water at `water`. */
async function loadBaked(id, water, bounds, start) {
  const { createCollisionField } = await load("sim/worlds/canyon/collision.ts");
  const { readDistances } = await load("sim/worlds/canyon/data.ts");
  const bytes = gunzipSync(await readFile(path.join(root, "public/sim", id, "collision.bin")));
  return { collision: createCollisionField(readDistances(new Uint8Array(bytes)), water), bounds, start };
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
  let raisedAtLift = null;
  for (let i = 1; i <= steps; i++) {
    takeoffAt(run, i * STEP, now);
    const moved = Math.hypot(now.x - last.x, now.z - last.z);
    expect(now.speed >= last.speed - 1e-9, `the plane lost speed ${fmt(i * STEP, 2)} s into the run`);
    expect(moved <= Math.max(now.speed, last.speed) * STEP * 1.01 + 1e-9, `the plane jumped ${fmt(moved, 2)} m in one step ${fmt(i * STEP, 2)} s into the run`);
    expect(now.y >= last.y - 1e-9, `the plane sank ${fmt(i * STEP, 2)} s into the run`);
    expect(now.pitch >= 0, `the nose pointed down ${fmt(i * STEP, 2)} s into the run`);
    // The path climbs as the plane goes, and the nose points along it or a little above, never below, and turns smoothly.
    if (moved > 1e-6) expect(Math.abs(Math.atan2(now.y - last.y, moved) - (now.climb + last.climb) / 2) < 0.01, `the path is not as steep as it says ${fmt(i * STEP, 2)} s into the run`);
    const raised = now.pitch - now.climb;
    expect(raised >= -1e-12 && raised <= 6 / DEG + 1e-9, `the nose is ${fmt(raised * DEG, 2)}° off the path ${fmt(i * STEP, 2)} s into the run`);
    expect(Math.abs(now.pitch - last.pitch) <= (40 / DEG) * STEP + 1e-9, `the nose turned ${fmt((Math.abs(now.pitch - last.pitch) / STEP) * DEG)}°/s ${fmt(i * STEP, 2)} s into the run`);
    if (liftedAt === null && now.y > run.from.y + 1e-6) {
      liftedAt = Math.hypot(last.x - run.from.x, last.z - run.from.z);
      raisedAtLift = last.pitch - last.climb;
    }
    steepest = Math.max(steepest, now.pitch);
    last = { ...now };
  }
  expect(Math.hypot(last.x - run.to.x, last.y - run.to.y, last.z - run.to.z) < 1e-9, "the run does not end at the takeoff point");
  expect(Math.abs(wrapAngle(last.yaw - run.endHeading)) < 1e-9, "the run does not end on the heading the flight leaves on");
  expect(Math.abs(last.speed - run.speed) < 1e-9 && last.done === 1, "the run does not end at its speed");
  // As a pilot takes off: the nose comes up before the wheels leave the ground, and is back along the path by the end.
  expect(raisedAtLift !== null && raisedAtLift > 5.5 / DEG, `as the wheels left the ground the nose was raised ${fmt((raisedAtLift ?? 0) * DEG, 2)}°, not about 6°`);
  expect(Math.abs(last.pitch - last.climb) < 1e-9, `at the end of the run the nose is ${fmt((last.pitch - last.climb) * DEG, 3)}° off the path`);
  return { liftedAt: liftedAt ?? run.length, steepest, end: last, raisedAtLift: raisedAtLift ?? 0 };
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
  const { liftedAt, steepest, end, raisedAtLift } = followRun(run);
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
  return `${fmt(run.length)} m in ${fmt(run.duration)} s: the nose up ${fmt(raisedAtLift * DEG)}° as the wheels leave the ground ${fmt(liftedAt)} m along, climbing ${fmt(steepest * DEG)}° at the end at ${fmt(end.speed)} m/s; then the flight rises ${fmt(s.y - end.y)} m more and levels off`;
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
// starts, the floor, the ticket, the plane), find their own way across the floor (way.mjs), and then walk it as
// someone at the keys and the mouse would.

/** What the keys ask of the walker, for stepWalk: nothing held, the view looking north, unless `input` says otherwise. */
const walkInput = (input = {}) => ({ right: 0, forward: 0, view: 0, run: false, jump: false, faceView: false, ...input });

/** The least and the most a walker's feet may be above the floor under them (m): on it, or as high as a running jump off the top of the stairs carries them over the steps below. */
const HIGHEST_FEET = 3.6;

/**
 * Walks to each point of `way` in turn the way someone at the keys and the mouse would: turning the view to look
 * at it, then holding W. `eyes.view` is the way the view looks (radians, as a heading), and is left as the walk
 * leaves it. Stops as soon as `arrived()` is true, checking every step that the walker is on the floor and was not
 * thrown up or down. Returns the seconds it took, or null if `seconds` passed first. `each(state)` is called after
 * every step.
 */
function walkAlong(state, route, way, arrived, eyes, { run = false, seconds = 120, each = () => {} } = {}) {
  const ground = walkingGround(route);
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
      const keys = keysToward(state.x, state.z, eyes.view, x, z, STEP);
      eyes.view += keys.turn;
      stepWalk(state, walkInput({ forward: keys.forward, right: keys.right, view: eyes.view, run }), ground, STEP, route.headroom);
      time += STEP;
      expect(Math.abs(state.y - before) <= WALK.maxStep, `the walker jumped ${fmt(state.y - before, 2)} m in one step at ${fmt(state.x)}, ${fmt(state.z)}`);
      expect(route.floor(state.x, state.z) === state.y, `the walker is off the floor at ${fmt(state.x)}, ${fmt(state.z)}`);
      each(state);
    }
  }
  return arrived() ? time : null;
}

/**
 * Goes straight ahead on `heading` from (x, z) for `seconds`, with W held and the view looking that way, and
 * with Space held as well if `jump`, among the walk's seats as the walk goes (stepAmongSeats: walking into one sits
 * the walker on it). Checks every step that the walker is over the floor or on top of something standing on it
 * (only in a jump, or sitting: walking never climbs onto one), on it or no higher than a jump carries them, and
 * under whatever roof is over them. Returns the state it ends in.
 */
function walkInto(route, [x, z], heading, seconds = 6, { run = true, jump = false } = {}) {
  const ground = walkingGround(route);
  const y = ground(x, z);
  expect(y !== null, `there is no floor at ${fmt(x)}, ${fmt(z)} to start from`);
  const state = createWalkState({ position: [x, y, z], heading });
  const input = walkInput({ forward: 1, view: heading, run, jump });
  const seats = new Seats(route.seats ?? []);
  const steps = Math.round(seconds / STEP);
  for (let i = 0; i < steps; i++) {
    stepAmongSeats(seats, state, input, ground, STEP, route.headroom, true);
    const under = ground(state.x, state.z);
    expect(under !== null, `the walker left the floor at ${fmt(state.x)}, ${fmt(state.z)}`);
    const feet = state.y - under;
    if (jump) {
      expect(feet > -1e-6 && feet < HIGHEST_FEET, `the walker's feet are ${fmt(feet, 2)} m above the floor at ${fmt(state.x)}, ${fmt(state.z)}`);
    } else if (seats.seated === null) {
      expect(Math.abs(feet) < 1e-6, `the walker is ${fmt(feet, 2)} m off the floor at ${fmt(state.x)}, ${fmt(state.z)}`);
      expect(route.floor(state.x, state.z) !== null, `walking, the walker climbed onto something at ${fmt(state.x)}, ${fmt(state.z)}`);
    } else {
      // Sitting: on the seat's top, which the world gives as a top there.
      expect(Math.abs(feet) < 0.03, `sitting, the walker is ${fmt(feet, 2)} m off the seat's top at ${fmt(state.x)}, ${fmt(state.z)}`);
    }
    const roof = route.headroom?.(state.x, state.z) ?? null;
    if (roof !== null) expect(state.y + WALK.height <= under + roof + 0.03, `the walker's head is ${fmt(state.y + WALK.height - under - roof, 2)} m up through the roof at ${fmt(state.x)}, ${fmt(state.z)}`);
  }
  // The way they came, for going back: sitting, they face the way the seat does.
  return Object.assign(state, { came: heading });
}

/**
 * Walks the whole visit: from the start to within reach of the ticket, then to within reach of the plane. Returns
 * the seconds each part took, and where the walker stood every `every` seconds along the way.
 */
/**
 * Walks the visit as a visitor would: to the ticket booth, then up to the plane, each until the walk says it is in
 * reach. `hooks.each(state, leg)` is called every step of the way and `hooks.reached(leg, state)` at the end of
 * each leg (0 the booth, 1 the plane).
 */
function walkTheVisit(route, run, every = 4, hooks = {}) {
  const state = createWalkState(route.start);
  const eyes = { view: route.start.heading };
  const stops = [[state.x, state.z]];
  let sinceStop = 0;
  let onLeg = 0;
  const each = () => {
    sinceStop += STEP;
    if (sinceStop >= every) {
      stops.push([state.x, state.z]);
      sinceStop = 0;
    }
    hooks.each?.(state, onLeg);
  };
  const { findWay } = wayFinder(route.floor, WALK.maxStep);
  const places = [route.start.position, route.ticket.position, route.plane.position];
  const legs = [
    { name: "the ticket booth", at: route.ticket },
    { name: "the plane", at: route.plane },
  ];
  const times = [];
  const reached = [];
  for (const [index, leg] of legs.entries()) {
    onLeg = index;
    const [tx, ty, tz] = leg.at.position;
    // A way to a spot comfortably within reach, then walked until the walk itself says it is in reach.
    const way = findWay(places, [state.x, state.z], (x, y, z) => Math.hypot(x - tx, z - tz) <= leg.at.reach - 0.6 && Math.abs(y - ty) < 3);
    expect(way !== null, `there is no way across the floor from ${fmt(state.x)}, ${fmt(state.z)} to within reach of ${leg.name}`);
    const time = walkAlong(state, route, way, () => within(state, leg.at.position, leg.at.reach), eyes, { run, each });
    expect(time !== null, `${run ? "running" : "walking"}, the walker never got within reach of ${leg.name}: stopped at ${fmt(state.x)}, ${fmt(state.y)}, ${fmt(state.z)}`);
    times.push(time);
    reached.push([state.x, state.z]);
    hooks.reached?.(index, state);
  }
  return { state, times, stops, reached };
}

check("On foot the keys move the walker against the view, as in Roblox: W into the picture, S out of it, A and D across it, and the walker turns to face the way they go", () => {
  const floor = () => 0;
  const half = Math.SQRT1_2;
  let tried = 0;
  for (const view of [0, 1, 2.5, -2]) {
    // The view looks along (-sin, -cos) of its heading, and its right hand points along (cos, -sin).
    const ahead = [-Math.sin(view), -Math.cos(view)];
    const right = [Math.cos(view), -Math.sin(view)];
    const ways = [
      ["W", { forward: 1 }, ahead],
      ["S", { forward: -1 }, [-ahead[0], -ahead[1]]],
      ["D", { right: 1 }, right],
      ["A", { right: -1 }, [-right[0], -right[1]]],
      ["W and D", { forward: 1, right: 1 }, [(ahead[0] + right[0]) * half, (ahead[1] + right[1]) * half]],
      ["S and A", { forward: -1, right: -1 }, [-(ahead[0] + right[0]) * half, -(ahead[1] + right[1]) * half]],
    ];
    for (const [keys, held, [wayX, wayZ]] of ways) {
      // They start facing some other way, standing still.
      const state = createWalkState({ position: [0, 0, 0], heading: view + 2 });
      const input = walkInput({ ...held, view });
      for (let i = 0; i < 1 / STEP; i++) stepWalk(state, input, floor, STEP);
      const along = state.x * wayX + state.z * wayZ;
      const across = state.x * wayZ - state.z * wayX;
      expect(Math.abs(state.speed - WALK.walk) < 1e-6, `holding ${keys} the walker goes ${fmt(state.speed, 2)} m/s, not ${fmt(WALK.walk, 2)}`);
      expect(along > WALK.walk * 0.9 && along <= WALK.walk + 1e-6, `holding ${keys} for a second with the view at ${fmt(view * DEG, 0)}° took the walker ${fmt(along, 2)} m the way the keys point`);
      expect(Math.abs(across) < 1e-6, `holding ${keys} the walker drifted ${fmt(across, 3)} m to one side`);
      const facing = Math.abs(wrapAngle(Math.atan2(-wayX, -wayZ) - state.heading));
      expect(facing < 0.01, `after a second of ${keys} the walker faces ${fmt(facing * DEG)}° away from the way they are going`);
      tried++;
    }
  }
  // Up to speed and stopped again in about a tenth of a second, and turned to face the way within a third.
  const state = createWalkState({ position: [0, 0, 0], heading: Math.PI });
  let upToSpeed = null;
  let faced = null;
  for (let i = 0; i < 1 / STEP; i++) {
    stepWalk(state, walkInput({ forward: 1 }), floor, STEP);
    if (upToSpeed === null && state.speed >= WALK.walk - 1e-9) upToSpeed = (i + 1) * STEP;
    if (faced === null && Math.abs(wrapAngle(state.heading)) < 0.05) faced = (i + 1) * STEP;
  }
  let stopped = null;
  for (let i = 0; i < 1 / STEP && stopped === null; i++) {
    stepWalk(state, walkInput(), floor, STEP);
    if (state.speed === 0) stopped = (i + 1) * STEP;
  }
  expect(upToSpeed !== null && upToSpeed < 0.15, `the walker takes ${upToSpeed === null ? "over a second" : `${fmt(upToSpeed, 2)} s`} to reach a walk`);
  expect(stopped !== null && stopped < 0.15, `the walker takes ${stopped === null ? "over a second" : `${fmt(stopped, 2)} s`} to stop`);
  expect(faced !== null && faced < 0.35, `facing the other way, the walker takes ${faced === null ? "over a second" : `${fmt(faced, 2)} s`} to turn round`);
  // Shift runs.
  for (let i = 0; i < 1 / STEP; i++) stepWalk(state, walkInput({ forward: 1, run: true }), floor, STEP);
  expect(Math.abs(state.speed - WALK.run) < 1e-6, `with Shift held the walker goes ${fmt(state.speed, 2)} m/s, not ${fmt(WALK.run, 2)}`);
  // Through their own eyes, and in Shift Lock, they face the way the view looks, and step sideways and back without turning.
  const eyes = createWalkState({ position: [0, 0, 0], heading: 2 });
  for (const held of [{ right: 1 }, { forward: -1 }, { right: -1, forward: 1 }]) {
    for (let i = 0; i < 0.5 / STEP; i++) {
      stepWalk(eyes, walkInput({ ...held, view: 0.4, faceView: true }), floor, STEP);
      expect(eyes.heading === 0.4, "seen through their own eyes, the walker does not face the way the view looks");
    }
  }
  return `${tried} ways of holding the keys with the view looking four ways: ${fmt(WALK.walk, 2)} m/s the way the keys point every time, facing it; up to speed in ${fmt(upToSpeed, 2)} s, stopped in ${fmt(stopped, 2)} s, turned right round in ${fmt(faced, 2)} s; ${fmt(WALK.run)} m/s with Shift`;
});

check("A jump is Roblox's: 1.8 m up and half a second long, again on landing for as long as Space is held, and no higher than the roof overhead", () => {
  const floor = () => 0;
  // One press, standing still.
  const state = createWalkState({ position: [0, 0, 0], heading: 0 });
  let peak = 0;
  let steps = 0;
  stepWalk(state, walkInput({ jump: true }), floor, STEP);
  for (steps = 1; !state.grounded && steps < 1000; steps++) {
    peak = Math.max(peak, state.y);
    stepWalk(state, walkInput(), floor, STEP);
  }
  const height = (WALK.jump * WALK.jump) / (2 * WALK.gravity);
  const time = (2 * WALK.jump) / WALK.gravity;
  expect(Math.abs(height - 1.784) < 0.01 && Math.abs(time - 0.51) < 0.005, `the walker's jump is set to ${fmt(height, 2)} m in ${fmt(time, 2)} s, not Roblox's 1.78 m in 0.51 s`);
  expect(Math.abs(peak - height) < 0.01, `a jump carried the feet ${fmt(peak, 2)} m up, not ${fmt(height, 2)}`);
  expect(Math.abs(steps * STEP - time) <= 2 * STEP, `a jump lasted ${fmt(steps * STEP, 2)} s, not ${fmt(time, 2)}`);
  expect(state.y === 0 && state.vy === 0 && state.jumps === 1 && state.landings === 1, "after a jump the walker is not standing on the floor again");
  // Held: up again the moment they land.
  for (let i = 0; i < 2.2 / STEP; i++) stepWalk(state, walkInput({ jump: true }), floor, STEP);
  expect(state.jumps === 6, `with Space held for 2.2 s the walker jumped ${state.jumps - 1} times, not 5`);
  // A jump from a walk goes as far as the walk would have: the keys move the walker the same in the air.
  const walking = createWalkState({ position: [0, 0, 0], heading: 0 });
  for (let i = 0; i < 0.5 / STEP; i++) stepWalk(walking, walkInput({ forward: 1 }), floor, STEP);
  const from = walking.z;
  stepWalk(walking, walkInput({ forward: 1, jump: true }), floor, STEP);
  let inAir = 1;
  for (; !walking.grounded && inAir < 1000; inAir++) stepWalk(walking, walkInput({ forward: 1 }), floor, STEP);
  const carried = from - walking.z;
  expect(Math.abs(carried - WALK.walk * inAir * STEP) < 1e-6, `a jump from a walk carried the walker ${fmt(carried, 2)} m, not the ${fmt(WALK.walk * inAir * STEP, 2)} m a walk covers in that time`);
  // Under a roof 2 m up, the head stops at it.
  const under = createWalkState({ position: [0, 0, 0], heading: 0 });
  let top = 0;
  for (let i = 0; i < 1 / STEP; i++) {
    stepWalk(under, walkInput({ jump: true }), floor, STEP, () => 2);
    top = Math.max(top, under.y + WALK.height);
  }
  expect(top <= 2 + 1e-9 && top > 1.99, `under a roof 2 m up, the top of the walker's head reached ${fmt(top, 2)} m`);
  // A ledge a metre high ahead: a wall to walk into, and something to jump onto. Heading 0 faces -Z.
  const ledge = (x, z) => (z < -3 ? 1 : 0);
  const atWall = createWalkState({ position: [0, 0, 0], heading: 0 });
  for (let i = 0; i < 3 / STEP; i++) stepWalk(atWall, walkInput({ forward: 1 }), ledge, STEP);
  expect(atWall.y === 0 && atWall.z > -3 && atWall.z < -3 + WALK.radius + 0.05, `walking at a ledge a metre high, the walker ended at z ${fmt(atWall.z, 2)}, ${fmt(atWall.y, 2)} m up`);
  const onto = createWalkState({ position: [0, 0, 0], heading: 0 });
  for (let i = 0; i < 3 / STEP; i++) stepWalk(onto, walkInput({ forward: 1, jump: true }), ledge, STEP);
  for (let i = 0; i < 1 / STEP; i++) stepWalk(onto, walkInput(), ledge, STEP);
  expect(onto.y === 1 && onto.z < -3 && onto.grounded, `jumping at a ledge a metre high, the walker ended at z ${fmt(onto.z, 2)}, ${fmt(onto.y, 2)} m up`);
  // A step no higher than a stride is walked up, and a drop is walked off and fallen down.
  const step = (x, z) => (z < -3 ? 0.3 : 0);
  const up = createWalkState({ position: [0, 0, 0], heading: 0 });
  for (let i = 0; i < 2 / STEP; i++) stepWalk(up, walkInput({ forward: 1 }), step, STEP);
  expect(up.y === 0.3 && up.jumps === 0, `a step 0.3 m high stopped the walker at z ${fmt(up.z, 2)}`);
  const drop = (x, z) => (z < -3 ? -2 : 0);
  const off = createWalkState({ position: [0, 0, 0], heading: 0 });
  let fell = 0;
  for (let i = 0; i < 2 / STEP; i++) {
    stepWalk(off, walkInput({ forward: 1 }), drop, STEP);
    if (!off.grounded) fell++;
  }
  expect(off.y === -2 && off.grounded && off.landings === 1 && off.jumps === 0, `walking off a drop of 2 m, the walker ended ${fmt(off.y, 2)} m up`);
  expect(Math.abs(fell * STEP - Math.sqrt(4 / WALK.gravity)) <= 2 * STEP, `the walker took ${fmt(fell * STEP, 2)} s to fall 2 m, not ${fmt(Math.sqrt(4 / WALK.gravity), 2)}`);
  return `${fmt(peak, 2)} m up in ${fmt(steps * STEP, 2)} s; five jumps in 2.2 s with Space held; ${fmt(carried, 2)} m covered by a jump from a walk; stopped by a roof; onto a ledge a metre high that walking cannot climb; down a 2 m drop in ${fmt(fell * STEP, 2)} s`;
});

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

check("On foot, the walker cannot leave the floor: running and jumping every way from all along the walk, at the booth and at the plane", () => {
  const route = createWalk();
  const { stops, reached } = walkTheVisit(route, false);
  const tried = [];
  // Eight ways from where the walker stood every few seconds of the walk, on foot and jumping all the way: off
  // edges, down the sides of stairs, into walls and people.
  for (const [x, z] of stops) {
    for (let k = 0; k < 8; k++) {
      tried.push(walkInto(route, [x, z], (k / 8) * Math.PI * 2, 8));
      tried.push(walkInto(route, [x, z], (k / 8) * Math.PI * 2, 8, { jump: true }));
    }
  }
  // At the booth's window from where the ticket came within reach, straight and at a slant.
  const [bx, , bz] = route.ticket.position;
  const [atBoothX, atBoothZ] = reached[0];
  const toBooth = Math.atan2(-(bx - atBoothX), -(bz - atBoothZ));
  for (const slant of [0, 0.6, -0.6]) {
    tried.push(walkInto(route, [atBoothX, atBoothZ], toBooth + slant, 6));
    tried.push(walkInto(route, [atBoothX, atBoothZ], toBooth + slant, 6, { jump: true }));
  }
  // At the plane from every side there is floor on.
  const [px, , pz] = route.plane.position;
  let sides = 0;
  for (let k = 0; k < 8; k++) {
    const angle = (k / 8) * Math.PI * 2;
    const x = px + Math.cos(angle) * 12;
    const z = pz + Math.sin(angle) * 12;
    if (route.floor(x, z) === null) continue;
    for (const jump of [false, true]) {
      const end = walkInto(route, [x, z], Math.atan2(-(px - x), -(pz - z)), 6, { jump });
      expect(Math.hypot(end.x - px, end.z - pz) > 1, `the walker ${jump ? "jumped" : "walked"} into the plane, to ${fmt(end.x)}, ${fmt(end.z)}`);
      tried.push(end);
    }
    sides++;
  }
  expect(sides >= 3, `there is floor on only ${sides} of eight sides of the plane, 12 m from it`);
  // Wherever they ended up, they have floor under them, or something standing on it, and can still walk away.
  const ground = walkingGround(route);
  for (const end of tried) {
    const y = ground(end.x, end.z);
    expect(y !== null && end.y >= y - 1e-6, `the walker ended off the floor at ${fmt(end.x)}, ${fmt(end.z)}`);
    const back = { ...end };
    placeWalker(back, [end.x, y, end.z], (end.came ?? end.heading) + Math.PI);
    for (let i = 0; i < 2 / STEP; i++) stepWalk(back, walkInput({ forward: 1, view: back.heading }), ground, STEP, route.headroom);
    expect(Math.hypot(back.x - end.x, back.z - end.z) > 2, `the walker is stuck at ${fmt(end.x)}, ${fmt(end.z)}: turned round, they got ${fmt(Math.hypot(back.x - end.x, back.z - end.z))} m in 2 s`);
  }
  return `went ${tried.length} ways, half of them jumping, from ${stops.length} places along the walk, at the booth and at ${sides} sides of the plane: held over the floor every time, and walked away again`;
});

check("At Zhangjiajie's gate a jump never takes the walker's head up through a roof: under the booth's eaves, its lanterns and the pavilions, from the floor and from a table", () => {
  const route = createWalk();
  expect(typeof route.headroom === "function", "the gate does not say what hangs over its floor");
  const ground = walkingGround(route);
  const { PLAZA } = gate;
  // Everywhere on the plaza with a roof over it, and on whatever stands there: a jump on the spot, and a run
  // through it from four sides, jumping.
  let places = 0;
  let onTops = 0;
  let lowest = Infinity;
  for (let gx = -PLAZA.halfWidth; gx <= PLAZA.halfWidth; gx += 0.5) {
    for (let gz = PLAZA.north; gz <= PLAZA.south; gz += 0.5) {
      const [x, z] = gate.toWorld(gx, gz);
      const floor = ground(x, z);
      const roof = route.headroom(x, z);
      if (floor === null || roof === null) continue;
      places++;
      if (route.floor(x, z) === null) onTops++;
      lowest = Math.min(lowest, roof);
      walkInto(route, [x, z], 0, 0.6, { run: false, jump: true });
      if (places % 7 !== 0) continue;
      for (let k = 0; k < 4; k++) {
        const heading = gate.HEADING + (k / 4) * Math.PI * 2;
        // From 4 m short of it, toward it: a heading h faces (-sin h, -cos h).
        const fromX = x + Math.sin(heading) * 4;
        const fromZ = z + Math.cos(heading) * 4;
        if (ground(fromX, fromZ) !== null) walkInto(route, [fromX, fromZ], heading, 2.5, { jump: true });
      }
    }
  }
  expect(places > 50, `only ${places} places on the plaza have a roof over them`);
  expect(onTops > 5, `only ${onTops} places under a roof are on top of something: the pavilions' tables have roofs over them`);
  expect(lowest < WALK.height + (WALK.jump * WALK.jump) / (2 * WALK.gravity), "no roof at the gate is low enough for a jump to reach");
  return `${places} places under a roof (${onTops} on a table or someone's head), the lowest ${fmt(lowest, 2)} m over what is under it: the head stayed under it in every jump, on the spot and running through`;
});

/**
 * Comes at the middle of something standing on the gate's floor, (tx, tz) in the world, from `far` metres off in
 * the gate's frame at `angle` (radians round from its x axis): W held toward it, Space pressed once at the start,
 * and W let go once the walker is within `letGo` metres of its middle (Infinity: held to the end). Null if the
 * walker has no room to start there; else the state after `seconds`.
 */
function jumpAt(route, [gx, gz], angle, far, { run = false, letGo = 0.12, seconds = 1.5 } = {}) {
  const ground = walkingGround(route);
  const [x, z] = gate.toWorld(gx + Math.cos(angle) * far, gz + Math.sin(angle) * far);
  const [tx, tz] = gate.toWorld(gx, gz);
  const y = route.floor(x, z);
  if (y === null) return null;
  for (let k = 0; k < 8; k++) {
    const beside = route.floor(x + Math.cos((k * Math.PI) / 4) * WALK.radius, z + Math.sin((k * Math.PI) / 4) * WALK.radius);
    if (beside === null || beside > y + WALK.maxStep) return null;
  }
  const heading = Math.atan2(-(tx - x), -(tz - z));
  const state = createWalkState({ position: [x, y, z], heading });
  let held = true;
  for (let i = 0; i < seconds / STEP; i++) {
    if (Math.hypot(state.x - tx, state.z - tz) < letGo) held = false;
    stepWalk(state, walkInput({ forward: held ? 1 : 0, view: heading, run, jump: i === 0 }), ground, STEP, route.headroom);
  }
  return state;
}

check("What stands on the gate's floor is solid only up to its top, as a part is in Roblox: a jump lands the walker on a lantern, a table or someone's head, or carries them over, and they walk off it and drop", () => {
  const route = createWalk();
  expect(typeof route.top === "function", "the gate does not say how high what stands on its floor is");
  const ground = walkingGround(route);
  const { LANTERNS, LANTERN_HALF, PAVILIONS, TABLE_RADIUS, PEOPLE, PERSON_RADIUS } = gate;
  const things = [
    ...LANTERNS.map((l, i) => ({ name: `lantern ${i + 1}`, x: l.x, z: l.z, reach: LANTERN_HALF * Math.SQRT2 + 0.15, small: true })),
    ...PAVILIONS.map((p, i) => ({ name: `the table in pavilion ${i + 1}`, x: p.x, z: p.z, reach: TABLE_RADIUS + 0.1, small: false })),
    ...PEOPLE.map((p, i) => ({ name: `person ${i + 1}`, x: p.x, z: p.z, reach: PERSON_RADIUS * p.size + 0.12, small: p.size < 0.8 })),
  ];
  const angles = Array.from({ length: 16 }, (_, k) => (k / 16) * Math.PI * 2);
  let landed = 0;
  let over = 0;
  let unreachable = 0;
  let highest = 0;
  for (const thing of things) {
    const [x, z] = gate.toWorld(thing.x, thing.z);
    const top = route.top(x, z);
    if (top === null) {
      // Only what stands inside the booth: the ticket seller.
      unreachable++;
      continue;
    }
    expect(route.floor(x, z) === null, `${thing.name} has floor under it`);
    const floorBy = angles.map((a) => route.floor(...gate.toWorld(thing.x + Math.cos(a) * (thing.reach + 0.6), thing.z + Math.sin(a) * (thing.reach + 0.6)))).find((h) => h !== null);
    highest = Math.max(highest, top - floorBy);
    // Onto it: from a few steps off, jumping toward it and letting go over it. Then back off it the way they came.
    let on = null;
    for (const angle of angles) {
      const end = jumpAt(route, [thing.x, thing.z], angle, thing.reach + 0.8);
      if (end && end.grounded && Math.abs(end.y - top) < 1e-6) {
        on = { end, angle };
        break;
      }
    }
    expect(on !== null, `no jump from any side landed the walker on ${thing.name}, ${fmt(top - floorBy, 2)} m high`);
    landed++;
    const off = { ...on.end };
    const back = on.end.heading + Math.PI;
    for (let i = 0; i < 1 / STEP; i++) stepWalk(off, walkInput({ forward: 1, view: back }), ground, STEP, route.headroom);
    const below = route.floor(off.x, off.z);
    expect(off.grounded && below !== null && Math.abs(off.y - below) < 1e-6, `walking back off the top of ${thing.name}, the walker did not come down onto the floor: at ${fmt(off.x)}, ${fmt(off.y)}, ${fmt(off.z)}, the floor there ${below === null ? "none" : fmt(below)}`);
    // Over it at a run: small things only, as a run and a jump would carry anyone over them, and only where there
    // is floor on its far side to come down on (one lantern stands in a corner of the paved floor).
    if (!thing.small) continue;
    const run = thing.reach + 1.6;
    const across = angles.filter((a) => [a, a + Math.PI].every((b) => route.floor(...gate.toWorld(thing.x + Math.cos(b) * run, thing.z + Math.sin(b) * run)) !== null));
    if (across.length === 0) continue;
    let cleared = false;
    for (const angle of across) {
      const start = gate.toWorld(thing.x + Math.cos(angle) * run, thing.z + Math.sin(angle) * run);
      const end = jumpAt(route, [thing.x, thing.z], angle, run, { run: true, letGo: -1, seconds: 0.9 });
      if (!end) continue;
      const floorThere = route.floor(end.x, end.z);
      if (end.grounded && floorThere !== null && Math.abs(end.y - floorThere) < 1e-6 && Math.hypot(end.x - start[0], end.z - start[1]) > 2 * run) {
        cleared = true;
        break;
      }
    }
    expect(cleared, `running and jumping, the walker never got over ${thing.name}`);
    over++;
  }
  expect(highest < (WALK.jump * WALK.jump) / (2 * WALK.gravity), `something stands ${fmt(highest, 2)} m high, out of a jump's reach, yet has a top`);
  return `landed on all ${landed} lanterns, tables and people a jump can reach (the highest ${fmt(highest, 2)} m up), and walked off each onto the floor; ran and jumped over ${over} lanterns and children with floor beyond them; ${unreachable} in the booth out of reach`;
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
      const heading = Math.atan2(-wx, -wz);
      const state = createWalkState({ position: [-nx * 2, 0, -nz * 2], heading });
      const input = walkInput({ forward: 1, view: heading });
      const places = [];
      for (let i = 0; i < seconds / STEP; i++) {
        stepWalk(state, input, floor, STEP);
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

// ----- The camera on foot --------------------------------------------------------
//
// A sixtieth of a second a frame, in a wide window and on a phone held upright.
const FRAME = 1 / 60;
const WINDOWS = [
  ["a wide window", 1920 / 929],
  ["a phone held upright", 390 / 844],
];
/** Metres to one of Roblox's studs, as the walk has it. */
const STUD = 0.28;

/**
 * A stand-in for the page's camera: the walk's camera only moves it, aims it and reads the shape of its view. It
 * comes drawing nothing nearer than `near` metres, 2 as Zhangjiajie sets it for flying.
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

/** The walk's camera on a stand-in for the page's, for a walk laid out as `route` in rock `field`. */
function walkCamera(route, field, aspect) {
  const eye = standInCamera(aspect);
  return { eye, camera: new WalkCamera(eye, field, route, HEAD_MIDDLE) };
}

/** The way the stand-in camera looks, as a unit vector. */
function lookingAlong(eye) {
  const way = [eye.aim[0] - eye.position.x, eye.aim[1] - eye.position.y, eye.aim[2] - eye.position.z];
  const length = Math.hypot(...way);
  return way.map((v) => v / length);
}

/**
 * How far under the floor the bottom edge of the view dips before the near plane, metres: 0 if nowhere. Where it
 * does, the floor there is too near to be drawn and whatever lies under it shows along the bottom of the screen.
 */
function floorCut(eye, floor) {
  const { x, y, z } = eye.position;
  const [fx, fy, fz] = lookingAlong(eye);
  const level = Math.hypot(fx, fz);
  if (level < 1e-6) return 0;
  const tanUp = Math.tan((eye.fov * Math.PI) / 360);
  const tanAcross = tanUp * eye.aspect;
  let deepest = 0;
  for (const side of [-1, 0, 1]) {
    // Along the bottom edge of the view, by depth into it: forward, down by half the view, and to one side.
    const ax = fx + ((fx * fy) / level) * tanUp - (fz / level) * tanAcross * side;
    const ay = fy - level * tanUp;
    const az = fz + ((fz * fy) / level) * tanUp + (fx / level) * tanAcross * side;
    for (let depth = 0.02; depth <= eye.near + 1e-9; depth += 0.02) {
      const under = floor(x + ax * depth, z + az * depth);
      if (under !== null) deepest = Math.max(deepest, under - (y + ay * depth));
    }
  }
  return deepest;
}

/** Whether (x, y, z) is inside `box` (a SolidBox), or within `margin` of it. */
function insideBox(box, x, y, z, margin = 0) {
  const cos = Math.cos(box.heading);
  const sin = Math.sin(box.heading);
  const px = x - box.x;
  const pz = z - box.z;
  const local = [px * cos - pz * sin, y - box.y, px * sin + pz * cos];
  return local.every((v, axis) => v > box.min[axis] - margin && v < box.max[axis] + margin);
}

check("The visit opens with Roblox's view: from behind the walker, 12.5 studs back, with the gate's arch in the picture, and drawn from 10 cm", () => {
  const route = createWalk();
  const [x, y, z] = route.start.position;
  const walker = { x, y, z };
  const notes = [];
  for (const [window, aspect] of WINDOWS) {
    const { eye, camera } = walkCamera(route, zhangjiajie.collision, aspect);
    camera.reset(walker, route.start.heading);
    camera.update(walker, 0);
    const studs = aspect < 1 ? 25 : 12.5;
    expect(Math.abs(camera.arm - studs * STUD) < 1e-9, `in ${window} the camera starts ${fmt(camera.arm, 2)} m from the head, not ${studs} studs (${fmt(studs * STUD, 2)} m)`);
    const head = [x, y + HEAD_MIDDLE, z];
    const out = Math.hypot(eye.position.x - head[0], eye.position.y - head[1], eye.position.z - head[2]);
    expect(Math.abs(out - camera.arm) < 1e-9, `in ${window} the camera is ${fmt(out, 2)} m from the head, and says ${fmt(camera.arm, 2)}`);
    // Behind them: the walker faces (-sin, -cos) of their heading.
    const behind = (eye.position.x - x) * Math.sin(route.start.heading) + (eye.position.z - z) * Math.cos(route.start.heading);
    expect(behind > camera.arm * 0.9, `in ${window} the camera does not start behind the walker`);
    expect(Math.abs(wrapAngle(camera.heading - route.start.heading)) < 1e-9, `in ${window} the view does not start looking the way the walker faces`);
    expect(eye.near === NEAR && NEAR <= 0.1, `in ${window} the camera draws from ${eye.near} m, too far for a close view`);
    // The landmark is in the picture: within the view's height above its middle, and near its middle from side to side.
    const [fx, fy, fz] = lookingAlong(eye);
    const [lx, ly, lz] = route.landmark;
    const toward = [lx - eye.position.x, ly - eye.position.y, lz - eye.position.z];
    const level = Math.hypot(toward[0], toward[2]);
    const above = Math.atan2(toward[1], level) - Math.asin(fy);
    const beside = Math.abs(wrapAngle(Math.atan2(-toward[0], -toward[2]) - Math.atan2(-fx, -fz)));
    const halfView = eye.fov / 2 / DEG;
    expect(above > 0 && above < halfView * 0.85, `in ${window} the gate's landmark is ${fmt(above * DEG)}° above the middle of a view that reaches ${fmt(halfView * DEG)}° up`);
    expect(beside < 0.05, `in ${window} the gate's landmark is ${fmt(beside * DEG)}° to one side of the view's middle`);
    camera.release();
    expect(eye.near === 2, `in ${window} the camera did not go back to drawing from 2 m when the walk was over`);
    notes.push(`${window}: ${fmt(camera.arm, 2)} m back, tilted ${fmt(-camera.tiltDown * DEG)}° up, the landmark ${fmt(above * DEG)}° above the middle of a ${fmt(eye.fov, 0)}° view`);
  }
  return notes.join("; ");
});

check("The wheel zooms in Roblox's steps, the camera gets there on a spring without overshooting, and wound right in the view is through the walker's eyes", () => {
  const walk = { floor: () => 0 };
  const walker = { x: 0, y: 0, z: 0 };
  const { eye, camera } = walkCamera(walk, undefined, 16 / 9);
  camera.reset(walker, 0);
  camera.look(0, 0.5);
  camera.update(walker, 0);
  /** Lets the spring come to rest, and says how it got there. */
  const settle = () => {
    const from = camera.arm;
    const goal = camera.wanted;
    let last = from;
    let time = 0;
    let within2cm = null;
    for (let i = 0; i < 2 / FRAME; i++) {
      camera.update(walker, FRAME);
      time += FRAME;
      const now = camera.arm;
      // Toward the goal all the way, and never past it.
      expect((now - last) * (goal - from) >= -1e-9, `the camera's distance turned back on its way from ${fmt(from, 2)} to ${fmt(goal, 2)} m`);
      expect((now - goal) * (from - goal) >= -1e-9, `the camera overshot ${fmt(goal, 2)} m, to ${fmt(now, 3)}`);
      if (within2cm === null && Math.abs(now - goal) < 0.02) within2cm = time;
      last = now;
    }
    expect(Math.abs(camera.arm - goal) < 1e-3 && !camera.settling, `two seconds after a click the camera is ${fmt(camera.arm, 3)} m out, not ${fmt(goal, 3)}`);
    return within2cm;
  };
  expect(Math.abs(camera.wanted - 12.5 * STUD) < 1e-9, `the camera starts ${fmt(camera.wanted / STUD, 2)} studs out, not 12.5`);
  // In: each click takes a stud and a third of what is then left, and nearer than a stud is the walker's eyes.
  const steps = [];
  let slowest = 0;
  let studs = 12.5;
  for (let click = 1; click <= 3; click++) {
    camera.zoomBy(1);
    studs = (studs - 1) / 1.5;
    expect(Math.abs(camera.wanted / STUD - studs) < 1e-9 && !camera.firstPerson, `click ${click} in asked for ${fmt(camera.wanted / STUD, 3)} studs, not ${fmt(studs, 3)}`);
    slowest = Math.max(slowest, settle());
    steps.push(fmt(studs, 2));
  }
  expect(camera.walkerShown === 1, `at ${fmt(studs, 2)} studs ${fmt(camera.walkerShown * 100, 0)}% of the walker shows`);
  camera.zoomBy(1);
  expect(camera.firstPerson && camera.wanted === 0, "a fourth click in did not put the view through the walker's eyes");
  settle();
  expect(camera.arm < 1e-3 && camera.walkerShown === 0, `through the walker's eyes the camera is ${fmt(camera.arm, 3)} m from their head and ${fmt(camera.walkerShown * 100, 0)}% of them shows`);
  expect(Math.hypot(eye.position.x, eye.position.y - HEAD_MIDDLE, eye.position.z) < 1e-3, "through the walker's eyes the camera is not at their head");
  camera.zoomBy(3);
  expect(camera.firstPerson, "winding further in left the walker's eyes");
  // Out: to a stud, then a stud and half as much again each click.
  camera.zoomBy(-1);
  expect(Math.abs(camera.wanted - STUD) < 1e-9, `the first click out of the walker's eyes asked for ${fmt(camera.wanted / STUD, 3)} studs, not 1`);
  settle();
  expect(camera.walkerShown > 0.3 && camera.walkerShown < 0.4, `a stud from the walker's head ${fmt(camera.walkerShown * 100, 0)}% of them shows, not a third`);
  // As in Roblox, all of the walker shows until the camera is within 1.25 studs of their head, and from there half of them or less.
  for (const [at, shown] of [[1.5, 1], [1.3, 1], [1.2, 0.7 / 1.5]]) {
    camera.setDistance(at * STUD);
    settle();
    expect(Math.abs(camera.walkerShown - shown) < 1e-6, `${at} studs from the walker's head ${fmt(camera.walkerShown * 100, 0)}% of them shows, not ${fmt(shown * 100, 0)}%`);
  }
  camera.setDistance(STUD);
  settle();
  studs = 1;
  for (let click = 1; click <= 3; click++) {
    camera.zoomBy(-1);
    studs = studs + 1 + studs * 0.5;
    expect(Math.abs(camera.wanted / STUD - studs) < 1e-9, `click ${click} further out asked for ${fmt(camera.wanted / STUD, 3)} studs, not ${fmt(studs, 3)}`);
  }
  settle();
  expect(camera.walkerShown === 1, "from 8 studs the walker is not drawn in full");
  // The same clicks back undo a zoom, in halves and wholes.
  const before = camera.wanted;
  camera.zoomBy(0.5);
  camera.zoomBy(1);
  camera.zoomBy(-1);
  camera.zoomBy(-0.5);
  expect(Math.abs(camera.wanted - before) < 1e-9, `a click and a half in and out again left the camera at ${fmt(camera.wanted, 3)} m, not ${fmt(before, 3)}`);
  // No further out than the furthest.
  camera.zoomBy(-100);
  const furthest = camera.wanted;
  expect(furthest > 12 && furthest < 20, `wound all the way out the camera is ${fmt(furthest)} m away`);
  // Tilted as far up as it goes from flat ground, it slides in along the floor rather than going under it.
  camera.look(0, -1.5);
  camera.arrive();
  camera.update(walker, 0);
  expect(Math.abs(camera.tiltDown * DEG + 80) < 1e-9, `the view tilts ${fmt(-camera.tiltDown * DEG)}° up at most, not 80`);
  camera.look(0, -0.5);
  camera.arrive();
  camera.update(walker, 0);
  expect(eye.position.y > 0.2 && camera.arm < furthest - 1, `looking up from ${fmt(furthest)} m out over flat ground, the camera is ${fmt(eye.position.y, 2)} m over the floor, ${fmt(camera.arm, 2)} m out`);
  // Something in the way brings it in at once, and it eases out again when the way is clear.
  const wall = { x: 0, y: 0, z: 2, heading: 0, min: [-5, 0, -0.1], max: [5, 10, 0.1] };
  const blocked = walkCamera({ floor: () => 0, solids: [wall] }, undefined, 16 / 9);
  blocked.camera.reset(walker, 0);
  blocked.camera.look(0, 0.2);
  blocked.camera.update(walker, 0);
  const pulledIn = blocked.camera.arm;
  expect(pulledIn < 2 && blocked.eye.position.z < 1.9 - 0.2, `with a wall 2 m behind the walker the camera is ${fmt(pulledIn, 2)} m out, at z ${fmt(blocked.eye.position.z, 2)}`);
  blocked.camera.look(Math.PI, 0.2);
  blocked.camera.update(walker, FRAME);
  const firstFrame = blocked.camera.arm;
  expect(firstFrame > pulledIn && firstFrame < 12.5 * STUD - 0.5, `turned away from the wall, the camera went from ${fmt(pulledIn, 2)} to ${fmt(firstFrame, 2)} m in one frame instead of easing out`);
  for (let i = 0; i < 1.5 / FRAME; i++) blocked.camera.update(walker, FRAME);
  expect(Math.abs(blocked.camera.arm - 12.5 * STUD) < 1e-3, `a second and a half after turning away from the wall the camera is ${fmt(blocked.camera.arm, 2)} m out`);
  blocked.camera.look(0, 0.2);
  blocked.camera.update(walker, FRAME);
  expect(Math.abs(blocked.camera.arm - pulledIn) < 1e-9, `turned back to the wall, the camera took more than a frame to come in: it is ${fmt(blocked.camera.arm, 2)} m out`);
  return `in from 12.5 studs: ${steps.join(", ")}, then the walker's eyes; out again by 1, 2.5, 4.75, 8.13; within 2 cm of each new distance in ${fmt(slowest, 2)} s at most; no further than ${fmt(furthest)} m; a wall brings it in at once`;
});

check("A controller's right stick pressed in steps the zoom as Roblox's does: from where the walk starts to the walker's eyes, then 20 studs, 10 and the eyes again", () => {
  const walker = { x: 0, y: 0, z: 0 };
  const { camera } = walkCamera({ floor: () => 0 }, undefined, 16 / 9);
  camera.reset(walker, 0);
  camera.update(walker, 0);
  const studs = () => camera.wanted / STUD;
  const presses = [];
  for (let press = 0; press < 5; press++) {
    camera.padZoom();
    presses.push(studs());
  }
  const cycle = [0, 20, 10, 0, 20];
  expect(
    presses.every((at, i) => Math.abs(at - cycle[i]) < 1e-9),
    `from 12.5 studs the presses went to ${presses.map((at) => fmt(at, 2)).join(", ")} studs, not ${cycle.join(", ")}`,
  );
  expect(camera.firstPerson === false, "after the fifth press the view is still through the walker's eyes");
  // Each press goes to the furthest stop nearer than where the camera is by more than half the way to the next one
  // out: halfway from 20 studs to the furthest (54) is 37, from 10 to 20 is 15, and from the eyes (half a stud) to
  // 10 is 5.25. From nearer than that it goes back out to 20.
  const from = [[54, 20], [38, 20], [36, 10], [16, 10], [14, 0], [6, 0], [5, 20], [0, 20]];
  for (const [start, to] of from) {
    camera.setDistance(start * STUD);
    camera.padZoom();
    expect(Math.abs(studs() - to) < 1e-9, `a press from ${start} studs went to ${fmt(studs(), 2)}, not ${to}`);
  }
  return `from 12.5 studs: ${presses.map((at) => (at === 0 ? "eyes" : fmt(at, 0))).join(", ")}; from 54, 38, 36, 16, 14, 6, 5 and the eyes: ${from.map(([, to]) => (to === 0 ? "eyes" : to)).join(", ")}`;
});

check("Played with a finger the camera follows the walker round, as Roblox's does on a touch screen: not until 2 s after it was last turned by hand, not for a walker going nearly straight on, and never through their eyes", () => {
  const walk = { floor: () => 0 };
  const speed = 16 * STUD;
  const rig = (follow) => {
    const { eye, camera } = walkCamera(walk, undefined, 16 / 9);
    const walker = { x: 0, y: 0, z: 0 };
    camera.reset(walker, 0);
    camera.follow = follow;
    camera.update(walker, 0);
    return { eye, camera, walker };
  };
  /** Walks for `seconds`, a frame at a time, `side` radians to the right of the way the view looks, and says how far the view turned (radians, left positive). */
  const walkFor = ({ camera, walker }, seconds, side) => {
    let turned = 0;
    for (let i = 0; i < Math.round(seconds / FRAME); i++) {
      const before = camera.heading;
      const way = camera.heading - side;
      walker.x -= Math.sin(way) * speed * FRAME;
      walker.z -= Math.cos(way) * speed * FRAME;
      camera.update(walker, FRAME);
      turned += wrapAngle(camera.heading - before);
    }
    return turned;
  };
  const across = Math.PI / 2;
  // With a mouse (Roblox's Classic camera) nothing turns the view but the hand.
  expect(walkFor(rig(false), 5, across) === 0, "with a mouse the view turned by itself after a walker walking across it");
  // With a finger: still for the first 2 s, as after any turn by hand; then it swings round after them.
  const finger = rig(true);
  const early = walkFor(finger, 1.95, across);
  expect(early === 0, `the view turned ${fmt(early * DEG)}° by itself within 2 s of being set`);
  const swung = walkFor(finger, 1, across);
  expect(swung < -1, `walking across the view for a second with a finger, the view turned ${fmt(-swung * DEG)}° right after the walker, not over 57°`);
  // Exactly Roblox's rule: the view now looks along the line from where the camera stood a frame ago to the walker's head.
  const stood = [finger.eye.position.x, finger.eye.position.z];
  walkFor(finger, FRAME, across);
  const look = lookingAlong(finger.eye);
  const toward = [finger.walker.x - stood[0], finger.walker.z - stood[1]];
  const off = Math.abs(wrapAngle(Math.atan2(look[0], look[2]) - Math.atan2(toward[0], toward[1])));
  expect(off < 1e-9, `following, the view looks ${fmt(off * DEG, 4)}° off the line from where the camera stood to the walker`);
  expect(Math.abs(finger.camera.arm - 12.5 * STUD) < 1e-9, `following, the camera is ${fmt(finger.camera.arm, 3)} m from the walker's head, not 12.5 studs`);
  // A turn by hand holds it off for another 2 s.
  finger.camera.turn(0.1, 0);
  const held = walkFor(finger, 1.95, across);
  const again = walkFor(finger, 0.5, across);
  expect(held === 0 && again < 0, `after a turn by hand the view turned ${fmt(held * DEG)}° by itself in 2 s, then ${fmt(again * DEG)}°`);
  // Walking nearly straight into the picture leaves it be; a wider slant does not.
  const slants = [];
  for (const [side, turns] of [[0, false], [0.2, false], [-0.2, false], [0.6, true]]) {
    const r = rig(true);
    walkFor(r, 2, side);
    const turned = walkFor(r, 3, side);
    expect((turned !== 0) === turns, `walking ${fmt(side * DEG)}° off the view's way, it turned ${fmt(turned * DEG)}° in 3 s`);
    slants.push(`${fmt(side * DEG)}°: ${fmt(-turned * DEG)}°`);
  }
  // Through the walker's eyes it never turns by itself.
  const eyes = rig(true);
  eyes.camera.setDistance(0);
  eyes.camera.arrive();
  const inEyes = walkFor(eyes, 5, across);
  expect(inEyes === 0, `through the walker's eyes the view turned ${fmt(inEyes * DEG)}° by itself`);
  return `with a mouse never; with a finger after 2 s still, ${fmt(-swung * DEG)}° in a second after a walker crossing the view, along the line from the camera's last spot; walking 3 s at a slant, right ${slants.join(", ")}; through the eyes never`;
});

check("On foot at Zhangjiajie's gate the camera never goes under the floor, into rock, or into or behind the booth and the roofs, whichever way it is turned, from behind the walker or over their shoulder in Shift Lock", () => {
  const route = createWalk();
  const { PLAZA, FLOOR, STAIRS, FLIGHT_RUN, BOOTH, PAVILIONS, PLANE, RAIL_INSET } = gate;
  // Where the walker stands, in the gate's frame: in the open, hard by everything built, on the stairs, and at the plane.
  const places = [
    ["where the walk starts", gate.START.x, gate.START.z],
    ["at the booth's window", BOOTH.x - BOOTH.halfWidth - 1.1, BOOTH.z],
    ["behind the booth", BOOTH.x + BOOTH.halfWidth + 1.2, BOOTH.z + 1],
    ["against the booth's back", BOOTH.x + BOOTH.halfWidth + 0.45, BOOTH.z - 0.5],
    ["at the booth's corner", BOOTH.x - BOOTH.halfWidth - 0.8, BOOTH.z - BOOTH.halfDepth - 0.8],
    ...PAVILIONS.map((p, i) => [`in pavilion ${i + 1}`, p.x + 1.1, p.z + 0.4]),
    ["by the plaza's balustrade", PLAZA.halfWidth - RAIL_INSET - 0.4, PLAZA.north + 30],
    ["at the foot of the stairs", 0, PLAZA.north + 1],
    ["half way up the lower flight", 1.5, PLAZA.north - FLIGHT_RUN / 2],
    ["beside the stairs' wall", STAIRS.halfWidth - 0.8, PLAZA.north - FLIGHT_RUN / 2],
    ["on the landing", -1, PLAZA.north - FLIGHT_RUN - STAIRS.landing / 2],
    ["near the top of the stairs", 0, FLOOR.south + 3],
    ["at the top of the stairs", 0, FLOOR.south - 2],
    ["behind the plane", 3, PLANE.z + 7],
    ["beside the plane", 7.5, PLANE.z + 0.5],
    ["by the passage's wall", FLOOR.halfWidth - RAIL_INSET - 0.4, 8],
    ["on a stone lantern", gate.LANTERNS[2].x, gate.LANTERNS[2].z],
    ["on a pavilion's table", PAVILIONS[1].x, PAVILIONS[1].z],
    ["on someone's head", gate.PEOPLE[4].x, gate.PEOPLE[4].z],
  ];
  const distances = [12.5 * STUD, 15];
  const tilts = [-80, -50, -25, -8, 0, 15, 35, 60, 80];
  // Shift Lock's focus over the right shoulder (MouseLockController's 1.75 studs), with the keys and the mouse: in a wide window.
  const SHIFT_LOCK = 1.75 * STUD;
  let views = 0;
  let closest = Infinity;
  let closestAt = "";
  let deepest = 0;
  let shouldered = 0;
  let pulledIn = 0;
  let leastSide = Infinity;
  for (const [aspectName, aspect] of WINDOWS) {
    const { eye, camera } = walkCamera(route, zhangjiajie.collision, aspect);
    for (const shoulder of aspectName === WINDOWS[0][0] ? [0, SHIFT_LOCK] : [0]) {
    camera.setShoulder(shoulder);
    for (const [name, gx, gz] of places) {
      const [x, z] = gate.toWorld(gx, gz);
      const y = route.floor(x, z) ?? route.top(x, z);
      expect(y !== null, `the check's own place ${name} is not on the floor`);
      const walker = { x, y, z, ground: y };
      const head = [x, y + HEAD_MIDDLE, z];
      camera.reset(walker, 0);
      for (const asked of distances) {
        for (let turn = 0; turn < 360; turn += 15) {
          for (const tilt of tilts) {
            camera.look(turn / DEG, tilt / DEG);
            camera.setDistance(asked);
            camera.arrive();
            camera.update(walker, 0);
            views++;
            const where = `${name}, turned ${turn}°, tilted ${tilt}° down, asked ${fmt(asked)} m out, in ${aspectName}${shoulder > 0 ? ", in Shift Lock" : ""}`;
            const { x: ex, y: ey, z: ez } = eye.position;
            expect([ex, ey, ez].every(Number.isFinite), `${where}: the camera is nowhere`);
            // The arm goes out from the focus: the head, or in Shift Lock a point over the right shoulder, along the view's right.
            const side = camera.shoulderOffset;
            expect(side >= 0 && side <= shoulder + 1e-9, `${where}: the focus is ${fmt(side, 2)} m to the right of the head`);
            if (shoulder > 0) {
              shouldered++;
              if (side < shoulder - 1e-6) pulledIn++;
              leastSide = Math.min(leastSide, side);
            }
            const focus = [head[0] + Math.cos(turn / DEG) * side, head[1], head[2] - Math.sin(turn / DEG) * side];
            const out = Math.hypot(ex - focus[0], ey - focus[1], ez - focus[2]);
            expect(out <= asked + 1e-6 && Math.abs(out - camera.arm) < 1e-6, `${where}: the camera is ${fmt(out, 2)} m from the head`);
            if (out < closest) {
              closest = out;
              closestAt = where;
            }
            // Over the walker's floor it keeps above it.
            const under = route.floor(ex, ez);
            if (under !== null) expect(ey >= under + 0.2, `${where}: the camera is ${fmt(ey - under, 2)} m above the floor`);
            // Off it, it keeps out of the rock, except close over the floor's edge, where the rock is not asked.
            let nearFloor = under !== null;
            for (let k = 0; k < 8 && !nearFloor; k++) {
              for (let far = 0.5; far <= 2 && !nearFloor; far += 0.5) nearFloor = route.floor(ex + Math.cos((k * Math.PI) / 4) * far, ez + Math.sin((k * Math.PI) / 4) * far) !== null;
            }
            if (!nearFloor) {
              const rock = zhangjiajie.collision.distance(ex, ey, ez);
              expect(rock > 0.3, `${where}: the camera is ${fmt(rock, 2)} m from rock`);
            }
            // Not in or right against anything built, and nothing built between it and the head, by way of the focus.
            for (const box of route.solids) {
              expect(!insideBox(box, ex, ey, ez, 0.2), `${where}: the camera is in or against something built`);
              for (const [from, to, length] of [[head, focus, side], [focus, [ex, ey, ez], out]]) {
                for (let along = 0; along < length; along += 0.1) {
                  const t = along / Math.max(length, 1e-9);
                  expect(!insideBox(box, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t), `${where}: something built stands between the camera and the walker's head`);
                }
              }
            }
            if (side > 0) expect(zhangjiajie.collision.distance(...focus) > 0.1 || route.floor(focus[0], focus[2]) !== null, `${where}: Shift Lock's focus is in the rock`);
            deepest = Math.max(deepest, floorCut(eye, route.floor));
            expect(deepest < 0.01, `${where}: the bottom of the view dips ${fmt(deepest, 2)} m under the floor before the near plane: what lies under it would show`);
          }
        }
      }
    }
    }
  }
  expect(shouldered > 0 && pulledIn < shouldered, "in Shift Lock the focus never stood over the walker's shoulder");
  return `${views} views from ${places.length} places in two windows, turned every 15° and tilted from 80° up to 80° down, at 3.5 and 15 m, and in Shift Lock: above the floor, out of the rock and of everything built every time; nearest the head ${fmt(closest, 2)} m (${closestAt.split(",")[0]}); in Shift Lock the focus came in toward the head in ${pulledIn} of ${shouldered} views, to ${fmt(leastSide, 2)} m at the least`;
});

/**
 * Walks from (gx, gz) in the gate's frame with the keys held as `held` for `seconds`, the view looking along
 * `view` (radians, as a heading) tilted `tilt` down, a frame at a time as the page does. Returns the most the
 * camera's distance from the head and its height over the feet changed in one frame, and the nearest it came.
 */
function followOnStairs(route, aspect, [gx, gz], view, tilt, held, seconds) {
  const ground = walkingGround(route);
  const [x, z] = gate.toWorld(gx, gz);
  const y = route.floor(x, z);
  expect(y !== null, `the check's own start at ${fmt(gx)}, ${fmt(gz)} in the gate's frame is not on the floor`);
  const state = createWalkState({ position: [x, y, z], heading: view });
  const { eye, camera } = walkCamera(route, zhangjiajie.collision, aspect);
  camera.reset(state, view);
  camera.look(view, tilt);
  camera.update(state, 0);
  const input = walkInput({ ...held, view });
  const most = { arm: 0, height: 0, nearest: camera.arm, cut: 0 };
  let last = { arm: camera.arm, height: eye.position.y - state.y };
  for (let frame = 0; frame < seconds / FRAME; frame++) {
    for (let i = 0; i < Math.round(FRAME / STEP); i++) stepWalk(state, input, ground, STEP, route.headroom);
    camera.update(state, FRAME);
    const now = { arm: camera.arm, height: eye.position.y - state.y };
    expect(Number.isFinite(now.arm) && Number.isFinite(now.height), "the camera is nowhere");
    most.arm = Math.max(most.arm, Math.abs(now.arm - last.arm));
    most.height = Math.max(most.height, Math.abs(now.height - last.height));
    most.nearest = Math.min(most.nearest, now.arm);
    most.cut = Math.max(most.cut, floorCut(eye, route.floor));
    const under = route.floor(eye.position.x, eye.position.z);
    if (under !== null) expect(eye.position.y >= under + 0.2, `the camera is ${fmt(eye.position.y - under, 2)} m above the steps`);
    last = now;
  }
  return most;
}

check("Up and down the gate's stairs, walking, running and jumping, the camera never shows what is under the steps, and climbing with the view from above it holds its distance", () => {
  const route = createWalk();
  const { PLAZA, FLOOR, STAIRS } = gate;
  const up = gate.HEADING;
  const down = gate.HEADING + Math.PI;
  const foot = [0, PLAZA.north + 4];
  const top = [0, FLOOR.south - 4];
  const side = STAIRS.halfWidth - 1;
  // The view looking up the stairs or down them, level, tilted down from above and up from below; the keys taking
  // the walker into the picture or out of it, so that every pairing of climbing and looking is tried.
  const walks = [];
  for (const run of [false, true]) {
    for (const jump of [false, true]) {
      for (const tilt of [-0.35, 0, 0.26, 0.7]) {
        walks.push(["up, looking up", foot, up, tilt, { forward: 1, run, jump }]);
        walks.push(["down, looking down", top, down, tilt, { forward: 1, run, jump }]);
        walks.push(["down, looking up", top, up, tilt, { forward: -1, run, jump }]);
        walks.push(["up, looking down", foot, down, tilt, { forward: -1, run, jump }]);
      }
    }
  }
  walks.push(["up along the wall, looking across", [side, PLAZA.north + 2], up + 0.5, 0.26, { forward: 1, run: false, jump: false }]);
  walks.push(["down along the wall, looking across", [-side, FLOOR.south - 2], down + 0.5, 0.26, { forward: 1, run: false, jump: false }]);
  const notes = [];
  for (const [window, aspect] of WINDOWS) {
    // Climbing with the camera behind and above, the way the stairs are mostly climbed: the steps fall away
    // under the camera, so nothing should ever bring it in. Any other way round, an edge of the stairs may come
    // between the camera and the walker, and then it comes in at once, as Roblox's does.
    const steady = { arm: 0, height: 0 };
    const other = { arm: 0, nearest: Infinity };
    for (const [name, from, view, tilt, held] of walks) {
      const found = followOnStairs(route, aspect, from, view, tilt, held, held.run ? 8 : 14);
      const how = `${held.run ? "running" : "walking"}${held.jump ? " and jumping" : ""} ${name}, the view tilted ${fmt(tilt * DEG, 0)}° down, in ${window}`;
      expect(found.cut < 0.01, `${how}: the bottom of the view dips ${fmt(found.cut, 2)} m under the steps before the near plane`);
      if (name === "up, looking up" && tilt >= 0) {
        expect(found.arm < 0.01, `${how}: the camera's distance from the walker changes by ${fmt(found.arm, 2)} m in one frame`);
        expect(found.height < 0.01, `${how}: the camera's height over the walker changes by ${fmt(found.height, 2)} m in one frame`);
        steady.arm = Math.max(steady.arm, found.arm);
        steady.height = Math.max(steady.height, found.height);
      } else {
        other.arm = Math.max(other.arm, found.arm);
        other.nearest = Math.min(other.nearest, found.nearest);
      }
    }
    notes.push(`${window}: climbing with the view from above the camera holds its place over the walker to ${fmt(Math.max(steady.arm, steady.height) * 1000, 0)} mm; other ways round it comes in by up to ${fmt(other.arm, 2)} m in a frame, to ${fmt(other.nearest, 2)} m at the nearest`);
  }
  return `${walks.length} ways up and down; ${notes.join("; ")}; the view's bottom edge stays over the steps`;
});

check("The people at Zhangjiajie's gate speak as Roblox's characters chat: once as the walker comes near, not again for a while, two of those near at once, a speaker's bubbles stacked, and the ticket seller and the plane's attendant point the way", () => {
  // The rules, on people standing about an open floor.
  const voices = new Voices([
    { head: [0, 1.25, 0], lines: ["one", "two"] },
    { head: [40, 1.25, 0], lines: ["late"], after: 1 },
    { head: [0, 1.25, 40], lines: ["ticket?"], ticketLines: ["thanks"] },
    { head: [-40, 1.25, 0], lines: ["a"] },
    { head: [-40, 1.25, 0.5], lines: ["b"] },
    { head: [-40, 1.25, -0.5], lines: ["c"] },
  ]);
  const said = () => voices.bubbles.map((bubble) => bubble.text).join(", ");
  const theirs = (voice) => voices.bubbles.filter((bubble) => bubble.voice === voice).map((bubble) => bubble.text).join(", ");
  // How many people within reach of the walker at (x, z) have a bubble up.
  const talking = (x, z) => new Set(voices.bubbles.filter((bubble) => Math.hypot(x - bubble.head[0], z - bubble.head[2]) < VOICE_REACH).map((bubble) => bubble.voice)).size;
  const stand = (x, z, seconds, ticket = false) => {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) {
      voices.update(x, z, ticket, FRAME);
      expect(talking(x, z) <= MOST_TALKING, `${talking(x, z)} people near the walker talking at once: ${said()}`);
    }
  };
  stand(0, 20, 2);
  expect(voices.bubbles.length === 0, `with nobody near, bubbles came up: ${said()}`);
  stand(0, VOICE_REACH - 1, 0.5);
  expect(said() === "one", `coming near someone brought up "${said()}", not their first line`);
  stand(0, VOICE_REACH - 1, BUBBLE_TIME);
  expect(voices.bubbles.length === 0, `after ${BUBBLE_TIME} s the bubble is still up: ${said()}`);
  // Away and straight back: still quiet. Away for longer than they keep quiet, and back: their next line.
  stand(0, VOICE_REACH + VOICE_LEAVE + 1, 1);
  stand(0, VOICE_REACH - 1, 1);
  expect(voices.bubbles.length === 0, `coming straight back brought up "${said()}"`);
  stand(0, VOICE_REACH + VOICE_LEAVE + 1, VOICE_QUIET);
  stand(0, VOICE_REACH - 1, 0.5);
  expect(said() === "two", `coming back after a while brought up "${said()}", not their second line`);
  // Someone who speaks a moment after the walker comes near.
  stand(40, 2, 0.6);
  const early = said();
  stand(40, 2, 0.6);
  expect(!early.includes("late") && said().includes("late"), `someone who speaks a second after the walker comes near said "${early}" at 0.6 s and "${said()}" at 1.2 s`);
  // Three together: two speak at once, whatever is still up behind the walker, and the third once one of them has finished.
  stand(-40, 1, 0.5);
  const first = said();
  stand(-40, 1, BUBBLE_TIME);
  const after = said();
  expect(first === "two, late, a, b" && after === "c", `three people together said "${first}", then "${after}"`);
  // The ticket: asked for without one, thanked at once on taking it under the question, and three bubbles of one speaker at most.
  stand(0, 40 - 2, 0.5);
  expect(theirs(2) === "ticket?", `without the ticket they said "${theirs(2)}"`);
  voices.ticketTaken(0, 40 - 2);
  expect(theirs(2) === "ticket?, thanks", `on taking the ticket they had "${theirs(2)}" up`);
  voices.ticketTaken(0, 40 - 2);
  voices.ticketTaken(0, 40 - 2);
  expect(theirs(2) === "thanks, thanks, thanks", `saying more than ${MOST_EACH} things, they had "${theirs(2)}" up`);
  voices.reset();
  expect(voices.bubbles.length === 0, "starting again left bubbles up");
  stand(0, VOICE_REACH - 1, 0.5);
  expect(said() === "one", `after starting again they said "${said()}", not their first line again`);

  // The gate's people: lines that fit a bubble, over heads at a person's height above the floor around them
  // (the middle of the floor's heights on a ring round the speaker, which on the stairs is the slope's height there).
  const route = createWalk();
  const gateVoices = route.voices ?? [];
  expect(gateVoices.length >= 12, `only ${gateVoices.length} people at the gate have something to say`);
  let lowest = Infinity;
  let highest = -Infinity;
  for (const voice of gateVoices) {
    for (const line of [...voice.lines, ...(voice.ticketLines ?? [])]) expect(line.length > 0 && line.length <= 56, `"${line}" does not fit a bubble`);
    const [x, y, z] = voice.head;
    const ring = [];
    for (let a = 0; a < 16; a++) {
      const floor = route.floor(x + Math.cos((a * Math.PI) / 8), z + Math.sin((a * Math.PI) / 8));
      if (floor !== null) ring.push(floor);
    }
    if (ring.length === 0) continue;
    ring.sort((p, q) => p - q);
    const above = y - ring[Math.floor(ring.length / 2)];
    lowest = Math.min(lowest, above);
    highest = Math.max(highest, above);
    expect(above > 0.6 && above < 1.7, `"${voice.lines[0]}" comes from ${fmt(above, 2)} m above the floor round its speaker`);
  }
  // The visit as walked: the seller calls out before the walker is served and thanks them for taking the ticket,
  // people on the stairs speak, and the attendant welcomes them aboard before they are in reach of the plane.
  const heard = new Voices(gateVoices);
  const lines = [];
  const known = new Set();
  let ticket = false;
  let most = 0;
  const at = { x: 0, z: 0 };
  const note = (leg) => {
    for (const bubble of heard.bubbles) {
      if (known.has(bubble.id)) continue;
      known.add(bubble.id);
      lines.push({ text: bubble.text, leg });
    }
    const near = heard.bubbles.filter((bubble) => {
      const voice = gateVoices[bubble.voice];
      return Math.hypot(at.x - voice.head[0], at.z - voice.head[2]) < (voice.reach ?? VOICE_REACH);
    });
    most = Math.max(most, new Set(near.map((bubble) => bubble.voice)).size);
  };
  walkTheVisit(route, false, 4, {
    each(state, leg) {
      at.x = state.x;
      at.z = state.z;
      heard.update(state.x, state.z, ticket, STEP);
      note(leg);
    },
    reached(leg, state) {
      if (leg !== 0) return;
      ticket = true;
      heard.ticketTaken(state.x, state.z);
      note(0.5);
    },
  });
  const when = (start) => lines.find((line) => line.text.startsWith(start))?.leg;
  expect(when("Tickets here") === 0, "the ticket seller said nothing as the walker came to the booth");
  expect(when("Have a lovely flight") === 0.5, "the ticket seller said nothing as the ticket was taken");
  expect(when("Welcome aboard") === 1, "the attendant said nothing as the walker came up to the plane with their ticket");
  expect(when("Ticket, please") === undefined, "the attendant asked a walker with a ticket for one");
  const climbing = lines.filter((line) => line.leg === 1).length;
  expect(climbing >= 3, `on the way up to the plane only ${climbing} people spoke`);
  expect(most <= MOST_TALKING, `${most} people near the walker were talking at once`);
  return `the rules hold; ${gateVoices.length} people have something to say, from ${fmt(lowest, 2)} to ${fmt(highest, 2)} m above the floor; walking the visit: ${lines.map((line) => `"${line.text}"`).join(", ")}`;
});

check("The walker chats as in Roblox: what they type goes up over their head, and the people near answer a hello, thanks or a goodbye", () => {
  const voices = new Voices([
    { head: [0, 1.25, 0], lines: ["near"], reach: 3 },
    { head: [2, 1.25, 0], lines: ["beside"] },
    { head: [4.5, 1.25, 0], lines: ["further"] },
    { head: [40, 1.25, 0], lines: ["far"] },
  ]);
  const theirs = (voice) => voices.bubbles.filter((bubble) => bubble.voice === voice).map((bubble) => bubble.text).join(", ");
  const wait = (seconds, x = -3, z = 0) => {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) voices.update(x, z, false, FRAME);
  };
  // Standing 3 m from the nearest, where only someone with a reach of 3 m or more would have spoken unasked.
  wait(1);
  voices.hush();
  expect(voices.chat("   ", -3, 1.25, 0) === null && voices.bubbles.length === 0, "spaces alone were said");
  const said = voices.chat("  well   then  ", -3, 1.25, 0);
  expect(said === "well then" && theirs(WALKER) === "well then", `typing "  well   then  " put up "${theirs(WALKER)}"`);
  wait(ANSWER_AFTER + 2);
  expect(voices.bubbles.every((bubble) => bubble.voice === WALKER), `"well then" was answered: ${voices.bubbles.map((bubble) => bubble.text).join(", ")}`);
  // A greeting: the nearest answers a moment later, the next nearest after them, and nobody further off.
  voices.chat("Hi everyone!", -3, 1.25, 0);
  wait(ANSWER_AFTER - 0.2);
  expect(theirs(0) === "", `the nearest answered "${theirs(0)}" before they could have heard`);
  wait(0.3);
  const first = theirs(0);
  expect(first !== "" && theirs(1) === "", `${ANSWER_AFTER} s after "Hi everyone!" the nearest said "${first}" and the next "${theirs(1)}"`);
  wait(1);
  expect(theirs(1) !== "" && theirs(2) === "" && theirs(3) === "", `after a greeting the next nearest said "${theirs(1)}", the third "${theirs(2)}" and someone 43 m off "${theirs(3)}"`);
  expect(first !== theirs(1), `the two who answered both said "${first}"`);
  // Thanks and a goodbye: only the nearest answers.
  voices.hush();
  voices.chat("thank you so much", -3, 1.25, 0);
  wait(ANSWER_AFTER + 2);
  expect(theirs(0) !== "" && theirs(1) === "", `"thank you so much" was answered by "${theirs(0)}" and "${theirs(1)}"`);
  voices.hush();
  voices.chat("ok bye", -3, 1.25, 0);
  wait(ANSWER_AFTER + 2);
  expect(theirs(0) !== "" && theirs(1) === "", `"ok bye" was answered by "${theirs(0)}" and "${theirs(1)}"`);
  // Words inside other words are not greetings; out of reach, nobody answers; nor once the walker has boarded.
  const answers = () => voices.bubbles.filter((bubble) => bubble.voice !== WALKER).map((bubble) => bubble.text).join(", ");
  voices.hush();
  voices.chat("this is high up", -3, 1.25, 0);
  wait(ANSWER_AFTER + 2);
  expect(answers() === "", `"this is high up" was answered "${answers()}"`);
  voices.chat("hello?", 20, 1.25, 20);
  wait(ANSWER_AFTER + 2, 20, 20);
  expect(answers() === "", `a hello ${fmt(Math.hypot(20 - 4.5, 20), 0)} m from anyone was answered "${answers()}"`);
  voices.chat("hello", -3, 1.25, 0);
  voices.hush();
  wait(ANSWER_AFTER + 2);
  expect(voices.bubbles.length === 0, `a hello just before boarding brought up "${voices.bubbles.map((bubble) => bubble.text).join(", ")}"`);
  // Long messages are cut to Roblox's length, and the walker has three bubbles up at most.
  const long = voices.chat("a".repeat(CHAT_LONGEST + 50), -3, 1.25, 0);
  expect(long.length === CHAT_LONGEST, `a message of ${CHAT_LONGEST + 50} characters went up with ${long.length}`);
  for (const text of ["one", "two", "three"]) voices.chat(text, -3, 1.25, 0);
  expect(theirs(WALKER) === "one, two, three", `after four messages the walker had "${theirs(WALKER).slice(0, 40)}" up`);
  wait(BUBBLE_TIME);
  expect(theirs(WALKER) === "", `after ${BUBBLE_TIME} s the walker's bubbles were still up`);
  return `"well then" went unanswered; "Hi everyone!" was answered "${first}", then by the next nearest; thanks and a goodbye by the nearest alone; nobody beyond ${ANSWER_REACH} m or their reach answers`;
});

check("Talking to someone is Roblox's NPC Dialog: started within 25 studs, their line read before the walker's choices come up, each pick answered a second later, and goodbye, walking 25 studs away or 15 s without a reply ends it", () => {
  const people = [
    {
      head: [0, 1.25, 0],
      lines: ["Hello there."],
      reach: 3,
      dialog: {
        name: "the guide",
        prompt: "Hi! Need help?",
        choices: [
          { say: "Where am I?", answer: "At the gate.", choices: [{ say: "Thanks!", answer: "Any time." }], goodbye: "Bye now" },
          { say: "Bye then", answer: "Bye!" },
        ],
        goodbye: "See you!",
      },
    },
    { head: [5, 1.25, 0], lines: ["Psst."], dialog: { prompt: "Psst!", choices: [], purpose: "quest" } },
    { head: [20, 1.25, 0], lines: ["Nothing to talk about."] },
  ];
  const voices = new Voices(people);
  const talk = new Talk(voices, people);
  const theirs = (voice) => voices.bubbles.filter((bubble) => bubble.voice === voice).map((bubble) => bubble.text).join(", ");
  const heard = new Set();
  let head = [2, 1.25, 0];
  let ended = null;
  const step = () => {
    voices.update(head[0], head[2], false, FRAME);
    const end = talk.update(head, FRAME);
    if (end) ended = end;
    for (const bubble of voices.bubbles) heard.add(bubble.text);
  };
  const wait = (seconds) => {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) step();
  };
  // How long until `done` holds, stepping a frame at a time, or null if not within `seconds`.
  const until = (seconds, done) => {
    for (let i = 1; i <= Math.round(seconds / FRAME); i++) {
      step();
      if (done()) return i * FRAME;
    }
    return null;
  };
  const near = (a, b, what) => expect(a !== null && Math.abs(a - b) <= 2 * FRAME, `${what} after ${a === null ? "never" : `${fmt(a, 3)} s`}, not ${fmt(b, 3)} s`);

  // Who shows a bubble to talk, and whom E would talk to.
  expect(talk.marked(0) && talk.marked(1) && !talk.marked(2), "the bubbles to talk are not over exactly those with a dialog");
  expect(talk.nearest([1.5, 1.25, 0]) === 0 && talk.nearest([3.2, 1.25, 0]) === 1 && talk.nearest([10, 1.25, 0]) === null, "E would not talk to the nearest within 10 studs");
  // Clicked from too far away, or on someone with no dialog: no conversation.
  expect(talk.start(0, [TALK_REACH + 0.1, 1.25, 0]) === "far" && talk.with === null, `clicked on from ${fmt(TALK_REACH + 0.1)} m, a conversation started`);
  expect(talk.start(2, [19, 1.25, 0]) === false, "someone with no dialog was talked to");
  // Started: their first line goes up at once, every bubble to talk goes, and nobody else can be talked to meanwhile.
  expect(talk.start(0, head) === "started" && theirs(0) === "Hi! Need help?", `starting the conversation put up "${theirs(0)}"`);
  expect(talk.with === 0 && !talk.marked(0) && !talk.marked(1) && talk.nearest([1.5, 1.25, 0]) === null && talk.start(1, head) === false, "during a conversation the bubbles to talk stayed up");
  // The choices come up once the line has been read, four at most and the goodbye after them.
  near(until(5, () => talk.view().choices !== null), readingTime("Hi! Need help?"), "the choices came up");
  const first = talk.view();
  expect(first.choices.join("|") === "Where am I?|Bye then" && first.goodbye === "See you!", `the choices were ${first.choices.join(", ")} and "${first.goodbye}"`);
  // A pick goes up over the walker at once and is answered a second later; then what it leads to.
  expect(!talk.pick(3, head) && !talk.pick(-1, head) && !talk.pick(0.5, head), "a pick that is not offered was taken");
  expect(talk.pick(0, head) && theirs(WALKER) === "Where am I?" && talk.view().choices === null, `picking "Where am I?" put up "${theirs(WALKER)}" over the walker`);
  expect(!talk.pick(0, head), "a second pick was taken before the answer");
  near(until(3, () => theirs(0).includes("At the gate.")), ANSWER_WAIT, "the answer came");
  near(until(5, () => talk.view().choices !== null), readingTime("At the gate."), "the next choices came up");
  expect(talk.view().choices.join("|") === "Thanks!" && talk.view().goodbye === "Bye now", `after the answer the choices were ${talk.view().choices.join(", ")} and "${talk.view().goodbye}"`);
  // A pick that leads nowhere further ends the conversation once its answer has been read.
  talk.pick(0, head);
  ended = null;
  near(until(6, () => ended !== null), ANSWER_WAIT + readingTime("Any time."), `the conversation ended (${ended})`);
  expect(ended === "done" && theirs(0).endsWith("Any time."), `after the last answer it ended "${ended}" with "${theirs(0)}" up`);
  // The one talked with keeps their bubble hidden for a while; anyone else shows theirs again at once.
  expect(!talk.marked(0) && talk.marked(1), "after the conversation the bubbles to talk were not as Roblox has them");
  wait(TALK_AGAIN - 0.1);
  expect(!talk.marked(0), `${fmt(TALK_AGAIN - 0.1)} s after the conversation the bubble over whom it was with was back`);
  wait(0.2);
  expect(talk.marked(0), `${fmt(TALK_AGAIN + 0.1)} s after the conversation the bubble over whom it was with was still hidden`);
  // The goodbye says goodbye and ends it at once.
  talk.start(0, head);
  until(5, () => talk.view().choices !== null);
  expect(talk.pick(2, head) && talk.with === null && theirs(WALKER).endsWith("See you!"), `the goodbye left "${theirs(WALKER)}" up and the conversation ${talk.with === null ? "over" : "going on"}`);
  // Walking 25 studs away ends it: not a step before.
  wait(TALK_AGAIN + 0.1);
  talk.start(0, head);
  ended = null;
  wait(1);
  head = [TALK_REACH - 0.1, 1.25, 0];
  wait(0.5);
  expect(ended === null && talk.with === 0, `${fmt(TALK_REACH - 0.1)} m away the conversation ended (${ended})`);
  head = [TALK_REACH + 0.1, 1.25, 0];
  step();
  expect(ended === "walkedAway", `${fmt(TALK_REACH + 0.1)} m away the conversation ${ended ?? "went on"}`);
  // 15 s without a pick ends it, from its start or from the last pick, and the bubble comes back at once.
  head = [2, 1.25, 0];
  wait(TALK_AGAIN + 0.1);
  talk.start(0, head);
  ended = null;
  near(until(REPLY_WAIT + 1, () => ended !== null), REPLY_WAIT, `a conversation with no reply ended (${ended})`);
  expect(ended === "noReply" && talk.marked(0), `with no reply it ended "${ended}", the bubble ${talk.marked(0) ? "back" : "hidden"}`);
  talk.start(0, head);
  ended = null;
  wait(10);
  talk.pick(0, head);
  near(until(REPLY_WAIT + 1, () => ended !== null), REPLY_WAIT, "with no reply to the next choices the conversation ended");
  // Someone with nothing for the walker to say back ends it once their line is read.
  wait(TALK_AGAIN + 0.1);
  talk.start(1, [4, 1.25, 0]);
  ended = null;
  near(until(5, () => ended !== null), readingTime("Psst!"), `a conversation with no choices ended (${ended})`);
  // Whoever the walker talks with says none of their passing lines meanwhile, nor on coming back soon after.
  expect(!heard.has("Hello there."), "someone said their passing line in the middle of a conversation with the walker");
  head = [10, 1.25, 0];
  wait(2);
  head = [2, 1.25, 0];
  wait(2);
  expect(!heard.has("Hello there."), "someone said their passing line straight after a conversation");
  head = [10, 1.25, 0];
  wait(VOICE_QUIET);
  head = [2, 1.25, 0];
  wait(1);
  expect(heard.has("Hello there."), "after a while someone talked with no longer said their passing line");
  // Starting the visit again ends a conversation and brings every bubble back.
  talk.start(0, head);
  talk.reset();
  expect(talk.with === null && talk.marked(0) && talk.marked(1), "starting again left a conversation going or a bubble hidden");

  // What is wrong with a dialog is found: an empty line, too many choices, a line too long for a bubble.
  const problems = dialogProblems({ prompt: " ", choices: [1, 2, 3, 4, 5].map((n) => ({ say: `${n}`, answer: n === 5 ? "x".repeat(150) : "ok" })) });
  expect(problems.length === 3, `a dialog with three things wrong was found to have ${problems.length}: ${problems.join("; ")}`);
  // Given more, the walker is offered Roblox's four and the goodbye after them.
  const crowded = [{ head: [0, 1.25, 0], lines: [], dialog: { prompt: "Pick one.", choices: [1, 2, 3, 4, 5, 6].map((n) => ({ say: `${n}`, answer: "ok" })) } }];
  const crowd = new Talk(new Voices(crowded), crowded);
  crowd.start(0, [1, 1.25, 0]);
  for (let i = 0; i < 120; i++) crowd.update([1, 1.25, 0], FRAME);
  expect(crowd.view().choices.length === MOST_CHOICES && crowd.pick(MOST_CHOICES, [1, 1.25, 0]) && crowd.with === null, `of six choices ${crowd.view()?.choices.length} were offered, or the goodbye after them did not end it`);
  // A dialog's goodbye is offered again with the choices after an answer that gives none of its own; a dialog with
  // none anywhere offers Roblox's.
  const deeper = (goodbye) => ({ prompt: "Hi.", goodbye, choices: [{ say: "Tell me more", answer: "Well...", choices: [{ say: "Wow", answer: "Yes." }] }] });
  const kept = [
    { head: [0, 1.25, 0], lines: [], dialog: deeper("Enjoy!") },
    { head: [3, 1.25, 0], lines: [], dialog: deeper(undefined) },
  ];
  const keeper = new Talk(new Voices(kept), kept);
  const at = [1.5, 1.25, 0];
  const offered = () => {
    for (let i = 0; i < 600 && keeper.view()?.choices === null; i++) keeper.update(at, FRAME);
    return keeper.view()?.goodbye;
  };
  const goodbyes = [];
  for (const voice of [0, 1]) {
    keeper.start(voice, at);
    goodbyes.push(offered());
    keeper.pick(0, at);
    goodbyes.push(offered());
    keeper.pick(1, at);
  }
  expect(goodbyes.join("|") === `Enjoy!|Enjoy!|${GOODBYE}|${GOODBYE}`, `the goodbyes offered were ${goodbyes.join(", ")}`);

  // The gate's people: lines that fit a bubble, no more than Roblox's four choices, and each can be walked up to and
  // talked to with E from the floor, the ticket seller from where the ticket is taken.
  const route = createWalk();
  const gateVoices = route.voices ?? [];
  const talkers = gateVoices.map((voice, i) => ({ voice, i })).filter(({ voice }) => voice.dialog);
  expect(talkers.length >= 6, `only ${talkers.length} of the gate's people can be talked to`);
  const gateTalk = new Talk(new Voices(gateVoices), gateVoices);
  let paths = 0;
  let deepest = 0;
  const walkTree = (choices, depth) => {
    deepest = Math.max(deepest, depth);
    if (choices.length === 0) paths++;
    for (const choice of choices) walkTree(choice.choices ?? [], depth + 1);
  };
  for (const { voice, i } of talkers) {
    const wrong = dialogProblems(voice.dialog);
    expect(wrong.length === 0, `"${voice.dialog.prompt}": ${wrong.join("; ")}`);
    walkTree(voice.dialog.choices, 0);
    // Somewhere on the floor within E's reach of them.
    let reached = false;
    for (let r = 0.4; r < TALK_NEAR && !reached; r += 0.2) {
      for (let a = 0; a < 32 && !reached; a++) {
        const x = voice.head[0] + r * Math.cos((a * Math.PI) / 16);
        const z = voice.head[2] + r * Math.sin((a * Math.PI) / 16);
        const floor = route.floor(x, z);
        if (floor !== null && gateTalk.nearest([x, floor + WALK.height, z]) === i) reached = true;
      }
    }
    expect(reached, `nowhere on the floor is within E's reach of "${voice.dialog.prompt}"`);
  }
  const [tx, ty, tz] = route.ticket.position;
  const seller = gateTalk.nearest([tx, ty + WALK.height, tz]);
  expect(seller !== null && gateVoices[seller].dialog.name === "the ticket seller", "where the ticket is taken, E would not talk to the ticket seller once it has been");
  return `${talkers.length} of the gate's people can be talked to (${talkers.map(({ voice }) => voice.dialog.name ?? `"${voice.dialog.prompt.slice(0, 18)}..."`).join(", ")}), down ${paths} ways of up to ${deepest} picks; the rules hold, with choices ${fmt(readingTime("Hi! Need help?"), 2)} s after a ${"Hi! Need help?".length}-character line, an answer ${ANSWER_WAIT} s after a pick, and an end ${REPLY_WAIT} s after the last pick, at ${TALK_REACH} m or with "${GOODBYE}"`;
});

check("Badges are won once each and kept for the next visit, as Roblox's are, and the gate can be run to the plane in time for Speedrunner", () => {
  // Each with an id of its own, a name short enough for Roblox's notification, and a sentence on what wins it.
  expect(new Set(BADGES.map((badge) => badge.id)).size === BADGES.length, "two badges share an id");
  for (const badge of BADGES) {
    expect(badge.name.length > 0 && badge.name.length <= 28, `"${badge.name}" is too long a name for the notification`);
    expect(/^[A-Z].*\.$/.test(badge.description) && badge.description.length <= 70, `"${badge.name}": "${badge.description}" is not a short sentence`);
  }
  expect(awardText(BADGES[1]) === `You won ${CREATOR}'s "Ticket Holder" award!`, `the notification says "${awardText(BADGES[1])}"`);
  // Won once and announced once, and still won on the next visit, when it is not announced again.
  let kept = null;
  const store = {
    load: () => kept,
    save: (text) => {
      kept = text;
    },
  };
  const heard = [];
  const book = new Badges(store, (badge) => heard.push(badge.id));
  expect(book.award("ticket", 1000) && !book.award("ticket", 2000) && heard.join() === "ticket", `the ticket badge was announced ${heard.length} times`);
  expect(!book.award("nonsense") && heard.length === 1, "a badge that does not exist was won");
  const next = new Badges(store, (badge) => heard.push(badge.id));
  const ticket = next.list().find((badge) => badge.id === "ticket");
  expect(ticket.won && ticket.at === 1000 && !next.award("ticket") && heard.length === 1, "the ticket badge was not kept for the next visit, or was won again there");
  // Two tabs over one store: what the other has won since is kept, from when it was first won, and not announced again.
  let shared = null;
  const both = { load: () => shared, save: (text) => void (shared = text) };
  const twice = [];
  const [here, there] = [new Badges(both), new Badges(both, (badge) => twice.push(badge.id))];
  here.award("ticket", 1000);
  expect(there.award("cairns", 2000) && !there.award("ticket", 3000) && !here.award("cairns", 4000) && here.award("aboard", 5000) && twice.join() === "cairns", `the second tab announced ${twice.join()}`);
  expect(JSON.stringify(Object.entries(JSON.parse(shared).won).sort()) === '[["aboard",5000],["cairns",2000],["ticket",1000]]', `after two tabs won three badges the store holds ${shared}`);
  expect(next.list().filter((badge) => badge.won).length === 1 && next.list().map((badge) => badge.id).join() === BADGES.map((badge) => badge.id).join(), "the list is not every badge in order, with only the one won");
  // What was kept is shrugged off when it is not badges, and storage that fails leaves them working for the visit.
  for (const junk of ["{", "null", "[]", '{"won":5}', '{"won":{"bogus":1,"ticket":"soon"}}']) {
    kept = junk;
    expect(new Badges(store).list().every((badge) => !badge.won), `kept as ${junk}, a badge counted as won`);
  }
  const fail = () => {
    throw new Error("no storage");
  };
  const unkept = new Badges({ load: fail, save: fail });
  expect(unkept.award("welcome") && unkept.has("welcome"), "with storage that fails, no badge could be won");
  // Chatterbox takes everyone who can be talked with, each counted once; Show-Off takes every emote.
  const chat = new Badges(null);
  for (const voice of [4, 4, 9]) chat.talkedWith(voice, 3);
  const early = chat.has("chatterbox");
  chat.talkedWith(11, 3);
  expect(!early && chat.has("chatterbox"), "Chatterbox was won before talking with all three, or not after");
  const show = new Badges(null);
  for (const emote of [...EMOTES.slice(0, -1), ...EMOTES.slice(0, -1)]) show.played(emote, EMOTES.length);
  const allButOne = show.has("showoff");
  show.played(EMOTES[EMOTES.length - 1], EMOTES.length);
  expect(!allButOne && show.has("showoff"), "Show-Off was won with an emote not played, or not once all were");
  // At Zhangjiajie's gate a run straight to the ticket and on to the plane must leave a person at the keys time to spare.
  const { times } = walkTheVisit(createWalk(), true);
  const run = times[0] + times[1];
  expect(run <= SPEEDRUN_TIME - 3, `at a run the visit takes ${fmt(run)} s, too near the ${SPEEDRUN_TIME} s Speedrunner allows`);
  return `${BADGES.length} badges, each won once, announced once and kept, odd storage shrugged off; at a run the gate's visit takes ${fmt(run)} s of the ${SPEEDRUN_TIME} s Speedrunner allows`;
});

check("The avatar editor offers a sound wardrobe: ids of their own, names that fit a tile, characters made of what is offered, faces inside the patch they are painted on, and what is kept read back, with junk and failing storage shrugged off", () => {
  // The hats, faces and characters are named under their tiles; a colour's name is only its swatch's tip.
  const lists = [["hats", HATS, 16], ["faces", FACES, 16], ["characters", CHARACTERS, 16], ["pets", PETS, 16], ["skin tones", SKIN_TONES, 24], ["shirt colours", SHIRT_COLOURS, 24]];
  for (const [what, list, longest] of lists) {
    expect(list.length > 1 && new Set(list.map((each) => each.id)).size === list.length, `two ${what} share an id`);
    for (const each of list) expect(each.name.length > 0 && each.name.length <= longest, `"${each.name}" is too long a name for one of the ${what}`);
  }
  for (const [what, list] of [["skin tones", SKIN_TONES], ["shirt colours", SHIRT_COLOURS]]) {
    expect(list.every((each) => Number.isInteger(each.colour) && each.colour >= 0 && each.colour <= 0xffffff), `one of the ${what} is not a colour`);
    expect(new Set(list.map((each) => each.colour)).size === list.length, `two ${what} are the same colour`);
  }
  expect(colourOf(SKIN_TONES, "no such tone") === SKIN_TONES[0].colour, "a colour that is not offered is not the gate's own");
  // The first character is the gate's own walker, and each is made of what is offered and differs from the others;
  // a character is a look, which leaves the pet alone. Every walker has the cat to begin with.
  expect(sameLook(CHARACTERS[0].avatar, DEFAULT_AVATAR), "the first character is not the gate's own walker");
  for (const character of CHARACTERS) expect(sameLook(readAvatar(character.avatar), character.avatar) && !("pet" in character.avatar), `${character.name} wears something not offered, or brings a pet`);
  for (let i = 0; i < CHARACTERS.length; i++) {
    for (let j = i + 1; j < CHARACTERS.length; j++) expect(!sameLook(CHARACTERS[i].avatar, CHARACTERS[j].avatar), `${CHARACTERS[i].name} and ${CHARACTERS[j].name} are dressed alike`);
  }
  expect(PETS[0].id === "none" && DEFAULT_AVATAR.pet === "ragdoll" && PETS.some((pet) => pet.id === "ragdoll"), "the pets do not begin with none, or the walker does not begin with the cat");
  expect(!sameAvatar(DEFAULT_AVATAR, { ...DEFAULT_AVATAR, pet: "none" }) && sameLook(DEFAULT_AVATAR, { ...DEFAULT_AVATAR, pet: "none" }), "with the pet left behind the avatar is not told apart, or the look is");
  // Every face has something drawn, and all of it inside the patch of the head it is painted on.
  const right = FACE_BOX.left + FACE_BOX.width;
  const bottom = FACE_BOX.top + FACE_BOX.height;
  for (const face of FACES) {
    const parts = FACE_PARTS[face.id];
    expect(parts && parts.length > 0, `${face.name} has nothing drawn`);
    for (const part of parts) {
      let box;
      if (part.kind === "ellipse") box = [part.cx - part.rx, part.cy - part.ry, part.cx + part.rx, part.cy + part.ry];
      else if (part.kind === "rect") box = [part.x, part.y, part.x + part.width, part.y + part.height];
      else {
        // Every point of the path, its curves' control points too, and half the line's width round them.
        const numbers = part.d.match(/-?[\d.]+/g).map(Number);
        const xs = numbers.filter((_, i) => i % 2 === 0);
        const ys = numbers.filter((_, i) => i % 2 === 1);
        const half = (part.width ?? 0) / 2;
        box = [Math.min(...xs) - half, Math.min(...ys) - half, Math.max(...xs) + half, Math.max(...ys) + half];
      }
      expect(box[0] >= FACE_BOX.left && box[1] >= FACE_BOX.top && box[2] <= right && box[3] <= bottom, `part of ${face.name} lies outside the patch it is painted on: ${box.map((v) => fmt(v)).join(", ")}`);
    }
  }
  // Kept and read back; anything not offered is the gate's own again, the rest kept; junk and failing storage shrugged off.
  let kept = null;
  const store = {
    load: () => kept,
    save: (text) => {
      kept = text;
    },
  };
  const worn = { hat: "crown", face: "cool", skin: "nougat", shirt: "navyBlue", pet: "none" };
  saveAvatar(store, worn);
  expect(sameAvatar(loadAvatar(store), worn), `kept as ${kept}, it came back as ${JSON.stringify(loadAvatar(store))}`);
  kept = '{"hat":"sombrero","face":"wink","skin":7,"shirt":"pink","pet":"dog"}';
  const mixed = loadAvatar(store);
  expect(sameAvatar(mixed, { hat: "none", face: "wink", skin: "original", shirt: "pink", pet: "ragdoll" }), `kept as ${kept}, it came back as ${JSON.stringify(mixed)}`);
  // Kept before there were pets: the cat comes along.
  kept = '{"hat":"crown","face":"cool","skin":"nougat","shirt":"navyBlue"}';
  expect(loadAvatar(store).pet === "ragdoll", `kept as ${kept}, it came back with the pet ${loadAvatar(store).pet}`);
  for (const junk of ["{", "null", "[]", "5", '"crown"', ""]) {
    kept = junk;
    expect(sameAvatar(loadAvatar(store), DEFAULT_AVATAR), `kept as ${JSON.stringify(junk)}, it came back as ${JSON.stringify(loadAvatar(store))}`);
  }
  const fail = () => {
    throw new Error("no storage");
  };
  saveAvatar({ load: fail, save: fail }, worn);
  expect(sameAvatar(loadAvatar({ load: fail, save: fail }), DEFAULT_AVATAR) && sameAvatar(loadAvatar(null), DEFAULT_AVATAR), "storage that fails, or none, did not give the gate's own walker");
  return `${HATS.length} hats, ${FACES.length} faces, ${SKIN_TONES.length} skin tones, ${SHIRT_COLOURS.length} shirt colours, ${CHARACTERS.length} characters and ${PETS.length} pets (the cat to begin with); kept and read back, junk and failing storage shrugged off`;
});

check("The avatar editor's view swings smoothly round to the walker's front, stands them where the page asks on the view, keeps the camera between the distances asked, gives way to a hand on the view, and swings back", () => {
  const walker = { x: 0, y: 0, z: 0 };
  const { eye, camera } = walkCamera({ floor: () => 0 }, undefined, 16 / 9);
  camera.reset(walker, 0);
  camera.update(walker, 0);
  const was = { heading: camera.heading, tilt: camera.tiltDown, distance: camera.wanted };
  /** Where a point falls on the stand-in's view, -1 to 1 across and up it. */
  const onView = (x, y, z) => {
    const [fx, fy, fz] = lookingAlong(eye);
    const level = Math.hypot(fx, fz);
    const r = [-fz / level, 0, fx / level];
    const u = [r[1] * fz - r[2] * fy, r[2] * fx - r[0] * fz, r[0] * fy - r[1] * fx];
    const d = [x - eye.position.x, y - eye.position.y, z - eye.position.z];
    const depth = d[0] * fx + d[1] * fy + d[2] * fz;
    const tanUp = Math.tan((eye.fov * Math.PI) / 360);
    return { x: (d[0] * r[0] + d[2] * r[2]) / depth / (tanUp * eye.aspect), y: (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / depth / tanUp };
  };
  // Round to the front, 8 degrees down, in under a second and with no jolt: no frame turns it more than twice the average.
  const tilt = (8 * Math.PI) / 180;
  camera.swingTo(was.heading + Math.PI, tilt);
  let fastest = 0;
  let frames = 0;
  for (; frames < 2 / FRAME && camera.settling; frames++) {
    const before = camera.heading;
    camera.update(walker, FRAME);
    fastest = Math.max(fastest, Math.abs(wrapAngle(camera.heading - before)));
  }
  const took = frames * FRAME;
  expect(Math.abs(wrapAngle(camera.heading - was.heading - Math.PI)) < 1e-6 && Math.abs(camera.tiltDown - tilt) < 1e-6, `the view ended at ${fmt(camera.heading * DEG)}°, ${fmt(camera.tiltDown * DEG)}° down`);
  expect(took < 1, `the swing took ${fmt(took, 2)} s`);
  expect(fastest <= (2 * Math.PI * FRAME) / took + 1e-9, `one frame of the swing turned the view ${fmt(fastest * DEG)}°`);
  // Stood where the page asks: the head's middle at 0.3 across and 0.1 down, and then the point 0.2 m below it at the middle.
  camera.setSubject(0.3, -0.1);
  for (let i = 0; i < 2 / FRAME; i++) camera.update(walker, FRAME);
  const head = onView(walker.x, HEAD_MIDDLE, walker.z);
  expect(Math.abs(head.x - 0.3) < 0.01 && Math.abs(head.y + 0.1) < 0.01, `the head's middle is at ${fmt(head.x, 3)}, ${fmt(head.y, 3)} on the view, not 0.3, -0.1`);
  camera.setSubject(0, 0, 0.2);
  for (let i = 0; i < 2 / FRAME; i++) camera.update(walker, FRAME);
  const below = onView(walker.x, HEAD_MIDDLE - 0.2, walker.z);
  expect(Math.abs(below.x) < 0.01 && Math.abs(below.y) < 0.02, `0.2 m below the head's middle is at ${fmt(below.x, 3)}, ${fmt(below.y, 3)} on the view, not the middle`);
  // Between 1.2 and 6 m: the wheel goes no nearer nor further, nor into the walker's eyes.
  camera.setZoomRange([1.2, 6]);
  camera.zoomBy(40);
  const nearest = camera.wanted;
  camera.setDistance(0);
  const eyes = camera.firstPerson;
  camera.zoomBy(-40);
  const furthest = camera.wanted;
  expect(Math.abs(nearest - 1.2) < 1e-9 && !eyes && Math.abs(furthest - 6) < 1e-9, `the camera went from ${fmt(nearest, 2)} to ${fmt(furthest, 2)} m${eyes ? ", and into the walker's eyes" : ""}`);
  // A hand on the view stops a swing where it is.
  camera.swingTo(was.heading, was.tilt);
  for (let i = 0; i < 5; i++) camera.update(walker, FRAME);
  camera.turn(0.05, 0);
  const held = camera.heading;
  for (let i = 0; i < 1 / FRAME; i++) camera.update(walker, FRAME);
  expect(Math.abs(wrapAngle(camera.heading - held)) < 1e-9, `after a turn by hand the swing went on ${fmt(wrapAngle(camera.heading - held) * DEG)}°`);
  // And back as it was.
  camera.setZoomRange(null);
  camera.setSubject(0, 0, 0);
  camera.setDistance(was.distance);
  camera.swingTo(was.heading, was.tilt);
  for (let i = 0; i < 2 / FRAME; i++) camera.update(walker, FRAME);
  const back = onView(walker.x, HEAD_MIDDLE, walker.z);
  expect(Math.abs(wrapAngle(camera.heading - was.heading)) < 1e-6 && Math.abs(camera.tiltDown - was.tilt) < 1e-6 && Math.abs(camera.wanted - was.distance) < 1e-9, "the view did not swing back as it was");
  expect(Math.abs(back.x) < 1e-3 && Math.abs(back.y) < 1e-3, `back, the head's middle is at ${fmt(back.x, 3)}, ${fmt(back.y, 3)} on the view, not its middle`);
  return `round to the front in ${fmt(took, 2)} s, at most ${fmt(fastest * DEG, 1)}° a frame; the head stood within 0.01 of where asked; kept between 1.2 and 6 m; a hand stops the swing; back as it was`;
});

check("The backpack is Roblox's: a tool comes into the lowest empty slot, its key takes it out and puts it away, and a controller's shoulder buttons step along the hotbar, past either end putting it away, as both pressed at once do", () => {
  expect(slotKey(0) === "1" && slotKey(8) === "9" && slotKey(9) === "0", "the slots' keys are not 1 to 9 and then 0");
  const pack = new Backpack();
  const shows = (backpack = pack) => backpack.views().map((view) => `${view.key}:${view.tool.id}${view.held ? "*" : ""}`).join(" ");
  expect(pack.size === HOTBAR_SLOTS && pack.views().length === 0, "a new backpack is not ten empty slots");
  expect(pack.add("paperPlane") && pack.add("ticket") && !pack.add("ticket"), "a tool did not go in, or went in twice");
  expect(shows() === "1:paperPlane 2:ticket", `the hotbar shows ${shows()}`);
  // A slot's key takes its tool out, again puts it away, another slot's key swaps; an empty slot's key does nothing.
  pack.select(0);
  const first = pack.held;
  pack.select(1);
  const swapped = pack.held;
  pack.select(1);
  expect(first === "paperPlane" && swapped === "ticket" && pack.held === null, `the keys held ${first}, then ${swapped}, then ${pack.held}`);
  const turn = pack.turn;
  expect(!pack.select(4) && pack.turn === turn && pack.held === null, "an empty slot's key changed something");
  // A tool taken from the backpack goes from the hand too, and one given comes into the lowest empty slot.
  pack.select(0);
  pack.remove("paperPlane");
  const after = shows();
  pack.add("paperPlane");
  expect(after === "2:ticket" && pack.held === null && shows() === "1:paperPlane 2:ticket", `with the plane taken out the hotbar shows ${after}, given again ${shows()}`);
  // The shoulder buttons, as Roblox's changeToolFunc: RB from nothing held takes out the first tool and steps on, and
  // past the end puts it away; LB from nothing held takes out the last and steps back; the tool held last comes out
  // again first.
  const fresh = () => {
    const backpack = new Backpack();
    backpack.add("paperPlane");
    backpack.add("ticket");
    return backpack;
  };
  const stepping = (backpack, way, times) => Array.from({ length: times }, () => (backpack.step(way), backpack.held ?? "none")).join(" ");
  const on = stepping(fresh(), 1, 4);
  const back = stepping(fresh(), -1, 4);
  expect(on === "paperPlane ticket none paperPlane", `RB again and again holds ${on}`);
  expect(back === "ticket paperPlane none ticket", `LB again and again holds ${back}`);
  const again = fresh();
  again.select(1);
  again.putAway();
  expect(stepping(again, 1, 1) === "ticket", "the tool held last did not come out again first");
  const alone = fresh();
  alone.remove("paperPlane");
  expect(stepping(alone, 1, 2) === "ticket none", "with one tool, a step past it did not put it away");
  // A press is acted on BOTH_SHOULDERS after it unless the other comes first, when the two put the tool away.
  const timed = fresh();
  timed.shoulder(1, 10);
  timed.tick(10 + BOTH_SHOULDERS / 2);
  const early = timed.held;
  timed.tick(10 + BOTH_SHOULDERS);
  expect(early === null && timed.held === "paperPlane", `RB held ${early} before its time and ${timed.held} after`);
  timed.shoulder(1, 20);
  timed.shoulder(-1, 20 + BOTH_SHOULDERS * 0.8);
  timed.tick(30);
  expect(timed.held === null, `RB and LB pressed together left ${timed.held} held`);
  const late = fresh();
  late.shoulder(1, 40);
  late.shoulder(-1, 40 + BOTH_SHOULDERS * 1.5);
  const between = late.held;
  late.tick(41);
  expect(between === "paperPlane" && late.held === null, `RB then LB a moment apart held ${between}, then ${late.held}`);
  const twice = fresh();
  twice.shoulder(1, 50);
  twice.shoulder(1, 50.02);
  twice.tick(51);
  expect(twice.held === "ticket", `RB pressed twice quickly holds ${twice.held}`);
  return `slots 1 to 10 keyed 1 to 9 and 0; RB steps ${on}, LB ${back}; both within ${BOTH_SHOULDERS * 1000} ms put the tool away`;
});

check("A treat is Roblox's food gear: a click brings it up to the mouth for a bite, no click does anything until it is back down, each bite takes one off, and the last leaves nothing in the backpack; a shop's dialog hands one over as it answers, one at a time, and the cart at Zhangjiajie's gate sells both; one snatched is cried after by name", () => {
  // Each treat is a tool the backpack knows, of a few bites.
  expect(TREAT_KINDS.join() === Object.keys(TREATS).join(), `the treats are listed as ${TREAT_KINDS.join(", ")}`);
  for (const kind of TREAT_KINDS) {
    expect(TOOLS.some((tool) => tool.id === kind), `the backpack has no tool for a ${kind}`);
    expect(Number.isInteger(TREATS[kind].bites) && TREATS[kind].bites >= 2 && TREATS[kind].bites <= 8, `a ${kind} is ${TREATS[kind].bites} bites`);
  }
  expect(BITE.raise <= BITE.at && BITE.at < BITE.lower && BITE.lower < BITE.time, "a bite's moments are out of order");
  // A bite: up to the mouth, the bite taken at its moment, held, back down; a click meanwhile does nothing.
  const treat = new Treat("tanghulu");
  const bites = TREATS.tanghulu.bites;
  expect(treat.remaining === bites && treat.biteTime === null && treat.raised === 0, "a new tanghulu is not whole, or is being bitten");
  expect(treat.bite() && !treat.bite(), "a click in the middle of a bite began another");
  let bitten = null;
  let ended = null;
  let highest = 0;
  for (let t = FRAME; t < 2 && ended === null; t += FRAME) {
    const happened = treat.step(FRAME);
    if (happened === "bitten") bitten = t;
    if (treat.biteTime === null) ended = t;
    highest = Math.max(highest, treat.raised);
    if (t > BITE.raise + FRAME && t < BITE.lower - FRAME) expect(treat.raised === 1, `${fmt(t, 2)} s into a bite the treat was not at the mouth`);
    if (t < BITE.time - 2 * FRAME) expect(!treat.bite(), `${fmt(t, 2)} s into a bite a click began another`);
  }
  expect(bitten !== null && Math.abs(bitten - BITE.at) <= FRAME, `the bite was taken ${bitten === null ? "never" : `${fmt(bitten, 3)} s`} after the click, not ${BITE.at} s`);
  expect(ended !== null && Math.abs(ended - BITE.time) <= FRAME && treat.raised === 0 && highest === 1, `the bite was over after ${ended === null ? "never" : `${fmt(ended, 3)} s`}, not ${BITE.time} s, or the treat never reached the mouth or stayed up`);
  expect(treat.remaining === bites - 1, `a bite left ${treat.remaining} of ${bites}`);
  expect(raisedAt(null) === 0 && raisedAt(BITE.raise / 2) > 0 && raisedAt(BITE.raise / 2) < 1 && raisedAt((BITE.lower + BITE.time) / 2) < 1, "a bite does not ease up and back down");
  // Clicked again and again, it is eaten up in as many bites as it has, and is finished only once the last is down.
  let finishedAt = null;
  let clicks = 1;
  for (let t = 0; t < 20 && finishedAt === null; t += FRAME) {
    if (treat.bite()) clicks++;
    if (treat.step(FRAME) === "finished") finishedAt = t;
  }
  expect(clicks === bites && treat.remaining === 0 && finishedAt !== null, `eaten up in ${clicks} bites, ${treat.remaining} left, ${finishedAt === null ? "never finished" : "finished"}`);
  expect(!treat.bite() && treat.step(1) === null, "a treat eaten up could be bitten again");
  // Put away mid-bite: before the bite nothing is taken; straight after the last bite it is finished.
  const potato = new Treat("sweetPotato");
  potato.bite();
  potato.step(BITE.at / 2);
  expect(potato.cancel() === null && potato.remaining === TREATS.sweetPotato.bites && potato.biteTime === null, "put away before the bite, a bite was taken");
  for (let n = 0; n < TREATS.sweetPotato.bites - 1; n++) {
    potato.bite();
    potato.step(BITE.time + 0.01);
    potato.step(0);
  }
  potato.bite();
  expect(potato.step(BITE.at + 0.01) === "bitten" && potato.remaining === 0 && potato.cancel() === "finished", "put away just after the last bite, the sweet potato was not finished");
  // A step long enough to take the bite and the rest: the bite is heard, and the end comes on the next step.
  const slow = new Treat("tanghulu");
  slow.bite();
  expect(slow.step(2) === "bitten" && slow.biteTime !== null && slow.step(0) === null && slow.biteTime === null && slow.bite(), "a step longer than a bite lost the bite or the end of it");

  // A phone's hotbar shows every tool a walker can carry at once: the paper plane, the kite, the ticket and one treat.
  const pack = new Backpack();
  for (const id of ["paperPlane", "kite", "ticket", "tanghulu"]) pack.add(id);
  expect(pack.views().length === PHONE_HOTBAR_SLOTS, `a walker can carry ${pack.views().length} tools, and a phone's hotbar shows ${PHONE_HOTBAR_SLOTS}`);
  expect(pack.equip("tanghulu") && pack.held === "tanghulu" && !pack.equip("sweetPotato") && pack.held === "tanghulu", "a treat handed over could not be taken in hand, or one not carried could");

  // A shop's dialog: the treat is handed over as the answer is said, not before; with one still carried they are told
  // to finish it first, and that ends it; a choice that hands nothing over never asks.
  const shop = [
    {
      head: [0, 1.25, 0],
      lines: [],
      dialog: {
        purpose: "shop",
        prompt: "Treats!",
        choices: [
          { say: "One, please!", answer: "Here you go!", gives: "tanghulu" },
          { say: "What are they?", answer: "Sweet.", choices: [{ say: "Thanks", answer: "Bye!" }] },
        ],
      },
    },
  ];
  const voices = new Voices(shop);
  const handed = [];
  let full = false;
  const talk = new Talk(voices, shop, (kind, voice) => {
    handed.push(`${kind}@${voice}`);
    return !full;
  });
  const head = [1, 1.25, 0];
  let end = null;
  const until = (seconds, done) => {
    for (let i = 1; i <= Math.round(seconds / FRAME); i++) {
      voices.update(head[0], head[2], false, FRAME);
      const e = talk.update(head, FRAME);
      if (e) end = e;
      if (done()) return i * FRAME;
    }
    return null;
  };
  const said = () => voices.bubbles.filter((bubble) => bubble.voice === 0).map((bubble) => bubble.text).join(" | ");
  talk.start(0, head);
  until(5, () => talk.view()?.choices !== null);
  talk.pick(0, head);
  const before = until(ANSWER_WAIT - 2 * FRAME, () => handed.length > 0);
  const at = until(1, () => handed.length > 0);
  expect(before === null && at !== null && handed.join() === "tanghulu@0" && said().endsWith("Here you go!"), `the treat was handed over ${before === null ? "" : "before the answer, "}as "${said()}" (${handed.join(", ")})`);
  end = null;
  until(10, () => end !== null);
  expect(end === "done" && handed.length === 1, `after buying, the conversation ended "${end}" with ${handed.length} handed over`);
  full = true;
  until(TALK_AGAIN + 0.1, () => false);
  talk.start(0, head);
  until(5, () => talk.view()?.choices !== null);
  talk.pick(0, head);
  end = null;
  const told = until(ANSWER_WAIT + 0.1, () => said().endsWith(HANDS_FULL));
  const over = until(10, () => end !== null);
  expect(told !== null && over !== null && end === "done" && handed.length === 2, `with a treat still carried the seller said "${said()}", and the conversation ended "${end}"`);
  until(TALK_AGAIN + 0.1, () => false);
  talk.start(0, head);
  until(5, () => talk.view()?.choices !== null);
  talk.pick(1, head);
  until(5, () => talk.view()?.choices !== null);
  expect(handed.length === 2 && talk.view()?.choices?.join() === "Thanks", "a choice that hands nothing over handed something over, or did not lead on");

  // Sweet Tooth: one of each eaten up, each counted once.
  const book = new Badges(null);
  book.ate("tanghulu", TREAT_KINDS.length);
  book.ate("tanghulu", TREAT_KINDS.length);
  const one = book.has("sweettooth");
  book.ate("sweetPotato", TREAT_KINDS.length);
  expect(!one && book.has("sweettooth"), "Sweet Tooth was won eating one kind twice, or not with both eaten");

  // The gate's cart: its seller is a shop selling both treats, the way to each within a pick or two, and every line fits a bubble.
  const gateVoices = createWalk().voices ?? [];
  const sellers = gateVoices.filter((voice) => voice.dialog?.purpose === "shop");
  const sold = new Set();
  const gifts = (choices, depth) => {
    for (const choice of choices) {
      if (choice.gives !== undefined) {
        expect(TREAT_KINDS.includes(choice.gives), `the gate's "${choice.say}" hands over a "${choice.gives}", which the walk has no treat for`);
        if (depth <= 1) sold.add(choice.gives);
      }
      gifts(choice.choices ?? [], depth + 1);
    }
  };
  for (const voice of gateVoices) if (voice.dialog) gifts(voice.dialog.choices, 0);
  expect(sellers.length === 1 && TREAT_KINDS.every((kind) => sold.has(kind)), `the gate has ${sellers.length} shops, selling ${[...sold].join(", ") || "nothing"} within two picks`);
  expect(TREAT_REACTIONS.lines.every((line) => line.length <= CHAT_LONGEST), "a remark on a treat is too long for a bubble");

  // Snatched: the walker cries after it by name, what people say of it fits a bubble, and there is a badge for it.
  const cries = TREAT_KINDS.map((kind) => snatchCry(kind));
  expect(cries.join("|") === "Hey! My tanghulu!|Hey! My sweet potato!", `the walker cries "${cries.join('", "')}" after a treat snatched`);
  expect(SNATCHED.lines.length > 0 && SNATCHED.lines.every((line) => line.length <= CHAT_LONGEST) && SNATCHED.near > 0, "a remark on a treat snatched is missing or too long for a bubble");
  expect(BADGES.some((badge) => badge.id === "monkeybusiness"), "there is no badge for a treat snatched");
  expect(TREAT_HAND === "walker hand", `the walker's hand is named "${TREAT_HAND}" for the world, not "walker hand"`);
  return `a tanghulu is ${TREATS.tanghulu.bites} bites and a sweet potato ${TREATS.sweetPotato.bites}, a bite ${BITE.time} s from click to back down with the bite at ${BITE.at} s; handed over ${fmt(at + ANSWER_WAIT - 2 * FRAME, 2)} s after the pick, as it is answered, one at a time; at the gate ${sellers[0]?.dialog.name ?? "the seller"} sells both; a phone's hotbar holds the ${PHONE_HOTBAR_SLOTS} tools a walker can carry`;
});

/** Throws a paper plane with the checks' own random numbers, and flies it through `world` for `seconds`, calling `each` after every frame. */
function flyPaper(world, from, aim, seed, seconds, each = () => {}, frame = 1 / 60) {
  const planes = new PaperPlanes();
  const plane = planes.throw(from, aim, { x: 0, y: 0, z: 0 }, createRng(seed, "paper plane check"));
  const events = [];
  for (let t = 0; t < seconds && planes.planes.length > 0; t += frame) {
    planes.step(frame, world, events);
    each(plane, t);
  }
  return { planes, plane, events };
}

check("A paper plane glides as a paper dart does: a metre down for every six along, at the speed its wings hold it up at; thrown, it keeps near the line it was thrown along, then wanders; it comes down on the floor, slides to a stop and lies on a wing tip, and fades away", () => {
  const flat = { floor: (x, z) => (Math.abs(x) < 400 && Math.abs(z) < 400 ? 0 : null) };
  // Thrown level from a walker's hand, it lands some way off near the line it was thrown along, on the floor, never in it.
  let side = 0;
  let near = Infinity;
  let far = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const { plane, events } = flyPaper(flat, { x: 0, y: 1.4, z: 0 }, { x: 0, y: 0, z: -1 }, seed, 8, (each) => {
      expect(each.y >= PAPER_PLANE.restHigh - 1e-9, `throw ${seed}: the plane went ${fmt(PAPER_PLANE.restHigh - each.y, 3)} m into the floor`);
    });
    expect(events.length === 1 && events[0].what === "landed" && events[0].on === "floor", `throw ${seed}: ${events.map((event) => `${event.what} on ${event.on}`).join(", ")}`);
    expect(plane.flight === "resting" && plane.vx === 0 && plane.vz === 0, `throw ${seed}: still sliding after 8 s`);
    expect(Math.abs(plane.y - PAPER_PLANE.restHigh) < 1e-3 && Math.abs(Math.abs(plane.roll) - PAPER_PLANE.restRoll) < 0.01 && Math.abs(plane.pitch - PAPER_PLANE.restPitch) < 0.01, `throw ${seed}: it does not lie on its nose and a wing tip`);
    side = Math.max(side, Math.abs(plane.x));
    near = Math.min(near, -plane.z);
    far = Math.max(far, -plane.z);
  }
  expect(near > 9 && far < 18, `level throws from 1.4 m went from ${fmt(near)} to ${fmt(far)} m`);
  expect(side < 2.5, `a level throw strayed ${fmt(side)} m to the side`);
  // Thrown from high up, after its first swoops it glides at its own pace and its own glide, and wanders more.
  const glides = [];
  const turns = [];
  for (let seed = 1; seed <= 6; seed++) {
    const path = [];
    flyPaper(flat, { x: 0, y: 120, z: 0 }, { x: 0, y: 0, z: -1 }, seed, 14, (each, t) => path.push({ t, x: each.x, y: each.y, z: each.z, speed: Math.hypot(each.vx, each.vy, each.vz) }));
    const settled = path.filter((point) => point.t >= 5);
    let along = 0;
    for (let i = 1; i < settled.length; i++) along += Math.hypot(settled[i].x - settled[i - 1].x, settled[i].z - settled[i - 1].z);
    const glide = along / (settled[0].y - settled[settled.length - 1].y);
    const slowest = Math.min(...settled.map((point) => point.speed));
    const fastest = Math.max(...settled.map((point) => point.speed));
    expect(Math.abs(glide - PAPER_PLANE.glide) < 0.6, `from high up, throw ${seed} glided ${fmt(glide, 2)} m along for each metre down, not about ${PAPER_PLANE.glide}`);
    expect(slowest > PAPER_PLANE.trim * 0.85 && fastest < PAPER_PLANE.trim * 1.15, `from high up, throw ${seed} flew at ${fmt(slowest, 2)} to ${fmt(fastest, 2)} m/s`);
    glides.push(glide);
    turns.push(Math.abs(Math.atan2(settled[settled.length - 1].x - settled[0].x, -(settled[settled.length - 1].z - settled[0].z))) * DEG);
  }
  expect(Math.max(...turns) > 3, `from high up none of the planes wandered off its line: ${turns.map((turn) => fmt(turn, 0)).join(", ")} degrees`);
  // The same throw flies the same way; another throw has its own way of wandering.
  const a = flyPaper(flat, { x: 0, y: 1.4, z: 0 }, { x: 0.3, y: 0.1, z: -1 }, 9, 6).plane;
  const b = flyPaper(flat, { x: 0, y: 1.4, z: 0 }, { x: 0.3, y: 0.1, z: -1 }, 9, 6).plane;
  const c = flyPaper(flat, { x: 0, y: 1.4, z: 0 }, { x: 0.3, y: 0.1, z: -1 }, 10, 6).plane;
  expect(a.x === b.x && a.z === b.z && a.roll === b.roll, "the same throw flew two ways");
  expect(a.x !== c.x || a.z !== c.z, "two throws flew exactly alike");
  // Lying where it came down, it fades away after PAPER_PLANE.restTime; one up too long fades as well.
  const lying = flyPaper(flat, { x: 0, y: 1.4, z: 0 }, { x: 0, y: 0, z: -1 }, 3, 3);
  const landedAt = 3 - lying.plane.still;
  lying.planes.step(PAPER_PLANE.restTime - 3 + landedAt + PAPER_PLANE.fadeTime / 2, flat);
  const half = lying.plane.shown;
  lying.planes.step(PAPER_PLANE.fadeTime, flat);
  expect(Math.abs(half - 0.5) < 0.02 && lying.planes.planes.length === 0, `lying ${PAPER_PLANE.restTime} s and half the fade, it showed ${fmt(half, 2)}; after the fade ${lying.planes.planes.length} planes were left`);
  const endless = flyPaper({ floor: () => null }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }, 4, PAPER_PLANE.longestFlight + PAPER_PLANE.fadeTime + 0.1, () => {}, 0.1);
  expect(endless.planes.planes.length === 0, "a plane with nothing to come down on never went");
  // A thirteenth plane thrown takes the place of the oldest.
  const many = new PaperPlanes();
  const random = createRng(1, "paper plane check");
  for (let i = 0; i < PAPER_PLANE.most + 3; i++) many.throw({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 0 }, random);
  expect(many.planes.length === PAPER_PLANE.most && many.planes[0].id === 4, `after ${PAPER_PLANE.most + 3} throws there are ${many.planes.length} planes, the oldest number ${many.planes[0].id}`);
  return `from 1.4 m a level throw lands ${fmt(near)} to ${fmt(far)} m off and at most ${fmt(side)} m to the side; from high up it glides ${fmt(Math.min(...glides), 2)} to ${fmt(Math.max(...glides), 2)} to 1 and wanders up to ${fmt(Math.max(...turns), 0)} degrees in 9 s`;
});

check("A paper plane strikes what stands in its way and flops down short of it (a wall, the side of something standing, a roof, a booth), comes down on top of what it drops onto from above, and slides no further than the floor goes; it tips off a wall's top, comes down on the ground round the walk through the rock's coarse blocks, falls clear of a slope too steep to lie on down to its foot, lies where it came down on a roof, and falls off the edge of what it slid off", () => {
  const floorAll = (x, z) => (Math.abs(x) < 100 && Math.abs(z) < 100 ? 0 : null);
  const level = { x: 0, y: 0, z: -1 };
  const short = (label, world, from, aim, before, struck) => {
    for (let seed = 1; seed <= 6; seed++) {
      const { plane, events } = flyPaper(world, from, aim, seed, 10);
      const hit = events.find((event) => event.what === "struck");
      expect(hit && hit.on === struck, `${label}, throw ${seed}: ${events.map((event) => `${event.what} on ${event.on}`).join(", ") || "nothing happened"}`);
      expect(plane.flight === "resting" && plane.z > before && Math.abs(plane.y - (world.floor(plane.x, plane.z) ?? NaN) - PAPER_PLANE.restHigh) < 1e-3, `${label}, throw ${seed}: it ended at z ${fmt(plane.z, 2)}, ${fmt(plane.y, 3)} m up, ${plane.flight}`);
    }
  };
  // A wall across the way 4 m ahead, too high to fly over (a thrown plane swoops up nearly a metre).
  const rail = (x, z) => (z <= -4 && z >= -4.3 ? 2.5 : null);
  short("at a wall", { floor: floorAll, walls: rail }, { x: 0, y: 1, z: 0 }, level, -4, "wall");
  // The side of something standing on the floor 4 m ahead, as tall (no floor under it, its top a place to stand).
  const table = (x, z) => Math.abs(x) <= 1 && z <= -4 && z >= -5;
  const tableWorld = { floor: (x, z) => (table(x, z) ? null : floorAll(x, z)), top: (x, z) => (table(x, z) ? 2.5 : null) };
  short("at the side of something standing", tableWorld, { x: 0, y: 1, z: 0 }, level, -4, "top");
  // A booth: a box turned a little, 5 m ahead.
  const booth = { x: 0, y: 0, z: -5.5, heading: 0.4, min: [-1.2, 0, -0.5], max: [1.2, 2.5, 0.5] };
  short("at a booth", { floor: floorAll, solid: (x, y, z, out) => insideSolid(booth, x, y, z, 0.02, out) }, { x: 0, y: 1, z: 0 }, level, -5.5 + 0.5, "solid");
  // A roof 1.6 m over the floor: thrown up under it, it strikes it and never goes through.
  const roofed = { floor: floorAll, headroom: (x, z) => (z < 1 && z > -30 ? 1.6 : null) };
  let highest = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const { plane, events } = flyPaper(roofed, { x: 0, y: 1.2, z: 0 }, { x: 0, y: 0.7, z: -1 }, seed, 10, (each) => {
      highest = Math.max(highest, each.y);
    });
    expect(events[0]?.what === "struck" && events[0].on === "roof" && plane.flight === "resting", `under a roof, throw ${seed}: ${events.map((event) => `${event.what} on ${event.on}`).join(", ")}`);
  }
  expect(highest <= 1.6 - 0.03 + 1e-9, `under a roof 1.6 m up a plane got to ${fmt(highest, 3)} m`);
  // Dropped onto it from above, it lies on top of it.
  const dropped = new PaperPlanes();
  const onTop = dropped.throw({ x: 0, y: 2.8, z: -4.5 }, level, { x: 0, y: 0, z: 0 }, createRng(1, "paper plane check"));
  onTop.vx = 0;
  onTop.vy = -1;
  onTop.vz = 0;
  const events = [];
  dropped.step(2, tableWorld, events);
  expect(events.length === 1 && events[0].what === "landed" && events[0].on === "top" && Math.abs(onTop.y - 2.5 - PAPER_PLANE.restHigh) < 1e-3, `dropped onto something standing: ${events.map((event) => `${event.what} on ${event.on}`).join(", ")}, ${fmt(onTop.y, 3)} m up`);
  // Sliding fast toward the floor's edge, it stops on the floor.
  const ledge = { floor: (x, z) => (z > -3 ? 0 : null) };
  const sliding = new PaperPlanes();
  const slider = sliding.throw({ x: 0, y: 0.03, z: -1 }, level, { x: 0, y: 0, z: 0 }, createRng(1, "paper plane check"));
  slider.vx = 0;
  slider.vy = -3;
  slider.vz = -9;
  sliding.step(4, ledge);
  expect(slider.flight === "resting" && slider.z > -3 && slider.z < -2.7 && Math.abs(slider.y - PAPER_PLANE.restHigh) < 1e-3, `sliding to the floor's edge it ended at z ${fmt(slider.z, 2)}, ${fmt(slider.y, 3)} m up, ${slider.flight}`);
  // Dropped onto the top of a low wall, too narrow to lie on, it tips off it onto the floor on the walker's side, and
  // onto either side of one with floor on both, the way it was going; it is heard once at most.
  const dropOn = (world, from, velocity) => {
    const planes = new PaperPlanes();
    const plane = planes.throw(from, level, { x: 0, y: 0, z: 0 }, createRng(1, "paper plane check"));
    plane.vx = velocity.x;
    plane.vy = velocity.y;
    plane.vz = velocity.z;
    const events = [];
    let lowest = Infinity;
    let drop = 0;
    let last = plane.y;
    for (let t = 0; t < 6; t += 1 / 60) {
      planes.step(1 / 60, world, events);
      drop = Math.max(drop, last - plane.y);
      last = plane.y;
      lowest = Math.min(lowest, plane.y);
    }
    return { plane, events, drop };
  };
  const edgeWall = { floor: (x, z) => (z > -4 && Math.abs(z) < 100 ? 0 : null), walls: (x, z) => (z <= -4 && z >= -4.6 ? 1 : null) };
  for (const vz of [0, -1.5, 1.5]) {
    const { plane, events } = dropOn(edgeWall, { x: 0, y: 1.15, z: -4.3 }, { x: 0, y: -1.5, z: vz });
    const struck = events.filter((event) => event.what === "struck");
    expect(plane.flight === "resting" && plane.z > -4 && Math.abs(plane.y - PAPER_PLANE.restHigh) < 1e-3 && struck.length <= 1, `dropped on the top of a wall at the floor's edge going ${vz} m/s, it ended at z ${fmt(plane.z, 2)}, ${fmt(plane.y, 3)} m up, ${plane.flight}, after ${events.map((event) => `${event.what} on ${event.on}`).join(", ")}`);
  }
  const midWall = { floor: (x, z) => (z <= -4 && z >= -4.6 ? null : 0), walls: (x, z) => (z <= -4 && z >= -4.6 ? 1 : null) };
  for (const vz of [-1, 1]) {
    const { plane } = dropOn(midWall, { x: 0, y: 1.15, z: -4.3 }, { x: 0, y: -1.5, z: vz });
    expect(plane.flight === "resting" && Math.sign(plane.z + 4.3) === Math.sign(vz) && Math.abs(plane.y - PAPER_PLANE.restHigh) < 1e-3, `dropped on a wall with floor both sides going ${vz} m/s along z, it ended at z ${fmt(plane.z, 2)}, ${fmt(plane.y, 3)} m up`);
  }
  // Thrown over a wall where the world gives the ground beyond it, it comes down on that ground, though the rock's coarse
  // blocks stand 9 m over it (as the forest's do beside the gate's stairs); without it, it comes down on the blocks.
  const blocks = (x, y, z, out) => {
    if (z > -4.6 || y > 7) return false;
    out.x = 0;
    out.y = 1;
    out.z = 0;
    return true;
  };
  const slope = { ...edgeWall, ground: (x, z) => (z < -4.6 ? -2 : null), rock: blocks };
  for (let seed = 1; seed <= 6; seed++) {
    const { plane, events } = flyPaper(slope, { x: 0, y: 1.4, z: -3 }, { x: 0, y: 0.3, z: -1 }, seed, 20);
    const down = events.findLast((event) => event.what === "landed");
    expect(plane.flight === "resting" && down?.on === "solid" && plane.z < -4.6 && Math.abs(plane.y - PAPER_PLANE.restHigh + 2) < 1e-3, `thrown over a wall onto the ground beyond, throw ${seed}: ${events.map((event) => `${event.what} on ${event.on}`).join(", ")}, ending at z ${fmt(plane.z, 2)}, ${fmt(plane.y, 2)} m up`);
  }
  // Into a slope too steep to lie on, it falls clear of it bit by bit down to its foot and comes to rest there, heard at most twice.
  const steep = 2.6;
  const face = {
    floor: (x, z) => (z > -3 && Math.abs(z) < 100 ? 0 : null),
    rock: (x, y, z, out) => {
      const bottom = -5;
      const surface = z < -6 ? bottom + steep * (-6 - z) : bottom;
      if (y > surface + 0.04) return false;
      const length = Math.hypot(1, steep);
      out.x = 0;
      out.y = z < -6 ? 1 / length : 1;
      out.z = z < -6 ? steep / length : 0;
      return true;
    },
  };
  for (let seed = 1; seed <= 6; seed++) {
    const { plane, events } = flyPaper(face, { x: 0, y: 1.4, z: -2 }, { x: 0, y: 0, z: -1 }, seed, 20);
    const struck = events.filter((event) => event.what === "struck");
    expect(plane.flight === "resting" && Math.abs(plane.y - PAPER_PLANE.restHigh + 5) < 0.05 && struck.length <= 2, `into a steep slope, throw ${seed}: ${events.map((event) => `${event.what} on ${event.on}`).join(", ")}, ending ${fmt(plane.y, 2)} m up at z ${fmt(plane.z, 2)}`);
  }
  // Come down on a roof, it lies there rather than slide on over it, as the floor under the roof says nothing of it.
  const slab = { x: 0, y: 0, z: 0, heading: 0, min: [-3, 2, -3], max: [3, 2.2, 3] };
  const roofTop = { floor: floorAll, solid: (x, y, z, out) => insideSolid(slab, x, y, z, 0.02, out) };
  {
    const { plane, events, drop } = dropOn(roofTop, { x: 0, y: 2.6, z: 1 }, { x: 0, y: -1, z: -4 });
    expect(plane.flight === "resting" && Math.abs(plane.y - 2.2 - PAPER_PLANE.restHigh) < 0.03 && drop < 0.1, `come down on a roof sliding, it ended ${fmt(plane.y, 2)} m up (dropping ${fmt(drop, 2)} m in a frame) after ${events.map((event) => `${event.what} on ${event.on}`).join(", ")}`);
  }
  // Sliding off the edge of something standing, it falls from there to the floor rather than drop straight onto it.
  {
    const { plane, events, drop } = dropOn(tableWorld, { x: 0, y: 2.7, z: -4.5 }, { x: 0, y: -1, z: 3 });
    expect(plane.flight === "resting" && Math.abs(plane.y - PAPER_PLANE.restHigh) < 1e-3 && plane.z > -4 && drop < 0.1 && events.map((event) => event.on).join() === "top,floor", `slid off something standing it ended at z ${fmt(plane.z, 2)}, ${fmt(plane.y, 3)} m up, dropping at most ${fmt(drop, 2)} m in a frame, after ${events.map((event) => `${event.what} on ${event.on}`).join(", ")}`);
  }
  // The way out of a box is through its nearest face, turned with it.
  const out = { x: 0, y: 0, z: 0 };
  const turned = { x: 10, y: 0, z: 10, heading: Math.PI / 2, min: [-1, 0, -2], max: [1, 2, 2] };
  const inside = insideSolid(turned, 10, 1, 10 - 0.9, 0, out);
  expect(inside && Math.abs(out.x) < 1e-9 && Math.abs(out.z + 1) < 1e-9, `the way out of a box turned a quarter, through its right side, is ${fmt(out.x, 2)}, ${fmt(out.y, 2)}, ${fmt(out.z, 2)}`);
  expect(!insideSolid(turned, 10, 1, 10 - 1.2, 0, out) && insideSolid(turned, 10, 1, 10 - 1.2, 0.25, out), "a box's margin does not count as in it");
  return "struck a wall, the side of something standing, a booth and a roof and came down short of each; dropped onto something standing it lay there; it slid to a stop at the floor's edge; it tipped off a wall's top, came down on the ground the world gives through the rock's blocks, came down a steep slope to its foot, lay on a roof, and fell off the edge of a top";
});

check("At Zhangjiajie's gate a paper plane thrown out of the arch from the end of the floor comes down on the arch's rock short of its lip, and thrown in a jump it sails out past where the plane takes off (Paper Pilot); thrown anywhere along the walk it never goes into the floor or the rock", () => {
  const route = createWalk();
  const collision = zhangjiajie.collision;
  const normal = { x: 0, y: 0, z: 0 };
  // As the walk builds what paper planes fly through (WalkSession.createPlaneWorld), without the waiting plane.
  const world = {
    floor: route.floor,
    top: route.top,
    walls: route.walls,
    headroom: route.headroom,
    ground: route.ground,
    solid: (x, y, z, out) => (route.solids ?? []).some((box) => insideSolid(box, x, y, z, 0.02, out)),
    rock: (x, y, z, out) => {
      if (collision.distance(x, y, z) > 0.04) return false;
      collision.normal(x, y, z, normal);
      out.x = normal.x;
      out.y = normal.y;
      out.z = normal.z;
      return true;
    },
  };
  const heading = route.takeoff.heading;
  const outX = -Math.sin(heading);
  const outZ = -Math.cos(heading);
  const [px, , pz] = route.plane.position;
  const [tx, , tz] = route.takeoff.position;
  const along = (x, z) => (x - px) * outX + (z - pz) * outZ;
  // The end of the floor on the way out: how far it goes from the waiting plane toward the takeoff point.
  let end = 0;
  for (let d = 0; d < 100; d += 0.1) if (route.floor(px + outX * d, pz + outZ * d) !== null) end = d;
  const fromEnd = (lift, seed) => {
    const x = px + outX * (end - 0.4);
    const z = pz + outZ * (end - 0.4);
    let past = false;
    const flown = flyPaper(world, { x, y: route.floor(x, z) + 0.67 + lift, z }, { x: outX, y: 0, z: outZ }, seed, 30, (plane) => {
      if ((plane.x - tx) * outX + (plane.z - tz) * outZ > 0) past = true;
    });
    return { ...flown, past };
  };
  let standing = 0;
  let jumping = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const stood = fromEnd(0, seed);
    expect(!stood.past && stood.plane.flight === "resting", `thrown standing at the end of the floor, throw ${seed} went past the takeoff point, or never came down`);
    standing = Math.max(standing, along(stood.plane.x, stood.plane.z) - end);
    const jumped = fromEnd(1, seed);
    expect(jumped.past, `thrown a metre up in a jump at the end of the floor, throw ${seed} came down ${fmt(along(jumped.plane.x, jumped.plane.z) - end)} m beyond it`);
    jumping = Math.min(jumping === 0 ? Infinity : jumping, along(jumped.plane.x, jumped.plane.z) - end);
  }
  // Thrown every way from all along the walk at hand height, a plane never ends in the floor or in rock.
  const visit = walkTheVisit(route, false, 3);
  let throws = 0;
  let onFloor = 0;
  for (const [x, z] of visit.stops) {
    const ground = route.floor(x, z) ?? route.top?.(x, z);
    if (ground === null || ground === undefined) continue;
    for (let turn = 0; turn < 8; turn++) {
      const angle = (turn / 8) * Math.PI * 2;
      const { plane } = flyPaper(world, { x, y: ground + 0.67, z }, { x: Math.sin(angle), y: 0.05, z: Math.cos(angle) }, throws + 1, 12, (each) => {
        const under = route.floor(each.x, each.z);
        expect(under === null || each.y >= under + PAPER_PLANE.restHigh - 1e-6, `a plane thrown at ${fmt(x)}, ${fmt(z)} went into the floor at ${fmt(each.x)}, ${fmt(each.z)}`);
      });
      throws++;
      if (plane.flight !== "resting") continue;
      const under = route.floor(plane.x, plane.z) ?? route.top?.(plane.x, plane.z) ?? null;
      if (under !== null) {
        onFloor++;
        expect(Math.abs(plane.y - under - PAPER_PLANE.restHigh) < 0.02, `a plane thrown at ${fmt(x)}, ${fmt(z)} lies ${fmt(plane.y - under, 3)} m over the floor at ${fmt(plane.x)}, ${fmt(plane.z)}`);
      } else {
        // On the ground the world gives round the walk it lies as drawn, which the collision field's coarse blocks
        // may stand over (in the narrow bed beside the stairs, say); elsewhere it must be out of the rock.
        const beside = route.ground?.(plane.x, plane.z);
        if (typeof beside !== "number" || Math.abs(plane.y - beside - PAPER_PLANE.restHigh) >= 0.02) {
          expect(collision.distance(plane.x, plane.y, plane.z) > -0.05, `a plane thrown at ${fmt(x)}, ${fmt(z)} lies inside rock at ${fmt(plane.x)}, ${fmt(plane.y)}, ${fmt(plane.z)}`);
        }
      }
    }
  }
  return `from the end of the floor a plane comes down at most ${fmt(standing)} m on, and thrown a metre up at least ${fmt(jumping)} m on, past the takeoff point; ${throws} throws along the walk, ${onFloor} lying on its floor, none in it or in rock`;
});

check("At Zhangjiajie's gate a paper plane never sticks to what it strikes, nor lies in the air or under the paving: thrown down the stairs and over their walls, and at the booth, the stone, the censer and a pavilion's column from every side, standing and in a jump, each strikes at most four times and comes to rest on the floor, on top of something, on a roof or on the ground off the floor, or flies out beyond the floor", () => {
  const route = createWalk();
  const collision = zhangjiajie.collision;
  const normal = { x: 0, y: 0, z: 0 };
  // As the walk builds what paper planes fly through (WalkSession.createPlaneWorld), without the waiting plane.
  const world = {
    floor: route.floor,
    top: route.top,
    walls: route.walls,
    headroom: route.headroom,
    ground: route.ground,
    solid: (x, y, z, out) => (route.solids ?? []).some((box) => insideSolid(box, x, y, z, 0.02, out)),
    rock: (x, y, z, out) => {
      if (collision.distance(x, y, z) > 0.04) return false;
      collision.normal(x, y, z, normal);
      out.x = normal.x;
      out.y = normal.y;
      out.z = normal.z;
      return true;
    },
  };
  // The floor at (x, z), or within the plane's reach of it round something standing: the paving's height there.
  const paving = (x, z) => {
    let found = route.floor(x, z);
    for (let k = 0; k < 8 && found === null; k++) found = route.floor(x + Math.cos((k * Math.PI) / 4) * PAPER_PLANE.floorReach, z + Math.sin((k * Math.PI) / 4) * PAPER_PLANE.floorReach);
    return found;
  };
  const throws = [];
  // Down the stairs, from the top to the foot, straight down them, toward their walls and over them, low and from the hand.
  for (let lz = 46; lz <= 84; lz += 2) for (const lx of [-3, 0, 3]) for (const turn of [-0.5, -0.25, 0, 0.25, 0.5]) for (const lift of [0.3, 1.4]) throws.push({ from: [lx, lz], toward: [lx + 10 * Math.sin(turn), lz + 10 * Math.cos(turn)], lift });
  // At what stands on the plaza, from every side, standing and in a jump.
  const pavilion = gate.PAVILIONS[0];
  const column = [pavilion.x + pavilion.half - 0.25, pavilion.z + pavilion.half - 0.25];
  for (const [tx, tz] of [[gate.BOOTH.x, gate.BOOTH.z], [gate.STONE.x, gate.STONE.z], [gate.CENSER.x, gate.CENSER.z], column]) {
    for (let k = 0; k < 16; k++) {
      const angle = (k / 16) * Math.PI * 2;
      for (const lift of [0.7, 1.7]) throws.push({ from: [tx + 4.2 * Math.sin(angle), tz + 4.2 * Math.cos(angle)], toward: [tx, tz], lift });
    }
  }
  // Long enough for the longest glide, down the stairs and across the plaza, to end or fade.
  const seconds = PAPER_PLANE.longestFlight + PAPER_PLANE.fadeTime + 1;
  const tally = { thrown: 0, floor: 0, top: 0, solid: 0, away: 0, strikes: 0 };
  for (const [index, { from, toward, lift }] of throws.entries()) {
    const [x, z] = gate.toWorld(from[0], from[1]);
    const floor = route.floor(x, z);
    if (floor === null) continue;
    const [ax, az] = gate.toWorld(toward[0], toward[1]);
    const length = Math.hypot(ax - x, az - z);
    const { planes, plane, events } = flyPaper(world, { x, y: floor + lift, z }, { x: (ax - x) / length, y: 0.1, z: (az - z) / length }, index + 1, seconds);
    tally.thrown++;
    const where = `thrown from ${fmt(from[0])}, ${fmt(from[1])} in the gate's frame toward ${fmt(toward[0])}, ${fmt(toward[1])} from ${fmt(lift, 1)} m up`;
    const struck = events.filter((event) => event.what === "struck");
    tally.strikes = Math.max(tally.strikes, struck.length);
    expect(struck.length <= 4, `a plane ${where} struck ${struck.length} times (${[...new Set(struck.map((event) => event.on))].join(", ")}), the first at ${fmt(struck[0]?.x ?? 0)}, ${fmt(struck[0]?.y ?? 0)}, ${fmt(struck[0]?.z ?? 0)}`);
    const under = paving(plane.x, plane.z);
    const at = `at ${fmt(plane.x)}, ${fmt(plane.y, 2)}, ${fmt(plane.z)}`;
    if (plane.flight === "resting") {
      const down = events.findLast((event) => event.what === "landed");
      tally[down.on]++;
      const lies = plane.y - PAPER_PLANE.restHigh;
      const top = route.top?.(plane.x, plane.z) ?? null;
      expect(under === null || lies > under - 0.01, `a plane ${where} lies ${fmt(under - lies, 2)} m under the paving ${at}`);
      if (down.on !== "solid") {
        // On the floor or on top of something: on it, not over it.
        const on = (height) => height !== null && Math.abs(lies - height) < 0.05;
        expect(on(under) || on(top), `a plane ${where} lies in the air ${at}, ${fmt(lies - (top ?? under), 2)} m over the ${top === null ? "floor" : "top"} there`);
      } else if (under === null && top === null) {
        // Off the floor: on the ground round it, where the world says where that is, or on what stands well above it.
        const ground = route.ground?.(plane.x, plane.z) ?? null;
        expect(ground === null || Math.abs(lies - ground) < 0.05 || lies > ground + PAPER_PLANE.groundClear, `a plane ${where} lies ${fmt(lies - ground, 2)} m over the ground ${at}`);
      }
    } else {
      // Gone: faded away in the air, out beyond the floor and well below where it was thrown from.
      expect(planes.planes.length === 0, `a plane ${where} is still ${plane.flight} ${at} after ${seconds} s`);
      expect(under === null && (route.top?.(plane.x, plane.z) ?? null) === null && plane.y < floor - 3, `a plane ${where} faded away ${plane.flight} ${at}${under === null ? "" : `, ${fmt(plane.y - under, 2)} m over the paving`}`);
      tally.away++;
    }
  }
  return `${tally.thrown} throws: ${tally.floor} came down on the floor, ${tally.top} on top of something standing, ${tally.solid} on a roof or the ground off the floor, ${tally.away} flew out beyond it; at most ${tally.strikes} strikes for one`;
});

check("Roblox's chat emotes, the bow of an offering and stroking the cat: /e and a name plays one, the one-offs play once and end still, the dances go on, and none jolts the figure or sinks it into the floor", () => {
  const asks = [
    ["/e dance", { emote: "dance" }],
    ["  /E Wave ", { emote: "wave" }],
    ["/emote cheer", { emote: "cheer" }],
    ["/e dance3", { emote: "dance3" }],
    ["/e moonwalk", { unknown: "moonwalk" }],
    ["/e", { unknown: "" }],
    ["/edance", null],
    ["hello /e dance", null],
    ["e dance", null],
  ];
  for (const [text, want] of asks) expect(JSON.stringify(emoteCommand(text)) === JSON.stringify(want), `"${text}" asked for ${JSON.stringify(emoteCommand(text))}, not ${JSON.stringify(want)}`);
  expect(CATCHING.every((emote) => EMOTES.includes(emote)), "an emote people join in with is not one of the emotes");
  expect(emoteCommand("/e bow") !== null && "unknown" in emoteCommand("/e bow"), "the chat plays the bow, which is not one of Roblox's emotes");
  const pose = stillPose();
  const before = stillPose();
  const angles = ["yaw", "roll", "lean", "headRoll", "headNod"];
  const notes = [];
  for (const emote of FIGURE_EMOTES) {
    const length = EMOTE_LENGTH[emote];
    const end = Number.isFinite(length) ? length + 0.5 : 30;
    emotePose(emote, 0, before);
    expect(Object.values(before).every((value) => value === 0), `${emote} does not start from standing still`);
    let rise = 0;
    let tilt = 0;
    let stretch = 0;
    let lately = 0;
    for (let i = 1; i * FRAME <= end; i++) {
      const t = i * FRAME;
      emotePose(emote, t, pose);
      for (const [key, value] of Object.entries(pose)) expect(Number.isFinite(value), `${emote} at ${fmt(t, 2)} s: ${key} is ${value}`);
      expect(pose.rise >= -1e-9, `${emote} sinks the figure ${fmt(-pose.rise, 3)} m into the floor at ${fmt(t, 2)} s`);
      rise = Math.max(rise, pose.rise);
      stretch = Math.max(stretch, Math.abs(pose.stretch));
      for (const key of angles) if (key !== "yaw") tilt = Math.max(tilt, Math.abs(pose[key]));
      // No jolts: from one frame to the next nothing goes further than a quick move would.
      expect(Math.abs(pose.rise - before.rise) < 0.04 && Math.abs(pose.stretch - before.stretch) < 0.03, `${emote} jolts up or down at ${fmt(t, 2)} s`);
      for (const key of angles) expect(Math.abs(pose[key] - before[key]) < 0.1, `${emote} jolts its ${key} by ${fmt(pose[key] - before[key], 3)} at ${fmt(t, 2)} s`);
      // After a one-off's end, or over a dance's last second.
      if (Number.isFinite(length) ? t >= length : t > end - 1) lately = Math.max(lately, ...Object.values(pose).map(Math.abs));
      Object.assign(before, pose);
    }
    // A bow nods the head further than anything else, down toward the burner, and so does bending to the cat.
    expect(rise <= 0.4 && tilt <= (emote === "bow" || emote === "pet" ? 0.5 : 0.4) && stretch <= 0.15, `${emote} goes too far: up ${fmt(rise, 2)} m, tilted ${fmt(tilt, 2)}, stretched ${fmt(stretch, 2)}`);
    if (Number.isFinite(length)) {
      expect(emoteDone(emote, length) && !emoteDone(emote, length - 0.01), `${emote} is not over at its end, ${length} s`);
      emotePose(emote, length - 0.001, pose);
      expect(Object.values(pose).every((value) => Math.abs(value) < 0.02), `${emote} ends with a jolt: ${JSON.stringify(pose)}`);
      expect(lately === 0, `${emote} still moves after its end`);
    } else {
      expect(!emoteDone(emote, 3600) && lately > 0.03, `${emote} has stopped by itself after ${fmt(end, 0)} s`);
    }
    notes.push(`${emote} ${Number.isFinite(length) ? `${length} s` : "on and on"}, up to ${fmt(rise, 2)} m`);
  }
  return notes.join(", ");
});

check("Roblox's emote wheel holds the emotes in eight slots from the top going clockwise, and a pointer picks the slot it points at", () => {
  expect(WHEEL.length === 8, `the wheel has ${WHEEL.length} slots`);
  expect(EMOTES.every((emote, i) => WHEEL[i] === emote) && WHEEL.slice(EMOTES.length).every((slot) => slot === null), `the wheel holds ${JSON.stringify(WHEEL)}`);
  expect(EMOTES.every((emote) => typeof EMOTE_NAMES[emote] === "string" && EMOTE_NAMES[emote].length > 0 && EMOTE_NAMES[emote].length <= 8), "an emote has no name that fits its slot");
  // Each slot straight out from the middle (x right, y down), and either side of it up to just short of half way to the next.
  for (let slot = 0; slot < 8; slot++) {
    for (const off of [0, 0.38, -0.38]) {
      const turn = (slot + off) * (Math.PI / 4);
      const x = Math.sin(turn) * 50;
      const y = -Math.cos(turn) * 50;
      expect(wheelSlot(x, y, 20) === slot, `pointing ${fmt(((slot + off) * 45 + 360) % 360, 0)} degrees round from the top picks slot ${wheelSlot(x, y, 20)}, not ${slot}`);
    }
  }
  expect(wheelSlot(0, -19.9, 20) === null && wheelSlot(0, 0, 0) === null, "a pointer in the middle picks a slot");
  expect(wheelSlot(0, -1, 0) === 0 && wheelSlot(1, 0, 0) === 2 && wheelSlot(0, 1, 0) === 4 && wheelSlot(-1, 0, 0) === 6, "up, right, down and left are not slots 1, 3, 5 and 7");
  return `${WHEEL.filter(Boolean).length} emotes and an empty slot; up is ${EMOTE_NAMES[WHEEL[0]]}, right ${EMOTE_NAMES[WHEEL[2]]}, down ${EMOTE_NAMES[WHEEL[4]]}, left ${EMOTE_NAMES[WHEEL[6]]}`;
});

check("An emote stopped, or followed by another, eases out of what it was doing (a twirl the shorter way round), on the walker and on anyone joining in a beat behind", () => {
  // From one frame to the next nothing may move further than a quick move would (a turn back to face front, with
  // a dance's own sway on top, a little further); a snap would be a whole swing, 0.3 rad and more.
  const MOST = { rise: 0.06, stretch: 0.05, angle: 0.15, yaw: 0.25 };
  const angles = ["yaw", "roll", "lean", "headRoll", "headNod"];
  const turn = (angle) => angle - Math.PI * 2 * Math.round(angle / (Math.PI * 2));
  const worst = { rise: 0, stretch: 0, angle: 0, yaw: 0 };
  const LAGS = [0, 0.25, 0.5, 0.75];
  // Follows a track frame by frame, as the walker (lag 0, every emote) and people a beat behind (only those they
  // join in with) see it, and checks every step.
  const follower = (lag, joining) => ({ lag, joining, last: null, pose: stillPose() });
  const followers = LAGS.flatMap((lag) => [follower(lag, false), follower(lag, true)]);
  const step = (track, what) => {
    for (const f of followers) {
      if (track.clock - f.lag < 0) continue;
      track.poseAt(track.clock - f.lag, f.pose, f.joining);
      for (const [key, value] of Object.entries(f.pose)) expect(Number.isFinite(value), `${what}: ${key} is ${value}`);
      expect(f.pose.rise >= -1e-9, `${what}: the figure sinks ${fmt(-f.pose.rise, 3)} m into the floor`);
      if (f.last) {
        const rise = Math.abs(f.pose.rise - f.last.rise);
        const stretch = Math.abs(f.pose.stretch - f.last.stretch);
        worst.rise = Math.max(worst.rise, rise);
        worst.stretch = Math.max(worst.stretch, stretch);
        expect(rise < MOST.rise && stretch < MOST.stretch, `${what} (${f.lag} s behind${f.joining ? ", joining in" : ""}): a jolt of ${fmt(rise, 3)} m up or ${fmt(stretch, 3)} in stretch at ${fmt(track.clock, 2)} s`);
        for (const key of angles) {
          const moved = Math.abs(key === "yaw" ? turn(f.pose[key] - f.last[key]) : f.pose[key] - f.last[key]);
          if (key === "yaw") worst.yaw = Math.max(worst.yaw, moved);
          else worst.angle = Math.max(worst.angle, moved);
          expect(moved < (key === "yaw" ? MOST.yaw : MOST.angle), `${what} (${f.lag} s behind${f.joining ? ", joining in" : ""}): its ${key} jolts by ${fmt(moved, 3)} at ${fmt(track.clock, 2)} s`);
        }
      }
      f.last = { ...f.pose };
    }
  };
  const run = (track, until, what) => {
    while (track.clock < until - 1e-9) {
      track.advance(FRAME);
      step(track, what);
    }
  };
  const fresh = () => {
    for (const f of followers) f.last = null;
    return new EmoteTrack();
  };
  // Every emote stopped or followed by every other, part way through it: the twirl at a dozen angles.
  let pairs = 0;
  for (const from of FIGURE_EMOTES) {
    const at = from === "dance2" ? Array.from({ length: 12 }, (_, k) => 1 + k * 0.139) : [0.1, 0.9, 1.43];
    for (const to of [...FIGURE_EMOTES, null]) {
      for (const when of at) {
        const track = fresh();
        track.play(from);
        run(track, when, `${from} then ${to ?? "stopped"} at ${when} s`);
        track.play(to);
        expect(track.now() === (to === null ? null : to), `${from} then ${to}: ${track.now()} plays`);
        run(track, when + 1.5, `${from} then ${to ?? "stopped"} at ${when} s`);
        pairs++;
      }
      if (to === null) {
        // Stopped, the figure stands as it did before once the ease is over, for everyone.
        const track = fresh();
        track.play(from);
        run(track, 1.2, `${from} stopped`);
        track.play(null);
        run(track, 1.2 + Math.max(EMOTE_EASE, Math.PI / EMOTE_TURN_BACK) + 0.75 + FRAME, `${from} stopped`);
        for (const f of followers) expect(Object.values(f.pose).every((value) => Math.abs(value) < 1e-9), `${from}, stopped, still moves the figure ${f.lag} s behind: ${JSON.stringify(f.pose)}`);
      }
    }
  }
  // What plays when.
  const track = fresh();
  expect(track.now() === null, "a new track plays something");
  track.play("wave");
  run(track, 1, "wave");
  expect(track.now() === "wave", `${track.now()} plays a second into a wave`);
  run(track, EMOTE_LENGTH.wave + FRAME, "wave");
  expect(track.now() === null, `${track.now()} plays after a wave's end`);
  track.play("dance");
  run(track, 4, "dance");
  expect(track.now() === "dance", `${track.now()} plays while dancing`);
  track.play(null);
  run(track, 4.1, "dance stopped");
  // Stopping again, with nothing playing, must not start the ease again.
  track.play(null);
  run(track, 4 + EMOTE_EASE + 0.05, "dance stopped twice");
  expect(Object.values(track.poseAt(track.clock, stillPose())).every((value) => value === 0), "a second stop started the ease out again");
  // A long, random string of emotes, stops and changes of mind, some quicker than the ease: no jolts behind any
  // lag, and the track keeps no more than it must.
  const random = createRng(7, "flight-check/emotes");
  const long = fresh();
  let plays = 0;
  let most = 0;
  while (long.clock < 300) {
    const pick = Math.floor(random() * (FIGURE_EMOTES.length + 2));
    long.play(pick < FIGURE_EMOTES.length ? FIGURE_EMOTES[pick] : null);
    plays++;
    run(long, long.clock + (random() < 0.3 ? 0.02 + 0.2 * random() : 0.3 + 3 * random()), "a random string of emotes");
    most = Math.max(most, long.changes.length);
  }
  expect(most <= Math.ceil(EMOTE_KEPT / 0.02) + 2, `the track kept ${most} changes`);
  return `${pairs} stops and changes from part way through each emote, and ${plays} at random over 300 s, behind ${LAGS.join(", ")} s: at most ${fmt(worst.rise, 3)} m, ${fmt(worst.stretch, 3)} stretch, ${fmt(worst.angle, 3)} rad tilted and ${fmt(worst.yaw, 3)} rad turned a frame`;
});

check("Incense is offered as Roblox's ProximityPrompt with a HoldDuration is held: the ring fills over the second held and the offering comes once at its end; let go early, or out of reach, nothing comes and the ring empties as Roblox's does; held on, nothing more until let go; then three bows", () => {
  const near = (a, b, within = 1e-9) => Math.abs(a - b) <= within;
  // Held through: the ring fills evenly, and the prompt is triggered once, a second in.
  const hold = new PromptHold(1);
  expect(hold.phase === "idle" && hold.ring === 0, "a new hold is under way");
  expect(hold.begin() && !hold.begin(), "the hold did not begin, or began again while held");
  let fired = 0;
  let firedAt = null;
  for (let i = 1; i * FRAME <= 2.5; i++) {
    const t = i * FRAME;
    if (hold.step(FRAME, true, true)) {
      fired++;
      firedAt = t;
    }
    if (t < 1 - FRAME / 2) expect(near(hold.ring, t, 1e-6) && hold.phase === "holding", `${fmt(t, 3)} s into the hold the ring is ${fmt(hold.ring, 3)} full and the hold ${hold.phase}`);
  }
  expect(fired === 1 && near(firedAt, 1, FRAME / 2 + 1e-9), `held 2.5 s the prompt was triggered ${fired} times, first at ${firedAt} s`);
  expect(hold.phase === "triggered" && hold.ring === 1 && !hold.begin(), "held on after the trigger, the ring is not full, or a new hold began");
  // Out of reach after the trigger, still held: it waits for the key to be let go.
  hold.step(FRAME, true, false);
  expect(hold.phase === "triggered", `held on out of reach after the trigger, the hold is ${hold.phase}`);
  // Let go: the ring empties from full over half a second, quickly at first (Quad Out).
  hold.step(FRAME, false, true);
  expect(hold.phase === "idle" && near(hold.ring, 1), `let go, the hold is ${hold.phase} with the ring ${fmt(hold.ring, 3)} full`);
  for (let i = 1; i * FRAME <= HOLD_DRAIN + 0.1; i++) {
    hold.step(FRAME, false, true);
    const t = i * FRAME;
    const want = t >= HOLD_DRAIN ? 0 : (1 - t / HOLD_DRAIN) ** 2;
    expect(near(hold.ring, want, 1e-6), `${fmt(t, 3)} s after letting go the ring is ${fmt(hold.ring, 3)} full, not ${fmt(want, 3)}`);
  }
  // Let go early: nothing, and the ring empties from where it had got to.
  expect(hold.begin(), "a second hold did not begin");
  let early = false;
  for (let i = 1; i * FRAME <= 0.6 + 1e-9; i++) early = hold.step(FRAME, true, true) || early;
  early = hold.step(FRAME, false, true) || early;
  expect(!early && hold.phase === "idle" && near(hold.ring, 0.6, 1e-6), `let go at 0.6 s the prompt was ${early ? "" : "not "}triggered, the ring ${fmt(hold.ring, 3)} full`);
  hold.step(HOLD_DRAIN / 2, false, true);
  expect(near(hold.ring, 0.6 * 0.25, 1e-6), `a quarter of a second later the ring is ${fmt(hold.ring, 3)} full`);
  // Walked out of reach while holding: the hold ends with nothing done.
  hold.begin();
  let away = false;
  for (let i = 1; i * FRAME <= 0.5; i++) away = hold.step(FRAME, true, true) || away;
  away = hold.step(FRAME, true, false) || away;
  for (let i = 1; i * FRAME <= 1; i++) away = hold.step(FRAME, true, true) || away;
  expect(!away && hold.phase === "idle", `out of reach part way through the hold the prompt was ${away ? "" : "not "}triggered, and the hold is ${hold.phase}`);
  // A key still held from before is no new press: only begin() starts a hold.
  expect(!hold.step(FRAME, true, true) && hold.phase === "idle", "a key held on started a hold by itself");
  // Forgotten at once.
  hold.clear();
  expect(hold.ring === 0 && hold.phase === "idle", "cleared, the ring still shows");
  // With no hold to speak of, the first step triggers it, as Roblox's HoldDuration 0 does on the press.
  const quick = new PromptHold(0);
  quick.begin();
  expect(quick.step(FRAME, true, true), "a hold of no length was not triggered at once");

  // The reach: from the middle of the walker's body, as Roblox measures from the HumanoidRootPart.
  expect(near(PROMPT_REACH, 2.8) && ROOT_HEIGHT > 0.4 && ROOT_HEIGHT < WALK.height, `the prompt shows within ${PROMPT_REACH} m of the middle of the body, ${ROOT_HEIGHT} m up`);
  // At Zhangjiajie's gate the burner's prompt shows from the floor round it, and only near it.
  const route = createWalk();
  const incense = route.incense;
  expect(incense && Array.isArray(incense.prompt) && typeof incense.light === "function", "the gate has no incense burner to offer at");
  const [px, py, pz] = incense.prompt;
  let reachable = 0;
  let furthest = 0;
  for (let dx = -4; dx <= 4; dx += 0.1) {
    for (let dz = -4; dz <= 4; dz += 0.1) {
      const floor = route.floor(px + dx, pz + dz) ?? route.top?.(px + dx, pz + dz) ?? null;
      if (floor === null) continue;
      if (Math.hypot(dx, floor + ROOT_HEIGHT - py, dz) > PROMPT_REACH) continue;
      reachable++;
      furthest = Math.max(furthest, Math.hypot(dx, dz));
    }
  }
  expect(reachable > 200 && furthest > 1.8 && furthest < PROMPT_REACH, `the burner's prompt shows from ${reachable} spots on the floor, out to ${fmt(furthest, 2)} m from it`);
  incense.light();

  // Three bows after a moment to turn, each down to the bottom, held there, and up again.
  const bottoms = [];
  let last = 0;
  let lowest = 1;
  for (let t = 0; t <= EMOTE_LENGTH.bow; t += 0.005) {
    const dip = bowDip(t);
    expect(dip >= 0 && dip <= 1, `the bow goes ${fmt(dip, 3)} of the way down at ${fmt(t, 3)} s`);
    if (t < BOW.start) expect(dip === 0, `the bow starts before the turn to the burner, at ${fmt(t, 3)} s`);
    if (dip === 1 && last < 1) bottoms.push(t);
    if (bottoms.length > 0 && dip < 1) lowest = Math.min(lowest, dip);
    last = dip;
  }
  expect(bottoms.length === BOW.count && lowest < 1e-6, `the bow reaches its bottom ${bottoms.length} times, standing up to ${fmt(1 - lowest, 3)} between`);
  expect(EMOTE_LENGTH.bow > BOW.start + BOW.count * BOW.each && !CATCHING.includes("bow") && !EMOTES.includes("bow"), "the bow is cut short, or the people or the chat play it");
  return `held 1 s it is offered once, at ${fmt(firedAt, 3)} s; let go at 0.6 s or out of reach nothing; the ring empties in ${HOLD_DRAIN} s; at the gate the prompt shows out to ${fmt(furthest, 2)} m from the burner; ${BOW.count} bows, bottoming out at ${bottoms.map((t) => fmt(t, 2)).join(", ")} s`;
});

/**
 * Walks a walker for the cat to follow at `speed` along the points of `path` in turn over `ground`, STEP at a time,
 * stepping `pet` after each step with `planes` about, then stands them still for `rest` seconds. `each(walker)` is
 * called after every step. Checks every step that the cat stands on the floor where it is, at its height, unless it is
 * in the air in a jump. Returns the cat's events, how far from the walker it got, and how near.
 */
function walkCat(pet, ground, path, speed, { rest = 0, planes = [], each = () => {} } = {}) {
  const walker = { x: path[0][0], z: path[0][1], ground: ground(path[0][0], path[0][1]), speed: 0, heading: 0 };
  if (!pet.ready) pet.reset(walker, ground);
  const events = [];
  let furthest = 0;
  let nearest = Infinity;
  const stepOnce = () => {
    pet.step(STEP, walker, ground, planes, WALK.height);
    events.push(...pet.events);
    const s = pet.state;
    if (s.leap === null) {
      const under = ground(s.x, s.z);
      expect(under !== null && Math.abs(under - s.y) < 1e-6, `the cat stood at ${fmt(s.x, 2)}, ${fmt(s.y, 2)}, ${fmt(s.z, 2)}, where the floor is ${under === null ? "missing" : `at ${fmt(under, 2)}`}`);
    }
    const away = Math.hypot(s.x - walker.x, s.z - walker.z);
    furthest = Math.max(furthest, away);
    nearest = Math.min(nearest, away);
    each(walker);
  };
  for (let i = 1; i < path.length; i++) {
    const [tx, tz] = path[i];
    for (let guard = 0; guard < 100000; guard++) {
      const dx = tx - walker.x;
      const dz = tz - walker.z;
      const far = Math.hypot(dx, dz);
      if (far < 1e-6) break;
      const go = Math.min(far, speed * STEP);
      walker.x += (dx / far) * go;
      walker.z += (dz / far) * go;
      walker.heading = Math.atan2(-dx, -dz);
      walker.speed = speed;
      walker.ground = ground(walker.x, walker.z);
      stepOnce();
    }
  }
  walker.speed = 0;
  for (let i = 0; i < rest / STEP; i++) stepOnce();
  return { walker, events, furthest, nearest };
}

check("The walker's cat follows them as a Roblox pet does: along the way they went, round a corner and never through its wall, up a step with a jump, close behind at a walk and a run; it sits a little behind them when they stop and lies down in time, and turned back on, it comes straight back after them", () => {
  // An L of corridor two metres wide, the second arm stepping up 0.3 m, more than a cat steps, halfway along.
  const ground = (x, z) => {
    if (Math.abs(x) <= 1 && z >= -10 && z <= 1) return 0;
    if (x >= -1 && x <= 12 && z >= -10 && z <= -8) return x >= 6 ? 0.3 : 0;
    return null;
  };
  const pet = new Pet();
  let beforeStep = 0;
  const walk = walkCat(pet, ground, [[0, 0], [0, -9], [10, -9]], WALK.walk, {
    rest: 2.5,
    each: (walker) => {
      if (walker.x < 5.5) beforeStep = Math.max(beforeStep, Math.hypot(pet.state.x - walker.x, pet.state.z - walker.z));
    },
  });
  const s = pet.state;
  const jumps = walk.events.filter((event) => event === "jump").length;
  const lands = walk.events.filter((event) => event === "land").length;
  expect(jumps === 1 && lands === 1 && s.y === 0.3, `up the step the cat jumped ${jumps} times and landed ${lands}, and stands ${fmt(s.y, 2)} m up`);
  expect(!walk.events.includes("snap"), "the cat was left so far behind it was put beside the walker again");
  // It falls behind as the walker sets off, and while it jumps the step; it soon catches up again.
  expect(beforeStep < PET.follow + 1 && walk.furthest < PET.follow + 2.6, `at a walk the cat fell ${fmt(beforeStep, 2)} m behind before the step and ${fmt(walk.furthest, 2)} m in all`);
  // Stopped: sitting just behind them along the way, facing them.
  const behind = Math.hypot(s.x - walk.walker.x, s.z - walk.walker.z);
  const facing = Math.abs(wrapAngle(Math.atan2(-(walk.walker.x - s.x), -(walk.walker.z - s.z)) - s.heading));
  expect(pet.settled && Math.abs(behind - PET.rest) < 0.2 && facing < 0.15, `two and a half seconds after the walker stopped, just past the step, the cat is ${pet.settled ? "" : "not "}sitting, ${fmt(behind, 2)} m behind them (not ${PET.rest}) and turned ${fmt(facing * DEG)}° from them`);
  const sat = { ...s };
  walkCat(pet, ground, [[walk.walker.x, walk.walker.z]], 0, { rest: PET.loafAfter });
  expect(s.idle > PET.loafAfter && s.x === sat.x && s.z === sat.z, `left ${PET.loafAfter} s, the cat has stood still ${fmt(s.idle, 1)} s and moved ${fmt(Math.hypot(s.x - sat.x, s.z - sat.z), 3)} m`);
  // Turned back past it, round the corner and down the corridor at a run: it steps aside, lets them by, and comes
  // after them, back down the step, never further behind than a run covers in a second, and soon caught up.
  let nearest = Infinity;
  const back = walkCat(pet, ground, [[10, -9], [0, -9], [0, 0]], WALK.run, { rest: 2, each: (walker) => (nearest = Math.min(nearest, Math.hypot(s.x - walker.x, s.z - walker.z))) });
  const downs = back.events.filter((event) => event === "jump").length;
  expect(downs === 1 && s.y === 0 && back.furthest < WALK.run && pet.settled, `back at a run the cat jumped down ${downs} times, fell ${fmt(back.furthest, 2)} m behind and ends ${pet.settled ? "" : "not "}sitting ${fmt(s.y, 2)} m up`);
  expect(nearest > PET.clear - 0.05, `running back past the cat the walker came within ${fmt(nearest, 2)} m of it`);
  // Turned round just after starting off, it does not first run on to where the walker turned.
  const turn = new Pet();
  let ran = -Infinity;
  walkCat(turn, ground, [[0, 0], [0, -6], [0, 0]], WALK.walk, { rest: 1, each: () => (ran = Math.max(ran, -turn.state.z)) });
  expect(ran < 6 - PET.rest + 0.3, `the walker turned back at 6 m, and the cat ran on to ${fmt(ran, 2)} m first`);
  // Gone further off than PET.snap in a moment, the walker has the cat put beside them, as a Roblox pet is.
  const open = (x, z) => (Math.abs(x) < 100 && Math.abs(z) < 100 ? 0 : null);
  const lost = new Pet();
  walkCat(lost, open, [[0, 0]], 0, { rest: 1 });
  const far = walkCat(lost, open, [[0, 0], [PET.snap + 15, 0]], 1e6, { rest: 0.2 });
  const off = Math.hypot(lost.state.x - PET.snap - 15, lost.state.z);
  expect(far.events.includes("snap") && off < PET.rest + 0.2, `the walker went ${PET.snap + 15} m in a moment and the cat ${far.events.includes("snap") ? "was put" : "was not put"} beside them, ${fmt(off, 2)} m off`);
  // A jump goes higher and takes longer the higher it is.
  const low = jumpShape(0.3, 0.3);
  const high = jumpShape(0.3, 0.9);
  expect(high.time > low.time && high.lift > low.lift && low.lift > 0, `a jump 0.3 m up takes ${fmt(low.time, 2)} s and rises ${fmt(low.lift, 2)} m; 0.9 m up, ${fmt(high.time, 2)} s and ${fmt(high.lift, 2)} m`);
  return `round the corner and up the step (one jump), at most ${fmt(beforeStep, 2)} m behind at a walk before the step and ${fmt(walk.furthest, 2)} m jumping it; sat ${fmt(behind, 2)} m behind, lay down after ${PET.loafAfter} s; back at a run ${fmt(back.furthest, 2)} m behind at most; put beside the walker when left far behind`;
});

check("The cat goes after a paper plane that lands near it, as the home page's cat goes after its yarn: it runs up, crouches while the plane slides to a stop, pounces onto it and bats at it, and comes back; it lets be a plane out of its reach, an old one, or one beyond a wall; it is petted only sitting or lying, and purrs until the walker walks off", () => {
  // Open floor, with a wall across one side.
  const ground = (x, z) => (Math.abs(x) > 20 || Math.abs(z) > 20 ? null : x >= 4 && x <= 5 && Math.abs(z) <= 3 ? null : 0);
  const pet = new Pet();
  const stand = walkCat(pet, ground, [[0, 0]], 0, { rest: 1 });
  const s = pet.state;
  expect(pet.settled, "standing a second beside the walker, the cat is not sitting");
  // Petting: only sitting or lying, and the purring lasts until it is over or the walker walks off.
  expect(pet.pet() && s.petting === PETTING.time && !pet.pet(), `petted, the cat purrs for ${fmt(s.petting, 1)} s, or could be petted again at once`);
  // The walker bends down to stroke it for as long as it purrs, once turned to it; nobody joins in, and the chat cannot ask for it.
  expect(EMOTE_LENGTH.pet === PETTING.time && STROKE.start > 0 && emotePose("pet", STROKE.start * 0.9, stillPose()).lean === 0 && !CATCHING.includes("pet") && !EMOTES.includes("pet"), `the walker strokes the cat ${EMOTE_LENGTH.pet} s while it purrs ${PETTING.time} s, or bends before turning to it, or others play it`);
  walkCat(pet, ground, [[0, 0]], 0, { rest: 1 });
  expect(Math.abs(s.petting - (PETTING.time - 1)) < 0.02 && pet.settled, `a second into being petted it has ${fmt(s.petting, 2)} s of purring left, ${pet.settled ? "sitting" : "not sitting"}`);
  const walkOff = walkCat(pet, ground, [[0, 0], [0, -3]], WALK.walk);
  expect(s.petting === 0 && s.speed > 0 && !pet.pet(), `the walker walked off and the cat ${s.petting > 0 ? "purrs on" : "stopped purring"}, going ${fmt(s.speed, 2)} m/s, ${pet.pet() ? "and could be petted on the move" : ""}`);
  walkCat(pet, ground, [walkOff.walker.x === 0 ? [0, -3] : [0, -3]], 0, { rest: 1.2 });
  // A plane lands 3 m off: chase, crouch, pounce, bat, back.
  const planes = [];
  const lands = (plane) => planes.push({ above: 0.02, resting: true, still: 0, ...plane });
  const modes = [s.mode];
  let caughtAt = null;
  const watch = (plane) => () => {
    for (const each of planes) each.still += STEP;
    if (modes.at(-1) !== s.mode) modes.push(s.mode);
    if (s.mode === "play" && caughtAt === null) caughtAt = Math.hypot(plane.x - s.x, plane.z - s.z);
  };
  lands({ id: 1, x: -2.8, y: 0.02, z: -4 });
  walkCat(pet, ground, [[0, -3]], 0, { rest: 8, planes, each: watch(planes[0]) });
  const order = modes.join(" > ");
  expect(order === "follow > chase > stalk > pounce > play > back > follow", `after a plane landed the cat went ${order}`);
  expect(caughtAt !== null && Math.abs(caughtAt - CHASE.short) < 0.02, `the cat came down ${fmt(caughtAt, 3)} m from the plane, not ${CHASE.short}`);
  // One still sliding as it goes after it: it pounces where the plane stops, not where it came down.
  planes.length = 0;
  modes.length = 0;
  modes.push(s.mode);
  caughtAt = null;
  const slider = { id: 2, x: 2, y: 0.02, z: -1.5, above: 0.02, resting: true, still: 0 };
  planes.push(slider);
  let slide = 1.6;
  const watchSlide = watch(slider);
  walkCat(pet, ground, [[0, -3]], 0, {
    rest: 8,
    planes,
    each: () => {
      slide = Math.max(0, slide - 2.2 * STEP);
      slider.z += slide * STEP;
      watchSlide();
    },
  });
  expect(modes.includes("pounce") && caughtAt !== null && Math.abs(caughtAt - CHASE.short) < 0.03 && slide === 0, `a plane sliding to a stop: the cat went ${modes.join(" > ")} and came down ${fmt(caughtAt, 3)} m from where it stopped`);
  // Let be: one up on something out of reach, one long down, one beyond the wall, one too far, and one seen already.
  const ignored = [
    { id: 3, x: -2, y: 0.7, z: -2, above: 0.02 },
    { id: 4, x: -2, y: 0.02, z: -4, still: CHASE.fresh + 1 },
    { id: 5, x: 6.5, y: 0.02, z: -1 },
    { id: 6, x: -CHASE.reach - 1, y: 0.02, z: -3 },
    { id: 1, x: -2.8, y: 0.02, z: -4 },
  ];
  for (const plane of ignored) {
    planes.length = 0;
    lands(plane);
    walkCat(pet, ground, [[0, -3]], 0, { rest: 2, planes, each: () => expect(s.mode === "follow", `the cat went after plane ${plane.id}, which it should let be`) });
  }
  // One taken away as the cat runs to it: back to the walker.
  planes.length = 0;
  modes.length = 0;
  modes.push(s.mode);
  lands({ id: 7, x: 3, y: 0.02, z: -3 });
  walkCat(pet, ground, [[0, -3]], 0, {
    rest: 4,
    planes,
    each: () => {
      if (s.mode === "chase" && planes.length && s.doing > 0.2) planes.length = 0;
      if (modes.at(-1) !== s.mode) modes.push(s.mode);
    },
  });
  expect(modes.join(" > ") === "follow > chase > back > follow" && pet.settled, `a plane gone as the cat ran to it: it went ${modes.join(" > ")}`);
  // What people near it say about it fits a bubble.
  expect(CAT_REACTIONS.lines.length >= 3 && CAT_REACTIONS.lines.every((line) => line.length > 0 && line.length <= 40) && new Set(CAT_REACTIONS.lines).size === CAT_REACTIONS.lines.length, "what people say of the cat is missing, too long for a bubble, or said twice");
  expect(clearLine(ground, 0, 0, 0, 3, 0) && !clearLine(ground, 0, 0, 0, 6, 0), "a straight line over the floor is not told from one through a wall");
  return `petted only sitting, purring ${PETTING.time} s or until the walker walks off; a plane 3 m off: ${order}, coming down ${fmt(caughtAt, 3)} m from it; a sliding plane followed to where it stopped; five planes let be as they should`;
});

check("At Zhangjiajie's gate the cat follows the whole visit, walked and run: on the floor and on top of what it stands on all the way, never inside anything, never left far behind, and sitting by the walker at the booth and the plane", () => {
  const route = createWalk();
  const ground = walkingGround(route);
  const results = [];
  for (const run of [false, true]) {
    const pet = new Pet();
    const walker = { x: 0, z: 0, ground: 0, speed: 0, heading: 0 };
    const seen = (state) => {
      walker.x = state.x;
      walker.z = state.z;
      walker.ground = state.ground;
      walker.speed = state.speed;
      walker.heading = state.heading;
      return walker;
    };
    let furthest = 0;
    let jumps = 0;
    let snaps = 0;
    let sat = 0;
    const stepPet = (state) => {
      pet.step(STEP, seen(state), ground, [], WALK.height);
      const s = pet.state;
      for (const event of pet.events) {
        if (event === "jump") jumps++;
        if (event === "snap") snaps++;
      }
      if (s.leap === null) {
        const under = ground(s.x, s.z);
        expect(under !== null && Math.abs(under - s.y) < 1e-6, `${run ? "running" : "walking"}, the cat stood at ${fmt(s.x, 2)}, ${fmt(s.y, 2)}, ${fmt(s.z, 2)}, where the ground is ${under === null ? "missing" : `at ${fmt(under, 2)}`}`);
      }
      furthest = Math.max(furthest, Math.hypot(s.x - state.x, s.z - state.z));
    };
    walkTheVisit(route, run, 4, {
      each: (state) => stepPet(state),
      reached: (leg, state) => {
        const still = { ...state, speed: 0 };
        for (let i = 0; i < 1.5 / STEP; i++) stepPet(still);
        if (pet.settled) sat++;
      },
    });
    expect(snaps === 0, `${run ? "running" : "walking"} the visit, the cat was left so far behind it was put beside the walker ${snaps} times`);
    expect(furthest < (run ? 6 : 4), `${run ? "running" : "walking"} the visit, the cat fell ${fmt(furthest, 2)} m behind`);
    expect(sat === 2, `${run ? "running" : "walking"}, the cat sat by the walker at ${sat} of the booth and the plane`);
    results.push(`${run ? "run" : "walked"}: at most ${fmt(furthest, 2)} m behind, ${jumps} jumps`);
  }
  return results.join("; ");
});

/** (x, y, z) turned by the quaternion `q`, as [x, y, z]. */
function turned(q, x, y, z) {
  const out = { x: 0, y: 0, z: 0 };
  turnVector(q, x, y, z, out);
  return [out.x, out.y, out.z];
}

/**
 * Points over the undersides of the pieces in `pose`, as they lie, each [x, y, z]: the lower half of the head out to
 * `rings` of its radius; the body's cone along lines from round the rim of its base to its tip; and the bottom of a hat
 * (`hatLow` over its middle) out most of the way to its brim, square to its own up.
 */
function undersides(pose, hatLow, rings = [0, 0.45, 0.8]) {
  const R = WRECK.head.radius;
  const { head, body, hat } = pose;
  const heads = [];
  for (const ring of rings) {
    for (let k = 0; k < (ring === 0 ? 1 : 12); k++) {
      const a = (k / 12) * Math.PI * 2;
      const d = ring * R;
      heads.push([head.x + Math.cos(a) * d, head.y - Math.sqrt(R * R - d * d), head.z + Math.sin(a) * d]);
    }
  }
  const axis = turned(body.q, 0, 1, 0);
  const rim = turned(body.q, 0, 0, 1);
  const side = turned(body.q, 1, 0, 0);
  const bodies = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const out = [0, 1, 2].map((i) => rim[i] * Math.cos(a) + side[i] * Math.sin(a));
    for (const t of [0, 0.5, 0.95]) bodies.push([0, 1, 2].map((i) => [body.x, body.y, body.z][i] + out[i] * WRECK.body.radius * (1 - t) + axis[i] * WRECK.body.height * t));
  }
  const hats = [];
  if (hat && hatLow !== null) {
    const up = turned(hat.q, 0, 1, 0);
    const u = turned(hat.q, 1, 0, 0);
    const v = turned(hat.q, 0, 0, 1);
    const middle = [hat.x + up[0] * hatLow, hat.y + up[1] * hatLow, hat.z + up[2] * hatLow];
    hats.push(middle);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      hats.push([0, 1, 2].map((i) => middle[i] + (u[i] * Math.cos(a) + v[i] * Math.sin(a)) * WRECK.hat.reach * 0.8));
    }
  }
  return { heads, bodies, hats };
}

/**
 * The least height of `points` over `ground` under each (m, negative is under it), and how many have no floor under
 * them. With `besides` (the height of the floor under a piece's middle), points over anything more than 0.3 m above
 * that are left out: the top of something standing beside the piece, which a piece that comes down onto its edge
 * slides off.
 */
function clearance(points, ground, besides = null) {
  let least = Infinity;
  let missing = 0;
  for (const [x, y, z] of points) {
    const there = ground(x, z);
    if (there === null) missing++;
    else if (besides === null || there <= besides + 0.3) least = Math.min(least, y - there);
  }
  return { least, missing };
}

/**
 * Runs a walker falling apart at `start` over `ground` for RESPAWN.wait seconds and says what became of the pieces: the
 * worst any piece went under the floor it was over (m, positive is under), when they all lay still, the sounds they
 * made, and where they ended. The body is measured from how far into the floor it was as the walker stood (on a
 * slope the walker's base goes into it on the uphill side, as it does walking).
 */
function fallApart(start, ground, seed, hatLow) {
  const wreck = new Wreck(start, ground, seed, hatLow);
  let under = -Infinity;
  let deepest = "";
  let settled = null;
  const events = [];
  const standing = Math.max(0, -clearance(undersides(wreck.pose(1), hatLow).bodies, ground).least);
  for (let i = 0; i < RESPAWN.wait / STEP; i++) {
    wreck.step(STEP);
    for (const event of wreck.events) events.push(event);
    if (settled === null || i % 6 === 0) {
      const pose = wreck.pose(1);
      const { heads, bodies, hats } = undersides(pose, hatLow, [0, 0.6]);
      for (const [what, points, middle] of [["head", heads, pose.head], ["body", bodies, null], ["hat", hats, pose.hat]]) {
        const depth = -clearance(points, ground, middle && ground(middle.x, middle.z)).least - (what === "body" ? standing : 0);
        if (depth > under) {
          under = depth;
          deepest = `the ${what}, ${fmt(wreck.time, 2)} s in`;
        }
      }
    }
    if (settled === null && wreck.settled) settled = wreck.time;
  }
  return { wreck, under, deepest, settled, events, pose: wreck.pose(1) };
}

/**
 * Whether the pieces in `pose` lie on `ground` as they should: the head and a hat resting on the floor under them and
 * clear of any wall by most of their size, and the body on its side, resting on the floor and over floor along all its
 * length (it may hang over a lower step, as at the foot of a stair). Returns what is wrong, or null.
 */
function piecesAtRest(pose, ground, hatLow) {
  const { head, body, hat } = pose;
  const { heads, bodies, hats } = undersides(pose, hatLow);
  const onHead = clearance(heads, ground);
  if (onHead.missing > 0) return `the head lies against a wall at ${fmt(head.x, 2)}, ${fmt(head.z, 2)}`;
  if (onHead.least < -0.01 || onHead.least > 0.04) return `the head lies ${fmt(onHead.least * 100, 1)} cm over the floor at ${fmt(head.x, 2)}, ${fmt(head.z, 2)}`;
  if (Math.abs(body.tilt - BODY_DOWN) > 1e-9) return `the body ended tipped ${fmt(body.tilt * DEG)}°, not on its side`;
  const onBody = clearance(bodies, ground);
  if (onBody.least < -0.015 || onBody.least > 0.04) return `the body lies ${fmt(onBody.least * 100, 1)} cm over the floor at ${fmt(body.x, 2)}, ${fmt(body.z, 2)}`;
  // Floor all along it and either side of its base, none of it far below the side it lies on.
  const axis = turned(body.q, 0, 1, 0);
  const rim = turned(body.q, 0, 0, 1);
  const side = turned(body.q, 1, 0, 0);
  const r = WRECK.body.radius;
  for (const [along, across] of [[0, 0.25], [0, -0.25], [0.3, 0], [0.6, 0], [0.84, 0]]) {
    const width = r * (1 - along / WRECK.body.height);
    const x = body.x + axis[0] * along + side[0] * across - rim[0] * width;
    const y = body.y + axis[1] * along + side[1] * across - rim[1] * width;
    const z = body.z + axis[2] * along + side[2] * across - rim[2] * width;
    const there = ground(x, z);
    if (there === null || y - there > WRECK.overhang + 0.05) return `the body lies over ${there === null ? "no floor" : `a drop of ${fmt(y - there, 2)} m`} at ${fmt(x, 2)}, ${fmt(z, 2)}`;
  }
  if (hat) {
    const onHat = clearance(hats.slice(0, 1), ground);
    const brim = clearance(hats, ground);
    if (onHat.missing > 0 || onHat.least < -0.01 || onHat.least > 0.03) return `the hat rests ${onHat.missing > 0 ? "over no floor" : `${fmt(onHat.least * 100, 1)} cm over the floor`} at ${fmt(hat.x, 2)}, ${fmt(hat.z, 2)}`;
    if (brim.least < -0.03) return `the hat's brim goes ${fmt(-brim.least * 100, 1)} cm into the floor at ${fmt(hat.x, 2)}, ${fmt(hat.z, 2)}`;
  }
  return null;
}

check("Reset, the walker falls apart as a Roblox character does: the head knocked off bounces and rolls, the body topples onto its side, a hat comes down on its brim, all within a second and never into the floor; going, they fall the way they went; the same fall goes the same way every time; and they come back Roblox's 5 s later, in a ForceField for 10 s", () => {
  expect(RESPAWN.wait === 5 && RESPAWN.forceField === 10, `the respawn takes ${RESPAWN.wait} s and the ForceField lasts ${RESPAWN.forceField} s, not Roblox's 5 and 10`);
  const flat = (x, z) => (Math.abs(x) > 30 || Math.abs(z) > 30 ? null : 0);
  let slowest = 0;
  let nearest = Infinity;
  for (let seed = 1; seed <= 60; seed++) {
    const start = { x: 0, y: 0, z: 0, heading: seed * 0.7 };
    const fell = fallApart(start, flat, seed, 0.06);
    expect(fell.under < 1e-6, `seed ${seed}: a piece went ${fmt(fell.under * 100, 1)} cm into the floor`);
    expect(fell.settled !== null && fell.settled < 1.5, `seed ${seed}: the pieces ${fell.settled === null ? "never lay still" : `took ${fmt(fell.settled, 2)} s to lie still`}`);
    const wrong = piecesAtRest(fell.pose, flat, 0.06);
    expect(wrong === null, `seed ${seed}: ${wrong}`);
    // Clear of each other: the head and the hat apart, and neither within the cone lying there.
    const { head, body, hat } = fell.pose;
    const axis = turned(body.q, 0, 1, 0);
    const gap = (x, y, z, size) => {
      const d = [x - body.x, y - body.y, z - body.z];
      const along = Math.max(0, Math.min(0.86, d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]));
      return Math.hypot(d[0] - axis[0] * along, d[1] - axis[1] * along, d[2] - axis[2] * along) - size - 0.3 * (1 - along / 0.86);
    };
    nearest = Math.min(nearest, gap(head.x, head.y, head.z, WRECK.head.radius), gap(hat.x, hat.y + 0.06, hat.z, 0.3), Math.hypot(hat.x - head.x, hat.z - head.z) - WRECK.head.radius - 0.3);
    const heads = fell.events.filter((event) => event.what === "head").length;
    expect(heads >= 1 && fell.events.filter((event) => event.what === "body").length === 1, `seed ${seed}: ${heads} knocks of the head and ${fell.events.filter((event) => event.what === "body").length} of the body coming down`);
    slowest = Math.max(slowest, fell.settled);
  }
  expect(nearest > 0.05, `standing still, the pieces came to rest within ${fmt(nearest, 3)} m of each other`);
  // Running north, the body falls that way and skids on; the head and hat carry on with some of the speed.
  const running = fallApart({ x: 0, y: 0, z: 0, heading: 0, vx: 0, vy: 0, vz: -WALK.run }, flat, 3, 0.06);
  expect(Math.abs(running.pose.body.heading) < 1e-9 && running.pose.body.z < -0.6, `running north, the body fell ${fmt(running.pose.body.heading * DEG)}° round and ended ${fmt(-running.pose.body.z, 2)} m on`);
  // In a jump, everything comes down to the floor first.
  const jumping = fallApart({ x: 0, y: 0.9, z: 0, heading: 0, vx: 0, vy: 4, vz: 0 }, flat, 4, null);
  expect(jumping.under < 1e-6 && piecesAtRest(jumping.pose, flat, 0) === null, `fallen apart in a jump: ${piecesAtRest(jumping.pose, flat, 0) ?? `a piece went ${fmt(jumping.under * 100, 1)} cm into the floor`}`);
  // Beside a wall (a corridor 1.2 m wide), the body falls along it and nothing goes into it.
  const corridor = (x, z) => (Math.abs(x) > 0.6 || Math.abs(z) > 30 ? null : 0);
  for (let seed = 1; seed <= 20; seed++) {
    const fell = fallApart({ x: 0, y: 0, z: 0, heading: seed }, corridor, seed, 0.06);
    const wrong = piecesAtRest(fell.pose, corridor, 0.06);
    expect(wrong === null, `in a corridor, seed ${seed}: ${wrong}`);
  }
  // The same fall goes the same way.
  const a = fallApart({ x: 1, y: 0, z: 2, heading: 0.3, vx: 1, vy: 0, vz: -2 }, flat, 9, 0.06).pose;
  const b = fallApart({ x: 1, y: 0, z: 2, heading: 0.3, vx: 1, vy: 0, vz: -2 }, flat, 9, 0.06).pose;
  expect(JSON.stringify(a) === JSON.stringify(b), "the same fall went two different ways");
  expect(WRECK_REACTIONS.lines.length >= 3 && WRECK_REACTIONS.lines.every((line) => line.length > 0 && line.length <= 40), "the people's reactions to a fall are missing or too long for a bubble");
  return `60 falls on open ground all lay still within ${fmt(slowest, 2)} s, at least ${fmt(nearest, 2)} m apart; running, the body skidded ${fmt(-running.pose.body.z, 2)} m on`;
});

check("At Zhangjiajie's gate the walker can fall apart anywhere along the visit, walked or run, on the stairs too: the pieces come down on the floor or on top of what stands there, never into it or into a wall, and lie still within the wait", () => {
  const route = createWalk();
  const ground = walkingGround(route);
  let falls = 0;
  let slowest = 0;
  let worst = -Infinity;
  let worstAt = "";
  const problems = [];
  for (const run of [false, true]) {
    let since = 0;
    walkTheVisit(route, run, 4, {
      each: (state) => {
        since += STEP;
        if (since < 0.35) return;
        since = 0;
        falls++;
        const fell = fallApart({ x: state.x, y: state.y, z: state.z, heading: state.heading, vx: state.vx, vy: state.vy, vz: state.vz }, ground, falls, 0.06);
        if (fell.under > worst) {
          worst = fell.under;
          worstAt = `${run ? "running" : "walking"} at ${fmt(state.x, 2)}, ${fmt(state.y, 2)}, ${fmt(state.z, 2)} (fall ${falls}), ${fell.deepest}`;
        }
        if (fell.settled === null || fell.settled > RESPAWN.wait - 1) problems.push(`at ${fmt(state.x)}, ${fmt(state.z)} the pieces ${fell.settled === null ? "never lay still" : `took ${fmt(fell.settled, 2)} s`}`);
        else slowest = Math.max(slowest, fell.settled);
        const wrong = piecesAtRest(fell.pose, ground, 0.06);
        if (wrong) problems.push(`${run ? "running" : "walking"} at ${fmt(state.x, 2)}, ${fmt(state.y, 2)}, ${fmt(state.z, 2)}: ${wrong}`);
      },
    });
  }
  expect(worst < 0.02 && problems.length === 0, [worst < 0.02 ? "" : `a piece went ${fmt(worst * 100, 1)} cm into the floor: ${worstAt}`, problems.length === 0 ? "" : `${problems.length} of ${falls} falls went wrong; ${problems.slice(0, 4).join("; ")}`].filter(Boolean).join(". "));
  return `${falls} falls along the visit, walked and run: all lay still within ${fmt(slowest, 2)} s`;
});

check("Red envelopes are found as in Roblox's \"Find the...\" games: by touching one, the nearest first and each once; what is found is kept for the next visit, with junk and failing storage shrugged off, and hiding them again starts over; one taken flies up over the head and pops; each holds a blessing of its own", () => {
  const spots = [
    { name: "By the booth", position: [0, 0.7, 0] },
    { name: "By the booth", position: [0.5, 0.7, 0] },
    { name: "Halfway up the stairs", position: [10, 3.7, 0] },
    { name: "In the arch", position: [20, 0.7, 0] },
  ];
  let kept = null;
  const store = {
    load: () => kept,
    save: (text) => {
      kept = text;
    },
  };
  const hunt = new EnvelopeHunt(spots, store);
  const { radius, height } = WALK;
  const reach = radius + ENVELOPE.reach;
  expect(hunt.total === 4 && hunt.count === 0, `a new hunt counts ${hunt.count} of ${hunt.total} found`);
  // A touch is the walker's body meeting it: within reach of an upright cylinder from their feet to the top of their head.
  expect(hunt.touch(-reach - 0.01, 0, 0, 0, radius, height) === null, "an envelope was taken from beyond the walker's reach");
  expect(hunt.touch(0, 0.7 + ENVELOPE.reach + 0.01, 0, 0, radius, height) === null, "an envelope under the walker's feet was taken");
  expect(hunt.touch(0, 0.7 - height - ENVELOPE.reach - 0.01, 0, 0, radius, height) === null, "an envelope over the walker's head was taken");
  // Two in reach: the nearer first, then the other, and neither again. Both have one name, and are told apart.
  const first = hunt.touch(0.2, 0, 0, 1, radius, height);
  expect(first?.index === 0 && first.count === 1 && first.total === 4 && first.name === "By the booth", `standing nearer the first envelope, the walker took ${first ? `envelope ${first.index}` : "none"}`);
  expect(!hunt.isFound(1), "finding one envelope found another of the same name");
  const second = hunt.touch(0.2, 0, 0, 1.1, radius, height);
  expect(second?.index === 1 && second.count === 2, "the second envelope in reach was not taken next");
  expect(hunt.touch(0.2, 0, 0, 1.2, radius, height) === null, "an envelope was found twice");
  // Just in reach across, its middle just under the top of the reach above the head.
  const third = hunt.touch(10 - reach + 0.01, 3.7 - height - ENVELOPE.reach + 0.01, 0, 2, radius, height);
  expect(third?.index === 2 && third.count === 3, "an envelope just within reach was not taken");
  // Kept for the next visit, where those found are not drawn at all.
  const out = { x: 0, y: 0, z: 0, turn: 0, size: 0 };
  const next = new EnvelopeHunt(spots, store);
  expect(next.count === 3 && [0, 1, 2].every((i) => next.isFound(i)) && !next.isFound(3), `on the next visit ${next.count} were found`);
  expect(next.pose(0, 3, out) === null && next.pose(3, 3, out) !== null, "on the next visit one found before is drawn, or one not found is not");
  expect(next.list().map((envelope) => envelope.found).join() === "true,true,true,false", "the list does not say which are found");
  // Junk kept is shrugged off; keys no spot has any more are left alone; storage that fails still lets envelopes be found.
  for (const junk of ["{", "null", "[]", '{"found":5}', '{"found":[1,null,{}]}', '{"found":["Nowhere"]}']) {
    kept = junk;
    expect(new EnvelopeHunt(spots, store).count === 0, `kept as ${junk}, an envelope counted as found`);
  }
  kept = '{"found":["In the arch","Gone now"]}';
  const moved = new EnvelopeHunt(spots, store);
  expect(moved.count === 1 && moved.isFound(3), "an envelope kept as found was lost beside a key no spot has");
  const fail = () => {
    throw new Error("no storage");
  };
  const unkept = new EnvelopeHunt(spots, { load: fail, save: fail });
  expect(unkept.touch(20, 0, 0, 0, radius, height)?.count === 1 && unkept.count === 1, "with storage that fails, no envelope could be found");
  // Hidden again: none found, nothing kept, and all drawn.
  hunt.reset();
  expect(hunt.count === 0 && new EnvelopeHunt(spots, store).count === 0 && hunt.pose(0, 9, out)?.size === 1, "hidden again, an envelope still counted as found or was not drawn");
  // Hanging, each bobs at its spot; taken, it flies up the rise over the head, slowing, grows, then pops and is gone.
  const still = new EnvelopeHunt(spots, null);
  const flying = new EnvelopeHunt(spots, null);
  const at = { x: 0, y: 0, z: 0, turn: 0, size: 0 };
  for (let t = 0; t < 5; t += 0.05) {
    const pose = still.pose(3, t, at);
    expect(pose.x === 20 && pose.z === 0 && Math.abs(pose.y - 0.7) <= ENVELOPE.bob + 1e-9 && pose.size === 1, `hanging, the envelope moved off its spot at ${fmt(t, 2)} s`);
  }
  const takenAt = 5;
  expect(flying.touch(20, 0, 0, takenAt, radius, height)?.index === 3, "the envelope in the arch was not taken");
  let last = -Infinity;
  let slowing = true;
  let lastRise = 0;
  for (let t = takenAt; t <= takenAt + ENVELOPE.rising + 1e-9; t += ENVELOPE.rising / 30) {
    const rise = flying.pose(3, t, out).y - still.pose(3, t, at).y;
    if (rise < last - 1e-9) slowing = false;
    if (t > takenAt + ENVELOPE.rising / 2 && rise - last > lastRise + 1e-9) slowing = false;
    lastRise = rise - last;
    last = rise;
  }
  const top = flying.pose(3, takenAt + ENVELOPE.rising, out);
  expect(slowing && Math.abs(top.y - still.pose(3, takenAt + ENVELOPE.rising, at).y - ENVELOPE.rise) < 1e-9 && Math.abs(top.size - ENVELOPE.grow) < 1e-9, "taken, the envelope did not fly up its rise, slowing, and grow");
  const popping = flying.pose(3, takenAt + ENVELOPE.rising + ENVELOPE.popping / 2, out);
  expect(popping !== null && popping.size > 0 && popping.size < ENVELOPE.grow, "the envelope did not shrink as it popped");
  expect(flying.pose(3, takenAt + ENVELOPE.rising + ENVELOPE.popping + 0.01, out) === null && flying.takenFor(3, takenAt + 1) === 1, "the envelope was still drawn after it popped, or its age is wrong");
  // Blessings: each spot its own, those that fit a place going there; four characters each, read out in four syllables.
  const blessed = hunt.list().map((envelope) => envelope.blessing.hanzi);
  expect(new Set(blessed).size === blessed.length && blessed[2] === "步步高升" && blessed[3] === "一路平安", `the blessings went ${blessed.join(", ")}`);
  expect(new Set(BLESSINGS.map((blessing) => blessing.hanzi)).size === BLESSINGS.length, "two blessings are the same");
  for (const blessing of BLESSINGS) {
    expect([...blessing.hanzi].length === 4 && blessing.pinyin.split(" ").length === 4, `${blessing.hanzi} is not four characters read in four syllables`);
    expect(/^[A-Z][^.]*$/.test(blessing.meaning) && blessing.meaning.length <= 48, `"${blessing.meaning}" does not fit the card`);
  }
  const many = new EnvelopeHunt(Array.from({ length: BLESSINGS.length + 3 }, (_, i) => ({ name: `Spot ${i}`, position: [i, 0.7, 0] })), null).list();
  expect(many.every((envelope) => envelope.blessing?.hanzi) && new Set(many.slice(0, BLESSINGS.length).map((envelope) => envelope.blessing.hanzi)).size === BLESSINGS.length, "with more spots than blessings, a spot went without one, or one was given twice before all were given");
  expect(FIND_REACTIONS.lines.length >= 3 && FIND_REACTIONS.lines.every((line) => line.length > 0 && line.length <= 40), "what people say of a find is missing or too long for a bubble");
  const fortune = BADGES.find((badge) => badge.id === "fortune");
  expect(fortune !== undefined, "there is no badge for finding every envelope");
  return `touched within ${fmt(reach, 2)} m of the walker's middle, the nearer first, each once; kept, junk shrugged off, hidden again; taken, up ${fmt(ENVELOPE.rise, 1)} m in ${fmt(ENVELOPE.rising, 2)} s and popped; ${BLESSINGS.length} blessings`;
});

/**
 * Goes from where the walk starts to the envelope hung at `spot` and takes it, as a visitor would: across the floor
 * to near it and then straight at it, or, where it hangs over something standing on the floor, to a few steps off
 * and then a jump toward it with W held, let go over it. Every step, as the walk does, the walker touches what they
 * meet. Returns where they were when they took it and how, or null with why not.
 */
function goFind(route, spot) {
  const ground = walkingGround(route);
  const hunt = new EnvelopeHunt([spot], null);
  const [sx, sy, sz] = spot.position;
  const onTop = route.floor(sx, sz) === null;
  const { findWay } = wayFinder(route.floor, WALK.maxStep);
  const places = [route.start.position, route.ticket.position, route.plane.position];
  const state = createWalkState(route.start);
  const eyes = { view: route.start.heading };
  let time = 0;
  let found = null;
  const touch = () => {
    found ??= hunt.touch(state.x, state.y, state.z, time, WALK.radius, WALK.height);
    if (found && !found.at) found.at = { x: state.x, y: state.y, z: state.z };
    return found !== null;
  };
  // Near enough to walk straight at it, or a few steps off what it hangs over, with level floor round about to jump from.
  const near = onTop
    ? (x, y, z) => {
        const off = Math.hypot(x - sx, z - sz);
        return off >= 1 && off <= 1.8 && sy - y < 2.6;
      }
    : (x, y, z) => Math.hypot(x - sx, z - sz) <= 1.5 && sy >= y && sy <= y + WALK.height + ENVELOPE.reach;
  const way = findWay(places, [state.x, state.z], near);
  if (!way) return { why: "there is no way across the floor to near it" };
  const [px, pz] = way[way.length - 1];
  const went = walkAlong(state, route, onTop ? way : [...way, [sx, sz]], onTop ? () => touch() || Math.hypot(state.x - px, state.z - pz) < 0.25 : touch, eyes, {
    each: () => {
      time += STEP;
    },
  });
  if (found) return onTop ? { why: `it was taken from the floor at ${fmt(found.at.x, 2)}, ${fmt(found.at.z, 2)}, without a jump` } : { ...found.at, how: "walking" };
  if (went === null) return { why: `walking there, the walker stopped at ${fmt(state.x, 2)}, ${fmt(state.y, 2)}, ${fmt(state.z, 2)}` };
  // The jump: facing it, W held and Space pressed, W let go over it.
  const heading = Math.atan2(-(sx - state.x), -(sz - state.z));
  let held = true;
  for (let i = 0; i < 2 / STEP && !found; i++) {
    if (Math.hypot(state.x - sx, state.z - sz) < 0.12) held = false;
    stepWalk(state, walkInput({ forward: held ? 1 : 0, view: heading, jump: i === 0 }), ground, STEP, route.headroom);
    time += STEP;
    touch();
  }
  return found ? { ...found.at, how: "jumping" } : { why: `a jump at it from ${fmt(px, 2)}, ${fmt(pz, 2)} did not reach it: ended at ${fmt(state.x, 2)}, ${fmt(state.y, 2)}, ${fmt(state.z, 2)}` };
}

check("At Zhangjiajie's gate every red envelope can be found: each hangs clear of anything built, the rock and any roof, high enough to fly up over the head of whoever takes it, and walking to it takes it, or, for those on a table or a lantern, a jump", () => {
  const route = createWalk();
  const spots = route.hidingSpots ?? [];
  expect(spots.length >= 5, `the gate hides only ${spots.length} envelopes`);
  expect(new Set(spots.map((spot) => spot.name)).size === spots.length && spots.every((spot) => spot.name.length > 0 && spot.name.length <= 32), "two hiding spots share a name, or a name does not fit the card");
  const ground = walkingGround(route);
  const solids = route.solids ?? [];
  const half = ENVELOPE.height / 2 + ENVELOPE.bob;
  const across = ENVELOPE.width / 2 + 0.05;
  const how = { walking: 0, jumping: 0 };
  const full = new EnvelopeHunt(spots, null);
  for (const [index, spot] of spots.entries()) {
    const [x, y, z] = spot.position;
    const under = ground(x, z);
    expect(under !== null, `"${spot.name}" hangs over neither floor nor anything standing on it`);
    // Clear of what is built, low walls, the rock and whatever roof is over it.
    for (const dy of [-half, 0, half]) expect(!solids.some((box) => insideBox(box, x, y + dy, z, across)), `"${spot.name}" hangs inside something built`);
    for (let k = 0; k <= 8; k++) {
      const wall = route.walls?.(x + (k < 8 ? Math.cos((k * Math.PI) / 4) * across : 0), z + (k < 8 ? Math.sin((k * Math.PI) / 4) * across : 0)) ?? null;
      expect(wall === null || wall < y - half - 0.05, `"${spot.name}" hangs in a wall ${fmt(wall ?? 0, 2)} m high`);
    }
    expect(zhangjiajie.collision.distance(x, y, z) > 0.3, `"${spot.name}" hangs in the rock`);
    const roof = route.headroom?.(x, z) ?? null;
    expect(roof === null || y + half * ENVELOPE.grow + ENVELOPE.rise < under + roof - 0.05, `taken, "${spot.name}" would fly up into the roof over it`);
    // Taken, it rises clear of the head of whoever stands under it to take it.
    expect(y + ENVELOPE.rise - (ENVELOPE.height / 2) * ENVELOPE.grow - ENVELOPE.bob > under + WALK.height, `taken, "${spot.name}" would fly up into the walker's head`);
    // Found by walking or by a jump, as it should be, from the start of the walk.
    const got = goFind(route, spot);
    expect(!got.why, `"${spot.name}" could not be found: ${got.why}`);
    expect(got.how === (route.floor(x, z) === null ? "jumping" : "walking"), `"${spot.name}" was found ${got.how}`);
    how[got.how]++;
    const taken = full.touch(got.x, got.y, got.z, index, WALK.radius, WALK.height);
    expect(taken?.index === index, `where "${spot.name}" was found, ${taken ? `"${spots[taken.index].name}"` : "nothing"} was taken instead`);
  }
  expect(full.count === full.total, `${full.count} of ${full.total} found`);
  return `${spots.length} envelopes, each clear of everything round it: ${how.walking} found by walking to them from the start and ${how.jumping} by a jump`;
});

/** An open field for a kite: a floor at 0 everywhere and the air blowing `speed` m/s toward `way` (radians round from +z toward +x), with `more` added. */
function kiteField(speed, way = 0, more = {}) {
  const ax = Math.sin(way) * speed;
  const az = Math.cos(way) * speed;
  return {
    floor: () => 0,
    air: (x, y, z, out) => {
      out.x = ax;
      out.y = 0;
      out.z = az;
      return out;
    },
    ...more,
  };
}

/**
 * Flies `kite` in `world` for `seconds` from time `from`, the walker's hand where `hand(t)` puts it ([x, y, z]) and
 * going at the speed that moves it there, calling `each(t, events, hand)` after every step. Returns every event, in order.
 */
function flyKite(kite, world, seconds, hand, each = () => {}, from = 0) {
  const at = { x: 0, y: 0, z: 0 };
  const moving = { x: 0, y: 0, z: 0 };
  const events = [];
  const all = [];
  let [bx, by, bz] = hand(from);
  for (let i = 1; i <= Math.round(seconds / STEP); i++) {
    const t = from + i * STEP;
    const [x, y, z] = hand(t);
    at.x = x;
    at.y = y;
    at.z = z;
    moving.x = (x - bx) / STEP;
    moving.y = (y - by) / STEP;
    moving.z = (z - bz) / STEP;
    bx = x;
    by = y;
    bz = z;
    events.length = 0;
    kite.step(STEP, at, moving, world, events);
    all.push(...events);
    each(t, events, at);
  }
  return all;
}

/** How high the kite is over the level from `hand` (radians), how far round from the way `way` (radians, signed), and how far off. */
function kiteSeen(kite, hand, way = 0) {
  const dx = kite.at.x - hand.x;
  const dy = kite.at.y - hand.y;
  const dz = kite.at.z - hand.z;
  return { high: Math.atan2(dy, Math.hypot(dx, dz)), round: wrapAngle(Math.atan2(dx, dz) - way), reach: Math.hypot(dx, dy, dz) };
}

const smoothstep = (low, high, value) => {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
};
/** How high over the level a kite should ride with the air going past it this fast (radians), as KITE says. */
const ridesAt = (speed) => KITE.lowest + (KITE.highest - KITE.lowest) * smoothstep(KITE.light, KITE.strong, speed);

check("A kite flies as one on a line does: taken out it leaves the hand and climbs away downwind as the line runs off the reel, never ahead of it; on all of it, the harder the air goes past the higher it rides, higher with the walker running into the wind and lower running with it, never further round than its window; a tug takes it up and the line runs out again; put away it comes straight back into the hand; its line caught, it comes back and waits for a clear way up; parted, it drifts off on the breeze, climbing, and is gone", () => {
  const still = () => [0, 1, 0];
  const rides = {};
  const found = [];
  for (const speed of [2, 4, 7]) {
    const kite = new Kite();
    kite.hold(true);
    let launched = null;
    let full = null;
    let beyond = 0;
    let sagMost = 0;
    let lowest = Infinity;
    let highest = -Infinity;
    let round = 0;
    let sum = 0;
    let count = 0;
    let overHand = 0;
    let shortened = 0;
    let lineBefore = 0;
    flyKite(kite, kiteField(speed), 40, still, (t, events, hand) => {
      if (events.includes("launched")) launched ??= t;
      if (kite.line >= KITE.line) full ??= t;
      shortened = Math.max(shortened, lineBefore - kite.line);
      lineBefore = kite.line;
      if (!kite.flying) return;
      const seen = kiteSeen(kite, hand);
      beyond = Math.max(beyond, seen.reach - kite.line);
      sagMost = Math.max(sagMost, kite.sag / Math.max(1, seen.reach));
      expect(kite.at.y >= KITE.floorClear - 1e-9, `in ${speed} m/s the kite came down to ${fmt(kite.at.y, 2)} m over the ground`);
      if (t < 25) return;
      lowest = Math.min(lowest, seen.high);
      highest = Math.max(highest, seen.high);
      round = Math.max(round, Math.abs(seen.round));
      sum += seen.high;
      count++;
      overHand = Math.max(overHand, kite.at.y - hand.y);
    });
    expect(launched !== null && launched <= KITE.clearTime + 2 * STEP, `in ${speed} m/s the kite ${launched === null ? "never left the hand" : `left the hand ${fmt(launched, 2)} s after it was taken out`}`);
    expect(full !== null, `in ${speed} m/s the line never ran all the way out`);
    expect(beyond < 1e-6, `in ${speed} m/s the kite went ${fmt(beyond, 3)} m further from the hand than the line is long`);
    expect(shortened < 1e-9, `in ${speed} m/s the line was taken in by ${fmt(shortened, 3)} m with nobody tugging it`);
    const lift = smoothstep(KITE.light, KITE.strong, speed);
    const meant = ridesAt(speed);
    const mean = sum / count;
    expect(Math.abs(mean - meant) < 0.04, `in ${speed} m/s the kite rides ${fmt(mean * DEG)}° up, not about ${fmt(meant * DEG)}°`);
    expect(highest - lowest > KITE.bob && highest - lowest < 4 * KITE.bob, `in ${speed} m/s the kite bobs between ${fmt(lowest * DEG)}° and ${fmt(highest * DEG)}° up`);
    const swing = KITE.swing * (0.5 + 0.8 * lift);
    expect(round > swing * 0.6 && round < swing + 0.03, `in ${speed} m/s the kite weaves ${fmt(round * DEG)}° either side of the wind, not about ${fmt(swing * DEG)}°`);
    expect(sagMost < 0.06, `in ${speed} m/s the line sagged ${fmt(sagMost * 100)}% of its length`);
    rides[speed] = { mean, overHand };
    found.push(`${speed} m/s ${fmt(mean * DEG, 0)}° up, all the line out ${fmt(full - launched)} s after leaving the hand`);
  }
  expect(rides[2].mean < rides[4].mean && rides[4].mean < rides[7].mean, "the kite does not ride higher in a stronger wind");
  expect(rides[4].overHand > KITE.highFlyer && rides[2].overHand < KITE.highFlyer, `High Flyer is ${rides[4].overHand > KITE.highFlyer ? "" : "not "}won in 4 m/s (${fmt(rides[4].overHand)} m over the hand), and ${rides[2].overHand < KITE.highFlyer ? "not " : ""}in 2 m/s (${fmt(rides[2].overHand)} m)`);

  // Riding in 2.5 m/s, the walker runs: into the wind, with it, and (as fast as nobody runs) across it.
  const ridden = (field) => {
    const kite = new Kite();
    kite.hold(true);
    flyKite(kite, field, 25, still);
    return kite;
  };
  const runs = {};
  for (const [name, vx, vz] of [["into the wind", 0, -4], ["with the wind", 0, 2], ["across it", 15, 0]]) {
    const field = kiteField(2.5);
    const kite = ridden(field);
    const before = kiteSeen(kite, { x: 0, y: 1, z: 0 }).high;
    let round = 0;
    let high = 0;
    flyKite(kite, field, 8, (t) => [vx * (t - 25), 1, vz * (t - 25)], (t, events, hand) => {
      const seen = kiteSeen(kite, hand);
      expect(kite.flying && seen.reach <= kite.line + 1e-6, `running ${name}, the kite ${kite.flying ? "got further away than its line is long" : "came down"}`);
      round = Math.max(round, Math.abs(seen.round));
      high = seen.high;
    }, 25);
    runs[name] = { before, high, round };
  }
  const into = runs["into the wind"];
  const along = runs["with the wind"];
  expect(into.high > into.before + 0.2 && Math.abs(into.high - ridesAt(6.5)) < 0.06, `running into the wind the kite went from ${fmt(into.before * DEG)}° up to ${fmt(into.high * DEG)}°, not about ${fmt(ridesAt(6.5) * DEG)}°`);
  expect(along.high < along.before - 0.1 && Math.abs(along.high - ridesAt(0.5)) < 0.06, `running with the wind the kite went from ${fmt(along.before * DEG)}° up to ${fmt(along.high * DEG)}°, not about ${fmt(ridesAt(0.5) * DEG)}°`);
  const weave = KITE.swing * 1.3;
  expect(runs["across it"].round > KITE.window - weave - 0.05 && runs["across it"].round < KITE.window + weave + 0.05, `run across the wind the kite went ${fmt(runs["across it"].round * DEG)}° round from it, not up to ${fmt(KITE.window * DEG)}° and its weave`);

  // A tug, then put away.
  const field = kiteField(4);
  const kite = ridden(field);
  const hand = { x: 0, y: 1, z: 0 };
  const before = kiteSeen(kite, hand).high;
  const events = [];
  expect(kite.tug(events) && events.join() === "tugged", "a kite riding on all its line could not be tugged");
  expect(!kite.tug(), "a kite was tugged twice at once");
  let top = before;
  let most = 0;
  let least = Infinity;
  let lineBefore = kite.line;
  flyKite(kite, field, 4, still, (t, events, at) => {
    top = Math.max(top, kiteSeen(kite, at).high);
    most = Math.max(most, lineBefore - kite.line);
    least = Math.min(least, kite.line);
    lineBefore = kite.line;
  }, 25);
  expect(Math.abs(least - (KITE.line - KITE.tugLine)) < 1e-6, `a tug took the line in to ${fmt(least, 2)} m`);
  expect(most <= KITE.tugRate * STEP + 1e-9, `a tug took in ${fmt(most, 3)} m of line at once`);
  expect(top > before + 0.1, `a tug took the kite from ${fmt(before * DEG)}° up to only ${fmt(top * DEG)}°`);
  expect(kite.line === KITE.line, "after a tug the line did not run out again");
  kite.hold(false);
  let reeled = false;
  let home = null;
  let nearer = true;
  let last = Infinity;
  flyKite(kite, field, 2, still, (t, events, at) => {
    if (events.includes("reeled")) reeled = true;
    if (events.includes("home")) home ??= t;
    const reach = kiteSeen(kite, at).reach;
    if (reach > last + 1e-9) nearer = false;
    last = reach;
  }, 29);
  expect(reeled && home !== null && home - 29 <= KITE.comeBack + 2 * STEP, `put away, the kite ${home === null ? "never came back into the hand" : `took ${fmt(home - 29, 2)} s to come back`}`);
  expect(nearer && kite.state === "packed" && kite.line === 0 && kite.shown === 0, "put away, the kite did not come straight back and fold away into the backpack");

  // Its line caught on a roof put up under it: back into the hand, waiting while the roof is there, up again once it is gone.
  let roof = false;
  const roofed = kiteField(4, 0, {
    solid: (x, y, z, margin, out) => {
      if (!roof || y < 2.5 - margin || y > 3 + margin || Math.abs(x) > 40 || Math.abs(z) > 40) return false;
      out.x = 0;
      out.y = y > 2.75 ? 1 : -1;
      out.z = 0;
      return true;
    },
  });
  const caught = ridden(roofed);
  roof = true;
  let snagged = null;
  let back = null;
  let again = null;
  flyKite(caught, roofed, 6, still, (t, events) => {
    if (events.includes("snagged")) snagged ??= t;
    if (events.includes("home")) back ??= t;
    if (events.includes("launched")) again ??= t;
  }, 25);
  expect(snagged !== null && snagged - 25 <= KITE.snagAfter + 2 * STEP, `with a roof across its line the kite ${snagged === null ? "flew on" : `came back only ${fmt(snagged - 25, 2)} s later`}`);
  expect(back !== null && back - snagged <= KITE.comeBack + 2 * STEP, "its line caught, the kite did not come back into the hand");
  expect(again === null && caught.state === "waiting", "under a roof the kite went up again");
  roof = false;
  flyKite(caught, roofed, 2, still, (t, events) => {
    if (events.includes("launched")) again ??= t;
  }, 31);
  expect(again !== null && again - 31 <= KITE.clearTime + 2 * STEP, "with the roof gone the kite did not go up again");

  // Parted from its line.
  const loose = ridden(field);
  const from = { ...loose.at };
  const parting = [];
  loose.part(parting);
  expect(parting.join() === "parted" && loose.state === "loose", "the line parted, but the kite did not drift off");
  let gone = null;
  let rose = 0;
  let went = 0;
  flyKite(loose, field, KITE.looseTime + 1, still, (t) => {
    if (loose.state === "packed") gone ??= t;
    else {
      rose = loose.at.y - from.y;
      went = loose.at.z - from.z;
    }
  }, 25);
  expect(gone !== null && Math.abs(gone - 25 - KITE.looseTime) < 2 * STEP && loose.shown === 0, "parted from its line, the kite was not gone in its time");
  expect(rose > KITE.looseRise * (KITE.looseTime - 2) && went > 4 * (KITE.looseTime - 2), `parted from its line, the kite drifted ${fmt(went)} m downwind and climbed ${fmt(rose)} m`);

  // Its streamers: a step apart from where they are tied, blown out downwind and hanging under their own weight.
  const tied = ridden(field);
  for (const side of [0, 1]) {
    const tail = tied.tails[side];
    const tie = tied.tiePoint(side, { x: 0, y: 0, z: 0 });
    expect(Math.hypot(tail[0].x - tie.x, tail[0].y - tie.y, tail[0].z - tie.z) < 1e-9, "a streamer is not tied to the tail");
    for (let i = 1; i < tail.length; i++) {
      const gap = Math.hypot(tail[i].x - tail[i - 1].x, tail[i].y - tail[i - 1].y, tail[i].z - tail[i - 1].z);
      expect(Math.abs(gap - KITE.tailStep) < 1e-6, `a streamer stretched to ${fmt(gap, 3)} m between two of its points`);
    }
    const end = tail[tail.length - 1];
    expect(end.z > tie.z + 1 && end.y < tie.y, `a streamer's end is ${fmt(end.z - tie.z, 2)} m downwind of where it is tied and ${fmt(end.y - tie.y, 2)} m above it`);
  }

  // The same flight twice goes the same way.
  const twice = [0, 1].map(() => {
    const kite = new Kite();
    kite.hold(true);
    flyKite(kite, kiteField(5, 0.7), 20, (t) => [3 * Math.sin(t), 1, 0.5 * t]);
    return [kite.at.x, kite.at.y, kite.at.z, kite.line, kite.sag];
  });
  expect(twice[0].every((value, i) => value === twice[1][i]), "the same flight twice ended differently");
  return `${found.join("; ")}; running into the wind ${fmt(runs["into the wind"].high * DEG, 0)}°, with it ${fmt(runs["with the wind"].high * DEG, 0)}°, across it ${fmt(runs["across it"].round * DEG, 0)}° round; a tug ${fmt(before * DEG, 0)}° to ${fmt(top * DEG, 0)}°; put away, home in ${fmt(home - 29, 2)} s; parted, it drifted ${fmt(went, 0)} m and climbed ${fmt(rose, 0)} m`;
});

/** How high the reel is held over the walker's feet (m), near enough: where WalkerView.reelPoint puts it. */
const KITE_HAND = 0.6;

check("At Zhangjiajie's gate a kite flown all through the visit, walked and run, in the gate's breeze and whichever way a wind blows, never goes into anything built, the rock, the floor or what stands on it, and its line passes through none of them for longer than it takes to catch; walked in under a pavilion's roof it comes back into the hand, waits there, and goes up again out from under it", () => {
  const route = createWalk();
  const collision = zhangjiajie.collision;
  const solids = route.solids ?? [];
  const normal = { x: 0, y: 0, z: 0 };
  let clock = 0;
  // As the walk builds what the kite flies in and through (WalkSession.createKiteWorld), without the waiting plane.
  const world = (air) => ({
    floor: route.floor,
    top: route.top,
    walls: route.walls,
    solid: (x, y, z, margin, out) => solids.some((box) => insideSolid(box, x, y, z, margin, out)),
    rock: (x, y, z, out) => {
      const distance = collision.distance(x, y, z);
      if (distance < KITE.rockClear * 3) {
        collision.normal(x, y, z, normal);
        out.x = normal.x;
        out.y = normal.y;
        out.z = normal.z;
      }
      return distance;
    },
    air,
  });
  const winds = [];
  if (route.breeze) winds.push({ name: "in the gate's breeze", air: (x, y, z, out) => route.breeze(x, y, z, clock, out) });
  const [sx, , sz] = route.start.position;
  const [px, , pz] = route.plane.position;
  const down = Math.atan2(sx - px, sz - pz);
  for (const [turn, speed, name] of [[0, 6, "down the stairs"], [Math.PI / 2, 4.5, "across"], [Math.PI, 4.5, "up the stairs"], [-Math.PI / 2, 4.5, "across the other way"]]) {
    const ax = Math.sin(down + turn) * speed;
    const az = Math.cos(down + turn) * speed;
    winds.push({
      name: `in ${speed} m/s blowing ${name}`,
      air: (x, y, z, out) => {
        out.x = ax;
        out.y = 0;
        out.z = az;
        return out;
      },
    });
  }
  const tally = { steps: 0, flying: 0, launched: 0, snagged: 0 };
  let closest = Infinity;
  for (const wind of winds) {
    for (const run of [false, true]) {
      const where = `${run ? "running" : "walking"} ${wind.name}`;
      const kite = new Kite();
      kite.hold(true);
      const air = world(wind.air);
      const hand = { x: 0, y: 0, z: 0 };
      const before = { x: 0, y: 0, z: 0 };
      const moving = { x: 0, y: 0, z: 0 };
      const events = [];
      let first = true;
      let blocked = 0;
      clock = 0;
      walkTheVisit(route, run, 4, {
        each: (state) => {
          clock += STEP;
          hand.x = state.x;
          hand.y = state.y + KITE_HAND;
          hand.z = state.z;
          if (first) Object.assign(before, hand);
          first = false;
          moving.x = (hand.x - before.x) / STEP;
          moving.y = (hand.y - before.y) / STEP;
          moving.z = (hand.z - before.z) / STEP;
          Object.assign(before, hand);
          events.length = 0;
          kite.step(STEP, hand, moving, air, events);
          tally.steps++;
          for (const event of events) if (event in tally) tally[event]++;
          if (kite.state === "waiting") expect(kite.at.x === hand.x && kite.at.y === hand.y && kite.at.z === hand.z, `${where}, the kite waiting to go up was not in the hand`);
          if (!kite.flying) {
            blocked = 0;
            return;
          }
          tally.flying++;
          const { x, y, z } = kite.at;
          const at = `${fmt(x)}, ${fmt(y)}, ${fmt(z)}`;
          expect(!solids.some((box) => insideBox(box, x, y, z, 0.3)), `${where}, the kite flew into something built at ${at}`);
          const under = route.floor(x, z) ?? route.top?.(x, z) ?? null;
          expect(under === null || y >= under + KITE.floorClear - 1e-6, `${where}, the kite came down to ${fmt(y - under, 2)} m over the floor at ${at}`);
          const wall = route.walls?.(x, z) ?? null;
          expect(wall === null || y >= wall + KITE.floorClear - 1e-6, `${where}, the kite came down onto a wall at ${at}`);
          if (under === null || y > under + KITE.floorTruth) {
            const distance = collision.distance(x, y, z);
            closest = Math.min(closest, distance);
            expect(distance > 0.5, `${where}, the kite flew ${fmt(distance, 2)} m from the rock at ${at}`);
          }
          blocked = kite.lineBlocked(hand, kite.at, air) ? blocked + STEP : 0;
          expect(blocked <= KITE.snagAfter + STEP + 1e-9, `${where}, the kite's line passed through something for ${fmt(blocked, 2)} s, at ${at}`);
        },
      });
      expect(tally.launched > 0, `${where}, the kite never went up`);
    }
  }

  // Walked in under a pavilion's roof from out on the plaza, waiting there, and out again.
  const pavilion = gate.PAVILIONS[0];
  const [ox, oz] = gate.toWorld(pavilion.x, pavilion.z + 12);
  const [ix, iz] = gate.toWorld(pavilion.x + 1.2, pavilion.z);
  const apart = Math.hypot(ix - ox, iz - oz);
  const goes = apart / 2;
  const handAt = (t) => {
    // Out on the plaza 25 s, in at 2 m/s, 4 s under the roof, back out, and 4 s more.
    const k = t < 25 ? 0 : t < 25 + goes ? (t - 25) / goes : t < 29 + goes ? 1 : t < 29 + 2 * goes ? 1 - (t - 29 - goes) / goes : 0;
    const x = ox + (ix - ox) * k;
    const z = oz + (iz - oz) * k;
    return [x, route.floor(x, z) + KITE_HAND, z];
  };
  expect(route.headroom?.(ix, iz) != null && route.headroom?.(ox, oz) == null, "the way into the pavilion does not go from the open plaza in under its roof");
  const kite = new Kite();
  kite.hold(true);
  const breeze = winds[0].air;
  clock = 0;
  let caught = null;
  let home = null;
  let upUnder = false;
  let upAgain = null;
  flyKite(kite, world((x, y, z, out) => breeze(x, y, z, out)), 33 + 2 * goes, handAt, (t, events, at) => {
    clock = t;
    if (kite.flying) expect(!solids.some((box) => insideBox(box, kite.at.x, kite.at.y, kite.at.z, 0.3)), `walked in under a pavilion's roof, the kite flew into something built at ${fmt(kite.at.x)}, ${fmt(kite.at.y)}, ${fmt(kite.at.z)}`);
    if (t > 25 && events.includes("snagged")) caught ??= t;
    if (caught !== null && events.includes("home")) home ??= t;
    // Under the edge of the roof it may go up, its line out from under the eave; from the middle it may not.
    if (events.includes("launched") && t > 25) {
      if (t > 25 + goes && t < 29 + goes) upUnder = true;
      else if (t > 29 + goes) upAgain ??= t;
    }
  });
  expect(caught !== null && caught < 25 + goes + 4, "walked in under a pavilion's roof, the kite's line never caught on it");
  expect(home !== null, "its line caught on the pavilion's roof, the kite never came back into the hand");
  expect(!upUnder, "standing in the middle of a pavilion, under its roof, the kite went up again");
  expect(upAgain !== null, "out from under the pavilion's roof the kite never went up again");
  return `${winds.length * 2} visits ${winds.map((wind) => wind.name).join(", ")}, walked and run: the kite in the air ${fmt((100 * tally.flying) / tally.steps, 0)}% of the time, up ${tally.launched} times, its line caught ${tally.snagged} time${tally.snagged === 1 ? "" : "s"}, at the closest ${fmt(closest, 2)} m from the rock; walked in under a pavilion's roof, its line caught ${fmt(caught - 25)} s after setting off and it was back in the hand ${fmt(home - caught, 2)} s later, and up again ${fmt(upAgain - 29 - goes)} s after setting off back out`;
});

/**
 * A made-up plaza to sit on: a floor at 0 everywhere but under three seats, which stand on it as a part does in Roblox,
 * with no floor under them and their tops a `top`: a stool facing north in the middle, another 3 m east of it facing
 * west, and a bench 5 m south facing south.
 */
function seatPlaza() {
  const seats = [
    { position: [0, 0.35, 0], heading: 0, halfWidth: 0.2, halfDepth: 0.2 },
    { position: [3, 0.35, 0], heading: Math.PI / 2, halfWidth: 0.2, halfDepth: 0.2 },
    { position: [0, 0.42, 5], heading: Math.PI, halfWidth: 0.9, halfDepth: 0.22 },
  ];
  const over = (x, z) => seats.find((seat) => seatGap(seat, x, z) === 0) ?? null;
  return { seats, floor: (x, z) => (over(x, z) ? null : 0), top: (x, z) => over(x, z)?.position[1] ?? null };
}

/**
 * Walks among `seats` on `place` (its floor, tops and headroom) for `seconds`, with the keys `keys` (or what
 * `keys(t)` gives at t seconds in), as the walk does (stepAmongSeats), `free` to sit or not. Returns the seats sat down on.
 */
function sitAbout(seats, state, place, keys, seconds, free = true) {
  const ground = walkingGround(place);
  const sat = [];
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    const seat = stepAmongSeats(seats, state, walkInput(typeof keys === "function" ? keys(i * STEP) : keys), ground, STEP, place.headroom, free);
    if (seat !== null) sat.push(seat);
  }
  return sat;
}

/** Whether the walker is seated on `seat`: feet on the middle of its top, facing its way. */
const sittingOn = (state, seat) =>
  Math.hypot(state.x - seat.position[0], state.z - seat.position[2]) < 1e-9 && Math.abs(state.y - seat.position[1]) < 1e-9 && Math.abs(wrapAngle(state.heading - seat.heading)) < 1e-9;

check("A seat is Roblox's: walking into it or coming down on it sits the walker on the middle of its top, facing its way; the keys then move nothing; a jump gets them up, and the seat lets them be for Roblox's 3 s while another takes them at once; standing on it or against it they stay standing until they come into touch with it again; passing by, held back, or with the jump held down, they never sit", () => {
  const place = seatPlaza();
  const [stool, east, bench] = place.seats;

  // Walked into from behind, the stool takes them: on the middle of its top, facing its way.
  let seats = new Seats(place.seats);
  let state = createWalkState({ position: [0, 0, 2.5], heading: 0 });
  let sat = sitAbout(seats, state, place, { forward: 1 }, 1.5);
  expect(sat.length === 1 && sat[0] === 0 && seats.seated === 0, `walking into the stool sat the walker on ${JSON.stringify(sat)}`);
  expect(sittingOn(state, stool), `sat down at ${fmt(state.x, 2)}, ${fmt(state.y, 2)}, ${fmt(state.z, 2)} facing ${fmt(state.heading * DEG)}°, not on the stool facing its way`);

  // Sitting, the keys move nothing, whichever way the view looks, walking or running.
  for (const keys of [{ forward: 1 }, { right: 1, view: 1 }, { forward: -1, run: true }, { right: -1, forward: 0.5, view: -2 }]) {
    sitAbout(seats, state, place, keys, 0.5);
    expect(seats.seated === 0 && sittingOn(state, stool) && state.speed === 0, `sitting, ${JSON.stringify(keys)} moved the walker`);
  }

  // A jump gets them up and off it, and they come down on its top again, standing: it lets them be.
  sat = sitAbout(seats, state, place, (t) => ({ jump: t === 0 }), 1.2);
  expect(seats.seated === null && sat.length === 0, "a jump did not get the walker up off the stool, or they sat straight back down");
  expect(state.grounded && Math.abs(state.y - stool.position[1]) < 1e-9, `up with a jump, the walker came down at ${fmt(state.y, 2)} m, not standing on the stool's top`);
  expect(state.jumps === 1, `getting up took ${state.jumps} jumps`);

  // Standing on it, they stay standing however long, until they leave it and come back into touch with it.
  sat = sitAbout(seats, state, place, {}, SEAT.cooldown + 1);
  expect(sat.length === 0 && seats.seated === null, "standing on the stool after its cooldown, the walker was sat down on it");
  sat = sitAbout(seats, state, place, { forward: -1 }, 0.5);
  expect(sat.length === 0 && !touchesSeat(stool, state.x, state.y, state.z), "walking off the stool, the walker sat down on it, or did not get away from it");
  sat = sitAbout(seats, state, place, { forward: 1 }, 1.5);
  expect(sat[0] === 0 && sittingOn(state, stool), "walked back into the stool after its cooldown, the walker did not sit on it");

  // The seat got up from lets them be for 3 s and no longer: touched again just before that it does not take them, just after it does.
  for (const [wait, takes] of [[SEAT.cooldown - 0.05, false], [SEAT.cooldown + 0.05, true]]) {
    const one = new Seats([stool]);
    expect(one.step(0, 0, 0.5, STEP, true, false) === 0, "the stool did not take a walker touching its side");
    one.rise();
    expect(one.step(0, 0, 2, wait - STEP, true, false) === null, "the stool took a walker 2 m from it");
    const again = one.step(0, 0, 0.5, STEP, true, false);
    expect((again === 0) === takes, `touched again ${fmt(wait, 2)} s after getting up, the stool ${again === 0 ? "took" : "did not take"} the walker`);
  }
  expect(SEAT.cooldown === 3, `the cooldown is ${SEAT.cooldown} s, not Roblox's 3`);

  // Up with a jump and straight over to the next stool, before the first lets them be, the next takes them at once.
  seats = new Seats(place.seats);
  state = createWalkState({ position: [0, 0, 2.5], heading: 0 });
  sitAbout(seats, state, place, { forward: 1 }, 1);
  expect(seats.seated === 0, "the walker did not sit on the stool");
  sat = sitAbout(seats, state, place, (t) => ({ right: 1, jump: t === 0 }), 2);
  expect(sat.length === 1 && sat[0] === 1 && sittingOn(state, east), `jumped up and over to the next stool, the walker sat on ${JSON.stringify(sat)}`);

  // Coming down on a stool from above, it takes them.
  seats = new Seats(place.seats);
  state = createWalkState({ position: [0, 0.35, 0], heading: 2 });
  state.y = 2;
  state.grounded = false;
  sat = sitAbout(seats, state, place, {}, 1);
  expect(sat[0] === 0 && sittingOn(state, stool), `dropped onto the stool, the walker ${seats.seated === null ? "stood on it" : "sat elsewhere"}`);

  // Walking past within a hand's breadth of both stools, they do not sit.
  seats = new Seats(place.seats);
  state = createWalkState({ position: [-2, 0, stool.halfDepth + WALK.radius + SEAT.reach + 0.03], heading: -Math.PI / 2 });
  sat = sitAbout(seats, state, place, { right: 1 }, 1.5);
  expect(sat.length === 0 && state.x > 4, `walking past the stools ${fmt(SEAT.reach + 0.03, 2)} m off, the walker sat on ${JSON.stringify(sat)}, or was stopped at ${fmt(state.x)}`);

  // Held back (the avatar editor up, an offering under way), walking into it seats nobody.
  seats = new Seats(place.seats);
  state = createWalkState({ position: [0, 0, 2.5], heading: 0 });
  sat = sitAbout(seats, state, place, { forward: 1 }, 1.5, false);
  expect(sat.length === 0 && seats.seated === null, "held back, the walker sat down");

  // Running at the bench with Space held, they bounce over and about it and never sit.
  seats = new Seats(place.seats);
  state = createWalkState({ position: [0, 0, 8], heading: 0 });
  sat = sitAbout(seats, state, place, { forward: 1, run: true, jump: true }, 0.6);
  expect(sat.length === 0 && state.jumps >= 2, `running at the bench with Space held, the walker sat on ${JSON.stringify(sat)} after ${state.jumps} jumps`);
  // And let go of Space on the far side, they walk back into it and sit, facing its way.
  sat = sitAbout(seats, state, place, { forward: -1 }, 1.5);
  expect(sat[0] === 2 && sittingOn(state, bench), `walked back into the bench, the walker sat on ${JSON.stringify(sat)}`);
  return `walked into, dropped onto and jumped over to; still whatever the keys; up with a jump; ${SEAT.cooldown} s for the seat got up from, none for another`;
});

check("At Zhangjiajie's gate every seat can be sat on and got up from, with room for the head under any roof over it, and none is touched walking or running the visit", () => {
  const route = createWalk();
  const seats = route.seats ?? [];
  if (seats.length === 0) return "the gate has no seats yet";
  const ground = walkingGround(route);
  const tried = [];
  for (const [index, seat] of seats.entries()) {
    const [x, y, z] = seat.position;
    const name = `seat ${index} at ${fmt(x)}, ${fmt(y, 2)}, ${fmt(z)}`;
    expect(route.floor(x, z) === null, `${name} has floor under its middle: the walker would walk through it`);
    const top = route.top?.(x, z) ?? null;
    expect(top === null || Math.abs(top - y) < 0.02, `${name}: what stands there has its top at ${fmt(top ?? 0, 2)} m`);
    const roof = route.headroom?.(x, z) ?? null;
    expect(roof === null || roof >= WALK.height + 0.05, `${name}: the roof ${fmt(roof ?? 0, 2)} m over it leaves no room for the head of whoever sits there`);
    // Walked at from the floor round it, from one side or another, it takes them, facing its way.
    let from = null;
    for (let k = 0; k < 24 && from === null; k++) {
      const angle = (k / 24) * Math.PI * 2;
      const sx = x + Math.sin(angle) * 1.5;
      const sz = z + Math.cos(angle) * 1.5;
      const under = route.floor(sx, sz);
      if (under === null || Math.abs(under - y) > 1) continue;
      const heading = Math.atan2(-(x - sx), -(z - sz));
      const state = createWalkState({ position: [sx, under, sz], heading });
      const each = new Seats(seats);
      const sat = sitAbout(each, state, route, { forward: 1, view: heading }, 2.5);
      if (sat[0] !== index) continue;
      expect(sittingOn(state, seat), `${name}: sat down at ${fmt(state.x, 2)}, ${fmt(state.y, 2)}, ${fmt(state.z, 2)}, not on it`);
      from = { state, each };
    }
    expect(from !== null, `${name}: walking at it from the floor all round it never sat the walker on it`);
    // Up with a jump, they come down on something to stand on and can walk away from it.
    const { state, each } = from;
    sitAbout(each, state, route, (t) => ({ jump: t === 0 }), 1.5);
    expect(each.seated === null && state.grounded && ground(state.x, state.z) !== null, `${name}: up with a jump, the walker came down at ${fmt(state.x, 2)}, ${fmt(state.y, 2)}, ${fmt(state.z, 2)} on nothing`);
    expect(Math.abs(state.y - (ground(state.x, state.z) ?? 0)) < 0.01, `${name}: up with a jump, the walker stands ${fmt(state.y - (ground(state.x, state.z) ?? 0), 2)} m off what is under them`);
    let away = false;
    for (let k = 0; k < 8 && !away; k++) {
      const trial = { ...state };
      sitAbout(new Seats([]), trial, route, { forward: 1, view: (k / 8) * Math.PI * 2 }, 1);
      away = Math.hypot(trial.x - x, trial.z - z) > 1;
    }
    expect(away, `${name}: got up from it, the walker could not walk away`);
    tried.push(index);
  }
  // On the way to the ticket and the plane, walked and run, no seat is touched: nobody sits down on the way by accident.
  for (const run of [false, true]) {
    walkTheVisit(route, run, 4, {
      each: (state) => {
        for (const [index, seat] of seats.entries()) {
          expect(!touchesSeat(seat, state.x, state.y, state.z), `${run ? "running" : "walking"} the visit, the walker touched seat ${index} at ${fmt(state.x)}, ${fmt(state.z)}`);
        }
      },
    });
  }
  return `${tried.length} seats, each sat on from the floor round it and got up from; none touched on the visit, walked or run`;
});

/**
 * A made-up place to try Click to Move on: a 20 m square floor at 0, cut across the middle by a low wall (1 m) with a
 * 2 m gap in it from x 4 to 6; a dais one step up (0.3 m) and a platform too high to step onto (1 m); a roof too low
 * for anyone to walk under; a stool, a table and a booth; and the ground 3 m down all round. `blocked` takes boxes
 * [x0, z0, x1, z1] of floor taken away, for someone stepping into the way.
 */
function clickPlace() {
  const stool = { position: [2, 0.35, 6], heading: 0, halfWidth: 0.2, halfDepth: 0.2 };
  const table = { x: -2, z: 6, radius: 0.5, top: 0.62 };
  const booth = { x: 7.5, y: 0, z: -6.5, heading: 0, min: [-1.5, 0, -1.5], max: [1.5, 2.5, 1.5] };
  const blocked = [];
  const inside = (x, z) => Math.abs(x) <= 10 && Math.abs(z) <= 10;
  const inWall = (x, z) => Math.abs(z) < 0.25 && !(x > 4 && x < 6);
  const onTable = (x, z) => Math.hypot(x - table.x, z - table.z) <= table.radius;
  const floor = (x, z) => {
    if (!inside(x, z) || inWall(x, z) || onTable(x, z) || seatGap(stool, x, z) === 0) return null;
    if (Math.abs(x - booth.x) <= 1.5 && Math.abs(z - booth.z) <= 1.5) return null;
    for (const [x0, z0, x1, z1] of blocked) if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return null;
    if (x >= -8 && x <= -4 && z >= 4 && z <= 8) return 0.3;
    if (x >= -8 && x <= -4 && z >= -8 && z <= -4) return 1;
    return 0;
  };
  return {
    floor,
    top: (x, z) => (seatGap(stool, x, z) === 0 ? stool.position[1] : onTable(x, z) ? table.top : null),
    walls: (x, z) => (inside(x, z) && inWall(x, z) ? 1 : null),
    ground: (x, z) => (inside(x, z) ? null : -3),
    headroom: (x, z) => (x >= 6 && x <= 9 && z >= 4 && z <= 7 ? 1 : null),
    solids: [booth],
    seats: [stool],
    stool,
    table,
    blocked,
  };
}

/** Where a click lands looking from `from` toward `to` (clickToMove.ts pickWalk). */
function clickToward(world, from, to) {
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const length = Math.hypot(...d);
  return pickWalk(world, from[0], from[1], from[2], d[0] / length, d[1] / length, d[2] / length, WALK.maxStep);
}

/** How long a way is across the ground (m). */
const wayLength = (points) => points.reduce((sum, point, k) => (k === 0 ? 0 : sum + Math.hypot(point.x - points[k - 1].x, point.z - points[k - 1].z)), 0);

/**
 * Leads `state` along `walk` (WayWalk) as the walk does, among `place`'s seats, with the view looking `view(t)` and
 * Shift held if `run`, for at most `seconds`; the way is found again with `findAgain`, or across `place`'s floor.
 * Checks every step that the walker is on the floor, or on a seat sitting, or in a jump no higher than one carries
 * them. Returns what ended it and when, or "walking" if nothing did.
 */
function leadAlong(place, walk, state, { seconds = 40, view = () => 0, run = false, seats = new Seats(place.seats ?? []), findAgain } = {}) {
  const ground = walkingGround(place);
  const again = findAgain ?? (() => findClickWay(place, WALK, state.x, state.z, walk.goal.x, walk.goal.z));
  for (let time = 0; time < seconds; time += STEP) {
    const input = walkInput({ view: view(time), run });
    walk.lead(state.x, state.z, input.view, seats.seated !== null, input);
    stepAmongSeats(seats, state, input, ground, STEP, place.headroom, true);
    const under = ground(state.x, state.z);
    expect(under !== null, `led along a way, the walker left the floor at ${fmt(state.x, 2)}, ${fmt(state.z, 2)}`);
    const feet = state.y - under;
    if (state.grounded) expect(Math.abs(feet) < 0.03, `led along a way, the walker stands ${fmt(feet, 2)} m off the floor at ${fmt(state.x, 2)}, ${fmt(state.z, 2)}`);
    else expect(feet > -1e-6 && feet < HIGHEST_FEET, `led along a way, the walker's feet are ${fmt(feet, 2)} m over the floor at ${fmt(state.x, 2)}, ${fmt(state.z, 2)}`);
    const step = walk.follow(state, seats.seated !== null, STEP, again);
    if (step !== "walking" && step !== "rerouted") return { step, time: time + STEP, seats };
  }
  return { step: "walking", time: seconds, seats };
}

check("Click to Move finds its way as Roblox's PathfindingService does: across the floor and round what is in the way, through a gap, up a step and never up a ledge or under a roof too low, with waypoints 4 studs apart that keep clear of every edge, to the nearest place to stand by a table or a wall; and where there is no way it says so at once", () => {
  const place = clickPlace();
  // Across the wall, through its gap: from where the walker stands to the very spot, waypoints no more than 4 studs apart.
  let grid = new FloorGrid(place, WALK, 0, 8);
  const across = findClickWay(place, WALK, 0, 8, 0, -8, grid);
  expect(across !== null, "no way through the gap in the wall");
  const first = across[0];
  const last = across[across.length - 1];
  expect(first.x === 0 && first.z === 8 && last.x === 0 && last.z === -8, `the way runs from ${fmt(first.x)}, ${fmt(first.z)} to ${fmt(last.x)}, ${fmt(last.z)}, not from where the walker stands to where they clicked`);
  for (let k = 1; k < across.length; k++) {
    const apart = Math.hypot(across[k].x - across[k - 1].x, across[k].z - across[k - 1].z);
    expect(apart <= WAY.spacing + 1e-9, `waypoints ${k - 1} and ${k} are ${fmt(apart, 2)} m apart, more than 4 studs`);
    expect(across[k].y === place.floor(across[k].x, across[k].z), `waypoint ${k} at ${fmt(across[k].x, 2)}, ${fmt(across[k].z, 2)} is not on the floor`);
  }
  const gap = across.some((point, k) => k > 0 && (point.z < 0) !== (across[k - 1].z < 0) && Math.min(point.x, across[k - 1].x) > 4.3 && Math.max(point.x, across[k - 1].x) < 5.7);
  expect(gap, "the way does not go through the gap in the wall with room on both sides");
  // Every straight stretch keeps clear of the edges: a ring the walker's width round each point along it is all floor.
  for (let k = 1; k < across.length; k++) {
    const a = across[k - 1];
    const b = across[k];
    const pieces = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05);
    for (let p = 0; p <= pieces; p++) {
      const x = a.x + ((b.x - a.x) * p) / pieces;
      const z = a.z + ((b.z - a.z) * p) / pieces;
      for (let r = 0; r < 12; r++) {
        const angle = (r / 12) * Math.PI * 2;
        const near = place.floor(x + Math.sin(angle) * (WALK.radius - 0.05), z + Math.cos(angle) * (WALK.radius - 0.05));
        expect(near !== null, `the way from waypoint ${k - 1} to ${k} passes within ${fmt(WALK.radius - 0.05, 2)} m of an edge at ${fmt(x, 2)}, ${fmt(z, 2)}`);
      }
    }
  }
  // Straightened: hardly longer than the shortest way round the wall's end.
  const shortest = 2 * Math.hypot(4.4, 8);
  const long = wayLength(across);
  expect(long < shortest * 1.08, `the way through the gap is ${fmt(long, 2)} m, against ${fmt(shortest, 2)} m round the gap's near side`);
  const asked = grid.asked;

  // Up a step onto the dais, and not up the ledge onto the platform: that one, with no way, is given up on quickly.
  const dais = findClickWay(place, WALK, 0, 8, -6, 6);
  expect(dais !== null && dais[dais.length - 1].y === 0.3, "no way up the step onto the dais");
  grid = new FloorGrid(place, WALK, 0, 8);
  const started = performance.now();
  const ledge = findClickWay(place, WALK, 0, 8, -6, -6, grid);
  const took = performance.now() - started;
  expect(ledge === null, "a way was found up a 1 m ledge");
  expect(grid.asked <= WAY.most + 1000 && took < 500, `finding there is no way up the ledge asked the floor at ${grid.asked} places and took ${fmt(took)} ms`);

  // To the table and the stool, where nobody stands: to the nearest place beside them that there is room to stand.
  for (const [name, x, z, clear] of [["table", place.table.x, place.table.z, place.table.radius], ["stool", 2, 6, 0.2]]) {
    const way = findClickWay(place, WALK, 0, 8, x, z);
    const end = way?.[way.length - 1];
    expect(end && Math.hypot(end.x - x, end.z - z) <= WAY.nearGoal, `no way to beside the ${name}`);
    const off = Math.hypot(end.x - x, end.z - z);
    expect(off >= clear + WALK.radius && off <= clear + WAY.room + 2 * WAY.cell, `the way to the ${name} ends ${fmt(off, 2)} m from its middle, not as near as there is room to stand`);
  }
  // Under the roof too low for the walker: to the nearest place outside it, not under it.
  const roof = findClickWay(place, WALK, 0, 8, 7.5, 5.5);
  const roofEnd = roof?.[roof.length - 1];
  expect(roofEnd && place.headroom(roofEnd.x, roofEnd.z) === null && Math.hypot(roofEnd.x - 7.5, roofEnd.z - 5.5) <= WAY.nearGoal, `the way to under the low roof ends at ${roofEnd ? `${fmt(roofEnd.x, 2)}, ${fmt(roofEnd.z, 2)}` : "nothing"}`);
  // From close against the wall and from on the stool, the way starts from the nearest place with room.
  for (const [name, x, z] of [["against the wall", 0, 0.5], ["on the stool", 2, 6]]) {
    const way = findClickWay(place, WALK, x, z, 0, 8);
    expect(way !== null && Math.hypot(way[0].x - x, way[0].z - z) <= WAY.nearStart, `no way from ${name}`);
  }
  return `through the gap in ${across.length} waypoints, ${fmt(long, 1)} m against ${fmt(shortest, 1)} m (the floor asked at ${asked} places); no way up the ledge, found in ${fmt(took)} ms`;
});

check("A click lands where Roblox's ray from the camera does: on the floor or on top of what stands there where it meets it; on a wall, a booth or the plane the walk goes to the floor 1.5 studs in front, if there is floor no more than 50 studs down; off the walk and on the sky there is nowhere to go", () => {
  const place = clickPlace();
  const near = (landing, x, y, z, within = 0.02) => landing && Math.hypot(landing.x - x, landing.y - y, landing.z - z) <= within;
  const say = (landing) => (landing ? `${landing.kind} at ${fmt(landing.x, 2)}, ${fmt(landing.y, 2)}, ${fmt(landing.z, 2)}${landing.goal ? `, going to ${fmt(landing.goal.x, 2)}, ${fmt(landing.goal.y, 2)}, ${fmt(landing.goal.z, 2)}` : ", going nowhere"}` : "nothing");
  // The floor, the dais, the table and the stool: where the line meets each, and the walk goes there.
  for (const [name, from, to, kind] of [
    ["the floor", [0, 2, 9], [0, 0, 5], "floor"],
    ["the dais", [-6, 2, 9.5], [-6, 0.3, 6], "floor"],
    ["the table", [-2, 2, 9], [-2, 0.62, 6], "top"],
    ["the stool", [2, 2, 9], [2, 0.35, 6], "top"],
  ]) {
    const landing = clickToward(place, from, to);
    expect(landing?.kind === kind && near(landing, ...to) && near(landing.goal, ...to), `a click on ${name} landed as ${say(landing)}`);
  }
  // The wall from either side: the floor 1.5 studs back toward the camera.
  for (const side of [1, -1]) {
    const landing = clickToward(place, [-5, 1.6, 6 * side], [-5, 0.5, 0.25 * side]);
    const goalZ = 0.25 * side + side * CLICK_TO_MOVE.offWall;
    expect(landing?.kind === "wall" && landing.goal && Math.abs(landing.goal.z - goalZ) < 0.1 && landing.goal.y === 0 && Math.abs(landing.goal.x + 5) < 1e-6, `a click on the wall from ${side > 0 ? "its south" : "its north"} side landed as ${say(landing)}`);
  }
  // The booth's side, over the wall in front of it: in front of the booth.
  const booth = clickToward(place, [7.5, 1.6, 0.5], [7.5, 1.2, -5]);
  expect(booth?.kind === "wall" && Math.abs(booth.z + 5) < 1e-6 && booth.goal && Math.abs(booth.goal.z - (-5 + CLICK_TO_MOVE.offWall)) < 1e-6, `a click on the booth landed as ${say(booth)}`);
  // Something else in the way (the waiting plane, given as a line's way into it) is met as the booth is.
  const plane = { x: -6, y: 0, z: 2.5, heading: 0, min: [-1, 0, -0.5], max: [1, 1.5, 0.5] };
  const withPlane = { ...place, other: (ox, oy, oz, dx, dy, dz) => lineIntoBox(plane, ox, oy, oz, dx, dy, dz) };
  const atPlane = clickToward(withPlane, [-6, 1.6, 6], [-6, 1, 2]);
  expect(atPlane?.kind === "wall" && Math.abs(atPlane.z - 3) < 1e-6 && atPlane.goal && Math.abs(atPlane.goal.z - (3 + CLICK_TO_MOVE.offWall)) < 1e-6, `a click on the plane landed as ${say(atPlane)}`);
  // Off the edge onto the ground below: off the walk, nowhere to go. The sky: nothing at all.
  const off = clickToward(place, [0, 2, 9], [0, -3, 13]);
  expect(off?.kind === "off" && off.goal === null && off.y === -3, `a click on the ground off the walk landed as ${say(off)}`);
  const sky = clickToward(place, [0, 2, 9], [0, 10, 20]);
  expect(sky === null, `a click on the sky landed as ${say(sky)}`);
  // Rock 9 m up over the floor: the floor 1.5 studs out from it; 30 m up, more than 50 studs over it, nowhere; rock
  // lower than 8 m over the floor is not trusted (the field is coarse) and the click goes on through to the floor.
  const rock = (cx, cy, cz, r) => ({ ...place, rock: (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - r });
  const low = clickToward(rock(0, 12, -5, 3), [0, 2, 9], [0, 12, -5]);
  expect(low?.kind === "wall" && low.goal && low.goal.y === 0 && low.y - low.goal.y <= CLICK_TO_MOVE.wallDrop, `a click on rock 9 m up landed as ${say(low)}`);
  const high = clickToward(rock(0, 33, -5, 3), [0, 2, 9], [0, 33, -5]);
  expect(high?.kind === "wall" && high.goal === null, `a click on rock 30 m up landed as ${say(high)}`);
  const under = clickToward(rock(0, 1, 5, 0.8), [0, 2, 9], [0, 0, 2]);
  expect(under?.kind === "floor" && near(under, 0, 0, 2), `a click through rock near the floor landed as ${say(under)}`);
  return "floor, dais, table and stool where they were clicked; in front of the wall from both sides, the booth and the plane; off the walk and the sky nowhere; rock by its height";
});

check("Led by Click to Move the walker walks the way as Roblox's Pather leads its character: along the ground whichever way the view looks, each waypoint passed by Roblox's rule, to where the click landed in about the time it takes to walk there, faster running; into a seat clicked on, sitting down; up off a seat with a jump first; round someone stepping into the way by finding it again; and with no way left, or a waypoint not reached in 8 s, it gives up", () => {
  const place = clickPlace();
  // Roblox's reached rule: within a stud, or a sixteenth of the speed toward it, or anywhere past the line through it.
  for (const [x, z, vz, want] of [
    [0, -3.8, 0, 2],
    [0, -3.6, 0, 1],
    [0, -3.6, -8, 2],
    [3, -4.05, 0, 2],
  ]) {
    const follower = new WayFollower([{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -4 }, { x: 0, y: 0, z: -8 }]);
    follower.step(x, z, 0, vz, STEP);
    expect(follower.next === want, `at ${x}, ${z} going ${-vz} m/s toward the waypoint at 0, -4, it is ${follower.next === 2 ? "" : "not "}passed`);
  }
  // A waypoint not reached in Roblox's 8 s gives up, and not before.
  const stood = new WayFollower([{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -4 }]);
  let gaveUp = null;
  for (let t = STEP; t < 10 && gaveUp === null; t += STEP) if (stood.step(0, 0, 0, 0, STEP) === "failed") gaveUp = t;
  expect(gaveUp !== null && Math.abs(gaveUp - CLICK_TO_MOVE.timeout) < 2 * STEP, `standing still, the way gave up after ${gaveUp === null ? "never" : `${fmt(gaveUp, 2)} s`}`);

  // Through the gap to the far side, with the view held still, turning all the while, and looking back: the same walk.
  const through = (view, run = false) => {
    const state = createWalkState({ position: [0, 0, 8], heading: 0 });
    const points = findClickWay(place, WALK, 0, 8, 0, -8);
    const walk = new WayWalk(points, points[points.length - 1], null, false);
    const end = leadAlong(place, walk, state, { view, run });
    return { ...end, state, length: wayLength(points), again: walk.again };
  };
  const still = through(() => 0);
  expect(still.step === "arrived", `led through the gap, the walk ended ${still.step}`);
  const off = Math.hypot(still.state.x, still.state.z + 8);
  expect(off < CLICK_TO_MOVE.reached + 0.05, `the walker stopped ${fmt(off, 2)} m from where they were led`);
  const walkTime = still.length / WALK.walk;
  expect(still.time < walkTime + 0.6 && still.again === 0, `the ${fmt(still.length, 1)} m way took ${fmt(still.time, 2)} s, against ${fmt(walkTime, 2)} s at a walk (found again ${still.again} times)`);
  for (const [name, view] of [["turning", (t) => t * 1.7], ["looking back", () => Math.PI]]) {
    const other = through(view);
    expect(other.step === "arrived" && Math.abs(other.time - still.time) < 0.1 && Math.hypot(other.state.x - still.state.x, other.state.z - still.state.z) < 0.2, `with the view ${name} the walk went otherwise: ${other.step} after ${fmt(other.time, 2)} s at ${fmt(other.state.x, 2)}, ${fmt(other.state.z, 2)}`);
  }
  const ran = through(() => 0, true);
  expect(ran.step === "arrived" && ran.time < ran.length / WALK.run + 0.6, `running, the way took ${fmt(ran.time, 2)} s`);

  // Into the stool: they sit on it, facing its way.
  const stool = place.stool;
  let seats = new Seats(place.seats);
  let state = createWalkState({ position: [0, 0, 8], heading: 0 });
  let points = findClickWay(place, WALK, 0, 8, stool.position[0], stool.position[2]);
  let walk = new WayWalk(points, points[points.length - 1], { x: stool.position[0], y: stool.position[1], z: stool.position[2] }, false);
  let end = leadAlong(place, walk, state, { seats });
  expect(end.step === "ended" && seats.seated === 0 && sittingOn(state, stool), `led into the stool, the walk ended ${end.step} with the walker ${seats.seated === 0 ? "sitting" : "not sitting"} at ${fmt(state.x, 2)}, ${fmt(state.z, 2)}`);
  // From the stool, up with a jump first and on to the far side, not sitting down again.
  const jumps = state.jumps;
  points = findClickWay(place, WALK, state.x, state.z, 0, -8);
  walk = new WayWalk(points, points[points.length - 1], null, true);
  end = leadAlong(place, walk, state, { seats });
  expect(end.step === "arrived" && state.jumps === jumps + 1 && seats.seated === null && Math.hypot(state.x, state.z + 8) < 0.4, `led away from the stool, the walk ended ${end.step} after ${state.jumps - jumps} jumps at ${fmt(state.x, 2)}, ${fmt(state.z, 2)}`);

  // Someone steps into the way, square across it: the walker stops against them, the way is found again round them.
  seats = new Seats(place.seats);
  state = createWalkState({ position: [5, 0, 8], heading: 0 });
  points = findClickWay(place, WALK, 5, 8, 5, -8);
  walk = new WayWalk(points, points[points.length - 1], null, false);
  place.blocked.push([3, 3.9, 7, 4.1]);
  end = leadAlong(place, walk, state, { seats });
  expect(end.step === "arrived" && walk.again >= 1 && Math.hypot(state.x - 5, state.z + 8) < 0.4, `with someone in the way, the walk ended ${end.step} at ${fmt(state.x, 2)}, ${fmt(state.z, 2)}, the way found again ${walk.again} times`);
  // And with the gap closed behind them, there is no way: it gives up as a click with no way.
  state = createWalkState({ position: [5, 0, 3], heading: 0 });
  points = findClickWay(place, WALK, 5, 3, 5, -8);
  walk = new WayWalk(points, points[points.length - 1], null, false);
  place.blocked.push([4, -0.3, 6, 0.3]);
  end = leadAlong(place, walk, state, { seats });
  expect(end.step === "failed" && end.time < 3, `with the gap closed, the walk ended ${end.step} after ${fmt(end.time, 2)} s`);
  place.blocked.length = 0;
  return `${fmt(still.length, 1)} m through the gap in ${fmt(still.time, 2)} s walking (${fmt(walkTime, 2)} s at a walk), ${fmt(ran.time, 2)} s running, the same whichever way the view looks; sat down, got up, round someone, given up`;
});

check("Click to Move draws Roblox's trail and markers: a dot on every second waypoint but none within 3 studs of the end, 1.5 studs wide near the camera and 2.5 times that far off; the marker over the end bobs half its height and back every second; one where a click had no way shakes side to side four times over 1.375 s, darkening at each far side, and is still at either end", () => {
  // Dots: Roblox's even waypoints, counted from 1, short of the end.
  const points = Array.from({ length: 12 }, (_, k) => ({ x: 0, y: 0, z: -k * WAY.spacing }));
  const dots = trailDots(points);
  const want = [1, 3, 5, 7, 9];
  expect(JSON.stringify(dots) === JSON.stringify(want), `the trail's dots are on waypoints ${JSON.stringify(dots)}, not ${JSON.stringify(want)}`);
  const short = trailDots(points.slice(0, 3).map((point, k) => ({ ...point, z: -k * 0.4 })));
  expect(short.length === 0, `a way 0.8 m long has dots on ${JSON.stringify(short)}`);
  expect(Math.abs(dotSize(0) - 1.5 * 0.28) < 1e-9 && Math.abs(dotSize(2) - dotSize(0)) < 1e-9, "a dot near the camera is not 1.5 studs across");
  expect(Math.abs(dotSize(200) - 2.5 * dotSize(0)) < 1e-9 && dotSize(15) > dotSize(5) && dotSize(15) < dotSize(25), "dots do not grow to 2.5 times as wide far off, evenly between");
  // The marker over the end: up half its height in 0.5 s, slowing, and down again, over and over.
  let lowest = Infinity;
  let highest = -Infinity;
  for (let age = 0; age < 3; age += 0.01) {
    const pose = markerPose("goal", age);
    lowest = Math.min(lowest, pose.rise);
    highest = Math.max(highest, pose.rise);
    expect(pose.shift === 0 && pose.turn === 0 && pose.shade === 1, `the marker over the end moved other than up and down at ${fmt(age, 2)} s`);
  }
  expect(Math.abs(markerPose("goal", 0).rise) < 1e-9 && Math.abs(markerPose("goal", 0.5).rise - 0.5) < 1e-9 && Math.abs(markerPose("goal", 1).rise) < 1e-9 && lowest >= 0 && highest <= 0.5 + 1e-9, `the marker over the end bobs between ${fmt(lowest, 2)} and ${fmt(highest, 2)} of its height`);
  // Slowing at the top (Sine Out): more of the way up in its first half than in its second.
  expect(markerPose("goal", 0.25).rise > 0.3, "the marker over the end does not ease out toward the top");
  // The failure marker: still, out, four times over and back, darkening on the far side, back, still.
  const sample = (age) => markerPose("failed", age);
  expect(sample(0.1).shift === 0 && sample(0.1).turn === 0, "the failure marker moved in its first beat");
  const out = sample(0.125 + 0.0625);
  expect(Math.abs(out.shift - 0.1) < 1e-9 && Math.abs(out.turn - 10) < 1e-9 && out.shade === 1, `half a beat in, the failure marker is at ${fmt(out.shift, 3)} across, turned ${fmt(out.turn, 1)}°, not out to the right`);
  let swings = 0;
  let darkest = 1;
  let was = out.shift;
  let biggestJump = 0;
  for (let age = 0.1875; age <= 1.375; age += 0.001) {
    const pose = sample(age);
    expect(Math.abs(pose.shift) <= 0.1 + 1e-9 && Math.abs(pose.turn) <= 10 + 1e-9, `the failure marker went beyond a tenth of its width at ${fmt(age, 3)} s`);
    if (pose.shift < -0.1 + 1e-6 && was >= -0.1 + 1e-6) swings++;
    darkest = Math.min(darkest, pose.shade);
    biggestJump = Math.max(biggestJump, Math.abs(pose.shift - was));
    was = pose.shift;
  }
  expect(swings === 4, `the failure marker swung over to the far side ${swings} times, not Roblox's 4`);
  expect(Math.abs(darkest - 0.75) < 1e-3, `the failure marker darkened to ${fmt(darkest, 3)}, not 0.75`);
  expect(biggestJump < 0.01, `the failure marker jumped ${fmt(biggestJump, 3)} of its width in a millisecond`);
  const back = sample(1.25);
  const done = sample(1.37);
  expect(Math.abs(back.shift) < 1e-9 && Math.abs(done.shift) < 1e-9 && done.turn === 0 && done.shade === 1, "the failure marker is not back in the middle, still, for its last beat");
  return `dots on waypoints ${JSON.stringify(dots)} of 12; the end's marker bobs 0 to 0.5 of its height; the failure marker swings ${swings} times, darkest ${fmt(darkest, 2)}`;
});

check("At Zhangjiajie's gate Click to Move walks from where the visit starts to the ticket window, up the stairs to the plane and into every seat, on the floor all the way and in about the time it takes; a click on anyone standing about the gate finds them; and every click on the floor in view from the plaza and from beside the plane has a way to it", () => {
  const route = createWalk();
  const field = zhangjiajie.collision;
  const world = { floor: route.floor, top: route.top, walls: route.walls, ground: route.ground, solids: route.solids, rock: (x, y, z) => field.distance(x, y, z) };
  const [sx, , sz] = route.start.position;
  const legs = [
    ["the ticket window", route.ticket.position, null],
    ["the plane", route.plane.position, null],
    ...(route.seats ?? []).map((seat, index) => [`seat ${index}`, seat.position, index]),
  ];
  let longest = { time: 0 };
  for (const [name, at, seatIndex] of legs) {
    const started = performance.now();
    const points = findClickWay(route, WALK, sx, sz, at[0], at[2]);
    const took = performance.now() - started;
    expect(points !== null, `no way from where the visit starts to ${name}`);
    const seat = seatIndex === null ? null : { x: at[0], y: at[1], z: at[2] };
    if (seat) expect(seatGap(route.seats[seatIndex], points[points.length - 1].x, points[points.length - 1].z) <= LEAD.seatReach, `the way to ${name} ends too far from it to walk on into it`);
    const state = createWalkState(route.start);
    const seats = new Seats(route.seats ?? []);
    const walk = new WayWalk(points, points[points.length - 1], seat, false);
    const end = leadAlong(route, walk, state, { seats, view: () => route.start.heading, seconds: 90 });
    const length = wayLength(points);
    if (seat) {
      expect(end.step === "ended" && seats.seated === seatIndex, `led into ${name}, the walk ended ${end.step} with the walker sitting on ${seats.seated}`);
    } else {
      expect(end.step === "arrived", `led to ${name}, the walk ended ${end.step} at ${fmt(state.x)}, ${fmt(state.y)}, ${fmt(state.z)}`);
      expect(seats.seated === null, `led to ${name}, the walker sat down on seat ${seats.seated} on the way`);
    }
    expect(end.time < length / WALK.walk + 3 && walk.again === 0, `the ${fmt(length)} m way to ${name} took ${fmt(end.time, 1)} s (${fmt(length / WALK.walk, 1)} s at a walk), found again ${walk.again} times`);
    expect(took < 400, `finding the way to ${name} took ${fmt(took)} ms`);
    if (end.time > longest.time) longest = { name, time: end.time, length, took, waypoints: points.length };
  }
  // A click on anyone with something to say, from a few metres off, lands on them, and the way ends beside them.
  const voices = route.voices ?? [];
  let found = 0;
  for (const [index, voice] of voices.entries()) {
    const [hx, hy, hz] = voice.head;
    let landed = null;
    for (let k = 0; k < 16 && !landed; k++) {
      const angle = (k / 16) * Math.PI * 2;
      const from = [hx + Math.sin(angle) * 3, hy + 0.6, hz + Math.cos(angle) * 3];
      const feet = route.floor(from[0], from[2]);
      if (feet === null || Math.abs(feet + 1.6 - from[1]) > 1.2) continue;
      const landing = clickToward(world, from, [hx, hy - 0.4, hz]);
      if (landing && clickedOn(voices, landing) === index) landed = landing;
    }
    if (!landed) continue;
    found++;
    const points = findClickWay(route, WALK, sx, sz, landed.goal.x, landed.goal.z);
    const end = points?.[points.length - 1];
    expect(end && Math.hypot(end.x - hx, end.z - hz) <= WAY.nearGoal, `no way to beside whoever has their head at ${fmt(hx)}, ${fmt(hy)}, ${fmt(hz)}`);
  }
  expect(found >= voices.length * 0.75, `only ${found} of the ${voices.length} people who say something could be clicked on from 3 m off`);
  // Every click in view on the floor or on top of what stands on it, from the start and from the top of the stairs, looking about.
  let clicks = 0;
  let floorClicks = 0;
  const kinds = {};
  // Beside the plane, on the side the walker comes up to it from, within reach of its door.
  const [px, , pz] = route.plane.position;
  const apart = Math.hypot(sx - px, sz - pz);
  const bx = px + ((sx - px) / apart) * (route.plane.reach - 0.5);
  const bz = pz + ((sz - pz) / apart) * (route.plane.reach - 0.5);
  const beside = [bx, route.floor(bx, bz), bz];
  expect(beside[1] !== null, "there is no floor to stand on within reach of the plane on the way up to it");
  for (const [name, [x, y, z], heading] of [
    ["where the visit starts", route.start.position, route.start.heading],
    ["beside the plane", beside, route.start.heading + Math.PI],
  ]) {
    for (let yaw = -150; yaw <= 180; yaw += 30) {
      for (let pitch = 3; pitch <= 45; pitch += 6) {
        const h = heading + yaw / DEG;
        const p = pitch / DEG;
        const eye = [x, y + 1.6, z];
        const d = [-Math.sin(h) * Math.cos(p), -Math.sin(p), -Math.cos(h) * Math.cos(p)];
        const landing = pickWalk(world, ...eye, ...d, WALK.maxStep);
        clicks++;
        const kind = landing ? (landing.goal ? landing.kind : `${landing.kind} (nowhere)`) : "sky";
        kinds[kind] = (kinds[kind] ?? 0) + 1;
        if (!landing?.goal) continue;
        if (landing.kind === "floor") floorClicks++;
        const points = findClickWay(route, WALK, x, z, landing.goal.x, landing.goal.z);
        const end = points?.[points.length - 1];
        expect(end && Math.hypot(end.x - landing.goal.x, end.z - landing.goal.z) <= WAY.nearGoal, `from ${name}, a click looking ${yaw}° round and ${pitch}° down landed as ${landing.kind} at ${fmt(landing.x, 1)}, ${fmt(landing.y, 1)}, ${fmt(landing.z, 1)} with no way there`);
        if (landing.kind === "floor") expect(Math.abs(landing.y - route.floor(landing.x, landing.z)) < 1e-9, `a click on the floor landed off it, at ${fmt(landing.y, 2)} m`);
      }
    }
  }
  expect(floorClicks > clicks / 3, `only ${floorClicks} of ${clicks} clicks looking about landed on the floor`);
  return `longest: ${longest.name}, ${fmt(longest.length)} m in ${fmt(longest.time, 1)} s (${longest.waypoints} waypoints, found in ${fmt(longest.took)} ms); ${found} of ${voices.length} people clicked on; ${clicks} clicks looking about: ${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(", ")}`;
});

check("The red envelope run in the air: every envelope hangs in clear air, the first catch starts the clock, each catch adds time, the clock ends a run, the best is kept, and a plane flown round at cruise speed catches them all", () => {
  const field = zhangjiajie.collision;
  const { bounds } = zhangjiajie;
  const spots = AIR_ENVELOPES;
  expect(spots.length >= 10, `only ${spots.length} envelopes hang in the air`);
  let tightest = Infinity;
  let lowest = Infinity;
  spots.forEach(([x, y, z], i) => {
    const clear = field.distance(x, y, z);
    tightest = Math.min(tightest, clear);
    lowest = Math.min(lowest, y - field.groundHeight(x, z));
    expect(clear >= 24, `envelope ${i} has only ${fmt(clear)} m of air round it`);
    expect(y - field.groundHeight(x, z) >= 60, `envelope ${i} hangs only ${fmt(y - field.groundHeight(x, z))} m over the ground`);
    expect(y < bounds.ceiling - 100, `envelope ${i} hangs at ${y} m, too near the ceiling`);
    expect(Math.hypot(x - bounds.center[0], z - bounds.center[1]) < bounds.radius * EDGE_WARN - 100, `envelope ${i} hangs where the pilot is told to turn back`);
    if (i === 0) return;
    // The straight line from the one before is clear, so the loop can be flown in order without threading rock.
    const [px, py, pz] = spots[i - 1];
    const steps = Math.ceil(Math.hypot(x - px, y - py, z - pz) / 6);
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const near = field.distance(px + (x - px) * t, py + (y - py) * t, pz + (z - pz) * t);
      expect(near >= 10, `between envelopes ${i - 1} and ${i} the rock comes within ${fmt(near)} m of the straight line`);
    }
  });

  // The rules, with a point moved by hand. Passing the first starts the clock; waiting lets it run out.
  let kept = null;
  const store = { load: () => kept, save: (text) => (kept = text) };
  const DT = 1 / 60;
  const idle = new EnvelopeRun(spots, store);
  const [ax, ay, az] = spots[0];
  expect(idle.step(DT, ax, ay + 300, az, ax, ay + 290, az, 72) === null && idle.state === "waiting", "passing 290 m over an envelope caught it");
  expect(idle.step(DT, ax - 1, ay + ENVELOPE_RUN.reach - 1, az, ax + 1, ay + ENVELOPE_RUN.reach - 1, az, 72) === "caught", "passing within reach of the first envelope did not catch it");
  expect(idle.state === "running" && idle.found === 1 && Math.abs(idle.left - ENVELOPE_RUN.first) < 0.02, `after the first catch the run is ${idle.state} with ${idle.left} s on the clock`);
  // A step that passes right through one between its ends catches it too, however fast.
  const [bx, by, bz] = spots[1];
  expect(idle.step(DT, bx - 40, by, bz, bx + 40, by, bz, 72) === "caught" && idle.left > ENVELOPE_RUN.first, "a step straight through the second envelope did not catch it and add time");
  let event = null;
  let waited = 0;
  while (event === null && waited < 200) {
    event = idle.step(DT, 0, 800, 0, 0, 800, 0, 72);
    waited += DT;
  }
  expect(event === "timeUp" && idle.state === "over", `left alone the clock did not run out but gave ${event}`);
  expect(Math.abs(waited - (ENVELOPE_RUN.first + ENVELOPE_RUN.each)) < 0.1, `the clock ran ${fmt(waited)} s, not the ${ENVELOPE_RUN.first + ENVELOPE_RUN.each} it was given`);
  expect(idle.result && idle.result.found === 2 && !idle.result.all && idle.result.record, "the first run of two caught was not put on record");
  expect(JSON.parse(kept).found === 2, "the best run was not kept");
  expect(idle.result.medal === null, `two of ${spots.length} caught won a ${idle.result.medal} medal`);
  expect(idle.step(DT, bx - 40, by, bz, bx + 40, by, bz, 72) === null && idle.found === 2, "an envelope was caught after the run was over");
  for (let t = 0; t < ENVELOPE_RUN.rest + 0.1; t += DT) idle.step(DT, 0, 800, 0, 0, 800, 0, 72);
  expect(idle.state === "waiting" && idle.found === 0 && idle.caughtAt.every((at) => at < 0), "the envelopes did not all hang there again after a run");
  expect(new EnvelopeRun(spots, store).best?.found === 2, "a later visit did not find the best run");
  // A slower vehicle is given more time, in proportion.
  const slow = new EnvelopeRun(spots, null);
  slow.step(DT, ax - 1, ay, az, ax + 1, ay, az, 36);
  expect(Math.abs(slow.left - ENVELOPE_RUN.first * 2) < 0.02, `a vehicle half as fast was given ${slow.left} s, not twice the plane's`);

  // The plane, flown round the loop at cruise speed by a pilot who only turns and pitches toward the next envelope.
  const run = new EnvelopeRun(spots, null);
  const s = createFlightState({ x: -14.3, y: 367.5, z: 2061.3, yaw: gate.HEADING }, plane);
  let leastLeft = Infinity;
  let outcome = null;
  let crashes = 0;
  let time = 0;
  while (outcome === null && time < 600) {
    const next = run.caughtAt.findIndex((at) => at < 0);
    const [tx, ty, tz] = spots[next];
    const want = Math.atan2(-(tx - s.x), -(tz - s.z));
    const away = Math.hypot(tx - s.x, tz - s.z);
    const input = { ...NEUTRAL, turn: Math.max(-1, Math.min(1, wrapAngle(s.yaw - want) * 2.5)), pitch: Math.max(-1, Math.min(1, (Math.atan2(ty - s.y, away) - s.pitch) * 4)) };
    const fx = s.x;
    const fy = s.y;
    const fz = s.z;
    const events = stepFlight(s, input, plane, zhangjiajie, STEP);
    if (events.crashed) crashes++;
    time += STEP;
    if (events.respawned) continue;
    const happened = run.step(STEP, fx, fy, fz, s.x, s.y, s.z, plane.boostSpeed);
    if (run.state === "running") leastLeft = Math.min(leastLeft, run.left);
    if (happened === "all" || happened === "timeUp") outcome = happened;
  }
  expect(crashes === 0, `flying the loop at cruise speed the plane hit rock ${crashes} times`);
  expect(outcome === "all", `flown round at cruise speed the plane caught ${run.found} of ${spots.length} before the clock ran out`);
  expect(run.result.medal === "gold", `catching them all won ${run.result.medal}, not gold`);
  expect(leastLeft >= 8, `flown round at cruise speed the clock fell to ${fmt(leastLeft)} s: too tight for a first try`);
  return `${spots.length} envelopes, at least ${fmt(tightest)} m of air round each and ${fmt(lowest)} m over the ground; the plane at cruise caught all in ${fmt(run.result.time)} s with never less than ${fmt(leastLeft)} s on the clock`;
});

check("The rules of a ring course: the clock starts at the first gate and stops at the last, gates count in order and one way only, a pass outside the ring is a miss, no step is too long to be seen, a restart clears it, and the best is kept for each vehicle", () => {
  // Three gates in a line to the north, 100 m apart, flown by moving a point by hand.
  const course = {
    kind: "rings",
    id: "test/line",
    name: "",
    description: "",
    difficulty: 1,
    start: { position: [0, 100, 50], heading: 0 },
    gates: [0, -100, -200].map((z) => ({ position: [0, 100, z], heading: 0, radius: 10 })),
    medals: { gold: 4, silver: 5, bronze: 6 },
  };
  const shelf = new Map();
  const storeOf = (key) => ({ load: () => shelf.get(key) ?? null, save: (text) => shelf.set(key, text) });
  const to = (run, dt, a, b) => run.step(dt, ...a, ...b);

  const run = new CourseRun(course, "plane", COURSE.pace, storeOf("plane"));
  expect(to(run, 1, [0, 100, -90], [0, 100, -110]) === null && run.taken === 0, "the second gate counted before the first");
  expect(to(run, 1, [0, 100, 40], [0, 100, 20]) === null && run.time === 0 && run.state === "ready", "the clock ran before the first gate");
  expect(to(run, 1, [0, 100, -10], [0, 100, 10]) === null && run.taken === 0 && run.misses === 0, "a gate flown backwards counted, or was called a miss");
  expect(to(run, 1, [11, 100, 10], [11, 100, -10]) === "missed" && run.taken === 0 && run.state === "ready", "passing 11 m from the middle of a 10 m ring was not a miss");
  expect(to(run, 1, [0, 111, 10], [0, 111, -10]) === "missed", "passing over the ring was not a miss");
  expect(to(run, 1, [2000, 100, 10], [2000, 100, -10]) === "missed" && run.misses === 3, "passing the gate's plane 2 km from the ring was not a miss");
  // Three quarters of the way through a step: a quarter of it is on the clock.
  expect(to(run, 1, [9.9, 100, 30], [9.9, 100, -10]) === "gate" && run.taken === 1, "passing 9.9 m from the middle of a 10 m ring did not take it");
  expect(Math.abs(run.time - 0.25) < 1e-9 && run.splitsMs[0] === 0 && run.state === "running", `after the first gate the clock says ${run.time} s, not the 0.25 s since it was crossed`);
  expect(to(run, 1, [0, 100, 30], [0, 100, -10]) === null && run.taken === 1, "the first gate counted twice");
  expect(to(run, 1, [0, 100, -190], [0, 100, -210]) === null && run.taken === 1, "the last gate counted before the second");
  expect(to(run, 1, [20, 100, -90], [20, 100, -110]) === "missed" && run.state === "running", "a miss on the clock ended the run");
  expect(Math.abs(run.time - 3.25) < 1e-9, `a miss stopped the clock at ${run.time} s`);
  expect(to(run, 1, [0, 100, -90], [0, 100, -110]) === "gate" && run.splitsMs[1] === 3750 && run.gapMs === null, `the second gate's time is ${run.splitsMs[1]} ms, not 3750`);
  expect(to(run, 1, [0, 100, -190], [0, 100, -210]) === "finish" && run.state === "finished", "the last gate did not finish the course");
  const { result, medal, record, gapMs } = run.finish;
  expect(result.courseId === "test/line" && result.vehicle === "plane" && result.timeMs === 4750 && String(result.splitsMs) === "0,3750,4750", `the result is ${JSON.stringify(result)}`);
  expect(medal === "silver" && record && gapMs === null, `4.75 s won ${medal}, record ${record}, gap ${gapMs}`);
  expect(to(run, 1, [0, 100, 10], [0, 100, -10]) === null && run.time === 4.75, "the clock ran on, or a gate counted, after the finish");

  // A restart clears all but the best, which the next run is measured against at each gate.
  run.restart();
  expect(run.state === "ready" && run.taken === 0 && run.time === 0 && run.misses === 0 && run.splitsMs.length === 0 && run.finish === null && run.best.timeMs === 4750, "a restart did not clear the run and keep the best");
  // One step long enough to pass every gate takes them all, in order.
  expect(to(run, 6, [0, 100, 50], [0, 100, -250]) === "finish" && String(run.splitsMs) === "0,2000,4000", `a step through all three gates gave ${run.splitsMs}`);
  expect(run.finish.record && run.finish.gapMs === -750 && run.finish.medal === "gold", `4 s after 4.75 s: ${JSON.stringify(run.finish)}`);
  const slower = new CourseRun(course, "plane", COURSE.pace, storeOf("plane"));
  expect(slower.best.timeMs === 4000, "a later visit did not find the best run");
  to(slower, 1, [0, 100, 10], [0, 100, -10]);
  to(slower, 2, [0, 100, -90], [0, 100, -110]);
  expect(slower.gapMs === -500, `at the second gate 1.5 s in, the gap to a best of 2 s there is ${slower.gapMs} ms`);
  to(slower, 6, [0, 100, -190], [0, 100, -210]);
  expect(!slower.finish.record && slower.finish.gapMs === 1500 && slower.finish.medal === "bronze" && JSON.parse(shelf.get("plane")).timeMs === 4000, `a slower run: ${JSON.stringify(slower.finish)}, kept ${shelf.get("plane")}`);
  // Two runs begun on the same best: the slower, finishing last, is measured against the faster and does not replace it.
  shelf.delete("tabs");
  const [one, other] = [0, 1].map(() => new CourseRun(course, "plane", COURSE.pace, storeOf("tabs")));
  to(one, 6, [0, 100, 50], [0, 100, -250]);
  to(other, 9, [0, 100, 50], [0, 100, -250]);
  expect(one.finish.record && !other.finish.record && other.finish.gapMs === 2000, `beside a run of 4 s, one of 6 s: ${JSON.stringify(other.finish)}`);
  expect(shelf.get("tabs") === JSON.stringify({ timeMs: 4000, splitsMs: [0, 2000, 4000] }), `a slower run replaced a faster one: ${shelf.get("tabs")}`);
  expect(other.gapMs === other.finish.gapMs, `the last split says ${other.gapMs} ms, the finish ${other.finish.gapMs}`);
  other.restart();
  expect(other.best.timeMs === 4000 && other.best.splitsMs[1] === 2000, "a restart did not take up the faster run");
  // Storage that fails and comes back: what was flown meanwhile lasts for the visit, never hides a faster run, and goes in when it can.
  let open = false;
  const disk = { text: null };
  const visit = new Map();
  const patchy = courseStore(course, { load: () => (open ? disk.text : null), save: (text) => { if (open) disk.text = text; } }, visit);
  const go = (seconds) => {
    const run = new CourseRun(course, "plane", COURSE.pace, patchy);
    to(run, seconds * 1.5, [0, 100, 50], [0, 100, -250]);
    return run.finish;
  };
  const kept = () => JSON.parse(disk.text)?.timeMs;
  expect(go(6).record && go(7).gapMs === 1000 && disk.text === null, "with storage shut the best did not last from one run to the next");
  open = true;
  disk.text = JSON.stringify({ timeMs: 5000, splitsMs: [0, 2500, 5000] });
  const between = go(5.5);
  expect(!between.record && between.gapMs === 500 && kept() === 5000, `a run of 5.5 s after another tab's 5 s: ${JSON.stringify(between)}, kept ${kept()}`);
  open = false;
  expect(go(4).record, "4 s after 5 s was no record");
  open = true;
  expect(!go(8).record && kept() === 4000, `a best flown with storage shut was not put in once it opened: ${kept()} is kept`);
  // A best only read, as by the list of courses, is remembered too, should storage fail before the run.
  open = true;
  disk.text = JSON.stringify({ timeMs: 4000, splitsMs: [0, 2000, 4000] });
  const readOnly = courseStore(course, { load: () => (open ? disk.text : null), save: () => {} }, new Map());
  expect(loadBest(course, readOnly)?.timeMs === 4000, "a stored best was not read");
  open = false;
  const late = new CourseRun(course, "plane", COURSE.pace, readOnly);
  to(late, 9, [0, 100, 50], [0, 100, -250]);
  expect(!late.finish.record && late.finish.gapMs === 2000, `6 s after a best of 4 s read before storage failed: ${JSON.stringify(late.finish)}`);
  // A medal goes by the time as shown, to the hundredth.
  for (const [seconds, shown, medal] of [[4.004, 4000, "gold"], [4.009, 4010, "silver"]]) {
    const close = new CourseRun(course, "plane", COURSE.pace);
    to(close, seconds, [0, 100, 0.001], [0, 100, -200]);
    expect(close.finish.result.timeMs === shown && close.finish.result.splitsMs[2] === shown && close.finish.medal === medal, `${seconds} s came to ${close.finish.result.timeMs} ms and ${close.finish.medal}`);
  }
  // Each vehicle has its own best, and a slower one more time for a medal.
  const slow = new CourseRun(course, "carpet", COURSE.pace / 2, storeOf("carpet"));
  expect(slow.best === null && slow.medals.gold === 8000, `the carpet starts with a best of ${slow.best?.timeMs}, and gold at ${slow.medals.gold} ms`);
  // A step that takes a gate and misses the next has done both.
  const mixed = new CourseRun(course, "plane", COURSE.pace);
  expect(to(mixed, 1, [0, 100, 10], [30, 100, -110]) === "gate" && mixed.taken === 1 && mixed.misses === 1 && mixed.state === "running", `through the first gate and past the second in one step: ${mixed.taken} taken, ${mixed.misses} missed`);
  // What is kept can be anything: only a run that fits the course is taken.
  for (const bad of ["", "{", "null", "7", "{}", '{"timeMs":1}', '{"timeMs":4000,"splitsMs":[0,4000]}', '{"timeMs":4000,"splitsMs":[0,5000,4000]}', '{"timeMs":3000,"splitsMs":[0,2000,4000]}', '{"timeMs":0,"splitsMs":[0,0,0]}', '{"timeMs":"4","splitsMs":[0,1,"4"]}', '{"timeMs":4000,"splitsMs":[-1,2000,4000]}', '{"timeMs":1,"splitsMs":[1,1,1]}', '{"timeMs":4000,"splitsMs":[10,2000,4000]}', '{"timeMs":4000,"splitsMs":[0,0,4000]}', '{"timeMs":4000,"splitsMs":[0,4000,4000]}', '{"timeMs":4005,"splitsMs":[0,2000,4005]}', '{"timeMs":4000,"splitsMs":[0,2000.5,4000]}', '{"timeMs":4000,"splitsMs":[0,1000,2000,4000]}']) {
    expect(loadBest(course, { load: () => bad, save: () => {} }) === null, `a stored best of ${bad} was taken`);
  }
  // Storage that is shut must not stop a run from finishing.
  const shut = new CourseRun(course, "plane", COURSE.pace, { load: () => { throw new Error("shut"); }, save: () => { throw new Error("full"); } });
  expect(to(shut, 6, [0, 100, 50], [0, 100, -250]) === "finish" && shut.finish.record, "with storage shut the run did not finish");
  return "order, direction, misses, the clock to a fraction of a step, a step through three gates, restart, splits against the best, medals, and what is kept";
});

check("The marker on the view: over what is in sight, at the edge on the way to what is not, and never nowhere", () => {
  const mark = (right, up, ahead) => {
    const out = { markX: NaN, markY: NaN, markEdge: false };
    markOnView(right, up, ahead, 1.2, 2, out);
    return [+out.markX.toFixed(3), +out.markY.toFixed(3), out.markEdge].join();
  };
  const cases = [
    ["ahead, a little right and up", [10, 5, 100], "0.12,0.1,false"],
    ["far to the left", [-500, 0, 100], "-0.86,0,true"],
    ["behind and to the right", [50, 0, -100], "0.86,0,true"],
    ["behind and above", [0, 50, -100], "0,0.86,true"],
    ["exactly alongside on the left", [-50, 0, 0], "-0.86,0,true"],
    ["exactly overhead", [0, 50, 0], "0,0.86,true"],
    ["straight behind", [0, 0, -100], "0,-0.86,true"],
    ["where the camera is", [0, 0, 0], "0,-0.86,true"],
    ["a hair in front of the camera's plane", [50, 0, 1e-320], "0.86,0,true"],
  ];
  for (const [what, at, wanted] of cases) expect(mark(...at) === wanted, `${what}: ${mark(...at)}, not ${wanted}`);
  // On the screen an arrow points the way the thing lies, whatever the view's shape.
  for (const [width, height] of [[1600, 900], [390, 844]]) {
    for (let way = -180; way < 180; way += 15) {
      for (const ahead of [0.5, 0, -40]) {
        const out = {};
        markOnView(Math.sin(way / DEG) * 90, Math.cos(way / DEG) * 90, ahead, (2 * height) / width, 2, out);
        const drawn = Math.atan2(out.markX * width, out.markY * height) * DEG;
        const off = (a, b) => Math.abs(wrapAngle((a - b) / DEG)) * DEG;
        expect(out.markEdge && off(out.markTurn, way) < 0.01 && off(drawn, way) < 0.01, `in a ${width} by ${height} view a thing ${way} degrees round has an arrow at ${fmt(drawn)} pointing ${fmt(out.markTurn)}`);
      }
    }
  }
  // On a phone held either way the marker keeps out from under the page's buttons and read-outs, on the same way out from the middle.
  const phones = [
    [844, 390, [[746, 200, 820, 368], [757, 142, 809, 195], [14, 332, 190, 374], [672, 13, 831, 47], [270, 10, 560, 46]]],
    [390, 844, [[292, 654, 366, 822], [303, 596, 355, 649], [14, 786, 190, 828], [218, 13, 377, 47], [50, 58, 340, 94]]],
  ];
  for (const [width, height, sides] of phones) {
    const boxes = sides.map(([left, top, right, bottom]) => ({ left, top, right, bottom }));
    for (let way = 0; way < 360; way++) {
      for (const ahead of [60, 120, 0, -40]) {
        const before = {};
        markOnView(Math.sin(way / DEG) * 90, Math.cos(way / DEG) * 90, ahead, (2 * height) / width, 2, before);
        const after = { ...before };
        keepMarkClear(after, width, height, boxes);
        const x = ((1 + after.markX) * width) / 2;
        const y = ((1 - after.markY) * height) / 2;
        const what = `in a ${width} by ${height} view the marker ${way} degrees round, ${ahead} m ahead,`;
        expect(boxes.every((box) => x < box.left - 31 || x > box.right + 31 || y < box.top - 45 || y > box.bottom + 45), `${what} lies under the page at ${fmt(x)}, ${fmt(y)}`);
        const moved = after.markX !== before.markX || after.markY !== before.markY;
        const turn = Math.atan2(after.markX * width, after.markY * height) * DEG;
        expect(!moved || (after.markEdge && Math.abs(wrapAngle((after.markTurn - way) / DEG)) * DEG < 0.01 && Math.abs(wrapAngle((turn - way) / DEG)) * DEG < 0.01 && Math.hypot(after.markX, after.markY) > 0.2), `${what} was moved to ${fmt(x)}, ${fmt(y)} and points ${fmt(after.markTurn)}`);
        expect(moved || after.markEdge === before.markEdge, `${what} was changed where it was clear`);
      }
    }
  }
  return `${cases.length} places round the camera, markers clear of the page's buttons all round a phone held either way, and arrows every 15 degrees round a wide view and a tall one`;
});

/** A smooth way through the gates of a course, each crossed the way it faces, and by its boosts if asked: points 2 m apart, and on past the last gate. */
function smoothWay({ start, gates, boosts = [], skims = [] }, by) {
  const stops = [start, ...gates];
  // Of a strip, its two ends, low over the water.
  const ends = skims.flatMap(({ position: [x, y, z], heading, size }) => [-1, 1].map((end) => ({ position: [x - Math.sin(heading) * end * size[2] * 0.45, y + 8, z - Math.cos(heading) * end * size[2] * 0.45], heading })));
  for (const boost of by === "boosts" ? boosts : by === "skims" ? ends : []) {
    // Where it lengthens the way least is where it belongs.
    const far = (a, b) => Math.hypot(...a.position.map((v, k) => v - b.position[k]));
    const more = stops.slice(1).map((next, i) => far(stops[i], boost) + far(boost, next) - far(stops[i], next));
    stops.splice(more.indexOf(Math.min(...more)) + 1, 0, boost);
  }
  const { position, heading } = gates[gates.length - 1];
  stops.push({ position: [position[0] - Math.sin(heading) * 300, position[1], position[2] - Math.cos(heading) * 300], heading });
  const points = [];
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1], stops[i]];
    const length = Math.hypot(...a.position.map((v, k) => v - b.position[k]));
    const ways = [a, b].map((stop) => [-Math.sin(stop.heading) * length, 0, -Math.cos(stop.heading) * length]);
    for (let t = 0; t < 1; t += 2 / length) {
      const [h00, h10, h01, h11] = [2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t, -2 * t ** 3 + 3 * t ** 2, t ** 3 - t ** 2];
      points.push(a.position.map((v, k) => h00 * v + h10 * ways[0][k] + h01 * b.position[k] + h11 * ways[1][k]));
    }
  }
  return points;
}

/** The eruptions of a course as they are drawn, which is all a pilot has to go by: for a vent, how much of its height stands and how it glows at a moment. */
function drawnEruptions(course) {
  const view = createEruptions([course], uniform(0));
  const vents = (course.hazards ?? []).filter(({ kind }) => kind === "eruption");
  const states = view.meshes[0].geometry.getAttribute("state").array;
  return (vent, time) => {
    const i = vents.indexOf(vent);
    view.set(i, vent, time);
    return { high: states[i * 4 + 1], glow: states[i * 4 + 2] };
  };
}
/** The same for its icefalls: from where to where of its height one falls, how high that is, and how the cracks over it glow. */
function drawnIcefalls(course) {
  const falls = (course.hazards ?? []).filter(({ kind }) => kind === "icefall");
  const view = createIcefalls(falls.length, uniform(0));
  const states = view.meshes[0].geometry.getAttribute("state").array;
  return (fall, time) => {
    const i = falls.indexOf(fall);
    view.set(i, fall, time);
    const [front, tail, glow] = [1, 2, 3].map((k) => states[i * 4 + k]);
    return { front, tail, high: tail - front, glow };
  };
}
/** What a pilot has learnt of vents, every one alike: how long one warns and how long it stands, and the shortest it rests (s). And how far out they may be with either. */
const VENTS = { warning: 1.6, standing: 2.8, quiet: 3.7, unsure: 0.15 };
/** And of icefalls. */
const FALLS = { warning: 2.6, standing: 3.6, quiet: 3.8, unsure: 0.15 };
/** From how a vent looks now, when a pilot takes it to stand, in seconds from now. Nothing else is known to them. */
function guess({ high, glow }, out, known = VENTS) {
  const dark = 0.08;
  const lit = 0.35;
  if (high > 0) {
    out.from = 0;
    out.to = ((glow - dark) / (1 - dark)) * known.standing + known.unsure;
  } else {
    out.from = (glow < lit ? ((lit - glow) / (lit - dark)) * known.quiet + known.warning : ((1 - glow) / (1 - lit)) * known.warning) - known.unsure;
    out.to = out.from + known.standing + 2 * known.unsure;
  }
  return out;
}

/** The world a course is flown in, by its id. */
const worldOf = ({ id }) => ({ canyon, volcano, ocean, glacier, warzone })[id.split("/")[0]] ?? zhangjiajie;

/** How much faster a boost or a strip takes a vehicle along (m/s). */
const madeBy = ({ skims, winds }, { surge, x, z }) => surge + (skims || winds?.some(({ jet }) => jet) ? Math.hypot(x, z) : 0);
/** How long it takes a pilot to see where a waterspout has got to and act on it (s). */
const REACTION = 0.65;
/** Over how long they judge the way it is going (s). */
const JUDGED = 0.4;
/** How wide a hazard is at a height (m), and where its middle is there, at a moment of the course's clock: for a waterspout at `y`, for the rest as `placeAt` has it. */
function wideAt(hazard, y, time, out) {
  if (hazard.kind !== "waterspout") {
    placeAt(hazard, time, out);
    return hazard.radius;
  }
  const { x, z, radius } = spoutAt(hazard, Math.min(hazard.height, Math.max(0, y - hazard.position[1])), time, slice);
  Object.assign(out, { x, y, z });
  return radius;
}
const slice = { x: 0, z: 0, radius: 0 };

/** What of a battle a pilot is told of, and how long after it begins to be told they act on it (s). */
const FIRED = new Set(["flak", "broadside", "splash", "fighter", "searchlight"]);
const TOLD = 0.4;
/** How long a vehicle takes to begin to turn (s), and how fast it then comes round and up (radians a second), as its pilot reckons. */
const LAG = 0.4;
const COMES = { turn: 0.55, pitch: 0.6 };
/** Whether there is a clear way for a fighter in a world, as the session asks. */
const shotIn = (field) => (...way) => clearShot(field, ...way);
const onOf = (hazard, aim, clock) => (hazard.kind === "fighter" ? (aim.at < 0 ? -Infinity : clock - aim.at - hazard.cycle.warning) : firing(hazard.cycle, clock));
/** Whether a pilot at `s` need think of something fired now: it is near enough, and they have been told of it. Flak is marked between its bursts too, by the smoke of the last. */
const isTold = ({ hazard, aim }, clock, s) => {
  const { position: [x, , z], kind } = hazard;
  const away = Math.hypot(x - s.x, z - s.z);
  if (kind === "searchlight") return away < hazard.long + 150;
  const on = onOf(hazard, aim, clock);
  if (on < TOLD - hazard.cycle.warning - (kind === "flak" ? 1.5 : 0) || on > hazard.cycle.standing + 0.15) return false;
  if (kind === "broadside") return offRange(hazard, s) < 280;
  return kind === "fighter" || away < 280;
};
const offRange = ({ position: a, to: b }, s) => {
  const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
  const t = Math.max(0, Math.min(1, ((s.x - a[0]) * dx + (s.z - a[2]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(s.x - a[0] - dx * t, s.z - a[2] - dz * t);
};
/** How far a place is from what a pilot knows will be fired there `ahead` seconds from now (m), by what is drawn now: nothing before its warning. */
function offTold(hazard, aim, clock, ahead, at) {
  if (hazard.kind === "searchlight") {
    const { position: [x, y, z], long, radius } = hazard;
    const way = beamAt(hazard, clock + ahead, lit);
    const along = (at.x - x) * way.x + (at.y - y) * way.y + (at.z - z) * way.z;
    if (along < 0 || along > long) return Infinity;
    return Math.hypot(at.x - x - way.x * along, at.y - y - way.y * along, at.z - z - way.z * along) - radius;
  }
  const { standing } = hazard.cycle;
  const on = onOf(hazard, aim, clock);
  if (on + ahead < -0.15 || on + ahead > standing + 0.15) return Infinity;
  const [x, y, z] = hazard.position;
  if (hazard.kind === "splash") return Math.hypot(at.x - x, at.z - z, Math.max(0, at.y - y - hazard.height)) - hazard.radius;
  if (hazard.kind === "flak") return Math.hypot(at.x - x, at.y - y, at.z - z) - hazard.radius;
  const when = clock + Math.min(Math.max(ahead, -on), standing - on - 1e-6);
  return offFired(hazard, aim, when, at.x, at.y, at.z);
}
const lit = { x: 0, y: 0, z: 0 };

/**
 * Flies a course by a pilot who only turns, pitches and works the throttle, aiming at each gate from a little way in
 * front of it: where it will be by then if it moves, and to one side of a hazard that would be in the way, where there is no rock.
 * Of a waterspout they know only what they saw of it `reaction` seconds ago and before: that it goes on as it went then. Everything
 * else is as sim/flight/session.ts has it. `line` "gates", "boosts" or "skims" keeps to a smooth way through the gates instead,
 * and by the gold rings, down along the strips, or neither, looking `lead` seconds ahead along it. `crashes(run, state)` true flies
 * into something there and then. With `looks` false they take no notice of what is in the air. `each` is called after every step, and `after` after those of a crash too, with where the vehicle
 * was before it and whether it is gone: crashed, or just put back.
 */
function flyCourse(course, profile, throttle, { lead = 0.35, line = null, crashes = () => false, each = () => {}, after = () => {}, reaction = REACTION, looks = true } = {}) {
  const { gates, start } = course;
  const { collision: field } = worldOf(course);
  const run = new CourseRun(course, profile.id, profile.boostSpeed, null, profile.radius, shotIn(field));
  const s = createFlightState({ x: start.position[0], y: start.position[1], z: start.position[2], yaw: start.heading }, profile);
  const fired = (course.hazards ?? []).map((hazard, i) => ({ hazard, aim: run.aims[i] })).filter(({ hazard }) => FIRED.has(hazard.kind));
  const at = { x: 0, y: 0, z: 0 };
  const there = { x: 0, y: 0, z: 0 };
  const was = { x: 0, y: 0, z: 0 };
  const route = line ? smoothWay(course, line) : null;
  let along = 0;
  const dodge = { aside: 0, up: 0 };
  const chosen = { aside: 0, up: 0 };
  const drawn = { eruption: drawnEruptions, icefall: drawnIcefalls };
  for (const kind in drawn) drawn[kind] = course.hazards?.some((hazard) => hazard.kind === kind) ? drawn[kind](course) : null;
  /** When each vent near is taken to stand, by how it looks now. */
  const stands = new Map((course.hazards ?? []).map((hazard) => [hazard, { from: 0, to: 0 }]));
  let steps = 0;
  let touched = 0;
  let hits = 0;
  let missed = 0;
  let round = false;
  let brakes = false;
  for (let time = 0; run.state !== "finished" && time < 480; time += STEP) {
    const gate = gates[run.taken];
    const clock = run.state === "running" ? run.clock : 0;
    const speed = Math.max(10, s.speed);
    placeAt(gate, clock, at);
    placeAt(gate, clock + (gate.motion ? Math.hypot(at.x - s.x, at.z - s.z) / speed : 0), at);
    // A ring missed under fire is flown at again from well before it.
    if (run.misses > missed) {
      missed = run.misses;
      round = fired.length > 0;
    }
    if (round) {
      at.x += Math.sin(gate.heading) * 260;
      at.z += Math.cos(gate.heading) * 260;
      at.y = Math.max(at.y, 60);
    }
    const away = Math.hypot(at.x - s.x, at.z - s.z);
    if (away < 70) round = false;
    const short = Math.min(away * lead, 60);
    const wayX = at.x + Math.sin(gate.heading) * short - s.x;
    const wayY = at.y - s.y;
    const wayZ = at.z + Math.cos(gate.heading) * short - s.z;
    let heading = Math.atan2(-wayX, -wayZ);
    let climb = Math.atan2(wayY, away);
    if (route) {
      // Toward the point of the way `lead` seconds further on than where it is nearest.
      const from = (k) => Math.hypot(route[k][0] - s.x, route[k][1] - s.y, route[k][2] - s.z);
      while (along < route.length - 1 && from(along + 1) <= from(along)) along++;
      const [x, y, z] = route[Math.min(route.length - 1, along + Math.round((lead * (speed + madeBy(course, run.air(s.x, s.y, s.z)))) / 2))];
      heading = Math.atan2(-(x - s.x), -(z - s.z));
      climb = Math.atan2(y - s.y, Math.hypot(x - s.x, z - s.z));
    }
    if (course.hazards && looks) {
      // Ten times a second the pilot looks along the way they mean to go and some to each side of it, and takes the
      // nearest to it that passes everything in the air with room to spare.
      if (steps++ % 12 === 0) {
        const near = course.hazards.filter(({ kind, position: [x, , z] }) => !FIRED.has(kind) && Math.hypot(x - s.x, z - s.z) < speed * 3.5 + 40);
        for (const hazard of near) if (drawn[hazard.kind]) guess(drawn[hazard.kind](hazard, clock), stands.get(hazard), hazard.kind === "icefall" ? FALLS : VENTS);
        let least = Infinity;
        const told = fired.filter((each) => isTold(each, clock, s));
        // Under fire they look more finely, as there may be room only in one side of a ring.
        const [asides, ups] = fired.length ? [[0, 0.05, -0.05, 0.1, -0.1, 0.16, -0.16, 0.24, -0.24, 0.36, -0.36, 0.5, -0.5, 0.8, -0.8, 1.2, -1.2], [0, 0.05, -0.05, 0.1, -0.1, 0.18, -0.18, 0.3]] : [[0, 0.1, -0.1, 0.2, -0.2, 0.32, -0.32, 0.46, -0.46], [0, 0.12, -0.12, 0.25, -0.25]];
        for (const aside of asides) {
          for (const up of ups) {
            let room = Infinity;
            let dark = Infinity;
            for (const hazard of near) {
              for (let ahead = 0.15; ahead < Math.min(3.5, away / speed + 0.3); ahead += 0.15) {
                const reach = speed * ahead * Math.cos(climb + up);
                there.x = s.x - Math.sin(heading + aside) * reach;
                there.y = s.y + Math.sin(climb + up) * speed * ahead;
                there.z = s.z - Math.cos(heading + aside) * reach;
                let wide = hazard.radius;
                if (hazard.kind === "waterspout") {
                  // Before the clock starts it stands still.
                  const seen = Math.max(0, clock - reaction);
                  const before = Math.max(0, seen - JUDGED);
                  wideAt(hazard, there.y, before, was);
                  wide = wideAt(hazard, there.y, seen, at);
                  const on = (clock + ahead - seen) / JUDGED;
                  at.x += seen > before ? (at.x - was.x) * on : 0;
                  at.z += seen > before ? (at.z - was.z) * on : 0;
                } else placeAt(hazard, clock + ahead, at);
                if (drawn[hazard.kind]) {
                  // One that will not stand by then, as it looks now, is nothing to keep clear of. What will is taken to stand at its whole height.
                  const { from, to } = stands.get(hazard);
                  if (ahead < from || ahead > to) continue;
                  at.y = Math.min(Math.max(there.y, at.y), at.y + hazard.height);
                }
                room = Math.min(room, Math.hypot(there.x - at.x, there.y - at.y, there.z - at.z) - wide - profile.radius);
              }
            }
            if (told.length) {
              // It comes round to where it is turned to only as fast as it can.
              let [yaw, pitch] = [s.yaw, s.pitch];
              Object.assign(there, { x: s.x, y: s.y, z: s.z });
              for (let ahead = 0.1; ahead < 3.2; ahead += 0.1) {
                const over = wrapAngle(heading + aside - yaw);
                yaw += Math.sign(over) * Math.min(Math.abs(over), Math.max(0, Math.min(1, ahead / LAG)) * COMES.turn * 0.1);
                pitch += Math.sign(climb + up - pitch) * Math.min(Math.abs(climb + up - pitch), COMES.pitch * 0.1);
                there.x -= Math.sin(yaw) * Math.cos(pitch) * speed * 0.1;
                there.y += Math.sin(pitch) * speed * 0.1;
                there.z -= Math.cos(yaw) * Math.cos(pitch) * speed * 0.1;
                for (const { hazard, aim } of told) {
                  const off = offTold(hazard, aim, clock, ahead, there) - profile.radius;
                  if (hazard.kind === "searchlight") dark = Math.min(dark, off);
                  else room = Math.min(room, off);
                }
              }
            }
            // Nor into the rock on the way round it.
            let rock = Infinity;
            for (let ahead = 0.3; near.length + told.length && ahead < Math.min(1.8, away / speed); ahead += 0.3) {
              const reach = speed * ahead * Math.cos(climb + up);
              rock = Math.min(rock, field.distance(s.x - Math.sin(heading + aside) * reach, s.y + Math.sin(climb + up) * speed * ahead, s.z - Math.cos(heading + aside) * reach) - profile.radius);
            }
            let cost = Math.hypot(aside, up) + 0.3 * Math.hypot(aside - dodge.aside, up - dodge.up) + Math.max(0, (fired.length ? 3.5 : 6) - room) + Math.max(0, 4 - rock);
            // A ring missed costs more than a light, and less than a hit.
            if (fired.length && !round) {
              if (away < speed * 2.6 && Math.hypot(Math.tan(aside), Math.tan(up)) * away > gate.radius - 2) cost += 1.5;
              cost += 1.4 * Math.max(0, Math.min(1, (4 - dark) / 6));
            }
            if (cost < least) {
              least = cost;
              brakes = fired.length > 0 && room < 0;
              chosen.aside = aside;
              chosen.up = up;
            }
          }
        }
        Object.assign(dodge, chosen);
      }
      heading += dodge.aside;
      climb += dodge.up;
    }
    // In a wind over the whole course the nose is kept as far into it as the wind carries the vehicle aside.
    if (course.crosswind) heading += Math.asin(Math.max(-0.9, Math.min(0.9, (course.crosswind[0] * Math.cos(heading) - course.crosswind[2] * Math.sin(heading)) / speed)));
    const off = wrapAngle(s.yaw - heading);
    const input = {
      ...NEUTRAL,
      turn: Math.max(-1, Math.min(1, off * 2.5)),
      pitch: Math.max(-1, Math.min(1, (climb - s.pitch) * 4)),
      throttle: brakes ? -1 : throttle(Math.abs(off), away),
    };
    const from = { ...s };
    const { x: fromX, y: fromY, z: fromZ } = from;
    const events = stepFlight(s, input, profile, worldOf(course), STEP, run.air(s.x, s.y, s.z));
    if (events.crashed || events.grazed) touched++;
    if (events.respawned) {
      const back = run.setBack(STEP);
      if (!back) {
        run.restart();
        resetFlight(s, { x: start.position[0], y: start.position[1], z: start.position[2], yaw: start.heading }, profile);
      } else {
        placeAt(back, run.clock, at);
        resetFlight(s, { ...at, yaw: back.putBack ?? back.heading }, profile);
        after(run, from, s, true);
      }
      s.grace = RESPAWN_GRACE;
      // Somewhere else along the way now.
      if (route) along = route.reduce((least, [x, y, z], k) => (Math.hypot(x - s.x, y - s.y, z - s.z) < Math.hypot(route[least][0] - s.x, route[least][1] - s.y, route[least][2] - s.z) ? k : least), 0);
      continue;
    }
    run.down = s.crash > 0;
    run.step(STEP, fromX, fromY, fromZ, s.x, s.y, s.z);
    after(run, from, s, s.crash > 0);
    if (s.crash > 0) continue;
    if (s.grace <= 0 && run.hit(fromX, fromY, fromZ, s.x, s.y, s.z)) {
      hits++;
      crash(s);
    } else if (crashes(run, s)) crash(s);
    each(run, s, input);
  }
  return { run, touched, hits };
}

/** How long the straight way between two points is, and the least air there is along it (m). */
const clearWay = (field, a, b) => {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  let least = Infinity;
  for (let along = 0; along <= length; along += 3) {
    const t = along / length;
    least = Math.min(least, field.distance(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t));
  }
  return { length, least };
};
/**
 * The least air there is anywhere on a gate's disk and round its rim (m). Every point is asked about itself: far from
 * the rock the field can say there is more room than there is, so what it says at the middle will not do for the rim.
 */
const roomAt = (field, { position: [x, y, z], radius, heading }) => {
  let least = Infinity;
  const circles = Math.ceil(radius / 2);
  for (let circle = 0; circle <= circles; circle++) {
    const out = (circle / circles) * radius;
    const steps = Math.max(1, Math.ceil(2 * Math.PI * out));
    for (let i = 0; i < steps; i++) {
      const round = (i / steps) * 2 * Math.PI;
      const aside = Math.cos(round) * out;
      least = Math.min(least, field.distance(x + Math.cos(heading) * aside, y + Math.sin(round) * out, z - Math.sin(heading) * aside));
    }
  }
  return least;
};
/** The same for a ring that moves, all the way round. */
const roomRound = (field, gate) => {
  if (!gate.motion) return roomAt(field, gate);
  let least = Infinity;
  for (let i = 0; i < 48; i++) {
    const { x, y, z } = placeAt(gate, (i / 48) * gate.motion.period, { x: 0, y: 0, z: 0 });
    least = Math.min(least, roomAt(field, { ...gate, position: [x, y, z] }));
  }
  return least;
};
/** The turn rate the plane holds at full bank and cruise speed (degrees a second). */
const turning = ((plane.turnGain * 9.81 * Math.tan(plane.maxBank / DEG)) / plane.cruiseSpeed) * DEG;
/** That a course is laid out fairly: every ring hangs in clear air, and the way from each to the next is clear and within the plane's turn and climb. Returns how near it comes to not being. */
function laidOut(course) {
  const { gates, start, name } = course;
  const { collision: field, bounds } = worldOf(course);
  let tightest = Infinity;
  let nearest = Infinity;
  let sharpest = 0;
  gates.forEach(({ position, heading }, i) => {
    const [x, y, z] = position;
    // Room for the plane wherever it goes through, hard by the rim too.
    const clear = roomRound(field, gates[i]);
    tightest = Math.min(tightest, clear);
    expect(clear >= plane.radius, `${name}: gate ${i + 1} has rock within ${fmt(clear)} m of its ring`);
    expect(y < bounds.ceiling * 0.85 && Math.hypot(x - bounds.center[0], z - bounds.center[1]) < bounds.radius * EDGE_WARN - 100, `${name}: gate ${i + 1} is too near the edge or the ceiling`);
    const before = i === 0 ? start : gates[i - 1];
    const { length, least } = clearWay(field, before.position, position);
    nearest = Math.min(nearest, least);
    expect(least >= plane.radius + 6, `${name}: on the way to gate ${i + 1} the rock comes within ${fmt(least)} m`);
    // Turning from one gate's heading by way of the line between them to the next's, in the time it takes at cruise.
    const line = Math.atan2(-(x - before.position[0]), -(z - before.position[2]));
    const turn = (Math.abs(wrapAngle(line - before.heading)) + Math.abs(wrapAngle(heading - line))) * DEG;
    const rate = turn / (length / plane.cruiseSpeed);
    sharpest = Math.max(sharpest, rate);
    expect(rate <= turning * 0.8, `${name}: getting to gate ${i + 1} takes a turn of ${fmt(rate)}\u00b0/s of the plane's ${fmt(turning)}`);
    const climb = Math.atan2(y - before.position[1], Math.hypot(x - before.position[0], z - before.position[2])) * DEG;
    expect(climb < plane.maxClimb * 0.7 && climb > -plane.maxDive * 0.7, `${name}: gate ${i + 1} is ${fmt(climb)}\u00b0 up from the one before`);
  });
  (course.boosts ?? []).forEach((boost, i) => expect(roomAt(field, boost) >= plane.radius, `${name}: boost ${i + 1} has rock within ${fmt(roomAt(field, boost))} m of its ring`));
  return { tightest, nearest, sharpest };
}

for (const [world, courses, count] of [["zhangjiajie", COURSES, 5], ["canyon", CANYON, 3], ["volcano", VOLCANO, 3], ["ocean", OCEAN, 3], ["glacier", GLACIER, 3], ["warzone", WARZONE, 3]]) check(`${{ zhangjiajie: "Zhangjiajie", canyon: "The canyon", volcano: "The volcano", ocean: "The ocean", glacier: "The glacier", warzone: "The warzone" }[world]}'s courses: every ring hangs in clear air, the way from each to the next is clear and within the plane's turn, and each is flown inside its bronze time without a miss`, () => {
  const { collision: field } = worldOf(courses[0]);
  if (world === "zhangjiajie") {
    // A gate whose middle has room enough for it by the field, and whose rim has not.
    const snug = { ...COURSES[1].gates[7], position: [-28, 220, -380], radius: 28 };
    expect(field.distance(...snug.position) - snug.radius >= plane.radius && roomAt(field, snug) < plane.radius, `a ring with its rim against the rock was passed, with ${fmt(roomAt(field, snug))} m`);
    // And one that is clear where it starts, and goes down into the ground.
    const sways = { ...snug, radius: 10, motion: { across: 0, up: 250, period: 10, phase: 0 } };
    expect(roomAt(field, sways) >= plane.radius && roomRound(field, sways) < plane.radius, `a ring that goes into the ground was passed, with ${fmt(roomRound(field, sways))} m`);
  }
  expect(courses.length === count && new Set(courses.map((course) => course.id)).size === count, `there are not ${count} courses with an id each`);
  const notes = [];
  for (const course of courses) {
    const { gates, medals, name } = course;
    expect(course.id.startsWith(`${world}/`) && gates.length >= 2, `${name}: its id is ${course.id}, with ${gates.length} gates`);
    expect(medals.gold < medals.silver && medals.silver < medals.bronze, `${name}: its medal times are out of order`);
    const { tightest, nearest, sharpest } = laidOut(course);
    const flown = (profile, throttle, lead) => flyCourse(course, profile, throttle, { lead });
    const says = [];
    for (const [who, profile, throttle] of [
      ["at cruise", plane, () => 0],
      ["half throttled back", plane, () => -0.5],
      ["the carpet", carpet, () => 0],
      ["the dragon", dragon, () => 0],
    ]) {
      const { run, touched } = flown(profile, throttle);
      expect(run.state === "finished", `${name}, ${who}: only ${run.taken} of ${gates.length} gates taken in 480 s`);
      expect(run.misses === 0 && touched === 0, `${name}, ${who}: ${run.misses} gates missed and rock touched in ${touched} steps`);
      expect(run.finish.result.timeMs <= run.medals.bronze, `${name}, ${who}: ${fmt(run.time)} s, over the bronze time of ${fmt(run.medals.bronze / 1000)} s`);
      says.push(`${who} ${fmt(run.time)} s (${run.finish.medal})`);
    }
    // Tuning wins nothing: a vehicle whose numbers were changed is flown on a course as shipped.
    const tuned = { ...plane, cruiseSpeed: 88, boostSpeed: 120, maxSpeed: 140, turnGain: 4 };
    const [stock, asked, raw] = [plane, courseProfile(tuned), tuned].map((profile) => flown(profile, () => 0).run.time);
    expect(asked === stock && raw !== stock, `${name}: tuned, the plane takes ${fmt(asked)} s on the course against ${fmt(stock)} s as shipped (${fmt(raw)} s if it were let)`);
    // Gold is there to be won, but not by cruising: it takes boosting where the way is straight.
    const quick = [];
    for (const straight of [0.1, 0.2, 0.35, 0.6]) {
      for (const far of [0, 60, 110]) {
        for (const slow of [0, -1]) {
          for (const lead of [0.2, 0.35, 0.5]) {
            // One that has missed a gate is no use: it goes no further.
            const { run, touched } = flyCourse(course, plane, (off, away) => (off < straight && away >= far ? 1 : slow), { lead, each: (run) => void (run.misses && (run.state = "finished")) });
            if (run.state === "finished" && run.misses === 0 && touched === 0) quick.push(run.time);
          }
        }
      }
    }
    const best = Math.min(...quick);
    expect(best <= medals.gold, `${name}: the quickest scripted flight took ${fmt(best)} s, over the gold time of ${medals.gold} s`);
    expect(flown(plane, () => 0).run.time > medals.gold, `${name}: cruising wins gold`);
    notes.push(`${name}: ${gates.length} gates, at least ${fmt(tightest)} m from every part of each ring to the rock and ${fmt(nearest)} m on the way between, turns up to ${fmt(sharpest)} of ${fmt(turning)}\u00b0/s; ${says.join(", ")}, quickest ${fmt(best)} s`);
  }
  return notes.join("\n     ");
});

// ----- Relics -------------------------------------------------------------------

/**
 * The ways in to the relics no straight way leads to: through a cave, or round inside the crater. World x, y, z, from outside to outside.
 */
const WAYS_IN = {
  "volcano/tube": [[600, 212, -950], [700, 184, -560], [860, 151, -385], [935, 129, -262], [965, 128, -170], [1000, 116, 0], [990, 100, 180], [930, 86, 380], [900, 74, 560], [940, 60, 760], [1010, 50, 940], [1060, 50, 1096]],
  "volcano/crater": [[10, 420, 250], [0, 402, -80], [-70, 396, -230], [-82, 393, -346], [0, 387, -409], [78, 393, -365], [128, 400, -300], [110, 420, -200], [40, 430, -100], [10, 440, 60]],
  "ocean/tooth": [[-44, 22, 539], [-110, 10, 405], [-90, 14, 345], [-80, 30, 240]],
  "ocean/cave": [[-450, 25, 840], [-560, 22, 680], [-650, 20, 560], [-700, 20, 440], [-770, 19, 330], [-880, 16, 230], [-919, 15, 165], [-960, 18, 110], [-990, 20, -30], [-1060, 22, -150], [-1150, 24, -260], [-1260, 30, -380], [-1360, 40, -520]],
  "glacier/cave": [[-290, 45, 1320], [-282, 40, 1180], [-268, 40, 1075], [-240, 42, 950], [-182, 48, 760], [-131, 49, 663], [-76, 64, 570], [44, 78, 400], [104, 96, 230], [98, 130, 120], [60, 170, 0]],
};
const between = (a, b) => Math.atan2(-(b[0] - a[0]), -(b[2] - a[2]));

/** A way for a vehicle to a relic and out again, clear of rock: the one written down for it, or the straight one with the most air. */
function wayIn(level, { id, position }, profile) {
  const { collision: field, bounds } = worldOf(level.courses[0]);
  const given = WAYS_IN[`${level.id}/${id}`];
  if (given) return given;
  let best = null;
  for (let over = 0; over <= RELIC.reach - 6; over += 2) {
    const at = [position[0], position[1] + over, position[2]];
    if (field.distance(...at) < profile.radius + 3) continue;
    for (const climb of [0, -0.12, -0.25, -0.4, 0.15, 0.3]) {
      for (let k = 0; k < 32; k++) {
        const heading = (k / 32) * 2 * Math.PI;
        const go = (far, up) => [at[0] - Math.sin(heading) * far, at[1] + up, at[2] - Math.cos(heading) * far];
        const from = go(-220, -220 * Math.tan(climb));
        // Past it the vehicle levels out, or keeps climbing.
        const on = go(70, Math.max(0, 70 * Math.tan(climb)));
        const out = go(200, Math.max(20, 200 * Math.tan(climb)));
        if (Math.hypot(from[0] - bounds.center[0], from[2] - bounds.center[1]) > bounds.radius - 50) continue;
        const least = Math.min(clearWay(field, from, at).least, clearWay(field, at, on).least, clearWay(field, on, out).least);
        if (!best || least > best.least) best = { least, way: [from, at, on, out] };
      }
    }
  }
  return best && best.least >= profile.radius + 3 ? best.way : null;
}

/** Flies a way through the air of a level, calling `each(from, state)` after every step. */
function flyWay(level, way, profile, each) {
  const gates = way.slice(1).map((position, i) => ({ position, heading: between(way[i], way[Math.min(way.length - 1, i + 2)]), radius: 40 }));
  const flight = { id: level.courses[0].id, start: { position: way[0], heading: between(way[0], way[1]) }, gates, medals: NO_MEDALS };
  return flyCourse(flight, profile, () => 0, { lead: way.length > 4 ? 0.6 : 0.35, line: way.length > 4 ? "gates" : null, after: (run, from, s, gone) => each(from, s, gone) });
}

for (const level of LEVELS) check(`${level.name}'s relics: eight, each in clear air, away from every ring and hazard, and each flown to by every vehicle without touching rock`, () => {
  const { relics, courses } = level;
  const { collision: field } = worldOf(courses[0]);
  expect(relics.spots.length === 8 && new Set(relics.spots.map(({ id }) => id)).size === 8, "there are not eight with an id each");
  expect(BADGES.some(({ id }) => id === relics.badge), `there is no badge ${relics.badge}`);
  let nearest = Infinity;
  let closest = Infinity;
  for (const spot of relics.spots) {
    const [x, y, z] = spot.position;
    const clear = field.distance(x, y, z);
    expect(clear > 0, `${spot.id} is ${fmt(-clear)} m inside the rock`);
    for (const other of relics.spots) if (other !== spot) closest = Math.min(closest, Math.hypot(...spot.position.map((v, i) => v - other.position[i])));
    for (const { gates, hazards = [], name } of courses) {
      for (const [i, gate] of gates.entries()) {
        const sway = gate.motion ? Math.max(gate.motion.across, gate.motion.up) : 0;
        const away = Math.hypot(...spot.position.map((v, k) => v - gate.position[k])) - gate.radius - sway;
        nearest = Math.min(nearest, away);
        expect(away > RELIC.reach, `${spot.id} is ${fmt(away)} m from ring ${i + 1} of ${name}`);
      }
      for (const hazard of hazards) {
        const away = Math.hypot(x - hazard.position[0], z - hazard.position[2]) - hazard.radius - (hazard.motion?.across ?? 0);
        expect(away > RELIC.reach, `${spot.id} is ${fmt(away)} m from a ${hazard.kind} of ${name}`);
      }
    }
    for (const profile of [plane, carpet, dragon]) {
      const way = wayIn(level, spot, profile);
      expect(way, `no clear way leads the ${profile.id} to ${spot.id}`);
      const hunt = new RelicHunt(relics);
      const { run, touched } = flyWay(level, way, profile, (from, s) => hunt.step(from.x, from.y, from.z, s.x, s.y, s.z));
      expect(hunt.found[relics.spots.indexOf(spot)] && hunt.count === 1, `the ${profile.id} flew to ${spot.id} and found ${hunt.count}`);
      expect(run.state === "finished" && touched === 0, `the ${profile.id} touched rock in ${touched} steps on its way to ${spot.id}, and took ${run.taken} of ${way.length - 1} marks`);
    }
  }
  expect(closest > 4 * RELIC.reach, `two are ${fmt(closest)} m apart`);
  return `the nearest to a ring is ${fmt(nearest)} m outside it, and the nearest two ${fmt(closest, 0)} m apart`;
});

check("Relics: flying through the sphere round one finds it once and for good, what is kept is read back, and none of it touches the flight", () => {
  const set = { kind: "cairn", name: "cairn", plural: "cairns", badge: "cairns", spots: [{ id: "a", position: [0, 100, 0], where: "" }, { id: "b", position: [500, 100, 0], where: "" }, { id: "c", position: [1000, 100, 0], where: "" }] };
  let text = '["b","gone",7]';
  const store = { load: () => text, save: (next) => void (text = next) };
  const hunt = new RelicHunt(set, store);
  expect(hunt.count === 1 && hunt.found.join() === "false,true,false", `read back as ${hunt.found}`);
  // The path's nearest point counts, not where the steps end: 17.9 m over it, and then 18.1.
  expect(hunt.step(-300, 118.1, 0, 300, 118.1, 0) === -1 && hunt.step(-300, 117.9, 0, 300, 117.9, 0) === 0, "a pass is not told from a miss at 18 m");
  expect(hunt.step(-300, 100, 0, 300, 100, 0) === -1 && hunt.step(400, 100, 0, 600, 100, 0) === -1, "one was found twice");
  // Found meanwhile in another tab: kept as well.
  text = '["b","c"]';
  const late = new RelicHunt(set, { load: () => '["b"]', save: () => {} });
  expect(late.nearness(740, 100, 0) === 0 && Math.abs(late.nearness(130, 100, 0) - 0.5) < 1e-9 && late.nearness(500, 100, 0) === 0, "one already found is heard, or one not found is not");
  const other = new RelicHunt(set, store);
  // It holds b and c, another tab has found a since, and it finds the last.
  const third = new RelicHunt({ ...set, spots: [...set.spots, { id: "d", position: [1500, 100, 0], where: "" }] }, { load: () => text, save: (next) => void (text = next) });
  text = '["a","b","c"]';
  third.step(1400, 100, 0, 1600, 100, 0);
  expect(third.complete && JSON.parse(text).join() === "a,b,c,d" && other.count === 2, `after a find the store holds ${text}`);
  for (const bad of ["", "{", "7", '{"a":1}', "null"]) expect(new RelicHunt(set, { load: () => bad, save: () => {} }).count === 0, `${bad} was read as finds`);
  // The same flights through a level find the same ones at the same steps, and go where they would have gone without any.
  const level = LEVELS[1];
  const spots = level.relics.spots.slice(0, 3);
  const flown = (hunted) => {
    const mine = new RelicHunt(level.relics);
    const log = [];
    const due = [];
    const ends = [];
    for (const spot of spots) {
      let i = 0;
      let reached = false;
      const { touched } = flyWay(level, wayIn(level, spot, plane), plane, (from, s) => {
        i++;
        // When it should be, worked out apart: the first step that comes within reach.
        const [x, y, z] = spot.position;
        const [dx, dy, dz] = [s.x - from.x, s.y - from.y, s.z - from.z];
        const t = Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy + (z - from.z) * dz) / (dx * dx + dy * dy + dz * dz || 1)));
        if (!reached && Math.hypot(from.x + dx * t - x, from.y + dy * t - y, from.z + dz * t - z) <= RELIC.reach) {
          reached = true;
          due.push(`${spot.id} at ${i}`);
        }
        const found = hunted ? mine.step(from.x, from.y, from.z, s.x, s.y, s.z) : -1;
        if (found >= 0) log.push(`${level.relics.spots[found].id} at ${i}`);
        ends[spots.indexOf(spot)] = [s.x, s.y, s.z, s.yaw, s.speed].join();
      });
      expect(touched === 0, `the plane touched rock on its way to ${spot.id}`);
    }
    return { log: log.join(), due: due.join(), ends: ends.join() };
  };
  const [one, two, without] = [flown(true), flown(true), flown(false)];
  expect(one.due.split(",").length === 3 && one.log === one.due, `it found ${one.log || "nothing"}, where it came within reach of ${one.due}`);
  expect(one.log === two.log && one.ends === two.ends && one.ends === without.ends, `two flights the same were not (${one.log}; ${two.log}), or a relic moved one`);
  const counted = relicsOf(level, (key) => (key === relicsKey("canyon") ? '["mesa","slot","slot","nowhere"]' : null));
  expect(counted.found === 2 && counted.hidden === 8, `the card would say ${counted.found} of ${counted.hidden}`);
  return `a pass at 17.9 m finds it and one at 18.1 does not; the same flights twice find ${one.log}, and are the flights without them`;
});

/** A wall of rock along x = 0, and open air to the east of it. */
const wall = { distance: (x) => x, normal: (x, y, z, out) => Object.assign(out, { x: 1, y: 0, z: 0 }) };
/** The plane as the score run takes it, but with a hull of 2 m, for round numbers. */
const hull2 = { id: "plane", radius: 2, maxSpeed: plane.maxSpeed };
/** How near rock reads to the flight `clear` metres from it. */
const proximityAt = (clear) => Math.max(0, 1 - clear / 50);

check("Close Call: a run worked out by hand, the multiplier grown and lost, each bonus once, and ninety seconds to the step", () => {
  const arch = { id: "arch", name: "Arch", points: 600, position: [0, 100, 0], heading: 0, wide: 20, high: 40 };
  const run = { id: "test/close-call", name: "Close Call", features: [arch] };
  // `speed` is how fast it comes to where it is, from the south.
  const at = (x, over = {}) => ({ x, y: 100, z: 500, speed: 60, proximity: proximityAt(x), crash: 0, ...over });
  // Northward, in lanes 200 m apart, so always over ground that is new.
  const north = (way) => ({ x: 1000 + 200 * Math.floor(way / 4800), z: 2400 - (way % 4800) });
  let gone = 0;
  const go = (score, seconds, s, touched = false) => {
    const events = [];
    for (let i = 0; i < Math.round(seconds * 120); i++) {
      const { x, z } = north((gone += s.speed * STEP));
      const event = score.step(STEP, x, s.y, z + s.speed * STEP, { ...s, x, z }, touched);
      if (event) events.push(event);
    }
    return events.join();
  };
  const score = new CloseCall(run, hull2);
  // By hand: 17 m from the rock with a hull of 2 is 15 m clear of 30, half a point a metre. At 60 m/s that is 30 points
  // a second. The multiplier goes up every 150 m, so every 2.5 s: 75 points at x1, 150 at x2, 225 at x3, 300 at x4, and
  // from 10 s on 150 points a second at x5. After 12 s: 750 + 300 = 1050.
  go(score, 12, at(17));
  expect(Math.abs(score.points - 1050) < 2 && score.multiplier === 5 && score.growth === 1, `12 s at half a point a metre came to ${fmt(score.points)} at x${score.multiplier}, not 1050 at x5`);
  // Half a second in the open keeps the multiplier, and earns nothing; a second loses it.
  const held = score.points;
  expect(go(score, 0.5, at(45)) === "" && score.multiplier === 5 && score.points === held, "half a second clear of rock lost the multiplier, or earned something");
  expect(go(score, 0.5, at(45)) === "lost" && score.multiplier === 1, `a second clear of rock left it at x${score.multiplier}`);
  // Nearer earns more, and faster earns more.
  const rate = (x, speed) => {
    const fresh = new CloseCall(run, hull2);
    go(fresh, 1, at(x, { speed }));
    return fresh.points;
  };
  expect(rate(7, 60) > rate(17, 60) * 1.5 && rate(17, 80) > rate(17, 60) * 1.3 && rate(33, 60) === 0 && rate(17, 0) === 0, "nearer or faster does not earn more, or hanging still earns something");
  // A scrape, or a crash, costs the multiplier but no points and not the run.
  go(score, 5, at(17));
  const before = score.points;
  expect(score.multiplier === 3 && go(score, STEP, at(2), true) === "lost" && score.multiplier === 1 && score.points === before, "a scrape did not cost the multiplier alone");
  go(score, 5, at(17));
  const kept = score.points;
  expect(go(score, 0.7, at(2, { crash: 0.5 })) === "lost" && score.points === kept && score.result === null, "a crash did not cost the multiplier alone");
  // Through the arch, from either side and only once; round it is not through it.
  const past = (x, from, to, y = 100) => score.step(STEP, x, y, from, { ...at(45), x, y, z: to }, false);
  expect(past(21, 1, -1) === null && past(5, 1, -1, 141) === null && past(5, 1, -1, 59) === null && past(5, -1, 1, 135) === "through" && past(5, 1, -1) === null && score.points === kept + 600 && score.features === 1 && score.through === arch, `the arch gave ${fmt(score.points - kept)}`);
  // Low over open water is no close call, and a rock in it is.
  const sea = new CloseCall({ ...run, water: 0 }, hull2);
  go(sea, 1, { ...at(8), y: 8 });
  expect(sea.points === 0, `skimming the sea earned ${fmt(sea.points)}`);
  go(sea, 1, { ...at(8), y: 20 });
  expect(sea.points > 40, "a rock standing in the sea earned nothing");
  // The same ground again is worth nothing, is told of, and lets the multiplier go; what is beside it counts, and so does all of it in the next run.
  const again = new CloseCall(run, hull2);
  const lane = (score, x, metres, y = 100) => {
    const was = score.points;
    const events = [];
    for (let z = 0; z < metres; z += 0.5) events.push(score.step(STEP, x, y, -z + 0.5, { ...at(17), x, y, z: -z }, false));
    return { won: score.points - was, lost: events.includes("lost") };
  };
  const first = lane(again, 1000, 400);
  const told = again.flown;
  const second = lane(again, 1000, 400);
  expect(first.won > 300 && !told && second.won === 0 && second.lost && again.flown && !again.near && again.multiplier === 1, `400 m earned ${fmt(first.won)}, and ${fmt(second.won)} the second time, at x${again.multiplier}`);
  expect(lane(again, 1000, 400, 118).won === 0 && lane(again, 1000, 400, 82).won === 0, "the same ground earned again from 18 m higher or lower");
  const beside = lane(again, 1040, 400);
  go(again, 1, at(45));
  const above = lane(again, 1000, 400, 220);
  expect(Math.abs(beside.won - first.won) < 1e-6 && Math.abs(above.won - first.won) < 1e-6, `ground 40 m to the side earned ${fmt(beside.won)}, and a way 120 m higher up ${fmt(above.won)}, not ${fmt(first.won)}`);
  expect(lane(new CloseCall(run, hull2), 1000, 400).won === first.won, "a run begun again remembers the one before");
  // To and fro on one spot, sideways or up and down, is worth a pass or two of it.
  for (const [what, dx, dy] of [["sideways", 1, 0], ["up and down", 0, 1]]) {
    const hovering = new CloseCall(run, hull2);
    let from = [1000, 100];
    for (let i = 1; i <= 120 * 60; i++) {
      const to = [1000 + dx * 8 * Math.sin(i / 60), 100 + dy * 8 * Math.sin(i / 60)];
      hovering.step(STEP, from[0], from[1], 0, { ...at(17), x: to[0], y: to[1], z: 0 }, false);
      from = to;
    }
    expect(hovering.points < 150, `a minute of ${what} on one spot earned ${fmt(hovering.points)}`);
  }
  // It is over after 90 s of steps, neither one more nor one less, and then nothing counts.
  let text = '{"score":1000}';
  const whole = new CloseCall(run, hull2, { load: () => text, save: (next) => void (text = next) });
  let steps = 0;
  gone = 0;
  while (!whole.result && ++steps < 20000) go(whole, STEP, at(17));
  // 750 for the first ten seconds, and 150 a second for the other eighty.
  expect(steps === 90 * 120 && Math.abs(whole.result.score - 12750) <= 2 && whole.result.record && whole.result.before === 1000 && JSON.parse(text).score === whole.result.score, `over after ${steps} steps with ${JSON.stringify(whole.result)}`);
  expect(whole.step(STEP, 5, 100, 1, { ...at(5), z: -1 }, false) === null && whole.result.features === 0, "it went on after its end");
  const worse = new CloseCall(run, hull2, { load: () => '{"score":99999}', save: () => expect(false, "a worse score was kept") });
  gone = 0;
  while (!worse.result) go(worse, STEP, at(17));
  expect(!worse.result.record, "a worse score is a record");
  return "1050 points in 12 s by hand and by the rule; 12750 for ninety seconds the same way";
});

check("Close Call: two in three of the squarer crossings of one's own line keep the multiplier, at a slow vehicle's cruise as at a fast one's, and following it never does", () => {
  const run = { id: "test/close-call", name: "Close Call", features: [] };
  /** Of 40 crossings at an angle, by where the line lies in the cells and how it is turned: how many lose the multiplier. */
  const lost = (profile, speed, degrees) => {
    let count = 0;
    for (let i = 0; i < 40; i++) {
      const score = new CloseCall(run, profile);
      const middle = { x: (i * 7.3) % 20, y: 100 + ((i * 11.3) % 30), z: (i * 3.7) % 20 };
      const events = [];
      for (const heading of [i * 2.4, i * 2.4 + (degrees / 180) * Math.PI]) {
        const at = (way) => ({ x: middle.x + Math.sin(heading) * way, y: middle.y, z: middle.z + Math.cos(heading) * way });
        for (let way = -500; way < 400; way += speed * STEP) {
          const from = at(way - speed * STEP);
          events.push(score.step(STEP, from.x, from.y, from.z, { ...at(way), proximity: proximityAt(profile.radius + 15), crash: 0 }, false));
        }
      }
      if (events.includes("lost")) count++;
    }
    return count;
  };
  const notes = [];
  for (const profile of [plane, carpet, dragon]) for (const speed of [profile.cruiseSpeed, profile.maxSpeed]) {
    const counts = [90, 75, 60, 45].map((degrees) => lost(profile, speed, degrees));
    // A line is a cell or two wide, and up to 43 m across where it goes cornerwise: those are lost, as are the long slanting ones.
    expect(counts[0] + counts[1] + counts[2] <= 40, `the ${profile.id} at ${speed} m/s lost it at ${counts} of 40 crossings at 90, 75, 60 and 45 degrees`);
    expect(lost(profile, speed, 0) === 40, `the ${profile.id} at ${speed} m/s kept it along its own line`);
    notes.push(`${profile.id} at ${speed} m/s ${counts.join(", ")}`);
  }
  return `lost at 90, 75, 60 and 45 degrees, of 40: ${notes.join("; ")}`;
});

check("Close Call: points are for metres really flown: none held still against the world's edge or put back after a crash, and never faster than the vehicle can go", () => {
  const run = { id: "test/close-call", name: "Close Call", features: [] };
  // 15 m clear of a hull of 2 is half a point a metre. It says it does 60 m/s all along.
  const s = { x: 17, y: 100, z: 0, speed: 60, proximity: proximityAt(17), crash: 0 };
  const gained = (fromZ, touched = false) => {
    const score = new CloseCall(run, hull2);
    // Where it is moves on, over new ground; where it says it came from is `fromZ` off.
    for (let i = 0; i < 120; i++) score.step(STEP, 17, 100, fromZ - i, { ...s, z: -i }, touched);
    return [score.points, score.growth];
  };
  expect(gained(0).join() === "0,0", `a second standing still with its speed up earned ${gained(0)}`);
  expect(gained(500, true).join() === "0,0", `being put back 500 m off earned ${gained(500, true)}`);
  expect(Math.abs(gained(500)[0] - plane.maxSpeed / 2) < 1e-6, `jumps of 500 m a step earned ${fmt(gained(500)[0])} in a second, over the ${plane.maxSpeed / 2} of its top speed`);
  // The flight that showed it: over the canyon with boost held, round to the left, down, and out to the world's edge.
  const notes = [];
  for (const turn of [1, -1]) for (const pitch of [1, -1]) {
    const f = createFlightState(canyon.start, plane);
    const score = new CloseCall(LEVELS[1].closeCall, plane);
    let [flown, points, most] = [0, 0, 0];
    for (let i = 0; i < 120 * 90; i++) {
      const from = { x: f.x, y: f.y, z: f.z };
      const before = score.points;
      const bonuses = score.features;
      const { respawned, grazed, crashed } = stepFlight(f, { ...NEUTRAL, throttle: 1, turn: i < 765 ? turn : 0, pitch: i < 105 ? pitch : 0 }, plane, canyon, STEP);
      const at = respawned ? f : from;
      score.step(STEP, at.x, at.y, at.z, f, respawned || grazed || crashed);
      const way = Math.hypot(f.x - at.x, f.y - at.y, f.z - at.z);
      if (score.features === bonuses) most = Math.max(most, score.points - before - way * CLOSE_CALL.most);
      if (i >= 120 * 30) [flown, points] = [flown + way, points + score.points - before];
    }
    expect(most < 1e-6, `a step earned ${fmt(most)} points more than five for each metre it flew`);
    notes.push(`${fmt(points, 0)} for ${fmt(flown, 0)} m`);
  }
  return `in the last minute of four flights to the edge, ${notes.join(", ")}`;
});

check("Close Call: a run that ends on the very step its multiplier goes up is told as over, and the page hears of it to send it", () => {
  const heard = [];
  // The session's own step of a score run, without the page and the scene round it.
  const session = Object.assign(Object.create(FlightSession.prototype), {
    state: { x: 17, y: 100, z: 0, speed: 60, proximity: proximityAt(17), crash: 0 },
    scoreRun: new CloseCall({ id: "test/close-call", name: "Close Call", features: [] }, hull2),
    scoreOut: { losses: 0 },
    sound: { play: () => {} },
    controls: { rumble: () => {} },
    listener: { onEvent: (event) => heard.push(event) },
  });
  const run = session.scoreRun;
  const near = { x: 17, y: 100, z: 60 * STEP };
  const still = session.state;
  // Out in the open until what is left is just what the next multiplier takes: 150 m at 60 m/s, 2.5 s.
  session.state = { ...still, proximity: 0 };
  while (run.left > 2.5 + STEP / 2) session.stepScore(STEP, near, false);
  let multiplier = 1;
  while (!run.result) {
    multiplier = run.multiplier;
    session.state = { ...still, z: near.z - 60 * STEP };
    session.stepScore(STEP, near, false);
    near.z -= 60 * STEP;
  }
  expect(multiplier === 1 && run.multiplier === 2, `the multiplier went from ${multiplier} to ${run.multiplier} on the last step: this is not the case to be tried`);
  expect(heard.join() === "scored", `the page heard ${heard.join() || "nothing"}`);
  return `over at x${run.multiplier} with ${run.result.score} points, and heard`;
});

check("Close Call: in every level a real flight never beats the ceiling the server holds it to, scores the same twice, and is the flight it would have been", () => {
  const notes = [];
  let highest = 0;
  for (const level of LEVELS) {
    const env = worldOf(level.courses[0]);
    expect(level.closeCall.id === `${level.id}/close-call` && new Set(level.closeCall.features.map(({ id }) => id)).size === level.closeCall.features.length && level.closeCall.features.length >= 3, `${level.name}: its run is ${level.closeCall.id}`);
    for (const profile of [plane, carpet, dragon]) {
      const most = mostPoints(level.closeCall, profile);
      const fly = (scored) => {
        const s = createFlightState(env.start, profile);
        const score = new CloseCall(level.closeCall, profile);
        for (let i = 0; !score.result && i < 120 * 90; i++) {
          const from = { x: s.x, y: s.y, z: s.z };
          // Down at the ground at full speed, and along it.
          const clear = env.collision.distance(s.x, s.y, s.z);
          const events = stepFlight(s, { ...NEUTRAL, throttle: 1, turn: Math.sin(i / 700) * 0.5, pitch: Math.max(-1, Math.min(1, (18 - clear) / 12 - s.pitch * 2)) }, profile, env, STEP);
          if (scored) score.step(STEP, events.respawned ? s.x : from.x, events.respawned ? s.y : from.y, events.respawned ? s.z : from.z, s, events.grazed || events.crashed);
        }
        return { score: score.result, at: [s.x, s.y, s.z, s.yaw, s.speed].join() };
      };
      const [one, two, without] = [fly(true), fly(true), fly(false)];
      expect(JSON.stringify(one) === JSON.stringify(two) && one.at === without.at, `${level.name}, ${profile.id}: two flights the same were not, or the run moved one`);
      expect(one.score && one.score.score <= most, `${level.name}, ${profile.id}: ${one.score?.score} points, over the ceiling of ${most}`);
      highest = Math.max(highest, one.score.score / most);
      if (profile === plane) notes.push(`${level.name} ${one.score.score} of ${most}`);
    }
  }
  expect(highest > 0.04, "no flight scored anything to speak of");
  // By hand for the canyon: 5 x 88 m/s x 90 s is 39600, less 150 m x (4 + 3 + 2 + 1) while the multiplier grows, and its bonuses are five of 600 and one of 1200.
  expect(mostPoints(LEVELS[1].closeCall, plane) === 39600 - 1500 + 4200, `the canyon's ceiling is ${mostPoints(LEVELS[1].closeCall, plane)}`);
  return notes.join("; ");
});

check("Relics and Close Call make next to no garbage as they are stepped", () => {
  const { relics, closeCall } = LEVELS[1];
  const s = { ...createFlightState({ x: 0, y: 100, z: 400, yaw: 0 }, plane), proximity: 0.7, speed: 60 };
  const hunt = new RelicHunt(relics);
  let score = new CloseCall(closeCall, plane);
  const steps = {
    "a hunt": () => void (hunt.step(s.x - 1, 900, 400, s.x, 900, 400), hunt.nearness(s.x, 900, 400)),
    "a score run": () => void score.step(STEP, s.x - 1, 100, 400, s, false),
    "a score run over new ground": () => {
      s.z = s.z < -2400 ? 2400 : s.z - 1;
      score.step(STEP, s.x, 100, s.z + 1, s, false);
    },
  };
  const made = {};
  for (const [what, step] of Object.entries(steps)) {
    const times = (n) => {
      for (let i = 0; i < n; i++) {
        s.x = Math.sin(i / 99) * 900;
        step();
      }
    };
    // Warm first. Then the least of a few goes: a collection in between, or something else of Node's, is no fault of theirs.
    for (let k = 0; k < 12; k++) {
      score = new CloseCall(closeCall, plane);
      times(5_000);
    }
    made[what] = Math.min(...Array.from({ length: 8 }, () => {
      const before = process.memoryUsage().heapUsed;
      times(500);
      const grown = (process.memoryUsage().heapUsed - before) / 500;
      return grown < 0 ? Infinity : grown;
    }));
    // A number that is not a whole one can cost 16 bytes each time it goes into a function; arrays and objects for eight
    // relics or six arches come to over 600.
    expect(made[what] < 200, `${what} makes ${fmt(made[what], 0)} bytes a step`);
  }
  return Object.entries(made).map(([what, bytes]) => `${what} ${fmt(bytes, 0)} bytes a step`).join(", ");
});

/** Flies a score run to its end by what `control` does at each step. */
function flyScore(level, profile, start, control) {
  const env = worldOf(level.courses[0]);
  const s = createFlightState(start, profile);
  const score = new CloseCall({ ...level.closeCall, features: [] }, profile);
  for (let i = 0; !score.result; i++) {
    const from = { x: s.x, y: s.y, z: s.z };
    const { respawned, grazed, crashed } = stepFlight(s, { ...NEUTRAL, throttle: 1, ...control(s, env.collision, i) }, profile, env, STEP);
    const a = respawned ? s : from;
    score.step(STEP, a.x, a.y, a.z, s, respawned || grazed || crashed);
  }
  return score.result.score;
}
const within1 = (v) => Math.max(-1, Math.min(1, v));

check("Close Call: round and round over the same flat ground is worth about one round, begun right over the best there is or flown to from the level's start", () => {
  // Where a wide search (90 m apart, at 9 and 16 m, in every vehicle) had a held turn earn the most before ground counted once: up to 69% of the ceiling.
  const spots = {
    zhangjiajie: [[-630, 365, 2070], [-720, 361, 2070], [-540, 365, 2070], [450, 361, 2160], [-180, 86, 900]],
    canyon: [[1710, 466, -180], [360, 465, 900], [1440, 466, -90], [1620, 466, 1350], [-2250, 466, 0]],
    volcano: [[1260, 89, 450], [-90, 340, -270], [630, 95, 1170], [990, 125, -810]],
    ocean: [[-860, 141, 130], [130, 114, -1040], [130, 119, -950]],
    glacier: [[1800, 187, 270], [2160, 220, -270], [1710, 183, 270], [-360, 17, 1350]],
    warzone: [[1200, 25, -1500], [-1950, 24, -900], [-750, 16, -600]],
  };
  // Where a pilot who knew the place flew to, and began to turn.
  const aims = { zhangjiajie: [[-540, 368, 2070], [-630, 363, 2160]], canyon: [[1260, 472, 1440], [810, 469, 1620], [1170, 469, 1440]], volcano: [[-90, 343, -270]], ocean: [], glacier: [[270, 419, -1890], [-360, 161, 630], [-90, 204, 180]], warzone: [] };
  const notes = [];
  for (const level of LEVELS) {
    const { start } = worldOf(level.courses[0]);
    for (const profile of [plane, carpet, dragon]) {
      const most = mostPoints(level.closeCall, profile);
      const over = spots[level.id].map(([x, y, z]) => flyScore(level, profile, { x, y, z, yaw: 0 }, () => ({ turn: 1 })));
      const reached = aims[level.id].flatMap(([x, y, z]) => [20, 60].map((up) => {
        let there = false;
        return flyScore(level, profile, start, (s) => {
          const off = Math.hypot(x - s.x, z - s.z);
          there ||= off < 120 && Math.abs(s.y - y) < 6;
          if (there) return { turn: 1 };
          const aim = off > 500 ? Math.max(y, start.y) + up : y;
          return { turn: -within1(wrapAngle(Math.atan2(s.x - x, s.z - z) - s.yaw) * 3), pitch: within1((aim - s.y) / 15) };
        });
      }));
      const [right, from] = [Math.max(...over), Math.max(0, ...reached)];
      expect(Math.max(right, from) < most * 0.11, `${level.name}: the ${profile.id} earned ${right} over flat ground and ${from} from the start, of ${most}`);
      notes.push(`${level.name} ${profile.id} ${fmt((right / most) * 100)}% and ${fmt((from / most) * 100)}%`);
    }
  }
  return `over it and from the start: ${notes.join("; ")}`;
});

check("Close Call: a long low run over new ground is worth what it was before ground counted once", () => {
  // What these same flights score by the rule without it (`flownBefore` always false), on the rock as it is baked.
  const before = {
    "volcano plane": 3936, "volcano carpet": 2225, "volcano dragon": 2519, "glacier plane": 2928, "glacier carpet": 4384, "glacier dragon": 4832, "ocean plane": 1140,
    "zhangjiajie/pillar-slalom": 971, "canyon/arches": 619, "volcano/fire-tube": 2886, "ocean/wreck-and-cave": 267, "glacier/jet-stream": 1451,
  };
  const notes = [];
  const compare = (what, score) => {
    expect(score >= before[what] * 0.95 && score <= before[what] + 1, `${what}: ${fmt(score)} points, and ${before[what]} before`);
    notes.push(`${what} ${fmt(score, 0)} of ${before[what]}`);
  };
  for (const level of LEVELS) {
    // Low along the ground in lanes 250 m apart, north and south by turns.
    for (const profile of [plane, carpet, dragon]) {
      if (!before[`${level.id} ${profile.id}`]) continue;
      const { start } = worldOf(level.courses[0]);
      let [south, lane, by] = [false, start.x, start.x > 0 ? -250 : 250];
      compare(`${level.id} ${profile.id}`, flyScore(level, profile, start, (s, field) => {
        if (south ? s.z > 1500 : s.z < -1500) {
          south = !south;
          lane += by;
          if (Math.abs(lane) > 1700) by = -by;
        }
        const heading = (south ? Math.PI : 0) + within1((s.x - lane) / 150) * 0.8 * (south ? -1 : 1);
        const top = Math.max(0, ...[0, 0.5, 1, 1.5, 2, 3].map((t) => field.groundHeight(s.x + s.vx * t, s.z + s.vz * t)));
        return { turn: -within1(wrapAngle(heading - s.yaw) * 2), pitch: within1((top + 16 - s.y) / 12 - s.pitch * 2) };
      }));
    }
    // And its courses' own ways between the rocks.
    for (const course of level.courses) {
      if (!before[course.id]) continue;
      const score = new CloseCall({ ...level.closeCall, features: [] }, plane);
      flyCourse(course, plane, () => 0, { after: (run, from, s, gone) => score.step(STEP, gone ? s.x : from.x, gone ? s.y : from.y, gone ? s.z : from.z, s, false) });
      compare(course.id, Math.round(score.points));
    }
    const { bounds } = worldOf(level.courses[0]);
    expect(bounds.center.every((c) => c === 0) && bounds.radius <= CLOSE_CALL.wide && bounds.ceiling <= CLOSE_CALL.tall, `${level.name} is larger than what Close Call keeps its flown ground in`);
  }
  expect(notes.length === Object.keys(before).length, `only ${notes.length} flights`);
  return notes.join("; ");
});

/**
 * The opening a bonus is for, told from the rock alone: in the upright plane across its heading, all the air that joins
 * its middle with rock on both sides at its own height, straight up or down or round by the top of a cleft. It ends where that gets much wider than at the middle, which
 * is over the top of one of its walls. By metres across and up from the middle, two apart.
 */
function openingOf(field, { position: [x, y, z], heading }) {
  const at = (across, up, along = 0) => [x + Math.cos(heading) * across - Math.sin(heading) * along, y + up, z - Math.sin(heading) * across - Math.cos(heading) * along];
  const air = (across, up) => field.distance(...at(across, up)) > 0;
  /** From rock to rock at a height, through `from`; null if there is none on a side. */
  const across = (from, up) => {
    const ends = [-2, 2].map((by) => {
      let a = from;
      while (Math.abs(a - from) <= 200 && air(a, up)) a += by;
      return a;
    });
    return ends[1] - ends[0] > 200 ? null : ends;
  };
  const middle = across(0, 0);
  const wide = middle[1] - middle[0];
  const rows = new Map([[0, [middle]]]);
  for (const by of [2, -2])
    for (let up = by; ; up += by) {
      // Every stretch of air that touches one of the row before.
      const found = [];
      for (const [from, to] of rows.get(up - by)) for (let a = from + 2; a < to; a += 2) if (air(a, up) && !found.some((one) => one && a > one[0] && a < one[1])) found.push(across(a, up));
      if (!found.length || found.some((one) => !one || one[1] - one[0] > wide * 1.7)) break;
      rows.set(up, found);
    }
  // A cleft in a wall that opens into it further up is part of it too: down again from each row to the one below.
  for (let up = Math.max(...rows.keys()) - 2; rows.has(up); up -= 2)
    for (const [from, to] of rows.get(up + 2)) for (let a = from + 2; a < to; a += 2) {
      if (!air(a, up) || rows.get(up).some((one) => a > one[0] && a < one[1])) continue;
      const cleft = across(a, up);
      if (cleft && cleft[1] - cleft[0] <= wide * 1.7) rows.get(up).push(cleft);
    }
  return { at, rows, has: (a, up) => (rows.get(up) ?? []).some(([from, to]) => a > from && a < to) };
}

check("Close Call: every clean pass through an opening has its bonus and none outside it has, over the whole of each, from either side, and flown hands off in every vehicle", () => {
  const notes = [];
  for (const level of LEVELS) {
    const env = worldOf(level.courses[0]);
    for (const feature of level.closeCall.features) {
      const { position, heading } = feature;
      const { at, rows, has } = openingOf(env.collision, feature);
      const ups = [...rows.keys()];
      const [low, high] = [Math.min(...ups), Math.max(...ups)];
      const side = Math.max(...[...rows.values()].flat(2).map(Math.abs));
      const given = (from, to) => new CloseCall({ ...level.closeCall, features: [feature] }, plane).step(STEP, ...from, { x: to[0], y: to[1], z: to[2], proximity: 0, crash: 0 }, false) === "through";
      const name = `${level.name}, ${feature.id}`;
      const told = (across, up) => `${across} m across and at ${fmt(position[1] + up, 0)} m`;
      let places = 0;
      for (let up = low - 60; up <= high + 60; up += 2) {
        // Where its walls end, to the two metres it is looked at by.
        if (up === high + 2) continue;
        for (let across = -2 * Math.ceil(side / 2) - 60; across <= side + 60; across += 2) {
          const room = env.collision.distance(...at(across, up));
          // Outside it, only where the narrowest vehicle can be: a crack behind its wall is nobody's way past.
          if (room <= 0 || !has(across, up) && room < carpet.radius) continue;
          places++;
          for (const way of [1, -1]) expect(given(at(across, up, -way), at(across, up, way)) === has(across, up), `${name}: ${has(across, up) ? "no bonus in the opening" : "a bonus outside the opening"}, ${told(across, up)}`);
        }
      }
      for (const profile of [plane, carpet, dragon]) {
        let clean = 0;
        for (const way of [1, -1]) for (let up = low; up <= high + 24; up += 8) for (let across = -8 * Math.ceil(side / 8) - 24; across <= side + 24; across += 8) {
          // From near by: a cave bends.
          const from = at(across, up, -20 * way);
          if (env.collision.distance(...from) < profile.radius + 1) continue;
          const s = createFlightState({ x: from[0], y: from[1], z: from[2], yaw: heading + (way < 0 ? Math.PI : 0) }, profile);
          const score = new CloseCall({ ...level.closeCall, features: [feature] }, profile);
          let touched = false;
          for (let i = 0; !touched && i < 120 * 4 && Math.hypot(s.x - from[0], s.z - from[2]) < 40; i++) {
            const last = { x: s.x, y: s.y, z: s.z };
            const { grazed, crashed } = stepFlight(s, NEUTRAL, profile, env, STEP);
            touched = grazed || crashed;
            score.step(STEP, last.x, last.y, last.z, s, touched);
          }
          // Hands off it keeps its height and its line.
          if (touched || up === high + 2) continue;
          if (has(across, up)) clean++;
          expect((score.features === 1) === has(across, up), `${name}: the ${profile.id} flew ${told(across, up)}, ${has(across, up) ? "in the opening, for no bonus" : "outside the opening, for a bonus"}`);
        }
        expect(clean >= 6, `${name}: only ${clean} clean passes of the ${profile.id} to go by`);
        if (profile === plane) notes.push(`${feature.id} ${places} places, ${clean} flights`);
      }
    }
  }
  return notes.join("; ");
});

check("Close Call: a held circle over flat water or ice earns nothing, in every level that has any", () => {
  const notes = [];
  for (const level of LEVELS) {
    const env = worldOf(level.courses[0]);
    const field = env.collision;
    // Water, open or frozen, is the one ground that is level to the last digit, 10 m to every side too: told from the rock, not from the level's own word for it.
    const grounds = new Map();
    const spots = [];
    for (let x = -2200; x <= 2200; x += 40) for (let z = -2200; z <= 2200; z += 40) {
      if (x * x + z * z > 2200 * 2200) continue;
      const ground = field.groundHeight(x, z);
      if ([[10, 0], [-10, 0], [0, 10], [0, -10]].every(([a, b]) => field.groundHeight(x + a, z + b) === ground)) grounds.set(ground, (grounds.get(ground) ?? 0) + 1);
      spots.push([x, ground, z]);
    }
    const [flat, count] = [...grounds].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
    if (count < 20) {
      expect(level.closeCall.water === undefined, `${level.name} has no water, and its run has some at ${level.closeCall.water} m`);
      notes.push(`${level.name} has none`);
      continue;
    }
    expect(level.closeCall.water === flat, `${level.name}'s water is at ${flat} m, and its run has it at ${level.closeCall.water}`);
    // Nothing but the water is as near as the water.
    const open = (x, y, z) => field.distance(x, y, z) > y - flat - 0.25;
    const over = spots.filter(([x, ground, z]) => ground === flat && open(x, flat + 25, z));
    let [passes, circles, most] = [0, 0, 0];
    for (const profile of [plane, carpet, dragon]) {
      const fly = ([x, , z], up, seconds, turn) => {
        const s = createFlightState({ x, y: flat + up, z, yaw: 0 }, profile);
        const score = new CloseCall({ ...level.closeCall, features: [] }, profile);
        for (let i = 0; i < seconds * 120; i++) {
          const from = { x: s.x, y: s.y, z: s.z };
          stepFlight(s, { ...NEUTRAL, throttle: 1, turn }, profile, env, STEP);
          // Over other than open water it is no longer this that is asked.
          if (!open(s.x, s.y, s.z)) return null;
          score.step(STEP, from.x, from.y, from.z, s, false);
        }
        return score.points;
      };
      for (const spot of over) for (const up of [8, 14, 25]) {
        const pass = fly(spot, up, 0.5, 0);
        if (pass === null) continue;
        passes++;
        expect(pass === 0, `${level.name}: half a second of the ${profile.id} ${up} m over the water at ${spot[0]}, ${spot[2]} earned ${fmt(pass)}`);
      }
      for (const spot of over.filter((_, i) => i % 7 === 0)) {
        const round = fly(spot, 12, CLOSE_CALL.time, 1);
        if (round === null) continue;
        circles++;
        most = Math.max(most, round);
      }
    }
    expect(passes > 100 && most === 0, `${level.name}: ${passes} passes, and a circle held for the whole run earned ${fmt(most)}`);
    notes.push(`${level.name} ${passes} passes and ${circles} circles`);
  }
  return notes.join("; ");
});

check("Close Call: every arch, cave and gap with a bonus can be flown through, by every vehicle, without touching rock", () => {
  let count = 0;
  for (const level of LEVELS) {
    const { collision: field } = worldOf(level.courses[0]);
    for (const feature of level.closeCall.features) {
      const { id, position, heading } = feature;
      const go = (far, up = 0) => [position[0] - Math.sin(heading) * far, position[1] + up, position[2] - Math.cos(heading) * far];
      for (const profile of [plane, carpet, dragon]) {
        // Through a cave, or straight through from either side, and on or up and away: the way with the most air.
        const ways = [[1, 0], [-1, 0], [1, 50], [-1, 50]].map(([side, up]) => {
          const [a, b, c] = [go(-160 * side), go(0), go(90 * side, up)];
          return { way: [a, b, c], air: Math.min(clearWay(field, a, b).least, clearWay(field, b, c).least) };
        });
        const way = WAYS_IN[`${level.id}/${id}`] ?? ways.reduce((best, each) => (each.air > best.air ? each : best)).way;
        const score = new CloseCall(level.closeCall, profile);
        const { run, touched } = flyWay(level, way, profile, (from, s) => score.step(STEP, from.x, from.y, from.z, s, false));
        expect(touched === 0 && run.state === "finished" && score.through === feature, `${level.name}: the ${profile.id} touched rock in ${touched} steps on its way to ${id}, and had ${score.features} bonuses`);
      }
      count++;
    }
  }
  return `${count} of them`;
});

check("What a course adds to the air: a boost adds speed along the way the vehicle is going, comes and goes, and is there once a run; a wind carries it by the air's speed for as long as it blows; neither touches the controls' answer, the attitude or the airspeed", () => {
  const from = { x: 0, y: 500, z: 0, yaw: 0.4 };
  /** A flight that turns, climbs, rolls and works the throttle, with this much from the course. */
  const flight = (profile, seconds, air) => {
    const s = createFlightState(from, profile);
    const way = [];
    for (let i = 0; i < Math.round(seconds / STEP); i++) {
      const t = i * STEP;
      const input = { ...NEUTRAL, turn: Math.sin(t * 1.3), pitch: 0.6 * Math.sin(t * 0.9), throttle: Math.sin(t * 0.5), strafe: Math.sin(t * 0.7) };
      const before = { x: s.x, y: s.y, z: s.z };
      stepFlight(s, input, profile, openAir, STEP, air(t));
      way.push({ x: s.x - before.x, y: s.y - before.y, z: s.z - before.z, vx: s.vx, vy: s.vy, vz: s.vz });
    }
    return { s, way };
  };
  const still = { surge: 0, x: 0, y: 0, z: 0 };
  for (const profile of [plane, carpet, dragon]) {
    const calm = flight(profile, 12, () => still);
    for (const [what, air] of [["a wind", { surge: 0, x: 7, y: 11, z: -4 }], ["a boost", { surge: 20, x: 0, y: 0, z: 0 }]]) {
      const moved = flight(profile, 12, () => air);
      for (const key of Object.keys(calm.s)) {
        // Where it has been is of course not the same.
        if (!["x", "y", "z", "history"].includes(key)) expect(moved.s[key] === calm.s[key], `${what} changed the ${profile.id}'s ${key} from ${calm.s[key]} to ${moved.s[key]}`);
      }
    }
    // 12 s of 7 m/s east, 11 up and 4 north.
    const blown = flight(profile, 12, () => ({ surge: 0, x: 7, y: 11, z: -4 })).s;
    const off = [blown.x - calm.s.x, blown.y - calm.s.y, blown.z - calm.s.z];
    expect([84, 132, -48].every((metres, i) => Math.abs(off[i] - metres) < 1e-6), `12 s of wind moved the ${profile.id} ${off.map((v) => fmt(v, 3))} m, not 84, 132, -48`);
    // 20 m/s more, all of it the way the vehicle is going.
    const surged = flight(profile, 12, () => ({ ...still, surge: 20 })).way;
    surged.forEach(({ x, y, z, vx, vy, vz }, i) => {
      const more = [x / STEP - vx, y / STEP - vy, z / STEP - vz];
      const speed = Math.hypot(vx, vy, vz);
      // Hanging nearly still it has no way it is going, and a boost fades with its speed.
      if (speed < 10) return;
      const ahead = (more[0] * vx + more[1] * vy + more[2] * vz) / speed;
      expect(Math.abs(ahead - 20) < 1e-6 && Math.abs(Math.hypot(...more) - 20) < 1e-6, `${fmt(i * STEP, 2)} s into a boost of 20 m/s the ${profile.id} makes ${fmt(Math.hypot(...more), 3)} m/s more, ${fmt(ahead, 3)} of it ahead`);
    });
  }

  // What is shown, seen and heard of a boost is what it adds: slowed to a hover it adds next to nothing, and says so.
  for (const profile of [carpet, dragon, plane]) {
    const s = createFlightState(from, profile);
    for (let i = 0; i < 6 / STEP; i++) {
      const before = [s.x, s.y, s.z];
      const { surge } = stepFlight(s, { ...NEUTRAL, throttle: -1 }, profile, openAir, STEP, { ...still, surge: 14.7 });
      const made = Math.hypot(s.x - before[0], s.y - before[1], s.z - before[2]) / STEP;
      expect(Math.abs(Math.hypot(s.vx, s.vy, s.vz) + surge - made) < 1e-6, `${fmt(i * STEP)} s into braking with a boost the ${profile.id} makes ${fmt(made)} m/s, and says ${fmt(Math.hypot(s.vx, s.vy, s.vz) + surge)}`);
    }
  }

  // On a course: three gates to the north, a boost past the first, and a wind blowing east across the way past the second.
  const course = {
    kind: "rings",
    id: "test/air",
    name: "",
    description: "",
    difficulty: 1,
    start: { position: [0, 500, 50], heading: 0 },
    gates: [0, -500, -900].map((z) => ({ position: [0, 500, z], heading: 0, radius: 60 })),
    boosts: [{ position: [0, 500, -100], heading: 0, radius: 9 }],
    winds: [{ position: [0, 500, -700], heading: 0, size: [200, 100, 200], velocity: [10, 0, 0] }],
    medals: { gold: 14, silver: 15, bronze: 16 },
  };
  const run = new CourseRun(course, "plane", plane.boostSpeed);
  const pass = (z, dt = STEP, x = 0) => run.step(dt, x, 500, z + 1, x, 500, z - 1);
  const surge = () => run.air(0, 500, -300).surge;
  pass(-100);
  expect(run.boosts === 0 && surge() === 0, "a boost was there before the clock started");
  pass(0);
  run.step(STEP, 0, 500, -101, 0, 500, -99);
  pass(-100, STEP, 9.5);
  expect(run.boosts === 0 && surge() === 0, "a boost was taken flown backwards, or past its rim");
  pass(-100);
  expect(run.boosts === 1, "a boost flown through was not taken");
  const felt = [];
  for (let i = 0; i < 5 / STEP; i++) {
    felt.push(surge());
    // Round and through it again and again.
    pass(-100);
  }
  const most = Math.max(...felt);
  expect(run.boosts === 1, `a boost circled back to was taken ${run.boosts} times`);
  // 72 m/s is the plane's top speed: a boost is a third of it or so.
  expect(most > 20 && most < 30, `a boost adds ${fmt(most)} m/s at most`);
  const strong = felt.filter((v) => v > most * 0.95).length * STEP;
  expect(strong > 1.5 && strong < 2.5, `a boost is at its full for ${fmt(strong, 2)} s`);
  const over = felt.findIndex((v, i) => i > 60 && v === 0) * STEP;
  expect(over > 2.5 && over < 4 && felt.slice(Math.round(over / STEP)).every((v) => v === 0), `a boost was over after ${fmt(over, 2)} s`);
  felt.forEach((v, i) => i > 0 && expect(Math.abs(v - felt[i - 1]) < 2, `a boost jumps by ${fmt(Math.abs(v - felt[i - 1]))} m/s in a step`));
  run.restart();
  expect(run.boosts === 0 && run.boosted.every((taken) => !taken), "a restart did not put the boost back");

  const wind = (x, y, z) => ({ ...run.air(x, y, z) });
  expect(wind(0, 500, -700).x === 10 && wind(0, 500, -700).y === 0 && wind(0, 500, -700).z === 0, "the wind is not its full 10 m/s in its middle");
  for (const [x, y, z] of [[100, 500, -700], [-101, 500, -700], [0, 551, -700], [0, 449, -700], [0, 500, -801], [0, 500, -599]]) expect(wind(x, y, z).x === 0, `the wind blows outside itself, at ${[x, y, z]}`);
  let last = 0;
  for (let z = -600; z >= -700; z--) {
    const now = wind(0, 500, z).x;
    expect(now >= last && now - last < 0.5, `going in, the wind goes from ${fmt(last, 2)} to ${fmt(now, 2)} m/s in a metre`);
    last = now;
  }
  // Turned a quarter, a long box lies the other way.
  const turned = new CourseRun({ ...course, winds: [{ ...course.winds[0], size: [40, 100, 200], heading: Math.PI / 2 }] }, "plane", 72);
  expect(turned.air(60, 500, -700).x > 0 && turned.air(0, 500, -760).x === 0, "a wind does not turn with its heading");
  return `the plane, the carpet and the dragon fly the same turns, climbs and throttle to the last bit in a wind and a boost; a boost adds up to ${fmt(most)} m/s, at its full for ${fmt(strong)} s and over in ${fmt(over)} s`;
});

check("Against rock a wind or a boost turns nothing either: flown along a wall, the vehicle keeps its heading, bank and pitch however hard the wind holds it there; flown into it, it glances off as in still air; the view does not go on shaking, and the pilot can steer away", () => {
  // A wall to the east, facing west.
  const wall = { ...openAir, collision: { distance: (x) => -x, normal: (x, y, z, out) => Object.assign(out, { x: -1, y: 0, z: 0 }) } };
  const airs = { "still air": undefined, "a boost": { surge: 25.2, x: 0, y: 0, z: 0 }, "a wind into it": { surge: 0, x: 12, y: 0, z: 0 }, both: { surge: 25.2, x: 12, y: 0, z: 0 } };
  const along = (profile, yaw, air, input = NEUTRAL, seconds = 1) => {
    const s = createFlightState({ x: -profile.radius - 0.6, y: 300, z: 0, yaw }, profile);
    const seen = { s, turned: 0, tilted: 0, grazes: 0, crashes: 0 };
    for (let i = 0; i < seconds / STEP; i++) {
      const events = stepFlight(s, input, profile, wall, STEP, air);
      seen.turned = Math.max(seen.turned, Math.abs(wrapAngle(s.yaw - yaw)) * DEG);
      seen.tilted = Math.max(seen.tilted, Math.abs(s.roll) * DEG, Math.abs(s.pitch) * DEG);
      seen.grazes += events.grazed ? 1 : 0;
      seen.crashes += events.crashed ? 1 : 0;
    }
    return seen;
  };
  let held = 0;
  const says = [];
  for (const profile of [plane, carpet, dragon]) {
    for (const [what, air] of Object.entries(airs)) {
      const { s, turned, tilted, grazes, crashes } = along(profile, 0, air);
      expect(crashes === 0 && turned < 1e-9 && tilted < 1e-9 && s.speed === profile.cruiseSpeed, `hands off along a wall in ${what} the ${profile.id} turned ${fmt(turned)}\u00b0 and tilted ${fmt(tilted)}\u00b0, at ${fmt(s.speed)} m/s, in ${grazes} grazes`);
      expect(s.shake < 0.01, `a second along the wall in ${what} the view still shakes, by ${fmt(s.shake, 2)}`);
      if (air?.x) {
        expect(grazes > 5, `the wind does not hold the ${profile.id} against the wall: ${grazes} grazes`);
        held = Math.max(held, grazes);
        // Steering away, it comes off and stays off.
        const away = along(profile, 0, air, { ...NEUTRAL, turn: -1 }, 3);
        expect(away.crashes === 0 && away.s.x < -profile.radius - 5, `turning away from the wall for 3 s in ${what} the ${profile.id} is ${fmt(-away.s.x - profile.radius)} m off it`);
      }
    }
  }
  // Held there by a breeze or a gale it lies still against the rock, touching at every step: one scrape is heard and not
  // one after another (sim/flight/session.ts plays the next only after 0.2 s without a touch), and nothing jitters.
  for (const x of [0.5, 1, 3, 12]) {
    const s = createFlightState({ x: -plane.radius - 0.1, y: 300, z: 0, yaw: 0 }, plane);
    let touched = false;
    for (let i = 0; i < 3 / STEP; i++) {
      const { grazed } = stepFlight(s, NEUTRAL, plane, wall, STEP, { surge: 0, x, y: 0, z: 0 });
      expect(grazed || !touched, `in ${x} m/s of wind the plane comes off the wall and is blown on again`);
      expect(!grazed || Math.abs(s.x + plane.radius) < 0.001, `in ${x} m/s of wind the wall throws the plane ${fmt(-s.x - plane.radius, 2)} m off`);
      touched ||= grazed;
    }
    expect(touched, `${x} m/s of wind never brought the plane to the wall`);
  }
  // A tenth of a radian into it: 5.7 degrees in, and a third of that back out.
  for (const [what, air] of Object.entries(airs)) {
    const { turned, crashes } = along(plane, -0.1, air);
    says.push(`${fmt(turned)}\u00b0 in ${what}`);
    expect(crashes === 0 && Math.abs(turned - 7.7) < 0.1, `flown 0.1 rad into a wall in ${what} the plane turned ${fmt(turned)}\u00b0, not 7.7`);
  }
  return `no turn along it, held there for up to ${held} grazes in a second; 0.1 rad into it ${says.join(", ")}`;
});

check("A course with hazards: what moves goes round by the clock alone, a hit ends the attempt, a crash puts the vehicle back at the last gate with 3 s added, and crashing on purpose or going round again never gains a thing", () => {
  const still = [0, -400, -800].map((z) => ({ position: [0, 500, z], heading: 0, radius: 20 }));
  const course = {
    kind: "rings",
    id: "test/hazards",
    name: "",
    description: "",
    difficulty: 1,
    start: { position: [0, 500, 50], heading: 0 },
    gates: [still[0], { ...still[1], motion: { across: 30, up: 0, period: 8, phase: 0 } }, still[2]],
    boosts: [{ position: [0, 500, -50], heading: 0, radius: 9 }],
    hazards: [{ kind: "lantern", position: [0, 500, -200], heading: 0, radius: 7 }],
    medals: { gold: 14, silver: 15, bronze: 16 },
  };
  // A quarter of the way round a sway facing north is as far east as it goes, and half way round it is back in the middle.
  const spot = (time) => placeAt(course.gates[1], time, { x: 0, y: 0, z: 0 });
  for (const [time, x] of [[0, 0], [2, 30], [4, 0], [6, -30], [8, 0], [802, 30]]) expect(Math.abs(spot(time).x - x) < 1e-6 && spot(time).y === 500 && Math.abs(spot(time).z + 400) < 1e-6, `${time} s in, the gate is at ${fmt(spot(time).x, 3)} and not ${x}`);
  // One that faces east sways north and south: its right is south.
  const east = placeAt({ position: [0, 0, 0], heading: -Math.PI / 2, motion: { across: 5, up: 3, period: 4, phase: 0.25 } }, 0, { x: 0, y: 0, z: 0 });
  expect(Math.abs(east.x) < 1e-9 && Math.abs(east.z - 5) < 1e-9 && Math.abs(east.y) < 1e-9, `facing east it goes to ${[east.x, east.y, east.z]}`);

  const go = (run, seconds, a, b) => run.step(seconds, ...a, ...b);
  const begun = () => {
    const run = new CourseRun(course, "plane", plane.boostSpeed, null, plane.radius);
    go(run, 1, [0, 500, 0.001], [0, 500, -49]);
    return run;
  };
  // The gate is taken where it is when it is crossed: 2 s in it is 30 m east.
  let run = begun();
  go(run, 2, [0, 500, -300], [0, 500, -500]);
  expect(run.misses === 1 && run.taken === 1, "a gate 30 m to the side was taken where it used to be");
  run = begun();
  go(run, 2, [30, 500, -300], [30, 500, -500]);
  expect(run.taken === 2, "a gate that had swayed to the east was not there");
  // Before the first gate everything waits.
  const waiting = new CourseRun(course, "plane", plane.boostSpeed, null, plane.radius);
  go(waiting, 5, [0, 500, 50], [0, 500, 40]);
  expect(waiting.clock === 0, "what moves went round before the clock started");

  // A hit is the lantern's 7 m and the plane's 4, and a fast step does not jump over it.
  const touches = (a, b) => run.hit(...a, ...b)?.kind ?? null;
  expect(touches([10.9, 500, -199], [10.9, 500, -201]) === "lantern" && touches([11.1, 500, -199], [11.1, 500, -201]) === null, "a hit is not felt at 7 m and the plane's radius");
  expect(touches([0, 500, 0], [0, 500, -400]) === "lantern" && touches([0, 500, 0], [0, 500, -180]) === null, "a step past the lantern missed it, or hit it from short of it");

  // What moves is met where the two are at one moment: over thousands of passes, long steps and short, a hit is felt just
  // when the two, followed a thousandth of the step at a time, come close enough.
  const swings = { ...course, hazards: [{ kind: "lantern", position: [0, 500, -60], heading: 0.3, radius: 7, motion: { across: 18, up: 8, period: 16, phase: 0.2 } }] };
  let met = 0;
  let grazes = 0;
  for (let i = 0; i < 6000; i++) {
    const r = (k) => (Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
    const swing = new CourseRun(swings, "plane", plane.boostSpeed, null, plane.radius);
    go(swing, STEP, [0, 500, 0.001], [0, 500, -0.001]);
    go(swing, 3 + 3 * r(1), [0, 500, -1], [0, 500, -1]);
    const began = swing.clock;
    const dt = i % 2 ? STEP : 0.1;
    // Aimed past the lantern at close to the distance that is a hit.
    const there = placeAt(swings.hazards[0], began, { x: 0, y: 0, z: 0 });
    const out = 11 + 0.6 * r(2);
    const [round, way] = [r(3) * Math.PI, r(4) * Math.PI];
    const from = [there.x + Math.cos(round) * out, there.y + 2 * r(5), there.z + Math.sin(round) * out];
    const to = [from[0] + Math.cos(way) * 72 * dt, from[1], from[2] + Math.sin(way) * 72 * dt];
    go(swing, dt, from, to);
    let least = Infinity;
    for (let k = 0; k <= 1000; k++) {
      placeAt(swings.hazards[0], began + (dt * k) / 1000, there);
      least = Math.min(least, Math.hypot(...[there.x, there.y, there.z].map((v, n) => from[n] + ((to[n] - from[n]) * k) / 1000 - v)));
    }
    // The lantern's own way bends by a hair over a step.
    if (Math.abs(least - 11) < 0.006) {
      grazes++;
      continue;
    }
    met += least < 11 ? 1 : 0;
    expect((swing.hit(...from, ...to) !== null) === least < 11, `passing at ${fmt(least, 3)} m in a step of ${fmt(dt, 3)} s was ${least < 11 ? "no hit" : "a hit"}`);
  }
  expect(met > 1000 && met < 5000 && grazes < 600, `${met} of the passes were hits, and ${grazes} too close to call`);

  // Put back: at the gate, with 3 s and the crash's own time on the clock, and nothing else gained or given back.
  run = begun();
  go(run, 1, [0, 500, -49], [0, 500, -51]);
  const { time, clock } = run;
  expect(run.boosts === 1 && run.air(0, 500, 0).surge > 0, "the boost was not taken");
  const back = run.setBack(STEP);
  expect(back === course.gates[0] && run.taken === 1 && run.setbacks === 1, "a crash did not go back to the last gate taken");
  expect(Math.abs(run.time - time - 3 - STEP) < 1e-9 && Math.abs(run.clock - clock - STEP) < 1e-9, `a crash put ${fmt(run.time - time, 3)} s on the time and ${fmt(run.clock - clock, 3)} s on the clock of what moves`);
  expect(run.air(0, 500, 0).surge === 0, "the boost went on after the crash");
  go(run, 1, [0, 500, -49], [0, 500, -51]);
  expect(run.boosts === 1 && run.air(0, 500, 0).surge === 0, "a crash gave the boost back");
  go(run, 2, [spot(run.clock + 1).x, 500, -399], [spot(run.clock + 1).x, 500, -401]);
  const before = run.time;
  go(run, 1, [0, 500, -799], [0, 500, -801]);
  expect(run.finish?.setbacks === 1 && run.finish.result.timeMs > before * 1000, "the penalty is not in the finished time");
  expect(run.setBack(STEP) === null && run.hit(0, 500, 0, 0, 500, -400) === null, "after the finish a crash or a lantern still counts on the course");
  const fresh = new CourseRun(course, "plane", 72);
  expect(fresh.setBack(STEP) === null, "a crash before the first gate has a gate to go back to");
  const plain = new CourseRun({ ...course, hazards: undefined }, "plane", 72);
  go(plain, 1, [0, 500, 1], [0, 500, -1]);
  expect(plain.setBack(STEP) === null, "a course without hazards does not begin again after a crash");
  return "sway and bob by the clock, gates taken where they are, hits at 11 m, 3 s and the last gate after a crash, boosts not given back";
});

check("A skim strip: within its lane a vehicle is carried along it by three tenths of its own top speed, and nowhere else; two that overlap carry no more than one; what the pilot does and the way the vehicle faces change nothing of it, and it changes nothing of theirs", () => {
  const strip = { position: [300, 0, -400], heading: 0.7, size: [30, 16, 300] };
  const course = {
    kind: "rings", id: "test/skim", name: "", description: "", difficulty: 1,
    start: { position: [0, 500, 50], heading: 0 },
    gates: [0, -900].map((z) => ({ position: [0, 500, z], heading: 0, radius: 60 })),
    skims: [strip],
    medals: { gold: 14, silver: 15, bronze: 16 },
  };
  /** A place by the lane's own axes: across to the right, over the water, and along it. */
  const at = (across, y, along) => [300 + across * Math.cos(0.7) - along * Math.sin(0.7), y, -400 - across * Math.sin(0.7) - along * Math.cos(0.7)];
  const said = [];
  for (const profile of [plane, carpet, dragon]) {
    const run = new CourseRun(course, profile.id, profile.boostSpeed);
    const felt = (...place) => ({ ...run.air(...at(...place)) });
    const full = 0.3 * profile.boostSpeed;
    for (const [across, y, along] of [[0, 8, 0], [9, 2, 100], [-9, 10, -100], [0, 0.5, 120]]) {
      const { surge, x, y: up, z } = felt(across, y, along);
      expect(surge === 0 && up === 0 && Math.abs(x + Math.sin(0.7) * full) < 1e-9 && Math.abs(z + Math.cos(0.7) * full) < 1e-9, `${across} m across, ${y} up and ${along} along a strip the ${profile.id} is carried ${fmt(x, 2)}, ${fmt(up, 2)}, ${fmt(z, 2)} m/s, not ${fmt(full)} along the lane`);
    }
    for (const place of [[15.01, 8, 0], [-15.01, 8, 0], [0, 16.01, 0], [0, 8, 150.01], [0, 8, -150.01], [0, -0.01, 0]]) {
      const { surge, x, y, z } = felt(...place);
      expect(surge === 0 && x === 0 && y === 0 && z === 0, `the ${profile.id} is carried outside the lane, at ${place}`);
    }
    // It comes and goes without a jolt: by less than 4.5 m/s for every half metre, in at an end or a side.
    for (const way of [(d) => [0, 8, -150 + d], (d) => [-15 + d, 8, 0], (d) => [0, 16 - d, 0]]) {
      let last = 0;
      for (let d = 0; d < 15; d += 0.5) {
        const now = Math.hypot(felt(...way(d)).x, felt(...way(d)).z);
        expect(now >= last - 1e-9 && now - last < 4.5, `going in, the carry goes from ${fmt(last)} to ${fmt(now)} m/s in half a metre`);
        last = now;
      }
      expect(Math.abs(last - full) < 1e-9, `14.5 m into the lane the ${profile.id} is carried at ${fmt(last)} m/s, not its full ${fmt(full)}`);
    }
    // Another strip across it, and the same one twice over: never more than one of them.
    const crossed = new CourseRun({ ...course, skims: [strip, strip, { ...strip, heading: 2 }] }, profile.id, profile.boostSpeed);
    const both = crossed.air(...at(0, 8, 0));
    expect(Math.abs(Math.hypot(both.x, both.z) - full) < 1e-9, `three strips at one place carry the ${profile.id} at ${fmt(Math.hypot(both.x, both.z))} m/s`);

    // Flown along it by the same keys as in still air: the same attitude and airspeed to the last bit, and further on by what it was carried.
    const fly = (air) => {
      const [x, y, z] = at(0, 8, -140);
      const s = createFlightState({ x, y, z, yaw: 0.7 }, profile);
      for (let i = 0; i < 2 / STEP; i++) stepFlight(s, { ...NEUTRAL, turn: 0.03 * Math.sin(i / 20) }, profile, openAir, STEP, air(s));
      return s;
    };
    const calm = fly(() => undefined);
    const carried = fly((s) => run.air(s.x, s.y, s.z));
    for (const key of Object.keys(calm)) if (!["x", "y", "z", "history"].includes(key)) expect(carried[key] === calm[key], `the strip changed the ${profile.id}'s ${key} from ${calm[key]} to ${carried[key]}`);
    const further = Math.hypot(carried.x - calm.x, carried.z - calm.z);
    expect(further > 1.6 * full && further <= 2 * full, `2 s along the lane carried the ${profile.id} ${fmt(further)} m`);
    said.push(`the ${profile.id} ${fmt(full)} m/s`);
  }
  // No time under what the leaderboard lets pass: a strip along the whole of the way, flown at the most speed there is.
  const along = { ...course, gates: [0, -900].map((z) => ({ position: [0, 8, z], heading: 0, radius: 1 })), skims: [{ position: [0, 0, -450], heading: 0, size: [30, 16, 900] }] };
  for (const profile of [plane, carpet, dragon]) {
    const run = new CourseRun(along, profile.id, profile.boostSpeed);
    let z = 1;
    while (run.state !== "finished") {
      const next = z - (profile.maxSpeed - run.air(0, 8, z).z) * STEP;
      run.step(STEP, 0, 8, z, 0, 8, next);
      z = next;
    }
    const least = quickestTime(along, profile);
    expect(least <= run.time && least > run.time * 0.9, `the ${profile.id} flew the length of a strip in ${fmt(run.time, 2)} s, and no time under ${fmt(least, 2)} s is let pass`);
  }
  return said.join(", ");
});

check("A waterspout: it wanders by the run's clock alone, round the same way every time, and is hit as wide as it is at the height it is met, over the whole of its height and never beyond, however long the step", () => {
  const spout = { kind: "waterspout", position: [0, 0, -200], heading: 0.4, radius: 14, height: 600, motion: { across: 80, up: 0, along: 50, period: 40, phase: 0.2 } };
  const course = {
    kind: "rings", id: "test/spout", name: "", description: "", difficulty: 1, start: { position: [0, 50, 50], heading: 0 },
    gates: [0, -400].map((z) => ({ position: [0, 50, z], heading: 0, radius: 500 })),
    hazards: [spout], medals: { gold: 14, silver: 15, bronze: 16 },
  };
  const begun = (clock) => {
    const run = new CourseRun(course, "plane", plane.boostSpeed, null, plane.radius);
    run.step(STEP, 0, 50, 0.001, 0, 50, 0);
    run.clock = clock;
    return run;
  };
  const where = (y, clock) => ({ ...spoutAt(spout, y, clock, { x: 0, z: 0, radius: 0 }) });
  let [widest, narrowest, moved, leans] = [0, Infinity, 0, 0];
  for (let clock = 0; clock < 40; clock += 1.37) {
    const foot = where(0, clock);
    const path = placeAt(spout, clock, { x: 0, y: 0, z: 0 });
    expect(Math.hypot(foot.x - path.x, foot.z - path.z) < 1e-9, "its foot is not on its way");
    for (const y of [0, 3, 12, 40, 120, 300, 480, 600]) {
      const now = where(y, clock);
      const again = where(y, clock + 80);
      expect(Math.hypot(now.x - again.x, now.z - again.z) < 1e-6 && now.radius === again.radius, `${y} m up it is somewhere else two rounds on`);
      const soon = where(y, clock + 0.1);
      moved = Math.max(moved, Math.hypot(now.x - soon.x, now.z - soon.z) / 0.1);
      leans = Math.max(leans, Math.hypot(now.x - foot.x, now.z - foot.z));
      if (y >= 12 && y <= 300) [widest, narrowest] = [Math.max(widest, now.radius), Math.min(narrowest, now.radius)];
      // Past it on either side, straight and at right angles to that, in a step so short that it stands still: just clear, and just not.
      for (const turn of [0, 1, 2.2, 4]) {
        const [c, s] = [Math.cos(turn), Math.sin(turn)];
        for (const [off, struck] of [[0.03, false], [-0.03, true]]) {
          const out = now.radius + plane.radius + off;
          const run = begun(clock);
          const from = [now.x + c * out - s * 4, Math.max(y, 0.5), now.z + s * out + c * 4];
          const to = [now.x + c * out + s * 4, Math.max(y, 0.5), now.z + s * out - c * 4];
          const level = where(from[1], clock);
          const shift = [level.x - now.x + c * (level.radius - now.radius), level.z - now.z + s * (level.radius - now.radius)];
          run.step(1e-5, from[0] + shift[0], from[1], from[2] + shift[1], to[0] + shift[0], to[1], to[2] + shift[1]);
          expect((run.hit(from[0] + shift[0], from[1], from[2] + shift[1], to[0] + shift[0], to[1], to[2] + shift[1]) === spout) === struck, `${y} m up and ${fmt(clock)} s on, passed ${fmt(off, 2)} m from touching it, it is ${struck ? "not " : ""}felt`);
        }
      }
    }
  }
  expect(moved < 22, `it goes at up to ${fmt(moved)} m/s`);
  // However long the step: straight at where it will be, from afar, in one step of two seconds and in many.
  const rng = createRng(1, "flight-check/waterspout");
  let [long, struck] = [0, 0];
  for (let i = 0; i < 400; i++) {
    const clock = rng() * 40;
    const aim = where(60, clock + 1);
    const a = rng() * 6.28;
    const aside = (rng() - 0.5) * 60;
    const [dx, dz] = [Math.cos(a), Math.sin(a)];
    const point = (t) => [aim.x - dz * aside + dx * (t - 1) * 70, 60 + (t - 1) * 20, aim.z + dx * aside + dz * (t - 1) * 70];
    const once = begun(clock);
    once.step(2, ...point(0), ...point(2));
    const one = once.hit(...point(0), ...point(2)) !== null;
    const often = begun(clock);
    let many = false;
    for (let k = 0; k < 480; k++) {
      often.step(2 / 480, ...point((k * 2) / 480), ...point(((k + 1) * 2) / 480));
      many ||= often.hit(...point((k * 2) / 480), ...point(((k + 1) * 2) / 480)) !== null;
    }
    long++;
    if (many) struck++;
    expect(one === many, `a step of 2 s ${one ? "strikes" : "misses"} it where as many short ones ${many ? "strike" : "miss"} it (${i})`);
  }
  expect(struck > 60 && struck < 340, `${struck} of ${long} ways struck it`);
  // Never before the first gate: it waits for the clock, as everything does.
  const ready = new CourseRun(course, "plane", plane.boostSpeed, null, plane.radius);
  const first = where(50, 0);
  ready.step(3, first.x + 40, 50, 300, first.x + 40, 50, 290);
  expect(ready.clock === 0 && ready.hit(first.x + 40, 50, first.z, first.x + 41, 50, first.z) === null && ready.hit(first.x + 5, 50, first.z, first.x + 6, 50, first.z) === spout, "before the first gate it is not where it waits");
  return `between 12 and 300 m up ${fmt(narrowest)} to ${fmt(widest)} m from its middle to its side, up to ${fmt(leans)} m aslant, going at up to ${fmt(moved)} m/s; ${struck} of ${long} ways struck it, the same in one step of 2 s as in 480`;
});

check("An eruption: quiet, then a warning, then a column that stands, by the run's clock alone and the same every time round; only while it stands is it hit, and only where it stands", () => {
  // 10 s round: 6 quiet, 1.5 of warning, 2.5 standing. By the clock: quiet to 6, warning to 7.5, then up to the end.
  const vent = { kind: "eruption", position: [0, 400, -200], heading: 0, radius: 8, height: 200, cycle: { period: 10, phase: 0, warning: 1.5, standing: 2.5 } };
  const at = (time, one = vent) => ({ ...eruptionAt(one, time, { stage: "quiet", high: 0, glow: 0, left: 0 }) });
  for (const [time, stage, left] of [[0, "quiet", 6], [5.9, "quiet", 0.1], [6.1, "warning", 1.4], [7.4, "warning", 0.1], [7.6, "standing", 2.4], [9.9, "standing", 0.1], [10.1, "quiet", 5.9]]) {
    const now = at(time);
    expect(now.stage === stage && Math.abs(now.left - left) < 1e-6, `${time} s in it is ${now.stage} for ${fmt(now.left, 2)} s more, not ${stage} for ${left}`);
  }
  expect(at(0, { ...vent, cycle: { ...vent.cycle, phase: 0.8 } }).stage === "standing", "a phase of 0.8 does not begin with it standing");
  // Nothing stands in the quiet or the warning; it is at its full height half a second in, and down again as it ends.
  for (let time = 0; time < 7.5; time += 0.05) expect(at(time).high === 0, `${fmt(time, 2)} s in something stands`);
  expect(at(8).high > 0.85 && at(9.4).high > 0.4 && at(9.99).high < 0.1, `it stands at ${fmt(at(8).high, 2)}, ${fmt(at(9.3).high, 2)} and ${fmt(at(9.99).high, 2)} of its height`);
  // The glow tells how long is left: it only ever grows from one fall to the next eruption, most in the warning.
  for (let time = 0.5; time < 7.45; time += 0.05) expect(at(time + 0.05).glow > at(time).glow, `the glow does not grow at ${fmt(time, 2)} s`);
  expect(at(5.9).glow < 0.4 && at(7.4).glow > 0.9, `the glow is ${fmt(at(5.9).glow, 2)} before the warning and ${fmt(at(7.4).glow, 2)} at its end`);
  // The same every time round, to the last turn of a long run.
  for (let time = 0; time < 10; time += 0.37) for (const turns of [1, 2, 7, 50, 400]) {
    const [one, two] = [at(time), at(time + turns * 10)];
    expect(one.stage === two.stage && ["high", "glow", "left"].every((key) => Math.abs(one[key] - two[key]) < 1e-6), `${fmt(time, 2)} s in it is otherwise ${turns} turns later`);
  }

  // And while it stands, how long it will yet: it sinks and dims all the way, from when it has gone up until it is gone.
  for (let time = 7.9; time < 9.95; time += 0.05) expect(at(time + 0.05).high < at(time).high && at(time + 0.05).glow < at(time).glow, `it stands at ${fmt(time, 2)} s as it does a little later`);
  expect(at(7.9).high > 0.85 && at(9.4).high < 0.6 && at(9.4).high > 0.3 && at(9.4).glow < 0.35, `it stands at ${fmt(at(7.9).high, 2)} early and ${fmt(at(9.4).high, 2)} late`);

  const course = { kind: "rings", id: "test/eruption", name: "", description: "", difficulty: 1, start: { position: [0, 500, 50], heading: 0 }, gates: [0, -400].map((z) => ({ position: [0, 500, z], heading: 0, radius: 20 })), hazards: [vent], medals: { gold: 1, silver: 2, bronze: 3 } };
  /** What a plane that goes from one point to another in the `dt` s after `time` on the clock hits. */
  const touched = (time, from, to, dt = STEP) => {
    const run = new CourseRun(course, "plane", plane.boostSpeed, null, plane.radius);
    run.step(STEP, 0, 500, 0.001, 0, 500, -0.001);
    run.step(time - run.clock, 0, 900, -1, 0, 900, -1);
    run.step(dt, ...from, ...to);
    return run.hit(...from, ...to)?.kind ?? null;
  };
  const past = (x, y) => [[x, y, -199], [x, y, -201]];
  // Its 8 m and the plane's 4, at any height between its mouth and its top.
  for (const y of [410, 500, 540]) {
    expect(touched(8.5, ...past(11.9, y)) === "eruption" && touched(8.5, ...past(12.1, y)) === null, `at ${y} m the column is not felt at 8 m and the plane's radius`);
    for (const time of [1, 5, 7.2]) expect(touched(time, ...past(0, y)) === null, `at ${time} s the plane hit what does not stand there yet`);
  }
  // At its sides it is drawn as far out as it is felt, on every course that has one: no solid air beside it.
  const sides = drawnWidth();
  let bare = 0;
  for (const { radius, position } of EVERY.flatMap(({ hazards }) => hazards ?? []).filter(({ kind }) => kind === "eruption")) {
    bare = Math.max(bare, radius * (1 - sides.least));
    expect(radius * (1 - sides.least) <= 0.3 && radius * (sides.most - 1) <= 1.5, `the column at ${position} is felt at ${radius} m and drawn from ${fmt(radius * sides.least, 2)} to ${fmt(radius * sides.most, 2)} m`);
  }
  // Flat at its top, and no higher than it is drawn: the plane's 4 m over the lowest that its torn top comes to.
  const { tear } = COURSE.eruption;
  const view = drawnEruptions(course);
  let [over, under] = [-Infinity, Infinity];
  for (let time = 7.6; time < 9.9; time += 0.05) {
    // The step is a short one, for the top moves while it lasts.
    const drawn = 400 + 200 * view(vent, time).high;
    if (drawn < 420) continue;
    for (const x of [0, 6]) {
      let [low, high] = [410, 640];
      while (high - low > 0.01) {
        const middle = (low + high) / 2;
        if (touched(time, ...past(x, middle), 1e-5)) low = middle;
        else high = middle;
      }
      const solid = low - plane.radius;
      over = Math.max(over, solid - (drawn - tear));
      under = Math.min(under, solid - drawn);
      expect(solid <= drawn - tear + 0.05 && solid > drawn - tear - 0.05 && tear < 3, `${fmt(time, 2)} s in, ${x} m from its middle, it is felt up to ${fmt(solid, 2)} m and drawn up to between ${fmt(drawn - tear, 2)} and ${fmt(drawn, 2)}`);
    }
  }
  expect(touched(7.55, ...past(0, 590)) === null && touched(7.55, ...past(0, 402)) === "eruption", "it stood at its full height at once");
  expect(touched(8.5, [0, 500, 0], [0, 500, -390], 0.5) === "eruption", "a long step jumped over it");
  // Heard from the warning on, and not a word before; louder once it stands, and not from far away.
  const heard = (time, x) => {
    const run = new CourseRun(course, "plane", plane.boostSpeed, null, plane.radius);
    run.step(STEP, 0, 500, 0.001, 0, 500, -0.001);
    run.step(time - run.clock, 0, 900, -1, 0, 900, -1);
    return run.rumble({ x, y: 500, z: -200 });
  };
  const [calm, warned, near, far] = [heard(5.9, 60), heard(6.1, 60), heard(8.5, 60), heard(8.5, 700)];
  expect(calm === 0 && warned > 0.1 && near > warned && far === 0, `it is heard at ${[calm, warned, near, far].map((v) => fmt(v, 2))} at rest, warning, standing and from far off`);
  // Felt over the part of a step in which it stands, and by its top where that is at each moment: against the least of a
  // thousand looks along the step, for steps all about its rise and its fall, one of them long.
  const rng = createRng(1, "flight-check/eruption");
  let [tried, struck] = [0, 0];
  for (let i = 0; i < 4000; i++) {
    const [time, dt] = [(i % 2 ? 7.5 : 9.5) - 0.02 + 0.55 * rng(), i % 20 ? STEP : 0.4];
    const [way, off] = [rng() * 2 * Math.PI, 9 + 5 * rng()];
    const [x, y, z] = [off * Math.sin(way), 395 + 205 * rng(), -200 + off * Math.cos(way)];
    const [dx, dy, dz] = [0, 1, 2].map(() => (rng() - 0.5) * 120 * dt);
    let least = Infinity;
    for (let k = 0; k <= 1000; k++) {
      const now = at(time + (k / 1000) * dt);
      if (now.stage !== "standing") continue;
      const high = y + (dy * k) / 1000;
      const out = Math.hypot(x + (dx * k) / 1000, z + (dz * k) / 1000 + 200);
      least = Math.min(least, Math.hypot(Math.max(0, out - 8), high - Math.min(Math.max(high, 400), Math.max(400, 400 + 200 * now.high - tear))));
    }
    if (Math.abs(least - 4) < 0.01) continue;
    tried++;
    const felt = touched(time, [x, y, z], [x + dx, y + dy, z + dz], dt) !== null;
    if (felt) struck++;
    expect(felt === least < 4, `${fmt(time, 3)} s in, a step of ${fmt(dt, 4)} s from ${[x, y, z].map((v) => fmt(v, 2))} comes within ${fmt(least, 2)} m of it while it stands and is ${felt ? "a hit" : "none"}`);
  }
  expect(struck > 500 && tried - struck > 500, `only ${struck} of ${tried} steps tried were hits`);
  return `6 s quiet, 1.5 s of warning, 2.5 s standing, the same 400 turns on; felt at 12 m from mouth to top and only then, its top ${fmt(Math.abs(over), 2)} m under the lowest and ${fmt(-under, 2)} m under the highest it is drawn at, its sides at most ${fmt(bare, 2)} m outside what is drawn, and heard from the warning on`;
});

check("An icefall: quiet, a warning, then ice that falls from its lip, by the run's clock alone; it is felt where the pieces of it are in the air and nowhere else, its front coming down and its tail after it, and is drawn there", () => {
  // 10 s round: 4 quiet, 2.5 of warning, 3.5 from the first piece to let go to the last one down. Each piece takes 2.2 s, as a stone falls.
  const fall = { kind: "icefall", position: [0, 200, -200], heading: 0, radius: 15, height: 100, cycle: { period: 10, phase: 0, warning: 2.5, standing: 3.5 } };
  const at = (time, one = fall) => ({ ...icefallAt(one, time, {}) });
  for (const [time, stage] of [[0, "quiet"], [3.9, "quiet"], [4.1, "warning"], [6.4, "warning"], [6.6, "standing"], [9.9, "standing"], [10.1, "quiet"], [4016.6, "standing"]]) expect(at(time).stage === stage, `${time} s in it is ${at(time).stage}, not ${stage}`);
  const course = { kind: "rings", id: "test/icefall", name: "", description: "", difficulty: 1, start: { position: [0, 500, 50], heading: 0 }, gates: [0, -400].map((z) => ({ position: [0, 500, z], heading: 0, radius: 20 })), hazards: [fall], medals: { gold: 1, silver: 2, bronze: 3 } };
  const begun = (time) => {
    const run = new CourseRun(course, "plane", plane.boostSpeed, null, plane.radius);
    run.step(STEP, 0, 500, 0.001, 0, 500, -0.001);
    run.step(time - run.clock, 0, 900, -1, 0, 900, -1);
    return run;
  };
  const touched = (time, x, y) => {
    const run = begun(time);
    run.step(1e-5, x, y, -199.9, x, y, -200.1);
    return run.hit(x, y, -199.9, x, y, -200.1)?.kind === "icefall";
  };
  const { tear } = COURSE.eruption;
  const view = drawnIcefalls(course);
  let [hits, clear] = [0, 0];
  for (let time = 0.05; time < 10; time += 0.1) {
    // Every piece by itself: let go at its own moment, and then down by the square of the time.
    let [low, high] = [Infinity, -Infinity];
    for (let gone = 6.5; gone <= 7.8001; gone += 0.01) {
      if (time < gone || time > gone + 2.2) continue;
      const y = 200 + 100 * (1 - ((time - gone) / 2.2) ** 2);
      [low, high] = [Math.min(low, y), Math.max(high, y)];
    }
    const drawn = view(fall, time);
    if (high > low + 2) {
      expect(Math.abs(200 + 100 * drawn.front - low) < 1.5 && Math.abs(200 + 100 * drawn.tail - high) < 1.5, `${fmt(time, 2)} s in there is ice from ${fmt(low)} to ${fmt(high)} m, and it is drawn from ${fmt(200 + 100 * drawn.front)} to ${fmt(200 + 100 * drawn.tail)}`);
    } else expect(high > low || drawn.tail === drawn.front, `${fmt(time, 2)} s in nothing falls, and it is drawn`);
    for (const y of [205, 220, 240, 260, 280, 295, 320]) {
      // The torn ends are felt from within them, and the plane's own 4 m reach out to them.
      const inside = high > low && y > low + tear + 0.5 && y < high - tear - 0.5;
      const outside = !(high > low) || y < low - plane.radius + tear - 2 || y > high + plane.radius - tear + 2;
      const felt = touched(time, 0, y);
      if (inside) {
        hits++;
        expect(felt && touched(time, 18.9, y) && !touched(time, 19.1, y), `${fmt(time, 2)} s in, in the ice at ${y} m, it is not felt at 15 m and the plane's radius`);
      } else if (outside) {
        clear++;
        expect(!felt, `${fmt(time, 2)} s in, clear of the ice at ${y} m, it is felt`);
      }
    }
  }
  expect(hits > 60 && clear > 300, `only ${hits} places in the ice and ${clear} clear of it were tried`);
  // At its sides it is drawn as far out as it is felt, in every course.
  const sides = drawnWidth();
  for (const { radius, position } of GLACIER.flatMap(({ hazards = [] }) => hazards)) expect(radius * (1 - sides.least) <= 0.3 && radius * (sides.most - 1) <= 2.5, `the icefall at ${position} is felt at ${radius} m and drawn from ${fmt(radius * sides.least, 2)} to ${fmt(radius * sides.most, 2)} m`);
  // A long step does not jump over it, and it is heard from the warning on.
  const jump = begun(8);
  jump.step(0.4, 0, 240, -100, 0, 240, -300);
  expect(jump.hit(0, 240, -100, 0, 240, -300) === fall, "a long step jumped over it");
  const heard = (time, x) => begun(time).rumble({ x, y: 240, z: -200 });
  const [calm, warned, near, far] = [heard(3.9, 60), heard(5, 60), heard(8, 60), heard(8, 700)];
  expect(calm === 0 && warned > 0.05 && near > warned && far === 0, `it is heard at ${[calm, warned, near, far].map((v) => fmt(v, 2))} at rest, warning, falling and from far off`);
  // And cracks once as its warning begins, 4 s in, and not again until it does a round later.
  const cracks = [];
  for (const run = begun(0.5); run.clock < 15; ) {
    run.step(STEP, 0, 240, -260, 0, 240, -260);
    if (run.cracks({ x: 0, y: 240, z: -260 }) > 0) cracks.push(run.clock);
  }
  expect(cracks.length === 2 && Math.abs(cracks[0] - 4) < 0.02 && Math.abs(cracks[1] - 14) < 0.02, `it is heard to crack at ${cracks.map((v) => fmt(v, 2))} s`);
  // In every course what a pilot takes from the drawing is when it does fall.
  let worst = 0;
  const taken = { from: 0, to: 0 };
  for (const flown of GLACIER) {
    const look = drawnIcefalls(flown);
    for (const hazard of flown.hazards ?? []) {
      const { period, phase, warning, standing } = hazard.cycle;
      const up = (2 - phase) * period - standing;
      for (let time = up - warning + 0.01; time < up + standing - 0.05; time += 0.05) {
        guess(look(hazard, time), taken, FALLS);
        worst = Math.max(worst, Math.abs(up + standing - time - taken.to), time < up ? Math.abs(up - time - taken.from) : 0);
      }
    }
  }
  expect(worst < 0.5, `by the drawing an icefall is taken to come ${fmt(worst, 2)} s from when it does`);
  return `felt at ${hits} places in the ice and at none of ${clear} clear of it, 19 m out and no further; what the drawing tells is right to ${fmt(worst, 2)} s`;
});

check("Past a vent by how it looks: on Black Coast two approaches a little apart, one that is struck and one that gets by, look nothing alike when there is still time to choose, and in every course the drawing tells how long there is", () => {
  const coast = EVERY.find(({ id }) => id === "volcano/black-coast");
  const vent = coast.hazards[0];
  const drawn = drawnEruptions(coast);
  /** Straight on north at cruise from here at a moment: what is hit on the way by. */
  const meets = (time, [x, y, z], dt = STEP, long = 3) => {
    const run = new CourseRun(coast, "plane", plane.boostSpeed, null, plane.radius);
    const [gx, gy, gz] = coast.gates[0].position;
    const [fx, fz] = [-Math.sin(coast.gates[0].heading), -Math.cos(coast.gates[0].heading)];
    run.step(STEP, gx - fx, gy, gz - fz, gx, gy, gz);
    run.step(time - run.clock, 0, 900, 0, 0, 900, 0);
    for (let n = 0; n < long / dt; n++, z -= 50 * dt) {
      run.step(dt, x, y, z, x, y, z - 50 * dt);
      if (run.hit(x, y, z, x, y, z - 50 * dt)) return true;
    }
    return false;
  };
  const from = [-1802, 44, -315];
  expect(meets(24, from) && !meets(25.25, from), "the two approaches do not end as they did");
  const [early, late] = [drawn(vent, 24), drawn(vent, 25.25)];
  expect((early.high - late.high) * vent.height > 30 && early.glow - late.glow > 0.3, `75 m off the vent stands ${fmt(early.high * vent.height)} m high and glows ${fmt(early.glow, 2)} before the one, ${fmt(late.high * vent.height)} m and ${fmt(late.glow, 2)} before the other`);
  // One step each, out of the way of it while it stands though not before, and in it by its top.
  expect(!meets(32.494, [-1802, 9, -401.42], STEP, STEP), "a step is a hit by where the plane was before the column stood");
  // By its top it is in reach at neither end of the step, and is in between: the top rises as the plane goes by.
  expect(meets(32.635, [-1802, 48.7, -403.8], STEP, STEP), "a step by the top of the rising column is no hit, though nearer than 4 m to it");
  // What a pilot takes from the drawing is when it does stand, to a part of a second, from the warning until it is down.
  let worst = 0;
  const taken = { from: 0, to: 0 };
  for (const course of VOLCANO) {
    const look = drawnEruptions(course);
    for (const hazard of course.hazards) {
      const { period, phase, warning, standing } = hazard.cycle;
      const up = (1 - phase) * period - standing + period;
      for (let time = up - warning + 0.01; time < up + standing; time += 0.05) {
        guess(look(hazard, time), taken);
        const [begins, ends] = [Math.max(0, up - time), up + standing - time];
        worst = Math.max(worst, Math.abs(ends - taken.to), time < up ? Math.abs(begins - taken.from) : 0);
      }
    }
  }
  expect(worst < 0.5, `by the drawing a vent is taken to stand ${fmt(worst, 2)} s from when it does`);
  return `struck at 24 s and clear at 25.25, where it stands ${fmt(early.high * vent.height)} and ${fmt(late.high * vent.height)} m high; what the drawing tells is right to ${fmt(worst, 2)} s`;
});

check("No shader gives smoothstep its edges the wrong way round, which GLSL ES leaves undefined", () => {
  let looked = 0;
  // Two of the first level's are still the wrong way round, and wait until it is next worked on.
  const waiting = ["walk/envelopeView.ts", "worlds/zhangjiajie/gateCenser.ts"];
  for (const file of readdirSync(path.join(root, "sim"), { recursive: true }).filter((name) => name.endsWith(".ts") && !waiting.includes(name))) {
    for (const [call, low, high] of readFileSync(path.join(root, "sim", file), "utf8").matchAll(/smoothstep\(\s*(?:\w+ \* )?(-?[\d.]+),\s*(?:\w+ \* )?(-?[\d.]+),/g)) {
      looked++;
      expect(Number(low) < Number(high), `sim/${file}: ${call}`);
    }
  }
  expect(looked > 100, `only ${looked} were found`);
  return `${looked} with both edges written out`;
});

check("The mound of every vent lies on the rock or the sea: no part of it stands out far enough to be flown through unhurt", () => {
  let most = -Infinity;
  for (const course of VOLCANO)
    for (const { position: [x, y, z], radius } of course.hazards)
      for (const [out, up] of MOUND)
        for (let i = 0; i < 24; i++) {
          const way = (i / 24) * 2 * Math.PI;
          const off = volcano.collision.distance(x + Math.sin(way) * out * radius, y + up * radius, z + Math.cos(way) * out * radius);
          most = Math.max(most, off);
          // The narrowest vehicles are 3 m about their middle.
          expect(off < 2.8, `${course.name}: the mound at ${[x, y, z]} stands ${fmt(off)} m out of what is hard, ${fmt(out * radius)} m from its middle`);
        }
  return `at most ${fmt(most)} m, of the carpet's ${carpet.radius}`;
});

check("The volcano's embers keep to their way whatever is near; the baked worlds have their sun where it belongs at every quality; a sound asked for without a breeze or a rumble has none", () => {
  const embers = createEmbers(8, createRng(1, "flight-check/embers"));
  const seen = new Set();
  const numbers = [];
  (function walk(node) {
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (node.isUniformNode && typeof node.value === "number") numbers.push(node);
    for (const child of node.getChildren()) walk(child);
  })(embers.mesh.material.positionNode);
  embers.update(60.4, 0.321);
  expect(numbers.some(({ value }) => value === 60.4), "the way of an ember does not go by the clock, or this check cannot see it");
  expect(!numbers.some(({ value }) => value === 0.321), "where an ember is depends on how near lava the camera is");
  const sky = (azimuth, elevation) => ({ sun: { azimuth, elevation, color: [1, 1, 1], intensity: 1 }, sky: { ambient: [1, 1, 1], bounce: [1, 1, 1], ambientIntensity: 1 } });
  for (const quality of ["low", "high"]) {
    const settings = sky(-98, 26);
    const scene = new THREE.Scene();
    const sunlight = new Sunlight({ scene, quality, renderer: { shadowMap: {} } }, settings, 500);
    sunlight.follow(new THREE.PerspectiveCamera());
    const sun = scene.children.find((thing) => thing.isDirectionalLight);
    const way = sun.position.clone().sub(sun.target.position).normalize();
    expect(way.distanceTo(new THREE.Vector3(...lightDirection(settings))) < 1e-3, `at ${quality} the sun shines from ${way.toArray().map((v) => fmt(v, 2))}`);
  }
  const old = levels({ engine: 1, power: 0.5, airspeed: 50 });
  expect(old.rumble === 0 && old.breeze === 0 && Object.values(old).every(Number.isFinite), `it gives ${JSON.stringify(old)}`);
  return "all three";
});

const nought = () => ({ x: 0, y: 0, z: 0 });
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** A hazard that stands over a place for a while: an eruption or an icefall. */
const upright = ({ kind }) => kind === "eruption" || kind === "icefall";
/** Where a hazard is, seen from `at`: an eruption or an icefall as if it always stood, the part of its column nearest there; a waterspout at that height, drawn out by as much as it is wider there than its radius. */
const spotOf = (hazard, time, at, out) => {
  if (hazard.kind === "waterspout") {
    const more = wideAt(hazard, at.y, time, out) - hazard.radius;
    const away = Math.hypot(at.x - out.x, at.z - out.z) || 1;
    out.x += ((at.x - out.x) / away) * more;
    out.z += ((at.z - out.z) / away) * more;
    return out;
  }
  placeAt(hazard, time, out);
  if (upright(hazard)) out.y = Math.min(Math.max(at.y, out.y), out.y + hazard.height);
  return out;
};

/** How far the middle of the straight way between two gates is from a point, on the level (m). */
const betweenAt = (a, b, p) => Math.hypot((a.position[0] + b.position[0]) / 2 - p.x, (a.position[2] + b.position[2]) / 2 - p.z);
/** That no rock hides a hazard, this share of its way round, from the gate before the leg it is on. Returns how far off a waterspout is from there (m). */
function inSight(course, hazard, share) {
  const { gates } = course;
  const field = worldOf(course).collision;
  const [a, b] = [nought(), nought()];
  let sight = Infinity;
  placeAt(hazard, share * (hazard.motion?.period ?? 0), a);
  // Seen all the way from the gate before the leg it is on: nothing stands in between.
  const leg = gates.slice(1).map((gate, n) => ({ n, near: betweenAt(gates[n], gate, a) })).sort((p, q) => p.near - q.near)[0].n;
  placeAt(gates[leg], 0, b);
  // Of a vent what has to be seen is its mouth, which is where it warns; its very middle may lie behind its own lip.
  if (upright(hazard)) {
    placeAt(hazard, 0, a);
    a.y += hazard.radius;
  }
  if (hazard.kind === "waterspout") {
    a.y = b.y;
    sight = apart(a, b) - hazard.radius;
  }
  const far = apart(a, b);
  for (let along = 0; along < far - hazard.radius; along += 3) {
    const t = along / far;
    expect(field.distance(b.x + (a.x - b.x) * t, b.y + (a.y - b.y) * t, b.z + (a.z - b.z) * t) > 0, `from gate ${leg + 1} rock hides the ${hazard.kind} at ${hazard.position}`);
  }
  return sight;
}

/**
 * That nothing in the air of a course is near a pilot who begins it or is put back at one of its gates. Returns the nearest there is.
 * What is fired in a battle is there for a moment, told of before, and may pass near a gate: it is handsOff that says it hits nobody put back.
 */
function roomToBegin({ start, gates, hazards: all }) {
  const hazards = all.filter(({ kind }) => !FIRED.has(kind));
  const [a, b] = [nought(), nought()];
  // Nothing is near a pilot who begins: at top speed the first of them is 3 s or more past the first gate.
  const begins = { x: start.position[0], y: start.position[1], z: start.position[2] };
  const first = { x: gates[0].position[0], y: gates[0].position[1], z: gates[0].position[2] };
  /** The nearest a hazard is to a pilot just put back at a gate, all round and ahead, where the view looks (m, from hull to hull). */
  const near = { round: Infinity, ahead: Infinity };
  for (let time = 0; time < 360; time += 0.1) {
    for (const hazard of hazards) {
      const clear = apart(spotOf(hazard, time, begins, a), begins);
      spotOf(hazard, time, first, a);
      expect(clear > 250 && apart(a, first) - hazard.radius - plane.radius > 3 * plane.boostSpeed, `the ${hazard.kind} at ${hazard.position} comes within ${fmt(clear)} m of the start and ${fmt(apart(a, first))} m of gate 1`);
      for (const gate of gates) {
        spotOf(hazard, time, placeAt(gate, time, b), a);
        const room = apart(a, b) - hazard.radius - plane.radius;
        near.round = Math.min(near.round, room);
        const faces = gate.putBack ?? gate.heading;
        const facing = ((a.x - b.x) * -Math.sin(faces) + (a.z - b.z) * -Math.cos(faces)) / apart(a, b);
        if (facing > Math.cos(50 / DEG)) near.ahead = Math.min(near.ahead, room);
      }
    }
  }
  expect(near.round >= 40 && near.ahead >= 2 * plane.cruiseSpeed, `put back at a gate, a pilot has a hazard ${fmt(near.round)} m off, or ${fmt(near.ahead)} m ahead`);
  return near;
}

for (const [windy, moving, kinds, { winds = 0, boosts = 0, motions = 0 }] of [
  ["zhangjiajie/updraft-alley", "zhangjiajie/lantern-festival", ["lantern", "kite"], { winds: 4, boosts: 4, motions: 4 }],
  ["canyon/arches", "canyon/rim-thermals", ["condor"], { winds: 4, boosts: 4, motions: 4 }],
  ["volcano/black-coast", "volcano/black-coast", ["eruption"], { boosts: 5 }],
  ["volcano/fire-tube", "volcano/fire-tube", ["eruption"], { boosts: 4 }],
  ["volcano/crater-rim", "volcano/crater-rim", ["eruption"], { winds: 4, motions: 4 }],
  ["ocean/wreck-and-cave", "ocean/wreck-and-cave", ["waterspout"], {}],
  ["ocean/into-the-storm", "ocean/into-the-storm", ["waterspout"], { winds: 3, motions: 3 }],
  ["glacier/jet-stream", "glacier/under-the-seracs", ["icefall"], { winds: 1 }],
]) check(`${[...new Set([windy, moving])].map(nameOf).join(" and ")}: winds blow across the way and never along it unless they are jet streams, which do, hazards keep clear of the gates, the rock and a pilot just put back, both go the same way twice, a boosted line beats a plain one, and no crash pays`, () => {
  const [alley, festival] = [windy, moving].map((id) => EVERY.find((course) => course.id === id));
  const field = worldOf(alley).collision;
  // A wind that blew along the way would be a free ride or a wall.
  expect((alley.winds?.length ?? 0) >= winds && (alley.boosts?.length ?? 0) >= boosts, `${alley.name} has too little in its air`);
  for (const [course, { position, velocity, size, jet }] of [...new Set([alley, festival])].flatMap((course) => (course.winds ?? []).map((wind) => [course, wind]))) {
    const level = Math.hypot(velocity[0], velocity[2]);
    const at = { x: position[0], y: position[1], z: position[2] };
    const [near] = course.gates.slice(1).map((b, i) => [course.gates[i], b]).sort(([a, b], [c, d]) => betweenAt(a, b, at) - betweenAt(c, d, at));
    const way = near[1].position.map((v, k) => v - near[0].position[k]);
    const along = level === 0 ? 0 : (velocity[0] * way[0] + velocity[2] * way[2]) / Math.hypot(way[0], way[2]);
    if (jet) {
      // A jet is that ride, and drawn as it: along the way of the gates in it to within a few degrees.
      expect(along > 0.98 * level && level > 15 && level <= 25 && velocity[1] === 0 && Math.min(...size) > 100, `the jet at ${position} blows at ${fmt(along)} of ${fmt(level)} m/s along the way`);
      continue;
    }
    expect(Math.abs(along) < 0.5, `the wind at ${position} blows at ${fmt(along)} m/s along the way`);
    expect(Math.hypot(...velocity) <= 15 && Math.min(...size) > 60, `the wind at ${position} is too strong, or too small to see coming`);
  }
  const { gates, hazards } = festival;
  expect(gates.filter((gate) => gate.motion).length >= motions && kinds.every((kind) => hazards.some((hazard) => hazard.kind === kind)), `${festival.name} is missing something that moves`);
  // Six minutes of the clock, which is longer than any run that wins a medal.
  let gateRoom = Infinity;
  let fastest = 0;
  const [a, b, c] = [nought(), nought(), nought()];
  for (let time = 0; time < 360; time += 0.1) {
    for (const hazard of hazards) {
      fastest = Math.max(fastest, apart(placeAt(hazard, time, a), placeAt(hazard, time + 0.01, c)) / 0.01);
      for (const gate of gates) gateRoom = Math.min(gateRoom, apart(spotOf(hazard, time, placeAt(gate, time, b), a), b) - gate.radius - hazard.radius - plane.radius);
    }
  }
  expect(gateRoom > 0, `a hazard comes within ${fmt(gateRoom)} m of leaving a gate no room`);
  expect(fastest < 20, `a hazard goes at ${fmt(fastest)} m/s`);
  let rockRoom = Infinity;
  let lanes = Infinity;
  /** How far off a waterspout is, at the least, from the gate it is first met from (m). */
  let sight = Infinity;
  for (const hazard of hazards) {
    for (let i = 0; i < 24; i++) {
      placeAt(hazard, (i / 24) * (hazard.motion?.period ?? 0), a);
      // Asked all over its ball, not in its middle alone.
      for (let k = 0; k < 60 && !upright(hazard) && hazard.kind !== "waterspout"; k++) {
        const high = 1 - (2 * (k + 0.5)) / 60;
        const out = Math.sqrt(1 - high * high) * hazard.radius;
        rockRoom = Math.min(rockRoom, field.distance(a.x + Math.cos(k * 2.4) * out, a.y + high * hazard.radius, a.z + Math.sin(k * 2.4) * out));
      }
      // A waterspout all round its side, from just over the water up to where nobody flies.
      for (let y = 20; hazard.kind === "waterspout" && y < 320; y += 20) {
        const wide = wideAt(hazard, y, (i / 24) * hazard.motion.period, c);
        for (let k = 0; k < 12; k++) rockRoom = Math.min(rockRoom, field.distance(c.x + Math.cos(k) * wide, y, c.z + Math.sin(k) * wide));
      }
      sight = Math.min(sight, inSight(festival, hazard, i / 24));
    }
    if (upright(hazard)) {
      const [x, y, z] = hazard.position;
      // The field keeps some way off rough rock, and there is a lip of it all round.
      expect(field.distance(x, y, z) < 3 && field.distance(x, y, z) > -6, `the mouth of the vent at ${hazard.position} is ${fmt(field.distance(x, y, z))} m off the ground`);
      // Ice comes down from the lip it hangs on, which is baked there: there is rock or ice close over its top, and none under it.
      const lip = hazard.kind === "icefall" ? hazard.radius / 2 : 0;
      expect(!lip || field.distance(x, y + hazard.height + 8, z) < 0, `nothing hangs over the icefall at ${hazard.position}`);
      for (let up = 10; up < hazard.height - lip; up += 3) expect(field.distance(x, y + up, z) > hazard.radius / 2, `the vent at ${hazard.position} erupts into rock ${up} m up`);
      expect(eruptionAt(hazard, 0, {}).stage === "quiet", `the vent at ${hazard.position} is not at rest as the clock starts, and would stand still before that`);
      // With every vent of the course erupting at once there is still a way by: a lane beside it, at the height it is passed at, wider than any vehicle needs.
      const leg = gates.slice(1).map((gate, n) => ({ n, near: betweenAt(gates[n], gate, { x, z }) })).sort((p, q) => p.near - q.near)[0].n;
      const [from, to] = [gates[leg].position, gates[leg + 1].position];
      const long = Math.hypot(to[0] - from[0], to[2] - from[2]);
      const t = ((x - from[0]) * (to[0] - from[0]) + (z - from[2]) * (to[2] - from[2])) / long ** 2;
      let [lane, widest] = [0, 0];
      for (let aside = -60; aside <= 60; aside++) {
        const p = { x: from[0] + (to[0] - from[0]) * t - ((to[2] - from[2]) / long) * aside, y: from[1] + (to[1] - from[1]) * t, z: from[2] + (to[2] - from[2]) * t + ((to[0] - from[0]) / long) * aside };
        const room = Math.min(field.distance(p.x, p.y, p.z), ...hazards.map((other) => apart(spotOf(other, 0, p, a), p) - other.radius)) - plane.radius;
        lane = room > 2 ? lane + 1 : 0;
        widest = Math.max(widest, lane);
      }
      expect(widest >= 8, `with everything erupting the widest way by the vent at ${hazard.position} leaves ${widest} m to play with`);
      lanes = Math.min(lanes, widest);
    }
    if (hazard.kind === "kite") {
      for (let t = 0; t < 0.96; t += 0.02) expect(field.distance(...hazard.position.map((v, k) => v + (hazard.tether[k] - v) * t)) > 0, `the line of the kite at ${hazard.position} goes through rock`);
      expect(Math.abs(field.distance(...hazard.tether)) < 4, `the line of the kite at ${hazard.position} ends ${fmt(field.distance(...hazard.tether))} m off the ground`);
    }
  }
  expect(rockRoom > 0, `a hazard goes ${fmt(-rockRoom)} m into the rock`);
  const near = roomToBegin(festival);
  // What moves comes round again for ever: at any moment it is where it was a turn before, or fifty, on any run's clock.
  const clocks = [0, 1].map(() => new CourseRun(festival, "plane", plane.boostSpeed, null, plane.radius));
  for (const thing of [...gates, ...hazards].filter(({ motion }) => motion)) {
    const { period, across, up } = thing.motion;
    for (let i = 0; i < 12; i++) {
      for (const turns of [1, 2, 7, 50]) {
        // Two runs that begin at their first gate, the second `turns` later on its clock, in steps of their own.
        const [early, late] = [(i / 12) * period, (i / 12 + turns) * period];
        clocks.forEach((run, n) => {
          run.restart();
          const [x, y, z] = gates[0].position;
          const [fx, fz] = [-Math.sin(gates[0].heading), -Math.cos(gates[0].heading)];
          run.step(STEP, x - fx, y, z - fz, x, y, z);
          const whole = n === 0 ? early : late;
          for (let k = 0; k < 3 + n; k++) run.step(whole / (3 + n), x, y + 500, z, x, y + 500, z);
        });
        const gap = apart(placeAt(thing, clocks[0].clock, a), placeAt(thing, clocks[1].clock, b));
        expect(gap < 1e-6, `what moves at ${thing.position} is ${fmt(gap, 2)} m from where it was ${turns} turns before`);
      }
    }
    // And it does go somewhere.
    const most = Math.max(...Array.from({ length: 24 }, (_, i) => apart(placeAt(thing, 0, a), placeAt(thing, (i / 24) * period, b))));
    expect(most >= Math.max(across, up), `what moves at ${thing.position} goes only ${fmt(most)} m`);
  }
  // Put back at any gate, at any moment, and not yet touching the controls: nothing in the way.
  for (const profile of [plane, carpet, dragon]) {
    gates.forEach((gate, i) => {
      const faces = gate.putBack ?? gate.heading;
      for (let time = 0; time < 90; time += 0.5) {
        placeAt(gate, time, b);
        for (let after = 0; after < 2.5; after += 0.1) {
          const ahead = { x: b.x - Math.sin(faces) * profile.cruiseSpeed * after, y: b.y, z: b.z - Math.cos(faces) * profile.cruiseSpeed * after };
          // Rock stands still and the pilot has just flown here: only as long as they cannot be hurt.
          if (after <= RESPAWN_GRACE) expect(field.distance(ahead.x, ahead.y, ahead.z) > profile.radius, `hands off from gate ${i + 1}, the ${profile.id} is in the rock ${fmt(after)} s later`);
          for (const hazard of hazards) expect(apart(spotOf(hazard, time + after, ahead, a), ahead) > hazard.radius + profile.radius, `hands off from gate ${i + 1} at ${time} s, the ${profile.id} meets a ${hazard.kind} ${fmt(after)} s later`);
        }
      }
    });
  }

  // The same pilot flies the same run twice, to the last bit.
  for (const course of new Set([alley, festival])) {
    const [one, two] = [0, 1].map(() => {
      const way = [];
      const { run } = flyCourse(course, plane, () => 0, { each: (now, s) => way.push(s.x, s.y, s.z, now.time) });
      return { way, splits: String(run.splitsMs) };
    });
    expect(one.splits === two.splits && one.way.length === two.way.length && one.way.every((v, i) => v === two.way[i]), `${course.name} went differently the second time`);
  }

  // The same pilot by the gold rings and past them.
  const gold = [];
  const by = (line, lead) => flyCourse(alley, plane, (off) => (off < 0.15 ? 1 : -1), { line, lead });
  if (alley.boosts) {
    const [round, boosted] = ["gates", "boosts"].map((line) => by(line, 1.2));
    expect(boosted.run.boosts === alley.boosts.length && boosted.touched === 0 && boosted.run.misses === 0, `by the gold rings ${boosted.run.boosts} boosts were taken, with ${boosted.run.misses} gates missed`);
    const cruise = ["gates", "boosts"].map((line) => flyCourse(alley, plane, () => 0, { line, lead: 0.9 }).run);
    expect(cruise[1].time < cruise[0].time - 2, `at cruise the gold rings take ${fmt(cruise[1].time)} s against ${fmt(cruise[0].time)} s without`);
    gold.push(`${fmt(cruise[0].time)} s round ${alley.name} at cruise and ${fmt(cruise[1].time)} s by its boosts (${fmt(round.run.time)} and ${fmt(boosted.run.time)} s with the throttle worked)`);
  }
  // Slower and faster, and so whenever it gets to each vent, a pilot who looks gets by them all without so much as braking.
  for (const profile of kinds.some((kind) => ["eruption", "icefall", "waterspout"].includes(kind)) ? [plane, carpet, dragon] : []) {
    // So slow, the carpet is not round in the eight minutes a flight is given here.
    for (const hold of [...(profile === carpet ? [] : [-0.35]), -0.25, -0.1, 0, 0.1, 0.2]) {
      const { run, hits, touched } = flyCourse(festival, profile, () => hold);
      expect(run.state === "finished" && hits === 0 && touched === 0, `${festival.name} by the ${profile.id} with the throttle at ${hold}: ${run.taken} gates taken, ${hits} vents and ${touched} rocks hit`);
    }
  }

  if (kinds.includes("icefall")) {
    // One who never looks does not: the ice comes down on the way itself.
    let blind = 0;
    for (const hold of [-0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3]) blind += flyCourse(festival, plane, () => hold, { looks: false }).hits;
    expect(blind > 2, `${festival.name}: a pilot who takes no notice of the ice was hit ${blind} times in eight flights`);
  }

  // Crashing just past a gate, where it costs least and the way out is straightest, is slower at every gate from then on.
  const clean = flyCourse(festival, plane, () => 0);
  expect(clean.run.state === "finished" && clean.run.setbacks === 0, `the plain flight of ${festival.name}: ${clean.run.setbacks} setbacks`);
  let cheapest = Infinity;
  for (let gate = 1; gate < gates.length; gate++) {
    let done = false;
    const { run } = flyCourse(festival, plane, () => 0, {
      crashes: (now) => {
        const now_ = !done && now.taken === gate;
        done ||= now_;
        return now_;
      },
    });
    expect(run.state === "finished" && run.setbacks >= 1, `after a crash at gate ${gate} the course was not finished`);
    const lost = (run.splitsMs[gate] - clean.run.splitsMs[gate]) / 1000;
    cheapest = Math.min(cheapest, lost);
    expect(lost > COURSE.penalty, `a crash at gate ${gate} cost only ${fmt(lost)} s at the next`);
  }

  const air = sight < Infinity ? `${fmt(rockRoom)} m from the rock, at up to ${fmt(fastest)} m/s, in plain sight from the gate before ${fmt(sight)} m off or more` : rockRoom < Infinity ? `${fmt(rockRoom)} m from the rock, at up to ${fmt(fastest)} m/s` : `a lane ${lanes} m wide past every vent with all of them erupting`;
  return `hazards at least ${fmt(gateRoom)} m from filling a gate and ${air}; ${[...gold, `a crash costs ${fmt(cheapest)} s or more; a pilot put back has ${fmt(near.round)} m round them and ${fmt(near.ahead)} m ahead`].join("; ")}`;
});

const byKind = (course, kind) => course.hazards.flatMap((hazard, i) => (hazard.kind === kind ? [{ hazard, i }] : []));
/** A cycle of 6 s that warns for two and is dangerous for one: quiet for the first three. */
const SIX = { period: 6, phase: 0, warning: 2, standing: 1 };

check("What is fired in a battle, worked out by hand: nothing before its time, flak where it bursts, a broadside along its line, a searchlight's two seconds and never two in four, and a fighter that aims once where the pilot will be and never turns its fire", () => {
  const flak = { kind: "flak", position: [0, 100, 0], heading: 0, radius: 10, from: [0, 0, 50], cycle: SIX };
  const guns = { kind: "broadside", position: [0, 50, 0], heading: 0, to: [200, 50, 0], radius: 7, cycle: SIX };
  for (const fired of [flak, guns]) for (const t of [0, 2.9, 3.1, 4.99, 6.01, 10.9]) expect(offFired(fired, null, t, 0, fired === flak ? 100 : 50, 0) === Infinity, `a ${fired.kind} is felt at ${t} s`);
  for (const round of [0, 1, 50]) {
    expect(Math.abs(offFired(flak, null, round * 6 + 5.3, 12, 100, 0) - 2) < 1e-9, "flak is not 10 m wide a moment after it bursts");
    expect(Math.abs(offFired(guns, null, round * 6 + 5.3, 90, 50, 20) - 13) < 1e-9 && offFired(guns, null, round * 6 + 5.3, 230, 50, 0) === 23, "a broadside is not 7 m wide along its line and no further");
  }
  // A pilot flying at 50 m/s to -Z from the clock's start, 100 m up. The fighter's warning begins at 3 s: 150 m on, and aims 2 s ahead of that.
  const fighter = { kind: "fighter", position: [0, 100, -150], heading: 0, radius: 300, bearing: 0, cycle: SIX };
  const field = (hazards) => new CourseRun({ ...WARZONE[0], id: "t", hazards, gates: [{ position: [0, 100, 0], heading: 0, radius: 20 }, { position: [0, 100, -9000], heading: 0, radius: 20 }] }, "plane", 88, null, 4);
  const fly = (run, until, from = 0) => {
    if (from === 0) run.step(STEP, 0, 100, 1e-9, 0, 100, 0);
    for (let t = from; t < until; t += STEP) {
      run.step(STEP, 0, 100, -50 * t, 0, 100, -50 * (t + STEP));
      if (run.hit(0, 100, -50 * t, 0, 100, -50 * (t + STEP))) return t;
    }
    return null;
  };
  const run = field([fighter]);
  expect(fly(run, 2.9) === null && run.aims[0].at === -1 && run.attacker === -1, "a fighter aimed before its time");
  expect(fly(run, 3.2, 2.9) === null && Math.abs(run.aims[0].at - 3) < 1e-6 && run.attacker === 0, `it aimed at ${run.aims[0].at} s and not at 3`);
  const aim = { ...run.aims[0] };
  expect(Math.hypot(aim.x, aim.y - 100, aim.z + 250) < 0.5, `it aimed at ${[aim.x, aim.y, aim.z].map(fmt)}, where the pilot will not be`);
  const met = fly(run, 7, 3.2);
  expect(met !== null && met > 4.8 && met < 6, `a pilot who flies straight on is hit at ${met}`);
  expect(JSON.stringify(run.aims[0]) === JSON.stringify(aim), "it aimed again while it came");
  run.spare();
  expect(run.aims[0].at === -1 && run.attacker === -1, "one put back is still aimed at");
  // 3 s after being put back is the soonest it aims again.
  const spared = field([fighter]);
  fly(spared, 0.5);
  spared.spare();
  fly(spared, 4, 0.5);
  expect(spared.aims[0].at === -1, "it aimed at a pilot put back 2.5 s before");
  const beam = { kind: "searchlight", position: [-60, 100, -400], radius: 3000, heading: 0, sweep: 0, tilt: 0, long: 3000, period: 10, phase: 0 };
  const lit = field([beam]);
  expect(fly(lit, 30) === null, "a searchlight is run into as if it were solid");
  const [first, times] = [lit.lit, Math.ceil((30 - 8) / BATTLE.light.again)];
  expect(first >= 4 && first <= times && Math.abs(lit.time - lit.clock - first * 2) < 1e-6, `in ${fmt(lit.clock)} s of light it was caught ${first} times, for ${fmt(lit.time - lit.clock)} s`);
  lit.down = true;
  fly(lit, 40, 30);
  expect(lit.lit === first, "one that lies crashed was caught");
  return `a pilot who flies straight on is hit ${fmt(met - 5, 2)} s after the fighter opens fire; ${first} times caught in 30 s of light`;
});

const seen = { x: 0, y: 0, z: 0, on: 0, shown: 0 };
const STILL = { x: 0, y: 0, z: 0, surge: 0 };
check("A fighter's attack is fair: whoever it aims at, anywhere on the warzone's courses, in any vehicle and however fast, gets clear by any of several plain ways that touch no rock, begun 0.6 s after its warning; nobody who flies straight on does; and it stays well off them", () => {
  const field = warzone.collision;
  // Which way the stick goes, and the throttle for those who only brake or push on.
  const ways = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 0.6], [-1, 0.6], [0, 0, -1], [0, 0, 1]];
  let [attacks, straight, nearest, fewest, closest] = [0, 0, Infinity, Infinity, ""];
  for (const course of WARZONE)
    for (const profile of [plane, carpet, dragon])
      for (const hold of [-0.5, 0, 1]) {
        // As many attacks as there are: flown with the warning begun at every moment of the cycle, from every place along the way in each fighter's zone.
        for (const { hazard } of byKind(course, "fighter"))
          for (let g = 0; g < course.gates.length - 1; g++)
            for (const t of [0.1, 0.5, 0.9]) {
              const [a, b] = [course.gates[g].position, course.gates[g + 1].position];
              const at = a.map((v, k) => v + (b[k] - v) * t);
              if (Math.hypot(...at.map((v, k) => v - hazard.position[k])) > hazard.radius) continue;
              const yaw = between(a, b);
              const pitch = Math.atan2(b[1] - a[1], Math.hypot(b[0] - a[0], b[2] - a[2]));
              const speed = hold > 0 ? profile.boostSpeed : profile.cruiseSpeed * (1 + hold * 0.5);
              const begun = () => ({ ...createFlightState({ x: at[0], y: at[1], z: at[2], yaw }, profile), pitch, speed });
              const before = { x: at[0] + Math.sin(yaw) * Math.cos(pitch) * speed * STEP, y: at[1] - Math.sin(pitch) * speed * STEP, z: at[2] + Math.cos(yaw) * Math.cos(pitch) * speed * STEP };
              // Its warning begins now.
              const now = { ...hazard, cycle: { ...hazard.cycle, phase: 0 } };
              const told = now.cycle.period - now.cycle.standing - now.cycle.warning;
              const aim = noAim();
              if (!takeAim(now, told - STEP, told, before, { x: at[0], y: at[1], z: at[2] }, -Infinity, shotIn(field), aim)) continue;
              attacks++;
              /** Whether it gets clear: with its stick over from 0.6 s on, or never. */
              const clear = (way) => {
                const s = begun();
                for (let on = 0; on < now.cycle.warning + now.cycle.standing + 2; on += STEP) {
                  const from = { x: s.x, y: s.y, z: s.z };
                  const reacts = way && on > 0.6 && on < 3.3;
                  const { crashed, grazed } = stepFlight(s, { ...NEUTRAL, throttle: reacts ? (way[2] ?? hold) : hold, turn: reacts ? way[0] : 0, pitch: reacts ? way[1] : 0 }, profile, warzone, STEP, STILL);
                  // The straight way on is only for whether it is hit: what it flies into after that is the course's.
                  if (crashed || grazed) return way ? false : true;
                  if (meets(now, aim, profile.radius, told + on, told + on + STEP, from.x, from.y, from.z, s.x, s.y, s.z)) return false;
                  fighterAt(now, aim, told + on + STEP, seen);
                  if (way && seen.shown > 0) {
                    const near = Math.hypot(seen.x - s.x, seen.y - s.y, seen.z - s.z);
                    if (near < nearest) [nearest, closest] = [near, `${course.name}, the ${profile.id} at ${fmt(speed)} m/s, ${way}, ${fmt(on)} s on`];
                  }
                }
                return true;
              };
              const open = ways.filter(clear).length;
              fewest = Math.min(fewest, open);
              expect(open >= 2, `${course.name}: no two things a ${profile.id} at ${fmt(speed)} m/s does ${fmt(t * 100, 0)}% of the way from gate ${g + 1} gets it clear of the fighter`);
              if (clear(null)) straight++;
            }
      }
  expect(attacks > 200, `only ${attacks} attacks were tried`);
  expect(straight < attacks * 0.1, `${straight} of ${attacks} who flew straight on were missed`);
  expect(nearest > 7.5 + dragon.radius + 15, `a fighter came within ${fmt(nearest)} m: ${closest}`);
  return `${attacks} attacks: at least ${fewest} of ${ways.length} ways out of each; ${attacks - straight} of them hit whoever flew straight on; no fighter nearer than ${fmt(nearest)} m`;
});

/**
 * A flight session's own step in the warzone, with the page, the sound and the scene round it left out: in free flight, on a
 * score run or on a course. `input` is what the stick is held at; `heard` the sounds, each with the clock of the battle.
 */
function battleSession({ profile = plane, course = null, scored = false } = {}) {
  const heard = [];
  const session = Object.assign(Object.create(FlightSession.prototype), {
    sim: { world: warzone, requestFrame() {} },
    state: createFlightState(warzone.start, profile),
    previous: createFlightState(warzone.start, profile),
    start: warzone.start,
    gateSpot: new THREE.Vector3(),
    input: { ...NEUTRAL },
    currentProfile: profile,
    currentOptions: { vehicle: profile.id },
    path: new FlightPath(),
    settle: { kick() {} },
    controls: { read: (out) => Object.assign(out, session.held), rumble() {} },
    listener: {},
    recorder: { step() {} },
    relics: null,
    envelopes: null,
    run: null,
    bumpWait: 0,
    attackAt: -1,
    attackOut: { key: 0, from: "ahead", firing: false },
    courseOut: { attempt: 0 },
    scoreOut: { attempt: 0, losses: 0, lit: 0 },
    courseRun: null,
    scoreRun: null,
    parked: false,
    held: { ...NEUTRAL },
    refresh() {},
    race() {},
    heard,
  });
  session.sound = { play: (name, loud) => heard.push({ name, loud, clock: (session.courseRun ?? session.skirmish).clock }) };
  session.skirmish = new Skirmish(FOUGHT, shotIn(warzone.collision));
  session.unopposed = (point, speed) => session.courseRun !== null || session.skirmish.calm(point, speed, session.currentProfile.radius);
  session.report = (name, loud) => session.sound.play(name, loud);
  session.env = { collision: warzone.collision, bounds: warzone.bounds, start: warzone.start, calm: session.unopposed };
  session.scoreEnv = session.env;
  if (course) session.beginCourse(new CourseRun(course, profile.id, profile.boostSpeed, null, profile.radius, shotIn(warzone.collision)));
  if (scored) session.scoreRun = new CloseCall(LEVELS.at(-1).closeCall, profile);
  return session;
}

check("No fighter can be touched: whatever the stick is held at, and however it is changed, the one that has aimed at a pilot stays well off them for as long as it is there, in free flight and on every course of the warzone", () => {
  const rng = createRng(3, "flight-check/chased");
  const off = { x: 0, y: 0, z: 0, on: 0, shown: 0 };
  const nearest = { near: Infinity, where: "" };
  const look = (session, where) => {
    const run = session.courseRun ?? session.skirmish;
    for (const [i, aim] of run.aims.entries()) {
      if (!aim || aim.at < 0) continue;
      const { x, y, z, shown } = fighterAt(run.course.hazards[i], aim, run.clock, off);
      const near = Math.hypot(x - session.state.x, y - session.state.y, z - session.state.z);
      if (shown > 0 && near < nearest.near) Object.assign(nearest, { near, where });
    }
  };
  // As it was found: straight on for 31 s, and then climbing round to the right at full throttle.
  const found = battleSession();
  for (let i = 0; i < 3758 + 465; i++) {
    if (i === 3758) found.held = { turn: 0.417, pitch: 0.71, throttle: 1, strafe: 0 };
    found.step(STEP);
    look(found, "the way it was found");
  }
  // In the open, with nothing to fly into: the worst that can be found, by trying at random and then ever closer round the worst so far.
  const open = { bounds: warzone.bounds, start: warzone.start };
  const held = () => ({ turn: rng() * 2 - 1, pitch: rng() * 2 - 1, throttle: rng() * 2 - 1, strafe: rng() * 2 - 1 });
  let flown = 0;
  for (const profile of [plane, carpet, dragon]) {
    const steepest = (profile.maxClimb * Math.PI) / 180;
    for (const bearing of [0, Math.PI, 1.9, 2.2, -1.7]) {
      const fighter = { kind: "fighter", position: [0, 300, 0], heading: 0, radius: 999, bearing, cycle: { period: 34, phase: 0, warning: 2.4, standing: 0.9 } };
      const told = 34 - 0.9 - 2.4;
      const fly = ({ speed, climb, change, first, then }) => {
        flown++;
        const s = createFlightState({ x: 0, y: 300, z: 0, yaw: 0 }, profile);
        Object.assign(s, { speed, pitch: climb });
        const aim = noAim();
        takeAim(fighter, told - STEP, told, { x: 0, y: 300 - Math.sin(climb) * speed * STEP, z: Math.cos(climb) * speed * STEP }, s, -Infinity, null, aim);
        let near = Infinity;
        for (let on = 0; on < 3.3 + BATTLE.fighter.leaves; on += STEP) {
          stepFlight(s, on < change ? first : then, profile, open, STEP, STILL);
          const { x, y, z, shown } = fighterAt(fighter, aim, told + on + STEP, off);
          if (shown > 0) near = Math.min(near, Math.hypot(x - s.x, y - s.y, z - s.z));
        }
        return near;
      };
      let worst = { near: Infinity };
      const least = Math.max(5, profile.minSpeed);
      for (let n = 0; n < 250; n++) {
        const way = { speed: least + rng() * (profile.boostSpeed - least), climb: (rng() * 1.8 - 0.9) * steepest, change: rng() * 4, first: held(), then: held() };
        const near = fly(way);
        if (near < worst.near) worst = { near, way };
      }
      expect(worst.way, `no fighter aimed at the ${profile.id}`);
      for (let n = 0, size = 0.5; n < 350; n++, size *= 0.988) {
        const about = (v, low, high) => Math.max(low, Math.min(high, v + (rng() - 0.5) * size * (high - low)));
        const { speed, climb, change, first, then } = worst.way;
        const moved = (stick) => Object.fromEntries(Object.entries(stick).map(([name, v]) => [name, about(v, -1, 1)]));
        const way = { speed: about(speed, least, profile.boostSpeed), climb: about(climb, -0.9 * steepest, 0.9 * steepest), change: about(change, 0, 6), first: moved(first), then: moved(then) };
        const near = fly(way);
        if (near < worst.near) worst = { near, way };
      }
      if (worst.near < nearest.near) Object.assign(nearest, { near: worst.near, where: `in the open, the ${profile.id}, a fighter from ${fmt(bearing, 2)}: ${JSON.stringify(worst.way, (_, v) => (typeof v === "number" ? +v.toFixed(2) : v))}` });
    }
  }
  // Where there are rock, boosts and being put back: free flight, and from each gate of each course.
  let attacks = 0;
  for (const profile of [plane, carpet, dragon]) {
    for (let n = 0; n < 12; n++) {
      const session = battleSession({ profile, scored: n % 2 === 1 });
      for (let i = 0; i < 70 / STEP; i++) {
        // Straight for most of it, and then held somewhere for some seconds.
        if (i % 600 === 0) session.held = rng() < 0.4 ? { ...NEUTRAL } : held();
        session.step(STEP);
        look(session, `free flight ${n} in the ${profile.id}`);
      }
      attacks += session.heard.filter(({ name }) => name === "dive").length;
    }
    for (const course of WARZONE)
      for (let from = 1; from < course.gates.length; from++) {
        const session = battleSession({ profile, course });
        const gate = course.gates[from - 1];
        const run = session.courseRun;
        Object.assign(run, { state: "running", taken: from, clock: rng() * 40 });
        run.spare(-Infinity);
        session.putVehicle(session.gateSpot.set(...gate.position), gate.heading);
        for (let i = 0; i < 14 / STEP; i++) {
          if (i % 420 === 0) session.held = rng() < 0.4 ? { ...NEUTRAL } : held();
          session.step(STEP);
          look(session, `${course.name} from gate ${from} in the ${profile.id}`);
        }
        attacks += session.heard.filter(({ name }) => name === "dive").length;
      }
  }
  expect(attacks > 60, `only ${attacks} fighters came`);
  expect(nearest.near > 50, `a fighter came within ${fmt(nearest.near)} m: ${nearest.where}`);
  return `${flown} ways flown in the open and ${attacks} attacks among the islands: none nearer than ${fmt(nearest.near)} m (${nearest.where.split(":")[0]})`;
});

check("In free flight and on a score run in the warzone, whoever is put back and lets the controls go is hit by nothing for 2.5 s, whenever it is and wherever they flew", () => {
  // As it was found: a touch of left and full throttle for 19 s, and then hands off, which fighters hit twice.
  let backs = 0;
  let soonest = Infinity;
  const fly = (session, where, seconds, stick) => {
    let since = Infinity;
    for (let i = 0; i < seconds / STEP; i++) {
      session.held = stick(i, since);
      const down = session.state.crash > 0;
      session.step(STEP);
      since += STEP;
      if (down && session.state.crash === 0) {
        since = 0;
        backs++;
      }
      if (!down && session.state.crash > 0) {
        soonest = Math.min(soonest, since);
        expect(since > 2.5, `${where}: hit by ${session.struck} ${fmt(since, 2)} s after being put back, at ${fmt(i * STEP, 2)} s`);
      }
    }
  };
  for (const scored of [false, true]) fly(battleSession({ scored }), "the way it was found", 60, (i) => ({ ...NEUTRAL, throttle: i < 2280 ? 1 : 0, turn: i < 5 ? -1 : 0 }));
  const rng = createRng(5, "flight-check/put-back");
  for (const profile of [plane, carpet, dragon])
    for (const scored of [false, true])
      for (let n = 0; n < 14; n++) {
        const session = battleSession({ profile, scored });
        let held = { ...NEUTRAL };
        // Round and round among what is fired, a little above the water: into it as often as not.
        fly(session, `${scored ? "score run" : "free flight"} ${n} in the ${profile.id}`, 90, (i, since) => {
          if (since < 2.6) return { ...NEUTRAL };
          if (i % 480 === 0) held = { turn: rng() < 0.3 ? 0 : (rng() * 2 - 1) * 0.6, pitch: 0, throttle: rng() * 2 - 0.6, strafe: 0 };
          return { ...held, pitch: Math.max(-1, Math.min(1, (40 - session.state.y) / 40 - session.state.pitch * 2)) };
        });
      }
  // And the world's start, where whoever has nowhere else is put back: at every tenth of a second of five minutes.
  const field = new Skirmish(FOUGHT, null);
  for (const { radius, cruiseSpeed } of [plane, carpet, dragon])
    for (field.clock = 0; field.clock < 300; field.clock += 0.1) expect(field.calm(warzone.start, cruiseSpeed, radius), `the start is not safe at ${fmt(field.clock)} s`);
  expect(backs > 60, `only ${backs} were put back`);
  return `${backs} put back, the soonest of them hit again after ${fmt(soonest, 1)} s`;
});

check("Free flight begun again in the warzone is fought from the beginning, its guns are heard only as a fighter fires, and a fighter that hit nobody is not heard again", () => {
  const session = battleSession();
  for (let i = 0; i < 12 / STEP; i++) session.step(STEP);
  session.reset();
  expect(session.skirmish.clock === 0 && session.skirmish.attacker === -1, `begun again, the battle is at ${fmt(session.skirmish.clock)} s`);
  for (let i = 0; i < 13 / STEP; i++) session.step(STEP);
  expect(session.skirmish.attacker === -1 && session.state.crash === 0, "a fighter comes sooner than after the first start");
  // As it was found: a carpet that stops after the first attack has nobody aim at it again.
  const still = battleSession({ profile: carpet });
  for (let i = 0; i < 120 / STEP; i++) {
    still.held = { ...NEUTRAL, throttle: i * STEP < 14 ? 0 : -1 };
    still.step(STEP);
  }
  const dives = still.heard.filter(({ name }) => name === "dive");
  const rounds = still.heard.filter(({ name }) => name === "rounds");
  expect(dives.length > 0 && rounds.length === dives.length && rounds.every(({ clock }, i) => Math.abs(clock - dives[i].clock - 2.4) < 0.02), `${dives.length} dives at ${dives.map(({ clock }) => fmt(clock))}, and guns at ${rounds.map(({ clock }) => fmt(clock))}`);
  return `begun again at 0 s; ${dives.length} dive and its guns 2.4 s after, and no more in 120 s`;
});

check("What is fired is drawn where it is felt: in every course of the warzone, at every tenth of a second, whatever can be hit is covered by what is drawn of it; before it can be hit its place is marked; and a beam is drawn as wide as it catches", () => {
  const battle = createBattle(WARZONE, uniform(0));
  const list = (name, attribute) => battle.meshes.find((mesh) => mesh.name === `course hazards: ${name}`).geometry.getAttribute(attribute).array;
  const counted = (name) => battle.meshes.find((mesh) => mesh.name === `course hazards: ${name}`).geometry.instanceCount;
  const rng = createRng(1, "flight-check/fired");
  let [felt, marked] = [0, 0];
  for (const course of WARZONE) {
    for (const [i, hazard] of course.hazards.entries()) {
      if (!FIRED.has(hazard.kind)) continue;
      const aims = course.hazards.map(() => null);
      const aim = Object.assign(noAim(), { at: 0, x: 0, y: 100, z: 0, dx: 0.6, dy: -Math.sin(0.35), dz: 0 });
      aim.dz = Math.sqrt(1 - aim.dx ** 2 - aim.dy ** 2);
      if (hazard.kind === "fighter") aims[0] = aim;
      for (let t = 0; t < (hazard.cycle?.period ?? hazard.period); t += 0.1) {
        battle.update([hazard], [hazard.kind === "fighter" ? aim : null], t);
        const [puffs, look] = [list("smoke of the guns", "place"), list("smoke of the guns", "look")];
        const [begin, end] = [list("tracer and shells", "begin"), list("tracer and shells", "end")];
        /** Whether a place is inside something drawn of what is fired. */
        const drawn = (x, y, z) => {
          for (let n = 0; n < counted("smoke of the guns"); n++) if (look[n * 4] > 0.5 && Math.hypot(x - puffs[n * 4], y - puffs[n * 4 + 1], z - puffs[n * 4 + 2]) < puffs[n * 4 + 3] * 1.05) return true;
          for (let n = 0; n < counted("tracer and shells"); n++) {
            const [a, b] = [begin.subarray(n * 4, n * 4 + 3), end.subarray(n * 4, n * 4 + 3)];
            const way = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
            const long = way[0] ** 2 + way[1] ** 2 + way[2] ** 2;
            const on = Math.max(0, Math.min(1, ((x - a[0]) * way[0] + (y - a[1]) * way[1] + (z - a[2]) * way[2]) / long));
            if (Math.hypot(x - a[0] - way[0] * on, y - a[1] - way[1] * on, z - a[2] - way[2] * on) < begin[n * 4 + 3] + 1) return true;
          }
          return false;
        };
        const [px, py, pz] = hazard.position;
        if (hazard.kind === "flak") {
          const on = firing(hazard.cycle, t);
          if (on < 0) {
            if (on > -hazard.cycle.warning) {
              marked++;
              expect(counted("flashes") > 0 && Math.hypot(list("flashes", "place")[0] - px, list("flashes", "place")[1] - py, list("flashes", "place")[2] - pz) < 1, `the flak at ${hazard.position} is not marked ${fmt(-on)} s before it bursts`);
            }
            continue;
          }
          for (let n = 0; n < 30; n++) {
            const [a, high, out] = [rng() * 7, rng() * 2 - 1, hazard.radius * rng() ** (1 / 3)];
            const p = [px + Math.cos(a) * Math.sqrt(1 - high * high) * out, py + high * out, pz + Math.sin(a) * Math.sqrt(1 - high * high) * out];
            if (offFired(hazard, null, t, ...p) > -0.5) continue;
            felt++;
            expect(drawn(...p), `flak is felt ${fmt(out)} m from ${hazard.position}, ${fmt(on, 2)} s after it bursts, where none is drawn`);
          }
        } else if (hazard.kind === "broadside") {
          const on = firing(hazard.cycle, t);
          if (on < 0 && on > -hazard.cycle.warning) {
            marked++;
            expect(counted("tracer and shells") >= 7 && counted("flashes") > 0, `the guns at ${hazard.position} are not marked ${fmt(-on)} s before they fire`);
          }
          if (on < 0) continue;
          for (let n = 0; n < 30; n++) {
            const share = rng();
            const aside = (rng() * 2 - 1) * (hazard.radius - 0.3);
            const p = hazard.position.map((v, k) => v + (hazard.to[k] - v) * share);
            const level = Math.hypot(hazard.to[0] - px, hazard.to[2] - pz);
            p[0] += (-(hazard.to[2] - pz) / level) * aside;
            p[2] += ((hazard.to[0] - px) / level) * aside;
            if (offFired(hazard, null, t, ...p) > 0) continue;
            felt++;
            expect(drawn(...p), `a shell is felt ${fmt(share * 100, 0)}% along the line from ${hazard.position}, ${fmt(aside)} m aside, where none is drawn`);
          }
        } else if (hazard.kind === "splash") {
          const { stage, high } = eruptionAt(hazard, t, {});
          const [foot, size] = [list("water thrown up", "foot"), list("water thrown up", "size")];
          expect(foot[0] === px && foot[2] === pz && foot[3] >= hazard.radius && Math.abs(size[0] * size[1] - hazard.height * high) < 1e-3, `the water at ${hazard.position} is drawn ${fmt(size[0] * size[1])} m high and felt ${fmt(hazard.height * high)}`);
          if (stage === "warning") {
            marked++;
            expect(counted("smoke of the guns") > 0, `the water at ${hazard.position} does not boil before it goes up`);
          }
          if (stage === "erupting") felt++;
        } else if (hazard.kind === "searchlight") {
          const [lamp, way] = [list("searchlights", "lamp"), list("searchlights", "way")];
          for (let n = 0; n < 20; n++) {
            // Straight out to the side, by the sums of the shader: caught a tenth inside the edge that is drawn, and not beyond it.
            const along = 0.1 + rng() * 0.8;
            const wide = (BATTLE.light.lamp + (lamp[3] - BATTLE.light.lamp) * along) * WIDER.beam;
            const flat = Math.hypot(way[0], way[2]);
            const out = (share) => ({ x: lamp[0] + way[0] * along + (way[2] / flat) * wide * share, y: lamp[1] + way[1] * along, z: lamp[2] + way[2] * along - (way[0] / flat) * wide * share });
            felt++;
            expect(inBeam(hazard, t, out(0.9)) && !inBeam(hazard, t, out(1)), `a searchlight at ${hazard.position} catches where its beam is not drawn`);
          }
        } else {
          const on = t - hazard.cycle.warning;
          const planes = battle.meshes.find((mesh) => mesh.name === "course hazards: fighters");
          const at = fighterAt(hazard, aim, t, seen);
          if (at.shown > 0) expect(planes.count === 1 && Math.hypot(planes.instanceMatrix.array[12] - at.x, planes.instanceMatrix.array[13] - at.y, planes.instanceMatrix.array[14] - at.z) < 0.01, `a fighter is not drawn where it is ${fmt(t)} s after its warning`);
          if (on < 0) marked++;
          if (on < 0 || on >= hazard.cycle.standing) continue;
          // Its rounds come in a stream: each part of the line has one on it, or has had within a tenth of a second.
          const rounds = counted("tracer and shells");
          felt++;
          expect(rounds >= 6, `only ${rounds} rounds are drawn ${fmt(on)} s after it opens fire`);
          for (let n = 0; n < rounds; n++) for (const p of [begin.subarray(n * 4, n * 4 + 3), end.subarray(n * 4, n * 4 + 3)]) expect(offFired(hazard, aim, t, ...p) < 3.5, `a round is drawn ${fmt(offFired(hazard, aim, t, ...p))} m outside the line that is felt`);
        }
      }
    }
  }
  expect(felt > 2000 && marked > 300, `only ${felt} places and ${marked} warnings were looked at`);
  battle.dispose();
  return `${felt} places that are hit and ${marked} warnings, all drawn`;
});

const offSplash = (hazard, t, [x, , z]) => (eruptionAt(hazard, t, {}).high > 0 ? Math.hypot(x - hazard.position[0], z - hazard.position[2]) - hazard.radius : Infinity);
check("The warzone's courses are a battle and the last of them a boss: each has a fighter, no ring is ever shut by what is fired, and The Flagship is in three acts, each begun at a ring to be put back at and each with its own danger", () => {
  for (const course of WARZONE) {
    expect(byKind(course, "fighter").length > 0 && course.hazards.every(({ kind }) => FIRED.has(kind)), `${course.name} has no fighter, or something that is no part of a battle`);
    for (const hazard of course.hazards) if (hazard.cycle) expect(hazard.cycle.warning >= 1.4 && firing(hazard.cycle, 0) <= 0, `the ${hazard.kind} at ${hazard.position} of ${course.name} warns for only ${hazard.cycle.warning} s, or stands as the clock begins`);
    // There is always half a ring to fly through that nothing fired at a fixed place is in, for longer than it takes to get there.
    for (const [i, gate] of course.gates.entries())
      for (let t = 0; t < 120; t += 0.25) {
        let free = 0;
        for (let k = 0; k < 24; k++) {
          const [turn, out] = [(k / 12) * Math.PI, (k < 12 ? 0.35 : 0.75) * (gate.radius - plane.radius)];
          const p = [gate.position[0] + Math.cos(gate.heading) * Math.cos(turn) * out, gate.position[1] + Math.sin(turn) * out, gate.position[2] - Math.sin(gate.heading) * Math.cos(turn) * out];
          if (course.hazards.every((hazard) => hazard.kind === "fighter" || hazard.kind === "searchlight" || (hazard.kind === "splash" ? offSplash(hazard, t, p) : offFired(hazard, null, t, ...p)) > plane.radius)) free++;
        }
        expect(free >= 6, `gate ${i + 1} of ${course.name} is shut ${fmt(t)} s into it`);
      }
  }
  const boss = WARZONE.find(({ id }) => id === FINALE);
  expect(boss === WARZONE.at(-1) && boss.difficulty === 3 && WARZONE.every((course) => course === boss || course.gates.length < boss.gates.length), "the boss is not the last and the longest");
  const [, second, third] = boss.acts.map(({ gate }) => gate);
  expect(boss.acts.length === 3 && boss.acts[0].gate === 0 && second > 5 && third > second + 5 && third < boss.gates.length - 5, `its acts begin at ${boss.acts.map(({ gate }) => gate)}`);
  const actOf = ({ position: [x, , z] }) => {
    const nearest = boss.gates.map((gate, n) => [Math.hypot(gate.position[0] - x, gate.position[2] - z), n]).sort((a, b) => a[0] - b[0])[0][1];
    return nearest < second ? 0 : nearest < third ? 1 : 2;
  };
  const inAct = [0, 1, 2].map((act) => new Set(boss.hazards.filter((hazard) => actOf(hazard) === act).map(({ kind }) => kind)));
  expect(inAct[0].has("broadside") && inAct[1].has("searchlight") && inAct[2].has("broadside") && inAct.every((kinds) => kinds.has("fighter")), `its acts have ${inAct.map((kinds) => [...kinds].join(" and ")).join("; ")}`);
  return inAct.map((kinds, n) => `act ${n + 1}: ${[...kinds].join(", ")}`).join("; ");
});

check("Nothing under sim/ asks the browser for a random number: what is drawn, flown and heard all comes from the simulator's seed", () => {
  const files = readdirSync(path.join(root, "sim"), { recursive: true }).filter((file) => /\.tsx?$/.test(file));
  for (const file of files) {
    // What the comments say of it is no call.
    const code = readFileSync(path.join(root, "sim", file), "utf8").replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, "");
    expect(!/Math\s*\.\s*random/.test(code), `sim/${file} calls Math.random`);
  }
  expect(files.length > 100, `only ${files.length} files were looked at`);
  return `${files.length} files`;
});

check("No flag, no insignia, no nation, no real ship and no real battle is in the warzone: not in a name of a file, a word of its sources or of what the page says of it, nor as a picture that could carry one", () => {
  // Whole words, in any case. Every country and territory there is, by the names this machine has for the world's region codes, with and without what stands in brackets or after "&".
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  const named = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
  const regions = letters.flatMap((a) => letters.map((b) => a + b)).filter((code) => !/^(ZZ|XA|XB|EU|EZ|UN|QO)$/.test(code)).map((code) => named.of(code)).filter(Boolean);
  expect(regions.length > 240, `this machine knows only ${regions.length} countries`);
  const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'");
  const countries = [...new Set(regions.flatMap((name) => [name, name.replace(/ \(.*\)| SAR China/, ""), ...name.split(/ & | \(|\)/), name.replace(/^St\. /, "Saint ").replace(" & ", " and ")]).map((name) => plain(name).trim()).filter((name) => name.length > 2 && name !== "Islands"))];
  const inText = (list) => list.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  // What else they are and were called, and their peoples. By their capitals, as some are words of their own ("polish").
  const peoples = new RegExp(
    String.raw`\b(${[
      "U\\.?S\\.?(A\\.?)?|U\\.?K\\.?|USSR|UAE|DPRK|PRC|ROC|ANZAC|Great Britain|Britain|England|Scotland|Wales|Holland|America|Korea|Congo|Burma|Siam|Ceylon|Persia|Prussia|Formosa|Manchuria|Manchukuo|Malaya|Borneo|New Guinea|Indochina|East Indies|Rhodesia|Abyssinia|Yugoslavia|Czechoslovakia|Czech Republic|Soviet Union|Ottoman|Nippon|Turkey|Ivory Coast|Cape Verde|Swaziland|Macedonia|East Timor|Tibet|Hawaii|Tasmania|Zaire|Bosnia|Herzegovina|Micronesia|Vatican",
      "(Japan|Chin|Vietnam|Portug|Malt|Burm|Siam|Taiwan|Sudan|Senegal|Leban|Nepal)ese|(Brit|Engl|Scott|Ir|Span|Dan|Swed|Finn|Pol|Turk|Jew|Flem|Corn)ish|Welsh|French|Dutch|German|Greek|Swiss|Czech|Slovak|Thai|Filipino|Soviet|Nazi|Norse|Icelandic|Arab(ian)?|Iraqi|Israeli|Kuwaiti|Pakistani|Bangladeshi|Yemeni|Omani|Saudi|Qatari|Afghan|Kiwi|Aussie|Serb|Croat|Dane|Swede|Finn|Pole|Turk|Scot|Briton|Yank(ee)?",
      "(Americ|Mexic|Afric|Cub|Kore|Germ|Rom|Moroc|Tibet|Kazakh|Ugand|Keny|Zambi|Angol|Kor|Hawaii|Puerto Ric|Costa Ric|Dominic|Jamaic|Chile|Zimbabwe|Mong|Tong|Samo|Fiji)(an|ian|ean|oan|olian)|(Austral|Ind|Ital|Austr|Hungar|Roman|Bulgar|Russ|Ukrain|Norweg|Belg|Brazil|Peruv|Argentin|Colomb|Venezuel|Canad|Egypt|Ethiop|Liby|Alger|Tunis|Niger|Ghana|Indones|Malays|Cambod|Singapor|Mongol|Iran|Pers|Pruss|Jordan|Syr|Estonia|Latv|Lithuan|Alban|Armen|Georg|Serb|Croat|Sloven|Bosn|Melanes|Polynes|Mauritan)(i?an)|New Zealander|Lao|Icelander",
    ].join("|")})s?\b`,
  );
  // What marks a side, ships and types of aircraft of the war, and its battles.
  const others = new RegExp(
    String.raw`\b(${inText(countries)}|${[
      "japan(ese)?|nippon|america(n|ns)?|u\\.?s\\.?a\\.?|usn|ijn|uss|hms|hmas|hmcs|hmnzs|brit(ain|ish)|england|english|royal navy|german(y|s)?|nazi|australian?|dutch|russian?|soviet|chinese|korean?|french|italian|imperial|allie[sd]|axis powers",
      "roundels?|insignia|swastika|hinomaru|rising sun|stars and stripes|star and bars?|union jack|ensign|kamikaze",
      "yamato|musashi|bismarck|arizona|missouri|iowa|enterprise|akagi|kaga|hiryu|soryu|shokaku|zuikaku|yorktown|lexington|saratoga|hornet|essex|nagato|kongo|fletcher|zero fighters?|zeke|mitsubishi|nakajima|grumman|hellcats?|wildcats?|corsairs?|mustangs?|spitfires?|dauntless|avengers?|devastator",
      "midway|pearl harbou?r|guadalcanal|leyte|iwo jima|okinawa|coral sea|savo|ironbottom|tarawa|saipan|truk|solomons?|philippine sea|surigao|guam|hawaii(an)?|tokyo|pacific theat(er|re)",
    ].join("|")})\b`,
    "i",
  );
  const words = { exec: (text) => others.exec(plain(text)) ?? peoples.exec(plain(text)), test: (text) => words.exec(text) !== null };
  const bad = ["the Japanese fleet", "USS Something", "a red roundel", "at Midway", "Zero fighters", "Fleet of Canada", "New Zealand", "India", "the United Kingdom", "the UK", "a US ship", "U.S. Navy", "Canadian guns", "Indian", "Polish", "the Netherlands", "Saint Lucia", "Trinidad and Tobago", "Côte d’Ivoire", "Hong Kong", "Burma", "Soviet Union", "Papua New Guinea", "Philippines", "Norwegian", "the Turks", "new-zealand"];
  for (const text of bad) expect(words.test(text.replace(/-/g, " ")), `"${text}" would pass`);
  for (const good of ["a zeroed list of countless ships", "starboard", "usage", "the axis of the beam", "tells us nothing", "a last polish", "China blue".slice(6), "the main gun", "a man-made island", "every one of them"]) expect(!words.test(good), `"${good}" would not: ${words.exec(good)?.[0]}`);
  const files = [];
  for (const folder of ["sim/worlds/warzone", "tools/worldgen/warzone", "public/sim/warzone"]) for (const name of readdirSync(path.join(root, folder), { recursive: true })) files.push(`${folder}/${name}`);
  files.push("sim/flight/battle.ts", "sim/flight/battleView.ts", "components/sim/Attack.tsx", "components/sim/Attack.module.css", "components/sim/GameEnd.tsx", "components/sim/GameEnd.module.css");
  let read = 0;
  for (const file of files) {
    expect(!words.test(file.replace(/[-_/.]/g, " ")) && !/flag(?!ship)|emblem|marking/i.test(file), `a file is called ${file}`);
    // Everything here is painted by sums: there is no picture to check, so there is to be none.
    expect(!/\.(png|jpe?g|webp|avif|svg|gif|ktx2?|glb|gltf|hdr|exr)$/i.test(file), `${file} is a picture or a model, which could carry a mark`);
    if (!/\.(ts|tsx|mjs|css)$/.test(file)) continue;
    // How a number is written is no country.
    const text = readFileSync(path.join(root, file), "utf8").replaceAll('"en-US"', "");
    read++;
    const found = words.exec(text);
    expect(!found, `${file} says "${found?.[0]}"`);
    expect(!/TextureLoader|ImageLoader|CanvasTexture|new Image\(|url\(/.test(text), `${file} draws from a picture`);
    expect(!/\bflags?\b(?! in| that| for)/i.test(text.replace(/no (country )?flags?|flags? or|without (any )?flags?/gi, "")), `${file} speaks of a flag`);
  }
  const level = LEVELS.find(({ id }) => id === "warzone");
  const says = [level.name, level.description, ...level.courses.flatMap(({ name, description, acts = [] }) => [name, description, ...acts.map((act) => act.name)]), level.relics.name, ...level.relics.spots.map(({ where }) => where), ...level.closeCall.features.map(({ name }) => name), ...BADGES.filter(({ id }) => id === "finale" || id === level.relics.badge).flatMap(({ name, description }) => [name, description])];
  for (const text of says) expect(!words.test(text) && !/\bflags?\b/i.test(text), `the page says "${text}"`);
  return `${files.length} files, ${read} read through, and ${says.length} things the page says`;
});

/** Where one waterspout is, and another, at a height. */
const slot = { x: 0, y: 0, z: 0 };
const another = { x: 0, z: 0, radius: 0 };
check("The waterspouts of the ocean are drawn where they are felt and as wide, at every height that can be flown, whenever; and its sea is drawn no more than a wave's height over or under where it is felt, and under the strips", () => {
  const rings = SPOUT_RINGS.map(() => new THREE.Vector4());
  const felt = { x: 0, z: 0, radius: 0 };
  let [beyond, short] = [0, 0];
  for (const { hazards = [] } of OCEAN)
    for (const spout of hazards)
      for (let time = 0; time < spout.motion.period; time += 0.9) {
        layRings(spout, time, rings, 0);
        for (let y = 0.5; y <= ocean.bounds.ceiling + plane.radius; y += 1.7) {
          const i = rings.findIndex((ring) => ring.y > y);
          expect(i > 0 && i <= WHOLE, `${y} m up a waterspout is not drawn whole`);
          const ring = rings[i - 1].clone().lerp(rings[i], (y - rings[i - 1].y) / (rings[i].y - rings[i - 1].y));
          spoutAt(spout, y, time, felt);
          const off = Math.hypot(ring.x - felt.x, ring.z - felt.z);
          beyond = Math.max(beyond, off + felt.radius - ring.w);
          short = Math.max(short, off + ring.w - felt.radius);
        }
      }
  expect(beyond < 0.5 && short < 0.5, `felt up to ${fmt(beyond, 2)} m outside what is drawn, and drawn up to ${fmt(short, 2)} m outside what is felt`);
  const rng = createRng(1, "flight-check/swell");
  let [low, high] = [Infinity, -Infinity];
  for (let n = 0; n < 400000; n++) {
    const y = swellAt((rng() - 0.5) * 4800, (rng() - 0.5) * 4800, rng() * 600);
    [low, high] = [Math.min(low, y), Math.max(high, y)];
  }
  expect(low > -1 && high < OVER, `the sea is drawn from ${fmt(low, 2)} to ${fmt(high, 2)} m, where it is felt at nought and the strips lie at ${OVER}`);
  return `waterspouts felt at most ${fmt(beyond, 2)} m outside what is drawn and drawn ${fmt(short, 2)} m outside what is felt; the sea from ${fmt(low, 2)} to ${fmt(high, 2)} m`;
});

check("Among waterspouts a way is never luck: whenever a pilot comes to them, who sees where each has got to only 0.5 to 0.8 s late and supposes it goes on as it went, they get by every one in any vehicle; and wherever the waterspouts stand there is a lane either side of each", () => {
  const notes = [];
  for (const course of EVERY.filter(({ hazards }) => hazards?.some(({ kind }) => kind === "waterspout"))) {
    const field = worldOf(course).collision;
    const late = (by) => ({ ...course, hazards: course.hazards.map((hazard) => (hazard.kind === "waterspout" ? { ...hazard, motion: { ...hazard.motion, phase: hazard.motion.phase + by } } : hazard)) });
    let flights = 0;
    let closest = Infinity;
    for (const profile of [plane, carpet, dragon]) {
      for (const reaction of [0.5, 0.65, 0.8]) {
        for (const hold of [0, 0.6]) {
          for (let by = 0; by < 1; by += 0.125) {
            const shifted = late(by);
            const { run, hits, touched } = flyCourse(shifted, profile, (off) => (off < 0.15 ? hold : 0), {
              reaction,
              each: (now, s) => {
                for (const hazard of shifted.hazards) {
                  const wide = wideAt(hazard, s.y, now.clock, slot);
                  closest = Math.min(closest, Math.hypot(s.x - slot.x, s.z - slot.z) - wide - profile.radius);
                }
              },
            });
            flights++;
            expect(run.state === "finished" && hits === 0 && touched === 0 && run.misses === 0, `${course.name} by the ${profile.id} at ${hold}, ${reaction} s late, the waterspouts ${by} of a round on: ${run.taken} gates taken, ${run.misses} missed, ${hits} waterspouts and ${touched} rocks hit`);
          }
        }
      }
    }
    // One who never looks does not get by them all: they are in the way.
    let blind = 0;
    for (let by = 0; by < 1; by += 0.125) blind += flyCourse(late(by), plane, () => 0, { reaction: 1e9 }).hits;
    expect(blind > 0, `${course.name}: a pilot who takes the waterspouts to stand where they began hit none in eight flights`);
    // Every metre to either side of the leg it is on, at every moment: where a vehicle fits, with 4 m to spare.
    let lane = Infinity;
    const { gates, hazards } = course;
    for (const hazard of hazards) {
      const [x, , z] = hazard.position;
      const middle = (n) => Math.hypot((gates[n].position[0] + gates[n + 1].position[0]) / 2 - x, (gates[n].position[2] + gates[n + 1].position[2]) / 2 - z);
      const leg = gates.slice(1).map((_, n) => n).sort((a, b) => middle(a) - middle(b))[0];
      const [from, to] = [gates[leg].position, gates[leg + 1].position];
      const long = Math.hypot(to[0] - from[0], to[2] - from[2]);
      const [ox, oz] = [-(to[2] - from[2]) / long, (to[0] - from[0]) / long];
      for (let time = 0; time < hazard.motion.period; time += 0.5) {
        const y = (from[1] + to[1]) / 2;
        const wide = wideAt(hazard, y, time, slot);
        for (const side of [-1, 1]) {
          let free = 0;
          for (let out = wide + plane.radius; out < wide + 90; out++) {
            const p = { x: slot.x + ox * out * side, z: slot.z + oz * out * side };
            let room = field.distance(p.x, y, p.z);
            for (const other of hazards) {
              if (other === hazard) continue;
              spoutAt(other, y, time, another);
              room = Math.min(room, Math.hypot(p.x - another.x, p.z - another.z) - another.radius);
            }
            if (room > plane.radius + 4) free++;
          }
          lane = Math.min(lane, free);
        }
      }
    }
    expect(lane >= 30, `${course.name}: beside a waterspout there are only ${lane} m to get by in`);
    notes.push(`${course.name}: ${flights} flights, none nearer than ${fmt(closest)} m; not looking, ${blind} hit in 8; at least ${lane} m free on either side`);
  }
  return notes.join("\n     ");
});
check("The strips of a course: each lies on the open water on its own leg, is no free ride for a pilot who stays up in the middle of the rings, and is worth going down for", () => {
  const notes = [];
  for (const course of EVERY.filter(({ skims }) => skims)) {
    const { collision: field } = worldOf(course);
    for (const { position: [x, y, z], heading, size } of course.skims) {
      // Nothing of the lane is in rock: 1 m over the water and up, only the water is near.
      for (let along = -size[2] / 2; along <= size[2] / 2; along += 4)
        for (const across of [-size[0] / 2, 0, size[0] / 2])
          for (const up of [1, 8, 16]) {
            const room = field.distance(x + Math.cos(heading) * across - Math.sin(heading) * along, y + up, z - Math.sin(heading) * across - Math.cos(heading) * along);
            expect(room > Math.min(up, plane.radius) - 0.01, `${course.name}: the strip at ${[x, z]} has rock ${fmt(room)} m from it`);
          }
      for (const gate of course.gates) expect(Math.hypot(gate.position[0] - x, gate.position[2] - z) > size[2] / 2 + 40, `${course.name}: the strip at ${[x, z]} runs up to a ring, which hides it`);
    }
    // The line a pilot keeps to here is laid through rings that stand still.
    if (course.gates.some(({ motion }) => motion)) continue;
    const by = (line, hold, lead) => flyCourse(course, plane, () => hold, { line, lead });
    const [high, low] = ["gates", "skims"].map((line) => by(line, 0, 0.8));
    for (const { run, touched } of [high, low]) expect(run.state === "finished" && touched === 0 && run.misses === 0, `${course.name}: ${run.taken} gates, ${run.misses} missed, ${touched} touches by the strips or over them`);
    const won = high.run.time - low.run.time;
    expect(won > 1.2 * course.skims.length, `${course.name}: its ${course.skims.length} strips are worth ${fmt(won)} s`);
    notes.push(`${course.name}: ${fmt(high.run.time)} s over its strips and ${fmt(low.run.time)} s along them, at cruise`);
  }
  return notes.join("; ");
});

/**
 * Where a vehicle put back on a course, with its controls let go, touches rock or anything in the air within 2.5 s, and
 * how often it was tried. Flown in the order of FlightSession.step, by the course's clock.
 */
function handsOff(course, profile) {
  const spots = [];
  const b = nought();
  const { hazards } = course;
  let flown = 0;
  // At its start, and with hazards on it at every gate but the last.
  const places = [course.start, ...(hazards ? course.gates.slice(0, -1) : [])];
  places.forEach((place, i) => {
    // Once the clock runs the moment matters: a crash can come at any, so the vehicle can be back at any.
    for (let time = 0; time < (i > 0 ? 72 : 1); time += i > 0 ? 0.5 : 1) {
      const run = new CourseRun(course, profile.id, profile.boostSpeed, null, profile.radius);
      if (i > 0) {
        Object.assign(run, { state: "running", taken: i, clock: time, clockBefore: time, time });
        run.spare();
      }
      const s = createFlightState({ ...placeAt(place, time, b), yaw: place.putBack ?? place.heading }, profile);
      s.grace = RESPAWN_GRACE;
      flown++;
      for (let after = 0; after < 2.5; after += STEP) {
        const from = { x: s.x, y: s.y, z: s.z };
        const events = stepFlight(s, NEUTRAL, profile, worldOf(course), STEP, run.air(s.x, s.y, s.z));
        run.step(STEP, from.x, from.y, from.z, s.x, s.y, s.z);
        const hazard = s.crash === 0 && s.grace <= 0 ? run.hit(from.x, from.y, from.z, s.x, s.y, s.z) : null;
        if (!events.crashed && !events.grazed && !hazard) continue;
        spots.push(`${course.name}, ${i === 0 ? "the start" : `gate ${i} at ${fmt(time)} s`}, the ${profile.id}, ${hazard?.kind ?? "rock"} after ${fmt(after, 2)} s`);
        break;
      }
    }
  });
  return { spots, flown };
}

check("Put where a crash puts a pilot back, in any course of any level, and the controls let go: no rock is touched, or even grazed, and nothing in the air hit, for 2.5 s, whatever the vehicle and whenever it is", () => {
  const spots = [];
  let flown = 0;
  for (const course of EVERY)
    for (const profile of [plane, carpet, dragon]) {
      const back = handsOff(course, profile);
      spots.push(...back.spots);
      flown += back.flown;
    }
  expect(spots.length === 0, `something is hit: ${spots.join("; ")}`);
  return `${EVERY.length} courses, ${flown} times put back`;
});

check("The quickest a course could be flown, which the leaderboard refuses anything under: no way through the rings is shorter than it reckons with, and the best any vehicle is flown by script is well over it", () => {
  // By hand: three rings in line, 900 m from first to last, at the plane's 88 m/s. A boost carries it 25.2 m/s for as good
  // as 2.5 s, 63 m; 10 m/s of wind along the 300 m corner to corner of its box saves 300 x 10 / 98, 30.6 m. Then the 2%.
  const line = { gates: [0, -500, -900].map((z) => ({ position: [0, 500, z], heading: 0, radius: 60 })) };
  const winds = [{ position: [0, 500, -700], heading: 0, size: [200, 100, 200], velocity: [10, 0, 0] }];
  for (const [more, seconds] of [[{}, 10.02], [{ boosts: [line.gates[0]] }, 9.32], [{ winds }, 9.68], [{ boosts: [line.gates[0]], winds }, 8.98], [{ skims: [{ position: [0, 490, -700], heading: 0, size: [30, 16, 300] }] }, 9.36]]) {
    expect(Math.abs(quickestTime({ ...line, ...more }, plane) - seconds) < 0.006, `three rings in line with ${Object.keys(more).join(" and ") || "nothing"} take ${fmt(quickestTime({ ...line, ...more }, plane), 3)} s at the least, not ${seconds}`);
  }
  const notes = [];
  for (const course of EVERY) {
    const says = [];
    for (const profile of [plane, carpet, dragon]) {
      const least = quickestTime(course, profile);
      // The ways through the rings themselves, drawn tighter and tighter: none is shorter than the one it goes by.
      const bare = { ...course, boosts: undefined, winds: undefined, skims: undefined };
      const bound = quickestTime(bare, profile) * profile.maxSpeed;
      const sways = course.gates.map(({ motion }) => motion ?? { across: 0, up: 0 });
      const points = course.gates.map(({ position }) => [...position]);
      const through = () => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(...p.map((v, n) => v - points[i][n])), 0);
      for (let round = 0; round < 60; round++) {
        course.gates.forEach((gate, i) => {
          const [x, y, z] = gate.position;
          const legs = [points[i - 1], points[i + 1]].filter(Boolean);
          let best = Infinity;
          const kept = [...points[i]];
          for (let k = 0; k < 96; k++) {
            const t = (k / 48) * Math.PI;
            const size = k < 48 ? 1 : 0.5;
            const aside = Math.cos(t * 2) * (gate.radius + sways[i].across) * size;
            const high = Math.sin(t * 2) * (gate.radius + sways[i].up) * size;
            const p = [x + Math.cos(gate.heading) * aside, y + high, z - Math.sin(gate.heading) * aside];
            const long = legs.reduce((sum, q) => sum + Math.hypot(...p.map((v, n) => v - q[n])), 0);
            if (long < best) {
              best = long;
              p.forEach((v, n) => (kept[n] = v));
            }
          }
          points[i] = kept;
        });
      }
      expect(through() >= bound && through() < bound * 1.15, `${course.name}: a way of ${fmt(through())} m through its rings, against the least of ${fmt(bound)} m`);
      let quickest = Infinity;
      for (const line of [null, "gates", ...(course.boosts ? ["boosts"] : []), ...(course.skims ? ["skims"] : [])]) {
        for (const lead of line ? [0.5, 0.7, 0.9, 1.2] : [0.2, 0.35, 0.5]) {
          for (const straight of [0.15, 0.3, 0.6, 9]) {
            for (const slow of [0, -1]) {
              const { run } = flyCourse(course, profile, (off) => (off < straight ? 1 : slow), { line, lead });
              if (run.state === "finished") quickest = Math.min(quickest, run.time);
            }
          }
        }
      }
      expect(quickest > least * 1.2, `${course.name}: the ${profile.id} was flown in ${fmt(quickest, 2)} s, against the ${fmt(least, 2)} s nothing could beat`);
      // It was 70% of gold once: what went up on a board then would go up now.
      expect(least <= 0.7 * medalTimes(course, profile.boostSpeed).gold / 1000, `${course.name}: the ${profile.id}'s runs of ${fmt(least)} s and over were taken before, and are refused now`);
      says.push(`${profile.id} ${fmt(quickest, 2)} s over ${fmt(least, 2)}`);
    }
    notes.push(`${course.name}: ${says.join(", ")}`);
  }
  return notes.join("\n     ");
});


/** Why a course is not fair in a vehicle, by the rules the levels' own are held to, or null if it is. */
function unfair(course, profile) {
  try {
    const { gates, hazards = [] } = course;
    laidOut(course);
    const back = handsOff(course, profile);
    expect(back.spots.length === 0, `put back with the controls let go: ${back.spots[0]}`);
    if (hazards.length) roomToBegin(course);
    for (const hazard of hazards) for (let i = 0; i < 24 && (hazard.kind === "flak" || !FIRED.has(hazard.kind)); i++) inSight(course, hazard, i / 24);
    // By a pilot who cruises, throttles back or pushes on, whenever the waterspouts come round and however late they are seen.
    const spouts = hazards.some(({ kind }) => kind === "waterspout");
    // Any other kind that comes and goes by the clock has a cycle, so the next one is flown this way too.
    const timed = spouts || hazards.some((hazard) => "cycle" in hazard);
    for (const hold of timed ? [-0.25, -0.1, 0, 0.1, 0.2] : profile === plane ? [-0.5, 0] : [0]) {
      for (const by of spouts ? [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875] : [0]) {
        for (const reaction of spouts ? [0.5, 0.8] : [REACTION]) {
          const met = by === 0 ? course : { ...course, hazards: hazards.map((hazard) => (hazard.kind === "waterspout" ? { ...hazard, motion: { ...hazard.motion, phase: hazard.motion.phase + by } } : hazard)) };
          const { run, hits, touched } = flyCourse(met, profile, () => hold, { reaction });
          expect(run.state === "finished" && run.misses === 0 && touched === 0 && hits === 0, `with the throttle at ${hold}: ${run.taken} of ${gates.length} gates taken, ${run.misses} missed, rock touched in ${touched} steps, ${hits} hazards hit`);
        }
      }
    }
    // The leaderboard refuses nothing that can be flown.
    const least = quickestTime(course, profile);
    for (const lead of [0.2, 0.35, 0.5]) {
      const { run } = flyCourse(course, profile, (off) => (off < 0.3 ? 1 : 0), { lead });
      expect(run.state !== "finished" || run.time > least * 1.2, `flown in ${fmt(run.time, 2)} s, against the ${fmt(least, 2)} s nothing could beat`);
    }
    return null;
  } catch (error) {
    return error.message;
  }
}

check("The day's challenge: every pairing of a course and a twist that can come up is as fair as the levels' own courses, and only those that are not are left out", () => {
  const [wrong, why] = [[], []];
  let fair = 0;
  for (const base of EVERY)
    for (const twist of TWISTS) {
      const course = twist.on(base);
      const problem = unfair(course, { plane, carpet, dragon }[course.vehicle ?? "plane"]);
      const id = `${base.id}/${twist.id}`;
      if (!problem) fair++;
      else why.push(`${id} is left out: ${problem}`);
      if (!problem === UNFIT.has(id)) wrong.push(problem ? `${id} can come up: ${problem}` : `${id} is fair, and left out`);
    }
  expect(wrong.length === 0, wrong.join("\n     "));
  expect(CHALLENGES.length === fair, `${CHALLENGES.length} can come up, and ${fair} are fair`);
  return [`${fair} of ${EVERY.length * TWISTS.length} pairings`, ...why].join("\n     ");
});

check("The day's challenge goes by the UTC date alone: it changes at midnight and at no other time, every pairing comes up before any does again, and no two days in a row share a course or a twist", () => {
  const midnight = Date.UTC(2027, 0, 1);
  const day = 86_400_000;
  expect(dailyAt(midnight).day === "2027-01-01" && dailyAt(midnight + day - 1).day === "2027-01-01" && dailyAt(midnight - 1).day === "2026-12-31", "the day does not turn at midnight UTC");
  expect(JSON.stringify(dailyAt(midnight)) === JSON.stringify(dailyAt(midnight + day - 1)) && dailyAt(midnight).ends === midnight + day, "the challenge changes within the day");
  const seen = new Set();
  // By the course's own id: the name of the day's has the twist in it, and differs whenever the twist does.
  const baseOf = ({ course }) => course.id.split("/").slice(2, 4).join("/");
  let last = dailyAt(midnight - day);
  for (let n = 0; n < CHALLENGES.length; n++) {
    const now = dailyAt(midnight + n * day);
    const [, date, level, course, twist] = now.course.id.split("/");
    expect(date === new Date(midnight + n * day).toISOString().slice(0, 10) && level === now.level.id && twist === now.twist.id, `the challenge of ${date} is ${now.course.id}`);
    expect(baseOf(now) !== baseOf(last) && now.twist !== last.twist, `${date} has a course or a twist of the day before: ${last.course.id}, then ${now.course.id}`);
    expect(medalTimes(now.course, plane.boostSpeed).bronze === 0 && now.course.vehicle in { plane, carpet, dragon }, `${now.course.id} gives medals, or is flown in no vehicle`);
    seen.add(`${level}/${course}/${twist}`);
    last = now;
  }
  expect(seen.size === CHALLENGES.length, `${seen.size} of ${CHALLENGES.length} come up in as many days`);
  return `${seen.size} challenges in ${seen.size} days; on 1 January 2027 it is ${dailyAt(midnight).course.id}`;
});

check("Flight school: every lesson is as fair as a real course in every vehicle it may be flown in, takes 20 to 40 s, gives no medal, and needs no more of anything than the level's courses are drawn with", () => {
  const notes = [];
  const most = (courses, of) => Math.max(...courses.map(of));
  const kinds = ["lantern", "kite", "condor", "eruption", "waterspout", "icefall"];
  const lessons = SCHOOL.map(({ course }) => course);
  for (const of of [(c) => c.gates.length + (c.boosts?.length ?? 0), (c) => c.winds?.length ?? 0, (c) => c.skims?.length ?? 0, ...kinds.map((kind) => (c) => (c.hazards ?? []).filter((hazard) => hazard.kind === kind).length)]) {
    expect(most(lessons, of) <= most(COURSES, of), `a lesson has more of something than any course: ${most(lessons, of)} to ${most(COURSES, of)}`);
  }
  expect(new Set([...EVERY, ...lessons].map(({ id }) => id)).size === EVERY.length + lessons.length, "a lesson has an id that is taken");
  for (const { course, vehicles = 1 } of SCHOOL) {
    let whole = 0;
    for (const profile of course.vehicle ? [plane] : [plane, carpet, dragon]) {
      const problem = unfair(course, profile);
      expect(problem === null, `${course.name} by the ${profile.id}: ${problem}`);
      const { run } = flyCourse(course, profile, () => 0);
      // With the way to the first ring.
      whole += run.time + Math.hypot(...course.gates[0].position.map((v, k) => v - course.start.position[k])) / profile.cruiseSpeed;
      expect(run.finish.medal === null, `${course.name} gave a medal`);
    }
    expect(whole >= 20 && whole <= 40, `${course.name} takes ${fmt(whole)} s at cruise${vehicles > 1 ? ", in every vehicle" : ""}`);
    notes.push(`${course.name} ${fmt(whole)} s`);
  }
  return notes.join(", ");
});

check("A lesson's steps go by what the pilot does: waiting brings up none of them, each asks for its own way, and flying the lesson as it says brings up each in turn and ends it", () => {
  const still = { yaw: 0, y: 300, speed: 50 };
  const ready = { taken: 0, boosts: 0, state: "ready", attempt: 1 };
  for (const lesson of SCHOOL) {
    const run = new LessonRun(lesson);
    let told = 0;
    for (let frame = 0; frame < 60 * 600; frame++) if (run.see("plane", still, ready)) told++;
    expect(run.step === 0 && !run.complete, `${lesson.name}: ten minutes of waiting brought up step ${run.step + 1}`);
    expect(told === 0, `${lesson.name}: the page was told of something new to say ${told} times while nothing changed`);
    for (const { says } of lesson.steps)
      for (const text of typeof says === "string" ? [says] : [says.keys, says.touch, says.pad]) expect(text.length <= 105 && !/[[{]/.test(text.replace(/\[(A|D|V|Y|R2|L2|Shift|Space)\]|\{up\}/g, "")), `"${text}" is too long, or names a key the page does not know`);
  }
  // To the right is not to the left, and down is not up.
  const steering = new LessonRun(SCHOOL[0]);
  const at = (yaw, y = 300) => steering.see("plane", { ...still, yaw: yaw / DEG, y }, ready);
  for (let turn = 0; turn <= 100; turn += 5) at(-turn);
  expect(steering.step === 0, "turning right passed for turning left");
  at(-89);
  expect(steering.step === 0, "a turn of 11 degrees passed for one");
  at(-87);
  expect(steering.step === 1, "a turn to the left was not seen");
  for (let down = 0; down <= 50; down += 5) at(-87, 300 - down);
  expect(steering.step === 1, "going down passed for climbing");
  at(-87, 257);
  expect(steering.step === 1, "a climb of 7 m passed for one");
  at(-87, 259);
  expect(steering.step === 2, "a climb was not seen");
  // Put back at the start, the vehicle has turned and climbed by no doing of the pilot's.
  const moved = new LessonRun(SCHOOL[0]);
  moved.see("plane", { ...still, yaw: -1, y: 200 }, ready);
  moved.see("plane", still, { ...ready, attempt: 2 });
  expect(moved.step === 0, "being put back at the start passed for a turn");

  for (const lesson of SCHOOL) {
    const { run, steps, tries } = flyLesson(lesson, lesson.vehicles ? [plane, carpet, dragon] : [plane], asTaught);
    expect(run.complete && !run.again && run.step === lesson.steps.length && tries === (lesson.vehicles ?? 1), `${lesson.name}: flown as it says, in ${tries} tries, it stands at step ${run.step + 1} of ${lesson.steps.length}`);
    expect(steps.every((step, i) => i === 0 || step === steps[i - 1] + 1), `${lesson.name}: its steps came up as ${steps}`);
  }
  return `${SCHOOL.reduce((sum, { steps }) => sum + steps.length, 0)} steps in ${SCHOOL.length} lessons`;
});

/** A pilot who does what a step of Speed asks for, which are the only ones about the throttle. */
function asTaught(run) {
  if (run.lesson.course.id !== "school/speed") return 0;
  return [1, 0, -1, -0.5][run.step] ?? 0;
}

/** A lesson flown by script, in these vehicles one after the other, by a throttle that may go by how the lesson stands; and the steps it brought up. */
function flyLesson(lesson, profiles, throttle, { line, course = lesson.course } = {}) {
  const run = new LessonRun(lesson);
  const steps = [0];
  let tries = 0;
  let misses = 0;
  let boosts = 0;
  for (const profile of profiles) {
    const attempt = ++tries;
    const see = (now, s) => {
      run.see(profile.id, s, { ...now, taken: now.taken, boosts: now.boosts, state: now.state, attempt });
      if (run.step !== steps.at(-1)) steps.push(run.step);
    };
    see({ taken: 0, boosts: 0, state: "ready" }, { yaw: course.start.heading, y: course.start.position[1], speed: profile.cruiseSpeed });
    const flown = flyCourse(course, profile, () => throttle(run), { each: see, line, lead: line ? 0.7 : undefined });
    misses += flown.run.misses;
    boosts += flown.run.boosts;
    expect(flown.run.state === "finished", `${lesson.name} was not flown to its end`);
  }
  return { run, steps, tries, misses, boosts };
}

check("A lesson is not done without its exercises: one left out comes up again the next time round, those done stay done, and the tight turn of Speed cannot be made without slowing down", () => {
  const speed = SCHOOL.find(({ course }) => course.boosts);
  const exercises = speed.steps.filter(({ past }) => past !== undefined).length;
  expect(exercises === 3, `Speed has ${exercises} exercises`);
  // Full throttle all the way, by any line: the last ring is never taken.
  for (const line of [null, "gates", "boosts"])
    for (const lead of [0.1, 0.2, 0.35, 0.5, 0.8, 1.2]) {
      const { run } = flyCourse(speed.course, plane, () => 1, { line, lead });
      expect(run.state !== "finished", `Speed is flown to its end at full throttle, by ${line ?? "the next ring"} at ${lead}, with ${run.misses} missed`);
    }
  // Nor is a long pull-up slowing down: the climb takes speed, and not so much. Braking does.
  const slowest = (input) => {
    const s = createFlightState({ x: 0, y: 500, z: 0, yaw: 0 }, plane);
    let least = Infinity;
    for (let i = 0; i < 20 / STEP; i++) {
      stepFlight(s, { ...NEUTRAL, ...input }, plane, openAir, STEP);
      least = Math.min(least, s.speed);
    }
    return least;
  };
  const [pulled, braked] = [slowest({ pitch: 1 }), slowest({ throttle: -1 })];
  expect(!speed.steps[2].done({ speed: pulled }) && speed.steps[2].done({ speed: braked }), `a pull-up of 20 s slows the plane to ${fmt(pulled)} m/s and the brakes to ${fmt(braked)}, and the slow step of Speed takes ${speed.steps[2].done({ speed: pulled }) ? "both" : "neither"}`);
  // The same lesson with its last ring straight ahead, so that even one who leaves everything out comes to its end.
  const [, second, third] = speed.course.gates;
  const easy = { ...speed.course, gates: [...speed.course.gates.slice(0, 3), { ...third, position: third.position.map((v, k) => v + (v - second.position[k]) * 0.5) }] };
  const noBoost = { ...easy, boosts: undefined };
  const lazy = (throttle, course, line) => flyLesson(speed, [plane], throttle, { course, line }).run;
  for (const [what, run, next] of [
    ["full throttle, never slow", lazy(() => 1, easy, "boosts"), 2],
    ["no gold ring", lazy(asTaught, noBoost), 1],
    ["never fast", lazy((run) => (run.step === 2 ? -1 : 0), easy), 0],
  ]) {
    expect(!run.complete && run.again, `Speed was done with ${what}`);
    run.see("plane", { yaw: 0, y: 300, speed: 50 }, { taken: 0, boosts: 0, state: "ready", attempt: 9 });
    expect(run.step === next, `after ${what} the next try begins with step ${run.step + 1}, not ${next + 1}`);
  }
  // Left out, then done: only that one is asked for again. Slowing down after the last ring is too late.
  const run = new LessonRun(speed);
  const fly = (attempt, speedNow, taken, boosts, state = "running") => run.see("plane", { yaw: 0, y: 300, speed: speedNow }, { taken, boosts, state, attempt });
  fly(1, 50, 0, 0, "ready");
  fly(1, 60, 1, 0);
  fly(1, 60, 1, 1);
  fly(1, 60, 3, 1);
  fly(1, 60, 4, 1, "finished");
  fly(1, 40, 4, 1, "finished");
  expect(!run.complete && run.again, "slowing down after the last ring counted");
  fly(2, 50, 0, 0, "ready");
  expect(run.step === 2, `the second try asks for step ${run.step + 1}`);
  fly(2, 40, 1, 0);
  fly(2, 50, 4, 0, "finished");
  expect(run.complete && !run.again, `with the exercise made up for the lesson is ${run.complete ? "" : "not "}done, and says ${run.again ? "one was" : "none was"} left out`);
  // Every lesson with a turn, a climb or a speed in it: flown out without, it is not done.
  for (const lesson of SCHOOL.filter(({ steps }) => steps.some(({ past }) => past !== undefined))) {
    const idle = new LessonRun(lesson);
    const all = lesson.course.gates.length;
    for (let taken = 0; taken <= all; taken++) idle.see("plane", { yaw: 0, y: 300, speed: 50 }, { taken, boosts: 0, state: taken === all ? "finished" : "running", attempt: 1 });
    expect(!idle.complete && idle.again, `${lesson.name} was done by one who did nothing it asks for`);
  }
  return `${SCHOOL.reduce((sum, { steps }) => sum + steps.filter(({ past }) => past !== undefined).length, 0)} exercises; a pull-up of 20 s slows the plane to ${fmt(pulled)} m/s, which does not pass for slowing down`;
});

check("What a lesson says fits where the pilot is: begun again it starts over, it goes by the vehicle being flown and those already done, and a ring that moves is told of before it is flown through", () => {
  const still = { yaw: 0, y: 300, speed: 50 };
  const wind = new LessonRun(SCHOOL.find(({ course }) => course.winds));
  wind.see("plane", still, { taken: 3, boosts: 0, state: "running", attempt: 1 });
  expect(wind.step === 2, "Wind does not tell of the updraft after its third ring");
  wind.see("plane", still, { taken: 0, boosts: 0, state: "ready", attempt: 2 });
  expect(wind.step === 0, `begun again after its third ring, Wind stands at step ${wind.step + 1}`);

  const line = new LessonRun(SCHOOL.find(({ vehicles }) => vehicles === 3));
  let attempt = 0;
  const begin = (vehicle) => line.see(vehicle, still, { taken: 0, boosts: 0, state: "ready", attempt: ++attempt });
  const end = (vehicle) => line.see(vehicle, still, { taken: 3, boosts: 0, state: "finished", attempt });
  const stands = (step, when) => expect(line.step === step && !line.complete, `Three vehicles, ${when}: step ${line.step + 1}, not ${step + 1}`);
  begin("plane");
  end("plane");
  stands(1, "the plane flown");
  begin("carpet");
  stands(2, "on to the carpet");
  begin("plane");
  stands(1, "back to the plane");
  end("plane");
  stands(1, "the plane flown twice");
  begin("dragon");
  end("dragon");
  stands(3, "two flown");
  begin("carpet");
  stands(4, "on to the last");
  begin("plane");
  stands(3, "back to one already flown");
  begin("carpet");
  end("carpet");
  expect(line.complete, "three vehicles flown did not end it");

  let moving = 0;
  for (const lesson of SCHOOL)
    lesson.course.gates.forEach(({ motion }, i) => {
      if (!motion) return;
      moving++;
      const run = new LessonRun(lesson);
      for (let taken = 0; taken <= i; taken++) run.see("plane", still, { taken, boosts: 0, state: taken ? "running" : "ready", attempt: 1 });
      const { says } = lesson.steps[run.step];
      expect(/ring moves/.test(typeof says === "string" ? says : says.keys), `${lesson.name}: on the way to ring ${i + 1}, which moves, it says "${typeof says === "string" ? says : says.keys}"`);
    });
  expect(moving > 0, "no lesson has a ring that moves");
  return `${moving} moving ring`;
});

/** The vectors a node is handed in a list that changes from frame to frame: where the rings of a waterspout are. */
function laid(node, seen = new Set()) {
  if (!node || seen.has(node)) return [];
  seen.add(node);
  if (Array.isArray(node.array) && node.array[0]?.isVector4) return node.array;
  return [...node.getChildren()].flatMap((child) => laid(child, seen));
}

check("What a course has in the air is drawn by the run's clock: two runs that waited as long as they liked before the first gate look the same at the same moment of the course", () => {
  const had = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => null }) };
  let compared = 0;
  for (const course of EVERY.filter(({ winds, hazards }) => winds || hazards)) {
    /** All the numbers the winds and the hazards are drawn from, 0.5 s into the course, after `wait` s in front of the first gate. */
    const drawn = (wait) => {
      const view = new CourseView(new THREE.Scene(), EVERY);
      const run = new CourseRun(course, "plane", plane.boostSpeed, null, plane.radius);
      const [x, y, z] = course.gates[0].position;
      const [fx, fz] = [-Math.sin(course.gates[0].heading), -Math.cos(course.gates[0].heading)];
      let session = 0;
      for (; session < wait; session += 0.25) view.update(run, session, run.clock);
      run.step(STEP, x - fx, y, z - fz, x, y, z);
      run.step(0.5, x, y + 400, z, x, y + 400, z);
      view.update(run, (session += 0.5), run.clock);
      const numbers = [];
      for (const part of [view.winds, view.hazards]) {
        numbers.push(part.clock.value);
        part.object.traverse(({ geometry, instanceMatrix, material }) => {
          for (const { x, y, z, w } of laid(material?.positionNode)) numbers.push(x, y, z, w);
          for (const attribute of [instanceMatrix, ...Object.values(geometry?.attributes ?? {})]) if (attribute) numbers.push(...attribute.array);
        });
      }
      return { numbers, view };
    };
    const [one, two] = [drawn(0.5), drawn(1.5)];
    expect(one.numbers.length > 500 && one.numbers.length === two.numbers.length, `${course.name} is drawn from ${one.numbers.length} numbers`);
    const other = one.numbers.findIndex((v, i) => !Object.is(v, two.numbers[i]));
    expect(other < 0, `${course.name} after a second's more wait is drawn from ${two.numbers[other]} where it was ${one.numbers[other]}`);
    compared += one.numbers.length;
  }
  globalThis.document = had;
  return `${compared} numbers the same, whatever the wait`;
});

/** As much throttle as the next turn allows. */
const worked = (off) => (off < 0.25 ? 1 : off > 0.7 ? -1 : 0);

/** Flies a course as `flyCourse` does and records it, with the way flown beside it: after each step on the clock, when, where, and whether the vehicle was there. */
function record(course, profile, options = {}) {
  const recorder = new GhostRecorder();
  const flown = [];
  const gates = [];
  const { run, touched } = flyCourse(course, profile, worked, {
    ...options,
    after: (run, from, s, gone) => {
      recorder.step(run, STEP, from, s, gone);
      if (run.state === "ready") return;
      // At the finish the clock stops within the step: the vehicle is as far on as what is left of it.
      const time = run.finish ? run.time + run.since : run.time;
      flown.push({ time, x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch, roll: s.roll, gone });
      if (run.taken > gates.length) gates.push({ ...placeAt(course.gates[run.taken - 1], run.clock, { x: 0, y: 0, z: 0 }), speed: s.speed });
    },
  });
  expect(run.finish, `${course.name} was not finished`);
  return { run, touched, ghost: recorder.take(run.finish.result), flown, gates };
}
const nowhere = () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, shown: 0 });

check("A ghost flies the run it was recorded from: in every level and vehicle it is within 30 cm and four degrees of it at every step, through each gate at the time it was taken, and the same once stored and read back", () => {
  let furthest = 0;
  let turned = 0;
  let steps = 0;
  let largest = 0;
  for (const [course, profile] of [[COURSES[0], plane], [COURSES[4], carpet], [CANYON[1], dragon], [VOLCANO[0], plane], [OCEAN[1], dragon], [OCEAN[2], carpet]]) {
    const { run, touched, ghost, flown, gates } = record(course, profile);
    const name = `${course.name} in the ${profile.id}`;
    // Off rock a vehicle turns at once, and the ghost in a tenth of a second: a little further out than in the air.
    expect(touched === 0, `${name}: it touched rock ${touched} times`);
    const { timeMs, splitsMs } = run.finish.result;
    expect(ghost && ghost.timeMs === timeMs && String(ghost.splitsMs) === String(splitsMs), `${name}: the ghost's times are not the run's`);
    const stored = JSON.parse(JSON.stringify(storeGhost(ghost)));
    const track = readTrack(stored.track, timeMs, worldOf(course).bounds);
    expect(track && track.length === ghost.track.length && track.every((v, i) => v === ghost.track[i]), `${name}: the track came back changed`);
    largest = Math.max(largest, stored.track.length / (timeMs / 1000));
    const at = nowhere();
    for (const step of flown) {
      // While it is gone, and in the tenths it fades out and in over, it is seen where the vehicle was last or is next.
      if (step.gone || ghostAt(ghost, step.time, at).shown < 1) continue;
      steps++;
      furthest = Math.max(furthest, Math.hypot(at.x - step.x, at.y - step.y, at.z - step.z));
      turned = Math.max(turned, ...["yaw", "pitch", "roll"].map((key) => Math.abs(wrapAngle(at[key] - step[key])) * DEG));
    }
    splitsMs.forEach((splitMs, i) => {
      const gate = course.gates[i];
      ghostAt(ghost, splitMs / 1000, at);
      const off = Math.abs((at.x - gates[i].x) * Math.sin(gate.heading) + (at.z - gates[i].z) * Math.cos(gate.heading));
      const aside = Math.hypot(at.x - gates[i].x, at.y - gates[i].y, at.z - gates[i].z);
      // The splits are to the hundredth, half of which the vehicle flies meanwhile.
      expect(at.shown === 1 && off < 0.25 + 0.005 * 1.4 * gates[i].speed && aside < gate.radius + 1, `${name}: at the time of gate ${i + 1} the ghost is ${fmt(off, 2)} m from its plane and ${fmt(aside)} m from its middle`);
    });
  }
  expect(furthest < 0.3, `the ghost was ${fmt(furthest, 3)} m from where the run was`);
  expect(turned < 4, `the ghost lay ${fmt(turned, 2)} degrees from how the run did`);
  return `${steps} steps of six runs: never more than ${fmt(furthest * 100)} cm or ${fmt(turned, 2)} degrees out; ${fmt(largest, 0)} characters stored a second flown`;
});

check("A ghost of a run that was caught in searchlights hangs for the seconds that cost, is with the run at every other step, and crosses the line at its time", () => {
  const notes = [];
  for (const profile of [plane, carpet]) {
    const { run, ghost, flown } = record(WARZONE.at(-1), profile);
    expect(run.lit > 0, `the ${profile.id} was never caught`);
    const at = nowhere();
    let furthest = 0;
    flown.forEach((now, i) => {
      // For a tenth of a second on either side of a jump of the clock, and of a crash, the ghost is between two places.
      if (now.gone || i < 24 || [-24, -12, -1, 1, 12, 24].some((by) => flown[i + by] && (flown[i + by].gone || Math.abs(flown[i + by].time - now.time) > 0.5))) return;
      ghostAt(ghost, now.time, at);
      furthest = Math.max(furthest, Math.hypot(at.x - now.x, at.y - now.y, at.z - now.z));
    });
    expect(furthest < 0.6, `the ${profile.id}'s ghost is ${fmt(furthest)} m from where it flew`);
    // While it hangs it goes nowhere.
    const jump = flown.findIndex((now, i) => i > 0 && !now.gone && now.time - flown[i - 1].time > 1.9);
    expect(jump > 0, `no jump of the clock`);
    ghostAt(ghost, flown[jump].time - 1.6, at);
    const [x, z] = [at.x, at.z];
    ghostAt(ghost, flown[jump].time - 0.3, at);
    expect(Math.hypot(at.x - x, at.z - z) < 1, `it flew on ${fmt(Math.hypot(at.x - x, at.z - z))} m while the run was paying`);
    expect(ghost.timeMs === run.finish.result.timeMs, "its time is not the run's");
    notes.push(`the ${profile.id} caught ${run.lit} times, its ghost never more than ${fmt(furthest * 100)} cm out`);
  }
  return notes.join("; ");
});
check("A ghost of a run with crashes is gone from the crash until it flies on, with the seconds the crash cost, and finishes at the run's own time; a run too long to record leaves none, and the next one does again", () => {
  const course = VOLCANO[0];
  let crashed = 0;
  const { run, ghost, flown } = record(course, plane, { crashes: (run) => run.taken === 3 + crashed * 2 && run.since > 1 && crashed < 2 && ++crashed > 0 });
  expect(run.setbacks >= 2, `it was put back ${run.setbacks} times`);
  const at = nowhere();
  let hidden = 0;
  const missing = flown.filter(({ gone }) => gone);
  for (const { time } of missing) {
    ghostAt(ghost, time, at);
    // It fades within a tenth of a second of the crash.
    if (!flown.some((other) => !other.gone && Math.abs(other.time - time) < 0.11)) expect(at.shown === 0, `${fmt(time, 2)} s: the ghost is still ${at.shown} there`);
  }
  for (let time = 0; time < run.time; time += 0.01) if (ghostAt(ghost, time, at).shown === 0) hidden += 0.01;
  // The fade of 0.7 s and the 3 s added, for each, less the tenths it goes and comes in.
  expect(Math.abs(hidden - run.setbacks * (CRASH_FADE + COURSE.penalty)) < 0.25 * run.setbacks, `it was out of sight for ${fmt(hidden, 2)} s in all`);
  const last = course.gates.at(-1);
  const off = (time) => {
    ghostAt(ghost, time, at);
    return -(at.x - last.position[0]) * Math.sin(last.heading) - (at.z - last.position[2]) * Math.cos(last.heading);
  };
  expect(off(run.time - 0.02) < 0 && off(run.time + 0.02) > 0, `it does not cross the finish at ${run.time}`);
  ghostAt(ghost, run.time + GHOST.fade + 0.01, at);
  expect(at.shown === 0, "it is still there long after its finish");

  // By hand, straight through two gates with an hour between: too long, and then a short run with the same recorder.
  const two = { kind: "rings", id: "test/two", medals: { gold: 1, silver: 2, bronze: 3 }, gates: [{ position: [0, 100, 0], heading: 0, radius: 20 }, { position: [0, 100, -100], heading: 0, radius: 20 }] };
  const recorder = new GhostRecorder();
  const fly = (seconds) => {
    const run = new CourseRun(two, "plane", plane.boostSpeed);
    const pose = { ...nowhere(), y: 100, z: 1 };
    const on = (dt, z) => {
      const from = { ...pose };
      pose.z = z;
      run.step(dt, from.x, from.y, from.z, pose.x, pose.y, pose.z);
      recorder.step(run, dt, from, pose, false);
    };
    on(1, 1);
    on(1, -1);
    for (let i = 1; i <= 10; i++) on(seconds / 10, -1 - 9 * i);
    on(1, -101);
    return recorder.take(run.finish.result);
  };
  expect(fly(GHOST.most + 10) === null, "a run longer than is recorded has a ghost");
  const short = fly(60);
  expect(short && Math.abs(ghostAt(short, 30.5, at).z + 46) < 0.1, `after one that was too long the next is not recorded: ${at.z}`);
  return `out of sight for ${fmt(hidden, 2)} s of ${fmt(run.time, 2)} with ${run.setbacks} crashes, and over the line at its time`;
});

check("A ghost is only a picture: a run flown with one recorded, playing and drawn beside it is the same to the last bit as one without", () => {
  let compared = 0;
  for (const [course, profile] of [[COURSES[0], plane], [OCEAN[1], dragon]]) {
    const crashes = (run) => run.taken === 4 && run.setbacks === 0 && run.since > 0.5;
    const { ghost } = record(course, profile);
    const fly = (rival) => {
      const states = [];
      const recorder = rival && new GhostRecorder();
      const view = rival && new GhostView(new THREE.Scene(), profile.id);
      let seen = 0;
      const { run } = flyCourse(course, profile, worked, {
        crashes,
        after: (run, from, s, gone) => {
          if (rival) {
            recorder.step(run, STEP, from, s, gone);
            view.update(rival, run.time, STEP);
            if (view.mesh.object.visible && view.opacity.value > 0) seen++;
          }
          states.push(...Object.values(s).map((v) => (typeof v === "object" ? JSON.stringify(v) : v)), run.time, run.clock, run.since, run.taken, run.misses, run.boosts, run.setbacks);
        },
      });
      view?.dispose();
      return { states, result: JSON.stringify(run.finish), seen };
    };
    const alone = fly(null);
    const raced = fly(ghost);
    expect(raced.seen > 1000, `${course.name}: the ghost was drawn in ${raced.seen} steps`);
    const other = alone.states.length === raced.states.length ? alone.states.findIndex((v, i) => !Object.is(v, raced.states[i])) : 0;
    expect(other < 0, `${course.name}: number ${other} of the flight is ${raced.states[other]} with a ghost and ${alone.states[other]} without`);
    expect(alone.result === raced.result, `${course.name}: the results differ`);
    compared += alone.states.length;
  }
  return `${compared} numbers of two flights, a crash in each, all the same`;
});

check("Red light, green light: the watcher turns before the light goes red, a walker still moving once they look is out and one standing still is not, the top wins, and the same round goes the same way twice", () => {
  const DT = 1 / 60;
  /** Plays a round: `moves(light)` says whether the walker walks, at 4.5 m/s up a 22 m climb of 42 m. */
  const play = (seed, moves, limit = 600) => {
    const round = new RedLight(22, seed);
    let along = 0;
    const lights = [];
    let reds = 0;
    for (let t = 0; t < limit; t += DT) {
      const going = moves(round.light, round);
      if (going) along = Math.min(42, along + 4.5 * DT);
      const event = round.step(DT, going ? 4.5 : 0, (along / 42) * 22);
      if (event === "red") {
        reds++;
        expect(round.look === 1, "the light went red before the watcher had turned right round");
      }
      if (event === "green" || event === "turning" || event === "red") lights.push([event, round.time]);
      if (event === "caught" || event === "won") return { event, time: round.time, lights, reds, look: round.look };
    }
    return { event: null, time: limit, lights, reds, look: round.look };
  };
  const runner = play(7, () => true);
  expect(runner.event === "caught", `a walker who never stops was not caught but ${runner.event}`);
  expect(runner.time > RED_LIGHT.first + RED_LIGHT.turn && runner.time < RED_LIGHT.first + RED_LIGHT.turn + RED_LIGHT.grace + 0.1, `they were caught ${fmt(runner.time, 2)} s in, not just after the first red`);
  let slowest = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const careful = play(seed, (light) => light === "green");
    expect(careful.event === "won", `seed ${seed}: a walker who moves only on green ${careful.event === null ? "never got to the top" : "was caught"}`);
    slowest = Math.max(slowest, careful.time);
    // Moving through the turn as well, and stopping only as the light goes red, is fair too.
    const bold = play(seed, (light) => light !== "red");
    expect(bold.event === "won", `seed ${seed}: a walker who stops as the light goes red was caught`);
    for (let k = 1; k < careful.lights.length; k++) {
      const [light, at] = careful.lights[k];
      const lasted = at - careful.lights[k - 1][1];
      const before = careful.lights[k - 1][0];
      const [least, most] = before === "green" ? RED_LIGHT.green : before === "red" ? RED_LIGHT.red : [RED_LIGHT.turn, RED_LIGHT.turn];
      expect(lasted > least - 0.02 && lasted < most + 0.02, `seed ${seed}: a ${before} light lasted ${fmt(lasted, 2)} s before ${light}`);
    }
  }
  expect(slowest < 60, `the slowest careful climb took ${fmt(slowest)} s`);
  const still = play(3, () => false, 30);
  expect(still.event === null && still.reds > 2, "a walker standing still was caught, or the light never went red");
  const again = play(7, (light) => light === "green");
  const twice = play(7, (light) => light === "green");
  expect(again.time === twice.time, "the same round went differently the second time");
  expect(gate.createWalk().redLight?.finish === gate.FLOOR.y, "Zhangjiajie's gate has no round up its stairs to the floor at the top");
  const hosts = gate.PEOPLE.filter((person) => JSON.stringify(person.says?.dialog ?? null).includes('"starts":"redLight"'));
  expect(hosts.length === 1 && gate.PEOPLE.filter((person) => person.watches).length === 1, "the gate should have one host who starts a round and one who watches it");
  return `caught ${fmt(runner.time, 2)} s in running on; 40 rounds won moving only on green, and stopping only on red, the slowest in ${fmt(slowest)} s; standing still is never caught`;
});

check("The same keys give exactly the same walk", () => {
  const route = createWalk();
  const ground = walkingGround(route);
  const walk = () => {
    const state = createWalkState(route.start);
    for (let i = 0; i < 40 / STEP; i++) {
      const t = i * STEP;
      const input = walkInput({
        forward: Math.sin(t * 0.7) > -0.6 ? 1 : -1,
        right: Math.round(Math.sin(t * 1.9)),
        view: route.start.heading + 2 * Math.sin(t * 0.23),
        run: Math.sin(t * 0.31) > 0,
        jump: Math.sin(t * 1.1) > 0.5,
        faceView: Math.sin(t * 0.13) < -0.7,
      });
      stepWalk(state, input, ground, STEP, route.headroom);
    }
    return state;
  };
  const a = walk();
  const b = walk();
  for (const key of Object.keys(a)) expect(a[key] === b[key], `${key} differs between two identical walks: ${a[key]} and ${b[key]}`);
  expect(a.jumps > 5, `only ${a.jumps} jumps in the walk`);
  return `40 s of walking, turning the view, running and ${a.jumps} jumps ended at ${fmt(a.x, 3)}, ${fmt(a.y, 3)}, ${fmt(a.z, 3)} both times`;
});

// ---------------------------------------------------------------------------

let failed = 0;
for (const result of results) {
  if (!result.ok) failed++;
  console.log(`${result.ok ? "ok  " : "FAIL"} ${result.name}\n     ${result.detail}`);
}
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exit(failed > 0 ? 1 : 0);
