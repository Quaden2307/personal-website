/**
 * The camera while walking: behind the walker and a little above, looking
 * past their head at the way ahead. It swings round behind them a moment
 * after they turn, tips up to show stairs ahead and down to show them below,
 * and holding the left mouse button turns it around the walker as it does
 * around a vehicle (sim/camera/look.ts). Turned upward it cannot go under the
 * floor, so from its lowest place it tilts up instead: that is how to look up
 * at the gate overhead. Where the world names a sight to look up at
 * (WalkToPlane.landmark), the camera does that by itself while the walker
 * faces the sight from a distance, as far as it can with the walker still in
 * the view; for a sight too tall for that it also stands further back and
 * takes in a little more, as a photographer would.
 *
 * It keeps out of rock and trees the way the chase camera does, coming in
 * closer rather than looking through them, and stays above the floor the
 * walker can stand on. Over that floor it takes the way to be open, whatever
 * the world's distance field says: the field is too coarse for a stairway
 * cut into a mountain. It keeps out of the waiting plane in the same way,
 * which is not in the world's rock: with the walker's back to the plane the
 * camera would otherwise sit inside it. The world draws nothing nearer than
 * its camera's near plane (2 m in Zhangjiajie), so the camera never comes
 * closer to the walker than that; whatever of the plane is then still
 * between the two is nearer than the near plane, and so is not drawn.
 *
 * The floor is not drawn nearer than the near plane either, and a strip of
 * whatever lies under it would show along the bottom of the view wherever
 * the view reached floor that near: looking back down the stairs, where the
 * camera stands low over the steps behind the walker, and in a tall window
 * such as a phone held upright, which sees far down. So the camera stands as
 * much higher as it takes for the bottom of the view to clear the floor that
 * far out, and a tall window's view is no taller than TALLEST_VIEW.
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
/** The camera looks at a point this far ahead of the walker (m) and this far above their head (m: a little below it), so the walker sits below the middle of the view. */
const AHEAD = 1.6;
const AIM_ABOVE_HEAD = -0.25;
/** How far above the walker the camera sits, seen from the pivot (radians), and the highest and lowest it may be turned to. */
const ELEVATION = (14 * Math.PI) / 180;
const HIGHEST = (75 * Math.PI) / 180;
const LOWEST = (3 * Math.PI) / 180;
/** Turned further up than its lowest place, the view tilts up by this much for each radian asked for. */
const TILT_UP = 1.7;
/** Vertical field of view (degrees). */
const FOV = 52;
/** Windows narrower than this still see this much from side to side (radians), as far as a view no taller than TALLEST_VIEW (degrees) allows. */
const MIN_HORIZONTAL_VIEW = (64 * Math.PI) / 180;
const TALLEST_VIEW = 82;
/** How late the camera swings behind the walker after a turn (s). */
const YAW_LAG = 0.32;
/** How far ahead the floor is read to tip the view up or down stairs (m), how much of that slope it follows, and how quickly (s). */
const SLOPE_AHEAD = 3;
const SLOPE_SHARE = 0.5;
const SLOPE_TIME = 0.35;
/** Clear of rock and trees (m), and above the floor (m). */
const CLEARANCE = 0.8;
const ABOVE_FLOOR = 0.7;
/** Over the walker's floor, where the way is taken to be open, the line to the camera is looked along in steps of this (m). */
const OPEN_STEP = 0.4;
/** Clear of a box the camera keeps out of (m). */
const BOX_CLEARANCE = 0.35;
/**
 * Tipping up toward the world's landmark: the view rises until the landmark is this far above the middle of the
 * view (radians), but never so far that the walker's feet come nearer the bottom of the view than FEET_MARGIN
 * (radians). Only while the view faces the landmark (fully within FACING_FULL of it, not at all beyond
 * FACING_NONE), and only from a distance (fully beyond LANDMARK_FAR metres across the ground, not at all within
 * LANDMARK_NEAR, where it is overhead). It comes and goes over TIP_TIME seconds.
 */
const LANDMARK_ABOVE = (11 * Math.PI) / 180;
const FEET_MARGIN = (5 * Math.PI) / 180;
const FACING_FULL = (25 * Math.PI) / 180;
const FACING_NONE = (60 * Math.PI) / 180;
const LANDMARK_NEAR = 25;
const LANDMARK_FAR = 60;
const TIP_TIME = 0.7;
/**
 * Standing back for a tall landmark: where the view would have to look more than this much higher than it can
 * with the walker's feet in it (radians), the camera stands this much further behind the walker (m) and sees this
 * much more from top to bottom (degrees), which lets it look higher. It goes there and back over VISTA_TIME seconds.
 */
