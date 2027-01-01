import * as THREE from "three/webgpu";
import { abs, attribute, cameraPosition, clamp, dot, float, fwidth, length, max, mix, positionLocal, positionWorld, pow, smoothstep, step, texture, uniform, vec2, vec3 } from "three/tsl";
import { noise3 } from "../../atmosphere/noise";
import type { Sky } from "../../atmosphere/sky";
import { CENSER, FLOOR, HEADING, PASSAGE, PLAZA, WIND, gust, outsideOpening } from "./gate";
import { mirrorView, offerStudy } from "./gateMaterials";
import { MEN, TIAN, blurChannel, brush, type Stroke } from "./gateStone";
import { bumpNormal } from "../../atmosphere/bump";

/**
 * The bronze incense burner on the plaza (CENSER in gate.ts; its stone plinth is in gateMasonry.ts), and the smoke of
 * the incense burning in it. Temples in China set such a burner on the way up to their hall, and visitors plant
 * lit sticks in the ash that fills it, three at a time, so that there is always a little smoke going up.
 *
 * The burner is a round ding, cast in bronze: a deep body on three legs that curve out at the knee and stand on
 * paws, a band of key fret round its neck under a rolled lip, two upright handles on the lip, and on its belly a
 * panel front and back with 天门 ("Heaven's Gate") raised in it and gilded, the same brush hand as the inscribed
 * stone's, between scrolls of cloud, over a band of lotus petals. Its patterns are painted once onto a canvas and
 * read by its shader as raised relief. Old bronze left out of doors goes dark brown, almost black, with a bloom of
 * green verdigris where the rain runs down it and in the hollows of its patterns; hands rub the lip, the handles
 * and whatever stands proud on the belly back to bright metal, and the smoke blackens the inside.
 *
 * The incense stands in the ash in bundles: thin sticks, the upper part brown incense with a glowing tip under its
 * ash, the lower part a red stem, among the red stubs of sticks burnt out. Each burning bundle sends up a thin
 * thread of smoke that wavers and breaks up a hand's breadth or two up; above that the smoke goes on up as soft
 * puffs, spreading as they rise, swaying with a slow meander and carried off down the plaza by the same gusts that
 * lift the ribbons on the balustrades (`gust` in gate.ts). Smoke scatters light mostly forward, so it is lit as a
 * haze rather than as a surface: grey-blue in the sky's light from all round, and shining where the eye looks toward
 * a light beyond it. The plaza lies in the shadow of the stairs from the sun low in the arch, but a few metres up the
 * line to the sun clears the top of the stairs: smoke that rises that high lights up gold in the sun's beam through
 * the arch, brightest seen looking toward the sun.
 */

type FloatNode = THREE.Node<"float">;
type Point = readonly [number, number, number];

/** The top of the plinth the bronze stands on, world height. */
const FOOT = PLAZA.y + CENSER.steps[CENSER.steps.length - 1].top;
/** How tall the body is from its bottom to the top of its lip, metres; its bottom stands on the legs. */
const BODY_TOP = 0.634;
const BOTTOM = PLAZA.y + CENSER.rim - BODY_TOP;
/** How far up the body the ash fills it, metres. */
const ASH = 0.52;

/**
 * The body's outline turned on the lathe, [radius, height above its bottom] in metres: from the middle of its bottom
 * out and up its outside, over the lip, and down the inside to under the ash.
 */
const BODY: readonly (readonly [number, number])[] = [
  [0.0, 0.0],
  [0.16, 0.0],
  [0.3, 0.012],
  [0.41, 0.038],
  [0.5, 0.08],
  [0.565, 0.13],
  [0.61, 0.19],
  [0.636, 0.25],
  [0.645, 0.3],
  [0.64, 0.35],
  [0.625, 0.4],
  [0.607, 0.445],
  [0.598, 0.468],
  // The band of key fret round the neck, standing a little proud between two fillets.
  [0.6, 0.474],
  [0.607, 0.478],
  [0.608, 0.552],
  [0.601, 0.557],
  // The lip, flaring out and rolled over.
  [0.604, 0.572],
  [0.622, 0.594],
  [0.652, 0.611],
  [0.674, 0.621],
  [0.68, 0.627],
  [0.677, 0.632],
  [0.662, 0.634],
  [0.642, 0.632],
  [0.629, 0.626],
  // Down the inside to under the ash.
  [0.619, 0.61],
  [0.603, 0.575],
  [0.588, 0.53],
  [0.584, ASH - 0.012],
];
/** The last point of the outline on the outside, where the patterns are; the first on the inside, which the smoke has blackened. */
const OUTSIDE_LAST = 21;
const INSIDE_FIRST = 25;
/** Corners round the lathe. Seen from a hand's breadth off on foot, fewer show as facets along the lip. */
const SIDES = 128;

/**
 * Where round the body something is, as a share of the way round from the left handle (0), past the front (0.25,
 * toward where the walk starts), the right handle (0.5) and the back (0.75, toward the stairs): the patterns' canvas
 * runs round the body that way, so that its seam is hidden under a handle.
 */
const angleOf = (around: number): number => -Math.PI / 2 + around * Math.PI * 2;
/** The way out from the body's middle at an angle (radians from the front, toward +x), in the gate's frame. */
const outward = (angle: number): [number, number] => [Math.sin(angle), Math.cos(angle)];

/** The legs: how far round each stands (radians from the front), one behind and two in front either side. */
const LEG_ANGLES = [Math.PI, Math.PI / 3, -Math.PI / 3] as const;
/**
 * A leg's line, from inside the belly down to the tip of its paw: [out from the body's middle, height above the
 * plinth, radius] in metres. It curves out at the knee, where a beast's face would be cast, draws in at the ankle and
 * kicks out again into the paw, as the legs of old bronze vessels do.
 */
const LEG: readonly (readonly [number, number, number])[] = [
  [0.35, 0.47, 0.07],
  [0.41, 0.41, 0.085],
  [0.452, 0.35, 0.094],
  [0.466, 0.29, 0.084],
  [0.462, 0.23, 0.07],
  [0.452, 0.17, 0.057],
  [0.448, 0.12, 0.05],
  [0.455, 0.08, 0.052],
  [0.474, 0.045, 0.062],
  [0.505, 0.022, 0.066],
  [0.54, 0.012, 0.052],
  [0.565, 0.01, 0.03],
  [0.578, 0.011, 0.005],
];
/** Corners round a leg. */
const LEG_SIDES = 18;

/**
 * The handles: an upright loop standing on the lip either side, across the plaza, its face to the side: `half` from
 * its middle to the middle of each post, its top `tall` above the lip, its bar `wide` across in the loop's face and
 * `deep` through it, its corners turned on `turn`, and leaning out by `lean` (radians).
 */
const EAR = { half: 0.13, tall: CENSER.top - CENSER.rim, wide: 0.07, deep: 0.05, turn: 0.055, lean: 0.12, out: 0.655 } as const;

// --- Meshes: a few helpers --------------------------------------------------------------------------

/** Extra numbers each corner of the bronze carries for its shader. */
interface BronzeCorner {
  /** Share of the way round the body and height above its bottom: where on the patterns' canvas, or -1 off it. */
  around: number;
  up: number;
  /** How much hands have rubbed it bright, 0 to 1, and how black the smoke has made it. */
  wear: number;
  soot: number;
  /** Where on the legs' part of the patterns' canvas (u, v as the shader reads it), on a leg; left out, off it. */
  leg?: readonly [number, number];
}

/** Collects corners and triangles for one mesh with the bronze's numbers. */
class BronzeBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly arounds: number[] = [];
  readonly ups: number[] = [];
  readonly wears: number[] = [];
  readonly soots: number[] = [];
  readonly legs: number[] = [];
  readonly indices: number[] = [];

  corner(p: Point, n: Point, extra: BronzeCorner): number {
    const index = this.positions.length / 3;
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.arounds.push(extra.around);
    this.ups.push(extra.up);
    this.wears.push(extra.wear);
    this.soots.push(extra.soot);
    this.legs.push(...(extra.leg ?? [-1, -1]));
    return index;
  }

  /** Two triangles over a, b, c, d (going round), turned to face the way the corners' normals say. */
  quad(a: number, b: number, c: number, d: number): void {
    const p = this.positions;
    const n = this.normals;
    const ux = p[b * 3] - p[a * 3];
    const uy = p[b * 3 + 1] - p[a * 3 + 1];
    const uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[d * 3] - p[a * 3];
    const vy = p[d * 3 + 1] - p[a * 3 + 1];
    const vz = p[d * 3 + 2] - p[a * 3 + 2];
    const fx = uy * vz - uz * vy;
    const fy = uz * vx - ux * vz;
    const fz = ux * vy - uy * vx;
    const want = n[a * 3] + n[b * 3] + n[c * 3] + n[d * 3];
    const wantY = n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1] + n[d * 3 + 1];
    const wantZ = n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2] + n[d * 3 + 2];
    if (fx * want + fy * wantY + fz * wantZ >= 0) this.indices.push(a, b, c, a, c, d);
    else this.indices.push(a, c, b, a, d, c);
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("around", new THREE.Float32BufferAttribute(this.arounds, 1));
    geometry.setAttribute("up", new THREE.Float32BufferAttribute(this.ups, 1));
    geometry.setAttribute("wear", new THREE.Float32BufferAttribute(this.wears, 1));
    geometry.setAttribute("soot", new THREE.Float32BufferAttribute(this.soots, 1));
    geometry.setAttribute("leg", new THREE.Float32BufferAttribute(this.legs, 2));
    geometry.setIndex(this.indices);
    return geometry;
  }
}

/** How rubbed and how black each point of the body's outline is: the lip and what stands proud bright, the inside black. */
function bodyFinish(j: number): { wear: number; soot: number } {
  const [, up] = BODY[j];
  if (j >= INSIDE_FIRST) return { wear: j === INSIDE_FIRST ? 0.55 : 0.04, soot: j === INSIDE_FIRST ? 0.35 : 1 };
  if (j > OUTSIDE_LAST) return { wear: 0.64, soot: 0 };
  if (up > 0.6) return { wear: 0.56, soot: 0 };
  if (j >= 13 && j <= 16) return { wear: 0.42, soot: 0 };
  if (up > 0.24 && up < 0.36) return { wear: 0.22, soot: 0 };
  return { wear: 0.04, soot: 0 };
}

