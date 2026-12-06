import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  cameraPosition,
  clamp,
  cos,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  hash,
  instanceIndex,
  max,
  min,
  mix,
  mx_noise_float,
  normalGeometry,
  normalLocal,
  normalWorld,
  normalize,
  positionGeometry,
  positionView,
  positionWorld,
  pow,
  sin,
  smoothstep,
  sqrt,
  texture,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { PaintedCanopy, SceneLight } from "./materials";
import { createCardMaterial, createLeafTexture } from "./leaves";
import { createCanopyMaterial } from "./materials";
import {
  BROAD_FLAT,
  BROAD_SCALE,
  CELL,
  CELL_OFFSET,
  CELL_ROW,
  CONE_TAPER,
  CONIFER,
  CONIFER_HEIGHT,
  EDGE_END,
  EDGE_START,
  EMERGENT,
  MAP_BASE,
  MAP_HALF,
  MAP_SIZE,
  PAINTED_SEEN,
  R,
  SINK,
  SKIRT_POLAR,
  SLOPE_SPREAD,
  STAND,
  STAND_EDGE,
  STREAM,
  domeLumps,
  type CrownMap,
} from "./crownLayout";

type FloatNode = THREE.Node<"float">;
type UintNode = THREE.Node<"uint">;

/**
 * Tree crowns over the valley floor around the camera.
 *
 * Away from the two ground chunks by the viewpoint, the forest is painted onto the
 * ground mesh: right from high up, but from a low-flying plane it reads as a mossy
 * lawn, with no crowns standing up from it. So within FAR metres of the camera a crown
 * stands in every cell of a grid: most of them round broadleaf crowns, each its own
 * size, shape, height and shade, with stands of dark pointed conifers here and there, as
 * the bake grows them on the chunks (see tools/worldgen/lib/canopy.mjs).
 *
 * Nothing is downloaded or stored per crown. The grid follows the camera in whole cells
 * and each crown is worked out on the GPU from its cell's number, so a crown keeps its
 * place as the camera moves. Where the crowns stand and how big they are is set out in
 * crownLayout.ts, which works out the same numbers in JavaScript for the collision field,
 * so the plane meets the crowns where they are drawn: a change to the numbers here must be
 * made there too.
 */

/**
 * Seen from the side, a crown painted on the ground past the meshes (see paintedCanopy) covers
 * at most this many times its width of the ground behind it.
 */
const PAINTED_REACH = 1.6;
/** How dark a painted crown is at its rim, and on its side away from the light, against its lit top. */
const PAINTED_RIM_SHADE = 0.45;
const PAINTED_FAR_SIDE = 0.5;

/** Crowns are drawn finest out to CLOSE metres from the camera, in full detail out to NEAR and simpler out to FAR; over the last FADE metres they sink away. */
const CLOSE = 60;
const NEAR = 230;
const FAR = 660;
const FADE = 140;

/**
 * Cards of leaves on the crowns near the camera (see sprayNodes): small and many on the
 * crowns closest, fewer and larger further out. Distances and sizes in metres.
 */
interface SprayTier {
  inner: number;
  outer: number;
  /** Over how many metres before `outer` the last tier's cards shrink away. */
  fade: number;
  perCrown: number;
  /** Clumps of leaves per broadleaf crown, which its cards are shared out among. */
  clumps: number;
  /** How far a clump's cards spread from its middle, as a share of the crown's size. */
  spread: number;
  size: number;
}
const SPRAYS: readonly SprayTier[] = [
  { inner: 0, outer: 70, fade: 0, perCrown: 700, clumps: 30, spread: 0.27, size: 1.2 },
  { inner: 70, outer: 170, fade: 50, perCrown: 112, clumps: 20, spread: 0.34, size: 2.4 },
];
/**
 * Where one tier of cards meets the next, the crowns are handed over card by card across this
 * many metres short of the line, each card at its own distance, rather than all at once:
 * otherwise a ring of crowns ahead of a low-flying plane would change their leaves in the
 * same frame. Each card takes HANDOVER_STEP metres to shrink away or grow in.
 */
const HANDOVER = 30;
const HANDOVER_STEP = 8;
/**
 * The rings of crown meshes meet at a different distance for each crown, up to this share of
 * the distance either way, so that crowns change to a coarser mesh one by one, scattered,
 * instead of in a ring that moves ahead of the camera.
 */
const RING_SPREAD = 0.12;
/**
 * How deep the outline of a broadleaf crown is notched between its heads of leaves, as a share
 * of its size, and how far apart the notches are, metres.
 */
const LUMPS_DEEP = 0.14;
const LUMPS_SIZE = 2.6;
/** How far the middle of a clump of leaves on a broadleaf crown stands out from the dome, as a share of the crown's size. */
const CLUMP_BULGE = 0.12;
/**
 * The clumps run on their spiral from the top of the dome (1) down past its rim (RIM, as a
 * share of the crown's height) to SKIRT_LOW: those below the rim hang on the skirt.
 */
