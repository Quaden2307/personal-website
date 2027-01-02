/**
 * A course of rings flown against the clock (WorldModule.courses). The gates are taken in order: the clock starts
 * at the first and stops at the last, and the time at each is kept as a split. Passing the next gate outside its
 * ring is only a miss: the clock runs on and the pilot comes round for it again. The best time of each vehicle on
 * each course is kept between visits, with its splits.
 *
 * A course may have more in the air than gates (RingCourse): gates that move, boosts, winds, skim strips and hazards. Where each
 * of them is goes by the run's clock alone, which starts at the first gate, so every pilot meets the same. Until then
 * all of it waits. None of it turns the vehicle: a boost, a wind and a strip only add to the way it makes (AirMotion).
 *
 * Only arithmetic: session.ts steps it with the flight, courseView.ts draws it, and the page shows its readout.
 */
import type { CourseEruption, CourseGate, CourseHazard, CourseIcefall, CourseMotion, CourseSkim, CourseSplash, CourseWaterspout, RingCourse, Vec3Like, Vec3Tuple } from "../core/types";
import { BATTLE, firing, inBeam, isFired, meets, noAim, takeAim, type Aim, type Clear } from "./battle";
import type { RunStore } from "./envelopeRun";
import type { AirMotion } from "./model";

export const COURSE = {
  /** The top speed (m/s, the plane's) the medal times are set for: a slower vehicle is given that much more time, in proportion. */
  pace: 72,
  /**
   * A boost: the speed it adds as a share of the vehicle's top speed, so that it is worth as much to each; how long it
   * takes to come, how long it lasts, and how long it takes to go (s). Another taken meanwhile starts it afresh.
   */
  boost: { share: 0.35, rise: 0.2, hold: 2, fade: 1.2 },
  /** Added to the time for being put back at the last gate (s), besides the time the crash itself takes. */
  penalty: 3,
  /** How much of a wind's half-width, from each side inward, it takes to come up to its full strength. */
  windEdge: 0.4,
  /** A skim strip: how fast it carries a vehicle along, as a share of that one's top speed; and how far in from its sides and its top, and from its ends, it is at its full (m). */
  skim: { share: 0.3, side: 5, end: 12 },
  /**
   * A waterspout: how wide it is, as shares of its radius, where it meets the water, above that, in its middle and where
   * it goes into the cloud; over how much of its height (m) the foot draws in; how far it leans, in its radii, and how
   * many times it sways for once round its way.
   */
  spout: { foot: 1.1, low: 0.7, middle: 1, top: 1.8, draws: 12, lean: 1.3, sways: 2 },
  /**
   * How long an eruption's column takes to go up, and to fall at the end of its time (s). All the while it stands it
   * sinks, down to `low` of its height as it falls, and its glow goes down to `dark`, a vent's at rest: by either a
   * pilot sees how long it will still stand. Its top is torn: drawn up to anywhere in the last `tear` metres of its
   * height, and felt up to where those begin, so that what is felt is always seen.
   */
  eruption: { rise: 0.35, fall: 0.5, low: 0.4, dark: 0.08, tear: 2.5 },
  /** An icefall: how long each piece of it takes from the lip to the ice below, faster and faster (s). Its front and its tail are torn, and felt, as an eruption's top is (`tear` above). */
  icefall: { fall: 2.2 },
  /** How far off an eruption, an icefall or a waterspout is heard (m). */
  heard: 650,
  /** The share of the quickest a course could be flown that is let pass all the same (`quickestTime`), for what steps and rounding may give. */
  margin: 0.98,
} as const;

export type Medal = "gold" | "silver" | "bronze";

/** For a course that gives no medals: no run is as short as this. */
export const NO_MEDALS = { gold: 0, silver: 0, bronze: 0 } as const satisfies Record<Medal, number>;

/** A finished run, as a leaderboard would take it. The splits are the times at every gate, from 0 at the first to the whole time at the last. */
export interface CourseResult {
  courseId: string;
  vehicle: string;
  timeMs: number;
  splitsMs: number[];
}

/** How a finished run went. */
export interface CourseFinish {
  result: CourseResult;
  medal: Medal | null;
  /** It is the best yet, or the first. */
  record: boolean;
  /** How far behind the best before it (ms, negative ahead of it), or null if it was the first. */
  gapMs: number | null;
  /** How many times the vehicle was put back at a gate: COURSE.penalty of the time for each. */
  setbacks: number;
}

/** The best run kept for one vehicle on one course. */
export type CourseBest = Pick<CourseResult, "timeMs" | "splitsMs">;

/**
 * What a step did: took a gate, took the last one, or passed the next one outside its ring. A step long enough to take
 * a gate and miss the one after says "gate", and `misses` has gone up as well.
 */
export type CourseEvent = "gate" | "finish" | "missed" | null;

/** Seconds as ms, to the hundredth the page shows: what is shown, compared, kept and sent on is one and the same time. */
const hundredths = (seconds: number) => Math.round(seconds * 100) * 10;

/** The longest time that wins each medal in a vehicle with this top speed (m/s), in ms. */
export function medalTimes(course: RingCourse, topSpeed: number): Record<Medal, number> {
  const generous = Math.max(1, COURSE.pace / Math.max(1, topSpeed));
  const ms = (seconds: number) => hundredths(seconds * generous);
  return { gold: ms(course.medals.gold), silver: ms(course.medals.silver), bronze: ms(course.medals.bronze) };
}

