import * as THREE from "three/webgpu";
import {
  Fn,
  attribute,
  cameraPosition,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  hash,
  max,
  mix,
  mx_noise_float,
  mx_worley_noise_float,
  mx_worley_noise_vec2,
  normalView,
  normalWorld,
  normalize,
  positionView,
  positionWorld,
  pow,
  smoothstep,
  uniform,
  vec3,
} from "three/tsl";
import { palette } from "./look";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/**
 * Bends the shading normal by a height field given in metres (Mikkelsen's
 * surface-gradient bump mapping, from screen-space derivatives), so procedural
 * detail catches the light without any extra geometry.
 */
const bumpNormal = Fn(([height]: [FloatNode]) => {
  const sigmaX = dFdx(positionView);
  const sigmaY = dFdy(positionView);
  const r1 = cross(sigmaY, normalView);
  const r2 = cross(normalView, sigmaX);
  const det = dot(sigmaX, r1);
  const gradient = det.sign().mul(dFdx(height).mul(r1).add(dFdy(height).mul(r2)));
  return normalize(det.abs().mul(normalView).sub(gradient));
});

/** Metres of surface covered by one pixel: used to fade out detail too fine to draw. */
const pixelFootprint = () => max(dFdx(positionView).length(), dFdy(positionView).length());

/** Baked vertex data. See tools/worldgen/lib/shape.mjs for what each channel holds. */
const baked = attribute("color", "vec4");

/**
 * Sandstone: pale, warm quartz sandstone in beds, with dark water stains down
 * the walls, rusty patches, and moss wherever plants grow close by.
 */
export function createRockMaterial(): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.93, metalness: 0 });
  const p = positionWorld;
  const occlusion = baked.r;
  const sky = baked.g;
  const cover = baked.b;
  const tint = attribute("tint", "float");
  const footprint = pixelFootprint();

  // Bedding: beds of uneven thickness, each a slightly different tone, with a dark
  // line along the bedding planes. The planes undulate, and the lines come and go
  // along the wall, as they do where a bed is welded to the next.
  const bedY = p.y.add(mx_noise_float(p.mul(0.021)).mul(2.6));
  const bedA = bedY.div(4.3);
  const bedB = bedY.div(11.7).add(0.31);
  const bedTone = hash(floor(bedA).add(2000)).mul(0.14).add(hash(floor(bedB).add(5000)).mul(0.16)).add(0.86);
  const toPlaneA = fract(bedA).sub(0.5).abs().oneMinus().sub(0.5).mul(4.3); // metres to the nearest plane
  const toPlaneB = fract(bedB).sub(0.5).abs().oneMinus().sub(0.5).mul(11.7);
  const broken = smoothstep(-0.25, 0.35, mx_noise_float(vec3(p.x.mul(0.07), p.y.mul(0.3), p.z.mul(0.07))));
  const sharp = float(1).sub(smoothstep(0.2, 0.9, footprint));
  const bedLine = max(float(1).sub(smoothstep(0.04, 0.3, toPlaneA)).mul(broken).mul(0.55), float(1).sub(smoothstep(0.06, 0.5, toPlaneB))).mul(sharp);
  // Thinner laminations inside the beds.
  const lamina = mx_noise_float(vec3(p.x.mul(0.05), bedY.mul(2.4), p.z.mul(0.05))).mul(float(1).sub(smoothstep(0.1, 0.5, footprint)));

  const blotch = mx_noise_float(p.mul(0.033)).mul(0.5).add(0.5);
  const grain = mx_noise_float(p.mul(1.9)).mul(float(1).sub(smoothstep(0.15, 0.6, footprint)));
  let color: Vec3Node = mix(rgb(palette.rockDark), rgb(palette.rockLight), clamp(blotch.add(tint.sub(0.5).mul(0.5)), 0, 1));
  color = color.mul(bedTone).mul(lamina.mul(0.07).add(1)).mul(grain.mul(0.06).add(1));

  // Rust-coloured patches where iron has leached out.
  const iron = smoothstep(0.15, 0.7, mx_noise_float(p.mul(vec3(0.045, 0.02, 0.045)).add(7.3)));
  color = mix(color, rgb(palette.rockIron), iron.mul(0.3));

  // Water stains: dark streaks that run down steep faces from the ledges above.
  const steep = float(1).sub(smoothstep(0.25, 0.7, normalWorld.y.abs()));
  const streak = smoothstep(0.05, 0.6, mx_noise_float(vec3(p.x.mul(0.42), p.y.mul(0.03), p.z.mul(0.42))));
  const stain = streak.mul(steep).mul(0.55).add(bedLine.mul(0.45));
  color = mix(color, rgb(palette.rockStain), clamp(stain, 0, 0.8));

  // Moss and leaf litter near plants and on shaded upward-facing rock.
  const upward = smoothstep(0.35, 0.8, normalWorld.y);
  const moss = clamp(cover.mul(0.85).add(upward.mul(float(1).sub(occlusion)).mul(0.8)), 0, 1);
  color = mix(color, rgb(palette.rockMoss), moss.mul(0.85));

  // Dirt gathers in crevices.
  material.colorNode = color.mul(mix(float(0.62), float(1), occlusion));
  material.aoNode = mix(float(0.35), float(1), occlusion).mul(mix(float(0.5), float(1), sky));
  material.roughnessNode = float(0.93);

  // Relief: the bedding planes are grooves, the laminations fine ribs, plus grain.
  const relief = bedLine.mul(-0.2).add(lamina.mul(0.05)).add(grain.mul(0.03)).add(mx_noise_float(p.mul(0.45)).mul(0.12).mul(float(1).sub(smoothstep(0.5, 2, footprint))));
  material.normalNode = bumpNormal(relief);
  return material;
}

