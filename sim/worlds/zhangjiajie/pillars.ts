import * as THREE from "three/webgpu";
import { attribute, interleavedGradientNoise, screenCoordinate } from "three/tsl";
import type { BakedMesh, ShapeInfo, WorldAssets } from "./assets";
import { CUT_OUT_ORDER } from "./materials";

/**
 * Distance at which a pillar of ordinary size steps down to the next detail level, in
 * metres, for a camera with a 60 degree field of view drawing a frame 900 pixels high.
 * The distances stretch with magnification and with the height of the frame, so that the
 * triangles drawn stay about the same size in pixels.
 */
const LOD_DISTANCES = [240, 450, 880];
/** Pillars closer than this always stay in, so that they can cast shadows into view. */
const SHADOW_RANGE = 900;
/**
 * How long a pillar in view takes to change from one detail level to the next, in seconds.
 * Over that time the two are both drawn, each in a share of the pixels that moves from the
 * old level to the new one, so the pillar dissolves from one into the other: swapped in a
 * single frame, a wall of shrubs that the coarser level leaves out would vanish at once.
 */
const CROSSFADE = 0.4;
/** A pillar changes level only once it is this share past the distance at which the levels meet, so one hovering near that distance does not flicker between them. */
const HYSTERESIS = 0.04;
/** A camera that moves further than this in one frame (m) has jumped: the pillars take their new levels at once. */
const JUMP = 60;
/**
 * The layer of the meshes that draw pillars only into the sun's shadow map: pillars out of the
 * frame whose shadows may still fall into it. The camera does not draw this layer, so they cost
 * nothing in the frame itself; the sun's shadow camera draws it as well as the camera's own
 * layers (see shadowLayers).
 */
export const SHADOW_ONLY_LAYER = 6;

/** The layers the sun's shadow camera should draw for a camera: the camera's own, and the pillars drawn only for their shadows. */
export function shadowLayers(camera: THREE.Camera): number {
  return camera.layers.mask | (1 << SHADOW_ONLY_LAYER);
}

/** The detail level for a distance already scaled for the pillar's size and the view. */
function levelAt(scaled: number): number {
  return scaled < LOD_DISTANCES[0] ? 0 : scaled < LOD_DISTANCES[1] ? 1 : scaled < LOD_DISTANCES[2] ? 2 : 3;
}

/**
 * The mask for the meshes that draw pillars changing level (see CROSSFADE). Their `fade`
 * attribute is, for the level coming in, the share of the change done (0 to 1), and for the
 * level going out, 1 plus that share. Each pixel draws one of the two, chosen by a fixed
 * pattern of noise on the screen, so between them they cover the pillar once.
 */
export function crossfadeMask() {
  const fade = attribute<"float">("fade", "float");
  const noise = interleavedGradientNoise(screenCoordinate.xy);
  // Coming in: the pixels whose noise is below the share done. Going out: the others.
  const margin = fade.lessThan(1).select(fade.sub(noise), noise.sub(fade.sub(1)).add(1e-4));
  return margin.greaterThan(0);
}

/** How many slabs, one above another, a pillar is cut into to test whether it is in the frame (see ShapeBounds). */
const SLABS = 8;
/** How many columns across and along a ground chunk is cut into for the same test. */
const COLUMNS = 8;

/**
 * What holds every level of a shape's rock and plants, to test whether it is in the frame, from
 * the baked meshes themselves. For a pillar: the upright cylinder about its axis (`low` and
 * `high`, metres up the shape before it is scaled where it stands, and `reach`, metres out from
 * the axis), and the shape cut into slabs one above another, each held by an upright cylinder
 * about its own middle (`slabs`: x, z, radius, low, high), which follow a tapering or leaning
 * tower far more closely. For a ground chunk: a box over each column of it, in world space. Each
 * triangle lies wholly inside the slab or column its middle falls in, so where none of them is in
 * the frame, nothing of the shape is.
 */
