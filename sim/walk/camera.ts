/**
 * The camera while walking, which works the way Roblox's does. It circles the
 * walker's head at the end of an arm. Moving the mouse swings it round them
 * and up and down, as far as 80° either way, and with a mouse nothing swings
 * it back (Roblox's "Classic" camera). The wheel shortens and lengthens the
 * arm in Roblox's own steps, each a larger share of the distance the further
 * out the camera is, eased by a spring; wound all the way in, the view is
 * through the walker's own eyes. The keys that move the walker are read
 * against the way this camera looks (sim/walk/motion.ts), so W always goes
 * into the picture.
 *
 * Played with a finger, the camera is Roblox's "Follow" one, which is what
 * Roblox gives a touch screen: two seconds after the view was last turned by
 * hand, a walker who moves across the view draws the camera round after them,
 * as if it stood where it was and turned to watch them go, then came after
 * them to its usual distance (`follow`). Walking nearly straight into or out
 * of the picture leaves it be, and through the walker's eyes it never turns
 * by itself.
 *
 * It never looks through things. Whatever lies between the head and the end
 * of the arm brings the camera in closer at once, and when the way is clear
 * again it eases back out: the floor, rock (the world's collision field),
 * the waiting plane and the built things the world names
 * (WalkToPlane.solids). Tilted up from low down, the camera slides in along
 * the floor toward the walker rather than going under it, and beside a
 * terrace or a stairway it does not drop below their edge. Over the floor
 * the walker can stand on, the way is taken to be open whatever the world's
 * collision field says: the field is too coarse for a stairway cut into a
 * mountain. Things standing on that floor which the world has not named (a
 * person, a lantern) do not stop the camera either; it passes through them
 * as it swings by, though never lower than the floor they stand on.
 *
 * So that the walker can be seen from close by, and the world through their
 * eyes at all, the camera draws from much nearer on foot than a world sets
 * for flying: its near plane is NEAR metres out, and the world's own is put
 * back when the flight takes over (`release`).
 *
 * The first view of a visit is the one thing the camera chooses for itself:
 * behind the walker, tilted so that the sight the walk leads to
 * (WalkToPlane.landmark) is in the picture above their head.
 *
 * While the walker's player chooses their avatar (WalkSession.dress), the walk
 * swings the camera round to face them (`swingTo`), keeps it within a range of
 * distances (`setZoomRange`), and has the walker stand off to one side of the
 * picture, clear of the avatar editor (`setSubject`): the camera and the point
 * it looks at move across the view together, so nothing turns.
 */
import type * as THREE from "three/webgpu";
import type { CollisionField, SolidBox, Vec3Tuple, WalkToPlane } from "../core/types";

/** Where the walker is drawn this frame: their feet. */
export interface WalkerView {
  x: number;
  y: number;
  z: number;
  /** Height of what the walker stands on (m), below the feet in a jump: the floor, or the top of something standing on it (WalkToPlane.top). */
  ground?: number;
}

