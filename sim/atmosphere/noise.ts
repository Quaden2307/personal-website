import * as THREE from "three/webgpu";
import { Fn, If, dot, float, floor, int, log2, min, max, mix, select, sqrt, step, texture3D, uint, vec2, vec3 } from "three/tsl";

type FloatNode = THREE.Node<"float">;
type UintNode = THREE.Node<"uint">;
type Vec2Node = THREE.Node<"vec2">;
type Vec3Node = THREE.Node<"vec3">;
type Vec4Node = THREE.Node<"vec4">;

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
 * For the 3D Worley noises, the 27 cells around a point's own, each as a choice along the three
 * axes: 0 for the point's own row, 1 for the neighbour on the side of the point's cell it lies
 * nearer to, 2 for the neighbour on the far side. First the eight with no far neighbour in them
 * (the point's own cell and the seven that share its nearest corner), then the other nineteen,
 * those with fewest far steps (then fewest near steps) first, which are the nearest.
 */
const OWN_SIDE: number[][] = [];
const FAR_SIDE: number[][] = [];
for (let x = 0; x < 3; x++)
  for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) (x < 2 && y < 2 && z < 2 ? OWN_SIDE : FAR_SIDE).push([x, y, z]);
const count = (cell: number[], choice: number) => cell.filter((c) => c === choice).length;
FAR_SIDE.sort((a, b) => count(a, 2) - count(b, 2) || count(a, 1) - count(b, 1));

/**
 * The 27 cells around a point, each with one random point anywhere inside it (as in MaterialX's
 * Worley noise with jitter 1), ready to be visited in any order by their choices along the axes
 * (see OWN_SIDE): `squared` works out the squared distance from the point to a cell's random
 * point, `gap` the squared distance from the point to the nearest edge of a cell off its own side
 * (no point in that cell can be nearer), and `nearestFar` the least such gap.
 *
 * A cell whose gap is no less than the distance a noise still needs to beat cannot change it, so
 * the noises pass such cells over without hashing them: the answer is the same as from all 27,
 * for far less work. Each of the nineteen cells off the point's own side lies past the far side of
 * its cell along at least one axis, at least half a cell away, which is often further than the
 * points among the first eight.
 */
function worleyCells3(p: Vec3Node, period?: number) {
  const cell = floor(p).toVar();
  const f = p.sub(cell).toVar();
  const axes = [
    [cell.x, f.x],
    [cell.y, f.y],
    [cell.z, f.z],
  ].map(([c, along]) => {
    // 1 where the point lies in the upper half of its cell, and toward which neighbour (+1 or -1).
    const upper = step(0.5, along).toVar();
    const side = upper.mul(2).sub(1).toVar();
    let bits: UintNode[];
    if (period) {
      // Cells numbered round a period, so that the noise repeats (see worley3Wrapped). The
      // period is a power of two that divides OFFSET, so a cell's number round it is the last
      // bits of its number with OFFSET added, and OFFSET added back is a constant after PCG's
      // first step.
      const number = cellBits(c).toVar();
      const sideways = uint(int(side)).toVar();
      const wrapped = (n: UintNode) => n.bitAnd(U(period - 1)).mul(U(PCG_MUL)).add(U(Math.imul(OFFSET, PCG_MUL) + PCG_ADD)).toVar();
      bits = [wrapped(number), wrapped(number.add(sideways)), wrapped(number.sub(sideways))];
    } else {
      const own = cellBits(c).mul(U(PCG_MUL)).add(U(PCG_ADD)).toVar();
      // What a step of `side` cells adds to the cell's number after PCG's first step (see STEP).
      const shift = uint(int(side)).mul(U(PCG_MUL)).toVar();
      bits = [own, own.add(shift).toVar(), own.sub(shift).toVar()];
    }
    const nearGap = along.sub(upper);
    const farGap = along.add(upper).sub(1);
    return {
      bits,
      offset: [null, side, side.negate()] as (FloatNode | null)[],
      // The squared gap from the point to the row of cells: its own (none), the near and the far.
      gap: [null, nearGap.mul(nearGap).toVar(), farGap.mul(farGap).toVar()] as (FloatNode | null)[],
    };
  });
  const squared = (choice: number[]): FloatNode => {
    const [x, y, z] = choice.map((c, i) => axes[i].bits[c]);
    // The rest of PCG3D (Jarzynski and Olano): three random 32-bit numbers from the cell's three.
    const a = x.add(y.mul(z)).toVar();
    const b = y.add(z.mul(a)).toVar();
    const c = z.add(a.mul(b)).toVar();
    const a2 = a.bitXor(a.shiftRight(U(16))).toVar();
    const b2 = b.bitXor(b.shiftRight(U(16))).toVar();
    const c2 = c.bitXor(c.shiftRight(U(16))).toVar();
    const a3 = a2.add(b2.mul(c2)).toVar();
    const b3 = b2.add(c2.mul(a3)).toVar();
    const c3 = c2.add(a3.mul(b3));
    const [ox, oy, oz] = choice.map((c, i) => axes[i].offset[c]);
    const along = (bits: UintNode, offset: FloatNode | null) => (offset ? unit(bits).add(offset) : unit(bits));
    const d = vec3(along(a3, ox), along(b3, oy), along(c3, oz)).sub(f);
    return dot(d, d);
  };
  const gap = (choice: number[]): FloatNode => {
    const gaps = choice.map((c, i) => axes[i].gap[c]).filter((g): g is FloatNode => g !== null);
    return gaps.slice(1).reduce<FloatNode>((sum, g) => sum.add(g), gaps[0]);
  };
  return { squared, gap, nearestFar: min(axes[0].gap[2]!, axes[1].gap[2]!, axes[2].gap[2]!) };
}

