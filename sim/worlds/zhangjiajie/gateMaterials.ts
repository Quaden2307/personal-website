import * as THREE from "three/webgpu";
import { abs, attribute, cameraPosition, clamp, cos, dFdx, dFdy, diffuseColor, dot, float, floor, fract, hash, length, max, min, mix, normalGeometry, normalWorldGeometry, positionLocal, positionWorld, pow, reflect, smoothstep, step, texture, vec2, vec3 } from "three/tsl";
import { noise3 } from "../../atmosphere/noise";
import type { Sky } from "../../atmosphere/sky";
import type { StudyVariants } from "../../core/types";
import { BALUSTRADE, FLOOR, FOOT, HEADING, MOUNTAIN, PASSAGE, PASSAGE_LIGHT, PLAZA, STAIRS } from "./gate";
import { PANEL_HEIGHT, RAIL, TIMBER } from "./gateMasonry";
import { bumpNormal } from "../../atmosphere/bump";

/**
 * What the gate's masonry is drawn with (its shapes are in gateMasonry.ts): paving, steps, coursed walls
 * and carved balustrades, timber and plaster, and glazed roof tiles. The patterns are worked out in
 * the shader from what each corner of the mesh carries (`tone`, `finish` and `lit`, see gateMasonry.ts),
 * so there are no textures to load, and a joint or a rib of tile fades into the stone's or the roof's
 * even colour where it is too fine for the pixels that draw it, instead of sparkling.
 */

type FloatNode = THREE.Node<"float">;
type Vec2Node = THREE.Node<"vec2">;
type Vec3Node = THREE.Node<"vec3">;

const tone = attribute<"vec3">("tone", "vec3");
const finish = attribute<"vec4">("finish", "vec4");
const lit = attribute<"float">("lit", "float");

/** The strip of paler, worn stone up the middle of the way, from the plaza to the plane: half its width, metres, and how much paler it is. */
const PATH_HALF = 3.2;
const PATH_TINT = vec3(1.27, 1.23, 1.16);
/** The width of a joint between two stones, metres, and how far from it the stone is darkened by the dirt that gathers there. */
const JOINT = 0.012;
const GRIME = 0.045;
/**
 * Where few feet go, along the foot of the balustrades and the stairs' walls that close the paving in, the stone stays
 * damp in a mountain's air: within `reach` metres of them it is darker (by `dark` at the foot) and a cooler grey
 * (`tint`), and moss grows in its joints, more there (`edge`) than anywhere else off the worn strip (`anywhere`).
 */
const DAMP = { reach: 0.9, dark: 0.18, tint: vec3(0.9, 0.96, 0.86), edge: 0.6, anywhere: 0.12 } as const;
const MOSS = vec3(0.06, 0.085, 0.03);
/**
 * How the balustrades weather in the mountain's wet air, as old white stone does:
 * - a dark green film of algae up the foot of the kerb and the posts, where splashed rain and the damp paving (see
 *   DAMP) keep the stone wet: `film` metres up, ragged by up to `ragged` along its top and creeping up to `creep`
 *   higher in the streaks rain leaves, darkening the stone toward `filmTint` by `filmShare`, and by `splash` more
 *   in the last few centimetres where the rain splashes up grit;
 * - grey streaks down the panels under the rail and down the posts under their caps, where rain runs off them: over
 *   the last `runoff` metres under each, darkening it by up to `runoffDark`;
 * - pale grey-green spots of lichen two or three centimetres across, in patches, more on what faces the sky: toward
 *   `lichenTint` by `lichenShare`, and where the spots are too fine for the pixels, the share they cover on average
 *   (`lichenAverage`).
 */
const WEATHER = {
  film: 0.15,
  ragged: 0.06,
  creep: 0.12,
  filmTint: vec3(0.42, 0.47, 0.35),
  filmShare: 0.7,
  splash: 0.2,
  runoff: 0.45,
  runoffDark: 0.3,
  lichenTint: vec3(0.86, 0.9, 0.8),
  lichenShare: 0.5,
  lichenAverage: 0.1,
} as const;
/** How deep the stone's grain stands, a pit is sunk, and a joint lies below the stones' faces, metres: what the low sun picks out. */
const RELIEF = { grain: 0.0007, pit: 0.0011, joint: 0.004 } as const;

/** How many metres of a measure one pixel spans. */
const span = (measure: FloatNode): FloatNode => abs(dFdx(measure)).add(abs(dFdy(measure))).max(1e-4);

/** How many metres of stone or timber one repeat of the grain sheet covers, and how many points it has along a side. */
const GRAIN_TILE = 0.6;
const GRAIN_SIZE = 512;

/**
 * A sheet of fine grain, for what is seen from a hand's breadth off on foot: stone, timber and plaster
 * drawn with one even colour look like plastic that near. It repeats every GRAIN_TILE metres and holds
 * nothing larger than a few centimetres, so the repeats do not show, and from farther off it blurs into
 * the even colour it varies (the graphics chip keeps smaller copies of it for that), with no sparkle.
 * Four patterns, one in each channel, all about a middle of 0.5:
 * - red, speckle: grains a few millimetres across, as in granite;
 * - green, pits: scattered small holes, 0 where there is none;
 * - blue, clouds: soft patches a few centimetres across;
 * - alpha, streaks: fine lines that run along the sheet's second direction, as the grain of wood does.
 */
