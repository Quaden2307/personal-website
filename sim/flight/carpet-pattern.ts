/**
 * The carpet's design, painted knot by knot.
 *
 * A hand-knotted rug is a picture made of knots, one colour each, from a small
 * set of dyed wools. So the design is drawn at one canvas pixel per knot
 * (512 across by 768 along, about 18 knots to the 10 cm, as in a good village
 * rug) and every pixel is then snapped to the nearest wool in the palette.
 * That gives the stepped edges a real rug has close up. Two more things make
 * it read as wool rather than print:
 * - Abrash: each batch of dyed wool comes out a little lighter or darker, and
 *   a weaver works across the rug row by row, so the colours shift in bands
 *   across the width.
 * - No two knots are quite the same shade.
 *
 * The layout is a classic Persian one: a central medallion with pendants, a
 * quarter medallion in each corner, a field of rosettes and leaves on a madder
 * red ground, and three borders, the widest dark indigo with a vine of
 * rosettes and leaves. At each end are a few rows of flat weave before the
 * fringe.
 */
import { createRng } from "../core/rng";

export const KNOTS_ACROSS = 512;
export const KNOTS_ALONG = 768;
/** Rows of flat weave (no pile) at each end of the rug, between the knots and the fringe. */
export const FLAT_ROWS = 8;

type Rgb = readonly [number, number, number];

/** The dyed wools, in sRGB. */
const WOOL = {
  red: [118, 25, 26],
  rust: [146, 50, 31],
  rose: [178, 98, 84],
  indigo: [25, 33, 58],
  blue: [50, 74, 110],
  ivory: [222, 207, 178],
  gold: [182, 136, 56],
  brown: [50, 31, 20],
  green: [64, 84, 55],
} as const satisfies Record<string, Rgb>;
type Wool = keyof typeof WOOL;
const PALETTE: Rgb[] = Object.values(WOOL);

const css = (wool: Wool) => `rgb(${WOOL[wool].join(",")})`;

/** The pile's edges, in knots: the flat weave takes the first and last rows. */
const TOP = FLAT_ROWS;
const BOTTOM = KNOTS_ALONG - FLAT_ROWS;
const MID_X = KNOTS_ACROSS / 2;
const MID_Y = KNOTS_ALONG / 2;
/** The borders, as distances in from the edge of the pile. */
const OUTER_GUARD = 14;
const MAIN_BORDER = 70;
const INNER_GUARD = 86;
const FIELD = 88;

export function paintCarpetPattern(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = KNOTS_ACROSS;
  canvas.height = KNOTS_ALONG;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  if (!pen) return canvas;
  const rng = createRng(1, "carpet/pattern");

  drawEnds(pen);
  drawBorders(pen);
  drawField(pen);
  drawMedallion(pen);
  drawCorners(pen);
  knot(pen, rng);
  return canvas;
}

// ----- Shapes ------------------------------------------------------------------------------

/** A closed outline around (cx, cy) with scalloped lobes, stretched to rx by ry. */
function lobed(pen: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, lobes: number, depth: number, from = 0, to = Math.PI * 2): void {
  const steps = Math.max(48, lobes * 10);
  pen.beginPath();
  const whole = to - from >= Math.PI * 2 - 1e-6;
  if (!whole) pen.moveTo(cx, cy);
  for (let i = 0; i <= steps; i++) {
    const angle = from + ((to - from) * i) / steps;
    // Round-topped lobes with a sharp notch between them, as in a carved medallion's edge.
    const wave = Math.abs(Math.cos((angle * lobes) / 2));
    const scale = 1 - depth + depth * Math.sqrt(wave);
    const x = cx + Math.cos(angle) * rx * scale;
    const y = cy + Math.sin(angle) * ry * scale;
    if (i === 0 && whole) pen.moveTo(x, y);
    else pen.lineTo(x, y);
  }
  pen.closePath();
}

function fillAndOutline(pen: CanvasRenderingContext2D, fill: Wool, outline: Wool = "brown", width = 1): void {
  pen.fillStyle = css(fill);
  pen.fill();
  pen.strokeStyle = css(outline);
  pen.lineWidth = width;
  pen.stroke();
}

