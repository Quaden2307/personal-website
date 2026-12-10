import * as THREE from "three/webgpu";
import { cross, dFdx, dFdy, positionView } from "three/tsl";
import {
  BALUSTRADE,
  BOOTH,
  BOOTH_HEIGHT,
  BOOTH_ROOF,
  CENSER,
  FLIGHT_RUN,
  FLOOR,
  FOOT,
  LANTERNS,
  LANTERN_CAP,
  LANTERN_HALF,
  PAVILIONS,
  PAVILION_BASE,
  PAVILION_HEIGHT,
  PAVILION_ROOFS,
  PEOPLE,
  PERSON_HEAD_TOP,
  PERSON_RADIUS,
  PLAZA,
  STAIRS,
  STAIR_WALL,
  STONE,
  TABLE_HEIGHT,
  WIND,
  gust,
  onCenser,
  onStone,
  roofHeight,
  slopeHeight,
  standingAt,
  treadAt,
} from "./gate";
import type { Broom } from "./gateSweeper";

type Vec3Node = THREE.Node<"vec3">;

/**
 * Fallen leaves on the gate's plaza and stairs, blown about by its breeze (`gust` in gate.ts, the breeze that lifts
 * the ribbons, bends the incense smoke and sways the shrubs). They lie strewn over the paving, in clumps in the lee of
 * what stands on the plaza and by the balustrade's posts, and at the backs of the steps, out of the wind. A gust tears
 * more from the shrubs on the banks beside the stairs and the trees along the plaza's upwind side; they tumble down the
 * wind and settle, on the paving, a roof, a lantern's cap or someone's head. The lightest skitter on across the paving
 * and down the steps in the stronger gusts, coming to rest out of the wind, and now and then one goes over the
 * balustrade. They fly up round the walker's feet when they run through. Worked out on the CPU in the gate's frame,
 * about a seventh of a millisecond a frame in all (those lying still are looked at every fourth frame and not drawn
 * again), from a clock that may jump: a jump puts every leaf back where it began, so that the same time always shows
 * the same leaves.
 */

/** How many leaves there are. */
const COUNT = 720;
/** A leaf's length and width, and how far its sides curl up from its midrib, metres, at its middling size. */
const LEAF = { length: 0.11, width: 0.064, curl: 0.012 } as const;
/** How much leaves differ: in size, and in how far their sides curl up (a dry leaf curls more), as shares of LEAF's. */
const SIZES = [0.7, 1.35] as const;
const CURLS = [0.5, 2.2] as const;
/** The breeze along the wind, m/s: between gusts, and what a full gust adds (a gust's front crosses at 7 m/s). */
const BREEZE = { still: 0.7, gust: 6.8 } as const;
/**
 * A leaf in the air: how quickly it takes up the wind's speed (per second), the speed it falls at through still air,
 * how quickly it gets to it (per second), and how hard it swings from side to side as it falls, m/s.
 */
const AIR = { follow: 2.4, fall: 0.8, settle: 8, swing: 0.55 } as const;
/**
 * A leaf on the ground: the wind that sets it sliding, m/s, from the lightest, driest leaf to the flattest and dampest
 * (most leaves lie still in all but the strongest gusts); the share of the wind's speed it slides at; how quickly it
 * gets to that or stops (per second); and how much more wind than sets it sliding lifts it off the ground, m/s.
 */
const GROUND = { slide: [3, 10], share: 0.3, grip: 5, lift: 2.4 } as const;
/**
 * The chance that a lying leaf hops in each quarter of a second the wind is strong enough to lift it, and that a leaf
 * blown up against the balustrade goes over it.
 */
const LIFT_CHANCE = 0.08;
const OVER_CHANCE = 0.015;
/**
 * A gust at a shrub or a tree must be this strong to tear a leaf off it (0 to 1, as `gust` gives), and a leaf waits
 * this long at the least before one can, seconds, so that each gust takes a few and not all of them.
 */
const TEAR = 0.6;
const WAIT = [4, 40] as const;
/**
 * How much of the wind a leaf lying out of it feels (see `sheltered`), and how far behind something standing, metres,
 * its lee reaches.
 */
const SHELTER = 0.4;
const LEE = 0.7;
/**
 * A leaf that has lain still this long, seconds, may go (shrinking away over FADE seconds) to be torn off again, once
 * it is farther than UNSEEN from the camera, metres, where it is a speck.
 */
const REST = [60, 180] as const;
const FADE = 2;
const UNSEEN = 20;
/** Higher than this over the plaza or the step under it, metres, a leaf in the air meets nothing but a roof. */
const HIGH = 3.2;
/**
 * The walker scatters leaves within `reach` of their feet, metres, moving faster than `speed`, m/s. The air stirred up
 * by their feet carries a scattered leaf up for `loft` seconds, in which it slows its climb at `ease` a second, not
 * AIR.settle: up to the knee or so, where on its own it would rise no more than a hand's breadth.
 */
