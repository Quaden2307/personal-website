import * as THREE from "three/webgpu";
import { Fn, If, Loop, exp, float, getViewPosition, interleavedGradientNoise, max, mix, rtt, screenCoordinate, screenSize, screenUV, smoothstep, step, uniform, vec2, vec3, vec4 } from "three/tsl";
import { noise3 } from "./noise";
import type { Sky } from "./sky";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

/**
 * Shafts of sunlight: when the sun is seen through a gap in something dark, such as the arch of
 * Tianmen's gate, the hazy air between the gap and the eye lights up in streaks that fan out from it,
 * broken by whatever stands in the way, as in the photo of the gate. The scene's own haze knows nothing
 * of what shades it, so this is worked out on the finished image instead, as games do it (Mitchell,
 * "Volumetric Light Scattering as a Post-Process", GPU Gems 3): first the sky that shows near the sun,
 * in a small image, then for every pixel the sum of that image along the line from the pixel toward
 * the sun, each step counting a little less than the one before. A pixel whose line passes through the
 * gap gathers light; one whose line crosses rock, a tree or a person gathers less, which is the dark
 * streak behind it.
 *
 * The world says when the shafts show (`strength`), so that they come only where it wants them: the
 * sun seen in open sky needs none, and every view that does not look through such a gap stays as it was.
 */

export interface SunShaftOptions {
  /** How strongly the shafts show from where the camera is, 0 to 1, asked once a frame. At 0 the sum is skipped. */
  strength(camera: THREE.Camera): number;
  /**
   * How far the light is broken into beams (see BEAMS), 0 to 1, asked once a frame: 1 where the sun is seen
   * through a gap small on the screen, 0 where the gap fills the view and the sun stands in open sky, where
   * beams all round it would look like a camera's starburst rather than light in the air.
   */
  beams(camera: THREE.Camera): number;
  /** The light of the shafts at their brightest, in linear RGB. */
  colour: readonly [number, number, number];
}

/**
 * The small images are this share of the frame's width and height: the shafts are soft, and a quarter
 * of the pixels draws them as well as all of them would.
 */
const SCALE = 0.5;
/** Steps along each pixel's line toward the sun. */
const STEPS = 40;
/** Each step counts this much of the one before it, so light from far along the line counts less. */
const DECAY = 0.965;
/**
 * How tightly the sky that sends shafts gathers round the sun: its light falls to half about 9 degrees
 * from it and to a tenth about 16 degrees off, which on the plaza is the arch's whole opening.
 */
const GATHER = 55;
/**
 * The shafts are not all alike: the ragged rim of the gap, the leaves at its foot and the haze itself
 * break the light into brighter and fainter beams. Round the sun the light gathered is varied by a
 * noise along the angle, about this many beams' worth to a turn, and by up to this much either way,
 * from a little way out from the sun (near it everything is bright).
 */
const BEAMS = 5;
const BEAM_DEPTH = 0.65;
/**
 * The shafts fade with how far a pixel is from the sun on the screen, to half at this share of the
 * frame's height: farther out the light they would add only washes the scene in gold. Above the sun
 * they are fainter still, by up to UPWARD: in the photo the light pours down out of the arch toward the
 * stairs, and the rock over the opening stays clear.
 */
const REACH = 0.24;
const UPWARD = 0.55;