/** A rosette: a ring of petals round a round heart. */
function rosette(pen: CanvasRenderingContext2D, cx: number, cy: number, r: number, petals: number, petal: Wool, heart: Wool, eye: Wool, turn = 0): void {
  for (let i = 0; i < petals; i++) {
    const angle = turn + (i / petals) * Math.PI * 2;
    pen.beginPath();
    pen.ellipse(cx + Math.cos(angle) * r * 0.55, cy + Math.sin(angle) * r * 0.55, r * 0.45, r * 0.24, angle, 0, Math.PI * 2);
    fillAndOutline(pen, petal);
  }
  pen.beginPath();
  pen.arc(cx, cy, r * 0.38, 0, Math.PI * 2);
  fillAndOutline(pen, heart);
  if (r >= 6) {
    pen.beginPath();
    pen.arc(cx, cy, r * 0.16, 0, Math.PI * 2);
    pen.fillStyle = css(eye);
    pen.fill();
  }
}

/** A palmette: a fan of lobes on a cup, its base at (cx, cy), pointing along `angle`. */
function palmette(pen: CanvasRenderingContext2D, cx: number, cy: number, size: number, angle: number, outer: Wool, inner: Wool, tip: Wool): void {
  pen.save();
  pen.translate(cx, cy);
  // Drawn pointing up the canvas (toward -y), then turned.
  pen.rotate(angle + Math.PI / 2);
  for (let k = 0; k < 5; k++) {
    const a = Math.PI * (1.12 + 0.76 * (k / 4));
    pen.beginPath();
    pen.arc(Math.cos(a) * size * 0.36, -size * 0.5 + Math.sin(a) * size * 0.36, size * 0.17, 0, Math.PI * 2);
    fillAndOutline(pen, outer);
  }
  pen.beginPath();
  pen.ellipse(0, -size * 0.46, size * 0.36, size * 0.4, 0, 0, Math.PI * 2);
  fillAndOutline(pen, outer);
  pen.beginPath();
  pen.ellipse(0, -size * 0.5, size * 0.22, size * 0.26, 0, 0, Math.PI * 2);
  fillAndOutline(pen, inner);
  // A flame up the middle.
  pen.beginPath();
  pen.moveTo(0, -size * 0.92);
  pen.quadraticCurveTo(size * 0.14, -size * 0.45, 0, -size * 0.28);
  pen.quadraticCurveTo(-size * 0.14, -size * 0.45, 0, -size * 0.92);
  pen.closePath();
  fillAndOutline(pen, tip);
  // The cup it stands in.
  pen.beginPath();
  pen.moveTo(-size * 0.2, 0);
  pen.lineTo(size * 0.2, 0);
  pen.lineTo(size * 0.13, -size * 0.14);
  pen.lineTo(-size * 0.13, -size * 0.14);
  pen.closePath();
  fillAndOutline(pen, tip);
  pen.restore();
}

/** A thin vine that curls as it grows from (x0, y0), with leaves on alternate sides and a bud at its end. */
function tendril(pen: CanvasRenderingContext2D, x0: number, y0: number, angle: number, length: number, curl: number, vine: Wool, leafWool: Wool, bud: Wool): void {
  const steps = 16;
  const step = length / steps;
  let x = x0;
  let y = y0;
  let heading = angle;
  const points: [number, number, number][] = [[x, y, heading]];
  for (let i = 0; i < steps; i++) {
    heading += curl * (0.4 + (1.2 * i) / steps);
    x += Math.cos(heading) * step;
    y += Math.sin(heading) * step;
    points.push([x, y, heading]);
  }
  pen.beginPath();
  points.forEach(([px, py], i) => (i === 0 ? pen.moveTo(px, py) : pen.lineTo(px, py)));
  pen.strokeStyle = css(vine);
  pen.lineWidth = 1.2;
  pen.stroke();
  for (const i of [4, 8, 12]) {
    const [px, py, h] = points[i];
    const side = i % 8 === 0 ? 1 : -1;
    const a = h + side * 0.9;
    leaf(pen, px, py, px + Math.cos(a) * 8, py + Math.sin(a) * 8, 2.6, side * 1.2, leafWool, vine);
  }
  const [ex, ey] = points[steps];
  pen.beginPath();
  pen.arc(ex, ey, 2.6, 0, Math.PI * 2);
  fillAndOutline(pen, bud);
}