const VISTA_OVER = (4 * Math.PI) / 180;
const VISTA_BACK = 3.2;
const VISTA_WIDER = 4;
const VISTA_TIME = 0.9;
/** Never nearer the pivot than this (m): the near plane would cut the walker. */
const NEAREST = 2.7;
/**
 * Keeping the floor at the bottom of the view from being cut by the near plane: the bottom edge of the view must
 * stay above the floor out to this far beyond the near plane (m), by this much (m). It is looked at every
 * FLOOR_STEP metres of depth, at the middle of the bottom edge and at its two corners. The camera rises by what
 * that takes, RISE_MOST at most (m), at once, and comes down again over RISE_TIME seconds.
 */
const NEAR_MARGIN = 0.15;
const OVER_FLOOR = 0.05;
const FLOOR_STEP = 0.25;
const RISE_MOST = 2.5;
const RISE_TIME = 0.4;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** How high above the walker's head the camera sits (radians, seen from the head) with the view turned `up` radians upward. */
const elevationFor = (up: number) => clamp(ELEVATION - up, LOWEST, HIGHEST);

/** How far the view tilts up from the camera's lowest place (radians) with the view turned `up` radians upward. */
const tiltFor = (up: number) => Math.min(1.2, Math.max(0, LOWEST - (ELEVATION - up)) * TILT_UP);

/** How far below level the walker's feet are (radians), seen from the camera at its lowest place, `distance` metres from their head. */
const feetBelow = (distance: number) => Math.atan2(PIVOT_HEIGHT + Math.sin(LOWEST) * distance, Math.cos(LOWEST) * distance);

/**
 * How far above level the middle of the view looks (radians, negative looking down) with the view turned `up`
 * radians upward, the camera `distance` metres from the walker's head and the aim raised by `lift` metres.
 */
