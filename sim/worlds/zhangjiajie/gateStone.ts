import * as THREE from "three/webgpu";
import { abs, attribute, clamp, float, fwidth, length, max, mix, normalGeometry, positionLocal, smoothstep, step, texture, vec2, vec3 } from "three/tsl";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { noise3, noise3At } from "../../atmosphere/noise";
import { PLAZA, STONE } from "./gate";
import { createMultiplyMaterial } from "./gateMaterials";
import { bumpNormal } from "../../atmosphere/bump";

/**
 * The inscribed stone on the plaza (see STONE in gate.ts): a boulder of dark grey stone with 天门 ("Heaven's Gate")
 * cut into its face in a regular brush hand and gilded, as the wall at the foot of the real stairway has its name
 * in gold, and a red seal below. Scenic places in China set up such stones at their gates, and visitors stop
 * beside them for a photograph.
 *
 * The characters are drawn once, with a brush of our own, onto a small canvas (no font is needed, so they look the
 * same on every machine): the brush is an ellipse leaning from the upper left to the lower right, as the tip of a
 * brush held upright leaves it, run along a curve through points given with the width pressed at each, so that a
 * stroke goes in with a slanted press, thins along its length and is pressed down again at its end. The canvas is
 * blurred a little, so that its value falls through one half exactly at a stroke's edge; the stone's shader cuts
 * the edge there sharply however near the camera comes, and takes the blurred value as it is from farther off,
 * where it is the share of the pixel the strokes cover.
 */

type FloatNode = THREE.Node<"float">;
export type Stroke = readonly (readonly [x: number, y: number, width: number])[];

/** 天: strokes as runs of points [x, y, width pressed] in a box one character wide, y down. */
export const TIAN: readonly Stroke[] = [
  // The short top stroke: the brush's tip in at the upper left, pressed, drawn along rising a little, pressed down into the end.
  [[0.292, 0.205, 0.016], [0.31, 0.224, 0.07], [0.345, 0.226, 0.05], [0.5, 0.215, 0.045], [0.645, 0.201, 0.047], [0.682, 0.199, 0.058], [0.708, 0.21, 0.074], [0.712, 0.226, 0.05], [0.7, 0.233, 0.02]],
  // The long stroke across.
  [[0.105, 0.448, 0.018], [0.126, 0.468, 0.074], [0.165, 0.47, 0.053], [0.5, 0.457, 0.047], [0.81, 0.438, 0.049], [0.852, 0.435, 0.06], [0.882, 0.447, 0.078], [0.886, 0.465, 0.052], [0.872, 0.474, 0.02]],
  // Down from the top stroke and sweeping away to the lower left.
  [[0.49, 0.19, 0.02], [0.503, 0.215, 0.085], [0.505, 0.27, 0.078], [0.501, 0.4, 0.075], [0.49, 0.52, 0.07], [0.455, 0.638, 0.06], [0.378, 0.755, 0.047], [0.26, 0.856, 0.028], [0.128, 0.918, 0.005]],
  // Out from where they cross to the lower right, swelling, and drawn off flat to the right.
  [[0.513, 0.498, 0.022], [0.56, 0.558, 0.036], [0.632, 0.648, 0.052], [0.712, 0.738, 0.072], [0.782, 0.808, 0.092], [0.834, 0.85, 0.088], [0.885, 0.874, 0.056], [0.945, 0.888, 0.008]],
];

