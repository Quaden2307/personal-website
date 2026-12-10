import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  cameraWorldMatrix,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  hash,
  int,
  max,
  min,
  mix,
  mx_noise_float,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalView,
  normalViewGeometry,
  normalWorld,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  positionLocal,
  positionView,
  positionWorld,
  pow,
  select,
  smoothstep,
  step,
  transformDirection,
  uint,
  uniform,
  uniformFlow,
  vec2,
  vec3,
  vec4,
  vertexStage,
} from "three/tsl";
import { PAINTED_SEEN, STREAM } from "./crownLayout";
import { CENTRE } from "./gate";
import {
  VOLUME_DETAIL,
  WORLEY_DETAIL,
  noise3,
  noise3At,
  noise3v,
  volumeNoise,
  volumeNoiseExact,
  worley2Pair,
  worley3,
  worley3At,
  worley3Pair,
  worley3Wrapped,
  worleyVolumeNoise,
} from "../../atmosphere/noise";
import { palette } from "./look";
import type { StudyVariants } from "../../core/types";

type FloatNode = THREE.Node<"float">;
type Vec2Node = THREE.Node<"vec2">;
type Vec3Node = THREE.Node<"vec3">;
type Vec4Node = THREE.Node<"vec4">;
type UintNode = THREE.Node<"uint">;

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/**
 * Bends the shading normal by a height field given in metres (Mikkelsen's
 * surface-gradient bump mapping, from screen-space derivatives), so procedural
 * detail catches the light without any extra geometry.
 */
export const bumpNormal = Fn(([height]: [FloatNode]) => {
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

/**
 * The crowns past the crown meshes, painted onto the ground mesh from the crowns' own layout
 * (see CrownField.paintedCanopy): at a point of the ground, the canopy's height above it in
 * metres (below zero in a gap), how many metres inside the nearest crown's rim it is (below
 * zero in a gap), and that crown's shade of green and light.
 */
export interface PaintedCanopy {
  top: FloatNode;
  edge: FloatNode;
  hue: FloatNode;
  /** How lit the crown's surface is there: darker toward its rim and on its side away from the light, 0 to 1. */
  lit: FloatNode;
  /** How much of the ground's forest the painted crowns make there: none where the crown meshes stand, on cliffs or past the rim. */
  share: FloatNode;
  /** How squarely the line of sight meets the ground: 1 looking straight down on it, 0 along it. */
  facing: FloatNode;
}

/**
 * For a crown drawn near the camera (see crowns.ts): where on it a point lies, in metres in the
 * crown's own frame (turned with it, its foot at the origin), a number of its own from 0 to 1,
 * and whether it is a conifer (1) or a broadleaf crown (0).
 */
export interface CrownSkin {
  frame: Vec3Node;
  seed: FloatNode;
  conifer: FloatNode;
}

/**
 * Seen from a hundred metres or more, a broadleaf crown is a head of rounded clumps of leaves,
 * each lit on its top and shaded beneath, with dark clefts between them; a smooth dome with
 * fine speckle reads as a mossy boulder. So a crown's skin is shaded as clumps HEAD metres
 * apart, each bulging HEAD_BULGE metres at its middle, until one pixel grows from the first to
 * the second of HEAD_SEEN, metres.
 */
const HEAD = 2.6;
const HEAD_BULGE = 1.4;
const HEAD_SEEN = [0.45, 1.3] as const;
/**
 * A conifer is tiers of branches TIER metres apart, each standing out TIER_STEP metres at its
 * foot and drawn in toward the trunk above it, so that each tier's top catches the light and
 * the next tier up shades the top of the one below. They fade out as one pixel grows from the
 * first to the second of TIER_SEEN, metres.
 */
const TIER = 1.6;
const TIER_STEP = 0.7;
const TIER_SEEN = [0.25, 0.7] as const;
/** How dark the clefts between a crown's clumps, and the shade under each tier of a conifer, are against the clumps themselves. */
const CLEFT_SHADE = 0.35;
/**
 * The clusters of leaves on the skin of a crown near the camera: the size of the noise that
 * lays them out, metres (the clusters come out about half that across); how dark the gaps
 * between them are; how far they stand out, metres; and from what to what size of a pixel
 * they fade out, metres, before they are too small to draw without shimmering.
 */
const LEAF_CLUSTER = 0.9;
const LEAF_CLUSTER_SHADE = 0.42;
const LEAF_CLUSTER_BULGE = 0.35;
const LEAF_CLUSTER_SEEN = [0.1, 0.32] as const;

/** How finely the canopy's clumps of leaves are laid out: Worley cells about 2.3 m across. */
const CLUMP_SCALE = 0.43;
/** And the forest's patches of different trees (see forestShade): about 55 m across. */
const FOREST_SHADE_SCALE = 0.018;

/**
 * Which of the TURNS the clumps' cells are laid out through: they repeat every WORLEY_PERIOD
 * cells (37 m), which read straight would repeat in rows across the forest floor.
 */
const CLUMP_TURN = 1;

/**
 * The clumps of leaves on the baked canopy (the plants on the pillars and the trees on the
 * chunks), at a point of it, world metres, and a size of pixel there: 1 in the middle of a clump,
 * falling to 0 in the shade between clumps. The cards of leaves on that canopy (see leaves.ts)
 * take the same shade (canopyClumpsAt), or those over the gaps between clumps stand out as bright
 * specks. With `procedural` (as the forest is drawn), Worley noise worked out at every pixel
 * (worley3). Call it inside a layout Fn.
 *
 * Otherwise (the canopy's `volume` option, kept for the frame study) it is read from the Worley
 * volume where a texel of it (29 cm of clumps) spans half a pixel or less, which rounds the
 * creases between clumps off by no more than that texel. Nearer, the creases would show the
 * texels as facets in the light, so the same noise is worked out in full (worley3Wrapped),
 * blended with the read over a band of sizes of pixel as in turnedFineNoise. Worley noise is dear
 * (eight cells or more hashed and measured a pixel), yet on Caden's Mac the forest drew no slower
 * worked out in full than read (see turnedNoise).
 */
function canopyClumps(worley: THREE.Data3DTexture, procedural: boolean, p: Vec3Node, footprint: FloatNode): FloatNode {
  if (procedural) return float(1).sub(worley3(p.mul(CLUMP_SCALE)));
  const at = turned(p.mul(CLUMP_SCALE), CLUMP_TURN).toVar();
  const texel = 1 / (CLUMP_SCALE * WORLEY_DETAIL);
  const read = smoothstep(1.5 * texel, 2 * texel, footprint).toVar();
  const distance = float(0).toVar();
  If(read.greaterThan(0), () => {
    distance.assign(worleyVolumeNoise(worley, at).mul(read));
  });
  If(read.lessThan(1), () => {
    distance.addAssign(worley3Wrapped(at).mul(float(1).sub(read)));
  });
  return float(1).sub(distance);
}

/** canopyClumps at a point as the forest is drawn, worked out on the CPU: for a card of leaves, once when it is made. */
export function canopyClumpsAt(x: number, y: number, z: number): number {
  return 1 - worley3At(x * CLUMP_SCALE, y * CLUMP_SCALE, z * CLUMP_SCALE);
}

/**
 * Which of the TURNS the forest's patches (see forestShade) are read through, and which of the
 * volume's noises: of the twelve, the one that keeps the main view's patches of light and shade
 * closest to where the noise worked out at every pixel puts them.
 */
const FOREST_TURN = 2;
const FOREST_CHANNEL = "z";

/**
 * Patches of different species or age across the forest, at a point, world metres: a smooth
 * pattern about 55 m across, 0 to 1, that lightens or darkens the green of the canopy and of
 * the cards of leaves on it alike. Worked out at the point (noise3), as the forest is drawn.
 * Given the noise volume (the canopy's `volume` option, for the frame study), read from it
 * instead (one of its noises, through a turn: see turnedNoise). That only tints, and a texel of
 * it is 7 m, so the creases of the GPU's blend between texels never show.
 */
export function forestShade(p: Vec3Node, volume?: THREE.Data3DTexture): FloatNode {
  if (!volume) return noise3(p.mul(FOREST_SHADE_SCALE)).mul(0.5).add(0.5);
  return volumeNoise(volume, turned(p.mul(FOREST_SHADE_SCALE), FOREST_TURN))[FOREST_CHANNEL].mul(0.5).add(0.5);
}

/** forestShade at a point as the forest is drawn, worked out on the CPU. */
export function forestShadeAt(x: number, y: number, z: number): number {
  return noise3At(x * FOREST_SHADE_SCALE, y * FOREST_SHADE_SCALE, z * FOREST_SHADE_SCALE) * 0.5 + 0.5;
}

/** Baked vertex data. See tools/worldgen/lib/shape.mjs for what each channel holds. */
const baked = attribute("color", "vec4");

/** The light that falls on the scenery: the sun's direction (toward it), colour and strength. */
export interface SceneLight {
  direction: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  /**
   * Toward the sun's place in the sky, where that is not where the light on surfaces comes
   * from (see lightAzimuth in the look): leaves between the sun and the eye glow with the
   * light through them.
   */
  sun?: THREE.Vector3;
  /** Toward where the direct light on leaves comes from, where that differs (see foliageAzimuth in the settings). */
  foliage?: THREE.Vector3;
  /**
   * Where something the shadows do not catch hides the sun from leaves, as a function of a point in the world: 0
   * there, 1 in the open. Leaves in such shade keep IN_SHADE of the direct light and none of the sun's glow through
   * them, and are a cooler green (SKY_GREEN). At the gate, the mountain (gateShade.ts).
   */
  shade?: (position: Vec3Node) => FloatNode;
}

/**
 * The share of the direct light that leaves keep in shade from SceneLight.shade. The light on surfaces stands for the
 * sun and the brightest of the sky together, and out of the sun the sky still lights them, if more softly.
 */
const IN_SHADE = 0.3;

/** The shade from the light's `shade` at what is drawn, worked out at its corners; null where the light gives none. */
export function foliageShade(light: SceneLight): FloatNode | null {
  return light.shade ? vertexStage(light.shade(positionWorld)) : null;
}

/** The share of the direct light that reaches leaves in `shade` (see foliageShade). */
export function directShare(shade: FloatNode): FloatNode {
  return mix(float(IN_SHADE), float(1), shade);
}

/**
 * What leaves' colour is multiplied by in shade from SceneLight.shade, linear RGB. Out of the sun and lit by the blue
 * sky they lose the sun's yellow and turn the cooler, deeper green of the slopes in the photo of Tianmen's gate.
 */
const SKY_GREEN = [0.52, 1, 1.25] as const;

/** Leaves' colour in `shade` (see foliageShade): as it is in the open, cooler and greener in the shade. */
export function shadedLeaves(color: Vec3Node, shade: FloatNode | null): Vec3Node {
  return shade ? color.mul(mix(vec3(...SKY_GREEN), vec3(1, 1, 1), shade)) : color;
}

type DirectInput = Parameters<THREE.PhysicalLightingModel["direct"]>[0];
type Builder = Parameters<THREE.PhysicalLightingModel["direct"]>[1];

/**
 * Down among the mist the sun's direct light on leaves is weaker than up on the rim, where the
 * viewpoint is: the mist in the air above takes some of it. Leaves below VALLEY_LOW metres get
 * VALLEY_SHADE of it, rising to all of it at VALLEY_HIGH, a little above the top of the mist.
 * So the forest round the central group is the deep, shaded green of the photo, while the
 * crowns up by the viewpoint stand in full sun.
 */
const VALLEY_SHADE = 0.45;
const VALLEY_LOW = 120;
const VALLEY_HIGH = 280;

/**
 * Lighting for leaves. The sun's direct light falls from `key` (a view-space direction, see
 * foliageKey) instead of from where the light on rock comes from, dimmed down in the valley
 * (see VALLEY_SHADE), and `through`, if given, is the share of the arriving sunlight that the
 * leaves send on toward the eye. The arriving light already carries the shadow, so shade dims
 * both.
 */
export class FoliageLighting extends THREE.PhysicalLightingModel {
  private readonly key: Vec3Node | null;
  private readonly through: Vec3Node | null;
  private readonly shade: FloatNode | null;

  constructor(key: Vec3Node | null, through: Vec3Node | null = null, shade: FloatNode | null = null) {
    super();
    this.key = key;
    this.through = through;
    this.shade = shade;
  }

  direct(input: DirectInput, builder: Builder) {
    const valley = mix(float(VALLEY_SHADE), float(1), smoothstep(VALLEY_LOW, VALLEY_HIGH, positionWorld.y));
    const arriving = (input.lightColor as Vec3Node).mul(valley);
    // Where the sun is hidden from the leaves (see SceneLight.shade) a share of the direct light still reaches them,
    // and none of the sun's light through them.
    const lightColor = this.shade ? arriving.mul(directShare(this.shade)) : arriving;
    super.direct({ ...input, lightColor, ...(this.key ? { lightDirection: this.key } : {}) }, builder);
    if (this.through) (input.reflectedLight.directDiffuse as Vec3Node).addAssign((this.shade ? arriving.mul(this.shade) : arriving).mul(this.through));
  }
}

/** Where the light on leaves comes from, in view space, for FoliageLighting; null to keep the light's own direction. */
export function foliageKey(light: SceneLight): Vec3Node | null {
  return light.foliage ? transformDirection(uniform(light.foliage), cameraViewMatrix) : null;
}

/**
 * Share of the sunlight that comes through a crown to its shaded side. Leaves let a fair
 * part of the light through, so a crown seen from its shaded side glows a dim yellow-green
 * instead of going as dark as rock in shadow.
 */
const TRANSMISSION = 0.12;

/**
 * Light through the leaves, to add as emitted light. `normal` is the surface's world normal
 * and `open` how freely the sun reaches the crown (0 deep in a gap, 1 out in the open).
 */
export function leafTransmission(albedo: Vec3Node, normal: Vec3Node, light: SceneLight, open: FloatNode): Vec3Node {
  const away = smoothstep(-0.4, 0.6, dot(normal, uniform(light.foliage ?? light.direction)).negate());
  return albedo
    .mul(uniform(light.color))
    .mul(light.intensity * TRANSMISSION)
    .mul(away)
    .mul(open);
}

/** Thickness of the thin beds and of the thick packages of them, metres. */
const BED_THIN = 2.1;
const BED_THICK = 5.7;

/**
 * A far pillar's summit is painted as a cap of trees (see createRockMaterial) above this
 * height in its shape (-1 at the foot, 1 at the top), and fades in as one pixel grows from
 * the first to the second width, metres: as the coarse levels, which keep few of the trees
 * on the summit, take over.
 */
const SUMMIT_CAP = 0.62;
const SUMMIT_FAR = [0.3, 0.8] as const;
/** How far past 1 either way the Perlin noise could reach, with room to spare (it stays within about 0.995). */
const NOISE_REACH = 1.1;

/**
 * Rotations that tilt the noise volume's lattice off the world's axes, and off one another, for
 * the detail noise read from it (see turnedNoise): read straight, a noise that repeats every 16
 * of its cells would repeat straight up a wall and along it. Tilted, a wall cuts the repeating
 * pattern at an angle that never lines up with it, so no stretch of wall repeats; the nearest
 * stretches that come close to it lie some eighty cells apart, which even for the finest noise
 * here (cells 13 cm across) is ten metres of wall, hundreds of pixels away on the screen.
 */
const TURN_ROWS = [
  [0.61, 0.97, 0.23],
  [-0.43, 2.11, 0.71],
  [1.17, -0.83, -0.37],
].map(([x, y, z]) => {
  const e = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z)).elements;
  // Rows of the rotation (three.js keeps its matrices column by column).
  return [0, 1, 2].map((row) => [e[row], e[row + 4], e[row + 8]]);
});
const TURNS = TURN_ROWS.map((rows) => rows.map(([x, y, z]) => vec3(x, y, z)));

