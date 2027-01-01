import type { AtmosphereSettings } from "../../atmosphere/settings";

/**
 * The volcano at dusk: the sun just over the sea behind it, its light thrown back onto the rock from the west, a low
 * warm band of sky under a violet one, and ash in the air. Dim enough that the lava is the brightest thing there is,
 * and that what it lights on the rock shows.
 *
 * Colours are linear RGB. The light on the rock must come from where tools/worldgen/volcano/shape.mjs has it (toLight).
 */
export const atmosphere: AtmosphereSettings = {
  sun: {
    azimuth: -52,
    elevation: 3.2,
    lightAzimuth: -98,
    lightElevation: 26,
    color: [1.0, 0.62, 0.42],
    intensity: 3.9,
    discIntensity: 9,
    discRadius: 1.1,
  },
  sky: {
    zenith: [0.022, 0.034, 0.1],
    horizon: [0.17, 0.1, 0.135],
    glow: [1.0, 0.33, 0.07],
    glowWide: 0.2,
    glowTight: 0.9,
    ambient: [0.42, 0.5, 0.9],
    bounce: [0.32, 0.2, 0.19],
    ambientIntensity: 1.75,
  },
  haze: {
    density: 0.00007,
    falloffHeight: 420,
    color: [0.125, 0.085, 0.115],
    sunColor: [0.5, 0.17, 0.045],
    bank: { start: 900, end: 5200, depth: 0.5, top: 420 },
    far: { start: 3000, end: 13000, depth: 1.7, top: 1500 },
    glow: { color: [1.5, 0.6, 0.18], power: 14 },
  },
  // Ash and steam lying thin over the water.
  mist: {
    density: 0.0005,
    level: 16,
    top: 95,
    cover: 0.5,
    billow: 26,
    scaleLarge: 1500,
    scaleSmall: 620,
    scaleDetail: 240,
    scaleWisp: 80,
    erosion: 0.35,
    wisps: 0.7,
    color: [0.11, 0.085, 0.12],
    sunColor: [0.34, 0.15, 0.07],
    shadow: 1,
    forward: 0.6,
    wind: [3, -2],
    maxDistance: 4200,
  },
  grade: {
    toneMapping: "neutral",
    exposure: 1.12,
    contrast: 1.1,
    saturation: 1.1,
    tint: [1.02, 1.0, 1.0],
    lift: 0.006,
    bloom: 0.26,
  },
};

type Rgb = readonly [number, number, number];

export const palette = {
  /** Rock: fresh flows nearly black, older ones browner, ash, and the red and ochre of burnt cinders. */
  basalt: [0.052, 0.05, 0.055],
  worn: [0.112, 0.098, 0.093],
  ash: [0.17, 0.155, 0.152],
  cinder: [0.29, 0.085, 0.045],
  ochre: [0.34, 0.2, 0.085],
  sulphur: [0.5, 0.44, 0.13],
  moss: [0.085, 0.11, 0.03],
  /** The water, looking down into it, and its foam. */
  deep: [0.006, 0.016, 0.024],
  shallow: [0.02, 0.05, 0.055],
  foam: [0.62, 0.6, 0.62],
  /** Steam and smoke, by the light of the sky alone. */
  smoke: [0.15, 0.125, 0.14],
  steam: [0.42, 0.37, 0.4],
} as const satisfies Record<string, Rgb>;

/** What the lava sheds on the rock about it, at its strongest. */
export const LAVALIGHT: Rgb = [24, 5.2, 0.8];
/** The warmth it gives the air over it. */
export const LAVA_AIR: Rgb = [1, 0.27, 0.055];
