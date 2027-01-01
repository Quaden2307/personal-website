/**
 * The streak a wing tip leaves in the air: a ribbon that follows the tip,
 * always turned to face the camera, fading out behind. It shows the shape of
 * the path just flown, which is what makes a hard turn look like one.
 *
 * A streak has one of two looks:
 * - "vapour": the white trail a wing tip pulls out of damp air in a hard
 *   turn. It is soft at its edges and broken into wisps, as real vapour is,
 *   rather than a ribbon with hard edges, which reads as a wire.
 * - "sparkle": a magic vehicle's trail, a faint glow strewn with motes of
 *   light that twinkle. It adds to the light behind it instead of covering it.
 * Both patterns are laid out by the distance flown when each part of the
 * ribbon was dropped, so they stay pinned to the air the vehicle passed
 * through as the ribbon trails away, instead of sliding along with it.
 */
import * as THREE from "three/webgpu";
import { attribute, color, float, mix, smoothstep, uniform, vec3 } from "three/tsl";
import { noise3 } from "../atmosphere/noise";

export type TrailLook = "vapour" | "sparkle";

/**
 * The ribbon keeps this many points, and fades out over this time (s), so it
 * does not linger around a hover. It also fades out over a length given by
 * the vehicle, which keeps it well short of the camera behind.
 */
const POINTS = 28;
const LIFE = 0.7;
/**
 * The distance flown is handed to the shader modulo this many metres, so it
 * stays small enough for single precision. Where it wraps round, one stretch
 * of ribbon shows its pattern squeezed for a moment, once every few minutes.
 */
const WRAP = 8192;
/** A tip that moves farther than this in one frame was put somewhere else, not flown there (m). */
const JUMP = 60;

const tangent = new THREE.Vector3();
const toCamera = new THREE.Vector3();
const side = new THREE.Vector3();

export class Trail {
  readonly mesh: THREE.Mesh;

  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.MeshBasicNodeMaterial;
  private readonly position: THREE.BufferAttribute;
  private readonly alpha: THREE.BufferAttribute;
  private readonly mark: THREE.BufferAttribute;
  private readonly clock = uniform(0);
  // The path, newest first: where each point is, how strong the streak was there, when it was dropped, and how
  // far the tip had flown by then.
  private readonly path = new Float32Array(POINTS * 3);
  private readonly strength = new Float32Array(POINTS);
  private readonly born = new Float32Array(POINTS);
  private readonly flownAt = new Float64Array(POINTS);
  private count = 0;
  /** How far the tip has flown, metres, and where it was last frame. */
  private flown = 0;
  private readonly last = new THREE.Vector3();
  private hasLast = false;

  /** Points are dropped this far apart (m). */
  private readonly spacing: number;

  /** The ribbon's colour, which can be changed while it is drawn. */
  readonly tint = uniform(new THREE.Color());

