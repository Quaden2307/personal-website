/**
 * The ships of the warzone level and what stands about them: two lines of battleships across a lane from each other, the
 * flagship, a carrier with a hangar open at both ends, destroyers, a burning wreck with a hole through her, and balloons
 * on cables. A made-up fleet in the plain grey of the 1940s: no ship has a name, a number, a flag or a mark.
 *
 * They are made of the same flat-faced solids as what is built in the ocean level (ocean/built.ts): one list is drawn
 * (shipsView.ts) and felt (`withBuilt`), so there is nothing to hit that is not seen. No ship moves. Only arithmetic.
 */
import type { Vec3Tuple } from "../../core/types";
import { between, box, group, placed, round, type Frame, type Group, type Rgb, type Solid } from "../ocean/built";

export const PAINT = {
  hull: [0.1, 0.115, 0.13], dark: [0.055, 0.062, 0.07], upper: [0.17, 0.19, 0.205], pale: [0.24, 0.26, 0.27], deck: [0.19, 0.145, 0.1], steel: [0.085, 0.09, 0.095],
  barrel: [0.12, 0.13, 0.14], funnel: [0.03, 0.032, 0.036], boat: [0.22, 0.2, 0.17], flight: [0.1, 0.098, 0.1], stripe: [0.42, 0.4, 0.34], inside: [0.3, 0.3, 0.27], lamp: [1, 0.75, 0.42], red: [1, 0.12, 0.04],
  scorched: [0.088, 0.096, 0.102], wreck: [0.104, 0.102, 0.094], burnt: [0.035, 0.03, 0.028], rust: [0.12, 0.05, 0.025], balloon: [0.3, 0.31, 0.31], cable: [0.5, 0.48, 0.42], plane: [0.085, 0.11, 0.12], glass: [0.3, 0.42, 0.46],
} as const satisfies Record<string, Rgb>;

type Place = (p: Vec3Tuple) => Vec3Tuple;
/** Four corners, each put in its place. */
const corners = (to: Place, ...four: readonly Vec3Tuple[]) => four.map(to);

/** How wide a hull is, as a share of its half beam, this far from its bow (0) to its stern (1): a fine bow, a full middle, a rounded stern. */
const fullness = (t: number) => Math.max(0.015, 1 - Math.max(0, 1 - t / 0.4) ** 1.75) * Math.sqrt(Math.max(0.02, 1 - Math.max(0, (t - 0.62) / 0.385) ** 2.8));

interface Hull { long: number; beam: number; deck: number; /** How much higher the bow stands than the middle (m). */ sheer: number }

/** The height of a deck this far from the bow. */
const deckAt = ({ deck, sheer }: Hull, t: number) => deck + sheer * Math.max(0, 1 - t / 0.42) ** 1.7;

/** A hull in slabs from bow to stern, flared at the bow, with its deck on it. */
function hullOf(to: Place, hull: Hull, pieces: number, colour: Rgb = PAINT.hull, top: Rgb = PAINT.deck): Solid[] {
  const { long, beam } = hull;
  const ring = (t: number, y: number, wide: number, rake: number): Vec3Tuple[] => [-1, 1].map((side) => [side * Math.max(0.3, (beam / 2) * fullness(t) * wide), y, (t - 0.5) * long + rake * Math.max(0, 0.16 - t) * long]);
  const slab = (a: number, b: number, low: number, high: (t: number) => number, narrow: number, wide: number, raked: number, colour: Rgb) => {
    const [a0, a1] = ring(a, low, narrow, raked), [b0, b1] = ring(b, low, narrow, raked);
    const [c0, c1] = ring(a, high(a), wide, 0), [d0, d1] = ring(b, high(b), wide, 0);
    return between([a0, b0, b1, a1].map(to), [c0, d0, d1, c1].map(to), colour);
  };
  const solids: Solid[] = [];
  for (let i = 0; i < pieces; i++) {
    const [a, b] = [(i / pieces) ** 1.3, ((i + 1) / pieces) ** 1.3];
    solids.push(slab(a, b, -5, (t) => deckAt(hull, t), 0.84, 1, 0.16, colour));
    solids.push(slab(a, b, hull.deck * 0.9, (t) => deckAt(hull, t) + 0.35, 0.94, 0.94, 0, top));
  }
  return solids;
}

