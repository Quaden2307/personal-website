/**
 * Keeps the flying smooth on computers that cannot draw every pixel in time.
 *
 * The aim is a steady 60 frames a second. When frames come back slower than
 * that on average for a second or so (a frame that misses the display's
 * refresh waits for the next one, so even a few late frames pull the average
 * well past it), the view is drawn with fewer pixels: the canvas keeps its
 * size, so the picture only softens a little. When frames come back well
 * inside the time for a few seconds, the pixels come back, a step at a time.
 * A display that refreshes 60 times a second and a computer that keeps up
 * with it sit between the two limits, so nothing changes there.
 *
 * A display that refreshes 60 times a second hides how much time a frame had
 * to spare, so after a while at fewer pixels with frames on time it tries a
 * step up; if that proves too much, it steps back down and waits twice as
 * long before trying again.
 *
 * It never goes below a floor, waits a moment after the flying starts or
 * resumes (shaders still being prepared make the first frames slow), and
 * ignores single long frames, which fewer pixels would not cure.
 *
 * On a screen that refreshes faster than 60 times a second it draws at most
 * FAST_SCREEN_SCALE of the pixels across, unless the pixel ratio was set by
 * hand. A browser can show frames that fast only while each one is drawn in
 * time: on a Mac's 100 Hz screen, Chrome shows 100 frames a second while
 * every frame is light enough and drops straight to 60 when they are not, and
 * at 80% of the pixels across flying runs at 100 and still looks sharp.
 */

/** Slower than this on average (s per frame), and the view is drawn with fewer pixels: a little over a 60th of a second. */
const SLOW = 1 / 57;
/** Faster than this on average, and pixels come back. */
const FAST = 1 / 72;
/** For this long in a row (s) before each step down, and before each step up. */
const SLOW_FOR = 1;
const FAST_FOR = 4;
/** One step down multiplies the share of pixels across by this; one step up divides by STEP_UP. */
const STEP_DOWN = 0.85;
const STEP_UP = 0.9;
/** With frames on time but not fast enough to be sure (s), try a step up after this long, at first; at most this long. */
const TRY_AFTER = 10;
const TRY_AFTER_MAX = 160;
/** A step down this soon after a try (ms) means the try was too much. */
const TRY_JUDGED_MS = 4000;
/** A frame longer than this (s) is a hitch, not a sign of too many pixels. */
const HITCH = 0.25;
/** After a start, a resume or a change of size (ms), frames are not counted for this long. */
const SETTLE_MS = 3000;
const SETTLE_AFTER_CHANGE_MS = 1000;
/** Never draw fewer than this many pixels across for each CSS pixel, nor less than this share of the full count. */
const MIN_PIXEL_RATIO = 0.7;
const MIN_SCALE = 0.55;
/** A screen whose refreshes come closer together than this (s) refreshes faster than about 66 times a second. */
const FAST_SCREEN = 1 / 66;
/** On such a screen, the most drawn: this share of the full pixel ratio. */
const FAST_SCREEN_SCALE = 0.8;

/**
 * The time between the screen's refreshes (s): the middle gap between `frames` of the browser's
 * frames, timed while nothing is being drawn. Waits while the tab is out of sight.
 */
export async function measureRefresh(frames = 30): Promise<number> {
  const next = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
  const gaps: number[] = [];
  let last = await next();
  for (let i = 0; i < frames; i++) {
    const now = await next();
    gaps.push(now - last);
    last = now;
  }
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1] / 1000;
}

export class ResolutionGovernor {
  /** The share of the full pixel ratio being drawn: the most it draws (`top`), or less when the computer is falling behind. */
  scale = 1;
  private floor = MIN_SCALE;
  /** Whether the screen refreshes faster than 60 times a second and the pixel ratio was not set by hand. */
  private fastScreen = false;
  private average = 0;
  private slowFor = 0;
  private fastFor = 0;
  private steadyFor = 0;
  private tryAfter = TRY_AFTER;
  private triedAt = -Infinity;
  /** The share drawn before the last try, which was known to keep up. */
  private beforeTry = 1;
  private settleUntil = 0;

  /** The full pixel ratio for this window and quality, so the floor can keep at least MIN_PIXEL_RATIO. */
  setFullRatio(ratio: number): void {
    this.floor = Math.min(1, Math.max(MIN_SCALE, MIN_PIXEL_RATIO / Math.max(ratio, 0.01)));
    this.scale = Math.min(this.top, Math.max(this.scale, this.floor));
  }

  /**
   * The time between the screen's refreshes (s), from measureRefresh. On a screen faster than 60 Hz
   * the most drawn is FAST_SCREEN_SCALE of the full pixel ratio, unless that was set by hand (`pr=`).
   */
  setRefresh(seconds: number, ratioSetByHand: boolean): void {
    this.fastScreen = !ratioSetByHand && seconds > 0 && seconds < FAST_SCREEN;
    this.scale = Math.min(this.scale, this.top);
  }

  /** The most drawn: all of the full pixel ratio, or less on a fast screen (never below the floor). */
  get top(): number {
    return this.fastScreen ? Math.max(this.floor, FAST_SCREEN_SCALE) : 1;
  }

  /** Forget the frames counted so far: the flying has started or resumed (`now` in ms). */
  restart(now: number, settleMs = SETTLE_MS): void {
    this.average = 0;
    this.slowFor = 0;
    this.fastFor = 0;
    this.steadyFor = 0;
    this.settleUntil = now + settleMs;
  }

  /** Counts one drawn frame that took `frameSeconds` while the simulation ran. Returns true when `scale` changed. */
  update(frameSeconds: number, now: number): boolean {
    if (now < this.settleUntil || frameSeconds <= 0 || frameSeconds > HITCH) return false;
    this.average = this.average === 0 ? frameSeconds : this.average + (frameSeconds - this.average) * 0.1;
    if (this.average > SLOW) {
      this.slowFor += frameSeconds;
      this.fastFor = 0;
      this.steadyFor = 0;
    } else if (this.average < FAST) {
      this.fastFor += frameSeconds;
      this.slowFor = 0;
      this.steadyFor = 0;
    } else {
      this.slowFor = 0;
      this.fastFor = 0;
      this.steadyFor += frameSeconds;
    }
    let next = this.scale;
    let trying = false;
    if (this.slowFor >= SLOW_FOR) {
      if (now - this.triedAt < TRY_JUDGED_MS) {
        // Too slow straight after a try: go back to where it kept up, and wait longer before the next try.
        next = Math.max(this.floor, this.beforeTry);
        this.tryAfter = Math.min(TRY_AFTER_MAX, this.tryAfter * 2);
      } else {
        next = Math.max(this.floor, this.scale * STEP_DOWN);
      }
      this.triedAt = -Infinity;
    } else if (this.fastFor >= FAST_FOR) {
      next = Math.min(this.top, this.scale / STEP_UP);
    } else if (this.steadyFor >= this.tryAfter && this.scale < this.top) {
      this.beforeTry = this.scale;
      next = Math.min(this.top, this.scale / STEP_UP);
      trying = true;
    }
    if (Math.abs(next - this.scale) < 1e-3) {
      // At the floor or at full size already: keep counting from here.
      if (this.slowFor >= SLOW_FOR) this.slowFor = 0;
      if (this.fastFor >= FAST_FOR) this.fastFor = 0;
      return false;
    }
    this.scale = next;
    if (trying) this.triedAt = now;
    this.restart(now, SETTLE_AFTER_CHANGE_MS);
    return true;
  }
}
