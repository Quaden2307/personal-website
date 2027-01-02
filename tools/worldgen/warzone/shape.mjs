/**
 * The land of the warzone level, as one function of space: below nought in rock, above nought in air. It is baked by
 * ../canyon/build.mjs --world warzone, with the same tools as the canyon.
 *
 * High islands of old lava (ISLES), cut by rain into sharp ribs and green to the top, each with a flat shore of sand
 * round it; a ring of low sand islands on a reef, with a lagoon inside (ATOLL); reefs just awash (REEFS); and two walls
 * of rock standing in the sea with a hole worn through each (ARCHES). The ships are not in here: they are told in
 * sim/worlds/warzone/ships.ts.
 *
 * Metres, +X east, +Y up, +Z south, as the simulator's; the sea is at nought. Nothing here is a real place.
 */
import { createNoise, clamp, smoothstep } from "../lib/noise.mjs";
import { rngFor } from "../lib/rng.mjs";
import { toward } from "../canyon/mesh.mjs";

/** The high islands: middle, half the length each way, how far that is turned (radians, as a heading), the height of the peak, and how many ribs run down from it. */
export const ISLES = [
  { id: "north-east", x: 1480, z: -1180, a: 430, b: 540, turn: 0.35, top: 470, ribs: 11 },
  { id: "west", x: -1830, z: -560, a: 300, b: 470, turn: -0.15, top: 390, ribs: 9 },
  { id: "south-west", x: -1290, z: 1690, a: 400, b: 270, turn: 0.3, top: 255, ribs: 8 },
  { id: "north", x: -760, z: -1880, a: 380, b: 260, turn: -0.25, top: 330, ribs: 9 },
  { id: "south-east", x: 1830, z: 1450, a: 210, b: 290, turn: 0.5, top: 190, ribs: 7 },
];

/** The ring of low islands: its middle, how wide, and the share of the way round each island on it lies at and is long. */
export const ATOLL = { x: 1130, z: 760, r: 560, wide: 62, lands: [[0.02, 0.075], [0.16, 0.05], [0.3, 0.085], [0.43, 0.035], [0.7, 0.07], [0.83, 0.045], [0.92, 0.03]] };

/** Reefs awash: x, z, how wide the patch is, how high the tallest of it. The first is what the wreck lies on. */
export const REEFS = [[-640, -430, 175, 3], [-980, -1180, 90, 4], [640, -430, 80, 3.5], [-1500, 380, 110, 4], [60, 1560, 70, 3]];

/** Walls of rock in the open sea with a hole worn through each: the hole's middle, the way it is flown through, and its sizes. */
export const ARCHES = [
  { id: "west", x: -1500, z: 980, heading: 0.35, top: 104, long: 130, thick: 42, wide: 90, high: 66 },
  { id: "north", x: 830, z: -1830, heading: 1.2, top: 112, long: 140, thick: 44, wide: 94, high: 72 },
];

/** Other islands, toward the horizon: x, z, how wide, how high. */
const FAR = [[-5200, -5600, 1200, 620], [-7800, -1500, 1000, 480], [2600, -7300, 1300, 540], [7400, -3300, 1000, 420], [6400, 4900, 900, 330], [-4300, 6600, 1100, 400], [-9200, 3600, 1000, 520]];

