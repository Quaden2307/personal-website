/**
 * The shape of the glacier, as one function of space: below nought in rock or ice, above nought in air. It is baked by
 * ../canyon/build.mjs --world glacier, with the same tools as the canyon.
 *
 * A river of ice (TRUNK) comes down from a high snowfield in the north between two walls of black peaks, breaks up
 * over a step into towers and clefts (the icefall), and ends in a cliff over a frozen lake. Its meltwater has cut a way
 * through it from end to end (WAY): an open crevasse down from the icefall, and a cave under the ice from there to the
 * lake, with two shafts in its roof. Ice hangs off both walls in cliffs that lean out (HANGING), with a loose lip over
 * each place where a course has ice fall (LIPS). Icebergs stand frozen in the lake, two of them with holes worn through.
 *
 * Metres, +X east, +Y up, +Z south, as the simulator's. Nothing here is a real place.
 */
import { createNoise, clamp, lerp, smoothstep } from "../lib/noise.mjs";
import { rngFor } from "../lib/rng.mjs";
import { LATTICE, toward } from "../canyon/mesh.mjs";
import { COURSES } from "../../../sim/worlds/glacier/courses.ts";

/** The height of the frozen lake (LAKE in sim/worlds/glacier/index.ts). */
export const LAKE = 8;

/** The river of ice and the lake below it: z, the x of its middle, the height of its surface, half its width. Below FRONT it is the lake's. */
const TRUNK = [[-3400, -260, 470, 1000], [-2500, -180, 436, 900], [-1800, -110, 402, 800], [-1200, 0, 366, 620], [-820, 60, 338, 520], [-560, 80, 318, 480], [-130, 60, 208, 460], [200, 10, 182, 470], [700, -50, 142, 490], [1000, -80, 108, 520], [1200, -60, 100, 640], [1540, 0, 100, 740], [1880, 40, 100, 600], [2080, 60, 100, 330], [2200, 60, 100, 90], [2600, 40, 100, 30], [3400, 0, 120, 60]];
/** Where the ice ends, z at its middle. */
const FRONT = 1050;
/** Where it breaks up, from north to south: begins, is at its worst, is still, and is whole again. */
const ICEFALL = [-650, -540, -170, -60];

/** The way through the ice: x, z, its floor, from the lake up. It is a cave as far as ROOF, and open above from there. */
export const WAY = [[-282, 1180, 10], [-268, 1075, 12], [-240, 950, 15], [-182, 760, 25], [-76, 570, 38], [44, 400, 52], [104, 230, 66], [98, 120, 78], [60, 0, 94], [0, -120, 114], [-50, -230, 142], [-84, -330, 182], [-104, -410, 226]];
const ROOF = [104, 230];
/** Half its width and its height where it is a cave; half its floor's width where it is open. */
export const BORE = { half: 32, high: 56, open: 25 };
/** The shafts in its roof: water once fell down them. */
export const SHAFTS = [{ x: -182, z: 760, r: 17 }, { x: 44, z: 400, r: 21 }];

/** Ice hanging off a wall: which one (-1 west, 1 east), from and to (z), the height of its underside at the brink, and how far out from the edge of the river the brink stands. */
const HANGING = [{ side: 1, from: 180, to: 860, y: 262, out: 46 }, { side: -1, from: -620, to: 60, y: 350, out: 44 }];

/** Where a smaller river of ice comes in through a gap in the walls: on which side, and at what z. */
const GAPS = [{ side: 1, z: -1000, wide: 210 }, { side: -1, z: 560, wide: 170 }, { side: -1, z: -1750, wide: 260 }];

/** Icebergs with a hole worn through: the hole's middle, the way it is flown through, and its sizes. */
export const ARCHES = [
  { id: "east", x: 330, z: 1610, heading: 0.95, top: 104, long: 120, thick: 44, wide: 88, high: 72 },
  { id: "west", x: -380, z: 1600, heading: 2.1, top: 92, long: 105, thick: 40, wide: 84, high: 66 },
];

/** The lips the courses' ice falls from: each juts out from the wall behind it (the way of its heading) over the place the ice comes down on. Moving one asks for a rebake. */
const LIPS = COURSES.flatMap((course) => course.hazards ?? []).filter(({ kind }) => kind === "icefall").map(({ position: [x, y, z], radius: r, height, heading }) => ({ x, z, r, y: y + height, ux: -Math.sin(heading), uz: -Math.cos(heading) }));

