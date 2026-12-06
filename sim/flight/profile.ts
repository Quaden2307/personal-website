/**
 * A vehicle is a set of numbers: how fast it goes, how it turns, how the
 * camera follows it. The plane, the carpet and the dragon share one flight
 * model and differ only in these values. Angles are in degrees here because
 * the values are meant to be read and tuned by hand.
 */
export interface VehicleProfile {
  id: string;
  name: string;
  /** How far the vehicle's body reaches from its centre, for collisions (m). */
  radius: number;

  // Speed, in m/s
  slowSpeed: number;
  cruiseSpeed: number;
  boostSpeed: number;
  /** Speed never leaves this range, whatever diving and climbing do. */
  minSpeed: number;
  maxSpeed: number;
  /** How quickly speed chases the commanded speed (1/s). */
  throttleResponse: number;
  /** How much climbing costs speed and diving gains it. 0 is none, 1 is full gravity. */
  energy: number;

  // Turning
  /** Bank angle at full turn input (degrees). */
  maxBank: number;
  /** Time to lean into a turn (s). */
  rollTime: number;
  /** Time for the wings to level after the turn is released (s). */
  rollReturnTime: number;
  /** Multiplies the natural turn rate of a banked aircraft. 1 is real; more is nimbler. */
  turnGain: number;
  /** Turn rate on the spot at full input, for vehicles that can hover (degrees/s). */
  hoverYawRate: number;
  /** Sideways speed at full strafe input while hovering (m/s). */
  slide: number;

  // Pitch
  /** Steepest climb and dive (degrees). */
  maxClimb: number;
  maxDive: number;
  /** Time for the nose to reach the commanded angle (s). */
  pitchTime: number;
  /** Time for the nose to level after release (s). */
  pitchReturnTime: number;
  /** Straight up or down speed at full input while hovering (m/s). */
  hoverClimb: number;

  // Assists
  /** Rock closer than this starts to steer the vehicle away (m). */
  avoidRadius: number;
  /** Share of full steering the avoidance may use, 0 to 1. */
  avoidStrength: number;
  /** Time for the flight path to catch up with the nose (s). 0 flies on rails. */
  grip: number;

  // Chase camera
  cameraDistance: number;
  cameraHeight: number;
  /** How far ahead of the vehicle the camera looks (m). */
  cameraLookAhead: number;
  /** Field of view at cruise and the extra at full boost (degrees). */
  cameraFov: number;
  cameraFovBoost: number;
  /** Time for the camera to swing behind the vehicle in a turn (s). */
  cameraLag: number;
  /** Share of the vehicle's bank the camera rolls with, 0 to 1. */
  cameraRoll: number;
}

export const plane: VehicleProfile = {
  id: "plane",
  name: "Plane",
  radius: 4,

  slowSpeed: 34,
  cruiseSpeed: 50,
  boostSpeed: 72,
  minSpeed: 26,
  maxSpeed: 88,
  throttleResponse: 0.7,
  energy: 0.8,

  maxBank: 58,
  rollTime: 0.28,
  rollReturnTime: 0.42,
  turnGain: 1.9,
  hoverYawRate: 0,
  slide: 0,

  maxClimb: 34,
  maxDive: 40,
  pitchTime: 0.4,
  pitchReturnTime: 1.1,
  hoverClimb: 0,

  avoidRadius: 60,
  avoidStrength: 0.45,
  grip: 0.1,

  cameraDistance: 21,
  cameraHeight: 5.5,
  cameraLookAhead: 45,
  cameraFov: 62,
  cameraFovBoost: 12,
  cameraLag: 0.24,
  cameraRoll: 0.35,
};

export const carpet: VehicleProfile = {
  id: "carpet",
  name: "Magic carpet",
  radius: 3,

  slowSpeed: 0,
  cruiseSpeed: 24,
  boostSpeed: 42,
  minSpeed: 0,
  maxSpeed: 52,
  throttleResponse: 1.1,
  energy: 0.35,

  maxBank: 38,
  rollTime: 0.3,
  rollReturnTime: 0.4,
  turnGain: 2.6,
  hoverYawRate: 70,
  slide: 9,

  maxClimb: 32,
  maxDive: 36,
  pitchTime: 0.4,
  pitchReturnTime: 0.9,
  hoverClimb: 11,

  avoidRadius: 40,
  avoidStrength: 0.45,
  grip: 0.18,

  cameraDistance: 11,
  cameraHeight: 3.4,
  cameraLookAhead: 26,
  cameraFov: 62,
  cameraFovBoost: 9,
  cameraLag: 0.26,
  cameraRoll: 0.3,
};

/**
 * A Chinese dragon: a long, wingless body that follows the head along the path
 * it flies. Slower and more graceful than the plane, it can stop and hang in
 * the air like the carpet. The camera rides above its back, behind the head,
 * so you look along the body toward the head and its mane; in a turn the body
 * swings out to the side and its curve comes into view.
 */
