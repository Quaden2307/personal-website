/**
 * The chase camera. It sits behind and a little above the vehicle and looks
 * past it at a point ahead, so the view shows where the vehicle is going.
 *
 * Most of how flying feels comes from here. The camera swings behind the
 * vehicle a moment late, so a turn shows the vehicle from the side and opens
 * the view into the turn. It leans with the bank, but less than the vehicle
 * does, so the horizon tilts without rolling over. Speed widens the view and
 * lets the vehicle pull ahead.
 *
 * Looking around (sim/camera/look.ts) turns this whole arrangement around the
 * vehicle, the camera and the point it looks at together, so the vehicle
 * keeps its place on screen while the view swings around it.
 */
import type * as THREE from "three/webgpu";
import type { CollisionField } from "../core/types";
import { wrapAngle } from "../flight/model";
import type { VehicleProfile } from "../flight/profile";

/** Where the vehicle is drawn this frame. */
export interface VehiclePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  /** 0 to 1, from scraping rock. */
  shake: number;
  /** Seconds flown, to drive the shake without random numbers. */
  time: number;
}

/**
 * Shares of the vehicle's pitch that the camera's position and its look-ahead
 * point follow. With these the vehicle stays at the same height on screen and
 * the horizon moves instead, down in a climb and up in a dive, without ever
 * leaving the view.
 */
const PITCH_SHARE = 0.6;
const LOOK_PITCH_SHARE = 0.55;
/** The camera keeps at least this far from rock (m). */
const CLEARANCE = 2.5;
/**
 * A vehicle on the ground stands nearer to it than that. The room for the camera is then looked for only from this
 * far (m) back along the line to the camera, where that line has risen clear of the ground the vehicle stands on.
 */
const GROUND_SKIP = 9;
/** How far the camera keeps from the vehicle's own body, where it is long enough to swing through the view (m). */
const BODY_CLEARANCE = 1.5;
/**
 * The head shows past the body when the line of sight to the top of the head passes at least this far outside the
 * body (m), and the top of the head is this far above its centre as the camera sees it (m).
 */
const SIGHT_MARGIN = 0.3;
const HEAD_TOP = 0.9;
/** The furthest the camera steps aside to see the head past the body, as a share of its distance behind (about 29°). */
const MOST_ASIDE = 0.55;
/** Windows narrower than this still see this much from side to side (radians). */
const MIN_HORIZONTAL_VIEW = (68 * Math.PI) / 180;
const DEG = Math.PI / 180;

/** How far the view is turned from straight behind the vehicle (radians): positive yaw turns it left, positive pitch tilts it down. */
export interface LookAngles {
  yaw: number;
  pitch: number;
}

const STRAIGHT_BEHIND: Readonly<LookAngles> = { yaw: 0, pitch: 0 };

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Scratch vectors for turning the view, so that a frame allocates nothing. */
const offset = { x: 0, y: 0, z: 0 };
const aim = { x: 0, y: 0, z: 0 };
const up = { x: 0, y: 1, z: 0 };
const spot = { x: 0, y: 0, z: 0 };
const eye = { x: 0, y: 0, z: 0 };
const headTop = { x: 0, y: 0, z: 0 };
const across = { x: 0, y: 0, z: 0 };
const sight = { step: 0, side: 0 };

/**
 * A vehicle's own long body (the dragon's), which the camera keeps out of (VehicleMesh.keepOut) and steps aside
 * from when it hides the head (VehicleMesh.hides).
 */
export interface KeepOut {
  keepOut?(point: { x: number; y: number; z: number }, margin: number, side: number): number;
  hides?(
    from: { x: number; y: number; z: number },
    to: { x: number; y: number; z: number },
    margin: number,
    across: { x: number; y: number; z: number },
    side: number,
    aside: { step: number; side: number },
  ): void;
}

/**
 * Turns a vector measured from the vehicle by the look angles: first tilted
 * over the vehicle (about the level axis across the camera's heading), then
 * swung around it (about the vertical).
 */
function turnView(v: { x: number; y: number; z: number }, heading: number, look: Readonly<LookAngles>): void {
  const backX = Math.sin(heading);
  const backZ = Math.cos(heading);
  // The vector as parts along the camera's back, right and up.
  const back = v.x * backX + v.z * backZ;
  const right = v.x * backZ - v.z * backX;
  const cosTilt = Math.cos(look.pitch);
  const sinTilt = Math.sin(look.pitch);
  const tiltedBack = back * cosTilt - v.y * sinTilt;
  const tiltedUp = back * sinTilt + v.y * cosTilt;
  const turned = heading + look.yaw;
  const turnedBackX = Math.sin(turned);
  const turnedBackZ = Math.cos(turned);
  v.x = turnedBackX * tiltedBack + turnedBackZ * right;
  v.y = tiltedUp;
  v.z = turnedBackZ * tiltedBack - turnedBackX * right;
}

