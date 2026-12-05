import * as THREE from "three/webgpu";

/**
 * A small tiling 3D texture of cloud-like noise, built once at start-up.
 * The mist reads it several times at different scales, which is far cheaper
 * than computing noise in the shader at every step of every ray.
 *
 * R: soft billows (low frequency), G: finer wisps (high frequency).
 */
export function createNoiseVolume(random: () => number, size = 64): THREE.Data3DTexture {
  const data = new Uint8Array(size * size * size * 2);

  // Tiling value noise: a lattice of random values that wraps at `period`.
  const lattice = (period: number) => {
    const values = new Float32Array(period * period * period);
    for (let i = 0; i < values.length; i++) values[i] = random();
    const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
    return (x: number, y: number, z: number) => {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const zi = Math.floor(z);
      const u = fade(x - xi);
      const v = fade(y - yi);
      const w = fade(z - zi);
      const at = (i: number, j: number, k: number) =>
        values[(((k % period) + period) % period) * period * period + (((j % period) + period) % period) * period + (((i % period) + period) % period)];
      const x00 = at(xi, yi, zi) + u * (at(xi + 1, yi, zi) - at(xi, yi, zi));
      const x10 = at(xi, yi + 1, zi) + u * (at(xi + 1, yi + 1, zi) - at(xi, yi + 1, zi));
      const x01 = at(xi, yi, zi + 1) + u * (at(xi + 1, yi, zi + 1) - at(xi, yi, zi + 1));
      const x11 = at(xi, yi + 1, zi + 1) + u * (at(xi + 1, yi + 1, zi + 1) - at(xi, yi + 1, zi + 1));
      const y0 = x00 + v * (x10 - x00);
      const y1 = x01 + v * (x11 - x01);
      return y0 + w * (y1 - y0);
    };
  };

  const octaves = [4, 8, 16, 32].map((period) => ({ period, sample: lattice(period) }));
  let o = 0;
  let lowMin = Infinity;
  let lowMax = -Infinity;
  let highMin = Infinity;
  let highMax = -Infinity;
  const low = new Float32Array(size * size * size);
  const high = new Float32Array(size * size * size);
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const s = (n: number) => octaves[n].sample((x / size) * octaves[n].period, (y / size) * octaves[n].period, (z / size) * octaves[n].period);
        const a = s(0) * 0.56 + s(1) * 0.28 + s(2) * 0.16;
        // Billowy: fold the finer octaves so they have rounded tops.
        const b = (1 - Math.abs(s(2) * 2 - 1)) * 0.6 + (1 - Math.abs(s(3) * 2 - 1)) * 0.4;
        low[o] = a;
        high[o] = b;
        lowMin = Math.min(lowMin, a);
        lowMax = Math.max(lowMax, a);
        highMin = Math.min(highMin, b);
        highMax = Math.max(highMax, b);
        o++;
      }
    }
  }
  for (let i = 0; i < low.length; i++) {
    data[i * 2] = Math.round(((low[i] - lowMin) / (lowMax - lowMin)) * 255);
    data[i * 2 + 1] = Math.round(((high[i] - highMin) / (highMax - highMin)) * 255);
  }

  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RGFormat;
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
