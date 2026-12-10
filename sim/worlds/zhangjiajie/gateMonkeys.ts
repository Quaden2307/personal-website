import * as THREE from "three/webgpu";
import { FLIGHT_RUN, FLOOR, PLAZA, STAIRS, STAIR_WALL, BALUSTRADE, wallTopAt } from "./gate";
import { createPatchMaterial, joined, painted } from "./gateLife";
import { RAIL, type RailPost } from "./gateMasonry";
import { offerStudy } from "./gateMaterials";
import type { WalkTreat } from "../../core/types";
import { createSweetPotatoModel, createTanghuluModel } from "../../walk/toolModels";
import { TREAT_KINDS, TREATS } from "../../walk/treats";

/**
 * A troop of rhesus macaques, the monkeys of Zhangjiajie's forests, that keeps to the gate's balustrades as such
 * troops keep to the railings at the park's lookouts: a big male sitting watch at the foot of the stairs, two
 * females grooming one another further up, a mother on the landing with her baby clinging to her belly, another
 * that wanders up and down the upper flight to sit and eat, two youngsters chasing each other along the plaza's
 * balustrade, and one eating at the top with the plaza below it.
 *
 * Each has a round of its own that follows the clock alone, as the visitors' does (gateVisitors.ts): where it sits,
 * what it does there and when it moves on. A monkey walks along a rail on all fours, a diagonal walk as primates
 * walk, and bounds over each post of the balustrade it comes to; the youngsters gallop. When the walker comes near
 * one (the faster the walker comes, the sooner), it bounds off along its rail away from them, those near it on the
 * same rail go too, and it sits and watches the walker from there. With nowhere left to go it leaps off the far side
 * of the balustrade. Once the walker has kept away for a while it climbs back and goes back to its round. Those
 * near the walker watch them; the others look about, as monkeys do.
 *
 * Food is another matter, as every visitor to Zhangjiajie is warned: the macaques there snatch it from people's hands.
 * When the walker holds out a tanghulu or a sweet potato from the seller's cart (sim/walk/treats.ts) near a rail, the
 * monkeys near it stare at it, and the nearest along that rail comes up to it, no longer minding a walker who does
 * not run at it. Let the treat stay within its reach a moment and it lunges, snatches it out of the walker's hand,
 * bolts off along the rail with it in its mouth, and sits down out of reach to eat it, a bite at a time.
 *
 * They are drawn as the pigeons are (gateLife.ts): rounded shapes in their own colours, each part drawn once for
 * all of them. Grey-brown shoulders and arms, the tawny back and legs a rhesus has, a paler belly, a bare pink face
 * with a short muzzle, round ears and black eyes, dark hands and feet, and a tail that hangs down beside the rail
 * when it sits. Knees and elbows are worked out from where the hips, shoulders, hands and feet are; a hand or foot
 * on the rail stays on it.
 *
 * Everything is laid out in the gate's own frame (see gate.ts), with heights in world metres. A monkey's own
 * frame has x across it, y up and z the way it faces; its shape is given life size, in metres.
 */

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const frac = (value: number) => value - Math.floor(value);
const wrap = (angle: number) => angle - Math.PI * 2 * Math.round(angle / (Math.PI * 2));
/** A number from 0 up to 1 for each whole number and seed, the same every time. */
const hash = (n: number, seed: number) => frac(Math.sin(n * 127.1 + seed * 311.7) * 43758.5453);
/** A colour given in sRGB, as the three numbers it is drawn with. */
const linear = (hex: number): [number, number, number] => {
  const colour = new THREE.Color(hex);
  return [colour.r, colour.g, colour.b];
};
const mixed = (a: readonly number[], b: readonly number[], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scaled = (a: readonly number[], by: number): [number, number, number] => [a[0] * by, a[1] * by, a[2] * by];

/** The monkeys are drawn this much smaller than life, as the people and the pigeons are. */
const MONKEY_SCALE = 0.8;
/** Past this distance from the middle of the stairs they are too small to see and are not drawn, metres. */
const MONKEYS_SEEN = 260;
const SEEN_FROM = { x: 0, z: (FLOOR.south + PLAZA.north) / 2 } as const;

/** A grown male's shape, life size, metres: the spine from hips to shoulders, half the shoulders' and the hips' width, the bones' lengths and the limbs' thickness where they start. */
const BODY = {
  spine: 0.22,
  shoulder: 0.066,
  hip: 0.052,
  upperArm: 0.14,
  forearm: 0.135,
  thigh: 0.16,
  shin: 0.145,
  radius: { upperArm: 0.031, forearm: 0.025, thigh: 0.043, shin: 0.029 },
  /** The tail's three pieces: how thick each is where it starts. */
  tail: [0.013, 0.011, 0.0085],
  /** Half a hand's and half a foot's width, thickness and length. */
  hand: [0.021, 0.012, 0.036],
  foot: [0.025, 0.014, 0.056],
} as const;

/** The coat, in sRGB as written: grey-brown over the shoulders and arms, tawny over the lower back, the haunches and the legs, a paler belly, and the crown and cheeks. */
const FUR = { shoulders: 0x857864, rump: 0xa87b50, belly: 0xbcb09c, crown: 0x80725e, cheek: 0x9e8f7a } as const;
/** Bare skin: the face, the ears, the pads it sits on, the hands and feet; and the eyes and nostrils. */
const SKIN = { face: 0xd38676, ear: 0xc49485, pads: 0xc06a5c, hands: 0x4e423b, eye: 0x0b0b0d, nostril: 0x3a2a26 } as const;

/**
 * How a monkey moves on all fours: speed (world metres a second), how far it goes in one round of its steps (life
 * size, metres), what share of that round each paw is down, how high a paw lifts and the body bobs (life size), when
 * in the round each paw starts down (hind left and right, fore left and right) and how low it crouches.
 * The walk is a diagonal one, as primates walk: a hind foot, then the other side's hand, then the other hind foot.
 * The run is a gallop, hind feet together, then the hands.
 */
interface Gait {
  speed: number;
  cycle: number;
  duty: number;
  lift: number;
  bob: number;
  offsets: readonly [number, number, number, number];
  crouch: number;
  /** How much faster it goes while bounding over a post. */
  boost: number;
}
const WALK: Gait = { speed: 0.38, cycle: 0.3, duty: 0.62, lift: 0.035, bob: 0.007, offsets: [0, 0.5, 0.75, 0.25], crouch: 0, boost: 5 };
const RUN: Gait = { speed: 2.3, cycle: 0.8, duty: 0.32, lift: 0.07, bob: 0.03, offsets: [0, 0.07, 0.5, 0.57], crouch: 0.03, boost: 0.4 };
/** Bounding over a post: from this far before it to as far past it, metres along the rail, and how high its body rises at the top, world metres. */
const HOP = { reach: 0.45, height: 0.32 } as const;
/** A monkey sitting on a rail keeps its middle this far from the posts, world metres at a grown male's size. */
const POST_ROOM = 0.36;

/** How near the walker may come before a monkey bounds away, metres: this near while they stand still, this much farther for every metre a second they move, and this much farther while they jump; and how far above or below the rail they may be. */
const FEAR = { still: 1.2, perSpeed: 0.2, jumping: 1.0, height: 2.5 } as const;
/** A monkey the walker comes this near leaps off the far side of its rail at once, metres. */
const TOUCH = 0.9;
/** A monkey that has run settles once the walker has stayed farther off than its fear and this much, and at least `least`, for `wait` seconds. */
const CALM = { beyond: 3.5, least: 6.5, wait: 6 } as const;
/** How far a monkey bounds away along its rail, how near it stops to another ahead of it, and the least way worth running: with less room it leaps off the far side. */
const FLEE = { distance: 4.2, gap: 0.6, least: 0.8 } as const;
/** Monkeys this near one that takes fright, on the same rail, run with it, metres. */
const ALARM = 3.5;
/** Within this distance a monkey watches the walker, metres. */
const WATCH = 7.5;
/** How long a leap off the balustrade lasts, and the climb back up, seconds. */
const DROP_TIME = 0.85;
const CLIMB_TIME = 1.25;
/**
 * Paper planes: one that will pass within `near` of a monkey's middle in the next `ahead` seconds sends it off along
 * its rail as the walker does, one within `hit` of it has hit it and it leaps off, and one that comes down within
 * `landed` of it sends it off in the first `settling` seconds after landing (metres, seconds).
 */
const PLANE = { near: 0.9, ahead: 0.3, hit: 0.3, landed: 1.4, settling: 0.35 } as const;
/** The walker's cat: the monkeys watch it from this far, and the young lean down to peer at it from this near, metres. It cannot climb to them, so it never puts them to flight. */
const CAT = { watch: 6, peer: 2.4 } as const;
/** With nobody about, a monkey stares at a paper plane come to rest this near it, metres. */
const PLANE_LOOK = 3;
/** The "eat" act's round, seconds: the hand goes up to the mouth and back over the first EAT_UP of it, and it chews the rest. */
const EAT_ROUND = 2.6;
const EAT_UP = 0.35;
const NO_PLANES: readonly GatePlane[] = [];
/**
 * Food held out (GateTreat): the monkeys within `notice` metres of it stare at it, and the one nearest along its rail
 * comes up to it if it is within `come` metres of the rail, walking at `pace` times its walk. Coming for it, it minds
 * the walker only as they come within its fear running (faster than `bolder` metres a second, more than a walk) or
 * jumping, or come nearer than `bump`. Once the treat has stayed within its reach, with the walker standing (slower
 * than `still` m/s), for `wait` seconds, it lunges: its body springs as much as `lunge` metres out toward the treat and
 * its arm goes the rest of the way, so its reach is that and its arm's (ARM_REACH). The lunge takes `grab` seconds;
 * `take` of the way through, it has the treat if its hand is within `grip` metres of it, and misses if the walker has
 * pulled it away. Then it bolts along its rail, and with the treat sits to eat it: `settle` seconds to sit down, then
 * a bite every `bite` seconds (as the "eat" act's hand goes to its mouth), taken `bitten` of the way into each. It gives
 * up once the treat is put away or `beyond` metres from its rail.
 */
const FOOD = { notice: 4, come: 3, pace: 1.6, bolder: 6, bump: 0.3, still: 0.9, wait: 1.4, lunge: 0.55, grab: 0.55, take: 0.42, grip: 0.18, settle: 0.7, bite: EAT_ROUND, bitten: 0.1, beyond: 3.6 } as const;
/** How far a monkey's arm reaches for its size (`k`): most of its two bones' length, as an arm reaching out is never quite straight. */
const ARM_REACH = 0.85 * (BODY.upperArm + BODY.forearm);
/**
 * How big a snatched treat is drawn against how the walker's is (sim/walk/toolModels.ts: larger than life, for the
 * cone-and-ball figure): the same for every monkey, as it is the same treat, and near enough the walker's that it
 * does not visibly shrink as it changes hands.
 */
const TREAT_SCALE = 0.75;

// --- The rails they sit on ---------------------------------------------------------------------------

/**
 * A straight run of balustrade a monkey may sit on and run along, between its ends' piers or corners: where it
 * starts (A), the way along it toward its other end (a unit vector), how long it is, the way across it away from
 * where people walk, its posts as distances from A, and the height of its top at A and how much that rises per
 * metre along it.
 */
interface Rail {
  ax: number;
  az: number;
  dx: number;
  dz: number;
  length: number;
  outX: number;
  outZ: number;
  posts: number[];
  y0: number;
  slope: number;
}
type RailName = "lowerLeft" | "lowerRight" | "landingRight" | "upperRight" | "plazaRight" | "floorLeft";

function makeRail(ax: number, az: number, bx: number, bz: number, outX: number, outZ: number, posts: readonly RailPost[]): Rail {
  const length = Math.hypot(bx - ax, bz - az);
  const dx = (bx - ax) / length;
  const dz = (bz - az) / length;
  const along = posts
    .filter((post) => Math.abs((post.x - ax) * dz - (post.z - az) * dx) < 0.05)
    .map((post) => (post.x - ax) * dx + (post.z - az) * dz)
    .filter((s) => s > -0.6 && s < length + 0.6)
    .sort((a, b) => a - b);
  const y0 = wallTopAt(ax, az) ?? PLAZA.y + BALUSTRADE.railTop;
  const y1 = wallTopAt(bx, bz) ?? y0;
  return { ax, az, dx, dz, length, outX, outZ, posts: along, y0, slope: (y1 - y0) / length };
}

/** The rails, each kept clear of the piers and corner posts at its ends. */
function makeRails(posts: readonly RailPost[]): Record<RailName, Rail> {
  const wall = STAIRS.halfWidth + STAIR_WALL.half;
  const clear = 0.3;
  // The lower flight's balustrade runs from the plaza's edge to 0.6 m short of the landing, the landing's between
  // its piers, the upper flight's from 0.6 m up the flight to the floor's edge (gateMasonry.ts, buildStairs).
  const lowerTop = PLAZA.north - FLIGHT_RUN + 0.6;
  const landingSouth = PLAZA.north - FLIGHT_RUN;
  const landingNorth = landingSouth - STAIRS.landing;
  const upperFoot = landingNorth - 0.6;
  const railZ = PLAZA.north + BALUSTRADE.inset;
  const floorZ = FLOOR.south - BALUSTRADE.inset;
  const pierEdge = wall + 0.3;
  return {
    lowerLeft: makeRail(-wall, PLAZA.north - clear, -wall, lowerTop + clear, -1, 0, posts),
    lowerRight: makeRail(wall, PLAZA.north - clear, wall, lowerTop + clear, 1, 0, posts),
    landingRight: makeRail(wall, landingSouth - 0.6 - 0.28, wall, landingNorth + 0.6 + 0.28, 1, 0, posts),
    upperRight: makeRail(wall, upperFoot - clear, wall, FLOOR.south + clear, 1, 0, posts),
    plazaRight: makeRail(pierEdge + 0.35, railZ, PLAZA.halfWidth - BALUSTRADE.inset - 0.35, railZ, 0, -1, posts),
    floorLeft: makeRail(-(pierEdge + 0.35), floorZ, -(FLOOR.halfWidth - BALUSTRADE.inset - 0.35), floorZ, 0, 1, posts),
  };
}

/** The middle of the gap between a rail's posts numbered from A: 0 is the gap from A to its first post. */
function bay(rail: Rail, k: number): number {
  const ends = [0, ...rail.posts, rail.length];
  return (ends[k] + ends[k + 1]) / 2;
}

/** The answer hopAt gives, kept from one call to the next so that none makes a new one: read it before calling again. */
const hopNow = { through: 0, tuck: 0, lift: 0 };

/** Where a monkey is in a bound over the nearest post within reach: how far through it (0 to 1), how much it tucks up (0 to 1, most at the top), and how high it is (world metres); all 0 away from the posts. */
function hopAt(rail: Rail, s: number): { readonly through: number; readonly tuck: number; readonly lift: number } {
  hopNow.through = hopNow.tuck = hopNow.lift = 0;
  for (const post of rail.posts) {
    const d = s - post;
    if (Math.abs(d) < HOP.reach) {
      const through = (d + HOP.reach) / (2 * HOP.reach);
      hopNow.through = through;
      hopNow.tuck = Math.sin(Math.PI * through);
      hopNow.lift = HOP.height * 4 * through * (1 - through);
      break;
    }
  }
  return hopNow;
}

/** How fast a monkey goes at s along its rail, world metres a second: slower as it sets off and arrives, faster over a post. */
function speedAt(rail: Rail, s: number, gait: Gait, speed: number, fromEnds: number): number {
  const ease = 0.3 + 0.7 * smooth(0, gait === RUN ? 0.35 : 0.15, fromEnds);
  return speed * ease * (1 + gait.boost * hopAt(rail, s).tuck);
}

/** A place on a rail at least `room` from its posts and ends, as near s as can be, moving back toward `from`. */
function clearOfPosts(rail: Rail, s: number, from: number, room: number): number {
  const step = Math.sign(from - s) * 0.02 || 0.02;
  let at = clamp(s, room, rail.length - room);
  for (let k = 0; k < 200; k++) {
    if (rail.posts.every((post) => Math.abs(post - at) >= room)) return at;
    at = clamp(at + step, room, rail.length - room);
  }
  return at;
}

// --- Their rounds ------------------------------------------------------------------------------------

type Act = "idle" | "scratch" | "eat" | "groom" | "groomed" | "cradle" | "tend" | "play" | "wary";
/** One step of a monkey's round: sitting at s facing a way (along the rail toward its far end, and across it toward where people walk) doing something for a time; or going to s. */
type Step = { sit: number; face: readonly [number, number]; act: Act; time: number } | { to: number; gait: Gait };

/** A step of a round laid out in time. A move has the times at which it passes points along its way. */
interface Leg {
  start: number;
  end: number;
  from: number;
  to: number;
  face: readonly [number, number];
  act: Act;
  gait: Gait | null;
  times: Float64Array | null;
  places: Float64Array | null;
}

interface Round {
  legs: Leg[];
  period: number;
  /** The clock's time at which the round's first step starts. */
  shift: number;
}

/** Where a monkey's round has it at a moment. */
interface Plan {
  s: number;
  moving: boolean;
  gait: Gait;
  dir: number;
  travelled: number;
  face: readonly [number, number];
  act: Act;
  into: number;
  left: number;
}

/** The times at which a move from one place to another along a rail passes points on its way. */
function travel(rail: Rail, from: number, to: number, gait: Gait, speed: number): { times: Float64Array; places: Float64Array } {
  const length = Math.abs(to - from);
  const dir = Math.sign(to - from);
  const count = Math.max(2, Math.ceil(length / 0.01));
  const times = new Float64Array(count + 1);
  const places = new Float64Array(count + 1);
  places[0] = from;
  let t = 0;
  for (let i = 1; i <= count; i++) {
    const mid = from + (dir * length * (i - 0.5)) / count;
    t += length / count / speedAt(rail, mid, gait, speed, Math.min(Math.abs(mid - from), Math.abs(to - mid)));
    times[i] = t;
    places[i] = from + (dir * length * i) / count;
  }
  return { times, places };
}

/** Lays a round's steps out in time. `period`, if given, is reached by lengthening the first step. */
function layOut(rail: Rail, steps: readonly Step[], speedScale: number, shift: number, period?: number): Round {
  const legs: Leg[] = [];
  let t = 0;
  let at = 0;
  let face: readonly [number, number] = [1, 0];
  for (const step of steps) {
    if ("sit" in step) {
      at = step.sit;
      face = step.face;
      legs.push({ start: t, end: t + step.time, from: at, to: at, face, act: step.act, gait: null, times: null, places: null });
      t += step.time;
    } else {
      const { times, places } = travel(rail, at, step.to, step.gait, step.gait.speed * speedScale);
      const time = times[times.length - 1];
      legs.push({ start: t, end: t + time, from: at, to: step.to, face, act: "idle", gait: step.gait, times, places });
      at = step.to;
      t += time;
    }
  }
  if (period !== undefined && period > t) {
    const extra = period - t;
    legs[0].end += extra;
    for (let i = 1; i < legs.length; i++) {
      legs[i].start += extra;
      legs[i].end += extra;
    }
    t = period;
  }
  return { legs, period: t, shift };
}

function planAt(round: Round, time: number, out: Plan): Plan {
  const tau = ((time - round.shift) % round.period + round.period) % round.period;
  let leg = round.legs[round.legs.length - 1];
  for (const each of round.legs) {
    if (tau < each.end) {
      leg = each;
      break;
    }
  }
  out.face = leg.face;
  out.act = leg.act;
  out.into = tau - leg.start;
  out.left = leg.end - tau;
  if (!leg.gait || !leg.times || !leg.places) {
    out.s = leg.from;
    out.moving = false;
    out.travelled = 0;
    out.dir = 0;
    return out;
  }
  const into = tau - leg.start;
  const times = leg.times;
  let low = 0;
  let high = times.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (times[mid] <= into) low = mid;
    else high = mid;
  }
  const f = clamp((into - times[low]) / Math.max(1e-6, times[high] - times[low]), 0, 1);
  out.s = leg.places[low] + (leg.places[high] - leg.places[low]) * f;
  out.moving = true;
  out.gait = leg.gait;
  out.dir = Math.sign(leg.to - leg.from);
  out.travelled = Math.abs(out.s - leg.from);
  return out;
}

