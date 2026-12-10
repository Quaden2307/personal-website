import * as THREE from "three/webgpu";
import { CART, CART_ALONG, CART_FRONT, PLAZA } from "./gate";
import { Builder, groundShadow, ShadowBuilder, TIMBER, type Caster, type Colour, type Finish, type GateLight, type Point } from "./gateMasonry";

/**
 * The street seller's handcart near the foot of the stairs (CART in gate.ts), as at any scenic spot in China: a
 * wooden cart on two spoked wheels with its handles resting on a pair of legs, an old oil drum on its bed in which
 * sweet potatoes roast over charcoal, a few done ones on its lid and a glow at its draught, its chimney, and at its
 * front a pole with a bundle of straw at the top stuck all round with sticks of candied hawthorns (tanghulu), glossy
 * red under their sugar. A painted board along its front says what it sells and what for, and a card hung by the
 * seller's end says to scan to pay, as every seller's does.
 *
 * The wood, the steel, the straw and the fruit are built as the gate's timber is (gateMasonry.ts) and drawn with its
 * material; the board and the card are painted on a canvas and are a mesh of their own; the cart's shadow on the
 * paving is drawn, as the stools' and the benches' are, for the sun's own shadows are too coarse for it.
 *
 * Sizes are metres, in the cart's own frame: `along` it toward the handles, `front` toward its front, and `up` from
 * the plaza. They are a little smaller than a real cart's, as the people are smaller than life.
 */

/** The bed: from `back` to `ahead` along the cart, `half` either side, its underside and its top. */
const BED = { back: -0.75, ahead: 0.65, half: 0.42, under: 0.58, top: 0.62 } as const;
/** The boards round the bed's edge: how tall and how thick. */
const RAIL = { height: 0.1, thick: 0.025 } as const;
/** The two shafts under the bed, `front` either side of its middle, out past its front end to the handles' ends, with their grips. */
const SHAFT = { front: 0.3, half: 0.025, low: 0.52, end: 1.5, grip: 0.32, gripRadius: 0.021, bar: 1.12 } as const;
/** The legs the handles rest on, square, under the shafts just past the bed. */
const LEG = { along: 0.8, half: 0.02 } as const;
/** The wheels, on an axle under the bed: where along, `front` either side, their radius, the tyre's thickness, the spokes, the hub. */
const WHEEL = { along: -0.1, front: 0.5, radius: 0.3, tyre: 0.032, spokes: 12, spoke: 0.0026, hub: 0.042, hubHalf: 0.05, axle: 0.014 } as const;
/** The oil drum: its middle on the bed, radius and height over the bed's top; its lid; its draught door, low on its front. */
const DRUM = { along: -0.4, front: 0, radius: 0.205, height: 0.5 } as const;
const DOOR = { half: 0.5, low: 0.06, high: 0.2, out: 0.006 } as const;
/** The chimney out of the drum's lid at its back, up to `top` over the plaza, and the little cap over it. */
const CHIMNEY = { along: -0.5, front: -0.11, radius: 0.028, top: 1.72, cap: 0.066, gap: 0.035 } as const;

/** Where the chimney's smoke comes out, under its cap, in the gate's frame (gateCartSmoke.ts), and the cap's radius. */
export const chimneyMouth = (): { x: number; y: number; z: number; cap: number } => {
  const [x, y, z] = at(CHIMNEY.along, CHIMNEY.front, CHIMNEY.top + CHIMNEY.gap / 2);
  return { x, y, z, cap: CHIMNEY.cap };
};
/** The pole the straw is bound to, standing in a holder on the bed by its front. */
const POLE = { along: 0.4, front: 0.2, radius: 0.018, top: 1.95 } as const;
/** The straw: from `low` to `high` over the plaza, thickest (`waist`) in its middle and `ends` at its ends, in `strips`. */
const STRAW = { low: 1.3, high: 1.88, waist: 0.1, ends: 0.055, strips: 48, rows: 8 } as const;
/**
 * The candied hawthorns: rings of sticks stuck in the straw at these heights, `each` to a ring, leaning up by `tilt`
 * (radians), each stick `length` long with `berries` hawthorns `berry` round on it, the first `first` out from the
 * straw and each `apart` from the last.
 */
const SKEWERS = { rings: [1.4, 1.52, 1.64, 1.76], each: 7, tilt: 0.42, length: 0.25, berries: 5, berry: 0.0135, first: 0.06, apart: 0.028, stick: 0.0028 } as const;
/** The painted board along the cart's front rail, and the card to scan to pay hung on it at the seller's end, by the drum. */
const SIGN = { back: -0.5, ahead: 0.5, low: 0.64, high: 0.9, thick: 0.014 } as const;
const CARD = { back: -0.63, ahead: -0.53, low: 0.6, high: 0.74, thick: 0.006 } as const;

/** Colours, linear RGB. */
const WOOD: Colour = [0.2, 0.15, 0.098];
const SHAFT_WOOD: Colour = [0.11, 0.075, 0.048];
const GRIP: Colour = [0.035, 0.032, 0.03];
const TYRE: Colour = [0.022, 0.022, 0.024];
const STEEL: Colour = [0.42, 0.43, 0.45];
const DARK_STEEL: Colour = [0.07, 0.07, 0.075];
const DRUM_PAINT: Colour = [0.068, 0.03, 0.021];
const SOOT: Colour = [0.022, 0.02, 0.019];
const CHIMNEY_STEEL: Colour = [0.26, 0.26, 0.27];
const STRAW_COLOUR: Colour = [0.36, 0.27, 0.125];
const CORD: Colour = [0.4, 0.03, 0.02];
const BAMBOO: Colour = [0.6, 0.47, 0.24];
const HAWTHORN: Colour = [0.42, 0.012, 0.012];
const POTATO_SKIN: Colour = [0.17, 0.06, 0.05];
const POTATO_FLESH: Colour = [0.8, 0.33, 0.05];
const EMBER: Colour = [0.95, 0.24, 0.03];

