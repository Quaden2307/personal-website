import * as THREE from "three/webgpu";
import {
  Break,
  Fn,
  If,
  Loop,
  clamp,
  dot,
  exp,
  float,
  floor,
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
  texture,
  texture3D,
  textureSize,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { lightDirection, type AtmosphereSettings } from "./settings";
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
  /**
   * How many times each lit step looks toward the light to find the mist's own shadow,
   * 1 to 4, and whether it also looks straight up for the shade of the mist above it.
   */
  lightSamples?: number;
  skySample?: boolean;
  /**
   * Light that the air in one place scatters toward the camera, which the mist and the haze know nothing of
   * (the glow of a low sun's beam through an arch, say): called with the view ray through a pixel, it gives
   * that light, which is added over the frame.
   */
  glow?: (ray: ViewRay) => Vec3Node;
}

/** The view through one pixel: from the camera, along a direction (a unit vector), as far as what the scene shows there (the far plane, in the sky). In world space, metres. */
export interface ViewRay {
  origin: Vec3Node;
  direction: Vec3Node;
  length: FloatNode;
}

/** Where the samples toward the light lie, metres from the point being lit, and the stretch of ray each stands for. */
const LIGHT_SAMPLES: readonly (readonly [distance: number, length: number])[] = [
  [6, 12],
  [20, 18],
  [44, 30],
  [86, 54],
];

/**
 * The air between the camera and everything it sees, applied after the scene
 * is drawn, from the scene's depth:
 *
 *  1. valley mist, ray-marched: a thick layer low down that breaks into heaps
 *     and wisps higher up, shaped by a drifting 3D noise texture. Each step is
 *     lit by the light that gets through the mist between it and the light
 *     (so the tops of the heaps are bright and their undersides grey), by the
 *     sky above it, dimmed by the mist overhead, and glows when the camera
 *     looks toward the sun;
 *  2. haze, by formula: thin everywhere, thinning with height, fading distant
 *     things toward the colour of the sky behind them.
 */