/**
 * A time (s) no run of a course can be under, which the leaderboard refuses: the shortest way through its rings, less
 * all that its boosts, winds and strips could carry the vehicle, at the most speed it ever reaches, in a dive at full throttle.
 *
 * That way is no shorter than what it makes good along the straight lines between the middles of the rings. At each
 * ring those lines turn, and being off its middle, to its rim and as far as it sways, can save only its share of the turn.
 */
export function quickestTime({ gates, boosts = [], winds = [], skims = [], crosswind = [0, 0, 0] }: RingCourse, { boostSpeed, maxSpeed }: { readonly boostSpeed: number; readonly maxSpeed: number }): number {
  let way = 0;
  let last: Vec3Tuple = [0, 0, 0];
  gates.forEach(({ position: [x, y, z], heading, radius, motion }, i) => {
    let next: Vec3Tuple = [0, 0, 0];
    if (i < gates.length - 1) {
      const to = gates[i + 1].position;
      const length = Math.hypot(to[0] - x, to[1] - y, to[2] - z);
      way += length;
      next = [(to[0] - x) / length, (to[1] - y) / length, (to[2] - z) / length];
    }
    const aside = (last[0] - next[0]) * Math.cos(heading) - (last[2] - next[2]) * Math.sin(heading);
    const up = last[1] - next[1];
    way -= radius * Math.hypot(aside, up) + (motion ? Math.hypot(aside * motion.across, up * motion.up) : 0);
    last = next;
  });
  // Each boost's speed added up over the time it lasts, and each wind blowing along the longest way through it.
  const { share, rise, hold, fade } = COURSE.boost;
  way -= boosts.length * share * boostSpeed * (hold + (fade - rise) / 2);
  for (const { size, velocity } of winds) {
    const speed = Math.hypot(...velocity);
    way -= (Math.hypot(...size) * speed) / (maxSpeed + speed);
  }
  // A strip along the longest way through its lane.
  const carry = COURSE.skim.share * boostSpeed;
  for (const { size } of skims) way -= (Math.hypot(...size) * carry) / (maxSpeed + carry);
  // A wind over the whole course can be at the vehicle's back all the way.
  return (way / (maxSpeed + Math.hypot(...crosswind))) * COURSE.margin;
}

export function medalFor(timeMs: number, times: Record<Medal, number>): Medal | null {
  return timeMs <= times.gold ? "gold" : timeMs <= times.silver ? "silver" : timeMs <= times.bronze ? "bronze" : null;
}

/** What the browser keeps the best run of a vehicle on a course under. */
export const bestKey = (course: { readonly id: string }, vehicle: string) => `fly:course:${course.id}:${vehicle}`;

/** The best run a store holds for a course, or null if it holds none, or none that fits the course as it is now. */
export function loadBest(course: RingCourse, store: RunStore | null): CourseBest | null {
  try {
    const kept = JSON.parse(store?.load() ?? "null") as { timeMs?: unknown; splitsMs?: unknown } | null;
    if (!kept || !Array.isArray(kept.splitsMs) || kept.splitsMs.length !== course.gates.length) return null;
    const splitsMs: number[] = [];
    for (const split of kept.splitsMs as unknown[]) {
      // As `step` makes them: from 0 at the first gate, each later than the one before, in whole hundredths of a second.
      if (typeof split !== "number" || !Number.isInteger(split / 10)) return null;
      if (splitsMs.length === 0 ? split !== 0 : split <= splitsMs[splitsMs.length - 1]) return null;
      splitsMs.push(split);
    }
    const timeMs = splitsMs[splitsMs.length - 1];
    return timeMs > 0 && kept.timeMs === timeMs ? { timeMs, splitsMs } : null;
  } catch {
    // Nothing kept, or nothing that can be read: there is no best yet.
    return null;
  }
}

/**
 * A store that also keeps what it is given in `visit`, which lasts as long as the page, for when the browser's storage
 * fails: what is flown, and the best it has read. Of the two runs it holds then, it gives the faster.
 */
export function courseStore(course: RingCourse, kept: RunStore, visit: Map<string, string>): RunStore {
  return {
    load: () => {
      const stored = loadBest(course, kept);
      const ours = loadBest(course, { load: () => visit.get(course.id) ?? null, save: () => {} });
      const best = JSON.stringify(stored && ours ? (ours.timeMs < stored.timeMs ? ours : stored) : (stored ?? ours));
      visit.set(course.id, best);
      return best;
    },
    save: (text) => {
      visit.set(course.id, text);
      kept.save(text);
    },
  };
}

/** Where along the path (0 to 1) it crosses the gate's plane the way the gate is flown, or -1 if it does not. */
function crossing(gate: CourseGate, ax: number, az: number, bx: number, bz: number): number {
  const x = gate.position[0];
  const z = gate.position[2];
  const forwardX = -Math.sin(gate.heading);
  const forwardZ = -Math.cos(gate.heading);
  const before = (ax - x) * forwardX + (az - z) * forwardZ;
  const after = (bx - x) * forwardX + (bz - z) * forwardZ;
  return before < 0 && after >= 0 ? before / (before - after) : -1;
}