/** How rough each is (the timber material's fourth finish number). */
const ROUGH = { wood: 0.8, grip: 0.7, tyre: 0.88, steel: 0.42, paint: 0.72, soot: 0.95, straw: 0.86, bamboo: 0.55, sugar: 0.1, skin: 0.78, flesh: 0.62 } as const;
const plain = (rough: number): Finish => [TIMBER.plain, 0, 0, rough];

/** Random numbers for part `n` of kind `which`, from 0 up to 1, the same every time. */
function hash(n: number, which: number): number {
  let h = Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(which + 7, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const [AX, AZ] = CART_ALONG;
const [FX, FZ] = CART_FRONT;
/** A point of the cart's frame in the gate's. */
const at = (along: number, front: number, up: number): Point => [CART.x + AX * along + FX * front, PLAZA.y + up, CART.z + AZ * along + FZ * front];
/** A direction of the cart's frame in the gate's. */
const toward = (along: number, front: number, up: number): Point => [AX * along + FX * front, up, AZ * along + FZ * front];

const add = (a: Point, b: Point, s = 1): Point => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Point): Point => {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};
/** Two unit directions square to `d` and to each other. */
function square(d: Point): [Point, Point] {
  const helper: Point = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const s = unit(cross(d, helper));
  return [s, cross(d, s)];
}

/** A face given by four corners in the cart's frame, looking `out` (in the cart's frame), finished by `skin` at each corner. */
function face(builder: Builder, corners: readonly (readonly [number, number, number])[], out: readonly [number, number, number], tone: Colour, skin: (along: number, front: number, up: number) => Finish): void {
  const p = corners.map(([a, f, u]) => at(a, f, u));
  const finishes = corners.map(([a, f, u]) => skin(a, f, u));
  // The builder wants the corners anticlockwise as seen from where the face looks.
  if (dot(cross(sub(p[1], p[0]), sub(p[3], p[0])), toward(...out)) >= 0) builder.quad(p[0], p[1], p[2], p[3], tone, [finishes[0], finishes[1], finishes[2], finishes[3]]);
  else builder.quad(p[0], p[3], p[2], p[1], tone, [finishes[0], finishes[3], finishes[2], finishes[1]]);
}

/** A block square to the cart, between the given distances along it, toward its front and up, finished by `skin` (from where a corner is and which way its face looks). */
function block(
  builder: Builder,
  a0: number,
  a1: number,
  f0: number,
  f1: number,
  u0: number,
  u1: number,
  tone: Colour,
  skin: (along: number, front: number, up: number, out: readonly [number, number, number]) => Finish,
  bottom = false,
): void {
  const sides: [readonly (readonly [number, number, number])[], readonly [number, number, number]][] = [
    [[[a1, f0, u0], [a1, f1, u0], [a1, f1, u1], [a1, f0, u1]], [1, 0, 0]],
    [[[a0, f0, u0], [a0, f1, u0], [a0, f1, u1], [a0, f0, u1]], [-1, 0, 0]],
    [[[a0, f1, u0], [a1, f1, u0], [a1, f1, u1], [a0, f1, u1]], [0, 1, 0]],
    [[[a0, f0, u0], [a1, f0, u0], [a1, f0, u1], [a0, f0, u1]], [0, -1, 0]],
    [[[a0, f0, u1], [a1, f0, u1], [a1, f1, u1], [a0, f1, u1]], [0, 0, 1]],
  ];
  if (bottom) sides.push([[[a0, f0, u0], [a1, f0, u0], [a1, f1, u0], [a0, f1, u0]], [0, 0, -1]]);
  for (const [corners, out] of sides) face(builder, corners, [out[0], out[1], out[2]], tone, (a, f, u) => skin(a, f, u, out));
}

/** A round rod from one point of the gate's frame to another, `radius` round, with its ends closed unless `open`. */
function rod(builder: Builder, from: Point, to: Point, radius: number, sides: number, tone: Colour, finish: Finish, open = false): void {
  const d = unit(sub(to, from));
  const [s, t] = square(d);
  const ring = (i: number): Point => {
    const angle = (i / sides) * Math.PI * 2;
    const c = Math.cos(angle);
    const n = Math.sin(angle);
    return [s[0] * c + t[0] * n, s[1] * c + t[1] * n, s[2] * c + t[2] * n];
  };
  builder.grid(sides, 1, (i, j) => ({ p: add(j === 0 ? from : to, ring(i), radius), n: ring(i), finish }), tone);
  if (open) return;
  for (const [end, n] of [
    [from, [-d[0], -d[1], -d[2]]],
    [to, d],
  ] as const) {
    builder.grid(sides, 1, (i, j) => ({ p: j === 0 ? end : add(end, ring(i), radius), n, finish }), tone);
  }
}

/** A ring round `axis` (a unit direction) about `centre`: `major` from the axis to the middle of its tube, which is `minor` round. */
function torus(builder: Builder, centre: Point, axis: Point, major: number, minor: number, columns: number, rows: number, tone: Colour, finish: Finish): void {
  const [s, t] = square(axis);
  builder.grid(
    columns,
    rows,
    (i, j) => {
      const a = (i / columns) * Math.PI * 2;
      const b = (j / rows) * Math.PI * 2;
      const out: Point = [s[0] * Math.cos(a) + t[0] * Math.sin(a), s[1] * Math.cos(a) + t[1] * Math.sin(a), s[2] * Math.cos(a) + t[2] * Math.sin(a)];
      const n = add([out[0] * Math.cos(b), out[1] * Math.cos(b), out[2] * Math.cos(b)], axis, Math.sin(b));
      return { p: add(add(centre, out, major), n, minor), n, finish };
    },
    tone,
  );
}

/**
 * A rounded lump about `centre`: `radii` along the three unit directions `axes`, from the bottom (`from` 0) to the
 * top (`to` 1) of the third.
 */
function lump(builder: Builder, centre: Point, axes: readonly [Point, Point, Point], radii: readonly [number, number, number], columns: number, rows: number, tone: Colour, finish: Finish, from = 0, to = 1): void {
  builder.grid(
    columns,
    rows,
    (i, j) => {
      const a = (i / columns) * Math.PI * 2;
      const b = Math.PI * (from + ((to - from) * j) / rows) - Math.PI / 2;
      const c = [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)] as const;
      let p = centre;
      let n: Point = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        p = add(p, axes[k], c[k] * radii[k]);
        n = add(n, axes[k], c[k] / radii[k]);
      }
      return { p, n: unit(n), finish };
    },
    tone,
  );
}

