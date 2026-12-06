import * as THREE from "three/webgpu";
import { Fn, dot, float, floor, int, min, max, mix, select, sqrt, uint, vec2, vec3 } from "three/tsl";

type FloatNode = THREE.Node<"float">;
type UintNode = THREE.Node<"uint">;
type Vec2Node = THREE.Node<"vec2">;
type Vec3Node = THREE.Node<"vec3">;

/*
 * Cheap stand-ins for three's MaterialX noise (mx_noise_float, mx_noise_vec3,
 * mx_worley_noise_float and mx_worley_noise_vec2): the same Perlin and Worley noise, with the
 * same range and the same look, laid out by far cheaper hashes.
 *
 * MaterialX hashes with Bob Jenkins' lookup3, about 40 integer operations a call, eight calls
 * for a Perlin noise; three's 3D Worley runs it four times for each of its 27 cells, and does
 * that twice. The scenery's rock, ground and tree materials call these dozens of times a pixel,
 * which made hashing most of the cost of drawing them. These take a handful of operations a
 * hash, so the noise comes out the same in every way that shows, only with its features in
 * other places. Use them in place of MaterialX's anywhere in the simulator.
 */

/** Cells are counted from this far below zero, so that their numbers are never negative when they become unsigned integers. */
const OFFSET = 1048576;

/** Multipliers that spread each axis's cell number over all 32 bits before the three are combined. */
const AXIS_X = 0x8da6b343;
const AXIS_Y = 0xd8163841;
const AXIS_Z = 0xcb1ab31f;

/** PCG's multiplier and increment (as in PCG3D, Jarzynski and Olano, "Hash Functions for GPU Rendering", 2020). */
const PCG_MUL = 1664525;
const PCG_ADD = 1013904223;

const U = (value: number) => uint(value >>> 0);

/** Mixes every bit of a 32-bit value into every other (Wellons' "lowbias32"). */
function finish(key: UintNode): UintNode {
  const a = key.bitXor(key.shiftRight(U(16))).mul(U(0x7feb352d)).toVar();
  const b = a.bitXor(a.shiftRight(U(15))).mul(U(0x846ca68b)).toVar();
  return b.bitXor(b.shiftRight(U(16)));
}

/**
 * The top 24 bits of a hash as a number from 0 up to 1. They pass through a signed integer,
 * which holds them exactly: converting a signed integer to a float is one instruction on
 * every processor, an unsigned one is not on some (software rendering on x86 among them).
 */
const unit = (bits: UintNode): FloatNode => float(int(bits.shiftRight(U(8)))).mul(1 / 16777216);

/** A whole number held in a float (a cell's number, counted from OFFSET), as an unsigned integer, by way of a signed one for the same reason. */
const cellBits = (value: FloatNode): UintNode => uint(int(value.add(OFFSET)));

/** Smoothstep's quintic cousin, which Perlin noise eases across a cell with. */
const fade = (t: FloatNode): FloatNode => t.mul(t).mul(t).mul(t.mul(t.mul(6).sub(15)).add(10));

/**
 * One of two values by a condition, worked out without a branch. A plain select() becomes an
 * if-else in the shader, which costs more than both values when, as here, they are cheap.
 */
const pick = (condition: THREE.Node<"bool">, ifTrue: FloatNode, ifFalse: FloatNode): FloatNode =>
  // Held in a variable: three writes the choice as a bare `c ? a : b`, which an expression around it would split.
  float(select(condition, ifTrue, ifFalse).uniformFlow()).toVar();

/**
 * Perlin's gradient at a corner, picked by four bits of the corner's hash and dotted with the
 * offset to the point, exactly as MaterialX does (one of twelve edge directions of a cube).
 */
function gradient(hashBits: UintNode, x: FloatNode, y: FloatNode, z: FloatNode): FloatNode {
  const h = hashBits.bitAnd(U(15)).toVar();
  const u = pick(h.lessThan(U(8)), x, y);
  const v = pick(h.lessThan(U(4)), y, pick(h.equal(U(12)).or(h.equal(U(14))), x, z));
  return pick(h.bitAnd(U(1)).equal(U(0)), u, u.negate()).add(pick(h.bitAnd(U(2)).equal(U(0)), v, v.negate()));
}

