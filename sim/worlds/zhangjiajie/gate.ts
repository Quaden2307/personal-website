import type { SolidBox, WalkDialogChoice, WalkHidingSpot, WalkSeat, WalkToPlane, WalkVoice } from "../../core/types";

/**
 * The gate where the visit starts: Heaven's Gate, a great arch through a mountain of rock on the
 * plateau south of the main viewpoint, as at Tianmen Mountain. The walker starts on a raised paved
 * plaza with a ticket booth, climbs a stairway up the forested slope at the mountain's foot, and boards
 * the plane waiting just inside the arch, which flies out through it toward the setting sun.
 *
 * The arch faces the sun: from the plaza the sun hangs low in the opening, as in the photo of the real
 * one, and the flight starts into the hazy view toward it. It stands far enough south-west of the
 * viewpoint that its shadow (the scenery is lit from the south-west, see look.ts) falls east of it and
 * the photo views do not change.
 *
 * The sizes follow from the first view. The camera that follows the walker shows no more than about 40
 * degrees above level with the walker's feet still in the picture (sim/walk/camera.ts), and the whole
 * opening has to fit under that from the far end of the plaza with rock above it, or it reads as a gap
 * between two cliffs and not as an arch. So the opening is 54 m tall, not the real one's 131, and the
 * walker starts 107 m from it, from where its top is 35 degrees up.
 *
 * Everything is laid out in the gate's own frame, in metres: x across the arch (positive to the right
 * of a walker facing out through it), z along it (positive back toward the plaza, so the way out is
 * toward -z, as a heading of 0 flies toward -z), and y the world's height. `toWorld` and `toLocal` turn
 * positions between that frame and the world's. tools/worldgen bakes the mountain in the same frame
 * (lib/gate.mjs), so this file has no imports other than types and a script can load it in Node.
 */

/**
 * Which way the arch faces, the way out through it: radians, as a SpawnPoint's heading. The sun's is 58
 * degrees, so from the plaza the sun stands just left of the middle of the opening.
 */
export const HEADING = (57 * Math.PI) / 180;

/** The middle of the arch's passage, world x and z: the origin of the gate's frame. */
export const CENTRE = [36, 2094] as const;

/** The height of the plateau's ground around the gate's foot, metres: the baked mountain's own y = 0. */
export const FOOT = 338;

/**
 * The mountain's footprint, roughly: an ellipse `radiusU` across the arch and `radiusV` through it, its
 * middle `offsetX` to the left of the arch's, so that the greater mass of rock stands on that side.
 */
export const MOUNTAIN = { offsetX: -15, radiusU: 110, radiusV: 36 } as const;

/**
 * Where the waterfall on the cliff left of the stairs (gateFalls.ts) comes out of the rock: `x` across in the
 * gate's frame, `height` metres above FOOT. The bake keeps the plants on the face below it out of the water's way.
 */
export const FALLS_OUTLET = { x: -52, height: 85 } as const;

const cosH = Math.cos(HEADING);
const sinH = Math.sin(HEADING);

/** World x and z of a point given in the gate's frame. */
export function toWorld(x: number, z: number): [number, number] {
  // The frame turns about the vertical by HEADING, as three's rotation about +y does.
  return [CENTRE[0] + x * cosH + z * sinH, CENTRE[1] - x * sinH + z * cosH];
}

/** The gate's frame x and z of a point given in world x and z. */
export function toLocal(x: number, z: number): [number, number] {
  const dx = x - CENTRE[0];
  const dz = z - CENTRE[1];
  return [dx * cosH - dz * sinH, dx * sinH + dz * cosH];
}

/**
 * The passage through the mountain: it runs from z = south to z = north, and its opening is 2 x halfWidth
 * wide at the floor; the walls rise straight for `wall` metres above the floor, then curve in to the
 * crown of the arch `top` metres higher (32 m wide and 54 m tall in all; the real one is 57 by 131).
 */
export const PASSAGE = { south: 30, north: -30, halfWidth: 16, wall: 18, top: 36 } as const;

/**
 * How the passage through the mountain is lit. The sky's light is mostly shut out under the mountain and the gold
 * of the lit air in it (gateGlow.ts) takes its place, from every side. `glow` is that gold as it falls on what
 * stands there, linear RGB; `sky` the share of the open sky's light that reaches deep in; `figures` the share of
 * the change that people take, since all of it would turn a pale head as orange as the stone and a blue coat grey.
 * gateMaterials.ts lights the stonework and the people with it, and the walk (`light` in createWalk) the walker.
 */
export const PASSAGE_LIGHT = { glow: [0.95, 0.5, 0.17], sky: 0.35, figures: 0.55 } as const;

/** How far into the passage's light a point at z in the gate's frame is: 0 out on the stairs, 1 from a little inside the near mouth to the far end of the floor. */
export function passageInside(z: number): number {
  return (1 - smooth(PASSAGE.south - 6, PASSAGE.south + 14, z)) * smooth(PASSAGE.north - 10, PASSAGE.north + 6, z);
}

/**
 * How far outside the arch's opening a point of one of its mouths lies, metres, 0 inside: (x, y) across the
 * mouth in the gate's frame and the world's height. The walls rise straight for PASSAGE.wall metres and the arch
 * over them is taken as half an ellipse PASSAGE.top tall, which is near enough for anything that fades over a few
 * metres at its edge: the sun's shafts (gateGlow.ts) and the smoke lit by the sun through it (gateCenser.ts).
 */
export function outsideOpening(x: number, y: number): number {
  const up = y - FLOOR.y;
  const across = Math.max(0, Math.abs(x) - PASSAGE.halfWidth);
  if (up < 0) return Math.hypot(across, up);
  if (up <= PASSAGE.wall) return across;
  const u = x / PASSAGE.halfWidth;
  const v = (up - PASSAGE.wall) / PASSAGE.top;
  const r = Math.hypot(u, v);
  return r <= 1 ? 0 : ((r - 1) * Math.hypot(u * PASSAGE.halfWidth, v * PASSAGE.top)) / r;
}

/** The way the wind blows, in the gate's frame (across it, and toward the plaza): out of the arch and down the stairs, a little across them. A unit vector. */
export const WIND: readonly [number, number] = [Math.sin(0.4), Math.cos(0.4)];

/**
 * How hard the wind blows at (x, z) in the gate's frame at `time` (the sim's clock, seconds), 0 (still) to 1: gusts
 * some ninety metres apart cross the gate at seven metres a second, their fronts bent, with quicker flurries in them.
 * The ribbons on the balustrades work out the same in their shader (gateLife.ts, with a flurry of their own each), so
 * the censer's smoke (gateCenser.ts) bends in the gusts that lift them. Their clock starts again every 200π seconds,
 * and so does this one.
 */
export function gust(x: number, z: number, time: number): number {
  const clock = time % (200 * Math.PI);
  const downwind = x * WIND[0] + z * WIND[1];
  const across = x * WIND[1] - z * WIND[0];
  const front = Math.sin(clock * 0.5 - downwind * 0.07 + Math.sin(across * 0.045 + clock * 0.11) * 1.6);
  const flurry = Math.sin(clock * 1.7 - downwind * 0.35) * 0.5 + 0.5;
  return smooth(-0.6, 0.9, front) * (flurry * 0.35 + 0.65);
}

/**
 * The breeze along WIND for what the walker flies (WalkToPlane.breeze), m/s: between gusts and what a full gust adds,
 * `height` metres over the ground, where a kite flies. Nearer the ground the wind is slower, as over rough ground it
 * is, growing with the logarithm of the height (`rough`, metres, how rough the ground is to the wind), but no less
 * than `least` of that and no more than `most` higher up.
 */
const ALOFT = { still: 2.5, gust: 4.5, height: 15, rough: 0.3, least: 0.35, most: 1.15 } as const;

/** The paved floor at the top of the stairs and through the arch: its height and its edges. Flat, so the plane stands level on it. */
export const FLOOR = { y: 362, halfWidth: 10, north: -24, south: 44 } as const;

/**
 * The stairs, from the plaza up to the floor: two flights of 50 steps, each step `rise` high and `run`
 * deep, with a landing between; `halfWidth` of steps either side of the axis, between low walls. A
 * short climb, 22 m in all, as Caden asked: the real stairway has 999 steps.
 */
export const STAIRS = { rise: 0.22, run: 0.38, stepsPerFlight: 50, landing: 5, halfWidth: 4 } as const;

/** How far one flight reaches along the axis: the last riser of a flight leads straight onto the landing or the floor. */
export const FLIGHT_RUN = (STAIRS.stepsPerFlight - 1) * STAIRS.run;
/** How high one flight climbs. */
export const FLIGHT_RISE = STAIRS.stepsPerFlight * STAIRS.rise;
/** The stairs' whole reach along the axis, from the plaza's edge to the floor's. */
export const STAIRS_RUN = 2 * FLIGHT_RUN + STAIRS.landing;

/** The plaza: a raised paved terrace at the foot of the stairs, its top `y`, its edges in the gate's frame. */
export const PLAZA = { y: FLOOR.y - 2 * FLIGHT_RISE, north: FLOOR.south + STAIRS_RUN, south: FLOOR.south + STAIRS_RUN + 60, halfWidth: 30 } as const;

/** How far in from an edge of the plaza or the floor its balustrade stands, so the walker keeps clear of it, metres. */
export const RAIL_INSET = 0.7;
/** A balustrade's rail: how high its top stands over what the balustrade stands on, and how far in from the edge the balustrade stands, metres. */
export const BALUSTRADE = { railTop: 0.8, inset: 0.3 } as const;
/** The walls beside the stairs: half their thickness, and how far their tops stand above the line of the steps' edges, metres. */
export const STAIR_WALL = { half: 0.25, top: 0.3 } as const;
/** The square piers where the balustrades end or turn onto the stairs: half their width, and how far over the wall beside them they stand, metres. */
export const PIER = { half: 0.3, top: 0.95 } as const;
/** How far the walker stays from the paved floor's far edge, which has no balustrade, metres. */
const OPEN_EDGE = 0.5;

/**
 * The ticket booth: a small pavilion on the plaza to the right of the way up, its middle at (x, z), its
 * window in the wall facing the axis. The walker is served standing within `reach` of the window.
 */
export const BOOTH = { x: 19, z: PLAZA.north + 25, halfWidth: 2.6, halfDepth: 3.6, reach: 2.6 } as const;

/** Two open pavilions flanking the foot of the stairs, as at the foot of the real stairway: their middles and half-widths. */
export const PAVILIONS = [
  { x: -11, z: PLAZA.north + 4.5, half: 2.3 },
  { x: 11, z: PLAZA.north + 4.5, half: 2.3 },
] as const;

/** Each pavilion stands on a stone base this high, which the walker steps up onto, and this much wider than the pavilion all round, metres. */
export const PAVILION_BASE = { height: 0.3, margin: 0.3 } as const;

/** Radius of the round stone table in the middle of each pavilion, and how high its top stands on the pavilion's base, metres. */
export const TABLE_RADIUS = 0.55;
export const TABLE_HEIGHT = 0.62;

/** Turned toward (x, z) from (fromX, fromZ): a heading in the gate's frame (0 out through the arch). */
const headingToward = (fromX: number, fromZ: number, x: number, z: number) => Math.atan2(-(x - fromX), -(z - fromZ));