/** The wooden cart: its bed and boards, shafts and handles, legs, axle and wheels. */
function buildBody(builder: Builder): void {
  const woodTop = (along: number, front: number): Finish => [TIMBER.boards, front + BED.half + 0.08, along, ROUGH.wood];
  block(builder, BED.back, BED.ahead, -BED.half, BED.half, BED.under, BED.top, WOOD, (a, f, _u, out) => (out[2] === 1 ? woodTop(a, f) : plain(ROUGH.wood)), true);
  // The boards round the bed, each one board tall, its grain along it.
  const railTop = BED.top + RAIL.height;
  const railSkin =
    (lengthwise: boolean) =>
    (a: number, f: number, u: number): Finish => [TIMBER.boards, u - BED.top + 0.03, lengthwise ? a : f, ROUGH.wood];
  for (const side of [-1, 1]) {
    const f0 = side > 0 ? BED.half - RAIL.thick : -BED.half;
    block(builder, BED.back, BED.ahead, f0, f0 + RAIL.thick, BED.top, railTop, WOOD, railSkin(true));
    const a0 = side > 0 ? BED.ahead - RAIL.thick : BED.back;
    block(builder, a0, a0 + RAIL.thick, -BED.half + RAIL.thick, BED.half - RAIL.thick, BED.top, railTop, WOOD, railSkin(false));
  }
  // The shafts under the bed and on out to the handles, a bar across between them, and their black grips.
  const handle = BED.under - (BED.under - SHAFT.low) / 2;
  for (const side of [-1, 1]) {
    const f = side * SHAFT.front;
    block(builder, BED.back - 0.03, SHAFT.end - SHAFT.grip, f - SHAFT.half, f + SHAFT.half, SHAFT.low, BED.under, SHAFT_WOOD, () => plain(ROUGH.wood), true);
    rod(builder, at(SHAFT.end - SHAFT.grip, f, handle), at(SHAFT.end, f, handle), SHAFT.gripRadius, 10, GRIP, plain(ROUGH.grip));
    // The legs the handles rest on.
    block(builder, LEG.along - LEG.half, LEG.along + LEG.half, f - LEG.half, f + LEG.half, 0, SHAFT.low, SHAFT_WOOD, () => plain(ROUGH.wood));
    // The bracket that holds the axle up under the shaft.
    block(builder, WHEEL.along - 0.03, WHEEL.along + 0.03, f - 0.012, f + 0.012, WHEEL.radius - 0.02, SHAFT.low, DARK_STEEL, () => plain(ROUGH.steel));
  }
  rod(builder, at(SHAFT.bar, -SHAFT.front, handle), at(SHAFT.bar, SHAFT.front, handle), 0.017, 8, SHAFT_WOOD, plain(ROUGH.wood));

  // The axle and the wheels on it: a tyre on a steel rim, spokes from the hub laced to either side of it.
  const axis = unit(toward(0, 1, 0));
  rod(builder, at(WHEEL.along, -WHEEL.front, WHEEL.radius), at(WHEEL.along, WHEEL.front, WHEEL.radius), WHEEL.axle, 8, DARK_STEEL, plain(ROUGH.steel));
  for (const side of [-1, 1]) {
    const centre = at(WHEEL.along, side * WHEEL.front, WHEEL.radius);
    torus(builder, centre, axis, WHEEL.radius - WHEEL.tyre, WHEEL.tyre, 40, 8, TYRE, plain(ROUGH.tyre));
    const rim = WHEEL.radius - 2 * WHEEL.tyre;
    torus(builder, centre, axis, rim, 0.011, 40, 6, STEEL, plain(ROUGH.steel));
    rod(builder, add(centre, axis, -WHEEL.hubHalf), add(centre, axis, WHEEL.hubHalf), WHEEL.hub, 12, DARK_STEEL, plain(ROUGH.steel));
    const [s, t] = square(axis);
    for (let k = 0; k < WHEEL.spokes; k++) {
      const angle = ((k + 0.5 * side) / WHEEL.spokes) * Math.PI * 2;
      const out: Point = [s[0] * Math.cos(angle) + t[0] * Math.sin(angle), s[1] * Math.cos(angle) + t[1] * Math.sin(angle), s[2] * Math.cos(angle) + t[2] * Math.sin(angle)];
      const hubEnd = add(add(centre, out, WHEEL.hub * 0.8), axis, (k % 2 === 0 ? 1 : -1) * WHEEL.hubHalf * 0.7);
      rod(builder, hubEnd, add(centre, out, rim - 0.008), WHEEL.spoke, 4, STEEL, plain(ROUGH.steel), true);
    }
  }
}

