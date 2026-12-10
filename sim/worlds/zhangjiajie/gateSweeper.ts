import * as THREE from "three/webgpu";
import { PLAZA, UNIFORM } from "./gate";

/**
 * A sweeper who keeps the plaza clean, as the staff of China's scenic spots sweep their paths all day long: in the
 * staff's dark blue (as the ticket seller and the plane's attendant, gate.ts), under the broad conical straw hat that
 * farmers and street sweepers wear against the sun and the rain, with a broom of bamboo twigs bound to a bamboo pole.
 *
 * They work the plaza's corner between the ticket booth and the family standing by the balustrade, out of the visitors'
 * way (gateVisitors.ts): up and down it in lanes a metre apart, eastward, walking slowly along each and sweeping across
 * it stroke after stroke, so that the fallen leaves (gateLeaves.ts) go a little farther east at each lane and gather by
 * the balustrade on the east side. At the end of a lane they come round onto the next; from the last they walk back to
 * the first with the broom held up. The broom's twigs drag on the paving as it is pushed and spring back as it is
 * lifted for the next stroke.
 *
 * A walker who comes near holds them up: they stop, lean on the broom, turn to the walker with a little nod, and step
 * out of the way of one who comes right up; once the walker has gone they take up the work where they left it. Where
 * they are depends on the sim's clock alone, less the time the walker has held them up, so that a still at a set time
 * shows them at the same place in their work.
 *
 * They are drawn with the gate's people, as the same cone, ball and dots (gateScene.ts), with the hat on their head and
 * the broom (both made here) held against their right side. Everything is in the gate's frame (see gate.ts), heights in
 * world metres.
 */

/** The lanes: the first and the last x, and how far apart (a little less than a stroke reaches across, so that each lane takes up the leaves the one before left at its side). */
const LANES = { first: 8.5, last: 27.5, apart: 1 } as const;
/** How many lanes: an even number, so that the last ends at the south end, where the first begins. */
const LANE_COUNT = Math.round((LANES.last - LANES.first) / LANES.apart) + 1;
/** Where the lanes end, z: clear of the queue at the booth's window to the north and of the family to the south (gate.ts, PEOPLE) by more than the broom reaches. */
const ENDS = { north: PLAZA.north + 31, south: PLAZA.north + 41 } as const;
/** How fast they go, metres a second: along a lane as they sweep, and walking back to the first. */
const PACE = { sweep: 0.28, back: 0.8 } as const;
/** How long they take to come round onto the next lane, and to turn on the spot before and after walking back, seconds. */
const ROUND_TIME = 3.6;
const FACE_TIME = 1.6;
const LANE_LENGTH = ENDS.south - ENDS.north;
const SWEEP_TIME = LANE_LENGTH / PACE.sweep;
const BACK_TIME = (LANES.last - LANES.first) / PACE.back;
/** The whole of the work, once over the corner, seconds. */
const CYCLE = LANE_COUNT * SWEEP_TIME + (LANE_COUNT - 1) * ROUND_TIME + 2 * FACE_TIME + BACK_TIME;

/**
 * A stroke of the broom: how long one takes, seconds, and the share of it spent pushing (the rest lifting it back for
 * the next); how far to either side of the lane it reaches; how far out in front its twigs lie at the ends of the
 * stroke and straight ahead (it swings round the sweeper); and how high it is lifted on the way back, metres.
 */
const STROKE = { period: 1.3, push: 0.58, reach: 0.48, out: [0.7, 0.84], lift: 0.07 } as const;
/**
 * The broom, metres at full size: the pole from the binding to its end, the twigs from the binding to the ground, how
 * far their tips spread to either side along the ground, how thick the bundle is where it is bound, the pole's radius
 * and where its nodes are (along it from the binding), and how many twigs are drawn.
 */
const BROOM = { pole: 1.0, twigs: 0.5, spread: 0.25, bundle: 0.03, radius: 0.015, nodes: [0.3, 0.6, 0.9], count: 36 } as const;
/** Where the sweeper holds the broom, in their own frame at full size (x to their right, z behind them): against their right side at their middle. */
export const SWEEPER_HAND = { x: 0.15, y: 0.46, z: -0.06 } as const;
/** Where the middle of the broom's twig tips is while they carry it, and while they hold it still (a walker near), in their own frame. */
const CARRY = { x: 0.42, y: 0.1, z: -0.5 } as const;
const REST = { x: 0.4, y: 0, z: -0.45 } as const;
/** How far the twigs' tips drag behind the stroke at full speed, metres, and the stroke speed that is (m/s). */
const DRAG = { most: 0.06, at: 1.6 } as const;

