/**
 * The day's challenge: one of the levels' courses with one twist, the same for everyone from midnight to midnight UTC.
 * Which it is follows from the date alone, by arithmetic, so the page and the leaderboard's server each work it out
 * here and agree. Without three.js, as levels.ts.
 */
import type { Course, CourseGate } from "../core/types";
import { NO_MEDALS } from "../flight/course";
import { wrapAngle } from "../flight/model";
import { LEVELS, type Level } from "./levels";

const DAY = 86_400_000;
/** How long after midnight a run of the day before still counts (ms): as long as the longest run a board takes. */
export const DAILY_GRACE = 600_000;
/** How hard the crosswind blows (m/s), how wide the small rings are of what they were, and how far before its first ring a course flown backwards begins (m). */
const WIND = 8;
const SMALL = 0.75;
const RUN_UP = 150;

const about = <T extends { readonly heading: number }>(thing: T): T => ({ ...thing, heading: wrapAngle(thing.heading + Math.PI) });

export interface Twist {
  readonly id: string;
  readonly name: string;
  /** What it asks of the pilot, in one line. */
  readonly description: string;
  /** The course with the twist. */
  readonly on: (course: Course) => Course;
}

export const TWISTS: readonly Twist[] = [
  {
    id: "crosswind",
    name: "Crosswind",
    description: "A steady wind blows over the whole course. It starts from your left.",
    on: (course) => ({ ...course, crosswind: [WIND * Math.cos(course.start.heading), 0, -WIND * Math.sin(course.start.heading)] }),
  },
  {
    id: "backwards",
    name: "Backwards",
    description: "The same rings, flown from the last to the first.",
    on: (course) => {
      const gates = course.gates.map(({ putBack: _, ...gate }): CourseGate => about(gate)).reverse();
      const { position: [x, y, z], heading } = gates[0];
      return {
        ...course,
        start: { position: [x + Math.sin(heading) * RUN_UP, y, z + Math.cos(heading) * RUN_UP], heading },
        gates,
        acts: undefined,
        boosts: course.boosts?.map(about),
        skims: course.skims?.map(about),
      };
    },
  },
  {
    id: "small-rings",
    name: "Small rings",
    description: "Every ring is a quarter smaller.",
    on: (course) => ({ ...course, gates: course.gates.map((gate) => ({ ...gate, radius: Math.round(gate.radius * SMALL) })) }),
  },
  { id: "carpet", name: "By carpet", description: "Everyone flies the magic carpet.", on: (course) => ({ ...course, vehicle: "carpet" }) },
  { id: "dragon", name: "By dragon", description: "Everyone flies the dragon.", on: (course) => ({ ...course, vehicle: "dragon" }) },
];

/** The pairings that `npm run sim:flight-check` finds unfair, which never come up. It fails if this list is not exactly those. */
export const UNFIT: ReadonlySet<string> = new Set([
  "zhangjiajie/pillar-slalom/crosswind",
  "zhangjiajie/updraft-alley/crosswind",
  "zhangjiajie/updraft-alley/backwards",
  "zhangjiajie/updraft-alley/small-rings",
  "zhangjiajie/stone-needles/backwards",
  "zhangjiajie/stone-needles/small-rings",
  "zhangjiajie/lantern-festival/crosswind",
  "zhangjiajie/lantern-festival/backwards",
  "zhangjiajie/lantern-festival/small-rings",
  "canyon/rim-thermals/crosswind",
  "canyon/rim-thermals/backwards",
  "canyon/rim-thermals/small-rings",
  "volcano/fire-tube/crosswind",
  "volcano/fire-tube/backwards",
  "volcano/fire-tube/small-rings",
  "volcano/crater-rim/crosswind",
  "volcano/crater-rim/backwards",
  "ocean/wreck-and-cave/crosswind",
  "ocean/wreck-and-cave/backwards",
  "ocean/wreck-and-cave/small-rings",
  "ocean/into-the-storm/backwards",
  "glacier/black-ice/crosswind",
  "glacier/under-the-seracs/crosswind",
  "glacier/under-the-seracs/backwards",
  "glacier/under-the-seracs/small-rings",
  "warzone/picket-line/crosswind",
  "warzone/picket-line/backwards",
  "warzone/picket-line/small-rings",
  "warzone/flight-deck/crosswind",
  "warzone/flight-deck/backwards",
  "warzone/flight-deck/small-rings",
  "warzone/the-flagship/crosswind",
  "warzone/the-flagship/backwards",
  "warzone/the-flagship/small-rings",
  "warzone/the-flagship/carpet",
]);

/** A course and a twist, as one word. */
const pairing = (course: Course, twist: Twist) => `${course.id}/${twist.id}`;

/** Every challenge that can come up. */
export const CHALLENGES: readonly { readonly level: Level; readonly base: Course; readonly twist: Twist }[] = TWISTS.flatMap((twist) =>
  LEVELS.flatMap((level) => level.courses.map((base) => ({ level, base, twist }))),
).filter(({ base, twist }) => !UNFIT.has(pairing(base, twist)));

export interface Daily {
  /** The date, such as 2027-01-01. */
  readonly day: string;
  readonly level: Level;
  readonly twist: Twist;
  /** What is flown. Its id has the date and the pairing in it, so that a page and a server of different versions never mix their times. */
  readonly course: Course & { readonly vehicle: string };
  /** When the next one begins (ms since 1970). */
  readonly ends: number;
}

/** From one day's place in the list to the next's: picked so that every challenge comes up before any does again, and no two days in a row share a course or a twist. `npm run sim:flight-check` fails if a change to the list spoils that. */
const STRIDE = 23;

/** The challenge of the day that `time` (ms since 1970) is in. */
export function dailyAt(time: number): Daily {
  const count = Math.floor(time / DAY);
  const { level, base, twist } = CHALLENGES[(count * STRIDE) % CHALLENGES.length];
  const day = new Date(count * DAY).toISOString().slice(0, 10);
  const course = twist.on(base);
  return { day, level, twist, course: { ...course, id: `daily/${day}/${pairing(base, twist)}`, name: `${base.name}, ${twist.name.toLowerCase()}`, vehicle: course.vehicle ?? "plane", medals: NO_MEDALS }, ends: (count + 1) * DAY };
}

export const isDaily = (courseId: string) => courseId.startsWith("daily/");

/** Whether a course may be begun, or begun again, at `time`: a day's challenge only on its day. A run already in the air goes on, and has `openDailies`. */
export const mayBegin = (course: Course, time: number) => !isDaily(course.id) || course.id === dailyAt(time).course.id;

/** The challenges a run is taken for at `time`: the day's, and for a while after midnight the one before, which may have been in the air. */
export function openDailies(time: number): Daily[] {
  return [dailyAt(time), ...(time % DAY < DAILY_GRACE ? [dailyAt(time - DAY)] : [])];
}