/** The drum: rolled hoops round it, sooty at the top, its lid and knob, its draught door glowing below, its chimney. */
function buildDrum(builder: Builder): void {
  const [cx, , cz] = at(DRUM.along, DRUM.front, 0);
  const foot = PLAZA.y + BED.top;
  const r = DRUM.radius;
  const hoop = (y: number): [number, number][] => [
    [r, y - 0.012],
    [r + 0.006, y - 0.006],
    [r + 0.006, y + 0.006],
    [r, y + 0.012],
  ];
  builder.lathe(cx, foot, cz, [[r - 0.004, 0], [r, 0.01], ...hoop(0.17), ...hoop(0.33), [r, 0.43]], 40, DRUM_PAINT, () => plain(ROUGH.paint));
  // Soot from the fire under the lid: the top of the drum black.
  builder.lathe(cx, foot, cz, [[r, 0.43], [r, DRUM.height], [r + 0.004, DRUM.height + 0.004]], 40, SOOT, () => plain(ROUGH.soot));
  // The lid, a shallow dome sitting on the rim, and its knob.
  builder.lathe(
    cx,
    foot,
    cz,
    [
      [r + 0.008, DRUM.height - 0.008],
      [r + 0.008, DRUM.height + 0.012],
      [r - 0.03, DRUM.height + 0.026],
      [r * 0.45, DRUM.height + 0.034],
      [0, DRUM.height + 0.036],
    ],
    40,
    DARK_STEEL,
    () => plain(ROUGH.paint),
  );
  builder.lathe(
    cx,
    foot + DRUM.height + 0.034,
    cz,
    [
      [0.014, 0],
      [0.02, 0.016],
      [0.016, 0.026],
      [0, 0.028],
    ],
    12,
    SOOT,
    () => plain(ROUGH.paint),
  );
  // The draught door low on the drum's front, a hair proud of it, with the fire glowing in the gap under it.
  const facing = Math.atan2(FZ, FX);
  const doorAt = (angle: number, radius: number, up: number): Point => [cx + Math.cos(angle) * radius, foot + up, cz + Math.sin(angle) * radius];
  const outAt = (angle: number): Point => [Math.cos(angle), 0, Math.sin(angle)];
  builder.grid(
    8,
    1,
    (i, j) => {
      const angle = facing + (i / 8 - 0.5) * 2 * DOOR.half;
      return { p: doorAt(angle, r + DOOR.out, j === 0 ? DOOR.low : DOOR.high), n: outAt(angle), finish: plain(ROUGH.paint) };
    },
    DARK_STEEL,
  );
  builder.grid(
    8,
    1,
    (i, j) => {
      const angle = facing + (i / 8 - 0.5) * 2 * DOOR.half * 0.9;
      return { p: doorAt(angle, r + DOOR.out * 0.5, j === 0 ? DOOR.low - 0.012 : DOOR.low - 0.002), n: outAt(angle), finish: [TIMBER.glow, 0.035, 0, 0.6] };
    },
    EMBER,
  );
  // The door's handle.
  rod(builder, doorAt(facing - 0.18, r + 0.03, (DOOR.low + DOOR.high) / 2), doorAt(facing + 0.18, r + 0.03, (DOOR.low + DOOR.high) / 2), 0.006, 6, STEEL, plain(ROUGH.steel));

  // The chimney up out of the lid at the back, its cap a little over it.
  const chimneyFoot = at(CHIMNEY.along, CHIMNEY.front, BED.top + DRUM.height + 0.02);
  const chimneyTop: Point = [chimneyFoot[0], PLAZA.y + CHIMNEY.top, chimneyFoot[2]];
  rod(builder, chimneyFoot, chimneyTop, CHIMNEY.radius, 12, CHIMNEY_STEEL, plain(ROUGH.steel), true);
  builder.lathe(chimneyTop[0], chimneyTop[1] - 0.06, chimneyTop[2], [[CHIMNEY.radius + 0.0015, 0], [CHIMNEY.radius + 0.0015, 0.06]], 12, SOOT, () => plain(ROUGH.soot));
  // Black inside its mouth, seen from above.
  builder.lathe(chimneyTop[0], chimneyTop[1] - 0.025, chimneyTop[2], [[CHIMNEY.radius, 0], [0, 0]], 12, SOOT, () => plain(ROUGH.soot));
  builder.lathe(
    chimneyTop[0],
    chimneyTop[1] + CHIMNEY.gap,
    chimneyTop[2],
    [
      [CHIMNEY.cap, 0],
      [CHIMNEY.cap * 0.55, 0.022],
      [0, 0.036],
    ],
    12,
    CHIMNEY_STEEL,
    () => plain(ROUGH.steel),
  );
  builder.lathe(chimneyTop[0], chimneyTop[1] + CHIMNEY.gap, chimneyTop[2], [[0, 0], [CHIMNEY.cap, 0]], 12, SOOT, () => plain(ROUGH.soot));
  for (let k = 0; k < 3; k++) {
    const angle = (k / 3) * Math.PI * 2;
    const foot: Point = [chimneyTop[0] + Math.cos(angle) * CHIMNEY.radius, chimneyTop[1] - 0.01, chimneyTop[2] + Math.sin(angle) * CHIMNEY.radius];
    rod(builder, foot, add(foot, [Math.cos(angle) * 0.012, CHIMNEY.gap + 0.012, Math.sin(angle) * 0.012]), 0.0025, 4, CHIMNEY_STEEL, plain(ROUGH.steel), true);
  }

  // Roast sweet potatoes laid on the lid to keep warm: three side by side toward the front, the middle one broken
  // open, and one across behind them, clear of the chimney. Each is where it lies from the drum's middle (along, front),
  // the way its length lies (radians from along toward front), half its length and its thickness.
  const lidTop = foot + DRUM.height + 0.026;
  const potatoes = [
    { along: -0.075, front: 0.06, turn: 1.4, length: 0.065, thick: 0.03 },
    { along: 0, front: 0.08, turn: 1.66, length: 0.07, thick: 0.032 },
    { along: 0.075, front: 0.055, turn: 1.31, length: 0.06, thick: 0.028 },
    { along: 0.03, front: -0.07, turn: 0.17, length: 0.06, thick: 0.027 },
  ] as const;
  potatoes.forEach((potato, k) => {
    const [px, , pz] = at(DRUM.along + potato.along, DRUM.front + potato.front, 0);
    const lengthways = unit(toward(Math.cos(potato.turn), Math.sin(potato.turn), 0));
    const centre: Point = [px, lidTop + potato.thick * 0.9, pz];
    const axes: [Point, Point, Point] = [lengthways, [-lengthways[2], 0, lengthways[0]], [0, 1, 0]];
    const open = k === 1;
    lump(builder, centre, axes, [potato.length, potato.thick, potato.thick * 0.9], 10, open ? 4 : 8, POTATO_SKIN, plain(ROUGH.skin), 0, open ? 0.5 : 1);
    if (open) lump(builder, centre, axes, [potato.length * 0.97, potato.thick * 0.97, potato.thick * 0.2], 10, 3, POTATO_FLESH, plain(ROUGH.flesh), 0.5, 1);
  });
}

