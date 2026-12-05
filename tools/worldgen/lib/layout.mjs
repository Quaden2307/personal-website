/**
 * Where every pillar stands.
 *
 * Three parts:
 *   1. the hero group, placed by hand to copy the composition of the main
 *      reference photo as seen from the viewpoint spur. Each entry gives a
 *      direction and distance from the viewpoint and the altitude of the top;
 *   2. the rest of the valley, filled by a seeded scatter that leaves the
 *      hero group's sight lines open and bunches pillars into "stone forests"
 *      with clearings between them;
 *   3. cliff blocks along the plateau rim.
 *
 * An instance is [shape index, x, y, z, turn, scale, vertical scale, tint].
 * (x, y, z) is the foot of the pillar; turn is a rotation about +Y in radians.
 */
import { createNoise, clamp } from "./noise.mjs";
import { rngFor } from "./rng.mjs";
import { WORLD } from "./terrain.mjs";

/**
 * The hero group. `az` is degrees to the right of the view axis, `dist` metres
 * from the viewpoint, `top` the altitude of the summit, `turn` in degrees.
 */
const HEROES = [
  // The tall pair right of centre.
  { shape: "spire-a", az: 5.6, dist: 455, top: 291, scale: 1.0, turn: 20 },
  { shape: "spire-e", az: 8.4, dist: 392, top: 257, scale: 0.95, turn: 140 },
  // The twin behind them, on the view axis.
  { shape: "spire-c", az: -1.2, dist: 585, top: 268, scale: 1.0, turn: 75 },
  // The broad group left of centre and the bulky pillar beyond it.
  { shape: "cluster-a", az: -8.2, dist: 440, top: 259, scale: 0.92, turn: 200 },
  { shape: "cluster-b", az: -15.5, dist: 625, top: 270, scale: 0.95, turn: 40 },
  // Low, tree-covered shoulders in front of the towers.
  { shape: "spire-d", az: 1.8, dist: 352, top: 204, scale: 1.0, turn: 300 },
  { shape: "spire-b", az: -3.8, dist: 330, top: 188, scale: 0.9, turn: 110 },
  // Smaller towers further back on the right.
  { shape: "spire-b", az: 11.2, dist: 770, top: 258, scale: 1.0, turn: 250 },
  { shape: "spire-e", az: 13.4, dist: 835, top: 252, scale: 1.05, turn: 15 },
  { shape: "spire-a", az: 3.2, dist: 905, top: 262, scale: 0.95, turn: 170 },
  // The big cliffs on the right, with a fin standing off them.
  { shape: "massif-a", az: 27.5, dist: 820, top: 342, scale: 1.0, turn: 62 },
  { shape: "wall-a", az: 19.6, dist: 690, top: 303, scale: 1.0, turn: 118 },
  { shape: "spire-c", az: 17.2, dist: 560, top: 276, scale: 0.9, turn: 330 },
  // The left side.
  { shape: "spire-d", az: -22.5, dist: 505, top: 243, scale: 1.0, turn: 80 },
  { shape: "spire-a", az: -27.5, dist: 760, top: 262, scale: 1.0, turn: 290 },
  { shape: "cluster-a", az: -33, dist: 880, top: 268, scale: 1.0, turn: 10 },
  // Rock tops that rise out of the trees close to the viewpoint.
  { shape: "spire-e", az: 15.4, dist: 152, top: 291, scale: 0.9, turn: 60 },
  { shape: "spire-a", az: 22.8, dist: 176, top: 299, scale: 0.82, turn: 215 },
  { shape: "spire-b", az: -28, dist: 262, top: 281, scale: 0.8, turn: 160 },
];

/**
 * @param {{id: string, kind: string, height: number, radius: number}[]} shapes
 * @param {ReturnType<import("./terrain.mjs").createTerrain>} terrain
 * @param {number} seed
 */
