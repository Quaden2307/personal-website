/**
 * The files the canyon is kept in: a line of JSON that says what is where, then the numbers, small ones wherever one can
 * be told roughly from those before it, low bytes apart from high, which gzip packs to about a third.
 * sim/worlds/canyon/data.ts undoes it.
 */
import { ALL, BYTE, GRID } from "./distance.mjs";
import { MAPS } from "./land.mjs";
import { clamp } from "../lib/noise.mjs";

/** Positions are whole steps of this many metres from the middle of their square and its height, the same for every square, so that neighbours meet. */
const UNIT = 1 / 16;
const LEVEL = 300;
/** Normals and light are kept to this many of their 256 steps. */
const COARSE = { normal: 3, light: 4 };

/** Collects lists of numbers and remembers where each one starts. */
function writer() {
  const parts = [];
  let length = 0;
  const push = (bytes) => {
    parts.push(bytes);
    const at = length;
    length += bytes.length;
    return at;
  };
  /** 16-bit numbers, `width` to an item, each as its change from the same one of the item before (signs folded in). */
  const changes = (values, width) => {
    const bytes = new Uint8Array(values.length * 2);
    const items = values.length / width;
    for (let w = 0; w < width; w++) {
      let last = 0;
      for (let i = 0; i < items; i++) {
        const delta = ((values[i * width + w] - last) << 16) >> 16;
        last = values[i * width + w];
        const folded = (delta << 1) ^ (delta >> 15);
        bytes[w * items + i] = folded & 255;
        bytes[values.length + w * items + i] = (folded >> 8) & 255;
      }
    }
    return push(bytes);
  };
  const finish = (head) => {
    const text = Buffer.from(`${JSON.stringify(head)}\n`);
    return Buffer.concat([text, ...parts.map((part) => Buffer.from(part.buffer, part.byteOffset, part.length))]);
  };
  return { push, changes, finish };
}

export const round = (v) => Math.round(v * 10) / 10;

/** `extra` adds what only one world has: it is handed the writer and gives what to say of it in the line of JSON. */
export function packScenery(seed, land, heights, extra) {
  const out = writer();
  const squares = [];
  for (const { square, zone, levels, things } of land) {
    // The far squares are wider than 16 bits of fine steps: theirs are coarser.
    const unit = zone === 2 ? UNIT * 4 : UNIT;
    const [cx, cz] = [square.x + square.size / 2, square.z + square.size / 2];
    const entry = { x: cx, z: cz, size: square.size, zone, unit, levels: [] };
    for (const mesh of levels) {
      const count = mesh.positions.length / 3;
      if (count > 65535) throw new Error(`Square ${square.x}, ${square.z} has ${count} points: more than 16 bits can number.`);
      let [low, high] = [Infinity, -Infinity];
      // What each point has: its place, its normal (octahedral: the sphere folded flat onto a square) and its light.
      const values = new Int32Array(count * WIDTH);
      for (let v = 0; v < count; v++) {
        const [x, y, z] = mesh.positions.subarray(v * 3, v * 3 + 3);
        low = Math.min(low, y);
        high = Math.max(high, y);
        let [nx, ny, nz] = mesh.normals.subarray(v * 3, v * 3 + 3);
        const sum = Math.abs(nx) + Math.abs(ny) + Math.abs(nz);
        [nx, ny, nz] = [nx / sum, ny / sum, nz / sum];
        const [u, w] = ny >= 0 ? [nx, nz] : [(1 - Math.abs(nz)) * (nx >= 0 ? 1 : -1), (1 - Math.abs(nx)) * (nz >= 0 ? 1 : -1)];
        const bytes = (value) => Math.round(((clamp(value, -1, 1) * 0.5 + 0.5) * 255) / COARSE.normal);
        values.set([Math.round((x - cx) / unit), Math.round((y - LEVEL) / unit), Math.round((z - cz) / unit), bytes(u), bytes(w), ...[0, 1, 2].map((m) => Math.round(mesh.masks[v * 4 + m] / COARSE.light))], v * WIDTH);
      }
      entry.levels.push({ points: count, corners: mesh.indices.length, low: round(low - 1), high: round(high + 1), ...walk(out, mesh.indices, values, count) });
    }
    if (things.length) {
      // By kind, and along the square, so that the numbers change slowly.
      const items = Array.from({ length: things.length / 5 }, (_, i) => things.slice(i * 5, i * 5 + 5)).sort((a, b) => a[4] - b[4] || Math.floor(a[2] / 25) - Math.floor(b[2] / 25) || a[0] - b[0]);
      const list = new Int32Array(items.length * 4);
      items.forEach(([x, y, z, size], i) => list.set([Math.round((x - cx) / unit), Math.round((y - LEVEL) / unit), Math.round((z - cz) / unit), Math.round(size * 100)], i * 4));
      entry.things = { at: out.changes(list, 4), kinds: [0, 1, 2, 3].map((kind) => items.filter((item) => item[4] === kind).length) };
    }
    if (entry.levels.length) squares.push(entry);
  }
  const maps = heights.map((list, m) => ({ ...MAPS[m], at: out.changes(Int32Array.from(list, (h) => Math.round(h * 10)), 1) }));
  return out.finish({ seed, level: LEVEL, coarse: COARSE, squares, maps, ...extra(out) });
}

/** Numbers to a point: its place (3), its normal (2), its light (3). */
const WIDTH = 8;

