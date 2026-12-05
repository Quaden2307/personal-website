import type { WorldFactory } from "../../core/types";

/**
 * Zhangjiajie: sandstone pillars in valley mist at golden hour.
 * Placeholder until the generated world lands.
 */
const createWorld: WorldFactory = () => ({
  id: "zhangjiajie",
  name: "Zhangjiajie",
  spawn: { position: [0, 400, 1500], heading: 0 },
  bounds: { center: [0, 0], radius: 2000, ceiling: 900 },
  bookmarks: [],
  async init() {
    throw new Error("The Zhangjiajie world is not built yet.");
  },
  update() {},
  dispose() {},
});

export default createWorld;