/**
 * Stone drum stools round each pavilion's table, four to a table, as Chinese park pavilions have them: on the
 * diagonals between the columns, so that the ways in from the middle of each side stay clear, `out` metres from the
 * table's middle. A stool is `radius` round at its top and foot and `bulge` round at its middle, and its top stands
 * `height` over the pavilion's base: low, as a cone-shaped figure sits with its foot on it. Each is somewhere to sit
 * (WalkToPlane.seats), facing the table. Their middles, in the gate's frame, and the way someone on one faces.
 */
export const STOOL = { radius: 0.165, bulge: 0.2, height: 0.36, out: 0.97 } as const;
export const STOOLS: readonly { x: number; z: number; facing: number }[] = PAVILIONS.flatMap((pavilion) =>
  [1, 3, 5, 7].map((eighth) => {
    const angle = (eighth * Math.PI) / 4;
    const x = pavilion.x + Math.cos(angle) * STOOL.out;
    const z = pavilion.z + Math.sin(angle) * STOOL.out;
    return { x, z, facing: headingToward(x, z, pavilion.x, pavilion.z) };
  }),
);
/**
 * Two stone benches at the back of the plaza, either side of where the walker starts, facing the arch: to sit and
 * watch the sun in it. A slab `halfLength` either side of its middle and `halfDepth` deep, its top `height` over the
 * paving, `back` metres in front of the balustrade's kerb behind it. Each is two places to sit, its two halves.
 */
export const BENCH = { halfLength: 0.85, halfDepth: 0.21, height: 0.38, back: 0.55 } as const;
export const BENCHES: readonly { x: number; z: number; facing: number }[] = [-12, 12].map((x) => ({ x, z: PLAZA.south - 0.3 - 0.1 - BENCH.back - BENCH.halfDepth, facing: 0 }));

/**
 * A game of Chinese chess (xiangqi) under way on the stone table of PAVILIONS[`pavilion`] (gateChess.ts), between two
 * players on its stools `red` and `black` (STOOLS), each with their pieces before them. The wooden board is `half`
 * metres either side of the line between them and `long` metres either side of its middle along it, `thick` thick,
 * its lines `square` metres apart; a piece is `piece` round and `tall` tall.
 */
export const CHESS = { pavilion: 1, red: 4, black: 6, half: 0.205, long: 0.225, thick: 0.016, square: 0.042, piece: 0.0185, tall: 0.012 } as const;
/** Along the chess board, from the red player's stool toward the black's: a unit direction in the gate's frame. Across it, (-z, x) of this, is to red's right. */
export const CHESS_ALONG: readonly [number, number] = (() => {
  const red = STOOLS[CHESS.red];
  const black = STOOLS[CHESS.black];
  const length = Math.hypot(black.x - red.x, black.z - red.z);
  return [(black.x - red.x) / length, (black.z - red.z) / length];
})();

/**
 * A street seller's handcart near the foot of the stairs, as at any scenic spot in China (gateCart.ts): candied
 * hawthorns on sticks stuck in a bundle of straw on a pole, and sweet potatoes roasting in an oil drum. Its middle on
 * the plaza; `facing`, the way its front faces, a heading as a person's, toward the way from the start and the booth;
 * and how far it reaches, metres: `back` behind its middle and `handles` ahead along it, to the left of its front, and
 * `half` either side, out to its wheels' hubs; the top of its straw pole is `top` above the plaza.
 */
export const CART = { x: 17.2, z: 99.5, facing: (3 * Math.PI) / 4, back: 0.8, handles: 1.55, half: 0.6, top: 1.95 } as const;
/** Along the cart toward its handles, and toward its front: unit directions in the gate's frame. */
export const CART_ALONG: readonly [number, number] = [-Math.cos(CART.facing), Math.sin(CART.facing)];
export const CART_FRONT: readonly [number, number] = [-Math.sin(CART.facing), -Math.cos(CART.facing)];
/**
 * A signpost near the foot of the stairs, left of the way up, as Chinese scenic areas have them: boards painted brown and
 * lettered in white, in Chinese and in English, each pointing the way to somewhere (gateSignpost.ts). Where its post
 * stands, half its width and the height of its top over the plaza; how long each board reaches out from the post, how
 * tall it is and how thick.
 */
export const SIGNPOST = { x: -6.6, z: 97.5, half: 0.045, top: 3.05, length: 0.95, tall: 0.28, thick: 0.03 } as const;
/** The signpost's boards from the top down: what each says, the point in the gate's frame it points toward, and the height of its underside over the plaza. */
export const SIGN_BOARDS: readonly { chinese: string; english: string; toward: readonly [number, number]; under: number }[] = [
  { chinese: "天门洞", english: "Tianmen Cave", toward: [0, PLAZA.north - 10], under: 2.62 },
  { chinese: "售票处", english: "Ticket Office", toward: [BOOTH.x - BOOTH.halfWidth, BOOTH.z], under: 2.24 },
  { chinese: "出口", english: "Exit", toward: [SIGNPOST.x - 2, PLAZA.south], under: 1.86 },
];
/** The way a sign board points along the ground from the post: a unit direction in the gate's frame. */
export function boardWay(board: (typeof SIGN_BOARDS)[number]): [number, number] {
  const dx = board.toward[0] - SIGNPOST.x;
  const dz = board.toward[1] - SIGNPOST.z;
  const length = Math.hypot(dx, dz);
  return [dx / length, dz / length];
}

/** A point `along` the cart toward its handles and `front` toward its front from its middle, in the gate's frame. */
export const onCartFrame = (along: number, front: number): { x: number; z: number } => ({
  x: CART.x + CART_ALONG[0] * along + CART_FRONT[0] * front,
  z: CART.z + CART_ALONG[1] * along + CART_FRONT[1] * front,
});

/** How high the booth's walls stand above the plaza, and a pavilion's columns above its base, metres. */
/**
 * The departures board near where the visit starts (gateDepartures.ts): a dark board on two posts, facing the start
 * (+z), that lists where Caden has studied and worked as flights. `x` and `z` are its middle, `halfWidth` half its
 * length across the plaza, `half` half its thickness, `foot` and `top` the heights of the board's lower and upper edges
 * over the paving, and `post` half the width of each post, metres.
 */
export const DEPARTURES = { x: 6.6, z: PLAZA.north + 45, halfWidth: 1.75, half: 0.06, foot: 0.8, top: 2.9, post: 0.06 } as const;

/**
 * The flights on the departures board, top to bottom: when each left, its number (a figure from the work: 500 stocks,
 * 100 calls at once, 11.4 million passages, 3 fixes merged; 2030 the year of graduation), where it goes, as what,
 * and how it stands. `live` rows are still in the air and are lit green.
 */
export const FLIGHTS: readonly { left: string; flight: string; to: string; as: string; status: string; live?: boolean }[] = [
  { left: "SEP 2025", flight: "UW 2030", to: "UNIVERSITY OF WATERLOO", as: "COMPUTATIONAL MATHEMATICS", status: "LANDS 2030", live: true },
  { left: "JAN 2026", flight: "WS 500", to: "WAT STREET", as: "ML ENGINEER", status: "LANDED AUG 2026" },
  { left: "MAY 2026", flight: "PC 100", to: "PROCOGIA", as: "SOFTWARE ENGINEER (AI) INTERN", status: "LANDED AUG 2026" },
  { left: "JUN 2026", flight: "CG 114", to: "CASTORINI GROUP", as: "RESEARCH ASSISTANT", status: "IN FLIGHT", live: true },
  { left: "NOV 2026", flight: "PY 003", to: "PYREFLY (META)", as: "OPEN SOURCE CONTRIBUTOR", status: "IN FLIGHT", live: true },
];

/** Whether (x, z) in the gate's frame is within `margin` of the departures board or its posts. */
export function onDepartures(x: number, z: number, margin: number): boolean {
  return Math.abs(x - DEPARTURES.x) < DEPARTURES.halfWidth + DEPARTURES.post + margin && Math.abs(z - DEPARTURES.z) < DEPARTURES.half + margin;
}

export const BOOTH_HEIGHT = 2.95;
export const PAVILION_HEIGHT = 2.45;
/**
 * A pavilion's columns stand `inset` in from its edge, and a ring of beams joins their heads: `half` wide either
 * side of the line between two columns, its underside `depth` below the columns' tops, metres.
 */
export const PAVILION_FRAME = { inset: 0.25, half: 0.19, depth: 0.4 } as const;

/**
 * A tiled roof over a rectangle about (x, z) in the gate's frame: its eaves `halfX` and `halfZ` out and at
 * height `eave` (world metres), its ridge `rise` higher, its corners curled up by `lift`. Square, it comes to a
 * point; longer one way, it has a ridge along that way.
 */
export interface Roof {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
  eave: number;
  rise: number;
  lift: number;
}

/** How a roof's slope climbs from its eave (0) to its ridge (1), as a share of its rise: gentle at the eaves, steeper toward the ridge. */
export const roofSweep = (t: number): number => 0.3 * t + 0.7 * t * t;
/** A roof's corners curl up over about this many metres of eave. */
export const ROOF_CURL = 1.1;
/** A roof's underside, where its rafters show, lies this far below its tiles, and the board along its eaves hangs this much lower still, metres. */
export const ROOF_DEPTH = 0.13;
export const EAVE_BOARD = 0.03;

/** The booth's roof, its eaves a metre out past the walls, and each pavilion's. */
export const BOOTH_ROOF: Roof = { x: BOOTH.x, z: BOOTH.z, halfX: BOOTH.halfWidth + 1.05, halfZ: BOOTH.halfDepth + 1.05, eave: PLAZA.y + BOOTH_HEIGHT - 0.04, rise: 1.5, lift: 0.45 };
export const PAVILION_ROOFS: readonly Roof[] = PAVILIONS.map((p) => ({
  x: p.x,
  z: p.z,
  halfX: p.half + 1.0,
  halfZ: p.half + 1.0,
  eave: PLAZA.y + PAVILION_BASE.height + PAVILION_HEIGHT - 0.04,
  rise: 1.7,
  lift: 0.5,
}));

/**
 * A red paper lantern hangs under the booth's eave either side of its window: where, in the gate's frame. Each
 * hangs from `hang` below the eave; its body is `radius` wide, and its lower cap is `drop` below where it hangs.
 * They swing in the breeze (gateLanterns.ts), their lower caps out to `swing` metres from under their hooks.
 */
export const PAPER_LANTERNS: readonly { x: number; z: number }[] = [-1, 1].map((side) => ({ x: BOOTH.x - BOOTH.halfWidth - 0.72, z: BOOTH.z + side * 2.25 }));
export const PAPER_LANTERN = { hang: 0.1, drop: 0.65, radius: 0.175, swing: 0.2 } as const;
/** The pavilions' lanterns hang this far in from each corner of their eaves, along both edges, metres, just under the rafters there. */
const CORNER_LANTERN_IN = 0.35;
/**
 * Where every paper lantern hangs from, in the gate's frame with heights in world metres: the booth's two, and one
 * under each corner of each pavilion's roof, where its eaves curl up.
 */
export const HUNG_LANTERNS: readonly { x: number; y: number; z: number }[] = [
  ...PAPER_LANTERNS.map((lantern) => ({ x: lantern.x, y: BOOTH_ROOF.eave - PAPER_LANTERN.hang, z: lantern.z })),
  ...PAVILION_ROOFS.flatMap((roof) =>
    [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ].map(([sx, sz]) => {
      const x = roof.x + sx * (roof.halfX - CORNER_LANTERN_IN);
      const z = roof.z + sz * (roof.halfZ - CORNER_LANTERN_IN);
      return { x, y: (roofUnderside(roof, x, z) ?? roof.eave) - 0.02, z };
    }),
  ),
];

