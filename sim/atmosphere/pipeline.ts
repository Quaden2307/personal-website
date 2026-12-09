import * as THREE from "three/webgpu";
import { dot, float, max, mix, pass, pow, renderOutput, uniform, vec3, vec4 } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import type { FramePipeline, SimContext } from "../core/types";
import type { Fog } from "./fog";
import type { AtmosphereSettings } from "./settings";
import type { SunShafts } from "./shafts";

type Vec3Node = THREE.Node<"vec3">;

const TONE_MAPPING = {
  agx: THREE.AgXToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  neutral: THREE.NeutralToneMapping,
} as const;

/**
 * The frame, start to finish: draw the scene, lay the mist and haze over it,
 * let the brightest parts bloom, add the sun's shafts where the world has any
 * (see shafts.ts), tone-map, then grade toward the look of the reference photos.
 */
export function createAtmospherePipeline(ctx: SimContext, settings: AtmosphereSettings, fog: Fog, shafts?: SunShafts): FramePipeline {
  const pipeline = new THREE.RenderPipeline(ctx.renderer);
  const scenePass = pass(ctx.scene, ctx.camera);
  // Only the resolved colour is read after the scene is drawn, so the multisampled colour need
  // not be written out to memory: on tile-based GPUs (Apple's) it then stays on the chip. The
  // multisampled depth is kept, as the mist reads it.
  scenePass.renderTarget.storeMultisampledColorBuffer = false;
  const sceneColor = scenePass.getTextureNode("output");
  const sceneDepth = scenePass.getTextureNode("depth");

  const exposure = uniform(settings.grade.exposure);
  const contrast = uniform(settings.grade.contrast);
  const saturation = uniform(settings.grade.saturation);
  const tint = uniform(new THREE.Vector3(...settings.grade.tint));
  const lift = uniform(settings.grade.lift);
  const bloomStrength = uniform(settings.grade.bloom);

  const aired = fog.apply(sceneColor, sceneDepth);
  // Bloom from the sky and the sunlit mist only: the threshold is above anything on the ground.
  // It takes the scene through the mist as fog.glowSource gives it, which is cheaper than the
  // finished frame and as good for a glow worked out at half size and blurred.
  const glare = bloom(vec4(fog.glowSource(sceneColor, sceneDepth), 1), 1, 0.7, 1.4);
  const bloomed: Vec3Node = aired.add(glare.rgb.mul(bloomStrength));
  const lit: Vec3Node = (shafts ? bloomed.add(shafts.apply(sceneDepth)) : bloomed).mul(exposure);

  // Tone mapping here, by hand, so that the grade can follow it.
  const mapped = renderOutput(vec4(lit, 1), TONE_MAPPING[settings.grade.toneMapping], THREE.LinearSRGBColorSpace).rgb;

  // Grade, on display-referred values in 0..1.
  const luma = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
  const saturated = mix(vec3(luma), mapped, saturation);
  const contrasted = pow(max(saturated, 0).div(0.5), vec3(contrast)).mul(0.5);
  const lifted = mix(vec3(lift), vec3(1), contrasted);
  const graded = max(lifted.mul(tint), 0);

  pipeline.outputColorTransform = false;
  pipeline.outputNode = renderOutput(vec4(graded, 1), THREE.NoToneMapping, THREE.SRGBColorSpace);

  return {
    render() {
      pipeline.render();
    },
    dispose() {
      pipeline.dispose();
    },
  };
}
