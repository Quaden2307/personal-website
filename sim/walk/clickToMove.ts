/**
 * Roblox's Click to Move, as plain arithmetic: where a click on the view lands on the walk, a way across the floor to
 * it, and the walker led along that way, one waypoint after another. In Roblox it is a choice in the settings menu
 * ("Movement Mode: Click to Move", "Tap to Move" on a phone), and its own PlayerModule does it
 * (ClickToMoveController.lua and ClickToMoveDisplay.lua), with PathfindingService finding the way. The numbers here
 * are theirs, at 28 cm to a stud:
 *
 * - On a computer it is the right mouse button, down and up again within a quarter of a second and moved less than
 *   5 pixels (a longer press or a drag turns the view); on a touch screen, a tap. The keys still walk: W, A, S, D and
 *   the up and down arrows let go of the way at once, and a jump does not.
 * - A click on a wall walks to the floor 1.5 studs out from it, as Roblox's casts down 50 studs from there to find
 *   it; with no floor within that, there is no way.
 * - The way goes by waypoints 4 studs apart, PathfindingService's spacing. The walker counts one as reached once
 *   they are past a line through it square to the way, or short of it by less than 1 stud or a sixteenth of their
 *   speed toward it in a second, whichever is more; and they walk straight at the next.
 * - A waypoint not reached within 8 seconds ends the walk there, as one that has no way.
 * - The way is shown by a dot on every second waypoint, none within 3 studs of its end, each 1.5 studs across near
 *   the camera and up to 2.5 times that further off, and a marker over its end that bobs; each dot goes as the
 *   walker passes its waypoint. A click with no way to it shakes a marker where it landed, and the walker shakes
 *   their head.
 *
 * The way is found on a grid over the walk's floor (WalkToPlane.floor), keeping Roblox's 2 studs of room from every
 * edge (its AgentRadius), by A* with the walk's step (WALK.maxStep) as the most the floor may rise or fall from one
 * point to the next, then straightened from corner to corner where the floor allows.
 *
 * Plain arithmetic, so the checks run it without a browser (tools/sim-verify/flight-check.mjs): it imports nothing at
 * run time.
 */
import type { SolidBox, Vec3Tuple, WalkToPlane } from "../core/types";

/** Metres to one of Roblox's studs (motion.ts STUD). */
const STUD = 0.28;

/** Roblox's Click to Move, in metres and seconds. */
export const CLICK_TO_MOVE = {
  /** A right click that walks: down and up again within this long (s), moving less than this far (px). */
  clickTime: 0.25,
  clickSlop: 5,
  /** A click on a wall walks to the floor this far out from it (m), 1.5 studs, if there is floor there no further below than `wallDrop`: Roblox's looks 50 studs down. */
  offWall: 1.5 * STUD,
  wallDrop: 50 * STUD,
  /** How far along the view a click is looked for (m). Roblox's looks 1000 studs; the walk is nowhere that long. */
  reach: 200,
  /** A waypoint counts as reached this far short of it (m), or a sixteenth of a second's speed toward it if more. */
  reached: 1 * STUD,
  reachedPerSpeed: 0.0625,
  /** A waypoint not reached in this long ends the walk as one with no way (s): Roblox's UnreachableWaypointTimeout. */
  timeout: 8,
  /** The trail: a dot on every DOT_EVERY-th waypoint, none within DOT_END of the end (m). */
  dotEvery: 2,
  dotEnd: 3 * STUD,
  /** A dot is this wide (m) within DOT_NEAR of the camera, growing to DOT_GROW times that from DOT_FAR on. */
  dotSize: 1.5 * STUD,
  dotGrow: 2.5,
  dotNear: 10 * STUD,
  dotFar: 100 * STUD,
  /** The marker over the end bobs up by half its height and down again, this long each way (s). */
  bob: 0.5,
  bobRise: 0.5,
  /**
   * A marker where a click with no way landed shakes: still for one beat of this long (s), out to one side by a tenth
   * of its width and tilted 10 degrees about its tip in half a beat, from side to side four times there and back,
   * a beat each way, darkening to 0.75 at each far side, back in half a beat, still for a beat, and gone: 1.375 s.
   */
  shake: 0.125,
  shakeSide: 0.1,
  shakeTilt: 10,
  shakeShade: 0.75,
  shakes: 4,
  failed: 1.375,
} as const;

