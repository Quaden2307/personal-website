import type { BoardRow, Standing } from "@/lib/leaderboard/store";
import { cleanName, generatedName, isPilotId } from "@/lib/leaderboard/names";
import { keep as write, kept as read } from "@/sim/core/kept";
import type { Course } from "@/sim/core/types";
import { CLOSE_CALL, loadScore, scoreKey, type CloseCallRun } from "@/sim/flight/closeCall";
import { bestKey, loadBest } from "@/sim/flight/course";
import { vehicles } from "@/sim/flight/profile";
import { dailyAt, isDaily, openDailies } from "@/sim/worlds/daily";
import { LEVELS } from "@/sim/worlds/levels";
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

/** What a board is of: a course, flown against the clock, or a level's score run. */
export type Contest = Course | CloseCallRun;
export const isScoreRun = (contest: Contest): contest is CloseCallRun => "features" in contest;

/** What a run on one is sent as: its time with the time at every gate, or what it scored in the time a score run lasts. */
export interface Sent {
  timeMs: number;
  splitsMs?: readonly number[];
  score?: number;
}

/** The best run a text tells of, or null if it tells of none there. */
function bestIn(contest: Contest, text: string | null): Sent | null {
  if (!isScoreRun(contest)) return loadBest(contest, { load: () => text, save: () => {} });
  const score = loadScore(text);
  return score > 0 ? { timeMs: CLOSE_CALL.time * 1000, score } : null;
}

/** Whether `a` beats `b` on the same board. */
const beats = (a: Sent, b: Sent) => (a.score ?? 0) > (b.score ?? 0) || (a.score === b.score && a.timeMs < b.timeMs);

/** How long the server is waited for (ms). */
const PATIENCE = 8000;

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
interface Pending extends Sent {
  pilotId: string;
  name: string;
}

/** The runs not sent yet that storage would not take, as text, by their keys there. */
const waiting = new Map<string, string>();
const pendingKey = (course: Contest, vehicle: string) => `fly:pending:${course.id}:${vehicle}`;

/** What was kept to be sent, or null if it is nothing that could be. */
function readPending(course: Contest, text: string | null): Pending | null {
  const run = bestIn(course, text);
  if (!run) return null;
  const { pilotId, name } = JSON.parse(text!) as Partial<Pending>;
  const clean = cleanName(name);
  return isPilotId(pilotId) && clean !== null ? { ...run, pilotId, name: clean } : null;
}

/** The one run kept to be sent for a vehicle on a course: the best since the last that was. */
function loadPending(course: Contest, vehicle: string): Pending | null {
  const key = pendingKey(course, vehicle);
  const stored = readPending(course, read(key));
  const ours = readPending(course, waiting.get(key) ?? null);
  return stored && ours ? (beats(ours, stored) ? ours : stored) : (stored ?? ours);
}

function savePending(course: Contest, vehicle: string, run: Pending | null): void {
  const key = pendingKey(course, vehicle);
  const text = JSON.stringify(run);
  if (write(key, text)) waiting.delete(key);
  else waiting.set(key, text);
}

/** How far the server's clock is ahead of this computer's (ms), by its last answer; null before the first. */
let ahead: number | null = null;

/** The time by the server's clock, as the day's challenge goes by it and not by a clock set wrong here. */
export const serverTime = () => Date.now() + (ahead ?? 0);

export async function ask(query: string, options: RequestInit = {}): Promise<Response> {
  const response = await fetch(`/api/leaderboard${query}`, { ...options, signal: AbortSignal.timeout(PATIENCE) });
  const at = Date.parse(response.headers.get("date") ?? "");
  if (at) ahead = at - Date.now();
  return response;
}

let asking: Promise<boolean> | null = null;

/** Sees to it that `serverTime` is the server's, by asking it for a board if it has answered nothing yet. False if it cannot be reached. */
export function syncClock(): Promise<boolean> {
  return (asking ??= (async () => {
    try {
      if (ahead === null) await ask(`?${new URLSearchParams({ course: LEVELS[0].courses[0].id, vehicle: "plane" })}`);
    } catch {
      // Out of reach.
    }
    return ahead !== null;
  })().finally(() => {
    asking = null;
  }));
}

/** The date in a challenge's id, and the date by the server's clock. */
const dayOf = (courseId: string) => courseId.split("/")[1];
const serverDay = () => dailyAt(serverTime()).day;

/** Sends a challenge's time that could not be sent before, while its day still takes it, and forgets those of days gone by: by the server's clock, and without that not at all. */
export async function settleDailies(): Promise<void> {
  if (!(await syncClock())) return;
  const open = openDailies(serverTime()).map(({ course }) => course);
  await sendWaiting(open);
  try {
    for (const key of Object.keys(window.localStorage)) if (key.startsWith("fly:pending:daily/") && dayOf(key) < serverDay() && !open.some(({ id }) => key.includes(id))) window.localStorage.removeItem(key);
  } catch {
    // Storage is switched off: nothing was kept there.
  }
}

// ----- The best place held ----------------------------------------------------