/**
 * A bronze wind bell hangs from the tip of each upturned corner of the booth's roof and the pavilions', as on a
 * temple's eaves (gateBells.ts): from under the horn its corner's ridge ends in (see roof in gateMasonry.ts), `out`
 * metres out along it past the roof's corner and `up` metres over the corner's tip, where the horn's underside has
 * risen to. It hangs `drop` metres from there to the foot of the plate under it that catches the wind.
 */
export const BELL = { out: 0.19, up: 0.12, drop: 0.35 } as const;
/** Where each wind bell hangs from, in the gate's frame with heights in world metres. */
export const EAVE_BELLS: readonly { x: number; y: number; z: number }[] = [BOOTH_ROOF, ...PAVILION_ROOFS].flatMap((roof) =>
  [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sz]) => {
    const away = Math.hypot(roof.halfX, roof.halfZ);
    // The corner's tip, measured a millimetre in from it so that it is sure to be over the roof.
    const tip = roofHeight(roof, roof.x + sx * (roof.halfX - 0.001), roof.z + sz * (roof.halfZ - 0.001)) ?? roof.eave;
    return { x: roof.x + sx * roof.halfX * (1 + BELL.out / away), y: tip + BELL.up, z: roof.z + sz * roof.halfZ * (1 + BELL.out / away) };
  }),
);

/**
 * Stone lanterns, each on a post about as tall as a person: pairs along the way across the plaza to the
 * foot of the stairs, a pair at their top, and a pair where the plane leaves the paved floor. Their
 * middles, and half their width.
 */
export const LANTERNS: readonly { x: number; z: number }[] = [
  ...[1.3, 19, 37, 55].flatMap((back) => [
    { x: -5.7, z: PLAZA.north + back },
    { x: 5.7, z: PLAZA.north + back },
  ]),
  { x: -5.7, z: FLOOR.south - 1.3 },
  { x: 5.7, z: FLOOR.south - 1.3 },
  { x: -FLOOR.halfWidth + 1.3, z: FLOOR.north + 1.3 },
  { x: FLOOR.halfWidth - 1.3, z: FLOOR.north + 1.3 },
];
export const LANTERN_HALF = 0.3;
/**
 * A stone lantern's cap, above what the lantern stands on: its eaves, `half` wide either side of its middle at
 * `eave` metres up, slope in to a knob `knob` wide at `ridge`, which comes to a point at `tip`. A jump can land on it.
 */
export const LANTERN_CAP = { half: 0.29, eave: 1.03, knob: 0.05, ridge: 1.22, tip: 1.31 } as const;

/** Where the plane waits, on the axis just inside the arch, facing out, and how near the walker must come to board it. */
export const PLANE = { z: PASSAGE.south - 12, reach: 9 } as const;

/**
 * Where the plane is handed to the flight model: on the axis 30 m out past the arch's far mouth, `height`
 * above the paved floor. After boarding it runs along the paving from where it waits, lifts off a little
 * before the paving's far end and climbs gently to this point (sim/flight/takeoff.ts). Out here the run
 * is the whole paving and the climb is shallow; with the point in the mouth itself the plane had to hop
 * up within a few metres. There is room all round it: the mountain's far face falls away from the end of
 * the passage, and what grows in front of the arch is kept low (see `forest`).
 */
export const TAKEOFF = { z: PASSAGE.north - 30, height: 5.5 } as const;

/** The sight the walk's camera turns up toward (WalkToPlane.landmark): this far above the paved floor, in the middle of the passage. */
const LANDMARK_HEIGHT = 38;

/** Where the walker starts: on the plaza near its back edge, facing up the stairs toward the arch. */
export const START = { x: 0, z: PLAZA.south - 9 } as const;

/**
 * A boulder on the plaza, left of the way across it, with 天门 ("Heaven's Gate") cut into its face and gilded, as
 * the wall at the foot of the real stairway has its name in gold (gateStone.ts draws it). Its middle at (x, z) in
 * the gate's frame; `facing` the way its inscribed face looks, as a person's (0 out through the arch): back toward
 * where the walker starts, a little toward the way. Its foot is `halfWidth` either side of its middle across that
 * face and `halfDepth` front and back, rounded off at the corners (`round`, the power of the curve |x|^p + |z|^p = 1
 * that it fills), and it stands `height` tall.
 */
export const STONE = { x: -14, z: PLAZA.north + 32, facing: -2.55, halfWidth: 1.25, halfDepth: 0.8, round: 4, height: 3.1 } as const;

/** Whether (x, z) in the gate's frame lies within the stone's foot widened by `margin` all round, metres. */
export function onStone(x: number, z: number, margin: number): boolean {
  const dx = x - STONE.x;
  const dz = z - STONE.z;
  // Into the stone's own frame: across its face (to the right of someone facing the way it does), and out from it.
  const across = dx * Math.cos(STONE.facing) - dz * Math.sin(STONE.facing);
  const out = -dx * Math.sin(STONE.facing) - dz * Math.cos(STONE.facing);
  const u = Math.abs(across) / (STONE.halfWidth + margin);
  const v = Math.abs(out) / (STONE.halfDepth + margin);
  return u ** STONE.round + v ** STONE.round < 1;
}

/**
 * A bronze incense burner on the axis, midway across the plaza between the second and third pairs of stone lanterns,
 * as a temple sets one on the way up to its hall for visitors to plant their sticks in (gateCenser.ts draws it). Its
 * middle (x, z) in the gate's frame. It stands on an octagonal stone plinth of two steps, which the walker can climb:
 * each `apothem` from the middle to the middle of a side, with a side facing each way along and across the plaza, and
 * its top `top` above the plaza. The bronze reaches `reach` out from the middle (its lip, and the handles standing on
 * it), and its rim and the top of its handles are `rim` and `top` above the plaza. The prompt to offer incense there
 * hangs `prompt` above the plaza over its middle, clear above the handles.
 */
export const CENSER = {
  x: 0,
  z: PLAZA.north + 28,
  steps: [
    { apothem: 1.5, top: 0.15 },
    { apothem: 1.2, top: 0.3 },
  ],
  reach: 0.72,
  rim: 1.31,
  top: 1.66,
  prompt: 2.15,
} as const;

/**
 * How far out from the censer's middle (x, z) in the gate's frame lies as its octagonal plinth measures: the distance
 * from the middle to the middle of a side of the octagon, with a side facing each way along and across the plaza,
 * whose outline passes through the point.
 */
export function censerOut(x: number, z: number): number {
  const dx = Math.abs(x - CENSER.x);
  const dz = Math.abs(z - CENSER.z);
  return Math.max(dx, dz, (dx + dz) * Math.SQRT1_2);
}

/** Height of the top of the censer's plinth above the plaza at (x, z) in the gate's frame: 0 off it. */
export function censerPlinth(x: number, z: number): number {
  const out = censerOut(x, z);
  let top = 0;
  for (const step of CENSER.steps) if (out <= step.apothem) top = step.top;
  return top;
}

/** Whether (x, z) in the gate's frame lies within `margin` of the censer's bronze, taken as round. */
export function onCenser(x: number, z: number, margin: number): boolean {
  return Math.hypot(x - CENSER.x, z - CENSER.z) < CENSER.reach + margin;
}

/** Whether (x, z) in the gate's frame is on the seller's cart (CART), or within `margin` metres of it. */
export function onCart(x: number, z: number, margin: number): boolean {
  const dx = x - CART.x;
  const dz = z - CART.z;
  const along = dx * CART_ALONG[0] + dz * CART_ALONG[1];
  const front = dx * CART_FRONT[0] + dz * CART_FRONT[1];
  return along > -CART.back - margin && along < CART.handles + margin && Math.abs(front) < CART.half + margin;
}

/**
 * The people about the gate: where each stands in the gate's frame, which way they face (radians, as a
 * heading, in the gate's frame: 0 faces out through the arch), their size (1 = the walker's own, see
 * sim/walk/figure.ts: a figure 1.25 m tall) and the colour of their body, in linear RGB. The ticket
 * seller in the booth and the attendant by the plane wear the same dark blue. Nobody wears the walker's red.
 * Some have something to say to a walker who comes near (`says`), in a bubble over their head as Roblox's
 * characters chat; the ticket seller and the attendant point the way. A few can be talked to as well, as Roblox's
 * NPCs with a Dialog (`says.dialog`, sim/walk/talk.ts): the ticket seller and the attendant, and four about the
 * plaza, who know a thing or two about the real mountain.
 */
export interface Person {
  x: number;
  z: number;
  facing: number;
  size: number;
  colour: readonly [number, number, number];
  says?: Omit<WalkVoice, "head">;
  /** The stool (STOOLS) they sit on, whose middle is their (x, z): their foot rests on its top. */
  sits?: number;
  /**
   * They watch a round of red light, green light (sim/walk/redLight.ts): standing as `facing` has them, their back
   * to the stairs, they turn right round to look down them while the light is red (gateScene.ts).
   */
  watches?: true;
}

/** How high the booth's floor stands over the plaza, metres: the ticket seller stands on it. */
export const BOOTH_FLOOR = 0.27;

/** Radius of a person's body at the ground at size 1, metres: FIGURE.bodyRadius in sim/walk/figure.ts. */
export const PERSON_RADIUS = 0.3;
/**
 * How high the top of a person's head is at size 1, metres: FIGURE.headHeight + FIGURE.headRadius in
 * sim/walk/figure.ts. The people breathe and bounce where they stand, but hold still under a walker who has
 * jumped up onto their head (gateScene.ts), so that is where the walker stands.
 */
export const PERSON_HEAD_TOP = 1.25;

/** The staff's dark blue: the ticket seller's, the plane's attendant's and the sweeper's on the plaza (gateSweeper.ts). */
export const UNIFORM = [0.07, 0.16, 0.42] as const;
const QUEUE_X = BOOTH.x - BOOTH.halfWidth - 1.3;
/** The middle of the tread of step `step` (from 1) of flight `flight` (1 the lower, 2 the upper), z in the gate's frame. */
const onStep = (flight: number, step: number) => PLAZA.north - (flight - 1) * (FLIGHT_RUN + STAIRS.landing) - (step - 0.5) * STAIRS.run;
const LANDING_Z = PLAZA.north - FLIGHT_RUN - STAIRS.landing / 2;
/** The stool the tea-drinker at the left pavilion's table sits on (STOOLS): its outer corner on the plaza's side. */
const TEA_STOOL = 1;
/** How far from the middle of the chess players' table their onlooker stands, on the side away from the plaza's middle, metres: between two stools. */
const ONLOOKER = 1.25;

/**
 * Questions that may be asked in any order: each answer offers those not yet asked, and the last ends the
 * conversation, as a Roblox dialog ends where a choice leads nowhere further.
 */
function askAny(questions: readonly WalkDialogChoice[]): WalkDialogChoice[] {
  return questions.map((question, i) => ({ ...question, choices: question.choices ?? askAny(questions.filter((_, j) => j !== i)) }));
}

/**
 * What the walker can buy at the seller's cart (CART), as the board along its front prices them: a tanghulu at ten
 * yuan a stick, and a sweet potato at fifteen a jin (half a kilo), weighed. Each choice hands the treat over as it is
 * answered (WalkDialogChoice.gives), as a Roblox shop's dialog does; the walk keeps the walker to one at a time.
 */
