import * as THREE from "three/webgpu";
import { abs, attribute, cameraPosition, dot, float, length, positionWorld, smoothstep, uniform, vec3 } from "three/tsl";
import { noise3 } from "../../atmosphere/noise";
import { WIND, gust } from "./gate";
import { chimneyMouth } from "./gateCart";
import { offerStudy } from "./gateMaterials";

/**
 * The smoke from the seller's cart (gateCart.ts): the charcoal in its drum burns low, and only a thin grey wisp comes
 * out from under the chimney's cap, quick while it is hot, then drifting up and down the wind and spreading thin until
 * it is gone a couple of metres up. Drawn as the censer's smoke is (gateCenser.ts), as soft puffs that face the camera,
 * placed each frame and drawn farthest first, and lit the same way: by the light from all round, and by the scenery's
 * light as smoke scatters it, most of all seen against it.
 */

/** The puffs and how they move. Speeds in metres a second, times in seconds, sizes in metres. */
const SMOKE = {
  /** How many puffs, and how long each lasts. */
  puffs: 64,
  life: 6.5,
  /** How fast it rises once cooled, and how much faster it starts, the difference dying away over `cool` seconds. */
  rise: 0.2,
  lift: 0.55,
  cool: 1.3,
  /** How fast the breeze carries it at the height of a gust. */
  breeze: 0.5,
  /** How big a puff is as it leaves the cap (half its width), and how much it grows. */
  size: 0.045,
  grow: 0.07,
  /** How thick a puff would be at no size: its share of what is behind it hidden. */
  thick: 2.2,
} as const;
/** Farther than this from the cart, metres, the wisp is too small to see and is not drawn. */
const SMOKE_SEEN = 160;
/** The share of the light falling on the smoke that it scatters: a little more of the blue, as fine smoke does; linear RGB. */
const SMOKE_COLOUR = vec3(0.7, 0.72, 0.76);
/** How strongly the smoke scatters the scenery's light forward (Henyey-Greenstein's g). */
const LIGHT_FORWARD = 0.5;
/** The shader's clock starts again after this many seconds, so that it stays exact however long the page is open. */
const CLOCK_WRAP = 600;

