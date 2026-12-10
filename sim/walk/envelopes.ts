/**
 * A hunt for red envelopes hidden about the walk, as in Roblox's "Find the..." games: the world says where they hang
 * (WalkToPlane.hidingSpots), each turning slowly and bobbing, and the walker takes one by touching it, as a part's
 * Touched event fires in Roblox when a character's body meets it. Each holds a blessing of the kind printed on the red
 * envelopes given in China at the New Year and at weddings (hongbao, 红包), shown as it is found, with how many are
 * found of how many there are. What is found is kept between visits, in the browser's storage, as a Roblox game keeps
 * a player's finds; the pause menu can hide them all again. Finding the last wins a badge (badges.ts).
 *
 * The walk (sim/walk/session.ts) says where the walker is and draws the envelopes (envelopeView.ts); this keeps
 * count. Plain arithmetic, so the checks run it without a browser (tools/sim-verify/flight-check.mjs): it imports
 * nothing at run time.
 */
import type { WalkHidingSpot } from "../core/types";
import type { BadgeStore } from "./badges";

/** An envelope, its size and how it moves. Metres, seconds and radians. */
export const ENVELOPE = {
  /** Its size: a little over twice a real one's, as everything the cone-and-ball people hold is larger than life. */
  width: 0.2,
  height: 0.32,
  thick: 0.012,
  /** How far it bobs above and below its spot, how long a bob takes, and how fast it turns about the upright. */
  bob: 0.06,
  bobTime: 2.4,
  spin: 1.1,
  /**
   * How near the walker must come to take it: within this of their body, which is taken as an upright cylinder as
   * wide as the room they need (WALK.radius) from their feet to the top of their head.
   */
  reach: 0.16,
  /**
   * Taken, it flies up this far over the walker's head (m), spinning faster and growing to `grow` times its size, for
   * `rising` seconds, and then pops, shrinking away over `popping` seconds.
   */
  rise: 1,
  grow: 1.25,
  rising: 0.45,
  popping: 0.15,
} as const;

/**
 * Someone near who sees an envelope found says so in a bubble: the nearest within `near` metres of the walker,
 * `after` seconds later.
 */
export const FIND_REACTIONS = {
  lines: ["Ooh, a red envelope!", "Lucky you!", "Good fortune to you!", "You found one!", "Gōngxǐ! Congratulations!"],
  near: 12,
  after: 0.6,
} as const;

/** A blessing as printed on a red envelope: in characters, in pinyin, and what it wishes. */
export interface Blessing {
  hanzi: string;
  pinyin: string;
  meaning: string;
}

/**
 * The blessings, in the order spots are given them. One that fits a place goes to the first spot left whose name
 * says it is there (`where`): a higher step on the stairs, a safe journey and a long flight by the plane's way out.
 * The rest go in order.
 */
export const BLESSINGS: readonly (Blessing & { where?: RegExp })[] = [
  { hanzi: "一路平安", pinyin: "yī lù píng ān", meaning: "A safe journey all the way", where: /passage|plane|arch/i },
  { hanzi: "步步高升", pinyin: "bù bù gāo shēng", meaning: "Higher with every step", where: /stair|step|landing/i },
  { hanzi: "恭喜发财", pinyin: "gōng xǐ fā cái", meaning: "Wishing you prosperity" },
  { hanzi: "万事如意", pinyin: "wàn shì rú yì", meaning: "May everything go as you wish" },
  { hanzi: "心想事成", pinyin: "xīn xiǎng shì chéng", meaning: "May your wishes come true" },
  { hanzi: "身体健康", pinyin: "shēn tǐ jiàn kāng", meaning: "Good health to you" },
  { hanzi: "鹏程万里", pinyin: "péng chéng wàn lǐ", meaning: "May you fly ten thousand li, as the roc does", where: /passage|plane|arch/i },
  { hanzi: "大吉大利", pinyin: "dà jí dà lì", meaning: "Great luck and great gain" },
  { hanzi: "平安喜乐", pinyin: "píng ān xǐ lè", meaning: "Peace and joy" },
  { hanzi: "吉祥如意", pinyin: "jí xiáng rú yì", meaning: "Good fortune, as you wish it" },
  { hanzi: "年年有余", pinyin: "nián nián yǒu yú", meaning: "Plenty, year after year" },
  { hanzi: "福星高照", pinyin: "fú xīng gāo zhào", meaning: "May the star of fortune shine on you" },
];

/** An envelope as the page lists it: where it hangs and what that place is called, its blessing, and whether it is found. */
export interface EnvelopeView {
  name: string;
  position: readonly [number, number, number];
  blessing: Blessing;
  found: boolean;
}

/** An envelope just found: which, where, its blessing, and how many are found now of how many there are. */
export interface EnvelopeFind {
  index: number;
  name: string;
  blessing: Blessing;
  count: number;
  total: number;
}

/** Where an envelope hangs at a moment: its middle (m), how far it is turned about the upright (radians) and how big it is (1 whole, 0 gone). */
export interface EnvelopePose {
  x: number;
  y: number;
  z: number;
  turn: number;
  size: number;
}

export class EnvelopeHunt {
  private readonly spots: readonly WalkHidingSpot[];
  private readonly store: BadgeStore | null;
  /** Each spot's key in storage (its name, numbered where two share one) and its blessing. */
  private readonly keys: readonly string[];
  private readonly blessings: readonly Blessing[];
  /** The keys found, on this visit or an earlier one, among every key ever kept (a world's spots may change). */
  private readonly found = new Set<string>();
  /** When each envelope taken on this visit was taken (s, on the clock `touch` is given). */
  private readonly takenAt = new Map<number, number>();

