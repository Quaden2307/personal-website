/**
 * What people have built in the ocean level, and what the sea has made of some of it: the lighthouse on its headland,
 * the steamer broken in two on the reef, and the harbour with its village on stilts under the cliff.
 *
 * All of it is made of solids with flat faces (`Solid`), each the hull of two rings of points. The same list is drawn
 * (builtView.ts) and felt (`withBuilt`), so there is nothing to hit that is not seen, to the last corner. Only
 * arithmetic: the checks read it as it is.
 */
import type { CollisionField, Vec3Like, Vec3Tuple } from "../../core/types";

export type Rgb = readonly [number, number, number];

export interface Solid {
  /** Nine numbers a triangle, wound so that it faces out. */
  readonly triangles: Float64Array;
  /** Four numbers a face: which way it faces, and how far out it lies. */
  readonly planes: Float64Array;
  /** A ball round it: its middle and how wide it is. */
  readonly ball: readonly [number, number, number, number];
  readonly colour: Rgb;
  /** What it gives off by itself, 0 to 1. */
  readonly glow: number;
}

/** What stands together, in a ball of its own so that what is far off is passed over at once. */
export interface Group {
  readonly name: string;
  readonly solids: readonly Solid[];
  readonly ball: readonly [number, number, number, number];
}

const PAINT = {
  white: [0.62, 0.61, 0.57], red: [0.42, 0.045, 0.03], barn: [0.3, 0.05, 0.028], ochre: [0.48, 0.27, 0.06], cream: [0.55, 0.49, 0.36], green: [0.07, 0.15, 0.1], blue: [0.07, 0.14, 0.2],
  slate: [0.06, 0.066, 0.075], turf: [0.1, 0.13, 0.035], wood: [0.13, 0.095, 0.065], pale: [0.24, 0.2, 0.15], stone: [0.2, 0.19, 0.175], iron: [0.05, 0.05, 0.055],
  hull: [0.055, 0.04, 0.038], rust: [0.13, 0.055, 0.03], boot: [0.13, 0.036, 0.026], deck: [0.17, 0.12, 0.085], lamp: [1, 0.82, 0.5],
} as const satisfies Record<string, Rgb>;

/** Where a thing stands and how it is turned: heading, then how its nose is up and its right side down (radians). */
export interface Frame { at: readonly [number, number, number]; heading?: number; pitch?: number; roll?: number }

