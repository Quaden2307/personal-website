import * as THREE from "three/webgpu";
import {
  BALUSTRADE,
  BENCH,
  BENCHES,
  BOOTH,
  CHESS,
  CHESS_ALONG,
  BOOTH_HEIGHT,
  BOOTH_ROOF,
  CENSER,
  EAVE_BOARD,
  FLIGHT_RISE,
  FLIGHT_RUN,
  FLOOR,
  LANTERNS,
  LANTERN_CAP,
  LANTERN_HALF,
  PAVILIONS,
  PAVILION_BASE,
  PAVILION_FRAME,
  PAVILION_HEIGHT,
  PAVILION_ROOFS,
  PIER,
  PLAZA,
  ROCK_UNDER,
  ROOF_CURL,
  ROOF_DEPTH,
  STAIRS,
  STAIR_WALL,
  PEOPLE,
  STOOL,
  STOOLS,
  TABLE_HEIGHT,
  TABLE_RADIUS,
  roofHeight,
  roofSweep,
  standingAt,
  type Roof,
} from "./gate";

/**
 * The shapes of what is built at the gate: the plaza, the stairway, the paved floor through the arch,
 * their balustrades, the ticket booth, the two pavilions and the stone lanterns. Made when the world
 * loads, about thirty thousand triangles in all (half of them the balustrades), in the gate's own frame
 * (see gate.ts) with heights in world metres. gateMaterials.ts draws the stonework, timber and tiles on
 * them, and gateScene.ts puts them in the world with the people.
 *
 * Every corner carries, besides its place and the way its face looks:
 * - `tone`, its colour, in linear RGB;
 * - `finish`, four numbers that tell its material what to draw there: which pattern, and where on that
 *   pattern the corner is (see the lists below);
 * - `lit`, 1 in the open and 0 in the shadow of a balustrade or of a wall beside the stairs. The sun's
 *   own shadows are drawn far too coarsely for a wall a metre high (see index.ts), so those shadows are
 *   worked out here from where the light comes from, and the paving and the steps are cut along them.
 *
 * A lantern's post and a pavilion's column are slimmer still and stand in the middle of the paving, so
 * their shadows are built as flat sheets lying on it (`shadows`, see ShadowBuilder), which gateScene.ts
 * draws to darken the paving under them.
 */

export type Colour = readonly [number, number, number];
export type Point = readonly [number, number, number];
/** Which pattern, then three numbers that say where on it (each list below says what they are). */
export type Finish = readonly [number, number, number, number];

/**
 * Stone walls and balustrades. `coursed`: metres along the wall, height, depth below the wall's top. `panel`: metres
 * along and up the panel, its length. `rail`, a balustrade's posts, kerbs and rails, plain dressed stone: metres
 * along, height above the line the balustrade stands on (for how it weathers, see createWallMaterial), 0.
 */
export const WALL = { plain: 0, coursed: 1, panel: 2, rail: 3 } as const;
/** Steps. Both: x, how far across the face (a tread from its front edge to its back, a riser from its foot to its top, 0 to 1), the step's number. */
export const STEP = { tread: 0, riser: 1 } as const;
/**
 * Timber, plaster and what is painted or lit. All: metres along, metres up, and how rough the surface is
 * (0 mirror-smooth to 1 matt). `plain` uses only the roughness.
 */
export const TIMBER = { plain: 0, boards: 1, plaster: 2, lattice: 3, painted: 4, glow: 5, rafters: 6 } as const;
/** Roofs. `tiles`: metres along the eave and down the slope from the ridge. */
export const ROOF = { tiles: 0, ridge: 1 } as const;

const GRANITE: Colour = [0.2, 0.195, 0.185];
const GRANITE_PALE: Colour = [0.27, 0.262, 0.245];
const PAVING: Colour = [0.215, 0.208, 0.195];
const STEP_STONE: Colour = [0.235, 0.228, 0.212];
const MARBLE: Colour = [0.5, 0.485, 0.45];
const LACQUER: Colour = [0.31, 0.033, 0.021];
const LACQUER_DARK: Colour = [0.2, 0.02, 0.014];
const PLASTER: Colour = [0.5, 0.455, 0.37];
const TILE: Colour = [0.046, 0.058, 0.056];
const WOOD: Colour = [0.1, 0.055, 0.032];
const GOLD: Colour = [0.65, 0.4, 0.08];
const TEAL: Colour = [0.03, 0.2, 0.22];
const PAPER_GLOW: Colour = [1.0, 0.62, 0.28];
const TICKET: Colour = [0.72, 0.66, 0.52];
const TICKET_PINK: Colour = [0.78, 0.42, 0.4];
const LANTERN_RED: Colour = [1.0, 0.13, 0.05];

/** How rough each timber surface is. */
const ROUGH = { lacquer: 0.42, boards: 0.5, plaster: 0.92, wood: 0.78, gold: 0.36, paper: 0.8 } as const;

/** Toward the scenery's direct light, in the gate's frame: a unit vector. */
export interface GateLight {
  x: number;
  y: number;
  z: number;
}

/**
 * How the sun's shadow map (see index.ts) reads a point to shade it: `lift` metres up from it along the way it faces
 * (its normal bias), and only what stands more than `depth` metres nearer the light than that shades it (its depth
 * bias). Both keep the map's coarse texels off what they should not shade, and both shrink the shadow of what
 * stands close over the ground, as a pavilion's roof does over its base.
 */
export interface SunShadow {
  lift: number;
  depth: number;
}

