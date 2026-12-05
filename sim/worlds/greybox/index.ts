import type { WorldFactory } from "../../core/types";

/**
 * Grey-box valley: plain columns on a flat floor, for tuning how the plane
 * flies before any scenery exists. Placeholder until the test valley lands.
 */
const createWorld: WorldFactory = () => ({
  id: "greybox",
  name: "Test valley",
  spawn: { position: [0, 300, 1200], heading: 0 },
  bounds: { center: [0, 0], radius: 2000, ceiling: 900 },
  bookmarks: [],
  async init() {
    throw new Error("The test valley is not built yet.");
  },
  update() {},
  dispose() {},
});

export default createWorld;
