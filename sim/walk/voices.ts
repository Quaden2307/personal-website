/**
 * What the people about the walk say, in bubbles over their heads as Roblox's characters chat
 * (WalkToPlane.voices in sim/core/types.ts). Someone speaks as the walker comes near them, a line each time,
 * and not again until the walker has gone away and come back after a while: passers-by, not a crowd that talks
 * over itself. Only a couple of the people near the walker talk at once; anyone else near with something to say
 * waits for one of them to finish. Taking the ticket has whoever is near and has a ticket line say it at once,
 * as the ticket seller wishes the walker a good flight.
 *
 * The walker can chat too, as in Roblox (`chat`): what they type goes up in a bubble over their own head, and a
 * greeting, thanks or a goodbye is answered by whoever is near. A conversation with someone (sim/walk/talk.ts)
 * speaks through these bubbles too, and whoever the walker talks with says none of their passing lines meanwhile.
 *
 * Bubbles keep Roblox's bubble chat's rules (BubbleChatConfiguration's defaults): each stays up 15 s, and a
 * speaker's newer bubble comes in under their older ones, three at most, the oldest going. Where the page draws
 * them, and how they shrink to "..." far from the camera, is the walk session's part (sim/walk/session.ts).
 *
 * Plain arithmetic, so the checks run it without a browser (tools/sim-verify/flight-check.mjs): it imports
 * nothing at run time. The walk session moves it on, and the page draws the bubbles where the session says.
 */
import type { Vec3Tuple, WalkVoice } from "../core/types";

/** How near the walker comes before someone speaks, along the ground (m), where the world gives no reach of its own. */
export const VOICE_REACH = 4.5;
/** How much further off than their reach the walker must go before someone will speak to them again (m). */
export const VOICE_LEAVE = 3;
/** Once someone has spoken they keep quiet at least this long (s), however the walker comes and goes. */
export const VOICE_QUIET = 20;
/** How long a bubble stays up (s; Roblox's BubbleDuration), and how long it takes to come up and to fade at the end of that. */
export const BUBBLE_TIME = 15;
const BUBBLE_IN = 0.18;
const BUBBLE_OUT = 0.5;
/** The most people near the walker with a bubble up at once. */
export const MOST_TALKING = 2;
/** The most bubbles one speaker has up at once (Roblox's MaxBubbles), stacked newest at the bottom. */
export const MOST_EACH = 3;
/** The walker's own place among the speakers (Bubble.voice): what they type goes up in a bubble over their head. */
export const WALKER = -1;
/** The longest message the walker may send, in characters, as in Roblox's chat. */
export const CHAT_LONGEST = 200;
/** How long after the walker says something someone near answers (s), and the second to answer a greeting after them. */
export const ANSWER_AFTER = 0.9;
const SECOND_ANSWER = 0.8;
/** How near someone must be to answer the walker (m), or nearer than their own reach if that is longer. */
export const ANSWER_REACH = 6;

/**
 * What the walker may say that the people near them answer, and what they answer: a greeting (which the nearest
 * two answer), thanks and a goodbye (the nearest). Two who answer the same message answer differently.
 */
const ANSWERS: readonly { heard: RegExp; answers: readonly string[]; most: number }[] = [
  { heard: /\b(hi+|hello+|hey+|hiya|howdy|yo|sup|greetings|hallo|hola|bonjour|ni ?hao)\b|你好/i, answers: ["Hi!", "Hello!", "Hey there!", "Oh, hello!", "Hi there!"], most: 2 },
  { heard: /\b(thanks|thank you|thx|ty|tysm|cheers)\b|谢谢/i, answers: ["You're welcome!", "No problem!", "Any time!"], most: 1 },
  { heard: /\b(bye+|goodbye|cya|see ya|see you|farewell)\b|再见/i, answers: ["Bye!", "See you!", "Have a good flight!"], most: 1 },
];

/** A bubble that is up: who says it, what, where, and how long it has been up. */
export interface Bubble {
  /** A number new for every bubble, so the page can tell a new bubble from one it already shows. */
  id: number;
  /** Who says it: their place in the world's list of voices, or WALKER. */
  voice: number;
  text: string;
  /** The top of the speaker's head (world space). */
  head: Vec3Tuple;
  /** Seconds since it came up. */
  age: number;
}

