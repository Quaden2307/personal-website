import type { AtmosphereSettings } from "../../atmosphere/settings";

/**
 * The look of Zhangjiajie at golden hour, matched by eye to the reference
 * photos: a low sun ahead and to the left, a pale gold sky that burns out
 * toward the sun, white mist pooled between the pillars, and haze that turns
 * each row of pillars paler than the one in front.
 *
 * Colours are linear RGB.
 */
export const atmosphere: AtmosphereSettings = {
  sun: {
    azimuth: -76,
    elevation: 24,
    color: [1.0, 0.84, 0.64],
    intensity: 3.8,
    discIntensity: 26,
    discRadius: 1.1,
  },
  sky: {
    zenith: [0.55, 0.62, 0.72],
    horizon: [0.9, 0.86, 0.76],
    glow: [1.25, 1.1, 0.86],
    glowWide: 1.0,
    glowTight: 3,
    ambient: [0.95, 0.9, 0.82],
    bounce: [0.62, 0.6, 0.55],
    ambientIntensity: 2.3,
  },
  haze: {
    density: 0.004,
    falloffHeight: 120,
    sunTint: 1,
  },
  mist: {
    density: 0.021,
    level: 96,
    top: 190,
    billow: 52,
    scaleLarge: 620,
    scaleSmall: 170,
    color: [0.93, 0.93, 0.92],
    sunColor: [0.42, 0.38, 0.3],
    wind: [1.6, 0.7],
    maxDistance: 5200,
  },
  grade: {
    toneMapping: "neutral",
    exposure: 0.9,
    contrast: 1.15,
    saturation: 1.2,
    tint: [1.02, 1.0, 0.96],
    lift: 0.012,
    bloom: 0.22,
  },
};

/** Surface colours (albedo), linear RGB. */
export const palette = {
  rockLight: [0.62, 0.53, 0.43],
  rockDark: [0.44, 0.38, 0.32],
  rockStain: [0.1, 0.09, 0.08],
  rockIron: [0.5, 0.31, 0.17],
  rockMoss: [0.1, 0.13, 0.05],
  leafDark: [0.03, 0.07, 0.015],
  leafMid: [0.1, 0.19, 0.035],
  leafLight: [0.3, 0.38, 0.07],
} as const satisfies Record<string, readonly [number, number, number]>;
