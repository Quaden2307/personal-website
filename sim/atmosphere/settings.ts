/**
 * Everything that sets the mood of the air: where the sun is, what colour the
 * sky and the haze are, how thick the valley mist is, and the final grade.
 * A world fills one of these in; the nodes in this folder read it.
 *
 * Colours are linear RGB (not sRGB), as light: values above 1 are fine.
 */
export interface AtmosphereSettings {
  sun: {
    /** Direction toward the sun: degrees clockwise from north, and degrees above the horizon. */
    azimuth: number;
    elevation: number;
    /** Colour and strength of the direct light on surfaces. */
    color: readonly [number, number, number];
    intensity: number;
    /** Brightness of the sun's disc in the sky, and its angular radius in degrees. */
    discIntensity: number;
    discRadius: number;
  };
  sky: {
    /** Sky colour straight up, at the horizon, and of the glow around the sun. */
    zenith: readonly [number, number, number];
    horizon: readonly [number, number, number];
    glow: readonly [number, number, number];
    /** How far the sun's glow spreads: a wide wash and a tight core. */
    glowWide: number;
    glowTight: number;
    /** Light from the sky and light bounced up from the bright mist, as colours. */
    ambient: readonly [number, number, number];
    bounce: readonly [number, number, number];
    ambientIntensity: number;
  };
  /** Thin haze everywhere: it fades distant things into the sky. */
  haze: {
    /** Extinction per metre at altitude 0, and the height over which it thins to 37%. */
    density: number;
    falloffHeight: number;
    /** How much of the sun's glow the haze picks up when looking toward the sun. */
    sunTint: number;
  };
  /** The thick mist that pools in the valley. */
  mist: {
    /** Extinction per metre where the mist is thickest. */
    density: number;
    /** Below `level` the mist is solid; between `level` and `top` it breaks into wisps. */
    level: number;
    top: number;
    /** How far the surface of the mist billows up and down, metres. */
    billow: number;
    /** Size of the large and the small wisps, metres. */
    scaleLarge: number;
    scaleSmall: number;
    /** Colour of the mist in shade and extra light where the sun reaches it. */
    color: readonly [number, number, number];
    sunColor: readonly [number, number, number];
    /** Drift in metres per second along x and z. */
    wind: readonly [number, number];
    /** Farthest distance the mist is traced to. Beyond it only the haze applies. */
    maxDistance: number;
    /**
     * Banks: places where the mist stands higher than elsewhere, up to four of them.
     * Each is [x, z, radius, rise]: centre and radius in metres, and how far the surface of
     * the mist is lifted at the centre.
     */
    banks?: readonly (readonly [number, number, number, number])[];
  };
  grade: {
    /** The curve that squeezes bright light into what a screen can show. */
    toneMapping: "agx" | "aces" | "neutral";
    exposure: number;
    /** Contrast around mid-grey after tone mapping; 1 leaves it alone. */
    contrast: number;
    saturation: number;
    /** Multiplies the final colour: a warm or cool cast. */
    tint: readonly [number, number, number];
    /** Raises the darkest tones a little, like the reference photo's soft blacks. */
    lift: number;
    bloom: number;
  };
}

/** Unit vector toward the sun, in the world frame (+X east, +Y up, +Z south). */
export function sunDirection(settings: AtmosphereSettings): [number, number, number] {
  const azimuth = (settings.sun.azimuth * Math.PI) / 180;
  const elevation = (settings.sun.elevation * Math.PI) / 180;
  return [Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)];
}
