"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Sim } from "@/sim/core/sim";
import { vehicles } from "@/sim/flight/profile";
import type { FlightOptions, FlightReadout, FlightSession } from "@/sim/flight/session";
import type { ControlOptions } from "@/sim/input/controls";
import TuningPanel from "./TuningPanel";
import styles from "./FlightHud.module.css";

type Phase = "start" | "flying" | "paused";

const vehicleIds = Object.keys(vehicles);

/** How long the key hints stay up after flying starts or resumes (ms). */
const HINT_TIME = 12000;
/** How long the name of a newly chosen vehicle stays up (ms). */
const VEHICLE_NAME_TIME = 1600;

function Key({ children }: { children: string }) {
  return <kbd className={styles.key}>{children}</kbd>;
}

function ControlsList({ hovers }: { hovers: boolean }) {
  return (
    <dl className={styles.controls}>
      <dt>Steer</dt>
      <dd>
        <Key>W</Key> <Key>A</Key> <Key>S</Key> <Key>D</Key> or the arrow keys
      </dd>
      <dt className={styles.pointerOnly}>Look around</dt>
      <dd className={styles.pointerOnly}>Hold the left mouse button and move the mouse. Let go and the view swings back.</dd>
      <dt className={styles.touchOnly}>Touch</dt>
      <dd className={styles.touchOnly}>Drag a finger anywhere on the screen to steer.</dd>
      <dt>Faster</dt>
      <dd>
        <Key>Shift</Key>
      </dd>
      <dt>Slower</dt>
      <dd>
        <Key>Space</Key>
        {hovers && ", all the way down to a hover"}
      </dd>
      {hovers && (
        <>
          <dt>Slide</dt>
          <dd>
            <Key>Q</Key> <Key>E</Key> while hovering
          </dd>
        </>
      )}
      <dt>Vehicle</dt>
      <dd>
        <Key>V</Key> switches between the plane, the magic carpet and the dragon
      </dd>
      <dt>Also</dt>
      <dd>
        <Key>Esc</Key> pause, <Key>R</Key> start again, <Key>T</Key> tuning
      </dd>
    </dl>
  );
}

/**
 * Everything drawn over the view while flying: the start card, speed and
 * height, the pause menu and the tuning panel. The numbers that change every
 * frame are written straight into the page, so React only renders when a
 * panel opens or closes.
 */
