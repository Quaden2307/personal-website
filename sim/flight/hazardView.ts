/**
 * What ends an attempt on a course, as it is drawn (course.ts says where each thing is, by the run's clock): sky
 * lanterns, the paper kind let go at a festival, tall as a house, lit from inside by the flame at their mouth; and
 * swallow kites as big, painted as the walker's own is (sim/walk/kiteView.ts), each on a line to the ground with two
 * red streamers from its tail. Each fills the ball it is felt as: a lantern from rim to crown, a kite from wing tip
 * to wing tip. And condors, where a world has them, wheeling on the rising air (condor.ts), and vents that erupt
 * (eruptionView.ts), ice that falls off a wall (icefallView.ts), and waterspouts (spoutView.ts).
 *
 * Four draws on a course with hazards, however many there are: the lanterns, their glow, the kites, and every line
 * and streamer. In a world with condors one more, in one with eruptions four, in one with icefalls four, in one with waterspouts two, and where there is a battle seven (battleView.ts). None on any other course.
 */
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cross, float, frontFacing, mix, normalize, positionGeometry, sin, smoothstep, texture, uniform, uv, varying, vec3 } from "three/tsl";
import type { Course, CourseHazard, CourseKite } from "../core/types";
import { PICTURE, SHEET, SILK_GLOW, createSheet, paintSwallow } from "../walk/kiteView";
import { createCondors } from "./condor";
import type { Aim } from "./battle";
import { createBattle, isBattle } from "./battleView";
import { placeAt } from "./course";
import { createEruptions } from "./eruptionView";
import { createIcefalls } from "./icefallView";
import { createSpouts } from "./spoutView";

/** A lantern's outline from its mouth to its crown: how far out and how high, as shares of its radius. */
const LANTERN = [[0.5, -0.86], [0.56, -0.81], [0.74, -0.45], [0.87, 0], [0.92, 0.28], [0.84, 0.53], [0.62, 0.76], [0.33, 0.9], [0, 0.95]] as const;
/** Its paper, linear RGB, over 1 where it should glow: by the flame, up its sides, and at its crown. */
const FLAME = [3.2, 1.35, 0.3] as const;
const PAPER = [1.5, 0.27, 0.035] as const;
const CROWN = [0.62, 0.05, 0.02] as const;
/** The glow round one: how wide, as a share of its radius, and how much it covers at its middle. */
const GLOW = { size: 4.6, most: 0.5 } as const;
/** How far a lantern and a kite lean as they sway and a condor as it wheels (radians), and how far a kite leans its head toward its line. */
const LEAN = { lantern: 0.1, kite: 0.22, back: 0.3, condor: 0.42 } as const;
/** The swallow's wing tips and tail reach this far from the middle of its sheet (m, the painting's). */
const SWALLOW = 0.76;
/** The tips of its tail, where the streamers are tied, and where its line is (m, the painting's, its face to -Z). */
const TAIL = [0.33, -0.72] as const;
const BRIDLE = [0.15, -0.16] as const;
/** The line: how thick (m), and the least it is drawn at as a share of its distance; how much it sags, as a share of its length. */
const LINE = { wide: 0.16, least: 0.0011, sag: 0.05, colour: [0.5, 0.44, 0.35] } as const;
/** A streamer: how wide and long (m for a kite 1 m in radius), and how it ripples. */
const STREAMER = { wide: 0.075, long: 2.1, flutter: 0.13, colour: [0.75, 0.035, 0.03] } as const;
const RIBBONS = 3;

const NO_AIMS: readonly (Aim | null)[] = [];

