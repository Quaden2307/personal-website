/**
 * The shape of the canyon, as one function of space: below nought in rock, above nought in air.
 *
 * It is made the way the land was. The rock lies in level beds, hard ones that stand as cliffs and soft ones that
 * weather back into slopes and ledges, the same beds at the same heights everywhere (BEDS). A river and its side
 * streams (CHANNELS) cut down through them, and how far back from the water the walls stand at each height is read
 * from the beds. So the ledges run level right round every spur and bay, as they do in the real thing, and a butte
 * left standing between two streams carries the same bands as the walls round it.
 *
 * Over that: bays and spurs, joints that break the cliffs into upright blocks, gullies down the slopes, buttes and
 * mesas, and the arches, each a wall of rock with a hole through it.
 *
 * Metres, +X east, +Y up, +Z south, as the simulator's. Nothing here is a real place.
 */
import { createNoise, clamp, lerp, smoothstep } from "../lib/noise.mjs";
import { rngFor } from "../lib/rng.mjs";
import { toward } from "./mesh.mjs";
import { round } from "./pack.mjs";

/** The river's surface, and the plateau's rim. */
export const WATER = 6;
export const RIM = 456;

/**
 * The beds from the river up: the height each ends at, how far back the wall steps over it, how hard it is (1 a
 * cliff that breaks into blocks, 0 a slope with gullies in it).
 */
const BEDS = [
  { top: 2, back: 10, hard: 0 },
  { top: 12, back: 20, hard: 0 },
  // The inner gorge: old dark rock, steep and ribbed.
  { top: 104, back: 42, hard: 0.55 },
  { top: 132, back: 3, hard: 1 },
  // The wide bench above it.
  { top: 148, back: 96, hard: 0 },
  { top: 180, back: 70, hard: 0 },
  // The great red cliff.
  { top: 286, back: 9, hard: 1 },
  { top: 297, back: 34, hard: 0 },
  // Red steps.
  { top: 311, back: 2, hard: 0.9 },
  { top: 317, back: 11, hard: 0 },
  { top: 332, back: 2, hard: 0.9 },
  { top: 338, back: 12, hard: 0 },
  { top: 351, back: 2, hard: 0.9 },
  { top: 374, back: 44, hard: 0 },
  // The pale cliff, a slope, and the rim's own cliff.
  { top: 418, back: 4, hard: 1 },
  { top: 430, back: 17, hard: 0 },
  { top: 456, back: 4, hard: 1 },
  // Only in the mesas that stand on the plateau.
  { top: 496, back: 52, hard: 0 },
  { top: 548, back: 4, hard: 1 },
  { top: 700, back: 40, hard: 0.5 },
];
const TOP = 720;
/** Per metre of height: how far back the wall has stepped from the water's edge, and how hard the bed is. */
const back = new Float32Array(TOP + 2);
const hard = new Float32Array(TOP + 2);
{
  let bed = 0;
  let from = 0;
  let base = 0;
  for (let y = 0; y <= TOP + 1; y++) {
    while (bed < BEDS.length - 1 && y > BEDS[bed].top) {
      base += BEDS[bed].back;
      from = BEDS[bed].top;
      bed++;
    }
    const { top, back: step, hard: h } = BEDS[bed];
    back[y] = base + step * clamp((y - from) / (top - from), 0, 1);
    hard[y] = h;
  }
}
const table = (values, y) => {
  const at = clamp(y, 0, TOP);
  const i = Math.floor(at);
  return values[i] + (values[i + 1] - values[i]) * (at - i);
};
const backAt = (y) => (y < 0 ? y * 3 : table(back, y));

/** The beds are not quite level: how far they are lifted at a place. The rock's colours go by the same (sim/worlds/canyon/materials.ts). */
export const bedLift = (x, z) => 7 * Math.sin(x * 0.0016 + 0.6) + 5 * Math.sin(z * 0.0021 + 2.1) + 2.5 * Math.sin((x + z) * 0.0061);

