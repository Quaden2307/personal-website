/**
 * What there is to find and to fly through in the volcano away from its courses: the relics (sim/flight/relics.ts) and what a
 * run of Close Call gives a bonus for (sim/flight/closeCall.ts). Plain data, as the leaderboard's server reads it too.
 *
 * Each stands on the rock. All of it is laid out for the baked rock: after a bake, `npm run sim:flight-check` says what no longer
 * fits. An id never changes once published: what a pilot has found is kept by it.
 */
import type { CloseCallRun } from "../../flight/closeCall";
import type { RelicSet } from "../../flight/relics";

export const RELICS: RelicSet = {
  kind: "idol",
  name: "obsidian idol",
  plural: "obsidian idols",
  badge: "idols",
  spots: [
    { id: "crater", position: [1, 380.8, -425], where: "on a ledge inside the crater" },
    { id: "rim", position: [1, 533.5, -530], where: "on the crater's northern rim" },
    { id: "tube", position: [937, 118.2, -264], where: "in the lava tube" },
    { id: "arch", position: [-1236, 97.3, 852], where: "on top of the south-western arch" },
    { id: "islet", position: [1749, 81, 510], where: "on the islet off the east coast" },
    { id: "headland", position: [-122, 27.9, -1961], where: "on the northern headland" },
    { id: "cove", position: [-1800, 52.9, 400], where: "on the rock in the western cove" },
    { id: "flank", position: [-1183, 127.5, -410], where: "on the western flank" },
  ],
};

export const CLOSE_CALL: CloseCallRun = {
  id: "volcano/close-call",
  name: "Close Call",
  water: 0,
  features: [
    { id: "west-arch", name: "The West Arch", points: 600, position: [-1735, 37, 40], heading: 0.12, wide: 52, high: 39 },
    { id: "south-west-arch", name: "The South-West Arch", points: 600, position: [-1230, 34, 842], heading: -0.86, wide: 48, high: 35 },
    { id: "north-arch", name: "The North Arch", points: 600, position: [560, 39, -1830], heading: 1.25, wide: 52, high: 41 },
    { id: "tube", name: "The Lava Tube", points: 1200, position: [960, 132, -180], heading: -0.34, wide: 46, high: 27 },
  ],
};
