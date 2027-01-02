/**
 * Badges for things done on a visit to the gate, for the relics found in every level and for the last course of the game, as a Roblox experience awards them: each is won once and kept
 * (here in the browser's storage, as Roblox keeps them on the player's account), and winning one puts up Roblox's
 * notification, "Badge Awarded", at the bottom right for five seconds (drawn by the page, components/sim/FlightHud.tsx).
 *
 * The walk (sim/walk/session.ts) says what happens and awards them, and the page those for a level's relics
 * (sim/flight/relics.ts); this keeps count. Plain arithmetic, so the checks
 * run it without a browser (tools/sim-verify/flight-check.mjs): it imports nothing at run time.
 */

/** Every badge there is, in the order the pause menu lists them. */
export const BADGES = [
  { id: "welcome", name: "Welcome to Heaven's Gate", description: "Set off on a visit to the gate." },
  { id: "ticket", name: "Ticket Holder", description: "Take a ticket at the booth." },
  { id: "friends", name: "Making Friends", description: "Say hello in the chat and have someone say hello back." },
  { id: "chatterbox", name: "Chatterbox", description: "Talk with everyone who has a ?, ! or $ over their head." },
  { id: "showoff", name: "Show-Off", description: "Play all seven emotes." },
  { id: "highground", name: "High Ground", description: "Stand on top of a lantern, a table or someone's head." },
  { id: "paperpilot", name: "Paper Pilot", description: "Jump and throw a paper plane out of Heaven's Gate, over the valley." },
  { id: "incense", name: "Incense Offering", description: "Offer incense at the bronze burner on the plaza." },
  { id: "petcat", name: "Purrfect Friends", description: "Pet your cat when it sits down beside you." },
  { id: "fortune", name: "Good Fortune", description: "Find every red envelope hidden round the gate." },
  { id: "kite", name: "High Flyer", description: "Fly your kite twenty metres above your hand." },
  { id: "sweettooth", name: "Sweet Tooth", description: "Eat a whole tanghulu and a whole sweet potato." },
  { id: "monkeybusiness", name: "Monkey Business", description: "Have a treat snatched from your hand by a macaque." },
  { id: "redlight", name: "Red Light, Green Light", description: "Win a round on the stairs: reach the top without being seen moving." },
  { id: "postcard", name: "Wish You Were Here", description: "Take a capture with Heaven's Gate in the picture." },
  { id: "aboard", name: "Cleared for Takeoff", description: "Board the plane at the top of the stairs." },
  { id: "speedrun", name: "Speedrunner", description: "Board the plane within 20 seconds of setting off." },
  { id: "dragon", name: "Dragon Rider", description: "Fly the dragon." },
  { id: "luckyrun", name: "Lucky Run", description: "Catch every red envelope in the air in one run." },
  { id: "lanterns", name: "Lamplighter", description: "Find all eight paper lanterns hidden in Zhangjiajie." },
  { id: "cairns", name: "Waymarker", description: "Find all eight cairns hidden in Red Canyon." },
  { id: "idols", name: "Fire Keeper", description: "Find all eight obsidian idols hidden on the volcano." },
  { id: "floats", name: "Beachcomber", description: "Find all eight glass floats hidden in the ocean." },
  { id: "flags", name: "High Pass", description: "Find all eight prayer flags hidden on the glacier." },
  { id: "bells", name: "Eight Bells", description: "Find all eight ship’s bells hidden round Iron Sound." },
  { id: "finale", name: "Last Light", description: "Finish The Flagship, the last course of the game." },
] as const;

export type BadgeId = (typeof BADGES)[number]["id"];
export type Badge = (typeof BADGES)[number];

/** Whose awards they are, as Roblox's notification names the experience's creator: the site's owner. */
export const CREATOR = "Caden";

/** What the notification says, in Roblox's words for it, the player being "You". */
export function awardText(badge: Badge): string {
  return `You won ${CREATOR}'s "${badge.name}" award!`;
}

