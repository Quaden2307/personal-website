/**
 * The shape of the volcano, as one function of space: below nought in rock, above nought in air. It is baked by
 * ../canyon/build.mjs --world volcano, with the same tools as the canyon.
 *
 * It is made the way such an island is. A cone of old flows and ash (CONE gives how wide it stands at each height),
 * furrowed by rain from the rim down and cut off by the sea in cliffs; a crater sunk in its top with a lake of lava
 * (LAKE); one side broken open, where a river of lava (RIVER) runs down a deep valley to the sea; and on the east an
 * old lava tube (TUBE), hollow from end to end, its roof fallen in at one place (PIT), with a small stream of lava
 * still in it. Stacks, walls with holes worn through them, and basalt columns stand along the coast.
 *
 * Metres, +X east, +Y up, +Z south, as the simulator's; the sea is at nought. Nothing here is a real place.
 */
import { createNoise, clamp, lerp, smoothstep } from "../lib/noise.mjs";
import { rngFor } from "../lib/rng.mjs";
import { toward } from "../canyon/mesh.mjs";
import { COURSES } from "../../../sim/worlds/volcano/courses.ts";

/** The middle of the cone. */
export const CENTRE = [0, -250];
/** The lake of lava in the crater: its surface, and how far it reaches at most (the crater's wall ends it sooner). */
export const LAKE = { x: 0, z: -250, y: 330, reach: 178 };
/** How deep the rock lies under the lava, metres: enough that no coarser drawing of the rock comes through it. */
const UNDER = 7;

/** Height, and the cone's radius there. */
const CONE = [[-40, 1900], [-14, 1725], [0, 1662], [8, 1644], [48, 1612], [60, 1555], [120, 1150], [200, 860], [300, 620], [400, 450], [500, 330], [560, 262], [620, 205], [760, 90]];
/** Height, and the crater's radius there. */
const CRATER = [[300, 140], [322, 148], [345, 168], [372, 172], [380, 190], [428, 200], [436, 216], [490, 228], [500, 240], [560, 264], [760, 330]];

/** The river of lava, from the lake to the sea: x, z, the height of its surface. */
export const RIVER = [[2, -110, 330], [14, 0, 326], [30, 70, 300], [42, 150, 276], [20, 250, 250], [0, 330, 230], [-40, 430, 200], [-72, 520, 174], [-40, 630, 143], [20, 720, 120], [90, 810, 100], [130, 900, 82], [122, 1000, 67], [90, 1090, 53], [36, 1180, 40], [-10, 1260, 30], [-8, 1340, 19], [2, 1400, 9], [6, 1450, 5], [10, 1492, 0.5], [12, 1512, -4]];
/** Half the width of its lava, and of the valley's floor. */
const LAVA = { half: 15, floor: 30 };

/** The tube: x, z, its floor; from the trough that leads in to the sea. Rock lies over it from ROOF[0] to ROOF[1]. */
export const TUBE = [[540, -1130, 214], [600, -950, 186], [700, -560, 158], [860, -380, 128], [960, -180, 105], [1000, 0, 86], [990, 180, 72], [930, 380, 58], [900, 560, 46], [940, 760, 30], [1010, 940, 14], [1045, 1040, 5], [1066, 1096, 0.5], [1074, 1116, -4]];
const ROOF = [[700, -560], [900, 560]];
/** Half its width and its height, and half the width of the lava in it. */
export const BORE = { half: 32, high: 56, lava: 6 };
/** Where its roof has fallen in, and a smaller hole higher up. */
export const PITS = [{ x: 1000, z: 0, r: 60 }, { x: 905, z: -300, r: 15 }];

/** Walls of rock run out into the sea with a hole worn through each: the hole's middle, the way it is flown through, and its sizes. */
export const ARCHES = [
  { id: "west", x: -1735, z: 40, heading: 0.12, top: 104, long: 190, thick: 42, wide: 92, high: 74 },
  { id: "south-west", x: -1230, z: 842, heading: -0.86, top: 92, long: 170, thick: 38, wide: 88, high: 68 },
  { id: "north", x: 560, z: -1830, heading: 1.25, top: 110, long: 180, thick: 44, wide: 94, high: 78 },
];