// --- Shapes --------------------------------------------------------------------------------------------

/**
 * A ball reshaped by `shape`, with its normals worked out from the reshaped surface itself, so that no seam shows
 * where the ball's own rows meet.
 */
function reshapedBall(widthSegments: number, heightSegments: number, shape: (u: THREE.Vector3, out: THREE.Vector3) => THREE.Vector3): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, widthSegments, heightSegments);
  geometry.deleteAttribute("uv");
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const u = new THREE.Vector3();
  const p = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const n = new THREE.Vector3();
  const e = 1e-3;
  for (let i = 0; i < position.count; i++) {
    u.fromBufferAttribute(position, i).normalize();
    shape(u, p);
    t1.set(Math.abs(u.y) < 0.99 ? 0 : 1, Math.abs(u.y) < 0.99 ? 1 : 0, 0).cross(u).normalize();
    t2.crossVectors(u, t1);
    shape(n.copy(u).addScaledVector(t1, e).normalize(), p1);
    shape(n.copy(u).addScaledVector(t2, e).normalize(), p2);
    n.crossVectors(p1.sub(p), p2.sub(p)).normalize();
    if (n.dot(u) < 0) n.negate();
    position.setXYZ(i, p.x, p.y, p.z);
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return geometry;
}

/** The torso's half width, half depth and how far its middle lies toward the belly, up its height from the rump to the neck (life size, metres from the hips). */
const TORSO: readonly (readonly [number, number, number, number])[] = [
  [-0.075, 0.096, 0.09, -0.014],
  [0.0, 0.095, 0.086, -0.007],
  [0.05, 0.084, 0.076, 0.002],
  [0.1, 0.075, 0.069, 0.006],
  [0.16, 0.082, 0.074, -0.004],
  [0.21, 0.094, 0.082, -0.013],
  [0.27, 0.086, 0.072, -0.004],
];
function torsoAt(y: number, column: 1 | 2 | 3): number {
  if (y <= TORSO[0][0]) return TORSO[0][column];
  for (let i = 1; i < TORSO.length; i++) {
    if (y <= TORSO[i][0]) {
      const t = smooth(TORSO[i - 1][0], TORSO[i][0], y);
      return TORSO[i - 1][column] + (TORSO[i][column] - TORSO[i - 1][column]) * t;
    }
  }
  return TORSO[TORSO.length - 1][column];
}

/**
 * The torso, from the hips (the origin) up the spine (+y) to the shoulders at BODY.spine and on to the neck, its belly
 * toward +z: deep in the haunches, narrower at the waist, broad again across the chest. Tawny over the haunches
 * shading to grey-brown over the shoulders, paler down the belly, and the bare red pads under the rump.
 */
function torsoGeometry(): THREE.BufferGeometry {
  const bottom = TORSO[0][0];
  const top = TORSO[TORSO.length - 1][0];
  const geometry = reshapedBall(24, 18, (u, out) => {
    const y = (top + bottom) / 2 + (u.y * (top - bottom)) / 2;
    return out.set(u.x * torsoAt(y, 1), y, u.z * torsoAt(y, 2) + torsoAt(y, 3));
  });
  const rump = linear(FUR.rump);
  const shoulders = linear(FUR.shoulders);
  const belly = linear(FUR.belly);
  const pads = linear(SKIN.pads);
  return painted(geometry, (_x, y, z) => {
    const t = clamp((y - bottom) / (top - bottom), 0, 1);
    const front = clamp((z - torsoAt(y, 3)) / torsoAt(y, 2), -1, 1);
    let colour = mixed(rump, shoulders, smooth(0.3, 0.72, t));
    colour = mixed(colour, belly, smooth(0.15, 0.8, front) * (1 - smooth(0.45, 0.8, t)) * 0.8);
    return mixed(colour, pads, smooth(-0.035, -0.062, y) * smooth(0.25, -0.45, front));
  });
}

/**
 * A head about its own middle, looking along +z, life size: a round skull, a short muzzle and a brow over the eyes,
 * the face bare and pink inside a ring of paler fur, two black eyes, the nostrils, and round ears set back on its sides.
 */
function headGeometry(): THREE.BufferGeometry {
  const crown = linear(FUR.crown);
  const cheek = linear(FUR.cheek);
  const face = linear(SKIN.face);
  const skull = painted(new THREE.SphereGeometry(1, 22, 16).scale(0.05, 0.047, 0.052).translate(0, 0.004, -0.004), (x, y, z) => {
    const bare = smooth(0.012, 0.03, z) * (1 - smooth(0.016, 0.03, y)) * (1 - smooth(0.026, 0.04, Math.abs(x)));
    const ring = smooth(-0.005, 0.025, z) * (1 - smooth(-0.005, 0.03, y));
    return mixed(mixed(crown, cheek, ring), face, bare);
  });
  const muzzle = painted(new THREE.SphereGeometry(1, 16, 12).scale(0.026, 0.022, 0.025).translate(0, -0.017, 0.037), (_x, y) => mixed(face, scaled(face, 0.78), smooth(-0.026, -0.037, y)));
  const brow = painted(new THREE.SphereGeometry(1, 14, 8).scale(0.035, 0.0085, 0.014).translate(0, 0.0185, 0.04), () => scaled(face, 0.9));
  // The eyes are flattened and laid on the skull's curve under the brow, set in as a macaque's are: as balls they stood out of the face in profile.
  const eyes = [-1, 1].map((side) =>
    painted(new THREE.SphereGeometry(0.0068, 10, 8).scale(1, 1, 0.55).rotateY(side * 0.38).translate(side * 0.0174, 0.0066, 0.0434), () => linear(SKIN.eye)),
  );
  const nostrils = [-1, 1].map((side) => painted(new THREE.SphereGeometry(0.0022, 6, 4).translate(side * 0.0055, -0.0085, 0.061), () => linear(SKIN.nostril)));
  const ears = [-1, 1].map((side) =>
    painted(new THREE.SphereGeometry(1, 12, 8).scale(0.0055, 0.016, 0.013).rotateY(side * 0.35).translate(side * 0.049, 0.005, -0.006), () => linear(SKIN.ear)),
  );
  return joined([skull, muzzle, brow, ...eyes, ...nostrils, ...ears]);
}

/**
 * A limb bone or a piece of tail: a rounded rod from y 0 to y 1, its radius 1 where it starts narrowing to 0.78 where it
 * ends, a little fuller in the middle. Each is drawn stretched to its own length and thickness.
 */
function limbGeometry(): THREE.BufferGeometry {
  // The ends' rounding, as a share of the length: about what a limb's thickness is to its length.
  const cap = 0.17;
  const points: THREE.Vector2[] = [];
  for (let k = 0; k <= 4; k++) {
    const a = -Math.PI / 2 + (k / 4) * (Math.PI / 2);
    points.push(new THREE.Vector2(Math.max(1e-4, Math.cos(a)), cap * Math.sin(a)));
  }
  for (let k = 1; k < 6; k++) {
    const y = k / 6;
    points.push(new THREE.Vector2((1 - 0.22 * y) * (1 + 0.07 * Math.sin(Math.PI * y)), y));
  }
  for (let k = 0; k <= 4; k++) {
    const a = (k / 4) * (Math.PI / 2);
    points.push(new THREE.Vector2(Math.max(1e-4, 0.78 * Math.cos(a)), 1 + 0.78 * cap * Math.sin(a)));
  }
  const geometry = new THREE.LatheGeometry(points, 10);
  geometry.deleteAttribute("uv");
  return painted(geometry, () => [1, 1, 1]);
}

