import * as THREE from "three/webgpu";
import { Fn, clamp, dot, float, max, mix, normalWorldGeometry, normalize, pow, smoothstep, uniform, vec3 } from "three/tsl";
import { sunDirection, type AtmosphereSettings } from "./settings";

type Vec3Node = THREE.Node<"vec3">;

/**
 * The sky: a gradient from horizon to zenith with a glow around the sun.
 *
 * One fixed time of day does not need a physical atmosphere model, and a
 * hand-set gradient is easier to match to a photo. The same function gives the
 * colour the haze fades distant things toward, which is what makes far ridges
 * dissolve into the sky without a seam.
 */
export function createSky(settings: AtmosphereSettings) {
  const uniforms = {
    sunDirection: uniform(new THREE.Vector3(...sunDirection(settings))),
    zenith: uniform(new THREE.Vector3(...settings.sky.zenith)),
    horizon: uniform(new THREE.Vector3(...settings.sky.horizon)),
    glow: uniform(new THREE.Vector3(...settings.sky.glow)),
    glowWide: uniform(settings.sky.glowWide),
    glowTight: uniform(settings.sky.glowTight),
    sunColor: uniform(new THREE.Vector3(...settings.sun.color)),
    discIntensity: uniform(settings.sun.discIntensity),
    discCos: uniform(Math.cos((settings.sun.discRadius * Math.PI) / 180)),
  };

  /**
   * How far a direction faces the sun, 0 (away) to 1 (straight at it): a wide lobe that
   * covers the sunward half of the sky. The haze glows by the same measure.
   */
  const sunward = (direction: Vec3Node) => pow(clamp(dot(direction, uniforms.sunDirection).mul(0.5).add(0.5), 0, 1), 3);

  /** Sky colour in a direction, without the sun's disc. Below the horizon it stays the horizon colour. */
  const color = Fn(([direction]: [Vec3Node]) => {
    const up = clamp(direction.y, 0, 1);
    const base = mix(uniforms.horizon, uniforms.zenith, pow(up, 0.55));
    const toSun = dot(direction, uniforms.sunDirection);
    // A wide wash across the sunward half of the sky and a tight core near the sun.
    const wide = sunward(direction);
    const tight = pow(max(toSun, 0), 28);
    // The glow hugs the horizon, where there is most haze to light up.
    const low = mix(float(1), float(0.45), pow(up, 0.6));
    return base.add(uniforms.glow.mul(wide.mul(uniforms.glowWide).add(tight.mul(uniforms.glowTight))).mul(low));
  });

  /** For scene.backgroundNode: the sky with the sun's disc. */
  const background = Fn(() => {
    const direction = normalize(normalWorldGeometry);
    const toSun = dot(direction, uniforms.sunDirection);
    // A soft-edged disc: haze blurs the sun's rim.
    const edge = float(1).sub(uniforms.discCos);
    const disc = smoothstep(uniforms.discCos.sub(edge.mul(0.9)), uniforms.discCos.add(edge.mul(0.5)), toSun);
    return color(direction).add(vec3(uniforms.sunColor).mul(disc.mul(uniforms.discIntensity)));
  });

  return { uniforms, color, sunward, background };
}

export type Sky = ReturnType<typeof createSky>;
