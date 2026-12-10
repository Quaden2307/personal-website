import { CENSER, censerOut, censerPlinth, FLIGHT_RUN, FLOOR, PASSAGE, PEOPLE, PERSON_RADIUS, PLAZA, STAIRS, STONE } from "./gate";

/**
 * Visitors who walk the gate's round while the walker is about, as visitors at Tianmen climb its stairway and come
 * down again: up the stairs keeping to the right, out onto the paved floor to look up through the arch, back down on
 * the other side, across the plaza to read the inscribed stone (gateStone.ts), and to the censer (gateCenser.ts) to
 * bow three times toward the arch before they climb again. They go in small parties (a couple, a parent and child,
 * friends, a family, someone on their own), side by side on the level and one behind the other on the stairs, and a
 * party makes only some of the stops. Some rest on the landing, turned to look back over the plaza. A tour group goes
 * round too, as tour groups do at every sight in China: its guide in front with a little flag held up for the group
 * to follow, the group in matching yellow caps in a knot behind, two by two up the stairs; where they stop the guide
 * turns to talk to them.
 *
 * Each party keeps its place on the round as the sim's clock goes, so where everyone is depends on the clock alone
 * and a still at a set time shows them in the same places. Only the walker moves them off it: someone with the walker
 * in their way steps round them, slowing if they must, and a party near a walker who dances stops to join in
 * (gateScene.ts). A party held up falls behind its place and makes the time up afterwards, walking a little faster,
 * and one that comes up behind another waits for it rather than walking through it.
 *
 * They are drawn with the gate's people, as the same cone, ball and dots (gateScene.ts). Their steps are the
 * walker's (sim/walk/walker.ts): a bob and a rock from foot to foot on the level; on the stairs they lift onto each
 * step in turn, rocking onto one foot and then the other as they go.
 *
 * Everything here is in the gate's frame (see gate.ts), heights in world metres.
 */

/** What a party does where it stops: and a glance, where it only turns to look a moment before it walks on. */
type Act = "bow" | "look" | "read" | "rest" | "glance";

/** A corner of the round, or a place a party may stop. */
interface Waypoint {
  readonly x: number;
  readonly z: number;
  /** The radius of the arc that rounds the corner off, metres: none where a party stops, as people stop and then turn. */
  readonly round?: number;
  /** What a party that stops here does, and which way it faces meanwhile (a heading in the gate's frame: 0 out through the arch). */
  readonly stop?: { readonly act: Act; readonly facing: number };
}

interface Member {
  readonly size: number;
  /** The colour of the body, in linear RGB. Nobody wears the walker's red. */
  readonly colour: readonly [number, number, number];
  /** Where they walk in the party on the level and where it stops: to the right of its middle, and behind it (less than zero: ahead), metres. */
  readonly beside: readonly [number, number];
  /** The same on the stairs, where a party goes in single file. */
  readonly file: readonly [number, number];
  /** A tour group's guide, who holds up its flag (gateScene.ts), stands where GUIDE_STAND says at a stop turned to the group, and does not bow. */
  readonly guide?: boolean;
  /** Wears the tour group's cap. */
  readonly cap?: boolean;
}

interface Party {
  readonly members: readonly Member[];
  /**
   * How long it stands at each stop it makes, seconds. Where the round turns back on itself (under the arch, at the
   * stone, at the censer) a party that does not stop still pauses a moment to look (GLANCE) before it turns; it walks
   * on past the landing. All stop under the arch, for at least as long as given there.
   */
  readonly stops: Partial<Record<Exclude<Act, "glance">, number>>;
}

/** Walking speeds along the ground, metres a second: on the level, and up and down the stairs (1.2 steps a second up, 1.6 down). */
const PACE = { level: 1.0, up: 0.46, down: 0.6 } as const;
/** A party slows over this many metres before a stop it makes, to this share of its pace, and gathers speed again over as many after it. */
const SLOWING = { reach: 1.4, least: 0.25 } as const;
/** How long someone takes to turn to face what they stopped for, and back to the way on, seconds: less at a short stop. */
const TURN_TIME = 0.9;
/** How long a party pauses where the round turns, at a stop it does not make, seconds. */
const GLANCE = 3;
/** The round is traced as points this far apart along it, metres. */
const SAMPLE = 0.1;
/** The lanes on the stairs, x in the gate's frame: up on the right as one climbs, down on the other side. */
const UP_LANE = 1.2;
const DOWN_LANE = -1.0;
/** Where a party rests on the landing, reads the stone and bows at the censer. */
const LANDING_Z = PLAZA.north - FLIGHT_RUN - STAIRS.landing / 2;
const STONE_STOP = { x: -12.5, z: PLAZA.north + 34.16 } as const;
const CENSER_STOP = { x: CENSER.x, z: CENSER.z + 2.75 } as const;
/** A party keeps at least this far behind the one ahead of it along the round, metres between their middles. */
const GAP = 4;
/** How much faster than its pace a party walks while it makes up time it lost, as a share. */
const CATCH_UP = 0.12;
/**
 * Someone keeps a walker in their way at least this far to one side as they pass, metres, and looks out for one this
 * far ahead. They step aside over the first of these times (seconds) and back to their place over the second.
 */
const ROOM = 0.85;
const LOOK_AHEAD = 2.6;
const DODGE_TIME = 0.35;
const RETURN_TIME = 1.4;
/** The farthest someone steps aside, metres, and how far from the middle of the stairs they may stand. */
const MOST_DODGE = 1.3;
const STAIRS_REACH = STAIRS.halfWidth - 0.75;
/** A party's single file begins this far before the stairs and ends this far past them, and it falls in or spreads out over this many metres. */
const FILE_MARGIN = 1;
const FILE_EASE = 2.5;
/** The longest single file, metres from its middle to the last in it: the party stays in file until that one is off the stairs. */
const FILE_LENGTH = 2.2;
/**
 * The room people keep between their bodies' edges, metres: from the others of their party (whom their places on the
 * round would otherwise bring through one another as a big party turns, waits or falls into file) and from those
 * standing about. Each frame they are eased apart over a few passes.
 */