/** A turret: a barbette, a house with a sloped face, and its barrels. `turn` is the way it is trained from the ship's own ahead, to the left, and `up` how its barrels are raised (radians). Returns where its muzzles are as well. */
function turret(to: Place, at: Vec3Tuple, size: number, turn: number, up: number, barrels: number, foot: number): { solids: Solid[]; muzzle: Vec3Tuple } {
  const frame = placed({ at, heading: turn });
  const own: Place = (p) => to(frame(p));
  const [w, h, l] = [size * 0.62, size * 0.32, size * 0.72];
  const house = (y: number, s: number, face: number): Vec3Tuple[] => [[-w * s, y, l], [w * s, y, l], [w * s * 1.02, y, -l * 0.35], [w * s * 0.72, y, -l * face], [-w * s * 0.72, y, -l * face], [-w * s * 1.02, y, -l * 0.35]];
  const solids = [round(own([0, -foot, 0]), own([0, 0.3, 0]), size * 0.56, size * 0.56, PAINT.hull, 12), between(house(0, 1, 1).map(own), house(h, 0.94, 0.78).map(own), PAINT.upper), box(own, [0, h * 0.99, l * 0.35], [w * 2.3, h * 0.2, l * 0.2], PAINT.dark)];
  const reach = size * 2.15;
  const tip = (x: number, out: number): Vec3Tuple => own([x, h * 0.5 + Math.sin(up) * out, -l * 0.8 - Math.cos(up) * out]);
  for (let i = 0; i < barrels; i++) {
    const x = (i - (barrels - 1) / 2) * w * (barrels > 2 ? 0.56 : 0.66);
    solids.push(round(tip(x, -size * 0.1), tip(x, reach * 0.42), size * 0.066, size * 0.052, PAINT.barrel, 8), round(tip(x, reach * 0.42), tip(x, reach), size * 0.045, size * 0.034, PAINT.barrel, 8));
  }
  return { solids, muzzle: tip(0, reach) };
}

/** A tub with a light gun in it. */
function tub(to: Place, [x, y, z]: Vec3Tuple, size: number, turn: number): Solid[] {
  const out: Vec3Tuple = [x - Math.sin(turn) * size * 2.6, y + size * 2.7, z - Math.cos(turn) * size * 2.6];
  return [round(to([x, y, z]), to([x, y + size * 0.9, z]), size * 1.1, size * 1.25, PAINT.upper, 8), round(to([x, y + size * 0.8, z]), to(out), size * 0.16, size * 0.1, PAINT.dark, 5)];
}

/** What stands together is felt together: a ship's solids in stretches along her, each in a ball of its own. */
function inStretches(name: string, solids: readonly Solid[], stretch: number): Group[] {
  const [first] = solids;
  // The way she lies, from her first slab to her furthest.
  const far = solids.reduce((a, b) => (Math.hypot(a.ball[0] - first.ball[0], a.ball[2] - first.ball[2]) > Math.hypot(b.ball[0] - first.ball[0], b.ball[2] - first.ball[2]) ? a : b));
  const long = Math.hypot(far.ball[0] - first.ball[0], far.ball[2] - first.ball[2]);
  const bins = new Map<number, Solid[]>();
  for (const solid of solids) {
    const along = ((solid.ball[0] - first.ball[0]) * (far.ball[0] - first.ball[0]) + (solid.ball[2] - first.ball[2]) * (far.ball[2] - first.ball[2])) / long;
    const bin = Math.floor(along / stretch);
    bins.set(bin, [...(bins.get(bin) ?? []), solid]);
  }
  return [...bins.values()].map((list) => group(name, list));
}

export interface Ship extends Frame { readonly name: string; readonly heading: number }

/** How a big ship is built: how large against the 300 m of a battleship, and which way each of her four turrets is trained and raised (radians). */
interface Big extends Ship { readonly size: number; readonly trained: readonly number[]; readonly up: number; readonly funnels: number }

/** A quarter turn to the left and to the right of ahead. */
const [PORT, STARBOARD] = [Math.PI / 2, -Math.PI / 2];

/**
 * The battleships, two in a line on each side of a lane that runs north. No two across it lie abreast: each fires between the other two.
 * And the flagship, half as large again and more, lying across the north of the sound with her bow to the west.
 */
export const LINE: readonly Big[] = [
  { name: "west, first", at: [-190, 0, 900], heading: 0, size: 1, trained: [STARBOARD, STARBOARD, STARBOARD, STARBOARD], up: 0.07, funnels: 2 },
  { name: "east, first", at: [190, 0, 610], heading: 0, size: 1, trained: [PORT, PORT, PORT, PORT], up: 0.07, funnels: 1 },
  { name: "west, second", at: [-190, 0, 320], heading: 0, size: 1, trained: [STARBOARD, STARBOARD, STARBOARD, STARBOARD], up: 0.07, funnels: 1 },
  { name: "east, second", at: [190, 0, 30], heading: 0, size: 1, trained: [PORT, PORT, PORT, PORT], up: 0.07, funnels: 2 },
];
export const FLAGSHIP: Big = { name: "flagship", at: [270, 0, -1230], heading: Math.PI / 2, size: 1.8, trained: [PORT - 0.12, PORT, STARBOARD, STARBOARD - 0.12], up: 0.2, funnels: 1 };

/** The measures of a battleship of size 1 (m), and where along her (from the middle, aft) and how high over her deck her turrets stand. */
const BATTLE = { long: 300, beam: 38, deck: 11, sheer: 4.5, turrets: [[-88, 1.2], [-62, 6.4], [66, 6], [92, 1.2]] } as const;

