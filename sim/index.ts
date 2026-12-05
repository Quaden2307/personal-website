/**
 * The simulator's front door. The page calls startSim() with the element the
 * canvas should fill, and gets back the running simulator and, unless the page
 * was opened at a camera bookmark or without a vehicle, the flight in progress.
 */
import { readParams } from "./core/params";
import { Sim, type SimCallbacks } from "./core/sim";
import { FlightSession } from "./flight/session";

export interface SimApp {
  readonly sim: Sim;
  /** Null when the page was opened at a bookmark (?bm=) or without a vehicle (?fly=0): the camera stands still. */
  readonly flight: FlightSession | null;
  dispose(): void;
}

export async function startSim(host: HTMLElement, callbacks: SimCallbacks = {}): Promise<SimApp> {
  const params = readParams(window.location.search, process.env.NODE_ENV === "development");
  const sim = await Sim.create(host, params, callbacks);
  let flight: FlightSession | null = null;
  if (params.flight && params.bookmark === null) {
    try {
      flight = new FlightSession(sim, host);
    } catch (error) {
      sim.dispose();
      throw error;
    }
    sim.setPilot(flight);
    // The vehicle hangs in the air until the visitor says go.
    sim.pause();
  }
  return { sim, flight, dispose: () => sim.dispose() };
}