/** The eight corner hashes of the cell around a point, and the point's place in the cell. */
function cornerHashes(p: Vec3Node) {
  const cell = floor(p).toVar();
  const f = p.sub(cell).toVar();
  const x0 = cellBits(cell.x).mul(U(AXIS_X)).toVar();
  const y0 = cellBits(cell.y).mul(U(AXIS_Y)).toVar();
  const z0 = cellBits(cell.z).mul(U(AXIS_Z)).toVar();
  const x1 = x0.add(U(AXIS_X)).toVar();
  const y1 = y0.add(U(AXIS_Y)).toVar();
  const z1 = z0.add(U(AXIS_Z)).toVar();
  const corner = (x: UintNode, y: UintNode, z: UintNode) => finish(x.bitXor(y).bitXor(z)).toVar();
  return {
    f,
    h: [corner(x0, y0, z0), corner(x1, y0, z0), corner(x0, y1, z0), corner(x1, y1, z0), corner(x0, y0, z1), corner(x1, y0, z1), corner(x0, y1, z1), corner(x1, y1, z1)],
  };
}

/** Blends the eight corners' values across the cell. */
function blend<T extends FloatNode | Vec3Node>(n: T[], f: Vec3Node): T {
  const u = fade(f.x).toVar();
  const v = fade(f.y).toVar();
  const w = fade(f.z).toVar();
  const lerp = (a: T, b: T, t: FloatNode) => mix(a as FloatNode, b as FloatNode, t);
  return mix(mix(lerp(n[0], n[1], u), lerp(n[2], n[3], u), v), mix(lerp(n[4], n[5], u), lerp(n[6], n[7], u), v), w) as T;
}

/** 3D Perlin noise, about -1 to 1: a stand-in for mx_noise_float with the same look. */
export const noise3 = Fn(
  ([p]: [Vec3Node]) => {
    const { f, h } = cornerHashes(p);
    const n = h.map((bits, corner) => {
      const dx = corner & 1;
      const dy = (corner >> 1) & 1;
      const dz = (corner >> 2) & 1;
      return gradient(bits, f.x.sub(dx), f.y.sub(dy), f.z.sub(dz));
    });
    // MaterialX's scale, which brings the noise's extremes close to -1 and 1.
    return blend(n, f).mul(0.982);
  },
  { p: "vec3", return: "float" },
);

/** Three independent 3D Perlin noises at once: a stand-in for mx_noise_vec3 with the same look. */
export const noise3v = Fn(
  ([p]: [Vec3Node]) => {
    const { f, h } = cornerHashes(p);
    const n = h.map((bits, corner) => {
      const x = f.x.sub(corner & 1);
      const y = f.y.sub((corner >> 1) & 1);
      const z = f.z.sub((corner >> 2) & 1);
      // As MaterialX does, each of the three takes its own byte of the corner's hash.
      return vec3(gradient(bits, x, y, z), gradient(bits.shiftRight(U(8)), x, y, z), gradient(bits.shiftRight(U(16)), x, y, z));
    });
    return blend(n, f).mul(0.982);
  },
  { p: "vec3", return: "vec3" },
);

/** For a cell offset of -1, 0 or 1 along an axis, what it adds to the cell's number after PCG's first step. */
const STEP = [(-PCG_MUL) >>> 0, 0, PCG_MUL];

/**
 * Visits the 27 cells around a point, each with one random point anywhere inside it, and hands
 * `visit` the squared distance from the point to each of them. As in MaterialX's Worley noise
 * with jitter 1.
 */
function eachCell3(p: Vec3Node, visit: (squared: FloatNode) => void): void {
  const cell = floor(p).toVar();
  const f = p.sub(cell).toVar();
  const x = cellBits(cell.x).mul(U(PCG_MUL)).add(U(PCG_ADD)).toVar();
  const y = cellBits(cell.y).mul(U(PCG_MUL)).add(U(PCG_ADD)).toVar();
  const z = cellBits(cell.z).mul(U(PCG_MUL)).add(U(PCG_ADD)).toVar();
  for (let dx = -1; dx <= 1; dx++) {
    const cx = dx === 0 ? x : x.add(U(STEP[dx + 1]));
    for (let dy = -1; dy <= 1; dy++) {
      const cy = dy === 0 ? y : y.add(U(STEP[dy + 1]));
      for (let dz = -1; dz <= 1; dz++) {
        const cz = dz === 0 ? z : z.add(U(STEP[dz + 1]));
        // The rest of PCG3D: three random 32-bit numbers from the cell's three.
        const a = cx.add(cy.mul(cz)).toVar();
        const b = cy.add(cz.mul(a)).toVar();
        const c = cz.add(a.mul(b)).toVar();
        const a2 = a.bitXor(a.shiftRight(U(16))).toVar();
        const b2 = b.bitXor(b.shiftRight(U(16))).toVar();
        const c2 = c.bitXor(c.shiftRight(U(16))).toVar();
        const a3 = a2.add(b2.mul(c2)).toVar();
        const b3 = b2.add(c2.mul(a3)).toVar();
        const c3 = c2.add(a3.mul(b3));
        const d = vec3(unit(a3).add(dx), unit(b3).add(dy), unit(c3).add(dz)).sub(f);
        visit(dot(d, d).toVar());
      }
    }
  }
}

