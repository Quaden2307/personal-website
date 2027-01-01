import { keepMarkClear, type ViewBox, type ViewMark } from "@/sim/flight/viewMark";

/** How often where the page's own things lie is looked up again (ms): they change with the window and what they say. */
const LOOK_EVERY = 250;

/**
 * Keeps the markers on the view out from under what the page shows over it: everything with `data-sim-over-view` (the
 * pill at the top, the corner's buttons, the speed, the capture button, and Faster and Slower on a touch screen).
 */
export function createMarkRoom(): (mark: ViewMark) => void {
  let lookedAt = -Infinity;
  let width = 0;
  let height = 0;
  let boxes: ViewBox[] = [];
  return (mark) => {
    const now = performance.now();
    if (now - lookedAt >= LOOK_EVERY) {
      lookedAt = now;
      // The simulator fills the window. What is not shown has no size.
      width = window.innerWidth;
      height = window.innerHeight;
      boxes = [...document.querySelectorAll("[data-sim-over-view]")].map((item) => item.getBoundingClientRect()).filter((box) => box.width > 0);
    }
    keepMarkClear(mark, width, height, boxes);
  };
}