/** What is read off a list by its first number, eased from one to the next. */
function read(list, z) {
  let i = 0;
  while (i < list.length - 2 && z > list[i + 1][0]) i++;
  const [a, b] = [list[i], list[i + 1]];
  const t = clamp((z - a[0]) / (b[0] - a[0]), 0, 1);
  const s = lerp(t, t * t * (3 - 2 * t), 0.5);
  return [1, 2, 3].map((n) => lerp(a[n], b[n], s));
}

/** Catmull-Rom through the points, `step` metres apart; heights go straight. */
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
/** How fine the land flown over is sampled, and how near the drawing keeps to it, metres. */
const FINE = { h: 400 / 120, hy: 2.2, errors: [1.5, 3.5, 9] };
const way = smooth(WAY, STEP);
/** How far along it the roof ends. */
const roofed = way.reduce((best, p, i) => (Math.hypot(p[0] - ROOF[0], p[1] - ROOF[1]) < Math.hypot(way[best][0] - ROOF[0], way[best][1] - ROOF[1]) ? i : best), 0);

/** The nearest place on the way through: how far off, its floor there, how far along (in points) and on which side; or null if none is within `reach`. */
function along(x, z, reach) {
  let [best, at, t] = [reach * reach, -1, 0];
  for (let i = 0; i < way.length - 1; i++) {
    const a = way[i], b = way[i + 1];
    if (Math.abs(a[0] - x) > reach + STEP * 2 || Math.abs(a[1] - z) > reach + STEP * 2) continue;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const u = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
    const d = (x - a[0] - dx * u) ** 2 + (z - a[1] - dz * u) ** 2;
    if (d < best) [best, at, t] = [d, i, u];
  }
  if (at < 0) return null;
  const a = way[at], b = way[at + 1];
  return { d: Math.sqrt(best), y: lerp(a[2], b[2], t), s: at + t, side: Math.sign((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0])) || 1 };
}

