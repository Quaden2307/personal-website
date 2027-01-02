/**
 * What there is to find and to fly through in the warzone away from its courses: the relics (sim/flight/relics.ts) and what a
 * run of Close Call gives a bonus for (sim/flight/closeCall.ts). Plain data, as the leaderboard's server reads it too.
 *
 * Each relic stands on rock or sand. All of it is laid out for the baked land and the ships of ships.ts: after a change to either,
 * `npm run sim:flight-check` says what no longer fits. An id never changes once published: what a pilot has found is kept by it.
 */
import type { CloseCallRun } from "../../flight/closeCall";
import type { RelicSet } from "../../flight/relics";

export const RELICS: RelicSet = {
  kind: "bell",
  name: "ship’s bell",
  plural: "ship’s bells",
  badge: "bells",
  spots: [
    { id: "north-east-ledge", position: [1317, 140.4, -1492], where: "on a ledge of the north-eastern island" },
    { id: "south-west-ledge", position: [-1076, 61.9, 1629], where: "on a ledge of the south-western island" },
    { id: "north-arch", position: [824.5, 115.2, -1813], where: "on top of the northern arch" },
    { id: "west-shoulder", position: [-1644, 45.2, -771], where: "on a shoulder of the western island" },
    { id: "north-west-reef", position: [-947.5, 4.3, -1209], where: "on the north-western reef" },
    { id: "east-reef", position: [659.5, 4.2, -442], where: "on the sandbank east of the battle line" },
    { id: "atoll", position: [1512.5, 9.5, 1144], where: "on the far side of the lagoon" },
    { id: "east-slope", position: [1728, 120.6, -942], where: "on the last slope to the east" },
  ],
};

export const CLOSE_CALL: CloseCallRun = {
  id: "warzone/close-call",
  name: "Close Call",
  // The sea, as flat and as safe to skim wherever it is open.
  water: 0,
  features: [
    { id: "hangar", name: "The Hangar", points: 1200, position: [-1060, 24, 640], heading: 0, wide: 28, high: 14 },
    { id: "wreck", name: "The Wreck", points: 1000, position: [-640, 20, -430], heading: -0.62, wide: 44, high: 20 },
    { id: "masts", name: "Between the Masts", points: 800, position: [257, 55, -1230], heading: 0, wide: 31, high: 20 },
    { id: "west-arch", name: "The West Arch", points: 600, position: [-1500, 33, 980], heading: 0.35, wide: 48, high: 36 },
    { id: "north-arch", name: "The North Arch", points: 600, position: [830, 36, -1830], heading: 1.2, wide: 50, high: 39 },
  ],
};
