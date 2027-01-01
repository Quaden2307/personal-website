import * as THREE from "three/webgpu";
import { Fn, If, cameraPosition, clamp, dot, float, max, mix, normalize, positionWorld, pow, reflect, smoothstep, texture, uniform, uv, vec2, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import type { Sky } from "../../atmosphere/sky";
import { WATER } from "./collision";
import { atmosphere, palette } from "./look";
import { SPAN, type Shade } from "./materials";

type Vec3Node = THREE.Node<"vec3">;
type FloatNode = THREE.Node<"float">;

/** How far to each side of the river's middle the water is laid, under the banks, metres. */
const WIDE = 190;
/** How far a reflection is followed over the land to the wall it meets, metres. */
const LOOKS = [28, 60, 105, 170, 270, 420] as const;

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/**
 * The river: a strip of green water down the middle of the gorge, running north. It mirrors the sky and the walls: each
 * reflection is followed over the map of the land to the wall it meets, and takes the colour of the bed there, in the
 * sun or in the shade.
 */
export function createRiver(course: readonly (readonly [number, number])[], noise: THREE.Data3DTexture, beds: THREE.DataTexture, shade: Shade, sky: Sky, toLight: THREE.Vector3) {
  const points: number[] = [];
  const along: number[] = [];
  const index: number[] = [];
  let way = 0;
  course.forEach(([x, z], i) => {
    const before = course[Math.max(0, i - 1)];
    const after = course[Math.min(course.length - 1, i + 1)];
    const [dx, dz] = [after[0] - before[0], after[1] - before[1]];
    const length = Math.hypot(dx, dz);
    if (i > 0) way += Math.hypot(x - before[0], z - before[1]);
    for (const side of [-1, 1]) {
      points.push(x - (dz / length) * WIDE * side, WATER, z + (dx / length) * WIDE * side);
      along.push(side * WIDE, way);
    }
    if (i > 0) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(points.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(along, 2));
  geometry.setIndex(index);

  const clock = uniform(0);
  const p = positionWorld;
  const flow = uv();
  const away = p.sub(cameraPosition).length();
  const sunlight = rgb(atmosphere.sun.color).mul(atmosphere.sun.intensity / Math.PI);
  const skylight = rgb(atmosphere.sky.ambient).mul(atmosphere.sky.ambientIntensity * 0.45);

  const colour = Fn(() => {
    const deep = float(WATER).sub(shade.at(p.x, p.z).y).toVar();
    // The water runs fastest in the middle. Ripples of three sizes ride on it, the finest gone where a pixel would hold many.
    const s = flow.y.sub(clock.mul(2.6));
    const swell = volumeNoise(noise, vec3(flow.x.mul(0.05), s.mul(0.022), clock.mul(0.05))).toVar();
    const chop = volumeNoise(noise, vec3(flow.x.mul(0.19).add(swell.x), flow.y.sub(clock.mul(3.4)).mul(0.1), clock.mul(0.16).add(4))).toVar();
    const fine = volumeNoise(noise, vec3(flow.x.mul(0.8), flow.y.sub(clock.mul(3)).mul(0.5), clock.mul(0.5))).mul(smoothstep(60, 320, away).oneMinus()).toVar();
    // Here and there the bed shallows and the water breaks.
    const rapid = smoothstep(0.24, 0.5, volumeNoise(noise, vec3(3.3, flow.y.mul(0.0042), 9.1)).x).mul(smoothstep(0.4, 3, deep)).toVar();
    const rough = rapid.mul(0.16).add(0.028);
    const tilt = vec2(swell.y.mul(0.6).add(chop.x).add(fine.x.mul(0.8)), swell.z.mul(0.6).add(chop.y).add(fine.y.mul(0.8))).mul(rough).mul(smoothstep(300, 2400, away).mul(0.6).oneMinus());
    const n = normalize(vec3(tilt.x, 1, tilt.y)).toVar();
    const toEye = normalize(cameraPosition.sub(p)).toVar();
    const mirrored = reflect(toEye.negate(), n).toVar();
    mirrored.y.assign(mirrored.y.abs().max(0.02));

    const seen = mirrors(mirrored as unknown as Vec3Node).toVar();
    const fresnel = pow(clamp(dot(n, toEye), 0, 1).oneMinus(), 5).mul(0.94).add(0.03);
    const lit = shade.lit(vec3(p.x, float(WATER), p.z));
    const light = sunlight.mul(lit).mul(toLight.y).add(skylight);
    const body = mix(rgb(palette.silt), rgb(palette.water), smoothstep(0.2, 5, deep)).mul(light).mul(1.25);
    // Foam where it breaks and a thin line of it along the banks.
    const froth = smoothstep(0.1, 0.55, chop.z.add(fine.z.mul(0.5)).add(swell.w.mul(0.5))).mul(rapid).add(smoothstep(0.05, 0.5, deep).mul(smoothstep(0.5, 1.3, deep).oneMinus()).mul(smoothstep(-0.1, 0.5, chop.w)).mul(0.5));
    return mix(mix(body, seen, fresnel), vec3(0.62, 0.64, 0.6).mul(light), clamp(froth, 0, 0.85));
  });

  /** What is seen in the water in a direction: the wall the reflection meets, or the sky over it. */
  function mirrors(direction: Vec3Node): Vec3Node {
    return Fn(() => {
      const level = max(direction.xz.length(), 0.001);
      const slope = direction.y.div(level).toVar();
      const ahead = direction.xz.div(level).toVar();
      const met = float(-1).toVar();
      const spot = vec3(0).toVar();
      for (const look of LOOKS) {
        If(met.lessThan(0), () => {
          const x = p.x.add(ahead.x.mul(look));
          const z = p.z.add(ahead.y.mul(look));
          const y = slope.mul(look).add(WATER);
          If(shade.at(x, z).y.greaterThan(y), () => {
            met.assign(y);
            spot.assign(vec3(x, y, z));
          });
        });
      }
      const open = sky.color(normalize(direction));
      const bed: Vec3Node = texture(beds, vec2(0.5, met.sub(SPAN[0]).div(SPAN[1] - SPAN[0]))).level(float(2)).rgb;
      const facing: FloatNode = clamp(ahead.x.mul(-toLight.x).add(ahead.y.mul(-toLight.z)), 0, 1).mul(0.8).add(0.12);
      const wall = bed.mul(bed).mul(sunlight.mul(shade.lit(spot)).mul(facing).add(skylight.mul(0.8)));
      return mix(open, wall, met.greaterThan(0).select(float(1), float(0)));
    })();
  }

  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = colour();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "river";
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
