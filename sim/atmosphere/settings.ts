/**
 * Everything that sets the mood of the air: where the sun is, what colour the
 * sky and the haze are, how thick the valley mist is, and the final grade.
 * A world fills one of these in; the nodes in this folder read it.
 *
 * Colours are linear RGB (not sRGB), as light: values above 1 are fine.
 */
export interface AtmosphereSettings {
  sun: {
    /**
     * Where the sun stands in the sky: degrees clockwise from north, and degrees above the
     * horizon. Its disc, the glow around it and the light inside the mist follow this.
     */
    azimuth: number;
    elevation: number;
    /**
     * Where the direct light on surfaces comes from, when that is not where the sun stands.
     * A landscape photo taken toward a bright sky still shows the faces toward the camera well
     * lit, because the photographer evens out the exposure. A second direction for the light
     * gives the same picture: glow ahead, and rock that is not a silhouette.
     */
    lightAzimuth?: number;
    lightElevation?: number;
    /**
     * Where the direct light on leaves comes from, when that is not where the light on rock
     * comes from. A canopy lit from behind the camera is evenly bright and reads as a carpet;
     * lit from the side, each crown shows a bright side and a shaded side, and dark gaps
     * between, as the forest in the photo does.
     */
    foliageAzimuth?: number;
    foliageElevation?: number;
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
    /** The colour distant things fade toward, looking away from the sun. */
    color: readonly [number, number, number];
    /** The light the haze adds to that looking toward the sun, where it glows. */
    sunColor: readonly [number, number, number];
    /**
     * A bank of thicker haze across the middle distance: it starts `start` metres from the
     * camera, is complete by `end`, and adds `depth` to the optical depth (1 hides 63%).
     * It keeps what is near crisp and turns what is far into pale silhouettes, more sharply
     * than even haze can. It lies in the valley: things that stand higher than `top` metres
     * (the far mountains) are seen through the thin haze alone.
     */
    bank?: { start: number; end: number; depth: number; top?: number };
    /**
     * Haze over the long distances, at any height: from `start` metres to `end` it adds up to
     * `depth` to the optical depth, so that land kilometres away (the mountains around the
     * plateau, the cliffs of the rim seen across the valley) fades into layers of paler air,
     * each ridge lighter than the one in front, rather than standing out in its own colours.
     * It starts beyond the middle distance, so the near and middle scenery keep their depth.
     * Like the bank it lies below a `top` (metres, default: no top), counted by the share of
     * each ray below it, so that from high above the land does not all fade into the haze.
     */
    far?: { start: number; end: number; depth: number; top?: number };
    /**
     * Close around a low sun the haze is far brighter than the wide glow of `sunColor`: its
     * droplets scatter most light only a little off its path. Far things on the sun's side,
     * seen through a lot of haze, burn out to the colour of the sky, while nearer things,
     * with little haze in front of them, keep their colour. `power` sets how closely the
     * glow hugs the sun (higher is tighter).
     */
    glow?: { color: readonly [number, number, number]; power: number };
  };
  /** The thick mist that pools in the valley. */
  mist: {
    /** Extinction per metre where the mist is thickest. */
    density: number;
    /** Below `level` the mist is solid; between `level` and `top` it breaks into wisps. */
    level: number;
    top: number;
    /**
     * How solid the layer is, 0 to 1. At 1 it is a sheet with no gaps below `level`; lower
     * values open pockets in it, so the top reads as heaped cloud and the ground shows through
     * here and there.
     */
    cover: number;
    /** How far the surface of the mist billows up and down, metres. */
    billow: number;
    /**
     * How tall the heaps on top of the mist stand, metres (0). The top of the layer rises and
     * falls with them, so that even a solid bank is topped with heaped cloud, not a flat sheet.
     */
    heaps?: number;
    /** Size of the swells, the billows and the ragged detail on them, metres per repeat of the noise. */
    scaleLarge: number;
    scaleSmall: number;
    scaleDetail: number;
    /** Size of the finest, smoky wisps, metres per repeat. Defaults to 0.3 of `scaleDetail`. */
    scaleWisp?: number;
    /** How strongly the detail eats into the edges of the mist, 0 to 1. */
    erosion: number;
    /** How much of that detail is smoky wisps rather than knobbly heaps, 0 to 1 (0.35). */
    wisps?: number;
    /**
     * Light the mist scatters toward the camera: `color` from the sky (it fills even the
     * deepest shade, dimmed under mist that lies above), `sunColor` where the light reaches
     * it through the mist in between, and `groundColor` bounced up from the forest onto
     * its underside.
     */
    color: readonly [number, number, number];
    sunColor: readonly [number, number, number];
    groundColor?: readonly [number, number, number];
    /** How darkly the mist shades itself: a multiple of its own extinction for light passing through it (1). */
    shadow?: number;
    /** How strongly the mist glows when the camera looks toward the sun, 0 to 1 (0.5). */
    forward?: number;
    /** Drift in metres per second along x and z. */
    wind: readonly [number, number];
    /** Farthest distance the mist is traced to. Beyond it only the haze applies. */
    maxDistance: number;
    /**
     * Banks: places where the mist stands higher than elsewhere and has no gaps, up to eight of them.
     * Each is [x, z, radius, rise]: centre and radius in metres, and how far the surface of
     * the mist is lifted at the centre. A negative rise makes a dip instead, where the mist
     * lies lower and thinner, to let something stand clear of it.
     */
    banks?: readonly (readonly [number, number, number, number])[];
    /** How much of a bank's lift raises the top of the wisps as well as the solid surface, 0 to 1 (0.55). */
    bankTop?: number;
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

/** Unit vector for a compass direction and a height above the horizon, in the world frame (+X east, +Y up, +Z south). */
function skyDirection(azimuthDegrees: number, elevationDegrees: number): [number, number, number] {
  const azimuth = (azimuthDegrees * Math.PI) / 180;
  const elevation = (elevationDegrees * Math.PI) / 180;
  return [Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)];
}

/** Unit vector toward the sun's place in the sky. */
export function sunDirection(settings: AtmosphereSettings): [number, number, number] {
  return skyDirection(settings.sun.azimuth, settings.sun.elevation);
}

/** Unit vector toward the source of the direct light on leaves: the light on surfaces, unless the settings move it. */
export function foliageDirection(settings: AtmosphereSettings): [number, number, number] {
  const [azimuth, elevation] = [settings.sun.lightAzimuth ?? settings.sun.azimuth, settings.sun.lightElevation ?? settings.sun.elevation];
  return skyDirection(settings.sun.foliageAzimuth ?? azimuth, settings.sun.foliageElevation ?? elevation);
}

/** Unit vector toward the source of the direct light on surfaces: the sun, unless the settings move it. */
export function lightDirection(settings: AtmosphereSettings): [number, number, number] {
  return skyDirection(settings.sun.lightAzimuth ?? settings.sun.azimuth, settings.sun.lightElevation ?? settings.sun.elevation);
}