const SPACE = 0.08;
const SPACE_FROM_STANDING = 0.2;
const SPACING_PASSES = 4;
/** A step on the level, metres (the walker's at this pace, sim/walk/walker.ts); the bob, the rock from foot to foot, and the squash as a foot lands. */
const STEP = 0.59;
const BOB = 0.045;
const WADDLE = 0.075;
const SQUASH = 0.035;
/** How far someone leans walking on the level, climbing and going down, radians. */
const LEAN = { level: 0.03, up: 0.11, down: -0.04 } as const;
/**
 * Where a tour group's guide stands where the group stops, as `beside` gives it (to the right of the group's middle and
 * behind it, metres): before the group under the arch, to talk to them with the arch behind; to the side at the stone,
 * and well to the side at the censer, clear of its steps. Elsewhere, where `beside` puts them.
 */
const GUIDE_STAND: Partial<Record<Act, readonly [number, number]>> = { look: [-0.6, -1.6], read: [-1.7, -0.5], bow: [-1.9, 0.3] };
/** Three bows at the censer: when each begins after the party stops, and how long each takes, seconds. */
const BOWS = [1.0, 2.5, 4.0] as const;
const BOW_TIME = 1.3;
/** How far down a bow goes: the body, and the head on top of it, radians. */
const BOW_DEPTH = 0.5;
const BOW_NOD = 0.28;
/** How far up someone looks under the arch, radians, and a child's eyes up the censer's smoke. */
const LOOK_UP = 0.42;
const SMOKE_UP = 0.35;
/** The sunlight along the round is read once at this spacing, metres (gateScene.ts reads it). */
const SUN_STEP = 1;

/** Turned toward (x, z) from (fromX, fromZ): a heading in the gate's frame. */
const toward = (fromX: number, fromZ: number, x: number, z: number) => Math.atan2(-(x - fromX), -(z - fromZ));

/**
 * The round, from the foot of the stairs: up the right side, out onto the floor and under the arch, round and down the
 * other side, across to the stone past the second pair of lanterns and clear of the two people talking there, back to
 * the censer, round its east side and over to the foot of the stairs again. It keeps clear of everyone who stands about
 * (gate.ts, PEOPLE) and of the pigeons' ground in the middle of the way only as people do: they walk through, and the
 * pigeons get out of the way.
 */
const WAY: readonly Waypoint[] = [
  { x: UP_LANE, z: PLAZA.north + 6 },
  { x: UP_LANE, z: LANDING_Z, stop: { act: "rest", facing: Math.PI - 0.55 } },
  { x: UP_LANE, z: FLOOR.south - 3, round: 2 },
  { x: 2.3, z: FLOOR.south - 6.5, round: 2 },
  { x: 2.3, z: PASSAGE.south + 3.5, stop: { act: "look", facing: -0.08 } },
  { x: 0.3, z: PASSAGE.south + 2.9, round: 1 },
  { x: DOWN_LANE, z: PASSAGE.south + 5.5, round: 1.6 },
  { x: DOWN_LANE, z: PLAZA.north + 3, round: 3 },
  { x: -2.3, z: PLAZA.north + 9.8, round: 4 },
  { x: -3.4, z: PLAZA.north + 17.8, round: 4 },
  { x: -6.0, z: PLAZA.north + 26.3, round: 3 },
  { x: -9.5, z: PLAZA.north + 32.4, round: 2 },
  { x: STONE_STOP.x, z: STONE_STOP.z, stop: { act: "read", facing: toward(STONE_STOP.x, STONE_STOP.z, STONE.x, STONE.z) } },
  { x: -8.5, z: PLAZA.north + 35.4, round: 2 },
  { x: -3.4, z: PLAZA.north + 33, round: 2.5 },
  { x: CENSER_STOP.x, z: CENSER_STOP.z, stop: { act: "bow", facing: 0 } },
  { x: 3.6, z: CENSER.z + 2.1, round: 1.5 },
  { x: 3.4, z: CENSER.z - 4.24, round: 3 },
  { x: UP_LANE, z: PLAZA.north + 11.76, round: 4 },
];

const member = (
  size: number,
  colour: readonly [number, number, number],
  beside: readonly [number, number],
  file: readonly [number, number],
  extra: { guide?: boolean; cap?: boolean } = {},
): Member => ({ size, colour, beside, file, ...extra });
/** One of a tour group, in its cap. */
const tourist = (size: number, colour: readonly [number, number, number], beside: readonly [number, number], file: readonly [number, number]): Member =>
  member(size, colour, beside, file, { cap: true });

