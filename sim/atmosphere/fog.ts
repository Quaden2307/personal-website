import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  clamp,
  dot,
  exp,
  float,
  fwidth,
  getViewPosition,
  interleavedGradientNoise,
  max,
  min,
  mix,
  normalize,
  pow,
  rtt,
  screenCoordinate,
  screenUV,
  smoothstep,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { AtmosphereSettings } from "./settings";
import type { Sky } from "./sky";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;
type Vec4Node = THREE.Node<"vec4">;

export interface FogOptions {
  /** Steps along each ray through the mist. More steps: smoother wisps, more GPU time. */
  steps: number;
  /**
   * The mist is traced on a smaller image and enlarged, which is where most of its cost
   * goes: 0.5 traces a quarter of the pixels. Mist is soft, so little is lost.
   */
  resolutionScale?: number;
}

/**
 * The air between the camera and everything it sees, applied after the scene
 * is drawn, from the scene's depth:
 *
 *  1. valley mist, ray-marched: a thick layer low down that breaks into wisps
 *     higher up, shaped by a drifting 3D noise texture and lit from above;
 *  2. haze, by formula: thin everywhere, thinning with height, fading distant
 *     things toward the colour of the sky behind them.
 */
export function createFog(settings: AtmosphereSettings, sky: Sky, noise: THREE.Data3DTexture, camera: THREE.PerspectiveCamera, options: FogOptions) {
  const uniforms = {
    hazeDensity: uniform(settings.haze.density),
    hazeFalloff: uniform(settings.haze.falloffHeight),
    mistDensity: uniform(settings.mist.density),
    mistLevel: uniform(settings.mist.level),
    mistTop: uniform(settings.mist.top),
    mistBillow: uniform(settings.mist.billow),
    mistScaleLarge: uniform(settings.mist.scaleLarge),
    mistScaleSmall: uniform(settings.mist.scaleSmall),
    mistColor: uniform(new THREE.Vector3(...settings.mist.color)),
    mistSunColor: uniform(new THREE.Vector3(...settings.mist.sunColor)),
    mistMaxDistance: uniform(settings.mist.maxDistance),
    /** Wind offset in metres, set from the world clock each frame. */
    drift: uniform(new THREE.Vector3()),
  };

  // The scene camera's matrices. Inside a full-screen pass the built-in camera
  // nodes belong to the pass's own camera, so these are passed in by hand.
  const cameraWorld = uniform(camera.matrixWorld);
  const projectionInverse = uniform(camera.projectionMatrixInverse);
  const cameraPosition = uniform(camera.position);

  // Banks of mist: up to four places where the surface stands higher.
  const banks = (settings.mist.banks ?? []).slice(0, 4).map((bank) => uniform(new THREE.Vector4(bank[0], bank[1], bank[2], bank[3])));
  const highestBank = Math.max(0, ...(settings.mist.banks ?? []).slice(0, 4).map((bank) => bank[3]));

  /** How far the banks lift the surface of the mist above a position. */
  const bankRise = (position: Vec3Node): FloatNode => {
    let rise: FloatNode = float(0);
    for (const bank of banks) {
      const offset = position.xz.sub(bank.xy);
      rise = rise.add(bank.w.mul(exp(dot(offset, offset).div(bank.z.mul(bank.z)).negate())));
    }
    return rise;
  };

  /** Mist density at a world position, 0..1 (to be multiplied by the extinction). */
  const mistAmount = Fn(([position]: [Vec3Node]) => {
    const p = position.add(uniforms.drift);
    // The level is given outright: inside the marching loop the GPU cannot work one out.
    const large = texture3D(noise, p.div(uniforms.mistScaleLarge).mul(vec3(1, 1.7, 1))).level(float(0)).r;
    const small = texture3D(noise, p.div(uniforms.mistScaleSmall).add(large.mul(0.35))).level(float(0)).g;
    // The surface of the solid mist rises and falls with the large noise.
    const swell = large.mul(2).sub(1).mul(uniforms.mistBillow);
    const rise = bankRise(position);
    const surface = uniforms.mistLevel.add(swell).add(rise);
    // Cover: 1 inside the solid layer, falling to 0 at the top of the wisps.
    const cover = float(1).sub(smoothstep(surface.sub(30), uniforms.mistTop.add(swell.mul(0.6)).add(rise.mul(0.55)), position.y));
    const shape = large.mul(0.55).add(small.mul(0.45));
    // With full cover the mist is solid; as cover drops only the densest noise survives.
    return clamp(shape.add(cover.mul(1.35)).sub(1).mul(2.2), 0, 1).mul(cover.greaterThan(0.001).select(float(1), float(0)));
  });

  /** Light scattered toward the camera by a unit of mist at a position. */
  const mistLight = Fn(([position, direction]: [Vec3Node, Vec3Node]) => {
    // Sunlight reaches the top of the mist; deeper in it is lit by the mist around it.
    const depth = max(uniforms.mistLevel.add(uniforms.mistBillow.mul(0.5)).add(bankRise(position)).sub(position.y), 0);
    const reach = exp(depth.div(-75));
    const toSun = dot(direction, sky.uniforms.sunDirection);
    // Mist scatters forward: it glows when the sun is behind it.
    const phase = float(0.4).add(pow(clamp(toSun.mul(0.5).add(0.5), 0, 1), 4).mul(1.9));
    return vec3(uniforms.mistColor).mul(mix(float(0.78), float(1), reach)).add(vec3(uniforms.mistSunColor).mul(reach.mul(phase)));
  });

  const steps = options.steps;

  const resolutionScale = options.resolutionScale ?? 0.5;

  /** Direction and length of the view ray through the current pixel, from the scene's depth. */
  const viewRay = (sceneDepth: THREE.TextureNode) => {
    const depth = sceneDepth.sample(screenUV).r;
    const viewPosition = getViewPosition(screenUV, depth, projectionInverse);
    const worldPosition = cameraWorld.mul(vec4(viewPosition, 1)).xyz;
    const ray = worldPosition.sub(cameraPosition);
    const surfaceDistance = ray.length();
    return { direction: ray.div(surfaceDistance), surfaceDistance, isSky: depth.greaterThanEqual(1) };
  };

  /** The mist along the view ray: light scattered toward the camera (rgb) and what it lets through (a). */
  const traceMist = (sceneDepth: THREE.TextureNode): Vec4Node =>
    Fn(() => {
      const { direction, surfaceDistance, isSky } = viewRay(sceneDepth);

      // March the part of the ray that lies inside the mist layer.
      const dirY = direction.y.greaterThanEqual(0).select(max(direction.y, 1e-5), min(direction.y, -1e-5));
      const tBottom = float(-40).sub(cameraPosition.y).div(dirY);
      const tTop = uniforms.mistTop.add(uniforms.mistBillow).add(highestBank).sub(cameraPosition.y).div(dirY);
      const reachLimit = isSky.select(uniforms.mistMaxDistance, min(surfaceDistance, uniforms.mistMaxDistance));
      const tStart = max(min(tBottom, tTop), 0);
      const tEnd = min(max(tBottom, tTop), reachLimit);
      const marchLength = max(tEnd.sub(tStart), 0);

      const transmittance = float(1).toVar();
      const scattered = vec3(0).toVar();
      const jitter = interleavedGradientNoise(screenCoordinate.xy);

      If(marchLength.greaterThan(0.5), () => {
        // Steps grow with distance: detail matters most close to the camera.
        Loop(steps, ({ i }) => {
          const u0 = float(i).div(steps);
          const u1 = float(i).add(1).div(steps);
          const t0 = u0.mul(u0).mul(marchLength);
          const t1 = u1.mul(u1).mul(marchLength);
          const stepLength = t1.sub(t0);
          const position = cameraPosition.add(direction.mul(tStart.add(t0).add(stepLength.mul(jitter))));
          const amount = mistAmount(position);
          If(amount.greaterThan(0.002), () => {
            const stepTransmittance = exp(amount.mul(uniforms.mistDensity).mul(stepLength).negate());
            scattered.addAssign(mistLight(position, direction).mul(transmittance.mul(float(1).sub(stepTransmittance))));
            transmittance.mulAssign(stepTransmittance);
          });
        });
      });
      return vec4(scattered, transmittance);
    })();

  /**
   * Enlarges the small mist image to the full frame. Each pixel takes its mist from the
   * small image's pixels around it, but only from those at a similar depth, so that the
   * mist behind a pillar does not bleed over the pillar's edge (joint bilateral upsampling).
   * The same averaging smooths away the grain of the jittered ray steps.
   */
  const enlarge = (small: THREE.TextureNode, sceneDepth: THREE.TextureNode): Vec4Node =>
    Fn(() => {
      const depthAt = (uv: THREE.Node<"vec2">) => getViewPosition(uv, sceneDepth.sample(uv).r, projectionInverse).z.negate().max(0.001);
      const centreDepth = depthAt(screenUV);
      const texel = fwidth(screenUV).div(resolutionScale);
      const sum = vec4(0).toVar();
      const weight = float(0).toVar();
      for (let y = -2; y <= 2; y++) {
        for (let x = -2; x <= 2; x++) {
          const spatial = Math.exp(-(x * x + y * y) / (2 * 1.5 * 1.5));
          const uv = screenUV.add(vec2(x, y).mul(texel));
          const difference = depthAt(uv).sub(centreDepth).div(centreDepth);
          const w = exp(difference.mul(difference).mul(-160)).mul(spatial);
          sum.addAssign(small.sample(uv).mul(w));
          weight.addAssign(w);
        }
      }
      return sum.div(weight.max(1e-4));
    })();

  /** Scene colour seen through the mist and the haze. */
  const apply = (sceneColor: THREE.TextureNode, sceneDepth: THREE.TextureNode): Vec3Node => {
    const small = rtt(traceMist(sceneDepth), null, null, { type: THREE.HalfFloatType, resolutionScale });
    const mist = enlarge(small, sceneDepth);
    return Fn(() => {
      const { direction, surfaceDistance, isSky } = viewRay(sceneDepth);

      // Haze: exponential in height, integrated along the ray in closed form.
      const hazeDistance = isSky.select(float(0), surfaceDistance);
      const k = direction.y.mul(hazeDistance).div(uniforms.hazeFalloff);
      const integral = k.abs().lessThan(1e-3).select(float(1).sub(k.mul(0.5)), float(1).sub(exp(k.negate())).div(k));
      const opticalDepth = uniforms.hazeDensity.mul(exp(cameraPosition.y.div(uniforms.hazeFalloff).negate())).mul(hazeDistance).mul(integral);
      const hazeTransmittance = exp(opticalDepth.negate());
      // Distant things fade toward the sky at the horizon in the same direction.
      const horizonward = normalize(vec3(direction.x, max(direction.y, 0.015), direction.z));
      const hazeColor = sky.color(horizonward);

      const throughMist = sceneColor.sample(screenUV).rgb.mul(mist.a).add(mist.rgb);
      return throughMist.mul(hazeTransmittance).add(hazeColor.mul(float(1).sub(hazeTransmittance)));
    })();
  };

  return {
    uniforms,
    apply,
    /** Moves the mist with the wind. `time` is the world clock in seconds. */
    update(time: number) {
      uniforms.drift.value.set(-settings.mist.wind[0] * time, time * 0.6, -settings.mist.wind[1] * time);
    },
  };
}

export type Fog = ReturnType<typeof createFog>;
