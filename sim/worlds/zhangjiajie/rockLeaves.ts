import * as THREE from "three/webgpu";
import { abs, attribute, cameraPosition, clamp, float, fract, hash, max, mix, pow, smoothstep, step, uint, uniform } from "three/tsl";
import type { WorldAssets } from "./assets";
import {
  FULL_DENSITY,
  FULL_SIZE,
  NEAR_HANDOVER,
  NEAR_STEP,
  NEAR_THINNING,
  cardShade,
  coverDensityNode,
  createCardMaterial,
  createLeafTexture,
  nearDensityNode,
  nearShare,
  viewpointCoverWins,
  writeCardShade,
  type NearCover,
} from "./leaves";
import { CUT_OUT_ORDER, type SceneLight } from "./materials";

/**
 * Sprays of leaves on the plants of the pillars around the camera, wherever it flies.
 *
 * The plants on the pillars are baked as lumpy skins (see tools/worldgen/lib/canopy.mjs), a
 * few metres to a triangle: right from afar, but flying past a wall the shrubs on it show as
 * faceted lumps with straight edges. LeafCards covers the pillars around the viewpoint in
 * sprays of leaves once, when the world loads; this covers the pillars around the camera, as
 * it flies, with the same sprays.
 *
 * Each pillar shape's plants are cut into patches about PATCH metres across. A patch near the
 * camera is scattered with cards in a fixed random order, so the first n cards of a patch are
 * always the same n: the nearer the patch, the more of its cards are drawn. Each card is shown
 * or dropped at its own distance from the camera, so cards come and go one by one, never a
 * patch at once. Cards live in blocks of BLOCK slots in one buffer, handed to patches as they
 * come within reach and taken back as they leave, and the buffer is drawn in one call.
 */

/** The size of a patch of plants, metres in the shape's own space. */
const PATCH = 16;
/** Cards per block of the buffer: small, as a far patch wants only a few. */
const BLOCK = 8;
/** Cards are handed to a patch this many metres before the camera is near enough to draw them, so that they are ready in time. */
const AHEAD = 10;
/** And taken back only once the camera is this much further away again, so that a patch at the edge does not change hands every frame. */
const LINGER = 10;
/**
 * At most about this long, milliseconds, goes on working out new cards in a frame, unless the
 * camera has jumped: first for the patches already short of cards that should show, then for
 * those AHEAD, nearest first in each; the rest wait a frame.
 */
const FILL_TIME = 1.5;
/**
 * A pillar whose plants are all further than this from the camera, metres, is looked at only
 * one frame in SELDOM, each pillar on a frame of its own so that the work is spread evenly:
 * that far off its patches want new cards only slowly, and AHEAD covers the few metres the
 * camera moves in between.
 */
const EVERY_FRAME = 80;
const SELDOM = 4;
/** A move of more than this many metres between frames is a jump (a bookmark, a restart): everything in reach is filled at once. */
const JUMP = 60;
/**
 * When the patches in reach want more than this share of the buffer, the cover draws its
 * full distance in a little each frame, so that every patch thins out a little rather than the
 * far ones going without; below the lower share it lets it out again, more slowly.
 */
const CROWDED = 0.8;
const ROOMY = 0.65;
/** The full distance is never drawn in below this share of the one asked for. */
const LEAST_FULL = 0.4;
/** The rank given to an empty slot, which keeps it from ever being drawn. */
const EMPTY = 1e9;
/** Card centres stand out from the plants' skin by this share of the card's width, so their edges break the outline, as in LeafCards. */
const PROUD = 0.18;

/** One patch of a shape's plants, in the shape's own metres. */
interface Patch {
  /** Its triangles, as their numbers in the shape's index. */
  triangles: Uint32Array;
  /** The running total of their areas, to pick a triangle in proportion to its area. */
  cumulative: Float32Array;
  area: number;
  /** How much of its area faces up or down rather than sideways, 0 to 1: the share that grows with a pillar's breadth rather than its height. */
  flat: number;
  x: number;
  y: number;
  z: number;
  radius: number;
}

