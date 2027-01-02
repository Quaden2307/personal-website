/**
 * A battle as it is drawn: flak, ships' guns, searchlights, the water shells throw up, and fighters. Where each is and how
 * big comes from battle.ts and course.ts by the run's clock alone, and what can be touched is drawn at least as wide as it is felt.
 *
 * Seven draws, however much is fired: streaks of light (tracer and shells), glows (flashes and lamps), puffs of smoke and
 * their depth, beams, columns of water, and the fighters. All of it is written into arrays made once.
 */
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, clamp, cross, float, max, mix, normalWorld, normalize, positionGeometry, positionWorld, sin, smoothstep, uv, vec3 } from "three/tsl";
import { noise3 } from "../atmosphere/noise";
import type { Course, CourseBroadside, CourseFighter, CourseFlak, CourseHazard, CourseSearchlight, CourseSplash } from "../core/types";
import { BATTLE, FIRE, beamAt, burstAt, fighterAt, firing, type Aim, type FighterAt } from "./battle";
import { eruptionAt, type Eruption } from "./course";

/** How many of each thing one hazard takes at most. */
const TAKES = { streaks: 12, glows: 4, puffs: 16 } as const;
/** The colours of light (linear RGB, over 1 where it should bloom): tracer, shells from big guns, and a searchlight. */
const TRACER = [9, 2.6, 0.5] as const;
const HOSTILE = [10, 2, 0.4] as const;
const SHELL = [12, 5.2, 1.5] as const;
const AMBER = [5, 1.6, 0.2] as const;
const BEAM = [0.66, 0.78, 1] as const;
const LAMP = [3.2, 3.8, 4.8] as const;
const FOAM = [0.9, 1.1, 1.2] as const;
const GLINT = [6, 4.4, 2.6] as const;
/** How long smoke hangs where flak burst or a gun fired (s). */
const HANGS = 2.6;
/** How much further out than it is felt a beam is drawn, as its edge is faint, and a column of water at its most. */
export const WIDER = { beam: 1.08, water: 0.16 } as const;
/** How high the jets over a column of water go, of the height that is felt. */
const JETS = 1.5;
/** The wings of a fighter from tip to tip (m). */
const SPAN = 15;

