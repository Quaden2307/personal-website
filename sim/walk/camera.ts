/**
 * The camera while walking: behind the walker and a little above, looking
 * past their head at the way ahead. It swings round behind them a moment
 * after they turn, tips up to show stairs ahead and down to show them below,
 * and holding the left mouse button turns it around the walker as it does
 * around a vehicle (sim/camera/look.ts). Turned upward it cannot go under the
 * floor, so from its lowest place it tilts up instead: that is how to look up
 * at the gate overhead.
 *
 * It keeps out of rock and trees the way the chase camera does, coming in
 * closer rather than looking through them, and stays above the floor the
 * walker can stand on. It keeps out of the waiting plane in the same way,
 * which is not in the world's rock: with the walker's back to the plane the
 * camera would otherwise sit inside it. The world draws nothing nearer than
 * its camera's near plane (2 m in Zhangjiajie), so the camera never comes
 * closer to the walker than that; whatever of the plane is then still
 * between the two is nearer than the near plane, and so is not drawn.
 */
import type * as THREE from "three/webgpu";
import type { CollisionField, Vec3Tuple, WalkToPlane } from "../core/types";

/** Where the walker is drawn this frame. */
export interface WalkerView {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/** How far the view is turned from straight behind (radians): positive yaw turns it left, positive pitch tilts it down. */
export interface ViewTurn {
  yaw: number;
  pitch: number;
}

/** Something standing on the floor that the camera keeps out of, as a box turned about the vertical: the waiting plane. */
export interface KeepOut {
  /** The box's own origin (m), and how it is turned (radians, as a heading: 0 faces north, positive turns left). */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** The box in its own frame: +X to its right, +Y up, -Z the way it faces. */
  min: Vec3Tuple;
  max: Vec3Tuple;
}

/** From the point the camera turns around to the camera (m), and that point's height above the feet: the walker's head. */
const DISTANCE = 4.3;
const PIVOT_HEIGHT = 1.05;
/** The camera looks at a point this far ahead of the walker (m), so the walker sits below the middle of the view. */
const AHEAD = 1.6;
/** How far above the walker the camera sits, seen from the pivot (radians), and the highest and lowest it may be turned to. */
const ELEVATION = (14 * Math.PI) / 180;
const HIGHEST = (75 * Math.PI) / 180;
const LOWEST = (3 * Math.PI) / 180;
/** Turned further up than its lowest place, the view tilts up by this much for each radian asked for. */
const TILT_UP = 1.7;
/** Vertical field of view (degrees). */
const FOV = 52;
/** Windows narrower than this still see this much from side to side (radians). */
const MIN_HORIZONTAL_VIEW = (64 * Math.PI) / 180;
/** How late the camera swings behind the walker after a turn (s). */
const YAW_LAG = 0.32;
/** How far ahead the floor is read to tip the view up or down stairs (m), how much of that slope it follows, and how quickly (s). */
const SLOPE_AHEAD = 3;
const SLOPE_SHARE = 0.5;
const SLOPE_TIME = 0.35;
/** Clear of rock and trees (m), and above the floor (m). */
const CLEARANCE = 0.8;
const ABOVE_FLOOR = 0.7;
/** Clear of a box the camera keeps out of (m). */
const BOX_CLEARANCE = 0.35;
/** Never nearer the pivot than this (m): the near plane would cut the walker. */
const NEAREST = 2.7;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function wrap(angle: number): number {
  const turn = Math.PI * 2;
  return angle - turn * Math.floor((angle + Math.PI) / turn);
}

/**
 * How far along the line from (ox, oy, oz) in the direction (dx, dy, dz) the box begins, with `margin` added all
 * round it (m): 0 if the line starts inside, Infinity if it misses.
 */
function distanceToBox(box: Readonly<KeepOut>, margin: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  // Into the box's own frame: an object turned by `heading` about the vertical carries its (x, z) to
  // (x cos + z sin, z cos - x sin), so the way back is the same turn the other way.
  const cos = Math.cos(box.heading);
  const sin = Math.sin(box.heading);
  const px = ox - box.x;
  const pz = oz - box.z;
  const from = [px * cos - pz * sin, oy - box.y, px * sin + pz * cos];
  const along = [dx * cos - dz * sin, dy, dx * sin + dz * cos];
  let enter = 0;
  let leave = Infinity;
  for (let axis = 0; axis < 3; axis++) {
    const low = box.min[axis] - margin;
    const high = box.max[axis] + margin;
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
  return enter;
}

export class WalkCamera {
  private yaw = 0;
  /** Height the view is aimed at, above the feet, eased so stairs tip it smoothly. */
  private lift = 0;
  /** Share of the full distance the camera may sit at without touching rock. */
  private room = 1;
  private settled = false;
  /** The waiting plane, while there is one. */
  private keepOut: KeepOut | null = null;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly field: CollisionField | undefined,
    private readonly floor: WalkToPlane["floor"],
  ) {}

  /** Keep the camera out of this box as it is kept out of rock. Null: there is nothing to keep out of. */
  avoid(box: KeepOut | null): void {
    this.keepOut = box;
  }

  /** Forget the smoothing: the next update puts the camera straight behind the walker. */
  snap(): void {
    this.settled = false;
  }

  update(walker: Readonly<WalkerView>, turn: Readonly<ViewTurn>, dt: number): void {
    const toward = (seconds: number) => (dt <= 0 ? 0 : 1 - Math.exp(-dt / seconds));

    // The floor a few steps ahead: above the feet going up stairs, below them going down.
    const ahead = this.floor(walker.x - Math.sin(walker.heading) * SLOPE_AHEAD, walker.z - Math.cos(walker.heading) * SLOPE_AHEAD);
    const liftNow = ahead === null ? 0 : clamp(ahead - walker.y, -3, 3) * SLOPE_SHARE;
    if (!this.settled) {
      this.yaw = walker.heading;
      this.lift = liftNow;
      this.room = 1;
      this.settled = true;
    } else {
      this.yaw = wrap(this.yaw + wrap(walker.heading - this.yaw) * toward(YAW_LAG));
      this.lift += (liftNow - this.lift) * toward(SLOPE_TIME);
    }

    const yaw = this.yaw + turn.yaw;
    const asked = ELEVATION + turn.pitch;
    const elevation = clamp(asked, LOWEST, HIGHEST);
    // What is asked for below the camera's lowest place tilts the view up from there instead.
    const tilt = Math.max(0, LOWEST - asked) * TILT_UP;
    const pivotX = walker.x;
    const pivotY = walker.y + PIVOT_HEIGHT;
    const pivotZ = walker.z;
    const outX = Math.sin(yaw) * Math.cos(elevation);
    const outY = Math.sin(elevation);
    const outZ = Math.cos(yaw) * Math.cos(elevation);

    // Rock or the plane in the way: come closer rather than look through it, but never so close that the walker is cut.
    let free = DISTANCE;
    const field = this.field;
    if (field) {
      let travelled = 0;
      for (let i = 0; i < 16 && travelled < DISTANCE; i++) {
        const clear = field.distance(pivotX + outX * travelled, pivotY + outY * travelled, pivotZ + outZ * travelled) - CLEARANCE;
        if (clear <= 0.02) break;
        travelled = Math.min(DISTANCE, travelled + clear);
      }
      free = travelled;
    }
    if (this.keepOut) free = Math.min(free, distanceToBox(this.keepOut, BOX_CLEARANCE, pivotX, pivotY, pivotZ, outX, outY, outZ));
    const room = free / DISTANCE;
    // In quickly, out slowly, so the view does not pump.
    this.room += (room - this.room) * (room < this.room ? toward(0.05) : toward(0.5));
    const distance = Math.max(NEAREST, DISTANCE * Math.min(this.room, room + 0.2));

    const x = pivotX + outX * distance;
    const z = pivotZ + outZ * distance;
    let y = pivotY + outY * distance;
    // Looking back down stairs the floor rises behind the walker: stay above it. Off the floor, keeping clear of
    // rock is enough; the ground's own height would lift the camera over every tree beside the plaza.
    const under = this.floor(x, z);
    if (under !== null) y = Math.max(y, under + ABOVE_FLOOR);

    const camera = this.camera;
    camera.position.set(x, y, z);
    camera.up.set(0, 1, 0);
    const raise = tilt > 0 ? Math.tan(Math.min(tilt, 1.2)) * (distance + AHEAD) : 0;
    camera.lookAt(pivotX - Math.sin(yaw) * AHEAD, pivotY - 0.25 + this.lift + raise, pivotZ - Math.cos(yaw) * AHEAD);

    // A tall, narrow window gets a wider view, so the sides stay in sight.
    const narrow = (2 * Math.atan(Math.tan(MIN_HORIZONTAL_VIEW / 2) / Math.max(camera.aspect, 0.01)) * 180) / Math.PI;
    const fov = clamp(Math.max(FOV, narrow), 20, 100);
    if (Math.abs(fov - camera.fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }
}
