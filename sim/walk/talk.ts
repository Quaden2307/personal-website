/**
 * Conversations with the people about the walk, as with Roblox's NPC Dialog (WalkVoice.dialog in
 * sim/core/types.ts), on the rules of the script Roblox runs them with (MainBotChatScript2 among its core scripts):
 *
 * - Someone with a dialog has a bubble over their head with a question mark in it (an exclamation mark for a quest,
 *   a dollar sign for a shop). A click on it starts the conversation if the walker is within 25 studs of them
 *   (Roblox's ConversationDistance), and says "You are too far away to chat!" if not. Here E (X on a controller)
 *   starts it too, from within 10 studs, as a Roblox prompt does.
 * - While it lasts every such bubble is hidden, and the one of whom it was with stays hidden 5 s after it ends.
 * - They open with their first line in a bubble over their head, and once the walker has had time to read it
 *   (`readingTime`) the walker's choices come up: four at most, and a goodbye after them.
 * - What the walker picks goes up in a bubble over their own head, and a second later the answer over the other's.
 *   Once that has been read the choices it leads to come up, and if it leads to none the conversation ends. The
 *   goodbye says goodbye and ends it at once.
 * - Going 25 studs away ends it ("Chat ended because you walked away"), and so do 15 s without a pick since it
 *   began or since the last pick ("Chat ended because you didn't reply").
 * - A choice may hand the walker something (WalkDialogChoice.gives), as a Roblox game hands a player a tool from a
 *   shop's DialogChoiceSelected: it is handed over as its answer is said, if the walk takes it (`give`). If not (the
 *   walker carries a treat already) the one talked with says HANDS_FULL instead, and that ends it.
 *
 * Plain arithmetic, so the checks run it without a browser (tools/sim-verify/flight-check.mjs): it imports nothing
 * at run time, and speaks through the walk's voices (sim/walk/voices.ts), whose bubbles the page draws. Distances
 * are between heads: the walker's and the one talked with's.
 */
import type { Vec3Tuple, WalkDialog, WalkDialogChoice, WalkGame, WalkTreat, WalkVoice } from "../core/types";
import type { Voices } from "./voices";

/** What the one talked with says, in place of their answer, when the walk will not take what a choice hands over (`Talk`'s `give`). */
export const HANDS_FULL = "You've still got one! Finish that first.";

/** How near someone the walker must be to start a conversation, and to go on with it (m): 25 studs, Roblox's ConversationDistance. */
export const TALK_REACH = 7;
/** How near someone the walker must be for E or X to talk to them (m): 10 studs, the reach of a Roblox prompt. */
export const TALK_NEAR = 2.8;
/** The most choices offered at once, besides the goodbye. */
export const MOST_CHOICES = 4;
/** What the goodbye says where the dialog gives no words of its own (Roblox's own words for it). */
export const GOODBYE = "Goodbye!";
/** How long after the walker says something the one they talk with answers it (s). */
export const ANSWER_WAIT = 1;
/** How long a conversation waits for a pick (s), from its start or from the last pick. */
export const REPLY_WAIT = 15;
/** How long the bubble over whoever a conversation was with stays hidden after it ends (s). */
export const TALK_AGAIN = 5;
/** The longest a line of a conversation should be (characters), so that its bubble stays small: as long as Roblox gives more time to read. */
export const LONGEST_LINE = 100;

/** How long the walker is given to read a line before their choices come up (s): 0.75 s, and 1.5 s for every 75 characters up to 100. */
export function readingTime(text: string): number {
  return 0.75 + (Math.min(text.length, 100) / 75) * 1.5;
}

/** How a conversation ended: the walker said goodbye, the last answer led nowhere further, they walked away, they did not reply, or the walk stopped it (boarding, starting again). */
export type TalkEnd = "goodbye" | "done" | "walkedAway" | "noReply" | "stopped";

/** What the page shows of a conversation. */
export interface TalkView {
  /** Whom it is with: their place in the world's list of voices. */
  voice: number;
  /** What the walker may say now, in order, while they may pick; null while a line is being said or read. */
  choices: readonly string[] | null;
  /** What the goodbye after the choices says. */
  goodbye: string;
  tone: NonNullable<WalkDialog["tone"]>;
}

