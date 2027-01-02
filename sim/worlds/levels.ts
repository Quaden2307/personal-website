/**
 * The game's levels, in the order they are offered: the worlds a visitor chooses between on the start card and in the
 * pause menu (components/sim/Levels.tsx). A new level is one entry here, and its world in index.ts.
 *
 * Plain data and arithmetic, without three.js: the leaderboard's server takes its list of courses from here too
 * (lib/leaderboard/handlers.ts), so a course of a level has its boards without a word more.
 */
import type { Course, WorldBounds } from "../core/types";
import { bestKey, loadBest, medalFor, medalTimes, type Medal } from "../flight/course";
import type { CloseCallRun } from "../flight/closeCall";
import { vehicles } from "../flight/profile";
import { foundIn, relicsKey, type RelicSet } from "../flight/relics";
import { BOUNDS as canyonBounds, COURSES as canyon } from "./canyon/courses";
import { CLOSE_CALL as canyonCall, RELICS as canyonRelics } from "./canyon/explore";
import { BOUNDS as glacierBounds, COURSES as glacier, NAME as GLACIER } from "./glacier/courses";
import { CLOSE_CALL as glacierCall, RELICS as glacierRelics } from "./glacier/explore";
import { BOUNDS as oceanBounds, COURSES as ocean, NAME as OCEAN } from "./ocean/courses";
import { CLOSE_CALL as oceanCall, RELICS as oceanRelics } from "./ocean/explore";
import { BOUNDS as volcanoBounds, COURSES as volcano, NAME as VOLCANO } from "./volcano/courses";
import { CLOSE_CALL as volcanoCall, RELICS as volcanoRelics } from "./volcano/explore";
import { BOUNDS as warzoneBounds, COURSES as warzone, FINALE, NAME as WARZONE } from "./warzone/courses";
import { CLOSE_CALL as warzoneCall, RELICS as warzoneRelics } from "./warzone/explore";
import { BOUNDS as zhangjiajieBounds, COURSES as zhangjiajie } from "./zhangjiajie/courses";
import { CLOSE_CALL as zhangjiajieCall, RELICS as zhangjiajieRelics } from "./zhangjiajie/explore";

export interface Level {
  /** The world's id, as in index.ts and `?world=`. */
  readonly id: string;
  readonly name: string;
  /** What it is like, in one line. */
  readonly description: string;
  /** A picture of it, 16 to 9, under public/. */
  readonly still: string;
  readonly courses: readonly Course[];
  readonly relics: RelicSet;
  readonly closeCall: CloseCallRun;
  readonly bounds: WorldBounds;
  /** How many medals from another level's courses open it, or null if it is open from the start. */
  readonly unlock: { readonly medals: number; readonly from: string } | null;
}

export const LEVELS: readonly Level[] = [
  {
    id: "zhangjiajie",
    name: "Zhangjiajie",
    description: "Sandstone pillars standing in the mist of a green valley.",
    still: "/sim/levels/zhangjiajie.jpg",
    courses: zhangjiajie,
    relics: zhangjiajieRelics,
    closeCall: zhangjiajieCall,
    bounds: zhangjiajieBounds,
    unlock: null,
  },
  {
    id: "canyon",
    name: "Red Canyon",
    description: "A desert river gorge late in the day, with arches and a slot to fly through.",
    still: "/sim/levels/canyon.jpg",
    courses: canyon,
    relics: canyonRelics,
    closeCall: canyonCall,
    bounds: canyonBounds,
    unlock: { medals: 3, from: "zhangjiajie" },
  },
  {
    id: "volcano",
    name: VOLCANO,
    description: "A burning island at dusk, with lava to fly over and vents to time.",
    still: "/sim/levels/volcano.jpg",
    courses: volcano,
    relics: volcanoRelics,
    closeCall: volcanoCall,
    bounds: volcanoBounds,
    unlock: { medals: 3, from: "canyon" },
  },
  {
    id: "ocean",
    name: OCEAN,
    description: "Open sea under a breaking storm, with arches, a cave and waterspouts.",
    still: "/sim/levels/ocean.jpg",
    courses: ocean,
    relics: oceanRelics,
    closeCall: oceanCall,
    bounds: oceanBounds,
    unlock: { medals: 3, from: "volcano" },
  },
  {
    id: "glacier",
    name: GLACIER,
    description: "A river of ice under the northern lights, with a cave to fly and falling ice to time.",
    still: "/sim/levels/glacier.jpg",
    courses: glacier,
    relics: glacierRelics,
    closeCall: glacierCall,
    bounds: glacierBounds,
    unlock: { medals: 3, from: "ocean" },
  },
  {
    id: "warzone",
    name: WARZONE,
    description: "The last level: a sea battle at last light, with guns and lights to time and fighters out of nowhere.",
    still: "/sim/levels/warzone.jpg",
    courses: warzone,
    relics: warzoneRelics,
    closeCall: warzoneCall,
    bounds: warzoneBounds,
    unlock: { medals: 3, from: "glacier" },
  },
];

/** What the browser keeps under a name, or null. */
export type Kept = (key: string) => string | null;

/** The medals on offer on a level's courses, one for each course in each vehicle: the metal held, or null for none. */
export function metalsOf(level: Level, kept: Kept): (Medal | null)[] {
  return level.courses.flatMap((course) =>
    Object.values(vehicles).map((vehicle) => {
      const best = loadBest(course, { load: () => kept(bestKey(course, vehicle.id)), save: () => {} });
      return best && medalFor(best.timeMs, medalTimes(course, vehicle.boostSpeed));
    }),
  );
}

/** How many of them are held, of whatever metal. */
export function medalsOf(level: Level, kept: Kept): { held: number; offered: number } {
  const all = metalsOf(level, kept);
  return { held: all.filter(Boolean).length, offered: all.length };
}

/** Whether the last course of the game has been finished, in any vehicle. */
export function gameFinished(kept: Kept): boolean {
  return warzone.some((course) => course.id === FINALE && Object.keys(vehicles).some((vehicle) => loadBest(course, { load: () => kept(bestKey(course, vehicle)), save: () => {} }) !== null));
}

/** How many of a level's relics are found. */
export function relicsOf(level: Level, kept: Kept): { found: number; hidden: number } {
  const all = foundIn(level.relics, kept(relicsKey(level.id)));
  return { found: all.filter(Boolean).length, hidden: all.length };
}

/** What a level still waits for: how many medals more, and from which level. Null if it is open. */
export function lockOf(level: Level, kept: Kept): { more: number; from: Level } | null {
  const from = LEVELS.find(({ id }) => id === level.unlock?.from);
  if (!level.unlock || !from) return null;
  const more = level.unlock.medals - medalsOf(from, kept).held;
  return more > 0 ? { more, from } : null;
}
