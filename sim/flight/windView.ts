/**
 * The winds of a course, as they are drawn (course.ts has what they do): long pale threads and wide faint veils of
 * mist carried through each one, and leaves tumbling among them. All go the way the air goes and as fast, the faster
 * the longer, and thin out toward the wind's sides as it weakens, so that where it blows, which way and how hard
 * can be seen before flying into it.
 *
 * A jet stream (CourseWind.jet) has its threads here and no leaves, which would not be found so high over the ice; the ribbons it is told by are jetView.ts's.
 *
 * Each thread's place is worked out by the shader from the run's clock alone. Two draws on a course with winds, none on any other.
 */
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cos, cross, float, max, mix, normalize, positionGeometry, sin, smoothstep, uniform, uv, varying, vec3 } from "three/tsl";
import type { Course, CourseWind } from "../core/types";
import { COURSE } from "./course";

/** In each wind: how many threads, how many of those are veils, and how many leaves. */
const THREADS = 110;
const VEILS = 26;
const LEAVES = 46;
/** How long a thread is, in seconds of its wind, and how wide the two kinds are (m), and how solid. */
const LONG = 2.3;
const THREAD = { wide: 0.3, solid: 0.9 } as const;
const VEIL = { wide: 5, solid: 0.16 } as const;
/** The least a thread is drawn at, as a share of its distance: about a pixel. */
const THIN_SHARE = 0.0013;
/** A leaf's size (m): far bigger than life, as it is seen from a fast plane. */
const LEAF = 1.1;
/** How far off the haze has hidden all but a third of a thread (m): what is see-through is not under the mist by its distance. */
const HAZE = 900;

export class WindView {
  readonly object = new THREE.Group();
  private readonly threads: THREE.Mesh;
  private readonly leaves: THREE.Mesh;
  private readonly clock = uniform(0);
  private course: Course | null = null;
  /** Drawn once with nothing to see, so that the shaders are ready when a course begins. */
  private warm = false;