const CART_TREATS: readonly WalkDialogChoice[] = [
  { say: "A tanghulu, please!", answer: "Here you go, ten yuan. Scan the card to pay! Mind the sugar, it's crunchy.", gives: "tanghulu" },
  { say: "A sweet potato, please!", answer: "This one's just under a jin, so twelve yuan. Scan the card! Careful, it's hot.", gives: "sweetPotato" },
];

/** Starts a round of red light, green light up the stairs, as the game's host says go. */
const PLAY: WalkDialogChoice = { say: "I'm in. Green light!", answer: "Go on green, freeze on red. If you're seen moving... well, you'll see. Go!", starts: "redLight" };
const HOW_TO_PLAY: WalkDialogChoice = {
  say: "How do I play?",
  answer: "Climb the stairs on green. When the one at the top turns round, freeze! Reach the top to win.",
  choices: [PLAY],
};
/** What the host knows of Caden besides the favourite show. Facts from Caden only: add none without asking. */
const LIKES: readonly WalkDialogChoice[] = [
  { say: "What else does Caden like?", answer: "Cats, food, basketball, and Chopin's Etudes on the piano. Op. 10 No. 1 is the favourite.", choices: [PLAY, HOW_TO_PLAY] },
  { say: "Is this Caden's cat?", answer: "The ragdoll following you? It's drawn after Caden's own. Pet it when it sits down!", choices: [PLAY, HOW_TO_PLAY] },
];

export const PEOPLE: readonly Person[] = [
  // The ticket seller in the booth, calling out to whoever comes near its window, and the queue beside it, which is left free for the walker.
  {
    x: BOOTH.x - BOOTH.halfWidth + 1.0,
    z: BOOTH.z,
    facing: Math.PI / 2,
    size: 0.95,
    colour: UNIFORM,
    says: {
      lines: ["Tickets here! Step up to the window."],
      ticketLines: ["Have a lovely flight!"],
      reach: 7,
      dialog: {
        name: "the ticket seller",
        tone: "friendly",
        prompt: "Hello! One seat on the plane at the top of the stairs. How can I help?",
        choices: askAny([
          { say: "Where does the plane go?", answer: "Out through the arch and over the forest, and you're the pilot!" },
          { say: "Can I fly something else?", answer: "Once you're up you can switch to a magic carpet, or a dragon if you're brave." },
          { say: "How do I get to the plane?", answer: "Up the stairs to the arch. It waits just inside." },
          { say: "Who built this place?", answer: "Caden Sun, a maths student at Waterloo. The departures board by the start says more." },
        ]),
      },
    },
  },
  { x: QUEUE_X, z: BOOTH.z + 1.5, facing: -Math.PI / 2 + 0.45, size: 1, colour: [0.2, 0.52, 0.86] },
  { x: QUEUE_X - 0.25, z: BOOTH.z + 2.6, facing: -Math.PI / 2 + 0.7, size: 0.62, colour: [0.98, 0.78, 0.18], says: { lines: ["I'm going to fly the dragon!"], reach: 3.5, after: 1.5 } },
  { x: QUEUE_X - 0.1, z: BOOTH.z + 3.8, facing: -Math.PI / 2 + 0.8, size: 1.04, colour: [0.55, 0.32, 0.78], says: { lines: ["They say the view through the arch is amazing."], reach: 3.5 } },
  // About the plaza, from its far end to the stairs: some looking up at the arch, two talking, a child running about.
  { x: -8.5, z: PLAZA.north + 46, facing: 0.1, size: 1.02, colour: [0.25, 0.32, 0.72], says: { lines: ["Look at the size of that arch!"] } },
  { x: 11, z: PLAZA.north + 43, facing: 0.2, size: 1, colour: [0.92, 0.42, 0.6], says: { lines: ["Stay close, it's a long way up."] } },
  { x: 12.1, z: PLAZA.north + 43.8, facing: 0.05, size: 0.6, colour: [0.35, 0.75, 0.32], says: { lines: ["Can we ride the magic carpet?"], after: 1.8 } },
  { x: -20, z: PLAZA.north + 34, facing: -0.9, size: 0.98, colour: [0.72, 0.24, 0.62], says: { lines: ["Perfect weather for flying."] } },
  {
    x: -10.5,
    z: PLAZA.north + 26,
    facing: 2.4,
    size: 1,
    colour: [0.96, 0.6, 0.14],
    says: {
      lines: ["Did you hear? Someone flew a dragon through the arch!"],
      dialog: {
        purpose: "quest",
        prompt: "Psst! Want to hear something amazing?",
        choices: [
          {
            say: "Go on, tell me!",
            answer: "Someone flew a dragon right through the arch! Bet you couldn't do that.",
            choices: [
              { say: "Watch me!", answer: "Ha! Take the dragon once you're up, then. Everyone will be watching!" },
              { say: "Is that allowed?", answer: "Nobody said it wasn't! Just keep off the walls." },
            ],
          },
          { say: "Have you flown through?", answer: "Me? I'm scared of heights. I just watch from down here." },
        ],
        goodbye: "Maybe later.",
      },
    },
  },
  { x: -9.1, z: PLAZA.north + 27.4, facing: -0.8, size: 0.97, colour: [0.18, 0.66, 0.58], says: { lines: ["Through the arch? No way!"], after: 2.2 } },
  { x: 9.5, z: PLAZA.north + 14, facing: 2.9, size: 0.64, colour: [0.4, 0.62, 0.95], says: { lines: ["Race you to the top!"] } },
  {
    x: -PLAZA.halfWidth + 1.6,
    z: PLAZA.north + 17,
    facing: Math.PI / 2,
    size: 1,
    colour: [0.98, 0.66, 0.25],
    says: {
      lines: ["You can see the whole forest from here."],
      dialog: {
        prompt: "Those stone pillars go on for miles. Aren't they something?",
        choices: askAny([
          { say: "What are they made of?", answer: "Sandstone. Ice, roots and streams wore it away into towers, bit by bit." },
          { say: "They look like a film!", answer: "In 2010 one was even renamed Avatar Hallelujah Mountain, after the film." },
          { say: "Can I fly between them?", answer: "That's what the plane is for! Just mind the treetops." },
        ]),
      },
    },
  },
  {
    x: 24,
    z: PLAZA.north + 9,
    facing: 1.1,
    size: 1.01,
    colour: [0.56, 0.74, 0.3],
    says: {
      lines: ["Psst. You can jump onto the lanterns."],
      dialog: {
        prompt: "Want a tip from someone who's been here all day?",
        choices: askAny([
          { say: "Where can I jump?", answer: "Onto the lanterns, the tables, even people's heads! Run first and you go further." },
          { say: "Can I dance?", answer: "Type /e dance in the chat, or try the Emotes button. People near you join in!" },
          { say: "Where's the best view?", answer: "At the top, through the arch. The sun sets right in the middle of it." },
        ]),
        goodbye: "Thanks for the tips!",
      },
    },
  },
  // At the stone table in the left pavilion, on the stool on its far side from the stairs.
  {
    x: STOOLS[TEA_STOOL].x,
    z: STOOLS[TEA_STOOL].z,
    facing: STOOLS[TEA_STOOL].facing,
    sits: TEA_STOOL,
    size: 0.98,
    colour: [0.3, 0.7, 0.75],
    says: {
      lines: ["Lovely spot for a cup of tea."],
      dialog: {
        prompt: "Care to sit a while? This is the best spot for tea.",
        choices: askAny([
          { say: "Why is it called Heaven's Gate?", answer: "Tianmen means Heaven's Gate. Look at the arch up there: a door in the sky!" },
          { say: "How did the arch get there?", answer: "The old books say a cliff fell away in 263 AD and left the hole. Quite a day, that!" },
          { say: "How did you get up here?", answer: "By cable car from the town. Over seven kilometres of it!" },
        ]),
        goodbye: "Enjoy your tea!",
      },
    },
  },
  // On the stairs: one on the way up, two resting on the landing, one coming down, who reminds a walker without a ticket.
  { x: 2.3, z: onStep(1, 17), facing: 0.1, size: 1, colour: [0.62, 0.36, 0.22], says: { lines: ["Phew, so many steps!"] } },
  { x: -2.9, z: LANDING_Z + 0.3, facing: 2.7, size: 1.02, colour: [0.24, 0.6, 0.4], says: { lines: ["Just catching my breath."] } },
  { x: -1.9, z: LANDING_Z - 0.7, facing: -2.2, size: 0.63, colour: [0.95, 0.5, 0.55], says: { lines: ["Are we there yet?"], after: 1.5 } },
  {
    x: -2.2,
    z: onStep(2, 31),
    facing: 3.05,
    size: 0.99,
    colour: [0.9, 0.85, 0.3],
    says: { lines: ["Got your ticket? The booth's down on the plaza."], ticketLines: ["The plane's waiting at the top!"] },
  },
  // At the top, looking out through the arch.
  { x: -7.4, z: PASSAGE.south + 9, facing: 0.3, size: 1, colour: [0.3, 0.55, 0.8], says: { lines: ["What a view."], reach: 5 } },
  { x: -6.3, z: PASSAGE.south + 9.7, facing: 0.15, size: 0.62, colour: [0.98, 0.72, 0.2], says: { lines: ["Is that our plane?"], reach: 5, after: 1.6 } },
  { x: 7.6, z: PASSAGE.south + 6, facing: -0.3, size: 1.01, colour: [0.86, 0.5, 0.2], says: { lines: ["The sun sets right through the arch."], reach: 5 } },
  // The attendant by the plane's tail, turned to whoever comes up the stairs.
  {
    x: -7.2,
    z: PLANE.z + 2.5,
    facing: -2.3,
    size: 1,
    colour: UNIFORM,
    // From as far as the plane's own reach, so they speak up as its prompt comes up.
    says: {
      lines: ["Ticket, please! The booth is down on the plaza."],
      ticketLines: ["Welcome aboard!"],
      reach: 10,
      dialog: {
        name: "the attendant",
        tone: "friendly",
        prompt: "Welcome to Heaven's Gate! Flights leave right through the arch.",
        choices: askAny([
          { say: "How do I board?", answer: "Bring a ticket from the booth on the plaza, then step up to the plane." },
          { say: "Has anyone flown through before?", answer: "Stunt pilots flew planes through here back in 1999. Now it's your turn!" },
          { say: "Any tips for flying?", answer: "Aim for the middle of the arch. After that, the whole forest is yours!" },
        ]),
      },
    },
  },
  // Beside the departures board near the start (DEPARTURES), clear of its face and turned to read it: they can say what each flight on it was.
  {
    x: DEPARTURES.x + DEPARTURES.halfWidth + 0.9,
    z: DEPARTURES.z + 1.0,
    facing: 1.2,
    size: 1,
    colour: [0.16, 0.5, 0.5],
    says: {
      lines: ["Have you seen the board? Those are Caden's flights."],
      reach: 5,
      dialog: {
        name: "the person reading the departures board",
        tone: "friendly",
        prompt: "Every flight on that board is somewhere Caden has worked. Ask me about any!",
        choices: askAny([
          { say: "What's flight CG 114?", answer: "Research at Waterloo's Castorini lab: racing AI search engines on 11.4 million passages." },
          { say: "And PC 100?", answer: "ProCogia. Caden built an AI agent that answers phone calls, and can take 100 at once." },
          { say: "WS 500?", answer: "Wat Street, the quant finance club. A model that forecasts how jumpy 500 stocks will be." },
          { say: "PY 003?", answer: "Pyrefly, Meta's Python type checker. Three of Caden's fixes are in it, all in Rust." },
        ]),
        goodbye: "Thanks!",
      },
    },
  },
  // At the foot of the stairs, in pink: the host of red light, green light, the first game of Squid Game, Caden's
  // favourite show. And at the top, in orange and a head taller than anyone (no taller, so that a jump still lands
  // on their head, as on anyone's), the one who
  // watches, their back to the stairs until a round has them turn; just off the middle, clear of the visitors' lanes.
  {
    x: 4.65,
    z: PLAZA.north + 2.6,
    facing: 2.85,
    size: 1,
    colour: [0.84, 0.13, 0.36],
    says: {
      lines: ["Would you like to play a game?"],
      reach: 4.5,
      dialog: {
        name: "the game's host",
        purpose: "quest",
        tone: "enemy",
        prompt: "Would you like to play a game? It's from Squid Game, Caden's favourite show.",
        choices: [PLAY, HOW_TO_PLAY, ...LIKES],
        goodbye: "Not today.",
      },
    },
  },
  { x: 0.1, z: FLOOR.south - 1.6, facing: 0, size: 1.3, colour: [0.95, 0.42, 0.08], watches: true, says: { lines: ["Don't mind me. I'm only watching."], reach: 3.5 } },
  // Two old friends at a game of Chinese chess in the right pavilion (CHESS), and a neighbour standing by who cannot
  // help telling them what to do.
  {
    x: STOOLS[CHESS.red].x,
    z: STOOLS[CHESS.red].z,
    facing: STOOLS[CHESS.red].facing,
    sits: CHESS.red,
    size: 0.96,
    colour: [0.5, 0.36, 0.25],
    says: { lines: ["Check!", "Your move, old friend."], reach: 4 },
  },
  {
    x: STOOLS[CHESS.black].x,
    z: STOOLS[CHESS.black].z,
    facing: STOOLS[CHESS.black].facing,
    sits: CHESS.black,
    size: 0.94,
    colour: [0.3, 0.37, 0.47],
    says: { lines: ["Not so fast!", "Hmm... let me think."], reach: 4, after: 1.6 },
  },
  {
    x: PAVILIONS[CHESS.pavilion].x + ONLOOKER,
    z: PAVILIONS[CHESS.pavilion].z,
    facing: Math.PI / 2,
    size: 0.99,
    colour: [0.3, 0.42, 0.32],
    says: { lines: ["Move the horse!", "I'd push the cannon."], reach: 4, after: 3.2 },
  },
  // The seller at the handcart near the foot of the stairs (CART), by the drum of sweet potatoes at its back, calling
  // out to whoever comes by; and a child who has stopped at its front to look up at the candied hawthorns.
  {
    ...onCartFrame(-0.95, 1.15),
    facing: CART.facing,
    size: 0.97,
    colour: [0.42, 0.2, 0.14],
    says: {
      lines: ["Tanghulu! Sweet and sour!", "Hot roast sweet potatoes!"],
      reach: 5,
      // A shop: a dollar sign over the seller's head, as over a Roblox shopkeeper's (DialogPurpose.Shop).
      dialog: {
        name: "the seller at the cart",
        purpose: "shop",
        tone: "friendly",
        prompt: "Tanghulu, ten yuan a stick! Sweet potatoes, hot from the drum!",
        choices: [
          ...CART_TREATS,
          {
            say: "What's tanghulu?",
            answer: "Hawthorns on a bamboo stick, dipped in hot sugar. It sets like glass: crunchy, then sour!",
            choices: CART_TREATS,
          },
        ],
        goodbye: "Just looking, thanks!",
      },
    },
  },
  {
    ...onCartFrame(0.45, 1.2),
    facing: CART.facing + Math.PI,
    size: 0.72,
    colour: [0.9, 0.5, 0.15],
    says: { lines: ["Can I have one? Please?"], reach: 3, after: 1.2 },
  },
];

