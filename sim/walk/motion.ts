/**
 * Walking, as plain arithmetic: where the walker is, how the keys move them,
 * and which ground they may stand on. Nothing here draws, so
 * tools/sim-verify/flight-check.mjs can walk the way to the plane without a
 * browser.
 *
 * The walker moves the way a character in Roblox does. The keys are read
 * against the view, not against the walker: W goes away from the camera, S
 * comes toward it, A and D go to its left and right, and the walker turns to
 * face wherever they are going. They are at full speed almost at once and
 * stop almost at once. Space jumps, and jumps again on landing for as long as
 * it is held. Seen through the walker's own eyes (the view zoomed all the way
 * in) they face the way the view looks instead, and step sideways and
 * backwards without turning.
 *
 * The numbers are Roblox's own at its scale of 28 cm to a stud: a walk of 16
 * studs a second, and a jump that leaves the ground at 50 studs a second
 * under a gravity of 196.2 studs/s², which carries the feet 1.8 m up and
 * lasts half a second. Running with Shift is ours: the plaza is wide.
 *
 * The walker keeps to the ground the world allows (WalkToPlane.floor), with a
 * little room all round, in the air as on the ground: a step that would put
 * any side of them off it is not taken, or is taken along the edge instead,
 * so they slide along walls and railings rather than stopping dead. The edge
 * may lie any way round: the gate's walls and stairs do not run along the
 * map's axes. Floor that stands higher than a step is a wall unless a jump
 * has carried the feet above it; floor that lies lower is a drop, and the
 * walker steps off it and falls.
 *
 * What stands on the floor is solid to its top, as a part is in Roblox, not
 * a wall up to the sky: where the world says how high it is
 * (WalkToPlane.top), a jump carries the walker over it, or onto it to stand
 * there (`walkingGround`).
 */
import type { Vec3Tuple, WalkSeat, WalkToPlane } from "../core/types";
import type { Seats } from "./seats";

/** What the keys or a finger ask of the walker. */
export interface WalkInput {
  /** -1 to 1: stepping to the left of the view to stepping to its right. */
  right: number;
  /** -1 to 1: coming toward the view to going away from it. */
  forward: number;
  /** Which way the view looks across the ground (radians, as a heading): `right` and `forward` are read against it. */
  view: number;
  /** Shift is held: run instead of walking. */
  run: boolean;
  /** Space is held: jump, and jump again on landing for as long as it is held. */
  jump: boolean;
  /** The view is through the walker's own eyes: they face the way it looks, and step sideways and back without turning. */
  faceView: boolean;
}

export interface WalkState {
  /** Where the walker's feet are (m). In a jump `y` is above the floor. */
  x: number;
  y: number;
  z: number;
  /** Radians, as SpawnPoint's heading: 0 faces north (toward -Z), positive turns left. */
  heading: number;
  /** Velocity across the ground (m/s). */
  vx: number;
  vz: number;
  /** Upward speed (m/s): 0 while standing on the floor. */
  vy: number;
  /** Height of the floor under the walker (m): `y` itself while they stand on it. */
  ground: number;
  /** The feet are on the floor. */
  grounded: boolean;
  /** How fast they are going across the ground (m/s), whichever way. */
  speed: number;
  /** Metres actually walked so far, which the drawn steps follow. */
  stride: number;
  /** How many times they have left the ground in a jump, and come down again from a jump or a drop. */
  jumps: number;
  landings: number;
}

/** Metres to one of Roblox's studs. */
export const STUD = 0.28;

/** How the walker moves. Speeds in m/s, accelerations in m/s², turns in rad/s, times in seconds, sizes in metres. */
export const WALK = {
  walk: 16 * STUD,
  run: 8,
  /** Gathering and losing speed: a tenth of a second between standing and walking. */
  accel: 45,
  /** The speed the feet leave the ground at in a jump, and gravity. */
  jump: 50 * STUD,
  gravity: 196.2 * STUD,
  /** Turning to face the way they go: the time scale of the turn, and the fastest it gets. */
  turnEase: 0.05,
  turnMost: 18,
  /** This much ground on every side of the feet must be ground the walker may stand on. */
  radius: 0.3,
  /** The most the ground may rise in one step: more is a wall. Ground that falls by more is a drop to fall down. */
  maxStep: 0.45,
  /** From the feet to the top of the head, and the head's radius: what must fit under a roof. */
  height: 1.25,
  headRadius: 0.25,
} as const;

