import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { StoredGhost } from "@/sim/flight/ghost";
import { isDaily } from "@/sim/worlds/daily";
import { cleanName, isPilotId } from "./names";

/** A pilot's best run on one course in one vehicle. */
export interface Run {
  pilotId: string;
  name: string;
  timeMs: number;
  /** On a score run's board, what it scored: the most is first there, and every time is the same. */
  score?: number;
  /** When it was recorded (ms since 1970). */
  at: number;
}

/** A row as the page is given it. It never carries the pilot's id, which is what lets a browser post as that pilot. */
export interface BoardRow {
  rank: number;
  name: string;
  timeMs: number;
  score?: number;
  at: number;
}

/** Where a pilot stands: their own row, and how many pilots are on the board. */
export interface Standing extends BoardRow {
  total: number;
}

/** The recording of a board's first run, with the name on its row. */
export interface LeaderGhost extends StoredGhost {
  name: string;
}

/**
 * Where the leaderboards are kept: one board for each course and vehicle, with one row for each pilot, fastest first
 * (or, of score runs, the most points first) and the earlier first of two alike. Everything is asynchronous so that a hosted store can take this one's place
 * (in Redis, a sorted set for each board with the rows in a hash beside it). Each answer is of one moment: no run may
 * come in between its rows and the pilot's standing, or the page would mark somebody else's row as the pilot's.
 */
export interface LeaderboardStore {
  /** The first `n` rows, and where the pilot stands, or null for one not on the board. */
  top(course: string, vehicle: string, n: number, pilotId: string | null): Promise<{ rows: BoardRow[]; you: Standing | null }>;
  /** Takes the run if it is the pilot's first or better than the one they have. Gives where they then stand, and the rows round theirs: `around` either side, or more below for one near the top. A run too poor for a full board gets no standing and no rows. */
  submit(course: string, vehicle: string, run: Run, around: number): Promise<{ you: Standing | null; around: BoardRow[] }>;
  /** The recording of the board's first run, or null if there is none of that very run. */
  ghost(course: string, vehicle: string): Promise<LeaderGhost | null>;
  /** Keeps the recording of a run in place of the board's last one, if that run is the pilot's and the board's first. Says whether it is. */
  keepGhost(course: string, vehicle: string, pilotId: string, ghost: StoredGhost): Promise<boolean>;
}

/** How many pilots a board holds. Once it is full the slowest makes way, so that made-up pilots cannot fill the memory. */
export const MOST = 10_000;

/** Below 0 if `a` is the better run: more points, or as many in less time. Courses' runs have no points. */
const against = (a: Run, b: Run) => (b.score ?? 0) - (a.score ?? 0) || a.timeMs - b.timeMs;

/** The order of a board. The id only settles two runs of one time and one moment, so that every run has one place. */
function order(a: Run, b: Run): number {
  return against(a, b) || a.at - b.at || (a.pilotId < b.pilotId ? -1 : a.pilotId > b.pilotId ? 1 : 0);
}

/** One board: its runs in order, and each pilot's own. */
class Board {
  readonly runs: Run[];
  private readonly byPilot = new Map<string, Run>();

  /** Of several runs by one pilot, the best is kept. */
  constructor(runs: Iterable<Run> = []) {
    for (const run of runs) {
      const had = this.byPilot.get(run.pilotId);
      if (!had || order(run, had) < 0) this.byPilot.set(run.pilotId, run);
    }
    this.runs = [...this.byPilot.values()].sort(order);
    for (const run of this.runs.splice(MOST)) this.byPilot.delete(run.pilotId);
  }