function battleship(ship: Big): { solids: Solid[]; muzzles: Vec3Tuple[] } {
  const k = ship.size;
  const world = placed(ship);
  /** In her own measures, as if she were of size 1. */
  const to: Place = ([x, y, z]) => world([x * k, y * k, z * k]);
  const { long, beam, deck, sheer, turrets } = BATTLE;
  const solids = hullOf(to, { long, beam, deck, sheer }, 18);
  const muzzles: Vec3Tuple[] = [];
  turrets.forEach(([z, over], i) => {
    const made = turret(to, [0, deck + over, z], 15, ship.trained[i], ship.up, 3, over + 1);
    solids.push(...made.solids);
    muzzles.push(made.muzzle);
  });
  const tier = (x: number, y: number, z: number, w: number, h: number, l: number, colour: Rgb = PAINT.upper, top: readonly [number, number] = [0.97, 0.97]) => solids.push(box(to, [x, y, z], [w, h, l], colour, top));
  const lit = (y: number, z: number, w: number, l: number) => solids.push(box(to, [0, y, z], [w, 0.8, l], PAINT.lamp, [1, 1], 0.5));
  // The house that runs the length of her middle, and the tower over its fore end.
  tier(0, deck, 2, 26, 4.2, 92);
  tier(0, deck + 4.2, -8, 21, 3.8, 62, PAINT.pale);
  tier(0, deck + 8, -30, 17, 4, 24);
  solids.push(round(to([0, deck + 8, -42]), to([0, deck + 16, -42]), 4.6, 4.2, PAINT.hull, 12));
  tier(0, deck + 12, -28, 14, 4, 18, PAINT.pale);
  lit(deck + 15.2, -28, 14.3, 18.3);
  tier(0, deck + 16, -27, 11.5, 5, 14);
  tier(0, deck + 21, -27, 15, 0.9, 16, PAINT.dark);
  tier(0, deck + 21.9, -26, 9.5, 5, 11, PAINT.pale);
  lit(deck + 25.4, -26, 9.8, 11.3);
  tier(0, deck + 26.9, -26, 13, 0.8, 13, PAINT.dark);
  solids.push(round(to([0, deck + 27.5, -26]), to([0, deck + 37, -25]), 3.6, 2.6, PAINT.upper, 10), round(to([0, deck + 37, -25]), to([0, deck + 40, -25]), 4.2, 4, PAINT.pale, 10));
  // The great rangefinder, and the mast with its yards.
  solids.push(round(to([-9, deck + 38.6, -25]), to([9, deck + 38.6, -25]), 1, 1, PAINT.hull, 8), round(to([0, deck + 39.5, -23.5]), to([0, deck + 62, -22.5]), 0.6, 0.28, PAINT.steel, 6));
  for (const [y, half] of [[46, 8], [52, 6], [57, 3.4]]) solids.push(round(to([-half, deck + y, -23.2]), to([half, deck + y, -23.2]), 0.22, 0.22, PAINT.steel, 5));
  for (const side of [-1, 1]) {
    solids.push(round(to([side * 6.6, deck + 8, -17]), to([0, deck + 41, -23.4]), 0.55, 0.45, PAINT.steel, 6));
    // Searchlight stands and directors on the wings of the tower.
    solids.push(round(to([side * 9.6, deck + 12, -19]), to([side * 9.6, deck + 17.5, -19]), 1.3, 1.3, PAINT.upper, 8), round(to([side * 9.6, deck + 18.4, -20.4]), to([side * 9.6, deck + 18.4, -17.6]), 1.5, 1.5, PAINT.pale, 10));
  }
  // Funnels, raked, each with a cap and pipes up its after side.
  for (let n = 0; n < ship.funnels; n++) {
    const z = ship.funnels === 1 ? 6 : -4 + n * 25;
    const [w, l] = ship.funnels === 1 ? [5.6, 1] : [4.2, 1];
    solids.push(round(to([0, deck + 7.5, z]), to([0, deck + 27, z + 4 * l]), w, w * 0.94, PAINT.upper, 14), round(to([0, deck + 27, z + 4]), to([0, deck + 30.5, z + 4.7]), w * 1.02, w * 0.98, PAINT.funnel, 14), round(to([0, deck + 15, z + 1.5]), to([0, deck + 15.9, z + 1.7]), w * 1.2, w * 1.2, PAINT.dark, 14));
    for (const side of [-1, 1]) solids.push(round(to([side * w * 0.55, deck + 8, z + w * 0.9]), to([side * w * 0.55, deck + 29, z + w * 0.9 + 4.4]), 0.5, 0.5, PAINT.steel, 6));
  }
  // The after house with the second control top, and a tripod mainmast.
  tier(0, deck + 4.2, 40, 15, 5, 20);
  tier(0, deck + 9.2, 41, 11, 4.6, 12, PAINT.pale);
  solids.push(round(to([0, deck + 13.5, 42]), to([0, deck + 21, 42]), 3, 2.6, PAINT.upper, 10), round(to([-5.6, deck + 20.2, 42]), to([5.6, deck + 20.2, 42]), 0.8, 0.8, PAINT.hull, 8), round(to([0, deck + 9, 33]), to([0, deck + 47, 34]), 0.65, 0.3, PAINT.steel, 6), round(to([-5.5, deck + 36, 33.8]), to([5.5, deck + 36, 33.8]), 0.22, 0.22, PAINT.steel, 5));
  for (const side of [-1, 1]) {
    solids.push(round(to([side * 5, deck + 4, 27]), to([0, deck + 30, 33.5]), 0.45, 0.35, PAINT.steel, 6));
    // The lesser guns in their own turrets down her side, and light ones in tubs above.
    for (const [z, over] of [[-26, 0.6], [-6, 4.4], [14, 0.6], [32, 4.4]]) solids.push(...turret(to, [side * (over > 1 ? 11.6 : 14.4), deck + over, z], 4.6, side > 0 ? STARBOARD : PORT, 0.35, 2, 1).solids);
    for (const [x, y, z] of [[13.5, 4.4, -18], [13.5, 4.4, 3], [13.4, 4.4, 24], [8.2, 8.2, -1], [7.8, 9.3, 50], [13.6, 0.5, 46], [10.8, 0.5, 58], [8, 1.8, -112], [12.6, 0.5, 112], [12.8, 0.5, -50]]) solids.push(...tub(to, [side * x, deck + y, z], 1.5, side > 0 ? -0.9 : 0.9));
    // Boats under their davits, and a crane aft.
    for (const z of [12, 22]) solids.push(box(to, [side * 9.2, deck + 8.2, z], [2.6, 2, 8.6], PAINT.boat, [0.7, 0.9]));
    solids.push(round(to([side * 8, deck, 128]), to([side * 8, deck + 1.5, 128]), 1, 1, PAINT.dark, 8));
    for (let i = 0; i < 4; i++) solids.push(box(to, [side * 4, deck + 0.3 + (3 - i) * 0.75, -118 - i * 6], [1.1, 1.5, 1.8], PAINT.steel));
  }
  // The catapult on her quarterdeck with its crane, hatches, capstans and the chains of her anchors.
  solids.push(box(to, [-5, deck + 1, 122], [2.2, 1.6, 22], PAINT.steel), round(to([3, deck, 140]), to([3, deck + 9, 140]), 0.8, 0.6, PAINT.steel, 6), round(to([3, deck + 8.6, 140]), to([-5, deck + 14, 130]), 0.4, 0.3, PAINT.steel, 6), box(to, [0, deck + 0.3, 112], [7, 1.3, 7], PAINT.dark), box(to, [0, deck + 2, -108], [5, 1.4, 6], PAINT.dark));
  return { solids, muzzles };
}

