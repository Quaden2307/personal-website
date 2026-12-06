// Smooths the sudden turns a bounce off rock makes, for drawing.
//
// When a wing grazes a pillar the flight turns the vehicle's heading within one step, so that it flies on along the
// rock instead of into it (sim/flight/model.ts). The flight needs that, but drawn that way the vehicle and the chase
// view behind it would swing round in a single frame: up to 40° when the plane glances off a pillar at speed.
// `Settle` keeps how far the drawn heading still has to turn, and closes that gap critically damped: the drawn vehicle
// keeps the turn rate it had, eases round to the new heading in about a third of a second, and never overshoots.

import { wrapAngle } from "./model";

/** How quickly the drawn heading catches up, per second. 14 turns 40° at no more than about 3.5° in a 60 Hz frame. */
const RATE = 14;

export class Settle {
  /** How far the drawn heading and climb angle are from the flown ones, in radians: add these when drawing. */
  yaw = 0;
  pitch = 0;
  /** How fast those gaps are changing, in radians per second. */
  private yawRate = 0;
  private pitchRate = 0;

  /** The flown heading and climb angle just jumped by these amounts (new minus old); the drawn ones follow smoothly. */
  kick(yawJump: number, pitchJump: number): void {
    this.yaw = wrapAngle(this.yaw - yawJump);
    this.pitch -= pitchJump;
  }

  /** Closes the gaps by one frame. */
  update(dt: number): void {
    if (this.yaw === 0 && this.pitch === 0 && this.yawRate === 0 && this.pitchRate === 0) return;
    // The exact step of a critically damped spring, so the result does not depend on the frame rate.
    const fade = Math.exp(-RATE * dt);
    const yawPull = this.yawRate + RATE * this.yaw;
    const pitchPull = this.pitchRate + RATE * this.pitch;
    this.yaw = (this.yaw + yawPull * dt) * fade;
    this.yawRate = (this.yawRate - RATE * yawPull * dt) * fade;
    this.pitch = (this.pitch + pitchPull * dt) * fade;
    this.pitchRate = (this.pitchRate - RATE * pitchPull * dt) * fade;
    // Once the gap is far too small to see, stop working it out.
    if (Math.abs(this.yaw) + Math.abs(this.pitch) < 1e-5 && Math.abs(this.yawRate) + Math.abs(this.pitchRate) < 1e-4) {
      this.reset();
    }
  }

  /** Forgets any turn still to make, for when the vehicle is put somewhere new. */
  reset(): void {
    this.yaw = 0;
    this.pitch = 0;
    this.yawRate = 0;
    this.pitchRate = 0;
  }
}