/** The balustrades: half-widths and heights above what they stand on, metres. */
export const RAIL = { post: 0.08, postTop: 0.92, kerbHalf: 0.1, kerb: 0.1, panelHalf: 0.035, panelTop: 0.68, railHalf: 0.07, railTop: BALUSTRADE.railTop, bay: 1.5, inset: BALUSTRADE.inset } as const;
/** How tall a balustrade's carved panel is, metres. */
export const PANEL_HEIGHT = RAIL.panelTop - RAIL.kerb;
/** How far down below the line of the steps' edges the walls beside the stairs reach (STAIR_WALL in gate.ts gives the rest of them). */
const STAIR_WALL_DEPTH = ROCK_UNDER + 1.7;
/** Half the width of the soft edge of a wall's shadow, metres. */
const SOFT = 0.09;
/** The stone lip that stands out round the top of the plaza and the floor, metres, and its depth. */
const LEDGE = 0.1;
const COPING = 0.28;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function normalOf(a: Point, b: Point, d: Point): Point {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = d[0] - a[0];
  const vy = d[1] - a[1];
  const vz = d[2] - a[2];
  const x = uy * vz - uz * vy;
  const y = uz * vx - ux * vz;
  const z = ux * vy - uy * vx;
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

/** What a face's corners are finished as, given how far along the face a corner is, its height, and the height of the face's top above it. */
type Skin = (along: number, y: number, top: number) => Finish;

/** Collects faces into one mesh. Flat faces have corners of their own; `grid` and `lathe` make rounded ones. */
export class Builder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly tones: number[] = [];
  private readonly finishes: number[] = [];
  private readonly lits: number[] = [];
  private readonly indices: number[] = [];

  /** `plain` is the finish of faces that are given none. */
  constructor(private readonly plain: Finish = [0, 0, 0, 0]) {}

  get triangles(): number {
    return this.indices.length / 3;
  }

  private vertex(p: Point, n: Point, tone: Colour, finish: Finish, lit: number): number {
    const index = this.positions.length / 3;
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.tones.push(tone[0], tone[1], tone[2]);
    this.finishes.push(finish[0], finish[1], finish[2], finish[3]);
    this.lits.push(lit);
    return index;
  }

  /** A flat four-sided face. Its corners go round it anticlockwise as seen from the side it faces. */
  quad(a: Point, b: Point, c: Point, d: Point, tone: Colour, finish?: Finish | readonly [Finish, Finish, Finish, Finish], lit?: readonly [number, number, number, number]): void {
    const n = normalOf(a, b, d);
    const each = finish && typeof finish[0] !== "number" ? (finish as readonly Finish[]) : null;
    const corners = [a, b, c, d];
    const first = this.positions.length / 3;
    for (let k = 0; k < 4; k++) this.vertex(corners[k], n, tone, each ? each[k] : ((finish as Finish | undefined) ?? this.plain), lit ? lit[k] : 1);
    this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  /** A flat three-sided face, its corners anticlockwise as seen from the side it faces. */
  triangle(a: Point, b: Point, c: Point, tone: Colour, finish?: Finish): void {
    const n = normalOf(a, b, c);
    const first = this.positions.length / 3;
    for (const p of [a, b, c]) this.vertex(p, n, tone, finish ?? this.plain, 1);
    this.indices.push(first, first + 1, first + 2);
  }

  /** An upright face from (ax, az) to (bx, bz), facing the left of that direction as seen from above with z toward the viewer. Its foot and top may slope. */
  wall(ax: number, az: number, bx: number, bz: number, footA: number, topA: number, footB: number, topB: number, tone: Colour, skin?: Skin, lit = 1): void {
    const length = Math.hypot(bx - ax, bz - az);
    const finish = skin ? ([skin(0, footA, topA - footA), skin(length, footB, topB - footB), skin(length, topB, 0), skin(0, topA, 0)] as const) : undefined;
    this.quad([ax, footA, az], [bx, footB, bz], [bx, topB, bz], [ax, topA, az], tone, finish, [lit, lit, lit, lit]);
  }

  /**
   * A box. `skin` finishes its four sides; `top` and `bottom` say whether it has those faces (a top by default,
   * no bottom); `indoors` names the faces that look into a room the sun does not reach ("-x", "+x", "-z", "+z",
   * and "+y" and "-y" for the top and the bottom).
   */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, tone: Colour, options: { skin?: Skin; top?: boolean; bottom?: boolean; capTone?: Colour; indoors?: string } = {}): void {
    const { skin } = options;
    const lit = (side: string) => (options.indoors?.includes(side) ? 0 : 1);
    const all = (side: string): [number, number, number, number] => [lit(side), lit(side), lit(side), lit(side)];
    this.wall(x1, z0, x0, z0, y0, y1, y0, y1, tone, skin, lit("-z")); // toward -z
    this.wall(x0, z1, x1, z1, y0, y1, y0, y1, tone, skin, lit("+z")); // toward +z
    this.wall(x1, z1, x1, z0, y0, y1, y0, y1, tone, skin, lit("+x")); // toward +x
    this.wall(x0, z0, x0, z1, y0, y1, y0, y1, tone, skin, lit("-x")); // toward -x
    const cap = options.capTone ?? tone;
    if (options.top !== false) this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], cap, undefined, all("+y"));
    if (options.bottom) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], cap, undefined, all("-y"));
  }

  /**
   * A bar along the line from a to b, which may slope: `half` wide either side of it, from `low` to `high`
   * above it. `skin` finishes its two sides.
   */
  beam(a: Point, b: Point, half: number, low: number, high: number, tone: Colour, options: { skin?: Skin; top?: boolean; topFinish?: Finish; bottom?: boolean; caps?: boolean } = {}): void {
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const length = Math.hypot(dx, dz) || 1;
    const nx = (-dz / length) * half;
    const nz = (dx / length) * half;
    const { skin } = options;
    this.wall(a[0] + nx, a[2] + nz, b[0] + nx, b[2] + nz, a[1] + low, a[1] + high, b[1] + low, b[1] + high, tone, skin);
    this.wall(b[0] - nx, b[2] - nz, a[0] - nx, a[2] - nz, b[1] + low, b[1] + high, a[1] + low, a[1] + high, tone, skin);
    const corner = (p: Point, side: number, y: number): Point => [p[0] + side * nx, p[1] + y, p[2] + side * nz];
    if (options.top !== false) this.quad(corner(a, 1, high), corner(b, 1, high), corner(b, -1, high), corner(a, -1, high), tone, options.topFinish);
    if (options.bottom) this.quad(corner(a, -1, low), corner(b, -1, low), corner(b, 1, low), corner(a, 1, low), tone);
    if (options.caps !== false) {
      this.quad(corner(a, -1, low), corner(a, 1, low), corner(a, 1, high), corner(a, -1, high), tone);
      this.quad(corner(b, 1, low), corner(b, -1, low), corner(b, -1, high), corner(b, 1, high), tone);
    }
  }

  /**
   * A horn: the end of a bar drawn out to a point. From the bar's section at `a` (`half` wide either side of
   * it, from `low` to `high` above it, square to the way from a to b) to the point `b`.
   */
  horn(a: Point, b: Point, half: number, low: number, high: number, tone: Colour, finish?: Finish): void {
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const length = Math.hypot(dx, dz) || 1;
    const nx = (-dz / length) * half;
    const nz = (dx / length) * half;
    const corner = (side: number, y: number): Point => [a[0] + side * nx, a[1] + y, a[2] + side * nz];
    this.triangle(corner(1, low), b, corner(1, high), tone, finish);
    this.triangle(corner(-1, high), b, corner(-1, low), tone, finish);
    this.triangle(corner(1, high), b, corner(-1, high), tone, finish);
    this.triangle(corner(-1, low), b, corner(1, low), tone, finish);
  }

  /** A square block that narrows or widens upward, from `half0` at y0 to `half1` at y1 (a point if that is 0), with a top if it has room for one. */
  taper(cx: number, cz: number, y0: number, half0: number, y1: number, half1: number, tone: Colour): void {
    const ring = (half: number, y: number): Point[] => [
      [cx - half, y, cz - half],
      [cx + half, y, cz - half],
      [cx + half, y, cz + half],
      [cx - half, y, cz + half],
    ];
    const low = ring(half0, y0);
    const high = ring(half1, y1);
    for (let k = 0; k < 4; k++) {
      const next = (k + 1) % 4;
      if (half1 > 0) this.quad(low[next], low[k], high[k], high[next], tone);
      else this.triangle(low[next], low[k], high[k], tone);
    }
    if (half1 > 0) this.quad(high[0], high[3], high[2], high[1], tone);
  }

  /**
   * A rounded surface over a grid of points: `at(i, j)` gives the point at column i of `columns + 1` and
   * row j of `rows + 1`, the way the surface faces there, and its finish. The faces are turned to face
   * that way.
   */
  grid(columns: number, rows: number, at: (i: number, j: number) => { p: Point; n: Point; finish?: Finish }, tone: Colour): void {
    const first = this.positions.length / 3;
    const points: Point[] = [];
    const facing: Point[] = [];
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        const { p, n, finish } = at(i, j);
        points.push(p);
        facing.push(n);
        this.vertex(p, n, tone, finish ?? this.plain, 1);
      }
    }
    const add = (a: number, b: number, c: number) => {
      const n = normalOf(points[a], points[b], points[c]);
      const area = Math.hypot(points[b][0] - points[a][0], points[b][1] - points[a][1], points[b][2] - points[a][2]) * Math.hypot(points[c][0] - points[a][0], points[c][1] - points[a][1], points[c][2] - points[a][2]);
      if (area < 1e-10) return;
      const want = facing[a];
      if (n[0] * want[0] + n[1] * want[1] + n[2] * want[2] >= 0) this.indices.push(first + a, first + b, first + c);
      else this.indices.push(first + a, first + c, first + b);
    };
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const a = j * (columns + 1) + i;
        const b = a + 1;
        const c = a + columns + 1;
        const d = c + 1;
        add(a, b, d);
        add(a, d, c);
      }
    }
  }

  /**
   * A shape turned on a lathe about an upright axis through (cx, cz): `profile` lists its radius at each
   * height above y0, from the bottom up. `skin` gives each point's finish from how far round it is (metres
   * at the widest) and its height above y0.
   */
  lathe(cx: number, y0: number, cz: number, profile: readonly (readonly [number, number])[], sides: number, tone: Colour, skin?: (around: number, up: number) => Finish): void {
    const last = profile.length - 1;
    const widest = Math.max(...profile.map(([radius]) => radius));
    this.grid(
      sides,
      last,
      (i, j) => {
        const angle = (i / sides) * Math.PI * 2;
        const [radius, up] = profile[j];
        const before = profile[Math.max(j - 1, 0)];
        const after = profile[Math.min(j + 1, last)];
        const dr = after[0] - before[0];
        const dh = after[1] - before[1];
        const length = Math.hypot(dr, dh) || 1;
        // Outward by how fast the profile climbs, upward by how fast it narrows.
        const out = dh / length;
        const n: Point = [out * Math.cos(angle), -dr / length, out * Math.sin(angle)];
        return { p: [cx + radius * Math.cos(angle), y0 + up, cz + radius * Math.sin(angle)], n, finish: skin ? skin(angle * widest, up) : undefined };
      },
      tone,
    );
  }

  /**
   * A level sheet at height y over the rectangle the first and last of `xs` and `zs` span, cut along every
   * x and z between, so that `lit` (1 in the open, 0 in shadow) can change along those cuts.
   */
  sheet(xs: readonly number[], zs: readonly number[], y: number, tone: Colour, lit: (x: number, z: number) => number = () => 1): void {
    const cuts = (values: readonly number[]) => {
      const low = Math.min(...values);
      const high = Math.max(...values);
      const sorted = [...new Set(values.map((value) => clamp(value, low, high)))].sort((a, b) => a - b);
      return sorted.filter((value, i) => i === 0 || value - sorted[i - 1] > 1e-4);
    };
    const x = cuts(xs);
    const z = cuts(zs);
    for (let i = 0; i + 1 < x.length; i++) {
      for (let j = 0; j + 1 < z.length; j++) {
        this.quad([x[i], y, z[j]], [x[i], y, z[j + 1]], [x[i + 1], y, z[j + 1]], [x[i + 1], y, z[j]], tone, undefined, [lit(x[i], z[j]), lit(x[i], z[j + 1]), lit(x[i + 1], z[j + 1]), lit(x[i + 1], z[j])]);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("tone", new THREE.Float32BufferAttribute(this.tones, 3));
    geometry.setAttribute("finish", new THREE.Float32BufferAttribute(this.finishes, 4));
    geometry.setAttribute("lit", new THREE.Float32BufferAttribute(this.lits, 1));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** The meshes the gate is built into, one for each material and for whether it casts a shadow. */
export interface GateParts {
  /** The flat paving of the plaza, the landing and the floor. */
  paving: Builder;
  /** The stairs' treads and risers. */
  steps: Builder;
  /** Walls, bases, piers, tables and lantern posts. */
  walls: Builder;
  /** The balustrades: stone like the walls, but too fine to cast the sun's coarse shadows. */
  rails: Builder;
  /** Columns, beams, boards, plaster, lanterns and the undersides of the roofs. */
  timber: Builder;
  /** The roofs' tiles and ridges. */
  roofs: Builder;
}

/** Collects shadows drawn flat on the ground under things too slim for the sun's own coarse shadows: each corner says how dark the shadow is there, 0 (none) to 1. */
export class ShadowBuilder {
  private readonly positions: number[] = [];
  private readonly shades: number[] = [];
  private readonly indices: number[] = [];

  quad(a: Point, b: Point, c: Point, d: Point, shades: readonly [number, number, number, number]): void {
    const first = this.positions.length / 3;
    for (const p of [a, b, c, d]) this.positions.push(p[0], p[1], p[2]);
    this.shades.push(...shades);
    this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  /**
   * A sheet over a grid of `columns` by `rows` cells, `point(i, j)` the corner at column i and row j and `shade` the
   * shade at each corner, row by row. Only the cells with some shade are laid, and they share their corners.
   */
  grid(columns: number, rows: number, point: (i: number, j: number) => Point, shade: ArrayLike<number>): void {
    const index = new Map<number, number>();
    const corner = (i: number, j: number) => {
      const at = j * (columns + 1) + i;
      let found = index.get(at);
      if (found === undefined) {
        found = this.positions.length / 3;
        const p = point(i, j);
        this.positions.push(p[0], p[1], p[2]);
        this.shades.push(shade[at]);
        index.set(at, found);
      }
      return found;
    };
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const a = j * (columns + 1) + i;
        if (Math.max(shade[a], shade[a + 1], shade[a + columns + 1], shade[a + columns + 2]) < 0.004) continue;
        const corners = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
        this.indices.push(corners[0], corners[1], corners[2], corners[0], corners[2], corners[3]);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("shade", new THREE.Float32BufferAttribute(this.shades, 1));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** How far above the ground a drawn shadow lies, metres. */
const SHADOW_LIFT = 0.012;

/**
 * The shadow of something upright and slim that stands at (x, z) on level ground at height `ground`. `profile`
 * lists, from the bottom up, its half-width at each height above the ground and how dark its shadow is there
 * (1 unless given). The shadow's edge is soft, and softer the higher the part that casts it.
 */
function castShadow(shadows: ShadowBuilder, light: GateLight, x: number, z: number, ground: number, profile: readonly (readonly [height: number, half: number, dark?: number])[]): void {
  const level = Math.hypot(light.x, light.z);
  if (level < 1e-4 || light.y < 0.05) return;
  // Away from the light along the ground, and across that; metres along the ground for each metre of height.
  const ax = -light.x / level;
  const az = -light.z / level;
  const reach = level / light.y;
  const y = ground + SHADOW_LIFT;
  const rows = profile.map(([height, half, dark = 1]) => {
    const soft = 0.03 + 0.035 * height;
    const inner = Math.max(0, half - soft / 2);
    const outer = half + soft / 2;
    const peak = dark * Math.min(1, half / (soft / 2));
    const cx = x + ax * height * reach;
    const cz = z + az * height * reach;
    const at = (across: number): Point => [cx - az * across, y, cz + ax * across];
    return { points: [at(-outer), at(-inner), at(inner), at(outer)], shades: [0, peak, peak, 0] };
  });
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = rows[i];
    const b = rows[i + 1];
    for (let k = 0; k < 3; k++) shadows.quad(a.points[k], a.points[k + 1], b.points[k + 1], b.points[k], [a.shades[k], a.shades[k + 1], b.shades[k + 1], b.shades[k]]);
  }
}

/**
 * Something whose shadow groundShadow draws, standing on level ground at (x, z) through the heights `low` to `high`
 * over it: round, `radius` round, or a box whose length runs along `along` (a unit vector on the ground), `half`
 * either side of its middle, and `depth` either side across that.
 */
export type Caster = { x: number; z: number; low: number; high: number } & ({ radius: number } | { along: readonly [number, number]; half: number; depth: number });

/** How far apart groundShadow works out the shade on the ground, metres. */
const SHADOW_STEP = 0.03;

/** The smallest outline round points on the ground, going round them anticlockwise (x across, z up the page). */
function hull(points: readonly (readonly [number, number])[]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: readonly [number, number], a: readonly [number, number], b: readonly [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (from: readonly (readonly [number, number])[]) => {
    const kept: (readonly [number, number])[] = [];
    for (const p of from) {
      while (kept.length >= 2 && turn(kept[kept.length - 2], kept[kept.length - 1], p) <= 0) kept.pop();
      kept.push(p);
    }
    return kept.slice(0, -1);
  };
  return [...half(sorted), ...half([...sorted].reverse())].map(([x, z]) => [x, z]);
}

/**
 * The shadows on level ground at height `ground` of things too low for the sun's own (see castShadow) that stand
 * close together, as one sheet, so that where two shadows overlap the ground is no darker. The shade is worked out
 * on a grid SHADOW_STEP apart from how far inside the shadow of each caster each point lies: the shadow of the
 * caster's outline at every height it stands through, cast away from the light. Its edge is soft, the softer the
 * higher the caster. `keep` (0 to 1) takes it out where something else already shades the ground. The sheet lies
 * `lift` over the ground: under small things, less than they stand tall.
 */
export function groundShadow(shadows: ShadowBuilder, light: GateLight, ground: number, casters: readonly Caster[], keep: (x: number, z: number) => number = () => 1, lift = SHADOW_LIFT): void {
  const level = Math.hypot(light.x, light.z);
  if (level < 1e-4 || light.y < 0.05 || casters.length === 0) return;
  // Where on the ground the shadow of a point a metre up falls, from under it.
  const shiftX = (-light.x / level) * (level / light.y);
  const shiftZ = (-light.z / level) * (level / light.y);
  // Each caster's shadow: how soft its edge is, the box on the ground it and its edge lie in, and for a box, the
  // outline of its shadow: round the corners of the box's shadow at the lowest and the highest it stands through.
  const cast = casters.map((caster) => {
    const soft = 0.03 + 0.035 * caster.high;
    const size = ("radius" in caster ? caster.radius : Math.hypot(caster.half, caster.depth)) + soft;
    const xs = [caster.x + shiftX * caster.low, caster.x + shiftX * caster.high];
    const zs = [caster.z + shiftZ * caster.low, caster.z + shiftZ * caster.high];
    const outline =
      "radius" in caster
        ? []
        : hull(
            [caster.low, caster.high].flatMap((height) =>
              [
                [-1, -1],
                [1, -1],
                [1, 1],
                [-1, 1],
              ].map(([u, v]): [number, number] => {
                const [ux, uz] = caster.along;
                return [caster.x + shiftX * height + ux * u * caster.half - uz * v * caster.depth, caster.z + shiftZ * height + uz * u * caster.half + ux * v * caster.depth];
              }),
            ),
          );
    return { caster, soft, outline, x0: Math.min(...xs) - size, x1: Math.max(...xs) + size, z0: Math.min(...zs) - size, z1: Math.max(...zs) + size };
  });
  // How far a point lies outside a caster's shadow (negative inside). A round caster's is the line its middle's
  // shadow runs along, widened by its radius; a box's, its outline.
  const outsideShadow = ({ caster, outline }: (typeof cast)[number], x: number, z: number): number => {
    if ("radius" in caster) {
      const ax = caster.x + shiftX * caster.low;
      const az = caster.z + shiftZ * caster.low;
      const bx = shiftX * (caster.high - caster.low);
      const bz = shiftZ * (caster.high - caster.low);
      const along = Math.min(1, Math.max(0, ((x - ax) * bx + (z - az) * bz) / Math.max(bx * bx + bz * bz, 1e-9)));
      return Math.hypot(x - ax - bx * along, z - az - bz * along) - caster.radius;
    }
    let inside = true;
    let nearest = Infinity;
    for (let k = 0; k < outline.length; k++) {
      const [ax, az] = outline[k];
      const [bx, bz] = outline[(k + 1) % outline.length];
      const ex = bx - ax;
      const ez = bz - az;
      // The outline goes round anticlockwise: inside is to the left of every edge.
      if (ex * (z - az) - ez * (x - ax) < 0) inside = false;
      const along = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / Math.max(ex * ex + ez * ez, 1e-12)));
      nearest = Math.min(nearest, Math.hypot(x - ax - ex * along, z - az - ez * along));
    }
    return inside ? -nearest : nearest;
  };
  const shadeAt = (x: number, z: number): number => {
    let shade = 0;
    for (const each of cast) {
      if (x < each.x0 || x > each.x1 || z < each.z0 || z > each.z1) continue;
      const t = Math.min(1, Math.max(0, (outsideShadow(each, x, z) + each.soft / 2) / each.soft));
      shade = Math.max(shade, 1 - t * t * (3 - 2 * t));
    }
    return shade > 0 ? shade * keep(x, z) : 0;
  };
  const x0 = Math.min(...cast.map((each) => each.x0));
  const z0 = Math.min(...cast.map((each) => each.z0));
  const columns = Math.ceil((Math.max(...cast.map((each) => each.x1)) - x0) / SHADOW_STEP);
  const rows = Math.ceil((Math.max(...cast.map((each) => each.z1)) - z0) / SHADOW_STEP);
  const shade = new Float32Array((columns + 1) * (rows + 1));
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) shade[j * (columns + 1) + i] = shadeAt(x0 + i * SHADOW_STEP, z0 + j * SHADOW_STEP);
  shadows.grid(columns, rows, (i, j) => [x0 + i * SHADOW_STEP, ground + lift, z0 + j * SHADOW_STEP], shade);
}

const coursed: Skin = (along, y, top) => [WALL.coursed, along, y, top];
/** A timber finish laid over a face: `base` is the height the pattern is measured from. */
const timberSkin =
  (kind: number, rough: number, base = 0): Skin =>
  (along, y) => [kind, along, y - base, rough];
const plainTimber = (rough: number): Finish => [TIMBER.plain, 0, 0, rough];

/** 0 in a wall's shadow to 1 clear of it, across the soft edge at `edge`; `from` is which side the shadow lies on (-1: toward smaller values). */
function litAcross(value: number, edge: number, from: number): number {
  return clamp(0.5 + (0.5 * from * (value - edge)) / SOFT, 0, 1);
}

/**
 * A balustrade's post in a straight run of it, in the gate's frame: the middle of its top under the cap,
 * half its width, how far below its top the rail's top is, the way the balustrade runs there (a unit
 * vector along x and z) and how steeply it climbs that way, rise over run.
 */
export interface RailPost {
  x: number;
  y: number;
  z: number;
  half: number;
  neck: number;
  along: readonly [number, number];
  slope: number;
}

/**
 * A balustrade of white stone along a line of points on top of what it stands on: a post about every
 * metre and a half with a bud on top, and between the posts a kerb, a carved panel and a rail, all
 * sloping where the line does. Where a pier stands at an end of the line, that end has no post.
 */
function balustrade(rails: Builder, line: readonly Point[], ends: { first?: boolean; last?: boolean } = {}, posts?: RailPost[]): void {
  const post = ([x, y, z]: Point, run?: { along: readonly [number, number]; slope: number }) => {
    const h = RAIL.post;
    // A post in a straight run is noted, for what is tied to it (gateLife.ts); one at a corner is not.
    if (posts && run) posts.push({ x, y: y + RAIL.postTop, z, half: h, neck: RAIL.postTop - RAIL.railTop, ...run });
    // Its sides carry their height above its foot, for how they weather.
    const skin: Skin = (u, height) => [WALL.rail, u, height - y, 0];
    rails.box(x - h, y - 0.06, z - h, x + h, y + RAIL.postTop, z + h, MARBLE, { top: false, skin });
    rails.box(x - h - 0.025, y + RAIL.postTop, z - h - 0.025, x + h + 0.025, y + RAIL.postTop + 0.05, z + h + 0.025, MARBLE, { skin });
    rails.taper(x, z, y + RAIL.postTop + 0.05, 0.07, y + RAIL.postTop + 0.1, 0.085, MARBLE);
    rails.taper(x, z, y + RAIL.postTop + 0.1, 0.085, y + RAIL.postTop + 0.2, 0, MARBLE);
  };
  for (let s = 0; s + 1 < line.length; s++) {
    const a = line[s];
    const b = line[s + 1];
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const bays = Math.max(1, Math.round(length / RAIL.bay));
    const along = (t: number): Point => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
    const run = { along: [(b[0] - a[0]) / length, (b[2] - a[2]) / length] as const, slope: (b[1] - a[1]) / length };
    for (let k = 0; k < bays; k++) {
      if (k > 0 || s > 0 || ends.first !== false) post(along(k / bays), k > 0 || s === 0 ? run : undefined);
      // Between this post and the next, from the one's face to the other's.
      const inset = RAIL.post / length;
      const from = along(k / bays + inset);
      const to = along((k + 1) / bays - inset);
      const span = Math.hypot(to[0] - from[0], to[2] - from[2]);
      // The kerb's and the rail's sides carry their height above the line, which slopes on the stairs.
      const skin: Skin = (u, y) => [WALL.rail, u, y - lerp(from[1], to[1], u / span), 0];
      rails.beam(from, to, RAIL.kerbHalf, -0.02, RAIL.kerb, MARBLE, { caps: false, skin, topFinish: [WALL.rail, 0, RAIL.kerb, 0] });
      rails.beam(from, to, RAIL.panelHalf, RAIL.kerb, RAIL.panelTop, MARBLE, {
        caps: false,
        top: false,
        // Measured from the panel's own foot, which slopes with the line.
        skin: (u, y) => [WALL.panel, u, y - (lerp(from[1], to[1], u / span) + RAIL.kerb), span],
      });
      rails.beam(from, to, RAIL.railHalf, RAIL.panelTop, RAIL.railTop, MARBLE, { caps: false, bottom: true, skin });
    }
  }
  if (ends.last !== false) {
    const a = line[line.length - 2];
    const b = line[line.length - 1];
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    post(b, { along: [(b[0] - a[0]) / length, (b[2] - a[2]) / length], slope: (b[1] - a[1]) / length });
  }
}

/** A stone ball, for the top of a pier. */
function ball(walls: Builder, x: number, y: number, z: number, radius: number, tone: Colour): void {
  const rings = 6;
  const profile: [number, number][] = [];
  for (let j = 0; j <= rings; j++) {
    const angle = (j / rings) * Math.PI;
    profile.push([Math.sin(angle) * radius, radius - Math.cos(angle) * radius]);
  }
  walls.lathe(x, y, z, profile, 10, tone);
}

/** A square pier where a balustrade ends or turns onto the stairs: coursed stone with a cap and a ball. */
function pier(walls: Builder, x: number, z: number, foot: number, top: number): void {
  const half = PIER.half;
  walls.box(x - half, foot, z - half, x + half, top, z + half, GRANITE_PALE, { skin: coursed, top: false });
  walls.box(x - half - 0.06, top, z - half - 0.06, x + half + 0.06, top + 0.09, z + half + 0.06, MARBLE, { bottom: true });
  ball(walls, x, top + 0.11, z, 0.17, MARBLE);
}

/** The plaza: a raised terrace of dressed stone with a balustrade round it, open where the stairs leave it. */
function buildPlaza(parts: GateParts, light: GateLight, posts: RailPost[]): void {
  const { y, north, south, halfWidth } = PLAZA;
  // How far a shadow reaches along x and z for each metre its caster stands above the paving.
  const reachX = -light.x / light.y;
  const reachZ = -light.z / light.y;
  // The balustrade toward the light throws a band of shadow onto the paving: along the left or the right
  // edge, and along the near or the far one.
  const sideEdge = (reachX > 0 ? -1 : 1) * (halfWidth - RAIL.inset - RAIL.railHalf) + RAIL.railTop * reachX;
  const endEdge = (reachZ > 0 ? north + RAIL.inset + RAIL.railHalf : south - RAIL.inset - RAIL.railHalf) + RAIL.railTop * reachZ;
  const gap = STAIRS.halfWidth + STAIR_WALL.half;
  const lit = (x: number, z: number) => {
    const side = litAcross(x, sideEdge, reachX > 0 ? 1 : -1);
    // The near edge has no balustrade where the stairs leave the plaza.
    const balustraded = reachZ > 0 ? clamp((Math.abs(x) - gap + 0.1) / 0.2, 0, 1) : 1;
    const end = 1 - balustraded * (1 - litAcross(z, endEdge, reachZ > 0 ? 1 : -1));
    return Math.min(side, end);
  };
  parts.paving.sheet(
    [-halfWidth - LEDGE, halfWidth + LEDGE, sideEdge - SOFT, sideEdge + SOFT, -gap - 0.1, -gap + 0.1, gap - 0.1, gap + 0.1],
    [north, south + LEDGE, endEdge - SOFT, endEdge + SOFT],
    y,
    PAVING,
    lit,
  );
  // Its walls, down into the ground, and a course of paler stone that stands a little proud along their top.
  const foot = y - 6.5;
  parts.walls.box(-halfWidth, foot, north, halfWidth, y - COPING, south, GRANITE, { skin: coursed, top: false });
  parts.walls.box(-halfWidth - LEDGE, y - COPING, north, halfWidth + LEDGE, y, south + LEDGE, GRANITE_PALE, { top: false, bottom: true });
  const inset = RAIL.inset;
  const pierAt = STAIRS.halfWidth + STAIR_WALL.half;
  balustrade(
    parts.rails,
    [
      [pierAt + 0.3, y, north + inset],
      [halfWidth - inset, y, north + inset],
      [halfWidth - inset, y, south - inset],
      [-halfWidth + inset, y, south - inset],
      [-halfWidth + inset, y, north + inset],
      [-pierAt - 0.3, y, north + inset],
    ],
    { first: false, last: false },
    posts,
  );
}

/** The stairs: two flights of steps between low walls with a balustrade on each, the landing between them, and a pier at each end of each wall. */
function buildStairs(parts: GateParts, light: GateLight, posts: RailPost[]): void {
  const half = STAIRS.halfWidth;
  const pitch = STAIRS.rise / STAIRS.run;
  const wallX = half + STAIR_WALL.half;
  // The wall toward the light throws its shadow across the steps. A point that lies `below` the line of the
  // steps' edges, where that line climbs at `slope`, is in it out to this x: the shadow's edge zigzags
  // down the stairs, farther out on each tread's back than on its front.
  const side = light.x < 0 ? -1 : 1;
  const casterX = side * (wallX - RAIL.railHalf);
  const shadowEdge = (below: number, slope: number, wallTop: number) => casterX - (light.x * (wallTop + RAIL.railTop + below)) / Math.max(0.05, light.y + light.z * slope);
  const cuts = (edge: number) => [-half, clamp(edge - SOFT, -half, half), clamp(edge + SOFT, -half, half), half];
  const lit = (x: number, edge: number) => litAcross(x, edge, -side);

  for (let flight = 0; flight < 2; flight++) {
    const base = PLAZA.y + flight * FLIGHT_RISE;
    const foot = PLAZA.north - flight * (FLIGHT_RUN + STAIRS.landing);
    const top = foot - FLIGHT_RUN;
    for (let k = 0; k < STAIRS.stepsPerFlight; k++) {
      const z = foot - k * STAIRS.run;
      const low = base + k * STAIRS.rise;
      const high = low + STAIRS.rise;
      const id = flight * STAIRS.stepsPerFlight + k;
      // The riser: its foot lies a step's rise below the line of the edges, its top on it.
      const atFoot = cuts(shadowEdge(STAIRS.rise, pitch, STAIR_WALL.top));
      const atTop = cuts(shadowEdge(0, pitch, STAIR_WALL.top));
      const footEdge = shadowEdge(STAIRS.rise, pitch, STAIR_WALL.top);
      const topEdge = shadowEdge(0, pitch, STAIR_WALL.top);
      for (let i = 0; i < 3; i++) {
        if (atFoot[i + 1] - atFoot[i] < 1e-4 && atTop[i + 1] - atTop[i] < 1e-4) continue;
        parts.steps.quad(
          [atFoot[i], low, z],
          [atFoot[i + 1], low, z],
          [atTop[i + 1], high, z],
          [atTop[i], high, z],
          STEP_STONE,
          [
            [STEP.riser, atFoot[i], 0, id],
            [STEP.riser, atFoot[i + 1], 0, id],
            [STEP.riser, atTop[i + 1], 1, id],
            [STEP.riser, atTop[i], 1, id],
          ],
          [lit(atFoot[i], footEdge), lit(atFoot[i + 1], footEdge), lit(atTop[i + 1], topEdge), lit(atTop[i], topEdge)],
        );
      }
      // The tread behind it: its front on the line, its back a rise below it. The last riser of a flight
      // leads straight onto the landing or the floor.
      if (k === STAIRS.stepsPerFlight - 1) continue;
      const back = z - STAIRS.run;
      const atFront = atTop;
      const atBack = atFoot;
      for (let i = 0; i < 3; i++) {
        if (atFront[i + 1] - atFront[i] < 1e-4 && atBack[i + 1] - atBack[i] < 1e-4) continue;
        parts.steps.quad(
          [atBack[i], high, back],
          [atFront[i], high, z],
          [atFront[i + 1], high, z],
          [atBack[i + 1], high, back],
          STEP_STONE,
          [
            [STEP.tread, atBack[i], 1, id],
            [STEP.tread, atFront[i], 0, id],
            [STEP.tread, atFront[i + 1], 0, id],
            [STEP.tread, atBack[i + 1], 1, id],
          ],
          [lit(atBack[i], footEdge), lit(atFront[i], topEdge), lit(atFront[i + 1], topEdge), lit(atBack[i + 1], footEdge)],
        );
      }
    }
    // The walls either side, their tops a little above the line of the steps' edges, their feet in the slope.
    const lineAtFoot = base + STAIRS.rise;
    const lineAtTop = lineAtFoot + FLIGHT_RUN * pitch;
    for (const sign of [-1, 1]) {
      const x = sign * wallX;
      const a: Point = [x, lineAtFoot, foot];
      const b: Point = [x, lineAtTop, top];
      parts.walls.beam(a, b, STAIR_WALL.half, -STAIR_WALL_DEPTH, STAIR_WALL.top, GRANITE, { skin: coursed, caps: false });
      // Between the piers at the wall's two ends.
      const inset = 0.6 / FLIGHT_RUN;
      const from: Point = [x, lerp(lineAtFoot, lineAtTop, flight === 0 ? 0 : inset) + STAIR_WALL.top, lerp(foot, top, flight === 0 ? 0 : inset)];
      const to: Point = [x, lerp(lineAtFoot, lineAtTop, 1 - (flight === 1 ? 0 : inset)) + STAIR_WALL.top, lerp(foot, top, 1 - (flight === 1 ? 0 : inset))];
      balustrade(parts.rails, [from, to], { first: false, last: false }, posts);
    }
  }

  // The landing, with the walls beside it as high as the upper flight's wall where it starts.
  const landingY = PLAZA.y + FLIGHT_RISE;
  const landingSouth = PLAZA.north - FLIGHT_RUN;
  const landingNorth = landingSouth - STAIRS.landing;
  const landingWall = STAIRS.rise + STAIR_WALL.top;
  const landingEdge = shadowEdge(0, 0, landingWall);
  parts.paving.sheet([-half, half, landingEdge - SOFT, landingEdge + SOFT], [landingNorth, landingSouth], landingY, PAVING, (x) => lit(x, landingEdge));
  for (const sign of [-1, 1]) {
    const x = sign * wallX;
    parts.walls.beam([x, landingY, landingNorth], [x, landingY, landingSouth], STAIR_WALL.half, -STAIR_WALL_DEPTH, landingWall, GRANITE, { skin: coursed, caps: false });
    balustrade(
      parts.rails,
      [
        [x, landingY + landingWall, landingNorth + 0.6],
        [x, landingY + landingWall, landingSouth - 0.6],
      ],
      { first: false, last: false },
      posts,
    );
    // Piers: at the foot of the stairs, either end of the landing, and the top.
    pier(parts.walls, x, PLAZA.north + RAIL.inset, PLAZA.y - 5, PLAZA.y + landingWall + PIER.top);
    pier(parts.walls, x, landingSouth - 0.3, landingY - STAIR_WALL_DEPTH, landingY + landingWall + PIER.top);
    pier(parts.walls, x, landingNorth + 0.3, landingY - STAIR_WALL_DEPTH, landingY + landingWall + PIER.top);
    pier(parts.walls, x, FLOOR.south - RAIL.inset, FLOOR.y - STAIR_WALL_DEPTH, FLOOR.y + STAIR_WALL.top + PIER.top);
  }
}

/** The paved floor at the top of the stairs and through the arch, on walls of its own, with a balustrade along its sides. Its far end is open, for the plane. */
function buildFloor(parts: GateParts, posts: RailPost[]): void {
  const { y, halfWidth, north, south } = FLOOR;
  parts.paving.sheet([-halfWidth - LEDGE, halfWidth + LEDGE], [north - LEDGE, south], y, PAVING);
  parts.walls.box(-halfWidth, y - ROCK_UNDER - 1.7, north, halfWidth, y - COPING, south, GRANITE, { skin: coursed, top: false });
  parts.walls.box(-halfWidth - LEDGE, y - COPING, north - LEDGE, halfWidth + LEDGE, y, south, GRANITE_PALE, { top: false, bottom: true });
  const inset = RAIL.inset;
  const pierAt = STAIRS.halfWidth + STAIR_WALL.half;
  for (const side of [-1, 1]) {
    balustrade(
      parts.rails,
      [
        [side * (pierAt + 0.3), y, south - inset],
        [side * (halfWidth - inset), y, south - inset],
        [side * (halfWidth - inset), y, north + inset],
      ],
      { first: false },
      posts,
    );
  }
}

/**
 * A tiled roof with a sweeping slope and upturned corners (see Roof in gate.ts, which also says how high
 * it is over any point, for the headroom under it). Each of its four slopes is a patch of its own, so
 * that the rows of tiles run straight down it. Returns the height of its top.
 */
function roof(parts: GateParts, shape: Roof): number {
  const { x: cx, z: cz, eave, halfX, halfZ, rise, lift } = shape;
  const ridgeHalf = Math.abs(halfX - halfZ);
  const alongZ = halfZ > halfX;
  const slopeLength = Math.hypot(Math.min(halfX, halfZ), rise);
  const corners: (readonly [number, number])[] = [
    [-halfX, -halfZ],
    [halfX, -halfZ],
    [halfX, halfZ],
    [-halfX, halfZ],
  ];
  const ridgeEnd = ([x, z]: readonly [number, number]): readonly [number, number] => (alongZ ? [0, Math.sign(z) * ridgeHalf] : [Math.sign(x) * ridgeHalf, 0]);

  for (let k = 0; k < 4; k++) {
    const a = corners[k];
    const b = corners[(k + 1) % 4];
    const ra = ridgeEnd(a);
    const rb = ridgeEnd(b);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ex = (b[0] - a[0]) / length;
    const ez = (b[1] - a[1]) / length;
    const point = (s: number, t: number, drop = 0): Point => {
      const x = lerp(lerp(a[0], b[0], s), lerp(ra[0], rb[0], s), t);
      const z = lerp(lerp(a[1], b[1], s), lerp(ra[1], rb[1], s), t);
      const curl = lift * (Math.exp((-s * length) / ROOF_CURL) + Math.exp((-(1 - s) * length) / ROOF_CURL)) * (1 - t) ** 2;
      return [cx + x, eave + rise * roofSweep(t) + curl - drop, cz + z];
    };
    const facing = (s: number, t: number): Point => {
      const e = 2e-3;
      // A slope that narrows to a point has no width at its top to measure across: look just below it.
      const tt = Math.min(t, 0.97);
      const p0 = point(Math.max(0, s - e), tt);
      const p1 = point(Math.min(1, s + e), tt);
      const q0 = point(s, Math.max(0, tt - e));
      const q1 = point(s, tt + e);
      const n = normalOf([0, 0, 0], [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], [q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]]);
      return n[1] >= 0 ? n : [-n[0], -n[1], -n[2]];
    };
    const columns = Math.max(8, Math.round(length / 0.42));
    const rows = 8;
    const place = (i: number, j: number, drop: number) => {
      const s = i / columns;
      const t = j / rows;
      const p = point(s, t, drop);
      const along = (p[0] - cx - a[0]) * ex + (p[2] - cz - a[1]) * ez;
      return { s, t, p, along, down: (1 - t) * slopeLength };
    };
    parts.roofs.grid(
      columns,
      rows,
      (i, j) => {
        const { s, t, p, along, down } = place(i, j, 0);
        return { p, n: facing(s, t), finish: [ROOF.tiles, along, down, 0] };
      },
      TILE,
    );
    // The underside, where the rafters show, and the board along the eave between the two.
    parts.timber.grid(
      columns,
      rows,
      (i, j) => {
        const { s, t, p, along, down } = place(i, j, ROOF_DEPTH);
        const n = facing(s, t);
        return { p, n: [-n[0], -n[1], -n[2]], finish: [TIMBER.rafters, along, down, ROUGH.wood] };
      },
      WOOD,
    );
    for (let i = 0; i < columns; i++) {
      const p = point(i / columns, 0);
      const q = point((i + 1) / columns, 0);
      parts.timber.quad([q[0], q[1] - ROOF_DEPTH - EAVE_BOARD, q[2]], [p[0], p[1] - ROOF_DEPTH - EAVE_BOARD, p[2]], [p[0], p[1] + 0.02, p[2]], [q[0], q[1] + 0.02, q[2]], LACQUER_DARK, plainTimber(ROUGH.boards));
    }
    // The ridge down the corner between this slope and the last, ending in a horn that sweeps up past the eave to a point.
    const hip: Point[] = [];
    for (let j = rows; j >= 0; j--) hip.push(point(0, j / rows));
    const out = Math.hypot(a[0], a[1]);
    const tip = hip[hip.length - 1];
    for (let j = 0; j + 1 < hip.length; j++) parts.roofs.beam(hip[j], hip[j + 1], 0.065, -0.02, 0.085, TILE, { skin: () => RIDGE, caps: false });
    parts.roofs.horn(tip, [tip[0] + (a[0] / out) * 0.42, tip[1] + 0.3, tip[2] + (a[1] / out) * 0.42], 0.065, -0.02, 0.085, TILE, RIDGE);
  }

  const top = eave + rise;
  if (ridgeHalf > 0.05) {
    // The ridge along the top. Each end sweeps up and out to a point, as the corners do.
    const from: Point = alongZ ? [cx, top, cz - ridgeHalf] : [cx - ridgeHalf, top, cz];
    const to: Point = alongZ ? [cx, top, cz + ridgeHalf] : [cx + ridgeHalf, top, cz];
    parts.roofs.beam(from, to, 0.085, -0.05, 0.16, TILE, { skin: () => RIDGE, caps: false });
    for (const [end, other] of [
      [from, to],
      [to, from],
    ]) {
      const away = Math.hypot(end[0] - other[0], end[2] - other[2]) || 1;
      const ox = (end[0] - other[0]) / away;
      const oz = (end[2] - other[2]) / away;
      parts.roofs.horn(end, [end[0] + ox * 0.5, top + 0.52, end[2] + oz * 0.5], 0.085, -0.05, 0.16, TILE, RIDGE);
    }
  }
  return top;
}

/** The finish of a roof's ridges: the tiles' glaze, smooth. */
const RIDGE: Finish = [ROOF.ridge, 0, 0, 0];

/** A round timber column. */
function column(timber: Builder, x: number, z: number, y0: number, y1: number, radius: number, tone: Colour): void {
  timber.lathe(
    x,
    y0,
    z,
    [
      [radius, 0],
      [radius, y1 - y0],
    ],
    14,
    tone,
    () => plainTimber(ROUGH.lacquer),
  );
}

/**
 * One red paper lantern hung from the origin, finished as the timber is (createTimberMaterial), for the lanterns that
 * swing in the breeze under the eaves of the booth and the pavilions (gateLanterns.ts).
 */
export function paperLanternGeometry(): THREE.BufferGeometry {
  const lantern = new Builder(plainTimber(ROUGH.lacquer));
  paperLantern(lantern, 0, 0, 0);
  return lantern.build();
}

/** A red paper lantern hung from (x, y, z): a round body that glows, gilded caps, a cord above and a tassel below. */
function paperLantern(timber: Builder, x: number, y: number, z: number): void {
  const body: [number, number][] = [
    [0.05, 0],
    [0.12, 0.04],
    [0.165, 0.12],
    [0.175, 0.2],
    [0.165, 0.28],
    [0.12, 0.36],
    [0.05, 0.4],
  ];
  const foot = y - 0.62;
  timber.lathe(x, foot, z, body, 14, LANTERN_RED, (around, up) => [TIMBER.glow, around, up, ROUGH.paper]);
  for (const at of [foot - 0.03, foot + 0.4]) {
    timber.lathe(
      x,
      at,
      z,
      [
        [0.06, 0],
        [0.06, 0.03],
        [0, 0.03],
      ],
      10,
      GOLD,
      () => plainTimber(ROUGH.gold),
    );
  }
  timber.box(x - 0.008, foot + 0.43, z - 0.008, x + 0.008, y, z + 0.008, WOOD, { top: false });
  timber.box(x - 0.02, foot - 0.25, z - 0.02, x + 0.02, foot - 0.03, z + 0.02, LACQUER, { top: false, bottom: true });
}

/** Every face of a box that stands in a room the sun does not reach (see Builder.box). */
const INDOORS = "-x+x-z+z+y-y";

/**
 * The ticket booth: a small house of red timber and plaster under a tiled roof, with a window and a counter
 * toward the way up, and a lantern either side of it. Through the window: the room, with a boarded ceiling on
 * two joists, the inside of the door, shelves of boxes along the back wall and a lantern hung over the seller.
 */
function buildBooth(parts: GateParts): void {
  const { x, z, halfWidth: hw, halfDepth: hd } = BOOTH;
  const ground = PLAZA.y;
  const floor = ground + 0.25;
  const top = ground + BOOTH_HEIGHT;
  const wall = 0.16;
  const { timber, walls } = parts;
  // A stone base, and a timber floor on it.
  walls.box(x - hw - 0.3, ground, z - hd - 0.3, x + hw + 0.3, floor, z + hd + 0.3, GRANITE_PALE);
  // The room is in the shade of its roof and walls: the sun's own shadows are far too coarse to draw the patch of
  // light the window lets in, so what faces the room takes none.
  const dark: [number, number, number, number] = [0, 0, 0, 0];
  // Planks on a level face: each corner's place across the planks and along them, metres.
  const planks = (...corners: [across: number, along: number][]): [Finish, Finish, Finish, Finish] => {
    const [a, b, c, d] = corners.map(([across, along]): Finish => [TIMBER.boards, across, along, ROUGH.wood]);
    return [a, b, c, d];
  };
  timber.quad([x - hw, floor + 0.02, z - hd], [x - hw, floor + 0.02, z + hd], [x + hw, floor + 0.02, z + hd], [x + hw, floor + 0.02, z - hd], WOOD, planks([-hd, -hw], [hd, -hw], [hd, hw], [-hd, hw]), dark);

  // Walls: red boards to the height of the counter, plaster above. The wall toward the way up has the window.
  const sill = floor + 0.62;
  const head = floor + 1.72;
  const w0 = z - 1.5;
  const w1 = z + 1.5;
  const boards = timberSkin(TIMBER.boards, ROUGH.boards, floor);
  const plaster = timberSkin(TIMBER.plaster, ROUGH.plaster, sill);
  const closed: [number, number, number, number, string][] = [
    [x + hw - wall, z - hd, x + hw, z + hd, "-x"], // the back
    [x - hw, z - hd, x + hw, z - hd + wall, "+z"], // the ends
    [x - hw, z + hd - wall, x + hw, z + hd, "-z"],
  ];
  for (const [x0, z0, x1, z1, indoors] of closed) {
    timber.box(x0, floor, z0, x1, sill, z1, LACQUER, { skin: boards, top: false, indoors });
    timber.box(x0, sill, z0, x1, top, z1, PLASTER, { skin: plaster, top: false, indoors });
  }
  // The wall toward the way up is two sheets of faces, outside and in, with nothing between them, and the hole in
  // them is a little larger than the window: its edges lie inside the window's frame and inside the counter,
  // where nothing of them can be seen. Built of boxes the wall showed hairlines where two boxes met (the end of
  // one, hidden in the wall, shares an edge with the other's face), and a face that ended a hair behind the
  // frame showed through it as a line of dots at a glancing view.
  const inset = 0.045;
  const across = [z - hd, w0 - inset, w1 + inset, z + hd];
  const heights = [floor, sill, head + inset, top];
  const from = (skin: Skin, start: number): Skin => (along, y, above) => skin(along + start, y, above);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (i === 1 && j === 1) continue; // the window
      const [z0, z1] = [across[i], across[i + 1]];
      const [y0, y1] = [heights[j], heights[j + 1]];
      const tone = j === 0 ? LACQUER : PLASTER;
      const skin = j === 0 ? boards : plaster;
      timber.wall(x - hw, z0, x - hw, z1, y0, y1, y0, y1, tone, from(skin, z0 - across[0]));
      timber.wall(x - hw + wall, z1, x - hw + wall, z0, y0, y1, y0, y1, tone, from(skin, across[3] - z1), 0);
    }
  }
  // The counter, its edge toward the walker: planks along it, a pile of tickets by the seller and a bell to ring.
  const counter = sill + 0.02;
  const c0 = x - hw - 0.4;
  const c1 = x - hw + 0.34;
  // Its edge is one plank on its side, the grain running along it.
  const edge: Skin = (along, y) => [TIMBER.boards, y - sill + 0.1, along, ROUGH.wood];
  timber.box(c0, sill - 0.06, w0 - 0.14, c1, counter, w1 + 0.14, WOOD, { skin: edge, top: false, bottom: true });
  timber.quad([c0, counter, w0 - 0.14], [c0, counter, w1 + 0.14], [c1, counter, w1 + 0.14], [c1, counter, w0 - 0.14], WOOD, planks([c0, w0], [c0, w1], [c1, w1], [c1, w0]));
  timber.box(x - hw + 0.08, counter, z - 0.78, x - hw + 0.26, counter + 0.035, z - 0.67, TICKET);
  timber.box(x - hw + 0.09, counter, z - 0.63, x - hw + 0.27, counter + 0.02, z - 0.52, TICKET_PINK);
  timber.lathe(
    x - hw - 0.2,
    counter,
    z + 0.72,
    [
      [0.055, 0],
      [0.052, 0.018],
      [0.036, 0.04],
      [0.012, 0.05],
      [0.014, 0.062],
      [0, 0.066],
    ],
    14,
    GOLD,
    () => plainTimber(ROUGH.gold),
  );
  // The window's frame. It stands a hair into the opening, so that no face of it lies in a face of the wall's.
  const proud = 0.006;
  timber.box(x - hw - 0.05, counter, w0 - 0.09, x - hw + wall + 0.02, head + 0.09, w0 + proud, LACQUER, { bottom: true });
  timber.box(x - hw - 0.05, counter, w1 - proud, x - hw + wall + 0.02, head + 0.09, w1 + 0.09, LACQUER, { bottom: true });
  timber.box(x - hw - 0.05, head - proud, w0 + proud, x - hw + wall + 0.02, head + 0.09, w1 - proud, LACQUER, { bottom: true });

  // A window of paper behind a wooden lattice in each end wall, lit from inside, and a door of dark boards at the back.
  const lattice = (u: number, v: number): Finish => [TIMBER.lattice, u, v, ROUGH.paper];
  for (const side of [-1, 1]) {
    const face = z + side * (hd + 0.012);
    const x0 = x - 0.8;
    const x1 = x + 0.8;
    const y0 = floor + 0.95;
    const y1 = floor + 1.8;
    const corners: [Point, Point, Point, Point] = side > 0 ? [[x0, y0, face], [x1, y0, face], [x1, y1, face], [x0, y1, face]] : [[x1, y0, face], [x0, y0, face], [x0, y1, face], [x1, y1, face]];
    timber.quad(...corners, PLASTER, [lattice(0, 0), lattice(1.6, 0), lattice(1.6, 0.85), lattice(0, 0.85)]);
    const f0 = Math.min(face, face + side * 0.04);
    const f1 = Math.max(face, face + side * 0.04);
    timber.box(x0 - 0.07, y0 - 0.07, f0, x1 + 0.07, y0, f1, LACQUER, { bottom: true });
    timber.box(x0 - 0.07, y1, f0, x1 + 0.07, y1 + 0.07, f1, LACQUER, { bottom: true });
    timber.box(x0 - 0.07, y0, f0, x0, y1, f1, LACQUER, { top: false });
    timber.box(x1, y0, f0, x1 + 0.07, y1, f1, LACQUER, { top: false });
    // The same window from inside the room.
    const inside = z + side * (hd - wall - 0.012);
    const within: [Point, Point, Point, Point] = side > 0 ? [[x1, y0, inside], [x0, y0, inside], [x0, y1, inside], [x1, y1, inside]] : [[x0, y0, inside], [x1, y0, inside], [x1, y1, inside], [x0, y1, inside]];
    timber.quad(...within, PLASTER, [lattice(0, 0), lattice(1.6, 0), lattice(1.6, 0.85), lattice(0, 0.85)], dark);
  }
  const door = timberSkin(TIMBER.boards, ROUGH.boards, floor);
  timber.box(x + hw, floor, z - 0.5, x + hw + 0.03, floor + 1.7, z + 0.5, LACQUER_DARK, { skin: door });
  timber.box(x + hw, floor + 1.7, z - 0.58, x + hw + 0.05, floor + 1.78, z + 0.58, LACQUER, { bottom: true });
  for (const side of [-1, 1]) timber.box(x + hw, floor, z + side * 0.54 - 0.04, x + hw + 0.05, floor + 1.7, z + side * 0.54 + 0.04, LACQUER, { top: false });
  // The door from inside, in its frame.
  const back = x + hw - wall;
  timber.box(back - 0.03, floor, z - 0.5, back, floor + 1.7, z + 0.5, LACQUER_DARK, { skin: door, indoors: INDOORS });
  timber.box(back - 0.05, floor + 1.7, z - 0.58, back, floor + 1.78, z + 0.58, LACQUER, { bottom: true, indoors: INDOORS });
  for (const side of [-1, 1]) timber.box(back - 0.05, floor, z + side * 0.54 - 0.04, back, floor + 1.7, z + side * 0.54 + 0.04, LACQUER, { top: false, indoors: INDOORS });
  // Shelves along the back wall either side of the door, with boxes of tickets and ledgers on them.
  const goods: Colour[] = [TEAL, PLASTER, LACQUER, GOLD, [0.06, 0.1, 0.3], TICKET, LACQUER_DARK, [0.1, 0.24, 0.1]];
  let nth = 0;
  for (const side of [-1, 1]) {
    const s0 = z + side * 0.85;
    const s1 = z + side * (hd - wall - 0.12);
    for (const height of [0.72, 1.2, 1.68]) {
      const shelf = floor + height;
      timber.box(back - 0.26, shelf - 0.03, Math.min(s0, s1), back, shelf, Math.max(s0, s1), WOOD, { bottom: true, indoors: INDOORS });
      // Along the shelf: boxes of several sizes, one after another with a gap here and there.
      let at = Math.min(s0, s1) + 0.06;
      while (at < Math.max(s0, s1) - 0.3) {
        const long = 0.14 + 0.11 * ((nth * 0.618) % 1);
        const tall = 0.12 + 0.2 * ((nth * 0.382 + 0.3) % 1);
        const deep = 0.14 + 0.07 * ((nth * 0.755) % 1);
        if (nth % 5 !== 3) timber.box(back - 0.03 - deep, shelf, at, back - 0.03, shelf + tall, at + long, goods[(nth * 3) % goods.length], { indoors: INDOORS });
        at += long + 0.025 + (nth % 4 === 1 ? 0.12 : 0);
        nth++;
      }
    }
  }

  // Posts at the corners, and round the top a painted beam with a plain one under it.
  for (const cx of [-1, 1]) for (const cz of [-1, 1]) column(timber, x + cx * (hw - 0.04), z + cz * (hd - 0.04), floor, top, 0.14, LACQUER);
  const band = timberSkin(TIMBER.painted, ROUGH.boards, top - 0.28);
  timber.box(x - hw - 0.09, top - 0.28, z - hd - 0.09, x + hw + 0.09, top + 0.02, z + hd + 0.09, TEAL, { skin: band, bottom: true });
  timber.box(x - hw - 0.06, top - 0.4, z - hd - 0.06, x + hw + 0.06, top - 0.28, z + hd + 0.06, LACQUER, { top: false, bottom: true });
  // The room's ceiling, of boards, on two joists that cross it from the window's wall to the back.
  const ceiling = top - 0.41;
  timber.quad([x - hw + wall, ceiling, z - hd + wall], [x + hw - wall, ceiling, z - hd + wall], [x + hw - wall, ceiling, z + hd - wall], [x - hw + wall, ceiling, z + hd - wall], WOOD, planks([-hd, -hw], [-hd, hw], [hd, hw], [hd, -hw]), dark);
  for (const side of [-1, 1]) timber.box(x - hw + wall, ceiling - 0.14, z + side * 1.2 - 0.06, x + hw - wall, ceiling, z + side * 1.2 + 0.06, LACQUER_DARK, { top: false, bottom: true, indoors: INDOORS });

  roof(parts, BOOTH_ROOF);
  // A lantern in the room, over the seller, out of the wind. The two under the eave either side of the window swing
  // in the breeze, so they are drawn apart from the masonry (gateLanterns.ts, from paperLanternGeometry).
  paperLantern(timber, x + 0.5, ceiling, z);
}

