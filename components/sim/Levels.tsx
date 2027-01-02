"use client";

import { kept } from "@/sim/core/kept";
import { gameFinished, LEVELS, lockOf, medalsOf, relicsOf, type Level } from "@/sim/worlds/levels";
import hud from "./FlightHud.module.css";
import styles from "./Levels.module.css";

/** The address of a level's world: this page's, with whatever else it asks for (quality, seed), but for where and when to stand in the world that is open. */
export function addressOf(level: Level): string {
  const query = new URLSearchParams(window.location.search);
  for (const name of ["bm", "t", "walk"]) query.delete(name);
  query.set("world", level.id);
  return `?${query}`;
}

/**
 * The levels on a card: each with a picture, what it is like, and the medals held of those on offer, and the relics found of those hidden. Choosing one opens
 * it. One still locked says what it takes. `current` is the world that is open, and `onLeave` is asked before it is
 * left: false keeps the visitor here (the name is not settled yet).
 */
export function LevelList({ current, onLeave }: { current: string; onLeave?: () => boolean }) {
  const held = (level: Level) => medalsOf(level, kept).held > 0;
  const finished = gameFinished(kept);
  return (
    <section className={styles.levels} data-sim-levels aria-labelledby="fly-levels-title">
      <h2 id="fly-levels-title" className={styles.heading}>
        Levels{" "}
        {finished && (
          <span className={styles.finished} data-sim-game-finished>
            Game complete
          </span>
        )}
      </h2>
      <ul className={styles.list}>
        {LEVELS.map((level) => {
          const lock = lockOf(level, kept);
          const medals = medalsOf(level, kept);
          const relics = relicsOf(level, kept);
          const here = level.id === current;
          const shown = (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- already small, and the size it is shown at */}
              <img className={styles.still} src={level.still} alt="" width={640} height={360} />
              <span className={styles.words}>
                <span className={styles.name}>{level.name}</span>
                <span className={styles.about}>{level.description}</span>
                <span className={styles.state}>
                  {lock && !here
                    ? `Locked: win ${lock.more}${held(lock.from) ? " more" : ""} ${lock.more === 1 ? "medal" : "medals"} in ${lock.from.name}`
                    : `${medals.held} of ${medals.offered} medals${here ? ", you are here" : ""}`}
                </span>
                <span className={styles.relics} data-sim-level-relics>
                  {relics.found} of {relics.hidden} {level.relics.plural} found
                </span>
              </span>
            </>
          );
          return (
            <li key={level.id} data-sim-level={level.id}>
              {here || lock ? (
                <div className={styles.level} data-here={here || undefined} data-locked={(!here && lock !== null) || undefined}>
                  {shown}
                </div>
              ) : (
                <a
                  className={`${hud.button} ${styles.level}`}
                  href={addressOf(level)}
                  onClick={(event) => {
                    if (onLeave && !onLeave()) event.preventDefault();
                  }}
                >
                  {shown}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
