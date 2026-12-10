/**
 * The walker's backpack, as Roblox's: the tools they carry, each in a slot of the hotbar along the bottom of the
 * screen, and the one they hold. The number keys 1 to 9 and 0 pick slots 1 to 10, and a slot's key again puts its
 * tool away; so do a click and a tap on the slot. On a controller the shoulder buttons step from one tool to the
 * next (LB back, RB on), stepping past either end puts the tool away, and so do both pressed at once. A tool comes
 * into the lowest empty slot. These are the rules of Roblox's own backpack (BackpackScript.lua in its core scripts).
 *
 * The walk (sim/walk/session.ts) fills it and says what holding each tool does; the page draws the hotbar
 * (components/sim/FlightHud.tsx). Plain arithmetic, so the checks run it without a browser
 * (tools/sim-verify/flight-check.mjs): it imports nothing at run time.
 */

/**
 * The tools there are: a paper plane to throw and a kite to fly, which every walker has (Roblox's StarterPack), the
 * ticket once taken, and a treat bought to eat (treats.ts): a tanghulu or a roast sweet potato, one at a time.
 */
export const TOOLS = [
  { id: "paperPlane", name: "Paper Plane", tip: "Throw it and watch it glide" },
  { id: "kite", name: "Kite", tip: "Fly it on the breeze; click to tug the line" },
  { id: "ticket", name: "Ticket", tip: "One seat on the plane at the gate" },
  { id: "tanghulu", name: "Tanghulu", tip: "Hawthorns candied in sugar; click to take a bite" },
  { id: "sweetPotato", name: "Sweet Potato", tip: "Roast and hot from the drum; click to take a bite" },
] as const;

export type Tool = (typeof TOOLS)[number];
export type ToolId = Tool["id"];

/**
 * How many slots the hotbar has: Roblox's ten, and on a phone (a touch screen under 1024 pixels wide) four. Roblox's
 * phone hotbar has three, with any more tools on an inventory screen opened from the top of the view; this backpack
 * has no such screen, and a walker carries four tools at most (the paper plane, the kite, the ticket and a treat), so
 * a phone shows a fourth slot in its place.
 */
export const HOTBAR_SLOTS = 10;
export const PHONE_HOTBAR_SLOTS = 4;
export const PHONE_WIDTH = 1024;

/** Both shoulder buttons pressed within this long of each other put the tool away, rather than step (s): Roblox's. */
export const BOTH_SHOULDERS = 0.06;

/** A slot as the page draws it: which it is (0 is the first), the key that picks it, its tool, and whether that is held. */
export interface SlotView {
  slot: number;
  key: string;
  tool: Tool;
  held: boolean;
}

/** The key that picks slot `slot` (0 is the first): 1 to 9, then 0 for the tenth. */
export function slotKey(slot: number): string {
  return slot < 9 ? String(slot + 1) : "0";
}

export class Backpack {
  private readonly slots: (ToolId | null)[];
  private holding: ToolId | null = null;
  /** The slot of the tool last held, which a shoulder button takes out again (Roblox's lastEquippedSlot). */
  private lastSlot: number | null = null;
  /** A shoulder button pressed and not yet acted on, while the other may still come: its way and when (s). */
  private pending: { way: 1 | -1; at: number } | null = null;
  /** Goes up at every change, so that the page knows to draw the hotbar again. */
  turn = 0;
  /** How many slots there are. */
  readonly size: number;

  constructor(size = HOTBAR_SLOTS) {
    this.size = size;
    this.slots = new Array<ToolId | null>(size).fill(null);
  }

  /** The tool held, or null. */
  get held(): ToolId | null {
    return this.holding;
  }

  has(id: ToolId): boolean {
    return this.slots.includes(id);
  }

  /** Puts tool `id` into the lowest empty slot, as Roblox does with a tool given. False if it is there already or no slot is empty. */
  add(id: ToolId): boolean {
    if (this.has(id)) return false;
    const slot = this.slots.indexOf(null);
    if (slot < 0) return false;
    this.slots[slot] = id;
    this.turn++;
    return true;
  }

