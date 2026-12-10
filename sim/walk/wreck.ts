/**
 * The walker falling apart, as a Roblox character does when it is reset from the menu: its joints break
 * (Humanoid.BreakJointsOnDeath) and the pieces drop where it stood, keeping the speed it had. Here the head is
 * knocked off to one side, drops, bounces and rolls a little way; the body topples over its rim onto its side and
 * skids on if the walker was going; a hat pops off backward and comes down on its brim. On a slope (the gate's
 * stairs, which the walk takes as a ramp) the pieces come to lie on the slope. The walker comes back at the start
 * Players.RespawnTime later, inside a ForceField for SpawnLocation.Duration: Roblox's defaults (RESPAWN).
 *
 * Plain arithmetic, so the checks run it without a browser (tools/sim-verify/flight-check.mjs): it imports nothing at
 * run time. The walker draws the pieces (sim/walk/walker.ts), and the walk session runs them (sim/walk/session.ts).
 */
import type { WalkToPlane } from "../core/types";

type Ground = WalkToPlane["floor"];
/** A turn, as a quaternion: x, y, z, w. */
export type Turn = [number, number, number, number];

/**
 * Roblox's defaults: the seconds before a character that has fallen apart comes back (Players.RespawnTime), and the
 * seconds it then spends inside a ForceField (SpawnLocation.Duration).
 */
export const RESPAWN = { wait: 5, forceField: 10 } as const;

/**
 * What the people about say when the walker falls apart near them: whoever is nearest, within `near` metres of where
 * they fell, says one of these (a different one each time) `after` seconds in.
 */
export const WRECK_REACTIONS = {
  lines: ["Oof!", "Are you OK?!", "Ouch! That looked like it hurt.", "Whoa! Are you alright?", "Oof, are you OK?"],
  near: 9,
  after: 0.55,
} as const;

/** How the pieces fall. Metres, seconds and radians. */
export const WRECK = {
  /** Roblox's gravity, 196.2 studs/s², which the walker falls under too (WALK.gravity in motion.ts). */
  gravity: 196.2 * 0.28,
  /**
   * The head (FIGURE in figure.ts: its radius, and how high its middle is over the feet): knocked off at `up` m/s
   * upward and `out` m/s to one side of the way the body falls, spinning at `spin` rad/s. It comes back off the floor
   * at `bounce` of the speed it hit it at, rolling slows it by `roll` m/s², and below `still` m/s it lies still.
   */
  head: { radius: 0.25, height: 1.0, up: 1.7, out: 1.5, spin: 6, bounce: 0.38, roll: 2.5, still: 0.06 },
  /**
   * The body (FIGURE: the cone's radius at the floor, and its height): tipped `lean` at once and nudged over at
   * `nudge` rad/s, it falls about its rim as a rod would, and comes back off the floor at `bounce` of how fast it
   * turned. It ends lying on its side, its rim and its tip on the floor. A walker who was going falls the way they
   * went, tipped over the faster by `speedNudge` rad/s for each m/s, and the body skids on along the floor, slowed by
   * `skid` m/s²: Roblox's plastic (friction 0.3) under Roblox's gravity.
   */
  body: { radius: 0.3, height: 0.86, lean: 0.1, nudge: 1.6, bounce: 0.3, skid: 0.3 * 196.2 * 0.28, speedNudge: 0.5 },
  /**
   * A hat: popped off at `up` m/s, drifting `out` m/s backward from the way the body falls and `aside` radians round
   * from there to the side the head does not go, spinning about its crown at `spin` rad/s. It comes back off the
   * floor at `bounce` of the speed it hit it at, and slides to a stop, slowed by `slide` m/s². It keeps `reach` from a
   * wall, about as far as a brim goes out.
   */
  hat: { up: 2.6, out: 1, aside: 0.6, spin: 7, bounce: 0.3, slide: 4, reach: 0.22 },
  /** The share of the walker's own speed the head and a hat carry on with, flying off them. */
  carry: 0.5,
  /** The walker goes faster than this (m/s) for the body to fall the way they went. */
  going: 1,
  /** The ground a piece moves over may rise this much from one step to the next (m): more is a wall, which it comes back off at `wall` of its speed. */
  lip: 0.12,
  wall: 0.4,
  /**
   * Where the body comes to lie, the floor may fall away below the slope it lies on by as much as this (m), and it
   * hangs over it; where it rises above that slope, by up to `lip`, the body rests on it.
   */
  overhang: 0.35,
  /**
   * How many ways round it tries for the body to fall, and where it must find floor for it to fall that way: how far
   * along that way and how far to one side of it (m), from where they stood. These cover where it lies: along its
   * middle out to its tip, either side of its base, and either side of its middle.
   */
  tries: 16,
  room: [
    [0.45, 0],
    [0.9, 0],
    [1.22, 0],
    [0.15, 0.3],
    [0.15, -0.3],
    [0.45, 0.3],
    [0.45, -0.3],
    [0.85, 0.15],
    [0.85, -0.15],
  ],
  /**
   * Where along the way it fell the body touches the floor once down, from the rim of its base to its tip (m from where
   * the walker stood): it comes to lie on the floor's slope from the first to the last, and rests on the highest of
   * them.
   */
  contact: [0.3, 0.55, 0.8, 1.0, 1.2],
  /** Ways the head may go to the side of the body's fall: from straight across to this far round toward the back (radians). */
  spread: 0.7,
  /** How far either side of a spot the slope of the floor there is measured (m), and the steepest slope taken (rise over run). */
  probe: 0.3,
  steepest: 1,
} as const;