/** A stone table like a drum, in the middle of a pavilion. */
function table(walls: Builder, x: number, y: number, z: number): void {
  walls.lathe(
    x,
    y,
    z,
    [
      [0.3, 0],
      [0.34, 0.05],
      [0.23, 0.13],
      [0.21, 0.3],
      [0.26, 0.46],
      [TABLE_RADIUS - 0.04, TABLE_HEIGHT - 0.1],
      [TABLE_RADIUS, TABLE_HEIGHT - 0.07],
      [TABLE_RADIUS, TABLE_HEIGHT],
      [0, TABLE_HEIGHT],
    ],
    20,
    MARBLE,
  );
}

/**
 * The round studs on a drum stool, as the nails round a drum's skin: how many in a ring, how far over its foot and
 * under its top the two rings are, and each one's radius where it meets the drum and how far it stands out, metres.
 */
const STUDS = { count: 16, inset: 0.075, radius: 0.013, rise: 0.008 } as const;

/**
 * A stone drum stool (see STOOL in gate.ts) standing at (x, z) on what is at height y: a drum that bulges at its middle,
 * with a band cut round it near its top and its foot and a ring of round studs inside each band, as on the drums such
 * stools are carved after.
 */
function stool(walls: Builder, x: number, y: number, z: number): void {
  const { radius, bulge, height } = STOOL;
  const profile: readonly (readonly [number, number])[] = [
    [radius - 0.01, 0],
    [radius, 0.02],
    [radius - 0.006, 0.03],
    [radius + 0.008, 0.045],
    [bulge - 0.012, 0.1],
    [bulge, 0.18],
    [bulge - 0.012, 0.26],
    [radius + 0.008, height - 0.045],
    [radius - 0.006, height - 0.03],
    [radius, height - 0.02],
    [radius, height - 0.008],
    [radius - 0.008, height],
    [0, height],
  ];
  walls.lathe(x, y, z, profile, 24, MARBLE);
  // The drum's radius at a height over its foot.
  const radiusAt = (up: number) => {
    for (let k = 1; k < profile.length; k++) {
      const [r0, h0] = profile[k - 1];
      const [r1, h1] = profile[k];
      if (up <= h1) return r0 + ((r1 - r0) * (up - h0)) / Math.max(h1 - h0, 1e-6);
    }
    return radius;
  };
  // Each stud is the cap of a ball standing `rise` out of the drum and `radius` round where it meets it.
  const ball = (STUDS.radius ** 2 + STUDS.rise ** 2) / (2 * STUDS.rise);
  const spread = Math.acos((ball - STUDS.rise) / ball);
  for (const up of [STUDS.inset, height - STUDS.inset]) {
    const drum = radiusAt(up);
    for (let k = 0; k < STUDS.count; k++) {
      const around = (k / STUDS.count) * Math.PI * 2;
      const ox = Math.cos(around);
      const oz = Math.sin(around);
      // The ball's middle, inside the drum.
      const cx = x + ox * (drum + STUDS.rise - ball);
      const cz = z + oz * (drum + STUDS.rise - ball);
      walls.grid(
        8,
        2,
        (i, j) => {
          const turn = (i / 8) * Math.PI * 2;
          const tilt = (j / 2) * spread;
          // Out from the drum, tilted toward a point round it: along the drum's ring (-oz, ox) and up.
          const side = Math.sin(tilt);
          const n: Point = [Math.cos(tilt) * ox - side * Math.cos(turn) * oz, side * Math.sin(turn), Math.cos(tilt) * oz + side * Math.cos(turn) * ox];
          return { p: [cx + n[0] * ball, y + up + n[1] * ball, cz + n[2] * ball], n };
        },
        MARBLE,
      );
    }
  }
}