/** 门, the same way. */
export const MEN: readonly Stroke[] = [
  // The dot at the top left.
  [[0.19, 0.068, 0.02], [0.215, 0.094, 0.056], [0.252, 0.142, 0.08], [0.27, 0.18, 0.07], [0.262, 0.2, 0.036]],
  // The upright on the left, ending round.
  [[0.196, 0.25, 0.018], [0.214, 0.268, 0.084], [0.221, 0.31, 0.068], [0.221, 0.6, 0.064], [0.223, 0.88, 0.068], [0.223, 0.922, 0.058], [0.218, 0.94, 0.026]],
  // Across the top, turning down at a pressed shoulder...
  [[0.33, 0.198, 0.016], [0.35, 0.216, 0.066], [0.39, 0.217, 0.048], [0.6, 0.208, 0.044], [0.775, 0.198, 0.048], [0.81, 0.194, 0.06], [0.838, 0.208, 0.084]],
  // ...down the right side...
  [[0.838, 0.208, 0.084], [0.824, 0.262, 0.074], [0.818, 0.45, 0.068], [0.818, 0.7, 0.068], [0.818, 0.86, 0.072], [0.814, 0.895, 0.078]],
  // ...pressed at the foot and flicked up to the left.
  [[0.814, 0.895, 0.078], [0.79, 0.89, 0.06], [0.752, 0.866, 0.034], [0.716, 0.842, 0.006]],
];

/** The seal: 山 ("mountain") left standing in a red square, squared off as a seal-carver cuts it. Lines from point to point, in a box one seal wide. */
const SEAL_CUT: readonly (readonly [number, number])[][] = [
  [[0.5, 0.2], [0.5, 0.78]],
  [[0.22, 0.4], [0.22, 0.78], [0.78, 0.78], [0.78, 0.4]],
];
const SEAL_LINE = 0.1;

/** The brush's footprint: its length and breadth for each unit of width pressed, and how it leans. */
const BRUSH = { long: 0.65, short: 0.39, lean: Math.PI / 4 } as const;

/**
 * Where the inscription is cut, in the stone's own frame (x across its face to the right as one looks at it, y up from
 * the plaza, metres): the canvas covers this rectangle of the face. The two characters stand one above the other,
 * EM high each with a little between, a touch right of the middle, and the seal sits low on the left.
 */
const FACE = { left: -0.62, right: 0.62, top: 2.84, bottom: 0.8 } as const;
const EM = 0.92;
const CHARACTERS = [
  { strokes: TIAN, x: -0.38, y: 2.8 },
  { strokes: MEN, x: -0.38, y: 2.8 - EM - 0.07 },
] as const;
const SEAL = { x: -0.6, y: 1.12, size: 0.19 } as const;
/** Pixels of canvas to a metre of the face, and how far the strokes are blurred, pixels. */
const PER_METRE = 412;
const BLUR = 3;

/** How deep the strokes are cut, metres. */
const CUT = 0.012;
/** The gilding, the seal's red, and the stone, linear RGB. */
const GOLD = vec3(0.6, 0.38, 0.085);
const RED = vec3(0.42, 0.035, 0.025);
const STONE_DARK = vec3(0.12, 0.117, 0.11);
const STONE_LIGHT = vec3(0.33, 0.32, 0.3);
/** What iron stains do to the stone's colour where they are strongest. */
const RUST = vec3(1.12, 0.84, 0.6);
const LICHEN = vec3(0.4, 0.42, 0.36);
const LICHEN_DARK = vec3(0.035, 0.035, 0.03);
const LICHEN_YELLOW = vec3(0.38, 0.28, 0.09);
const MOSS = vec3(0.05, 0.075, 0.025);

