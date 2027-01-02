"use client";

import { useEffect, useRef, useState } from "react";
import { CLOSE_CALL, type ScoreResult } from "@/sim/flight/closeCall";
import { vehicles } from "@/sim/flight/profile";
import type { FlightSession } from "@/sim/flight/session";
// The page's own styles first, so that where these add to them on one element, these win.
import { BoardButton, BoardRows, CourseBoard, pointsText } from "./Leaderboard";
import { SAVOUR } from "./Courses";
import type { Posted } from "./leaderboardClient";
import hud from "./FlightHud.module.css";
import courses from "./Courses.module.css";
import daily from "./Daily.module.css";
import styles from "./CloseCall.module.css";

/** The level's score run on a card: what it is, the best in the vehicle that is flown, and the way to its board, which takes its place. */
export function CloseCallCard({ flight, onPick }: { flight: FlightSession; onPick: () => void }) {
  const [board, setBoard] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const closed = useRef(false);
  // The board put away, its button has the keys again.
  useEffect(() => {
    if (!board && closed.current) sectionRef.current?.querySelector<HTMLElement>("[data-sim-board-open]")?.focus({ preventScroll: true });
    closed.current = board;
  }, [board]);
  const run = flight.closeCall;
  if (!run) return null;
  const { vehicle } = flight.options;
  const best = flight.bestScore;
  return (
    <section ref={sectionRef} className={courses.courses} data-sim-close-call aria-labelledby="fly-close-call-title">
      <h2 id="fly-close-call-title" className={courses.heading}>
        {run.name} <span className={hud.badgesCount}>{board ? "leaderboard" : `${CLOSE_CALL.time} seconds, close to the rock`}</span>
      </h2>
      {board ? (
        <CourseBoard courses={flight.contests} course={run} vehicle={vehicle} onClose={() => setBoard(false)} />
      ) : (
        <>
          <div className={daily.row}>
            <p className={daily.what}>
              <span className={daily.name} data-sim-close-call-best>
                {best > 0 ? `Your best: ${pointsText(best)}` : "Not flown yet"}
              </span>
              <span className={daily.about}>
                Nearer and faster scores more, and staying near multiplies it, up to ×{CLOSE_CALL.most}. The same ground counts once a run. The {run.features.length} arches, gaps and caves here give a bonus.
              </span>
            </p>
            <button type="button" className={`${hud.button} ${daily.go}`} data-sim-close-call-fly onClick={onPick}>
              Fly it
            </button>
          </div>
          <BoardButton key={vehicle} courses={flight.contests} course={run} vehicle={vehicle} onOpen={() => setBoard(true)} />
        </>
      )}
    </section>
  );
}

/** The word under the points while the ground was flown before. */
const FLOWN = "flown already";

/** What shows while the score run is flown: the points, or a word that this ground was flown before, the multiplier with how far it is to the next, the time left, and a word for a bonus and for a multiplier lost. */
export function ScoreHud({ flight, running, onFinish }: { flight: FlightSession; running: boolean; onFinish: (result: ScoreResult) => void }) {
  const [flash, setFlash] = useState<{ key: number; text: string; tone: "boost" | "missed" } | null>(null);
  const flashes = useRef(0);
  const pillRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const groundRef = useRef<HTMLSpanElement>(null);
  const timesRef = useRef<HTMLSpanElement>(null);
  const growthRef = useRef<HTMLSpanElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);

  // As CourseHud: written straight to the page, and only what is new.
  useEffect(() => {
    const first = flight.scoreReadout();
    let features = first?.features ?? 0;
    let losses = first?.losses ?? 0;
    let lit = first?.lit ?? 0;
    const shown = { score: -1, times: -1, growth: -1, left: -1, near: null as boolean | null, flown: false };
    let over: number | null = null;
    let handle = 0;
    const tick = () => {
      if (running) handle = requestAnimationFrame(tick);
      const run = flight.scoreReadout();
      if (!run) return;
      if (run.features > features && run.through) setFlash({ key: ++flashes.current, text: `${run.through.name} +${run.through.points}`, tone: "boost" });
      else if (run.losses > losses) setFlash({ key: ++flashes.current, text: run.lit > lit ? "Caught in the light: multiplier lost" : "Multiplier lost", tone: "missed" });
      features = run.features;
      losses = run.losses;
      lit = run.lit;
      // In tenths of the way.
      const growth = Math.round(run.growth * 40);
      const left = Math.ceil(run.left - 1e-6);
      if (scoreRef.current && run.score !== shown.score) scoreRef.current.textContent = pointsText((shown.score = run.score));
      if (timesRef.current && run.multiplier !== shown.times) timesRef.current.textContent = `×${(shown.times = run.multiplier)}`;
      if (growthRef.current && growth !== shown.growth) growthRef.current.style.transform = `scaleX(${(shown.growth = growth) / 40})`;
      if (pillRef.current && run.near !== shown.near) pillRef.current.dataset.near = String((shown.near = run.near));
      if (groundRef.current && run.flown !== shown.flown) {
        groundRef.current.textContent = (shown.flown = run.flown) ? FLOWN : "points";
        groundRef.current.dataset.flown = String(run.flown);
      }
      if (clockRef.current && left !== shown.left) {
        shown.left = left;
        clockRef.current.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
        clockRef.current.dataset.low = String(left <= 10);
      }
      if (running && run.result) {
        over ??= performance.now();
        if (performance.now() - over >= SAVOUR * 1000) onFinish(run.result);
      }
    };
    tick();
    return () => cancelAnimationFrame(handle);
  }, [flight, running, onFinish]);

  return (
    <>
      <div ref={pillRef} className={`${hud.run} ${courses.pill} ${styles.pill}`} data-sim-score-hud data-sim-over-view>
        <span className={styles.points}>
          <span className={hud.visuallyHidden}>Score </span>
          <span ref={scoreRef} data-sim-score>
            0
          </span>
          <span ref={groundRef} className={styles.ground} data-sim-score-ground>
            points
          </span>
        </span>
        <span className={styles.times}>
          <span className={hud.visuallyHidden}>Multiplier </span>
          <span ref={timesRef} data-sim-score-times>
            ×1
          </span>
          <span className={styles.track} aria-hidden="true">
            <span ref={growthRef} className={styles.growth} />
          </span>
        </span>
        <span className={styles.clock}>
          <span className={hud.visuallyHidden}>Time left </span>
          <span ref={clockRef} data-sim-score-left />
        </span>
      </div>
      <p className={courses.flashes} data-sim-score-flash aria-live="polite">
        {flash && (
          <span key={flash.key} className={courses.flash} data-tone={flash.tone}>
            {flash.text}
          </span>
        )}
      </p>
    </>
  );
}

