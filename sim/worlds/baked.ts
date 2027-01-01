import * as THREE from "three/webgpu";
import { lightDirection, type AtmosphereSettings } from "../atmosphere/settings";
import { sunShadowFilter } from "../atmosphere/sunShadow";
import { LeanShadowNode } from "../core/shadows";
import type { QualityTier, SimContext } from "../core/types";

/** What the worlds baked by tools/worldgen/canyon share, the canyon and the volcano: fetching their files, and their sun. */

/** Half the width of the ground round the camera that takes its shadows from the shadow map, metres; past it the land's own shade does (see shadeByLand in canyon/materials.ts). */
const SHADOW_REACH = 720;
const SHADOW_MAP: Record<QualityTier, number> = { low: 0, medium: 2048, high: 4096, ultra: 4096 };
/** How much further off than usual the land keeps its detail. */
export const DETAIL: Record<QualityTier, number> = { low: 0.6, medium: 0.8, high: 1, ultra: 1.5 };

/** Fetches one of the baked files and unpacks it: a server may have unpacked it on the way, so only if it still starts as gzip does. */
export async function load(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status}).`);
  const packed = new Uint8Array(await response.arrayBuffer());
  if (packed[0] !== 0x1f || packed[1] !== 0x8b) return packed;
  return new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

/** The sun on the land, with its shadows round the camera, and the light of the sky. `highest` is as high as the shadows' middle is ever put, metres. */
export class Sunlight {
  readonly objects: THREE.Object3D[];
  /** Whether anything throws a shadow, at this quality. */
  readonly shadows: boolean;
  readonly toLight: THREE.Vector3;
  private readonly sun: THREE.DirectionalLight;
  private readonly forward = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private readonly across: THREE.Vector3;
  private readonly up: THREE.Vector3;
  private readonly texel: number;

  constructor(ctx: SimContext, atmosphere: AtmosphereSettings, private readonly highest: number) {
    this.toLight = new THREE.Vector3(...lightDirection(atmosphere));
    this.across = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), this.toLight).normalize();
    this.up = new THREE.Vector3().crossVectors(this.toLight, this.across);
    const sun = (this.sun = new THREE.DirectionalLight(new THREE.Color().setRGB(...atmosphere.sun.color), atmosphere.sun.intensity));
    // Where nothing throws a shadow it stays here: only the way it shines counts.
    sun.position.copy(this.toLight);
    const size = SHADOW_MAP[ctx.quality];
    this.shadows = size > 0;
    this.texel = (2 * SHADOW_REACH) / Math.max(1, size);
    if (this.shadows) {
      ctx.renderer.shadowMap.enabled = true;
      sun.castShadow = true;
      sun.shadow.mapSize.set(size, size);
      Object.assign(sun.shadow.camera, { left: -SHADOW_REACH, right: SHADOW_REACH, top: SHADOW_REACH, bottom: -SHADOW_REACH, near: 50, far: 4200 });
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.bias = -0.0006;
      sun.shadow.normalBias = 1.5;
      // three takes a light's own shadow filter and shadow node where they are given (not in its typings).
      const own = sun.shadow as THREE.LightShadow & { filterNode?: typeof sunShadowFilter; shadowNode?: THREE.ShadowNode };
      own.filterNode = sunShadowFilter;
      own.shadowNode = new LeanShadowNode(sun, sun.shadow);
    }
    const ambient = new THREE.HemisphereLight(new THREE.Color().setRGB(...atmosphere.sky.ambient), new THREE.Color().setRGB(...atmosphere.sky.bounce), atmosphere.sky.ambientIntensity);
    this.objects = [sun, sun.target, ambient];
    ctx.scene.add(...this.objects);
  }

  /** The shadows follow the camera, a little ahead of it, in whole texels of the map, so that their edges keep still. */
  follow(camera: THREE.Camera): void {
    if (!this.shadows) return;
    const { sun, forward, focus, across, up, toLight, texel } = this;
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() > 1e-6) forward.normalize();
    focus.copy(camera.position).addScaledVector(forward, SHADOW_REACH * 0.4);
    focus.y = Math.min(focus.y, this.highest);
    const a = Math.round(focus.dot(across) / texel) * texel;
    const b = Math.round(focus.dot(up) / texel) * texel;
    const c = focus.dot(toLight);
    focus.copy(across).multiplyScalar(a).addScaledVector(up, b).addScaledVector(toLight, c);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(toLight, 2100);
    sun.target.updateMatrixWorld();
  }

  dispose(): void {
    for (const object of this.objects) object.removeFromParent();
  }
}