/** The grid ways are found on, and how they keep clear of edges. */
export const WAY = {
  /** The grid's spacing (m). */
  cell: 0.2,
  /**
   * Room a way keeps on every side, measured to the grid's points (m): Roblox's AgentRadius, 2 studs. The floor is only
   * known at the grid's points, so an edge may be up to a cell nearer than the nearest point without floor: this
   * leaves the walker (WALK.radius, 0.3 m) clear of every edge all the same.
   */
  room: 2 * STUD,
  /** Waypoints this far apart at most (m): PathfindingService's WaypointSpacing, 4 studs. */
  spacing: 4 * STUD,
  /** Where a click lands where nobody may stand (on a table, against a wall), the way goes to the nearest place within this far of it where somebody may (m). */
  nearGoal: 2.5,
  /** Likewise where the walker stands now, close by a wall or on top of something (m). */
  nearStart: 1.5,
  /** A search gives up, finding no way, once it has asked the floor at this many places. */
  most: 60000,
  /** How much the search overstates the distance left, to go straight at the goal across open floor (A*'s heuristic weight). */
  eager: 1.2,
} as const;

/** A point of a way, on the floor (m, world space). */
export interface WayPoint {
  x: number;
  y: number;
  z: number;
}

/** What a way is found across: the walk's floor, and what hangs over it (WalkToPlane.floor, WalkToPlane.headroom). */
export type WayGround = Pick<WalkToPlane, "floor" | "headroom">;

/** The walker's measures that a way must suit: the most the floor may rise or fall in a step, and their height (WALK). */
export interface WayBody {
  maxStep: number;
  height: number;
}

/** The grid points within WAY.room of a point of the grid, as steps along the grid. */
const ROOM: readonly (readonly [number, number])[] = (() => {
  const reach = Math.floor(WAY.room / WAY.cell + 1e-9);
  const points: [number, number][] = [];
  for (let i = -reach; i <= reach; i++) {
    for (let j = -reach; j <= reach; j++) if ((i * i + j * j) * WAY.cell * WAY.cell <= WAY.room * WAY.room + 1e-9) points.push([i, j]);
  }
  return points;
})();

/** The eight steps from a point of the grid to its neighbours, and how long each is in steps. */
const NEIGHBOURS: readonly (readonly [number, number, number])[] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/**
 * A grid point's key in the maps, counted from the grid's own middle (FloorGrid): i and j each within REACH steps of
 * it, so that the key is a small whole number, which a browser's maps keep fastest. Further off there is no floor.
 */
const REACH = 2047;
const keyOf = (i: number, j: number) => (i + REACH + 1) * 4096 + (j + REACH + 1);

/**
 * The walk's floor as a grid, asked once at each point it is needed at: whether there is room for a way at a point of
 * the grid (`open`: the floor's height there, or NaN), and whether the straight line between two points keeps room
 * all along it (`clear`). `asked` counts the places the floor has been asked about.
 */
export class FloorGrid {
  asked = 0;
  private readonly heights = new Map<number, number>();
  private readonly rooms = new Map<number, number>();
  private readonly ground: WayGround;
  private readonly body: WayBody;
  /** The grid's middle, in steps of the grid from the world's: near where the way is looked for. */
  readonly i0: number;
  readonly j0: number;

  /** A grid about (x, z): the floor is asked about within WAY.cell × 2047 of it. */
  constructor(ground: WayGround, body: WayBody, x: number, z: number) {
    this.ground = ground;
    this.body = body;
    this.i0 = Math.round(x / WAY.cell);
    this.j0 = Math.round(z / WAY.cell);
  }

  /** The floor's height at grid point (i, j), counted from the grid's middle, or NaN where there is none. */
  height(i: number, j: number): number {
    if (i < -REACH || i > REACH || j < -REACH || j > REACH) return NaN;
    const key = keyOf(i, j);
    let height = this.heights.get(key);
    if (height === undefined) {
      this.asked++;
      height = this.ground.floor((i + this.i0) * WAY.cell, (j + this.j0) * WAY.cell) ?? NaN;
      this.heights.set(key, height);
    }
    return height;
  }

  /** The floor's height at grid point (i, j) if a way may pass there (floor all round it within a step, and room for the walker's head), else NaN. */
  open(i: number, j: number): number {
    const key = keyOf(i, j);
    let room = this.rooms.get(key);
    if (room === undefined) {
      room = this.height(i, j);
      if (!Number.isNaN(room)) {
        for (const [di, dj] of ROOM) {
          const beside = this.height(i + di, j + dj);
          if (Number.isNaN(beside) || Math.abs(beside - room) > this.body.maxStep) {
            room = NaN;
            break;
          }
        }
      }
      if (!Number.isNaN(room) && this.ground.headroom) {
        const over = this.ground.headroom(this.x(i), this.z(j));
        if (over !== null && over < this.body.height + 0.05) room = NaN;
      }
      this.rooms.set(key, room);
    }
    return room;
  }

