/**
 * The dragon's body as a line through space: where each ring of the body sits
 * and which way it faces. The rings are laid along the path the head has
 * flown (sim/flight/path.ts), so the body follows the head through every turn
 * and dip, and a slow wave runs down it, so it swims through the air instead
 * of trailing like a rope.
 *
 * Plain arithmetic with nothing from three.js, so it can be checked without a
 * browser (tools/sim-verify/flight-check.mjs). The mesh that wraps scales
 * around this line is in sim/flight/dragon/index.ts.
 *
 * Distances along the body are in metres behind the centre of the head, which
 * is the point the flight model flies.
 */
import type { FlightPath, PathPoint } from "../path";

/** Where the first ring sits, hidden inside the back of the skull, and where the tail ends (m). */
export const BODY_START = 0.55;
export const BODY_END = 27;
/** Rings around the body, evenly spaced from the neck to the tail. */
export const RINGS = 118;
/** How much flown path the body needs, with some to spare (m). */
export const PATH_LENGTH = BODY_END + 6;

/** The body nearer the head than this is the neck, which always lies behind the head along the view (m). */
const SIGHT_FROM = 3.2;
/** Over this stretch behind the head the neck bends from the head's own line onto the flown path (m). */
const NECK_START = BODY_START;
const NECK_END = 4.8;

/** The wave down the body: its length, and how far it moves the body up and down and side to side (m). */
const WAVE_LENGTH = 14;
const WAVE_UP = 1.2;
const WAVE_SIDE = 0.85;
/** Even hovering, the wave keeps moving down the body at least this fast (m/s). */
const WAVE_MIN_SPEED = 7;

