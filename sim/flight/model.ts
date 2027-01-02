/**
 * The flight model: an arcade model. It is plain arithmetic on plain numbers,
 * with nothing from three.js or the browser, so it can be run and checked
 * anywhere (see tools/sim-verify/flight-check.mjs).
 *
 * The vehicle always flies where its nose points, a moment late (grip). The
 * controls set where the nose should go, and smoothing takes it there:
 * turning banks the vehicle and the bank turns it, as in a real coordinated
 * turn, only sharper. Let go and the wings and the nose level out, so the
 * vehicle flies straight on. Nothing else steers it: rock bumps it or ends
 * the flight, and the edge of the world and the ceiling hold it in like
 * walls without turning it.
 */
import type { CollisionField, WorldBounds } from "../core/types";
import type { VehicleProfile } from "./profile";

const G = 9.81;
const RAD = Math.PI / 180;

export interface ControlInput {
  /** +1 pulls the nose up, -1 pushes it down. */
  pitch: number;
  /** +1 turns right, -1 turns left. */
  turn: number;
  /** +1 boosts, -1 slows down. */
  throttle: number;
  /** +1 slides right, -1 slides left. Only vehicles that can hover respond. */
  strafe: number;
}

export const NEUTRAL: Readonly<ControlInput> = { pitch: 0, turn: 0, throttle: 0, strafe: 0 };

export interface FlightStart {
  x: number;
  y: number;
  z: number;
  /** Radians. 0 flies north (toward -Z); positive turns left. */
  yaw: number;
}

interface Snapshot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  time: number;
}

export interface FlightState {
  x: number;
  y: number;
  z: number;
  /** Radians. Yaw: 0 is north, positive is left. Pitch: positive is nose up. Roll: positive is right wing down. */
  yaw: number;
  pitch: number;
  roll: number;
  /** Airspeed along the nose (m/s). */
  speed: number;
  /** The velocity actually flown (m/s). */
  vx: number;
  vy: number;
  vz: number;
  rollVelocity: number;
  pitchVelocity: number;
  /** 1 just after scraping rock, fading to 0. Drives the camera shake. */
  shake: number;
  /** 0 to 1: how close rock is right now. The drawn vehicle rides rougher air near rock. */
  proximity: number;
  /** 0 to 1: how near the edge of the world the vehicle is while it heads outward, for the notice to turn back. */
  edge: number;
  /** Seconds left of the fade after a crash; 0 while flying. */
  crash: number;
  /** Seconds left after a respawn during which a hit cannot count as a crash. */
  grace: number;
  /** Seconds flown. */
  time: number;
  history: Snapshot[];
  historyAt: number;
}

export interface FlightEnvironment {
  collision?: CollisionField;
  bounds: WorldBounds;
  start: FlightStart;
  /** Whether nothing that comes and goes in the air will be in the way of whoever is put back at a place now and lets the controls go. */
  calm?: (point: FlightStart, speed: number) => boolean;
}

/** What moves the vehicle besides its own flying (course.ts), without touching its controls, its attitude or its airspeed. */
export interface AirMotion {
  /** Speed added along the way the vehicle is going (m/s). */
  surge: number;
  /** How the air itself moves (m/s). */
  x: number;
  y: number;
  z: number;
}

const STILL: Readonly<AirMotion> = { surge: 0, x: 0, y: 0, z: 0 };
/** Below this speed (m/s) a surge fades out with it: what hangs still has no way it is going. */
const SURGE_FULL = 10;

export interface StepEvents {
  /** Scraped rock and bounced off. */
  grazed: boolean;
  /** Hit rock head-on; the fade has started. */
  crashed: boolean;
  /** Put back on an earlier, safe part of the path. */
  respawned: boolean;
  /** The speed a boost added over this step (m/s): all of AirMotion's, or less when slowed nearly to a stop. */
  surge: number;
}

/** How long the screen takes to fade after a crash, before the vehicle is put back (s). */
export const CRASH_FADE = 0.7;

