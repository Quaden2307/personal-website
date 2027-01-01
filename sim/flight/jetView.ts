/**
 * The jet streams of a course as they are drawn (course.ts has what a wind does, and a jet is one): long ribbons of
 * violet light lying along it from end to end, that wave a little, with arrows running down them at the speed of the
 * air and the way it goes. They lie where it blows at half its strength and more, and the threads of windView.ts fill
 * the rest of it. One draw on a course with jets, none on any other.
 */
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cos, float, mix, positionGeometry, positionWorld, sin, smoothstep, uniform, varying, vec3 } from "three/tsl";
import { noise3 } from "../atmosphere/noise";
import type { Course } from "../core/types";

/** How many ribbons a jet has, how many pieces long each is, and how wide (m). */
const RIBBONS = 9;
const LONG = 96;
const WIDE = 11;
/** How far from the middle of the jet they lie, as a share of its half size: inside that the wind is at half its strength or more. */
const SPREAD = 0.72;
/** How far apart the arrows are (m). */
const APART = 120;
/** Violet, which nothing else in the night is: the aurora is green, the ice blue, and a warning amber. */
const LIGHT = [0.5, 0.3, 1.15] as const;
const BRIGHT = [1.5, 1.15, 2.1] as const;

export class JetView {
  private readonly mesh: THREE.Mesh | null = null;
  private readonly clock = uniform(0);
  private course: Course | null = null;
  /** Drawn once with nothing to see, so that the shaders are ready when a course begins. */
  private warm = false;

  constructor(scene: THREE.Scene, courses: readonly Course[]) {
    const most = Math.max(0, ...courses.map(({ winds }) => (winds ?? []).filter(({ jet }) => jet).length));
    if (!most) return;
    // Every ribbon of a jet in one geometry: across it (-1 to 1), which one it is, and along the jet (-1 to 1).
    const points: number[] = [];
    const index: number[] = [];
    for (let ribbon = 0; ribbon < RIBBONS; ribbon++)
      for (let k = 0; k <= LONG; k++) {
        const at = points.length / 3;
        for (const side of [-1, 1]) points.push(side, ribbon, (k / LONG) * 2 - 1);
        if (k < LONG) index.push(at, at + 1, at + 2, at + 1, at + 3, at + 2);
      }
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    geometry.setIndex(index);
    for (const [name, size] of [["middle", 4], ["size", 4]] as const) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(most * size), size));
    geometry.instanceCount = most;

    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending });
    const middle = attribute<"vec4">("middle", "vec4");
    /** Across, high, along, and how fast the air goes. */
    const size = attribute<"vec4">("size", "vec4");
    const which = positionGeometry.y;
    const ahead = positionGeometry.z.mul(size.z).mul(0.5);
    // Spread evenly over a disk, by the golden angle.
    const turn = which.mul(2.39996);
    const out = which.add(0.5).div(RIBBONS).sqrt().mul(SPREAD);
    const wave = (rate: number, apart: number) => sin(ahead.mul(rate).add(which.mul(apart)).sub(this.clock.mul(0.5)));
    const tilt = which.mul(1.7).add(wave(0.0045, 2.1).mul(0.9));
    const x = sin(turn).mul(out).mul(size.x).mul(0.5).add(wave(0.006, 1.3).mul(size.x).mul(0.05)).add(cos(tilt).mul(positionGeometry.x).mul(WIDE / 2));
    const y = cos(turn).mul(out).mul(size.y).mul(0.5).add(wave(0.0075, 3.7).mul(size.y).mul(0.05)).add(sin(tilt).mul(positionGeometry.x).mul(WIDE / 2));
    const [c, s] = [cos(middle.w), sin(middle.w)];
    material.positionNode = middle.xyz.add(vec3(x.mul(c).sub(ahead.mul(s)), y, x.mul(s).negate().sub(ahead.mul(c))));

    const across = varying(positionGeometry.x).abs();
    const along = varying(ahead);
    const own = varying(which);
    const run = along.sub(this.clock.mul(varying(size.w)));
    const ends = varying(size.z.mul(0.5)).sub(along.abs());
    const far = positionWorld.sub(cameraPosition).length();
    const arrow = run.add(across.mul(WIDE * 1.1)).div(APART).add(own.mul(0.37)).fract();
    const arrows = smoothstep(0.62, 0.9, arrow).mul(smoothstep(0.9, 0.94, arrow).oneMinus());
    const silk = noise3(vec3(across.mul(2.2), run.mul(0.012), own.mul(5))).mul(0.5).add(0.6);
    const soft = smoothstep(0.55, 1, across).oneMinus();
    // Nothing of it in the eyes of whoever flies in it, and thinner with the haze.
    const seen = smoothstep(14, 70, far).mul(far.div(-2600).exp()).mul(smoothstep(0, 180, ends));
    material.colorNode = mix(vec3(...LIGHT), vec3(...BRIGHT), arrows).mul(silk.mul(0.34).add(arrows.mul(0.85))).mul(soft).mul(seen);
    material.opacityNode = float(1);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = "course jet streams";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.onAfterRender = () => {
      this.warm = true;
    };
    scene.add(this.mesh);
  }

  /** Draws the jets of `course` as they are at `clock` on the run's clock, or none. */
  update(course: Course | null, clock: number): void {
    if (!this.mesh) return;
    if (course !== this.course) {
      this.course = course;
      const geometry = this.mesh.geometry as THREE.InstancedBufferGeometry;
      const { middle, size } = geometry.attributes as Record<string, THREE.InstancedBufferAttribute>;
      const jets = (course?.winds ?? []).filter(({ jet }) => jet);
      jets.forEach((jet, i) => {
        middle.setXYZW(i, ...jet.position, jet.heading);
        size.setXYZW(i, ...jet.size, Math.hypot(...jet.velocity));
      });
      geometry.instanceCount = jets.length;
      middle.needsUpdate = size.needsUpdate = true;
    }
    this.clock.value = clock;
    this.mesh.visible = (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount > 0 || !this.warm;
  }

  dispose(): void {
    this.mesh?.removeFromParent();
    this.mesh?.geometry.dispose();
    (this.mesh?.material as THREE.Material | undefined)?.dispose();
  }
}
