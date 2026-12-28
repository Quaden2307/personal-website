"use client";

import { useEffect, useRef, useState } from "react";
import { piano } from "@/lib/content";
import styles from "./Piano.module.css";

/* One octave from middle C and the C above it, as semitones from middle C. */
const WHITE = [
  { step: 0, name: "C" },
  { step: 2, name: "D" },
  { step: 4, name: "E" },
  { step: 5, name: "F" },
  { step: 7, name: "G" },
  { step: 9, name: "A" },
  { step: 11, name: "B" },
  { step: 12, name: "high C" },
];
/* Each black key sits on the line after the white key at `after`. */
const BLACK = [
  { step: 1, after: 0, name: "C sharp" },
  { step: 3, after: 1, name: "D sharp" },
  { step: 6, after: 3, name: "F sharp" },
  { step: 8, after: 4, name: "G sharp" },
  { step: 10, after: 5, name: "A sharp" },
];

const MIDDLE_C = 60;
/*
  How Chopin's Etude Op. 10 No. 1 starts, in the right hand: C, G, C, E climbing four
  octaves over a held bass C, and back down the same way.
*/
const UP = [0, 1, 2, 3].flatMap((octave) => [36, 43, 48, 52].map((note) => note + 12 * octave));
const RUN = [...UP, ...UP.slice(0, -1).reverse()];
const NOTE_MS = 105;

/** An index card with a keyboard: each key sounds, and a button plays the start of the Etude. */
export default function Piano() {
  const audio = useRef<AudioContext | null>(null);
  const timers = useRef<number[]>([]);
  const [lit, setLit] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  /* One note: a soft struck tone that dies away. `at` is seconds from now. */
  const sound = (midi: number, at = 0, length = 1.1, level = 0.22) => {
    const Maker = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Maker) return;
    const ctx = (audio.current ??= new Maker());
    if (ctx.state === "suspended") void ctx.resume();
    const start = ctx.currentTime + at;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(level, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    gain.connect(ctx.destination);
    const pitch = 440 * 2 ** ((midi - 69) / 12);
    for (const [type, multiple, share] of [
      ["triangle", 1, 1],
      ["sine", 2, 0.3],
    ] as const) {
      const part = ctx.createGain();
      part.gain.value = share;
      part.connect(gain);
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = pitch * multiple;
      osc.connect(part);
      osc.start(start);
      osc.stop(start + length + 0.05);
    }
  };

  const stop = () => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    setPlaying(false);
    setLit(null);
  };

  const press = (step: number) => {
    if (playing) stop();
    sound(MIDDLE_C + step);
    setLit(step);
    timers.current.push(window.setTimeout(() => setLit(null), 180));
  };

  const playRun = () => {
    if (playing) {
      // Notes already handed to the audio clock play out; closing it cuts them off.
      void audio.current?.close();
      audio.current = null;
      stop();
      return;
    }
    stop();
    setPlaying(true);
    sound(24, 0, 3.2, 0.2);
    sound(36, 0, 3.2, 0.16);
    RUN.forEach((note, i) => {
      sound(note, (i * NOTE_MS) / 1000, 0.7, 0.2);
      // The card shows one octave, so a note lights the key of the same name.
      timers.current.push(window.setTimeout(() => setLit(note % 12), i * NOTE_MS));
    });
    timers.current.push(window.setTimeout(stop, RUN.length * NOTE_MS + 500));
  };

  useEffect(
    () => () => {
      timers.current.forEach((id) => window.clearTimeout(id));
      void audio.current?.close();
    },
    [],
  );

  const on = (step: number) => lit !== null && lit % 12 === step % 12;

  return (
    <section className={styles.card} aria-labelledby="piano-title">
      <h3 id="piano-title" className={styles.title}>
        {piano.title}
      </h3>
      <p className={styles.text}>{piano.text}</p>
      <div className={styles.keys}>
        {WHITE.map((key) => (
          <button
            key={key.step}
            type="button"
            className={styles.white}
            data-on={on(key.step) || undefined}
            aria-label={key.name}
            onPointerDown={() => press(key.step)}
            onKeyDown={(event) => {
              if ((event.key === " " || event.key === "Enter") && !event.repeat) press(key.step);
            }}
          />
        ))}
        {BLACK.map((key) => (
          <button
            key={key.step}
            type="button"
            className={styles.black}
            style={{ "--after": key.after } as React.CSSProperties}
            data-on={on(key.step) || undefined}
            aria-label={key.name}
            onPointerDown={() => press(key.step)}
            onKeyDown={(event) => {
              if ((event.key === " " || event.key === "Enter") && !event.repeat) press(key.step);
            }}
          />
        ))}
      </div>
      <button type="button" className={styles.play} onClick={playRun}>
        <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          {playing ? <path d="M2,2 H10 V10 H2 Z" /> : <path d="M2.5,1 L11,6 L2.5,11 Z" />}
        </svg>
        {playing ? piano.stop : piano.play}
      </button>
    </section>
  );
}