/** The pole and its straw, tied with red cord, stuck all round with sticks of candied hawthorns. */
function buildTanghulu(builder: Builder): void {
  const [px, , pz] = at(POLE.along, POLE.front, 0);
  // A holder on the bed for the pole's foot, and the pole up through the straw.
  block(builder, POLE.along - 0.045, POLE.along + 0.045, POLE.front - 0.045, POLE.front + 0.045, BED.top, BED.top + 0.08, SHAFT_WOOD, () => plain(ROUGH.wood));
  rod(builder, [px, PLAZA.y + BED.top, pz], [px, PLAZA.y + POLE.top, pz], POLE.radius, 10, SHAFT_WOOD, plain(ROUGH.wood));
  // How thick the straw is at a height over the plaza: thickest in the middle, bound in toward its ends.
  const strawRadius = (up: number): number => {
    const t = (up - STRAW.low) / (STRAW.high - STRAW.low);
    return STRAW.ends + (STRAW.waist - STRAW.ends) * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, t))), 0.6);
  };
  // The straw in strips, each its own shade and lumpy, a little off the even spacing round the pole. Each strip is
  // two lengths of stalk: the lower ends a little proud where the upper takes over, tucked in under it, and the
  // loose ends of both stand out at the bottom and the top. A few stalks are weathered grey.
  const edge = (k: number) => ((k + 0.3 * (hash(k % STRAW.strips, 25) - 0.5)) / STRAW.strips) * Math.PI * 2;
  for (let k = 0; k < STRAW.strips; k++) {
    const a0 = edge(k);
    // The last strip's far edge is the first's near one, a turn on.
    const a1 = edge(k + 1);
    const split = 0.35 + 0.3 * hash(k, 26);
    // Each length: points up it, as how far up the bundle (0 at its foot, 1 at its top), how far out against the
    // bundle's own thickness there, and how much of the strip's width it spans.
    const lengths: { t: number; out: number; spread: number }[][] = [
      [
        { t: -(0.04 + 0.07 * hash(k, 22)), out: 1.12, spread: 0.3 },
        { t: 0, out: 1, spread: 1 },
        { t: split * 0.5, out: 1, spread: 1 },
        { t: split, out: 1, spread: 1 },
        { t: split + 0.035, out: 1.05, spread: 0.85 },
      ],
      [
        { t: split - 0.03, out: 0.95, spread: 1 },
        { t: split + (1 - split) * 0.35, out: 1, spread: 1 },
        { t: split + (1 - split) * 0.7, out: 1, spread: 1 },
        { t: 1, out: 1, spread: 1 },
        { t: 1 + 0.02 + 0.05 * hash(k, 23), out: 0.62, spread: 0.3 },
      ],
    ];
    lengths.forEach((points, part) => {
      const n = k * 2 + part;
      const shade = 0.62 + 0.5 * hash(n, 20);
      const grey = hash(n, 21) < 0.18 ? 0.72 : 1;
      const tone: Colour = [STRAW_COLOUR[0] * shade * (grey < 1 ? 0.92 : 1), STRAW_COLOUR[1] * shade, STRAW_COLOUR[2] * shade * (grey < 1 ? 1.35 : 0.9 + 0.2 * hash(n, 27))];
      builder.grid(
        1,
        points.length - 1,
        (i, j) => {
          const { t, out, spread } = points[j];
          const up = STRAW.low + (STRAW.high - STRAW.low) * t;
          const ends = t <= 0 || t >= 1;
          const radius = (ends ? STRAW.ends : strawRadius(up) * (1 + 0.14 * (hash(n * 13 + j, 24) - 0.5))) * out;
          const mid = (a0 + a1) / 2;
          const angle = mid + ((i === 0 ? a0 : a1) - mid) * spread;
          const normal: Point = [Math.cos(angle), 0, Math.sin(angle)];
          return { p: [px + normal[0] * radius, PLAZA.y + up, pz + normal[2] * radius], n: normal, finish: plain(ROUGH.straw) };
        },
        tone,
      );
    });
  }
  // A cap of straw over the top, and the red cords binding it.
  builder.lathe(px, PLAZA.y + STRAW.high, pz, [[STRAW.ends * 0.95, 0], [STRAW.ends * 0.5, 0.025], [0, 0.034]], 16, STRAW_COLOUR, () => plain(ROUGH.straw));
  for (const up of [STRAW.low + 0.06, STRAW.high - 0.06]) {
    torus(builder, [px, PLAZA.y + up, pz], [0, 1, 0], strawRadius(up) + 0.002, 0.005, 24, 4, CORD, plain(0.6));
  }

  // The sticks of hawthorns: each ring a little turned from the one below, so that the sticks fall between.
  SKEWERS.rings.forEach((up, ring) => {
    for (let k = 0; k < SKEWERS.each; k++) {
      const n = ring * SKEWERS.each + k;
      const angle = ((k + 0.5 * (ring % 2) + 0.25 * (hash(n, 30) - 0.5)) / SKEWERS.each) * Math.PI * 2;
      const tilt = SKEWERS.tilt + 0.12 * (hash(n, 31) - 0.5);
      const d: Point = [Math.cos(angle) * Math.cos(tilt), Math.sin(tilt), Math.sin(angle) * Math.cos(tilt)];
      const surface = strawRadius(up);
      const into: Point = [px + Math.cos(angle) * (surface - 0.03), PLAZA.y + up, pz + Math.sin(angle) * (surface - 0.03)];
      const out = 0.03 + SKEWERS.length - 0.03;
      rod(builder, into, add(into, d, out), SKEWERS.stick, 4, BAMBOO, plain(ROUGH.bamboo), true);
      const [s, t] = square(d);
      for (let b = 0; b < SKEWERS.berries; b++) {
        const size = SKEWERS.berry * (0.88 + 0.24 * hash(n * 7 + b, 32));
        const centre = add(into, d, 0.03 + SKEWERS.first + b * SKEWERS.apart);
        const shade = 0.75 + 0.45 * hash(n * 7 + b, 33);
        lump(builder, centre, [s, t, d], [size, size, size * 0.92], 8, 6, [HAWTHORN[0] * shade, HAWTHORN[1] * shade, HAWTHORN[2] * shade], plain(ROUGH.sugar));
      }
    }
  });
}

