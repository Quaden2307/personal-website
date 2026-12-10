import { floorAt, PEOPLE, PLAZA } from "./gate";
import type { PigeonView } from "./gateLife";

/**
 * The family's youngest, at the back of the plaza with their mother and elder sibling (gate.ts, PEOPLE: "Stay close,
 * it's a long way up."), who cannot stand still for long where there are pigeons, as no small child can: every so
 * often they crouch, run straight at the biggest bunch of the pigeons pecking about the paving near them, and the
 * pigeons go up all together (gateLife.ts) a couple of metres before the child gets there. The child pulls up, hops
 * up and down, and turns round after the flock with their head tipped back to watch it wheel overhead; then walks
 * back to their mother, who has turned her head to keep an eye on them all the while (gateScene.ts). The pigeons
 * come down somewhere else, not right by the child, but often near enough to be chased again.
 *
 * They run only at pigeons within a dozen metres of their mother, and only where the way there is open: across the
 * plaza's paving, round nobody and nothing that stands on it (gate.ts, floorAt), well clear of the visitors' way
 * round (gateVisitors.ts) and of the sweeper (gateSweeper.ts), and never with the walker in the way. A walker who
 * comes up to them is looked at while they are at home, and stepped round at any time; one who steps into their way
 * stops the chase.
 *
 * Unlike the visitors and the sweeper, what they do follows the pigeons, which go where they are chased, so it cannot
 * follow the clock alone; but a jump of the clock (as a still at a set time makes) brings them home to wait there some
 * seconds before their first chase, so that a still shows them at home.
 *
 * They are drawn with the gate's people, as the same cone, ball and dots (gateScene.ts). Everything is in the gate's
 * frame (see gate.ts), heights in world metres.
 */

/** How big they are drawn (1 is a grown-up, as the gate's people are sized), and the colour of their body (linear RGB): a lilac coat, worn by nobody else here. */
const SIZE = 0.55;
const COLOUR = [0.6, 0.4, 0.9] as const;

/** Where the family stands: the child belongs to the grown-up standing nearest this, within a metre of it (gate.ts, PEOPLE). */
const FAMILY = { x: 11, z: PLAZA.north + 43 } as const;
/** The grown-up's place in PEOPLE, or -1 if nobody stands there. */
const PARENT = (() => {
  let found = -1;
  let nearest = 1;
  PEOPLE.forEach((person, i) => {
    const off = Math.hypot(person.x - FAMILY.x, person.z - FAMILY.z);
    if (person.size > 0.8 && person.sits === undefined && off < nearest) {
      nearest = off;
      found = i;
    }
  });
  return found;
})();
const PARENT_AT = PARENT >= 0 ? PEOPLE[PARENT] : { x: FAMILY.x, z: FAMILY.z, facing: 0.2 };
/** Home: at the grown-up's left hand and a little ahead of them, facing the way they face. A heading h faces (-sin h, -cos h), its left (-cos h, sin h). */
const HOME_FACING = PARENT_AT.facing;
const HOME = {
  x: PARENT_AT.x - 0.95 * Math.cos(HOME_FACING) - 0.15 * Math.sin(HOME_FACING),
  z: PARENT_AT.z + 0.95 * Math.sin(HOME_FACING) - 0.15 * Math.cos(HOME_FACING),
} as const;

/** How far from home they will run for pigeons, metres, and how near pigeons must not be (they would be up already). */
const REACH = 12;
const NEAREST = 2.4;
/** How long they wait at home between chases, seconds (the first, and up to the second more by chance); after a reset, before their first. */
const WAIT = [13, 17] as const;
const FIRST_WAIT = [9, 5] as const;
/** How soon they look again for pigeons in reach when there were none, or the way to them was not open, seconds. */
const LOOK_AGAIN = 2;
/** Crouching to go, seconds; how far down they squash and forward they lean meanwhile (share, radians); how fast they turn to the pigeons (radians a second). */
const READY = { time: 0.42, squash: 0.1, lean: 0.14, turn: 7 } as const;
/** Running: top speed (m/s), how quickly they get up to it and how hard they pull up (m/s²), and how far short of their pigeon they pull up at the latest (m). */
const RUN = { speed: 2.4, gather: 5, brake: 4.2, short: 0.8 } as const;
/** Walking home: speed (m/s), how quickly they get up to it (m/s²), and how fast they turn to the way (radians a second). */
const WALK = { speed: 1.0, gather: 2.2, turn: 4 } as const;
/**
 * Watching the flock: how long, seconds (the first, and up to the second more by chance); the hops they give at
 * first, how many, how long each takes (s) and how high (m); how fast their body turns round after the flock
 * (radians a second), how far their head leads it, and how far back it tips to see it overhead (radians).
 */
