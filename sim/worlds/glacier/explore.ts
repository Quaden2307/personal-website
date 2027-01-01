/**
 * What there is to find and to fly through in the glacier away from its courses: the relics (sim/flight/relics.ts) and what a
 * run of Close Call gives a bonus for (sim/flight/closeCall.ts). Plain data, as the leaderboard's server reads it too.
 *
 * Each stands on the ice or the rock. All of it is laid out for the baked rock: after a bake, `npm run sim:flight-check` says what no longer
 * fits. An id never changes once published: what a pilot has found is kept by it.
 */
import type { CloseCallRun } from "../../flight/closeCall";
import type { RelicSet } from "../../flight/relics";

export const RELICS: RelicSet = {
  kind: "flags",
  name: "string of prayer flags",
  plural: "prayer flags",
  badge: "flags",
  spots: [
    { id: "cave", position: [-140, 36.9, 660], where: "in the cave under the ice" },
    { id: "side-glacier", position: [851, 424.8, -990], where: "on the eastern side glacier" },
    { id: "basin", position: [-1350, 195.5, -600], where: "in the basin behind the western peaks" },
    { id: "berg", position: [336, 111.5, 1605], where: "on top of the arched iceberg" },
    { id: "snowfield", position: [0, 399.1, -1600], where: "out on the high snowfield" },
    { id: "pass", position: [-1125, 467.3, -1750], where: "on the north-western pass" },
    { id: "outlet", position: [30, 11.5, 2050], where: "where the lake runs out" },
    { id: "side-valley", position: [-803, 233.4, 559], where: "up the western side valley" },
  ],
};

export const CLOSE_CALL: CloseCallRun = {
  id: "glacier/close-call",
  name: "Close Call",
  // The frozen lake (LAKE in index.ts), as flat and as safe to skim as open water.
  water: 8,
  features: [
    { id: "east-arch", name: "The East Berg", points: 600, position: [330, 44, 1610], heading: 0.95, wide: 50, high: 38 },
    { id: "west-arch", name: "The West Berg", points: 600, position: [-380, 41, 1600], heading: 2.1, wide: 48, high: 35 },
    { id: "cave", name: "The Ice Cave", points: 1200, position: [-76, 67, 570], heading: -0.56, wide: 36, high: 29 },
  ],
};
