import type { Course, WorldBounds } from "../../core/types";

/** What the level is called: on its card, in the menus and in the pill at the top of the page. */
export const NAME = "Storm Reach";

/** How far out and how high it can be flown, here so that the leaderboard's server can have it without the world's three.js. */
export const BOUNDS: WorldBounds = { center: [0, 0], radius: 2450, ceiling: 560 };

/**
 * The ocean's courses, easiest first. Each is laid out for the islands of public/sim/ocean/: after a bake, check them with
 * `npm run sim:flight-check`. The first asks for flying low: its strips lie under the middle of the rings. The second
 * goes where there is little room, and among waterspouts that are never twice in the same place on one run. The third is
 * long, out under the storm and back to the lighthouse.
 */
export const COURSES: readonly Course[] = [
  {
    kind: "rings",
    id: "ocean/low-water",
    name: "Low Water",
    description: "Down on the swell between the islands, on glowing strips that carry you, and under three arches.",
    difficulty: 1,
    start: { position: [1330, 26, 1690], heading: -0.192 },
    medals: { gold: 70, silver: 83, bronze: 122 },
    gates: [
      { position: [1400, 18, 1330], heading: -0.175, radius: 13 },
      { position: [1480, 18, 830], heading: -0.088, radius: 13 },
      { position: [1490, 20, 260], heading: 0.1, radius: 15 },
      { position: [1390, 17, -90], heading: 0.437, radius: 13 },
      { position: [1180, 20, -400], heading: 0.85, radius: 15 },
      { position: [870, 17, -560], heading: 1.474, radius: 13 },
      { position: [560, 20, -470], heading: 1.9, radius: 15 },
      { position: [300, 17, -230], heading: 2.759, radius: 13 },
      { position: [330, 17, 270], heading: -2.951, radius: 13 },
      { position: [480, 17, 720], heading: -2.744, radius: 13 },
      { position: [700, 20, 1150], heading: -2.5, radius: 15 },
      { position: [960, 20, 1440], heading: -2.411, radius: 15 },
    ],
    skims: [
      { position: [1440, 0, 1080], heading: -0.159, size: [30, 16, 340] },
      { position: [1438, 0, 78], heading: 0.278, size: [30, 16, 220] },
      { position: [1025, 0, -480], heading: 1.094, size: [30, 16, 200] },
      { position: [315, 0, 20], heading: -3.082, size: [30, 16, 330] },
      { position: [405, 0, 495], heading: -2.82, size: [30, 16, 300] },
      { position: [583, 0, 922], heading: -2.669, size: [30, 16, 280] },
    ],
  },
  {
    kind: "rings",
    id: "ocean/wreck-and-cave",
    name: "Wreck and Cave",
    description: "Through the harbour, between the halves of a wreck and in by the sea cave, with waterspouts to steer round.",
    difficulty: 2,
    start: { position: [960, 64, 60], heading: 2.82 },
    medals: { gold: 77, silver: 90, bronze: 126 },
    gates: [
      { position: [870, 38, 330], heading: 2.833, radius: 14 },
      { position: [800, 22, 560], heading: 2.797, radius: 13 },
      { position: [742, 17, 700], heading: 2.45, radius: 13 },
      { position: [340, 20, 1000], heading: 2.045, radius: 14 },
      { position: [-90, 22, 1136], heading: 1.72, radius: 12 },
      { position: [-370, 20, 930], heading: 0.793, radius: 14 },
      { position: [-560, 18, 680], heading: 0.589, radius: 13 },
      { position: [-700, 19, 440], heading: 0.617, radius: 12 },
      { position: [-862, 20, 250], heading: 0.627, radius: 12 },
      { position: [-972, 20, 70], heading: 0.32, radius: 12 },
      { position: [-1035, 19, -110], heading: 0.511, radius: 12 },
      { position: [-1260, 20, -385], heading: 0.219, radius: 13 },
      { position: [-1180, 34, -700], heading: -0.446, radius: 16 },
      { position: [-820, 44, -1180], heading: -0.978, radius: 16 },
      { position: [-250, 50, -1330], heading: -1.313, radius: 16 },
    ],
    hazards: [
      { kind: "waterspout", position: [535, 0, 842], heading: 2.212, radius: 14, height: 900, motion: { across: 50, up: 0, along: 40, period: 44, phase: 0.1 } },
      { kind: "waterspout", position: [-1030, 0, -925], heading: -0.644, radius: 14, height: 900, motion: { across: 55, up: 0, along: 35, period: 40, phase: 0.3 } },
      { kind: "waterspout", position: [-861, 0, -1001], heading: -0.644, radius: 12, height: 900, motion: { across: 30, up: 0, along: 40, period: 34, phase: 0.7 } },
      { kind: "waterspout", position: [-547, 0, -1231], heading: -1.313, radius: 15, height: 900, motion: { across: 50, up: 0, along: 40, period: 42, phase: 0.55 } },
      { kind: "waterspout", position: [-417, 0, -1364], heading: -1.313, radius: 12, height: 900, motion: { across: 35, up: 0, along: 30, period: 36, phase: 0.2 } },
    ],
  },
  {
    kind: "rings",
    id: "ocean/into-the-storm",
    name: "Into the Storm",
    description: "Out under the cloud and back to the light: side winds, rings that sway and waterspouts all the way.",
    difficulty: 3,
    start: { position: [-120, 66, -1440], heading: 1.709 },
    medals: { gold: 98, silver: 118, bronze: 168 },
    gates: [
      { position: [-480, 58, -1390], heading: 1.707, radius: 16 },
      { position: [-1000, 54, -1320], heading: 2.328, radius: 17, motion: { across: 28, up: 0, period: 11, phase: 0 } },
      { position: [-1120, 46, -700], heading: 2.54, radius: 16 },
      { position: [-1600, 38, -400], heading: 2.441, radius: 16 },
      { position: [-1830, 24, 160], heading: 3.1, radius: 16 },
      { position: [-1500, 40, 740], heading: -2.198, radius: 16 },
      { position: [-960, 46, 850], heading: -1.628, radius: 17, motion: { across: 0, up: 16, period: 9, phase: 0.25 } },
      { position: [-380, 48, 800], heading: -1.435, radius: 16 },
      { position: [150, 40, 700], heading: -0.946, radius: 17, motion: { across: 24, up: 10, period: 12, phase: 0.5 } },
      { position: [400, 22, 250], heading: -0.172, radius: 15 },
      { position: [300, 60, -360], heading: 0.141, radius: 16 },
      { position: [235, 140, -900], heading: 0.12, radius: 18 },
    ],
    winds: [
      { position: [-750, 56, -1354], heading: 1.705, size: [190, 110, 240], velocity: [-1.5, 0, -10.9] },
      { position: [-670, 47, 825], heading: -1.485, size: [190, 110, 240], velocity: [-1, 0, -12] },
      { position: [271, 96, -603], heading: 0.12, size: [190, 150, 220], velocity: [9.9, 0, -1.2] },
    ],
    skims: [
      { position: [275, 0, 475], heading: -0.507, size: [30, 16, 300] },
      { position: [352, 0, -43], heading: 0.162, size: [30, 16, 320] },
    ],
    hazards: [
      { kind: "waterspout", position: [-1365, 0, -558], heading: 2.129, radius: 15, height: 900, motion: { across: 50, up: 0, along: 50, period: 44, phase: 0.4 } },
      { kind: "waterspout", position: [-1706, 0, -103], heading: 2.752, radius: 14, height: 900, motion: { across: 45, up: 0, along: 45, period: 40, phase: 0.1 } },
      { kind: "waterspout", position: [-1657, 0, 484], heading: -2.624, radius: 14, height: 900, motion: { across: 45, up: 0, along: 40, period: 42, phase: 0.8 } },
      { kind: "waterspout", position: [-155, 0, 773], heading: -1.384, radius: 14, height: 900, motion: { across: 45, up: 0, along: 45, period: 38, phase: 0.3 } },
      { kind: "waterspout", position: [-46, 0, 650], heading: -1.384, radius: 12, height: 900, motion: { across: 35, up: 0, along: 35, period: 36, phase: 0.5 } },
    ],
  },
];