/** A lancet leaf from (x0, y0) to (x1, y1), bowed a little to one side. */
function leaf(pen: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, width: number, bow: number, wool: Wool, vein: Wool): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const mx = (x0 + x1) / 2 + nx * bow;
  const my = (y0 + y1) / 2 + ny * bow;
  pen.beginPath();
  pen.moveTo(x0, y0);
  pen.quadraticCurveTo(mx + nx * width, my + ny * width, x1, y1);
  pen.quadraticCurveTo(mx - nx * width, my - ny * width, x0, y0);
  pen.closePath();
  fillAndOutline(pen, wool);
  pen.beginPath();
  pen.moveTo(x0, y0);
  pen.quadraticCurveTo(mx, my, x1, y1);
  pen.strokeStyle = css(vein);
  pen.lineWidth = 1;
  pen.stroke();
}

/** An eight-pointed star. */
function star(pen: CanvasRenderingContext2D, cx: number, cy: number, r: number, wool: Wool, outline: Wool = "brown"): void {
  pen.beginPath();
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2 - Math.PI / 2;
    const radius = i % 2 === 0 ? r : r * 0.55;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) pen.moveTo(x, y);
    else pen.lineTo(x, y);
  }
  pen.closePath();
  fillAndOutline(pen, wool, outline);
}

/** A rectangle `inset` knots in from the edge of the pile. */
function insetRect(pen: CanvasRenderingContext2D, inset: number): void {
  pen.rect(inset, TOP + inset, KNOTS_ACROSS - inset * 2, BOTTOM - TOP - inset * 2);
}

// ----- The parts of the design --------------------------------------------------------------

function drawEnds(pen: CanvasRenderingContext2D): void {
  // Flat weave: ivory, with two red lines woven in.
  pen.fillStyle = css("ivory");
  pen.fillRect(0, 0, KNOTS_ACROSS, KNOTS_ALONG);
  pen.fillStyle = css("red");
  for (const row of [2, 5, KNOTS_ALONG - 3, KNOTS_ALONG - 6]) pen.fillRect(0, row, KNOTS_ACROSS, 1);
}

