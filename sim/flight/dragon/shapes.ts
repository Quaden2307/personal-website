/**
 * Shapes the dragon is built from: lofted solids, tapered tubes along curves,
 * ellipsoids and cones, gathered into one mesh's worth of geometry with a
 * colour on every vertex. Built once, when the dragon is first shown.
 */
import * as THREE from "three/webgpu";

export type Vec = readonly [x: number, y: number, z: number];
export type Rgb = readonly [r: number, g: number, b: number];

/** A colour from a hex number written as on the web (sRGB), turned into the linear values the renderer works in. */
export function rgb(hex: number): Rgb {
  const colour = new THREE.Color(hex);
  return [colour.r, colour.g, colour.b];
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.min(1, Math.max(0, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec) => Math.hypot(a[0], a[1], a[2]);
const normalize = (a: Vec): Vec => scale(a, 1 / (length(a) || 1));

/**
 * A point on a smooth curve through `points` (centripetal Catmull-Rom), at `t`
 * from 0 (the first point) to 1 (the last).
 */
export function curvePoint(points: readonly Vec[], t: number): Vec {
  const last = points.length - 1;
  const scaled = Math.min(Math.max(t, 0), 1) * last;
  const i = Math.min(last - 1, Math.floor(scaled));
  const u = scaled - i;
  const p0 = points[Math.max(0, i - 1)];
  const p1 = points[i];
  const p2 = points[i + 1];
  const p3 = points[Math.min(last, i + 2)];
  const u2 = u * u;
  const u3 = u2 * u;
  const out: number[] = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    out[k] = 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3);
  }
  return out as unknown as Vec;
}

/** Collects vertices, colours and triangles, then makes one smooth-shaded geometry of them. */
export class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  vertex(p: Vec, colour: Rgb): number {
    this.positions.push(p[0], p[1], p[2]);
    this.colors.push(colour[0], colour[1], colour[2]);
    return this.positions.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  /** A four-cornered face, corners in order around it. */
  quad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  /** Mirrors everything added since `from` across the middle (x to -x), keeping the faces facing outward. */
  mirror(from: number, fromIndex: number): void {
    const count = this.vertexCount;
    for (let i = from; i < count; i++) {
      this.positions.push(-this.positions[i * 3], this.positions[i * 3 + 1], this.positions[i * 3 + 2]);
      this.colors.push(this.colors[i * 3], this.colors[i * 3 + 1], this.colors[i * 3 + 2]);
    }
    const shift = count - from;
    const end = this.indices.length;
    for (let i = fromIndex; i < end; i += 3) {
      this.indices.push(this.indices[i] + shift, this.indices[i + 2] + shift, this.indices[i + 1] + shift);
    }
  }

