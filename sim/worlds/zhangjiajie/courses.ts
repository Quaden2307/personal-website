import type { Course } from "../../core/types";

/**
 * The courses of Zhangjiajie, easiest first (sim/flight/course.ts has the rules). World x, y, z in metres.
 *
 * The gates were picked against the baked rock, so check them again after a rebake or after moving one:
 * `npm run sim:flight-check` does, and flies each course. That scripted flight takes 64, 53 and 56 s at cruise speed
 * and 45, 48 and 52 s with the throttle worked, which the medal times go by: gold is a little slower than the
 * quickest of those, and bronze is slower than flying round with the throttle half back.
 */
export const COURSES: readonly Course[] = [
  {
    kind: "rings",
    id: "zhangjiajie/valley-loop",
    name: "Valley Loop",
    description: "Wide rings round the south of the valley, over the pillars.",
    difficulty: 1,
    start: { position: [41, 338, 1741], heading: 1.09 },
    medals: { gold: 50, silver: 60, bronze: 85 },
    gates: [
      { position: [-127, 334, 1653], heading: 1.09, radius: 30 },
      { position: [-491, 340, 1463], heading: 1.078, radius: 30 },
      { position: [-800, 307, 1292], heading: 0.976, radius: 30 },
      { position: [-1026, 312, 1108], heading: 0.425, radius: 30 },
      { position: [-1012, 315, 727], heading: -0.577, radius: 30 },
      { position: [-684, 339, 567], heading: -1.402, radius: 30 },
      { position: [-298, 349, 612], heading: -1.811, radius: 30 },
      { position: [-23, 331, 717], heading: -2.154, radius: 30 },
      { position: [191, 302, 938], heading: -2.862, radius: 30 },
      { position: [119, 312, 1277], heading: 2.932, radius: 30 },
    ],
  },
  {
    kind: "rings",
    id: "zhangjiajie/pillar-slalom",
    name: "Pillar Slalom",
    description: "Left, right and left again up the valley, in between the pillars.",
    difficulty: 2,
    start: { position: [68, 257, 1210], heading: 0.267 },
    medals: { gold: 51, silver: 58, bronze: 75 },
    gates: [
      { position: [-6, 253, 940], heading: 0.267, radius: 20 },
      { position: [-52, 261, 772], heading: -0.082, radius: 20 },
      { position: [41, 247, 570], heading: -0.001, radius: 20 },
      { position: [-66, 245, 336], heading: 0.106, radius: 20 },
      { position: [-25, 242, 150], heading: 0.117, radius: 20 },
      { position: [-108, 224, -21], heading: 0.021, radius: 20 },
      { position: [-23, 223, -217], heading: -0.184, radius: 20 },
      { position: [-30, 258, -387], heading: -0.303, radius: 20 },
      { position: [105, 256, -566], heading: -0.345, radius: 20 },
      { position: [113, 223, -747], heading: -0.396, radius: 20 },
      { position: [283, 244, -930], heading: -0.521, radius: 20 },
      { position: [352, 237, -1158], heading: -0.529, radius: 20 },
      { position: [508, 252, -1321], heading: -0.763, radius: 20 },
    ],
  },
  {
    kind: "rings",
    id: "zhangjiajie/stone-needles",
    name: "Stone Needles",
    description: "Small rings that dive to the valley floor and climb back out, twice.",
    difficulty: 3,
    start: { position: [-682, 357, 1257], heading: -1.335 },
    medals: { gold: 55, silver: 63, bronze: 82 },
    gates: [
      { position: [-410, 345, 1192], heading: -1.335, radius: 14 },
      { position: [-202, 273, 1142], heading: -0.995, radius: 14 },
      { position: [-44, 220, 936], heading: -0.903, radius: 14 },
      { position: [127, 187, 860], heading: -0.775, radius: 14 },
      { position: [202, 218, 681], heading: -0.724, radius: 14 },
      { position: [389, 280, 574], heading: -0.69, radius: 14 },
      { position: [445, 336, 410], heading: -0.646, radius: 14 },
      { position: [652, 277, 266], heading: -0.6, radius: 14 },
      { position: [695, 211, 88], heading: -0.274, radius: 14 },
      { position: [748, 178, -77], heading: 0.161, radius: 14 },
      { position: [643, 241, -220], heading: 0.522, radius: 14 },
      { position: [573, 285, -381], heading: 0.743, radius: 14 },
      { position: [406, 340, -471], heading: 0.749, radius: 14 },
      { position: [328, 400, -645], heading: 0.421, radius: 14 },
    ],
  },
];