function drawBorders(pen: CanvasRenderingContext2D): void {
  // Grounds, from the outside in: indigo guard, ivory line, indigo main border, ivory line, rust guard, brown line.
  const ring = (outer: number, inner: number, wool: Wool) => {
    pen.beginPath();
    insetRect(pen, outer);
    insetRect(pen, inner);
    pen.fillStyle = css(wool);
    pen.fill("evenodd");
  };
  ring(0, OUTER_GUARD, "indigo");
  ring(OUTER_GUARD, OUTER_GUARD + 2, "ivory");
  ring(OUTER_GUARD + 2, MAIN_BORDER, "indigo");
  ring(MAIN_BORDER, MAIN_BORDER + 2, "ivory");
  ring(MAIN_BORDER + 2, INNER_GUARD, "rust");
  ring(INNER_GUARD, FIELD, "brown");

  // Outer guard: a chain of small diamonds, red and gold in turn, each with an ivory eye.
  const guardChain = (inset: number, spacing: number, first: Wool, second: Wool, eye: Wool) => {
    const halfWidth = (OUTER_GUARD - 4) / 2;
    let index = 0;
    const diamond = (x: number, y: number, along: "x" | "y") => {
      const a = along === "x" ? spacing * 0.42 : halfWidth;
      const b = along === "x" ? halfWidth : spacing * 0.42;
      pen.beginPath();
      pen.moveTo(x - a, y);
      pen.lineTo(x, y - b);
      pen.lineTo(x + a, y);
      pen.lineTo(x, y + b);
      pen.closePath();
      fillAndOutline(pen, index++ % 2 === 0 ? first : second);
      pen.fillStyle = css(eye);
      pen.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
    };
    const c = inset;
    for (let x = c + spacing; x <= KNOTS_ACROSS - c - spacing; x += spacing) {
      diamond(x, TOP + c, "x");
      diamond(x, BOTTOM - c, "x");
    }
    for (let y = TOP + c + spacing; y <= BOTTOM - c - spacing; y += spacing) {
      diamond(c, y, "y");
      diamond(KNOTS_ACROSS - c, y, "y");
    }
  };
  guardChain(OUTER_GUARD / 2, 12, "red", "gold", "ivory");

  // Inner guard: small ivory flowers with gold dots between.
  const middle = (MAIN_BORDER + 2 + INNER_GUARD) / 2;
  const flower = (x: number, y: number) => rosette(pen, x, y, 5, 4, "ivory", "gold", "red", Math.PI / 4);
  for (let x = middle + 12; x <= KNOTS_ACROSS - middle - 6; x += 14) {
    flower(x, TOP + middle);
    flower(x, BOTTOM - middle);
  }
  for (let y = TOP + middle + 12; y <= BOTTOM - middle - 6; y += 14) {
    flower(middle, y);
    flower(KNOTS_ACROSS - middle, y);
  }

  // Main border: a vine winding along its middle, rosettes where it crosses the middle line and leaves at its bends.
  const centre = (OUTER_GUARD + 2 + MAIN_BORDER) / 2;
  const amplitude = 13;
  const side = (x0: number, y0: number, x1: number, y1: number) => {
    const length = Math.hypot(x1 - x0, y1 - y0);
    const halves = Math.max(2, Math.round(length / 32));
    const ux = (x1 - x0) / length;
    const uy = (y1 - y0) / length;
    const nx = -uy;
    const ny = ux;
    const at = (s: number, offset: number): [number, number] => [x0 + ux * s + nx * offset, y0 + uy * s + ny * offset];
    // The vine itself: gold, two knots thick.
    pen.beginPath();
    for (let i = 0; i <= 200; i++) {
      const s = (length * i) / 200;
      const [x, y] = at(s, amplitude * Math.sin((Math.PI * halves * s) / length));
      if (i === 0) pen.moveTo(x, y);
      else pen.lineTo(x, y);
    }
    pen.strokeStyle = css("gold");
    pen.lineWidth = 2;
    pen.stroke();
    // Leaves at the bends, reaching into the loop; buds on the far side.
    for (let k = 0; k < halves; k++) {
      const s = ((k + 0.5) * length) / halves;
      const sign = k % 2 === 0 ? 1 : -1;
      const [bx, by] = at(s, sign * amplitude);
      const [tx, ty] = at(s - 12, -sign * 2);
      const [ux2, uy2] = at(s + 12, -sign * 2);
      leaf(pen, bx, by, tx, ty, 4, sign * 2, "green", "ivory");
      leaf(pen, bx, by, ux2, uy2, 4, -sign * 2, "blue", "ivory");
      const [px, py] = at(s, sign * (amplitude + 7));
      rosette(pen, px, py, 5, 5, "rose", "gold", "red");
    }
    // Rosettes where the vine crosses the middle.
    for (let k = 0; k <= halves; k++) {
      const s = (k * length) / halves;
      const [x, y] = at(s, 0);
      if (k === 0 || k === halves) continue;
      rosette(pen, x, y, 11, 8, k % 2 === 0 ? "ivory" : "rose", "red", "gold", k * 0.3);
    }
  };
  side(centre, TOP + centre, KNOTS_ACROSS - centre, TOP + centre);
  side(KNOTS_ACROSS - centre, BOTTOM - centre, centre, BOTTOM - centre);
  side(KNOTS_ACROSS - centre, TOP + centre, KNOTS_ACROSS - centre, BOTTOM - centre);
  side(centre, BOTTOM - centre, centre, TOP + centre);
  // A large rosette in each corner, where the vines meet.
  for (const [x, y] of [
    [centre, TOP + centre],
    [KNOTS_ACROSS - centre, TOP + centre],
    [centre, BOTTOM - centre],
    [KNOTS_ACROSS - centre, BOTTOM - centre],
  ]) {
    rosette(pen, x, y, 16, 8, "ivory", "red", "gold");
    star(pen, x, y, 6, "gold");
  }
}

