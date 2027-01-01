import type { BoardRow, Standing } from "@/lib/leaderboard/store";
import { cleanName, generatedName, isPilotId } from "@/lib/leaderboard/names";
import type { Course } from "@/sim/core/types";
import { bestKey, loadBest, type CourseBest, type CourseResult } from "@/sim/flight/course";
import { vehicles } from "@/sim/flight/profile";
import { sendGhost } from "./ghosts";

/*
 * The page's side of the leaderboard: who the visitor is, their best runs on the way to the server, and the boards
 * that come back. All of it goes on without the network and without the browser's storage.
 */

export interface Pilot {
  id: string;
  name: string;
}

/** A board as the server gives it: its top rows, and where the pilot stands if they are on it. */
export interface Board {
  rows: BoardRow[];
  you: Standing | null;
}

/** What came of a run: where the pilot stands with the rows round theirs, or nowhere on a board full of faster ones; kept to be sent later; or not one for the board. */
export type Posted = { you: Standing | null; around: BoardRow[]; name: string } | "later" | "refused";

/** How long the server is waited for (ms). */
const PATIENCE = 8000;

/** What the browser keeps under `key`, or null. */
export function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage can be switched off: then the visit has only what is kept below.
    return null;
  }
}

/** Says whether the storage took it. If not, what was to be kept lasts for the visit. */
export function write(key: string, text: string): boolean {
  try {
    window.localStorage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

// ----- The pilot --------------------------------------------------------------

const PILOT = "fly:pilot";
/** The pilot of this visit, for when storage keeps none. */
let visiting: Pilot | null = null;
/** Storage has not taken the visit's pilot yet: what it holds is older. */
let unsaved = false;

function keepPilot(pilot: Pilot): Pilot {
  visiting = pilot;
  unsaved = !write(PILOT, JSON.stringify(pilot));
  return pilot;
}

/** Told when the leaderboard has given the pilot another name. */
let onRenamed: ((pilot: Pilot) => void) | null = null;

export function listenRenamed(listener: typeof onRenamed): void {
  onRenamed = listener;
}

/** The pilot who visited before, or null for a new one. */
export function loadPilot(): Pilot | null {
  if (unsaved && visiting) return keepPilot(visiting);
  try {
    const kept = JSON.parse(read(PILOT) ?? "null") as Partial<Pilot> | null;
    const name = cleanName(kept?.name);
    if (isPilotId(kept?.id) && name !== null) visiting = { id: kept.id, name };
  } catch {
    // Not what was put there: as if there were nothing.
  }
  return visiting;
}

function newId(): string {
  // Only a page served over https (or from this computer) has randomUUID.
  if (crypto.randomUUID) return crypto.randomUUID();
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

/** Takes a name as it was typed. An empty one gets a generated name. Returns null, with nothing changed, if it is not a name. */
export function namePilot(typed: string): Pilot | null {
  const name = cleanName(typed);
  if (name === null && typed.trim() !== "") return null;
  const id = loadPilot()?.id ?? newId();
  return keepPilot({ id, name: name ?? generatedName(id) });
}

// ----- Runs on their way ------------------------------------------------------

/** A run to be sent, with the pilot as they were when they flew it: a name taken since is for the runs since. */
interface Pending extends CourseBest {
  pilotId: string;
  name: string;
}

/** The runs not sent yet that storage would not take, as text, by their keys there. */
const waiting = new Map<string, string>();
const pendingKey = (course: Course, vehicle: string) => `fly:pending:${course.id}:${vehicle}`;

/** What was kept to be sent, or null if it is nothing that could be. */
function readPending(course: Course, text: string | null): Pending | null {
  const run = loadBest(course, { load: () => text, save: () => {} });
  if (!run) return null;
  const { pilotId, name } = JSON.parse(text!) as Partial<Pending>;
  const clean = cleanName(name);
  return isPilotId(pilotId) && clean !== null ? { ...run, pilotId, name: clean } : null;
}

/** The one run kept to be sent for a vehicle on a course: the fastest since the last that was. */
function loadPending(course: Course, vehicle: string): Pending | null {
  const key = pendingKey(course, vehicle);
  const stored = readPending(course, read(key));
  const ours = readPending(course, waiting.get(key) ?? null);
  return stored && ours ? (ours.timeMs < stored.timeMs ? ours : stored) : (stored ?? ours);
}

function savePending(course: Course, vehicle: string, run: Pending | null): void {
  const key = pendingKey(course, vehicle);
  const text = JSON.stringify(run);
  if (write(key, text)) waiting.delete(key);
  else waiting.set(key, text);
}

export async function ask(query: string, options: RequestInit = {}): Promise<Response> {
  return fetch(`/api/leaderboard${query}`, { ...options, signal: AbortSignal.timeout(PATIENCE) });
}

async function send(course: Course, vehicle: string): Promise<Posted> {
  const run = loadPending(course, vehicle);
  if (!run) return "refused";
  let posted: Posted;
  try {
    const response = await ask("", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ courseId: course.id, vehicle, ...run }),
      keepalive: true,
    });
    // Too many at once, or the server in trouble: another time. Anything else it says no to, it always will.
    if (response.status === 400) posted = "refused";
    else if (!response.ok) return "later";
    else {
      posted = (await response.json()) as Exclude<Posted, string>;
      // Some networks answer everything with a page of their own.
      if ((posted.you !== null && !Number.isInteger(posted.you?.rank)) || !Array.isArray(posted.around)) return "later";
      // A name the board does not show is replaced there: the page then uses the same, unless the pilot has a new one by now.
      const pilot = loadPilot();
      const name = cleanName(posted.name);
      if (name !== null && name !== run.name && pilot?.id === run.pilotId && pilot.name === run.name) onRenamed?.(keepPilot({ ...pilot, name }));
      if (posted.you?.rank === 1 && posted.you.timeMs === run.timeMs) void sendGhost(course, vehicle, run.pilotId, run.timeMs);
    }
  } catch {
    return "later";
  }
  // A faster one may have been kept meanwhile, here or in another tab: that one still has to go.
  if (loadPending(course, vehicle)?.timeMs === run.timeMs) savePending(course, vehicle, null);
  return posted;
}