export class HazardView {
  readonly object = new THREE.Group();
  private readonly lanterns: THREE.InstancedMesh;
  private readonly glows: THREE.Mesh;
  private readonly kites: THREE.InstancedMesh;
  private readonly ribbons: THREE.Mesh;
  /** Null in a world without any. */
  private readonly condors: THREE.InstancedMesh | null;
  private readonly eruptions: ReturnType<typeof createEruptions> | null;
  private readonly icefalls: ReturnType<typeof createIcefalls> | null;
  private readonly spouts: ReturnType<typeof createSpouts> | null;
  private readonly battle: ReturnType<typeof createBattle> | null;
  /** Per glow: its middle and size. Per ribbon: where it begins and how wide it is, where it ends and how far it sags (or, below 0, ripples). */
  private readonly places: THREE.InstancedBufferAttribute;
  private readonly begins: THREE.InstancedBufferAttribute;
  private readonly ends: THREE.InstancedBufferAttribute;
  private readonly textures: THREE.Texture[] = [];
  private readonly clock = uniform(0);
  private readonly matrix = new THREE.Matrix4();
  private readonly spot = new THREE.Vector3();
  private readonly tip = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly size = new THREE.Vector3();
  /** Drawn once with nothing to see, so that the shaders are ready when a course begins. */
  private warm = false;

  /** `courses`: whatever there is with hazards to draw. */
  constructor(scene: THREE.Scene, courses: readonly Pick<Course, "hazards">[]) {
    this.object.name = "course hazards";
    const most = (kind: CourseHazard["kind"]) => Math.max(1, ...courses.map((course) => (course.hazards ?? []).filter((hazard) => hazard.kind === kind).length));
    const lanterns = most("lantern");
    const kites = most("kite");

    // The lantern's paper: brightest at the flame, ribbed by the frame it is glued to.
    const paper = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    const high = positionGeometry.y.mul(0.5).add(0.5);
    const rib = sin(uv().x.mul(Math.PI * 8)).abs();
    const flicker = sin(this.clock.mul(7)).mul(sin(this.clock.mul(4.3))).mul(0.08).add(1);
    const lit = mix(mix(vec3(...FLAME).mul(flicker), vec3(...PAPER), smoothstep(0, 0.42, high)), vec3(...CROWN), smoothstep(0.45, 1, high));
    // Looked into from below, the mouth is all flame.
    paper.colorNode = mix(vec3(...FLAME), lit.mul(smoothstep(0, 0.22, rib).mul(0.4).add(0.6)), float(frontFacing));
    this.lanterns = new THREE.InstancedMesh(new THREE.LatheGeometry(new THREE.SplineCurve(LANTERN.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(22), 36), paper, lanterns);
    this.lanterns.name = "course hazards: lanterns";

    const square = new THREE.InstancedBufferGeometry();
    square.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    square.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    square.setIndex([0, 1, 2, 0, 2, 3]);
    this.places = this.perInstance(lanterns);
    square.setAttribute("place", this.places);
    square.instanceCount = lanterns;
    const glow = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const place = attribute("place", "vec4");
    glow.positionNode = place.xyz;
    glow.scaleNode = place.w;
    const soft = smoothstep(0, 1, uv().sub(0.5).length().mul(2)).oneMinus();
    glow.colorNode = vec3(1, 0.42, 0.08);
    glow.opacityNode = soft.mul(soft).mul(GLOW.most);
    this.glows = new THREE.Mesh(square, glow);
    this.glows.name = "course hazards: glow";
    this.glows.renderOrder = 3;

    // The kites: one sheet with both its faces, each with its own painting.
    const [front, behind] = [false, true].map((back) => {
      const canvas = document.createElement("canvas");
      canvas.width = PICTURE;
      canvas.height = PICTURE;
      const context = canvas.getContext("2d");
      if (context) paintSwallow(context, PICTURE, back);
      const painting = new THREE.CanvasTexture(canvas);
      painting.colorSpace = THREE.SRGBColorSpace;
      painting.anisotropy = 4;
      this.textures.push(painting);
      return texture(painting, uv());
    });
    const silk = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.4 });
    const painted = mix(behind, front, float(frontFacing));
    silk.colorNode = painted.rgb;
    silk.opacityNode = painted.a;
    silk.emissiveNode = painted.rgb.mul(SILK_GLOW);
    this.kites = new THREE.InstancedMesh(createSheet(), silk, kites);
    this.kites.name = "course hazards: kites";

