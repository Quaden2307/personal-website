/**
 * The walker's pet, as pets follow their player about in Roblox games: Caden's own cat, a seal bicolour ragdoll (the
 * cat on the site's home page, components/Cat.tsx), who pads after the walker wherever they go.
 *
 * The cat goes the way the walker went. Each time the walker has gone a few centimetres, the spot under their feet is
 * marked (`Way`), and the cat follows the marks a little way behind them, so it never goes where the walker could not:
 * through a wall, off the edge of the plaza or through someone standing about. Where it can see further along the
 * marks in a straight line over clear ground it cuts across, so that it does not trace every wiggle and turn of the
 * walker's, and a walker who turns round and walks back past it does not have it run off to where they turned first.
 * It runs to catch up, faster the further behind it has fallen; where the walker stepped up onto something, or down
 * off it, higher than a cat steps (a pavilion's base, a lantern, a table), it jumps. Left more than PET.snap behind, or
 * with the walker put somewhere else, it is put beside them again, as a Roblox pet is.
 *
 * When the walker stops, the cat stops a little behind them, turns to them and sits; left a while, it lies down. A
 * paper plane that comes down on the floor near it, where it can run straight to it over clear ground, it goes after,
 * as the home page's cat goes after its ball of yarn: it runs up to it, crouches with its rump wiggling, pounces on it
 * and bats at it, and then comes back to the walker. Sitting or lying, it can be petted (`pet`), and purrs.
 *
 * Plain arithmetic, so the checks run it without a browser (tools/sim-verify/flight-check.mjs): it imports nothing at
 * run time. The cat is drawn by sim/walk/cat.ts, and sim/walk/session.ts walks it.
 */
import type { WalkToPlane } from "../core/types";

type Ground = WalkToPlane["floor"];

/** How the cat follows. Lengths in metres, speeds in m/s, times in seconds. */
export const PET = {
  /** How far behind the walker the cat keeps along the way they went, while they are going, and where it settles once they stop. */
  follow: 1.4,
  rest: 0.95,
  /** The walker counts as going when faster than this. */
  going: 0.3,
  /**
   * Its speed: the walker's own, and this much more for each metre it is behind where it should be, up to `run`; with
   * the walker stopped, no slower than `least`, so that it walks up to where it settles and stops rather than creeping.
   */
  gain: 2.6,
  run: 12,
  least: 0.8,
  /** How quickly it gathers speed and loses it (m/s²). */
  accel: 20,
  brake: 24,
  /** Turning to face the way it goes: the time scale of the turn, and the fastest it gets (rad/s). */
  turnEase: 0.07,
  turnMost: 11,
  /** Further than this from the walker in a straight line, it is put beside them again. */
  snap: 25,
  /** The most the ground may rise or fall in one step for it to walk on: more is jumped. */
  step: 0.2,
  /** Standing still this long it sits, and sitting this long it lies down. */
  sitAfter: 0.45,
  loafAfter: 14,
  /** The clear ground it needs either side of its middle, on the straight lines it cuts across by. */
  radius: 0.13,
  /** It keeps at least this far from the middle of the walker's feet, stepping aside as they come by. */
  clear: 0.45,
  /**
   * A mark of the walker's way this near the cat (m), but at least `joinAlong` further along the way than the cat has
   * got, is where the walker came back past it: it joins the way there.
   */
  join: 0.6,
  joinAlong: 1.5,
  /** How far ahead (in a straight line) it looks for a mark to cut across to, and how far apart it looks along such a line. */
  sight: 4.5,
  look: 0.18,
  /** The walker's way is marked each time they have gone this far, or the ground under them has risen or fallen this much. */
  every: 0.12,
  rise: 0.08,
  /** The most marks kept: older ones the cat has passed are let go of. */
  most: 900,
} as const;

/** A jump: how long it takes (s), at least and at most, and longer for each metre across and up or down; and how much higher than a straight line from where it leaves to where it lands it goes (m). */
export const PET_JUMP = { least: 0.3, most: 0.7, perMetre: 0.1, perRise: 0.2, lift: 0.12, liftPerRise: 0.3 } as const;