/** The river, from the south to the north, and its side streams: x, z, the height of the bed, half its width. `slim` narrows the walls above it. */
const RIVER = [[-900, 12500], [300, 9800], [700, 7900], [-500, 6200], [250, 4800], [-200, 3700], [300, 2780], [130, 2050], [-270, 1420], [-210, 700], [270, 170], [430, -430], [90, -1000], [-420, -1380], [-470, -2030], [20, -2700], [560, -3500], [200, -4700], [-600, -5900], [-300, -7600], [600, -9800], [300, -12500]];
const SIDE = [
  // The loop east of the river, round a great butte: in at the south, through the slot, and out again to the north.
  { id: "loop", slim: 0.62, points: [[-60, 1730, 2, 18], [250, 1590, 30, 20], [560, 1480, 90, 24], [860, 1250, 132, 30], [1080, 930, 150, 34], [1130, 560, 158, 34]] },
  { id: "slot", slim: 0.1, points: [[1130, 560, 158, 34], [1120, 330, 158, 33], [1055, 130, 156, 31], [1040, -60, 154, 31], [950, -230, 150, 31], [800, -330, 140, 33]] },
  { id: "mouth", slim: 0.5, points: [[800, -330, 140, 33], [640, -400, 90, 30], [440, -430, 2, 26]] },
  { id: "west", slim: 0.8, points: [[-240, 900, 2, 16], [-520, 840, 60, 18], [-800, 620, 120, 22], [-1120, 430, 146, 26], [-1420, 60, 170, 26], [-1640, -380, 230, 24], [-1900, -760, 330, 20], [-2300, -1000, 456, 16]] },
  { id: "west-fork", slim: 0.6, points: [[-1120, 430, 146, 22], [-1400, 620, 200, 20], [-1760, 760, 300, 16], [-2150, 740, 456, 12]] },
  { id: "north-west", slim: 0.75, points: [[-430, -1420, 2, 16], [-760, -1330, 90, 18], [-1080, -1180, 140, 22], [-1400, -1240, 180, 22], [-1760, -1500, 300, 18], [-2100, -1700, 456, 14]] },
  { id: "east", slim: 0.8, points: [[100, -990, 2, 16], [420, -1130, 70, 18], [760, -1180, 130, 22], [1120, -1080, 150, 26], [1480, -1200, 190, 24], [1820, -1480, 300, 20], [2200, -1620, 456, 14]] },
  { id: "south-west", slim: 0.7, points: [[-100, 1720, 2, 14], [-420, 1760, 100, 18], [-800, 1690, 150, 22], [-1180, 1420, 210, 20], [-1560, 1380, 330, 16], [-1900, 1500, 456, 12]] },
  { id: "south-east", slim: 0.8, points: [[280, 2700, 2, 16], [700, 2560, 110, 20], [1150, 2330, 160, 22], [1600, 2060, 260, 18], [1980, 1940, 456, 12]] },
];

/** Buttes left standing in the canyon: x, z, the height of the top, half its width and half its length there, its heading. */
const BUTTES = [
  { x: -40, z: 1010, top: 297, wide: 16, long: 44, turn: 0.3 },
  { x: -700, z: 1120, top: 418, wide: 20, long: 60, turn: 1.0 },
  { x: 760, z: 880, top: 374, wide: 14, long: 26, turn: 0.4 },
  { x: 130, z: -560, top: 317, wide: 12, long: 30, turn: 2.5 },
  { x: -900, z: -900, top: 430, wide: 40, long: 90, turn: 0.2 },
  { x: -120, z: -1560, top: 351, wide: 18, long: 50, turn: 1.9 },
  { x: 900, z: -820, top: 418, wide: 26, long: 70, turn: 1.4 },
];
/** Mesas standing on the plateau. */
const MESAS = [
  { x: 1750, z: 820, top: 548, wide: 150, long: 260, turn: 0.5 },
  { x: -1750, z: 2150, top: 548, wide: 130, long: 210, turn: 1.3 },
  { x: 2150, z: -520, top: 548, wide: 60, long: 120, turn: 2.1 },
  { x: -1250, z: -2300, top: 548, wide: 120, long: 300, turn: 0.1 },
  { x: 1350, z: -2250, top: 548, wide: 170, long: 190, turn: 0.9 },
  { x: -2900, z: -300, top: 610, wide: 260, long: 420, turn: 0.4 },
  { x: 3300, z: 1900, top: 600, wide: 200, long: 500, turn: 1.1 },
  { x: -2500, z: -4200, top: 620, wide: 300, long: 600, turn: 1.7 },
  { x: 2600, z: -4300, top: 590, wide: 220, long: 420, turn: 0.2 },
  { x: -4800, z: -2600, top: 660, wide: 400, long: 700, turn: 2.4 },
  { x: 5200, z: -1800, top: 640, wide: 380, long: 760, turn: 0.8 },
  { x: -3800, z: -7400, top: 680, wide: 500, long: 900, turn: 1.2 },
  { x: 3600, z: -7800, top: 650, wide: 420, long: 1100, turn: 1.8 },
  { x: -700, z: -9200, top: 620, wide: 300, long: 500, turn: 0.3 },
  { x: 7600, z: -5200, top: 690, wide: 600, long: 1200, turn: 2.2 },
  { x: -7800, z: -5600, top: 690, wide: 700, long: 1000, turn: 0.6 },
  { x: -6200, z: 1500, top: 640, wide: 420, long: 800, turn: 0.1 },
  { x: 6600, z: 2600, top: 660, wide: 380, long: 900, turn: 1.5 },
];

