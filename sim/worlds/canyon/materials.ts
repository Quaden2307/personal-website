import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  attribute,
  cameraPosition,
  clamp,
  dFdx,
  dFdy,
  float,
  max,
  mix,
  normalWorldGeometry,
  positionView,
  positionWorld,
  sin,
  smoothstep,
  texture,
  vec2,
  vec3,
} from "three/tsl";
import { bumpNormalUpTo } from "../../atmosphere/bump";
import { noise3, volumeNoise, worley2Pair } from "../../atmosphere/noise";
import type { HeightMap } from "./data";
import { BEDS, OFF_THE_WALLS, palette } from "./look";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

/** From 1 to 0 as `x` goes from `low` to `high` (smoothstep's own edges must go up). */
const falling = (low: number, high: number, x: FloatNode): FloatNode => smoothstep(low, high, x).oneMinus();
const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** The beds' colours are laid out from this height to that, metres; and the fine bedding, over and over, this tall. */
export const SPAN = [-24, 744] as const;
const FINE = 48;

/** How far the beds are lifted at a place: bedLift in tools/worldgen/canyon/shape.mjs, to the letter, so that the colours keep to the ledges. */
const bedLift = (p: Vec3Node): FloatNode => sin(p.x.mul(0.0016).add(0.6)).mul(7).add(sin(p.z.mul(0.0021).add(2.1)).mul(5)).add(sin(p.x.add(p.z).mul(0.0061)).mul(2.5));

/**
 * The beds painted once as a strip, bottom to top: each bed a run of bands a metre or three thick, no two quite the
 * same colour, some of them pale and hard, standing a little proud (the alpha). `fine` is the bedding within a band.
 */
export function paintBeds(random: () => number): { beds: THREE.DataTexture; fine: THREE.DataTexture } {
  const count = 2048;
  const metres = (SPAN[1] - SPAN[0]) / count;
  const pixels = new Uint8Array(count * 4);
  let end = -Infinity;
  let band = { mix: 0, light: 1, proud: 0.5 };
  for (let i = 0; i < count; i++) {
    const y = SPAN[0] + (i + 0.5) * metres;
    const bed = BEDS.find((one) => y < one.top) ?? BEDS[BEDS.length - 1];
    if (y > end) {
      end = y + 0.7 + 4.2 * random() ** 2;
      const pale = random() < 0.16 * bed.bands;
      band = { mix: pale ? 0.8 + 0.5 * random() : random() ** 2 * bed.bands, light: 1 + (random() - 0.5) * 0.34 * bed.bands + (pale ? 0.1 : 0), proud: pale ? 0.9 : 0.2 + 0.55 * random() };
    }
    for (let c = 0; c < 3; c++) pixels[i * 4 + c] = Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, (bed.a[c] + (bed.b[c] - bed.a[c]) * band.mix) * band.light))));
    pixels[i * 4 + 3] = Math.round(255 * band.proud);
  }
  const lines = new Uint8Array(512 * 4);
  let [shade, proud, left] = [0.5, 0.5, 0];
  for (let i = 0; i < 512; i++) {
    if (left-- <= 0) [shade, proud, left] = [random(), random(), 1 + Math.floor(random() ** 2 * 7)];
    lines.set([Math.round(shade * 255), Math.round(proud * 255), 0, 255], i * 4);
  }
  const strip = (data: Uint8Array, height: number, wrap: THREE.Wrapping) => {
    const map = new THREE.DataTexture(data, 1, height, THREE.RGBAFormat, THREE.UnsignedByteType);
    map.wrapT = wrap;
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    return map;
  };
  return { beds: strip(pixels, count, THREE.ClampToEdgeWrapping), fine: strip(lines, 512, THREE.RepeatWrapping) };
}

/**
 * How high the land's shade stands over each place, walked once from the side the light comes from: below that height
 * it is in shade. For what is too far off for the shadow map, whose edge would otherwise show as a line across the land.
 */
