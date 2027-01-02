/**
 * Close Call, the score run: ninety seconds from the level's start, flown anywhere. While rock or ground is near, every
 * metre flown counts for up to a point, the nearer the more, times a multiplier that grows with the metres flown near
 * and is lost by leaving, scraping or crashing. The air over the same ground counts once a run: round and round is worth
 * one round. Flying through a named arch or cave gives a bonus, once a run.
 *
 * It reads where the vehicle is and how near the world's collision field says rock is, and changes nothing about the
 * flight. Only arithmetic on a fixed step, so the same flight always scores the same: session.ts steps it, and the
 * leaderboard's server takes its ceiling from here (`mostPoints`).
 */
import type { Vec3Tuple } from "../core/types";
import type { RunStore } from "./envelopeRun";
import { NEAR_ROCK, type FlightState } from "./model";
import type { VehicleProfile } from "./profile";

export const CLOSE_CALL = {
  /** How long a run lasts, seconds. */
  time: 90,
  /** Rock within this of the vehicle's hull counts as near, metres. */
  reach: 30,
  /** The multiplier goes up by one for every so many metres flown near, and no higher than `most`. */
  every: 150,
  most: 5,
  /** Rock may be out of reach for this long before the multiplier is lost, seconds: the gap from one pillar to the next. */
  linger: 0.6,
  /** So many metres may be flown over ground flown before until the multiplier is lost: enough to cross its own way in most places, and the same for a slow vehicle as for a fast one. */
  crossing: 30,
  /** What has been flown is kept by cells this wide and this high, metres. */
  cell: 20,
  band: 30,
  /** The space the cells are for, metres each way from a world's middle and up from nought: more than any world's bounds. */
  wide: 2500,
  tall: 1080,
} as const;

/** How many cells there are from one side to the other, and the longest straight way from where one is first marked until it is left, metres. */
const ACROSS = Math.ceil((2 * CLOSE_CALL.wide) / CLOSE_CALL.cell);
const THROUGH = Math.hypot(CLOSE_CALL.cell, CLOSE_CALL.cell, CLOSE_CALL.band * 1.5);

/** An arch, a cave or a gap that gives a bonus: flown through its opening, either way: an
 * upright rectangle across `heading`, `wide` to either side of `position` and `high` above and below it. Its edges lie in
 * the rock, or level with the lower wall's top where there is no roof. */
export interface Feature {
  readonly id: string;
  readonly name: string;
  readonly points: number;
  readonly position: Vec3Tuple;
  readonly heading: number;
  readonly wide: number;
  readonly high: number;
}

/** A level's score run. Its id never changes once published, as bests and boards are kept under it. */
export interface CloseCallRun {
  readonly id: string;
  readonly name: string;
  readonly features: readonly Feature[];
  /** The height of open water or of a frozen lake, in a world with any (m): flying low over it is no close call. */
  readonly water?: number;
}

/** What a run could never score more than: the top speed for the whole of it, each multiplier as soon as it can be had, and every bonus. */
export function mostPoints({ features }: CloseCallRun, { maxSpeed }: { readonly maxSpeed: number }): number {
  const { most, every, time } = CLOSE_CALL;
  // The first `every` metres are worth most - 1 less than the top rate each, the next most - 2, and so on.
  return most * maxSpeed * time - (every * most * (most - 1)) / 2 + features.reduce((sum, { points }) => sum + points, 0);
}

export const scoreKey = (run: { readonly id: string }, vehicle: string) => `fly:score:${run.id}:${vehicle}`;

/** The best score kept, or 0 for none. */
export function loadScore(text: string | null): number {
  try {
    const { score } = (JSON.parse(text ?? "null") ?? {}) as { score?: unknown };
    return Number.isInteger(score) && (score as number) > 0 ? (score as number) : 0;
  } catch {
    return 0;
  }
}

export interface ScoreResult {
  readonly vehicle: string;
  readonly score: number;
  /** The best before this run, 0 for none, and whether this one beat it. */
  readonly before: number;
  readonly record: boolean;
  /** How many bonuses it had, and the highest its multiplier got. */
  readonly features: number;
  readonly multiplier: number;
}

/** What a step did: flew through a feature (`CloseCall.through` says which), lost a multiplier above 1, or ended the run. */
export type ScoreEvent = "through" | "lost" | "over" | null;

export class CloseCall {
  readonly run: CloseCallRun;
  readonly vehicle: string;
  /** Seconds left, and points so far. */
  left: number = CLOSE_CALL.time;
  points = 0;
  /** 1 to `most`, and how far it is on its way to the next, 0 to 1. */
  multiplier = 1;
  /** Whether rock is near enough to count right now, over ground not flown before. */
  near = false;
  /** The last feature flown through, and how many have been. */
  through: Feature | null = null;
  features = 0;
  result: ScoreResult | null = null;
  private readonly done: boolean[];
  /** Whether rock is near, but over ground flown before in this run. */
  flown = false;
  /** Metres flown in all, and for each cell how many whole ones that was as rock was first near in it, 0 for never. One more band above and below. */
  private way = 1;
  private readonly cells = new Uint16Array(ACROSS * ACROSS * (CLOSE_CALL.tall / CLOSE_CALL.band + 2));
  /** Metres flown near since the multiplier was last 1, and since ground last counted the seconds out of reach of any and the metres over ground flown before. */
  private chain = 0;
  private away = 0;
  private over = 0;
  private highest = 1;
  /** The vehicle's radius, metres, and the fastest it can fly (m/s). */
  private readonly hull: number;
  private readonly fastest: number;
  private readonly store: RunStore | null;