/**
 * Going after a paper plane: one that came down on the floor within `reach` of the cat no more than `fresh` seconds
 * ago. It runs at up to `speed` to `stalkAt` short of it, following it as it slides to a stop, and gives up if that
 * takes longer than `longest`; it crouches there for `stalk` once the plane lies still (`moving`: m a step), pounces to
 * `short` of it in `pounce`, bats at it for `play`, and comes back at up to `back`.
 */
export const CHASE = { reach: 9, fresh: 6, speed: 6.5, stalkAt: 0.7, longest: 5, stalk: 0.65, moving: 0.002, short: 0.16, pounce: 0.36, play: 1.6, back: 2.6 } as const;

/** Petting the cat: the walker must be this near it (m, from the middle of their body), and it purrs this long (s). */
export const PETTING = { reach: 1.8, time: 3.2 } as const;

/** The least time between two of its meows (s). */
export const MEOW_WAIT = 4;

/** What the people about say when the cat comes near them, in turn; how near (m), and the least time before the same one says it again, and between any two (s). */
export const CAT_REACTIONS = {
  lines: ["Aww, what a fluffy cat!", "Here, kitty kitty!", "Look at those blue eyes!", "Is that a ragdoll? So soft!", "Hello, puss!"],
  near: 1.6,
  again: 90,
  between: 10,
} as const;

/** What the cat is doing: following the walker, or after a paper plane (running to it, crouched, pouncing, batting at it, coming back). */
export type PetMode = "follow" | "chase" | "stalk" | "pounce" | "play" | "back";

/** Something that happened to the cat in a step, for the walk to make a sound of or show. */
export type PetEvent = "jump" | "land" | "pounce" | "caught" | "meow" | "snap";

/** The walker, as the cat goes by: their feet, the ground under them, how fast they go and which way they face. */
export interface PetWalker {
  x: number;
  z: number;
  ground: number;
  speed: number;
  heading: number;
}

/** A paper plane, as the cat sees it: where its middle is, how high that is over what it lies on, whether it has come to rest and how long ago. */
export interface PetPlane {
  id: number;
  x: number;
  y: number;
  z: number;
  above: number;
  resting: boolean;
  still: number;
}

/** Where the cat is and what it is doing: what the drawing needs. */
export interface PetState {
  /** Its feet (m), and which way it faces (radians: 0 north, positive left). */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** How fast it goes across the ground (m/s), and how far it has gone in all, which its legs follow (m). */
  speed: number;
  paced: number;
  mode: PetMode;
  /** Seconds it has stood still; it sits, and then lies down. */
  idle: number;
  /** In the air: how far through a jump or a pounce it is (0 to 1), or null. */
  leap: number | null;
  /** Seconds into what it is doing now (crouching, batting). */
  doing: number;
  /** Seconds of purring left, while it is petted. */
  petting: number;
  /** What it looks at (m): the walker's head, or the plane it is after. */
  lookX: number;
  lookY: number;
  lookZ: number;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const wrap = (angle: number) => angle - Math.PI * 2 * Math.floor((angle + Math.PI) / (Math.PI * 2));

/**
 * The way the walker went: a mark every PET.every metres, each with the height of the ground there and how far along
 * the way it is. Marks the cat has long passed are let go of, so it never grows past PET.most.
 */
export class Way {
  readonly x: number[] = [];
  readonly y: number[] = [];
  readonly z: number[] = [];
  readonly s: number[] = [];

  get length(): number {
    return this.x.length;
  }

  /** How far along the way the last mark is (m). */
  get end(): number {
    return this.s.length > 0 ? this.s[this.s.length - 1] : 0;
  }

  clear(): void {
    this.x.length = this.y.length = this.z.length = this.s.length = 0;
  }

  /** Marks (x, y, z) if it is far enough from the last mark, or the ground has risen or fallen enough. True if it was marked. */
  mark(x: number, y: number, z: number, force = false): boolean {
    const n = this.x.length;
    if (n > 0) {
      const across = Math.hypot(x - this.x[n - 1], z - this.z[n - 1]);
      if (!force && across < PET.every && Math.abs(y - this.y[n - 1]) < PET.rise) return false;
      this.s.push(this.s[n - 1] + Math.max(across, 1e-4));
    } else {
      this.s.push(0);
    }
    this.x.push(x);
    this.y.push(y);
    this.z.push(z);
    return true;
  }

