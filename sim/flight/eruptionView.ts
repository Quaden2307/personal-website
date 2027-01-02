import * as THREE from "three/webgpu";
import { Fn, attribute, cameraPosition, clamp, cross, exp, float, fract, max, min, mix, normalWorldGeometry, normalize, positionGeometry, positionWorld, sin, smoothstep, uv, vec3 } from "three/tsl";
import { noise3 } from "../atmosphere/noise";
import type { Course, CourseEruption } from "../core/types";
import { COURSE, eruptionAt, type Eruption } from "./course";

type FloatNode = THREE.Node<"float">;

/** The lip of a vent: how far out and how high above its mouth, as shares of its radius. It lies on a cone of rock baked into the land (VENTS in tools/worldgen/volcano/shape.mjs), which is what is hit. */
export const MOUND = [[2.1, -1.1], [1.75, -0.42], [1.45, -0.1], [1.12, 0.08], [0.94, 0.04], [0.78, -0.04], [0, -0.05]] as const;
/**
 * A column's edge. It is drawn from the radius it is felt at to `swell` of it further out, by `sides` flat faces, and
 * fades out where those turn away from the eye: what it has turned through (the cosine) is less than `faint`, and up to
 * `torn` more or less as the streaks have it. What is less than `cut` solid is not drawn.
 */
export const EDGE = { swell: 0.14, sides: 32, faint: [0.02, 0.2], torn: 0.06, cut: 0.3 } as const;
/** The least and the most a column is drawn out from its middle, as shares of the radius it is felt at, seen from any side. */
export const drawnWidth = () => {
  // Where the fade comes to `cut`, by halves; and the streaks at their worst.
  let [low, high] = [0, 1];
  for (let i = 0; i < 30; i++) {
    const t = (low + high) / 2;
    if (t * t * (3 - 2 * t) < EDGE.cut) low = t;
    else high = t;
  }
  const turned = EDGE.faint[0] + (EDGE.faint[1] - EDGE.faint[0]) * low + EDGE.torn;
  return { least: Math.cos(Math.PI / EDGE.sides) * Math.sqrt(1 - turned * turned), most: 1 + EDGE.swell };
};
/** How fast lava goes up in a column (m/s), and how many billows of smoke and drops of lava a vent has. */
const RUSH = 62;
const BILLOWS = 46;
const DROPS = 90;
/** How long what is left of a column hangs in the air after it has fallen (s). */
const LINGER = 3.2;

/** The light lava gives off by its heat, 0 cold to 1 and over: dull red, orange, then near yellow. */
const glowing = (heat: FloatNode) => {
  const h = clamp(heat, 0, 1.25).toVar();
  return vec3(h.pow(1.6).mul(5.6), h.pow(3.1).mul(1.9), h.pow(6).mul(0.34));
};

/** `count` squares in one geometry, each with four numbers of its own from 0 to 1: the first its place among them, the others scattered. One instance of it is one vent's. */
export function squares(count: number): THREE.InstancedBufferGeometry {
  const corner: number[] = [];
  const own: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < count; i++) {
    const seeds = [(i + 0.5) / count, (i * 0.618034) % 1, (i * 0.754878 + 0.31) % 1, (i * 0.569841 + 0.73) % 1];
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      corner.push(x, y, 0);
      own.push(...seeds);
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(corner, 3));
  geometry.setAttribute("own", new THREE.Float32BufferAttribute(own, 4));
  geometry.setIndex(index);
  return geometry;
}

/** `shape` as one instance for each vent. */
export function perVent(shape: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(shape.index);
  for (const name of ["position", "normal", "uv"]) geometry.setAttribute(name, shape.getAttribute(name));
  return geometry;
}

/**
 * The eruptions of a course, drawn by its clock alone (`eruptionAt` in course.ts): a mound with a mouth that glows
 * brighter as the next one comes, a thread of smoke over it that is lit up to the height the column will stand at, and
 * the column itself, as wide and as tall as it is felt, sinking and cooling from gold to dark red for as long as it stands. Four draws, however many vents there are.
 */