  /** Where grid point (i, j) is in the world (m). */
  x(i: number): number {
    return (i + this.i0) * WAY.cell;
  }

  z(j: number): number {
    return (j + this.j0) * WAY.cell;
  }

  /** The grid point nearest world (x, z), counted from the grid's middle. */
  i(x: number): number {
    return Math.round(x / WAY.cell) - this.i0;
  }

  j(z: number): number {
    return Math.round(z / WAY.cell) - this.j0;
  }

  /** The floor's height at the grid point nearest (x, z) if a way may pass there, else NaN. */
  openAt(x: number, z: number): number {
    return this.open(this.i(x), this.j(z));
  }

  /** True if a way may go straight from (ax, az) to (bx, bz): every grid point it passes is open, and the floor never rises or falls more than a step between them. */
  clear(ax: number, az: number, bx: number, bz: number): boolean {
    const length = Math.hypot(bx - ax, bz - az);
    const pieces = Math.max(1, Math.ceil(length / (WAY.cell * 0.5)));
    let last = this.openAt(ax, az);
    if (Number.isNaN(last)) return false;
    for (let k = 1; k <= pieces; k++) {
      const height = this.openAt(ax + ((bx - ax) * k) / pieces, az + ((bz - az) * k) / pieces);
      if (Number.isNaN(height) || Math.abs(height - last) > this.body.maxStep) return false;
      last = height;
    }
    return true;
  }

  /** The open grid point nearest (x, z) within `within` metres, as [i, j], or null. Nearer to (x, z) wins. */
  nearestOpen(x: number, z: number, within: number): [number, number] | null {
    const ci = this.i(x);
    const cj = this.j(z);
    const rings = Math.ceil(within / WAY.cell);
    let best: [number, number] | null = null;
    let bestFar = Infinity;
    for (let ring = 0; ring <= rings; ring++) {
      // A ring further out cannot hold anything nearer than the best already found once its own nearest point is further.
      if ((ring - 1) * WAY.cell > bestFar) break;
      for (let di = -ring; di <= ring; di++) {
        for (let dj = -ring; dj <= ring; dj++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== ring) continue;
          const i = ci + di;
          const j = cj + dj;
          const far = Math.hypot(this.x(i) - x, this.z(j) - z);
          if (far > within || far >= bestFar) continue;
          if (Number.isNaN(this.open(i, j))) continue;
          best = [i, j];
          bestFar = far;
        }
      }
    }
    return best;
  }
}

/** A binary heap of numbers ordered by a key kept beside each, smallest first. */
class Heap {
  private readonly items: number[] = [];
  private readonly keys: number[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: number, key: number): void {
    const items = this.items;
    const keys = this.keys;
    let at = items.length;
    items.push(item);
    keys.push(key);
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (keys[up] <= key) break;
      items[at] = items[up];
      keys[at] = keys[up];
      at = up;
    }
    items[at] = item;
    keys[at] = key;
  }

  pop(): number {
    const items = this.items;
    const keys = this.keys;
    const top = items[0];
    const lastItem = items.pop() as number;
    const lastKey = keys.pop() as number;
    if (items.length > 0) {
      let at = 0;
      const size = items.length;
      for (;;) {
        const left = at * 2 + 1;
        if (left >= size) break;
        const right = left + 1;
        const child = right < size && keys[right] < keys[left] ? right : left;
        if (keys[child] >= lastKey) break;
        items[at] = items[child];
        keys[at] = keys[child];
        at = child;
      }
      items[at] = lastItem;
      keys[at] = lastKey;
    }
    return top;
  }
}

/**
 * A way across the walk's floor from (fromX, fromZ) to (toX, toZ), as Roblox's PathfindingService finds one: the
 * waypoints to walk through in turn, the first where the walker stands and the last where the way ends, no two more
 * than WAY.spacing apart; or null if there is none. Where nobody may stand at either end (against a wall, on a
 * table) the way starts or ends at the nearest place within WAY.nearStart or WAY.nearGoal where somebody may.
 */