/** The most seconds from the walker's first step to boarding that win "Speedrunner". */
export const SPEEDRUN_TIME = 20;

/** What they are kept under in the browser. */
export const BADGES_KEY = "fly:badges";

/** Where the badges won are kept between visits: the browser's storage, or anything else that holds a string. */
export interface BadgeStore {
  load(): string | null;
  save(text: string): void;
}

/** A badge as the page lists it: won or not, and when (ms since 1970), as Roblox's badge list shows it. */
export interface BadgeView {
  id: BadgeId;
  name: string;
  description: string;
  won: boolean;
  at: number | null;
}

export class Badges {
  private readonly store: BadgeStore | null;
  private readonly onWon: (badge: Badge) => void;
  private readonly won = new Map<BadgeId, number>();
  /** Who has been talked with, which emotes played, and which treats eaten up, on this visit. */
  private readonly talked = new Set<number>();
  private readonly emoted = new Set<string>();
  private readonly eaten = new Set<string>();

  /** `onWon` hears of each badge as it is won, never of one won before (on an earlier visit or just now). */
  constructor(store: BadgeStore | null, onWon: (badge: Badge) => void = () => {}) {
    this.store = store;
    this.onWon = onWon;
    for (const [id, at] of read(store)) this.won.set(id, at);
  }

  has(id: BadgeId): boolean {
    return this.won.has(id);
  }

  /** Awards badge `id` at time `now` (ms since 1970), unless it has been won already. True if it is won now. */
  award(id: BadgeId, now = Date.now()): boolean {
    if (this.won.has(id)) return false;
    const badge = BADGES.find((each) => each.id === id);
    if (!badge) return false;
    // Another tab may have kept some since: those are kept too, each from when it was first won.
    for (const [other, at] of read(this.store)) this.won.set(other, Math.min(at, this.won.get(other) ?? at));
    if (this.won.has(id)) return false;
    this.won.set(id, now);
    this.keep();
    this.onWon(badge);
    return true;
  }

  /** The walker has talked with voice `voice`, one of `everyone` people who can be talked with: all of them wins "Chatterbox". */
  talkedWith(voice: number, everyone: number): void {
    this.talked.add(voice);
    if (everyone > 0 && this.talked.size >= everyone) this.award("chatterbox");
  }

  /** The walker has eaten every bite of treat `treat`, one of `every` kinds there are: all of them wins "Sweet Tooth". */
  ate(treat: string, every: number): void {
    this.eaten.add(treat);
    if (every > 0 && this.eaten.size >= every) this.award("sweettooth");
  }

  /** The walker has played emote `emote`, one of `every` there are: all of them wins "Show-Off". */
  played(emote: string, every: number): void {
    this.emoted.add(emote);
    if (every > 0 && this.emoted.size >= every) this.award("showoff");
  }

  /** Every badge, in order, won or not. */
  list(): BadgeView[] {
    return BADGES.map((badge) => ({ ...badge, won: this.won.has(badge.id), at: this.won.get(badge.id) ?? null }));
  }

  private keep(): void {
    if (!this.store) return;
    try {
      this.store.save(JSON.stringify({ won: Object.fromEntries(this.won) }));
    } catch {
      // A browser that keeps nothing (a private window that is full, say) still has the badges for this visit.
    }
  }
}

/** The badges `store` holds, leaving out anything it holds that is not one. */
function read(store: BadgeStore | null): [BadgeId, number][] {
  if (!store) return [];
  try {
    const text = store.load();
    if (!text) return [];
    const won: unknown = (JSON.parse(text) as { won?: unknown }).won;
    if (typeof won !== "object" || won === null) return [];
    return Object.entries(won).filter((entry): entry is [BadgeId, number] => BADGES.some((badge) => badge.id === entry[0]) && Number.isFinite(entry[1]));
  } catch {
    return [];
  }
}