/** The destroyers, and how each lies. `light`: one with a big searchlight on a stand between her funnels. */
export const ESCORTS: readonly (Ship & { readonly light?: true })[] = [
  { name: "picket, first", at: [690, 0, 1530], heading: 0.9 },
  { name: "picket, second", at: [930, 0, 1235], heading: -0.35 },
  { name: "picket, third", at: [1265, 0, 930], heading: 0.55 },
  { name: "picket, fourth", at: [1010, 0, 560], heading: 1.25 },
  { name: "picket, fifth", at: [620, 0, 420], heading: 0.2 },
  { name: "screen, first", at: [-1290, 0, 240], heading: -0.1 },
  { name: "screen, second", at: [-790, 0, 1290], heading: 0.15 },
  { name: "light, first", at: [-330, 0, -690], heading: 1.1, light: true },
  { name: "light, second", at: [-640, 0, -960], heading: 1.9, light: true },
  { name: "light, third", at: [-245, 0, -1010], heading: 0.5, light: true },
  { name: "rear", at: [960, 0, -560], heading: -0.5 },
];
const SMALL: Hull = { long: 150, beam: 16.5, deck: 6.6, sheer: 4 };
/** Where over her own keel such a ship has her searchlight. */
const LAMP: Vec3Tuple = [0, 24.5, 20];