/** The body's radius along its length: [metres behind the head, radius in metres]. */
const PROFILE: readonly (readonly [s: number, radius: number])[] = [
  [BODY_START, 0.48],
  [2.0, 0.55],
  [4.0, 0.64],
  [6.5, 0.72],
  [10, 0.75],
  [14, 0.72],
  [17.5, 0.63],
  [20.5, 0.49],
  [23.0, 0.33],
  [25.2, 0.18],
  [26.4, 0.09],
  [BODY_END, 0.035],
];

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** The body's radius at `s` metres behind the head: a smooth curve through PROFILE that never overshoots. */
export function bodyRadius(s: number): number {
  const last = PROFILE.length - 1;
  if (s <= PROFILE[0][0]) return PROFILE[0][1];
  if (s >= PROFILE[last][0]) return PROFILE[last][1];
  let i = 0;
  while (s > PROFILE[i + 1][0]) i++;
  const [s0, r0] = PROFILE[i];
  const [s1, r1] = PROFILE[i + 1];
  // Slopes at the two ends, flattened where the curve turns so it never bulges past a knot.
  const slope = (k: number) => {
    if (k <= 0 || k >= last) return 0;
    const before = (PROFILE[k][1] - PROFILE[k - 1][1]) / (PROFILE[k][0] - PROFILE[k - 1][0]);
    const after = (PROFILE[k + 1][1] - PROFILE[k][1]) / (PROFILE[k + 1][0] - PROFILE[k][0]);
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  };
  const h = s1 - s0;
  const t = (s - s0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * r0 + (t3 - 2 * t2 + t) * h * slope(i) + (-2 * t3 + 3 * t2) * r1 + (t3 - t2) * h * slope(i + 1);
}

/** Where the head is drawn this frame and which way it faces: unit vectors along its nose and its top. */
export interface HeadPose {
  x: number;
  y: number;
  z: number;
  forwardX: number;
  forwardY: number;
  forwardZ: number;
  upX: number;
  upY: number;
  upZ: number;
}

/** How the dragon is moving, for the wave. */
export interface BodyMotion {
  /** Seconds since the last update. */
  dt: number;
  /** m/s */
  speed: number;
  /** 0 at cruise speed, 1 at full boost: a faster dragon straightens out. */
  boost: number;
}

const point: PathPoint = { x: 0, y: 0, z: 0, upX: 0, upY: 1, upZ: 0 };
const closest = { t: 0, dx: 0, dy: 0, dz: 0 };

export class BodyLine {
  /** Each ring's distance behind the head (m) and its radius (m). */
  readonly s = new Float64Array(RINGS);
  readonly radius = new Float64Array(RINGS);
  /** Per ring, three numbers each: the centre, and unit vectors toward the head, toward the back's top and to the body's right. */
  readonly centre = new Float64Array(RINGS * 3);
  readonly forward = new Float64Array(RINGS * 3);
  readonly up = new Float64Array(RINGS * 3);
  readonly right = new Float64Array(RINGS * 3);
  /** The rings on the flown path itself, before the wave moves them. For checks. */
  readonly onPath = new Float64Array(RINGS * 3);

  /** How far the wave has travelled down the body, in radians of its cycle. */
  private phase = 0;
  // Scratch for hides(): per stretch of the body near the line of sight, where it lies across the view, half the
  // width it fills, and how much of the camera's step reaches it.
  private readonly sightAcross = new Float64Array(RINGS);
  private readonly sightClear = new Float64Array(RINGS);
  private readonly sightShare = new Float64Array(RINGS);
  // The polyline the body is laid along: the head, then the flown path behind it.
  private readonly lineX = new Float64Array(512);
  private readonly lineY = new Float64Array(512);
  private readonly lineZ = new Float64Array(512);
  private readonly lineUpX = new Float64Array(512);
  private readonly lineUpY = new Float64Array(512);
  private readonly lineUpZ = new Float64Array(512);
  private readonly ups = new Float64Array(RINGS * 3);

  constructor() {
    for (let i = 0; i < RINGS; i++) {
      this.s[i] = BODY_START + ((BODY_END - BODY_START) * i) / (RINGS - 1);
      this.radius[i] = bodyRadius(this.s[i]);
    }
  }

  /** Lays the body behind the head along the flown path, with the wave moved on by `motion.dt`. */
  update(head: Readonly<HeadPose>, path: FlightPath, motion: Readonly<BodyMotion>): void {
    const count = this.buildLine(head, path);
    this.phase = (this.phase + motion.dt * ((2 * Math.PI) / WAVE_LENGTH) * Math.max(motion.speed, WAVE_MIN_SPEED)) % (2 * Math.PI * 1000);

    // ----- The rings on the path, bending from the head's own line near the neck -----------------
    const { s, centre, ups, onPath } = this;
    let segment = 0;
    let segmentStart = 0;
    let segmentLength = Math.hypot(this.lineX[1] - this.lineX[0], this.lineY[1] - this.lineY[0], this.lineZ[1] - this.lineZ[0]);
    for (let i = 0; i < RINGS; i++) {
      const along = s[i];
      while (along > segmentStart + segmentLength && segment < count - 2) {
        segmentStart += segmentLength;
        segment++;
        segmentLength = Math.hypot(
          this.lineX[segment + 1] - this.lineX[segment],
          this.lineY[segment + 1] - this.lineY[segment],
          this.lineZ[segment + 1] - this.lineZ[segment],
        );
      }
      // Past the end of the path (only possible just after a jump): carry on along the last stretch.
      const t = segmentLength > 1e-9 ? (along - segmentStart) / segmentLength : 0;
      const a = segment;
      const b = segment + 1;
      const px = this.lineX[a] + (this.lineX[b] - this.lineX[a]) * t;
      const py = this.lineY[a] + (this.lineY[b] - this.lineY[a]) * t;
      const pz = this.lineZ[a] + (this.lineZ[b] - this.lineZ[a]) * t;
      const ux = this.lineUpX[a] + (this.lineUpX[b] - this.lineUpX[a]) * clamp(t, 0, 1);
      const uy = this.lineUpY[a] + (this.lineUpY[b] - this.lineUpY[a]) * clamp(t, 0, 1);
      const uz = this.lineUpZ[a] + (this.lineUpZ[b] - this.lineUpZ[a]) * clamp(t, 0, 1);
      const at = i * 3;
      onPath[at] = px;
      onPath[at + 1] = py;
      onPath[at + 2] = pz;
      // Near the head the neck carries straight on from the back of the skull, then bends onto the path.
      const bend = smoothstep(NECK_START, NECK_END, along);
      centre[at] = head.x - head.forwardX * along + (px - (head.x - head.forwardX * along)) * bend;
      centre[at + 1] = head.y - head.forwardY * along + (py - (head.y - head.forwardY * along)) * bend;
      centre[at + 2] = head.z - head.forwardZ * along + (pz - (head.z - head.forwardZ * along)) * bend;
      ups[at] = head.upX + (ux - head.upX) * bend;
      ups[at + 1] = head.upY + (uy - head.upY) * bend;
      ups[at + 2] = head.upZ + (uz - head.upZ) * bend;
    }

    // ----- The wave: up and down, and a quarter of a cycle later side to side, so the body coils as it swims -----
    this.frames();
    const k = (2 * Math.PI) / WAVE_LENGTH;
    const calm = 1 - 0.4 * clamp(motion.boost, 0, 1);
    for (let i = 0; i < RINGS; i++) {
      const along = s[i];
      const grow = smoothstep(1.2, 7.5, along) * (1 - 0.3 * smoothstep(18, BODY_END, along)) * calm;
      if (grow <= 0) continue;
      const angle = k * along - this.phase;
      const lift = Math.sin(angle) * WAVE_UP * grow;
      const sway = Math.sin(angle - Math.PI / 2) * WAVE_SIDE * grow;
      const at = i * 3;
      centre[at] += this.up[at] * lift + this.right[at] * sway;
      centre[at + 1] += this.up[at + 1] * lift + this.right[at + 1] * sway;
      centre[at + 2] += this.up[at + 2] * lift + this.right[at + 2] * sway;
    }
    this.frames();
  }

  /**
   * Keeps `point` (the chase camera) `margin` metres clear of the body by moving it straight up or down, and returns
   * the side it keeps it on: 1 above, -1 below, 0 when it is clear and was not moved. The camera sits closer behind
   * the head than the body is long, so in a steep dive the body behind rises past it, and pulling up out of the dive
   * sweeps the view down through it.
   *
   * Pass back the side from the frame before. A point that comes near the body from above is kept above, carried
   * over the top however far the body swings past, and one that comes from below is kept below; it is let go only
   * once it is clear by itself. So the view never goes through the body and never jumps from one side to the other.
   */
  keepOut(point: { x: number; y: number; z: number }, margin: number, side: number): number {
    if (side === 0) {
      // Not held: only a point inside the margin is moved, to the side of the body it is on.
      side = this.entering(point.x, point.y, point.z, margin);
      if (side === 0) return 0;
    }
    const move = this.clearing(point.x, point.y, point.z, margin, side);
    if (move <= 0) return 0;
    point.y += side * move;
    return side;
  }

  /**
   * How far the chase camera at `from` must step aside, along the unit vector `across` (level, square to the view),
   * for the body not to hide `to` (the top of the head as the camera sees it): every stretch of the body must then lie
   * at least its radius plus `margin` from the line of sight. Stepping aside swings that line about the head, so a
   * stretch close to the head needs a longer step than one close to the camera. Steps to `side` (1 along `across`,
   * -1 against it) or, given 0, to whichever side needs the shorter step, and writes the step (m, 0 when nothing
   * hides the head) and the side into `aside`. The neck is left out: it always lies behind the head.
   */
  hides(
    from: { x: number; y: number; z: number },
    to: { x: number; y: number; z: number },
    margin: number,
    across: { x: number; y: number; z: number },
    side: number,
    aside: { step: number; side: number },
  ): void {
    const { centre, radius, s, sightAcross, sightClear, sightShare } = this;
    aside.step = 0;
    aside.side = side;
    // The line of sight, from the camera (u = 0) to the head (u = 1).
    const d1x = to.x - from.x;
    const d1y = to.y - from.y;
    const d1z = to.z - from.z;
    const a = d1x * d1x + d1y * d1y + d1z * d1z;
    if (a < 1e-6) return;
    let count = 0;
    for (let i = 0; i < RINGS - 1; i++) {
      if (s[i] < SIGHT_FROM) continue;
      // The closest points between the line of sight and this stretch of the body's line.
      const at = i * 3;
      const px = centre[at];
      const py = centre[at + 1];
      const pz = centre[at + 2];
      const d2x = centre[at + 3] - px;
      const d2y = centre[at + 4] - py;
      const d2z = centre[at + 5] - pz;
      const rx = from.x - px;
      const ry = from.y - py;
      const rz = from.z - pz;
      const e = d2x * d2x + d2y * d2y + d2z * d2z;
      const f = d2x * rx + d2y * ry + d2z * rz;
      const c = d1x * rx + d1y * ry + d1z * rz;
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denominator = a * e - b * b;
      let u = denominator > 1e-9 ? clamp((b * f - c * e) / denominator, 0, 1) : 0;
      let t = e > 1e-12 ? (b * u + f) / e : 0;
      if (t < 0) {
        t = 0;
        u = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        u = clamp((b - c) / a, 0, 1);
      }
      // From the line of sight to the body: across the view, and the rest.
      const gapX = px + d2x * t - (from.x + d1x * u);
      const gapY = py + d2y * t - (from.y + d1y * u);
      const gapZ = pz + d2z * t - (from.z + d1z * u);
      const gapAcross = gapX * across.x + gapY * across.y + gapZ * across.z;
      const rest2 = gapX * gapX + gapY * gapY + gapZ * gapZ - gapAcross * gapAcross;
      const reach = radius[i] + (radius[i + 1] - radius[i]) * t + margin;
      // Far enough off the line the other way that no step across can bring the stretch into it.
      if (rest2 >= reach * reach || u >= 0.999) continue;
      sightAcross[count] = gapAcross;
      // Half the width of the band across the view that this stretch fills, where the line passes it.
      sightClear[count] = Math.sqrt(reach * reach - rest2);
      // How much of a step at the camera reaches the line where it passes this stretch.
      sightShare[count] = 1 - u;
      count++;
    }
    if (count === 0) return;
    const stepTo = (direction: number): number => {
      let step = 0;
      // A step that clears one stretch can carry the line into another: step on past that one too.
      for (let pass = 0; pass < 6; pass++) {
        let most = step;
        for (let k = 0; k < count; k++) {
          const offset = direction * sightAcross[k] - step * sightShare[k];
          if (Math.abs(offset) < sightClear[k]) most = Math.max(most, (direction * sightAcross[k] + sightClear[k]) / sightShare[k]);
        }
        if (most <= step) break;
        step = most;
      }
      return step;
    };
    if (side !== 0) {
      aside.step = stepTo(side);
      return;
    }
    const right = stepTo(1);
    const left = stepTo(-1);
    if (right === 0 && left === 0) return;
    aside.side = right <= left ? 1 : -1;
    aside.step = Math.min(right, left);
  }

  /** If the point is within the margin of the body, the side of the body it is on (1 above, -1 below); else 0. */
  private entering(px: number, py: number, pz: number, margin: number): number {
    const radius = this.radius;
    let deepest = 0;
    let side = 0;
    for (let i = 0; i < RINGS - 1; i++) {
      const near = this.nearest(i * 3, px, py, pz);
      const depth = radius[i] + (radius[i + 1] - radius[i]) * near.t + margin - Math.hypot(near.dx, near.dy, near.dz);
      if (depth > deepest) {
        deepest = depth;
        side = near.dy >= 0 ? 1 : -1;
      }
    }
    return side;
  }

  /**
   * How far to move the point up (side 1) or down (side -1) to clear the body. Each stretch of the body keeps clear
   * the inside of a dome over it (or a bowl under it): the margin beyond the body's top at its middle, falling away
   * to the sides, so the move grows and shrinks smoothly as the body passes, wherever the point is.
   */
  private clearing(px: number, py: number, pz: number, margin: number, side: number): number {
    const radius = this.radius;
    let moved = 0;
    // Over again until nothing is left to clear, as clearing one stretch can meet another.
    for (let pass = 0; pass < 8; pass++) {
      let most = 0;
      const y = py + side * moved;
      for (let i = 0; i < RINGS - 1; i++) {
        const near = this.nearest(i * 3, px, y, pz);
        const reach = radius[i] + (radius[i + 1] - radius[i]) * near.t + margin;
        const need = reach - (near.dx * near.dx + near.dz * near.dz) / (2 * reach) - side * near.dy;
        if (need > most) most = need;
      }
      if (most <= 1e-4) break;
      moved += most;
    }
    return moved;
  }

  /** The nearest point to (px, py, pz) on the stretch of the body's line from the ring at `a` to the next: how far along it, and the way from it to the point. */
  private nearest(a: number, px: number, py: number, pz: number): typeof closest {
    const centre = this.centre;
    const ax = centre[a];
    const ay = centre[a + 1];
    const az = centre[a + 2];
    const dx = centre[a + 3] - ax;
    const dy = centre[a + 4] - ay;
    const dz = centre[a + 5] - az;
    const length2 = dx * dx + dy * dy + dz * dz;
    const t = length2 > 1e-12 ? clamp(((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / length2, 0, 1) : 0;
    closest.t = t;
    closest.dx = px - (ax + dx * t);
    closest.dy = py - (ay + dy * t);
    closest.dz = pz - (az + dz * t);
    return closest;
  }

  /** The polyline the body is laid along: the head first, then the flown path, newest first. Returns its number of points. */
  private buildLine(head: Readonly<HeadPose>, path: FlightPath): number {
    const limit = this.lineX.length;
    this.lineX[0] = head.x;
    this.lineY[0] = head.y;
    this.lineZ[0] = head.z;
    this.lineUpX[0] = head.upX;
    this.lineUpY[0] = head.upY;
    this.lineUpZ[0] = head.upZ;
    let count = 1;
    for (let i = 0; i < path.count && count < limit; i++) {
      path.point(i, point);
      // The newest points can lie a step ahead of where the head is drawn, between two steps. Skip those.
      if (i < 4) {
        const behind = -((point.x - head.x) * head.forwardX + (point.y - head.y) * head.forwardY + (point.z - head.z) * head.forwardZ);
        if (behind < 0.12) continue;
      }
      this.lineX[count] = point.x;
      this.lineY[count] = point.y;
      this.lineZ[count] = point.z;
      this.lineUpX[count] = point.upX;
      this.lineUpY[count] = point.upY;
      this.lineUpZ[count] = point.upZ;
      count++;
    }
    if (count < 2) {
      // No path behind the head at all: straight back from the head.
      this.lineX[1] = head.x - head.forwardX;
      this.lineY[1] = head.y - head.forwardY;
      this.lineZ[1] = head.z - head.forwardZ;
      this.lineUpX[1] = head.upX;
      this.lineUpY[1] = head.upY;
      this.lineUpZ[1] = head.upZ;
      count = 2;
    }
    return count;
  }

  /** Works out each ring's facing from the centres: toward the head along the body, the back's top, and the right side. */
  private frames(): void {
    const { centre, forward, up, right, ups } = this;
    for (let i = 0; i < RINGS; i++) {
      const at = i * 3;
      const ahead = Math.max(0, i - 1) * 3;
      const behind = Math.min(RINGS - 1, i + 1) * 3;
      let fx = centre[ahead] - centre[behind];
      let fy = centre[ahead + 1] - centre[behind + 1];
      let fz = centre[ahead + 2] - centre[behind + 2];
      const length = Math.hypot(fx, fy, fz) || 1;
      fx /= length;
      fy /= length;
      fz /= length;
      // The way up, with the part along the body taken out.
      let ux = ups[at];
      let uy = ups[at + 1];
      let uz = ups[at + 2];
      const along = ux * fx + uy * fy + uz * fz;
      ux -= fx * along;
      uy -= fy * along;
      uz -= fz * along;
      let upLength = Math.hypot(ux, uy, uz);
      if (upLength < 1e-6) {
        // The body points straight along the old up: borrow the ring ahead's.
        ux = i > 0 ? up[ahead] : 0;
        uy = i > 0 ? up[ahead + 1] : 1;
        uz = i > 0 ? up[ahead + 2] : 0;
        upLength = Math.hypot(ux, uy, uz) || 1;
      }
      ux /= upLength;
      uy /= upLength;
      uz /= upLength;
      forward[at] = fx;
      forward[at + 1] = fy;
      forward[at + 2] = fz;
      up[at] = ux;
      up[at + 1] = uy;
      up[at + 2] = uz;
      // Right = forward × up.
      right[at] = fy * uz - fz * uy;
      right[at + 1] = fz * ux - fx * uz;
      right[at + 2] = fx * uy - fy * ux;
    }
  }
}
