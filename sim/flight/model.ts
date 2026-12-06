/**
 * The flight model: an arcade model with assists. It is plain arithmetic on
 * plain numbers, with nothing from three.js or the browser, so it can be run
 * and checked anywhere (see tools/sim-verify/flight-check.mjs).
 *
 * The vehicle always flies where its nose points, a moment late (grip). The
 * controls set where the nose should go, and smoothing takes it there:
 * turning banks the vehicle and the bank turns it, as in a real coordinated
 * turn, only sharper. A hidden instructor leans away from nearby rock and
 * from the edge of the world, never with more than a share of the controls.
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
  /** 0 to 1: how close rock is right now. */
  proximity: number;
  /** 0 to 1: how hard the edge of the world is turning the vehicle back. */
  edge: number;
  /** Seconds left of the fade after a crash; 0 while flying. */
  crash: number;
  /** Seconds left after a respawn during which a hit cannot count as a crash. */
  grace: number;
  /** The way round rock ahead that the instructor took last step (an index into its list of ways out), or -1. */
  escape: number;
  /** Seconds flown. */
  time: number;
  history: Snapshot[];
  historyAt: number;
}

export interface FlightEnvironment {
  collision?: CollisionField;
  bounds: WorldBounds;
  start: FlightStart;
}

export interface StepEvents {
  /** Scraped rock and bounced off. */
  grazed: boolean;
  /** Hit rock head-on; the fade has started. */
  crashed: boolean;
  /** Put back on an earlier, safe part of the path. */
  respawned: boolean;
}

/** How long the screen takes to fade after a crash, before the vehicle is put back (s). */
export const CRASH_FADE = 0.7;

/** The share of the world's radius beyond which the vehicle is turned back toward the middle. */
export const EDGE_START = 0.82;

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
  state.escape = -1;
  state.time = 0;
  state.history.length = 0;
  state.historyAt = 0;
}

// The instructor's two looks at the rock around the vehicle.
// Near: where the vehicle is and where it will be in half a second, and how much each counts.
const NEAR_LOOKS: readonly (readonly [seconds: number, weight: number])[] = [
  [0, 0.5],
  [0.5, 1],
];
// Far: the path the vehicle is on now is followed this far ahead, in steps of this length.
const PREDICT_SECONDS = 2.6;
const PREDICT_STEP = 0.2;
/** The predicted path must stay this far from rock, beyond the vehicle's own size (m). */
const PREDICT_MARGIN = 10;
/** Past the look ahead, the path is followed on in a straight line for this long, in this many checks. */
const ONWARD_SECONDS = 1.3;
const ONWARD_CHECKS = 2;
/** What `timeToRock` gives a path that is clear for the whole look ahead but heads on into rock: better than any path that meets rock sooner, not as good as one that is clear. */
const PUT_OFF = PREDICT_SECONDS * 2;
/**
 * When the path ahead ends in rock, the ways out the instructor tries: a turn
 * to the right (+1) or the left (-1), a climb, or a climbing turn, as shares
 * of the bank and the climb it may use. Each has a cost in seconds, one for
 * the side the instructor prefers and one for the other: a way out that
 * clears the rock wins over one that only delays it, and among those that
 * clear, the cheapest (the least change to the flight) wins.
 */
const WAYS_OUT: readonly { side: 1 | 0 | -1; bank: number; climb: number; cost: number; otherSide: number }[] = [
  { side: 1, bank: 1, climb: 0, cost: 0, otherSide: 0.3 },
  { side: -1, bank: 1, climb: 0, cost: 0, otherSide: 0.3 },
  { side: 0, bank: 0, climb: 1, cost: 0.15, otherSide: 0.15 },
  { side: 1, bank: 0.7, climb: 0.8, cost: 0.25, otherSide: 0.4 },
  { side: -1, bank: 0.7, climb: 0.8, cost: 0.25, otherSide: 0.4 },
];
/**
 * The way out taken last step counts this much more (s), so the instructor
 * sticks to it rather than switching between ways that are nearly as good:
 * more when it clears the rock, a little when it only puts it off.
 */
