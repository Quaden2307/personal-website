import * as THREE from "three/webgpu";
import { createFog, type Fog } from "../../atmosphere/fog";
import { createNoise3Volume } from "../../atmosphere/noise";
import { createNoiseVolume } from "../../atmosphere/noiseVolume";
import { createAtmospherePipeline } from "../../atmosphere/pipeline";
import { lightDirection } from "../../atmosphere/settings";
import { createSky } from "../../atmosphere/sky";
import { sunShadowFilter } from "../../atmosphere/sunShadow";
import { LeanShadowNode } from "../../core/shadows";
import type { CollisionField, QualityTier, SimContext, WorldFactory } from "../../core/types";
import { createCollisionField } from "./collision";
import { COURSES } from "./courses";
import { readDistances, readScenery, type Scenery } from "./data";
import { Land } from "./land";
import { atmosphere } from "./look";
import { createLandMaterial, createShade, paintBeds } from "./materials";
import { Plants } from "./plants";
import { createRiver } from "./river";

/** Nothing stands higher than this, metres. */
const CEILING = 900;
/** Half the width of the ground round the camera that takes its shadows from the shadow map, metres; past it the land's own shade does (see shadeByLand). */
const SHADOW_REACH = 720;
const SHADOW_MAP: Record<QualityTier, number> = { low: 0, medium: 2048, high: 4096, ultra: 4096 };
/** Steps along each ray through the dust, and the share of the frame's width it is traced at: it is thin and even, so few will do. */
const DUST: Record<QualityTier, { steps: number; scale: number; light: number }> = {
  low: { steps: 8, scale: 0.34, light: 1 },
  medium: { steps: 12, scale: 0.4, light: 1 },
  high: { steps: 16, scale: 0.5, light: 1 },
  ultra: { steps: 32, scale: 0.6, light: 2 },
};
/** How much further off than usual the land keeps its detail. */
const DETAIL: Record<QualityTier, number> = { low: 0.6, medium: 0.8, high: 1, ultra: 1.5 };

