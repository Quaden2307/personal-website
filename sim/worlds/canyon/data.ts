/**
 * Reads the files the canyon and the volcano are baked into (tools/worldgen/canyon, whose pack.mjs writes them): a line of JSON that
 * says what is where, then lists of numbers, each kept as its change from what those before it make likely. Only arithmetic, so that
 * the checks read the same files the same way without a browser.
 */
export interface LevelData {
  points: number;
  corners: number;
  /** How many separate pieces it is in. */
  pieces: number;
  /** The lowest and highest the land stands in it, metres. */
  low: number;
  high: number;
  /** Where its lists of numbers start (see readLevel). */
  values: number;
  parents: number;
  sides: number;
  thirds: number;
  firsts: number;
}

/** A square of land: its middle, how wide it is, which ring of the land it lies in (0 the one flown over), metres to a step of its positions, and its levels of detail, finest first. */
export interface SquareData {
  x: number;
  z: number;
  size: number;
  zone: number;
  unit: number;
  levels: LevelData[];
  /** What grows and lies on it: how many of each kind (THINGS), in that order. */
  things?: { at: number; kinds: number[] };
}

/** What `things` holds, in order: junipers, sage, bushes by the water, boulders. */
export const THINGS = ["juniper", "sage", "bush", "boulder"] as const;

/** A square map of the land's height with its arches left out, `half` metres to each side of the world's middle. */
export interface HeightMap {
  half: number;
  count: number;
  heights: Float32Array;
}

export interface Scenery {
  /** The height the squares' positions are counted from, metres. */
  level: number;
  /** How many steps of 256 each step kept of the normals and the light stands for. */
  coarse: { normal: number; light: number };
  squares: SquareData[];
  /** The land flown over, and the whole of it, coarser. */
  maps: HeightMap[];
  /** The middle of the river, x and z, from the south to the north. */
  river: [number, number][];
  /** The volcano's lava: the lake, and the middles of its streams (x, z, height) with half the width of each. */
  lava?: { lake: { x: number; z: number; y: number; reach: number }; lines: { half: number; points: [number, number, number][] }[] };
  /** The volcano's basalt columns: how many, their radius, and where their list starts (see readColumns). */
  columns?: { count: number; radius: number; at: number };
  bytes: Uint8Array;
}

/** Splits a file into its line of JSON and the numbers after it. */
function split<T>(file: Uint8Array): { head: T; bytes: Uint8Array } {
  const end = file.indexOf(10);
  if (end < 0) throw new Error("The world's data does not begin as it should. Re-run tools/worldgen/canyon/build.mjs.");
  return { head: JSON.parse(new TextDecoder().decode(file.subarray(0, end))) as T, bytes: file.subarray(end + 1) };
}

/** 16-bit numbers, `width` to an item, each kept as its change from the same one of the item before. `stride` leaves room after each item. */
function changes(bytes: Uint8Array, at: number, items: number, width: number, stride = width): Int16Array {
  const out = new Int16Array(items * stride);
  const high = at + items * width;
  for (let w = 0; w < width; w++) {
    let last = 0;
    for (let i = 0, from = w * items; i < items; i++, from++) {
      const folded = bytes[at + from] | (bytes[high + from] << 8);
      last += (folded >> 1) ^ -(folded & 1);
      out[i * stride + w] = last;
    }
  }
  return out;
}

export function readScenery(file: Uint8Array): Scenery {
  const { head, bytes } = split<Omit<Scenery, "maps" | "bytes"> & { maps: { half: number; count: number; at: number }[] }>(file);
  return {
    ...head,
    bytes,
    maps: head.maps.map(({ half, count, at }) => ({ half, count, heights: Float32Array.from(changes(bytes, at, count * count, 1), (h) => h / 10) })),
  };
}

/** Numbers to a point: its place (3), its normal (2), its light (3). */
const WIDTH = 8;

/**
 * One level of a square as the graphics card takes it: positions in steps of the square's unit from its middle, normals,
 * and the light of its place (open sky, light off the walls, hollow or proud).
 *
 * The mesh is told triangle by triangle, each from a neighbour told before it and the edge they share: see `walk` in
 * tools/worldgen/canyon/pack.mjs.
 */
