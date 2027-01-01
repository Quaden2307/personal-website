"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { NAME_RULE } from "@/lib/leaderboard/names";
import type { BoardRow } from "@/lib/leaderboard/store";
import { vehicles } from "@/sim/flight/profile";
import { fetchBoard, isScoreRun, lastBoard, listenRenamed, loadPilot, namePilot, sendWaiting, type Board, type Contest, type Pilot, type Posted } from "./leaderboardClient";
import hud from "./FlightHud.module.css";
import styles from "./Leaderboard.module.css";

/** A time in ms as minutes, seconds and hundredths, such as 1:04.37. */
export function raceTime(ms: number): string {
  const hundredths = Math.floor(ms / 10);
  return `${Math.floor(hundredths / 6000)}:${String(Math.floor(hundredths / 100) % 60).padStart(2, "0")}.${String(hundredths % 100).padStart(2, "0")}`;
}

/** Points as they are read: 12,750. */
export const pointsText = (points: number) => points.toLocaleString("en-US");

/** What a row stands there for: its points on a score run's board, its time on a course's. */
const markOf = ({ timeMs, score }: Pick<BoardRow, "timeMs" | "score">) => (score === undefined ? raceTime(timeMs) : pointsText(score));

// ----- The pilot's name -------------------------------------------------------

export interface Naming {
  pilot: Pilot | null;
  /** The field for the name is up: for a new visitor, and for one changing theirs. */
  asking: boolean;
  /** What was typed is not a name. */
  bad: boolean;
  field: RefObject<HTMLInputElement | null>;
  typed: RefObject<string>;
  ask: () => void;
  /** Takes the name typed, or a generated one for none, and puts the field away. If it is not a name it says so and returns false; with `anyway` it makes do. */
  settle: (anyway?: boolean) => boolean;
  /** Puts the field away with the name as it was. */
  cancel: () => void;
  onType: (text: string) => void;
}

export function useNaming(): Naming {
  const [pilot, setPilot] = useState(loadPilot);
  const [asking, setAsking] = useState(pilot === null);
  const [bad, setBad] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const typed = useRef("");
  const askingRef = useRef(asking);
  useEffect(() => {
    listenRenamed(setPilot);
    return () => listenRenamed(null);
  }, []);

  const show = useCallback((on: boolean) => {
    askingRef.current = on;
    setAsking(on);
    setBad(false);
  }, []);
  const ask = useCallback(() => {
    typed.current = loadPilot()?.name ?? "";
    show(true);
  }, [show]);
  const settle = useCallback(
    (anyway = false) => {
      if (!askingRef.current) return true;
      const named = namePilot(typed.current) ?? (anyway ? (loadPilot() ?? namePilot("")) : null);
      if (!named) {
        setBad(true);
        field.current?.focus();
        return false;
      }
      setPilot(named);
      show(false);
      return true;
    },
    [show],
  );
  const cancel = useCallback(() => {
    if (askingRef.current && loadPilot()) show(false);
  }, [show]);
  const onType = useCallback((text: string) => {
    typed.current = text;
    setBad(false);
  }, []);
  return { pilot, asking, bad, field, typed, ask, settle, cancel, onType };
}

/** Who is flying, with a small "change"; or the field to say so. `onEnter` is what Enter in the field does; `menu`: it is on the pause menu, which has buttons of its own for it. */
export function PilotLine({ naming, menu = false, onEnter }: { naming: Naming; menu?: boolean; onEnter: () => void }) {
  const { pilot, asking, bad, field, typed } = naming;
  const changeRef = useRef<HTMLButtonElement>(null);
  const was = useRef(asking);
  // The keys go to what has taken the other's place.
  useEffect(() => {
    if (was.current === asking) return;
    was.current = asking;
    if (asking) field.current?.select();
    (asking ? field : changeRef).current?.focus({ preventScroll: true });
  }, [asking, field]);

  if (!asking) {
    return (
      <p className={styles.pilot} data-sim-pilot>
        <span>
          {menu ? "Flying as " : "Welcome back, "}
          <bdi className={styles.pilotName} translate="no">{pilot?.name}</bdi>
        </span>
        <button type="button" ref={changeRef} className={hud.link} aria-label="Change your pilot name" data-sim-name-change onClick={naming.ask}>
          change
        </button>
      </p>
    );
  }
  return (
    <form
      className={styles.naming}
      data-sim-naming
      onSubmit={(event) => {
        event.preventDefault();
        onEnter();
      }}
    >
      <label htmlFor="fly-pilot-name">Pilot name</label>
      <input
        id="fly-pilot-name"
        name="pilot-name"
        ref={field}
        className={styles.field}
        type="text"
        defaultValue={typed.current}
        autoComplete="off"
        autoCapitalize="words"
        spellCheck={false}
        enterKeyHint={menu ? "done" : "go"}
        maxLength={64}
        aria-invalid={bad}
        aria-describedby="fly-pilot-rule"
        onChange={(event) => naming.onType(event.target.value)}
        onKeyDown={(event) => {
          if (menu && event.key === "Escape") naming.cancel();
        }}
      />
      {menu && (
        <>
          <button type="submit" className={`${hud.button} ${styles.small}`}>
            Save
          </button>
          <button type="button" className={`${hud.button} ${styles.small}`} data-sim-back onClick={naming.cancel}>
            Cancel
          </button>
        </>
      )}
      <p id="fly-pilot-rule" className={styles.rule} data-bad={bad ? "" : undefined} role={bad ? "alert" : undefined}>
        {bad ? `That is not a pilot name: ${NAME_RULE}.` : `Shown to everyone on the leaderboard. ${NAME_RULE}. Leave it empty to get one made up.`}
      </p>
    </form>
  );
}

// ----- The boards -------------------------------------------------------------

