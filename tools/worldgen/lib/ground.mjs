/**
 * The ground as one mesh: rings around the world centre, finely spaced across
 * the valley and the rim, close enough across the mountains beyond the plateau
 * to draw their crests, then growing wider out to the horizon.
 *
 * Vertex colours follow the canopy layout: R ambient occlusion, G sky
 * visibility, B a hue value (here a slow noise, so the forest is not one flat
 * green), A unused.
 */
import { createNoise } from "./noise.mjs";
import { WORLD } from "./terrain.mjs";

/**
 * @param {ReturnType<import("./terrain.mjs").createTerrain>} terrain
 * @param {number} seed
 * @param {{x0: number, x1: number, z0: number, z1: number, drop: number}[]} [cutouts]
 *   Areas covered by a detailed chunk: the ground mesh is pushed down there so
 *   that it cannot poke through.
 */
export function buildGround(terrain, seed, cutouts = []) {
  const noise = createNoise(seed ^ 0x2545f491);
  const segments = 512;
  const radii = [0];
  let r = 0;
  while (r < WORLD.rimRadius + 520) {
    r += 24;
    radii.push(r);
  }
  while (r < 9000) {
    r *= 1.03;
    radii.push(r);
  }
  while (r < WORLD.farRadius) {
    r *= 1.085;
    radii.push(r);
  }

  const vertexCount = 1 + (radii.length - 1) * segments;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Uint8Array(vertexCount * 4);
  const n = [0, 1, 0];

  const put = (i, x, z) => {
    let y = terrain.height(x, z);
    for (const cut of cutouts) {
      // Smoothly lowered inside the cutout, untouched at its edge.
      const ex = Math.min(x - cut.x0, cut.x1 - x);
      const ez = Math.min(z - cut.z0, cut.z1 - z);
      const e = Math.min(ex, ez);
      if (e > 0) y -= cut.drop * Math.min(e / 40, 1);
    }
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    terrain.normal(x, z, n);
    normals[i * 3] = n[0];
    normals[i * 3 + 1] = n[1];
    normals[i * 3 + 2] = n[2];
    colors[i * 4] = 255;
    colors[i * 4 + 1] = 255;
    colors[i * 4 + 2] = Math.round((0.5 + 0.5 * noise.fbm2(x / 260, z / 260, 3)) * 255);
    colors[i * 4 + 3] = 255;
  };

  put(0, 0, 0);
  for (let ring = 1; ring < radii.length; ring++) {
    for (let s = 0; s < segments; s++) {
      // Every other ring is turned half a step, so the triangles are not all slanted one way.
      const a = ((s + (ring % 2) * 0.5) / segments) * Math.PI * 2;
      put(1 + (ring - 1) * segments + s, Math.cos(a) * radii[ring], Math.sin(a) * radii[ring]);
    }
  }

  const indices = new Uint32Array(segments * 3 + (radii.length - 2) * segments * 6);
  let o = 0;
  for (let s = 0; s < segments; s++) {
    indices[o++] = 0;
    indices[o++] = 1 + ((s + 1) % segments);
    indices[o++] = 1 + s;
  }
  for (let ring = 1; ring < radii.length - 1; ring++) {
    const inner = 1 + (ring - 1) * segments;
    const outer = inner + segments;
    for (let s = 0; s < segments; s++) {
      const s1 = (s + 1) % segments;
      const a = inner + s;
      const b = inner + s1;
      const c = outer + s;
      const d = outer + s1;
      if (ring % 2 === 1) {
        // inner ring is offset by half a step relative to the outer one
        indices[o++] = a; indices[o++] = d; indices[o++] = c;
        indices[o++] = a; indices[o++] = b; indices[o++] = d;
      } else {
        indices[o++] = a; indices[o++] = b; indices[o++] = c;
        indices[o++] = b; indices[o++] = d; indices[o++] = c;
      }
    }
  }
  return { positions, normals, colors, indices };
}