/** A pillar shape's plants, ready to scatter cards over. */
interface ShapePlants {
  positions: Float32Array;
  normals: Float32Array;
  /** Per vertex: the baked shade of the plants (ambient occlusion) and the tree's own shade of green. */
  shade: Float32Array;
  index: Uint32Array;
  patches: Patch[];
  /** The seed of the shape's cards. */
  seed: number;
}

/** One pillar standing in the world, and the cards it holds. */
interface Pillar {
  shape: number;
  matrix: THREE.Matrix4;
  normalMatrix: THREE.Matrix3;
  /** A sphere around the whole pillar, for a quick test of whether any of it is in reach. */
  centre: THREE.Vector3;
  radius: number;
  /** How much a patch's radius grows in the world: the larger of the two scales. */
  grow: number;
  scale: number;
  scaleY: number;
  /** Whether the pillar also has the viewpoint's cards (see LeafCards), which it shares with them. */
  shared: boolean;
  /** Per patch, in the world: centre (x, y, z) and radius, worked out when the pillar first comes near. */
  patches: Float32Array | null;
  /** Per patch, how many cards it has in all at this pillar's size. */
  counts: Uint32Array | null;
  /** Per patch, the blocks it holds, in order: block k holds its cards k * BLOCK to (k + 1) * BLOCK - 1. */
  blocks: (number[] | undefined)[];
  held: number;
  /** The blocks its patches wanted when it was last looked at. */
  demand: number;
}

/** A well-mixed 32-bit hash. */
function mix32(value: number): number {
  let x = value >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

/** The random number (0 to 1) number `salt` of card `card` of a patch with this seed: any card can be worked out on its own. */
function cardRandom(seed: number, card: number, salt: number): number {
  return mix32(seed ^ mix32(card * 8 + salt + 1)) / 4294967296;
}

/** Free blocks, smallest first, so the cards in use stay packed at the front of the buffer. */
class FreeBlocks {
  private readonly heap: number[] = [];

  constructor(count: number) {
    for (let i = 0; i < count; i++) this.heap.push(i);
  }

  get size(): number {
    return this.heap.length;
  }

  take(): number {
    const heap = this.heap;
    const top = heap[0];
    const last = heap.pop() as number;
    if (heap.length > 0) {
      // Sift the last block down from the root to where it belongs.
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        let value = last;
        if (left < heap.length && heap[left] < value) {
          smallest = left;
          value = heap[left];
        }
        if (right < heap.length && heap[right] < value) {
          smallest = right;
          value = heap[right];
        }
        if (smallest === i) break;
        heap[i] = heap[smallest];
        i = smallest;
      }
      heap[i] = last;
    }
    return top;
  }

  give(block: number): void {
    const heap = this.heap;
    let i = heap.length;
    heap.push(block);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent] <= block) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = block;
  }
}

export class RockLeaves {
  readonly mesh: THREE.Mesh;
  /** The distance out to which the cover is full, metres: the one asked for, or less while the buffer is crowded (see CROWDED). */
  readonly full = uniform(0);
  private fullNow: number;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly material: THREE.MeshStandardNodeMaterial;
  private readonly leafTexture: THREE.DataTexture;
  private readonly centres: Float32Array;
  private readonly normals: Int8Array;
  private readonly data: Uint8Array;
  private readonly shades: Uint8Array;
  private readonly centreAttribute: THREE.InstancedBufferAttribute;
  private readonly normalAttribute: THREE.InstancedBufferAttribute;
  private readonly dataAttribute: THREE.InstancedBufferAttribute;
  private readonly shadeAttribute: THREE.InstancedBufferAttribute;
  private readonly free: FreeBlocks;
  private readonly inUse: Uint8Array;
  /** One past the last block in use: the buffer is drawn up to here. */
  private top = 0;
  private readonly dirty: number[] = [];
  private readonly shapes: (ShapePlants | null | undefined)[];
  private readonly pillars: Pillar[] = [];
  private readonly right = uniform(new THREE.Vector3(1, 0, 0));
  private readonly up = uniform(new THREE.Vector3(0, 1, 0));
  private readonly camera = new THREE.Vector3();
  private readonly last = new THREE.Vector3();
  private started = false;
  private readonly seed: number;
  /** Patches that wanted more cards than there was room for, last frame. */
  private short = 0;
  /** Frames since the start, to spread the far pillars over frames (see SELDOM). */
  private frame = 0;