  /** How many runs come before this one. */
  private before(run: Run): number {
    let low = 0;
    let high = this.runs.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (order(this.runs[middle], run) < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /** Puts a run in its place, unless the pilot has one as good or the board is full of better ones. Says whether it did. */
  place(run: Run): boolean {
    const had = this.byPilot.get(run.pilotId);
    if (had && against(had, run) <= 0) return false;
    if (had) this.runs.splice(this.before(had), 1);
    else if (this.runs.length === MOST) {
      const slowest = this.runs[MOST - 1];
      if (order(slowest, run) < 0) return false;
      this.runs.pop();
      this.byPilot.delete(slowest.pilotId);
    }
    this.runs.splice(this.before(run), 0, run);
    this.byPilot.set(run.pilotId, run);
    return true;
  }

  rows(from: number, to: number): BoardRow[] {
    return this.runs.slice(from, to).map(({ name, timeMs, score, at }, i) => ({ rank: from + i + 1, name, timeMs, score, at }));
  }

  standing(pilotId: string): Standing | null {
    const run = this.byPilot.get(pilotId);
    if (!run) return null;
    return { rank: this.before(run) + 1, total: this.runs.length, name: run.name, timeMs: run.timeMs, score: run.score, at: run.at };
  }
}

type Boards = Map<string, Board>;

const boardKey = (course: string, vehicle: string) => `${course}:${vehicle}`;

function isRun(row: unknown): row is Run {
  const { pilotId, name, timeMs, score, at } = (row ?? {}) as Partial<Run>;
  return isPilotId(pilotId) && typeof name === "string" && cleanName(name) === name && Number.isInteger(timeMs) && timeMs! > 0 && (score === undefined || (Number.isInteger(score) && score > 0)) && Number.isFinite(at);
}

/** What a file's text holds, leaving out whatever is no run, or null if it is not a store's at all. */
function parse(text: string): Boards | null {
  let held: unknown;
  try {
    held = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof held !== "object" || held === null || Array.isArray(held)) return null;
  const boards: Boards = new Map();
  for (const [key, rows] of Object.entries(held)) if (Array.isArray(rows)) boards.set(key, new Board(rows.filter(isRun)));
  return boards;
}

/** Which file is there, in which state: another one, or a change to it, gives another stamp. Null for none. */
function stampOf(file: string): string | null {
  const stat = statSync(file, { bigint: true, throwIfNoEntry: false });
  return stat ? `${stat.ino}:${stat.mtimeNs}:${stat.size}` : null;
}

/**
 * The boards in one JSON file, for development, and in memory, where they are read again only if something else has
 * changed the file. Where it cannot be written, as on Vercel, they are in memory alone: each running copy of the
 * server then has boards of its own, which go when it stops.
 *
 * shortcut: the whole file is written for every improvement, and two servers writing one file at once could lose a
 * run; move to a hosted store before the site relies on it. Within one server nothing is lost: a run is placed and
 * written without giving way to another request.
 */
export class FileStore implements LeaderboardStore {
  private readonly file: string;
  private boards: Boards = new Map();
  /** The file the boards are as they are in, or undefined before the first look. */
  private stamp: string | null | undefined = undefined;
  /** The boards hold something the file would not take. */
  private unsaved = false;
  /** The file is there but is not a store's. */
  private corrupt = false;
  /** The recordings no file would take, as text, by their boards. */
  private readonly ghosts = new Map<string, string>();

  constructor(file: string) {
    this.file = file;
  }

  /** The boards as they are now. Throws if there is a file that cannot be read, rather than take it for an empty one. */
  private read(): Boards {
    const stamp = stampOf(this.file);
    if (stamp === this.stamp) return this.boards;
    let text: string | null = null;
    try {
      text = readFileSync(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const held = text === null ? null : parse(text);
    const boards: Boards = held ?? new Map();
    if (this.unsaved) {
      for (const [key, board] of this.boards) boards.set(key, new Board([...(boards.get(key)?.runs ?? []), ...board.runs]));
    }
    this.boards = boards;
    this.corrupt = text !== null && held === null;
    this.stamp = stamp;
    return boards;
  }

  private write(): void {
    // Written beside the file and moved over it, so that a reader never finds half of one.
    const fresh = `${this.file}.${process.pid}.tmp`;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileSync(fresh, JSON.stringify(Object.fromEntries([...this.boards].map(([key, board]) => [key, board.runs]))));
      // Taken before the move: what anyone else puts there after it must not pass for this.
      const stamp = stampOf(fresh);
      // A file nobody could read is kept aside for whoever wants to mend it.
      if (this.corrupt) renameSync(this.file, `${this.file}.corrupt`);
      renameSync(fresh, this.file);
      this.stamp = stamp;
      this.corrupt = false;
      this.unsaved = false;
    } catch {
      this.unsaved = true;
    }
  }

  async top(course: string, vehicle: string, n: number, pilotId: string | null): Promise<{ rows: BoardRow[]; you: Standing | null }> {
    const board = this.read().get(boardKey(course, vehicle));
    return { rows: board?.rows(0, n) ?? [], you: (pilotId !== null && board?.standing(pilotId)) || null };
  }

  async submit(course: string, vehicle: string, run: Run, around: number): Promise<{ you: Standing | null; around: BoardRow[] }> {
    const boards = this.read();
    const key = boardKey(course, vehicle);
    // The challenges of days gone by make way, so that they cannot pile up: yesterday's stays, which may still get a run.
    const yesterday = `daily/${new Date(run.at - 86_400_000).toISOString().slice(0, 10)}`;
    if (isDaily(course)) for (const old of boards.keys()) if (isDaily(old) && old < yesterday) boards.delete(old);
    let board = boards.get(key);
    if (!board) boards.set(key, (board = new Board()));
    if (board.place(run)) this.write();
    const you = board.standing(run.pilotId);
    if (!you) return { you, around: [] };
    const from = Math.max(0, you.rank - 1 - around);
    return { you, around: board.rows(from, from + 2 * around + 1) };
  }

  /** The file of a board's recording, beside the boards': each has its own, as one is as large as many boards. */
  private ghostFile(course: string, vehicle: string): string {
    return path.join(path.dirname(this.file), "ghosts", `${boardKey(course, vehicle).replace(/\W+/g, "-")}.json`);
  }

  async ghost(course: string, vehicle: string): Promise<LeaderGhost | null> {
    const key = boardKey(course, vehicle);
    const first = this.read().get(key)?.runs[0];
    if (!first) return null;
    try {
      const text = this.ghosts.get(key) ?? readFileSync(this.ghostFile(course, vehicle), "utf8");
      const { pilotId, timeMs, splitsMs, track } = JSON.parse(text) as StoredGhost & Partial<Run>;
      // Of a run that has been beaten since, or lost with a server's memory, it is nobody's to race.
      return pilotId === first.pilotId && timeMs === first.timeMs ? { name: first.name, timeMs, splitsMs, track } : null;
    } catch {
      return null;
    }
  }

  async keepGhost(course: string, vehicle: string, pilotId: string, ghost: StoredGhost): Promise<boolean> {
    const key = boardKey(course, vehicle);
    const first = this.read().get(key)?.runs[0];
    if (first?.pilotId !== pilotId || first.timeMs !== ghost.timeMs) return false;
    const text = JSON.stringify({ pilotId, ...ghost });
    const file = this.ghostFile(course, vehicle);
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.${process.pid}.tmp`, text);
      renameSync(`${file}.${process.pid}.tmp`, file);
      this.ghosts.delete(key);
    } catch {
      this.ghosts.set(key, text);
    }
    return true;
  }
}

/** The store the site uses. A hosted one is chosen here, when the environment variables with its address are set. */
export function openStore(): LeaderboardStore {
  return new FileStore(path.join(process.cwd(), ".data", "leaderboard.json"));
}