/** What is wrong with a dialog, if anything: an empty line, too many choices, a line too long for a bubble. Empty if nothing. */
export function dialogProblems(dialog: WalkDialog): string[] {
  const problems: string[] = [];
  const line = (text: string, what: string) => {
    if (text.trim().length === 0) problems.push(`${what} is empty`);
    else if (text.length > LONGEST_LINE) problems.push(`${what} is ${text.length} characters long: "${text}"`);
  };
  const choices = (list: readonly WalkDialogChoice[], where: string) => {
    if (list.length > MOST_CHOICES) problems.push(`${where} offers ${list.length} choices, more than ${MOST_CHOICES}`);
    list.forEach((choice, n) => {
      line(choice.say, `${where} choice ${n + 1}`);
      line(choice.answer, `the answer to "${choice.say}"`);
      if (choice.goodbye !== undefined) line(choice.goodbye, `the goodbye after "${choice.say}"`);
      if (choice.choices) choices(choice.choices, `"${choice.say}"`);
    });
  };
  line(dialog.prompt, "the first line");
  if (dialog.goodbye !== undefined) line(dialog.goodbye, "the goodbye");
  choices(dialog.choices, "the first line");
  return problems;
}

export class Talk {
  private readonly voices: Voices;
  private readonly people: readonly WalkVoice[];
  /** Per voice: how much longer their bubble stays hidden after a conversation with them (s). */
  private readonly hidden: number[];
  /** Whom the walker is talking with, or null. */
  private voice: number | null = null;
  /** A line has been said and is being read (then the choices come up); the walker may pick; the walker's pick has been said and waits for its answer. */
  private stage: "reading" | "choosing" | "answering" = "reading";
  /** Seconds until the stage moves on (reading, answering). */
  private wait = 0;
  /** Seconds left to pick before the conversation ends unanswered. */
  private replyLeft = 0;
  /** What the walker may say next (all of it: only the first MOST_CHOICES are offered), and the goodbye after it. */
  private choices: readonly WalkDialogChoice[] = [];
  private goodbye = GOODBYE;
  /** The pick waiting for its answer. */
  private picked: WalkDialogChoice | null = null;
  /** Goes up by one whenever what the page shows of the conversation changes (`view`). */
  turn = 0;
  /** What the walk does with a treat a choice hands over (WalkDialogChoice.gives): true if the walker took it. */
  private readonly give: (treat: WalkTreat, voice: number) => boolean;
  /** What the walk does with a game a choice starts (WalkDialogChoice.starts). */
  private readonly play: (game: WalkGame, voice: number) => void;

  /**
   * `give` is what the walk does with a treat a choice hands over, as the answer is said: true if the walker took it.
   * Left out, nothing is ever taken. `start` is what it does with a game a choice starts, as the answer is said.
   */
  constructor(
    voices: Voices,
    people: readonly WalkVoice[],
    give: (treat: WalkTreat, voice: number) => boolean = () => false,
    start: (game: WalkGame, voice: number) => void = () => {},
  ) {
    this.voices = voices;
    this.people = people;
    this.hidden = people.map(() => 0);
    this.give = give;
    this.play = start;
  }

  /** Whom the walker is talking with (their place in the world's voices), or null. */
  get with(): number | null {
    return this.voice;
  }

  /** What the prompt to talk to voice `i` calls them, or null if it says only "Talk". */
  name(i: number): string | null {
    return this.people[i]?.dialog?.name ?? null;
  }

  /** Whether voice `i` shows a bubble to start a conversation: they have a dialog, the walker talks with nobody, and they have not just been talked with. */
  marked(i: number): boolean {
    const dialog = this.people[i]?.dialog;
    return dialog !== undefined && dialog.prompt.trim().length > 0 && this.voice === null && this.hidden[i] <= 0;
  }

  /** The nearest of those showing a bubble within TALK_NEAR of the walker's head at `head`, whom E would talk to, or null. */
  nearest(head: Vec3Tuple): number | null {
    let best: number | null = null;
    let bestOff = TALK_NEAR;
    for (let i = 0; i < this.people.length; i++) {
      if (!this.marked(i)) continue;
      const off = apart(head, this.people[i].head);
      if (off < bestOff) {
        best = i;
        bestOff = off;
      }
    }
    return best;
  }

  /**
   * The walker, with their head at `head`, starts a conversation with voice `i`, who opens with their first line.
   * "far" if the walker is TALK_REACH or more from them, and false if `i` shows no bubble to start one (`marked`).
   */
  start(i: number, head: Vec3Tuple): "started" | "far" | false {
    if (!this.marked(i)) return false;
    if (apart(head, this.people[i].head) >= TALK_REACH) return "far";
    const dialog = this.people[i].dialog!;
    this.voice = i;
    this.voices.talkWith(i);
    this.goodbye = GOODBYE;
    this.say(dialog.prompt, dialog.choices, dialog.goodbye);
    this.replyLeft = REPLY_WAIT;
    this.turn++;
    return "started";
  }

