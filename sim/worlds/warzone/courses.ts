import type { Course, CourseBroadside, CourseHazard, CourseSearchlight, CourseSplash, Vec3Tuple, WorldBounds } from "../../core/types";

/** What the level is called: on its card, in the menus and in the pill at the top of the page. */
export const NAME = "Iron Sound";

/** How far out and how high it can be flown, here so that the leaderboard's server can have it without the world's three.js. */
export const BOUNDS: WorldBounds = { center: [0, 0], radius: 2400, ceiling: 620 };

/** How a broadside goes: how often the guns fire, how long the horn sounds before, for how long shells are in the air, and how long after that the water they throw up goes up and how long it stands (s). */
const SALVO = { period: 8, warning: 2.2, standing: 0.9, falls: 0.5, splash: 2.4 } as const;

/**
 * A ship's guns firing along a line from their muzzles, `phase` of a turn on, and the water their shells throw up where they come
 * down. Each column warns while the guns do and goes up as the shells land.
 */
function broadside(position: Vec3Tuple, to: Vec3Tuple, phase: number, ...falls: readonly (readonly [x: number, z: number])[]): readonly CourseHazard[] {
  const { period, warning, standing } = SALVO;
  const guns: CourseBroadside = { kind: "broadside", position, heading: 0, to, radius: 7, cycle: { period, phase, warning, standing } };
  // As one ends its turn `falls` and `splash` seconds later than the other, it is that much less far on.
  const later = (phase + 1 - (SALVO.falls + SALVO.splash) / period) % 1;
  return [guns, ...falls.map(([x, z]): CourseSplash => ({ kind: "splash", position: [x, 0, z], heading: 0, radius: 9, height: 58, cycle: { period, phase: later, warning: 1.4, standing: SALVO.splash } }))];
}

/** The line of battle, each ship firing her after guns across the lane between the two lines (ships.ts, LINE and MUZZLES). */
const LINE: readonly CourseHazard[] = [
  ...broadside([-149, 22, 966], [560, 22, 966], 0.5, [20, 985], [240, 958]),
  ...broadside([149, 22, 676], [-560, 22, 676], 0.38, [-20, 695], [-250, 668]),
  ...broadside([-149, 22, 386], [560, 22, 386], 0.58, [20, 405], [240, 378]),
  ...broadside([149, 22, 96], [-560, 22, 96], 0.44, [-20, 115], [-250, 88]),
];

/** The flagship's guns, over the heads of whoever flies close along her side: the foremost to port, the aftermost two to starboard. */
const FLAGSHIP: readonly CourseHazard[] = [
  ...broadside([103, 38, -1158], [103, 38, -640], 0.47, [103, -700]),
  ...broadside([389, 46.5, -1303], [389, 46.5, -1800], 0.52, [389, -1740]),
  ...broadside([444, 38, -1302], [444, 38, -1800], 0.6, [444, -1750]),
];

/** The searchlights of the three light destroyers between the wreck and the flagship (ships.ts, LAMPS). */
const LIGHTS: readonly CourseSearchlight[] = [
  { kind: "searchlight", position: [-312, 24.5, -681], radius: 13, heading: 1.65, sweep: 0.45, tilt: 0.03, long: 300, period: 9, phase: 0 },
  { kind: "searchlight", position: [-621, 24.5, -966], radius: 13, heading: -2.05, sweep: 0.45, tilt: 0.05, long: 300, period: 8, phase: 0.4 },
  { kind: "searchlight", position: [-235, 24.5, -992], radius: 13, heading: 1.25, sweep: 0.5, tilt: 0.03, long: 300, period: 10, phase: 0.7 },
];

/**
 * The warzone's courses, easiest first, laid out for the land of public/sim/warzone/ and the ships of ships.ts: after a change to
 * either, check them with `npm run sim:flight-check`. The first shows the level. The last is the last of the game, in three acts
 * with a gate between each to be put back at: the line of battle, the wreck and the searchlights, the flagship from bow to stern.
 */