// --- Poses ---------------------------------------------------------------------------------------------

/**
 * Where a monkey's parts are: life size in its own frame while a pose is made, in the gate's frame once placed.
 * The hips' middle, the way up the spine and the way the belly faces across it, the head's middle and how it is
 * turned (yaw toward +x, pitch down, roll), where the wrists and ankles are and the way the hands and feet point,
 * the ways the elbows and knees bend, whether each hand and foot rests on the rail, and how far the tail is carried
 * up behind (0 hanging, 1 carried as it walks).
 */
class Pose {
  readonly pelvis = new THREE.Vector3();
  readonly spine = new THREE.Vector3(0, 1, 0);
  readonly belly = new THREE.Vector3(0, 0, 1);
  readonly head = new THREE.Vector3();
  readonly wrist = [new THREE.Vector3(), new THREE.Vector3()] as const;
  readonly ankle = [new THREE.Vector3(), new THREE.Vector3()] as const;
  readonly hand = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)] as const;
  readonly foot = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)] as const;
  readonly elbowPole = [new THREE.Vector3(), new THREE.Vector3()] as const;
  readonly kneePole = [new THREE.Vector3(), new THREE.Vector3()] as const;
  /** Hands, then feet. */
  readonly resting = [false, false, true, true];
  yaw = 0;
  pitch = 0;
  roll = 0;
  tailUp = 0;
}

/** Each side's sign along x: side 0 is toward +x. */
const SIDES = [1, -1] as const;
/** Where a hand reaches to as a pose is made, kept from one pose to the next so that none makes a new one. */
const reachTo = new THREE.Vector3();

/** Sitting on its rump with its knees drawn up, hands over its knees, as a macaque sits on a rail; and what it does sitting. `into` and `left` are the seconds since the act began and until it ends. */
function sitPose(out: Pose, act: Act, into: number, left: number, time: number, own: number, peer = 0): Pose {
  const lean = (act === "groom" ? 0.6 : act === "groomed" ? 0.42 : act === "cradle" || act === "tend" ? 0.3 : 0.27) + 0.42 * peer;
  out.pelvis.set(0, 0.075, -0.1);
  out.spine.set(0, Math.cos(lean), Math.sin(lean));
  out.belly.set(0, -Math.sin(lean), Math.cos(lean));
  const chestY = out.pelvis.y + out.spine.y * BODY.spine;
  const chestZ = out.pelvis.z + out.spine.z * BODY.spine;
  out.head.set(0, chestY + out.spine.y * 0.058 + out.belly.y * 0.062, chestZ + out.spine.z * 0.058 + out.belly.z * 0.062);
  // Knees apart for a baby between them.
  const wide = act === "cradle" || act === "tend" ? 0.022 : 0;
  for (let side = 0; side < 2; side++) {
    const sign = SIDES[side];
    out.ankle[side].set(sign * (0.056 + wide), 0.028, 0.012);
    out.foot[side].set(sign * 0.18, -0.2, 1).normalize();
    out.kneePole[side].set(sign * (0.55 + wide * 15), 0.8, 0.55);
    out.wrist[side].set(sign * (0.062 + wide), 0.125, 0.07);
    out.hand[side].set(0, -0.75, 0.55).normalize();
    out.elbowPole[side].set(sign * 0.8, -0.35, -0.45);
  }
  out.resting[0] = out.resting[1] = false;
  out.resting[2] = out.resting[3] = true;
  out.tailUp = 0;
  const easeIn = smooth(0, 0.35, into) * smooth(0, 0.35, left);
  if (act === "scratch") {
    // The right hand to the side of its head, scratching hard.
    const w = easeIn;
    const x = -0.056;
    const y = out.head.y - 0.012 + 0.009 * Math.sin(time * 38);
    const z = out.head.z - 0.01;
    out.wrist[1].lerp(reachTo.set(x, y, z), w);
    out.hand[1].lerp(reachTo.set(0.25, 0.9, 0.3), w).normalize();
    out.elbowPole[1].lerp(reachTo.set(-1, 0.2, 0.1), w);
  } else if (act === "eat") {
    // Food held in the left hand before its chest; the right hand takes it to the mouth now and again, and it chews.
    out.wrist[0].set(0.03, chestY - 0.07, chestZ + 0.1);
    out.hand[0].set(-0.4, 0.5, 0.6).normalize();
    const u = frac(into / EAT_ROUND + own);
    const w = u < EAT_UP ? Math.sin((Math.PI * u) / EAT_UP) : 0;
    out.wrist[1].lerp(reachTo.set(-0.014, out.head.y - 0.04, out.head.z + 0.055), w * easeIn);
    out.hand[1].lerp(reachTo.set(0.3, 0.7, 0.4), w * easeIn).normalize();
  } else if (act === "play") {
    // A swipe at the other with one hand or the other.
    const beat = time * 0.75 + own;
    const u = frac(beat);
    const side = Math.floor(beat) % 2 === 0 ? 0 : 1;
    const w = u < 0.22 ? Math.sin((Math.PI * u) / 0.22) : 0;
    out.wrist[side].lerp(reachTo.set(SIDES[side] * 0.02, chestY + 0.03, chestZ + 0.24), w);
    out.hand[side].lerp(reachTo.set(0, 0.3, 1), w).normalize();
  }
  return out;
}

/** On all fours at a place in its steps' round, `phase` (rounds since it set off), walking or galloping. */
function walkPose(out: Pose, gait: Gait, phase: number): Pose {
  const bob = gait.bob * Math.sin(phase * Math.PI * 4);
  const seesaw = gait === RUN ? 0.025 * Math.sin(phase * Math.PI * 2) : 0;
  out.pelvis.set(0, 0.245 - gait.crouch + bob + seesaw, -0.11);
  const chestY = 0.232 - gait.crouch + bob - seesaw;
  out.spine.set(0, chestY - out.pelvis.y, 0.11 - out.pelvis.z).normalize();
  out.belly.set(0, -out.spine.z, out.spine.y);
  const chestZ = out.pelvis.z + out.spine.z * BODY.spine;
  out.head.set(0, out.pelvis.y + out.spine.y * BODY.spine + 0.055, chestZ + 0.075);
  const reach = gait.duty * gait.cycle;
  for (let limb = 0; limb < 4; limb++) {
    const hind = limb < 2;
    const side = limb % 2;
    const sign = SIDES[side];
    const phi = frac(phase + gait.offsets[limb]);
    let along: number;
    let lift = 0;
    let swing = 0;
    if (phi < gait.duty) along = reach * (0.5 - phi / gait.duty);
    else {
      const u = (phi - gait.duty) / (1 - gait.duty);
      along = reach * (u - 0.5);
      swing = Math.sin(Math.PI * u);
      lift = gait.lift * swing;
    }
    if (hind) {
      out.ankle[side].set(sign * 0.024, 0.026 + lift, -0.12 + along);
      out.foot[side].set(0, -0.5 * swing, 1).normalize();
      out.kneePole[side].set(sign * 0.25, 0.15, 1);
      out.resting[2 + side] = lift < 0.004;
    } else {
      out.wrist[side].set(sign * 0.026, 0.03 + lift, 0.12 + along);
      out.hand[side].set(0, -0.4 * swing, 1).normalize();
      out.elbowPole[side].set(sign * 0.25, 0.1, -1);
      out.resting[side] = lift < 0.004;
    }
  }
  out.tailUp = 1;
  return out;
}

/** Bounding over a post: its body raised by `lift` (life size) and its hands and feet tucked up under it, most at the top of the bound. */
function hopPose(out: Pose, tuck: number, lift: number): Pose {
  out.pelvis.y += lift;
  out.head.y += lift;
  for (let side = 0; side < 2; side++) {
    const sign = SIDES[side];
    out.wrist[side].lerp(reachTo.set(sign * 0.03, 0.12, 0.16), tuck).y += lift;
    out.ankle[side].lerp(reachTo.set(sign * 0.03, 0.1, -0.06), tuck).y += lift;
  }
  if (tuck > 0.05) out.resting.fill(false);
  return out;
}

/** A pose between two, a share `t` of the way from the first to the second. */
function blendPoses(a: Pose, b: Pose, t: number, out: Pose): Pose {
  out.pelvis.lerpVectors(a.pelvis, b.pelvis, t);
  out.spine.lerpVectors(a.spine, b.spine, t).normalize();
  out.belly.lerpVectors(a.belly, b.belly, t);
  out.belly.addScaledVector(out.spine, -out.belly.dot(out.spine)).normalize();
  out.head.lerpVectors(a.head, b.head, t);
  for (let side = 0; side < 2; side++) {
    out.wrist[side].lerpVectors(a.wrist[side], b.wrist[side], t);
    out.ankle[side].lerpVectors(a.ankle[side], b.ankle[side], t);
    out.hand[side].lerpVectors(a.hand[side], b.hand[side], t).normalize();
    out.foot[side].lerpVectors(a.foot[side], b.foot[side], t).normalize();
    out.elbowPole[side].lerpVectors(a.elbowPole[side], b.elbowPole[side], t);
    out.kneePole[side].lerpVectors(a.kneePole[side], b.kneePole[side], t);
  }
  for (let k = 0; k < 4; k++) out.resting[k] = t < 0.5 ? a.resting[k] : b.resting[k];
  out.tailUp = a.tailUp + (b.tailUp - a.tailUp) * t;
  return out;
}

/** The way along a limb and the way its middle joint bends, kept from one limb to the next so that none makes a new one. */
const bendAxis = new THREE.Vector3();
const bendSide = new THREE.Vector3();

/** Where the middle joint of a limb goes, from where the limb starts and ends, its two bones' lengths and the way it should bend. The end is pulled in if it is out of reach. */
function bend(root: THREE.Vector3, end: THREE.Vector3, upper: number, lower: number, pole: THREE.Vector3, joint: THREE.Vector3): void {
  const axis = bendAxis.subVectors(end, root);
  let d = axis.length();
  const most = (upper + lower) * 0.995;
  const least = Math.abs(upper - lower) + 1e-4;
  if (d < 1e-6) axis.set(0, -1, 0);
  else axis.divideScalar(d);
  if (d > most) {
    end.copy(root).addScaledVector(axis, most);
    d = most;
  } else if (d < least) {
    end.copy(root).addScaledVector(axis, least);
    d = least;
  }
  const a = (upper * upper - lower * lower + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, upper * upper - a * a));
  const side = bendSide.copy(pole).addScaledVector(axis, -pole.dot(axis));
  if (side.lengthSq() < 1e-8) side.set(axis.y, -axis.x, 0);
  side.normalize();
  joint.copy(root).addScaledVector(axis, a).addScaledVector(side, h);
}

// --- The troop -----------------------------------------------------------------------------------------

interface Member {
  rail: RailName;
  /** Size against a grown male. */
  size: number;
  /** Its coat against the others': a little greyer, paler or darker. */
  tint: readonly [number, number, number];
  steps: (rail: Rail) => Step[];
  /** The clock's time at which its round starts, so that the troop does not move as one. */
  shift: number;
  /** Which way its tail hangs off the rail: +1 off the side away from where people walk. */
  tailSide: number;
  /** Who it grooms, by its place in TROOP. */
  grooms?: number;
  /** The one it plays with. */
  plays?: number;
  /** A baby carried, by its place in TROOP. */
  carries?: number;
}

/**
 * The youngsters' chase along the plaza's balustrade: the one bolts, the other goes after it a moment later, they sit
 * face to face and spar, and then the other bolts back the way they came with the first after it.
 */
function chase(rail: Rail): { first: Round; second: Round } {
  const lag = 0.35;
  const near = bay(rail, 1);
  const far = bay(rail, 4);
  const speed = 0.82;
  const first = layOut(
    rail,
    [
      { sit: near + 0.25, face: [-1, 0], act: "play", time: 3.2 },
      { to: far + 0.25, gait: RUN },
      { sit: far + 0.25, face: [-1, 0], act: "play", time: 3.0 + lag },
      { to: near + 0.25, gait: RUN },
    ],
    speed,
    3,
  );
  const there = travel(rail, near - 0.25, far - 0.25, RUN, RUN.speed * speed);
  const back = travel(rail, far - 0.25, near - 0.25, RUN, RUN.speed * speed);
  const runThere = there.times[there.times.length - 1];
  const runBack = back.times[back.times.length - 1];
  // It sets off `lag` after the first both ways, but bolts first on the way back: its second sit ends `lag` before the first's does.
  const firstLegs = first.legs;
  const secondSit = firstLegs[2].end - lag - (firstLegs[1].start + lag + runThere);
  const steps: Step[] = [
    { sit: near - 0.25, face: [1, 0], act: "play", time: 3.2 + lag },
    { to: far - 0.25, gait: RUN },
    { sit: far - 0.25, face: [1, 0], act: "play", time: secondSit },
    { to: near - 0.25, gait: RUN },
  ];
  const second = layOut(rail, steps, speed, 0, first.period);
  // Its first sit was lengthened at its start to fill the round: start it that much earlier, so that it still sets off `lag` after the first.
  const lengthened = second.legs[0].end - (3.2 + lag);
  second.shift = first.shift - lengthened;
  void runBack;
  return { first, second };
}

