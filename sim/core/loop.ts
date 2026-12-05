/** The simulation advances in fixed steps of this many seconds, whatever the frame rate. */
export const STEP = 1 / 120;

/** A slow frame never asks for more than this much simulated time. */
const MAX_FRAME = 0.1;

/**
 * Turns uneven frame times into a whole number of fixed steps. What is left
 * over is returned as a blend factor between the last two steps, so that
 * motion stays smooth on screens that do not refresh at a multiple of 120 Hz.
 */
export class FixedClock {
  /** Simulated seconds so far. */
  time = 0;
  private accumulator = 0;

  advance(frameSeconds: number, step: (dt: number) => void): number {
    this.accumulator += Math.min(frameSeconds, MAX_FRAME);
    while (this.accumulator >= STEP) {
      step(STEP);
      this.time += STEP;
      this.accumulator -= STEP;
    }
    return this.accumulator / STEP;
  }

  /** Runs an exact amount of simulated time, for scripted checks. */
  run(seconds: number, step: (dt: number) => void): void {
    const steps = Math.round(seconds / STEP);
    for (let i = 0; i < steps; i++) {
      step(STEP);
      this.time += STEP;
    }
  }
}
