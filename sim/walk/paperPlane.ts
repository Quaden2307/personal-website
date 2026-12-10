/**
 * Paper planes, which the walker throws from the backpack (sim/walk/backpack.ts). Each one glides as a paper dart
 * does: it flies at whatever speed its wings hold it up at and sinks a metre for every few it goes, and thrown a
 * little faster than that it swoops up, slows and dives, and swoops again less each time, its nose wandering from
 * side to side, so that no two fly the same way. It comes down on the floor and slides to a stop; one that strikes
 * a wall, a roof, a person or the rock flops and flutters down instead. It lies where it came down for half a
 * minute and then fades away, as Roblox's Debris clears what is thrown.
 *
 * This is the flight's own arithmetic, under real gravity (the walker's jump keeps Roblox's): the walk
 * (sim/walk/session.ts) says what the planes fly through and draws them (sim/walk/paperPlaneView.ts). Plain
 * arithmetic, so the checks fly it without a browser (tools/sim-verify/flight-check.mjs): it imports nothing at run
 * time.
 */
import type { SolidBox } from "../core/types";

export interface PlaneVector {
  x: number;
  y: number;
  z: number;
}

/** What a paper plane flies through and comes down on. Heights in metres, world space. */
export interface PaperPlaneWorld {
  /** The floor's height at (x, z), or null where there is none to stand on (WalkToPlane.floor). */
  floor(x: number, z: number): number | null;
  /** The top of what stands on the floor at (x, z) that a plane can come down on: a lantern, a table, a head (WalkToPlane.top). */
  top?(x: number, z: number): number | null;
  /** The top of a low wall at (x, z) that a plane flying lower strikes: a balustrade (WalkToPlane.walls). */
  walls?(x: number, z: number): number | null;
  /** The clear height over the floor or the top at (x, z), where something hangs over it (WalkToPlane.headroom). */
  headroom?(x: number, z: number): number | null;
  /**
   * Whether (x, y, z) is in or against something built that is not part of the floor: a booth, a roof, the waiting
   * plane. If it is, writes the way out of it (a unit vector) into `out`.
   */
  solid?(x: number, y: number, z: number, out: PlaneVector): boolean;
  /**
   * The height of the ground round the walk where there is no floor and no top at (x, z): the slope beside a flight
   * of stairs, say (WalkToPlane.ground). One that comes off the floor comes down on it, and the rock is asked only
   * PAPER_PLANE.groundClear above it. Null where it is not known.
   */
  ground?(x: number, z: number): number | null;
  /**
   * The same as `solid` for the rock and the ground beyond the floor (the world's collision field). It is not asked
   * within PAPER_PLANE.floorClear of the floor, a top or the ground round them: there they are the truth, as a baked
   * field is too coarse for a stairway cut into rock.
   */
  rock?(x: number, y: number, z: number, out: PlaneVector): boolean;
}

