/** Worker thread: builds one shape (a pillar, a ground chunk or the gate) and hands the result back. */
import { parentPort, workerData } from "node:worker_threads";
import { createChunkSolid } from "./chunk.mjs";
import { createGateSolid } from "./gate.mjs";
import { buildShape, buildSolid } from "./shape.mjs";
import { createTerrain } from "./terrain.mjs";

const { spec, seed, options } = workerData;
const scale = spec.voxelScale ?? 1;
const scaled = { ...options, voxel: options.voxel * scale, canopyVoxel: options.canopyVoxel * (spec.canopyVoxelScale ?? scale) };
const shape =
  spec.kind === "chunk"
    ? await buildSolid(createChunkSolid(createTerrain(seed), spec.region), spec, seed, scaled)
    : spec.kind === "gate"
      ? await buildSolid(createGateSolid(spec, seed), spec, seed, scaled)
      : await buildShape(spec, seed, scaled);
const transfer = [];
for (const mesh of [...shape.rock, ...shape.canopy]) transfer.push(mesh.positions.buffer, mesh.normals.buffer, mesh.colors.buffer, mesh.indices.buffer);
transfer.push(shape.sites.buffer, shape.collision.data.buffer);
parentPort.postMessage(shape, transfer);