export function createShape(seed) {
  const noise = createNoise(rngFor(seed, "warzone/noise")() * 4294967296);
  const edge = [0, 0, 0, 0];

  /** The height of a high island at a place, and how far its shore is (shares of its size, below nought inside). */
  function isleAt(isle, x, z) {
    const wx = x + 30 * noise.noise2(x / 240 + 4.1, z / 240) + 9 * noise.noise2(x / 70, z / 70 + 9.7);
    const wz = z + 30 * noise.noise2(x / 240 + 51.3, z / 240 + 7) + 9 * noise.noise2(x / 70 + 23.1, z / 70);
    const dx = wx - isle.x, dz = wz - isle.z;
    const co = Math.cos(isle.turn), si = Math.sin(isle.turn);
    const [u, v] = [(dx * co - dz * si) / isle.a, (dx * si + dz * co) / isle.b];
    const angle = Math.atan2(v, u);
    const bays = 0.14 * noise.noise3(Math.cos(angle) * 1.7, Math.sin(angle) * 1.7, isle.x / 97) + 0.05 * noise.noise3(Math.cos(angle) * 5, Math.sin(angle) * 5, isle.z / 91);
    const q = Math.hypot(u, v) - bays;
    if (q > 1.5) return null;
    // The shore: a flat rim of sand. Behind it the land climbs in ridges that run together at broken peaks, with deep valleys between.
    const in_ = clamp((0.88 - q) / 0.88, 0, 1);
    const waver = 1.6 * noise.noise2(q * 2.3 + isle.z / 50, angle * 1.1) + 0.5 * noise.noise2(x / 90, z / 90);
    const rib = 1 - Math.abs(Math.sin((angle * isle.ribs) / 2 + waver));
    const wide = (isle.a + isle.b) * 0.3;
    const [rx, rz] = [wx + 46 * noise.noise2(x / 130 + 17, z / 130), wz + 46 * noise.noise2(x / 130, z / 130 + 29)];
    const crest = noise.ridged3(rx / wide, rz / wide, isle.x / 31, 5);
    const spur = noise.ridged3(rx / (wide * 0.36), rz / (wide * 0.36), isle.z / 31, 4);
    const climb = smoothstep(0, 0.75, in_) ** 1.15 * (0.16 + 0.62 * crest ** 1.6 + 0.3 * in_) + in_ * 0.1 * rib + 0.15 * smoothstep(0.04, 0.3, in_) * (spur - 0.45);
    const shore = 5.5 * smoothstep(1.02, 0.9, q) - 12 * smoothstep(0.985, 1.22, q);
    return { q, high: shore + isle.top * 1.12 * Math.max(0, climb) + smoothstep(0.02, 0.2, in_) * 5 * noise.fbm2(x / 44, z / 44, 4) };
  }

  /** The reef's ring: the height of its islands, and under them of the reef they stand on. */
  function atollAt(x, z) {
    const dx = x - ATOLL.x, dz = z - ATOLL.z;
    const far = Math.hypot(dx, dz);
    if (far > ATOLL.r + 260) return -14;
    const turn = (Math.atan2(dz, dx) / (2 * Math.PI) + 1) % 1;
    const middle = ATOLL.r + 46 * noise.noise2(Math.cos(turn * 6.2832) * 1.4 + 3, Math.sin(turn * 6.2832) * 1.4) + 10 * noise.noise2(x / 60, z / 60);
    const off = Math.abs(far - middle) / ATOLL.wide;
    let land = 0;
    for (const [at, half] of ATOLL.lands) {
      const apart = Math.abs(((turn - at + 1.5) % 1) - 0.5);
      land = Math.max(land, 1 - smoothstep(half * 0.55, half, apart + 0.008 * noise.noise2(x / 45, z / 45 + 3)));
    }
    // Inside the ring the bottom is never far down, with heads of coral on it; outside it goes off into the deep.
    const bed = far < middle ? 2.2 + 3.4 * smoothstep(-0.2, 0.5, noise.fbm2(x / 75 + 9, z / 75, 3)) : 10.8;
    return -3.2 - bed * smoothstep(0.9, 2.4, off) + (land * 9.5 + 1.2) * (1 - smoothstep(0.25, 0.95, off)) + 0.7 * noise.fbm2(x / 30, z / 30, 3);
  }

  function column(x, z) {
    noise.edges2(x / 23, z / 23, 1, edge);
    const block = (edge[1] - 0.5) * 7 - 2.5 * (1 - smoothstep(0, 0.13, edge[0]));
    const rough = noise.fbm2(x / 46, z / 46, 4);
    let high = atollAt(x, z);
    for (const isle of ISLES) {
      if (Math.hypot(x - isle.x, z - isle.z) > Math.max(isle.a, isle.b) * 1.5 + 60) continue;
      const one = isleAt(isle, x, z);
      if (one) high = Math.max(high, one.high);
    }
    for (const [rx, rz, wide, tall] of REEFS) {
      const d = Math.hypot(x - rx, z - rz) / wide;
      if (d < 1.4) high = Math.max(high, tall * (1.1 * Math.max(0, 1 - d * d) * (edge[1] * 1.2 + 0.15) + 0.6 * rough) + 0.3 * block - 1.8 - 6 * smoothstep(0.55, 1.25, d));
    }
    for (const [ix, iz, wide, tall] of FAR) {
      const d = Math.hypot(x - ix, z - iz) / wide;
      if (d < 1.5) high = Math.max(high, tall * (Math.max(0, 1 - d) ** 1.1 * 1.2 - 0.03) * (0.6 + 0.9 * noise.ridged3(x / (wide * 0.35), z / (wide * 0.35), ix / 77, 4)));
    }
    return { x, z, block, rough, high, arches: ARCHES.filter((arch) => Math.hypot(x - arch.x, z - arch.z) < arch.long + 80) };
  }

  function at(c, y) {
    // The steeper the land the less a metre up is a metre off it: near enough on slopes of up to sixty degrees.
    let air = (y - c.high) * 0.62;
    for (const arch of c.arches) air = pierced(arch, c, y, air);
    if (Math.abs(air) < 6 && c.high > 12) air += 0.9 * noise.fbm3(c.x / 9, y / 9, c.z / 9, 2);
    return air;
  }

  /** A wall of rock standing in the sea, and the hole worn through it. */
  function pierced(arch, c, y, air) {
    const co = Math.cos(arch.heading), si = Math.sin(arch.heading);
    const a = (c.x - arch.x) * co - (c.z - arch.z) * si;
    const b = (c.x - arch.x) * si + (c.z - arch.z) * co;
    const ends = Math.abs(a) / arch.long;
    const wander = noise.noise2(a / 55 + arch.x, 3.3);
    const top = arch.top * (1 - 0.55 * smoothstep(0.35, 1.05, ends + 0.25 * noise.noise2(a / 40, arch.z / 9))) + 9 * wander + c.block * 1.2;
    const half = (arch.thick / 2) * (1.1 - 0.35 * ends) + (arch.top - y) * 0.1 + 8 * noise.noise2(a / 34, arch.z) + c.block * 0.6;
    const worn = 1.7 * smoothstep(-4, 1, y) * (1 - smoothstep(4, 11, y));
    const wall = Math.max(Math.abs(b + 9 * wander) - half + worn, y - top, Math.abs(a) - arch.long + y * 0.2);
    const up = y / arch.high;
    const wide = arch.wide / 2 + 3 + 6 * noise.noise3(y / 24, arch.x + Math.sign(a), b / 40) * clamp(up * 1.6, 0, 1);
    const head = clamp((up - 0.4) / (0.62 + 0.06 * noise.noise3(a / 15, arch.z, b / 30)), 0, 2);
    const hole = Math.min((1 - Math.sqrt((a / wide) ** 2 + head * head)) * Math.min(wide, arch.high * 0.58), 95 - Math.abs(b));
    return Math.max(Math.min(air, wall), Math.abs(b) < 95 ? hole : -1e3);
  }

  return {
    column,
    at,
    /** How fine the land flown over is sampled and how near the drawing keeps to it, metres. */
    fine: { h: 400 / 110, hy: 2.5, errors: [0.55, 1.8, 5] },
    /** Toward the light on the land, as sim/worlds/warzone/look.ts has it. */
    toLight: toward({ azimuth: 292, elevation: 16 }),
    ground: (x, z) => Math.max(-14, column(x, z).high),
    /** Palms, scrub, jungle and boulders to a hectare: palms on the sand and up the first slopes, jungle above. */
    grows(x, y, z) {
      if (y < 2.2) return null;
      const stand = smoothstep(-0.25, 0.3, noise.fbm2(x / 70 + 90, z / 70, 3));
      return [stand * 46 * (1 - smoothstep(14, 60, y)) * smoothstep(2.2, 3.6, y), 120 * smoothstep(2.6, 5, y) * (1 - smoothstep(60, 110, y)), 34 * stand * smoothstep(9, 22, y) * (1 - smoothstep(190, 300, y)), 3 + 12 * smoothstep(0.2, 0.55, noise.noise2(x / 110, z / 110 + 44))];
    },
    sizes: (random) => [5.2 + 3.4 * random(), 0.6 + 0.8 * random(), 2.4 + 2.6 * random(), 0.6 + 2.4 * random() ** 3],
    extra: () => ({ river: [] }),
  };
}
