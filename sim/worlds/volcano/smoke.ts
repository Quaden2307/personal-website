import * as THREE from "three/webgpu";
import { attribute, cameraPosition, clamp, cross, dot, exp, float, fract, mix, normalize, positionGeometry, positionWorld, sin, smoothstep, uniform, uv, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import { LAVA_AIR, atmosphere, palette } from "./look";

/** A place smoke or steam goes up from. */
export interface Vent {
  at: readonly [number, number, number];
  /** How far about that place it starts, how wide a puff is there and at its end, how high it climbs and how long that takes, metres and seconds. */
  spread: number;
  from: number;
  to: number;
  climb: number;
  life: number;
  puffs: number;
  /** How far the wind has carried it by then, metres east and south. */
  drift: readonly [number, number];
  thick: number;
  /** 0 dark smoke to 1 white steam, and how strongly the lava lights it from under. */
  white: number;
  glow: number;
}

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

type FloatNode = THREE.Node<"float">;
type Rgb = readonly [number, number, number];

/** The plume over the crater and the steam where lava meets the sea: soft puffs that face the camera, all in one draw. `colours` are those of the smoke, the steam and the light on them, where they are another world's; with `air`, what the air between does to a colour seen at a place. */
export function createSmoke(vents: readonly Vent[], volume: THREE.Data3DTexture, random: () => number, colours: { smoke: Rgb; steam: Rgb; sun: Rgb; air?: (colour: THREE.Node<"vec3">, at: THREE.Node<"vec3">) => THREE.Node<"vec3"> } = { smoke: palette.smoke, steam: palette.steam, sun: atmosphere.sun.color }) {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.setAttribute("uv", quad.getAttribute("uv"));
  // For each puff: where it starts and how far on it is; its sizes, climb and life; its drift, thickness and whiteness; its glow, turn and sway.
  const lists: Record<string, number[]> = { start: [], grow: [], go: [], own: [] };
  for (const vent of vents)
    for (let i = 0; i < vent.puffs; i++) {
      const [a, out] = [random() * Math.PI * 2, Math.sqrt(random()) * vent.spread];
      lists.start.push(vent.at[0] + Math.cos(a) * out, vent.at[1], vent.at[2] + Math.sin(a) * out, (i + random() * 0.7) / vent.puffs);
      lists.grow.push(vent.from * (0.7 + 0.6 * random()), vent.to * (0.7 + 0.6 * random()), vent.climb * (0.8 + 0.4 * random()), vent.life);
      lists.go.push(vent.drift[0] * (0.8 + 0.4 * random()), vent.drift[1] * (0.8 + 0.4 * random()), vent.thick, vent.white);
      lists.own.push(vent.glow, random() * 6.28, (random() - 0.5) * 2, random());
    }
  for (const [name, list] of Object.entries(lists)) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(Float32Array.from(list), 4));
  geometry.instanceCount = lists.start.length / 4;

  const clock = uniform(0);
  const [start, grow, go, own] = ["start", "grow", "go", "own"].map((name) => attribute<"vec4">(name, "vec4"));
  const age = fract(clock.div(grow.w).add(start.w)).toVar();
  const size = mix(grow.x, grow.y, age.pow(0.8));
  const sway = sin(age.mul(9).add(own.y)).mul(size).mul(0.25);
  const middle = vec3(
    start.x.add(go.x.mul(age.mul(age).mul(0.6).add(age.mul(0.4)))).add(sway.mul(own.z)),
    start.y.add(grow.z.mul(age.pow(0.75))),
    start.z.add(go.y.mul(age.mul(age).mul(0.6).add(age.mul(0.4)))).add(sway.mul(own.w.sub(0.5))),
  ).toVar();
  const toEye = normalize(cameraPosition.sub(middle));
  const right = normalize(cross(vec3(0, 1, 0), toEye));
  const up = cross(toEye, right);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.name = "smoke";
  material.positionNode = middle.add(right.mul(positionGeometry.x.mul(size))).add(up.mul(positionGeometry.y.mul(size)));

  const on = age.toVarying();
  const mid = middle.toVarying();
  const big = size.toVarying();
  const near = smoothstep(15, 90, cameraPosition.sub(middle).length().sub(size.mul(0.6))).toVarying();
  const [look, tail] = [go.toVarying(), own.toVarying()];
  {
    const at = uv().sub(0.5).mul(2).toVar();
    const r = at.length();
    // Billows: two sizes of noise, still in the puff and turning over slowly as it goes.
    const q = vec3(at.x.add(tail.y), at.y.sub(on.mul(1.5)), on.mul(2.5).add(tail.w.mul(9)));
    const lumps = volumeNoise(volume, q.mul(1.5)).x.mul(0.6).add(volumeNoise(volume, q.mul(3.7)).y.mul(0.35)).toVar();
    const body = smoothstep(0, 0.75, r.oneMinus().add(lumps.mul(0.42)).sub(0.06));
    const fade = smoothstep(0, 0.08, on).mul(smoothstep(0.45, 1, on).oneMinus());
    const thick = body.mul(fade).mul(look.z).mul(near);
    // Lit from the sun's side and above, and red from the lava below while it is near it.
    const sunny = clamp(dot(normalize(vec3(at.x.mul(0.8), at.y, 0)), vec3(-0.75, 0.6, 0)).mul(0.5).add(0.5).add(lumps.mul(0.5)), 0, 1);
    const base = mix(rgb(colours.smoke), rgb(colours.steam), look.w).mul(sunny.mul(0.9).add(0.45)).add(rgb(colours.sun).mul(sunny.mul(sunny)).mul(0.1));
    const under = exp(positionWorld.y.sub(mid.y.sub(on.mul(big).mul(4))).div(big.mul(2)).negate().min(0.5)).mul(on.mul(-4.5).exp()).mul(tail.x);
    const colour = base.add(rgb(LAVA_AIR).mul(under).mul(lumps.mul(0.8).add(0.9).max(0.1)));
    material.colorNode = colours.air ? colours.air(colour, positionWorld) : colour;
    material.opacityNode = clamp(thick, 0, 1);
  }

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "smoke";
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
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

/** The box round the camera that the ash and the embers fill, metres a side. */
const BOX = 110;

/** Ash and embers adrift round the camera: specks in a box that goes with it, each coming in on one side as it leaves by the other. Only seen: nothing flown feels them. `ash` is the colour of those that do not glow; with `roof`, the height of the land over a place, there are none under it. */
export function createEmbers(count: number, random: () => number, ash: Rgb = [0.16, 0.14, 0.145], roof?: (x: FloatNode, z: FloatNode) => FloatNode) {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.setAttribute("speck", new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, random), 4));
  geometry.instanceCount = count;
  const clock = uniform(0);
  /** How near lava the camera is, 0 to 1: so many of the specks still glow. */
  const near = uniform(0);
  const speck = attribute("speck", "vec4");
  const ember = smoothstep(near.mul(0.75), near.mul(0.75).add(0.06), speck.w).oneMinus().toVar();
  // Each keeps to a way of its own, whatever is near: the first to glow near lava rise, the rest sink, and all go with the wind and eddy.
  const eddy = vec3(sin(clock.mul(0.9).add(speck.x.mul(40))), sin(clock.mul(0.7).add(speck.y.mul(50))), sin(clock.mul(0.8).add(speck.z.mul(60)))).mul(1.6);
  const moved = speck.xyz.mul(BOX).add(vec3(5, 0, 2.5).mul(clock)).add(vec3(0, mix(float(3.4), float(-1.4), smoothstep(0.4, 0.8, speck.w)), 0).mul(clock)).add(eddy);
  const inside = fract(moved.sub(cameraPosition).div(BOX)).sub(0.5).mul(BOX).toVar();
  const middle = cameraPosition.add(inside);
  const toEye = normalize(inside.negate());
  const right = normalize(cross(vec3(0, 1, 0), toEye));
  const size = mix(float(0.03), float(0.085), speck.w.mul(7.3).fract());
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.name = "embers";
  material.positionNode = middle.add(right.mul(positionGeometry.x).add(cross(toEye, right).mul(positionGeometry.y)).mul(size));
  const about = smoothstep(BOX * 0.3, BOX * 0.5, inside.length()).oneMinus().mul(smoothstep(3, 10, inside.length()));
  const seen = (roof ? about.mul(smoothstep(-3, 0, middle.y.sub(roof(middle.x, middle.z)))) : about).toVarying();
  const hot = ember.toVarying();
  const pulse = sin(clock.mul(5).add(speck.x.mul(90))).mul(0.3).add(0.8).toVarying();
  material.colorNode = mix(rgb(ash), vec3(9, 2.3, 0.35).mul(pulse), hot);
  material.opacityNode = seen.mul(mix(float(0.55), float(1), hot)).mul(smoothstep(0.6, 1, positionGeometry.xy.toVarying().length()).oneMinus());
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "embers";
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return {
    mesh,
    update(time: number, warmth: number) {
      clock.value = time;
      near.value = warmth;
    },
    dispose() {
      mesh.removeFromParent();
      quad.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