/** How fast a piece that has come down onto the edge of the top of something standing slides off it (m/s). */
const SLIDE_OFF = 1;

/** How far apart the body looks at the floor it comes to lie on, following it out from its feet (m). */
const PACE = 0.1;

/** The angle the body ends at, tipped over its rim: its side flat on the floor. */
export const BODY_DOWN = Math.PI / 2 + Math.atan2(WRECK.body.radius, WRECK.body.height);

/** Something that happened in a step, for the sounds: the head or a hat striking the floor, or the body coming down on it. `strength` 0 to 1. */
export interface WreckEvent {
  what: "head" | "body" | "hat";
  strength: number;
}

/** Where the pieces are, to be drawn, and the height of the floor under each. */
export interface WreckPose {
  /** The middle of the head (m), and how it is turned. */
  head: { x: number; y: number; z: number; q: Turn; floor: number };
  /**
   * The body's origin, the middle of its base (m), and how it is turned; also the way it falls (a heading: 0 north,
   * positive left) and how far over it is (radians), before it is laid to the slope it comes down on.
   */
  body: { x: number; y: number; z: number; q: Turn; heading: number; tilt: number; floor: number };
  /** A hat's origin (the middle of the head it sat on) and how it is turned, or null with no hat. */
  hat: { x: number; y: number; z: number; q: Turn; floor: number } | null;
}

/** Where the walker stood as they fell apart: their feet, which way they faced, and how fast they were going (m/s). */
export interface WreckStart {
  x: number;
  y: number;
  z: number;
  heading: number;
  vx?: number;
  vy?: number;
  vz?: number;
}

interface Ball {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Spin (rad/s about each world axis) and how it is turned. */
  wx: number;
  wy: number;
  wz: number;
  q: Turn;
  still: boolean;
  /** The height of the ground it last stood over, and that ground's slope (rise over run along x and z). */
  floor: number;
  gx: number;
  gz: number;
}

/** A hat as it flies: also which way it is turned about its crown, and how far its bottom is over its origin (m). */
interface Hat extends Ball {
  heading: number;
  low: number;
}

/** A small seeded random generator (mulberry32), so that the same fall goes the same way every time. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const wrap = (angle: number) => angle - Math.PI * 2 * Math.floor((angle + Math.PI) / (Math.PI * 2));
const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** Eight ways round, as unit steps across the ground: where a piece looks for walls at its edge. */
const AROUND: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const);

/** Points on the underside of the head, from its middle (m): where it can meet the floor, which it rests on the highest of. */
const HEAD_UNDERSIDE: readonly (readonly [number, number, number])[] = [
  [0, -WRECK.head.radius, 0],
  ...[0.5, 0.85].flatMap((ring) =>
    AROUND.map(([x, z]) => [x * ring * WRECK.head.radius, -Math.sqrt(1 - ring * ring) * WRECK.head.radius, z * ring * WRECK.head.radius] as const),
  ),
];

/** Points round the bottom of a hat, across it from its middle (m), before it is turned: out most of the way to its brim. */
const HAT_UNDERSIDE: readonly (readonly [number, number])[] = [[0, 0], ...AROUND.map(([x, z]) => [x * WRECK.hat.reach * 0.8, z * WRECK.hat.reach * 0.8] as const)];

/** The turn of `angle` about the vertical (a heading), written into `out`. */
function yaw(angle: number, out: Turn = [0, 0, 0, 1]): Turn {
  out[0] = 0;
  out[1] = Math.sin(angle / 2);
  out[2] = 0;
  out[3] = Math.cos(angle / 2);
  return out;
}

