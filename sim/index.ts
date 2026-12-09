/**
 * The simulator's front door. The page calls startSim() with the element the
 * canvas should fill, and gets back the running simulator and, unless the page
 * was opened at a camera bookmark or without a vehicle, the flight in progress
 * and the walk to the plane that comes before it where the world has one.
 */
import { readParams } from "./core/params";
import { Sim, type SimCallbacks } from "./core/sim";
import { FlightSession } from "./flight/session";
import { WalkSession } from "./walk/session";
import { standingViews } from "./walk/views";

export interface SimApp {
  readonly sim: Sim;
  /** Null when the page was opened at a bookmark (?bm=) or without a vehicle (?fly=0): the camera stands still. */
  readonly flight: FlightSession | null;
  /**
   * The walk to the plane, which the visit starts with where the world has one (WorldModule.walk). Null where it
   * has none, and when the page was opened to start in the air (?walk=0, ?t=, the frame study).
   */
  readonly walk: WalkSession | null;
  dispose(): void;
}

export async function startSim(host: HTMLElement, callbacks: SimCallbacks = {}): Promise<SimApp> {
  const params = readParams(window.location.search, process.env.NODE_ENV === "development");
  const sim = await Sim.create(host, params, callbacks);
  // Where the visit starts on foot, the frame study also times what a visitor standing on the walk sees.
  if (params.perfStudy && sim.world.walk) sim.offerStudyViews(standingViews(sim.world.walk, sim.world.collision, sim.camera.near));
  let flight: FlightSession | null = null;
  let walk: WalkSession | null = null;
  if (params.flight && params.bookmark === null) {
    try {
      flight = new FlightSession(sim, host);
      // On foot first, where the world has a way to walk to the plane: the walk then flies the flight once aboard.
      if (params.walk && sim.world.walk) walk = new WalkSession(sim, flight, sim.world.walk);
    } catch (error) {
      flight?.dispose();
      sim.dispose();
      throw error;
    }
    sim.setPilot(walk ?? flight);
    // The walker stands and the vehicle hangs in the air until the visitor says go.
    sim.pause();
  }
  return { sim, flight, walk, dispose: () => sim.dispose() };
}
