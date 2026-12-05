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
    mistCover: uniform(settings.mist.cover),
    mistScaleLarge: uniform(settings.mist.scaleLarge),
    mistScaleSmall: uniform(settings.mist.scaleSmall),
    mistScaleDetail: uniform(settings.mist.scaleDetail),
    mistErosion: uniform(settings.mist.erosion),
    hazeColor: uniform(new THREE.Vector3(...settings.haze.color)),
    hazeSunColor: uniform(new THREE.Vector3(...settings.haze.sunColor)),
    hazeBankStart: uniform(settings.haze.bank?.start ?? 0),
    hazeBankEnd: uniform(settings.haze.bank?.end ?? 1),
    hazeBankDepth: uniform(settings.haze.bank?.depth ?? 0),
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

  // Banks of mist: up to six places where the surface stands higher.
  const banks = (settings.mist.banks ?? []).slice(0, 6).map((bank) => uniform(new THREE.Vector4(bank[0], bank[1], bank[2], bank[3])));
  const highestBank = Math.max(0, ...(settings.mist.banks ?? []).slice(0, 6).map((bank) => bank[3]));

  /** How far the banks lift the surface of the mist above a position. */
  const bankRise = (position: Vec3Node): FloatNode => {
    let rise: FloatNode = float(0);
    for (const bank of banks) {
      const offset = position.xz.sub(bank.xy);
      rise = rise.add(bank.w.mul(exp(dot(offset, offset).div(bank.z.mul(bank.z)).negate())));
    }
    return rise;
  };

  /**
   * The body of the mist at a world position, 0..1, without its ragged detail: a layer
   * that is solid low down and breaks into billows toward its top.
   */
  const mistBody = (position: Vec3Node): FloatNode => {
    const p = position.add(uniforms.drift);
    // The level is given outright: inside the marching loop the GPU cannot work one out.
    const large = texture3D(noise, p.div(uniforms.mistScaleLarge).mul(vec3(1, 1.7, 1))).level(float(0)).r;
    // Billows, taller than they are wide, pushed around a little by the swells.
    const billows = texture3D(noise, p.div(uniforms.mistScaleSmall).mul(vec3(1, 0.62, 1)).add(large.mul(0.4))).level(float(0)).r;
    // The surface of the solid mist rises and falls with the large noise.
    const swell = large.mul(2).sub(1).mul(uniforms.mistBillow);
    const rise = bankRise(position);
    const surface = uniforms.mistLevel.add(swell).add(rise);
    // Cover: 1 inside the solid layer, falling to 0 at the top of the wisps.
    // Inside a bank the layer is solid, whatever its cover elsewhere.
    const solid = mix(uniforms.mistCover, float(1), clamp(rise.div(60), 0, 1));
    const cover = float(1).sub(smoothstep(surface.sub(30), uniforms.mistTop.add(swell.mul(0.6)).add(rise.mul(0.55)), position.y)).mul(solid);
    // The noise is stretched to the full range from empty to full, so that there are
    // real gaps to see through as well as solid white.
    const shape = clamp(large.mul(0.4).add(billows.mul(0.6)).sub(0.5).mul(2.3).add(0.5), 0, 1);
    // With full cover the mist is solid; as cover drops it breaks up, first into a
    // broken layer, then into separate puffs, then into the odd wisp.
    return clamp(shape.add(cover).sub(0.75).mul(2.4), 0, 1).mul(cover.greaterThan(0.001).select(float(1), float(0)));
  };

  /** Mist density at a world position, 0..1 (to be multiplied by the extinction). */
  const mistAmount = Fn(([position]: [Vec3Node]) => {
    const body = mistBody(position);
    // Fine, rounded detail eats into the thin parts and leaves the solid parts alone:
    // that is what makes the edges ragged and lets wisps come away.
    const p = position.add(uniforms.drift);
    const detail = texture3D(noise, p.div(uniforms.mistScaleDetail).mul(vec3(1, 0.7, 1))).level(float(0)).g;
    return clamp(body.sub(detail.mul(uniforms.mistErosion)).div(float(1).sub(uniforms.mistErosion)), 0, 1);
  });

  /** Light scattered toward the camera by a unit of mist at a position. */
  const mistLight = Fn(([position, direction]: [Vec3Node, Vec3Node]) => {
    // Sunlight reaches the top of the mist; deeper in it is lit by the mist around it.
    const depth = max(uniforms.mistLevel.add(uniforms.mistBillow.mul(0.5)).add(bankRise(position)).sub(position.y), 0);
    const reach = exp(depth.div(-75));
    // A billow between here and the sun puts this spot in its shade, which is what gives
    // the top of the mist its relief.
    const towardSun = mistBody(position.add(vec3(sky.uniforms.sunDirection).mul(26)));
    const shade = exp(towardSun.mul(-2.4));
    const toSun = dot(direction, sky.uniforms.sunDirection);
    // Mist scatters forward: it glows when the sun is behind it.
    const phase = float(0.4).add(pow(clamp(toSun.mul(0.5).add(0.5), 0, 1), 4).mul(1.9));
    return vec3(uniforms.mistColor)
      .mul(mix(float(0.64), float(1), reach.mul(mix(float(0.45), float(1), shade))))
      .add(vec3(uniforms.mistSunColor).mul(reach.mul(shade).mul(phase)));
  });

  /** What the haze lets through over a distance along a ray from the camera. */
  const hazeTransmittance = (direction: Vec3Node, distance: FloatNode): FloatNode => {
    // Thin haze everywhere: exponential in height, integrated along the ray in closed form.
    const k = direction.y.mul(distance).div(uniforms.hazeFalloff);
    const integral = k.abs().lessThan(1e-3).select(float(1).sub(k.mul(0.5)), float(1).sub(exp(k.negate())).div(k));
    const thin = uniforms.hazeDensity.mul(exp(cameraPosition.y.div(uniforms.hazeFalloff).negate())).mul(distance).mul(integral);
    // The bank across the middle distance.
    const bank = uniforms.hazeBankDepth.mul(smoothstep(uniforms.hazeBankStart, uniforms.hazeBankEnd, distance));
    return exp(thin.add(bank).negate());
  };

  /** The colour things fade toward in a direction: the haze glows toward the sun. */
  const hazeColorToward = (direction: Vec3Node): Vec3Node => {
    const horizonward = normalize(vec3(direction.x, max(direction.y, 0.015), direction.z));
    return vec3(uniforms.hazeColor).add(vec3(uniforms.hazeSunColor).mul(sky.sunward(horizonward)));
  };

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
      const tTop = uniforms.mistTop.add(uniforms.mistBillow.mul(0.6)).add(highestBank * 0.55).sub(cameraPosition.y).div(dirY);
      const reachLimit = isSky.select(uniforms.mistMaxDistance, min(surfaceDistance, uniforms.mistMaxDistance));
      const tStart = max(min(tBottom, tTop), 0);
      const tEnd = min(max(tBottom, tTop), reachLimit);
      const marchLength = max(tEnd.sub(tStart), 0);

      const transmittance = float(1).toVar();
      const scattered = vec3(0).toVar();
      const jitter = interleavedGradientNoise(screenCoordinate.xy);
      const hazeColor = hazeColorToward(direction);

      If(marchLength.greaterThan(0.5), () => {
        // Steps grow with distance: detail matters most close to the camera.
        Loop(steps, ({ i }) => {
          const u0 = float(i).div(steps);
          const u1 = float(i).add(1).div(steps);
          const t0 = pow(u0, 1.6).mul(marchLength);
          const t1 = pow(u1, 1.6).mul(marchLength);
          const stepLength = t1.sub(t0);
          const distance = tStart.add(t0).add(stepLength.mul(jitter));
          const position = cameraPosition.add(direction.mul(distance));
          const amount = mistAmount(position);
          If(amount.greaterThan(0.002), () => {
            const stepTransmittance = exp(amount.mul(uniforms.mistDensity).mul(stepLength).negate());
            // The mist is seen through the haze in front of it, like anything else at its distance.
            const light = mix(hazeColor, mistLight(position, direction), hazeTransmittance(direction, distance));
            scattered.addAssign(light.mul(transmittance.mul(float(1).sub(stepTransmittance))));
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

      // The scene behind the mist, faded by the haze over its own distance. The sky is left
      // as it is: its colour already stands for the air in front of it.
      const hazeDistance = isSky.select(float(0), surfaceDistance);
      const through = hazeTransmittance(direction, hazeDistance);
      const hazed = mix(hazeColorToward(direction), sceneColor.sample(screenUV).rgb, through);
      return hazed.mul(mist.a).add(mist.rgb);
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
