import type * as THREE from "three/webgpu";
import { Fn, dot, float, vec3 } from "three/tsl";
import type { ViewRay } from "../../atmosphere/fog";
import { LAVA_AIR } from "./look";

/** A glow in the air over lava: where it is, how wide (metres), and how bright. */
export type Glow = readonly [x: number, y: number, z: number, wide: number, bright: number];

/**
 * The warm air over the lava, added over the finished frame (see `glow` in sim/atmosphere/fog.ts): each glow is a soft
 * ball of light in even haze, falling off by the cube of the way from it, whose sum along the ray, as far as what the
 * ray meets, has a plain answer.
 */
export const warmAir = (glows: readonly Glow[]) => (ray: ViewRay): THREE.Node<"vec3"> =>
  Fn(() => {
    const sum = float(0).toVar();
    for (const [x, y, z, wide, bright] of glows) {
      const to = vec3(x, y, z).sub(ray.origin).toVar();
      const nearest = dot(to, ray.direction).toVar();
      // The ray's nearest pass of its middle, kept off nought by how wide it is.
      const off = dot(to, to).sub(nearest.mul(nearest)).max(0).add(wide * wide).toVar();
      const rest = ray.length.sub(nearest).toVar();
      sum.addAssign(rest.div(rest.mul(rest).add(off).sqrt()).add(nearest.div(nearest.mul(nearest).add(off).sqrt())).div(off).mul(bright * wide * wide * 0.5));
    }
    return vec3(...LAVA_AIR).mul(sum);
  })();