/**
 * A stone bench on the plaza (see BENCH in gate.ts): a slab on two blocks, its length across the way it faces, and its
 * shadow on the paving.
 */
function bench(walls: Builder, shadows: ShadowBuilder, light: GateLight, x: number, z: number, facing: number): void {
  const { halfLength, halfDepth, height } = BENCH;
  const y = PLAZA.y;
  const slab = 0.09;
  // Along the bench: square to the way someone on it faces, which is (-sin, -cos) of `facing`.
  const ax = Math.cos(facing);
  const az = -Math.sin(facing);
  const at = (along: number): Point => [x + ax * along, y, z + az * along];
  walls.beam(at(-halfLength), at(halfLength), halfDepth, height - slab, height, GRANITE_PALE, { bottom: true });
  const legs = [-1, 1].map((side) => side * (halfLength - 0.27));
  for (const middle of legs) walls.beam(at(middle - 0.08), at(middle + 0.08), halfDepth - 0.04, -0.02, height - slab, GRANITE_PALE, { top: false });
  groundShadow(shadows, light, y, [
    { x, z, low: height - slab, high: height, along: [ax, az], half: halfLength, depth: halfDepth },
    ...legs.map((middle): Caster => ({ x: x + ax * middle, z: z + az * middle, low: 0, high: height - slab, along: [ax, az], half: 0.08, depth: halfDepth - 0.04 })),
  ]);
}