export function createGrain(random: () => number): THREE.DataTexture {
  const size = GRAIN_SIZE;
  const count = size * size;
  const wrap = (i: number) => (i + size) % size;
  const at = (x: number, y: number) => wrap(y) * size + wrap(x);
  const noise = () => {
    const values = new Float32Array(count);
    for (let i = 0; i < count; i++) values[i] = random() * 2 - 1;
    return values;
  };
  /** Blurred over `reachX` points either side along x and `reachY` along y, round the sheet's edges, and scaled back to its old spread. */
  const blur = (values: Float32Array, reachX: number, reachY: number): Float32Array => {
    let from = values;
    for (const [alongX, reach] of [
      [true, reachX],
      [false, reachY],
    ] as const) {
      if (reach === 0) continue;
      const to = new Float32Array(count);
      const scale = 1 / Math.sqrt(2 * reach + 1);
      for (let line = 0; line < size; line++) {
        const index = (k: number) => (alongX ? at(k, line) : at(line, k));
        // The sum of the points within reach of the line's first, then moved along the line a point at a time.
        let sum = 0;
        for (let k = -reach; k <= reach; k++) sum += from[index(k)];
        for (let k = 0; k < size; k++) {
          to[index(k)] = sum * scale;
          sum += from[index(k + reach + 1)] - from[index(k - reach)];
        }
      }
      from = to;
    }
    return from;
  };
  const fine = blur(noise(), 1, 1);
  const coarse = blur(noise(), 3, 3);
  const cloudsNear = blur(noise(), 14, 14);
  const cloudsWide = blur(noise(), 30, 30);
  const streaks = blur(noise(), 1, 90);
  const pits = new Float32Array(count);
  for (let n = 0; n < 260; n++) {
    const cx = random() * size;
    const cy = random() * size;
    const radius = 0.9 + 2.2 * random() * random();
    const depth = 0.5 + 0.5 * random();
    const reach = Math.ceil(radius + 1);
    for (let y = Math.floor(cy) - reach; y <= Math.floor(cy) + reach; y++) {
      for (let x = Math.floor(cx) - reach; x <= Math.floor(cx) + reach; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const i = at(x, y);
        pits[i] = Math.max(pits[i], depth * Math.min(1, Math.max(0, radius + 0.5 - d)));
      }
    }
  }
  const pixels = new Uint8Array(count * 4);
  const byte = (value: number) => Math.round(255 * Math.min(1, Math.max(0, value)));
  for (let i = 0; i < count; i++) {
    // Each blurred noise spreads about 0.58 either side of 0: scaled so that nearly all of it fits the channel.
    pixels[i * 4] = byte(0.5 + 0.3 * (0.75 * fine[i] + 0.55 * coarse[i]));
    pixels[i * 4 + 1] = byte(pits[i]);
    pixels[i * 4 + 2] = byte(0.5 + 0.3 * (0.7 * cloudsNear[i] + 0.6 * cloudsWide[i]));
    pixels[i * 4 + 3] = byte(0.5 + 0.38 * streaks[i]);
  }
  const grain = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  grain.wrapS = THREE.RepeatWrapping;
  grain.wrapT = THREE.RepeatWrapping;
  grain.generateMipmaps = true;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.magFilter = THREE.LinearFilter;
  grain.anisotropy = 8;
  grain.needsUpdate = true;
  return grain;
}

/**
 * Where on its face a point of the masonry lies, in metres: across the ground for a face that looks up or
 * down, else along the face and up it. The masonry's faces are flat, so this does not tear within one;
 * on a round column it changes sides along a line, which the grain is too fine to show.
 */
function onFace(): Vec2Node {
  const n = normalGeometry.abs();
  const p = positionLocal;
  const upright = mix(vec2(p.x, p.y), vec2(p.z, p.y), step(n.z, n.x));
  return mix(upright, vec2(p.x, p.z), step(0.7, n.y));
}

/** The grain at a point of a face (see createGrain): its speckle and clouds about 0, its pits from 0 to 1. */
function grainAt(grain: THREE.Texture, face: Vec2Node): { speckle: FloatNode; pits: FloatNode; clouds: FloatNode } {
  const sample = texture(grain, face.div(GRAIN_TILE));
  return { speckle: sample.r.sub(0.5), pits: sample.g, clouds: sample.b.sub(0.5) };
}

/** The share of a pixel `pixel` wide that a line `width` wide covers, the line's middle `away` from the pixel's. */
const lineShare = (away: FloatNode, width: number, pixel: FloatNode): FloatNode =>
  clamp(
    min(away.add(width / 2), pixel.mul(0.5))
      .sub(max(away.sub(width / 2), pixel.mul(-0.5)))
      .div(pixel),
    0,
    1,
  );

