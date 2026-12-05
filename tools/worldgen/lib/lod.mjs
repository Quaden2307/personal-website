/**
 * Detail levels: the full mesh is simplified to a few triangle budgets with
 * meshoptimizer, keeping silhouettes and the baked vertex data as intact as
 * the budget allows, then reordered for the GPU's vertex cache.
 */
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

/**
 * @typedef {object} Mesh
 * @property {Float32Array} positions
 * @property {Float32Array} normals
 * @property {Uint8Array} colors   RGBA per vertex.
 * @property {Uint32Array} indices
 */

/**
 * @param {Mesh} mesh
 * @param {{error: number, maxTriangles: number}} level  `error` is in metres.
 * @returns {Promise<Mesh & {error: number}>}
 */
export async function simplifyMesh(mesh, level) {
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;

  const vertexCount = mesh.positions.length / 3;
  // Attributes that steer the simplifier: normals, and the first two baked masks.
  const attributes = new Float32Array(vertexCount * 5);
  for (let i = 0; i < vertexCount; i++) {
    attributes[i * 5] = mesh.normals[i * 3];
    attributes[i * 5 + 1] = mesh.normals[i * 3 + 1];
    attributes[i * 5 + 2] = mesh.normals[i * 3 + 2];
    attributes[i * 5 + 3] = mesh.colors[i * 4] / 255;
    attributes[i * 5 + 4] = mesh.colors[i * 4 + 2] / 255;
  }
  const targetIndices = Math.min(mesh.indices.length, Math.floor(level.maxTriangles) * 3);
  let [indices, error] = MeshoptSimplifier.simplifyWithAttributes(
    mesh.indices,
    mesh.positions,
    3,
    attributes,
    5,
    [0.5, 0.5, 0.5, 0.35, 0.35],
    null,
    0,
    level.error,
    ["ErrorAbsolute"],
  );
  if (indices.length > targetIndices) {
    // The error bound alone left too many triangles: go by the budget instead.
    [indices, error] = MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3, attributes, 5, [0.5, 0.5, 0.5, 0.35, 0.35], null, targetIndices, 1e9, ["ErrorAbsolute"]);
  }
  return { ...compact(mesh, indices), error };
}

/** Drops unused vertices and reorders the rest for rendering. */
export function compact(mesh, indices) {
  const [remap, unique] = MeshoptEncoder.reorderMesh(indices, true, false);
  const positions = new Float32Array(unique * 3);
  const normals = new Float32Array(unique * 3);
  const colors = new Uint8Array(unique * 4);
  for (let i = 0; i < remap.length; i++) {
    const to = remap[i];
    if (to === 0xffffffff) continue;
    positions[to * 3] = mesh.positions[i * 3];
    positions[to * 3 + 1] = mesh.positions[i * 3 + 1];
    positions[to * 3 + 2] = mesh.positions[i * 3 + 2];
    normals[to * 3] = mesh.normals[i * 3];
    normals[to * 3 + 1] = mesh.normals[i * 3 + 1];
    normals[to * 3 + 2] = mesh.normals[i * 3 + 2];
    colors[to * 4] = mesh.colors[i * 4];
    colors[to * 4 + 1] = mesh.colors[i * 4 + 1];
    colors[to * 4 + 2] = mesh.colors[i * 4 + 2];
    colors[to * 4 + 3] = mesh.colors[i * 4 + 3];
  }
  return { positions, normals, colors, indices };
}