/**
 * How the roof's shadow on a pavilion's base is found (see buildPavilion): how far on toward the light to look for the
 * roof and in what steps, metres, past the highest a roof's tiles stand over where the look starts; how far apart
 * the lattice it is worked out on is, metres; and where round a point the five looks are taken, in lattice steps,
 * for the map's soft edge.
 */
const ROOF_SCAN = {
  reach: 2.5,
  step: 0.05,
  lattice: 0.125,
  looks: [
    [0, 0],
    [2, 0],
    [-2, 0],
    [0, 2],
    [0, -2],
  ],
} as const;

/** An open pavilion: four red columns on a stone base under a tiled roof that comes to a gilded point, with a stone table in the middle. */
function buildPavilion(parts: GateParts, shadows: ShadowBuilder, light: GateLight, sunShadow: SunShadow, x: number, z: number, half: number, shape: Roof): void {
  const { timber, walls } = parts;
  const ground = PLAZA.y;
  const base = ground + PAVILION_BASE.height;
  const top = base + PAVILION_HEIGHT;
  const reach = half + PAVILION_BASE.margin;
  walls.box(x - reach, ground, z - reach, x + reach, base, z + reach, GRANITE_PALE, { skin: coursed });
  const at = half - PAVILION_FRAME.inset;
  // The roof's shadow on the base: the square of its eaves, moved away from the light by their height.
  const level = Math.hypot(light.x, light.z);
  const along = level / light.y;
  const eaves = shape.halfX;
  const eaveHeight = shape.eave - base;
  const shadeX = x - (light.x / level) * along * eaveHeight;
  const shadeZ = z - (light.z / level) * along * eaveHeight;
  const roofed = (px: number, pz: number) => Math.abs(px - shadeX) < eaves && Math.abs(pz - shadeZ) < eaves;
  for (const cx of [-1, 1]) {
    for (const cz of [-1, 1]) {
      // Each column stands on a round stone foot.
      walls.lathe(
        x + cx * at,
        base,
        z + cz * at,
        [
          [0.24, 0],
          [0.24, 0.06],
          [0.19, 0.12],
          [0, 0.12],
        ],
        12,
        MARBLE,
      );
      column(timber, x + cx * at, z + cz * at, base + 0.1, top, 0.15, LACQUER);
      // Its shadow across the base, from its foot to where the roof's shadow takes over (the sun draws that one,
      // softly: the column's fades out into it).
      const px = x + cx * at;
      const pz = z + cz * at;
      if (roofed(px, pz)) continue;
      let height = 0;
      while (height < top - base && !roofed(px - (light.x / level) * along * height, pz - (light.z / level) * along * height)) height += 0.02;
      if (height > 0.5) {
        castShadow(shadows, light, px, pz, base, [
          [0, 0.15],
          [height - 0.4, 0.15],
          [height + 0.05, 0.15, 0],
        ]);
      }
    }
  }
  const beam = at + PAVILION_FRAME.half;
  const inner = at - PAVILION_FRAME.half;
  const under = top - PAVILION_FRAME.depth;
  const band = timberSkin(TIMBER.painted, ROUGH.boards, top - 0.28);
  // A ring of beams between the columns' heads: painted outside over a plain red one set in a little, and plain
  // red underneath. Inside it the roof is open to its rafters.
  timber.box(x - beam, top - 0.28, z - beam, x + beam, top + 0.02, z + beam, TEAL, { skin: band, top: false });
  const set = beam - 0.03;
  timber.box(x - set, under, z - set, x + set, top - 0.28, z + set, LACQUER, { top: false });
  for (const side of [-1, 1]) {
    const z0 = Math.min(side * inner, side * set);
    const z1 = Math.max(side * inner, side * set);
    timber.quad([x - set, under, z + z0], [x + set, under, z + z0], [x + set, under, z + z1], [x - set, under, z + z1], LACQUER);
    timber.quad([x + z0, under, z - inner], [x + z1, under, z - inner], [x + z1, under, z + inner], [x + z0, under, z + inner], LACQUER);
  }
  // The ring's inner faces: plain red to the columns' heads, then a painted band like the one outside, then dark
  // timber up to the rafters, which rise toward the corners.
  const inside = timberSkin(TIMBER.painted, ROUGH.boards, top - 0.02);
  const rafters = (px: number, pz: number) => (roofHeight(shape, px, pz) ?? shape.eave) - ROOF_DEPTH + 0.02;
  const corners: [number, number][] = [
    [-inner, -inner],
    [inner, -inner],
    [inner, inner],
    [-inner, inner],
  ];
  const LENGTHS = 8;
  for (let k = 0; k < 4; k++) {
    const [ax, az] = corners[k];
    const [bx, bz] = corners[(k + 1) % 4];
    for (let i = 0; i < LENGTHS; i++) {
      const px = x + lerp(ax, bx, i / LENGTHS);
      const pz = z + lerp(az, bz, i / LENGTHS);
      const qx = x + lerp(ax, bx, (i + 1) / LENGTHS);
      const qz = z + lerp(az, bz, (i + 1) / LENGTHS);
      const along = ((2 * inner) / LENGTHS) * i;
      const lengthways: Skin = (a, y, t) => inside(along + a, y, t);
      timber.wall(px, pz, qx, qz, under, top - 0.02, under, top - 0.02, LACQUER);
      timber.wall(px, pz, qx, qz, top - 0.02, top + 0.28, top - 0.02, top + 0.28, TEAL, lengthways);
      timber.wall(px, pz, qx, qz, top + 0.28, rafters(px, pz), top + 0.28, rafters(qx, qz), LACQUER_DARK);
    }
  }
  const apex = roof(parts, shape);
  // The finial: gilded, a neck and two balls, the upper one drawn to a point.
  timber.lathe(
    x,
    apex - 0.12,
    z,
    [
      [0.2, 0],
      [0.22, 0.1],
      [0.1, 0.2],
      [0.09, 0.26],
      [0.17, 0.34],
      [0.19, 0.42],
      [0.15, 0.5],
      [0.06, 0.56],
      [0.1, 0.63],
      [0.09, 0.7],
      [0.02, 0.84],
      [0, 0.9],
    ],
    14,
    GOLD,
    () => plainTimber(ROUGH.gold),
  );
  table(walls, x, base, z);
  // The stools round it, and the shadows of the table and the stools across the base where the roof's does not
  // already fall. The sun's shadow map draws that one, softly, and smaller than the eaves' outline cast down, by
  // how it reads the base (see SunShadow): from `lift` over it, and only where the roof stands more than `depth`
  // nearer the light than that. Each point is shaded as the map's filter takes it, from five looks a little apart
  // (see ROOF_SCAN).
  const stools = STOOLS.filter((seat) => Math.abs(seat.x - x) < half && Math.abs(seat.z - z) < half);
  for (const seat of stools) stool(walls, seat.x, base, seat.z);
  const roofShades = (px: number, pz: number, ground = base): boolean => {
    // Where the map reads the point from, `depth` along the way toward the light, and on toward the light from there:
    // as the biases stand that is above the eaves and the beams, so that wherever it is under the tiles, the roof is
    // between it and the sun.
    const fromX = px + light.x * sunShadow.depth;
    const fromY = ground + sunShadow.lift + light.y * sunShadow.depth;
    const fromZ = pz + light.z * sunShadow.depth;
    for (let t = 0; t <= ROOF_SCAN.reach; t += ROOF_SCAN.step) {
      const tiles = roofHeight(shape, fromX + light.x * t, fromZ + light.z * t);
      if (tiles !== null && fromY + light.y * t <= tiles) return true;
    }
    return false;
  };
  // Worked out on a lattice over the base and its margin, then taken from the four lattice points round a point.
  const span = half + PAVILION_BASE.margin;
  const cells = Math.ceil((2 * span) / ROOF_SCAN.lattice);
  const shaded = new Float32Array((cells + 1) * (cells + 1));
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) shaded[j * (cells + 1) + i] = roofShades(x - span + i * ROOF_SCAN.lattice, z - span + j * ROOF_SCAN.lattice) ? 1 : 0;
  const lattice = (i: number, j: number) => shaded[Math.min(cells, Math.max(0, j)) * (cells + 1) + Math.min(cells, Math.max(0, i))];
  const sunlit = (px: number, pz: number): number => {
    const u = (px - x + span) / ROOF_SCAN.lattice;
    const v = (pz - z + span) / ROOF_SCAN.lattice;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    let shade = 0;
    for (const [oi, oj] of ROOF_SCAN.looks) {
      const a = lattice(i + oi, j + oj) * (1 - fu) + lattice(i + oi + 1, j + oj) * fu;
      const b = lattice(i + oi, j + oj + 1) * (1 - fu) + lattice(i + oi + 1, j + oj + 1) * fu;
      shade += a * (1 - fv) + b * fv;
    }
    return 1 - shade / ROOF_SCAN.looks.length;
  };
  groundShadow(
    shadows,
    light,
    base,
    [
      { x, z, low: 0, high: 0.05, radius: 0.34 },
      { x, z, low: 0.05, high: 0.46, radius: 0.24 },
      { x, z, low: 0.46, high: TABLE_HEIGHT - 0.1, radius: 0.42 },
      { x, z, low: TABLE_HEIGHT - 0.1, high: TABLE_HEIGHT, radius: TABLE_RADIUS },
      ...stools.flatMap((seat): Caster[] => [
        { x: seat.x, z: seat.z, low: 0, high: STOOL.height, radius: STOOL.radius + 0.004 },
        { x: seat.x, z: seat.z, low: 0.1, high: 0.26, radius: STOOL.bulge - 0.006 },
      ]),
    ],
    sunlit,
  );
  // On the table, what stands on it casts its shadow kept out of the roof's there as on the base, looked for from the
  // table's top: a tea set where someone sits over tea, and the board where a game of chess is under way
  // (gateChess.ts).
  const tableTop = base + TABLE_HEIGHT;
  const sunlitOnTable = (px: number, pz: number) => {
    let shaded = 0;
    for (const [oi, oj] of ROOF_SCAN.looks) if (roofShades(px + oi * ROOF_SCAN.lattice, pz + oj * ROOF_SCAN.lattice, tableTop)) shaded++;
    return 1 - shaded / ROOF_SCAN.looks.length;
  };
  const drinker = PEOPLE.find((person) => person.sits !== undefined && Math.abs(person.x - x) < half && Math.abs(person.z - z) < half && !isChessPlayer(person.sits));
  if (drinker) teaSet(parts.timber, shadows, light, x, z, tableTop, Math.atan2(drinker.z - z, drinker.x - x), sunlitOnTable);
  if (PAVILIONS[CHESS.pavilion].x === x && PAVILIONS[CHESS.pavilion].z === z) {
    groundShadow(shadows, light, tableTop, [{ x, z, low: 0, high: CHESS.thick, along: CHESS_ALONG, half: CHESS.long, depth: CHESS.half }], sunlitOnTable, 0.004);
  }
}

