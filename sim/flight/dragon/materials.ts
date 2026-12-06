/**
 * How the dragon's surfaces are painted. The body's scales are drawn by a
 * shader rather than modelled: overlapping rows of round scales on the back,
 * broad golden plates down the belly, with a little relief so the light picks
 * out each scale, under a glossy coat so each scale catches its own glint of
 * sun and sky. The head and legs take their colour from their vertices, with
 * a hide of small domed scales drawn over the red and orange parts.
 */
import * as THREE from "three/webgpu";
import { noise3, worley3Pair } from "../../atmosphere/noise";
import { EYE } from "./head";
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
  min,
  mix,
  mod,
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

/** Scales on the head and legs, per metre of the model, and how high each one stands (m). */
const HIDE_SCALES = 26;
const HIDE_RELIEF = 0.0045;

/**
 * The head, legs, horns, teeth and claws: colours from the vertices. The red and orange hide is covered in scales,
 * each a slightly domed plate with a narrow groove round it, darker and rougher in the grooves; horn, teeth and
 * claws stay smooth.
 */
export function createSkinMaterial(): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05, clearcoat: 0.3, clearcoatRoughness: 0.3 });
  const tint = vertexColor();
  // The strong reds, oranges and golds are hide; the paler horn and teeth, and the dark mouth, are not.
  const brightest = max(tint.r, max(tint.g, tint.b));
  const saturation = brightest.sub(min(tint.r, min(tint.g, tint.b))).div(brightest.max(0.001));
  const hide = smoothstep(0.62, 0.78, saturation).mul(smoothstep(0.03, 0.08, brightest)) as Scalar;
  const where = positionLocal.mul(HIDE_SCALES);
  // Distances to the nearest scale's middle and the next nearest: they are equal on the border between the two,
  // so their difference is 0 in the groove and grows across the scale.
  const cells = worley3Pair(where);
  const nearest = cells.x.sqrt() as Scalar;
  const across = cells.y.sqrt().sub(nearest) as Scalar;
  const pixel = max(fwidth(where.x), fwidth(where.y));
  const detail = float(1).sub(smoothstep(0.25, 0.7, pixel)).mul(hide);
  // The groove's edge is kept at least a pixel soft, so it does not shimmer as the scales get smaller on screen.
  const soft = fwidth(across).max(0.04);
  const plate = smoothstep(float(0.08).sub(soft), soft.add(0.08), across) as Scalar;
  const dome = float(1).sub(smoothstep(0.1, 0.9, nearest));
  const height = plate.mul(dome.mul(0.45).add(0.55));
  material.normalNode = bumped(height.mul(detail).mul(HIDE_RELIEF));
  // The vertex colour is multiplied in after this (vertexColors), so this is only the shading of the scales: the
  // grooves dark, each scale a touch brighter toward its crown.
  material.colorNode = vec3(1, 1, 1).mul(mix(float(1), plate.mul(0.32).add(0.62).add(dome.mul(0.06)), detail));
  material.roughnessNode = mix(float(0.5), mix(float(0.62), float(0.4), plate), hide);
  return material;
}

/** How deep the grooves between the fibres of a lock of hair are (m). */
const FIBRE_RELIEF = 0.004;

/**
 * The mane, the whiskers, the beard and the tufts of hair: colours from the
 * vertices, glowing faintly like flame so they read against shadowed rock.
 * Each strand is drawn as a lock of finer hair: light and dark fibres run
 * along it (from the "hair" attribute, sim/flight/dragon/strands.ts) with
 * shallow grooves between them, it darkens where it grows from the hide, and
 * a soft sheen lies over it as over fur.
 */
export function createHairMaterial(): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({
    roughness: 0.6,
    metalness: 0,
    side: THREE.DoubleSide,
    sheen: 1,
    sheenRoughness: 0.45,
  });
  const hair = attribute<"vec3">("hair", "vec3");
  const across = hair.x;
  const along = hair.y;
  const seed = hair.z;
  // Fibres: lines by where they sit across the strand, wandering a little along it. The fine ones fade out
  // once they are smaller than a pixel or two, so a far mane does not shimmer.
  const coarse = noise3(vec3(across.mul(6), along.mul(1.6), seed));
  const fine = noise3(vec3(across.mul(17), along.mul(4.2), seed.add(13.7)));
  const detail = smoothstep(0.05, 0.25, fwidth(across).mul(17)).oneMinus();
  const fibres = coarse.mul(0.6).add(fine.mul(0.4).mul(detail));
  const root = smoothstep(0, 0.22, along);
  material.normalNode = bumped(fibres.mul(FIBRE_RELIEF));
  // vertexColors is not set on this material, so the vertex colour is multiplied in here.
  const shade = fibres.mul(0.36).add(0.84).mul(mix(float(0.58), float(1), root));
  material.colorNode = vertexColor().mul(shade);
  material.roughnessNode = float(0.6).sub(fibres.mul(0.12));
  material.sheenNode = vertexColor().mul(0.45).add(0.06);
  material.emissiveNode = vertexColor().mul(0.14).mul(root.mul(0.5).add(0.5));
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