const ease = (share: number) => {
  const t = Math.min(1, Math.max(0, share));
  return t * t * (3 - 2 * t);
};

/** Where something that may move is at `time` on the course's clock (s). Writes into `out` and returns it. */
export function placeAt<T extends Vec3Like>(thing: { readonly position: Vec3Tuple; readonly heading: number; readonly motion?: CourseMotion & { readonly along?: number } }, time: number, out: T): T {
  const { position, motion, heading } = thing;
  out.x = position[0];
  out.y = position[1];
  out.z = position[2];
  if (motion) {
    const turn = 2 * Math.PI * (time / motion.period + motion.phase);
    const aside = motion.across * Math.sin(turn);
    const ahead = (motion.along ?? 0) * Math.cos(turn);
    out.x += Math.cos(heading) * aside - Math.sin(heading) * ahead;
    out.y += motion.up * Math.cos(turn);
    out.z -= Math.sin(heading) * aside + Math.cos(heading) * ahead;
  }
  return out;
}

/** How an eruption stands at a moment. */
export interface Eruption {
  stage: "quiet" | "warning" | "standing";
  /** How much of its height the column stands at, 0 to 1. */
  high: number;
  /** How brightly the vent glows, 0 to 1: it grows all the way from one eruption to the next, slowly and then fast, and goes down all the way through an eruption, so that how long there is left can be seen. */
  glow: number;
  /** Seconds until the next stage. */
  left: number;
}

/** How an eruption stands at `time` on the course's clock (s). Writes into `out` and returns it. */
export function eruptionAt({ cycle }: Pick<CourseEruption, "cycle">, time: number, out: Eruption): Eruption {
  const { period, phase, warning, standing } = cycle;
  const { rise, fall, low, dark } = COURSE.eruption;
  const turn = time / period + phase;
  const since = (turn - Math.floor(turn)) * period;
  const warns = period - standing - warning;
  const stands = period - standing;
  out.high = 0;
  if (since < warns) {
    out.stage = "quiet";
    out.left = warns - since;
    out.glow = dark + ((0.35 - dark) * since) / warns;
  } else if (since < stands) {
    out.stage = "warning";
    out.left = stands - since;
    out.glow = 0.35 + (0.65 * (since - warns)) / warning;
  } else {
    out.stage = "standing";
    out.left = period - since;
    const yet = out.left / standing;
    out.high = ease((since - stands) / rise) * ease(out.left / fall) * (low + (1 - low) * yet);
    out.glow = dark + (1 - dark) * yet;
  }
  return out;
}

/** How an icefall stands at a moment: as an eruption as to its stages and its glow (which is that of the cracks over it), and from where to where it is falling. */
export interface Icefall extends Eruption {
  /** How far up its height its front and its tail are, 1 at the lip to 0 on the ice. Both 1 while nothing falls. */
  front: number;
  tail: number;
}

/** How an icefall stands at `time` on the course's clock (s). Writes into `out` and returns it. */
export function icefallAt(icefall: CourseIcefall, time: number, out: Icefall): Icefall {
  eruptionAt(icefall, time, out);
  const { fall } = COURSE.icefall;
  const since = out.stage === "standing" ? icefall.cycle.standing - out.left : 0;
  const late = Math.max(0, since - (icefall.cycle.standing - fall));
  out.front = Math.max(0, 1 - (since / fall) ** 2);
  out.tail = 1 - (late / fall) ** 2;
  return out;
}

/** What goes up, or comes down, and stands for a while: an eruption, the water a shell throws up, an icefall. */
type Column = CourseEruption | CourseSplash | CourseIcefall;

/** What of an eruption or an icefall stands over its foot at `time` on the course's clock: from how high to how high (m). Nothing, if the second is not above the first. */
function standsOver(hazard: Column, time: number): void {
  const { tear } = COURSE.eruption;
  if (hazard.kind !== "icefall") {
    band.low = 0;
    band.high = hazard.height * eruptionAt(hazard, time, erupting).high - tear;
    return;
  }
  const { front, tail } = icefallAt(hazard, time, erupting);
  band.low = front > 0 ? hazard.height * front + tear : 0;
  band.high = hazard.height * tail - tear;
}

/** How far a place is from the column of an eruption or an icefall at `time` on the course's clock, upright and flat at its ends, as it stands then (0 inside it); or if none stands, from the mouth or the lip it comes out of. */
function offColumn(hazard: Column, time: number, x: number, y: number, z: number): number {
  const [footX, footY, footZ] = hazard.position;
  standsOver(hazard, time);
  const high = footY + Math.max(0, band.high);
  const low = Math.min(high, footY + band.low);
  return Math.hypot(Math.max(0, Math.hypot(x - footX, z - footZ) - hazard.radius), y - Math.min(Math.max(y, low), high));
}

/** The same for a hit. What of an icefall is too short yet, or still, to be anything between its torn ends is no nearer than a good way off, the further the more it lacks, so that it can be searched. */
function offSolid(hazard: Column, time: number, x: number, y: number, z: number): number {
  const off = offColumn(hazard, time, x, y, z);
  return hazard.kind === "icefall" ? off + 20 * Math.max(0, band.low - band.high) : off;
}

