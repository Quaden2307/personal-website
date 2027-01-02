import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cross, dot, exp, float, max, mix, normalize, positionGeometry, positionWorld, pow, smoothstep, step, uniform, uv, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import { SEA_EDGE } from "../ocean/sea";
import type { Vent } from "../volcano/smoke";
import { FIRES, atmosphere, palette } from "./look";
import { FLAGSHIP, LINE } from "./ships";

/** Sheets of flame to a fire. */
const SHEETS = 5;

/** The fires: sheets of flame that stand upright, turn to the eye and lick upward. One draw, and only seen: they stop nothing. */
export function createFires(volume: THREE.Data3DTexture, random: () => number) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  for (const name of ["position", "uv"]) geometry.setAttribute(name, quad.getAttribute(name));
  const spots: number[] = [];
  const sizes: number[] = [];
  for (const { at, wide, high } of FIRES)
    for (let i = 0; i < SHEETS; i++) {
      const [a, out] = [random() * Math.PI * 2, Math.sqrt(random()) * wide * 0.42];
      spots.push(at[0] + Math.cos(a) * out, at[1] - 1, at[2] + Math.sin(a) * out, random() * 40);
      sizes.push(wide * (0.5 + 0.4 * random()), high * (0.55 + 0.6 * random()));
    }
  geometry.setAttribute("spot", new THREE.InstancedBufferAttribute(Float32Array.from(spots), 4));
  geometry.setAttribute("size", new THREE.InstancedBufferAttribute(Float32Array.from(sizes), 2));
  geometry.instanceCount = FIRES.length * SHEETS;
  const clock = uniform(0);
  const spot = attribute<"vec4">("spot", "vec4");
  const size = attribute<"vec2">("size", "vec2");
  const toEye = cameraPosition.sub(spot.xyz);
  const right = normalize(cross(vec3(0, 1, 0), toEye));
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  material.name = "fires";
  material.positionNode = spot.xyz.add(right.mul(positionGeometry.x.mul(size.x))).add(vec3(0, 1, 0).mul(positionGeometry.y.add(0.5).mul(size.y)));
  {
    const own = spot.w.toVarying();
    const tall = size.y.div(size.x).toVarying();
    const at = uv();
    const rise = clock.mul(0.95);
    const q = vec3(at.x.mul(1.5).add(own), at.y.mul(tall).mul(1.1).sub(rise), own.mul(3.1).add(clock.mul(0.22)));
    const lick = volumeNoise(volume, q).toVar();
    const small = volumeNoise(volume, q.mul(vec3(2.7, 2.1, 1)).add(lick.x.mul(0.5))).x;
    const shape = at.x.sub(0.5).add(lick.y.mul(at.y).mul(0.55)).abs().mul(2).oneMinus().mul(1.15).sub(at.y.mul(1.05)).add(lick.x.mul(0.85)).add(small.mul(0.5)).toVar();
    const heat = smoothstep(0.02, 0.75, shape).mul(smoothstep(0, 0.07, at.y)).mul(smoothstep(0.82, 1, at.y).oneMinus()).mul(smoothstep(0.35, 0.5, at.x.sub(0.5).abs()).oneMinus()).toVar();
    material.colorNode = mix(vec3(1.3, 0.13, 0.015), mix(vec3(palette.fire[0], palette.fire[1], palette.fire[2]), vec3(5, 2.6, 0.7), smoothstep(0.7, 1.05, heat)), smoothstep(0.08, 0.6, heat)).mul(heat).mul(0.62);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "fires";
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return {
    mesh,
    update(time: number) {
      clock.value = time;
    },
    dispose() {
      mesh.removeFromParent();
      quad.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

type Vec3Node = THREE.Node<"vec3">;
const SUNWARD = [Math.sin((atmosphere.sun.azimuth * Math.PI) / 180), -Math.cos((atmosphere.sun.azimuth * Math.PI) / 180)] as const;
/** Whether a place is seen under the sea's far edge, with the sea or the land behind it: 1 or 0. From high up that edge is well under eye level. */
const under = (at: Vec3Node) => {
  const away = at.sub(cameraPosition);
  return step(away.y.div(max(away.x.abs(), away.z.abs())), cameraPosition.y.div(-SEA_EDGE));
};

/** The colour of a great deal of haze, looked at this way: warm toward the sun. */
export const hazeToward = (away: Vec3Node): Vec3Node => {
  const toward = pow(dot(normalize(vec3(away.x, 0, away.z)), vec3(SUNWARD[0], 0, SUNWARD[1])).mul(0.5).add(0.5), 3);
  return vec3(...atmosphere.haze.color).add(vec3(...atmosphere.haze.sunColor).mul(toward)).mul(1.15);
};
/**
 * Smoke is laid over the scene without a depth of its own, and the haze (atmosphere/fog.ts) takes it for as far off as what
 * is behind it: over the sky that is no haze at all, and over the sea at the horizon nothing but haze. So over the sky it is
 * given its own share of haze here, and under the horizon its thick middle is put into the depth afterwards.
 */
export const throughAir = (colour: Vec3Node, at: Vec3Node): Vec3Node => {
  const away = at.sub(cameraPosition).toVar();
  const far = away.length();
  const { bank, far: long } = atmosphere.haze;
  const depth = smoothstep(bank!.start, bank!.end, far).mul(bank!.depth).add(smoothstep(long!.start, long!.end, far).mul(long!.depth)).add(far.mul(atmosphere.haze.density * 0.7));
  // Both change slowly across a puff, and there are many puffs behind one another: worked out at its corners, not at each pixel.
  return mix(hazeToward(away).toVarying(), colour, max(exp(depth.negate()).toVarying(), under(at)));
};

export function inTheAir(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicNodeMaterial>): THREE.Mesh {
  const material = mesh.material.clone();
  material.opacityNode = (mesh.material.opacityNode as THREE.Node<"float">).mul(under(positionWorld));
  material.colorWrite = false;
  material.depthWrite = true;
  material.alphaTest = 0.4;
  const depth = new THREE.Mesh(mesh.geometry, material);
  depth.name = `${mesh.name}, its depth`;
  depth.frustumCulled = false;
  depth.renderOrder = 6;
  return depth;
}

/** Where smoke goes up: black and thick off the wreck and the oil, thin out of the funnels, and from ships that burn beyond the islands. */
export const SMOKES: readonly Vent[] = [
  ...[[-548, 62, -496, 1], [-728, 52, -368, 0.8], [-610, 50, -448, 0.5]].map(([x, y, z, k]): Vent => ({ at: [x, y, z], spread: 8, from: 17 * k + 5, to: 150 * k + 20, climb: 560 * k, life: 60, puffs: 72, drift: [560, 260], thick: 0.8, white: 0, glow: 0.7 })),
  ...[[-822, 4, -394], [-460, 4, -548]].map(([x, y, z]): Vent => ({ at: [x, y, z], spread: 18, from: 12, to: 60, climb: 190, life: 30, puffs: 34, drift: [240, 120], thick: 0.62, white: 0, glow: 0.5 })),
  ...[...LINE, FLAGSHIP].map(({ at, heading, size }): Vent => {
    const aft = 11 * size;
    return { at: [at[0] + Math.sin(heading) * aft, 43 * size, at[2] + Math.cos(heading) * aft], spread: 2, from: 5.5 * size, to: 44 * size, climb: 120 * size, life: 24, puffs: 36, drift: [230, 110], thick: 0.34, white: 0.45, glow: 0 };
  }),
  ...[[-3300, -2900, 1.2], [1500, -3800, 1], [-3900, 900, 0.9], [3500, -1500, 0.8], [300, -4600, 1.3]].map(([x, z, k]): Vent => ({ at: [x, 6, z], spread: 20, from: 70 * k, to: 420 * k, climb: 1150 * k, life: 120, puffs: 46, drift: [1500, 680], thick: 0.7, white: 0, glow: 0.25 })),
];
