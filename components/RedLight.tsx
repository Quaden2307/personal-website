"use client";

import { useEffect, useRef, useState } from "react";
import { game } from "@/lib/content";
import { Ball, Face } from "./CatArt";
import art from "./Cat.module.css";
import styles from "./RedLight.module.css";

/*
  Red light, green light. The cat sits at the end of a lane with its back turned. While
  the button is held the ball of yarn rolls towards it; every so often the cat turns
  round, and if the ball is still rolling once it is looking, the round is lost.
*/
type Phase = "ready" | "green" | "turning" | "red" | "caught" | "won";

/** Holding the button the whole way takes this long. */
const CROSSING = 5200;
/** The cat's turn: the warning before it looks. */
const TURN = 480;
/** How long after the cat looks the ball may still be moving. */
const GRACE = 140;
const BEST_KEY = "red-light-best";

const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const seconds = (ms: number) => (ms / 1000).toFixed(1);

export default function RedLight() {
  const [phase, setPhase] = useState<Phase>("ready");
  const [progress, setProgress] = useState(0);
  const [time, setTime] = useState(0);
  const [best, setBest] = useState<number | null>(null);

  /* The round as the frame loop sees it. */
  const round = useRef({ phase: "ready" as Phase, progress: 0, held: false, until: 0, since: 0, started: 0, last: 0 });
  const frame = useRef(0);

  useEffect(() => {
    const saved = Number(window.localStorage.getItem(BEST_KEY));
    if (saved > 0) setBest(saved);
    return () => window.cancelAnimationFrame(frame.current);
  }, []);

  const enter = (next: Phase, now: number, lasts = 0) => {
    const r = round.current;
    r.phase = next;
    r.since = now;
    r.until = now + lasts;
    setPhase(next);
  };

  const tick = (now: number) => {
    const r = round.current;
    const dt = Math.min(50, now - r.last);
    r.last = now;

    if (r.phase === "red" && r.held && now - r.since > GRACE) {
      r.held = false;
      r.progress = 0;
      setProgress(0);
      enter("caught", now);
      return;
    }
    if (r.held && r.phase !== "red") {
      r.progress = Math.min(1, r.progress + dt / CROSSING);
      setProgress(r.progress);
      if (r.progress >= 1) {
        const took = now - r.started;
        r.held = false;
        setTime(took);
        setBest((old) => {
          if (old !== null && old <= took) return old;
          window.localStorage.setItem(BEST_KEY, String(Math.round(took)));
          return took;
        });
        enter("won", now);
        return;
      }
    }
    if (now >= r.until) {
      if (r.phase === "green") enter("turning", now, TURN);
      else if (r.phase === "turning") enter("red", now, between(1100, 2400));
      else if (r.phase === "red") enter("green", now, between(900, 2600));
    }
    frame.current = window.requestAnimationFrame(tick);
  };

  const press = () => {
    const r = round.current;
    if (r.phase === "ready" || r.phase === "caught" || r.phase === "won") {
      const now = performance.now();
      r.progress = 0;
      r.started = now;
      r.last = now;
      setProgress(0);
      enter("green", now, between(1200, 2600));
      window.cancelAnimationFrame(frame.current);
      frame.current = window.requestAnimationFrame(tick);
    }
    r.held = true;
  };

  const release = () => {
    round.current.held = false;
  };

  const playing = phase === "green" || phase === "turning" || phase === "red";
  const looking = phase === "red" || phase === "caught";
  const light = phase === "ready" || phase === "won" ? "green" : phase === "caught" ? "red" : phase;
  const status =
    phase === "ready"
      ? game.ready
      : phase === "caught"
        ? game.caught
        : phase === "won"
          ? game.won.replace("{time}", seconds(time))
          : game[phase];

  return (
    <section className={styles.card} aria-labelledby="game-title">
      {/* A circle, a triangle and a square, drawn in the pen. */}
      <svg className={styles.shapes} viewBox="0 0 96 32" aria-hidden="true" focusable="false">
        <circle cx="16" cy="16" r="11" />
        <path d="M48,5 L60,27 H36 Z" />
        <path d="M70,5.5 H91 V26.5 H70 Z" />
      </svg>
      <h3 id="game-title" className={styles.title}>
        {game.title}
      </h3>
      <p className={styles.text}>{game.text}</p>

      <div className={styles.lane} data-light={light} style={{ "--p": progress } as React.CSSProperties}>
        <span className={styles.start} aria-hidden="true" />
        <span className={styles.finish} aria-hidden="true" />
        <span className={styles.roller} aria-hidden="true">
          <Ball className={art.ball} />
        </span>
        {/* The cat's head: from behind while it looks away, its face once it has turned. */}
        <svg className={styles.head} viewBox="0 18 60 62" data-looking={looking || undefined} data-turning={phase === "turning" || undefined} aria-hidden="true" focusable="false">
          <g className={styles.away}>
            <path className={art.ear} d="M7,52 C6,42 7,32 11,25 C12,23 14,23 16,24 C22,29 26,34 29,38 Z" />
            <path className={art.ear} d="M31,38 C34,34 38,29 44,24 C46,23 48,23 49,25 C53,32 54,42 53,52 Z" />
            <ellipse className={art.fur} cx="30" cy="56" rx="25" ry="21" />
            <path className={art.saddle} d="M9,45 C15,37 23,35 30,35 C37,35 45,37 51,45 C45,50 37,52 30,52 C23,52 15,50 9,45 Z" />
          </g>
          <g className={styles.face}>
            <Face />
          </g>
        </svg>
      </div>

      <div className={styles.controls}>
        <button
          type="button"
          className={styles.run}
          data-held={undefined}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            press();
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key !== " " && event.key !== "Enter") return;
            event.preventDefault();
            if (!event.repeat) press();
          }}
          onKeyUp={(event) => {
            if (event.key === " " || event.key === "Enter") release();
          }}
          onBlur={release}
        >
          {phase === "caught" || phase === "won" ? game.again : game.run}
        </button>
        <p className={styles.status} data-light={playing || phase === "caught" ? light : undefined} role="status">
          {status}
        </p>
        {best !== null && <p className={styles.best}>{game.best.replace("{time}", seconds(best))}</p>}
      </div>
    </section>
  );
}