/** How a paper plane flies. Metres, seconds, radians. */
export const PAPER_PLANE = {
  /** The pull of gravity (m/s²): the world's own, not Roblox's, as the flight's. */
  gravity: 9.81,
  /** The speed at which its wings hold it up (m/s): faster it climbs, slower it sinks. */
  trim: 5,
  /** Metres it goes for each metre it sinks, gliding steadily. */
  glide: 6,
  /** How fast it leaves the hand (m/s), and how far above the line of the throw it is aimed. */
  throwSpeed: 6.5,
  throwUp: 0.1,
  /** How much of the walker's own speed it takes with it. */
  carry: 0.5,
  /** Steepest up and down a throw may be aimed (radians from level). */
  steepestUp: 0.9,
  steepestDown: -0.6,
  /**
   * The widest it banks as its nose wanders, and its lean one way or the other (radians). Thrown, it keeps to the
   * line it was thrown along at first, wandering this share as much, and wanders fully after `wanderGrows` seconds.
   */
  wander: 0.15,
  lean: 0.03,
  thrownTrue: 0.15,
  wanderGrows: 3.5,
  /** How far below its middle the bottom of its fold is (m): it comes down on the floor that far above it. */
  keel: 0.025,
  /**
   * How it lies once it has come to rest: on its fold and one wing tip, which takes a roll this far onto that
   * wing, and on its nose, which takes it this far nose down (radians); its middle is then this high over the
   * floor (m). It settles so by 1/e every `settleTime` seconds. All from the dart's shape (toolModels.ts).
   */
  restRoll: 0.47,
  restPitch: -0.09,
  restHigh: 0.012,
  settleTime: 0.08,
  /** Of its speed along the floor as it comes down, how much it keeps to slide on, and how fast that slide slows (m/s²). */
  slideKeeps: 0.55,
  slideStops: 3.5,
  /** Flopping down after striking something: the fastest it falls (m/s), and how much of its speed it keeps off what it struck. */
  flutter: 2.2,
  bounce: 0.25,
  /** How long one lies where it came down before it fades (s), how long the fading takes, and the longest one stays up (s). */
  restTime: 30,
  fadeTime: 1,
  longestFlight: 45,
  /** The most planes about at once: another thrown takes the place of the oldest. */
  most: 12,
  /**
   * How far over the floor, a top or the ground round them the rock is not asked about (m, PaperPlaneWorld.rock). The
   * world's collision field is made for the flight, which it keeps clear, so near the walk it may stand some metres
   * over what is really there: at Zhangjiajie's gate the forest's crowns beside the stairs are taken in blocks that
   * reach out over the steps, up to 6.7 m above them.
   */
  floorClear: 8,
  /**
   * The same over the ground round the walk that the world gives (PaperPlaneWorld.ground), which lies lower than
   * the floor beside it: there the forest's blocks stand up to 9.6 m over the slope beside the gate's stairs.
   */
  groundClear: 12,
  /**
   * Where something standing takes the floor away (WalkToPlane.floor leaves the walker room round a booth, a stone
   * or a column), the paving goes on under there all the same: within this reach of the floor (m), a plane comes down
   * at the floor's height. No more than that, so that past the floor's open edge it does not come down on the air.
   */
  floorReach: 0.45,
  /**
   * How far from a low wall the floor beside it is looked for (m): wider than any wall is thick, with the strip that
   * keeps the walker off it. One that comes down on a wall's top tips off it toward the floor.
   */
  wallReach: 1.2,
  /** How fast one slides off the top of a low wall it came down on (m/s): too narrow to lie on, it tips off it. */
  tipOff: 1.2,
  /**
   * The least speed into what it strikes that is heard (m/s): fluttering down against a wall or the rock, it rubs
   * along it without a sound.
   */
  knock: 0.5,
  /**
   * The least speed it goes away from the rock it struck, level (m/s): off a face too steep to lie on it falls clear
   * of it, or down a steep slope bit by bit, rather than back onto the same spot again and again.
   */
  fallAway: 0.4,
  /**
   * The least upward part of the way out of the rock on which one fluttering down comes to rest (gliding, it takes a
   * floor more nearly level, PAPER_PLANE's 0.7): paper lies on a slope that steep. And how many steps running it may
   * strike the rock or something built, put back where it was each time, before it stays where it is, caught as in
   * a tree's branches: a coarse field can leave no way down that is clear of it.
   */
  settles: 0.4,
  caughtAfter: 12,
  /** The longest step its flight is worked out in (s), so that it never passes through a wall's thickness. */
  substep: 1 / 120,
} as const;

/**
 * The floor's height near (x, z), within `reach`: looked for on rings a third, two thirds and all of `reach` out,
 * eight ways round each, and the highest found on the nearest ring that has any; null if there is none so near. If
 * `way` is given, the way toward it (a level unit vector) is written into it: the middle of the ways it was found,
 * or, where it lies on both sides alike (a wall with floor either side), the one of them nearest `along`.
 */
function floorNear(world: PaperPlaneWorld, x: number, z: number, reach: number, way?: PlaneVector, along?: PlaneVector): number | null {
  for (let ring = 1; ring <= 3; ring++) {
    const out = (reach * ring) / 3;
    let found: number | null = null;
    let wx = 0;
    let wz = 0;
    let count = 0;
    let best = -Infinity;
    let bx = 0;
    let bz = 0;
    for (let k = 0; k < 8; k++) {
      const angle = (k * Math.PI) / 4;
      const cx = Math.cos(angle);
      const cz = Math.sin(angle);
      const height = world.floor(x + cx * out, z + cz * out);
      if (height === null) continue;
      if (found === null || height > found) found = height;
      wx += cx;
      wz += cz;
      count++;
      const lined = along ? cx * along.x + cz * along.z : 0;
      if (lined > best) {
        best = lined;
        bx = cx;
        bz = cz;
      }
    }
    if (found === null) continue;
    if (way) {
      const length = Math.hypot(wx, wz);
      const even = length < 0.3 * count;
      way.x = even ? bx : wx / length;
      way.y = 0;
      way.z = even ? bz : wz / length;
    }
    return found;
  }
  return null;
}

