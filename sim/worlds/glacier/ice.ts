import * as THREE from "three/webgpu";
import { attribute, cameraPosition, dFdx, dFdy, dot, float, fract, max, mix, normalWorldGeometry, positionView, positionWorld, reflect, sin, smoothstep, vec2, vec3 } from "three/tsl";
import { bumpNormalUpTo } from "../../atmosphere/bump";
import { noise3, volumeNoise, worley2Pair } from "../../atmosphere/noise";
import { shadeByLand, type Shade } from "../canyon/materials";
import { boulder, type Kind } from "../canyon/plants";
import type { Aurora } from "./aurora";
import { palette } from "./look";

type FloatNode = THREE.Node<"float">;

const falling = (low: number, high: number, x: FloatNode): FloatNode => smoothstep(low, high, x).oneMinus();
const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** The land: black rock with snow on every ledge, and the river of ice, white on top, blue in its clefts and lit through where it is thin. */
export function createIce(volume: THREE.Data3DTexture, shade: Shade, toLight: THREE.Vector3, aurora: Aurora): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  material.name = "glacier";
  const p = positionWorld;
  const n = normalWorldGeometry;
  const light = attribute<"vec4">("light", "vec4");
  const [acrossPixel, downPixel] = [dFdx(positionView).length(), dFdy(positionView).length()];
  const grain = acrossPixel.mul(downPixel).sqrt().toVar();
  const tall = max(dFdx(p.y).abs(), dFdy(p.y).abs()).toVar();
  const broad = volumeNoise(volume, p.mul(vec3(0.0085, 0.012, 0.0085))).toVar();
  const middling = volumeNoise(volume, p.mul(vec3(0.045, 0.04, 0.045)).add(7.3)).toVar();
  const grit = noise3(p.mul(0.55)).mul(falling(0.7, 2.4, grain)).toVar();
  const fine = noise3(p.mul(2.3)).mul(falling(0.15, 0.6, grain)).toVar();
  const proud = light.z.sub(0.5).mul(2).toVar();

  // What the bake says of the place (glow in tools/worldgen/glacier/shape.mjs): rock, dirt on the ice, or ice and how much light comes through it.
  const ice = smoothstep(0.2, 0.3, light.y).toVar();
  const through = light.y.sub(0.3).div(0.7).clamp(0, 1).toVar();
  const dirt = smoothstep(0.04, 0.12, light.y).mul(ice.oneMinus()).toVar();

  // Rock: beds tipped up as they were baked, split by joints.
  const bed = p.y.add(p.x.mul(0.32)).add(broad.x.mul(6)).add(middling.y.mul(1.3)).toVar();
  const which = sin(bed.div(19).floor().mul(12.9898)).mul(43758.5453).fract();
  // Layers in the beds, no two as thick and none running far: noise drawn out along them. Even ones looked like cloth from near by.
  const layers = volumeNoise(volume, vec3(p.x.mul(0.05), bed.mul(0.23), p.z.mul(0.05)).add(13.9)).toVar();
  const lines = layers.x.add(layers.y.mul(smoothstep(-0.1, 0.5, middling.w)).mul(0.6)).mul(falling(0.5, 2.2, tall)).toVar();
  // Long across the slope and short down it, as rock that has split along its beds.
  const cells = worley2Pair(vec2(p.x.add(p.z.mul(0.7)).div(15), bed.div(5.5)).add(middling.xy.mul(0.5))).toVar();
  const gap = cells.y.sqrt().sub(cells.x.sqrt());
  const joints = smoothstep(0.01, grain.mul(0.2).add(0.1), gap).oneMinus().mul(falling(0.7, 2.4, grain)).toVar();
  const facet = cells.x.sqrt().sub(0.4).mul(falling(0.9, 2.8, grain)).toVar();
  const stone = mix(rgb(palette.black), rgb(palette.grey), smoothstep(-0.3, 0.6, which.sub(0.5).add(broad.y).add(middling.x.mul(0.3))))
    .mul(lines.mul(0.22).add(grit.mul(0.4)).add(fine.mul(0.35)).sub(facet.mul(0.35)).add(1).max(0.3))
    .mul(joints.mul(-0.22).add(1));

  // Snow: on all that is level, on ledges narrower than the drawing has, and blown thin along the crests.
  // The beds hold it where it is steep; where the ground eases its edge is only ragged.
  const ledges = lines.mul(0.07).mul(falling(0.5, 0.66, n.y)).add(middling.z.mul(0.15)).add(grit.mul(0.11)).add(fine.mul(0.05)).add(broad.w.mul(0.1)).toVar();
  const lying = smoothstep(0.6, 0.74, n.y.add(ledges).sub(proud.max(0).mul(0.08)).add(light.x.mul(0.06))).toVar();
  /** Snow that has slid into the gullies lies steeper there. */
  const gully = smoothstep(0.42, 0.6, n.y.add(ledges)).mul(smoothstep(-0.28, 0.02, proud).oneMinus()).toVar();

  // Ice where it stands steep: year on year of snow pressed into bands, fluted by melting, clearer the deeper down.
  const year = p.y.add(p.x.mul(0.07)).add(broad.x.mul(14)).add(middling.x.mul(3.2)).toVar();
  const bands = sin(year.mul(0.31)).mul(0.45).add(sin(year.mul(0.87).add(1.3)).mul(0.3)).add(smoothstep(0.55, 1, sin(year.mul(2.1).add(broad.y.mul(8)))).mul(0.4).mul(falling(0.3, 1.2, tall))).mul(smoothstep(-0.3, 0.3, broad.w.add(middling.z.mul(0.5)))).mul(falling(1.2, 4, tall)).toVar();
  const flutes = volumeNoise(volume, vec3(p.x.mul(0.19), p.y.mul(0.018), p.z.mul(0.19)).add(21.7)).toVar();
  const clear = smoothstep(-0.35, 0.55, broad.z.mul(0.7).add(flutes.x.mul(0.6)).sub(bands.mul(0.2)).sub(light.x.mul(0.45)).add(0.2)).toVar();
  const wall = mix(mix(rgb(palette.pale), rgb(palette.blue), clear), rgb(palette.deep), smoothstep(0.05, 0.35, light.x).oneMinus().mul(through.oneMinus()).mul(0.6))
    .mul(bands.mul(0.16).add(flutes.y.mul(0.22)).add(grit.mul(0.16)).add(fine.mul(0.12)).add(1))
    .toVar();
  const cracks = smoothstep(0.0, grain.mul(0.16).add(0.05), gap).oneMinus().mul(falling(0.6, 2, grain)).mul(smoothstep(-0.1, 0.4, broad.w.add(flutes.z.mul(0.5)))).toVar();
  const frozen = mix(wall, rgb(palette.snow), cracks.mul(0.35));

  // Wind has carved the snow into low ridges that run with it, out of the west; in the cave there is none, only ice polished by water.
  const carved = volumeNoise(volume, vec3(p.x.mul(0.05), p.y.mul(0.05), p.z.mul(0.24)).add(3.7)).toVar();
  const ripple = volumeNoise(volume, vec3(p.x.mul(0.17), 1.3, p.z.mul(0.62))).x.mul(falling(0.35, 1.5, grain)).toVar();
  const packed = smoothstep(0.15, 0.6, carved.x.add(broad.y.mul(0.5))).mul(ice).mul(0.35);
  const snow = mix(rgb(palette.snow), rgb(palette.pale), packed).mul(carved.y.mul(0.1).add(ripple.mul(0.08)).add(middling.x.mul(0.07)).add(1)).toVar();
  const sheltered = smoothstep(0.1, 0.3, light.x);
  const white = max(lying, gully.mul(ice.oneMinus())).mul(mix(float(1), sheltered, ice)).toVar();
  const gravel = rgb(palette.dirt).mul(grit.mul(0.7).add(fine.mul(0.6)).add(facet.mul(-0.5)).add(0.9).max(0.2));
  const strewn = dirt.mul(smoothstep(-0.25, 0.25, middling.w.add(grit.mul(0.6)).add(0.1))).mul(0.85);
  const colour = mix(mix(mix(stone, frozen, ice), snow, white), gravel, strewn).mul(proud.mul(0.3).add(1).clamp(0.55, 1.25)).toVar();
  material.colorNode = colour;

  const rough = lines.mul(0.5).sub(joints.mul(0.9)).sub(facet.mul(0.7)).add(grit.mul(0.6)).add(fine.mul(0.18)).add(middling.x.mul(1.2));
  const smoothIce = flutes.y.mul(1.5).add(bands.mul(0.24)).add(grit.mul(0.3)).sub(cracks.mul(0.3)).add(middling.x.mul(0.9));
  const drifts = carved.x.mul(1.1).add(ripple.mul(0.34)).add(fine.mul(0.05));
  const relief = mix(mix(rough, smoothIce, ice), drifts, white);
  material.normalNode = bumpNormalUpTo(relief.mul(falling(0.7, 2.6, grain)), falling(0.3, 1.9, grain).mul(0.5).add(0.15));
  material.aoNode = light.x.mul(0.85).add(0.15).mul(proud.mul(0.35).add(1).clamp(0.45, 1));

  // The aurora on what faces up; the light inside the ice, most where little sky is seen; and on the snow near by, single crystals that catch the moon.
  const up = n.y.mul(0.5).add(0.5).mul(light.x);
  const inside = rgb(palette.through).mul(through.mul(through).max(0.13)).mul(ice).mul(white.mul(-0.8).add(1)).mul(mix(float(1), float(0.34), smoothstep(0, 0.7, light.x))).mul(bands.mul(0.22).add(flutes.x.mul(0.5)).add(middling.y.mul(0.3)).sub(facet.mul(1.1).mul(falling(0.05, 0.5, light.x))).add(cracks.mul(0.5)).add(1).max(0.2));
  const speck = p.mul(9).floor();
  const glint = smoothstep(0.985, 1, fract(sin(dot(speck, vec3(12.99, 78.23, 37.72))).mul(43758.5453)).mul(smoothstep(-0.3, 0.9, dot(reflect(p.sub(cameraPosition).normalize(), n), vec3(toLight.x, toLight.y, toLight.z))).mul(0.06).add(0.95)));
  material.emissiveNode = colour.mul(aurora.shine(p)).mul(up).mul(mix(float(0.42), float(0.17), max(white, ice))).add(inside)
    // Starlight and the glow of all the snow about, so that rock in shadow is still seen against the night before it is flown into.
    .add(colour.mul(vec3(0.17, 0.25, 0.4)).mul(ice.oneMinus()).mul(white.oneMinus()).mul(light.x.mul(0.5).add(0.5)).mul(lines.mul(0.3).add(grit.mul(0.5)).add(1)))
    .add(vec3(0.5, 0.65, 0.85).mul(glint).mul(white).mul(light.x).mul(falling(0.03, 0.09, grain)));
  shadeByLand(material, shade, smoothstep(0, 0.14, n.dot(vec3(toLight.x, toLight.y, toLight.z))));
  material.shadowSide = THREE.FrontSide;
  return material;
}

/** What lies on the ice, in the places the scenery keeps for junipers and boulders (THINGS in ../canyon/data.ts): blocks of ice broken off it, and rocks. */
export const KINDS: readonly Kind[] = [
  { thing: "juniper", from: 0, to: 800, shape: boulder, low: [0.14, 0.38, 0.56], high: [0.5, 0.7, 0.85], snow: palette.snow, glow: [0.012, 0.1, 0.17], casts: true },
  { thing: "boulder", from: 0, to: 800, shape: boulder, low: [0.03, 0.033, 0.04], high: [0.17, 0.18, 0.2], snow: palette.snow, casts: true },
];