/** From a frame's own axes (+X right, +Y up, -Z ahead) into the world's. */
export function placed({ at, heading = 0, pitch = 0, roll = 0 }: Frame): (p: Vec3Tuple) => Vec3Tuple {
  const [ch, sh, cp, sp, cr, sr] = [Math.cos(heading), Math.sin(heading), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  return ([x, y, z]) => {
    const [x1, y1] = [x * cr + y * sr, y * cr - x * sr];
    const [y2, z2] = [y1 * cp - z * sp, y1 * sp + z * cp];
    return [at[0] + x1 * ch + z2 * sh, at[1] + y2, at[2] - x1 * sh + z2 * ch];
  };
}

const average = (points: readonly (readonly number[])[]): Vec3Tuple => {
  const along = (a: number) => points.reduce((sum, p) => sum + p[a], 0) / points.length;
  return [along(0), along(1), along(2)];
};

/** Is the fourth point on the middle's side of the plane through the three? */
function standsOut(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple, d: Vec3Tuple, middle: Vec3Tuple): boolean {
  const over = (p: Vec3Tuple) => {
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    return (uy * vz - uz * vy) * (p[0] - a[0]) + (uz * vx - ux * vz) * (p[1] - a[1]) + (ux * vy - uy * vx) * (p[2] - a[2]);
  };
  return over(d) * over(middle) >= 0;
}

/** The solid between two rings of as many points, both told counter-clockwise as seen from over them: a floor and a roof. */
export function between(low: readonly Vec3Tuple[], high: readonly Vec3Tuple[], colour: Rgb, glow = 0): Solid {
  const faces: Vec3Tuple[][] = [];
  const n = low.length;
  const points = [...low, ...high];
  const middle = average(points);
  for (let i = 1; i < n - 1; i++) {
    faces.push([high[0], high[i], high[i + 1]]);
    faces.push([low[0], low[i + 1], low[i]]);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    // A side that is not quite flat is folded so that it stands out, never in: what is felt is the solid with no hollows.
    const [a, b, c, d] = [low[i], low[j], high[j], high[i]];
    if (standsOut(a, b, c, d, middle)) faces.push([a, b, c], [a, c, d]);
    else faces.push([a, b, d], [b, c, d]);
  }
  const triangles: number[] = [];
  const planes: number[] = [];
  for (const [a, b, c] of faces) {
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const long = Math.hypot(nx, ny, nz);
    // A ring drawn in to a point or a line leaves faces of nothing.
    if (long < 1e-6) continue;
    const out = (nx * (a[0] - middle[0]) + ny * (a[1] - middle[1]) + nz * (a[2] - middle[2])) / long < 0 ? -1 : 1;
    [nx, ny, nz] = [(nx / long) * out, (ny / long) * out, (nz / long) * out];
    triangles.push(...a, ...(out > 0 ? [...b, ...c] : [...c, ...b]));
    planes.push(nx, ny, nz, nx * a[0] + ny * a[1] + nz * a[2]);
  }
  return { triangles: Float64Array.from(triangles), planes: Float64Array.from(planes), ball: [...middle, Math.max(...points.map((p) => Math.hypot(p[0] - middle[0], p[1] - middle[1], p[2] - middle[2])))], colour, glow };
}

/** A box: the middle of its floor and its sizes, in a frame's axes. `top` draws its roof in, across and along. */
export function box(to: (p: Vec3Tuple) => Vec3Tuple, [x, y, z]: Vec3Tuple, [wide, high, long]: Vec3Tuple, colour: Rgb, top: readonly [number, number] = [1, 1], glow = 0): Solid {
  const ring = (h: number, a: number, b: number) => [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([i, k]) => to([x + (i * wide * a) / 2, y + h, z + (k * long * b) / 2]));
  return between(ring(0, 1, 1), ring(high, top[0], top[1]), colour, glow);
}

/** A round thing from one place to another, as wide at each end as given. */
export function round(a: Vec3Tuple, b: Vec3Tuple, from: number, to: number, colour: Rgb, sides = 10, glow = 0): Solid {
  const way = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const long = Math.hypot(...way);
  const [dx, dy, dz] = way.map((v) => v / long);
  // Two ways across it.
  const flat = Math.hypot(dx, dz);
  const [ux, uz] = flat > 1e-4 ? [dz / flat, -dx / flat] : [1, 0];
  const [vx, vy, vz] = [dy * uz, dz * ux - dx * uz, -dy * ux];
  const ring = (at: Vec3Tuple, r: number) => Array.from({ length: sides }, (_, i): Vec3Tuple => {
    const [c, s] = [Math.cos((i / sides) * 2 * Math.PI) * r, Math.sin((i / sides) * 2 * Math.PI) * r];
    return [at[0] + ux * c + vx * s, at[1] + vy * s, at[2] + uz * c + vz * s];
  });
  return between(ring(a, from), ring(b, to), colour, glow);
}

export function group(name: string, solids: Solid[]): Group {
  const middle = average(solids.map(({ ball }) => ball));
  return { name, solids, ball: [...middle, Math.max(...solids.map(({ ball }) => Math.hypot(ball[0] - middle[0], ball[1] - middle[1], ball[2] - middle[2]) + ball[3]))] };
}

// --- The lighthouse ---------------------------------------------------------------------------------
/** Where it stands, and how high over the sea its lamp is. */
export const LIGHT = { x: 312, z: -962, ground: 102, lamp: 149 } as const;

function lighthouse(): Group {
  const { x, z, ground, lamp } = LIGHT;
  const up = (y: number): Vec3Tuple => [x, ground + y, z];
  const solids = [
    // Its foot goes down into the rock, which is not level.
    round(up(-9), up(2.5), 8.6, 8.2, PAINT.stone, 12),
    ...[[2.5, 12.5, 6.4, 5.9, PAINT.white], [12.5, 21, 5.9, 5.45, PAINT.red], [21, 30, 5.45, 5, PAINT.white], [30, 39, 5, 4.6, PAINT.red]].map(([from, to, a, b, colour]) => round(up(from as number), up(to as number), a as number, b as number, colour as Rgb, 16)),
    round(up(39), up(40.4), 5.2, 6.8, PAINT.white, 16),
    round(up(40.4), up(41.6), 6.8, 6.8, PAINT.iron, 16),
    round(up(41.6), up(44.2), 3.6, 3.6, PAINT.white, 12),
    round(up(44.2), up(50), 3.3, 3.3, PAINT.lamp, 12, 1),
    round(up(50), up(51), 4.3, 4.1, PAINT.iron, 12),
    round(up(51), up(55), 4.0, 0.9, PAINT.red, 12),
    round(up(55), up(59), 0.5, 0.35, PAINT.iron, 6),
  ];
  const house = (at: Vec3Tuple, heading: number, [wide, high, long]: Vec3Tuple, wall: Rgb) => solids.push(...cottage(at, heading, [wide, high, long], wall, PAINT.slate, 8));
  house([x + 25, ground - 1, z - 14], 0.5, [9, 5, 17], PAINT.white);
  house([x - 22, ground - 1, z - 17], -0.9, [7, 4, 11], PAINT.white);
  solids.push(round([x + 33, ground + 2, z - 20], [x + 33, ground + 12, z - 20], 0.9, 0.9, PAINT.stone, 6));
  if (ground + 47.1 !== lamp + 0.1) throw new Error("The lamp is not where the lighthouse has it.");
  return group("lighthouse", solids);
}

/** A small house: walls down to `deep` under its floor, a pitched roof with eaves, a chimney. */
function cottage(at: Vec3Tuple, heading: number, [wide, high, long]: Vec3Tuple, wall: Rgb, roof: Rgb, deep = 0): Solid[] {
  const to = placed({ at, heading });
  const pitch = wide * 0.52;
  const [w, l] = [wide / 2 + 0.6, long / 2 + 0.7];
  const walls: Vec3Tuple[] = [[-wide / 2, high, long / 2], [wide / 2, high, long / 2], [wide / 2, high, -long / 2], [-wide / 2, high, -long / 2]];
  const ridge: Vec3Tuple[] = [long / 2, long / 2, -long / 2, -long / 2].map((z) => [0, high + pitch - 0.35, z]);
  return [
    box(to, [0, -deep, 0], [wide, high + deep, long], wall),
    // The gables, and the roof over them: a ridge along its middle.
    between(walls.map(to), ridge.map(to), wall),
    ...[-1, 1].map((side) => {
      const slab: Vec3Tuple[] = side > 0 ? [[0, high + pitch - 0.3, l], [w, high - 0.62, l], [w, high - 0.62, -l], [0, high + pitch - 0.3, -l]] : [[-w, high - 0.62, l], [0, high + pitch - 0.3, l], [0, high + pitch - 0.3, -l], [-w, high - 0.62, -l]];
      return between(slab.map(to), slab.map(([x, y, z]) => to([x, y + 0.55, z])), roof);
    }),
    box(to, [wide * 0.2, high + pitch * 0.3, long * 0.25], [1.3, pitch * 1.05, 1.3], PAINT.stone),
  ];
}

// --- The wreck --------------------------------------------------------------------------------------
/** A steamer 190 m long, broken in two on the reef; the sea runs through between her halves. Each half: where the middle of its keel is, and how it lies. */
export const WRECK = {
  /** Her bow half, thrown up on the rock to the north. */
  bow: { at: [-100, -3.5, 1058], heading: 0.12, pitch: 0.13, roll: 0.2 },
  /** Her stern half, settled to the south and listing. */
  stern: { at: [-78, -6.5, 1222], heading: -0.1, pitch: 0.05, roll: -0.15 },
  /** The middle of the gap between them, and the way a pilot goes through to the west. */
  gap: [-88, 1138],
} as const;

function wreck(): Group {
  const solids: Solid[] = [];
  const HALF = 46;
  const beam = 13;
  /** One slab of her hull between two places along her, each told by how wide she is at the waist and at the bilge, and how high her keel and rail are. */
  const slab = (to: (p: Vec3Tuple) => Vec3Tuple, z0: number, z1: number, a: readonly number[], b: readonly number[]) => {
    const [low, waist, rail] = [0, 1, 2].map((level) => [[z0, a], [z1, b]].map(([z, one]) => {
      const [wide, bilge, keel, deck] = one as readonly number[];
      const half = [bilge, wide, wide * 1.03][level];
      return [-half, half].map((x): Vec3Tuple => to([x, [keel, keel + (deck - keel) * 0.45, deck][level], z as number]));
    }));
    const ring = ([[a0, a1], [b0, b1]]: Vec3Tuple[][]) => (z0 > z1 ? [a0, a1, b1, b0] : [b0, b1, a1, a0]);
    // Red below her waterline, black above it.
    solids.push(between(ring(low), ring(waist), PAINT.boot), between(ring(waist), ring(rail), PAINT.hull));
  };
  // The bow half: her break to the south, her stem to the north (ahead is -Z).
  {
    const to = placed(WRECK.bow);
    const wide = (t: number) => beam * Math.sqrt(Math.max(0.0009, 1 - Math.max(0, (t - 0.42) / 0.585) ** 2.2));
    const at = (t: number) => [Math.max(0.35, wide(t) * (0.96 + 0.1 * t)), Math.max(0.25, wide(t) * (0.8 - 0.5 * t)), 1.4 * Math.max(0, t - 0.75) * 8, 17 + 3.2 * t * t] as const;
    const pieces = 14;
    for (let i = 0; i < pieces; i++) slab(to, HALF - (i / pieces) * 2 * HALF, HALF - ((i + 1) / pieces) * 2 * HALF, at(i / pieces), at((i + 1) / pieces));
    // What is left of her frames at the break, like ribs.
    for (const [x, high, reach] of [[-11.5, 15, 7], [-6, 6, 9], [0, 4, 11], [6.5, 9, 6], [11.8, 17, 9]] as const) solids.push(box(to, [x, 0.4, HALF + reach / 2 - 0.3], [1.5, high, reach], PAINT.rust, [0.9, 0.55]));
    // The forecastle, the hatches, the winches and a mast with its derricks.
    const rail = (y: number, tip: number): Vec3Tuple[] => [[-8.6, y, -26], [8.6, y, -26], [1.1, tip, -46.5], [-1.1, tip, -46.5]];
    solids.push(between(rail(19.1, 20).map(to), rail(22.3, 23.4).map(to), PAINT.hull));
    for (const z of [26, 3]) solids.push(box(to, [0, 16.8, z], [11, 2.6, 14], PAINT.deck));
    solids.push(box(to, [0, 17.4, -13], [8, 4.5, 6], PAINT.cream));
    solids.push(round(to([0, 17, -11]), to([0.6, 50, -10]), 0.95, 0.55, PAINT.pale, 8), round(to([0, 24, -10]), to([7.5, 36, 16]), 0.5, 0.35, PAINT.pale, 6), round(to([0, 24, -12]), to([-6, 37, -31]), 0.5, 0.35, PAINT.pale, 6), round(to([-6.5, 42, -10.4]), to([7.5, 42.4, -10.2]), 0.42, 0.42, PAINT.pale, 6));
  }
  // The stern half: her break to the north, her counter to the south.
  {
    const to = placed(WRECK.stern);
    const wide = (t: number) => beam * Math.sqrt(Math.max(0.02, 1 - Math.max(0, (t - 0.5) / 0.56) ** 2.6));
    const at = (t: number) => [Math.max(2, wide(t)), Math.max(0.7, wide(t) * (0.8 - 0.55 * t)), 7 * Math.max(0, t - 0.7) * 2.6, 17 + 2 * t * t] as const;
    const pieces = 12;
    for (let i = 0; i < pieces; i++) slab(to, -HALF + (i / pieces) * 2 * HALF, -HALF + ((i + 1) / pieces) * 2 * HALF, at(i / pieces), at((i + 1) / pieces));
    for (const [x, high, reach] of [[-11.6, 16, 6], [-5, 7, 10], [1.5, 5, 8], [7, 11, 7], [11.8, 14, 10]] as const) solids.push(box(to, [x, 0.4, -HALF - reach / 2 + 0.3], [1.5, high, reach], PAINT.rust, [0.9, 0.55]));
    // Her bridge and the houses behind it, a tier at a time; her funnel; a mast aft.
    solids.push(box(to, [0, 16.9, -6], [21, 4, 30], PAINT.cream), box(to, [0, 20.9, -8], [19, 3.6, 22], PAINT.white), box(to, [0, 24.5, -12], [17, 3.6, 12], PAINT.white), box(to, [0, 28.1, -13], [22, 3.2, 7], PAINT.cream), box(to, [0, 31.3, -13], [20, 0.7, 8.5], PAINT.pale));
    solids.push(round(to([0, 24.4, 2]), to([0, 41.5, 4.4]), 3.5, 3.3, PAINT.boot, 12), round(to([0, 37, 3.75]), to([0, 39.4, 4.1]), 3.48, 3.46, PAINT.cream, 12));
    for (const side of [-1, 1]) solids.push(round(to([side * 7.4, 24.4, -1]), to([side * 7.4, 28.6, -1.3]), 0.9, 1.15, PAINT.pale, 8), box(to, [side * 9.2, 21.3, 6], [2.6, 2.2, 8], PAINT.white, [1, 0.7]));
    solids.push(box(to, [0, 16.9, 22], [10, 2.4, 11], PAINT.deck), round(to([0, 17, 14]), to([-0.5, 44, 15.5]), 0.85, 0.5, PAINT.pale, 8), round(to([0, 23, 14.5]), to([-5, 33, 33]), 0.48, 0.34, PAINT.pale, 6), box(to, [0, 18.4, 37], [13, 3.4, 10], PAINT.cream, [0.95, 0.9]));
  }
  return group("wreck", solids);
}

// --- The harbour ------------------------------------------------------------------------------------
/** The two arms of its wall, x and z, and how high it stands. */
export const WALL = { arms: [[[924, 488], [862, 474], [800, 488], [752, 530], [728, 590], [722, 640]], [[940, 812], [884, 838], [822, 836], [778, 806], [756, 760]]], top: 5.2 } as const;

function harbour(): Group[] {
  const walls: Solid[] = [];
  for (const arm of WALL.arms) {
    for (let i = 1; i < arm.length; i++) {
      const [a, b] = [arm[i - 1], arm[i]];
      const heading = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const to = placed({ at: [(a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2], heading });
      walls.push(box(to, [0, -12, 0], [17, 12 + WALL.top, long + 7], PAINT.stone, [0.56, 0.97]));
      // A parapet on the side of the sea, which the arms have on their left going out, then on their right.
      const sea = arm === WALL.arms[0] ? -1 : 1;
      walls.push(box(to, [sea * -3.6, WALL.top - 0.1, 0], [1.7, 1.9, long + 2], PAINT.stone));
    }
    const [x, z] = arm[arm.length - 1];
    walls.push(round([x, -12, z], [x, WALL.top + 0.6, z], 10, 7.4, PAINT.stone, 12), round([x, WALL.top + 0.5, z], [x, WALL.top + 8, z], 1.7, 1.25, arm === WALL.arms[0] ? PAINT.red : PAINT.green, 10), round([x, WALL.top + 8, z], [x, WALL.top + 9.6, z], 1.1, 0.9, PAINT.lamp, 8, 0.9));
  }

  // The houses: in two rows on decks along the foot of the cliff, on piles, no two quite in line.
  const houses: Solid[] = [];
  const FLOOR = 4.6;
  const coats = [PAINT.barn, PAINT.ochre, PAINT.white, PAINT.barn, PAINT.cream, PAINT.green, PAINT.barn, PAINT.blue, PAINT.ochre];
  const deck = (x: number, z: number, wide: number, long: number) => {
    const to = placed({ at: [x, 0, z] });
    houses.push(box(to, [0, FLOOR - 0.7, 0], [wide, 0.7, long], PAINT.pale));
    for (let px = -wide / 2 + 1.2; px <= wide / 2 - 1; px += (wide - 2.4) / Math.max(1, Math.round(wide / 7)))
      for (let pz = -long / 2 + 1.2; pz <= long / 2 - 1; pz += (long - 2.4) / Math.max(1, Math.round(long / 8))) houses.push(round([x + px, -10, z + pz], [x + px, FLOOR - 0.6, z + pz], 0.42, 0.42, PAINT.wood, 6));
  };
  for (let i = 0; i < 9; i++) {
    const z = 566 + i * 24.5;
    const back = 892 + [2, -1, 0, 3, 1, -2, 2, 0, 3][i];
    deck(back, z, 24, 21);
    houses.push(...cottage([back + 2, FLOOR, z + [0, 1.5, -1, 0.5, 0, 1, -1.5, 0, 1][i]], i % 3 === 1 ? 0 : Math.PI / 2 + [0, 0, 0.06, -0.05, 0, 0.04, 0, 0, -0.06][i], i % 3 === 1 ? [10, 6.4, 15] : [9.5, 5.4 + (i % 2) * 1.6, 17], coats[i], i % 4 === 2 ? PAINT.turf : PAINT.slate));
    if (i % 2 === 0) {
      const front = back - 26;
      deck(front, z + 3, 19, 15);
      deck(back - 14, z + 3, 8, 3.4);
      houses.push(...cottage([front + 0.5, FLOOR, z + 3], i % 4 === 0 ? 0 : Math.PI / 2, [8, 4.6, 11.5], coats[(i + 4) % 9], PAINT.slate));
    }
  }
  // The walk that ties the decks together, and a jetty.
  houses.push(box(placed({ at: [878, 0, 664] }), [0, FLOOR - 0.5, 0], [3.4, 0.5, 212], PAINT.pale));
  deck(838, 640, 50, 5);
  houses.push(box(placed({ at: [816, 0, 640] }), [0, FLOOR, 0], [4, 3, 4], PAINT.barn, [1, 1]));
  // Boats at their moorings, aground at low water or near it: the harbour is still.
  for (const [x, z, heading, long, colour] of [[826, 652, 1.5, 15, PAINT.blue], [833, 628, 1.65, 13, PAINT.white], [846, 700, 0.3, 17, PAINT.barn], [841, 596, -0.2, 12, PAINT.green], [858, 752, 0.9, 14, PAINT.white]] as const) {
    const to = placed({ at: [x, -1, z], heading });
    const w = long * 0.15;
    const hull = (y: number, s: number): Vec3Tuple[] => [[-w * s, y, long * 0.46], [w * s, y, long * 0.46], [w * s * 1.08, y, -long * 0.12], [w * 0.1, y, -long * 0.5 * (0.82 + 0.18 * s)], [-w * 0.1, y, -long * 0.5 * (0.82 + 0.18 * s)], [-w * s * 1.08, y, -long * 0.12]];
    houses.push(between(hull(0, 0.66).map(to), hull(2.9, 1).map(to), colour), box(to, [0, 2.8, long * 0.2], [w * 1.25, 2.5, long * 0.24], PAINT.cream), round(to([0, 2.8, -long * 0.06]), to([0, 11, -long * 0.03]), 0.3, 0.2, PAINT.wood, 6));
  }
  return [group("harbour wall", walls), group("village", houses)];
}

export const BUILT: readonly Group[] = [lighthouse(), wreck(), ...harbour()];

/** The square of how far a place is from a triangle of `t` beginning at `i`. */
function offTriangle(t: Float64Array, i: number, px: number, py: number, pz: number): number {
  const ax = t[i], ay = t[i + 1], az = t[i + 2];
  const abx = t[i + 3] - ax, aby = t[i + 4] - ay, abz = t[i + 5] - az;
  const acx = t[i + 6] - ax, acy = t[i + 7] - ay, acz = t[i + 8] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  let u = 0, v = 0;
  if (d1 > 0 || d2 > 0) {
    const aa = abx * abx + aby * aby + abz * abz;
    const cc = acx * acx + acy * acy + acz * acz;
    const ac = abx * acx + aby * acy + abz * acz;
    const d3 = d1 - aa, d4 = d2 - ac, d5 = d1 - ac, d6 = d2 - cc;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) u = 1;
    else if (d6 >= 0 && d5 <= d6) v = 1;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) u = d1 / (d1 - d3);
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) v = d2 / (d2 - d6);
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      v = (d4 - d3) / (d4 - d3 + (d5 - d6));
      u = 1 - v;
    } else {
      const sum = va + vb + vc;
      u = vb / sum;
      v = vc / sum;
    }
  }
  const x = apx - abx * u - acx * v, y = apy - aby * u - acy * v, z = apz - abz * u - acz * v;
  return x * x + y * y + z * z;
}

