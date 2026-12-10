/**
 * Roblox's chat emotes for the walker: "/e wave", "/e point", "/e cheer", "/e laugh", "/e dance", "/e dance2" and
 * "/e dance3" ("/emote" works too), played by the cone-and-ball figure (sim/walk/figure.ts) as well as it can
 * without arms: a wave is a waggle of the head, a point a lean toward where the walker faces, a cheer two jumps,
 * a laugh a shake with the head thrown back; the first dance sways from side to side, the second twirls, the third
 * bounces. As in Roblox the dances go on until the walker moves or jumps, and the others play once. Besides those,
 * the figure plays two emotes of the walk's own that the chat does not: the three bows of an offering of incense at a
 * burner (WalkSession's offering), and bending down to stroke the walker's cat as it purrs.
 *
 * Plain arithmetic, so the checks run it without a browser (tools/sim-verify/flight-check.mjs): it imports nothing.
 * The walker plays emotes on their figure through an EmoteTrack (sim/walk/walker.ts), which keeps what was played
 * over the last moments, and a world may have its people join in a beat behind from the same track.
 */

/** Roblox's chat emotes, which the chat and the emote wheel play. */
export const EMOTES = ["wave", "point", "cheer", "laugh", "dance", "dance2", "dance3"] as const;
export type ChatEmote = (typeof EMOTES)[number];
/** Every emote the figure plays: Roblox's chat emotes, the bow of an offering of incense, and petting the cat. */
export const FIGURE_EMOTES = [...EMOTES, "bow", "pet"] as const;
export type Emote = (typeof FIGURE_EMOTES)[number];

/** What each emote is called where a person reads it, as on Roblox's emote wheel. */
export const EMOTE_NAMES: Readonly<Record<Emote, string>> = {
  wave: "Wave",
  point: "Point",
  cheer: "Cheer",
  laugh: "Laugh",
  dance: "Dance",
  dance2: "Dance 2",
  dance3: "Dance 3",
  bow: "Bow",
  pet: "Pet",
};

/**
 * Roblox's emote wheel: eight slots, the first at the top and the rest going round clockwise, holding the chat
 * emotes in order; the last is empty.
 */
export const WHEEL: readonly (ChatEmote | null)[] = [...EMOTES, null];

/**
 * The slot of the wheel that a pointer `x` across and `y` down from its middle points at (any units), or null
 * within `dead` of the middle.
 */
export function wheelSlot(x: number, y: number, dead: number): number | null {
  if (!(Math.hypot(x, y) >= dead) || (x === 0 && y === 0)) return null;
  // Clockwise from straight up, in eighths of a turn.
  const eighths = Math.round(Math.atan2(x, -y) / (Math.PI / 4));
  return ((eighths % WHEEL.length) + WHEEL.length) % WHEEL.length;
}

/** The emotes that people near the walker join in with, where the world has people who do. */
export const CATCHING: readonly ChatEmote[] = ["wave", "cheer", "dance", "dance2", "dance3"];

/**
 * The bow of an offering of incense, as visitors to a temple in China bow three times to its hall with their lit
 * sticks raised before planting them in the burner: a moment to turn to the burner first (s), then `count` bows of
 * `each` seconds, the figure leaning `lean` forward and nodding its head `nod` further at the bottom of each (radians),
 * going down over the first `down` of a bow, holding there, and coming up over its last `up`. The head stays a little
 * bowed (`bowed`) from first to last.
 */
export const BOW = { start: 0.3, count: 3, each: 0.9, lean: 0.3, nod: 0.38, bowed: 0.1, down: 0.4, up: 0.45 } as const;

/**
 * Petting the cat: a moment to turn to it first (s), then the figure bends to it over `bend` seconds, leaning `lean`
 * forward with its head nodded `nod` further down and the body squashed by `squash` of its height as if crouching,
 * the head tilted fondly to one side by `tilt` (radians), and strokes it, rocking forward and back by `stroke` `strokes`
 * times a second. It lasts as long as the cat purrs (PETTING.time in sim/walk/pet.ts).
 */