function axisFor(up: number, distance: number, lift: number): number {
  const elevation = elevationFor(up);
  const aim = AIM_ABOVE_HEAD + lift + Math.tan(tiltFor(up)) * (distance + AHEAD);
  return Math.atan2(aim - Math.sin(elevation) * distance, Math.cos(elevation) * distance + AHEAD);
}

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
  /** How far the view is turned up toward the landmark by itself (radians), eased. */
  private tip = 0;
  /** How far the camera has stood back for a tall landmark, 0 to 1, eased; and how far it should (set by tipToward). */
  private vista = 0;
  private vistaWanted = 0;
  /** How much higher the camera stands so that the near plane does not cut the floor at the bottom of the view (m), eased on the way down. */
  private rise = 0;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly field: CollisionField | undefined,
    private readonly floor: WalkToPlane["floor"],
    /** The sight to tip the view up toward (WalkToPlane.landmark), if the world has one. */
    private readonly landmark?: Vec3Tuple,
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
    const camera = this.camera;

    // The floor a few steps ahead: above the feet going up stairs, below them going down.
    const ahead = this.floor(walker.x - Math.sin(walker.heading) * SLOPE_AHEAD, walker.z - Math.cos(walker.heading) * SLOPE_AHEAD);
    const liftNow = ahead === null ? 0 : clamp(ahead - walker.y, -3, 3) * SLOPE_SHARE;
    const settling = !this.settled;
    if (settling) {
      this.yaw = walker.heading;
      this.lift = liftNow;
      this.room = 1;
      this.vista = 0;
      this.settled = true;
    } else {
      this.yaw = wrap(this.yaw + wrap(walker.heading - this.yaw) * toward(YAW_LAG));
      this.lift += (liftNow - this.lift) * toward(SLOPE_TIME);
    }

    const yaw = this.yaw + turn.yaw;
    const pivotX = walker.x;
    const pivotY = walker.y + PIVOT_HEIGHT;
    const pivotZ = walker.z;
    // How far the view is turned upward: by itself toward the landmark, and from there by the mouse.
    if (settling) {
      // Nothing to ease from. How far the view tips up depends on how far back the camera stands and on the room
      // behind the walker, and those on where tipping puts the camera, so work each out from the others a few times.
      for (let pass = 0; pass < 3; pass++) {
        this.tip = this.tipToward(pivotX, pivotY, pivotZ, yaw);
        this.vista = this.vistaWanted;
        this.room = this.roomBehind(pivotX, pivotY, pivotZ, yaw, elevationFor(this.tip - turn.pitch));
      }
    } else {
      this.tip += (this.tipToward(pivotX, pivotY, pivotZ, yaw) - this.tip) * toward(TIP_TIME);
      this.vista += (this.vistaWanted - this.vista) * toward(VISTA_TIME);
    }
    const up = this.tip - turn.pitch;
    const elevation = elevationFor(up);
    // What is asked for below the camera's lowest place tilts the view up from there instead.
    const tilt = tiltFor(up);
    const outX = Math.sin(yaw) * Math.cos(elevation);
    const outY = Math.sin(elevation);
    const outZ = Math.cos(yaw) * Math.cos(elevation);

    // Rock or the plane in the way: come closer rather than look through it, but never so close that the walker is cut.
    const room = this.roomBehind(pivotX, pivotY, pivotZ, yaw, elevation);
    // In quickly, out slowly, so the view does not pump.
    this.room += (room - this.room) * (room < this.room ? toward(0.05) : toward(0.5));
    const distance = Math.max(NEAREST, this.reach() * Math.min(this.room, room + 0.2));

    const x = pivotX + outX * distance;
    const z = pivotZ + outZ * distance;
    let y = pivotY + outY * distance;
    // Looking back down stairs the floor rises behind the walker: stay above it. Off the floor, keeping clear of
    // rock is enough; the ground's own height would lift the camera over every tree beside the plaza.
    const under = this.floor(x, z);
    if (under !== null) y = Math.max(y, under + ABOVE_FLOOR);

    const raise = Math.tan(tilt) * (distance + AHEAD);
    const aimX = pivotX - Math.sin(yaw) * AHEAD;
    const aimY = pivotY + AIM_ABOVE_HEAD + this.lift + raise;
    const aimZ = pivotZ - Math.cos(yaw) * AHEAD;
    const fov = this.fieldOfView(this.vista);
    // Higher where the bottom of the view would otherwise reach floor too near to be drawn: up at once, since a
    // strip of what lies under the floor would show meanwhile, and down again slowly.
    const rise = this.riseOverFloor(x, y, z, aimX, aimY, aimZ, fov);
    this.rise = settling || rise > this.rise ? rise : this.rise + (rise - this.rise) * toward(RISE_TIME);
    y += this.rise;

    camera.position.set(x, y, z);
    camera.up.set(0, 1, 0);
    camera.lookAt(aimX, aimY, aimZ);
    if (Math.abs(fov - camera.fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /** How far behind the walker's head the camera sits with nothing in its way (m): further while it stands back for a tall landmark. */
  private reach(): number {
    return DISTANCE + VISTA_BACK * this.vista;
  }

  /**
   * The view from top to bottom (degrees) with the camera stood back by `vista`, 0 to 1. A tall, narrow window
   * gets a taller view, so the sides stay in sight, up to TALLEST_VIEW: taller than that, the bottom of the view
   * would look almost straight down at the floor under the camera.
   */
  private fieldOfView(vista: number): number {
    const narrow = (2 * Math.atan(Math.tan(MIN_HORIZONTAL_VIEW / 2) / Math.max(this.camera.aspect, 0.01)) * 180) / Math.PI;
    return clamp(Math.max(FOV + VISTA_WIDER * vista, narrow), 20, TALLEST_VIEW);
  }

  /**
   * How much higher than (x, y, z) the camera must stand (m), looking at (aimX, aimY, aimZ) with a view `fov`
   * degrees tall, for the bottom edge of its view to stay above the floor until it is far enough out to be drawn:
   * a little beyond the near plane. Only the floor the walker can stand on is looked at.
   */
  private riseOverFloor(x: number, y: number, z: number, aimX: number, aimY: number, aimZ: number, fov: number): number {
    const camera = this.camera;
    const clear = camera.near + NEAR_MARGIN;
    const tanUp = Math.tan((fov * Math.PI) / 360);
    const tanAcross = tanUp * camera.aspect;
    let rise = 0;
    // Standing higher, the camera looks down more steeply at the same point, which brings the bottom of the view
    // nearer again by a little: a few rounds settle it.
    for (let round = 0; round < 3 && rise < RISE_MOST; round++) {
      // The view's own axes from where the camera would stand: forward, to the right (level) and up.
      let forwardX = aimX - x;
      let forwardY = aimY - (y + rise);
      let forwardZ = aimZ - z;
      const length = Math.hypot(forwardX, forwardY, forwardZ);
      const level = Math.hypot(forwardX, forwardZ) / length;
      if (level < 1e-4) break;
      forwardX /= length;
      forwardY /= length;
      forwardZ /= length;
      const rightX = -forwardZ / level;
      const rightZ = forwardX / level;
      const upX = (-forwardX * forwardY) / level;
      const upZ = (-forwardZ * forwardY) / level;
      let more = 0;
      for (let side = -1; side <= 1; side++) {
        // Along the bottom edge of the view, at its left corner, its middle and its right corner, by depth into the view.
        const alongX = forwardX - upX * tanUp + rightX * tanAcross * side;
        const alongY = forwardY - level * tanUp;
        const alongZ = forwardZ - upZ * tanUp + rightZ * tanAcross * side;
        for (let depth = FLOOR_STEP; depth < clear + FLOOR_STEP; depth += FLOOR_STEP) {
          const far = Math.min(depth, clear);
          const floor = this.floor(x + alongX * far, z + alongZ * far);
          if (floor !== null) more = Math.max(more, floor + OVER_FLOOR - (y + rise + alongY * far));
        }
      }
      if (more <= 0) break;
      rise += more;
    }
    return Math.min(rise, RISE_MOST);
  }

  /**
   * How much of the camera's full distance is free behind the walker's head at (x, y, z), 0 to 1, with the camera
   * looking along `yaw` from `elevation` radians above the head: up to the first rock, tree or box to keep out of.
   */
  private roomBehind(x: number, y: number, z: number, yaw: number, elevation: number): number {
    const outX = Math.sin(yaw) * Math.cos(elevation);
    const outY = Math.sin(elevation);
    const outZ = Math.cos(yaw) * Math.cos(elevation);
    const reach = this.reach();
    let free = reach;
    const field = this.field;
    if (field) {
      let travelled = 0;
      for (let i = 0; i < 40 && travelled < reach; i++) {
        const px = x + outX * travelled;
        const pz = z + outZ * travelled;
        // Over the floor the walker may stand on, the way is open: the world keeps it so. Its distance field is
        // not asked there, since a baked field is too coarse to tell a stairway cut into rock from the rock.
        if (this.floor(px, pz) !== null) {
          travelled = Math.min(reach, travelled + OPEN_STEP);
          continue;
        }
        const clear = field.distance(px, y + outY * travelled, pz) - CLEARANCE;
        if (clear <= 0.02) break;
        travelled = Math.min(reach, travelled + clear);
      }
      free = travelled;
    }
    if (this.keepOut) free = Math.min(free, distanceToBox(this.keepOut, BOX_CLEARANCE, x, y, z, outX, outY, outZ));
    return free / reach;
  }

  /**
   * How far up the view should turn by itself (radians) to bring the landmark into it, looking along `yaw` from
   * the walker's head at (x, y, z). The mouse turns the view from there, so it can still look at the ground. It
   * also sets how far the camera should stand back for the landmark (`vistaWanted`).
   */
  private tipToward(x: number, y: number, z: number, yaw: number): number {
    this.vistaWanted = 0;
    const landmark = this.landmark;
    if (!landmark) return 0;
    const acrossX = landmark[0] - x;
    const acrossZ = landmark[2] - z;
    const across = Math.hypot(acrossX, acrossZ);
    if (across < LANDMARK_NEAR) return 0;
    const facing = (-Math.sin(yaw) * acrossX - Math.cos(yaw) * acrossZ) / across;
    const share = smoothstep(Math.cos(FACING_NONE), Math.cos(FACING_FULL), facing) * smoothstep(LANDMARK_NEAR, LANDMARK_FAR, across);
    if (share <= 0) return 0;
    // Where the middle of the view would like to look: below the landmark, which stands this far above level.
    const aim = Math.atan2(landmark[1] - y, across) - LANDMARK_ABOVE;
    // The highest it may look with the walker's feet still in the view: from where the camera usually stands,
    // and from where it stands now.
    const usual = (this.fieldOfView(0) * Math.PI) / 360 - feetBelow(DISTANCE) - FEET_MARGIN;
    this.vistaWanted = share * smoothstep(0, VISTA_OVER, aim - usual);
    const distance = Math.max(NEAREST, this.reach() * this.room);
    const highest = (this.fieldOfView(this.vista) * Math.PI) / 360 - feetBelow(distance) - FEET_MARGIN;
    const lift = this.lift;
    const axis = axisFor(0, distance, lift);
    const wanted = axis + Math.max(0, Math.min(highest, aim) - axis) * share;
    if (wanted <= axis + 1e-4) return 0;
    // The middle of the view rises steadily as the view is turned up, so halving finds how far to turn it.
    let low = 0;
    let high = 1.2;
    for (let i = 0; i < 16; i++) {
      const middle = (low + high) / 2;
      if (axisFor(middle, distance, lift) < wanted) low = middle;
      else high = middle;
    }
    return (low + high) / 2;
  }
}