/** The cart's shadow on the paving: its bed and boards, shafts, legs, wheels, drum, chimney, pole, straw and the hawthorns. */
function cartShadow(shadows: ShadowBuilder, light: GateLight): void {
  const centre = (along: number, front: number) => {
    const [x, , z] = at(along, front, 0);
    return { x, z };
  };
  const box = (a0: number, a1: number, f0: number, f1: number, low: number, high: number): Caster => ({
    ...centre((a0 + a1) / 2, (f0 + f1) / 2),
    low,
    high,
    along: CART_ALONG,
    half: (a1 - a0) / 2,
    depth: (f1 - f0) / 2,
  });
  const round = (along: number, front: number, radius: number, low: number, high: number): Caster => ({ ...centre(along, front), radius, low, high });
  const casters: Caster[] = [
    box(BED.back, BED.ahead, -BED.half, BED.half, BED.under, BED.top + RAIL.height),
    box(SIGN.back, SIGN.ahead, BED.half, BED.half + SIGN.thick, SIGN.low, SIGN.high),
    ...[-1, 1].flatMap((side) => [
      box(BED.back, SHAFT.end, side * SHAFT.front - SHAFT.half, side * SHAFT.front + SHAFT.half, SHAFT.low, BED.under),
      box(LEG.along - LEG.half, LEG.along + LEG.half, side * SHAFT.front - LEG.half, side * SHAFT.front + LEG.half, 0, SHAFT.low),
    ]),
    // The axle, across the cart.
    { ...centre(WHEEL.along, 0), low: WHEEL.radius - WHEEL.axle, high: WHEEL.radius + WHEEL.axle, along: CART_FRONT, half: WHEEL.front, depth: WHEEL.axle },
    round(DRUM.along, DRUM.front, DRUM.radius, BED.top, BED.top + DRUM.height + 0.036),
    round(CHIMNEY.along, CHIMNEY.front, CHIMNEY.radius, BED.top + DRUM.height, CHIMNEY.top + CHIMNEY.gap + 0.036),
    round(POLE.along, POLE.front, POLE.radius, BED.top, POLE.top),
    round(POLE.along, POLE.front, STRAW.waist * 0.92, STRAW.low, STRAW.high),
  ];
  // Each wheel's tyre as beads round it, close enough that their shadows run together, and its hub.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 36; k++) {
      const angle = (k / 36) * Math.PI * 2;
      const along = WHEEL.along + Math.cos(angle) * (WHEEL.radius - WHEEL.tyre);
      const up = WHEEL.radius + Math.sin(angle) * (WHEEL.radius - WHEEL.tyre);
      casters.push(round(along, side * WHEEL.front, WHEEL.tyre, up, up));
    }
    casters.push(round(WHEEL.along, side * WHEEL.front, WHEEL.hub, WHEEL.radius - WHEEL.hub, WHEEL.radius + WHEEL.hub));
  }
  // The hawthorns, a bead for the middle of each stick's.
  SKEWERS.rings.forEach((up, ring) => {
    for (let k = 0; k < SKEWERS.each; k++) {
      const n = ring * SKEWERS.each + k;
      const angle = ((k + 0.5 * (ring % 2) + 0.25 * (hash(n, 30) - 0.5)) / SKEWERS.each) * Math.PI * 2;
      const tilt = SKEWERS.tilt + 0.12 * (hash(n, 31) - 0.5);
      const reach = STRAW.waist * 0.9 + SKEWERS.first + 2 * SKEWERS.apart;
      const [px, , pz] = at(POLE.along, POLE.front, 0);
      const height = up + Math.sin(tilt) * reach;
      casters.push({ x: px + Math.cos(angle) * Math.cos(tilt) * reach, z: pz + Math.sin(angle) * Math.cos(tilt) * reach, radius: 0.026, low: height - 0.05, high: height + 0.05 });
    }
  });
  groundShadow(shadows, light, PLAZA.y, casters);
}