function drawField(pen: CanvasRenderingContext2D): void {
  pen.save();
  pen.beginPath();
  insetRect(pen, FIELD);
  pen.clip();
  pen.fillStyle = css("red");
  pen.fillRect(0, 0, KNOTS_ACROSS, KNOTS_ALONG);

  // A lattice of small rosettes, joined by pairs of leaves, with a little flower in each diamond: centred on the
  // medallion so the field is the same on both sides.
  const dx = 44;
  const dy = 30;
  const node = (i: number, j: number): [number, number] => [MID_X + (i + (Math.abs(j) % 2 === 1 ? 0.5 : 0)) * dx, MID_Y + j * dy];
  for (let j = -14; j <= 14; j++) {
    for (let i = -6; i <= 6; i++) {
      const [x, y] = node(i, j);
      // Leaves to the two neighbours below, alternating green and blue.
      for (const di of [0, -1]) {
        const shift = Math.abs(j) % 2 === 1 ? di + 1 : di;
        const [x2, y2] = node(i + shift, j + 1);
        const t0 = 0.2;
        const t1 = 0.8;
        leaf(pen, x + (x2 - x) * t0, y + (y2 - y) * t0, x + (x2 - x) * t1, y + (y2 - y) * t1, 4.4, di === 0 ? 3 : -3, (i + j) % 2 === 0 ? "green" : "blue", "ivory");
      }
    }
  }
  for (let j = -14; j <= 14; j++) {
    for (let i = -6; i <= 6; i++) {
      const [x, y] = node(i, j);
      rosette(pen, x, y, 7, 6, "ivory", (i + j) % 2 === 0 ? "indigo" : "gold", "red");
      // A small flower in the middle of the diamond below this rosette.
      rosette(pen, x, y + dy, 4, 4, "rose", "gold", "rose", Math.PI / 4);
    }
  }
  pen.restore();
}