  /** Lets go of the first `count` marks. */
  drop(count: number): void {
    this.x.splice(0, count);
    this.y.splice(0, count);
    this.z.splice(0, count);
    this.s.splice(0, count);
  }

  /** The last mark at or before `along` metres along the way (its index), or -1 before the first. */
  before(along: number): number {
    let low = 0;
    let high = this.s.length - 1;
    if (high < 0 || along < this.s[0]) return -1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.s[middle] <= along) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  /** The point `along` metres along the way, between the marks either side of it. Writes into `out` and returns it. */
  at(along: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const n = this.s.length;
    const i = this.before(along);
    if (i < 0) return Object.assign(out, { x: this.x[0], y: this.y[0], z: this.z[0] });
    if (i >= n - 1) return Object.assign(out, { x: this.x[n - 1], y: this.y[n - 1], z: this.z[n - 1] });
    const t = clamp((along - this.s[i]) / (this.s[i + 1] - this.s[i]), 0, 1);
    out.x = this.x[i] + (this.x[i + 1] - this.x[i]) * t;
    out.y = this.y[i] + (this.y[i + 1] - this.y[i]) * t;
    out.z = this.z[i] + (this.z[i + 1] - this.z[i]) * t;
    return out;
  }
}

/**
 * True if a cat can walk in a straight line from (x0, z0), standing at height y0, to (x1, z1): ground all the way,
 * on its middle and either side of it, never rising or falling by more than PET.step from one look to the next.
 */
export function clearLine(ground: Ground, x0: number, y0: number, z0: number, x1: number, z1: number): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return true;
  const sideX = (-dz / length) * PET.radius;
  const sideZ = (dx / length) * PET.radius;
  const looks = Math.max(1, Math.ceil(length / PET.look));
  let last = y0;
  for (let i = 1; i <= looks; i++) {
    const t = i / looks;
    const x = x0 + dx * t;
    const z = z0 + dz * t;
    const y = ground(x, z);
    if (y === null || Math.abs(y - last) > PET.step) return false;
    const left = ground(x + sideX, z + sideZ);
    const right = ground(x - sideX, z - sideZ);
    if (left === null || right === null || Math.abs(left - y) > PET.step || Math.abs(right - y) > PET.step) return false;
    last = y;
  }
  return true;
}

/** How long a jump from one spot to another takes (s), and how much higher than the straight line between them it goes (m). */
export function jumpShape(across: number, rise: number): { time: number; lift: number } {
  return {
    time: clamp(PET_JUMP.least + PET_JUMP.perMetre * across + PET_JUMP.perRise * Math.abs(rise), PET_JUMP.least, PET_JUMP.most),
    lift: PET_JUMP.lift + PET_JUMP.liftPerRise * Math.abs(rise),
  };
}

/** A jump under way: from where, to where, how far through it is (s) and how long it takes. */
interface Jump {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  t: number;
  time: number;
  lift: number;
  /** How far along the way it lands (m), or null for a pounce, which is off the way. */
  landsAt: number | null;
}

export class Pet {
  readonly state: PetState = {
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    speed: 0,
    paced: 0,
    mode: "follow",
    idle: 0,
    leap: null,
    doing: 0,
    petting: 0,
    lookX: 0,
    lookY: 0,
    lookZ: 0,
  };
  /** Where it was before the last step, to draw it between the two. */
  readonly previous = { x: 0, y: 0, z: 0, heading: 0 };
  /** What happened to it in the last step. */
  readonly events: PetEvent[] = [];
  readonly way = new Way();
  /** How far along the way it has got (m). */
  private along = 0;
  private jump: Jump | null = null;
  /**
   * Where it left the way to go after a paper plane, the plane (where it lies, the floor under it, and how far it slid
   * in the last step), and where it crouches before pouncing on it.
   */
  private chased: { id: number; x: number; y: number; z: number; moved: number; fromX: number; fromZ: number; stalkX: number; stalkZ: number } | null = null;
  /** Planes it has gone after already, or let be. */
  private readonly seen = new Set<number>();
  private sinceMeow = Infinity;
  private placed = false;
  private readonly spot = { x: 0, y: 0, z: 0 };