/**
 * Lines `width` wide every `period` metres along a measure: how much of the pixel they cover. Where a
 * pixel spans more than a period it takes the share the lines are of everything.
 */
function lines(measure: FloatNode, period: number, width: number, pixel: FloatNode = span(measure)): FloatNode {
  const away = fract(measure.div(period).add(0.5)).sub(0.5).abs().mul(period);
  return mix(lineShare(away, width, pixel), float(width / period), smoothstep(period * 0.4, period, pixel));
}

/**
 * Stones `long` by `deep` laid in rows, each row half a stone along from the last: a number from 0 to 1
 * for each stone, and how much of the pixel is joint.
 */
function stones(along: FloatNode, across: FloatNode, long: number, deep: number): { each: FloatNode; joint: FloatNode; grime: FloatNode } {
  const pixelAlong = span(along);
  // Counted from well below zero, so that the stones' numbers are whole and positive for the hash.
  const row = floor(across.div(deep)).add(4000);
  const shifted = along.div(long).add(row.mul(0.5)).add(4000);
  const each = hash(floor(shifted).add(row.mul(613)));
  const away = fract(shifted.add(0.5)).sub(0.5).abs().mul(long);
  const side = mix(lineShare(away, JOINT, pixelAlong), float(JOINT / long), smoothstep(long * 0.4, long, pixelAlong));
  // Dirt gathers along the joints: 1 at a joint, gone a few centimetres from it, and left out where it is too fine to draw.
  const toRow = fract(across.div(deep).add(0.5)).sub(0.5).abs().mul(deep);
  const grime = float(1).sub(smoothstep(0.0, GRIME, min(away, toRow))).mul(float(1).sub(smoothstep(GRIME * 0.5, GRIME * 2, max(pixelAlong, span(across)))));
  return { each, joint: max(side, lines(across, deep, JOINT)), grime };
}

const COS = Math.cos(HEADING);
const SIN = Math.sin(HEADING);

/**
 * What a surface at the point being drawn mirrors, looking from the camera: the mirrored direction (`away`, in the
 * world), how head on the surface is seen (`facing`, the cosine), and how much of the open sky lies that way: `seen`,
 * less where the mountain stands in the way, and `clear`, less where the forest and the far ridges stand low over the
 * ground. A ray that crosses the mountain's front or its back counts only if it passes through the arch's opening
 * there. (The mountain is far too large and too near for the sun and the sky round it to be mirrored on the plaza
 * otherwise: they show only up the middle, through the arch.) The point is taken in the gate's frame, as the mesh
 * being drawn must give it.
 */
export function mirrorView(): { away: Vec3Node; facing: FloatNode; seen: FloatNode; clear: FloatNode } {
  const toSurface = positionWorld.sub(cameraPosition).normalize();
  const facing = clamp(dot(toSurface.negate(), normalWorldGeometry), 0, 1);
  const away = reflect(toSurface, normalWorldGeometry).normalize();
  // The mirrored ray in the gate's frame, from the point being drawn.
  const from = positionLocal;
  const ray = vec3(away.x.mul(COS).sub(away.z.mul(SIN)), away.y, away.x.mul(SIN).add(away.z.mul(COS)));
  const spring = FLOOR.y + PASSAGE.wall;
  const half = PASSAGE.halfWidth + 2;
  // In the passage itself the walls and the roof are all round: a ray that does not leave by the mouth it heads
  // for has met them, however far past the mountain's sides or top that mouth's plane would take it.
  const inPassage = step(PASSAGE.north, from.z).mul(step(from.z, PASSAGE.south));
  const through = (plane: number): FloatNode => {
    const reach = float(plane).sub(from.z).div(ray.z.add(1e-5));
    const x = from.x.add(ray.x.mul(reach));
    const y = from.y.add(ray.y.mul(reach));
    // Metres outside the opening's outline (below zero inside it): straight walls, then half an ellipse. Its
    // floor counts from outside, where a ray that low has met the paving's front; from the paving in the passage
    // a mirrored ray only rises, and leaves by the mouth along the paving's own level.
    const outline = length(vec2(x.div(half), y.sub(spring).max(0).div(PASSAGE.top)))
      .sub(1)
      .mul(half);
    const outside = max(outline, float(FLOOR.y).sub(y).sub(inPassage.mul(2)));
    // The mirror is not a perfect one: its picture of the opening's edge is soft, and softer the farther off.
    const soft = reach.abs().mul(0.03).add(1.5);
    const open = float(1).sub(smoothstep(soft.negate(), soft, outside));
    const mountain = float(1)
      .sub(smoothstep(MOUNTAIN.radiusU * 0.88, MOUNTAIN.radiusU * 1.02, x.sub(MOUNTAIN.offsetX).abs()))
      .mul(float(1).sub(smoothstep(FOOT + 150, FOOT + 232, y)));
    // Only a crossing ahead along the ray counts. From outside, what lies past the mountain's sides or over its top
    // is open sky; from inside the passage only the opening is.
    const blockedBy = mix(mountain, float(1), inPassage);
    return mix(float(1), float(1).sub(blockedBy.mul(open.oneMinus())), step(0, reach));
  };
  const seen = through(PASSAGE.south).mul(through(PASSAGE.north));
  // Low over the ground the forest and the far ridges stand in the way.
  const clear = smoothstep(0.02, 0.16, away.y);
  return { away, facing, seen, clear };
}

