import * as THREE from "three/webgpu";
import { Fn, cameraPosition, exp, float, max, mix, normalWorldGeometry, normalize, sin, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import type { Sky } from "../../atmosphere/sky";
import { atmosphere, palette } from "./look";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** How high the cloud's underside hangs (m). */
export const DECK = 640;
/** The storm's front: where it stands on the map at its middle (x), how it bends from north to south, and how far it takes from full sun to none (m). */
const FRONT = { x: 60, bend: 170, wide: 520 } as const;
/** What is left of the sun under the cloud: it is low enough to shine in a little. */
const UNDER = 0.1;

/** How much of the sun gets through to a place, UNDER to 1. The shader's is `sunny`. */
export const sunnyAt = (x: number, z: number): number => {
  const t = Math.min(1, Math.max(0, (x - FRONT.x - FRONT.bend * Math.sin(z / 760 + 0.7) + FRONT.wide * 0.6) / FRONT.wide));
  return UNDER + (1 - UNDER) * t * t * (3 - 2 * t);
};

/** Lightning: now and then, far off in the cloud, and only its light. By the clock alone: every so many seconds (s) there may be one, somewhere. */
const BOLT = { every: 9, likely: 0.7, fades: 5.5 } as const;
const scatter = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};
/** How bright the last of it still is at a moment, 0 to 1: a flicker or two and gone. Never three in a second. */
export function lightning(time: number): number {
  const turn = Math.floor(time / BOLT.every);
  if (scatter(turn) > BOLT.likely) return 0;
  const since = time - turn * BOLT.every - 1 - scatter(turn + 0.5) * (BOLT.every - 3);
  if (since < 0) return 0;
  const again = since - 0.42;
  return Math.exp(-since * BOLT.fades * 1.6) * 0.6 + (again > 0 ? Math.exp(-again * BOLT.fades) : 0);
}