/** The parties, in the order they come round. A child walks a little ahead of the grown-ups on the level, and leads up the stairs. */
const PARTIES: readonly Party[] = [
  // A couple.
  {
    members: [member(1.0, [0.85, 0.55, 0.75], [-0.38, 0], [0.05, 0]), member(0.97, [0.3, 0.45, 0.62], [0.38, 0.08], [-0.05, 0.85])],
    stops: { bow: 6, read: 6, look: 10 },
  },
  // A parent and a child.
  {
    members: [member(1.02, [0.36, 0.62, 0.48], [-0.34, 0], [0, 0.8]), member(0.62, [0.98, 0.55, 0.3], [0.36, -0.3], [0.05, 0])],
    stops: { bow: 6, rest: 5, look: 9 },
  },
  // Someone on their own.
  { members: [member(0.99, [0.5, 0.35, 0.65], [0, 0], [0, 0])], stops: { read: 8, look: 12 } },
  // A family: two, and a child between them.
  {
    members: [member(1.03, [0.22, 0.42, 0.6], [-0.7, 0], [0, 0.9]), member(0.98, [0.9, 0.7, 0.3], [0.7, 0.05], [0.05, 1.75]), member(0.6, [0.4, 0.8, 0.85], [0, -0.35], [-0.05, 0])],
    stops: { bow: 6, rest: 6, look: 11 },
  },
  // A tour group: the guide in front with the flag, eight behind in a knot, three, three and two, and two by two up
  // and down the stairs, keeping the lane's line on their right and the other of each pair toward the middle.
  {
    members: [
      member(1.02, [0.1, 0.24, 0.72], [-0.5, -1.45], [-0.14, -1.8], { guide: true }),
      tourist(0.98, [0.62, 0.66, 0.7], [-0.78, -0.4], [-0.5, -0.95]),
      tourist(1.03, [0.28, 0.5, 0.34], [0, -0.45], [0.22, -0.9]),
      tourist(0.95, [0.85, 0.75, 0.62], [0.78, -0.38], [-0.5, -0.1]),
      tourist(1.0, [0.42, 0.3, 0.55], [-0.8, 0.42], [0.22, -0.05]),
      tourist(0.93, [0.8, 0.52, 0.6], [0, 0.4], [-0.5, 0.75]),
      tourist(1.04, [0.24, 0.32, 0.45], [0.8, 0.45], [0.22, 0.8]),
      tourist(0.97, [0.55, 0.62, 0.38], [-0.4, 1.25], [-0.5, 1.6]),
      tourist(0.94, [0.9, 0.62, 0.38], [0.4, 1.28], [0.22, 1.65]),
    ],
    stops: { look: 14, read: 9, bow: 7, rest: 6 },
  },
  // Someone on their own.
  { members: [member(1.0, [0.7, 0.48, 0.28], [0, 0], [0, 0])], stops: { bow: 6, look: 10 } },
  // Two friends.
  {
    members: [member(0.96, [0.95, 0.62, 0.68], [-0.38, 0], [0.08, 0]), member(1.01, [0.45, 0.7, 0.35], [0.38, 0], [-0.08, 0.85])],
    stops: { read: 7, rest: 4, look: 12 },
  },
  // A grandparent and a grandchild.
  {
    members: [member(0.94, [0.6, 0.6, 0.62], [-0.36, 0], [0, 0.8]), member(0.64, [0.95, 0.9, 0.35], [0.36, 0.05], [0, 0])],
    stops: { bow: 6, rest: 6, read: 5, look: 9 },
  },
];

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Keeps an angle within -π to π. */
const wrap = (angle: number) => angle - Math.PI * 2 * Math.floor((angle + Math.PI) / (Math.PI * 2));
const mod = (value: number, period: number) => value - period * Math.floor(value / period);

/** How many of a flight's risers someone has climbed with their middle `u` treads up it from its foot: smoothly over each riser, as they lift onto the step. */
const LIFT = 0.65;
function risers(u: number): number {
  if (u < -1) return 0;
  if (u > STAIRS.stepsPerFlight + 1) return STAIRS.stepsPerFlight;
  const k0 = Math.floor(u);
  let climbed = clamp(k0 - 1, 0, STAIRS.stepsPerFlight);
  for (let k = Math.max(0, k0 - 1); k <= Math.min(STAIRS.stepsPerFlight - 1, k0 + 2); k++) climbed += smooth(0, 1, (u - k) / LIFT + 0.5);
  return climbed;
}

/** Where the upper flight begins, metres from the plaza's edge toward the arch. */
const UPPER_FOOT = FLIGHT_RUN + STAIRS.landing;

/**
 * How high someone's feet are at z on the stairs (and the plaza, the landing and the floor, which they join): on the
 * tread under them, lifted onto the next as they cross its riser. (The walker is carried up a smooth line through the
 * steps' edges instead, gate.ts `stairHeight`; people standing on the stairs stand on their tread, `treadAt`.)
 */
export function climbAt(z: number): number {
  const d = PLAZA.north - z;
  return PLAZA.y + STAIRS.rise * (risers(d / STAIRS.run) + risers((d - UPPER_FOOT) / STAIRS.run));
}

/** How far z is onto a flight of the stairs, 0 to 1: 1 over its steps, 0 on the plaza, the landing and the floor. */
function onFlight(z: number): number {
  const d = PLAZA.north - z;
  const flight = (from: number) => smooth(from - 0.3, from + 0.3, d) * (1 - smooth(from + FLIGHT_RUN - 0.3, from + FLIGHT_RUN + 0.3, d));
  return Math.max(flight(0), flight(UPPER_FOOT));
}

/** How far z is within the stretch a party walks in single file: the stairs, their landing, and a little beyond. */
function inFile(z: number): number {
  return smooth(FLOOR.south - FILE_MARGIN - FILE_EASE, FLOOR.south - FILE_MARGIN, z) * (1 - smooth(PLAZA.north + FILE_MARGIN, PLAZA.north + FILE_MARGIN + FILE_EASE, z));
}

/** Which way the stairs' treads rock someone at z: +1 or -1 on alternate steps, through 0 as they stand square on a tread. */
function treadRock(z: number): number {
  const d = PLAZA.north - z;
  const u = d < UPPER_FOOT - STAIRS.landing / 2 ? d / STAIRS.run : (d - UPPER_FOOT) / STAIRS.run;
  return Math.cos(Math.PI * u);
}

interface Trace {
  x: Float64Array;
  z: Float64Array;
  /** The way along the round at each point: a unit vector (x, z). */
  tx: Float64Array;
  tz: Float64Array;
  length: number;
  step: number;
  /** Where each waypoint's stop lies along the round, metres, by the waypoint's index. */
  stopAt: Map<number, number>;
  /** Where along the round a party may change which way about it walks side by side unseen: halfway up the upper flight, in single file. */
  turnAbout: number;
}

