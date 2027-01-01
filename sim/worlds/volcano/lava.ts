import * as THREE from "three/webgpu";
import { Fn, attribute, clamp, dFdx, dFdy, float, fract, max, mix, positionView, positionWorld, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { volumeNoise, worley2Pair } from "../../atmosphere/noise";
import type { Scenery } from "../canyon/data";

type FloatNode = THREE.Node<"float">;
type Vec2Node = THREE.Node<"vec2">;
type Vec3Node = THREE.Node<"vec3">;

/** How fast the river runs, and how long before the crust on the lake has drifted once round its course, metres a second and seconds. */
const RUN = 5.5;
const TURN = 26;

/** The light lava gives off by its heat, 0 cold crust to 1 and over: dull red, orange, then near yellow. */
export const glowing = (heat: FloatNode): Vec3Node => {
  const h = clamp(heat, 0, 1.25).toVar();
  return vec3(h.pow(1.6).mul(5.2), h.pow(3.2).mul(1.75), h.pow(6).mul(0.3));
};

/**
 * Lava as it lies: dark plates of crust, each with its own grain, that drift apart over what glows under them. `at` is
 * the place on it in metres, moving with the flow; `hot` from 0 to 1 how little crust there is.
 */
export const crusted = (volume: THREE.Data3DTexture, at: Vec2Node, size: number, hot: FloatNode, pixel: FloatNode): FloatNode => {
  const warp = volumeNoise(volume, vec3(at.x.div(size * 1.7), at.y.div(size * 1.7), 3.1)).toVar();
  const cells = worley2Pair(at.div(size).add(warp.xy.mul(0.9))).toVar();
  const gap = cells.y.sqrt().sub(cells.x.sqrt());
  // No finer than a pixel can show.
  const soft = pixel.div(size).mul(0.9);
  // A seam glows brightest down its middle and dims into the crust either side; where it is hot the crust stands apart.
  const wide = hot.mul(hot).mul(0.3).add(0.035).add(soft.mul(0.5));
  const crack = gap.div(wide).negate().exp().mul(hot.mul(0.65).add(0.5)).mul(smoothstep(-0.55, 0.1, warp.z.add(hot.mul(0.5))));
  const small = worley2Pair(at.div(size * 0.27).add(warp.yx)).toVar();
  const fine = smoothstep(0.0, 0.16, small.y.sqrt().sub(small.x.sqrt())).oneMinus().mul(smoothstep(size * 0.05, size * 0.3, pixel).oneMinus());
  // Under the thin middle of a plate it still glows a little.
  return crack.add(fine.mul(0.22).mul(hot)).add(hot.mul(hot).mul(0.34)).add(warp.w.mul(0.1).mul(hot)).add(0.03);
};

/** The lava: the lake in the crater, the river to the sea and the stream in the tube, in one mesh that gives its own light. */
export function createLava(lava: NonNullable<Scenery["lava"]>, volume: THREE.Data3DTexture) {
  const points: number[] = [];
  /** For each point: across and along its stream, metres; how far out it lies, 0 in the middle to 1 at the bank; and how steeply it falls, or -1 on the lake. */
  const place: number[] = [];
  const index: number[] = [];
  const { lake, lines } = lava;
  const [around, rings] = [64, 8];
  for (let r = 0; r <= rings; r++)
    for (let i = 0; i <= around; i++) {
      const a = (i / around) * Math.PI * 2;
      const out = (r / rings) * lake.reach;
      points.push(lake.x + Math.cos(a) * out, lake.y, lake.z + Math.sin(a) * out);
      place.push(Math.cos(a) * out, Math.sin(a) * out, r / rings, -1);
      if (r < rings && i < around) {
        const n = r * (around + 1) + i;
        index.push(n, n + 1, n + around + 1, n + 1, n + around + 2, n + around + 1);
      }
    }
  for (const { half, points: line } of lines) {
    let way = 0;
    line.forEach(([x, z, y], i) => {
      const before = line[Math.max(0, i - 1)];
      const after = line[Math.min(line.length - 1, i + 1)];
      const [dx, dz] = [after[0] - before[0], after[1] - before[1]];
      const length = Math.hypot(dx, dz);
      if (i > 0) way += Math.hypot(x - before[0], z - before[1]);
      const first = points.length / 3;
      for (const side of [-1, -0.5, 0, 0.5, 1]) {
        points.push(x - (dz / length) * half * side, y, z + (dx / length) * half * side);
        place.push(half * side, way, Math.abs(side), Math.max(0, (before[2] - after[2]) / length));
      }
      if (i > 0) for (let s = 0; s < 4; s++) index.push(first + s - 5, first + s - 4, first + s, first + s - 4, first + s + 1, first + s);
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("place", new THREE.Float32BufferAttribute(place, 4));
  geometry.setIndex(index);

  const clock = uniform(0);
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  material.name = "lava";
  material.colorNode = Fn(() => {
    const at = attribute("place", "vec4");
    const pixel = max(dFdx(positionView).length(), dFdy(positionView).length()).toVar();
    const onLake = at.w.lessThan(0).toVar();
    const slow = volumeNoise(volume, vec3(positionWorld.x.mul(0.013), clock.mul(0.03), positionWorld.z.mul(0.013))).toVar();
    // The river slides down whole. The lake's crust wanders out from where it wells up: two drifts a half turn apart,
    // each faded out as it starts again, so that it never jumps.
    const river = vec2(at.x, at.y.sub(clock.mul(RUN)));
    const beat = fract(clock.div(TURN)).toVar();
    const other = fract(beat.add(0.5)).toVar();
    const drift = vec2(slow.x, slow.y).mul(0.6).add(at.xy.div(170)).mul(TURN * 1.5).toVar();
    const heat = float(0).toVar();
    const fallen = smoothstep(0.16, 0.45, at.w);
    const hot = onLake.select(slow.z.mul(1.1).add(slow.x.mul(0.5)).add(0.4), fallen.mul(0.45).add(0.62).add(slow.z.mul(0.5)).sub(at.z.mul(at.z).mul(0.35))).clamp(0, 1).toVar();
    const one = crusted(volume, onLake.select(at.xy.sub(drift.mul(beat)), river) as Vec2Node, 13, hot, pixel);
    const two = crusted(volume, onLake.select(at.xy.sub(drift.mul(other)).add(37), river) as Vec2Node, 13, hot, pixel);
    heat.assign(onLake.select(mix(one, two, beat.sub(0.5).abs().mul(2)), one));
    // Here and there the lake boils up through its crust.
    heat.addAssign(onLake.select(smoothstep(0.42, 0.72, slow.w), float(0)).mul(0.6));
    // Against the banks it has set.
    heat.mulAssign(onLake.select(float(1), smoothstep(0.62, 0.98, at.z).oneMinus().mul(0.85).add(0.15)));
    const crust = vec3(0.02, 0.016, 0.018).mul(slow.w.mul(0.5).add(1));
    return crust.add(glowing(heat.mul(slow.x.mul(0.12).add(0.9))));
  })();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "lava";
  mesh.frustumCulled = false;
  return {
    mesh,
    update(time: number) {
      clock.value = time;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
