/**
 * How fast a vehicle is turning, in its own frame, worked out from the change
 * in its attitude between drawn frames. The vehicles' moving parts use it: the
 * plane's control surfaces, and the carpet's cloth, which bends along the
 * flown path.
 */
import * as THREE from "three/webgpu";

const MAX_RATE = 3;
/**
 * A change of attitude bigger than this in one frame (radians) is a move, not a turn: a respawn, a reset or a
 * vehicle placed by hand. No vehicle turns half a radian between two frames even at 10 frames a second.
 */
const MAX_TURN_PER_FRAME = 0.5;
const MIN_W_FOR_TURN = Math.cos(MAX_TURN_PER_FRAME / 2);

export class TurnRate {
  /**
   * Radians per second about the vehicle's own axes, smoothed: x pitches the nose up, y turns it left,
   * z rolls it left (the right wing rising).
   */
  readonly rate = new THREE.Vector3();
  private readonly last = new THREE.Quaternion();
  private readonly change = new THREE.Quaternion();
  private readonly sample = new THREE.Vector3();
  private started = false;

  /** `attitude` is the vehicle's orientation this frame; `smoothing` is how many seconds the rate takes to follow. */
  update(attitude: THREE.Quaternion, dt: number, smoothing: number): THREE.Vector3 {
    if (this.started && dt > 0) {
      // The turn since the last frame, seen from the vehicle: last⁻¹ · now. For a small turn its x, y, z are half
      // the angle about each axis.
      this.change.copy(this.last).invert().multiply(attitude);
      if (Math.abs(this.change.w) < MIN_W_FOR_TURN) {
        // Moved, not turned: start again from rest rather than flick every moving part.
        this.rate.set(0, 0, 0);
      } else {
        const scale = (this.change.w < 0 ? -2 : 2) / dt;
        const clamp = (value: number) => Math.min(MAX_RATE, Math.max(-MAX_RATE, value * scale));
        this.sample.set(clamp(this.change.x), clamp(this.change.y), clamp(this.change.z));
        this.rate.lerp(this.sample, 1 - Math.exp(-dt / Math.max(1e-3, smoothing)));
      }
    }
    this.last.copy(attitude);
    this.started = true;
    return this.rate;
  }
}
