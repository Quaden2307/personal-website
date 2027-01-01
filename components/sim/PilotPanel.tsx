"use client";

import { useSyncExternalStore } from "react";
import { kept, keptCount, onKept } from "@/sim/core/kept";
import type { Medal } from "@/sim/flight/course";
import { vehicles } from "@/sim/flight/profile";
import { isDaily, openDailies } from "@/sim/worlds/daily";
import { LEVELS, metalsOf, relicsOf } from "@/sim/worlds/levels";
import { SCHOOL } from "@/sim/worlds/zhangjiajie/school";
import { MedalDot } from "./Courses";
import { dailiesFlown, useDaily } from "./Daily";
import { bestPlace, isScoreRun, type Contest } from "./leaderboardClient";
import { lessonsDone } from "./School";
import hud from "./FlightHud.module.css";
import styles from "./PilotPanel.module.css";

const METALS = ["gold", "silver", "bronze"] as const satisfies readonly Medal[];
const ALL = LEVELS.flatMap(({ courses, closeCall }) => [...courses, closeCall]);
/** A score run has one name in every level: its board is told apart by the level's. */
const boardName = (contest: Contest) => (isScoreRun(contest) ? `${contest.name} in ${LEVELS.find(({ closeCall }) => closeCall === contest)?.name}` : contest.name);

/** How many of each metal there are among some medals. */
const counted = (medals: readonly (Medal | null)[]) => METALS.map((metal) => ({ metal, count: medals.filter((each) => each === metal).length }));

/** True for a pilot who has not won a medal yet, to whom flight school is offered first. */
export const noMedals = () => LEVELS.every((level) => metalsOf(level, kept).every((medal) => medal === null));

/** What the pilot has done so far, all of it worked out from what is kept (sim/core/kept.ts), and again when that changes: one line, opened to the whole. */
export function PilotPanel({ name }: { name: string | undefined }) {
  useSyncExternalStore(onKept, keptCount, keptCount);
  const { now } = useDaily();
  const levels = LEVELS.map((level) => ({ level, medals: metalsOf(level, kept) }));
  const all = levels.flatMap(({ medals }) => medals);
  const held = all.filter(Boolean).length;
  const lessons = lessonsDone().size;
  const place = bestPlace([...ALL, ...openDailies(now).map(({ course }) => course)]);
  const dailies = dailiesFlown().count;
  return (
    <details className={`${hud.badges} ${styles.panel}`} data-sim-pilot-panel>
      <summary className={hud.badgesSummary}>
        Pilot <span className={hud.badgesCount}>{`${held} of ${all.length} medals`}</span>
      </summary>
      <div className={styles.inside}>
        <p className={styles.who}>
          {name && (
            <bdi className={styles.name} translate="no">
              {name}
            </bdi>
          )}
          {counted(all).map(({ metal, count }) => (
            <span key={metal} className={styles.metal}>
              <MedalDot medal={metal} /> {count} {metal}
            </span>
          ))}
        </p>
        <ul className={styles.levels}>
          {levels.map(({ level, medals }) => (
            <li key={level.id} data-sim-pilot-level={level.id}>
              <span>{level.name}</span>
              <span className={styles.bar} aria-hidden="true">
                {counted(medals).map(({ metal, count }) => (
                  <span key={metal} data-medal={metal} style={{ inlineSize: `${(count / medals.length) * 100}%` }} />
                ))}
              </span>
              <span className={styles.count}>
                {medals.filter(Boolean).length} of {medals.length}
              </span>
            </li>
          ))}
        </ul>
        <dl className={styles.facts}>
          <dt>Relics</dt>
          <dd>
            <ul className={styles.relics}>
              {LEVELS.map((level) => {
                const { found, hidden } = relicsOf(level, kept);
                return (
                  <li key={level.id} data-sim-pilot-relics={level.id}>
                    {found} of {hidden} {level.relics.plural}
                  </li>
                );
              })}
            </ul>
          </dd>
          <dt>Flight school</dt>
          <dd data-sim-pilot-school>{lessons === SCHOOL.length ? "Finished" : `${lessons} of ${SCHOOL.length} lessons`}</dd>
          <dt>Best place</dt>
          <dd data-sim-pilot-place>{place ? `#${place.rank} on ${isDaily(place.course.id) ? `the day\u2019s challenge, ${place.course.name}` : `${boardName(place.course)}, ${vehicles[place.vehicle].name.toLowerCase()}`}` : "On no leaderboard yet"}</dd>
          <dt>Daily challenges</dt>
          <dd data-sim-pilot-dailies>{dailies} flown</dd>
        </dl>
      </div>
    </details>
  );
}