/** The vents of the courses: each has a cone of its own spatter under its mouth, so that the mound drawn there (sim/flight/eruptionView.ts) lies on rock. Moving a vent asks for a rebake. */
const VENTS = COURSES.flatMap((course) => course.hazards ?? []).map(({ position: [x, y, z], radius: r }) => ({ x, y, z, r }));

/** Other islands, toward the horizon: x, z, how wide, how high. */
const ISLES = [[-5200, -6800, 1500, 620], [-7600, -3900, 900, 300], [3600, -8600, 1900, 480], [8200, -2600, 1100, 540], [-8600, 2400, 1300, 260], [6400, 6800, 1200, 420], [-2200, -9800, 700, 230]];

/** New land the lava has built out into the sea where it runs in: x, z, how wide, how high. */
const DELTAS = [[2, 1400, 104, 7.5], [1040, 1030, 74, 6]];

/** Lava runs down that far off a lava line's middle it is laid, under the banks (see `lava` below), metres. */
const WIDER = 1.35;

/** What is read off a list of [height, value], and how fast it changes there. */
function profile(list, y) {
  let i = 0;
  while (i < list.length - 2 && y > list[i + 1][0]) i++;
  const [[y0, a], [y1, b]] = [list[i], list[i + 1]];
  const slope = (b - a) / (y1 - y0);
  return [a + slope * (clamp(y, list[0][0], list[list.length - 1][0]) - y0), slope];
}

/** Catmull-Rom through the points, `step` metres apart; heights go straight, so that nothing runs uphill. */
function smooth(points, step) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]];
    const pieces = Math.max(1, Math.round(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < pieces; k++) {
      const t = k / pieces;
      out.push(p1.map((_, a) => (a > 1 ? lerp(p1[a], p2[a], t) : 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t * t * t))));
    }
  }
  out.push([...points[points.length - 1]]);
  return out;
}

const STEP = 12;
const river = smooth(RIVER, STEP);
const tube = smooth(TUBE, STEP);
const nearestTo = ([x, z]) => tube.reduce((best, p, i) => (Math.hypot(p[0] - x, p[1] - z) < Math.hypot(tube[best][0] - x, tube[best][1] - z) ? i : best), 0);
const roofed = ROOF.map(nearestTo);

/** The nearest place on a line: how far off, its height there, and how far along (in points). */
function along(line, x, z, reach) {
  let [best, at] = [reach * reach, -1];
  let t = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    if (Math.abs(a[0] - x) > reach + STEP * 2 || Math.abs(a[1] - z) > reach + STEP * 2) continue;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const u = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
    const d = (x - a[0] - dx * u) ** 2 + (z - a[1] - dz * u) ** 2;
    if (d < best) [best, at, t] = [d, i, u];
  }
  if (at < 0) return null;
  const a = line[at], b = line[at + 1];
  // To which side of the way down, for what differs from one bank to the other.
  const side = Math.sign((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0])) || 1;
  return { d: Math.sqrt(best), y: lerp(a[2], b[2], t), s: at + t, side };
}

/** The lava as it is drawn and hit: the lake, and each line of it with half its width. Read by sim/worlds/volcano/lava.ts from the scenery. */
const LINES = [
  { half: LAVA.half * WIDER, points: river },
  { half: BORE.lava * WIDER, points: tube.slice(roofed[0] - 3) },
];

