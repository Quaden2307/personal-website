import type { FlightDebugHandle } from "../flight/session";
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
  /** Scripted flying. Present while a vehicle is being flown: always, unless the page was opened with bm= or fly=0. */
  flight?: FlightDebugHandle;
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
  };
  window.__sim = handle;
  return () => {
    if (window.__sim === handle) delete window.__sim;
  };
}
