/**
 * The path the vehicle has flown lately: points a fixed distance apart,
 * newest first, each with the way up the vehicle had there. The dragon's body
 * is laid along it, so the body goes exactly where the head has been and leans
 * the way the head leaned. Plain arithmetic with nothing from three.js, so it
 * can be checked without a browser (tools/sim-verify/flight-check.mjs).
 *
 * Points are added in the simulation's fixed steps rather than in drawn
 * frames, so the path is the same at any frame rate and when a script steps
 * the simulation by a large amount at once.
 */

export interface PathPoint {
  x: number;
  y: number;
  z: number;
  /** The vehicle's up direction there, a unit vector. */
  upX: number;
  upY: number;
  upZ: number;
}

/** Fields per point in the ring buffer: position, then up. */
const FIELDS = 6;
/** Moving further than this in one step is a jump (a reset or a respawn), not flight (m). */
const JUMP = 25;

/**
 * Pulling the path behind a slow vehicle (see pullBehind). The stretch this
 * long nearest the vehicle is drawn onto the line straight behind it (m), the
 * pull fades out over this distance beyond it (m), and at a standstill the
 * stretch catches up with the vehicle on this time scale (s).
 */
const PULL_NECK = 2.5;
const PULL_FADE = 4;
const PULL_TIME = 0.3;
/**
 * While it is pulled, the path also has its corners rounded off, on this time
 * scale (s): a kink between neighbouring points is gone in a few hundredths of
 * a second, while a coil many metres round loosens only over many seconds.
 */
const ROUND_TIME = 0.02;
/**
 * While it is pulled, the path never bends tighter than this radius (m), so a
 * body laid along it cannot fold through itself, however long the vehicle
 * spins on the spot. Comfortably more than the dragon's thickest radius.
 */
const TIGHTEST_BEND = 1.8;
/**
 * A vehicle that is hardly moving forward carries its path along when it rises, sinks or slides (see carry): the
 * stretch nearest it fully, the far end of a path this long (m) this much less, so a dragon's tail trails a little.
 */
const CARRY_LENGTH = 27;
const CARRY_LAG = 0.25;

/** The vehicle's up direction for an attitude, with yaw, pitch and roll applied in that order as on the vehicle's mesh. */
export function upVector(yaw: number, pitch: number, roll: number, out: { x: number; y: number; z: number }) {
  const sinRoll = Math.sin(roll);
  const cosRoll = Math.cos(roll);
  const sinPitch = Math.sin(pitch);
  const cosPitch = Math.cos(pitch);
  const sinYaw = Math.sin(yaw);
  const cosYaw = Math.cos(yaw);
  out.x = sinRoll * cosYaw + cosRoll * sinPitch * sinYaw;
  out.y = cosRoll * cosPitch;
  out.z = -sinRoll * sinYaw + cosRoll * sinPitch * cosYaw;
  return out;
}

const up = { x: 0, y: 1, z: 0 };

/**
 * How much a vehicle going this fast drags its path round behind it (see
 * FlightPath.pullBehind): all of it below a tenth of its cruise speed, none
 * from half its cruise speed, easing in between.
 */
export function pullShare(speed: number, cruiseSpeed: number): number {
  const slow = 1 - Math.min(1, Math.max(0, (speed - 0.1 * cruiseSpeed) / (0.4 * cruiseSpeed)));
  return slow * slow * (3 - 2 * slow);
}

export class FlightPath {
  /** Distance between neighbouring points (m). */
  readonly spacing: number;
  /** Most points kept: enough to cover `length` metres. */
  readonly capacity: number;

  private readonly data: Float64Array;
  /** Where the newest point sits in the ring buffer, and how many points there are. */
  private newest = 0;
  private size = 0;

  /** Keeps at least `length` metres of path, with a point every `spacing` metres. */
  constructor(length: number, spacing = 0.25) {
    this.spacing = spacing;
    this.capacity = Math.ceil(length / spacing) + 2;
    this.data = new Float64Array(this.capacity * FIELDS);
  }

  get count(): number {
    return this.size;
  }