function destroyer(ship: Ship & { light?: true }): Solid[] {
  const to = placed(ship);
  const { deck } = SMALL;
  const solids = hullOf(to, SMALL, 12, PAINT.hull, PAINT.steel);
  const add = (...more: Solid[]) => solids.push(...more);
  for (const [z, over, turn] of [[-46, 2.4, 0.5], [-35, 5.2, 0.5], [38, 4.4, 2.7], [52, 0.6, 2.7]]) add(...turret(to, [0, deck + over, z], 6, turn, 0.3, 1, over + 0.5).solids);
  add(box(to, [0, deck, -18], [11.5, 4, 26], PAINT.upper), box(to, [0, deck + 4, -21], [9.5, 3.6, 15], PAINT.pale), box(to, [0, deck + 7.6, -22], [8, 3.4, 9.5], PAINT.upper), box(to, [0, deck + 9.6, -22], [8.2, 0.7, 9.7], PAINT.lamp, [1, 1], 0.5), box(to, [0, deck + 11, -21.5], [9.5, 0.6, 9], PAINT.dark));
  add(round(to([0, deck + 11.4, -21]), to([0, deck + 14, -21]), 1.7, 1.5, PAINT.pale, 8), round(to([0, deck + 7, -14]), to([0, deck + 31, -13]), 0.42, 0.2, PAINT.steel, 6), round(to([-4.4, deck + 23, -13.3]), to([4.4, deck + 23, -13.3]), 0.17, 0.17, PAINT.steel, 5));
  for (const side of [-1, 1]) add(round(to([side * 3.2, deck + 4, -9]), to([0, deck + 22, -13.3]), 0.3, 0.24, PAINT.steel, 5), ...tub(to, [side * 5, deck + 4, 2], 1.1, side * -0.9), ...tub(to, [side * 5.4, deck + 0.4, 29], 1.1, side * -1), box(to, [side * 5.6, deck + 1.4, -2], [1.8, 1.6, 7], PAINT.boat, [0.7, 0.9]), box(to, [side * 3.4, deck + 0.3, 68], [1.5, 1.8, 9], PAINT.dark));
  for (const z of [-3, 15]) add(round(to([0, deck, z]), to([0, deck + 14.5, z + 2.4]), 2.5, 2.3, PAINT.upper, 12), round(to([0, deck + 14.5, z + 2.4]), to([0, deck + 16.8, z + 2.8]), 2.4, 2.3, PAINT.funnel, 12));
  // Torpedo tubes, trained out over the side.
  for (const z of [7, 27]) for (let i = -1; i <= 1; i++) add(round(to([-5 + i * 0.3, deck + 2 + Math.abs(i) * 0.1, z + i * 1.1]), to([5 + i * 0.3, deck + 2 + Math.abs(i) * 0.1, z + i * 1.1]), 0.5, 0.5, PAINT.steel, 6));
  add(box(to, [0, deck, 38], [8, 4, 14], PAINT.upper));
  if (ship.light) add(round(to([LAMP[0], deck, LAMP[2] + 2]), to([LAMP[0], LAMP[1] - 1.8, LAMP[2] + 2]), 1.1, 0.8, PAINT.steel, 6), round(to([LAMP[0], LAMP[1] - 2.1, LAMP[2] + 2]), to([LAMP[0], LAMP[1] - 1.7, LAMP[2] + 2]), 2.8, 2.8, PAINT.dark, 10), round(to([LAMP[0], LAMP[1], LAMP[2] + 3]), to([LAMP[0], LAMP[1], LAMP[2] + 1]), 1.5, 1.7, PAINT.lamp, 10, 1));
  return solids;
}
/** Where the searchlights are, each on its ship. */
export const LAMPS: readonly Vec3Tuple[] = ESCORTS.filter(({ light }) => light).map((ship) => placed(ship)(LAMP));

/** The carrier: her hangar runs from one end of her to the other under her flight deck. Floor, roof and half the width of it (m), and the height of the flight deck. */
export const CARRIER = { name: "carrier", at: [-1060, 0, 640], heading: 0, long: 480, floor: 10, roof: 38, half: 25, flight: 41.5 } as const;

/** An aircraft standing, nose the way it heads: folded for the hangar, or spread. */
function parked(to: Place, at: Vec3Tuple, heading: number, folded: boolean): Solid[] {
  const frame = placed({ at, heading, pitch: 0.12 });
  const own: Place = (p) => to(frame(p));
  const wing = (side: number): Solid => {
    if (folded) return between(corners(own, [side * 1.6, 1.6, -1.6], [side * 2, 1.6, -1.6], [side * 2, 1.6, 1], [side * 1.6, 1.6, 1]), corners(own, [side * 1.9, 5.4, -0.9], [side * 2.15, 5.4, -0.9], [side * 2.15, 5.4, 0.9], [side * 1.9, 5.4, 0.9]), PAINT.plane);
    return between(corners(own, [side * 0.5, 1.5, -1.9], [side * 7, 2, -1.2], [side * 7, 2, 0.5], [side * 0.5, 1.5, 1.2]), corners(own, [side * 0.5, 1.9, -1.9], [side * 7, 2.2, -1.2], [side * 7, 2.2, 0.5], [side * 0.5, 1.8, 1.2]), PAINT.plane);
  };
  return [
    round(own([0, 2, -4.6]), own([0, 2.1, -1]), 1.15, 1.2, PAINT.plane, 8), round(own([0, 2.1, -1]), own([0, 2, 6]), 1.2, 0.35, PAINT.plane, 8), round(own([0, 2, -5.3]), own([0, 2, -4.6]), 0.3, 1.05, PAINT.dark, 8),
    wing(-1), wing(1), box(own, [0, 2.9, 0.2], [1.1, 0.9, 2.6], PAINT.glass, [0.6, 0.6]), box(own, [0, 2, 5.2], [4.6, 0.22, 1.5], PAINT.plane), box(own, [0, 2, 5.3], [0.24, 2.3, 1.7], PAINT.plane, [1, 0.6]),
    ...[-1, 1].map((side) => round(own([side * 1.3, 1.5, -1.4]), own([side * 1.5, -0.4, -1.8]), 0.22, 0.34, PAINT.dark, 5)),
  ];
}