export function createSunShafts(camera: THREE.PerspectiveCamera, sky: Sky, options: SunShaftOptions) {
  const cameraWorld = uniform(camera.matrixWorld);
  const projectionInverse = uniform(camera.projectionMatrixInverse);
  const colour = vec3(...options.colour);

  // Where the sun stands on the screen (x across, y down, 0 to 1 over the frame) and how strongly the
  // shafts show, worked out once a frame. Behind the camera there are none.
  const toSun = new THREE.Vector3();
  const sunPlace = new THREE.Vector2(0.5, 0.5);
  let shown = 0;
  let broken = 0;
  const lookAgain = () => {
    toSun.copy(sky.uniforms.sunDirection.value).transformDirection(camera.matrixWorldInverse);
    if (toSun.z > -0.05) {
      shown = 0;
      return;
    }
    toSun.multiplyScalar(1000).applyMatrix4(camera.projectionMatrix);
    sunPlace.set(toSun.x * 0.5 + 0.5, 0.5 - toSun.y * 0.5);
    shown = options.strength(camera);
    broken = options.beams(camera);
  };
  // Each of the two small images is drawn with the camera as it stands for this frame, and either may be
  // drawn first: each of these works the numbers out afresh, which costs next to nothing.
  const sun = uniform(sunPlace).onRenderUpdate(() => {
    lookAgain();
    return sunPlace;
  });
  const strength = uniform(0).onRenderUpdate(() => {
    lookAgain();
    return shown;
  });
  const beams = uniform(0).onRenderUpdate(() => {
    lookAgain();
    return broken;
  });

  /** The sky near the sun as the frame shows it, between whatever stands against it: 0 to 1. */
  const source = (sceneDepth: THREE.TextureNode): FloatNode =>
    Fn(() => {
      const near = float(0).toVar();
      If(strength.greaterThan(0), () => {
        const depth = sceneDepth.sample(screenUV).r;
        const view = getViewPosition(screenUV, float(0.5), projectionInverse);
        const direction = cameraWorld.mul(vec4(view, 0)).xyz.normalize();
        near.assign(exp(direction.dot(sky.uniforms.sunDirection).sub(1).mul(GATHER)).mul(step(1, depth)));
      });
      return near;
    })();

  let small: THREE.TextureNode | null = null;
  let summed: THREE.TextureNode | null = null;

  /** The light the shafts add to the frame, in linear RGB. */
  const apply = (sceneDepth: THREE.TextureNode): Vec3Node => {
    small ??= rtt(vec4(source(sceneDepth), 0, 0, 1), null, null, { type: THREE.HalfFloatType, resolutionScale: SCALE });
    const sky = small;
    summed ??= rtt(
      Fn(() => {
        const gathered = float(0).toVar();
        If(strength.greaterThan(0), () => {
          const toward = sun.sub(screenUV);
          // Each pixel starts its steps a little way along of its own, so the steps do not show as rings.
          const start = interleavedGradientNoise(screenCoordinate.xy);
          const weight = float(1).toVar();
          Loop(STEPS, ({ i }) => {
            const at = screenUV.add(toward.mul(float(i).add(start).div(STEPS)));
            // Off the frame there is nothing to gather.
            const onFrame = step(0, at.x).mul(step(at.x, 1)).mul(step(0, at.y)).mul(step(at.y, 1));
            gathered.addAssign(sky.sample(at).r.mul(onFrame).mul(weight));
            weight.mulAssign(DECAY);
          });
          // Which beam the pixel is in: the noise read round a circle, so that it closes on itself all the way round.
          const offset = screenUV.sub(sun).mul(vec2(screenSize.x.div(screenSize.y), 1));
          const out = offset.length();
          const round = offset.div(max(out, 1e-4));
          const n = noise3(vec3(round.mul(BEAMS), 7.3))
            .mul(0.75)
            .add(noise3(vec3(round.mul(BEAMS * 2.7), 2.1)).mul(0.25));
          const beam = mix(float(1), smoothstep(-0.35, 0.45, n).mul(2 * BEAM_DEPTH).add(1 - BEAM_DEPTH), smoothstep(0.02, 0.14, out).mul(beams));
          const fade = float(1).div(out.div(REACH).pow(2).add(1)).mul(max(round.y.negate(), 0).mul(-UPWARD).add(1));
          gathered.mulAssign(beam.mul(fade).mul(strength).div(STEPS));
        });
        return vec4(gathered, 0, 0, 1);
      })(),
      null,
      null,
      { type: THREE.HalfFloatType, resolutionScale: SCALE },
    );
    return colour.mul(max(summed.sample(screenUV).r, 0));
  };

  return { apply };
}

export type SunShafts = ReturnType<typeof createSunShafts>;