const WATCH = { least: 3.4, more: 1.6, hops: 3, hop: 0.36, height: 0.1, turn: 2.4, lead: 0.9, up: 0.6 } as const;
/** Where their eyes are above their feet, metres (the figure's head at their size). */
const EYES = 1.0 * SIZE;
/** How out of breath they are after a run (1), and how long that takes to go, seconds: they breathe harder meanwhile. */
const PUFF_TIME = 5;
/** Home again: how fast they turn back to the way the family faces (radians a second). */
const HOME_TURN = 2.2;
/** Their steps, metres; how high they bob and how far they rock from foot to foot (radians); and how far they lean into a run and lean back pulling up. */
const STEP = { run: 0.4, walk: 0.24 } as const;
const BOB = { run: 0.05, walk: 0.025 } as const;
const WADDLE = { run: 0.05, walk: 0.075 } as const;
const LEAN = { run: 0.16, brake: -0.1 } as const;

/**
 * The walker: the child keeps this far off, stepping aside over the first of these times (s) and back over the
 * second, and never more than MOST_DODGE from where they would be; they do not set off with the walker this near
 * their way, and pull up for a walker this near ahead (metres).
 */
const ROOM = 0.8;
const DODGE_TIME = 0.3;
const RETURN_TIME = 1.3;
const MOST_DODGE = 1.3;
const WAY_ROOM = 2;
const AHEAD_ROOM = 1.3;
/** How far their way keeps from the sweeper and from the middle of the visitors' way round, metres. */
const SWEEPER_ROOM = 1.6;
const ROUND_ROOM = 1.8;
/** Their way is tried this often along it, metres, and this far to either side of its middle: their own half-width at the feet, and a little. */
const PROBE = { step: 0.3, side: 0.22 } as const;
/** Whether a place is off the visitors' way is kept on a grid of cells this many metres across. */
const ROUND_CELL = 0.5;

/** The sunlight over where they go is read on a grid this many metres apart (gateScene.ts reads it). */
const SUN_STEP = 2;
const SUN_FROM = { x: HOME.x - REACH - 1, z: HOME.z - REACH - 1 } as const;
const SUN_COLUMNS = Math.ceil((2 * REACH + 2) / SUN_STEP) + 1;
const SUN_ROWS = SUN_COLUMNS;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const wrap = (angle: number) => angle - Math.PI * 2 * Math.floor((angle + Math.PI) / (Math.PI * 2));
/** `from` turned toward `to` the shorter way round, by no more than `most` radians. */
const turned = (from: number, to: number, most: number) => {
  const by = wrap(to - from);
  return from + clamp(by, -most, most);
};
/** The heading that faces along (dx, dz). */
const headingOf = (dx: number, dz: number) => Math.atan2(-dx, -dz);
/** Whether (x, z) is open paving on the plaza's own level, where nothing and nobody stands (as the pigeons have it). */
const onPlaza = (x: number, z: number) => {
  const floor = floorAt(x, z);
  return floor !== null && Math.abs(floor - PLAZA.y) < 1e-6;
};

type Phase = "home" | "ready" | "run" | "watch" | "back";

