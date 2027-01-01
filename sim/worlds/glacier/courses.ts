import type { Course, WorldBounds } from "../../core/types";

/** What the level is called: on its card, in the menus and in the pill at the top of the page. */
export const NAME = "Aurora Glacier";

/** How far out and how high it can be flown, here so that the leaderboard's server can have it without the world's three.js. */
export const BOUNDS: WorldBounds = { center: [0, 0], radius: 2400, ceiling: 620 };

/**
 * The glacier's courses, easiest first. Each is laid out for the ice of public/sim/glacier/: after a bake, check them
 * with `npm run sim:flight-check`. The first shows the level. The second rides a jet stream down and comes back through
 * the cave. The third goes close under the hanging ice, where there is always a way round on the open side, and home on the jet.
 * The bake hangs a lip of ice over each icefall (LIPS in tools/worldgen/glacier/shape.mjs): moving one asks for a rebake.
 */
export const COURSES: readonly Course[] = [
  {
    kind: "rings",
    id: "glacier/black-ice",
    name: "Black Ice",
    description: "Low over a frozen lake, through two icebergs, then up the glacier and along a crevasse.",
    difficulty: 1,
    start: { position: [640, 68, 1810], heading: 0.975 },
    medals: { gold: 69, silver: 84, bronze: 122 },
    gates: [
      { position: [500, 56, 1715], heading: 0.996, radius: 15 },
      { position: [330, 38, 1610], heading: 0.95, radius: 14 },
      { position: [60, 32, 1500], heading: 1.398, radius: 14 },
      { position: [-180, 34, 1510], heading: 1.803, radius: 14 },
      { position: [-380, 36, 1600], heading: 2.1, radius: 14 },
      { position: [-580, 44, 1600], heading: 0.86, radius: 15 },
      { position: [-610, 62, 1400], heading: -0.282, radius: 15 },
      { position: [-420, 110, 1180], heading: -0.739, radius: 15 },
      { position: [-180, 155, 930], heading: -0.655, radius: 15 },
      { position: [20, 195, 600], heading: -0.418, radius: 15 },
      { position: [104, 222, 320], heading: -0.065, radius: 15 },
      { position: [50, 174, -10], heading: 0.297, radius: 13 },
      { position: [-10, 204, -140], heading: 0.393, radius: 13 },
      { position: [-80, 285, -330], heading: 0.263, radius: 13 },
      { position: [-120, 376, -560], heading: -0.084, radius: 15 },
      { position: [0, 395, -900], heading: -0.339, radius: 16 },
    ],
  },
  {
    kind: "rings",
    id: "glacier/jet-stream",
    name: "Jet Stream",
    description: "Down the glacier on a river of fast air, then back up through the cave inside it.",
    difficulty: 2,
    start: { position: [-40, 500, -1420], heading: -3.009 },
    medals: { gold: 86, silver: 104, bronze: 150 },
    gates: [
      { position: [0, 490, -1120], heading: -3.028, radius: 18 },
      { position: [40, 490, -700], heading: -3.084, radius: 18 },
      { position: [50, 490, -200], heading: 3.132, radius: 18 },
      { position: [30, 470, 300], heading: 3.062, radius: 18 },
      { position: [-20, 300, 720], heading: -3.109, radius: 16 },
      { position: [60, 125, 1150], heading: -2.94, radius: 16 },
      { position: [120, 50, 1420], heading: 2.858, radius: 15 },
      { position: [-60, 46, 1600], heading: 1.629, radius: 14 },
      { position: [-262, 43, 1440], heading: 0.486, radius: 14 },
      { position: [-280, 40, 1190], heading: -0.047, radius: 13 },
      { position: [-240, 43, 950], heading: -0.231, radius: 13 },
      { position: [-182, 52, 760], heading: -0.403, radius: 13 },
      { position: [-76, 66, 570], heading: -0.562, radius: 13 },
      { position: [44, 80, 400], heading: -0.477, radius: 13 },
      { position: [104, 95, 230], heading: -0.075, radius: 13 },
      { position: [60, 150, 0], heading: 0.318, radius: 13 },
      { position: [-50, 243, -230], heading: 0.329, radius: 13 },
      { position: [-92, 323, -425], heading: 0.174, radius: 14 },
      { position: [-120, 405, -630], heading: 0.136, radius: 16 },
    ],
    winds: [{ position: [25, 490, -420], heading: -3.142, size: [160, 120, 1500], velocity: [0, 0, 22], jet: true }],
  },
  {
    kind: "rings",
    id: "glacier/under-the-seracs",
    name: "Under the Seracs",
    description: "Close under hanging ice that breaks off on a beat you can read, and home on the jet stream.",
    difficulty: 3,
    start: { position: [560, 70, 1500], heading: 0.245 },
    medals: { gold: 96, silver: 114, bronze: 162 },
    gates: [
      { position: [480, 110, 1180], heading: 0.237, radius: 15 },
      { position: [416, 165, 905], heading: 0.132, radius: 15 },
      { position: [408, 178, 682], heading: 0.033, radius: 16 },
      { position: [399, 200, 384], heading: 0.025, radius: 18 },
      { position: [394, 226, 126], heading: 0.277, radius: 16 },
      { position: [290, 262, -50], heading: 0.973, radius: 15 },
      { position: [40, 288, -90], heading: 1.787, radius: 15 },
      { position: [-210, 290, 78], heading: 1.672, radius: 15 },
      { position: [-342, 282, 24], heading: 0.597, radius: 15 },
      { position: [-345, 304, -241], heading: 0.004, radius: 18 },
      { position: [-344, 355, -504], heading: -0.061, radius: 18 },
      { position: [-322, 395, -690], heading: -0.274, radius: 15 },
      { position: [-180, 440, -1000], heading: -0.607, radius: 16 },
      { position: [16, 478, -1196], heading: -1.66, radius: 20 },
      { position: [180, 490, -960], heading: -2.877, radius: 17 },
      { position: [140, 485, -450], heading: 3.057, radius: 18 },
      { position: [85, 470, 150], heading: 3.044, radius: 18 },
      { position: [40, 330, 580], heading: 3.04, radius: 16 },
      { position: [0, 175, 980], heading: 3.042, radius: 16 },
    ],
    winds: [{ position: [120, 482, -380], heading: 3.067, size: [160, 120, 1180], velocity: [-1.65, 0, 21.94], jet: true }],
    hazards: [
      { kind: "icefall", position: [426, 134, 755], heading: -1.571, radius: 17, height: 97, cycle: { period: 10, phase: 0.05, warning: 2.6, standing: 3.6 } },
      { kind: "icefall", position: [423, 147, 530], heading: -1.571, radius: 17, height: 102, cycle: { period: 10, phase: 0.3, warning: 2.6, standing: 3.6 } },
      { kind: "icefall", position: [418, 179, 236], heading: -1.571, radius: 17, height: 92, cycle: { period: 10, phase: 0.15, warning: 2.6, standing: 3.6 } },
      { kind: "icefall", position: [-364, 201, -128], heading: 1.571, radius: 17, height: 106, cycle: { period: 10, phase: 0.35, warning: 2.6, standing: 3.6 } },
      { kind: "icefall", position: [-372, 298, -390], heading: 1.571, radius: 17, height: 92, cycle: { period: 10, phase: 0.22, warning: 2.6, standing: 3.6 } },
    ],
  },
];
