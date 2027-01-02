/**
 * What there is to find and to fly through in the canyon away from its courses: the relics (sim/flight/relics.ts) and what a
 * run of Close Call gives a bonus for (sim/flight/closeCall.ts). Plain data, as the leaderboard's server reads it too.
 *
 * Each stands on the rock. All of it is laid out for the baked rock: after a bake, `npm run sim:flight-check` says what no longer
 * fits. An id never changes once published: what a pilot has found is kept by it.
 */
import type { CloseCallRun } from "../../flight/closeCall";
import type { RelicSet } from "../../flight/relics";
import { WATER } from "./collision";

export const RELICS: RelicSet = {
  kind: "cairn",
  name: "cairn",
  plural: "cairns",
  badge: "cairns",
  spots: [
    { id: "west-arch", position: [-930, 125.2, 540], where: "under the arch on the western bench" },
    { id: "mesa", position: [1748, 549.5, 703], where: "on top of the eastern mesa" },
    { id: "butte", position: [-68, 428.5, -509], where: "on a shoulder of the broken butte over the river" },
    { id: "slot", position: [1055, 170.4, 130], where: "on the floor of the slot" },
    { id: "needle", position: [-40, 297, 1015], where: "on the lone rock beside the river" },
    { id: "bridge", position: [748, 269.6, 1359], where: "on the natural bridge" },
    { id: "north-west", position: [-1242, 150.4, -1200], where: "up the north-western side canyon" },
    { id: "east", position: [900, 141.7, -1150], where: "up the eastern side canyon" },
  ],
};

export const CLOSE_CALL: CloseCallRun = {
  id: "canyon/close-call",
  name: "Close Call",
  water: WATER,
  features: [
    { id: "bridge", name: "The Bridge", points: 600, position: [745, 168, 1352], heading: -0.9, wide: 46, high: 61 },
    { id: "window", name: "The Window", points: 600, position: [1118, 190, 745], heading: -0.12, wide: 42, high: 46 },
    { id: "slot", name: "The Slot", points: 1200, position: [1052, 316, 131], heading: 0.24, wide: 65, high: 147 },
    { id: "gate", name: "The Gate", points: 600, position: [722, 158, -362], heading: 1.2, wide: 46, high: 55 },
    { id: "river-arch", name: "The River Arch", points: 600, position: [-150, 66, -1196], heading: 0.95, wide: 72, high: 61 },
    { id: "west-arch", name: "The West Arch", points: 600, position: [-930, 171, 540], heading: 1, wide: 44, high: 51 },
  ],
};