const KEEP_WAY = 0.35;
const KEEP_TRYING = 0.25;
/** How hard the instructor tries the ways out, as shares of its full strength: it uses the gentlest that clears the rock. */
const EFFORTS: readonly number[] = [0.45, 0.75, 1];
/** When no way out clears the rock, the instructor slows the vehicle, which tightens its turns; this is how much quicker than the throttle it slows (/s). */
const BRAKE_RESPONSE = 1.5;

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

/** Where the vehicle is and how it is moving, for the instructor's look ahead. */
interface Lookahead {
  x: number;
  y: number;
  z: number;
  /** Heading and climb angle of the flight path, which the nose leads by a moment (radians). */
  heading: number;
  pitch: number;
  pitchVelocity: number;
  roll: number;
  rollVelocity: number;
  /** m/s along the flight path. */
  speed: number;
  hover: number;
}
const ahead: Lookahead = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, pitchVelocity: 0, roll: 0, rollVelocity: 0, speed: 0, hover: 0 };

/**
 * Seconds until a manoeuvre comes within `clearance` metres of rock: banking
 * toward `bank` and climbing toward `climb` (radians), each eased in over
 * `rollTime` and `pitchTime` the way the model eases the bank and the nose.
 * Infinity if it stays clear for the whole look ahead.
 */
function timeToRock(
  field: CollisionField,
  p: VehicleProfile,
  from: Readonly<Lookahead>,
  bank: number,
  climb: number,
  rollTime: number,
  pitchTime: number,
  clearance: number,
): number {
  const rollOmega = 2 / Math.max(0.0001, rollTime);
  const pitchOmega = 2 / Math.max(0.0001, pitchTime);
  const rollChange = from.roll - bank;
  const rollPush = from.rollVelocity + rollOmega * rollChange;
  const pitchChange = from.pitch - climb;
  const pitchPush = from.pitchVelocity + pitchOmega * pitchChange;
  const turnScale = ((p.turnGain * G) / Math.max(from.speed, 0.45 * p.cruiseSpeed)) * (1 - from.hover);
  let heading = from.heading;
  let x = from.x;
  let y = from.y;
  let z = from.z;
  let pitch = from.pitch;
  for (let seconds = PREDICT_STEP; seconds <= PREDICT_SECONDS + 1e-9; seconds += PREDICT_STEP) {
    const mid = seconds - PREDICT_STEP * 0.5;
    const roll = bank + (rollChange + rollPush * mid) * Math.exp(-rollOmega * mid);
    pitch = climb + (pitchChange + pitchPush * mid) * Math.exp(-pitchOmega * mid);
    heading -= turnScale * Math.tan(roll) * PREDICT_STEP;
    const level = Math.cos(pitch) * from.speed;
    x += -Math.sin(heading) * level * PREDICT_STEP;
    y += Math.sin(pitch) * from.speed * PREDICT_STEP;
    z += -Math.cos(heading) * level * PREDICT_STEP;
    if (field.distance(x, y, z) < clearance) return seconds;
  }
  // Clear all the way. But a path can end still heading for rock, such as a climb up the face of a cliff taller than
  // it can top, which only puts the rock off. Follow it on a little further, wings level and the climb eased.
  const onPitch = pitch * 0.5;
  const alongX = -Math.sin(heading) * Math.cos(onPitch);
  const alongY = Math.sin(onPitch);
  const alongZ = -Math.cos(heading) * Math.cos(onPitch);
  for (let k = 1; k <= ONWARD_CHECKS; k++) {
    const reach = from.speed * ONWARD_SECONDS * (k / ONWARD_CHECKS);
    if (field.distance(x + alongX * reach, y + alongY * reach, z + alongZ * reach) < clearance) return PUT_OFF;
  }
  return Infinity;
}