/** A point on a Catmull-Rom curve through four points, `t` of the way from the second to the third. */
function catmull(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], t: number): number[] {
  const t2 = t * t;
  const t3 = t2 * t;
  return b.map((_, k) => 0.5 * (2 * b[k] + (-a[k] + c[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * t3));
}

/** Presses the brush along a stroke, `size` pixels to a character, its box's top left at (x0, y0). */
export function brush(context: CanvasRenderingContext2D, stroke: Stroke, x0: number, y0: number, size: number): void {
  const dab = (x: number, y: number, w: number) => {
    context.beginPath();
    context.ellipse(x0 + x * size, y0 + y * size, Math.max(0.3, w * size * BRUSH.long), Math.max(0.3, w * size * BRUSH.short), BRUSH.lean, 0, Math.PI * 2);
    context.fill();
  };
  for (let i = 0; i < stroke.length - 1; i++) {
    const a = stroke[Math.max(0, i - 1)];
    const b = stroke[i];
    const c = stroke[i + 1];
    const d = stroke[Math.min(stroke.length - 1, i + 2)];
    // A dab every fifth of a pixel or so along the way.
    const steps = Math.max(2, Math.ceil((Math.hypot(c[0] - b[0], c[1] - b[1]) * size) / 0.6));
    for (let s = 0; s < steps; s++) {
      const [x, y, w] = catmull(a, b, c, d, s / steps);
      dab(x, y, w);
    }
  }
  const [x, y, w] = stroke[stroke.length - 1];
  dab(x, y, w);
}

/** Blurs one channel of an image in place: a box `radius` pixels each way, three times over, which comes close to a Gaussian. */
export function blurChannel(data: Uint8ClampedArray, width: number, height: number, channel: number, radius: number): void {
  const values = new Float32Array(width * height);
  for (let i = 0; i < values.length; i++) values[i] = data[i * 4 + channel];
  const scratch = new Float32Array(values.length);
  const span = radius * 2 + 1;
  // One pass of the box along every line of `count` values: rows (`step` 1, lines `width` apart) or columns.
  const pass = (from: Float32Array, to: Float32Array, count: number, lines: number, step: number, lineStep: number) => {
    for (let line = 0; line < lines; line++) {
      const base = line * lineStep;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += from[base + Math.min(count - 1, Math.max(0, k)) * step];
      for (let i = 0; i < count; i++) {
        to[base + i * step] = sum / span;
        sum += from[base + Math.min(count - 1, i + radius + 1) * step] - from[base + Math.max(0, i - radius) * step];
      }
    }
  };
  for (let round = 0; round < 3; round++) {
    pass(values, scratch, width, height, 1, width);
    pass(scratch, values, height, width, width, 1);
  }
  for (let i = 0; i < values.length; i++) data[i * 4 + channel] = values[i];
}

/** The inscription, painted: red where the characters are gilded, green where the seal is red. Null where there is no canvas. */
function paintInscription(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round((FACE.right - FACE.left) * PER_METRE);
  canvas.height = Math.round((FACE.top - FACE.bottom) * PER_METRE);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const toX = (x: number) => (x - FACE.left) * PER_METRE;
  const toY = (y: number) => (FACE.top - y) * PER_METRE;
  context.fillStyle = "#000";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#f00";
  for (const character of CHARACTERS) {
    for (const stroke of character.strokes) brush(context, stroke, toX(character.x), toY(character.y), EM * PER_METRE);
  }
  // The seal: a square of green with the strokes of 山 cut back out of it.
  const sealSize = SEAL.size * PER_METRE;
  const sealX = toX(SEAL.x);
  const sealY = toY(SEAL.y);
  context.fillStyle = "#0f0";
  context.fillRect(sealX, sealY, sealSize, sealSize);
  context.strokeStyle = "#000";
  context.lineWidth = SEAL_LINE * sealSize;
  context.lineCap = "square";
  context.lineJoin = "miter";
  for (const line of SEAL_CUT) {
    context.beginPath();
    line.forEach(([x, y], i) => (i === 0 ? context.moveTo(sealX + x * sealSize, sealY + y * sealSize) : context.lineTo(sealX + x * sealSize, sealY + y * sealSize)));
    context.stroke();
  }
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  blurChannel(image.data, canvas.width, canvas.height, 0, BLUR);
  blurChannel(image.data, canvas.width, canvas.height, 1, BLUR);
  context.putImageData(image, 0, 0);
  return canvas;
}

/** How much lower the top of the stone is at its left shoulder than at its right, metres. */
const SHOULDER = 0.62;

/**
 * A broad, smooth unevenness from about -1 to 1 at a point, the same every time: a few waves summed, which is all a
 * boulder's overall shape needs. Finer unevenness comes from noise, since waves this regular, finer, would lie in
 * parallel ridges and read as combed.
 */
function lumps(x: number, y: number, z: number): number {
  return (
    0.5 * Math.sin(1.7 * x + 0.6 * y + 2.1) * Math.sin(1.3 * z - 0.8 * y + 0.4) +
    0.3 * Math.sin(3.1 * y + 1.9 * z + 1.3) * Math.sin(2.7 * x - 1.1 * z + 2.6) +
    0.2 * Math.sin(5.3 * x + 4.1 * y - 3.7 * z + 0.9)
  );
}

/**
 * The stone's cut faces: planes that take its edges and corners off, so that it reads as a block of stone split
 * and weathered rather than a pebble. Each is the way its face looks, in the stone's own frame from its middle
 * (x across its face, y up, +z out of its face), and how far in from the corner of the box round the stone it
 * lies, as a share of that corner's distance along the same way. None touches the dressed part of the face.
 */
const CUTS: readonly (readonly [x: number, y: number, z: number, share: number])[] = [
  [-0.62, 0.78, 0.1, 0.72],
  [0.5, 0.86, -0.12, 0.8],
  [0.08, 0.62, -0.78, 0.74],
  [-0.12, 0.6, 0.79, 0.9],
  [-0.92, 0.12, 0.38, 0.8],
  [-0.82, -0.25, -0.52, 0.78],
  [0.9, -0.08, 0.42, 0.84],
  [0.78, 0.22, -0.58, 0.74],
  [0.05, -0.1, -1, 0.9],
  [-0.4, 0.35, -0.85, 0.78],
  [0.62, 0.62, 0.42, 0.84],
  [-0.7, -0.6, 0.3, 0.8],
];

/** How many times each edge of the icosahedron the stone is made from is divided. */
const DETAIL = 32;
/** How many times the stone's wear is averaged with that of the corners round it, which widens it to some 15 cm. */
const WEAR_SMOOTHING = 3;

/**
 * The boulder's shape, in its own frame (x across its face, y up from the plaza, +z out of its face): a block with
 * its edges rounded (the solid |x/a|^p + |y/b|^p + |z/c|^p <= 1 with a high p), its corners cut off at the planes
 * of CUTS, narrowing a little toward its top, which leans down to one shoulder, made a little lumpy, and sunk into
 * the paving. Its face is left flat where the characters are cut, as a stone is dressed before it is inscribed.
 */
function buildStone(): THREE.BufferGeometry {
  // About 22,000 triangles, edges some 6 cm long: a smooth outline from a step away, and room for small lumps.
  const sphere = new THREE.IcosahedronGeometry(1, DETAIL);
  sphere.deleteAttribute("normal");
  sphere.deleteAttribute("uv");
  const geometry = mergeVertices(sphere);
  sphere.dispose();
  const a = STONE.halfWidth;
  const c = STONE.halfDepth;
  const b = STONE.height / 2;
  const p = 7;
  const cuts = CUTS.map(([x, y, z, share]) => {
    const length = Math.hypot(x, y, z);
    const n = [x / length, y / length, z / length] as const;
    return { n, reach: share * (a * Math.abs(n[0]) + b * Math.abs(n[1]) + c * Math.abs(n[2])) };
  });
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const dx = position.getX(i);
    const dy = position.getY(i);
    const dz = position.getZ(i);
    // Out along this direction from the middle to the rounded block's surface, or to a cut face if one comes first.
    let reach = (Math.abs(dx / a) ** p + Math.abs(dy / b) ** p + Math.abs(dz / c) ** p) ** (-1 / p);
    for (const cut of cuts) {
      const toward = dx * cut.n[0] + dy * cut.n[1] + dz * cut.n[2];
      if (toward > 1e-4) reach = Math.min(reach, cut.reach / toward);
    }
    let x = dx * reach;
    let y = dy * reach + b;
    let z = dz * reach;
    const up = y / STONE.height;
    // Narrower toward the top, and the top lower toward the left shoulder, by up to SHOULDER.
    const narrow = 1 - 0.16 * up * up;
    x *= narrow;
    z *= narrow;
    const shoulder = Math.max(0, (up - 0.55) / 0.45);
    y -= SHOULDER * shoulder * shoulder * (1 - x / a) * 0.5;
    // A little lumpy, though not across the dressed part of the face.
    const dressed = z > c * 0.7 && Math.abs(x) < 0.8 && y > 0.6 && y < 2.95;
    const bump = (lumps(x * 1.4, y * 1.4, z * 1.4) * 0.6 + noise3At(x * 3.2 + 1.7, y * 3.2, z * 3.2 - 0.9) * 0.6 + noise3At(x * 9 + 3.1, y * 9 - 0.7, z * 9 + 2.3) * 0.22) * (dressed ? 0.006 : 0.07);
    const length = Math.hypot(x, (y - b) * 0.5, z) || 1;
    x += (x / length) * bump;
    z += (z / length) * bump;
    y += (((y - b) * 0.5) / length) * bump;
    // Sunk into the paving.
    position.setXYZ(i, x, Math.max(-0.15, y - 0.12), z);
  }
  geometry.computeVertexNormals();
  geometry.setAttribute("wear", new THREE.BufferAttribute(wearOf(geometry), 1));
  return geometry;
}

/**
 * How much each corner of the stone stands out from the corners round it, from -1 (in a hollow) to 1 (on an edge or
 * a knob), averaged over a few corners, so that it marks the edges between the cut faces and the hollows between the
 * lumps, where weather marks a stone: edges rubbed paler and cleaner, hollows holding dirt and damp. Corners sunk in
 * the paving count as neither, so the flat bottom's rim does not pale the foot.
 */
function wearOf(geometry: THREE.BufferGeometry): Float32Array {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const index = geometry.getIndex();
  const count = position.count;
  const wear = new Float32Array(count);
  if (!index) return wear;
  const neighbours = Array.from({ length: count }, () => new Set<number>());
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    const b = index.getX(i + 1);
    const c = index.getX(i + 2);
    neighbours[a].add(b).add(c);
    neighbours[b].add(a).add(c);
    neighbours[c].add(a).add(b);
  }
  for (let i = 0; i < count; i++) {
    if (position.getY(i) < -0.1 || neighbours[i].size === 0) continue;
    let mx = 0;
    let my = 0;
    let mz = 0;
    let spread = 0;
    for (const j of neighbours[i]) {
      const dx = position.getX(j) - position.getX(i);
      const dy = position.getY(j) - position.getY(i);
      const dz = position.getZ(j) - position.getZ(i);
      mx += dx;
      my += dy;
      mz += dz;
      spread += Math.hypot(dx, dy, dz);
    }
    // The middle of the corners round a corner that stands out lies behind it, against its normal.
    wear[i] = -(mx * normal.getX(i) + my * normal.getY(i) + mz * normal.getZ(i)) / (spread || 1);
  }
  let smoothed = wear;
  for (let round = 0; round < WEAR_SMOOTHING; round++) {
    const next = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (const j of neighbours[i]) sum += smoothed[j];
      next[i] = neighbours[i].size ? 0.5 * smoothed[i] + (0.5 * sum) / neighbours[i].size : 0;
    }
    smoothed = next;
  }
  // In units of what all but the most worn few corners stay within.
  const sizes = Array.from(smoothed, Math.abs).sort((p, q) => p - q);
  const scale = sizes[Math.floor(sizes.length * 0.97)] || 1;
  return smoothed.map((value) => Math.max(-1, Math.min(1, value / scale)));
}

