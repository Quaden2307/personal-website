"use client";

import { useEffect, useRef, useState } from "react";
import { keep, kept } from "@/sim/core/kept";
import type { Course } from "@/sim/core/types";
import { COURSE, type CourseFinish } from "@/sim/flight/course";
import { vehicles } from "@/sim/flight/profile";
import { dailyAt, openDailies, type Daily } from "@/sim/worlds/daily";
import { BoardRows, raceTime } from "./Leaderboard";
import { addressOf } from "./Levels";
import { serverTime, syncClock, type Posted } from "./leaderboardClient";
import hud from "./FlightHud.module.css";
import courses from "./Courses.module.css";
import styles from "./Daily.module.css";

/** How often the time left is looked at again (ms). */
const LOOK_EVERY = 10_000;
const FLOWN = "fly:dailies";

/** How many days' challenges have been flown to their end, and the last of those days. */
export function dailiesFlown(): { count: number; last: string } {
  try {
    const { count, last } = (JSON.parse(kept(FLOWN) ?? "null") ?? {}) as { count?: unknown; last?: unknown };
    if (Number.isInteger(count) && (count as number) > 0 && typeof last === "string") return { count: count as number, last };
  } catch {
    // Not what was put there: as if there were nothing.
  }
  return { count: 0, last: "" };
}

/** Counts a day's challenge flown, once however often it is. */
export function countDaily(course: Course): void {
  const day = course.id.split("/")[1];
  const { count, last } = dailiesFlown();
  if (day <= last) return;
  keep(FLOWN, JSON.stringify({ count: count + 1, last: day }));
}

/** The day's challenge, looked at again as time goes by. It is not `sure` until the server has been asked for the time: this computer's may be wrong. */
export function useDaily(): { daily: Daily; now: number; sure: boolean } {
  const [{ now, sure }, setNow] = useState(() => ({ now: serverTime(), sure: false }));
  useEffect(() => {
    let here = true;
    // Out of reach, this computer's has to do.
    void syncClock().then(() => here && setNow({ now: serverTime(), sure: true }));
    const timer = window.setInterval(() => setNow((was) => ({ ...was, now: serverTime() })), LOOK_EVERY);
    return () => {
      here = false;
      window.clearInterval(timer);
    };
  }, []);
  return { daily: dailyAt(now), now, sure };
}

function leftText(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  // Kept on one line.
  return (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`).replaceAll(" ", "\u00a0");
}

/** The day's challenge on a card, with how long it has left. `current` is the world that is open: one in another level is a link there. `onLeave` is LevelList's. */
export function DailyCard({ current, onPick, onLeave }: { current: string; onPick: (course: Course) => void; onLeave?: () => boolean }) {
  const { daily, now, sure } = useDaily();
  const { course, level, twist } = daily;
  const by = vehicles[course.vehicle].name.toLowerCase();
  return (
    <section className={styles.daily} data-sim-daily={course.id} aria-labelledby="fly-daily-title">
      <h2 id="fly-daily-title" className={courses.heading}>
        Today{"\u2019"}s challenge <span className={hud.badgesCount}>new challenge in {leftText(daily.ends - now)}</span>
      </h2>
      <div className={styles.row}>
        <p className={styles.what}>
          <span className={styles.name}>{course.name}</span>
          <span className={styles.about}>
            {twist.description} {course.vehicle !== twist.id && `Flown in the ${by}. `}In {level.name}, one board for the day.
          </span>
        </p>
        {!sure ? (
          <button type="button" className={`${hud.button} ${styles.go}`} disabled>
            Fly it
          </button>
        ) : level.id === current ? (
          <button type="button" className={`${hud.button} ${styles.go}`} data-sim-daily-fly onClick={() => onPick(course)}>
            Fly it
          </button>
        ) : (
          <a className={`${hud.button} ${styles.go}`} data-sim-daily-go href={addressOf(level)} onClick={(event) => onLeave && !onLeave() && event.preventDefault()}>
            Go there
          </a>
        )}
      </div>
    </section>
  );
}

/** The card at the end of a day's challenge: the time, and the day's board. */
export function DailyEnd({ course, end, posting, onPick, onLeave }: { course: Course; end: CourseFinish; posting: Promise<Posted> | null; onPick: (course: Course) => void; onLeave: () => void }) {
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => cardRef.current?.focus({ preventScroll: true }), []);
  const { daily, now } = useDaily();
  // The board is asked for once the run has got there, or has not.
  const [posted, setPosted] = useState<Posted | null>(null);
  const settled = posting === null || posted !== null;
  useEffect(() => {
    let here = true;
    void posting?.then((result) => here && setPosted(result));
    return () => {
      here = false;
    };
  }, [posting]);
  const [asked] = useState(() => [course]);
  const today = daily.course.id === course.id;
  const open = openDailies(now).some((each) => each.course.id === course.id);
  const { result, setbacks, gapMs, record } = end;
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className={`${hud.card} ${courses.end}`}
      data-sim-ui
      data-sim-course-end
      data-sim-daily-end
      role="dialog"
      aria-labelledby="fly-daily-end-title"
      aria-describedby="fly-daily-end-how"
      onKeyDown={(event) => {
        if (today && event.key === "Enter" && !event.repeat && event.target === event.currentTarget) onPick(course);
      }}
    >
      <h1 id="fly-daily-end-title" className={hud.title}>
        {course.name}
      </h1>
      <div id="fly-daily-end-how">
        <p className={courses.result}>
          <span className={courses.time} data-sim-course-time>
            {raceTime(result.timeMs)}
          </span>
        </p>
        <p className={courses.against} data-tone={record ? "ahead" : "behind"}>
          {gapMs !== null && (record ? `${(-gapMs / 1000).toFixed(2)} s faster than before.` : `${(gapMs / 1000).toFixed(2)} s behind your best of this visit.`)}
          {setbacks > 0 && (
            <span className={courses.penalty}>
              {setbacks * COURSE.penalty} s of it {setbacks === 1 ? "for a crash" : `for ${setbacks} crashes`}.
            </span>
          )}
        </p>
      </div>
      <div className={hud.actions}>
        {today && (
          <button type="button" className={`${hud.button} ${hud.primary}`} data-sim-course-retry onClick={() => onPick(course)}>
            Retry
          </button>
        )}
        <button type="button" className={today ? hud.button : `${hud.button} ${hud.primary}`} data-sim-free-flight onClick={onLeave}>
          Free flight
        </button>
      </div>
      <h2 className={`${courses.heading} ${styles.board}`}>
        {today ? "Today\u2019s board" : "That day\u2019s board"} <span className={hud.badgesCount}>{today ? `new challenge in ${leftText(daily.ends - now)}` : "a new challenge is up"}</span>
      </h2>
      {open && posted === "later" && <p className={hud.fieldLabel}>The leaderboard is out of reach. Your time goes up if it is back while the day lasts.</p>}
      {!open ? <p className={hud.fieldLabel}>It has closed for good.</p> : settled ? <BoardRows courses={asked} course={course} vehicle={result.vehicle} /> : <p className={hud.fieldLabel}>Putting your time on it{"\u2026"}</p>}
    </section>
  );
}
