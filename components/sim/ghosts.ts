import { cleanName } from "@/lib/leaderboard/names";
import { keep as write, kept as read } from "@/sim/core/kept";
import type { Course } from "@/sim/core/types";
import { loadBest, NO_MEDALS } from "@/sim/flight/course";
import { readTrack, storeGhost, type Ghost } from "@/sim/flight/ghost";
import type { FlightSession, Rival } from "@/sim/flight/session";
import { LEVELS } from "@/sim/worlds/levels";
import { ask } from "./leaderboardClient";

/*
 * Whose ghost a course is raced against: the visitor's own best, kept in the browser beside its time, or the
 * leader's, kept by the leaderboard's server. Without either a course is flown alone, as before there were ghosts.
 */

export type RaceChoice = "best" | "leader" | "none";

const CHOICE = "fly:race";
/** The choice of this visit, for when storage keeps none. */
let chosen: RaceChoice = "best";

export function raceChoice(): RaceChoice {
  const kept = read(CHOICE);
  return kept === "best" || kept === "leader" || kept === "none" ? kept : chosen;
}

export function chooseRace(choice: RaceChoice): void {
  chosen = choice;
  write(CHOICE, choice);
}

/** A ghost that was kept or sent, or null if it is none of this course. */
function readGhost(course: Course, text: string | null): Ghost | null {
  const times = loadBest(course, { load: () => text, save: () => {} });
  const level = LEVELS.find(({ courses }) => courses.includes(course));
  const track = times && level ? readTrack((JSON.parse(text!) as { track?: unknown }).track, times.timeMs, level.bounds) : null;
  return times && track && { timeMs: times.timeMs, splitsMs: times.splitsMs, track };
}

// ----- The visitor's own ------------------------------------------------------

/** Ghosts storage would not take, as text, by their keys there: they last for the visit. */
const visiting = new Map<string, string>();
const ghostKey = (course: Course, vehicle: string) => `fly:ghost:${course.id}:${vehicle}`;

/** Keeps the recording of a best just flown. Its time is kept apart and before it, so a refusal costs the ghost alone. */
export function keepGhost(course: Course, vehicle: string, ghost: Ghost | null): void {
  const key = ghostKey(course, vehicle);
  visiting.delete(key);
  // Of a beaten best it is of no more use, and the room it took may be what the new one needs.
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage is switched off.
  }
  if (!ghost) return;
  const text = JSON.stringify(storeGhost(ghost));
  if (!write(key, text)) visiting.set(key, text);
}

/** The kept recording of the run with this time, or null. */
export function keptGhost(course: Course, vehicle: string, timeMs: number | undefined): Ghost | null {
  const key = ghostKey(course, vehicle);
  const ghost = readGhost(course, visiting.get(key) ?? read(key));
  return ghost?.timeMs === timeMs ? ghost : null;
}

// ----- The leader's -----------------------------------------------------------

/** How long a leader's ghost is good for before it is asked for again (ms): a pilot who keeps trying a course asks once. */
const FRESH = 60_000;
const leaders = new Map<string, { at: number; rival: Promise<Rival | null> }>();

function leader(course: Course, vehicle: string): Promise<Rival | null> {
  const key = ghostKey(course, vehicle);
  const had = leaders.get(key);
  if (had && performance.now() - had.at < FRESH) return had.rival;
  const rival = (async () => {
    try {
      const response = await ask(`?${new URLSearchParams({ course: course.id, vehicle, ghost: "1" })}`);
      if (!response.ok) throw new Error();
      const { ghost } = (await response.json()) as { ghost: { name?: unknown } | null };
      const track = readGhost(course, JSON.stringify(ghost));
      const name = cleanName(ghost?.name);
      return track && name !== null ? { ghost: track, name } : null;
    } catch {
      // Out of reach: asked for again the next time.
      leaders.delete(key);
      return null;
    }
  })();
  leaders.set(key, { at: performance.now(), rival });
  return rival;
}

/** Sends the recording of the run that has just become its board's first, if it is still here. Nothing waits for it. */
export async function sendGhost(course: Course, vehicle: string, pilotId: string, timeMs: number): Promise<void> {
  const ghost = keptGhost(course, vehicle, timeMs);
  if (!ghost) return;
  try {
    await ask("", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseId: course.id, vehicle, pilotId, ...storeGhost(ghost) }), keepalive: true });
  } catch {
    // shortcut: a leader's ghost that does not get through is not sent again; keep it with the pending runs if that is missed.
  }
  leaders.delete(ghostKey(course, vehicle));
}

// ----- The race ---------------------------------------------------------------

let races = 0;

/**
 * Puts the ghost the visitor chose beside the course just begun: with none of their own best, the leader's, and the
 * other way round. The leader's may come from the server a moment after the start.
 */
export async function race(flight: FlightSession): Promise<void> {
  const ours = ++races;
  const { course } = flight;
  // A lesson and the day's challenge are flown alone.
  if (!course || course.medals === NO_MEDALS) return;
  const choice = raceChoice();
  const vehicle = flight.profile.id;
  const own = choice === "none" ? null : keptGhost(course, vehicle, flight.courseBest(course)?.timeMs);
  const best = own && { ghost: own, name: null };
  flight.race(choice === "best" ? best : null);
  if (choice === "none" || (choice === "best" && best)) return;
  const rival = await leader(course, vehicle);
  // The course may have been begun again meanwhile, or another.
  if (ours === races) flight.race(rival ?? best);
}