/**
 * The sky as smooth stone and glazed tiles show it at a glancing view: looking across the plaza toward
 * the arch, the paving shines with the bright sky seen through it (see mirrorView). `gloss` is how much of
 * a mirror the surface is, 0 to 1.
 */
function skyShine(sky: Sky, gloss: FloatNode | number): Vec3Node {
  const { away, facing, seen, clear } = mirrorView();
  // Schlick's Fresnel for stone or glaze: a few percent head on, nearly all at a glancing view.
  const mirrored = pow(facing.oneMinus(), 5).mul(0.96).add(0.04);
  return sky.color(away).mul(mirrored).mul(seen).mul(clear).mul(gloss);
}

/** The gold of the lit air in the passage (see gateGlow.ts) as it falls on stonework there from every side, linear RGB. */
const PASSAGE_GLOW = vec3(...PASSAGE_LIGHT.glow);
/** How much of the open sky's light reaches the stonework deep in the passage, under the mountain. */
const PASSAGE_SKY = PASSAGE_LIGHT.sky;

/**
 * Lights a material as the passage through the mountain is lit: the sky's light is mostly shut out
 * there, and the glowing air takes its place. `colour` is the material's colour, `shine` what it gives
 * off already, `share` how much of the change it takes (1 for stonework). Out on the stairs and the
 * plaza nothing changes.
 */
export function lightPassage(material: THREE.MeshStandardNodeMaterial, colour: Vec3Node, shine?: Vec3Node, share = 1): void {
  const z = positionLocal.z;
  // 0 out on the stairs, 1 from a little inside the near mouth to the far end of the floor: passageInside in gate.ts.
  const inside = smoothstep(PASSAGE.south - 6, PASSAGE.south + 14, z).oneMinus().mul(smoothstep(PASSAGE.north - 10, PASSAGE.north + 6, z)).mul(share);
  material.aoNode = mix(float(1), float(PASSAGE_SKY), inside);
  const glow = colour.mul(PASSAGE_GLOW).mul(inside);
  material.emissiveNode = shine ? shine.add(glow) : glow;
}

/** How much of the passage's light the people take: all of it would turn a pale head as orange as the stone, and a blue coat grey. */
const FIGURE_SHARE = PASSAGE_LIGHT.figures;

/**
 * What the people are drawn with: one even colour each (their instance's), lit in the passage much as
 * the stonework is, so that whoever waits by the plane stands in the gold light of the floor under them.
 */
export function createFigureMaterial(roughness: number): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness, metalness: 0 });
  // In an instanced mesh `positionLocal` is where the corner stands in the gate's frame once its
  // instance is placed, which is what lightPassage measures along.
  lightPassage(material, diffuseColor.rgb, undefined, FIGURE_SHARE);
  return material;
}

/** A material that darkens what is already drawn under it by its colour: white leaves the ground as it is. For shadows laid on the ground. */
export function createMultiplyMaterial(): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ depthWrite: false, transparent: true });
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.ZeroFactor;
  material.blendDst = THREE.SrcColorFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  material.opacityNode = float(1);
  return material;
}

/** The sun's shadow on a material, and the shadows worked out for it where the mesh was built (`lit`), together. */
function withBuiltShadows(material: THREE.MeshStandardNodeMaterial): void {
  // three.js hands the material the shadow it would draw and takes back the one to draw (not in its typings).
  const received = (shadow: THREE.Node) => (shadow as FloatNode).mul(lit);
  material.receivedShadowNode = received as unknown as () => THREE.Node;
}

/** Fine and broad unevenness in a stone's colour at a point of the gate's frame, about -0.1 to 0.1. */
function mottle(pixel: FloatNode): FloatNode {
  const p = positionLocal;
  const broad = noise3(vec3(p.x.mul(0.31), p.y.mul(0.31).add(3.7), p.z.mul(0.31))).mul(0.06);
  const fine = noise3(vec3(p.x.mul(2.9), p.y.mul(2.9).add(9.1), p.z.mul(2.9))).mul(0.04);
  return broad.add(fine.mul(float(1).sub(smoothstep(0.08, 0.3, pixel))));
}

/**
 * How far a point (x, z) of the paving is from the foot of what closes it in, metres in the gate's frame: on the plaza
 * its balustrades, on three sides and either side of the stairs' foot; on the landing the stairs' walls; on the floor
 * through the arch its balustrades, along its sides and either side of the stairs' head (its far end is open). Worked
 * out without branches, as a few lines' distances.
 */
