/**
 * The dragon's head, modelled from lofted shapes in the head's own frame: x
 * to its right, y up, z toward the back, with the point the flight model flies
 * at the origin, just above the hinge of the jaw. A long snout with a big
 * round nose, an open mouth with fangs, bulging golden eyes under heavy brows,
 * deer's antlers swept back, and cow's ears. The mane, the whiskers and the
 * beard are hair that moves, so they are strands (see the specs at the end).
 */
import type * as THREE from "three/webgpu";
import { cone, ellipseRing, ellipsoid, loft, MeshBuilder, mixRgb, rgb, tube, type Rgb, type Vec } from "./shapes";
import type { StrandSpec } from "./strands";

// ----- Colours ----------------------------------------------------------------

export const RED = rgb(0xa51c21);
const RED_DEEP = rgb(0x6a0d14);
const ORANGE = rgb(0xd65a2c);
export const GOLD = rgb(0xe8b04a);
const GOLD_LIGHT = rgb(0xf6da8c);
const HORN = rgb(0xf0e3c2);
const HORN_TIP = rgb(0xb9a47a);
const TOOTH = rgb(0xfbf6e8);
const MOUTH = rgb(0x4e0a12);
const TONGUE = rgb(0xb8344a);
const DARK = rgb(0x120a0a);

/** Where the lower jaw hinges, in the head's frame, and how wide it opens at rest (radians). */
export const JAW_HINGE: Vec = [0, -0.24, 0.12];
export const JAW_OPEN = 0.24;

// ----- The skull and snout --------------------------------------------------------------

/** [z, half width, top, bottom] of the upper head, from the back of the skull to the tip of the nose. */
const SKULL: readonly (readonly [z: number, halfWidth: number, top: number, bottom: number])[] = [
  [0.72, 0.4, 0.46, -0.3],
  [0.46, 0.58, 0.66, -0.36],
  [0.12, 0.69, 0.76, -0.38],
  [-0.24, 0.67, 0.74, -0.36],
  [-0.62, 0.55, 0.6, -0.3],
  [-1.02, 0.43, 0.45, -0.24],
  [-1.46, 0.37, 0.37, -0.21],
  [-1.88, 0.36, 0.37, -0.19],
  [-2.2, 0.4, 0.43, -0.18],
  [-2.46, 0.42, 0.47, -0.17],
  [-2.66, 0.36, 0.41, -0.15],
  [-2.8, 0.22, 0.27, -0.12],
  [-2.86, 0.08, 0.14, -0.08],
];

/** [z, half width, top, bottom] of the lower jaw, closed, from the hinge to the chin. */
const JAW: readonly (readonly [z: number, halfWidth: number, top: number, bottom: number])[] = [
  [0.16, 0.48, -0.22, -0.52],
  [-0.3, 0.44, -0.22, -0.52],
  [-0.86, 0.36, -0.2, -0.45],
  [-1.42, 0.31, -0.19, -0.39],
  [-1.96, 0.29, -0.18, -0.36],
  [-2.3, 0.25, -0.17, -0.33],
  [-2.48, 0.15, -0.17, -0.27],
  [-2.55, 0.05, -0.18, -0.22],
];

const SIDES = 30;

/** Colour of the upper head at a point: red above, warming to gold at the lips, dark inside the mouth. */
function skullColour(point: Vec, ring: number, around: number): Rgb {
  // `around` runs from 0 at the top to SIDES / 2 underneath.
  const fromTop = around < 0 ? (ring === 0 ? 0.5 : 0) : Math.min(around, SIDES - around) / (SIDES / 2);
  if (fromTop > 0.86) return MOUTH;
  const lip = Math.max(0, (fromTop - 0.62) / 0.24);
  const brow = Math.max(0, 1 - Math.abs(point[2] + 0.4) / 0.5) * Math.max(0, 1 - fromTop * 2.5);
  let colour = mixRgb(RED, RED_DEEP, Math.max(0, 0.45 - fromTop) * 1.2);
  colour = mixRgb(colour, ORANGE, brow * 0.35);
  colour = mixRgb(colour, GOLD, Math.min(1, lip * 1.3));
  // The nose is warmer.
  colour = mixRgb(colour, ORANGE, Math.max(0, (-point[2] - 2.1) / 0.6) * (1 - lip) * 0.5);
  return colour;
}