/** The middle of the walker's head, above their feet (m): what the walk's camera turns about. */
export const HEAD_MIDDLE = WALK.height - WALK.headRadius;

/** Eight directions round the feet, for the room the walker needs. */
const AROUND: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_, i) => {
  const angle = (i / 8) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

/** Where a roof is asked about: over the middle of the head and at four places round it. */
const OVERHEAD: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** The two sides a blocked step may turn to. */
const SIDES = [1, -1] as const;

type Floor = WalkToPlane["floor"];
type Headroom = NonNullable<WalkToPlane["headroom"]>;

/**
 * The ground the walker moves on: the world's floor, and where something stands on it, the top of that thing if
 * the world gives one (WalkToPlane.top). A top is too high to step up onto, so it is a wall to someone walking,
 * but a jump that carries the feet within a step of it can land there, and a walker on it walks off and drops.
 */
export function walkingGround(walk: Pick<WalkToPlane, "floor" | "top">): Floor {
  const { floor, top } = walk;
  if (!top) return floor;
  return (x, z) => floor(x, z) ?? top(x, z);
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Keeps an angle within -π to π. */
export function wrapHeading(angle: number): number {
  const turn = Math.PI * 2;
  return angle - turn * Math.floor((angle + Math.PI) / turn);
}

export function createWalkState(start: { position: Vec3Tuple; heading: number }): WalkState {
  const state: WalkState = { x: 0, y: 0, z: 0, heading: 0, vx: 0, vz: 0, vy: 0, ground: 0, grounded: true, speed: 0, stride: 0, jumps: 0, landings: 0 };
  placeWalker(state, start.position, start.heading);
  return state;
}

/** Puts the walker somewhere, standing still on the floor there. */
export function placeWalker(state: WalkState, position: Vec3Tuple, heading: number): void {
  state.x = position[0];
  state.y = position[1];
  state.z = position[2];
  state.heading = wrapHeading(heading);
  state.vx = 0;
  state.vz = 0;
  state.vy = 0;
  state.ground = position[1];
  state.grounded = true;
  state.speed = 0;
}

/**
 * The floor's height where the walker would stand at (x, z) with their feet now at `feet`, or null if there is
 * not room for them there: no floor, floor too high to step up onto, or either of those within their own width.
 */
function standable(floor: Floor, x: number, z: number, feet: number): number | null {
  const height = floor(x, z);
  if (height === null || height > feet + WALK.maxStep) return null;
  const level = Math.max(height, feet);
  for (const [ox, oz] of AROUND) {
    const beside = floor(x + ox * WALK.radius, z + oz * WALK.radius);
    if (beside === null || beside > level + WALK.maxStep) return null;
  }
  return height;
}

/**
 * When the way ahead is blocked the step is turned to one side or the other, this much more each time (radians)
 * and at most this many times, until there is room for it. The last try is nearly square to the step, so only
 * walking almost straight at a wall stops the walker.
 */
const SLIDE_TURN = (14 * Math.PI) / 180;
const SLIDE_TURNS = 6;
/** Between the last turn without room and the first with, this many halvings find the line of the edge itself. */
const SLIDE_HALVINGS = 4;

/**
 * The floor's height where a step of (mx, mz) would put the walker, or null if they may not take it. Someone may
 * step so close that the walker has no room where they stand (the people on the plaza move about): then they are
 * not `roomy`, and any floor at all will do, so the walker can step away.
 */
function after(state: Readonly<WalkState>, floor: Floor, roomy: boolean, mx: number, mz: number): number | null {
  const x = state.x + mx;
  const z = state.z + mz;
  if (roomy) return standable(floor, x, z, state.y);
  const height = floor(x, z);
  return height !== null && height <= state.y + WALK.maxStep ? height : null;
}

/** What `move` found: how far the walker went across the ground (m). */
const went = { x: 0, z: 0 };

/**
 * Moves the walker across the ground by (dx, dz) if there is room, and notes the floor's height where that puts
 * them. If there is not room, they go along whatever is in the way: the step is turned just far enough to one
 * side to have room, and shortened to the part of it that goes that way, as a foot sliding along a wall would.
 * `went` is how far they moved.
 */
function move(state: WalkState, floor: Floor, dx: number, dz: number): void {
  went.x = 0;
  went.z = 0;
  if (dx === 0 && dz === 0) return;
  const roomy = standable(floor, state.x, state.z, state.y) !== null;
  let mx = dx;
  let mz = dz;
  let height = after(state, floor, roomy, mx, mz);
  for (let turn = 1; turn <= SLIDE_TURNS && height === null; turn++) {
    for (const side of SIDES) {
      let free = side * turn * SLIDE_TURN;
      let blocked = side * (turn - 1) * SLIDE_TURN;
      // The step turned by `free`, as long as the part of the whole step that lies along it.
      let cos = Math.cos(free);
      let sin = Math.sin(free);
      mx = (dx * cos - dz * sin) * cos;
      mz = (dx * sin + dz * cos) * cos;
      height = after(state, floor, roomy, mx, mz);
      if (height === null) continue;
      // There is room this far round and none a turn less: close in on the edge between the two.
      for (let i = 0; i < SLIDE_HALVINGS; i++) {
        const middle = (free + blocked) / 2;
        cos = Math.cos(middle);
        sin = Math.sin(middle);
        const tx = (dx * cos - dz * sin) * cos;
        const tz = (dx * sin + dz * cos) * cos;
        const there = after(state, floor, roomy, tx, tz);
        if (there === null) {
          blocked = middle;
        } else {
          free = middle;
          mx = tx;
          mz = tz;
          height = there;
        }
      }
      break;
    }
  }
  if (height === null) return;
  state.x += mx;
  state.z += mz;
  state.ground = height;
  went.x = mx;
  went.z = mz;
}

/** A head this much higher than a roof's underside (m) is still taken to be under it, not in it: the roof's height is only known roughly from place to place. */
const ROOF_SLACK = 0.02;

/**
 * `floor`, less the places where a roof hangs lower than the top of the walker's head is now. In a jump those
 * are walls: the walker bumps into the edge of a roof and slides along it, rather than passing up through it.
 */
function clearOfRoofs(floor: Floor, headroom: Headroom, state: Readonly<WalkState>): Floor {
  return (x, z) => {
    const height = floor(x, z);
    if (height === null) return null;
    const roof = headroom(x, z);
    return roof !== null && state.y + WALK.height > height + roof + ROOF_SLACK ? null : height;
  };
}

/**
 * The height of the lowest thing over the walker's head (m), or null under the open sky. Each place round the head
 * is measured up from what stands there (a table, a head, the floor), or from the walker's own ground where there
 * is nothing to stand on.
 */
function roofOver(floor: Floor, headroom: Headroom, state: Readonly<WalkState>): number | null {
  let lowest: number | null = null;
  for (const [ox, oz] of OVERHEAD) {
    const x = state.x + ox * WALK.headRadius;
    const z = state.z + oz * WALK.headRadius;
    const clear = headroom(x, z);
    if (clear === null) continue;
    const roof = (floor(x, z) ?? state.ground) + clear;
    if (lowest === null || roof < lowest) lowest = roof;
  }
  return lowest;
}

/**
 * One fixed step of walking on `floor`: the world's floor, or the ground `walkingGround` makes of it and of the
 * tops of what stands on it. `headroom` is the world's word on what hangs over that ground
 * (WalkToPlane.headroom), if it has any: a jump stops under it.
 */
export function stepWalk(state: WalkState, input: Readonly<WalkInput>, floor: Floor, dt: number, headroom?: Headroom): void {
  // What the keys ask for across the ground, against the view, and never more than full tilt whichever way.
  let right = clamp(input.right, -1, 1);
  let forward = clamp(input.forward, -1, 1);
  const size = Math.hypot(right, forward);
  if (size > 1) {
    right /= size;
    forward /= size;
  }
  const sin = Math.sin(input.view);
  const cos = Math.cos(input.view);
  const top = input.run ? WALK.run : WALK.walk;
  // The view looks along (-sin, -cos), and its right hand points along (cos, -sin).
  const wantX = (-sin * forward + cos * right) * top;
  const wantZ = (-cos * forward - sin * right) * top;
  // Toward that speed at a steady rate, in the air as on the ground.
  const changeX = wantX - state.vx;
  const changeZ = wantZ - state.vz;
  const change = Math.hypot(changeX, changeZ);
  const most = WALK.accel * dt;
  if (change <= most) {
    state.vx = wantX;
    state.vz = wantZ;
  } else {
    state.vx += (changeX / change) * most;
    state.vz += (changeZ / change) * most;
  }

  // Facing: the way the view looks through their own eyes, else round to the way they are asked to go.
  if (input.faceView) {
    state.heading = wrapHeading(input.view);
  } else if (size > 0.05) {
    const off = wrapHeading(Math.atan2(-wantX, -wantZ) - state.heading);
    const turn = WALK.turnMost * dt;
    state.heading = wrapHeading(state.heading + clamp(off * (1 - Math.exp(-dt / WALK.turnEase)), -turn, turn));
  }

  if (state.grounded && input.jump) {
    state.vy = WALK.jump;
    state.grounded = false;
    state.jumps++;
  }

  move(state, state.grounded || !headroom ? floor : clearOfRoofs(floor, headroom, state), state.vx * dt, state.vz * dt);
  // What a wall took out of the step is gone from the speed too, so the walker does not push on into it.
  state.vx = went.x / dt;
  state.vz = went.z / dt;
  state.speed = Math.hypot(state.vx, state.vz);

  if (state.grounded) {
    // A step up or down, or a slope, is followed; a drop is stepped off.
    if (state.ground >= state.y - WALK.maxStep) state.y = state.ground;
    else state.grounded = false;
  }
  if (state.grounded) {
    state.stride += Math.hypot(went.x, went.z);
    return;
  }
  // In the air: up and down again under gravity.
  state.y += state.vy * dt - 0.5 * WALK.gravity * dt * dt;
  state.vy -= WALK.gravity * dt;
  if (headroom && state.vy > 0) {
    const roof = roofOver(floor, headroom, state);
    if (roof !== null && state.y + WALK.height > roof) {
      // The head has met a roof: no higher, and down from here.
      state.y = Math.max(state.ground, roof - WALK.height);
      state.vy = 0;
    }
  }
  if (state.y <= state.ground) {
    state.y = state.ground;
    state.vy = 0;
    state.grounded = true;
    state.landings++;
  }
}

/** Puts the walker on `seat` (WalkToPlane.seats): feet on the middle of its top, facing the way it faces, still. */
export function sitOn(state: WalkState, seat: Readonly<WalkSeat>): void {
  state.x = seat.position[0];
  state.y = seat.position[1];
  state.z = seat.position[2];
  state.ground = seat.position[1];
  state.heading = seat.heading;
  state.vx = 0;
  state.vy = 0;
  state.vz = 0;
  state.speed = 0;
  state.grounded = true;
}

/**
 * One fixed step of walking among seats (sim/walk/seats.ts): as `stepWalk`, except that a walker sitting stays where
 * they are, whatever the keys ask, until a jump gets them up (out of the seat and up into the air in the same step,
 * as Roblox's jump from a seat), and one who comes into touch with a seat that takes them sits on it (`sitOn`).
 * `free`: nothing keeps them from sitting or getting up (they are on foot and not busy). Returns the seat sat down on
 * in this step, if any.
 */
export function stepAmongSeats(
  seats: Seats,
  state: WalkState,
  input: Readonly<WalkInput>,
  floor: Floor,
  dt: number,
  headroom: Headroom | undefined,
  free: boolean,
): number | null {
  if (seats.seated !== null) {
    if (input.jump && free) {
      seats.rise();
    } else {
      // Sitting: still, as Roblox's Seat holds a character whatever the keys ask.
      state.vx = 0;
      state.vz = 0;
      state.vy = 0;
      state.speed = 0;
      seats.step(state.x, state.y, state.z, dt, false, input.jump);
      return null;
    }
  }
  stepWalk(state, input, floor, dt, headroom);
  const seat = seats.step(state.x, state.y, state.z, dt, free, input.jump);
  if (seat !== null) sitOn(state, seats.seats[seat]);
  return seat;
}

/** Whether the walker stands within `reach` of `at` across the ground, and on about the same level. */
export function within(state: Readonly<WalkState>, at: Vec3Tuple, reach: number): boolean {
  return Math.hypot(state.x - at[0], state.z - at[2]) <= reach && Math.abs(state.ground - at[1]) < 3;
}