  /**
   * @param assets   The baked world: its pillar shapes, their plants and where the pillars stand.
   * @param cover    How the cards thin out with distance from the camera, and how far they reach.
   * @param capacity How many cards the buffer holds.
   * @param shared   Whether a pillar (by its number in world.json) also has the viewpoint's cards.
   * @param viewpoint Where the viewpoint's cards are centred (see LeafCards).
   * @param random   A seeded source of numbers in 0..1.
   * @param light    The scene's light, as for the other foliage.
   */
  constructor(
    private readonly assets: WorldAssets,
    private readonly cover: NearCover,
    capacity: number,
    shared: (pillar: number) => boolean,
    viewpoint: THREE.Vector3,
    random: () => number,
    light: SceneLight,
  ) {
    this.fullNow = cover.full;
    this.full.value = cover.full;
    const blocks = Math.max(1, Math.floor(capacity / BLOCK));
    const slots = blocks * BLOCK;
    this.centres = new Float32Array(slots * 4);
    for (let i = 3; i < this.centres.length; i += 4) this.centres[i] = EMPTY;
    this.normals = new Int8Array(slots * 4);
    this.data = new Uint8Array(slots * 4);
    this.shades = new Uint8Array(slots * 4);
    this.free = new FreeBlocks(blocks);
    this.inUse = new Uint8Array(blocks);
    this.seed = Math.floor(random() * 4294967296);

    const { shapes, instances } = assets.data;
    this.shapes = new Array(shapes.length).fill(undefined);
    const up = new THREE.Vector3(0, 1, 0);
    instances.forEach(([shapeIndex, x, y, z, turn, scale, scaleY], index) => {
      const shape = shapes[shapeIndex];
      // The ground chunks have their own cards and the crowns of crowns.ts.
      if (shape.box || shape.canopyLods === 0) return;
      const matrix = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(up, turn), new THREE.Vector3(scale, scaleY, scale));
      const half = (shape.height * scaleY) / 2;
      this.pillars.push({
        shape: shapeIndex,
        matrix,
        normalMatrix: new THREE.Matrix3().getNormalMatrix(matrix),
        centre: new THREE.Vector3(x, y + half, z),
        // The plants reach a little past the rock, and the skirt's trees past the shape's radius.
        radius: Math.hypot(shape.radius * scale * 1.15 + 12, half + 12),
        grow: Math.max(scale, scaleY),
        scale,
        scaleY,
        shared: shared(index),
        patches: null,
        counts: null,
        blocks: [],
        held: 0,
        demand: 0,
      });
    });
    // Each pillar shape's plants are cut into patches now, while the world loads, rather than
    // the first time a pillar of that shape comes in reach, which held up that frame.
    for (const pillar of this.pillars) if (this.shapes[pillar.shape] === undefined) this.shapes[pillar.shape] = this.build(pillar.shape);

    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    // Left at the default usage: three sends a buffer marked for dynamic drawing whole every
    // frame, whatever ranges are marked, which here came to megabytes a frame. At the default
    // usage only the ranges flush() marks are sent, and only in frames where cards changed.
    this.centreAttribute = new THREE.InstancedBufferAttribute(this.centres, 4);
    this.normalAttribute = new THREE.InstancedBufferAttribute(this.normals, 4, true);
    this.dataAttribute = new THREE.InstancedBufferAttribute(this.data, 4, true);
    this.shadeAttribute = new THREE.InstancedBufferAttribute(this.shades, 4, true);
    geometry.setAttribute("rockCardCentre", this.centreAttribute);
    geometry.setAttribute("rockCardNormal", this.normalAttribute);
    geometry.setAttribute("rockCardData", this.dataAttribute);
    geometry.setAttribute("rockCardShade", this.shadeAttribute);
    // One block is always drawn, empty at first, so the shader is ready before the first card is.
    geometry.instanceCount = BLOCK;
    this.geometry = geometry;

