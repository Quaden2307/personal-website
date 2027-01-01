import * as THREE from "three/webgpu";
import { attribute, dFdx, dFdy, exp, float, max, mix, normalWorldGeometry, positionView, positionWorld, sin, smoothstep, vec2, vec3 } from "three/tsl";
import { bumpNormalUpTo } from "../../atmosphere/bump";
import { noise3, volumeNoise, worley2Pair } from "../../atmosphere/noise";
import { shadeByLand, type Shade } from "../canyon/materials";
import { boulder, crown, merge, type Kind } from "../canyon/plants";
import { palette } from "./look";

type FloatNode = THREE.Node<"float">;

const falling = (low: number, high: number, x: FloatNode): FloatNode => smoothstep(low, high, x).oneMinus();
const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** The islands: dark beds of lava rock with redder ones between, split into blocks, white where birds sit and orange with lichen; wet and weedy at the sea's edge; grass over the top. */
export function createRock(volume: THREE.Data3DTexture, shade: Shade, toLight: THREE.Vector3): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  material.name = "islands";
  const p = positionWorld;
  const n = normalWorldGeometry;
  const light = attribute<"vec4">("light", "vec4");
  const [acrossPixel, downPixel] = [dFdx(positionView).length(), dFdy(positionView).length()];
  // As the canyon's rock: what is as fine every way fades by the middle of a pixel's two sides, beds by its height.
  const grain = acrossPixel.mul(downPixel).sqrt().toVar();
  const tall = max(dFdx(p.y).abs(), dFdy(p.y).abs()).toVar();
  const broad = volumeNoise(volume, p.mul(vec3(0.0095, 0.013, 0.0095))).toVar();
  const middling = volumeNoise(volume, p.mul(vec3(0.045, 0.04, 0.045)).add(7.3)).toVar();
  const flat = smoothstep(0.55, 0.8, n.y.add(middling.z.mul(0.16))).toVar();
  const steep = flat.oneMinus().toVar();
  const proud = light.z.sub(0.5).mul(2).toVar();

  // The beds dip a little to the east, as the land was baked (bedded in tools/worldgen/ocean/shape.mjs): hard ones, and soft ones worn back between.
  const level = p.y.add(p.x.mul(0.05)).add(broad.x.mul(5)).add(middling.y.mul(1.1)).toVar();
  const bed = level.add(sin(level.mul(0.097)).mul(4.2)).toVar();
  const turn = bed.div(15).fract().toVar();
  const which = sin(bed.div(15).floor().mul(12.9898)).mul(43758.5453).fract().toVar();
  const soft = smoothstep(0.2, 0.3, turn).oneMinus().add(smoothstep(0.92, 0.99, turn)).clamp(0, 1).mul(falling(2, 7, tall)).toVar();
  const lines = sin(bed.mul(2.7).add(middling.x.mul(3))).mul(0.6).add(sin(bed.mul(6.1).add(middling.y.mul(4))).mul(0.4)).mul(falling(0.2, 0.9, tall)).toVar();

  // Joints: upright cracks that break each bed into blocks.
  const course = bed.div(15).floor();
  const cells = worley2Pair(vec2(p.x.add(course.mul(3.7)), p.z.sub(course.mul(5.1))).div(5.2).add(middling.xy.mul(0.6))).toVar();
  const gap = cells.y.sqrt().sub(cells.x.sqrt());
  const joints = smoothstep(0.01, grain.mul(0.2).add(0.1), gap).oneMinus().mul(falling(0.7, 2.2, grain)).mul(steep).mul(smoothstep(-0.25, 0.3, broad.w.add(middling.y.mul(0.5)))).toVar();
  const facet = cells.x.sqrt().sub(0.4).mul(falling(0.9, 2.6, grain)).mul(steep).toVar();
  const grit = noise3(p.mul(0.55)).mul(falling(0.7, 2.4, grain)).toVar();
  const fine = noise3(p.mul(2.2)).mul(falling(0.15, 0.6, grain)).toVar();

  const body = mix(rgb(palette.dark), rgb(palette.grey), smoothstep(-0.25, 0.5, broad.y.add(which.sub(0.5)).add(middling.x.mul(0.35))));
  const beds = mix(body, rgb(palette.brown), soft.mul(0.75)).mul(lines.mul(0.13).add(1));
  // Streaked white under the ledges where sea birds stand, and lichen on what the spray does not reach.
  const drip = volumeNoise(volume, vec3(p.x.mul(0.2), p.y.mul(0.016), p.z.mul(0.2)).add(31.7)).x;
  const roost = smoothstep(0.1, 0.5, drip.add(broad.z.mul(0.7))).mul(smoothstep(14, 34, p.y)).mul(smoothstep(0.25, 0.9, turn)).mul(steep).mul(0.6).toVar();
  const lichen = smoothstep(0.16, 0.5, middling.w.add(broad.w.mul(0.5)).add(grit.mul(0.3))).mul(smoothstep(5, 12, p.y)).mul(falling(40, 90, p.y)).mul(0.5);
  const walls = mix(mix(beds, rgb(palette.lichen), lichen), rgb(palette.lime), roost);

  // The top: grass, thin and dry on the brinks and in the wind's way, heather in the wet hollows; none where little sky is seen, as in the cave.
  const tufts = noise3(p.mul(vec3(0.5, 0.16, 0.5))).mul(falling(0.5, 2.2, grain));
  const blades = noise3(p.mul(vec3(2.6, 0.7, 2.6))).mul(falling(0.12, 0.6, grain));
  const lush = smoothstep(-0.3, 0.35, broad.x.add(middling.y.mul(0.5)).sub(proud.mul(0.6)));
  const green = mix(mix(rgb(palette.dry), rgb(palette.grass), lush), rgb(palette.heath), smoothstep(0.18, 0.5, middling.x.add(broad.y.mul(0.8))).mul(0.6)).mul(tufts.mul(0.35).add(blades.mul(0.35)).add(1));
  const grown = flat.mul(smoothstep(7, 15, p.y.add(middling.x.mul(5)))).mul(smoothstep(-0.3, 0.15, broad.w.add(middling.z.mul(0.5)).add(n.y.sub(0.72).mul(2.4)))).mul(smoothstep(0.3, 0.6, light.x)).toVar();
  const dry = mix(mix(walls, rgb(palette.grey).mul(0.9), flat.mul(0.5)), green, grown);

  // By the sea: black and wet, then a band of weed, then pale with barnacles and salt.
  const splash = p.y.add(middling.x.mul(2)).add(grit.mul(0.8)).toVar();
  const weed = smoothstep(-0.3, 1.2, splash).mul(falling(2.6, 4.2, splash));
  const wet = falling(4.5, 9.5, splash);
  const salt = smoothstep(7.5, 9.5, splash).mul(falling(10, 14, splash)).mul(steep).mul(0.25);
  const colour = mix(mix(dry.mul(mix(float(1), float(0.36), wet)), vec3(0.05, 0.05, 0.014), weed.mul(0.7)), rgb(palette.lime).mul(0.8), salt)
    .mul(broad.z.mul(0.25).add(middling.x.mul(0.22)).add(grit.mul(0.3)).add(fine.mul(0.28)).add(facet.mul(-0.24)).add(1).max(0.3))
    .mul(joints.mul(-0.55).add(1))
    .mul(proud.mul(0.42).add(1).clamp(0.5, 1.35))
    .toVar();
  material.colorNode = colour;

  const relief = soft.mul(steep).mul(-1.1).add(lines.mul(steep).mul(0.16)).sub(joints.mul(0.8)).sub(facet.mul(0.5)).add(grit.mul(0.55)).add(fine.mul(0.16)).add(middling.x.mul(1)).add(grown.mul(tufts.mul(0.35).add(blades.mul(0.12))));
  material.normalNode = bumpNormalUpTo(relief.mul(falling(0.7, 2.4, grain)), falling(0.3, 1.9, grain).mul(0.6).add(0.15));
  // Even deep in the cave there is the daylight that comes in over the water.
  material.aoNode = light.x.mul(0.86).add(0.14).mul(proud.mul(0.35).add(1).clamp(0.45, 1));
  // What the sea throws back up at it, and what comes off lit rock across the water.
  const thrown = colour.mul(vec3(0.16, 0.2, 0.2)).mul(light.y.mul(0.7).add(0.1)).mul(light.x.mul(0.8).add(0.2)).add(colour.mul(vec3(0.2, 0.32, 0.33)).mul(light.x.mul(2.5).oneMinus().max(0)).mul(smoothstep(-8, 75, p.y).oneMinus().mul(0.9).add(0.15)));
  // What comes down where the cave's roof has fallen in, on the walls round the foot of it.
  const foot = p.sub(vec3(-948, 26, 130)).mul(vec3(1, 0.55, 1)).length();
  material.emissiveNode = thrown.add(colour.mul(vec3(0.62, 0.74, 0.8)).mul(exp(foot.div(-32))).mul(light.x.mul(1.6).oneMinus().max(0)).mul(3.4));
  shadeByLand(material, shade, smoothstep(0, 0.14, n.dot(vec3(toLight.x, toLight.y, toLight.z))));
  material.shadowSide = THREE.FrontSide;
  return material;
}