/**
 * Whether a vehicle that goes in a straight line from one point to the other between two times on the course's clock
 * comes nearer than `near` to the column of an eruption or an icefall. Only the part of the way counts on which the column stands, and at
 * each moment of that the column as high as it is then.
 */
function strikes(hazard: Column, near: number, before: number, after: number, fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): boolean {
  const { position, cycle } = hazard;
  const wayX = toX - fromX;
  const wayY = toY - fromY;
  const wayZ = toZ - fromZ;
  // It is never nearer than it is on the map: for nearly every vent at nearly every step that settles it.
  const level = wayX * wayX + wayZ * wayZ;
  const at = level > 0 ? Math.min(1, Math.max(0, ((position[0] - fromX) * wayX + (position[2] - fromZ) * wayZ) / level)) : 0;
  if (Math.hypot(fromX + wayX * at - position[0], fromZ + wayZ * at - position[2]) >= hazard.radius + near) return false;
  const long = after - before;
  for (let turn = Math.floor(before / cycle.period + cycle.phase); turn <= Math.floor(after / cycle.period + cycle.phase); turn++) {
    const ends = (turn + 1 - cycle.phase) * cycle.period;
    const begins = Math.max(before, ends - cycle.standing);
    const pieces = Math.ceil((Math.min(after, ends) - begins) * 120);
    for (let i = 0; i < pieces; i++) {
      // In so short a time the column's top goes as good as straight, so the two come together and then part: what is nearest lies between any two looks on the side of the nearer.
      let low = begins + i / 120;
      let high = Math.min(low + 1 / 120, after, ends);
      for (let k = 0; k < 18; k++) {
        const third = (high - low) / 3;
        const early = (low + third - before) / long;
        const late = (high - third - before) / long;
        const offEarly = offSolid(hazard, low + third, fromX + wayX * early, fromY + wayY * early, fromZ + wayZ * early);
        const offLate = offSolid(hazard, high - third, fromX + wayX * late, fromY + wayY * late, fromZ + wayZ * late);
        if (Math.min(offEarly, offLate) < near) return true;
        if (offEarly < offLate) high -= third;
        else low += third;
      }
    }
  }
  return false;
}

/** A waterspout at a height over the water: where its middle is on the map, and how wide it is from there to its side (m). */
export interface SpoutAt {
  x: number;
  z: number;
  radius: number;
}

/** How a waterspout stands `y` metres over its foot at `time` on the course's clock (s). It is drawn by this and felt by this. Writes into `out` and returns it. */
export function spoutAt(spout: CourseWaterspout, y: number, time: number, out: SpoutAt): SpoutAt {
  const { radius, height, motion } = spout;
  const { foot, low, middle, top, draws, lean, sways } = COURSE.spout;
  const share = y / height;
  const { x, z } = placeAt(spout, time, spoutFoot);
  const sway = 2 * Math.PI * (sways * (time / motion.period + motion.phase) - 0.8 * share);
  const off = radius * lean * ease(share / 0.45);
  out.x = x + off * Math.cos(sway);
  out.z = z + off * Math.sin(sway);
  out.radius = radius * (low + (foot - low) * ease(1 - y / draws) + (middle - low) * ease(share / 0.4) + (top - middle) * ease((share - 0.5) / 0.5));
  return out;
}

/** The longest piece of a step a waterspout is taken to go straight in (s). */
const SPOUT_PIECE = 1 / 60;

/** Whether a vehicle that goes in a straight line from one point to the other between two times on the course's clock comes nearer than `near` to a waterspout's side, at the height it is at. */
function inSpout(spout: CourseWaterspout, near: number, before: number, after: number, fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): boolean {
  const { position, radius, motion, height } = spout;
  const wayX = toX - fromX;
  const wayY = toY - fromY;
  const wayZ = toZ - fromZ;
  // It is never further from its middle than this: for nearly every step that settles it.
  const level = wayX * wayX + wayZ * wayZ;
  const at = level > 0 ? Math.min(1, Math.max(0, ((position[0] - fromX) * wayX + (position[2] - fromZ) * wayZ) / level)) : 0;
  const reach = Math.max(motion.across, motion.along) + radius * (COURSE.spout.top + COURSE.spout.lean);
  if (Math.hypot(fromX + wayX * at - position[0], fromZ + wayZ * at - position[2]) >= reach + near) return false;
  const pieces = Math.max(1, Math.ceil((after - before) / SPOUT_PIECE));
  spoutAt(spout, Math.min(height, fromY - position[1]), before, standing);
  /** The vehicle from its middle: where it was, and below how that changed. */
  let dx = fromX - standing.x;
  let dz = fromZ - standing.z;
  for (let i = 1; i <= pieces; i++) {
    const share = i / pieces;
    const y = fromY + wayY * share - position[1];
    spoutAt(spout, Math.min(height, y), before + (after - before) * share, standing);
    const goX = fromX + wayX * share - standing.x - dx;
    const goZ = fromZ + wayZ * share - standing.z - dz;
    const long = goX * goX + goZ * goZ;
    const nearest = long > 0 ? Math.min(1, Math.max(0, -(dx * goX + dz * goZ) / long)) : 0;
    if (y - near <= height && Math.hypot(dx + goX * nearest, dz + goZ * nearest) < standing.radius + near) return true;
    dx += goX;
    dz += goZ;
  }
  return false;
}