/** Height of a person's feet in the gate's frame: what they stand on, and in the booth its floor. */
export function feetOf(person: Person): number {
  if (person.sits !== undefined) return standingAt(person.x, person.z) + STOOL.height;
  const inBooth = Math.abs(person.x - BOOTH.x) < BOOTH.halfWidth && Math.abs(person.z - BOOTH.z) < BOOTH.halfDepth;
  return standingAt(person.x, person.z) + (inBooth ? BOOTH_FLOOR : 0);
}

/**
 * Height of the walking line up the stairs at z in the gate's frame: through the front edges of the
 * steps, so a walker carried at this height never sinks into a step, ramped in over the first step of
 * each flight so that it leaves the plaza and the landing without a jump.
 */
export function stairHeight(z: number): number {
  const d = PLAZA.north - z;
  const slope = STAIRS.rise / STAIRS.run;
  const flight = (s: number, base: number) =>
    s <= STAIRS.run ? base + (s * 2 * STAIRS.rise) / STAIRS.run : base + Math.min(FLIGHT_RISE, STAIRS.rise + s * slope);
  if (d <= 0) return PLAZA.y;
  if (d <= FLIGHT_RUN + STAIRS.landing) return flight(Math.min(d, FLIGHT_RUN), PLAZA.y);
  return flight(Math.min(d - FLIGHT_RUN - STAIRS.landing, FLIGHT_RUN), PLAZA.y + FLIGHT_RISE);
}

/**
 * Height of the step under z in the gate's frame, where the stairs are drawn: the plaza, each tread, the
 * landing, the floor. The walker is carried along `stairHeight`, a ramp through the steps' front edges,
 * up to a step's rise above this; the people standing on the stairs stand on it.
 */
export function treadAt(z: number): number {
  const d = PLAZA.north - z;
  if (d <= 0) return PLAZA.y;
  const steps = (s: number) => Math.min(STAIRS.stepsPerFlight, Math.floor(s / STAIRS.run) + 1) * STAIRS.rise;
  if (d < FLIGHT_RUN + STAIRS.landing) return PLAZA.y + steps(Math.min(d, FLIGHT_RUN));
  return PLAZA.y + FLIGHT_RISE + steps(Math.min(d - FLIGHT_RUN - STAIRS.landing, FLIGHT_RUN));
}

/** Height of the plaza's top at (x, z) in the gate's frame: its paving, a pavilion's base, or a step of the censer's plinth. */
function plazaHeight(x: number, z: number): number {
  const reach = (p: (typeof PAVILIONS)[number]) => p.half + PAVILION_BASE.margin;
  return PLAZA.y + (PAVILIONS.some((p) => Math.abs(x - p.x) <= reach(p) && Math.abs(z - p.z) <= reach(p)) ? PAVILION_BASE.height : 0) + censerPlinth(x, z);
}

/** Height of a roof's tiles over (x, z) in the gate's frame, or null beyond its eaves. */
export function roofHeight(roof: Roof, x: number, z: number): number | null {
  const inX = roof.halfX - Math.abs(x - roof.x);
  const inZ = roof.halfZ - Math.abs(z - roof.z);
  if (inX < 0 || inZ < 0) return null;
  // Each of the four slopes climbs from its own eave, and they meet along the lines from the corners: the point
  // is on the slope whose eave is nearest, `t` of the way up it and `s` of the way along it at that height.
  const least = Math.min(roof.halfX, roof.halfZ);
  const t = Math.min(inX, inZ) / least;
  const alongX = inZ < inX;
  const eave = 2 * (alongX ? roof.halfX : roof.halfZ);
  const width = eave - 2 * t * least;
  const s = width > 1e-6 ? ((alongX ? x - roof.x : z - roof.z) + width / 2) / width : 0.5;
  const curl = roof.lift * (Math.exp((-s * eave) / ROOF_CURL) + Math.exp((-(1 - s) * eave) / ROOF_CURL)) * (1 - t) ** 2;
  return roof.eave + roof.rise * roofSweep(t) + curl;
}

/** Height of the lowest of a roof over (x, z) in the gate's frame, its rafters or the board along its eaves, or null beyond its eaves. */
function roofUnderside(roof: Roof, x: number, z: number): number | null {
  const tiles = roofHeight(roof, x, z);
  if (tiles === null) return null;
  const fromEave = Math.min(roof.halfX - Math.abs(x - roof.x), roof.halfZ - Math.abs(z - roof.z));
  return tiles - ROOF_DEPTH - (fromEave < 0.03 ? EAVE_BOARD : 0);
}

/** Half the width of the stone foot the signpost's post stands in, metres. */
export const SIGNPOST_FOOT = 0.13;
/** How much wider than a sign board the place under it is taken to be, either side and past its ends, metres: most of the head's radius. */
const SIGN_MARGIN = 0.2;

/**
 * The clear height over the plaza or a pavilion's base at (x, z) in the gate's frame, or over the top of what
 * stands there (`topAt`), where something built hangs over it: the booth's eaves, the paper lanterns under them
 * and the pavilions', the signpost's boards, a pavilion's eaves, its beams and the rafters inside them. Null under
 * the open sky (see WalkToPlane.headroom). The arch is far too high to count.
 */
export function headroomAt(x: number, z: number): number | null {
  let lowest = Infinity;
  const under = (height: number | null) => {
    if (height !== null && height < lowest) lowest = height;
  };
  under(roofUnderside(BOOTH_ROOF, x, z));
  // Under a paper lantern, wherever the wind has it.
  for (const lantern of HUNG_LANTERNS) {
    if (Math.hypot(x - lantern.x, z - lantern.z) < PAPER_LANTERN.radius + PAPER_LANTERN.swing) under(lantern.y - PAPER_LANTERN.drop);
  }
  // Under the signpost's boards, and a little to either side of them, for the head is round and only a few places
  // round it are asked about (sim/walk/motion.ts).
  for (const board of SIGN_BOARDS) {
    const [wx, wz] = boardWay(board);
    const along = (x - SIGNPOST.x) * wx + (z - SIGNPOST.z) * wz;
    const across = (x - SIGNPOST.x) * wz - (z - SIGNPOST.z) * wx;
    if (along > -SIGN_MARGIN && along < SIGNPOST.half + SIGNPOST.length + SIGN_MARGIN && Math.abs(across) < SIGNPOST.thick / 2 + SIGN_MARGIN) under(PLAZA.y + board.under);
  }
  PAVILIONS.forEach((p, i) => {
    under(roofUnderside(PAVILION_ROOFS[i], x, z));
    const off = Math.max(Math.abs(x - p.x), Math.abs(z - p.z)) - (p.half - PAVILION_FRAME.inset);
    if (Math.abs(off) <= PAVILION_FRAME.half) under(PLAZA.y + PAVILION_BASE.height + PAVILION_HEIGHT - PAVILION_FRAME.depth);
  });
  return lowest === Infinity ? null : lowest - (topAt(x, z) ?? plazaHeight(x, z));
}

/** Height of what a person stands on at (x, z) in the gate's frame: the plaza, a pavilion's base or the censer's plinth, a step, the floor. */
export function standingAt(x: number, z: number): number {
  return z >= PLAZA.north ? plazaHeight(x, z) : z <= FLOOR.south ? FLOOR.y : treadAt(z);
}

/**
 * Whether (x, z) in the gate's frame is within the plane's outline, as it stands facing out: wing, body and tail.
 * No edge of it lies on a multiple of half a metre from the plane's middle: the takeoff run looks for level
 * floor along lines half a metre apart (sim/flight/takeoff.ts), and a line lying along an edge would find
 * floor and no floor by turns, as rounding fell, and take that for something standing in the way.
 */