/**
 * Noise for the detail of the rock and the forest, from features a hand's span across to tens of
 * metres, at a point already scaled to the noise's cells (as noise3 takes it) and moved by an
 * offset. With `procedural` (as the scenery is drawn), noise3 there. Otherwise (the `volume`
 * option of the rock and the canopy, kept for the frame study) one of the four noises of the
 * volume, read at the point turned by one of the TURNS: the noise comes out the same in every way
 * that shows, only in other places. The read is a single instruction where noise3 is a couple of
 * hundred operations, yet on Caden's Mac the rock drew 2.5 to 2.9 ms faster a frame with noise3,
 * and the forest up to 1 ms faster in flight: the chip waits on these scattered reads of a 3D
 * texture longer than it takes to work the noise out. The large features read from the volume
 * without a turn (see createRockMaterial) are another matter: neighbouring pixels read the same
 * few texels, and those reads paid.
 */
function turnedNoise(volume: THREE.Data3DTexture, procedural: boolean, q: Vec3Node, turn: number, channel: "x" | "y" | "z" | "w", offset: number): FloatNode {
  if (procedural) return noise3(offset === 0 ? q : q.add(offset));
  return volumeNoise(volume, turned(q, turn).add(offset))[channel];
}

/** A point turned by one of the TURNS. */
function turned(q: Vec3Node, turn: number): Vec3Node {
  const [r0, r1, r2] = TURNS[turn];
  return vec3(dot(r0, q), dot(r1, q), dot(r2, q));
}

/** The volume's channels by name, as volumeNoiseExact numbers them. */
const CHANNEL = { x: 0, y: 1, z: 2, w: 3 } as const;

/**
 * turnedNoise for relief so fine that, seen close, the GPU's straight-line blend between the
 * volume's texels shows: the blend has a crease at every texel's edge, and where one texel spans
 * more than half a pixel those creases catch the light as a fine grid (on the rock's grain at 8 m
 * the wall read as woven cloth). There the same noise is worked out in full instead
 * (volumeNoiseExact), blended with the read over a band of sizes of pixel so that no seam shows;
 * where a pixel is larger, the read alone. `cells` is how many of the noise's cells a metre holds
 * (the point `q` is the world point times that), and `footprint` the size of a pixel, metres.
 * Call it inside a layout Fn: each way is worked out only where it is used. With `procedural`,
 * noise3 at every size of pixel, as turnedNoise.
 */
function turnedFineNoise(volume: THREE.Data3DTexture, procedural: boolean, q: Vec3Node, cells: number, turn: number, channel: "x" | "y" | "z" | "w", offset: number, footprint: FloatNode): FloatNode {
  if (procedural) return noise3(offset === 0 ? q : q.add(offset));
  const at = turned(q, turn).add(offset).toVar();
  const texel = 1 / (cells * VOLUME_DETAIL);
  // How much of the value comes from the read: none where a texel spans two thirds of a pixel or
  // more, all where it spans half a pixel or less. Between, both are worked out: the band is kept
  // narrow, as the two differ by no more than the blend's few hundredths.
  const read = smoothstep(1.5 * texel, 2 * texel, footprint).toVar();
  const value = float(0).toVar();
  If(read.greaterThan(0), () => {
    value.assign(volumeNoise(volume, at)[channel].mul(read));
  });
  If(read.lessThan(1), () => {
    value.addAssign(volumeNoiseExact(at, CHANNEL[channel]).mul(float(1).sub(read)));
  });
  return value;
}

/**
 * Seen from a few hundred metres in, a wall breaks into blocks: the joints and bedding cut
 * it into irregular blocks a couple of metres across, and each block has weathered on its
 * own, a shade lighter or darker than its neighbours, its face turned a little its own way,
 * with a crack round it where the joint has opened. Lichens grow on it in pale and dark
 * patches. Without all this a wall seen close reads as smooth clay. BLOCK is the blocks'
 * size across and up, metres; they come in as one pixel shrinks from the second to the first
 * of BLOCK_SEEN, metres.
 */
const BLOCK = [2.6, 1.8] as const;
const BLOCK_SEEN = [0.12, 0.5] as const;

/**
 * The rock seen close (see BLOCK): from a point of it (metres), how much of the close detail
 * to draw there (0 to 1), how steep it is there (0 to 1) and its colour so far, returns its
 * colour with the blocks' shades, their cracks and the lichens on it, and the height in metres
 * the blocks' turned faces and cracks add to its relief. Far rock skips all of it. Made for a
 * noise volume (see createRockMaterial).
 */
