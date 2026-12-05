/**
 * A piece of the ground built in full detail: the same height function as the
 * coarse ground mesh, but meshed finely and planted with trees, through the
 * same pipeline as the pillars. Used where the camera stands close to the
 * ground: the slope below the viewpoint.
 */

/**
 * @param {ReturnType<import("./terrain.mjs").createTerrain>} terrain
 * @param {{x0: number, x1: number, z0: number, z1: number}} region
 */
export function createChunkSolid(terrain, region) {
  // Heights on a 2 m grid, read back with bilinear interpolation: the height
  // function itself is too slow to call for every sample of the solid.
  const step = 2;
  const nx = Math.ceil((region.x1 - region.x0) / step) + 3;
  const nz = Math.ceil((region.z1 - region.z0) / step) + 3;
  const heights = new Float32Array(nx * nz);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const h = terrain.height(region.x0 + (i - 1) * step, region.z0 + (j - 1) * step);
      heights[j * nx + i] = h;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
    }
  }
  const heightAt = (x, z) => {
    const fx = Math.min(Math.max((x - region.x0) / step + 1, 0), nx - 1.001);
    const fz = Math.min(Math.max((z - region.z0) / step + 1, 0), nz - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const a = heights[j * nx + i];
    const b = heights[j * nx + i + 1];
    const c = heights[(j + 1) * nx + i];
    const d = heights[(j + 1) * nx + i + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };

  // Height above the ground, scaled down so that it never over-states the distance on steep slopes.
  const sdf = (x, y, z) => (y - heightAt(x, z)) * 0.55;

  return {
    sdf,
    macro: sdf,
    height: maxY,
    /** Trees grow on every slope of a ground chunk, as on a pillar's talus skirt. */
    skirtTop: Infinity,
    bounds: { min: [region.x0, minY - 6, region.z0], max: [region.x1, maxY + 5, region.z1] },
    clip: region,
    /** The viewpoint is a clearing: a camera standing there must not be inside a tree. */
    clearings: [{ x: terrain.viewpoint.x, z: terrain.viewpoint.z, r: 30 }],
  };
}
