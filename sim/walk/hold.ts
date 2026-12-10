/**
 * Holding down the key of a prompt that asks to be held, as Roblox times a ProximityPrompt with a HoldDuration, and
 * the ring round its key that shows how far the hold has got, as Roblox's default prompt draws it (CoreScripts'
 * ProximityPrompt.lua). The key going down while the prompt is shown begins the hold (Roblox's
 * PromptButtonHoldBegan); held for the whole duration, with the prompt shown all the while, the prompt is triggered
 * (Triggered); let go first, or with the prompt gone (the walker walked out of reach), the hold ends with nothing done
 * (PromptButtonHoldEnded). After a trigger nothing more happens until the key is let go (TriggerEnded), so a key
 * held on does not trigger the prompt again.
 *
 * The ring fills evenly over the duration (the prompt's tweenInfoInFullDuration, linear) and stays full while the key
 * is held on after the trigger. Let go, it empties from wherever it had got to over HOLD_DRAIN, quickly at first and
 * slowing (tweenInfoOutHalfSecond, Quad Out).
 *
 * Plain arithmetic, so the checks run it without a browser (tools/sim-verify/flight-check.mjs): it imports nothing.
 */

/** How long the ring takes to empty once the key is let go (s): Roblox's tweenInfoOutHalfSecond. */
export const HOLD_DRAIN = 0.5;

/**
 * How near a prompt the walker must be for it to show (m): Roblox's MaxActivationDistance for a ProximityPrompt, 10
 * studs by default, measured from a character's HumanoidRootPart, the middle of its body, which on the walker is
 * ROOT_HEIGHT above their feet (m).
 */
export const PROMPT_REACH = 10 * 0.28;
export const ROOT_HEIGHT = 0.7;

/** Where a hold is: no key held, held and filling the ring, or held on after the prompt was triggered. */
export type HoldPhase = "idle" | "holding" | "triggered";

export class PromptHold {
  /** How long the key must be held (s): Roblox's HoldDuration. */
  readonly duration: number;
  private phaseNow: HoldPhase = "idle";
  /** Seconds the key has been held in this hold. */
  private held = 0;
  /** What the ring showed as the key was let go, and seconds since. */
  private drainFrom = 0;
  private drained = Infinity;

  constructor(duration: number) {
    this.duration = Math.max(0, duration);
  }

  get phase(): HoldPhase {
    return this.phaseNow;
  }

  /** How full the ring is, 0 to 1. */
  get ring(): number {
    if (this.phaseNow === "triggered") return 1;
    if (this.phaseNow === "holding") return this.duration > 0 ? Math.min(1, this.held / this.duration) : 1;
    const through = Math.min(1, this.drained / HOLD_DRAIN);
    return this.drainFrom * (1 - through) * (1 - through);
  }

  /**
   * The key went down with the prompt shown: the hold begins, with the ring empty. False if a hold is already under
   * way (the same key, or another that also presses the prompt), which goes on as it was.
   */
  begin(): boolean {
    if (this.phaseNow !== "idle") return false;
    this.phaseNow = "holding";
    this.held = 0;
    this.drained = Infinity;
    return true;
  }

  /**
   * Moves the hold on by `dt` seconds: `down` says whether the key is still held, and `shown` whether the prompt
   * still is. True on the step the hold reaches its duration and the prompt is triggered.
   */
  step(dt: number, down: boolean, shown: boolean): boolean {
    this.drained += dt;
    if (this.phaseNow === "idle") return false;
    if (!down || (this.phaseNow === "holding" && !shown)) {
      this.end();
      return false;
    }
    if (this.phaseNow === "triggered") return false;
    this.held += dt;
    if (this.held < this.duration) return false;
    this.phaseNow = "triggered";
    return true;
  }

  /** Ends the hold at once, as letting go of the key does; the ring empties from where it was. */
  end(): void {
    if (this.phaseNow === "idle") return;
    this.drainFrom = this.ring;
    this.drained = 0;
    this.phaseNow = "idle";
    this.held = 0;
  }

  /** Forgets the hold and empties the ring at once, as after the walker has been put somewhere else. */
  clear(): void {
    this.phaseNow = "idle";
    this.held = 0;
    this.drainFrom = 0;
    this.drained = Infinity;
  }
}
