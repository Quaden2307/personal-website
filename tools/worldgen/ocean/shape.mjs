/**
 * The islands of the ocean level, as one function of space: below nought in rock, above nought in air. They are baked
 * by ../canyon/build.mjs --world ocean, with the same tools as the canyon.
 *
 * Each island (ISLES) is a slab of old beds cut off by the sea in cliffs and tipped over, so that its grass runs up to
 * a brink. Walls of rock stand out in the open water with a hole worn through each (ARCHES), stacks and low reefs lie
 * about them, and one long island has a sea cave through it from end to end (CAVE), lit from one place where its roof
 * has fallen in (SKYLIGHT). What people have built is not in here: it is told in sim/worlds/ocean/built.ts.
 *
 * Metres, +X east, +Y up, +Z south, as the simulator's; the sea is at nought. Nothing here is a real place.
 */
import { createNoise, clamp, lerp, smoothstep } from "../lib/noise.mjs";
import { rngFor } from "../lib/rng.mjs";
import { toward } from "../canyon/mesh.mjs";

/**
 * The islands: middle, half the length each way, how far that is turned (radians, as a heading), the height of the
 * brink, the way the top rises (radians on the map, from +X toward +Z), how much of its height it loses across, and how
 * broken its top is.
 */
export const ISLES = [
  { id: "cave", x: -900, z: 130, a: 235, b: 455, turn: 0.5, top: 225, rises: 2.7, tip: 0.6, crag: 0.3 },
  { id: "light", x: 340, z: -1080, a: 265, b: 215, turn: 0.3, top: 128, rises: 1.9, tip: 0.55, crag: 0.1 },
  { id: "haven", x: 1120, z: 620, a: 205, b: 300, turn: -0.25, top: 150, rises: -0.3, tip: 0.72, crag: 0.18 },
  { id: "north-west", x: -1500, z: -1010, a: 165, b: 230, turn: -0.6, top: 285, rises: 0.4, tip: 0.72, crag: 0.55 },
  { id: "south-west", x: -1390, z: 1210, a: 215, b: 150, turn: 0.35, top: 205, rises: 3.6, tip: 0.66, crag: 0.4 },
  { id: "east", x: 1640, z: -640, a: 150, b: 235, turn: 0.15, top: 235, rises: 0.2, tip: 0.72, crag: 0.45 },
  { id: "south", x: 330, z: 1640, a: 185, b: 135, turn: 0.2, top: 138, rises: 1.2, tip: 0.6, crag: 0.25 },
  { id: "north", x: -420, z: -1690, a: 175, b: 135, turn: -0.3, top: 185, rises: -1.2, tip: 0.66, crag: 0.4 },
  { id: "tooth", x: -190, z: 430, a: 62, b: 88, turn: 0.4, top: 118, rises: 0.9, tip: 0.5, crag: 0.5 },
  { id: "twin", x: 640, z: 20, a: 78, b: 120, turn: -0.5, top: 132, rises: 2.4, tip: 0.55, crag: 0.45 },
];

/** Walls of rock in the open sea with a hole worn through each: the hole's middle, the way it is flown through, and its sizes. */
export const ARCHES = [
  { id: "first", x: 1490, z: 260, heading: 0.1, top: 92, long: 120, thick: 40, wide: 88, high: 62 },
  { id: "second", x: 1180, z: -400, heading: 0.85, top: 108, long: 150, thick: 44, wide: 92, high: 70 },
  { id: "third", x: 560, z: -470, heading: 1.9, top: 84, long: 115, thick: 36, wide: 84, high: 56 },
  { id: "fourth", x: 700, z: 1150, heading: -2.5, top: 96, long: 135, thick: 42, wide: 90, high: 64 },
  { id: "storm", x: -1830, z: 160, heading: 3.1, top: 120, long: 150, thick: 46, wide: 98, high: 80 },
];

/** The cave: the middle of its channel, x and z, from its mouth in the south-east to the one in the north-west. */
export const CAVE = [[-560, 680], [-650, 560], [-700, 440], [-770, 330], [-880, 230], [-960, 110], [-990, -30], [-1060, -150], [-1150, -260], [-1260, -380]];
/** Half its width, and how high its roof stands over the sea. */
export const BORE = { half: 33, high: 50 };
/** Where its roof has fallen in. */
export const SKYLIGHT = { x: -948, z: 130, r: 34 };

/** Low rocks awash, in the wreck's way and off the points: x, z, how wide the patch is, how high the tallest of it. */
export const REEFS = [[-95, 1135, 95, 3.5], [-260, 1230, 60, 5], [60, 1040, 55, 4], [240, -760, 70, 5], [1000, 980, 60, 4], [-1560, 560, 80, 6], [-640, -800, 70, 5]];

