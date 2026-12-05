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

/**
 * Removes the separate parts of a mesh that are smaller than `minSize` metres across
 * (shrubs on a wall, say), so that a coarse detail level does not spend its few triangles
 * on slivers. The largest part always stays.
 * @param {Mesh} mesh
 * @param {number} minSize
 * @returns {Mesh}
 */
export function dropSmallParts(mesh, minSize) {
  const vertexCount = mesh.positions.length / 3;
  const parent = new Int32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const { indices, positions } = mesh;
  for (let i = 0; i < indices.length; i += 3) {
    const a = find(indices[i]);
    const b = find(indices[i + 1]);
    const c = find(indices[i + 2]);
    parent[b] = a;
    parent[c] = a;
  }
  // Bounding box of each part.
  const boxes = new Map();
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    const root = find(v);
    let box = boxes.get(root);
    if (!box) boxes.set(root, (box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]));
    for (let a = 0; a < 3; a++) {
      const value = positions[v * 3 + a];
      if (value < box[a]) box[a] = value;
      if (value > box[a + 3]) box[a + 3] = value;
    }
  }
  let largest = -1;
  let largestSize = -1;
  const keep = new Set();
  for (const [root, box] of boxes) {
    const size = Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2]);
    if (size >= minSize) keep.add(root);
    if (size > largestSize) {
      largestSize = size;
      largest = root;
    }
  }
  if (largest >= 0) keep.add(largest);
  const kept = [];
  for (let i = 0; i < indices.length; i += 3) {
    if (keep.has(find(indices[i]))) kept.push(indices[i], indices[i + 1], indices[i + 2]);
  }
  if (kept.length === indices.length) return mesh;
  return compact(mesh, new Uint32Array(kept));
}
