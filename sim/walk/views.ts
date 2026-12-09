/**
 * Where a visitor on foot stands still and looks, as views for the frame study
 * (sim/core/perf-study.ts) to time. On foot the gate is seen from close by,
 * which no view from the air shows, so what it costs to draw can only be
 * measured from here.
 *
 * Both views are worked out from what the world says about its walk
 * (WalkToPlane), so a world need not name them:
 * - `walk-start`: where the walker stands as the visit opens, facing the way
 *   they face then.
 * - `walk-gate`: behind the waiting plane, at the far end of the level floor it
 *   stands on, facing the way the plane faces. At Zhangjiajie's gate that is
 *   the top of the stairs, looking through the arch.
 *
 * Each is the view the walk's own camera starts a visit with there
 * (sim/walk/camera.ts), in a window of the same shape and drawn from as near
 * as the walk draws. The walker and the plane are not in it: the study draws
 * the scenery alone, as it does from the air.
 */
import * as THREE from "three/webgpu";
import type { StudyView } from "../core/perf-study";
import type { CollisionField, WalkToPlane } from "../core/types";
import { NEAR, WalkCamera, type WalkerView } from "./camera";
import { HEAD_MIDDLE } from "./motion";

/** Behind the plane the floor is looked at from this far (m): nearer, the floor leaves out the plane's own outline. */
const BEHIND_PLANE = 7;
/** It is looked at every this many metres, out to this far (m). */
const LOOK_EVERY = 0.5;
const FARTHEST = 80;
/** The floor is the one the plane stands on while it is level with the plane's wheels within this (m). */
const LEVEL = 0.2;
/** A stretch that is not level and no longer than this (m) is someone or something standing on the floor, not its end. */
const STANDS = 4;
/** The walker stands this far in from the floor's end (m). */
const FROM_END = 2;

/** Where a walker stands and which way they face (radians, as a heading). */
type Standing = WalkerView & { heading: number };

/**
 * Where a walker stands at the far end of the level floor behind the plane, facing the way the plane faces. Null
 * if there is no level floor behind the plane to stand on.
 */
function behindThePlane(walk: WalkToPlane): Standing | null {
  const [x, y, z] = walk.plane.position;
  const heading = walk.plane.heading;
  // The plane faces (-sin, -cos) of its heading, so its tail points along (sin, cos).
  const backX = Math.sin(heading);
  const backZ = Math.cos(heading);
  const level = (far: number) => {
    const height = walk.floor(x + backX * far, z + backZ * far);
    return height !== null && Math.abs(height - y) <= LEVEL;
  };
  // Out along the tail until the floor has not been level for longer than something standing on it would explain.
  let end = -Infinity;
  for (let far = BEHIND_PLANE; far <= FARTHEST && far - Math.max(end, BEHIND_PLANE) <= STANDS; far += LOOK_EVERY) {
    if (level(far)) end = far;
  }
  if (end === -Infinity) return null;
  // A little in from the end, and not where something stands.
  let far = Math.max(BEHIND_PLANE, end - FROM_END);
  while (far < end && !level(far)) far += LOOK_EVERY;
  const standX = x + backX * far;
  const standZ = z + backZ * far;
  return { x: standX, y: walk.floor(standX, standZ) ?? y, z: standZ, heading };
}

/** The view the walk's camera starts with for a walker standing at `walker`. */
function viewOf(name: string, walker: Standing, walk: WalkToPlane, field: CollisionField | undefined): StudyView {
  return {
    name,
    pose(aspect) {
      // A camera of its own, so that working out the view moves nothing that is drawn.
      const camera = new THREE.PerspectiveCamera(50, aspect, NEAR, NEAR + 100);
      const view = new WalkCamera(camera, field, walk, HEAD_MIDDLE);
      view.reset(walker, walker.heading);
      view.update(walker, 0);
      const toward = camera.getWorldDirection(new THREE.Vector3());
      const { x, y, z } = camera.position;
      return { position: [x, y, z], target: [x + toward.x * 100, y + toward.y * 100, z + toward.z * 100], fov: camera.fov, near: NEAR };
    },
  };
}

/** The views on foot the frame study measures on this walk. `field` is the world's rock, which the walk's camera keeps out of. */
export function standingViews(walk: WalkToPlane, field: CollisionField | undefined): StudyView[] {
  const [x, y, z] = walk.start.position;
  const views = [viewOf("walk-start", { x, y, z, heading: walk.start.heading }, walk, field)];
  const gate = behindThePlane(walk);
  if (gate) views.push(viewOf("walk-gate", gate, walk, field));
  return views;
}
