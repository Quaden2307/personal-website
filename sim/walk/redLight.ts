/**
 * Red light, green light: a round the walker can ask someone about the walk to start (WalkDialogChoice.starts in
 * sim/core/types.ts). Someone stands with their back to the walker while the light is green; every few seconds they
 * turn round, and while they look the light is red. A walker still moving once they are looking is out; one who
 * gets up to the height the world names (WalkToPlane.redLight.finish) has won.
 *
 * Plain arithmetic, so the checks run it without a browser (tools/sim-verify/flight-check.mjs): it imports nothing
 * at run time.
 */

export const RED_LIGHT = {
  /** How long the first green lasts (s): time to turn from whoever started the round and set off. */
  first: 4,
  /** How long a green light lasts, least and most (s). */
  green: [1.6, 3.6],
  /** How long the turn round takes (s): the warning. Moving during it is still allowed. */
  turn: 0.6,
  /** How long a red light lasts, least and most (s). */
  red: [1.5, 3],
  /** How long after the light goes red the walker may still be slowing down (s). */
  grace: 0.2,
  /** Moving along the ground slower than this counts as standing still (m/s). */
  still: 0.25,
  /** How long the watcher takes to turn their back again as the light goes green (s). */
  turnBack: 0.35,
} as const;

export type Light = "green" | "turning" | "red";
/** What a step of the round came to: the light changed, or the round is over. */
export type RedLightEvent = Light | "caught" | "won";

export class RedLight {
  light: Light = "green";
  /** Seconds the round has run. */
  time = 0;
  /** How far round the watcher has turned: 0 with their back to the walker, 1 looking at them. */
  look = 0;
  /** The round is over, won or lost: further steps do nothing. */
  over = false;
  private left: number = RED_LIGHT.first;
  private since = 0;
  private seed: number;
  private readonly finish: number;

  /** `finish` is the height of the ground the walker must reach (m); `seed` sets how long each light lasts. */
  constructor(finish: number, seed: number) {
    this.finish = finish;
    this.seed = seed >>> 0 || 1;
  }

  /** A number from 0 up to 1, the same run of them for the same seed (xorshift). */
  private random(): number {
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x >>> 0;
    return this.seed / 4294967296;
  }

  private between([least, most]: readonly [number, number]): number {
    return least + (most - least) * this.random();
  }

  /**
   * Moves the round on by `dt` seconds, with the walker moving along the ground at `speed` (m/s) and standing on
   * ground at `height` (m, or null in the air). Says what happened, if anything did.
   */
  step(dt: number, speed: number, height: number | null): RedLightEvent | null {
    if (this.over) return null;
    this.time += dt;
    this.since += dt;
    this.left -= dt;
    if (this.light === "turning") this.look = Math.min(1, this.since / RED_LIGHT.turn);
    else if (this.light === "green") this.look = Math.max(0, this.look - dt / RED_LIGHT.turnBack);
    if (height !== null && height >= this.finish - 0.05) {
      this.over = true;
      return "won";
    }
    if (this.light === "red" && this.since > RED_LIGHT.grace && speed > RED_LIGHT.still) {
      this.over = true;
      return "caught";
    }
    if (this.left > 0) return null;
    this.since = 0;
    if (this.light === "green") {
      this.light = "turning";
      this.left = RED_LIGHT.turn;
    } else if (this.light === "turning") {
      this.light = "red";
      this.look = 1;
      this.left = this.between(RED_LIGHT.red);
    } else {
      this.light = "green";
      this.left = this.between(RED_LIGHT.green);
    }
    return this.light;
  }
}