/** What a paper plane is doing: gliding, flopping down after striking something, or lying where it came down. */
export type PlaneFlight = "gliding" | "falling" | "resting";

export interface PaperPlane {
  readonly id: number;
  /** Its middle (m) and its velocity (m/s). */
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** How it lies, for drawing: heading (0 north, positive left), nose up, and right wing down (radians). */
  heading: number;
  pitch: number;
  roll: number;
  flight: PlaneFlight;
  /** Seconds since it was thrown, and since it came to rest. */
  age: number;
  still: number;
  /** How high its middle is over what it lies on, once down (m): the keel's depth, settling to PAPER_PLANE.restHigh. */
  above: number;
  /** 1 while it is about, falling to 0 as it fades away. */
  shown: number;
  /** Where it was thrown from (m). */
  readonly from: PlaneVector;
  /** Its own wandering: the phases of its two swings from side to side, its lean, and how it spins when it flops. */
  readonly phase: readonly [number, number];
  readonly lean: number;
  readonly spin: number;
  /** How it lies once it comes to rest: rolled onto one wing tip or the other (PAPER_PLANE.restRoll, either way). */
  readonly tip: number;
  /** Whether the rock was asked about where it is (PAPER_PLANE.floorClear): low over the floor it is not. */
  asked: boolean;
  /** How many steps running it has struck the rock or something built, and been put back where it was. */
  caught: number;
}

/** What happened to a paper plane in a step: it came down, or struck something on the way. */
export interface PlaneEvent {
  plane: PaperPlane;
  what: "landed" | "struck";
  /** What it came down on or struck. */
  on: "floor" | "top" | "wall" | "roof" | "solid";
  /** Where (m), and how fast it was going (m/s). */
  x: number;
  y: number;
  z: number;
  speed: number;
}

/**
 * What someone says when a paper plane strikes them, and when one comes down on their head, in turn; and the least
 * time between two of their outbursts (s), so that a flurry of planes gets one.
 */
export const PLANE_REACTIONS = {
  struck: ["Hey!", "Whoa, a paper plane!", "Nice throw!", "Oi, watch it!"],
  onHead: ["Is something on my head?", "Did something just land on me?"],
  wait: 4,
} as const;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Whether (x, y, z) is inside `box`, or within `margin` of it. If it is, writes the way out of it through its
 * nearest face (a unit vector, world space) into `out`.
 */
export function insideBox(box: Readonly<SolidBox>, x: number, y: number, z: number, margin: number, out: PlaneVector): boolean {
  const dx = x - box.x;
  const dy = y - box.y;
  const dz = z - box.z;
  const cos = Math.cos(box.heading);
  const sin = Math.sin(box.heading);
  // Into the box's own frame: +X to its right, +Y up, +Z behind it.
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  const [x0, y0, z0] = box.min;
  const [x1, y1, z1] = box.max;
  if (lx < x0 - margin || lx > x1 + margin || dy < y0 - margin || dy > y1 + margin || lz < z0 - margin || lz > z1 + margin) return false;
  // The face it is nearest to, of the six.
  const faces = [lx - x0, x1 - lx, dy - y0, y1 - dy, lz - z0, z1 - lz];
  let nearest = 0;
  for (let i = 1; i < 6; i++) if (faces[i] < faces[nearest]) nearest = i;
  const sign = nearest % 2 === 0 ? -1 : 1;
  const axis = nearest >> 1;
  if (axis === 1) {
    out.x = 0;
    out.y = sign;
    out.z = 0;
  } else if (axis === 0) {
    out.x = sign * cos;
    out.y = 0;
    out.z = -sign * sin;
  } else {
    out.x = sign * sin;
    out.y = 0;
    out.z = sign * cos;
  }
  return true;
}

/** The heading of a direction along the ground: 0 north (-z), positive turning left. */
function headingOf(x: number, z: number): number {
  return Math.atan2(-x, -z);
}