  /** Copies point `index` (0 is the newest) into `out` and returns it. */
  point<T extends PathPoint>(index: number, out: T): T {
    const slot = ((this.newest - index) % this.capacity + this.capacity) % this.capacity;
    const at = slot * FIELDS;
    const data = this.data;
    out.x = data[at];
    out.y = data[at + 1];
    out.z = data[at + 2];
    out.upX = data[at + 3];
    out.upY = data[at + 4];
    out.upZ = data[at + 5];
    return out;
  }

  /**
   * Forgets the path and lays a straight, level one behind a vehicle at this
   * place and heading, as though it had flown there. Used after the vehicle
   * has been moved rather than flown.
   */
  reset(x: number, y: number, z: number, yaw: number): void {
    const backX = Math.sin(yaw);
    const backZ = Math.cos(yaw);
    this.size = 0;
    for (let i = this.capacity - 1; i >= 0; i--) {
      this.push(x + backX * this.spacing * i, y, z + backZ * this.spacing * i, 0, 1, 0);
    }
  }

  /**
   * Notes where the vehicle is after a step. A point is kept every `spacing`
   * metres along the way, placed exactly that far from the one before, so a
   * vehicle that hovers in place adds nothing and the body behind it stays put.
   */
  record(x: number, y: number, z: number, yaw: number, pitch: number, roll: number): void {
    if (this.size === 0) {
      this.reset(x, y, z, yaw);
      return;
    }
    const data = this.data;
    let at = this.newest * FIELDS;
    let distance = Math.hypot(x - data[at], y - data[at + 1], z - data[at + 2]);
    if (distance > JUMP) {
      this.reset(x, y, z, yaw);
      return;
    }
    if (distance < this.spacing) return;
    upVector(yaw, pitch, roll, up);
    while (distance >= this.spacing) {
      const share = this.spacing / distance;
      const px = data[at] + (x - data[at]) * share;
      const py = data[at + 1] + (y - data[at + 1]) * share;
      const pz = data[at + 2] + (z - data[at + 2]) * share;
      this.push(px, py, pz, up.x, up.y, up.z);
      at = this.newest * FIELDS;
      distance = Math.hypot(x - px, y - py, z - pz);
    }
  }

  /**
   * Moves the path with a vehicle that is hardly moving forward, by `share` of how far it went this step (see
   * pullShare). Without this a dragon that rises, sinks or slides while stopped would leave a trail straight up,
   * down or sideways for its body to follow, which crumples and whips the tail about; carried, the body goes with
   * the head and the tail trails a little. Call it before `record`, with the vehicle's move since the last step.
   */
  carry(dx: number, dy: number, dz: number, share: number): void {
    if (share <= 0 || this.size === 0) return;
    const data = this.data;
    const capacity = this.capacity;
    for (let i = 0; i < this.size; i++) {
      const along = Math.min(1, (i * this.spacing) / CARRY_LENGTH);
      const k = share * (1 - CARRY_LAG * along * along * (3 - 2 * along));
      const at = ((((this.newest - i) % capacity) + capacity) % capacity) * FIELDS;
      data[at] += dx * k;
      data[at + 1] += dy * k;
      data[at + 2] += dz * k;
    }
  }

