/**
 * Seats about the walk (WalkToPlane.seats), as Roblox's Seat parts are. A walker whose body comes into touch with
 * one, walking into its side or coming down on it in a jump, sits on it: put on the middle of its top and turned to
 * face the way it faces, as Roblox's seat welds a character to itself. Sitting, the keys move nothing; a jump gets
 * the walker up, and the seat they got up from then lets them be for SEAT.cooldown seconds, as Roblox's does ("seats
 * have a cooldown (currently 3 seconds) that is on a per-character per-seat basis"), while any other seat takes them
 * at once.
 *
 * Roblox seats a character as one of its parts first touches the seat (the seat's Touched event), so here too it is
 * coming into touch that seats the walker: one standing on a seat's top once its cooldown is over, or still up
 * against its side, stays standing until they leave it and come back. One who comes into touch with the jump held
 * down would be seated and jumped straight out again in Roblox; here they are not seated at all.
 *
 * Pure arithmetic, so flight-check sits on made-up seats with it; a step of walking among seats is motion.ts's
 * `stepAmongSeats`.
 */
import type { WalkSeat } from "../core/types";

/** The walker's body as seats feel it (WALK in motion.ts): an upright cylinder this round, from the feet this tall. */
export interface SeatedBody {
  radius: number;
  height: number;
}

/** How seats take the walker. Sizes in metres, times in seconds. */
export const SEAT = {
  /**
   * How near the walker's body must come to a seat to touch it. The floor keeps them off what stands on it a little
   * unevenly (it is felt for at eight places round the feet), so a few centimetres more than touching.
   */
  reach: 0.06,
  /** The feet touch a seat's top from this far above it: coming down onto it. */
  above: 0.05,
  /** How long a seat lets the walker be after they get up from it: Roblox's Seat cooldown. */
  cooldown: 3,
} as const;

/** How far the upright line through (x, z) is from `seat` across the ground (m): 0 over it. */
export function seatGap(seat: Readonly<WalkSeat>, x: number, z: number): number {
  const dx = x - seat.position[0];
  const dz = z - seat.position[2];
  const sin = Math.sin(seat.heading);
  const cos = Math.cos(seat.heading);
  // A sitter faces along (-sin, -cos), as a heading does, and their right hand points along (cos, -sin).
  const across = dx * cos - dz * sin;
  const along = -dx * sin - dz * cos;
  return Math.hypot(Math.max(0, Math.abs(across) - seat.halfWidth), Math.max(0, Math.abs(along) - seat.halfDepth));
}

/**
 * Whether the walker, their feet at (x, feet, z), touches `seat`: their body, an upright cylinder `body.radius` round
 * from their feet to `body.height` above them, comes within SEAT.reach of the seat, which stands up to its top.
 */
export function touchesSeat(seat: Readonly<WalkSeat>, x: number, feet: number, z: number, body: Readonly<SeatedBody>): boolean {
  const top = seat.position[1];
  if (feet > top + SEAT.above || feet + body.height < top) return false;
  return seatGap(seat, x, z) <= body.radius + SEAT.reach;
}

/** The seats about a walk, which of them the walker sits on, and which are letting them be for now. */
export class Seats {
  /** The seats, as the walk gives them. */
  readonly seats: readonly WalkSeat[];
  /** The seat the walker sits on (an index into `seats`), or null. */
  seated: number | null = null;
  /** Seconds of stepping so far, the clock the cooldowns are kept by. */
  private time = 0;
  /** Whether the walker touched each seat after the last step. */
  private readonly touching: boolean[];
  /** When each seat takes the walker again (`time`). */
  private readonly freeAt: number[];

  /** The walker's body, as the seats feel it. */
  private readonly body: SeatedBody;

  constructor(seats: readonly WalkSeat[], body: Readonly<SeatedBody>) {
    this.seats = seats;
    this.body = { radius: body.radius, height: body.height };
    this.touching = seats.map(() => false);
    this.freeAt = seats.map(() => -Infinity);
  }

  /**
   * One step of `dt` seconds, with the walker's feet now at (x, y, z): notes which seats they touch, and returns the
   * one they have just come into touch with that takes them, the nearest of any, if `free` (on foot and doing nothing
   * that keeps them standing) and they are not holding the jump down; they are then seated on it. Null otherwise, and
   * while they sit.
   */
  step(x: number, y: number, z: number, dt: number, free: boolean, jumpHeld: boolean): number | null {
    this.time += dt;
    let best: number | null = null;
    let bestGap = Infinity;
    for (let i = 0; i < this.seats.length; i++) {
      const seat = this.seats[i];
      const touching = touchesSeat(seat, x, y, z, this.body);
      const began = touching && !this.touching[i];
      this.touching[i] = touching;
      if (!began || !free || jumpHeld || this.seated !== null || this.time < this.freeAt[i]) continue;
      const gap = seatGap(seat, x, z);
      if (gap < bestGap) {
        best = i;
        bestGap = gap;
      }
    }
    if (best !== null) this.seated = best;
    return best;
  }

  /** Up from the seat, with a jump or otherwise: it lets them be for SEAT.cooldown seconds. */
  rise(): void {
    if (this.seated === null) return;
    this.freeAt[this.seated] = this.time + SEAT.cooldown;
    this.seated = null;
  }

  /** How long until seat `index` takes the walker again (s): 0 if it would now. */
  coolingFor(index: number): number {
    return Math.max(0, this.freeAt[index] - this.time);
  }

  /** As the visit starts again: nobody seated, nothing touched, every seat ready to take the walker. */
  reset(): void {
    this.seated = null;
    this.touching.fill(false);
    this.freeAt.fill(-Infinity);
  }
}
