/**
 * The plane's run from where it waits at the gate to the gate's takeoff
 * point: along the ground, gathering speed, and up into the air toward the
 * end. Plain arithmetic, so tools/sim-verify/flight-check.mjs can run it
 * without a browser.
 *
 * The flight model cannot do this itself: the ground is rock to it, and it
 * never flies slower than the vehicle's slowest speed. So the run is laid out
 * beforehand, as a straight line with a time for every place on it, and
 * followed like a rail (sim/flight/session.ts). At its end the plane is at the
 * takeoff point, at speed, nose up, and the flight model takes it from there.
 *
 * As a pilot does, the run raises the nose a little before the wheels leave the
 * ground (ROTATE over ROTATE_TIME), so that the plane lifts off nose up and then
 * climbs into the attitude it was raised to: the nose comes back along the
 * path by the end of the run, where the flight model takes over.
 *
 * A run is only laid out where the gate allows one: the takeoff point far
 * enough straight ahead, level ground under the wheels for the first part of
 * the way, nobody and nothing standing on that ground, and no rock in the way.
 * Where it does not, `planTakeoff` says why, and the plane leaves from the
 * takeoff point at once.
 */
import type { CollisionField, SpawnPoint } from "../core/types";

/** A run laid out: where it goes, and how long it takes. */
export interface TakeoffRun {
  /** Where the plane's own origin is as it waits, and where it is at the end of the run (m). */
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  /** The heading of the line run along, and the heading flown from its end (radians: 0 north, positive left). */
  heading: number;
  endHeading: number;
  /** How far it is across the ground (m), and how far up (m). */
  length: number;
  rise: number;
  /** The share of the way along at which the wheels leave the ground. */
  lift: number;
  /** How far along the run the level ground goes on under the wheels (m): the whole way where the gate gives no floor. */
  groundLength: number;
  /** Speed across the ground at the end (m/s). */
  speed: number;
  /** Seconds from standing still to the end. */
  duration: number;
  /** Seconds from standing still to the wheels leaving the ground. */
  liftTime: number;
}

/** Where the plane is at one moment of a run. */
export interface TakeoffMoment {
  x: number;
  y: number;
  z: number;
  /**
   * Radians, as the flight state's: yaw 0 north and positive left, pitch positive nose up. The nose is along the
   * path, `climb`, but for the stretch around the wheels leaving the ground, where it is raised above it.
   */
  yaw: number;
  pitch: number;
  /** How steeply the path climbs here (radians): the way the plane is going, as against the way its nose points. */
  climb: number;
  /** Speed across the ground (m/s). */
  speed: number;
  /** 0 while the wheels are on the ground, rising to 1 at the end of the run. */
  airborne: number;
  /** The share of the run's time that has passed, 0 to 1. */
  done: number;
}

export interface TakeoffSite {
  /** Where the plane's own origin is as it waits (m), and which way it faces (radians). */
  parked: { x: number; y: number; z: number; heading: number };
  /** The height of the ground its wheels stand on (m). */
  ground: number;
  /** Where the flight is to begin, as the world gives it. */
  takeoff: SpawnPoint;
  /** The vehicle's cruise speed, flown from a takeoff point that names no speed, and the slowest it flies (m/s). */
  cruiseSpeed: number;
  slowestSpeed: number;
  /** Half the wing span (m), for the room the run needs to either side. */
  halfSpan: number;
  /**
   * The walk's floor (WalkToPlane.floor): the ground the wheels can run along, with gaps where people and things
   * stand on it. Without it the ground is taken to go all the way, with nothing on it.
   */
  floor?: (x: number, z: number) => number | null;
  /** The world's rock. Without it nothing is taken to stand in the way. */
  collision?: CollisionField | null;
}