/** A walker nearer than the first of these holds them up; once the walker is farther than the second they take up their work again (metres). */
const HELD = { near: 2.4, far: 3.2 } as const;
/** How long they take to stop for a walker, and to start again, seconds. */
const STOP_TIME = 0.35;
const START_TIME = 1.1;
/** They keep a walker at least this far off, metres, stepping aside over the first of these times (s) and back over the second, and never more than this far from their work. */
const ROOM = 0.9;
const DODGE_TIME = 0.35;
const RETURN_TIME = 1.5;
const MOST_DODGE = 1.4;
/** The little nod they give a walker who stops by: how long it takes (s), how far down the head goes and the body leans (radians), and how long before they give another (s). */
const GREETING = { time: 1.1, nod: 0.32, bow: 0.12, again: 20 } as const;
/** Their steps, metres, along a lane and otherwise; how high they bob, metres, and how far they rock from foot to foot, radians. */
const STEP = { sweep: 0.36, walk: 0.55 } as const;
const BOB = { sweep: 0.012, walk: 0.035 } as const;
const WADDLE = { sweep: 0.025, walk: 0.06 } as const;
/** As they sweep, how far they lean forward and look down at the broom, and how far they turn with it, radians. */
const LEAN = 0.07;
const LOOK_DOWN = 0.3;
const TWIST = 0.18;
/** The sunlight over the corner is read on a grid this many metres apart (gateScene.ts reads it). */
const SUN_STEP = 2;
const SUN_FROM = { x: LANES.first - 1, z: ENDS.north - 1 } as const;
const SUN_COLUMNS = Math.ceil((LANES.last - LANES.first + 2) / SUN_STEP) + 1;
const SUN_ROWS = Math.ceil((LANE_LENGTH + 2) / SUN_STEP) + 1;

/** The straw of the hat, the darker strip bound round its rim, and the knot at its top (linear RGB). */
const STRAW = [0.58, 0.47, 0.26] as const;
const RIM = [0.34, 0.26, 0.12] as const;
/** The broom's colours (linear RGB): the pole's dry bamboo and its nodes, the twigs (two kinds), the dense twigs inside the bundle, and the red cord it is bound with. */
const BAMBOO = [0.5, 0.38, 0.18] as const;
const NODE = [0.3, 0.21, 0.08] as const;
const TWIG = [
  [0.29, 0.2, 0.08],
  [0.25, 0.21, 0.09],
] as const;
const BUNDLE = [0.24, 0.16, 0.065] as const;
const CORD = [0.35, 0.05, 0.04] as const;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const mod = (value: number, period: number) => value - period * Math.floor(value / period);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Where the work has them at a moment of it: their place, which way they face, and what they are doing. */
interface Work {
  x: number;
  z: number;
  facing: number;
  /** 1 sweeping, 0 carrying the broom, and between as they take it up or put it by at the ends of a lane. */
  sweeping: number;
  /** Which way the stroke pushes, in their own frame: 1 to their right, -1 to their left (always east). */
  side: number;
  /** How fast they walk, metres a second, and how far they have walked in this part of the work, for their steps. */
  speed: number;
  walked: number;
}

/** Where the work has them `w` seconds into it (any number of times over). */
function workAt(w: number, out: Work): Work {
  let t = mod(w, CYCLE);
  const laneTime = SWEEP_TIME + ROUND_TIME;
  const k = Math.min(LANE_COUNT - 1, Math.floor(t / laneTime));
  t -= k * laneTime;
  const x = LANES.first + k * LANES.apart;
  // The even lanes are swept northward from the south end, the odd ones southward.
  const north = k % 2 === 0;
  out.side = north ? 1 : -1;
  if (t < SWEEP_TIME) {
    out.x = x;
    out.z = north ? ENDS.south - PACE.sweep * t : ENDS.north + PACE.sweep * t;
    out.facing = north ? 0 : Math.PI;
    out.sweeping = Math.min(smooth(0, 0.7, t), smooth(0, 0.7, SWEEP_TIME - t));
    out.speed = PACE.sweep;
    out.walked = PACE.sweep * t;
    return out;
  }
  t -= SWEEP_TIME;
  out.sweeping = 0;
  if (k < LANE_COUNT - 1) {
    // Round onto the next lane: half a circle out past the end of this one, facing the way they go.
    const r = LANES.apart / 2;
    const theta = Math.PI * (1 - t / ROUND_TIME);
    out.x = x + r + r * Math.cos(theta);
    out.z = north ? ENDS.north - r * Math.sin(theta) : ENDS.south + r * Math.sin(theta);
    out.facing = Math.atan2(-Math.sin(theta), north ? -Math.cos(theta) : Math.cos(theta));
    out.speed = (Math.PI * r) / ROUND_TIME;
    out.walked = out.speed * t;
    return out;
  }
  // After the last lane: turned to face west, back along the south end to the first lane, and turned to face north.
  out.speed = 0;
  out.walked = 0;
  out.z = ENDS.south;
  if (t < FACE_TIME) {
    out.x = LANES.last;
    out.facing = Math.PI - (Math.PI / 2) * smooth(0, 1, t / FACE_TIME);
    return out;
  }
  t -= FACE_TIME;
  if (t < BACK_TIME) {
    out.x = LANES.last - PACE.back * t;
    out.facing = Math.PI / 2;
    out.speed = PACE.back;
    out.walked = PACE.back * t;
    return out;
  }
  t -= BACK_TIME;
  out.x = LANES.first;
  out.facing = (Math.PI / 2) * (1 - smooth(0, 1, t / FACE_TIME));
  return out;
}