/** The cart, built: its wood, steel, straw and fruit, to draw with the gate's timber material, and its shadow on the paving. */
export function buildCart(light: GateLight): { timber: THREE.BufferGeometry; shadows: THREE.BufferGeometry; triangles: number } {
  const builder = new Builder(plain(ROUGH.wood));
  buildBody(builder);
  buildDrum(builder);
  buildTanghulu(builder);
  const shadows = new ShadowBuilder();
  cartShadow(shadows, light);
  const triangles = builder.triangles;
  return { timber: builder.build(), shadows: shadows.build(), triangles };
}

// --- The board and the card, painted ------------------------------------------------------------

/** The canvas, pixels: the board along its top, the card below it on the left, and plain cells for their edges. */
const CANVAS = { width: 1024, height: 512 } as const;
const BOARD_PIXELS = { x: 0, y: 0, width: 1024, height: 266 } as const;
const CARD_PIXELS = { x: 8, y: 288, width: 156, height: 218 } as const;
const RED_CELL = { x: 220, y: 300, size: 32 } as const;
const GREEN_CELL = { x: 280, y: 300, size: 32 } as const;

/** Colours, as CSS. */
const PAINT = { board: "#ad1a1c", border: "#e3b04b", gold: "#ffd24a", white: "#fbf6ea", green: "#1f9a46", dark: "#1a1a1a" } as const;
/** Brush-like faces for the big letters, as such boards are painted, then whatever Chinese the computer has. */
const BRUSH = '"Kaiti SC", "STKaiti", "KaiTi", "BiauKai", "Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", "Source Han Serif SC", "WenQuanYi Zen Hei", serif';
const PLAIN_FACE = '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Zen Hei", sans-serif';

/** Paints the board and the card, or returns null where there is no page to paint on (Node). */
function paint(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS.width;
  canvas.height = CANVAS.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = PAINT.board;
  g.fillRect(0, 0, CANVAS.width, CANVAS.height);

  // The board: red, a gold line round it, the two things it sells in big letters with their prices under them.
  const b = BOARD_PIXELS;
  g.strokeStyle = PAINT.border;
  g.lineWidth = 7;
  g.strokeRect(b.x + 14, b.y + 14, b.width - 28, b.height - 28);
  g.textAlign = "center";
  g.textBaseline = "middle";
  // Seen from in front, the drum of sweet potatoes is on the left and the hawthorns' pole on the right.
  const sweet = b.x + b.width * 0.225;
  const hawthorn = b.x + b.width * 0.705;
  g.font = `bold 118px ${BRUSH}`;
  g.fillStyle = PAINT.white;
  g.fillText("烤红薯", sweet, b.y + b.height * 0.42);
  g.fillStyle = PAINT.gold;
  g.fillText("冰糖葫芦", hawthorn, b.y + b.height * 0.42);
  g.font = `bold 40px ${PLAIN_FACE}`;
  g.fillStyle = PAINT.white;
  g.fillText("15元一斤", sweet, b.y + b.height * 0.8);
  g.fillText("10元一串", hawthorn, b.y + b.height * 0.8);
  g.fillStyle = PAINT.border;
  g.fillRect(b.x + b.width * 0.43 - 3, b.y + 40, 6, b.height - 80);
  // Weather: the paint dulled and dirtied toward the foot of the board, and a few scuffs.
  const dirt = g.createLinearGradient(0, b.y + b.height * 0.55, 0, b.y + b.height);
  dirt.addColorStop(0, "rgba(40, 20, 10, 0)");
  dirt.addColorStop(1, "rgba(40, 20, 10, 0.3)");
  g.fillStyle = dirt;
  g.fillRect(b.x, b.y, b.width, b.height);
  for (let k = 0; k < 40; k++) {
    g.fillStyle = `rgba(255, 240, 220, ${0.04 + 0.08 * hash(k, 40)})`;
    g.beginPath();
    g.ellipse(b.x + b.width * hash(k, 41), b.y + b.height * hash(k, 42), 3 + 14 * hash(k, 43), 1 + 4 * hash(k, 44), hash(k, 45) * Math.PI, 0, Math.PI * 2);
    g.fill();
  }

  // The card: green, a white square with a code to scan in it, and under it, to scan to pay.
  const c = CARD_PIXELS;
  g.fillStyle = PAINT.green;
  g.fillRect(c.x, c.y, c.width, c.height);
  const square = c.width - 28;
  const left = c.x + 14;
  const top = c.y + 16;
  g.fillStyle = PAINT.white;
  g.fillRect(left, top, square, square);
  // A code of 25 by 25 squares, as a QR code is drawn, with its three corner marks; the rest at random, so that it says nothing.
  const modules = 25;
  const size = (square - 12) / modules;
  const dark = (i: number, j: number): boolean => {
    for (const [ci, cj] of [
      [0, 0],
      [modules - 7, 0],
      [0, modules - 7],
    ]) {
      if (i >= ci - 1 && i <= ci + 7 && j >= cj - 1 && j <= cj + 7) {
        const di = i - ci;
        const dj = j - cj;
        if (di < 0 || dj < 0 || di > 6 || dj > 6) return false;
        const ring = Math.min(di, dj, 6 - di, 6 - dj);
        return ring !== 1;
      }
    }
    if (i === 6) return j % 2 === 0;
    if (j === 6) return i % 2 === 0;
    return hash(i * modules + j, 50) < 0.5;
  };
  g.fillStyle = PAINT.dark;
  for (let i = 0; i < modules; i++) for (let j = 0; j < modules; j++) if (dark(i, j)) g.fillRect(left + 6 + i * size, top + 6 + j * size, Math.ceil(size), Math.ceil(size));
  g.fillStyle = PAINT.white;
  g.font = `bold 30px ${PLAIN_FACE}`;
  g.fillText("扫码支付", c.x + c.width / 2, c.y + c.height - 34);

  // The plain cells, for the edges and backs.
  g.fillStyle = PAINT.board;
  g.fillRect(RED_CELL.x, RED_CELL.y, RED_CELL.size, RED_CELL.size);
  g.fillStyle = PAINT.green;
  g.fillRect(GREEN_CELL.x, GREEN_CELL.y, GREEN_CELL.size, GREEN_CELL.size);
  return canvas;
}