const DEG = Math.PI / 180;
/** The takeoff point must lie this nearly straight ahead of the waiting plane, and be flown from this nearly straight on (radians). */
const STRAIGHT = 6 * DEG;
/** The hardest the plane gathers speed along the run (m/s²). */
const HARDEST = 26;
/** The run must end at least this much faster than the slowest the vehicle flies. */
const FAST_ENOUGH = 1.2;
/** The climb takes at least this many metres across the ground for each metre it rises, so it ends no steeper than about 14 degrees. */
const CLIMB_RUN = 8;
/** The climb takes at least and at most these shares of the way. */
const CLIMB_LEAST = 0.35;
const CLIMB_MOST = 0.85;
/** The wheels stay on the ground for at least this share of the way, and leave it this far (m) before the ground ends. */
const GROUND_LEAST = 0.15;
const BEFORE_EDGE = 2;
/** The steepest the run may end (radians). */
const STEEPEST = 25 * DEG;
/** The pilot raises the nose this far above the path (radians) over this many seconds before the wheels leave the ground. */
const ROTATE = 6 * DEG;
const ROTATE_TIME = 0.6;
/** The floor is not looked at for this far (m) ahead of where the plane waits: there it has gaps in the plane's own outline. */
const UNDER_PLANE = 7;
/** The floor counts as level ground for the wheels within this (m) of the height they stand at. */
const LEVEL = 0.2;
/** The wheels and the body need level ground this far (m) to either side of the line. It is looked for every this many metres, along and across. */
const TRACK = 2;
const LOOK_EVERY = 0.5;
/** Where the ground stops and is there again within this far (m), something stands on it (a person, a booth): the ground has not ended. */
const STANDS = 8;
/** Rock must be at least this far (m) from the plane's middle and from both wing tips all along the run, the tips taken this much (m) wider. */
const CLEAR = 0.5;
const TIP_ROOM = 1;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Keeps an angle within -π to π. */
function wrap(angle: number): number {
  const turn = Math.PI * 2;
  return angle - turn * Math.floor((angle + Math.PI) / turn);
}

/** The share of the way done after the share `t` of the time: speed follows a smooth step from rest, so it is gathered gently at both ends. */
const alongAt = (t: number) => t * t * t * (2 - t);