/**
 * 3D Worley noise: the distance to the nearest cell's point, 0 to about 1.2. A stand-in for
 * mx_worley_noise_float(p, 1), with the same cells and points as worley3At, which passes cells
 * over in the same way (see worleyCells3). The eight cells on the point's side of its cell are
 * always visited, and most pixels visit none of the other nineteen.
 */
const worley3Of = (period?: number) =>
  Fn(
    ([p]: [Vec3Node]) => {
      const cells = worleyCells3(p, period);
      const nearest = float(8).toVar();
      const visit = (choice: number[]) => {
        nearest.assign(min(nearest, cells.squared(choice)));
      };
      for (const choice of OWN_SIDE) visit(choice);
      If(cells.nearestFar.lessThan(nearest), () => {
        for (const choice of FAR_SIDE) If(cells.gap(choice).lessThan(nearest), () => visit(choice));
      });
      return sqrt(nearest);
    },
    { p: "vec3", return: "float" },
  );
export const worley3 = worley3Of();

/**
 * 3D Worley noise: the squared distances to the nearest and the second nearest cell's points. A
 * stand-in for mx_worley_noise_vec2(p, 1) on a 3D point. A cell is passed over where it cannot
 * hold a point nearer than the second nearest found so far (see worleyCells3).
 */
export const worley3Pair = Fn(
  ([p]: [Vec3Node]) => {
    const cells = worleyCells3(p);
    const first = float(8).toVar();
    const second = float(8).toVar();
    const visit = (choice: number[]) => {
      const squared = cells.squared(choice).toVar();
      second.assign(min(second, max(first, squared)));
      first.assign(min(first, squared));
    };
    for (const choice of OWN_SIDE) visit(choice);
    If(cells.nearestFar.lessThan(second), () => {
      for (const choice of FAR_SIDE) If(cells.gap(choice).lessThan(second), () => visit(choice));
    });
    return vec2(first, second);
  },
  { p: "vec3", return: "vec2" },
);

/**
 * 2D Worley noise: the squared distances to the nearest and the second nearest cell's points. A
 * stand-in for mx_worley_noise_vec2(p, 1) on a 2D point. As in 3D (see worleyCells3), the four
 * cells on the point's side of its cell are visited first, and each of the other five only where
 * it could hold a point nearer than the second nearest found so far: the same answer as from all
 * nine.
 */