export const STROKE = { start: 0.3, bend: 0.45, length: 3.2, lean: 0.42, nod: 0.32, squash: 0.12, tilt: 0.16, strokes: 0.85, stroke: 0.08 } as const;

/** How long each emote plays (s): the dances go on until stopped. */
export const EMOTE_LENGTH: Readonly<Record<Emote, number>> = {
  wave: 2.4,
  point: 2.0,
  cheer: 2.0,
  laugh: 2.4,
  dance: Infinity,
  dance2: Infinity,
  dance3: Infinity,
  bow: BOW.start + BOW.count * BOW.each + 0.1,
  pet: STROKE.length,
};

/** How long an emote takes to come in at its start, and to go at its end or when stopped or replaced (s). */
export const EMOTE_EASE = 0.2;

/** How long a track keeps what was played after something else replaced it (s): longer than anyone lags behind. */
export const EMOTE_KEPT = 2;

/** How an emote moves the figure, on top of how it stands. Angles are radians. */
export interface EmotePose {
  /** Up off the floor (m). */
  rise: number;
  /** Turned about the vertical from the way the walker faces, to the left. */
  yaw: number;
  /** Rocked over to the figure's right. */
  roll: number;
  /** Leaned forward. */
  lean: number;
  /** The head rocked to its right, on top of the body. */
  headRoll: number;
  /** The head nodded forward (chin down); thrown back if less than zero. */
  headNod: number;
  /** Taller and thinner (more than zero) or squashed (less), as a share of the figure's height. */
  stretch: number;
}

export function stillPose(out: EmotePose = { rise: 0, yaw: 0, roll: 0, lean: 0, headRoll: 0, headNod: 0, stretch: 0 }): EmotePose {
  out.rise = out.yaw = out.roll = out.lean = out.headRoll = out.headNod = out.stretch = 0;
  return out;
}

/**
 * What a line typed in the chat asks for: an emote ("/e dance"), an emote command naming none of Roblox's
 * (`unknown`, the name asked for, empty for none), or null for anything else, which is said as chat.
 */
export function emoteCommand(text: string): { emote: ChatEmote } | { unknown: string } | null {
  const match = /^\s*\/(?:e|emote)(?:\s+(\S+))?\s*$/i.exec(text);
  if (!match) return null;
  const name = (match[1] ?? "").toLowerCase();
  return (EMOTES as readonly string[]).includes(name) ? { emote: name as ChatEmote } : { unknown: name };
}

/** True once a one-off emote has played to its end, `t` seconds in. */
export function emoteDone(emote: Emote, t: number): boolean {
  return t >= EMOTE_LENGTH[emote];
}

const TAU = Math.PI * 2;
const ease = (x: number) => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};
/** One hop of `height` metres over the stretch from `from` to `to` seconds: up and down again, nothing outside it. */
const hop = (t: number, from: number, to: number, height: number) => {
  const through = (t - from) / (to - from);
  return through <= 0 || through >= 1 ? 0 : 4 * height * through * (1 - through);
};

/**
 * Where an emote has the figure `t` seconds in, written into `out`. It comes in over EMOTE_EASE and a one-off goes
 * over its last EMOTE_EASE; once done it is still.
 */