    this.leafTexture = createLeafTexture(random);
    const cardCentre = attribute("rockCardCentre", "vec4");
    const cardNormal = attribute("rockCardNormal", "vec4");
    const cardData = attribute("rockCardData", "vec4");
    const shade = cardShade(attribute("rockCardShade", "vec4"));
    const centre = cardCentre.xyz;
    // A card's rank: its place in its patch's order, as a share of the patch's cards.
    const rank = cardCentre.w;
    const range = centre.sub(cameraPosition).length();
    // How far in from the edge of reach this card goes, 0 to 1, and (from the sign) whether
    // its pillar shares the viewpoint's cards.
    const jitter = abs(cardNormal.w);
    const onShared = float(1).sub(step(0, cardNormal.w));
    // The cards a patch wants at a distance are those whose rank is below nearShare(distance):
    // so a card is drawn out to the distance where that share falls to its rank, and shrinks
    // away over the last part of the way.
    const dropAt = this.full.div(pow(max(rank, 0.000001), 1 / NEAR_THINNING));
    const kept = float(1).sub(smoothstep(dropAt.mul(0.85), dropAt, range));
    const edge = float(cover.range).sub(jitter.mul(NEAR_HANDOVER));
    const inReach = float(1).sub(smoothstep(edge.sub(NEAR_STEP), edge, range));
    // On a pillar that has the viewpoint's cards too, a card is drawn only where these are the
    // denser (see viewpointCoverWins), at its own line between the two.
    const spread = fract(cardData.w.mul(13.7));
    const theirs = coverDensityNode(centre.sub(uniform(viewpoint.clone())).length());
    const ours = nearDensityNode(range, this.full, cover.range, jitter);
    const shown = mix(float(1), float(1).sub(viewpointCoverWins(theirs, ours, spread)), onShared);
    // Fewer cards further away, each larger, so that between them they still cover the plants.
    const size = float(FULL_SIZE).mul(mix(float(0.75), float(1.25), cardData.x)).mul(pow(max(float(1), range.div(this.full)), NEAR_THINNING / 2));
    const normal = cardNormal.xyz;
    const seed = uint(cardData.w.mul(255)).add(uint(clamp(rank, 0, 1).mul(65535)).mul(uint(256)));
    const stand = shade.forest;
    this.material = createCardMaterial(
      {
        centre: centre.add(normal.mul(size.mul(PROUD))),
        normal,
        width: size.mul(kept).mul(inReach).mul(shown),
        spin: cardData.w.mul(Math.PI * 2),
        tone: clamp(cardData.z.mul(0.75).add(stand.mul(0.25)).add(hash(seed.add(31337)).sub(0.5).mul(0.16)).sub(0.05), 0, 1),
        occlusion: smoothstep(0.15, 0.8, cardData.y),
        onRock: float(1),
        seed,
        clumps: shade.clumps,
      },
      { right: this.right, up: this.up },
      this.leafTexture,
      light,
    );

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = "rock-leaf-cards";
    this.mesh.renderOrder = CUT_OUT_ORDER;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    // The cards move with the camera: there is no fixed box to cull them by.
    this.mesh.frustumCulled = false;
  }

  /** Cards held by patches now, including the shrinking ones. */
  get count(): number {
    let blocks = 0;
    for (let i = 0; i < this.top; i++) blocks += this.inUse[i];
    return blocks * BLOCK;
  }

  /** How many patches went without all the cards they wanted last frame, for lack of room or time. */
  get shortOfRoom(): number {
    return this.short;
  }

  /** The distance out to which the cover is full now, metres. */
  get fullDistance(): number {
    return this.fullNow;
  }

  /** Hands cards to the patches coming within reach, takes them back from those leaving, and turns the cards to face the camera. Call once a frame. */
  update(camera: THREE.Camera): void {
    this.right.value.setFromMatrixColumn(camera.matrixWorld, 0);
    this.up.value.setFromMatrixColumn(camera.matrixWorld, 1);
    const position = this.camera.setFromMatrixPosition(camera.matrixWorld);
    const jumped = !this.started || position.distanceTo(this.last) > JUMP;
    this.started = true;
    this.last.copy(position);
    const reach = this.cover.range + AHEAD;
    const cover = { full: this.fullNow, range: this.cover.range };
    /** Blocks wanted by all the patches in reach. */
    let demand = 0;
    this.frame++;

    const wanted: { pillar: Pillar; patch: number; distance: number; blocks: number; late: boolean }[] = [];
    for (let i = 0; i < this.pillars.length; i++) {
      const pillar = this.pillars[i];
      const away = position.distanceTo(pillar.centre) - pillar.radius;
      if (away > reach + LINGER) {
        if (pillar.held > 0) for (let p = 0; p < pillar.blocks.length; p++) this.shrink(pillar, p, 0);
        pillar.demand = 0;
        // Far enough that it will not be back soon: its patches are worked out again if it is.
        if (away > reach + 400) {
          pillar.patches = null;
          pillar.counts = null;
        }
        continue;
      }
      const plants = this.shapes[pillar.shape];
      if (!plants) continue;
      if (!jumped && away > EVERY_FRAME && pillar.patches && (i + this.frame) % SELDOM !== 0) {
        demand += pillar.demand;
        continue;
      }
      if (!pillar.patches || !pillar.counts) this.place(pillar, plants);
      const patches = pillar.patches as Float32Array;
      const counts = pillar.counts as Uint32Array;
      let pillarDemand = 0;
      for (let p = 0; p < counts.length; p++) {
        const count = counts[p];
        if (count === 0) continue;
        const dx = patches[p * 4] - position.x;
        const dy = patches[p * 4 + 1] - position.y;
        const dz = patches[p * 4 + 2] - position.z;
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) - patches[p * 4 + 3];
        const held = pillar.blocks[p]?.length ?? 0;
        const need = Math.ceil((count * nearShare(distance - AHEAD, cover)) / BLOCK);
        pillarDemand += need;
        if (need > held) wanted.push({ pillar, patch: p, distance, blocks: need, late: held < Math.ceil((count * nearShare(distance, cover)) / BLOCK) });
        else if (held > 0) {
          const keep = Math.ceil((count * nearShare(distance - AHEAD - LINGER, cover)) / BLOCK);
          if (held > keep) this.shrink(pillar, p, keep);
        }
      }
      pillar.demand = pillarDemand;
      demand += pillarDemand;
    }

    // The patches short of cards that should already show first, then nearest first, so that
    // if the frame's time or the buffer runs out, it is the far patches, whose cards are few
    // and small on screen, that wait.
    wanted.sort((a, b) => (a.late === b.late ? a.distance - b.distance : a.late ? -1 : 1));
    this.short = 0;
    const started = performance.now();
    for (let i = 0; i < wanted.length; i++) {
      const want = wanted[i];
      if (this.free.size === 0 || (!jumped && i > 0 && performance.now() - started > FILL_TIME)) {
        this.short++;
        continue;
      }
      this.grow(want.pillar, want.patch, want.blocks);
    }
    this.flush();

    const room = this.inUse.length;
    if (demand > room * CROWDED) this.fullNow = Math.max(this.cover.full * LEAST_FULL, this.fullNow * 0.985);
    else if (demand < room * ROOMY) this.fullNow = Math.min(this.cover.full, this.fullNow * 1.004);
    this.full.value = this.fullNow;
  }

  /** Cuts a shape's plants into patches. Null if it has none. */
  private build(shapeIndex: number): ShapePlants | null {
    const shape = this.assets.data.shapes[shapeIndex];
    const baked = this.assets.meshes.get(`canopy_${shape.id}_lod0`);
    const indexAttribute = baked?.geometry.getIndex();
    if (!baked || !indexAttribute) return null;
    const position = baked.geometry.getAttribute("position");
    const normal = baked.geometry.getAttribute("normal");
    const color = baked.geometry.getAttribute("color");
    const count = position.count;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const shade = new Float32Array(count * 2);
    const e = baked.matrix.elements;
    for (let i = 0; i < count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      positions[i * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
      positions[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      positions[i * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      // Normals turned by the matrix and made unit length again (as Vector3.transformDirection).
      let nx = 0;
      let ny = 1;
      let nz = 0;
      if (normal) {
        const ax = normal.getX(i);
        const ay = normal.getY(i);
        const az = normal.getZ(i);
        nx = e[0] * ax + e[4] * ay + e[8] * az;
        ny = e[1] * ax + e[5] * ay + e[9] * az;
        nz = e[2] * ax + e[6] * ay + e[10] * az;
        const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= length;
        ny /= length;
        nz /= length;
      }
      normals[i * 3] = nx;
      normals[i * 3 + 1] = ny;
      normals[i * 3 + 2] = nz;
      // Baked vertex colours: ambient occlusion in red, the tree's own shade of green in blue.
      shade[i * 2] = color ? color.getX(i) : 1;
      shade[i * 2 + 1] = color ? color.getZ(i) : 0.5;
    }
    const index = new Uint32Array(indexAttribute.count);
    const source = indexAttribute.array;
    for (let i = 0; i < index.length; i++) index[i] = source[i];

    // Each triangle's patch: the PATCH-metre cell its middle falls in, numbered in the order
    // the cells are first met.
    const triangles = index.length / 3;
    const patchOf = new Uint32Array(triangles);
    const numbers = new Map<number, number>();
    for (let t = 0; t < triangles; t++) {
      const a = index[t * 3] * 3;
      const b = index[t * 3 + 1] * 3;
      const c = index[t * 3 + 2] * 3;
      const ix = Math.floor((positions[a] + positions[b] + positions[c]) / 3 / PATCH) + 1024;
      const iy = Math.floor((positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3 / PATCH) + 1024;
      const iz = Math.floor((positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3 / PATCH) + 1024;
      const key = (iz * 2048 + iy) * 2048 + ix;
      let number = numbers.get(key);
      if (number === undefined) {
        number = numbers.size;
        numbers.set(key, number);
      }
      patchOf[t] = number;
    }
    // Each patch's triangles side by side, in the order of the index.
    const cellCount = numbers.size;
    const starts = new Uint32Array(cellCount + 1);
    for (let t = 0; t < triangles; t++) starts[patchOf[t] + 1]++;
    for (let p = 0; p < cellCount; p++) starts[p + 1] += starts[p];
    const next = starts.slice(0, cellCount);
    const sorted = new Uint32Array(triangles);
    for (let t = 0; t < triangles; t++) sorted[next[patchOf[t]]++] = t;

    const patches: Patch[] = [];
    for (let p = 0; p < cellCount; p++) {
      const list = sorted.subarray(starts[p], starts[p + 1]);
      const cumulative = new Float32Array(list.length);
      let area = 0;
      let flat = 0;
      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      for (let n = 0; n < list.length; n++) {
        const t = list[n];
        const a = index[t * 3] * 3;
        const b = index[t * 3 + 1] * 3;
        const c = index[t * 3 + 2] * 3;
        const abx = positions[b] - positions[a];
        const aby = positions[b + 1] - positions[a + 1];
        const abz = positions[b + 2] - positions[a + 2];
        const acx = positions[c] - positions[a];
        const acy = positions[c + 1] - positions[a + 1];
        const acz = positions[c + 2] - positions[a + 2];
        const nx = aby * acz - abz * acy;
        const ny = abz * acx - abx * acz;
        const nz = abx * acy - aby * acx;
        area += Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;
        flat += Math.abs(ny) / 2;
        cumulative[n] = area;
        minX = Math.min(minX, positions[a], positions[b], positions[c]);
        minY = Math.min(minY, positions[a + 1], positions[b + 1], positions[c + 1]);
        minZ = Math.min(minZ, positions[a + 2], positions[b + 2], positions[c + 2]);
        maxX = Math.max(maxX, positions[a], positions[b], positions[c]);
        maxY = Math.max(maxY, positions[a + 1], positions[b + 1], positions[c + 1]);
        maxZ = Math.max(maxZ, positions[a + 2], positions[b + 2], positions[c + 2]);
      }
      if (area <= 0) continue;
      patches.push({
        triangles: list,
        cumulative,
        area,
        flat: flat / area,
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
        z: (minZ + maxZ) / 2,
        radius: Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2,
      });
    }
    return { positions, normals, shade, index, patches, seed: mix32(this.seed ^ mix32(shapeIndex + 7)) };
  }

  /** Works out where a pillar's patches are in the world and how many cards each has at its size. */
  private place(pillar: Pillar, plants: ShapePlants): void {
    const patches = new Float32Array(plants.patches.length * 4);
    const counts = new Uint32Array(plants.patches.length);
    const v = new THREE.Vector3();
    plants.patches.forEach((patch, p) => {
      v.set(patch.x, patch.y, patch.z).applyMatrix4(pillar.matrix);
      patches.set([v.x, v.y, v.z, patch.radius * pillar.grow], p * 4);
      // Ground and ledges grow with the pillar's breadth in both directions, walls with its breadth and height.
      const area = patch.area * pillar.scale * (patch.flat * pillar.scale + (1 - patch.flat) * pillar.scaleY);
      counts[p] = Math.round(area * FULL_DENSITY);
    });
    pillar.patches = patches;
    pillar.counts = counts;
  }

  /** Gives a patch more blocks, up to `blocks`, and fills them. Returns the number of cards worked out. */
  private grow(pillar: Pillar, p: number, blocks: number): number {
    const plants = this.shapes[pillar.shape];
    if (!plants || !pillar.counts) return 0;
    const list = (pillar.blocks[p] ??= []);
    let cards = 0;
    while (list.length < blocks && this.free.size > 0) {
      const block = this.free.take();
      this.inUse[block] = 1;
      this.top = Math.max(this.top, block + 1);
      this.fill(pillar, plants, p, list.length, block);
      list.push(block);
      pillar.held++;
      cards += BLOCK;
    }
    if (list.length < blocks) this.short++;
    return cards;
  }

  /** Takes a patch's last blocks back until it holds `keep`. */
  private shrink(pillar: Pillar, p: number, keep: number): void {
    const list = pillar.blocks[p];
    if (!list) return;
    while (list.length > keep) {
      const block = list.pop() as number;
      const from = block * BLOCK * 4;
      for (let i = 0; i < BLOCK; i++) this.centres[from + i * 4 + 3] = EMPTY;
      this.inUse[block] = 0;
      this.free.give(block);
      this.dirty.push(block);
      pillar.held--;
    }
    if (list.length === 0) pillar.blocks[p] = undefined;
    while (this.top > 0 && this.inUse[this.top - 1] === 0) this.top--;
  }

  /** Writes cards `part * BLOCK` onward of patch `p` of a pillar into a block. */
  private fill(pillar: Pillar, plants: ShapePlants, p: number, part: number, block: number): void {
    const patch = plants.patches[p];
    const count = (pillar.counts as Uint32Array)[p];
    const seed = mix32(plants.seed ^ mix32(p + 1));
    const { positions, normals, shade, index } = plants;
    const m = pillar.matrix.elements;
    const n = pillar.normalMatrix.elements;
    const sign = pillar.shared ? -1 : 1;
    for (let i = 0; i < BLOCK; i++) {
      const card = part * BLOCK + i;
      const slot = block * BLOCK + i;
      const c = slot * 4;
      if (card >= count) {
        this.centres[c + 3] = EMPTY;
        continue;
      }
      // A triangle in proportion to its area, and a point on it.
      const target = cardRandom(seed, card, 0) * patch.area;
      let lo = 0;
      let hi = patch.cumulative.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (patch.cumulative[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      const t = patch.triangles[lo];
      const ia = index[t * 3];
      const ib = index[t * 3 + 1];
      const ic = index[t * 3 + 2];
      let u = cardRandom(seed, card, 1);
      let v = cardRandom(seed, card, 2);
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      const w = 1 - u - v;
      const x = positions[ia * 3] * w + positions[ib * 3] * u + positions[ic * 3] * v;
      const y = positions[ia * 3 + 1] * w + positions[ib * 3 + 1] * u + positions[ic * 3 + 1] * v;
      const z = positions[ia * 3 + 2] * w + positions[ib * 3 + 2] * u + positions[ic * 3 + 2] * v;
      const nx = normals[ia * 3] * w + normals[ib * 3] * u + normals[ic * 3] * v;
      const ny = normals[ia * 3 + 1] * w + normals[ib * 3 + 1] * u + normals[ic * 3 + 1] * v;
      const nz = normals[ia * 3 + 2] * w + normals[ib * 3 + 2] * u + normals[ic * 3 + 2] * v;
      // Into the world.
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
      this.centres[c] = cx;
      this.centres[c + 1] = cy;
      this.centres[c + 2] = cz;
      this.centres[c + 3] = card / count;
      writeCardShade(this.shades, c, cx, cy, cz);
      const wx = n[0] * nx + n[3] * ny + n[6] * nz;
      const wy = n[1] * nx + n[4] * ny + n[7] * nz;
      const wz = n[2] * nx + n[5] * ny + n[8] * nz;
      const length = Math.sqrt(wx * wx + wy * wy + wz * wz) || 1;
      this.normals[c] = Math.round((wx / length) * 127);
      this.normals[c + 1] = Math.round((wy / length) * 127);
      this.normals[c + 2] = Math.round((wz / length) * 127);
      this.normals[c + 3] = sign * Math.round(2 + 125 * cardRandom(seed, card, 3));
      this.data[c] = Math.floor(cardRandom(seed, card, 4) * 256);
      this.data[c + 1] = Math.round(Math.min(1, Math.max(0, shade[ia * 2] * w + shade[ib * 2] * u + shade[ic * 2] * v)) * 255);
      this.data[c + 2] = Math.round(Math.min(1, Math.max(0, shade[ia * 2 + 1] * w + shade[ib * 2 + 1] * u + shade[ic * 2 + 1] * v)) * 255);
      this.data[c + 3] = Math.floor(cardRandom(seed, card, 5) * 256);
    }
    this.dirty.push(block);
  }

  /** Sends the changed blocks to the GPU, in runs of neighbouring blocks, and sets how much of the buffer is drawn. */
  private flush(): void {
    this.geometry.instanceCount = Math.max(1, this.top) * BLOCK;
    if (this.dirty.length === 0) return;
    const blocks = [...new Set(this.dirty)].sort((a, b) => a - b);
    this.dirty.length = 0;
    let start = blocks[0];
    let end = start;
    const send = (from: number, to: number) => {
      const first = from * BLOCK * 4;
      const length = (to - from + 1) * BLOCK * 4;
      this.centreAttribute.addUpdateRange(first, length);
      this.normalAttribute.addUpdateRange(first, length);
      this.dataAttribute.addUpdateRange(first, length);
      this.shadeAttribute.addUpdateRange(first, length);
    };
    for (let i = 1; i < blocks.length; i++) {
      if (blocks[i] === end + 1) {
        end = blocks[i];
        continue;
      }
      send(start, end);
      start = end = blocks[i];
    }
    send(start, end);
    this.centreAttribute.needsUpdate = true;
    this.normalAttribute.needsUpdate = true;
    this.dataAttribute.needsUpdate = true;
    this.shadeAttribute.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.leafTexture.dispose();
  }
}
