import { parentPort, workerData } from "node:worker_threads";
import { afloat, light, meshSquare, scatter, skirt, thin } from "./mesh.mjs";
import { createLand, MAPS } from "./land.mjs";
import { bakeBlock } from "./distance.mjs";

// The world's shape: see build.mjs.
const canyon = (await import(workerData.shape)).createShape(workerData.seed);
let land;
const jobs = {
  afloat: ({ square, h, hy }) => afloat(canyon, square, h, hy),
  drop: ({ keys }) => canyon.drop(keys),
  rows({ map, from, to }) {
    const { half, count } = MAPS[map];
    const out = new Float32Array((to - from) * count);
    for (let k = from; k < to; k++) for (let i = 0; i < count; i++) out[(k - from) * count + i] = canyon.ground(-half + ((i + 0.5) * 2 * half) / count, -half + ((k + 0.5) * 2 * half) / count);
    return out;
  },
  land({ heights }) {
    land = createLand(MAPS.map((map, m) => ({ ...map, heights: heights[m] })), canyon.toLight);
  },
  async square({ square, h, hy, errors, hang, plants, key }) {
    const full = meshSquare(canyon, square, h, hy);
    const levels = [];
    let mesh = full;
    for (const [level, error] of errors.entries()) {
      // Each level from the one before it: a coarse one from the full mesh costs more and looks no better.
      mesh = await thin(mesh, error);
      if (mesh.indices.length === 0) break;
      const lit = { ...mesh, masks: light(canyon, mesh, land) };
      const drawn = skirt(lit, hang[level]);
      levels.push({ ...drawn, soup: level === 0 ? soup(drawn) : null });
    }
    return { key, square, levels, things: plants ? scatter(canyon, mesh === full ? full : levelOf(levels), workerData.seed, key) : [], full: full.indices.length / 3 };
  },
  block: ({ bx, bz, triangles, things }) => bakeBlock(canyon, bx, bz, triangles, things, workerData.radius),
};
/** The finest level, as scatter takes a mesh (its skirt's triangles stand too steep to grow anything). */
const levelOf = (levels) => levels[0] ?? { positions: [], normals: [], indices: [] };
function soup(mesh) {
  const out = new Float32Array(mesh.indices.length * 3);
  mesh.indices.forEach((v, i) => out.set(mesh.positions.subarray(v * 3, v * 3 + 3), i * 3));
  return out;
}
parentPort.on("message", async ({ id, kind, job }) => parentPort.postMessage({ id, result: await jobs[kind](job) }));
