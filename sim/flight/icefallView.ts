import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cameraViewMatrix, clamp, cos, cross, exp, float, fract, max, mix, normalGeometry, normalize, normalWorldGeometry, positionGeometry, positionWorld, sin, smoothstep, transformDirection, uv, varying, vec3 } from "three/tsl";
import { noise3 } from "../atmosphere/noise";
import type { CourseIcefall } from "../core/types";
import { COURSE, icefallAt, type Icefall } from "./course";
import { EDGE, perVent, squares, uv0 } from "./eruptionView";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

/** How many blocks and how many clouds of powder an icefall has, and how long the powder hangs over the ice after the last of it is down (s). */
const BLOCKS = 150;
const CLOUDS = 48;
const LINGER = 2.6;
/** The colour of the warning, in the cracks and round the place the ice comes down on: the only warm light there is out here, so that it cannot be taken for ice or for the aurora. */
const WARN = [3.4, 1.05, 0.16] as const;

/** `count` cubes with their corners knocked about, in one geometry, each with four numbers of its own from 0 to 1. One instance of it is one icefall's. */
function blocks(count: number): THREE.InstancedBufferGeometry {
  const box = new THREE.BoxGeometry(2, 2, 2).toNonIndexed();
  const [at, out] = [box.getAttribute("position"), box.getAttribute("normal")];
  const [position, normal, own]: number[][] = [[], [], []];
  for (let i = 0; i < count; i++)
    for (let v = 0; v < at.count; v++) {
      const [x, y, z] = [at.getX(v), at.getY(v), at.getZ(v)];
      // By the corner, so that the faces that share it still meet.
      const short = 0.62 + 0.38 * ((((x + 1) * 2 + (y + 1) + (z + 1) / 2 + i * 3) * 0.618034) % 1);
      position.push(x * short, y * short * 1.25, z * short);
      normal.push(out.getX(v), out.getY(v), out.getZ(v));
      own.push((i + 0.5) / count, (i * 0.618034) % 1, (i * 0.754878 + 0.31) % 1, (i * 0.569841 + 0.73) % 1);
    }
  box.dispose();
  const geometry = new THREE.InstancedBufferGeometry();
  for (const [name, list, size] of [["position", position, 3], ["normal", normal, 3], ["own", own, 4]] as const) geometry.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  return geometry;
}

/**
 * The icefalls of a course, drawn by its clock alone (`icefallAt` in course.ts). Before one: cracks that light up under
 * the lip and a ring on the ice below, both brighter as it comes, and powder trickling down between them. Then the fall,
 * as wide as it is felt and from its front to its tail: a curtain of powder that cannot be seen through, full of blocks
 * of ice. Four draws, however many icefalls there are.
 */