  /** True once it has been put down somewhere. */
  get ready(): boolean {
    return this.placed;
  }

  /**
   * Puts the cat down beside the walker: a little behind them, or to one side, or in front, wherever it can stand and
   * walk to them from in a straight line; at their feet if nowhere near is. The way starts again from there.
   */
  reset(walker: Readonly<PetWalker>, ground: Ground): void {
    const s = this.state;
    const back = walker.heading;
    let x = walker.x;
    let z = walker.z;
    let y = walker.ground;
    for (const turn of [0, 0.6, -0.6, Math.PI / 2, -Math.PI / 2, Math.PI]) {
      // Behind them first: the way they face is (-sin, -cos) of their heading.
      const tx = walker.x + Math.sin(back + turn) * PET.rest;
      const tz = walker.z + Math.cos(back + turn) * PET.rest;
      const ty = ground(tx, tz);
      if (ty !== null && Math.abs(ty - walker.ground) <= PET.step * 2 && clearLine(ground, tx, ty, tz, walker.x, walker.z)) {
        x = tx;
        z = tz;
        y = ty;
        break;
      }
    }
    s.x = x;
    s.y = y;
    s.z = z;
    s.heading = Math.atan2(-(walker.x - x), -(walker.z - z));
    s.speed = 0;
    s.mode = "follow";
    s.idle = PET.sitAfter;
    s.leap = null;
    s.doing = 0;
    s.petting = 0;
    this.jump = null;
    this.chased = null;
    this.way.clear();
    this.way.mark(x, y, z, true);
    this.way.mark(walker.x, walker.ground, walker.z, true);
    this.along = 0;
    this.copyPrevious();
    this.placed = true;
  }

  /** The cat meows, unless it did a moment ago (MEOW_WAIT): heard among the events of the step just taken. */
  call(): void {
    this.meow();
  }

  /** Forgets the paper planes it has seen, as the visit starts again. */
  forgetPlanes(): void {
    this.seen.clear();
  }

  /** True while it sits or lies still, as it must be to be petted. */
  get settled(): boolean {
    const s = this.state;
    return this.placed && s.mode === "follow" && this.jump === null && s.speed < 0.05 && s.idle >= PET.sitAfter;
  }

  /** The walker pets the cat, if it is sitting or lying still: it purrs a while. False if it would not stay for it. */
  pet(): boolean {
    if (!this.settled || this.state.petting > 0) return false;
    this.state.petting = PETTING.time;
    return true;
  }

  /**
   * Moves the cat on by `dt` seconds after `walker`, over `ground` (the floor, and the tops of what stands on it),
   * with `planes` about to go after. `head` is the height of the walker's head, for it to look up at.
   */
  step(dt: number, walker: Readonly<PetWalker>, ground: Ground, planes: readonly PetPlane[], head: number): void {
    this.events.length = 0;
    if (!this.placed) this.reset(walker, ground);
    this.copyPrevious();
    const s = this.state;
    this.sinceMeow += dt;
    s.lookX = walker.x;
    s.lookY = walker.ground + head;
    s.lookZ = walker.z;

    // Too far behind, it is put beside the walker again.
    if (Math.hypot(walker.x - s.x, walker.z - s.z) > PET.snap) {
      this.reset(walker, ground);
      this.events.push("snap");
      this.meow();
      return;
    }
    this.way.mark(walker.x, walker.ground, walker.z);
    this.trim();
    if (this.way.length > PET.most * 4) {
      this.reset(walker, ground);
      return;
    }

    if (this.jump) {
      this.leap(dt);
      return;
    }
    switch (s.mode) {
      case "follow":
        if (!this.lookForPlane(ground, planes)) this.follow(dt, walker, ground);
        break;
      case "chase":
        this.run(dt, ground, planes);
        break;
      case "stalk":
        this.crouch(dt, ground, planes);
        break;
      case "play":
        s.doing += dt;
        this.lookAtPlane();
        if (s.doing >= CHASE.play) {
          s.mode = "back";
          s.doing = 0;
        }
        break;
      case "back":
        this.comeBack(dt, ground);
        break;
      case "pounce":
        // A pounce is a jump; with none under way it is over.
        s.mode = "play";
        s.doing = 0;
        break;
    }
  }

