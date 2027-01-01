import * as THREE from "three/webgpu";
import { Fn, If, attribute, cameraPosition, cameraViewMatrix, clamp, dFdx, dFdy, float, max, mix, normalWorldGeometry, positionView, positionWorld, sin, smoothstep, uniform, vec2, vec3, vec4 } from "three/tsl";
import { bumpNormalUpTo } from "../../atmosphere/bump";
import { noise3, volumeNoise, worley2Pair } from "../../atmosphere/noise";
import { shadeByLand, type Shade } from "../canyon/materials";
import { glowing } from "./lava";
import { LAVALIGHT, palette } from "./look";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

const falling = (low: number, high: number, x: FloatNode): FloatNode => smoothstep(low, high, x).oneMinus();
const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** The world's clock, as the lava's light on the rock flickers by it. */
export const flicker = () => {
  const clock = uniform(0);
  // Two slow beats that seldom meet, a little different from place to place.
  const light = (p: Vec3Node): FloatNode => sin(clock.mul(1.7).add(p.x.mul(0.011))).mul(0.05).add(sin(clock.mul(4.3).add(p.z.mul(0.017))).mul(0.035)).add(1);
  return { clock, light };
};
export type Flicker = ReturnType<typeof flicker>;

/** The light of the lava on a place, from the share of it baked there (its root: see glow in tools/worldgen/volcano/shape.mjs). */
export const lavalight = (baked: FloatNode): Vec3Node => rgb(LAVALIGHT).mul(baked.pow(2.9).mul(0.85));

/**
 * The volcano's rock: black flows and grey ash by turns, burnt red toward the top, in beds where it is cut through,
 * with moss low down; wet by the sea, and cracked and glowing from inside where lava lies against it.
 */