const closeRockFor = (volume: THREE.Data3DTexture, procedural: boolean) => Fn(([p, close, steep, color, openness]: [Vec3Node, FloatNode, FloatNode, Vec3Node, FloatNode]) => {
  const result = vec4(color, 0).toVar();
  If(close.greaterThan(0.001), () => {
    // The block the point lies in: the nearest of the jittered cell middles around it, warped a
    // little so the blocks are of uneven sizes and their edges not all straight.
    const scale = vec3(BLOCK[0], BLOCK[1], BLOCK[0]);
    const q = p.div(scale).add(volumeNoise(volume, p.mul(0.09).add(71.1)).xyz.mul(0.4));
    const cell = floor(q).toVar();
    const f = q.sub(cell).toVar();
    // Along each axis, 1 where the point lies in the upper half of its cell, and the step (+1 or
    // -1) to the neighbour on that side, the near one; the neighbour the other way is the far one.
    const upper = step(0.5, f).toVar();
    const side = upper.mul(2).sub(1).toVar();
    // Every cell's middle lies 0.075 to 0.925 of the way across it, so a far neighbour's middle
    // is at least this far from the point along that axis alone: squared, in metres.
    const reach = float(1.075).sub(f).add(upper.mul(f.mul(2).sub(1))).mul(scale);
    const farSquared = reach.mul(reach).toVar();
    // Each cell's number, as uint(x + 4096) + uint(z + 4096) * 8192 + uint(y + 256) * STREAM * 16
    // of its corner: the point's own cell's worked out once, a neighbour's a step from it.
    const own = uint(cell.x.add(4096))
      .add(uint(cell.z.add(4096)).mul(uint(8192)))
      .add(uint(cell.y.add(256)).mul(uint(STREAM * 16)))
      .toVar();
    const stepX = uint(int(side.x)).toVar();
    const stepY = uint(int(side.y)).mul(uint(STREAM * 16)).toVar();
    const stepZ = uint(int(side.z)).mul(uint(8192)).toVar();
    const nearest = float(64).toVar();
    const next = float(64).toVar();
    const offset = vec3(0, 0, 0).toVar();
    const key = uint(0).toVar();
    // A neighbour by its choice along each axis: 0 the point's own row, 1 the near one, 2 the far one.
    const visit = (cx: number, cy: number, cz: number) => {
      let k: UintNode = own;
      const along = (choice: number, s: FloatNode, stepBy: UintNode): FloatNode => {
        if (choice === 1) k = k.add(stepBy);
        if (choice === 2) k = k.sub(stepBy);
        return choice === 0 ? float(0) : choice === 1 ? s : s.negate();
      };
      const corner = vec3(along(cx, side.x, stepX), along(cy, side.y, stepY), along(cz, side.z, stepZ));
      const id = k.toVar();
      const jitter = hash(id);
      const middle = corner.add(vec3(jitter, fract(jitter.mul(7.31)), fract(jitter.mul(13.73))).mul(0.85).add(0.075));
      const away = f.sub(middle).mul(scale).toVar();
      const d = dot(away, away).toVar();
      // Picked without a branch: a plain select() becomes an if-else in the shader, which costs
      // more than both values when, as here, they are cheap.
      const nearer = d.lessThan(nearest);
      next.assign(uniformFlow(select(nearer, nearest, min(next, d))));
      offset.assign(uniformFlow(select(nearer, away, offset)));
      key.assign(uniformFlow(select(nearer, id, key)));
      nearest.assign(min(nearest, d));
    };
    // The eight cells on the point's side of its cell along every axis hold the nearest middles
    // most of the time. A group of the other nineteen is visited only where its far side could
    // hold a middle nearer than the second nearest found so far: elsewhere it cannot change the
    // block or its cracks, so the answer is the same as from all 27.
    for (const cy of [0, 1]) for (const cz of [0, 1]) for (const cx of [0, 1]) visit(cx, cy, cz);
    If(farSquared.y.lessThan(next), () => {
      for (const cz of [0, 1]) for (const cx of [0, 1]) visit(cx, 2, cz);
    });
    If(farSquared.x.lessThan(next), () => {
      for (const cy of [0, 1]) for (const cz of [0, 1]) visit(2, cy, cz);
    });
    If(farSquared.z.lessThan(next), () => {
      for (const cy of [0, 1]) for (const cx of [0, 1]) visit(cx, cy, 2);
    });
    If(farSquared.x.add(farSquared.y).lessThan(next), () => {
      for (const cz of [0, 1]) visit(2, 2, cz);
    });
    If(farSquared.y.add(farSquared.z).lessThan(next), () => {
      for (const cx of [0, 1]) visit(cx, 2, 2);
    });
    If(farSquared.x.add(farSquared.z).lessThan(next), () => {
      for (const cy of [0, 1]) visit(2, cy, 2);
    });
    If(farSquared.x.add(farSquared.y).add(farSquared.z).lessThan(next), () => {
      visit(2, 2, 2);
    });
    // Metres to the nearest crack, roughly.
    const toCrack = next.sqrt().sub(nearest.sqrt()).mul(0.5);
    const shade = hash(key.add(uint(STREAM))).mul(0.2).add(0.9);
    const lean = vec3(hash(key.add(uint(2 * STREAM))), hash(key.add(uint(3 * STREAM))), hash(key.add(uint(4 * STREAM)))).sub(0.5);
    // Not every joint has opened (and fewer where `openness` is under 1): where one has not, the blocks either side only
    // differ in shade.
    const opened = smoothstep(0.15, 0.5, turnedNoise(volume, procedural, p.mul(0.23), 0, "x", 19.3)).mul(openness);
    const crack = float(1).sub(smoothstep(0.01, 0.06, toCrack)).mul(opened).mul(mix(float(0.4), float(1), steep));
    // Lichens, in patches from a hand's span to a few metres: pale grey crusts and dark grey films.
    const crust = turnedNoise(volume, procedural, p.mul(0.6), 1, "y", 31.7).add(turnedNoise(volume, procedural, p.mul(1.9), 0, "y", 13.1).mul(0.5));
    const film = turnedNoise(volume, procedural, p.mul(0.45), 2, "z", 57.3).add(turnedNoise(volume, procedural, p.mul(1.5), 1, "w", 5.9).mul(0.5));
    const paleCrust = smoothstep(0.2, 0.5, crust).mul(close);
    const darkFilm = smoothstep(0.25, 0.55, film).mul(close);
    let near: Vec3Node = color.mul(mix(float(1), shade, close));
    near = mix(near, vec3(dot(near, vec3(0.3, 0.5, 0.2))).mul(1.15), paleCrust.mul(0.6));
    near = near.mul(mix(float(1), float(0.5), darkFilm.mul(0.7))).mul(float(1).sub(crack.mul(close).mul(0.6)));
    // Each block's face turned its own way, flat out to its rounded edges, and grooved cracks.
    const relief = dot(offset, lean).mul(0.6).mul(smoothstep(0, 0.3, toCrack)).sub(crack.mul(0.12)).mul(close).mul(steep);
    result.assign(vec4(near, relief));
  });
  return result;
});

/*
 * Much of the rock's detail fades out as a pixel grows (each term below is multiplied by a
 * fade that reaches zero at some size of pixel), and the summit's cap of trees fades in. Each
 * of these functions works its terms out only where they are not faded to nothing, so a pixel
 * pays for the detail it shows rather than working all of it out and multiplying most of it
 * by zero. They are functions of their own, with everything they need handed in, so that
 * nothing they use is first worked out inside one of their branches (it would then be worked
 * out again outside it).
 */

/** The weathered surface seen close, at a point of the rock and a size of pixel (metres): lumps, pits, grain and, from the bedding height, laminations, each faded out as in createRockMaterial. Made for a noise volume (see turnedNoise). */
const rockSurfaceFor = (volume: THREE.Data3DTexture, procedural: boolean) => Fn(
  ([p, bedY, footprint]: [Vec3Node, FloatNode, FloatNode]) => {
    const detail = vec4(0, 0, 0, 0).toVar();
    If(footprint.lessThan(1.6), () => {
      detail.x.assign(turnedNoise(volume, procedural, p.mul(0.9), 0, "w", 0).mul(float(1).sub(smoothstep(0.3, 1.6, footprint))));
      If(footprint.lessThan(0.7), () => {
        detail.y.assign(turnedFineNoise(volume, procedural, p.mul(2.6), 2.6, 1, "x", 4.1, footprint).mul(float(1).sub(smoothstep(0.12, 0.7, footprint))));
        If(footprint.lessThan(0.5), () => {
          detail.w.assign(turnedNoise(volume, procedural, vec3(p.x.mul(0.05), bedY.mul(2.4), p.z.mul(0.05)), 2, "y", 0).mul(float(1).sub(smoothstep(0.1, 0.5, footprint))));
          If(footprint.lessThan(0.3), () => {
            detail.z.assign(turnedFineNoise(volume, procedural, p.mul(7.5), 7.5, 0, "z", 0, footprint).mul(float(1).sub(smoothstep(0.05, 0.3, footprint))));
          });
        });
      });
    });
    return detail;
  },
  { p: "vec3", bedY: "float", footprint: "float", return: "vec4" },
);

/**
 * More of the rock's detail at a point and a size of pixel: whether each of the two sets of
 * bedding lines is broken there (x and y, worked out only where the lines are sharp enough to
 * show), the upright ribs between the runnels (z) and the broad relief (w), faded out as in
 * createRockMaterial. Made for a noise volume (see turnedNoise).
 */
const rockReliefFor = (volume: THREE.Data3DTexture, procedural: boolean) => Fn(
  ([p, footprint]: [Vec3Node, FloatNode]) => {
    const detail = vec4(0, 0, 0, 0).toVar();
    If(footprint.lessThan(2), () => {
      detail.w.assign(turnedNoise(volume, procedural, p.mul(0.45), 1, "w", 0).mul(0.12).mul(float(1).sub(smoothstep(0.5, 2, footprint))));
      If(footprint.lessThan(1.4), () => {
        detail.z.assign(turnedNoise(volume, procedural, vec3(p.x.mul(0.85), p.y.mul(0.06), p.z.mul(0.85)), 1, "z", 0).mul(float(1).sub(smoothstep(0.3, 1.4, footprint))));
        If(footprint.lessThan(1.1), () => {
          detail.x.assign(smoothstep(-0.2, 0.4, turnedNoise(volume, procedural, vec3(p.x.mul(0.07), p.y.mul(0.3), p.z.mul(0.07)), 2, "x", 0)));
          detail.y.assign(smoothstep(-0.35, 0.25, turnedNoise(volume, procedural, vec3(p.x.mul(0.05), p.y.mul(0.21), p.z.mul(0.05)), 0, "z", 17.7)));
        });
      });
    });
    return detail;
  },
  { p: "vec3", footprint: "float", return: "vec4" },
);

/** The open joints at a point of the rock, as in createRockMaterial but before they are kept to the steep faces, faded out by the size of a pixel. Made for a noise volume. */
const rockJointsFor = (volume: THREE.Data3DTexture) => Fn(
  ([p, shift, footprint]: [Vec3Node, FloatNode, FloatNode]) => {
    const joint = float(0).toVar();
    If(footprint.lessThan(1.2), () => {
      const cells = worley2Pair(p.xz.div(5.6).add(shift));
      const toJoint = cells.y.sqrt().sub(cells.x.sqrt());
      const open = smoothstep(0.05, 0.5, volumeNoise(volume, vec3(p.x.mul(0.11), p.y.mul(0.045), p.z.mul(0.11)).add(3.1)).z);
      joint.assign(float(1).sub(smoothstep(0.012, 0.085, toJoint)).mul(open).mul(float(1).sub(smoothstep(0.3, 1.2, footprint))));
    });
    return joint;
  },
  { p: "vec3", shift: "float", footprint: "float", return: "float" },
);

/**
 * What the far rock is painted with, where a pixel is large enough for any of it to show: the
 * strips of plants down the walls (x), the noise of the summit cap's ragged line (y), and of
 * the stands of trees on ledges (z, w). Each is worked out only where it can make a difference
 * (`strips`, `cap` and `ledges` are 1 there, see createRockMaterial), and left at 0 elsewhere,
 * which there gives the same colour: most of a far wall needs none of them. Made for a noise
 * volume.
 */