export function createEruptions(courses: readonly Pick<Course, "hazards">[], clock: THREE.UniformNode<"float", number>) {
  const count = Math.max(...courses.map((course) => (course.hazards ?? []).filter(({ kind }) => kind === "eruption").length));
  const numbers = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
  /** Per vent: its mouth and its radius; and its height, how much of that stands, its glow, and how long ago it last fell (s, 0 while it stands). */
  const places = numbers(4);
  const states = numbers(4);
  const place = attribute<"vec4">("place", "vec4");
  const state = attribute<"vec4">("state", "vec4");
  const [radius, tall, high, glow, since] = [place.w, state.x, state.y, state.z, state.w];
  /** The same noise nowhere twice. */
  const apart = place.x.mul(0.37).add(place.z.mul(0.73));
  const group = new THREE.Group();
  const meshes: THREE.Mesh[] = [];
  const add = (name: string, geometry: THREE.InstancedBufferGeometry, material: THREE.Material, order: number) => {
    geometry.setAttribute("place", places);
    geometry.setAttribute("state", states);
    geometry.instanceCount = 0;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `course hazards: ${name}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    meshes.push(mesh);
    group.add(mesh);
  };

  // The mound: dark spatter piled round the mouth, cracked with light, and lit by what is in it.
  const mound = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide });
  const ragged = noise3(vec3(positionGeometry.xz.mul(3.1), apart)).mul(smoothstep(0.75, 1, positionGeometry.xz.length())).mul(0.1);
  mound.positionNode = place.xyz.add(vec3(positionGeometry.x.mul(ragged.add(1)), positionGeometry.y.add(ragged), positionGeometry.z.mul(ragged.add(1))).mul(radius));
  {
    const out = positionWorld.xz.sub(place.xz.toVarying()).length().div(radius.toVarying());
    const lit = glow.toVarying();
    const grain = noise3(positionWorld.mul(0.55)).toVar();
    const mouth = smoothstep(0.7, 0.98, out).oneMinus();
    const cracks = smoothstep(0.0, 0.1, noise3(positionWorld.mul(0.24)).abs()).oneMinus().mul(smoothstep(0.9, 2.3, out).oneMinus()).mul(lit);
    mound.colorNode = vec3(0.05, 0.042, 0.04).mul(grain.mul(0.7).add(noise3(positionWorld.mul(1.9)).mul(0.8)).add(1).max(0.15));
    mound.emissiveNode = mix(glowing(cracks.mul(lit.mul(0.5).add(0.35))).add(vec3(0.5, 0.075, 0.01).mul(lit.mul(lit)).mul(exp(out.sub(0.9).max(0).mul(-2.2)))), glowing(lit.mul(0.85).add(0.28).add(grain.mul(0.2))), mouth);
  }
  add("vents", perVent(new THREE.LatheGeometry(MOUND.map(([x, y]) => new THREE.Vector2(x, y)), 28)), mound, 0);

  // The column: lava thrown up so thick that it cannot be seen through, yellow at its foot and cooling as it goes, torn at its edge and its top.
  const column = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, alphaTest: EDGE.cut });
  const up = uv().y;
  const top = tall.mul(high);
  const swell = noise3(vec3(positionGeometry.x.mul(1.3).add(apart), up.mul(tall).sub(clock.mul(RUSH * 0.8)).div(11), positionGeometry.z.mul(1.3))).mul(0.5).add(0.5).clamp(0, 1).mul(EDGE.swell);
  column.positionNode = place.xyz.add(vec3(positionGeometry.x.mul(swell.add(1)).mul(radius), up.mul(top), positionGeometry.z.mul(swell.add(1)).mul(radius)));
  {
    const [share, size, full, stands, seed, lit] = [up.toVarying(), radius.toVarying(), tall.toVarying(), high.toVarying(), apart.toVarying(), glow.toVarying()];
    const toEye = normalize(cameraPosition.sub(positionWorld));
    const facing = normalWorldGeometry.xz.dot(toEye.xz.div(toEye.xz.length().max(0.001))).abs().toVar();
    const about = positionWorld.sub(place.xyz.toVarying()).toVar();
    // Streaks drawn out along the way it goes, and clots among them.
    const streaks = noise3(vec3(about.x.div(size).mul(2.6).add(seed), about.y.sub(clock.mul(RUSH)).div(size.mul(2.4)), about.z.div(size).mul(2.6))).toVar();
    const clots = noise3(vec3(about.x.div(size).mul(6.2), about.y.sub(clock.mul(RUSH * 0.82)).div(size.mul(0.62)), about.z.div(size).mul(6.2).add(seed))).toVar();
    const torn = streaks.mul(0.6).add(clots.mul(0.5)).toVar();
    const body = smoothstep(EDGE.faint[0], EDGE.faint[1], facing.add(clamp(torn.mul(0.2), -EDGE.torn, EDGE.torn)));
    // It cools all the while it stands, so that near by, where its top is out of sight, it still tells how long it will.
    const heat = float(0.46).add(lit.mul(0.3)).sub(share.mul(full).div(full.add(60)).mul(0.34)).add(torn.mul(0.72)).sub(facing.oneMinus().mul(0.36));
    column.colorNode = glowing(heat).add(vec3(0.03, 0.02, 0.02));
    // Torn off within the last metres of it and no lower, whatever its height: it is felt right up to there (`tear` in COURSE).
    const end = share.oneMinus().mul(full).mul(stands).sub(clamp(clots.mul(1.5).add(streaks.mul(0.6)), -0.5, 0.5).add(0.5).mul(COURSE.eruption.tear - 0.5));
    column.opacityNode = clamp(body.mul(smoothstep(0, 0.5, end)), 0, 1).mul(smoothstep(0, 0.02, stands));
  }
  const tube = new THREE.CylinderGeometry(1, 1, 1, EDGE.sides, 60, true);
  add("columns", perVent(tube), column, 4);

  // Smoke: a thread over a vent at rest, lit from under as far up as the column will stand; billows off the column; and what hangs in the air when it has fallen.
  const smoke = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  {
    const own = attribute<"vec4">("own", "vec4");
    const standing = smoothstep(0, 0.4, high);
    const left = smoothstep(0.2, LINGER, since).oneMinus().mul(smoothstep(0, 0.02, since)).max(standing).toVar();
    // Every life goes a whole number of times into nothing in particular: a billow is its own from one life to the next.
    const age = fract(clock.mul(mix(float(0.11), float(0.2), own.y)).add(own.z)).toVar();
    const rise = mix(age, own.x, left.mul(0.55));
    const turn = own.w.mul(6.2832).add(age.mul(3)).toVar();
    const aside = mix(rise.mul(0.55).add(0.1), float(0.62).add(own.y.mul(0.5)).add(since.mul(0.28)), left);
    const size = radius.mul(mix(rise.mul(0.75).add(0.3), rise.mul(0.7).add(0.62).add(since.mul(0.22)), left)).toVar();
    const middle = place.xyz.add(vec3(sin(turn).mul(aside).mul(radius).add(rise.mul(rise).mul(tall).mul(0.05)), rise.mul(tall).mul(max(high, left.oneMinus()).max(left.sub(standing).max(0))).add(since.mul(left).mul(3)), sin(turn.add(1.5708)).mul(aside).mul(radius))).toVar();
    const toEye = normalize(cameraPosition.sub(middle));
    const right = normalize(cross(vec3(0, 1, 0), toEye));
    smoke.positionNode = middle.add(right.mul(positionGeometry.x).add(cross(toEye, right).mul(positionGeometry.y)).mul(size));
    const on = fract(clock.mul(mix(float(0.11), float(0.2), own.y)).add(own.z));
    const fade = smoothstep(0, 0.15, on).mul(smoothstep(0.6, 1, on).oneMinus());
    const thick = fade.mul(mix(glow.mul(0.16).add(0.1), float(0.5), left)).mul(smoothstep(12, 60, cameraPosition.sub(middle).length())).toVarying();
    // Lit by the mouth under it, further up the nearer the time, and by the column beside it.
    const reach = rise.mul(2.6).sub(glow.mul(glow).mul(3.2)).max(0);
    const light = exp(reach.negate()).mul(glow.mul(glow)).mul(0.95).mul(since.mul(-1.6).exp().max(smoothstep(0.1, 0.5, glow))).toVarying();
    const mine = own.toVarying();
    const at = uv0();
    const lumps = noise3(vec3(at.mul(1.9).add(mine.zw.mul(17)), clock.mul(0.5).add(mine.y.mul(9)))).toVar();
    const body = smoothstep(0.02, 0.7, at.length().oneMinus().add(lumps.mul(0.42)));
    smoke.colorNode = vec3(0.05, 0.043, 0.05).mul(lumps.mul(0.6).add(1)).add(vec3(2.3, 0.42, 0.06).mul(light).mul(lumps.mul(0.7).add(0.8).max(0.1)));
    smoke.opacityNode = clamp(body.mul(thick), 0, 1);
  }
  add("smoke of the vents", squares(BILLOWS), smoke, 3);

  // Drops of lava: a few sparks over the mouth in the warning, and a shower of them from the column, each on its own way up and down.
  const drops = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  {
    const own = attribute<"vec4">("own", "vec4");
    const life = mix(float(1.1), float(2.1), own.y);
    const age = fract(clock.div(life).add(own.z)).toVar();
    const warns = smoothstep(0.35, 1, glow).mul(smoothstep(0, 0.01, high).oneMinus());
    const strength = max(warns.mul(0.16), high).toVar();
    // Up and over: the height it gets to, and how far out.
    const peak = tall.mul(strength).mul(own.x.mul(0.88).add(0.2));
    const way = own.w.mul(6.2832);
    const out = radius.mul(age.mul(own.y.mul(0.7).add(0.45)).add(0.2));
    const height = peak.mul(age.mul(age.oneMinus()).mul(4));
    const middle = place.xyz.add(vec3(sin(way).mul(out), height, sin(way.add(1.5708)).mul(out))).toVar();
    const toEye = normalize(cameraPosition.sub(middle));
    const right = normalize(cross(vec3(0, 1, 0), toEye));
    // Never smaller than can be seen from afar, and drawn out along its fall.
    const size = min(radius.mul(0.1), float(0.35).add(own.x.mul(0.55))).max(cameraPosition.sub(middle).length().mul(0.0011)).toVar();
    const long = age.sub(0.5).abs().mul(5).add(1);
    drops.positionNode = middle.add(right.mul(positionGeometry.x).mul(size)).add(vec3(0, 1, 0).mul(positionGeometry.y).mul(size).mul(long));
    const shown = smoothstep(0, 0.06, age).mul(smoothstep(0.8, 1, age).oneMinus()).mul(smoothstep(0.02, 0.1, strength)).toVarying();
    const heat = float(1.15).sub(age.mul(0.5)).toVarying();
    drops.colorNode = glowing(heat);
    drops.opacityNode = shown.mul(smoothstep(0.45, 1, uv0().length()).oneMinus());
  }
  add("drops of lava", squares(DROPS), drops, 5);

  const now: Eruption = { stage: "quiet", high: 0, glow: 0, left: 0 };
  return {
    group,
    meshes,
    /** Sets vent `i` as it is at `time` on the run's clock. */
    set(i: number, vent: CourseEruption, time: number) {
      eruptionAt(vent, time, now);
      const { period, warning, standing } = vent.cycle;
      const at = i * 4;
      const [x, y, z] = vent.position;
      places.setXYZW(i, x, y, z, vent.radius);
      const array = states.array;
      array[at] = vent.height;
      array[at + 1] = now.high;
      array[at + 2] = now.glow;
      array[at + 3] = now.stage === "standing" ? 0 : now.stage === "quiet" ? period - warning - standing - now.left : period - standing - now.left;
    },
    /** How many vents the course has. */
    show(vents: number) {
      for (const mesh of meshes) (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = vents;
      places.needsUpdate = true;
      states.needsUpdate = true;
    },
  };
}

/** Where on its square a point is, -1 to 1 either way. */
export const uv0 = Fn(() => positionGeometry.xy.toVarying());