/**
 * Where a leaf lying at (x, z) has been swept to by the clock's `time`, as the work has gone so far with nobody holding
 * the sweeper up: lane after lane eastward, each gathering what it sweeps in a row along the next, and once the last is
 * done, all in a row by the balustrade. Its new x, or null where the broom has not been yet. `r` (0 to 1) spreads the
 * row out. For laying the leaves out afresh (gateLeaves.ts), so that the sweeper is seen in the midst of their work.
 */
export function sweptTo(x: number, z: number, time: number, r: number): number | null {
  if (z < ENDS.north - 0.3 || z > ENDS.south + 0.3 || x < LANES.first - STROKE.reach || x > LANES.last + STROKE.reach) return null;
  const t = mod(time, CYCLE);
  const laneTime = SWEEP_TIME + ROUND_TIME;
  const k = Math.min(LANE_COUNT - 1, Math.floor(t / laneTime));
  const into = t - k * laneTime;
  const lane = LANES.first + k * LANES.apart;
  const spread = (r - 0.5) * 0.5;
  // The leaves a stroke leaves at the end of its reach, a little past the lane's side.
  const row = STROKE.reach + 0.27;
  if (k === LANE_COUNT - 1 && into > SWEEP_TIME) return lane + row + spread * 0.6;
  // How far along this lane the broom has come.
  const come = Math.min(into, SWEEP_TIME) * PACE.sweep;
  const swept = k % 2 === 0 ? z > ENDS.south - come : z < ENDS.north + come;
  if (x < lane - LANES.apart / 2) return swept ? lane + row + spread : lane - LANES.apart + row + spread;
  if (x < lane + LANES.apart / 2 && swept) return lane + row + spread;
  return null;
}

/** The broom's twigs on the ground, in the gate's frame, for the leaves (gateLeaves.ts) to be pushed by. */
export interface Broom {
  /** The middle of the twigs' tips, and how fast it moves (m/s). */
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Whether it is pressed to the ground, pushing. */
  down: boolean;
  /** The way the line of the tips runs along the ground (a unit vector), and how far it reaches to either side of the middle, metres. */
  alongX: number;
  alongZ: number;
  half: number;
}

/** Where the sweeper is and how they hold themselves this frame, laid out as the visitors' are (gateVisitors.ts), for gateScene.ts to draw them with. */
export class GateSweeper {
  readonly count = 1;
  readonly size = Float32Array.of(1);
  readonly colour: readonly (readonly [number, number, number])[] = [UNIFORM];
  readonly x = new Float32Array(1);
  readonly y = new Float32Array(1).fill(PLAZA.y);
  readonly z = new Float32Array(1);
  /** Which way their body faces: the way they work, turned with the stroke. */
  readonly facing = new Float32Array(1);
  readonly walking = new Float32Array(1);
  readonly speed = new Float32Array(1);
  readonly bob = new Float32Array(1);
  readonly roll = new Float32Array(1);
  readonly lean = new Float32Array(1);
  readonly squash = new Float32Array(1);
  readonly nod = new Float32Array(1);
  readonly look = new Float32Array(1);
  readonly heed = new Float32Array(1).fill(1);
  readonly bounce = new Float32Array(1);
  readonly breath = new Float32Array(1).fill(1);
  readonly sunlit = new Float32Array(1).fill(1);
  /** The middle of the broom's twig tips, in the gate's frame: where gateScene.ts lays the broom out from. */
  readonly tips = new THREE.Vector3();
  /** The way the broom's twigs face (a level unit vector in the gate's frame: the way the stroke pushes), and how far behind the stroke their tips drag. */
  readonly face = new THREE.Vector3(1, 0, 0);
  readonly drag = new THREE.Vector3();
  /** The broom on the ground, for the leaves. */
  readonly broom: Broom = { x: 0, z: 0, vx: 0, vz: 0, down: false, alongX: 0, alongZ: -1, half: BROOM.spread };