/** The round as a line on the ground: straight runs between the waypoints, the corners cut by arcs, traced at even steps. */
function trace(way: readonly Waypoint[]): Trace {
  const fine: [number, number][] = [];
  const marks: { index: number; at: number }[] = [];
  const corners = way.map((c, i) => {
    const p = way[(i + way.length - 1) % way.length];
    const n = way[(i + 1) % way.length];
    const inLength = Math.hypot(c.x - p.x, c.z - p.z);
    const outLength = Math.hypot(n.x - c.x, n.z - c.z);
    const ax = (c.x - p.x) / inLength;
    const az = (c.z - p.z) / inLength;
    const bx = (n.x - c.x) / outLength;
    const bz = (n.z - c.z) / outLength;
    const turn = Math.acos(clamp(ax * bx + az * bz, -1, 1));
    const radius = c.stop ? 0 : (c.round ?? 0);
    if (radius <= 0 || turn < 1e-3) return { entry: [c.x, c.z] as [number, number], exit: [c.x, c.z] as [number, number], arc: null };
    const cut = Math.min(radius * Math.tan(turn / 2), 0.45 * Math.min(inLength, outLength));
    const r = cut / Math.tan(turn / 2);
    const entry: [number, number] = [c.x - ax * cut, c.z - az * cut];
    const exit: [number, number] = [c.x + bx * cut, c.z + bz * cut];
    // The arc's middle lies inward from the corner, along the line that halves it.
    const inward = Math.hypot(bx - ax, bz - az);
    const reach = r / Math.cos(turn / 2);
    const centre: [number, number] = [c.x + ((bx - ax) / inward) * reach, c.z + ((bz - az) / inward) * reach];
    return { entry, exit, arc: { centre, r } };
  });
  const push = (x: number, z: number) => fine.push([x, z]);
  corners.forEach((corner, i) => {
    const from = corners[(i + corners.length - 1) % corners.length].exit;
    const pieces = Math.max(1, Math.ceil(Math.hypot(corner.entry[0] - from[0], corner.entry[1] - from[1]) / 0.02));
    for (let k = 0; k < pieces; k++) push(from[0] + ((corner.entry[0] - from[0]) * k) / pieces, from[1] + ((corner.entry[1] - from[1]) * k) / pieces);
    if (way[i].stop) marks.push({ index: i, at: fine.length });
    if (corner.arc) {
      const { centre, r } = corner.arc;
      const start = Math.atan2(corner.entry[1] - centre[1], corner.entry[0] - centre[0]);
      const sweep = wrap(Math.atan2(corner.exit[1] - centre[1], corner.exit[0] - centre[0]) - start);
      const parts = Math.max(1, Math.ceil((Math.abs(sweep) * r) / 0.02));
      for (let k = 0; k < parts; k++) push(centre[0] + r * Math.cos(start + (sweep * k) / parts), centre[1] + r * Math.sin(start + (sweep * k) / parts));
    }
  });
  // Lengths along the fine line, then even steps along it.
  const along = new Float64Array(fine.length + 1);
  for (let k = 1; k <= fine.length; k++) {
    const [x0, z0] = fine[k - 1];
    const [x1, z1] = fine[k % fine.length];
    along[k] = along[k - 1] + Math.hypot(x1 - x0, z1 - z0);
  }
  const length = along[fine.length];
  const count = Math.round(length / SAMPLE);
  const step = length / count;
  const x = new Float64Array(count);
  const z = new Float64Array(count);
  let k = 0;
  for (let i = 0; i < count; i++) {
    const s = i * step;
    while (along[k + 1] < s) k++;
    const t = (s - along[k]) / Math.max(1e-9, along[k + 1] - along[k]);
    const [x0, z0] = fine[k];
    const [x1, z1] = fine[(k + 1) % fine.length];
    x[i] = x0 + (x1 - x0) * t;
    z[i] = z0 + (z1 - z0) * t;
  }
  const tx = new Float64Array(count);
  const tz = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const dx = x[(i + 1) % count] - x[(i + count - 1) % count];
    const dz = z[(i + 1) % count] - z[(i + count - 1) % count];
    const d = Math.hypot(dx, dz) || 1;
    tx[i] = dx / d;
    tz[i] = dz / d;
  }
  const stopAt = new Map<number, number>();
  for (const mark of marks) stopAt.set(mark.index, Math.round(along[mark.at] / step) * step);
  // Halfway up the upper flight, on the way up.
  const middleZ = FLOOR.south + FLIGHT_RUN / 2;
  let turnAbout = 0;
  let nearest = Infinity;
  for (let i = 0; i < count; i++) {
    const off = Math.abs(z[i] - middleZ) + (tz[i] < 0 ? 0 : 1000);
    if (off < nearest) {
      nearest = off;
      turnAbout = i * step;
    }
  }
  return { x, z, tx, tz, length, step, stopAt, turnAbout };
}

interface Stop {
  act: Act;
  facing: number;
  /** Where along the round, metres, and when the party gets there and leaves, seconds into its round. */
  at: number;
  arrive: number;
  leave: number;
  /** Over how long it turns to it and away again, seconds. */
  turn: number;
  /**
   * Which way about the party walks side by side as it comes up to the stop and as it walks on: +1 as its members are
   * listed (`beside`), -1 the other way about. And whether it stands there as it walked up, or turned right round
   * (-1), so that nobody crosses anybody as they turn: a party turning to look back down the stairs stands with the
   * child that led it up still on the side toward the top.
   */
  before: number;
  round: number;
  after: number;
}

interface Schedule {
  /** Seconds into the round, and how far along it the party's middle is then, metres: it walks straight between these, and stands where two share a place. */
  t: Float64Array;
  s: Float64Array;
  stops: Stop[];
  period: number;
}

/** To the right of someone facing `facing`: a unit vector (x, z). */
const rightOf = (facing: number): [number, number] => [Math.cos(facing), -Math.sin(facing)];