export function emotePose(emote: Emote, t: number, out: EmotePose): EmotePose {
  stillPose(out);
  const length = EMOTE_LENGTH[emote];
  if (t < 0 || t >= length) return out;
  const amount = ease(t / EMOTE_EASE) * (Number.isFinite(length) ? ease((length - t) / EMOTE_EASE) : 1);
  switch (emote) {
    case "wave": {
      // A waggle of the head, the body rocking a little after it, as if waving with it.
      const beat = Math.sin(TAU * 1.5 * t);
      out.headRoll = 0.32 * beat * amount;
      out.roll = 0.07 * Math.sin(TAU * 1.5 * t - 0.6) * amount;
      out.headNod = -0.08 * amount;
      break;
    }
    case "point": {
      // A bob up, then a lean toward where the walker faces, head up, held.
      out.lean = 0.24 * amount;
      out.headNod = -0.22 * amount;
      out.rise = hop(t, 0, 0.35, 0.05);
      break;
    }
    case "cheer": {
      // Two jumps, stretching on the way up and squashing as they land, looking up.
      const first = hop(t, 0.12, 0.82, 0.32);
      const second = hop(t, 1.0, 1.7, 0.32);
      out.rise = first + second;
      const through = t < 0.91 ? (t - 0.12) / 0.7 : (t - 1.0) / 0.7;
      out.stretch = through > 0 && through < 1 ? 0.1 * Math.sin(through * TAU) : 0;
      out.headNod = -0.25 * amount;
      break;
    }
    case "laugh": {
      // A shake, quick and small, with the head thrown back.
      out.rise = 0.025 * Math.abs(Math.sin(TAU * 4 * t)) * amount;
      out.stretch = 0.03 * Math.sin(TAU * 8 * t) * amount;
      out.roll = 0.05 * Math.sin(TAU * 2 * t) * amount;
      out.headNod = -0.32 * amount;
      break;
    }
    case "dance": {
      // Swaying from foot to foot and turning with it, the head rocking against the body.
      const sway = Math.sin(TAU * 1.1 * t);
      out.roll = 0.16 * sway * amount;
      out.yaw = 0.35 * sway * amount;
      out.rise = 0.07 * Math.abs(sway) * amount;
      out.headRoll = -0.12 * sway * amount;
      break;
    }
    case "dance2": {
      // A twirl, leaning into it, bobbing twice each turn.
      out.yaw = TAU * 0.6 * t;
      out.roll = 0.12 * amount;
      out.rise = 0.05 * Math.abs(Math.sin(TAU * 1.2 * t)) * amount;
      out.headRoll = 0.1 * Math.sin(TAU * 1.2 * t) * amount;
      break;
    }
    case "dance3": {
      // Bouncing on the spot, squashing as the feet meet the floor, the head nodding with the beat.
      const beat = Math.sin(TAU * 2 * t);
      out.rise = 0.09 * Math.max(0, beat) * amount;
      out.stretch = 0.08 * beat * amount;
      out.headNod = 0.25 * beat * amount;
      break;
    }
    case "bow": {
      // Three bows, each down, a moment held, and up again more slowly, the body settling a little lower at the
      // bottom of each as if bending at the waist; the head stays a little bowed between them.
      const dip = bowDip(t);
      out.lean = BOW.lean * dip * amount;
      out.headNod = (BOW.bowed + BOW.nod * dip) * amount;
      out.stretch = -0.03 * dip * amount;
      break;
    }
    case "pet": {
      // Bent down to the cat once turned to it, stroking it with a rock forward and back, the head tilted fondly.
      const bent = ease((t - STROKE.start) / STROKE.bend) * amount;
      const stroke = Math.sin(TAU * STROKE.strokes * Math.max(0, t - STROKE.start - STROKE.bend));
      out.lean = (STROKE.lean + STROKE.stroke * stroke) * bent;
      out.headNod = STROKE.nod * bent;
      out.headRoll = STROKE.tilt * bent;
      out.stretch = -STROKE.squash * bent;
      break;
    }
  }
  return out;
}

/** How far down the bow is `t` seconds into it, 0 standing to 1 at the bottom of a bow (BOW). */
export function bowDip(t: number): number {
  const into = t - BOW.start;
  if (into <= 0 || into >= BOW.count * BOW.each) return 0;
  const through = (into % BOW.each) / BOW.each;
  return Math.min(ease(through / BOW.down), 1 - ease((through - (1 - BOW.up)) / BOW.up));
}