export const worley2Pair = Fn(
  ([p]: [Vec2Node]) => {
    const cell = floor(p).toVar();
    const f = p.sub(cell).toVar();
    const axes = [
      [cell.x, f.x],
      [cell.y, f.y],
    ].map(([c, along]) => {
      const upper = step(0.5, along).toVar();
      const side = upper.mul(2).sub(1).toVar();
      const own = cellBits(c).mul(U(PCG_MUL)).add(U(PCG_ADD)).toVar();
      const shift = uint(int(side)).mul(U(PCG_MUL)).toVar();
      const nearGap = along.sub(upper);
      const farGap = along.add(upper).sub(1);
      return {
        bits: [own, own.add(shift).toVar(), own.sub(shift).toVar()] as UintNode[],
        offset: [null, side, side.negate()] as (FloatNode | null)[],
        gap: [null, nearGap.mul(nearGap).toVar(), farGap.mul(farGap).toVar()] as (FloatNode | null)[],
      };
    });
    const first = float(8).toVar();
    const second = float(8).toVar();
    const visit = (cx: number, cy: number) => {
      const x = axes[0].bits[cx];
      const y = axes[1].bits[cy];
      // The rest of PCG2D (Jarzynski and Olano): two random 32-bit numbers from the cell's two.
      const a = x.add(y.mul(U(PCG_MUL))).toVar();
      const b = y.add(a.mul(U(PCG_MUL))).toVar();
      const a2 = a.bitXor(a.shiftRight(U(16))).toVar();
      const b2 = b.bitXor(b.shiftRight(U(16))).toVar();
      const a3 = a2.add(b2.mul(U(PCG_MUL))).toVar();
      const b3 = b2.add(a3.mul(U(PCG_MUL))).toVar();
      const a4 = a3.bitXor(a3.shiftRight(U(16)));
      const b4 = b3.bitXor(b3.shiftRight(U(16)));
      const ox = axes[0].offset[cx];
      const oy = axes[1].offset[cy];
      const d = vec2(ox ? unit(a4).add(ox) : unit(a4), oy ? unit(b4).add(oy) : unit(b4)).sub(f);
      const squared = dot(d, d).toVar();
      second.assign(min(second, max(first, squared)));
      first.assign(min(first, squared));
    };
    for (const cx of [0, 1]) for (const cy of [0, 1]) visit(cx, cy);
    const farX = axes[0].gap[2]!;
    const farY = axes[1].gap[2]!;
    If(min(farX, farY).lessThan(second), () => {
      If(farX.lessThan(second), () => {
        visit(2, 0);
        visit(2, 1);
      });
      If(farY.lessThan(second), () => {
        visit(0, 2);
        visit(1, 2);
      });
      If(farX.add(farY).lessThan(second), () => visit(2, 2));
    });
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

/** A cell's number along an axis after PCG's first step, with cells numbered round WORLEY_PERIOD (see worley3Wrapped). */
const wrappedBits = (c: number): number => (Math.imul((((c % WORLEY_PERIOD) + WORLEY_PERIOD) % WORLEY_PERIOD) + OFFSET, PCG_MUL) + PCG_ADD) >>> 0;

/** worley3Wrapped at a point, on the CPU: the same cells and points. */
export function worley3WrappedAt(x: number, y: number, z: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const cz = Math.floor(z);
  const fx = x - cx;
  const fy = y - cy;
  const fz = z - cz;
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
    const [px, py, pz] = wrappedPoint(cx + dx, cy + dy, cz + dz);
    const ex = px + dx - fx;
    const ey = py + dy - fy;
    const ez = pz + dz - fz;
    const squared = ex * ex + ey * ey + ez * ez;
    if (squared < nearest) nearest = squared;
  }
  return Math.sqrt(nearest);
}

/** Where in its cell (0 to 1 along each axis) the point of a cell lies, with cells numbered round WORLEY_PERIOD: PCG3D, as worleyCells3 lays them out. */
function wrappedPoint(cx: number, cy: number, cz: number): [number, number, number] {
  const X = wrappedBits(cx);
  const Y = wrappedBits(cy);
  const Z = wrappedBits(cz);
  const a = (X + Math.imul(Y, Z)) >>> 0;
  const b = (Y + Math.imul(Z, a)) >>> 0;
  const c = (Z + Math.imul(a, b)) >>> 0;
  const a2 = (a ^ (a >>> 16)) >>> 0;
  const b2 = (b ^ (b >>> 16)) >>> 0;
  const c2 = (c ^ (c >>> 16)) >>> 0;
  const a3 = (a2 + Math.imul(b2, c2)) >>> 0;
  const b3 = (b2 + Math.imul(c2, a3)) >>> 0;
  const c3 = (c2 + Math.imul(a3, b3)) >>> 0;
  return [(a3 >>> 8) / 16777216, (b3 >>> 8) / 16777216, (c3 >>> 8) / 16777216];
}

/*
 * The same Perlin noise read from a texture. noise3 costs a couple of hundred operations a
 * call, and the rock's colour takes several at every pixel; one read of a small 3D texture
 * gives four such noises at once for a fraction of that. The texture has to repeat, so it
 * suits noise whose cells are large: VOLUME_PERIOD cells of the noise across before it
 * repeats, which for cells tens of metres across is hundreds of metres, more than any wall.
 */

/** Cells of the noise across the volume before it repeats. */
export const VOLUME_PERIOD = 16;
/**
 * Texels across a cell. The GPU blends between texels in straight lines where the noise
 * curves: at eight a cell the blend stays within about 3% of the noise worked out in full
 * (at four it is 12% off, which softens it).
 */
export const VOLUME_DETAIL = 8;
/** The straight-line blend also flattens the noise a little; this brings its spread back to noise3's. */
const VOLUME_GAIN = 1.027;

/** One of a volume's smaller copies (see volumeMips): its texels, and its size in texels along each axis. */
type VolumeLevel = { data: Uint8Array; width: number; height: number; depth: number };

/**
 * A noise volume's smaller copies, each half the size of the one before down to a single texel,
 * with the volume itself first, as three.js takes a texture's mipmaps. Each texel of a copy is
 * the mean of the eight it covers in the one before. Where a pixel spans many of the volume's
 * texels, reading a smaller copy (see volumeLevel) lets neighbouring pixels read neighbouring
 * texels rather than texels far apart, which a graphics chip's texture cache handles far better,
 * and gives the mean of the noise across the pixel rather than wherever its middle happens to
 * land. The volume repeats, and halving a power of two never needs a texel past its edge, so the
 * copies repeat too. `channels` is the number of bytes a texel.
 */
async function volumeMips(data: Uint8Array, size: number, channels: number): Promise<VolumeLevel[]> {
  const levels: VolumeLevel[] = [{ data, width: size, height: size, depth: size }];
  let started = performance.now();
  for (let from = data, n = size; n > 1; ) {
    const half = n / 2;
    const out = new Uint8Array(half * half * half * channels);
    const row = n * channels;
    const slice = n * row;
    for (let z = 0; z < half; z++) {
      if (performance.now() - started > 30) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        started = performance.now();
      }
      for (let y = 0; y < half; y++)
        for (let x = 0; x < half; x++) {
          const o = 2 * z * slice + 2 * y * row + 2 * x * channels;
          for (let c = 0; c < channels; c++) {
            const i = o + c;
            const sum =
              from[i] + from[i + channels] + from[i + row] + from[i + row + channels] +
              from[i + slice] + from[i + slice + channels] + from[i + slice + row] + from[i + slice + row + channels];
            out[((z * half + y) * half + x) * channels + c] = (sum + 4) >> 3;
          }
        }
    }
    levels.push({ data: out, width: half, height: half, depth: half });
    from = out;
    n = half;
  }
  return levels;
}