export function createShade({ half, count, heights }: HeightMap, toLight: THREE.Vector3) {
  const cell = (2 * half) / count;
  const level = Math.hypot(toLight.x, toLight.z);
  const values = new Float32Array(heights.length).fill(-100);
  // The light comes mostly along x: a column at a time, from its side, each place from the two nearest it that stand between it and the light.
  const way = Math.sign(toLight.x);
  const aside = toLight.z / Math.abs(toLight.x);
  const fall = ((toLight.y / level) * cell * level) / Math.abs(toLight.x);
  for (let n = 1; n < count; n++) {
    const i = way < 0 ? n : count - 1 - n;
    for (let k = 0; k < count; k++) {
      const from = Math.min(Math.max(k + aside, 0), count - 1.001);
      const f = from - Math.floor(from);
      const at = Math.floor(from) * count + i + way;
      values[k * count + i] = Math.max(heights[at] * (1 - f) + heights[at + count] * f, values[at] * (1 - f) + values[at + count] * f) - fall;
    }
  }
  const map = new THREE.DataTexture(Uint16Array.from({ length: values.length * 2 }, (_, i) => THREE.DataUtils.toHalfFloat(i & 1 ? heights[i >> 1] : values[i >> 1])), count, count, THREE.RGFormat, THREE.HalfFloatType);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const at = (x: FloatNode, z: FloatNode) => texture(map, vec2(x, z).div(2 * half).add(0.5)).level(float(0));
  return {
    texture: map,
    /** The land at a place: how high its shade stands there (x) and how high it is itself (y). */
    at,
    /** How much of the sun reaches a place past the land that stands between, 0 to 1. */
    lit: (p: Vec3Node): FloatNode => smoothstep(-4, 7, p.y.sub(at(p.x, p.z).x)),
  };
}
export type Shade = ReturnType<typeof createShade> & {
  /** How much of the sun the sky lets through at a place, 0 to 1, where that is not all of it everywhere (the ocean, under its storm). */
  open?: (p: Vec3Node) => FloatNode;
};

/** From here to there the junipers that are drawn give way to specks painted on the land, metres from the camera. */
export const PLANTED = [1050, 1400] as const;
/** From here to there the shadow map gives way to the land's own shade, metres from the camera. */
const HANDOVER = [520, 680] as const;

/** Lets a material take the sun's shadow from the shadow map near the camera and from the land's shade beyond it. */
export function shadeByLand(material: THREE.NodeMaterial, shade: Shade, facing: FloatNode = float(1)): void {
  const far = smoothstep(HANDOVER[0], HANDOVER[1], positionWorld.sub(cameraPosition).length());
  const gets = shade.open ? facing.mul(shade.open(positionWorld)) : facing;
  // three's typings have it take nothing; it is handed the shadow map's answer.
  (material as unknown as { receivedShadowNode: unknown }).receivedShadowNode = Fn(([near]: [FloatNode]) => mix(near, shade.lit(positionWorld), far).mul(gets));
}

export interface RockNoise {
  volume: THREE.Data3DTexture;
  beds: THREE.DataTexture;
  fine: THREE.DataTexture;
}