/** A thorn bent over by the wind out of the west. */
function thorn(): THREE.BufferGeometry {
  const top = crown([[0.55, 1.05, 0, 0.5], [0.95, 1.2, 0.2, 0.42], [0.25, 0.85, -0.25, 0.4], [1.25, 1.12, -0.12, 0.3]], 1, false, 0.55);
  const stem = new THREE.CylinderGeometry(0.05, 0.12, 1.15, 5, 1).deleteAttribute("uv").translate(0, 0.5, 0).rotateZ(-0.5);
  return merge([top.toNonIndexed(), stem.toNonIndexed()]);
}

/** What stands and lies on the islands, in the places the scenery keeps for junipers, sage and boulders (THINGS in ../canyon/data.ts). */
export const KINDS: readonly Kind[] = [
  { thing: "juniper", from: 0, to: 900, shape: thorn, low: [0.025, 0.03, 0.014], high: [0.1, 0.125, 0.04], casts: true },
  { thing: "sage", from: 0, to: 420, shape: () => crown([[0, 0.25, 0, 0.5], [0.4, 0.2, 0.2, 0.36], [-0.3, 0.2, 0.3, 0.38]], 0, false, 0.6), low: [0.055, 0.075, 0.018], high: [0.26, 0.24, 0.07], casts: false },
  { thing: "boulder", from: 0, to: 700, shape: boulder, low: [0.05, 0.048, 0.046], high: [0.22, 0.2, 0.18], casts: true },
];
