// Finding a way across the floor of a walk, for the checks that walk it.
//
// The checks know nothing of how a world lays out its walk to the plane. They
// read what the world tells the walk (where it starts, the floor, the ticket,
// the plane), find their own way across the floor with this, and walk it as
// someone at the keys and the mouse would: looking where they mean to go and
// holding W. flight-check.mjs does so with the walking arithmetic alone, and
// walk-check.mjs in the page.
//
// Each function here uses nothing from outside itself, so that walk-check.mjs
// can hand its text to the page and run it there against the page's own floor.

/**
 * Ways across a floor.
 *
 * `floor(x, z)` gives the floor's height or null (WalkToPlane.floor), and
 * `maxStep` is the most the floor may rise or fall under one step of the walker
 * (WALK.maxStep).
 */
export function wayFinder(floor, maxStep) {
  /** Distance between the points the floor is searched at (m). */
  const GRID = 0.5;
  /** A way keeps this much floor on every side (m): a little more than the walker needs, so it does not hug edges. */
  const ROOM = 0.45;

  /** The floor's height at (x, z) if there is room there for a way across it, else null. */
  function roomAt(x, z) {
    const y = floor(x, z);
    if (y === null) return null;
    for (let k = 0; k < 8; k++) {
      const angle = (k / 8) * Math.PI * 2;
      const beside = floor(x + Math.cos(angle) * ROOM, z + Math.sin(angle) * ROOM);
      if (beside === null || Math.abs(beside - y) > maxStep) return null;
    }
    return y;
  }

  /** True if the straight line between two points on the floor has room all along it. */
  function clearBetween([ax, az], [bx, bz]) {
    const length = Math.hypot(bx - ax, bz - az);
    const pieces = Math.max(1, Math.ceil(length / 0.25));
    let last = roomAt(ax, az);
    if (last === null) return false;
    for (let i = 1; i <= pieces; i++) {
      const y = roomAt(ax + ((bx - ax) * i) / pieces, az + ((bz - az) * i) / pieces);
      if (y === null || Math.abs(y - last) > maxStep) return false;
      last = y;
    }
    return true;
  }

  /**
   * A way from (fromX, fromZ) to anywhere `arrived(x, y, z)` is true, as a few points [x, z] to walk to in turn, the
   * last of them where it arrives. Null if there is none within `span` metres of `places`, the walk's own places
   * ([x, y, z] each), which say where to look.
   */
  function findWay(places, [fromX, fromZ], arrived, span = 60) {
    const x0 = Math.floor(Math.min(...places.map((place) => place[0])) - span);
    const z0 = Math.floor(Math.min(...places.map((place) => place[2])) - span);
    const columns = Math.ceil((Math.max(...places.map((place) => place[0])) + span - x0) / GRID) + 1;
    const rows = Math.ceil((Math.max(...places.map((place) => place[2])) + span - z0) / GRID) + 1;
    // Heights are worked out as the search reaches them: Infinity not yet, NaN no room.
    const heights = new Float64Array(columns * rows).fill(Infinity);
    const heightAt = (cell) => {
      if (heights[cell] === Infinity) {
        const y = roomAt(x0 + (cell % columns) * GRID, z0 + Math.floor(cell / columns) * GRID);
        heights[cell] = y === null ? NaN : y;
      }
      return heights[cell];
    };
    // Start from the grid point with room that is nearest to where the walker stands.
    let first = -1;
    let nearest = Infinity;
    const ci = Math.round((fromX - x0) / GRID);
    const cj = Math.round((fromZ - z0) / GRID);
    for (let dj = -3; dj <= 3; dj++) {
      for (let di = -3; di <= 3; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= columns || j >= rows) continue;
        const cell = j * columns + i;
        const far = Math.hypot(x0 + i * GRID - fromX, z0 + j * GRID - fromZ);
        if (far < nearest && !Number.isNaN(heightAt(cell))) {
          nearest = far;
          first = cell;
        }
      }
    }
    if (first < 0) return null;
    // Breadth first over the grid, to the four neighbours of each point.
    const cameFrom = new Int32Array(columns * rows).fill(-1);
    cameFrom[first] = first;
    const queue = [first];
    let goal = -1;
    for (let head = 0; head < queue.length && goal < 0; head++) {
      const cell = queue[head];
      const i = cell % columns;
      const j = Math.floor(cell / columns);
      const y = heights[cell];
      if (arrived(x0 + i * GRID, y, z0 + j * GRID)) {
        goal = cell;
        break;
      }
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= columns || nj >= rows) continue;
        const next = nj * columns + ni;
        if (cameFrom[next] >= 0) continue;
        const ny = heightAt(next);
        if (Number.isNaN(ny) || Math.abs(ny - y) > maxStep) continue;
        cameFrom[next] = cell;
        queue.push(next);
      }
    }
    if (goal < 0) return null;
    const points = [];
    for (let cell = goal; ; cell = cameFrom[cell]) {
      points.push([x0 + (cell % columns) * GRID, z0 + Math.floor(cell / columns) * GRID]);
      if (cell === first) break;
    }
    points.reverse();
    // Straighten it: from each point go straight to the furthest later point that can be seen from it.
    const way = [];
    for (let at = 0; at < points.length - 1; ) {
      let next = at + 1;
      for (let far = points.length - 1; far > at + 1; far--) {
        if (clearBetween(points[at], points[far])) {
          next = far;
          break;
        }
      }
      way.push(points[next]);
      at = next;
    }
    return way.length ? way : [points[0]];
  }

  return { roomAt, clearBetween, findWay };
}

/**
 * What someone at the keys and the mouse would do to get from (fromX, fromZ) to (x, z) while the view looks along
 * `view` (radians, as a heading: 0 north, positive left): turn the view to look at the place, no faster than a
 * hand moves a mouse, and hold W once it is nearly ahead. Returns the keys, as WalkInput has them, and how far to
 * turn the view over the next `seconds` (`turn`: radians, positive to the left).
 */
export function keysToward(fromX, fromZ, view, x, z, seconds) {
  const round = Math.PI * 2;
  let off = Math.atan2(-(x - fromX), -(z - fromZ)) - view;
  off -= round * Math.floor((off + Math.PI) / round);
  const most = 4 * seconds;
  return { forward: Math.abs(off) < 0.5 ? 1 : 0, right: 0, turn: Math.max(-most, Math.min(most, off * Math.min(1, seconds * 10))) };
}
