/**
 * The plane: a small high-wing light aircraft, built in code.
 *
 * Every surface is lofted from real cross-sections: the body from rounded
 * squares that swell from the engine cowl to the cabin and taper to the tail,
 * the wing and tail from NACA aerofoils, the struts and wheel fairings from
 * streamlined ellipses. One material paints the whole airframe and draws its
 * details where they are on the body rather than in geometry: the windows, a
 * red and gold cheat line, the anti-glare panel in front of the windscreen,
 * the door, the flaps, the seams between skin panels with their rows of
 * rivets, the fuel caps, and panels a shade apart in tone and gloss as real
 * paint weathers. So the details stay sharp however close the camera comes.
 *
 * The ailerons, elevators and rudder are parts of their own, each with a round
 * nose turning in a cut-out behind the fixed surface, and they move with the
 * way the plane is turning (see `update`).
 *
 * The paint is glossy (a clear coat over a white base). The windows are glass
 * that reflects the sky sim/flight/lighting.ts gives them, with the cabin and
 * its pilot behind, drawn by sim/flight/cabin.ts.
 *
 * The nose points toward -Z, +Y is up and +X is the right wing.
 */
import * as THREE from "three/webgpu";
import type { Footprint } from "./contact";
import {
  abs,
  attribute,
  color,
  dot,
  float,
  fract,
  fwidth,
  hash,
  max,
  min,
  mix,
  normalLocal,
  positionLocal,
  pow,
  round,
  smoothstep,
  step,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { cabinView } from "./cabin";
import { TurnRate } from "./turn-rate";
import type { VehicleMesh } from "./vehicle-mesh";

type Ring = [x: number, y: number, z: number][];

/** What each piece of the airframe is, for the paint: read in the shader from the `part` attribute. */
const PART = { body: 0, wing: 1, tailplane: 2, fin: 3, strut: 4, gear: 5 } as const;

// ----- Building surfaces -------------------------------------------------------------

/** Collects lofted surfaces into one geometry, with the part and a surface coordinate for each vertex. */
class Builder {
  readonly positions: number[] = [];
  readonly surface: number[] = [];
  readonly parts: number[] = [];
  readonly indices: number[] = [];

  private add(x: number, y: number, z: number, u: number, v: number, part: number): number {
    this.positions.push(x, y, z);
    this.surface.push(u, v);
    this.parts.push(part);
    return this.positions.length / 3 - 1;
  }

  /**
   * A skin through closed rings of the same number of points, in order. `surface(ring, point)`
   * gives each vertex its surface coordinate. The skin faces outward when each ring turns
   * anticlockwise as seen from beyond the last ring looking back at the first; `flip` turns
   * it the other way for rings that run clockwise.
   */
  loft(
    rings: readonly Ring[],
    part: number,
    surface: (ring: number, point: number) => [number, number],
    capStart = false,
    capEnd = false,
    flip = false,
  ): void {
    const count = rings[0].length;
    const first = this.positions.length / 3;
    rings.forEach((ring, r) => ring.forEach(([x, y, z], k) => this.add(x, y, z, ...surface(r, k), part)));
    for (let r = 0; r < rings.length - 1; r++) {
      for (let k = 0; k < count; k++) {
        const a = first + r * count + k;
        const b = first + r * count + ((k + 1) % count);
        const c = first + (r + 1) * count + ((k + 1) % count);
        const d = first + (r + 1) * count + k;
        if (flip) this.indices.push(a, c, b, a, d, c);
        else this.indices.push(a, b, c, a, c, d);
      }
    }
    if (capStart) this.cap(rings[0], part, surface(0, 0), !flip);
    if (capEnd) this.cap(rings[rings.length - 1], part, surface(rings.length - 1, 0), flip);
  }

  /** Closes a ring with a fan of its own vertices, so the cap shades flat against the skin. */
  private cap(ring: Ring, part: number, [u, v]: [number, number], start: boolean): void {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const [x, y, z] of ring) {
      cx += x;
      cy += y;
      cz += z;
    }
    const centre = this.add(cx / ring.length, cy / ring.length, cz / ring.length, u, v, part);
    const first = this.positions.length / 3;
    for (const [x, y, z] of ring) this.add(x, y, z, u, v, part);
    for (let k = 0; k < ring.length; k++) {
      const a = first + k;
      const b = first + ((k + 1) % ring.length);
      if (start) this.indices.push(centre, b, a);
      else this.indices.push(centre, a, b);
    }
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.surface, 2));
    geometry.setAttribute("part", new THREE.Float32BufferAttribute(this.parts, 1));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/**
 * A NACA four-digit aerofoil as a closed loop of points [along the chord 0 to 1, up], from the
 * trailing edge over the top to the leading edge and back underneath. Points crowd toward the
 * nose, where the curve is tightest.
 */
function aerofoil(code: string, count: number): [number, number][] {
  const camber = Number(code[0]) / 100;
  const at = Number(code[1]) / 10;
  const thickness = Number(code.slice(2)) / 100;
  const upper: [number, number][] = [];
  const lower: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const x = (1 - Math.cos((Math.PI * i) / (count - 1))) / 2;
    // Half-thickness, with the trailing edge closed.
    const t = 5 * thickness * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    let line = 0;
    let slope = 0;
    if (camber > 0) {
      if (x < at) {
        line = (camber / (at * at)) * (2 * at * x - x * x);
        slope = ((2 * camber) / (at * at)) * (at - x);
      } else {
        line = (camber / ((1 - at) ** 2)) * (1 - 2 * at + 2 * at * x - x * x);
        slope = ((2 * camber) / ((1 - at) ** 2)) * (at - x);
      }
    }
    const angle = Math.atan(slope);
    upper.push([x - t * Math.sin(angle), line + t * Math.cos(angle)]);
    lower.push([x + t * Math.sin(angle), line - t * Math.cos(angle)]);
  }
  // Trailing edge, over the top to the nose, then back underneath (the nose and the tail once each).
  return [...upper.reverse(), ...lower.slice(1, -1)];
}

/** A rounded square (a superellipse) across the body at one place along it. */
function bodyRing(z: number, halfWidth: number, top: number, bottom: number, squareness: number, count: number): Ring {
  const middle = (top + bottom) / 2;
  const halfHeight = (top - bottom) / 2;
  const power = 2 / squareness;
  const ring: Ring = [];
  for (let k = 0; k < count; k++) {
    const angle = (2 * Math.PI * k) / count;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    ring.push([halfWidth * Math.sign(c) * Math.abs(c) ** power, middle + halfHeight * Math.sign(s) * Math.abs(s) ** power, z]);
  }
  return ring;
}

/** A smooth curve through (position, value) pairs: cubic Hermite, each slope taken from the neighbouring points. */
function smoothThrough(points: readonly (readonly [number, number])[], at: number): number {
  if (at <= points[0][0]) return points[0][1];
  const last = points[points.length - 1];
  if (at >= last[0]) return last[1];
  let i = 0;
  while (points[i + 1][0] < at) i++;
  const [x0, y0] = points[i];
  const [x1, y1] = points[i + 1];
  const slope = (j: number) => {
    const a = points[Math.max(0, j - 1)];
    const b = points[Math.min(points.length - 1, j + 1)];
    return (b[1] - a[1]) / (b[0] - a[0]);
  };
  const h = x1 - x0;
  const t = (at - x0) / h;
  const m0 = slope(i) * h;
  const m1 = slope(i + 1) * h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * m1;
}