/** What uploadVolumeMips uses of three.js's two renderer backends (not in their typings). */
type MipBackend = {
  isWebGPUBackend?: boolean;
  device?: { queue: { writeTexture(destination: object, data: Uint8Array, layout: object, size: object): void } };
  gl?: WebGL2RenderingContext;
  state?: { bindTexture(type: number, texture: WebGLTexture): void; pixelStorei(name: number, value: number): void };
  get(object: object): { texture?: object; textureGPU?: WebGLTexture; glFormat?: number; glType?: number };
};

/**
 * Puts the smaller copies of a volume made by createNoise3Volume or createWorleyVolume on the
 * graphics chip. three.js (r187) makes room on the chip for all of a 3D texture's mipmaps but
 * copies only the first one in, on either of its backends, so this copies the others in as soon
 * as three has made the texture. Call it once for each volume, before it is first drawn.
 */
export function uploadVolumeMips(renderer: THREE.WebGPURenderer, volume: THREE.Data3DTexture): void {
  const levels = volume.mipmaps as unknown as VolumeLevel[];
  if (levels.length < 2) return;
  const bytes = volume.format === THREE.RedFormat ? 1 : 4;
  const before = volume.onUpdate;
  volume.onUpdate = (texture) => {
    before?.(texture);
    const backend = renderer.backend as unknown as MipBackend;
    const own = backend.get(texture);
    if (backend.isWebGPUBackend && backend.device && own.texture) {
      for (let level = 1; level < levels.length; level++) {
        const { data, width, height, depth } = levels[level];
        backend.device.queue.writeTexture({ texture: own.texture, mipLevel: level }, data, { bytesPerRow: width * bytes, rowsPerImage: height }, { width, height, depthOrArrayLayers: depth });
      }
    } else if (backend.gl && backend.state && own.textureGPU && own.glFormat !== undefined && own.glType !== undefined) {
      const gl = backend.gl;
      backend.state.bindTexture(gl.TEXTURE_3D, own.textureGPU);
      backend.state.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      for (let level = 1; level < levels.length; level++) {
        const { data, width, height, depth } = levels[level];
        gl.texSubImage3D(gl.TEXTURE_3D, level, 0, 0, 0, width, height, depth, own.glFormat, own.glType, data);
      }
    }
  };
}