  /** Takes tool `id` out of the backpack, and out of the walker's hand if they hold it. */
  remove(id: ToolId): boolean {
    const slot = this.slots.indexOf(id);
    if (slot < 0) return false;
    this.slots[slot] = null;
    if (this.holding === id) this.holding = null;
    this.turn++;
    return true;
  }

  /** Empties the backpack, as for a visit begun again. */
  clear(): void {
    this.slots.fill(null);
    this.holding = null;
    this.lastSlot = null;
    this.pending = null;
    this.turn++;
  }

  /** Slot `slot` picked, by its key or a click or a tap: its tool comes out, or goes away if it is the one held. True if anything changed. */
  select(slot: number): boolean {
    const id = this.slots[slot] ?? null;
    if (id === null) return false;
    if (this.holding === id) this.holding = null;
    else {
      this.holding = id;
      this.lastSlot = slot;
    }
    this.turn++;
    return true;
  }

  /** Takes tool `id` out into the walker's hand, as Roblox's Humanoid:EquipTool does: false if it is not in the backpack. */
  equip(id: ToolId): boolean {
    const slot = this.slots.indexOf(id);
    if (slot < 0) return false;
    if (this.holding !== id) {
      this.holding = id;
      this.lastSlot = slot;
      this.turn++;
    }
    return true;
  }

  /** Puts away the tool held. True if one was. */
  putAway(): boolean {
    if (this.holding === null) return false;
    this.holding = null;
    this.turn++;
    return true;
  }

  /**
   * A shoulder button pressed at time `at` (s): LB (`way` -1) or RB (1). It is acted on BOTH_SHOULDERS later (`tick`),
   * unless the other comes first, when the two together put the tool away, as in Roblox.
   */
  shoulder(way: 1 | -1, at: number): void {
    const pending = this.pending;
    if (pending && pending.way !== way && at - pending.at <= BOTH_SHOULDERS) {
      this.pending = null;
      this.putAway();
      return;
    }
    // A second press the same way before the first was acted on: the first goes now, and this one waits.
    if (pending) this.step(pending.way);
    this.pending = { way, at };
  }

  /** Acts on a shoulder button pressed long enough ago that the other is not coming (`shoulder`). Call it with the time now (s). */
  tick(now: number): void {
    const pending = this.pending;
    if (!pending || now - pending.at < BOTH_SHOULDERS) return;
    this.pending = null;
    this.step(pending.way);
  }

  /**
   * One step along the hotbar, as Roblox's shoulder buttons step: from the tool held to the next one `way`; past
   * either end the tool is put away. With nothing held, the tool held last comes out again, or else the first
   * from the end the step starts from.
   */
  step(way: 1 | -1): boolean {
    const size = this.slots.length;
    const held = this.holding === null ? -1 : this.slots.indexOf(this.holding);
    if (held >= 0) {
      let next = held + way;
      let pastEnd = false;
      const wrap = () => {
        if (next >= size) {
          next = 0;
          pastEnd = true;
        } else if (next < 0) {
          next = size - 1;
          pastEnd = true;
        }
      };
      wrap();
      while (this.slots[next] === null) {
        next += way;
        wrap();
      }
      if (pastEnd) {
        this.holding = null;
        this.lastSlot = null;
        this.turn++;
        return true;
      }
      return this.select(next);
    }
    if (this.lastSlot !== null && this.slots[this.lastSlot] !== null) return this.select(this.lastSlot);
    for (let i = 0; i < size; i++) {
      const slot = way === 1 ? i : size - 1 - i;
      if (this.slots[slot] !== null) return this.select(slot);
    }
    return false;
  }

  /** The slots with a tool in them, in order, as the hotbar shows them (Roblox's leaves out the empty ones). */
  views(): SlotView[] {
    const views: SlotView[] = [];
    this.slots.forEach((id, slot) => {
      const tool = TOOLS.find((each) => each.id === id);
      if (tool) views.push({ slot, key: slotKey(slot), tool, held: id === this.holding });
    });
    return views;
  }
}
