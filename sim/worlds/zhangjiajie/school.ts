import { NO_MEDALS } from "../../flight/course";
import type { Lesson } from "../../flight/school";

/**
 * Flight school (sim/flight/school.ts has the rules): five short lessons in the open air of Zhangjiajie, each a small
 * course of the same parts as the real ones and as fair by `npm run sim:flight-check`. They give no medals and have no
 * leaderboard. None may have more rings, winds or hazards than the level's own courses, which are what is drawn with.
 */
export const SCHOOL: readonly Lesson[] = [
  {
    name: "Steering",
    teaches: "Turn, climb and fly through a ring",
    course: {
      kind: "rings",
      id: "school/steering",
      name: "Steering",
      description: "A few wide rings in open air.",
      difficulty: 1,
      vehicle: "plane",
      medals: NO_MEDALS,
      start: { position: [41, 338, 1741], heading: 0.7 },
      gates: [
        { position: [-127, 352, 1653], heading: 1.09, radius: 36 },
        { position: [-491, 362, 1463], heading: 1.078, radius: 36 },
        { position: [-800, 325, 1292], heading: 0.976, radius: 36 },
        { position: [-1026, 330, 1108], heading: 0.425, radius: 36 },
      ],
    },
    steps: [
      {
        says: {
          keys: "The bright ring is to your left. Hold [A] to turn that way, and [D] to come back.",
          touch: "The bright ring is to your left. Put a finger down and drag it left to turn.",
          pad: "The bright ring is to your left. Push the left stick left to turn.",
        },
        done: ({ turned }) => turned >= 12,
        past: 1,
      },
      {
        says: {
          keys: "It hangs a little higher than you. Hold {up} to climb.",
          touch: "It hangs a little higher than you. Drag {up} to climb.",
          pad: "It hangs a little higher than you. Push the left stick {up} to climb.",
        },
        done: ({ climbed }) => climbed >= 8,
        past: 2,
      },
      {
        says: {
          keys: "Let go and the plane levels itself. Fly through the ring.",
          touch: "Lift your finger and the plane levels itself. Fly through the ring.",
          pad: "Let go and the plane levels itself. Fly through the ring.",
        },
        done: ({ taken }) => taken >= 1,
      },
      {
        says: "The next ring is the bright one. Out of view, an arrow points to it. Fly through the rest.",
        done: ({ finished }) => finished,
      },
    ],
  },
  {
    name: "Speed",
    teaches: "Faster, slower and a gold ring",
    course: {
      kind: "rings",
      id: "school/speed",
      name: "Speed",
      description: "A long straight with a gold ring, then a turn to small ones too tight to take fast.",
      difficulty: 1,
      vehicle: "plane",
      medals: NO_MEDALS,
      start: { position: [-870, 332, 600], heading: -1.402 },
      gates: [
        { position: [-684, 339, 567], heading: -1.402, radius: 30 },
        { position: [-298, 349, 612], heading: -1.6, radius: 26 },
        { position: [-23, 331, 717], heading: -2.154, radius: 16 },
        { position: [-103, 331, 964], heading: 1.729, radius: 14 },
      ],
      boosts: [{ position: [-500, 344, 589], heading: -1.69, radius: 14 }],
    },
    steps: [
      {
        says: {
          keys: "Hold [Shift] to fly faster.",
          touch: "Hold the Faster button, at the bottom right, to fly faster.",
          pad: "Hold [R2] to fly faster.",
        },
        done: ({ speed }) => speed >= 58,
        past: 2,
      },
      {
        says: "Gold rings are off the clock and give a burst of speed. Fly through this one.",
        done: ({ boosts }) => boosts >= 1,
        past: 2,
      },
      {
        says: {
          keys: "Small rings and a tight right turn come next. Hold [Space] to slow down.",
          touch: "Small rings and a tight right turn come next. Hold the Slower button to slow down.",
          pad: "Small rings and a tight right turn come next. Hold [L2] to slow down.",
        },
        done: ({ speed }) => speed <= 44,
        past: 4,
      },
      {
        says: "Slow, you turn tighter. Fly through the small rings.",
        done: ({ finished }) => finished,
      },
    ],
  },
  {
    name: "Wind",
    teaches: "Side winds and updrafts",
    course: {
      kind: "rings",
      id: "school/wind",
      name: "Wind",
      description: "A side wind in a gap and an updraft off a cliff.",
      difficulty: 1,
      vehicle: "plane",
      medals: NO_MEDALS,
      start: { position: [-865, 274, -337], heading: -2.733 },
      gates: [
        { position: [-793, 253, -174], heading: 2.95, radius: 22 },
        { position: [-840, 247, 93], heading: 2.96, radius: 22 },
        { position: [-864, 250, 375], heading: 2.999, radius: 22 },
        { position: [-931, 316, 705], heading: 2.941, radius: 22 },
      ],
      winds: [
        { position: [-852, 255, 234], heading: 3.056, size: [120, 110, 150], velocity: [10, 0, 0.85] },
        { position: [-897, 283, 540], heading: 2.941, size: [110, 140, 150], velocity: [0, 12, 0] },
      ],
    },
    steps: [
      {
        says: "The streaks in the air ahead are wind. Take the first two rings, then watch them.",
        done: ({ taken }) => taken >= 2,
      },
      {
        says: {
          keys: "This one pushes you left. Hold [D] a little to point into it, and go through the ring.",
          touch: "This one pushes you left. Drag a little right to point into it, and go through the ring.",
          pad: "This one pushes you left. Push the stick a little right to point into it, and go through the ring.",
        },
        done: ({ taken }) => taken >= 3,
      },
      {
        says: {
          keys: "An updraft lifts you. Climb with it, with {up}, to the high ring.",
          touch: "An updraft lifts you. Climb with it: drag {up}, to the high ring.",
          pad: "An updraft lifts you. Climb with it, stick {up}, to the high ring.",
        },
        done: ({ finished }) => finished,
      },
    ],
  },
  {
    name: "Things in the air",
    teaches: "Lanterns, moving rings and being put back",
    course: {
      kind: "rings",
      id: "school/hazards",
      name: "Things in the air",
      description: "Sky lanterns to go round, and a ring that moves.",
      difficulty: 1,
      vehicle: "plane",
      medals: NO_MEDALS,
      start: { position: [-320, 250, 1262], heading: -1.476 },
      gates: [
        { position: [-131, 245, 1242], heading: -1.476, radius: 20 },
        { position: [58, 250, 1234], heading: -1.218, radius: 20 },
        { position: [208, 266, 1117], heading: -0.697, radius: 20, motion: { across: 0, up: 14, period: 8, phase: 0.5 } },
        { position: [306, 260, 931], heading: -1.001, radius: 20, putBack: -1.49 },
        { position: [491, 269, 921], heading: -1.546, radius: 20 },
        { position: [701, 279, 922], heading: -1.8, radius: 20 },
      ],
      hazards: [
        { kind: "lantern", position: [148, 257, 1161], heading: -0.908, radius: 7, motion: { across: 17, up: 5, period: 13, phase: 0.16 } },
        { kind: "lantern", position: [285, 255, 992], heading: -0.485, radius: 7, motion: { across: 18, up: 8, period: 16, phase: 0.71 } },
      ],
    },
    steps: [
      {
        says: "Sky lanterns drift ahead. Start the clock with the first ring.",
        done: ({ taken }) => taken >= 1,
      },
      {
        says: "Hit a lantern and you are back at the last ring, with 3 s added. Try it if you like, or fly round.",
        done: ({ taken }) => taken >= 2,
      },
      {
        says: "The next ring moves. Watch it, and aim for where it will be as you get there.",
        done: ({ taken }) => taken >= 3,
      },
      {
        says: "One more lantern on the way. Go round it, and on to the last ring.",
        done: ({ finished }) => finished,
      },
    ],
  },
  {
    name: "Three vehicles",
    teaches: "The plane, the carpet and the dragon",
    vehicles: 3,
    course: {
      kind: "rings",
      id: "school/vehicles",
      name: "Three vehicles",
      description: "One short line, flown in each vehicle.",
      difficulty: 1,
      medals: NO_MEDALS,
      start: { position: [-298, 349, 612], heading: -1.935 },
      gates: [
        { position: [-205, 343, 648], heading: -1.935, radius: 30 },
        { position: [-112, 337, 683], heading: -1.935, radius: 30 },
        { position: [-20, 331, 718], heading: -1.935, radius: 30 },
      ],
    },
    steps: [
      {
        says: "Fly this short line of rings in the vehicle you have.",
        done: ({ flown }) => flown >= 1,
      },
      {
        says: {
          keys: "Press [V] for another vehicle. You start the line again in it.",
          touch: "Tap Pause and pick another vehicle there. You start the line again in it.",
          pad: "Press [Y] for another vehicle. You start the line again in it.",
        },
        done: ({ fresh, flown }) => fresh || flown >= 2,
      },
      {
        says: "Each flies its own way. Take the line in this one.",
        done: ({ flown }) => flown >= 2,
      },
      {
        says: {
          keys: "One more: press [V] until you have the one you have not flown.",
          touch: "One more: tap Pause and pick the one you have not flown.",
          pad: "One more: press [Y] until you have the one you have not flown.",
        },
        done: ({ fresh, flown }) => fresh || flown >= 3,
      },
      {
        says: "Fly the line a last time.",
        done: ({ flown }) => flown >= 3,
      },
    ],
  },
];