/** The body, turned on the lathe about the censer's middle. */
function buildBody(builder: BronzeBuilder): void {
  const last = BODY.length - 1;
  const rows: number[][] = [];
  for (let j = 0; j <= last; j++) {
    const [radius, up] = BODY[j];
    const before = BODY[Math.max(0, j - 1)];
    const after = BODY[Math.min(last, j + 1)];
    const dr = after[0] - before[0];
    const dh = after[1] - before[1];
    const length = Math.hypot(dr, dh) || 1;
    const finish = bodyFinish(j);
    const row: number[] = [];
    for (let i = 0; i <= SIDES; i++) {
      const around = i / SIDES;
      const [ox, oz] = outward(angleOf(around));
      // Outward by how fast the outline climbs, upward by how fast it narrows (and so inward on the way back down inside).
      const out = dh / length;
      const normal: Point = [out * ox, -dr / length, out * oz];
      row.push(
        builder.corner([CENSER.x + radius * ox, BOTTOM + up, CENSER.z + radius * oz], normal, {
          around: j <= OUTSIDE_LAST ? around : -1,
          up,
          ...finish,
        }),
      );
    }
    rows.push(row);
  }
  for (let j = 0; j < last; j++) {
    // The middle of the bottom is one point: its row's corners all lie on it, and its triangles would have no area.
    for (let i = 0; i < SIDES; i++) builder.quad(rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
  }
}

/**
 * A tube through rings of points, joined ring to ring and closed round each ring. Its normals point out from the line
 * through the rings' middles; `finish` gives each ring's wear. Given `leg`, where each point lies on the legs' part of
 * the canvas, each ring's last point must lie on its first: the two carry the two ends of the canvas's span round it.
 */
function buildTube(
  builder: BronzeBuilder,
  rings: readonly (readonly Point[])[],
  middles: readonly Point[],
  finish: (ring: number) => { wear: number; soot: number },
  leg?: (ring: number, point: number) => readonly [number, number],
): void {
  const count = rings[0].length;
  const first = builder.positions.length / 3;
  rings.forEach((ring, k) => {
    const [mx, my, mz] = middles[k];
    ring.forEach((p, i) => {
      const nx = p[0] - mx;
      const ny = p[1] - my;
      const nz = p[2] - mz;
      const length = Math.hypot(nx, ny, nz) || 1;
      builder.corner(p, [nx / length, ny / length, nz / length], { around: -1, up: 0, ...finish(k), leg: leg?.(k, i) });
    });
  });
  // With a seam the last point is the first again, and is not joined back round to it.
  const sides = leg ? count - 1 : count;
  for (let k = 0; k + 1 < rings.length; k++) {
    for (let i = 0; i < sides; i++) {
      const a = first + k * count + i;
      const b = first + k * count + ((i + 1) % count);
      builder.quad(a, b, b + count, a + count);
    }
  }
}

/** A leg at an angle round the body (radians from the front). */
function buildLeg(builder: BronzeBuilder, angle: number): void {
  const [ox, oz] = outward(angle);
  // Across the leg, level: the way round the body there.
  const side: Point = [oz, 0, -ox];
  const middles: Point[] = LEG.map(([out, up]) => [CENSER.x + out * ox, FOOT + up, CENSER.z + out * oz]);
  // From the inside of the leg (toward the bowl's middle) round by its outside and back, the last point on the first:
  // the seam of the canvas's span round the leg lies on its inside, out of sight, and its outside is in the middle.
  const rings = LEG.map(([, , radius], k) => {
    const before = LEG[Math.max(0, k - 1)];
    const after = LEG[Math.min(LEG.length - 1, k + 1)];
    // Along the leg in its own plane (out from the body and up), and the way across it in that plane.
    const dOut = after[0] - before[0];
    const dUp = after[1] - before[1];
    const length = Math.hypot(dOut, dUp) || 1;
    const across: Point = [(-dUp / length) * ox, dOut / length, (-dUp / length) * oz];
    const [mx, my, mz] = middles[k];
    const ring: Point[] = [];
    for (let i = 0; i <= LEG_SIDES; i++) {
      const theta = Math.PI + (i / LEG_SIDES) * Math.PI * 2;
      // The paw's toes: four lobes round its front, low down.
      const paw = k >= 8 ? 1 + 0.16 * Math.max(0, Math.cos(4 * theta)) * Math.max(0, Math.cos(theta)) : 1;
      // The knee is a little flattened across, as a cast face is.
      const knee = k >= 1 && k <= 4 ? 1 - 0.12 * Math.sin(theta) ** 2 : 1;
      const r = radius * paw;
      const c = Math.cos(theta) * r;
      const s = Math.sin(theta) * r * knee;
      // Never below the plinth's top: the paw stands flat on it.
      ring.push([mx + across[0] * c + side[0] * s, Math.max(FOOT + 0.002, my + across[1] * c + side[1] * s), mz + across[2] * c + side[2] * s]);
    }
    return ring;
  });
  // Down the leg on the canvas: as far along its line as each ring is, from inside the belly, the paw squeezed into
  // the last few rows (nothing is painted there).
  let along = 0;
  const down = LEG.map(([out, up], k) => {
    if (k > 0) along += Math.hypot(out - LEG[k - 1][0], up - LEG[k - 1][1]);
    return Math.min(along * LEGS.scale, LEGS.rows - 8);
  });
  // Rubbed bright on the knee and the toes, where hands and feet touch it.
  buildTube(
    builder,
    rings,
    middles,
    (k) => ({ wear: k >= 1 && k <= 3 ? 0.3 : k >= 9 ? 0.32 : 0.04, soot: 0 }),
    (k, i) => [((i / LEG_SIDES) * LEGS.width) / CANVAS.width, 1 - (CANVAS.height + down[k]) / (CANVAS.height + LEGS.rows)],
  );
}

/** A handle on the lip at an angle round the body (radians from the front). */
function buildEar(builder: BronzeBuilder, angle: number): void {
  const [ox, oz] = outward(angle);
  const along: Point = [oz, 0, -ox];
  // Up the loop's face, leaning out.
  const up: Point = [Math.sin(EAR.lean) * ox, Math.cos(EAR.lean), Math.sin(EAR.lean) * oz];
  const base: Point = [CENSER.x + EAR.out * ox, BOTTOM + BODY_TOP - 0.015, CENSER.z + EAR.out * oz];
  // The loop's line in its face, [along, up]: up one post, round the corner, across the top and down the other.
  const line: [number, number][] = [];
  const top = EAR.tall - EAR.wide / 2;
  const steps = 7;
  const post = (t: number) => line.push([-EAR.half, t]);
  for (let k = 0; k <= 4; k++) post((k / 4) * (top - EAR.turn));
  for (let k = 1; k <= steps; k++) {
    const a = Math.PI - (k / steps) * (Math.PI / 2);
    line.push([-EAR.half + EAR.turn + EAR.turn * Math.cos(a), top - EAR.turn + EAR.turn * Math.sin(a)]);
  }
  for (let k = 1; k <= 4; k++) line.push([-EAR.half + EAR.turn + (k / 4) * (2 * (EAR.half - EAR.turn)), top]);
  for (let k = 1; k <= steps; k++) {
    const a = Math.PI / 2 - (k / steps) * (Math.PI / 2);
    line.push([EAR.half - EAR.turn + EAR.turn * Math.cos(a), top - EAR.turn + EAR.turn * Math.sin(a)]);
  }
  for (let k = 1; k <= 4; k++) line.push([EAR.half, top - EAR.turn - (k / 4) * (top - EAR.turn)]);
  const at = ([a, b]: [number, number]): Point => [base[0] + along[0] * a + up[0] * b, base[1] + along[1] * a + up[1] * b, base[2] + along[2] * a + up[2] * b];
  const middles = line.map(at);
  // Through the bar: out from the body, square to the loop's face as it leans.
  const thick: Point = [ox * Math.cos(EAR.lean), -Math.sin(EAR.lean), oz * Math.cos(EAR.lean)];
  const sides = 16;
  const rings = line.map((_, k) => {
    const before = line[Math.max(0, k - 1)];
    const after = line[Math.min(line.length - 1, k + 1)];
    const da = after[0] - before[0];
    const db = after[1] - before[1];
    const length = Math.hypot(da, db) || 1;
    // Across the bar in the loop's face.
    const inFace: Point = [along[0] * (db / length) - up[0] * (da / length), along[1] * (db / length) - up[1] * (da / length), along[2] * (db / length) - up[2] * (da / length)];
    const [mx, my, mz] = middles[k];
    const ring: Point[] = [];
    for (let i = 0; i < sides; i++) {
      const theta = (i / sides) * Math.PI * 2;
      // A rounded oblong: a superellipse of power 4.
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const u = (Math.sign(c) * Math.abs(c) ** 0.5 * EAR.wide) / 2;
      const v = (Math.sign(s) * Math.abs(s) ** 0.5 * EAR.deep) / 2;
      ring.push([mx + inFace[0] * u + thick[0] * v, my + inFace[1] * u + thick[1] * v, mz + inFace[2] * u + thick[2] * v]);
    }
    return ring;
  });
  // Rubbed bright all over the top, where hands take hold, less down the posts.
  buildTube(builder, rings, middles, (k) => {
    const height = line[k][1] / top;
    return { wear: 0.35 + 0.6 * smooth(0.45, 0.95, height), soot: 0.15 * (1 - height) };
  });
}

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

// --- The patterns, painted ----------------------------------------------------------------------------

/** The patterns' canvas: pixels round the body and up it (its top row is the top of the lip). */
const CANVAS = { width: 2048, height: 352 } as const;
/**
 * Under the body's rows, the legs' part of the canvas: `width` pixels round a leg (from its inside round by its
 * outside, which is in the middle), `rows` down it from inside the belly, `scale` pixels to a metre along it. The three
 * legs share it.
 */
const LEGS = { width: 256, rows: 160, scale: 400 } as const;
/** The panels with 天门 in them, front and back: their middle's height, half their height and half their width (metres at the belly), and the characters' size. */
const PANEL = { up: 0.3, half: 0.13, halfWide: 0.26, em: 0.19 } as const;

/**
 * The patterns, painted: red where something stands proud of the bronze, green where the characters are, which stand
 * proud and are gilded. Null where there is no canvas.
 */
function paintPatterns(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS.width;
  canvas.height = CANVAS.height + LEGS.rows;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const W = CANVAS.width;
  const H = CANVAS.height;
  /** Pixels per metre up the body; round it, pixels per metre at the belly. */
  const upScale = H / BODY_TOP;
  const roundScale = W / (2 * Math.PI * 0.64);
  const toY = (up: number) => (1 - up / BODY_TOP) * H;
  context.fillStyle = "#000";
  context.fillRect(0, 0, W, H + LEGS.rows);
  // Each pattern adds into its own colour, so that they stay apart where they meet.
  context.globalCompositeOperation = "lighter";
  context.strokeStyle = "#f00";
  context.fillStyle = "#f00";
  context.lineCap = "round";
  context.lineJoin = "round";
  /** Draws at x and a turn either side of it, so that what runs over the seam is whole. */
  const wrapped = (x: number, draw: () => void) => {
    for (const shift of [-W, 0, W]) {
      if (x + shift < -W * 0.2 || x + shift > W * 1.2) continue;
      context.save();
      context.translate(x + shift, 0);
      draw();
      context.restore();
    }
  };

  // Key fret round the neck: 48 square spirals, each turning in twice, between a line above and below.
  {
    const top = toY(0.552);
    const bottom = toY(0.478);
    const tall = bottom - top;
    const count = 48;
    const wide = W / count;
    context.lineWidth = tall * 0.085;
    context.lineCap = "square";
    context.lineJoin = "miter";
    for (const y of [top + tall * 0.045, bottom - tall * 0.045]) {
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(W, y);
      context.stroke();
    }
    const spiral: [number, number][] = [
      [0.16, 0.82],
      [0.16, 0.2],
      [0.86, 0.2],
      [0.86, 0.82],
      [0.38, 0.82],
      [0.38, 0.4],
      [0.66, 0.4],
      [0.66, 0.64],
      [0.53, 0.64],
    ];
    for (let k = 0; k < count; k++) {
      context.beginPath();
      spiral.forEach(([u, v], i) => {
        const x = (k + u) * wide;
        const y = top + v * tall;
        if (i === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
    }
    context.lineCap = "round";
    context.lineJoin = "round";
  }

  // A row of beads under the lip.
  {
    const y = toY(0.584);
    const count = 160;
    for (let k = 0; k < count; k++) {
      context.beginPath();
      context.arc(((k + 0.5) / count) * W, y, 3.4, 0, Math.PI * 2);
      context.fill();
    }
  }

  // Lotus petals round the lower belly, standing up, each with a smaller one inside it, over a line.
  {
    const bottom = toY(0.045);
    const top = toY(0.15);
    const count = 24;
    const wide = W / count;
    context.lineWidth = 4;
    const petal = (x0: number, x1: number, y0: number, y1: number) => {
      const mid = (x0 + x1) / 2;
      const w = x1 - x0;
      const h = y0 - y1;
      context.beginPath();
      context.moveTo(x0, y0);
      context.bezierCurveTo(x0 - w * 0.05, y1 + h * 0.3, mid - w * 0.22, y1 + h * 0.02, mid, y1);
      context.bezierCurveTo(mid + w * 0.22, y1 + h * 0.02, x1 + w * 0.05, y1 + h * 0.3, x1, y0);
      context.stroke();
    };
    for (let k = 0; k < count; k++) {
      const x0 = k * wide;
      petal(x0 + wide * 0.06, x0 + wide * 0.94, bottom, top);
      context.lineWidth = 2.6;
      petal(x0 + wide * 0.26, x0 + wide * 0.74, bottom, top + (bottom - top) * 0.38);
      context.lineWidth = 4;
    }
    context.beginPath();
    context.moveTo(0, bottom + 3);
    context.lineTo(W, bottom + 3);
    context.stroke();
  }

  // The panels, front and back: a frame of two lines with rounded corners, and 天门 in it, gilded.
  const panel = (x: number) => {
    const halfW = PANEL.halfWide * roundScale;
    const halfH = PANEL.half * upScale;
    const y = toY(PANEL.up);
    const frame = (inset: number, width: number) => {
      const r = 14 - inset * 0.4;
      context.lineWidth = width;
      context.beginPath();
      context.roundRect(-halfW + inset, y - halfH + inset, 2 * (halfW - inset), 2 * (halfH - inset), Math.max(2, r));
      context.stroke();
    };
    frame(0, 5);
    frame(9, 2.6);
    context.fillStyle = "#0f0";
    const size = PANEL.em * upScale;
    const characters: readonly (readonly Stroke[])[] = [TIAN, MEN];
    characters.forEach((strokes, i) => {
      const x0 = (i === 0 ? -1.03 : 0.03) * size;
      for (const stroke of strokes) brush(context, stroke, x0, y - size * 0.52, size);
    });
    context.fillStyle = "#f00";
  };
  wrapped(0.25 * W, () => panel(0));
  wrapped(0.75 * W, () => panel(0));

  // Scrolls of cloud on the belly's sides, under the handles: each a big curl with a smaller one either side and a tail.
  {
    context.lineWidth = 4.2;
    /** A curl turning in from radius r at (cx, cy), `turns` times round, clockwise or not. */
    const curl = (cx: number, cy: number, r: number, start: number, turns: number, clockwise: boolean) => {
      const steps = 48;
      context.beginPath();
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const a = start + (clockwise ? 1 : -1) * turns * Math.PI * 2 * t;
        const rr = r * (1 - 0.78 * t);
        const px = cx + rr * Math.cos(a);
        const py = cy + rr * Math.sin(a);
        if (k === 0) context.moveTo(px, py);
        else context.lineTo(px, py);
      }
      context.stroke();
    };
    const cloud = (cx: number, cy: number, s: number, flip: number) => {
      curl(cx, cy, s, Math.PI * 0.5, 1.15, flip > 0);
      curl(cx - flip * s * 1.45, cy + s * 0.35, s * 0.62, Math.PI * (flip > 0 ? 0.0 : 1.0), 1.05, flip < 0);
      curl(cx + flip * s * 1.35, cy + s * 0.42, s * 0.55, Math.PI * (flip > 0 ? 1.0 : 0.0), 1.05, flip > 0);
      // The outline under them, and a tail trailing off to one side.
      context.beginPath();
      context.moveTo(cx - flip * s * 2.05, cy + s * 0.75);
      context.bezierCurveTo(cx - flip * s * 1.0, cy + s * 1.35, cx + flip * s * 0.9, cy + s * 1.3, cx + flip * s * 1.95, cy + s * 0.8);
      context.stroke();
      context.beginPath();
      context.moveTo(cx + flip * s * 1.95, cy + s * 0.8);
      context.bezierCurveTo(cx + flip * s * 2.9, cy + s * 0.3, cx + flip * s * 3.4, cy + s * 1.3, cx + flip * s * 4.4, cy + s * 0.65);
      context.stroke();
    };
    const s = 0.042 * upScale;
    for (const side of [0, 0.5]) {
      wrapped(side * W, () => {
        cloud(-0.07 * W, toY(0.36), s, 1);
        cloud(0.05 * W, toY(0.235), s * 0.9, -1);
      });
    }
  }

  paintLegMask(context, H);

  const image = context.getImageData(0, 0, W, H + LEGS.rows);
  blurChannel(image.data, W, H + LEGS.rows, 0, 1);
  blurChannel(image.data, W, H + LEGS.rows, 1, 1);
  context.putImageData(image, 0, 0);
  return canvas;
}

/**
 * The beast's mask cast on each leg's knee, as on the legs of old bronze vessels (a taotie): a ridge down its middle
 * ending in a snout, two staring eyes, brows sweeping out over them into curls, the jaw's curls under them and coils
 * at its sides, between a raised band where the leg leaves the belly and another under the mask. Into the red, the
 * relief, of the legs' part of the canvas, which starts `top` pixels down.
 */
function paintLegMask(context: CanvasRenderingContext2D, top: number): void {
  context.save();
  context.translate(0, top);
  context.globalCompositeOperation = "lighter";
  context.strokeStyle = "#f00";
  context.fillStyle = "#f00";
  context.lineCap = "round";
  context.lineJoin = "round";
  const middle = LEGS.width / 2;
  // The bands round the leg.
  context.fillRect(0, 38, LEGS.width, 6);
  context.fillRect(0, 126, LEGS.width, 5);
  /** A coil from (x, y) turning in `turns` times from radius r, starting at angle `start`, either way. */
  const coil = (x: number, y: number, r: number, start: number, turns: number, clockwise: boolean) => {
    context.beginPath();
    const steps = 40;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const a = start + (clockwise ? 1 : -1) * turns * Math.PI * 2 * t;
      const rr = r * (1 - 0.72 * t);
      if (k === 0) context.moveTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
      else context.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    }
    context.stroke();
  };
  // The ridge down the middle, and the snout it ends in.
  context.lineWidth = 5;
  context.beginPath();
  context.moveTo(middle, 52);
  context.lineTo(middle, 104);
  context.stroke();
  context.beginPath();
  context.ellipse(middle, 110, 9, 6, 0, 0, Math.PI * 2);
  context.fill();
  for (const side of [-1, 1]) {
    const x = (dx: number) => middle + side * dx;
    // The eye: a ring round a round pupil, a little slanted.
    context.lineWidth = 3;
    context.beginPath();
    context.ellipse(x(24), 74, 11, 7.5, side * 0.18, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.arc(x(24), 74, 4, 0, Math.PI * 2);
    context.fill();
    // The brow, from beside the ridge out over the eye, rolling down into a curl.
    context.lineWidth = 4;
    context.beginPath();
    context.moveTo(x(7), 63);
    context.bezierCurveTo(x(18), 52, x(36), 50, x(46), 56);
    context.stroke();
    coil(x(44), 64, 8, -Math.PI / 2, 1.1, side > 0);
    // The jaw under the eye, out to a curl turning up.
    context.beginPath();
    context.moveTo(x(9), 96);
    context.bezierCurveTo(x(20), 102, x(34), 103, x(42), 96);
    context.stroke();
    coil(x(42), 89, 7, Math.PI / 2, 1.05, side < 0);
    // Coils at its sides, a hollow between them.
    context.lineWidth = 3;
    coil(x(62), 70, 9, side > 0 ? Math.PI : 0, 1.3, side > 0);
    coil(x(62), 104, 8, side > 0 ? Math.PI : 0, 1.3, side < 0);
  }
  context.restore();
}

// --- The bronze's look -----------------------------------------------------------------------------

/** Old bronze out of doors: near black, dark brown, its verdigris, bright where rubbed, gilt, and black with soot. Linear RGB. */
const PATINA_DARK = vec3(0.024, 0.019, 0.016);
const PATINA_BROWN = vec3(0.085, 0.05, 0.027);
const VERDIGRIS = vec3(0.075, 0.155, 0.12);
const BRONZE = vec3(0.6, 0.41, 0.2);
const GILT = vec3(0.62, 0.39, 0.085);
const SOOT = vec3(0.01, 0.0095, 0.009);
/** How far the patterns stand proud, metres. */
const RAISED = 0.0028;

/** The bronze's material: its patina and wear, the patterns read from the canvas, and the sky and the plaza mirrored in it. */
function createBronzeMaterial(sky: Sky, patterns: THREE.CanvasTexture<HTMLCanvasElement> | null): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial();
  const p = positionLocal;
  const around = attribute<"float">("around", "float");
  const up = attribute<"float">("up", "float");
  const wear = attribute<"float">("wear", "float");
  const soot = attribute<"float">("soot", "float");
  const leg = attribute<"vec2">("leg", "vec2");
  const pixel = max(fwidth(p.x), max(fwidth(p.y), fwidth(p.z)));
  const fineFade = float(1).sub(smoothstep(0.002, 0.008, pixel));

  // The patterns: what stands proud and what is gilded, cut sharp near to and taken as the share of the pixel they
  // cover from farther off; and the hollows in among them, where they are near but not here, read from a blurred copy.
  let raised: FloatNode = float(0);
  let gilt: FloatNode = float(0);
  let hollow: FloatNode = float(0);
  if (patterns) {
    // The body's rows are the canvas's top ones (read upside down: v runs up from its bottom); a leg reads its own part.
    const onLeg = step(0, leg.x);
    const onCanvas = max(step(0, around), onLeg);
    const rows = CANVAS.height + LEGS.rows;
    const body = vec2(around, float(1).sub(float(1).sub(up.div(BODY_TOP)).mul(CANVAS.height / rows)));
    const uv = mix(body, leg, onLeg);
    const painted = texture(patterns, uv);
    const blurred = texture(patterns, uv).level(float(3.5));
    const texels = max(fwidth(uv.x).mul(CANVAS.width), fwidth(uv.y).mul(rows));
    const sharpen = (value: FloatNode): FloatNode => {
      const edge = max(fwidth(value).mul(0.75), 0.002);
      return mix(smoothstep(float(0.5).sub(edge), float(0.5).add(edge), value), clamp(value.mul(1.1), 0, 1), smoothstep(1.0, 4.0, texels));
    };
    const shape = max(painted.r, painted.g);
    raised = sharpen(shape).mul(onCanvas);
    gilt = sharpen(painted.g).mul(onCanvas);
    hollow = smoothstep(0.04, 0.3, max(blurred.r, blurred.g).sub(shape.mul(0.9))).mul(onCanvas);
  }

  // The patina: dark brown mottled near black, broadly and finely; verdigris in patches, in the hollows of the
  // patterns, and in streaks run down the outside from the lip, where the rain goes; and the cast's fine pitting.
  const broad = noise3(p.mul(2.3).add(vec3(4.1, 0.3, 7.7))).mul(0.5).add(0.5);
  const fine = noise3(p.mul(12).add(vec3(1.7, 6.2, 3.9)));
  const patches = smoothstep(0.28, 0.62, noise3(p.mul(4.4).add(vec3(8.2, 1.3, 5.5))).add(fine.mul(0.22)));
  const outside = step(0, around);
  const streakNoise = noise3(vec3(around.mul(150), up.mul(2.2), 0.7)).add(noise3(vec3(around.mul(420), up.mul(6), 3.1)).mul(0.35));
  const streaks = smoothstep(0.32, 0.7, streakNoise).mul(smoothstep(0.62, 0.3, up)).mul(outside);
  const pits = smoothstep(0.5, 0.8, noise3(p.mul(70).add(vec3(2.4, 9.1, 0.6)))).mul(fineFade);
  // Rubbed bright: the lip, the handles, the knees, and, low enough for hands to reach, what stands proud on the belly.
  const rubbed = clamp(wear.add(raised.mul(0.62)).sub(hollow.mul(0.5)).sub(fine.mul(0.14)).sub(broad.mul(0.22)), 0, 1);
  const polish = smoothstep(0.3, 0.8, rubbed);
  const green = clamp(patches.mul(0.2).add(hollow.mul(0.65)).add(streaks.mul(0.4)), 0, 1).mul(polish.oneMinus()).mul(soot.oneMinus());

  let colour = mix(PATINA_DARK, PATINA_BROWN, clamp(broad.mul(0.75).add(fine.mul(0.18)), 0, 1));
  colour = colour.mul(float(1).sub(pits.mul(0.35)));
  colour = mix(colour, VERDIGRIS, green);
  colour = mix(colour, SOOT, soot.mul(0.88));
  colour = mix(colour, BRONZE, polish);
  // The gilt has worn thin here and there, down to the bronze.
  const giltWorn = smoothstep(0.45, 0.8, noise3(p.mul(26).add(vec3(5.3, 2.2, 8.8)))).mul(0.45);
  const gilded = gilt.mul(giltWorn.oneMinus());
  colour = mix(colour, GILT, gilded);
  const metal = max(mix(float(0.3), float(1), polish), gilded).mul(float(1).sub(green.mul(0.8)));
  const roughness = mix(mix(float(0.58), float(0.3), polish), float(0.86), green).add(soot.mul(0.25)).sub(gilded.mul(0.2));
  material.colorNode = colour;
  material.metalnessNode = metal;
  material.roughnessNode = roughness;

  // The sky and the plaza round about, mirrored: what the metal shows of its surroundings, which the scene's lights
  // alone would leave black. Where the mountain, the forest or the ground stand in the way, a warm grey stands for them.
  const { away, facing, seen, clear } = mirrorView();
  const level = vec3(away.x, max(away.y, 0.06), away.z).normalize();
  const surroundings = sky.color(level).mul(vec3(0.48, 0.44, 0.38));
  const shown = mix(surroundings, sky.color(away), seen.mul(clear));
  const glancing = pow(facing.oneMinus(), 5);
  const reflectance = mix(vec3(glancing.mul(0.96).add(0.04)), mix(colour, vec3(1), glancing), metal);
  // Rough metal blurs what it shows and gives back less of the sharp sky; inside the bowl the bowl itself hides most of it.
  const sharpness = float(1).sub(roughness.mul(0.75)).pow(2);
  material.emissiveNode = shown.mul(reflectance).mul(sharpness).mul(float(1).sub(soot.mul(0.85)));

  // What stands proud, the pitting, and a little of the patina's own roughness.
  const relief = raised.mul(RAISED).sub(pits.mul(0.00025)).add(fine.mul(0.00012).mul(fineFade));
  material.normalNode = bumpNormal(relief);
  return material;
}

// --- The ash and the incense ---------------------------------------------------------------------

/** Burning sticks: where each bundle's tips are, in the gate's frame, filled in when the incense is laid out. */
interface Bundle {
  tip: THREE.Vector3;
}

/** Colours of the incense, linear RGB: the red stems, the brown incense, its pale ash. */
const STEM: Point = [0.36, 0.022, 0.016];
const INCENSE: Point = [0.16, 0.085, 0.04];
const STICK_ASH: Point = [0.42, 0.41, 0.39];
const ASH_COLOUR: Point = [0.17, 0.165, 0.158];

/** How far the ash reaches out from the bowl's middle, metres. */
const ASH_RADIUS = 0.59;
/** The ash's height at a point: a low mound. */
function ashAt(x: number, z: number): number {
  const r = Math.hypot(x - CENSER.x, z - CENSER.z) / ASH_RADIUS;
  return BOTTOM + ASH + 0.018 * (1 - r * r);
}

/** Corners round a stick of incense, and how thick it is (its radius), metres. */
const STICK_SIDES = 5;
const STICK_RADIUS = 0.0014;
/** A ring round a stick: how far along it from its foot, metres, how wide, its colour and how much it glows. */
type Band = readonly [along: number, radius: number, colour: Point, ember: number];
/** How many rings a burning stick has (see `stickBands`). */
const BURNING_BANDS = 8;

/** A stick's rings from its foot: `stem` metres of red, then `incense` of brown, then, if it burns, a glowing tip under its ash. */
function stickBands(stem: number, incense: number, burning: boolean): Band[] {
  const thin = STICK_RADIUS;
  const bands: Band[] = [
    [-0.03, thin, STEM, 0],
    [stem, thin, STEM, 0],
    [stem, thin * 0.95, INCENSE, 0],
  ];
  if (burning) {
    // The incense up to the glowing ring, then its ash, a little wider and grey, coming to a soft point.
    const top = stem + incense;
    bands.push([Math.max(stem, top - 0.003), thin * 0.95, INCENSE, 0], [top, thin * 1.05, INCENSE, 1], [top + 0.002, thin * 1.1, STICK_ASH, 0.35], [top + 0.009, thin * 0.85, STICK_ASH, 0], [top + 0.012, 0, STICK_ASH, 0]);
  } else {
    bands.push([stem + incense, thin * 0.95, INCENSE, 0], [stem + incense + 0.001, 0, INCENSE, 0]);
  }
  return bands;
}

/** Two ways across a stick that runs along `dir` (a unit vector): unit vectors square to it and to each other. */
function acrossStick(dir: Point): [Point, Point] {
  const ax: Point = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const s1 = normalise(cross(dir, ax));
  return [s1, cross(dir, s1)];
}

/** The point on a ring round a stick at `a` radians round, `r` out from its line: where it is, and the way out there. */
function ringPoint(foot: Point, dir: Point, across: readonly [Point, Point], along: number, r: number, a: number): [Point, Point] {
  const [s1, s2] = across;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const n: Point = [s1[0] * c + s2[0] * s, s1[1] * c + s2[1] * s, s1[2] * c + s2[2] * s];
  return [[foot[0] + dir[0] * along + n[0] * r, foot[1] + dir[1] * along + n[1] * r, foot[2] + dir[2] * along + n[2] * r], n];
}

/** Where the smoke leaves a burning stick that has `incense` metres left above a `stem` (stickBands): just over its tip. */
function stickTip(foot: Point, dir: Point, stem: number, incense: number): THREE.Vector3 {
  const along = stem + incense + 0.008;
  return new THREE.Vector3(foot[0] + dir[0] * along, foot[1] + dir[1] * along, foot[2] + dir[2] * along);
}

/**
 * The ash in the bowl and the incense standing in it: a mesh of its own, coloured at its corners, with the burning
 * tips glowing (`ember`). Returns where the burning bundles' tips are, for the smoke.
 */
function buildIncense(random: () => number): { geometry: THREE.BufferGeometry; bundles: Bundle[] } {
  const positions: number[] = [];
  const normals: number[] = [];
  const colours: number[] = [];
  const embers: number[] = [];
  const indices: number[] = [];
  const corner = (p: Point, n: Point, colour: Point, ember: number) => {
    positions.push(p[0], p[1], p[2]);
    normals.push(n[0], n[1], n[2]);
    colours.push(colour[0], colour[1], colour[2]);
    embers.push(ember);
    return positions.length / 3 - 1;
  };
  const radius = ASH_RADIUS;

  // The ash: rings out from the middle.
  const rings = 22;
  const around = 72;
  const centre = corner([CENSER.x, ashAt(CENSER.x, CENSER.z), CENSER.z], [0, 1, 0], ASH_COLOUR, 0);
  const rows: number[][] = [];
  for (let j = 1; j <= rings; j++) {
    const r = (j / rings) * radius;
    const row: number[] = [];
    for (let i = 0; i < around; i++) {
      const a = (i / around) * Math.PI * 2;
      const x = CENSER.x + r * Math.cos(a);
      const z = CENSER.z + r * Math.sin(a);
      // Slopes worked out from the heights either way, for the normal.
      const e = 0.01;
      const nx = ashAt(x - e, z) - ashAt(x + e, z);
      const nz = ashAt(x, z - e) - ashAt(x, z + e);
      const length = Math.hypot(nx, 2 * e, nz);
      // Darker toward the wall, where the soot falls.
      const dark = 0.75 + 0.25 * (1 - (j / rings) ** 3);
      row.push(corner([x, ashAt(x, z), z], [nx / length, (2 * e) / length, nz / length], [ASH_COLOUR[0] * dark, ASH_COLOUR[1] * dark, ASH_COLOUR[2] * dark], 0));
    }
    rows.push(row);
  }
  for (let i = 0; i < around; i++) indices.push(centre, rows[0][(i + 1) % around], rows[0][i]);
  for (let j = 0; j + 1 < rings; j++) {
    for (let i = 0; i < around; i++) {
      const a = rows[j][i];
      const b = rows[j][(i + 1) % around];
      const c = rows[j + 1][(i + 1) % around];
      const d = rows[j + 1][i];
      indices.push(a, b, c, a, c, d);
    }
  }

  /** A stick from `foot` along `dir` (a unit vector), as `stickBands` has it; returns where its smoke leaves it. */
  const stick = (foot: Point, dir: Point, stem: number, incense: number, burning: boolean): THREE.Vector3 => {
    const across = acrossStick(dir);
    let previous: number[] | null = null;
    for (const [along, r, colour, ember] of stickBands(stem, incense, burning)) {
      const ring: number[] = [];
      for (let i = 0; i < STICK_SIDES; i++) {
        const [p, n] = ringPoint(foot, dir, across, along, r, (i / STICK_SIDES) * Math.PI * 2);
        ring.push(corner(p, n, colour, ember));
      }
      if (previous) {
        for (let i = 0; i < STICK_SIDES; i++) {
          const a = previous[i];
          const b = previous[(i + 1) % STICK_SIDES];
          indices.push(a, b, ring[(i + 1) % STICK_SIDES], a, ring[(i + 1) % STICK_SIDES], ring[i]);
        }
      }
      previous = ring;
    }
    return stickTip(foot, dir, stem, incense);
  };

  /** A point in the ash at a random place within `within` of the middle. */
  const spot = (within: number): [number, number] => {
    const a = random() * Math.PI * 2;
    const r = within * Math.sqrt(random());
    return [CENSER.x + r * Math.cos(a), CENSER.z + r * Math.sin(a)];
  };
  /** A lean of up to `most` radians, any way. */
  const lean = (most: number): Point => {
    const tilt = most * Math.sqrt(random());
    const way = random() * Math.PI * 2;
    return [Math.sin(tilt) * Math.cos(way), Math.cos(tilt), Math.sin(tilt) * Math.sin(way)];
  };

  // Stubs of sticks burnt out, all over: their red stems, a few centimetres of each.
  for (let k = 0; k < 70; k++) {
    const [x, z] = spot(radius - 0.06);
    stick([x, ashAt(x, z) - 0.01, z], lean(0.35), 0.015 + random() * 0.05, random() < 0.3 ? random() * 0.012 : 0, false);
  }
  // Bundles of three, burning: planted at a slant toward whoever stood at the front.
  const bundles: Bundle[] = [];
  const planted = 9;
  for (let k = 0; k < planted; k++) {
    const [x, z] = spot(radius - 0.14);
    const burnt = random();
    const tilt = lean(0.22);
    for (let s = 0; s < 3; s++) {
      const fan = (s - 1) * 0.05;
      const dir = normalise([tilt[0] + fan, tilt[1], tilt[2] + fan * 0.3]);
      const length = 0.06 + 0.2 * (1 - burnt) + random() * 0.012;
      const tip = stick([x + (s - 1) * 0.006, ashAt(x, z) - 0.02, z + (s - 1) * 0.004], dir, STEM_LENGTH, length, true);
      if (s === 1) bundles.push({ tip });
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.setAttribute("ember", new THREE.Float32BufferAttribute(embers, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return { geometry, bundles };
}

/**
 * Where offerings are planted: spots in the front half of the ash, toward the plaza the walker comes from, each as far
 * as it can be from the bundles burning there already and from the spots before it.
 */
function offeringSpots(bundles: readonly Bundle[]): [number, number][] {
  const taken: [number, number][] = bundles.map((bundle) => [bundle.tip.x, bundle.tip.z]);
  const spots: [number, number][] = [];
  for (let k = 0; k < OFFERINGS; k++) {
    let best: [number, number] = [CENSER.x, CENSER.z + 0.2];
    let widest = -1;
    for (let i = 0; i <= 20; i++) {
      for (let j = 0; j <= 10; j++) {
        const x = CENSER.x + (i / 20 - 0.5) * 0.8;
        const z = CENSER.z + 0.05 + (j / 10) * 0.35;
        if (Math.hypot(x - CENSER.x, z - CENSER.z) > 0.4) continue;
        let gap = Infinity;
        for (const [tx, tz] of taken) gap = Math.min(gap, Math.hypot(x - tx, z - tz));
        if (gap > widest) {
          widest = gap;
          best = [x, z];
        }
      }
    }
    spots.push(best);
    taken.push(best);
  }
  return spots;
}

function cross(a: Point, b: Point): Point {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function normalise(a: Point): Point {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
}

/** The glow of a burning tip, linear RGB. */
const EMBER = vec3(2.6, 0.62, 0.12);

/** The ash and the incense: their corners' colours, the ash mottled, the tips glowing and flickering a little. */
function createIncenseMaterial(clock: THREE.UniformNode<"float", number>): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const p = positionLocal;
  const colour = attribute<"vec3">("color", "vec3");
  const ember = attribute<"float">("ember", "float");
  const mottle = noise3(p.mul(38).add(vec3(2.1, 0.4, 6.6))).mul(0.18).add(noise3(p.mul(140).add(vec3(7.3, 3.3, 1.1))).mul(0.1)).add(1);
  // Burnt bits and the red of old stems in the ash.
  const flecks = smoothstep(0.55, 0.7, noise3(p.mul(90).add(vec3(4.4, 8.8, 2.2))));
  material.colorNode = colour.mul(mottle).mul(float(1).sub(flecks.mul(0.5)));
  // The ash lies in soft lumps where sticks were pushed in and pulled out; the sticks themselves are too thin for it to show.
  const lumps = noise3(p.mul(26).add(vec3(0.7, 3.1, 5.2))).mul(0.0022).add(noise3(p.mul(85).add(vec3(6.4, 1.2, 0.3))).mul(0.0007));
  material.normalNode = bumpNormal(lumps);
  const flicker = noise3(vec3(p.x.mul(60), p.z.mul(60), clock.mul(1.3))).mul(0.3).add(0.85);
  material.emissiveNode = EMBER.mul(ember).mul(flicker);
  return material;
}

// --- The smoke ----------------------------------------------------------------------------------

/** The puffs of smoke over the censer and how they move. Speeds in metres a second, times in seconds, sizes in metres. */
const SMOKE = {
  /** How many puffs, and how long each lasts. */
  puffs: 168,
  life: 13,
  /** How fast it rises once cooled, and how much faster it starts, the difference dying away over `cool` seconds. */
  rise: 0.36,
  lift: 0.4,
  cool: 2.2,
  /** How fast the breeze carries it at the height of a gust, out past the shelter of the bowl. */
  breeze: 0.6,
  /** How big a puff is as it leaves the threads (half its width), and how much it grows. */
  size: 0.11,
  grow: 0.085,
  /** How thick a puff would be at no size: its share of what is behind it hidden (see `placePuff`). */
  thick: 1.6,
} as const;
/** The threads of smoke straight off the burning bundles: points along each, and how long each runs before breaking up, metres. */
const THREAD = { points: 26, length: 0.5 } as const;
/** Farther than these from the censer, metres, the smoke and its threads are too small to see and are not drawn. */
const SMOKE_SEEN = 420;
const THREADS_SEEN = 18;
/** The share of the light falling on the smoke that it scatters, a little more of the blue, as fine smoke does; linear RGB. */
const SMOKE_COLOUR = vec3(0.74, 0.77, 0.82);
/**
 * How strongly the smoke scatters the scenery's light forward (Henyey-Greenstein's g): seen with that light beyond
 * it, the plume shines; seen with it behind the eye, it is lit mostly by the sky.
 */
const LIGHT_FORWARD = 0.5;
/**
 * Smoke in the sun's beam through the arch, looking straight toward the sun: the light it scatters toward the eye,
 * linear RGB; how strongly it scatters forward (Henyey-Greenstein's g) and the share it scatters every way.
 */
const SMOKE_SUN = vec3(2.6, 1.8, 0.95);
const FORWARD = 0.62;
const EVERY_WAY = 0.12;
/** The shader's clock starts again after this many seconds, so that it stays exact however long the page is open. */
const CLOCK_WRAP = 600;

/**
 * Offerings, three sticks at a time that the walker plants and lights (WalkToPlane.incense): how many can burn at once
 * (another takes the place of the one lit longest ago), how long one burns before it goes out, seconds, and how much
 * incense a fresh stick has above its red stem, metres. Real sticks burn for half an hour or so; these burn about ten
 * times as fast, so that a visitor who waits a minute sees them shorten.
 */
const OFFERINGS = 6;
const BURN = 300;
const FRESH = 0.26;
/** The red stem of every stick, below its incense, metres. */
const STEM_LENGTH = 0.07;
/** Puffs of smoke for each offering, on top of SMOKE.puffs, and all of them together. */
const OFFERING_PUFFS = 24;
const ALL_PUFFS = SMOKE.puffs + OFFERINGS * OFFERING_PUFFS;

/** Random numbers for one puff in one round of its life, the same every time it is asked: from its number, the round and which. */
function hash(puff: number, round: number, which: number): number {
  let h = Math.imul(puff + 1, 0x9e3779b1) ^ Math.imul(round + 7, 0x85ebca77) ^ Math.imul(which + 13, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export interface GateCenserOptions {
  /** Whether the world's sun casts shadows. */
  castShadow: boolean;
  /** The sky, which the bronze mirrors. */
  sky: Sky;
  /** Toward the sun in the world, as the sky has it: the smoke lights up where it rises into the sun's beam through the arch. */
  sun: THREE.Vector3;
  /** The light the scenery is lit by, and toward it in the world; and the light from the sky and the ground. The smoke scatters both. */
  light: THREE.DirectionalLight;
  toLight: THREE.Vector3;
  ambient: THREE.HemisphereLight;
  /** Random numbers from 0 up to 1, the same every time for the same seed: where the incense stands. */
  random: () => number;
}

export interface GateCenser {
  /** The bronze, the incense and the smoke, in the gate's frame. */
  readonly group: THREE.Group;
  /** The bronze's material, for the frame study; and the smoke's. */
  readonly bronze: THREE.MeshStandardNodeMaterial;
  readonly smoke: readonly THREE.Material[];
  /** Once a frame. `time` is the sim's clock, seconds; `camera` is the camera's place in the gate's frame (y in world metres). */
  update(time: number, camera: { x: number; y: number; z: number }): void;
  /** The walker offers incense: three sticks are planted in the ash, lit, as the clock stood at the last frame. */
  light(): void;
  dispose(): void;
}

/** Builds the censer, its incense and its smoke. */
export function createGateCenser(options: GateCenserOptions): GateCenser {
  const group = new THREE.Group();
  group.name = "gate-censer";
  const clock = uniform(0);

  // --- The bronze ---
  const builder = new BronzeBuilder();
  buildBody(builder);
  for (const angle of LEG_ANGLES) buildLeg(builder, angle);
  buildEar(builder, angleOf(0));
  buildEar(builder, angleOf(0.5));
  const bronzeGeometry = builder.build();
  bronzeGeometry.computeBoundingSphere();
  const canvas = paintPatterns();
  const patterns = canvas ? new THREE.CanvasTexture<HTMLCanvasElement>(canvas) : null;
  if (patterns) {
    // The canvas holds amounts, not colours.
    patterns.colorSpace = THREE.NoColorSpace;
    patterns.anisotropy = 8;
    patterns.generateMipmaps = true;
    patterns.minFilter = THREE.LinearMipmapLinearFilter;
    patterns.wrapS = THREE.RepeatWrapping;
  }
  const bronze = createBronzeMaterial(options.sky, patterns);
  bronze.name = "gate censer";
  const vessel = new THREE.Mesh(bronzeGeometry, bronze);
  vessel.name = "gate-censer";
  vessel.castShadow = options.castShadow;
  vessel.receiveShadow = true;
  group.add(vessel);

  // --- The incense ---
  const incense = buildIncense(options.random);
  const incenseMaterial = createIncenseMaterial(clock);
  incenseMaterial.name = "gate censer incense";
  const sticks = new THREE.Mesh(incense.geometry, incenseMaterial);
  sticks.name = "gate-censer-incense";
  sticks.receiveShadow = true;
  group.add(sticks);
  const bundles = incense.bundles;

  // --- Offerings: the walker's own sticks, drawn with the incense's material, rewritten as they burn down ---
  const spots = offeringSpots(bundles);
  const offeringCorners = OFFERINGS * 3 * BURNING_BANDS * STICK_SIDES;
  const offeringPositions = new Float32Array(offeringCorners * 3);
  const offeringNormals = new Float32Array(offeringCorners * 3);
  const offeringColours = new Float32Array(offeringCorners * 3);
  const offeringEmbers = new Float32Array(offeringCorners);
  const offeringIndex: number[] = [];
  for (let stick = 0; stick < OFFERINGS * 3; stick++) {
    for (let band = 0; band + 1 < BURNING_BANDS; band++) {
      for (let i = 0; i < STICK_SIDES; i++) {
        const a = (stick * BURNING_BANDS + band) * STICK_SIDES + i;
        const b = (stick * BURNING_BANDS + band) * STICK_SIDES + ((i + 1) % STICK_SIDES);
        offeringIndex.push(a, b, b + STICK_SIDES, a, b + STICK_SIDES, a + STICK_SIDES);
      }
    }
  }
  const offeringGeometry = new THREE.BufferGeometry();
  const changing = (array: Float32Array, size: number) => new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
  offeringGeometry.setAttribute("position", changing(offeringPositions, 3));
  offeringGeometry.setAttribute("normal", changing(offeringNormals, 3));
  offeringGeometry.setAttribute("color", changing(offeringColours, 3));
  offeringGeometry.setAttribute("ember", changing(offeringEmbers, 1));
  offeringGeometry.setIndex(offeringIndex);
  offeringGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(CENSER.x, BOTTOM + ASH + 0.15, CENSER.z), 0.75);
  const offered = new THREE.Mesh(offeringGeometry, incenseMaterial);
  offered.name = "gate-censer-offerings";
  offered.receiveShadow = true;
  offered.visible = false;
  group.add(offered);

  /** An offering in the ash: when it was lit, its three sticks, where its smoke leaves it now, and how old it was last drawn. */
  interface Offering {
    lit: number;
    sticks: { foot: Point; dir: Point; incense: number }[];
    tip: THREE.Vector3;
    drawn: number;
  }
  const offerings: (Offering | null)[] = Array.from({ length: OFFERINGS }, () => null);
  /** How many offerings have been made, each planted a little differently; and the sim's clock at the last frame, seconds. */
  let made = 0;
  let now = 0;

  /** Writes offering `k` into the offerings' mesh as it is `age` seconds after it was lit. */
  const drawOffering = (k: number, offering: Offering, age: number) => {
    const burnt = Math.min(1, age / BURN);
    // The tips flare as they catch and settle to a steady glow; burnt down to the stem, they are out.
    const glow = burnt >= 1 ? 0 : 1 + 1.2 * Math.exp(-age / 6);
    offering.sticks.forEach((stick, s) => {
      const left = stick.incense * (1 - burnt);
      const across = acrossStick(stick.dir);
      stickBands(STEM_LENGTH, left, true).forEach(([along, r, colour, ember], band) => {
        for (let i = 0; i < STICK_SIDES; i++) {
          const corner = ((k * 3 + s) * BURNING_BANDS + band) * STICK_SIDES + i;
          const [p, n] = ringPoint(stick.foot, stick.dir, across, along, r, (i / STICK_SIDES) * Math.PI * 2);
          offeringPositions.set(p, corner * 3);
          offeringNormals.set(n, corner * 3);
          offeringColours.set(colour, corner * 3);
          offeringEmbers[corner] = ember * glow;
        }
      });
      if (s === 1) offering.tip.copy(stickTip(stick.foot, stick.dir, STEM_LENGTH, left));
    });
    offering.drawn = age;
    for (const name of ["position", "normal", "color", "ember"]) offeringGeometry.getAttribute(name).needsUpdate = true;
  };

  // --- The smoke: puffs ---
  const puffGeometry = new THREE.BufferGeometry();
  const puffPositions = new Float32Array(ALL_PUFFS * 4 * 3);
  const puffUv = new Float32Array(ALL_PUFFS * 4 * 2);
  const puffData = new Float32Array(ALL_PUFFS * 4 * 4);
  const puffIndex: number[] = [];
  for (let p = 0; p < ALL_PUFFS; p++) {
    puffUv.set([0, 0, 1, 0, 1, 1, 0, 1], p * 8);
    const a = p * 4;
    puffIndex.push(a, a + 1, a + 2, a, a + 2, a + 3);
  }
  puffGeometry.setAttribute("position", new THREE.BufferAttribute(puffPositions, 3));
  puffGeometry.setAttribute("uv", new THREE.BufferAttribute(puffUv, 2));
  puffGeometry.setAttribute("puff", new THREE.BufferAttribute(puffData, 4));
  puffGeometry.setIndex(puffIndex);
  // Never left out of the view: the smoke drifts too far for a fixed bound, and is a single draw.
  puffGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(CENSER.x, FOOT + 3, CENSER.z + 3), 12);

  // Toward the sun in the gate's frame.
  const cosH = Math.cos(HEADING);
  const sinH = Math.sin(HEADING);
  const sun = new THREE.Vector3(options.sun.x * cosH - options.sun.z * sinH, options.sun.y, options.sun.x * sinH + options.sun.z * cosH).normalize();
  const sunWorld = uniform(options.sun.clone().normalize());

  // The light the smoke scatters toward the eye, worked out here rather than by three's lights: smoke is not a surface
  // with a side toward the light, it lights up through, most of all seen against the light. From all round, the sky's
  // light and the ground's, as a white thing in the open takes it (three's hemisphere light, its irradiance over pi);
  // and the scenery's light, by the angle between it and the eye's line.
  const ambientLight = uniform(new THREE.Vector3());
  const keyLight = uniform(new THREE.Vector3());
  const toLight = uniform(options.toLight.clone().normalize());
  const lightSmoke = (look: THREE.Node<"vec3">): THREE.Node<"vec3"> => {
    const facing = dot(look, toLight);
    const phase = float(1 - LIGHT_FORWARD ** 2).div(float(1 + LIGHT_FORWARD ** 2).sub(facing.mul(2 * LIGHT_FORWARD)).pow(1.5));
    return SMOKE_COLOUR.mul(ambientLight.add(keyLight.mul(phase.mul(1 / (4 * Math.PI)))));
  };
  const lights = () => {
    const { ambient, light } = options;
    const sky = ambient.color;
    const ground = ambient.groundColor;
    ambientLight.value.set(sky.r + ground.r, sky.g + ground.g, sky.b + ground.b).multiplyScalar(ambient.intensity / (2 * Math.PI));
    keyLight.value.set(light.color.r, light.color.g, light.color.b).multiplyScalar(light.intensity);
  };
  lights();

  const puffMaterial = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  puffMaterial.name = "gate censer smoke";
  {
    const uv = attribute<"vec2">("uv", "vec2");
    const data = attribute<"vec4">("puff", "vec4");
    const off = length(uv.sub(0.5)).mul(2);
    const soft = float(1).sub(smoothstep(0.1, 1, off));
    // Soft patches, and thin sheets and curls in them: a noise's lines of nought, bent by another noise, as smoke
    // turning over draws itself out into sheets. The sheets blur away as a puff spreads (its size is `data.w`), the
    // smoke thinning to a haze, without the puff getting any thicker for it (0.25 is about the sheets' mean).
    const q = vec3(uv.mul(2.4).add(data.y.mul(17.3)), data.y.mul(5.1).add(clock.mul(0.035)));
    const wisps = noise3(q).mul(0.5).add(0.5);
    const bend = noise3(q.mul(0.7).add(vec3(5.2, 0.6, 2.9)));
    const strands = float(1).sub(abs(noise3(q.mul(1.9).add(vec3(bend.mul(0.9), bend.mul(-0.6), 1.7))))).pow(4);
    const sheets = float(0.75).sub(smoothstep(0.2, 0.9, data.w).mul(0.45));
    const sheeted = strands.mul(sheets).add(sheets.oneMinus()).div(sheets.mul(0.25).add(sheets.oneMinus())).mul(0.44);
    const density = soft.mul(wisps.mul(0.6).add(0.4)).mul(sheeted);
    puffMaterial.opacityNode = density.mul(data.x).clamp(0, 0.95);
    const look = positionWorld.sub(cameraPosition).normalize();
    // In the sun's beam, the light it scatters toward the eye: most looking toward the sun.
    const toSun = dot(look, sunWorld);
    const forward = float((1 - FORWARD) ** 2)
      .div(float(1 + FORWARD * FORWARD).sub(toSun.mul(2 * FORWARD)))
      .pow(1.5);
    // (Thicker smoke scatters more of it, so the lit plume keeps its sheets and curls instead of glowing flat.)
    const beam = SMOKE_SUN.mul(data.z).mul(forward.mul(1 - EVERY_WAY).add(EVERY_WAY)).mul(density.mul(1.4).add(0.15).min(1.6));
    puffMaterial.colorNode = lightSmoke(look).add(beam);
  }
  const puffs = new THREE.Mesh(puffGeometry, puffMaterial);
  puffs.name = "gate-censer-smoke";
  puffs.renderOrder = 3;
  puffs.frustumCulled = false;
  group.add(puffs);

  // --- The smoke: threads ---
  const threadGeometry = new THREE.BufferGeometry();
  // One off each of the censer's own bundles, and one off each offering's.
  const threadCount = bundles.length + OFFERINGS;
  const threadPositions = new Float32Array(threadCount * THREAD.points * 2 * 3);
  const threadUv = new Float32Array(threadCount * THREAD.points * 2 * 2);
  const threadFade = new Float32Array(threadCount * THREAD.points * 2);
  const threadIndex: number[] = [];
  for (let t = 0; t < threadCount; t++) {
    for (let k = 0; k < THREAD.points; k++) {
      const a = (t * THREAD.points + k) * 2;
      threadUv.set([k / (THREAD.points - 1), 0, k / (THREAD.points - 1), 1], a * 2);
      if (k + 1 < THREAD.points) threadIndex.push(a, a + 2, a + 3, a, a + 3, a + 1);
    }
  }
  threadGeometry.setAttribute("position", new THREE.BufferAttribute(threadPositions, 3));
  threadGeometry.setAttribute("uv", new THREE.BufferAttribute(threadUv, 2));
  threadGeometry.setAttribute("fade", new THREE.BufferAttribute(threadFade, 1));
  threadGeometry.setIndex(threadIndex);
  threadGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(CENSER.x, BOTTOM + BODY_TOP + 0.2, CENSER.z), 1.2);
  const threadMaterial = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  threadMaterial.name = "gate censer threads";
  {
    const uv = attribute<"vec2">("uv", "vec2");
    const fade = attribute<"float">("fade", "float");
    // Thickest down its middle, and broken along its length into strands that run up it with the smoke.
    const across = uv.y.sub(0.5).mul(2);
    const core = float(1).sub(smoothstep(0.0, 1.0, abs(across)));
    const strands = noise3(vec3(uv.x.mul(9).sub(clock.mul(1.6)), across.mul(1.5), fade.mul(0.0))).mul(0.5).add(0.5);
    threadMaterial.opacityNode = core.mul(core).mul(strands.mul(0.6).add(0.4)).mul(fade).clamp(0, 0.9);
    threadMaterial.colorNode = lightSmoke(positionWorld.sub(cameraPosition).normalize());
  }
  const threads = new THREE.Mesh(threadGeometry, threadMaterial);
  threads.name = "gate-censer-threads";
  threads.renderOrder = 3;
  group.add(threads);

  // --- Each frame ---
  const across = [WIND[1], -WIND[0]] as const;
  const order = Array.from({ length: ALL_PUFFS }, (_, i) => i);
  const centres = new Float32Array(ALL_PUFFS * 3);
  const sizes = new Float32Array(ALL_PUFFS);
  const fades = new Float32Array(ALL_PUFFS);
  const seeds = new Float32Array(ALL_PUFFS);
  const beams = new Float32Array(ALL_PUFFS);
  const spins = new Float32Array(ALL_PUFFS);
  const distances = new Float32Array(ALL_PUFFS);
  const toCamera = new THREE.Vector3();
  const right = new THREE.Vector3();
  const upward = new THREE.Vector3();
  const vertical = new THREE.Vector3(0, 1, 0);
  const point = new THREE.Vector3();

  /**
   * How much of the sun's beam through the arch reaches a point in the gate's frame, 0 to 1: the line from it toward
   * the sun must clear the top of the stairs (beyond which the floor is level and the line only climbs) and pass
   * through both mouths' openings.
   */
  const sunlit = (x: number, y: number, z: number): number => {
    if (sun.z > -0.05 || z <= FLOOR.south) return 0;
    const atTop = y + (sun.y * (FLOOR.south - z)) / sun.z;
    let lit = smooth(FLOOR.y - 0.3, FLOOR.y + 0.9, atTop);
    for (const mouth of [PASSAGE.south, PASSAGE.north]) {
      const t = (mouth - z) / sun.z;
      lit *= 1 - smooth(0, 4, outsideOpening(x + sun.x * t, y + sun.y * t));
    }
    return lit;
  };

  /**
   * Where puff `p` is at `time`, and how big and how thick it is, into the arrays above. The censer's own puffs come
   * first, each off one of its bundles in turn; then each offering's, which come only while it burns, so that the
   * smoke of sticks just lit climbs up from them.
   */
  const placePuff = (p: number, time: number) => {
    const own = p < SMOKE.puffs;
    const index = own ? p : (p - SMOKE.puffs) % OFFERING_PUFFS;
    const offset = (index / (own ? SMOKE.puffs : OFFERING_PUFFS)) * SMOKE.life + hash(p, 0, 0) * 0.6;
    const t = time + offset;
    const round = Math.floor(t / SMOKE.life);
    const age = t - round * SMOKE.life;
    const share = age / SMOKE.life;
    const r = (k: number) => hash(p, round, k);
    const born = time - age;
    let tip: THREE.Vector3;
    let strength = 1;
    if (own) {
      tip = bundles[Math.floor(r(1) * bundles.length) % bundles.length].tip;
    } else {
      const offering = offerings[Math.floor((p - SMOKE.puffs) / OFFERING_PUFFS)];
      const since = offering ? born - offering.lit : -1;
      if (!offering || since < 0 || since > BURN) {
        // Nothing yet, or no longer: nothing to draw.
        centres.set([CENSER.x, BOTTOM, CENSER.z], p * 3);
        sizes[p] = 0;
        fades[p] = 0;
        seeds[p] = 0;
        spins[p] = 0;
        beams[p] = 0;
        return;
      }
      tip = offering.tip;
      // As much smoke as one of the censer's own bundles sends up, and more while the incense is fresh.
      strength = (SMOKE.puffs / bundles.length / OFFERING_PUFFS) * (1 + 0.8 * Math.exp(-since / 20));
    }
    // Up: fast while hot, then steadily, each puff at its own pace.
    const rise = SMOKE.lift * SMOKE.cool * (1 - Math.exp(-age / SMOKE.cool)) + SMOKE.rise * age * (0.8 + 0.4 * r(2));
    // Down the wind once out of the bowl, by as much of a gust as there was while it rose.
    const sheltered = Math.max(0, age - 1.2 * (1 - Math.exp(-age / 1.2)));
    const blow = SMOKE.breeze * (0.3 + 0.7 * gust(CENSER.x, CENSER.z, time - age * 0.5)) * sheltered;
    // The whole column meanders slowly from side to side, so that it rises as a gently bending line.
    const meander = (0.22 * Math.sin(born * 0.31 + 1.3) + 0.15 * Math.sin(born * 0.73 + 4.1)) * Math.min(1, age / 3);
    // And each puff wanders more as it goes, as the smoke turns over.
    const wander = 0.02 + 0.075 * age ** 0.9;
    const wx = wander * Math.sin(age * (0.6 + 0.5 * r(3)) + r(4) * 6.3);
    const wz = wander * Math.sin(age * (0.5 + 0.5 * r(5)) + r(6) * 6.3);
    const x = tip.x + WIND[0] * blow + across[0] * meander + wx;
    const y = tip.y + 0.3 + rise;
    const z = tip.z + WIND[1] * blow + across[1] * meander + wz;
    const size = SMOKE.size + SMOKE.grow * age ** 0.9 * (0.85 + 0.3 * r(7));
    // Thick as it leaves the threads, thinning as it spreads, gone at the end of its life. The smoke in a puff is
    // spread over its area, and the column holds more puffs side by side the wider they grow, so its thickness falls
    // off a little faster than the square of the puff's size.
    const fade = strength * SMOKE.thick * smooth(0, 0.45, age) * (1 - share) ** 0.7 * (0.18 / (0.18 + size)) ** 1.6;
    centres[p * 3] = x;
    centres[p * 3 + 1] = y;
    centres[p * 3 + 2] = z;
    sizes[p] = size;
    fades[p] = fade;
    seeds[p] = r(8) * 10;
    spins[p] = r(9) * 6.3 + (r(10) - 0.5) * 0.5 * age;
    beams[p] = sunlit(x, y, z);
  };

  offerStudy("gate life", "hidden", [puffMaterial, threadMaterial]);

  return {
    group,
    bronze,
    smoke: [puffMaterial, threadMaterial],
    light() {
      // The first place free or burnt out, or failing that the one lit longest ago.
      let k = offerings.findIndex((offering) => !offering || now - offering.lit >= BURN);
      if (k < 0) k = offerings.reduce((oldest, offering, i) => ((offering?.lit ?? 0) < (offerings[oldest]?.lit ?? 0) ? i : oldest), 0);
      const [x, z] = spots[k];
      const seed = made++;
      // Three, fanned a little, leaning a little away from the hand that planted them from the front, each its own way.
      const sticks = [0, 1, 2].map((s) => ({
        foot: [x + (s - 1) * 0.006, ashAt(x, z) - 0.02, z + (s - 1) * 0.004] as Point,
        dir: normalise([(s - 1) * 0.05 + (hash(seed, s, 1) - 0.5) * 0.06, 1, -0.06 + (hash(seed, s, 2) - 0.5) * 0.06]),
        incense: FRESH + (hash(seed, s, 3) - 0.5) * 0.012,
      }));
      const offering: Offering = { lit: now, sticks, tip: new THREE.Vector3(), drawn: 0 };
      offerings[k] = offering;
      drawOffering(k, offering, 0);
      offered.visible = true;
    },
    update(time, camera) {
      now = time;
      const away = Math.hypot(camera.x - CENSER.x, camera.z - CENSER.z);
      const shown = away < SMOKE_SEEN;
      puffs.visible = shown;
      threads.visible = away < THREADS_SEEN;
      if (!shown) return;
      clock.value = time % CLOCK_WRAP;
      lights();

      // The offerings burn down: drawn again each frame while their tips flare, then whenever they are a millimetre
      // shorter, until they are out. (A clock that has gone back starts them again.)
      offerings.forEach((offering, k) => {
        if (!offering) return;
        if (time < offering.lit) offering.lit = time;
        const age = Math.min(BURN, time - offering.lit);
        if (offering.drawn >= BURN && age >= BURN) return;
        if (age < 30 || age >= BURN || (age - offering.drawn) * (FRESH / BURN) > 0.001 || age < offering.drawn) drawOffering(k, offering, age);
      });

      // The puffs, drawn farthest first, so that each lies over those behind it.
      for (let p = 0; p < ALL_PUFFS; p++) {
        placePuff(p, time);
        distances[p] = Math.hypot(camera.x - centres[p * 3], camera.y - centres[p * 3 + 1], camera.z - centres[p * 3 + 2]);
      }
      order.sort((a, b) => distances[b] - distances[a]);
      order.forEach((p, slot) => {
        point.set(centres[p * 3], centres[p * 3 + 1], centres[p * 3 + 2]);
        toCamera.set(camera.x - point.x, camera.y - point.y, camera.z - point.z).normalize();
        right.crossVectors(vertical, toCamera).normalize();
        upward.crossVectors(toCamera, right);
        const size = sizes[p];
        // A puff the camera is in or right against would cover the view in a blur: it thins away as the camera nears.
        const near = size > 0 ? smooth(0.3, 0.3 + size * 1.6, distances[p]) : 0;
        const spin = spins[p];
        const c = Math.cos(spin);
        const s = Math.sin(spin);
        for (let k = 0; k < 4; k++) {
          const sx = k === 0 || k === 3 ? -1 : 1;
          const sy = k < 2 ? -1 : 1;
          // The corner, turned by the puff's spin in the plane facing the camera.
          const u = sx * c - sy * s;
          const v = sx * s + sy * c;
          const at = (slot * 4 + k) * 3;
          puffPositions[at] = point.x + (right.x * u + upward.x * v) * size;
          puffPositions[at + 1] = point.y + (right.y * u + upward.y * v) * size;
          puffPositions[at + 2] = point.z + (right.z * u + upward.z * v) * size;
          const d = (slot * 4 + k) * 4;
          puffData[d] = fades[p] * near;
          puffData[d + 1] = seeds[p];
          puffData[d + 2] = beams[p];
          puffData[d + 3] = size;
        }
      });
      puffGeometry.attributes.position.needsUpdate = true;
      puffGeometry.attributes.puff.needsUpdate = true;

      // The threads: each wavers more the higher it gets, the waves running up it as the smoke does, and leans
      // down the wind toward its top.
      if (threads.visible) {
        const blow = 0.3 + 0.7 * gust(CENSER.x, CENSER.z, time);
        for (let t = 0; t < threadCount; t++) {
          let tip: THREE.Vector3;
          let strength = 1;
          if (t < bundles.length) {
            tip = bundles[t].tip;
          } else {
            const offering = offerings[t - bundles.length];
            const age = offering ? time - offering.lit : -1;
            if (!offering || age < 0 || age >= BURN) {
              // No sticks here burning: the thread is drawn as nothing.
              threadPositions.fill(0, t * THREAD.points * 6, (t + 1) * THREAD.points * 6);
              threadFade.fill(0, t * THREAD.points * 2, (t + 1) * THREAD.points * 2);
              continue;
            }
            tip = offering.tip;
            // It rises as the tips catch, thicker while the incense is fresh, and thins away as they go out.
            strength = smooth(0, 1.5, age) * (1 + 0.6 * Math.exp(-age / 20)) * (1 - smooth(BURN - 12, BURN, age));
          }
          const phase = t * 2.39;
          let previousX = tip.x;
          let previousY = tip.y;
          let previousZ = tip.z;
          for (let k = 0; k < THREAD.points; k++) {
            const along = k / (THREAD.points - 1);
            const height = along * THREAD.length;
            const sway = 0.003 + 0.05 * along * along;
            const wave = Math.sin(height * 15 - time * 5.2 + phase) + 0.45 * Math.sin(height * 31 - time * 9.1 + phase * 1.7);
            const wave2 = Math.sin(height * 12 - time * 4.3 + phase * 0.6 + 1.9);
            const lean = 0.12 * blow * along * along;
            const x = tip.x + across[0] * sway * wave + WIND[0] * lean + WIND[0] * sway * 0.5 * wave2;
            const y = tip.y + height;
            const z = tip.z + across[1] * sway * wave + WIND[1] * lean + WIND[1] * sway * 0.5 * wave2;
            // Across the thread, facing the camera.
            const dx = k === 0 ? 0 : x - previousX;
            const dy = k === 0 ? 1 : y - previousY;
            const dz = k === 0 ? 0 : z - previousZ;
            toCamera.set(camera.x - x, camera.y - y, camera.z - z).normalize();
            right.set(dy * toCamera.z - dz * toCamera.y, dz * toCamera.x - dx * toCamera.z, dx * toCamera.y - dy * toCamera.x).normalize();
            const half = 0.003 + 0.03 * along ** 1.4;
            const a = (t * THREAD.points + k) * 2;
            threadPositions.set([x - right.x * half, y - right.y * half, z - right.z * half, x + right.x * half, y + right.y * half, z + right.z * half], a * 3);
            const fade = strength * 0.5 * smooth(0, 0.06, along) * (1 - along) ** 1.4 * (1 - smooth(THREADS_SEEN * 0.5, THREADS_SEEN, away));
            threadFade[a] = fade;
            threadFade[a + 1] = fade;
            previousX = x;
            previousY = y;
            previousZ = z;
          }
        }
        threadGeometry.attributes.position.needsUpdate = true;
        threadGeometry.attributes.fade.needsUpdate = true;
      }
    },
    dispose() {
      bronzeGeometry.dispose();
      bronze.dispose();
      patterns?.dispose();
      incense.geometry.dispose();
      incenseMaterial.dispose();
      offeringGeometry.dispose();
      puffGeometry.dispose();
      puffMaterial.dispose();
      threadGeometry.dispose();
      threadMaterial.dispose();
    },
  };
}
