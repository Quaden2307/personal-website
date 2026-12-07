import type { WalkToPlane } from "../../core/types";

/**
 * The gate where the visit starts: Heaven's Gate, a great arch through a wall of rock on the plateau
 * south of the main viewpoint, as at Tianmen Mountain. The walker starts on a flat paved plaza with a
 * ticket booth, climbs a short flight of stairs to the arch, and boards the plane waiting in it, which
 * leaves through the arch to the north, over the viewpoint and out above the valley.
 *
 * Everything here is in world metres. The arch's axis runs north and south along x = AXIS_X; north is
 * toward -z. This file has no imports other than types, so a script can load it in Node.
 */

/** The line the stairs climb and the plane leaves along: x, metres. */
export const AXIS_X = 40;

/** The plaza: its floor's height and its edges. The stairs leave from the middle of its north edge. */
export const PLAZA = { y: 341.5, north: 2195, south: 2275, halfWidth: 34 };

/**
 * The stairs: two flights with a landing between, each step RISE high and RUN deep, HALF_WIDTH either
 * side of the axis. Short enough to climb in a few seconds: 20 m up in all, 100 steps.
 */
export const STAIRS = { rise: 0.2, run: 0.4, stepsPerFlight: 50, landing: 6, halfWidth: 5 };

/** Height gained up one flight, and the ground it covers. */
const FLIGHT_RISE = STAIRS.rise * STAIRS.stepsPerFlight;
const FLIGHT_RUN = STAIRS.run * STAIRS.stepsPerFlight;

/** The floor through the arch: its height and its edges, from the top of the stairs to the north lip. */
export const GATE_FLOOR = {
  y: PLAZA.y + 2 * FLIGHT_RISE,
  south: PLAZA.north - 2 * FLIGHT_RUN - STAIRS.landing,
  north: 2040,
  halfWidth: 18,
};

/** Where the plane waits in the arch, facing out to the north, and how near the walker must come to board it. */
const PLANE = { x: AXIS_X, z: 2068, reach: 7, halfLength: 5, halfSpan: 5.5 };

/** The ticket booth: the middle of its window, which faces the axis from the east, and how near to stand. */
const BOOTH = { x: AXIS_X + 15, z: 2214, halfWidth: 2, halfDepth: 2.5, reach: 3 };

/** Height of the stairs' walking line at z, from the plaza's edge up to the arch's floor. */
function stairHeight(z: number): number {
  const along = PLAZA.north - z;
  if (along <= FLIGHT_RUN) return PLAZA.y + (along / FLIGHT_RUN) * FLIGHT_RISE;
  if (along <= FLIGHT_RUN + STAIRS.landing) return PLAZA.y + FLIGHT_RISE;
  return PLAZA.y + FLIGHT_RISE + (Math.min(along - FLIGHT_RUN - STAIRS.landing, FLIGHT_RUN) / FLIGHT_RUN) * FLIGHT_RISE;
}

/** Whether (x, z) lies within an axis-aligned box. */
function inside(x: number, z: number, cx: number, cz: number, halfX: number, halfZ: number): boolean {
  return Math.abs(x - cx) <= halfX && Math.abs(z - cz) <= halfZ;
}

/** The walk from the plaza to the plane (see WalkToPlane). */
export function createWalk(): WalkToPlane {
  return {
    start: { position: [AXIS_X, PLAZA.y, PLAZA.south - 12], heading: 0 },
    floor(x, z) {
      const off = Math.abs(x - AXIS_X);
      if (z <= PLAZA.south && z >= PLAZA.north && off <= PLAZA.halfWidth) {
        if (inside(x, z, BOOTH.x + BOOTH.halfWidth, BOOTH.z, BOOTH.halfWidth, BOOTH.halfDepth)) return null;
        return PLAZA.y;
      }
      if (z < PLAZA.north && z > GATE_FLOOR.south && off <= STAIRS.halfWidth) return stairHeight(z);
      if (z <= GATE_FLOOR.south && z >= GATE_FLOOR.north && off <= GATE_FLOOR.halfWidth) {
        if (inside(x, z, PLANE.x, PLANE.z, PLANE.halfSpan, PLANE.halfLength)) return null;
        return GATE_FLOOR.y;
      }
      return null;
    },
    ticket: { position: [BOOTH.x, PLAZA.y, BOOTH.z], reach: BOOTH.reach },
    plane: { position: [PLANE.x, GATE_FLOOR.y, PLANE.z], heading: 0, reach: PLANE.reach },
    takeoff: { position: [PLANE.x, GATE_FLOOR.y + 3, PLANE.z - 8], heading: 0, speed: 45 },
  };
}
