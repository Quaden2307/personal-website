"use client";

import { useEffect, useRef, useState } from "react";
import { keep, kept } from "@/sim/core/kept";
import { LessonRun, type Lesson, type LessonStep } from "@/sim/flight/school";
import type { CourseFinish } from "@/sim/flight/course";
import type { FlightSession } from "@/sim/flight/session";
import { LEVELS } from "@/sim/worlds/levels";
import { SCHOOL } from "@/sim/worlds/zhangjiajie/school";
import { SAVOUR } from "./Courses";
import { addressOf } from "./Levels";
import hud from "./FlightHud.module.css";
import courses from "./Courses.module.css";
import styles from "./School.module.css";

/** The level the lessons are flown in. */
const HOME = LEVELS[0];
const DONE = "fly:school";
/** How long the flight goes on after a lesson flown with an exercise left out, so that it can be read, before it begins again (s). */
const AGAIN_AFTER = 3;

/** The lessons flown to their end, by their courses' ids. */
export function lessonsDone(): ReadonlySet<string> {
  let held: unknown = null;
  try {
    held = JSON.parse(kept(DONE) ?? "[]");
  } catch {
    // Not what was put there: as if there were nothing.
  }
  const ids = new Set(Array.isArray(held) ? held : []);
  return new Set(SCHOOL.map(({ course }) => course.id).filter((id) => ids.has(id)));
}

function markDone(lesson: Lesson): void {
  keep(DONE, JSON.stringify([...lessonsDone(), lesson.course.id]));
}