/** `a` then `b` as one turn (a × b), written into `out`, which may be either. */
function multiply(a: Readonly<Turn>, b: Readonly<Turn>, out: Turn): Turn {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

/** (x, y, z) turned by `q`, written into `out`. */
export function turnVector(q: Readonly<Turn>, x: number, y: number, z: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const [qx, qy, qz, qw] = q;
  // v + 2w(u × v) + 2u × (u × v), with u the quaternion's vector part.
  const cx = qy * z - qz * y;
  const cy = qz * x - qx * z;
  const cz = qx * y - qy * x;
  out.x = x + 2 * (qw * cx + qy * cz - qz * cy);
  out.y = y + 2 * (qw * cy + qz * cx - qx * cz);
  out.z = z + 2 * (qw * cz + qx * cy - qy * cx);
  return out;
}

/**
 * The turn that tips straight up toward the up of a slope (rise `gx` and `gz` per metre along x and z), `share` of the
 * way (0 to 1), written into `out`: what lays something standing on level ground onto the slope.
 */
function slopeTurn(gx: number, gz: number, share: number, out: Turn): Turn {
  // The slope's up is (-gx, 1, -gz) made a unit; the turn is about up × that, through the angle between them.
  const length = Math.hypot(gx, 1, gz);
  const angle = Math.acos(Math.min(1, 1 / length)) * share;
  const axisLength = Math.hypot(gx, gz);
  if (axisLength < 1e-9 || angle < 1e-9) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
    return out;
  }
  // up × (-gx, 1, -gz) = (-gz, 0, gx).
  const s = Math.sin(angle / 2) / axisLength;
  out[0] = -gz * s;
  out[1] = 0;
  out[2] = gx * s;
  out[3] = Math.cos(angle / 2);
  return out;
}

/** Turns `q` on by spin `w` (rad/s about each world axis) for `dt` seconds, in place. */
function spin(q: Turn, wx: number, wy: number, wz: number, dt: number): void {
  const [x, y, z, s] = q;
  const h = dt / 2;
  q[0] = x + h * (wx * s + wy * z - wz * y);
  q[1] = y + h * (wy * s + wz * x - wx * z);
  q[2] = z + h * (wz * s + wx * y - wy * x);
  q[3] = s - h * (wx * x + wy * y + wz * z);
  const length = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  for (let i = 0; i < 4; i++) q[i] /= length;
}

/** `a` to `b`, `blend` of the way, the shorter way round, written into `out`. */
function blendTurn(a: Readonly<Turn>, b: Readonly<Turn>, blend: number, out: Turn): Turn {
  const flip = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  for (let i = 0; i < 4; i++) out[i] = a[i] + (b[i] * flip - a[i]) * blend;
  const length = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
  for (let i = 0; i < 4; i++) out[i] /= length;
  return out;
}

/**
 * The pieces of a walker who has fallen apart, from where they stood (`at`: their feet, heading and speed) over
 * `ground` (the floor, and the tops of what stands on it). `seed` picks which ways the pieces go. `hatLow` is how far
 * the bottom of the hat they wore is above the middle of the head (m), or null with no hat.
 */
export class Wreck {
  /** Seconds since the walker fell apart. */
  time = 0;
  /** What happened in the last step, for the sounds. */
  readonly events: WreckEvent[] = [];
  private readonly head: Ball;
  private readonly hat: Hat | null;
  /**
   * The body: its feet (the middle of its base before it fell) and their speed; the way it falls, how far over it is
   * and how fast it turns over; whether it has come down and lies still; the floor under it; and the slope it comes to
   * lie on (rise over run along x and z).
   */
  private readonly body: { x: number; y: number; z: number; vx: number; vy: number; vz: number; heading: number; tilt: number; turn: number; down: boolean; landed: boolean; floor: number; gx: number; gz: number };
  private readonly now: WreckPose;
  private readonly before: WreckPose;
  private readonly ground: Ground;
  // Scratch, so that a step allocates nothing.
  private readonly turnA: Turn = [0, 0, 0, 1];
  private readonly turnB: Turn = [0, 0, 0, 1];
  private readonly turnC: Turn = [0, 0, 0, 1];
  private readonly offset = { x: 0, y: 0, z: 0 };
  private readonly line: number[] = [];
  /** Away from the tops of things standing beside the piece last looked at, that it has come down onto the edge of. */
  private readonly push = { x: 0, z: 0 };