/** How long the party takes over the round at its own stops, the stop under the arch held `extra` seconds longer. */
function schedule(route: Trace, party: Party, extra: number): Schedule {
  const count = route.x.length;
  // The pace at each point, smoothed along the way over a little more than a metre, so that it eases onto and off the stairs.
  const raw = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const flight = onFlight(route.z[i]);
    raw[i] = PACE.level + ((route.tz[i] < 0 ? PACE.up : PACE.down) - PACE.level) * flight;
  }
  const pace = new Float64Array(count);
  const half = Math.round(0.6 / route.step);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = -half; k <= half; k++) sum += raw[(i + k + count) % count];
    pace[i] = sum / (2 * half + 1);
  }
  const facingAt = (s: number) => {
    const k = Math.round(mod(s, route.length) / route.step) % count;
    return Math.atan2(-route.tx[k], -route.tz[k]);
  };
  const stops: { act: Act; facing: number; at: number; time: number }[] = [];
  for (const [index, at] of route.stopAt) {
    const stop = WAY[index].stop!;
    // Whether the round turns there: the way in and the way out apart by more than a few degrees.
    const turns = Math.abs(wrap(facingAt(at + 0.3) - facingAt(at - 0.3))) > 0.05;
    const own = stop.act === "glance" ? undefined : party.stops[stop.act];
    if (own === undefined && !turns) continue;
    const act = own === undefined ? "glance" : stop.act;
    stops.push({ act, facing: stop.facing, at, time: (own ?? GLANCE) + (stop.act === "look" ? extra : 0) });
  }
  const t: number[] = [0];
  const s: number[] = [0];
  const made: Stop[] = [];
  let clock = 0;
  for (let i = 0; i < count; i++) {
    const at = i * route.step;
    const stop = stops.find((each) => Math.abs(each.at - at) < route.step / 2);
    if (stop) {
      if (at > 0) {
        t.push(clock);
        s.push(at);
      }
      made.push({ act: stop.act, facing: stop.facing, at, arrive: clock, leave: clock + stop.time, turn: Math.min(TURN_TIME, stop.time / 2.4), before: 1, round: 1, after: 1 });
      clock += stop.time;
      t.push(clock);
      s.push(at);
    }
    // Slower toward a stop the party makes, and gathering speed again after it.
    let speed = pace[i];
    for (const each of stops) {
      const off = Math.abs(mod(at + route.step / 2 - each.at + route.length / 2, route.length) - route.length / 2);
      speed *= SLOWING.least + (1 - SLOWING.least) * smooth(0, SLOWING.reach, off);
    }
    clock += route.step / speed;
  }
  t.push(clock);
  s.push(route.length);

  // Which way about the party stands at each stop and walks after it. People who stop and turn to look at something
  // keep their sides, as they do turning back the way they came: whoever was on the left of a pair is still on the left
  // as they face the thing, and on the right as they walk back. So where they stand is where they walked, turned by no
  // more than a right angle either way. Going round the round, this may leave a pair the other way about when they
  // come back to where they started: they change sides halfway up the stairs (`turnAbout`), in single file, unseen.
  const order = [...made].sort((a, b) => mod(a.at - route.turnAbout, route.length) - mod(b.at - route.turnAbout, route.length));
  // A party that comes up in single file may stand either way about: whoever walked last takes the place nearest where
  // they walked, as people coming up a stair in file and stopping to rest do.
  const halfTurns = (angle: number) => Math.round(wrap(angle) / Math.PI);
  let side = 1;
  for (const stop of order) {
    const way = facingAt(stop.at - 0.15);
    stop.round = halfTurns(stop.facing - way) % 2 === 0 ? 1 : -1;
    stop.before = side;
    const k = Math.round(stop.at / route.step) % count;
    if (inFile(route.z[k]) > 0.99) {
      const moved = (sign: number) => {
        let sum = 0;
        for (const one of party.members) {
          const [wayRightX, wayRightZ] = rightOf(way);
          const fileX = wayRightX * one.file[0] + Math.sin(way) * one.file[1];
          const fileZ = wayRightZ * one.file[0] + Math.cos(way) * one.file[1];
          const [hereRightX, hereRightZ] = rightOf(stop.facing);
          const standX = stop.round * (hereRightX * sign * one.beside[0] + Math.sin(stop.facing) * one.beside[1]);
          const standZ = stop.round * (hereRightZ * sign * one.beside[0] + Math.cos(stop.facing) * one.beside[1]);
          sum += (standX - fileX) ** 2 + (standZ - fileZ) ** 2;
        }
        return sum;
      };
      stop.before = moved(1) <= moved(-1) ? 1 : -1;
    }
    const standing = stop.facing + (stop.round < 0 ? Math.PI : 0);
    stop.after = stop.before * (halfTurns(facingAt(stop.at + 0.15) - standing) % 2 === 0 ? 1 : -1);
    side = stop.after;
  }
  return { t: Float64Array.from(t), s: Float64Array.from(s), stops: made, period: clock };
}

/** Where someone is and how they hold themselves this frame: what gateScene.ts draws them with. */
export class GateVisitors {
  readonly count: number;
  /** Each one's size (1 = the walker's own) and body colour, in linear RGB. */
  readonly size: Float32Array;
  readonly colour: readonly (readonly [number, number, number])[];
  /** Their feet (y world metres), and which way they face (a heading in the gate's frame: 0 out through the arch). */
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly facing: Float32Array;
  /** How far into their walk they are, 0 standing to 1 walking at their pace. */
  readonly walking: Float32Array;
  /** How fast they go along the way just now, metres a second: 0 while they stand or wait for the rest of their party. */
  readonly speed: Float32Array;
  /** Up off their feet as they step (m), rocked over to their right, leaned forward (radians), and squashed as a foot lands (a share of their height). */
  readonly bob: Float32Array;
  readonly roll: Float32Array;
  readonly lean: Float32Array;
  readonly squash: Float32Array;
  /** Their head nodded forward, or thrown back if less than zero, and how far they look about (radians, from the way they face). */
  readonly nod: Float32Array;
  readonly look: Float32Array;
  /** How readily they turn their head to a walker near them, 0 to 1: less while they walk, not at all while they bow. */
  readonly heed: Float32Array;
  /** How much a child bounces on their toes (0 to 1), and how hard they breathe (1 as they stand about). */
  readonly bounce: Float32Array;
  readonly breath: Float32Array;
  /** How much of the sun reaches them, 0 to 1, once the sunlight along the round is known (`light`). */
  readonly sunlit: Float32Array;
  /** Which of them is the tour group's guide, who holds up its flag (-1 for none), and which wear its caps. */
  readonly guide: number;
  readonly capped: readonly number[];