/** For this long after the vehicle is put back a hit cannot count as a crash, and the view fades back in (s). */
export const RESPAWN_GRACE = 1.5;

/** From this share of the world's radius, while the vehicle heads outward, the pilot is told to turn back. */
export const EDGE_WARN = 0.85;

/**
 * How the edge of the world and the ceiling hold the vehicle in: it may close
 * on either at no more than this many times the distance left, each second
 * (/s). So it slows against them over a few seconds, can slide along them,
 * and never passes them. They never turn it: the pilot does.
 */
const WALL_RATE = 0.5;

/** Rock closer than this counts toward `proximity` (m). */
export const NEAR_ROCK = 50;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 === edge0) return value < edge0 ? 0 : 1;
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Keeps an angle within -π to π. */
export function wrapAngle(angle: number): number {
  const turn = Math.PI * 2;
  return angle - turn * Math.floor((angle + Math.PI) / turn);
}

// Scratch values, reused so that a step allocates nothing.
const damped = { value: 0, velocity: 0 };
const normal = { x: 0, y: 0, z: 0 };

/**
 * Moves `current` toward `target` like a critically damped spring: quick at
 * first, easing in, never overshooting. The result is the same whatever the
 * step length. Writes into `damped`.
 */
function smoothDamp(current: number, target: number, velocity: number, smoothTime: number, dt: number): void {
  const omega = 2 / Math.max(0.0001, smoothTime);
  const x = omega * dt;
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velocity + omega * change) * dt;
  let nextVelocity = (velocity - omega * temp) * decay;
  let next = target + (change + temp) * decay;
  if (target - current > 0 === next > target) {
    next = target;
    nextVelocity = 0;
  }
  damped.value = next;
  damped.velocity = nextVelocity;
}

export function createFlightState(start: FlightStart, profile: VehicleProfile): FlightState {
  const state = {
    history: [],
  } as unknown as FlightState;
  resetFlight(state, start, profile);
  return state;
}

/** Puts the vehicle at a starting point, level, at cruise speed. */
export function resetFlight(state: FlightState, start: FlightStart, profile: VehicleProfile): void {
  state.x = start.x;
  state.y = start.y;
  state.z = start.z;
  state.yaw = wrapAngle(start.yaw);
  state.pitch = 0;
  state.roll = 0;
  state.speed = profile.cruiseSpeed;
  state.vx = -Math.sin(state.yaw) * state.speed;
  state.vy = 0;
  state.vz = -Math.cos(state.yaw) * state.speed;
  state.rollVelocity = 0;
  state.pitchVelocity = 0;
  state.shake = 0;
  state.proximity = 0;
  state.edge = 0;
  state.crash = 0;
  state.grace = 0;
  state.time = 0;
  state.history.length = 0;
  state.historyAt = 0;
}

/** A hit counts as a crash when the vehicle flies into the surface more steeply than this (sine of the angle). */
const CRASH_STEEPNESS = 0.5;

/** A vehicle that can hover is turned along the rock by a graze only when that turns it by less than this (radians). */
const HOVER_REAIM = Math.PI / 4;

/** The steepest climb the nose may be held at now (radians): less when slow (no stall, the nose eases down instead) and near the ceiling. */
function maxClimbNow(p: VehicleProfile, env: FlightEnvironment, s: FlightState): number {
  const lift = p.minSpeed > 0 ? smoothstep(p.minSpeed, p.slowSpeed, s.speed) : 1;
  const ceiling = 1 - smoothstep(env.bounds.ceiling * 0.85, env.bounds.ceiling, s.y);
  return p.maxClimb * RAD * (0.25 + 0.75 * lift) * ceiling;
}

/** Ends the flight where it is, as hitting rock head-on does: the fade starts, and the vehicle is put back after it. */
export function crash(s: FlightState): void {
  s.crash = CRASH_FADE;
  s.shake = 1;
  s.vx = 0;
  s.vy = 0;
  s.vz = 0;
}