/** Whether the stool `seat` (STOOLS) is one of the chess players' (CHESS). */
const isChessPlayer = (seat: number) => seat === CHESS.red || seat === CHESS.black;

/**
 * The tea set on a pavilion's table, as for gongfu tea, sizes in metres: a dark wooden tray (`tray`, half its length
 * and its depth, and its height) with three little cups and a round purple-clay teapot on it, and a fourth cup,
 * poured, at the table's edge before the one sitting there. Real ones are this small; the cone-and-ball people do
 * not hold them.
 */
const TEA = {
  tray: { half: 0.17, depth: 0.105, height: 0.022, out: 0.2 },
  /** The teapot on the tray: how far along the tray from its middle, and how its body is turned on the lathe. */
  pot: { along: -0.06, rim: 0.03 },
  /** The cups: how far along the tray, how far out from the table's middle the poured one stands, and how full it is. */
  cups: [0.045, 0.095, 0.14],
  poured: { out: 0.43, aside: 0.07, fill: 0.024 },
} as const;
/** The colours of the tea set: purple clay, white porcelain, tea and dark rosewood (linear RGB). */
const ZISHA: Colour = [0.1, 0.042, 0.032];
const PORCELAIN: Colour = [0.72, 0.73, 0.7];
const TEA_COLOUR: Colour = [0.2, 0.085, 0.018];
const ROSEWOOD: Colour = [0.07, 0.035, 0.02];
/** How rough each is: fired clay a little burnished, glazed porcelain, the tea, oiled wood. */
const TEA_ROUGH = { clay: 0.5, porcelain: 0.22, tea: 0.08, wood: 0.55 } as const;