  private readonly route: Trace;
  private readonly schedules: Schedule[];
  private readonly period: number;
  private readonly party: Int32Array;
  private readonly member: Member[];
  private readonly delay: Float64Array;
  private readonly at: Float64Array;
  private readonly dodge: Float64Array;
  private sunlight: Float32Array | null = null;

  constructor() {
    this.route = trace(WAY);
    // Every party takes as long over the round, those with fewer stops looking longer through the arch, so that they
    // keep their distances from one round to the next.
    const natural = PARTIES.map((party) => schedule(this.route, party, 0).period);
    this.period = Math.max(...natural);
    this.schedules = PARTIES.map((party, i) => schedule(this.route, party, this.period - natural[i]));
    this.member = PARTIES.flatMap((party) => party.members);
    this.party = Int32Array.from(PARTIES.flatMap((party, i) => party.members.map(() => i)));
    this.count = this.member.length;
    this.size = Float32Array.from(this.member.map((m) => m.size));
    this.colour = this.member.map((m) => m.colour);
    const n = this.count;
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.z = new Float32Array(n);
    this.facing = new Float32Array(n);
    this.walking = new Float32Array(n);
    this.speed = new Float32Array(n);
    this.bob = new Float32Array(n);
    this.roll = new Float32Array(n);
    this.lean = new Float32Array(n);
    this.squash = new Float32Array(n);
    this.nod = new Float32Array(n);
    this.look = new Float32Array(n);
    this.heed = new Float32Array(n).fill(1);
    this.bounce = new Float32Array(n);
    this.breath = new Float32Array(n).fill(1);
    this.sunlit = new Float32Array(n).fill(1);
    this.guide = this.member.findIndex((one) => one.guide === true);
    this.capped = this.member.flatMap((one, i) => (one.cap ? [i] : []));
    this.delay = new Float64Array(PARTIES.length);
    this.at = new Float64Array(PARTIES.length);
    this.dodge = new Float64Array(n);
  }

  /** How long a party takes to go once round, seconds. */
  get roundTime(): number {
    return this.period;
  }

  /** Points along the round, SUN_STEP apart, at the height of the middle of someone there: where to read the sunlight (gateScene.ts). */
  sunPoints(): { x: number; y: number; z: number }[] {
    const points: { x: number; y: number; z: number }[] = [];
    const every = Math.max(1, Math.round(SUN_STEP / this.route.step));
    for (let i = 0; i < this.route.x.length; i += every) points.push({ x: this.route.x[i], y: climbAt(this.route.z[i]) + 0.7, z: this.route.z[i] });
    return points;
  }

  /** Whether (x, z) lies more than `margin` metres from the middle of the visitors' way. */
  offRound(x: number, z: number, margin: number): boolean {
    const route = this.route;
    for (let i = 0; i < route.x.length; i += 2) if (Math.abs(route.x[i] - x) < margin && Math.abs(route.z[i] - z) < margin && Math.hypot(route.x[i] - x, route.z[i] - z) < margin) return false;
    return true;
  }