/** Metres to one of Roblox's studs: its distances below are given in studs, as Roblox has them. */
const STUD = 0.28;
/** How far from the head the camera starts (studs), and in a window taller than it is wide, where less fits in beside the walker. */
const DEFAULT_ZOOM = 12.5;
const PORTRAIT_ZOOM = 25;
/** Wound in nearer than this (studs) the view goes to the walker's own eyes; winding out from there starts here. */
const FIRST_PERSON_BELOW = 1;
/** What Roblox calls the distance in first person (studs). The camera itself is then at the eyes. */
const FIRST_PERSON = 0.5;
/** The furthest the wheel takes the camera (studs): about 15 m, from where the walker is small on the plaza. */
const FARTHEST = 54;
/** The distances a controller's R3 moves the camera between (studs), as Roblox's does: through the walker's eyes, near and far. */
const PAD_ZOOMS = [0, 10, 20];
/** Each click of the wheel changes the distance by one stud and this share of the distance. */
const ZOOM_CURVATURE = 0.5;
/** The spring that carries the camera to a new distance: its frequency (Hz). It is critically damped, so it never overshoots. */
const ZOOM_STIFFNESS = 4.5;
/** The furthest the view tilts up or down (radians), and how far down it looks where a walk has no sight to show. */
const MOST_TILT = (80 * Math.PI) / 180;
const USUAL_TILT = (15 * Math.PI) / 180;
/** The least share of a finger's drag that still tilts the view further from level (`tiltByFinger`). */
const FINGER_LEAST = 0.25;
/** The first view puts the walk's landmark this share of the way from the middle of the picture to its top, tilting up no further than this (radians). */
const LANDMARK_AT = 0.62;
const FIRST_MOST_UP = (25 * Math.PI) / 180;
/** Vertical field of view (degrees): Roblox's. */
const FOV = 70;
/** Windows narrower than this still see this much from side to side (radians), as far as a view no taller than TALLEST_VIEW (degrees) allows. */
const MIN_HORIZONTAL_VIEW = (64 * Math.PI) / 180;
const TALLEST_VIEW = 82;
/** The near plane on foot (m). The far scenery's depth holds steady down to this; nearer and it begins to flicker. */
export const NEAR = 0.1;
/** The camera keeps this far above the floor, clear of rock, and clear of the plane and the world's solid boxes (m): room for the near plane's corners. */
const ABOVE_FLOOR = 0.25;
const CLEAR_OF_ROCK = 0.5;
const CLEAR_OF_BOX = 0.3;
/** The arm is looked along in steps of this (m) where the walker's floor lies under it. */
const ARM_STEP = 0.25;
/** The camera is also kept above any floor within this far of it across the ground (m), which is asked about in eight directions round it. */
const CAMERA_ROOM = 0.3;
const AROUND: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_, i) => {
  const angle = (i / 8) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle)] as const;
});
/** A stretch of the arm with no floor under it that is no longer than this across the ground (m) is over something standing on the floor, not past its edge; the floor's far side is looked for every FIND_STEP metres. */
const GAP = 1.5;
const FIND_STEP = 0.3;
/** Past an edge of the floor the ground is taken to fall away from the floor's level by this much for each metre from the edge, and the arm is looked along in strides no longer than EDGE_STRIDE (m). */
const FALL_AWAY = 0.5;
const EDGE_STRIDE = 0.5;
/**
 * How much of the walker shows with the camera near their head, as Roblox works it out: nothing at DIST_GONE studs
 * or nearer, and from there to DIST_SOLID a share growing evenly with the distance; but whenever that share is
 * more than HALF (from 1.25 studs out) all of them shows.
 */
const DIST_SOLID = 2;
const DIST_GONE = 0.5;
const HALF = 0.5;
/** How long a swing of the view to a new direction takes (s), and how quickly the walker's place on the view eases to a new one (s). */
const SWING_TIME = 0.6;
const SUBJECT_EASE = 0.18;
/** With a finger (Roblox's Follow camera), the view swings round after the walker only this long (s) after it was last turned by hand. */
const FOLLOW_AFTER = 2;
/** ... and only for a swing larger than this (radians) a second: a walker going almost straight into or out of the picture does not turn it. */
const FOLLOW_LEAST = 0.4;
/**
 * Roblox's Shift Lock (`setShoulder`): how quickly the camera's focus eases back out over the walker's shoulder once
 * whatever kept it in is out of the way (s). It comes in at once.
 */
const SHOULDER_EASE = 0.06;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function wrap(angle: number): number {
  const turn = Math.PI * 2;
  return angle - turn * Math.floor((angle + Math.PI) / turn);
}

/**
 * How far along the line from (ox, oy, oz) in the direction (dx, dy, dz) the box begins, with `margin` added all
 * round it (m): 0 if the line starts inside, Infinity if it misses.
 */