/** How much of a boost is left `since` seconds after it was taken, 0 to 1. */
function surgeAt(since: number): number {
  const { rise, hold, fade } = COURSE.boost;
  return since < rise ? ease(since / rise) : 1 - ease((since - hold) / fade);
}

/** A wind's strength `off` metres to one side of its middle, of its `whole` width: 1 in the middle, 0 from its side on. */
const inward = (off: number, whole: number) => ease((1 - Math.abs(off) / (whole / 2)) / COURSE.windEdge);

/** How the air moves at a point (m/s), all the winds there together. Writes into `out`. */
function windAt({ winds, crosswind }: RingCourse, x: number, y: number, z: number, out: Vec3Like): void {
  out.x = crosswind ? crosswind[0] : 0;
  out.y = crosswind ? crosswind[1] : 0;
  out.z = crosswind ? crosswind[2] : 0;
  if (!winds) return;
  for (const { position, heading, size, velocity } of winds) {
    const dx = x - position[0];
    const dz = z - position[2];
    const share =
      inward(dx * Math.cos(heading) - dz * Math.sin(heading), size[0]) *
      inward(y - position[1], size[1]) *
      inward(dx * Math.sin(heading) + dz * Math.cos(heading), size[2]);
    out.x += velocity[0] * share;
    out.y += velocity[1] * share;
    out.z += velocity[2] * share;
  }
}

/** Carried along by the first of the strips a point is in the lane of, if any, and by that one only: added to `out` (m/s). */
function skimAt(skims: readonly CourseSkim[] | undefined, topSpeed: number, x: number, y: number, z: number, out: Vec3Like): void {
  if (!skims) return;
  const { share, side, end } = COURSE.skim;
  for (const { position, heading, size } of skims) {
    const dx = x - position[0];
    const dz = z - position[2];
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    const across = size[0] / 2 - Math.abs(dx * cos - dz * sin);
    const along = size[2] / 2 - Math.abs(dx * sin + dz * cos);
    const over = y - position[1];
    if (across <= 0 || along <= 0 || over < 0 || over >= size[1]) continue;
    const speed = share * topSpeed * ease(across / side) * ease(along / end) * ease((size[1] - over) / side);
    out.x -= sin * speed;
    out.z -= cos * speed;
    return;
  }
}

/** What is heard of a battle (sim/audio/sound.ts): shells bursting, a ship's guns and the horn before them, water thrown up, a fighter coming down and its guns. */
export type Report = "flak" | "gun" | "klaxon" | "splash" | "dive" | "rounds";
type Timed = Extract<CourseHazard, { readonly cycle: unknown }>;
/** Whether something on a cycle was `early` seconds from its danger at a moment after `before` and no later than `after`. */
const begins = ({ cycle }: Timed, early: number, before: number, after: number) => firing(cycle, before) + early < 0 !== firing(cycle, after) + early < 0 && firing(cycle, after) + early >= 0;

/** Scratch, so that a step allocates nothing. */
const spot = { x: 0, y: 0, z: 0 };
const spotBefore = { x: 0, y: 0, z: 0 };
const spoutFoot = { x: 0, y: 0, z: 0 };
const standing: SpoutAt = { x: 0, z: 0, radius: 0 };
const erupting: Icefall = { stage: "quiet", high: 0, glow: 0, left: 0, front: 1, tail: 1 };
const band = { low: 0, high: 0 };

export class CourseRun {
  readonly course: RingCourse;
  readonly vehicle: string;
  readonly medals: Record<Medal, number>;
  /** "ready" until the first gate, "running" on the clock, "finished" after the last. */
  state: "ready" | "running" | "finished" = "ready";
  /** How many gates have been taken, which is also the place in the list of the next one. */
  taken = 0;
  /** Seconds on the clock, and seconds since the last gate was taken (or since the start). */
  time = 0;
  since = 0;
  misses = 0;
  /**
   * The clock everything in the air goes by: seconds flown since the first gate, 0 before it. Unlike `time` it takes no
   * penalties, and runs on after the finish.
   */
  clock = 0;
  /** What the clock was as the last step began. */
  protected clockBefore = 0;
  /** What each fighter there is has aimed at, in the order of the hazards, and the clock as the vehicle was last put back. */
  readonly aims: (Aim | null)[];
  private putBack = -Infinity;
  /** How many times the vehicle has been caught in a searchlight, and the clock as it last was. */
  lit = 0;
  /** Whether it lies crashed, as whoever steps the run says before each step: no light finds it then. */
  down = false;
  private litAt = -Infinity;
  private readonly clear: Clear | null;
  /** Which of the course's boosts have been taken, and how many: each is there once a run. */
  readonly boosted: boolean[];
  boosts = 0;
  /** How many times the vehicle has been put back at a gate. */
  setbacks = 0;
  /** Seconds since the last boost was taken. */
  private surging = Infinity;
  private readonly topSpeed: number;
  /** The vehicle's radius (m), for what can be hit. */
  reach: number;
  private readonly airOut: AirMotion = { surge: 0, x: 0, y: 0, z: 0 };
  /** The time at each gate taken (ms), and how far behind the best run's the last was (null at the first gate, and with no best). */
  splitsMs: number[] = [];
  gapMs: number | null = null;
  best: CourseBest | null;
  /** How the run went, once finished. */
  finish: CourseFinish | null = null;
  private readonly store: RunStore | null;