  constructor(at: Readonly<WreckStart>, ground: Ground, seed: number, hatLow: number | null) {
    this.ground = ground;
    const next = random(seed);
    const feet = this.floorAt(at.x, at.z, at.y + WRECK.lip) ?? at.y;
    const [gx, gz] = this.slopeAt(at.x, at.z, feet);
    const vx = at.vx ?? 0;
    const vz = at.vz ?? 0;
    // On the floor, a walker going up or down a slope rises or drops with it.
    const vy = (at.vy ?? 0) + (at.y <= feet + 0.02 ? gx * vx + gz * vz : 0);
    const speed = Math.hypot(vx, vz);
    // The body falls a way with room to lie: the way the walker was going, if they were, or else one picked at random;
    // failing that, the next way round with room, and with no way that has room all along, the one with the most.
    const randomWay = next() * Math.PI * 2;
    const first = speed > WRECK.going ? Math.atan2(-vx, -vz) : randomWay;
    let heading = first;
    let most = -1;
    let lie: [number, number] = [gx, gz];
    for (let i = 0; i < WRECK.tries; i++) {
      const way = first + (i * Math.PI * 2) / WRECK.tries;
      const slope = this.bodySlope(at.x, at.z, way, feet, gx, gz);
      const room = this.roomFor(at.x, at.z, way, feet, slope[0], slope[1]);
      if (room > most) {
        most = room;
        heading = way;
        lie = slope;
      }
      if (room === WRECK.room.length) break;
    }
    this.body = {
      x: at.x,
      y: at.y,
      z: at.z,
      vx,
      vy,
      vz,
      heading,
      tilt: WRECK.body.lean,
      turn: WRECK.body.nudge + WRECK.body.speedNudge * speed,
      down: false,
      landed: false,
      floor: feet,
      gx: lie[0],
      gz: lie[1],
    };
    // The head goes off to one side of that, whichever has floor, and back a little rather than forward, clear of
    // where the body comes down; it spins as it goes. A hat pops off backward, to the other side, clear of both.
    const farEnough = (way: number, far: number) => {
      const there = this.floorAt(at.x - Math.sin(way) * far, at.z - Math.cos(way) * far, feet + WRECK.lip + far * Math.hypot(gx, gz));
      return there !== null && Math.abs(there - feet) <= 0.5;
    };
    let side = next() < 0.5 ? 1 : -1;
    const round = next() * WRECK.spread;
    if (!farEnough(heading + side * (Math.PI / 2 + round), 0.8) && farEnough(heading - side * (Math.PI / 2 + round), 0.8)) side = -side;
    const off = heading + side * (Math.PI / 2 + round);
    let hatWay = heading + Math.PI + side * WRECK.hat.aside;
    if (!farEnough(hatWay, 0.6)) hatWay = heading + Math.PI;
    const { up, out, spin: turning } = WRECK.head;
    const carry = WRECK.carry;
    const axis = next() * Math.PI * 2;
    this.head = {
      x: at.x,
      y: at.y + WRECK.head.height,
      z: at.z,
      vx: -Math.sin(off) * out + vx * carry,
      vy: up + vy * carry,
      vz: -Math.cos(off) * out + vz * carry,
      wx: Math.cos(axis) * turning,
      wy: (next() * 2 - 1) * turning * 0.5,
      wz: Math.sin(axis) * turning,
      q: yaw(at.heading),
      still: false,
      floor: feet,
      gx,
      gz,
    };
    this.hat =
      hatLow === null
        ? null
        : {
            x: at.x,
            y: at.y + WRECK.head.height,
            z: at.z,
            vx: -Math.sin(hatWay) * WRECK.hat.out + vx * carry,
            vy: WRECK.hat.up + vy * carry,
            vz: -Math.cos(hatWay) * WRECK.hat.out + vz * carry,
            wx: 0,
            wy: (side * 0.6 + 0.4 * next()) * WRECK.hat.spin,
            wz: 0,
            q: [0, 0, 0, 1],
            still: false,
            floor: feet,
            gx,
            gz,
            heading: at.heading,
            low: hatLow,
          };
    if (this.hat) this.turnHat(this.hat, feet - this.hat.low);
    this.now = this.emptyPose();
    this.before = this.emptyPose();
    this.write(this.now);
    this.write(this.before);
  }

  /** True once every piece lies still. */
  get settled(): boolean {
    return this.head.still && this.body.down && (this.hat === null || this.hat.still);
  }

  /** Moves the pieces on by `dt` seconds. */
  step(dt: number): void {
    this.events.length = 0;
    this.time += dt;
    this.copyPose(this.now, this.before);
    this.stepBody(dt);
    this.stepBall(this.head, WRECK.head.radius, WRECK.head.radius, WRECK.head.bounce, WRECK.head.roll, true, dt);
    if (this.hat && !this.hat.still) {
      this.hat.heading = wrap(this.hat.heading + this.hat.wy * dt);
      this.stepBall(this.hat, -this.hat.low, WRECK.hat.reach, WRECK.hat.bounce, WRECK.hat.slide, false, dt);
    }
    this.write(this.now);
  }

