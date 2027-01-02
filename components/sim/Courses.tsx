"use client";

import { useEffect, useRef, useState } from "react";
import type { Course } from "@/sim/core/types";
import { BATTLE } from "@/sim/flight/battle";
import { COURSE, medalTimes, type CourseFinish, type Medal } from "@/sim/flight/course";
import { vehicles } from "@/sim/flight/profile";
import type { FlightSession, Rival } from "@/sim/flight/session";
// The page's own styles first, so that where a course's add to them on one element, a course's win.
import { BoardButton, CourseBoard, raceTime, RunStanding } from "./Leaderboard";
import { chooseRace, race, raceChoice, type RaceChoice } from "./ghosts";
import type { Posted } from "./leaderboardClient";
import { createMarkRoom } from "./markRoom";
import hud from "./FlightHud.module.css";
import styles from "./Courses.module.css";

const LEVELS = { 1: "Easy", 2: "Medium", 3: "Hard" } as const;
const MEDALS = { gold: "Gold", silver: "Silver", bronze: "Bronze" } as const satisfies Record<Medal, string>;
/** What a pilot put back at a gate ran into. */
const STRUCK = { rock: "the rock", lantern: "a lantern", kite: "a kite", condor: "a condor", eruption: "an eruption", icefall: "falling ice", waterspout: "a waterspout", splash: "a shell splash", flak: "flak", broadside: "a broadside", searchlight: "a searchlight", fighter: "a fighter’s fire", sea: "the sea" } as const;
/** How long after the last gate the flight goes on before the card that says how it went (s). */
export const SAVOUR = 0.9;
/** How long the flight has gone on before the hint that there are courses, once the key hints have gone, and how long it stays (ms). */
const HINT_AFTER = 12500;
const HINT_TIME = 9000;