function pavingEdge(x: FloatNode, z: FloatNode): FloatNode {
  const across = abs(x);
  const far = 99;
  // Past the stairs' sides there is a balustrade at the plaza's front and the floor's back; between them, none.
  const besideStairs = step(STAIRS.halfWidth + 0.3, across);
  const plaza = min(min(float(PLAZA.halfWidth - BALUSTRADE.inset).sub(across), float(PLAZA.south - BALUSTRADE.inset).sub(z)), z.sub(PLAZA.north + BALUSTRADE.inset).add(besideStairs.oneMinus().mul(far)));
  const landing = float(STAIRS.halfWidth).sub(across);
  const paved = min(float(FLOOR.halfWidth - BALUSTRADE.inset).sub(across), float(FLOOR.south - BALUSTRADE.inset).sub(z).add(besideStairs.oneMinus().mul(far)));
  const onPlaza = step(PLAZA.north - 1, z);
  const onFloor = step(z, FLOOR.south + 1);
  return plaza.mul(onPlaza).add(paved.mul(onFloor)).add(landing.mul(float(1).sub(onPlaza).sub(onFloor)));
}

/**
 * The paving of the plaza, the landing and the floor: slabs a metre by half a metre in rows across the
 * way, every slab its own tone of grey, with the worn strip up the middle, and damp, darker stone with moss in its
 * joints along the foot of the balustrades and walls round it.
 */
export function createPavingMaterial(sky: Sky, grain: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const x = positionLocal.x;
  const z = positionLocal.z;
  const pixel = span(x);
  const { each, joint, grime } = stones(x, z, 1.0, 0.5);
  const { speckle, pits, clouds } = grainAt(grain, vec2(x, z));
  const path = float(1).sub(smoothstep(PATH_HALF - 0.03, PATH_HALF + 0.03, abs(x)));
  // A line of darker stone along each edge of the strip.
  const border = lineShare(abs(x).sub(PATH_HALF).abs(), 0.06, pixel);
  // The worn strip is smoother: its grain shows less.
  const rough = mix(float(1), float(0.6), path);
  const grained = speckle.mul(0.2).add(clouds.mul(0.14)).mul(rough).add(1).mul(pits.mul(-0.22).mul(rough).add(1));
  const stone = tone.mul(mix(vec3(1, 1, 1), PATH_TINT, path)).mul(each.mul(0.2).add(0.9).add(mottle(pixel))).mul(grained);
  const laid = stone.mul(joint.mul(-0.45).add(1)).mul(grime.mul(-0.14).add(1)).mul(border.mul(-0.3).add(1));
  // Damp along the foot of the balustrades and walls, and moss in the joints there and, a little, anywhere off the worn strip.
  const damp = float(1).sub(smoothstep(0.0, DAMP.reach, pavingEdge(x, z)));
  const mossy = max(joint, grime.mul(0.6)).mul(damp.mul(DAMP.edge).add(DAMP.anywhere)).mul(path.oneMinus());
  const colour = mix(laid.mul(damp.mul(-DAMP.dark).add(1)).mul(mix(vec3(1, 1, 1), DAMP.tint, damp)), MOSS, mossy);
  material.colorNode = colour;
  material.roughnessNode = mix(float(0.86), float(0.72), path).sub(clouds.mul(0.1));
  material.normalNode = bumpNormal(speckle.mul(RELIEF.grain).mul(rough).sub(pits.mul(RELIEF.pit)).sub(joint.mul(RELIEF.joint)));
  lightPassage(material, colour, skyShine(sky, mix(float(0.14), float(0.26), path).mul(joint.oneMinus())));
  withBuiltShadows(material);
  return material;
}

/**
 * The stairs: every step a row of long stones, its front edge worn pale and the back of its tread dark
 * where it meets the next riser; a riser is darker under the step's edge above it and at its foot. Toward the walls
 * either side, where few feet go, the stone is damp and moss grows in its joints and in the back of the treads, as on
 * the paving (see DAMP).
 */