function carrier(): Solid[] {
  const to = placed(CARRIER);
  const { long, floor, roof, half, flight } = CARRIER;
  const solids = hullOf(to, { long, beam: 60, deck: floor - 0.4, sheer: 0 }, 16, PAINT.hull, PAINT.steel);
  const end = long / 2 - 34;
  const add = (...more: Solid[]) => solids.push(...more);
  // Her sides: stretches of wall with openings between, each opening over a sill and under a beam.
  const [solid, gap] = [30, 15];
  for (const side of [-1, 1]) {
    for (let z = -end; z < end - 1; z += solid + gap) {
      add(box(to, [side * (half + 2), floor, z + solid / 2], [4, roof - floor, solid], PAINT.scorched));
      if (z + solid + gap < end) add(box(to, [side * (half + 2), floor, z + solid + gap / 2], [3.4, 5.5, gap + 0.4], PAINT.scorched), box(to, [side * (half + 2), roof - 7, z + solid + gap / 2], [3.4, 7, gap + 0.4], PAINT.scorched));
      // The frames inside.
      for (const at of [4, 15, 26]) add(box(to, [side * (half - 0.3), floor, z + at], [1, roof - floor, 1.2], PAINT.inside));
    }
    // Galleries under the edge of the flight deck, with guns in tubs.
    for (let z = -170; z <= 190; z += 40) {
      if (side > 0 && z > -40 && z < 90) continue;
      add(box(to, [side * 32.5, flight - 6, z], [7, 1, 26], PAINT.steel), ...tub(to, [side * 33.5, flight - 5, z - 6], 1.9, side > 0 ? -1.2 : 1.2), ...tub(to, [side * 33.5, flight - 5, z + 6], 1.9, side > 0 ? -1.2 : 1.2));
    }
    for (const z of [-long / 2 + 9, -long / 2 + 24, long / 2 - 9, long / 2 - 24]) add(round(to([side * 15, floor - 1, z * 0.97]), to([side * 22, roof + 0.2, z]), 0.9, 0.9, PAINT.steel, 8));
  }
  // The flight deck, rounded down at both ends, with a broken line along it and its lifts.
  const ends = [-long / 2 + 12, long / 2 - 12];
  for (let i = 0; i < 6; i++) add(box(to, [0, roof, ends[0] + ((i + 0.5) / 6) * (ends[1] - ends[0])], [62, flight - roof, (ends[1] - ends[0]) / 6], PAINT.flight));
  for (const side of [-1, 1]) {
    const [near, far] = [side * (long / 2 - 12), side * (long / 2 + 2)];
    add(between(corners(to, [-31, roof, near], [31, roof, near], [26, roof - 2.5, far], [-26, roof - 2.5, far]), corners(to, [-31, flight, near], [31, flight, near], [26, flight - 2.2, far], [-26, flight - 2.2, far]), PAINT.flight));
  }
  for (let z = -216; z <= 216; z += 18) add(box(to, [0, flight - 0.1, z], [0.9, 0.22, 10], PAINT.stripe));
  for (const x of [-22, 20]) add(box(to, [x, flight - 0.1, 0], [0.5, 0.2, 430], PAINT.stripe));
  for (const z of [-150, 20, 160]) add(box(to, [0, flight - 0.1, z], [17, 0.18, 17], PAINT.steel));
  // Lamps under the roof of the hangar, and beams across it.
  for (let z = -end + 8; z < end; z += 22.5) add(box(to, [0, roof - 1.6, z], [half * 2, 1.7, 1.2], PAINT.inside), ...[-12, 0, 12].map((x) => box(to, [x, roof - 2, z + 11], [3.4, 0.5, 1], PAINT.lamp, [1, 1], 1)));
  add(box(to, [0, floor - 0.3, 0], [half * 2, 0.4, end * 2], PAINT.steel));
  for (let n = 0; n < 9; n++) for (const side of [-1, 1]) if ((n * 7 + side) % 5) add(...parked(to, [side * 19.4, floor + 0.6, -end + 24 + n * 42], side * 1.25, true));
  // The island on her starboard edge: bridges, a funnel, a mast.
  const x = 33;
  add(box(to, [x, flight - 9, 24], [13, 9, 78], PAINT.hull), box(to, [x, flight, 20], [11, 7, 58], PAINT.upper), box(to, [x, flight + 7, 6], [10, 5, 26], PAINT.pale), box(to, [x, flight + 10, 6], [10.3, 0.9, 26.3], PAINT.lamp, [1, 1], 0.5), box(to, [x, flight + 12, 5], [12.5, 0.8, 24], PAINT.dark), box(to, [x, flight + 12.8, 4], [8.5, 5, 15], PAINT.upper), box(to, [x, flight + 17.8, 4], [11, 0.8, 15], PAINT.dark));
  add(round(to([x, flight + 18, 3]), to([x, flight + 27, 3]), 2.6, 2, PAINT.pale, 8), round(to([x, flight + 24, 6]), to([x, flight + 48, 7]), 0.6, 0.3, PAINT.steel, 6), round(to([x - 7, flight + 34, 6.5]), to([x + 7, flight + 34, 6.5]), 0.24, 0.24, PAINT.steel, 5), box(to, [x, flight + 40, 7.5], [8, 3.4, 0.6], PAINT.steel));
  add(box(to, [x, flight + 7, 36], [10, 15, 24], PAINT.upper, [0.9, 0.9]), box(to, [x + 0.5, flight + 22, 37], [8, 4, 19], PAINT.funnel, [1, 1]));
  for (const z of [-22, 56]) add(...turret(to, [x, flight + 1, z], 7, z < 0 ? -0.7 : Math.PI + 0.7, 0.4, 2, 3).solids);
  // Aircraft ranged along her starboard side aft and her port bow, clear of the way down the middle.
  for (let n = 0; n < 6; n++) add(...parked(to, [22, flight + 0.5, 92 + n * 20], 0.5, false));
  for (let n = 0; n < 4; n++) add(...parked(to, [-22, flight + 0.5, -212 + n * 20], -0.5, false));
  return solids;
}