/** The family's youngest, laid out as the visitors are (gateVisitors.ts), for gateScene.ts to draw them with the people. */
export class GateChaser {
  readonly count = 1;
  readonly size = Float32Array.of(SIZE);
  readonly colour: readonly (readonly [number, number, number])[] = [COLOUR];
  readonly x = new Float32Array(1).fill(HOME.x);
  readonly y = new Float32Array(1).fill(PLAZA.y);
  readonly z = new Float32Array(1).fill(HOME.z);
  readonly facing = new Float32Array(1).fill(HOME_FACING);
  readonly walking = new Float32Array(1);
  readonly speed = new Float32Array(1);
  readonly bob = new Float32Array(1);
  readonly roll = new Float32Array(1);
  readonly lean = new Float32Array(1);
  readonly squash = new Float32Array(1);
  readonly nod = new Float32Array(1);
  readonly look = new Float32Array(1);
  readonly heed = new Float32Array(1).fill(1);
  readonly bounce = new Float32Array(1).fill(1);
  readonly breath = new Float32Array(1).fill(1);
  readonly sunlit = new Float32Array(1).fill(1);
  /** The grown-up they belong to, as their place in PEOPLE (-1 if nobody stands there): gateScene.ts turns their head after the child. */
  readonly parent = PARENT;

  private phase: Phase = "home";
  /** When this part of the chase began, and when the wait at home or the watching ends (the sim's clock). */
  private since = 0;
  private until = 0;
  /** Where the chase has them, before they step aside for the walker; which way their body faces; the way they run; how fast they go (m/s); how far they have gone this time, for their steps. */
  private atX = HOME.x;
  private atZ = HOME.z;
  private heading = HOME_FACING;
  private wayX = 0;
  private wayZ = -1;
  private going = 0;
  private walked = 0;
  /** The pigeon they run at, and where they run to: where it stands, until it goes up. */
  private target: PigeonView | null = null;
  private aimX = 0;
  private aimZ = 0;
  private stopping = false;
  private puff = 0;
  private seed = 1;
  private asideX = 0;
  private asideZ = 0;
  private clock: number | null = null;
  private sunlight: Float32Array | null = null;
  private readonly offRoundCells = new Map<number, boolean>();
  private readonly passer = { x: HOME.x, z: HOME.z, speed: 0 };

  /** `offRound(x, z, margin)`: whether (x, z) lies more than `margin` metres from the middle of the visitors' way (gateVisitors.ts). */
  constructor(private readonly offRound: (x: number, z: number, margin: number) => boolean) {}

  /** Points over where they go, at the height of their middle: where to read the sunlight (gateScene.ts). */
  sunPoints(): { x: number; y: number; z: number }[] {
    const points: { x: number; y: number; z: number }[] = [];
    for (let row = 0; row < SUN_ROWS; row++) for (let column = 0; column < SUN_COLUMNS; column++) points.push({ x: SUN_FROM.x + column * SUN_STEP, y: PLAZA.y + 0.7 * SIZE, z: SUN_FROM.z + row * SUN_STEP });
    return points;
  }

  /** The sunlight at each of `sunPoints`, 0 to 1. */
  light(values: Float32Array): void {
    this.sunlight = values;
  }

  /** Where they are and how fast they go, for the pigeons (gateLife.ts): a pigeon lets them come only so near, the nearer the slower they come. */
  passing(): { x: number; z: number; speed: number } {
    this.passer.x = this.x[0];
    this.passer.z = this.z[0];
    this.passer.speed = this.going;
    return this.passer;
  }

  /** Whether they are away from their mother's side just now, for her to watch them (gateScene.ts). */
  away(): boolean {
    return Math.hypot(this.x[0] - HOME.x, this.z[0] - HOME.z) > 0.6;
  }

  /** A number from 0 up to 1, the next of a sequence that starts again from the clock at a reset (no Math.random: a still at a set time is the same every time). */
  private chance(): number {
    this.seed = (this.seed * 48271) % 2147483647;
    return this.seed / 2147483647;
  }

  /** Home, to wait there before the first chase: on the first frame, and whenever the clock jumps. */
  private reset(time: number): void {
    this.phase = "home";
    this.atX = HOME.x;
    this.atZ = HOME.z;
    this.heading = HOME_FACING;
    this.going = 0;
    this.walked = 0;
    this.target = null;
    this.stopping = false;
    this.puff = 0;
    this.asideX = this.asideZ = 0;
    this.seed = 1 + (Math.floor(Math.abs(time) * 977) % 2147483646);
    this.since = time;
    this.until = time + FIRST_WAIT[0] + this.chance() * FIRST_WAIT[1];
    this.clock = null;
  }