/**
 * The arches: a wall of rock across the way, `long` metres to either side of its middle and `thick` through at the
 * foot, up to `top`, with a hole through it `wide` and `high` whose foot is at `floor`. `heading` is the way it is
 * flown through.
 */
export const ARCHES = [
  // Spanning the loop where it bends north.
  { id: "bridge", x: 745, z: 1352, heading: -0.9, top: 262, long: 150, thick: 44, floor: 108, wide: 80, high: 118 },
  // A window in the wall that runs out from the butte, before the slot.
  { id: "window", x: 1118, z: 745, heading: -0.12, top: 268, long: 150, thick: 36, floor: 146, wide: 72, high: 88 },
  // At the slot's far end, out over the drop to the river.
  { id: "gate", x: 722, z: -362, heading: 1.2, top: 240, long: 130, thick: 34, floor: 104, wide: 74, high: 104 },
  // Over the river's north bend, high enough to fly the river under it.
  { id: "river", x: -150, z: -1196, heading: 0.95, top: 168, long: 170, thick: 40, floor: -20, wide: 128, high: 142 },
  // On the western bench, off every course.
  { id: "west", x: -930, z: 540, heading: 1.0, top: 262, long: 150, thick: 34, floor: 122, wide: 76, high: 96 },
];

/** Catmull-Rom through the points, `step` metres apart. */
function smooth(points, step) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]];
    const pieces = Math.max(1, Math.round(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < pieces; k++) {
      const t = k / pieces;
      out.push(p1.map((_, a) => {
        // Heights and widths go straight: a spline would dip a stream's bed below where it starts.
        if (a > 1) return lerp(p1[a], p2[a], t);
        return 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t * t * t);
      }));
    }
  }
  out.push([...points[points.length - 1]]);
  return out;
}

const BUCKET = 200;
/** No wall stands further back from its stream than this. */
const REACH = 860;