/** The wreck: a great ship down by the stern on the reef, over on her side and burning, with a hole through her from one side to the other. Where the way through it is, and its heading. */
export const WRECK = { name: "wreck", at: [-640, -5, -430], heading: 0.95, pitch: 0.075, roll: 0.2, size: [400, 56, 45], hole: 38 } as const;

function wreck(): Solid[] {
  const to = placed(WRECK);
  const [long, beam, deep] = WRECK.size;
  const solids: Solid[] = [];
  const add = (...more: Solid[]) => solids.push(...more);
  const half = (t: number) => (beam / 2) * fullness(t);
  const pieces = 22;
  const slab = (a: number, b: number, low: number, high: number, narrow: number, colour: Rgb) => {
    const ring = (y: number, wide: number): Vec3Tuple[] => [[-half(a) * wide, y, (a - 0.5) * long], [-half(b) * wide, y, (b - 0.5) * long], [half(b) * wide, y, (b - 0.5) * long], [half(a) * wide, y, (a - 0.5) * long]];
    return between(ring(low, narrow).map(to), ring(high, 1).map(to), colour);
  };
  const [from, until] = [0.5 - WRECK.hole / long, 0.5 + WRECK.hole / long];
  for (let i = 0; i < pieces; i++) {
    const [a, b] = [(i / pieces) ** 1.25, ((i + 1) / pieces) ** 1.25];
    const ends = [[a, Math.min(b, from)], [Math.max(a, until), b]].filter(([p, q]) => q - p > 0.001);
    for (const [p, q] of ends) add(slab(p, q, 0, deep * 0.3, 0.72, PAINT.rust), slab(p, q, deep * 0.3, deep, 0.94, PAINT.wreck));
  }
  // Over the hole what is left of her deck, and her keel under the water.
  add(slab(from, until, 0, 4.5, 0.72, PAINT.rust), slab(from, until, deep - 4.5, deep, 1, PAINT.burnt));
  // Torn plates and frames round the hole, at its ends and out of its roof.
  for (const end of [-1, 1]) for (let i = 0; i < 7; i++) {
    const x = (i / 6 - 0.5) * beam * 0.93;
    const high = [25, 33, 20, 29, 24, 35, 27][i];
    const out = [6, 3.5, 7, 4, 5.5, 3, 6.5][i];
    add(box(to, [x, 3, end * (WRECK.hole - out / 2 + 0.3)], [1.6, high, out], PAINT.rust, [0.8, 0.45]));
  }
  for (let i = 0; i < 6; i++) add(box(to, [(i / 5 - 0.5) * beam * 0.9, deep - 6.2, -26 + ((i * 23) % 52)], [5, 2, 3.5], PAINT.burnt, [1, 1]));
  // Her upper works, burnt out: a tower leaning forward, a funnel fallen on its side, turrets thrown off their mountings.
  add(box(to, [0, deep, -72], [30, 8, 60], PAINT.burnt), box(to, [1, deep + 8, -78], [22, 8, 30], PAINT.dark, [0.94, 0.9]), box(to, [2, deep + 16, -82], [16, 9, 20], PAINT.burnt, [0.9, 0.86]), round(to([2, deep + 25, -84]), to([6, deep + 44, -94]), 5, 3.2, PAINT.dark, 9), round(to([5, deep + 42, -92]), to([11, deep + 62, -104]), 0.9, 0.5, PAINT.steel, 6), round(to([-10, deep + 40, -92]), to([20, deep + 43, -94]), 1, 0.9, PAINT.dark, 7));
  add(round(to([-2, deep, 66]), to([-4, deep + 17, 68]), 8.5, 8, PAINT.burnt, 12), round(to([6, deep + 7, 84]), to([24, deep + 5, 118]), 7.4, 7, PAINT.funnel, 12), box(to, [0, deep, 72], [28, 5, 44], PAINT.burnt));
  for (const [z, turn, up, lean] of [[-128, 0.9, -0.12, 0.05], [136, 2.2, -0.2, -0.1]]) {
    const frame = placed({ at: [0, deep + 2, z], roll: lean });
    add(...turret((p) => to(frame(p)), [0, 0, 0], 24, turn, up, 3, 4).solids);
  }
  add(round(to([0, deep, 30]), to([-16, deep + 36, 22]), 1, 0.5, PAINT.steel, 6), box(to, [-9, deep, -24], [9, 5, 14], PAINT.burnt, [0.7, 0.8]), box(to, [8, deep, 18], [10, 4, 12], PAINT.rust, [0.8, 0.6]));
  return solids;
}