export function findWay(ground: WayGround, body: WayBody, fromX: number, fromZ: number, toX: number, toZ: number, grid = new FloorGrid(ground, body, fromX, fromZ)): WayPoint[] | null {
  const start = grid.nearestOpen(fromX, fromZ, WAY.nearStart);
  const goal = grid.nearestOpen(toX, toZ, WAY.nearGoal);
  if (!start || !goal) return null;
  const [gi, gj] = goal;
  // A* over the grid's points, each node numbered as it is first reached.
  const nodeOf = new Map<number, number>();
  const nodeI: number[] = [];
  const nodeJ: number[] = [];
  const cost: number[] = [];
  const cameFrom: number[] = [];
  const done: boolean[] = [];
  const heap = new Heap();
  // The distance left at the least, a little overstated: of the many ways about as short across an open floor it
  // follows one toward the goal rather than trying them all. The way is straightened afterwards anyway.
  const guess = (i: number, j: number) => {
    const di = Math.abs(i - gi);
    const dj = Math.abs(j - gj);
    return (Math.max(di, dj) + (Math.SQRT2 - 1) * Math.min(di, dj)) * WAY.eager;
  };
  const add = (i: number, j: number, spent: number, from: number) => {
    const node = nodeI.length;
    nodeOf.set(keyOf(i, j), node);
    nodeI.push(i);
    nodeJ.push(j);
    cost.push(spent);
    cameFrom.push(from);
    done.push(false);
    heap.push(node, spent + guess(i, j));
    return node;
  };
  add(start[0], start[1], 0, -1);
  let found = -1;
  while (heap.size > 0) {
    const node = heap.pop();
    if (done[node]) continue;
    done[node] = true;
    const i = nodeI[node];
    const j = nodeJ[node];
    if (i === gi && j === gj) {
      found = node;
      break;
    }
    if (grid.asked > WAY.most) return null;
    const here = grid.open(i, j);
    for (const [di, dj, length] of NEIGHBOURS) {
      const ni = i + di;
      const nj = j + dj;
      const there = grid.open(ni, nj);
      if (Number.isNaN(there) || Math.abs(there - here) > body.maxStep) continue;
      // No corner cut diagonally past something in the way.
      if (di !== 0 && dj !== 0 && (Number.isNaN(grid.open(i + di, j)) || Number.isNaN(grid.open(i, j + dj)))) continue;
      const spent = cost[node] + length;
      const known = nodeOf.get(keyOf(ni, nj));
      if (known === undefined) {
        add(ni, nj, spent, node);
      } else if (!done[known] && spent < cost[known]) {
        cost[known] = spent;
        cameFrom[known] = node;
        heap.push(known, spent + guess(ni, nj));
      }
    }
  }
  if (found < 0) return null;
  // The grid's points from start to goal, then straightened: from each corner straight on to the furthest point that
  // can be walked to in a straight line.
  const cells: [number, number][] = [];
  for (let node = found; node >= 0; node = cameFrom[node]) cells.push([grid.x(nodeI[node]), grid.z(nodeJ[node])]);
  cells.reverse();
  // The way starts where the walker stands if there is room for it there, and ends where it was asked to.
  if (grid.clear(fromX, fromZ, cells[0][0], cells[0][1])) cells[0] = [fromX, fromZ];
  const endOpen = !Number.isNaN(grid.openAt(toX, toZ)) && grid.clear(cells[cells.length - 1][0], cells[cells.length - 1][1], toX, toZ);
  if (endOpen) cells.push([toX, toZ]);
  const corners: [number, number][] = [cells[0]];
  const last = cells.length - 1;
  const seen = (from: number, to: number) => grid.clear(cells[from][0], cells[from][1], cells[to][0], cells[to][1]);
  let anchor = 0;
  while (anchor < last) {
    // The furthest point seen from the corner: out in ever longer strides while it is seen, then halving back.
    let reach = anchor + 1;
    let stride = 2;
    while (reach < last && seen(anchor, Math.min(last, anchor + stride))) {
      reach = Math.min(last, anchor + stride);
      stride *= 2;
    }
    let blocked = Math.min(last, anchor + stride);
    if (reach < last) {
      while (blocked - reach > 1) {
        const middle = (reach + blocked) >> 1;
        if (seen(anchor, middle)) reach = middle;
        else blocked = middle;
      }
    }
    corners.push(cells[reach]);
    anchor = reach;
  }
  // Waypoints along it, no more than WAY.spacing apart, on the floor.
  const points: WayPoint[] = [];
  const pointAt = (x: number, z: number) => {
    const y = grid.openAt(x, z);
    points.push({ x, y: Number.isNaN(y) ? (ground.floor(x, z) ?? points[points.length - 1]?.y ?? 0) : y, z });
  };
  pointAt(corners[0][0], corners[0][1]);
  for (let k = 1; k < corners.length; k++) {
    const [ax, az] = corners[k - 1];
    const [bx, bz] = corners[k];
    const pieces = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / WAY.spacing - 1e-9));
    for (let p = 1; p <= pieces; p++) pointAt(ax + ((bx - ax) * p) / pieces, az + ((bz - az) * p) / pieces);
  }
  return points;
}