export function createStepsMaterial(sky: Sky, grain: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.84 });
  const riser = step(0.5, finish.x);
  const x = finish.y;
  const across = finish.z;
  const id = floor(finish.w.add(0.5));
  const pixel = span(x);
  // Stones 1.6 m long, each step's row starting somewhere of its own.
  const along = x.add(hash(id.add(11)).mul(1.6)).div(1.6).add(500);
  const each = hash(floor(along).add(id.mul(97)).add(1000));
  const away = fract(along.add(0.5)).sub(0.5).abs().mul(1.6);
  const joint = mix(lineShare(away, JOINT, pixel), float(JOINT / 1.6), smoothstep(0.64, 1.6, pixel));
  // Across a tread, from its front edge: worn pale, then even, then dark at the back. Up a riser, from its
  // foot: grimy, then even, then in the shade of the edge above. Flattened to their average where a step
  // is only a pixel or two tall.
  const worn = float(1).sub(smoothstep(0.0, 0.18, across));
  const corner = smoothstep(0.75, 1.0, across);
  const onTread = worn.mul(0.2).add(1).mul(corner.mul(-0.32).add(1));
  const onRiser = float(0.9).mul(float(1).sub(smoothstep(0.0, 0.2, across)).mul(-0.18).add(1)).mul(smoothstep(0.8, 1.0, across).mul(-0.4).add(1));
  const fine = float(1).sub(smoothstep(0.25, 0.7, span(across)));
  const shade = mix(mix(float(0.98), float(0.85), riser), mix(onTread, onRiser, riser), fine);
  const path = float(1).sub(smoothstep(PATH_HALF - 0.03, PATH_HALF + 0.03, abs(x)));
  const tint = mix(vec3(1, 1, 1), PATH_TINT, path.mul(mix(float(1), float(0.5), riser)));
  const { speckle, pits, clouds } = grainAt(grain, onFace());
  const grained = speckle.mul(0.2).add(clouds.mul(0.14)).add(1).mul(pits.mul(-0.22).add(1));
  const laid = tone.mul(tint).mul(each.mul(0.18).add(0.91).add(mottle(pixel))).mul(grained).mul(shade).mul(joint.mul(-0.45).add(1));
  const damp = float(1).sub(smoothstep(0.0, DAMP.reach, float(STAIRS.halfWidth).sub(abs(x))));
  const mossy = max(joint, corner.mul(fine).mul(riser.oneMinus()).mul(0.7)).mul(damp.mul(DAMP.edge).add(DAMP.anywhere)).mul(path.oneMinus());
  const colour = mix(laid.mul(damp.mul(-DAMP.dark).add(1)).mul(mix(vec3(1, 1, 1), DAMP.tint, damp)), MOSS, mossy);
  material.colorNode = colour;
  material.normalNode = bumpNormal(speckle.mul(RELIEF.grain).sub(pits.mul(RELIEF.pit)).sub(joint.mul(RELIEF.joint)));
  lightPassage(material, colour, skyShine(sky, mix(float(0.14), float(0.26), path).mul(joint.oneMinus())));
  withBuiltShadows(material);
  return material;
}

/**
 * Walls, piers and balustrades. A coursed wall is laid in blocks, stained under its top and damp toward
 * its foot; a balustrade's panel has a sunk field inside a groove; the rest is plain dressed stone. A balustrade
 * weathers (see WEATHER): green at its foot, streaked under its rail and caps, spotted with lichen.
 */
