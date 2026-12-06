/**
 * How the dragon's surfaces are painted. The body's scales are drawn by a
 * shader rather than modelled: overlapping rows of round scales on the back,
 * broad golden plates down the belly, with a little relief so the light picks
 * out each scale, under a glossy coat so each scale catches its own glint of
 * sun and sky. The head and legs take their colour from their vertices, with
 * a hide of small domed scales drawn over the red and orange parts.
 */
import * as THREE from "three/webgpu";
import {
  abs,
  attribute,
  color,
  cross,
  dFdx,
  dFdy,
  dot,
  faceDirection,
  float,
  floor,
  fract,
  fwidth,
  length,
  max,
  mix,
  mod,
  mx_worley_noise_float,
  normalView,
  positionLocal,
  positionView,
  select,
  sign,
  smoothstep,
  uv,
  vec2,
  vec3,
  vertexColor,
} from "three/tsl";

type Scalar = THREE.Node<"float">;

/** Scales around the body, and the height of a row of them and the radius of one scale, in widths of a scale. */
export const SCALES_AROUND = 20;
const ROW = 0.5;
const SCALE_RADIUS = 0.68;
/** Half the share of the body's girth covered by the belly plates, centred on the underside. */
const BELLY = 0.15;
/** Length of a belly plate, in widths of a scale. */
const PLATE = 1.45;
/** Depth of the relief of the scales and plates (m). */
const RELIEF = 0.014;

/** 1 where `value` is below `edge`, fading to 0 just above it: the inside of a band. */
function inside(value: Scalar, edge: number, softness: number): Scalar {
  return float(1).sub(smoothstep(edge - softness, edge + softness * 0.3, value));
}

/**
 * A normal tilted by a height field given in metres, from the height's
 * change between neighbouring pixels (Mikkelsen's surface-gradient bump
 * mapping, as three.js's bumpMap uses for textures).
 */
function bumped(height: Scalar): THREE.Node<"vec3"> {
  const sigmaX = dFdx(positionView);
  const sigmaY = dFdy(positionView);
  const r1 = cross(sigmaY, normalView);
  const r2 = cross(normalView, sigmaX);
  const det = dot(sigmaX, r1).mul(faceDirection);
  const gradient = sign(det).mul(dFdx(height).mul(r1).add(dFdy(height).mul(r2)));
  return abs(det).mul(normalView).sub(gradient).normalize();
}

/**
 * The body's scales. The body mesh carries uv.x around the body (0 along the
 * spine, 0.5 along the belly) and uv.y along it, counted in widths of a scale,
 * so the scales keep their shape as the body narrows toward the tail.
 */
export function createScaleMaterial(): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.45, metalness: 0.08, clearcoat: 0.55, clearcoatRoughness: 0.2 });
  const around = uv().x;
  const x = around.mul(SCALES_AROUND);
  const y = uv().y;

  // ----- Scales on the back: rows of overlapping discs, each row shifted by half a scale -----------------
  // The visible scale is the first disc that holds this point, counting from the head's side, because each
  // row lies over the root of the row behind it, as on a carp.
  const row = floor(y.div(ROW)).add(1000);
  const disc = (index: Scalar) => {
    const shift = mod(index, 2).mul(0.5);
    const centre = floor(x.sub(shift).add(0.5)).add(shift);
    return length(vec2(x.sub(centre), y.sub(index.sub(1000).mul(ROW))));
  };
  const before = disc(row.sub(1));
  const own = disc(row);
  const after = disc(row.add(1));
  const distance = select(before.lessThan(SCALE_RADIUS), before, select(own.lessThan(SCALE_RADIUS), own, after));
  // 0 at a scale's root, 1 at its free edge.
  const t = distance.div(SCALE_RADIUS).clamp(0, 1);

  const shadow = smoothstep(0.42, 0.8, t);
  const sheen = smoothstep(0.7, 0.9, t).mul(float(1).sub(smoothstep(0.9, 0.975, t)));
  const edge = smoothstep(0.955, 1, t);
  let scales = mix(color(0x4f080e), color(0x9a1b1f), shadow);
  scales = mix(scales, color(0xd9512f), sheen.mul(0.75));
  scales = mix(scales, color(0xe8a640), sheen.mul(smoothstep(0.86, 0.92, t)).mul(0.28));
  scales = mix(scales, color(0x26040a), edge);

  // Darker along the spine, warmer low on the flanks where the scales meet the belly.
  const fromBelly = abs(around.sub(0.5));
  scales = scales.mul(mix(float(1), float(0.72), smoothstep(0.36, 0.5, fromBelly)));
  scales = mix(scales, scales.mul(color(0xffb47a)), float(1).sub(smoothstep(BELLY, BELLY + 0.12, fromBelly)).mul(0.5));
  const scaleHeight = smoothstep(0.38, 0.86, t).mul(float(1).sub(smoothstep(0.93, 1, t)));

  // ----- Belly plates: broad golden bands across the underside -----------------------------------------------
  const plate = fract(y.div(PLATE));
  const groove = smoothstep(0.84, 0.97, plate);
  let belly = mix(color(0xf5dc96), color(0xd9a650), smoothstep(0.05, 0.85, plate));
  belly = mix(belly, color(0x6b3f17), groove.mul(0.85));
  // Shaded toward the plates' sides, where the belly curves away.
  belly = belly.mul(mix(float(1), float(0.78), smoothstep(BELLY * 0.45, BELLY, fromBelly)));
  const plateHeight = float(1).sub(plate).mul(0.45).add(0.55).mul(float(1).sub(groove));

  const onBelly = inside(fromBelly, BELLY, 0.012);
  // A thin dark line where the plates meet the scales.
  const seam = smoothstep(BELLY - 0.016, BELLY - 0.004, fromBelly).mul(float(1).sub(smoothstep(BELLY + 0.004, BELLY + 0.016, fromBelly)));

  // Far away the pattern would shimmer, so it fades into its own average colour once a scale is a few pixels across.
  const pixel = max(fwidth(x), fwidth(y));
  const detail = float(1).sub(smoothstep(0.22, 0.6, pixel));
  const plainScales = color(0x8a1a1e).mul(mix(float(1), float(0.78), smoothstep(0.36, 0.5, fromBelly)));
  const plainBelly = color(0xe7c070);
  const detailed = mix(mix(scales, belly, onBelly), color(0x4a1408), seam.mul(0.7));
  const plain = mix(plainScales, plainBelly, onBelly);
  material.colorNode = mix(plain, detailed, detail);

  const height = mix(scaleHeight, plateHeight, onBelly).mul(detail).mul(RELIEF);
  const relief = bumped(height);
  material.normalNode = relief;
  material.roughnessNode = mix(mix(float(0.36), float(0.62), edge), float(0.5), onBelly);
  // The coat follows each scale, so the glints break up scale by scale; the belly plates are less glossy.
  material.clearcoatNormalNode = relief;
  material.clearcoatNode = mix(float(0.55), float(0.3), onBelly);
  return material;
}