/** What is about the walk for a click to land on (WalkToPlane), and the world's rock (CollisionField.distance). */
export interface PickWorld {
  floor(x: number, z: number): number | null;
  top?(x: number, z: number): number | null;
  walls?(x: number, z: number): number | null;
  ground?(x: number, z: number): number | null;
  solids?: readonly SolidBox[];
  rock?(x: number, y: number, z: number): number;
  /** Anything else solid along a line from (ox, oy, oz) going (dx, dy, dz): how far along it it starts (m), or Infinity. */
  other?(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number;
}

/**
 * Where a click on the view landed (`pickWalk`): on the floor, on top of something standing on it (a table, a seat, a
 * lantern, a head), on a wall, a building or rock (`wall`), or on the ground off the walk (`off`). `x`, `y`, `z` is
 * where (m). `goal` is where to walk to: where it landed, or for a wall the floor CLICK_TO_MOVE.offWall out from it;
 * null where there is none.
 */
export interface Landing {
  kind: "floor" | "top" | "wall" | "off";
  x: number;
  y: number;
  z: number;
  goal: WayPoint | null;
}

/** Rock is not asked about within this far over the floor or over what stands on it (m), nor within ROCK_OVER_GROUND over the ground off the walk: the world's collision field is too coarse so near (as for a paper plane, sim/walk/paperPlane.ts). */
const ROCK_OVER_FLOOR = 8;
const ROCK_OVER_GROUND = 12;
/** A click is taken to touch rock this near it (m). */
const ROCK_TOUCH = 0.1;

/** How far along the line from (ox, oy, oz) going (dx, dy, dz) the box begins (m): Infinity if it misses, or if the line starts inside it. */
export function lineIntoBox(box: Readonly<SolidBox>, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  const cos = Math.cos(box.heading);
  const sin = Math.sin(box.heading);
  const px = ox - box.x;
  const pz = oz - box.z;
  const from = [px * cos - pz * sin, oy - box.y, px * sin + pz * cos];
  const along = [dx * cos - dz * sin, dy, dx * sin + dz * cos];
  let enter = -Infinity;
  let leave = Infinity;
  for (let axis = 0; axis < 3; axis++) {
    const low = box.min[axis];
    const high = box.max[axis];
    if (Math.abs(along[axis]) < 1e-9) {
      if (from[axis] < low || from[axis] > high) return Infinity;
      continue;
    }
    const a = (low - from[axis]) / along[axis];
    const b = (high - from[axis]) / along[axis];
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return Infinity;
  }
  return enter > 0 && leave > enter ? enter : Infinity;
}

/**
 * Where a click on the view lands on the walk, looking from (ox, oy, oz) along (dx, dy, dz) (a unit vector), as
 * Roblox's casts a ray from the camera through the mouse: the first floor, top, wall, building, rock or ground it
 * meets within CLICK_TO_MOVE.reach, or null if it meets nothing (the sky).
 */
export function pickWalk(world: PickWorld, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxStep: number): Landing | null {
  // What is built is met where the line first goes into it.
  let built = Infinity;
  for (const box of world.solids ?? []) built = Math.min(built, lineIntoBox(box, ox, oy, oz, dx, dy, dz));
  if (world.other) built = Math.min(built, world.other(ox, oy, oz, dx, dy, dz));
  const end = Math.min(CLICK_TO_MOVE.reach, built);
  let was = 0;
  let along = 0.05;
  for (; along < end; along += Math.min(0.5, Math.max(0.04, along * 0.012))) {
    const x = ox + dx * along;
    const y = oy + dy * along;
    const z = oz + dz * along;
    const floor = world.floor(x, z);
    const ground = floor ?? world.top?.(x, z) ?? null;
    if (ground !== null && y <= ground) {
      // Down onto the floor or a top: between the last place above it and this one, where the line meets it.
      let above = was;
      let below = along;
      for (let k = 0; k < 10; k++) {
        const middle = (above + below) / 2;
        const height = world.floor(ox + dx * middle, oz + dz * middle) ?? world.top?.(ox + dx * middle, oz + dz * middle) ?? null;
        if (height !== null && oy + dy * middle <= height) below = middle;
        else above = middle;
      }
      const hx = ox + dx * below;
      const hz = oz + dz * below;
      const onFloor = world.floor(hx, hz);
      const height = onFloor ?? world.top?.(hx, hz) ?? ground;
      const at = { x: hx, y: height, z: hz };
      return { kind: onFloor !== null ? "floor" : "top", ...at, goal: { ...at } };
    }
    const wall = world.walls?.(x, z) ?? null;
    if (wall !== null && y <= wall) return wallAt(world, x, y, z, dx, dz, maxStep);
    const off = ground === null ? (world.ground?.(x, z) ?? null) : null;
    if (off !== null && y <= off) return { kind: "off", x, y: off, z, goal: null };
    // Rock, where the world's field is fine enough to trust.
    const clearOver = ground !== null ? y - ground > ROCK_OVER_FLOOR : off !== null ? y - off > ROCK_OVER_GROUND : true;
    if (world.rock && clearOver && world.rock(x, y, z) < ROCK_TOUCH) return wallAt(world, x, y, z, dx, dz, maxStep);
    was = along;
  }
  if (built <= CLICK_TO_MOVE.reach) return wallAt(world, ox + dx * built, oy + dy * built, oz + dz * built, dx, dz, maxStep);
  return null;
}

/**
 * A click that landed on a wall at (x, y, z), looking along (dx, dz) across the ground: Roblox's walks to the floor
 * 1.5 studs out from it, back toward the camera, if there is floor there no higher than the click and no more than
 * CLICK_TO_MOVE.wallDrop below it.
 */
function wallAt(world: PickWorld, x: number, y: number, z: number, dx: number, dz: number, maxStep: number): Landing {
  const across = Math.hypot(dx, dz);
  let goal: WayPoint | null = null;
  if (across > 1e-6) {
    const gx = x - (dx / across) * CLICK_TO_MOVE.offWall;
    const gz = z - (dz / across) * CLICK_TO_MOVE.offWall;
    const height = world.floor(gx, gz) ?? world.top?.(gx, gz) ?? null;
    if (height !== null && height <= y + maxStep && height >= y - CLICK_TO_MOVE.wallDrop) goal = { x: gx, y: height, z: gz };
  }
  return { kind: "wall", x, y, z, goal };
}

/** A click lands on someone when it lands on top of what stands within `near` of their head across the ground, and no more than `below` under its top (m). */
export const CLICKED_ON = { near: 0.6, below: 0.3 } as const;

/**
 * Whose head, of `heads` (WalkToPlane.voices: those about the walk who say something), a click that landed on top of
 * what stands at `landing` landed on, as Roblox's finds the character a click hit: their place among them, or -1 for
 * nobody.
 */
export function clickedOn(heads: readonly { head: Vec3Tuple }[], landing: Readonly<Landing>): number {
  if (landing.kind !== "top") return -1;
  let best = -1;
  let bestFar: number = CLICKED_ON.near;
  for (let index = 0; index < heads.length; index++) {
    const [hx, hy, hz] = heads[index].head;
    const far = Math.hypot(hx - landing.x, hz - landing.z);
    if (far < bestFar && landing.y <= hy + 0.02 && landing.y >= hy - CLICKED_ON.below) {
      best = index;
      bestFar = far;
    }
  }
  return best;
}

/** How wide a dot of the trail is drawn (m), `away` metres from the camera: Roblox's getTrailDotScale. */
export function dotSize(away: number): number {
  const { dotSize: size, dotGrow, dotNear, dotFar } = CLICK_TO_MOVE;
  const share = Math.min(1, Math.max(0, (away - dotNear) / (dotFar - dotNear)));
  return size * (1 + (dotGrow - 1) * share);
}

/**
 * Which of a way's waypoints get a dot on the trail, as Roblox's createTrailDots picks them: every second one but the
 * last, and none within CLICK_TO_MOVE.dotEnd of the end. (The end has its marker.)
 */
export function trailDots(points: readonly WayPoint[]): number[] {
  const dots: number[] = [];
  const end = points[points.length - 1];
  for (let k = 1; k < points.length - 1; k++) {
    // Roblox counts its waypoints from 1 and takes the even ones.
    if ((k + 1) % CLICK_TO_MOVE.dotEvery !== 0) continue;
    if (Math.hypot(points[k].x - end.x, points[k].y - end.y, points[k].z - end.z) < CLICK_TO_MOVE.dotEnd) continue;
    dots.push(k);
  }
  return dots;
}

/** How the marker over the end of a way, or over where a click had no way to, is drawn at a moment (`markerPose`). */
export interface MarkerPose {
  /** How far its tip is raised over its spot, in its own heights. */
  rise: number;
  /** How far it is moved to the right, in its own widths. */
  shift: number;
  /** How far it is turned about its tip, clockwise (degrees). */
  turn: number;
  /** How bright it is: 1, darker in a flash. */
  shade: number;
}

/** Roblox's Sine Out easing, from 0 to 1 over `t` from 0 to 1. */
const sineOut = (t: number) => Math.sin((Math.min(1, Math.max(0, t)) * Math.PI) / 2);

/**
 * How Roblox's marker is drawn `age` seconds after it went up. Over the end of a way (`goal`) it bobs, as its
 * EndWaypoint billboard's tween does (0.5 s, Sine Out, repeating and reversing): its tip goes up from the spot to
 * half its height over it, slowing, and back down the same way played backwards. Where a click had no way to
 * (`failed`) it shakes as its FailureWaypoint's tweens do (CLICK_TO_MOVE.shake and the rest): side to side, turning
 * about its tip and flashing darker, then still until it goes at CLICK_TO_MOVE.failed.
 */
export function markerPose(kind: "goal" | "failed", age: number, out: MarkerPose = { rise: 0, shift: 0, turn: 0, shade: 1 }): MarkerPose {
  out.rise = 0;
  out.shift = 0;
  out.turn = 0;
  out.shade = 1;
  const { bob, bobRise, shake: beat, shakeSide: side, shakeTilt: tilt, shakeShade, shakes } = CLICK_TO_MOVE;
  if (kind === "goal") {
    const legs = Math.max(0, age) / bob;
    const leg = Math.floor(legs);
    const through = legs - leg;
    out.rise = bobRise * sineOut(leg % 2 === 0 ? through : 1 - through);
    return out;
  }
  if (age < beat) return out;
  if (age < 1.5 * beat) {
    // Out to one side.
    const eased = sineOut((age - beat) / (0.5 * beat));
    out.shift = side * eased;
    out.turn = tilt * eased;
    return out;
  }
  const back = (1.5 + 2 * shakes) * beat;
  if (age < back) {
    // Over to the other side and back, `shakes` times, darkening on the way over.
    const legs = (age - 1.5 * beat) / beat;
    const leg = Math.floor(legs);
    const eased = sineOut(leg % 2 === 0 ? legs - leg : 1 - (legs - leg));
    out.shift = side * (1 - 2 * eased);
    out.turn = tilt * (1 - 2 * eased);
    out.shade = 1 - (1 - shakeShade) * eased;
    return out;
  }
  if (age < back + 0.5 * beat) {
    // Back to the middle.
    const eased = sineOut((age - back) / (0.5 * beat));
    out.shift = side * (1 - eased);
    out.turn = tilt * (1 - eased);
  }
  return out;
}

/** What following a way did in a step: still walking it, come to its end, or given up at a waypoint not reached in time. */
export type WayStep = "walking" | "arrived" | "failed";

/**
 * Leads a walker along a way (`findWay`), as Roblox's Pather does: the waypoint they walk toward (`next`, from 1, as
 * the first is where they started), passed by Roblox's rule (past a line through it square to the way, or short of it
 * by CLICK_TO_MOVE.reached or more at speed), and given up on if not reached within CLICK_TO_MOVE.timeout.
 */
export class WayFollower {
  readonly points: readonly WayPoint[];
  next = 1;
  /** Seconds since the last waypoint was reached. */
  private since = 0;