  constructor(spots: readonly WalkHidingSpot[], store: BadgeStore | null) {
    this.spots = spots;
    this.store = store;
    const seen = new Map<string, number>();
    this.keys = spots.map((spot) => {
      const times = seen.get(spot.name) ?? 0;
      seen.set(spot.name, times + 1);
      return times === 0 ? spot.name : `${spot.name} #${times + 1}`;
    });
    this.blessings = blessingsFor(spots);
    for (const key of read(store)) this.found.add(key);
  }

  /** How many envelopes there are. */
  get total(): number {
    return this.spots.length;
  }

  /** How many of them are found. */
  get count(): number {
    let count = 0;
    for (const key of this.keys) if (this.found.has(key)) count++;
    return count;
  }

  /** True once envelope `index` is found, on this visit or an earlier one. */
  isFound(index: number): boolean {
    return this.found.has(this.keys[index]);
  }

  /**
   * Where envelope `index` is at time `time` (s): bobbing and turning at its spot, each in its own time, or once
   * taken flying up over the walker's head, spinning faster and growing, and then popping. Null when there is nothing
   * of it to draw (found on an earlier visit, or taken a while ago). Writes into `out`.
   */
  pose(index: number, time: number, out: EnvelopePose): EnvelopePose | null {
    const spot = this.spots[index];
    if (!spot) return null;
    const takenAt = this.takenAt.get(index);
    if (takenAt === undefined && this.isFound(index)) return null;
    const phase = index * 2.39996;
    out.x = spot.position[0];
    out.y = spot.position[1] + ENVELOPE.bob * Math.sin((time / ENVELOPE.bobTime) * Math.PI * 2 + phase);
    out.z = spot.position[2];
    out.turn = time * ENVELOPE.spin + phase;
    out.size = 1;
    if (takenAt !== undefined) {
      const age = time - takenAt;
      if (age >= ENVELOPE.rising + ENVELOPE.popping) return null;
      // Up fast and slowing, as if tossed.
      const up = 1 - (1 - Math.min(1, age / ENVELOPE.rising)) ** 3;
      out.y += ENVELOPE.rise * up;
      out.turn += 5 * Math.PI * up;
      const pop = Math.max(0, (age - ENVELOPE.rising) / ENVELOPE.popping);
      out.size = (1 + (ENVELOPE.grow - 1) * up) * (1 - pop * pop);
    }
    return out;
  }

  /**
   * The walker stands with their feet at (x, y, z), at time `time` (s): an envelope they touch is found and taken.
   * Returns it, or null; one at a time, the nearest first.
   */
  touch(x: number, y: number, z: number, time: number, radius: number, height: number): EnvelopeFind | null {
    let best = -1;
    let nearest = Infinity;
    const reach = radius + ENVELOPE.reach;
    for (let i = 0; i < this.spots.length; i++) {
      if (this.isFound(i)) continue;
      const [ex, ey, ez] = this.spots[i].position;
      if (ey < y - ENVELOPE.reach || ey > y + height + ENVELOPE.reach) continue;
      const across = Math.hypot(ex - x, ez - z);
      if (across > reach || across >= nearest) continue;
      nearest = across;
      best = i;
    }
    if (best < 0) return null;
    this.found.add(this.keys[best]);
    this.takenAt.set(best, time);
    this.keep();
    return { index: best, name: this.spots[best].name, blessing: this.blessings[best], count: this.count, total: this.total };
  }

  /** Where envelope `index` hangs (m, world space). */
  spotOf(index: number): readonly [number, number, number] {
    return this.spots[index].position;
  }

  /** Seconds since envelope `index` was taken at time `time` (s), if it was taken on this visit; null if not. */
  takenFor(index: number, time: number): number | null {
    const at = this.takenAt.get(index);
    return at === undefined ? null : time - at;
  }

  /** Hides every envelope again, found or not, for the hunt to start over; what was found is forgotten. */
  reset(): void {
    this.found.clear();
    this.takenAt.clear();
    this.keep();
  }

  /** Every envelope, in the world's order. */
  list(): EnvelopeView[] {
    return this.spots.map((spot, i) => ({ name: spot.name, position: spot.position, blessing: this.blessings[i], found: this.isFound(i) }));
  }

  private keep(): void {
    if (!this.store) return;
    try {
      this.store.save(JSON.stringify({ found: [...this.found] }));
    } catch {
      // A browser that keeps nothing still has the envelopes found on this visit.
    }
  }
}

/** Each spot's blessing: one that fits where it hangs first, then the rest in order (BLESSINGS). */
function blessingsFor(spots: readonly WalkHidingSpot[]): Blessing[] {
  const given: (Blessing | null)[] = spots.map(() => null);
  const used = new Set<number>();
  BLESSINGS.forEach((blessing, b) => {
    if (!blessing.where) return;
    const at = spots.findIndex((spot, i) => given[i] === null && blessing.where?.test(spot.name));
    if (at < 0) return;
    given[at] = blessing;
    used.add(b);
  });
  let next = 0;
  return given.map((blessing) => {
    if (blessing) return plain(blessing);
    while (used.has(next % BLESSINGS.length) && used.size < BLESSINGS.length) next++;
    const pick = BLESSINGS[next % BLESSINGS.length];
    used.add(next % BLESSINGS.length);
    next++;
    return plain(pick);
  });
}

function plain(blessing: Blessing): Blessing {
  return { hanzi: blessing.hanzi, pinyin: blessing.pinyin, meaning: blessing.meaning };
}

/** The keys `store` holds as found, leaving out anything it holds that is not one. */
function read(store: BadgeStore | null): string[] {
  if (!store) return [];
  try {
    const text = store.load();
    if (!text) return [];
    const found: unknown = (JSON.parse(text) as { found?: unknown }).found;
    return Array.isArray(found) ? found.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}