/** 3D Worley noise: the distance to the nearest cell's point, 0 to about 1.2. A stand-in for mx_worley_noise_float(p, 1). */
export const worley3 = Fn(
  ([p]: [Vec3Node]) => {
    const nearest = float(8).toVar();
    eachCell3(p, (squared) => nearest.assign(min(nearest, squared)));
    return sqrt(nearest);
  },
  { p: "vec3", return: "float" },
);

/** 3D Worley noise: the squared distances to the nearest and the second nearest cell's points. A stand-in for mx_worley_noise_vec2(p, 1) on a 3D point. */
export const worley3Pair = Fn(
  ([p]: [Vec3Node]) => {
    const first = float(8).toVar();
    const second = float(8).toVar();
    eachCell3(p, (squared) => {
      second.assign(min(second, max(first, squared)));
      first.assign(min(first, squared));
    });
    return vec2(first, second);
  },
  { p: "vec3", return: "vec2" },
);

/** 2D Worley noise: the squared distances to the nearest and the second nearest cell's points. A stand-in for mx_worley_noise_vec2(p, 1) on a 2D point. */
export const worley2Pair = Fn(
  ([p]: [Vec2Node]) => {
    const cell = floor(p).toVar();
    const f = p.sub(cell).toVar();
    const x = cellBits(cell.x).mul(U(PCG_MUL)).add(U(PCG_ADD)).toVar();
    const y = cellBits(cell.y).mul(U(PCG_MUL)).add(U(PCG_ADD)).toVar();
    const first = float(8).toVar();
    const second = float(8).toVar();
    for (let dx = -1; dx <= 1; dx++) {
      const cx = dx === 0 ? x : x.add(U(STEP[dx + 1]));
      for (let dy = -1; dy <= 1; dy++) {
        const cy = dy === 0 ? y : y.add(U(STEP[dy + 1]));
        // The rest of PCG2D (Jarzynski and Olano): two random 32-bit numbers from the cell's two.
        const a = cx.add(cy.mul(U(PCG_MUL))).toVar();
        const b = cy.add(a.mul(U(PCG_MUL))).toVar();
        const a2 = a.bitXor(a.shiftRight(U(16))).toVar();
        const b2 = b.bitXor(b.shiftRight(U(16))).toVar();
        const a3 = a2.add(b2.mul(U(PCG_MUL))).toVar();
        const b3 = b2.add(a3.mul(U(PCG_MUL))).toVar();
        const a4 = a3.bitXor(a3.shiftRight(U(16)));
        const b4 = b3.bitXor(b3.shiftRight(U(16)));
        const d = vec2(unit(a4).add(dx), unit(b4).add(dy)).sub(f);
        const squared = dot(d, d).toVar();
        second.assign(min(second, max(first, squared)));
        first.assign(min(first, squared));
      }
    }
    return vec2(first, second);
  },
  { p: "vec2", return: "vec2" },
);

/*
 * The same noise worked out on the CPU, for values that belong to a whole object rather than
 * to each pixel or corner of it. A card of leaves, for one, takes one shade for all four of its
 * corners: worked out once when the card is made, that costs a fraction of a microsecond,
 * where the shader would work it out again at every corner, every frame. These give the
 * shader versions' values to within float rounding.
 */

/** finish() on the CPU. */
function finishBits(key: number): number {
  const a = Math.imul(key ^ (key >>> 16), 0x7feb352d) >>> 0;
  const b = Math.imul(a ^ (a >>> 15), 0x846ca68b) >>> 0;
  return (b ^ (b >>> 16)) >>> 0;
}

