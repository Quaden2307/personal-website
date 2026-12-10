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
   * The same for the rock and the ground beyond the floor (the world's collision field). It is not asked within
   * PAPER_PLANE.floorClear of the floor or a top: there the floor is the truth, as a baked field is too coarse for
   * a stairway cut into rock.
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
  /** How far over the floor or a top the rock is not asked about (m, PaperPlaneWorld.rock). */
  floorClear: 2,
  /** The longest step its flight is worked out in (s), so that it never passes through a wall's thickness. */
  substep: 1 / 120,
} as const;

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
    const floor = world.floor(plane.x, plane.z);
    const top = floor === null ? (world.top?.(plane.x, plane.z) ?? null) : null;
    const ground = floor ?? top;
    // A low wall in the way: a balustrade.
    const wall = world.walls?.(plane.x, plane.z) ?? null;
    if (wall !== null && plane.y < wall) {
      this.strike(plane, x0, y0, z0, "wall", speed, events);
      return;
    }
    if (ground !== null) {
      const under = world.floor(x0, z0) ?? world.top?.(x0, z0) ?? null;
      // Onto the floor, from wherever; onto the top of something only from above it, or else into its side.
      if (plane.y <= ground + P.keel) {
        if (floor !== null || (under !== null && Math.abs(under - ground) < 0.05) || y0 >= ground - 0.05) this.land(plane, ground, floor !== null ? "floor" : "top", speed, events);
        else this.strike(plane, x0, y0, z0, "top", speed, events);
        return;
      }
      // Under a roof or the arch: it strikes what hangs over it.
      const room = world.headroom?.(plane.x, plane.z) ?? null;
      if (room !== null && plane.y > ground + room - 0.03) {
        plane.y = Math.min(y0, ground + room - 0.03);
        plane.vy = -Math.abs(plane.vy) * P.bounce;
        plane.vx *= P.bounce;
        plane.vz *= P.bounce;
        plane.flight = "falling";
        events.push({ plane, what: "struck", on: "roof", x: plane.x, y: plane.y, z: plane.z, speed });
        return;
      }
    }
    const out = this.out;
    const rockAsked = ground === null || plane.y > ground + P.floorClear;
    if (world.solid?.(plane.x, plane.y, plane.z, out) || (rockAsked && world.rock?.(plane.x, plane.y, plane.z, out))) {
      // Come down on ground that faces up, off the floor: the plateau, a slope; anything steeper it strikes.
      if (out.y > 0.7) {
        plane.y += P.keel * out.y;
        this.land(plane, plane.y - P.keel, "solid", speed, events);
      } else {
        this.strike(plane, x0, y0, z0, "solid", speed, events, out);
      }
    }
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
    const keeps = plane.flight === "gliding" ? P.slideKeeps : 0;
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
    events.push({ plane, what: "struck", on, x: plane.x, y: plane.y, z: plane.z, speed });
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