function drawMedallion(pen: CanvasRenderingContext2D): void {
  // Pendants above and below: a lobed cartouche with a finial.
  for (const sign of [-1, 1]) {
    const y = MID_Y + sign * 178;
    pen.beginPath();
    pen.moveTo(MID_X - 6, MID_Y + sign * 140);
    pen.lineTo(MID_X + 6, MID_Y + sign * 140);
    pen.lineTo(MID_X + 6, y);
    pen.lineTo(MID_X - 6, y);
    pen.closePath();
    fillAndOutline(pen, "ivory");
    lobed(pen, MID_X, y, 40, 24, 10, 0.12);
    fillAndOutline(pen, "indigo", "ivory", 2);
    rosette(pen, MID_X, y, 12, 8, "ivory", "red", "gold");
    pen.beginPath();
    pen.moveTo(MID_X, y + sign * 26);
    pen.lineTo(MID_X + 10, y + sign * 40);
    pen.lineTo(MID_X, y + sign * 54);
    pen.lineTo(MID_X - 10, y + sign * 40);
    pen.closePath();
    fillAndOutline(pen, "gold");
    star(pen, MID_X, y + sign * 40, 5, "red");
  }

  // The medallion: an indigo lobed lozenge with an ivory edge.
  lobed(pen, MID_X, MID_Y, 120, 152, 16, 0.1);
  fillAndOutline(pen, "ivory");
  lobed(pen, MID_X, MID_Y, 114, 146, 16, 0.1);
  fillAndOutline(pen, "indigo");
  // A ring of palmettes pointing outward, with small rosettes between them.
  for (let k = 0; k < 8; k++) {
    const angle = (k / 8) * Math.PI * 2;
    const x = MID_X + Math.cos(angle) * 80;
    const y = MID_Y + Math.sin(angle) * 102;
    palmette(pen, x, y, 34, angle, k % 2 === 0 ? "rose" : "rust", "ivory", "gold");
    const between = angle + Math.PI / 8;
    rosette(pen, MID_X + Math.cos(between) * 92, MID_Y + Math.sin(between) * 118, 7, 6, "ivory", "gold", "red");
  }
  // Vines curling out between the palmettes, a pair to each gap, mirrored.
  for (let k = 0; k < 8; k++) {
    const angle = (k / 8) * Math.PI * 2 + Math.PI / 8;
    const x = MID_X + Math.cos(angle) * 64;
    const y = MID_Y + Math.sin(angle) * 82;
    tendril(pen, x, y, angle - 0.5, 34, 0.12, "gold", "green", "rose");
    tendril(pen, x, y, angle + 0.5, 34, -0.12, "gold", "blue", "ivory");
  }
  // Leaves curling round inside the ring.
  for (let k = 0; k < 16; k++) {
    const angle = (k / 16) * Math.PI * 2 + Math.PI / 16;
    const a0 = angle - 0.18;
    const a1 = angle + 0.18;
    leaf(pen, MID_X + Math.cos(a0) * 60, MID_Y + Math.sin(a0) * 77, MID_X + Math.cos(a1) * 60, MID_Y + Math.sin(a1) * 77, 3.5, 2, k % 2 === 0 ? "green" : "blue", "ivory");
  }
  // The heart: a red lobed medallion, an ivory rosette, an indigo star and a gold eye.
  lobed(pen, MID_X, MID_Y, 54, 68, 12, 0.14);
  fillAndOutline(pen, "ivory", "brown", 1);
  lobed(pen, MID_X, MID_Y, 49, 63, 12, 0.14);
  fillAndOutline(pen, "red");
  rosette(pen, MID_X, MID_Y, 40, 12, "ivory", "gold", "red");
  star(pen, MID_X, MID_Y, 17, "indigo", "ivory");
  pen.beginPath();
  pen.arc(MID_X, MID_Y, 5, 0, Math.PI * 2);
  fillAndOutline(pen, "gold");
}

function drawCorners(pen: CanvasRenderingContext2D): void {
  const left = FIELD;
  const right = KNOTS_ACROSS - FIELD;
  const top = TOP + FIELD;
  const bottom = BOTTOM - FIELD;
  pen.save();
  pen.beginPath();
  insetRect(pen, FIELD);
  pen.clip();
  for (const [x, y, from] of [
    [left, top, 0],
    [right, top, Math.PI / 2],
    [right, bottom, Math.PI],
    [left, bottom, (3 * Math.PI) / 2],
  ] as const) {
    lobed(pen, x, y, 104, 132, 16, 0.1, from, from + Math.PI / 2);
    fillAndOutline(pen, "ivory");
    lobed(pen, x, y, 98, 126, 16, 0.1, from, from + Math.PI / 2);
    fillAndOutline(pen, "indigo");
    // Three rosettes on an arc, leaves between, and a palmette pointing into the field.
    for (let k = 0; k < 3; k++) {
      const angle = from + (Math.PI / 2) * ((k + 0.5) / 3);
      rosette(pen, x + Math.cos(angle) * 62, y + Math.sin(angle) * 80, 9, 8, k === 1 ? "ivory" : "rose", "red", "gold");
      if (k < 2) {
        const a = from + (Math.PI / 2) * ((k + 1) / 3);
        leaf(pen, x + Math.cos(a) * 40, y + Math.sin(a) * 52, x + Math.cos(a) * 88, y + Math.sin(a) * 112, 4, 3, "green", "ivory");
      }
    }
    rosette(pen, x + Math.cos(from + Math.PI / 4) * 22, y + Math.sin(from + Math.PI / 4) * 28, 10, 6, "gold", "indigo", "ivory");
    for (let k = 0; k < 4; k++) {
      const angle = from + (Math.PI / 2) * ((k + 0.5) / 4);
      tendril(pen, x + Math.cos(angle) * 30, y + Math.sin(angle) * 38, angle + (k % 2 === 0 ? -0.6 : 0.6), 30, k % 2 === 0 ? 0.1 : -0.1, "gold", k % 2 === 0 ? "green" : "blue", "rose");
    }
  }
  pen.restore();
}