const rockFarFor = (volume: THREE.Data3DTexture) => Fn(
  ([p, footprint, strips, cap, ledges]: [Vec3Node, FloatNode, FloatNode, FloatNode, FloatNode]) => {
    const far = vec4(0, 0, 0, 0).toVar();
    If(footprint.greaterThan(SUMMIT_FAR[0]), () => {
      If(strips.greaterThan(0.5), () => {
        far.x.assign(smoothstep(0.05, 0.55, volumeNoise(volume, vec3(p.x.mul(0.06), p.y.mul(0.007), p.z.mul(0.06)).add(41.3)).y));
      });
      If(cap.greaterThan(0.5), () => {
        far.y.assign(volumeNoise(volume, p.mul(0.035).add(5.1)).z);
      });
      If(ledges.greaterThan(0.5), () => {
        far.z.assign(volumeNoise(volume, p.mul(0.045).add(3.3)).w);
        far.w.assign(volumeNoise(volume, p.mul(0.012).add(8.9)).x);
      });
    });
    return far;
  },
  { p: "vec3", footprint: "float", strips: "float", cap: "float", ledges: "float", return: "vec4" },
);

/** How far apart the treetops on a far summit's cap are (see rockTreetopsFor): Worley cells this many metres across. */
const TREETOP = 5.5;
/** Which of the TURNS the treetops are read through, so that their repeat every WORLEY_PERIOD cells (88 m) does not run along the world's axes. */
const TREETOP_TURN = 0;

/**
 * The summit cap's treetops (x, lit on top and dark between) and stands of lighter and darker
 * green (y), worked out only where the cap shows (`summit` above 0): elsewhere the cap's colour
 * is mixed in by nothing, so it need not be known.
 *
 * The treetops are read from the Worley volume everywhere, not worked out in full (eight cells
 * or more hashed and measured a pixel, on about a third of the rock in view from the main view
 * and in flight). They only colour the cap, which shows only where a pixel spans 30 cm or more
 * (SUMMIT_FAR), and there a texel (69 cm of treetops) rounds the creases between them off by too
 * little to see: drawn either way the caps differ by a few levels on a few hundred pixels. Made
 * for the noise volume and the Worley volume.
 */
const rockTreetopsFor = (volume: THREE.Data3DTexture, worley: THREE.Data3DTexture) => Fn(
  ([p, summit]: [Vec3Node, FloatNode]) => {
    const tops = vec2(0, 0).toVar();
    If(summit.greaterThan(0), () => {
      const toTop = worleyVolumeNoise(worley, turned(p.div(TREETOP), TREETOP_TURN));
      tops.assign(vec2(smoothstep(0.15, 0.85, float(1).sub(toTop)), volumeNoise(volume, p.mul(0.05).add(2.7)).x.mul(0.12)));
    });
    return tops;
  },
  { p: "vec3", summit: "float", return: "vec2" },
);

/**
 * Sandstone: quartz sandstone that weathers from pale grey to warm tan. The beds
 * are thin, a couple of metres each, and every one has rounded off a little, so a
 * wall reads as a stack of blocks; joints run down the walls and step sideways
 * from bed to bed, and water stains streak them. Moss grows wherever plants are
 * close by.
 *
 * `noise` holds the scenery's noise volumes (shared by all rock materials): the noise of the
 * rock's large features, tens of metres to hundreds across, is read from the Perlin one rather
 * than worked out at every pixel, which is several times cheaper. Its pattern repeats every few
 * hundred metres, which no wall is wide enough to show, and neighbouring pixels read the same few
 * texels. The middle-sized and fine noise, from a hand's span to a few metres across, is worked
 * out at every pixel (noise3): read from the volume instead (the `volume` option), the rock drew
 * 2.5 to 2.9 ms slower a frame on Caden's Mac, in the main view and in flight. The treetops on
 * far summits are read from the Worley one (see rockTreetopsFor).
 */