export class PaperPlanes {
  /** The planes about, oldest first. */
  readonly planes: PaperPlane[] = [];
  private nextId = 1;
  private readonly out: PlaneVector = { x: 0, y: 0, z: 0 };
  private readonly way: PlaneVector = { x: 0, y: 0, z: 0 };

  /**
   * Throws a plane from `from` (m) toward `aim` (any length): it leaves the hand at PAPER_PLANE.throwSpeed, aimed
   * a little above the line, with a share of the walker's own velocity `carry` (m/s). `random` gives numbers in
   * [0, 1) for its own way of wandering.
   */
  throw(from: PlaneVector, aim: PlaneVector, carry: PlaneVector, random: () => number): PaperPlane {
    const P = PAPER_PLANE;
    const level = Math.hypot(aim.x, aim.z);
    const heading = level > 1e-6 ? headingOf(aim.x, aim.z) : 0;
    const climb = clamp(Math.atan2(aim.y, level) + P.throwUp, P.steepestDown, P.steepestUp);
    const along = Math.cos(climb) * P.throwSpeed;
    const plane: PaperPlane = {
      id: this.nextId++,
      x: from.x,
      y: from.y,
      z: from.z,
      vx: -Math.sin(heading) * along + carry.x * P.carry,
      vy: Math.sin(climb) * P.throwSpeed + Math.max(0, carry.y) * P.carry,
      vz: -Math.cos(heading) * along + carry.z * P.carry,
      heading,
      pitch: climb,
      roll: 0,
      flight: "gliding",
      age: 0,
      still: 0,
      above: P.keel,
      shown: 1,
      from: { x: from.x, y: from.y, z: from.z },
      phase: [random() * Math.PI * 2, random() * Math.PI * 2],
      lean: (random() * 2 - 1) * P.lean,
      spin: (random() < 0.5 ? -1 : 1) * (2 + random() * 3),
      tip: (random() < 0.5 ? -1 : 1) * P.restRoll,
      asked: false,
      caught: 0,
    };
    this.planes.push(plane);
    while (this.planes.length > P.most) this.planes.shift();
    return plane;
  }

  /** Every plane gone at once, as for a visit begun again. */
  clear(): void {
    this.planes.length = 0;
  }

  /** Moves every plane on by `dt` seconds through `world`, adding what happens to `events`; the faded are taken away. */
  step(dt: number, world: PaperPlaneWorld, events: PlaneEvent[] = []): PlaneEvent[] {
    const P = PAPER_PLANE;
    for (const plane of this.planes) {
      let left = dt;
      while (left > 1e-9) {
        const part = Math.min(P.substep, left);
        left -= part;
        this.stepOne(plane, part, world, events);
      }
      plane.age += dt;
      if (plane.flight === "resting") plane.still += dt;
      // Lying long enough, or up too long, it fades away.
      const fading = plane.flight === "resting" ? plane.still - P.restTime : plane.age - P.longestFlight;
      plane.shown = fading > 0 ? Math.max(0, 1 - fading / P.fadeTime) : 1;
    }
    for (let i = this.planes.length - 1; i >= 0; i--) if (this.planes[i].shown <= 0) this.planes.splice(i, 1);
    return events;
  }