  private copyPrevious(): void {
    const s = this.state;
    this.previous.x = s.x;
    this.previous.y = s.y;
    this.previous.z = s.z;
    this.previous.heading = s.heading;
  }

  private meow(): void {
    if (this.sinceMeow < MEOW_WAIT) return;
    this.sinceMeow = 0;
    this.events.push("meow");
  }

  /** Lets go of marks well behind the cat. */
  private trim(): void {
    const way = this.way;
    if (way.length <= PET.most) return;
    const behind = Math.max(0, way.before(this.along) - 2);
    if (behind > 0) way.drop(Math.min(behind, way.length - PET.most / 2));
  }

  /** Follows the walker's way: to the spot PET.follow behind them while they go, PET.rest once they stop. */
  private follow(dt: number, walker: Readonly<PetWalker>, ground: Ground): void {
    const s = this.state;
    const way = this.way;
    const going = walker.speed > PET.going;
    this.join(ground);
    // The walker is a little past the last mark; how far along the way they are.
    const last = way.length - 1;
    const walkerAlong = way.end + Math.hypot(walker.x - way.x[last], walker.z - way.z[last]);
    const target = walkerAlong - (going ? PET.follow : PET.rest);
    const behind = target - this.along;
    // Petted, it stays where it is until the walker walks off.
    if (s.petting > 0) {
      s.petting = Math.max(0, s.petting - dt);
      if (behind > 0.6) s.petting = 0;
      else {
        this.stand(dt, walker);
        return;
      }
    }
    if (behind <= 0.03) {
      this.brakeTo(0, dt);
      if (s.speed > 0) this.moveToward(this.way.at(Math.max(target, this.along), this.spot), dt, ground);
      if (s.speed === 0) this.stand(dt, walker);
      this.keepClear(walker, ground);
      return;
    }
    s.idle = 0;
    // The furthest mark it can go straight to, short of the target and of anywhere it must jump.
    let limit = way.before(target);
    const from = Math.max(0, way.before(this.along));
    let jumpAt = -1;
    for (let k = from; k < limit; k++) {
      if (Math.abs(way.y[k + 1] - way.y[k]) > PET.step) {
        limit = k;
        jumpAt = k;
        break;
      }
    }
    let goal = this.spot;
    let goalAlong: number;
    // The target itself, between two marks, where nothing has to be jumped before it.
    way.at(target, goal);
    goalAlong = target;
    if (jumpAt >= 0 || Math.hypot(goal.x - s.x, goal.z - s.z) > PET.sight || !clearLine(ground, s.x, s.y, s.z, goal.x, goal.z)) {
      goalAlong = -1;
      for (let j = limit; j > from; j--) {
        const dx = way.x[j] - s.x;
        const dz = way.z[j] - s.z;
        if (dx * dx + dz * dz > PET.sight * PET.sight) continue;
        if (clearLine(ground, s.x, s.y, s.z, way.x[j], way.z[j])) {
          goal.x = way.x[j];
          goal.y = way.y[j];
          goal.z = way.z[j];
          goalAlong = way.s[j];
          break;
        }
      }
      if (goalAlong < 0) {
        // Nothing to cut across to: the next mark, along the way itself, short of anything to jump.
        const next = Math.min(from + 1, limit, way.length - 1);
        goal.x = way.x[next];
        goal.y = way.y[next];
        goal.z = way.z[next];
        goalAlong = way.s[next];
      }
    }
    // At the edge of a rise or a drop, it jumps up onto it or down off it.
    if (jumpAt >= 0 && goalAlong >= way.s[jumpAt] - 1e-6 && Math.hypot(way.x[jumpAt] - s.x, way.z[jumpAt] - s.z) < 0.12) {
      const land = jumpAt + 1;
      this.startJump(way.x[land], way.y[land], way.z[land], way.s[land]);
      return;
    }
    const wanted = clamp(walker.speed + PET.gain * behind, going ? 0 : PET.least, PET.run);
    this.brakeTo(wanted, dt);
    const left = this.moveToward(goal, dt, ground);
    this.along = Math.max(this.along, Math.min(goalAlong - left, target));
    this.keepClear(walker, ground);
  }

