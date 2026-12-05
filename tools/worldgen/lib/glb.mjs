/**
 * Writes a binary glTF file (.glb) by hand: one node per mesh, vertices
 * quantized (KHR_mesh_quantization) and compressed with meshoptimizer
 * (EXT_meshopt_compression). three.js reads this with GLTFLoader and its
 * bundled Meshopt decoder.
 *
 * Vertex layout, 16 bytes:
 *   POSITION  3 x int16, normalized, in the unit cube; the node's scale and
 *             translation turn it back into metres
 *   (2 bytes of padding)
 *   NORMAL    3 x int8, normalized
 *   (1 byte of padding)
 *   COLOR_0   4 x uint8, normalized: baked masks, see the generator's README
 */
import { MeshoptEncoder } from "meshoptimizer";

const STRIDE = 16;

/**
 * @typedef {object} MeshInput
 * @property {string} name
 * @property {Float32Array} positions
 * @property {Float32Array} normals
 * @property {Uint8Array} colors        RGBA per vertex.
 * @property {Uint32Array} indices
 * @property {object} [extras]
 */

/**
 * @param {MeshInput[]} meshes
 * @param {object} [sceneExtras]
 * @returns {Promise<Uint8Array>}
 */
export async function writeGlb(meshes, sceneExtras = {}) {
  await MeshoptEncoder.ready;

  const chunks = [];
  let binLength = 0;
  let fallbackLength = 0;
  const bufferViews = [];
  const accessors = [];
  const gltfMeshes = [];
  const nodes = [];

  const pushChunk = (bytes) => {
    const offset = binLength;
    chunks.push(bytes);
    binLength += bytes.byteLength;
    const pad = (4 - (binLength % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      binLength += pad;
    }
    return offset;
  };

  for (const mesh of meshes) {
    const vertexCount = mesh.positions.length / 3;
    const indexCount = mesh.indices.length;

    // Bounds, for the quantization transform.
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertexCount; i++) {
      for (let a = 0; a < 3; a++) {
        const v = mesh.positions[i * 3 + a];
        if (v < min[a]) min[a] = v;
        if (v > max[a]) max[a] = v;
      }
    }
    const center = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
    const half = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 || 1;

    const vertexBytes = new Uint8Array(vertexCount * STRIDE);
    const view = new DataView(vertexBytes.buffer);
    const qMin = [32767, 32767, 32767];
    const qMax = [-32767, -32767, -32767];
    for (let i = 0; i < vertexCount; i++) {
      const o = i * STRIDE;
      for (let a = 0; a < 3; a++) {
        const q = Math.round(((mesh.positions[i * 3 + a] - center[a]) / half) * 32767);
        view.setInt16(o + a * 2, q, true);
        if (q < qMin[a]) qMin[a] = q;
        if (q > qMax[a]) qMax[a] = q;
      }
      for (let a = 0; a < 3; a++) {
        view.setInt8(o + 8 + a, Math.round(Math.max(-1, Math.min(1, mesh.normals[i * 3 + a])) * 127));
      }
      vertexBytes[o + 12] = mesh.colors[i * 4];
      vertexBytes[o + 13] = mesh.colors[i * 4 + 1];
      vertexBytes[o + 14] = mesh.colors[i * 4 + 2];
      vertexBytes[o + 15] = mesh.colors[i * 4 + 3];
    }

    const wide = vertexCount > 65535;
    const indexSize = wide ? 4 : 2;
    const indexBytes = new Uint8Array(indexCount * indexSize);
    if (wide) new Uint32Array(indexBytes.buffer).set(mesh.indices);
    else new Uint16Array(indexBytes.buffer).set(mesh.indices);

    const vertexPacked = MeshoptEncoder.encodeGltfBuffer(vertexBytes, vertexCount, STRIDE, "ATTRIBUTES", 0);
    const indexPacked = MeshoptEncoder.encodeGltfBuffer(indexBytes, indexCount, indexSize, "TRIANGLES", 0);

    const vertexOffset = pushChunk(vertexPacked);
    const indexOffset = pushChunk(indexPacked);

    const vertexView = bufferViews.length;
    bufferViews.push({
      buffer: 1,
      byteOffset: fallbackLength,
      byteLength: vertexBytes.byteLength,
      byteStride: STRIDE,
      target: 34962,
      extensions: {
        EXT_meshopt_compression: { buffer: 0, byteOffset: vertexOffset, byteLength: vertexPacked.byteLength, byteStride: STRIDE, count: vertexCount, mode: "ATTRIBUTES" },
      },
    });
    fallbackLength += vertexBytes.byteLength;
    const indexView = bufferViews.length;
    bufferViews.push({
      buffer: 1,
      byteOffset: fallbackLength,
      byteLength: indexBytes.byteLength,
      target: 34963,
      extensions: {
        EXT_meshopt_compression: { buffer: 0, byteOffset: indexOffset, byteLength: indexPacked.byteLength, byteStride: indexSize, count: indexCount, mode: "TRIANGLES" },
      },
    });
    fallbackLength += indexBytes.byteLength + ((4 - (indexBytes.byteLength % 4)) % 4);

    const first = accessors.length;
    accessors.push(
      { bufferView: vertexView, byteOffset: 0, componentType: 5122, normalized: true, count: vertexCount, type: "VEC3", min: qMin, max: qMax },
      { bufferView: vertexView, byteOffset: 8, componentType: 5120, normalized: true, count: vertexCount, type: "VEC3" },
      { bufferView: vertexView, byteOffset: 12, componentType: 5121, normalized: true, count: vertexCount, type: "VEC4" },
      { bufferView: indexView, componentType: wide ? 5125 : 5123, count: indexCount, type: "SCALAR" },
    );
    gltfMeshes.push({
      name: mesh.name,
      primitives: [{ attributes: { POSITION: first, NORMAL: first + 1, COLOR_0: first + 2 }, indices: first + 3, mode: 4 }],
    });
    nodes.push({
      name: mesh.name,
      mesh: gltfMeshes.length - 1,
      translation: center,
      scale: [half, half, half],
      extras: { ...(mesh.extras ?? {}), triangles: indexCount / 3, vertices: vertexCount },
    });
  }

  const json = {
    asset: { version: "2.0", generator: "zhangjiajie-worldgen" },
    extensionsUsed: ["KHR_mesh_quantization", "EXT_meshopt_compression"],
    extensionsRequired: ["KHR_mesh_quantization", "EXT_meshopt_compression"],
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i), extras: sceneExtras }],
    nodes,
    meshes: gltfMeshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLength }, { byteLength: fallbackLength, extensions: { EXT_meshopt_compression: { fallback: true } } }],
  };

  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  if (jsonPad) {
    const padded = new Uint8Array(jsonBytes.byteLength + jsonPad).fill(0x20);
    padded.set(jsonBytes);
    jsonBytes = padded;
  }

  const total = 12 + 8 + jsonBytes.byteLength + 8 + binLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.byteLength, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonBytes, 20);
  let o = 20 + jsonBytes.byteLength;
  dv.setUint32(o, binLength, true);
  dv.setUint32(o + 4, 0x004e4942, true); // "BIN\0"
  o += 8;
  for (const chunk of chunks) {
    out.set(chunk, o);
    o += chunk.byteLength;
  }
  return out;
}