  /** Those walking on the plaza just now, not standing, in the gate's frame: what puts the pigeons up (gateLife.ts). */
  passers(): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    for (let i = 0; i < this.count; i++) if (this.walking[i] > 0.5 && this.z[i] > PLAZA.north) out.push({ x: this.x[i], z: this.z[i] });
    return out;
  }

  /** The sunlight at each of `sunPoints`, 0 to 1. */
  light(values: Float32Array): void {
    this.sunlight = values;
  }

  /**
   * Moves everyone on to the sim's clock `time` (seconds), `dt` seconds after the last frame. `walker` is the walker's
   * feet in the gate's frame, or null; `joining(i)` whether visitor i is joining in with the walker's emote just now.
   */
  update(time: number, dt: number, walker: { x: number; z: number } | null, joining: (i: number) => boolean): void {
    const route = this.route;
    const parties = PARTIES.length;
    // Where each party's middle is along the round, and how fast it goes.
    const speeds = new Float64Array(parties);
    const stopped: (Stop | null)[] = [];
    const into = new Float64Array(parties);
    for (let p = 0; p < parties; p++) {
      const plan = this.schedules[p];
      const t = mod(time + (p * this.period) / parties - this.delay[p], this.period);
      // The last knot at or before t.
      let low = 0;
      let high = plan.t.length - 1;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (plan.t[middle] <= t) low = middle;
        else high = middle;
      }
      const span = plan.t[high] - plan.t[low];
      const share = span > 1e-9 ? (t - plan.t[low]) / span : 0;
      this.at[p] = plan.s[low] + (plan.s[high] - plan.s[low]) * share;
      speeds[p] = span > 1e-9 ? (plan.s[high] - plan.s[low]) / span : 0;
      const stop = plan.stops.find((each) => t >= each.arrive && t <= each.leave) ?? null;
      stopped.push(stop);
      into[p] = stop ? t - stop.arrive : 0;
    }

    // How freely each party may go on: held up by a walker in someone's way, by a party close ahead, or by joining in
    // with the walker's emote.
    const free = new Float64Array(parties).fill(1);
    for (let p = 0; p < parties; p++) {
      const ahead = mod(this.at[(p + 1) % parties] - this.at[p], route.length);
      if (parties > 1 && ahead < GAP) free[p] = 0;
    }

    // Which way about each party walks side by side just now (see `schedule`), and where it stops next.
    const sides = new Float64Array(parties);
    const nextStop: (number | null)[] = [];
    for (let p = 0; p < parties; p++) {
      let next: number | null = null;
      for (const each of this.schedules[p].stops) if (next === null || mod(each.at - this.at[p], route.length) < mod(next - this.at[p], route.length)) next = each.at;
      nextStop.push(next);
    }
    for (let p = 0; p < parties; p++) {
      const plan = this.schedules[p];
      const stop = stopped[p];
      if (stop) {
        sides[p] = into[p] < (stop.leave - stop.arrive) / 2 ? stop.before : stop.after;
        continue;
      }
      const past = mod(this.at[p] - route.turnAbout, route.length);
      let last: Stop | null = null;
      for (const each of plan.stops) {
        const at = mod(each.at - route.turnAbout, route.length);
        if (at < past && (!last || at > mod(last.at - route.turnAbout, route.length))) last = each;
      }
      sides[p] = last ? last.after : 1;
    }

    for (let i = 0; i < this.count; i++) {
      const p = this.party[i];
      const who = this.member[i];
      const stop = stopped[p];
      const length = stop ? stop.leave - stop.arrive : 0;
      const weight = stop ? smooth(0, stop.turn, into[p]) * smooth(0, stop.turn, length - into[p]) : 0;
      // Walking, side by side on the level and in single file on the stairs, until the last of them is off them.
      const middle = this.at[p];
      const file = Math.max(inFile(this.zAt(middle)), inFile(this.zAt(middle - FILE_LENGTH)));
      const across = sides[p] * who.beside[0] * (1 - file) + who.file[0] * file;
      const behind = who.beside[1] + (who.file[1] - who.beside[1]) * file;
      // Nobody walks on past a stop before the rest of the party gets there: whoever walks ahead waits at it.
      const waitAt = stop && into[p] < length / 2 ? stop.at : stop ? null : nextStop[p];
      const waiting = waitAt !== null && -behind > mod(waitAt - middle, route.length);
      const s = waiting ? waitAt : mod(middle - behind, route.length);
      // Facing the way on: the way they came in while they wait or stop, and the way out as they leave.
      const way = this.facingAt(stop ? s + (into[p] < length / 2 ? -0.15 : 0.15) : waiting ? s - 0.15 : s);
      const [wayRightX, wayRightZ] = rightOf(way);
      let baseX = this.xAt(s) + wayRightX * across;
      let baseZ = this.zAt(s) + wayRightZ * across;
      let facing = way;
      // Where they stop, side by side facing what they stopped for, turning to it as they come up and away as they leave.
      if (stop && weight > 0) {
        const [hereRightX, hereRightZ] = rightOf(stop.facing);
        const stand = (who.guide ? GUIDE_STAND[stop.act] : undefined) ?? who.beside;
        const middleX = this.xAt(stop.at);
        const middleZ = this.zAt(stop.at);
        const stopX = middleX + stop.round * (hereRightX * stop.before * stand[0] + Math.sin(stop.facing) * stand[1]);
        const stopZ = middleZ + stop.round * (hereRightZ * stop.before * stand[0] + Math.cos(stop.facing) * stand[1]);
        baseX += (stopX - baseX) * weight;
        baseZ += (stopZ - baseZ) * weight;
        // The guide turns to the group, to talk to them.
        const toFace = who.guide ? toward(stopX, stopZ, middleX, middleZ) : stop.facing;
        facing = way + wrap(toFace - way) * weight;
      }
      const [rightX, rightZ] = rightOf(facing);

      // A walker in the way: step aside to pass them with room to spare, and slow, or wait, while they are close in front.
      let aside = 0;
      if (walker) {
        const forwardX = -Math.sin(facing);
        const forwardZ = -Math.cos(facing);
        const dx = walker.x - baseX;
        const dz = walker.z - baseZ;
        const ahead = dx * forwardX + dz * forwardZ;
        const side = dx * rightX + dz * rightZ;
        if (ahead > -0.6 && ahead < LOOK_AHEAD && Math.abs(side) < ROOM) aside = side < 0.15 ? side + ROOM : side - ROOM;
        const now = side - this.dodge[i];
        if (ahead > 0 && Math.abs(now) < 0.6) free[p] = Math.min(free[p], smooth(0.45, 1.4, ahead));
      }
      // Never off the stairs, nor farther than a step or two from their place.
      aside = clamp(aside, -MOST_DODGE, MOST_DODGE);
      if (onFlight(baseZ) > 0 || inFile(baseZ) > 0.5) aside = clamp(baseX + rightX * aside, -STAIRS_REACH, STAIRS_REACH) - baseX;
      const settle = dt > 0 ? 1 - Math.exp(-dt / (Math.abs(aside) > Math.abs(this.dodge[i]) ? DODGE_TIME : RETURN_TIME)) : 0;
      this.dodge[i] += (aside - this.dodge[i]) * settle;
      const x = baseX + rightX * this.dodge[i];
      const z = baseZ + rightZ * this.dodge[i];
      if (joining(i)) free[p] = 0;

      this.x[i] = x;
      this.z[i] = z;
      this.y[i] = climbAt(z) + censerPlinth(x, z);
      this.facing[i] = facing;

      // Their steps: on the level a bob and a rock from foot to foot at each step, as the walker's; on the stairs a
      // lift onto each step (in their feet's height) and a rock onto the foot that takes it.
      const walking = smooth(0.05, 0.45, speeds[p]);
      const flight = onFlight(z);
      const climbing = this.tzAt(s) < 0;
      const phase = (Math.PI * s) / STEP + i * 1.3 + p * 0.7;
      const lift = Math.abs(Math.sin(phase));
      this.walking[i] = walking;
      this.speed[i] = waiting ? 0 : speeds[p];
      this.bob[i] = BOB * lift * walking * (1 - flight);
      this.squash[i] = SQUASH * (1 - lift) ** 3 * walking * (1 - flight);
      this.roll[i] = WADDLE * walking * (Math.sin(phase) * (1 - flight) + treadRock(z) * flight);
      let lean = walking * (LEAN.level + ((climbing ? LEAN.up : LEAN.down) - LEAN.level) * flight);

      // What they do where they stop.
      const grown = who.size >= 0.8;
      let nod = 0;
      let bounce = 0;
      let breath = 1;
      let lookAbout = 0.3 + 0.7 * (1 - walking);
      let heed = 1 - 0.5 * walking;
      if (stop && weight > 0 && who.guide) {
        // Talking to the group: nodding as they speak, looking from one to another.
        nod += (0.05 * Math.sin(time * 2.6 + i) + 0.03 * Math.sin(time * 4.1)) * weight;
        lookAbout *= 1 + 0.6 * weight;
        heed *= 1 - 0.5 * weight;
      } else if (stop && weight > 0) {
        const t = into[p];
        if (stop.act === "bow") {
          if (grown) {
            let bow = 0;
            for (const start of BOWS) bow += Math.sin((Math.PI * clamp(t - start, 0, BOW_TIME)) / BOW_TIME) ** 2;
            lean += BOW_DEPTH * bow * weight;
            nod += BOW_NOD * bow * weight;
            lookAbout *= 1 - weight;
            heed *= 1 - weight;
          } else {
            nod -= SMOKE_UP * weight;
            bounce = weight;
          }
        } else if (stop.act === "look") {
          nod -= (grown ? LOOK_UP : SMOKE_UP) * weight;
          bounce = grown ? 0 : weight;
          lookAbout *= 1 + 0.4 * weight;
          heed *= 1 - 0.4 * weight;
        } else if (stop.act === "read") {
          nod -= 0.1 * weight;
          bounce = grown ? 0 : 0.5 * weight;
          lookAbout *= 1 - 0.6 * weight;
          heed *= 1 - 0.6 * weight;
        } else if (stop.act === "rest") {
          breath = 1 + 2 * weight;
          if (grown) lean += 0.08 * weight;
        } else {
          nod -= (grown ? 0.08 : SMOKE_UP * 0.5) * weight;
          lookAbout *= 1 - 0.5 * weight;
        }
      }
      this.heed[i] = heed;
      this.lean[i] = lean;
      this.nod[i] = nod;
      this.bounce[i] = bounce;
      this.breath[i] = breath;
      this.look[i] = lookAbout * (0.5 * Math.sin(time * 0.45 + i * 2.9) + 0.18 * Math.sin(time * 1.3 + i * 1.7));
      if (this.sunlight) {
        const every = Math.max(1, Math.round(SUN_STEP / route.step)) * route.step;
        const f = s / every;
        const k = Math.floor(f);
        const a = this.sunlight[k % this.sunlight.length];
        const b = this.sunlight[(k + 1) % this.sunlight.length];
        this.sunlit[i] = a + (b - a) * (f - k);
      }
    }

    this.space();

    // Held up, a party falls behind its place on the round; let go, it makes the time up.
    for (let p = 0; p < parties; p++) {
      if (free[p] < 1) this.delay[p] += (1 - free[p]) * dt;
      else this.delay[p] = Math.max(0, this.delay[p] - CATCH_UP * dt);
    }
  }

  /**
   * Eases apart anyone this frame's places bring too near another of their party, or someone standing about, and
   * sets their feet on what they now stand on. On the stairs nobody is moved off them.
   */
  private space(): void {
    const { x, z, size } = this;
    for (let pass = 0; pass < SPACING_PASSES; pass++) {
      for (let i = 0; i < this.count; i++) {
        for (let j = i + 1; j < this.count && this.party[j] === this.party[i]; j++) {
          let dx = x[j] - x[i];
          let dz = z[j] - z[i];
          let d = Math.hypot(dx, dz);
          const least = PERSON_RADIUS * (size[i] + size[j]) + SPACE;
          if (d >= least) continue;
          if (d < 1e-4) {
            // Exactly on top of one another: apart across the way, the first to the left.
            dx = Math.cos(this.facing[i]);
            dz = -Math.sin(this.facing[i]);
            d = 1;
          }
          const push = (least - Math.max(d, 1e-4)) / 2 / d;
          x[i] -= dx * push;
          z[i] -= dz * push;
          x[j] += dx * push;
          z[j] += dz * push;
        }
        for (const person of PEOPLE) {
          const dx = x[i] - person.x;
          const dz = z[i] - person.z;
          const least = PERSON_RADIUS * (size[i] + person.size) + SPACE_FROM_STANDING;
          if (Math.abs(dx) > least || Math.abs(dz) > least) continue;
          const d = Math.hypot(dx, dz);
          if (d >= least || d < 1e-4) continue;
          x[i] += (dx / d) * (least - d);
          z[i] += (dz / d) * (least - d);
        }
        // Off the censer's steps: out from its middle until clear of its octagon.
        const clear = CENSER.steps[0].apothem + PERSON_RADIUS * size[i] + SPACE;
        const out = censerOut(x[i], z[i]);
        if (out < clear && out > 1e-4) {
          x[i] = CENSER.x + ((x[i] - CENSER.x) * clear) / out;
          z[i] = CENSER.z + ((z[i] - CENSER.z) * clear) / out;
        }
        if (onFlight(z[i]) > 0 || inFile(z[i]) > 0.5) x[i] = clamp(x[i], -STAIRS_REACH, STAIRS_REACH);
      }
    }
    for (let i = 0; i < this.count; i++) this.y[i] = climbAt(z[i]) + censerPlinth(x[i], z[i]);
  }

  private index(s: number): [number, number, number] {
    const count = this.route.x.length;
    const f = mod(s, this.route.length) / this.route.step;
    const k = Math.floor(f);
    return [k % count, (k + 1) % count, f - k];
  }

  private xAt(s: number): number {
    const [a, b, t] = this.index(s);
    return this.route.x[a] + (this.route.x[b] - this.route.x[a]) * t;
  }

  private zAt(s: number): number {
    const [a, b, t] = this.index(s);
    return this.route.z[a] + (this.route.z[b] - this.route.z[a]) * t;
  }

  private tzAt(s: number): number {
    const [a, b, t] = this.index(s);
    return this.route.tz[a] + (this.route.tz[b] - this.route.tz[a]) * t;
  }

  /** The way along the round at s, as a heading. */
  private facingAt(s: number): number {
    const [a, b, t] = this.index(s);
    const tx = this.route.tx[a] + (this.route.tx[b] - this.route.tx[a]) * t;
    const tz = this.route.tz[a] + (this.route.tz[b] - this.route.tz[a]) * t;
    return Math.atan2(-tx, -tz);
  }
}
