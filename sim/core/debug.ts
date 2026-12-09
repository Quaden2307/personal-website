import type { FlightDebugHandle, SoundDebugHandle } from "../flight/session";
import type { WalkDebugHandle } from "../walk/session";
import type { DrawCount, PerfReport } from "./perf";
import type { Sim, SimInfo } from "./sim";
import type { CameraBookmark, Vec3Tuple } from "./types";

/**
 * window.__sim: a handle for scripted checks and for poking at the simulator
 * from the browser console. It exists in development and when the page is
 * opened with ?debug=1.
 */
export interface SimDebugHandle {
  /** Resolves once the world is loaded and the first frame is on screen. */
  readonly ready: Promise<void>;
  /** Backend, GPU, draw calls, triangles, frame times, camera pose and more. */
  info(): SimInfo;
  bookmarks(): CameraBookmark[];
  /** Puts the camera at a named bookmark and pauses the simulation. */
  gotoBookmark(name: string): void;
  setCamera(position: Vec3Tuple, target: Vec3Tuple, fov?: number): void;
  pause(): void;
  resume(): void;
  /** Freezes the world clock at `seconds`; null lets it run. */
  setTime(seconds: number | null): void;
  /** Advances the simulation by exactly this much time, in fixed steps. */
  step(seconds: number): void;
  /** Draws one frame with the current state and waits until it is on screen. */
  renderOnce(): Promise<void>;
  /** With ?perf=1: where the frames' time went since `perfReset` (or since the start), on the main thread and the graphics chip. */
  perf(): PerfReport | null;
  /** Starts a new window for `perf`. */
  perfReset(): void;
  /** With ?perf=1: hides or shows every object whose name contains `pattern`, or stops or starts it casting shadows. Returns the names changed. */
  perfSet(pattern: string, change: { visible?: boolean; castShadow?: boolean }): string[] | null;
  /** With ?perf=1: the draw calls and triangles of the next frame drawn, by pass and object, most triangles first. */
  perfDraws(): Promise<DrawCount[]> | null;
  /** Scripted flying. Present while a vehicle is being flown: always, unless the page was opened with bm= or fly=0. */
  flight?: FlightDebugHandle;
  /** Scripted walking. Present while the visit starts on foot: in a world with a walk to the plane, unless the page was opened with walk=0, t=, bm= or fly=0. */
  walk?: WalkDebugHandle;
  /** The sound: what it is doing, how loud it is, and each sound made away from the speakers. Present with `flight`. */
  sound?: SoundDebugHandle;
}

declare global {
  interface Window {
    __sim?: SimDebugHandle;
  }
}

export function installDebugHandle(sim: Sim): () => void {
  const handle: SimDebugHandle = {
    ready: sim.ready,
    info: () => sim.info(),
    bookmarks: () => sim.bookmarks(),
    gotoBookmark: (name) => sim.gotoBookmark(name),
    setCamera: (position, target, fov) => sim.setCamera(position, target, fov),
    pause: () => sim.pause(),
    resume: () => sim.resume(),
    setTime: (seconds) => sim.setTime(seconds),
    step: (seconds) => sim.step(seconds),
    renderOnce: () => sim.renderOnce(),
    perf: () => sim.perfReport(),
    perfReset: () => sim.perfReset(),
    perfDraws: () => sim.perfDraws(),
    perfSet: (pattern, change) => sim.perfSet(pattern, change),
  };
  window.__sim = handle;
  return () => {
    if (window.__sim === handle) delete window.__sim;
  };
}
