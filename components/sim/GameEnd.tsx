"use client";

import { useEffect, useRef, useState } from "react";
import { keep, kept } from "@/sim/core/kept";
import { loadScore, scoreKey } from "@/sim/flight/closeCall";
import { vehicles } from "@/sim/flight/profile";
import { LEVELS, medalsOf, relicsOf } from "@/sim/worlds/levels";
import { SCHOOL } from "@/sim/worlds/zhangjiajie/school";
import { lessonsDone } from "./School";
import hud from "./FlightHud.module.css";
import courses from "./Courses.module.css";
import styles from "./GameEnd.module.css";

const sum = (counts: readonly number[]) => counts.reduce((all, each) => all + each, 0);

const SEEN = "fly:game-end";
/** Whether this pilot has been shown the card. Kept apart from the badge, which is won as the last ring is taken: whoever begins again before the card is up has it after the next finish. */
export const endSeen = () => kept(SEEN) !== null;

/** The pilot's totals over every level, all of it worked out from what is kept. */
function totals() {
  const medals = LEVELS.map((level) => medalsOf(level, kept));
  const relics = LEVELS.map((level) => relicsOf(level, kept));
  const scores = LEVELS.flatMap(({ name, closeCall }) => Object.keys(vehicles).map((vehicle) => ({ name, score: loadScore(kept(scoreKey(closeCall, vehicle))) })));
  return {
    medals: [sum(medals.map(({ held }) => held)), sum(medals.map(({ offered }) => offered))],
    relics: [sum(relics.map(({ found }) => found)), sum(relics.map(({ hidden }) => hidden))],
    lessons: [lessonsDone().size, SCHOOL.length],
    best: scores.reduce((top, each) => (each.score > top.score ? each : top)),
  } as const;
}

/** The card for the first time the last course is finished: that the game is complete, what the pilot has done in it, and the ways on. */
export function GameEnd({ onFly, onRun }: { onFly: () => void; /** To the card of the run just flown. */ onRun: () => void }) {
  // The card itself takes the keys, not its first button: a Space still held from flying would press that.
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
    keep(SEEN, "1");
  }, []);
  const [{ medals, relics, lessons, best }] = useState(totals);
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className={`${hud.card} ${courses.end}`}
      data-sim-ui
      data-sim-game-end
      role="dialog"
      aria-labelledby="fly-game-end-title"
      aria-describedby="fly-game-end-lead"
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.repeat && event.target === event.currentTarget) onFly();
      }}
    >
      <h1 id="fly-game-end-title" className={`${hud.title} ${styles.title}`}>
        Game complete
      </h1>
      <p id="fly-game-end-lead" className={hud.lead}>
        You flew The Flagship to its last ring. There is no harder course.
      </p>
      <dl className={styles.totals}>
        {(
          [
            ["Medals", medals],
            ["Relics", relics],
            ["Lessons", lessons],
          ] as const
        ).map(([name, [done, all]]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd data-sim-game-total={name.toLowerCase()}>
              {done} <span className={styles.of}>of {all}</span>
            </dd>
          </div>
        ))}
        <div>
          <dt>Best Close Call</dt>
          <dd data-sim-game-total="score">
            {best.score > 0 ? (
              <>
                {best.score.toLocaleString("en-US")} <span className={styles.of}>in {best.name}</span>
              </>
            ) : (
              <span className={styles.of}>Not flown yet</span>
            )}
          </dd>
        </div>
      </dl>
      <div className={hud.actions}>
        <button type="button" className={`${hud.button} ${hud.primary}`} data-sim-game-fly onClick={onFly}>
          Fly on
        </button>
        <button type="button" className={hud.button} data-sim-game-run onClick={onRun}>
          See your time
        </button>
      </div>
    </section>
  );
}