  constructor(run: CloseCallRun, { id, radius, maxSpeed }: Pick<VehicleProfile, "id" | "radius" | "maxSpeed">, store: RunStore | null = null) {
    this.run = run;
    this.vehicle = id;
    this.hull = radius;
    this.fastest = maxSpeed;
    this.store = store;
    this.done = run.features.map(() => false);
  }

  /** How far the multiplier is on its way to the next, 0 to 1. */
  get growth(): number {
    return this.multiplier >= CLOSE_CALL.most ? 1 : this.chain / CLOSE_CALL.every - (this.multiplier - 1);
  }

  /** One step of the flight, `dt` seconds long, from a point to where the vehicle now is. `touched`: it scraped rock or hit it. */
  step(dt: number, fromX: number, fromY: number, fromZ: number, s: Pick<FlightState, "x" | "y" | "z" | "proximity" | "crash">, touched: boolean): ScoreEvent {
    if (this.result) return null;
    let event: ScoreEvent = null;
    const clear = (1 - s.proximity) * NEAR_ROCK;
    const { water } = this.run;
    // Over open water the nearest thing is the water itself, unless something stands in it.
    const overWater = water !== undefined && s.y - water <= clear + 0.5;
    // The way it really came, not what its speed says: held against the world's edge, it has speed and goes nowhere.
    const dx = s.x - fromX;
    const dy = s.y - fromY;
    const dz = s.z - fromZ;
    const flown = Math.min(Math.sqrt(dx * dx + dy * dy + dz * dz), this.fastest * dt);
    this.way += flown;
    const inReach = !touched && s.crash === 0 && !overWater && clear < CLOSE_CALL.reach + this.hull;
    this.flown = inReach && this.flownBefore(s);
    this.near = inReach && !this.flown;
    if (this.near) {
      this.points += flown * Math.min(1, 1 - (clear - this.hull) / CLOSE_CALL.reach) * this.multiplier;
      this.chain += flown;
      this.away = 0;
      this.over = 0;
    } else {
      if (this.flown) this.over += flown;
      else this.away += dt;
      if (touched || s.crash > 0 || this.away > CLOSE_CALL.linger || this.over > CLOSE_CALL.crossing) {
        if (this.multiplier > 1) event = "lost";
        this.chain = 0;
      }
    }
    this.multiplier = Math.min(CLOSE_CALL.most, 1 + Math.floor(this.chain / CLOSE_CALL.every));
    this.highest = Math.max(this.highest, this.multiplier);
    if (s.crash === 0) {
      const { features } = this.run;
      for (let i = 0; i < features.length; i++) {
        if (this.done[i] || !passes(features[i], fromX, fromY, fromZ, s.x, s.y, s.z)) continue;
        this.done[i] = true;
        this.features++;
        this.through = features[i];
        this.points += features[i].points;
        event = "through";
      }
    }
    this.left -= dt;
    // The steps do not add up to a whole number of seconds exactly.
    if (this.left > dt / 2) return event;
    this.left = 0;
    this.end();
    return "over";
  }

  /** The chain is lost though nothing was touched: caught in a searchlight. Whether there was any to lose. */
  lose(): boolean {
    const had = this.multiplier > 1;
    this.chain = 0;
    this.multiplier = 1;
    return had;
  }

  /** Whether this cell was first flown longer ago than the longest straight way through it, and so not on this pass. */
  private flownBefore({ x, y, z }: Pick<FlightState, "x" | "y" | "z">): boolean {
    const { cell, band, wide, tall } = CLOSE_CALL;
    const column = Math.floor((Math.max(-wide, Math.min(wide - 1, x)) + wide) / cell);
    const row = Math.floor((Math.max(-wide, Math.min(wide - 1, z)) + wide) / cell);
    const high = Math.max(0, Math.min(tall - 1, y)) / band + 1;
    const level = Math.floor(high);
    const at = (level * ACROSS + row) * ACROSS + column;
    const first = (this.cells[at] ||= this.way);
    // The nearer of the cells above and below counts as flown too, or a little higher over the same ground would pay again.
    this.cells[at + (high - level < 0.5 ? -1 : 1) * ACROSS * ACROSS] ||= this.way;
    return this.way - first > THROUGH;
  }

  private end(): void {
    const score = Math.floor(this.points);
    const before = loadScore(this.store?.load() ?? null);
    const record = score > before;
    if (record) this.store?.save(JSON.stringify({ score }));
    this.result = { vehicle: this.vehicle, score, before, record, features: this.features, multiplier: this.highest };
  }
}

/** Whether a straight way goes through a feature's opening, from either side. */
function passes({ position, heading, wide, high }: Feature, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  const x = position[0];
  const z = position[2];
  // How far each end is in front of the opening, along the way it faces.
  const dx = -Math.sin(heading);
  const dz = -Math.cos(heading);
  const a = (ax - x) * dx + (az - z) * dz;
  const b = (bx - x) * dx + (bz - z) * dz;
  if (a < 0 === b < 0) return false;
  const t = a / (a - b);
  const over = ay + (by - ay) * t - position[1];
  // To its right, along the opening.
  const aside = (ax + (bx - ax) * t - x) * -dz + (az + (bz - az) * t - z) * dx;
  return Math.abs(aside) <= wide && Math.abs(over) <= high;
}