export const COURSES: readonly Course[] = [
  {
    kind: "rings",
    id: "warzone/picket-line",
    name: "Picket Line",
    description: "Past the outer destroyers and between balloon cables, with flak bursting and a first fighter.",
    difficulty: 1,
    start: { position: [420, 80, 1960], heading: -0.091 },
    medals: { gold: 48, silver: 58, bronze: 80 },
    gates: [
      { position: [440, 62, 1740], heading: -0.177, radius: 17 },
      { position: [500, 46, 1520], heading: -0.508, radius: 16, putBack: -0.76 },
      { position: [660, 38, 1350], heading: -0.798, radius: 16 },
      { position: [815, 36, 1210], heading: -0.955, radius: 16 },
      { position: [1000, 34, 1110], heading: -0.931, radius: 16 },
      { position: [1150, 32, 960], heading: -0.349, radius: 16 },
      { position: [1150, 34, 790], heading: 0.477, radius: 16 },
      { position: [1000, 38, 690], heading: 0.81, radius: 16 },
      { position: [890, 40, 540], heading: 0.821, radius: 16 },
      { position: [730, 42, 440], heading: 1.471, radius: 16 },
      { position: [560, 44, 500], heading: 2.299, radius: 16 },
      { position: [480, 46, 680], heading: 2.835, radius: 16 },
      { position: [440, 48, 900], heading: 3.098, radius: 16 },
      { position: [460, 60, 1120], heading: -3.051, radius: 17 },
    ],
    hazards: [
      { kind: "flak", position: [764, 39, 1248], heading: 0, radius: 12, from: [690, 12, 1530], cycle: { period: 6.5, phase: 0, warning: 2, standing: 1.5 } },
      { kind: "flak", position: [1103, 33, 1015], heading: 0, radius: 15, from: [930, 12, 1235], cycle: { period: 6.5, phase: 0.35, warning: 2, standing: 1.5 } },
      { kind: "flak", position: [912, 40, 580], heading: 0, radius: 12, from: [1010, 12, 560], cycle: { period: 6.5, phase: 0.1, warning: 2, standing: 1.5 } },
      { kind: "flak", position: [504, 45, 617], heading: 0, radius: 15, from: [620, 12, 420], cycle: { period: 6.5, phase: 0.5, warning: 2, standing: 1.5 } },
      { kind: "flak", position: [452, 59, 1036], heading: 0, radius: 15, from: [620, 12, 420], cycle: { period: 6.5, phase: 0.2, warning: 2, standing: 1.5 } },
      { kind: "fighter", position: [1000, 60, 900], heading: 0, radius: 420, bearing: 0, cycle: { period: 13, phase: 0.03, warning: 2.4, standing: 0.9 } },
      { kind: "fighter", position: [500, 60, 800], heading: 0, radius: 380, bearing: 2.2, cycle: { period: 13, phase: 0.47, warning: 2.4, standing: 0.9 } },
    ],
  },
  {
    kind: "rings",
    id: "warzone/flight-deck",
    name: "Flight Deck",
    description: "Low along the carrier’s deck under the flak, round her bow and back through her hangar.",
    difficulty: 2,
    start: { position: [-760, 96, 1680], heading: 0.359 },
    medals: { gold: 82, silver: 96, bronze: 128 },
    gates: [
      { position: [-850, 84, 1440], heading: 0.393, radius: 16 },
      { position: [-980, 68, 1160], heading: 0.381, radius: 17 },
      { position: [-1073, 59, 890], heading: 0.167, radius: 15 },
      { position: [-1076, 58, 620], heading: -0.001, radius: 12 },
      { position: [-1073, 60, 370], heading: -0.157, radius: 15 },
      { position: [-1020, 60, 180], heading: -0.381, radius: 16 },
      { position: [-930, 54, 10], heading: -0.235, radius: 16 },
      { position: [-930, 46, -170], heading: 0.591, radius: 16 },
      { position: [-1060, 36, -240], heading: 1.842, radius: 16 },
      { position: [-1135, 29, -110], heading: 2.972, radius: 15 },
      { position: [-1085, 25, 70], heading: -2.943, radius: 15 },
      { position: [-1060, 24, 290], heading: -3.079, radius: 12 },
      { position: [-1060, 24, 560], heading: -3.142, radius: 9 },
      { position: [-1060, 24, 740], heading: -3.142, radius: 9 },
      { position: [-1060, 24, 1000], heading: 2.992, radius: 12 },
      { position: [-1100, 30, 1160], heading: 2.561, radius: 16 },
      { position: [-1230, 36, 1260], heading: 1.752, radius: 16 },
      { position: [-1400, 36, 1200], heading: 0.888, radius: 16 },
      { position: [-1500, 34, 980], heading: 0.322, radius: 17 },
      { position: [-1550, 60, 760], heading: 0, radius: 17 },
      { position: [-1500, 84, 540], heading: -0.223, radius: 16 },
    ],
    hazards: [
      { kind: "flak", position: [-1045, 64, 995], heading: 0, radius: 15, from: [-790, 12, 1290], cycle: { period: 6.5, phase: 0, warning: 2, standing: 1.5 } },
      { kind: "flak", position: [-1078, 76, 480], heading: 0, radius: 16, from: [-1022, 46, 760], cycle: { period: 6.5, phase: 0.3, warning: 2, standing: 1.5 } },
      { kind: "flak", position: [-1037, 77, 257], heading: 0, radius: 16, from: [-1022, 46, 500], cycle: { period: 6.5, phase: 0.55, warning: 2, standing: 1.5 } },
      { kind: "flak", position: [-938, 51, -109], heading: 0, radius: 15, from: [-1022, 46, 420], cycle: { period: 6.5, phase: 0.1, warning: 2, standing: 1.5 } },
      { kind: "flak", position: [-1337, 38, 1228], heading: 0, radius: 15, from: [-790, 12, 1290], cycle: { period: 6.5, phase: 0.4, warning: 2, standing: 1.5 } },
      { kind: "flak", position: [-1514, 77, 620], heading: 0, radius: 15, from: [-1290, 12, 240], cycle: { period: 6.5, phase: 0.2, warning: 2, standing: 1.5 } },
      { kind: "fighter", position: [-980, 60, -100], heading: 0, radius: 230, bearing: 3.1416, cycle: { period: 13, phase: 0.1, warning: 2.4, standing: 0.9 } },
      { kind: "fighter", position: [-1190, 60, 1230], heading: 0, radius: 190, bearing: -1.9, cycle: { period: 13, phase: 0.5, warning: 2.4, standing: 0.9 } },
    ],
  },
  {
    kind: "rings",
    id: "warzone/the-flagship",
    name: "The Flagship",
    description: "The last course: up the line of battle, through the burning wreck and the searchlights, then the flagship from bow to stern while she fires.",
    difficulty: 3,
    start: { position: [330, 110, 2040], heading: 0.124 },
    medals: { gold: 106, silver: 122, bronze: 160 },
    acts: [
      { gate: 0, name: "Act one: the line of battle" },
      { gate: 9, name: "Act two: the wreck and the lights" },
      { gate: 22, name: "Act three: the flagship" },
    ],
    gates: [
      { position: [300, 90, 1800], heading: 0.243, radius: 16 },
      { position: [190, 64, 1530], heading: 0.491, radius: 16 },
      { position: [60, 36, 1330], heading: 0.505, radius: 16 },
      { position: [-30, 28, 1140], heading: 0.298, radius: 16 },
      { position: [-62, 26, 900], heading: -0.087, radius: 16 },
      { position: [50, 26, 610], heading: -0.016, radius: 16 },
      { position: [-50, 26, 320], heading: 0.021, radius: 16 },
      { position: [35, 26, 30], heading: 0.076, radius: 16 },
      { position: [-10, 28, -130], heading: 0.739, radius: 16 },
      { position: [-160, 28, -190], heading: 1.533, radius: 16 },
      { position: [-340, 26, -120], heading: 1.921, radius: 16 },
      { position: [-530, 23, -55], heading: 1.756, radius: 15 },
      { position: [-710, 21, -45], heading: 1.331, radius: 15 },
      { position: [-848, 20, -120], heading: 0.405, radius: 15 },
      { position: [-838, 19, -235], heading: -0.447, radius: 14 },
      { position: [-736, 18, -322], heading: -0.771, radius: 13 },
      { position: [-647, 18, -434], heading: -0.62, radius: 11 },
      { position: [-584, 18, -518], heading: -0.554, radius: 12 },
      { position: [-500, 32, -760], heading: -0.318, radius: 16 },
      { position: [-440, 36, -950], heading: -0.419, radius: 16 },
      { position: [-340, 28, -1120], heading: -0.923, radius: 16 },
      { position: [-180, 20, -1172], heading: -1.418, radius: 15 },
      { position: [-20, 18, -1172], heading: -1.722, radius: 14 },
      { position: [100, 21, -1139], heading: -1.715, radius: 12 },
      { position: [170, 42, -1134], heading: -1.35, radius: 13 },
      { position: [266, 78, -1228], heading: -0.747, radius: 17 },
      { position: [337, 58, -1311], heading: -1.016, radius: 17 },
      { position: [451, 22, -1336], heading: -1.534, radius: 13 },
      { position: [590, 26, -1312], heading: -1.81, radius: 15 },
      { position: [770, 50, -1250], heading: -1.903, radius: 17 },
    ],
    hazards: [
      ...LINE,
      { kind: "flak", position: [-484, 26, -64], heading: 0, radius: 15, from: [-440, 40, -330], cycle: { period: 6.5, phase: 0.2, warning: 2, standing: 1.5 } },
      ...LIGHTS,
      ...FLAGSHIP,
      { kind: "fighter", position: [0, 60, 600], heading: 0, radius: 520, bearing: 0, cycle: { period: 12.5, phase: 0.35, warning: 2.4, standing: 0.9 } },
      { kind: "fighter", position: [-330, 60, -130], heading: 0, radius: 250, bearing: 2.2, cycle: { period: 12.5, phase: 0.1, warning: 2.4, standing: 0.9 } },
      { kind: "fighter", position: [-500, 60, -740], heading: 0, radius: 170, bearing: -1.7, cycle: { period: 12.5, phase: 0.45, warning: 2.4, standing: 0.9 } },
      { kind: "fighter", position: [700, 60, -1290], heading: 0, radius: 200, bearing: 3.1416, cycle: { period: 12.5, phase: 0.81, warning: 2.4, standing: 0.9 } },
    ],
  },
];