/** Board rows, with the pilot's own marked. A controller picks them one by one (pickable in FlightHud.tsx), which is how it scrolls. */
function Rows({ rows, you }: { rows: readonly BoardRow[]; you: number | null }) {
  return (
    <ol className={styles.rows}>
      {rows.map((row) => (
        <li key={row.rank} tabIndex={-1} data-you={row.rank === you ? "" : undefined} data-sim-board-row={row.rank}>
          <span className={styles.rank}>{row.rank}</span>
          <span className={styles.who}>
            <bdi translate="no">{row.name}</bdi>
            {row.rank === you && <span className={styles.you}> you</span>}
          </span>
          <span className={styles.time}>{markOf(row)}</span>
        </li>
      ))}
    </ol>
  );
}

/** A board, asked for once when it comes up, after any run still waiting to go on it. Give what uses it a key of its own for each board. */
function useBoard(courses: readonly Contest[], course: Contest, vehicle: string): { board: Board | null; failed: boolean; retry: () => void } {
  const [board, setBoard] = useState(() => lastBoard(course, vehicle));
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let here = true;
    void sendWaiting(courses)
      .then(() => fetchBoard(course, vehicle))
      .then((fresh) => {
        if (!here) return;
        if (fresh) setBoard(fresh);
        setFailed(fresh === null);
      });
    return () => {
      here = false;
    };
  }, [courses, course, vehicle, tries]);
  return { board, failed, retry: () => setTries((count) => count + 1) };
}

/** Under a course in the list: the time to beat and where the pilot stands. It opens the board. */
export function BoardButton({ courses, course, vehicle, onOpen }: { courses: readonly Contest[]; course: Contest; vehicle: string; onOpen: () => void }) {
  const { board } = useBoard(courses, course, vehicle);
  const first = board?.rows[0];
  return (
    <button type="button" className={styles.open} data-sim-board-open={course.id} aria-label={`${course.name} leaderboard${first ? `: first is ${first.name}, ${markOf(first)}${board.you ? `; you are number ${board.you.rank}` : ""}` : ""}`} onClick={onOpen}>
      <span className={styles.openName}>Leaderboard</span>
      {first ? (
        <span className={styles.leader}>
          {markOf(first)} <bdi translate="no">{first.name}</bdi>
        </span>
      ) : (
        board && <span className={styles.leader}>{isScoreRun(course) ? "No scores yet" : "No times yet"}</span>
      )}
      {board?.you && <span className={styles.you}>you #{board.you.rank}</span>}
    </button>
  );
}

/** A board's rows, or why there are none. */
export function BoardRows({ courses, course, vehicle }: { courses: readonly Contest[]; course: Contest; vehicle: string }) {
  const { board, failed, retry } = useBoard(courses, course, vehicle);
  const rows = board?.rows ?? [];
  const you = board?.you ?? null;
  return (
    <>
      {failed ? (
        <p className={styles.failed} role="status">
          {board ? "The leaderboard is out of reach. This is how it last stood." : "The leaderboard is out of reach."}
          <button type="button" className={hud.link} data-sim-board-retry onClick={retry}>
            Try again
          </button>
        </p>
      ) : (
        rows.length === 0 && (
          <p className={styles.quiet} role="status">
            {board ? `No ${isScoreRun(course) ? "scores" : "times"} yet. The first one is there to be flown.` : "Loading\u2026"}
          </p>
        )
      )}
      {rows.length > 0 && <Rows rows={rows} you={you?.rank ?? null} />}
      {you && you.rank > rows.length && (
        <div className={styles.below} data-sim-board-below>
          <Rows rows={[you]} you={you.rank} />
        </div>
      )}
    </>
  );
}

/** One course's board, in place of the list of courses, with a tab for each vehicle. */
export function CourseBoard({ courses, course, vehicle, onClose }: { courses: readonly Contest[]; course: Contest; vehicle: string; onClose: () => void }) {
  const [shown, setShown] = useState(vehicle);
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => tabsRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true }), []);
  return (
    <div className={styles.board} data-sim-board={course.id}>
      <div ref={tabsRef} className={`${hud.segmented} ${styles.tabs}`} role="group" aria-label="Vehicle">
        {Object.values(vehicles).map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={shown === id} data-sim-board-vehicle={id} onClick={() => setShown(id)}>
            {name}
          </button>
        ))}
      </div>
      <BoardRows key={shown} courses={courses} course={course} vehicle={shown} />
      <button type="button" className={`${hud.button} ${styles.small}`} data-sim-back onClick={onClose}>
        Back to the courses
      </button>
    </div>
  );
}

/** On the card at the end of a course, for a best: where it puts the pilot, with the rows round theirs. `what` the run is there for. */
export function RunStanding({ posting, what = "time" }: { posting: Promise<Posted>; what?: "time" | "score" }) {
  const [posted, setPosted] = useState<Posted | null>(null);
  useEffect(() => {
    let here = true;
    void posting.then((come) => here && setPosted(come));
    return () => {
      here = false;
    };
  }, [posting]);
  if (posted === "refused") return null;
  return (
    <div className={styles.standing} data-sim-standing role="status">
      {posted === null ? (
        <p className={styles.quiet}>Finding your place on the leaderboard{"\u2026"}</p>
      ) : posted === "later" ? (
        <p className={styles.quiet}>The leaderboard is out of reach. Your {what} goes up when it is back.</p>
      ) : posted.you === null ? (
        <p className={styles.quiet}>The leaderboard is full, and this {what} is not yet good enough for it.</p>
      ) : (
        <>
          <p className={styles.place}>
            You are #{posted.you.rank} of {posted.you.total}
          </p>
          <Rows rows={posted.around} you={posted.you.rank} />
        </>
      )}
    </div>
  );
}