const RIM = -0.1;
const SKIRT_LOW = -0.45;
/**
 * Close to the camera, where the cards of leaves are many and small, a smooth dome under them
 * shows between them as a mossy boulder: there the crown's skin is drawn this much smaller,
 * a dark core inside a shell of leaves, as a real crown is. It is drawn so out to HOLLOW_NEAR
 * metres and at full size again by HOLLOW_FAR, where the cards are fewer and larger and the
 * skin is what keeps the crown from looking threadbare.
 */
const HOLLOW = 0.25;
const HOLLOW_NEAR = 45;
const HOLLOW_FAR = 90;

/**
 * How brightly the crowns glow where the sun shines through them toward the camera: less than
 * the trees on the pillars (which stand against the sky) and a little more than the painted
 * forest they stand on (see createCanopyMaterial).
 */
const CROWN_GLOW = 0.8;

/**
 * A crown: a dome a little taller than half a sphere, with a few broad lumps so that no two
 * turned copies look alike from above, and a skirt below its rim that hides its foot in the
 * ground and, on a slope, reaches down to it. Unit radius and height; conifers are the same
 * dome drawn out into a cone on the GPU. Vertex colours carry what the canopy material
 * expects (ambient occlusion in red, how much sky it sees in green).
 */
function crownGeometry(segments: number, rings: number): THREE.InstancedBufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const point = (ring: number, segment: number): [number, number, number] => {
    // Ring 0 is the top; the last ring is the skirt, just under the rim.
    const skirt = ring === rings + 1;
    const polar = skirt ? SKIRT_POLAR : (ring / rings) * (Math.PI / 2 + 0.1);
    const around = (segment / segments) * Math.PI * 2 + (ring % 2) * (Math.PI / segments);
    const x = Math.sin(polar) * Math.cos(around);
    const y = Math.cos(polar);
    const z = Math.sin(polar) * Math.sin(around);
    const k = domeLumps(x, y, z);
    return [x * k, y * k, z * k];
  };
  // The top, then rings down to the skirt.
  const top = point(0, 0);
  positions.push(...top);
  for (let ring = 1; ring <= rings + 1; ring++) {
    for (let s = 0; s < segments; s++) positions.push(...point(ring, s));
  }
  const at = (ring: number, s: number) => (ring === 0 ? 0 : 1 + (ring - 1) * segments + (((s % segments) + segments) % segments));
  for (let s = 0; s < segments; s++) indices.push(0, at(1, s + 1), at(1, s));
  for (let ring = 1; ring <= rings; ring++) {
    for (let s = 0; s < segments; s++) {
      // Odd rings are turned half a step, so each band between two rings is a zigzag strip.
      if (ring % 2 === 1) {
        indices.push(at(ring, s), at(ring + 1, s + 1), at(ring + 1, s));
        indices.push(at(ring, s), at(ring, s + 1), at(ring + 1, s + 1));
      } else {
        indices.push(at(ring, s), at(ring, s + 1), at(ring + 1, s));
        indices.push(at(ring, s + 1), at(ring + 1, s + 1), at(ring + 1, s));
      }
    }
  }
  // Every triangle turned to face outward (away from a point a little below the centre),
  // and smooth normals from the faces around each vertex.
  const count = positions.length / 3;
  const sums = new Float64Array(count * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mx = (positions[a] + positions[b] + positions[c]) / 3;
    const my = (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3 + 0.3;
    const mz = (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3;
    if (nx * mx + ny * my + nz * mz < 0) {
      const swap = indices[t + 1];
      indices[t + 1] = indices[t + 2];
      indices[t + 2] = swap;
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    for (const v of [a, b, c]) {
      sums[v] += nx;
      sums[v + 1] += ny;
      sums[v + 2] += nz;
    }
  }
  for (let v = 0; v < count; v++) {
    const length = Math.hypot(sums[v * 3], sums[v * 3 + 1], sums[v * 3 + 2]) || 1;
    const ny = sums[v * 3 + 1] / length;
    normals.push(sums[v * 3] / length, ny, sums[v * 3 + 2] / length);
    const y = positions[v * 3 + 1];
    // Dark low down where the crowns crowd together, and darkest on the skirt, which is the
    // shade under the crowns; open to the sky on top.
    const occlusion = y < -0.2 ? 0.1 : Math.min(1, Math.max(0.35, 0.35 + 0.65 * y));
    const sky = y < -0.2 ? 0.15 : Math.min(1, Math.max(0, 0.4 + 0.6 * ny));
    colors.push(occlusion, sky, 0.5, 1);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  return geometry;
}

export class CrownField {
  readonly group = new THREE.Group();
  /** The crown map (see CrownMap) as a texture: ground less MAP_BASE, growth, foot less MAP_BASE and spread in red, green, blue and alpha. */
  private readonly map: THREE.DataTexture;
  /** How far from the camera crowns are drawn: FAR, or NEAR on the lowest quality. */
  private readonly outer: number;
  /** The camera's cell, and the camera itself: the crowns are placed and chosen by these. */
  private readonly centre = uniform(new THREE.Vector2());
  private readonly viewer = uniform(new THREE.Vector3());
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  /** The camera's right and up, which the cards of leaves face along. */
  private readonly right = uniform(new THREE.Vector3(1, 0, 0));
  private readonly up = uniform(new THREE.Vector3(0, 1, 0));
  private leafTexture: THREE.DataTexture | null = null;

  /**
   * @param map        Where the crowns stand and how fully they grow.
   * @param sun        Toward the sun's place in the sky, and its colour, as for the other canopy.
   * @param light      The light on the scenery.
   * @param detail     false draws only the simple crowns, and only out to NEAR (for the lowest quality).
   * @param castShadow Whether the crowns throw shadows (when the sun casts them at all).
   */
  constructor(
    map: CrownMap,
    sun: { direction: THREE.Vector3; color: THREE.Color },
    light: SceneLight,
    options: { detail: boolean; sprays: boolean; castShadow: boolean; random: () => number },
  ) {
    const { detail, castShadow } = options;
    const texture = new THREE.DataTexture(map.data, MAP_SIZE, MAP_SIZE, THREE.RGBAFormat, THREE.HalfFloatType);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    this.map = texture;
    this.outer = detail ? FAR : NEAR;
    // The closest crowns, which a low-flying plane passes just over, are drawn finest, so that
    // no facets show.
    const rings = detail
      ? [
          { inner: 0, outer: CLOSE, segments: 15, rings: 7 },
          { inner: CLOSE, outer: NEAR, segments: 11, rings: 5 },
          { inner: NEAR, outer: FAR, segments: 8, rings: 3 },
        ]
      : [{ inner: 0, outer: NEAR, segments: 6, rings: 2 }];
    for (const ring of rings) {
      const geometry = crownGeometry(ring.segments, ring.rings);
      const reach = ring.outer === this.outer ? ring.outer : ring.outer * (1 + RING_SPREAD);
      const columns = Math.ceil((2 * reach) / CELL) + 2;
      geometry.instanceCount = columns * columns;
      const nodes = this.crownNodes(columns, ring.inner, ring.outer, ring.outer === this.outer, options.sprays);
      // Within reach of the cards of leaves the crowns' skin is the shade between them.
      const sprayed = options.sprays ? float(1).sub(smoothstep(SPRAYS[1].outer - SPRAYS[1].fade, SPRAYS[1].outer, positionWorld.sub(this.viewer).length())) : undefined;
      const material = createCanopyMaterial(sun.direction, sun.color, light, { hue: nodes.hue, inner: sprayed, glow: CROWN_GLOW, crown: nodes.skin });
      material.positionNode = nodes.position;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `crowns-${ring.inner}`;
      // The grid moves with the camera on the GPU, so the mesh's own bounds mean nothing.
      mesh.frustumCulled = false;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.materials.push(material);
      this.geometries.push(geometry);
    }

    if (options.sprays) {
      this.leafTexture = createLeafTexture(options.random);
      const quad = new THREE.InstancedBufferGeometry();
      quad.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
      quad.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
      quad.setIndex([0, 1, 2, 0, 2, 3]);
      for (const [index, tier] of SPRAYS.entries()) {
        const geometry = quad.clone();
        const columns = 2 * Math.ceil(tier.outer / CELL) + 2;
        geometry.instanceCount = columns * columns * tier.perCrown;
        const material = createCardMaterial(this.sprayNodes(index), { right: this.right, up: this.up }, this.leafTexture, light);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `crown-sprays-${tier.inner}`;
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.materials.push(material);
        this.geometries.push(geometry);
      }
      quad.dispose();
    }
  }

  /** The stand pattern on the GPU: as standAt in crownLayout.ts. */
  private standNode(x: FloatNode, z: FloatNode): FloatNode {
    const fx = x.div(STAND);
    const fz = z.div(STAND);
    const ix = floor(fx);
    const iz = floor(fz);
    const tx = smoothstep(0, 1, fx.sub(ix));
    const tz = smoothstep(0, 1, fz.sub(iz));
    const corner = (dx: number, dz: number): FloatNode =>
      hash(uint(ix.add(CELL_OFFSET + dx)).add(uint(iz.add(CELL_OFFSET + dz)).mul(uint(CELL_ROW))).add(uint(R.stand * STREAM)));
    return mix(mix(corner(0, 0), corner(1, 0), tx), mix(corner(0, 1), corner(1, 1), tx), tz);
  }

  /**
   * The crown in cell (cx, cz), on the GPU: its place, kind, size, shape, lift, turn and
   * shade, as crownsAt in crownLayout.ts works them out in JavaScript, and how fully it grows there.
   */
  private crownOf(cx: FloatNode, cz: FloatNode) {
    const key: UintNode = uint(cx.add(CELL_OFFSET)).add(uint(cz.add(CELL_OFFSET)).mul(uint(CELL_ROW)));
    const random = (stream: number): FloatNode => hash(key.add(uint(stream * STREAM)));

    const x = cx.add(0.5).add(random(R.x).sub(0.5).mul(0.8)).mul(CELL);
    const z = cz.add(0.5).add(random(R.z).sub(0.5).mul(0.8)).mul(CELL);
    const size = random(R.size);
    const shape = random(R.shape);
    const lift = random(R.lift);
    const chance = float(CONIFER[0]).add(smoothstep(STAND_EDGE[0], STAND_EDGE[1], this.standNode(x, z)).mul(CONIFER[1] - CONIFER[0]));
    const conifer = random(R.kind).lessThan(chance);
    const place = vec2(x, z);
    const sample = texture(this.map, place.add(MAP_HALF).div(2 * MAP_HALF)).level(float(0));
    // Many middling crowns and a few big ones, as in a real forest; bigger on steep ground (see SLOPE_SPREAD).
    const radius = float(CELL / 2).mul(size.mul(size.sqrt()).mul(0.85).add(0.8)).mul(sample.a);
    // Broadleaf: round, a little oval, some lifted clear of the rest; the biggest are bigger still.
    const emergent = size.greaterThan(EMERGENT);
    const broad = radius.mul(emergent.select(float(1.25 * BROAD_SCALE), float(BROAD_SCALE)));
    const oval = random(R.oval).mul(0.36).sub(0.18);
    const broadStretch = vec3(
      broad.mul(oval.add(1)),
      broad.mul(shape.mul(0.4).add(0.75)).mul(emergent.select(float(1.1 * BROAD_FLAT), float(BROAD_FLAT))),
      broad.mul(float(1).sub(oval)),
    );
    // Conifer: narrower, three to four times as tall as it is wide, standing on the ground.
    const narrow = radius.mul(shape.mul(0.25).add(0.5));
    const coneStretch = vec3(narrow, narrow.mul(lift.mul(CONIFER_HEIGHT[1] - CONIFER_HEIGHT[0]).add(CONIFER_HEIGHT[0])), narrow);
    const stretch = conifer.select(coneStretch, broadStretch);
    const raise = conifer.select(float(0), broad.mul(lift.mul(lift).mul(lift)).mul(0.9));
    const turn = random(R.turn).mul(Math.PI * 2);

    const ground = sample.b.add(MAP_BASE - SINK);
    const grow = sample.g.mul(float(1).sub(smoothstep(EDGE_START, EDGE_END, place.length())));
    // Each crown its own shade of green: conifers dark, broadleaf crowns anywhere from fairly
    // dark to light, so that seen from above the canopy is not an even field of bright crowns.
    const hue = conifer.select(random(R.hue).mul(0.22), random(R.hue).mul(0.87).add(0.13));
    return { key, x, z, conifer, stretch, raise, turn, ground, grow, hue };
  }

  /** The cell of an instance's crown, in a square of `columns` cells around the camera's. */
  private cellOf(index: UintNode, columns: number) {
    const half = Math.floor(columns / 2);
    const column = index.mod(uint(columns)).toFloat();
    const row = index.div(uint(columns)).toFloat();
    return { cx: column.add(this.centre.x).sub(half), cz: row.add(this.centre.y).sub(half) };
  }

  /** How far a crown is from the camera, in all three directions, so that from high up the forest is left to the painted ground, which is made to be seen from above. */
  private rangeOf(crown: ReturnType<CrownField["crownOf"]>): FloatNode {
    return vec3(crown.x, crown.ground, crown.z).sub(this.viewer).length();
  }

  /** How fully a crown is drawn by the mesh that covers [inner, outer) metres from the camera, fading out over the last `fade` metres if it is the last. */
  private keepOf(crown: ReturnType<CrownField["crownOf"]>, inner: FloatNode | number, outer: FloatNode | number, fadeOut: boolean, fade = FADE): FloatNode {
    const range = this.rangeOf(crown);
    let keep: FloatNode = crown.grow.mul(range.greaterThanEqual(inner).select(float(1), float(0))).mul(range.lessThan(outer).select(float(1), float(0)));
    if (fadeOut && fade > 0) {
      const end = typeof outer === "number" ? float(outer) : outer;
      keep = keep.mul(float(1).sub(smoothstep(end.sub(fade), end, range)));
    }
    return keep;
  }

  /**
   * The GPU side of the crowns: from the instance's number, its cell in the grid around the
   * camera and the crown there; then the dome's vertex moved into place, or drawn out into a
   * cone for a conifer. Crowns outside [inner, outer) metres of the camera, in the chunks, on
   * cliffs or past the rim shrink to nothing.
   */
  private crownNodes(columns: number, inner: number, outer: number, fadeOut: boolean, sprays: boolean) {
    const { cx, cz } = this.cellOf(instanceIndex, columns);
    const crown = this.crownOf(cx, cz);
    const { conifer, stretch, turn } = crown;
    // Where this ring meets the next, each crown crosses over at its own distance (see RING_SPREAD).
    const spread = hash(crown.key.add(uint(2_684_354_560))).sub(0.5).mul(2 * RING_SPREAD).add(1);
    const keep = this.keepOf(crown, inner > 0 ? spread.mul(inner) : 0, fadeOut ? outer : spread.mul(outer), fadeOut);
    const foot = vec3(crown.x, crown.ground.add(crown.raise.mul(keep)), crown.z);

    const c = cos(turn);
    const s = sin(turn);
    // The dome as it is, or drawn out into a cone: its rings keep their heights and close in
    // toward the top, a little full in the middle as a spruce is.
    const unit = positionGeometry;
    const level = clamp(unit.y, -0.3, 1);
    const out = unit.xz.div(max(unit.xz.length(), 1e-4));
    const taper = pow(float(1).sub(max(level, 0)), CONE_TAPER);
    const shaped = conifer.select(vec3(out.x.mul(taper), level, out.y.mul(taper)), unit);
    // The crown in its own frame, in metres and turned with it, and a number of its own: the
    // skin's clumps of leaves are laid out by these (see CrownSkin in materials.ts), so they
    // stay put on the crown and no two crowns share theirs.
    const frame = shaped.mul(stretch);
    const seed = hash(crown.key.add(uint(3_221_225_472)));
    // Where the cards of leaves are thickest the crown's skin is drawn in under them (see
    // HOLLOW), so that the leaves make its outline.
    const hollow = sprays ? float(1).sub(smoothstep(HOLLOW_NEAR, HOLLOW_FAR, this.rangeOf(crown))).mul(HOLLOW) : float(0);
    // A broadleaf crown's outline is a run of rounded heads of leaves, not a smooth dome:
    // above its rim it is notched in by up to LUMPS_DEEP between them. Only ever in, so the
    // crown stays inside what the plane collides with (see crownLayout.ts).
    const notch = smoothstep(0.1, 0.6, mx_noise_float(frame.add(seed.mul(97)).div(LUMPS_SIZE)));
    const drawnIn = conifer.select(float(0), notch.mul(LUMPS_DEEP).mul(smoothstep(-0.15, 0.15, unit.y)));
    const local = frame.mul(float(1).sub(drawnIn)).mul(keep).mul(float(1).sub(hollow));
    const flat = foot.add(vec3(local.x.mul(c).add(local.z.mul(s)), local.y, local.z.mul(c).sub(local.x.mul(s))));
    // The skirt reaches down to the ground beneath it, so that on a slope no crown hangs
    // over the ground on its downhill side.
    const below = texture(this.map, flat.xz.add(MAP_HALF).div(2 * MAP_HALF)).level(float(0)).r.add(MAP_BASE - SINK - 0.5);
    const skirt = unit.y.lessThan(-0.2).and(keep.greaterThan(0));
    const drop = skirt.select(min(flat.y, below).sub(flat.y), float(0));
    const position = Fn(() => {
      // Normals: the dome's take the inverse of the stretch; the cone's lean out by its slope.
      const domeNormal = normalGeometry.div(stretch);
      const coneNormal = vec3(out.x.mul(stretch.y), stretch.x, out.y.mul(stretch.y));
      const n = normalize(conifer.select(coneNormal, domeNormal));
      normalLocal.assign(vec3(n.x.mul(c).add(n.z.mul(s)), n.y, n.z.mul(c).sub(n.x.mul(s))));
      return flat.add(vec3(0, drop, 0));
    })();
    // The skin is laid out on the skirt where it hangs, not where it would be without the drop,
    // or its clumps are drawn out into streaks down the skirt.
    const skin = frame.add(vec3(0, drop.div(max(keep, 0.05)), 0));
    return { position, hue: varying(crown.hue), skin: { frame: varying(skin), seed: varying(seed), conifer: varying(conifer.select(float(1), float(0))) } };
  }

  /**
   * Sprays of leaves on the crowns near the camera, as on the trees by the viewpoint (see
   * leaves.ts): a smooth crown reads as moss close up, the cards give it a leafy skin and a
   * ragged outline. Each crown in a square around the camera carries `perCrown` cards, each
   * at a place on its crown picked from the crown's cell and the card's number, so the cards
   * stay put as the camera moves. On a broadleaf crown the cards gather in clumps that stand
   * out from the dome, lit on top and dark at their edges, as the clusters of leaves on a
   * real crown are; on a conifer they cover the cone, more toward its broad foot.
   */
  private sprayNodes(index: number) {
    const tier = SPRAYS[index];
    const before = index > 0;
    const after = index < SPRAYS.length - 1;
    const columns = 2 * Math.ceil(tier.outer / CELL) + 2;
    const card = instanceIndex.mod(uint(tier.perCrown));
    const { cx, cz } = this.cellOf(instanceIndex.div(uint(tier.perCrown)), columns);
    const crown = this.crownOf(cx, cz);
    const { conifer, stretch, turn } = crown;
    // Numbers of the card's own, and of its clump: from its crown's cell and its number on the crown.
    const seed = crown.key.mul(uint(512)).add(card);
    const random = (stream: number): FloatNode => hash(seed.add(uint(stream * 536_870_912)));
    let keep = this.keepOf(crown, before ? tier.inner - HANDOVER : tier.inner, tier.outer, !after, tier.fade);
    // Handing the crowns over between tiers, each card at its own distance (see HANDOVER): the
    // cards of the nearer tier shrink away as the camera draws back past their line, and those
    // of the further tier grow in.
    const range = this.rangeOf(crown);
    const line = (edge: number) => float(edge).sub(random(5).mul(HANDOVER - HANDOVER_STEP));
    if (after) keep = keep.mul(float(1).sub(smoothstep(line(tier.outer).sub(HANDOVER_STEP), line(tier.outer), range)));
    if (before) keep = keep.mul(smoothstep(line(tier.inner).sub(HANDOVER_STEP), line(tier.inner), range));
    const clump = card.mod(uint(tier.clumps));
    const clumpSeed = crown.key.mul(uint(64)).add(clump);
    const clumpRandom = (stream: number): FloatNode => hash(clumpSeed.add(uint(stream * 536_870_912 + 268_435_456)));

    // Broadleaf: the clumps spread evenly over the dome and its skirt, on a spiral from the
    // top down (each a step of the golden angle round from the last), turned and jostled a
    // little on each crown; each card within the tier's spread of its clump's middle, evenly.
    const step = clump.toFloat();
    const crownTurn = hash(crown.key.add(uint(3_758_096_384))).mul(Math.PI * 2);
    const clumpAround = step.mul(2.39996).add(crownTurn).add(clumpRandom(0).sub(0.5).mul(0.5));
    const clumpY = float(1).sub(step.add(0.5).add(clumpRandom(1).sub(0.5).mul(0.6)).div(tier.clumps).mul(1 - SKIRT_LOW));
    const spread = random(1).sqrt().mul(tier.spread);
    const angle = random(0).mul(Math.PI * 2);
    const clumpAcross = float(1).sub(clumpY.mul(clumpY)).max(0).sqrt();
    const around = clumpAround.add(cos(angle).mul(spread).div(clumpAcross.max(0.35)));
    // Where the card falls on the spiral. Above the rim it lies on the dome; below it, it hangs
    // on the skirt (see hang below) where that reaches down to lower ground, and otherwise it
    // folds back up onto the low part of the dome.
    const fall = clamp(clumpY.add(sin(angle).mul(spread)), SKIRT_LOW, 1);
    const low = fall.lessThan(RIM);
    const y = low.select(float(2 * RIM).sub(fall), fall);
    const across = float(1).sub(y.mul(y)).max(0).sqrt();
    // The lumps of domeLumps in crownLayout.ts, so that the cards lie on the drawn dome.
    const lumpsAt = (height: FloatNode, out: FloatNode) =>
      float(1)
        .add(cos(around.mul(3).add(1.3)).mul(float(1).sub(height)).mul(0.1))
        .add(cos(around.mul(5).sub(0.4)).mul(out).mul(0.07))
        .add(cos(height.mul(7).add(around.mul(2))).mul(0.05));
    // Each clump a mound standing out from the dome: highest in its middle.
    const inClump = float(1).sub(spread.div(tier.spread).pow(2));
    const sphere = vec3(across.mul(cos(around)), y, across.mul(sin(around)));
    const dome = sphere.mul(lumpsAt(y, across).add(inClump.mul(CLUMP_BULGE)));
    // Conifer: anywhere on the cone, more toward its broad foot.
    const coneAround = random(0).mul(Math.PI * 2);
    const level = float(1).sub(random(1).sqrt());
    const taper = pow(float(1).sub(level), CONE_TAPER);
    const cone = vec3(taper.mul(cos(coneAround)), level, taper.mul(sin(coneAround)));
    // On the crown as it is drawn: at its size where it grows less than fully.
    const local = conifer.select(cone, dome).mul(stretch).mul(crown.grow);
    const coneNormal = vec3(cos(coneAround).mul(stretch.y), stretch.x, sin(coneAround).mul(stretch.y));
    const normal = normalize(conifer.select(coneNormal, sphere.div(stretch)));
    const c = cos(turn);
    const s = sin(turn);
    const turned = (v: THREE.Node<"vec3">) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
    const foot = vec3(crown.x, crown.ground.add(crown.raise.mul(crown.grow)), crown.z);
    // A broadleaf crown bigger than most carries bigger cards, so that it is as fully covered
    // as a middling one rather than a bare dome with a few sprays on it.
    const bigger = conifer.select(float(1), clamp(stretch.x.add(stretch.z).div(2 * 5.2), 0.85, 1.7));
    const width = random(2).mul(0.5).add(0.75).mul(tier.size).mul(keep).mul(bigger);
    // The card stands a little proud of the crown, so its edge breaks the outline.
    let worldNormal: THREE.Node<"vec3"> = turned(normal);
    let centre: THREE.Node<"vec3"> = foot.add(turned(local)).add(worldNormal.mul(width.mul(0.18)));
    // On a slope, or under a crown lifted clear of the rest, the skirt reaches down to the
    // ground (see crownNodes) and would show as a bare wall under the leaves: the cards that
    // fall below the rim hang on it instead, from the rim down to the ground, facing out.
    const rimOut = vec3(cos(around), 0, sin(around)).mul(lumpsAt(float(RIM), float(1)).mul(0.98));
    const rim = foot.add(turned(rimOut.mul(stretch).mul(crown.grow))).add(vec3(0, stretch.y.mul(crown.grow).mul(RIM), 0));
    const below = texture(this.map, rim.xz.add(MAP_HALF).div(2 * MAP_HALF)).level(float(0)).r.add(MAP_BASE - SINK);
    const drop = float(RIM).sub(fall).div(RIM - SKIRT_LOW);
    const hang = low.and(conifer.not()).and(below.lessThan(rim.y.sub(1)));
    const sideNormal = turned(normalize(vec3(cos(around).div(stretch.x), 0, sin(around).div(stretch.z))));
    worldNormal = hang.select(sideNormal, worldNormal);
    centre = hang.select(vec3(rim.x, mix(rim.y, below.add(0.4), drop), rim.z).add(sideNormal.mul(width.mul(0.18))), centre);
    // Low on a crown little light arrives, as on the baked trees, and less at a clump's edge
    // than on its top, which is what tells one clump from the next; under the rim, least.
    const height = conifer.select(level, y);
    const clumpLight = conifer.select(float(1), inClump.mul(0.5).add(0.5));
    const occlusion = hang.select(mix(float(0.3), float(0.12), drop), smoothstep(-0.15, 0.85, height).mul(0.75).add(0.1)).mul(clumpLight);
    const stand = mx_noise_float(centre.mul(0.018)).mul(0.5).add(0.5);
    const tone = clamp(crown.hue.mul(0.75).add(stand.mul(0.25)).add(clumpRandom(2).sub(0.5).mul(0.14)).add(random(3).sub(0.5).mul(0.1)).sub(0.05), 0, 1);
    return { centre, normal: worldNormal, width, spin: random(4).mul(Math.PI * 2), tone, occlusion, seed };
  }

  /**
   * How much of the ground at a point of the ground mesh lies under the crowns, 0 to 1: for
   * its material, which there shows only the shade between them.
   */
  groundCover(): FloatNode {
    const p = positionWorld;
    const grow = texture(this.map, p.xz.add(MAP_HALF).div(2 * MAP_HALF)).g;
    const edge = float(1).sub(smoothstep(EDGE_START, EDGE_END, p.xz.length()));
    const near = float(1).sub(smoothstep(this.outer - FADE, this.outer, p.sub(this.viewer).length()));
    return grow.mul(edge).mul(near);
  }

  /**
   * The crowns past the meshes, painted onto the ground mesh (see createCanopyMaterial): at a
   * point of the ground, the crowns of its cell and of the eight around it, laid out as the
   * meshes lay them out, and the highest of them there. So where a crown's mesh sinks away
   * past FAR metres the same crown carries on, painted in its place, and from far off or high
   * up the forest still shows its crowns and the deep shade between them. The painted crowns
   * are round, a dome or a cone each: from where they are seen, too far for a crown's lumps
   * and lean to show.
   *
   * Only worked out where it shows: past where the meshes cover the ground, and where a crown
   * is more than a few pixels across (PAINTED_SEEN); and of the nine crowns, only for those
   * that can reach the point. `light` is the direction toward the light on leaves.
   */
  paintedCanopy(light: THREE.Vector3): PaintedCanopy {
    const p = positionWorld;
    const toLight = uniform(light);
    const footprint = max(dFdx(positionView).length(), dFdy(positionView).length());
    const grow = texture(this.map, p.xz.add(MAP_HALF).div(2 * MAP_HALF)).g.mul(float(1).sub(smoothstep(EDGE_START, EDGE_END, p.xz.length())));
    // How far the point is out past the ground the crown meshes cover: 0 within it, 1 past their last crowns.
    const beyond = smoothstep(this.outer - FADE, this.outer, p.sub(this.viewer).length());
    const wanted = footprint.lessThan(PAINTED_SEEN[1]).and(grow.greaterThan(0.001)).and(beyond.greaterThan(0.001));
    // Seen from overhead a crown covers a round patch of ground; seen across a slope, a round
    // patch of the slope. A crown stands up from the ground, so it covers what lies within its
    // width of its middle across the line of sight, wherever that is: seen from the side, a
    // long patch of ground behind it. That is kept to PAINTED_REACH times its width, or it
    // would reach past the cells looked at here.
    const view = normalize(p.sub(cameraPosition));
    const facing = dot(view, normalWorld).abs();
    const square = facing.mul(facing);
    const keepAhead = clamp(float(1 / (PAINTED_REACH * PAINTED_REACH)).sub(square).div(max(float(1).sub(square), 0.001)), 0, 1);
    const found = Fn(() => {
      const top = float(-1).toVar();
      const edge = float(-CELL).toVar();
      const hue = float(0.5).toVar();
      const lit = float(1).toVar();
      If(wanted, () => {
        const cx = floor(p.x.div(CELL));
        const cz = floor(p.z.div(CELL));
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            // First, cheaply, whether this cell's crown could reach the point at its biggest.
            const key: UintNode = uint(cx.add(dx + CELL_OFFSET)).add(uint(cz.add(dz + CELL_OFFSET)).mul(uint(CELL_ROW)));
            const random = (stream: number): FloatNode => hash(key.add(uint(stream * STREAM)));
            const x = cx.add(dx + 0.5).add(random(R.x).sub(0.5).mul(0.8)).mul(CELL);
            const z = cz.add(dz + 0.5).add(random(R.z).sub(0.5).mul(0.8)).mul(CELL);
            const size = random(R.size);
            const reach = size.mul(size.sqrt()).mul(0.85).add(0.8).mul((CELL / 2) * BROAD_SCALE * 1.25 * PAINTED_REACH * (1 + SLOPE_SPREAD));
            If(p.xz.sub(vec2(x, z)).length().lessThan(reach), () => {
              const crown = this.crownOf(cx.add(dx), cz.add(dz));
              const width = crown.stretch.x.add(crown.stretch.z).mul(0.5).mul(crown.grow);
              const tall = crown.stretch.y.mul(crown.grow);
              const offset = p.sub(vec3(crown.x, crown.ground.add(SINK), crown.z));
              const ahead = dot(offset, view);
              const away = sqrt(max(dot(offset, offset).sub(float(1).sub(keepAhead).mul(ahead.mul(ahead))), 0));
              const out = away.div(max(width, 0.01));
              // A dome rounded off toward its rim, as a crown's lumps round it; a cone curved in toward its tip.
              const dome = max(float(1).sub(out.mul(out)), 0);
              const coneOut = pow(min(out, 1), 1 / CONE_TAPER);
              const cone = max(float(1).sub(coneOut), 0);
              const up = crown.conifer.select(cone, dome);
              const height = crown.stretch.y.mul(up).add(crown.raise).mul(crown.grow);
              If(out.lessThan(1).and(crown.grow.greaterThan(0.02)).and(height.greaterThan(top)), () => {
                // The crown's surface there leans out from its middle, steeper toward its rim:
                // lit on the side toward the light, darker on the far side and down its sides,
                // where its neighbours shade it.
                const slope = crown.conifer.select(coneOut.div(max(out.mul(out), 0.0004)).mul(1 / CONE_TAPER), float(2)).mul(tall).div(max(width, 0.01));
                const lean = offset.xz.div(max(width, 0.01)).mul(slope);
                const toward = smoothstep(-0.25, 0.75, dot(normalize(vec3(lean.x, 1, lean.y)), toLight));
                top.assign(height);
                hue.assign(crown.hue);
                lit.assign(mix(float(PAINTED_RIM_SHADE), float(1), smoothstep(0, 0.8, up)).mul(mix(float(PAINTED_FAR_SIDE), float(1), toward)));
              });
              edge.assign(max(edge, width.sub(away)));
            });
          }
        }
      });
      return vec4(top, edge, hue, lit);
    })();
    return { top: found.x, edge: found.y, hue: found.z, lit: found.w, share: grow.mul(beyond), facing };
  }

  /** Moves the grid with the camera. Call once a frame, before drawing. */
  update(camera: THREE.Camera): void {
    this.centre.value.set(Math.floor(camera.position.x / CELL), Math.floor(camera.position.z / CELL));
    this.viewer.value.copy(camera.position);
    // From the camera's own turn (it has no parent), which is up to date even before the
    // frame's matrices are.
    this.right.value.set(1, 0, 0).applyQuaternion(camera.quaternion);
    this.up.value.set(0, 1, 0).applyQuaternion(camera.quaternion);
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const material of this.materials) material.dispose();
    for (const geometry of this.geometries) geometry.dispose();
    this.leafTexture?.dispose();
    this.map.dispose();
  }
}