function onPlane(x: number, z: number): boolean {
  const along = z - PLANE.z;
  return (Math.abs(x) < 5.7 && Math.abs(along + 0.1) < 1.2) || (Math.abs(x) < 1.05 && along > -4.2 && along < 5.2) || (Math.abs(x) < 2.05 && along > 3.8 && along < 5.2);
}

/** Whether (x, z) in the gate's frame is over the chess board on its table (CHESS). */
function onBoard(x: number, z: number): boolean {
  const pavilion = PAVILIONS[CHESS.pavilion];
  const dx = x - pavilion.x;
  const dz = z - pavilion.z;
  const along = dx * CHESS_ALONG[0] + dz * CHESS_ALONG[1];
  const across = dz * CHESS_ALONG[0] - dx * CHESS_ALONG[1];
  return Math.abs(across) < CHESS.half && Math.abs(along) < CHESS.long;
}

/**
 * What stands at (x, z) in the gate's frame, where the walker may not stand on the floor: null for nothing,
 * Infinity for something too tall to get on top of (the booth, the stone, the censer, the cart, the signpost, a pavilion's column), or else the height of the
 * top of what stands there, the highest where two meet: a pavilion's table, the chess board on one, a stone lantern, a person's head.
 * Each is taken out of the floor a little wider than it is (the walker's own half-width is the walking code's
 * affair), and its top is taken to be level across all of that: the walker, half a metre across at the feet,
 * stands as high as the highest of what is under them, the tip of a lantern's cap or the top of a head.
 */
function standing(x: number, z: number): number | null {
  if (Math.abs(x - BOOTH.x) < BOOTH.halfWidth + 0.35 && Math.abs(z - BOOTH.z) < BOOTH.halfDepth + 0.35) return Infinity;
  if (onStone(x, z, 0.35)) return Infinity;
  if (onCenser(x, z, 0.12)) return Infinity;
  if (onCart(x, z, 0.12)) return Infinity;
  if (onDepartures(x, z, 0.12)) return Infinity;
  if (Math.hypot(x - SIGNPOST.x, z - SIGNPOST.z) < SIGNPOST_FOOT + 0.12) return Infinity;
  let top: number | null = null;
  const reach = (height: number) => {
    if (top === null || height > top) top = height;
  };
  for (const p of PAVILIONS) {
    for (const cx of [-1, 1]) for (const cz of [-1, 1]) if (Math.hypot(x - (p.x + cx * (p.half - 0.25)), z - (p.z + cz * (p.half - 0.25))) < 0.45) return Infinity;
    if (Math.hypot(x - p.x, z - p.z) < TABLE_RADIUS + 0.1) reach(PLAZA.y + PAVILION_BASE.height + TABLE_HEIGHT);
  }
  // The chess board stands its thickness proud of its table; a walker up there stands on it, among the pieces.
  if (onBoard(x, z)) reach(PLAZA.y + PAVILION_BASE.height + TABLE_HEIGHT + CHESS.thick);
  // A seat is taken out of the floor only a hair wider than it is, so that a walker coming up to it touches it and sits.
  for (const stool of STOOLS) {
    if (Math.hypot(x - stool.x, z - stool.z) < STOOL.bulge + SEAT_EDGE) reach(PLAZA.y + PAVILION_BASE.height + STOOL.height);
  }
  for (const bench of BENCHES) {
    if (Math.abs(x - bench.x) < BENCH.halfLength + SEAT_EDGE && Math.abs(z - bench.z) < BENCH.halfDepth + SEAT_EDGE) reach(PLAZA.y + BENCH.height);
  }
  for (const lantern of LANTERNS) {
    if (Math.abs(x - lantern.x) < LANTERN_HALF + 0.1 && Math.abs(z - lantern.z) < LANTERN_HALF + 0.1) reach(standingAt(lantern.x, lantern.z) + LANTERN_CAP.tip);
  }
  for (const person of PEOPLE) {
    if (Math.hypot(x - person.x, z - person.z) < PERSON_RADIUS * person.size + 0.12) reach(feetOf(person) + PERSON_HEAD_TOP * person.size);
  }
  return top;
}

/**
 * Height of the ground the walker may walk on at (x, z) in the gate's frame, whatever stands on it, or null off
 * it: the plaza inside its balustrade, the stairs between their walls, and the paved floor, short of its open far end.
 */
function groundAt(x: number, z: number): number | null {
  const off = Math.abs(x);
  // Between the stairs' walls the plaza and the floor run straight onto the steps; either side of them stands a balustrade.
  const onStairs = off <= STAIRS.halfWidth - 0.35;
  if (z >= PLAZA.north + (onStairs ? 0 : RAIL_INSET) && z <= PLAZA.south - RAIL_INSET && off <= PLAZA.halfWidth - RAIL_INSET) return plazaHeight(x, z);
  if (z > FLOOR.south && z < PLAZA.north && onStairs) return stairHeight(z);
  // The floor's far end is open, for the plane: the walker stops short of its edge.
  if (z >= FLOOR.north + OPEN_EDGE && z <= FLOOR.south - (onStairs ? 0 : RAIL_INSET) && off <= FLOOR.halfWidth - RAIL_INSET) return FLOOR.y;
  return null;
}

/** Height of the ground the walker may stand on at (x, z) in the gate's frame, or null (see WalkToPlane.floor). */
export function floorAt(x: number, z: number): number | null {
  const ground = groundAt(x, z);
  return ground === null || onPlane(x, z) || standing(x, z) !== null ? null : ground;
}

/** Height of the top of what stands at (x, z) in the gate's frame, if a jump can land on it, or null (see WalkToPlane.top). The plane is not one. */
export function topAt(x: number, z: number): number | null {
  if (groundAt(x, z) === null || onPlane(x, z)) return null;
  const top = standing(x, z);
  return top === Infinity ? null : top;
}

/** A point in the gate's frame at height y, in world coordinates. */
function worldPoint(x: number, y: number, z: number): [number, number, number] {
  const [wx, wz] = toWorld(x, z);
  return [wx, y, wz];
}

/** A box given in the gate's frame, x and z across and along it and y the world's height, as the walk's camera wants it (see SolidBox). */
function solid(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): SolidBox {
  // A SolidBox's own frame is turned and moved as the gate's is: one whose origin is the gate's holds the gate's own numbers.
  return { x: CENTRE[0], y: 0, z: CENTRE[1], heading: HEADING, min: [x0, y0, z0], max: [x1, y1, z1] };
}

/** How many boxes stand for a roof, stacked and stepping in toward its ridge. */
const ROOF_TIERS = 3;

/**
 * A roof as boxes for the walk's camera: tiers stepping in from the eaves to the ridge, each from the rafters at
 * its outer edge up to the tiles at its inner one. One box over the eaves would shut the camera out of the open
 * air above them, which is where it looks down from when the walker stands beside the building.
 */
function roofSolids(roof: Roof): SolidBox[] {
  const least = Math.min(roof.halfX, roof.halfZ);
  return Array.from({ length: ROOF_TIERS }, (_, k) => {
    const inner = (k + 1) / ROOF_TIERS;
    const halfX = roof.halfX - (k / ROOF_TIERS) * least;
    const halfZ = roof.halfZ - (k / ROOF_TIERS) * least;
    const foot = roof.eave + roof.rise * roofSweep(k / ROOF_TIERS) - ROOF_DEPTH - (k === 0 ? EAVE_BOARD : 0);
    // The ridge and its horns stand a little above the top of the tiles.
    const top = roof.eave + roof.rise * roofSweep(inner) + (inner === 1 ? 0.5 : 0);
    return solid(roof.x - halfX, foot, roof.z - halfZ, roof.x + halfX, top, roof.z + halfZ);
  });
}

/** The stone as a box for the walk's camera: its own, turned as the stone is, a little inside its rounded corners. */
function stoneSolid(): SolidBox {
  const [x, z] = toWorld(STONE.x, STONE.z);
  // A box's -Z is the way it faces; the stone's facing is a heading in the gate's frame.
  const half = [STONE.halfWidth * 0.94, STONE.halfDepth * 0.94] as const;
  return { x, y: 0, z, heading: HEADING + STONE.facing, min: [-half[0], PLAZA.y, -half[1]], max: [half[0], PLAZA.y + STONE.height, half[1]] };
}

/**
 * The censer's bronze as boxes for the walk's camera: one square with the plaza and one turned by an eighth of a turn,
 * from the plinth's top to the rim, together an octagon a little inside its round body. The camera keeps a margin
 * round each (CLEAR_OF_BOX in sim/walk/camera.ts), which comes out to about as far as the walker's head can come.
 */
function censerSolids(): SolidBox[] {
  const [x, z] = toWorld(CENSER.x, CENSER.z);
  // The walker's middle keeps their radius, 0.3 m, farther off than `standing` lets the floor come, less a couple of
  // centimetres where the round bronze shows between the points round their feet that the walk looks at: 1.12 m from
  // the censer's middle at the nearest. Each square's margin reaches 0.78 m out to its sides and 1.10 m to its
  // corners, so their head is never in it, where the camera would be pulled right in to it.
  const half = 0.48;
  const foot = PLAZA.y + CENSER.steps[CENSER.steps.length - 1].top;
  return [0, Math.PI / 4].map((turn) => ({ x, y: 0, z, heading: HEADING + turn, min: [-half, foot, -half], max: [half, PLAZA.y + CENSER.rim, half] }));
}

/**
 * The seller's cart as boxes for the walk's camera: its bed with the wheels either side, and the drum on it, from and
 * to the given distances along the cart toward its handles and toward its front. They are kept inside the cart's own
 * outline far enough that the camera's margin round them stays clear of the walker's head where the walker comes
 * nearest (as with the censer's). Its handles and its pole are too slight to matter.
 */
function cartSolids(): SolidBox[] {
  const [x, z] = toWorld(CART.x, CART.z);
  // A box's -Z is the way it faces and its +X is to the right of that: toward the cart's front is -Z, and along it
  // toward its handles, to the left of its front, is -X.
  const box = (along0: number, along1: number, front0: number, front1: number, low: number, high: number): SolidBox => ({
    x,
    y: 0,
    z,
    heading: HEADING + CART.facing,
    min: [-along1, PLAZA.y + low, -front1],
    max: [-along0, PLAZA.y + high, -front0],
  });
  return [box(-0.64, 0.52, -0.44, 0.44, 0, 0.72), box(-0.6, -0.2, -0.22, 0.22, 0.72, 1.16)];
}

/** The top of the wall beside the stairs at z in the gate's frame, under its balustrade: a little above the line of the steps' edges, and level beside the landing. */
function stairWallTop(z: number): number {
  const pitch = STAIRS.rise / STAIRS.run;
  const d = Math.min(PLAZA.north - z, STAIRS_RUN);
  if (d <= FLIGHT_RUN) return PLAZA.y + STAIRS.rise + d * pitch + STAIR_WALL.top;
  if (d <= FLIGHT_RUN + STAIRS.landing) return PLAZA.y + FLIGHT_RISE + STAIRS.rise + STAIR_WALL.top;
  return PLAZA.y + FLIGHT_RISE + STAIRS.rise + (d - FLIGHT_RUN - STAIRS.landing) * pitch + STAIR_WALL.top;
}

