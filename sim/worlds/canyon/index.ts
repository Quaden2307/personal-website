import * as THREE from "three/webgpu";
import { createFog, type Fog } from "../../atmosphere/fog";
import { createNoise3Volume } from "../../atmosphere/noise";
import { createNoiseVolume } from "../../atmosphere/noiseVolume";
import { createAtmospherePipeline } from "../../atmosphere/pipeline";
import { createSky } from "../../atmosphere/sky";
import type { CollisionField, QualityTier, SimContext, WorldFactory } from "../../core/types";
import { DETAIL, Sunlight, load } from "../baked";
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
/** Steps along each ray through the dust, and the share of the frame's width it is traced at: it is thin and even, so few will do. */
const DUST: Record<QualityTier, { steps: number; scale: number; light: number }> = {
  low: { steps: 8, scale: 0.34, light: 1 },
  medium: { steps: 12, scale: 0.4, light: 1 },
  high: { steps: 16, scale: 0.5, light: 1 },
  ultra: { steps: 32, scale: 0.6, light: 2 },
};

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
  let sun: Sunlight | null = null;
  let collision: CollisionField | undefined;
  const owned: { dispose(): void }[] = [];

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
      sun = new Sunlight(ctx, atmosphere, 320);
      const { toLight, shadows } = sun;

      const volume = await createNoise3Volume();
      const painted = paintBeds(ctx.rng("canyon/beds"));
      const shade = createShade(scenery.maps[0], toLight);
      const rock = createLandMaterial({ volume, ...painted }, shade, toLight);
      owned.push(volume, painted.beds, painted.fine, shade.texture, rock);
      land = new Land(scenery, rock, shadows, DETAIL[ctx.quality]);
      scene.add(land.group);
      river = createRiver(scenery.river, volume, painted.beds, shade, sky, toLight);
      scene.add(river.mesh);
      plants = new Plants(scenery, shade, shadows, DETAIL[ctx.quality]);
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
      sun?.follow(camera);
    },

    debugInfo: () => ({ ...(land?.info() ?? {}), ...(plants?.info() ?? {}), collision: collision ? "on" : "off" }),

    dispose() {
      sun?.dispose();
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