export function createRockMaterial(noise: SceneryNoise, options: RockOptions = {}): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.93, metalness: 0 });
  const volume = noise.volume;
  const procedural = !(options.volume ?? false);
  const closeRock = closeRockFor(volume, procedural);
  const rockRelief = rockReliefFor(volume, procedural);
  const rockSurface = rockSurfaceFor(volume, procedural);
  const rockJoints = rockJointsFor(volume);
  const rockFar = rockFarFor(volume);
  const rockTreetops = rockTreetopsFor(volume, noise.worley);
  const p = positionWorld;
  const occlusion = baked.r;
  const sky = baked.g;
  const cover = baked.b;
  const tint = attribute("tint", "float");
  // 1 on the gate's mountain, grey limestone, fading to 0 on the sandstone round it (GATE_ROCK).
  const limestone = float(1).sub(smoothstep(GATE_ROCK[0], GATE_ROCK[1], p.xz.sub(vec2(CENTRE[0], CENTRE[1])).length()));
  const footprint = pixelFootprint();
  const steep = float(1).sub(smoothstep(0.25, 0.7, normalWorld.y.abs()));
  // The same by the rock's own shape. normalWorld is the bumped normal, which needs all of the
  // relief below: worked out inside the close rock's branch, it would be worked out there a
  // second time.
  const steepShape = float(1).sub(smoothstep(0.25, 0.7, normalWorldGeometry.y.abs()));

  // Bedding: beds of uneven thickness, each a slightly different tone, with a thin dark
  // line along some of the bedding planes. The planes undulate, and the lines come and go
  // along the wall, as they do where a bed is welded to the next.
  const bedY = p.y.add(volumeNoise(volume, p.mul(0.021)).x.mul(2.6));
  const bedA = bedY.div(BED_THIN);
  const bedB = bedY.div(BED_THICK).add(0.31);
  const bedTone = hash(floor(bedA).add(2000)).mul(0.04).add(hash(floor(bedB).add(5000)).mul(0.06)).add(0.95);
  const toPlaneA = fract(bedA).sub(0.5).abs().oneMinus().sub(0.5).mul(BED_THIN); // metres to the nearest plane
  const toPlaneB = fract(bedB).sub(0.5).abs().oneMinus().sub(0.5).mul(BED_THICK);
  const relieved = rockRelief(p, footprint);
  const broken = relieved.x;
  const sharp = float(1).sub(smoothstep(0.25, 1.1, footprint));
  const brokenToo = relieved.y;
  const bedLine = max(float(1).sub(smoothstep(0.03, 0.2, toPlaneA)).mul(broken).mul(0.55), float(1).sub(smoothstep(0.05, 0.35, toPlaneB)).mul(brokenToo).mul(0.85)).mul(sharp);
  // Each thin bed bulges between its two planes: rounded, like a cushion.
  const cushion = fract(bedA).mul(fract(bedA).oneMinus()).mul(4).mul(steep).mul(sharp);
  // Thinner laminations inside the beds, and (see below) the weathered surface.
  const surface = rockSurface(p, bedY, footprint);
  const lamina = surface.w;

  // Joints: seen from above the rock is split into cells a few metres across, and the
  // edge of a cell runs straight down a wall as a crack. Every few beds the cells shift,
  // so a crack runs for a dozen metres and then steps sideways. Not every joint is open.
  const jointShift = hash(floor(bedB.div(3)).add(900)).mul(7.3);
  const joint = rockJoints(p, jointShift, footprint).mul(steep);

  // Water stains: dark streaks that run down the steep faces, narrow ones and broad ones.
  // They are the strongest pattern on a wall seen from afar, and they run up and down: the
  // walls read as upright, not as stacked layers.
  const streak = smoothstep(0.05, 0.6, turnedNoise(volume, procedural, vec3(p.x.mul(0.42), p.y.mul(0.03), p.z.mul(0.42)), 0, "y", 0));
  const broad = smoothstep(0.1, 0.75, volumeNoise(volume, vec3(p.x.mul(0.11), p.y.mul(0.009), p.z.mul(0.11)).add(23.1)).x);
  const wash = volumeNoise(volume, vec3(p.x.mul(0.13), p.y.mul(0.012), p.z.mul(0.13)).add(11.3)).y.mul(0.5).add(0.5);

  // The weathered surface, seen close: lumps a metre across, pits the size of a hand's
  // span, and grain. Each fades out where a pixel covers more than the feature.
  const lumps = surface.x;
  const pits = surface.y;
  const grain = surface.z;

  // The colour of the stone: pale where it is freshly broken, tan where it has weathered,
  // in big blotches, in washes down the wall and in patches a few metres across.
  const blotch = volumeNoise(volume, p.mul(0.033)).y.mul(0.5).add(0.5);
  const patch = turnedNoise(volume, procedural, p.mul(0.3), 2, "w", 9.7).mul(0.5).add(0.5);
  const fresh = clamp(blotch.mul(0.5).add(wash.mul(0.4)).add(patch.mul(0.4)).add(tint.sub(0.5).mul(0.5)).sub(0.15), 0, 1);
  let color: Vec3Node = mix(mix(rgb(palette.rockDark), rgb(LIMESTONE.dark), limestone), mix(rgb(palette.rockLight), rgb(LIMESTONE.light), limestone), fresh);
  color = color.mul(bedTone).mul(lamina.mul(0.05).add(1)).mul(pits.mul(0.12).add(grain.mul(0.07)).add(1));

  // Rust-coloured patches where iron has leached out, here and there.
  const iron = smoothstep(0.3, 0.8, volumeNoise(volume, p.mul(vec3(0.045, 0.02, 0.045)).add(7.3)).z);
  color = mix(color, rgb(palette.rockIron), iron.mul(0.3));

  // Seen close, the blocks, their cracks and the lichens (see BLOCK).
  const close = float(1).sub(smoothstep(BLOCK_SEEN[0], BLOCK_SEEN[1], footprint));
  // On the limestone few blocks are split along their edges: it breaks in the upright fractures below instead.
  const seenClose = options.noClose ? vec4(color, 0) : closeRock(p, close, steepShape, color, float(1).sub(limestone.mul(0.85)));
  color = seenClose.xyz;

  // The limestone's fractures: cracks that run up and down its walls, a few big ones that go on for tens of metres and
  // many small ones between, where a noise stretched upright crosses zero. Its sampling point is jostled by a coarser
  // noise, so that each crack jags from side to side as rock breaks, and each opens and closes along its length and is
  // wider in places, so that no crack shows as the closed loop the noise's zero line makes. A crack widens to a pixel
  // where it would be narrower, and pales as it widens, so that a wall keeps the same darkness from near and far.
  // Worked out on the limestone only: elsewhere the rock skips its four reads of the noise.
  const fractures = Fn(() => {
    const found = float(0).toVar();
    If(limestone.greaterThan(0.001), () => {
      const [bigAcross, bigUp, bigWidth] = FRACTURES.big;
      const [smallAcross, smallUp, smallWidth] = FRACTURES.small;
      const lay = volumeNoise(volume, vec3(p.x.mul(bigAcross * 1.7), p.y.mul(bigUp * 12), p.z.mul(bigAcross * 1.7)).add(63.1));
      const jag = volumeNoise(volume, p.mul(smallAcross * 1.3).add(5.3));
      const big = volumeNoise(volume, vec3(p.x.mul(bigAcross), p.y.mul(bigUp), p.z.mul(bigAcross)).add(41.7).add(vec3(lay.x, 0, lay.y).mul(0.35)).add(vec3(jag.x, 0, jag.y).mul(0.05))).x.abs();
      const small = volumeNoise(volume, vec3(p.x.mul(smallAcross), p.y.mul(smallUp), p.z.mul(smallAcross)).add(17.3).add(vec3(jag.x, 0, jag.y).mul(0.3))).y.abs();
      const line = (n: FloatNode, frequency: number, width: FloatNode, strength: FloatNode) => {
        const half = width.mul(frequency / 2);
        const seen = max(half, footprint.mul(frequency * 0.75));
        return float(1).sub(smoothstep(0, seen, n)).mul(half.div(seen)).mul(strength);
      };
      const bigOpen = smoothstep(-0.15, 0.25, lay.z);
      const smallOpen = smoothstep(-0.05, 0.3, jag.z).mul(0.7);
      found.assign(line(big, bigAcross, lay.w.mul(0.6).add(1).mul(bigWidth), bigOpen).add(line(small, smallAcross, jag.w.mul(0.6).add(1).mul(smallWidth), smallOpen)));
    });
    return found;
  })()
    .mul(limestone)
    .mul(steep);

  // Water seeps out of a bedding crack and darkens the top of the bed below it, and the
  // flat tops, where rain sits, weather to a darker grey.
  const seep = float(1).sub(smoothstep(0, 0.7, fract(bedA).oneMinus().mul(BED_THIN))).mul(broken).mul(steep).mul(sharp);
  const upward = smoothstep(0.35, 0.8, normalWorld.y);
  const stain = streak
    .mul(0.3)
    .add(broad.mul(0.18))
    .mul(steep)
    .add(bedLine.mul(0.16))
    .add(joint.mul(0.8))
    .add(seep.mul(streak.mul(0.3).add(0.04)))
    .add(upward.mul(0.16))
    .add(fractures.mul(0.55));
  // On the limestone the stains run darker and stronger, as they do down Tianmen's walls.
  color = mix(color, mix(rgb(palette.rockStain), rgb(LIMESTONE.stain), limestone), clamp(stain.mul(limestone.mul(0.5).add(1)), 0, 0.85));

  // Moss and leaf litter near plants, on shaded upward-facing rock, and here and there in the joints.
  const moss = clamp(cover.mul(0.3).add(upward.mul(float(1).sub(occlusion)).mul(cover.mul(0.7).add(0.12))).add(joint.mul(blotch).mul(0.4)), 0, 1);
  color = mix(color, rgb(palette.rockMoss), moss.mul(0.85));

  // From afar the coarse levels of a pillar's plants leave out the small shrubs on its walls
  // (see tools/worldgen), and the rock where they grew would show bare. There the plants'
  // cover is painted on as dark foliage instead, so a far tower keeps its streaks of green.
  // Only where the cover is thick: the coarse levels' large triangles spread the thin cover at
  // the edge of the plants far down the walls, which would paint whole cliffs dark. And on the
  // walls only in strips that run down them: across the valley the photos show pale towers
  // with a cap of trees and streaks of green, not dark green towers.
  //
  // From afar a pillar's summit also reads as a cap of trees: those on its top and its highest
  // ledges crowd together, and more hang down the walls in strips below. The coarse levels
  // keep few of them (their summits simplify to points), so a far tower would show bare rock
  // to its tip. There the top of the rock is painted as treetops: the top part of the
  // pillar's height (the baked shapes run from -1 at the foot to 1 at the top), down to a
  // ragged line that drops where a strip of trees runs down a wall, and stands of trees on
  // the ledges and other upward faces above the lowest third of the pillar.
  //
  // The noises below the cap line and on the ledges only matter where they can move it there:
  // the cap line never drops below SUMMIT_CAP less its noise's reach and a full strip, and a
  // ledge needs a face turned up past what its noise can lift (the noise stays within about
  // -1 to 1; NOISE_REACH leaves room). Elsewhere they are left out (see rockFar).
  const height = positionGeometry.y;
  const capZone = height.greaterThan(SUMMIT_CAP - 0.08 * NOISE_REACH - 0.25);
  const ledgeZone = height.greaterThan(-0.4).and(normalWorld.y.greaterThan(0.3 - 0.3 * NOISE_REACH));
  const thickCover = cover.greaterThan(0.55).and(footprint.greaterThan(0.4));
  const far = rockFar(p, footprint, float(capZone.or(thickCover)), float(capZone), float(ledgeZone));
  const strips = far.x;
  const farPlants = smoothstep(0.55, 0.9, cover).mul(mix(strips, float(1), upward)).mul(smoothstep(0.4, 0.9, footprint));
  color = mix(color, mix(rgb(palette.leafDark), rgb(palette.leafMid), 0.6), farPlants.mul(0.9));

  const capLine = float(SUMMIT_CAP).add(far.y.mul(0.08)).sub(strips.mul(0.25));
  // On the ledges the trees stand in stands with bare rock between, and their edge runs across
  // the faces of the coarse levels rather than along them: by face alone, whole triangles of a
  // far massif turned green.
  const ledges = smoothstep(0.3, 0.75, normalWorld.y.add(far.z.mul(0.3))).mul(smoothstep(-0.25, 0.25, far.w));
  const summit = max(smoothstep(capLine, capLine.add(0.06), height), ledges.mul(smoothstep(-0.4, -0.1, height))).mul(smoothstep(SUMMIT_FAR[0], SUMMIT_FAR[1], footprint));
  // Each treetop lit on top and dark in the gaps between, a few metres across, in stands of lighter and darker green.
  const tops = rockTreetops(p, summit);
  const treetops = tops.x;
  const stand = tops.y;
  const capColor = mix(rgb(palette.leafMid), rgb(palette.leafLight), clamp(treetops.mul(0.3).add(0.12).add(stand), 0, 1)).mul(mix(float(0.55), float(1), treetops));

  // The cliffs along the rim face into the valley, most of them away from the light, and are
  // only ever seen across a kilometre or more of hazy air, with the bright mist below them
  // lighting their feet: in shade they read as pale grey walls, not as dark cut-outs against
  // the hills. So there the shade and the dirt in the crevices are lifted; on the gate's mountain,
  // whose cliffs are seen from the plaza under them, only a little (GATE_ROCK).
  const rim = smoothstep(RIM_CLIFFS[0], RIM_CLIFFS[1], p.xz.length()).mul(float(1).sub(limestone.mul(1 - GATE_RIM)));
  // Dirt gathers in crevices.
  // (The cap of trees on a far summit is not darkened so: its own gaps are its shade.)
  material.colorNode = mix(color.mul(mix(float(0.45), float(1), max(occlusion, rim.mul(0.6)))), capColor, summit.mul(0.95));
  material.aoNode = mix(float(0.35), float(1), occlusion).mul(mix(float(0.5), float(1), sky)).mul(float(1).sub(rim.mul(0.55))).add(rim.mul(0.55));
  material.roughnessNode = float(0.93);

  // Relief: joints and bedding planes are grooves and each bed a cushion between them;
  // upright ribs between the runnels, fine ribs along the laminations, and grain.
  const ribs = relieved.z.mul(steep);
  const relief = joint
    .mul(-0.4)
    .sub(fractures.mul(0.5))
    .add(bedLine.mul(-0.1))
    .add(cushion.mul(0.05))
    .add(ribs.mul(0.12))
    .add(lamina.mul(0.03))
    .add(lumps.mul(0.2))
    .add(pits.mul(0.085))
    .add(grain.mul(0.02))
    .add(relieved.w);
  if (!options.noRelief && !options.litOnly) material.normalNode = bumpNormal(relief.add(seenClose.w));
  if (options.litOnly) material.colorNode = mix(rgb(palette.rockDark), rgb(palette.rockLight), 0.5).mul(mix(float(0.45), float(1), occlusion));

  // The same rock with parts of it left out or worked out another way, for the frame study to
  // time against it (see RockOptions): made when first asked for, kept, and freed with it.
  const variants = new Map<RockVariant, THREE.MeshStandardNodeMaterial>();
  const variantOf = (name: RockVariant): THREE.MeshStandardNodeMaterial => {
    let variant = variants.get(name);
    if (!variant) {
      variant = createRockMaterial(noise, { [name]: true });
      variant.name = `rock (${name})`;
      variant.maskNode = material.maskNode;
      variants.set(name, variant);
    }
    return variant;
  };
  material.userData.rockVariant = variantOf;
  const study: StudyVariants = {
    part: "rock",
    ways: ROCK_WAYS,
    get: (name) => (ROCK_WAYS.some((way) => way.name === name) ? variantOf(name as RockVariant) : undefined),
  };
  material.userData.studyVariants = study;
  material.addEventListener("dispose", () => {
    for (const variant of variants.values()) variant.dispose();
    variants.clear();
  });
  return material;
}

/**
 * Ways to draw the rock for the frame study to time it by parts. Each leaves out one thing,
 * so the time it saves is what that thing costs.
 */
export interface RockOptions {
  /** The middle-sized and fine noise read from the noise volume through the TURNS (see turnedNoise), rather than worked out at every pixel. */
  volume?: boolean;
  /** No blocks, cracks or lichens seen close. */
  noClose?: boolean;
  /** No relief: the rock lit by the shape's own normals. */
  noRelief?: boolean;
  /** One colour and the shape's own normals: what lighting the rock costs alone. */
  litOnly?: boolean;
}

/** The name of one of RockOptions, as material.userData.rockVariant(name) takes it to return the rock material drawn that way. */
export type RockVariant = keyof RockOptions;

/** The ways the rock offers the frame study (see StudyVariants), each named as in RockOptions. */
const ROCK_WAYS: readonly { name: RockVariant; label: string }[] = [
  { name: "volume", label: "detail noise read from the noise volume" },
  { name: "noClose", label: "no close-up blocks, cracks or lichens" },
  { name: "noRelief", label: "no relief" },
  { name: "litOnly", label: "one colour, lit" },
];

/**
 * Where the crests of the mountains beyond the rim begin to be raised, and are raised in
 * full, metres from the world centre: past where the plane can fly (it is held inside 2,400 m
 * of the centre) and where crowns grow (none past 2,420 m), which sit on the ground as baked.
 */
const RUGGED = [2700, 3400] as const;

/**
 * How far the ground is raised at a point (only its x and z count), metres: sharp-crested
 * ridges a few hundred metres apart, notched by saddles, larger further out where the
 * ground's mesh is coarser. Zero inside RUGGED's first distance.
 */
