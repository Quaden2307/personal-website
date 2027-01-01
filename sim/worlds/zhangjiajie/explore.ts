/**
 * What there is to find and to fly through in Zhangjiajie away from its courses: the relics (sim/flight/relics.ts) and what a
 * run of Close Call gives a bonus for (sim/flight/closeCall.ts). Plain data, as the leaderboard's server reads it too.
 *
 * They hang in the air. All of it is laid out for the baked rock: after a bake, `npm run sim:flight-check` says what no longer
 * fits. An id never changes once published: what a pilot has found is kept by it.
 */
import type { CloseCallRun } from "../../flight/closeCall";
import type { RelicSet } from "../../flight/relics";

export const RELICS: RelicSet = {
  kind: "lantern",
  name: "paper lantern",
  plural: "paper lanterns",
  badge: "lanterns",
  spots: [
    { id: "gate-top", position: [35, 640, 2110], where: "over Heaven's Gate" },
    { id: "first-gap", position: [283, 261, 1319], where: "between two pillars near the gate" },
    { id: "far-gap", position: [304, 219, -1499], where: "deep in the north of the valley" },
    { id: "east-gap", position: [1024, 236, -996], where: "between the north-eastern pillars" },
    { id: "west-gap", position: [-1588, 203, 119], where: "at the western wall" },
    { id: "north-west", position: [-1091, 250, -1306], where: "between the north-western pillars" },
    { id: "east-wall", position: [1700, 243, -580], where: "under the eastern wall" },
    { id: "hollow", position: [580, 188, 362], where: "low among the trees in the east" },
  ],
};

export const CLOSE_CALL: CloseCallRun = {
  id: "zhangjiajie/close-call",
  name: "Close Call",
  features: [
    { id: "gate", name: "Heaven's Gate", points: 600, position: [36, 387, 2094], heading: 0.9948, wide: 18, high: 27 },
    { id: "west-split", name: "The Split", points: 500, position: [-750, 212, -704], heading: -2.75, wide: 28, high: 39 },
    { id: "middle-split", name: "The Narrows", points: 500, position: [-225, 188, 341], heading: -0.1, wide: 36, high: 47 },
    { id: "south-split", name: "The Twins", points: 500, position: [-695, 224, 706], heading: -0.79, wide: 38, high: 49 },
  ],
};
