/**
 * Walking, as plain arithmetic: where the walker is, how the keys move them,
 * and which ground they may stand on. Nothing here draws, so
 * tools/sim-verify/flight-check.mjs can walk the way to the plane without a
 * browser.
 *
 * The keys work as they do in the air: W and S go forward and back, A and D
 * turn. The walker keeps to the ground the world allows (WalkToPlane.floor),
 * with a little room all round: a step that would put any side of them off it
 * is not taken, or is taken along the edge instead, so they slide along walls
 * and railings rather than stopping dead.
 */
import type { Vec3Tuple, WalkToPlane } from "../core/types";

/** What the keys or a finger ask of the walker. */
export interface WalkInput {
  /** -1 to 1: backing up to going forward. */
  forward: number;
  /** -1 to 1: positive turns right. */
  turn: number;
  /** Shift is held: run instead of walking. */
  run: boolean;
}

export interface WalkState {
  /** Where the walker's feet are (m). */
  x: number;
  y: number;
  z: number;
  /** Radians, as SpawnPoint's heading: 0 faces north (toward -Z), positive turns left. */
  heading: number;
  /** m/s along the heading, negative while backing up. */
  speed: number;
  /** rad/s, positive turning left. */
  turnRate: number;
  /** Metres actually walked so far, which the drawn steps follow. */
  stride: number;
}

/** How the walker moves. Speeds in m/s, the turn in rad/s, times in seconds, sizes in metres. */
export const WALK = {
  walk: 4.5,
  run: 8,
  back: 2,
  turn: 2.4,
  /** Time scales of speeding up and slowing down, and of starting and stopping a turn. */
  speedEase: 0.12,
  turnEase: 0.08,
  /** This much ground on every side of the feet must be ground the walker may stand on. */
  radius: 0.3,
  /** The most the ground may rise or fall in one step: more is a wall or a drop. */
  maxStep: 0.45,
} as const;

/** Eight directions round the feet, for the room the walker needs. */
const AROUND: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_, i) => {
  const angle = (i / 8) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

type Floor = WalkToPlane["floor"];

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Keeps an angle within -π to π. */
export function wrapHeading(angle: number): number {
  const turn = Math.PI * 2;
  return angle - turn * Math.floor((angle + Math.PI) / turn);
}

export function createWalkState(start: { position: Vec3Tuple; heading: number }): WalkState {
  const state: WalkState = { x: 0, y: 0, z: 0, heading: 0, speed: 0, turnRate: 0, stride: 0 };
  placeWalker(state, start.position, start.heading);
  return state;
}

/** Puts the walker somewhere, standing still. */
export function placeWalker(state: WalkState, position: Vec3Tuple, heading: number): void {
  state.x = position[0];
  state.y = position[1];
  state.z = position[2];
  state.heading = wrapHeading(heading);
  state.speed = 0;
  state.turnRate = 0;
}

/** The ground's height where the walker would stand at (x, z), or null if there is not room for them there. */
function standable(floor: Floor, x: number, z: number, from: number): number | null {
  const height = floor(x, z);
  if (height === null || Math.abs(height - from) > WALK.maxStep) return null;
  for (const [ox, oz] of AROUND) {
    const beside = floor(x + ox * WALK.radius, z + oz * WALK.radius);
    if (beside === null || Math.abs(beside - height) > WALK.maxStep) return null;
  }
  return height;
}

/**
 * Moves the feet by (dx, dz) if there is room, else along whichever of the two directions there is room for.
 * Returns how far they moved. Someone may step so close that the walker has no room where they stand (the people
 * on the plaza move about): then any ground at all will do, so the walker can step away.
 */
function move(state: WalkState, floor: Floor, dx: number, dz: number): number {
  if (dx === 0 && dz === 0) return 0;
  const roomy = standable(floor, state.x, state.z, state.y) !== null;
  const tries: readonly (readonly [number, number])[] = [
    [dx, dz],
    [dx, 0],
    [0, dz],
  ];
  for (const [mx, mz] of tries) {
    if (mx === 0 && mz === 0) continue;
    const x = state.x + mx;
    const z = state.z + mz;
    let height: number | null;
    if (roomy) {
      height = standable(floor, x, z, state.y);
    } else {
      height = floor(x, z);
      if (height !== null && Math.abs(height - state.y) > WALK.maxStep) height = null;
    }
    if (height === null) continue;
    state.x = x;
    state.z = z;
    state.y = height;
    return Math.hypot(mx, mz);
  }
  return 0;
}

/** One fixed step of walking. */
export function stepWalk(state: WalkState, input: Readonly<WalkInput>, floor: Floor, dt: number): void {
  const turn = -clamp(input.turn, -1, 1) * WALK.turn;
  state.turnRate += (turn - state.turnRate) * (1 - Math.exp(-dt / WALK.turnEase));
  state.heading = wrapHeading(state.heading + state.turnRate * dt);

  const forward = clamp(input.forward, -1, 1);
  const top = forward >= 0 ? (input.run ? WALK.run : WALK.walk) : WALK.back;
  state.speed += (forward * top - state.speed) * (1 - Math.exp(-dt / WALK.speedEase));
  if (forward === 0 && Math.abs(state.speed) < 1e-3) state.speed = 0;

  const dx = -Math.sin(state.heading) * state.speed * dt;
  const dz = -Math.cos(state.heading) * state.speed * dt;
  state.stride += move(state, floor, dx, dz);
}

/** Whether the walker stands within `reach` of `at` across the ground, and on about the same level. */
export function within(state: Readonly<WalkState>, at: Vec3Tuple, reach: number): boolean {
  return Math.hypot(state.x - at[0], state.z - at[2]) <= reach && Math.abs(state.y - at[1]) < 3;
}