// The body, as [distance back from the nose (z), value] for each measure of its cross-section.
const BODY_FRONT = -3.06;
const BODY_BACK = 4.32;
const HALF_WIDTH: [number, number][] = [
  [-3.06, 0.37],
  [-2.85, 0.5],
  [-2.45, 0.58],
  [-2.05, 0.62],
  [-1.5, 0.66],
  [-0.5, 0.68],
  [0.6, 0.66],
  [1.4, 0.54],
  [2.3, 0.39],
  [3.2, 0.24],
  [3.95, 0.12],
  [4.32, 0.05],
];
const TOP: [number, number][] = [
  [-3.06, 0.31],
  [-2.85, 0.44],
  [-2.45, 0.54],
  [-2.05, 0.6],
  [-1.6, 0.85],
  [-1.2, 1.05],
  [-0.5, 1.09],
  [0.55, 1.07],
  [1.4, 0.84],
  [2.3, 0.6],
  [3.2, 0.46],
  [3.95, 0.38],
  [4.32, 0.33],
];
const BOTTOM: [number, number][] = [
  [-3.06, -0.36],
  [-2.85, -0.5],
  [-2.45, -0.58],
  [-2.05, -0.6],
  [-1.0, -0.62],
  [0.4, -0.59],
  [1.4, -0.45],
  [2.3, -0.26],
  [3.2, -0.05],
  [3.95, 0.11],
  [4.32, 0.2],
];
const SQUARENESS: [number, number][] = [
  [-3.06, 2.0],
  [-2.45, 2.6],
  [-2.05, 2.9],
  [-1.2, 3.4],
  [0.6, 3.3],
  [2.3, 2.7],
  [4.32, 2.2],
];

/** The wing's leading edge and chord at a distance out from the middle (m). */
function wingPlan(out: number): { leading: number; chord: number } {
  const constant = 2.55;
  if (out <= constant) return { leading: -1.2, chord: 1.55 };
  const share = (out - constant) / (5.15 - constant);
  return { leading: -1.2 + 0.4 * share, chord: 1.55 - 0.42 * share };
}
const WING_SPAN = 5.3;
const WING_ROOT_Y = 1.1;
const DIHEDRAL = Math.tan((1.7 * Math.PI) / 180);

/** A section through a wing or tail: points [along the chord 0 to 1, up], in order round the loop. */
type Section = [number, number][];

/** Where the moving surfaces are: across the span (m, from the middle) and the hinge as a share of the chord. */
const AILERON = { inner: 2.97, outer: 4.63, hinge: 0.74 };
const ELEVATOR = { inner: 0.14, outer: 1.68, hinge: 0.62 };
const RUDDER = { bottom: 0.62, top: 1.8, hinge: 0.58 };
/** The fixed part stops this far (share of the chord) ahead of the hinge, room for the surface's round nose. */
const HINGE_GAP = 0.035;
/** Gap at each end of a moving surface, so it swings clear of the fixed part beside it (m). */
const SURFACE_INSET = 0.02;
const TAIL_SPAN = 1.78;
const FIN_STATIONS = [
  { y: 0.34, leading: 2.15, chord: 2.15, thick: 0.6 },
  { y: 0.62, leading: 2.82, chord: 1.46, thick: 1 },
  { y: 1.2, leading: 3.18, chord: 1.1, thick: 1 },
  { y: 1.8, leading: 3.55, chord: 0.78, thick: 1 },
  { y: 1.86, leading: 3.62, chord: 0.66, thick: 0.6 },
];

interface WingStation {
  out: number;
  chordScale: number;
  thicknessScale: number;
}

/** A moving surface: its own geometry about its hinge, which hinge it is, and where the hinge sits on the airframe. */
interface ControlSurface {
  geometry: THREE.BufferGeometry;
  kind: "aileronLeft" | "aileronRight" | "elevator" | "rudder";
  /** The hinge's first end, on the airframe. */
  origin: THREE.Vector3;
  /** Turns the surface's own frame, whose x runs along the hinge, into the airframe's. */
  frame: THREE.Quaternion;
}

/** The aerofoil's upper and lower surfaces, each running from the nose back to the trailing edge. */
function surfacesOf(section: Section): { upper: Section; lower: Section } {
  let nose = 0;
  for (let k = 1; k < section.length; k++) if (section[k][0] < section[nose][0]) nose = k;
  return { upper: section.slice(0, nose + 1).reverse(), lower: [section[nose], ...section.slice(nose + 1), section[0]] };
}

/** The height of a surface (nose to tail) at a place along the chord. */
function heightAt(surface: Section, along: number): number {
  for (let k = 1; k < surface.length; k++) {
    const [x0, y0] = surface[k - 1];
    const [x1, y1] = surface[k];
    if (along >= x0 && along <= x1) return y0 + ((y1 - y0) * (along - x0)) / Math.max(1e-9, x1 - x0);
  }
  return surface[surface.length - 1][1];
}

/** Halfway between top and bottom at a place along the chord: where a hinge goes. */
function hingeHeight(section: Section, along: number): number {
  const { upper, lower } = surfacesOf(section);
  return (heightAt(upper, along) + heightAt(lower, along)) / 2;
}

/**
 * The part of an aerofoil ahead of `cut`, closed by a flat face across the cut. The corners are doubled, so the
 * flat face and the skin each keep their own shading at the edge between them.
 */
function foreOf(section: Section, cut: number): Section {
  const { upper, lower } = surfacesOf(section);
  const top = heightAt(upper, cut);
  const bottom = heightAt(lower, cut);
  const out: Section = [[cut, top]];
  for (const point of [...upper].reverse()) if (point[0] < cut) out.push(point);
  for (const point of lower.slice(1)) if (point[0] < cut) out.push(point);
  out.push([cut, bottom]);
  for (let i = 0; i <= 3; i++) out.push([cut, bottom + ((top - bottom) * i) / 3]);
  return out;
}

/** The part of an aerofoil behind `cut`, with a round nose about the hinge: a control surface's section. */
function aftOf(section: Section, cut: number): Section {
  const { upper, lower } = surfacesOf(section);
  const top = heightAt(upper, cut);
  const bottom = heightAt(lower, cut);
  const middle = (top + bottom) / 2;
  const radius = (top - bottom) / 2;
  const out: Section = [];
  for (const point of [...upper].reverse()) if (point[0] > cut) out.push(point);
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const angle = Math.PI / 2 + (Math.PI * i) / steps;
    out.push([cut + Math.cos(angle) * radius, middle + Math.sin(angle) * radius]);
  }
  for (const point of lower) if (point[0] > cut && point[0] < 1 - 1e-6) out.push(point);
  return out;
}

/**
 * Splits stations (sorted along the span) into runs that meet at each break, adding a station at a break
 * where there is none. `at` makes a station for a break.
 */
