/**
 * Where a thing in the air is on the view, for a marker over it: x to the right and y up from the middle, each -1 to
 * 1 at the view's edges. `markEdge` says it is off the view or behind, and the point is then where on a frame just
 * inside the view's edge the way to it lies. `markTurn` is then the way an arrow there points, as it looks on the
 * screen whatever the view's shape: degrees clockwise from straight up. Over a thing in sight it is 0.
 */
export interface ViewMark {
  markX: number;
  markY: number;
  markEdge: boolean;
  markTurn: number;
}

/** The marker stays within this share of the way from the view's middle to its edges. */
const FRAME = 0.86;

/**
 * Marks a point `right`, `up` and `ahead` of the camera (m, along its own axes). `zoomX` and `zoomY` are the first two
 * numbers on the diagonal of the camera's projection matrix. Only arithmetic.
 */
export function markOnView(right: number, up: number, ahead: number, zoomX: number, zoomY: number, out: ViewMark): void {
  let x = right * zoomX;
  let y = up * zoomY;
  const inFront = ahead > 1e-6;
  if (inFront) {
    x /= ahead;
    y /= ahead;
  }
  // Alongside the camera or behind it there is no place on the view, only the way to turn.
  out.markEdge = !inFront || Math.abs(x) > FRAME || Math.abs(y) > FRAME;
  out.markTurn = 0;
  if (out.markEdge) {
    const reach = Math.max(Math.abs(x), Math.abs(y));
    if (reach < 1e-3) {
      // Straight behind, every way round is as short: it is shown at the bottom.
      x = 0;
      y = -FRAME;
      out.markTurn = 180;
    } else {
      x = (x / reach) * FRAME;
      y = (y / reach) * FRAME;
      // The view is as much wider than tall as `zoomX` is less than `zoomY`, so on the screen the two cancel out.
      out.markTurn = (Math.atan2(right, up) * 180) / Math.PI;
    }
  }
  out.markX = x;
  out.markY = y;
}

/** Something of the page's that a marker must not lie under: a box on the view, in pixels from its top left. */
export interface ViewBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Half the room a marker takes with its distance, over it or under it (pixels). */
const MARK_ACROSS = 32;
const MARK_TALL = 46;

/**
 * Brings a marker in from under `boxes`, on a view of `width` by `height` pixels: straight toward the view's middle,
 * which keeps the way it shows, until it is clear of them all. What it marks is then out from under it, so it becomes
 * an arrow on the way there, as at the view's edge.
 */
export function keepMarkClear(mark: ViewMark, width: number, height: number, boxes: readonly ViewBox[]): void {
  // From the view's middle, +y down; `along` is how much of the way out from there the marker stands.
  const x = (mark.markX * width) / 2;
  const y = (-mark.markY * height) / 2;
  let along = 1;
  for (let moved = true; moved; ) {
    moved = false;
    for (const box of boxes) {
      const left = box.left - MARK_ACROSS - width / 2;
      const right = box.right + MARK_ACROSS - width / 2;
      const top = box.top - MARK_TALL - height / 2;
      const bottom = box.bottom + MARK_TALL - height / 2;
      // A hair inside counts as clear, so that a marker just brought to a box's side stays there.
      if (x * along <= left + 1e-6 || x * along >= right - 1e-6 || y * along <= top + 1e-6 || y * along >= bottom - 1e-6) continue;
      // Where the way out from the middle goes in under the box: through its near side across or its near side up and down, whichever comes later.
      const across = x > 0 ? left / x : x < 0 ? right / x : 0;
      const down = y > 0 ? top / y : y < 0 ? bottom / y : 0;
      along = Math.max(0, across, down);
      moved = along > 0;
    }
  }
  if (along === 1) return;
  mark.markX *= along;
  mark.markY *= along;
  mark.markEdge = true;
  mark.markTurn = (Math.atan2(x, -y) * 180) / Math.PI;
}