/** The card at the end of a score run: the points, how they stand against the best, and the level's board. */
export function ScoreEnd({ flight, result, posting, onPick, onLeave }: { flight: FlightSession; result: ScoreResult; posting: Promise<Posted> | null; onPick: () => void; onLeave: () => void }) {
  // The card itself takes the keys, not its first button: a Space still held from flying would press that.
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => cardRef.current?.focus({ preventScroll: true }), []);
  // The board is asked for once the run has got there, or has not.
  const [posted, setPosted] = useState<Posted | null>(null);
  useEffect(() => {
    let here = true;
    void posting?.then((come) => here && setPosted(come));
    return () => {
      here = false;
    };
  }, [posting]);
  const run = flight.closeCall;
  const { score, before, record, features, multiplier, vehicle } = result;
  if (!run) return null;
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className={`${hud.card} ${courses.end}`}
      data-sim-ui
      data-sim-course-end
      data-sim-score-end
      role="dialog"
      aria-labelledby="fly-score-end-title"
      aria-describedby="fly-score-end-how"
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.repeat && event.target === event.currentTarget) onPick();
      }}
    >
      <h1 id="fly-score-end-title" className={hud.title}>
        {run.name}
      </h1>
      <div id="fly-score-end-how">
        <p className={courses.result}>
          <span className={courses.time} data-sim-score-result>
            {pointsText(score)}
          </span>
          <span className={courses.won}>points</span>
        </p>
        <p className={courses.against} data-tone={record ? "ahead" : "behind"}>
          {score === 0
            ? "Nothing yet: the points come from flying within reach of the rock."
            : before === 0
              ? `Your first score here in the ${vehicles[vehicle].name.toLowerCase()}, so your best.`
              : record
                ? `A new best, by ${pointsText(score - before)}.`
                : score === before
                  ? "Level with your best."
                  : `${pointsText(before - score)} short of your best of ${pointsText(before)}.`}
          <span className={courses.penalty} data-sim-score-how>
            {features} of {run.features.length} bonuses, multiplier up to ×{multiplier}.
          </span>
        </p>
      </div>
      <div className={hud.actions}>
        <button type="button" className={`${hud.button} ${hud.primary}`} data-sim-course-retry onClick={onPick}>
          Retry
        </button>
        <button type="button" className={hud.button} data-sim-free-flight onClick={onLeave}>
          Free flight
        </button>
      </div>
      <h2 className={`${courses.heading} ${daily.board}`}>
        Leaderboard <span className={hud.badgesCount}>{vehicles[vehicle].name.toLowerCase()}</span>
      </h2>
      {posted === "later" && <p className={hud.fieldLabel}>The leaderboard is out of reach. Your score goes up when it is back.</p>}
      {posting === null || posted !== null ? <BoardRows courses={flight.contests} course={run} vehicle={vehicle} /> : <p className={hud.fieldLabel}>Putting your score on it{"\u2026"}</p>}
    </section>
  );
}