const TROOP: readonly Member[] = [
  // A big male sitting watch at the foot of the stairs, looking out over the plaza.
  {
    rail: "lowerLeft",
    size: 1.0,
    tint: [0.9, 0.88, 0.86],
    tailSide: 1,
    shift: 0,
    steps: (rail) => {
      const at = bay(rail, 1);
      return [
        { sit: at, face: [-1, 0.45], act: "idle", time: 24 },
        { sit: at, face: [-1, 0.45], act: "scratch", time: 2.8 },
        { sit: at, face: [-1, 0.55], act: "idle", time: 17 },
        { sit: at, face: [-1, 0.3], act: "scratch", time: 2.2 },
      ];
    },
  },
  // Two females further up, the one hunched while the other parts the fur of its back.
  {
    rail: "lowerLeft",
    size: 0.9,
    tint: [1.02, 1.0, 0.97],
    tailSide: 1,
    shift: 7,
    steps: (rail) => {
      const at = bay(rail, 5) - 0.14;
      return [
        { sit: at, face: [-1, 0.12], act: "groomed", time: 52 },
        { sit: at, face: [-1, 0.4], act: "idle", time: 8 },
      ];
    },
  },
  {
    rail: "lowerLeft",
    size: 0.86,
    tint: [0.98, 0.97, 0.95],
    tailSide: 1,
    shift: 7,
    grooms: 1,
    steps: (rail) => {
      const at = bay(rail, 5) + 0.14;
      return [
        { sit: at, face: [-1, 0.06], act: "groom", time: 52 },
        { sit: at, face: [-1, 0.5], act: "idle", time: 8 },
      ];
    },
  },
  // A mother on the landing with her baby at her belly, now and then tending it.
  {
    rail: "landingRight",
    size: 0.88,
    tint: [1.0, 0.98, 0.94],
    tailSide: 1,
    shift: 13,
    carries: 4,
    steps: (rail) => {
      const at = bay(rail, 1);
      return [
        { sit: at, face: [-0.5, 1], act: "cradle", time: 40 },
        { sit: at, face: [-0.4, 1], act: "tend", time: 11 },
      ];
    },
  },
  // Her baby: it rides with her and has no round of its own.
  { rail: "landingRight", size: 0.36, tint: [0.8, 0.74, 0.7], tailSide: 1, shift: 0, steps: () => [] },
  // One that wanders up and down the upper flight, sitting a while at each end, eating at the top.
  {
    rail: "upperRight",
    size: 0.95,
    tint: [0.96, 0.95, 0.92],
    tailSide: 1,
    shift: 21,
    steps: (rail) => {
      const low = bay(rail, 2);
      const high = bay(rail, 5);
      return [
        { sit: low, face: [-1, 0.6], act: "idle", time: 14 },
        { to: high, gait: WALK },
        { sit: high, face: [1, 0.55], act: "eat", time: 16 },
        { to: low, gait: WALK },
      ];
    },
  },
  // Two youngsters chasing each other along the plaza's balustrade right of the stairs (their rounds are laid out by chase()).
  { rail: "plazaRight", size: 0.6, tint: [1.0, 0.97, 0.93], tailSide: 1, shift: 0, plays: 7, steps: () => [] },
  { rail: "plazaRight", size: 0.58, tint: [0.95, 0.92, 0.9], tailSide: 1, shift: 0, plays: 6, steps: () => [] },
  // One eating at the top of the stairs, the plaza spread out below it.
  {
    rail: "floorLeft",
    size: 0.98,
    tint: [0.94, 0.92, 0.9],
    tailSide: -1,
    shift: 30,
    steps: (rail) => {
      const at = bay(rail, 1);
      return [
        { sit: at, face: [0.35, -1], act: "eat", time: 26 },
        { sit: at, face: [0.5, -1], act: "idle", time: 11 },
      ];
    },
  },
];
/** The baby, who rides with the mother. */
const BABY = 4;
/** How much bigger a baby's head is for its size than a grown monkey's. */
const BABY_HEAD = 1.45;

type Mode = "round" | "flee" | "wary" | "back" | "drop" | "gone" | "climb" | "bold" | "grab" | "feast";

interface Monkey {
  member: Member;
  index: number;
  rail: Rail;
  round: Round;
  plan: Plan;
  /** A number of its own, 0 to 1. */
  own: number;
  /** World metres per life-size metre. */
  k: number;
  mode: Mode;
  s: number;
  dir: number;
  target: number;
  travelled: number;
  gait: Gait;
  since: number;
  calm: number;
  /** Where it leapt from and which way. */
  leapX: number;
  leapY: number;
  leapZ: number;
  /** How far up on all fours (0 sitting, 1 on all fours), which way it faces, how far its seat is turned toward the walker, and its head's turn. */
  up: number;
  yaw: number;
  turn: number;
  headYaw: number;
  headPitch: number;
  headRoll: number;
  /** How far it leans down to peer at the walker's cat below it, 0 to 1. */
  peer: number;
  /** Coming for food held out: whether it is still on its way along the rail, and how long the food has been within its reach. */
  coming: boolean;
  eager: number;
  /** Whether it has made its snatch in this lunge, the walker's hand it lunges at, and where its own right hand was last drawn, which grabs (gate frame). */
  snatched: boolean;
  readonly lunge: THREE.Vector3;
  readonly paw: THREE.Vector3;
  /** A treat it has snatched: which, how many bites were left and of how many, how many it has eaten, and how many before it last sat down to eat. */
  holding: { kind: WalkTreat; left: number; bites: number; eaten: number; before: number } | null;
  // Where it was last drawn, in the gate's frame: its torso's frame, for the one grooming it and for its baby.
  readonly at: THREE.Vector3;
  readonly torsoX: THREE.Vector3;
  readonly torsoY: THREE.Vector3;
  readonly torsoZ: THREE.Vector3;
  readonly pelvis: THREE.Vector3;
  hidden: boolean;
}

export interface GateMonkeysOptions {
  /** The balustrades' posts (see buildGate in gateMasonry.ts), which the monkeys bound over and sit between. */
  posts: readonly RailPost[];
  /** Random numbers from 0 up to 1, the same every time for the same seed. */
  random: () => number;
  /** The colour of shade against sunlight (see gateScene.ts), for the patch under each. */
  shadeTint: THREE.Node<"color">;
}

/** A paper plane in the gate's frame: where its middle is (metres), how fast it flies (metres a second), and whether it has come to rest and since how long (seconds). */
export interface GatePlane {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  resting: boolean;
  still: number;
}

/**
 * A treat the walker holds out (sim/walk/treats.ts), as the walk puts it on the walker's hand ("walker hand",
 * `userData.treat`): where the hand is, in the gate's frame; which treat; how many bites are left of how many; and
 * `snatch`, which takes it out of the walker's hand and backpack, false if it is gone already.
 */
export interface GateTreat {
  x: number;
  y: number;
  z: number;
  kind: WalkTreat;
  left: number;
  bites: number;
  snatch(): boolean;
}

/** What else on the walk the monkeys mind, in the gate's frame: the walker's cat (its feet, or null while it is not out), the paper planes thrown, and a treat the walker holds out, or null. */
export interface MonkeyNeighbours {
  cat: { x: number; y: number; z: number } | null;
  planes: readonly GatePlane[];
  treat?: GateTreat | null;
}

export interface GateMonkeys {
  readonly group: THREE.Group;
  /**
   * Once a frame. `time` is the sim's clock, seconds; the camera's place, `walker`, the walker's feet (or null while
   * nobody walks), and `around` are in the gate's frame.
   */
  update(time: number, cameraX: number, cameraZ: number, walker: { x: number; y: number; z: number } | null, around?: MonkeyNeighbours): void;
  dispose(): void;
}

/** Limbs drawn for each monkey: upper arms, forearms, thighs, shins (left and right of each), and the tail's three pieces. */
const LIMBS = 11;
/** Hands and feet drawn for each. */
const PAWS = 4;

