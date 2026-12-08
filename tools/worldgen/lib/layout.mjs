/**
 * Where every pillar stands.
 *
 * Four parts:
 *   1. the hero group, placed by hand to copy the composition of the main
 *      reference photo as seen from the viewpoint spur. Each entry gives a
 *      direction and distance from the viewpoint and the altitude of the top;
 *   2. the rest of the valley, filled by a seeded scatter that leaves the
 *      hero group's sight lines open and bunches pillars into "stone forests"
 *      with clearings between them;
 *   3. cliff blocks along the plateau rim;
 *   4. the gate where the visit starts, on the plateau behind the viewpoint.
 *
 * An instance is [shape index, x, y, z, turn, scale, vertical scale, tint].
 * (x, y, z) is the foot of the pillar; turn is a rotation about +Y in radians.
 */
import { CENTRE, FOOT, HEADING } from "../../../sim/worlds/zhangjiajie/gate.ts";
import { createNoise, clamp } from "./noise.mjs";
import { rngFor } from "./rng.mjs";
import { WORLD } from "./terrain.mjs";

/**
 * The hero group. `az` is degrees to the right of the view axis, `dist` metres
 * from the viewpoint, `top` the altitude of the summit, `turn` in degrees.
 */
export const HEROES = [
  // The central group: needles on one forested hill.
  { shape: "needle-b", az: -8.0, dist: 402, top: 242, scale: 0.95, turn: 8 },
  { shape: "needle-c", az: -1.65, dist: 393, top: 235, scale: 0.95, turn: 300 },
  { shape: "needle-a", az: 6.1, dist: 384, top: 232, scale: 0.72, turn: 20 },
  { shape: "needle-a", az: 7.9, dist: 409, top: 206, scale: 0.55, turn: 110 },
  { shape: "needle-a", az: 9.4, dist: 412, top: 198, scale: 0.5, turn: 250 },
  // The forested cone left of centre, the rock mass behind the central group, and the spire
  // behind right with a needle beside it.
  { shape: "cluster-a", az: -12.8, dist: 560, top: 262, scale: 0.62, turn: 200 },
  { shape: "cluster-b", az: -0.9, dist: 560, top: 266, scale: 0.75, turn: 40 },
  { shape: "spire-c", az: 4.8, dist: 525, top: 264, scale: 0.78, turn: 75 },
  { shape: "needle-a", az: 7.4, dist: 522, top: 250, scale: 0.62, turn: 190 },
  // The promontory on the right: cliffs with fins standing off them.
  { shape: "cluster-b", az: 22.2, dist: 690, top: 314, scale: 0.9, turn: 62 },
  { shape: "cluster-a", az: 26.2, dist: 742, top: 330, scale: 0.95, turn: 140 },
  { shape: "wall-a", az: 29.5, dist: 800, top: 338, scale: 0.95, turn: 100 },
  { shape: "spire-d", az: 24.6, dist: 655, top: 292, scale: 0.8, turn: 250 },
  { shape: "wall-a", az: 18.5, dist: 640, top: 298, scale: 0.8, turn: 118 },
  { shape: "massif-a", az: 30.5, dist: 960, top: 346, scale: 0.9, turn: 30 },
  { shape: "spire-c", az: 15, dist: 700, top: 270, scale: 0.8, turn: 330 },
  { shape: "spire-a", az: 21, dist: 610, top: 286, scale: 0.7, turn: 170 },
  // Further left, half lost in the haze.
  { shape: "spire-d", az: -17, dist: 720, top: 242, scale: 0.8, turn: 80 },
  { shape: "spire-a", az: -21.7, dist: 800, top: 262, scale: 0.9, turn: 290 },
  { shape: "cluster-a", az: -27.5, dist: 905, top: 280, scale: 0.9, turn: 10 },
  // Rock heads that rise out of the trees close to the viewpoint: one on the left shoulder,
  // two on the right.
  { shape: "head-b", az: -27.4, dist: 200, top: 297, scale: 1.25, turn: 160 },
  { shape: "head-a", az: 16.7, dist: 115, top: 296, scale: 0.95, turn: 60 },
  { shape: "head-c", az: 23.8, dist: 125, top: 303, scale: 1.0, turn: 215 },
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
    ["spire-a", 1.8],
    ["spire-b", 1.8],
    ["spire-c", 2],
    ["spire-d", 2],
    ["spire-e", 1.8],
    ["spire-f", 2.6],
    ["spire-g", 2.2],
    ["cluster-a", 2.2],
    ["cluster-b", 2.2],
    ["wall-a", 1.8],
    ["massif-a", 0.5],
    ["massif-b", 0.5],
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
  const tries = scatterShapes.length > 0 ? 7200 : 0;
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
    const backdrop = Math.abs(az) < 48 && dist > 1010 ? 0.55 : 0;
    // Most pillars stand along the ridges, a few in the ravines as sheer towers.
    const crest = terrain.ridge(x, z);
    const density = clamp((forest + 0.02 + backdrop) * 2.2, 0, 1) * (0.22 + 0.78 * crest);
    if (rng() > density) continue;

    const id = pickShape();
    const shape = shapes[index.get(id)];
    const scale = shapes[index.get(id)].kind === "massif" ? rng.range(0.5, 0.8) : rng.range(0.66, 1.22);
    const radius = shape.radius * scale;
    // Slim spires crowd closer together than the bulky ones.
    const gap = (shape.radius < 26 ? 12 : 24) + (1 - density) * (shape.radius < 26 ? 55 : 80);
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
        // On the far side, where the plateau is lower, the blocks stand higher above it, so
        // that the rim still reads as a line of cliffs at the foot of the mountains.
        const plateau = terrain.plateauAt(theta);
        const top = plateau + rng.range(-4, 14) + 0.5 * (WORLD.plateauHeight - plateau);
        // Turn the block so that its long side runs along the rim.
        const turn = -theta + Math.PI / 2 + rng.range(-0.35, 0.35);
        add(id, x, z, top, scale, turn, rng());
        rimCount++;
      }
      theta += (shape.radius * scale * rng.range(1.15, 1.6)) / r;
    }
  }

  // --- 4. The gate: where it was designed to stand (sim/worlds/zhangjiajie/gate.ts) -------------
  // Last, and without a random number, so that it moves nothing else.
  const gate = shapes.findIndex((shape) => shape.kind === "gate");
  if (gate >= 0) instances.push([gate, CENTRE[0], FOOT, CENTRE[1], round(HEADING, 4), 1, 1, 0.5]);

  return {
    instances,
    counts: { chunks: chunkCount, heroes: heroCount, scatter: scatterCount, rim: rimCount, gate: gate >= 0 ? 1 : 0 },
  };
}

function round(value, digits = 2) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
