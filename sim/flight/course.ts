/**
 * A course of rings flown against the clock (WorldModule.courses). The gates are taken in order: the clock starts
 * at the first and stops at the last, and the time at each is kept as a split. Passing the next gate outside its
 * ring is only a miss: the clock runs on and the pilot comes round for it again. The best time of each vehicle on
 * each course is kept between visits, with its splits.
 *
 * Only arithmetic: session.ts steps it with the flight, courseView.ts draws it, and the page shows its readout.
 */
import type { CourseGate, RingCourse } from "../core/types";
import type { RunStore } from "./envelopeRun";

export const COURSE = {
  /** The top speed (m/s, the plane's) the medal times are set for: a slower vehicle is given that much more time, in proportion. */
  pace: 72,
} as const;

export type Medal = "gold" | "silver" | "bronze";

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

export function medalFor(timeMs: number, times: Record<Medal, number>): Medal | null {
  return timeMs <= times.gold ? "gold" : timeMs <= times.silver ? "silver" : timeMs <= times.bronze ? "bronze" : null;
}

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
  /** The time at each gate taken (ms), and how far behind the best run's the last was (null at the first gate, and with no best). */
  splitsMs: number[] = [];
  gapMs: number | null = null;
  best: CourseBest | null;
  /** How the run went, once finished. */
  finish: CourseFinish | null = null;
  private readonly store: RunStore | null;

  /** `topSpeed` is the vehicle's (m/s), which its medal times go by. */
  constructor(course: RingCourse, vehicle: string, topSpeed: number, store: RunStore | null = null) {
    this.course = course;
    this.vehicle = vehicle;
    this.medals = medalTimes(course, topSpeed);
    this.store = store;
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
    this.splitsMs = [];
    this.gapMs = null;
    this.finish = null;
  }

  /** One step of the flight, `dt` seconds long, in which the vehicle went in a straight line from one point to the other. */
  step(dt: number, fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): CourseEvent {
    this.since += dt;
    if (this.state === "finished") return null;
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
      const [x, y, z] = gate.position;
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
    if (this.taken === gates.length) {
      this.end();
      return "finish";
    }
    if (from >= 0) {
      this.state = "running";
      this.time = began + (1 - from) * dt;
    }
    return event;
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
