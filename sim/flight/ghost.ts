/**
 * A course run kept to be raced against: where the vehicle was and how it lay, ten times a second on the course's
 * clock, and where that puts it at any moment of another run. Arithmetic only (ghostView.ts draws it), and the
 * leaderboard's server reads a recording sent to it by the same rules.
 *
 * It goes by the clock with its penalties in, so a ghost takes each gate at the time the recorded run took it and
 * crosses the finish at the time that stands on the board. Ten a second, since between two samples the sharpest turn
 * there is leaves the straight line between them by less than 30 cm, and a minute comes to under 10 KB as it is stored.
 */
import type { WorldBounds } from "../core/types";
import { wrapAngle } from "./model";
import type { CourseResult, CourseRun } from "./course";

/** `rate`: samples a second. `most`: the longest run recorded (s), over the slowest bronze time there is: a longer one leaves no ghost. `fade`: how long a ghost takes to go once past the finish (s). */
export const GHOST = { rate: 10, most: 300, fade: 0.6 } as const;
/** The numbers of a sample: x, y, z, yaw, pitch and roll. */
const SIZE = 6;
/** The base64 characters of a sample: twelve bytes, so that a track is always whole groups of four. */
const CHARS = 16;
/** Steps to a metre, which puts every level within a 16-bit number, and to a radian. */
const METRE = 12;
const RADIAN = 10_000;
/** A searchlight puts seconds on the clock within a step (battle.ts): the ghost hangs where it was caught for them. A finish may be rounded to this much after its step all the same (s). */
const HELD = 0.006;
/** In place of the roll: the vehicle is not there, from a crash until it flies on. */
const GONE = -32768;
/** How far outside a level's bounds a sample may be (m), and how far under its zero height the ground may lie. */
const SLACK = 2;
const UNDER = 100;

/** Where a vehicle is and how it lies, as in FlightState. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

/** Where a ghost is at a moment, and how much of it is there, 0 to 1. */
export interface GhostPose extends Pose {
  shown: number;
}

export interface Ghost extends Pick<CourseResult, "timeMs" | "splitsMs"> {
  /** SIZE numbers a sample: one every 1 / GHOST.rate seconds from the first gate on, and the last at the finish. */
  readonly track: Int16Array<ArrayBuffer>;
}

/** A ghost as it is stored and sent: its track as base64, low byte first. */
export interface StoredGhost extends Pick<CourseResult, "timeMs" | "splitsMs"> {
  readonly track: string;
}

/** How many samples a run of this length has before the one at its finish. */
const ticksIn = (timeMs: number) => Math.ceil((timeMs / 1000) * GHOST.rate - 1e-6);

/** Writes down a run as it is flown, in memory set aside once. It reads the run and the vehicle and changes neither. */
export class GhostRecorder {
  private readonly track = new Int16Array(SIZE * (GHOST.most * GHOST.rate + 1));
  /** How many samples there are, and what the clock said after the last step. */
  private count = 0;
  private time = 0;

  /** After each step of the run, `dt` long, in which the vehicle went from one pose to the other. `gone`: it has crashed, or this step put it back. */
  step(run: CourseRun, dt: number, from: Readonly<Pose>, to: Readonly<Pose>, gone: boolean): void {
    if (run.state === "ready") {
      this.count = 0;
      this.time = 0;
      return;
    }
    const { finish } = run;
    if (finish) {
      if (this.time < 0) return;
      const ticks = ticksIn(finish.result.timeMs);
      // The finish is rounded to the hundredth, so a sample can have been taken just after it.
      this.count = Math.min(this.count, ticks);
      while (this.count < ticks && this.keep(from, to, Math.min(HELD / dt + 1, (this.count / GHOST.rate - this.time) / dt), gone));
      // `since` is what was left of the step when the last gate was crossed.
      this.keep(from, to, 1 - run.since / dt, gone);
      this.time = -1;
      return;
    }
    // The clock started within the step that took the first gate.
    const began = this.count === 0 ? run.time - dt : this.time;
    while (this.count / GHOST.rate <= run.time && this.keep(from, to, Math.min(1, (this.count / GHOST.rate - began) / dt), gone));
    this.time = run.time;
  }