/** How far round the eye the iris reaches from the middle of the gaze, as the sine of that angle. */
const IRIS = Math.sin((62 * Math.PI) / 180);
/** Half the width and half the height of the slit of the pupil, as shares of the iris's radius. */
const PUPIL_HALF_WIDTH = 0.12;
const PUPIL_HALF_HEIGHT = 0.82;

/**
 * The eyes, as a reptile's: almost all iris, gold by the pupil deepening to
 * amber and a dark ring at its rim, with fine streaks running out from the
 * middle, a tall slit of a pupil, and a wet, glassy surface over it all. The
 * iris glows a little, as a dragon's eye should. Everything is worked out from
 * where each point sits on the eyeball (EYE in sim/flight/dragon/head.ts), so
 * the eye needs no texture.
 */
export function createEyeMaterial(): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 });
  const [cx, cy, cz] = EYE.centre;
  const [rx, ry, rz] = EYE.radii;
  const gazeLength = Math.hypot(...EYE.gaze);
  const [gx, gy, gz] = EYE.gaze.map((v) => v / gazeLength);
  // Which eye this point is on, and the direction from that eye's centre to it, on a round eyeball.
  const side = sign(positionLocal.x);
  const centre = vec3(side.mul(cx), cy, cz);
  const outward = positionLocal.sub(centre).div(vec3(rx, ry, rz)).normalize();
  const gaze = vec3(side.mul(gx), gy, gz);
  // A flat frame across the iris: one way level, the other as near to up as it can be.
  const across = cross(vec3(0, 1, 0), gaze).normalize();
  const up = cross(gaze, across);
  const facing = dot(outward, gaze);
  const a = dot(outward, across).div(IRIS);
  const b = dot(outward, up).div(IRIS);
  // 0 at the middle of the iris, 1 at its rim; only on the half of the eye that looks out.
  const r = length(vec2(a, b));
  const front = smoothstep(0.0, 0.05, facing);
  const rimWidth = fwidth(r).add(0.004);
  const iris = smoothstep(float(1).sub(rimWidth), float(1).add(rimWidth), r).oneMinus().mul(front);
  // The slit, soft by about a pixel.
  const slit = length(vec2(a.div(PUPIL_HALF_WIDTH), b.div(PUPIL_HALF_HEIGHT)));
  const slitWidth = fwidth(slit).add(0.02);
  const pupil = smoothstep(float(1).sub(slitWidth), float(1).add(slitWidth), slit).oneMinus().mul(iris);
  // Streaks running out from the middle: noise that changes quickly round the iris and slowly out from it,
  // read on a circle so it has no seam.
  const round = vec2(a, b).div(max(r, 0.001));
  const streaks = noise3(vec3(round.x.mul(9), round.y.mul(9), r.mul(2.2)))
    .mul(0.65)
    .add(noise3(vec3(round.x.mul(23), round.y.mul(23), r.mul(4.5).add(5.1))).mul(0.35));
  const gold = mix(color(0xffd860), color(0xf2a22e), smoothstep(0.12, 0.5, r));
  const amber = mix(gold, color(0xb0501a), smoothstep(0.5, 0.92, r));
  const streaked = amber.mul(streaks.mul(0.34).add(0.92));
  const ringed = mix(streaked, color(0x2a1408), smoothstep(0.84, 1, r));
  // A thin pale halo round the pupil, as in a cat's or a gecko's eye.
  const halo = smoothstep(1, 1.6, slit).mul(smoothstep(1.6, 2.4, slit).oneMinus()).mul(0.25);
  const irisColour = ringed.add(color(0xffe7a0).mul(halo));
  const socket = color(0x3a1810);
  material.colorNode = mix(mix(socket, irisColour, iris), color(0x050303), pupil);
  material.emissiveNode = irisColour.mul(iris.mul(pupil.oneMinus()).mul(0.3));
  return material;
}