/** Advances the flight by one step of `dt` seconds. */
export function stepFlight(
  s: FlightState,
  input: Readonly<ControlInput>,
  p: VehicleProfile,
  env: FlightEnvironment,
  dt: number,
  air: Readonly<AirMotion> = STILL,
): StepEvents {
  const events: StepEvents = { grazed: false, crashed: false, respawned: false, surge: 0 };
  s.time += dt;
  s.shake = Math.max(0, s.shake - dt * 2.4);
  s.grace = Math.max(0, s.grace - dt);

  if (s.crash > 0) {
    s.crash -= dt;
    if (s.crash <= 0) {
      s.crash = 0;
      respawn(s, p, env);
      events.respawned = true;
    }
    return events;
  }

  const turn = clamp(input.turn, -1, 1);
  const pitchInput = clamp(input.pitch, -1, 1);
  const throttle = clamp(input.throttle, -1, 1);
  const strafe = clamp(input.strafe, -1, 1);
  const field = env.collision;

  // A vehicle that can stop behaves differently near a standstill: it turns on the spot and rises straight up.
  const hover = p.minSpeed > 0 ? 0 : 1 - smoothstep(0.15 * p.cruiseSpeed, 0.6 * p.cruiseSpeed, s.speed);

  // ----- Speed ---------------------------------------------------------------
  const speedTarget =
    throttle >= 0
      ? p.cruiseSpeed + (p.boostSpeed - p.cruiseSpeed) * throttle
      : p.cruiseSpeed + (p.cruiseSpeed - p.slowSpeed) * throttle;
  const alongPath = -G * Math.sin(s.pitch) * p.energy * (1 - hover);
  s.speed = clamp(s.speed + ((speedTarget - s.speed) * p.throttleResponse + alongPath) * dt, p.minSpeed, p.maxSpeed);

  // ----- Roll, and the turn that comes from it --------------------------------
  const maxBank = p.maxBank * RAD;
  const bankTarget = turn * maxBank * (1 - 0.6 * hover);
  smoothDamp(s.roll, bankTarget, s.rollVelocity, Math.abs(turn) > 0.02 ? p.rollTime : p.rollReturnTime, dt);
  s.roll = damped.value;
  s.rollVelocity = damped.velocity;

  const banked = (p.turnGain * G * Math.tan(s.roll)) / Math.max(s.speed, 0.45 * p.cruiseSpeed);
  const onTheSpot = turn * p.hoverYawRate * RAD;
  s.yaw = wrapAngle(s.yaw - (banked * (1 - hover) + onTheSpot * hover) * dt);

  // ----- Pitch -----------------------------------------------------------------
  // No stall: as speed runs out the nose cannot be held as high, so it eases down until speed returns.
  const maxClimb = p.maxClimb * RAD;
  const maxDive = p.maxDive * RAD;
  const ceiling = 1 - smoothstep(env.bounds.ceiling * 0.85, env.bounds.ceiling, s.y);
  const climbLimit = maxClimbNow(p, env, s);
  const pitchTarget = clamp((pitchInput >= 0 ? pitchInput * climbLimit : pitchInput * maxDive) * (1 - hover), -maxDive, maxClimb);
  smoothDamp(s.pitch, pitchTarget, s.pitchVelocity, Math.abs(pitchInput) > 0.02 ? p.pitchTime : p.pitchReturnTime, dt);
  s.pitch = damped.value;
  s.pitchVelocity = damped.velocity;

  // ----- Velocity ------------------------------------------------------------------
  const cosPitch = Math.cos(s.pitch);
  let wantX = -Math.sin(s.yaw) * cosPitch * s.speed;
  let wantY = Math.sin(s.pitch) * s.speed;
  let wantZ = -Math.cos(s.yaw) * cosPitch * s.speed;
  if (hover > 0) {
    wantX += Math.cos(s.yaw) * strafe * p.slide * hover;
    wantZ += -Math.sin(s.yaw) * strafe * p.slide * hover;
    wantY += pitchInput * p.hoverClimb * hover * (pitchInput > 0 ? ceiling : 1);
  }
  const catchUp = p.grip > 0 ? 1 - Math.exp(-dt / p.grip) : 1;
  s.vx += (wantX - s.vx) * catchUp;
  s.vy += (wantY - s.vy) * catchUp;
  s.vz += (wantZ - s.vz) * catchUp;
  // What the air adds to the way made through the world. It is kept apart from the velocity flown, which the attitude,
  // the speed and the turn go by, so that nothing of it ever steers.
  const flown = Math.hypot(s.vx, s.vy, s.vz);
  const along = air.surge / Math.max(SURGE_FULL, flown);
  events.surge = flown * along;
  const addX = s.vx * along + air.x;
  const addY = s.vy * along + air.y;
  const addZ = s.vz * along + air.z;

  // ----- The edge of the world and the ceiling: walls that do not steer --------------
  // Motion toward either is held to WALL_RATE times the distance left, so the vehicle slows against them and can slide
  // along them but never passes them. Only the motion is held, never the heading: turning back is the pilot's to do.
  const fromCentreX = s.x - env.bounds.center[0];
  const fromCentreZ = s.z - env.bounds.center[1];
  const fromCentre = Math.hypot(fromCentreX, fromCentreZ);
  s.edge = 0;
  if (fromCentre > 1e-6) {
    const outX = fromCentreX / fromCentre;
    const outZ = fromCentreZ / fromCentre;
    const outward = (s.vx + addX) * outX + (s.vz + addZ) * outZ;
    const allowed = (env.bounds.radius - fromCentre) * WALL_RATE;
    if (outward > allowed) {
      s.vx -= outX * (outward - allowed);
      s.vz -= outZ * (outward - allowed);
    }
    // The notice: from EDGE_WARN of the radius, while the nose points outward or along the edge.
    const warn = env.bounds.radius * EDGE_WARN;
    if (fromCentre > warn) {
      const facing = -Math.sin(s.yaw) * outX - Math.cos(s.yaw) * outZ;
      s.edge = clamp((fromCentre - warn) / (env.bounds.radius - warn), 0, 1) * smoothstep(-0.6, -0.1, facing);
    }
  }
  const upAllowed = (env.bounds.ceiling - s.y) * WALL_RATE - addY;
  if (s.vy > upAllowed) s.vy = upAllowed;

  const goX = s.vx + addX;
  const goY = s.vy + addY;
  const goZ = s.vz + addZ;
  s.x += goX * dt;
  s.y += goY * dt;
  s.z += goZ * dt;

  // ----- Hitting rock ----------------------------------------------------------------
  s.proximity = 0;
  if (field) {
    const distance = field.distance(s.x, s.y, s.z);
    s.proximity = clamp(1 - distance / NEAR_ROCK, 0, 1);
    if (distance < p.radius) {
      field.normal(s.x, s.y, s.z, normal);
      const speedNow = Math.hypot(goX, goY, goZ);
      const into = speedNow > 0.01 ? -(goX * normal.x + goY * normal.y + goZ * normal.z) / speedNow : 0;
      if (into > CRASH_STEEPNESS && speedNow > 12 && s.grace <= 0) {
        crash(s);
        events.surge = 0;
        events.crashed = true;
        return events;
      }
      events.grazed = true;
      // What the vehicle bounces off with is its own flying alone. Only carried onto the rock, by a wind, it is kept out
      // of it and flies on as it was: nothing turns, tilts, slows or shakes it, however long it is held there.
      const flownNow = Math.hypot(s.vx, s.vy, s.vz);
      const flownInto = flownNow > 0.01 ? -(s.vx * normal.x + s.vy * normal.y + s.vz * normal.z) / flownNow : 0;
      const carried = flownInto <= 0 && (addX !== 0 || addY !== 0 || addZ !== 0);
      // A graze: step back out of the rock, keep the part of the motion that runs along the surface, and bounce a little.
      const out = p.radius - distance + (carried ? 0 : 0.3);
      s.x += normal.x * out;
      s.y += normal.y * out;
      s.z += normal.z * out;
      if (carried) return remember(s, events);
      if (flownInto > 0) {
        const bounce = 1.35 * flownInto * flownNow;
        s.vx += normal.x * bounce;
        s.vy += normal.y * bounce;
        s.vz += normal.z * bounce;
      }
      const after = Math.hypot(s.vx, s.vy, s.vz);
      // Where the bounce sends the vehicle, and how fast along its nose.
      const bounceYaw = Math.atan2(-s.vx, -s.vz);
      const onward = Math.cos(s.pitch) * (-Math.sin(s.yaw) * s.vx - Math.cos(s.yaw) * s.vz) + Math.sin(s.pitch) * s.vy;
      if (p.minSpeed === 0 && (hover > 0.5 || Math.abs(wrapAngle(bounceYaw - s.yaw)) > HOVER_REAIM)) {
        // The carpet or the dragon bumping into rock slowly, or bounced well off its course (back the way it came, or
        // up off a ledge with hardly any way on), keeps facing the way it faced and drifts off the rock, as something
        // hovering would. Swung round to face where the bounce sent it, it turned up to half about in a fraction of a
        // second, and the chase view whipped round with it.
        s.speed = clamp(Math.max(0, onward) * 0.9, p.minSpeed, p.maxSpeed);
      } else if (after > 1) {
        s.yaw = bounceYaw;
        s.pitch = clamp(Math.asin(clamp(s.vy / after, -1, 1)), -maxDive, maxClimb);
        s.pitchVelocity = 0;
        s.speed = clamp(after * 0.9, p.minSpeed, p.maxSpeed);
      }
      // The wing nearest the rock flicks up.
      s.rollVelocity += (normal.x * Math.cos(s.yaw) - normal.z * Math.sin(s.yaw)) * 2.5;
      s.shake = 1;
    }
  }
  return remember(s, events);
}