function splitRuns<T extends number | { out: number }>(stations: readonly T[], breaks: readonly number[], at: (where: number) => T): T[][] {
  const where = (station: T) => (typeof station === "number" ? station : station.out);
  const runs: T[][] = [];
  let current: T[] = [];
  let next = 0;
  for (const station of stations) {
    while (next < breaks.length && where(station) > breaks[next] + 1e-6) {
      const edge = at(breaks[next]);
      current.push(edge);
      runs.push(current);
      current = [edge];
      next++;
    }
    if (next < breaks.length && Math.abs(where(station) - breaks[next]) <= 1e-6) {
      current.push(station);
      runs.push(current);
      current = [station];
      next++;
      continue;
    }
    current.push(station);
  }
  runs.push(current);
  return runs;
}

/** A point on the wing: a place along the chord and a height in chords, at one station across the span. */
function wingPoint(station: WingStation, along: number, up: number): [number, number, number] {
  const side = Math.abs(station.out);
  const plan = wingPlan(Math.min(side, 5.15));
  const chord = plan.chord * station.chordScale;
  // A rounded tip: the chord shrinks about its middle.
  const leading = plan.leading + (plan.chord - chord) * 0.5;
  const twist = ((1.5 - (3 * Math.min(side, WING_SPAN)) / WING_SPAN) * Math.PI) / 180;
  const height = WING_ROOT_Y + side * DIHEDRAL;
  const pivot = leading + 0.25 * chord;
  const z = leading + along * chord;
  const y = up * chord * station.thicknessScale;
  // Twist about the quarter chord: positive lifts the leading edge.
  const dz = z - pivot;
  return [station.out, height + y * Math.cos(twist) + dz * Math.sin(twist), pivot + dz * Math.cos(twist) - y * Math.sin(twist)];
}

function tailPoint(out: number, along: number, up: number): [number, number, number] {
  const side = Math.abs(out) / TAIL_SPAN;
  const tipScale = side > 0.95 ? 0.55 + 0.45 * (1 - (side - 0.95) / 0.05) : 1;
  const chord = (1.02 - 0.38 * side) * tipScale;
  const leading = 3.08 + 0.32 * side + (1.02 - 0.38 * side - chord) * 0.5;
  return [out, 0.36 + up * chord * (side > 0.97 ? 0.5 : 1), leading + along * chord];
}

/** A point on the fin at a height: the stations' leading edge, chord and thickness, straight between them. */
function finPoint(y: number, along: number, up: number): [number, number, number] {
  let k = 1;
  while (k < FIN_STATIONS.length - 1 && FIN_STATIONS[k].y < y) k++;
  const a = FIN_STATIONS[k - 1];
  const b = FIN_STATIONS[k];
  const t = Math.min(1, Math.max(0, (y - a.y) / (b.y - a.y)));
  const leading = a.leading + (b.leading - a.leading) * t;
  const chord = a.chord + (b.chord - a.chord) * t;
  const thick = a.thick + (b.thick - a.thick) * t;
  return [up * chord * thick, y, leading + along * chord];
}

