/**
 * The trail of Roblox's Click to Move (clickToMove.ts), as it is drawn: a white dot lying on the floor at every second
 * waypoint of the way being walked and one at its end, as Roblox's ClickToMoveDisplay lays its trail dot images on the
 * ground, each 1.5 studs across within 10 studs of the camera and up to 2.5 times that from 100 studs off, so that the
 * far ones still show. A dot goes once the walker has passed its waypoint. Where a click had no way to, a dot lies
 * under the marker that shakes there, as under Roblox's FailureWaypoint. The markers themselves are drawn by the page,
 * over everything (components/sim/FlightHud.tsx), as Roblox's are billboards always on top.
 *
 * Every dot is one instance of one flat square, unlit as Roblox's adornments are: one draw however many there are.
 */
import * as THREE from "three/webgpu";
import { dotSize, type WayPoint } from "./clickToMove";

/** Room for this many dots at once: a way the length of the whole visit has about sixty. */
const MOST_DOTS = 160;
/** A dot lies this far above the floor (m), clear of it. */
const LIFT = 0.025;
/** The dot as painted: this many pixels across, the disc this share of it (Roblox's traildot.png: 150 of 246). */
const TEXTURE = 64;
const DOT_DISC = 0.61;

export class WayView {
  readonly object: THREE.InstancedMesh;
  private readonly texture: THREE.CanvasTexture;
  private readonly material: THREE.MeshBasicNodeMaterial;
  private readonly geometry: THREE.PlaneGeometry;
  /** The dots of the way being walked: where each lies, and the waypoint it stands for. */
  private dots: { x: number; y: number; z: number; waypoint: number }[] = [];
  /** The dot under the marker where a click had no way to (`mark`), or null. */
  private failed: { x: number; y: number; z: number } | null = null;
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

  constructor(scene: THREE.Scene) {
    this.texture = new THREE.CanvasTexture(paintDot());
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.MeshBasicNodeMaterial({ map: this.texture, transparent: true, depthWrite: false });
    this.material.polygonOffset = true;
    this.material.polygonOffsetFactor = -2;
    this.material.polygonOffsetUnits = -2;
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.object = new THREE.InstancedMesh(this.geometry, this.material, MOST_DOTS);
    this.object.name = "click-to-move-trail";
    this.object.count = 0;
    this.object.frustumCulled = false;
    this.object.visible = false;
    // Over the floor, under what is drawn over it as see-through (bubbles' glows, smoke).
    this.object.renderOrder = 1;
    scene.add(this.object);
  }

  /** Lays out the trail of a way: a dot at each of `dots` (indices into `points`, clickToMove.trailDots) and one at its end. */
  show(points: readonly WayPoint[], dots: readonly number[]): void {
    const end = points.length - 1;
    // Room is kept for the end's dot and one under a failure's marker; no way at the gate comes near so many.
    this.dots = [...dots.slice(0, MOST_DOTS - 2), end].map((waypoint) => ({ x: points[waypoint].x, y: points[waypoint].y + LIFT, z: points[waypoint].z, waypoint }));
  }

  /** Takes the trail away (not the dot under a failure's marker). */
  clear(): void {
    this.dots = [];
  }

  /** Lays a dot under the marker where a click had no way to, as Roblox's FailureWaypoint has one; null takes it away. */
  mark(at: { x: number; y: number; z: number } | null): void {
    this.failed = at ? { x: at.x, y: at.y + LIFT, z: at.z } : null;
  }

  /** Each frame: drops the dots of waypoints before `next` (the one walked toward), and sizes the rest, and any under a failure's marker, for how far they are from `camera`. */
  update(next: number, camera: THREE.Camera): void {
    while (this.dots.length > 0 && this.dots[0].waypoint < next) this.dots.shift();
    if (this.dots.length === 0 && this.failed === null) {
      if (this.object.visible) {
        this.object.count = 0;
        this.object.visible = false;
      }
      return;
    }
    const eye = camera.getWorldPosition(this.position.set(0, 0, 0));
    const ex = eye.x;
    const ey = eye.y;
    const ez = eye.z;
    let count = 0;
    const lay = (dot: { x: number; y: number; z: number }) => {
      const size = dotSize(Math.hypot(dot.x - ex, dot.y - ey, dot.z - ez));
      this.scale.set(size, size, size);
      this.position.set(dot.x, dot.y, dot.z);
      this.matrix.compose(this.position, this.flat, this.scale);
      this.object.setMatrixAt(count++, this.matrix);
    };
    for (const dot of this.dots) lay(dot);
    if (this.failed && count < MOST_DOTS) lay(this.failed);
    this.object.count = count;
    this.object.instanceMatrix.needsUpdate = true;
    this.object.visible = count > 0;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.object.dispose();
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

/**
 * The dot, as Roblox's trail dot image is painted: a disc six tenths of the image across, white and seven tenths
 * opaque, in a soft dark shadow that fades out to the image's edge, so that it shows on pale paving too.
 */
function paintDot(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = TEXTURE;
  canvas.height = TEXTURE;
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  const middle = TEXTURE / 2;
  const disc = middle * DOT_DISC;
  const shadow = context.createRadialGradient(middle, middle, disc, middle, middle, middle);
  shadow.addColorStop(0, "rgba(0, 0, 0, 0.18)");
  shadow.addColorStop(0.35, "rgba(0, 0, 0, 0.08)");
  shadow.addColorStop(1, "rgba(0, 0, 0, 0)");
  context.fillStyle = shadow;
  context.fillRect(0, 0, TEXTURE, TEXTURE);
  context.globalCompositeOperation = "destination-out";
  context.beginPath();
  context.arc(middle, middle, disc, 0, Math.PI * 2);
  context.fill();
  context.globalCompositeOperation = "source-over";
  context.fillStyle = "rgba(255, 255, 255, 0.7)";
  context.beginPath();
  context.arc(middle, middle, disc, 0, Math.PI * 2);
  context.fill();
  return canvas;
}