/** A pixel of the canvas as texture coordinates. */
const uv = (x: number, y: number): [number, number] => [x / CANVAS.width, 1 - y / CANVAS.height];

/** The board and the card as one mesh: each a thin slab against the cart's front rail, its face painted and the rest plain. */
function buildSigns(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const quad = (corners: readonly Point[], n: Point, coords: readonly (readonly [number, number])[]) => {
    const first = positions.length / 3;
    corners.forEach((p, k) => {
      positions.push(p[0], p[1], p[2]);
      normals.push(n[0], n[1], n[2]);
      uvs.push(coords[k][0], coords[k][1]);
    });
    const facing = dot(cross(sub(corners[1], corners[0]), sub(corners[3], corners[0])), n);
    if (facing >= 0) indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    else indices.push(first, first + 2, first + 1, first, first + 3, first + 2);
  };
  const slab = (back: number, ahead: number, low: number, high: number, thick: number, pixels: { x: number; y: number; width: number; height: number }, edge: { x: number; y: number; size: number }) => {
    const f0 = BED.half;
    const f1 = BED.half + thick;
    const middle = uv(edge.x + edge.size / 2, edge.y + edge.size / 2);
    const plainCoords = [middle, middle, middle, middle];
    // The painted face, toward the cart's front: seen from in front of it, the cart's back is on the left.
    quad(
      [at(back, f1, low), at(ahead, f1, low), at(ahead, f1, high), at(back, f1, high)],
      toward(0, 1, 0),
      [uv(pixels.x, pixels.y + pixels.height), uv(pixels.x + pixels.width, pixels.y + pixels.height), uv(pixels.x + pixels.width, pixels.y), uv(pixels.x, pixels.y)],
    );
    quad([at(back, f0, low), at(ahead, f0, low), at(ahead, f0, high), at(back, f0, high)], toward(0, -1, 0), plainCoords);
    quad([at(back, f0, high), at(ahead, f0, high), at(ahead, f1, high), at(back, f1, high)], [0, 1, 0], plainCoords);
    quad([at(back, f0, low), at(back, f1, low), at(ahead, f1, low), at(ahead, f0, low)], [0, -1, 0], plainCoords);
    quad([at(back, f0, low), at(back, f0, high), at(back, f1, high), at(back, f1, low)], toward(-1, 0, 0), plainCoords);
    quad([at(ahead, f0, low), at(ahead, f1, low), at(ahead, f1, high), at(ahead, f0, high)], toward(1, 0, 0), plainCoords);
  };
  slab(SIGN.back, SIGN.ahead, SIGN.low, SIGN.high, SIGN.thick, BOARD_PIXELS, RED_CELL);
  slab(CARD.back, CARD.ahead, CARD.low, CARD.high, CARD.thick, CARD_PIXELS, GREEN_CELL);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

export interface GateCart {
  /** The painted board and card, in the gate's frame (the cart itself is drawn with the gate's timber: see buildCart). */
  readonly signs: THREE.Mesh;
  dispose(): void;
}

/** The cart's painted board and card. */
export function createCartSigns(): GateCart {
  const geometry = buildSigns();
  const canvas = paint();
  const texture = canvas ? new THREE.CanvasTexture<HTMLCanvasElement>(canvas) : null;
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
  }
  const material = new THREE.MeshStandardNodeMaterial({ map: texture, color: texture ? 0xffffff : 0xad1a1c, roughness: 0.58, metalness: 0 });
  const signs = new THREE.Mesh(geometry, material);
  signs.name = "gate-cart-signs";
  signs.castShadow = false;
  signs.receiveShadow = true;
  return {
    signs,
    dispose() {
      geometry.dispose();
      material.dispose();
      texture?.dispose();
    },
  };
}
