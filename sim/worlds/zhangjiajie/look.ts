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
    intensity: 4.6,
    discIntensity: 26,
    discRadius: 1.1,
  },
  sky: {
    zenith: [0.55, 0.62, 0.72],
    horizon: [0.96, 0.85, 0.66],
    glow: [1.3, 1.02, 0.66],
    glowWide: 0.7,
    glowTight: 2.4,
    ambient: [0.95, 0.9, 0.82],
    bounce: [0.62, 0.6, 0.55],
    ambientIntensity: 1.9,
  },
  haze: {
    density: 0.0052,
    falloffHeight: 120,
    sunTint: 1,
  },
  mist: {
    density: 0.021,
    level: 128,
    top: 205,
    billow: 40,
    scaleLarge: 620,
    scaleSmall: 130,
    color: [0.93, 0.93, 0.92],
    sunColor: [0.42, 0.38, 0.3],
    wind: [1.6, 0.7],
    maxDistance: 5200,
    // The ravine below the viewpoint is full of mist, as in the main photo.
    banks: [
      [16, 1688, 100, 80],
    ],
  },
  grade: {
    toneMapping: "neutral",
    exposure: 0.9,
    contrast: 1.2,
    saturation: 1.26,
    tint: [1.035, 1.0, 0.94],
    lift: 0.012,
    bloom: 0.22,
  },
};

/** Surface colours (albedo), linear RGB. */
export const palette = {
  rockLight: [0.7, 0.585, 0.5],
  rockDark: [0.47, 0.4, 0.35],
  rockStain: [0.1, 0.09, 0.08],
  rockIron: [0.5, 0.31, 0.17],
  rockMoss: [0.1, 0.13, 0.05],
  leafDark: [0.03, 0.07, 0.015],
  leafMid: [0.1, 0.19, 0.035],
  leafLight: [0.3, 0.38, 0.07],
} as const satisfies Record<string, readonly [number, number, number]>;