/** The land: rock in its beds where it is steep, sand and broken stone on the slopes, soil and dry grass on the plateau. */
export function createLandMaterial({ volume, beds, fine }: RockNoise, shade: Shade, toLight: THREE.Vector3): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  const p = positionWorld;
  const light = attribute("light", "vec4");
  const n = normalWorldGeometry;
  const [acrossPixel, downPixel] = [dFdx(positionView).length(), dFdy(positionView).length()];
  /** How wide a pixel is on the rock, metres: the most. */
  const pixel = max(acrossPixel, downPixel).toVar();
  // Along a wall close by, as in the slot, a pixel is long one way and short the other. Faded by its length all that is
  // fine went, and only smears were left: what is as fine every way goes by the middle of the two, beds by its height.
  const grain = acrossPixel.mul(downPixel).sqrt().toVar();
  const tall = max(dFdx(p.y).abs(), dFdy(p.y).abs()).toVar();
  const broad = volumeNoise(volume, p.mul(vec3(0.011, 0.02, 0.011))).toVar();
  const middling = volumeNoise(volume, p.mul(vec3(0.047, 0.03, 0.047)).add(7.3)).toVar();

  // The beds run level, but for a slow lift and a little waver.
  const bed = p.y.sub(bedLift(p)).add(broad.x.mul(2.2)).add(middling.y.mul(0.5)).toVar();
  /** 1 in the old rock of the inner gorge, which has no beds: it is ribbed, and veined every way but level. */
  const old = falling(98, 106, bed).mul(smoothstep(8, 14, p.y)).toVar();
  const strip = texture(beds, vec2(0.5, bed.sub(SPAN[0]).div(SPAN[1] - SPAN[0]))).toVar();
  const line = texture(fine, vec2(0.5, bed.div(FINE))).toVar();
  const painted = strip.rgb.mul(strip.rgb).toVar();

  const flat = smoothstep(0.52, 0.8, n.y.add(middling.z.mul(0.1))).toVar();
  /** The fine bedding shows here and is worn smooth there. */
  const bedded = smoothstep(-0.35, 0.4, middling.w.add(broad.y.mul(0.6))).mul(old.oneMinus()).toVar();
  const veins = volumeNoise(volume, vec3(p.x.add(p.z).mul(0.06), p.y.mul(0.018).add(p.x.mul(0.012)), p.z.sub(p.x).mul(0.06)).add(3.3)).toVar();
  const gneiss = mix(vec3(0.17, 0.13, 0.135), vec3(0.33, 0.21, 0.18), smoothstep(-0.1, 0.55, veins.x.add(veins.y.mul(0.5)))).mul(veins.z.mul(0.45).add(1));
  const rock = mix(mix(painted, painted.mul(line.r.mul(0.5).add(0.76)), falling(0.1, 1.4, tall).mul(bedded)), gneiss, old).toVar();

  // Dark streaks down the cliffs, where water has run: narrow and long, and only here and there.
  const streak = volumeNoise(volume, vec3(p.x.mul(0.16), p.y.mul(0.008), p.z.mul(0.16)).add(31.7));
  // Each is made of thinner ones, which is what is seen of it from near by.
  const thread = volumeNoise(volume, vec3(p.x.mul(0.9), p.y.mul(0.035), p.z.mul(0.9)).add(11.3)).x.mul(falling(0.25, 1.1, grain)).toVar();
  const streaks = smoothstep(0.02, 0.5, streak.x.add(broad.y.mul(0.9)).add(streak.y.mul(0.3)).add(thread.mul(0.75))).mul(flat.oneMinus()).mul(smoothstep(110, 150, bed)).mul(0.62);
  // Joints: cracks that run down through a bed or two and break the cliffs into upright blocks, each worn a shade of its own.
  const joints = Fn(([at, height, wide]: [Vec3Node, FloatNode, FloatNode]) => {
    const out = vec2(1, 0).toVar();
    If(wide.lessThan(2.2), () => {
      const course = height.div(13).floor();
      const cells = worley2Pair(vec2(at.x.add(course.mul(3.7)), at.z.sub(course.mul(5.1))).div(7.5));
      const gap = cells.y.sqrt().sub(cells.x.sqrt());
      out.assign(vec2(smoothstep(0, wide.mul(0.13).add(0.055), gap), cells.x.sqrt().sub(0.4)).sub(vec2(1, 0)).mul(falling(0.9, 2.2, wide)).add(vec2(1, 0)));
    });
    return out;
  })(p, bed.add(middling.x.mul(5)), grain).toVar();
  const jointed = flat.oneMinus().mul(old.mul(-0.5).add(1));
  const split = joints.x.oneMinus().mul(jointed).mul(smoothstep(-0.05, 0.45, broad.w.add(middling.z.mul(0.5)))).toVar();
  /** Grit: coarse, and fine close to. */
  const grit = Fn(([at, wide]: [Vec3Node, FloatNode]) => {
    const out = vec2(0, 0).toVar();
    If(wide.lessThan(2.4), () => {
      const small = noise3(at.mul(0.55));
      out.x.assign(small.mul(falling(0.7, 2.4, wide)));
      If(wide.lessThan(0.6), () => {
        out.y.assign(noise3(at.mul(2.3)).mul(falling(0.15, 0.6, wide)));
      });
    });
    return out;
  })(p, grain).toVar();
  const weathered = mix(rock.mul(broad.z.mul(0.22).add(middling.x.mul(0.16)).add(joints.y.mul(jointed).mul(-0.22)).add(grit.x.mul(0.2)).add(grit.y.mul(0.2)).add(1)).mul(split.mul(-0.26).add(1)), rgb(palette.varnish), streaks);

  /** 1 on the wide bench over the inner gorge. */
  const bench = smoothstep(126, 136, bed).mul(falling(180, 196, bed));
  // What lies on the slopes came off the cliff above: its colour, a good deal of sand, and grit.
  const above = texture(beds, vec2(0.5, bed.add(34).sub(SPAN[0]).div(SPAN[1] - SPAN[0])));
  const loose = mix(mix(above.rgb.mul(above.rgb), rgb(palette.sand), 0.5), vec3(0.34, 0.31, 0.2), bench.mul(smoothstep(-0.2, 0.5, broad.y.add(middling.x.mul(0.5)))).mul(0.5)).mul(broad.w.mul(0.25).add(grit.x.mul(0.16)).add(grit.y.mul(0.14)).add(1));
  const onTop = smoothstep(432, 446, bed).mul(smoothstep(0.86, 0.95, n.y));
  const grassy = smoothstep(-0.25, 0.45, broad.x.add(middling.w.mul(0.6)));
  const top = mix(rgb(palette.soil), rgb(palette.grass), grassy.mul(0.6)).mul(middling.x.mul(0.16).add(grit.x.mul(0.2)).add(1));
  // The scrub, painted on as specks where it is too far off to be drawn as plants.
  const speck = Fn(([at, wide, thick, apart]: [Vec3Node, FloatNode, FloatNode, FloatNode]) => {
    const out = float(0).toVar();
    If(thick.greaterThan(0.01), () => {
      const cells = worley2Pair(at.xz.div(apart));
      // No two bushes the same size, and many a place has none.
      const size = mix(float(0.03), float(0.2), thick).mul(smoothstep(-0.35, 0.5, noise3(at.div(apart).mul(0.9))).mul(1.5)).sub(0.01);
      // As a pixel grows past a bush it takes the share of it that is bush.
      const blur = clamp(wide.div(apart), 0.02, 0.6);
      out.assign(smoothstep(size.sub(blur.mul(0.5)), size.add(blur.mul(0.5)), cells.x.sqrt().mul(0.5)).oneMinus());
    });
    return out;
  });
  const thick = smoothstep(-0.15, 0.55, volumeNoise(volume, vec3(p.x, 0, p.z).mul(0.0062).add(3.7)).x.add(broad.w.mul(0.3)));
  const scrub = speck(p, pixel, flat.mul(onTop.mul(thick.mul(0.9).add(0.1)).add(bench.mul(0.25)).add(0.06)), float(9.5));
  // The sage of the bench the same, closer together, from nearer by.
  const sage = speck(p.add(5.5), pixel, flat.mul(bench.mul(0.55).add(onTop.mul(0.35)).add(0.1)).mul(smoothstep(-0.5, 0.3, broad.w.add(middling.y.mul(0.5)))), float(4.6)).mul(smoothstep(190, 330, p.sub(cameraPosition).length()));
  /** Past the reach of the plants (see plants.ts), and past the squares that have any. */
  const unplanted = max(smoothstep(PLANTED[0], PLANTED[1], p.sub(cameraPosition).length()), smoothstep(2390, 2400, max(p.x.abs(), p.z.abs())));
  const ground = mix(mix(mix(loose, top, onTop), rgb(palette.sage).mul(0.55), sage.mul(0.7)), rgb(palette.scrub), scrub.mul(unplanted).mul(0.85));
  // By the water the sand is pale, then dark where it is wet.
  const bank = falling(9, 15, p.y);
  const shore = mix(rgb(palette.sand).mul(1.12), rgb(palette.sand).mul(0.4), falling(6.2, 7.6, p.y));
  const colour = mix(mix(weathered, ground, flat), shore, bank.mul(flat)).toVar();

  // Hollows hold dust and shade; edges are worn pale.
  const proud = light.z.sub(0.5).mul(2);
  material.colorNode = colour.mul(proud.mul(0.34).add(1).clamp(0.6, 1.25));

  // Relief: the bedding as ledges, joints, and grain close to.
  const near = falling(0.12, 1.5, tall);
  const relief = strip.a.mul(0.9).add(line.g.mul(0.26).mul(near)).mul(bedded.mul(0.85).add(0.15)).mul(flat.oneMinus()).add(veins.z.mul(old).mul(2.2)).add(middling.x.mul(flat.oneMinus()).mul(0.9)).sub(split.mul(0.7)).sub(joints.y.mul(jointed).mul(0.5)).add(grit.x.mul(flat.mul(-0.36).add(0.5))).add(grit.y.mul(flat.mul(-0.06).add(0.16))).add(thread.mul(0.25).mul(flat.oneMinus())).add(streak.z.mul(0.9).mul(flat.oneMinus()).mul(falling(0.5, 3, grain)));
  material.normalNode = bumpNormalUpTo(relief.mul(falling(0.5, 1.8, grain)), falling(0.3, 1.6, grain).mul(0.55).add(0.15));

  // The light of the place: as much sky as it sees, and what comes back off the sunlit walls.
  material.aoNode = light.x.mul(0.94).add(0.06).mul(proud.mul(0.3).add(1).clamp(0.5, 1));
  material.emissiveNode = material.colorNode.mul(rgb(OFF_THE_WALLS)).mul(light.y.mul(1.25).add(0.11));
  // Relief must not catch the sun on a face turned away from it: the shadow map lets a little through there.
  shadeByLand(material, shade, smoothstep(0, 0.14, n.dot(vec3(toLight.x, toLight.y, toLight.z))));
  // Faces toward the sun throw the shadows: the ones away from it stand at the very depth they ask about, and would let light through.
  material.shadowSide = THREE.FrontSide;
  return material;
}
