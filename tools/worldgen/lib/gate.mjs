/**
 * The gate: Heaven's Gate, a mountain of rock with a great arch through it, as at Tianmen
 * Mountain, and the forested slope at its foot that the stairway climbs.
 *
 * The mountain is a pillar like the cliff blocks of the rim (pillar.mjs), long across and
 * shallow from front to back, with its columns' heights set so that the rock stands tall to
 * the left of the arch, bridges it, and steps down to a lower peak on the right, as in the
 * photo of the real one. The arch is cut through it and weathered like the rest. The slope is
 * a bank of fallen rock along the mountain's front, as high as the arch's floor where the
 * stairs meet it, with a bed cut in it under the stairs and the paved floor, which the site
 * draws itself, standing on walls (sim/worlds/zhangjiajie/gateScene.ts). The slope bears no baked trees: the
 * forest of the plain stands on it (see `forest` in gate.ts), the same trees as around the
 * plaza, which look better from a walker's distance than baked ones. Its rock is mossed over.
 *
 * Everything is in the gate's own frame (see sim/worlds/zhangjiajie/gate.ts, which holds the
 * measurements both sides share): x across the arch, z along it with the plaza toward +z, and
 * y up from FOOT, the height of the plateau's ground around it.
 */
import { FALLS_OUTLET, FLOOR, FOOT, MOUNTAIN as FOOTPRINT, PASSAGE, ROCK_UNDER, faceAt, forest, slopeHeight, toWorld } from "../../../sim/worlds/zhangjiajie/gate.ts";
import { clamp, createNoise, lerp, smax, smin, smoothstep } from "./noise.mjs";
import { createPillar } from "./pillar.mjs";
import { hashString, mix32 } from "./rng.mjs";

/** The mountain's middle stands this far to the left of the arch, so the greater mass is on that side. */
const OFFSET_X = FOOTPRINT.offsetX;
/** The mountain as a pillar: 220 m long across the arch, 72 m through, 232 m tall. */
const MOUNTAIN = { height: 232, radiusU: FOOTPRINT.radiusU, radiusV: FOOTPRINT.radiusV, cell: 15, core: 0.8, shoulder: 0.6, fingers: 0.15, taper: 0.05, skirt: 0.02, jointAngle: 0 };
/** The paved floor's height in the gate's frame, and the rock's under it. */
const FLOOR_Y = FLOOR.y - FOOT;
const ROCK_FLOOR = FLOOR_Y - ROCK_UNDER;
/** The height of the passage's crown in the gate's frame, give or take three metres along it. */
const CROWN = FLOOR_Y + PASSAGE.wall + PASSAGE.top;
/**
 * Over the passage the joints between the mountain's columns are closed. They run straight up through
 * the whole mountain, weathered into clefts some metres wide, and from the passage's floor the sky showed
 * through them as bright slits in its ceiling. The rock that closes them starts `above` the crown, give or
 * take `uneven`, and ends `tall` above that, metres; it reaches `beside` the passage's walls to either
 * side, as far as a line of sight from the floor can run up a joint; and it stays `inside` the mountain's
 * faces, where the joints still show as clefts about that deep.
 */
const PLUG = { above: 6, uneven: 4, tall: 28, beside: 60, inside: 6 };
/**
 * The green on the mountain's walls. In the photo of the real gate it runs in bands along the beds of the rock,
 * which dip away from the arch on either side, with bare grey walls between them; scattered evenly over the
 * walls instead, the plants read from the plaza as dark spots. Bands every `spacing` metres up the wall, the
 * lower `thick` of each green, dipping `dip` (rise over run) away from the arch, their lines wandering up and
 * down by up to `wander` metres, and broken off here and there, so that about a third of their length is bare.
 */
const BANDS = { spacing: 32, thick: 0.5, dip: 0.45, wander: 7 };
/**
 * The mountain's tops are green all over, as in the photo, and so are the walls just under their rims: wherever
 * the rock is more than `open` metres from the point `above` metres over a spot (fully green from there, none
 * below two thirds of it).
 */
const CAP = { above: 20, open: 15 };
/**
 * The waterfall's way down the face (FALLS_OUTLET) is kept clear of the bands: a crown in it would be a ledge
 * the water lands on. Clear for `clear` metres either side of its line where it leaves the rock, and wider by
 * `spread` for each metre it falls, as its veil does; the plants come back over `fade` metres beyond that.
 */
const FALLS_CLEAR = { clear: 10, spread: 0.06, fade: 6 };

/**
 * @param {object} spec  The gate's entry in the bake (its tree and grid settings).
 * @param {number} seed
 */