/** Colour of the lower jaw: the mouth's floor dark, the sides red, the throat gold like the belly. */
function jawColour(around: number): Rgb {
  const fromTop = around < 0 ? 0.5 : Math.min(around, SIDES - around) / (SIDES / 2);
  if (fromTop < 0.16) return around < 0 ? MOUTH : TONGUE;
  if (fromTop < 0.3) return MOUTH;
  const gold = Math.max(0, (fromTop - 0.55) / 0.3);
  return mixRgb(mixRgb(GOLD, RED, 0.35), GOLD_LIGHT, gold);
}

/** The upper head: skull, snout, nose, teeth, eyes' sockets, antlers and ears. */
function buildSkull(builder: MeshBuilder): void {
  const rings = SKULL.map(([z, halfWidth, top, bottom]) => {
    const middle = (top + bottom) / 2;
    return ellipseRing([0, middle, z], [0, 0, -1], [0, 1, 0], halfWidth, top - middle, middle - bottom, SIDES, 0.35);
  });
  loft(builder, rings, (ring, around, point) => skullColour(point, ring, around));

  // A raised ridge from the nose up the bridge of the snout to the forehead.
  tube(
    builder,
    [
      [0, 0.44, -2.5],
      [0, 0.4, -2.0],
      [0, 0.42, -1.4],
      [0, 0.56, -0.9],
      [0, 0.76, -0.4],
    ],
    (t) => 0.09 - 0.03 * t,
    (t) => mixRgb(ORANGE, GOLD, t),
    { segments: 16, sides: 8, flatten: 0.6, side: [0, 1, 0] },
  );
  // The pearl-like lump on the forehead.
  ellipsoid(builder, [0, 0.8, -0.32], [0.16, 0.09, 0.22], () => GOLD, { rings: 8, sides: 12 });

  // The nose: two lobes set into the end of the snout, with flared nostrils at the front.
  for (const side of [-1, 1]) {
    ellipsoid(builder, [side * 0.19, 0.38, -2.46], [0.15, 0.12, 0.2], (point) => mixRgb(ORANGE, RED, (0.48 - point[1]) * 2.4), {
      forward: [side * 0.25, 0.1, -1],
      rings: 9,
      sides: 14,
    });
    ellipsoid(builder, [side * 0.2, 0.34, -2.62], [0.07, 0.045, 0.05], () => DARK, { forward: [side * 0.35, 0, -1], rings: 6, sides: 10 });
  }

  // Teeth along the upper lip, with two long fangs at the front.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const z = -0.55 - i * 0.3;
      const station = SKULL.findIndex(([at]) => at < z);
      const halfWidth = SKULL[Math.max(0, station)][1];
      const x = side * halfWidth * 0.78;
      cone(builder, [x, -0.16, z], [x * 0.97, -0.3, z - 0.02], 0.045, () => TOOTH);
    }
    cone(builder, [side * 0.24, -0.15, -2.42], [side * 0.23, -0.5, -2.36], 0.075, (t) => mixRgb(TOOTH, rgb(0xe8dcc0), t), [0, -0.02, 0.06]);
  }

  // Brows: heavy ridges over the eyes, sweeping back toward the antlers.
  for (const side of [-1, 1]) {
    tube(
      builder,
      [
        [side * 0.3, 0.58, -0.92],
        [side * 0.5, 0.64, -0.72],
        [side * 0.64, 0.62, -0.46],
        [side * 0.66, 0.6, -0.18],
        [side * 0.58, 0.66, 0.1],
      ],
      (t) => 0.12 * (1 - 0.45 * t),
      (t) => mixRgb(GOLD, ORANGE, t * 0.8),
      { segments: 14, sides: 10, flatten: 0.7, side: [0, 1, 0] },
    );
    // The lower lid.
    tube(
      builder,
      [
        [side * 0.48, 0.3, -0.72],
        [side * 0.62, 0.27, -0.52],
        [side * 0.66, 0.31, -0.32],
      ],
      () => 0.045,
      () => GOLD,
      { segments: 8, sides: 6 },
    );
  }

  // Antlers: a main beam swept back and up, with three tines.
  for (const side of [-1, 1]) {
    const beam: Vec[] = [
      [side * 0.3, 0.7, -0.04],
      [side * 0.4, 1.12, 0.24],
      [side * 0.56, 1.48, 0.74],
      [side * 0.64, 1.7, 1.32],
      [side * 0.62, 1.84, 1.9],
    ];
    tube(builder, beam, (t) => 0.105 * (1 - 0.68 * t), (t) => mixRgb(HORN, HORN_TIP, Math.pow(t, 2)), { segments: 22, sides: 9 });
    const at = (t: number): Vec => {
      // Close enough to the curve for a tine's root, which sinks into the beam.
      const scaled = t * (beam.length - 1);
      const i = Math.min(beam.length - 2, Math.floor(scaled));
      const u = scaled - i;
      return [beam[i][0] + (beam[i + 1][0] - beam[i][0]) * u, beam[i][1] + (beam[i + 1][1] - beam[i][1]) * u, beam[i][2] + (beam[i + 1][2] - beam[i][2]) * u];
    };
    const tine = (from: number, ...steps: Vec[]) => {
      const root = at(from);
      const points: Vec[] = [root];
      let previous = root;
      for (const step of steps) {
        previous = [previous[0] + side * step[0], previous[1] + step[1], previous[2] + step[2]];
        points.push(previous);
      }
      tube(builder, points, (t) => 0.06 * (1 - 0.78 * t) * (1 - from * 0.35), (t) => mixRgb(HORN, HORN_TIP, t), { segments: 10, sides: 7 });
    };
    tine(0.22, [0.1, 0.22, -0.22], [0.12, 0.2, -0.2]);
    tine(0.5, [0.06, 0.3, -0.04], [0.04, 0.3, 0.06]);
    tine(0.76, [0.1, 0.22, 0.08], [0.1, 0.2, 0.16]);
  }

  // Ears, like a cow's, under the antlers.
  for (const side of [-1, 1]) {
    tube(
      builder,
      [
        [side * 0.6, 0.48, 0.18],
        [side * 0.86, 0.54, 0.42],
        [side * 1.04, 0.5, 0.72],
      ],
      (t) => 0.15 * Math.pow(1 - t, 0.7) * (0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, t * 1.6))),
      (t) => mixRgb(RED, ORANGE, t),
      { segments: 10, sides: 10, flatten: 0.32, side: [0, 1, 0.3] },
    );
  }

  // Small spines on the crown, leading into the ridge along the back.
  for (const [z, height] of [
    [0.0, 0.22],
    [0.3, 0.3],
    [0.6, 0.26],
  ] as const) {
    tube(
      builder,
      [
        [0, 0.7, z - 0.1],
        [0, 0.72 + height * 0.55, z + 0.05],
        [0, 0.7 + height, z + 0.2],
      ],
      (t) => 0.07 * (1 - t),
      (t) => mixRgb(GOLD, rgb(0xd8502a), t),
      { segments: 6, sides: 6, flatten: 0.4, side: [1, 0, 0] },
    );
  }
}