interface ShapeBounds {
  low: number;
  high: number;
  reach: number;
  slabs: Float32Array | null;
  columns: THREE.Box3[] | null;
}

function shapeBounds(shape: ShapeInfo, meshes: Map<string, BakedMesh>): ShapeBounds {
  // Every level's points, in the shape's own metres, and its triangles; the coarsest level of
  // each part is last in its part.
  const parts: { points: Float32Array; index: ArrayLike<number>; coarsest: boolean }[] = [];
  let low = Infinity;
  let high = -Infinity;
  let reach = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [part, lods] of [
    ["rock", shape.rockLods],
    ["canopy", shape.canopyLods],
  ] as const) {
    for (let lod = 0; lod < lods; lod++) {
      const baked = meshes.get(`${part}_${shape.id}_lod${lod}`);
      const index = baked?.geometry.getIndex();
      if (!baked || !index) continue;
      const points = shapePoints(baked);
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i];
        const y = points[i + 1];
        const z = points[i + 2];
        if (y < low) low = y;
        if (y > high) high = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        const out = x * x + z * z;
        if (out > reach) reach = out;
      }
      parts.push({ points, index: index.array, coarsest: lod === lods - 1 });
    }
  }
  reach = Math.sqrt(reach);
  if (parts.length === 0) return { low: 0, high: shape.height, reach: shape.radius, slabs: null, columns: null };

  if (shape.box) {
    // A box over each column: the extent of the triangles whose first points fall in it.
    const across = COLUMNS / Math.max(maxX - minX, 1e-3);
    const along = COLUMNS / Math.max(maxZ - minZ, 1e-3);
    const extent = emptyExtents(COLUMNS * COLUMNS);
    for (const { points: p, index } of parts) {
      for (let t = 0; t < index.length; t += 3) {
        const a = index[t] * 3;
        const b = index[t + 1] * 3;
        const c = index[t + 2] * 3;
        const i = Math.min(COLUMNS - 1, Math.floor((p[a] - minX) * across));
        const j = Math.min(COLUMNS - 1, Math.floor((p[a + 2] - minZ) * along));
        grow(extent, (j * COLUMNS + i) * 6, p, a, b, c);
      }
    }
    const columns: THREE.Box3[] = [];
    for (let k = 0; k < extent.length; k += 6) {
      if (extent[k] > extent[k + 1]) continue;
      columns.push(new THREE.Box3(new THREE.Vector3(extent[k], extent[k + 4], extent[k + 2]), new THREE.Vector3(extent[k + 1], extent[k + 5], extent[k + 3])));
    }
    return { low, high, reach, slabs: null, columns };
  }

  // Each slab's middle, from the points of the coarsest levels in it (the axis where it has none),
  // then the height and the furthest reach from that middle of the triangles whose first points
  // fall in it.
  const up = SLABS / Math.max(high - low, 1e-3);
  const middles = emptyExtents(SLABS);
  for (const { points: p, coarsest } of parts) {
    if (!coarsest) continue;
    for (let i = 0; i < p.length; i += 3) {
      const e = Math.min(SLABS - 1, Math.floor((p[i + 1] - low) * up)) * 6;
      middles[e] = Math.min(middles[e], p[i]);
      middles[e + 1] = Math.max(middles[e + 1], p[i]);
      middles[e + 2] = Math.min(middles[e + 2], p[i + 2]);
      middles[e + 3] = Math.max(middles[e + 3], p[i + 2]);
    }
  }
  // x, z, radius squared and then radius (-1 for an empty slab), low, high.
  const slabs = new Float32Array(SLABS * 5);
  for (let s = 0; s < SLABS; s++) {
    const e = s * 6;
    const known = middles[e] <= middles[e + 1];
    slabs.set([known ? (middles[e] + middles[e + 1]) / 2 : 0, known ? (middles[e + 2] + middles[e + 3]) / 2 : 0, -1, Infinity, -Infinity], s * 5);
  }
  for (const { points: p, index } of parts) {
    for (let t = 0; t < index.length; t += 3) {
      const a = index[t] * 3;
      const b = index[t + 1] * 3;
      const c = index[t + 2] * 3;
      const k = Math.min(SLABS - 1, Math.floor((p[a + 1] - low) * up)) * 5;
      const x = slabs[k];
      const z = slabs[k + 1];
      slabs[k + 2] = Math.max(slabs[k + 2], (p[a] - x) ** 2 + (p[a + 2] - z) ** 2, (p[b] - x) ** 2 + (p[b + 2] - z) ** 2, (p[c] - x) ** 2 + (p[c + 2] - z) ** 2);
      slabs[k + 3] = Math.min(slabs[k + 3], p[a + 1], p[b + 1], p[c + 1]);
      slabs[k + 4] = Math.max(slabs[k + 4], p[a + 1], p[b + 1], p[c + 1]);
    }
  }
  for (let k = 2; k < slabs.length; k += 5) if (slabs[k] >= 0) slabs[k] = Math.sqrt(slabs[k]);
  return { low, high, reach, slabs, columns: null };
}