// ----- From picture to knots -----------------------------------------------------------------

/** Snaps every pixel to a wool, then shades the rows in dye-lot bands and each knot a little on its own. */
function knot(pen: CanvasRenderingContext2D, rng: () => number): void {
  const image = pen.getImageData(0, 0, KNOTS_ACROSS, KNOTS_ALONG);
  const pixels = image.data;

  // Dye lots: bands of rows, each a little lighter or darker, a different amount for each wool.
  const lots = new Float32Array(KNOTS_ALONG * PALETTE.length);
  let row = 0;
  while (row < KNOTS_ALONG) {
    const rows = 18 + Math.floor(rng() * 70);
    const shades = PALETTE.map(() => (rng() - 0.55) * 0.12);
    for (let r = row; r < Math.min(KNOTS_ALONG, row + rows); r++) {
      for (let w = 0; w < PALETTE.length; w++) lots[r * PALETTE.length + w] = shades[w];
    }
    row += rows;
  }
  // The change between lots is not a clean line: the weaver uses up one batch along the row.
  const lot = (y: number, wool: number) => lots[Math.min(KNOTS_ALONG - 1, Math.max(0, y)) * PALETTE.length + wool];

  for (let y = 0; y < KNOTS_ALONG; y++) {
    const flat = y < FLAT_ROWS || y >= KNOTS_ALONG - FLAT_ROWS;
    for (let x = 0; x < KNOTS_ACROSS; x++) {
      const k = (y * KNOTS_ACROSS + x) * 4;
      const r = pixels[k];
      const g = pixels[k + 1];
      const b = pixels[k + 2];
      let best = 0;
      let bestDistance = Infinity;
      for (let w = 0; w < PALETTE.length; w++) {
        const [pr, pg, pb] = PALETTE[w];
        const distance = (r - pr) * (r - pr) * 0.3 + (g - pg) * (g - pg) * 0.59 + (b - pb) * (b - pb) * 0.11;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = w;
        }
      }
      const blend = rng() < 0.5 ? 0 : -1;
      const shade = 1 + (flat ? 0 : lot(y + blend, best)) + (rng() - 0.5) * 0.07;
      const [pr, pg, pb] = PALETTE[best];
      pixels[k] = Math.min(255, pr * shade);
      pixels[k + 1] = Math.min(255, pg * shade);
      pixels[k + 2] = Math.min(255, pb * shade);
      pixels[k + 3] = 255;
    }
  }
  pen.putImageData(image, 0, 0);
}

/**
 * The fringe: the warp threads left at each end, knotted into tassels. White where there is thread and
 * see-through between, one row of pixels per 2.5 mm of fringe; the knot that ties each tassel is at the top.
 */
export function paintFringe(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 48;
  const pen = canvas.getContext("2d");
  if (!pen) return canvas;
  const rng = createRng(1, "carpet/fringe");
  const tassels = 96;
  const pitch = canvas.width / tassels;
  for (let t = 0; t < tassels; t++) {
    const centre = (t + 0.5) * pitch;
    const length = canvas.height * (0.82 + 0.16 * rng());
    // The knot: a solid lump a few rows down.
    pen.fillStyle = "rgba(255,255,255,1)";
    pen.fillRect(centre - pitch * 0.32, 4, pitch * 0.64, 5);
    // Threads splaying a little below the knot, each its own length.
    for (let s = -2; s <= 2; s++) {
      const spread = s * pitch * 0.11;
      const end = length * (0.9 + 0.1 * rng());
      pen.strokeStyle = `rgba(255,255,255,${0.75 + 0.25 * rng()})`;
      pen.lineWidth = 0.9;
      pen.beginPath();
      pen.moveTo(centre + spread * 0.4, 0);
      pen.lineTo(centre + spread * 0.5, 9);
      pen.lineTo(centre + spread * 1.3 + (rng() - 0.5) * 1.2, end);
      pen.stroke();
    }
  }
  return canvas;
}
