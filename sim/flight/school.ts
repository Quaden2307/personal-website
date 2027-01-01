/**
 * Flight school's lessons: a small course each, flown by the rules of any other (course.ts), and what the page says
 * meanwhile, one short step at a time. A step is over when the pilot has done the thing, never because time has
 * passed. Some steps are exercises: the lesson is done once all of those are, and one that was flown past comes up again
 * the next time round. Nothing here touches the aircraft.
 *
 * Only arithmetic: the lessons themselves are in sim/worlds/zhangjiajie/school.ts and the page is components/sim/School.tsx.
 */
import type { RingCourse } from "../core/types";
import type { CourseRun } from "./course";
import { wrapAngle } from "./model";

/** What a pilot has done, as a step may ask for it. */
export interface LessonNow {
  /** How far they have turned to the left (degrees) and climbed (m) since the step came up, from as far right and as low as they have been. */
  turned: number;
  climbed: number;
  /** m/s. */
  speed: number;
  /** Rings and boosts taken in this try at the course, and whether it is flown to its end. */
  taken: number;
  boosts: number;
  finished: boolean;
  /** In how many vehicles the course has been flown to its end, and whether the one being flown is none of them. */
  flown: number;
  fresh: boolean;
}

export interface LessonStep {
  /**
   * What to do, the same for all or one each for the keys, a finger and a controller. A key's name stands in square brackets, and `{up}` is what
   * climbs: the pilot may have turned up and down about.
   */
  readonly says: string | { readonly keys: string; readonly touch: string; readonly pad: string };
  readonly done: (now: LessonNow) => boolean;
  /** Makes it an exercise, which the lesson is not done without. With this many rings taken the place for it is behind, until the next try. */
  readonly past?: number;
}

export interface Lesson {
  readonly name: string;
  /** What it teaches, in a few words. */
  readonly teaches: string;
  readonly course: RingCourse;
  readonly steps: readonly LessonStep[];
  /** In how many vehicles the course is to be flown. Left out, one. */
  readonly vehicles?: number;
}

/**
 * One pilot going through a lesson. The exercises done and the vehicles flown are kept however often the course is
 * begun; which step is up follows each time from those and from how this try stands.
 */
export class LessonRun {
  readonly lesson: Lesson;
  /** The place in the list of the step that is up: past its end when there is none left in this try. */
  step = 0;
  /** The course has been flown to its end, in as many vehicles as it takes, and every exercise done. */
  complete = false;
  /** This try has been flown to its end with an exercise left out: it is to be flown again. */
  again = false;
  private readonly flown = new Set<string>();
  private readonly exercised = new Set<LessonStep>();
  private readonly now: LessonNow = { turned: 0, climbed: 0, speed: 0, taken: 0, boosts: 0, finished: false, flown: 0, fresh: true };
  private attempt = NaN;
  /** What the turn and the climb are measured from. */
  private readonly from = { yaw: 0, y: 0 };

  constructor(lesson: Lesson) {
    this.lesson = lesson;
  }

  /**
   * Takes in how things stand: the vehicle and how it flies, and the course as it is being flown, with a number that is new for every try.
   * Call it every frame. True when what there is to say has changed.
   */
  see(vehicle: string, { yaw, y, speed }: { readonly yaw: number; readonly y: number; readonly speed: number }, { taken, boosts, state, attempt }: Pick<CourseRun, "taken" | "boosts" | "state"> & { readonly attempt: number }): boolean {
    const { lesson, now, from, exercised, step: was, again: wasAgain } = this;
    const finished = state === "finished";
    if (finished) this.flown.add(vehicle);
    // A new try puts the vehicle back at the start, which is no turn and no climb.
    if (attempt !== this.attempt) {
      from.yaw = yaw;
      from.y = y;
    }
    this.attempt = attempt;
    const left = wrapAngle(yaw - from.yaw);
    if (left < 0) from.yaw = yaw;
    from.y = Math.min(from.y, y);
    now.speed = speed;
    now.taken = taken;
    now.boosts = boosts;
    now.finished = finished;
    now.flown = this.flown.size;
    now.fresh = !this.flown.has(vehicle);
    this.step = 0;
    for (const step of lesson.steps) {
      const up = this.step === was;
      now.turned = up ? (Math.max(0, left) * 180) / Math.PI : 0;
      now.climbed = up ? y - from.y : 0;
      const { done, past } = step;
      if (past === undefined) {
        if (!done(now)) break;
      } else {
        if (!finished && done(now)) exercised.add(step);
        if (!exercised.has(step) && taken < past) break;
      }
      this.step++;
    }
    if (this.step !== was) {
      from.yaw = yaw;
      from.y = y;
    }
    const flownOut = finished && this.flown.size >= (lesson.vehicles ?? 1);
    this.complete = flownOut && lesson.steps.every((step) => step.past === undefined || exercised.has(step));
    this.again = flownOut && !this.complete;
    return this.step !== was || this.again !== wasAgain;
  }
}