/** A teacup's shape on the lathe, outside up from its foot ring, over its lip and down inside it, metres. */
const CUP: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.013, 0],
  [0.014, 0.005],
  [0.012, 0.006],
  [0.015, 0.008],
  [0.021, 0.02],
  [0.025, 0.031],
  [0.0255, 0.034],
  [0.0238, 0.0345],
  [0.0225, 0.03],
  [0.0185, 0.018],
  [0.011, 0.01],
  [0, 0.009],
];

/** The cup's radius inside it at a height over its foot, for the tea's surface. */
function cupInside(up: number): number {
  // Down the inside of the lip: the last points of CUP from the lip inward.
  const inside = CUP.slice(8);
  for (let k = 1; k < inside.length; k++) {
    const [r0, h0] = inside[k - 1];
    const [r1, h1] = inside[k];
    if (up <= h0 && up >= h1) return r1 + ((r0 - r1) * (up - h1)) / Math.max(h0 - h1, 1e-6);
  }
  return 0;
}

/**
 * A tube of `sides` round a path that lies in one upright plane, for a teapot's spout and handle: `along(t)` is the
 * middle of the tube at t from 0 to 1, `side` the level way square to the plane, and `radius(t)` how thick the tube is
 * there, along `side` and in the plane (a handle can be flatter one way than the other). The end at t = 1 is closed
 * with `end`'s colour, as the dark inside of a spout seen down it.
 */
function tube(
  builder: Builder,
  along: (t: number) => Point,
  side: Point,
  radius: (t: number) => readonly [number, number],
  steps: number,
  sides: number,
  tone: Colour,
  finish: Finish,
  end?: Colour,
): void {
  const ahead = (t: number): Point => {
    const a = along(Math.max(0, t - 0.01));
    const b = along(Math.min(1, t + 0.01));
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
    return [(b[0] - a[0]) / length, (b[1] - a[1]) / length, (b[2] - a[2]) / length];
  };
  // Square to the path in its plane.
  const inPlane = (t: number): Point => {
    const f = ahead(t);
    return [side[1] * f[2] - side[2] * f[1], side[2] * f[0] - side[0] * f[2], side[0] * f[1] - side[1] * f[0]];
  };
  const ring = (t: number, i: number, scale = 1): { p: Point; n: Point } => {
    const centre = along(t);
    const up = inPlane(t);
    const angle = (i / sides) * Math.PI * 2;
    const [across, high] = radius(t);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return {
      p: [centre[0] + (side[0] * c * across + up[0] * s * high) * scale, centre[1] + (side[1] * c * across + up[1] * s * high) * scale, centre[2] + (side[2] * c * across + up[2] * s * high) * scale],
      n: [side[0] * c + up[0] * s, side[1] * c + up[1] * s, side[2] * c + up[2] * s],
    };
  };
  builder.grid(sides, steps, (i, j) => ({ ...ring(j / steps, i), finish }), tone);
  if (end) {
    const n = ahead(1);
    builder.grid(sides, 1, (i, j) => ({ p: ring(1, i, j).p, n, finish }), end);
  }
}

/**
 * The tea set (see TEA) on the table at (x, z) whose top is at height `top`, laid out toward the one sitting at it,
 * who is `toward` round from the table's middle (radians from +x toward +z), with its shadows on the table.
 * `sunlit` keeps them out of where the roof already shades the table.
 */