/** Small scales on the head and legs, per metre of the model, and how high each one is domed (m). */
const HIDE_SCALES = 30;
const HIDE_RELIEF = 0.004;

/**
 * The head, legs, horns, teeth and claws: colours from the vertices. The red and orange hide is covered in small
 * domed scales, darker in the cracks between them; horn, teeth and claws stay smooth.
 */
export function createSkinMaterial(): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05, clearcoat: 0.3, clearcoatRoughness: 0.3 });
  const tint = vertexColor();
  // Reds and oranges are hide; pale horn and teeth, and the dark mouth, are not.
  const hide = smoothstep(0.16, 0.32, tint.r.sub(tint.b)) as Scalar;
  const where = positionLocal.mul(HIDE_SCALES);
  // Distance to the nearest scale's middle: 0 there, about 1 in the cracks between scales.
  const cell = mx_worley_noise_float(where) as unknown as Scalar;
  const pixel = max(fwidth(where.x), fwidth(where.y));
  const detail = float(1).sub(smoothstep(0.25, 0.7, pixel)).mul(hide);
  const dome = float(1).sub(smoothstep(0.05, 0.75, cell));
  material.normalNode = bumped(dome.mul(detail).mul(HIDE_RELIEF));
  // The vertex colour is multiplied in after this (vertexColors), so this is only the shading of the scales.
  material.colorNode = vec3(1, 1, 1).mul(mix(float(1), dome.mul(0.25).add(0.75), detail));
  material.roughnessNode = mix(float(0.5), float(0.42), hide);
  return material;
}

/**
 * The mane, the whiskers, the beard and the tufts of hair: colours from the
 * vertices, glowing faintly like flame so they read against shadowed rock.
 */
export function createHairMaterial(): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.62, metalness: 0, side: THREE.DoubleSide });
  material.colorNode = vertexColor();
  material.emissiveNode = vertexColor().mul(0.16);
  return material;
}

/** The ridge of spines down the back: gold at the root, flame red at the tips (the "tip" attribute runs 0 to 1). */
export function createCrestMaterial(): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
  const tip = attribute<"float">("tip", "float");
  const shade = mix(color(0xf0b84a), color(0xe2602a), smoothstep(0.25, 0.75, tip));
  material.colorNode = mix(shade, color(0xa8241c), smoothstep(0.78, 1, tip));
  material.emissiveNode = material.colorNode.mul(0.1);
  return material;
}

/** The eyes: gold, with a glow of their own. */
export function createEyeMaterial(): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ color: 0xffc23d, roughness: 0.18, metalness: 0 });
  material.emissiveNode = color(0xff9a1a).mul(0.55);
  return material;
}