/** Lofts a moving surface and draws it about its hinge, from `from` to `to`, which becomes its own x axis. */
function hinged(
  rings: Ring[],
  part: number,
  surface: (ring: number, point: number) => [number, number],
  flip: boolean,
  from: THREE.Vector3,
  to: THREE.Vector3,
): Omit<ControlSurface, "kind"> {
  const builder = new Builder();
  builder.loft(rings, part, surface, true, true, flip);
  const geometry = builder.geometry();
  const x = to.clone().sub(from).normalize();
  // Any square frame with x along the hinge will do: y as near to up (or, for the rudder, to the right) as it can be.
  const helper = Math.abs(x.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const y = helper.clone().addScaledVector(x, -helper.dot(x)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  const basis = new THREE.Matrix4().makeBasis(x, y, z).setPosition(from);
  geometry.applyMatrix4(basis.clone().invert());
  geometry.computeBoundingSphere();
  return { geometry, origin: from.clone(), frame: new THREE.Quaternion().setFromRotationMatrix(basis) };
}

function buildAirframe(): { airframe: THREE.BufferGeometry; surfaces: ControlSurface[] } {
  const builder = new Builder();

  // Body: rounded squares from the cowl to the tail.
  const around = 64;
  const stations = 96;
  const bodyRings: Ring[] = [];
  for (let i = 0; i < stations; i++) {
    // Closer together at the nose, where the shape changes fastest.
    const share = i / (stations - 1);
    const z = BODY_FRONT + (BODY_BACK - BODY_FRONT) * (share * 0.75 + 0.25 * share * share);
    bodyRings.push(
      bodyRing(z, smoothThrough(HALF_WIDTH, z), smoothThrough(TOP, z), smoothThrough(BOTTOM, z), smoothThrough(SQUARENESS, z), around),
    );
  }
  builder.loft(bodyRings, PART.body, (r, k) => [k / around, r / (stations - 1)], true, true);

  const surfaces: ControlSurface[] = [];

  // Wing: from tip to tip across the cabin roof, with a little dihedral and washout. Where the ailerons are,
  // the wing stops short of its trailing edge and the aileron, a part of its own, hangs on a hinge behind.
  const wingSection = aerofoil("2412", 22);
  const wingFore = foreOf(wingSection, AILERON.hinge - HINGE_GAP);
  const wingAft = aftOf(wingSection, AILERON.hinge);
  const wingHinge = hingeHeight(wingSection, AILERON.hinge);
  const tipRounding = [
    [5.2, 0.9, 0.75],
    [5.26, 0.74, 0.42],
    [5.3, 0.5, 0.12],
  ];
  const wingStations: WingStation[] = [];
  for (const [out, chordScale, thicknessScale] of [...tipRounding].reverse()) wingStations.push({ out: -out, chordScale, thicknessScale });
  for (let i = 0; i <= 28; i++) {
    const out = -WING_SPAN + (2 * WING_SPAN * i) / 28;
    if (Math.abs(out) < 5.15 + 1e-6) wingStations.push({ out, chordScale: 1, thicknessScale: 1 });
  }
  for (const [out, chordScale, thicknessScale] of tipRounding) wingStations.push({ out, chordScale, thicknessScale });
  const wingBreaks = [-AILERON.outer, -AILERON.inner, AILERON.inner, AILERON.outer];
  const wingRuns = splitRuns(wingStations, wingBreaks, (out) => ({ out, chordScale: 1, thicknessScale: 1 }));
  const wingRing = (section: Section) => (station: WingStation) => section.map(([along, up]) => wingPoint(station, along, up));
  // Seen from the right tip, the aerofoil runs clockwise (trailing edge, top, nose, underneath), so the skin is flipped.
  wingRuns.forEach((run, index) => {
    const cut = index === 1 || index === 3;
    const section = cut ? wingFore : wingSection;
    builder.loft(run.map(wingRing(section)), PART.wing, (r, k) => [section[k][0], run[r].out / WING_SPAN], !cut, !cut, true);
  });
  for (const side of [-1, 1]) {
    // Inboard to outboard on the right, outboard to inboard on the left, so the hinge runs toward +x on both.
    const ends = [AILERON.inner + SURFACE_INSET, AILERON.outer - SURFACE_INSET].map((out) => side * out).sort((a, b) => a - b);
    const run = [ends[0], ...wingStations.map((station) => station.out).filter((out) => out > ends[0] && out < ends[1]), ends[1]].map(
      (out): WingStation => ({ out, chordScale: 1, thicknessScale: 1 }),
    );
    const from = new THREE.Vector3(...wingPoint(run[0], AILERON.hinge, wingHinge));
    const to = new THREE.Vector3(...wingPoint(run[run.length - 1], AILERON.hinge, wingHinge));
    const rings = run.map(wingRing(wingAft));
    surfaces.push({ ...hinged(rings, PART.wing, (r, k) => [wingAft[k][0], run[r].out / WING_SPAN], true, from, to), kind: side < 0 ? "aileronLeft" : "aileronRight" });
  }

  // Tailplane, set into the tail cone, with an elevator on each side.
  const tailSection = aerofoil("0010", 16);
  const tailFore = foreOf(tailSection, ELEVATOR.hinge - HINGE_GAP);
  const tailAft = aftOf(tailSection, ELEVATOR.hinge);
  const tailHinge = hingeHeight(tailSection, ELEVATOR.hinge);
  const tailStations = [-1.78, -1.74, -1.6, -1.2, -0.6, 0, 0.6, 1.2, 1.6, 1.74, 1.78];
  const tailRuns = splitRuns(tailStations, [-ELEVATOR.outer, -ELEVATOR.inner, ELEVATOR.inner, ELEVATOR.outer], (out) => out);
  const tailRing = (section: Section) => (out: number) => section.map(([along, up]) => tailPoint(out, along, up));
  tailRuns.forEach((run, index) => {
    const cut = index === 1 || index === 3;
    const section = cut ? tailFore : tailSection;
    builder.loft(run.map(tailRing(section)), PART.tailplane, (r, k) => [section[k][0], run[r] / TAIL_SPAN], !cut, !cut, true);
  });
  for (const side of [-1, 1]) {
    const ends = [ELEVATOR.inner + SURFACE_INSET, ELEVATOR.outer - SURFACE_INSET].map((out) => side * out).sort((a, b) => a - b);
    const run = [ends[0], ...tailStations.filter((out) => out > ends[0] && out < ends[1]), ends[1]];
    const from = new THREE.Vector3(...tailPoint(run[0], ELEVATOR.hinge, tailHinge));
    const to = new THREE.Vector3(...tailPoint(run[run.length - 1], ELEVATOR.hinge, tailHinge));
    surfaces.push({ ...hinged(run.map(tailRing(tailAft)), PART.tailplane, (r, k) => [tailAft[k][0], run[r] / TAIL_SPAN], true, from, to), kind: "elevator" });
  }

  // Fin: a long low fillet running into a swept fin, with the rudder hinged behind its upper part.
  const finSection = aerofoil("0009", 16);
  const finFore = foreOf(finSection, RUDDER.hinge - HINGE_GAP);
  const finAft = aftOf(finSection, RUDDER.hinge);
  const finHeights = [...FIN_STATIONS.map((station) => station.y)];
  const finRuns = splitRuns(finHeights, [RUDDER.bottom, RUDDER.top], (y) => y);
  const finRing = (section: Section) => (y: number) => section.map(([along, up]) => finPoint(y, along, up));
  const finV = (y: number) => (y - FIN_STATIONS[0].y) / (FIN_STATIONS[FIN_STATIONS.length - 1].y - FIN_STATIONS[0].y);
  finRuns.forEach((run, index) => {
    const cut = index === 1;
    const section = cut ? finFore : finSection;
    // The fillet's foot is buried in the body: no cap there.
    builder.loft(run.map(finRing(section)), PART.fin, (r, k) => [section[k][0], finV(run[r])], index === 2, index !== 1);
  });
  {
    const bottom = RUDDER.bottom + SURFACE_INSET;
    const top = RUDDER.top - SURFACE_INSET;
    const run = [bottom, ...finHeights.filter((y) => y > bottom && y < top), top];
    const from = new THREE.Vector3(...finPoint(bottom, RUDDER.hinge, 0));
    const to = new THREE.Vector3(...finPoint(top, RUDDER.hinge, 0));
    surfaces.push({ ...hinged(run.map(finRing(finAft)), PART.fin, (r, k) => [finAft[k][0], finV(run[r])], false, from, to), kind: "rudder" });
  }

  // Struts: streamlined, from low on the body to under the wing.
  for (const side of [-1, 1]) {
    const from = new THREE.Vector3(side * 0.6, -0.32, -0.62);
    const to = new THREE.Vector3(side * 2.62, WING_ROOT_Y + 2.62 * DIHEDRAL - 0.06, -0.72);
    builder.loft(streamlined(from, to, 0.055, 0.12, 14), PART.strut, (r) => [0.5, r], true, true, true);
  }

  // Main gear: sprung legs of flat steel, wheels in teardrop fairings.
  for (const side of [-1, 1]) {
    const hip = new THREE.Vector3(side * 0.42, -0.56, -0.38);
    const axle = new THREE.Vector3(side * 1.2, -1.22, -0.36);
    builder.loft(streamlined(hip, axle, 0.04, 0.1, 10), PART.gear, (r) => [0.5, r], true, true, true);
    builder.loft(fairing(axle.x, axle.y, axle.z, 1.06, 0.125, 0.19, 0.27), PART.gear, (r) => [0.5, r], true, true);
  }
  // Nose gear: a strut into a smaller fairing.
  builder.loft(streamlined(new THREE.Vector3(0, -0.5, -2.52), new THREE.Vector3(0, -1.2, -2.62), 0.05, 0.06, 10), PART.gear, (r) => [0.5, r], true, true, true);
  builder.loft(fairing(0, -1.25, -2.62, 0.84, 0.1, 0.15, 0.21), PART.gear, (r) => [0.5, r], true, true);

  return { airframe: builder.geometry(), surfaces };
}

/** An elliptical tube between two points, its long axis along the direction of flight. */
function streamlined(from: THREE.Vector3, to: THREE.Vector3, halfThick: number, halfLong: number, count: number): Ring[] {
  const axis = to.clone().sub(from).normalize();
  const forward = new THREE.Vector3(0, 0, -1);
  const across = forward.clone().cross(axis).normalize();
  const along = axis.clone().cross(across).normalize();
  const rings: Ring[] = [];
  for (const share of [0, 0.08, 0.92, 1]) {
    const centre = from.clone().lerp(to, share);
    const ring: Ring = [];
    for (let k = 0; k < count; k++) {
      const angle = (2 * Math.PI * k) / count;
      // The leading side round, the trailing side drawn out a little.
      const stretch = Math.cos(angle) < 0 ? 1.25 : 0.85;
      const point = centre
        .clone()
        .addScaledVector(across, Math.sin(angle) * halfThick)
        .addScaledVector(along, Math.cos(angle) * halfLong * stretch);
      ring.push([point.x, point.y, point.z]);
    }
    rings.push(ring);
  }
  return rings;
}

/** A teardrop wheel fairing around an axle, round at the front and drawn out to a point behind. */
function fairing(x: number, y: number, z: number, length: number, halfWidth: number, down: number, up: number): Ring[] {
  const rings: Ring[] = [];
  const steps = 18;
  // The fairing is fullest a third of the way back and the axle a little behind that.
  const fullest = 0.32;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const fullness =
      t < fullest ? Math.sqrt(Math.max(0, 1 - ((fullest - t) / fullest) ** 2)) : 1 - ((t - fullest) / (1 - fullest)) ** 1.6;
    const size = Math.max(0.01, fullness);
    const ring: Ring = [];
    const count = 18;
    for (let k = 0; k < count; k++) {
      const angle = (2 * Math.PI * k) / count;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      // The tail rises a little, as a fairing's does to clear the ground.
      const lift = 0.06 * Math.max(0, t - fullest);
      ring.push([x + c * halfWidth * size, y + 0.04 + lift + (s > 0 ? up : down) * s * size, z - length * 0.42 + length * t]);
    }
    rings.push(ring);
  }
  return rings;
}

// ----- Paint ------------------------------------------------------------------------

type FloatNode = THREE.Node<"float">;

/**
 * A rounded rectangle's signed distance in the body's side view (z along, y up): negative inside.
 * centre and half-size in metres, corner radius r.
 */
function roundedBox(z: FloatNode, y: FloatNode, cz: number, cy: number, hz: number, hy: number, r: number) {
  const q = vec2(abs(z.sub(cz)).sub(hz - r), abs(y.sub(cy)).sub(hy - r));
  return max(q, vec2(0, 0)).length().add(min(max(q.x, q.y), 0)).sub(r);
}

/** Ribs along the wing are this far apart (m): each has a row of rivets across the chord. */
const RIB_SPACING = 0.43;
/** Rivet heads along a row are this far apart, and this wide across (m). */
const RIVET_SPACING = 0.045;
const RIVET_RADIUS = 0.0045;
/** Where the fuselage's skin panels meet round its circumference, as distance back (z, m). */
const FRAME_SEAMS = [1.32, 2.2, 3.05, 3.8];

function createAirframeMaterial(): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.32, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 });
  const p = positionLocal;
  const part = attribute("part", "float");
  const surface = uv();
  const isPart = (id: number) => float(1).sub(smoothstep(0.25, 0.5, abs(part.sub(id))));
  const body = isPart(PART.body);
  const wing = isPart(PART.wing);
  const tailplane = isPart(PART.tailplane);
  const fin = isPart(PART.fin);

  // An edge as wide as a pixel, so lines stay crisp near and fade cleanly far.
  // (smoothstep is always called with its lower edge first: WGSL leaves the reverse undefined.)
  const edge = (distance: FloatNode): FloatNode => {
    const width = fwidth(distance).max(0.0005);
    return smoothstep(width.negate(), width, distance).oneMinus();
  };
  const line = (distance: FloatNode, halfWidth: number): FloatNode => {
    const width = fwidth(distance).max(0.0005);
    // Thinner than a pixel far away: fade rather than flicker.
    const fade = smoothstep(0.006, 0.02, width).oneMinus();
    return smoothstep(float(halfWidth), width.add(halfWidth), abs(distance)).oneMinus().mul(fade);
  };
  /**
   * A row of rivet heads: `across` is the distance from the row's line and `along` the distance along it, both in
   * metres. Close up each head is a dot; once the heads are only a few pixels apart they blur into a faint line,
   * and that fades as the line gets thinner than a pixel, so the rows never flicker.
   */
  const rivets = (across: FloatNode, along: FloatNode): FloatNode => {
    const pixel = max(fwidth(along), fwidth(across)).max(0.00002);
    const cell = fract(along.div(RIVET_SPACING)).sub(0.5).mul(RIVET_SPACING);
    const head = vec2(across, cell).length().sub(RIVET_RADIUS);
    const resolved = smoothstep(RIVET_SPACING * 0.1, RIVET_SPACING * 0.25, pixel).oneMinus();
    const heads = smoothstep(pixel.negate(), pixel, head).oneMinus().mul(resolved);
    const blur = smoothstep(float(RIVET_RADIUS), pixel.add(RIVET_RADIUS), abs(across)).oneMinus().mul(resolved.oneMinus()).mul(0.4);
    return heads.add(blur).mul(smoothstep(0.006, 0.02, pixel).oneMinus());
  };

  const white = color(0xeceae4);
  const red = color(0x8e1414);
  const gold = color(0xc79a3a);
  const dark = color(0x16181b);

  // Windows: the windscreen, two side windows each side, and a small rear quarter window.
  const z = p.z;
  const y = p.y;
  const side = smoothstep(0.25, 0.4, abs(p.x));
  const screen = roundedBox(z, y, -1.6, 0.98, 0.42, 0.33, 0.08).max(abs(p.x).sub(0.58));
  const door = roundedBox(z, y, -0.66, 0.7, 0.45, 0.27, 0.07);
  const rear = roundedBox(z, y, 0.27, 0.7, 0.32, 0.25, 0.07);
  const quarter = roundedBox(z, y, 0.98, 0.62, 0.18, 0.15, 0.08);
  const sideGlass = edge(min(min(door, rear), quarter)).mul(side);
  const glass = max(edge(screen), sideGlass).mul(body);

  // Cheat line: red with a gold pinstripe above, running back from the cowl and rising toward the tail.
  const rise = max(z.sub(0.4), 0).mul(0.075);
  const stripeMiddle = rise.add(-0.06);
  // On the flanks only, by which way the skin faces, so the line runs on to the tail cone where the body is narrow.
  const flank = smoothstep(0.3, 0.55, abs(normalLocal.x));
  const stripe = edge(abs(y.sub(stripeMiddle)).sub(float(0.085).sub(max(z.sub(2.6), 0).mul(0.02)))).mul(body).mul(flank);
  const pin = line(y.sub(stripeMiddle.add(0.13)), 0.012).mul(body).mul(flank);

  // Anti-glare panel on top of the cowl, in front of the windscreen.
  const glare = edge(roundedBox(z, abs(p.x), -2.5, 0, 0.5, 0.3, 0.12)).mul(smoothstep(0.3, 0.45, y)).mul(body);

  // Red tips on the wing, tailplane and fin.
  const span = abs(surface.y);
  const tips = max(max(edge(float(0.9).sub(span)).mul(wing), edge(float(0.86).sub(span)).mul(tailplane)), edge(float(0.72).sub(surface.y)).mul(fin));

  // Seams and moving surfaces: drawn as fine dark lines.
  const chord = surface.x;
  // The ailerons, elevators and rudder are parts of their own with real gaps; these lines darken the edges of the
  // cut-outs they swing in, so the gaps read from a distance.
  const aileronCut = AILERON.hinge - HINGE_GAP;
  const aileronInner = AILERON.inner / WING_SPAN;
  const aileronOuter = AILERON.outer / WING_SPAN;
  const aileron = max(
    line(chord.sub(aileronCut), 0.004).mul(edge(abs(span.sub((aileronInner + aileronOuter) / 2)).sub((aileronOuter - aileronInner) / 2))),
    line(span.sub(aileronInner), 0.004).mul(edge(float(aileronCut).sub(chord))).max(line(span.sub(aileronOuter), 0.004).mul(edge(float(aileronCut).sub(chord)))),
  ).mul(wing);
  const flap = max(
    line(chord.sub(0.72), 0.004).mul(edge(abs(span.sub(0.305)).sub(0.225))),
    line(span.sub(0.08), 0.004).mul(edge(float(0.72).sub(chord))).max(line(span.sub(0.53), 0.004).mul(edge(float(0.72).sub(chord)))),
  ).mul(wing);
  const elevator = line(chord.sub(ELEVATOR.hinge - HINGE_GAP), 0.004).mul(tailplane);
  const rudder = line(chord.sub(RUDDER.hinge - HINGE_GAP), 0.004).mul(fin).mul(smoothstep(0.17, 0.2, surface.y));
  const doorLine = line(roundedBox(z, y, -0.66, 0.44, 0.52, 0.62, 0.09), 0.004).mul(body).mul(side);
  const cowlSeam = max(line(z.add(2.05), 0.004), line(y.sub(0.04), 0.003).mul(edge(z.add(2.05)))).mul(body);
  const seams = max(max(max(aileron, flap), max(elevator, rudder)), max(doorLine, cowlSeam));

  // ----- Skin: lap joints, rivets, fuel caps, and panels a shade apart ------------------------------------------
  // On the wing, in metres: out from the middle, and along the chord, which is constant to 2.55 m out and then
  // tapers to the tip (see wingPlan).
  const out = span.mul(WING_SPAN);
  const wingChord = mix(float(1.55), float(1.13), out.sub(2.55).div(5.15 - 2.55).clamp(0, 1));
  const alongChord = chord.mul(wingChord);
  const inWing = smoothstep(0.7, 0.75, out).mul(smoothstep(5.0, 5.05, out).oneMinus());
  // Rows along the front and rear spars, and across the chord at every rib.
  const sparRows = max(rivets(chord.sub(0.25).mul(wingChord), out), rivets(chord.sub(0.69).mul(wingChord), out));
  const ribRows = rivets(out.sub(round(out.div(RIB_SPACING)).mul(RIB_SPACING)), alongChord).mul(step(0.12, chord));
  // The leading edge's skin wraps round to just behind the nose, and the skins join across the span at two ribs.
  const wingJoints = max(line(chord.sub(0.12).mul(wingChord), 0.0025), max(line(out.sub(1.72), 0.0025), line(out.sub(4.3), 0.0025)).mul(step(0.12, chord)));
  const wingRivets = max(sparRows, ribRows).mul(inWing).mul(wing);
  const wingSeams = wingJoints.mul(inWing).mul(wing);
  // The tail's skins: a row along the spar and two across, on the tailplane and the fin.
  const tailRows = max(
    max(rivets(chord.sub(0.3).mul(0.9), span.mul(TAIL_SPAN)), rivets(abs(span.mul(TAIL_SPAN).sub(0.85)).sub(0.42), chord.mul(0.9))).mul(tailplane),
    max(rivets(chord.sub(0.3).mul(1.2), surface.y.mul(1.5)), rivets(surface.y.sub(0.5).mul(1.5), chord.mul(1.2))).mul(fin).mul(smoothstep(0.17, 0.2, surface.y)),
  );
  // The body: skins meet in rings round the tail cone, and rivets run along the longerons under the windows, low on
  // the cabin's sides and back along the tail cone.
  let frames: FloatNode = float(0);
  let panel: FloatNode = float(0);
  for (const seam of FRAME_SEAMS) {
    frames = max(frames, line(z.sub(seam), 0.0025));
    panel = panel.add(step(seam, z));
  }
  const cabinLength = smoothstep(-1.97, -1.93, z).mul(smoothstep(1.3, 1.34, z).oneMinus());
  const coneLength = smoothstep(1.3, 1.34, z).mul(smoothstep(4.05, 4.1, z).oneMinus());
  const bodyRows = max(
    max(rivets(y.sub(0.3), z), rivets(y.add(0.3), z)).mul(cabinLength),
    rivets(y.sub(z.sub(1.3).mul(0.06).add(0.12)), z).mul(coneLength),
  ).mul(side);
  const rivetRows = max(max(wingRivets, tailRows), bodyRows.mul(body));
  const joints = max(wingSeams, frames.mul(smoothstep(1.2, 1.3, z)).mul(body));
  const skin = max(rivetRows, joints);
  // A fuel cap on top of each wing, a metal disc in a dark ring, near the root.
  const capDistance = vec2(out.sub(1.05), chord.sub(0.3).mul(wingChord)).length();
  const onTop = smoothstep(0.3, 0.6, normalLocal.y);
  const capRing = line(capDistance.sub(0.046), 0.004).mul(onTop).mul(wing);
  const cap = edge(capDistance.sub(0.042)).mul(onTop).mul(wing);
  // Each skin panel a shade apart in tone and gloss, as paint is that has weathered for a few years.
  const wingPanel = round(out.div(0.86)).add(step(0.12, chord).mul(13)).add(step(0.72, chord).mul(29)).add(step(0, surface.y).mul(57));
  const panelId = mix(mix(float(101), wingPanel, wing), panel.add(step(0, p.x).mul(7)).add(203), body);
  const tone = hash(panelId).sub(0.5);
  const gloss = hash(panelId.add(17)).sub(0.5);

  // A little grime along the belly, from the exhaust back.
  const belly = smoothstep(-0.55, -0.3, y).oneMinus().mul(body).mul(smoothstep(-2.4, -1.8, z)).mul(smoothstep(0.2, 1.6, z).oneMinus());

  let paint = mix(white, red, max(stripe, tips));
  paint = mix(paint, gold, pin);
  paint = mix(paint, dark, glare);
  paint = paint.mul(float(1).sub(belly.mul(0.12)));
  paint = paint.mul(tone.mul(0.05).add(1));
  paint = paint.mul(float(1).sub(seams.mul(0.55)));
  paint = paint.mul(float(1).sub(joints.mul(0.4)));
  paint = paint.mul(float(1).sub(rivetRows.mul(0.3)));
  paint = mix(paint, color(0xc4c8cc), cap);
  paint = paint.mul(float(1).sub(capRing.mul(0.6)));
  // The glass is nearly black itself: what shows in it is its reflection, and the cabin behind it (sim/flight/cabin.ts).
  const glassColour = color(0x040506);
  material.colorNode = mix(paint, glassColour, glass);
  material.emissiveNode = cabinView(glass);
  // Glass is smooth; the anti-glare panel is matte; seams catch a little less light.
  material.roughnessNode = mix(mix(float(0.3).add(gloss.mul(0.08)), float(0.75), glare).add(seams.mul(0.2)).add(skin.mul(0.1)), float(0.03), glass);
  material.clearcoatNode = mix(mix(float(1), float(0.15), glare), float(0.4), cap);
  material.clearcoatRoughnessNode = float(0.06).add(gloss.mul(0.05)).add(skin.mul(0.08));
  material.metalnessNode = cap.mul(0.6);
  return material;
}

