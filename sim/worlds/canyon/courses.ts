import type { Course, WorldBounds } from "../../core/types";

/** How far out and how high it can be flown, here so that the leaderboard's server can have it without the world's three.js. */
export const BOUNDS: WorldBounds = { center: [0, 0], radius: 2400, ceiling: 900 };

/**
 * The courses of the canyon, easiest first (sim/flight/course.ts has the rules). World x, y, z in metres.
 *
 * The gates were picked against the baked rock, so check them again after a rebake or after moving one:
 * `npm run sim:flight-check` does, and flies each course. That scripted flight takes 75, 84 and 90 s at cruise speed,
 * and 53, 66 and 73 s with the throttle worked, which the medal times go by: gold is no quicker than that, and bronze
 * is slower than flying round with the throttle half back.
 */
export const COURSES: readonly Course[] = [
  {
    kind: "rings",
    id: "canyon/river-run",
    name: "River Run",
    description: "Wide rings low over the river, with gold rings beside the line that give a burst of speed.",
    difficulty: 1,
    start: { position: [47, 93, 1897], heading: 0.662 },
    medals: { gold: 57, silver: 66, bronze: 95 },
    gates: [
      { position: [-167, 80, 1620], heading: 0.533, radius: 30 },
      { position: [-284, 62, 1340], heading: 0.225, radius: 30 },
      { position: [-295, 50, 1060], heading: -0.075, radius: 30 },
      { position: [-243, 48, 780], heading: -0.352, radius: 30 },
      { position: [-104, 47, 540], heading: -0.559, radius: 30 },
      { position: [23, 49, 365], heading: -0.651, radius: 30 },
      { position: [239, 49, 138], heading: -0.625, radius: 30 },
      { position: [373, 54, -176], heading: -0.246, radius: 30 },
      { position: [410, 46, -480], heading: 0.069, radius: 30 },
      { position: [330, 48, -760], heading: 0.373, radius: 30 },
      { position: [124, 54, -1001], heading: 0.92, radius: 30 },
      { position: [-150, 50, -1196], heading: 0.891, radius: 30 },
      { position: [-401, 61, -1400], heading: 0.431, radius: 30 },
      { position: [-500, 80, -1650], heading: 0.381, radius: 30 },
    ],
    boosts: [
      { position: [-209, 71, 1473], heading: 0.396, radius: 9 },
      { position: [-191, 52, 650], heading: -0.525, radius: 9 },
      { position: [323, 58, -12], heading: -0.403, radius: 9 },
      { position: [241, 57, -892], heading: 0.707, radius: 9 },
      { position: [-286, 60, -1286], heading: 0.888, radius: 9 },
    ],
  },
  {
    kind: "rings",
    id: "canyon/arches",
    name: "Arches",
    description: "Under the great arches and down the slot between them, with a side wind at each gap.",
    difficulty: 2,
    start: { position: [90, 175, 1690], heading: -1.158 },
    medals: { gold: 69, silver: 78, bronze: 108 },
    gates: [
      { position: [250, 185, 1620], heading: -1.16, radius: 16 },
      { position: [480, 190, 1519], heading: -1.117, radius: 16 },
      { position: [745, 152, 1352], heading: -0.896, radius: 16 },
      { position: [960, 195, 1180], heading: -0.75, radius: 16 },
      { position: [1109, 198, 959], heading: -0.118, radius: 16 },
      { position: [1118, 184, 745], heading: -0.041, radius: 16 },
      { position: [1128, 215, 500], heading: 0.018, radius: 16 },
      { position: [1110, 220, 290], heading: 0.188, radius: 16 },
      { position: [1066, 222, 88], heading: 0.216, radius: 16 },
      { position: [1027, 223, -89], heading: 0.299, radius: 16 },
      { position: [921, 216, -250], heading: 0.639, radius: 16 },
      { position: [722, 144, -362], heading: 1.196, radius: 16 },
      { position: [521, 176, -441], heading: 1.186, radius: 16 },
      { position: [389, 119, -649], heading: 0.56, radius: 16 },
      { position: [140, 85, -980], heading: 0.78, radius: 16 },
      { position: [-150, 50, -1196], heading: 0.947, radius: 16 },
      { position: [-420, 90, -1390], heading: 0.948, radius: 16 },
    ],
    boosts: [
      { position: [372, 194, 1586], heading: -1.157, radius: 9 },
      { position: [852, 181, 1243], heading: -0.896, radius: 9 },
      { position: [1111, 226, 396], heading: 0.086, radius: 9 },
      { position: [469, 148, -554], heading: 0.565, radius: 9 },
      { position: [250, 108, -804], heading: 0.645, radius: 9 },
    ],
    // Every side wind blows straight across the way from one gate to the next, so that none of them is a tail wind.
    winds: [
      { position: [671, 163, 1399], heading: -1.008, size: [110, 100, 130], velocity: [4.8, 0, 7.6] },
      { position: [1115, 189, 818], heading: -0.042, size: [100, 90, 120], velocity: [-9, 0, -0.4] },
      { position: [1124, 203, 598], heading: -0.041, size: [80, 100, 110], velocity: [8, 0, 0.3] },
      { position: [790, 168, -324], heading: 1.058, size: [90, 100, 120], velocity: [-3.9, 0, 7] },
      { position: [-69, 60, -1136], heading: 0.931, size: [140, 90, 140], velocity: [6, 0, -8] },
    ],
  },
  {
    kind: "rings",
    id: "canyon/rim-thermals",
    name: "Rim Thermals",
    description: "Up the sunlit walls on rising air, over the rim and back down, past rings that move and condors that circle. Hit one and you go back to the last ring, 3 seconds down.",
    difficulty: 3,
    start: { position: [20, 230, 1800], heading: 0.351 },
    medals: { gold: 77, silver: 87, bronze: 120 },
    gates: [
      { position: [-90, 230, 1500], heading: 0.29, radius: 16 },
      { position: [-150, 240, 1230], heading: 0.074, radius: 16 },
      { position: [-129, 289, 961], heading: -0.092, radius: 16 },
      { position: [284, 372, 720], heading: -1.025, radius: 16, motion: { across: 0, up: 5, period: 9, phase: 0.1 } },
      { position: [628, 456, 499], heading: -0.149, radius: 16 },
      { position: [654, 524, 297], heading: -0.118, radius: 16, motion: { across: 8, up: 0, period: 10, phase: 0.3 } },
      { position: [690, 550, 20], heading: -0.02, radius: 16 },
      { position: [600, 450, -210], heading: 0.388, radius: 16, motion: { across: 12, up: 0, period: 11, phase: 0.6 } },
      { position: [490, 345, -470], heading: 0.471, radius: 16 },
      { position: [330, 280, -740], heading: 0.609, radius: 16, motion: { across: 12, up: 6, period: 12, phase: 0.2 } },
      { position: [114, 282, -998], heading: 0.05, radius: 16 },
      { position: [110, 352, -1183], heading: 0.012, radius: 16, motion: { across: 0, up: 10, period: 11, phase: 0.8 } },
      { position: [109, 435, -1401], heading: 0.004, radius: 16 },
      { position: [108, 520, -1623], heading: 0.01, radius: 16 },
      { position: [-130, 480, -1780], heading: 1.402, radius: 16, motion: { across: 8, up: 4, period: 10, phase: 0.5 } },
      { position: [-360, 390, -1700], heading: 1.906, radius: 16 },
    ],
    // The sun warms the walls that face it, and the air goes up them.
    winds: [
      { position: [119, 339, 816], heading: -1.043, size: [130, 200, 160], velocity: [0, 11, 0] },
      { position: [456, 414, 610], heading: -1, size: [140, 220, 180], velocity: [0, 12, 0] },
      { position: [641, 490, 398], heading: -0.128, size: [140, 200, 140], velocity: [0, 10, 0] },
      { position: [112, 317, -1090], heading: 0.022, size: [140, 180, 150], velocity: [0, 10, 0] },
      { position: [109, 473, -1501], heading: 0.005, size: [140, 200, 150], velocity: [0, 12, 0] },
    ],
    hazards: [
      { kind: "condor", position: [130, 340, 817], heading: -1.043, radius: 7, motion: { across: 24, along: 24, up: 0, period: 14, phase: 0.1 } },
      { kind: "condor", position: [493, 428, 576], heading: -1, radius: 7, motion: { across: 22, along: 22, up: 0, period: 13, phase: 0.4 } },
      { kind: "condor", position: [676, 540, 125], heading: -0.129, radius: 7, motion: { across: 26, along: 26, up: 0, period: 15, phase: 0.7 } },
      { kind: "condor", position: [539, 383, -380], heading: 0.4, radius: 7, motion: { across: 24, along: 24, up: 0, period: 14, phase: 0.2 } },
      { kind: "condor", position: [382, 311, -632], heading: 0.535, radius: 7, motion: { across: 26, along: 26, up: 0, period: 16, phase: 0.5 } },
      { kind: "condor", position: [202, 281, -905], heading: 0.697, radius: 7, motion: { across: 24, along: 24, up: 0, period: 13, phase: 0.9 } },
      { kind: "condor", position: [108, 495, -1543], heading: 0.005, radius: 7, motion: { across: 20, along: 20, up: 0, period: 12, phase: 0.3 } },
    ],
  },
];