/** The piers beside the stairs (either side of the way, at x ±(STAIRS.halfWidth + STAIR_WALL.half)): where each stands along it, and the height of its top. */
const PIERS: readonly { z: number; top: number }[] = [
  { z: PLAZA.north + BALUSTRADE.inset, top: PLAZA.y + STAIRS.rise + STAIR_WALL.top + PIER.top },
  { z: PLAZA.north - FLIGHT_RUN - 0.3, top: PLAZA.y + FLIGHT_RISE + STAIRS.rise + STAIR_WALL.top + PIER.top },
  { z: PLAZA.north - FLIGHT_RUN - STAIRS.landing + 0.3, top: PLAZA.y + FLIGHT_RISE + STAIRS.rise + STAIR_WALL.top + PIER.top },
  { z: FLOOR.south - BALUSTRADE.inset, top: FLOOR.y + STAIR_WALL.top + PIER.top },
];

/**
 * The top of a balustrade, a wall beside the stairs or a pier at (x, z) in the gate's frame, or null where none
 * stands (see WalkToPlane.walls): what a thrown paper plane strikes below its top and flies over above it. Each
 * balustrade is taken as the strip from where the walker's floor stops short of it out to the edge it stands on,
 * the stairs' walls from where the steps' walking width ends to the walls' outer faces.
 */
export function wallTopAt(x: number, z: number): number | null {
  const off = Math.abs(x);
  // Where the walker goes between the stairs' walls (as in groundAt).
  const stairs = off <= STAIRS.halfWidth - 0.35;
  let top: number | null = null;
  const reach = (height: number) => {
    if (top === null || height > top) top = height;
  };
  const wallX = STAIRS.halfWidth + STAIR_WALL.half;
  if (Math.abs(off - wallX) <= PIER.half) for (const pier of PIERS) if (Math.abs(z - pier.z) <= PIER.half) reach(pier.top);
  if (z > FLOOR.south && z < PLAZA.north && !stairs && off <= wallX + STAIR_WALL.half) reach(stairWallTop(z) + BALUSTRADE.railTop);
  // Round the plaza, but where the stairs leave it.
  if (z >= PLAZA.north && z <= PLAZA.south && off <= PLAZA.halfWidth) {
    const open = off <= PLAZA.halfWidth - RAIL_INSET && z <= PLAZA.south - RAIL_INSET && (z >= PLAZA.north + RAIL_INSET || stairs);
    if (!open) reach(PLAZA.y + BALUSTRADE.railTop);
  }
  // Along the floor's sides and its front either side of the stairs; its far end is open, for the plane.
  if (z >= FLOOR.north + BALUSTRADE.inset && z <= FLOOR.south && off <= FLOOR.halfWidth) {
    const open = off <= FLOOR.halfWidth - RAIL_INSET && (z <= FLOOR.south - RAIL_INSET || stairs);
    if (!open) reach(FLOOR.y + BALUSTRADE.railTop);
  }
  return top;
}

/** How high a hidden envelope's middle hangs over the floor, or the top, under it, metres (see WalkHidingSpot). */
const HIDDEN_LIFT = 0.7;

/**
 * Where the walk hides its red envelopes for the visitor to find (WalkToPlane.hidingSpots), in the gate's frame, spread
 * over the whole visit: behind three things the way across the plaza passes (the booth, from the side away from the
 * way; the stone, behind its inscribed face; the censer, on the side toward the stairs), in the plaza's corner behind
 * where the walker starts, on the stairs' landing away from the family resting there, by the wall in the arch past the
 * plane, and two that take a jump: on the left pavilion's table, and on the cap of a stone lantern at the far end of
 * the arch. Each hangs over somewhere the walker can stand, or with `top` land, and clear of anything solid.
 */
const HIDDEN: readonly { name: string; x: number; z: number; top?: boolean }[] = [
  { name: "Behind the ticket booth", x: BOOTH.x + BOOTH.halfWidth + 2, z: BOOTH.z },
  // 1.4 m out from the stone's middle the other way from its face: 0.6 m clear of its back.
  { name: "Behind the 天门 stone", x: STONE.x + 1.4 * Math.sin(STONE.facing), z: STONE.z + 1.4 * Math.cos(STONE.facing) },
  // Just past the foot of the censer's plinth.
  { name: "Behind the censer", x: CENSER.x, z: CENSER.z - CENSER.steps[0].apothem - 0.25 },
  { name: "In a corner of the plaza", x: -(PLAZA.halfWidth - 2.2), z: PLAZA.south - 2.24 },
  { name: "Halfway up the stairs", x: STAIRS.halfWidth - 0.8, z: FLOOR.south + FLIGHT_RUN + STAIRS.landing / 2 },
  { name: "By the wall in the arch", x: -(FLOOR.halfWidth - 1.4), z: 2 },
  { name: "On the pavilion's table", x: PAVILIONS[0].x, z: PAVILIONS[0].z, top: true },
  { name: "On a lantern in the arch", x: FLOOR.halfWidth - 1.3, z: FLOOR.north + 1.3, top: true },
];

/** How much wider than a seat it is taken out of the floor, metres (see standing). */
const SEAT_EDGE = 0.02;

/** The places to sit in the world (see STOOLS and BENCHES): the stools no one of PEOPLE sits on, and each bench's two halves. */
function seats(): WalkSeat[] {
  const taken = new Set(PEOPLE.flatMap((person) => (person.sits === undefined ? [] : [person.sits])));
  const stools = STOOLS.flatMap((stool, i): WalkSeat[] =>
    taken.has(i)
      ? []
      : [{ position: worldPoint(stool.x, standingAt(stool.x, stool.z) + STOOL.height, stool.z), heading: HEADING + stool.facing, halfWidth: STOOL.bulge, halfDepth: STOOL.bulge }],
  );
  const benches = BENCHES.flatMap((bench) =>
    [-1, 1].map((side): WalkSeat => {
      // Along the bench is across the way it faces.
      const along = (side * BENCH.halfLength) / 2;
      const x = bench.x + along * Math.cos(bench.facing);
      const z = bench.z - along * Math.sin(bench.facing);
      return { position: worldPoint(x, PLAZA.y + BENCH.height, z), heading: HEADING + bench.facing, halfWidth: BENCH.halfLength / 2, halfDepth: BENCH.halfDepth };
    }),
  );
  return [...stools, ...benches];
}

/** The hidden envelopes' places in the world (see HIDDEN). */
function hidingSpots(): WalkHidingSpot[] {
  return HIDDEN.map(({ name, x, z, top }) => {
    const under = top ? topAt(x, z) : floorAt(x, z);
    if (under === null) throw new Error(`Nothing to hang "${name}" over at (${x}, ${z}) in the gate's frame.`);
    return { name, position: worldPoint(x, under + HIDDEN_LIFT, z) };
  });
}

/**
 * The walk from the plaza to the plane (see WalkToPlane), for the simulator. `offer` plants three lit sticks in the censer's ash when the
 * walker offers incense there (the censer is drawn by gateCenser.ts, which this file cannot reach); left out, an
 * offering plants nothing, as for checks that load this file alone. `around` is the height of what is drawn at world x
 * and z besides the gate (the plain's ground as baked, or the top of a tree's crown over it, which this file cannot
 * reach either), or null where it is not known, for the ground round the walk (see groundBeside); left out, that
 * ground is given only beside the stairs, where the gate's own bank is surely the higher.
 */
export function createWalk(offer: () => void = () => {}, around: (x: number, z: number) => number | null = () => null): WalkToPlane {
  return {
    start: { position: worldPoint(START.x, PLAZA.y, START.z), heading: HEADING },
    floor(x, z) {
      const [lx, lz] = toLocal(x, z);
      return floorAt(lx, lz);
    },
    ticket: { position: worldPoint(BOOTH.x - BOOTH.halfWidth - 0.9, PLAZA.y, BOOTH.z), reach: BOOTH.reach },
    plane: { position: worldPoint(0, FLOOR.y, PLANE.z), heading: HEADING, reach: PLANE.reach },
    takeoff: { position: worldPoint(0, FLOOR.y + TAKEOFF.height, TAKEOFF.z), heading: HEADING, speed: 45 },
    // High in the opening, so that from the plaza the camera turns up as far as it will and the arch's crown is in the view.
    landmark: worldPoint(0, FLOOR.y + LANDMARK_HEIGHT, 0),
    // The booth's walls and its roof, the pavilions' roofs, the stone, the censer and the cart: what the view could be shut inside,
    // or see through. Columns, stone lanterns and balustrades are too slight to matter, and the mountain is in the
    // collision field.
    solids: [
      solid(BOOTH.x - BOOTH.halfWidth, PLAZA.y, BOOTH.z - BOOTH.halfDepth, BOOTH.x + BOOTH.halfWidth, PLAZA.y + BOOTH_HEIGHT, BOOTH.z + BOOTH.halfDepth),
      ...roofSolids(BOOTH_ROOF),
      ...PAVILION_ROOFS.flatMap(roofSolids),
      stoneSolid(),
      ...censerSolids(),
      ...cartSolids(),
      solid(DEPARTURES.x - DEPARTURES.halfWidth, PLAZA.y + DEPARTURES.foot, DEPARTURES.z - DEPARTURES.half, DEPARTURES.x + DEPARTURES.halfWidth, PLAZA.y + DEPARTURES.top, DEPARTURES.z + DEPARTURES.half),
    ],
    top(x, z) {
      const [lx, lz] = toLocal(x, z);
      return topAt(lx, lz);
    },
    headroom(x, z) {
      const [lx, lz] = toLocal(x, z);
      return headroomAt(lx, lz);
    },
    // The balustrades round the plaza and along the floor, and the walls beside the stairs, for what the walker throws.
    walls(x, z) {
      const [lx, lz] = toLocal(x, z);
      return wallTopAt(lx, lz);
    },
    // The ground round the walk where what the walker throws comes down: the bank beside the stairs and before the
    // plaza, the plain round the plaza, and the trees' crowns.
    ground(x, z) {
      const [lx, lz] = toLocal(x, z);
      return groundBeside(lx, lz, around);
    },
    // Whoever has something to say says it in a bubble over their head as the walker comes near.
    voices: PEOPLE.flatMap((person) =>
      person.says ? [{ ...person.says, head: worldPoint(person.x, feetOf(person) + PERSON_HEAD_TOP * person.size, person.z) }] : [],
    ),
    // Red light, green light, which the host at the foot of the stairs starts: won at the top of them.
    redLight: { finish: FLOOR.y },
    // The censer, where the walker may plant three lit sticks of their own.
    incense: {
      prompt: worldPoint(CENSER.x, PLAZA.y + CENSER.prompt, CENSER.z),
      light() {
        offer();
      },
    },
    // Red envelopes hidden about the gate for the visitor to find.
    hidingSpots: hidingSpots(),
    // The stools round the pavilions' tables, but the one the tea-drinker sits on, and the benches facing the arch.
    seats: seats(),
    // The breeze for what the walker flies, in the gusts that lift the ribbons and blow the leaves about.
    breeze(x, y, z, time, out) {
      const [lx, lz] = toLocal(x, z);
      const above = Math.max(0, y - standingAt(lx, lz));
      const speed = (ALOFT.still + ALOFT.gust * gust(lx, lz, time)) * Math.min(ALOFT.most, Math.max(ALOFT.least, Math.log(1 + above / ALOFT.rough) / Math.log(1 + ALOFT.height / ALOFT.rough)));
      out.x = (WIND[0] * cosH + WIND[1] * sinH) * speed;
      out.y = 0;
      out.z = (WIND[1] * cosH - WIND[0] * sinH) * speed;
      return out;
    },
    // In the passage the walker, the plane and whatever flies through take its gold light as the people there do:
    // between its walls and under its roof, beyond which (in the air beside or above the mountain) is the open sky.
    light(x, y, z, out) {
      const [lx, lz] = toLocal(x, z);
      const top = FLOOR.y + PASSAGE.wall + PASSAGE.top;
      const within = (1 - smooth(PASSAGE.halfWidth - 2, PASSAGE.halfWidth + 2, Math.abs(lx))) * (1 - smooth(top - 6, top, y));
      const inside = passageInside(lz) * within * PASSAGE_LIGHT.figures;
      out.sky = 1 - (1 - PASSAGE_LIGHT.sky) * inside;
      out.glow[0] = PASSAGE_LIGHT.glow[0] * inside;
      out.glow[1] = PASSAGE_LIGHT.glow[1] * inside;
      out.glow[2] = PASSAGE_LIGHT.glow[2] * inside;
      return out;
    },
  };
}

