/**
 * The rings of the course being flown, as they are drawn (course.ts keeps the rules). The next one is the brightest
 * thing in the air: a thick band of light with pulses of blue running round it, a close halo, and a faint film of light across it.
 * The one after it is a dimmer blue, those after that are thin and faint, and one flown through opens out and is gone.
 *
 * A course's boosts are rings too, smaller and gold, and a ring that moves is drawn where it is on the run's clock.
 *
 * Every ring's band is one instance of one mesh, and every halo and film one of another: two draws however many
 * rings there are. What else a course has in the air is drawn by hazardView.ts, windView.ts and skimView.ts. The band is drawn no thinner than a few pixels however far off it is, so that it reads across the
 * valley, and it writes its depth, so that the mist lies over it by its own distance.
 */
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cos, exp, float, max, mix, positionGeometry, normalGeometry, sin, smoothstep, uniform, uv, varying, vec3 } from "three/tsl";
import type { Course, WorldModule } from "../core/types";
import { placeAt, type CourseRun } from "./course";
import { HazardView } from "./hazardView";
import { JetView } from "./jetView";
import { SkimView } from "./skimView";
import { WindView } from "./windView";

/** How bright the next ring is, the one after it, and the rest: 1 is all of its light. */
const LOOKS = [1, 0.42, 0.14] as const;
/** How bright a boost is, all the time it is there. */
const BOOST_LOOK = 0.9;
/** How quickly a ring brightens as its turn comes (1/s). */
const BRIGHTEN = 6;
/** The band's half-thickness (m), and the least it is drawn at, as a share of its distance: about a pixel and a half. */
const THICK = 0.85;
const THIN_SHARE = 0.0021;
/** How far past the band the halo reaches, as a share of the ring's radius. */
const HALO = 0.4;
/** A ring flown through opens out by this share of its size and fades, over this long (s). */
const POP = { grow: 0.45, time: 0.5 } as const;
/**
 * The colours, linear RGB, over 1 where they should glow: the next ring, the pulses on it, and the rings waiting. All
 * are cool, as the haze and the rock are warm, and the pulses are darker than the ring: lighter ones look like gaps
 * in it against the bright haze.
 */
const NEXT = [0.04, 1.7, 1.4] as const;
const PULSE = [0.02, 0.28, 1.5] as const;
const WAITING = { waiting: [0.1, 0.42, 0.85], solid: 0.25 } as const;
/** A boost and its pulses: a deep gold, as a pale one is lost in the haze. */
const GOLD = [2.1, 0.95, 0.06] as const;
const GOLD_PULSE = [1.3, 0.22, 0.01] as const;

export class CourseView {
  readonly object = new THREE.Group();
  private readonly bands: THREE.Mesh;
  private readonly halos: THREE.Mesh;
  /** Per ring: its middle and radius (xyz, w); and its heading, how bright it is, how solid, and whether it is a boost (x, y, z, w). */
  private readonly places: THREE.InstancedBufferAttribute;
  private readonly states: THREE.InstancedBufferAttribute;
  private readonly clock = uniform(0);
  /** How bright each ring is drawn now, and when it was first drawn taken, on this view's clock, or -1. */
  private readonly looks: Float32Array;
  private readonly takenAt: Float32Array;
  private readonly spot = new THREE.Vector3();
  private readonly hazards: HazardView;
  private readonly winds: WindView;
  private readonly jets: JetView;
  private readonly skims: SkimView;
  private run: CourseRun | null = null;
  private taken = 0;
  private time = 0;
  /** The rings have been drawn once, with nothing to see, so that their shaders are ready when a course begins. */
  private warm = false;