  /**
   * The walker, with their head at `head`, picks choice `n` of those offered (`view`), or the goodbye after them
   * with `n` one past the last. False if no choice is offered now.
   */
  pick(n: number, head: Vec3Tuple): boolean {
    if (this.voice === null || this.stage !== "choosing") return false;
    const offered = this.choices.slice(0, MOST_CHOICES);
    if (!Number.isInteger(n) || n < 0 || n > offered.length) return false;
    this.replyLeft = REPLY_WAIT;
    if (n === offered.length) {
      this.voices.walkerSays(this.goodbye, head);
      this.end("goodbye");
      return true;
    }
    const choice = offered[n];
    this.voices.walkerSays(choice.say.trim() || "...", head);
    this.picked = choice;
    this.stage = "answering";
    this.wait = ANSWER_WAIT;
    this.turn++;
    return true;
  }

  /**
   * Moves on by `dt` seconds with the walker's head at `head`: the answer to a pick, the choices once a line has been
   * read, and the end of a conversation the walker has walked away from or not replied to. Returns how the
   * conversation ended, if it ended here.
   */
  update(head: Vec3Tuple, dt: number): TalkEnd | null {
    for (let i = 0; i < this.hidden.length; i++) if (this.hidden[i] > 0) this.hidden[i] = Math.max(0, this.hidden[i] - dt);
    if (this.voice === null) return null;
    if (apart(head, this.people[this.voice].head) >= TALK_REACH) return this.end("walkedAway");
    this.replyLeft -= dt;
    if (this.replyLeft <= 0) return this.end("noReply");
    if (this.stage === "choosing") return null;
    this.wait -= dt;
    if (this.wait > 0) return null;
    if (this.stage === "answering") {
      const choice = this.picked!;
      this.picked = null;
      // Handed over as the answer is said; with the walker's hands full, told so, which leads nowhere further.
      if (choice.gives !== undefined && !this.give(choice.gives, this.voice)) this.say(HANDS_FULL, [], undefined);
      else {
        this.say(choice.answer, choice.choices ?? [], choice.goodbye);
        if (choice.starts !== undefined) this.play(choice.starts, this.voice);
      }
      return null;
    }
    // Read: the choices come up, or with none to offer the conversation is over.
    if (this.choices.length === 0) return this.end("done");
    this.stage = "choosing";
    this.turn++;
    return null;
  }

  /** Ends the conversation there is, if any, as boarding does. */
  stop(): void {
    if (this.voice !== null) this.end("stopped");
  }

  /** As at the start of a visit: no conversation, and every bubble up. The voices are started again with it. */
  reset(): void {
    this.voice = null;
    this.picked = null;
    this.stage = "reading";
    this.hidden.fill(0);
    this.turn++;
  }

  /** The conversation as the page shows it, or null with none. */
  view(): TalkView | null {
    if (this.voice === null) return null;
    return {
      voice: this.voice,
      choices: this.stage === "choosing" ? this.choices.slice(0, MOST_CHOICES).map((choice) => choice.say) : null,
      goodbye: this.goodbye,
      tone: this.people[this.voice].dialog?.tone ?? "neutral",
    };
  }

  /** The one talked with says `text`, which leads on to `choices` once read, with `goodbye` after them (left out, the goodbye offered before). */
  private say(text: string, choices: readonly WalkDialogChoice[], goodbye: string | undefined): void {
    this.voices.speak(this.voice!, text.trim() || "...");
    this.stage = "reading";
    this.wait = readingTime(text);
    this.choices = choices;
    this.goodbye = goodbye ?? this.goodbye;
  }

  private end(how: TalkEnd): TalkEnd {
    const voice = this.voice!;
    this.voice = null;
    this.picked = null;
    this.stage = "reading";
    // Not replying gives them back at once: Roblox's own timer has already let them go by then.
    this.hidden[voice] = how === "noReply" ? 0 : TALK_AGAIN;
    this.voices.talkWith(null);
    this.turn++;
    return how;
  }
}

/** How far apart two points are (m). */
function apart(a: Vec3Tuple, b: Vec3Tuple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