function mountainLift(world: Vec3Node): FloatNode {
  const r = world.xz.length();
  const ridge = (scale: number, offset: number) => {
    const n = float(1).sub(abs(mx_noise_float(vec3(world.x.div(scale), offset, world.z.div(scale)))));
    return n.mul(n);
  };
  const near = ridge(280, 0.5).mul(70).add(mx_noise_float(vec3(world.x.div(110), 7.7, world.z.div(110))).mul(12));
  const wide = ridge(900, 3.1).mul(150);
  return near.add(wide.mul(smoothstep(4000, 8000, r))).sub(28).mul(smoothstep(RUGGED[0], RUGGED[1], r));
}

/** Where the cliff blocks of the rim begin, and stand in full, metres from the world centre (the rim line is about 2080 m out). */
const RIM_CLIFFS = [1700, 1950] as const;

/**
 * Tianmen Mountain, which the gate's arch goes through, is grey limestone, not the pale sandstone of the pillars, and
 * from the plaza under it its cliffs are seen from a hundred metres, nearer than any other rock but in flight: grey,
 * darker in their own shade, dark in their crevices and broken by upright fractures, as in the photo the gate is built
 * from. Round the gate's middle (CENTRE, gate.ts) the rock is that limestone out to the first of these, metres, and
 * back to the pillars' stone by the second; and of the lift that rim cliffs get for being seen across the valley
 * (RIM_CLIFFS), which would take the shade out of its crevices, a quarter is left there (GATE_RIM), so that a wall in
 * deep shade beside the walker still shows its stone.
 */
const GATE_ROCK = [170, 260] as const;
const GATE_RIM = 0.25;
/**
 * The limestone's fractures: for the big ones and the small ones, how many there are across a wall and up it (the
 * noise's frequency across and up, per metre) and how wide each is, metres.
 */
const FRACTURES = { big: [0.09, 0.008, 0.3], small: [0.45, 0.04, 0.08] } as const;
/**
 * The limestone's colours (linear): pale where freshly broken, darker where weathered, and its water stains. A little
 * cool, so that under the evening's warm light it reads as grey, not brown.
 */
const LIMESTONE = { light: [0.5, 0.55, 0.61], dark: [0.3, 0.33, 0.38], stain: [0.06, 0.068, 0.078] } as const;

/**
 * Where the mountains beyond the rim begin and are complete, metres from the world centre:
 * the rim line lies about 2080 m out and the mountains rise from 300 m past it
 * (tools/worldgen/lib/terrain.mjs).
 */
const MOUNTAINS = [2250, 3200] as const;

/** Width of the cells that stand for single crowns where the forest is drawn by shading alone, metres. */
const CROWN_CELL = 8.5;

/** The spacing of the groups of crowns the ground shows from further off, metres. */
const GROUP_CELL = 34;

/**
 * Where the crowns past the crown meshes are painted (see PaintedCanopy): how dark the forest
 * is on average, crowns and the gaps between them together, which it keeps where they are
 * too small to draw one by one; and how dark the gaps are when the ground is seen from the
 * side, when the crowns in front hide most of the shade between them (against 0 seen from
 * above: see the crown's own shade).
 */
const PAINTED_MEAN = 0.71;
const PAINTED_GAP_GRAZING = 0.4;
/**
 * The ground between the crowns drawn around the camera, against open forest: seen at a low
 * angle (first) and straight on (second); and how much of the forest's relief it keeps seen
 * straight on. See `under` in createCanopyMaterial.
 */
const UNDER_SHADE = [0.14, 0.28] as const;
const UNDER_RELIEF = 0.6;

/*
 * As for the rock (see rockSurface), the canopy's detail that fades out with distance, and the
 * shading of the far mountains, are worked out only where they show, in functions of their own
 * that are handed everything they need.
 */

/** At a point of the canopy and a size of pixel (metres): its lumps of foliage (x) and its single sprays of leaves (y), each faded out as the pixel grows. Made for a noise volume (see turnedNoise). */
const canopyDetailFor = (volume: THREE.Data3DTexture, procedural: boolean) => Fn(
  ([p, footprint]: [Vec3Node, FloatNode]) => {
    const detail = vec2(0, 0).toVar();
    If(footprint.lessThan(1.4), () => {
      detail.x.assign(turnedNoise(volume, procedural, p.mul(0.78), 2, "x", 5.3).mul(float(1).sub(smoothstep(0.3, 1.4, footprint))));
      If(footprint.lessThan(0.6), () => {
        detail.y.assign(turnedFineNoise(volume, procedural, p.mul(2.6), 2.6, 0, "w", 0, footprint).mul(float(1).sub(smoothstep(0.12, 0.6, footprint))));
      });
    });
    return detail;
  },
  { p: "vec3", footprint: "float", return: "vec2" },
);

/** The canopy's clumps of leaves (see canopyClumps) at a point, faded out as one pixel grows from 0.45 to 2 metres. Made for a Worley volume. */
const fadingClumpsFor = (worley: THREE.Data3DTexture, procedural: boolean) => Fn(
  ([p, footprint]: [Vec3Node, FloatNode]) => {
    const clump = float(0).toVar();
    If(footprint.lessThan(2), () => {
      clump.assign(canopyClumps(worley, procedural, p, footprint).mul(float(1).sub(smoothstep(0.45, 2.0, footprint))));
    });
    return clump;
  },
  { p: "vec3", footprint: "float", return: "float" },
);

/**
 * The far mountains at a point of the ground (only past MOUNTAINS' first distance from the
 * centre): the height of the spurs and gullies the mesh is too coarse for, and of the raised
 * crests (x, metres), and the patches of darker and paler forest across them (y). The patches
 * only tint, so they are read from the noise volume (see turnedNoise); the spurs and gullies
 * shape the light, and a texel of the volume would be metres across there, so they are worked
 * out in full. Made for a noise volume.
 */
const mountainDetailFor = (volume: THREE.Data3DTexture, procedural: boolean) => Fn(
  ([p]: [Vec3Node]) => {
    const detail = vec2(0, 0).toVar();
    If(p.xz.length().greaterThan(MOUNTAINS[0]), () => {
      const far = smoothstep(MOUNTAINS[0], MOUNTAINS[1], p.xz.length());
      // The raised crests start further out still (see mountainLift, which is 0 inside RUGGED).
      const lift = float(0).toVar();
      If(p.xz.length().greaterThan(RUGGED[0]), () => {
        lift.assign(mountainLift(p));
      });
      detail.assign(
        vec2(
          noise3(p.mul(1 / 90)).mul(14).add(noise3(p.mul(1 / 35).add(4.1)).mul(5)).mul(far).add(lift),
          turnedNoise(volume, procedural, p.mul(1 / 420), 0, "z", 0).mul(0.6).add(turnedNoise(volume, procedural, p.mul(1 / 130), 1, "x", 17.3).mul(0.4)),
        ),
      );
    });
    return detail;
  },
  { p: "vec3", return: "vec2" },
);

/** Metres of ground a pixel spans along the line of sight past which the plain ground's single crowns have melted away, and its groups of crowns (see createCanopyMaterial). */
const CROWNS_MELTED = 6;
const GROUPS_MELTED = 24;

/**
 * The single crowns the plain ground is shaded with (see createCanopyMaterial), at a point of
 * it and that point bent as the crowns' grid is bent: each crown's shape there (x, 0 to 1: a
 * dome with a dark gap where it meets its neighbours, its outline broken by lumps of leaves)
 * and its own shade of green (y). Worked out only where `along` (metres of ground a pixel spans
 * along the line of sight) is under CROWNS_MELTED: past that they have melted away and nothing
 * uses them.
 */
const groundCrownsFor = (volume: THREE.Data3DTexture, procedural: boolean) => Fn(
  ([p, bent, along]: [Vec3Node, Vec3Node, FloatNode]) => {
    const crown = vec2(0, 0).toVar();
    If(along.lessThan(CROWNS_MELTED), () => {
      const cells = worley2Pair(bent.xz.div(CROWN_CELL));
      const dome = clamp(float(1).sub(cells.x.mul(cells.x).mul(1.7)), 0, 1);
      const gap = smoothstep(0, 0.85, cells.y.sub(cells.x));
      const lumps = turnedNoise(volume, procedural, p.mul(0.5), 1, "w", 0).mul(0.22);
      crown.x.assign(clamp(dome.mul(mix(float(0.45), float(1), gap)).add(lumps), 0, 1));
      crown.y.assign(turnedNoise(volume, procedural, vec3(p.x.div(CROWN_CELL * 1.6), p.z.div(CROWN_CELL * 1.6), 3.7), 2, "y", 0).mul(0.5).add(0.5));
    });
    return crown;
  },
  { p: "vec3", bent: "vec3", along: "float", return: "vec2" },
);

/**
 * The groups of crowns the plain ground shows further off (see createCanopyMaterial), at a
 * point bent as their grid is bent: a mound of leaves over each group with deep shade around
 * it, 0 to 1. Worked out only where `shown` is 1, the only places anything uses it.
 */
const groundGroups = Fn(
  ([bent, shown]: [Vec3Node, FloatNode]) => {
    const group = float(0).toVar();
    If(shown.greaterThan(0.5), () => {
      const groupCells = worley2Pair(bent.xz.div(GROUP_CELL));
      const groupDome = clamp(float(1).sub(groupCells.x.mul(groupCells.x).mul(1.3)), 0, 1);
      group.assign(groupDome.mul(mix(float(0.3), float(1), smoothstep(0, 0.6, groupCells.y.sub(groupCells.x)))));
    });
    return group;
  },
  { bent: "vec3", shown: "float", return: "float" },
);

/**
 * The shape of the skin of a crown near the camera (see CrownSkin), from a point in its own
 * frame (`at`, offset by its seed) and whether it is a conifer (1) or broadleaf (0): for a
 * broadleaf its head of clumps (x, 1 at a clump's middle) and how far a point is from the
 * cleft between clumps (y); for a conifer where it is within a tier of branches (z). Each kind
 * works out only its own.
 */
const crownShapeFor = (volume: THREE.Data3DTexture, procedural: boolean) => Fn(
  ([at, frame, seed, conifer]: [Vec3Node, Vec3Node, FloatNode, FloatNode]) => {
    const shape = vec3(0, 0, 0).toVar();
    If(conifer.lessThan(0.5), () => {
      // Broadleaf: a head of clumps (the noise gives squared distances, in clumps, to the
      // nearest two clump middles: one less the nearest is a dome over each clump).
      // The clumps are laid out on a bent grid, so that they come in all sizes and shapes rather
      // than as an even honeycomb.
      // The bend: three noises at once, the volume's first three read through a turn (see turnedNoise).
      const bendAt = at.div(HEAD * 1.4);
      const bend = procedural ? noise3v(bendAt) : volumeNoise(volume, turned(bendAt, 0)).xyz;
      const cells = worley3Pair(at.add(bend.mul(HEAD * 0.5)).div(HEAD));
      shape.x.assign(float(1).sub(cells.x));
      shape.y.assign(smoothstep(0, 0.6, cells.y.sub(cells.x)));
    }).Else(() => {
      // Conifer: tiers of branches, each a little higher on one side of the trunk than the
      // other, so they do not read as rings. 0 at a tier's outer foot, rising to 1 just under
      // the foot of the next tier up.
      const toward = frame.xz.div(max(frame.xz.length(), 0.001));
      const rise = frame.y.div(TIER).add(noise3(vec3(toward.x.mul(1.8), toward.y.mul(1.8), seed.mul(31).add(frame.y.mul(0.2)))).mul(0.7));
      shape.z.assign(fract(rise));
    });
    return shape;
  },
  { at: "vec3", frame: "vec3", seed: "float", conifer: "float", return: "vec3" },
);

