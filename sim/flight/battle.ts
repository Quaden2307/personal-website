/**
 * What is fired in a battle, by the same clock as everything else on a course (course.ts): flak that bursts in a marked place, the
 * guns of a ship fired along a line, searchlights that sweep, and fighters that come down at the pilot and fire. Each says
 * where it is and what of it can be touched at a moment; battleView.ts draws them by these same functions.
 *
 * A fighter is aimed, and by this rule alone, so that a run flown again is met by it again in the same way: at the moment its
 * warning begins it takes where the pilot is and how fast, and lays its line of fire through where the pilot would be as
 * the warning ends. After that the line never moves. Who flies straight on is hit; who turns, climbs, dives, brakes or
 * speeds up is missed.
 *
 * Only arithmetic.
 */
import type { CollisionField, CourseBroadside, CourseFighter, CourseFlak, CourseHazard, CourseSearchlight, Vec3Like } from "../core/types";

export const BATTLE = {
  /** A burst of flak: how long it takes to grow to its full size, and to thin out at the end of its time (s). */
  flak: { grows: 0.15, thins: 0.4 },
  /** A searchlight: how wide its beam is at the lamp (m, half), what being caught costs (s), and how long until it can cost again, after that or after being put back (s). */
  light: { lamp: 1.6, cost: 2, again: 4 },
  /**
   * A fighter: how far from where it aims it is as it opens fire (m along its line), how fast it comes (m/s), how steeply
   * down (radians), how far past where it aims its fire goes (m), how soon after the vehicle was put back it may take aim (s),
   * how hard it pulls up after firing (m/s2), over and back up the way it came, and how long after that it is gone (s).
   */
  fighter: { far: 440, speed: 110, steep: 0.35, past: 170, spares: 3, pull: 180, leaves: 2.6 },
} as const;

type Cycle = CourseFlak["cycle"];

/** Seconds since the last time round of a cycle ended: in the last `standing` of it there is danger, and in the `warning` before that it is told. */
const since = ({ period, phase }: Cycle, time: number) => {
  const turn = time / period + phase;
  return (turn - Math.floor(turn)) * period;
};
/** Seconds since the danger began: below nought before it, down to minus `warning` while it is told. */
export const firing = (cycle: Cycle, time: number) => since(cycle, time) - (cycle.period - cycle.standing);

/** How far out from its middle a burst of flak reaches at a moment, 0 to 1. */
export function burstAt({ cycle }: Pick<CourseFlak, "cycle">, time: number): number {
  const on = firing(cycle, time);
  if (on < 0) return 0;
  return Math.min(1, Math.sqrt(on / BATTLE.flak.grows), (cycle.standing - on) / BATTLE.flak.thins);
}

/** Which way a searchlight points at a moment, a unit long. Writes into `out` and returns it. */
export function beamAt({ heading, sweep, tilt, period, phase }: CourseSearchlight, time: number, out: Vec3Like): Vec3Like {
  const way = heading + sweep * Math.sin(2 * Math.PI * (time / period + phase));
  out.x = -Math.sin(way) * Math.cos(tilt);
  out.y = Math.sin(tilt);
  out.z = -Math.cos(way) * Math.cos(tilt);
  return out;
}

/** Whether a place is in a searchlight's beam at a moment. */
export function inBeam(light: CourseSearchlight, time: number, { x, y, z }: Vec3Like): boolean {
  const { position, radius, long } = light;
  const dx = x - position[0];
  const dy = y - position[1];
  const dz = z - position[2];
  const { x: bx, y: by, z: bz } = beamAt(light, time, way);
  const along = dx * bx + dy * by + dz * bz;
  if (along < 0 || along > long) return false;
  const off = Math.hypot(dx - bx * along, dy - by * along, dz - bz * along);
  return off < BATTLE.light.lamp + ((radius - BATTLE.light.lamp) * along) / long;
}