  constructor(scene: THREE.Scene, courses: readonly Course[]) {
    this.object.name = "course winds";
    const most = Math.max(1, ...courses.map((course) => course.winds?.length ?? 0));

    const middle = attribute("middle", "vec4");
    const size = attribute("size", "vec4");
    const air = attribute("air", "vec3");
    const seed = attribute("seed", "vec4");
    const c = cos(middle.w);
    const s = sin(middle.w);
    /** Where in its wind a thing is, -1 to 1 along each of the wind's own axes: carried along, and in again at the other side. */
    const carried = vec3(air.x.mul(c).sub(air.z.mul(s)), air.y, air.x.mul(s).add(air.z.mul(c))).mul(this.clock).div(size.xyz);
    const inside = seed.xyz.add(carried).fract().mul(2).sub(1);
    const local = inside.mul(size.xyz).mul(0.5);
    const world = middle.xyz.add(vec3(local.x.mul(c).add(local.z.mul(s)), local.y, local.z.mul(c).sub(local.x.mul(s))));
    /** As strong there as the wind is. */
    const near = smoothstep(vec3(0), vec3(COURSE.windEdge), inside.abs().oneMinus());
    const strength = near.x.mul(near.y).mul(near.z);

    const thread = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    const speed = air.length();
    const way = air.div(max(speed, float(0.001)));
    const t = positionGeometry.y;
    // Not ruled lines: each bends a little, its own way, and the bend runs along it.
    const bend = sin(t.mul(4).add(seed.w.mul(40)).sub(this.clock.mul(1.6)));
    const aside = vec3(way.y.abs(), way.x.abs().add(way.z.abs()), way.y.abs().mul(0.6));
    const along = world.add(way.mul(t.mul(speed).mul(LONG))).add(aside.mul(bend.mul(size.w.mul(0.12).add(0.8))));
    const toEye = cameraPosition.sub(along);
    const away = toEye.length();
    const wide = max(size.w, away.mul(THIN_SHARE));
    thread.positionNode = along.add(normalize(cross(way, toEye)).mul(positionGeometry.x.mul(wide)));
    const veil = varying(smoothstep(THREAD.wide, VEIL.wide, size.w));
    // Gone before it fills the view, and with the haze.
    const seen = varying(strength.mul(smoothstep(6, 30, away)).mul(away.div(-HAZE).exp()));
    // Brightest at its head, with a long tail: which way it goes shows in a still.
    const body = smoothstep(0, 0.86, uv().y).mul(smoothstep(0.86, 1, uv().y).oneMinus()).mul(smoothstep(0, 0.5, uv().x).mul(smoothstep(0.5, 1, uv().x).oneMinus()));
    thread.colorNode = vec3(1.15, 1.2, 1.22);
    thread.opacityNode = body.mul(seen).mul(mix(float(THREAD.solid), float(VEIL.solid), veil));
    this.threads = new THREE.Mesh(this.geometry(new THREE.PlaneGeometry(1, 1, 1, 14), most * THREADS), thread);
    this.threads.name = "course winds: threads";
    this.threads.renderOrder = 3;
    this.threads.onAfterRender = () => {
      this.warm = true;
    };

    // A leaf: a pointed oval, folded a little down its middle, turning over and over.
    const leaf = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    const spin = this.clock.mul(seed.w.mul(2.4).add(1.6)).add(seed.w.mul(90));
    const roll = spin.mul(0.7).add(seed.x.mul(6));
    const shape = vec3(positionGeometry.x.mul(0.55), positionGeometry.y, positionGeometry.x.abs().mul(0.35));
    const rolled = vec3(shape.x.mul(cos(roll)).add(shape.z.mul(sin(roll))), shape.y, shape.z.mul(cos(roll)).sub(shape.x.mul(sin(roll))));
    const tumbled = vec3(rolled.x, rolled.y.mul(cos(spin)).sub(rolled.z.mul(sin(spin))), rolled.y.mul(sin(spin)).add(rolled.z.mul(cos(spin))));
    const flutter = vec3(sin(spin), cos(spin.mul(0.8)), cos(spin)).mul(1.4);
    leaf.positionNode = world.add(flutter).add(tumbled.mul(size.w.mul(smoothstep(0, 0.35, strength))));
    leaf.colorNode = mix(vec3(0.62, 0.2, 0.03), vec3(0.3, 0.34, 0.05), varying(seed.w)).mul(varying(sin(roll).abs().mul(0.5).add(0.6)));
    const oval = new THREE.BufferGeometry();
    oval.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 0.8, 0, 0, 0, 1, 0, -0.8, 0, 0, 0, 0, 0], 3));
    oval.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(10), 2));
    oval.setIndex([0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]);
    this.leaves = new THREE.Mesh(this.geometry(oval, most * LEAVES), leaf);
    this.leaves.name = "course winds: leaves";

    for (const mesh of [this.threads, this.leaves]) {
      // Laid out by the shader, all over the valley.
      mesh.frustumCulled = false;
      this.object.add(mesh);
    }
    scene.add(this.object);
  }

  private geometry(shape: THREE.BufferGeometry, count: number): THREE.InstancedBufferGeometry {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(shape.index);
    for (const name of ["position", "uv"]) geometry.setAttribute(name, shape.getAttribute(name));
    for (const [name, items] of [["middle", 4], ["size", 4], ["air", 3], ["seed", 4]] as const) {
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(count * items), items));
    }
    geometry.instanceCount = count;
    return geometry;
  }

  /** Draws the winds of `course` as they are at `clock` on the run's clock, or none. */
  update(course: Course | null, clock: number): void {
    const winds = course?.winds;
    this.object.visible = Boolean(winds) || !this.warm;
    if (!winds) return;
    this.clock.value = clock;
    if (course === this.course) return;
    this.course = course;
    this.fill(this.threads, winds, THREADS, (i) => (i < VEILS ? VEIL.wide : THREAD.wide));
    this.fill(this.leaves, winds.filter(({ jet }) => !jet), LEAVES, () => LEAF);
  }

  /** Spreads `each` things through every wind, evenly and in no order that shows. */
  private fill(mesh: THREE.Mesh, winds: readonly CourseWind[], each: number, wide: (i: number) => number): void {
    const geometry = mesh.geometry as THREE.InstancedBufferGeometry;
    const { middle, size, air, seed } = geometry.attributes as Record<string, THREE.InstancedBufferAttribute>;
    winds.forEach((wind, w) => {
      for (let i = 0; i < each; i++) {
        const at = w * each + i;
        middle.setXYZW(at, wind.position[0], wind.position[1], wind.position[2], wind.heading);
        size.setXYZW(at, wind.size[0], wind.size[1], wind.size[2], wide(i));
        air.setXYZ(at, wind.velocity[0], wind.velocity[1], wind.velocity[2]);
        // The steps of a spread that fills a box evenly (the plastic number's), and a golden one for the rest.
        seed.setXYZW(at, (i * 0.8191725134) % 1, (i * 0.6710436067) % 1, (i * 0.5497004779) % 1, (i * 0.6180339887) % 1);
      }
    });
    geometry.instanceCount = winds.length * each;
    for (const changed of [middle, size, air, seed]) changed.needsUpdate = true;
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const mesh of [this.threads, this.leaves]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}