/** The share of the time at which the share `along` of the way is done: the way back from alongAt, which only ever grows. */
function timeAt(along: number): number {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (alongAt(middle) < along) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** How high above where it started the plane is at the share `along` of the way (m), and how steeply it climbs there (rise over run). */
function climbAt(run: TakeoffRun, along: number): { height: number; slope: number; airborne: number } {
  const airborne = clamp((along - run.lift) / (1 - run.lift), 0, 1);
  return {
    height: run.rise * airborne * airborne,
    slope: (2 * run.rise * airborne) / ((1 - run.lift) * run.length),
    airborne,
  };
}

/**
 * Lays out the run from the waiting plane to the takeoff point, or says in a few words why this gate has none.
 */
export function planTakeoff(site: TakeoffSite): TakeoffRun | string {
  const { parked, takeoff } = site;
  const [toX, toY, toZ] = takeoff.position;
  const dx = toX - parked.x;
  const dz = toZ - parked.z;
  const length = Math.hypot(dx, dz);
  if (length < 1) return "the takeoff point is where the plane waits";
  const heading = Math.atan2(-dx, -dz);
  const offNose = Math.abs(wrap(heading - parked.heading));
  if (offNose > STRAIGHT) return `the takeoff point lies ${Math.round(offNose / DEG)}° off the way the plane faces`;
  const offLine = Math.abs(wrap(takeoff.heading - heading));
  if (offLine > STRAIGHT) return `the flight leaves the takeoff point ${Math.round(offLine / DEG)}° off the line to it`;
  const rise = toY - parked.y;
  if (rise < 0) return "the takeoff point is lower than the waiting plane";

  // Speed follows a smooth step, whose steepest part is one and a half times the average.
  const speed = Math.min(takeoff.speed ?? site.cruiseSpeed, Math.sqrt((2 * HARDEST * length) / 1.5));
  if (speed < site.slowestSpeed * FAST_ENOUGH) return `${Math.round(length)} m is too short a run to reach flying speed`;

  // How far the level ground goes on under the wheels: looked for along the line and along lines beside it, as wide
  // as the wheels and the body need, from just ahead of the plane's own outline. It ends at the nearest place on any
  // of the lines where it stops for good.
  let groundEnd = length;
  if (site.floor) {
    const floor = site.floor;
    const alongX = dx / length;
    const alongZ = dz / length;
    const level = (far: number, aside: number) => {
      const height = floor(parked.x + alongX * far - alongZ * aside, parked.z + alongZ * far + alongX * aside);
      return height !== null && Math.abs(height - site.ground) <= LEVEL;
    };
    for (let aside = -TRACK; aside <= TRACK + 1e-9; aside += LOOK_EVERY) {
      let far = Math.min(UNDER_PLANE, length);
      while (far <= length && level(far, aside)) far += LOOK_EVERY;
      if (far > length) continue;
      for (let on = far + LOOK_EVERY; on <= Math.min(length, far + STANDS); on += LOOK_EVERY) {
        if (level(on, aside)) return `something stands on the ground ${Math.round(far)} m along the run`;
      }
      groundEnd = Math.min(groundEnd, far);
    }
  }
  const climb = clamp((CLIMB_RUN * rise) / length, CLIMB_LEAST, CLIMB_MOST);
  const lift = Math.min(1 - climb, (groundEnd - BEFORE_EDGE) / length);
  if (lift < GROUND_LEAST) return "there is too little level ground ahead of the plane to run along";
  if (Math.atan((2 * rise) / ((1 - lift) * length)) > STEEPEST) return "the takeoff point is too high above the gate for the run to climb to";

  const run: TakeoffRun = {
    from: { x: parked.x, y: parked.y, z: parked.z },
    to: { x: toX, y: toY, z: toZ },
    heading,
    endHeading: takeoff.heading,
    length,
    rise,
    lift,
    groundLength: groundEnd,
    speed,
    duration: (2 * length) / speed,
    liftTime: 0,
  };
  run.liftTime = timeAt(lift) * run.duration;

  // Nothing may stand in the way of the body or of either wing tip, at the height the plane's middle goes along.
  if (site.collision) {
    const acrossX = -dz / length;
    const acrossZ = dx / length;
    const reach = site.halfSpan + TIP_ROOM;
    for (let far = 0; far <= length; far += 2) {
      const along = far / length;
      const x = parked.x + dx * along;
      const z = parked.z + dz * along;
      const y = parked.y + climbAt(run, along).height;
      for (const side of [-1, 0, 1]) {
        if (site.collision.distance(x + acrossX * reach * side, y, z + acrossZ * reach * side) < CLEAR) {
          return `rock stands in the way ${Math.round(far)} m along the run`;
        }
      }
    }
  }
  return run;
}

/** Where the plane is `seconds` into a run. Writes into `out` and returns it. Before the start it stands at the start, and after the end it is at the end. */
export function takeoffAt(run: TakeoffRun, seconds: number, out: TakeoffMoment): TakeoffMoment {
  const t = clamp(seconds / run.duration, 0, 1);
  const along = alongAt(t);
  const { height, slope, airborne } = climbAt(run, along);
  out.x = run.from.x + (run.to.x - run.from.x) * along;
  out.y = run.from.y + height;
  out.z = run.from.z + (run.to.z - run.from.z) * along;
  // Along the line for most of the way, turning onto the heading flown from its end over the last part.
  out.yaw = wrap(run.heading + wrap(run.endHeading - run.heading) * smoothstep(0.6, 1, along));
  out.climb = Math.atan(slope);
  // The nose comes up over ROTATE_TIME before the wheels leave the ground, and back along the path as it climbs.
  const raised = airborne > 0 ? 1 - smoothstep(0, 1, airborne) : smoothstep(run.liftTime - ROTATE_TIME, run.liftTime, seconds);
  out.pitch = out.climb + ROTATE * raised;
  out.speed = run.speed * t * t * (3 - 2 * t);
  out.airborne = airborne;
  out.done = t;
  return out;
}

export function emptyMoment(): TakeoffMoment {
  return { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, climb: 0, speed: 0, airborne: 0, done: 0 };
}