/** The stone's material: the inscription read from the painted canvas over the stone's own colouring. */
function createStoneMaterial(inscription: THREE.CanvasTexture<HTMLCanvasElement> | null): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const p = positionLocal;
  const n = normalGeometry;
  const pixel = max(fwidth(p.x), fwidth(p.y));

  // The stone: grey, mottled broadly and finely and laid in faint beds, flecked with darker and paler mineral,
  // stained with iron here and there, pitted, crazed with fine cracks, darker in streaks run down from its top,
  // patched with lichen where it is exposed, green with moss at its foot, where the rain splashes up, and in the
  // hollows of its top; its edges rubbed paler and its hollows darker (`wear`, worked out from its shape). The detail
  // too fine for the pixels that draw it fades into its average.
  const wear = attribute<"float">("wear", "float");
  const edge = smoothstep(0.2, 0.85, wear);
  const hollow = smoothstep(0.15, 0.75, wear.negate());
  const fineFade = float(1).sub(smoothstep(0.004, 0.02, pixel));
  const broad = noise3(p.mul(0.9)).mul(0.5).add(0.5);
  const patches = noise3(p.mul(2.6).add(vec3(1.9, 8.2, 4.4)));
  const stains = smoothstep(0.15, 0.6, noise3(p.mul(1.3).add(vec3(6.1, 2.4, 9.7))));
  const fine = noise3(p.mul(4.3).add(vec3(5.1, 1.7, 3.3)));
  const grains = noise3(p.mul(31).add(vec3(2.2, 7.9, 1.4))).mul(fineFade);
  const beds = noise3(vec3(p.x.mul(0.6), p.y.mul(7.5), p.z.mul(0.6)).add(vec3(0, 1.3, 0))).mul(0.5).add(0.5);
  const pits = smoothstep(0.55, 0.8, noise3(p.mul(17).add(vec3(9.1, 3.3, 0.4)))).mul(fineFade);
  // A crack runs where a broad noise crosses nought, made jagged by a finer one added to it.
  const crackLine = abs(noise3(p.mul(1.6).add(vec3(4.4, 0.2, 7.3))).add(noise3(p.mul(9.5).add(vec3(1.1, 5.2, 3.6))).mul(0.07)));
  const cracks = float(1).sub(smoothstep(0.0, max(pixel.mul(2.5), 0.012), crackLine)).mul(smoothstep(0.1, 0.45, noise3(p.mul(0.8).add(vec3(0.5, 6.6, 2.2)))));
  const streaks = smoothstep(0.05, 0.6, noise3(vec3(p.x.mul(4.2), p.y.mul(0.32), p.z.mul(4.2)).add(vec3(0, 3.1, 0)))).mul(smoothstep(0.6, 2.6, p.y));
  // Lichen grows in rosettes with lobed edges, sharper than the stone's own mottling, in some places and not others.
  const lichenField = noise3(p.mul(4.5).add(vec3(7.7, 0, 2.9))).add(noise3(p.mul(18).add(vec3(2.6, 6.1, 0.8))).mul(0.22));
  const lichenPatch = smoothstep(0.26, 0.33, lichenField).mul(smoothstep(0.2, 0.6, noise3(p.mul(0.7).add(vec3(1.3, 4.4, 0)))));
  const lichenSpots = smoothstep(0.56, 0.64, noise3(p.mul(11).add(vec3(0.3, 2.7, 5.5)))).mul(smoothstep(0.0, 0.4, noise3(p.mul(1.1).add(vec3(3.2, 0.1, 8.8)))));
  const lichenDots = smoothstep(0.5, 0.58, noise3(p.mul(23).add(vec3(8.4, 1.6, 4.9)))).mul(smoothstep(0.05, 0.45, noise3(p.mul(1.7).add(vec3(5.8, 9.3, 2.1))))).mul(fineFade);
  // Specks of darker and paler mineral, some 1 cm across, seen only near to.
  const speckFade = float(1).sub(smoothstep(0.0015, 0.006, pixel));
  const speck = noise3(p.mul(85).add(vec3(3.7, 0.9, 6.2))).mul(speckFade);
  const moss = float(1)
    .sub(smoothstep(0.02, 0.5, p.y.add(fine.mul(0.1))))
    .max(hollow.mul(smoothstep(0.35, 0.8, n.y)).mul(smoothstep(-0.2, 0.3, fine)).mul(0.7));
  // The dressed face, where the characters are: smoother and a little paler, as worked stone is.
  const across = p.x.sub(FACE.left).div(FACE.right - FACE.left);
  const down = float(FACE.top).sub(p.y).div(FACE.top - FACE.bottom);
  const facing = smoothstep(0.55, 0.85, n.z);
  const dressed = facing.mul(smoothstep(-0.12, 0.0, abs(p.x).negate().add(0.82))).mul(smoothstep(0.55, 0.75, p.y)).mul(float(1).sub(smoothstep(2.9, 3.05, p.y)));
  const rough = dressed.oneMinus();
  let stone = mix(STONE_DARK, STONE_LIGHT, broad.mul(0.62).add(beds.mul(0.25)).add(patches.mul(0.2)).add(fine.mul(0.14)).add(grains.mul(0.07)).clamp(0, 1));
  stone = mix(stone, stone.mul(RUST), stains.mul(rough.mul(0.35).add(0.15)));
  stone = stone.mul(float(1).sub(pits.mul(0.35).mul(rough.mul(0.7).add(0.3))));
  stone = stone.mul(float(1).sub(cracks.mul(0.4).mul(rough)));
  stone = stone.mul(float(1).add(smoothstep(0.35, 0.6, speck).mul(0.22)).sub(smoothstep(0.35, 0.6, speck.negate()).mul(0.28)));
  stone = stone.mul(float(1).sub(streaks.mul(0.36).mul(rough.mul(0.4).add(0.6))));
  stone = stone.mul(edge.mul(0.3).add(1)).mul(float(1).sub(hollow.mul(0.4)));
  stone = mix(stone, LICHEN, lichenPatch.mul(0.6).mul(rough));
  stone = mix(stone, LICHEN_YELLOW, lichenSpots.mul(0.55).mul(rough));
  stone = mix(stone, LICHEN_DARK, lichenDots.mul(0.6).mul(rough.mul(0.7).add(0.3)));
  stone = mix(stone, MOSS, moss.mul(0.85));
  stone = stone.mul(dressed.mul(0.1).add(1));

  // The inscription: gilded strokes and the red seal, cut sharply at their edges near to, and taken as the share of
  // the pixel they cover from farther off. The gilt has worn thin here and there.
  let gilt: FloatNode = float(0);
  let seal: FloatNode = float(0);
  let cut: FloatNode = float(0);
  if (inscription) {
    // three.js turns a canvas over as it uploads it, so its top row lies at v = 1.
    const uv = vec2(across, down.oneMinus());
    const inside = step(0, uv.x).mul(step(uv.x, 1)).mul(step(0, uv.y)).mul(step(uv.y, 1)).mul(facing);
    const painted = texture(inscription, uv);
    const texels = max(fwidth(uv.x).mul(inscription.image.width), fwidth(uv.y).mul(inscription.image.height));
    const sharpen = (value: FloatNode): FloatNode => {
      const edge = max(fwidth(value).mul(0.75), 0.002);
      return mix(smoothstep(float(0.5).sub(edge), float(0.5).add(edge), value), clamp(value.mul(1.15), 0, 1), smoothstep(1.0, 4.0, texels));
    };
    const worn = smoothstep(0.45, 0.8, noise3(p.mul(9).add(vec3(3.3, 0.7, 8.1)))).mul(0.3);
    gilt = sharpen(painted.r).mul(inside).mul(worn.oneMinus());
    seal = sharpen(painted.g).mul(inside);
    cut = smoothstep(0.15, 0.85, painted.r.max(painted.g)).mul(inside);
  }
  material.colorNode = mix(mix(stone, GOLD, gilt), RED, seal);
  material.roughnessNode = mix(mix(float(0.9).sub(dressed.mul(0.12)), float(0.36), gilt), float(0.62), seal);
  // What stands in or out: the stone's lumps and grains, the dressed face's few, and the strokes cut into it.
  const relief = fine
    .mul(0.006)
    .add(grains.mul(0.0016))
    .sub(pits.mul(0.0025))
    .sub(cracks.mul(0.003))
    .add(lichenPatch.mul(0.0008))
    .mul(dressed.mul(-0.75).add(1))
    .sub(cut.mul(CUT));
  material.normalNode = bumpNormal(relief);
  return material;
}