/** A fighter of a made-up kind: a round engine, a low wing with rounded tips, a glass hood, and no mark of any sort. Its nose to -Z, a metre from tip to tip. */
function airframe(): THREE.BufferGeometry {
  const points: number[] = [];
  const colours: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], top: readonly number[], under = top) => {
    for (const p of [a, b, c, a, c, d]) points.push(...p);
    const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    for (let i = 0; i < 6; i++) colours.push(...(up >= 0 ? top : under));
  };
  const [GREEN, PALE, DARK, GLASS] = [[0.05, 0.07, 0.06], [0.2, 0.22, 0.22], [0.02, 0.022, 0.025], [0.25, 0.34, 0.36]];
  // The body: rings from the engine's cowling to the tail.
  const rings = [[-0.37, 0.028, 0], [-0.368, 0.062, 0], [-0.3, 0.07, 0], [-0.2, 0.068, 0.003], [0, 0.06, 0.006], [0.2, 0.038, 0.012], [0.4, 0.014, 0.02]];
  const sides = 10;
  const ring = ([z, r, y]: number[], s: number) => [Math.sin((s / sides) * 6.2832) * r, y + Math.cos((s / sides) * 6.2832) * r, z];
  for (let i = 1; i < rings.length; i++) for (let s = 0; s < sides; s++) quad(ring(rings[i - 1], s), ring(rings[i - 1], s + 1), ring(rings[i], s + 1), ring(rings[i], s), i < 2 ? DARK : Math.cos(((s + 0.5) / sides) * 6.2832) > -0.25 ? GREEN : PALE);
  // Wings and tail, each of strips with an upper and an under side.
  const wing = (strips: readonly (readonly [number, number, number, number, number])[]) => {
    for (const side of [-1, 1])
      for (let i = 1; i < strips.length; i++) {
        const [a, b] = [strips[i - 1], strips[i]];
        const at = ([x, y, front, , thick]: readonly number[], up: number) => [side * x, y + up * thick, front];
        const back = ([x, y, , behind]: readonly number[]) => [side * x, y, behind];
        for (const up of [1, -1]) {
          const [p, q, r, s] = [at(a, up), at(b, up), back(b), back(a)];
          if ((up > 0) === side > 0) quad(s, r, q, p, GREEN, GREEN);
          else quad(p, q, r, s, PALE, PALE);
          for (let n = colours.length - 18; n < colours.length; n += 3) colours.splice(n, 3, ...(up > 0 ? GREEN : PALE));
        }
        quad(at(a, 1), at(b, 1), at(b, -1), at(a, -1), DARK);
      }
  };
  wing([[0.03, -0.035, -0.22, 0.06, 0.012], [0.3, -0.015, -0.2, 0.01, 0.008], [0.44, 0, -0.17, -0.03, 0.005], [0.49, 0.004, -0.14, -0.06, 0.003], [0.5, 0.005, -0.1, -0.09, 0.001]]);
  wing([[0.01, 0.025, 0.28, 0.4, 0.005], [0.14, 0.03, 0.3, 0.39, 0.004], [0.17, 0.031, 0.33, 0.37, 0.001]]);
  for (const side of [-1, 1]) {
    const fin = [[0, 0.03, 0.26], [0, 0.14, 0.33], [0, 0.145, 0.38], [0, 0.03, 0.42]];
    if (side > 0) quad(fin[0], fin[1], fin[2], fin[3], GREEN);
    else quad(fin[3], fin[2], fin[1], fin[0], GREEN);
  }
  // The hood, and the propeller as the disc it is seen as.
  const hood = [[-0.17, 0.062, 0.02], [-0.11, 0.112, 0.03], [-0.01, 0.112, 0.03], [0.1, 0.066, 0.02]];
  for (let i = 1; i < hood.length; i++)
    for (const side of [-1, 1]) {
      const [[az, ay, aw], [bz, by, bw]] = [hood[i - 1], hood[i]];
      const [a, b, c, d] = [[0, ay, az], [0, by, bz], [side * bw, 0.05, bz], [side * aw, 0.05, az]];
      if (side > 0) quad(a, b, c, d, GLASS);
      else quad(d, c, b, a, GLASS);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("paint", new THREE.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}

const TAU = Math.PI * 2;
/** Numbers that look scattered, 0 to 1, from a count. */
const scatter = (n: number) => {
  const v = Math.sin(n * 91.7 + 17.3) * 43758.5453;
  return v - Math.floor(v);
};

export const isBattle = ({ kind }: CourseHazard) => kind === "flak" || kind === "broadside" || kind === "searchlight" || kind === "splash" || kind === "fighter";

/** A set of square or other instances whose numbers are written afresh each frame. */
class Writer {
  count = 0;
  private readonly lists: THREE.InstancedBufferAttribute[];
  constructor(
    readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>,
    readonly most: number,
    names: readonly string[],
  ) {
    this.lists = names.map((name) => {
      const list = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4);
      list.setUsage(THREE.DynamicDrawUsage);
      mesh.geometry.setAttribute(name, list);
      return list;
    });
    mesh.geometry.instanceCount = 0;
    mesh.frustumCulled = false;
  }
  put(a0: number, a1: number, a2: number, a3: number, b0: number, b1: number, b2: number, b3: number): void {
    if (this.count >= this.most) return;
    this.lists[0].setXYZW(this.count, a0, a1, a2, a3);
    this.lists[1].setXYZW(this.count++, b0, b1, b2, b3);
  }
  tint(r: number, g: number, b: number, a: number): void {
    this.lists[2].setXYZW(this.count - 1, r, g, b, a);
  }
  done(): void {
    this.mesh.geometry.instanceCount = this.count;
    for (const list of this.lists) list.needsUpdate = true;
    this.count = 0;
  }
}

const instanced = (shape: THREE.BufferGeometry) => {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(shape.index);
  for (const name of Object.keys(shape.attributes)) geometry.setAttribute(name, shape.getAttribute(name));
  return geometry;
};