  /**
   * Where the walker's way comes back past the cat, further along it than the cat has got (they turned round, or went
   * round something and came back by it), the cat joins it there, rather than go round by where they went.
   */
  private join(ground: Ground): void {
    const s = this.state;
    const way = this.way;
    const from = way.before(this.along) + 1;
    // From the newest mark back: the furthest along it can join.
    for (let k = way.length - 1; k >= from; k--) {
      if (way.s[k] - this.along < PET.joinAlong) return;
      const dx = way.x[k] - s.x;
      const dz = way.z[k] - s.z;
      if (dx * dx + dz * dz > PET.join * PET.join || Math.abs(way.y[k] - s.y) > PET.step) continue;
      if (!clearLine(ground, s.x, s.y, s.z, way.x[k], way.z[k])) continue;
      this.along = way.s[k];
      return;
    }
  }

  /**
   * Steps out of the walker's way rather than be walked through, where there is ground to step onto: aside, if it is
   * in front of them or beside them, keeping how far ahead it is, to its own side or else the other; straight back if
   * it is behind them.
   */
  private keepClear(walker: Readonly<PetWalker>, ground: Ground): void {
    const s = this.state;
    const dx = s.x - walker.x;
    const dz = s.z - walker.z;
    const far = Math.hypot(dx, dz);
    if (far >= PET.clear) return;
    // The way the walker faces is (-sin, -cos) of their heading, and their right hand (cos, -sin).
    const fx = -Math.sin(walker.heading);
    const fz = -Math.cos(walker.heading);
    const rx = -fz;
    const rz = fx;
    const ahead = dx * fx + dz * fz;
    const tries: [number, number][] = [];
    if (ahead < 0 && far > 1e-3) {
      tries.push([walker.x + (dx / far) * PET.clear, walker.z + (dz / far) * PET.clear]);
    } else {
      const keep = Math.min(ahead, PET.clear * 0.8);
      const across = Math.sqrt(PET.clear * PET.clear - keep * keep);
      const side = dx * rx + dz * rz >= 0 ? 1 : -1;
      for (const sign of [side, -side]) tries.push([walker.x + fx * keep + rx * across * sign, walker.z + fz * keep + rz * across * sign]);
    }
    for (const [x, z] of tries) {
      const y = ground(x, z);
      if (y === null || Math.abs(y - s.y) > PET.step || !clearLine(ground, s.x, s.y, s.z, x, z)) continue;
      s.paced += Math.hypot(x - s.x, z - s.z);
      s.x = x;
      s.y = y;
      s.z = z;
      s.idle = 0;
      return;
    }
  }

  /** Standing still: it turns to the walker, sits, and in time lies down. */
  private stand(dt: number, walker: Readonly<PetWalker>): void {
    const s = this.state;
    s.speed = 0;
    s.idle += dt;
    if (s.idle < PET.loafAfter || s.petting > 0) this.turnTo(Math.atan2(-(walker.x - s.x), -(walker.z - s.z)), dt);
  }

  /** Gathers or loses speed toward `wanted`. */
  private brakeTo(wanted: number, dt: number): void {
    const s = this.state;
    if (s.speed < wanted) s.speed = Math.min(wanted, s.speed + PET.accel * dt);
    else s.speed = Math.max(wanted, s.speed - PET.brake * dt);
  }

  /** Goes straight toward `goal` at its speed, facing that way, standing on the ground there. Returns how far it still has to go. */
  private moveToward(goal: { x: number; y: number; z: number }, dt: number, ground: Ground): number {
    const s = this.state;
    const dx = goal.x - s.x;
    const dz = goal.z - s.z;
    const far = Math.hypot(dx, dz);
    const go = Math.min(far, s.speed * dt);
    if (far > 1e-6 && go > 0) {
      s.x += (dx / far) * go;
      s.z += (dz / far) * go;
      s.paced += go;
      if (far > 0.02) this.turnTo(Math.atan2(-dx, -dz), dt);
    }
    // On the ground where it now is; where that is no ground at all (it should not be), where it was making for.
    s.y = ground(s.x, s.z) ?? goal.y;
    if (go >= far - 1e-9 && s.speed * dt > far) s.speed = Math.min(s.speed, far / Math.max(dt, 1e-6));
    return far - go;
  }