  get indexCount(): number {
    return this.indices.length;
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/**
 * Joins rings of points into a smooth solid. Every ring has the same number of
 * points, in the same order around. The ends are closed with a point in the
 * middle of the first and last ring unless told otherwise. Faces point away
 * from the inside, whichever way round the rings run.
 */
export function loft(
  builder: MeshBuilder,
  rings: readonly (readonly Vec[])[],
  colour: (ring: number, around: number, point: Vec) => Rgb,
  { closeStart = true, closeEnd = true }: { closeStart?: boolean; closeEnd?: boolean } = {},
): void {
  const sides = rings[0].length;
  const first = builder.vertexCount;
  rings.forEach((ring, r) => ring.forEach((point, a) => builder.vertex(point, colour(r, a, point))));
  // Which way round the rings run, judged from the first ring's turn and the way the second ring lies from it.
  const centreOf = (ring: readonly Vec[]) => scale(ring.reduce<Vec>((sum, p) => add(sum, p), [0, 0, 0]), 1 / ring.length);
  const c0 = centreOf(rings[0]);
  const advance = sub(centreOf(rings[1]), c0);
  const turn = cross(sub(rings[0][0], c0), sub(rings[0][1 % sides], c0));
  const flip = dot(turn, advance) < 0;
  const face = (a: number, b: number, c: number, d: number) => (flip ? builder.quad(a, d, c, b) : builder.quad(a, b, c, d));
  for (let r = 0; r < rings.length - 1; r++) {
    for (let a = 0; a < sides; a++) {
      const next = (a + 1) % sides;
      face(first + r * sides + a, first + r * sides + next, first + (r + 1) * sides + next, first + (r + 1) * sides + a);
    }
  }
  const cap = (ring: number, outward: boolean) => {
    const centre = builder.vertex(centreOf(rings[ring]), colour(ring, -1, centreOf(rings[ring])));
    for (let a = 0; a < sides; a++) {
      const i = first + ring * sides + a;
      const j = first + ring * sides + ((a + 1) % sides);
      if (outward !== flip) builder.triangle(centre, i, j);
      else builder.triangle(centre, j, i);
    }
  };
  if (closeStart) cap(0, false);
  if (closeEnd) cap(rings.length - 1, true);
}

/**
 * A ring of points around `centre`, across the direction `along`: an ellipse
 * `width` wide and `height` tall, the top and bottom halves possibly of
 * different heights, squared off a little by `squareness` (0 is an ellipse).
 * `upHint` says which way is up for the ring. The ring starts at the top.
 */
export function ellipseRing(
  centre: Vec,
  along: Vec,
  upHint: Vec,
  halfWidth: number,
  halfHeightTop: number,
  halfHeightBottom: number,
  sides: number,
  squareness = 0,
): Vec[] {
  const forward = normalize(along);
  const right = normalize(cross(forward, upHint));
  const up = normalize(cross(right, forward));
  const ring: Vec[] = [];
  const power = 2 / (2 + squareness * 2);
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const y = Math.sign(c) * Math.pow(Math.abs(c), power) * (c >= 0 ? halfHeightTop : halfHeightBottom);
    const x = Math.sign(s) * Math.pow(Math.abs(s), power) * halfWidth;
    ring.push(add(centre, add(scale(right, x), scale(up, y))));
  }
  return ring;
}

/**
 * A tube along a smooth curve through `points`, its radius given by
 * `radius(t)` for t from 0 at the first point to 1 at the last. It can be
 * flattened across (`flatten` below 1 squashes it along `side`), and it ends in
 * a point where the radius reaches zero.
 */
export function tube(
  builder: MeshBuilder,
  points: readonly Vec[],
  radius: (t: number) => number,
  colour: (t: number) => Rgb,
  { segments = 16, sides = 8, flatten = 1, side, closeStart = true }: { segments?: number; sides?: number; flatten?: number; side?: Vec; closeStart?: boolean } = {},
): void {
  const centres: Vec[] = [];
  for (let i = 0; i <= segments; i++) centres.push(curvePoint(points, i / segments));
  // Frames carried along the curve without twisting.
  const tangents = centres.map((_, i) => normalize(sub(centres[Math.min(segments, i + 1)], centres[Math.max(0, i - 1)])));
  let normal: Vec = side ? normalize(cross(tangents[0], side)) : normalize(cross(tangents[0], Math.abs(tangents[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const rings: Vec[][] = [];
  for (let i = 0; i <= segments; i++) {
    const t = tangents[i];
    normal = normalize(sub(normal, scale(t, dot(normal, t))));
    const binormal = cross(t, normal);
    const r = radius(i / segments);
    const ring: Vec[] = [];
    for (let a = 0; a < sides; a++) {
      const angle = (a / sides) * Math.PI * 2;
      // Flattened along the binormal, which starts out along `side`.
      ring.push(add(centres[i], add(scale(normal, Math.cos(angle) * r), scale(binormal, Math.sin(angle) * r * flatten))));
    }
    rings.push(ring);
  }
  loft(builder, rings, (ring) => colour(ring / segments), { closeStart, closeEnd: true });
}

/** An ellipsoid at `centre` with radii along its own axes, turned so that its z axis points along `forward`. */
export function ellipsoid(
  builder: MeshBuilder,
  centre: Vec,
  radii: Vec,
  colour: (point: Vec, latitude: number) => Rgb,
  { forward = [0, 0, -1] as Vec, up = [0, 1, 0] as Vec, rings = 10, sides = 14 }: { forward?: Vec; up?: Vec; rings?: number; sides?: number } = {},
): void {
  const z = normalize(scale(forward, -1));
  const x = normalize(cross(up, z));
  const y = cross(z, x);
  const layers: Vec[][] = [];
  for (let r = 1; r < rings; r++) {
    const latitude = (r / rings) * Math.PI;
    const ring: Vec[] = [];
    for (let a = 0; a < sides; a++) {
      const angle = (a / sides) * Math.PI * 2;
      const local: Vec = [Math.sin(latitude) * Math.cos(angle) * radii[0], Math.sin(latitude) * Math.sin(angle) * radii[1], -Math.cos(latitude) * radii[2]];
      ring.push(add(centre, add(add(scale(x, local[0]), scale(y, local[1])), scale(z, local[2]))));
    }
    layers.push(ring);
  }
  loft(builder, layers, (ring, _a, point) => colour(point, (ring + 1) / rings));
}

/** A cone from a round base to a point, for teeth and claws, bent a little toward `bend`. */
export function cone(builder: MeshBuilder, base: Vec, tip: Vec, radius: number, colour: (t: number) => Rgb, bend: Vec = [0, 0, 0], sides = 7): void {
  const middle = add(scale(add(base, tip), 0.5), bend);
  tube(builder, [base, middle, tip], (t) => radius * Math.pow(1 - t, 0.85), colour, { segments: 5, sides });
}