  private readonly work: Work = { x: 0, z: 0, facing: 0, sweeping: 0, side: 1, speed: 0, walked: 0 };
  /** How long the walker has held them up in all, seconds: their work is that far behind the clock. */
  private lag = 0;
  /** How far they have stopped for a walker, 0 to 1, and whether a walker holds them up just now. */
  private held = 0;
  private holding = false;
  /** How far they have stepped aside out of a walker's way, metres. */
  private asideX = 0;
  private asideZ = 0;
  private clock: number | null = null;
  private greeted = -Infinity;
  private sunlight: Float32Array | null = null;

  /** Points over the corner they sweep, at the height of their middle: where to read the sunlight (gateScene.ts). */
  sunPoints(): { x: number; y: number; z: number }[] {
    const points: { x: number; y: number; z: number }[] = [];
    for (let row = 0; row < SUN_ROWS; row++) for (let column = 0; column < SUN_COLUMNS; column++) points.push({ x: SUN_FROM.x + column * SUN_STEP, y: PLAZA.y + 0.7, z: SUN_FROM.z + row * SUN_STEP });
    return points;
  }

  /** The sunlight at each of `sunPoints`, 0 to 1. */
  light(values: Float32Array): void {
    this.sunlight = values;
  }

  /** Where they are if they are walking (not stopped for the walker), for the pigeons to keep out of their way (gateLife.ts). */
  passing(): { x: number; z: number } | null {
    return this.held < 0.5 && this.work.speed > 0 ? { x: this.x[0], z: this.z[0] } : null;
  }

