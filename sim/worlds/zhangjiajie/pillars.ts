import * as THREE from "three/webgpu";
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

interface Instance {
  shape: number;
  /** Foot to object space, without the mesh's own quantization transform. */
  matrix: THREE.Matrix4;
  /** Lower and upper end of the pillar's axis, for the distance to the camera. */
  foot: THREE.Vector3;
  top: THREE.Vector3;
  sphere: THREE.Sphere;
  /** Ground chunks: the box they fill. Their distance is measured to it, not to an axis. */
  box?: THREE.Box3;
  tint: number;
  /** Bigger pillars keep their detail for longer. */
  size: number;
}

interface Level {
  mesh: THREE.InstancedMesh;
  baked: BakedMesh;
  tint: THREE.InstancedBufferAttribute;
  count: number;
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
  private drawn = 0;
  private triangles = 0;

  constructor(assets: WorldAssets, rock: THREE.Material, canopy: THREE.Material, castShadows: boolean) {
    const { data, meshes } = assets;
    const perShape = data.shapes.map(() => 0);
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
          box,
          tint,
          size: shape.lodScale ?? 1,
        });
        continue;
      }
      const top = new THREE.Vector3(x, y + shape.height * sy, z);
      const radius = Math.hypot(shape.radius * s, (shape.height * sy) / 2) + 20;
      this.instances.push({
        shape: shapeIndex,
        matrix: new THREE.Matrix4().compose(position, quaternion, scale),
        foot: new THREE.Vector3(x, y, z),
        top,
        sphere: new THREE.Sphere(new THREE.Vector3(x, y + (shape.height * sy) / 2, z), radius),
        tint,
        size: Math.min(1.8, Math.max(1, (shape.radius * s) / 60)),
      });
    }

    data.shapes.forEach((shape, shapeIndex) => {
      const parts: Level[][] = [];
      for (const [part, material, lods] of [
        ["rock", rock, shape.rockLods],
        ["canopy", canopy, shape.canopyLods],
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
          list.push({ mesh, baked, tint, count: 0 });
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
    for (const parts of this.levels) for (const list of parts) for (const level of list) level.count = 0;

    this.drawn = 0;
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
      if (!inView && distance > SHADOW_RANGE + instance.sphere.radius) continue;
      const scaled = (distance * zoom) / instance.size;
      let lod = scaled < LOD_DISTANCES[0] ? 0 : scaled < LOD_DISTANCES[1] ? 1 : scaled < LOD_DISTANCES[2] ? 2 : 3;
      // Out of view, a pillar is only there for the shadow it may cast into view: a coarse shape will do.
      if (!inView && lod < 2) lod = 2;
      this.drawn++;
      for (const list of this.levels[instance.shape]) {
        if (list.length === 0) continue;
        const level = list[Math.min(lod, list.length - 1)];
        this.scratch.multiplyMatrices(instance.matrix, level.baked.matrix);
        level.mesh.setMatrixAt(level.count, this.scratch);
        level.tint.array[level.count] = instance.tint;
        level.count++;
      }
    }

    this.triangles = 0;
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
        }
      }
    }
  }

  info(): Record<string, unknown> {
    // Triangles drawn at each detail level, in thousands.
    const byLevel = [0, 0, 0, 0];
    for (const parts of this.levels) for (const list of parts) list.forEach((level, lod) => (byLevel[lod] += level.count * level.baked.triangles));
    return {
      pillars: this.instances.length,
      pillarsDrawn: this.drawn,
      pillarTriangles: Math.round(this.triangles),
      trianglesByLevel: byLevel.map((count) => Math.round(count / 1000)),
    };
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const parts of this.levels) for (const list of parts) for (const level of list) level.mesh.dispose();
  }
}