function distanceToBox(box: Readonly<SolidBox>, margin: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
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

/** What the camera needs to know of a walk: its floor, and what it has to show and to keep out of. */
export type WalkSurroundings = Pick<WalkToPlane, "floor" | "landmark" | "solids">;

export class WalkCamera {
  /** Which way the view looks across the ground (radians, as a heading: 0 north, positive left). */
  private yaw = 0;
  /** How far the view is tilted down (radians): positive has the camera above the head looking down, negative below it looking up. */
  private tilt = USUAL_TILT;
  /** The distance asked for (studs): FIRST_PERSON through the walker's eyes. */
  private zoom = DEFAULT_ZOOM;
  /** Where the spring has the camera now: its distance from the head (m) and how fast that is changing (m/s). */
  private distance = DEFAULT_ZOOM * STUD;
  private speed = 0;
  /** The first update after a reset puts the camera straight where it is asked to be. */
  private fresh = true;
  /** The camera's distance was still changing at the last update. */
  private moving = false;
  /** The waiting plane, while there is one. */
  private plane: SolidBox | null = null;
  /**
   * The camera swings round after the walker as Roblox's does on a touch screen (its "Follow" camera) rather than
   * only when turned by hand. Set while the walk is played with a finger.
   */
  follow = false;
  /** Seconds since the view was last turned by hand. */
  private sinceTurned = 0;
  /** Where the camera stood across the ground at the last update, at the distance asked for and before anything in the way brought it in: what Follow swings it from. Only while `followFrom` is true. */
  private lastX = 0;
  private lastZ = 0;
  private followFrom = false;
  /** Height of what the walker stood on at the last update (WalkerView.ground), if they said. */
  private standingOn: number | null = null;
  /** A swing of the view under way (`swingTo`): from and to which direction and tilt, and how far through it is (s). */
  private swing: { fromYaw: number; fromTilt: number; toYaw: number; toTilt: number; time: number } | null = null;
  /**
   * Where on the view the walker stands (`setSubject`): the point `raise` metres below the middle of their head is
   * at x, y across and up the view (-1 to 1), eased toward what was last asked.
   */
  private subjectX = 0;
  private subjectY = 0;
  private subjectRaise = 0;
  private subjectWanted = { x: 0, y: 0, raise: 0 };
  /** The arm out to the camera this frame, for each metre out (`armFor`). */
  private readonly armNow = { x: 0, y: 0, z: 0 };
  /** The nearest and furthest the camera may be asked to stand (studs), or null for Roblox's own. */
  private zoomRange: readonly [number, number] | null = null;
  /**
   * Roblox's Shift Lock (`setShoulder`): how far to the right of the head the camera's focus is asked to stand (m),
   * how far it stands now (less where something is in the way), and whether it was just asked for, when it goes
   * there at once.
   */
  private shoulder = 0;
  private side = 0;
  private shoulderAsked = false;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly field: CollisionField | undefined;
  private readonly floor: WalkToPlane["floor"];
  private readonly landmark: Vec3Tuple | undefined;
  private readonly solids: readonly SolidBox[];
  private readonly headHeight: number;
  /** The near plane the camera came with, to put back when the walk is over. */
  private readonly flyingNear: number;

  /**
   * `headHeight` is how far above the walker's feet the middle of their head is (m): the camera turns about it.
   *
   * The fields are set by hand rather than declared in the parameter list, and nothing is imported but types, so
   * that Node can load this file as it is for tools/sim-verify/flight-check.mjs, which moves the camera without a
   * browser.
   */
  constructor(camera: THREE.PerspectiveCamera, field: CollisionField | undefined, walk: WalkSurroundings, headHeight: number) {
    this.camera = camera;
    this.field = field;
    this.floor = walk.floor;
    this.landmark = walk.landmark;
    this.solids = walk.solids ?? [];
    this.headHeight = headHeight;
    this.flyingNear = camera.near;
  }

  /** Keep the camera out of this box as it is kept out of the world's own: the waiting plane. Null: there is none. */
  avoid(box: SolidBox | null): void {
    this.plane = box;
  }

  /**
   * The view a visit starts with: from behind a walker at `walker` who faces `heading`, at the usual distance,
   * tilted to have the walk's landmark in the picture.
   */
  reset(walker: Readonly<WalkerView>, heading: number): void {
    this.yaw = wrap(heading);
    this.zoom = this.camera.aspect < 1 ? PORTRAIT_ZOOM : DEFAULT_ZOOM;
    this.tilt = USUAL_TILT;
    const landmark = this.landmark;
    if (landmark) {
      const pivotY = walker.y + this.headHeight;
      const across = Math.hypot(landmark[0] - walker.x, landmark[2] - walker.z);
      const facing = across > 1 ? (-Math.sin(heading) * (landmark[0] - walker.x) - Math.cos(heading) * (landmark[2] - walker.z)) / across : 0;
      // Only a landmark the walker faces is worth tilting for.
      if (facing > 0.7) {
        const above = Math.atan2(landmark[1] - pivotY, across);
        const half = (this.fieldOfView() * Math.PI) / 360;
        this.tilt = clamp(-(above - LANDMARK_AT * half), -FIRST_MOST_UP, USUAL_TILT);
      }
    }
    this.fresh = true;
    // As with a camera just made in Roblox, it waits a while before it follows, and from where it now stands.
    this.sinceTurned = 0;
    this.followFrom = false;
  }

  /** Turns the view by hand: `yaw` to the left and `tilt` downward (radians), as far as it tilts. */
  turn(yaw: number, tilt: number): void {
    if (yaw === 0 && tilt === 0) return;
    // A hand on the view takes it from a swing under way.
    this.swing = null;
    this.yaw = wrap(this.yaw + yaw);
    this.tilt = clamp(this.tilt + tilt, -MOST_TILT, MOST_TILT);
    this.sinceTurned = 0;
  }

  /**
   * Tilts the view as a finger dragged over a touch screen asks: `tilt` downward (radians). As in Roblox, the
   * further the view is tilted already, the less of a drag that tilts it further counts, down to FINGER_LEAST of
   * it looking straight up or down, while a drag back toward level counts in full. A thumb's quick flick then
   * does not throw the view against its stop.
   */
  tiltByFinger(tilt: number): void {
    if (tilt === 0) return;
    if (tilt * this.tilt > 0) {
      const share = 1 - Math.pow((2 * Math.abs(this.tilt)) / Math.PI, 0.75);
      tilt *= FINGER_LEAST + (1 - FINGER_LEAST) * share;
    }
    this.turn(0, tilt);
  }

  /** Points the view along `heading`, tilted down by `tilt` (radians), as turning it by hand would. */
  look(heading: number, tilt: number): void {
    this.swing = null;
    this.yaw = wrap(heading);
    this.tilt = clamp(tilt, -MOST_TILT, MOST_TILT);
    this.sinceTurned = 0;
  }

  /** Swings the view round to look along `heading`, tilted down by `tilt` (radians), easing over SWING_TIME the shorter way round. */
  swingTo(heading: number, tilt: number): void {
    this.swing = { fromYaw: this.yaw, fromTilt: this.tilt, toYaw: wrap(heading), toTilt: clamp(tilt, -MOST_TILT, MOST_TILT), time: 0 };
    this.sinceTurned = 0;
  }

  /**
   * Has the walker stand at x, y on the view (-1 to 1 across and up it) rather than in its middle: the point `raise`
   * metres below the middle of their head is put there. 0, 0, 0 puts the head back in the middle. Eased.
   */
  setSubject(x: number, y: number, raise = 0): void {
    this.subjectWanted = { x: clamp(x, -0.9, 0.9), y: clamp(y, -0.9, 0.9), raise };
  }

  /**
   * Roblox's Shift Lock: the camera's focus stands `metres` to the right of the walker's head, along the view's
   * right, and the arm goes out from there rather than from the head, so the view looks past the head from over
   * the right shoulder, the way it looked before. As in Roblox, not through the walker's own eyes. Unlike Roblox's,
   * which lets the focus go into a wall beside the walker and see through it, the focus comes in toward the head as
   * far as anything in the way asks. 0 puts it back on the head.
   */
  setShoulder(metres: number): void {
    const asked = Math.max(0, metres);
    if (asked === this.shoulder) return;
    this.shoulder = asked;
    this.shoulderAsked = true;
  }

  /** How far to the right of the head the camera's focus stands now (m): what `setShoulder` asked, or less where something is in the way. */
  get shoulderOffset(): number {
    return this.side;
  }

  /** Keeps the camera between `nearest` and `furthest` metres from the head, or with null lets it go where Roblox's would. */
  setZoomRange(range: readonly [nearest: number, furthest: number] | null): void {
    this.zoomRange = range ? [range[0] / STUD, range[1] / STUD] : null;
    if (range) this.setZoom(this.zoom);
  }

  /**
   * The wheel: `clicks` of it toward the walker (negative: away). Each changes the distance as a click does in
   * Roblox, by a stud and half the distance again, so that the same number of clicks back undoes it. Closer than
   * FIRST_PERSON_BELOW is through the walker's eyes, and the first click out from there starts at that distance.
   */
  zoomBy(clicks: number): void {
    if (clicks === 0) return;
    const out = -clicks;
    let next: number;
    if (this.firstPerson) {
      if (out <= 0) return;
      next = FIRST_PERSON_BELOW;
    } else if (out > 0) {
      next = this.zoom + out * (1 + this.zoom * ZOOM_CURVATURE);
    } else {
      next = (this.zoom + out) / (1 - out * ZOOM_CURVATURE);
    }
    this.setZoom(next);
  }

  /**
   * A controller's right stick pressed in (R3), as Roblox has it: the camera goes to the furthest of PAD_ZOOMS that
   * is nearer than where it is by more than half the way to the next one out (or to FARTHEST, beyond the last), and
   * from the nearest back to the furthest. From where a walk starts that is through the walker's eyes, then 20
   * studs, 10, and the eyes again.
   */
  padZoom(): void {
    let beyond = FARTHEST;
    for (let i = PAD_ZOOMS.length - 1; i >= 0; i--) {
      let level = PAD_ZOOMS[i];
      if (beyond < level) continue;
      if (level < FIRST_PERSON) {
        level = FIRST_PERSON;
        if (beyond === level) break;
      }
      if (this.zoom > level + (beyond - level) / 2) {
        this.setZoom(level);
        return;
      }
      beyond = level;
    }
    this.setZoom(PAD_ZOOMS[PAD_ZOOMS.length - 1]);
  }

  /** Asks for the camera `metres` from the head: nearer than the nearest it stands off, through the walker's eyes. */
  setDistance(metres: number): void {
    this.setZoom(metres / STUD);
  }

  private setZoom(studs: number): void {
    const range = this.zoomRange;
    if (range) {
      this.zoom = clamp(studs, range[0], range[1]);
      return;
    }
    this.zoom = studs < FIRST_PERSON_BELOW ? FIRST_PERSON : Math.min(studs, FARTHEST);
  }

  /** Skips the spring: the next update puts the camera straight at the distance asked for, as far as things in the way allow. */
  arrive(): void {
    this.fresh = true;
  }

  /** Which way the view looks across the ground (radians, as a heading): the keys move the walker against this. */
  get heading(): number {
    return this.yaw;
  }

  /** How far the view is tilted down (radians, negative up). */
  get tiltDown(): number {
    return this.tilt;
  }

  /** The view is through the walker's own eyes, or on its way there. */
  get firstPerson(): boolean {
    return this.zoom < FIRST_PERSON_BELOW;
  }

  /** How far from the head the camera is asked to be (m): 0 through the walker's eyes. */
  get wanted(): number {
    return this.firstPerson ? 0 : this.zoom * STUD;
  }

  /** How far from the head the camera is now (m). */
  get arm(): number {
    return this.distance;
  }

  /** How much of the walker should show from where the camera is, 1 to 0: they fade as it closes on their head. */
  get walkerShown(): number {
    const shown = clamp((this.distance / STUD - DIST_GONE) / (DIST_SOLID - DIST_GONE), 0, 1);
    return shown > HALF ? 1 : shown;
  }

  /** True while the camera is still on its way to the distance asked for: a paused view should go on being drawn. */
  get settling(): boolean {
    const wanted = this.subjectWanted;
    return this.moving || this.swing !== null || Math.abs(wanted.x - this.subjectX) > 1e-4 || Math.abs(wanted.y - this.subjectY) > 1e-4 || Math.abs(wanted.raise - this.subjectRaise) > 1e-4;
  }

  /** The walk is over: the camera draws again from as near as it did before. */
  release(): void {
    const camera = this.camera;
    if (camera.near === this.flyingNear) return;
    camera.near = this.flyingNear;
    camera.updateProjectionMatrix();
  }

  /** Puts the camera where it belongs this frame, for a walker whose feet are at `walker`. */
  update(walker: Readonly<WalkerView>, dt: number): void {
    const camera = this.camera;
    const headX = walker.x;
    const headY = walker.y + this.headHeight;
    const headZ = walker.z;
    this.standingOn = walker.ground ?? null;
    if (dt > 0) this.sinceTurned += dt;
    // A long gap between frames (the tab was hidden, the page busy) starts Follow afresh, as in Roblox.
    if (dt > 1) this.followFrom = false;
    if (this.follow && this.followFrom && !this.firstPerson && this.sinceTurned >= FOLLOW_AFTER) this.followWalker(headX, headZ, dt);
    const swing = this.swing;
    if (swing) {
      swing.time += Math.max(0, dt);
      const through = Math.min(1, swing.time / SWING_TIME);
      const eased = through * through * (3 - 2 * through);
      this.yaw = wrap(swing.fromYaw + wrap(swing.toYaw - swing.fromYaw) * eased);
      this.tilt = swing.fromTilt + (swing.toTilt - swing.fromTilt) * eased;
      if (through >= 1) this.swing = null;
    }
    const wanted = this.subjectWanted;
    const ease = dt > 0 ? 1 - Math.exp(-dt / SUBJECT_EASE) : 1;
    this.subjectX += (wanted.x - this.subjectX) * ease;
    this.subjectY += (wanted.y - this.subjectY) * ease;
    this.subjectRaise += (wanted.raise - this.subjectRaise) * ease;
    // Shift Lock's focus, over the walker's right shoulder (`setShoulder`): out along the view's right, as far as is
    // clear of anything in the way, at once when that is nearer and easing back out when it is further.
    let side = 0;
    if (this.shoulder > 0 && !this.firstPerson) {
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      const clear = Math.min(this.shoulder, this.clearAlong(headX, headY, headZ, rightX, 0, rightZ, this.shoulder));
      if (this.fresh || dt <= 0 || this.shoulderAsked || clear <= this.side) side = clear;
      else side = this.side + (clear - this.side) * (1 - Math.exp(-dt / SHOULDER_EASE));
    }
    this.shoulderAsked = false;
    this.side = side;
    const pivotX = headX + Math.cos(this.yaw) * side;
    const pivotY = headY;
    const pivotZ = headZ - Math.sin(this.yaw) * side;
    // From the focus out along the arm to the camera: behind the way the view looks, and above it by the tilt.
    const level = Math.cos(this.tilt);
    const outX = Math.sin(this.yaw) * level;
    const outY = Math.sin(this.tilt);
    const outZ = Math.cos(this.yaw) * level;
    const { x: armX, y: armY, z: armZ } = this.armFor(this.yaw, this.tilt, this.subjectX, this.subjectY, this.subjectRaise, this.distance, this.armNow);
    const armLength = Math.hypot(armX, armY, armZ);

    // The spring carries the distance toward what is asked for, and whatever is in the way stops it short at once.
    const goal = this.wanted;
    let most = FARTHEST * STUD;
    if (goal > 0) most = this.clearAlong(pivotX, pivotY, pivotZ, armX / armLength, armY / armLength, armZ / armLength, Math.max(goal, this.distance) * armLength) / armLength;
    if (this.fresh || dt <= 0) {
      if (this.fresh) {
        this.distance = Math.min(goal, most);
        this.speed = 0;
      } else {
        this.distance = Math.min(this.distance, most);
      }
      this.fresh = false;
    } else {
      const rate = ZOOM_STIFFNESS * 2 * Math.PI;
      const offset = goal - this.distance;
      const step = rate * dt;
      const decay = Math.exp(-step);
      let distance = goal + (this.speed * dt - offset * (step + 1)) * decay;
      let speed = ((offset * rate - this.speed) * step + this.speed) * decay;
      if (distance < 0) {
        distance = 0;
        speed = 0;
      } else if (distance > most) {
        distance = most;
        speed = 0;
      }
      this.distance = distance;
      this.speed = speed;
    }
    const distance = this.distance;
    this.moving = Math.abs(Math.min(goal, most) - distance) > 1e-3 || Math.abs(this.speed) > 1e-3;

    camera.position.set(pivotX + armX * distance, pivotY + armY * distance, pivotZ + armZ * distance);
    // Where Roblox would have had the camera: at the distance asked for, whatever came in the way (FIRST_PERSON
    // studs out through the walker's eyes).
    const nominal = this.zoom * STUD;
    this.lastX = headX + outX * nominal;
    this.lastZ = headZ + outZ * nominal;
    this.followFrom = true;
    camera.up.set(0, 1, 0);
    // The same way from anywhere along the arm, the eyes included: back down the arm.
    camera.lookAt(camera.position.x - outX, camera.position.y - outY, camera.position.z - outZ);
    const fov = this.fieldOfView();
    if (Math.abs(fov - camera.fov) > 0.01 || camera.near !== NEAR) {
      camera.fov = fov;
      camera.near = NEAR;
      camera.updateProjectionMatrix();
    }
  }

  /**
   * The arm out from the focus to the camera, for each metre the camera stands out (`setDistance`), looking the way
   * `yaw` says tilted down `tilt`, written into `out`: behind the way the view looks and above it by the tilt. With
   * the walker off the middle of the view (`setSubject`: `subjectX`, `subjectY`, and `raise` metres below the head
   * at `distance` out), the camera stands off to the side and above or below by as much, for each metre out, as
   * puts their head where it is asked to be, looking the same way: along the view's right (across the ground) and
   * up (square to the right and the way it looks).
   */
  private armFor(yaw: number, tilt: number, subjectX: number, subjectY: number, raise: number, distance: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const level = Math.cos(tilt);
    const tanUp = Math.tan((this.fieldOfView() * Math.PI) / 360);
    const tanAcross = tanUp * this.camera.aspect;
    const raiseShare = distance > 0.05 ? raise / distance : 0;
    const across = -subjectX * tanAcross;
    const up = -(subjectY * tanUp + raiseShare);
    out.x = Math.sin(yaw) * level + Math.cos(yaw) * across - Math.sin(yaw) * Math.sin(tilt) * up;
    out.y = Math.sin(tilt) + Math.cos(tilt) * up;
    out.z = Math.cos(yaw) * level - Math.sin(yaw) * across - Math.cos(yaw) * Math.sin(tilt) * up;
    return out;
  }

  /**
   * How far out the camera could stand (as `setDistance` counts, up to `reach`) from the walker's head at (x, y, z),
   * looking the way `yaw` says tilted down `tilt`, with the walker where `setSubject` last asked to have them on the
   * view: as far as the first thing in the way. The arm out to it, for each of those metres, is written into `arm`.
   * No Shift Lock: the arm goes out from the head.
   */
  roomFor(x: number, y: number, z: number, yaw: number, tilt: number, reach: number, arm: { x: number; y: number; z: number }): number {
    const wanted = this.subjectWanted;
    this.armFor(yaw, tilt, wanted.x, wanted.y, wanted.raise, reach, arm);
    const length = Math.hypot(arm.x, arm.y, arm.z);
    return this.clearAlong(x, y, z, arm.x / length, arm.y / length, arm.z / length, reach * length) / length;
  }

  /**
   * Roblox's Follow camera: turns the view to look from where the camera stood last frame toward the head at
   * (x, z) now, across the ground, unless that is a turn of no more than FOLLOW_LEAST radians a second. The camera
   * then goes out from the head along that line, so it trails after a walker who moves across the view.
   */
  private followWalker(x: number, z: number, dt: number): void {
    const towardX = x - this.lastX;
    const towardZ = z - this.lastZ;
    if (towardX * towardX + towardZ * towardZ < 1e-12) return;
    // The view looks back down the arm, (-sin, -cos) of its heading across the ground.
    const swing = wrap(Math.atan2(-towardX, -towardZ) - this.yaw);
    if (Math.abs(swing) > 1e-4 && Math.abs(swing) > FOLLOW_LEAST * dt) this.yaw = wrap(this.yaw + swing);
  }

  /**
   * The view from top to bottom (degrees). A tall, narrow window gets a taller view, so the sides stay in sight,
   * up to TALLEST_VIEW.
   */
  private fieldOfView(): number {
    const narrow = (2 * Math.atan(Math.tan(MIN_HORIZONTAL_VIEW / 2) / Math.max(this.camera.aspect, 0.01)) * 180) / Math.PI;
    return clamp(Math.max(FOV, narrow), 20, TALLEST_VIEW);
  }

  /**
   * How far from the head at (x, y, z) the camera may be along the arm (dx, dy, dz), up to `reach` metres: as far
   * as the first thing in the way, less the room it keeps from it.
   */
  private clearAlong(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number): number {
    let clear = this.clearOfGround(x, y, z, dx, dy, dz, reach);
    if (this.plane) clear = Math.min(clear, distanceToBox(this.plane, CLEAR_OF_BOX, x, y, z, dx, dy, dz));
    for (const box of this.solids) clear = Math.min(clear, distanceToBox(box, CLEAR_OF_BOX, x, y, z, dx, dy, dz));
    clear = Math.max(0, clear);
    // The camera needs room beside it as well as along the arm: next to floor that lies higher than the camera
    // stands, it would look out from under that floor's edge. It comes in until it has that room.
    if (this.roomBeside(x, y, z, dx, dy, dz, clear)) return clear;
    let low = clear;
    let open = clear;
    do {
      low = open;
      open = Math.max(0, open - ARM_STEP);
    } while (open > 0 && !this.roomBeside(x, y, z, dx, dy, dz, open));
    for (let i = 0; i < 4; i++) {
      const middle = (open + low) / 2;
      if (this.roomBeside(x, y, z, dx, dy, dz, middle)) open = middle;
      else low = middle;
    }
    return open;
  }

  /** Whether the camera has room at `at` metres along the arm: no floor within CAMERA_ROOM of it that it is not ABOVE_FLOOR over. */
  private roomBeside(x: number, y: number, z: number, dx: number, dy: number, dz: number, at: number): boolean {
    const px = x + dx * at;
    const py = y + dy * at;
    const pz = z + dz * at;
    for (const [ox, oz] of AROUND) {
      const beside = this.floor(px + ox * CAMERA_ROOM, pz + oz * CAMERA_ROOM);
      if (beside !== null && py < beside + ABOVE_FLOOR) return false;
    }
    return true;
  }

  /**
   * As `clearAlong`, for the floor and the rock alone. The arm is looked along from the head outward. Over the
   * floor the walker may stand on, it must stay ABOVE_FLOOR over it. A short stretch with no floor is something
   * standing on the floor, over which the floor is taken to go on at the height it had. Past an edge of the
   * floor the ground is taken to fall away from the floor's level, FALL_AWAY metres for each metre from the edge,
   * so that the camera does not drop below a terrace beside its own retaining wall; there it also keeps clear of
   * rock.
   */
  private clearOfGround(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number): number {
    const floor = this.floor;
    const field = this.field;
    const level = Math.hypot(dx, dz);
    // How far along the arm is known to be clear.
    let open = 0;
    // The floor's height where the arm was last over it, and how far along the arm that was. Up on something that
    // stands on the floor, the walker is over no floor: what they stand on is the floor the arm starts from.
    let lastHeight = floor(x, z) ?? this.standingOn;
    let lastAt = 0;
    // How far along the arm the thing standing on the floor that it is now passing over reaches.
    let standingUntil = -1;
    // The arm was past an edge of the floor at the last place looked at.
    let pastEdge = false;
    for (let at = Math.min(ARM_STEP, reach), tries = 0; tries < 400; tries++) {
      const px = x + dx * at;
      const py = y + dy * at;
      const pz = z + dz * at;
      const under = floor(px, pz);
      let next: number;
      if (under !== null) {
        // Too low over the floor. Coming back to floor from past an edge, that floor's own edge is in the way,
        // and the camera stays outside it.
        if (py < under + ABOVE_FLOOR) return pastEdge ? open : this.aboveFloor(x, y, z, dx, dy, dz, open, at, lastHeight);
        pastEdge = false;
        lastHeight = under;
        lastAt = at;
        next = at + ARM_STEP;
      } else {
        // No floor here. Just past floor, it may be only something standing on it: then the floor goes on a
        // little further out.
        if (lastHeight !== null && at > standingUntil && lastAt >= at - ARM_STEP * 1.5 && level > 1e-3) {
          const across = this.floorBeyond(px, pz, dx / level, dz / level);
          if (across > 0) standingUntil = at + across / level;
        }
        if (lastHeight !== null && at <= standingUntil) {
          if (py < lastHeight + ABOVE_FLOOR) return this.aboveFloor(x, y, z, dx, dy, dz, open, at, lastHeight);
          lastAt = at;
          next = at + ARM_STEP;
        } else {
          pastEdge = true;
          if (lastHeight !== null) {
            // Past the floor's edge. The arm and the ground that falls away from the floor's level are both
            // straight lines, so where the arm comes too near that ground is worked out, not searched for.
            const closing = dy + FALL_AWAY * level;
            if (closing < 0) {
              const limit = (lastHeight + ABOVE_FLOOR + FALL_AWAY * level * lastAt - y) / closing;
              if (limit <= at) return Math.max(open, Math.min(limit, at));
              reach = Math.min(reach, limit);
            }
          }
          if (field) {
            // Clear of rock, a stride at a time: as long as the rock is far, but short enough not to step over
            // floor that begins again.
            const room = field.distance(px, py, pz) - CLEAR_OF_ROCK;
            if (room <= 0.02) return open;
            next = at + clamp(room, 0.1, EDGE_STRIDE);
          } else {
            next = at + EDGE_STRIDE;
          }
        }
      }
      open = at;
      if (at >= reach) return reach;
      at = Math.min(next, reach);
    }
    return open;
  }

  /**
   * The arm is clear of the floor at `open` metres along it and too low over it at `low`: how far along it the
   * camera may be, which is found by halving the stretch between the two. Where there is no floor between them,
   * something stands on it, and the floor is taken to lie at `standing`.
   */
  private aboveFloor(x: number, y: number, z: number, dx: number, dy: number, dz: number, open: number, low: number, standing: number | null): number {
    for (let i = 0; i < 5; i++) {
      const middle = (open + low) / 2;
      const under = this.floor(x + dx * middle, z + dz * middle) ?? standing;
      if (under !== null && y + dy * middle < under + ABOVE_FLOOR) low = middle;
      else open = middle;
    }
    return open;
  }

  /** From (x, z), which is off the floor, how far along (alongX, alongZ) the floor begins again (m), within GAP; 0 if it does not. */
  private floorBeyond(x: number, z: number, alongX: number, alongZ: number): number {
    for (let far = FIND_STEP; far <= GAP + 1e-6; far += FIND_STEP) {
      if (this.floor(x + alongX * far, z + alongZ * far) !== null) return far;
    }
    return 0;
  }
}