export function createFog(settings: AtmosphereSettings, sky: Sky, noise: THREE.Data3DTexture, camera: THREE.PerspectiveCamera, options: FogOptions) {
  const mist = settings.mist;
  const uniforms = {
    hazeDensity: uniform(settings.haze.density),
    hazeFalloff: uniform(settings.haze.falloffHeight),
    mistDensity: uniform(mist.density),
    mistLevel: uniform(mist.level),
    mistTop: uniform(mist.top),
    mistBillow: uniform(mist.billow),
    mistCover: uniform(mist.cover),
    mistScaleLarge: uniform(mist.scaleLarge),
    mistScaleSmall: uniform(mist.scaleSmall),
    mistScaleDetail: uniform(mist.scaleDetail),
    mistScaleWisp: uniform(mist.scaleWisp ?? mist.scaleDetail * 0.3),
    mistErosion: uniform(mist.erosion),
    mistWisps: uniform(mist.wisps ?? 0.35),
    mistHeaps: uniform(mist.heaps ?? 0),
    mistBankTop: uniform(mist.bankTop ?? 0.55),
    hazeColor: uniform(new THREE.Vector3(...settings.haze.color)),
    hazeSunColor: uniform(new THREE.Vector3(...settings.haze.sunColor)),
    hazeBankStart: uniform(settings.haze.bank?.start ?? 0),
    hazeBankEnd: uniform(settings.haze.bank?.end ?? 1),
    hazeBankDepth: uniform(settings.haze.bank?.depth ?? 0),
    hazeBankTop: uniform(settings.haze.bank?.top ?? 1e5),
    hazeFarStart: uniform(settings.haze.far?.start ?? 0),
    hazeFarEnd: uniform(settings.haze.far?.end ?? 1),
    hazeFarDepth: uniform(settings.haze.far?.depth ?? 0),
    hazeFarTop: uniform(settings.haze.far?.top ?? 1e5),
    mistColor: uniform(new THREE.Vector3(...mist.color)),
    mistSunColor: uniform(new THREE.Vector3(...mist.sunColor)),
    mistGroundColor: uniform(new THREE.Vector3(...(mist.groundColor ?? [0, 0, 0]))),
    mistShadow: uniform(mist.shadow ?? 1),
    mistForward: uniform(mist.forward ?? 0.5),
    mistMaxDistance: uniform(mist.maxDistance),
    hazeGlowColor: uniform(new THREE.Vector3(...(settings.haze.glow?.color ?? [0, 0, 0]))),
    hazeGlowPower: uniform(settings.haze.glow?.power ?? 10),
    /** Toward the light that shades the mist: the same direction as the light on the rock. */
    lightDirection: uniform(new THREE.Vector3(...lightDirection(settings))),
    /** Wind offset in metres, set from the world clock each frame. */
    drift: uniform(new THREE.Vector3()),
  };

  // The scene camera's matrices. Inside a full-screen pass the built-in camera
  // nodes belong to the pass's own camera, so these are passed in by hand.
  const cameraWorld = uniform(camera.matrixWorld);
  const projectionInverse = uniform(camera.projectionMatrixInverse);
  const cameraPosition = uniform(camera.position);

  // Banks of mist: up to eight places where the surface stands higher.
  const bankList = (mist.banks ?? []).slice(0, 8);
  // The most the banks lift the mist anywhere. Where banks overlap their lifts add up, and a
  // sum of such bumps peaks close to one of their centres, so trying each centre is enough.
  const highestBank = Math.max(
    0,
    ...bankList.map(([x, z]) => bankList.reduce((sum, [bx, bz, radius, rise]) => sum + Math.max(0, rise) * Math.exp(-((x - bx) ** 2 + (z - bz) ** 2) / (radius * radius)), 0)),
  );

  // What the banks lift the surface by, read from a map of it laid out once here (see
  // createBankMap) rather than summed over every bank at every step of every ray, which cost
  // about a tenth of the march.
  const bankMap = createBankMap(bankList);

  /** How far the banks lift the surface of the mist above a position. Read at level 0: inside the marching loop the GPU cannot pick a level itself. */
  const bankRise = (position: Vec3Node): FloatNode =>
    bankMap ? texture(bankMap.texture, position.xz.sub(vec2(bankMap.x, bankMap.z)).div(vec2(bankMap.width, bankMap.depth))).level(float(0)).r : float(0);

  /** The noise volume at a position, at a given scale (metres per repeat) and stretch. Read at level 0: inside the marching loop the GPU cannot pick a level itself. */
  const sample = (p: Vec3Node, scale: THREE.Node<"float">, stretch: Vec3Node) => texture3D(noise, p.div(scale).mul(stretch)).level(float(0));

  /**
   * The body of the mist at a world position, 0..1, without its ragged detail: a layer
   * that is solid low down and breaks into heaps toward its top. `rise` is how far the
   * banks lift the surface here (from bankRise), passed in because nearby samples share it.
   */
  const mistBody = (position: Vec3Node, rise: FloatNode): FloatNode => {
    const p = position.add(uniforms.drift);
    const large = sample(p, uniforms.mistScaleLarge, vec3(1, 1.7, 1)).r;
    // The surface of the solid mist rises and falls with the large noise, and with the heaps
    // on it, so that even where the layer is solid its top is heaped cloud, not a sheet.
    const swell = large.mul(2).sub(1).mul(uniforms.mistBillow).toVar();
    const body = float(0).toVar();
    // Above the top of the mist with the heaps at their highest there is no mist here, and the
    // heaps need not be read: much of a ray that comes down into the layer passes there.
    If(position.y.lessThan(uniforms.mistTop.add(swell.mul(0.6)).add(rise.mul(uniforms.mistBankTop)).add(uniforms.mistHeaps.mul(0.25))), () => {
      // Heaps, taller than they are wide, pushed around a little by the swells.
      const heaps = sample(p.add(large.mul(uniforms.mistScaleSmall).mul(0.4)), uniforms.mistScaleSmall, vec3(1, 0.62, 1)).r;
      const lift = heaps.sub(0.5).mul(uniforms.mistHeaps);
      const surface = uniforms.mistLevel.add(swell).add(rise).add(lift);
      // Cover: 1 inside the solid layer, falling to 0 at the top of the wisps.
      // Inside a bank the layer is solid, whatever its cover elsewhere.
      const solid = mix(uniforms.mistCover, float(1), clamp(rise.div(60), 0, 1));
      const topLine = uniforms.mistTop.add(swell.mul(0.6)).add(rise.mul(uniforms.mistBankTop)).add(lift.mul(0.5));
      const cover = float(1).sub(smoothstep(surface.sub(30), topLine, position.y)).mul(solid);
      // The noise is stretched to the full range from empty to full, so that there are
      // real gaps to see through as well as solid white.
      const shape = clamp(large.mul(0.4).add(heaps.mul(0.6)).sub(0.5).mul(2.3).add(0.5), 0, 1);
      // With full cover the mist is solid; as cover drops it breaks up, first into a
      // broken layer, then into separate heaps, then into the odd wisp.
      body.assign(clamp(shape.add(cover).sub(0.75).mul(2.4), 0, 1).mul(cover.greaterThan(0.001).select(float(1), float(0))));
    });
    return body;
  };

  /**
   * The highest the top of the mist can reach where the banks lift it by `rise`: the top with
   * the large noise's swell and the heaps at their highest (as the march's own top, which takes
   * the highest of the banks instead).
   */
  const topReach = (rise: FloatNode): FloatNode =>
    uniforms.mistTop.add(uniforms.mistBillow.mul(0.6)).add(uniforms.mistBankTop.mul(rise)).add(uniforms.mistHeaps.mul(0.25));

  /**
   * mistBody, read only below topReach: above it the mist's cover is nothing, so its body is
   * nothing too, and the noise need not be read. Much of a ray that enters the mist's layer
   * from above passes over its top away from the banks.
   */
  const mistBodyBelowTop = (position: Vec3Node, rise: FloatNode): FloatNode => {
    const body = float(0).toVar();
    If(position.y.lessThan(topReach(rise)), () => {
      body.assign(mistBody(position, rise));
    });
    return body;
  };

  /**
   * Mist density at a world position, 0..1 (to be multiplied by the extinction): the body
   * with its edges eaten away by finer noise. Knobbly cellular detail gives the edge of a
   * heap; finer smoky noise tears the thin parts into wisps.
   */
  const mistAmount = (position: Vec3Node, body: FloatNode): FloatNode => {
    const p = position.add(uniforms.drift);
    const knobs = sample(p, uniforms.mistScaleDetail, vec3(1, 1, 1)).g;
    const wisps = sample(p, uniforms.mistScaleWisp, vec3(1, 0.8, 1)).b;
    const erosion = mix(knobs, wisps, uniforms.mistWisps);
    return clamp(body.sub(erosion.mul(uniforms.mistErosion)).div(float(1).sub(uniforms.mistErosion)), 0, 1);
  };

  const lightSamples = Math.max(1, Math.min(LIGHT_SAMPLES.length, options.lightSamples ?? 2));
  const skySample = options.skySample ?? true;
  // The stretch of ray the samples toward the light stand for, scaled so that fewer samples still reach as far.
  const lightReach = LIGHT_SAMPLES.slice(0, lightSamples).reduce((sum, [, length]) => sum + length, 0);
  const lightScale = LIGHT_SAMPLES.reduce((sum, [, length]) => sum + length, 0) / lightReach;

  /** Henyey-Greenstein phase function, scaled so that scattering the same way in every direction gives 1. */
  const phase = (cosTheta: FloatNode, g: number): FloatNode => {
    const g2 = g * g;
    return float(1 - g2).div(pow(float(1 + g2).sub(cosTheta.mul(2 * g)), 1.5));
  };

  /**
   * How much brighter the mist glows looking along a direction than looking across the light,
   * for light that has scattered once and for light that has scattered more (see mistLight).
   * The same all along a ray: worked out once for it, not at every step.
   */
  const glowToward = (direction: Vec3Node) => {
    // Forward scattering: the mist glows when the camera looks toward the sun. Light that has
    // scattered many times inside the mist fills the shade and has forgotten where it came
    // from, so each later bounce reaches further and glows less (Wrenninge's approximation).
    const toSun = dot(direction, sky.uniforms.sunDirection);
    return { glow: mix(float(1), phase(toSun, 0.55), uniforms.mistForward).toVar(), glowSoft: mix(float(1), phase(toSun, 0.28), uniforms.mistForward).toVar() };
  };

  /** Light scattered toward the camera by a unit of mist at a position, given the ray's glow (from glowToward). */
  const mistLight = (position: Vec3Node, glow: FloatNode, glowSoft: FloatNode, rise: FloatNode): Vec3Node => {
    // Optical depth toward the light: the mist between here and the light dims what reaches here.
    let toLight: FloatNode = float(0);
    for (let i = 0; i < lightSamples; i++) {
      const [distance, length] = LIGHT_SAMPLES[i];
      toLight = toLight.add(mistBodyBelowTop(position.add(vec3(uniforms.lightDirection).mul(distance)), rise).mul(length * lightScale));
    }
    toLight = toLight.mul(uniforms.mistDensity).mul(uniforms.mistShadow);
    // Light from the sky comes from above: the mist overhead shades what lies under it.
    let overhead: FloatNode = float(0);
    if (skySample) overhead = mistBodyBelowTop(position.add(vec3(0, 28, 0)), rise).mul(40).mul(uniforms.mistDensity).mul(uniforms.mistShadow);

    const sunlit = exp(toLight.negate())
      .mul(glow)
      .add(exp(toLight.mul(-0.4)).mul(glowSoft).mul(0.5))
      .add(exp(toLight.mul(-0.16)).mul(0.25))
      .div(1.75);
    const skylit = exp(overhead.mul(-0.6)).mul(0.75).add(0.25);
    // The underside of the mist picks up a little of the forest's green from below.
    const below = float(1).sub(exp(overhead.mul(-0.8)));
    return vec3(uniforms.mistColor).mul(skylit).add(vec3(uniforms.mistSunColor).mul(sunlit)).add(vec3(uniforms.mistGroundColor).mul(below));
  };

  /** What the haze lets through over a distance along a ray from the camera. */
  const hazeTransmittance = (direction: Vec3Node, distance: FloatNode): FloatNode => {
    // Thin haze everywhere: exponential in height, integrated along the ray in closed form.
    const k = direction.y.mul(distance).div(uniforms.hazeFalloff);
    const integral = k.abs().lessThan(1e-3).select(float(1).sub(k.mul(0.5)), float(1).sub(exp(k.negate())).div(k));
    const thin = uniforms.hazeDensity.mul(exp(cameraPosition.y.div(uniforms.hazeFalloff).negate())).mul(distance).mul(integral);
    // The bank across the middle distance. It lies in the valley, below its top: a ray counts
    // the bank by the share of its length below the top, all of it while both ends are under
    // the top, little of it looking down from high above. The top is soft over 180 m.
    const height = cameraPosition.y.add(direction.y.mul(distance));
    const low = min(cameraPosition.y, height);
    const high = max(cameraPosition.y, height);
    const inBank = clamp(uniforms.hazeBankTop.add(90).sub(low).div(high.sub(low).add(180)), 0, 1);
    const bank = uniforms.hazeBankDepth.mul(smoothstep(uniforms.hazeBankStart, uniforms.hazeBankEnd, distance)).mul(inBank);
    // And the long distances (see haze.far in the settings), counted the same way below their
    // own, higher top: seen from high above, the land kilometres off fades less.
    const inFar = clamp(uniforms.hazeFarTop.add(90).sub(low).div(high.sub(low).add(180)), 0, 1);
    const far = uniforms.hazeFarDepth.mul(smoothstep(uniforms.hazeFarStart, uniforms.hazeFarEnd, distance)).mul(inFar);
    return exp(thin.add(bank).add(far).negate());
  };

  /** The colour things fade toward in a direction: the haze glows toward the sun. */
  const hazeColorToward = (direction: Vec3Node): Vec3Node => {
    const horizonward = normalize(vec3(direction.x, max(direction.y, 0.015), direction.z));
    // Close around the sun the haze burns out (see haze.glow in the settings). Eased toward
    // the sun itself, so that looking straight at it the haze turns white but not blinding.
    const close = pow(max(dot(direction, sky.uniforms.sunDirection), 0), uniforms.hazeGlowPower);
    const glow = close.div(close.mul(1.5).add(1));
    return vec3(uniforms.hazeColor).add(vec3(uniforms.hazeSunColor).mul(sky.sunward(horizonward))).add(vec3(uniforms.hazeGlowColor).mul(glow));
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
      const tTop = topReach(float(highestBank)).sub(cameraPosition.y).div(dirY);
      const reachLimit = isSky.select(uniforms.mistMaxDistance, min(surfaceDistance, uniforms.mistMaxDistance));
      const tStart = max(min(tBottom, tTop), 0);
      const tEnd = min(max(tBottom, tTop), reachLimit);
      const marchLength = max(tEnd.sub(tStart), 0);

      const transmittance = float(1).toVar();
      const scattered = vec3(0).toVar();
      const jitter = interleavedGradientNoise(screenCoordinate.xy);
      const hazeColor = hazeColorToward(direction);
      const { glow, glowSoft } = glowToward(direction);
      // Where the step before this one ended, as a share of the march (see below).
      const reached = float(0).toVar();

      If(marchLength.greaterThan(0.5), () => {
        // Steps grow with distance: detail matters most close to the camera. Each step starts
        // where the last one ended, so only its end is worked out.
        Loop(steps, ({ i }) => {
          const u1 = float(i).add(1).div(steps);
          // Held in a variable now: as a plain expression it would read `reached` after it moves on below.
          const t0 = reached.mul(marchLength).toVar();
          const end = pow(u1, 1.6).toVar();
          const t1 = end.mul(marchLength);
          reached.assign(end);
          const stepLength = t1.sub(t0);
          const distance = tStart.add(t0).add(stepLength.mul(jitter));
          const position = cameraPosition.add(direction.mul(distance)).toVar();
          const rise = bankRise(position).toVar();
          const body = mistBodyBelowTop(position, rise);
          If(body.greaterThan(0.002), () => {
            // Where the body is solid its edges are not eaten away: however much the finer
            // noise takes, the mist stays full (see mistAmount), so it need not be read.
            const amount = body.greaterThanEqual(1).select(float(1), mistAmount(position, body));
            If(amount.greaterThan(0.002), () => {
              const stepTransmittance = exp(amount.mul(uniforms.mistDensity).mul(stepLength).negate());
              // The mist is seen through the haze in front of it, like anything else at its distance.
              const light = mix(hazeColor, mistLight(position, glow, glowSoft, rise), hazeTransmittance(direction, distance));
              scattered.addAssign(light.mul(transmittance.mul(float(1).sub(stepTransmittance))));
              transmittance.mulAssign(stepTransmittance);
            });
          });
          // Nothing behind this point can be seen any more.
          If(transmittance.lessThan(0.015), () => {
            Break();
          });
        });
      });
      return vec4(scattered, transmittance);
    })();

  /**
   * How far the scene is from the camera at a point of the screen, along the view, metres:
   * from the depth buffer's value alone, as a perspective camera's depth depends on nothing
   * else (with the ordinary depth buffer the sim draws with, near at 0 and far at 1). The
   * same as the z of getViewPosition, without its matrix product, which smooth() works out
   * 26 times a small pixel.
   */
  const nearTimesFar = uniform(0).onRenderUpdate(() => camera.near * camera.far);
  const farLessNear = uniform(0).onRenderUpdate(() => camera.far - camera.near);
  const far = uniform(0).onRenderUpdate(() => camera.far);
  const viewDepth = (sceneDepth: THREE.TextureNode, uv: THREE.Node<"vec2">): FloatNode =>
    nearTimesFar.div(far.sub(farLessNear.mul(sceneDepth.sample(uv).r))).max(0.001);

  /**
   * The joint bilateral filter the mist is enlarged with (see enlarge): the mist of the 5 by 5
   * pixels of `small` around a point, `texel` apart (in UV), by how near they are and only from
   * those at a similar depth to `centreDepth`, so that the mist behind a pillar does not bleed
   * over the pillar's edge. The averaging also smooths away the grain of the jittered ray steps.
   */
  const bilateral = (small: THREE.TextureNode, sceneDepth: THREE.TextureNode, centreDepth: FloatNode, texel: THREE.Node<"vec2">): Vec4Node => {
    const sum = vec4(0).toVar();
    const weight = float(0).toVar();
    for (let y = -2; y <= 2; y++) {
      for (let x = -2; x <= 2; x++) {
        const spatial = Math.exp(-(x * x + y * y) / (2 * 1.5 * 1.5));
        const uv = screenUV.add(vec2(x, y).mul(texel));
        const difference = viewDepth(sceneDepth, uv).sub(centreDepth).div(centreDepth);
        const w = exp(difference.mul(difference).mul(-160)).mul(spatial);
        sum.addAssign(small.sample(uv).mul(w));
        weight.addAssign(w);
      }
    }
    return sum.div(weight.max(1e-4));
  };

  /**
   * Far off the mist is all soft shapes, while the grain of its jittered steps is at its worst
   * there (long steps, rays grazing the top of the layer): the filter's taps spread further
   * apart, which blurs the grain away and costs nothing.
   */
  const tapSpread = (depth: FloatNode): FloatNode => mix(float(1), float(1.6), smoothstep(700, 2200, depth));

  /** The small mist image put through the filter at its own size, for enlarge. */
  const smooth = (small: THREE.TextureNode, sceneDepth: THREE.TextureNode): Vec4Node =>
    Fn(() => {
      // Read where traceMist read it, at the middle of the small pixel.
      const centreDepth = viewDepth(sceneDepth, screenUV);
      return bilateral(small, sceneDepth, centreDepth, fwidth(screenUV).mul(tapSpread(centreDepth)));
    })();

  /**
   * Enlarges the small mist image to the full frame, through the filter (see bilateral). Run
   * at the full size, its 25 taps read 51 textures a pixel. So it is run at the small size first
   * (smooth), and where the pixel and the four small pixels around it are all at about the same
   * depth, the frame takes a plain enlargement of that: the same mist to within a level or two.
   * Only at the edges of things, where the depth jumps, does a pixel run the filter itself at the
   * full size, as it always did: there it is what keeps the mist of the sky off a pillar's edge,
   * and softens that edge as the frame's antialiasing does.
   */
  const enlarge = (small: THREE.TextureNode, smoothed: THREE.TextureNode, sceneDepth: THREE.TextureNode): Vec4Node =>
    Fn(() => {
      const centreDepth = viewDepth(sceneDepth, screenUV);
      // The middles of the four small pixels around this one, where their mist was traced.
      const size = vec2(textureSize(smoothed) as unknown as THREE.Node<"ivec2">);
      const corner = floor(screenUV.mul(size).sub(0.5)).add(0.5);
      let nearest: FloatNode = centreDepth;
      let furthest: FloatNode = centreDepth;
      for (const [x, y] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const depth = viewDepth(sceneDepth, corner.add(vec2(x, y)).div(size));
        nearest = min(nearest, depth);
        furthest = max(furthest, depth);
      }
      const mist = vec4(0).toVar();
      If(furthest.sub(nearest).lessThan(centreDepth.mul(SMOOTH_DEPTHS)), () => {
        mist.assign(smoothed.sample(screenUV));
      }).Else(() => {
        mist.assign(bilateral(small, sceneDepth, centreDepth, fwidth(screenUV).div(resolutionScale).mul(tapSpread(centreDepth))));
      });
      return mist;
    })();

  /** The mist traced into a small image, once a frame, for apply() and glowSource() both. */
  let small: THREE.TextureNode | null = null;
  const smallMist = (sceneDepth: THREE.TextureNode) => (small ??= rtt(traceMist(sceneDepth), null, null, { type: THREE.HalfFloatType, resolutionScale }));
  /** The small mist image smoothed, once a frame, for apply(). */
  let smoothed: THREE.TextureNode | null = null;
  const smoothedMist = (sceneDepth: THREE.TextureNode) =>
    (smoothed ??= rtt(smooth(smallMist(sceneDepth), sceneDepth), null, null, { type: THREE.HalfFloatType, resolutionScale }));

  /** The scene behind the mist, faded by the haze over its own distance. The sky is left as it is: its colour already stands for the air in front of it. */
  const hazedScene = (sceneColor: THREE.TextureNode, ray: ReturnType<typeof viewRay>): Vec3Node => {
    const { direction, surfaceDistance, isSky } = ray;
    const hazeDistance = isSky.select(float(0), surfaceDistance);
    const through = hazeTransmittance(direction, hazeDistance);
    return mix(hazeColorToward(direction), sceneColor.sample(screenUV).rgb, through);
  };

  /** Scene colour seen through the mist and the haze. */
  const apply = (sceneColor: THREE.TextureNode, sceneDepth: THREE.TextureNode): Vec3Node => {
    const enlarged = enlarge(smallMist(sceneDepth), smoothedMist(sceneDepth), sceneDepth);
    return Fn(() => {
      const ray = viewRay(sceneDepth);
      const aired = hazedScene(sceneColor, ray).mul(enlarged.a).add(enlarged.rgb);
      return options.glow ? aired.add(options.glow({ origin: cameraPosition, direction: ray.direction, length: ray.surfaceDistance })) : aired;
    })();
  };

  /**
   * The same as apply(), but with the small mist image as it is rather than smoothed and
   * enlarged with care at the edges of things: for the bloom, which works at the small image's
   * size and blurs what it takes.
   */
  const glowSource = (sceneColor: THREE.TextureNode, sceneDepth: THREE.TextureNode): Vec3Node =>
    Fn(() => {
      const mist = smallMist(sceneDepth).sample(screenUV);
      return hazedScene(sceneColor, viewRay(sceneDepth)).mul(mist.a).add(mist.rgb);
    })();

  return {
    uniforms,
    apply,
    glowSource,
    /** Moves the mist with the wind. `time` is the world clock in seconds. */
    update(time: number) {
      uniforms.drift.value.set(-mist.wind[0] * time, time * 0.6, -mist.wind[1] * time);
    },
    /** Frees the map of the banks (the noise volume is the caller's). */
    dispose() {
      bankMap?.texture.dispose();
    },
  };
}