  /** Where the pieces are drawn `blend` of the way from the last step to this one, written into `out`. */
  pose(blend: number, out: WreckPose = this.emptyPose()): WreckPose {
    const a = this.before;
    const b = this.now;
    const mix = (from: number, to: number) => from + (to - from) * blend;
    out.head.x = mix(a.head.x, b.head.x);
    out.head.y = mix(a.head.y, b.head.y);
    out.head.z = mix(a.head.z, b.head.z);
    out.head.floor = mix(a.head.floor, b.head.floor);
    blendTurn(a.head.q, b.head.q, blend, out.head.q);
    out.body.x = mix(a.body.x, b.body.x);
    out.body.y = mix(a.body.y, b.body.y);
    out.body.z = mix(a.body.z, b.body.z);
    out.body.heading = b.body.heading;
    out.body.tilt = mix(a.body.tilt, b.body.tilt);
    out.body.floor = mix(a.body.floor, b.body.floor);
    blendTurn(a.body.q, b.body.q, blend, out.body.q);
    if (b.hat && a.hat) {
      out.hat ??= { x: 0, y: 0, z: 0, q: [0, 0, 0, 1], floor: 0 };
      out.hat.x = mix(a.hat.x, b.hat.x);
      out.hat.y = mix(a.hat.y, b.hat.y);
      out.hat.z = mix(a.hat.z, b.hat.z);
      out.hat.floor = mix(a.hat.floor, b.hat.floor);
      blendTurn(a.hat.q, b.hat.q, blend, out.hat.q);
    } else {
      out.hat = null;
    }
    return out;
  }

  /** The slope of the floor round (x, z), where the floor there is about `level` high: rise over run along x and z, no steeper than WRECK.steepest. */
  private slopeAt(x: number, z: number, level: number): [number, number] {
    const probe = WRECK.probe;
    const at = (px: number, pz: number) => {
      const there = this.ground(px, pz);
      return there !== null && Math.abs(there - level) < 0.5 ? there : level;
    };
    const steepest = WRECK.steepest;
    const gx = Math.max(-steepest, Math.min(steepest, (at(x + probe, z) - at(x - probe, z)) / (2 * probe)));
    const gz = Math.max(-steepest, Math.min(steepest, (at(x, z + probe) - at(x, z - probe)) / (2 * probe)));
    return [gx, gz];
  }

  /**
   * The slope the body comes to lie on, fallen the way `way` from feet at (x, level, z) where the floor's slope is `gx`
   * and `gz`: along it, from the floor where the rim of its base comes down to the floor under its tip, and across it,
   * either side of its middle. Rise over run along x and z, no steeper than WRECK.steepest.
   */
  private bodySlope(x: number, z: number, way: number, level: number, gx: number, gz: number): [number, number] {
    const forwardX = -Math.sin(way);
    const forwardZ = -Math.cos(way);
    const contact = WRECK.contact;
    const first = contact[0];
    const last = contact[contact.length - 1];
    const middle = (first + last) / 2;
    const line = this.march(x, z, forwardX, forwardZ, level, gx * forwardX + gz * forwardZ, last);
    const at = (along: number) => {
      const i = Math.min(line.length - 1, Math.floor(along / PACE));
      const j = Math.min(line.length - 1, i + 1);
      return line[i] + (line[j] - line[i]) * (along / PACE - i);
    };
    const lengthwise = (at(last) - at(first)) / (last - first);
    const middleLevel = at(middle);
    const middleX = x + forwardX * middle;
    const middleZ = z + forwardZ * middle;
    const sideways = gx * -forwardZ + gz * forwardX;
    const left = this.march(middleX, middleZ, -forwardZ, forwardX, middleLevel, sideways, 0.3);
    const leftLevel = left[left.length - 1];
    const right = this.march(middleX, middleZ, forwardZ, -forwardX, middleLevel, -sideways, 0.3);
    const across = (leftLevel - right[right.length - 1]) / 0.6;
    const steepest = WRECK.steepest;
    return [
      Math.max(-steepest, Math.min(steepest, forwardX * lengthwise - forwardZ * across)),
      Math.max(-steepest, Math.min(steepest, forwardZ * lengthwise + forwardX * across)),
    ];
  }

  /**
   * The floor every PACE metres from (x, level, z) along the unit step (`dirX`, `dirZ`), out to `far` metres: followed
   * a step at a time from there, so that the top of something standing, or a wall, is not taken for it. Where the floor
   * breaks off by more than a lip and the steepest slope over a step, it goes on at the slope it had, starting at
   * `slope`. In a list of its own, which the next call writes over.
   */
  private march(x: number, z: number, dirX: number, dirZ: number, level: number, slope: number, far: number): number[] {
    const line = this.line;
    line.length = 0;
    line.push(level);
    const steepest = WRECK.steepest;
    let height = level;
    let rise = Math.max(-steepest, Math.min(steepest, slope));
    const steps = Math.round(far / PACE);
    for (let i = 1; i <= steps; i++) {
      const there = this.ground(x + dirX * PACE * i, z + dirZ * PACE * i);
      if (there !== null && Math.abs(there - height) <= WRECK.lip + steepest * PACE) {
        rise = Math.max(-steepest, Math.min(steepest, (there - height) / PACE));
        height = there;
      } else {
        height += rise * PACE;
      }
      line.push(height);
    }
    return line;
  }

