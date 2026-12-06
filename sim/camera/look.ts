/**
 * Looking around: how far the view is turned away from straight behind the
 * vehicle. The chase camera turns its whole view by these two angles around
 * the vehicle, so the vehicle stays in the same place on screen while the
 * world swings past behind it (sim/camera/chase.ts).
 *
 * While the mouse holds the view it stays exactly where it is put, and the
 * keys go on flying the vehicle. Let go and the view swings back behind the
 * vehicle, gently at first and easing in at the end, so the pilot is never
 * left steering while looking the wrong way.
 */
import type { LookInput } from "../input/controls";

/** Highest and lowest the view can be tilted (radians): from well above the vehicle to a little below it. */
const MOST_DOWN = (65 * Math.PI) / 180;
const MOST_UP = (-35 * Math.PI) / 180;
/** How quickly the view swings back once it is let go: the time scale of a critically damped spring (s). Back to 5% in about 0.7 s. */
const RETURN_TIME = 0.3;
/** Closer than this to straight behind (radians), the view is simply put there. */
const REST = 1e-4;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Keeps an angle within -π to π, so that the view always swings back the short way round. */
function wrap(angle: number): number {
  const turn = Math.PI * 2;
  return angle - turn * Math.floor((angle + Math.PI) / turn);
}

export class LookAround {
  /** Radians. Positive turns the view left. */
  yaw = 0;
  /** Radians. Positive tilts the view down, raising the camera above the vehicle. */
  pitch = 0;

  private yawVelocity = 0;
  private pitchVelocity = 0;
  private held = false;
  /** A script holds the view at fixed angles, for checks. */
  private pinned = false;

  /** True while the view is turned away from straight behind. */
  get turned(): boolean {
    return this.yaw !== 0 || this.pitch !== 0;
  }

  /** Takes in what the mouse did since the last frame. */
  apply(input: Readonly<LookInput>): void {
    if (this.pinned) return;
    if (input.held) {
      this.yaw = wrap(this.yaw + input.yaw);
      this.pitch = clamp(this.pitch + input.pitch, MOST_UP, MOST_DOWN);
      this.yawVelocity = 0;
      this.pitchVelocity = 0;
    }
    this.held = input.held;
  }

  /** Holds the view at these angles (radians) until called with null, which lets it swing back. For scripts. */
  pin(angles: { yaw: number; pitch: number } | null): void {
    if (angles === null) {
      this.pinned = false;
      return;
    }
    this.pinned = true;
    this.yaw = wrap(angles.yaw);
    this.pitch = clamp(angles.pitch, MOST_UP, MOST_DOWN);
    this.yawVelocity = 0;
    this.pitchVelocity = 0;
  }

  /** Puts the view straight behind at once, after the vehicle has been moved rather than flown. */
  reset(): void {
    if (this.pinned) return;
    this.yaw = 0;
    this.pitch = 0;
    this.yawVelocity = 0;
    this.pitchVelocity = 0;
  }

  /** Swings a view that has been let go back toward straight behind. Returns true if the view moved. */
  update(dt: number): boolean {
    if (this.held || this.pinned || !this.turned || dt <= 0) return false;
    const omega = 2 / RETURN_TIME;
    const decay = Math.exp(-omega * dt);
    // The exact step of a critically damped spring pulling toward zero: no overshoot, whatever the frame time.
    const yawPush = (this.yawVelocity + omega * this.yaw) * dt;
    this.yawVelocity = (this.yawVelocity - omega * yawPush) * decay;
    this.yaw = (this.yaw + yawPush) * decay;
    const pitchPush = (this.pitchVelocity + omega * this.pitch) * dt;
    this.pitchVelocity = (this.pitchVelocity - omega * pitchPush) * decay;
    this.pitch = (this.pitch + pitchPush) * decay;
    if (Math.abs(this.yaw) < REST && Math.abs(this.pitch) < REST && Math.abs(this.yawVelocity) < 10 * REST && Math.abs(this.pitchVelocity) < 10 * REST) {
      this.yaw = 0;
      this.pitch = 0;
      this.yawVelocity = 0;
      this.pitchVelocity = 0;
    }
    return true;
  }
}
