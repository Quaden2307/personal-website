import type { AtmosphereSettings } from "../../atmosphere/settings";

/**
 * The look of Zhangjiajie at golden hour, matched by eye to the reference
 * photos: a low sun ahead and to the left, a pale gold sky that burns out
 * toward the sun, white mist pooled between the pillars, and haze that turns
 * each row of pillars paler than the one in front.
 *
 * The photo shows the sky brightest ahead and to the left, yet the rock faces
 * toward the camera are fully lit. So the sun stands ahead-left in the sky, and
 * the light on surfaces comes from behind the camera's left shoulder.
 *
 * Colours are linear RGB.
 */
export const atmosphere: AtmosphereSettings = {
  sun: {
    azimuth: -58,
    elevation: 14,
    lightAzimuth: -106,
    lightElevation: 50,
    color: [1.0, 0.88, 0.72],
    intensity: 4.6,
    discIntensity: 26,
    discRadius: 1.1,
  },
  sky: {
    zenith: [0.62, 0.68, 0.76],
    horizon: [0.87, 0.8, 0.73],
    glow: [0.36, 0.43, 0.43],
    glowWide: 0.7,
    glowTight: 1.6,
    ambient: [0.95, 0.9, 0.82],
    bounce: [0.62, 0.6, 0.55],
    ambientIntensity: 2.1,
  },
  haze: {
    density: 0.00038,
    falloffHeight: 600,
    color: [0.56, 0.48, 0.35],
    sunColor: [0.29, 0.36, 0.3],
    bank: { start: 450, end: 1700, depth: 1.1 },
  },
  mist: {
    density: 0.021,
    level: 126,
    top: 214,
    cover: 0.9,
    billow: 52,
    scaleLarge: 620,
    scaleSmall: 230,
    scaleDetail: 250,
    erosion: 0.42,
    color: [0.78, 0.79, 0.77],
    sunColor: [0.16, 0.15, 0.12],
    wind: [1.6, 0.7],
    maxDistance: 5200,
    // The ravine below the viewpoint is full of mist, as in the main photo.
    banks: [
      [5, 1755, 60, 100],
      [-25, 1690, 100, 70],
      [-330, 1380, 260, 18],
      [55, 1410, 120, 46],
      [-65, 1489, 80, 30],
      [145, 1428, 90, 30],
    ],
  },
  grade: {
    toneMapping: "neutral",
    exposure: 1.0,
    contrast: 1.26,
    saturation: 1.26,
    tint: [1.03, 1.0, 0.955],
    lift: 0.006,
    bloom: 0.22,
  },
};

/** Surface colours (albedo), linear RGB. */
export const palette = {
  rockLight: [0.7, 0.68, 0.59],
  rockDark: [0.54, 0.4, 0.31],
  rockStain: [0.09, 0.08, 0.07],
  rockIron: [0.42, 0.26, 0.14],
  rockMoss: [0.08, 0.1, 0.04],
  leafDark: [0.025, 0.045, 0.018],
  leafMid: [0.13, 0.18, 0.07],
  leafLight: [0.34, 0.4, 0.18],
  // The outer leaves, which the leaf cards draw: brighter and yellower than the crown behind them.
  sprayShade: [0.23, 0.31, 0.13],
  sprayLit: [0.52, 0.6, 0.28],
} as const satisfies Record<string, readonly [number, number, number]>;