/** An angle brought within half a turn either way of none, so that easing it away turns the shorter way round. */
const shortest = (angle: number) => angle - TAU * Math.round(angle / TAU);

/**
 * How fast a figure turns back to face the way it did once an emote that turned it is stopped or replaced
 * (radians a second, on average): a twirl stopped half way round takes 0.7 s to face front again, rather than
 * whipping round in EMOTE_EASE.
 */
export const EMOTE_TURN_BACK = 4.5;

interface EmoteChange {
  /** The emote played from `at` on the track's clock, or null for none. */
  emote: Emote | null;
  at: number;
  /** Where the figure was as the change came, which eases away while the emote comes in: for the walker, and for
   * someone who joins in with only the CATCHING emotes. Turns are brought within half a turn. */
  left: EmotePose;
  leftJoining: EmotePose;
}

/**
 * The emotes played over the last moments: what was played from when, and where the figure was as each came.
 * Whenever an emote is stopped or another started, the figure eases from wherever it was over EMOTE_EASE (a turn
 * back the shorter way round, at EMOTE_TURN_BACK), so nothing snaps. Anyone joining in a beat behind asks where the
 * track had the figure that long ago, and so moves just as smoothly.
 */
export class EmoteTrack {
  /** Seconds since the track began, moved on by `advance`. */
  clock = 0;
  /** Each change, oldest first. */
  private readonly changes: EmoteChange[] = [];

  /** Plays `emote` from its start, again if it is playing already; null stops the one playing, if one is. */
  play(emote: Emote | null): void {
    if (emote === null && this.now() === null) return;
    const left = this.poseAt(this.clock, stillPose(), false);
    const leftJoining = this.poseAt(this.clock, stillPose(), true);
    left.yaw = shortest(left.yaw);
    leftJoining.yaw = shortest(leftJoining.yaw);
    this.changes.push({ emote, at: this.clock, left, leftJoining });
  }

  /** Moves the clock on by `dt` seconds, and forgets what nobody can still be playing. */
  advance(dt: number): void {
    this.clock += dt;
    while (this.changes.length > 1 && this.changes[1].at < this.clock - EMOTE_KEPT) this.changes.shift();
  }

  /** Forgets everything played: the figure stands still at once, as after being put somewhere. */
  clear(): void {
    this.changes.length = 0;
  }

  /** The emote playing now, or null: a one-off is over at its end, and a dance plays until it is stopped. */
  now(): Emote | null {
    const last = this.changes[this.changes.length - 1];
    return last && last.emote !== null && !emoteDone(last.emote, this.clock - last.at) ? last.emote : null;
  }

  /**
   * Where the emotes had the figure at `time` on the clock (now or earlier, back to EMOTE_KEPT ago), written into
   * `out`. `joining`: as someone who joins in with only the CATCHING emotes, and stands still through the others.
   */
  poseAt(time: number, out: EmotePose, joining = false): EmotePose {
    let index = this.changes.length - 1;
    while (index >= 0 && this.changes[index].at > time) index--;
    if (index < 0) return stillPose(out);
    const change = this.changes[index];
    const emote = change.emote !== null && (!joining || (CATCHING as readonly Emote[]).includes(change.emote)) ? change.emote : null;
    if (emote === null) stillPose(out);
    else emotePose(emote, time - change.at, out);
    const left = joining ? change.leftJoining : change.left;
    const since = time - change.at;
    const going = 1 - ease(since / EMOTE_EASE);
    out.rise += left.rise * going;
    out.roll += left.roll * going;
    out.lean += left.lean * going;
    out.headRoll += left.headRoll * going;
    out.headNod += left.headNod * going;
    out.stretch += left.stretch * going;
    out.yaw += left.yaw * (1 - ease(since / Math.max(EMOTE_EASE, Math.abs(left.yaw) / EMOTE_TURN_BACK)));
    return out;
  }
}