/** The clusters of leaves on a crown's skin (see LEAF_CLUSTER), from the point in its frame as for crownShape, worked out only where a pixel is small enough for them to show. Made for a noise volume (see turnedNoise). */
const crownClustersFor = (volume: THREE.Data3DTexture, procedural: boolean) => Fn(
  ([at, footprint]: [Vec3Node, FloatNode]) => {
    const clusters = float(0).toVar();
    If(footprint.lessThan(LEAF_CLUSTER_SEEN[1]), () => {
      const leafAt = at.div(LEAF_CLUSTER);
      const large = turnedFineNoise(volume, procedural, leafAt, 1 / LEAF_CLUSTER, 1, "y", 0, footprint);
      const small = turnedFineNoise(volume, procedural, leafAt.mul(2.1), 2.1 / LEAF_CLUSTER, 2, "z", 7.7, footprint);
      clusters.assign(smoothstep(-0.25, 0.35, large.mul(0.65).add(small.mul(0.35))));
    });
    return clusters;
  },
  { at: "vec3", footprint: "float", return: "float" },
);

/**
 * Forest canopy. Used four ways: on the baked crowns of the trees that grow on the
 * pillars, on the detailed ground near the viewpoint, (with `ground`) on the plain
 * ground mesh everywhere else, where the crowns are drawn by shading alone (past the
 * crown meshes, the same crowns painted in their places: see `painted`), and on the
 * crowns that stand on that ground around the camera (see crowns.ts).
 *
 * `noise` holds the scenery's noise volumes. The noise of the canopy's detail, of the crowns'
 * clumps and clusters, of the plain ground's crowns, of the canopy's clumps of leaves and of the
 * forest's patches is worked out at every pixel (see turnedNoise, canopyClumps and forestShade):
 * read from the volumes instead (the `volume` option), the forest drew up to 1 ms slower a frame
 * in flight on Caden's Mac. The large features, the bend of the plain ground's grid of crowns and
 * the shades of their groups, are read from the Perlin one, as neighbouring pixels read the same
 * few texels.
 */