/** Where a fighter has aimed, and when: the clock as its warning began, or -1 for not at all this time. */
export interface Aim extends Vec3Like {
  at: number;
  /** The way its fire goes, a unit long. */
  dx: number;
  dy: number;
  dz: number;
  /** From which side of the pilot it comes (radians, to the left of ahead). */
  from: number;
}
export const noAim = (): Aim => ({ at: -1, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, from: 0 });

/** Whether there is nothing solid between two places. */
export type Clear = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => boolean;

/** Whether nothing solid is within this of a straight way (m): room for a fighter to come down it. */
const ROOM = 9;
export function clearWay(solid: CollisionField | undefined, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  if (!solid) return true;
  const long = Math.hypot(bx - ax, by - ay, bz - az);
  // As far at a time as there is room for: the field never says there is more than there is.
  for (let at = 0; at < long; ) {
    const share = at / long;
    const room = solid.distance(ax + (bx - ax) * share, ay + (by - ay) * share, az + (bz - az) * share);
    if (room < ROOM) return false;
    at += Math.max(4, room - ROOM);
  }
  return true;
}

/**
 * Lets a fighter take aim if its warning began in the step just made, in which the vehicle went in a straight line from one
 * point to the other while the clock went from `before` to `after`. It comes from its own side, or where rock is in the way from the other one, or not at all.
 */
export function takeAim(fighter: CourseFighter, before: number, after: number, from: Vec3Like, to: Vec3Like, putBack: number, clear: Clear | null, out: Aim): boolean {
  const { position, radius, bearing, cycle } = fighter;
  const { far, speed, steep, spares } = BATTLE.fighter;
  const warns = cycle.period - cycle.standing - cycle.warning;
  const at = (Math.floor((after - warns) / cycle.period + cycle.phase) - cycle.phase) * cycle.period + warns;
  if (at <= before || at > after || at < putBack + spares) return false;
  const dt = after - before;
  const share = (at - before) / dt;
  const vx = (to.x - from.x) / dt;
  const vy = (to.y - from.y) / dt;
  const vz = (to.z - from.z) / dt;
  const x = from.x + (to.x - from.x) * share;
  const y = from.y + (to.y - from.y) * share;
  const z = from.z + (to.z - from.z) * share;
  if (Math.hypot(x - position[0], y - position[1], z - position[2]) > radius || Math.hypot(vx, vz) < 1) return false;
  const heading = Math.atan2(-vx, -vz);
  out.x = x + vx * cycle.warning;
  out.y = y + vy * cycle.warning;
  out.z = z + vz * cycle.warning;
  const out0 = far + speed * cycle.warning;
  for (const side of bearing === 0 || Math.abs(bearing) === Math.PI ? ONE_WAY : EITHER_WAY) {
    out.from = bearing * side;
    out.dx = Math.sin(heading + out.from) * Math.cos(steep);
    out.dy = -Math.sin(steep);
    out.dz = Math.cos(heading + out.from) * Math.cos(steep);
    if (clear && !clear(out.x - out.dx * out0, out.y - out.dy * out0, out.z - out.dz * out0, out.x - out.dx * 15, out.y - out.dy * 15, out.z - out.dz * 15)) continue;
    out.at = at;
    return true;
  }
  return false;
}
const ONE_WAY = [1] as const;
const EITHER_WAY = [1, -1] as const;

/** Where a fighter is at a moment, for as long as it is there at all. */
export interface FighterAt extends Vec3Like {
  /** Seconds since its danger began, as `firing`. */
  on: number;
  /** How much of it is there, 0 to 1: it comes out of smoke and goes away into cloud. */
  shown: number;
}

