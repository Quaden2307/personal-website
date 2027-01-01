import * as THREE from "three/webgpu";
import { attribute, cameraPosition, clamp, cross, dot, fract, max, normalize, positionGeometry, positionWorld, smoothstep, uniform, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import type { CollisionField } from "../../core/types";
import { atmosphere, palette } from "./look";
import { DECK, sunnyAt, type Weather } from "./weather";

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** Sheets of rain hanging from the cloud: where each stands (x, z) and how wide it is (m). */
const SHEETS = [[-1900, -900, 900], [-2300, 300, 1100], [-1750, 1700, 800], [-900, -2300, 900], [-3100, -2000, 1700], [-3300, 1700, 1800], [-1100, 2500, 900], [-4300, 0, 2400], [-620, -900, 420], [-1250, 720, 460]] as const;
/** The box round the camera that the drops fill (m), how fast they fall and are blown (m/s), and how long a streak is drawn (s). */
const BOX = 70;
const FALL = [13, -27, 3] as const;
const LONG = 0.055;

/** `shape`, drawn `count` times. */
function many(shape: THREE.BufferGeometry, name: string, size: number, numbers: Float32Array): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(shape.index);
  geometry.setAttribute("position", shape.getAttribute("position"));
  geometry.setAttribute(name, new THREE.InstancedBufferAttribute(numbers, size));
  geometry.instanceCount = numbers.length / size;
  return geometry;
}

/** The rain: sheets of it seen from afar, and `drops` streaks of it round a camera that is under the storm. Only seen: it weighs on nothing. Two draws. */
export function createRain(weather: Weather, volume: THREE.Data3DTexture, drops: number, random: () => number, solid: CollisionField) {
  const group = new THREE.Group();
  group.name = "rain";
  const quad = new THREE.PlaneGeometry(1, 1);

  const sheet = attribute<"vec3">("sheet", "vec3");
  const veil = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  veil.name = "rain: sheets";
  const away = sheet.xy.sub(cameraPosition.xz);
  const flat = away.div(max(away.length(), 1));
  const side = positionGeometry.x.mul(sheet.z);
  // It hangs from the cloud, trailing into the wind, which blows out of the west.
  const y = positionGeometry.y.add(0.5).mul(DECK + 20);
  veil.positionNode = vec3(sheet.x.sub(flat.y.mul(side)).sub(y.mul(0.16)), y, sheet.y.add(flat.x.mul(side)));
  {
    const across = positionGeometry.x.toVarying();
    const up = positionGeometry.y.add(0.5).toVarying();
    const own = sheet.toVarying();
    const far = away.length().toVarying();
    const along = across.mul(own.z);
    const broad = volumeNoise(volume, vec3(along.mul(0.006).add(own.x), up.mul(0.5).add(weather.clock.mul(0.05)), own.y.mul(0.01))).toVar();
    const streaks = volumeNoise(volume, vec3(along.mul(0.07).add(up.mul(7)), up.mul(0.9).add(weather.clock.mul(0.55)), own.y)).toVar();
    const body = smoothstep(0, 0.34, across.abs().oneMinus().sub(0.5)).mul(smoothstep(0, 0.15, up)).mul(smoothstep(0, 0.4, up.oneMinus())).mul(smoothstep(-0.6, 0.6, broad.x.add(streaks.x.mul(0.22))));
    veil.opacityNode = body.mul(0.6).mul(smoothstep(160, 620, far));
    const sunward = clamp(dot(normalize(positionWorld.sub(cameraPosition)), vec3(0.98, 0.14, 0.12)), 0, 1).pow(3);
    veil.colorNode = rgb(palette.rain).mul(streaks.y.mul(0.07).add(up.mul(-0.35)).add(1.15)).add(rgb(atmosphere.sun.color).mul(sunward).mul(0.28)).add(vec3(0.3, 0.34, 0.46).mul(weather.flash).mul(0.3));
  }
  const sheets = new THREE.Mesh(many(quad, "sheet", 3, Float32Array.from(SHEETS.flat())), veil);

  const drop = attribute<"vec3">("drop", "vec3");
  /** How much it rains where the camera is, 0 to 1. */
  const wet = uniform(0);
  const fall = vec3(...FALL);
  const inside = fract(drop.mul(BOX).add(fall.mul(weather.clock)).sub(cameraPosition).div(BOX)).sub(0.5).mul(BOX).toVar();
  const toEye = normalize(inside.negate());
  const wide = normalize(cross(fall, toEye));
  const streak = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  streak.name = "rain: drops";
  const distance = inside.length();
  streak.positionNode = cameraPosition.add(inside).add(wide.mul(positionGeometry.x.mul(distance.mul(0.0011).add(0.012)))).add(fall.mul(positionGeometry.y.mul(LONG)));
  streak.colorNode = rgb(palette.thin).mul(1.5);
  streak.opacityNode = smoothstep(4, 12, distance).mul(smoothstep(BOX * 0.3, BOX * 0.5, distance).oneMinus()).toVarying().mul(wet).mul(0.34);
  const near = new THREE.Mesh(many(quad, "drop", 3, Float32Array.from({ length: drops * 3 }, random)), streak);

  for (const mesh of [sheets, near]) {
    mesh.name = (mesh.material as THREE.Material).name;
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    group.add(mesh);
  }
  return {
    group,
    update(camera: THREE.Camera) {
      const { x, y, z } = camera.position;
      // None under a roof of rock: in the cave, or under an arch.
      let open = 1;
      for (let up = 8; up <= 64; up += 8) open = Math.min(open, Math.max(0, solid.distance(x, y + up, z) / 6));
      wet.value = open * Math.max(0, 1 - sunnyAt(x, z) * 1.9) ** 1.5;
      near.visible = wet.value > 0.01;
    },
    dispose() {
      group.removeFromParent();
      quad.dispose();
      for (const mesh of [sheets, near]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    },
  };
}