const KICK = { reach: 0.55, speed: 1.6, loft: 0.35, ease: 1.6 } as const;
/**
 * The sweeper's broom (gateSweeper.ts) pushes along what lies or drifts low within `reach` of the line of its twigs'
 * tips (metres), while it moves faster than `speed` (m/s), at `push` times its own speed or a little more; now and then
 * (`flip`, a share) one tumbles over as it goes.
 */
const SWEEP = { reach: 0.1, speed: 0.25, push: [1.05, 1.4], flip: 0.2 } as const;
/** Farther than this from the plaza's middle the leaves are too small to see and are neither moved nor drawn, metres. */
const SEEN_WITHIN = 260;
/**
 * Leaves this far from the camera, metres, are drawn smaller and smaller, and none past the second: there a leaf is a
 * speck of a pixel or two, and hundreds of them would only glitter as the camera moved.
 */
const DRAWN_WITHIN = [26, 34] as const;

/**
 * Colours of fallen leaves, linear RGB: dry browns, darker than the paving they lie on, and a tan, an ochre, a dull
 * yellow, a russet and a red, and a few still green.
 */
const COLOURS = [
  [0.2, 0.1, 0.035],
  [0.13, 0.07, 0.03],
  [0.2, 0.1, 0.035],
  [0.16, 0.12, 0.07],
  [0.26, 0.17, 0.07],
  [0.3, 0.18, 0.05],
  [0.36, 0.26, 0.05],
  [0.24, 0.07, 0.03],
  [0.22, 0.06, 0.03],
  [0.12, 0.14, 0.04],
  [0.08, 0.12, 0.03],
] as const;

/** What a leaf is doing. */
const WAITING = 0;
const FLYING = 1;
const LYING = 2;
const GOING = 3;