  /** `topSpeed` is the vehicle's (m/s), which its medal times and its boosts go by, and `reach` its radius (m), for hazards. `clear` tells what rock a fighter would have to come through. */
  constructor(course: RingCourse, vehicle: string, topSpeed: number, store: RunStore | null = null, reach = 0, clear: Clear | null = null) {
    this.course = course;
    this.vehicle = vehicle;
    this.medals = medalTimes(course, topSpeed);
    this.store = store;
    this.topSpeed = topSpeed;
    this.reach = reach;
    this.boosted = (course.boosts ?? []).map(() => false);
    this.aims = (course.hazards ?? []).map(({ kind }) => (kind === "fighter" ? noAim() : null));
    this.clear = clear;
    this.best = loadBest(course, store);
  }

  /** Takes up a faster run kept since the best was last read, as by the same visitor in another tab. */
  private refreshBest(): void {
    const kept = loadBest(this.course, this.store);
    if (kept && (!this.best || kept.timeMs < this.best.timeMs)) this.best = kept;
  }

  /** Back to before the first gate, with the clock cleared. */
  restart(): void {
    this.refreshBest();
    this.state = "ready";
    this.taken = 0;
    this.time = 0;
    this.since = 0;
    this.misses = 0;
    this.clock = 0;
    this.clockBefore = 0;
    this.spare(-Infinity);
    this.lit = 0;
    this.boosted.fill(false);
    this.boosts = 0;
    this.setbacks = 0;
    this.surging = Infinity;
    this.splitsMs = [];
    this.gapMs = null;
    this.finish = null;
  }

  /** One step of the flight, `dt` seconds long, in which the vehicle went in a straight line from one point to the other. */
  step(dt: number, fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): CourseEvent {
    this.since += dt;
    this.surging += dt;
    this.clockBefore = this.clock;
    if (this.state === "finished") {
      this.clock += dt;
      return null;
    }
    const { gates } = this.course;
    const began = this.time;
    /** Where along the step the clock was running from: its beginning, or where it crossed the first gate. */
    let from = this.state === "running" ? 0 : -1;
    let along = 0;
    let event: CourseEvent = null;
    // A step can be long enough to take more than one gate.
    while (this.taken < gates.length) {
      const gate = gates[this.taken];
      const at = crossing(gate, fromX, fromZ, toX, toZ);
      if (at < along) break;
      const { x, y, z } = placeAt(gate, from < 0 ? 0 : this.clock + (at - from) * dt, spot);
      const away = Math.hypot(fromX + (toX - fromX) * at - x, fromY + (toY - fromY) * at - y, fromZ + (toZ - fromZ) * at - z);
      if (away > gate.radius) {
        this.misses++;
        event ??= "missed";
        break;
      }
      along = at;
      if (from < 0) from = at;
      // The clock is read where the gate's plane was crossed, not at the end of the step.
      const splitMs = hundredths(began + (at - from) * dt);
      this.splitsMs.push(splitMs);
      // The last is measured against the best there is by now, as the finish is.
      if (this.taken === gates.length - 1) this.refreshBest();
      this.gapMs = this.best && this.taken > 0 ? splitMs - this.best.splitsMs[this.taken] : null;
      this.taken++;
      this.since = (1 - at) * dt;
      event = "gate";
    }
    if (from >= 0) {
      this.takeBoosts(dt, from, fromX, fromY, fromZ, toX, toY, toZ);
      this.clock += (1 - from) * dt;
    }
    if (this.taken === gates.length) {
      this.end();
      return "finish";
    }
    if (from >= 0) {
      this.state = "running";
      this.time = began + (1 - from) * dt;
      this.underFire(fromX, fromY, fromZ, toX, toY, toZ);
    }
    return event;
  }

  /** The vehicle was put back: nothing is aimed at it any more, and nothing catches it or takes aim for a while from this moment of the clock on. */
  spare(from = this.clock): void {
    this.putBack = from;
    this.litAt = from;
    for (const aim of this.aims) if (aim) aim.at = -1;
  }

  /** What the battle did in the step just made: a fighter took aim, or a searchlight caught the vehicle, which costs time. */
  protected underFire(fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): void {
    const { hazards } = this.course;
    if (!hazards) return;
    for (let i = 0; i < hazards.length; i++) {
      const hazard = hazards[i];
      const aim = this.aims[i];
      if (hazard.kind === "fighter" && aim) {
        spotBefore.x = fromX;
        spotBefore.y = fromY;
        spotBefore.z = fromZ;
        spot.x = toX;
        spot.y = toY;
        spot.z = toZ;
        takeAim(hazard, this.clockBefore, this.clock, spotBefore, spot, this.putBack, this.clear, aim);
      } else if (hazard.kind === "searchlight" && !this.down && this.clock - this.litAt > BATTLE.light.again) {
        spot.x = toX;
        spot.y = toY;
        spot.z = toZ;
        if (!inBeam(hazard, this.clock, spot)) continue;
        this.litAt = this.clock;
        this.lit++;
        this.time += BATTLE.light.cost;
      }
    }
  }