/**
 * How many of a volume's texels a pixel may span before a smaller copy of it is read instead (see
 * volumeLevel), as a power of two: two, where the scenery's materials start reading the volume
 * rather than working the noise out in full.
 */
const MIP_KEEP = 1;

/**
 * Which of a volume's smaller copies to read (see volumeMips) for noise `cells` of its cells to a
 * metre where a pixel spans `footprint` metres: the volume itself (0) while a pixel spans up to
 * two of its texels, then a level further for each doubling. `detail` is the volume's texels a
 * cell (VOLUME_DETAIL, or WORLEY_DETAIL for the Worley volume).
 */
export const volumeLevel = (footprint: FloatNode, cells: number, detail = VOLUME_DETAIL): FloatNode =>
  max(log2(footprint.mul(cells * detail)).sub(MIP_KEEP), 0);

/**
 * Builds the texture volumeNoise reads: four channels, each its own Perlin noise like noise3
 * (the same twelve gradients, easing and scale), laid out with noise3's hash over corners
 * that wrap at VOLUME_PERIOD so that it tiles. 128 texels a side, 8 MB, and 1.2 MB more for its
 * smaller copies (see volumeMips); it takes a few hundred milliseconds while the world loads,
 * handing control back now and then so the page stays responsive.
 */
export async function createNoise3Volume(): Promise<THREE.Data3DTexture> {
  const period = VOLUME_PERIOD;
  const detail = VOLUME_DETAIL;
  const size = period * detail;
  // gradient() as a vector for each of its sixteen codes: the dot product with it is the same.
  const vectors = new Float32Array(16 * 3);
  for (let h = 0; h < 16; h++) {
    vectors[h * 3] = gradientAt(h, 1, 0, 0);
    vectors[h * 3 + 1] = gradientAt(h, 0, 1, 0);
    vectors[h * 3 + 2] = gradientAt(h, 0, 0, 1);
  }
  // Each channel's gradient code (four bits of the hash) at each corner of the lattice, which
  // wraps at the period so that the volume tiles.
  const codes = new Uint8Array(period * period * period * 4);
  for (let z = 0; z < period; z++)
    for (let y = 0; y < period; y++)
      for (let x = 0; x < period; x++)
        for (let channel = 0; channel < 4; channel++) {
          const key = (Math.imul(x + OFFSET, AXIS_X) ^ Math.imul(y + OFFSET, AXIS_Y) ^ Math.imul(z + OFFSET, AXIS_Z) ^ Math.imul(channel + 1, PCG_MUL)) >>> 0;
          codes[((z * period + y) * period + x) * 4 + channel] = finishBits(key) & 15;
        }
  // Where each texel's middle lies across its cell, and the easing there.
  const across = Float32Array.from({ length: detail }, (_, i) => (i + 0.5) / detail);
  const eased = across.map(fadeAt);
  const data = new Uint8Array(size * size * size * 4);
  // The current cell's eight corner gradients, x, y and z each.
  const g = new Float32Array(24);
  let started = performance.now();
  for (let cz = 0; cz < period; cz++) {
    for (let cy = 0; cy < period; cy++) {
      if (performance.now() - started > 30) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        started = performance.now();
      }
      for (let cx = 0; cx < period; cx++) {
        for (let channel = 0; channel < 4; channel++) {
          for (let c = 0; c < 8; c++) {
            const x = (cx + (c & 1)) % period;
            const y = (cy + ((c >> 1) & 1)) % period;
            const z = (cz + ((c >> 2) & 1)) % period;
            const h = codes[((z * period + y) * period + x) * 4 + channel] * 3;
            g[c * 3] = vectors[h];
            g[c * 3 + 1] = vectors[h + 1];
            g[c * 3 + 2] = vectors[h + 2];
          }
          for (let tz = 0; tz < detail; tz++) {
            const fz = across[tz];
            const w = eased[tz];
            for (let ty = 0; ty < detail; ty++) {
              const fy = across[ty];
              const v = eased[ty];
              let o = (((cz * detail + tz) * size + cy * detail + ty) * size + cx * detail) * 4 + channel;
              for (let tx = 0; tx < detail; tx++, o += 4) {
                const fx = across[tx];
                const u = eased[tx];
                const x1 = fx - 1;
                const y1 = fy - 1;
                const z1 = fz - 1;
                const n0 = g[0] * fx + g[1] * fy + g[2] * fz;
                const n1 = g[3] * x1 + g[4] * fy + g[5] * fz;
                const n2 = g[6] * fx + g[7] * y1 + g[8] * fz;
                const n3 = g[9] * x1 + g[10] * y1 + g[11] * fz;
                const n4 = g[12] * fx + g[13] * fy + g[14] * z1;
                const n5 = g[15] * x1 + g[16] * fy + g[17] * z1;
                const n6 = g[18] * fx + g[19] * y1 + g[20] * z1;
                const n7 = g[21] * x1 + g[22] * y1 + g[23] * z1;
                const near = lerp(lerp(n0, n1, u), lerp(n2, n3, u), v);
                const far = lerp(lerp(n4, n5, u), lerp(n6, n7, u), v);
                const value = lerp(near, far, w) * 0.982;
                data[o] = Math.max(0, Math.min(255, Math.round((value + 1) * 127.5)));
              }
            }
          }
        }
      }
    }
  }
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.mipmaps = (await volumeMips(data, size, 4)) as unknown as THREE.Texture["mipmaps"];
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Four independent noises like noise3 at a point (in cells of the noise, as noise3 takes it),
 * from a volume made by createNoise3Volume: about -1 to 1, with noise3's spread and look but
 * its features in other places, repeating every VOLUME_PERIOD cells. Read from the volume
 * itself unless `level` names one of its smaller copies (see volumeLevel): either way at a level
 * given rather than one the GPU works out from neighbouring pixels, so it can be read inside a
 * branch.
 */