  constructor(points: readonly WayPoint[]) {
    this.points = points;
  }

  /**
   * One step of `dt` seconds with the walker at (x, z) going (vx, vz) (m/s): passes every waypoint now reached, and says
   * whether the way goes on, is at its end, or has failed.
   */
  step(x: number, z: number, vx: number, vz: number, dt: number): WayStep {
    const points = this.points;
    this.since += dt;
    while (this.next < points.length && this.reached(x, z, vx, vz)) {
      this.next++;
      this.since = 0;
    }
    if (this.next >= points.length) return "arrived";
    return this.since > CLICK_TO_MOVE.timeout ? "failed" : "walking";
  }

  /** The way to go from (x, z) to the waypoint walked toward, as a heading (radians: 0 north, positive left), or null at the end. */
  heading(x: number, z: number): number | null {
    const to = this.points[this.next];
    if (!to) return null;
    const dx = to.x - x;
    const dz = to.z - z;
    if (Math.hypot(dx, dz) < 1e-6) return null;
    return Math.atan2(-dx, -dz);
  }

  /** Roblox's IsCurrentWaypointReached, across the ground. */
  private reached(x: number, z: number, vx: number, vz: number): boolean {
    const from = this.points[this.next - 1];
    const to = this.points[this.next];
    let nx = from.x - to.x;
    let nz = from.z - to.z;
    const size = Math.hypot(nx, nz);
    // A waypoint on the one before it has no line to be past: it is reached.
    if (size < 1e-6) return true;
    nx /= size;
    nz /= size;
    const short = nx * (x - to.x) + nz * (z - to.z);
    const toward = -(nx * vx + nz * vz);
    return short < Math.max(CLICK_TO_MOVE.reached, CLICK_TO_MOVE.reachedPerSpeed * toward);
  }
}

/** How a walker is led to where a click landed (WayWalk), beyond Roblox's own numbers. */
export const LEAD = {
  /**
   * Led along a way, a walker going slower than `slow` (m/s) for `stuck` seconds on their feet has the way found again
   * from where they are, as Roblox's Pather does when its path is blocked (by someone walking across it, say), up to
   * `again` times for a click; after that, or if there is no way from there, it ends as one with no way.
   */
  slow: 0.3,
  stuck: 0.6,
  again: 3,
  /** A seat clicked on is walked on into from where the way ends, for this long at most (s). */
  seatInto: 1.5,
  /** The way to a seat must end no further than this from its edge (m), or the seat counts as having no way to it. */
  seatReach: 1.2,
} as const;

/** What leading a walker did in a step (WayWalk.follow): going on, going on along a way found again, at the end, done another way (sat down, or a seat not sat on in time), or given up as one with no way. */
export type WayWalkStep = "walking" | "rerouted" | "arrived" | "ended" | "failed";

/** The walker as a WayWalk needs them: where they are and how they move (m, m/s), and whether they stand on something. */
export interface WayWalker {
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  grounded: boolean;
}

/**
 * A walker led to where a click landed, step by step, as Roblox's ClickToMoveController and Pather lead its
 * character: along a way across the floor (findWay) one waypoint after another (WayFollower), then for a seat clicked
 * on, on into it until they sit; sitting when the click came, up off the seat with a jump first, as Roblox's
 * DirectPathRiseFirst does; sitting down anywhere ends it, as Roblox's Seated does. The keys it gives move the walker
 * along the ground, not against the view, as Roblox's Humanoid:Move does: through the walker's own eyes they still
 * face where the view looks and step sideways or back as the way goes.
 */
export class WayWalk {
  follower: WayFollower;
  /** Where the way goes: where the click landed, or in front of the wall it landed on. */
  readonly goal: WayPoint;
  /** The middle of the seat clicked on, walked on into once the way ends; null for anywhere else. */
  readonly seat: WayPoint | null;
  /** Seconds spent walking on into the seat since the way ended, or null before it has. */
  into: number | null = null;
  /** True while the walker has still to get up off the seat they sat on when the click came. */
  rise: boolean;
  /** How many times the way has been found again from where the walker got stuck. */
  again = 0;
  private slow = 0;