export function createWallMaterial(grain: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.86 });
  const kind = finish.x;
  const isCoursed = float(1).sub(abs(kind.sub(1)).min(1));
  const isPanel = float(1).sub(abs(kind.sub(2)).min(1));
  const along = finish.y;
  const up = finish.z;
  const third = finish.w;

  // Coursed: blocks 0.8 m by 0.32 m. `third` is the depth below the wall's top.
  const { each, joint } = stones(along, up, 0.8, 0.32);
  const streak = noise3(vec3(along.mul(2.7), up.mul(0.3), 5.3)).mul(0.5).add(0.5);
  const stain = float(1).sub(smoothstep(0.0, 1.8, third)).mul(smoothstep(0.35, 0.8, streak)).mul(0.26);
  const damp = smoothstep(1.2, 4.5, third).mul(0.3);
  const blocks = tone
    .mul(each.mul(0.2).add(0.9))
    .mul(joint.mul(-0.5).add(1))
    .mul(stain.oneMinus())
    .mul(mix(vec3(1, 1, 1), vec3(0.72, 0.86, 0.66), damp));

  // A panel: `third` is its length. A groove 7 cm in from its edges, and the field inside it a little darker.
  const inset = min(min(along, third.sub(along)), min(up, float(PANEL_HEIGHT).sub(up))).sub(0.07);
  const groove = lineShare(inset.abs(), 0.018, max(span(along), span(up)));
  const sunk = smoothstep(-0.005, 0.005, inset);
  const panel = tone.mul(groove.mul(-0.38).add(1)).mul(sunk.mul(-0.06).add(1));

  // The grain of the stone, and on upright faces the streaks that rain leaves down them: the grain's clouds,
  // drawn out twelve times as tall as they are wide.
  const face = onFace();
  const { speckle, pits, clouds } = grainAt(grain, face);
  const upright = float(1).sub(step(0.7, normalGeometry.y.abs()));
  const streaks = smoothstep(0.44, 0.82, texture(grain, vec2(face.x.div(2.6), face.y.div(31))).b).mul(upright);
  const grained = speckle.mul(0.2).add(clouds.mul(0.14)).add(1).mul(pits.mul(-0.22).add(1)).mul(streaks.mul(-0.15).add(1));

  const stone = mix(mix(tone, blocks, isCoursed), panel, isPanel);
  const pixel = span(positionLocal.x).max(span(positionLocal.y));
  const dressed = stone.mul(mottle(pixel).add(1)).mul(grained);

  // How a balustrade weathers (see WEATHER): its parts carry their height above the line it stands on, its panels
  // their height above their own foot, which is the kerb's top.
  const isRail = float(1).sub(abs(kind.sub(3)).min(1));
  const onBalustrade = isRail.add(isPanel);
  const height = up.add(isPanel.mul(RAIL.kerb));
  const p = positionLocal;
  const ragged = noise3(vec3(p.x.mul(2.7), p.y.mul(0.4).add(7.3), p.z.mul(2.7))).mul(WEATHER.ragged);
  const reach = ragged.add(streaks.mul(WEATHER.creep)).add(WEATHER.film);
  const film = float(1).sub(smoothstep(reach.sub(0.05), reach, height)).mul(onBalustrade);
  const splash = float(1).sub(smoothstep(0.0, 0.06, height)).mul(WEATHER.splash);
  // The run-off, in streaks finer than the rain's on a wall: under the rail on a panel, under the cap on a post's sides.
  const drips = smoothstep(0.4, 0.8, texture(grain, vec2(face.x.div(1.3), face.y.div(19))).b);
  const underRail = smoothstep(PANEL_HEIGHT - WEATHER.runoff, PANEL_HEIGHT, up).mul(isPanel);
  const underCap = smoothstep(RAIL.postTop - WEATHER.runoff, RAIL.postTop, height).mul(step(height, RAIL.postTop)).mul(isRail).mul(upright);
  const runoff = max(underRail, underCap).mul(drips).mul(WEATHER.runoffDark);
  // Lichen in spots, gathered in patches, more on top.
  const spots = noise3(vec3(p.x.mul(15.3), p.y.mul(15.3).add(13.7), p.z.mul(15.3)));
  const patches = noise3(vec3(p.x.mul(0.9), p.y.mul(0.9).add(2.3), p.z.mul(0.9)));
  const skyward = smoothstep(0.5, 0.95, normalGeometry.y);
  const spotted = smoothstep(0.32, 0.36, spots.add(patches.mul(0.35)).add(skyward.mul(0.12)));
  const lichen = mix(spotted, float(WEATHER.lichenAverage), smoothstep(0.008, 0.03, pixel)).mul(onBalustrade).mul(WEATHER.lichenShare);
  const weathered = dressed.mul(float(1).sub(runoff)).mul(mix(vec3(1, 1, 1), WEATHER.lichenTint, lichen));
  const colour = mix(weathered, weathered.mul(WEATHER.filmTint), film.mul(splash.add(WEATHER.filmShare))).mul(float(1).sub(splash.mul(onBalustrade).mul(0.5)));
  material.colorNode = colour;
  // What stands in or out: the grain, the pits, a coursed wall's joints, a panel's groove and its sunk field, the lichen.
  const carved = joint.mul(isCoursed).mul(RELIEF.joint).add(groove.mul(0.004).add(sunk.mul(0.003)).mul(isPanel));
  material.normalNode = bumpNormal(speckle.mul(RELIEF.grain).sub(pits.mul(RELIEF.pit)).sub(carved).add(spotted.mul(lichen).mul(0.0004)));
  lightPassage(material, colour);
  return material;
}

const BLUE = vec3(0.03, 0.07, 0.3);
const GILT = vec3(0.65, 0.4, 0.08);
const PAPER = vec3(0.6, 0.47, 0.3);
const LATTICE_WOOD = vec3(0.1, 0.02, 0.014);

/**
 * Timber, plaster and what is painted or lit: plain lacquer, boards with a groove between each, mottled
 * plaster, a lattice over lit paper, a painted beam (blue and green lengths with gilt edges and gilt
 * discs), the glowing paper of a lantern, and rafters under a roof. Each face's fourth `finish` number
 * is how rough it is.
 */