/** Fetches one of the baked files and unpacks it: a server may have unpacked it on the way, so only if it still starts as gzip does. */
async function load(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status}).`);
  const packed = new Uint8Array(await response.arrayBuffer());
  if (packed[0] !== 0x1f || packed[1] !== 0x8b) return packed;
  return new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

/**
 * The canyon: a river gorge through a desert plateau, late in the day. The land is baked by tools/worldgen/canyon into
 * public/sim/canyon/; this module loads it, lights it, and puts its river, its plants and its air in.
 */
const createWorld: WorldFactory = () => {
  let context: SimContext | null = null;
  let land: Land | null = null;
  let river: ReturnType<typeof createRiver> | null = null;
  let plants: Plants | null = null;
  let fog: Fog | null = null;
  let sun: THREE.DirectionalLight | null = null;
  let collision: CollisionField | undefined;
  const toLight = new THREE.Vector3(...lightDirection(atmosphere));
  const forward = new THREE.Vector3();
  const focus = new THREE.Vector3();
  const across = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), toLight).normalize();
  const up = new THREE.Vector3().crossVectors(toLight, across);
  let texel = 0;
  const owned: { dispose(): void }[] = [];
  const added: THREE.Object3D[] = [];

  return {
    id: "canyon",
    name: "Red Canyon",
    spawn: { position: [170, 400, 1900], heading: 0.35 },
    bounds: { center: [0, 0], radius: 2400, ceiling: CEILING },
    bookmarks: [
      { name: "gorge", position: [170, 420, 1900], target: [-180, 250, 700], fov: 60, note: "Up the gorge from the south, as the visit starts" },
      { name: "river", position: [-262, 46, 1330], target: [-225, 60, 760], fov: 62, note: "Low over the river" },
      { name: "rim", position: [-620, 505, 330], target: [200, 190, -120], fov: 58, note: "Over the western rim, across to the sunlit wall" },
      { name: "bridge", position: [560, 205, 1500], target: [760, 180, 1340], fov: 58, note: "Toward the natural bridge" },
      { name: "slot", position: [1130, 215, 540], target: [1085, 235, 200], fov: 62, note: "Into the slot" },
      { name: "sun", position: [520, 470, 560], target: [-700, 300, -500], fov: 56, note: "Toward the sun, across the gorge" },
      { name: "overview", position: [1500, 1250, 2700], target: [0, 150, 100], fov: 48, note: "The whole of it from above" },
    ],

    courses: COURSES,
    // Wind over open rock, under the engine.
    breeze: 0.55,

    get collision() {
      return collision;
    },

    async init(ctx: SimContext) {
      context = ctx;
      const { scene, camera, renderer } = ctx;
      camera.near = 2;
      camera.far = 24000;
      camera.updateProjectionMatrix();
      renderer.toneMapping = THREE.NoToneMapping;

      ctx.reportProgress(0.05, "Loading the canyon");
      const distances = load(ctx.assetUrl("canyon/collision.bin"));
      const scenery: Scenery = readScenery(await load(ctx.assetUrl("canyon/scenery.bin")));
      ctx.reportProgress(0.5, "Cutting the river down");

      const sky = createSky(atmosphere);
      scene.backgroundNode = sky.background();
      sun = new THREE.DirectionalLight(new THREE.Color().setRGB(...atmosphere.sun.color), atmosphere.sun.intensity);
      const size = SHADOW_MAP[ctx.quality];
      if (size > 0) {
        renderer.shadowMap.enabled = true;
        sun.castShadow = true;
        sun.shadow.mapSize.set(size, size);
        texel = (2 * SHADOW_REACH) / size;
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
      scene.add(sun, sun.target, ambient);
      added.push(sun, sun.target, ambient);

      const volume = await createNoise3Volume();
      const painted = paintBeds(ctx.rng("canyon/beds"));
      const shade = createShade(scenery.maps[0], toLight);
      const rock = createLandMaterial({ volume, ...painted }, shade, toLight);
      owned.push(volume, painted.beds, painted.fine, shade.texture, rock);
      land = new Land(scenery, rock, size > 0, DETAIL[ctx.quality]);
      scene.add(land.group);
      river = createRiver(scenery.river, volume, painted.beds, shade, sky, toLight);
      scene.add(river.mesh);
      plants = new Plants(scenery, shade, size > 0, DETAIL[ctx.quality]);
      scene.add(plants.group);
      ctx.reportProgress(0.8, "Raising the dust");

      collision = createCollisionField(readDistances(await distances));

      const noise = await createNoiseVolume(ctx.rng("canyon/dust"));
      const dust = DUST[ctx.quality];
      fog = createFog(atmosphere, sky, noise, camera, { steps: dust.steps, resolutionScale: dust.scale, lightSamples: dust.light, skySample: false });
      owned.push(noise, fog);
      ctx.reportProgress(0.95, "Almost there");
    },

    createPipeline(ctx: SimContext) {
      if (!fog) throw new Error("createPipeline() was called before init().");
      return createAtmospherePipeline(ctx, atmosphere, fog);
    },

    update(_dt: number, time: number) {
      if (!context) return;
      const { camera } = context;
      fog?.update(time);
      land?.update(camera);
      river?.update(time);
      plants?.update(camera);
      if (!sun?.castShadow) return;
      // The shadows follow the camera, a little ahead of it, in whole texels of the map, so that their edges keep still.
      camera.getWorldDirection(forward);
      forward.y = 0;
      if (forward.lengthSq() > 1e-6) forward.normalize();
      focus.copy(camera.position).addScaledVector(forward, SHADOW_REACH * 0.4);
      focus.y = Math.min(focus.y, 320);
      const a = Math.round(focus.dot(across) / texel) * texel;
      const b = Math.round(focus.dot(up) / texel) * texel;
      const c = focus.dot(toLight);
      focus.copy(across).multiplyScalar(a).addScaledVector(up, b).addScaledVector(toLight, c);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(toLight, 2100);
      sun.target.updateMatrixWorld();
    },

    debugInfo: () => ({ ...(land?.info() ?? {}), ...(plants?.info() ?? {}), collision: collision ? "on" : "off" }),

    dispose() {
      for (const object of added) object.removeFromParent();
      added.length = 0;
      land?.dispose();
      land = null;
      river?.dispose();
      river = null;
      plants?.dispose();
      plants = null;
      for (const item of owned) item.dispose();
      owned.length = 0;
      if (context) context.scene.backgroundNode = null;
      fog = null;
      sun = null;
      collision = undefined;
      context = null;
    },
  };
};

export default createWorld;