export type Fog = ReturnType<typeof createFog>;

/**
 * Where the depths of a pixel and of the four small mist pixels around it differ by less than
 * this share of its own, the mist is a plain enlargement of the smoothed small image (see
 * enlarge in createFog).
 */
const SMOOTH_DEPTHS = 0.05;
/** A bank lifts the mist by less than a hundredth of a metre past this many of its radii: the bank map stops there. */
const BANK_REACH = 3;
/** The bank map's spacing, as a share of the smallest bank's radius: fine enough that the lifts read from it are within about a fifth of a metre of the sums. */
const BANK_SPACING = 1 / 12;
/** The most texels the bank map has along a side. */
const BANK_MAP_LIMIT = 512;

/**
 * A map of how far the banks of mist lift its surface (the sum, over the banks, of each one's
 * rise times exp(-d²/r²) at a distance d from its middle), over the ground they reach, metres.
 * Its outermost texels are left at zero, so that the edge, repeated past the map, reads zero.
 * `x` and `z` are the map's corner and `width` and `depth` its size, metres. Null with no banks.
 */
function createBankMap(banks: readonly (readonly number[])[]) {
  if (banks.length === 0) return null;
  const reach = (bank: readonly number[]) => bank[2] * BANK_REACH;
  const spacing = Math.max(1, Math.min(...banks.map((bank) => bank[2])) * BANK_SPACING);
  let x0 = Math.min(...banks.map((bank) => bank[0] - reach(bank)));
  let z0 = Math.min(...banks.map((bank) => bank[1] - reach(bank)));
  const x1 = Math.max(...banks.map((bank) => bank[0] + reach(bank)));
  const z1 = Math.max(...banks.map((bank) => bank[1] + reach(bank)));
  // One texel of zeros all round the ground the banks reach.
  const step = Math.max(spacing, (x1 - x0) / (BANK_MAP_LIMIT - 2), (z1 - z0) / (BANK_MAP_LIMIT - 2));
  const columns = Math.ceil((x1 - x0) / step) + 2;
  const rows = Math.ceil((z1 - z0) / step) + 2;
  x0 -= step;
  z0 -= step;
  const data = new Uint16Array(columns * rows);
  for (let row = 1; row < rows - 1; row++) {
    for (let column = 1; column < columns - 1; column++) {
      // Each texel holds the lift at its middle, where the GPU reads it exactly.
      const x = x0 + (column + 0.5) * step;
      const z = z0 + (row + 0.5) * step;
      let rise = 0;
      for (const [bx, bz, radius, lift] of banks) rise += lift * Math.exp(-((x - bx) ** 2 + (z - bz) ** 2) / (radius * radius));
      data[row * columns + column] = THREE.DataUtils.toHalfFloat(rise);
    }
  }
  const texture = new THREE.DataTexture(data, columns, rows, THREE.RedFormat, THREE.HalfFloatType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return { texture, x: x0, z: z0, width: columns * step, depth: rows * step };
}