export function createShape(seed) {
  const noise = createNoise(rngFor(seed, "volcano/noise")() * 4294967296);
  const random = rngFor(seed, "volcano/stacks");

  // --- The stacks -------------------------------------------------------------------------------
  const stacks = [];
  const clearOf = (x, z, r) =>
    // Not in the way out of the valley, the tube or an arch, nor against another.
    Math.hypot(x, z - 1600) > 260 && Math.hypot(x - 1120, z - 1240) > 230 && ARCHES.every((arch) => Math.hypot(x - arch.x, z - arch.z) > 230) && stacks.every((other) => Math.hypot(x - other.x, z - other.z) > r + other.r + 60);
  for (let tries = 0; tries < 4000 && stacks.length < 30; tries++) {
    // In groups off the headlands, big ones near the shore and smaller ones out to sea.
    const angle = random() * Math.PI * 2;
    const out = 1735 + 300 * random() ** 1.4;
    const [x, z] = [CENTRE[0] + Math.cos(angle) * out, CENTRE[1] + Math.sin(angle) * out];
    const r = (13 + 26 * random() ** 2) * (1 - (out - 1735) / 700);
    if (noise.noise3(Math.cos(angle) * 2.4, Math.sin(angle) * 2.4, 8.8) < -0.12 || !clearOf(x, z, r)) continue;
    stacks.push({ x, z, r, top: r * (2.1 + 1.5 * random()) });
  }

  const edge = [0, 0, 0, 0];
  const edge2 = [0, 0, 0, 0];

  /** Everything about a place on the map that does not change with height. */
  function column(x, z) {
    const wx = x + 38 * noise.noise2(x / 330 + 4.1, z / 330) + 11 * noise.noise2(x / 90, z / 90 + 9.7);
    const wz = z + 38 * noise.noise2(x / 330 + 51.3, z / 330 + 7) + 11 * noise.noise2(x / 90 + 23.1, z / 90);
    const r = Math.hypot(wx - CENTRE[0], wz - CENTRE[1]);
    const [co, si] = r > 1 ? [(wx - CENTRE[0]) / r, (wz - CENTRE[1]) / r] : [1, 0];
    // Headlands and bays; and cliffs now higher, now lower.
    const coast = 0.085 * noise.noise3(co * 2.1, si * 2.1, 1.5) + 0.05 * noise.noise3(co * 5.5, si * 5.5, 3.5) + 0.018 * noise.noise3(co * 15, si * 15, 5.5);
    const cliff = 50 + 24 * noise.noise3(co * 3.1, si * 3.1, 11.5);
    // Furrows from the rim down, each splitting into finer ones as it goes.
    const bend = 0.16 * noise.noise2(x / 300 + 8, z / 300 + 3);
    const furrow = noise.ridged3(co * 7.5 + bend, si * 7.5 - bend, r / 1500, 1) ** 3;
    const finer = noise.ridged3(co * 19 + bend * 2, si * 19 - bend * 2, r / 520 + 4, 2);
    // Old flows: tongues that lie on the slope with steep edges, one over another.
    const tongue = noise.fbm3(co * 5.2 + bend * 2.4, si * 5.2, r / 620 + 2, 3);
    const over = noise.fbm3(co * 9.1 - bend * 2, si * 9.1, r / 380 + 9, 2);
    const flows = 5.5 * smoothstep(0.02, 0.09, tongue) + 4 * smoothstep(0.12, 0.17, over) + 3 * smoothstep(0.3, 0.34, tongue);
    noise.edges2(x / 30, z / 30, 1, edge);
    noise.edges2(x / 12, z / 12, 2, edge2);
    const block = (edge[1] - 0.5) * 9 - 3 * (1 - smoothstep(0, 0.13, edge[0])) + (edge2[1] - 0.5) * 4;
    const rough = noise.fbm2(x / 46, z / 46, 4);
    const rim = 548 + 30 * noise.noise3(co * 1.7, si * 1.7, 21.5) + 12 * noise.noise3(co * 6, si * 6, 2.5) + 3 * edge2[1];
    const inner = 14 * noise.noise3(co * 2.6, si * 2.6, 31.5) + 9 * (noise.ridged3(co * 6, si * 6, 3.3, 2) - 0.5);
    const stream = along(river, x, z, 330);
    const bore = along(tube, x, z, 120);
    const near = [];
    for (const stack of stacks) if (Math.hypot(x - stack.x, z - stack.z) < stack.r + 70) near.push(stack);
    const arches = ARCHES.filter((arch) => Math.hypot(x - arch.x, z - arch.z) < arch.long + 80);
    const pits = PITS.filter((pit) => Math.hypot(x - pit.x, z - pit.z) < pit.r + 60);
    const vents = VENTS.filter((vent) => Math.hypot(x - vent.x, z - vent.z) < vent.r * 5);
    const isles = ISLES.filter(([ix, iz, wide]) => Math.hypot(x - ix, z - iz) < wide * 1.5);
    return { x, z, r, coast, cliff, furrow, finer, flows, block, rough, rim, inner, stream, bore, near, arches, pits, vents, isles, hollow: true };
  }

  /** Hard beds and soft by turns, a flow's thickness each: 1 where the rock stands out, 0 where it has worn back. */
  const bedded = (c, y) => {
    const at = (y + 5 * noise.noise2(c.x / 160, c.z / 160)) / 17;
    const turn = at - Math.floor(at);
    return smoothstep(0.28, 0.38, turn) * (1 - smoothstep(0.93, 1, turn));
  };

  /** The rock at a height over a column: below nought in rock. Close to metres near the surface. */
  function at(c, y) {
    const h = bedded(c, y);
    // The cone. Its cliffs are stretched to the height they have here.
    const yy = y > 0 && y < 200 ? (y < c.cliff ? (y * 50) / c.cliff : 50 + ((y - c.cliff) * 150) / (200 - c.cliff)) : y;
    const [wide, slope] = profile(CONE, yy);
    const high = smoothstep(50, 130, yy);
    const steep = 1 - high;
    const top = smoothstep(440, 560, y);
    let air = (c.r - wide * (1 + c.coast * (1 - smoothstep(60, 260, yy)))) / Math.sqrt(1 + slope * slope);
    air += high * ((c.furrow - 0.3) * 24 * (1 - top * 0.6) + (c.finer - 0.55) * 11) - c.flows * high * (1 - top) + c.rough * 5;
    air += steep * ((h - 0.5) * -5 + c.block * smoothstep(2, 12, y)) + (1 - steep) * (h - 0.5) * -1.6;
    air = Math.max(air, y - c.rim);
    // The crater, its wall in steps.
    if (c.r < 420 && y > LAKE.y - UNDER - 2) {
      const [open, back] = profile(CRATER, y);
      air = Math.max(air, Math.min((open + c.inner - c.r) / Math.sqrt(1 + back * back) + (h - 0.5) * 6 + c.block * 0.7 + c.rough * 3, y - (LAKE.y - UNDER)));
    }
    for (const stack of c.near) {
      const d = Math.hypot(c.x - stack.x, c.z - stack.z);
      const narrow = stack.r * (1.32 - 0.42 * clamp(y / stack.top, 0, 1));
      air = Math.min(air, Math.max(y - stack.top - c.block * 0.9 - 4 * c.rough, d - narrow - 5 * c.rough - (h - 0.4) * 3 - c.block * 0.5));
    }
    for (const [dx, dz, wide, height] of DELTAS) {
      const d = Math.hypot(c.x - dx, c.z - dz);
      if (d < wide * 1.6) air = Math.min(air, Math.max(y - height * (1.05 - 0.55 * (d / wide) ** 2) - 3.2 * c.rough - c.block * 0.12, (d - wide - 30 * c.rough - c.block) * 0.7));
    }
    for (const [ix, iz, wideness, height] of c.isles) {
      const d = Math.hypot(c.x - ix, c.z - iz) / wideness;
      air = Math.min(air, (y - height * (Math.max(0, 1 - d) ** 1.7 * 1.25 - 0.03) * (1 + 0.55 * noise.fbm3(c.x / (wideness * 0.42), c.z / (wideness * 0.42), ix, 4))) * 0.8);
    }
    for (const arch of c.arches) air = pierced(arch, c, y, h, air);
    // The valley of the river, and the lava's own bed in it.
    if (c.stream) {
      const { d, y: lava, s, side } = c.stream;
      const up = y - lava;
      // Its walls lean back more toward the sea, where the land is low and worn.
      const lean = lerp(0.34, 0.62, smoothstep(40, 110, s));
      const bay = (noise.noise3(s / 7, side * 3.3, 1.2) * 13 + noise.noise3(s / 2.6, side * 7.7, 5.2) * 5) * smoothstep(3, 30, up);
      const own = (LAVA.floor + 6 * noise.noise3(s / 4, side, 9.9) + lean * Math.max(0, up) - d + bay) / Math.sqrt(1 + lean * lean) + (h - 0.5) * 5 * smoothstep(4, 16, up) + c.block * 0.55 * smoothstep(3, 14, up);
      air = Math.max(air, Math.min(own, up - 2.5 - 2 * c.rough));
      air = Math.max(air, Math.min((LAVA.half + 0.9 * (up + 1) - d) * 0.75 + 2 * noise.noise3(s / 1.5, side, 4.4), up + UNDER));
    }
    if (c.bore) air = bored(c, y, h, air);
    for (const pit of c.pits) {
      const d = Math.hypot(c.x - pit.x, c.z - pit.z);
      const flare = pit.r + (pit.r > 30 ? 0.16 * (y - 90) : 0);
      const floor = c.bore ? c.bore.y : 80;
      air = Math.max(air, Math.min(flare - d + c.block * 0.6 + (h - 0.5) * 4 + 6 * c.rough, y - floor - (pit.r > 30 ? 2 + Math.max(0, 7 - 0.3 * (pit.r - d)) : 20)));
    }
    for (const { x, y: mouth, z, r } of c.vents) {
      // Steep, and hollow under the mouth.
      const d = Math.hypot(c.x - x, c.z - z);
      const down = mouth - y;
      if (down > r * 5) continue;
      air = Math.min(air, Math.max((d - r * 1.65 - Math.max(0, down) * 0.45 - 2 * c.rough) / 1.1, r * (0.22 + 0.38 * (1 - smoothstep(0.6, 1, d / r))) - down));
    }
    if (Math.abs(air) < 6) air += 0.9 * noise.fbm3(c.x / 9, y / 7, c.z / 9, 2);
    return air;
  }

  /** The tube: a ridge of its own flow over it, its bore, and open troughs at both ends. */
  function bored(c, y, h, air) {
    const { d, y: floor, s, side } = c.bore;
    const up = y - floor;
    const inside = Math.min(s - roofed[0], roofed[1] - s);
    if (inside > -1.5) {
      // At least so much rock round the bore, swelling where the land over it is thin; the mouths end rough.
      const shell = 17 + 4 * c.rough;
      const ridge = Math.max(Math.hypot(d, Math.max(0, up - BORE.high * 0.45) * 1.15) - BORE.half - shell, (-inside - 0.3) * STEP + c.block * 0.5);
      air = Math.min(air, Math.max(ridge, y - floor - BORE.high - shell));
    }
    // A flat floor with benches where the lava once stood, and a round head.
    const bench = 2.6 * (1 - smoothstep(0.1, 0.14, up / BORE.high)) + 1.5 * (1 - smoothstep(0.24, 0.27, up / BORE.high));
    const across = BORE.half - bench + 3.5 * noise.noise3(s / 2.2, side * 2.2, up / 26) + (h - 0.5) * 1.5;
    const head = clamp((up / BORE.high - 0.34) / (0.66 + 0.06 * noise.noise2(s / 1.7, 7.1)), 0, 2);
    const open = inside < 0 || !c.hollow;
    let bore = (1 - Math.sqrt((d / across) ** 2 + head * head)) * BORE.half;
    if (open) bore = inside < 0 ? (BORE.half + 0.45 * Math.max(0, up) - d + c.block * 0.5 * smoothstep(4, 14, up) + 5 * c.rough) * 0.9 : -1e3;
    const bed = up - 1.2 - 1.4 * c.rough - 0.03 * d;
    let hole = Math.min(bore, bed);
    // The stream's own bed.
    if (s > roofed[0] - 3) hole = Math.max(hole, Math.min(bore, (BORE.lava + 0.9 * (up + 1) - d) * 0.75, up + UNDER));
    return Math.max(air, hole);
  }

  /** A wall of rock run out from the land, and the hole the sea has worn through it. */
  function pierced(arch, c, y, h, air) {
    const co = Math.cos(arch.heading), si = Math.sin(arch.heading);
    const a = (c.x - arch.x) * co - (c.z - arch.z) * si;
    const b = (c.x - arch.x) * si + (c.z - arch.z) * co;
    const wander = noise.noise2(a / 55 + arch.x, 3.3);
    const top = arch.top + 14 * wander - 26 * smoothstep(0.4, 1, Math.abs(a) / arch.long) + c.block * 1.2;
    const half = arch.thick / 2 + (arch.top - y) * 0.11 + 8 * noise.noise2(a / 34, arch.z) + c.block * 0.6;
    const wall = Math.max(Math.abs(b + 9 * wander) - half - (h - 0.5) * 4, y - top, Math.abs(a) - arch.long);
    const up = y / arch.high;
    const wide = arch.wide / 2 + 3 + 6 * noise.noise3(y / 24, arch.x + Math.sign(a), b / 40) * clamp(up * 1.6, 0, 1) + (h - 0.5) * 3;
    const head = clamp((up - 0.4) / (0.62 + 0.06 * noise.noise3(a / 15, arch.z, b / 30)), 0, 2);
    const hole = Math.min((1 - Math.sqrt((a / wide) ** 2 + head * head)) * Math.min(wide, arch.high * 0.58), 95 - Math.abs(b));
    return Math.max(Math.min(air, wall), Math.abs(b) < 95 ? hole : -1e3);
  }

  // --- The columns ------------------------------------------------------------------------------
  /** From one column's middle to the next, and their radius. */
  const APART = 5.4;
  const RADIUS = APART / Math.sqrt(3);
  const COLUMN_CELL = 12;
  let standing = null;
  /** Basalt columns along the coast, packed like a honeycomb: x, z and top of each, and a grid to find them by. */
  function columns() {
    if (standing) return standing;
    const list = [];
    const cells = new Map();
    const rows = APART * (Math.sqrt(3) / 2);
    for (let k = Math.floor(-2200 / rows); k * rows < 2200; k++)
      for (let i = Math.floor(-2200 / APART); i * APART < 2200; i++) {
        const x = (i + (k & 1) / 2) * APART;
        const z = k * rows;
        const out = Math.hypot(x - CENTRE[0], z - CENTRE[1]);
        if (out < 1400 || out > 2150 || Math.hypot(x, z) > 2150) continue;
        const field = noise.fbm2(x / 240 + 30, z / 240, 2);
        if (field < 0.1) continue;
        if (ARCHES.some((arch) => Math.abs((x - arch.x) * Math.cos(arch.heading) - (z - arch.z) * Math.sin(arch.heading)) < arch.wide / 2 + 10 && Math.hypot(x - arch.x, z - arch.z) < 150)) continue;
        if (Math.hypot(x - 10, z - 1440) < 180 || Math.hypot(x - 1050, z - 1060) < 130) continue;
        const c = column(x, z);
        // They stand along the shore, not round a vent out in the sea.
        c.vents = [];
        const off = at(c, 4);
        const far = 16 + 46 * smoothstep(0.1, 0.36, field);
        if (off < -3 || off > far) continue;
        // A stair down from the cliff into the sea, in uneven steps.
        const step = noise.noise2(x / 15, z / 15 + 60) * 9 + (rngFor(seed, `c${i},${k}`)() - 0.5) * 5;
        const top = (c.cliff * 0.95 + 4) * clamp(1 - Math.max(0, off) / far, 0, 1) ** 1.5 * smoothstep(0.08, 0.2, field) + step - 1;
        if (top < 0.6) continue;
        const n = list.push([x, z, top]) - 1;
        const key = Math.floor(x / COLUMN_CELL) * 4096 + Math.floor(z / COLUMN_CELL);
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(n);
      }
    return (standing = { list, cells });
  }
  /** The top of the column that stands over a place, or far below if none does. */
  function columnTop(x, z) {
    const { list, cells } = columns();
    let top = -1e3;
    for (let k = Math.floor((z - APART) / COLUMN_CELL); k <= Math.floor((z + APART) / COLUMN_CELL); k++)
      for (let i = Math.floor((x - APART) / COLUMN_CELL); i <= Math.floor((x + APART) / COLUMN_CELL); i++)
        for (const n of cells.get(i * 4096 + k) ?? []) if (Math.hypot(list[n][0] - x, list[n][1] - z) < RADIUS * 0.93) top = Math.max(top, list[n][2]);
    return top;
  }

  // --- The light of the lava -------------------------------------------------------------------
  /** Places on the lava that stand for the whole of it: x, y, z, how much they give, and whether they lie in the tube. */
  const lamps = [];
  for (const [ring, count] of [[0, 1], [60, 7], [115, 13], [150, 18]]) for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    lamps.push([LAKE.x + Math.cos(a) * ring, LAKE.y, LAKE.z + Math.sin(a) * ring, (Math.PI * 165 ** 2) / 39, false]);
  }
  for (let i = 8; i < river.length; i += 2) if (river[i][2] > 0) lamps.push([river[i][0], river[i][2], river[i][1], 2 * LAVA.half * 2 * STEP * 1.5, false]);
  for (let i = roofed[0] - 2; i < tube.length; i++) if (tube[i][2] > 0) {
    const open = i < roofed[0] + 1 || i > roofed[1] - 1 || Math.hypot(tube[i][0] - PITS[0].x, tube[i][1] - PITS[0].z) < 50;
    lamps.push([tube[i][0], tube[i][2], tube[i][1], 2 * BORE.lava * STEP * 1.7, !open]);
  }

  return {
    column,
    at,
    /** What is hard: the rock, the lava as it lies, and the columns. */
    solid(c, y) {
      let lava = -1e3;
      if (c.stream && c.stream.d < LAVA.half * WIDER) lava = c.stream.y;
      if (c.bore && c.bore.s > roofed[0] - 3 && c.bore.d < BORE.lava * WIDER) lava = Math.max(lava, c.bore.y);
      if (Math.hypot(c.x - LAKE.x, c.z - LAKE.z) < LAKE.reach) lava = Math.max(lava, LAKE.y);
      c.column ??= columnTop(c.x, c.z);
      // Lava counts only where it lies open: under the rock there is rock.
      return Math.min(at(c, y), Math.max(y - lava, lava - y - 30), y - c.column);
    },
    /** Toward the light on the rock, as sim/worlds/volcano/look.ts has it. */
    /** How fine the land flown over is sampled and how near the drawing keeps to it, metres: less than the canyon's is, as there is less of it. */
    fine: { h: 400 / 120, hy: 2.2, errors: [0.55, 2, 6] },
    toLight: toward({ azimuth: -98, elevation: 26 }),
    /** The top of the rock at a place, with the arches left out and the tube's bore filled. */
    ground(x, z) {
      const c = column(x, z);
      c.arches = [];
      c.hollow = false;
      let y = 700;
      while (y > -14 && at(c, y) >= 0) y -= 8;
      if (y <= -14) return -14;
      let [low, high] = [y, y + 8];
      for (let i = 0; i < 6; i++) {
        const middle = (low + high) / 2;
        if (at(c, middle) < 0) low = middle;
        else high = middle;
      }
      return low;
    },
    /** The light that reaches a place on the rock from the lava, 0 to 1: its root, so that the faint end keeps its steps. */
    glow([x, y, z], [nx, ny, nz], land) {
      const c = along(tube, x, z, 60);
      const inTube = c !== null && c.s > roofed[0] && c.s < roofed[1] && y - c.y < BORE.high + 4 && land.height(x + nx * 4, z + nz * 4) > y + 8;
      let sum = 0;
      for (const [lx, ly, lz, size, hidden] of lamps) {
        if (inTube ? ly > y + 60 : hidden) continue;
        const dx = lx - x, dy = ly - y, dz = lz - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > (inTube ? 140 * 140 : 640 * 640)) continue;
        const d = Math.sqrt(d2);
        // It shines up, so a place low beside it gets little; a rough surface catches some even side on.
        const give = Math.max(0.12, -dy / d);
        const take = Math.max(0, (dx * nx + dy * ny + dz * nz) / d * 0.8 + 0.2);
        let part = (size * give * take) / (d2 + size * 0.5);
        if (part < 1e-4) continue;
        if (!inTube && d > 25)
          for (let i = 1; i < 8; i++) {
            const t = i / 8;
            const over = land.height(x + nx * 4 + (dx - nx * 4) * t, z + nz * 4 + (dz - nz * 4) * t) - (y + 3 + ny * 2 + dy * t);
            part *= 1 - smoothstep(0, 10, over);
            if (part < 1e-4) break;
          }
        sum += part;
      }
      return Math.sqrt(clamp(sum / 4.5, 0, 1));
    },
    /** Charred trunks, scrub and boulders to a hectare: the scrub only low down, on the sides the lava has left alone. */
    grows(x, y, z, level) {
      if (y < 4 || along(river, x, z, 60) || along(tube, x, z, 45)) return null;
      const stand = smoothstep(0, 0.4, noise.fbm2(x / 210 + 90, z / 210, 3));
      const low = 1 - smoothstep(130, 260, y);
      const sea = Math.hypot(x - CENTRE[0], z - CENTRE[1]) > 1100 ? 1 : 0.4;
      return [low * stand * 15, low * sea * stand * 150, 0, 8 + 26 * smoothstep(0.1, 0.5, noise.noise2(x / 130, z / 130 + 44))];
    },
    sizes: (random) => [2.4 + 2.6 * random(), 0.9 + 1.1 * random(), 1, 0.8 + 4.2 * random() ** 3],
    /** What the scenery holds besides the land: where the lava lies, and the columns. */
    extra(out) {
      const { list } = columns();
      list.sort((a, b) => Math.floor(a[1] / 60) - Math.floor(b[1] / 60) || a[0] - b[0]);
      standing = null;
      const round = (v) => Math.round(v * 10) / 10;
      return {
        river: [],
        lava: { lake: LAKE, lines: LINES.map(({ half, points }) => ({ half: round(half), points: points.map((p) => p.map(round)) })) },
        columns: { count: list.length, radius: round(RADIUS * 0.985), at: out.changes(Int32Array.from(list.flatMap(([x, z, top]) => [x * 10, z * 10, top * 20].map(Math.round))), 3) },
      };
    },
    /** What is hard besides the squares of rock, as build.mjs takes them: the lava and the columns, in squares of their own. */
    hard() {
      const pieces = new Map();
      const add = (...t) => {
        const [x, z] = [Math.floor(t[0] / 200) * 200, Math.floor(t[2] / 200) * 200];
        const key = `${x},${z}`;
        if (!pieces.has(key)) pieces.set(key, { square: { x: x - 40, z: z - 40, size: 280 }, list: [], things: [] });
        pieces.get(key).list.push(...t);
      };
      for (const [from, ...corners] of lavaTriangles()) add(...from, ...corners.flat());
      for (const [x, z, top] of columns().list)
        for (let e = 0; e < 6; e++) {
          const [a, b] = [e, e + 1].map((n) => [x + RADIUS * Math.sin((n * Math.PI) / 3), z + RADIUS * Math.cos((n * Math.PI) / 3)]);
          add(x, top, z, a[0], top, a[1], b[0], top, b[1]);
          add(a[0], top, a[1], a[0], -6, a[1], b[0], top, b[1]);
          add(b[0], top, b[1], a[0], -6, a[1], b[0], -6, b[1]);
        }
      return [...pieces.values()].map(({ square, list, things }) => ({ square, things, levels: [{ soup: Float32Array.from(list) }] }));
    },
    stacks,
  };
}

/** The lava's surface in triangles, laid as sim/worlds/volcano/lava.ts lays it. */
export function lavaTriangles() {
  const out = [];
  const around = 48;
  for (let i = 0; i < around; i++) {
    const at = (n, r) => [LAKE.x + Math.cos((n / around) * Math.PI * 2) * r, LAKE.y, LAKE.z + Math.sin((n / around) * Math.PI * 2) * r];
    for (let r = 0; r < 6; r++) {
      const [a, b] = [(r / 6) * LAKE.reach, ((r + 1) / 6) * LAKE.reach];
      out.push([at(i, a), at(i, b), at(i + 1, b)], [at(i, a), at(i + 1, b), at(i + 1, a)]);
    }
  }
  for (const { half, points } of LINES) {
    const sides = points.map(([x, z, y], i) => {
      const [p, q] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]];
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const [dx, dz] = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
      return [-1, 1].map((side) => [x - dz * half * side, y, z + dx * half * side]);
    });
    for (let i = 1; i < sides.length; i++) out.push([sides[i - 1][0], sides[i - 1][1], sides[i][0]], [sides[i - 1][1], sides[i][1], sides[i][0]]);
  }
  return out;
}
