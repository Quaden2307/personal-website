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
    lightAzimuth: -128,
    lightElevation: 42,
    color: [1.0, 0.88, 0.72],
    intensity: 5.4,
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
    density: 0.00026,
    falloffHeight: 450,
    // Warm and a little golden, as the photo's distance is.
    color: [0.62, 0.55, 0.41],
    sunColor: [0.46, 0.42, 0.29],
    // Thick enough to pale each row of pillars behind the last, thin enough that the stone
    // forest still shows all the way to the far rim. It lies below the far plateau's cliffs,
    // so the mountains behind them stand out darker.
    bank: { start: 0, end: 3000, depth: 0.72, top: 340 },
  },
  mist: {
    density: 0.018,
    level: 88,
    top: 195,
    cover: 0.36,
    billow: 52,
    scaleLarge: 620,
    scaleSmall: 230,
    scaleDetail: 250,
    scaleWisp: 70,
    erosion: 0.55,
    wisps: 0.35,
    color: [0.4, 0.45, 0.5],
    sunColor: [0.8, 0.78, 0.7],
    groundColor: [0.04, 0.06, 0.03],
    shadow: 3.5,
    forward: 0.65,
    wind: [1.6, 0.7],
    maxDistance: 5200,
    // The ravine below the viewpoint is full of mist, as in the main photo.
    banks: [
      [5, 1755, 60, 100],
      [-25, 1690, 100, 70],
      [-330, 1380, 260, 18],
      [55, 1410, 120, 46],
      [-55, 1565, 75, 50],
      // A dip in the mist around the central group, so that its pillars stand clear of it.
      [35, 1495, 85, -45],
      [140, 1430, 120, 45],
      // Behind the rock heads on the right, mist hides the foot of the promontory.
      [205, 1400, 210, 50],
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
  rockLight: [0.78, 0.75, 0.68],
  rockDark: [0.55, 0.5, 0.43],
  rockStain: [0.11, 0.105, 0.09],
  rockIron: [0.5, 0.33, 0.2],
  rockMoss: [0.08, 0.1, 0.04],
  leafDark: [0.03, 0.05, 0.03],
  leafMid: [0.18, 0.25, 0.13],
  leafLight: [0.42, 0.5, 0.27],
  // The outer leaves, which the leaf cards draw: a little brighter than the crown behind them.
  sprayShade: [0.085, 0.13, 0.07],
  sprayLit: [0.37, 0.46, 0.24],
} as const satisfies Record<string, readonly [number, number, number]>;
