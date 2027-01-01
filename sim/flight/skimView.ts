/**
 * The skim strips of a course as they are drawn (course.ts has what they do): a lane of light on the water like a
 * glowing wake, with arrows running along it the way it carries, and a low curtain of lit spray up either side, as wide,
 * as long and as high as the lane is felt. One draw on a course with strips, none on any other.
 */
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cos, float, mix, positionGeometry, positionWorld, sin, smoothstep, uniform, varying, vec3 } from "three/tsl";
import { noise3 } from "../atmosphere/noise";
import type { Course } from "../core/types";

/** How high over the sea's level the lane is laid (m): just over the highest swell there is (LIFT and REACH in sim/worlds/ocean/swell.ts). */
export const OVER = 1.6;
/** How far apart its arrows are, and how fast they run (m, m/s). */
const ARROWS = { apart: 26, speed: 34 } as const;
const LIGHT = [0.18, 0.95, 0.9] as const;
const BRIGHT = [0.85, 1.25, 1.15] as const;

export class SkimView {
  readonly mesh: THREE.Mesh;
  private readonly clock = uniform(0);
  private readonly middles: THREE.InstancedBufferAttribute;
  private readonly sizes: THREE.InstancedBufferAttribute;
  private course: Course | null = null;
  /** Drawn once with nothing to see, so that the shaders are ready when a course begins. */
  private warm = false;

  constructor(scene: THREE.Scene, courses: readonly Course[]) {
    const most = Math.max(1, ...courses.map((course) => course.skims?.length ?? 0));
    // Three sheets, each by where it is in the lane: across (-1 to 1), up (0 to 1) and along (-1 to 1). The lane, and a curtain on each side.
    const geometry = new THREE.InstancedBufferGeometry();
    const points: number[] = [];
    const index: number[] = [];
    const LONG = 24;
    for (const sheet of [[[-1, 0], [1, 0]], [[-1, 0], [-1, 1]], [[1, 0], [1, 1]]])
      for (let k = 0; k <= LONG; k++) {
        const at = points.length / 3;
        for (const [across, up] of sheet) points.push(across, up, (k / LONG) * 2 - 1);
        if (k < LONG) index.push(at, at + 1, at + 2, at + 1, at + 3, at + 2);
      }
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    geometry.setIndex(index);
    this.middles = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4);
    this.sizes = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3);
    geometry.setAttribute("middle", this.middles);
    geometry.setAttribute("size", this.sizes);
    geometry.instanceCount = most;

    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending });
    const middle = attribute<"vec4">("middle", "vec4");
    const size = attribute<"vec3">("size", "vec3");
    const place = positionGeometry;
    const x = place.x.mul(size.x).mul(0.5);
    const ahead = place.z.mul(size.z).mul(0.5);
    const [c, s] = [cos(middle.w), sin(middle.w)];
    const up = place.y.mul(size.y.sub(OVER)).add(OVER);
    material.positionNode = middle.xyz.add(vec3(x.mul(c).sub(ahead.mul(s)), up, x.mul(s).negate().sub(ahead.mul(c))));
    const across = varying(place.x);
    const high = varying(place.y);
    const along = varying(ahead);
    const half = varying(x.abs().max(size.x.mul(0.5)));
    const ends = varying(size.z.mul(0.5)).sub(along.abs());
    const far = positionWorld.sub(cameraPosition).length();
    // Arrows that point the way it carries: their wings trail toward the lane's sides.
    const wing = across.abs().mul(half);
    const arrow = along.add(wing.mul(0.9)).sub(this.clock.mul(ARROWS.speed)).div(ARROWS.apart).fract();
    const arrows = smoothstep(0.5, 0.86, arrow).mul(smoothstep(0.86, 0.94, arrow).oneMinus()).mul(smoothstep(0.55, 0.82, across.abs()).oneMinus());
    const foam = noise3(vec3(across.mul(half).mul(0.22), this.clock.mul(0.4), along.sub(this.clock.mul(9)).mul(0.05)));
    // The rails are froth with the light in it: torn on the inside, whole at the lane's own edge.
    const rails = smoothstep(0.74, 0.97, across.abs().add(foam.mul(0.12))).mul(foam.mul(0.35).add(0.75));
    const lane = arrows.mul(0.75).add(rails.mul(0.7)).add(foam.mul(0.14).add(0.13));
    const streaks = noise3(vec3(along.sub(this.clock.mul(ARROWS.speed)).mul(0.07), high.mul(2.6), across.mul(7)));
    const curtain = high.oneMinus().pow(2).mul(streaks.mul(0.5).add(0.55)).mul(0.5);
    const side = smoothstep(0.001, 0.02, high);
    // Nothing of it in the eyes of whoever flies in it, and thinner with the haze.
    const seen = smoothstep(4, 22, far).mul(far.div(-1900).exp()).mul(smoothstep(0, 14, ends));
    material.colorNode = mix(vec3(...LIGHT), vec3(...BRIGHT), arrows.mul(side.oneMinus())).mul(mix(lane, curtain, side)).mul(seen);
    material.opacityNode = float(1);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = "course skim strips";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.onAfterRender = () => {
      this.warm = true;
    };
    scene.add(this.mesh);
  }

  /** Draws the strips of `course`, or none. They only run on, by `time` (s): nothing of what they do goes by a clock. */
  update(course: Course | null, time: number): void {
    const skims = course?.skims;
    this.mesh.visible = Boolean(skims) || !this.warm;
    if (!skims) return;
    this.clock.value = time;
    if (course === this.course) return;
    this.course = course;
    skims.forEach(({ position, heading, size }, i) => {
      this.middles.setXYZW(i, position[0], position[1], position[2], heading);
      this.sizes.setXYZ(i, size[0], size[1], size[2]);
    });
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = skims.length;
    this.middles.needsUpdate = this.sizes.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
