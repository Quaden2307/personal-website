import * as THREE from "three/webgpu";
import { Fn, atan, cos, exp, float, mix, normalWorldGeometry, normalize, rtt, sin, smoothstep, sqrt, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import type { Sky } from "../../atmosphere/sky";
import type { Weather } from "../ocean/weather";
import { atmosphere, palette } from "./look";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** Guns over the horizon: now and then a flash on the underside of the cloud there, by the clock alone. So many seconds apart (s), how likely each is, and how fast it fades. */
const SALVO = { every: 2.6, likely: 0.72, fades: 5 } as const;
/** Pixels of the picture of the sky that the water mirrors, round and up. */
const MIRROR = [768, 160] as const;
const scatter = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};
/** How bright the last flash still is at a moment, 0 to 1. Never three in a second. */
export function farGuns(time: number): number {
  const turn = Math.floor(time / SALVO.every);
  const since = time - turn * SALVO.every - scatter(turn + 0.5) * (SALVO.every - 1);
  return since < 0 || scatter(turn) > SALVO.likely ? 0 : Math.exp(-since * SALVO.fades) * (0.5 + 0.5 * scatter(turn + 0.25));
}

/** The sky over the battle: towers of cloud round the horizon lit from the west, thin cloud high up, a long stain of smoke, and the flash of guns beyond the horizon. It answers to all the ocean's sea asks of its weather. */
export function createBattleSky(sky: Sky, volume: THREE.Data3DTexture): Weather {
  const clock = uniform(0);
  const flash = uniform(0);
  const struck = uniform(new THREE.Vector3(0, 0, -1));
  const sunny = (_: Vec3Node): FloatNode => float(1);
  const towardSun = new THREE.Vector3(...[306].flatMap((a) => [Math.sin((a * Math.PI) / 180), 0.08, -Math.cos((a * Math.PI) / 180)])).normalize();

  /** What is seen along a way up. `fine` has the small lumps of the cloud as well; without them it does for what the water mirrors. */
  const seen = (d: Vec3Node, clear: Vec3Node, fine: boolean): Vec3Node => {
    const up = d.y.max(0).toVar();
    const sunward = sky.sunward(d).toVar();
    const out = clear.toVar();
    // High thin cloud, drawn out by the wind and lit from under.
    const high = d.xz.div(up.add(0.16)).toVar();
    const bands = volumeNoise(volume, vec3(high.x.mul(0.26).add(high.y.mul(0.16)), 5.5, high.y.mul(0.5).sub(high.x.mul(0.12)))).toVar();
    const combed = fine ? volumeNoise(volume, vec3(high.x.mul(0.8).add(bands.x.mul(1.6)), 9.5, high.y.mul(3.1).add(bands.y.mul(1.4)))).x : float(0);
    const veil = smoothstep(-0.12, 0.62, bands.x.add(combed.mul(0.45))).mul(smoothstep(0.05, 0.3, up)).mul(0.62);
    out.assign(mix(out, mix(vec3(0.2, 0.15, 0.25), rgb(palette.lining), sunward.mul(0.85).add(0.12)).mul(sunward.mul(0.75).add(0.55)), veil));

    // Towers of cloud round the horizon: how high they stand round the compass, and on that the round heads of them, each with smaller ones on it.
    const round = d.xz.div(d.xz.length().max(0.01)).toVar();
    const bank = (scale: number, seed: number, low: number, high: number, lump: number) => {
      const tall = volumeNoise(volume, vec3(round.x.mul(scale), seed, round.y.mul(scale))).toVar();
      const top = smoothstep(-0.2, 0.62, tall.x).mul(high - low).add(low);
      const heads = (at: Vec3Node): FloatNode => {
        const broad = volumeNoise(volume, at.mul(vec3(lump, lump * 1.25, lump)).add(seed)).x.abs().oneMinus();
        const small = volumeNoise(volume, at.mul(vec3(lump * 2.9, lump * 3.4, lump * 2.9)).add(seed + 3.3)).x.abs().oneMinus();
        return fine ? broad.mul(0.62).add(small.mul(0.27)).add(volumeNoise(volume, at.mul(lump * 8.3).add(seed)).x.abs().oneMinus().mul(0.11)) : broad.mul(0.66).add(small.mul(0.34));
      };
      const at = d.add(vec3(0, clock.mul(-0.0002), 0)).toVar();
      const here = heads(at).toVar();
      // Narrower toward the top, as such towers are.
      const edge = top.add(here.sub(0.72).mul(0.24)).sub(up).toVar();
      const cover = smoothstep(0, fine ? 0.016 : 0.05, edge).toVar();
      // Lit where a head stands out toward the sun, and along the edge that has the sun behind it.
      const side = here.sub(heads(at.add(vec3(towardSun.x, 0.55, towardSun.z).mul(0.5 / lump)))).mul(2.1).add(0.36).add(up.div(top.max(0.02)).sub(0.6).mul(0.35)).clamp(0, 1).toVar();
      const rim = smoothstep(0.004, 0.045, edge).oneMinus().mul(sunward.mul(0.9).add(0.1));
      const foot = smoothstep(0, 0.16, up);
      const gun = flash.mul(exp(d.sub(struck).length().mul(-3.4)));
      const colour = rgb(palette.cloud).mul(here.mul(0.7).add(0.35)).mul(foot.mul(0.5).add(0.6))
        .add(rgb(palette.lining).mul(side.mul(side)).mul(foot.mul(0.8).add(0.2)).mul(sunward.mul(0.55).add(0.5)))
        .add(rgb(palette.lining).mul(rim).mul(0.9))
        .add(vec3(1.7, 0.7, 0.25).mul(gun).mul(here.mul(0.9)));
      return { cover, colour };
    };
    const far = bank(1.7, 2.4, 0.03, 0.17, 9);
    out.assign(mix(out, mix(far.colour, out, 0.3), far.cover.mul(0.95)));
    const near = bank(1.05, 7.9, -0.1, 0.42, 4.2);
    out.assign(mix(out, near.colour, near.cover.mul(0.97)));
    const gun = flash.mul(exp(d.sub(struck).length().mul(-3.4)));

    // The smoke of the battle, a long dark stain that leans away over the east, and the haze at the sky's foot.
    const drift = volumeNoise(volume, vec3(d.x.mul(1.3).sub(clock.mul(0.004)), up.mul(5), d.z.mul(1.3)).add(8.1)).toVar();
    const stain = smoothstep(-0.25, 0.5, drift.x.add(d.x.mul(0.25))).mul(smoothstep(0.02, 0.1, up)).mul(smoothstep(0.16, 0.42, up.add(drift.y.mul(0.1))).oneMinus()).mul(0.55);
    out.assign(mix(out, vec3(0.062, 0.048, 0.06).add(rgb(palette.lining).mul(sunward).mul(0.16)), stain));
    const low = smoothstep(0, 0.075, up).oneMinus();
    const haze = rgb(atmosphere.haze.color).mul(1.3).add(rgb(atmosphere.sky.glow).mul(sunward).mul(0.78));
    return mix(out, haze, low.mul(0.85)).add(vec3(1.3, 0.55, 0.2).mul(gun).mul(exp(up.mul(-9))).mul(0.55));
  };

  // What the water mirrors, drawn once a frame into a small picture of the whole sky and read from there: worked out for each
  // pixel of the sea it was the dearest thing in the level. Round the compass across it, and up it more finely near the horizon.
  const map = rtt(
    Fn(() => {
      const turn = uv().x.sub(0.5).mul(2 * Math.PI).toVar();
      const up = uv().y.mul(uv().y).toVar();
      const level = sqrt(up.mul(up).oneMinus().max(0));
      const d = vec3(sin(turn).mul(level), up, cos(turn).mul(level)).toVar();
      return vec4(seen(d, sky.color(d), false), 1);
    })(),
    MIRROR[0],
    MIRROR[1],
    { wrapS: THREE.RepeatWrapping, depthBuffer: false },
  );
  map.name = "sky in the water";

  return {
    clock,
    flash,
    sunny,
    background: () =>
      Fn(() => {
        const d = normalize(normalWorldGeometry).toVar();
        return seen(d, sky.background(), true);
      })(),
    mirrored: (_from: Vec3Node, d: Vec3Node) => map.sample(vec2(atan(d.x, d.z).div(2 * Math.PI).add(0.5), sqrt(d.y.max(0)))).level(float(0)).rgb,
    update(time: number) {
      clock.value = time;
      flash.value = farGuns(time);
      // Somewhere round the north, where the rest of it is fought.
      const angle = (scatter(Math.floor(time / SALVO.every) + 0.7) - 0.5) * 3;
      struck.value.set(Math.sin(angle), 0.06, -Math.cos(angle));
    },
  };
}