/** Other islands, toward the horizon: x, z, how wide, how high. */
const FAR = [[5600, -5200, 1100, 520], [7600, 2300, 900, 330], [3900, 7400, 1300, 460], [-4700, 6900, 900, 420], [-7400, -900, 1200, 560], [-3600, -7600, 1000, 480], [3000, -8800, 800, 300], [9300, -2100, 700, 420]];

/** Where nothing may stand in the way: x, z, and how far round it. */
const CLEAR = [[-560, 690, 190], [-1270, -390, 210], [880, 640, 260], [-90, 1140, 210], [1500, 620, 150], [1420, -90, 170], [900, -460, 150], [420, -130, 190], [1060, 1420, 180], [-1830, 560, 180], [-1780, -330, 200]];

const STEP = 10;
/** Catmull-Rom through the points, about STEP apart. */
function smooth(points) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]];
    const pieces = Math.max(1, Math.round(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / STEP));
    for (let k = 0; k < pieces; k++) {
      const t = k / pieces;
      out.push(p1.map((_, a) => 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t * t * t)));
    }
  }
  out.push([...points[points.length - 1]]);
  return out;
}
export const channel = smooth(CAVE);

/** The nearest place on the cave's middle: how far off, how far along (in points), and to which side. */
function along(x, z, reach) {
  let [best, at, t] = [reach * reach, -1, 0];
  for (let i = 0; i < channel.length - 1; i++) {
    const a = channel[i], b = channel[i + 1];
    if (Math.abs(a[0] - x) > reach + STEP * 2 || Math.abs(a[1] - z) > reach + STEP * 2) continue;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const u = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
    const d = (x - a[0] - dx * u) ** 2 + (z - a[1] - dz * u) ** 2;
    if (d < best) [best, at, t] = [d, i, u];
  }
  if (at < 0) return null;
  const a = channel[at], b = channel[at + 1];
  return { d: Math.sqrt(best), s: at + t, side: Math.sign((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0])) || 1 };
}

