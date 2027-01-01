import type { AtmosphereSettings } from "../../atmosphere/settings";

/**
 * The sea as a storm comes over it: cloud like slate over the west half, and under its edge a low sun in the east that
 * turns the cliffs, the foam and the underside of the cloud gold. What is the sun's and what is the storm's goes by
 * where a place is (weather.ts).
 *
 * Colours are linear RGB. The light on the rock must come from where tools/worldgen/ocean/shape.mjs has it (toLight).
 */
export const atmosphere: AtmosphereSettings = {
  sun: {
    azimuth: 97,
    elevation: 8.5,
    lightAzimuth: 104,
    lightElevation: 17,
    color: [1.0, 0.74, 0.45],
    intensity: 6.2,
    discIntensity: 24,
    discRadius: 0.95,
  },
  sky: {
    zenith: [0.06, 0.15, 0.27],
    horizon: [0.3, 0.37, 0.42],
    glow: [0.95, 0.52, 0.2],
    glowWide: 0.5,
    glowTight: 0.42,
    ambient: [0.5, 0.66, 0.86],
    bounce: [0.16, 0.24, 0.26],
    ambientIntensity: 1.9,
  },
  haze: {
    density: 0.00006,
    falloffHeight: 520,
    color: [0.15, 0.185, 0.215],
    sunColor: [0.5, 0.29, 0.12],
    bank: { start: 1100, end: 6000, depth: 0.4, top: 420 },
    far: { start: 3000, end: 13000, depth: 1.5, top: 1500 },
    glow: { color: [0.9, 0.5, 0.2], power: 16 },
  },
  // Spray hanging over the water.
  mist: {
    density: 0.00045,
    level: 10,
    top: 70,
    cover: 0.5,
    billow: 20,
    scaleLarge: 1300,
    scaleSmall: 560,
    scaleDetail: 210,
    scaleWisp: 75,
    erosion: 0.35,
    wisps: 0.7,
    color: [0.16, 0.19, 0.21],
    sunColor: [0.26, 0.19, 0.12],
    shadow: 1,
    forward: 0.6,
    wind: [9, 2],
    maxDistance: 4200,
  },
  grade: {
    toneMapping: "neutral",
    exposure: 1.15,
    contrast: 1.1,
    saturation: 1.12,
    tint: [1.0, 1.0, 1.0],
    lift: 0.004,
    bloom: 0.2,
  },
};

type Rgb = readonly [number, number, number];

export const palette = {
  /** The cliffs: dark beds of lava rock, browner ones between, pale crust where birds sit, and orange lichen. */
  dark: [0.07, 0.066, 0.066],
  brown: [0.17, 0.125, 0.09],
  grey: [0.2, 0.185, 0.17],
  lime: [0.55, 0.53, 0.48],
  lichen: [0.36, 0.23, 0.05],
  /** What grows on top, by the wind and out of it. */
  grass: [0.1, 0.17, 0.028],
  dry: [0.27, 0.235, 0.075],
  heath: [0.085, 0.07, 0.04],
  /** The water, looking down into it: in the deep, lit by the sun, and over rock; and its foam. */
  deep: [0.006, 0.022, 0.03],
  lit: [0.012, 0.085, 0.09],
  shallow: [0.03, 0.15, 0.13],
  foam: [0.66, 0.7, 0.71],
  /** The cloud's underside, where it is thick and where it thins. */
  cloud: [0.05, 0.062, 0.078],
  thin: [0.25, 0.28, 0.3],
  rain: [0.12, 0.145, 0.165],
} as const satisfies Record<string, Rgb>;