  /**
   * A vehicle that is hardly moving forward drags its path round behind it,
   * instead of leaving it where it was flown. Without this, a dragon that
   * turns on the spot, rises straight up or slides sideways would fold its
   * neck back over its own body.
   *
   * The stretch nearest the vehicle is drawn, a little late, onto the line
   * straight behind it, and the pull fades out beyond that stretch. Corners
   * are rounded off, and every point is then put back at `spacing` from the
   * one before, so the rest of the path is dragged after it like a rope and
   * keeps its length. `share` is how much of this applies: 1 at a standstill,
   * 0 at speed, where the path is left exactly as flown.
   */
  pullBehind(x: number, y: number, z: number, yaw: number, pitch: number, roll: number, share: number, dt: number): void {
    if (share <= 0 || dt <= 0 || this.size < 2) return;
    const data = this.data;
    const capacity = this.capacity;
    const slotOf = (index: number) => (((this.newest - index) % capacity) + capacity) % capacity;

    // Straight behind the vehicle, and its way up.
    const cosPitch = Math.cos(pitch);
    const backX = Math.sin(yaw) * cosPitch;
    const backY = -Math.sin(pitch);
    const backZ = Math.cos(yaw) * cosPitch;
    upVector(yaw, pitch, roll, up);

    // The stretch nearest the vehicle eases toward the line behind it: fully along the first part, less and less beyond.
    const pull = 1 - Math.exp((-dt * share) / PULL_TIME);
    for (let i = 0; i < this.size; i++) {
      const along = i * this.spacing;
      if (along >= PULL_NECK + PULL_FADE) break;
      const fade = Math.min(1, Math.max(0, (along - PULL_NECK) / PULL_FADE));
      const weight = pull * (1 - fade * fade * (3 - 2 * fade));
      const at = slotOf(i) * FIELDS;
      data[at] += (x + backX * along - data[at]) * weight;
      data[at + 1] += (y + backY * along - data[at + 1]) * weight;
      data[at + 2] += (z + backZ * along - data[at + 2]) * weight;
      data[at + 3] += (up.x - data[at + 3]) * weight;
      data[at + 4] += (up.y - data[at + 4]) * weight;
      data[at + 5] += (up.z - data[at + 5]) * weight;
    }

    // Round off corners: each point eases toward halfway between its neighbours. The newest stays with the vehicle.
    const ease = 0.5 * (1 - Math.exp((-dt * share) / ROUND_TIME));
    for (let i = 1; i < this.size - 1; i++) {
      const before = slotOf(i - 1) * FIELDS;
      const at = slotOf(i) * FIELDS;
      const after = slotOf(i + 1) * FIELDS;
      for (let k = 0; k < 3; k++) data[at + k] += ((data[before + k] + data[after + k]) * 0.5 - data[at + k]) * ease;
    }

    // Then each point back to its spacing from the one before, so the rest is dragged along,
    // turning no more sharply from one stretch to the next than the tightest bend allows.
    const most = this.spacing / TIGHTEST_BEND;
    const cosMost = Math.cos(most);
    const sinMost = Math.sin(most);
    let previous = this.newest * FIELDS;
    let lastX = 0;
    let lastY = 0;
    let lastZ = 0;
    for (let i = 1; i < this.size; i++) {
      const at = slotOf(i) * FIELDS;
      let ex = data[at] - data[previous];
      let ey = data[at + 1] - data[previous + 1];
      let ez = data[at + 2] - data[previous + 2];
      const length = Math.hypot(ex, ey, ez);
      if (length < 1e-9) {
        // On top of the point before: carry straight on.
        ex = lastX;
        ey = lastY;
        ez = lastZ;
      } else {
        ex /= length;
        ey /= length;
        ez /= length;
      }
      if (i > 1) {
        const cos = ex * lastX + ey * lastY + ez * lastZ;
        if (cos < cosMost) {
          // Too sharp: turn it back toward the stretch before, to the sharpest bend allowed, in the plane of the two.
          let px = ex - lastX * cos;
          let py = ey - lastY * cos;
          let pz = ez - lastZ * cos;
          const across = Math.hypot(px, py, pz);
          if (across < 1e-9) {
            px = 0;
            py = 0;
            pz = 0;
          } else {
            px /= across;
            py /= across;
            pz /= across;
          }
          ex = lastX * cosMost + px * sinMost;
          ey = lastY * cosMost + py * sinMost;
          ez = lastZ * cosMost + pz * sinMost;
        }
      }
      data[at] = data[previous] + ex * this.spacing;
      data[at + 1] = data[previous + 1] + ey * this.spacing;
      data[at + 2] = data[previous + 2] + ez * this.spacing;
      lastX = ex;
      lastY = ey;
      lastZ = ez;
      previous = at;
    }
  }

  private push(x: number, y: number, z: number, upX: number, upY: number, upZ: number): void {
    this.newest = (this.newest + 1) % this.capacity;
    const at = this.newest * FIELDS;
    const data = this.data;
    data[at] = x;
    data[at + 1] = y;
    data[at + 2] = z;
    data[at + 3] = upX;
    data[at + 4] = upY;
    data[at + 5] = upZ;
    this.size = Math.min(this.capacity, this.size + 1);
  }
}