/** The clock while it runs, to the tenth: hundredths would only be a blur. */
function clockText(tenths: number): string {
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

/** A difference in ms as seconds with its sign, such as +0.42. */
function gapText(ms: number): string {
  return `${ms > 0 ? "+" : ms < 0 ? "\u2212" : "\u00b1"}${(Math.abs(ms) / 1000).toFixed(2)}`;
}

const RIVALS = { best: "Your best", leader: "The leader", none: "No ghost" } as const satisfies Record<RaceChoice, string>;
/** What is raced where the one chosen has not been recorded. */
const INSTEAD = { best: "Where no run of yours is recorded yet, the leader\u2019s.", leader: "Where no leader is recorded yet, your best.", none: null } as const satisfies Record<RaceChoice, string | null>;

/** Whose ghost the courses are raced against. Changed during a run, it changes in that run too. */
function RaceAgainst({ flight, note = false }: { flight: FlightSession; note?: boolean }) {
  const [choice, setChoice] = useState(raceChoice);
  const pick = (next: RaceChoice) => {
    chooseRace(next);
    setChoice(next);
    if (!flight.courseReadout()?.finish) void race(flight);
  };
  return (
    <div className={styles.race} data-sim-race>
      <span className={hud.fieldLabel}>Race against</span>
      <div className={hud.segmented} role="group" aria-label="Race against">
        {(Object.keys(RIVALS) as RaceChoice[]).map((each) => (
          <button key={each} type="button" aria-pressed={choice === each} data-sim-race-choice={each} onClick={() => pick(each)}>
            {RIVALS[each]}
          </button>
        ))}
      </div>
      {note && INSTEAD[choice] && <p className={styles.instead}>{INSTEAD[choice]}</p>}
    </div>
  );
}

/** A ghost by its pilot's name, which may be written in any script. */
function RivalName({ rival }: { rival: Rival }) {
  return rival.name === null ? "your best" : <bdi translate="no">{rival.name}</bdi>;
}

export function MedalDot({ medal }: { medal: Medal }) {
  return <span className={styles.medal} data-medal={medal} aria-hidden="true" />;
}

/**
 * The world's courses on a card: how hard each is, and the best time and medal in the vehicle it would be flown in. Picking one
 * starts it. Under each is the way to its leaderboard, which takes the list's place.
 */
export function CourseList({ flight, onPick }: { flight: FlightSession; onPick: (id: string) => void }) {
  const [boardOf, setBoardOf] = useState<Course | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  /** The course whose board was closed: its button has the keys again. */
  const closed = useRef<string | null>(null);
  useEffect(() => {
    if (boardOf === null && closed.current !== null) sectionRef.current?.querySelector<HTMLElement>(`[data-sim-board-open="${closed.current}"]`)?.focus({ preventScroll: true });
    closed.current = boardOf?.id ?? null;
  }, [boardOf]);
  if (flight.courses.length === 0) return null;
  if (boardOf) {
    return (
      <section ref={sectionRef} className={styles.courses} data-sim-courses aria-labelledby="fly-courses-title">
        <h2 id="fly-courses-title" className={styles.heading}>
          {boardOf.name} <span className={hud.badgesCount}>leaderboard</span>
        </h2>
        <CourseBoard courses={flight.contests} course={boardOf} vehicle={flight.vehicleFor(boardOf)} onClose={() => setBoardOf(null)} />
      </section>
    );
  }
  return (
    <section ref={sectionRef} className={styles.courses} data-sim-courses aria-labelledby="fly-courses-title">
      <h2 id="fly-courses-title" className={styles.heading}>
        Courses <span className={hud.badgesCount}>through the rings, against the clock</span>
      </h2>
      <RaceAgainst flight={flight} note />
      <ul className={styles.list}>
        {flight.courses.map((course) => {
          const best = flight.courseBest(course);
          const vehicle = flight.vehicleFor(course);
          return (
            <li key={course.id}>
              <button type="button" className={`${hud.button} ${styles.course}`} data-sim-course={course.id} data-current={flight.course === course ? "" : undefined} onClick={() => onPick(course.id)}>
                <span className={styles.name}>
                  {course.name} <span className={styles.level} data-level={course.difficulty}>{LEVELS[course.difficulty]}</span>
                </span>
                <span className={styles.best}>
                  {best ? (
                    <>
                      {best.medal && (
                        <>
                          <MedalDot medal={best.medal} />
                          <span className={hud.visuallyHidden}>{MEDALS[best.medal]} medal, </span>
                        </>
                      )}
                      <span className={hud.visuallyHidden}>best time </span>
                      {raceTime(best.timeMs)}
                    </>
                  ) : (
                    "Not flown yet"
                  )}
                </span>
                <span className={styles.about}>{course.description}</span>
              </button>
              <BoardButton key={vehicle} courses={flight.contests} course={course} vehicle={vehicle} onOpen={() => setBoardOf(course)} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * What shows while a course is flown: its name, the gate to take, the clock, whose ghost is raced, the time at each gate
 * against the ghost's (or the best run's, with none), a word when a gate is missed, a boost taken or something hit, and a marker over the next gate, or at the view's edge on the way to it.
 */
export function CourseHud({ flight, course, running, onFinish }: { flight: FlightSession; course: Course; running: boolean; onFinish: (finish: CourseFinish) => void }) {
  const [flash, setFlash] = useState<{ key: number; text: string; tone: "ahead" | "behind" | "plain" | "missed" | "boost" } | null>(null);
  const [rival, setRival] = useState<Rival | null>(null);
  /** How many flashes there have been: each has a number of its own, so that its animation plays. */
  const flashes = useRef(0);
  const gateRef = useRef<HTMLSpanElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const markRef = useRef<HTMLDivElement>(null);
  const awayRef = useRef<HTMLSpanElement>(null);

  // What changes from frame to frame is written straight to the page, and only when what it shows is new. Paused,
  // it is written once and left.
  useEffect(() => {
    const total = course.gates.length;
    let taken = flight.courseReadout()?.taken ?? 0;
    let misses = flight.courseReadout()?.misses ?? 0;
    let boosts = flight.courseReadout()?.boosts ?? 0;
    let setbacks = flight.courseReadout()?.setbacks ?? 0;
    let lit = flight.courseReadout()?.lit ?? 0;
    let raced: Rival | null | undefined;
    const shown = { taken: -1, clock: -1, stopped: false, on: false, edge: null as boolean | null, low: null as boolean | null, x: NaN, y: NaN, turn: NaN, away: -1 };
    if (markRef.current) markRef.current.dataset.on = "false";
    const say = (text: string, tone: "ahead" | "behind" | "plain" | "missed" | "boost") => setFlash({ key: ++flashes.current, text, tone });
    const keepClear = createMarkRoom();
    let handle = 0;
    const tick = () => {
      if (running) handle = requestAnimationFrame(tick);
      const run = flight.courseReadout();
      if (!run) return;
      if (run.rival !== raced) setRival((raced = run.rival));
      const gap = run.rival ? run.rivalGapMs : run.gapMs;
      const act = run.taken === taken ? undefined : course.acts?.find(({ gate }) => (gate || 1) === run.taken);
      const took = run.taken === taken ? "" : run.taken === 1 ? "Go!" : gap === null ? raceTime(run.splitMs) : `${gapText(gap)} s`;
      if (run.setbacks > setbacks) say(`Hit ${STRUCK[run.struck]}: +${COURSE.penalty} s`, "missed");
      else if (run.lit > lit) say(`Caught in the light: +${BATTLE.light.cost} s`, "missed");
      // Both can come between two frames: then both are said.
      else if (run.misses > misses) say(took ? `${took} Missed the next` : "Missed: come round again", "missed");
      else if (act) say(act.name, "plain");
      else if (took) say(took, run.taken === 1 || gap === null ? "plain" : gap <= 0 ? "ahead" : "behind");
      else if (run.boosts > boosts) say("Boost!", "boost");
      taken = run.taken;
      misses = run.misses;
      boosts = run.boosts;
      setbacks = run.setbacks;
      lit = run.lit;
      if (gateRef.current && run.taken !== shown.taken) {
        shown.taken = run.taken;
        gateRef.current.textContent = `Gate ${Math.min(total, run.taken + 1)} of ${total}`;
      }
      // In tenths; stopped, it is the whole time, as on the card to come.
      const clock = Math.floor(run.time * 10 + 1e-6);
      const digits = clockRef.current?.firstChild;
      if (digits && (clock !== shown.clock || (run.finish !== null) !== shown.stopped)) {
        shown.clock = clock;
        shown.stopped = run.finish !== null;
        digits.nodeValue = run.finish ? raceTime(run.finish.result.timeMs) : clockText(clock);
      }
      const mark = markRef.current;
      if (mark) {
        const on = running && run.distance >= 0;
        if (on !== shown.on) mark.dataset.on = String((shown.on = on));
        if (on) {
          keepClear(run);
          const low = run.markY < 0;
          // In tenths of a percent of the view.
          const x = Math.round(500 + run.markX * 500);
          const y = Math.round(500 - run.markY * 500);
          const turn = Math.round(run.markTurn);
          const away = Math.round(run.distance / 10) * 10;
          if (run.markEdge !== shown.edge) mark.dataset.edge = String((shown.edge = run.markEdge));
          if (low !== shown.low) mark.dataset.low = String((shown.low = low));
          if (x !== shown.x) mark.style.left = `${(shown.x = x) / 10}%`;
          if (y !== shown.y) mark.style.top = `${(shown.y = y) / 10}%`;
          if (turn !== shown.turn) mark.style.setProperty("--turn", `${(shown.turn = turn)}deg`);
          if (awayRef.current && away !== shown.away) awayRef.current.textContent = `${(shown.away = away)} m`;
        }
      }
      if (running && run.finish && run.since >= SAVOUR) onFinish(run.finish);
    };
    tick();
    return () => cancelAnimationFrame(handle);
  }, [flight, course, running, onFinish]);

  return (
    <>
      <div className={`${hud.run} ${styles.pill}`} data-sim-course-hud data-sim-over-view>
        <span className={styles.pillName}>{course.name}</span>
        <span ref={gateRef} className={styles.gate} data-sim-course-gate />
        <span ref={clockRef} className={`${hud.runClock} ${styles.clock}`} data-sim-course-clock>
          0:00.0
        </span>
        {rival && (
          <span className={styles.rival} data-sim-rival>
            Racing <RivalName rival={rival} />
          </span>
        )}
      </div>
      <p className={styles.flashes} data-racing={rival ? "" : undefined} data-sim-course-flash aria-live="polite">
        {flash && (
          <span key={flash.key} className={styles.flash} data-tone={flash.tone}>
            {flash.text}
          </span>
        )}
      </p>
      <div ref={markRef} className={`${hud.runMark} ${styles.mark}`} data-sim-course-mark aria-hidden="true">
        <span className={hud.runMarkShape} />
        <span ref={awayRef} className={hud.runMarkAway} />
      </div>
    </>
  );
}

/** Once on a visit, some way into a free flight: that there are courses, and where. */
let hinted = false;
export function CoursesHint({ count, usingPad }: { count: number; usingPad: boolean }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (hinted || count === 0) return;
    const up = window.setTimeout(() => {
      hinted = true;
      setShown(true);
    }, HINT_AFTER);
    const down = window.setTimeout(() => setShown(false), HINT_AFTER + HINT_TIME);
    return () => {
      window.clearTimeout(up);
      window.clearTimeout(down);
    };
  }, [count]);
  if (!shown) return null;
  return (
    <p className={styles.hint} data-sim-courses-hint role="status">
      There are {count} timed courses to fly here:{" "}
      {usingPad ? (
        <>
          press <kbd className={hud.key}>Start</kbd> and pick one
        </>
      ) : (
        <>
          <span className={hud.pointerOnly}>
            press <kbd className={hud.key}>Esc</kbd> and pick one
          </span>
          <span className={`${hud.touchOnly} ${styles.inline}`}>tap Pause and pick one</span>
        </>
      )}
    </p>
  );
}

/** The card at the end of a course: the time, the medal, how it stands against the best, and where to go from here. */
export function CourseEnd({
  flight,
  course,
  end,
  posting,
  onPick,
  onLeave,
}: {
  flight: FlightSession;
  course: Course;
  end: CourseFinish;
  /** The run on its way to the leaderboard, if it was a best. */
  posting: Promise<Posted> | null;
  onPick: (id: string) => void;
  onLeave: () => void;
}) {
  // The card itself takes the keys, not its first button: a Space still held from flying would press that.
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => cardRef.current?.focus({ preventScroll: true }), []);
  const { medal, record, gapMs, result, setbacks } = end;
  // As the race ended: what is chosen on the card is for the next one.
  const [{ rival, rivalGapMs, lit }] = useState(() => flight.courseReadout() ?? { rival: null, rivalGapMs: null, lit: 0 });
  const times = medalTimes(course, vehicles[result.vehicle].boostSpeed);
  const next = flight.courses[(flight.courses.indexOf(course) + 1) % flight.courses.length];
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className={`${hud.card} ${styles.end}`}
      data-sim-ui
      data-sim-course-end
      role="dialog"
      aria-labelledby="fly-course-end-title"
      aria-describedby="fly-course-end-how"
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.repeat && event.target === event.currentTarget) onPick(course.id);
      }}
    >
      <h1 id="fly-course-end-title" className={hud.title}>
        {course.name}
      </h1>
      <div id="fly-course-end-how">
        <p className={styles.result}>
          <span className={styles.time} data-sim-course-time>
            {raceTime(result.timeMs)}
          </span>
          <span className={styles.won} data-medal={medal ?? undefined} data-sim-course-medal>
            {medal ? (
              <>
                <MedalDot medal={medal} /> {MEDALS[medal]} medal
              </>
            ) : (
              "No medal this time"
            )}
          </span>
        </p>
        <p className={styles.against} data-tone={record ? "ahead" : "behind"} data-sim-course-against>
          {gapMs === null
            ? `Your first time here in the ${vehicles[result.vehicle].name.toLowerCase()}, so your best.`
            : record
              ? `A new best, by ${(-gapMs / 1000).toFixed(2)} s.`
              : gapMs === 0
                ? "Level with your best."
                : `${(gapMs / 1000).toFixed(2)} s behind your best of ${raceTime(result.timeMs - gapMs)}.`}
          {/* Against the best, the line above has said it. */}
          {rival && rival.name !== null && rivalGapMs !== null && (
            <span className={styles.rivalEnd} data-tone={rivalGapMs <= 0 ? "ahead" : "behind"} data-sim-course-rival>
              {rivalGapMs === 0 ? "Level" : `${(Math.abs(rivalGapMs) / 1000).toFixed(2)} s ${rivalGapMs < 0 ? "ahead of" : "behind"}`}
              {rivalGapMs === 0 && " with"} <RivalName rival={rival} />, whose ghost you raced.
            </span>
          )}
          {setbacks > 0 && (
            <span className={styles.penalty} data-sim-course-penalty>
              {setbacks * COURSE.penalty} s of it {setbacks === 1 ? "for a crash" : `for ${setbacks} crashes`}.
            </span>
          )}
          {lit > 0 && (
            <span className={styles.penalty} data-sim-course-lit>
              {lit * BATTLE.light.cost} s of it for being caught in the light{lit > 1 && ` ${lit} times`}.
            </span>
          )}
        </p>
      </div>
      <ul className={styles.medals} aria-label="Medal times">
        {(Object.keys(MEDALS) as Medal[]).map((each) => (
          <li key={each} data-won={each === medal ? "" : undefined}>
            <MedalDot medal={each} /> {MEDALS[each]} <span className={styles.medalTime}>{raceTime(times[each])}</span>
          </li>
        ))}
      </ul>
      <div className={hud.actions}>
        <button type="button" className={`${hud.button} ${hud.primary}`} data-sim-course-retry onClick={() => onPick(course.id)}>
          Retry
        </button>
        {next !== course && (
          <button type="button" className={hud.button} data-sim-course-next onClick={() => onPick(next.id)}>
            Next course
          </button>
        )}
        <button type="button" className={hud.button} data-sim-free-flight onClick={onLeave}>
          Free flight
        </button>
      </div>
      <RaceAgainst flight={flight} />
      {posting && <RunStanding posting={posting} />}
    </section>
  );
}