export function createGateMonkeys(options: GateMonkeysOptions): GateMonkeys {
  const rails = makeRails(options.posts);
  const { first: chased, second: chaser } = chase(rails.plazaRight);
  const monkeys: Monkey[] = TROOP.map((member, index) => {
    const rail = rails[member.rail];
    const k = MONKEY_SCALE * member.size;
    let round: Round;
    if (index === 6) round = chased;
    else if (index === 7) round = chaser;
    else if (index === BABY) round = { legs: [{ start: 0, end: 1, from: 0, to: 0, face: [1, 0], act: "idle", gait: null, times: null, places: null }], period: 1, shift: 0 };
    else {
      const steps = member.steps(rail).map((step) => ("sit" in step ? { ...step, sit: clearOfPosts(rail, step.sit, step.sit, POST_ROOM * member.size * 0.75) } : step));
      round = layOut(rail, steps, 0.85 + 0.15 * member.size, member.shift);
    }
    return {
      member,
      index,
      rail,
      round,
      plan: { s: 0, moving: false, gait: WALK, dir: 0, travelled: 0, face: [1, 0], act: "idle", into: 0, left: 0 },
      own: options.random(),
      k,
      mode: "round",
      s: 0,
      dir: 1,
      target: 0,
      travelled: 0,
      gait: WALK,
      since: 0,
      calm: 0,
      leapX: 0,
      leapY: 0,
      leapZ: 0,
      up: 0,
      yaw: 0,
      turn: 0,
      peer: 0,
      coming: false,
      eager: 0,
      snatched: false,
      lunge: new THREE.Vector3(),
      paw: new THREE.Vector3(),
      holding: null,
      headYaw: 0,
      headPitch: 0,
      headRoll: 0,
      at: new THREE.Vector3(),
      torsoX: new THREE.Vector3(1, 0, 0),
      torsoY: new THREE.Vector3(0, 1, 0),
      torsoZ: new THREE.Vector3(0, 0, 1),
      pelvis: new THREE.Vector3(),
      hidden: false,
    };
  });
  const count = monkeys.length;

  // --- Meshes ---
  const group = new THREE.Group();
  group.name = "gate-monkeys";
  const furMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, vertexColors: true });
  const torsoGeometry_ = torsoGeometry();
  const headGeometry_ = headGeometry();
  const limbGeometry_ = limbGeometry();
  const pawGeometry = painted(new THREE.SphereGeometry(1, 12, 8), () => [1, 1, 1]);
  const patchGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const dark = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  dark.setUsage(THREE.DynamicDrawUsage);
  patchGeometry.setAttribute("dark", dark);
  const patchMaterial = createPatchMaterial(options.shadeTint);
  patchMaterial.side = THREE.DoubleSide;
  const torsos = new THREE.InstancedMesh(torsoGeometry_, furMaterial, count);
  const heads = new THREE.InstancedMesh(headGeometry_, furMaterial, count);
  const limbs = new THREE.InstancedMesh(limbGeometry_, furMaterial, count * LIMBS);
  const paws = new THREE.InstancedMesh(pawGeometry, furMaterial, count * PAWS);
  const patches = new THREE.InstancedMesh(patchGeometry, patchMaterial, count);
  torsos.name = "gate-monkeys";
  heads.name = "gate-monkey-heads";
  limbs.name = "gate-monkey-limbs";
  paws.name = "gate-monkey-paws";
  patches.name = "gate-monkey-shadows";
  patches.renderOrder = 1;
  const meshes = [torsos, heads, limbs, paws, patches];
  for (const mesh of meshes) {
    // They move every frame, and are all drawn or none (see update).
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = mesh !== patches;
    for (const usage of [mesh.instanceMatrix]) usage.setUsage(THREE.DynamicDrawUsage);
  }
  group.add(...meshes);
  // The frame study can leave them out, to time what drawing them costs.
  offerStudy("gate life", "hidden", [furMaterial, patchMaterial]);

  // Their colours: the coat's tint on the torso and head (whose own colours are in their shapes), and each limb's own colour.
  const colour = new THREE.Color();
  const arms = linear(FUR.shoulders);
  const legs = linear(FUR.rump);
  const tails = mixed(arms, legs, 0.4);
  const hands = linear(SKIN.hands);
  monkeys.forEach((monkey, i) => {
    const tint = monkey.member.tint;
    const set = (mesh: THREE.InstancedMesh, at: number, base: readonly number[]) => mesh.setColorAt(at, colour.setRGB(base[0] * tint[0], base[1] * tint[1], base[2] * tint[2]));
    set(torsos, i, [1, 1, 1]);
    set(heads, i, [1, 1, 1]);
    for (let side = 0; side < 2; side++) {
      set(limbs, i * LIMBS + side, arms);
      set(limbs, i * LIMBS + 2 + side, scaled(arms, 0.96));
      set(limbs, i * LIMBS + 4 + side, legs);
      set(limbs, i * LIMBS + 6 + side, scaled(mixed(legs, arms, 0.35), 0.97));
    }
    for (let piece = 0; piece < 3; piece++) set(limbs, i * LIMBS + 8 + piece, scaled(tails, 1 - piece * 0.05));
    for (let paw = 0; paw < PAWS; paw++) set(paws, i * PAWS + paw, hands);
  });

  // --- Working space ---
  const sitting = new Pose();
  const walking = new Pose();
  const pose = new Pose();
  const matrix = new THREE.Matrix4();
  const basis = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const headTurn = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const scale = new THREE.Vector3();
  const origin = new THREE.Vector3();
  const across = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const forward = new THREE.Vector3();
  const chest = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  const shoulders = [new THREE.Vector3(), new THREE.Vector3()];
  const hips = [new THREE.Vector3(), new THREE.Vector3()];
  const wrists = [new THREE.Vector3(), new THREE.Vector3()];
  const ankles = [new THREE.Vector3(), new THREE.Vector3()];
  const elbows = [new THREE.Vector3(), new THREE.Vector3()];
  const knees = [new THREE.Vector3(), new THREE.Vector3()];
  const handWays = [new THREE.Vector3(), new THREE.Vector3()];
  const footWays = [new THREE.Vector3(), new THREE.Vector3()];
  const tail = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  // The baby's own, worked out in the middle of its mother's.
  const babyShoulders = [new THREE.Vector3(), new THREE.Vector3()];
  const babyHips = [new THREE.Vector3(), new THREE.Vector3()];
  const babyWrists = [new THREE.Vector3(), new THREE.Vector3()];
  const babyAnkles = [new THREE.Vector3(), new THREE.Vector3()];
  const babyElbows = [new THREE.Vector3(), new THREE.Vector3()];
  const babyKnees = [new THREE.Vector3(), new THREE.Vector3()];
  const babyTail = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const babyHeadUp = new THREE.Vector3();
  const babyHeadSide = new THREE.Vector3();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  // The frame a monkey is placed in: where it stands, its axes, its size, a turn of its whole body nose-down about
  // its hips (for leaps and climbs), and the rail whose slope its parts follow.
  let frameK = 1;
  let framePitch = 0;
  let frameRail: Rail = rails.lowerLeft;
  let frameSlope = 0;
  const pitchAbout = 0.15;
  /** A point given life size in the monkey's own frame, in the gate's frame. */
  const place = (p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
    let y = p.y;
    let z = p.z;
    if (framePitch !== 0) {
      const c = Math.cos(framePitch);
      const s = Math.sin(framePitch);
      const dy = y - pitchAbout;
      y = pitchAbout + dy * c - z * s;
      z = dy * s + z * c;
    }
    out.copy(origin).addScaledVector(across, p.x * frameK).addScaledVector(up, y * frameK).addScaledVector(forward, z * frameK);
    out.y += frameSlope * ((out.x - origin.x) * frameRail.dx + (out.z - origin.z) * frameRail.dz);
    return out;
  };
  /** A way given in the monkey's own frame, in the gate's frame (turned only). */
  const turnWay = (w: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
    let y = w.y;
    let z = w.z;
    if (framePitch !== 0) {
      const c = Math.cos(framePitch);
      const s = Math.sin(framePitch);
      [y, z] = [y * c - z * s, y * s + z * c];
    }
    return out.set(0, 0, 0).addScaledVector(across, w.x).addScaledVector(up, y).addScaledVector(forward, z).normalize();
  };
  /** Sets the frame's axes for a monkey facing `yaw` (0 looks along -z, as everywhere at the gate). */
  const face = (yaw: number) => {
    forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    across.set(-Math.cos(yaw), 0, Math.sin(yaw));
  };
  /** The rail's top at s, in the gate's frame. */
  const railPoint = (rail: Rail, s: number, out: THREE.Vector3) => out.set(rail.ax + rail.dx * s, rail.y0 + rail.slope * s, rail.az + rail.dz * s);
  /** The facing for a way along and across a rail. */
  const yawFor = (rail: Rail, way: readonly [number, number]) => {
    const x = way[0] * rail.dx - way[1] * rail.outX;
    const z = way[0] * rail.dz - way[1] * rail.outZ;
    return Math.atan2(-x, -z);
  };
  /** Keeps a hand or foot resting on a rail on its top, within its width. */
  const onRail = (rail: Rail, p: THREE.Vector3) => {
    const off = (p.x - rail.ax) * rail.outX + (p.z - rail.az) * rail.outZ;
    const keep = clamp(off, -(RAIL.railHalf - 0.012), RAIL.railHalf - 0.012);
    p.x += (keep - off) * rail.outX;
    p.z += (keep - off) * rail.outZ;
  };

  /** A limb or a piece of tail from one point to another, `radius` thick where it starts (world metres). */
  const drawRod = (at: number, from: THREE.Vector3, to: THREE.Vector3, radius: number) => {
    v1.subVectors(to, from);
    const length = Math.max(1e-4, v1.length());
    v1.divideScalar(length);
    v2.set(Math.abs(v1.y) < 0.9 ? 0 : 1, Math.abs(v1.y) < 0.9 ? 1 : 0, 0).cross(v1).normalize();
    v3.crossVectors(v2, v1);
    basis.makeBasis(v2.multiplyScalar(radius), v1.multiplyScalar(length), v3.multiplyScalar(radius));
    basis.setPosition(from);
    limbs.setMatrixAt(at, basis);
  };
  /** A hand or foot at a wrist or ankle pointing a way: `half` its half sizes (world metres). */
  const drawPaw = (at: number, wrist: THREE.Vector3, way: THREE.Vector3, half: readonly [number, number, number], k: number) => {
    v3.copy(way).normalize();
    v1.copy(Math.abs(v3.y) > 0.95 ? forward : up);
    v1.addScaledVector(v3, -v1.dot(v3)).normalize();
    v2.crossVectors(v1, v3);
    basis.makeBasis(v2.multiplyScalar(half[0] * k), v1.multiplyScalar(half[1] * k), v3.multiplyScalar(half[2] * k));
    basis.setPosition(v1.copy(wrist).addScaledVector(way, half[2] * k * 0.75));
    paws.setMatrixAt(at, basis);
  };
  const hide = (i: number) => {
    torsos.setMatrixAt(i, hidden);
    heads.setMatrixAt(i, hidden);
    for (let j = 0; j < LIMBS; j++) limbs.setMatrixAt(i * LIMBS + j, hidden);
    for (let j = 0; j < PAWS; j++) paws.setMatrixAt(i * PAWS + j, hidden);
    patches.setMatrixAt(i, hidden);
    dark.setX(i, 0);
  };

  let last: number | null = null;
  let walkerLast: { x: number; y: number; z: number; time: number } | null = null;
  const lastFeet = { x: 0, y: 0, z: 0, time: 0 };
  let walkerSpeed = 0;
  let walkerRising = 0;
  /** A treat the walker holds out this frame, or null; and the one monkey coming for it, or null. */
  let treatNow: GateTreat | null = null;
  let boldOne: Monkey | null = null;

  /** Where along its rail a point is. */
  const alongRail = (rail: Rail, x: number, z: number) => (x - rail.ax) * rail.dx + (z - rail.az) * rail.dz;

  /**
   * Off along its rail, away from what frightened it at (x, z), and those near it on the same rail with it, in a file
   * that keeps the order they sat in: the one in front runs farthest, each behind it stops short of the one ahead.
   * One left with no room to run leaps off the far side. Those farther from it set off a moment after it, and all of
   * them `delay` seconds later still.
   */
  const startle = (monkey: Monkey, time: number, fromX: number, fromZ: number, touching = false, delay = 0) => {
    const rail = monkey.rail;
    const from = alongRail(rail, fromX, fromZ);
    let dir = monkey.s >= from ? 1 : -1;
    if (Math.abs(monkey.s - from) < 0.2) dir = monkey.s > rail.length / 2 ? -1 : 1;
    const fleeing = (other: Monkey) => other.mode === "round" || other.mode === "back" || other.mode === "wary" || (other.mode === "flee" && other.dir === dir);
    const party = monkeys.filter((other) => other.rail === rail && other.index !== BABY && !other.hidden && (other === monkey || (fleeing(other) && Math.abs(other.s - monkey.s) < ALARM)));
    // From the front of the file to its back.
    party.sort((a, b) => (b.s - a.s) * dir);
    // The first stops short of anyone farther on who is not running with it.
    let limit = dir > 0 ? rail.length - 0.25 : 0.25;
    for (const other of monkeys) {
      if (other.rail !== rail || other.index === BABY || other.hidden || party.includes(other)) continue;
      if ((other.s - party[0].s) * dir > 0) limit = dir > 0 ? Math.min(limit, other.s - FLEE.gap) : Math.max(limit, other.s + FLEE.gap);
    }
    for (const one of party) {
      let target = one.s + dir * FLEE.distance;
      target = dir > 0 ? Math.min(target, limit) : Math.max(target, limit);
      target = clearOfPosts(rail, target, one.s, POST_ROOM * one.member.size * 0.75);
      limit = target - dir * FLEE.gap;
      one.calm = 0;
      if ((target - one.s) * dir < FLEE.least || (one === monkey && touching)) {
        // Nowhere to go along the rail: off the far side, at once if it is the one frightened, else a moment after.
        one.mode = "drop";
        one.since = time + delay + (one === monkey ? 0 : 0.1 + 0.2 * one.own);
        railPoint(rail, one.s, v1);
        one.leapX = v1.x;
        one.leapY = v1.y;
        one.leapZ = v1.z;
      } else {
        one.mode = "flee";
        one.dir = dir;
        one.target = target;
        one.gait = RUN;
        one.travelled = 0;
        one.since = time + delay + (Math.abs(one.s - monkey.s) < 1 ? 0 : 0.12 + 0.2 * one.own);
      }
    }
  };

  /** What a monkey does this frame: its round, or running from the walker, watching them, going back, or away off its rail. */
  const think = (monkey: Monkey, time: number, dt: number, walker: { x: number; y: number; z: number } | null, fear: number) => {
    const plan = planAt(monkey.round, time, monkey.plan);
    const rail = monkey.rail;
    railPoint(rail, monkey.mode === "gone" ? plan.s : monkey.s, v1);
    const near = walker && Math.abs(walker.y - v1.y) < FEAR.height ? Math.hypot(walker.x - v1.x, walker.z - v1.z) : Infinity;
    const settled = near > Math.max(CALM.least, fear + CALM.beyond);
    const frightened = walker !== null && near < fear;
    const touching = near < TOUCH;
    switch (monkey.mode) {
      case "round":
        monkey.s = plan.s;
        if (plan.moving) {
          monkey.gait = plan.gait;
          monkey.dir = plan.dir;
          monkey.travelled = plan.travelled;
        }
        if (frightened && walker) startle(monkey, time, walker.x, walker.z, touching);
        break;
      case "flee":
      case "back": {
        // A moment's pause before it runs, if it took fright from another.
        if (monkey.mode === "flee" && time < monkey.since) break;
        // Overtaken by the walker as it runs: it doubles back past them, or leaps off if they are on it.
        if (monkey.mode === "flee" && frightened && walker && (alongRail(rail, walker.x, walker.z) - monkey.s) * monkey.dir > 0) {
          startle(monkey, time, walker.x, walker.z, touching);
          break;
        }
        const target = monkey.mode === "flee" ? monkey.target : plan.s;
        const gait = monkey.mode === "flee" ? RUN : WALK;
        const dir = Math.sign(target - monkey.s);
        const left = Math.abs(target - monkey.s);
        const step = Math.min(left, speedAt(rail, monkey.s, gait, gait.speed * (0.85 + 0.15 * monkey.member.size), Math.max(left, 0.4)) * dt);
        monkey.s += dir * step;
        monkey.travelled += step;
        monkey.gait = gait;
        if (dir !== 0) monkey.dir = dir;
        if (monkey.mode === "flee") {
          if (left - step < 0.01) {
            // Somewhere to sit: with a snatched treat, to eat it.
            monkey.mode = monkey.holding ? "feast" : "wary";
            monkey.since = time;
            monkey.calm = 0;
            if (monkey.holding) monkey.holding.before = monkey.holding.eaten;
          }
        } else {
          if (frightened && walker) startle(monkey, time, walker.x, walker.z, touching);
          else if (left - step < 0.02 && !plan.moving) monkey.mode = "round";
          else if (plan.moving && left < 0.05 && plan.dir === monkey.dir) monkey.mode = "round";
        }
        break;
      }
      case "wary":
        if (frightened && walker) startle(monkey, time, walker.x, walker.z, touching);
        else {
          monkey.calm = settled ? monkey.calm + dt : 0;
          if (monkey.calm > CALM.wait) {
            monkey.mode = "back";
            monkey.travelled = 0;
          }
        }
        break;
      case "drop":
        if (time >= monkey.since + DROP_TIME) {
          monkey.mode = "gone";
          monkey.calm = 0;
        }
        break;
      case "gone":
        // Whatever it took with it is eaten out of sight.
        monkey.holding = null;
        monkey.calm = settled ? monkey.calm + dt : 0;
        if (monkey.calm > CALM.wait * 1.5) {
          monkey.mode = "climb";
          monkey.since = time;
          monkey.s = plan.s;
        }
        break;
      case "climb":
        if (time - monkey.since > CLIMB_TIME) {
          monkey.mode = Math.abs(plan.s - monkey.s) > 0.05 ? "back" : "round";
          monkey.travelled = 0;
        }
        break;
      case "bold": {
        // Coming along its rail to the treat held out, and sitting there to stare at it.
        const food = treatNow;
        if (walker && frightened && (walkerSpeed > FOOD.bolder || walkerRising > 0.8 || near < FOOD.bump)) {
          boldOne = null;
          monkey.coming = false;
          startle(monkey, time, walker.x, walker.z, near < FOOD.bump);
          break;
        }
        const target = food ? foodSpot(monkey, food) : null;
        if (!food || target === null || boldOne !== monkey) {
          // Put away, or out of reach: back to its round.
          if (boldOne === monkey) boldOne = null;
          monkey.coming = false;
          monkey.mode = "back";
          monkey.travelled = 0;
          break;
        }
        const dir = Math.sign(target - monkey.s);
        const left = Math.abs(target - monkey.s);
        const step = Math.min(left, speedAt(rail, monkey.s, WALK, WALK.speed * FOOD.pace * (0.85 + 0.15 * monkey.member.size), Math.max(left, 0.4)) * dt);
        monkey.s += dir * step;
        monkey.travelled += step;
        monkey.gait = WALK;
        if (dir !== 0) monkey.dir = dir;
        monkey.coming = left - step > 0.03;
        // The treat within its reach, the walker standing: a moment, and it goes for it.
        const within = Math.hypot(food.x - monkey.at.x, food.y - monkey.at.y, food.z - monkey.at.z) < FOOD.lunge + ARM_REACH * monkey.k;
        monkey.eager = !monkey.coming && within && walkerSpeed < FOOD.still ? monkey.eager + dt : Math.max(0, monkey.eager - 0.5 * dt);
        if (monkey.eager > FOOD.wait) {
          monkey.mode = "grab";
          monkey.since = time;
          monkey.snatched = false;
          monkey.lunge.set(food.x, food.y, food.z);
        }
        break;
      }
      case "grab": {
        // The lunge: the treat taken part of the way through, if its hand closes on it there; pulled away, it misses.
        const u = (time - monkey.since) / FOOD.grab;
        const food = treatNow;
        if (food && u < FOOD.take) monkey.lunge.set(food.x, food.y, food.z);
        if (!monkey.snatched && u >= FOOD.take) {
          monkey.snatched = true;
          if (food && Math.hypot(food.x - monkey.paw.x, food.y - monkey.paw.y, food.z - monkey.paw.z) < FOOD.grip) {
            // What it is, read before it is taken: once taken, the walker's hand no longer says.
            const { kind, left, bites } = food;
            if (food.snatch()) monkey.holding = { kind, left, bites, eaten: 0, before: 0 };
          }
        }
        if (u >= 1) {
          boldOne = null;
          monkey.coming = false;
          // Off along its rail, away from the walker, with the treat or without it.
          startle(monkey, time, walker ? walker.x : monkey.lunge.x, walker ? walker.z : monkey.lunge.z);
        }
        break;
      }
      case "feast": {
        // Sitting out of reach, eating it a bite at a time; off again if the walker comes after it.
        const holding = monkey.holding;
        if (frightened && walker) {
          startle(monkey, time, walker.x, walker.z, touching);
          break;
        }
        if (!holding) {
          monkey.mode = "wary";
          monkey.since = time;
          break;
        }
        // A bite each time its hand comes up from the food, once it has sat down.
        const chew = time - monkey.since - FOOD.settle;
        holding.eaten = Math.min(holding.left, holding.before + Math.max(0, Math.floor((chew - FOOD.bite * FOOD.bitten) / FOOD.bite) + 1));
        // The last bite taken and its hand back down from its mouth, it is done, and drops what is left.
        if (holding.eaten >= holding.left && chew > (holding.left - holding.before - 1 + EAT_UP) * FOOD.bite + 0.4) {
          monkey.holding = null;
          monkey.mode = "wary";
          monkey.since = time;
          monkey.calm = 0;
        }
        break;
      }
    }
  };

  /**
   * Where along its rail a monkey sits to reach a treat held out: the point of the rail nearest it, short of the rail's
   * ends, of the posts, and of any other monkey between; or null if the treat is too far from the rail.
   */
  const foodSpot = (monkey: Monkey, food: GateTreat): number | null => {
    const rail = monkey.rail;
    let s = clamp(alongRail(rail, food.x, food.z), 0.3, rail.length - 0.3);
    railPoint(rail, s, v1);
    if (Math.hypot(food.x - v1.x, food.z - v1.z) > FOOD.beyond || Math.abs(food.y - v1.y) > 2) return null;
    for (const other of monkeys) {
      if (other === monkey || other.rail !== rail || other.index === BABY || other.hidden) continue;
      if ((other.s - monkey.s) * (s - monkey.s) > 0 && Math.abs(other.s - monkey.s) < Math.abs(s - monkey.s) + FLEE.gap) s = other.s - Math.sign(s - monkey.s) * FLEE.gap;
    }
    return clearOfPosts(rail, s, monkey.s, POST_ROOM * monkey.member.size * 0.75);
  };

  /** The monkey that comes for a treat just held out: of those sitting or about their round, not the mother, the nearest along its rail to where it would sit to reach it. */
  const chooseBold = (food: GateTreat) => {
    let best: Monkey | null = null;
    let nearest = Infinity;
    for (const monkey of monkeys) {
      if (monkey.index === BABY || monkey.member.carries !== undefined || monkey.hidden || monkey.holding) continue;
      if (monkey.mode !== "round" && monkey.mode !== "wary" && monkey.mode !== "back") continue;
      const rail = monkey.rail;
      const s = clamp(alongRail(rail, food.x, food.z), 0.3, rail.length - 0.3);
      railPoint(rail, s, v1);
      if (Math.hypot(food.x - v1.x, food.y - v1.y - 0.3, food.z - v1.z) > FOOD.come) continue;
      const off = Math.abs(monkey.s - s);
      if (off < FOOD.notice + 2 && off < nearest) {
        nearest = off;
        best = monkey;
      }
    }
    if (best) {
      boldOne = best;
      best.mode = "bold";
      best.eager = 0;
      best.coming = true;
      best.travelled = 0;
    }
  };

  /** Where the walker's head is, in the gate's frame, or null. */
  let watched: THREE.Vector3 | null = null;
  const watchedAt = new THREE.Vector3();
  /** Where the walker's cat's head is, or null while it is not out; and the paper planes thrown; in the gate's frame. */
  let pet: THREE.Vector3 | null = null;
  const petAt = new THREE.Vector3();
  let planesNow: readonly GatePlane[] = NO_PLANES;
  const planeAt = new THREE.Vector3();
  const foodAt = new THREE.Vector3();
  const looked: [number, number, number] = [0, 0, 0];

  /** A paper plane flying at a monkey, or coming down beside it, sends it off along its rail as the walker does; one that hits it, off the rail. */
  const scareByPlanes = (monkey: Monkey, time: number) => {
    if (monkey.hidden || monkey.mode === "drop" || monkey.mode === "gone" || monkey.mode === "climb") return;
    // Its middle, a little below its head.
    const cx = monkey.at.x;
    const cy = monkey.at.y - 0.15 * monkey.k;
    const cz = monkey.at.z;
    for (const plane of planesNow) {
      const dx = plane.x - cx;
      const dy = plane.y - cy;
      const dz = plane.z - cz;
      let hit = false;
      let near: boolean;
      if (plane.resting) near = plane.still < PLANE.settling && Math.hypot(dx, dz) < PLANE.landed && Math.abs(dy) < 1.2;
      else {
        // How near it will pass in the next moment, flying on as it flies now.
        const speed2 = plane.vx * plane.vx + plane.vy * plane.vy + plane.vz * plane.vz;
        const t = speed2 > 1e-6 ? clamp(-(dx * plane.vx + dy * plane.vy + dz * plane.vz) / speed2, 0, PLANE.ahead) : 0;
        hit = Math.hypot(dx, dy, dz) < PLANE.hit;
        near = hit || Math.hypot(dx + plane.vx * t, dy + plane.vy * t, dz + plane.vz * t) < PLANE.near;
      }
      // Running already, it minds only a hit.
      if (monkey.mode === "flee" ? hit : near) {
        // A beat before it bolts, as it starts at the thing coming at it: time enough for a well-thrown plane to hit it.
        startle(monkey, time, plane.x, plane.z, hit, hit ? 0 : 0.12 + 0.14 * monkey.own);
        return;
      }
    }
  };

  /** The head's turn toward where it would look: at food held out, at the walker when near, or about it as monkeys look about. */
  const lookTargets = (monkey: Monkey, time: number, sittingNow: boolean): [number, number, number] => {
    const feasting = monkey.mode === "feast";
    const act = monkey.mode === "round" ? monkey.plan.act : feasting ? "eat" : "wary";
    const seed = monkey.index + 0.37;
    // Looking about: a quick turn to somewhere new every few seconds, then still.
    const period = 2.2 + 1.6 * hash(monkey.index, 3.1);
    const beat = (time + monkey.own * 10) / period;
    const n = Math.floor(beat);
    const w = smooth(0, 0.1, beat - n);
    const yawAt = (j: number) => (hash(j, seed) * 2 - 1) * 1.1;
    const pitchAt = (j: number) => (hash(j, seed + 7.3) * 2 - 1) * 0.22 + 0.06;
    let yaw = yawAt(n - 1) + (yawAt(n) - yawAt(n - 1)) * w;
    let pitch = pitchAt(n - 1) + (pitchAt(n) - pitchAt(n - 1)) * w;
    let roll = 0;
    if (act === "groom") {
      yaw = 0.1 * Math.sin(time * 0.7 + seed);
      pitch = 0.55;
    } else if (act === "groomed") {
      yaw *= 0.35;
      pitch = 0.32;
    } else if (act === "play") {
      yaw = 0.15 * Math.sin(time * 2.3 + seed);
      pitch = 0.05;
      roll = 0.2 * Math.sin(time * 1.7 + seed);
    } else if (act === "cradle" || act === "tend") {
      // Now and again down at the baby.
      if (act === "tend" || frac(time / 9 + monkey.own) < 0.3) {
        yaw = 0.15;
        pitch = 0.62;
      }
    } else if (act === "scratch") roll = -0.25;
    else if (act === "eat") {
      // Chewing, between the times its hand goes up to its mouth: a snatched treat once it has sat down with it.
      const into = feasting ? time - monkey.since - FOOD.settle : monkey.plan.into;
      if ((!feasting || into > 0) && frac(into / EAT_ROUND + (feasting ? 0 : monkey.own)) > EAT_UP) pitch += 0.04 * Math.sin(time * 13);
    }
    if (!sittingNow) {
      yaw *= 0.3;
      pitch = -0.1;
      roll = 0;
    }
    // Whom it watches: food held out near it, the walker when near (from farther while it runs or is wary), or the
    // walker's cat if that is nearer; with none of them about, a paper plane come to rest beside it. The one coming for
    // the food, or lunging at it, looks at nothing else.
    let target: THREE.Vector3 | null = null;
    let range = 0;
    let distance = Infinity;
    let fixed = false;
    if (watched) {
      const d = Math.hypot(watched.x - monkey.at.x, watched.z - monkey.at.z);
      const r = monkey.mode === "round" ? WATCH : WATCH * 1.6;
      if (d < r) {
        target = watched;
        range = r;
        distance = d;
      }
    }
    if (pet) {
      const d = Math.hypot(pet.x - monkey.at.x, pet.z - monkey.at.z);
      if (d < CAT.watch && d < distance) {
        target = pet;
        range = CAT.watch;
        distance = d;
      }
    }
    if (treatNow && (monkey.mode === "round" || monkey.mode === "wary" || monkey.mode === "back")) {
      const d = Math.hypot(treatNow.x - monkey.at.x, treatNow.z - monkey.at.z);
      if (d < FOOD.notice) {
        target = foodAt.set(treatNow.x, treatNow.y, treatNow.z);
        range = FOOD.notice;
        distance = d;
      }
    }
    if (monkey.mode === "bold" || monkey.mode === "grab") {
      target = monkey.mode === "grab" || !treatNow ? monkey.lunge : foodAt.set(treatNow.x, treatNow.y, treatNow.z);
      fixed = true;
    }
    if (!target) {
      for (const plane of planesNow) {
        const d = Math.hypot(plane.x - monkey.at.x, plane.z - monkey.at.z);
        if (plane.resting && d < PLANE_LOOK && d < distance) {
          target = planeAt.set(plane.x, plane.y, plane.z);
          range = PLANE_LOOK;
          distance = d;
        }
      }
    }
    if (target && act !== "groom") {
      v1.copy(target).sub(monkey.at);
      const x = v1.dot(across);
      const z = v1.dot(forward);
      const wantYaw = Math.atan2(x, z);
      const wantPitch = -Math.atan2(v1.y, Math.max(0.1, Math.hypot(x, z)));
      const share = fixed ? 1 : 1 - smooth(range * 0.7, range, distance);
      yaw += (clamp(wantYaw, -1.45, 1.45) - yaw) * share;
      pitch += (clamp(wantPitch, -0.6, 0.6 + 0.3 * monkey.peer) - pitch) * share;
      // Its seat turns toward them, leaving its head the rest of the turn; leaning down to peer, it turns to face them.
      const reach = 0.6 + 0.8 * monkey.peer;
      if (sittingNow) monkey.turn += (clamp(wantYaw - Math.sign(wantYaw) * (1.0 - 0.8 * monkey.peer), -reach, reach) * share - monkey.turn) * 0.05;
    } else monkey.turn *= 0.95;
    looked[0] = clamp(yaw, -1.45, 1.45);
    looked[1] = clamp(pitch, -0.6, 0.7 + 0.2 * monkey.peer);
    looked[2] = roll;
    return looked;
  };

  // --- Treats snatched ---
  // A snatched treat is drawn as the walker's is (sim/walk/toolModels.ts): a tanghulu losing its hawthorns from the
  // top, or a sweet potato eaten down. One of each is made with the troop and drawn once as soon as the troop is,
  // shrunk to nothing out of sight under the plaza, so that its shaders are ready before the first snatch rather than
  // holding up the frame it comes in; another is made only if two monkeys hold the same at once.
  interface TreatModel {
    kind: WalkTreat;
    bites: number;
    model: THREE.Group;
    /** Shows it with `n` bites of it left. */
    left(n: number): void;
    /** Whether a monkey holds it this frame. */
    held: boolean;
  }
  const headAt = new THREE.Vector3();
  const headQuaternion = new THREE.Quaternion();
  const treatWay = new THREE.Vector3();
  const treatSide = new THREE.Vector3();
  const treatFront = new THREE.Vector3();
  const treatsOwned: { dispose(): void }[] = [];
  const treatModels: TreatModel[] = [];
  /** The parts of the first treats made that have not yet been drawn once. */
  const unready = new Set<THREE.Object3D>();
  const makeTreat = (kind: WalkTreat, bites: number): TreatModel => {
    let made: TreatModel;
    if (kind === "tanghulu") {
      const { model, berries } = createTanghuluModel(treatsOwned);
      // Eaten from the top: the lowest `n` are left.
      made = { kind, bites, model, left: (n) => berries.forEach((berry, j) => (berry.visible = j < n)), held: false };
    } else {
      const { model, bitten } = createSweetPotatoModel(treatsOwned, bites);
      made = { kind, bites, model, left: bitten, held: false };
    }
    made.model.matrixAutoUpdate = false;
    made.model.visible = false;
    group.add(made.model);
    treatModels.push(made);
    return made;
  };
  for (const kind of TREAT_KINDS) {
    // Each part shown as it is made (a sweet potato's flesh shows only once bitten, drawn as a tanghulu's hawthorns are).
    for (const part of makeTreat(kind, TREATS[kind].bites).model.children) {
      if (!(part instanceof THREE.Mesh) || !part.visible) continue;
      unready.add(part);
      part.frustumCulled = false;
      part.onAfterRender = () => {
        unready.delete(part);
        part.frustumCulled = true;
        Reflect.deleteProperty(part, "onAfterRender");
      };
    }
  }
  const treatFor = (kind: WalkTreat, bites: number): TreatModel => {
    for (const made of treatModels) if (!made.held && made.kind === kind && made.bites === bites) return made;
    return makeTreat(kind, bites);
  };
  /** Where a monkey's mouth is, as its head was last drawn. */
  const mouthOf = (monkey: Monkey, out: THREE.Vector3) => out.set(0, -0.03, 0.06).multiplyScalar(monkey.k).applyQuaternion(headQuaternion).add(headAt);
  /**
   * Draws the treat a monkey holds: in its right hand as it brings it back from the walker's to its mouth, in its
   * teeth as it runs or leaps, the stick or the sleeve across its mouth and the rest out to its right, and in its left
   * hand, the stick or the sleeve upright, as it sits and eats it.
   */
  const holdTreat = (monkey: Monkey, time: number) => {
    const holding = monkey.holding!;
    const made = treatFor(holding.kind, holding.bites);
    made.held = true;
    made.left(holding.left - holding.eaten);
    made.model.visible = true;
    // In its teeth.
    const at = mouthOf(monkey, v3);
    treatWay.set(-1, 0, 0).applyQuaternion(headQuaternion);
    treatFront.set(0, 0, 1).applyQuaternion(headQuaternion);
    if (monkey.mode === "grab") {
      // In its hand, on the way to its mouth.
      const back = smooth(FOOD.take + 0.12, 1, clamp((time - monkey.since) / FOOD.grab, 0, 1));
      at.copy(wrists[1]);
      v1.copy(handWays[1]).multiplyScalar(0.5).add(up).normalize();
      treatWay.lerp(v1, 1 - back).normalize();
      treatFront.lerp(forward, 1 - back).normalize();
    } else if (monkey.mode === "feast") {
      // Taken from its mouth into its left hand as it sits down to eat.
      const s = smooth(0, FOOD.settle * 0.8, time - monkey.since);
      at.lerp(wrists[0], s);
      v1.copy(handWays[0]).multiplyScalar(0.3).add(up).normalize();
      treatWay.lerp(v1, s).normalize();
      treatFront.lerp(forward, s).normalize();
    }
    treatSide.crossVectors(treatWay, treatFront).normalize();
    treatFront.crossVectors(treatSide, treatWay);
    made.model.matrix.makeBasis(treatSide.multiplyScalar(TREAT_SCALE), treatWay.multiplyScalar(TREAT_SCALE), treatFront.multiplyScalar(TREAT_SCALE)).setPosition(at);
    made.model.matrixWorldNeedsUpdate = true;
  };

  /** Places a monkey, works out its limbs, and draws it. */
  const draw = (monkey: Monkey, time: number, dt: number, snap: boolean) => {
    const i = monkey.index;
    const rail = monkey.rail;
    const k = monkey.k;
    const settle = snap ? 1 : 1 - Math.exp(-dt / 0.18);
    const quick = snap ? 1 : 1 - Math.exp(-dt / 0.11);

    monkey.hidden = monkey.mode === "gone" || (monkey.mode === "drop" && time - monkey.since > DROP_TIME * 0.97);
    if (monkey.hidden) {
      hide(i);
      // And the baby she carries.
      if (monkey.member.carries !== undefined) {
        monkeys[monkey.member.carries].hidden = true;
        hide(monkey.member.carries);
      }
      return;
    }
    const plan = monkey.plan;
    const moving =
      monkey.mode === "flee" || monkey.mode === "back"
        ? true
        : monkey.mode === "round"
          ? plan.moving
          : monkey.mode === "bold"
            ? monkey.coming
            : monkey.mode === "wary" || monkey.mode === "grab" || monkey.mode === "feast"
              ? false
              : true;
    monkey.up += ((moving ? 1 : 0) - monkey.up) * settle;
    const q = monkey.up;

    // Which way it faces.
    let yaw: number;
    if (monkey.mode === "drop") yaw = Math.atan2(-rail.outX, -rail.outZ);
    else if (monkey.mode === "climb") yaw = time - monkey.since < CLIMB_TIME * 0.75 ? Math.atan2(rail.outX, rail.outZ) : yawFor(rail, plan.face);
    else if (moving) yaw = yawFor(rail, [monkey.dir || 1, 0]);
    else if (monkey.mode === "bold" || monkey.mode === "grab") {
      // Square on to the treat it means to take.
      railPoint(rail, monkey.s, v1);
      const food = monkey.mode === "grab" ? monkey.lunge : treatNow ?? monkey.lunge;
      yaw = Math.atan2(-(food.x - v1.x), -(food.z - v1.z));
      monkey.turn = 0;
    } else if (monkey.mode === "wary" || monkey.mode === "feast") yaw = yawFor(rail, [-monkey.dir || -1, 0.5]);
    else yaw = yawFor(rail, plan.face);
    if (!moving) yaw += monkey.turn;
    monkey.yaw = snap ? yaw : monkey.yaw + wrap(yaw - monkey.yaw) * quick;
    face(monkey.yaw);

    // Where it is: on its rail, or leaping off it or climbing back.
    framePitch = 0;
    frameK = k;
    frameRail = rail;
    frameSlope = rail.slope;
    railPoint(rail, monkey.s, origin);
    let lift = 0;
    let tuck = 0;
    if (monkey.mode === "drop") {
      const u = (time - monkey.since) / DROP_TIME;
      const out = 1.1 * smooth(0.2, 1, u);
      const rise = 0.18 * Math.sin(Math.PI * clamp((u - 0.2) / 0.35, 0, 1)) - 2.4 * Math.max(0, (u - 0.35) / 0.65) ** 2;
      origin.set(monkey.leapX + rail.outX * out, monkey.leapY + rise, monkey.leapZ + rail.outZ * out);
      framePitch = 0.75 * smooth(0.3, 1, u);
      frameSlope = 0;
    } else if (monkey.mode === "climb") {
      const u = (time - monkey.since) / CLIMB_TIME;
      const out = 0.45 * (1 - smooth(0, 0.7, u));
      const below = 1.3 * (1 - smooth(0, 0.75, u));
      origin.x += rail.outX * out;
      origin.z += rail.outZ * out;
      origin.y -= below;
      framePitch = -1.1 * (1 - smooth(0.45, 0.8, u));
      frameSlope = 0;
    } else if (moving) {
      const hop = hopAt(rail, monkey.s);
      lift = hop.lift;
      tuck = hop.tuck;
    } else if (monkey.mode === "grab") {
      // The lunge: out over the rail's edge toward the walker's hand, nose first, as far as its arm (from about its
      // shoulders) needs to reach it, and back.
      const w = Math.sin(Math.PI * clamp((time - monkey.since) / FOOD.grab, 0, 1));
      v1.subVectors(monkey.lunge, origin);
      v1.y -= 0.3 * k;
      const out = clamp(v1.length() - ARM_REACH * k, 0, FOOD.lunge);
      origin.addScaledVector(v1.normalize(), out * w);
      framePitch = 0.45 * w;
    }

    // Its pose: sitting and on all fours, blended as it gets up or sits down.
    const act = monkey.mode === "round" ? plan.act : monkey.mode === "feast" ? "eat" : "wary";
    // The young lean down to peer at the walker's cat when it comes below them.
    const peering =
      pet !== null && monkey.member.plays !== undefined && !moving && (monkey.mode === "round" || monkey.mode === "wary") && Math.hypot(pet.x - monkey.at.x, pet.z - monkey.at.z) < CAT.peer;
    monkey.peer += ((peering ? 1 : 0) - monkey.peer) * (snap ? 1 : 1 - Math.exp(-dt / 0.45));
    // Eating what it snatched, it starts once it has sat down, and its hand goes up to its mouth for each bite as the bites are counted (think).
    const into = monkey.mode === "round" ? plan.into : monkey.mode === "feast" ? time - monkey.since - FOOD.settle : 10;
    sitPose(sitting, act, into, monkey.mode === "round" ? plan.left : 10, time, monkey.mode === "feast" ? 0 : monkey.own, monkey.peer);
    const phase = monkey.mode === "climb" ? time * 2.2 : monkey.travelled / (monkey.gait.cycle * k);
    walkPose(walking, monkey.mode === "climb" || monkey.mode === "drop" ? WALK : monkey.gait, phase);
    if (tuck > 0 || lift > 0) hopPose(walking, tuck, lift / k);
    blendPoses(sitting, walking, q, pose);
    const sittingNow = q < 0.5;
    const [wantYaw, wantPitch, wantRoll] = lookTargets(monkey, time, sittingNow);
    monkey.headYaw += (wantYaw - monkey.headYaw) * quick;
    monkey.headPitch += (wantPitch - monkey.headPitch) * quick;
    monkey.headRoll += (wantRoll - monkey.headRoll) * quick;

    // The torso.
    const pelvis = place(pose.pelvis, monkey.pelvis);
    place(v1.copy(pose.pelvis).addScaledVector(pose.spine, BODY.spine), chest);
    const spine = monkey.torsoY.subVectors(chest, pelvis).normalize();
    const belly = turnWay(pose.belly, monkey.torsoZ);
    belly.addScaledVector(spine, -belly.dot(spine)).normalize();
    const side = monkey.torsoX.crossVectors(spine, belly);
    const breath = 1 + 0.018 * Math.sin(time * 2.4 + monkey.own * 6);
    basis.makeBasis(v1.copy(side).multiplyScalar(k * breath), v2.copy(spine).multiplyScalar(k), v3.copy(belly).multiplyScalar(k * breath));
    basis.setPosition(pelvis);
    torsos.setMatrixAt(i, basis);
    monkey.at.copy(origin);
    monkey.at.y += 0.35 * k;

    // The head, turned within the body's own turn.
    const head = place(pose.head, v1);
    basis.makeBasis(across, up, forward);
    quaternion.setFromRotationMatrix(basis);
    if (framePitch !== 0) quaternion.multiply(headTurn.setFromAxisAngle(v2.set(1, 0, 0), framePitch));
    euler.set(monkey.headPitch, monkey.headYaw, monkey.headRoll);
    quaternion.multiply(headTurn.setFromEuler(euler));
    matrix.compose(head, quaternion, scale.setScalar(k));
    heads.setMatrixAt(i, matrix);
    headAt.copy(head);
    headQuaternion.copy(quaternion);

    // Shoulders and hips, on the torso.
    for (let s = 0; s < 2; s++) {
      const sign = SIDES[s];
      shoulders[s].copy(chest).addScaledVector(side, sign * BODY.shoulder * k).addScaledVector(spine, -0.012 * k);
      hips[s].copy(pelvis).addScaledVector(side, sign * BODY.hip * k).addScaledVector(belly, 0.005 * k);
      place(pose.wrist[s], wrists[s]);
      place(pose.ankle[s], ankles[s]);
      if (pose.resting[s]) onRail(rail, wrists[s]);
      if (pose.resting[2 + s]) onRail(rail, ankles[s]);
      handWays[s].copy(place(v1.copy(pose.wrist[s]).add(pose.hand[s]), v2).sub(wrists[s])).normalize();
      footWays[s].copy(place(v1.copy(pose.ankle[s]).add(pose.foot[s]), v2).sub(ankles[s])).normalize();
    }

    // Grooming another: both hands in the fur of its back, parting it in turn, now and then one to its mouth.
    const groomed = monkey.member.grooms !== undefined ? monkeys[monkey.member.grooms] : null;
    if (groomed && act === "groom" && monkey.mode === "round" && groomed.mode === "round" && !groomed.hidden) {
      const w = (1 - q) * smooth(0, 0.6, plan.into) * smooth(0, 0.6, plan.left) * (1 - groomed.up);
      const gk = groomed.k;
      for (let s = 0; s < 2; s++) {
        const pick = time * 1.6 + s * 0.5 + monkey.own;
        const toMouth = s === 1 && frac(time / 7 + monkey.own) < 0.11;
        v1.copy(groomed.pelvis)
          .addScaledVector(groomed.torsoY, (0.13 + 0.035 * Math.sin(pick * 0.9)) * gk)
          .addScaledVector(groomed.torsoZ, -0.072 * gk)
          .addScaledVector(groomed.torsoX, (SIDES[s] * 0.03 + 0.012 * Math.sin(pick * Math.PI * 2)) * gk);
        if (toMouth) v1.copy(head).addScaledVector(forward, 0.05 * k).addScaledVector(up, -0.035 * k);
        wrists[s].lerp(v1, w);
        handWays[s].lerp(v2.copy(groomed.torsoZ).negate(), w).normalize();
      }
    }

    // A mother's baby: placed against her belly, and her hands round it while she sits.
    const babyIndex = monkey.member.carries;
    if (babyIndex !== undefined) {
      const baby = monkeys[babyIndex];
      placeBaby(baby, monkey, time);
      const w = 1 - q;
      for (let s = 0; s < 2; s++) {
        const sign = SIDES[s];
        v1.copy(baby.pelvis)
          .addScaledVector(spine, 0.12 * baby.k)
          .addScaledVector(belly, 0.07 * baby.k)
          .addScaledVector(side, sign * 0.036 * k);
        if (act === "tend" && s === 0) {
          // Picking through its fur.
          v1.addScaledVector(spine, (0.06 + 0.02 * Math.sin(time * 5)) * baby.k).addScaledVector(side, -0.03 * k + 0.012 * Math.sin(time * 3.1) * k);
        }
        wrists[s].lerp(v1, w);
        handWays[s].lerp(v2.copy(side).multiplyScalar(-sign).addScaledVector(spine, 0.3), w).normalize();
      }
    }

    // Lunging: the right hand out to the walker's (as far as the arm reaches: see bend), and back; with what it took,
    // back up to its mouth, to carry it off in its teeth.
    if (monkey.mode === "grab") {
      const u = clamp((time - monkey.since) / FOOD.grab, 0, 1);
      const back = smooth(FOOD.take + 0.12, 1, u);
      if (monkey.holding) {
        wrists[1].copy(v2.copy(monkey.lunge).lerp(mouthOf(monkey, v3), back));
        handWays[1].lerp(v1.subVectors(monkey.lunge, shoulders[1]).normalize(), 1 - back).normalize();
      } else {
        const w = smooth(0, FOOD.take, u) * (1 - back);
        wrists[1].lerp(monkey.lunge, w);
        handWays[1].lerp(v1.subVectors(monkey.lunge, shoulders[1]).normalize(), w).normalize();
      }
    }

    // Elbows and knees.
    for (let s = 0; s < 2; s++) {
      bend(shoulders[s], wrists[s], BODY.upperArm * k, BODY.forearm * k, turnWay(pose.elbowPole[s], v1), elbows[s]);
      bend(hips[s], ankles[s], BODY.thigh * k, BODY.shin * k, turnWay(pose.kneePole[s], v1), knees[s]);
      drawRod(i * LIMBS + s, shoulders[s], elbows[s], BODY.radius.upperArm * k);
      drawRod(i * LIMBS + 2 + s, elbows[s], wrists[s], BODY.radius.forearm * k);
      drawRod(i * LIMBS + 4 + s, hips[s], knees[s], BODY.radius.thigh * k);
      drawRod(i * LIMBS + 6 + s, knees[s], ankles[s], BODY.radius.shin * k);
      drawPaw(i * PAWS + s, wrists[s], handWays[s], BODY.hand, k);
      drawPaw(i * PAWS + 2 + s, ankles[s], footWays[s], BODY.foot, k);
    }
    // Its right hand, which grabs, where it reached to.
    monkey.paw.copy(wrists[1]);

    if (monkey.holding) holdTreat(monkey, time);

    // The tail: hanging down off the side of the rail while it sits, carried out behind as it walks.
    tail[0].copy(pelvis).addScaledVector(spine, -0.075 * k).addScaledVector(belly, -0.035 * k);
    const hangSide = monkey.member.tailSide;
    const along = alongRail(rail, tail[0].x, tail[0].z);
    const sway = Math.sin(time * 0.9 + monkey.own * 9);
    // Hanging.
    v1.copy(tail[0]).addScaledVector(forward, -0.03 * k).addScaledVector(up, -0.035 * k);
    v1.x += rail.outX * hangSide * 0.02 * k;
    v1.z += rail.outZ * hangSide * 0.02 * k;
    railPoint(rail, along, v2);
    v2.x += rail.outX * hangSide * (RAIL.railHalf + 0.018);
    v2.z += rail.outZ * hangSide * (RAIL.railHalf + 0.018);
    v2.y -= 0.015;
    v3.copy(v2).addScaledVector(up, -0.085 * k);
    v3.x += rail.dx * 0.012 * k * sway;
    v3.z += rail.dz * 0.012 * k * sway;
    // Carried.
    const carried = monkey.mode === "drop" || monkey.mode === "climb" ? 1 : pose.tailUp;
    tail[1].copy(tail[0]).addScaledVector(spine, -0.045 * k).addScaledVector(up, 0.03 * k).lerp(v1, 1 - carried);
    tail[2].copy(tail[1]).addScaledVector(spine, -0.065 * k).addScaledVector(up, 0.012 * k).lerp(v2, 1 - carried);
    tail[3]
      .copy(tail[2])
      .addScaledVector(spine, -0.055 * k)
      .addScaledVector(up, -0.035 * k)
      .addScaledVector(side, 0.012 * k * Math.sin(time * 3 + monkey.own * 5))
      .lerp(v3, 1 - carried);
    for (let piece = 0; piece < 3; piece++) drawRod(i * LIMBS + 8 + piece, tail[piece], tail[piece + 1], BODY.tail[piece] * k);

    // The soft patch under it on the rail, gone as it bounds up or leaps off.
    const onTop = monkey.mode === "drop" || monkey.mode === "climb" ? 0 : 1 - smooth(0.03, 0.3, lift);
    railPoint(rail, monkey.s, v1);
    v1.y += 0.004;
    v2.set(rail.dx, rail.slope, rail.dz).normalize();
    v3.set(-rail.dz, 0, rail.dx);
    const normal = chest.crossVectors(v3, v2).normalize();
    basis.makeBasis(v3.crossVectors(normal, v2).multiplyScalar(2 * RAIL.railHalf - 0.02), normal, v2.multiplyScalar(0.42 * k));
    basis.setPosition(v1);
    patches.setMatrixAt(i, basis);
    dark.setX(i, 0.45 * onTop);
  };

  /** The baby against its mother's belly, facing her, its head turned to peep out one side or the other; held as she walks, slung under her. */
  const placeBaby = (baby: Monkey, mother: Monkey, time: number) => {
    const i = baby.index;
    const k = baby.k;
    const mk = mother.k;
    const ms = mother.torsoY;
    const mb = mother.torsoZ;
    const mx = mother.torsoX;
    baby.hidden = mother.hidden;
    baby.mode = mother.mode;
    baby.s = mother.s;
    const pelvis = baby.pelvis.copy(mother.pelvis).addScaledVector(ms, 0.07 * mk).addScaledVector(mb, 0.09 * mk);
    baby.torsoY.copy(ms);
    baby.torsoZ.copy(mb).negate();
    baby.torsoX.crossVectors(baby.torsoY, baby.torsoZ);
    basis.makeBasis(v1.copy(baby.torsoX).multiplyScalar(k), v2.copy(baby.torsoY).multiplyScalar(k), v3.copy(baby.torsoZ).multiplyScalar(k));
    basis.setPosition(pelvis);
    torsos.setMatrixAt(i, basis);
    const chestAt = v1.copy(pelvis).addScaledVector(ms, BODY.spine * k);
    // Its head: peeping out to one side, now the other.
    const peep = Math.sin(time * 0.35 + baby.own * 7);
    const turnSide = Math.sign(peep) * smooth(0, 0.5, Math.abs(peep));
    const head = v2.copy(chestAt).addScaledVector(ms, 0.075 * k * BABY_HEAD).addScaledVector(mb, 0.04 * k);
    v3.copy(mx).multiplyScalar(turnSide * 0.9).addScaledVector(mb, 0.55).addScaledVector(ms, 0.1 * Math.sin(time * 0.8 + baby.own)).normalize();
    const headUp = babyHeadUp.copy(ms).addScaledVector(v3, -ms.dot(v3)).normalize();
    const headSide = babyHeadSide.crossVectors(headUp, v3);
    basis.makeBasis(headSide, headUp, v3);
    quaternion.setFromRotationMatrix(basis);
    matrix.compose(head, quaternion, scale.setScalar(k * BABY_HEAD));
    heads.setMatrixAt(i, matrix);
    // Arms round her sides, legs gripping her lower belly.
    for (let s = 0; s < 2; s++) {
      const sign = SIDES[s];
      babyShoulders[s].copy(chestAt).addScaledVector(baby.torsoX, sign * BODY.shoulder * k).addScaledVector(ms, -0.012 * k);
      babyHips[s].copy(pelvis).addScaledVector(baby.torsoX, sign * BODY.hip * k);
      // The baby's own +x is her -x.
      babyWrists[s].copy(mother.pelvis).addScaledVector(ms, 0.19 * mk).addScaledVector(mx, -sign * 0.06 * mk).addScaledVector(mb, 0.025 * mk);
      babyAnkles[s].copy(mother.pelvis).addScaledVector(ms, 0.045 * mk).addScaledVector(mx, -sign * 0.055 * mk).addScaledVector(mb, 0.065 * mk);
      bend(babyShoulders[s], babyWrists[s], BODY.upperArm * k, BODY.forearm * k, v3.copy(ms).negate().addScaledVector(baby.torsoX, sign), babyElbows[s]);
      bend(babyHips[s], babyAnkles[s], BODY.thigh * k, BODY.shin * k, v3.copy(ms).multiplyScalar(0.5).addScaledVector(baby.torsoX, sign).addScaledVector(mb, 0.5), babyKnees[s]);
      drawRod(i * LIMBS + s, babyShoulders[s], babyElbows[s], BODY.radius.upperArm * k);
      drawRod(i * LIMBS + 2 + s, babyElbows[s], babyWrists[s], BODY.radius.forearm * k);
      drawRod(i * LIMBS + 4 + s, babyHips[s], babyKnees[s], BODY.radius.thigh * k);
      drawRod(i * LIMBS + 6 + s, babyKnees[s], babyAnkles[s], BODY.radius.shin * k);
      drawPaw(i * PAWS + s, babyWrists[s], v3.copy(mb).negate().addScaledVector(mx, -sign * 0.6).normalize(), BODY.hand, k);
      drawPaw(i * PAWS + 2 + s, babyAnkles[s], v3.copy(mb).negate().addScaledVector(mx, -sign * 0.4).normalize(), BODY.foot, k);
    }
    // Its tail curls round against her lap (slung under her as she walks): hanging straight down it read as a stick from the baby to the rail.
    const curl = baby.member.tailSide;
    const sway = 0.008 * k * Math.sin(time * 1.3 + baby.own * 3);
    babyTail[0].copy(pelvis).addScaledVector(ms, -0.06 * k).addScaledVector(mb, 0.035 * k);
    babyTail[1].copy(babyTail[0]).addScaledVector(ms, -0.05 * k).addScaledVector(mb, 0.025 * k).addScaledVector(mx, curl * 0.035 * k);
    babyTail[2].copy(babyTail[1]).addScaledVector(ms, -0.018 * k).addScaledVector(mb, -0.008 * k).addScaledVector(mx, curl * 0.055 * k);
    babyTail[3].copy(babyTail[2]).addScaledVector(ms, 0.012 * k + sway).addScaledVector(mb, -0.035 * k).addScaledVector(mx, curl * 0.03 * k);
    for (let piece = 0; piece < 3; piece++) drawRod(i * LIMBS + 8 + piece, babyTail[piece], babyTail[piece + 1], BODY.tail[piece] * k * 1.15);
    patches.setMatrixAt(i, hidden);
    dark.setX(i, 0);
    if (baby.hidden) hide(i);
  };

  return {
    group,
    update(time, cameraX, cameraZ, walker, around) {
      group.visible = Math.hypot(cameraX - SEEN_FROM.x, cameraZ - SEEN_FROM.z) < MONKEYS_SEEN;
      if (!group.visible) {
        last = null;
        return;
      }
      const snap = last === null || time < last || time - last > 0.5;
      const dt = snap ? 0 : time - last!;
      last = time;
      // How fast the walker moves along the ground and up, smoothed over a few frames (as for the pigeons).
      if (walker && walkerLast && time > walkerLast.time && time - walkerLast.time < 0.5) {
        const step = time - walkerLast.time;
        const settle = 1 - Math.exp(-step / 0.15);
        walkerSpeed += (Math.hypot(walker.x - walkerLast.x, walker.z - walkerLast.z) / step - walkerSpeed) * settle;
        walkerRising += (Math.abs(walker.y - walkerLast.y) / step - walkerRising) * settle;
      }
      if (walker) {
        lastFeet.x = walker.x;
        lastFeet.y = walker.y;
        lastFeet.z = walker.z;
        lastFeet.time = time;
        walkerLast = lastFeet;
      } else walkerLast = null;
      const fear = FEAR.still + FEAR.perSpeed * Math.min(walkerSpeed, 12) + (walkerRising > 0.8 ? FEAR.jumping : 0);
      watched = walker ? watchedAt.set(walker.x, walker.y + 1.0, walker.z) : null;
      pet = around?.cat ? petAt.set(around.cat.x, around.cat.y + 0.2, around.cat.z) : null;
      planesNow = around?.planes ?? NO_PLANES;
      treatNow = around?.treat ?? null;
      if (snap) {
        // Starting afresh, or after a jump in the clock: everyone goes back to their round, with nothing in hand.
        for (const monkey of monkeys) {
          monkey.mode = "round";
          monkey.holding = null;
          monkey.coming = false;
          monkey.eager = 0;
        }
        boldOne = null;
      }
      // A treat held out near a rail, and none coming for it yet: the nearest that dares comes.
      if (boldOne && boldOne.mode !== "bold" && boldOne.mode !== "grab") boldOne = null;
      if (treatNow && !boldOne && walker) chooseBold(treatNow);
      for (const monkey of monkeys) {
        if (monkey.index === BABY) continue;
        if (!snap) scareByPlanes(monkey, time);
        think(monkey, time, dt, walker, fear);
      }
      for (const made of treatModels) {
        made.held = false;
        made.model.visible = false;
      }
      for (const monkey of monkeys) if (monkey.index !== BABY) draw(monkey, time, dt, snap);
      // The treats not yet drawn once are drawn now, shrunk to nothing under the plaza, until they have been.
      if (unready.size > 0) {
        for (const made of treatModels) {
          if (made.held) continue;
          made.model.visible = true;
          made.model.matrix.makeScale(1e-4, 1e-4, 1e-4).setPosition(SEEN_FROM.x, PLAZA.y - 3, SEEN_FROM.z);
          made.model.matrixWorldNeedsUpdate = true;
        }
      }
      for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true;
      dark.needsUpdate = true;
    },
    dispose() {
      for (const mesh of meshes) mesh.dispose();
      torsoGeometry_.dispose();
      headGeometry_.dispose();
      limbGeometry_.dispose();
      pawGeometry.dispose();
      patchGeometry.dispose();
      furMaterial.dispose();
      patchMaterial.dispose();
      for (const thing of treatsOwned) thing.dispose();
    },
  };
}