export function createLayout(shapes, terrain, seed) {
  const index = new Map(shapes.map((shape, i) => [shape.id, i]));
  const rng = rngFor(seed, "layout");
  const noise = createNoise(seed ^ 0x1f123bb5);
  /** @type {number[][]} */
  const instances = [];
  /** @type {{x: number, z: number, r: number}[]} */
  const taken = [];

  // The viewpoint: on the plateau just behind the tip of the spur.
  const view = terrain.viewpoint;
  // View axis: due north. The photo's composition is laid out around it.
  const place = (azDegrees, dist) => {
    const az = (azDegrees * Math.PI) / 180;
    return { x: view.x + Math.sin(az) * dist, z: view.z - Math.cos(az) * dist };
  };

  const add = (shapeId, x, z, top, scale, turn, tint, sink = 0) => {
    const shape = shapes[index.get(shapeId)];
    if (!shape) return false;
    // The foot stands on the ground and the summit reaches `top`: the pillar is stretched
    // or squashed a little to fit. Where it would be squashed too far it is sunk into the
    // ground instead (a stub on a slope); where it cannot reach, the summit comes down.
    const foot = terrain.height(x, z) - 5 - sink;
    let scaleY = (top - foot) / shape.height;
    if (scaleY < scale * 0.62) scaleY = scale * 0.62;
    if (scaleY > scale * 1.3) {
      scaleY = scale * 1.3;
      top = foot + shape.height * scaleY;
    }
    const y = top - shape.height * scaleY;
    instances.push([index.get(shapeId), round(x), round(y), round(z), round(turn, 4), round(scale, 3), round(scaleY, 3), round(tint, 3)]);
    taken.push({ x, z, r: shape.radius * scale });
    return true;
  };

  // --- 0. Ground chunks: one instance each, where they were built -------------------------
  shapes.forEach((shape, i) => {
    if (shape.kind === "chunk") instances.push([i, 0, 0, 0, 0, 1, 1, 0.5]);
  });
  const chunkCount = instances.length;

  // --- 1. Heroes ---------------------------------------------------------------------------
  for (const hero of HEROES) {
    const p = place(hero.az, hero.dist);
    add(hero.shape, p.x, p.z, hero.top, hero.scale, (hero.turn * Math.PI) / 180, rng());
  }
  const heroCount = instances.length - chunkCount;

  // --- 2. Scatter --------------------------------------------------------------------------
  const scatterShapes = [
    ["spire-a", 3],
    ["spire-b", 3],
    ["spire-c", 3],
    ["spire-d", 2],
    ["spire-e", 3],
    ["cluster-a", 1.4],
    ["cluster-b", 1.4],
    ["wall-a", 1.2],
    ["massif-a", 0.35],
    ["massif-b", 0.35],
  ].filter(([id]) => index.has(id));
  const weightSum = scatterShapes.reduce((sum, [, w]) => sum + w, 0);
  const pickShape = () => {
    let r = rng() * weightSum;
    for (const [id, w] of scatterShapes) {
      r -= w;
      if (r <= 0) return id;
    }
    return scatterShapes[0][0];
  };

  // With `--only`, a bake can hold no scatter shapes at all.
  const tries = scatterShapes.length > 0 ? 9000 : 0;
  for (let n = 0; n < tries; n++) {
    const a = rng() * Math.PI * 2;
    const rr = Math.sqrt(rng()) * (WORLD.rimRadius + 100);
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const inside = terrain.insideRim(x, z);
    if (inside < 200) continue;

    // Keep the hero group's stage clear: a wedge in front of the viewpoint.
    const dx = x - view.x;
    const dz = z - view.z;
    const dist = Math.hypot(dx, dz);
    const az = (Math.atan2(dx, -dz) * 180) / Math.PI;
    if (Math.abs(az) < 40 && dist < 1010) continue;
    if (dist < 420) continue;

    // Stone forests and clearings.
    const forest = noise.fbm2(x / 520 + 9.3, z / 520, 3) + 0.25 * noise.noise2(x / 140, z / 140 + 5.5);
    // The far side of the valley, behind the heroes, is the dense wall of pillars in the photo.
    const backdrop = Math.abs(az) < 48 && dist > 1010 ? 0.42 : 0;
    const density = clamp((forest + 0.02 + backdrop) * 2.2, 0, 1);
    if (rng() > density) continue;

    const id = pickShape();
    const shape = shapes[index.get(id)];
    const scale = shapes[index.get(id)].kind === "massif" ? rng.range(0.5, 0.8) : rng.range(0.66, 1.22);
    const radius = shape.radius * scale;
    const gap = 24 + (1 - density) * 80;
    let free = true;
    for (const other of taken) {
      const min = radius * 0.55 + other.r * 0.55 + gap;
      if ((other.x - x) ** 2 + (other.z - z) ** 2 < min * min) {
        free = false;
        break;
      }
    }
    if (!free) continue;

    // Summits stay within a band, as they do in the real valley: all the tops are
    // remnants of one old surface.
    const top = 236 + 62 * rng() + 22 * noise.noise2(x / 700, z / 700);
    add(id, x, z, top, scale, rng() * Math.PI * 2, rng(), rng.range(0, 30));
  }
  const scatterCount = instances.length - heroCount - chunkCount;

  // --- 3. Rim cliffs -----------------------------------------------------------------------
  const massifs = ["massif-a", "massif-b"].filter((id) => index.has(id));
  let rimCount = 0;
  if (massifs.length > 0) {
    let theta = rng() * 0.05;
    while (theta < Math.PI * 2 - 0.03) {
      const id = massifs[Math.floor(rng() * massifs.length)];
      const shape = shapes[index.get(id)];
      const scale = rng.range(0.85, 1.12);
      const r = terrain.rimAt(theta) + rng.range(14, 44);
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      const nearView = Math.hypot(x - view.x, z - view.z) < 250;
      if (!nearView) {
        const top = WORLD.plateauHeight + rng.range(-4, 14);
        // Turn the block so that its long side runs along the rim.
        const turn = -theta + Math.PI / 2 + rng.range(-0.35, 0.35);
        add(id, x, z, top, scale, turn, rng());
        rimCount++;
      }
      theta += (shape.radius * scale * rng.range(1.15, 1.6)) / r;
    }
  }

  return {
    instances,
    counts: { chunks: chunkCount, heroes: heroCount, scatter: scatterCount, rim: rimCount },
  };
}

function round(value, digits = 2) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