export function createShape(seed) {
  const noise = createNoise(rngFor(seed, "glacier/noise")() * 4294967296);
  const random = rngFor(seed, "glacier/bergs");

  // --- The icebergs ---------------------------------------------------------------------------
  const bergs = [];
  for (let tries = 0; tries < 4000 && bergs.length < 26; tries++) {
    const [x, z] = [(random() - 0.5) * 1400, 1130 + 860 * random()];
    const big = random() ** 2;
    const r = 11 + 30 * big;
    if (Math.hypot(x / 680, (z - 1540) / 470) > 1 || ARCHES.some((arch) => Math.hypot(x - arch.x, z - arch.z) < 190 + r) || Math.hypot(x + 275, z - 1180) < 130 + r || bergs.some((other) => Math.hypot(x - other.x, z - other.z) < r + other.r + 35)) continue;
    const turn = random() * Math.PI * 2;
    const high = r * (0.55 + 1.15 * random());
    const sides = 4 + Math.floor(random() * 3);
    const planes = Array.from({ length: sides }, (_, i) => {
      const a = turn + ((i + 0.55 * random()) / sides) * Math.PI * 2;
      const lean = 0.1 + 0.42 * random() ** 2;
      return [Math.cos(a) * Math.cos(lean), Math.sin(lean), Math.sin(a) * Math.cos(lean), r * (0.62 + 0.5 * random())];
    });
    // One or two tops, the steeper a wedge.
    for (const [steep, share] of [[0.12 + 0.3 * random(), 1], [0.4 + 0.5 * random(), 0.9]]) {
      const a = random() * Math.PI * 2;
      planes.push([Math.cos(a) * Math.sin(steep), Math.cos(steep), Math.sin(a) * Math.sin(steep), high * share]);
    }
    bergs.push({ x, z, r, size: clamp(r / 30, 0.3, 1), planes });
  }

  const edge = [0, 0, 0, 0];

  /** Everything about a place on the map that does not change with height. */
  function column(x, z) {
    const wx = x + 34 * noise.noise2(x / 310 + 4.1, z / 310) + 9 * noise.noise2(x / 80, z / 80 + 9.7);
    const wz = z + 34 * noise.noise2(x / 310 + 51.3, z / 310 + 7) + 9 * noise.noise2(x / 80 + 23.1, z / 80);
    const [middle, level, half] = read(TRUNK, wz);
    const across = x - middle;
    const side = across < 0 ? -1 : 1;
    /** How far outside the river's edge. */
    const d = Math.abs(wx - middle) - half;
    /** Over the walls and past the edge of what is flown the small shapes go: no one is ever near them. */
    const close = (1 - smoothstep(2450, 3100, Math.hypot(x, z))) * (1 - 0.8 * smoothstep(420, 620, d));
    const rough = close * noise.fbm2(x / 46, z / 46, 3);
    const broad = noise.fbm2(x / 420, z / 420 + 3.3, 3);

    // The ice: its surface, hummocky, a little higher in the middle; how far up from its front.
    const front = FRONT + 46 * noise.noise2(x / 190, 5.5) + 16 * noise.noise2(x / 52, 8.5) - 0.00032 * across * across;
    const hump = 10 * (1 - clamp(Math.abs(across) / half, 0, 1.3) ** 2);
    const slump = smoothstep(-20, 170, front - z);
    const surface = level - 8 + hump * 1.4 + 9 * broad + 2.4 * rough - 16 * (1 - slump);

    // The mountains: up from the edge of the ice to a crest, in spurs and gullies, and down to the ice fields outside.
    const base = lerp(surface, 13, smoothstep(front - 80, front + 90, wz));
    const wander = noise.noise2(side * 7.7, z / 330) * 90;
    const crestAt = 350 + wander + 40 * noise.noise2(x / 150, z / 150 + 31);
    const fold = 0.5 * noise.noise2(x / 300 + 3, z / 300);
    const spur = noise.ridged3(x / 470 + fold, z / 330 - fold, side * 3.1, 3, 2.3, 0.42);
    const spire = noise.ridged3(x / 105 + 3 + fold, z / 88, 7.1, 1);
    let crest = 520 + 125 * noise.noise2(side * 5.3 + 2, z / 430) + 70 * noise.noise2(side * 9.1, z / 170);
    // Lower at the south end, where the lake lies open to the moon.
    crest = lerp(crest, 330 + 90 * noise.noise2(x / 260, z / 260 + 12), smoothstep(1500, 2250, z));
    const pass = GAPS.reduce((most, gap) => (gap.side === side ? Math.max(most, Math.exp(-(((wz - gap.z) / gap.wide) ** 2) * 2)) : most), 0);
    crest = lerp(crest, base + 105, pass);
    const outside = clamp(190 + 110 * noise.fbm2(x / 900 + 7, z / 900, 2) - z * 0.035, 60, 420);
    const inner = clamp(d / crestAt, 0, 1);
    const outer = clamp((d - crestAt) / 560, 0, 1);
    let mount = d < crestAt ? lerp(base, crest, inner ** 0.82) : lerp(crest, outside, 1 - (1 - outer) ** 1.7);
    const steep = smoothstep(0.03, 0.22, inner) * (1 - smoothstep(0.55, 1, outer)) * (1 - smoothstep(0.35, 0.8, pass));
    mount += steep * ((spur - 0.66) * 330 + (spire - 0.55) * 46 * close);
    // Lone peaks out on the ice fields.
    const lone = noise.ridged3(x / 620 + 20, z / 620, 11.3, 3);
    const nunatak = smoothstep(0.66, 0.9, lone) * outer;
    mount += nunatak * 330 * (0.55 + spur * 0.6);
    // Past the edge of what is flown: range after range.
    const away = Math.hypot(x, z);
    if (away > 2300) {
      const range = noise.ridged3(x / 2300, z / 2300, 4.4, 4) ** 2.2;
      mount = lerp(mount, 90 + 620 * range + 50 * noise.fbm2(x / 700, z / 700, 2), smoothstep(2500, 3600, away));
    }
    const rugged = clamp(steep + nunatak + smoothstep(2600, 3600, away) * 0.6, 0, 1);
    // Under the ice and the lake the rock falls away.
    let height = d < 0 && away < 3600 ? lerp(Math.max(-10, base - 5 + d * 0.9), mount, smoothstep(2600, 3600, away)) : mount - 5 * (1 - smoothstep(0, 40, d));
    height = clamp(height, -10, 668);
    noise.edges2(x / 27, z / 27, 1, edge);
    const block = close * ((edge[1] - 0.5) * 9 - 3 * (1 - smoothstep(0, 0.13, edge[0])));
    noise.edges2(x / 11, z / 11, 2, edge);
    const chip = close * (edge[1] - 0.5) * 4;

    // Where the ice goes over its step: towers with clefts between them, each leaning its own way.
    const broken = d < 30 ? smoothstep(ICEFALL[0], ICEFALL[1], z) * (1 - smoothstep(ICEFALL[2], ICEFALL[3], z)) * (1 - smoothstep(-40, 20, d) * 0.6) : 0;
    let tower = 0;
    let cleft = 1;
    if (broken > 0) {
      const size = 38;
      noise.edges2(x / size + 0.25 * rough, z / (size * 0.72), 3, edge);
      tower = broken * ((edge[1] - 0.42) * 40 + (edge[2] * (edge[1] * 7 % 1 - 0.5) + edge[3] * (edge[1] * 13 % 1 - 0.3)) * 26);
      cleft = edge[0] * size - 4.2 * broken;
    }
    // Crevasses: bands across the ice, bowed by its flow, each of its own width, depth and reach. Two sets, one above the icefall and one below.
    let gap = -99;
    let deep = 0;
    if (d < 10 && close > 0) {
      const bowed = wz + across * across * 0.00042 + 12 * noise.noise2(x / 120, z / 120 + 77);
      const own = z < (ICEFALL[0] + ICEFALL[3]) / 2 ? [64, smoothstep(-1900, -1500, z)] : [58, smoothstep(-140, 20, z)];
      const band = Math.floor(bowed / own[0]);
      for (let b = band - 1; b <= band + 1; b++) {
        const r = (n) => { const v = Math.sin(b * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v); };
        const line = (b + 0.2 + 0.6 * r(1)) * own[0];
        const reach = smoothstep(-0.12, 0.34, noise.noise2(x / 230 + b * 5.17, b * 3.3) + 0.16 * (r(2) - 0.4)) * own[1] * (1 - smoothstep(-70, 5, d));
        const wide = (4 + 7.5 * r(3) ** 1.5) * reach - 1.2;
        const g = wide - Math.abs(bowed - line);
        if (g > gap) [gap, deep] = [g, (20 + 26 * r(4)) * reach];
      }
    }
    const bore = along(x, z, 130);
    const near = bergs.filter((berg) => Math.hypot(x - berg.x, z - berg.z) < berg.r * 1.6 + 20);
    const arches = ARCHES.filter((arch) => Math.hypot(x - arch.x, z - arch.z) < arch.long + 60);
    const shafts = SHAFTS.filter((shaft) => Math.hypot(x - shaft.x, z - shaft.z) < shaft.r + 50);
    const lips = LIPS.filter((lip) => Math.hypot(x - lip.x, z - lip.z) < 260);
    return { x, z, wz, d, side, across, half, front, surface, height, rugged, close, rough, block, chip, broken, tower, cleft, gap, deep, bore, near, arches, shafts, lips, hollow: true };
  }

  /** The rock alone. */
  function rockAt(c, y) {
    let air = (y - c.height) * (0.86 - 0.34 * c.rugged);
    if (c.rugged > 0.02) {
      // Beds tipped up by the folding of the range, and joints through them.
      const at = (y + c.x * 0.32 + 6 * noise.noise2(c.x / 130, c.z / 130)) / 19;
      const turn = at - Math.floor(at);
      const ledge = smoothstep(0.1, 0.35, turn) * (1 - smoothstep(0.86, 1, turn));
      air -= c.rugged * ((ledge - 0.5) * 6.5 * c.close + c.block * 0.75 + c.chip * 0.5 + c.rough * 7);
    } else air -= c.rough * 1.5;
    return air;
  }

  /** The ice alone: the river with its towers and crevasses, what hangs off the walls, the bergs. Far from any it is a big number. */
  function iceAt(c, y) {
    let air = 1e3;
    if (c.d < 90 && c.front - c.z > -60) {
      const top = c.surface + c.tower;
      const under = top - y;
      // The front: a cliff that has broken off in slabs.
      const back = c.front - c.z + c.block * 0.9 + c.chip * 0.5 + 4 * noise.noise3(c.x / 21, y / 17, c.z / 21) + 0.07 * (y - 50);
      air = Math.max(y - top, -back * 0.85, (c.d - 24) * 0.7);
      if (c.broken > 0) air = Math.max(air, Math.min(-c.cleft, 34 * c.broken - under));
      if (c.gap > -3) air = Math.max(air, Math.min(c.gap - clamp(under, 0, 60) * 0.07, c.deep - under));
    }
    for (const { side, from, to, y: foot, out } of HANGING) {
      const inside = Math.min(c.z - from, to - c.z);
      if (c.side !== side || inside < -50 || c.d < -60 || c.d > 420) continue;
      const wave = 15 * noise.noise2(c.z / 70, side * 4) + 6 * noise.noise2(c.z / 24, side * 8);
      const ends = 26 * (1 - smoothstep(0, 150, inside));
      // It leans out as it nears its brink, in towers about to go.
      const brink = out + wave * 0.8 + c.block * 0.9 + ends * 1.4 - 0.12 * (y - foot);
      const bottom = foot + wave * 0.6 + ends * 0.6 + 0.34 * Math.max(0, c.d - out) + 3 * c.rough + c.chip;
      const top = foot + 52 + wave + c.block * 1.6 - ends * 1.6 + 0.3 * Math.max(0, c.d - out) + 4 * c.rough;
      // Clefts behind the towers, ready to part.
      const turn = (c.z + 14 * c.rough) / 46;
      const cleft = c.d < out + 75 ? Math.min(3.4 - Math.abs(turn - Math.floor(turn) - 0.5) * 46 - (c.d - out) * 0.03, 30 - top + y) : -1e3;
      air = Math.min(air, Math.max((brink - c.d) * 0.8, bottom - y, y - top, c.block - inside, c.d - out - 190 - wave * 2, cleft));
    }
    for (const berg of c.near) {
      const [dx, dz, up] = [c.x - berg.x, c.z - berg.z, y - LAKE];
      // Broken off along a few planes, each its own way: no two alike.
      let inside = -1e3;
      for (const [nx, ny, nz, off] of berg.planes) inside = Math.max(inside, dx * nx + up * ny + dz * nz - off);
      air = Math.min(air, inside - c.block * 0.22 * berg.size - c.chip * 0.25 - 2.5 * c.rough);
    }
    return air;
  }

  /** A loose lip, out over the place the ice comes down on. */
  function lipAt(c, y) {
    let air = 1e3;
    for (const { x, z, r, y: foot, ux, uz } of c.lips) {
      const [dx, dz] = [c.x - x, c.z - z];
      const on = dx * ux + dz * uz;
      const off = Math.abs(dx * uz - dz * ux);
      if (on > 230) continue;
      const wide = r * 1.3 + Math.max(0, on) * 0.12 + 3 * c.rough + c.chip * 0.6;
      const bottom = foot + 2.5 + 0.1 * Math.max(0, on) + 2.5 * noise.noise2(c.x / 9, c.z / 9) + c.chip * 0.3;
      const top = foot + 27 + 0.34 * Math.max(0, on) + c.block + 3 * c.rough;
      air = Math.min(air, Math.max(off - wide, -on - r * 1.15 + c.chip * 0.6 - (y - foot) * 0.1, bottom - y, y - top));
    }
    return air;
  }

  /** The samples (LATTICE) of the pieces that hang on nothing, which are left out. */
  let loose = new Set();
  const isLoose = (x, y, z) => {
    const [i, j, k] = [Math.floor(x / FINE.h + 1e-6), Math.floor((y - LATTICE.low) / FINE.hy + 1e-6), Math.floor(z / FINE.h + 1e-6)];
    for (let n = 0; n < 8; n++) if (loose.has(LATTICE.key(i + (n & 1), j + ((n >> 1) & 1), k + (n >> 2)))) return true;
    return false;
  };

  /** The rock or the ice at a height over a column: below nought in it. Close to metres near the surface. */
  function at(c, y) {
    const air = whole(c, y);
    return air < 0 && loose.size && isLoose(c.x, y, c.z) ? 0.5 - air : air;
  }

  /** The same, with what hangs on nothing. */
  function whole(c, y) {
    let air = Math.min(rockAt(c, y), iceAt(c, y));
    if (c.bore) air = bored(c, y, air);
    for (const shaft of c.shafts) {
      const d = Math.hypot(c.x - shaft.x, c.z - shaft.z);
      // Fluted by the water, and open to the sky.
      const a = Math.atan2(c.x - shaft.x, c.z - shaft.z);
      const flare = shaft.r + 1.6 * Math.sin(a * 7 + y * 0.05) + 5 * smoothstep(20, 0, c.surface - y) + 2 * noise.noise2(y / 14, shaft.x);
      if (c.hollow) air = Math.max(air, Math.min(flare - d, y - (c.bore ? c.bore.y : 30) - 20));
    }
    if (c.lips.length) air = Math.min(air, lipAt(c, y));
    for (const arch of c.arches) air = pierced(arch, c, y, air);
    if (Math.abs(air) < 6) air += 0.7 * c.close * noise.noise3(c.x / 10, y / 9, c.z / 10);
    return air;
  }

  /** The way through: a cave with a flat floor and a scalloped round head, and a deep crevasse above where its roof ends. */
  function bored(c, y, air) {
    const { d, y: floor, s, side } = c.bore;
    const up = y - floor;
    const bed = up - 1 - 1.2 * c.rough - 0.02 * d;
    const scallop = 1.7 * noise.noise3(c.x / 11, up / 7, c.z / 11) + 3 * noise.noise3(s / 2.4, side * 2.2, up / 30);
    if (s < roofed) {
      // Rough where the roof has broken off at either end.
      if (!c.hollow || (roofed - s) * STEP < c.block * 0.5) return air;
      const across = BORE.half + scallop - 3 * (1 - smoothstep(0.05, 0.2, up / BORE.high));
      const head = clamp((up / BORE.high - 0.34) / 0.68, 0, 2);
      return Math.max(air, Math.min((1 - Math.sqrt((d / across) ** 2 + head * head)) * BORE.half, bed));
    }
    const late = smoothstep(way.length - 12, way.length - 1, s);
    const bulge = 4 * noise.noise3(c.x / 40, y / 22, c.z / 40);
    const open = BORE.open + 0.13 * Math.max(0, up) + scallop + bulge + c.block * 0.3 * smoothstep(20, 50, up) + late * 14;
    return Math.max(air, Math.min(open - d, bed));
  }

  /** An iceberg with a hole worn through it. */
  function pierced(arch, c, y, air) {
    const co = Math.cos(arch.heading), si = Math.sin(arch.heading);
    const a = (c.x - arch.x) * co - (c.z - arch.z) * si;
    const b = (c.x - arch.x) * si + (c.z - arch.z) * co;
    const wander = noise.noise2(a / 42 + arch.x, 3.3);
    const top = arch.top + 12 * wander - 52 * smoothstep(0.3, 1, Math.abs(a) / arch.long) + c.block * 0.8 + 0.2 * b;
    const half = arch.thick / 2 + (arch.top - y) * 0.1 + 6 * noise.noise2(a / 30, arch.z) + c.block * 0.5;
    const wall = Math.max(Math.abs(b + 7 * wander) - half, y - top, Math.abs(a) + (y - LAKE) * 0.35 - arch.long + c.block * 0.6);
    const up = (y - LAKE) / arch.high;
    const wide = arch.wide / 2 + 3 + 4 * noise.noise3(y / 24, arch.x + Math.sign(a), b / 40) * clamp(up * 1.6, 0, 1);
    const head = clamp((up - 0.4) / (0.62 + 0.05 * noise.noise3(a / 15, arch.z, b / 30)), 0, 2);
    const hole = Math.min((1 - Math.sqrt((a / wide) ** 2 + head * head)) * Math.min(wide, arch.high * 0.58), 80 - Math.abs(b));
    return Math.max(Math.min(air, wall), Math.abs(b) < 80 ? hole : -1e3);
  }

  return {
    column,
    at,
    /** Leaves out what ../canyon/build.mjs found to hang on nothing. */
    drop: (keys) => void (loose = new Set(keys)),
    /** Nothing that flies comes higher than this: the world's ceiling and the plane's radius over it (sim/worlds/glacier/index.ts), metres. */
    top: 624,
    /** Along the surface, metres: the light of a place is taken from here to there about it, as the roof of ice over it is told only by where it ends. */
    soft: [-10, -5, 0, 5, 10],
    /** How fine the land flown over is sampled and how near the drawing keeps to it, metres. */
    fine: FINE,
    further: [[4, 12], [15]],
    /** Toward the moon, as sim/worlds/glacier/look.ts has it. */
    toLight: toward({ azimuth: -104, elevation: 33 }),
    /** The top of the land at a place, with the cave filled and without the holes in the bergs. */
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
    /**
     * What a place is of and how the light gets to it through the ice, in one number for the drawing: 0 rock, a little
     * for the dirt the river carries in bands; from 0.3 on ice, the more the thinner it is between there and the open.
     */
    glow([x, y, z]) {
      const c = column(x, z);
      let ice = Math.min(iceAt(c, y), lipAt(c, y));
      const rock = rockAt(c, y);
      if (c.arches.length && y < 120 && c.z > FRONT) ice = Math.min(ice, 0);
      const inBore = c.bore && c.bore.d < BORE.half + 14 && y < c.surface - 3;
      if (!inBore && ice > rock + 1.5) return 0;
      let through = 0.55;
      if (inBore) {
        const roof = c.bore.s < roofed;
        const out = roof ? Math.min((roofed - c.bore.s) * STEP, Math.max(0, c.bore.s - 9) * STEP, ...SHAFTS.map((shaft) => Math.hypot(x - shaft.x, z - shaft.z) * 1.1)) : 0;
        through = roof ? 0.16 + 0.84 * Math.exp(-out / 62) : 0.2 + 0.8 * Math.exp(-Math.max(0, c.surface - y) / 42);
      } else if (c.d < 30 && c.front - c.z > 12) through = y > c.surface - 2 ? 0.5 : 0.5 * Math.exp(-(c.surface - y) / 22) + 0.1;
      // Two bands of dirt down the river, where smaller ones have run into it.
      if (!inBore && y > c.surface - 2.5 && c.d < -12 && c.front - c.z > 8 && c.broken < 0.5) {
        const band = Math.min(Math.abs(c.across - 0.42 * c.half - 30 * c.rough), Math.abs(c.across + 0.5 * c.half + 24 * c.rough) * 1.5);
        const dirt = 1 - smoothstep(6, 20, band + 9 * c.rough);
        if (dirt > 0.3) return lerp(0.3, 0.12, dirt);
      }
      return 0.3 + 0.7 * clamp(through, 0, 1);
    },
    /** Boulders carried down on the ice and fallen from the walls, and blocks of ice round the icefall and off the front. To a hectare: none, ice, none, rock. */
    grows(x, y, z) {
      if (y < LAKE + 1 || along(x, z, 45)) return null;
      const c = column(x, z);
      const band = Math.min(Math.abs(c.across - 0.42 * c.half - 30 * c.rough), Math.abs(c.across + 0.5 * c.half + 24 * c.rough) * 1.5);
      const carried = c.d < 0 && c.broken < 0.3 ? 20 * (1 - smoothstep(8, 26, band)) : 0;
      // Fallen in runs, below the gullies, with bare ice between. None stays on the towers of the icefall.
      const fallen = c.d > -30 && c.d < 70 ? 22 * smoothstep(0.1, 0.5, noise.noise2(x / 75 + 9, z / 75)) * (1 - smoothstep(0.02, 0.15, c.broken)) : 0;
      const ice = c.d < 20 ? 34 * c.broken * smoothstep(-0.1, 0.5, noise.noise2(x / 60, z / 60 + 40)) + (HANGING.some(({ side, from, to }) => c.side === side && z > from && z < to) && c.d > -50 ? 22 : 0) : 0;
      return [ice, 0, 0, carried + fallen + (c.d > 0 ? 1 : 0)];
    },
    sizes: (random) => [1.2 + 4.2 * random() ** 2, 1, 1, 0.7 + 3.4 * random() ** 3],
    extra: () => ({ river: [] }),
    bergs,
  };
}
