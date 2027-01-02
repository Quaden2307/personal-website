import type { WorldFactory } from "../core/types";

/**
 * Every world the simulator can load, by id. Each world lives in its own
 * folder and is loaded on demand, so a visitor only downloads the world they
 * fly in.
 */
export const worlds: Record<string, () => Promise<{ default: WorldFactory }>> = {
  greybox: () => import("./greybox"),
  zhangjiajie: () => import("./zhangjiajie"),
  canyon: () => import("./canyon"),
  volcano: () => import("./volcano"),
  ocean: () => import("./ocean"),
  glacier: () => import("./glacier"),
  warzone: () => import("./warzone"),
};

/** What /fly opens without `world=`: the first level, whose start card has the others on it (levels.ts). */
export const defaultWorld = "zhangjiajie";
