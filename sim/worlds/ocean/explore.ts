/**
 * What there is to find and to fly through in the ocean away from its courses: the relics (sim/flight/relics.ts) and what a
 * run of Close Call gives a bonus for (sim/flight/closeCall.ts). Plain data, as the leaderboard's server reads it too.
 *
 * Each lies on the sea or on the rock. All of it is laid out for the baked rock: after a bake, `npm run sim:flight-check` says what no longer
 * fits. An id never changes once published: what a pilot has found is kept by it.
 */
import type { CloseCallRun } from "../../flight/closeCall";
import type { RelicSet } from "../../flight/relics";

export const RELICS: RelicSet = {
  kind: "float",
  name: "glass float",
  plural: "glass floats",
  badge: "floats",
  spots: [
    { id: "cave", position: [-915, 1.3, 165], where: "in the sea cave, near its skylight" },
    { id: "harbour", position: [840, 1.3, 720], where: "inside the harbour wall" },
    { id: "reef", position: [-296, 1.3, 1260], where: "in the water by the reef past the wreck" },
    { id: "lee", position: [300, 1.3, -700], where: "behind the lighthouse's island" },
    { id: "strait", position: [1440, 1.3, -690], where: "under the eastern cliffs" },
    { id: "summit", position: [-1498, 195.3, -1009], where: "on top of the north-western island" },
    { id: "tooth", position: [-124, 1.3, 400], where: "at the foot of the tooth of rock in the middle" },
    { id: "lighthouse", position: [339, 84.2, -1077], where: "on the lighthouse's headland" },
  ],
};

export const CLOSE_CALL: CloseCallRun = {
  id: "ocean/close-call",
  name: "Close Call",
  water: 0,
  features: [
    { id: "first", name: "The East Arch", points: 600, position: [1490, 31, 260], heading: 0.1, wide: 50, high: 33 },
    { id: "second", name: "The North-East Arch", points: 600, position: [1180, 35, -400], heading: 0.85, wide: 52, high: 37 },
    { id: "third", name: "The Low Arch", points: 600, position: [560, 28, -470], heading: 1.9, wide: 48, high: 29 },
    { id: "fourth", name: "The South Arch", points: 600, position: [700, 32, 1150], heading: -2.5, wide: 50, high: 34 },
    { id: "storm", name: "The Storm Arch", points: 600, position: [-1830, 40, 160], heading: 3.1, wide: 54, high: 42 },
    { id: "cave", name: "The Sea Cave", points: 1200, position: [-990, 25, -30], heading: 0.37, wide: 36, high: 27 },
  ],
};
