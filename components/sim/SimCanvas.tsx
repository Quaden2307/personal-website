"use client";

import { useEffect, useRef, useState } from "react";
import type { SimApp } from "@/sim";
import FlightHud from "./FlightHud";
import styles from "./SimCanvas.module.css";

type Status =
  | { phase: "loading"; progress: number; label: string }
  | { phase: "ready" }
  | { phase: "failed"; message: string };

/**
 * The page side of the simulator: it makes room for the canvas, loads the
 * simulator code only in the browser, shows progress or a way out if the
 * browser cannot run it, and puts the walk's and the flight's panels over the
 * view. Everything that walks and flies lives under sim/.
 */
export default function SimCanvas() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>({ phase: "loading", progress: 0, label: "Starting" });
  const [app, setApp] = useState<SimApp | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let stop: (() => void) | undefined;

    (async () => {
      try {
        const { startSim } = await import("@/sim");
        if (cancelled) return;
        const started = await startSim(host, {
          onProgress: (progress, label) => {
            if (!cancelled) setStatus({ phase: "loading", progress, label });
          },
          onFailure: (message) => {
            if (!cancelled) setStatus({ phase: "failed", message });
          },
        });
        if (cancelled) {
          started.dispose();
          return;
        }
        stop = () => started.dispose();
        await started.sim.ready;
        if (cancelled) return;
        setApp(started);
        setStatus((current) => (current.phase === "failed" ? current : { phase: "ready" }));
      } catch (error) {
        console.error(error);
        if (!cancelled) setStatus({ phase: "failed", message: error instanceof Error ? error.message : String(error) });
      }
    })();

    return () => {
      cancelled = true;
      setApp(null);
      stop?.();
    };
  }, []);

  const host = hostRef.current;

  return (
    <div ref={hostRef} className={styles.host}>
      {status.phase === "ready" && app?.flight && host && <FlightHud sim={app.sim} flight={app.flight} walk={app.walk} host={host} />}
      <div className={styles.veil} data-phase={status.phase} data-sim-veil aria-live="polite">
        {status.phase === "loading" && (
          <>
            <p className={styles.label}>{status.label || "Loading"}</p>
            <div className={styles.track} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(status.progress * 100)}>
              <div className={styles.bar} style={{ transform: `scaleX(${status.progress})` }} />
            </div>
          </>
        )}
        {status.phase === "failed" && (
          <>
            <p className={styles.problem} data-sim-error>
              The simulator could not start in this browser. <a href="/">Go to the main page</a> instead.
            </p>
            <p className={styles.detail}>{status.message}</p>
          </>
        )}
      </div>
    </div>
  );
}