  constructor(points: readonly WayPoint[], goal: WayPoint, seat: WayPoint | null, seated: boolean) {
    this.follower = new WayFollower(points);
    this.goal = goal;
    this.seat = seat;
    this.rise = seated;
  }

  /**
   * Before a step: the keys that lead the walker at (x, z), with the view looking `view` (radians, as a heading),
   * straight toward the waypoint they walk to, or into the seat once the way has ended; sitting when the click came, a
   * jump to get up first. Written into `keys` (`forward` and `right` from -1 to 1, as motion.ts reads them).
   */
  lead(x: number, z: number, view: number, seated: boolean, keys: { forward: number; right: number; jump: boolean }): void {
    if (this.rise) {
      if (seated) {
        keys.jump = true;
        return;
      }
      this.rise = false;
    }
    const to = this.into !== null ? this.seat : this.follower.points[this.follower.next];
    if (!to) return;
    const dx = to.x - x;
    const dz = to.z - z;
    const far = Math.hypot(dx, dz);
    if (far < 1e-3) return;
    // The view looks along (-sin, -cos), and its right hand points along (cos, -sin) (motion.ts stepWalk).
    const sin = Math.sin(view);
    const cos = Math.cos(view);
    keys.forward = (-dx * sin - dz * cos) / far;
    keys.right = (dx * cos - dz * sin) / far;
  }

  /**
   * After a step of `dt` seconds that left the walker as `walker` is, `seated` or not: passes the waypoints reached,
   * and says what came of it (WayWalkStep). `findAgain()` finds a way afresh from where the walker is to `goal`, for
   * when they have got stuck; its waypoints are then the follower's.
   */
  follow(walker: Readonly<WayWalker>, seated: boolean, dt: number, findAgain: () => WayPoint[] | null): WayWalkStep {
    if (this.rise) return "walking";
    if (seated) return "ended";
    if (this.into !== null) {
      this.into += dt;
      return this.into > LEAD.seatInto ? "ended" : "walking";
    }
    const step = this.follower.step(walker.x, walker.z, walker.vx, walker.vz, dt);
    if (step === "arrived") {
      if (!this.seat) return "arrived";
      this.into = 0;
      return "walking";
    }
    if (step === "failed") return "failed";
    this.slow = walker.grounded && walker.speed < LEAD.slow ? this.slow + dt : 0;
    if (this.slow < LEAD.stuck) return "walking";
    this.slow = 0;
    const points = this.again < LEAD.again ? findAgain() : null;
    if (!points) return "failed";
    this.again++;
    this.follower = new WayFollower(points);
    return "rerouted";
  }
}
