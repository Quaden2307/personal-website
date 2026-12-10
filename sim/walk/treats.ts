/**
 * Treats the walker can be handed in a conversation (WalkDialogChoice.gives in sim/core/types.ts), as from the street
 * seller's cart at the gate: a tanghulu, hawthorns candied in sugar on a bamboo stick, and a roast sweet potato. Each
 * is a tool in the backpack (backpack.ts), eaten a bite a click as Roblox's food gear is: a click (the tool's
 * Activated) brings it up to the mouth, a bite is taken with a crunch, and it goes back down, and until it is back no
 * click does anything (the gear's script sets the tool's Enabled false meanwhile). Roblox's Bloxy Cola stays at the
 * mouth three seconds for a drink; a bite here takes BITE.time from the click to back in place. Eaten up, the tool is
 * gone from the backpack, as a food tool is Destroyed once eaten.
 *
 * The walker carries one treat at a time: the walk (sim/walk/session.ts) hands one over only with none in hand, and
 * eats it; the walker draws it in hand and brings it to the mouth (walker.ts). Plain arithmetic, so the checks run it
 * without a browser (tools/sim-verify/flight-check.mjs): it imports nothing at run time.
 */
import type { WalkTreat } from "../core/types";

/** Each treat: how many bites it is (a tanghulu's six hawthorns, one a bite; a sweet potato in four), and what it is called in a sentence. */
export const TREATS: Readonly<Record<WalkTreat, { bites: number; name: string }>> = {
  tanghulu: { bites: 6, name: "tanghulu" },
  sweetPotato: { bites: 4, name: "sweet potato" },
};

/** Every treat there is, in order. */
export const TREAT_KINDS: readonly WalkTreat[] = ["tanghulu", "sweetPotato"];

/**
 * A bite, in seconds from the click: the treat comes up to the mouth over `raise`, the bite is taken at `at` (and
 * heard), it stays there while the bite is chewed off, goes back down from `lower`, and is back in place at `time`,
 * when the next click may take another.
 */
export const BITE = { raise: 0.3, at: 0.34, lower: 0.62, time: 0.95 } as const;

/**
 * Someone near the walker as they take their first bite of a treat says something of it: the nearest within `near`
 * metres, other than whoever the walker is talking with.
 */
export const TREAT_REACTIONS = {
  lines: ["Looks tasty!", "Good, isn't it?", "Mmm, that smells good!", "Enjoy!"],
  near: 6,
} as const;

/**
 * The name of the walker's hand in the scene (walker.ts). While a treat is held out in it on foot, the hand carries
 * a HeldTreat as `userData.treat` for the world: the gate's macaques, as Zhangjiajie's are known to, may grab it
 * (sim/worlds/zhangjiajie/gateMonkeys.ts). With no treat held out it carries none. Where the treat is in the world is
 * where the hand is.
 */
export const TREAT_HAND = "walker hand";

/** What the walker's hand carries while a treat is held out (TREAT_HAND). */
export interface HeldTreat {
  /** Which treat it is. */
  kind: WalkTreat;
  /** How many bites are left of it, and how many it was to begin with (TREATS). */
  left: number;
  bites: number;
  /**
   * Takes the treat from the walker for good, as an animal grabbing it does: it leaves their hand and their backpack,
   * any bite under way and all; they cry out after it, and someone near may say something. Call it once, at the
   * moment of the grab: false if there is nothing to take by then (eaten, put away, taken already).
   */
  snatch(): boolean;
}

/**
 * A treat snatched from the walker's hand: the nearest within `near` metres, other than whoever the walker is
 * talking with, says one of these, in turn.
 */
export const SNATCHED = {
  lines: ["Ha! Those monkeys are quick!", "Oh no! They grab anything you hold out.", "Cheeky monkey!", "Better luck with the next one!"],
  near: 8,
} as const;

/** What the walker cries after their treat `kind` as it is snatched. */
export function snatchCry(kind: WalkTreat): string {
  return `Hey! My ${TREATS[kind].name}!`;
}

/** What a step of a treat brought: a bite taken just now, or the last of it eaten and the hand back down (finished). */
export type TreatStep = "bitten" | "finished" | null;

/** A treat in the walker's backpack, and the bite being taken, if any. */
export class Treat {
  readonly kind: WalkTreat;
  /** How many bites it was to begin with. */
  readonly bites: number;
  private left: number;
  /** Seconds since the click that began the bite under way, or null with none. */
  private since: number | null = null;

  constructor(kind: WalkTreat) {
    this.kind = kind;
    this.bites = TREATS[kind].bites;
    this.left = this.bites;
  }

  /** Bites left: what is still on the stick, or of the potato. */
  get remaining(): number {
    return this.left;
  }

  /** Seconds into the bite under way, from the click, or null with none. */
  get biteTime(): number | null {
    return this.since;
  }

  /** A click: a bite begins, if none is under way and any of the treat is left. True if one did. */
  bite(): boolean {
    if (this.since !== null || this.left <= 0) return false;
    this.since = 0;
    return true;
  }

  /**
   * Moves a bite under way on by `dt` seconds. "bitten" on the step that takes the bite; "finished" on the step the
   * hand is back down with nothing left. A step so long that it takes the bite and the rest as well says "bitten",
   * and the next says the rest.
   */
  step(dt: number): TreatStep {
    if (this.since === null) return null;
    const before = this.since;
    this.since += Math.max(0, dt);
    if (before < BITE.at && this.since >= BITE.at) {
      this.left = Math.max(0, this.left - 1);
      return "bitten";
    }
    if (this.since < BITE.time) return null;
    this.since = null;
    return this.left <= 0 ? "finished" : null;
  }

  /**
   * The treat is put away in the middle of a bite: the bite stops where it was, taken or not. "finished" if that
   * leaves nothing of it, as when it is put away straight after its last bite.
   */
  cancel(): TreatStep {
    if (this.since === null) return null;
    this.since = null;
    return this.left <= 0 ? "finished" : null;
  }

  /** How far up at the mouth the treat is, 0 (held out) to 1 (at the mouth), easing up and back down. */
  get raised(): number {
    return raisedAt(this.since);
  }
}

/** How far up at the mouth a treat is `since` seconds into a bite (null: none under way), 0 to 1. */
export function raisedAt(since: number | null): number {
  if (since === null) return 0;
  if (since < BITE.raise) return smooth(since / BITE.raise);
  if (since < BITE.lower) return 1;
  return 1 - smooth((since - BITE.lower) / (BITE.time - BITE.lower));
}

function smooth(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}