/** Keeps a finished run to be sent and sends it, if it is the fastest of those kept. */
export function postRun(course: Course, { vehicle, timeMs, splitsMs }: CourseResult): Promise<Posted> {
  const kept = loadPending(course, vehicle);
  // Nobody starts without a name, but a script can: the run is then a made-up one's.
  const pilot = loadPilot() ?? namePilot("")!;
  if (!kept || timeMs < kept.timeMs) savePending(course, vehicle, { timeMs, splitsMs, pilotId: pilot.id, name: pilot.name });
  return send(course, vehicle);
}

let sending: Promise<void> | null = null;

/** Sends the runs kept from when they could not be. One round at a time, and it stops at the first that still cannot. */
export function sendWaiting(courses: readonly Course[]): Promise<void> {
  return (sending ??= (async () => {
    for (const course of courses) {
      for (const vehicle of Object.keys(vehicles)) {
        if (loadPending(course, vehicle) && (await send(course, vehicle)) === "later") return;
      }
    }
  })().finally(() => {
    sending = null;
  }));
}

// ----- The boards -------------------------------------------------------------

/** The boards as last seen, so that one opened again shows at once while it is asked for anew. */
const seen = new Map<string, Board>();
const boardKey = (course: Course, vehicle: string) => `${course.id}:${vehicle}`;

export function lastBoard(course: Course, vehicle: string): Board | null {
  return seen.get(boardKey(course, vehicle)) ?? null;
}

/** Bests the server had no place for: they are not offered again in this visit. */
const turnedDown = new Set<string>();

/**
 * Gives the board a best that it lacks: one flown before there was a leaderboard, or lost with a server's memory. Says
 * whether the pilot is on it now.
 */
async function offerBest(course: Course, vehicle: string): Promise<boolean> {
  const best = loadBest(course, { load: () => read(bestKey(course, vehicle)), save: () => {} });
  const key = `${boardKey(course, vehicle)}:${best?.timeMs}`;
  if (!best || turnedDown.has(key)) return false;
  const posted = await postRun(course, { courseId: course.id, vehicle, ...best });
  if (posted === "later") return false;
  if (posted !== "refused" && posted.you) return true;
  turnedDown.add(key);
  return false;
}

/** The board as it is now, or null if the server cannot be reached. With `offer`, a best of the pilot's that it lacks goes on it first. */
export async function fetchBoard(course: Course, vehicle: string, offer = true): Promise<Board | null> {
  try {
    const query = new URLSearchParams({ course: course.id, vehicle });
    const pilot = loadPilot();
    if (pilot) query.set("pilot", pilot.id);
    const response = await ask(`?${query}`);
    const board = response.ok ? ((await response.json()) as Board) : null;
    if (!Array.isArray(board?.rows)) return null;
    // Asked for once more, and only once: on Vercel another copy of the server may answer, which has not got it either.
    if (offer && pilot && board.you === null && (await offerBest(course, vehicle))) return (await fetchBoard(course, vehicle, false)) ?? board;
    seen.set(boardKey(course, vehicle), board);
    return board;
  } catch {
    return null;
  }
}