/** The lessons on a card, those flown marked. Picking one starts it. `current` is the world that is open, and `onLeave` as LevelList's. */
export function SchoolList({ current, flying, onPick, onLeave }: { current: string; flying: string | undefined; onPick: (lesson: Lesson) => void; onLeave?: () => boolean }) {
  const done = lessonsDone();
  return (
    <section className={styles.school} data-sim-school aria-labelledby="fly-school-title">
      <h2 id="fly-school-title" className={courses.heading}>
        Flight school <span className={hud.badgesCount}>{done.size > 0 ? `${done.size} of ${SCHOOL.length} lessons flown` : "short lessons, half a minute each"}</span>
      </h2>
      {current === HOME.id ? (
        <ol className={styles.lessons}>
          {SCHOOL.map((lesson) => (
            <li key={lesson.course.id}>
              <button
                type="button"
                className={`${hud.button} ${styles.lesson}`}
                data-sim-lesson={lesson.course.id}
                data-current={flying === lesson.course.id ? "" : undefined}
                onClick={() => onPick(lesson)}
              >
                <span className={styles.name}>
                  {lesson.name}
                  {done.has(lesson.course.id) && <span className={styles.done}> Flown</span>}
                </span>
                <span className={styles.teaches}>{lesson.teaches}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <a className={hud.link} href={addressOf(HOME)} onClick={(event) => onLeave && !onLeave() && event.preventDefault()}>
          Fly them in {HOME.name}
        </a>
      )}
    </section>
  );
}

/** A step's words for what is in the pilot's hands, with its keys drawn as keys. */
function Says({ says, device, inverted }: { says: LessonStep["says"]; device: "keys" | "touch" | "pad"; inverted: boolean }) {
  const text = typeof says === "string" ? says : says[device];
  const up = device === "keys" ? (inverted ? "[S]" : "[W]") : inverted ? "down" : "up";
  return text
    .replace("{up}", up)
    .split(/\[(\w+)\]/)
    .map((part, i) => (i % 2 ? <kbd key={i} className={hud.key}>{part}</kbd> : part));
}

/**
 * What a lesson says while it is flown: one step at a time, which goes on as the pilot does what it asks (LessonRun).
 * Give it a key of its own for each lesson. Its course may begin again meanwhile, and does by itself when an exercise was left out.
 */
export function SchoolHud({ flight, lesson, running, usingPad, inverted, onDone, onLeave }: { flight: FlightSession; lesson: Lesson; running: boolean; usingPad: boolean; inverted: boolean; onDone: (finish: CourseFinish) => void; onLeave: () => void }) {
  const [run] = useState(() => new LessonRun(lesson));
  const [{ step, again }, setShown] = useState({ step: 0, again: false });
  useEffect(() => {
    if (!running) return;
    let handle = 0;
    let marked = false;
    const tick = () => {
      handle = requestAnimationFrame(tick);
      const course = flight.courseReadout();
      if (!course) return;
      if (run.see(flight.profile.id, flight.flying, course)) setShown({ step: run.step, again: run.again });
      if (!course.finish) return;
      if (!run.complete) {
        if (run.again && course.since >= AGAIN_AFTER) flight.reset();
        return;
      }
      if (!marked) markDone(lesson);
      marked = true;
      if (course.since >= SAVOUR) onDone(course.finish);
    };
    tick();
    return () => cancelAnimationFrame(handle);
  }, [flight, lesson, run, running, onDone]);
  // With all of them done the last stays up until the card.
  const at = Math.min(step, lesson.steps.length - 1);
  const says = again ? "Something was left out. Once more from the start: it comes up again on the way." : lesson.steps[at].says;
  return (
    <div className={styles.say} data-sim-lesson-hud data-sim-ui data-sim-over-view>
      <p className={styles.words} data-sim-lesson-step={step} aria-live="polite">
        {usingPad ? (
          <span>
            <Says says={says} device="pad" inverted={inverted} />
          </span>
        ) : (
          <>
            <span className={hud.pointerOnly}>
              <Says says={says} device="keys" inverted={inverted} />
            </span>
            <span className={hud.touchOnly}>
              <Says says={says} device="touch" inverted={inverted} />
            </span>
          </>
        )}
      </p>
      <button type="button" className={`${hud.link} ${styles.leave}`} data-sim-lesson-leave onClick={onLeave}>
        Leave the lesson
      </button>
    </div>
  );
}

/** The card at the end of a lesson: that it is done, and the next. */
export function LessonEnd({ lesson, onPick, onLeave }: { lesson: Lesson; onPick: (lesson: Lesson) => void; onLeave: () => void }) {
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => cardRef.current?.focus({ preventScroll: true }), []);
  const done = lessonsDone();
  // The one after it that is still to be flown, or else any that is.
  const at = SCHOOL.indexOf(lesson);
  const next = [...SCHOOL.slice(at + 1), ...SCHOOL.slice(0, at)].find(({ course }) => !done.has(course.id));
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className={`${hud.card} ${courses.end}`}
      data-sim-ui
      data-sim-course-end
      data-sim-lesson-end
      role="dialog"
      aria-labelledby="fly-lesson-end-title"
      aria-describedby="fly-lesson-end-how"
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.repeat && event.target === event.currentTarget) (next ? () => onPick(next) : onLeave)();
      }}
    >
      <h1 id="fly-lesson-end-title" className={hud.title}>
        {lesson.name}: lesson flown
      </h1>
      <p id="fly-lesson-end-how" className={hud.lead}>
        {next ? `${done.size} of ${SCHOOL.length} lessons flown. Next is ${next.name}: ${next.teaches.toLowerCase()}.` : "That was all of flight school. The courses are yours to race: pause and pick one."}
      </p>
      <div className={hud.actions}>
        {next && (
          <button type="button" className={`${hud.button} ${hud.primary}`} data-sim-lesson-next onClick={() => onPick(next)}>
            Next lesson
          </button>
        )}
        <button type="button" className={next ? hud.button : `${hud.button} ${hud.primary}`} data-sim-free-flight onClick={onLeave}>
          Free flight
        </button>
        <button type="button" className={hud.button} data-sim-course-retry onClick={() => onPick(lesson)}>
          Fly it again
        </button>
      </div>
    </section>
  );
}