  constructor(scene: THREE.Scene, courses: readonly Course[], private readonly rings: NonNullable<WorldModule["rings"]> = WAITING, battle: WorldModule["battle"] = undefined) {
    this.object.name = "course rings";
    const count = Math.max(...courses.map((course) => course.gates.length + (course.boosts?.length ?? 0)));
    this.looks = new Float32Array(count);
    this.takenAt = new Float32Array(count);
    this.places = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.states = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.places.setUsage(THREE.DynamicDrawUsage);
    this.states.setUsage(THREE.DynamicDrawUsage);

    const place = attribute("place", "vec4");
    const state = attribute("state", "vec4");
    const look = varying(state.y);
    const solid = varying(state.z);
    const gold = varying(state.w);
    /** From a ring's own frame (+X right, +Y up, -Z the way it is flown) to the world. */
    const turned = (at: THREE.Node<"vec3">) => {
      const c = cos(state.x);
      const s = sin(state.x);
      return vec3(at.x.mul(c).add(at.z.mul(s)), at.y, at.z.mul(c).sub(at.x.mul(s)));
    };
    const instanced = (shape: THREE.BufferGeometry) => {
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.setIndex(shape.index);
      for (const name of ["position", "normal", "uv"]) geometry.setAttribute(name, shape.getAttribute(name));
      geometry.setAttribute("place", this.places);
      geometry.setAttribute("state", this.states);
      geometry.instanceCount = count;
      return geometry;
    };

    // The band: a torus whose tube is as wide as the ring in the shape itself. Taking its normals off finds the
    // tube's middle line, a circle of radius 1, and going back out along them by metres gives the tube its thickness.
    const band = new THREE.MeshBasicNodeMaterial({ transparent: true });
    const middle = positionGeometry.sub(normalGeometry);
    const thick = max(float(THICK), place.xyz.sub(cameraPosition).length().mul(THIN_SHARE)).mul(mix(float(0.6), float(1), state.y)).mul(place.w.min(1));
    band.positionNode = turned(middle.mul(place.w).add(normalGeometry.mul(thick))).add(place.xyz);
    // Three pulses run round it, only on the next ring.
    const round = uv().x.mul(3).sub(this.clock.mul(0.55)).fract();
    const pulse = smoothstep(0.5, 0.82, round).mul(smoothstep(0.82, 1, round).oneMinus()).mul(smoothstep(0.7, 1, look));
    const light = mix(mix(vec3(...rings.waiting), vec3(...NEXT), smoothstep(LOOKS[1], 1, look)), vec3(...GOLD), gold);
    band.colorNode = mix(light, mix(vec3(...PULSE), vec3(...GOLD_PULSE), gold), pulse);
    band.opacityNode = solid;
    this.bands = new THREE.Mesh(instanced(new THREE.TorusGeometry(1, 1, 8, 72)), band);
    this.bands.name = "course rings: band";

    // The halo either side of the band, and the film across the opening.
    const halo = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    halo.positionNode = turned(positionGeometry.mul(place.w)).add(place.xyz);
    const out = uv().sub(0.5).length().mul(2 * (1 + HALO));
    const glow = exp(out.sub(1).abs().mul(-11)).mul(smoothstep(1.1, 1 + HALO, out).oneMinus());
    const ripple = sin(out.mul(16).add(this.clock.mul(3.2))).mul(0.5).add(0.5);
    const film = smoothstep(0.96, 1, out).oneMinus().mul(ripple.mul(0.05).add(0.05)).mul(smoothstep(0.7, 1, look));
    halo.colorNode = light;
    halo.opacityNode = glow.mul(0.55).mul(look).add(film).mul(solid).min(1);
    this.halos = new THREE.Mesh(instanced(new THREE.PlaneGeometry(2 * (1 + HALO), 2 * (1 + HALO))), halo);
    this.halos.name = "course rings: halo";
    this.halos.renderOrder = 3;
    this.halos.onAfterRender = () => {
      this.warm = true;
    };

    for (const mesh of [this.bands, this.halos]) {
      // Laid out by the shader, all over the valley.
      mesh.frustumCulled = false;
      this.object.add(mesh);
    }
    scene.add(this.object);
    this.hazards = new HazardView(scene, battle ? [...courses, { hazards: battle }] : courses);
    this.winds = new WindView(scene, courses);
    this.jets = new JetView(scene, courses);
    this.skims = new SkimView(scene, courses);
  }

  /**
   * Draws what `run` has in the air as it is at `time` (s, a clock that only runs while the sim does), or nothing with
   * null. All that moves, and the winds, are drawn as they are at `clock` on the run's own clock, the same on every run.
   * `skirmish`: what is fired at whoever flies with no course, drawn while there is no run.
   */
  update(run: CourseRun | null, time: number, clock = 0, skirmish: CourseRun | null = null): void {
    const fought = run ?? skirmish;
    this.hazards.update(fought?.course ?? null, clock, fought?.aims);
    this.winds.update(run?.course ?? null, clock);
    this.jets.update(run?.course ?? null, clock);
    this.skims.update(run?.course ?? null, time);
    if (!run) {
      this.run = null;
      this.object.visible = !this.warm;
      return;
    }
    this.object.visible = true;
    const { gates, boosts } = run.course;
    // A run just begun, or begun again, is drawn as it stands: nothing brightens or opens out.
    const fresh = run !== this.run || run.taken < this.taken;
    const ease = fresh ? 1 : 1 - Math.exp(-BRIGHTEN * (time - this.time));
    this.run = run;
    this.taken = run.taken;
    this.time = time;
    this.clock.value = time;
    const places = this.places.array as Float32Array;
    const states = this.states.array as Float32Array;
    for (let i = 0; i < this.looks.length; i++) {
      const boost = i - gates.length;
      const gate = boost < 0 ? gates[i] : boosts?.[boost];
      if (fresh) {
        this.looks[i] = 0;
        this.takenAt[i] = -1;
      }
      if (!gate) {
        places[i * 4 + 3] = 0;
        states[i * 4 + 2] = 0;
        continue;
      }
      let gone = 0;
      if (boost < 0 ? i < run.taken : run.boosted[boost]) {
        if (this.takenAt[i] < 0) this.takenAt[i] = time;
        gone = Math.min(1, (time - this.takenAt[i]) / POP.time);
      } else {
        const wanted = boost < 0 ? LOOKS[Math.min(LOOKS.length - 1, i - run.taken)] : BOOST_LOOK;
        this.looks[i] += (wanted - this.looks[i]) * ease;
      }
      const look = this.looks[i];
      placeAt(gate, clock, this.spot).toArray(places, i * 4);
      places[i * 4 + 3] = gone >= 1 ? 0 : gate.radius * (1 + POP.grow * gone);
      states[i * 4] = gate.heading;
      states[i * 4 + 1] = look;
      states[i * 4 + 2] = gone >= 1 ? 0 : Math.min(1, this.rings.solid + look) * (1 - gone);
      states[i * 4 + 3] = boost < 0 ? 0 : 1;
    }
    this.places.needsUpdate = true;
    this.states.needsUpdate = true;
  }

  dispose(): void {
    this.hazards.dispose();
    this.winds.dispose();
    this.jets.dispose();
    this.skims.dispose();
    this.object.removeFromParent();
    for (const mesh of [this.bands, this.halos]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}