export function createRock(volume: THREE.Data3DTexture, shade: Shade, toLight: THREE.Vector3, beat: Flicker): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  const p = positionWorld;
  const n = normalWorldGeometry;
  const light = attribute("light", "vec4");
  const [acrossPixel, downPixel] = [dFdx(positionView).length(), dFdy(positionView).length()];
  // As the canyon's rock: what is as fine every way fades by the middle of a pixel's two sides, beds by its height.
  const grain = acrossPixel.mul(downPixel).sqrt().toVar();
  const tall = max(dFdx(p.y).abs(), dFdy(p.y).abs()).toVar();
  const broad = volumeNoise(volume, p.mul(vec3(0.0085, 0.012, 0.0085))).toVar();
  const middling = volumeNoise(volume, p.mul(vec3(0.041, 0.036, 0.041)).add(7.3)).toVar();
  const flat = smoothstep(0.55, 0.84, n.y.add(middling.z.mul(0.09))).toVar();
  const steep = flat.oneMinus().toVar();
  const proud = light.z.sub(0.5).mul(2).toVar();

  // Beds: each flow a hard grey band over the cinders it ran across.
  const bed = p.y.add(broad.x.mul(7)).add(middling.y.mul(1.3)).toVar();
  const turn = bed.div(8.5).fract().toVar();
  const cinders = smoothstep(0.12, 0.2, turn).oneMinus().add(smoothstep(0.9, 0.98, turn)).mul(falling(1.2, 4, tall)).toVar();
  const which = sin(bed.div(8.5).floor().mul(12.9898)).mul(43758.5453).fract();
  const lines = sin(bed.mul(4.1).add(middling.x.mul(3))).mul(falling(0.15, 0.8, tall));

  // Cracks: upright joints down the steep rock, like the sides of columns, and a net of them over the level.
  const cracks = Fn(([at, wide, upright]: [Vec3Node, FloatNode, FloatNode]) => {
    const out = vec2(0, 0).toVar();
    If(wide.lessThan(1.5), () => {
      const course = bed.div(8.5).floor();
      const spot = mix(at.xz, vec2(at.x.add(course.mul(3.7)), at.z.sub(course.mul(5.1))), upright);
      const cells = worley2Pair(spot.div(mix(float(4.3), float(2.5), upright)).add(middling.xy.mul(0.7)));
      const gap = cells.y.sqrt().sub(cells.x.sqrt());
      out.assign(vec2(smoothstep(0.01, wide.mul(0.24).add(0.09), gap).oneMinus(), cells.x.sqrt().sub(0.4)).mul(falling(0.5, 1.5, wide)));
    });
    return out;
  })(p, grain, steep)
    // Not everywhere: here a wall has split into columns, there it is whole, and the level ground is mostly rubble.
    .mul(smoothstep(-0.1, 0.35, broad.w.add(middling.y.mul(0.5))).mul(steep.mul(0.75).add(0.25)))
    .toVar();
  const grit = Fn(([at, wide]: [Vec3Node, FloatNode]) => {
    const out = vec2(0, 0).toVar();
    If(wide.lessThan(2.4), () => {
      out.x.assign(noise3(at.mul(0.5)).mul(falling(0.7, 2.4, wide)));
      If(wide.lessThan(0.6), () => {
        out.y.assign(noise3(at.mul(2.1)).mul(falling(0.15, 0.6, wide)));
      });
    });
    return out;
  })(p, grain).toVar();

  /** Rubble, in lumps of some metres, and where it lies thick: elsewhere ash has filled it smooth. */
  const rubble = volumeNoise(volume, p.mul(0.19).add(21.7)).toVar();
  const rough = smoothstep(-0.3, 0.35, middling.z.add(broad.y.mul(0.7))).mul(0.85).add(0.15).toVar();

  // Flows of different ages lie over one another: what stands a little proud is the newer and darker.
  const newer = smoothstep(-0.2, 0.3, broad.y.add(middling.x.mul(0.4)).add(proud.mul(0.5)));
  const body = mix(rgb(palette.worn), rgb(palette.basalt), newer);
  const high = smoothstep(280, 470, p.y.add(broad.z.mul(90))).toVar();
  const burnt = mix(rgb(palette.cinder), rgb(palette.ochre), smoothstep(0.1, 0.5, middling.w.add(which.sub(0.5))));
  const walls = mix(mix(body, rgb(palette.worn).mul(1.25), which.mul(0.5)), burnt, cinders.mul(which.mul(0.5).add(0.3)).mul(high.mul(0.5).add(0.5))).mul(lines.mul(0.1).add(1));
  // On the slopes ash lies in the hollows, and red cinders round the top.
  const ashy = smoothstep(-0.15, 0.4, broad.w.sub(proud.mul(0.9)).add(middling.y.mul(0.5)));
  const slopes = mix(mix(body, rgb(palette.ash), ashy.mul(0.75)), burnt.mul(0.9), high.mul(smoothstep(-0.3, 0.35, broad.x.add(middling.z.mul(0.5)))).mul(0.75));
  const fumes = smoothstep(0.28, 0.5, middling.y.add(broad.z.mul(0.5))).mul(smoothstep(500, 540, p.y));
  // Moss where it is low, level and nothing has run over it lately.
  const green = smoothstep(0.0, 0.34, broad.z.add(middling.w.mul(0.35)).sub(newer.mul(0.25)).add(grit.x.mul(0.3))).mul(falling(120, 260, p.y)).mul(smoothstep(8, 20, p.y)).mul(flat).mul(falling(0.12, 0.4, light.y));
  const dry = mix(mix(mix(walls, slopes, flat), rgb(palette.sulphur), fumes.mul(0.7)), rgb(palette.moss), green.mul(0.85));
  // The sea keeps its foot dark, with a pale line of salt over that.
  const splash = p.y.add(middling.x.mul(2.5));
  const wet = falling(2.5, 7, splash);
  const salt = smoothstep(5, 7, splash).mul(falling(7.5, 11, splash)).mul(smoothstep(-0.1, 0.4, middling.w)).mul(0.3);
  const tinted = mix(dry.mul(mix(float(1), float(0.38), wet)), rgb(palette.ash).mul(1.5), salt);
  const colour = tinted
    .mul(broad.z.mul(0.3).add(middling.x.mul(0.25)).add(rubble.x.mul(0.35)).add(grit.x.mul(rough).mul(0.45)).add(grit.y.mul(0.4)).add(cracks.y.mul(-0.16)).add(1).max(0.3))
    .mul(cracks.x.mul(-0.6).add(1))
    .mul(proud.mul(0.45).add(1).clamp(0.5, 1.4))
    .toVar();
  material.colorNode = colour;

  const relief = cinders.mul(steep).mul(-0.9).add(lines.mul(steep).mul(0.07)).sub(cracks.x.mul(0.55)).sub(cracks.y.mul(0.2)).add(grit.x.mul(rough).mul(0.8)).add(grit.y.mul(0.2)).add(rubble.x.mul(rough).mul(1.5)).add(rubble.y.abs().mul(-1.1).mul(steep)).add(middling.x.mul(1.1));
  const bent = bumpNormalUpTo(relief.mul(falling(0.6, 2, grain)), falling(0.3, 1.8, grain).mul(0.6).add(0.15)).toVar();
  material.normalNode = bent;
  material.aoNode = light.x.mul(0.94).add(0.06).mul(proud.mul(0.35).add(1).clamp(0.45, 1));

  // The lava's light comes from below and beside: what the relief turns down takes more of it than what it turns up,
  // and hollows take least.
  const upward = bent.dot(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz);
  const shine = lavalight(light.y).mul(beat.light(p)).mul(upward.mul(-0.95).add(0.85).clamp(0.1, 1.7)).mul(proud.mul(0.8).add(1).clamp(0.25, 1.5)).mul(cracks.x.mul(-0.5).add(1));
  // Against it the rock itself is hot, and shows it in its cracks.
  const near = smoothstep(0.62, 0.95, light.y.add(middling.w.mul(0.16)));
  const seams = glowing(cracks.x.mul(near).mul(0.75)).mul(beat.light(p));
  material.emissiveNode = colour.add(0.012).mul(shine).add(seams);
  shadeByLand(material, shade, smoothstep(0, 0.14, n.dot(vec3(toLight.x, toLight.y, toLight.z))));
  material.shadowSide = THREE.FrontSide;
  return material;
}

/** The colour of a basalt column at a place: its own shade of grey, worn on its edges, wet at its foot. */
export const columnColour = (own: FloatNode, p: Vec3Node, grit: FloatNode): Vec3Node =>
  mix(rgb(palette.basalt), rgb(palette.worn), clamp(own.mul(0.75).add(grit.mul(0.25)), 0, 1)).mul(mix(float(0.4), float(1.15), smoothstep(1.5, 8, p.y)));