export function createCanopyMaterial(
  noise: SceneryNoise,
  sunDirection: THREE.Vector3,
  sunColor: THREE.Color,
  light: SceneLight,
  options: CanopyOptions = {},
): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.82, metalness: 0 });
  const procedural = !(options.volume ?? false);
  const volume = noise.volume;
  const canopyDetail = canopyDetailFor(volume, procedural);
  const key = foliageKey(light);
  const shade = foliageShade(light);
  if (key) material.setupLightingModel = () => new FoliageLighting(key, null, shade);
  const p = positionWorld;
  const sky = baked.g;
  const footprint = pixelFootprint();
  const sun = uniform(sunDirection);
  const sunTint = uniform(sunColor);

  let occlusion: FloatNode = baked.r;
  // Each tree's own shade of green: baked, or given (the crowns around the camera pick theirs on the GPU).
  let hue: FloatNode = options.hue ?? baked.b;
  let height: FloatNode = float(0);
  const toCamera = normalize(cameraPosition.sub(p));
  // How much ground one pixel spans along the line of sight: across a plain seen at a low
  // angle each pixel covers a long strip, and features shorter than that must melt away or
  // they alias into rows of dots.
  const along = footprint.div(max(dot(normalWorld, toCamera).abs(), 0.12));

  // Where the crowns past the meshes are painted (see PaintedCanopy): how dark the forest is
  // there, crowns and gaps together, and how much of the ground they cover.
  let paintedDepth: FloatNode | null = null;
  let paintedShare: FloatNode = float(0);
  if (options.ground) {
    const groundCrowns = groundCrownsFor(volume, procedural);
    // One crown per cell of a jittered grid: a dome, with a dark gap where it meets its
    // neighbours, its outline broken by lumps of foliage (see groundCrowns). The grid is bent
    // by noise so that no rows show; the bend repeats every 190 m, the crowns do not.
    const bendNoise = volumeNoise(volume, p.mul(0.085));
    const bend = vec3(bendNoise.x, 0, bendNoise.y).mul(3.4);
    // The fades below come out by the ground's own normal, before its relief is added (the
    // relief is shaped by them; three works them out while it works out the relief, and uses
    // them for the colour too). `alongShape` is `along` by that normal, worked out the same
    // way, so that the crowns and the groups are worked out once for both, and wherever those
    // fades let them show (with a hair to spare).
    const alongShape = footprint.div(max(dot(normalViewGeometry.transformNormalByInverseViewMatrix(cameraViewMatrix), toCamera).abs(), 0.12));
    const single = groundCrowns(p, p.add(bend), alongShape.mul(0.999));
    const crown = single.x;
    // Crowns smaller than a pixel melt into an even tone.
    const fade = float(1).sub(smoothstep(1.4, CROWNS_MELTED, along));
    height = crown.mul(4.2).mul(fade);
    occlusion = mix(float(0.7), mix(float(0.5), float(1), smoothstep(0.08, 0.7, crown)), fade);
    // Each crown its own shade of green.
    const shade = single.y;
    hue = mix(hue, shade, fade.mul(0.7));
    // Further off, where single crowns are too small to see, the forest still shows as groups
    // of crowns a few trees across, each a mound of leaves with deep shade around it: without
    // them the valley floor seen from a kilometre away reads as an even lawn. They take over
    // the relief and the shade as the crowns melt, and melt away in turn once a pixel spans a
    // good part of one.
    //
    // They are worked out only where they show (see groundGroups): here once the single
    // crowns begin to melt and until the groups melt in turn, and among the painted crowns
    // (below) where those have melted and the groups have not.
    const groupsHere = alongShape.greaterThan(1.4 * 0.999).and(alongShape.lessThan(GROUPS_MELTED * 1.001));
    const groupsPainted = options.painted && !options.noFarCrowns ? footprint.greaterThan(PAINTED_SEEN[0]).and(footprint.lessThan(GROUPS_MELTED)) : null;
    const group = groundGroups(p.add(bend.mul(3)), float(groupsPainted ? groupsHere.or(groupsPainted) : groupsHere));
    const groups = float(1).sub(fade).mul(float(1).sub(smoothstep(9, GROUPS_MELTED, along)));
    height = height.add(group.mul(9).mul(groups));
    occlusion = mix(occlusion, mix(float(0.42), float(1), smoothstep(0.05, 0.65, group)), groups);
    // The groups' shades of green repeat every 700 m.
    const groupHue = volumeNoise(volume, vec3(p.x.div(GROUP_CELL * 1.3), p.z.div(GROUP_CELL * 1.3), 8.1)).z.mul(0.5).add(0.5);
    hue = mix(hue, groupHue, groups.mul(0.5));

    if (options.painted && !options.noFarCrowns) {
      const painted = options.painted;
      // Each crown's rim softened across a pixel, so that it does not crawl as the camera moves.
      const pixel = max(footprint, 0.01);
      const cover = smoothstep(pixel.mul(-0.5), pixel.mul(0.5), painted.edge);
      // The crowns melt into the forest's average tone once they are only a few pixels across.
      const seen = float(1).sub(smoothstep(PAINTED_SEEN[0], PAINTED_SEEN[1], footprint));
      // Down a crown's sides its leaves are shaded by its neighbours, and the gaps between the
      // crowns are dark all the way down, as under the crowns drawn near the camera.
      const gap = float(1).sub(smoothstep(0.12, 0.5, painted.facing)).mul(PAINTED_GAP_GRAZING);
      const crownShade = mix(gap, painted.lit, cover);
      const crownDepth = mix(float(0.18), float(1), smoothstep(0.05, 0.7, crownShade));
      // Further off the groups of crowns take over, then an even tone: each as dark on average
      // as the crowns with their gaps, so the forest does not brighten into a lawn with distance.
      const groupsSeen = float(1).sub(seen).mul(float(1).sub(smoothstep(9, GROUPS_MELTED, footprint)));
      const groupDepth = mix(float(0.78), float(1.14), smoothstep(0.05, 0.65, group)).mul(PAINTED_MEAN);
      paintedDepth = mix(mix(float(PAINTED_MEAN), groupDepth, groupsSeen), crownDepth, seen);
      paintedShare = painted.share;
      height = mix(height, max(painted.top, 0).mul(seen).add(group.mul(9).mul(groupsSeen)), paintedShare);
      occlusion = mix(occlusion, mix(float(0.75), crownShade, seen), paintedShare);
      hue = mix(hue, mix(mix(baked.b, groupHue, groupsSeen.mul(0.5)), painted.hue, seen.mul(0.85)), paintedShare);
    }
  }

  // Clumps of leaves (a couple of metres across), the lumps they gather into, and single
  // sprays of leaves. Each fades out where a pixel covers more than the feature.
  const clumpFade = float(1).sub(smoothstep(0.45, 2.0, footprint));
  let clump: FloatNode;
  // The relief that shapes the light on the leaves, metres, and how deep in shade between
  // clumps (or under a tier of branches) a point lies, 0 to 1.
  let relief: FloatNode;
  let cleft: FloatNode = float(0);
  let clusterShade: FloatNode = float(1);
  let clusterRelief: FloatNode = float(0);
  if (options.crown) {
    // A crown near the camera (see CrownSkin): its clumps or tiers are laid out in its own
    // frame, so they stay put on it and keep its size.
    const { frame, seed, conifer } = options.crown;
    // Broadleaf: a head of clumps (the noise gives squared distances, in clumps, to the
    // nearest two clump middles: one less the nearest is a dome over each clump).
    // The clumps are laid out on a bent grid, so that they come in all sizes and shapes rather
    // than as an even honeycomb.
    const at = frame.add(seed.mul(vec3(97.3, 41.9, 61.7)));
    // Broadleaf: a head of clumps. Conifer: tiers of branches (see crownShape).
    const shape = crownShapeFor(volume, procedural)(at, frame, seed, conifer);
    const head = shape.x;
    const apart = shape.y;
    const headSeen = float(1).sub(smoothstep(HEAD_SEEN[0], HEAD_SEEN[1], footprint));
    const tier = shape.z;
    const tierSeen = float(1).sub(smoothstep(TIER_SEEN[0], TIER_SEEN[1], footprint));
    clump = mix(head, float(1).sub(tier), conifer).mul(clumpFade);
    relief = mix(head.mul(HEAD_BULGE).mul(headSeen), float(1).sub(tier).mul(TIER_STEP).mul(tierSeen), conifer);
    cleft = mix(float(1).sub(apart).mul(headSeen), smoothstep(0.6, 1, tier).mul(tierSeen), conifer);
    // Over both, the clusters of leaves that the clumps and tiers are made of: lit, with shade in
    // the gaps between them, so that a crown seen from a hundred metres or so shows leaves
    // rather than a smooth skin. Two sizes of noise, so they are not all one size.
    const clusters = crownClustersFor(volume, procedural)(at, footprint);
    const clustersSeen = float(1).sub(smoothstep(LEAF_CLUSTER_SEEN[0], LEAF_CLUSTER_SEEN[1], footprint));
    clusterShade = mix(float(1), mix(float(LEAF_CLUSTER_SHADE), float(1.12), clusters), clustersSeen);
    clusterRelief = clusters.mul(LEAF_CLUSTER_BULGE).mul(clustersSeen);
  } else {
    clump = options.noClumps ? float(0) : fadingClumpsFor(noise.worley, procedural)(p, footprint);
    relief = clump.mul(0.5);
  }
  const fine = canopyDetail(p, footprint);
  const lumps = fine.x;
  const leaf = fine.y;
  // Patches of different species or age across the forest. They are tens of metres across, far
  // larger than the triangles of the trees' meshes, so there they are worked out at the corners
  // of each triangle and blended across it, which comes out the same and spares every pixel a
  // noise. The ground's mesh is too coarse for that.
  const shadeFrom = procedural ? undefined : volume;
  const stand = options.ground ? forestShade(p, shadeFrom) : vertexStage(forestShade(p, shadeFrom));

  const tone = clamp(hue.mul(0.62).add(stand.mul(0.26)).add(clump.sub(0.45).mul(0.42)).add(leaf.mul(0.14)), 0, 1);
  let color: Vec3Node = mix(rgb(palette.leafDark), rgb(palette.leafMid), smoothstep(0, 0.55, tone));
  color = mix(color, rgb(palette.leafLight), smoothstep(0.5, 1, tone).mul(0.8));
  // The gaps between crowns, and between clumps of leaves, are dark all the way down.
  const shadeDepth = mix(float(0.18), float(1), smoothstep(0.05, 0.7, occlusion));
  const depth = (paintedDepth ? mix(shadeDepth, paintedDepth, paintedShare) : shadeDepth)
    .mul(mix(float(1), smoothstep(0.1, 0.6, clump), clumpFade.mul(0.6)))
    .mul(float(1).sub(cleft.mul(CLEFT_SHADE)))
    .mul(clusterShade);
  color = color.mul(depth);
  // Where crowns stand on the ground around the camera (see crowns.ts), what shows of the
  // ground between them is the deep shade beneath a closed canopy, dark and smooth: lit as
  // open ground it showed the crowns as bushes dotted over a lawn. That holds where it is seen
  // at a low angle, between crowns that hide all but slivers of it. Seen straight on (a slope
  // facing the camera, or from overhead) whole gaps show, and black they read as holes in
  // the forest: there it is the undergrowth in the crowns' shade, darker than they are but
  // leafy, with some of the forest's relief.
  const under = options.under ?? float(0);
  if (options.under) {
    const straightOn = smoothstep(0.35, 0.85, dot(normalWorld, toCamera).abs());
    color = color.mul(mix(float(1), mix(float(UNDER_SHADE[0]), float(UNDER_SHADE[1]), straightOn), under));
    height = height.mul(float(1).sub(under.mul(float(1).sub(straightOn.mul(UNDER_RELIEF)))));
  }
  // Where cards of leaves cover a crown (see crowns.ts), its skin is the dark foliage deep
  // inside, seen between the sprays: smoother and duller than the outside of a crown.
  const inner = options.inner ?? float(0);
  if (options.inner) color = color.mul(mix(float(1), float(0.16), inner));
  // The mountains beyond the rim (the ground mesh past MOUNTAINS metres from the centre).
  const far = options.ground ? smoothstep(MOUNTAINS[0], MOUNTAINS[1], p.xz.length()) : float(0);
  const mountains = options.ground ? mountainDetailFor(volume, procedural)(p) : null;
  if (mountains) {
    // Spurs and gullies too small for the baked ground's mesh are shaded in, and the crests
    // raised out past where the plane flies (see mountainLift) are shaded as they stand.
    height = height.add(mountains.x);
  }
  // Leaves tilt every way: roughen the normal at crown, clump and leaf scale. The baked
  // normals follow each crown as a whole, so the clumps here are what break up its light.
  const detail = float(1).sub(under.mul(0.7)).sub(inner.mul(0.5));
  const shading = bumpNormal(height.add(relief.add(lumps.mul(0.28)).add(leaf.mul(0.12)).add(clusterRelief).mul(detail)));
  if (mountains) {
    // They stand against the light, seen through miles of air. The light that brightens the
    // faces toward the camera in the valley (see lightAzimuth in the look) would show them as
    // sunlit meadow; instead their forest is shaded by the real sun low in the sky: slopes
    // turned away from it read dark and grey-green, and the faces toward it catch the light,
    // which is what shows their ridges and spurs.
    const sunward = clamp(dot(transformDirection(shading, cameraWorldMatrix), sun), 0, 1);
    const grey = dot(color, vec3(0.2126, 0.7152, 0.0722));
    // Seen from miles off a forested mountain is not one even colour: darker stands and
    // gullies, paler ridges and clearings, at the scale of a few hundred metres.
    const patches = mountains.y;
    color = mix(color, vec3(grey).mul(vec3(0.82, 1.0, 0.74)).mul(mix(float(0.24), float(0.9), sunward)).mul(patches.mul(0.32).add(1)), far.mul(0.9));
  }
  color = shadedLeaves(color, shade);
  material.colorNode = color;
  material.aoNode = mix(float(0.3), float(1), occlusion).mul(mix(float(0.5), float(1), sky));
  // Leaves are waxy: where they face between the sun and the eye they shine, and those
  // glints are the brightest, palest spots in a sunlit crown. On the ground drawn by shading
  // alone, crowns too small to see would each still catch a glint, in rows of white dots:
  // there the forest turns matt as its crowns melt away. Nothing shines in the shade under
  // the crowns or deep inside them.
  material.roughnessNode = options.ground
    ? mix(mix(float(0.55), float(0.92), smoothstep(1, 4, along)), float(0.95), under)
    : mix(float(0.55), float(1), inner);

  material.normalNode = shading;
  if (options.ground) {
    // Out past where the plane can fly, the mountains' crests are raised into ridges and
    // notched by saddles (see mountainLift), so the skyline is broken, not smooth.
    material.positionNode = positionLocal.add(modelWorldMatrixInverse.mul(vec4(0, mountainLift(modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz), 0, 0)).xyz);
  }

  // Light through the leaves: bright yellow-green when the sun is behind the crown. On the
  // plain ground it belongs to the crowns drawn there, and goes as they melt away.
  const through = pow(clamp(dot(toCamera.negate(), sun), 0, 1), 2).mul(options.ground ? float(1).sub(smoothstep(1.5, 6, along)) : float(1));
  const rim = float(1).sub(clamp(dot(normalWorld, toCamera), 0, 1));
  const lit = smoothstep(0.2, 0.8, sky);
  const glow = rgb(palette.leafLight)
    .mul(sunTint)
    .mul(through.mul(rim.mul(0.8).add(0.2)).mul(lit).mul(options.ground ? float(0.5).mul(float(1).sub(far)) : float(options.glow ?? 1.6)).mul(float(1).sub(inner.mul(0.7))));
  const transmitted = leafTransmission(color, normalWorld, light, lit.mul(smoothstep(0.2, 0.8, occlusion)));
  // Where the sun is hidden from the leaves (see SceneLight.shade) they do not glow with it, and let through only
  // what of the direct light reaches them.
  material.emissiveNode = (shade ? glow.mul(shade).add(transmitted.mul(directShare(shade))) : glow.add(transmitted)).mul(float(1).sub(under));

  // Other ways to draw it, for the frame study to time parts of it (see CanopyOptions): made
  // when first asked for, kept, and freed with it.
  if (options.study) {
    const ways = [
      { name: "volume", label: "detail noise read from the noise volumes" },
      options.ground ? { name: "noFarCrowns", label: "no painted far crowns" } : { name: "noClumps", label: "no clumps of leaves" },
    ];
    const variants = new Map<string, THREE.MeshStandardNodeMaterial>();
    const study: StudyVariants = {
      part: options.study,
      ways,
      get(name) {
        if (!ways.some((way) => way.name === name)) return undefined;
        let variant = variants.get(name);
        if (!variant) {
          variant = createCanopyMaterial(noise, sunDirection, sunColor, light, { ...options, study: undefined, [name]: true });
          variant.name = `${options.study} (${name})`;
          // The copy for pillars changing detail level keeps its mask (set after this returns).
          variant.maskNode = material.maskNode;
          variant.positionNode = material.positionNode;
          variants.set(name, variant);
        }
        return variant;
      },
    };
    material.userData.studyVariants = study;
    material.addEventListener("dispose", () => {
      for (const variant of variants.values()) variant.dispose();
      variants.clear();
    });
  }
  return material;
}

/**
 * Where the cut-out parts of the scenery (the cards of leaves, and pillars part way through
 * changing detail level, drawn in a share of the pixels) come in the order things are drawn
 * (three draws a lower renderOrder first): after all the solid scenery. A graphics chip that
 * works out which pixels are hidden before shading any (as Apple's do) cannot do that for a
 * cut-out until it has shaded it, so cut-outs cost least drawn last: by then the solid things
 * in front of them are known, and their hidden parts (a card behind its own crown or plant, or
 * anything behind a nearer pillar) are not shaded at all. The picture is the same in any order.
 */
export const CUT_OUT_ORDER = 1;

/** The scenery's noise volumes: Perlin noise (createNoise3Volume) and Worley noise (createWorleyVolume). */
export interface SceneryNoise {
  volume: THREE.Data3DTexture;
  worley: THREE.Data3DTexture;
}

/** How createCanopyMaterial draws the canopy. */
export interface CanopyOptions {
  /** The plain ground mesh (see createCanopyMaterial). */
  ground?: boolean;
  hue?: FloatNode;
  under?: FloatNode;
  inner?: FloatNode;
  glow?: number;
  painted?: PaintedCanopy;
  crown?: CrownSkin;
  /** Offer the frame study other ways to draw it, as this part of the scenery (see StudyVariants in sim/core/types.ts). */
  study?: string;
  /** For the frame study: the detail noise, the clumps of leaves and the forest's patches read from the noise volumes (see turnedNoise, canopyClumps and forestShade), rather than worked out at every pixel. */
  volume?: boolean;
  /** For the frame study: no clumps of leaves on the baked canopy. */
  noClumps?: boolean;
  /** For the frame study: on the plain ground, no crowns painted past the crown meshes. */
  noFarCrowns?: boolean;
}