/** How far in front of the arch's middle the mountain's front face stands at x in the gate's frame, roughly; 0 past its ends. */
export function faceAt(x: number): number {
  const u = (x - MOUNTAIN.offsetX) / MOUNTAIN.radiusU;
  return MOUNTAIN.radiusV * Math.sqrt(Math.max(0, 1 - u * u));
}

/**
 * The rock lies this far under the stairs' walking line and the paved floor, metres, in a bed a little
 * wider than they are, and the stairway and the floor stand on walls in it. The camera that follows the walker asks the collision data how
 * near the rock is from a metre above the walker's feet, and those data put the gate's rock up to 2.2 m
 * nearer than it is (see bakeDistanceGrid in tools/worldgen/lib/collision.mjs), so rock just under the
 * paving would seem to be all round the walker and the camera would press up against their back.
 */
export const ROCK_UNDER = 2.9;
/** The slope of the bank at the mountain's foot, rise over run: about that of the stairs. */
const BANK_SLOPE = 0.56;
/** Beside the stairs the forest floor lies this far below the line of the steps' edges, metres. */
const STAIRS_PROUD = 0.6;
/** The sides of the bed under the stairs and the floor climb back to the forest floor over this far, metres. */
const BED_BANK = 6;
/**
 * Beside the foot of the stairs, outside their walls, the slope stays at least this far above FOOT, metres. There
 * the steps come down low, the bed's sides dip and the bank sinks toward the plaza, and the plain's ground
 * (a little above FOOT here, and grass, the forest being cleared round the stairs) would show through in
 * bright patches at the foot of the walls.
 */
const STAIRS_FOOT_LOWEST = 0.45;

/**
 * Height above FOOT of the slope at the mountain's foot, at (x, z) in the gate's frame: a bank of fallen
 * rock along the mountain's front face, as high as the arch's floor where the stairs meet it, lumpy, sinking
 * into the ground past the mountain's ends and before the plaza; and the bed cut in it just under the stairs
 * and the paved floor. tools/worldgen bakes the rock to this height (lib/gate.mjs) and the forest of the
 * plain stands on it (see `forest`), so the lumps are made of sines, which need no noise library.
 */
export function slopeHeight(x: number, z: number): number {
  const off = Math.abs(x);
  const front = faceAt(x);
  const floor = FLOOR.y - FOOT;
  // How high the bank reaches up the face: about the floor's height, more or less along the mountain,
  // nothing past its ends, and by the stairs no higher than lets it run out before the plaza.
  const ends = smooth(1.22, 0.9, Math.abs(x - MOUNTAIN.offsetX) / MOUNTAIN.radiusU);
  const reach = Math.min((floor + 2 + 5.5 * Math.sin(x / 29 + 0.6) + 3.5 * Math.sin(x / 13.7 + 2.1)) * ends, 25 + 35 * smooth(36, 52, off));
  // Past the mountain's ends there is no bank: it sinks under the ground.
  let bank = reach - 14 * (1 - ends) - BANK_SLOPE * Math.max(0, z - front - 4);
  // Either side of the stairs the bank runs up with them, a little below the steps' edges: the stairway lies in
  // the slope between the trees, as in the photo, rather than standing high over it on walls.
  const line = z <= FLOOR.south ? floor : z < PLAZA.north ? stairHeight(z) - FOOT : PLAZA.y - FOOT - 0.9 * (z - PLAZA.north);
  bank += (line - STAIRS_PROUD - bank) * (1 - smooth(14, 34, off)) * smooth(FLOOR.south - 4, FLOOR.south + 2, z);
  bank += (1.3 * Math.sin(x / 8.3 + 1.1) * Math.cos(z / 7.1 - 0.4) + 0.5 * Math.sin(x / 3.3 + z / 4.7) * Math.cos(z / 2.9 - x / 5.3)) * smooth(0, 10, reach);
  // It comes down to the plaza's wall below the paving, so that no rock stands in the balustrade.
  if (off < PLAZA.halfWidth + 3) bank = Math.min(bank, PLAZA.y - FOOT - 0.4 + 0.7 * Math.max(0, PLAZA.north - 1 - z));
  // Under the stairs and the paving: the walking line, ROCK_UNDER lower. Wider at the top, where the floor is.
  const bed = line - ROCK_UNDER;
  const width = FLOOR.halfWidth + 3 + (STAIRS.halfWidth + 1.8 - FLOOR.halfWidth - 3) * smooth(FLOOR.south - 1, FLOOR.south + 5, z);
  const cut = 1 - smooth(width, width + BED_BANK, off);
  // The bank ends inside the mountain: its top must not come out of the other face or into the passage.
  const height = bank + (bed - bank) * cut - 3 * Math.max(0, front - 6 - z);
  // In front of the plaza it stays over the plain's ground beside the stairs: from inside their walls outward (the
  // bed under the steps keeps its depth), out past where the bed's sides climb back, and not under the plaza. Behind
  // the plaza's wall it drops away steeply, and the baked triangles across that drop would dip in front of the wall,
  // so it rises a little toward the wall. (Carried on under the plaza, or raised further, it made the bake move the
  // box of the gate's collision data or redraw its plants, which moves distances all over the mountain.)
  const besideFoot =
    smooth(STAIRS.halfWidth - 0.2, STAIRS.halfWidth + 0.5, off) *
    (1 - smooth(STAIRS.halfWidth + BED_BANK, STAIRS.halfWidth + BED_BANK + 4, off)) *
    smooth(PLAZA.north - 14, PLAZA.north - 8, z) *
    (1 - smooth(PLAZA.north, PLAZA.north + 0.6, z));
  const lowest = STAIRS_FOOT_LOWEST + 0.6 * smooth(PLAZA.north - 3, PLAZA.north - 0.3, z);
  return height + Math.max(0, lowest - height) * besideFoot;
}

/** How much smaller the trees grow in front of the arch, where the plane flies out low over them: scrub, a quarter of their size. */
const WAY_OUT_CLEARED = 0.75;

/**
 * How the forest of the plain grows at the gate (see CrownMap in crownLayout.ts), at world x and z. Its
 * trees stand on the slope at the mountain's foot as they do on the plain around it, so the forest the
 * walker climbs through is the one that surrounds the plaza.
 */
export const forest = {
  /**
   * How far the forest is cleared, 0 (not at all) to 1 (no trees). Wholly from the plaza and a margin
   * round it, from a strip along the stairs, from the paved floor, and from under the mountain itself;
   * and mostly in front of the arch, out to the edge of the plateau, so that the plane leaves with room
   * to spare over what grows there.
   */
  clearing(x: number, z: number): number {
    const [lx, lz] = toLocal(x, z);
    const off = Math.abs(lx);
    if (off > 180 || lz > PLAZA.south + 12 || lz < -262) return 0;
    const plaza = (1 - smooth(PLAZA.halfWidth + 3, PLAZA.halfWidth + 11, off)) * smooth(PLAZA.north - 9, PLAZA.north - 3, lz) * (1 - smooth(PLAZA.south + 3, PLAZA.south + 11, lz));
    const stairs = lz < PLAZA.north ? 1 - smooth(STAIRS.halfWidth + 1.5, STAIRS.halfWidth + 7.5, off) : 0;
    const floor = (1 - smooth(FLOOR.halfWidth + 1.5, FLOOR.halfWidth + 8, off)) * (1 - smooth(FLOOR.south + 1, FLOOR.south + 7, lz));
    const front = faceAt(lx);
    const under = front > 4 ? 1 - smooth(front - 1, front + 3, Math.abs(lz)) : 0;
    const out = WAY_OUT_CLEARED * (1 - smooth(26, 40, off)) * smooth(PASSAGE.north, PASSAGE.north - 8, lz) * smooth(-260, -200, lz);
    return Math.max(plaza, stairs, floor, under, out);
  },
  /** Height of the slope at the mountain's foot, metres, for the trees to stand on where it lies above the plain; null away from it. */
  ground(x: number, z: number): number | null {
    const [lx, lz] = toLocal(x, z);
    if (lz < 0 || lz > PLAZA.north + 30 || Math.abs(lx - MOUNTAIN.offsetX) > 1.3 * MOUNTAIN.radiusU) return null;
    // Under the mountain the slope carries on level from the face, so that a tree at the face's foot is not let down into it.
    return FOOT + slopeHeight(lx, Math.max(lz, faceAt(lx)));
  },
};

/**
 * Where the ground round the walk is given (see groundBeside): out to this far either side of the gate's middle and
 * this far behind the plaza, metres, past where a paper plane thrown from the walk comes down; and no nearer the
 * mountain's front face than `face`. Nearer, the bake rounds the bank up into the cliff (tools/worldgen/lib/gate.mjs
 * blends the two over 4 m), so the ground stands higher than slopeHeight says, and what comes down there must still
 * strike the cliff, which the collision field holds.
 */
const BESIDE = { across: 60, behind: PLAZA.south + 30, face: 8 } as const;
/**
 * Without what is drawn round the gate (see groundBeside), the bank is given only where the forest is at least this
 * cleared (see forest.clearing) beside the stairs: further out the trees stand at more than half their size.
 */
const BESIDE_CLEARED = 0.5;

/**
 * Height of the ground round the walk at (x, z) in the gate's frame, where what the walker throws over a wall or off
 * an edge comes down (see WalkToPlane.ground), or null. `around` is the height of what is drawn there besides the gate
 * itself, at world x and z: the plain's ground, or the top of a tree's crown standing over it (see createWalk). It is
 * the higher of that and the bank as slopeHeight shapes it and the bake draws it: the bank beside the stairs and
 * before the plaza, the plain round the plaza (where the bank has sunk under it), and a crown's top where a tree
 * stands, at the point itself rather than in the collision field's coarse blocks. Null on the walk's own ground and
 * walls, near the mountain's face, and away from the gate. Where `around` gives nothing, only the bank beside the
 * stairs where the forest is cleared, which stands over the plain by a metre or more.
 */
export function groundBeside(x: number, z: number, around: (x: number, z: number) => number | null): number | null {
  if (Math.abs(x) > BESIDE.across || z > BESIDE.behind || z < faceAt(x) + BESIDE.face) return null;
  if (groundAt(x, z) !== null || wallTopAt(x, z) !== null) return null;
  const [wx, wz] = toWorld(x, z);
  const bank = FOOT + slopeHeight(x, z);
  const drawn = around(wx, wz);
  if (drawn !== null) return Math.max(bank, drawn);
  return z < PLAZA.north && Math.abs(x) < STAIRS.halfWidth + 10 && forest.clearing(wx, wz) >= BESIDE_CLEARED ? bank : null;
}

function smooth(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