/** How a bubble `age` seconds old is drawn: how much of it shows (0 to 1) and how big it is (it swells as it comes up). */
export function bubbleLook(age: number): { shown: number; size: number } {
  const coming = Math.min(1, age / BUBBLE_IN);
  const shown = Math.min(coming, (BUBBLE_TIME - age) / BUBBLE_OUT, 1);
  return { shown: Math.max(0, shown), size: 0.75 + 0.25 * (1 - (1 - coming) * (1 - coming)) };
}

/** What each voice knows about the walker. */
interface Hearer {
  /** The walker is within reach (until they go VOICE_LEAVE beyond it). */
  near: boolean;
  /** Seconds until they speak, or null with nothing to say. */
  wait: number | null;
  /** Until when they keep quiet (s, on this clock). */
  quietUntil: number;
  /** Which of their lines comes next, and which of their ticket lines. */
  line: number;
  ticketLine: number;
}

export class Voices {
  private readonly voices: readonly WalkVoice[];
  private readonly hearers: Hearer[];
  private readonly up: Bubble[] = [];
  /** Answers to the walker on their way: who, what, and in how many seconds. */
  private readonly answering: { voice: number; text: string; wait: number; greeting: boolean }[] = [];
  /** How many times someone has said hello back to the walker. */
  greeted = 0;
  private time = 0;
  private made = 0;
  private answered = 0;
  /** Whom the walker is talking with (`talkWith`), or null. */
  private talking: number | null = null;

  constructor(voices: readonly WalkVoice[]) {
    this.voices = voices;
    this.hearers = voices.map(() => ({ near: false, wait: null, quietUntil: -Infinity, line: 0, ticketLine: 0 }));
  }

  /** The bubbles up now, oldest first. */
  get bubbles(): readonly Bubble[] {
    return this.up;
  }

  /**
   * Moves on by `dt` seconds with the walker's feet at (x, z): whoever they have just come near speaks (after
   * their `after`, and once fewer than MOST_TALKING of the people near them are talking), and bubbles that have
   * had their time go.
   */
  update(x: number, z: number, ticket: boolean, dt: number): void {
    this.time += dt;
    for (let i = this.up.length - 1; i >= 0; i--) {
      this.up[i].age += dt;
      if (this.up[i].age >= BUBBLE_TIME) this.up.splice(i, 1);
    }
    for (let i = 0; i < this.answering.length; ) {
      const answer = this.answering[i];
      answer.wait -= dt;
      if (answer.wait > 0) {
        i++;
        continue;
      }
      this.answering.splice(i, 1);
      this.bubble(answer.voice, answer.text, this.voices[answer.voice].head);
      if (answer.greeting) this.greeted++;
    }
    for (let i = 0; i < this.voices.length; i++) {
      const voice = this.voices[i];
      const hearer = this.hearers[i];
      const reach = voice.reach ?? VOICE_REACH;
      const off = Math.hypot(x - voice.head[0], z - voice.head[2]);
      if (!hearer.near && off < reach) {
        hearer.near = true;
        if (this.time >= hearer.quietUntil) hearer.wait = voice.after ?? 0;
      } else if (hearer.near && off > reach + VOICE_LEAVE) {
        hearer.near = false;
        hearer.wait = null;
      }
      // In a conversation with the walker they keep to it.
      if (i === this.talking) hearer.wait = null;
      if (hearer.wait === null) continue;
      hearer.wait -= dt;
      if (hearer.wait <= 0 && this.talkingNear() < MOST_TALKING) this.say(i, ticket);
    }
  }

  /** How many of the people near the walker have a bubble up. */
  private talkingNear(): number {
    let count = 0;
    for (let i = 0; i < this.hearers.length; i++) if (this.hearers[i].near && this.up.some((bubble) => bubble.voice === i)) count++;
    return count;
  }

  /** The walker, at (x, z), has just taken the ticket: whoever is within reach and has a ticket line says it now. */
  ticketTaken(x: number, z: number): void {
    for (let i = 0; i < this.voices.length; i++) {
      const voice = this.voices[i];
      if (voice.ticketLines && Math.hypot(x - voice.head[0], z - voice.head[2]) < (voice.reach ?? VOICE_REACH)) this.say(i, true);
    }
  }