    // Lines and streamers: one strip each, laid from end to end and turned to the camera by the shader.
    const strip = new THREE.InstancedBufferGeometry();
    const flat = new THREE.PlaneGeometry(1, 1, 1, 24);
    strip.setIndex(flat.index);
    for (const name of ["position", "uv"]) strip.setAttribute(name, flat.getAttribute(name));
    this.begins = this.perInstance(kites * RIBBONS);
    this.ends = this.perInstance(kites * RIBBONS);
    strip.setAttribute("begin", this.begins);
    strip.setAttribute("end", this.ends);
    strip.instanceCount = kites * RIBBONS;
    const begin = attribute("begin", "vec4");
    const end = attribute("end", "vec4");
    const t = uv().y;
    const way = end.xyz.sub(begin.xyz);
    const sags = end.w.max(0);
    const ripples = end.w.negate().max(0);
    const along = begin.xyz.add(way.mul(t)).sub(vec3(0, 1, 0).mul(sags.mul(4).mul(t).mul(t.oneMinus())));
    const toEye = cameraPosition.sub(along);
    const across = normalize(cross(way, toEye));
    const wave = sin(t.mul(9).sub(this.clock.mul(6)).add(begin.x)).mul(t).mul(ripples);
    const wide = begin.w.max(toEye.length().mul(LINE.least));
    const ribbon = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    ribbon.positionNode = along.add(across.mul(uv().x.sub(0.5).mul(wide).add(wave))).add(vec3(0, 1, 0).mul(wave.mul(0.6)));
    ribbon.colorNode = mix(vec3(...LINE.colour), vec3(...STREAMER.colour), varying(smoothstep(0, 0.01, ripples)));
    this.ribbons = new THREE.Mesh(strip, ribbon);
    this.ribbons.name = "course hazards: lines and streamers";

    const has = (kind: CourseHazard["kind"]) => courses.some((course) => course.hazards?.some((hazard) => hazard.kind === kind));
    this.condors = has("condor") ? createCondors(most("condor")) : null;
    this.eruptions = has("eruption") ? createEruptions(courses, this.clock) : null;
    if (this.eruptions) this.object.add(this.eruptions.group);
    this.icefalls = has("icefall") ? createIcefalls(most("icefall"), this.clock) : null;
    if (this.icefalls) this.object.add(this.icefalls.group);
    this.spouts = has("waterspout") ? createSpouts(most("waterspout"), this.clock) : null;

    this.battle = courses.some(({ hazards }) => hazards?.some(isBattle)) ? createBattle(courses, this.clock) : null;
    if (this.battle) this.object.add(this.battle.group);

