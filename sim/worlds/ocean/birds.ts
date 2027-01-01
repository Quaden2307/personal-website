import * as THREE from "three/webgpu";
import { attribute, cos, normalWorld, positionGeometry, sin, uniform, vec3 } from "three/tsl";
import { atmosphere } from "./look";
import type { Weather } from "./weather";

/** Where the gulls wheel: over what, x and z, how high, how wide round (m), and how many. */
const FLOCKS = [[250, -930, 128, 90, 26], [-90, 1140, 52, 80, 24], [850, 640, 46, 85, 26], [1490, 260, 95, 90, 18], [1180, -400, 90, 85, 18], [560, -470, 80, 80, 16], [-560, 620, 60, 70, 16], [660, 30, 110, 90, 16]] as const;

/** A gull from above, its nose to -Z: a body and two wings in two parts each, 1.5 m across. `position.x` says how far out along a wing a point is. */
function gull(): THREE.BufferGeometry {
  const wing = (s: number) => [[0.07 * s, 0.03, -0.12], [0.42 * s, 0.03, -0.2], [0.42 * s, 0.03, 0.02], [0.07 * s, 0.03, 0.1], [0.78 * s, 0.03, 0.06]];
  const points: number[] = [];
  for (const s of [-1, 1]) {
    const w = wing(s);
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 3], [1, 4, 2]]) points.push(...w[a], ...w[b], ...w[c]);
  }
  for (const [a, b, c] of [[[0, 0.02, -0.36], [-0.08, 0.03, -0.05], [0.08, 0.03, -0.05]], [[0, 0.03, 0.34], [0.08, 0.03, -0.05], [-0.08, 0.03, -0.05]], [[0, 0.02, -0.36], [0, -0.07, 0], [-0.08, 0.03, -0.05]], [[0, 0.02, -0.36], [0.08, 0.03, -0.05], [0, -0.07, 0]], [[0, 0.03, 0.34], [-0.08, 0.03, -0.05], [0, -0.07, 0]], [[0, 0.03, 0.34], [0, -0.07, 0], [0.08, 0.03, -0.05]]]) points.push(...a, ...b, ...c);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Gulls wheeling over the cliffs, the wreck and the harbour: each on a ring of its own, gliding and flapping by turns. They are only seen, and stop nothing. One draw. */
export function createGulls(weather: Weather, random: () => number) {
  const ring: number[] = [];
  const own: number[] = [];
  for (const [x, z, high, wide, count] of FLOCKS)
    for (let i = 0; i < count; i++) {
      ring.push(x + (random() - 0.5) * wide, high + (random() - 0.4) * 40, z + (random() - 0.5) * wide, 14 + wide * 0.6 * random());
      own.push(random() * 2 * Math.PI, (random() < 0.5 ? -1 : 1) * (9 + 4 * random()), random());
    }
  const shape = gull();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", shape.getAttribute("position"));
  geometry.setAttribute("normal", shape.getAttribute("normal"));
  geometry.setAttribute("ring", new THREE.InstancedBufferAttribute(Float32Array.from(ring), 4));
  geometry.setAttribute("own", new THREE.InstancedBufferAttribute(Float32Array.from(own), 3));
  geometry.instanceCount = ring.length / 4;
  const clock = uniform(0);
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  material.name = "gulls";
  {
    const at = attribute<"vec4">("ring", "vec4");
    const mine = attribute<"vec3">("own", "vec3");
    const p = positionGeometry;
    // Round its ring at its own speed; `way` is the sign of it, and it leans into the turn.
    const angle = mine.x.add(clock.mul(mine.y).div(at.w)).toVar();
    const way = mine.y.sign();
    const out = vec3(cos(angle), 0, sin(angle));
    const ahead = vec3(sin(angle).negate(), 0, cos(angle)).mul(way);
    const right = vec3(ahead.z.negate(), 0, ahead.x);
    const flaps = sin(clock.mul(0.5).add(mine.z.mul(40))).mul(2).add(0.6).clamp(0, 1);
    const beat = sin(clock.mul(mine.z.mul(4).add(15)).add(mine.z.mul(50))).mul(flaps).mul(0.55).add(0.12);
    const lean = right.dot(out).mul(-0.45);
    const lift = p.y.add(p.x.abs().mul(beat)).add(p.x.mul(lean));
    material.positionNode = vec3(at.x, at.y.add(sin(clock.mul(0.3).add(mine.x)).mul(4)), at.z).add(out.mul(at.w)).add(right.mul(p.x.mul(1.5))).add(ahead.mul(p.z.mul(-1.5))).add(vec3(0, 1, 0).mul(lift.mul(1.5)));
    const tip = p.x.abs().sub(0.5).mul(5).clamp(0, 1).toVarying();
    const sun = weather.sunny(vec3(at.xyz)).toVarying();
    material.colorNode = vec3(0.62, 0.64, 0.66).mul(tip.mul(-0.85).add(1)).mul(vec3(0.4, 0.46, 0.52).add(vec3(...atmosphere.sun.color).mul(sun).mul(normalWorld.x.abs().mul(0.7).add(0.5))));
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gulls";
  mesh.frustumCulled = false;
  return {
    mesh,
    update(time: number) {
      clock.value = time;
    },
    dispose() {
      mesh.removeFromParent();
      shape.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
