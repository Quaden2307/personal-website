/**
 * The ghost a course is raced against, as it is drawn: the recorded vehicle's own model in one pale, see-through light,
 * so that nobody takes it for something to fly round. It is a picture and no more: it is given a recording, a moment
 * and where the camera is, knows nothing of the flight, and throws no shadow. ghost.ts says where it is.
 */
import * as THREE from "three/webgpu";
import { float, mix, normalView, positionView, positionViewDirection, smoothstep, uniform, vec3 } from "three/tsl";
import { PATH_LENGTH } from "./dragon/body";
import { ghostAt, type Ghost, type GhostPose } from "./ghost";
import { FlightPath } from "./path";
import { vehicles } from "./profile";
import { createVehicleMesh, type MeshMotion, type VehicleMesh } from "./vehicle-mesh";

/** Its light, linear RGB: a pale blue, which shows against a white haze and a dark sea, where a white would only show against one. The rings are greener, and everything that hurts is warm or dark. */
const LIGHT = [0.5, 0.86, 1.4] as const;
/** How solid it is near by, seen face on and along its surface, and all over from the second of FAR on (m): far off it is a few pixels, and see-through they would be lost. */
const FACE = 0.24;
const RIM = 0.55;
const SPECK = 0.85;
const FAR = [45, 180] as const;
/** Nearer the camera than this it is not there, and from the second on all of it is (m), so that level with the pilot it never hides what they fly: the chase cameras ride 11 to 21 m back. */
const NEAR = [7, 18] as const;
/** Over how long its speed is read off the recording (s). */
const PACE = 0.1;

export class GhostView {
  readonly vehicle: string;
  private readonly mesh: VehicleMesh;
  private readonly materials = new Map<THREE.Side, THREE.Material>();
  private readonly opacity = uniform(0);
  private readonly path = new FlightPath(PATH_LENGTH);
  private readonly motion: MeshMotion = { dt: 0, time: 0, pace: 0, speed: 0, boost: 0, path: this.path };
  private readonly pose: GhostPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, shown: 0 };
  private readonly before: GhostPose = { ...this.pose };

  constructor(scene: THREE.Scene, vehicle: string) {
    this.vehicle = vehicle;
    this.mesh = createVehicleMesh(vehicle);
    const { object, loose } = this.mesh;
    object.name = "ghost";
    object.rotation.order = "YXZ";
    for (const part of [object, loose]) {
      part?.traverse((child) => {
        const solid = child as THREE.Mesh;
        // Its lamps, and the blur of a propeller, are light of their own.
        if ((child as THREE.Sprite).isSprite || (solid.isMesh && (solid.material as THREE.Material).transparent)) child.layers.disableAll();
        else if (solid.isMesh) {
          solid.material = this.light((solid.material as THREE.Material).side);
          solid.renderOrder = 2;
        }
      });
      if (part) scene.add(part);
    }
  }

  /** The one material everything of it is drawn in, for each side its model's own is drawn from. */
  private light(side: THREE.Side): THREE.Material {
    const had = this.materials.get(side);
    if (had) return had;
    // It writes its depth, since the mist is laid over the finished view by depth: without, a ghost ahead would be as
    // misted as the hills behind it. Where there is nothing of it to see it must not, or it would clear the mist there.
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, side, forceSinglePass: true, alphaTest: 0.02 });
    const away = positionView.length();
    const rim = float(1).sub(normalView.dot(positionViewDirection).abs());
    material.colorNode = vec3(...LIGHT);
    material.opacityNode = mix(mix(float(FACE), float(RIM), rim.mul(rim)), float(SPECK), smoothstep(...FAR, away)).mul(smoothstep(...NEAR, away)).mul(this.opacity);
    this.materials.set(side, material);
    return material;
  }

  /** Draws the ghost as it is at `time` on the course's clock, or nothing with null. */
  update(ghost: Ghost | null, time: number, frameSeconds: number): void {
    const { object, loose } = this.mesh;
    const at = this.pose;
    // Drawn with nothing to see until the clock starts, so that its shaders are ready by then.
    this.opacity.value = ghost && time > 0 ? ghostAt(ghost, time, at).shown : 0;
    object.visible = ghost !== null && (time <= 0 || this.opacity.value > 0);
    if (loose) loose.visible = object.visible;
    if (!ghost || !object.visible) return;
    if (time <= 0) ghostAt(ghost, 0, at);
    const was = ghostAt(ghost, Math.max(0, time - PACE), this.before);
    const { cruiseSpeed, boostSpeed } = vehicles[this.vehicle];
    const { motion } = this;
    motion.dt = frameSeconds;
    motion.time = Math.max(0, time);
    motion.speed = Math.hypot(at.x - was.x, at.y - was.y, at.z - was.z) / PACE;
    motion.pace = motion.speed / cruiseSpeed;
    motion.boost = Math.min(1.5, Math.max(-1, (motion.speed - cruiseSpeed) / (boostSpeed - cruiseSpeed)));
    object.position.set(at.x, at.y, at.z);
    object.rotation.set(at.pitch, at.yaw, -at.roll);
    object.updateMatrixWorld();
    this.path.record(at.x, at.y, at.z, at.yaw, at.pitch, at.roll);
    this.mesh.update(motion);
  }

  dispose(): void {
    // The model takes its own materials and geometry with it, those it is no longer drawn in too.
    this.mesh.dispose();
    this.mesh.loose?.removeFromParent();
    for (const material of this.materials.values()) material.dispose();
  }
}