/** The balloons: where each cable's foot is on the water, and how high its balloon hangs (m). */
export const BALLOONS: readonly Vec3Tuple[] = [
  [560, 170, 1420], [840, 200, 1400], [1010, 165, 1330], [1130, 190, 1090], [1040, 175, 860], [1210, 205, 720], [830, 180, 640], [700, 195, 560],
  [-900, 210, 180], [-1240, 190, 420], [-1210, 215, 990], [-880, 185, 1040],
  [20, 225, -1060], [470, 215, -1010], [600, 205, -1380], [-90, 235, -1420],
];
/** How thick a cable is (m), and how far apart the lamps on it are. */
export const CABLE = { radius: 0.32, lamps: 24 } as const;

function balloon([x, y, z]: Vec3Tuple, n: number): Solid[] {
  const barge = placed({ at: [x, 0, z], heading: 0.6 + n * 1.1 });
  const body = placed({ at: [x, y, z], heading: 1.9 + 0.1 * Math.sin(n * 2.3), pitch: 0.09 });
  const solids = [box(barge, [0, -3, 0], [9, 5.4, 22], PAINT.hull, [0.94, 0.94]), box(barge, [0, 2.3, 6], [4.5, 3, 5], PAINT.upper), round(barge([0, 2.2, 0]), barge([0, 4, 0]), 1.6, 1.4, PAINT.dark, 8)];
  // The cable in short lengths, each felt by itself, with a red lamp at every join.
  const top = y - 8;
  const lengths = Math.round(top / CABLE.lamps);
  for (let i = 0; i < lengths; i++) {
    const [a, b] = [(i / lengths) * top + 3, ((i + 1) / lengths) * top + (i === lengths - 1 ? 4 : 3)];
    solids.push(round([x, a, z], [x, b, z], CABLE.radius, CABLE.radius, PAINT.cable, 5));
    if (i > 0) solids.push(round([x, a - 0.9, z], [x, a + 0.9, z], 0.85, 0.85, PAINT.red, 6, 1));
  }
  const along = [[-19, 1.2], [-15, 4.6], [-8, 7], [1, 7.4], [10, 5.8], [18, 2.6], [20.5, 0.6]];
  for (let i = 1; i < along.length; i++) solids.push(round(body([0, 0, along[i - 1][0]]), body([0, 0, along[i][0]]), along[i - 1][1], along[i][1], PAINT.balloon, 12));
  for (const turn of [Math.PI, 0.9, -0.9]) {
    const fin = (out: number, z0: number, z1: number, thick: number): Vec3Tuple[] => [[-thick, out, z0], [thick, out, z0], [thick, out, z1], [-thick, out, z1]].map(([px, py, pz]) => body([px * Math.cos(turn) + py * Math.sin(turn), py * Math.cos(turn) - px * Math.sin(turn), pz]));
    solids.push(between(fin(1.5, 8, 20, 1.1), fin(11, 14, 23, 0.8), PAINT.balloon));
  }
  return solids;
}

const big = [...LINE, FLAGSHIP].map((ship) => ({ ship, ...battleship(ship) }));
/** Where the muzzles of each of her four turrets are, for every ship of the line, and the flagship's last: the middle barrel's. */
export const MUZZLES: readonly (readonly Vec3Tuple[])[] = big.map(({ muzzles }) => muzzles);

/** Everything afloat, in the order it is told above. */
export const FLEET: readonly Group[] = [
  ...big.flatMap(({ ship, solids }) => inStretches(ship.name, solids, 42 * ship.size)),
  ...ESCORTS.flatMap((ship) => inStretches(ship.name, destroyer(ship), 50)),
  ...inStretches(CARRIER.name, carrier(), 45),
  ...inStretches(WRECK.name, wreck(), 60),
  ...BALLOONS.flatMap((at, n) => {
    const solids = balloon(at, n);
    return [group("balloon", solids.slice(-9)), group("cable", solids.slice(0, -9))];
  }),
];