// ----- Small parts ------------------------------------------------------------------

function tyre(x: number, y: number, z: number, radius: number, tube: number): THREE.BufferGeometry {
  const geometry = new THREE.TorusGeometry(radius, tube, 12, 28);
  geometry.rotateY(Math.PI / 2);
  geometry.translate(x, y, z);
  return geometry;
}

function hub(x: number, y: number, z: number, radius: number, width: number): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(radius, radius, width, 18);
  geometry.rotateZ(Math.PI / 2);
  geometry.translate(x, y, z);
  return geometry;
}

/** A radio antenna's blade standing up from its base: `height` tall, `chord` long at the base, narrowing and swept back toward the tip. */
function antennaBlade(height: number, chord: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(0.03, height, chord);
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const up = position.getY(i) / height + 0.5;
    position.setY(i, up * height);
    // Narrower and swept back toward the tip, and thinner there too.
    position.setZ(i, position.getZ(i) * (1 - 0.55 * up) + up * chord * 0.55);
    position.setX(i, position.getX(i) * (1 - 0.5 * up));
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** One propeller blade along +Y from the hub, twisted from steep at the root to flat at the tip. */
function blade(): THREE.BufferGeometry {
  const builder = new Builder();
  const section = aerofoil("4412", 12);
  const rings: Ring[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const radius = 0.16 + 0.8 * t;
    const chord = (0.17 - 0.07 * t) * (t > 0.9 ? Math.sqrt(Math.max(0.05, 1 - (t - 0.9) / 0.1)) : 1);
    const pitch = ((36 - 24 * t) * Math.PI) / 180;
    rings.push(
      section.map(([along, up]) => {
        const a = (along - 0.35) * chord;
        const b = up * chord * (1 - 0.4 * t);
        // The blade turns in the propeller disc (x, z), its chord tilted by the pitch.
        return [a * Math.cos(pitch) - b * Math.sin(pitch), radius, -(a * Math.sin(pitch) + b * Math.cos(pitch))];
      }),
    );
  }
  builder.loft(rings, 0, (r) => [0, r / steps], true, true);
  return builder.geometry();
}

function spinner(): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [];
  // From the tip back to the base, the order in which the lathe's skin faces outward.
  for (let i = 16; i >= 0; i--) {
    const t = i / 16;
    points.push(new THREE.Vector2(0.3 * Math.sqrt(1 - t) + 0.001, -t * 0.58));
  }
  const geometry = new THREE.LatheGeometry(points, 32);
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, 0, -3.04);
  return geometry;
}