/** The sky over the sea: clear and low-lit in the east, and the storm's cloud over the west as a sheet at its own height, so that flying under it brings it overhead. */
export function createWeather(sky: Sky, volume: THREE.Data3DTexture) {
  const clock = uniform(0);
  /** How bright the lightning is now, and where in the cloud it is. */
  const flash = uniform(0);
  const struck = uniform(new THREE.Vector2(-3000, 0));

  const sunny = (p: Vec3Node): FloatNode =>
    smoothstep(0, 1, p.x.sub(FRONT.x).sub(sin(p.z.div(760).add(0.7)).mul(FRONT.bend)).add(FRONT.wide * 0.6).div(FRONT.wide)).mul(1 - UNDER).add(UNDER);

  /**
   * What is seen from a place along a way up out of it: the clear sky, and the cloud over that. `fine` has its small
   * shreds as well; without them it does for what the water mirrors.
   */
  const seen = (from: Vec3Node, d: Vec3Node, clear: Vec3Node, fine: boolean): Vec3Node => {
    // The sheet bends down toward its far edge, as the sky does: else its lumps would draw out into lines there.
    const reach = float(DECK).sub(from.y).max(60).div(d.y.max(0).add(0.045)).toVar();
    const at = from.xz.add(d.xz.mul(reach)).toVar();
    const broad = volumeNoise(volume, vec3(at.x.sub(clock.mul(9)).mul(0.00052), clock.mul(0.004), at.y.mul(0.00066))).toVar();
    /** How far the cloud hangs down at a place: in round lumps. */
    const hangs = (x: FloatNode, z: FloatNode): FloatNode => volumeNoise(volume, vec3(x.sub(clock.mul(12)).mul(0.0017).add(broad.x.mul(0.6)), clock.mul(0.008).add(4.1), z.mul(0.0021).add(broad.y.mul(0.6)))).x.abs().mul(-2.2).add(0.9);
    const lumps = hangs(at.x, at.y).toVar();
    const shreds = fine ? volumeNoise(volume, vec3(at.x.sub(clock.mul(14)).mul(0.0068).add(lumps), clock.mul(0.012).add(8.3), at.y.mul(0.0078))).toVar() : broad;
    const wisps = fine ? volumeNoise(volume, vec3(at.x.sub(clock.mul(15)).mul(0.021).add(shreds.x), clock.mul(0.02).add(2.3), at.y.mul(0.024).add(shreds.y))).x : float(0);
    const ragged = shreds.x.mul(0.5).add(wisps.mul(0.28)).toVar();
    // Shut in the west, torn at the front, and a few rags of it ahead of that.
    const west = float(FRONT.x + 420).sub(at.x).div(1500).toVar();
    const cover = smoothstep(-0.1, 0.34, west.add(broad.x.mul(0.5)).add(lumps.mul(0.22)).add(ragged.mul(0.32))).toVar();
    const thick = smoothstep(0.05, 1.3, west.add(broad.y.mul(0.5)).add(lumps.mul(0.25))).toVar();
    // The sun is low enough to light it from under: what hangs down is lit on the side toward the east, its torn edge all through.
    const sunward = sky.sunward(d).toVar();
    const leans = (fine ? lumps.sub(hangs(at.x.add(150), at.y)) : lumps.mul(0.3)).add(ragged.mul(0.4)).toVar();
    const belly = lumps.mul(0.5).add(ragged.mul(0.6)).add(0.45).clamp(0, 1).toVar();
    const slate = mix(rgb(palette.thin), rgb(palette.cloud), thick.mul(0.8).add(belly.mul(0.28)).clamp(0, 1)).mul(leans.mul(0.3).add(1));
    const gold = rgb(atmosphere.sun.color).mul(smoothstep(-0.1, 0.9, leans)).mul(smoothstep(0, 1.3, west).oneMinus().mul(0.8).add(0.05)).mul(sunward.mul(0.9).add(0.45));
    const edge = rgb(atmosphere.sun.color).mul(cover.mul(cover.oneMinus()).mul(4)).mul(sunward.mul(1.1).add(0.16)).mul(0.6);
    const near = exp(at.sub(struck).length().div(-900));
    const cloud = slate.add(gold).add(edge).add(vec3(0.75, 0.85, 1.15).mul(flash).mul(near.mul(belly.mul(1.5).add(0.5)).mul(1.5).add(0.05))).toVar();
    // Far off it goes into the rain that falls from it, or in the east into the haze at the sky's foot.
    const stormward = smoothstep(-0.35, 0.75, d.x.negate()).toVar();
    const rain = rgb(palette.rain).mul(mix(float(1.25), float(0.8), smoothstep(0, 0.16, d.y))).add(vec3(0.3, 0.34, 0.46).mul(flash).mul(0.35));
    const open = clear.toVar();
    if (fine) {
      // High thin ice cloud in the clear of it, with the sun in it, and the warm air low in the east.
      const high = d.xz.div(d.y.max(0).add(0.14)).toVar();
      const bands = volumeNoise(volume, vec3(high.x.mul(0.34).add(high.y.mul(0.2)), 5.5, high.y.mul(0.62).sub(high.x.mul(0.1)))).toVar();
      const combed = volumeNoise(volume, vec3(high.x.mul(0.9).add(bands.x.mul(2)), 9.5, high.y.mul(4.2).add(bands.y.mul(1.5)))).x;
      const ice = smoothstep(-0.05, 0.75, bands.x.add(combed.mul(0.35)).add(0.1)).mul(smoothstep(0.02, 0.2, d.y)).mul(0.6);
      open.addAssign(mix(vec3(0.2, 0.22, 0.25), rgb(atmosphere.sun.color), sunward.mul(0.75).add(0.1)).mul(ice).mul(sunward.mul(0.7).add(0.35)));
    }
    open.addAssign(rgb(atmosphere.sky.glow).mul(exp(d.y.max(0).mul(-7))).mul(sunward).mul(0.42));
    const foot = mix(open, rain, stormward.mul(0.94)).toVar();
    return mix(mix(open, cloud, cover), foot, smoothstep(3200, 13000, reach).max(smoothstep(0, 0.045, d.y).oneMinus()).mul(mix(float(0.9), float(1), stormward)));
  };

  return {
    clock,
    flash,
    sunny,
    /** For scene.backgroundNode. */
    background: () =>
      Fn(() => {
        const d = normalize(normalWorldGeometry).toVar();
        return seen(cameraPosition, d, sky.background(), true);
      })(),
    /** The sky a place on the water mirrors, looking up along `d`, without the sun's disc. */
    mirrored: (from: Vec3Node, d: Vec3Node) => seen(from, d, sky.color(d), false),
    update(time: number) {
      clock.value = time;
      flash.value = lightning(time);
      const turn = Math.floor(time / BOLT.every);
      struck.value.set(-900 - 3200 * scatter(turn + 0.3), -2600 + 5200 * scatter(turn + 0.7));
    },
  };
}
export type Weather = ReturnType<typeof createWeather>;