export const dragon: VehicleProfile = {
  id: "dragon",
  name: "Dragon",
  radius: 3,

  slowSpeed: 0,
  cruiseSpeed: 34,
  boostSpeed: 60,
  minSpeed: 0,
  maxSpeed: 72,
  throttleResponse: 0.9,
  energy: 0.5,

  maxBank: 48,
  rollTime: 0.34,
  rollReturnTime: 0.5,
  turnGain: 2.3,
  hoverYawRate: 55,
  slide: 8,

  maxClimb: 38,
  maxDive: 42,
  pitchTime: 0.45,
  pitchReturnTime: 1.0,
  hoverClimb: 10,

  avoidRadius: 55,
  avoidStrength: 0.45,
  grip: 0.16,

  cameraDistance: 18,
  cameraHeight: 6,
  cameraLookAhead: 32,
  cameraFov: 62,
  cameraFovBoost: 10,
  cameraLag: 0.3,
  cameraRoll: 0.25,
};

/** Every vehicle, in the order V steps through them. */
export const vehicles: Record<string, VehicleProfile> = { plane, carpet, dragon };

/** The values of a profile that are numbers, which is all of them but its names. */
export type TunableKey = Exclude<keyof VehicleProfile, "id" | "name">;

/** One slider of the tuning panel. */
export interface Tunable {
  key: TunableKey;
  label: string;
  group: "Speed" | "Turning" | "Pitch" | "Assists" | "Camera";
  min: number;
  max: number;
  step: number;
  unit: string;
}

export const tunables: readonly Tunable[] = [
  { key: "slowSpeed", label: "Slow speed", group: "Speed", min: 0, max: 60, step: 1, unit: "m/s" },
  { key: "cruiseSpeed", label: "Cruise speed", group: "Speed", min: 10, max: 90, step: 1, unit: "m/s" },
  { key: "boostSpeed", label: "Boost speed", group: "Speed", min: 20, max: 140, step: 1, unit: "m/s" },
  { key: "throttleResponse", label: "Throttle response", group: "Speed", min: 0.2, max: 3, step: 0.05, unit: "/s" },
  { key: "energy", label: "Weight in climbs and dives", group: "Speed", min: 0, max: 1.5, step: 0.05, unit: "" },

  { key: "maxBank", label: "Bank angle", group: "Turning", min: 20, max: 80, step: 1, unit: "°" },
  { key: "turnGain", label: "Turn sharpness", group: "Turning", min: 0.8, max: 4, step: 0.05, unit: "×" },
  { key: "rollTime", label: "Time to lean in", group: "Turning", min: 0.08, max: 1, step: 0.02, unit: "s" },
  { key: "rollReturnTime", label: "Time to level out", group: "Turning", min: 0.1, max: 2.5, step: 0.02, unit: "s" },

  { key: "maxClimb", label: "Steepest climb", group: "Pitch", min: 10, max: 70, step: 1, unit: "°" },
  { key: "maxDive", label: "Steepest dive", group: "Pitch", min: 10, max: 70, step: 1, unit: "°" },
  { key: "pitchTime", label: "Time to pitch", group: "Pitch", min: 0.1, max: 1.5, step: 0.02, unit: "s" },
  { key: "pitchReturnTime", label: "Time to level the nose", group: "Pitch", min: 0.2, max: 4, step: 0.05, unit: "s" },

  { key: "avoidRadius", label: "Rock avoidance distance", group: "Assists", min: 0, max: 150, step: 5, unit: "m" },
  { key: "avoidStrength", label: "Rock avoidance strength", group: "Assists", min: 0, max: 1, step: 0.05, unit: "" },
  { key: "grip", label: "Drift", group: "Assists", min: 0, max: 0.6, step: 0.01, unit: "s" },

  { key: "cameraDistance", label: "Distance", group: "Camera", min: 8, max: 50, step: 0.5, unit: "m" },
  { key: "cameraHeight", label: "Height", group: "Camera", min: 0, max: 15, step: 0.5, unit: "m" },
  { key: "cameraLookAhead", label: "Look ahead", group: "Camera", min: 0, max: 120, step: 1, unit: "m" },
  { key: "cameraFov", label: "Field of view", group: "Camera", min: 40, max: 90, step: 1, unit: "°" },
  { key: "cameraFovBoost", label: "Extra view at boost", group: "Camera", min: 0, max: 30, step: 1, unit: "°" },
  { key: "cameraLag", label: "Swing lag", group: "Camera", min: 0.02, max: 1, step: 0.02, unit: "s" },
  { key: "cameraRoll", label: "Roll with the vehicle", group: "Camera", min: 0, max: 1, step: 0.05, unit: "" },
];