/** The lower jaw, built closed: it is opened by turning its mesh about JAW_HINGE. Coordinates are measured from the hinge. */
function buildJaw(builder: MeshBuilder): void {
  const [hx, hy, hz] = JAW_HINGE;
  const rings = JAW.map(([z, halfWidth, top, bottom]) => {
    const middle = (top + bottom) / 2;
    return ellipseRing([-hx, middle - hy, z - hz], [0, 0, -1], [0, 1, 0], halfWidth, top - middle, middle - bottom, SIDES, 0.3);
  });
  loft(builder, rings, (_ring, around) => jawColour(around));

  // A tongue, curled a little at the tip.
  tube(
    builder,
    [
      [0, -0.2 - hy, -0.4 - hz],
      [0, -0.17 - hy, -1.2 - hz],
      [0, -0.15 - hy, -1.9 - hz],
      [0, -0.06 - hy, -2.25 - hz],
    ],
    (t) => 0.13 * (1 - 0.6 * t),
    () => TONGUE,
    { segments: 12, sides: 8, flatten: 0.35, side: [0, 1, 0] },
  );

  // Lower teeth, and two fangs near the front.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const z = -0.7 - i * 0.3;
      const station = JAW.findIndex(([at]) => at < z);
      const halfWidth = JAW[Math.max(0, station)][1];
      const x = side * halfWidth * 0.76;
      cone(builder, [x - hx, -0.21 - hy, z - hz], [x * 0.97 - hx, -0.07 - hy, z - hz - 0.02], 0.04, () => TOOTH);
    }
    cone(builder, [side * 0.18 - hx, -0.2 - hy, -2.2 - hz], [side * 0.17 - hx, 0.06 - hy, -2.26 - hz], 0.06, () => TOOTH, [0, 0, 0.04]);
  }
}

