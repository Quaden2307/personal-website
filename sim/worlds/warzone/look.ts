import type { AtmosphereSettings } from "../../atmosphere/settings";

/**
 * A warm sea at last light: the sun going down red in the west behind a sky stained with smoke, violet over the east, and
 * the towers of cloud of the tropics lit from the side.
 *
 * Colours are linear RGB. The light on the land must come from where tools/worldgen/warzone/shape.mjs has it (toLight).
 */
export const atmosphere: AtmosphereSettings = {
  sun: {
    azimuth: 306,
    elevation: 4.5,
    lightAzimuth: 292,
    lightElevation: 16,
    color: [1.0, 0.56, 0.27],
    intensity: 6.6,
    discIntensity: 4.2,
    discRadius: 1.3,
  },
  sky: {
    zenith: [0.035, 0.062, 0.17],
    horizon: [0.25, 0.155, 0.19],
    glow: [1.15, 0.36, 0.07],
    glowWide: 0.46,
    glowTight: 0.62,
    ambient: [0.52, 0.56, 0.86],
    bounce: [0.26, 0.24, 0.24],
    ambientIntensity: 1.75,
  },
  haze: {
    density: 0.00007,
    falloffHeight: 460,
    color: [0.15, 0.115, 0.16],
    sunColor: [0.5, 0.19, 0.065],
    bank: { start: 900, end: 5200, depth: 0.5, top: 380 },
    far: { start: 2400, end: 11000, depth: 1.6, top: 1400 },
    glow: { color: [1.1, 0.42, 0.12], power: 14 },
  },
  // Powder smoke hanging low over the water.
  mist: {
    density: 0.0006,
    level: 8,
    top: 90,
    cover: 0.46,
    billow: 24,
    scaleLarge: 1100,
    scaleSmall: 480,
    scaleDetail: 190,
    scaleWisp: 70,
    erosion: 0.4,
    wisps: 0.75,
    color: [0.13, 0.115, 0.15],
    sunColor: [0.42, 0.2, 0.09],
    shadow: 1,
    forward: 0.7,
    wind: [7, 3],
    maxDistance: 3800,
  },
  grade: {
    toneMapping: "neutral",
    exposure: 1.2,
    contrast: 1.1,
    saturation: 1.16,
    tint: [1.0, 0.99, 1.0],
    lift: 0.005,
    bloom: 0.34,
  },
};

type Rgb = readonly [number, number, number];

export const palette = {
  /** The land: old lava, coral sand dry and wet, jungle in the light and in its own shade, and the dry grass of the ribs. */
  rock: [0.085, 0.07, 0.062],
  clay: [0.2, 0.1, 0.055],
  sand: [0.66, 0.54, 0.4],
  jungle: [0.035, 0.085, 0.022],
  leaf: [0.095, 0.17, 0.035],
  grass: [0.2, 0.2, 0.06],
  /** The water: over the deep, lit through, and over coral; and its foam. */
  deep: [0.006, 0.03, 0.062],
  lit: [0.01, 0.1, 0.13],
  shallow: [0.03, 0.3, 0.29],
  foam: [0.72, 0.69, 0.68],
  /** Cloud in its own shade and in the last of the sun, and smoke: of burning oil, and of guns and funnels. */
  cloud: [0.17, 0.135, 0.2],
  lining: [1.0, 0.5, 0.26],
  oil: [0.012, 0.011, 0.012],
  powder: [0.13, 0.11, 0.115],
  /** What a fire gives off. */
  fire: [5.2, 1.5, 0.22],
} as const satisfies Record<string, Rgb>;

/** Fires: where each burns, how wide and how high (m). On the wreck, and on the oil round her: they stop nothing, and the tallest can be flown through off the courses, where it whites out the view for a moment. */
export const FIRES: readonly { readonly at: Rgb; readonly wide: number; readonly high: number }[] = [
  { at: [-560, 42, -486], wide: 30, high: 34 },
  { at: [-538, 44, -503], wide: 24, high: 46 },
  { at: [-716, 38, -378], wide: 30, high: 30 },
  { at: [-748, 36, -352], wide: 22, high: 22 },
  { at: [-607, 41, -452], wide: 16, high: 16 },
  { at: [-800, 0, -420], wide: 46, high: 15 },
  { at: [-846, 0, -368], wide: 38, high: 12 },
  { at: [-466, 0, -560], wide: 44, high: 16 },
  { at: [-420, 0, -520], wide: 34, high: 11 },
  { at: [-512, 0, -600], wide: 30, high: 10 },
];
