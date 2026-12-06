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