  /**
   * How much room there is for the body to lie in, fallen the way `way` from feet at (x, level, z) on a slope rising
   * `gx` and `gz` per metre: how many of WRECK.room's places have floor no higher than a lip above the slope there and
   * no lower than WRECK.overhang below it.
   */
  private roomFor(x: number, z: number, way: number, level: number, gx: number, gz: number): number {
    const forwardX = -Math.sin(way);
    const forwardZ = -Math.cos(way);
    let room = 0;
    for (const [along, across] of WRECK.room) {
      const dx = forwardX * along - forwardZ * across;
      const dz = forwardZ * along + forwardX * across;
      const slope = level + gx * dx + gz * dz;
      const there = this.floorAt(x + dx, z + dz, slope + WRECK.lip);
      if (there !== null && there >= slope - WRECK.overhang) room++;
    }
    return room;
  }

  /**
   * The floor the body rests on with its feet at (x, z), fallen the way `way`: under its feet standing, and as it comes
   * down (`share` 0 to 1), moved up or down to rest on the highest floor along where it touches (WRECK.contact) above
   * or below the slope it lies on, by no more than a lip up or WRECK.overhang down. Null where there is no floor under
   * its feet.
   */
  private bodyFloor(x: number, z: number, way: number, share: number): number | null {
    const body = this.body;
    const here = this.floorAt(x, z, Math.max(body.y, body.floor) + WRECK.lip);
    if (here === null || share <= 0) return here;
    const forwardX = -Math.sin(way);
    const forwardZ = -Math.cos(way);
    let rise = -Infinity;
    for (const along of WRECK.contact) {
      const dx = forwardX * along;
      const dz = forwardZ * along;
      const slope = here + body.gx * dx + body.gz * dz;
      const there = this.floorAt(x + dx, z + dz, slope + WRECK.lip);
      if (there !== null) rise = Math.max(rise, there - slope);
    }
    if (rise === -Infinity) rise = 0;
    return here + Math.max(-WRECK.overhang, rise) * share;
  }

  /** The ground at `x`, `z` that something at `below` or lower could be on, or null where there is none (a wall). */
  private floorAt(x: number, z: number, below: number): number | null {
    const there = this.ground(x, z);
    return there !== null && there <= below ? there : null;
  }

  /** How far the body is through coming to lie on its side, 0 standing to 1 lying, eased: how far it is laid to the slope. */
  private lying(): number {
    return smooth((this.body.tilt / BODY_DOWN - 0.5) / 0.5);
  }

  /**
   * The body falls about its rim, as a rod about its foot, until its side lies on the floor; in the air, it drops
   * first. Going, it skids on along the floor while it has as much room to lie in, and stops at a wall.
   */
  private stepBody(dt: number): void {
    const body = this.body;
    // On the floor, it keeps to the floor as it skids, up or down its slope, unless the floor drops away under it.
    const grounded = body.y <= body.floor + 1e-6;
    const speed = Math.hypot(body.vx, body.vz);
    if (speed > 0) {
      const slower = grounded ? Math.max(0, speed - WRECK.body.skid * dt) : speed;
      body.vx *= slower / speed;
      body.vz *= slower / speed;
      const x = body.x + body.vx * dt;
      const z = body.z + body.vz * dt;
      const there = this.floorAt(x, z, Math.max(body.y, body.floor) + WRECK.lip);
      const [gx, gz] = there === null ? [body.gx, body.gz] : this.bodySlope(x, z, body.heading, there, ...this.slopeAt(x, z, there));
      if (there !== null && this.roomFor(x, z, body.heading, there, gx, gz) >= this.roomFor(body.x, body.z, body.heading, body.floor, body.gx, body.gz)) {
        body.x = x;
        body.z = z;
        body.gx = gx;
        body.gz = gz;
      } else {
        body.vx = 0;
        body.vz = 0;
      }
    }
    const under = this.bodyFloor(body.x, body.z, body.heading, this.lying()) ?? body.floor;
    body.floor = under;
    if (body.y > under + 1e-6 && !(grounded && under >= body.y - WRECK.lip)) {
      body.vy -= WRECK.gravity * dt;
      body.y = Math.max(under, body.y + body.vy * dt);
      if (body.y <= under) body.vy = 0;
    } else {
      body.y = under;
      body.vy = 0;
    }
    if (body.down) return;
    const pull = ((3 * WRECK.gravity) / (2 * WRECK.body.height)) * Math.sin(body.tilt);
    body.turn += pull * dt;
    body.tilt += body.turn * dt;
    if (body.tilt >= BODY_DOWN) {
      body.tilt = BODY_DOWN;
      if (!body.landed) this.events.push({ what: "body", strength: Math.min(1, body.turn / 12) });
      body.landed = true;
      if (body.turn > 0.8) body.turn = -body.turn * WRECK.body.bounce;
      else {
        body.turn = 0;
        body.down = true;
      }
    }
  }