export function createGateSolid(spec, seed) {
  const noise = createNoise(mix32(seed, hashString("gate-noise:" + spec.id)));
  const pillar = createPillar(
    {
      ...spec,
      ...MOUNTAIN,
      kind: "massif",
      columnHeight(u, v, fraction) {
        const x = u + OFFSET_X;
        // Over the arch the rock keeps nearly its full height, so the passage has a roof all along.
        const over = 1 - smoothstep(PASSAGE.halfWidth + 6, PASSAGE.halfWidth + 22, Math.abs(x));
        const height = lerp(fraction, Math.max(fraction, 0.9), over);
        // To the right of it the mountain steps down to a lower peak.
        return height * lerp(1, 0.66, smoothstep(34, 90, x));
      },
    },
    seed,
  );

  /** Inside the passage (negative) or not: an arch standing on the floor, straight-walled below and curving in to its crown. */
  function passage(x, y, z) {
    // The outline wanders along the passage and up the walls, each wall its own way (the two meet smoothly
    // over the middle, at the crown), and opens out at both mouths.
    const right = smoothstep(-12, 12, x);
    const flare = 5 * smoothstep(PASSAGE.south - 16, PASSAGE.south + 6, z) + 5 * smoothstep(PASSAGE.north + 16, PASSAGE.north - 6, z);
    const half = PASSAGE.halfWidth + flare + 2.4 * lerp(noise.noise3(z / 34 + 3.1, y / 46, -7.7), noise.noise3(z / 34 + 3.1, y / 46, 7.7), right);
    const spring = FLOOR_Y + PASSAGE.wall + 3 * lerp(noise.noise2(z / 50 - 7.7, 5.1), noise.noise2(z / 50 + 7.7, 5.1), right);
    const up = y - spring;
    let arch;
    if (up <= 0) {
      arch = Math.abs(x) - half;
    } else {
      // An ellipse's level sets, divided by their slope so that the number is close to metres all round.
      const level = Math.hypot(x / half, up / PASSAGE.top);
      const slope = Math.hypot(x / (half * half), up / (PASSAGE.top * PASSAGE.top));
      arch = slope > 1e-6 ? ((level - 1) * level) / slope : -half;
    }
    return Math.max(arch, ROCK_FLOOR - y);
  }

  const xMin = OFFSET_X - 1.24 * MOUNTAIN.radiusU - 12;
  const xMax = OFFSET_X + 1.24 * MOUNTAIN.radiusU + 12;
  const zMin = -1.24 * MOUNTAIN.radiusV - 13;
  const zMax = 104;
  const reach = pillar.maxDisp + 1.5;

  /** The rock. `plugged`: with the joints over the passage closed (see PLUG), as it is drawn. */
  function shape(x, y, z, plugged) {
    // Under the passage the mountain is solid up to the floor: the joints between its columns would
    // otherwise cross the floor as clefts ten metres deep, under the paving and beside it.
    const under = Math.max(y - ROCK_FLOOR, Math.abs(x) - (PASSAGE.halfWidth + 12), Math.abs(z) - (faceAt(x) - 3));
    const columns = pillar.macro(x - OFFSET_X, y, z);
    let mountain = Math.min(columns, under);
    if (plugged) {
      // Its underside is higher here and lower there, so that the clefts in the passage's ceiling are not all as deep.
      const foot = CROWN + PLUG.above + PLUG.uneven * noise.noise2(x / 19 + 11.3, z / 19 - 4.2);
      const slab = Math.max(foot - y, y - (CROWN + PLUG.above + PLUG.tall), Math.abs(x) - (PASSAGE.halfWidth + PLUG.beside));
      // The plug is no nearer than its slab is: where the columns are nearer than that, it changes nothing.
      if (slab < columns) mountain = Math.min(mountain, Math.max(slab, pillar.block(x - OFFSET_X, y, z, PLUG.inside) + PLUG.inside));
    }
    const rock = smax(mountain, -passage(x, y, z), 1.5);
    const bank = (y - slopeHeight(x, z)) * 0.6;
    let d = smin(rock, bank, 4);
    if (d < reach && d > -reach) {
      // Weathered where the surface is the mountain's or the passage's, not on the bank, and not on the
      // floor under the paving, which stays flat.
      const onRock = clamp((bank - rock) / 6 + 0.5, 0, 1);
      const underPaving = (1 - smoothstep(FLOOR.halfWidth + 2, FLOOR.halfWidth + 7, Math.abs(x))) * (1 - smoothstep(1.5, 3.5, Math.abs(y - ROCK_FLOOR)));
      const amount = onRock * (1 - underPaving);
      if (amount > 0) d += pillar.weathering(x - OFFSET_X, y, z) * amount;
    }
    // Over the rock floor under the paving nothing stands for the height of a plane. Where the bank meets
    // the passage's floor the two are rounded into one another, which would lift the rock through the paving.
    const clear = Math.max(ROCK_FLOOR - y, y - (ROCK_FLOOR + 7), Math.abs(x) - (FLOOR.halfWidth + 2.5), z - (FLOOR.south + 0.5), FLOOR.north - 8 - z);
    d = Math.max(d, -clear);
    // Closed off a little inside the grid, so the mesh has no open edge but at the bottom.
    return Math.max(d, x - (xMax - 2.5), xMin + 2.5 - x, z - (zMax - 2.5), zMin + 2.5 - z);
  }
  const sdf = (x, y, z) => shape(x, y, z, true);

  /** How far a point of the rock is the slope in front of the mountain (1), not the mountain itself (0). */
  const onSlope = (x, y, z) => smoothstep(faceAt(x) - 6, faceAt(x) - 2, z) * (1 - smoothstep(1.5, 4, y - slopeHeight(x, z)));

  return {
    sdf,
    macro: sdf,
    /**
     * The plants are found on the rock as it was before the joints over the passage were closed: they are
     * placed by random numbers drawn in the order of the rock's faces, so any change to the rock would move
     * every plant on the mountain.
     */
    siteSdf: (x, y, z) => shape(x, y, z, false),
    height: pillar.height,
    /** The mountain's foot is forest all over, like a pillar's skirt of fallen rock: up to here. */
    skirtTop: 34,
    /**
     * Where the passage's walls cut close past a joint between two columns, a flake of rock a few metres
     * across is left hanging in the air: parts smaller than this are left out, metres.
     */
    dropParts: 30,
    bounds: { min: [xMin, -32, zMin], max: [xMax, pillar.height + 8, zMax] },
    /**
     * No baked trees on the slope in front of the mountain, where the forest of the plain stands, nor on
     * the passage's floor or deep inside it.
     */
    keepSite(site) {
      if (site.z > faceAt(site.x) - 4 && site.y < slopeHeight(site.x, site.z) + 3) return false;
      // Nor low on the mountain's front by the top of the stairs, where a walker would see them from a few metres.
      if (site.z > 0 && Math.abs(site.x) < 70 && site.y < FLOOR_Y + 30) return false;
      if (Math.abs(site.x) < PASSAGE.halfWidth + 4 && site.z < PASSAGE.south + 4 && site.z > PASSAGE.north - 30) {
        if (site.y < FLOOR_Y + 6 || Math.abs(site.z) < 22) return false;
      }
      return true;
    },
    /** How far a spot on the mountain lies in one of its bands of green (see BANDS), 0 to 1: where its walls bear plants. */
    plantBand(x, y, z) {
      const along = (y + BANDS.dip * Math.abs(x) + BANDS.wander * noise.noise2(x / 55 + 4.7, z / 55 - 2.2)) / BANDS.spacing;
      const through = along - Math.floor(along);
      const edge = 0.08;
      const inBand = smoothstep(0, edge, through) * (1 - smoothstep(BANDS.thick - edge, BANDS.thick, through));
      // Broken off where a gradient noise is low: it lies below -0.1 over about a third of space.
      const kept = smoothstep(-0.1, 0.15, noise.noise3(x / 38 - 1.9, y / 26 + 6.4, z / 38 + 3.3));
      const fallen = Math.max(0, FALLS_OUTLET.height - y);
      const clear = FALLS_CLEAR.clear + FALLS_CLEAR.spread * fallen;
      const falls = z > 0 && y < FALLS_OUTLET.height + 6 ? smoothstep(clear, clear + FALLS_CLEAR.fade, Math.abs(x - FALLS_OUTLET.x)) : 1;
      const cap = smoothstep(CAP.open * (2 / 3), CAP.open, shape(x, y + CAP.above, z, false));
      return Math.max(inBand * kept, cap) * falls;
    },
    /** The slope's rock is forest floor, mossed over (1), where the rest of the rock is as bare as its plants leave it (0). */
    cover(x, y, z) {
      return onSlope(x, y, z);
    },
    /**
     * The slope lies in the shade of the forest that stands on it, which the bake does not see (it is
     * the plain's, see `forest` in gate.ts): the light that reaches the rock there, 0 to 1. Where the
     * forest is cleared, beside the stairs and behind the plaza, it is still forest floor in the shade of
     * what grows low on it, which the site does not draw: as dark and mossy as under the trees, so that it
     * reads as undergrowth and not as a bank of bare sand.
     */
    shade(x, y, z) {
      const [wx, wz] = toWorld(x, z);
      return 1 - onSlope(x, y, z) * lerp(0.62, 0.7, forest.clearing(wx, wz));
    },
  };
}
