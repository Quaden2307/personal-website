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
    density: 0.00018,
    falloffHeight: 450,
    // Warm and a little golden, as the photo's distance is.
    color: [0.62, 0.55, 0.41],
    sunColor: [0.46, 0.42, 0.29],
    // Thick enough to pale each row of pillars behind the last, thin enough that the stone
    // forest still shows all the way to the far rim. It lies below the far plateau's cliffs,
    // so the mountains behind them stand out darker.
    bank: { start: 700, end: 3000, depth: 0.85, top: 340 },
  },
  mist: {
    density: 0.022,
    level: 88,
    top: 195,
    cover: 0.36,
    billow: 52,
    heaps: 35,
    scaleLarge: 620,
    scaleSmall: 230,
    scaleDetail: 250,
    scaleWisp: 70,
    erosion: 0.5,
    wisps: 0.65,
    color: [0.5, 0.52, 0.5],
    sunColor: [0.8, 0.78, 0.66],
    groundColor: [0.04, 0.06, 0.03],
    shadow: 3,
    forward: 0.65,
    wind: [1.6, 0.7],
    maxDistance: 5200,
    // Banks add up where they overlap, so they stand apart and barely reach the central group,
    // which rises clear of the mist as an island, as in the main photo.
    banks: [
      // Mist rising out of the ravine below the viewpoint, to the left of the central group.
      [-19, 1663, 70, 90],
      [-25, 1690, 100, 70],
      [-69, 1570, 75, 70],
      // A low swell across the left of the view, and a bank behind the central group.
      [-330, 1380, 260, 18],
      [37, 1296, 90, 35],
      // The dip that keeps the central group clear.
      [30, 1500, 130, -75],
      // To its right, and behind the rock heads, hiding the foot of the promontory.
      [151, 1440, 80, 55],
      [230, 1330, 150, 65],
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
  rockLight: [0.8, 0.72, 0.66],
  rockDark: [0.58, 0.5, 0.45],
  rockStain: [0.11, 0.105, 0.09],
  rockIron: [0.5, 0.33, 0.2],
  rockMoss: [0.08, 0.1, 0.04],
  leafDark: [0.03, 0.05, 0.03],
  leafMid: [0.12, 0.18, 0.08],
  leafLight: [0.4, 0.48, 0.24],
  // The outer leaves, which the leaf cards draw: a little brighter than the crown behind them.
  sprayShade: [0.06, 0.095, 0.045],
  sprayLit: [0.36, 0.45, 0.22],
} as const satisfies Record<string, readonly [number, number, number]>;
