/**
 * The streak a wing tip leaves in the air: a ribbon that follows the tip,
 * always turned to face the camera, fading out behind. It shows the shape of
 * the path just flown, which is what makes a hard turn look like one.
 */
import * as THREE from "three/webgpu";
import { attribute } from "three/tsl";

/**
 * The ribbon keeps this many points, and fades out over this time (s), so it
 * does not linger around a hover. It also fades out over a length given by
 * the vehicle, which keeps it well short of the camera behind.
 */
const POINTS = 28;
const LIFE = 0.7;

const tangent = new THREE.Vector3();
const toCamera = new THREE.Vector3();
const side = new THREE.Vector3();

export class Trail {
  readonly mesh: THREE.Mesh;

  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.MeshBasicNodeMaterial;
  private readonly position: THREE.BufferAttribute;
  private readonly alpha: THREE.BufferAttribute;
  // The path, newest first: where each point is, how strong the streak was there, and when it was dropped.
  private readonly path = new Float32Array(POINTS * 3);
  private readonly strength = new Float32Array(POINTS);
  private readonly born = new Float32Array(POINTS);
  private count = 0;

  /** Points are dropped this far apart (m). */
  private readonly spacing: number;

  constructor(
    tint: number,
    /** The ribbon has faded out this far behind the vehicle (m). */
    private readonly length: number,
    /** Width of the ribbon where it leaves the vehicle, and where it ends (m). */
    private readonly widthNear: number,
    private readonly widthFar: number,
  ) {
    this.spacing = length / (POINTS - 6);
    this.position = new THREE.BufferAttribute(new Float32Array(POINTS * 2 * 3), 3);
    this.alpha = new THREE.BufferAttribute(new Float32Array(POINTS * 2), 1);
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.alpha.setUsage(THREE.DynamicDrawUsage);
    const index: number[] = [];
    for (let i = 0; i < POINTS - 1; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geometry.setAttribute("position", this.position);
    this.geometry.setAttribute("alpha", this.alpha);
    this.geometry.setIndex(index);
    this.geometry.setDrawRange(0, 0);

    this.material = new THREE.MeshBasicNodeMaterial({
      color: tint,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.material.opacityNode = attribute("alpha", "float");

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    // The ribbon is rebuilt in world space every frame, so its bounds are never worth computing.
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Forgets the path, after the vehicle has been moved rather than flown. */
  clear(): void {
    this.count = 0;
    this.geometry.setDrawRange(0, 0);
  }

  /**
   * Call once per drawn frame with where the tip is now, how strong the streak
   * should be there (0 to 1), the flight time and where the camera is.
   */
  update(tip: THREE.Vector3, strength: number, time: number, camera: THREE.Vector3): void {
    const path = this.path;
    // How far the tip is from the last point that was dropped.
    let moved = this.count < 2 ? this.spacing : Math.hypot(tip.x - path[3], tip.y - path[4], tip.z - path[5]);
    if (moved > 60) {
      // Too far for one frame of flying: the vehicle was put somewhere else.
      this.count = 0;
      moved = this.spacing;
    }
    if (moved >= this.spacing) {
      // Drop a new point: everything moves one place down the ribbon.
      path.copyWithin(3, 0, (POINTS - 1) * 3);
      this.strength.copyWithin(1, 0, POINTS - 1);
      this.born.copyWithin(1, 0, POINTS - 1);
      this.count = Math.min(POINTS, this.count + 1);
    }
    // The first point always rides on the tip.
    path[0] = tip.x;
    path[1] = tip.y;
    path[2] = tip.z;
    this.strength[0] = strength;
    this.born[0] = time;

    const position = this.position.array as Float32Array;
    const alpha = this.alpha.array as Float32Array;
    const count = this.count;
    let travelled = 0;
    for (let i = 0; i < count; i++) {
      const at = i * 3;
      const ahead = Math.max(0, i - 1) * 3;
      const behind = Math.min(count - 1, i + 1) * 3;
      if (i > 0) travelled += Math.hypot(path[at] - path[ahead], path[at + 1] - path[ahead + 1], path[at + 2] - path[ahead + 2]);
      // 0 where the ribbon leaves the vehicle, 1 where it has faded out.
      const along = Math.min(1, travelled / this.length);
      const age = Math.min(1, Math.max(0, (time - this.born[i]) / LIFE));

      tangent.set(path[ahead] - path[behind], path[ahead + 1] - path[behind + 1], path[ahead + 2] - path[behind + 2]);
      toCamera.set(camera.x - path[at], camera.y - path[at + 1], camera.z - path[at + 2]);
      side.crossVectors(tangent, toCamera);
      const length = side.length();
      const half = length > 1e-6 ? (this.widthNear + (this.widthFar - this.widthNear) * along) / (2 * length) : 0;
      const out = i * 6;
      position[out] = path[at] + side.x * half;
      position[out + 1] = path[at + 1] + side.y * half;
      position[out + 2] = path[at + 2] + side.z * half;
      position[out + 3] = path[at] - side.x * half;
      position[out + 4] = path[at + 1] - side.y * half;
      position[out + 5] = path[at + 2] - side.z * half;
      // The last point is always clear, so that the ribbon never stops dead.
      const fade = (1 - along) * (1 - along) * (1 - age) * (i === count - 1 ? 0 : 1);
      alpha[i * 2] = alpha[i * 2 + 1] = this.strength[i] * fade;
    }
    this.position.needsUpdate = true;
    this.alpha.needsUpdate = true;
    this.geometry.setDrawRange(0, Math.max(0, count - 1) * 6);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