/** A baked mesh's points in the shape's own metres (its quantized positions put back through its matrix). */
function shapePoints(baked: BakedMesh): Float32Array {
  const position = baked.geometry.getAttribute("position");
  const m = baked.matrix.elements;
  const points = new Float32Array(position.count * 3);
  // The baked positions are 16-bit integers standing for -1 to 1, laid out with the other
  // attributes: read straight from the array where they are, which is several times quicker.
  const interleaved = (position as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (position as THREE.InterleavedBufferAttribute) : null;
  const raw = interleaved && interleaved.normalized && interleaved.data.array instanceof Int16Array ? interleaved.data.array : null;
  const stride = interleaved ? interleaved.data.stride : 0;
  const offset = interleaved ? interleaved.offset : 0;
  for (let i = 0; i < position.count; i++) {
    let px: number;
    let py: number;
    let pz: number;
    if (raw) {
      const at = i * stride + offset;
      px = Math.max(raw[at] / 32767, -1);
      py = Math.max(raw[at + 1] / 32767, -1);
      pz = Math.max(raw[at + 2] / 32767, -1);
    } else {
      px = position.getX(i);
      py = position.getY(i);
      pz = position.getZ(i);
    }
    points[i * 3] = m[0] * px + m[4] * py + m[8] * pz + m[12];
    points[i * 3 + 1] = m[1] * px + m[5] * py + m[9] * pz + m[13];
    points[i * 3 + 2] = m[2] * px + m[6] * py + m[10] * pz + m[14];
  }
  return points;
}

/** Room for `count` extents, each [min x, max x, min z, max z, min y, max y], empty to start with. */
function emptyExtents(count: number): Float32Array {
  const extent = new Float32Array(count * 6);
  for (let k = 0; k < extent.length; k += 6) extent.set([Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity], k);
  return extent;
}

/** Grows the extent at `e` (see emptyExtents) to hold the triangle whose points are at a, b and c in `p`. */
function grow(extent: Float32Array, e: number, p: Float32Array, a: number, b: number, c: number): void {
  extent[e] = Math.min(extent[e], p[a], p[b], p[c]);
  extent[e + 1] = Math.max(extent[e + 1], p[a], p[b], p[c]);
  extent[e + 2] = Math.min(extent[e + 2], p[a + 2], p[b + 2], p[c + 2]);
  extent[e + 3] = Math.max(extent[e + 3], p[a + 2], p[b + 2], p[c + 2]);
  extent[e + 4] = Math.min(extent[e + 4], p[a + 1], p[b + 1], p[c + 1]);
  extent[e + 5] = Math.max(extent[e + 5], p[a + 1], p[b + 1], p[c + 1]);
}

interface Instance {
  shape: number;
  /** Foot to object space, without the mesh's own quantization transform. */
  matrix: THREE.Matrix4;
  /** Lower and upper end of the pillar's axis, for the distance to the camera. */
  foot: THREE.Vector3;
  top: THREE.Vector3;
  sphere: THREE.Sphere;
  /**
   * Pillars: the upright cylinder that holds every level of the rock and the plants, the lower
   * and upper ends of its axis and its radius. Whether a pillar is in the frame is tested with
   * it: the sphere, which also holds the pillar, reaches far past a tall, slender one.
   */
  low: THREE.Vector3;
  high: THREE.Vector3;
  reach: number;
  /** Pillars: their slabs (see ShapeBounds) as they stand, in world space: x, z, radius (-1 for none), low, high. */
  slabs: Float32Array | null;
  /** Ground chunks: the box they fill. Their distance is measured to it, not to an axis. */
  box?: THREE.Box3;
  /** Ground chunks: the boxes over their columns (see ShapeBounds). */
  columns?: THREE.Box3[] | null;
  tint: number;
  /** Bigger pillars keep their detail for longer. */
  size: number;
  /** The detail level drawn, or -1 when the pillar was left out last frame. */
  shown: number;
  /** While the pillar changes level (see CROSSFADE): the level it is changing from, and when the change began (ms); -1 otherwise. */
  from: number;
  since: number;
  /** Whether it was in view last frame. */
  seen: boolean;
}

interface Level {
  mesh: THREE.InstancedMesh;
  baked: BakedMesh;
  tint: THREE.InstancedBufferAttribute;
  count: number;
  /** The same level for pillars changing to or from it, each drawn in its share of the pixels. */
  fading: THREE.InstancedMesh;
  fadingTint: THREE.InstancedBufferAttribute;
  fade: THREE.InstancedBufferAttribute;
  fadingCount: number;
  /** For levels that cast shadows: the same level for pillars out of the frame, drawn only into the sun's shadow map (see SHADOW_ONLY_LAYER). */
  shadow: THREE.InstancedMesh | null;
  shadowTint: THREE.InstancedBufferAttribute | null;
  shadowCount: number;
}

/**
 * Every pillar in the valley: one instanced mesh per shape, per detail level
 * and per part (rock, canopy). Each frame the pillars are sorted into detail
 * levels by distance, and those outside the view are left out.
 */
export class PillarField {
  readonly group = new THREE.Group();
  private readonly instances: Instance[] = [];
  /** levels[shape][part][lod] */
  private readonly levels: Level[][][] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly projection = new THREE.Matrix4();
  private readonly scratch = new THREE.Matrix4();
  private readonly closest = new THREE.Vector3();
  private readonly axis = new THREE.Line3();
  private readonly lastCamera = new THREE.Vector3(Infinity, 0, 0);
  /**
   * Frames left in which a hidden pillar is drawn by the fading meshes, so that their shaders
   * are built while the world loads rather than in the middle of a flight, at the first change
   * of level, where building them would stall the frame or leave the pillar out until done.
   */
  private warmFrames = 3;
  private drawn = 0;
  private fadingDrawn = 0;
  private shadowOnly = 0;
  private triangles = 0;
  private shadowTriangles = 0;

  /**
   * @param rock, canopy  The materials of the two parts.
   * @param fading        The same materials masked with crossfadeMask(), for pillars changing level.
   */
  constructor(assets: WorldAssets, rock: THREE.Material, canopy: THREE.Material, fading: { rock: THREE.Material; canopy: THREE.Material }, castShadows: boolean) {
    const { data, meshes } = assets;
    const perShape = data.shapes.map(() => 0);
    const bounds = data.shapes.map((shape) => shapeBounds(shape, meshes));
    const middle = new THREE.Vector3();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (const [shapeIndex, x, y, z, turn, s, sy, tint] of data.instances) {
      const shape: ShapeInfo = data.shapes[shapeIndex];
      perShape[shapeIndex]++;
      position.set(x, y, z);
      quaternion.setFromAxisAngle(up, turn);
      scale.set(s, sy, s);
      if (shape.box) {
        // A piece of the ground, baked where it stands.
        const box = new THREE.Box3(new THREE.Vector3(shape.box[0], shape.box[1], shape.box[2]), new THREE.Vector3(shape.box[3], shape.box[4], shape.box[5]));
        const centre = box.getCenter(new THREE.Vector3());
        this.instances.push({
          shape: shapeIndex,
          matrix: new THREE.Matrix4(),
          foot: centre,
          top: centre,
          sphere: box.getBoundingSphere(new THREE.Sphere()),
          low: centre,
          high: centre,
          reach: 0,
          slabs: null,
          box,
          columns: bounds[shapeIndex].columns,
          tint,
          size: shape.lodScale ?? 1,
          shown: -1,
          from: -1,
          since: 0,
          seen: false,
        });
        continue;
      }
      const top = new THREE.Vector3(x, y + shape.height * sy, z);
      const radius = Math.hypot(shape.radius * s, (shape.height * sy) / 2) + 20;
      // The shape turns about its upright axis and is scaled by s across and sy up (see `matrix`),
      // so its cylinder only scales. A metre to spare all round, and half a metre round each slab.
      const bound = bounds[shapeIndex];
      let slabs: Float32Array | null = null;
      if (bound.slabs) {
        slabs = new Float32Array(bound.slabs.length);
        for (let k = 0; k < slabs.length; k += 5) {
          middle.set(bound.slabs[k], 0, bound.slabs[k + 1]).multiply(scale).applyQuaternion(quaternion);
          const empty = bound.slabs[k + 2] < 0;
          slabs.set([x + middle.x, z + middle.z, empty ? -1 : bound.slabs[k + 2] * s + 0.5, y + bound.slabs[k + 3] * sy - 0.5, y + bound.slabs[k + 4] * sy + 0.5], k);
        }
      }
      this.instances.push({
        shape: shapeIndex,
        matrix: new THREE.Matrix4().compose(position, quaternion, scale),
        foot: new THREE.Vector3(x, y, z),
        top,
        sphere: new THREE.Sphere(new THREE.Vector3(x, y + (shape.height * sy) / 2, z), radius),
        low: new THREE.Vector3(x, y + bound.low * sy - 1, z),
        high: new THREE.Vector3(x, y + bound.high * sy + 1, z),
        reach: bound.reach * s + 1,
        slabs,
        tint,
        // The cliff blocks of the rim are seen across the valley from wherever the plane flies,
        // often side on: they keep their finer levels further out than other pillars, as their
        // coarsest ones turn into angular blobs.
        size: Math.min(shape.kind === "massif" ? 3 : 1.8, Math.max(1, (shape.radius * s) / 60)),
        shown: -1,
        from: -1,
        since: 0,
        seen: false,
      });
    }

    data.shapes.forEach((shape, shapeIndex) => {
      const parts: Level[][] = [];
      for (const [part, material, fadingMaterial, lods] of [
        ["rock", rock, fading.rock, shape.rockLods],
        ["canopy", canopy, fading.canopy, shape.canopyLods],
      ] as const) {
        const list: Level[] = [];
        for (let lod = 0; lod < lods; lod++) {
          const baked = meshes.get(`${part}_${shape.id}_lod${lod}`);
          if (!baked) throw new Error(`The baked scenery is missing ${part}_${shape.id}_lod${lod}. Re-run tools/worldgen.`);
          const capacity = Math.max(1, perShape[shapeIndex]);
          const tint = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
          tint.setUsage(THREE.DynamicDrawUsage);
          baked.geometry.setAttribute("tint", tint);
          const mesh = new THREE.InstancedMesh(baked.geometry, material, capacity);
          mesh.name = `${part}_${shape.id}_lod${lod}`;
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.count = 0;
          // Instances are culled one by one in update(), not as a whole.
          mesh.frustumCulled = false;
          mesh.castShadow = castShadows && lod < 3;
          mesh.receiveShadow = true;
          this.group.add(mesh);
          // The fading copy shares the baked mesh's buffers and has instance data of its own.
          const fadingGeometry = new THREE.BufferGeometry();
          for (const [name, data] of Object.entries(baked.geometry.attributes)) if (name !== "tint") fadingGeometry.setAttribute(name, data);
          fadingGeometry.setIndex(baked.geometry.getIndex());
          const fadingTint = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
          const fade = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
          fadingTint.setUsage(THREE.DynamicDrawUsage);
          fade.setUsage(THREE.DynamicDrawUsage);
          fadingGeometry.setAttribute("tint", fadingTint);
          fadingGeometry.setAttribute("fade", fade);
          const fadingMesh = new THREE.InstancedMesh(fadingGeometry, fadingMaterial, capacity);
          fadingMesh.name = `${part}_${shape.id}_lod${lod}_fading`;
          // Drawn in a share of the pixels, it is cut out: drawn after the solid scenery (see CUT_OUT_ORDER).
          fadingMesh.renderOrder = CUT_OUT_ORDER;
          fadingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          fadingMesh.count = 0;
          fadingMesh.visible = false;
          fadingMesh.frustumCulled = false;
          fadingMesh.castShadow = mesh.castShadow;
          fadingMesh.receiveShadow = true;
          this.group.add(fadingMesh);
          // The shadow-only copy, likewise, for a level that casts shadows.
          let shadow: THREE.InstancedMesh | null = null;
          let shadowTint: THREE.InstancedBufferAttribute | null = null;
          if (mesh.castShadow) {
            const shadowGeometry = new THREE.BufferGeometry();
            for (const [name, data] of Object.entries(baked.geometry.attributes)) if (name !== "tint") shadowGeometry.setAttribute(name, data);
            shadowGeometry.setIndex(baked.geometry.getIndex());
            shadowTint = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
            shadowTint.setUsage(THREE.DynamicDrawUsage);
            shadowGeometry.setAttribute("tint", shadowTint);
            shadow = new THREE.InstancedMesh(shadowGeometry, material, capacity);
            shadow.name = `${part}_${shape.id}_lod${lod}_shadow`;
            shadow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            shadow.count = 0;
            shadow.visible = false;
            shadow.frustumCulled = false;
            shadow.castShadow = true;
            shadow.layers.set(SHADOW_ONLY_LAYER);
            this.group.add(shadow);
          }
          list.push({ mesh, baked, tint, count: 0, fading: fadingMesh, fadingTint, fade, fadingCount: 0, shadow, shadowTint, shadowCount: 0 });
        }
        parts.push(list);
      }
      this.levels.push(parts);
    });
  }

  /**
   * Sorts the pillars into detail levels for this camera. Call once per frame.
   * `frameHeight` is the height of the drawn frame in pixels.
   */
  update(camera: THREE.PerspectiveCamera, frameHeight: number): void {
    camera.updateMatrixWorld();
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projection);
    for (const parts of this.levels) {
      for (const list of parts) {
        for (const level of list) {
          level.count = 0;
          level.fadingCount = 0;
          level.shadowCount = 0;
        }
      }
    }

    const now = performance.now();
    const jumped = this.lastCamera.distanceTo(camera.position) > JUMP;
    this.lastCamera.copy(camera.position);
    this.drawn = 0;
    this.fadingDrawn = 0;
    this.shadowOnly = 0;
    const zoom = (Math.tan((camera.fov * Math.PI) / 360) / Math.tan(Math.PI / 6)) * (900 / Math.max(480, frameHeight));
    for (const instance of this.instances) {
      let distance: number;
      if (instance.box) {
        distance = instance.box.distanceToPoint(camera.position);
      } else {
        this.axis.set(instance.foot, instance.top);
        this.axis.closestPointToPoint(camera.position, true, this.closest);
        distance = this.closest.distanceTo(camera.position);
      }
      const inView = this.frustum.intersectsSphere(instance.sphere);
      if (!inView && distance > SHADOW_RANGE + instance.sphere.radius) {
        instance.shown = -1;
        instance.from = -1;
        instance.seen = false;
        continue;
      }
      const scaled = (distance * zoom) / instance.size;
      let lod = levelAt(scaled);
      // Near the distance where two levels meet, keep the level drawn until a little past it.
      if (instance.shown >= 0 && lod !== instance.shown && levelAt(lod > instance.shown ? scaled / (1 + HYSTERESIS) : scaled * (1 + HYSTERESIS)) === instance.shown) lod = instance.shown;
      // Out of view, a pillar is only there for the shadow it may cast into view: a coarse shape will do.
      if (!inView && lod < 2) lod = 2;

      // A pillar coming into view, or seen from a camera that has jumped, takes its level at
      // once; one in view changes level over CROSSFADE seconds.
      if (instance.shown < 0 || !inView || !instance.seen || jumped) {
        instance.shown = lod;
        instance.from = -1;
      } else if (lod !== instance.shown) {
        if (instance.from === lod) {
          // Turning back part way: the change runs backward from where it had got to.
          const done = Math.min(1, (now - instance.since) / (CROSSFADE * 1000));
          instance.since = now - (1 - done) * CROSSFADE * 1000;
        } else {
          instance.since = now;
        }
        instance.from = instance.shown;
        instance.shown = lod;
      }
      instance.seen = inView;
      let done = 1;
      if (instance.from >= 0) {
        done = (now - instance.since) / (CROSSFADE * 1000);
        if (done >= 1) {
          instance.from = -1;
          done = 1;
        }
      }

      // The sphere, which reaches well past a tall pillar, chooses the level as above, so that a
      // pillar about to come into the frame has already settled on it. Whether the pillar is drawn
      // in the frame goes by its tighter bound: one wholly out of the frame is drawn only into the
      // sun's shadow map, where its shadow may still fall into the frame, and not at all at a level
      // that casts no shadow. A pillar changing level is drawn as before.
      const framed = inView && (instance.box ? this.chunkInView(instance) : this.cylinderInView(instance) && this.slabsInView(instance));
      if (framed || instance.from >= 0) this.drawn++;
      else this.shadowOnly++;
      for (const list of this.levels[instance.shape]) {
        if (list.length === 0) continue;
        const level = list[Math.min(instance.shown, list.length - 1)];
        const old = instance.from >= 0 ? list[Math.min(instance.from, list.length - 1)] : level;
        if (old === level) {
          this.scratch.multiplyMatrices(instance.matrix, level.baked.matrix);
          if (framed) {
            level.mesh.setMatrixAt(level.count, this.scratch);
            level.tint.array[level.count] = instance.tint;
            level.count++;
          } else if (level.shadow && level.shadowTint) {
            level.shadow.setMatrixAt(level.shadowCount, this.scratch);
            level.shadowTint.array[level.shadowCount] = instance.tint;
            level.shadowCount++;
          }
          continue;
        }
        // Changing level: the new level in the share of the pixels done so far, the old one in the rest.
        for (const [into, fade] of [
          [level, done],
          [old, 1 + done],
        ] as const) {
          this.scratch.multiplyMatrices(instance.matrix, into.baked.matrix);
          into.fading.setMatrixAt(into.fadingCount, this.scratch);
          into.fadingTint.array[into.fadingCount] = instance.tint;
          into.fade.array[into.fadingCount] = fade;
          into.fadingCount++;
        }
        this.fadingDrawn++;
      }
    }

    if (this.warmFrames > 0) {
      this.warmFrames--;
      // One pillar for each part (rock, canopy), coming in at the very start of its change, so
      // every pixel is masked out.
      for (let part = 0; part < 2; part++) {
        const instance = this.instances.find((candidate) => this.levels[candidate.shape][part].length > 0);
        if (!instance) continue;
        const level = this.levels[instance.shape][part][0];
        if (level.fadingCount >= level.fading.instanceMatrix.count) continue;
        this.scratch.multiplyMatrices(instance.matrix, level.baked.matrix);
        level.fading.setMatrixAt(level.fadingCount, this.scratch);
        level.fadingTint.array[level.fadingCount] = 0;
        level.fade.array[level.fadingCount] = 0;
        level.fadingCount++;
      }
    }

    this.triangles = 0;
    this.shadowTriangles = 0;
    for (const parts of this.levels) {
      for (const list of parts) {
        for (const level of list) {
          level.mesh.count = level.count;
          level.mesh.visible = level.count > 0;
          if (level.count > 0) {
            level.mesh.instanceMatrix.needsUpdate = true;
            level.tint.needsUpdate = true;
            this.triangles += level.count * level.baked.triangles;
          }
          level.fading.count = level.fadingCount;
          level.fading.visible = level.fadingCount > 0;
          if (level.fadingCount > 0) {
            level.fading.instanceMatrix.needsUpdate = true;
            level.fadingTint.needsUpdate = true;
            level.fade.needsUpdate = true;
            this.triangles += level.fadingCount * level.baked.triangles;
          }
          if (level.shadow && level.shadowTint) {
            level.shadow.count = level.shadowCount;
            level.shadow.visible = level.shadowCount > 0;
            if (level.shadowCount > 0) {
              level.shadow.instanceMatrix.needsUpdate = true;
              level.shadowTint.needsUpdate = true;
              this.shadowTriangles += level.shadowCount * level.baked.triangles;
            }
          }
        }
      }
    }
  }

  /** Whether any of a pillar's cylinder may lie in the view: no frustum plane has all of it on the outside. */
  private cylinderInView(instance: Instance): boolean {
    for (const plane of this.frustum.planes) {
      const n = plane.normal;
      // The furthest the cylinder reaches to the inside of the plane: from the nearer end of its
      // axis, out across its round section.
      const inside = Math.max(n.dot(instance.low), n.dot(instance.high)) + plane.constant + instance.reach * Math.hypot(n.x, n.z);
      if (inside < 0) return false;
    }
    return true;
  }

  /** Whether any of a pillar's slabs may lie in the view (each tested as cylinderInView tests the whole). */
  private slabsInView(instance: Instance): boolean {
    const slabs = instance.slabs;
    if (!slabs) return true;
    const planes = this.frustum.planes;
    for (let k = 0; k < slabs.length; k += 5) {
      const radius = slabs[k + 2];
      if (radius < 0) continue;
      let inside = true;
      for (const plane of planes) {
        const n = plane.normal;
        if (n.x * slabs[k] + n.z * slabs[k + 1] + Math.max(n.y * slabs[k + 3], n.y * slabs[k + 4]) + plane.constant + radius * Math.hypot(n.x, n.z) < 0) {
          inside = false;
          break;
        }
      }
      if (inside) return true;
    }
    return false;
  }

  /** Whether any of a ground chunk may lie in the view: its box, then the boxes over its columns. */
  private chunkInView(instance: Instance): boolean {
    if (!instance.box || !this.frustum.intersectsBox(instance.box)) return false;
    if (!instance.columns) return true;
    for (const column of instance.columns) if (this.frustum.intersectsBox(column)) return true;
    return false;
  }

  info(): Record<string, unknown> {
    // Triangles drawn at each detail level, in thousands.
    const byLevel = [0, 0, 0, 0];
    for (const parts of this.levels) for (const list of parts) list.forEach((level, lod) => (byLevel[lod] += level.count * level.baked.triangles));
    return {
      pillars: this.instances.length,
      pillarsDrawn: this.drawn,
      pillarPartsChangingLevel: this.fadingDrawn,
      pillarsShadowOnly: this.shadowOnly,
      pillarTriangles: Math.round(this.triangles),
      pillarShadowOnlyTriangles: Math.round(this.shadowTriangles),
      trianglesByLevel: byLevel.map((count) => Math.round(count / 1000)),
    };
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const parts of this.levels) {
      for (const list of parts) {
        for (const level of list) {
          level.mesh.dispose();
          level.fading.dispose();
          // Its buffers are shared with the baked mesh, which goes with the assets straight after.
          level.fading.geometry.dispose();
          level.shadow?.dispose();
          level.shadow?.geometry.dispose();
        }
      }
    }
  }
}