export function createBattle(courses: readonly Pick<Course, "hazards">[], clock: THREE.UniformNode<"float", number>) {
  const most = (test: (hazard: CourseHazard) => boolean) => Math.max(1, ...courses.map(({ hazards = [] }) => hazards.filter(test).length));
  const all = most(isBattle);
  const group = new THREE.Group();
  group.name = "course hazards: battle";

  // Streaks: each from one place to another, turned to the eye, bright along its middle.
  const streak = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, alphaTest: 0.03 });
  {
    const [begin, end, tint] = [attribute<"vec4">("begin", "vec4"), attribute<"vec4">("end", "vec4"), attribute<"vec4">("tint", "vec4")];
    const along = mix(begin.xyz, end.xyz, uv().y);
    const toEye = cameraPosition.sub(along);
    // Fire from behind goes past the camera, and would be a beam across the whole view: thinner the closer it passes, and gone before it reaches the eye. The vehicle is further off than that.
    const long = end.xyz.sub(begin.xyz);
    const closest = clamp(cameraPosition.sub(begin.xyz).dot(long).div(long.dot(long)), 0, 1);
    const passes = smoothstep(0, 12, cameraPosition.sub(begin.xyz).sub(long.mul(closest)).length());
    // Never thinner than can be seen from afar.
    const wide = begin.w.mul(passes.max(0.12)).max(toEye.length().mul(0.0013));
    streak.positionNode = along.add(normalize(cross(long, toEye)).mul(positionGeometry.x.mul(wide).mul(2)));
    const across = uv().x.sub(0.5).abs().mul(2).oneMinus();
    const body = smoothstep(0, 0.75, across).mul(smoothstep(0, 0.1, uv().y)).mul(smoothstep(0.86, 1, uv().y).oneMinus());
    streak.colorNode = tint.xyz.toVarying().mul(across.mul(across).add(0.35));
    streak.opacityNode = clamp(body.mul(tint.w.toVarying()).mul(smoothstep(4, 15, toEye.toVarying().length())), 0, 1);
  }
  const streaks = new Writer(new THREE.Mesh(instanced(new THREE.PlaneGeometry(1, 1)), streak), all * TAKES.streaks, ["begin", "end", "tint"]);
  streaks.mesh.name = "course hazards: tracer and shells";
  streaks.mesh.renderOrder = 5;

  // Glows: flashes and lamps.
  const glow = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const facing = (place: THREE.Node<"vec4">, size: THREE.Node<"float">) => {
    const toEye = normalize(cameraPosition.sub(place.xyz));
    const right = normalize(cross(vec3(0, 1, 0), toEye));
    return place.xyz.add(right.mul(positionGeometry.x).add(cross(toEye, right).mul(positionGeometry.y)).mul(size));
  };
  {
    const [place, tint] = [attribute<"vec4">("place", "vec4"), attribute<"vec4">("tint", "vec4")];
    glow.positionNode = facing(place, place.w.mul(2));
    const soft = smoothstep(0, 1, uv().sub(0.5).length().mul(2)).oneMinus();
    glow.colorNode = tint.xyz.toVarying();
    glow.opacityNode = soft.mul(soft).mul(tint.w.toVarying());
  }
  const glows = new Writer(new THREE.Mesh(instanced(new THREE.PlaneGeometry(1, 1)), glow), all * TAKES.glows, ["place", "tint"]);
  glows.mesh.name = "course hazards: flashes";
  glows.mesh.renderOrder = 6;

  // Puffs: smoke, dark or pale, lit from inside while it is hot.
  const smoke = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  {
    const [place, look] = [attribute<"vec4">("place", "vec4"), attribute<"vec4">("look", "vec4")];
    smoke.positionNode = facing(place, place.w.mul(2));
    const own = look.toVarying();
    const at = uv().sub(0.5).mul(2);
    const lumps = noise3(vec3(at.mul(1.8).add(own.w.mul(37)), own.w.mul(19).add(clock.mul(0.35)))).toVar();
    const small = noise3(vec3(at.mul(4.6).add(own.w.mul(11)), own.w.mul(7).add(clock.mul(0.5)))).toVar();
    const body = smoothstep(0, 0.5, at.length().oneMinus().add(lumps.mul(0.36)).add(small.mul(0.16)));
    const sunny = clamp(at.y.mul(0.4).sub(at.x.mul(0.35)).add(lumps.mul(0.6)).add(small.mul(0.3)).add(0.45), 0, 1);
    const base = mix(vec3(0.016, 0.014, 0.016), vec3(0.36, 0.33, 0.34), own.y);
    smoke.colorNode = base.mul(sunny.mul(1.1).add(0.4)).add(vec3(0.62, 0.27, 0.12).mul(sunny.mul(sunny)).mul(own.y.mul(0.55).add(0.16))).add(vec3(7, 2.1, 0.35).mul(own.z).mul(clamp(lumps.add(0.6), 0, 1)));
    smoke.opacityNode = clamp(body.mul(own.x), 0, 1).mul(smoothstep(4, 22, cameraPosition.sub(place.xyz).length().toVarying()));
  }
  const puffs = new Writer(new THREE.Mesh(instanced(new THREE.PlaneGeometry(1, 1)), smoke), all * TAKES.puffs, ["place", "look"]);
  puffs.mesh.name = "course hazards: smoke of the guns";
  puffs.mesh.renderOrder = 3;
  // Its depth, so that the haze is as thick over it as where it is and not as where the sea behind it is.
  const solid = smoke.clone();
  solid.colorWrite = false;
  solid.depthWrite = true;
  solid.alphaTest = 0.5;
  const depth = new THREE.Mesh(puffs.mesh.geometry, solid);
  depth.name = "course hazards: smoke of the guns, its depth";
  depth.frustumCulled = false;
  depth.renderOrder = 4;

  // Beams: a cone from each lamp, brighter where more of it is looked through.
  const beam = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  {
    const [lamp, way] = [attribute<"vec4">("lamp", "vec4"), attribute<"vec4">("way", "vec4")];
    const t = positionGeometry.y.add(0.5);
    const right = normalize(cross(vec3(0, 1, 0), way.xyz));
    const over = normalize(cross(way.xyz, right));
    const wide = mix(float(BATTLE.light.lamp), lamp.w, t).mul(WIDER.beam);
    const out = right.mul(positionGeometry.x).add(over.mul(positionGeometry.z)).toVar();
    beam.positionNode = lamp.xyz.add(way.xyz.mul(t)).add(out.mul(wide));
    const toEye = normalize(cameraPosition.sub(positionWorld));
    const middle = normalize(way.xyz).toVarying();
    const aside = normalize(toEye.sub(middle.mul(toEye.dot(middle))));
    const thick = normalize(out.toVarying()).dot(aside).abs();
    const share = t.toVarying();
    const motes = noise3(positionWorld.mul(0.045).sub(vec3(clock.mul(0.35), 0, 0))).mul(0.3).add(1);
    beam.colorNode = vec3(...BEAM);
    // From inside it there is haze all round and no more: whoever is caught in it still sees where they are going.
    const eye = cameraPosition.sub(lamp.xyz);
    const abreast = clamp(eye.dot(way.xyz).div(way.xyz.dot(way.xyz)), 0, 1);
    const inside = eye.sub(way.xyz.mul(abreast)).length().div(mix(float(BATTLE.light.lamp), lamp.w, abreast).mul(WIDER.beam));
    const close = smoothstep(0.75, 1.5, inside).mul(0.84).add(0.16).toVarying();
    beam.opacityNode = clamp(smoothstep(0, 0.45, thick).mul(mix(float(0.52), float(0.17), share.pow(0.5))).mul(motes).mul(smoothstep(0.93, 1, share).oneMinus()).mul(way.w.toVarying()).mul(close), 0, 1);
  }
  const beams = new Writer(new THREE.Mesh(instanced(new THREE.CylinderGeometry(1, 1, 1, 28, 12, true)), beam), most(({ kind }) => kind === "searchlight"), ["lamp", "way"]);
  beams.mesh.name = "course hazards: searchlights";
  beams.mesh.renderOrder = 4;

  // Water thrown up: a body as wide as it is felt and a little wider, streaming down its sides, and over its torn top thin jets that fall apart.
  const water = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, alphaTest: 0.25 });
  {
    const [foot, size] = [attribute<"vec4">("foot", "vec4"), attribute<"vec4">("size", "vec4")];
    const t = positionGeometry.y.add(0.5);
    const top = size.x.mul(size.y);
    const seed = foot.x.mul(0.31).add(foot.z.mul(0.17));
    /** How high a place on it is, as a share of the height that is felt: over 1 there are only jets. */
    const up = t.mul(JETS);
    const swell = noise3(vec3(positionGeometry.x.mul(1.9).add(seed), up.mul(top).div(9).sub(clock.mul(1.7)), positionGeometry.z.mul(1.9))).mul(0.5).add(0.5).clamp(0, 1).mul(WIDER.water);
    // It spreads at its foot, and its jets lean out from each other.
    const spread = smoothstep(0, 0.2, up).oneMinus().mul(0.7).add(smoothstep(0.55, JETS, up).mul(0.34));
    water.positionNode = foot.xyz.add(vec3(positionGeometry.x, 0, positionGeometry.z).mul(foot.w.mul(swell.add(spread).add(1)))).add(vec3(0, 1, 0).mul(up.mul(top)));
    const about = positionGeometry.toVarying();
    const high = positionWorld.y.sub(foot.y.toVarying()).toVar();
    const falls = noise3(vec3(about.x.mul(2.6).add(seed.toVarying()), high.mul(0.13).sub(clock.mul(1.5)), about.z.mul(2.6))).toVar();
    const jets = noise3(vec3(about.x.mul(4.4), high.mul(0.018).add(seed.toVarying()), about.z.mul(4.4))).toVar();
    const drops = noise3(vec3(about.x.mul(11), high.mul(0.28).sub(clock.mul(4)), about.z.mul(11))).toVar();
    const share = up.toVarying();
    // Whole up to where it is felt; over that less and less of it, and that in strands.
    const over = smoothstep(0.84, JETS, share);
    const whole = clamp(float(1).sub(over.mul(2.1)).add(jets.mul(1.15)).add(drops.mul(0.4)).add(falls.mul(0.25)), 0, 1);
    // White water, soft in itself: the last of the sun on one side of it, the evening's blue on the other.
    const lit = clamp(normalWorld.x.mul(-0.42).add(falls.mul(0.5)).add(drops.mul(0.42)).add(0.5), 0, 1);
    water.colorNode = mix(vec3(0.2, 0.22, 0.28), vec3(0.95, 0.66, 0.5), lit).mul(share.mul(0.3).add(0.75));
    water.opacityNode = mix(float(1), smoothstep(0.35, 0.75, whole), smoothstep(0.8, 0.88, share)).mul(smoothstep(0, 0.02, size.y.toVarying()));
  }
  const columns = new Writer(new THREE.Mesh(instanced(new THREE.CylinderGeometry(1, 1, 1, 32, 30, true)), water), most(({ kind }) => kind === "splash"), ["foot", "size"]);
  columns.mesh.name = "course hazards: water thrown up";
  columns.mesh.renderOrder = 2;

  const fighters = most(({ kind }) => kind === "fighter");
  const skin = new THREE.MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0.25, side: THREE.DoubleSide });
  const paint = attribute<"vec3">("paint", "vec3");
  skin.colorNode = paint;
  // The last of the sun along its upper edges, so that it is made out against dark smoke and dark water.
  skin.emissiveNode = paint.mul(0.25).add(vec3(0.5, 0.2, 0.08).mul(max(normalWorld.x.mul(-0.5).add(normalWorld.y.mul(0.35)), 0)).mul(0.5));
  const planes = new THREE.InstancedMesh(airframe(), skin, fighters);
  planes.name = "course hazards: fighters";
  planes.frustumCulled = false;
  planes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  (planes.instanceMatrix.array as Float32Array).fill(0);

  group.add(columns.mesh, puffs.mesh, depth, beams.mesh, streaks.mesh, glows.mesh, planes);
  const meshes: THREE.Mesh[] = [columns.mesh, puffs.mesh, depth, beams.mesh, streaks.mesh, glows.mesh, planes];

  const [now, then]: FighterAt[] = [0, 1].map(() => ({ x: 0, y: 0, z: 0, on: 0, shown: 0 }));
  const water0: Eruption = { stage: "quiet", high: 0, glow: 0, left: 0 };
  const way = { x: 0, y: 0, z: 0 };
  const [matrix, spot, turn, size, ahead, side, up] = [new THREE.Matrix4(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let plane = 0;

  /** A streak `from` to `to` of the way along a line that begins at a place and goes `long` metres one way. */
  const line = (x: number, y: number, z: number, dx: number, dy: number, dz: number, long: number, from: number, to: number, wide: number, tint: readonly number[], bright: number) => {
    const a = Math.max(0, from) * long;
    const b = Math.min(1, to) * long;
    if (b - a < 0.5) return;
    streaks.put(x + dx * a, y + dy * a, z + dz * a, wide, x + dx * b, y + dy * b, z + dz * b, 0);
    streaks.tint(tint[0], tint[1], tint[2], bright);
  };
  const flash = (x: number, y: number, z: number, wide: number, tint: readonly number[], bright: number) => glows.put(x, y, z, wide, tint[0], tint[1], tint[2], bright);

  function flak(hazard: CourseFlak, time: number, seed: number): void {
    const { position: p, from, radius, cycle } = hazard;
    const on = firing(cycle, time);
    const reach = burstAt(hazard, time);
    const long = Math.hypot(p[0] - from[0], p[1] - from[1], p[2] - from[2]);
    const dx = (p[0] - from[0]) / long;
    const dy = (p[1] - from[1]) / long;
    const dz = (p[2] - from[2]) / long;
    if (on < 0 && on > -cycle.warning) {
      // Tracer climbs to the spot, round after round, and a spark there grows until it bursts.
      const told = 1 + on / cycle.warning;
      for (let i = 0; i < 7; i++) {
        const head = told * 2.1 - i * 0.18;
        if (head > 0 && head < 1.05) line(from[0], from[1], from[2], dx, dy, dz, long, head - 0.07, head, 0.55, TRACER, 1);
      }
      flash(p[0], p[1], p[2], radius * (0.25 + 0.75 * told), AMBER, 0.22 + 0.5 * told * (0.7 + 0.3 * Math.sin(time * 22)));
      return;
    }
    // The smoke of the last time round hangs on until the next: pale and thin, so that the place is marked and not taken for a burst.
    const after = on < 0 ? cycle.period - cycle.standing + on : 0;
    const old = on < 0 ? 0.3 + 0.7 * Math.max(0, 1 - after / HANGS) : 0;
    if (reach <= 0 && old <= 0) return;
    const wide = on < 0 ? 1 + after * 0.12 : reach;
    const hot = on < 0 ? 0 : Math.max(0, 1 - on / 0.5);
    for (let i = 0; i < 12; i++) {
      // One in the middle and the rest spread evenly round it, so that the whole ball is smoke.
      const a = i * 2.4 + scatter(seed) * TAU;
      const b = 1 - (2 * (i - 0.5)) / 11;
      const out = radius * wide * (i === 0 ? 0 : 0.5);
      const flat = Math.sqrt(Math.max(0, 1 - b * b));
      puffs.put(p[0] + Math.cos(a) * flat * out, p[1] + b * out - after * 1.2, p[2] + Math.sin(a) * flat * out, radius * wide * 0.72, on < 0 ? old * 0.34 : 0.97, on < 0 ? 0.5 : 0.07, hot * (0.4 + scatter(i + seed)), scatter(seed + i * 7));
    }
    if (hot > 0) flash(p[0], p[1], p[2], radius * 2.6, SHELL, hot * 0.9);
  }

  function broadside({ position: p, to, radius, cycle }: CourseBroadside, time: number, seed: number): void {
    const on = firing(cycle, time);
    const long = Math.hypot(to[0] - p[0], to[1] - p[1], to[2] - p[2]);
    const dx = (to[0] - p[0]) / long;
    const dy = (to[1] - p[1]) / long;
    const dz = (to[2] - p[2]) / long;
    const level = Math.hypot(dx, dz);
    const rx = -dz / level;
    const rz = dx / level;
    if (on < 0 && on > -cycle.warning) {
      // The lamp at the muzzles blinks, faster as the time comes, and a thin row of lights runs out along the line of fire.
      const told = 1 + on / cycle.warning;
      const blink = Math.sin(TAU * (2 * told + 3.5 * told * told)) > -0.2 ? 1 : 0.15;
      flash(p[0], p[1], p[2], 7 + 9 * told, AMBER, blink);
      for (let i = 0; i < 8; i++) {
        const head = (i + told * 5) / 8 - Math.floor((i + told * 5) / 8);
        line(p[0], p[1], p[2], dx, dy, dz, long, head - 0.035, head + 0.035, 0.4, AMBER, 0.35 + 0.65 * told * blink);
      }
      return;
    }
    if (on >= 0) {
      // Shells and the fire behind them, all along the line for as long as it is not safe.
      const fade = Math.min(1, (cycle.standing - on) / 0.12);
      for (let i = 0; i < 3; i++) {
        const off = (i - 1) * radius * 0.62;
        line(p[0] + rx * off, p[1], p[2] + rz * off, dx, dy, dz, long, 0, 1, radius * 0.62, SHELL, 0.62 * fade);
        const head = (on * 2.4 + i * 0.31) % 1;
        line(p[0] + rx * off, p[1], p[2] + rz * off, dx, dy, dz, long, head - 0.13, head, radius * 0.5, SHELL, fade);
      }
      flash(p[0] + dx * 9, p[1] + dy * 9, p[2] + dz * 9, 46, SHELL, Math.max(0, 1 - on / cycle.standing));
    }
    const after = on >= 0 ? on : cycle.period - cycle.standing + on + cycle.standing;
    if (after > HANGS + cycle.standing || time < after) return;
    const old = after / (HANGS + cycle.standing);
    for (let i = 0; i < 9; i++) {
      const out = 6 + 30 * scatter(i + seed) * Math.sqrt(old + 0.12);
      const aside = (i % 3 - 1) * 9 + (scatter(i * 3 + seed) - 0.5) * 8;
      puffs.put(p[0] + dx * out + rx * aside, p[1] + dy * out + old * 9 * scatter(i), p[2] + dz * out + rz * aside, 6 + 17 * Math.sqrt(old) * (0.7 + 0.6 * scatter(i + 9)), 0.8 * (1 - old) ** 1.3, 0.72, Math.max(0, 1 - after / 0.4) * 0.8, scatter(seed + i * 5));
    }
  }

  function splash(hazard: CourseSplash, time: number, seed: number): void {
    const { position: p, radius, height, cycle } = hazard;
    eruptionAt(hazard, time, water0);
    columns.put(p[0], p[1], p[2], radius, height, water0.high, 0, 0);
    if (water0.stage === "warning") {
      // The water boils where it will go up.
      const told = 1 - water0.left / cycle.warning;
      for (let i = 0; i < 5; i++) {
        const a = scatter(seed + i) * TAU + time * 0.4;
        puffs.put(p[0] + Math.cos(a) * radius * 0.7 * told, p[1] + 0.8, p[2] + Math.sin(a) * radius * 0.7 * told, radius * (0.25 + 0.45 * told), 0.3 + 0.5 * told, 1, 0, scatter(i * 3 + seed));
      }
      flash(p[0], p[1] + 2, p[2], radius * (0.8 + told), FOAM, 0.3 * told);
      return;
    }
    const fell = water0.stage === "quiet" ? cycle.period - cycle.standing - cycle.warning - water0.left : 0;
    if (water0.stage === "quiet" && (fell > HANGS || time < fell)) return;
    const thick = water0.stage === "quiet" ? 1 - fell / HANGS : 1;
    for (let i = 0; i < 14; i++) {
      const a = scatter(seed * 5 + i) * TAU;
      const high = water0.stage === "quiet" ? 0.28 * scatter(i) : water0.high * (i < 6 ? 0.05 : scatter(i + 3) * 1.15);
      puffs.put(p[0] + Math.cos(a) * radius * (1.05 + fell * 0.3), p[1] + high * height + 2, p[2] + Math.sin(a) * radius * (1.05 + fell * 0.3), radius * (0.55 + fell * 0.3 + 0.4 * scatter(i)), 0.42 * thick, 1, 0, scatter(seed + i * 11));
    }
  }

  function searchlight(light: CourseSearchlight, time: number): void {
    const { position: p, radius, long } = light;
    beamAt(light, time, way);
    beams.put(p[0], p[1], p[2], radius, way.x * long * 1.05, way.y * long * 1.05, way.z * long * 1.05, 1);
    flash(p[0], p[1], p[2], 9, LAMP, 0.9);
  }

  function fighter(hazard: CourseFighter, aim: Aim, time: number, seed: number): void {
    fighterAt(hazard, aim, time, now);
    if (now.shown <= 0) return;
    const { cycle } = hazard;
    const { on } = now;
    // It lies along the way it goes, and when it has looped over backwards it rolls the right way up.
    fighterAt(hazard, aim, time + 0.05, then);
    ahead.set(then.x - now.x, then.y - now.y, then.z - now.z).normalize();
    side.set(-aim.dz, 0, aim.dx).normalize();
    up.crossVectors(side, ahead);
    const roll = on < 0 ? 1.1 * Math.max(0, -on / cycle.warning - 0.35) * (seed % 2 ? 1 : -1) : Math.PI * THREE.MathUtils.smoothstep(on - cycle.standing, 1.2, 2.1);
    matrix.makeBasis(side, up, ahead.negate());
    turn.setFromRotationMatrix(matrix).multiply(rolled.setFromAxisAngle(AXIS, roll));
    planes.setMatrixAt(plane++, matrix.compose(spot.set(now.x, now.y, now.z), turn, size.setScalar(SPAN * now.shown)));
    // The smoke it came out of, and the glint of the sun on it as it does.
    const age = on + cycle.warning;
    if (age < 2.2) {
      const first = BATTLE.fighter.far + BATTLE.fighter.speed * cycle.warning;
      for (let i = 0; i < 6; i++) {
        const a = scatter(seed + i) * TAU;
        puffs.put(aim.x - aim.dx * first + Math.cos(a) * 13, aim.y - aim.dy * first + (scatter(i) - 0.5) * 20, aim.z - aim.dz * first + Math.sin(a) * 13, 17 + age * 5, 0.9 * (1 - age / 2.2), 0.35, 0, scatter(i + seed * 3));
      }
      flash(now.x, now.y, now.z, 16, GLINT, Math.max(0, Math.sin(Math.min(1, age / 0.9) * Math.PI)) * 0.9);
    }
    if (on < -0.65 || on >= cycle.standing) return;
    // Its first rounds go wide, to either side of the line; then they go down it.
    const wide = on < 0;
    const long = BATTLE.fighter.far - BATTLE.fighter.speed * on + BATTLE.fighter.past;
    for (let i = 0; i < 10; i++) {
      const head = (time * 1.9 + i * 0.1 + 0.03 * scatter(i)) % 1;
      const gun = i % 2 ? 1 : -1;
      const off = wide ? gun * (15 + 7 * scatter(i + seed)) : gun * (0.6 + 0.5 * scatter(i)) * FIRE;
      const lift = wide ? 6 * (scatter(i * 3) - 0.3) : (scatter(i * 5 + seed) - 0.5) * 2 * FIRE * 0.9;
      // `side` and `up` were turned with it: here they are across its line and over it.
      line(now.x + side.x * off * 0.25, now.y + up.y * lift * 0.25, now.z + side.z * off * 0.25, aim.dx + (side.x * off * 0.75) / long, aim.dy + (up.y * lift * 0.75) / long, aim.dz + (side.z * off * 0.75) / long, long, head - 0.09, head, wide ? 0.3 : 0.42, HOSTILE, wide ? 0.6 : 1);
    }
    flash(now.x, now.y, now.z, 7, HOSTILE, 0.5 + 0.5 * Math.sin(time * 70));
  }
  const written = [streaks, glows, puffs, beams, columns] as const;
  const rolled = new THREE.Quaternion();
  const AXIS = new THREE.Vector3(0, 0, 1);

  return {
    group,
    meshes,
    /** Draws what of a battle there is among these hazards at `time` on the run's clock. */
    update(hazards: readonly CourseHazard[], aims: readonly (Aim | null)[], time: number): void {
      plane = 0;
      for (let i = 0; i < hazards.length; i++) {
        const hazard = hazards[i];
        const aim = aims[i];
        if (hazard.kind === "flak") flak(hazard, time, i);
        else if (hazard.kind === "broadside") broadside(hazard, time, i);
        else if (hazard.kind === "splash") splash(hazard, time, i);
        else if (hazard.kind === "searchlight") searchlight(hazard, time);
        else if (hazard.kind === "fighter" && aim) fighter(hazard, aim, time, i);
      }
      for (const part of written) part.done();
      planes.count = plane;
      planes.instanceMatrix.needsUpdate = true;
    },
    dispose(): void {
      planes.dispose();
    },
  };
}