/** The eyes: golden balls under the brows. Built separately because they glow. */
/**
 * The right eye, in the head's own coordinates (the left one is its mirror
 * image): its centre, its radii, and the way it looks, out and a little
 * forward. The iris and the slit of the pupil are drawn on it by its material
 * (createEyeMaterial in sim/flight/dragon/materials.ts), centred on that line.
 */
export const EYE = {
  centre: [0.53, 0.43, -0.5] as Vec,
  radii: [0.17, 0.17, 0.19] as Vec,
  gaze: [0.82, 0.12, -0.56] as Vec,
};

function buildEyes(builder: MeshBuilder): void {
  for (const side of [-1, 1]) {
    const [x, y, z] = EYE.centre;
    ellipsoid(builder, [side * x, y, z], EYE.radii, () => [1, 1, 1], { rings: 20, sides: 28 });
  }
}

export interface HeadGeometry {
  skin: THREE.BufferGeometry;
  jaw: THREE.BufferGeometry;
  eyes: THREE.BufferGeometry;
}

export function buildHead(): HeadGeometry {
  const skin = new MeshBuilder();
  buildSkull(skin);
  const jaw = new MeshBuilder();
  buildJaw(jaw);
  const eyes = new MeshBuilder();
  buildEyes(eyes);
  return { skin: skin.build(), jaw: jaw.build(), eyes: eyes.build() };
}

// ----- Hair on the head ----------------------------------------------------------------------

const MANE_ROOT = rgb(0xf3b640);
const MANE_MIDDLE = rgb(0xeb7a2a);
const MANE_TIP = rgb(0xc8301d);
const WHISKER_ROOT = rgb(0xf0c45a);
const WHISKER_TIP = rgb(0xfff0c8);

/** Frames the head's hair hangs from: the head itself, and the lower jaw. */
export const HEAD_FRAME = 0;
export const JAW_FRAME = 1;

/**
 * A lock of hair shaped like a flame: from `root` it runs along `direction` for
 * `length` metres in a gentle S, and its tip flicks out by `curl` (all in the
 * frame's coordinates).
 */
function flame(anchor: number, root: Vec, direction: Vec, length: number, curl: Vec, radius: number, phase: number, extra: Partial<StrandSpec> = {}): StrandSpec {
  const size = Math.hypot(direction[0], direction[1], direction[2]) || 1;
  const d: Vec = [direction[0] / size, direction[1] / size, direction[2] / size];
  const point = (t: number, bend: number): Vec => [
    root[0] + d[0] * length * t + curl[0] * bend,
    root[1] + d[1] * length * t + curl[1] * bend,
    root[2] + d[2] * length * t + curl[2] * bend,
  ];
  return {
    anchor,
    points: [root, point(0.3, 0.22), point(0.62, -0.08), point(0.86, 0.45), point(1, 1)],
    radius,
    flatten: 0.42,
    colours: [MANE_ROOT, MANE_MIDDLE, MANE_TIP],
    sway: 0.12 + length * 0.05,
    swayRate: 3.1 + (phase % 1.3),
    phase,
    stream: 0.25 * length,
    ...extra,
  };
}

