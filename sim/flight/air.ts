/**
 * Unsteady air, for the eye only. The vehicle is drawn rising and settling by
 * a few centimetres and rocking by a fraction of a degree, in slow swells that
 * never quite repeat, a little rougher close to rock, where the wind breaks
 * round the pillars. A carpet at a hover floats up and down on it.
 *
 * The flight never feels any of it: the flight state, the collisions and the
 * camera keep to the smooth path, and only the drawn vehicle moves, so the
 * view stays steady while the vehicle in it looks as if it rides on air.
 */
const DEG = Math.PI / 180;

/** Offsets added to the drawn vehicle: metres up, and radians of pitch (nose up), roll (right wing down) and yaw (nose left). */
export interface Sway {
  lift: number;
  pitch: number;
  roll: number;
  yaw: number;
}

interface AirFeel {
  /** Metres up and down at cruise speed in calm air away from rock. */
  lift: number;
  /** Radians of rocking about each axis, likewise. */
  pitch: number;
  roll: number;
  yaw: number;
  /** All of it is multiplied by this at a hover, for vehicles that can hover. */
  hover: number;
}

/**
 * How much each vehicle moves. The dragon is left out: its body is laid along
 * the flown path, so its head has to keep to that path too, or the neck would
 * be seen to kink.
 */
const FEEL: Record<string, AirFeel> = {
  plane: { lift: 0.07, pitch: 0.22 * DEG, roll: 0.5 * DEG, yaw: 0.12 * DEG, hover: 1 },
  carpet: { lift: 0.06, pitch: 0.45 * DEG, roll: 0.7 * DEG, yaw: 0.2 * DEG, hover: 1.8 },
};

/** Close to rock the air is this much rougher, at most. */
const NEAR_ROCK = 0.8;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * A slow swell between -1 and 1: three waves of about 6, 2.3 and 1.4 seconds
 * whose periods share no common multiple, so the sum never visibly repeats.
 * `phase` keeps the channels from moving together.
 */
function swell(time: number, phase: number): number {
  return 0.5 * Math.sin(time * 1.07 + phase) + 0.3 * Math.sin(time * 2.71 + phase * 2.3) + 0.2 * Math.sin(time * 4.43 + phase * 3.7);
}

/**
 * The sway for this moment. `time` is seconds flown, `pace` the speed as a
 * share of cruise, `nearRock` 0 to 1 (the flight state's proximity), and
 * `canHover` whether the vehicle slows to a standstill.
 */
export function airSway(vehicle: string, time: number, pace: number, nearRock: number, canHover: boolean, out: Sway): Sway {
  const feel = FEEL[vehicle];
  if (!feel) {
    out.lift = out.pitch = out.roll = out.yaw = 0;
    return out;
  }
  // Slow flight meets the bumps more gently; a hover floats on them.
  const hover = canHover ? 1 - smoothstep(0.15, 0.6, pace) : 0;
  const flying = 0.45 + 0.55 * smoothstep(0.4, 1.2, pace);
  const strength = (flying * (1 - hover) + feel.hover * hover) * (1 + NEAR_ROCK * clamp(nearRock, 0, 1));
  out.lift = feel.lift * strength * swell(time, 0);
  out.pitch = feel.pitch * strength * swell(time, 1.9);
  out.roll = feel.roll * strength * swell(time * 1.13, 4.2);
  out.yaw = feel.yaw * strength * swell(time * 0.91, 2.7);
  return out;
}