  /**
   * Moves them on to the sim's clock `time`, seconds. `walker` is the walker's feet in the gate's frame, or null, and
   * `joining` whether they are joining in with the walker's emote just now (gateScene.ts), which stops their work too.
   */
  update(time: number, walker: { x: number; z: number } | null, joining: boolean): void {
    // A jump of the clock, or the first frame: back at their work as the clock has it.
    if (this.clock === null || time < this.clock || time - this.clock > 0.5) {
      this.lag = 0;
      this.held = 0;
      this.holding = false;
      this.asideX = this.asideZ = 0;
      this.greeted = -Infinity;
      this.clock = null;
    }
    const dt = this.clock === null ? 0 : time - this.clock;
    const first = this.clock === null;
    this.clock = time;

    // Held up by a walker near them, and let go once the walker has gone a little farther.
    const before = workAt(time - this.lag, this.work);
    const off = walker ? Math.hypot(walker.x - before.x - this.asideX, walker.z - before.z - this.asideZ) : Infinity;
    if (off < HELD.near || joining) this.holding = true;
    else if (off > HELD.far) this.holding = false;
    if (dt > 0) this.held += ((this.holding ? 1 : 0) - this.held) * (1 - Math.exp(-dt / (this.holding ? STOP_TIME : START_TIME)));
    const held = smooth(0, 1, this.held);
    this.lag += held * dt;
    if (this.holding && this.held > 0.6 && time - this.greeted > GREETING.again) this.greeted = time;
    const work = workAt(time - this.lag, this.work);

    // Out of the walker's way: aside from them as far as keeps them ROOM off, and back to the work once they have gone.
    if (dt > 0) {
      const baseX = work.x;
      const baseZ = work.z;
      let wantX = 0;
      let wantZ = 0;
      let ease = RETURN_TIME;
      if (walker) {
        const dx = baseX + this.asideX - walker.x;
        const dz = baseZ + this.asideZ - walker.z;
        const apart = Math.hypot(dx, dz);
        if (apart < ROOM) {
          const away = apart > 1e-3 ? 1 / apart : 0;
          wantX = this.asideX + (apart > 1e-3 ? dx * away : 1) * (ROOM - apart);
          wantZ = this.asideZ + dz * away * (ROOM - apart);
          ease = DODGE_TIME;
        } else if (Math.hypot(baseX - walker.x, baseZ - walker.z) < ROOM + 0.1) {
          // Going back now would bring them into the walker: they stay aside.
          wantX = this.asideX;
          wantZ = this.asideZ;
        }
      }
      const most = Math.hypot(wantX, wantZ);
      if (most > MOST_DODGE) {
        wantX *= MOST_DODGE / most;
        wantZ *= MOST_DODGE / most;
      }
      const k = 1 - Math.exp(-dt / ease);
      this.asideX += (wantX - this.asideX) * k;
      this.asideZ += (wantZ - this.asideZ) * k;
    }
    const x = clamp(work.x + this.asideX, -PLAZA.halfWidth + 0.9, PLAZA.halfWidth - 0.9);
    const z = clamp(work.z + this.asideZ, PLAZA.north + 0.9, PLAZA.south - 0.9);
    this.x[0] = x;
    this.z[0] = z;

    // The broom: the stroke where they sweep, carried between lanes, and held still while a walker is near.
    const sweeping = work.sweeping;
    const phase = mod((time - this.lag) / STROKE.period, 1);
    let across: number;
    let out: number;
    let lift: number;
    let pushing: boolean;
    if (phase < STROKE.push) {
      across = -STROKE.reach + 2 * STROKE.reach * smooth(0, 1, phase / STROKE.push);
      out = mix(STROKE.out[1], STROKE.out[0], (across / STROKE.reach) ** 2);
      lift = 0;
      pushing = true;
    } else {
      const back = (phase - STROKE.push) / (1 - STROKE.push);
      across = STROKE.reach - 2 * STROKE.reach * smooth(0, 1, back);
      out = STROKE.out[0] - 0.05 * Math.sin(Math.PI * back);
      lift = STROKE.lift * Math.sin(Math.PI * back);
      pushing = false;
    }
    let tipX = mix(CARRY.x, across * work.side, sweeping);
    let tipY = mix(CARRY.y, lift, sweeping);
    let tipZ = mix(CARRY.z, -out, sweeping);
    tipX = mix(tipX, REST.x, held);
    tipY = mix(tipY, REST.y, held);
    tipZ = mix(tipZ, REST.z, held);
    // Their own frame turned to the way they work (as the body is, before the stroke turns it).
    const cos = Math.cos(work.facing);
    const sin = Math.sin(work.facing);
    const tipsX = x + tipX * cos + tipZ * sin;
    const tipsZ = z - tipX * sin + tipZ * cos;
    if (!first && dt > 1e-4) {
      // How fast the tips move, eased a little so that one short frame does not throw the leaves.
      const k = 1 - Math.exp(-dt / 0.04);
      this.broom.vx += ((tipsX - this.tips.x) / dt - this.broom.vx) * k;
      this.broom.vz += ((tipsZ - this.tips.z) / dt - this.broom.vz) * k;
    } else if (first) {
      this.broom.vx = this.broom.vz = 0;
    }
    this.tips.set(tipsX, PLAZA.y + tipY, tipsZ);
    this.face.set(cos, 0, -sin);
    const going = Math.hypot(this.broom.vx, this.broom.vz);
    const dragged = tipY < 0.01 && going > 0.05 ? (DRAG.most * Math.min(1, going / DRAG.at)) / going : 0;
    this.drag.set(-this.broom.vx * dragged, 0, -this.broom.vz * dragged);
    this.broom.x = tipsX;
    this.broom.z = tipsZ;
    this.broom.down = pushing && sweeping > 0.8 && held < 0.2;
    this.broom.alongX = -sin;
    this.broom.alongZ = -cos;

    // Their body: bent to the work, turned a little with each stroke, looking down at the broom; up and turned to a
    // walker who stops by, with a nod.
    const working = sweeping * (1 - held);
    const stepping = work.speed > 0 ? 1 - held : 0;
    const level = sweeping > 0.5 ? "sweep" : "walk";
    const stride = Math.PI * (work.walked / STEP[level]);
    this.bob[0] = BOB[level] * Math.abs(Math.sin(stride)) * stepping;
    this.roll[0] = WADDLE[level] * Math.sin(stride) * stepping;
    const greeting = time - this.greeted < GREETING.time ? Math.sin((Math.PI * (time - this.greeted)) / GREETING.time) : 0;
    this.facing[0] = work.facing - TWIST * (across / STROKE.reach) * working;
    this.lean[0] = LEAN * working + GREETING.bow * greeting;
    this.nod[0] = LOOK_DOWN * working + GREETING.nod * greeting;
    // Their eyes on the broom's tips as they sweep (turned from the way the body faces); otherwise looking about a little.
    this.look[0] = Math.atan2(-tipX, -tipZ) * working - (this.facing[0] - work.facing) + (1 - working) * 0.3 * Math.sin(time * 0.45 + 2.3);
    this.heed[0] = 0.55 + 0.45 * held;
    this.walking[0] = 1 - held;
    this.speed[0] = work.speed * (1 - held);
    if (this.sunlight) {
      const u = clamp((x - SUN_FROM.x) / SUN_STEP, 0, SUN_COLUMNS - 1.001);
      const v = clamp((z - SUN_FROM.z) / SUN_STEP, 0, SUN_ROWS - 1.001);
      const c = Math.floor(u);
      const r = Math.floor(v);
      const at00 = this.sunlight[r * SUN_COLUMNS + c];
      const at10 = this.sunlight[r * SUN_COLUMNS + c + 1];
      const at01 = this.sunlight[(r + 1) * SUN_COLUMNS + c];
      const at11 = this.sunlight[(r + 1) * SUN_COLUMNS + c + 1];
      this.sunlit[0] = mix(mix(at00, at10, u - c), mix(at01, at11, u - c), v - r);
    }
  }
}