export const volumeNoise = (volume: THREE.Data3DTexture, p: Vec3Node, level?: FloatNode): Vec4Node =>
  texture3D(volume, p.mul(1 / VOLUME_PERIOD))
    .level(level ?? float(0))
    .mul(2 * VOLUME_GAIN)
    .sub(VOLUME_GAIN) as unknown as Vec4Node;

/**
 * For each channel of the noise volume, its noise worked out in full at a point (in cells of the
 * noise, as volumeNoise takes it): the same corners, wrapped at VOLUME_PERIOD, and the same hash
 * and gradients as createNoise3Volume lays out, so it is the very noise the volume holds, without
 * the GPU's straight-line blend between texels. That blend has a crease at every texel's edge,
 * which a relief catches as a fine grid of facets once a texel spans more than a pixel or so;
 * worked out in full there is none. As dear as noise3, so only for where a texel is that large.
 */
const exactChannels = [0, 1, 2, 3].map((channel) =>
  Fn(
    ([p]: [Vec3Node]) => {
      const cell = floor(p).toVar();
      const f = p.sub(cell).toVar();
      // A corner's number along an axis, wrapped into the volume's period as its lattice is.
      const wrapped = (c: FloatNode): UintNode => cellBits(c.sub(floor(c.mul(1 / VOLUME_PERIOD)).mul(VOLUME_PERIOD)));
      const x0 = wrapped(cell.x).mul(U(AXIS_X)).toVar();
      const y0 = wrapped(cell.y).mul(U(AXIS_Y)).toVar();
      const z0 = wrapped(cell.z).mul(U(AXIS_Z)).toVar();
      const x1 = wrapped(cell.x.add(1)).mul(U(AXIS_X)).toVar();
      const y1 = wrapped(cell.y.add(1)).mul(U(AXIS_Y)).toVar();
      const z1 = wrapped(cell.z.add(1)).mul(U(AXIS_Z)).toVar();
      // Each channel's corners take their own hashes, as in createNoise3Volume.
      const own = U(Math.imul(channel + 1, PCG_MUL));
      const corner = (x: UintNode, y: UintNode, z: UintNode) => finish(x.bitXor(y).bitXor(z).bitXor(own)).toVar();
      const h = [corner(x0, y0, z0), corner(x1, y0, z0), corner(x0, y1, z0), corner(x1, y1, z0), corner(x0, y0, z1), corner(x1, y0, z1), corner(x0, y1, z1), corner(x1, y1, z1)];
      const n = h.map((bits, c) => gradient(bits, f.x.sub(c & 1), f.y.sub((c >> 1) & 1), f.z.sub((c >> 2) & 1)));
      return blend(n, f).mul(0.982);
    },
    { p: "vec3", return: "float" },
  ),
);