/** Where a fighter that has aimed is at `time` on the clock. Writes into `out` and returns it. */
export function fighterAt({ cycle }: CourseFighter, aim: Aim, time: number, out: FighterAt): FighterAt {
  const { far, speed, pull, leaves } = BATTLE.fighter;
  const on = time - aim.at - cycle.warning;
  const gone = on - cycle.standing;
  out.on = on;
  out.shown = aim.at < 0 || on < -cycle.warning || gone > leaves ? 0 : Math.min(1, (on + cycle.warning) / 0.25, (leaves - gone) / 1.2);
  // Down its line for as long as it fires, then up and over in half a loop and back up the line: it turns away sooner than any pilot can get to it.
  const wide = (speed * speed) / pull;
  const turned = Math.min(Math.PI, Math.max(0, gone * speed) / wide);
  const short = far - speed * Math.min(on, cycle.standing) - wide * Math.sin(turned) + Math.max(0, gone * speed - Math.PI * wide);
  const over = wide * (1 - Math.cos(turned));
  const level = Math.hypot(aim.dx, aim.dz);
  // `over` is square to its line, on the upper side.
  out.x = aim.x - aim.dx * short - (aim.dx * aim.dy * over) / level;
  out.y = aim.y - aim.dy * short + level * over;
  out.z = aim.z - aim.dz * short - (aim.dz * aim.dy * over) / level;
  return out;
}

/** How near the middle of a line of fire a point is that is beside it, or Infinity past its ends. */
function offLine(x: number, y: number, z: number, ax: number, ay: number, az: number, dx: number, dy: number, dz: number, long: number): number {
  const along = Math.min(long, Math.max(0, (x - ax) * dx + (y - ay) * dy + (z - az) * dz));
  return Math.hypot(x - ax - dx * along, y - ay - dy * along, z - az - dz * along);
}

export type Fired = CourseFlak | CourseBroadside | CourseFighter;
export const isFired = (hazard: CourseHazard): hazard is Fired => hazard.kind === "flak" || hazard.kind === "broadside" || hazard.kind === "fighter";

/** How near a place is to what can be touched of something fired at a moment: below nought in it, and Infinity while nothing is there. */
export function offFired(hazard: Fired, aim: Aim | null, time: number, x: number, y: number, z: number): number {
  const { position: p, radius } = hazard;
  if (hazard.kind === "flak") {
    const size = burstAt(hazard, time);
    return size > 0 ? Math.hypot(x - p[0], y - p[1], z - p[2]) - radius * size : Infinity;
  }
  if (hazard.kind === "broadside") {
    if (firing(hazard.cycle, time) < 0) return Infinity;
    const { to } = hazard;
    const long = Math.hypot(to[0] - p[0], to[1] - p[1], to[2] - p[2]);
    return offLine(x, y, z, p[0], p[1], p[2], (to[0] - p[0]) / long, (to[1] - p[1]) / long, (to[2] - p[2]) / long, long) - radius;
  }
  if (!aim || aim.at < 0) return Infinity;
  const on = time - aim.at - hazard.cycle.warning;
  if (on < 0 || on >= hazard.cycle.standing) return Infinity;
  const { far, speed, past } = BATTLE.fighter;
  const short = far - speed * on;
  return offLine(x, y, z, aim.x - aim.dx * short, aim.y - aim.dy * short, aim.z - aim.dz * short, aim.dx, aim.dy, aim.dz, short + past) - FIRE;
}
/** How far from the middle of its line a fighter's rounds go (m). */
export const FIRE = 4.5;

/** Whether a vehicle that goes in a straight line from one point to the other between two moments comes nearer than `near` to something fired: looked at each half metre of its way. */
export function meets(hazard: Fired, aim: Aim | null, near: number, before: number, after: number, fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): boolean {
  const pieces = Math.max(1, Math.ceil(Math.hypot(toX - fromX, toY - fromY, toZ - fromZ) * 2), Math.ceil((after - before) * 120));
  for (let i = 0; i <= pieces; i++) {
    const t = i / pieces;
    if (offFired(hazard, aim, before + (after - before) * t, fromX + (toX - fromX) * t, fromY + (toY - fromY) * t, fromZ + (toZ - fromZ) * t) < near) return true;
  }
  return false;
}

/** Scratch, so that a step allocates nothing. */
const way = { x: 0, y: 0, z: 0 };