/** Random numbers for one puff in one round of its life, the same every time it is asked: from its number, the round and which. */
function hash(puff: number, round: number, which: number): number {
  let h = Math.imul(puff + 1, 0x9e3779b1) ^ Math.imul(round + 7, 0x85ebca77) ^ Math.imul(which + 29, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export interface CartSmokeOptions {
  /** The light the scenery is lit by, and toward it in the world; and the light from the sky and the ground. The smoke scatters both. */
  light: THREE.DirectionalLight;
  toLight: THREE.Vector3;
  ambient: THREE.HemisphereLight;
}

export interface CartSmoke {
  /** The puffs, in the gate's frame. */
  readonly mesh: THREE.Mesh;
  /** Once a frame. `time` is the sim's clock, seconds; `camera` is the camera's place in the gate's frame (y in world metres). */
  update(time: number, camera: { x: number; y: number; z: number }): void;
  dispose(): void;
}

/** Builds the wisp of smoke over the cart's chimney. */
export function createCartSmoke(options: CartSmokeOptions): CartSmoke {
  const mouth = chimneyMouth();
  const clock = uniform(0);
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(SMOKE.puffs * 4 * 3);
  const uvs = new Float32Array(SMOKE.puffs * 4 * 2);
  const data = new Float32Array(SMOKE.puffs * 4 * 3);
  const index: number[] = [];
  for (let p = 0; p < SMOKE.puffs; p++) {
    uvs.set([0, 0, 1, 0, 1, 1, 0, 1], p * 8);
    const a = p * 4;
    index.push(a, a + 1, a + 2, a, a + 2, a + 3);
  }
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute("puff", new THREE.BufferAttribute(data, 3));
  geometry.setIndex(index);
  // Round where it can drift to: up a couple of metres and a few down the wind.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(mouth.x + WIND[0] * 1.6, mouth.y + 1.2, mouth.z + WIND[1] * 1.6), 4.5);

  // The light the smoke scatters toward the eye (as the censer's smoke has it): from all round, the sky's light and the
  // ground's, as a white thing in the open takes it; and the scenery's light, by the angle between it and the eye's line.
  const ambientLight = uniform(new THREE.Vector3());
  const keyLight = uniform(new THREE.Vector3());
  const toLight = uniform(options.toLight.clone().normalize());
  const lights = () => {
    const { ambient, light } = options;
    const sky = ambient.color;
    const ground = ambient.groundColor;
    ambientLight.value.set(sky.r + ground.r, sky.g + ground.g, sky.b + ground.b).multiplyScalar(ambient.intensity / (2 * Math.PI));
    keyLight.value.set(light.color.r, light.color.g, light.color.b).multiplyScalar(light.intensity);
  };
  lights();

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.name = "gate cart smoke";
  {
    const uv = attribute<"vec2">("uv", "vec2");
    const puff = attribute<"vec3">("puff", "vec3");
    const off = length(uv.sub(0.5)).mul(2);
    const soft = float(1).sub(smoothstep(0.1, 1, off));
    // Soft patches with thin sheets and curls in them (its size is `puff.z`): just out of the cap the smoke is still one
    // even plume; it draws out into sheets as it slows and turns over, and they blur away as it spreads.
    const q = vec3(uv.mul(2.4).add(puff.y.mul(17.3)), puff.y.mul(5.1).add(clock.mul(0.05)));
    const wisps = noise3(q).mul(0.5).add(0.5);
    const strands = float(1).sub(abs(noise3(q.mul(1.9).add(vec3(1.3, -0.7, 1.7))))).pow(4);
    const young = float(1).sub(smoothstep(0.05, 0.12, puff.z));
    const sheets = float(0.7).sub(smoothstep(0.1, 0.5, puff.z).mul(0.45)).mul(young.mul(-0.8).add(1));
    const sheeted = strands.mul(sheets).add(sheets.oneMinus()).div(sheets.mul(0.25).add(sheets.oneMinus())).mul(0.44);
    const density = soft.mul(wisps.mul(0.6).add(0.4)).mul(sheeted);
    material.opacityNode = density.mul(puff.x).clamp(0, 0.9);
    const look = positionWorld.sub(cameraPosition).normalize();
    const facing = dot(look, toLight);
    const phase = float(1 - LIGHT_FORWARD ** 2).div(float(1 + LIGHT_FORWARD ** 2).sub(facing.mul(2 * LIGHT_FORWARD)).pow(1.5));
    material.colorNode = SMOKE_COLOUR.mul(ambientLight.add(keyLight.mul(phase.mul(1 / (4 * Math.PI)))));
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-cart-smoke";
  mesh.renderOrder = 3;
  offerStudy("gate life", "hidden", [material]);

  const across = [WIND[1], -WIND[0]] as const;
  const order = Array.from({ length: SMOKE.puffs }, (_, i) => i);
  const centres = new Float32Array(SMOKE.puffs * 3);
  const sizes = new Float32Array(SMOKE.puffs);
  const fades = new Float32Array(SMOKE.puffs);
  const seeds = new Float32Array(SMOKE.puffs);
  const spins = new Float32Array(SMOKE.puffs);
  const distances = new Float32Array(SMOKE.puffs);
  const toCamera = new THREE.Vector3();
  const right = new THREE.Vector3();
  const upward = new THREE.Vector3();
  const vertical = new THREE.Vector3(0, 1, 0);

  /** Where puff `p` is at `time`, how big and how thick, into the arrays above: one leaves the cap every life / puffs seconds. */
  const placePuff = (p: number, time: number) => {
    const t = time + (p / SMOKE.puffs) * SMOKE.life + hash(p, 0, 0) * 0.04;
    const round = Math.floor(t / SMOKE.life);
    const age = t - round * SMOKE.life;
    const share = age / SMOKE.life;
    const r = (k: number) => hash(p, round, k);
    const born = time - age;
    // Out from under the cap on some side of it, then up: fast while hot, then steadily, each puff at its own pace.
    const side = r(1) * Math.PI * 2;
    const out = mouth.cap * (0.6 + 0.5 * r(2)) * Math.min(1, age / 0.25);
    const rise = SMOKE.lift * SMOKE.cool * (1 - Math.exp(-age / SMOKE.cool)) + SMOKE.rise * age * (0.8 + 0.4 * r(3));
    // Down the wind, by as much of a gust as there was while it rose, the column bending as the gusts come and go.
    const blow = SMOKE.breeze * (0.25 + 0.75 * gust(mouth.x, mouth.z, time - age * 0.5)) * age;
    const meander = (0.08 * Math.sin(born * 0.43 + 0.7) + 0.05 * Math.sin(born * 1.1 + 2.3)) * Math.min(1, age / 2);
    const wander = 0.01 + 0.05 * age ** 0.9;
    const wx = wander * Math.sin(age * (0.7 + 0.5 * r(4)) + r(5) * 6.3);
    const wz = wander * Math.sin(age * (0.6 + 0.5 * r(6)) + r(7) * 6.3);
    centres[p * 3] = mouth.x + Math.cos(side) * out + WIND[0] * blow + across[0] * meander + wx;
    centres[p * 3 + 1] = mouth.y + rise;
    centres[p * 3 + 2] = mouth.z + Math.sin(side) * out + WIND[1] * blow + across[1] * meander + wz;
    const size = SMOKE.size + SMOKE.grow * age ** 0.9 * (0.85 + 0.3 * r(8));
    // Thick as it leaves the cap, thinning as it spreads, gone at the end of its life; the coals draw harder now and
    // then, and the wisp thickens for a while.
    const draw = 0.75 + 0.25 * Math.sin(born * 0.23 + 1.9) * Math.sin(born * 0.61);
    fades[p] = SMOKE.thick * draw * smooth(0, 0.08, age) * (1 - share) ** 0.8 * (0.12 / (0.12 + size)) ** 1.2;
    sizes[p] = size;
    seeds[p] = r(9) * 10;
    spins[p] = r(10) * 6.3 + (r(11) - 0.5) * 0.6 * age;
  };

  return {
    mesh,
    update(time, camera) {
      const away = Math.hypot(camera.x - mouth.x, camera.z - mouth.z);
      mesh.visible = away < SMOKE_SEEN;
      if (!mesh.visible) return;
      clock.value = time % CLOCK_WRAP;
      lights();
      for (let p = 0; p < SMOKE.puffs; p++) {
        placePuff(p, time);
        distances[p] = Math.hypot(camera.x - centres[p * 3], camera.y - centres[p * 3 + 1], camera.z - centres[p * 3 + 2]);
      }
      // Farthest first, so that each lies over those behind it.
      order.sort((a, b) => distances[b] - distances[a]);
      order.forEach((p, slot) => {
        const x = centres[p * 3];
        const y = centres[p * 3 + 1];
        const z = centres[p * 3 + 2];
        toCamera.set(camera.x - x, camera.y - y, camera.z - z).normalize();
        right.crossVectors(vertical, toCamera).normalize();
        upward.crossVectors(toCamera, right);
        const size = sizes[p];
        // A puff the camera is in or right against would cover the view in a blur: it thins away as the camera nears.
        const near = smooth(0.25, 0.25 + size * 1.6, distances[p]);
        const c = Math.cos(spins[p]);
        const s = Math.sin(spins[p]);
        for (let k = 0; k < 4; k++) {
          const sx = k === 0 || k === 3 ? -1 : 1;
          const sy = k < 2 ? -1 : 1;
          const u = sx * c - sy * s;
          const v = sx * s + sy * c;
          const at = (slot * 4 + k) * 3;
          positions[at] = x + (right.x * u + upward.x * v) * size;
          positions[at + 1] = y + (right.y * u + upward.y * v) * size;
          positions[at + 2] = z + (right.z * u + upward.z * v) * size;
          data[at] = fades[p] * near;
          data[at + 1] = seeds[p];
          data[at + 2] = size;
        }
      });
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.puff.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