/** One channel (0 to 3: x, y, z, w) of volumeNoise at a point, worked out in full (see exactChannels). */
export const volumeNoiseExact = (p: Vec3Node, channel: 0 | 1 | 2 | 3): FloatNode => exactChannels[channel](p);

/**
 * volumeNoiseExact at a point, on the CPU: the noise the volume holds, worked out in full. The
 * GPU's read of the volume comes within about 3% of it (see VOLUME_DETAIL).
 */
export function volumeNoiseAt(x: number, y: number, z: number, channel: 0 | 1 | 2 | 3): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const cz = Math.floor(z);
  const fx = x - cx;
  const fy = y - cy;
  const fz = z - cz;
  // A corner's number along an axis, wrapped into the volume's period as its lattice is.
  const wrapped = (c: number) => (((c % VOLUME_PERIOD) + VOLUME_PERIOD) % VOLUME_PERIOD) + OFFSET;
  const x0 = Math.imul(wrapped(cx), AXIS_X);
  const y0 = Math.imul(wrapped(cy), AXIS_Y);
  const z0 = Math.imul(wrapped(cz), AXIS_Z);
  const x1 = Math.imul(wrapped(cx + 1), AXIS_X);
  const y1 = Math.imul(wrapped(cy + 1), AXIS_Y);
  const z1 = Math.imul(wrapped(cz + 1), AXIS_Z);
  const own = Math.imul(channel + 1, PCG_MUL);
  const corner = (a: number, b: number, c: number) => finishBits((a ^ b ^ c ^ own) >>> 0);
  const u = fadeAt(fx);
  const v = fadeAt(fy);
  const w = fadeAt(fz);
  const near = lerp(
    lerp(gradientAt(corner(x0, y0, z0), fx, fy, fz), gradientAt(corner(x1, y0, z0), fx - 1, fy, fz), u),
    lerp(gradientAt(corner(x0, y1, z0), fx, fy - 1, fz), gradientAt(corner(x1, y1, z0), fx - 1, fy - 1, fz), u),
    v,
  );
  const far = lerp(
    lerp(gradientAt(corner(x0, y0, z1), fx, fy, fz - 1), gradientAt(corner(x1, y0, z1), fx - 1, fy, fz - 1), u),
    lerp(gradientAt(corner(x0, y1, z1), fx, fy - 1, fz - 1), gradientAt(corner(x1, y1, z1), fx - 1, fy - 1, fz - 1), u),
    v,
  );
  return lerp(near, far, w) * 0.982;
}

/*
 * Worley noise read from a texture, as volumeNoise reads Perlin noise: the distance to the
 * nearest cell's point, laid out in cells that repeat every WORLEY_PERIOD cells along each axis.
 * The GPU blends between texels in straight lines, which rounds off the creases between cells by
 * a texel or so: fine where a texel is smaller than a pixel. Where it is larger, worley3Wrapped
 * works the same noise out in full.
 */

