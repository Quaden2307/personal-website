/**
 * The chase camera. It sits behind and a little above the vehicle and looks
 * past it at a point ahead, so the view shows where the vehicle is going.
 *
 * Most of how flying feels comes from here. The camera swings behind the
 * vehicle a moment late, so a turn shows the vehicle from the side and opens
 * the view into the turn. It leans with the bank, but less than the vehicle
 * does, so the horizon tilts without rolling over. Speed widens the view and
 * lets the vehicle pull ahead.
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
/** Windows narrower than this still see this much from side to side (radians). */
const MIN_HORIZONTAL_VIEW = (68 * Math.PI) / 180;
const DEG = Math.PI / 180;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export class ChaseCamera {
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private boost = 0;
  /** Share of the full distance the camera may sit at without touching rock. */
  private room = 1;
  private settled = false;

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

  update(pose: VehiclePose, p: VehicleProfile, dt: number): void {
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
    let offsetX = Math.sin(this.yaw) * cosPitch * distance;
    let offsetY = -Math.sin(this.pitch) * distance + p.cameraHeight;
    let offsetZ = Math.cos(this.yaw) * cosPitch * distance;

    // Rock in the way: come closer to the vehicle rather than look through the rock.
    const field = this.field;
    if (field) {
      const length = Math.hypot(offsetX, offsetY, offsetZ);
      let travelled = 0;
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

    // Look past the vehicle along its true heading, so the view leads into turns, climbs and dives.
    const lookPitch = pose.pitch * LOOK_PITCH_SHARE;
    const cosLook = Math.cos(lookPitch);
    const camera = this.camera;
    camera.position.set(x, y, z);
    camera.up.set(0, 1, 0);
    camera.lookAt(
      pose.x - Math.sin(pose.yaw) * cosLook * p.cameraLookAhead,
      pose.y + Math.sin(lookPitch) * p.cameraLookAhead + p.cameraHeight * 0.35,
      pose.z - Math.cos(pose.yaw) * cosLook * p.cameraLookAhead,
    );
    camera.rotateZ(-(this.roll + rollShake));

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