    for (const mesh of this.meshes()) {
      // All over the valley.
      mesh.frustumCulled = false;
      if (!mesh.parent) this.object.add(mesh);
    }
    for (const mesh of this.condors ? [this.lanterns, this.kites, this.condors] : [this.lanterns, this.kites]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      (mesh.instanceMatrix.array as Float32Array).fill(0);
    }
    this.glows.onAfterRender = () => {
      this.warm = true;
    };
    scene.add(this.object);
  }

  private meshes(): THREE.Mesh[] {
    return [this.lanterns, this.glows, this.kites, this.ribbons, ...(this.condors ? [this.condors] : []), ...(this.eruptions?.meshes ?? []), ...(this.icefalls?.meshes ?? []), ...(this.spouts?.meshes ?? []), ...(this.battle?.meshes ?? [])];
  }

  private perInstance(count: number): THREE.InstancedBufferAttribute {
    return new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
  }

  /** Draws the hazards of `course` where they are at `clock` on the run's clock, or none. `aims`: what its fighters aim at (CourseRun.aims). */
  update(course: Pick<Course, "hazards"> | null, clock: number, aims: readonly (Aim | null)[] = NO_AIMS): void {
    const hazards = course?.hazards;
    this.object.visible = Boolean(hazards) || !this.warm;
    if (!hazards) return;
    this.clock.value = clock;
    let lantern = 0;
    let kite = 0;
    let condor = 0;
    let eruption = 0;
    let icefall = 0;
    let spout = 0;
    this.battle?.update(hazards, aims, clock);
    for (const hazard of hazards) {
      if (hazard.kind === "splash" || hazard.kind === "flak" || hazard.kind === "broadside" || hazard.kind === "searchlight" || hazard.kind === "fighter") continue;
      if (hazard.kind === "eruption") {
        this.eruptions?.set(eruption++, hazard, clock);
        continue;
      }
      if (hazard.kind === "icefall") {
        this.icefalls?.set(icefall++, hazard, clock);
        continue;
      }
      if (hazard.kind === "waterspout") {
        this.spouts?.set(spout++, hazard, clock);
        continue;
      }
      placeAt(hazard, clock, this.spot);
      const { motion, heading, radius } = hazard;
      // It leans the way it is going.
      const going = motion ? Math.cos(2 * Math.PI * (clock / motion.period + motion.phase)) : 0;
      if (hazard.kind === "lantern") {
        this.euler.set(0, heading, -LEAN.lantern * going);
        this.lanterns.setMatrixAt(lantern, this.matrix.compose(this.spot, this.turn.setFromEuler(this.euler), this.size.setScalar(radius)));
        this.spot.toArray(this.places.array, lantern * 4);
        this.places.array[lantern * 4 + 3] = radius * GLOW.size;
        lantern++;
      } else if (hazard.kind === "condor") {
        // Round to the right, so its right wing is the low one, and its head a quarter of the way on from where it is.
        this.euler.set(0, heading - Math.PI / 2 - 2 * Math.PI * (clock / hazard.motion.period + hazard.motion.phase), -LEAN.condor);
        this.condors?.setMatrixAt(condor++, this.matrix.compose(this.spot, this.turn.setFromEuler(this.euler), this.size.setScalar(radius)));
      } else {
        this.euler.set(-LEAN.back, heading, -LEAN.kite * going);
        this.kites.setMatrixAt(kite, this.matrix.compose(this.spot, this.turn.setFromEuler(this.euler), this.size.setScalar(radius / SWALLOW)));
        this.tie(hazard, kite * RIBBONS);
        kite++;
      }
    }
    this.lanterns.count = lantern;
    this.kites.count = kite;
    if (this.condors) {
      this.condors.count = condor;
      this.condors.instanceMatrix.needsUpdate = true;
    }
    this.eruptions?.show(eruption);
    this.icefalls?.show(icefall);
    this.spouts?.show(spout);
    (this.glows.geometry as THREE.InstancedBufferGeometry).instanceCount = lantern;
    (this.ribbons.geometry as THREE.InstancedBufferGeometry).instanceCount = kite * RIBBONS;
    this.lanterns.instanceMatrix.needsUpdate = true;
    this.kites.instanceMatrix.needsUpdate = true;
    this.places.needsUpdate = true;
    this.begins.needsUpdate = true;
    this.ends.needsUpdate = true;
  }

  /** Lays a kite's line and streamers, from the place the kite was just drawn at (`matrix`), from ribbon `first` on. */
  private tie({ tether, heading, radius }: CourseKite, first: number): void {
    const begins = this.begins.array;
    const ends = this.ends.array;
    this.tip.set(0, BRIDLE[0], BRIDLE[1]).applyMatrix4(this.matrix).toArray(begins, first * 4);
    begins[first * 4 + 3] = LINE.wide;
    ends[first * 4] = tether[0];
    ends[first * 4 + 1] = tether[1];
    ends[first * 4 + 2] = tether[2];
    ends[first * 4 + 3] = LINE.sag * Math.hypot(tether[0] - this.tip.x, tether[1] - this.tip.y, tether[2] - this.tip.z);
    for (let side = 0; side < 2; side++) {
      const at = (first + 1 + side) * 4;
      this.tip.set(side === 0 ? TAIL[0] : -TAIL[0], TAIL[1], 0).applyMatrix4(this.matrix).toArray(begins, at);
      begins[at + 3] = STREAMER.wide * radius;
      // Blown back from its face, and hanging.
      const long = STREAMER.long * radius;
      ends[at] = this.tip.x + Math.sin(heading) * long * 0.62;
      ends[at + 1] = this.tip.y - long * 0.78;
      ends[at + 2] = this.tip.z + Math.cos(heading) * long * 0.62;
      ends[at + 3] = -STREAMER.flutter * radius;
    }
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const mesh of this.meshes()) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.lanterns.dispose();
    this.kites.dispose();
    this.condors?.dispose();
    this.battle?.dispose();
    for (const map of this.textures) map.dispose();
  }
}
