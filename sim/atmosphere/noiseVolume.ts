import * as THREE from "three/webgpu";

/**
 * A small tiling 3D texture of cloud noise, built once while the world loads.
 * The mist reads it several times at different scales, which is far cheaper
 * than computing noise in the shader at every step of every ray.
 *
 *  R  billows: smooth gradient noise swollen by inverted cellular noise
 *     ("Perlin-Worley"), which gives rounded heaps with crisp gaps between
 *     them, the way cloud is built, rather than the soft blur of plain noise;
 *  G  cauliflower: cellular noise three octaves finer, for the knobbly edge
 *     of a billow;
 *  B  wisps: gradient noise, finer still, for the smoky, torn edges of thin
 *     mist;
 *  A  drift: coarse gradient noise, for slow variation across the valley.
 *
 * Every channel tiles across the edges of the volume, so a sample anywhere in
 * the world finds noise, and each is stretched to use the full range 0..1.
 */
export async function createNoiseVolume(random: () => number, size = 64): Promise<THREE.Data3DTexture> {
  const gradient = (period: number) => createGradientNoise(period, random);
  const cellular = (period: number) => createCellularNoise(period, random);
  const smooth = [gradient(4), gradient(8), gradient(16)];
  const fine = [gradient(16), gradient(32)];
  const coarse = [gradient(2), gradient(4)];
  const cells = [cellular(4), cellular(8), cellular(16), cellular(32)];

  const count = size * size * size;
  const channels = [new Float32Array(count), new Float32Array(count), new Float32Array(count), new Float32Array(count)];
  let o = 0;
  const started = performance.now();
  for (let z = 0; z < size; z++) {
    // The page stays responsive while this runs: hand control back now and then.
    if (performance.now() - started > 40 && z % 4 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const w = z / size;
        const at = (noise: (x: number, y: number, z: number) => number, period: number) => noise(u * period, v * period, w * period);

        // Gradient noise lies roughly in -1..1; bring it to 0..1.
        const perlin = 0.5 + 0.5 * (at(smooth[0], 4) * 0.62 + at(smooth[1], 8) * 0.28 + at(smooth[2], 16) * 0.14);
        // Inverted cellular noise: 1 at the centre of a cell, falling toward its edges.
        const swell = (1 - at(cells[0], 4)) * 0.62 + (1 - at(cells[1], 8)) * 0.27 + (1 - at(cells[2], 16)) * 0.11;
        // Perlin-Worley: the gradient noise remapped so that the cells push it up into heaps.
        channels[0][o] = remap(perlin, swell - 1, 1, 0, 1);
        channels[1][o] = (1 - at(cells[1], 8)) * 0.55 + (1 - at(cells[2], 16)) * 0.3 + (1 - at(cells[3], 32)) * 0.15;
        channels[2][o] = 0.5 + 0.5 * (at(fine[0], 16) * 0.65 + at(fine[1], 32) * 0.35);
        channels[3][o] = 0.5 + 0.5 * (at(coarse[0], 2) * 0.7 + at(coarse[1], 4) * 0.3);
        o++;
      }
    }
  }

  const data = new Uint8Array(count * 4);
  channels.forEach((values, channel) => {
    // Stretch between the 0.5th and 99.5th percentiles, so a few extreme values do not squeeze the rest.
    const sorted = Float32Array.from(values).sort();
    const low = sorted[Math.floor(count * 0.005)];
    const high = sorted[Math.floor(count * 0.995)];
    const scale = 255 / Math.max(1e-6, high - low);
    for (let i = 0; i < count; i++) data[i * 4 + channel] = Math.max(0, Math.min(255, Math.round((values[i] - low) * scale)));
  });

  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

function remap(value: number, fromLow: number, fromHigh: number, toLow: number, toHigh: number): number {
  return toLow + ((value - fromLow) / (fromHigh - fromLow)) * (toHigh - toLow);
}

/** Gradient (Perlin) noise that repeats every `period` units in x, y and z. Values lie roughly in -1..1. */
function createGradientNoise(period: number, random: () => number) {
  const n = period * period * period;
  const gradients = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    // A random direction, picked evenly over the sphere.
    let x: number;
    let y: number;
    let z: number;
    let length: number;
    do {
      x = random() * 2 - 1;
      y = random() * 2 - 1;
      z = random() * 2 - 1;
      length = x * x + y * y + z * z;
    } while (length > 1 || length < 0.01);
    length = Math.sqrt(length);
    gradients[i * 3] = x / length;
    gradients[i * 3 + 1] = y / length;
    gradients[i * 3 + 2] = z / length;
  }
  const wrap = (i: number) => ((i % period) + period) % period;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x: number, y: number, z: number): number => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const fx = x - xi;
    const fy = y - yi;
    const fz = z - zi;
    const u = fade(fx);
    const v = fade(fy);
    const w = fade(fz);
    let sum = 0;
    for (let corner = 0; corner < 8; corner++) {
      const dx = corner & 1;
      const dy = (corner >> 1) & 1;
      const dz = (corner >> 2) & 1;
      const k = ((wrap(zi + dz) * period + wrap(yi + dy)) * period + wrap(xi + dx)) * 3;
      const dot = gradients[k] * (fx - dx) + gradients[k + 1] * (fy - dy) + gradients[k + 2] * (fz - dz);
      sum += dot * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
    }
    // The raw range of 3D gradient noise is about +-0.87; scale it to about +-1.
    return sum * 1.15;
  };
}

/** Cellular (Worley) noise that repeats every `period` units: the distance to the nearest of one random point per unit cell, 0..about 1. */
function createCellularNoise(period: number, random: () => number) {
  const n = period * period * period;
  const points = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) points[i] = random();
  const wrap = (i: number) => ((i % period) + period) % period;
  return (x: number, y: number, z: number): number => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    let best = 9;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = xi + dx;
          const cy = yi + dy;
          const cz = zi + dz;
          const k = ((wrap(cz) * period + wrap(cy)) * period + wrap(cx)) * 3;
          const ox = cx + points[k] - x;
          const oy = cy + points[k + 1] - y;
          const oz = cz + points[k + 2] - z;
          const d = ox * ox + oy * oy + oz * oz;
          if (d < best) best = d;
        }
      }
    }
    return Math.min(1, Math.sqrt(best));
  };
}
