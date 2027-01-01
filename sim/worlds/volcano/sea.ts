import * as THREE from "three/webgpu";
import { Fn, If, cameraPosition, clamp, dot, exp, float, max, mix, normalize, positionWorld, pow, reflect, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import type { Sky } from "../../atmosphere/sky";
import type { Shade } from "../canyon/materials";
import { LAVA_AIR, atmosphere, palette } from "./look";

type Vec3Node = THREE.Node<"vec3">;

/** How far the water goes, metres: past the far edge of what is drawn. */
const WIDE = 26000;
/** How far a reflection is followed over the land, metres. */
const LOOKS = [30, 80, 170, 320, 560, 950] as const;

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** The sea: dark, with the sky and the island in it, foam where it meets the rock, and the glow of each place lava runs into it (`entries`: x, z). */
export function createSea(noise: THREE.Data3DTexture, shade: Shade, sky: Sky, entries: readonly (readonly [number, number])[]) {
  const geometry = new THREE.PlaneGeometry(WIDE, WIDE).rotateX(-Math.PI / 2);
  const clock = uniform(0);
  const p = positionWorld;

  const material = new THREE.MeshBasicNodeMaterial();
  material.name = "sea";
  material.colorNode = Fn(() => {
    const far = p.sub(cameraPosition).length().toVar();
    const inMap = max(p.x.abs(), p.z.abs()).lessThan(4700);
    const floor = inMap.select(shade.at(p.x, p.z).y, float(-14)).toVar();
    // Swell, waves and ripples, each gone where a pixel would hold many.
    const swell = volumeNoise(noise, vec3(p.x.mul(0.008).add(clock.mul(0.03)), clock.mul(0.035), p.z.mul(0.013))).toVar();
    const waves = volumeNoise(noise, vec3(p.x.mul(0.05).add(clock.mul(0.1)), clock.mul(0.13).add(5), p.z.mul(0.085).sub(clock.mul(0.06)))).mul(smoothstep(900, 3200, far).oneMinus()).toVar();
    const ripples = volumeNoise(noise, vec3(p.x.mul(0.31), clock.mul(0.4).add(9), p.z.mul(0.45).add(clock.mul(0.2)))).mul(smoothstep(140, 620, far).oneMinus()).toVar();
    const tilt = vec2(swell.x.mul(0.05).add(waves.x.mul(0.1)).add(ripples.x.mul(0.07)), swell.y.mul(0.05).add(waves.y.mul(0.1)).add(ripples.y.mul(0.07)));
    const n = normalize(vec3(tilt.x, 1, tilt.y)).toVar();
    const toEye = normalize(cameraPosition.sub(p)).toVar();
    const mirrored = reflect(toEye.negate(), n).toVar();
    mirrored.y.assign(mirrored.y.abs().max(0.03));
    mirrored.assign(normalize(mirrored));
    const level = max(mirrored.xz.length(), 0.001);
    const slope = mirrored.y.div(level).toVar();
    const ahead = mirrored.xz.div(level).toVar();
    const met = float(0).toVar();
    If(far.lessThan(5200), () => {
      for (const look of LOOKS) {
        const spot = p.xz.add(ahead.mul(look));
        met.assign(max(met, smoothstep(-6, 14, shade.at(spot.x, spot.y).y.sub(slope.mul(look))).mul(max(spot.x.abs(), spot.y.abs()).lessThan(4700).select(float(1), float(0)))));
      }
    });
    const open = sky.color(mirrored);
    // The sun's own track on the water.
    const toSun = max(dot(mirrored, sky.uniforms.sunDirection), 0);
    const track = rgb(atmosphere.sun.color).mul(pow(toSun, 240).mul(5).add(pow(toSun, 40).mul(0.35)));
    const seen = mix(open.add(track), vec3(0.014, 0.011, 0.014), met).toVar();
    // Lava at the water's edge is mirrored in every wave that tips toward it, and lights the steam and the water round it.
    const warm = vec3(0).toVar();
    for (const [x, z] of entries) {
      const to = vec3(x, 5, z).sub(p).toVar();
      const d = to.length().toVar();
      const spark = pow(max(dot(to.div(d), mirrored), 0), 26).mul(smoothstep(60, 900, d).oneMinus()).mul(1.6);
      warm.addAssign(rgb(LAVA_AIR).mul(spark.add(exp(d.mul(-0.026)).mul(1.6))));
    }
    const fresnel = pow(clamp(dot(n, toEye), 0, 1).oneMinus(), 5).mul(0.95).add(0.03);
    const body = mix(rgb(palette.deep), rgb(palette.shallow), smoothstep(-13, -1, floor));
    // Foam: a broken line that draws in and out along the rock, and a few crests out at sea.
    const shore = smoothstep(-9, 0.5, floor.add(swell.z.mul(5)).add(waves.w.mul(2))).toVar();
    const lace = smoothstep(0.02, 0.5, waves.z.add(ripples.z.mul(0.8)).add(shore.mul(0.3)));
    const crest = smoothstep(0.5, 0.75, waves.w.add(swell.w.mul(0.5))).mul(smoothstep(-0.1, 0.3, ripples.w)).mul(0.35);
    const froth = clamp(shore.mul(lace).mul(0.8).add(crest), 0, 0.85);
    const water = mix(mix(body, seen, fresnel), rgb(palette.foam).mul(0.36), froth).add(warm);
    // At the horizon it goes into the sky's own colour, or the pixels shared between the two draw a dark line there.
    return mix(water, sky.color(toEye.negate()), smoothstep(7000, 12000, far)) as Vec3Node;
  })();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "sea";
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