export function createShape(seed) {
  const noise = createNoise(rngFor(seed, "ocean/noise")() * 4294967296);
  const random = rngFor(seed, "ocean/stacks");

  // --- The stacks: in groups off the islands' points --------------------------------------------
  const stacks = [];
  const inIsle = (x, z, more) => ISLES.some((isle) => Math.hypot(x - isle.x, z - isle.z) < Math.max(isle.a, isle.b) * 0.8 + more);
  for (let tries = 0; tries < 6000 && stacks.length < 46; tries++) {
    const isle = ISLES[Math.floor(random() * ISLES.length)];
    const angle = random() * Math.PI * 2;
    const out = Math.max(isle.a, isle.b) * (1.02 + 0.75 * random() ** 1.6);
    const [x, z] = [isle.x + Math.cos(angle) * out, isle.z + Math.sin(angle) * out];
    const r = 9 + 24 * random() ** 2.2;
    if (Math.hypot(x, z) > 2150 || inIsle(x, z, -20) || CLEAR.some(([cx, cz, far]) => Math.hypot(x - cx, z - cz) < far + r)) continue;
    if (ARCHES.some((arch) => Math.hypot(x - arch.x, z - arch.z) < 190 + r) || stacks.some((other) => Math.hypot(x - other.x, z - other.z) < r + other.r + 34)) continue;
    stacks.push({ x, z, r, top: r * (2 + 2.4 * random()) });
  }

  const edge = [0, 0, 0, 0];
  const edge2 = [0, 0, 0, 0];

  /** Everything about a place on the map that does not change with height. */
  function column(x, z) {
    const wx = x + 26 * noise.noise2(x / 210 + 4.1, z / 210) + 9 * noise.noise2(x / 62, z / 62 + 9.7);
    const wz = z + 26 * noise.noise2(x / 210 + 51.3, z / 210 + 7) + 9 * noise.noise2(x / 62 + 23.1, z / 62);
    noise.edges2(x / 27, z / 27, 1, edge);
    noise.edges2(x / 11, z / 11, 2, edge2);
    const block = (edge[1] - 0.5) * 9 - 3 * (1 - smoothstep(0, 0.13, edge[0])) + (edge2[1] - 0.5) * 4;
    const rough = noise.fbm2(x / 46, z / 46, 4);
    const isles = [];
    for (const isle of ISLES) {
      const dx = wx - isle.x, dz = wz - isle.z;
      if (Math.hypot(dx, dz) > Math.max(isle.a, isle.b) * 1.35 + 90) continue;
      const co = Math.cos(isle.turn), si = Math.sin(isle.turn);
      const [u, v] = [(dx * co - dz * si) / isle.a, (dx * si + dz * co) / isle.b];
      const q = Math.hypot(u, v);
      // Metres from the cliff's foot, near enough: the share past the edge, by how far the edge is this way.
      const out = q > 1e-3 ? (q - 1) * (Math.hypot(dx, dz) / q) : -Math.min(isle.a, isle.b);
      const angle = Math.atan2(v, u);
      // Headlands, and geos: clefts the sea has cut in along the joints.
      const points = 34 * noise.noise3(Math.cos(angle) * 1.9, Math.sin(angle) * 1.9, isle.x / 97) + 15 * noise.noise3(Math.cos(angle) * 5.3, Math.sin(angle) * 5.3, isle.z / 91);
      const geo = 26 * smoothstep(0.72, 0.95, noise.ridged3(Math.cos(angle) * 3.1, Math.sin(angle) * 3.1, isle.x / 53, 1));
      const along = (dx * Math.cos(isle.rises) + dz * Math.sin(isle.rises)) / Math.max(isle.a, isle.b);
      // The top: a slope up to the brink, scooped by old ice, its crest broken into teeth.
      const slope = 1 - isle.tip * (1 - smoothstep(-0.95, 0.85, along));
      const crest = noise.ridged3(x / 150, z / 150, isle.x / 71, 3) - 0.55;
      const scoop = noise.fbm2(x / 190 + isle.x, z / 190, 3);
      const teeth = isle.crag * smoothstep(0.1, 0.9, along) * (edge[1] * 0.35 + 0.65 * crest);
      const top = isle.top * (slope * (0.86 + 0.2 * scoop) + teeth * 0.75) + 3.5 * rough + 1.2 * (edge2[1] - 0.5);
      isles.push({ out: out - points + geo, top: Math.max(top, 13 + 4 * rough) });
    }
    const near = stacks.filter((stack) => Math.hypot(x - stack.x, z - stack.z) < stack.r + 60);
    const arches = ARCHES.filter((arch) => Math.hypot(x - arch.x, z - arch.z) < arch.long + 80);
    const reefs = REEFS.filter(([rx, rz, wide]) => Math.hypot(x - rx, z - rz) < wide * 1.4);
    const far = FAR.filter(([ix, iz, wide]) => Math.hypot(x - ix, z - iz) < wide * 1.5);
    const bore = along(x, z, 110);
    return { x, z, block, rough, isles, near, arches, reefs, far, bore, fine: edge2[1] };
  }

  /** Hard beds and soft by turns: 1 where the rock stands out, 0 where it has worn back. They dip a little to the east, no two are quite as thick, and each stands out here and not there. */
  const bedded = (c, y) => {
    const level = y + 0.05 * c.x + 6 * noise.noise2(c.x / 190, c.z / 190);
    const at = (level + 4.2 * Math.sin(level * 0.097)) / 15;
    const turn = at - Math.floor(at);
    const out = smoothstep(0.2, 0.34, turn) * (1 - smoothstep(0.9, 1, turn));
    const shows = smoothstep(-0.25, 0.3, noise.noise3(c.x / 85, Math.floor(at) * 3.7, c.z / 85));
    return 0.62 + (out - 0.62) * (0.2 + 0.95 * shows);
  };

  /** The rock at a height over a column: below nought in rock. Close to metres near the surface. */
  function at(c, y) {
    const h = bedded(c, y);
    let air = 1e3;
    /** The sea has cut in at its own level, and left a skirt of fallen blocks under that. */
    const worn = 3.4 * smoothstep(-4, 1, y) * (1 - smoothstep(4, 11, y));
    for (const { out, top } of c.isles) {
      // Cliffs that lean back a little, in three great steps.
      const lean = 0.13 * y + 7 * smoothstep(0.3, 0.36, y / top) + 5 * smoothstep(0.62, 0.68, y / top);
      const side = (out + lean + worn - c.block * 0.85 - (h - 0.5) * 5 - 6 * c.rough) * 0.94;
      air = Math.min(air, Math.max(side, (y - top) * 0.82));
    }
    for (const stack of c.near) {
      const d = Math.hypot(c.x - stack.x, c.z - stack.z);
      const narrow = stack.r * (1.26 - 0.5 * clamp(y / stack.top, 0, 1) ** 1.3);
      air = Math.min(air, Math.max(y - stack.top - c.block * 0.9 - 4 * c.rough, d - narrow + worn * 0.6 - 5 * c.rough - (h - 0.4) * 3 - c.block * 0.5));
    }
    for (const [rx, rz, wide, high] of c.reefs) {
      const d = Math.hypot(c.x - rx, c.z - rz) / wide;
      const rock = high * (1.15 * Math.max(0, 1 - d * d) * (c.fine * 1.3 + 0.1) + 0.6 * c.rough) + 0.34 * c.block - 1.6 - 5 * smoothstep(0.55, 1.25, d);
      air = Math.min(air, (y - rock) * 0.75);
    }
    for (const [ix, iz, wide, high] of c.far) {
      const d = Math.hypot(c.x - ix, c.z - iz) / wide;
      air = Math.min(air, (y - high * (Math.max(0, 1 - d) ** 0.9 * 1.15 - 0.03) * (0.75 + 0.6 * noise.fbm3(c.x / (wide * 0.3), c.z / (wide * 0.3), ix, 4))) * 0.7);
    }
    for (const arch of c.arches) air = pierced(arch, c, y, h, air);
    if (c.bore) air = bored(c, y, h, air);
    if (Math.abs(air) < 6) air += 0.9 * noise.fbm3(c.x / 9, y / 7, c.z / 9, 2);
    return air;
  }

  /** The cave: a channel the sea fills, its walls cut back in the soft beds, under a round roof. */
  function bored(c, y, h, air) {
    const { d, s, side } = c.bore;
    const up = Math.max(0, y) / BORE.high;
    const across = BORE.half + 5 * noise.noise3(s / 3.1, side * 2.2, y / 30) + (h - 0.5) * 3 + c.block * 0.25;
    const head = clamp((up - 0.3) / (0.7 + 0.12 * noise.noise2(s / 3.3, 7.1)), 0, 2);
    const hole = Math.min((1 - Math.sqrt((d / across) ** 2 + head * head)) * BORE.half, y + 11);
    const pit = Math.hypot(c.x - SKYLIGHT.x, c.z - SKYLIGHT.z);
    const open = Math.min(SKYLIGHT.r + 0.34 * Math.max(0, y - 42) - pit + c.block * 0.5 + (h - 0.5) * 3, y - 24);
    return c.hollow === false ? air : Math.max(air, hole, open);
  }

  /** A wall of rock standing in the sea, and the hole worn through it. */
  function pierced(arch, c, y, h, air) {
    const co = Math.cos(arch.heading), si = Math.sin(arch.heading);
    const a = (c.x - arch.x) * co - (c.z - arch.z) * si;
    const b = (c.x - arch.x) * si + (c.z - arch.z) * co;
    const wander = noise.noise2(a / 55 + arch.x, 3.3);
    const ends = Math.abs(a) / arch.long;
    const top = arch.top * (1 - 0.55 * smoothstep(0.35, 1.05, ends + 0.25 * noise.noise2(a / 40, arch.z / 9))) + 9 * wander + c.block * 1.2;
    const half = (arch.thick / 2) * (1.1 - 0.35 * ends) + (arch.top - y) * 0.1 + 8 * noise.noise2(a / 34, arch.z) + c.block * 0.6;
    const wall = Math.max(Math.abs(b + 9 * wander) - half - (h - 0.5) * 4 + 0.5 * 3.4 * smoothstep(-4, 1, y) * (1 - smoothstep(4, 11, y)), y - top, Math.abs(a) - arch.long + y * 0.2);
    const up = y / arch.high;
    const wide = arch.wide / 2 + 3 + 6 * noise.noise3(y / 24, arch.x + Math.sign(a), b / 40) * clamp(up * 1.6, 0, 1) + (h - 0.5) * 3;
    const head = clamp((up - 0.4) / (0.62 + 0.06 * noise.noise3(a / 15, arch.z, b / 30)), 0, 2);
    const hole = Math.min((1 - Math.sqrt((a / wide) ** 2 + head * head)) * Math.min(wide, arch.high * 0.58), 95 - Math.abs(b));
    return Math.max(Math.min(air, wall), Math.abs(b) < 95 ? hole : -1e3);
  }

  return {
    column,
    at,
    /** How fine the land flown over is sampled and how near the drawing keeps to it, metres. */
    fine: { h: 400 / 130, hy: 2.1, errors: [0.45, 1.6, 5] },
    /** Toward the light on the rock, as sim/worlds/ocean/look.ts has it. */
    toLight: toward({ azimuth: 104, elevation: 17 }),
    /** The top of the rock at a place, with the arches left out and the cave filled. */
    ground(x, z) {
      const c = column(x, z);
      c.arches = [];
      c.hollow = false;
      let y = 640;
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
    /** Bent thorn, tussocks, and boulders to a hectare: on the grass, and the boulders at the cliffs' feet as well. */
    grows(x, y, z) {
      if (y < 9) return null;
      const stand = smoothstep(0.05, 0.5, noise.fbm2(x / 120 + 90, z / 120, 3));
      return [stand * 7 * (1 - smoothstep(90, 170, y)), 150 * smoothstep(-0.35, 0.25, noise.fbm2(x / 60, z / 60 + 20, 2)), 0, 5 + 22 * smoothstep(0.1, 0.5, noise.noise2(x / 110, z / 110 + 44))];
    },
    sizes: (random) => [1.3 + 1.5 * random(), 0.5 + 0.7 * random(), 1, 0.6 + 2.8 * random() ** 3],
    extra: () => ({ river: [] }),
    stacks,
  };
}