const PLACES = "fly:places";
/** The pilot's place on each board when it was last seen, by the board's key. */
const places = (): Record<string, number> => {
  try {
    const kept: unknown = JSON.parse(read(PLACES) ?? "{}");
    return Object.fromEntries(Object.entries(kept ?? {}).filter(([, rank]) => Number.isInteger(rank) && rank > 0));
  } catch {
    return {};
  }
};

function notePlace(course: Contest, vehicle: string, rank: number | undefined): void {
  const { [boardKey(course, vehicle)]: was, ...others } = places();
  if (was === rank) return;
  // A day's challenge goes once its board has closed.
  const open = openDailies(serverTime());
  const still = Object.entries(others).filter(([key]) => !isDaily(key) || open.some((each) => key.startsWith(`${each.course.id}:`)));
  write(PLACES, JSON.stringify({ ...Object.fromEntries(still), ...(rank && { [boardKey(course, vehicle)]: rank }) }));
}

/** The best place the pilot had on any of these courses' boards when it was last seen, or null for none. */
export function bestPlace(courses: readonly Contest[]): { rank: number; course: Contest; vehicle: string } | null {
  const held = places();
  const all = courses.flatMap((course) => Object.keys(vehicles).map((vehicle) => ({ rank: held[boardKey(course, vehicle)] ?? Infinity, course, vehicle })));
  const best = all.reduce((a, b) => (b.rank < a.rank ? b : a));
  return best.rank < Infinity ? best : null;
}

async function send(course: Contest, vehicle: string): Promise<Posted> {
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
    // Too many at once, or the server in trouble: another time. Anything else it says no to, it always will, unless it is a challenge of a day still to come, begun by a clock set wrong here: its board will open.
    if (response.status === 400) {
      if (isDaily(course.id) && dayOf(course.id) > serverDay()) return "later";
      posted = "refused";
    }
    else if (!response.ok) return "later";
    else {
      posted = (await response.json()) as Exclude<Posted, string>;
      // Some networks answer everything with a page of their own.
      if ((posted.you !== null && !Number.isInteger(posted.you?.rank)) || !Array.isArray(posted.around)) return "later";
      // A name the board does not show is replaced there: the page then uses the same, unless the pilot has a new one by now.
      const pilot = loadPilot();
      const name = cleanName(posted.name);
      if (name !== null && name !== run.name && pilot?.id === run.pilotId && pilot.name === run.name) onRenamed?.(keepPilot({ ...pilot, name }));
      notePlace(course, vehicle, posted.you?.rank);
      if (!isScoreRun(course) && posted.you?.rank === 1 && posted.you.timeMs === run.timeMs) void sendGhost(course, vehicle, run.pilotId, run.timeMs);
    }
  } catch {
    return "later";
  }
  // A better one may have been kept meanwhile, here or in another tab: that one still has to go.
  const last = loadPending(course, vehicle);
  if (last && !beats(last, run)) savePending(course, vehicle, null);
  return posted;
}

/** Keeps a finished run to be sent and sends it, if it is the best of those kept. */
export function postRun(course: Contest, { vehicle, timeMs, splitsMs, score }: Sent & { vehicle: string }): Promise<Posted> {
  const kept = loadPending(course, vehicle);
  // Nobody starts without a name, but a script can: the run is then a made-up one's.
  const pilot = loadPilot() ?? namePilot("")!;
  const run = { timeMs, splitsMs, score };
  if (!kept || beats(run, kept)) savePending(course, vehicle, { ...run, pilotId: pilot.id, name: pilot.name });
  return send(course, vehicle);
}

let sending: Promise<void> | null = null;

/** Sends the runs kept from when they could not be. One round at a time, and it stops at the first that still cannot. */
export function sendWaiting(courses: readonly Contest[]): Promise<void> {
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
const boardKey = (course: Contest, vehicle: string) => `${course.id}:${vehicle}`;

export function lastBoard(course: Contest, vehicle: string): Board | null {
  return seen.get(boardKey(course, vehicle)) ?? null;
}

/** Bests the server had no place for: they are not offered again in this visit. */
const turnedDown = new Set<string>();

/**
 * Gives the board a best that it lacks: one flown before there was a leaderboard, or lost with a server's memory. Says
 * whether the pilot is on it now.
 */
async function offerBest(course: Contest, vehicle: string): Promise<boolean> {
  const best = bestIn(course, read(isScoreRun(course) ? scoreKey(course, vehicle) : bestKey(course, vehicle)));
  const key = `${boardKey(course, vehicle)}:${best?.score ?? best?.timeMs}`;
  if (!best || turnedDown.has(key)) return false;
  const posted = await postRun(course, { vehicle, ...best });
  if (posted === "later") return false;
  if (posted !== "refused" && posted.you) return true;
  turnedDown.add(key);
  return false;
}

/** The board as it is now, or null if the server cannot be reached. With `offer`, a best of the pilot's that it lacks goes on it first. */
export async function fetchBoard(course: Contest, vehicle: string, offer = true): Promise<Board | null> {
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
    if (pilot) notePlace(course, vehicle, board.you?.rank);
    return board;
  } catch {
    return null;
  }
}