/** A leaf's own steady stream of numbers in 0..1, from its number and how many times it has been torn off. */
function draw(leaf: number, round: number): () => number {
  let state = (Math.imul(leaf + 1, 0x9e3779b1) ^ Math.imul(round + 1, 0x85ebca6b)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Whether (x, z) in the gate's frame is on the plaza inside its balustrade (open onto the stairs) or on the steps between the stairs' walls. */
function paved(x: number, z: number): boolean {
  const off = Math.abs(x);
  const rail = BALUSTRADE.inset + 0.12;
  if (z >= PLAZA.north) return off <= PLAZA.halfWidth - rail && z <= PLAZA.south - rail && (z >= PLAZA.north + rail || off <= STAIRS.halfWidth - STAIR_WALL.half);
  return z > FLOOR.south && off <= STAIRS.halfWidth - STAIR_WALL.half - 0.03;
}

/**
 * How high what stands at (x, z) in the gate's frame reaches, as it is drawn and no wider (the walk keeps the walker
 * further off), or null where nothing stands: the booth, the stone, the censer's bronze on its plinth, a pavilion's
 * column or its table, a stone lantern, a person.
 */
function standsAt(x: number, z: number): number | null {
  for (const person of PEOPLE) {
    if (Math.abs(x - person.x) < 0.5 && Math.abs(z - person.z) < 0.5 && Math.hypot(x - person.x, z - person.z) < PERSON_RADIUS * person.size * 0.85) {
      return standingAt(person.x, person.z) + PERSON_HEAD_TOP * person.size;
    }
  }
  if (z < PLAZA.north) return null;
  if (Math.abs(x - BOOTH.x) < BOOTH.halfWidth + 0.03 && Math.abs(z - BOOTH.z) < BOOTH.halfDepth + 0.03) return PLAZA.y + BOOTH_HEIGHT;
  if (onStone(x, z, 0.03)) return PLAZA.y + STONE.height;
  if (onCenser(x, z, -0.2)) return PLAZA.y + CENSER.rim;
  for (const p of PAVILIONS) {
    if (Math.abs(x - p.x) > p.half || Math.abs(z - p.z) > p.half) continue;
    const base = PLAZA.y + PAVILION_BASE.height;
    if (Math.hypot(x - p.x, z - p.z) < 0.25) return base + TABLE_HEIGHT;
    for (const cx of [-1, 1]) for (const cz of [-1, 1]) if (Math.abs(x - (p.x + cx * (p.half - 0.25))) < 0.21 && Math.abs(z - (p.z + cz * (p.half - 0.25))) < 0.21) return base + PAVILION_HEIGHT;
  }
  for (const lantern of LANTERNS) {
    if (Math.abs(x - lantern.x) < LANTERN_HALF + 0.02 && Math.abs(z - lantern.z) < LANTERN_HALF + 0.02) return standingAt(lantern.x, lantern.z) + LANTERN_CAP.tip;
  }
  return null;
}

/**
 * Where a leaf lies at (x, z) in the gate's frame, or null where it cannot: paved ground where nothing stands. What
 * stands there a leaf blows up against, or falls onto from above.
 */
function lieAt(x: number, z: number): number | null {
  return paved(x, z) && standsAt(x, z) === null ? standingAt(x, z) : null;
}

/**
 * Whether (x, z) in the gate's frame is out of the wind: at the back of a step, within a hand's breadth of the riser
 * of the step above, or on the plaza in the lee of something standing there or of the balustrade.
 */
function sheltered(x: number, z: number): boolean {
  if (z < PLAZA.north) {
    if (z <= FLOOR.south || Math.abs(x) > STAIRS.halfWidth) return false;
    const d = PLAZA.north - z;
    const along = d > FLIGHT_RUN + STAIRS.landing ? d - FLIGHT_RUN - STAIRS.landing : d;
    return along < FLIGHT_RUN && along % STAIRS.run > STAIRS.run - 0.14;
  }
  const ux = x - WIND[0] * LEE;
  const uz = z - WIND[1] * LEE;
  return !paved(ux, uz) || standsAt(ux, uz) !== null;
}

/** Height of the tiles of the roof over (x, z) in the gate's frame, the booth's or a pavilion's, or null under the open sky. */
function roofOver(x: number, z: number): number | null {
  for (const roof of [BOOTH_ROOF, ...PAVILION_ROOFS]) {
    if (Math.abs(x - roof.x) < roof.halfX && Math.abs(z - roof.z) < roof.halfZ) return roofHeight(roof, x, z);
  }
  return null;
}

/** What leaves drift against on the plaza at first, the larger more often: the booth, the stone, the censer, the pavilions, the stone lanterns. */
const DRIFTED: readonly { x: number; z: number }[] = [
  ...Array<{ x: number; z: number }>(3).fill(BOOTH),
  ...Array<{ x: number; z: number }>(2).fill(STONE),
  ...Array<{ x: number; z: number }>(3).fill(CENSER),
  ...PAVILIONS.flatMap((p) => [p, p]),
  ...LANTERNS.filter((lantern) => lantern.z > PLAZA.north),
];

/** An angle of its own for clump `clump` of leaves drifted against thing `thing`, radians. */
function clumpAngle(thing: number, clump: number): number {
  // The larger clump lies in its lee, where the wind drops what it carries; the other on the side the wind comes from,
  // where the wind piles them up against it.
  const lee = Math.atan2(WIND[1], WIND[0]);
  return (clump === 0 ? lee : lee + Math.PI) + (draw(thing, -11 - clump)() - 0.5) * 1.4;
}

/**
 * Where a leaf lies at first, in the gate's frame, into `at` (x, height, z), or false where it found nowhere. Most lie
 * in clumps: against something standing on the plaza (a larger clump in its lee and a smaller one on the side the
 * wind comes from), against the balustrade by its posts, most along its downwind sides, and at the backs of the steps, out of
 * the wind under the riser above, most along the stairs' walls. The rest lie anywhere on the plaza, more of them
 * downwind.
 */
function firstPlace(next: () => number, at: Float32Array): boolean {
  const kind = next();
  // How far out from what it drifted against: most close in, a few further.
  const deep = Math.min(1.2, -Math.log(1 - next() * 0.999) * 0.22);
  const rail = BALUSTRADE.inset + 0.12 + 0.02;
  let x: number;
  let z: number;
  if (kind < 0.3) {
    const which = Math.floor(next() * DRIFTED.length);
    const thing = DRIFTED[which];
    const clump = next() < 0.7 ? 0 : 1;
    const angle = clumpAngle(which, clump);
    const [ax, az] = [Math.cos(angle), Math.sin(angle)];
    // Out from its middle to where there is room to lie on the plaza's own paving (past a pavilion's base or the
    // censer's plinth): in strides of a quarter of a metre, then halving the last stride to within a centimetre.
    const clear = (r: number) => {
      const lie = lieAt(thing.x + ax * r, thing.z + az * r);
      return lie !== null && Math.abs(lie - PLAZA.y) < 1e-3;
    };
    let out = 0.25;
    while (out < 6 && !clear(out)) out += 0.25;
    if (out >= 6) return false;
    for (let stride = 0.125; stride > 0.01; stride /= 2) if (clear(out - stride)) out -= stride;
    out += deep * 0.8;
    // A clump reaches half a metre or so along what it lies against, thinning out at its ends.
    const along = (next() + next() - 1) * 0.55;
    [x, z] = [thing.x + ax * out - az * along, thing.z + az * out + ax * along];
  } else if (kind < 0.42) {
    // By one of the balustrade's posts, a bay and a half apart.
    const side = next();
    const post = (span: number) => {
      const posts = Math.floor(span / 1.5);
      return (Math.floor(next() * posts) + 0.5) / posts + (next() - 0.5) * (0.5 / span);
    };
    const acrossPlaza = () => (post(2 * (PLAZA.halfWidth - rail)) * 2 - 1) * (PLAZA.halfWidth - rail);
    const downPlaza = () => PLAZA.north + rail + post(PLAZA.south - PLAZA.north - 2 * rail) * (PLAZA.south - PLAZA.north - 2 * rail);
    if (side < 0.38) [x, z] = [acrossPlaza(), PLAZA.south - rail - deep];
    else if (side < 0.7) [x, z] = [PLAZA.halfWidth - rail - deep, downPlaza()];
    else if (side < 0.85) [x, z] = [-(PLAZA.halfWidth - rail - deep), downPlaza()];
    else [x, z] = [acrossPlaza(), PLAZA.north + rail + deep];
  } else if (kind < 0.55) {
    // At the back of a step, against the riser of the one above.
    const wall = STAIRS.halfWidth - STAIR_WALL.half - 0.06;
    x = next() < 0.6 ? (next() < 0.5 ? -1 : 1) * (wall - deep * 0.7) : (next() * 2 - 1) * wall;
    const flight = next() < 0.5 ? 0 : 1;
    const step = 1 + Math.floor(next() * (STAIRS.stepsPerFlight - 1));
    z = PLAZA.north - flight * (FLIGHT_RUN + STAIRS.landing) - step * STAIRS.run + 0.03 + 0.1 * next();
  } else {
    x = (Math.sqrt(next()) * 2 - 1) * (PLAZA.halfWidth - rail);
    z = PLAZA.north + Math.sqrt(next()) * (PLAZA.south - PLAZA.north);
  }
  const lie = lieAt(x, z);
  if (lie === null) return false;
  at[0] = x;
  at[1] = lie;
  at[2] = z;
  return true;
}

/** Where a gust tears a leaf off, in the gate's frame: the shrubs on the banks beside the stairs, or the trees along the plaza's upwind side. */
function source(next: () => number, at: Float32Array): void {
  if (next() < 0.6) {
    const side = next() < 0.5 ? -1 : 1;
    const x = side * (STAIRS.halfWidth + 1.4 + next() ** 1.5 * 11);
    const z = PLAZA.north - 2 - next() * (PLAZA.north - FLOOR.south - 4);
    at[0] = x;
    at[1] = FOOT + slopeHeight(x, z) + 0.6 + next() * 0.8;
    at[2] = z;
  } else {
    at[0] = -(PLAZA.halfWidth + 1.5 + next() * 3);
    at[1] = PLAZA.y + 1.5 + next() * 4;
    at[2] = PLAZA.north + 4 + next() * (PLAZA.south - PLAZA.north - 14);
  }
}

/** A leaf: a narrow blade drawn to a point at both ends, its sides curled up a little from the midrib, lying along +z. */
function leafGeometry(): THREE.BufferGeometry {
  // Along the leaf, from stalk to tip, and its half-width there.
  const rows = [
    [0, 0],
    [0.18, 0.62],
    [0.42, 1],
    [0.68, 0.86],
    [0.88, 0.45],
    [1, 0],
  ] as const;
  const positions: number[] = [];
  const index: number[] = [];
  for (const [along, half] of rows) {
    const z = (along - 0.5) * LEAF.length;
    const w = (half * LEAF.width) / 2;
    // Left edge, midrib, right edge: the edges curl up.
    positions.push(-w, LEAF.curl * half, z, 0, 0, z, w, LEAF.curl * half, z);
  }
  for (let r = 0; r + 1 < rows.length; r++) {
    const a = r * 3;
    const b = a + 3;
    index.push(a, a + 1, b, b, a + 1, b + 1, a + 1, a + 2, b + 1, b + 1, a + 2, b + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  // Never read for the light (see the material), but three.js draws a mesh without normals another way.
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(positions.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setIndex(index);
  return geometry;
}

export interface GateLeaves {
  readonly mesh: THREE.InstancedMesh;
  readonly material: THREE.Material;
  /**
   * Moves every leaf on to `time` (the sim's clock, seconds) and draws it there. `camera` is where the camera stands
   * and `walker` where the walker's feet are, in the gate's frame, or null when nobody walks; `broom` the sweeper's
   * broom, if they are about.
   */
  update(time: number, camera: { x: number; z: number }, walker: { x: number; y: number; z: number } | null, broom?: Broom | null): void;
  dispose(): void;
}

/**
 * The leaves, `swept` saying where a leaf lying at (x, z) when the leaves are laid out afresh at the clock's `time` has
 * been swept to by then (its new x, or null if it has not; `r` from 0 to 1 spreads the row it is swept into), as the
 * sweeper's work has gone (gateSweeper.ts, sweptTo).
 */
export function createGateLeaves(swept?: (x: number, z: number, time: number, r: number) => number | null): GateLeaves {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
  // A leaf turns every way as it tumbles: its light comes from the face it shows.
  material.normalNode = cross(dFdx(positionView), dFdy(positionView)).normalize() as Vec3Node;
  const geometry = leafGeometry();
  const mesh = new THREE.InstancedMesh(geometry, material, COUNT);
  mesh.name = "gate-leaves";
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // The leaves stay over the plaza, the stairs and the banks beside them.
  const middle = new THREE.Vector3(0, PLAZA.y + 6, (FLOOR.south + PLAZA.south) / 2);
  mesh.geometry.boundingSphere = new THREE.Sphere(middle, 75);
  mesh.frustumCulled = true;
  // Each leaf's colour, size and curl, its own for good.
  const colour = new THREE.Color();
  const size = new Float32Array(COUNT);
  const curl = new Float32Array(COUNT);
  // The wind that sets it sliding (see GROUND).
  const slideAt = new Float32Array(COUNT);
  for (let i = 0; i < COUNT; i++) {
    const next = draw(i, -1);
    const tint = COLOURS[Math.floor(next() * COLOURS.length)];
    const shade = 0.8 + 0.4 * next();
    mesh.setColorAt(i, colour.setRGB(tint[0] * shade, tint[1] * shade, tint[2] * shade));
    size[i] = SIZES[0] + (SIZES[1] - SIZES[0]) * next();
    curl[i] = CURLS[0] + (CURLS[1] - CURLS[0]) * next() ** 2;
    // The more it curls, the drier and lighter it is, and the less wind it takes to move it.
    slideAt[i] = GROUND.slide[0] + (GROUND.slide[1] - GROUND.slide[0]) * Math.min(1, next() ** 0.5 * (1.25 - (0.5 * (curl[i] - CURLS[0])) / (CURLS[1] - CURLS[0])));
  }

  // Each leaf: where it is, how it moves, how it lies, what it is doing and since when.
  const px = new Float32Array(COUNT);
  const py = new Float32Array(COUNT);
  const pz = new Float32Array(COUNT);
  const vx = new Float32Array(COUNT);
  const vy = new Float32Array(COUNT);
  const vz = new Float32Array(COUNT);
  const heading = new Float32Array(COUNT);
  const tumble = new Float32Array(COUNT);
  const spin = new Float32Array(COUNT);
  const swing = new Float32Array(COUNT);
  const faceUp = new Uint8Array(COUNT);
  // The angle it settles to as it comes to lie, end over end: face up or face down.
  const settled = new Float32Array(COUNT);
  const mode = new Uint8Array(COUNT);
  const since = new Float32Array(COUNT);
  const stay = new Float32Array(COUNT);
  const rounds = new Int32Array(COUNT);
  // What it lies on, or would, where it is (see lieAt); NaN where nothing is.
  const under = new Float32Array(COUNT);
  // How much longer the air the walker stirred up carries it up, seconds.
  const lofted = new Float32Array(COUNT);
  // How long since a gust tore it off a shrub or a tree, seconds: it is drawn growing from a fifth of its size over the
  // first quarter of a second, so as not to show up out of nothing.
  const torn = new Float32Array(COUNT);
  const from = new Float32Array(3);
  let clock: number | null = null;
  let walkerWas: { x: number; z: number } | null = null;
  // Steps taken: a leaf lying still is looked at only every fourth.
  let tick = 0;
  // How large each leaf was last drawn (NaN: not yet), so that one lying still at the same size is not drawn again.
  const drawn = new Float32Array(COUNT).fill(NaN);
  // Where the camera stands: a leaf goes only out of its sight, or far enough off not to be seen going.
  const seen = { x: 0, z: 0 };

  /** A leaf put back on the ground where it began at the clock's `time`, or set waiting at a shrub or a tree for a gust. */
  function begin(i: number, time: number): void {
    rounds[i] = 0;
    const next = draw(i, 0);
    heading[i] = next() * Math.PI * 2;
    spin[i] = (next() < 0.5 ? -1 : 1) * (4 + next() * 7);
    swing[i] = next() * Math.PI * 2;
    faceUp[i] = next() < 0.6 ? 1 : 0;
    tumble[i] = settled[i] = faceUp[i] ? 0 : Math.PI;
    stay[i] = REST[0] + next() * (REST[1] - REST[0]);
    vx[i] = vy[i] = vz[i] = lofted[i] = 0;
    since[i] = 0;
    torn[i] = 1;
    // Five in six lie about the plaza and the stairs at first, the rest wait to be torn off.
    if (i % 6 !== 5) {
      for (let tries = 0; tries < 12; tries++) {
        if (!firstPlace(next, from)) continue;
        // Swept on along the plaza by the sweeper, if their broom has been there.
        const moved = swept?.(from[0], from[2], time, draw(i, 7919)());
        const lies = moved === null || moved === undefined ? null : lieAt(moved, from[2]);
        if (lies !== null) {
          from[0] = moved!;
          from[1] = lies;
        }
        px[i] = from[0];
        py[i] = under[i] = from[1];
        pz[i] = from[2];
        mode[i] = LYING;
        // Those that lie at first go at any time after the first quarter of a minute, so that not all wait out a whole rest.
        stay[i] = 15 + next() * (REST[1] - 15);
        return;
      }
    }
    mode[i] = WAITING;
    stay[i] = WAIT[0] + next() * (WAIT[1] - WAIT[0]);
    source(next, from);
    px[i] = from[0];
    py[i] = from[1];
    pz[i] = from[2];
    under[i] = NaN;
  }

  /** A leaf that has gone, set waiting at a shrub or a tree to be torn off by a gust. */
  function again(i: number): void {
    rounds[i]++;
    const next = draw(i, rounds[i]);
    source(next, from);
    px[i] = from[0];
    py[i] = from[1];
    pz[i] = from[2];
    vx[i] = vy[i] = vz[i] = 0;
    heading[i] = next() * Math.PI * 2;
    stay[i] = WAIT[0] + next() * (WAIT[1] - WAIT[0]);
    mode[i] = WAITING;
    since[i] = 0;
    under[i] = NaN;
  }

  /** Leaf `i` come down at (x, y, z): still, lying as it fell, face up or down. */
  function lay(i: number, x: number, y: number, z: number): void {
    px[i] = x;
    py[i] = y;
    pz[i] = z;
    under[i] = y;
    vx[i] = vy[i] = vz[i] = 0;
    since[i] = 0;
    const half = Math.round(tumble[i] / Math.PI);
    settled[i] = half * Math.PI;
    faceUp[i] = Math.abs(half) % 2 === 0 ? 1 : 0;
  }

  /** Moves leaf `i` on by `dt` seconds at `time`; `kick` is the walker's feet and their velocity, or null, and `broom` the sweeper's broom pushing, or null. */
  function step(i: number, time: number, dt: number, kick: { x: number; y: number; z: number; vx: number; vz: number } | null, broom: Broom | null): void {
    since[i] += dt;
    torn[i] += dt;
    const blow = gust(px[i], pz[i], time);
    let wind = BREEZE.still + BREEZE.gust * blow;
    // Out of the wind, a leaf lying there feels little of it (asked only when the wind would move it).
    if (mode[i] === LYING && wind > slideAt[i] && sheltered(px[i], pz[i])) wind *= SHELTER;
    const windX = WIND[0] * wind;
    const windZ = WIND[1] * wind;
    if (mode[i] === WAITING) {
      if (blow < TEAR || since[i] < stay[i]) return;
      const next = draw(i, rounds[i] + 7919);
      mode[i] = FLYING;
      since[i] = torn[i] = 0;
      vx[i] = windX * 0.4;
      vz[i] = windZ * 0.4;
      vy[i] = 0.4 + 0.8 * next();
      stay[i] = REST[0] + next() * (REST[1] - REST[0]);
      return;
    }
    if (mode[i] === GOING) {
      tumble[i] += (settled[i] - tumble[i]) * (1 - Math.exp(-14 * dt));
      if (since[i] > FADE) again(i);
      return;
    }
    // The walker running through scatters what lies or drifts low about their feet.
    if (kick && Math.hypot(kick.vx, kick.vz) > KICK.speed && Math.hypot(px[i] - kick.x, pz[i] - kick.z) < KICK.reach && py[i] < kick.y + 0.4) {
      const next = draw(i, rounds[i] * 31 + Math.floor(time * 10));
      vx[i] = kick.vx * (0.5 + 0.6 * next()) + (next() - 0.5) * 1.5;
      vz[i] = kick.vz * (0.5 + 0.6 * next()) + (next() - 0.5) * 1.5;
      vy[i] = 1.2 + next() * 1.2;
      mode[i] = FLYING;
      since[i] = 0;
      lofted[i] = KICK.loft;
    }
    // The broom pushes along what lies or drifts low in front of its twigs, a little faster than it moves.
    if (broom && py[i] < PLAZA.y + 0.12) {
      const rx = px[i] - broom.x;
      const rz = pz[i] - broom.z;
      const across = rx * broom.alongZ - rz * broom.alongX;
      if (Math.abs(across) < SWEEP.reach && Math.abs(rx * broom.alongX + rz * broom.alongZ) < broom.half + 0.03 && rx * broom.vx + rz * broom.vz > -0.03 * Math.hypot(broom.vx, broom.vz)) {
        const next = draw(i, rounds[i] * 37 + Math.floor(time * 12) * 17);
        const push = SWEEP.push[0] + (SWEEP.push[1] - SWEEP.push[0]) * next();
        vx[i] = broom.vx * push + (next() - 0.5) * 0.3;
        vz[i] = broom.vz * push + (next() - 0.5) * 0.3;
        since[i] = 0;
        if (mode[i] === LYING && next() < SWEEP.flip * dt * 10) {
          vy[i] = 0.3 + 0.4 * next();
          mode[i] = FLYING;
        }
      }
    }
    if (mode[i] === LYING) {
      // Still until the wind is enough to move it; then sliding at a share of the wind's speed, and now and then, in a
      // strong gust, lifted off the ground for a hop (LIFT_CHANCE each quarter of a second).
      const sliding = wind > slideAt[i];
      // Once moving it takes less wind to keep it moving than to set it off.
      const goal = sliding ? GROUND.share * (wind - slideAt[i] * 0.8) : 0;
      const ease = 1 - Math.exp(-GROUND.grip * dt);
      vx[i] += (WIND[0] * goal - vx[i]) * ease;
      vz[i] += (WIND[1] * goal - vz[i]) * ease;
      tumble[i] += (settled[i] - tumble[i]) * (1 - Math.exp(-14 * dt));
      if (wind > slideAt[i] + GROUND.lift && draw(i, rounds[i] * 7 + Math.floor(time * 4) * 131)() < LIFT_CHANCE) {
        vy[i] = 0.6 + 0.9 * blow;
        mode[i] = FLYING;
        since[i] = 0;
      }
      if (mode[i] === LYING && Math.hypot(vx[i], vz[i]) < 0.02) {
        if (since[i] > stay[i] && Math.hypot(px[i] - seen.x, pz[i] - seen.z) > UNSEEN) {
          mode[i] = GOING;
          since[i] = 0;
        }
        // Lying still: nothing to move.
        vx[i] = vz[i] = 0;
        return;
      }
      if (mode[i] === LYING) since[i] = 0;
    } else {
      // In the air: carried by the wind, falling at its own pace and swinging from side to side as it falls.
      const ease = 1 - Math.exp(-AIR.follow * dt);
      swing[i] += dt * (2.2 + 0.25 * (i % 5));
      const side = Math.sin(swing[i]) * AIR.swing;
      vx[i] += (windX + WIND[1] * side - vx[i]) * ease;
      vz[i] += (windZ - WIND[0] * side - vz[i]) * ease;
      lofted[i] = Math.max(0, lofted[i] - dt);
      vy[i] += (-AIR.fall * (0.75 + 0.5 * Math.abs(Math.cos(swing[i]))) - vy[i]) * (1 - Math.exp(-(lofted[i] > 0 ? KICK.ease : AIR.settle) * dt));
      tumble[i] += spin[i] * dt * (0.35 + wind / 5);
    }
    // Moved on; against whatever stands in the way it slides along it, or stops.
    let x = px[i] + vx[i] * dt;
    let z = pz[i] + vz[i] * dt;
    let y = py[i] + vy[i] * dt;
    if (mode[i] === FLYING) {
      // Down onto a roof, the booth's or a pavilion's: it lies among the tiles, out of sight from below, and goes.
      const roof = roofOver(x, z);
      if (roof !== null && y <= roof && py[i] >= roof - 0.3) {
        lay(i, x, roof, z);
        mode[i] = GOING;
        return;
      }
      // High in the air nothing else is near enough to meet, and where it is over need not be asked.
      if (y > (z < PLAZA.north ? treadAt(z) : PLAZA.y) + HIGH) {
        px[i] = x;
        pz[i] = z;
        py[i] = y;
        under[i] = NaN;
        if (Math.abs(x) > PLAZA.halfWidth + 6 || z > PLAZA.south + 6) again(i);
        return;
      }
    }
    const here = Number.isNaN(under[i]) ? null : under[i];
    // What is in its way at (ax, az), coming from where it lay or flew over open ground: the balustrade or the stairs'
    // walls, for a leaf low enough to meet them; what stands on the plaza or the stairs, for a leaf lower than its
    // top; a step up higher than the leaf (a riser, a pavilion's base, the censer's plinth).
    const lying = mode[i] === LYING;
    const meets = (ax: number, az: number): boolean => {
      if (!paved(ax, az)) return here !== null && (lying || y < here + BALUSTRADE.railTop + 0.1);
      const top = standsAt(ax, az);
      if (top !== null) return here !== null && (lying || y < top);
      return standingAt(ax, az) > y + 0.02;
    };
    if (meets(x, z)) {
      // Over the balustrade only now and then, in a gust strong enough to lift it.
      const over = lying && !paved(x, z) && wind > slideAt[i] + GROUND.lift && draw(i, rounds[i] * 13 + Math.floor(time * 4) * 151)() < OVER_CHANCE;
      if (over && (Math.abs(x) > PLAZA.halfWidth - 1 || z > PLAZA.south - 1)) {
        vy[i] = 1.6 + blow;
        mode[i] = FLYING;
        since[i] = 0;
        y = py[i] + vy[i] * dt;
      } else if (!meets(x, pz[i])) {
        z = pz[i];
        vz[i] = 0;
      } else if (!meets(px[i], z)) {
        x = px[i];
        vx[i] = 0;
      } else {
        x = px[i];
        z = pz[i];
        vx[i] = vz[i] = 0;
      }
    }
    const there = lieAt(x, z);
    px[i] = x;
    pz[i] = z;
    under[i] = there ?? NaN;
    if (mode[i] === LYING) {
      if (there === null) {
        mode[i] = FLYING;
      } else if (there < py[i] - 0.03) {
        // Off the edge of a step: it falls to the next.
        mode[i] = FLYING;
        vy[i] = 0;
      } else py[i] = there;
    } else {
      // Down onto something standing (a lantern's cap, the stone, into the censer, on someone's head): it lies there and goes.
      const top = there === null && paved(x, z) ? standsAt(x, z) : null;
      if (top !== null && y <= top) {
        lay(i, x, top, z);
        mode[i] = GOING;
        return;
      }
      py[i] = y;
      if (there !== null && y <= there + 0.004 && vy[i] <= 0) {
        // Down: it lies as it fell, face up or down.
        lay(i, x, there, z);
        mode[i] = LYING;
      }
    }
    // Gone over the balustrade, down among the shrubs, or far off: torn off again by a later gust.
    const lost = Math.abs(px[i]) > PLAZA.halfWidth + 6 || pz[i] > PLAZA.south + 6 || py[i] < PLAZA.y - 6;
    const inShrubs = !paved(px[i], pz[i]) && pz[i] < PLAZA.north + 2 && py[i] < FOOT + slopeHeight(px[i], pz[i]) + 0.3;
    if (lost || inShrubs) again(i);
  }

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YXZ");

  return {
    mesh,
    material,
    update(time, camera, walker, broom) {
      mesh.visible = Math.hypot(camera.x - middle.x, camera.z - middle.z) < SEEN_WITHIN;
      if (!mesh.visible) {
        clock = null;
        return;
      }
      // A jump of the clock, or the first frame: every leaf where it began.
      if (clock === null || time < clock || time - clock > 0.5) {
        for (let i = 0; i < COUNT; i++) begin(i, time);
        drawn.fill(NaN);
        clock = time;
        walkerWas = null;
      }
      const span = time - clock;
      clock = time;
      let kick: { x: number; y: number; z: number; vx: number; vz: number } | null = null;
      // The walker's velocity from where their feet were the frame before; a jump of more than a few metres is them
      // put somewhere else (as on respawning), not running.
      if (walker && walkerWas && span > 0 && Math.hypot(walker.x - walkerWas.x, walker.z - walkerWas.z) < 3) {
        kick = { x: walker.x, y: walker.y, z: walker.z, vx: (walker.x - walkerWas.x) / span, vz: (walker.z - walkerWas.z) / span };
      }
      walkerWas = walker ? { x: walker.x, z: walker.z } : null;
      seen.x = camera.x;
      seen.z = camera.z;
      // The broom only while it pushes along the ground, fast enough to move what it meets.
      const pushing = broom && broom.down && Math.hypot(broom.vx, broom.vz) > SWEEP.speed ? broom : null;
      // In steps of at most a sixtieth of a second.
      const steps = Math.ceil(span * 60 - 1e-6);
      for (let s = 0; s < steps; s++) {
        const dt = span / steps;
        const at = time - span + (s + 1) * dt;
        tick++;
        for (let i = 0; i < COUNT; i++) {
          // A leaf lying still waits only for a gust strong enough to move it, or to go, which a fifteenth of a second
          // late is as good: it is looked at every fourth step, four steps' worth at once, unless the walker or the
          // broom is near.
          const still = mode[i] === LYING && vx[i] === 0 && vz[i] === 0;
          if (still && ((tick + i) & 3) !== 0 && !(kick && Math.abs(px[i] - kick.x) < 2 && Math.abs(pz[i] - kick.z) < 2) && !(pushing && Math.abs(px[i] - pushing.x) < 1 && Math.abs(pz[i] - pushing.z) < 1)) continue;
          step(i, at, still ? dt * 4 : dt, kick, pushing);
        }
      }
      let changed = false;
      for (let i = 0; i < COUNT; i++) {
        const away = Math.hypot(px[i] - camera.x, pz[i] - camera.z);
        const near = away < DRAWN_WITHIN[0] ? 1 : Math.max(0, (DRAWN_WITHIN[1] - away) / (DRAWN_WITHIN[1] - DRAWN_WITHIN[0]));
        const shown = near * (mode[i] === WAITING ? 0 : mode[i] === GOING ? Math.max(0, 1 - since[i] / FADE) : Math.min(1, torn[i] / 0.3 + 0.2));
        // Nothing to draw again for a leaf lying still at the size it was drawn at, or one not drawn at all.
        const settledDown = mode[i] === LYING && vx[i] === 0 && vz[i] === 0 && Math.abs(tumble[i] - settled[i]) < 1e-3;
        if ((settledDown || shown === 0) && Math.abs(shown - drawn[i]) < 0.004) continue;
        drawn[i] = shown;
        changed = true;
        // Lying, it rests on the ground along its heading, a little tipped as it slides; in the air it tumbles end over
        // end and rocks from side to side.
        const lying = mode[i] === LYING || mode[i] === GOING;
        const sliding = lying ? Math.min(1, Math.hypot(vx[i], vz[i]) / 1.5) : 0;
        euler.set(tumble[i] + (lying ? 0.12 * sliding * Math.sin(time * 9 + i) : 0), heading[i], lying ? 0 : 0.7 * Math.sin(swing[i] * 1.3));
        turn.setFromEuler(euler);
        const grown = Math.max(shown, 1e-4) * size[i];
        // Lying, each a little higher than the next, so that leaves lying over one another do not flicker through each other.
        position.set(px[i], py[i] + (lying ? 0.003 + 0.0015 * (i % 6) + (faceUp[i] ? 0 : LEAF.curl * grown * curl[i]) : 0), pz[i]);
        scale.set(grown, grown * curl[i], grown);
        matrix.compose(position, turn, scale);
        mesh.setMatrixAt(i, matrix);
      }
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
