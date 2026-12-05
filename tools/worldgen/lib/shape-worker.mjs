/** Worker thread: builds one pillar shape and hands the result back. */
import { parentPort, workerData } from "node:worker_threads";
import { buildShape } from "./shape.mjs";

const { spec, seed, options } = workerData;
const scale = spec.voxelScale ?? 1;
const shape = await buildShape(spec, seed, { ...options, voxel: options.voxel * scale, canopyVoxel: options.canopyVoxel * scale });
const transfer = [];
for (const mesh of [...shape.rock, ...shape.canopy]) transfer.push(mesh.positions.buffer, mesh.normals.buffer, mesh.colors.buffer, mesh.indices.buffer);
transfer.push(shape.sites.buffer);
parentPort.postMessage(shape, transfer);
