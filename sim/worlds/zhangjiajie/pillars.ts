import * as THREE from "three/webgpu";
import { attribute, interleavedGradientNoise, screenCoordinate } from "three/tsl";
import type { BakedMesh, ShapeInfo, WorldAssets } from "./assets";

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

/**
 * The upright cylinder about a shape's axis that holds every level of its rock and its plants:
 * the lowest and highest point (metres up the shape, before it is scaled where it stands) and how
 * far any point lies from the axis, from the baked meshes themselves.
 */
function shapeBounds(shape: ShapeInfo, meshes: Map<string, BakedMesh>): { low: number; high: number; reach: number } {
  let low = Infinity;
  let high = -Infinity;
  let reach = 0;
  const point = new THREE.Vector3();
  for (const [part, lods] of [
    ["rock", shape.rockLods],
    ["canopy", shape.canopyLods],
  ] as const) {
    for (let lod = 0; lod < lods; lod++) {
      const baked = meshes.get(`${part}_${shape.id}_lod${lod}`);
      if (!baked) continue;
      const position = baked.geometry.getAttribute("position");
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i).applyMatrix4(baked.matrix);
        if (point.y < low) low = point.y;
        if (point.y > high) high = point.y;
        reach = Math.max(reach, Math.hypot(point.x, point.z));
      }
    }
  }
  if (low > high) return { low: 0, high: shape.height, reach: shape.radius };
  return { low, high, reach };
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
  /** Ground chunks: the box they fill. Their distance is measured to it, not to an axis. */
  box?: THREE.Box3;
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
    const bounds = data.shapes.map((shape) => (shape.box ? null : shapeBounds(shape, meshes)));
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
          box,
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
      // so its cylinder only scales. A metre to spare all round.
      const bound = bounds[shapeIndex]!;
      this.instances.push({
        shape: shapeIndex,
        matrix: new THREE.Matrix4().compose(position, quaternion, scale),
        foot: new THREE.Vector3(x, y, z),
        top,
        sphere: new THREE.Sphere(new THREE.Vector3(x, y + (shape.height * sy) / 2, z), radius),
        low: new THREE.Vector3(x, y + bound.low * sy - 1, z),
        high: new THREE.Vector3(x, y + bound.high * sy + 1, z),
        reach: bound.reach * s + 1,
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
      const framed = inView && (instance.box ? this.frustum.intersectsBox(instance.box) : this.cylinderInView(instance));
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
