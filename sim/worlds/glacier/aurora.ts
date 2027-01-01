import * as THREE from "three/webgpu";
import { Fn, Loop, dot, exp, float, fract, interleavedGradientNoise, max, mix, normalWorldGeometry, normalize, screenCoordinate, sin, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import type { Sky } from "../../atmosphere/sky";
import { atmosphere, palette } from "./look";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** The night sky: stars, the moon, and the aurora in curtains that fold and run. `volume` is the noise all of it is made of. */
export function createAurora(sky: Sky, volume: THREE.Data3DTexture) {
  const clock = uniform(0);

  /**
   * The aurora along a way up. It hangs in sheets, so what is seen of it is added up over `steps` heights, from its
   * sharp lower edge, green, to where it fades away above, violet. The heights are shifted from one pixel to the next,
   * so that so few of them do not show as lines.
   */
  const curtains = (d: Vec3Node, steps: number, shift: FloatNode): Vec3Node =>
    Fn(() => {
      const sum = vec3(0).toVar();
      const flat = d.xz.div(d.y.max(0).add(0.11)).toVar();
      const round = d.xz.div(d.xz.length().max(0.02)).toVar();
      // Fine threads, upright too.
      const threads = volumeNoise(volume, vec3(round.mul(31), clock.mul(0.13))).x.mul(0.75).add(0.95).toVar();
      Loop(steps, ({ i }) => {
        const share = float(i).add(shift).div(steps).toVar();
        const at = flat.mul(share.mul(1.1).add(1)).toVar();
        // Where the sheets run: along the lines on which a slow, bent noise is nought.
        const bend = volumeNoise(volume, vec3(at.x.mul(0.21).add(clock.mul(0.006)), clock.mul(0.011), at.y.mul(0.3))).toVar();
        const sheet = exp(bend.x.add(at.y.mul(0.06)).add(0.11).abs().mul(-46)).add(exp(bend.y.sub(0.14).abs().mul(-60)).mul(0.55)).add(exp(bend.x.add(0.03).abs().mul(-7)).mul(0.07));
        // Rays in them, upright, that wander along: overhead they all run together.
        const rays = volumeNoise(volume, vec3(round.mul(9).add(bend.zw.mul(0.7)), clock.mul(0.07))).x.mul(0.95).add(0.72).max(0.24).mul(threads);
        const low = smoothstep(0, 0.07, share);
        const high = exp(share.mul(-2.6));
        const colour = mix(mix(rgb(palette.green), rgb(palette.teal), smoothstep(0.1, 0.5, share)), rgb(palette.violet), smoothstep(0.35, 0.95, share));
        sum.addAssign(colour.mul(sheet.mul(rays).mul(low).mul(high)));
      });
      // Most of it in the north and overhead, none down in the haze.
      const north = smoothstep(-0.75, 0.55, d.z.negate().add(d.y.mul(0.35)));
      return sum.mul(5 / steps).mul(north).mul(smoothstep(0.03, 0.26, d.y));
    })();

  /** Stars: one somewhere in each cell of a lattice the sky is laid through, few of them bright. */
  const stars = (d: Vec3Node, cells: number, size: number): FloatNode => {
    const at = d.mul(cells).toVar();
    const cell = at.floor().toVar();
    const seed = (x: number, y: number, z: number) => fract(sin(dot(cell, vec3(x, y, z))).mul(43758.5453));
    const own = vec3(seed(12.99, 78.23, 37.72), seed(39.35, 11.14, 83.15), seed(73.16, 52.24, 9.15)).toVar();
    const off = at.sub(cell).sub(own.mul(0.7).add(0.15)).length();
    const bright = fract(own.x.mul(91.7).add(own.y.mul(37.3))).pow(7);
    const twinkle = sin(clock.mul(own.z.mul(3).add(2)).add(own.x.mul(40))).mul(0.16).add(0.84);
    return smoothstep(size * 0.35, size, off).oneMinus().mul(bright.mul(2.6).add(0.05)).mul(twinkle);
  };

  return {
    clock,
    /** For scene.backgroundNode. */
    background: () =>
      Fn(() => {
        const d = normalize(normalWorldGeometry).toVar();
        const high = smoothstep(0, 0.2, d.y).toVar();
        const out = sky.color(d).toVar();
        // The Milky Way: a band of faint dust across the sky.
        const band = exp(dot(d, normalize(vec3(0.62, 0.34, 0.5))).abs().mul(-5.5)).toVar();
        const dust = volumeNoise(volume, d.mul(3.1)).toVar();
        out.addAssign(vec3(0.02, 0.026, 0.04).mul(band).mul(dust.x.add(dust.y.mul(0.6)).add(0.6).max(0)).mul(high));
        out.addAssign(vec3(0.85, 0.92, 1).mul(stars(d, 62, 0.075).add(stars(d.yzx, 118, 0.12).mul(band.mul(0.8).add(0.35)))).mul(high));
        out.addAssign(curtains(d, 20, interleavedGradientNoise(screenCoordinate.xy)));
        // The moon, with its seas, and the ring of light the cold air puts round it.
        const moon = sky.uniforms.sunDirection;
        const across = normalize(vec3(moon.z.negate(), 0, moon.x));
        const wide = Math.sin((atmosphere.sun.discRadius * Math.PI) / 180);
        const face = vec2(dot(d, across), d.y.sub(moon.y).div(moon.xz.length())).div(wide).toVar();
        const r = face.length().add(smoothstep(0, 0.1, dot(d, moon)).oneMinus().mul(9)).toVar();
        const seas = volumeNoise(volume, vec3(face.mul(0.8), 6.4)).x;
        const disc = smoothstep(0.94, 1.03, r).oneMinus();
        out.assign(mix(out, vec3(2.1, 2.2, 2.25).mul(smoothstep(-0.05, 0.35, seas).mul(-0.42).add(1)), disc));
        out.addAssign(vec3(0.16, 0.2, 0.27).mul(exp(r.max(1).sub(1).mul(-0.42))).mul(disc.oneMinus()));
        return out;
      })(),
    /** The sky that ice mirrors, looking up along `d`: without stars, and with the aurora in fewer steps. */
    mirrored: (d: Vec3Node) => sky.color(d).add(curtains(d, 6, float(0.5))),
    /** The light of the aurora on what faces the sky at a place, which moves over the land as the curtains do. */
    shine: (p: Vec3Node): Vec3Node => {
      const moving = volumeNoise(volume, vec3(p.x.mul(0.0009).add(clock.mul(0.02)), clock.mul(0.018), p.z.mul(0.0013))).toVar();
      return mix(rgb(palette.green), rgb(palette.teal), smoothstep(-0.2, 0.5, moving.y)).mul(max(moving.x.mul(1.1).add(0.55), 0.14));
    },
    update(time: number) {
      clock.value = time;
    },
  };
}
export type Aurora = ReturnType<typeof createAurora>;