/** Further off than this a solid's own planes tell how far it is, which is never more than it really is (m). */
const PLAINLY = 14;

/** How far a place is from the nearest thing built (below nought inside one), or `most` if nothing is nearer than that. Never more than it is. `all` is what is built, where that is another world's. */
export function offBuilt(x: number, y: number, z: number, most: number, all: readonly Group[] = BUILT): number {
  let near = most;
  for (const { ball, solids } of all) {
    const reach = near + ball[3];
    if (reach <= 0 || (x - ball[0]) ** 2 + (y - ball[1]) ** 2 + (z - ball[2]) ** 2 >= reach * reach) continue;
    for (const solid of solids) {
      const own = solid.ball;
      const far = near + own[3];
      if (far <= 0 || (x - own[0]) ** 2 + (y - own[1]) ** 2 + (z - own[2]) ** 2 >= far * far) continue;
      const { planes, triangles } = solid;
      let out = -Infinity;
      // No further once it is known to lie past what is nearer.
      for (let i = 0; i < planes.length && out < near; i += 4) out = Math.max(out, planes[i] * x + planes[i + 1] * y + planes[i + 2] * z - planes[i + 3]);
      if (out >= near) continue;
      if (out > 0 && out < PLAINLY) {
        let least = Infinity;
        for (let i = 0; i < triangles.length; i += 9) least = Math.min(least, offTriangle(triangles, i, x, y, z));
        out = Math.sqrt(least);
      }
      near = Math.min(near, out);
    }
  }
  return near;
}

/** The islands and the sea as the flight feels them, with what is built on them. */
export function withBuilt(land: CollisionField, all: readonly Group[] = BUILT): CollisionField {
  const distance = (x: number, y: number, z: number) => offBuilt(x, y, z, land.distance(x, y, z), all);
  return {
    distance,
    normal<T extends Vec3Like>(x: number, y: number, z: number, out: T): T {
      const e = 1;
      // By the land's own rule away from what is built.
      if (distance(x, y, z) === land.distance(x, y, z)) return land.normal(x, y, z, out);
      const nx = distance(x + e, y, z) - distance(x - e, y, z);
      const ny = distance(x, y + e, z) - distance(x, y - e, z);
      const nz = distance(x, y, z + e) - distance(x, y, z - e);
      const length = Math.hypot(nx, ny, nz);
      out.x = length > 0 ? nx / length : 0;
      out.y = length > 0 ? ny / length : 1;
      out.z = length > 0 ? nz / length : 0;
      return out;
    },
    groundHeight: land.groundHeight,
  };
}