/** How dark the ground is right at the stone's foot, 0 to 1, and how far out from it the darkening reaches, metres. */
const FOOT_SHADE = 0.5;
const FOOT_REACH = 0.9;

/** The ground darkened round the stone's foot, where little light gets in: a sheet just over the paving. */
function createFootShade(): { mesh: THREE.Mesh; dispose(): void } {
  const a = STONE.halfWidth + FOOT_REACH;
  const c = STONE.halfDepth + FOOT_REACH;
  const geometry = new THREE.PlaneGeometry(2 * a, 2 * c).rotateX(-Math.PI / 2);
  const material = createMultiplyMaterial();
  const p = positionLocal;
  // How far out from the foot's rounded outline: 0 on it, 1 at FOOT_REACH.
  const scaled = vec2(abs(p.x).div(STONE.halfWidth), abs(p.z).div(STONE.halfDepth));
  const outline = scaled.x.pow(STONE.round).add(scaled.y.pow(STONE.round)).pow(1 / STONE.round);
  const out = outline.sub(1).mul(length(vec2(STONE.halfWidth, STONE.halfDepth)).mul(0.6)).div(FOOT_REACH).clamp(0, 1);
  material.colorNode = vec3(1).sub(vec3(0.55, 0.5, 0.42).mul(float(1).sub(out).pow(2).mul(FOOT_SHADE)));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-stone-foot";
  mesh.position.y = 0.012;
  mesh.renderOrder = 1;
  return {
    mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

export interface GateStone {
  /** The stone and the shade at its foot, placed in the gate's frame. */
  readonly group: THREE.Group;
  /** The stone's material, for the frame study. */
  readonly material: THREE.MeshStandardNodeMaterial;
  dispose(): void;
}

/** Builds the inscribed stone. */
export function createGateStone(castShadow: boolean): GateStone {
  const group = new THREE.Group();
  group.name = "gate-stone";
  group.position.set(STONE.x, PLAZA.y, STONE.z);
  // Its own +z, out of its face, the way STONE.facing says (which is a heading: 0 out through the arch).
  group.rotation.y = STONE.facing + Math.PI;

  const canvas = paintInscription();
  const inscription = canvas ? new THREE.CanvasTexture<HTMLCanvasElement>(canvas) : null;
  if (inscription) {
    // The canvas holds amounts, not colours.
    inscription.colorSpace = THREE.NoColorSpace;
    inscription.anisotropy = 8;
    inscription.generateMipmaps = true;
    inscription.minFilter = THREE.LinearMipmapLinearFilter;
  }
  const geometry = buildStone();
  const material = createStoneMaterial(inscription);
  const stone = new THREE.Mesh(geometry, material);
  stone.name = "gate-stone";
  stone.castShadow = castShadow;
  stone.receiveShadow = true;
  group.add(stone);
  const foot = createFootShade();
  group.add(foot.mesh);

  return {
    group,
    material,
    dispose() {
      geometry.dispose();
      material.dispose();
      inscription?.dispose();
      foot.dispose();
    },
  };
}
