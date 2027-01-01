import { createHash, randomBytes } from "node:crypto";
import { CLOSE_CALL, mostPoints, type CloseCallRun } from "@/sim/flight/closeCall";
import { quickestTime } from "@/sim/flight/course";
import { GHOST, readTrack } from "@/sim/flight/ghost";
import { vehicles } from "@/sim/flight/profile";
import type { Course } from "@/sim/core/types";
import { isDaily, openDailies } from "@/sim/worlds/daily";
import { LEVELS } from "@/sim/worlds/levels";
import { isBlocked } from "./blocklist";
import { cleanName, generatedName, isPilotId } from "./names";
import type { LeaderboardStore } from "./store";

/** How many rows a board shows, and how many either side of the pilot come back with a run. */
const TOP = 20;
const AROUND = 2;
/** The largest body taken (bytes): a run's, and a ghost's, which is 16 characters for each tenth of a second. */
const BODY_MOST = 2048;
const GHOST_MOST = BODY_MOST + 16 * (GHOST.most * GHOST.rate + 1);
/** Every course of every level has a board, and so has the day's challenge. */
const COURSES = LEVELS.flatMap((level) => level.courses);
/** Every level's score run has a board too. */
const SCORE_RUNS = LEVELS.map((level) => level.closeCall);
/** The slowest run taken, and the fastest for each level's course in each vehicle: what nothing could beat (ms). */
const SLOWEST = 600_000;
const FASTEST = new Map(COURSES.map((course) => [course, new Map(Object.entries(vehicles).map(([id, profile]) => [id, quickestTime(course, profile) * 1000]))]));
/**
 * How many posts are taken in a minute: from one pilot; from one address, which a school or a household may share; and
 * from everyone together, as one sender can have any number of addresses.
 */
export const POSTS = { pilot: 12, address: 60, everyone: 600, windowMs: 60_000 } as const;

/** Lets each key through `most` times in a window that opens the first time it is seen. */
class RateLimit {
  private readonly seen = new Map<string, { count: number; until: number }>();
  private readonly most: number;

  constructor(most: number) {
    this.most = most;
  }

  allows(key: string, now: number): boolean {
    // Windows are all as long, so those over are the first in the map: they go, and it holds no more than a minute's.
    for (const [old, { until }] of this.seen) {
      if (until > now) break;
      this.seen.delete(old);
    }
    const window = this.seen.get(key) ?? { count: 0, until: now + POSTS.windowMs };
    this.seen.set(key, window);
    return ++window.count <= this.most;
  }
}

/** Never kept by a browser or anything between: the next look must show the next time. */
const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
const refuse = (status: number, error: string) => reply({ error }, status, status === 429 ? { "Retry-After": String(POSTS.windowMs / 1000) } : {});

/** What a board is of: a course, flown against the clock, or a score run. */
type Contest = Course | CloseCallRun;
const isScoreRun = (contest: Contest): contest is CloseCallRun => "features" in contest;

/** The course or score run and the vehicle by these ids, or null unless there is a board of both at this time: a day's challenge has one for its day, in its own vehicle. */
function boardOf(courseId: unknown, vehicle: unknown, time: number): { course: Contest; vehicle: string } | null {
  const course = COURSES.find((each) => each.id === courseId) ?? SCORE_RUNS.find((each) => each.id === courseId) ?? openDailies(time).find(({ course }) => course.id === courseId && course.vehicle === vehicle)?.course;
  return course && typeof vehicle === "string" && Object.hasOwn(vehicles, vehicle) ? { course, vehicle } : null;
}

/** The body as text, or null if it is longer than `most` bytes, whatever length it claims. */
async function readBody(request: Request, most: number): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > most) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > most) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** What is wrong with a run's times, or null if it could have been flown. */
function timesProblem(course: Course, vehicle: string, timeMs: unknown, splitsMs: unknown): string | null {
  if (!Number.isInteger(timeMs)) return "timeMs must be a whole number";
  const time = timeMs as number;
  if (time < (FASTEST.get(course)?.get(vehicle) ?? quickestTime(course, vehicles[vehicle]) * 1000) || time > SLOWEST) return "timeMs is not plausible";
  if (!Array.isArray(splitsMs) || splitsMs.length !== course.gates.length) return "splitsMs must have one time for each gate";
  for (let i = 0; i < splitsMs.length; i++) {
    if (!Number.isInteger(splitsMs[i])) return "splitsMs must be whole numbers";
    if (i === 0 ? splitsMs[0] !== 0 : splitsMs[i] <= splitsMs[i - 1]) return "splitsMs must rise from 0";
  }
  return splitsMs[splitsMs.length - 1] === time ? null : "the last split must be timeMs";
}

/** What is wrong with a score run, or null if it could have been flown: it always lasts as long, and no flight scores more than the nearest and fastest would. */
function scoreProblem(run: CloseCallRun, vehicle: string, timeMs: unknown, score: unknown): string | null {
  if (timeMs !== CLOSE_CALL.time * 1000) return "timeMs must be a score run's";
  if (!Number.isInteger(score)) return "score must be a whole number";
  return (score as number) > 0 && (score as number) <= mostPoints(run, vehicles[vehicle]) ? null : "score is not plausible";
}

