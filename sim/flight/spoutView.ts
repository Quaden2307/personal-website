/**
 * Waterspouts as they are drawn (course.ts says where each stands, by the run's clock): a column of cloud and spray
 * turning on itself from the sea to the cloud. Its side is laid out from `spoutAt`, a ring at a time, which is what it
 * is felt by, so it is drawn as wide and as far aslant as it is felt at every height. Round its foot the water is torn
 * white; that is flat on the sea and only to be seen. Two draws.
 */
import * as THREE from "three/webgpu";
import { cameraPosition, cos, instanceIndex, int, mix, normalize, positionGeometry, positionWorld, sin, smoothstep, uniformArray, varying, vec2, vec3 } from "three/tsl";
import { noise3 } from "../atmosphere/noise";
import type { CourseWaterspout } from "../core/types";
import { spoutAt, type SpoutAt } from "./course";

/** At which shares of its height the column has a ring, and how many sides it has. */
export const RINGS: readonly number[] = [0, 0.004, 0.008, 0.012, 0.016, 0.02, 0.05, 0.08, 0.115, 0.15, 0.185, 0.22, 0.255, 0.29, 0.325, 0.36, 0.4, 0.45, 0.5, 0.56, 0.62, 0.68, 0.74, 0.8, 0.86, 0.93, 1];
/** Up to this ring it is drawn whole, and all of what can be flown is below that; from there it thins into the cloud. */
export const WHOLE = 21;
const SIDES = 40;
/** How square to the eye its side must be to be seen, from nothing to all of it: so little that it is seen to within two hundredths of its edge. */
const RIM = [0.02, 0.2] as const;
/** How far out from the column the water round its foot is torn, in the column's radii, and how high over the sea that is drawn (m), to lie on the swell. */
const TORN = { wide: 3.4, over: 1.7 } as const;

/** Lays a column's rings out as it stands at `time` on the course's clock: where the middle of each is, how wide it is, and how high it is. */
export function layRings(spout: CourseWaterspout, time: number, out: readonly THREE.Vector4[], first: number): void {
  for (let i = 0; i < RINGS.length; i++) {
    const y = RINGS[i] * spout.height;
    const { x, z, radius } = spoutAt(spout, y, time, ring);
    out[first + i].set(x, spout.position[1] + y, z, radius);
  }
}
const ring: SpoutAt = { x: 0, z: 0, radius: 0 };

export function createSpouts(most: number, clock: THREE.UniformNode<"float", number>) {
  const places = Array.from({ length: most * RINGS.length }, () => new THREE.Vector4());
  const rings = uniformArray(places, "vec4");

  const tube = new THREE.InstancedBufferGeometry();
  const points: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < RINGS.length; i++)
    for (let k = 0; k < SIDES; k++) {
      points.push((k / SIDES) * 2 * Math.PI, i, 0);
      if (i + 1 === RINGS.length) continue;
      const [a, b] = [i * SIDES + k, i * SIDES + ((k + 1) % SIDES)];
      index.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
    }
  tube.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  tube.setIndex(index);
  // It is all but solid, and is told apart in depth as a solid is: the haze over the picture goes by that.
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true });
  {
    const angle = positionGeometry.x;
    const at = rings.element(int(instanceIndex).mul(RINGS.length).add(int(positionGeometry.y))) as unknown as THREE.Node<"vec4">;
    const out = vec3(cos(angle), 0, sin(angle));
    // A flat-sided ring lies inside the round one it stands for: out by as much, so that no side is drawn within the other.
    material.positionNode = at.xyz.add(out.mul(at.w.div(Math.cos(Math.PI / SIDES))));
    const around = varying(out);
    const high = varying(at.y);
    const wide = varying(at.w);
    const toEye = cameraPosition.sub(positionWorld);
    const facing = around.dot(normalize(vec3(toEye.x, 0, toEye.z)));
    // Its skin winds up and round: streaks of spray, drawn out along the turn.
    const turn = clock.mul(-2.6).add(high.mul(0.034));
    const spun = vec2(around.x.mul(cos(turn)).sub(around.z.mul(sin(turn))), around.x.mul(sin(turn)).add(around.z.mul(cos(turn))));
    const streaks = noise3(vec3(spun.x.mul(3.4), high.mul(0.022).sub(clock.mul(0.9)), spun.y.mul(3.4)));
    const shreds = noise3(vec3(spun.x.mul(8), high.mul(0.09).sub(clock.mul(2.2)), spun.y.mul(8)));
    const spray = smoothstep(6, 75, high).oneMinus();
    // Soft, as cloud is, and as dark as the cloud by the time it is up there.
    const body = mix(vec3(0.17, 0.2, 0.23), vec3(0.4, 0.45, 0.48), smoothstep(-0.9, 0.9, streaks.add(shreds.mul(0.45)))).mul(smoothstep(140, 620, high).mul(0.62).oneMinus());
    // Low sun from the east on one side, and pale at its edge, where it is seen through most.
    const lit = smoothstep(-0.2, 1, around.x).mul(0.5).add(0.72);
    material.colorNode = mix(body.mul(lit), vec3(0.78, 0.84, 0.87), spray.mul(shreds.mul(0.3).add(0.6))).add(smoothstep(0.1, 0.75, facing).oneMinus().mul(0.05));
    const gone = smoothstep(WHOLE, RINGS.length - 1, varying(positionGeometry.y));
    material.opacityNode = smoothstep(RIM[0], RIM[1], facing).mul(streaks.mul(0.04).add(0.96)).mul(gone.oneMinus()).mul(wide.sign());
  }
  const columns = new THREE.Mesh(tube, material);
  columns.name = "course hazards: waterspouts";
  columns.renderOrder = 2;

  const disc = new THREE.InstancedBufferGeometry();
  const flat = new THREE.RingGeometry(0.9, TORN.wide, SIDES, 3).rotateX(-Math.PI / 2);
  disc.setIndex(flat.index);
  disc.setAttribute("position", flat.getAttribute("position"));
  const torn = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  {
    const at = rings.element(int(instanceIndex).mul(RINGS.length)) as unknown as THREE.Node<"vec4">;
    torn.positionNode = at.xyz.add(vec3(positionGeometry.x.mul(at.w), TORN.over, positionGeometry.z.mul(at.w)));
    const out = varying(positionGeometry.xz);
    const far = out.length();
    const turn = clock.mul(-1.3).sub(far.mul(1.1));
    const spun = vec2(out.x.mul(cos(turn)).sub(out.y.mul(sin(turn))), out.x.mul(sin(turn)).add(out.y.mul(cos(turn))));
    const froth = noise3(vec3(spun.x.mul(2.6), clock.mul(0.7), spun.y.mul(2.6)));
    torn.colorNode = vec3(0.74, 0.8, 0.83);
    torn.opacityNode = smoothstep(-0.45, 0.4, froth.add(smoothstep(1, 2.4, far).oneMinus().mul(0.5))).mul(smoothstep(1.1, TORN.wide, far).oneMinus()).mul(0.8);
  }
  const feet = new THREE.Mesh(disc, torn);
  feet.name = "course hazards: torn water";
  feet.renderOrder = 1;
  // Until a course says how many: without a count three.js draws without end.
  tube.instanceCount = disc.instanceCount = most;

  return {
    meshes: [columns, feet],
    set: (i: number, spout: CourseWaterspout, time: number) => layRings(spout, time, places, i * RINGS.length),
    show(count: number) {
      tube.instanceCount = disc.instanceCount = count;
    },
  };
}
