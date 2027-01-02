import type { Course, WorldBounds } from "../../core/types";

/** What the level is called, here so that the list of levels can have it without the world's three.js. */
export const NAME = "Ember Isle";

/** How far out and how high it can be flown, here so that the leaderboard's server can have it without the world's three.js. */
export const BOUNDS: WorldBounds = { center: [0, 0], radius: 2400, ceiling: 1000 };

/**
 * The courses of the volcano, easiest first (sim/flight/course.ts has the rules). World x, y, z in metres.
 *
 * The gates and the vents were picked against the baked rock, so check them again after a rebake or after moving one:
 * `npm run sim:flight-check` does, and flies each course. That scripted flight takes 98, 90 and 90 s at cruise speed,
 * and 69, 72 and 66 s with the throttle worked, which the medal times go by: gold is no quicker than that, and bronze
 * is slower than flying round with the throttle half back.
 */
export const COURSES: readonly Course[] = [
  {
    kind: "rings",
    id: "volcano/black-coast",
    name: "Black Coast",
    description: "Flat out round the sea cliffs, through two arches, past vents that warn before they blow. Hit one and you go back to the last ring, 3 seconds down.",
    difficulty: 1,
    start: { position: [-1400, 120, 900], heading: 0.464 },
    medals: { gold: 73, silver: 88, bronze: 128 },
    gates: [
      { position: [-1540, 85, 620], heading: 0.523, radius: 28 },
      { position: [-1665, 64, 430], heading: 0.451, radius: 24 },
      { position: [-1728, 48, 240], heading: 0.178, radius: 20 },
      { position: [-1735, 42, 45], heading: 0.05, radius: 20 },
      { position: [-1800, 42, -240], heading: 0.12, radius: 26 },
      { position: [-1805, 46, -540], heading: -0.121, radius: 28 },
      { position: [-1715, 48, -880], heading: -0.398, radius: 28 },
      { position: [-1575, 48, -1115], heading: -0.627, radius: 26 },
      { position: [-1440, 62, -1270], heading: -0.832, radius: 22 },
      { position: [-1120, 105, -1500], heading: -0.951, radius: 26 },
      { position: [-760, 70, -1755], heading: -1.13, radius: 24 },
      { position: [-410, 70, -1850], heading: -1.495, radius: 28 },
      { position: [-60, 108, -1810], heading: -1.511, radius: 26 },
      { position: [330, 56, -1903], heading: -1.607, radius: 24 },
      { position: [560, 42, -1830], heading: -1.89, radius: 20 },
      { position: [850, 46, -1738], heading: -2.032, radius: 24 },
      { position: [1130, 50, -1540], heading: -2.186, radius: 28 },
    ],
    boosts: [
      { position: [-1592, 75, 518], heading: 0.582, radius: 9 },
      { position: [-1633, 48, -990], heading: -0.537, radius: 9 },
      { position: [-1272, 84, -1374], heading: -0.948, radius: 9 },
      { position: [-932, 88, -1616], heading: -0.954, radius: 9 },
      { position: [-236, 89, -1818], heading: -1.685, radius: 9 },
      { position: [701, 44, -1773], heading: -1.878, radius: 9 },
    ],
    hazards: [
      { kind: "eruption", position: [-1802, 1.1, -390], heading: 0.017, radius: 10, height: 150, cycle: { period: 9, phase: 0.1, warning: 1.6, standing: 2.6 } },
      { kind: "eruption", position: [-1766, 1.2, -712], heading: -0.259, radius: 10, height: 150, cycle: { period: 9, phase: 0.1, warning: 1.6, standing: 2.6 } },
      { kind: "eruption", position: [-585, 1.1, -1802], heading: -1.306, radius: 10, height: 150, cycle: { period: 9, phase: 0.3, warning: 1.6, standing: 2.6 } },
      { kind: "eruption", position: [190, 1.2, -1876], heading: -1.337, radius: 10, height: 160, cycle: { period: 9, phase: 0.3, warning: 1.6, standing: 2.6 } },
    ],
  },
  {
    kind: "rings",
    id: "volcano/fire-tube",
    name: "Fire Tube",
    description: "Down the old lava tube, out to sea and up the burning river, past vents to time. Hit one and you go back to the last ring, 3 seconds down.",
    difficulty: 2,
    start: { position: [520, 265, -1260], heading: -2.918 },
    medals: { gold: 76, silver: 86, bronze: 122 },
    gates: [
      { position: [570, 232, -1040], heading: -2.906, radius: 16 },
      { position: [628, 206, -810], heading: -2.86, radius: 16 },
      { position: [708, 184, -565], heading: -2.639, radius: 14 },
      { position: [858, 157, -383], heading: -2.543, radius: 14 },
      { position: [960, 135, -200], heading: -2.829, radius: 14 },
      { position: [1000, 105, 140], heading: 2.957, radius: 14 },
      { position: [931, 86, 375], heading: 2.923, radius: 14 },
      { position: [903, 74, 558], heading: -3.13, radius: 14 },
      { position: [937, 62, 750], heading: -2.857, radius: 16 },
      { position: [992, 75, 882], heading: -2.841, radius: 15 },
      { position: [1024, 88, 1035], heading: -3.011, radius: 16 },
      { position: [1040, 45, 1330], heading: 2.776, radius: 18 },
      { position: [880, 45, 1490], heading: 2.119, radius: 20 },
      { position: [600, 45, 1580], heading: 1.793, radius: 20 },
      { position: [300, 42, 1620], heading: 1.405, radius: 18 },
      { position: [40, 48, 1490], heading: 0.667, radius: 16 },
      { position: [-6, 60, 1290], heading: -0.107, radius: 16 },
      { position: [86, 95, 1095], heading: -0.17, radius: 16 },
      { position: [108, 132, 855], heading: 0.38, radius: 16 },
      { position: [-40, 182, 630], heading: 0.618, radius: 16 },
    ],
    boosts: [
      { position: [658, 195, -684], heading: -2.826, radius: 9 },
      { position: [929, 68, 652], heading: -2.966, radius: 9 },
      { position: [951, 45, 1401], heading: 2.356, radius: 9 },
      { position: [452, 44, 1613], heading: 1.703, radius: 9 },
    ],
    hazards: [
      { kind: "eruption", position: [997, 91.6, -15], heading: -3.024, radius: 8, height: 130, cycle: { period: 9, phase: 0.1, warning: 1.6, standing: 2.8 } },
      { kind: "eruption", position: [1022, 1.8, 1192], heading: -3.087, radius: 10, height: 130, cycle: { period: 9, phase: 0.1, warning: 1.6, standing: 2.8 } },
      { kind: "eruption", position: [123, 74.9, 978], heading: -0.141, radius: 10, height: 130, cycle: { period: 9, phase: 0.02, warning: 1.6, standing: 2.8 } },
      { kind: "eruption", position: [88, 89, 973], heading: -0.141, radius: 10, height: 130, cycle: { period: 9, phase: 0.5, warning: 1.6, standing: 2.8 } },
      { kind: "eruption", position: [31, 119.7, 742], heading: 0.618, radius: 10, height: 130, cycle: { period: 9, phase: 0.02, warning: 1.6, standing: 2.8 } },
    ],
  },
  {
    kind: "rings",
    id: "volcano/crater-rim",
    name: "Crater Rim",
    description: "Up the cone on rising heat, round the rim and out down the breach, past rings that move and vents that blow. Hit one and you go back to the last ring, 3 seconds down.",
    difficulty: 3,
    start: { position: [-1560, 150, 760], heading: -0.885 },
    medals: { gold: 70, silver: 84, bronze: 122 },
    gates: [
      { position: [-1340, 140, 580], heading: -0.924, radius: 16 },
      { position: [-1110, 185, 420], heading: -0.952, radius: 16, motion: { across: 0, up: 6, period: 9, phase: 0.1 } },
      { position: [-890, 245, 260], heading: -0.954, radius: 16 },
      { position: [-696, 332, 126], heading: -0.907, radius: 16, motion: { across: 10, up: 0, period: 10, phase: 0.3 } },
      { position: [-506, 428, -42], heading: -0.619, radius: 16 },
      { position: [-420, 520, -250], heading: -0.375, radius: 16, motion: { across: 0, up: 8, period: 10, phase: 0.6 } },
      { position: [-330, 600, -490], heading: -0.685, radius: 16 },
      { position: [-90, 615, -640], heading: -1.403, radius: 16, motion: { across: 12, up: 0, period: 11, phase: 0.2 } },
      { position: [130, 612, -590], heading: -2.311, radius: 16 },
      { position: [185, 594, -420], heading: -3.139, radius: 14 },
      { position: [120, 505, -215], heading: 2.778, radius: 16, motion: { across: 12, up: 6, period: 12, phase: 0.5 } },
      { position: [50, 434, -58], heading: 2.887, radius: 16 },
      { position: [28, 357, 184], heading: 2.987, radius: 16, motion: { across: 10, up: 0, period: 10, phase: 0.8 } },
      { position: [-20, 300, 400], heading: 2.91, radius: 16 },
      { position: [-56, 205, 650], heading: -2.914, radius: 18 },
      { position: [72, 150, 838], heading: -2.741, radius: 18, motion: { across: 6, up: 4, period: 10, phase: 0.4 } },
      { position: [118, 96, 1060], heading: 3.014, radius: 16 },
      { position: [4, 62, 1290], heading: 2.915, radius: 16 },
      { position: [6, 45, 1550], heading: -3.134, radius: 18 },
    ],
    // The ground is hot all the way up, and the air over it rises.
    winds: [
      { position: [-1225, 163, 500], heading: -0.963, size: [130, 180, 150], velocity: [0, 10, 0] },
      { position: [-793, 289, 193], heading: -0.966, size: [140, 200, 150], velocity: [0, 12, 0] },
      { position: [-463, 474, -146], heading: -0.392, size: [150, 220, 150], velocity: [0, 12, 0] },
      { position: [-210, 608, -565], heading: -1.012, size: [140, 180, 150], velocity: [0, 8, 0] },
    ],
    hazards: [
      { kind: "eruption", position: [-989, 117.5, 355], heading: -0.942, radius: 10, height: 160, cycle: { period: 8, phase: 0.1, warning: 1.5, standing: 2.8 } },
      { kind: "eruption", position: [-613, 299.8, 29], heading: -0.847, radius: 10, height: 160, cycle: { period: 8, phase: 0.1, warning: 1.5, standing: 2.8 } },
      { kind: "eruption", position: [-358, 493.3, -364], heading: -0.359, radius: 10, height: 160, cycle: { period: 8, phase: 0.1, warning: 1.5, standing: 2.8 } },
      { kind: "eruption", position: [39, 305.6, 63], heading: 3.051, radius: 10, height: 160, cycle: { period: 8, phase: 0.1, warning: 1.5, standing: 2.8 } },
      { kind: "eruption", position: [-31, 201, 526], heading: 2.999, radius: 10, height: 160, cycle: { period: 9, phase: 0.02, warning: 1.5, standing: 2.8 } },
      { kind: "eruption", position: [-67, 178.1, 521], heading: 2.999, radius: 10, height: 160, cycle: { period: 9, phase: 0.52, warning: 1.5, standing: 2.8 } },
      { kind: "eruption", position: [96, 89.1, 953], heading: -2.937, radius: 10, height: 160, cycle: { period: 8, phase: 0.1, warning: 1.5, standing: 2.8 } },
      { kind: "eruption", position: [5, 11.7, 1420], heading: -3.134, radius: 10, height: 160, cycle: { period: 8, phase: 0.1, warning: 1.5, standing: 2.8 } },
    ],
  },
];
