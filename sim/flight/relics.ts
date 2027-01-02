/**
 * The relics: eight things hidden in every level, in places its courses never go, for a pilot in free flight to find.
 * Flying through the generous sphere round one finds it, once and for good: which are found is kept in the browser. The
 * world's data says where they are (sim/worlds/<world>/explore.ts) and nothing ever moves them.
 *
 * Only arithmetic: session.ts steps it with the flight, relicView.ts draws it. Nothing here touches the vehicle, and
 * nothing tells the page where an unfound one is.
 */
import type { Vec3Tuple } from "../core/types";
import type { BadgeId } from "../walk/badges";
import { awayFromPath, type RunStore } from "./envelopeRun";

export const RELIC = {
  /** How near the vehicle's path must pass a relic's middle to find it, metres. */
  reach: 18,
  /** From how far away one not found yet is heard, faintly and then less so, metres. */
  heard: 260,
} as const;

/** What a level's relics look like (relicView.ts). */
export type RelicKind = "lantern" | "cairn" | "idol" | "float" | "flags" | "bell";

/** How far below its middle a relic stands on the ground (m), or none for one that hangs. */
export const FOOT: Record<RelicKind, number> = { lantern: Infinity, cairn: 3, idol: 3, float: 1.4, flags: 3.6, bell: 3.3 };

export interface RelicSet {
  readonly kind: RelicKind;
  /** What one is called, and several. */
  readonly name: string;
  readonly plural: string;
  /** The badge for finding them all (sim/walk/badges.ts). */
  readonly badge: BadgeId;
  /** Each with an id that is never changed, its middle, and where that is, in words for after it is found. */
  readonly spots: readonly { readonly id: string; readonly position: Vec3Tuple; readonly where: string }[];
}

/** Where a level's finds are kept. */
export const relicsKey = (level: string) => `fly:relics:${level}`;

/** Which of a level's relics a kept text says are found. Whatever else it says is passed over. */
export function foundIn(set: RelicSet, text: string | null): boolean[] {
  let ids: unknown = null;
  try {
    ids = JSON.parse(text ?? "null");
  } catch {
    // Not what was put there: as if there were nothing.
  }
  return set.spots.map(({ id }) => Array.isArray(ids) && ids.includes(id));
}

export class RelicHunt {
  readonly set: RelicSet;
  /** For each relic, whether it is found. */
  readonly found: boolean[];
  count: number;
  private readonly store: RunStore | null;

  constructor(set: RelicSet, store: RunStore | null = null) {
    this.set = set;
    this.store = store;
    this.found = foundIn(set, store?.load() ?? null);
    this.count = this.found.filter(Boolean).length;
  }

  get complete(): boolean {
    return this.count === this.found.length;
  }

  /** One step of the flight, in which the vehicle went in a straight line from one point to the other: the relic it found, or -1. */
  step(fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number): number {
    const { spots } = this.set;
    for (let i = 0; i < spots.length; i++) {
      if (this.found[i]) continue;
      const at = spots[i].position;
      if (awayFromPath(at[0], at[1], at[2], fromX, fromY, fromZ, toX, toY, toZ) > RELIC.reach) continue;
      this.find(i);
      return i;
    }
    return -1;
  }

  /** How near the nearest relic not found yet is: 0 out of hearing, 1 at it. */
  nearness(x: number, y: number, z: number): number {
    let least: number = RELIC.heard;
    for (let i = 0; i < this.found.length; i++) {
      if (this.found[i]) continue;
      const at = this.set.spots[i].position;
      const dx = at[0] - x;
      const dy = at[1] - y;
      const dz = at[2] - z;
      least = Math.min(least, Math.sqrt(dx * dx + dy * dy + dz * dz));
    }
    return 1 - least / RELIC.heard;
  }

  private find(i: number): void {
    // Another tab may have found some meanwhile.
    foundIn(this.set, this.store?.load() ?? null).forEach((found, k) => (this.found[k] ||= found));
    this.found[i] = true;
    this.count = this.found.filter(Boolean).length;
    this.store?.save(JSON.stringify(this.set.spots.filter((_, k) => this.found[k]).map(({ id }) => id)));
  }
}