/** The one that ends the game. */
export const FINALE = "warzone/the-flagship";

/** What is fired at whoever flies here free or for a score: the same guns and lights, flak over the fleet, and a fighter now and then wherever the vehicle is. */
export const BATTLE: readonly CourseHazard[] = [
  ...LINE,
  ...LIGHTS,
  ...FLAGSHIP,
  { kind: "flak", position: [-1060, 120, 640], heading: 0, radius: 20, from: [-1022, 46, 560], cycle: { period: 6.5, phase: 0, warning: 2, standing: 1.5 } },
  { kind: "flak", position: [-930, 95, 330], heading: 0, radius: 18, from: [-1022, 46, 420], cycle: { period: 7, phase: 0.4, warning: 2, standing: 1.5 } },
  { kind: "flak", position: [890, 110, 1180], heading: 0, radius: 20, from: [930, 12, 1235], cycle: { period: 7.5, phase: 0.2, warning: 2, standing: 1.5 } },
  { kind: "flak", position: [1100, 90, 700], heading: 0, radius: 20, from: [1010, 12, 560], cycle: { period: 6.5, phase: 0.6, warning: 2, standing: 1.5 } },
  { kind: "flak", position: [250, 150, -1100], heading: 0, radius: 22, from: [256, 40, -1215], cycle: { period: 6, phase: 0.3, warning: 2, standing: 1.5 } },
  { kind: "flak", position: [0, 110, 200], heading: 0, radius: 20, from: [-175, 20, 290], cycle: { period: 7, phase: 0.75, warning: 2, standing: 1.5 } },
  { kind: "fighter", position: [0, 100, 0], heading: 0, radius: 2600, bearing: 0, cycle: { period: 34, phase: 0, warning: 2.4, standing: 0.9 } },
  { kind: "fighter", position: [0, 100, 0], heading: 0, radius: 2600, bearing: 3.1416, cycle: { period: 34, phase: 0.5, warning: 2.4, standing: 0.9 } },
  { kind: "fighter", position: [0, 100, 0], heading: 0, radius: 2600, bearing: 1.9, cycle: { period: 51, phase: 0.3, warning: 2.4, standing: 0.9 } },
];