// ----- The plane ------------------------------------------------------------------------

/** How far the control surfaces can swing either way (radians). */
const AILERON_TRAVEL = (16 * Math.PI) / 180;
const ELEVATOR_TRAVEL = (18 * Math.PI) / 180;
const RUDDER_TRAVEL = (15 * Math.PI) / 180;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The wing tips' trailing corners, where the streaks start. */
const TIP_Y = WING_ROOT_Y + 5.25 * DIHEDRAL;

/**
 * What of the plane is near the ground as it stands on its wheels (see Footprint): the three wheels as the gear in
 * `airframe` places them, the part of the body whose underside is within a metre or so of the ground, and the wing.
 * The wheels touch the ground 1.41 m below the plane's origin.
 */
export const PLANE_FOOTPRINT: Footprint = {
  wheels: [
    { x: -1.2, z: -0.3, radius: 0.19 },
    { x: 1.2, z: -0.3, radius: 0.19 },
    { x: 0, z: -2.56, radius: 0.15 },
  ],
  body: { front: BODY_FRONT + 0.2, back: 2.6, halfWidth: 0.66, clearance: 0.8 },
  wing: { halfSpan: WING_SPAN, front: -1.2, back: 0.35, clearance: 2.4 },
};

export function createPlane(): VehicleMesh {
  const object = new THREE.Group();
  object.name = "plane";
  const owned: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    owned.push(thing);
    return thing;
  };

  const built = buildAirframe();
  const paint = keep(createAirframeMaterial());
  object.add(new THREE.Mesh(keep(built.airframe), paint));
  // The ailerons, elevators and rudder, each turning about its hinge.
  const hinges = built.surfaces.map((surface) => {
    const pivot = new THREE.Group();
    pivot.position.copy(surface.origin);
    pivot.quaternion.copy(surface.frame);
    pivot.add(new THREE.Mesh(keep(surface.geometry), paint));
    object.add(pivot);
    return { pivot, frame: surface.frame, kind: surface.kind, angle: 0 };
  });
  const turnRate = new TurnRate();
  const swing = new THREE.Quaternion();
  const hingeAxis = new THREE.Vector3(1, 0, 0);

  // Tyres and the metal bits.
  const rubber = keep(new THREE.MeshStandardNodeMaterial({ color: 0x141414, roughness: 0.88, metalness: 0 }));
  const steel = keep(new THREE.MeshStandardNodeMaterial({ color: 0xb9bcc0, roughness: 0.28, metalness: 1 }));
  for (const [x, y, z, radius, tube] of [
    [-1.2, -1.22, -0.36, 0.19, 0.085],
    [1.2, -1.22, -0.36, 0.19, 0.085],
    [0, -1.25, -2.62, 0.15, 0.07],
  ]) {
    object.add(new THREE.Mesh(keep(tyre(x, y, z, radius, tube)), rubber));
    object.add(new THREE.Mesh(keep(hub(x, y, z, radius * 0.62, tube * 1.6)), steel));
  }
  // Exhaust stub under the cowl.
  const exhaust = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.035, 0.04, 0.32, 10)), keep(new THREE.MeshStandardNodeMaterial({ color: 0x3b3430, roughness: 0.55, metalness: 0.8 })));
  exhaust.rotation.x = Math.PI / 2 - 0.5;
  exhaust.position.set(0.2, -0.6, -2.25);
  object.add(exhaust);
  // Radio antennas: a swept blade on the spine behind the wing and another under the belly. Thick enough to stay
  // wider than a pixel edge-on from the chase view, so they do not flicker.
  const antennaMaterial = keep(new THREE.MeshStandardNodeMaterial({ color: 0x1b1d20, roughness: 0.5, metalness: 0.2 }));
  const top = new THREE.Mesh(keep(antennaBlade(0.26, 0.13)), antennaMaterial);
  top.position.set(0, 0.95, 1.0);
  object.add(top);
  const belly = new THREE.Mesh(keep(antennaBlade(0.17, 0.1)), antennaMaterial);
  belly.rotation.z = Math.PI;
  belly.position.set(0, -0.55, 0.75);
  object.add(belly);
  // The pitot tube under the left wing, well out past the strut: a short mast and a tube pointing into the airflow
  // just ahead of the leading edge.
  const pitotOut = 4.0;
  const pitotWing = wingPlan(pitotOut);
  const pitotHeight = WING_ROOT_Y + pitotOut * DIHEDRAL;
  const mast = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.008, 0.012, 0.12, 8)), steel);
  mast.position.set(-pitotOut, pitotHeight - 0.11, pitotWing.leading + 0.14);
  object.add(mast);
  const pitot = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.011, 0.013, 0.36, 10)), steel);
  pitot.rotation.x = Math.PI / 2;
  pitot.position.set(-pitotOut, pitotHeight - 0.16, pitotWing.leading - 0.02);
  object.add(pitot);
  // Cooling inlets either side of the spinner.
  const inletMaterial = keep(new THREE.MeshStandardNodeMaterial({ color: 0x050505, roughness: 0.9, metalness: 0 }));
  for (const side of [-1, 1]) {
    const inlet = new THREE.Mesh(keep(new THREE.CircleGeometry(0.1, 20)), inletMaterial);
    inlet.scale.set(1, 0.65, 1);
    inlet.position.set(side * 0.24, 0.08, -3.07);
    inlet.rotation.y = Math.PI;
    object.add(inlet);
  }

  // Polished spinner, and the propeller turning behind it.
  const polished = keep(new THREE.MeshStandardNodeMaterial({ color: 0xd8dadd, roughness: 0.14, metalness: 1 }));
  object.add(new THREE.Mesh(keep(spinner()), polished));
  const prop = new THREE.Group();
  prop.position.set(0, 0, -3.18);
  const bladeGeometry = keep(blade());
  const bladeMaterial = keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0.1, transparent: true, depthWrite: false }));
  // Black blades with yellow tips, mostly a blur at speed.
  const bladeRadius = positionLocal.y;
  bladeMaterial.colorNode = mix(color(0x111111), color(0xe0b020), smoothstep(0.86, 0.88, bladeRadius));
  const bladeOpacity = uniform(0.35);
  bladeMaterial.opacityNode = bladeOpacity;
  for (const turn of [0, Math.PI]) {
    const one = new THREE.Mesh(bladeGeometry, bladeMaterial);
    one.rotation.z = turn;
    one.renderOrder = 2;
    prop.add(one);
  }
  object.add(prop);

  // The blur of the propeller: a faint disc, darker where the blades sweep, with a thin yellow ring at the tips.
  const discGeometry = keep(new THREE.CircleGeometry(0.97, 48));
  const discMaterial = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const fromHub = uv().sub(vec2(0.5, 0.5)).mul(2);
  const radius = fromHub.length();
  const sweep = pow(fromHub.x.mul(fromHub.x).div(dot(fromHub, fromHub).max(0.0001)), 6);
  const rim = smoothstep(0.97, 1, radius).oneMinus();
  const tipRing = smoothstep(0.86, 0.89, radius).mul(rim);
  discMaterial.colorNode = mix(vec3(0.05, 0.05, 0.05), color(0xc9a640), tipRing);
  discMaterial.opacityNode = mix(float(0.04), float(0.16), sweep).add(tipRing.mul(0.03)).mul(smoothstep(0.17, 0.25, radius)).mul(rim);
  const disc = new THREE.Mesh(discGeometry, discMaterial);
  disc.position.set(0, 0, -3.2);
  disc.renderOrder = 3;
  object.add(disc);

  // Lights: red on the left tip, green on the right, white at the tail; white strobes on the tips and a red beacon on the fin.
  const glowTexture = keep(glowSprite());
  const lamp = (hex: number, x: number, y: number, z: number, size: number) => {
    const material = keep(new THREE.SpriteNodeMaterial({ map: glowTexture, color: hex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    const sprite = new THREE.Sprite(material);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(size);
    sprite.renderOrder = 4;
    object.add(sprite);
    return { sprite, material };
  };
  lamp(0xff2a1a, -5.3, TIP_Y, -0.45, 0.55);
  lamp(0x22ff66, 5.3, TIP_Y, -0.45, 0.55);
  lamp(0xffffff, 0, 0.36, 4.36, 0.4);
  const strobes = [lamp(0xffffff, -5.3, TIP_Y, -0.2, 3.2), lamp(0xffffff, 5.3, TIP_Y, -0.2, 3.2)];
  const beacon = lamp(0xff2010, 0, 1.9, 3.95, 2.2);

  return {
    object,
    streaks: {
      points: [
        [-5.28, TIP_Y, 0.25],
        [5.28, TIP_Y, 0.25],
      ],
      tint: 0xffffff,
      length: 13,
      widthNear: 0.07,
      widthFar: 0.34,
    },
    update({ dt, time, pace }) {
      // The control surfaces follow how the plane is turning, as if the pilot's hands were on the controls: the
      // ailerons move while it rolls (the rising wing's trailing edge down), the elevator lifts while the nose
      // comes up, as it does all through a turn, and the rudder leans into the turn.
      const rate = turnRate.update(object.quaternion, dt, 0.08);
      const aileron = clamp(-rate.z / 1.2, -1, 1) * AILERON_TRAVEL;
      const elevator = clamp(rate.x / 0.45, -1, 1) * ELEVATOR_TRAVEL;
      const rudder = clamp(rate.y / 0.6, -1, 1) * RUDDER_TRAVEL;
      const follow = 1 - Math.exp(-dt / 0.06);
      for (const hinge of hinges) {
        // Positive turns a wing or tail surface's trailing edge down, and the rudder's to the right.
        const target =
          hinge.kind === "aileronLeft" ? aileron : hinge.kind === "aileronRight" ? -aileron : hinge.kind === "elevator" ? -elevator : -rudder;
        hinge.angle += (target - hinge.angle) * follow;
        hinge.pivot.quaternion.copy(hinge.frame).multiply(swing.setFromAxisAngle(hingeAxis, hinge.angle));
      }
      // Not the real speed of the propeller, only what the eye would catch of it.
      prop.rotation.z -= dt * (31 + 10 * Math.min(pace, 2));
      disc.rotation.z -= dt * (5 + 6 * Math.min(pace, 2));
      bladeOpacity.value = 0.22;
      // Strobes: two quick flashes every 1.4 s. Beacon: a slower red pulse.
      const cycle = time % 1.4;
      const flash = cycle < 0.05 || (cycle > 0.16 && cycle < 0.21) ? 1 : 0;
      for (const strobe of strobes) strobe.sprite.visible = flash > 0;
      const pulse = Math.max(0, Math.sin(time * 4.2)) ** 6;
      beacon.sprite.visible = pulse > 0.02;
      beacon.material.opacity = pulse;
    },
    bounds(sphere) {
      // Half the span, with a little room.
      sphere.center.copy(object.position);
      sphere.radius = 5.8;
    },
    dispose() {
      object.removeFromParent();
      for (const thing of owned) thing.dispose();
    },
  };
}

/** A soft round glow, white in the middle, for the lights. */
function glowSprite(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = (i + 0.5) / size - 0.5;
      const dy = (j + 0.5) / size - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) * 2;
      const core = Math.exp(-r * r * 60);
      const halo = Math.exp(-r * 4.5) * (1 - Math.min(1, r));
      const value = Math.min(1, core + halo * 0.55);
      const k = (j * size + i) * 4;
      data[k] = 255;
      data[k + 1] = 255;
      data[k + 2] = 255;
      data[k + 3] = Math.round(value * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  return texture;
}