  /**
   * The walker, with their head at (x, y, z), says `text`: it goes up in a bubble over their head (Bubble.voice is
   * WALKER, and `head` where it was said: the page keeps it over the walker as they move), cut to CHAT_LONGEST
   * characters. A greeting, thanks or a goodbye is answered a moment later by the nearest within reach. Returns what
   * was said, or null for nothing but spaces.
   */
  chat(text: string, x: number, y: number, z: number): string | null {
    const said = text.replace(/\s+/g, " ").trim().slice(0, CHAT_LONGEST);
    if (said.length === 0) return null;
    this.bubble(WALKER, said, [x, y, z]);
    const kind = ANSWERS.find((answer) => answer.heard.test(said));
    if (!kind) return said;
    const near: { voice: number; off: number }[] = [];
    for (let i = 0; i < this.voices.length; i++) {
      const voice = this.voices[i];
      const off = Math.hypot(x - voice.head[0], z - voice.head[2]);
      if (off < Math.max(ANSWER_REACH, voice.reach ?? VOICE_REACH) && !this.answering.some((answer) => answer.voice === i)) near.push({ voice: i, off });
    }
    near.sort((a, b) => a.off - b.off);
    if (near.length === 0) return said;
    // Answers in turn through the list, from a place that moves on with each message and differs with who is nearest.
    const from = near[0].voice + this.answered++;
    near.slice(0, kind.most).forEach(({ voice }, nth) => {
      this.answering.push({ voice, text: kind.answers[(from + nth) % kind.answers.length], wait: ANSWER_AFTER + nth * SECOND_ANSWER, greeting: kind === ANSWERS[0] });
    });
    return said;
  }

  /**
   * Voice `voice` says `text` now, whoever is near and whatever they said last: a line of a conversation with the
   * walker (sim/walk/talk.ts).
   */
  speak(voice: number, text: string): void {
    this.bubble(voice, text, this.voices[voice].head);
  }

  /**
   * The walker, with their head at `head`, says `text` in a bubble, as their pick in a conversation does. Unlike what
   * they type in the chat nobody answers it here: whom they talk with answers it through `speak`.
   */
  walkerSays(text: string, head: Vec3Tuple): void {
    this.bubble(WALKER, text, head);
  }

  /**
   * The walker is talking with voice `voice` (sim/walk/talk.ts), or with null with nobody any more: they say none of
   * their passing lines while it lasts, and keep quiet for VOICE_QUIET after it.
   */
  talkWith(voice: number | null): void {
    if (this.talking !== null && this.talking !== voice) this.hearers[this.talking].quietUntil = this.time + VOICE_QUIET;
    this.talking = voice;
    if (voice !== null) this.hearers[voice].wait = null;
  }

  /** Takes every bubble down, as when the walker boards. Who has spoken stays quiet for their while. */
  hush(): void {
    this.up.length = 0;
    this.answering.length = 0;
    for (const hearer of this.hearers) hearer.wait = null;
  }

  /** As at the start of a visit: no bubbles, and everyone may speak to the walker again, from their first line. */
  reset(): void {
    this.up.length = 0;
    this.answering.length = 0;
    this.talking = null;
    for (const hearer of this.hearers) {
      hearer.near = false;
      hearer.wait = null;
      hearer.quietUntil = -Infinity;
      hearer.line = 0;
      hearer.ticketLine = 0;
    }
  }

  /** Voice `i` says their next line. */
  private say(i: number, ticket: boolean): void {
    const voice = this.voices[i];
    const hearer = this.hearers[i];
    hearer.wait = null;
    hearer.quietUntil = this.time + VOICE_QUIET;
    const fromTicket = ticket && voice.ticketLines !== undefined && voice.ticketLines.length > 0;
    const lines = fromTicket ? voice.ticketLines! : voice.lines;
    if (lines.length === 0) return;
    const text = fromTicket ? lines[hearer.ticketLine++ % lines.length] : lines[hearer.line++ % lines.length];
    this.bubble(i, text, voice.head);
  }

  /** Puts up a bubble for `voice` (or WALKER) under any of theirs still up; with MOST_EACH up already, their oldest goes. */
  private bubble(voice: number, text: string, head: Vec3Tuple): void {
    if (this.up.filter((bubble) => bubble.voice === voice).length >= MOST_EACH) this.up.splice(this.up.findIndex((bubble) => bubble.voice === voice), 1);
    this.up.push({ id: ++this.made, voice, text, head, age: 0 });
  }
}
