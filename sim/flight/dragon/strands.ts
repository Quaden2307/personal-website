/**
 * Hair that moves: the mane, the whiskers, the beard and the tufts on the
 * elbows and the tail. Each strand is a tapered tube along a short curve that
 * hangs from a frame on the dragon (the head, a leg, the tail). All of them
 * are rebuilt every frame, in world space, as one mesh, so they can stream
 * back with speed and wave in the wind of flight.
 */
import * as THREE from "three/webgpu";
import { curvePoint, mixRgb, type Rgb, type Vec } from "./shapes";

export interface StrandSpec {
  /** Which frame the strand hangs from: an index into the frames handed to update(). */
  anchor: number;
  /** The strand's curve at rest, in the frame's own coordinates (x right, y up, z back), root first. At least two points. */
  points: readonly Vec[];
  /** Radius at the root, in the frame's own units (m before any scale the frame carries). */
  radius: number;
  /** Below 1 the strand is a flat blade, this thick for its width. */
  flatten?: number;
  /** The direction the blade is thin in, in the frame's coordinates. */
  thin?: Vec;
  /** Rings along the strand and points around each ring. */
  rings?: number;
  sides?: number;
  /** Colour at the root, halfway and at the tip. */
  colours: readonly [root: Rgb, middle: Rgb, tip: Rgb];
  /** Whiskers taper evenly; flames swell a little before narrowing to a point. */
  shape?: "flame" | "whisker";
  /** How far the tip sways (m), how fast (radians per second), and where in its sway it starts. */
  sway: number;
  swayRate: number;
  phase: number;
  /** How far the tip streams back at full speed (m). */
  stream?: number;
  /** How far a quick ripple running from root to tip moves the strand at cruise speed (m), as wind makes hair flutter. */
  flutter?: number;
}

/** The frames strands hang from, as world matrices, and how the dragon is moving. */
export interface StrandMotion {
  time: number;
  /** Speed as a share of cruise speed. */
  pace: number;
}

const scratch = new THREE.Vector3();
const scratchNormal = new THREE.Vector3();

export class StrandSet {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly position: THREE.BufferAttribute;
  private readonly normal: THREE.BufferAttribute;
  private readonly specs: readonly Required<StrandSpec>[];
  // Scratch space for one strand's centre line and frames.
  private readonly centres: THREE.Vector3[] = [];
  private readonly tangents: THREE.Vector3[] = [];