/** Remembers the path, for putting the vehicle back after a crash. */
function remember(s: FlightState, events: StepEvents): StepEvents {
  if (s.time - s.historyAt >= 0.25) {
    s.historyAt = s.time;
    s.history.push({ x: s.x, y: s.y, z: s.z, yaw: s.yaw, time: s.time });
    if (s.history.length > 48) s.history.shift();
  }
  return events;
}

/** True if flying straight and level from here stays clear of rock for the next few seconds. */
function clearAhead(point: FlightStart, p: VehicleProfile, env: FlightEnvironment): boolean {
  const field = env.collision;
  if (!field) return true;
  const margin = p.radius + 18;
  for (let seconds = 0; seconds <= 3.01; seconds += 0.5) {
    const reach = p.cruiseSpeed * seconds;
    if (field.distance(point.x - Math.sin(point.yaw) * reach, point.y, point.z - Math.cos(point.yaw) * reach) < margin) {
      return false;
    }
  }
  return true;
}

/** After a crash: back to the latest point on the path that is a few seconds old and safe to fly on from. */
function respawn(s: FlightState, p: VehicleProfile, env: FlightEnvironment): void {
  const crashedAt = s.time - CRASH_FADE;
  let chosen: FlightStart = env.start;
  for (let i = s.history.length - 1; i >= 0; i--) {
    const candidate = s.history[i];
    if (crashedAt - candidate.time < 2.5) continue;
    if (clearAhead(candidate, p, env) && (env.calm?.(candidate, p.cruiseSpeed) ?? true)) {
      chosen = candidate;
      s.history.length = i;
      break;
    }
  }
  if (chosen === env.start) s.history.length = 0;
  const time = s.time;
  const history = s.history;
  resetFlight(s, chosen, p);
  s.time = time;
  s.history = history;
  s.historyAt = time;
  s.grace = RESPAWN_GRACE;
}