  private turnTo(heading: number, dt: number): void {
    const s = this.state;
    const off = wrap(heading - s.heading);
    const most = PET.turnMost * dt;
    s.heading = wrap(s.heading + clamp(off * (1 - Math.exp(-dt / PET.turnEase)), -most, most));
  }

  private startJump(x: number, y: number, z: number, landsAt: number | null, shape?: { time: number; lift: number }): void {
    const s = this.state;
    const across = Math.hypot(x - s.x, z - s.z);
    const { time, lift } = shape ?? jumpShape(across, y - s.y);
    this.jump = { x0: s.x, y0: s.y, z0: s.z, x1: x, y1: y, z1: z, t: 0, time, lift, landsAt };
    if (across > 1e-3) s.heading = Math.atan2(-(x - s.x), -(z - s.z));
    s.leap = 0;
    s.idle = 0;
    s.petting = 0;
    this.events.push(landsAt === null ? "pounce" : "jump");
  }

  /** Moves a jump or a pounce on, and lands it. */
  private leap(dt: number): void {
    const s = this.state;
    const jump = this.jump!;
    jump.t = Math.min(jump.time, jump.t + dt);
    const t = jump.t / jump.time;
    const before = { x: s.x, z: s.z };
    s.x = jump.x0 + (jump.x1 - jump.x0) * t;
    s.z = jump.z0 + (jump.z1 - jump.z0) * t;
    s.y = jump.y0 + (jump.y1 - jump.y0) * t + 4 * jump.lift * t * (1 - t);
    const moved = Math.hypot(s.x - before.x, s.z - before.z);
    s.paced += moved;
    s.speed = dt > 0 ? moved / dt : s.speed;
    s.leap = t;
    if (t < 1) return;
    this.jump = null;
    s.leap = null;
    s.y = jump.y1;
    s.speed = 0;
    if (jump.landsAt !== null) {
      this.along = Math.max(this.along, jump.landsAt);
      this.events.push("land");
    } else {
      // Landed on the plane.
      s.mode = "play";
      s.doing = 0;
      this.events.push("caught");
      this.meow();
    }
  }

  /** Following, a paper plane just come down on the floor near it that it can run straight to: it goes after it. */
  private lookForPlane(ground: Ground, planes: readonly PetPlane[]): boolean {
    const s = this.state;
    if (s.petting > 0) return false;
    for (const plane of planes) {
      if (!plane.resting || this.seen.has(plane.id)) continue;
      if (plane.still > CHASE.fresh) {
        this.seen.add(plane.id);
        continue;
      }
      const dx = plane.x - s.x;
      const dz = plane.z - s.z;
      const far = Math.hypot(dx, dz);
      if (far > CHASE.reach) continue;
      this.seen.add(plane.id);
      // On the floor, where it can get to it: lying on the ground there, not up on a table or a lantern out of reach.
      const under = ground(plane.x, plane.z);
      if (under === null || Math.abs(plane.y - plane.above - under) > 0.12 || far < CHASE.short + 0.08) continue;
      if (!clearLine(ground, s.x, s.y, s.z, plane.x, plane.z)) continue;
      // Where it crouches: short of the plane, or where it is if it is nearer than that already.
      const stalk = Math.min(CHASE.stalkAt, far);
      const stalkX = plane.x - (dx / far) * stalk;
      const stalkZ = plane.z - (dz / far) * stalk;
      this.chased = { id: plane.id, x: plane.x, y: under, z: plane.z, moved: 0, fromX: s.x, fromZ: s.z, stalkX, stalkZ };
      s.mode = "chase";
      s.doing = 0;
      s.idle = 0;
      return true;
    }
    return false;
  }

  private lookAtPlane(): void {
    const chased = this.chased;
    if (!chased) return;
    const s = this.state;
    s.lookX = chased.x;
    s.lookY = chased.y + 0.03;
    s.lookZ = chased.z;
  }

  /**
   * Follows the plane it is after as it slides on along the floor before it stops: where it lies now, and how far it
   * went in the last step. False once it is gone.
   */
  private track(planes: readonly PetPlane[]): boolean {
    const chased = this.chased!;
    for (const plane of planes) {
      if (plane.id !== chased.id) continue;
      chased.moved = Math.hypot(plane.x - chased.x, plane.z - chased.z);
      chased.x = plane.x;
      chased.z = plane.z;
      chased.y = plane.y - plane.above;
      return true;
    }
    return false;
  }