export default function FlightHud({ sim, flight, host }: { sim: Sim; flight: FlightSession; host: HTMLElement }) {
  const [phase, setPhase] = useState<Phase>("start");
  const [options, setOptions] = useState<FlightOptions>(() => ({ ...flight.options }));
  const [tuningOpen, setTuningOpen] = useState(false);
  const [hintsShown, setHintsShown] = useState(false);
  const [vehicleShown, setVehicleShown] = useState(0);
  const phaseRef = useRef<Phase>("start");

  const flashRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const stickRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const altitudeRef = useRef<HTMLSpanElement>(null);

  const go = useCallback(
    (next: Phase) => {
      if (phaseRef.current === next) return;
      phaseRef.current = next;
      if (next === "flying") {
        sim.resume();
      } else {
        sim.pause();
        flight.controls.releaseAll();
      }
      setPhase(next);
    },
    [sim, flight],
  );

  const change = useCallback(
    (next: Partial<ControlOptions>) => {
      flight.setOptions(next);
      setOptions({ ...flight.options });
    },
    [flight],
  );

  // One-off keys, and news from the flight.
  useEffect(() => {
    flight.listen({
      onAction(action) {
        if (action === "pause") go(phaseRef.current === "flying" ? "paused" : "flying");
        else if (action === "reset") flight.reset();
        else if (action === "tuning") setTuningOpen((open) => !open);
        else if (action === "vehicle") {
          flight.setVehicle(vehicleIds[(vehicleIds.indexOf(flight.options.vehicle) + 1) % vehicleIds.length]);
        }
      },
      onEvent(event) {
        if (event === "vehicle") {
          setOptions({ ...flight.options });
          setVehicleShown((count) => count + 1);
        }
      },
    });
    return () => flight.listen({});
  }, [flight, go]);

  // The start card: any key, or a click on the view, starts the flight.
  useEffect(() => {
    if (phase !== "start") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key === "Tab") return;
      go("flying");
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-sim-ui]")) return;
      go("flying");
    };
    window.addEventListener("keydown", onKey);
    host.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      host.removeEventListener("pointerdown", onPointer);
    };
  }, [phase, host, go]);

  // Looking at another tab pauses the flight.
  useEffect(() => {
    const onHide = () => {
      if (document.hidden && phaseRef.current === "flying") go("paused");
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [go]);

  useEffect(() => {
    if (phase !== "flying") return;
    setHintsShown(true);
    const timer = window.setTimeout(() => setHintsShown(false), HINT_TIME);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // The name of a vehicle chosen with V shows for a moment, so it is clear what changed.
  useEffect(() => {
    if (vehicleShown === 0) return;
    const timer = window.setTimeout(() => setVehicleShown(0), VEHICLE_NAME_TIME);
    return () => window.clearTimeout(timer);
  }, [vehicleShown]);

  // Speed, height, the crash fade, the pointer and a finger's stick, once per frame and only when they change.
  useEffect(() => {
    const readout: FlightReadout = { speed: 0, altitude: 0, heading: 0, throttle: 0, fade: 0, edge: 0 };
    const shown = { speed: "", altitude: "", fade: -1, notice: false, stick: false, ring: 0, origin: "", line: "", look: "" };
    let handle = 0;
    const tick = () => {
      handle = requestAnimationFrame(tick);
      flight.readout(readout);

      const speed = String(Math.round(readout.speed * 3.6));
      if (speed !== shown.speed && speedRef.current) {
        speedRef.current.textContent = speed;
        shown.speed = speed;
      }
      const altitude = String(Math.max(0, Math.round(readout.altitude)));
      if (altitude !== shown.altitude && altitudeRef.current) {
        altitudeRef.current.textContent = altitude;
        shown.altitude = altitude;
      }
      const fade = Math.round(readout.fade * 50) / 50;
      if (fade !== shown.fade && flashRef.current) {
        flashRef.current.style.opacity = String(fade);
        shown.fade = fade;
      }
      const notice = readout.edge > 0.2;
      if (notice !== shown.notice && noticeRef.current) {
        noticeRef.current.dataset.on = String(notice);
        shown.notice = notice;
      }

      // The pointer: an open hand over the view, which closes while it holds the view to look around.
      const look = phaseRef.current === "start" ? "off" : flight.controls.looking ? "held" : "ready";
      if (look !== shown.look) {
        host.dataset.look = look;
        shown.look = look;
      }

      // A finger's stick: a ring where it rests, and a line to the finger.
      const stick = flight.touchStick();
      const active = phaseRef.current === "flying" && stick.active;
      const stickElement = stickRef.current;
      if (stickElement && lineRef.current) {
        if (active !== shown.stick) {
          stickElement.dataset.state = active ? "active" : "off";
          shown.stick = active;
        }
        if (active) {
          const ring = Math.round(stick.ring * 2);
          if (ring !== shown.ring) {
            stickElement.style.setProperty("--ring", `${ring}px`);
            shown.ring = ring;
          }
          const origin = `${stick.originX.toFixed(0)}px, ${(-stick.originY).toFixed(0)}px`;
          if (origin !== shown.origin) {
            stickElement.style.transform = `translate(${origin})`;
            shown.origin = origin;
          }
          const length = Math.max(0, Math.hypot(stick.x, stick.y) - ring / 2);
          const angle = Math.atan2(-stick.y, stick.x);
          const line = `${length.toFixed(0)} ${angle.toFixed(3)}`;
          if (line !== shown.line) {
            lineRef.current.style.width = `${length.toFixed(0)}px`;
            lineRef.current.style.transform = `rotate(${angle.toFixed(3)}rad) translateX(${ring / 2}px)`;
            shown.line = line;
          }
        }
      }
    };
    handle = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(handle);
      delete host.dataset.look;
    };
  }, [flight, host]);

  // After a click on a button or a slider the keys should fly again, not press the button again.
  const releaseFocus = (event: ReactPointerEvent) => {
    if (event.pointerType === "touch") return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && !(active instanceof HTMLTextAreaElement)) {
      active.blur();
    }
  };

  const hovers = vehicles[options.vehicle]?.minSpeed === 0;

  return (
    <div className={styles.hud} data-phase={phase} onPointerUp={releaseFocus}>
      <div ref={flashRef} className={styles.flash} aria-hidden="true" />

      <div ref={stickRef} className={styles.stick} data-state="off" data-sim-stick aria-hidden="true">
        <div className={styles.ring} />
        <div ref={lineRef} className={styles.line} />
      </div>

      <p ref={noticeRef} className={styles.notice} aria-hidden="true">
        Turning back toward the valley
      </p>

      {phase !== "start" && (
        <p className={styles.vehicleName} data-on={vehicleShown > 0} data-sim-vehicle-name aria-live="polite">
          {vehicles[options.vehicle]?.name}
        </p>
      )}

      {phase !== "start" && (
        <>
          <div className={styles.readout} data-sim-readout>
            <div>
              <span ref={speedRef} className={styles.value}>
                0
              </span>
              <span className={styles.unit}>km/h</span>
            </div>
            <div>
              <span ref={altitudeRef} className={styles.value}>
                0
              </span>
              <span className={styles.unit}>m up</span>
            </div>
          </div>

          <div className={styles.corner} data-sim-ui>
            <button type="button" className={styles.small} aria-pressed={tuningOpen} onClick={() => setTuningOpen((open) => !open)}>
              Tuning
            </button>
            <button type="button" className={styles.small} onClick={() => go(phase === "flying" ? "paused" : "flying")}>
              {phase === "flying" ? "Pause" : "Resume"}
            </button>
          </div>
        </>
      )}

      {phase === "flying" && (
        <p className={styles.hints} data-on={hintsShown} aria-hidden="true">
          <span>
            <Key>W</Key> <Key>A</Key> <Key>S</Key> <Key>D</Key> steer
          </span>
          <span className={styles.pointerOnly}>Drag to look around</span>
          <span>
            <Key>Shift</Key> faster
          </span>
          <span>
            <Key>Space</Key> slower
          </span>
          <span>
            <Key>V</Key> vehicle
          </span>
          <span>
            <Key>Esc</Key> pause
          </span>
        </p>
      )}

      {tuningOpen && <TuningPanel key={options.vehicle} flight={flight} onClose={() => setTuningOpen(false)} />}

      {phase === "start" && (
        <div className={styles.centre}>
          <section className={styles.card} data-sim-ui data-sim-start role="dialog" aria-labelledby="fly-start-title">
            <h1 id="fly-start-title" className={styles.title}>
              Flight test
            </h1>
            <p className={styles.lead}>
              {sim.world.id === "greybox"
                ? "This is a prototype for tuning how flying feels. The scenery is a plain test valley; the real one comes later."
                : `This is a prototype of flying through ${sim.world.name}. The scenery and the flying are both still being worked on.`}
            </p>
            <ControlsList hovers={hovers} />
            <div className={styles.actions}>
              <button type="button" className={`${styles.button} ${styles.primary}`} autoFocus onClick={() => go("flying")}>
                Start flying
              </button>
              <span className={styles.aside}>or press any key</span>
            </div>
          </section>
        </div>
      )}

      {phase === "paused" && (
        <div className={styles.centre}>
          <section className={styles.card} data-sim-ui data-sim-pause role="dialog" aria-labelledby="fly-pause-title">
            <h1 id="fly-pause-title" className={styles.title}>
              Paused
            </h1>
            <div className={styles.actions}>
              <button type="button" className={`${styles.button} ${styles.primary}`} autoFocus onClick={() => go("flying")}>
                Resume
              </button>
              <button
                type="button"
                className={styles.button}
                onClick={() => {
                  flight.reset();
                  go("flying");
                }}
              >
                Start again
              </button>
            </div>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>Vehicle</span>
              <div className={styles.segmented} role="group" aria-label="Vehicle">
                {vehicleIds.map((id) => (
                  <button key={id} type="button" aria-pressed={options.vehicle === id} onClick={() => flight.setVehicle(id)}>
                    {vehicles[id].name}
                  </button>
                ))}
              </div>
            </div>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={options.invertPitch}
                onChange={(event) => change({ invertPitch: event.target.checked })}
              />
              Invert up and down
            </label>

            <ControlsList hovers={hovers} />

            <div className={styles.links}>
              <button type="button" className={styles.link} onClick={() => setTuningOpen((open) => !open)}>
                {tuningOpen ? "Hide the tuning panel" : "Show the tuning panel"}
              </button>
              <a className={styles.link} href="/">
                Back to the main page
              </a>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