  constructor(
    tint: number,
    /** The ribbon has faded out this far behind the vehicle (m). */
    private readonly length: number,
    /** Width of the ribbon where it leaves the vehicle, and where it ends (m). */
    private readonly widthNear: number,
    private readonly widthFar: number,
    look: TrailLook = "vapour",
  ) {
    this.spacing = length / (POINTS - 6);
    this.position = new THREE.BufferAttribute(new Float32Array(POINTS * 2 * 3), 3);
    this.alpha = new THREE.BufferAttribute(new Float32Array(POINTS * 2), 1);
    this.mark = new THREE.BufferAttribute(new Float32Array(POINTS * 2), 1);
    // Which edge of the ribbon a vertex is on: +1 or -1, so the shader can soften the edges.
    const edges = new Float32Array(POINTS * 2);
    for (let i = 0; i < POINTS; i++) {
      edges[i * 2] = 1;
      edges[i * 2 + 1] = -1;
    }
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.alpha.setUsage(THREE.DynamicDrawUsage);
    this.mark.setUsage(THREE.DynamicDrawUsage);
    const index: number[] = [];
    for (let i = 0; i < POINTS - 1; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geometry.setAttribute("position", this.position);
    this.geometry.setAttribute("alpha", this.alpha);
    this.geometry.setAttribute("mark", this.mark);
    this.geometry.setAttribute("edge", new THREE.BufferAttribute(edges, 1));
    this.geometry.setIndex(index);
    this.geometry.setDrawRange(0, 0);

    const sparkle = look === "sparkle";
    this.material = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: sparkle ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const strength = attribute("alpha", "float");
    const across = attribute("edge", "float");
    const mark = attribute("mark", "float");
    // Full in the middle of the ribbon, nothing at its edges.
    const middle = across.mul(across).oneMinus().max(0);
    const colour = this.tint;
    this.tint.value.setHex(tint);
    if (sparkle) {
      // A dim glow down the middle, and round motes that come and go as the noise drifts with time. The motes
      // are thickest where the ribbon leaves the vehicle and thin out as it fades.
      const glow = middle.mul(middle).mul(0.22);
      const motes = noise3(vec3(mark.mul(15), across.mul(2.6), this.clock.mul(2.2)));
      const threshold = strength.mul(-0.25).add(0.32);
      const mote = smoothstep(threshold, threshold.add(0.3), motes).mul(middle.sqrt());
      this.material.colorNode = colour.mul(glow.add(mote.mul(3)));
      this.material.opacityNode = strength.min(1);
    } else {
      // The vapour thickens and thins along its length, and its edges fray.
      const wisps = noise3(vec3(mark.mul(0.45), across.mul(0.6), 0.37)).mul(0.5).add(0.5);
      const fray = noise3(vec3(mark.mul(1.9), across.mul(2.4).add(7.3), 0.61)).mul(0.5).add(0.5);
      const body = mix(float(0.12), float(1), smoothstep(0.2, 0.85, wisps));
      const edgeSoftness = mix(float(0.55), float(1), fray);
      this.material.colorNode = colour;
      this.material.opacityNode = strength.mul(1.8).mul(middle.pow(1.2)).mul(body).mul(edgeSoftness).min(1);
    }

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = "trail";
    // The ribbon is rebuilt in world space every frame, so its bounds are never worth computing.
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Forgets the path, after the vehicle has been moved rather than flown. */
  clear(): void {
    this.count = 0;
    this.hasLast = false;
    this.geometry.setDrawRange(0, 0);
  }

  /**
   * Call once per drawn frame with where the tip is now, how strong the streak
   * should be there (0 to 1), the flight time and where the camera is.
   */
  update(tip: THREE.Vector3, strength: number, time: number, camera: THREE.Vector3): void {
    const path = this.path;
    const step = this.hasLast ? tip.distanceTo(this.last) : 0;
    this.last.copy(tip);
    this.hasLast = true;
    // How far the tip is from the last point that was dropped.
    let moved = this.count < 2 ? this.spacing : Math.hypot(tip.x - path[3], tip.y - path[4], tip.z - path[5]);
    if (moved > JUMP || step > JUMP) {
      // Too far for one frame of flying: the vehicle was put somewhere else.
      this.count = 0;
      moved = this.spacing;
    } else {
      this.flown += step;
    }
    if (moved >= this.spacing) {
      // Drop a new point: everything moves one place down the ribbon.
      path.copyWithin(3, 0, (POINTS - 1) * 3);
      this.strength.copyWithin(1, 0, POINTS - 1);
      this.born.copyWithin(1, 0, POINTS - 1);
      this.flownAt.copyWithin(1, 0, POINTS - 1);
      this.count = Math.min(POINTS, this.count + 1);
    }
    // The first point always rides on the tip.
    path[0] = tip.x;
    path[1] = tip.y;
    path[2] = tip.z;
    this.strength[0] = strength;
    this.born[0] = time;
    this.flownAt[0] = this.flown;
    this.clock.value = time;

    const position = this.position.array as Float32Array;
    const alpha = this.alpha.array as Float32Array;
    const mark = this.mark.array as Float32Array;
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
      mark[i * 2] = mark[i * 2 + 1] = this.flownAt[i] % WRAP;
    }
    this.position.needsUpdate = true;
    this.alpha.needsUpdate = true;
    this.mark.needsUpdate = true;
    this.geometry.setDrawRange(0, Math.max(0, count - 1) * 6);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