/**
 * The leaderboard's requests, over a store: GET a board, or with `ghost` the recording of its first run; POST a run; and
 * PUT the recording of a run that has just become its board's first. Everything that comes in is checked here and
 * nothing of it is sent back in an error. The times and the scores are the browser's own word, and so is the way a recording goes: a
 * made-up one that is plausible gets in.
 */
export function createHandlers(store: LeaderboardStore, now: () => number = Date.now) {
  // shortcut: counted in this process's memory, so each running copy of the server counts for itself and a restart
  // forgets; count in the hosted store once there is one.
  const byPilot = new RateLimit(POSTS.pilot);
  const byAddress = new RateLimit(POSTS.address);
  const together = new RateLimit(POSTS.everyone);
  const onVercel = Boolean(process.env.VERCEL);
  // Addresses are only ever held for a minute, in memory, and hashed with a secret that goes with the process.
  const salt = randomBytes(16);
  /**
   * Counts a post with everyone's, and by its address if Vercel gives one, which it lets no sender write; anywhere else
   * such a header is only the sender's word. The address first: one over its own limit must not use up everyone's.
   */
  const allowed = (request: Request) => {
    const address = onVercel && request.headers.get("x-vercel-forwarded-for");
    return (!address || byAddress.allows(createHash("sha256").update(salt).update(address).digest("base64"), now())) && together.allows("", now());
  };

  async function GET(request: Request): Promise<Response> {
    const query = new URL(request.url).searchParams;
    const board = boardOf(query.get("course"), query.get("vehicle"), now());
    if (!board) return refuse(400, "unknown course or vehicle");
    const pilot = query.get("pilot");
    if (pilot !== null && !isPilotId(pilot)) return refuse(400, "pilot must be a UUID");
    try {
      if (query.has("ghost")) return reply({ ghost: await store.ghost(board.course.id, board.vehicle) });
      return reply(await store.top(board.course.id, board.vehicle, TOP, pilot));
    } catch (error) {
      console.error("The leaderboard could not be read:", error);
      return refuse(503, "the leaderboard is not available");
    }
  }

  /** A run as it was sent, with its times checked, or why it is refused. */
  async function receive(request: Request, most: number): Promise<Response | { run: Record<string, unknown>; pilotId: string; course: Contest; vehicle: string; timeMs: number }> {
    if (!allowed(request)) return refuse(429, "too many runs, try again in a minute");
    // Only JSON, which another site's page cannot post here without asking first.
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return refuse(415, "the body must be JSON");
    let run: Record<string, unknown>;
    try {
      const text = await readBody(request, most);
      if (text === null) return refuse(413, "the body is too large");
      run = JSON.parse(text);
    } catch {
      return refuse(400, "the body must be JSON");
    }
    if (typeof run !== "object" || run === null) return refuse(400, "the body must be an object");
    const { pilotId } = run;
    if (!isPilotId(pilotId)) return refuse(400, "pilotId must be a UUID");
    const board = boardOf(run.courseId, run.vehicle, now());
    if (!board) return refuse(400, "unknown course or vehicle");
    const { course, vehicle } = board;
    const problem = isScoreRun(course) ? scoreProblem(course, vehicle, run.timeMs, run.score) : timesProblem(course, vehicle, run.timeMs, run.splitsMs);
    if (problem) return refuse(400, problem);
    return { run, pilotId, ...board, timeMs: run.timeMs as number };
  }

  async function POST(request: Request): Promise<Response> {
    const sent = await receive(request, BODY_MOST);
    if (sent instanceof Response) return sent;
    const { run, pilotId, course, vehicle, timeMs } = sent;
    const name = cleanName(run.name);
    if (name === null) return refuse(400, "name is not a pilot's name");
    if (!byPilot.allows(pilotId, now())) return refuse(429, "too many runs, try again in a minute");
    try {
      const taken = {
        pilotId,
        name: isBlocked(name) ? generatedName(pilotId) : name,
        timeMs,
        ...(isScoreRun(course) && { score: run.score as number }),
        at: now(),
      };
      // With the name that is used for the one sent: the pilot's row can still have another, from an earlier run.
      return reply({ ...(await store.submit(course.id, vehicle, taken, AROUND)), name: taken.name });
    } catch (error) {
      console.error("The leaderboard could not be written:", error);
      return refuse(503, "the leaderboard is not available");
    }
  }

  async function PUT(request: Request): Promise<Response> {
    const sent = await receive(request, GHOST_MOST);
    if (sent instanceof Response) return sent;
    const { run, pilotId, course, vehicle, timeMs } = sent;
    if (isScoreRun(course)) return refuse(400, "a score run keeps no ghosts");
    if (isDaily(course.id)) return refuse(400, "a day's challenge keeps no ghosts");
    const level = LEVELS.find(({ courses }) => courses.includes(course))!;
    if (!readTrack(run.track, timeMs, level.bounds)) return refuse(400, "track is not a recording of that run");
    if (!byPilot.allows(pilotId, now())) return refuse(429, "too many runs, try again in a minute");
    try {
      const kept = await store.keepGhost(course.id, vehicle, pilotId, { timeMs, splitsMs: run.splitsMs as number[], track: run.track as string });
      return kept ? reply({ kept }) : refuse(409, "that run is not the first on its board");
    } catch (error) {
      console.error("The leaderboard could not be read:", error);
      return refuse(503, "the leaderboard is not available");
    }
  }

  return { GET, POST, PUT };
}