  constructor(specs: readonly StrandSpec[], material: THREE.Material) {
    this.specs = specs.map((spec) => ({
      flatten: 1,
      thin: [0, 1, 0] as Vec,
      rings: 9,
      sides: 6,
      shape: "flame" as const,
      stream: 0,
      flutter: 0,
      ...spec,
    }));
    let vertices = 0;
    let longest = 0;
    for (const spec of this.specs) {
      vertices += (spec.rings + 1) * spec.sides;
      longest = Math.max(longest, spec.rings + 1);
    }
    for (let i = 0; i < longest; i++) {
      this.centres.push(new THREE.Vector3());
      this.tangents.push(new THREE.Vector3());
    }
    this.position = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3);
    this.normal = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3);
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.normal.setUsage(THREE.DynamicDrawUsage);
    const colours = new Float32Array(vertices * 3);
    // Where each point sits on its strand, for the shading of the hair: across the strand's width (-1 to 1, the
    // same on both faces of a blade, so it runs on without a seam), along it from root to tip (0 to 1), and a
    // number of the strand's own, so no two strands show the same fibres.
    const hair = new Float32Array(vertices * 3);
    const index: number[] = [];
    let base = 0;
    this.specs.forEach((spec, n) => {
      const { rings, sides, colours: [root, middle, tip] } = spec;
      const seed = (n * 7.31) % 61;
      for (let r = 0; r <= rings; r++) {
        const t = r / rings;
        const colour = t < 0.5 ? mixRgb(root, middle, t * 2) : mixRgb(middle, tip, (t - 0.5) * 2);
        for (let a = 0; a < sides; a++) {
          colours.set(colour, (base + r * sides + a) * 3);
          hair.set([Math.cos((a / sides) * Math.PI * 2), t, seed], (base + r * sides + a) * 3);
        }
        if (r === rings) break;
        for (let a = 0; a < sides; a++) {
          const next = (a + 1) % sides;
          const p = base + r * sides;
          const q = base + (r + 1) * sides;
          index.push(p + a, q + a, q + next, p + a, q + next, p + next);
        }
      }
      base += (rings + 1) * sides;
    });
    this.geometry.setAttribute("position", this.position);
    this.geometry.setAttribute("normal", this.normal);
    this.geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
    this.geometry.setAttribute("hair", new THREE.BufferAttribute(hair, 3));
    this.geometry.setIndex(index);
    this.mesh = new THREE.Mesh(this.geometry, material);
    // Rebuilt in world space every frame, so its bounds are never worth working out.
    this.mesh.frustumCulled = false;
  }

  /** Rebuilds every strand from where its frame is now. */
  update(frames: readonly THREE.Matrix4[], motion: Readonly<StrandMotion>): void {
    const positions = this.position.array as Float32Array;
    const normals = this.normal.array as Float32Array;
    let base = 0;
    const local = [0, 0, 0];
    for (const spec of this.specs) {
      const frame = frames[spec.anchor];
      const { rings, sides, points } = spec;
      // A frame drawn larger (the head, the legs) makes its hair thicker as well as longer.
      const e = frame.elements;
      const size = Math.hypot(e[0], e[1], e[2]);
      // ----- The centre line: the curve at rest, swaying and streaming back more toward the tip ----------
      for (let r = 0; r <= rings; r++) {
        const t = r / rings;
        const rest = curvePoint(points, t);
        const reach = Math.pow(t, 1.6);
        const wave = motion.time * spec.swayRate + spec.phase - t * 2.6;
        // The ripple: short waves, quick enough to read as flutter, travelling out to the tip, stronger the faster the flight.
        const ripple = spec.flutter * reach * Math.min(1.5, motion.pace);
        const quick = motion.time * 9 + spec.phase * 3 - t * 11;
        local[0] = rest[0] + Math.sin(wave) * spec.sway * reach + Math.sin(quick * 1.13 + 1.1) * ripple * 0.6;
        local[1] = rest[1] + Math.sin(wave * 1.31 + 1.7) * spec.sway * 0.6 * reach + Math.sin(quick) * ripple;
        local[2] = rest[2] + spec.stream * reach * Math.min(1.6, motion.pace);
        this.centres[r].set(local[0], local[1], local[2]).applyMatrix4(frame);
      }
      for (let r = 0; r <= rings; r++) {
        const ahead = this.centres[Math.min(rings, r + 1)];
        const behind = this.centres[Math.max(0, r - 1)];
        this.tangents[r].subVectors(ahead, behind).normalize();
      }
      // ----- Rings around it, carried along without twisting, starting from the blade's thin direction -------
      scratchNormal.set(spec.thin[0], spec.thin[1], spec.thin[2]).transformDirection(frame);
      for (let r = 0; r <= rings; r++) {
        const t = r / rings;
        const tangent = this.tangents[r];
        scratchNormal.addScaledVector(tangent, -scratchNormal.dot(tangent)).normalize();
        scratch.crossVectors(tangent, scratchNormal);
        // Both ends close to a point, so no strand shows the open end of a tube where it leaves the skin or ends.
        const closed = r === 0 || r === rings ? 0 : 1;
        const radius =
          size *
          closed *
          (spec.shape === "whisker"
            ? spec.radius * (1 - 0.93 * Math.pow(t, 0.8))
            : spec.radius * Math.pow(1 - t, 0.75) * (0.8 + 0.6 * Math.sin(Math.PI * t)));
        const centre = this.centres[r];
        for (let a = 0; a < sides; a++) {
          const angle = (a / sides) * Math.PI * 2;
          const c = Math.cos(angle);
          const s = Math.sin(angle);
          const at = (base + r * sides + a) * 3;
          // Wide along `scratch`, thin along the normal.
          positions[at] = centre.x + (scratch.x * c + scratchNormal.x * s * spec.flatten) * radius;
          positions[at + 1] = centre.y + (scratch.y * c + scratchNormal.y * s * spec.flatten) * radius;
          positions[at + 2] = centre.z + (scratch.z * c + scratchNormal.z * s * spec.flatten) * radius;
          let nx = scratch.x * c * spec.flatten + scratchNormal.x * s;
          let ny = scratch.y * c * spec.flatten + scratchNormal.y * s;
          let nz = scratch.z * c * spec.flatten + scratchNormal.z * s;
          const length = Math.hypot(nx, ny, nz) || 1;
          nx /= length;
          ny /= length;
          nz /= length;
          normals[at] = nx;
          normals[at + 1] = ny;
          normals[at + 2] = nz;
        }
      }
      base += (rings + 1) * sides;
    }
    this.position.needsUpdate = true;
    this.normal.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
  }
}
