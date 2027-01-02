"use client";

import { useEffect, useRef, useState } from "react";
import type { AttackReadout, FlightSession } from "@/sim/flight/session";
import styles from "./Attack.module.css";

const WORDS = { ahead: "Fighter ahead", left: "Fighter on your left", right: "Fighter on your right", behind: "Fighter behind you" } as const satisfies Record<AttackReadout["from"], string>;

/** A warning while a fighter has taken aim: which side it comes from, as an arrow at that side of the view and in words, and that it is time to turn. */
export default function Attack({ flight, running }: { flight: FlightSession; running: boolean }) {
  const [attack, setAttack] = useState<{ key: number; from: AttackReadout["from"] } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!running) return;
    // No key at all, so that the first look is always taken up: a sign from before a pause may be out of date.
    let key = -1;
    let handle = 0;
    const tick = () => {
      handle = requestAnimationFrame(tick);
      const now = flight.attackReadout();
      if ((now?.key ?? 0) !== key) {
        key = now?.key ?? 0;
        setAttack(now && { key: now.key, from: now.from });
      }
      if (rootRef.current) rootRef.current.dataset.firing = String(now?.firing ?? false);
    };
    tick();
    return () => cancelAnimationFrame(handle);
  }, [flight, running]);
  return (
    <div ref={rootRef} className={styles.attack} data-from={attack?.from} data-sim-attack={attack?.from ?? ""} aria-live="assertive">
      {attack && (
        <p key={attack.key} className={styles.sign}>
          <svg className={styles.arrow} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2 L22 20 L12 15.5 L2 20 Z" />
          </svg>
          {WORDS[attack.from]}
        </p>
      )}
    </div>
  );
}
