/**
 * The walker's kite, flown from the backpack (sim/walk/backpack.ts): a Beijing swallow kite on KITE.line metres of
 * line, flown on the breeze (WalkToPlane.breeze). Taken out, the breeze lifts it from the walker's hand and it climbs
 * away downwind as the line runs off the reel, until all of it is out. Then it rides where the line holds it: the
 * harder the air goes past it the higher it rides, so higher in a gust, and higher still with the walker running into
 * the wind; lower in a lull, or with them running the way it blows, which can take it no further round than
 * KITE.window either side of the wind. It weaves a lazy figure of eight across the wind as it rides, as a kite on a
 * line does, wider in a strong wind, and its nose turns the way it goes. A tug on the line (a click) takes in a
 * little of it, and the kite climbs on the pull before the line runs out again. Put away, as a Roblox tool is put
 * away, at once, its line is wound in quickly and it comes straight back into the hand, folding away as it comes.
 *
 * In the air it passes through nothing: it keeps clear of the floor, of anything built and of the rock, and where its
 * line would pass through something (a roof over the walker, the rock) it is wound straight back into the hand,
 * folding away as it comes, and waits there until the way up is clear again. Two streamers fly from the tips of its
 * tail, blown out by the air and hanging under their own weight. If the walker falls apart, the line parts and the
 * kite drifts off on the breeze, climbing, and is gone.
 *
 * This is no more of a kite's flight than it needs to look right: rather than the forces on it, how high a kite rides
 * in that much wind, eased toward with a spring, as the line lets it go. The walk (sim/walk/session.ts) says what it
 * flies in and through, and draws it (sim/walk/kiteView.ts). Plain arithmetic, so the checks fly it without a
 * browser (tools/sim-verify/flight-check.mjs): it imports nothing at run time.
 */
import type { PlaneVector } from "./paperPlane";

/** The kite and how it flies. Metres, seconds, radians. */
export const KITE = {
  /** All of the line, run off the reel (m). */
  line: 30,
  /**
   * The kite's width, wing tip to wing tip, and its height, from the top of its head to the tips of its tail (m): a
   * big swallow, so that it reads from the end of its line. Its painting (kiteView.ts) is laid out at `scale` times
   * smaller, and everything said below in the kite's own frame is in the painting's metres, to be scaled up.
   */
  span: 1.9,
  height: 2,
  scale: 1.35,
  /** How high the line rides above level in the lightest air it flies in and in a strong wind, and the steepest a tug takes it. */
  lowest: 0.44,
  highest: 1.08,
  steepest: 1.25,
  /** Those winds: the speed of the air going past the kite, m/s (the wind where it flies, less the walker's own going). */
  light: 1,
  strong: 5.5,
  /** The furthest round from the way the wind blows that the walker's own going can swing the kite, either side. */
  window: 1.2,
  /** How quickly the way the kite rides turns after the air past it (1/s), and how quickly the wind it rides in follows the air's (s). */
  veer: 1.2,
  windEase: 0.3,
  /**
   * How the kite follows where the line lets it ride: round to there as a spring this quick (rad/s), damped this much
   * (1 is just not overshooting), so that it swings a little; and out along the line to its full length as one this
   * quick, not overshooting, so that the line stays taut.
   */
  rate: 1.6,
  damping: 0.62,
  taut: 4,
  /** Its lazy figure of eight: how far across the wind (radians, at its widest in a strong wind) and up and down, and how fast (rad/s). */
  swing: 0.09,
  bob: 0.035,
  pace: 0.5,
  /** How far its nose turns the way it is going, for each m/s it goes across the line, and at most (radians). */
  turn: 0.2,
  turnMost: 0.55,
  /** How fast the line runs off the reel as the kite takes it: this share of the wind's speed, between the two (m/s). */
  payout: 0.9,
  payoutLeast: 2,
  payoutMost: 6,
  /** How far over the hand the kite leaves it (m), as much line as there is then, and how long it takes to open out of the hand (s). */
  startLine: 0.4,
  opening: 0.45,
  /**
   * A tug: how much line it takes in (m, leaving at least `tugLeaves`), how fast (m/s), and how much higher it sends
   * the kite, easing off over `tugTime` (s); the line runs out again once the kite is past the top of its climb.
   */
  tugLine: 1.5,
  tugLeaves: 3,
  tugRate: 7,
  tugLift: 0.24,
  tugTime: 1.4,
  /** Clearance kept: from the rock and the ground (m), from anything built, and over the floor or what stands on it. */
  rockClear: 1,
  builtClear: 1,
  floorClear: 1.3,
  /**
   * Within this height over the floor or a top the rock is not asked about: there the floor is the truth, as a baked
   * field is too coarse for a stairway cut into rock (at Zhangjiajie's gate it stands up to 6.5 m over the steps).
   */
  floorTruth: 8,
  /** How quickly the line's sag follows its slack (s), so that a moment's slack does not flick it. */
  sagEase: 0.25,
  /** The line is looked along every `lineStep` metres; blocked for `snagAfter` seconds the kite comes back to the hand. */
  lineStep: 0.75,
  snagAfter: 0.15,
  /** How long the kite takes to come back into the hand, put away or caught (s). */
  comeBack: 0.5,
  /** Waiting in the hand: how far up the way it would go must be clear (m), and for how long (s), before it goes up again. */
  launchClear: 6,
  clearTime: 0.6,
  /** Parted from its line: how fast it climbs as it drifts (m/s), and how long until it is gone (s), the last `fading` of it fading. */
  looseRise: 1.2,
  looseTime: 7,
  fading: 2,
  /**
   * The streamers: how many points each has, how far apart (m), and where each is tied, at the tips of the tail
   * either side of the middle, in the kite's own frame (m: x to its right, y up, z back from its face).
   */
  tailPoints: 12,
  tailStep: 0.3,
  tie: { x: 0.32, y: -0.7, z: 0.03 },
  /** What the streamers feel: the air's pull for each m/s it goes past them (1/s), their weight (m/s²), and how much of their speed they keep each step. */
  tailDrag: 4,
  tailWeight: 4,
  tailKeeps: 0.985,
  /** The longest step the flight is worked out in (s). */
  substep: 1 / 60,
  /** Above the walker's hand by this much (m), the kite wins High Flyer. */
  highFlyer: 20,
} as const;