export function createIcefalls(count: number, clock: THREE.UniformNode<"float", number>) {
  const numbers = () => new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
  /** Per icefall: its foot and its radius; its height, where its front and its tail are, and its glow; and how long since the first of it let go (s, below 0 before), and how long since the last came down (s, 0 before). */
  const places = numbers();
  const states = numbers();
  const times = numbers();
  const place = attribute<"vec4">("place", "vec4");
  const state = attribute<"vec4">("state", "vec4");
  const times4 = attribute<"vec4">("times", "vec4");
  const [radius, tall, front, tail, glow] = [place.w, state.x, state.y, state.z, state.w];
  const [since, settled] = [times4.x, times4.y];
  const apart = place.x.mul(0.37).add(place.z.mul(0.73));
  /** 1 while any of it is in the air. */
  const falls = smoothstep(0, 0.02, tail.sub(front));
  /** 1 through the warning and the quiet before it, as the glow says. */
  const before = smoothstep(0, 0.001, since).oneMinus();
  const group = new THREE.Group();
  const meshes: THREE.Mesh[] = [];
  const add = (name: string, geometry: THREE.InstancedBufferGeometry, material: THREE.Material, order: number) => {
    geometry.setAttribute("place", places);
    geometry.setAttribute("state", states);
    geometry.setAttribute("times", times);
    geometry.instanceCount = 0;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `course hazards: ${name}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    meshes.push(mesh);
    group.add(mesh);
  };

  // The marks: a disk of cracks under the lip (uv.y 1), and a ring standing on the ice round the place below (uv.y 0). One shape, both.
  const marks = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  {
    const over = uv().y;
    marks.positionNode = place.xyz.add(vec3(positionGeometry.x.mul(radius), mix(positionGeometry.y, tall.add(0.5), over), positionGeometry.z.mul(radius)));
    const at = positionGeometry.xz.toVarying();
    const [lit, up, size, seed] = [glow.toVarying(), over.toVarying(), radius.toVarying(), apart.toVarying()];
    const high = positionGeometry.y.div(9).toVarying();
    const lines = noise3(vec3(at.mul(2.3), seed)).abs().min(noise3(vec3(at.mul(5.1).add(9), seed)).abs().mul(1.6));
    const cracks = smoothstep(0, lit.mul(0.09).add(0.03), lines).oneMinus().mul(smoothstep(0.75, 1.15, at.length()).oneMinus());
    // The ring fades upward, and is broken into strokes that close up as the time comes.
    const turn = at.y.atan(at.x).mul(24 / (Math.PI * 2)).add(clock.mul(0.35)).fract();
    const strokes = smoothstep(0.02, 0.06, turn.sub(0.5).abs().sub(lit.mul(0.48)).negate());
    const ring = high.oneMinus().clamp(0, 1).pow(1.6).mul(strokes);
    // In the warning it beats, twice a second: never near what could harm anyone.
    const beat = smoothstep(0.35, 0.42, lit).mul(sin(clock.mul(12.6)).mul(0.25)).add(0.85);
    marks.colorNode = vec3(...WARN).mul(mix(ring.mul(0.75), cracks.mul(1.5), up)).mul(lit.mul(lit).mul(1.1).add(0.05)).mul(beat).mul(size.min(1));
  }
  const ring = new THREE.CylinderGeometry(1, 1, 1, 48, 1, true).translate(0, 0.5, 0).scale(1, 9, 1);
  const disk = new THREE.CircleGeometry(1.15, 40).rotateX(Math.PI / 2);
  const shape = new THREE.BufferGeometry();
  {
    const parts = [ring, disk].map((part) => part.toNonIndexed());
    const join = (name: string) => new THREE.Float32BufferAttribute(parts.flatMap((part) => Array.from(part.getAttribute(name).array)), 3);
    shape.setAttribute("position", join("position"));
    shape.setAttribute("normal", join("normal"));
    const [low, high] = parts.map((part) => part.getAttribute("position").count);
    shape.setAttribute("uv", new THREE.Float32BufferAttribute(Float32Array.from({ length: (low + high) * 2 }, (_, i) => (i % 2 === 1 && i >= low * 2 ? 1 : 0)), 2));
    for (const part of [...parts, ring, disk]) part.dispose();
  }
  add("marks of the icefalls", perVent(shape), marks, 4);

  // The fall: powder so thick that it cannot be seen through, torn at its front and its tail.
  const curtain = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, alphaTest: EDGE.cut });
  {
    const up = uv().y;
    const height = mix(front, tail, up).mul(tall);
    const swell = noise3(vec3(positionGeometry.x.mul(1.4).add(apart), height.add(clock.mul(40)).div(9), positionGeometry.z.mul(1.4))).mul(0.5).add(0.5).clamp(0, 1).mul(EDGE.swell);
    curtain.positionNode = place.xyz.add(vec3(positionGeometry.x.mul(swell.add(1)).mul(radius), height, positionGeometry.z.mul(swell.add(1)).mul(radius)));
    const [share, size, seed, length, low, shown] = [up.toVarying(), radius.toVarying(), apart.toVarying(), tail.sub(front).mul(tall).toVarying(), front.toVarying(), falls.toVarying()];
    const toEye = normalize(cameraPosition.sub(positionWorld));
    const facing = normalWorldGeometry.xz.dot(toEye.xz.div(toEye.xz.length().max(0.001))).abs().toVar();
    const about = positionWorld.sub(place.xyz.toVarying()).toVar();
    const streaks = noise3(vec3(about.x.div(size).mul(3).add(seed), about.y.add(clock.mul(52)).div(size.mul(1.5)), about.z.div(size).mul(3))).toVar();
    const clots = noise3(vec3(about.x.div(size).mul(7), about.y.add(clock.mul(44)).div(size.mul(0.45)), about.z.div(size).mul(7).add(seed))).toVar();
    const torn = streaks.mul(0.6).add(clots.mul(0.5)).toVar();
    const body = smoothstep(EDGE.faint[0], EDGE.faint[1], facing.add(clamp(torn.mul(0.2), -EDGE.torn, EDGE.torn)));
    // White on the moon's side, blue on the other, and never as dark as what stands behind it.
    const moonward = normalWorldGeometry.x.mul(-0.5).add(0.5);
    // Lumps with a lit side and a dark one, closer together than the streaks.
    const lumps = noise3(vec3(about.x.div(size).mul(4.2).add(seed), about.y.add(clock.mul(48)).div(size.mul(0.3)), about.z.div(size).mul(4.2))).toVar();
    curtain.colorNode = mix(vec3(0.07, 0.17, 0.3), vec3(0.6, 0.74, 0.9), clamp(moonward.mul(0.6).add(clots.mul(0.75)).add(lumps.mul(0.9)).add(streaks.mul(0.3)).add(0.1), 0, 1));
    const off = (ends: FloatNode) => ends.mul(length).sub(clamp(clots.mul(1.5).add(streaks.mul(0.6)), -0.5, 0.5).add(0.5).mul(COURSE.eruption.tear - 0.5));
    // Once its front is on the ice nothing of that end is torn off any more.
    const ends = off(share.oneMinus()).min(mix(float(9), off(share), smoothstep(0, 0.001, low)));
    curtain.opacityNode = clamp(body.mul(smoothstep(0, 0.5, ends)), 0, 1).mul(shown);
  }
  add("icefalls", perVent(new THREE.CylinderGeometry(1, 1, 1, EDGE.sides, 48, true)), curtain, 5);

  // Blocks of ice, turning over as they go, each let go at its own time and falling as the front of it does.
  const ice = new THREE.MeshStandardNodeMaterial({ roughness: 0.35, metalness: 0 });
  {
    const own = attribute<"vec4">("own", "vec4");
    const { fall } = COURSE.icefall;
    const whole = times4.z;
    const gone = since.sub(own.x.mul(whole.sub(fall)));
    const share = gone.div(fall).clamp(0, 1).toVar();
    const high = share.mul(share).oneMinus().mul(tall);
    // Most of them in the outside of the fall, where they show.
    const out = own.y.pow(0.16).mul(0.88).mul(radius);
    const way = own.z.mul(6.2832);
    const [a, b] = [own.w.mul(40).add(clock.mul(own.y.mul(3).add(1.5))), own.z.mul(40).add(clock.mul(own.w.mul(3).sub(1.5)))];
    const turned = (v: Vec3Node): Vec3Node => {
      const first = vec3(v.x, v.y.mul(cos(a)).sub(v.z.mul(sin(a))), v.y.mul(sin(a)).add(v.z.mul(cos(a))));
      return vec3(first.x.mul(cos(b)).add(first.z.mul(sin(b))), first.y, first.z.mul(cos(b)).sub(first.x.mul(sin(b))));
    };
    // There only while in the air: none yet on the lip, none left on the ice.
    const there = smoothstep(0, 0.04, share).mul(smoothstep(0.97, 1, share).oneMinus());
    const size = radius.mul(own.w.mul(own.w).mul(0.2).add(0.07)).mul(there);
    ice.positionNode = place.xyz.add(vec3(sin(way).mul(out), high, cos(way).mul(out))).add(turned(positionGeometry).mul(size));
    const face = varying(turned(normalGeometry));
    ice.colorNode = mix(vec3(0.12, 0.34, 0.5), vec3(0.66, 0.8, 0.92), varying(own.y));
    ice.normalNode = transformDirection(normalize(face), cameraViewMatrix);
    ice.emissiveNode = vec3(0.05, 0.13, 0.2).mul(face.y.mul(0.4).add(face.x.mul(-0.5)).add(1));
  }
  add("blocks of ice", blocks(BLOCKS), ice, 0);

  // Powder: a trickle from the lip in the warning, clouds rolling off the front as it comes down, and what hangs there after.
  const powder = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  {
    const own = attribute<"vec4">("own", "vec4");
    const age = fract(clock.mul(mix(float(0.35), float(0.6), own.y)).add(own.z)).toVar();
    const warns = smoothstep(0.33, 0.6, glow).mul(before).toVar();
    const landed = smoothstep(0, 0.02, front).oneMinus().mul(smoothstep(0, LINGER, settled).oneMinus()).toVar();
    const way = own.w.mul(6.2832);
    const spread = since.sub(COURSE.icefall.fall).max(0).min(3).mul(0.28);
    const out = mix(mix(own.y.mul(0.75), float(0.92), falls), own.y.mul(0.9).add(spread).add(0.3), landed).mul(radius);
    const high = mix(mix(tall, mix(front, tail, own.x.mul(own.x)).mul(tall), falls).mul(mix(age.mul(age).oneMinus(), float(1), falls)), own.x.mul(own.x).mul(13).add(spread.mul(7)).add(2), landed);
    const size = radius.mul(mix(mix(float(0.1), own.z.mul(0.2).add(0.24), falls), own.z.mul(0.35).add(0.42).add(spread.mul(0.35)), landed)).toVar();
    const middle = place.xyz.add(vec3(sin(way).mul(out), high, cos(way).mul(out))).toVar();
    const toEye = normalize(cameraPosition.sub(middle));
    const right = normalize(cross(vec3(0, 1, 0), toEye));
    const long = mix(float(1), float(3.4), warns);
    powder.positionNode = middle.add(right.mul(positionGeometry.x).mul(size)).add(cross(toEye, right).mul(positionGeometry.y).mul(size).mul(long));
    const thick = max(max(warns.mul(0.42).mul(smoothstep(0.75, 1, age).oneMinus()), falls.mul(0.5)), landed.mul(0.5)).mul(smoothstep(8, 40, cameraPosition.sub(middle).length())).toVarying();
    const warm = warns.mul(exp(tall.sub(high).div(-26))).toVarying();
    const mine = own.toVarying();
    const at = uv0();
    const lumps = noise3(vec3(at.mul(1.9).add(mine.zw.mul(17)), clock.mul(0.5).add(mine.y.mul(9)))).toVar();
    powder.colorNode = mix(vec3(0.16, 0.25, 0.37), vec3(0.5, 0.63, 0.78), clamp(lumps.add(at.y.mul(0.35)).sub(at.x.mul(0.25)).add(0.5), 0, 1)).add(vec3(...WARN).mul(warm).mul(0.35));
    powder.opacityNode = clamp(smoothstep(0.02, 0.7, at.length().oneMinus().add(lumps.mul(0.42))).mul(thick), 0, 1);
  }
  add("powder of the icefalls", squares(CLOUDS), powder, 6);

  const now: Icefall = { stage: "quiet", high: 0, glow: 0, left: 0, front: 1, tail: 1 };
  return {
    group,
    meshes,
    /** Sets icefall `i` as it is at `time` on the run's clock. */
    set(i: number, icefall: CourseIcefall, time: number) {
      icefallAt(icefall, time, now);
      const { period, warning, standing } = icefall.cycle;
      const [x, y, z] = icefall.position;
      const falling = now.stage === "standing";
      places.setXYZW(i, x, y, z, icefall.radius);
      const settled = now.stage === "quiet" ? period - warning - standing - now.left : falling ? 0 : period - standing - now.left;
      // Powder hangs where a fall has just been. As the clock starts there has been none.
      const hangs = !falling && settled < LINGER && time > settled;
      states.setXYZW(i, icefall.height, hangs ? 0 : now.front, hangs ? 0 : now.tail, now.glow);
      times.setXYZW(i, falling ? standing - now.left : hangs ? standing : -1, settled, standing, 0);
    },
    /** How many icefalls the course has. */
    show(icefalls: number) {
      for (const mesh of meshes) (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = icefalls;
      places.needsUpdate = true;
      states.needsUpdate = true;
      times.needsUpdate = true;
    },
  };
}