  /**
   * Runs to where it will crouch before pouncing, short of the plane on the way to it, as the plane slides on; with the
   * plane gone, or slid where it cannot run straight to, or the chase gone on too long, it comes back.
   */
  private run(dt: number, ground: Ground, planes: readonly PetPlane[]): void {
    const s = this.state;
    const chased = this.chased!;
    s.doing += dt;
    if (!this.track(planes) || s.doing > CHASE.longest) {
      s.mode = "back";
      s.doing = 0;
      return;
    }
    this.lookAtPlane();
    if (chased.moved > 0) {
      const dx = chased.x - s.x;
      const dz = chased.z - s.z;
      const reach = Math.hypot(dx, dz);
      const stalk = Math.min(CHASE.stalkAt, reach);
      chased.stalkX = chased.x - (dx / Math.max(reach, 1e-6)) * stalk;
      chased.stalkZ = chased.z - (dz / Math.max(reach, 1e-6)) * stalk;
      if (!clearLine(ground, s.x, s.y, s.z, chased.stalkX, chased.stalkZ)) {
        s.mode = "back";
        s.doing = 0;
        return;
      }
    }
    const far = Math.hypot(chased.stalkX - s.x, chased.stalkZ - s.z);
    this.brakeTo(Math.min(CHASE.speed, 0.5 + PET.gain * far), dt);
    this.spot.x = chased.stalkX;
    this.spot.y = s.y;
    this.spot.z = chased.stalkZ;
    const left = this.moveToward(this.spot, dt, ground);
    if (left < 0.02) {
      s.speed = 0;
      s.mode = "stalk";
      s.doing = 0;
    }
  }

  /**
   * Crouched, rump wiggling, eyes on the plane; once the plane has lain still for a moment, it pounces. A plane that
   * slides on out of a pounce's reach is run after again; one gone, or come to lie where it cannot land, is let be.
   */
  private crouch(dt: number, ground: Ground, planes: readonly PetPlane[]): void {
    const s = this.state;
    const chased = this.chased!;
    if (!this.track(planes)) {
      s.mode = "back";
      s.doing = 0;
      return;
    }
    this.lookAtPlane();
    this.turnTo(Math.atan2(-(chased.x - s.x), -(chased.z - s.z)), dt);
    s.doing += dt;
    // The wiggle goes on while the plane still slides.
    if (chased.moved > CHASE.moving) s.doing = Math.min(s.doing, CHASE.stalk * 0.6);
    if (s.doing < CHASE.stalk) return;
    const dx = chased.x - s.x;
    const dz = chased.z - s.z;
    const far = Math.hypot(dx, dz);
    if (far > CHASE.stalkAt + 0.3) {
      s.mode = "chase";
      s.doing = 0;
      return;
    }
    const reach = Math.max(0, far - CHASE.short);
    const x = s.x + (dx / Math.max(far, 1e-6)) * reach;
    const z = s.z + (dz / Math.max(far, 1e-6)) * reach;
    const y = ground(x, z);
    if (y === null || Math.abs(y - s.y) > PET.step || !clearLine(ground, s.x, s.y, s.z, x, z)) {
      s.mode = "back";
      s.doing = 0;
      return;
    }
    s.mode = "pounce";
    this.startJump(x, y, z, null, { time: CHASE.pounce, lift: 0.1 });
  }

  /** Back to where it left the way, at a trot, and on after the walker. */
  private comeBack(dt: number, ground: Ground): void {
    const s = this.state;
    const chased = this.chased;
    if (!chased) {
      s.mode = "follow";
      return;
    }
    const far = Math.hypot(chased.fromX - s.x, chased.fromZ - s.z);
    this.brakeTo(Math.min(CHASE.back, 0.4 + PET.gain * far), dt);
    this.spot.x = chased.fromX;
    this.spot.y = s.y;
    this.spot.z = chased.fromZ;
    const left = this.moveToward(this.spot, dt, ground);
    if (left < 0.03) {
      this.chased = null;
      s.mode = "follow";
      s.doing = 0;
    }
  }
}