/** What the kite flies in and through. Heights in metres, world space. */
export interface KiteWorld {
  /** The floor's height at (x, z), or null where there is none (WalkToPlane.floor), and the top of what stands there (WalkToPlane.top). */
  floor(x: number, z: number): number | null;
  top?(x: number, z: number): number | null;
  /** The top of a low wall at (x, z): a balustrade (WalkToPlane.walls). */
  walls?(x: number, z: number): number | null;
  /** Whether (x, y, z) is within `margin` of something built (a roof, a booth, the waiting plane); if so, writes the way out of it into `out`. */
  solid?(x: number, y: number, z: number, margin: number, out: PlaneVector): boolean;
  /** How far (x, y, z) is from the rock and the ground beyond the floor (m), writing the way away from it (a unit vector) into `out`. */
  rock?(x: number, y: number, z: number, out: PlaneVector): number;
  /** How the air moves at (x, y, z) now (m/s), written into `out` (WalkToPlane.breeze). */
  air(x: number, y: number, z: number, out: PlaneVector): PlaneVector;
}

/**
 * Where the kite is: put away ("packed"), in the walker's hand waiting for a clear way up, on its line in the air
 * (going up or riding), coming back into the hand (put away, or its line caught on something), or drifting off with
 * its line parted.
 */
export type KiteState = "packed" | "waiting" | "flying" | "returning" | "loose";

/** What happened to the kite in a step: it left the hand, its line caught, it was put away in the air, it came back into the hand, the line was tugged, or it parted. */
export type KiteEvent = "launched" | "snagged" | "reeled" | "home" | "tugged" | "parted";

