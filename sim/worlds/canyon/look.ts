import type { AtmosphereSettings } from "../../atmosphere/settings";

/**
 * The canyon late in the day: a low sun ahead and to the left that lights the walls facing it to orange and leaves the
 * others in cool blue shade, a clear sky warm at its foot, and dust in the air that turns each farther wall paler.
 *
 * Colours are linear RGB. The light on the rock must come from where tools/worldgen/canyon/mesh.mjs has it (LIGHT):
 * the light that comes back off the sunlit walls is baked from there.
 */
export const atmosphere: AtmosphereSettings = {
  sun: {
    azimuth: -46,
    elevation: 13,
    lightAzimuth: -72,
    lightElevation: 33,
    color: [1.0, 0.77, 0.5],
    intensity: 6.4,
    discIntensity: 30,
    discRadius: 0.9,
  },
  sky: {
    zenith: [0.07, 0.27, 0.58],
    horizon: [0.66, 0.66, 0.6],
    glow: [0.5, 0.27, 0.1],
    glowWide: 0.3,
    glowTight: 0.75,
    ambient: [0.48, 0.66, 1.0],
    bounce: [0.55, 0.36, 0.26],
    ambientIntensity: 1.9,
  },
  haze: {
    density: 0.00005,
    falloffHeight: 500,
    color: [0.45, 0.43, 0.46],
    sunColor: [0.62, 0.36, 0.15],
    bank: { start: 500, end: 4200, depth: 0.42, top: 520 },
    far: { start: 2500, end: 12000, depth: 1.5, top: 1500 },
    glow: { color: [2.2, 1.35, 0.6], power: 12 },
  },
  // Dust hanging low over the river, hardly there but where the sun is behind it.
  mist: {
    density: 0.00055,
    level: 60,
    top: 150,
    cover: 0.55,
    billow: 30,
    scaleLarge: 1500,
    scaleSmall: 700,
    scaleDetail: 260,
    scaleWisp: 90,
    erosion: 0.3,
    wisps: 0.7,
    color: [0.34, 0.33, 0.38],
    sunColor: [0.62, 0.42, 0.24],
    shadow: 1,
    forward: 0.6,
    wind: [1.2, -2],
    maxDistance: 4200,
  },
  grade: {
    toneMapping: "neutral",
    exposure: 1.0,
    contrast: 1.12,
    saturation: 1.12,
    tint: [1.02, 1.0, 0.98],
    lift: 0.004,
    bloom: 0.16,
  },
};

type Rgb = readonly [number, number, number];

/**
 * The beds of rock from the river up, as they are painted: the height each ends at (the same as BEDS in
 * tools/worldgen/canyon/shape.mjs), its colour and a second it is banded with, and how much it is banded.
 */
export const BEDS: readonly { top: number; a: Rgb; b: Rgb; bands: number }[] = [
  { top: 12, a: [0.5, 0.36, 0.24], b: [0.42, 0.28, 0.18], bands: 0.3 },
  { top: 104, a: [0.17, 0.13, 0.135], b: [0.27, 0.17, 0.15], bands: 0.35 },
  { top: 132, a: [0.33, 0.18, 0.1], b: [0.47, 0.29, 0.17], bands: 0.8 },
  { top: 180, a: [0.37, 0.32, 0.24], b: [0.34, 0.25, 0.23], bands: 0.5 },
  { top: 286, a: [0.56, 0.2, 0.09], b: [0.64, 0.28, 0.14], bands: 0.55 },
  { top: 297, a: [0.5, 0.2, 0.1], b: [0.42, 0.22, 0.2], bands: 0.7 },
  { top: 351, a: [0.5, 0.15, 0.07], b: [0.72, 0.42, 0.26], bands: 1 },
  { top: 374, a: [0.44, 0.11, 0.055], b: [0.5, 0.17, 0.09], bands: 0.6 },
  { top: 418, a: [0.8, 0.64, 0.44], b: [0.72, 0.5, 0.31], bands: 0.35 },
  { top: 430, a: [0.62, 0.44, 0.29], b: [0.52, 0.35, 0.25], bands: 0.8 },
  { top: 456, a: [0.76, 0.64, 0.47], b: [0.6, 0.47, 0.35], bands: 0.75 },
  { top: 496, a: [0.48, 0.2, 0.11], b: [0.42, 0.22, 0.2], bands: 1 },
  { top: 560, a: [0.66, 0.31, 0.15], b: [0.72, 0.42, 0.24], bands: 0.5 },
  { top: 720, a: [0.6, 0.3, 0.17], b: [0.7, 0.46, 0.3], bands: 0.8 },
];

export const palette = {
  /** Loose stuff on the slopes, and the plateau's soil. */
  sand: [0.58, 0.37, 0.22],
  soil: [0.46, 0.3, 0.19],
  grass: [0.5, 0.42, 0.22],
  scrub: [0.07, 0.09, 0.045],
  varnish: [0.11, 0.065, 0.055],
  juniperLit: [0.145, 0.15, 0.075],
  sage: [0.27, 0.3, 0.21],
  bush: [0.15, 0.19, 0.06],
  water: [0.035, 0.085, 0.032],
  silt: [0.15, 0.17, 0.075],
} as const satisfies Record<string, Rgb>;

/** Above the eye: how the sun that comes back off a lit wall colours the shade across from it. */
export const OFF_THE_WALLS: Rgb = [1.15, 0.52, 0.24];