  /** The next sample, `share` of the way through a step. False with no room left. */
  private keep(from: Readonly<Pose>, to: Readonly<Pose>, share: number, gone: boolean): boolean {
    const { track } = this;
    const at = this.count * SIZE;
    if (at >= track.length) return false;
    const on = gone ? 1 : share;
    track[at] = Math.round((from.x + (to.x - from.x) * on) * METRE);
    track[at + 1] = Math.round((from.y + (to.y - from.y) * on) * METRE);
    track[at + 2] = Math.round((from.z + (to.z - from.z) * on) * METRE);
    track[at + 3] = Math.round(wrapAngle(from.yaw + wrapAngle(to.yaw - from.yaw) * on) * RADIAN);
    track[at + 4] = Math.round((from.pitch + (to.pitch - from.pitch) * on) * RADIAN);
    track[at + 5] = gone ? GONE : Math.round(wrapAngle(from.roll + (to.roll - from.roll) * on) * RADIAN);
    this.count++;
    return true;
  }

  /** The run just finished, or null if it was too long to record. */
  take({ timeMs, splitsMs }: CourseResult): Ghost | null {
    return this.count === ticksIn(timeMs) + 1 ? { timeMs, splitsMs, track: this.track.slice(0, this.count * SIZE) } : null;
  }
}

/** Where the ghost is at `time` on the course's clock (s). Before the start it waits at the first gate, and past the finish it flies on as it goes. */
export function ghostAt({ timeMs, track }: Ghost, time: number, out: GhostPose): GhostPose {
  const last = track.length / SIZE - 1;
  const end = timeMs / 1000;
  let i = Math.min(last - 1, Math.max(0, Math.floor(time * GHOST.rate)));
  let j = i + 1;
  // The last sample can come right after the one before it: the way on from the finish is taken over more than that.
  if (time > end) i = Math.max(0, last - 2);
  if (time > end) j = last;
  const from = i / GHOST.rate;
  const till = j === last ? end : j / GHOST.rate;
  let share = Math.max(0, (time - from) / (till - from));
  out.shown = time > end ? Math.max(0, 1 - (time - end) / GHOST.fade) : 1;
  const a = i * SIZE;
  const b = j * SIZE;
  const left = track[a + 5] === GONE;
  const right = track[b + 5] === GONE;
  if (left || right) {
    // It goes where it was last seen, and comes back where it is next.
    out.shown *= left && right ? 0 : left ? Math.min(1, share) : Math.max(0, 1 - share);
    share = left ? 1 : 0;
  }
  out.x = (track[a] + (track[b] - track[a]) * share) / METRE;
  out.y = (track[a + 1] + (track[b + 1] - track[a + 1]) * share) / METRE;
  out.z = (track[a + 2] + (track[b + 2] - track[a + 2]) * share) / METRE;
  out.yaw = turned(track[a + 3], track[b + 3], share);
  out.pitch = turned(track[a + 4], track[b + 4], share);
  out.roll = left && right ? 0 : turned(track[a + 5], track[b + 5], share);
  return out;
}

/** The angle a share of the way from one sample's to the next's, the shorter way round. */
const turned = (from: number, to: number, share: number) => from / RADIAN + wrapAngle((to - from) / RADIAN) * share;

export function storeGhost({ timeMs, splitsMs, track }: Ghost): StoredGhost {
  const bytes = new Uint8Array(track.buffer, track.byteOffset, track.byteLength);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x1000) text += String.fromCharCode(...bytes.subarray(i, i + 0x1000));
  return { timeMs, splitsMs, track: btoa(text) };
}

/**
 * A stored ghost's track, read as something anyone could have written: null unless it is as long as a run of `timeMs`
 * makes it, lies within the level, and has no angle that is none. Every 16-bit number is finite, so nothing else can be.
 */
export function readTrack(text: unknown, timeMs: number, { center, radius, ceiling }: WorldBounds): Ghost["track"] | null {
  const samples = ticksIn(timeMs) + 1;
  if (typeof text !== "string" || samples > GHOST.most * GHOST.rate + 1 || text.length !== samples * CHARS || !/^[A-Za-z0-9+/]+$/.test(text)) return null;
  const track = new Int16Array(Uint8Array.from(atob(text), (character) => character.charCodeAt(0)).buffer);
  const most = Math.ceil(Math.PI * RADIAN);
  for (let i = 0; i < track.length; i += SIZE) {
    const y = track[i + 1] / METRE;
    if (Math.hypot(track[i] / METRE - center[0], track[i + 2] / METRE - center[1]) > radius + SLACK || y > ceiling + SLACK || y < -UNDER) return null;
    if (Math.abs(track[i + 3]) > most || Math.abs(track[i + 4]) > most / 2 || (Math.abs(track[i + 5]) > most && track[i + 5] !== GONE)) return null;
  }
  return track;
}