/** A stable random number from 0 to 1 for a twig's `part`. */
function hashed(twig: number, part: number): number {
  const s = Math.sin(twig * 127.1 + part * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * The sweeper's straw hat, made to sit on a head the size of a person's at full size whose middle is at the origin: a
 * broad shallow cone of woven straw, its rings a little lighter and darker in turn, a darker strip bound round the rim
 * and a knot at the top. Drawn with the people's gear, double-sided, so that its underside shows from below.
 */
export function sweeperHatGeometry(paint: (geometry: THREE.BufferGeometry, colour: (x: number, y: number, z: number) => readonly [number, number, number]) => THREE.BufferGeometry, join: (parts: readonly THREE.BufferGeometry[]) => THREE.BufferGeometry): THREE.BufferGeometry {
  // Over the head (radius 0.25), clear of it by a few millimetres where the cone comes nearest it.
  const radius = 0.37;
  const height = 0.17;
  const rim = 0.11;
  const rings = 10;
  const cone = paint(new THREE.ConeGeometry(radius, height, 48, rings, true).translate(0, rim + height / 2, 0), (x, y, z) => {
    const ring = Math.round(((y - rim) / height) * rings);
    const tone = (ring % 2 === 0 ? 1 : 0.84) * (0.94 + 0.06 * Math.sin(Math.atan2(z, x) * 23));
    return [STRAW[0] * tone, STRAW[1] * tone, STRAW[2] * tone];
  });
  const band = paint(new THREE.CylinderGeometry(radius + 0.004, radius + 0.004, 0.016, 48, 1, true).translate(0, rim + 0.006, 0), () => RIM);
  const knot = paint(new THREE.SphereGeometry(0.022, 10, 6).translate(0, rim + height - 0.006, 0), () => RIM);
  for (const part of [cone, band, knot]) part.deleteAttribute("uv");
  return join([cone, band, knot]);
}

/**
 * The broom, laid out afresh each frame in the gate's frame from where its twigs' tips are and where the sweeper holds
 * it (as the guide's pennant is, gateScene.ts): a pole of dry bamboo with its nodes, the bundle of twigs bound to its
 * foot with a red cord, and the twigs fanned out from there to the ground, bowed and dragging behind the stroke.
 */
export class SweeperBroom {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly corners: Float32Array;
  private readonly position: THREE.BufferAttribute;
  /** Where along the pole its rings are, from the binding (metres at full size), and how thick it is there. */
  private readonly poleRings: readonly { at: number; radius: number; node: boolean }[];
  private readonly offsets: { pole: number; top: number; cord: number; bundle: number; twigs: number };

  constructor(material: THREE.Material) {
    const rings: { at: number; radius: number; node: boolean }[] = [{ at: -0.03, radius: BROOM.radius, node: false }];
    for (const node of BROOM.nodes) {
      rings.push({ at: node - 0.012, radius: BROOM.radius, node: false });
      rings.push({ at: node, radius: BROOM.radius * 1.18, node: true });
      rings.push({ at: node + 0.012, radius: BROOM.radius, node: false });
    }
    rings.push({ at: BROOM.pole, radius: BROOM.radius * 0.95, node: false });
    this.poleRings = rings;
    const POLE_SIDES = 6;
    const CORD_SIDES = 8;
    const BUNDLE_COLUMNS = 7;
    const pole = rings.length * POLE_SIDES;
    const top = pole;
    const cord = top + 1;
    const bundle = cord + 2 * CORD_SIDES;
    const twigs = bundle + 2 * BUNDLE_COLUMNS;
    const total = twigs + BROOM.count * 2 * 4 * 2;
    this.offsets = { pole: 0, top, cord, bundle, twigs };
    this.corners = new Float32Array(total * 3);
    const colours = new Float32Array(total * 3);
    const index: number[] = [];
    const paint = (vertex: number, c: readonly number[], shade = 1) => colours.set([c[0] * shade, c[1] * shade, c[2] * shade], vertex * 3);
    // The pole: rings of six round it, closed at the top.
    rings.forEach((ring, r) => {
      for (let s = 0; s < POLE_SIDES; s++) paint(r * POLE_SIDES + s, ring.node ? NODE : BAMBOO, 0.92 + 0.08 * Math.cos((s / POLE_SIDES) * Math.PI * 2));
      if (r > 0) {
        for (let s = 0; s < POLE_SIDES; s++) {
          const a = (r - 1) * POLE_SIDES + s;
          const b = (r - 1) * POLE_SIDES + ((s + 1) % POLE_SIDES);
          index.push(a, b, a + POLE_SIDES, b, b + POLE_SIDES, a + POLE_SIDES);
        }
      }
    });
    paint(top, NODE);
    for (let s = 0; s < POLE_SIDES; s++) index.push((rings.length - 1) * POLE_SIDES + s, (rings.length - 1) * POLE_SIDES + ((s + 1) % POLE_SIDES), top);
    // The cord: a short band round the bundle.
    for (let s = 0; s < CORD_SIDES; s++) {
      paint(cord + s, CORD);
      paint(cord + CORD_SIDES + s, CORD, 0.8);
      const a = cord + s;
      const b = cord + ((s + 1) % CORD_SIDES);
      index.push(a, b, a + CORD_SIDES, b, b + CORD_SIDES, a + CORD_SIDES);
    }
    // The bundle: a sheet from the binding out toward the tips, the dense twigs inside the fan.
    for (let c = 0; c < BUNDLE_COLUMNS; c++) {
      paint(bundle + c, BUNDLE);
      paint(bundle + BUNDLE_COLUMNS + c, BUNDLE, 1.25);
      if (c > 0) index.push(bundle + c - 1, bundle + c, bundle + BUNDLE_COLUMNS + c - 1, bundle + c, bundle + BUNDLE_COLUMNS + c, bundle + BUNDLE_COLUMNS + c - 1);
    }
    // The twigs: each two thin crossed strips in four rows from the binding to the tip, lighter toward the tip.
    for (let t = 0; t < BROOM.count; t++) {
      const kind = TWIG[hashed(t, 1) < 0.7 ? 0 : 1];
      const shade = 0.8 + 0.4 * hashed(t, 2);
      for (let strip = 0; strip < 2; strip++) {
        const first = twigs + (t * 2 + strip) * 8;
        for (let row = 0; row < 4; row++) {
          paint(first + row * 2, kind, shade * (0.8 + 0.1 * row));
          paint(first + row * 2 + 1, kind, shade * (0.8 + 0.1 * row));
          if (row > 0) {
            const a = first + (row - 1) * 2;
            index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
      }
    }
    this.geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(this.corners, 3);
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute("position", this.position);
    this.geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
    this.geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(total * 3), 3));
    this.geometry.setIndex(index);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = "gate-sweeper-broom";
  }

  /**
   * Lays the broom out: `tips` the middle of the twigs' tips, `hand` where the sweeper holds it, `face` the level way
   * its twigs face (the way the stroke pushes), `drag` how far their tips trail behind the stroke, all in the gate's
   * frame (`drag` at full size), `size` the sweeper's (less as they shrink out of the camera's way), and `ground` the
   * height of the paving under them, which no twig goes below.
   */
  lay(tips: THREE.Vector3, hand: THREE.Vector3, face: THREE.Vector3, drag: THREE.Vector3, size: number, ground: number): void {
    const v = this.corners;
    const set = (vertex: number, x: number, y: number, z: number) => {
      v[vertex * 3] = x;
      v[vertex * 3 + 1] = y;
      v[vertex * 3 + 2] = z;
    };
    const dragX = drag.x * size;
    const dragZ = drag.z * size;
    // Up the pole, from the tips toward the hand.
    let ux = hand.x - tips.x;
    let uy = hand.y - tips.y;
    let uz = hand.z - tips.z;
    const length = Math.hypot(ux, uy, uz) || 1;
    ux /= length;
    uy /= length;
    uz /= length;
    // The way the twigs face, square to the pole, and the way along the ground their tips spread, square to both that and up.
    const along = face.x * ux + face.y * uy + face.z * uz;
    let nx = face.x - along * ux;
    let ny = face.y - along * uy;
    let nz = face.z - along * uz;
    const n = Math.hypot(nx, ny, nz) || 1;
    nx /= n;
    ny /= n;
    nz /= n;
    let gx = -nz;
    let gz = nx;
    const g = Math.hypot(gx, gz) || 1;
    gx /= g;
    gz /= g;
    // A third way, square to the pole and to the way the twigs face, for the pole's and the cord's rings.
    const wx = uy * nz - uz * ny;
    const wy = uz * nx - ux * nz;
    const wz = ux * ny - uy * nx;
    const bx = tips.x + ux * BROOM.twigs * size;
    const by = tips.y + uy * BROOM.twigs * size;
    const bz = tips.z + uz * BROOM.twigs * size;
    const ring = (first: number, sides: number, cx: number, cy: number, cz: number, radius: number) => {
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const c = Math.cos(a) * radius;
        const d = Math.sin(a) * radius;
        set(first + s, cx + nx * c + wx * d, cy + ny * c + wy * d, cz + nz * c + wz * d);
      }
    };
    this.poleRings.forEach((r, i) => ring(this.offsets.pole + i * 6, 6, bx + ux * r.at * size, by + uy * r.at * size, bz + uz * r.at * size, r.radius * size));
    const end = BROOM.pole * size;
    set(this.offsets.top, bx + ux * end, by + uy * end, bz + uz * end);
    ring(this.offsets.cord, 8, bx - ux * 0.02 * size, by - uy * 0.02 * size, bz - uz * 0.02 * size, BROOM.bundle * 1.25 * size);
    ring(this.offsets.cord + 8, 8, bx + ux * 0.045 * size, by + uy * 0.045 * size, bz + uz * 0.045 * size, BROOM.bundle * 1.1 * size);
    // The bundle's sheet: across the binding, and across most of the way to the tips.
    const floor = ground + 0.004;
    for (let c = 0; c < 7; c++) {
      const s = (c / 6) * 2 - 1;
      set(this.offsets.bundle + c, bx + gx * s * BROOM.bundle * size, by, bz + gz * s * BROOM.bundle * size);
      const tx = tips.x + gx * s * BROOM.spread * 0.9 * size + dragX * 0.8;
      const tz = tips.z + gz * s * BROOM.spread * 0.9 * size + dragZ * 0.8;
      set(this.offsets.bundle + 7 + c, bx + (tx - bx) * 0.88, Math.max(floor, by + (tips.y - by) * 0.88), bz + (tz - bz) * 0.88);
    }
    // The twigs: from the bundle at the binding to their tips along the ground, each bowed its own way.
    for (let t = 0; t < BROOM.count; t++) {
      const s = (t / (BROOM.count - 1)) * 2 - 1 + (hashed(t, 3) - 0.5) * 0.08;
      const fromG = (hashed(t, 4) - 0.5) * 2 * BROOM.bundle * size;
      const fromN = (hashed(t, 5) - 0.5) * 2 * BROOM.bundle * size;
      const ax = bx + gx * fromG + nx * fromN;
      const ay = by + ny * fromN;
      const az = bz + gz * fromG + nz * fromN;
      // The tip: spread along the ground, some a little out of the fan's line, the outer ones dragging the more; a few
      // shorter twigs end above the ground.
      const reach = 0.88 + 0.16 * hashed(t, 6);
      const outN = (hashed(t, 7) - 0.5) * 0.09 * size;
      const trail = 0.7 + 0.3 * Math.abs(s);
      let tx = tips.x + gx * s * BROOM.spread * size + nx * outN + dragX * trail;
      let ty = tips.y + 0.012 * hashed(t, 8) * size;
      let tz = tips.z + gz * s * BROOM.spread * size + nz * outN + dragZ * trail;
      tx = ax + (tx - ax) * Math.min(1, reach);
      ty = Math.max(floor, ay + (ty - ay) * Math.min(1, reach));
      tz = az + (tz - az) * Math.min(1, reach);
      // Bowed out to one side of the fan and arched up a little off the ground.
      const bow = (hashed(t, 9) - 0.5) * 0.05 * size;
      const mx = (ax + tx) / 2 + nx * bow + dragX * 0.3;
      const my = (ay + ty) / 2 + ny * bow + 0.02 * size;
      const mz = (az + tz) / 2 + nz * bow + dragZ * 0.3;
      let dx = tx - ax;
      let dy = ty - ay;
      let dz = tz - az;
      const d = Math.hypot(dx, dy, dz) || 1;
      dx /= d;
      dy /= d;
      dz /= d;
      // Square to the twig: one strip across the fan, the other through it.
      let cx = dy * nz - dz * ny;
      let cy = dz * nx - dx * nz;
      let cz = dx * ny - dy * nx;
      const cLength = Math.hypot(cx, cy, cz) || 1;
      cx /= cLength;
      cy /= cLength;
      cz /= cLength;
      for (let strip = 0; strip < 2; strip++) {
        const first = this.offsets.twigs + (t * 2 + strip) * 8;
        const sx = strip === 0 ? cx : nx;
        const sy = strip === 0 ? cy : ny;
        const sz = strip === 0 ? cz : nz;
        for (let row = 0; row < 4; row++) {
          const f = row / 3;
          // Along the bow: a curve from the binding through the bow to the tip.
          const k0 = (1 - f) * (1 - f);
          const k1 = 2 * (1 - f) * f;
          const k2 = f * f;
          const px = ax * k0 + mx * k1 + tx * k2;
          const py = Math.max(floor, ay * k0 + my * k1 + ty * k2);
          const pz = az * k0 + mz * k1 + tz * k2;
          const half = (0.0065 - 0.003 * f) * size;
          set(first + row * 2, px - sx * half, py - sy * half, pz - sz * half);
          set(first + row * 2 + 1, px + sx * half, py + sy * half, pz + sz * half);
        }
      }
    }
    this.position.needsUpdate = true;
    // Never culled (gateScene.ts), so no bounds are needed.
    this.geometry.computeVertexNormals();
  }

  dispose(): void {
    this.geometry.dispose();
  }
}