  /** Whether (x, z) lies clear of the visitors' way, read from (and kept on) a grid of small cells. */
  private clearOfRound(x: number, z: number): boolean {
    const column = Math.round(x / ROUND_CELL);
    const row = Math.round(z / ROUND_CELL);
    const key = column * 4096 + row;
    let clear = this.offRoundCells.get(key);
    if (clear === undefined) {
      clear = this.offRound(column * ROUND_CELL, row * ROUND_CELL, ROUND_ROOM + ROUND_CELL * 0.71);
      this.offRoundCells.set(key, clear);
    }
    return clear;
  }

  /** Whether the child may stand at (x, z), their width about them across `(acrossX, acrossZ)`, with the sweeper and the walker where they are. */
  private open(x: number, z: number, acrossX: number, acrossZ: number, sweeper: { x: number; z: number } | null, walker: { x: number; z: number } | null, walkerRoom: number): boolean {
    for (const side of [-1, 0, 1]) if (!onPlaza(x + acrossX * PROBE.side * side, z + acrossZ * PROBE.side * side)) return false;
    if (!this.clearOfRound(x, z)) return false;
    if (sweeper && Math.hypot(x - sweeper.x, z - sweeper.z) < SWEEPER_ROOM) return false;
    return !walker || Math.hypot(x - walker.x, z - walker.z) >= walkerRoom;
  }

  /** Whether the way from (fromX, fromZ) to where they would pull up short of (toX, toZ) is open all along. */
  private openWay(fromX: number, fromZ: number, toX: number, toZ: number, sweeper: { x: number; z: number } | null, walker: { x: number; z: number } | null): boolean {
    const length = Math.hypot(toX - fromX, toZ - fromZ);
    if (length < 1e-3) return false;
    const ux = (toX - fromX) / length;
    const uz = (toZ - fromZ) / length;
    for (let along = PROBE.step; along <= length - RUN.short + PROBE.step; along += PROBE.step) {
      if (!this.open(fromX + ux * along, fromZ + uz * along, -uz, ux, sweeper, walker, WAY_ROOM)) return false;
    }
    return true;
  }

  /** The pigeon to run at: one on the ground within reach of home, where most stand together, the nearer the better, with the way to it open; or null. */
  private choose(pigeons: readonly PigeonView[], sweeper: { x: number; z: number } | null, walker: { x: number; z: number } | null): PigeonView | null {
    const ranked: { pigeon: PigeonView; score: number }[] = [];
    for (const pigeon of pigeons) {
      if (pigeon.phase !== "ground" || pigeon.startled !== null) continue;
      const off = Math.hypot(pigeon.x - HOME.x, pigeon.z - HOME.z);
      if (off > REACH || off < NEAREST) continue;
      let together = 0;
      for (const other of pigeons) if (other.phase === "ground" && Math.hypot(other.x - pigeon.x, other.z - pigeon.z) < 2.5) together++;
      ranked.push({ pigeon, score: together - 0.3 * off });
    }
    ranked.sort((a, b) => b.score - a.score);
    for (let k = 0; k < Math.min(4, ranked.length); k++) {
      const { pigeon } = ranked[k];
      if (this.openWay(this.atX, this.atZ, pigeon.x, pigeon.z, sweeper, walker)) return pigeon;
    }
    return null;
  }