/** Cells of the Worley noise across the volume before it repeats: a power of two that divides OFFSET (see worleyCells3). */
export const WORLEY_PERIOD = 16;
/** Texels across a cell of the Worley volume. */
export const WORLEY_DETAIL = 8;
/** The volume holds the distance divided by this, which it does not reach, as a byte. */
const WORLEY_RANGE = 1.25;

/**
 * 3D Worley noise like worley3 (the same range and look), with its cells numbered round
 * WORLEY_PERIOD so that it repeats: the noise createWorleyVolume lays out, worked out in full.
 */
export const worley3Wrapped = worley3Of(WORLEY_PERIOD);

/**
 * Builds the texture worleyVolumeNoise reads: worley3Wrapped at the middle of each texel, 128
 * texels a side in one byte each, 2 MB, and 0.3 MB more for its smaller copies (see
 * volumeMips). Each cell's 27 neighbouring points are found once and every texel in the cell
 * measured against them; it takes a fraction of a second while the world loads, handing control
 * back now and then so the page stays responsive.
 */
export async function createWorleyVolume(): Promise<THREE.Data3DTexture> {
  const period = WORLEY_PERIOD;
  const detail = WORLEY_DETAIL;
  const size = period * detail;
  const points = new Float32Array(period * period * period * 3);
  for (let z = 0; z < period; z++)
    for (let y = 0; y < period; y++)
      for (let x = 0; x < period; x++) points.set(wrappedPoint(x, y, z), ((z * period + y) * period + x) * 3);
  const across = Float32Array.from({ length: detail }, (_, i) => (i + 0.5) / detail);
  const near = new Float32Array(27 * 3);
  const data = new Uint8Array(size * size * size);
  let started = performance.now();
  for (let cz = 0; cz < period; cz++) {
    for (let cy = 0; cy < period; cy++) {
      if (performance.now() - started > 30) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        started = performance.now();
      }
      for (let cx = 0; cx < period; cx++) {
        // The 27 points around this cell, from its own corner, in cells.
        let n = 0;
        for (let dz = -1; dz <= 1; dz++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++, n += 3) {
              const k = ((((cz + dz + period) % period) * period + ((cy + dy + period) % period)) * period + ((cx + dx + period) % period)) * 3;
              near[n] = points[k] + dx;
              near[n + 1] = points[k + 1] + dy;
              near[n + 2] = points[k + 2] + dz;
            }
        for (let tz = 0; tz < detail; tz++) {
          const fz = across[tz];
          for (let ty = 0; ty < detail; ty++) {
            const fy = across[ty];
            let o = (cz * detail + tz) * size * size + (cy * detail + ty) * size + cx * detail;
            for (let tx = 0; tx < detail; tx++, o++) {
              const fx = across[tx];
              let nearest = 8;
              for (let i = 0; i < 81; i += 3) {
                const ex = near[i] - fx;
                const ey = near[i + 1] - fy;
                const ez = near[i + 2] - fz;
                const squared = ex * ex + ey * ey + ez * ez;
                if (squared < nearest) nearest = squared;
              }
              data[o] = Math.min(255, Math.round((Math.sqrt(nearest) / WORLEY_RANGE) * 255));
            }
          }
        }
      }
    }
  }
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RedFormat;
  texture.type = THREE.UnsignedByteType;
  texture.mipmaps = (await volumeMips(data, size, 1)) as unknown as THREE.Texture["mipmaps"];
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/**
 * worley3Wrapped at a point (in cells of the noise, as worley3 takes it), read from a volume made
 * by createWorleyVolume, with the creases between cells rounded off by the GPU's blend between
 * texels. Read from the volume itself unless `level` names one of its smaller copies (see
 * volumeLevel, with WORLEY_DETAIL), at a level given so that it can be read inside a branch.
 */
export const worleyVolumeNoise = (volume: THREE.Data3DTexture, p: Vec3Node, level?: FloatNode): FloatNode =>
  (texture3D(volume, p.mul(1 / WORLEY_PERIOD)).level(level ?? float(0)) as unknown as Vec4Node).x.mul(WORLEY_RANGE);