/** Advances the flight by one step of `dt` seconds. */
export function stepFlight(
  s: FlightState,
  input: Readonly<ControlInput>,
  p: VehicleProfile,
  env: FlightEnvironment,
  dt: number,
): StepEvents {
  const events: StepEvents = { grazed: false, crashed: false, respawned: false };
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

  // The vehicle's level frame: forward and right, ignoring pitch and roll.
  const forwardX = -Math.sin(s.yaw);
  const forwardZ = -Math.cos(s.yaw);
  const rightX = Math.cos(s.yaw);
  const rightZ = -Math.sin(s.yaw);
  const flown = Math.hypot(s.vx, s.vy, s.vz);

  // A vehicle that can stop behaves differently near a standstill: it turns on the spot and rises straight up.
  const hover = p.minSpeed > 0 ? 0 : 1 - smoothstep(0.15 * p.cruiseSpeed, 0.6 * p.cruiseSpeed, s.speed);

  // ----- The edge of the world: turn back toward the middle ---------------
  const fromCentreX = s.x - env.bounds.center[0];
  const fromCentreZ = s.z - env.bounds.center[1];
  const fromCentre = Math.hypot(fromCentreX, fromCentreZ);
  const edgeStart = env.bounds.radius * EDGE_START;
  let edgeBank = 0;
  s.edge = 0;
  if (fromCentre > edgeStart) {
    const over = (fromCentre - edgeStart) / (env.bounds.radius - edgeStart);
    // Full strength while the vehicle heads outward or along the edge, fading out once it is well on its way back in.
    const outward = smoothstep(-0.75, -0.25, (forwardX * fromCentreX + forwardZ * fromCentreZ) / fromCentre);
    const centreOnRight = -(fromCentreX * rightX + fromCentreZ * rightZ) / fromCentre;
    s.edge = clamp(over, 0, 1.5) * outward;
    // Past the edge this outweighs even a full turn the other way: there is no wall, but there is no way out either.
    edgeBank = (centreOnRight < 0 ? -1 : 1) * Math.min(2.2, s.edge * 1.6) * p.maxBank * RAD;
  }

  // ----- The instructor ---------------------------------------------------------
  // Two habits. It keeps a little distance from rock that is close by, with a
  // gentle lean. And it follows the path a few seconds ahead: if that path ends
  // in rock, it turns or climbs away in good time, harder the closer the rock,
  // and when every way out still meets rock it slows down too, which tightens
  // the turn. It turns the way the pilot is already turning, so it never fights
  // a choice. Rock comes before the edge of the world: while it steers round
  // rock, the turn back from the edge waits.
  let assistBank = 0;
  let assistPitch = 0;
  let brake = 0;
  s.proximity = 0;
  if (field && p.avoidRadius > 0 && p.avoidStrength > 0) {
    const maxBankNow = p.maxBank * RAD;
    const here = field.distance(s.x, s.y, s.z);
    s.proximity = clamp(1 - here / p.avoidRadius, 0, 1);

    // Near: lean away from what is close.
    let side = 0;
    let up = 0;
    for (const [seconds, weight] of NEAR_LOOKS) {
      const px = s.x + s.vx * seconds;
      const py = s.y + s.vy * seconds;
      const pz = s.z + s.vz * seconds;
      const distance = seconds === 0 ? here : field.distance(px, py, pz);
      if (distance >= p.avoidRadius) continue;
      field.normal(px, py, pz, normal);
      // The ground gets half the berth that walls get, so flying low stays possible.
      const radius = p.avoidRadius * (1 - 0.5 * Math.max(0, normal.y));
      const closeness = 1 - Math.max(distance, 0) / radius;
      if (closeness <= 0) continue;
      const strength = closeness * closeness * weight;
      side += (normal.x * rightX + normal.z * rightZ) * strength;
      up += normal.y * strength;
    }
    assistBank = clamp(side * 1.2, -1, 1) * p.avoidStrength * maxBankNow;
    assistPitch = clamp(up * 1.2, -1, 1) * p.avoidStrength * p.maxClimb * RAD;

    // Far: follow the path the vehicle would fly if the instructor let go, a few seconds ahead. If it
    // ends in rock, try the ways out (a turn either way, a climb, a climbing turn), each first gently
    // and then harder, and take the best of the gentlest effort that clears the rock. The sooner the
    // rock, the harder even the gentlest effort.
    if (flown > 5) {
      ahead.x = s.x;
      ahead.y = s.y;
      ahead.z = s.z;
      ahead.heading = Math.atan2(-s.vx, -s.vz);
      ahead.pitch = Math.asin(clamp(s.vy / flown, -1, 1));
      ahead.pitchVelocity = s.pitchVelocity;
      ahead.roll = s.roll;
      ahead.rollVelocity = s.rollVelocity;
      ahead.speed = flown;
      ahead.hover = hover;
      // Already close to rock, a path only has to keep from getting much closer.
      const clearance = Math.min(p.radius + PREDICT_MARGIN, Math.max(p.radius + 0.5, here - 3));
      const climbNow = maxClimbNow(p, env, s);
      const maxDiveNow = p.maxDive * RAD;
      const pilotSteers = Math.abs(turn) > 0.15;
      const pilotBank = turn * maxBankNow * (1 - 0.6 * hover);
      const pilotClimb = (pitchInput >= 0 ? pitchInput * climbNow : pitchInput * maxDiveNow) * (1 - hover);
      // If it let go, the pilot's bank and climb would be joined by the lean away from rock close by and the turn back from the edge.
      const letGo = timeToRock(
        field,
        p,
        ahead,
        clamp(pilotBank + assistBank + edgeBank, -maxBankNow, maxBankNow),
        clamp(pilotClimb + assistPitch, -maxDiveNow, climbNow),
        Math.abs(turn) > 0.02 || assistBank !== 0 || edgeBank !== 0 ? p.rollTime : p.rollReturnTime,
        Math.abs(pitchInput) > 0.02 || assistPitch !== 0 ? p.pitchTime : p.pitchReturnTime,
        clearance,
      );
      if (letGo === Infinity) {
        s.escape = -1;
      } else {
        // The least effort: a third of the instructor's strength when the rock is 2.6 s away, all of it at the last moment.
        const urgency = clamp(1 - (letGo - PREDICT_STEP) / PREDICT_SECONDS, 0, 1);
        const full = Math.min(1, 2 * p.avoidStrength);
        const least = full * (0.3 + 0.7 * urgency);
        // The side it prefers: the way the pilot steers, which it never turns against; else the way it already leans;
        // else whichever side of the rock ahead has more room.
        let preferred: number;
        if (pilotSteers) {
          preferred = turn > 0 ? 1 : -1;
        } else if (Math.abs(s.roll) > 0.08) {
          preferred = s.roll > 0 ? 1 : -1;
        } else {
          const reach = flown * Math.min(letGo, 1.5);
          const px = s.x - Math.sin(ahead.heading) * reach;
          const pz = s.z - Math.cos(ahead.heading) * reach;
          const probe = 45;
          const acrossX = Math.cos(ahead.heading);
          const acrossZ = -Math.sin(ahead.heading);
          const roomRight = field.distance(px + acrossX * probe, s.y, pz + acrossZ * probe);
          const roomLeft = field.distance(px - acrossX * probe, s.y, pz - acrossZ * probe);
          preferred = roomRight >= roomLeft ? 1 : -1;
        }
        let chosen = -1;
        let bank = 0;
        let climb = 0;
        let tried = 0;
        let cleared = false;
        for (const effort of EFFORTS) {
          const authority = Math.max(least, full * effort);
          if (authority <= tried + 1e-6) continue;
          tried = authority;
          let best = -Infinity;
          for (let i = 0; i < WAYS_OUT.length; i++) {
            const way = WAYS_OUT[i];
            if (pilotSteers && way.side === -preferred) continue;
            const wayBank = way.side * way.bank * maxBankNow * authority;
            const wayClimb = way.climb * climbNow * authority;
            const flownBank = wayBank !== 0 ? Math.sign(wayBank) * Math.max(Math.abs(assistBank), Math.abs(wayBank)) : assistBank;
            const time = timeToRock(
              field,
              p,
              ahead,
              clamp(pilotBank + flownBank, -maxBankNow, maxBankNow),
              clamp(pilotClimb + Math.max(assistPitch, wayClimb), -maxDiveNow, climbNow),
              p.rollTime,
              p.pitchTime,
              clearance,
            );
            let score = (time === Infinity ? 100 : time) - (way.side === -preferred ? way.otherSide : way.cost);
            if (i === s.escape) score += time === Infinity ? KEEP_WAY : KEEP_TRYING;
            if (score > best) {
              best = score;
              chosen = i;
              bank = wayBank;
              climb = wayClimb;
              cleared = time === Infinity;
            }
          }
          if (cleared) break;
        }
        s.escape = chosen;
        if (bank !== 0) assistBank = Math.sign(bank) * Math.max(Math.abs(assistBank), Math.abs(bank));
        if (climb > 0) assistPitch = Math.max(assistPitch, climb);
        edgeBank = 0;
        // Boxed in: slow down as well, gently while the rock is still a way off.
        if (!cleared) brake = Math.min(1, 0.4 + urgency);
      }
    } else {
      s.escape = -1;
    }
  } else {
    s.escape = -1;
  }

  // ----- Speed ---------------------------------------------------------------
  const commanded =
    throttle >= 0
      ? p.cruiseSpeed + (p.boostSpeed - p.cruiseSpeed) * throttle
      : p.cruiseSpeed + (p.cruiseSpeed - p.slowSpeed) * throttle;
  let speedTarget = commanded;
  let response = p.throttleResponse;
  // The instructor's brake: down to the slowest speed that still climbs fully, or a crawl for a vehicle that can stop.
  const brakeSpeed = p.minSpeed > 0 ? p.slowSpeed : 0.45 * p.cruiseSpeed;
  if (brake > 0 && speedTarget > brakeSpeed) {
    speedTarget += (brakeSpeed - speedTarget) * brake;
    response += BRAKE_RESPONSE * brake;
  }
  const alongPath = -G * Math.sin(s.pitch) * p.energy * (1 - hover);
  s.speed = clamp(s.speed + ((speedTarget - s.speed) * response + alongPath) * dt, p.minSpeed, p.maxSpeed);

  // ----- Roll, and the turn that comes from it --------------------------------
  const maxBank = p.maxBank * RAD;
  const assisted = assistBank !== 0 || edgeBank !== 0;
  const bankTarget = clamp(turn * maxBank * (1 - 0.6 * hover) + assistBank + edgeBank, -maxBank, maxBank);
  smoothDamp(s.roll, bankTarget, s.rollVelocity, Math.abs(turn) > 0.02 || assisted ? p.rollTime : p.rollReturnTime, dt);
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
  let pitchTarget = (pitchInput >= 0 ? pitchInput * climbLimit : pitchInput * maxDive) * (1 - hover) + assistPitch;
  if (s.y > env.bounds.ceiling) pitchTarget = Math.min(pitchTarget, -6 * RAD);
  pitchTarget = clamp(pitchTarget, -maxDive, maxClimb);
  smoothDamp(
    s.pitch,
    pitchTarget,
    s.pitchVelocity,
    Math.abs(pitchInput) > 0.02 || assistPitch !== 0 ? p.pitchTime : p.pitchReturnTime,
    dt,
  );
  s.pitch = damped.value;
  s.pitchVelocity = damped.velocity;

  // ----- Velocity and position ---------------------------------------------------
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
  s.x += s.vx * dt;
  s.y += s.vy * dt;
  s.z += s.vz * dt;

  // ----- Hitting rock ----------------------------------------------------------------
  if (field) {
    const distance = field.distance(s.x, s.y, s.z);
    if (distance < p.radius) {
      field.normal(s.x, s.y, s.z, normal);
      const speedNow = Math.hypot(s.vx, s.vy, s.vz);
      const into = speedNow > 0.01 ? -(s.vx * normal.x + s.vy * normal.y + s.vz * normal.z) / speedNow : 0;
      if (into > CRASH_STEEPNESS && speedNow > 12 && s.grace <= 0) {
        s.crash = CRASH_FADE;
        s.shake = 1;
        s.vx = 0;
        s.vy = 0;
        s.vz = 0;
        events.crashed = true;
        return events;
      }
      // A graze: step back out of the rock, keep the part of the motion that runs along the surface, and bounce a little.
      const out = p.radius - distance + 0.3;
      s.x += normal.x * out;
      s.y += normal.y * out;
      s.z += normal.z * out;
      if (into > 0) {
        const bounce = 1.35 * into * speedNow;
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
      events.grazed = true;
    }
  }

  // ----- Remember the path, for putting the vehicle back after a crash -------------------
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
    if (clearAhead(candidate, p, env)) {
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
  s.grace = 1.5;
}
