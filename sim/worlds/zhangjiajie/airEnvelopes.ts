import type { Vec3Tuple } from "../../core/types";

/**
 * Where the red envelopes of the run in the air hang (sim/flight/envelopeRun.ts): a loop round the valley from
 * the gate and back to it, weaving between the pillars, each envelope 250 to 620 m from the last with clear air on
 * the straight line between them and at least 28 m of air all round it. World x, y, z in metres.
 *
 * They were picked against the baked rock, so check them again after a rebake: `npm run sim:flight-check` does.
 */
export const AIR_ENVELOPES: readonly Vec3Tuple[] = [
  [-340, 322, 1536],
  [-623, 332, 1717],
  [-654, 295, 1209],
  [-1022, 294, 1131],
  [-953, 279, 745],
  [-961, 317, 475],
  [-618, 290, 371],
  [-647, 299, 2],
  [-279, 373, 74],
  [-117, 336, -240],
  [153, 294, 32],
  [480, 306, -138],
  [563, 338, 214],
  [903, 325, 271],
  [747, 298, 642],
  [624, 318, 869],
  [713, 285, 1119],
  [799, 280, 1384],
  [452, 316, 1473],
  [243, 307, 1812],
];