  private stepOne(plane: PaperPlane, dt: number, world: PaperPlaneWorld, events: PlaneEvent[]): void {
    const P = PAPER_PLANE;
    if (plane.flight === "resting") {
      this.slide(plane, dt, world);
      return;
    }
    const x0 = plane.x;
    const y0 = plane.y;
    const z0 = plane.z;
    if (plane.flight === "gliding") this.glide(plane, dt);
    else this.flop(plane, dt);
    plane.x += plane.vx * dt;
    plane.y += plane.vy * dt;
    plane.z += plane.vz * dt;

    const speed = Math.hypot(plane.vx, plane.vy, plane.vz);
    const walkable = world.floor(plane.x, plane.z);
    const top = walkable === null ? (world.top?.(plane.x, plane.z) ?? null) : null;
    // A low wall in the way: a balustrade, the wall beside a flight of stairs. Down onto its top from over it (or as
    // near over it as the top's rise along the stairs in a step), it tips off it, as a wall's top is too narrow to lie on.
    const wall = world.walls?.(plane.x, plane.z) ?? null;
    if (wall !== null && plane.y - P.keel < wall) {
      if (y0 - P.keel >= wall - 0.03) this.tipOff(plane, wall, world, events, speed);
      else this.strike(plane, x0, y0, z0, "wall", speed, events);
      return;
    }
    const floor = walkable ?? (top === null && wall === null ? floorNear(world, plane.x, plane.z, P.floorReach) : null);
    const ground = floor ?? top;
    if (ground !== null) {
      const under = world.floor(x0, z0) ?? world.top?.(x0, z0) ?? null;
      // Onto the floor, from wherever; onto the top of something only from above it, or else into its side.
      if (plane.y <= ground + P.keel) {
        if (floor !== null || (under !== null && Math.abs(under - ground) < 0.05) || y0 >= ground - 0.05) this.land(plane, ground, floor !== null ? "floor" : "top", speed, events);
        else this.strike(plane, x0, y0, z0, "top", speed, events);
        return;
      }
      // Up into a roof from under it: it strikes what hangs over it. Into one from the side, or down onto one from
      // above, is for what is built (`solid`, below): `headroom` says only how high its underside is, which says
      // nothing of a plane beside or over it.
      const room = world.headroom?.(plane.x, plane.z) ?? null;
      const roomBefore = room === null ? null : (world.headroom?.(x0, z0) ?? null);
      const groundBefore = roomBefore === null ? null : (world.floor(x0, z0) ?? world.top?.(x0, z0) ?? null);
      if (room !== null && plane.y > ground + room - 0.03 && roomBefore !== null && groundBefore !== null && y0 <= groundBefore + roomBefore - 0.03 + 1e-6) {
        plane.y = Math.min(y0, ground + room - 0.03);
        plane.vy = -Math.abs(plane.vy) * P.bounce;
        plane.vx *= P.bounce;
        plane.vz *= P.bounce;
        plane.flight = "falling";
        events.push({ plane, what: "struck", on: "roof", x: plane.x, y: plane.y, z: plane.z, speed });
        return;
      }
    }
    // Off the walk, the ground round it, where the world says where that is: it comes down there.
    const beyond = ground === null ? (world.ground?.(plane.x, plane.z) ?? null) : null;
    if (beyond !== null && plane.y <= beyond + P.keel) {
      this.land(plane, beyond, "solid", speed, events);
      return;
    }
    // The rock is asked only well above the floor, a top or the ground round them.
    const clear = ground !== null ? ground + P.floorClear : beyond !== null ? beyond + P.groundClear : null;
    const rockAsked = clear === null || plane.y > clear;
    const askedBefore = plane.asked;
    plane.asked = rockAsked;
    const out = this.out;
    const built = world.solid?.(plane.x, plane.y, plane.z, out) ?? false;
    const rocky = !built && rockAsked && (world.rock?.(plane.x, plane.y, plane.z, out) ?? false);
    if (!built && !rocky) {
      plane.caught = 0;
      return;
    }
    // Come down on ground that faces up, off the floor: the plateau, a slope, a roof; fluttering down, on a steeper
    // one too. Or caught where it has struck the same spot step after step.
    const settles = plane.flight === "falling" ? P.settles : 0.7;
    if ((out.y > settles && (built || askedBefore)) || plane.caught >= P.caughtAfter) {
      plane.y += P.keel * Math.max(0, out.y);
      this.land(plane, plane.y - P.keel, "solid", speed, events);
      return;
    }
    plane.caught++;
    if (rocky && !askedBefore) {
      // In the rock as soon as it is asked about, coming from low over the floor where it was not: that is the side of
      // the rock there, however the field leans, as a coarse field may stand over the floor's edge.
      this.strike(plane, x0, y0, z0, "solid", speed, events);
      plane.asked = askedBefore;
      return;
    }
    this.strike(plane, x0, y0, z0, "solid", speed, events, out);
    plane.asked = askedBefore;
    // Away from what it struck, if only a little, so that it falls clear of it rather than back onto the same spot.
    const level = Math.hypot(out.x, out.z);
    if (level > 1e-6) {
      const away = (plane.vx * out.x + plane.vz * out.z) / level;
      if (away < P.fallAway) {
        plane.vx += ((P.fallAway - away) * out.x) / level;
        plane.vz += ((P.fallAway - away) * out.z) / level;
      }
    }
    // Back where it was, it is never left inside what was built: out of it the nearest way, if it was in it already.
    if (built) {
      for (let i = 0; i < 20 && world.solid?.(plane.x, plane.y, plane.z, out); i++) {
        plane.x += out.x * 0.05;
        plane.y += out.y * 0.05;
        plane.z += out.z * 0.05;
      }
    }
  }