  /**
   * A ball (the head) or a hat over the ground: it falls, comes back off the floor at `bounce` of the speed it hit at,
   * and slows by `slow` m/s² along the floor. `lift` is how far its origin rests above the floor, square to it (the
   * head's radius, or for a hat, how far below its origin its bottom is, negated), and `reach` how far it keeps from a
   * wall. A ball rolls, its spin following its speed.
   */
  private stepBall(ball: Ball, lift: number, reach: number, bounce: number, slow: number, rolls: boolean, dt: number): void {
    if (ball.still) return;
    const lastX = ball.x;
    const lastZ = ball.z;
    ball.vy -= WRECK.gravity * dt;
    ball.x += ball.vx * dt;
    ball.z += ball.vz * dt;
    ball.y += ball.vy * dt;
    // A wall, or ground higher than a lip above where it was (or above the slope it is on, at its edge), under its
    // middle, or at its edge the way it is going: it stays where it was, and what of its speed went toward the wall
    // comes back off it.
    const highest = Math.max(ball.floor, ball.y - lift) + WRECK.lip;
    const there = this.ground(ball.x, ball.z);
    let blocked = there === null || there > highest;
    for (const [dx, dz] of AROUND) {
      const edge = this.ground(ball.x + dx * reach, ball.z + dz * reach);
      if (edge !== null && edge <= highest + Math.max(0, ball.gx * dx + ball.gz * dz) * reach) continue;
      const toward = ball.vx * dx + ball.vz * dz;
      if (toward > 0) {
        blocked = true;
        ball.vx -= (1 + WRECK.wall) * toward * dx;
        ball.vz -= (1 + WRECK.wall) * toward * dz;
      }
    }
    if (blocked) {
      ball.x = lastX;
      ball.z = lastZ;
    }
    const under = this.ground(ball.x, ball.z);
    if (under !== null && under <= highest) {
      if (under !== ball.floor || ball.y - under < 0.4) [ball.gx, ball.gz] = this.slopeAt(ball.x, ball.z, under);
      ball.floor = under;
    }
    // It rests square to the slope under it, or higher where the floor under its underside rises above that slope; a
    // hat is first laid toward that slope as it comes down to it.
    const level = ball.floor + lift * Math.hypot(1, ball.gx, ball.gz);
    if (!rolls) this.turnHat(ball as Hat, level);
    const rest = Math.max(level, this.underside(ball, rolls));
    // Come down beside something standing, with its edge under that thing's top, it slides off it.
    const push = this.push;
    const sliding = push.x !== 0 || push.z !== 0;
    if (sliding) {
      const length = Math.hypot(push.x, push.z);
      const awayX = push.x / length;
      const awayZ = push.z / length;
      const away = ball.vx * awayX + ball.vz * awayZ;
      if (away < SLIDE_OFF) {
        ball.vx += (SLIDE_OFF - away) * awayX;
        ball.vz += (SLIDE_OFF - away) * awayZ;
      }
    }
    let onFloor = false;
    if (ball.y <= rest) {
      ball.y = rest;
      onFloor = true;
      const hit = -ball.vy;
      if (hit > 1.2) {
        this.events.push({ what: rolls ? "head" : "hat", strength: Math.min(1, hit / 9) });
        ball.vy = hit * bounce;
        // Striking the floor takes some of its speed along it too.
        ball.vx *= 0.8;
        ball.vz *= 0.8;
      } else {
        ball.vy = 0;
      }
    }
    if (onFloor && ball.vy === 0) {
      const speed = Math.hypot(ball.vx, ball.vz);
      const slower = Math.max(0, speed - slow * dt);
      const keep = speed > 0 ? slower / speed : 0;
      ball.vx *= keep;
      ball.vz *= keep;
      if (rolls) {
        // Rolling without slipping: about the line across the way it goes.
        ball.wx = ball.vz / WRECK.head.radius;
        ball.wz = -ball.vx / WRECK.head.radius;
      }
      ball.wy *= Math.exp(-dt * 4);
      if (slower < WRECK.head.still && !sliding) {
        ball.vx = ball.vz = 0;
        ball.wx = ball.wy = ball.wz = 0;
        ball.still = true;
      }
    }
    if (rolls) spin(ball.q, ball.wx, ball.wy, ball.wz, dt);
  }