  /** Takes the boosts flown through since the clock started, `from` (0 to 1) along a step. */
  private takeBoosts(dt: number, from: number, fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): void {
    const boosts = this.course.boosts;
    if (!boosts) return;
    for (let i = 0; i < boosts.length; i++) {
      if (this.boosted[i]) continue;
      const at = crossing(boosts[i], fromX, fromZ, toX, toZ);
      if (at < from) continue;
      const { x, y, z } = placeAt(boosts[i], this.clock + (at - from) * dt, spot);
      if (Math.hypot(fromX + (toX - fromX) * at - x, fromY + (toY - fromY) * at - y, fromZ + (toZ - fromZ) * at - z) > boosts[i].radius) continue;
      this.boosted[i] = true;
      this.boosts++;
      this.surging = Math.min(this.surging, (1 - at) * dt);
    }
  }

  /** What the course does to the vehicle's way through the world at a point, now. The same object every time. */
  air(x: number, y: number, z: number): AirMotion {
    const out = this.airOut;
    windAt(this.course, x, y, z, out);
    skimAt(this.course.skims, this.topSpeed, x, y, z, out);
    out.surge = COURSE.boost.share * this.topSpeed * surgeAt(this.surging);
    return out;
  }

  /**
   * The hazard the vehicle touched in the step just taken (`step`), in which it went in a straight line from one point
   * to the other, or null. The hazard moved meanwhile, so what counts is how near the two were at one moment.
   */
  hit(fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): CourseHazard | null {
    return this.state === "finished" ? null : this.struckBetween(this.clockBefore, this.clock, this.reach, fromX, fromY, fromZ, toX, toY, toZ);
  }

  /** The hazard something `reach` wide touches that goes in a straight line from one point to the other between two moments of the clock, or null. */
  protected struckBetween(before: number, after: number, reach: number, fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): CourseHazard | null {
    const hazards = this.course.hazards;
    if (!hazards) return null;
    for (let i = 0; i < hazards.length; i++) {
      const hazard = hazards[i];
      if (hazard.kind === "searchlight") continue;
      if (isFired(hazard)) {
        if (meets(hazard, this.aims[i], reach, before, after, fromX, fromY, fromZ, toX, toY, toZ)) return hazard;
        continue;
      }
      if (hazard.kind === "eruption" || hazard.kind === "splash" || hazard.kind === "icefall") {
        if (strikes(hazard, reach, before, after, fromX, fromY, fromZ, toX, toY, toZ)) return hazard;
        continue;
      }
      if (hazard.kind === "waterspout") {
        if (inSpout(hazard, reach, before, after, fromX, fromY, fromZ, toX, toY, toZ)) return hazard;
        continue;
      }
      const was = placeAt(hazard, before, spotBefore);
      const now = placeAt(hazard, after, spot);
      // The vehicle from the hazard: where it was, and how that changed.
      const x = fromX - was.x;
      const y = fromY - was.y;
      const z = fromZ - was.z;
      const wayX = toX - now.x - x;
      const wayY = toY - now.y - y;
      const wayZ = toZ - now.z - z;
      const length = wayX * wayX + wayY * wayY + wayZ * wayZ;
      const at = length > 0 ? Math.min(1, Math.max(0, -(x * wayX + y * wayY + z * wayZ) / length)) : 0;
      if (Math.hypot(x + wayX * at, y + wayY * at, z + wayZ * at) < hazard.radius + reach) return hazard;
    }
    return null;
  }

  /** How loud ice is heard to crack at a place in the step just made, 0 to 1: as the warning of an icefall begins, and at no other time. */
  cracks(at: Vec3Like): number {
    let most = 0;
    if (this.course.hazards && this.state === "running")
      for (const hazard of this.course.hazards) {
        if (hazard.kind !== "icefall") continue;
        if (eruptionAt(hazard, this.clockBefore, erupting).stage !== "quiet" || eruptionAt(hazard, this.clock, erupting).stage !== "warning") continue;
        most = Math.max(most, 1 - offColumn(hazard, this.clock, at.x, at.y, at.z) / COURSE.heard);
      }
    return most * most;
  }

  /** What of a battle is heard at a place to have begun in the step just made, each with how loud it is there, 0 to 1. */
  reports(at: Vec3Like, play: (name: Report, loud: number) => void): void {
    const { hazards } = this.course;
    if (!hazards || this.state !== "running") return;
    for (let i = 0; i < hazards.length; i++) {
      const hazard = hazards[i];
      const aim = this.aims[i];
      if (aim) {
        if (aim.at > this.clockBefore && aim.at <= this.clock) play("dive", 1);
        // By its own aim: the round of the clock goes on without it after that.
        else if (aim.at >= 0 && hazard.kind === "fighter" && aim.at + hazard.cycle.warning > this.clockBefore && aim.at + hazard.cycle.warning <= this.clock) play("rounds", 1);
        continue;
      }
      if (hazard.kind !== "flak" && hazard.kind !== "broadside" && hazard.kind !== "splash") continue;
      const near = Math.max(0, 1 - Math.hypot(at.x - hazard.position[0], at.y - hazard.position[1], at.z - hazard.position[2]) / COURSE.heard);
      if (near === 0) continue;
      if (hazard.kind === "broadside" && begins(hazard, hazard.cycle.warning, this.clockBefore, this.clock)) play("klaxon", near);
      if (begins(hazard, 0, this.clockBefore, this.clock)) play(hazard.kind === "broadside" ? "gun" : hazard.kind, near * near);
    }
  }

