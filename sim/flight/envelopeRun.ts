/**
 * The red envelope run, the game played in the air: big red envelopes hang among the peaks (the world says where,
 * WorldModule.airEnvelopes), and flying through one catches it. Catching the first starts the clock, and every
 * catch adds a little time to it. The run is over when the clock runs out or the last envelope is caught, and the
 * most caught in one run (and the quickest clean sweep) is kept between visits. A little after a run ends the
 * envelopes all hang there again, for another go.
 *
 * Only arithmetic: session.ts steps it with the flight, envelopeRunView.ts draws it, and the page shows its readout.
 */

export const ENVELOPE_RUN = {
  /** Seconds on the clock when the first envelope is caught, and seconds each later one adds, for the plane. */
  first: 45,
  each: 8,
  /** The clock never holds more than this, seconds. */
  most: 90,
  /** A vehicle whose top speed is below this (m/s, the plane's) is given that much more time, in proportion. */
  pace: 72,
  /** How near the vehicle's path must pass an envelope's middle to catch it, metres. */
  reach: 20,
  /** Seconds after a run ends before the envelopes hang there again. */
  rest: 7,
  /** The share of the envelopes a run must catch for a bronze and for a silver medal; all of them is gold. */
  bronze: 0.4,
  silver: 0.7,
} as const;

/** Where the best run is kept between visits: the browser's storage, or anything else that holds a string. */
export interface RunStore {
  load(): string | null;
  save(text: string): void;
}

/** How a run went: how many were caught, how long it took (s), whether that was all of them, and whether it is the best yet. */
export interface RunResult {
  found: number;
  time: number;
  all: boolean;
  record: boolean;
  medal: "gold" | "silver" | "bronze" | null;
}

/** What a step did: caught an envelope, caught the last one, or let the clock run out. */
export type RunEvent = "caught" | "all" | "timeUp" | null;

export type RunSpot = readonly [x: number, y: number, z: number];

export class EnvelopeRun {
  readonly spots: readonly RunSpot[];
  /** "waiting" for the first catch, "running" on the clock, or "over" for a few seconds after a run. */
  state: "waiting" | "running" | "over" = "waiting";
  /** For each envelope, the run's time when it was caught (s), or -1 while it still hangs there. */
  readonly caughtAt: number[];
  found = 0;
  /** Seconds left on the clock, and seconds since the run began. */
  left = 0;
  time = 0;
  /** The best run on record: the most caught, and of runs with as many, the quickest. */
  best: { found: number; time: number } | null = null;
  /** How the last run went, until the next begins. */
  result: RunResult | null = null;
  /** Counts the runs begun, so that the page can tell one result from the next. */
  runs = 0;
  private rest = 0;
  private readonly store: RunStore | null;

  constructor(spots: readonly RunSpot[], store: RunStore | null = null) {
    this.spots = spots;
    this.store = store;
    this.caughtAt = spots.map(() => -1);
    try {
      const kept = JSON.parse(store?.load() ?? "null") as { found?: unknown; time?: unknown } | null;
      if (kept && typeof kept.found === "number" && typeof kept.time === "number" && kept.found > 0) {
        this.best = { found: Math.min(spots.length, Math.floor(kept.found)), time: kept.time };
      }
    } catch {
      // Nothing kept, or nothing that can be read: there is no best yet.
    }
  }

  /**
   * One step of the flight, `dt` seconds long, in which the vehicle went in a straight line from one point to the
   * other. `topSpeed` is the vehicle's (m/s): a slower one is given more time.
   */
  step(dt: number, fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number, topSpeed: number): RunEvent {
    if (this.state === "over") {
      this.rest -= dt;
      if (this.rest <= 0) this.hangAgain();
      return null;
    }
    const generous = Math.max(1, ENVELOPE_RUN.pace / Math.max(1, topSpeed));
    let event: RunEvent = null;
    for (let i = 0; i < this.spots.length; i++) {
      if (this.caughtAt[i] >= 0) continue;
      const [x, y, z] = this.spots[i];
      if (awayFromPath(x, y, z, fromX, fromY, fromZ, toX, toY, toZ) > ENVELOPE_RUN.reach) continue;
      if (this.state === "waiting") {
        this.state = "running";
        this.runs++;
        this.result = null;
        this.time = 0;
        this.left = ENVELOPE_RUN.first * generous;
      } else {
        this.left = Math.min(ENVELOPE_RUN.most * generous, this.left + ENVELOPE_RUN.each * generous);
      }
      this.caughtAt[i] = this.time;
      this.found++;
      event = "caught";
    }
    if (this.state !== "running") return event;
    if (this.found === this.spots.length) {
      this.end();
      return "all";
    }
    this.time += dt;
    this.left -= dt;
    if (this.left <= 0) {
      this.left = 0;
      this.end();
      return "timeUp";
    }
    return event;
  }

  /** Gives the run up without a result, as when the visit starts again: the envelopes all hang there once more. */
  abandon(): void {
    this.result = null;
    this.hangAgain();
  }

  /** The envelope still hanging that is nearest (x, y, z), or -1 if none is. */
  nearest(x: number, y: number, z: number): number {
    let best = -1;
    let least = Infinity;
    for (let i = 0; i < this.spots.length; i++) {
      if (this.caughtAt[i] >= 0) continue;
      const [sx, sy, sz] = this.spots[i];
      const away = (sx - x) ** 2 + (sy - y) ** 2 + (sz - z) ** 2;
      if (away < least) {
        least = away;
        best = i;
      }
    }
    return best;
  }

  private end(): void {
    const all = this.found === this.spots.length;
    const best = this.best;
    const record = !best || this.found > best.found || (this.found === best.found && all && this.time < best.time);
    if (record) {
      this.best = { found: this.found, time: this.time };
      try {
        this.store?.save(JSON.stringify(this.best));
      } catch {
        // Storage that is full or shut keeps nothing: the best lasts for this visit only.
      }
    }
    const share = this.found / this.spots.length;
    const medal = all ? "gold" : share >= ENVELOPE_RUN.silver ? "silver" : share >= ENVELOPE_RUN.bronze ? "bronze" : null;
    this.result = { found: this.found, time: this.time, all, record, medal };
    this.state = "over";
    this.rest = ENVELOPE_RUN.rest;
  }

  private hangAgain(): void {
    this.state = "waiting";
    this.caughtAt.fill(-1);
    this.found = 0;
    this.left = 0;
    this.time = 0;
    this.rest = 0;
  }
}

/** How far the point (x, y, z) is from the straight path from one point to another, metres. */
export function awayFromPath(x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const length = dx * dx + dy * dy + dz * dz;
  const t = length > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / length)) : 0;
  const ex = x - ax - dx * t;
  const ey = y - ay - dy * t;
  const ez = z - az - dz * t;
  // Not Math.hypot, which makes garbage: this runs 120 times a second for every envelope and relic.
  return Math.sqrt(ex * ex + ey * ey + ez * ez);
}