/** Width of the cells that stand for single crowns where the forest is drawn by shading alone, metres. */
const CROWN_CELL = 8.5;

/**
 * Forest canopy. Used three ways: on the baked crowns of the trees that grow on the
 * pillars, on the detailed ground near the viewpoint, and (with `ground`) on the plain
 * ground mesh everywhere else, where there is no tree geometry and the crowns are drawn
 * by shading alone.
 */
export function createCanopyMaterial(sunDirection: THREE.Vector3, sunColor: THREE.Color, options: { ground?: boolean } = {}): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.82, metalness: 0 });
  const p = positionWorld;
  const sky = baked.g;
  const footprint = pixelFootprint();
  const sun = uniform(sunDirection);
  const sunTint = uniform(sunColor);

  let occlusion: FloatNode = baked.r;
  let hue: FloatNode = baked.b;
  let height: FloatNode = float(0);

  if (options.ground) {
    // One crown per cell of a jittered grid: a dome, with a dark gap where it meets its
    // neighbours. The grid is bent by noise so that no rows show.
    const bend = vec3(mx_noise_float(p.mul(0.085)), 0, mx_noise_float(p.mul(0.085).add(31.7))).mul(3.4);
    const cells = mx_worley_noise_vec2(p.add(bend).xz.div(CROWN_CELL), 1);
    const dome = clamp(float(1).sub(cells.x.mul(cells.x).mul(1.7)), 0, 1);
    const gap = smoothstep(0, 0.85, cells.y.sub(cells.x));
    // Lumps of foliage break the outline of each dome.
    const lumps = mx_noise_float(p.mul(0.5)).mul(0.22);
    const crown = clamp(dome.mul(mix(float(0.45), float(1), gap)).add(lumps), 0, 1);
    // Crowns smaller than a pixel melt into an even tone.
    const fade = float(1).sub(smoothstep(1.4, 6, footprint));
    height = crown.mul(4.2).mul(fade);
    occlusion = mix(float(0.62), mix(float(0.16), float(1), smoothstep(0.08, 0.7, crown)), fade);
    // Each crown its own shade of green.
    const shade = mx_noise_float(vec3(p.x.div(CROWN_CELL * 1.6), p.z.div(CROWN_CELL * 1.6), 3.7)).mul(0.5).add(0.5);
    hue = mix(hue, shade, fade.mul(0.7));
  }

  // Clumps of leaves (a couple of metres across) and single sprays of leaves.
  const clumpFade = float(1).sub(smoothstep(0.45, 2.0, footprint));
  const clump = float(1).sub(mx_worley_noise_float(p.mul(0.43), 1)).mul(clumpFade);
  const leaf = mx_noise_float(p.mul(2.6)).mul(float(1).sub(smoothstep(0.12, 0.6, footprint)));
  // Patches of different species or age across the forest.
  const stand = mx_noise_float(p.mul(0.018)).mul(0.5).add(0.5);

  const tone = clamp(hue.mul(0.62).add(stand.mul(0.26)).add(clump.sub(0.45).mul(0.42)).add(leaf.mul(0.14)), 0, 1);
  let color: Vec3Node = mix(rgb(palette.leafDark), rgb(palette.leafMid), smoothstep(0, 0.55, tone));
  color = mix(color, rgb(palette.leafLight), smoothstep(0.5, 1, tone).mul(0.8));
  // The gaps between crowns, and between clumps of leaves, are dark all the way down.
  const depth = mix(float(0.16), float(1), smoothstep(0.05, 0.75, occlusion)).mul(mix(float(1), smoothstep(0.1, 0.6, clump), clumpFade.mul(0.55)));
  material.colorNode = color.mul(depth);
  material.aoNode = mix(float(0.3), float(1), occlusion).mul(mix(float(0.5), float(1), sky));
  material.roughnessNode = float(0.8);

  // Leaves tilt every way: roughen the normal at crown, clump and leaf scale.
  material.normalNode = bumpNormal(height.add(clump.mul(0.55)).add(leaf.mul(0.14)));

  // Light through the leaves: bright yellow-green when the sun is behind the crown.
  const toCamera = normalize(cameraPosition.sub(p));
  const through = pow(clamp(dot(toCamera.negate(), sun), 0, 1), 2);
  const rim = float(1).sub(clamp(dot(normalWorld, toCamera), 0, 1));
  const lit = smoothstep(0.2, 0.8, sky);
  material.emissiveNode = rgb(palette.leafLight)
    .mul(sunTint)
    .mul(through.mul(rim.mul(0.8).add(0.2)).mul(lit).mul(options.ground ? 0.5 : 1.6));
  return material;
}