  /**
   * Moves them on to the sim's clock `time`, seconds. `walker` is the walker's feet in the gate's frame, or null;
   * `pigeons` the pigeons as the last frame left them (gateLife.ts); `sweeper` where the sweeper is; and `joining`
   * whether they are joining in with the walker's emote just now (gateScene.ts), which keeps them where they are.
   */
  update(time: number, walker: { x: number; z: number } | null, pigeons: readonly PigeonView[], sweeper: { x: number; z: number } | null, joining: boolean): void {
    if (this.clock === null || time < this.clock || time - this.clock > 0.5) this.reset(time);
    const dt = this.clock === null ? 0 : time - this.clock;
    this.clock = time;
    this.puff = Math.max(0, this.puff - dt / PUFF_TIME);

    // What the head turns to on the ground (null: looking about), how far it tips back, and the hops and crouch.
    let lookX = 0;
    let lookZ = 0;
    let looking = false;
    let lead = 0;
    let up = 0;
    let hop = 0;
    let squash = 0;
    let lean = 0;
    let heed = 0;
    let bounce = 0;

    if (this.phase === "home") {
      heed = 1;
      bounce = 1;
      this.heading = turned(this.heading, HOME_FACING, HOME_TURN * dt);
      // Eyes on the nearest pigeon on the ground in reach, if there is one.
      let nearest = REACH + 3;
      for (const pigeon of pigeons) {
        if (pigeon.phase !== "ground") continue;
        const off = Math.hypot(pigeon.x - this.atX, pigeon.z - this.atZ);
        if (off < nearest) {
          nearest = off;
          lookX = pigeon.x;
          lookZ = pigeon.z;
          looking = true;
        }
      }
      if (time >= this.until && !joining) {
        const pigeon = this.choose(pigeons, sweeper, walker);
        if (pigeon) {
          this.target = pigeon;
          this.aimX = pigeon.x;
          this.aimZ = pigeon.z;
          this.phase = "ready";
          this.since = time;
          this.stopping = false;
        } else {
          this.until = time + LOOK_AGAIN;
        }
      }
    }

    if (this.phase === "ready") {
      // A crouch, turned to the pigeon; then off.
      const target = this.target;
      const flown = !target || target.phase !== "ground" || target.startled !== null;
      if (!flown) {
        this.aimX = target.x;
        this.aimZ = target.z;
      }
      this.heading = turned(this.heading, headingOf(this.aimX - this.atX, this.aimZ - this.atZ), READY.turn * dt);
      const into = (time - this.since) / READY.time;
      squash = READY.squash * smooth(0, 0.7, into);
      lean = READY.lean * smooth(0, 0.7, into);
      lookX = this.aimX;
      lookZ = this.aimZ;
      looking = true;
      if (joining || (walker && Math.hypot(walker.x - this.atX, walker.z - this.atZ) < WAY_ROOM)) {
        // Somebody has come up to them: not now.
        this.phase = "home";
        this.until = time + LOOK_AGAIN;
      } else if (flown) {
        // Something else has put them up first: watched from here.
        this.startWatching(time);
      } else if (into >= 1) {
        const off = Math.hypot(this.aimX - this.atX, this.aimZ - this.atZ) || 1;
        this.wayX = (this.aimX - this.atX) / off;
        this.wayZ = (this.aimZ - this.atZ) / off;
        this.phase = "run";
        this.since = time;
        this.going = 0;
        this.walked = 0;
      }
    } else if (this.phase === "run") {
      const target = this.target;
      const flown = !target || target.phase !== "ground" || target.startled !== null;
      if (!flown) {
        this.aimX = target.x;
        this.aimZ = target.z;
      }
      const dx = this.aimX - this.atX;
      const dz = this.aimZ - this.atZ;
      const off = Math.hypot(dx, dz);
      if (!this.stopping && off > 0.3) {
        this.wayX = dx / off;
        this.wayZ = dz / off;
      }
      // Pulling up: once the pigeons have gone up, short of where they stood, for the walker stepping into the way,
      // or where the way is no longer open (the pigeon has walked behind something).
      const stopIn = (this.going * this.going) / (2 * RUN.brake);
      const ahead = Math.max(0.35, stopIn);
      if (
        !this.stopping &&
        (flown || off - RUN.short <= stopIn || joining || !this.open(this.atX + this.wayX * ahead, this.atZ + this.wayZ * ahead, -this.wayZ, this.wayX, sweeper, walker, AHEAD_ROOM))
      ) {
        this.stopping = true;
      }
      this.going = this.stopping ? Math.max(0, this.going - RUN.brake * dt) : Math.min(RUN.speed, this.going + RUN.gather * dt);
      this.atX += this.wayX * this.going * dt;
      this.atZ += this.wayZ * this.going * dt;
      this.walked += this.going * dt;
      this.heading = turned(this.heading, headingOf(this.wayX, this.wayZ), READY.turn * dt);
      lean = this.stopping ? LEAN.brake * smooth(0.2, 1.2, this.going) : LEAN.run * smooth(0, RUN.speed, this.going);
      lookX = this.aimX;
      lookZ = this.aimZ;
      looking = true;
      if (this.stopping && this.going <= 0) this.startWatching(time);
    } else if (this.phase === "watch") {
      // The middle of the flock in the air near them, if it is up: turned round after it, head tipped back.
      let n = 0;
      let sumX = 0;
      let sumY = 0;
      let sumZ = 0;
      for (const pigeon of pigeons) {
        if (pigeon.phase === "ground" || Math.hypot(pigeon.x - this.atX, pigeon.z - this.atZ) > 30) continue;
        n++;
        sumX += pigeon.x;
        sumY += pigeon.y;
        sumZ += pigeon.z;
      }
      if (n > 0) {
        const dx = sumX / n - this.atX;
        const dz = sumZ / n - this.atZ;
        const across = Math.hypot(dx, dz);
        if (across > 0.5) {
          const toward = headingOf(dx, dz);
          this.heading = turned(this.heading, toward, WATCH.turn * dt);
          lead = clamp(wrap(toward - this.heading), -WATCH.lead, WATCH.lead);
        }
        up = clamp(Math.atan2(sumY / n - (PLAZA.y + EYES), Math.max(across, 0.5)), 0, WATCH.up);
        // A few hops for joy as they go up.
        const into = (time - this.since) / WATCH.hop;
        const k = Math.floor(into);
        if (k < WATCH.hops) {
          const f = into - k;
          hop = WATCH.height * 4 * f * (1 - f);
          squash = 0.08 * (1 - smooth(0, 0.18, f)) + 0.08 * smooth(0.82, 1, f) * (k < WATCH.hops - 1 ? 1 : 0);
        }
      } else {
        lookX = this.aimX;
        lookZ = this.aimZ;
        looking = true;
      }
      if (time >= this.until) {
        this.phase = "back";
        this.since = time;
        this.going = 0;
        this.walked = 0;
      }
    } else if (this.phase === "back") {
      heed = 0.6;
      const dx = HOME.x - this.atX;
      const dz = HOME.z - this.atZ;
      const off = Math.hypot(dx, dz);
      if (off < 0.02) {
        this.atX = HOME.x;
        this.atZ = HOME.z;
        this.going = 0;
        this.phase = "home";
        this.since = time;
        this.until = time + WAIT[0] + this.chance() * WAIT[1];
      } else {
        const toward = headingOf(dx, dz);
        this.heading = turned(this.heading, toward, WALK.turn * dt);
        // Walking once turned to the way; slowing to stop at home; waiting while the walker or the sweeper is in the way.
        const facingWay = Math.max(0, Math.cos(wrap(toward - this.heading)));
        const ahead = 0.5;
        const blocked =
          (walker !== null && Math.hypot(this.atX + (dx / off) * ahead - walker.x, this.atZ + (dz / off) * ahead - walker.z) < AHEAD_ROOM) ||
          (sweeper !== null && Math.hypot(this.atX + (dx / off) * ahead - sweeper.x, this.atZ + (dz / off) * ahead - sweeper.z) < SWEEPER_ROOM * 0.75);
        const top = blocked ? 0 : Math.min(WALK.speed, Math.sqrt(2 * WALK.gather * off)) * facingWay;
        this.going = this.going < top ? Math.min(top, this.going + WALK.gather * dt) : Math.max(top, this.going - 2 * WALK.gather * dt);
        const step = Math.min(off, this.going * dt);
        this.atX += (dx / off) * step;
        this.atZ += (dz / off) * step;
        this.walked += step;
      }
    }

    // Out of the walker's way: aside from them as far as keeps them ROOM off, and back once they have gone.
    if (dt > 0) {
      let wantX = 0;
      let wantZ = 0;
      let ease = RETURN_TIME;
      if (walker) {
        const dx = this.atX + this.asideX - walker.x;
        const dz = this.atZ + this.asideZ - walker.z;
        const apart = Math.hypot(dx, dz);
        if (apart < ROOM) {
          const away = apart > 1e-3 ? 1 / apart : 0;
          wantX = this.asideX + (apart > 1e-3 ? dx * away : 1) * (ROOM - apart);
          wantZ = this.asideZ + dz * away * (ROOM - apart);
          ease = DODGE_TIME;
        } else if (Math.hypot(this.atX - walker.x, this.atZ - walker.z) < ROOM + 0.1) {
          // Going back now would bring them into the walker: they stay aside.
          wantX = this.asideX;
          wantZ = this.asideZ;
        }
      }
      const most = Math.hypot(wantX, wantZ);
      if (most > MOST_DODGE) {
        wantX *= MOST_DODGE / most;
        wantZ *= MOST_DODGE / most;
      }
      // Never aside onto something that stands there, or off the paving.
      if (!onPlaza(this.atX + wantX, this.atZ + wantZ)) {
        wantX = this.asideX;
        wantZ = this.asideZ;
      }
      const k = 1 - Math.exp(-dt / ease);
      this.asideX += (wantX - this.asideX) * k;
      this.asideZ += (wantZ - this.asideZ) * k;
    }
    const x = this.atX + this.asideX;
    const z = this.atZ + this.asideZ;
    this.x[0] = x;
    this.z[0] = z;
    this.facing[0] = this.heading;

    // Their body: a run's quick steps leaning into it, a walk's rocking ones, hops for joy; breathing hard after a run.
    const moving = this.phase === "run" || this.phase === "back" ? smooth(0, 0.3, this.going) : 0;
    const level = this.phase === "run" ? "run" : "walk";
    const stride = Math.PI * (this.walked / STEP[level]);
    this.bob[0] = BOB[level] * Math.abs(Math.sin(stride)) * moving + hop;
    this.roll[0] = WADDLE[level] * Math.sin(stride) * moving;
    this.lean[0] = lean;
    this.squash[0] = squash;
    this.walking[0] = moving;
    this.speed[0] = this.going;
    this.heed[0] = heed;
    this.bounce[0] = bounce;
    this.breath[0] = 1 + 1.6 * this.puff;
    // The head: turned to what they look at (from the way the body faces), else leading the body round after the
    // flock, else looking about a little; tipped back to see the flock overhead, or down a little at the pigeons.
    const about = 0.35 * Math.sin(time * 0.6 + 1.1) + 0.15 * Math.sin(time * 1.7);
    this.look[0] = looking ? clamp(wrap(headingOf(lookX - x, lookZ - z) - this.heading), -1.2, 1.2) : this.phase === "watch" ? lead : about;
    this.nod[0] = up > 0 ? -up : looking ? 0.12 : 0;
    if (this.sunlight) {
      const u = clamp((x - SUN_FROM.x) / SUN_STEP, 0, SUN_COLUMNS - 1.001);
      const v = clamp((z - SUN_FROM.z) / SUN_STEP, 0, SUN_ROWS - 1.001);
      const c = Math.floor(u);
      const r = Math.floor(v);
      const at00 = this.sunlight[r * SUN_COLUMNS + c];
      const at10 = this.sunlight[r * SUN_COLUMNS + c + 1];
      const at01 = this.sunlight[(r + 1) * SUN_COLUMNS + c];
      const at11 = this.sunlight[(r + 1) * SUN_COLUMNS + c + 1];
      this.sunlit[0] = mix(mix(at00, at10, u - c), mix(at01, at11, u - c), v - r);
    }
  }

  /** Pulled up: watching the flock go up and wheel, for a while. */
  private startWatching(time: number): void {
    this.phase = "watch";
    this.since = time;
    this.until = time + WATCH.least + this.chance() * WATCH.more;
    this.going = 0;
    this.puff = Math.max(this.puff, 1);
  }
}