export function createTimberMaterial(grain: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const kind = finish.x;
  const along = finish.y;
  const up = finish.z;
  const is = (which: number): FloatNode => float(1).sub(abs(kind.sub(which)).min(1));

  const { speckle, clouds } = grainAt(grain, onFace());
  // The grain of a board runs along it: the sheet's streaks, drawn out far along the board, and each board
  // read from a place of its own across the sheet.
  const board = floor(along.div(0.16));
  const figure = texture(grain, vec2(along.div(0.34), up.div(2.8).add(board.mul(0.37)))).a.sub(0.5);
  const boards = tone
    .mul(hash(board.add(3000)).mul(0.16).add(0.92))
    .mul(lines(along, 0.16, 0.012).mul(-0.55).add(1))
    .mul(figure.mul(0.5).add(1));
  const plaster = tone
    .mul(noise3(vec3(along.mul(1.9), up.mul(1.9), 1.7)).mul(0.06).add(1))
    .mul(mix(float(0.86), float(1), smoothstep(0.0, 0.6, up)))
    .mul(speckle.mul(0.1).add(clouds.mul(0.12)).add(1));
  // Lacquer and plain timber are smooth: only the soft clouds show in them, faintly.
  const plain = tone.mul(clouds.mul(0.1).add(1));
  const bars = max(lines(along.add(0.065), 0.13, 0.03), lines(up.add(0.065), 0.13, 0.03));
  const lattice = mix(PAPER, LATTICE_WOOD, bars);
  // The painted beam is 0.3 m tall: gilt along its edges, a gilt disc every 0.42 m, blue and green by turns.
  const edges = float(1).sub(smoothstep(0.03, 0.04, min(up, float(0.3).sub(up))));
  const disc = float(1).sub(smoothstep(0.05, 0.062, length(vec2(fract(along.div(0.42)).sub(0.5).mul(0.42), up.sub(0.15)))));
  const painted = mix(mix(tone, BLUE, step(0.5, fract(along.div(0.84)))), GILT, max(edges, disc));
  const ribs = lines(along, 0.07, 0.014);
  const rafters = tone.mul(lines(along, 0.28, 0.1).mul(-0.6).add(1));

  material.colorNode = plain
    .mul(is(TIMBER.plain))
    .add(boards.mul(is(TIMBER.boards)))
    .add(plaster.mul(is(TIMBER.plaster)))
    .add(lattice.mul(is(TIMBER.lattice)))
    .add(painted.mul(is(TIMBER.painted)))
    .add(tone.mul(0.55).mul(is(TIMBER.glow)))
    .add(rafters.mul(is(TIMBER.rafters)));
  material.roughnessNode = finish.w;
  // Paper lit from behind: the lattice's windows, and the lanterns, a little darker along their ribs.
  const windows = vec3(1.0, 0.62, 0.28).mul(bars.oneMinus()).mul(0.9).mul(is(TIMBER.lattice));
  const lanterns = tone.mul(ribs.mul(-0.4).add(1)).mul(1.25).mul(is(TIMBER.glow));
  material.emissiveNode = windows.add(lanterns);
  withBuiltShadows(material);
  return material;
}

/** Roof tiles: how far apart the ribs are across the slope, and the rows down it, metres. */
const RIB = 0.21;
const ROW = 0.3;

/**
 * The roofs: dark glazed tiles in ribs that run down each slope, row lapped over row, which catch the
 * light along their crests and mirror the sky at a glancing view. The ridges are the same glaze, smooth.
 */
export function createRoofMaterial(sky: Sky): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.6 });
  const tiled = float(1).sub(finish.x.min(1));
  const along = finish.y;
  const down = finish.z;
  const pixel = max(span(along), span(down));
  const seen = float(1).sub(smoothstep(RIB * 0.3, RIB * 0.9, pixel)).mul(tiled);
  // 1 along a rib's crest, -1 along the channel between two.
  const rib = cos(along.mul((Math.PI * 2) / RIB));
  const each = hash(floor(along.div(RIB).add(3000)).add(floor(down.div(ROW).add(3000)).mul(131)));
  const lap = lines(down, ROW, 0.02);
  const detailed = smoothstep(-1.0, 0.2, rib).mul(0.45).add(0.55).mul(each.mul(0.3).add(0.85)).mul(lap.mul(-0.5).add(1));
  material.colorNode = tone.mul(mix(mix(float(0.78), float(1), tiled.oneMinus()), detailed, seen));
  material.normalNode = bumpNormal(rib.mul(0.022).mul(seen));
  material.emissiveNode = skyShine(sky, 0.5);
  return material;
}

/** The colour of a part drawn flat for the frame study: a mid grey-green, as the study's own flat colour is (sim/core/perf-study.ts), so that the mist and the glow over it do about the same work as over the gate. */
const STUDY_FLAT = 0x6b7466;

/** The other ways the gate offers to draw a part of it (see offerStudy), as the frame study names them. */
const STUDY_WAYS = {
  flat: { name: "flat", label: "one flat colour (same shapes, no shading)" },
  hidden: { name: "hidden", label: "not drawn" },
} as const;

/**
 * Offers the frame study (`?perf=study`; see StudyVariants in sim/core/types.ts) another way to draw one
 * part of what is built at the gate, on every material the part is drawn with, so that the study can say
 * what the part costs where it fills the view:
 * - "flat": one colour on the same shapes, with no light, shadow or pattern worked out. The time it saves
 *   is what shading the part costs.
 * - "hidden": not drawn at all, in the view or in the sun's shadows.
 * Each material's other one is made when first asked for, and freed with it.
 */
export function offerStudy(part: string, way: keyof typeof STUDY_WAYS, materials: readonly THREE.Material[]): void {
  const ways = [STUDY_WAYS[way]];
  for (const material of materials) {
    let other: THREE.MeshBasicNodeMaterial | null = null;
    const study: StudyVariants = {
      part,
      ways,
      get(name) {
        if (name !== way) return undefined;
        if (!other) {
          other = new THREE.MeshBasicNodeMaterial({ color: STUDY_FLAT });
          other.name = `${part} (${way})`;
          other.side = material.side;
          // three.js leaves out of every pass whatever is drawn with a material that is not visible.
          other.visible = way !== "hidden";
        }
        return other;
      },
    };
    material.userData.studyVariants = study;
    material.addEventListener("dispose", () => {
      other?.dispose();
      other = null;
    });
  }
}