/** gradient() on the CPU. */
function gradientAt(bits: number, x: number, y: number, z: number): number {
  const h = bits & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

const fadeAt = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** noise3 at a point, on the CPU. */
export function noise3At(x: number, y: number, z: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const cz = Math.floor(z);
  const fx = x - cx;
  const fy = y - cy;
  const fz = z - cz;
  const x0 = Math.imul((cx + OFFSET) >>> 0, AXIS_X) >>> 0;
  const y0 = Math.imul((cy + OFFSET) >>> 0, AXIS_Y) >>> 0;
  const z0 = Math.imul((cz + OFFSET) >>> 0, AXIS_Z) >>> 0;
  const x1 = (x0 + AXIS_X) >>> 0;
  const y1 = (y0 + AXIS_Y) >>> 0;
  const z1 = (z0 + AXIS_Z) >>> 0;
  const u = fadeAt(fx);
  const v = fadeAt(fy);
  const w = fadeAt(fz);
  const near = lerp(
    lerp(gradientAt(finishBits(x0 ^ y0 ^ z0), fx, fy, fz), gradientAt(finishBits(x1 ^ y0 ^ z0), fx - 1, fy, fz), u),
    lerp(gradientAt(finishBits(x0 ^ y1 ^ z0), fx, fy - 1, fz), gradientAt(finishBits(x1 ^ y1 ^ z0), fx - 1, fy - 1, fz), u),
    v,
  );
  const far = lerp(
    lerp(gradientAt(finishBits(x0 ^ y0 ^ z1), fx, fy, fz - 1), gradientAt(finishBits(x1 ^ y0 ^ z1), fx - 1, fy, fz - 1), u),
    lerp(gradientAt(finishBits(x0 ^ y1 ^ z1), fx, fy - 1, fz - 1), gradientAt(finishBits(x1 ^ y1 ^ z1), fx - 1, fy - 1, fz - 1), u),
    v,
  );
  return lerp(near, far, w) * 0.982;
}

/** The 27 cells around a point's own as offsets, nearest kinds first: its own, then those across a face, an edge and a corner. */
const CELLS_NEAREST_FIRST = Int8Array.from(
  [0, 1, 2, 3].flatMap((steps) => {
    const cells: number[] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) === steps) cells.push(dx, dy, dz);
    return cells;
  }),
);

/**
 * worley3 at a point, on the CPU. A cell whose nearest edge is already further away than the
 * nearest point found cannot hold a nearer one, so it is passed over without hashing: the
 * same answer, in about three quarters of the time.
 */
export function worley3At(x: number, y: number, z: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const cz = Math.floor(z);
  const fx = x - cx;
  const fy = y - cy;
  const fz = z - cz;
  const bx = (Math.imul((cx + OFFSET) >>> 0, PCG_MUL) + PCG_ADD) >>> 0;
  const by = (Math.imul((cy + OFFSET) >>> 0, PCG_MUL) + PCG_ADD) >>> 0;
  const bz = (Math.imul((cz + OFFSET) >>> 0, PCG_MUL) + PCG_ADD) >>> 0;
  // The squared gap from the point to the cells below and above its own, along each axis.
  const lowX = fx * fx;
  const highX = (1 - fx) * (1 - fx);
  const lowY = fy * fy;
  const highY = (1 - fy) * (1 - fy);
  const lowZ = fz * fz;
  const highZ = (1 - fz) * (1 - fz);
  let nearest = 8;
  for (let i = 0; i < CELLS_NEAREST_FIRST.length; i += 3) {
    const dx = CELLS_NEAREST_FIRST[i];
    const dy = CELLS_NEAREST_FIRST[i + 1];
    const dz = CELLS_NEAREST_FIRST[i + 2];
    const gap = (dx < 0 ? lowX : dx > 0 ? highX : 0) + (dy < 0 ? lowY : dy > 0 ? highY : 0) + (dz < 0 ? lowZ : dz > 0 ? highZ : 0);
    if (gap >= nearest) continue;
    const X = (bx + STEP[dx + 1]) >>> 0;
    const Y = (by + STEP[dy + 1]) >>> 0;
    const Z = (bz + STEP[dz + 1]) >>> 0;
    const a = (X + Math.imul(Y, Z)) >>> 0;
    const b = (Y + Math.imul(Z, a)) >>> 0;
    const c = (Z + Math.imul(a, b)) >>> 0;
    const a2 = (a ^ (a >>> 16)) >>> 0;
    const b2 = (b ^ (b >>> 16)) >>> 0;
    const c2 = (c ^ (c >>> 16)) >>> 0;
    const a3 = (a2 + Math.imul(b2, c2)) >>> 0;
    const b3 = (b2 + Math.imul(c2, a3)) >>> 0;
    const c3 = (c2 + Math.imul(a3, b3)) >>> 0;
    const ex = (a3 >>> 8) / 16777216 + dx - fx;
    const ey = (b3 >>> 8) / 16777216 + dy - fy;
    const ez = (c3 >>> 8) / 16777216 + dz - fz;
    const squared = ex * ex + ey * ey + ez * ez;
    if (squared < nearest) nearest = squared;
  }
  return Math.sqrt(nearest);
}