  /**
   * It came down on the top of a low wall: it tips off it, toward the floor beside it if there is floor near (or else
   * on the way it was going), and falls from there. Heard only if it came down hard enough.
   */
  private tipOff(plane: PaperPlane, wall: number, world: PaperPlaneWorld, events: PlaneEvent[], speed: number): void {
    const P = PAPER_PLANE;
    const way = this.way;
    // The way it was going, level: where the floor is on both sides alike, it goes on over to that side.
    const level = Math.hypot(plane.vx, plane.vz);
    const going = this.out;
    going.x = level > 1e-6 ? plane.vx / level : 1;
    going.y = 0;
    going.z = level > 1e-6 ? plane.vz / level : 0;
    if (floorNear(world, plane.x, plane.z, P.wallReach, way, going) === null) {
      way.x = going.x;
      way.z = going.z;
    }
    if (-plane.vy > P.knock) events.push({ plane, what: "struck", on: "wall", x: plane.x, y: plane.y, z: plane.z, speed });
    plane.y = wall + P.keel;
    plane.vx = way.x * P.tipOff;
    plane.vy = 0;
    plane.vz = way.z * P.tipOff;
    plane.flight = "falling";
  }

  /** A step of gliding: lift across the way it flies, banked as its nose wanders, and drag along it, both growing with its speed squared. */
  private glide(plane: PaperPlane, dt: number): void {
    const P = PAPER_PLANE;
    const speed = Math.hypot(plane.vx, plane.vy, plane.vz);
    const level = Math.hypot(plane.vx, plane.vz);
    if (level > 0.05) plane.heading = headingOf(plane.vx, plane.vz);
    const t = plane.age;
    const grown = Math.min(1, t / P.wanderGrows);
    const free = P.thrownTrue + (1 - P.thrownTrue) * grown * grown * (3 - 2 * grown);
    const bank = clamp(free * (plane.lean + P.wander * (0.65 * Math.sin(0.83 * t + plane.phase[0]) + 0.35 * Math.sin(2.1 * t + plane.phase[1]))), -0.6, 0.6);
    plane.roll = bank + 0.05 * Math.sin(43 * t + plane.phase[1]);
    if (speed > 1e-6) {
      const fx = plane.vx / speed;
      const fy = plane.vy / speed;
      const fz = plane.vz / speed;
      // Its right, level, and its up, across the way it flies: lift leans toward the right as it banks right.
      const rx = Math.cos(plane.heading);
      const rz = -Math.sin(plane.heading);
      const ux = -rz * fy;
      const uy = rz * fx - rx * fz;
      const uz = rx * fy;
      const ul = Math.hypot(ux, uy, uz) || 1;
      const cos = Math.cos(bank) / ul;
      const sin = Math.sin(bank);
      const q = (speed / P.trim) ** 2 * P.gravity;
      const lift = q;
      const drag = q / P.glide;
      plane.vx += (ux * cos + rx * sin) * lift * dt - fx * drag * dt;
      plane.vy += uy * cos * lift * dt - fy * drag * dt;
      plane.vz += (uz * cos + rz * sin) * lift * dt - fz * drag * dt;
      plane.pitch = Math.atan2(plane.vy, level);
    }
    plane.vy -= P.gravity * dt;
  }

  /** A step of flopping down: it falls no faster than a fluttering sheet, drifts to a stop and turns over and over. */
  private flop(plane: PaperPlane, dt: number): void {
    const P = PAPER_PLANE;
    plane.vy -= P.gravity * dt;
    // Drag that holds the fall to P.flutter, and stops the drift along the ground as quickly.
    const k = P.gravity / (P.flutter * P.flutter);
    const speed = Math.hypot(plane.vx, plane.vy, plane.vz);
    const slow = 1 / (1 + k * speed * dt);
    plane.vx *= slow;
    plane.vy *= slow;
    plane.vz *= slow;
    plane.heading += plane.spin * dt;
    plane.pitch = -0.5 + 0.3 * Math.sin(plane.age * 6 + plane.phase[0]);
    plane.roll = 0.7 * Math.sin(plane.age * 4.5 + plane.phase[1]);
  }