export function readLevel({ bytes, coarse }: Scenery, level: LevelData): { positions: Int16Array; normals: Int8Array; masks: Uint8Array; indices: Uint16Array } {
  const { points, corners } = level;
  const triangles = corners / 3;
  /** The `i`th of `count` 16-bit numbers at `at`, its sign unfolded. */
  const read = (at: number, count: number, i: number) => {
    const folded = bytes[at + i] | (bytes[at + count + i] << 8);
    return (folded >> 1) ^ -(folded & 1);
  };
  const values = new Int32Array(points * WIDTH);
  const indices = new Uint16Array(corners);
  let met = 0;
  let begun = 0;
  const change = (w: number) => read(level.values, points * WIDTH, w * points + met);
  for (let t = 0; t < triangles; t++) {
    const back = read(level.parents, triangles, t);
    if (back === 0) {
      // The first of a piece: its three corners one after another.
      for (let c = 0; c < 3; c++) {
        const from = read(level.firsts, level.pieces * 3, begun++);
        if (from === 0) {
          for (let w = 0; w < WIDTH; w++) values[met * WIDTH + w] = (met > 0 ? values[(met - 1) * WIDTH + w] : 0) + change(w);
          indices[t * 3 + c] = met++;
        } else indices[t * 3 + c] = met - from;
      }
      continue;
    }
    const parent = (t - back) * 3;
    const side = bytes[level.sides + t];
    const a = indices[parent + side];
    const b = indices[parent + ((side + 1) % 3)];
    const far = indices[parent + ((side + 2) % 3)];
    indices[t * 3] = b;
    indices[t * 3 + 1] = a;
    const from = read(level.thirds, triangles, t);
    if (from === 0) {
      for (let w = 0; w < WIDTH; w++) {
        const [va, vb] = [values[a * WIDTH + w], values[b * WIDTH + w]];
        values[met * WIDTH + w] = (w < 3 ? va + vb - values[far * WIDTH + w] : (va + vb) >> 1) + change(w);
      }
      indices[t * 3 + 2] = met++;
    } else indices[t * 3 + 2] = met - from;
  }

  const positions = new Int16Array(points * 4);
  const normals = new Int8Array(points * 4);
  const masks = new Uint8Array(points * 4);
  for (let i = 0; i < points; i++) {
    const v = i * WIDTH;
    for (let c = 0; c < 3; c++) {
      positions[i * 4 + c] = values[v + c];
      masks[i * 4 + c] = Math.min(255, values[v + 5 + c] * coarse.light);
    }
    let x = ((values[v + 3] * coarse.normal) / 255) * 2 - 1;
    let z = ((values[v + 4] * coarse.normal) / 255) * 2 - 1;
    const y = 1 - Math.abs(x) - Math.abs(z);
    if (y < 0) [x, z] = [(1 - Math.abs(z)) * (x >= 0 ? 1 : -1), (1 - Math.abs(x)) * (z >= 0 ? 1 : -1)];
    const length = Math.hypot(x, y, z);
    normals[i * 4] = Math.round((x / length) * 127);
    normals[i * 4 + 1] = Math.round((y / length) * 127);
    normals[i * 4 + 2] = Math.round((z / length) * 127);
  }
  return { positions, normals, masks, indices };
}

/** What grows and lies on a square, in the world: x, y, z and size (metres) of each, kind by kind. */
export function readThings({ bytes, level }: Scenery, square: SquareData): Float32Array {
  if (!square.things) return new Float32Array(0);
  const count = square.things.kinds.reduce((sum, n) => sum + n, 0);
  const packed = changes(bytes, square.things.at, count, 4);
  const out = new Float32Array(count * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = square.x + packed[i] * square.unit;
    out[i + 1] = level + packed[i + 1] * square.unit;
    out[i + 2] = square.z + packed[i + 2] * square.unit;
    out[i + 3] = packed[i + 3] / 100;
  }
  return out;
}

/** The volcano's basalt columns: x, z and top of each, metres. */
export function readColumns({ bytes, columns }: Scenery): Float32Array {
  return columns ? Float32Array.from(changes(bytes, columns.at, columns.count, 3), (v, i) => v / (i % 3 === 2 ? 20 : 10)) : new Float32Array(0);
}

/** A brick's kind, where eight of the stored ones are for it, one for each half of it along x, then y, then z, at half the step. */
const FINE = 65535;
/** From this up to it, where only some eighths are: this and a bit for each. The brick itself is stored first, for the others. */
const PARTS = 65024;

/** The distances to the rock, as tools/worldgen/canyon/distance.mjs lays them out. */
export interface DistanceData {
  step: number;
  cells: number;
  across: number;
  up: number;
  x: number;
  y: number;
  z: number;
  low: number;
  unit: number;
  /** For each brick: which of the stored ones it is, or below nought, all one distance: less that byte, less one; or from -`fine` down, kept finer: where its eight are in `parts`, less. */
  bricks: Int32Array;
  /** Eight for each brick kept finer: which of the stored ones is for that eighth of it, or, where that is the brick itself, less that, less one. */
  parts: Int32Array;
  fine: number;
  samples: Uint8Array;
}

export function readDistances(file: Uint8Array): DistanceData {
  const { head, bytes } = split<Omit<DistanceData, "bricks" | "parts" | "samples" | "fine"> & { bricks: number; kinds: number; samples: number }>(file);
  const count = head.across * head.across * head.up;
  const bricks = new Int32Array(count);
  const parts: number[] = [];
  let stored = 0;
  for (let b = 0; b < count; b++) {
    const kind = bytes[head.kinds + b * 2] | (bytes[head.kinds + b * 2 + 1] << 8);
    if (kind <= PARTS) {
      bricks[b] = kind === 0 ? stored++ : -kind;
      continue;
    }
    bricks[b] = -FINE - parts.length;
    const whole = kind === FINE ? 0 : stored++;
    for (let part = 0; part < 8; part++) parts.push((kind === FINE ? 255 : kind - PARTS) & (1 << part) ? stored++ : -whole - 1);
  }
  // Each sample was kept as its change from what the ones before it, along each side, make likely: added up again along each in turn.
  const side = head.cells + 1;
  const size = side ** 3;
  const samples = bytes.slice(head.samples, head.samples + stored * size);
  for (const [stride, skip] of [[1, side], [side, side * side], [side * side, size]]) {
    for (let i = stride; i < samples.length; i++) if (i % skip >= stride) samples[i] += samples[i - stride];
  }
  return { ...head, bricks, parts: Int32Array.from(parts), samples, fine: FINE };
}