/**
 * Walks a mesh from triangle to neighbouring triangle, so that each but the first of a piece shares an edge with one
 * already told. A triangle is then told by which one that is and which of its edges, and by its third corner; and a
 * corner not met before lies about where a parallelogram on that edge would put it, with about the light of its ends.
 */
function walk(out, indices, values, count) {
  const triangles = indices.length / 3;
  const edges = new Map();
  for (let t = 0; t < triangles; t++) for (let e = 0; e < 3; e++) edges.set(indices[t * 3 + e] * count + indices[t * 3 + ((e + 1) % 3)], t);
  const done = new Uint8Array(triangles);
  const number = new Int32Array(count).fill(-1);
  const order = [];
  // For each triangle told: its corners by their new numbers, turned so that the shared edge comes first.
  const told = [];
  const parents = new Int32Array(triangles);
  const sides = new Uint8Array(triangles);
  const thirds = new Int32Array(triangles);
  const firsts = [];
  const changes = [];
  const meet = (v, guess) => {
    if (number[v] >= 0) return order.length - number[v];
    number[v] = order.length;
    order.push(v);
    for (let w = 0; w < WIDTH; w++) changes.push(values[v * WIDTH + w] - guess(w));
    return 0;
  };
  for (let start = 0; start < triangles; start++) {
    if (done[start]) continue;
    const stack = [[start, -1, 0]];
    while (stack.length) {
      const [t, parent, side] = stack.pop();
      if (done[t]) continue;
      done[t] = 1;
      const me = told.length;
      const c = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
      // A new piece, or a neighbour told too long ago for 16 bits to say how long: all three corners are told, each from the one before it.
      if (parent < 0 || me - parent > 32767) {
        for (const v of c) {
          const last = order.length ? order[order.length - 1] : -1;
          firsts.push(meet(v, (w) => (last < 0 ? 0 : values[last * WIDTH + w])));
        }
      } else {
        const [a, b, far] = [told[parent][side], told[parent][(side + 1) % 3], told[parent][(side + 2) % 3]];
        // The neighbour goes along the edge the other way.
        while (c[0] !== b) c.push(c.shift());
        parents[me] = me - parent;
        sides[me] = side;
        thirds[me] = meet(c[2], (w) => guess(values, a, b, far, w));
      }
      told.push(c);
      for (const e of [0, 1, 2]) {
        const other = edges.get(c[(e + 1) % 3] * count + c[e]);
        if (other !== undefined && !done[other]) stack.push([other, me, e]);
      }
    }
  }
  const planes = (list, stride) => {
    const bytes = new Uint8Array(list.length * 2);
    for (let w = 0, o = 0; w < stride; w++) for (let i = w; i < list.length; i += stride, o++) {
      if (list[i] !== (list[i] << 16) >> 16) throw new Error(`${list[i]} is more than 16 bits can say.`);
      const folded = ((list[i] << 1) ^ (list[i] >> 31)) & 0xffff;
      bytes[o] = folded & 255;
      bytes[list.length + o] = folded >> 8;
    }
    return out.push(bytes);
  };
  return { pieces: firsts.length / 3, values: planes(changes, WIDTH), parents: planes(parents, 1), sides: out.push(sides), thirds: planes(thirds, 1), firsts: planes(firsts, 1) };
}

/** What a corner across an edge from `far` is likely to have: its place from the parallelogram, the rest from the edge's ends. */
const guess = (values, a, b, far, w) => (w < 3 ? values[a * WIDTH + w] + values[b * WIDTH + w] - values[far * WIDTH + w] : (values[a * WIDTH + w] + values[b * WIDTH + w]) >> 1);

/** As FINE and PARTS in sim/worlds/canyon/data.ts. */
const FINE = 65535;
const PARTS = 65024;

export function packCollision(bricks) {
  const out = writer();
  const side = GRID.cells + 1;
  bricks.sort((a, b) => a[0] - b[0]);
  // For each brick: nought if it is stored, FINE if eight are for it, at half the step, PARTS and a bit for each eighth so kept if it is stored with those after it, else the one byte it is full of, plus one.
  const kinds = new Uint16Array(GRID.across * GRID.across * GRID.up).fill(256);
  const stored = [];
  for (const [key, bytes, parts] of bricks) {
    kinds[key] = parts === ALL ? FINE : parts ? PARTS + parts : bytes.length === 1 ? bytes[0] + 1 : 0;
    if (bytes.length > 1) for (let at = 0; at < bytes.length; at += side ** 3) stored.push(bytes.subarray(at, at + side ** 3));
  }
  const all = new Uint8Array(stored.length * side ** 3);
  stored.forEach((bytes, b) => {
    // Each sample as its change from what the three before it make likely.
    for (let k = 0, o = 0; k < side; k++)
      for (let j = 0; j < side; j++)
        for (let i = 0; i < side; i++, o++) {
          const get = (a, c, e) => (i - a < 0 || j - c < 0 || k - e < 0 ? 0 : bytes[o - a - c * side - e * side * side]);
          all[b * side ** 3 + o] = (bytes[o] - get(1, 0, 0) - get(0, 1, 0) - get(0, 0, 1) + get(1, 1, 0) + get(1, 0, 1) + get(0, 1, 1) - get(1, 1, 1)) & 255;
        }
  });
  return out.finish({ ...GRID, ...BYTE, bricks: stored.length, kinds: out.push(new Uint8Array(kinds.buffer)), samples: out.push(all) });
}