  /** The fighter whose fire is still to come or is coming, by its place among the hazards, the soonest first; -1 for none. */
  get attacker(): number {
    let first = -1;
    let soonest = Infinity;
    for (let i = 0; i < this.aims.length; i++) {
      const aim = this.aims[i];
      const hazard = this.course.hazards![i];
      if (!aim || aim.at < 0 || hazard.kind !== "fighter") continue;
      const left = aim.at + hazard.cycle.warning + hazard.cycle.standing - this.clock;
      if (left <= 0 || left >= soonest) continue;
      first = i;
      soonest = left;
    }
    return first;
  }

  /** How loud it rumbles at a place now, 0 to 1. A waterspout roars all the while, the louder the nearer. The ground by a vent: not at all by a vent at rest, more and more through its warning, all of it beside one that has just gone up, and less and less as that one dies down; ice cracking and falling the same. */
  rumble(at: Vec3Like): number {
    let most = 0;
    if (this.course.hazards && this.state === "running")
      for (const hazard of this.course.hazards) {
        if (hazard.kind === "waterspout") {
          const { x, z, radius } = spoutAt(hazard, Math.min(hazard.height, Math.max(0, at.y - hazard.position[1])), this.clock, standing);
          const near = Math.max(0, 1 - Math.max(0, Math.hypot(at.x - x, at.z - z) - radius) / COURSE.heard);
          most = Math.max(most, near ** 4);
        }
        if (hazard.kind !== "eruption" && hazard.kind !== "icefall") continue;
        const { stage, glow } = eruptionAt(hazard, this.clock, erupting);
        if (stage === "quiet") continue;
        const near = Math.max(0, 1 - offColumn(hazard, this.clock, at.x, at.y, at.z) / COURSE.heard);
        most = Math.max(most, near * near * glow * (stage === "warning" ? 0.6 : 1));
      }
    return most;
  }

  /**
   * After a crash, in the step (`dt`) that puts the vehicle back: on a course with hazards, the last gate taken, where
   * it goes on from, with the penalty on the clock. Null if it must begin again.
   */
  setBack(dt: number): CourseGate | null {
    if (!this.course.hazards?.length || this.state !== "running") return null;
    this.since += dt;
    this.clock += dt;
    this.time += dt + COURSE.penalty;
    this.setbacks++;
    this.spare();
    // What was left of a boost is lost, and the ring it came from stays taken.
    this.surging = Infinity;
    return this.course.gates[this.taken - 1];
  }

  private end(): void {
    const { course, vehicle, splitsMs, gapMs } = this;
    const timeMs = splitsMs[splitsMs.length - 1];
    this.state = "finished";
    this.time = timeMs / 1000;
    const record = gapMs === null || gapMs < 0;
    this.finish = {
      result: { courseId: course.id, vehicle, timeMs, splitsMs },
      medal: medalFor(timeMs, this.medals),
      record,
      gapMs,
      setbacks: this.setbacks,
    };
    if (record) this.best = { timeMs, splitsMs };
    // Kept whether or not it is new: a best that storage would not take before may go in now.
    try {
      this.store?.save(JSON.stringify(this.best));
    } catch {
      // Storage that is full or shut keeps nothing: the best lasts for this visit only.
    }
  }
}

/** How long a place to be put back at is to be safe with the controls let go, the steps it is looked at in (s), and the room there is to be besides the vehicle's own (m). */
const CALM = { time: 3, step: 0.1, room: 2 } as const;

/** What is fired at whoever flies free, or a score run (WorldModule.battle): hazards on a clock of their own, with no course to them. */
export class Skirmish extends CourseRun {
  constructor(hazards: readonly CourseHazard[], clear: Clear) {
    super({ kind: "rings", id: "", name: "", description: "", difficulty: 3, start: { position: [0, 0, 0], heading: 0 }, gates: [], medals: NO_MEDALS, hazards }, "", 0, null, 0, clear);
    this.state = "running";
  }

  override restart(): void {
    super.restart();
    this.state = "running";
  }

  /** Whether whoever goes straight on from a place from now is hit by nothing for a while. No fighter counts: none is aimed at who was just put back. */
  calm({ x, y, z, yaw }: { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number }, speed: number, reach: number): boolean {
    for (const aim of this.aims) if (aim) aim.at = -1;
    const dx = -Math.sin(yaw) * speed * CALM.step;
    const dz = -Math.cos(yaw) * speed * CALM.step;
    for (let i = 0; i * CALM.step < CALM.time; i++) {
      const at = this.clock + i * CALM.step;
      if (this.struckBetween(at, at + CALM.step, reach + CALM.room, x + dx * i, y, z + dz * i, x + dx * (i + 1), y, z + dz * (i + 1))) return false;
    }
    return true;
  }

  override step(dt: number, fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): null {
    this.clockBefore = this.clock;
    this.clock += dt;
    this.underFire(fromX, fromY, fromZ, toX, toY, toZ);
    return null;
  }
}
