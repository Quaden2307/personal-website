import type { AtmosphereSettings } from "../../atmosphere/settings";

/**
 * A clear night over the ice: a high moon in the west that whitens the snow and throws blue shadows, and the aurora
 * over the north, green on everything that faces up (aurora.ts). The ice has a light of its own where it is thin.
 *
 * It is a night as a camera sees one, not as dark as one is: whatever can be flown into must stand out from what is
 * behind it. Colours are linear RGB. The light must come from where tools/worldgen/glacier/shape.mjs has it (toLight).
 */
export const atmosphere: AtmosphereSettings = {
  // The moon.
  sun: {
    azimuth: -104,
    elevation: 33,
    color: [0.7, 0.83, 1.0],
    intensity: 2.5,
    discIntensity: 0,
    discRadius: 1.15,
  },
  sky: {
    zenith: [0.005, 0.011, 0.034],
    horizon: [0.018, 0.045, 0.085],
    glow: [0.07, 0.11, 0.17],
    glowWide: 0.32,
    glowTight: 0.55,
    ambient: [0.3, 0.52, 0.86],
    bounce: [0.16, 0.25, 0.38],
    ambientIntensity: 0.95,
  },
  haze: {
    density: 0.00005,
    falloffHeight: 600,
    color: [0.018, 0.043, 0.08],
    sunColor: [0.03, 0.045, 0.07],
    far: { start: 2600, end: 13000, depth: 1.5, top: 1500 },
  },
  // Cold air lying on the lake and in the low ground.
  mist: {
    density: 0.0006,
    level: 14,
    top: 60,
    cover: 0.45,
    billow: 16,
    scaleLarge: 1200,
    scaleSmall: 520,
    scaleDetail: 200,
    scaleWisp: 70,
    erosion: 0.4,
    wisps: 0.7,
    color: [0.05, 0.1, 0.15],
    sunColor: [0.06, 0.08, 0.11],
    shadow: 1,
    forward: 0.5,
    wind: [3, 1],
    maxDistance: 4000,
  },
  grade: {
    toneMapping: "neutral",
    exposure: 1.35,
    contrast: 1.06,
    saturation: 1.08,
    tint: [1, 1, 1],
    lift: 0.005,
    bloom: 0.3,
  },
};

type Rgb = readonly [number, number, number];

export const palette = {
  /** Snow, and the ice from where it is packed and white to where it is deep and clear. */
  snow: [0.78, 0.84, 0.92],
  pale: [0.42, 0.63, 0.8],
  blue: [0.06, 0.26, 0.46],
  deep: [0.012, 0.085, 0.19],
  /** The light that comes through it. */
  through: [0.05, 0.42, 0.7],
  /** The rock: black, and greyer beds. */
  black: [0.038, 0.042, 0.052],
  grey: [0.15, 0.16, 0.185],
  /** What the ice carries. */
  dirt: [0.1, 0.1, 0.105],
  /** The aurora: low and high. */
  green: [0.14, 0.95, 0.5],
  teal: [0.05, 0.55, 0.75],
  violet: [0.5, 0.16, 0.85],
  /** Snow blown off the crests, out of the moon and in it. */
  plume: [0.05, 0.085, 0.14],
  blown: [0.2, 0.28, 0.38],
} as const satisfies Record<string, Rgb>;