export function createShape(seed) {
  const noise = createNoise(rngFor(seed, "canyon/noise")() * 4294967296);
  const random = rngFor(seed, "canyon/gullies");

  // --- The streams ------------------------------------------------------------------------------
  const channels = [{ id: "river", slim: 1, points: smooth(RIVER.map(([x, z]) => [x, z, -6, 20]), 24) }];
  for (const side of SIDE) channels.push({ ...side, points: smooth(side.points, 18) });
  // Short side gullies, which bite the walls into bays with spurs between them, as rain does.
  const cut = (parent, every, longest, skip) => {
    const { points } = parent;
    let along = every * (0.3 + random() * 0.5);
    let side = random() < 0.5 ? 1 : -1;
    for (let i = 2; i < points.length - 2; i++) {
      const [x0, z0] = points[i - 1];
      const [x1, z1, bed] = points[i];
      along -= Math.hypot(x1 - x0, z1 - z0);
      if (along > 0) continue;
      along = every * (0.55 + random() * 0.7);
      side = random() < 0.78 ? -side : side;
      const [dx, dz] = [points[i + 1][0] - x0, points[i + 1][1] - z0];
      const length = Math.hypot(dx, dz);
      // Across the parent, a little upstream.
      let way = Math.atan2(dz, dx) + side * (Math.PI / 2) + (random() - 0.5) * 0.7;
      if (length === 0 || skip?.(x1, z1)) continue;
      // As long as it can be without breaking through into another stream.
      const free = (long) => channels.every((other) => other.id === "river" || other.id === "gully" || other === parent || other.points.every(([ox, oz]) => [0.6, 1].every((t) => Math.hypot(x1 + Math.cos(way) * long * t - ox, z1 + Math.sin(way) * long * t - oz) > 330)));
      const share = [1, 0.75, 0.5].find((share) => free(longest * share));
      if (!share) continue;
      const long = longest * share * (0.7 + random() * 0.4);
      const own = [[x1, z1, Math.max(2, bed), 7]];
      let [x, z] = [x1, z1];
      const pieces = 5;
      for (let k = 1; k <= pieces; k++) {
        way += (random() - 0.5) * 0.7;
        x += (Math.cos(way) * long) / pieces;
        z += (Math.sin(way) * long) / pieces;
        // Steep at the foot and at the head, gentler over the bench.
        const t = k / pieces;
        own.push([x, z, lerp(Math.max(2, bed), RIM + 14, 0.36 * smoothstep(0, 0.4, t) + 0.64 * t ** 3), 7 + 5 * random()]);
      }
      channels.push({ id: "gully", slim: 0.5 + random() * 0.35, points: smooth(own, 18) });
    }
  };
  // None beside the slot, whose walls are sheer, nor on the wall the river's arch springs from.
  const river = channels[0];
  cut({ points: river.points.filter(([, z]) => Math.abs(z) < 5200) }, 250, 980, (x, z) => Math.hypot(x + 150, z + 1196) < 260);
  for (const channel of channels.slice(1, 1 + SIDE.length)) if (channel.id !== "slot" && channel.id !== "mouth") cut(channel, 230, 520, (x, z) => ARCHES.some((arch) => Math.hypot(x - arch.x, z - arch.z) < 210));

  // Every piece of every stream, by the places it can reach.
  const buckets = new Map();
  channels.forEach((channel, number) => {
    let s = 0;
    channel.at = channel.points.map((point, i) => (s += i ? Math.hypot(point[0] - channel.points[i - 1][0], point[1] - channel.points[i - 1][1]) : 0));
    const reach = (number === 0 ? REACH : 110 + 620 * channel.slim) + 60;
    for (let i = 0; i < channel.points.length - 1; i++) {
      const [ax, az] = channel.points[i];
      const [bx, bz] = channel.points[i + 1];
      for (let bi = Math.floor((Math.min(ax, bx) - reach) / BUCKET); bi <= Math.floor((Math.max(ax, bx) + reach) / BUCKET); bi++)
        for (let bk = Math.floor((Math.min(az, bz) - reach) / BUCKET); bk <= Math.floor((Math.max(az, bz) + reach) / BUCKET); bk++) {
          const key = bi * 4096 + bk;
          let list = buckets.get(key);
          if (!list) buckets.set(key, (list = []));
          list.push([number, i]);
        }
    }
  });

  const edge = [0, 0, 0, 0];
  const edge2 = [0, 0, 0, 0];
  const local = (item, x, z) => {
    const c = Math.cos(item.turn);
    const s = Math.sin(item.turn);
    return [(x - item.x) * c - (z - item.z) * s, (x - item.x) * s + (z - item.z) * c];
  };

  /** Everything about a place on the map that does not change with height: worked out once for each upright line of samples. */
  function column(x, z) {
    const lift = bedLift(x, z);
    // The plan of the walls: broad bends, then bays and noses.
    const wx = x + 46 * noise.noise2(x / 420 + 3.1, z / 420) + 15 * noise.noise2(x / 130, z / 130 + 9.7);
    const wz = z + 46 * noise.noise2(x / 420 + 51.3, z / 420 + 7) + 15 * noise.noise2(x / 130 + 23.1, z / 130);
    // But not where a hole has to be where it is said to be, nor in the slot's own bed.
    let still = 0;
    for (const arch of ARCHES) still = Math.max(still, 1 - smoothstep(90, 230, Math.hypot(x - arch.x, z - arch.z)));
    still = Math.max(still, smoothstep(700, 850, x) * (1 - smoothstep(1250, 1400, x)) * smoothstep(-480, -380, z) * (1 - smoothstep(620, 760, z)) * 0.8);
    const px = lerp(wx, x, still);
    const pz = lerp(wz, z, still);
    const streams = [];
    const near = buckets.get(Math.floor(px / BUCKET) * 4096 + Math.floor(pz / BUCKET));
    if (near) {
      let number = -1;
      let best = Infinity;
      let found = null;
      const keep = () => {
        if (found) streams.push(found);
        found = null;
        best = Infinity;
      };
      for (const [n, i] of near) {
        if (n !== number) {
          keep();
          number = n;
        }
        const channel = channels[n];
        const a = channel.points[i];
        const b = channel.points[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const t = clamp(((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
        const ex = px - a[0] - dx * t;
        const ez = pz - a[1] - dz * t;
        const d = ex * ex + ez * ez;
        if (d >= best) continue;
        best = d;
        const bed = lerp(a[2], b[2], t);
        found = { d: Math.sqrt(d), bed, half: lerp(a[3], b[3], t), slim: channel.slim, n, s: channel.at[i] + Math.sqrt(dx * dx + dz * dz) * t + n * 977, back: 0 };
      }
      keep();
      for (const stream of streams) {
        stream.back = backAt(stream.bed);
        // The river's own walls stand now further off, now nearer.
        if (stream.n === 0) stream.slim = 1.12 + 0.34 * noise.noise2(stream.s / 620, 4.4);
      }
      streams.sort((a, b) => a.d - b.d);
      if (streams.length > 7) streams.length = 7;
    }
    const nearest = streams[0];
    // Joints: cells of rock that stand a little forward or back of one another, in two sizes.
    noise.edges2(x / 34, z / 34, 1, edge);
    noise.edges2(x / 13, z / 13, 2, edge2);
    const block = (edge[1] - 0.5) * 13 - 3.4 * (1 - smoothstep(0, 0.12, edge[0])) + (edge2[1] - 0.5) * 4.6;
    // Ribs and gullies, which run down the slopes: by the way along the stream, hardly by the way from it.
    const s = nearest ? nearest.s : x;
    const d = nearest ? nearest.d : z;
    const rib = Math.abs(noise.noise3(s / 52, d / 260, 1.7)) * 1.6 + Math.abs(noise.noise3(s / 21, d / 150, 8.2)) * 0.7 - 0.55;
    const bay = noise.fbm2(x / 150 + 11, z / 150, 3) * 40 + (noise.ridged3(x / 78, 2.2, z / 78, 2) - 0.5) * 30;
    const top = RIM + 7 * noise.fbm2(x / 330, z / 330 + 40, 4) + 3.2 * noise.noise2(x / 52, z / 52);
    const mesas = [];
    for (const mesa of MESAS) if (Math.hypot(x - mesa.x, z - mesa.z) < mesa.wide + mesa.long + 260) mesas.push(standing(mesa, x, z, 34 + 0.35 * mesa.wide));
    const buttes = [];
    for (const butte of BUTTES) if (Math.hypot(x - butte.x, z - butte.z) < butte.long + 380) buttes.push(standing(butte, x, z, 14));
    const arches = [];
    for (const arch of ARCHES) if (Math.hypot(x - arch.x, z - arch.z) < arch.long + 60) arches.push(arch);
    return { x, z, lift, streams, still, block, rib, bay, top, mesas, buttes, arches, rough: 1 - 0.6 * still };
  }

  /** How far outside the summit of a butte or mesa a place is. */
  function standing(item, x, z, rough) {
    const [a, b] = local(item, x, z);
    const angle = Math.atan2(a, b);
    const qa = Math.abs(a) - item.wide * 0.6;
    const qb = Math.abs(b) - item.long * 0.75;
    const out = Math.hypot(Math.max(qa, 0), Math.max(qb, 0)) + Math.min(Math.max(qa, qb), 0) - item.wide * 0.4;
    return { top: item.top, out: out + rough * (noise.noise3(Math.cos(angle) * 1.7, Math.sin(angle) * 1.7, item.x * 0.01) + 0.5 * noise.noise2(x / 46, z / 46)), crown: backAt(item.top) };
  }

  /** The rock at a height over a column: below nought in rock. Roughly metres, and close to it on the cliffs. */
  function at(c, y) {
    const bedY = y - c.lift;
    const h = table(hard, bedY);
    const wall = backAt(bedY);
    // How far the face at this height is moved by its joints, ribs and bays.
    const gorge = smoothstep(14, 30, bedY) * (1 - smoothstep(96, 106, bedY));
    const move = c.rough * (c.block * h * (1 - 0.6 * gorge) + c.rib * (gorge * 27 + (1 - h) * (1 - gorge) * 15) + c.bay * (0.35 + 0.65 * smoothstep(120, 300, bedY)));
    // Each bed a metre or three out of line with the next.
    const ledge = h * 2.2 * noise.noise3(bedY / 6.5, c.x / 300, c.z / 300 + 5);
    let air = -1e3;
    for (const stream of c.streams) {
      let wide = stream.half + stream.slim * (wall - stream.back) - stream.d;
      // Water wound its way down the slot: its walls swell and hollow as they rise.
      if (stream.slim < 0.2) wide += 5 * noise.noise3(stream.s / 46, y / 30, 6.1) + 2 * noise.noise3(stream.s / 18, y / 13, 2.1);
      const own = Math.min(stream.slim < 0.2 ? wide + 0.3 * move : wide + move * Math.min(1, 0.45 + stream.slim), (bedY - stream.bed) * 1.5 + 3 * c.rib);
      if (own > air) air = own;
    }
    air += ledge;
    // Above the plateau it is all air, but for the mesas.
    const over = y - c.top;
    if (over > air) air = over;
    for (const mesa of c.mesas) air = Math.min(air, Math.max(y - mesa.top - 4 * c.rib, mesa.out - (mesa.crown - wall) + 0.5 * move + ledge));
    for (const butte of c.buttes) air = Math.min(air, Math.max(y - butte.top - c.lift - 3 * c.rib, (butte.out - (butte.crown - wall) * 0.72) * 0.9 + 0.7 * move + ledge));
    for (const arch of c.arches) air = spanned(arch, c, y, bedY, h, ledge, air);
    // Rough where the surface is near: the cliffs most, and the plateau hardly, which its soil has smoothed.
    if (Math.abs(air) < 6) air += (over > -3 && air > over - 1 ? 0.25 : 0.45 + 1.2 * h) * noise.fbm3(c.x / 11, y / 8, c.z / 11, 2);
    return air;
  }

  function spanned(arch, c, y, bedY, h, ledge, air) {
    const co = Math.cos(arch.heading);
    const si = Math.sin(arch.heading);
    // Across the way through it, and along it.
    const a = (c.x - arch.x) * co - (c.z - arch.z) * si;
    const b = (c.x - arch.x) * si + (c.z - arch.z) * co;
    // Its top sags a little to one side and is broken in steps, and it thickens toward its foot.
    const wander = noise.noise2(a / 60 + arch.x, 3.3);
    const top = arch.top + c.lift + 13 * wander - 16 * smoothstep(0.35, 1, Math.abs(a) / arch.long) + (c.block > 1 ? 5 : 0);
    const spread = (arch.top - y) * 0.1;
    const half = arch.thick / 2 + spread + 7 * noise.noise2(a / 38, arch.z) + (c.block * 0.55 + 2) * (0.4 + 0.6 * h);
    const wall = Math.max(Math.abs(b + 9 * wander) - half + ledge * 1.6, y - top, Math.abs(a) - arch.long);
    // The hole: upright sides that lean in to a round head, its edge scalloped.
    const up = (y - arch.floor) / arch.high;
    const wide = arch.wide / 2 + 4 + (9 * noise.noise3(y / 27, arch.x + Math.sign(a), b / 40) + 3.5 * h * noise.noise3(y / 7, a / 30, b / 30)) * clamp(up * 1.6, 0, 1);
    const head = clamp((up - 0.4) / (0.63 + 0.07 * noise.noise3(a / 15, arch.z, b / 30)), 0, 2);
    const hole = Math.min((1 - Math.sqrt((a / wide) ** 2 + head * head)) * Math.min(wide, arch.high * 0.58), y - arch.floor);
    return Math.max(Math.min(air, wall), Math.abs(b) < 95 ? Math.min(hole, 95 - Math.abs(b)) : -1e3);
  }

  return {
    column,
    at,
    /** Toward the light on the rock, as sim/worlds/canyon/look.ts has it. */
    toLight: toward({ azimuth: -72, elevation: 33 }),
    /** What the scenery holds besides the land: the middle of the river. */
    extra: () => ({ river: channels[0].points.map(([x, z]) => [round(x), round(z)]) }),
    /** The top of the rock at a place, with the arches left out. */
    ground(x, z) {
      const c = column(x, z);
      c.arches = [];
      let y = TOP - 20;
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
    /** How many junipers, sage, bushes by the water and boulders to a hectare, by the bed they stand on, in stands with open ground between. */
    grows(x, y, z, level) {
      const bed = y - bedLift(x, z);
      if (y < WATER + 0.8) return null;
      const stand = smoothstep(-0.25, 0.5, noise.fbm2(x / 260 + 90, z / 260, 3));
      const rim = bed > 430 && level > 0.85;
      const bench = bed > 128 && bed < 182;
      return [
        rim ? 4 + 62 * stand : bench ? 1 + 5 * stand : bed > 286 ? 9 : 2,
        rim ? 40 : bench ? 110 + 130 * stand : 40,
        y < WATER + 9 ? 150 * stand + 20 : 0,
        level < 0.9 && !rim ? 46 : bench ? 12 : 1.5,
      ];
    },
    sizes: (random) => [2.1 + 2.3 * random(), 0.7 + 0.7 * random(), 1.5 + 2.2 * random(), 0.7 + 3.4 * random() ** 3],
  };
}