export class ChaseCamera {
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private boost = 0;
  /** Share of the full distance the camera may sit at without touching rock. */
  private room = 1;
  /** Which side of the vehicle's own long body the camera is being kept on: 1 above, -1 below, 0 none (KeepOut). */
  private bodySide = 0;
  /** How far the camera is moved up (or down) to keep clear of that body, eased so a body that whips past does not jerk the view. */
  private bodyLift = 0;
  /** How far the camera has stepped aside so the body does not hide the head (m), and to which side: 1 right, -1 left. */
  private aside = 0;
  private asideSide = 0;
  private settled = false;
  /** The vehicle is on the ground (the plane's run at the gate), so the ground under it is not rock in the camera's way. */
  onGround = false;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly field: CollisionField | undefined,
    /** No shake for people who ask their system for less motion. */
    private readonly calm: boolean,
  ) {}

  /** Forget the smoothing: the next update puts the camera straight behind the vehicle. Used after a jump in position. */
  snap(): void {
    this.settled = false;
  }

  update(pose: VehiclePose, p: VehicleProfile, dt: number, look: Readonly<LookAngles> = STRAIGHT_BEHIND, clearOf?: KeepOut): void {
    const toward = (seconds: number) => (dt <= 0 ? 0 : 1 - Math.exp(-dt / Math.max(seconds, 0.001)));

    // How far beyond cruise speed the vehicle is: 0 at cruise, 1 at boost, negative when slow.
    const span = Math.max(1, p.boostSpeed - p.cruiseSpeed);
    const boostNow = clamp((pose.speed - p.cruiseSpeed) / span, -0.5, 1.25);
    const pitchNow = pose.pitch * PITCH_SHARE;
    const rollNow = pose.roll * p.cameraRoll;

    if (!this.settled) {
      this.yaw = pose.yaw;
      this.pitch = pitchNow;
      this.roll = rollNow;
      this.boost = boostNow;
      this.room = 1;
      this.bodySide = 0;
      this.bodyLift = 0;
      this.aside = 0;
      this.asideSide = 0;
      this.settled = true;
    } else {
      this.yaw = wrapAngle(this.yaw + wrapAngle(pose.yaw - this.yaw) * toward(p.cameraLag));
      this.pitch += (pitchNow - this.pitch) * toward(p.cameraLag * 1.3);
      this.roll += (rollNow - this.roll) * toward(0.16);
      this.boost += (boostNow - this.boost) * toward(0.45);
    }

    // Behind the vehicle along the camera's own, slightly late, heading.
    const cosPitch = Math.cos(this.pitch);
    const distance = p.cameraDistance * (1 + 0.16 * this.boost);
    offset.x = Math.sin(this.yaw) * cosPitch * distance;
    offset.y = -Math.sin(this.pitch) * distance + p.cameraHeight;
    offset.z = Math.cos(this.yaw) * cosPitch * distance;

    // Look past the vehicle along its true heading, so the view leads into turns, climbs and dives.
    const lookPitch = pose.pitch * LOOK_PITCH_SHARE;
    const cosLook = Math.cos(lookPitch);
    aim.x = -Math.sin(pose.yaw) * cosLook * p.cameraLookAhead;
    aim.y = Math.sin(lookPitch) * p.cameraLookAhead + p.cameraHeight * 0.35;
    aim.z = -Math.cos(pose.yaw) * cosLook * p.cameraLookAhead;
    up.x = 0;
    up.y = 1;
    up.z = 0;

    // Looking around turns all of it around the vehicle together.
    const turned = look.yaw !== 0 || look.pitch !== 0;
    if (turned) {
      turnView(offset, this.yaw, look);
      turnView(aim, this.yaw, look);
      turnView(up, this.yaw, look);
    }
    let offsetX = offset.x;
    let offsetY = offset.y;
    let offsetZ = offset.z;

    // Rock in the way: come closer to the vehicle rather than look through the rock.
    const field = this.field;
    if (field) {
      const length = Math.hypot(offsetX, offsetY, offsetZ);
      let travelled = this.onGround ? Math.min(length, GROUND_SKIP) : 0;
      for (let i = 0; i < 16 && travelled < length; i++) {
        const along = travelled / length;
        const free = field.distance(pose.x + offsetX * along, pose.y + offsetY * along, pose.z + offsetZ * along) - CLEARANCE;
        if (free <= 0.05) break;
        travelled = Math.min(length, travelled + free);
      }
      // Never closer than a third of the way, so the view cannot end up inside the vehicle.
      const room = Math.max(0.34, travelled / length);
      // In quickly, so rock never shows from the inside; out slowly, so the view does not pump.
      this.room += (room - this.room) * (room < this.room ? toward(0.05) : toward(0.5));
      this.room = Math.min(this.room, Math.max(room, 0.34) + 0.25);
      offsetX *= this.room;
      offsetY *= this.room;
      offsetZ *= this.room;
    }

    let x = pose.x + offsetX;
    let y = pose.y + offsetY;
    let z = pose.z + offsetZ;
    if (field?.groundHeight) y = Math.max(y, field.groundHeight(x, z) + 1.5);

    // In a steep dive the dragon's body rises behind its head straight toward the camera, and from behind it hides the
    // head. Step aside, level and across the view, just far enough for the line of sight to pass beside the body, to
    // whichever side needs the shorter step, and keep to that side until the view is clear again. Worked out from
    // where the camera would be, not where it is, so stepping aside never feeds back into how far to step.
    let asideWanted = 0;
    const toX = pose.x - x;
    const toY = pose.y - y;
    const toZ = pose.z - z;
    const reach = Math.hypot(toX, toY, toZ);
    const level = Math.hypot(toX, toZ);
    const levelEnough = reach > 1 && level > 0.05 * reach;
    if (levelEnough) {
      // Level and across the view, to the camera's right. Kept from the last frame when looking straight down.
      across.x = -toZ / level;
      across.y = 0;
      across.z = toX / level;
    }
    if (clearOf?.hides && !turned) {
      eye.x = x;
      eye.y = y;
      eye.z = z;
      if (levelEnough) {
        // The top of the head as the camera sees it: up from its centre, square to the line of sight.
        const dirY = toY / reach;
        const upX = -dirY * (toX / reach);
        const upY = 1 - dirY * dirY;
        const upZ = -dirY * (toZ / reach);
        const upLength = Math.hypot(upX, upY, upZ) || 1;
        headTop.x = pose.x + (upX / upLength) * HEAD_TOP;
        headTop.y = pose.y + (upY / upLength) * HEAD_TOP;
        headTop.z = pose.z + (upZ / upLength) * HEAD_TOP;
        clearOf.hides(eye, headTop, SIGHT_MARGIN, across, this.asideSide, sight);
        if (sight.step > 0) {
          this.asideSide = sight.side;
          asideWanted = Math.min(MOST_ASIDE * reach, sight.step);
        }
      }
    }
    // Never into rock: step only as far as stays clear of it.
    if (field && asideWanted > 0) {
      const side = this.asideSide;
      for (let k = 0; asideWanted > 0 && field.distance(x + across.x * asideWanted * side, y, z + across.z * asideWanted * side) < CLEARANCE; k++) {
        asideWanted = k < 3 ? asideWanted * 0.5 : 0;
      }
    }
    // Aside quickly, back slowly, as with rock.
    this.aside += (asideWanted - this.aside) * toward(asideWanted > this.aside ? 0.12 : 0.8);
    if (asideWanted === 0 && this.aside < 0.02) {
      this.aside = 0;
      this.asideSide = 0;
    }
    if (this.aside > 0) {
      x += across.x * this.aside * this.asideSide;
      z += across.z * this.aside * this.asideSide;
    }

    // The dragon is longer than the camera is far behind it: in a steep dive its body rises past the view, and pulling
    // up sweeps the view down through it. Stay clear of it, over or under it as the view came to it, unless that
    // would mean going into rock.
    let lift = 0;
    if (clearOf?.keepOut) {
      spot.x = x;
      spot.y = y;
      spot.z = z;
      this.bodySide = clearOf.keepOut(spot, BODY_CLEARANCE, this.bodySide);
      if (this.bodySide !== 0 && !(field && field.distance(spot.x, spot.y, spot.z) < CLEARANCE * 0.5)) lift = spot.y - y;
    } else {
      this.bodySide = 0;
    }
    // Away from the body at once, back to the usual place gently. The margin leaves room for the easing.
    const away = Math.abs(lift) > Math.abs(this.bodyLift) && lift * this.bodyLift >= 0;
    this.bodyLift += (lift - this.bodyLift) * toward(away ? 0.03 : 0.12);
    y += this.bodyLift;

    // A scrape shakes the view for a moment.
    let rollShake = 0;
    if (pose.shake > 0 && !this.calm) {
      const strength = pose.shake * pose.shake;
      const t = pose.time;
      x += Math.sin(t * 71.3) * 0.5 * strength;
      y += Math.sin(t * 87.1 + 1.7) * 0.6 * strength;
      z += Math.sin(t * 63.7 + 4.1) * 0.5 * strength;
      rollShake = Math.sin(t * 52.9 + 0.6) * 0.03 * strength;
    }

    const camera = this.camera;
    camera.position.set(x, y, z);
    camera.up.set(up.x, up.y, up.z);
    camera.lookAt(pose.x + aim.x, pose.y + aim.y, pose.z + aim.z);
    // Leaning with the bank only makes sense looking along the vehicle; seen from the side or above it would tip the world over.
    const leaning = turned ? 1 - smoothstep(0.1, 0.7, Math.max(Math.abs(look.yaw), Math.abs(look.pitch))) : 1;
    camera.rotateZ(-(this.roll * leaning + rollShake));

    // Speed widens the view. A tall, narrow window gets a wider one, so the sides stay in sight.
    let fov = (p.cameraFov + p.cameraFovBoost * this.boost) * DEG;
    const narrow = 2 * Math.atan(Math.tan(MIN_HORIZONTAL_VIEW / 2) / Math.max(camera.aspect, 0.01));
    fov = clamp(Math.max(fov, narrow), 20 * DEG, 105 * DEG) / DEG;
    if (Math.abs(fov - camera.fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }
}