  /**
   * How high the origin of the head (`head`) or a hat would be resting on the highest floor under its underside (its
   * points in HEAD_UNDERSIDE or HAT_UNDERSIDE, a hat's turned as it is): -Infinity where it finds none. It leaves out
   * floor higher than a lip (and the rise of its slope) over the floor under its middle, as the top of something
   * standing beside it, which it does not rest on unless its middle is over it.
   */
  private underside(ball: Ball, head: boolean): number {
    const push = this.push;
    push.x = 0;
    push.z = 0;
    const middle = this.ground(ball.x, ball.z);
    if (middle === null) return -Infinity;
    const highest = middle + WRECK.lip;
    let rest = -Infinity;
    const count = head ? HEAD_UNDERSIDE.length : HAT_UNDERSIDE.length;
    for (let i = 0; i < count; i++) {
      let x: number;
      let y: number;
      let z: number;
      if (head) [x, y, z] = HEAD_UNDERSIDE[i];
      else {
        const [across, along] = HAT_UNDERSIDE[i];
        ({ x, y, z } = turnVector(ball.q, across, (ball as Hat).low, along, this.offset));
      }
      const there = this.ground(ball.x + x, ball.z + z);
      if (there === null) continue;
      if (there > highest + Math.max(0, ball.gx * x + ball.gz * z)) {
        // The top of something standing beside it, higher than its edge there: it is pushed off, away from it.
        if (there > ball.y + y) {
          push.x -= x;
          push.z -= z;
        }
        continue;
      }
      rest = Math.max(rest, there - y);
    }
    return rest;
  }

  /**
   * Turns a hat about its crown the way it heads, and as it comes down to `level` (where it would rest on the floor
   * under it, laid to its slope), toward the slope there.
   */
  private turnHat(hat: Hat, level: number): void {
    const landing = 1 - smooth((hat.y - level) / 0.3);
    multiply(slopeTurn(hat.gx, hat.gz, landing, this.turnA), yaw(hat.heading, this.turnB), hat.q);
  }

  private emptyPose(): WreckPose {
    return {
      head: { x: 0, y: 0, z: 0, q: [0, 0, 0, 1], floor: 0 },
      body: { x: 0, y: 0, z: 0, q: [0, 0, 0, 1], heading: 0, tilt: 0, floor: 0 },
      hat: null,
    };
  }

  /** Where the pieces are now: the body's origin as it falls about its rim, laid to the slope as it comes down; the head and a hat as they are. */
  private write(out: WreckPose): void {
    const body = this.body;
    const r = WRECK.body.radius;
    // Turned over its rim, which is on the floor ahead of where it stood: the middle of its base is r behind the rim.
    const lying = slopeTurn(body.gx, body.gz, this.lying(), this.turnA);
    const ahead = r * (1 - Math.cos(body.tilt));
    const offset = turnVector(lying, -Math.sin(body.heading) * ahead, r * Math.sin(body.tilt), -Math.cos(body.heading) * ahead, this.offset);
    out.body.x = body.x + offset.x;
    out.body.y = body.y + offset.y;
    out.body.z = body.z + offset.z;
    out.body.heading = body.heading;
    out.body.tilt = body.tilt;
    out.body.floor = body.floor;
    // Laid to the slope, after the turn to the way it falls and the tip over (as three's Euler order YXZ has it).
    const tip = this.turnB;
    tip[0] = Math.sin(-body.tilt / 2);
    tip[1] = 0;
    tip[2] = 0;
    tip[3] = Math.cos(-body.tilt / 2);
    multiply(lying, multiply(yaw(body.heading, this.turnC), tip, this.turnC), out.body.q);
    out.head.x = this.head.x;
    out.head.y = this.head.y;
    out.head.z = this.head.z;
    out.head.floor = this.head.floor;
    for (let i = 0; i < 4; i++) out.head.q[i] = this.head.q[i];
    const hat = this.hat;
    if (hat) {
      out.hat ??= { x: 0, y: 0, z: 0, q: [0, 0, 0, 1], floor: 0 };
      out.hat.x = hat.x;
      out.hat.y = hat.y;
      out.hat.z = hat.z;
      out.hat.floor = hat.floor;
      for (let i = 0; i < 4; i++) out.hat.q[i] = hat.q[i];
    } else {
      out.hat = null;
    }
  }

  private copyPose(from: WreckPose, to: WreckPose): void {
    Object.assign(to.head, from.head, { q: to.head.q });
    for (let i = 0; i < 4; i++) to.head.q[i] = from.head.q[i];
    Object.assign(to.body, from.body, { q: to.body.q });
    for (let i = 0; i < 4; i++) to.body.q[i] = from.body.q[i];
    if (from.hat) {
      const hat = (to.hat ??= { x: 0, y: 0, z: 0, q: [0, 0, 0, 1], floor: 0 });
      hat.x = from.hat.x;
      hat.y = from.hat.y;
      hat.z = from.hat.z;
      hat.floor = from.hat.floor;
      for (let i = 0; i < 4; i++) hat.q[i] = from.hat.q[i];
    } else {
      to.hat = null;
    }
  }
}