const vector = (x = 0, y = 0, z = 0): PlaneVector => ({ x, y, z });
const smooth = (low: number, high: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
};
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export class Kite {
  state: KiteState = "packed";
  /** Its middle (m) and its velocity (m/s), world space. */
  readonly at = vector();
  readonly velocity = vector();
  /** How much line is out (m). */
  line = 0;
  /** How it is turned, as unit vectors in the world: toward its right wing tip, up toward its head, and out of its painted face. */
  readonly right = vector(1, 0, 0);
  readonly up = vector(0, 1, 0);
  readonly face = vector(0, 0, -1);
  /** How much of it shows, 0 to 1: it opens out of the hand as it goes up and folds back into it, and fades drifting off. */
  shown = 0;
  /** How far the line sags at its middle (m), and which way (a unit vector). */
  sag = 0;
  readonly sagWay = vector(0, -1, 0);
  /** How fast the line runs off the reel (positive) or onto it (m/s): what turns the reel. */
  reeling = 0;
  /** How hard the air goes past the walker's hand, as the kite rides in it (m/s), and how far that is from its lightest flying wind to a strong one, 0 to 1. */
  wind = 0;
  lift = 0;
  /** The two streamers: KITE.tailPoints points each, from where it is tied to the tail out to its end (m). */
  readonly tails: PlaneVector[][];

  private wanted = false;
  private clear = 0;
  private blocked = 0;
  private sinceTug = Infinity;
  private tugLeft = 0;
  private phase = 0;
  private nose = 0;
  private readonly downwind = { x: 0, z: 1 };
  private downwindKnown = false;
  private readonly backFrom = vector();
  private backTime = 0;
  private looseTime = 0;
  private readonly tailsBefore: PlaneVector[][];
  private tailsLive = false;
  private readonly air = vector();
  private readonly away = vector();
  private readonly scratch = vector();
  private readonly tieAt = vector();

  constructor() {
    const streamer = () => Array.from({ length: KITE.tailPoints }, () => vector());
    this.tails = [streamer(), streamer()];
    this.tailsBefore = [streamer(), streamer()];
  }

  /** Whether it is out of the backpack: in the hand, in the air, or on its way back. */
  get out(): boolean {
    return this.state !== "packed";
  }

  /** Whether it is in the air on its line (going up or riding), and drawn. */
  get flying(): boolean {
    return this.state === "flying";
  }

  /** The kite taken out of the backpack (`on`), or put away: in the air, it is reeled in. */
  hold(on: boolean): void {
    this.wanted = on;
    if (on && this.state === "packed") {
      this.state = "waiting";
      this.clear = 0;
    }
  }

  /** A tug on the line: true if the kite was riding on enough of it to take some in. */
  tug(events?: KiteEvent[]): boolean {
    if (this.state !== "flying" || this.line < KITE.tugLeaves + 0.5 || this.sinceTug < KITE.tugTime * 0.4) return false;
    this.tugLeft = Math.min(KITE.tugLine, this.line - KITE.tugLeaves);
    this.sinceTug = 0;
    events?.push("tugged");
    return true;
  }

  /** The line parts (the walker fell apart): a kite in the air drifts off on the breeze; one in the hand is simply gone. */
  part(events?: KiteEvent[]): void {
    this.wanted = false;
    if (this.state === "flying") {
      this.state = "loose";
      this.looseTime = 0;
      events?.push("parted");
    } else if (this.state !== "loose") this.pack();
  }

  /** Put away at once, wherever it was (a visit begun again, the plane boarded). */
  pack(): void {
    this.state = "packed";
    this.wanted = false;
    this.line = 0;
    this.shown = 0;
    this.reeling = 0;
    this.tailsLive = false;
  }

  /**
   * Moves the kite on by `dt` seconds, with the walker's hand at `hand` going at `moving` (m/s), in and through
   * `world`; what happens is pushed onto `events`.
   */
  step(dt: number, hand: Readonly<PlaneVector>, moving: Readonly<PlaneVector>, world: KiteWorld, events: KiteEvent[]): void {
    if (!(dt > 0)) return;
    const steps = Math.max(1, Math.ceil(dt / KITE.substep));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) this.stepOnce(h, hand, moving, world, events);
  }

  private stepOnce(h: number, hand: Readonly<PlaneVector>, moving: Readonly<PlaneVector>, world: KiteWorld, events: KiteEvent[]): void {
    this.sinceTug += h;
    this.reeling = 0;
    switch (this.state) {
      case "packed":
        if (this.wanted) {
          this.state = "waiting";
          this.clear = 0;
        }
        return;
      case "waiting":
        this.at.x = hand.x;
        this.at.y = hand.y;
        this.at.z = hand.z;
        if (!this.wanted) {
          this.pack();
          return;
        }
        this.clear = this.launchClear(hand, world) ? this.clear + h : 0;
        if (this.clear >= KITE.clearTime) this.launch(hand, moving, world, events);
        return;
      case "returning":
        this.comeBack(h, hand, events);
        return;
      case "loose":
        this.drift(h, world);
        this.moveTails(h, world);
        return;
      default:
        break;
    }
    // On its line. Put away, it comes back into the hand.
    if (!this.wanted) {
      this.startBack();
      events.push("reeled");
      this.comeBack(h, hand, events);
      return;
    }
    this.shown = Math.min(1, this.shown + h / KITE.opening);
    if (this.tugLeft > 0) {
      // A tug takes line in quickly, the reel turning back.
      const take = Math.min(this.tugLeft, KITE.tugRate * h);
      this.line -= take;
      this.tugLeft -= take;
      this.reeling = -take / h;
      this.ride(h, hand, moving, world);
    } else if (this.line < KITE.line && this.wind > KITE.light * 0.5 && this.sinceTug > KITE.tugTime / 2) {
      // The line runs off the reel as the kite takes it, never ahead of it (and not on the climb a tug gives it): the
      // kite goes out along the line as fast as the wind lets it, and the line is as long as it has gone.
      const before = this.line;
      this.reeling = clamp(KITE.payout * this.wind, KITE.payoutLeast, KITE.payoutMost);
      this.line = Math.min(KITE.line, before + this.reeling * h);
      this.ride(h, hand, moving, world);
      const reach = Math.hypot(this.at.x - hand.x, this.at.y - hand.y, this.at.z - hand.z);
      this.line = Math.min(this.line, Math.max(before, reach));
      this.reeling = (this.line - before) / h;
    } else this.ride(h, hand, moving, world);
    // A line that passes through something brings the kite back into the hand, until the way is clear again.
    this.blocked = this.lineBlocked(hand, this.at, world) ? this.blocked + h : 0;
    if (this.blocked >= KITE.snagAfter) {
      this.startBack();
      events.push("snagged");
      return;
    }
    this.turnTo(hand, moving, h);
    this.sagLine(hand, h);
    this.moveTails(h, world);
  }

  /** Leaves the hand, the breeze taking it up. */
  private launch(hand: Readonly<PlaneVector>, moving: Readonly<PlaneVector>, world: KiteWorld, events: KiteEvent[]): void {
    this.state = "flying";
    this.shown = 0;
    this.blocked = 0;
    this.at.x = hand.x;
    this.at.y = hand.y + KITE.startLine;
    this.at.z = hand.z;
    this.velocity.x = moving.x;
    this.velocity.y = 1.5;
    this.velocity.z = moving.z;
    // Clear of the floor from the first (folded away as it is, a lift out of the hand to there does not show), and on as much line as that takes.
    this.keepClear(world);
    this.line = Math.hypot(this.at.x - hand.x, this.at.y - hand.y, this.at.z - hand.z);
    this.sag = 0;
    this.tailsLive = false;
    events.push("launched");
  }

  /**
   * Where the kite rides on the line now, and its easing there: the way the air goes past the hand, kept within
   * KITE.window of the way the wind blows, sets which way; how hard, how high.
   */
  private ride(h: number, hand: Readonly<PlaneVector>, moving: Readonly<PlaneVector>, world: KiteWorld): void {
    const air = world.air(this.at.x, this.at.y, this.at.z, this.air);
    const windSpeed = Math.hypot(air.x, air.z);
    const pastX = air.x - moving.x;
    const pastZ = air.z - moving.z;
    let speed = 0;
    if (windSpeed > 0.05) {
      const blowX = air.x / windSpeed;
      const blowZ = air.z / windSpeed;
      // The air past the hand, along the wind and across it (to the wind's left as it blows, turning toward +x from +z).
      const along = pastX * blowX + pastZ * blowZ;
      const across = pastX * blowZ - pastZ * blowX;
      const way = clamp(Math.atan2(across, Math.max(along, 1e-3)), -KITE.window, KITE.window);
      speed = along > 0 ? Math.hypot(pastX, pastZ) : 0;
      const wayX = blowX * Math.cos(way) + blowZ * Math.sin(way);
      const wayZ = blowZ * Math.cos(way) - blowX * Math.sin(way);
      const k = this.downwindKnown ? 1 - Math.exp(-h * KITE.veer) : 1;
      this.downwind.x += (wayX - this.downwind.x) * k;
      this.downwind.z += (wayZ - this.downwind.z) * k;
      const length = Math.hypot(this.downwind.x, this.downwind.z) || 1;
      this.downwind.x /= length;
      this.downwind.z /= length;
      this.downwindKnown = true;
    }
    this.wind += (speed - this.wind) * (1 - Math.exp(-h / KITE.windEase));
    const lift = smooth(KITE.light, KITE.strong, this.wind);
    this.lift = lift;

    this.phase += h * KITE.pace * (0.7 + 0.6 * lift);
    let rise = KITE.lowest + (KITE.highest - KITE.lowest) * lift + KITE.bob * Math.sin(2 * this.phase);
    if (this.sinceTug < KITE.tugTime) rise += KITE.tugLift * Math.sin((Math.PI * this.sinceTug) / KITE.tugTime);
    rise = Math.min(rise, KITE.steepest);
    const swing = KITE.swing * (0.5 + 0.8 * lift) * Math.sin(this.phase);
    const wayX = this.downwind.x * Math.cos(swing) + this.downwind.z * Math.sin(swing);
    const wayZ = this.downwind.z * Math.cos(swing) - this.downwind.x * Math.sin(swing);
    const level = this.line * Math.cos(rise);
    const tx = hand.x + level * wayX;
    const ty = hand.y + this.line * Math.sin(rise);
    const tz = hand.z + level * wayZ;

    // Eased there as two springs, going along with the hand: a stiff one out along the line, which keeps it taut
    // (the kite always pulls), and a soft one across it, which carries the kite round to where it rides.
    const v = this.velocity;
    const p = this.at;
    let rx = p.x - hand.x;
    let ry = p.y - hand.y;
    let rz = p.z - hand.z;
    const reach = Math.hypot(rx, ry, rz);
    if (reach > 1e-4) {
      rx /= reach;
      ry /= reach;
      rz /= reach;
    } else {
      rx = 0;
      ry = 1;
      rz = 0;
    }
    const relX = v.x - moving.x;
    const relY = v.y - moving.y;
    const relZ = v.z - moving.z;
    const outward = relX * rx + relY * ry + relZ * rz;
    const towardX = tx - p.x;
    const towardY = ty - p.y;
    const towardZ = tz - p.z;
    const toward = towardX * rx + towardY * ry + towardZ * rz;
    const taut = KITE.taut;
    const w = KITE.rate;
    // Out along the line it goes as fast as the line runs out, so that it does not lag behind it; the spring out along
    // the line is damped just enough not to overshoot, since the kite always pulls its line taut. Line taken in by a
    // tug pulls it in by the line alone (below).
    const feed = Math.max(0, this.reeling);
    const radial = taut * taut * (this.line - reach) - 2 * taut * (outward - feed);
    v.x += (radial * rx + w * w * (towardX - toward * rx) - 2 * KITE.damping * w * (relX - outward * rx)) * h;
    v.y += (radial * ry + w * w * (towardY - toward * ry) - 2 * KITE.damping * w * (relY - outward * ry)) * h;
    v.z += (radial * rz + w * w * (towardZ - toward * rz) - 2 * KITE.damping * w * (relZ - outward * rz)) * h;
    p.x += v.x * h;
    p.y += v.y * h;
    p.z += v.z * h;
    // No further from the hand than the line is long: the line pulls it along, and nothing goes on outward.
    const dx = p.x - hand.x;
    const dy = p.y - hand.y;
    const dz = p.z - hand.z;
    const far = Math.hypot(dx, dy, dz);
    if (far > this.line && far > 1e-6) {
      const ux = dx / far;
      const uy = dy / far;
      const uz = dz / far;
      p.x = hand.x + ux * this.line;
      p.y = hand.y + uy * this.line;
      p.z = hand.z + uz * this.line;
      const outward = (v.x - moving.x) * ux + (v.y - moving.y) * uy + (v.z - moving.z) * uz - feed;
      if (outward > 0) {
        v.x -= ux * outward;
        v.y -= uy * outward;
        v.z -= uz * outward;
      }
    }
    this.keepClear(world);
  }

  /** Keeps the kite off the floor and what stands on it, out of anything built, and off the rock. */
  private keepClear(world: KiteWorld): void {
    const p = this.at;
    const v = this.velocity;
    const away = this.away;
    const under = world.floor(p.x, p.z) ?? world.top?.(p.x, p.z) ?? null;
    if (under !== null && p.y < under + KITE.floorClear) {
      p.y = under + KITE.floorClear;
      if (v.y < 0) v.y = 0;
    }
    const wall = world.walls?.(p.x, p.z) ?? null;
    if (wall !== null && p.y < wall + KITE.floorClear) {
      p.y = wall + KITE.floorClear;
      if (v.y < 0) v.y = 0;
    }
    if (world.solid) {
      for (let i = 0; i < 12 && world.solid(p.x, p.y, p.z, KITE.builtClear, away); i++) {
        p.x += away.x * 0.1;
        p.y += away.y * 0.1;
        p.z += away.z * 0.1;
        const into = v.x * away.x + v.y * away.y + v.z * away.z;
        if (into < 0) {
          v.x -= away.x * into;
          v.y -= away.y * into;
          v.z -= away.z * into;
        }
      }
    }
    if (world.rock && (under === null || p.y > under + KITE.floorTruth)) {
      const distance = world.rock(p.x, p.y, p.z, away);
      if (distance < KITE.rockClear) {
        const push = KITE.rockClear - distance;
        p.x += away.x * push;
        p.y += away.y * push;
        p.z += away.z * push;
        const into = v.x * away.x + v.y * away.y + v.z * away.z;
        if (into < 0) {
          v.x -= away.x * into;
          v.y -= away.y * into;
          v.z -= away.z * into;
        }
      }
    }
  }

  /** Whether the line, straight from `from` to `to`, passes through anything: something built, a low wall, the floor, the rock. */
  lineBlocked(from: Readonly<PlaneVector>, to: Readonly<PlaneVector>, world: KiteWorld): boolean {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dy, dz);
    const steps = Math.ceil(length / KITE.lineStep);
    const out = this.scratch;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (length * t < 0.3) continue;
      const x = from.x + dx * t;
      const y = from.y + dy * t;
      const z = from.z + dz * t;
      if (world.solid?.(x, y, z, 0.02, out)) return true;
      const wall = world.walls?.(x, z) ?? null;
      if (wall !== null && y < wall) return true;
      const under = world.floor(x, z) ?? world.top?.(x, z) ?? null;
      if (under !== null && y < under + 0.05) return true;
      if (world.rock && (under === null || y > under + KITE.floorTruth) && world.rock(x, y, z, out) < 0.1) return true;
    }
    return false;
  }

  /** Whether the way up from the hand is clear for the kite to go: a line KITE.launchClear long, the way it would rise. */
  private launchClear(hand: Readonly<PlaneVector>, world: KiteWorld): boolean {
    const air = world.air(hand.x, hand.y, hand.z, this.air);
    const speed = Math.hypot(air.x, air.z);
    const wayX = speed > 0.05 ? air.x / speed : this.downwind.x;
    const wayZ = speed > 0.05 ? air.z / speed : this.downwind.z;
    const rise = (KITE.lowest + KITE.highest) / 2;
    const to = this.away;
    to.x = hand.x + KITE.launchClear * Math.cos(rise) * wayX;
    to.y = hand.y + KITE.launchClear * Math.sin(rise);
    to.z = hand.z + KITE.launchClear * Math.cos(rise) * wayZ;
    if (world.solid?.(to.x, to.y, to.z, KITE.builtClear, this.scratch)) return false;
    return !this.lineBlocked(hand, to, world);
  }

  /** Starts back for the hand from where it is. */
  private startBack(): void {
    this.state = "returning";
    this.backFrom.x = this.at.x;
    this.backFrom.y = this.at.y;
    this.backFrom.z = this.at.z;
    this.backTime = 0;
  }

  /** Coming back into the hand, put away or with its line caught: straight back, the line winding in, folding away as it comes. */
  private comeBack(h: number, hand: Readonly<PlaneVector>, events: KiteEvent[]): void {
    this.backTime += h;
    const t = Math.min(1, this.backTime / KITE.comeBack);
    const eased = t * t * (3 - 2 * t);
    this.at.x = this.backFrom.x + (hand.x - this.backFrom.x) * eased;
    this.at.y = this.backFrom.y + (hand.y - this.backFrom.y) * eased;
    this.at.z = this.backFrom.z + (hand.z - this.backFrom.z) * eased;
    this.shown = Math.min(this.shown, 1 - eased);
    this.line = Math.hypot(this.at.x - hand.x, this.at.y - hand.y, this.at.z - hand.z);
    this.reeling = -this.line / Math.max(1e-3, KITE.comeBack * (1 - t) + h);
    this.sag *= Math.exp(-h / 0.1);
    if (t < 1) return;
    this.line = 0;
    this.shown = 0;
    this.tailsLive = false;
    this.state = this.wanted ? "waiting" : "packed";
    this.clear = 0;
    events.push("home");
  }

  /** Drifting off with the line parted: carried on the breeze, climbing, turning slowly over, and fading at the end. */
  private drift(h: number, world: KiteWorld): void {
    this.looseTime += h;
    const air = world.air(this.at.x, this.at.y, this.at.z, this.air);
    const v = this.velocity;
    const k = 1 - Math.exp(-h / 0.8);
    v.x += (air.x - v.x) * k;
    v.y += (KITE.looseRise - v.y) * k;
    v.z += (air.z - v.z) * k;
    this.at.x += v.x * h;
    this.at.y += v.y * h;
    this.at.z += v.z * h;
    this.keepClear(world);
    // Turning slowly over: its head rolling round toward its face.
    const turn = h * 0.6;
    const { up, face } = this;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const ux = up.x * c + face.x * s;
    const uy = up.y * c + face.y * s;
    const uz = up.z * c + face.z * s;
    face.x = face.x * c - up.x * s;
    face.y = face.y * c - up.y * s;
    face.z = face.z * c - up.z * s;
    up.x = ux;
    up.y = uy;
    up.z = uz;
    this.shown = Math.min(this.shown, smooth(KITE.looseTime, KITE.looseTime - KITE.fading, this.looseTime));
    if (this.looseTime >= KITE.looseTime) this.pack();
  }

  /**
   * Turns the kite as a kite on a line rides: its face toward the walker, tilted back from upright the higher it
   * rides, its head leaning into the wind; its nose turned the way it is going across the line.
   */
  private turnTo(hand: Readonly<PlaneVector>, moving: Readonly<PlaneVector>, h: number): void {
    const dx = this.at.x - hand.x;
    const dz = this.at.z - hand.z;
    const level = Math.hypot(dx, dz);
    const wayX = level > 1e-4 ? dx / level : this.downwind.x;
    const wayZ = level > 1e-4 ? dz / level : this.downwind.z;
    const high = Math.atan2(this.at.y - hand.y, Math.max(level, 1e-4));
    // How far its face leans back from upright: little low down, most high overhead.
    const attack = clamp(Math.PI / 2 - 1.1 * high, 0.26, 1.31);
    const sa = Math.sin(attack);
    const ca = Math.cos(attack);
    // Out of the face: back toward the walker and down. Up the kite: up and back toward the walker.
    const fx = -sa * wayX;
    const fy = -ca;
    const fz = -sa * wayZ;
    let ux = -ca * wayX;
    let uy = sa;
    let uz = -ca * wayZ;
    // Right = up × (back), back = -face.
    let rx = uy * -fz - uz * -fy;
    let ry = uz * -fx - ux * -fz;
    let rz = ux * -fy - uy * -fx;
    // Its nose turns the way it goes across the line, about the face.
    const across = (this.velocity.x - moving.x) * rx + (this.velocity.y - moving.y) * ry + (this.velocity.z - moving.z) * rz;
    const wanted = clamp(KITE.turn * across, -KITE.turnMost, KITE.turnMost);
    this.nose += (wanted - this.nose) * (1 - Math.exp(-h / 0.25));
    const c = Math.cos(this.nose);
    const s = Math.sin(this.nose);
    const nux = ux * c + rx * s;
    const nuy = uy * c + ry * s;
    const nuz = uz * c + rz * s;
    rx = rx * c - ux * s;
    ry = ry * c - uy * s;
    rz = rz * c - uz * s;
    ux = nux;
    uy = nuy;
    uz = nuz;
    this.face.x = fx;
    this.face.y = fy;
    this.face.z = fz;
    this.up.x = ux;
    this.up.y = uy;
    this.up.z = uz;
    this.right.x = rx;
    this.right.y = ry;
    this.right.z = rz;
  }

  /** How far the line sags, and which way: a little under its own weight and the wind's push, more with line to spare. */
  private sagLine(hand: Readonly<PlaneVector>, h: number): void {
    const dx = this.at.x - hand.x;
    const dy = this.at.y - hand.y;
    const dz = this.at.z - hand.z;
    const chord = Math.hypot(dx, dy, dz);
    if (chord < 1e-3) {
      this.sag = 0;
      return;
    }
    // Any line to spare between the hand and the kite hangs slack, sagging as a hanging chain does: a parabola as long
    // as the line has this much more sag than its chord. Eased, so that a moment's slack does not flick the line.
    const slack = Math.max(0, this.line - chord - 0.05);
    const sag = chord * (0.012 + 0.04 * (1 - this.lift)) + 0.6 * Math.sqrt(slack * chord);
    this.sag += (sag - this.sag) * (1 - Math.exp(-h / KITE.sagEase));
    // Down, square to the line.
    const ux = dx / chord;
    const uy = dy / chord;
    const uz = dz / chord;
    // Straight down less its part along the line: (0, -1, 0) + uy·u.
    const sx = uy * ux;
    const sy = -1 + uy * uy;
    const sz = uy * uz;
    const length = Math.hypot(sx, sy, sz);
    if (length < 1e-4) {
      this.sagWay.x = 0;
      this.sagWay.y = -1;
      this.sagWay.z = 0;
      return;
    }
    this.sagWay.x = sx / length;
    this.sagWay.y = sy / length;
    this.sagWay.z = sz / length;
  }

  /** Where streamer `side` (0 left, 1 right) is tied to the tail now (m), written into `out`. */
  tiePoint(side: number, out: PlaneVector): PlaneVector {
    const { tie, scale } = KITE;
    const size = scale * this.shown;
    const x = (side === 0 ? -tie.x : tie.x) * size;
    const y = tie.y * size;
    const back = tie.z * size;
    out.x = this.at.x + this.right.x * x + this.up.x * y - this.face.x * back;
    out.y = this.at.y + this.right.y * x + this.up.y * y - this.face.y * back;
    out.z = this.at.z + this.right.z * x + this.up.z * y - this.face.z * back;
    return out;
  }

  /** Moves the streamers on by `h`: each point carried by the air and pulled down by its weight, kept a step from the one before. */
  private moveTails(h: number, world: KiteWorld): void {
    const step = KITE.tailStep;
    for (let side = 0; side < 2; side++) {
      const points = this.tails[side];
      const before = this.tailsBefore[side];
      const tie = this.tiePoint(side, this.tieAt);
      if (!this.tailsLive) {
        // Hanging straight down from where it is tied, still.
        for (let i = 0; i < points.length; i++) {
          points[i].x = before[i].x = tie.x;
          points[i].y = before[i].y = tie.y - i * step;
          points[i].z = before[i].z = tie.z;
        }
        continue;
      }
      const air = world.air(tie.x, tie.y, tie.z, this.air);
      points[0].x = before[0].x = tie.x;
      points[0].y = before[0].y = tie.y;
      points[0].z = before[0].z = tie.z;
      for (let i = 1; i < points.length; i++) {
        const p = points[i];
        const q = before[i];
        const vx = (p.x - q.x) / h;
        const vy = (p.y - q.y) / h;
        const vz = (p.z - q.z) / h;
        const ax = KITE.tailDrag * (air.x - vx);
        const ay = KITE.tailDrag * (air.y - vy) - KITE.tailWeight;
        const az = KITE.tailDrag * (air.z - vz);
        q.x = p.x;
        q.y = p.y;
        q.z = p.z;
        p.x += vx * h * KITE.tailKeeps + ax * h * h;
        p.y += vy * h * KITE.tailKeeps + ay * h * h;
        p.z += vz * h * KITE.tailKeeps + az * h * h;
      }
      // Each a step from the one before it, from the tail out.
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const p = points[i];
        const dx = p.x - a.x;
        const dy = p.y - a.y;
        const dz = p.z - a.z;
        const length = Math.hypot(dx, dy, dz) || 1e-6;
        p.x = a.x + (dx / length) * step;
        p.y = a.y + (dy / length) * step;
        p.z = a.z + (dz / length) * step;
      }
    }
    this.tailsLive = true;
  }
}
