"use client";

import { useState } from "react";
import { tunables, vehicles, type TunableKey } from "@/sim/flight/profile";
import type { FlightSession } from "@/sim/flight/session";
import styles from "./FlightHud.module.css";

const groups = ["Speed", "Turning", "Pitch", "Assists", "Camera"] as const;

const places = (step: number) => (step >= 1 ? 0 : step >= 0.1 ? 1 : 2);

const read = (flight: FlightSession) =>
  Object.fromEntries(tunables.map(({ key }) => [key, flight.profile[key]])) as Record<TunableKey, number>;

/**
 * Sliders for the numbers that decide how the vehicle flies and how the camera
 * follows it. A change applies at once, so it can be felt while flying, and is
 * kept in this browser. "Copy settings" puts the changed values on the
 * clipboard, to be made the vehicle's defaults in sim/flight/profile.ts.
 */
export default function TuningPanel({ flight, onClose }: { flight: FlightSession; onClose(): void }) {
  const defaults = vehicles[flight.profile.id];
  const [values, setValues] = useState(() => read(flight));
  const [copied, setCopied] = useState<"no" | "yes" | "by hand">("no");
  const [text, setText] = useState("");

  const set = (key: TunableKey, value: number) => {
    flight.setTuning(key, value);
    setValues(read(flight));
    setCopied("no");
  };

  const reset = () => {
    flight.resetTuning();
    setValues(read(flight));
    setCopied("no");
  };

  const copy = async () => {
    const settings = JSON.stringify({ vehicle: flight.profile.id, changes: flight.tuningChanges() }, null, 2);
    try {
      await navigator.clipboard.writeText(settings);
      setCopied("yes");
    } catch {
      // No clipboard here: show the text so it can be copied by hand.
      setText(settings);
      setCopied("by hand");
    }
  };

  const changed = tunables.some(({ key }) => values[key] !== defaults[key]);

  return (
    <aside className={styles.tuning} data-sim-ui data-sim-tuning aria-label={`Tuning: ${flight.profile.name}`}>
      <header className={styles.tuningHead}>
        <h2 className={styles.tuningTitle}>Tuning: {flight.profile.name}</h2>
        <button type="button" className={styles.link} onClick={onClose}>
          Close
        </button>
      </header>

      <div className={styles.tuningBody}>
        {groups.map((group) => (
          <section key={group}>
            <h3 className={styles.group}>{group}</h3>
            {tunables
              .filter((tunable) => tunable.group === group)
              .map(({ key, label, min, max, step, unit }) => (
                <div key={key} className={styles.row} data-changed={values[key] !== defaults[key]}>
                  <label htmlFor={`tune-${key}`}>{label}</label>
                  <output htmlFor={`tune-${key}`}>
                    {values[key].toFixed(places(step))}
                    {unit && ` ${unit}`}
                  </output>
                  <input
                    id={`tune-${key}`}
                    type="range"
                    min={min}
                    max={max}
                    step={step}
                    value={values[key]}
                    onChange={(event) => set(key, Number(event.target.value))}
                  />
                </div>
              ))}
          </section>
        ))}
      </div>

      <footer className={styles.tuningFoot}>
        <div className={styles.actions}>
          <button type="button" className={styles.button} onClick={copy}>
            {copied === "yes" ? "Copied" : "Copy settings"}
          </button>
          <button type="button" className={styles.button} onClick={reset} disabled={!changed}>
            Reset
          </button>
        </div>
        {copied === "by hand" && (
          <textarea className={styles.settings} readOnly rows={5} value={text} onFocus={(event) => event.target.select()} />
        )}
        <p className={styles.note}>Changes apply as you fly and are kept in this browser.</p>
      </footer>
    </aside>
  );
}