  /** It comes down at height `ground` and slides on, or lies where it fell if it was flopping. */
  private land(plane: PaperPlane, ground: number, on: PlaneEvent["on"], speed: number, events: PlaneEvent[]): void {
    const P = PAPER_PLANE;
    plane.y = ground + P.keel;
    plane.above = P.keel;
    // Only the floor and a top are known well enough to slide along: on a roof, the rock or the ground round the walk it lies where it came down.
    const keeps = plane.flight === "gliding" && on !== "solid" ? P.slideKeeps : 0;
    plane.vx *= keeps;
    plane.vz *= keeps;
    plane.vy = 0;
    plane.flight = "resting";
    plane.still = 0;
    events.push({ plane, what: "landed", on, x: plane.x, y: plane.y, z: plane.z, speed });
  }

  /** It struck something: back to where it was, bounced off it, and flopping down from there. */
  private strike(plane: PaperPlane, x0: number, y0: number, z0: number, on: PlaneEvent["on"], speed: number, events: PlaneEvent[], normal?: PlaneVector): void {
    const P = PAPER_PLANE;
    // Heard if it came at it hard enough: into a surface, or along the ground into something standing up.
    const into = normal ? -(plane.vx * normal.x + plane.vy * normal.y + plane.vz * normal.z) : Math.hypot(plane.vx, plane.vz);
    if (into > P.knock) events.push({ plane, what: "struck", on, x: plane.x, y: plane.y, z: plane.z, speed });
    plane.x = x0;
    plane.y = y0;
    plane.z = z0;
    if (normal) {
      // Off a surface: what went into it comes back out, weaker.
      const into = plane.vx * normal.x + plane.vy * normal.y + plane.vz * normal.z;
      if (into < 0) {
        plane.vx -= 2 * into * normal.x;
        plane.vy -= 2 * into * normal.y;
        plane.vz -= 2 * into * normal.z;
      }
    } else {
      // Off something standing up: back the way it came along the ground.
      plane.vx = -plane.vx;
      plane.vz = -plane.vz;
    }
    plane.vx *= P.bounce;
    plane.vy = Math.min(plane.vy, 0) * P.bounce;
    plane.vz *= P.bounce;
    plane.flight = "falling";
  }

  /** A plane down on the floor slides to a stop, over the floor's rises and falls, and no further than the floor goes. */
  private slide(plane: PaperPlane, dt: number, world: PaperPlaneWorld): void {
    const P = PAPER_PLANE;
    // It settles onto its nose and one wing tip, and so a little lower (PAPER_PLANE.restRoll).
    const under = plane.y - plane.above;
    const settle = 1 - Math.exp(-dt / P.settleTime);
    plane.pitch += (P.restPitch - plane.pitch) * settle;
    plane.roll += (plane.tip - plane.roll) * settle;
    plane.above += (P.restHigh - plane.above) * settle;
    plane.y = under + plane.above;
    const speed = Math.hypot(plane.vx, plane.vz);
    if (speed < 1e-4) {
      plane.vx = 0;
      plane.vz = 0;
      return;
    }
    const slower = Math.max(0, speed - P.slideStops * dt) / speed;
    plane.vx *= slower;
    plane.vz *= slower;
    const x = plane.x + plane.vx * dt;
    const z = plane.z + plane.vz * dt;
    const ground = world.floor(x, z) ?? world.top?.(x, z) ?? null;
    const wall = world.walls?.(x, z) ?? null;
    // Off the edge of what it lies on, down onto the floor beside it (off a table, a lantern's cap): it falls.
    if (ground !== null && ground < under - 0.05 && (wall === null || under >= wall)) {
      plane.x = x;
      plane.z = z;
      plane.vy = 0;
      plane.flight = "falling";
      return;
    }
    // At the floor's edge, a step up it cannot slide up, or a low wall, it stops.
    if (ground === null || ground > under + 0.05 || (wall !== null && under < wall)) {
      plane.vx = 0;
      plane.vz = 0;
      return;
    }
    plane.x = x;
    plane.z = z;
    plane.y = ground + plane.above;
  }
}