function teaSet(timber: Builder, shadows: ShadowBuilder, light: GateLight, x: number, z: number, top: number, toward: number, sunlit: (x: number, z: number) => number): void {
  const ox = Math.cos(toward);
  const oz = Math.sin(toward);
  // Along the tray: square to the way out toward the sitter.
  const ax = -oz;
  const az = ox;
  const trayX = x + ox * TEA.tray.out;
  const trayZ = z + oz * TEA.tray.out;
  const on = (along: number, out = 0): [number, number] => [trayX + ax * along + ox * out, trayZ + az * along + oz * out];
  const wood: Finish = [TIMBER.plain, 0, 0, TEA_ROUGH.wood];
  const { half, depth, height } = TEA.tray;
  timber.beam([trayX - ax * half, top, trayZ - az * half], [trayX + ax * half, top, trayZ + az * half], depth, 0, height, ROSEWOOD, { skin: () => wood, bottom: false });
  // Its rim, a little proud of the slatted top it drains through.
  for (const side of [-1, 1]) {
    const [rx, rz] = on(0, side * (depth - 0.008));
    timber.beam([rx - ax * half, top, rz - az * half], [rx + ax * half, top, rz + az * half], 0.008, height, height + 0.006, ROSEWOOD, { skin: () => wood });
  }
  for (let k = -3; k <= 3; k++) {
    const [sx, sz] = on((k * (half - 0.02)) / 3.5);
    timber.beam([sx - ox * (depth - 0.016), top, sz - oz * (depth - 0.016)], [sx + ox * (depth - 0.016), top, sz + oz * (depth - 0.016)], 0.0035, height, height + 0.0025, ROSEWOOD, { skin: () => wood });
  }
  const trayTop = top + height + 0.0025;

  // The teapot: a round body of purple clay on a low foot, its lid and knob, a spout that rises toward the cups and a
  // loop of a handle behind.
  const clay: Finish = [TIMBER.plain, 0, 0, TEA_ROUGH.clay];
  const [px, pz] = on(TEA.pot.along);
  timber.lathe(
    px,
    trayTop,
    pz,
    [
      [0, 0],
      [0.03, 0],
      [0.032, 0.004],
      [0.047, 0.009],
      [0.058, 0.019],
      [0.063, 0.032],
      [0.061, 0.045],
      [0.053, 0.057],
      [0.04, 0.066],
      [TEA.pot.rim + 0.003, 0.07],
      [TEA.pot.rim, 0.071],
      [TEA.pot.rim - 0.001, 0.073],
      [0.022, 0.078],
      [0.012, 0.081],
      [0.008, 0.082],
      [0.009, 0.087],
      [0.007, 0.092],
      [0, 0.093],
    ],
    24,
    ZISHA,
    () => clay,
  );
  // The spout leaves the body toward the cups, along the tray, and turns up.
  const spoutAt = (t: number): Point => {
    const reach = 0.052 + 0.058 * t;
    const rise = 0.03 + 0.045 * t * t;
    return [px + ax * reach, trayTop + rise, pz + az * reach];
  };
  const square: Point = [ox, 0, oz];
  tube(timber, spoutAt, square, (t) => [0.0125 - 0.0075 * t, 0.0125 - 0.0075 * t], 8, 8, ZISHA, clay, [ZISHA[0] * 0.25, ZISHA[1] * 0.25, ZISHA[2] * 0.25]);
  // The handle: a loop from the shoulder round to low on the body, its ends inside it.
  const handleAt = (t: number): Point => {
    const angle = Math.PI * (0.02 + 0.96 * t);
    const reach = 0.045 + 0.045 * Math.sin(angle);
    return [px - ax * reach, trayTop + 0.036 + 0.022 * Math.cos(angle), pz - az * reach];
  };
  tube(timber, handleAt, square, () => [0.0055, 0.0065], 12, 6, ZISHA, clay);

  // The cups, three upturned on the tray and one poured at the table's edge.
  const porcelain: Finish = [TIMBER.plain, 0, 0, TEA_ROUGH.porcelain];
  const cups: [number, number, number][] = TEA.cups.map((along) => [...on(along), trayTop] as [number, number, number]);
  const poured: [number, number] = [x + ox * TEA.poured.out + ax * TEA.poured.aside, z + oz * TEA.poured.out + az * TEA.poured.aside];
  cups.push([...poured, top]);
  for (const [cx, cz, cy] of cups) timber.lathe(cx, cy, cz, CUP, 20, PORCELAIN, () => porcelain);
  const fill = cupInside(TEA.poured.fill);
  timber.lathe(poured[0], top, poured[1], [[fill, TEA.poured.fill], [0, TEA.poured.fill]], 20, TEA_COLOUR, () => [TIMBER.plain, 0, 0, TEA_ROUGH.tea]);

  // Their shadows: the tray's and the poured cup's on the table, and the pot's and the other cups' on the tray, kept
  // to the tray.
  groundShadow(
    shadows,
    light,
    top,
    [
      { x: trayX, z: trayZ, low: 0, high: height + 0.006, along: [ax, az], half, depth },
      { x: poured[0], z: poured[1], low: 0, high: 0.034, radius: 0.022 },
    ],
    sunlit,
  );
  const onTray = (qx: number, qz: number) => Math.abs((qx - trayX) * ax + (qz - trayZ) * az) < half - 0.004 && Math.abs((qx - trayX) * ox + (qz - trayZ) * oz) < depth - 0.004;
  groundShadow(
    shadows,
    light,
    trayTop,
    [
      { x: px, z: pz, low: 0, high: 0.07, radius: 0.058 },
      { x: px, z: pz, low: 0.07, high: 0.093, radius: 0.012 },
      ...cups.slice(0, -1).map(([cx, cz]): Caster => ({ x: cx, z: cz, low: 0, high: 0.034, radius: 0.022 })),
    ],
    (qx, qz) => (onTray(qx, qz) ? sunlit(qx, qz) : 0),
    0.002,
  );
}

/** A stone lantern on a post, as tall as a person: a lamp of lit paper between four little posts under a cap that comes to a point. */
function buildLantern(parts: GateParts, shadows: ShadowBuilder, light: GateLight, x: number, z: number): void {
  const { walls, timber } = parts;
  const y = standingAt(x, z);
  // Its shadow, on the plaza (the floor through the arch is in the mountain's). It is square, and the light comes
  // at a slant to its sides, so its shadow is wider than it is.
  if (z > PLAZA.north) {
    const level = Math.hypot(light.x, light.z) || 1;
    const wider = (Math.abs(light.x) + Math.abs(light.z)) / level;
    const profile: [number, number][] = [
      [0, LANTERN_HALF],
      [0.1, LANTERN_HALF],
      [0.1, 0.15],
      [0.66, 0.11],
      [0.66, 0.22],
      [0.73, 0.22],
      [0.73, 0.17],
      [0.98, 0.17],
      [0.98, 0.25],
      [LANTERN_CAP.eave, LANTERN_CAP.half],
      [LANTERN_CAP.ridge, LANTERN_CAP.knob],
      [LANTERN_CAP.tip, 0],
    ];
    castShadow(
      shadows,
      light,
      x,
      z,
      y,
      profile.map(([height, half]) => [height, half * wider] as const),
    );
  }
  walls.box(x - LANTERN_HALF, y, z - LANTERN_HALF, x + LANTERN_HALF, y + 0.1, z + LANTERN_HALF, GRANITE_PALE);
  walls.taper(x, z, y + 0.1, 0.15, y + 0.66, 0.11, GRANITE_PALE);
  walls.box(x - 0.22, y + 0.66, z - 0.22, x + 0.22, y + 0.73, z + 0.22, GRANITE_PALE, { bottom: true });
  for (const cx of [-1, 1]) for (const cz of [-1, 1]) walls.box(x + cx * 0.15 - 0.03, y + 0.73, z + cz * 0.15 - 0.03, x + cx * 0.15 + 0.03, y + 0.98, z + cz * 0.15 + 0.03, GRANITE_PALE, { top: false });
  timber.box(x - 0.13, y + 0.74, z - 0.13, x + 0.13, y + 0.97, z + 0.13, PAPER_GLOW, { skin: (u, v) => [TIMBER.glow, u, v - (y + 0.74), ROUGH.paper], top: false });
  walls.box(x - 0.25, y + 0.98, z - 0.25, x + 0.25, y + LANTERN_CAP.eave, z + 0.25, GRANITE_PALE, { bottom: true });
  walls.taper(x, z, y + LANTERN_CAP.eave, LANTERN_CAP.half, y + LANTERN_CAP.ridge, LANTERN_CAP.knob, GRANITE_PALE);
  walls.taper(x, z, y + LANTERN_CAP.ridge, LANTERN_CAP.knob, y + LANTERN_CAP.tip, 0, GRANITE_PALE);
}

/** How far in each step of the censer's plinth is bevelled along its top edges, metres. */
const PLINTH_BEVEL = 0.03;

/**
 * The censer's plinth (CENSER in gate.ts): two steps of granite, each an octagon with a side facing each way along
 * and across the plaza and its top edges bevelled, the upper standing on the lower. The bronze is gateCenser.ts's.
 */
function buildCenserPlinth(parts: GateParts): void {
  const { walls } = parts;
  // A corner of an octagon `apothem` from its middle to the middle of each side, at height y: the corners lie an
  // eighth of a turn apart, half of that either side of each side's middle.
  const at = (apothem: number, k: number, y: number): Point => {
    const angle = Math.PI / 8 + (k * Math.PI) / 4;
    const out = apothem / Math.cos(Math.PI / 8);
    return [CENSER.x + out * Math.cos(angle), y, CENSER.z + out * Math.sin(angle)];
  };
  let foot = PLAZA.y;
  CENSER.steps.forEach((step, i) => {
    const top = PLAZA.y + step.top;
    const above = CENSER.steps[i + 1];
    const inner = step.apothem - PLINTH_BEVEL;
    for (let k = 0; k < 8; k++) {
      // Its side, then the bevel along the top of it, each going round anticlockwise as seen from outside.
      walls.quad(at(step.apothem, k + 1, foot), at(step.apothem, k, foot), at(step.apothem, k, top - PLINTH_BEVEL), at(step.apothem, k + 1, top - PLINTH_BEVEL), GRANITE);
      walls.quad(at(step.apothem, k + 1, top - PLINTH_BEVEL), at(step.apothem, k, top - PLINTH_BEVEL), at(inner, k, top), at(inner, k + 1, top), GRANITE);
      // Its top: a ring out from the foot of the step above, or, on the top step, the whole octagon.
      if (above) walls.quad(at(inner, k + 1, top), at(inner, k, top), at(above.apothem, k, top), at(above.apothem, k + 1, top), GRANITE);
      else walls.triangle([CENSER.x, top, CENSER.z], at(inner, k + 1, top), at(inner, k, top), GRANITE);
    }
    foot = top;
  });
}

/** Builds everything, lit from `light`. `posts` are the balustrades' posts in their straight runs, for what is tied to them. */
export function buildGate(light: GateLight, sunShadow: SunShadow): Record<keyof GateParts, THREE.BufferGeometry> & { shadows: THREE.BufferGeometry; triangles: number; posts: RailPost[] } {
  const parts: GateParts = {
    paving: new Builder(),
    steps: new Builder(),
    walls: new Builder(),
    // What of a balustrade is given no finish of its own (the tops of its rails, the caps' tops, the buds) is a
    // metre above its foot, clear of the damp there.
    rails: new Builder([WALL.rail, 0, 1, 0]),
    timber: new Builder(plainTimber(ROUGH.lacquer)),
    roofs: new Builder(),
  };
  const posts: RailPost[] = [];
  buildPlaza(parts, light, posts);
  buildStairs(parts, light, posts);
  buildFloor(parts, posts);
  buildBooth(parts);
  const shadows = new ShadowBuilder();
  PAVILIONS.forEach((pavilion, i) => buildPavilion(parts, shadows, light, sunShadow, pavilion.x, pavilion.z, pavilion.half, PAVILION_ROOFS[i]));
  for (const lantern of LANTERNS) buildLantern(parts, shadows, light, lantern.x, lantern.z);
  // The benches at the back of the plaza (the stools are the pavilions').
  for (const seat of BENCHES) bench(parts.walls, shadows, light, seat.x, seat.z, seat.facing);
  buildCenserPlinth(parts);
  const triangles = Object.values(parts).reduce((sum, part) => sum + part.triangles, 0);
  return {
    paving: parts.paving.build(),
    steps: parts.steps.build(),
    walls: parts.walls.build(),
    rails: parts.rails.build(),
    timber: parts.timber.build(),
    roofs: parts.roofs.build(),
    shadows: shadows.build(),
    triangles,
    posts,
  };
}