/** The mane, whiskers, brows, cheek tufts and beard. */
export function headStrands(): StrandSpec[] {
  const strands: StrandSpec[] = [];

  // The mane: four layers of locks rooted in arcs over the back of the head and down its sides, lying back
  // along the neck and lifting at the tips like flames, longest over the top and shorter down the sides. They
  // spread outward only a little, so from behind the mane reads as hair streaming back, not a ring of spikes.
  const layers = [
    { count: 17, spread: 2.0, z: 0.28, reach: 0.62, length: 2.7, radius: 0.12, out: 0.13 },
    { count: 15, spread: 1.8, z: 0.55, reach: 0.57, length: 2.3, radius: 0.115, out: 0.1 },
    { count: 11, spread: 1.4, z: 0.82, reach: 0.52, length: 2.0, radius: 0.105, out: 0.08 },
    { count: 7, spread: 0.9, z: 1.08, reach: 0.48, length: 1.7, radius: 0.1, out: 0.05 },
  ];
  layers.forEach((layer, l) => {
    for (let i = 0; i < layer.count; i++) {
      // Alternate layers sit half a lock apart, so each layer fills the gaps in the one in front.
      const share = l % 2 === 1 ? (i + 0.5) / layer.count : i / (layer.count - 1);
      const angle = -layer.spread + 2 * layer.spread * share;
      const outX = Math.sin(angle);
      const outY = Math.cos(angle);
      const root: Vec = [outX * layer.reach, 0.14 + outY * layer.reach, layer.z];
      const direction: Vec = [outX * layer.out, outY * layer.out * 0.6 + 0.07, 1];
      const length = layer.length * (0.68 + 0.32 * Math.cos(angle * 0.9)) * (1 + 0.12 * Math.sin(i * 2.7 + l * 1.3));
      strands.push(
        flame(HEAD_FRAME, root, direction, length, [outX * 0.14, 0.24 + outY * 0.1, -0.06], layer.radius, i * 1.37 + l * 0.5, {
          thin: [outX, outY, 0],
          flatten: 0.34,
        }),
      );
    }
  });

  // Flames off the back of the brows, and tufts sweeping back from the cheeks.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      strands.push(
        flame(HEAD_FRAME, [side * (0.5 + i * 0.05), 0.68, -0.2 + i * 0.16], [side * (0.3 + i * 0.12), 0.32 - i * 0.08, 1], 1.15 - i * 0.15, [side * 0.12, 0.3, 0], 0.08, side * 0.7 + i, {
          thin: [side * 0.3, 1, 0],
        }),
      );
    }
    for (let i = 0; i < 4; i++) {
      strands.push(
        flame(HEAD_FRAME, [side * 0.6, -0.1 - i * 0.07, -0.1 + i * 0.12], [side * (0.26 - i * 0.04), -0.1 - i * 0.07, 1], 1.5 - i * 0.16, [side * 0.14, 0.2, 0], 0.09, side * 1.9 + i * 0.8, {
          thin: [0, 1, 0],
        }),
      );
    }
  }

  // Whiskers: long and thin, from beside the nose out to the side and back along the body in an S, sagging, rising
  // again and curling up at the tip, as the barbels of a dragon in a painting do. Each starts inside the nose, so it
  // grows out of the skin rather than starting in the air beside it, and ripples in the wind of flight.
  for (const side of [-1, 1]) {
    strands.push({
      anchor: HEAD_FRAME,
      points: [
        [side * 0.24, 0.11, -2.32],
        [side * 0.62, 0.17, -2.3],
        [side * 1.05, 0.11, -2.06],
        [side * 1.4, -0.1, -1.55],
        [side * 1.6, -0.3, -0.6],
        [side * 1.72, -0.22, 0.4],
        [side * 1.95, 0.08, 1.25],
        [side * 2.25, 0.32, 1.75],
        [side * 2.42, 0.3, 2.08],
      ],
      radius: 0.042,
      rings: 40,
      sides: 8,
      shape: "whisker",
      colours: [WHISKER_ROOT, rgb(0xf7dc8e), WHISKER_TIP],
      sway: 0.34,
      swayRate: 2.1,
      phase: side > 0 ? 0 : 1.9,
      stream: 0.55,
      flutter: 0.07,
    });
  }

  // The beard, hanging from the chin.
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.07;
    const [hx, hy, hz] = JAW_HINGE;
    strands.push(
      flame(JAW_FRAME, [x - hx, -0.33 - hy, -1.95 + Math.abs(i - 2) * 0.12 - hz], [x * 2.2, -1, 0.42], 0.95 - Math.abs(i - 2) * 0.12, [x * 0.8, 0.05, 0.3], 0.07, i * 1.1, {
        thin: [0, 0, 1],
        colours: [rgb(0xf0b23e), rgb(0xe9862e), rgb(0xd04a22)],
      }),
    );
  }
  return strands;
}
