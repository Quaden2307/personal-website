import * as THREE from "three/webgpu";
import { createFog, type Fog } from "../../atmosphere/fog";
import { createNoise3Volume } from "../../atmosphere/noise";
import { createNoiseVolume } from "../../atmosphere/noiseVolume";
import { createAtmospherePipeline } from "../../atmosphere/pipeline";
import { createSky } from "../../atmosphere/sky";
import type { CollisionField, QualityTier, SimContext, WorldFactory } from "../../core/types";
import { DETAIL, Sunlight, load } from "../baked";
import { createCollisionField } from "../canyon/collision";
import { readDistances, readScenery } from "../canyon/data";
import { Land } from "../canyon/land";
import { createShade, type Shade } from "../canyon/materials";
import { Plants } from "../canyon/plants";
import { createGulls } from "./birds";
import { withBuilt } from "./built";
import { createBuilt } from "./builtView";
import { BOUNDS, COURSES, NAME } from "./courses";
import { CLOSE_CALL, RELICS } from "./explore";
import { atmosphere } from "./look";
import { createRain } from "./rain";
import { KINDS, createRock } from "./rock";
import { createSea, createShore, createSpray, createSwell } from "./sea";
import { createWeather, sunnyAt } from "./weather";

/** The sea's height as it is felt, metres (the bake's: tools/worldgen/ocean/shape.mjs). */
const SEA = 0;
/** Steps along each ray through the spray over the water, the share of the frame's width it is traced at, and how many drops of rain fall round the camera. */
const AIR: Record<QualityTier, { steps: number; scale: number; drops: number }> = {
  low: { steps: 8, scale: 0.34, drops: 500 },
  medium: { steps: 10, scale: 0.4, drops: 1000 },
  high: { steps: 14, scale: 0.5, drops: 1800 },
  ultra: { steps: 28, scale: 0.6, drops: 2600 },
};

/**
 * The ocean: scattered islands with a storm coming over them from the west and a low sun still on those in the east.
 * The land is baked by tools/worldgen/canyon/build.mjs --world ocean into public/sim/ocean/; this module loads it and
 * puts the sea, the weather, what people built and the birds in.
 */
const createWorld: WorldFactory = () => {
  let context: SimContext | null = null;
  let collision: CollisionField | undefined;
  let fog: Fog | null = null;
  let sun: Sunlight | null = null;
  let land: Land | null = null;
  let plants: Plants | null = null;
  let weather: ReturnType<typeof createWeather> | null = null;
  let sea: ReturnType<typeof createSea> | null = null;
  let rain: ReturnType<typeof createRain> | null = null;
  let built: ReturnType<typeof createBuilt> | null = null;
  let gulls: ReturnType<typeof createGulls> | null = null;
  const owned: { dispose(): void }[] = [];

  return {
    id: "ocean",
    name: NAME,
    spawn: { position: [1240, 150, 1560], heading: 0.42 },
    bounds: BOUNDS,
    bookmarks: [
      { name: "overview", position: [1750, 420, 1850], target: [-100, 40, -50], fov: 52, note: "Over the islands from the south-east, the storm beyond them" },
      { name: "arrival", position: [1240, 150, 1560], target: [900, 90, 660], fov: 60, note: "In from the sea, as the visit starts" },
      { name: "sunny", position: [760, 70, -700], target: [1600, 60, -560], fov: 60, note: "Toward the sun, past the second arch" },
      { name: "storm", position: [300, 90, 350], target: [-1000, 120, 120], fov: 62, note: "West, under the front of the storm" },
      { name: "lighthouse", position: [470, 105, -690], target: [305, 112, -960], fov: 56, note: "The lighthouse on its headland" },
      { name: "wreck", position: [120, 34, 1030], target: [-95, 14, 1145], fov: 60, note: "The steamer in two halves on the reef" },
      { name: "harbour", position: [650, 42, 470], target: [890, 14, 660], fov: 58, note: "Over the harbour wall to the village" },
      { name: "cave", position: [-540, 24, 720], target: [-690, 24, 480], fov: 62, note: "Into the sea cave by its southern mouth" },
      { name: "skylight", position: [-905, 14, 222], target: [-962, 46, 100], fov: 74, note: "In the sea cave, where its roof has fallen in" },
      { name: "arch", position: [1390, 16, 470], target: [1500, 40, 240], fov: 62, note: "Low over the swell to the first arch" },
    ],

    courses: COURSES,
    relics: RELICS,
    closeCall: CLOSE_CALL,
    // The wind off the sea.
    breeze: 1,

    get collision() {
      return collision;
    },
    sunlight: sunnyAt,
    sea: SEA,

    async init(ctx: SimContext) {
      context = ctx;
      const { scene, camera, renderer } = ctx;
      camera.near = 2;
      camera.far = 24000;
      camera.updateProjectionMatrix();
      renderer.toneMapping = THREE.NoToneMapping;

      ctx.reportProgress(0.05, "Loading the islands");
      const baked = load(ctx.assetUrl("ocean/collision.bin"));
      const scenery = readScenery(await load(ctx.assetUrl("ocean/scenery.bin")));
      const distances = readDistances(await baked);
      ctx.reportProgress(0.5, "Filling the sea");

      const sky = createSky(atmosphere);
      const volume = await createNoise3Volume();
      weather = createWeather(sky, volume);
      scene.backgroundNode = weather.background();
      sun = new Sunlight(ctx, atmosphere, 300);
      const { toLight, shadows } = sun;
      const shade: Shade = { ...createShade(scenery.maps[0], toLight), open: weather.sunny };
      const rock = createRock(volume, shade, toLight);
      land = new Land(scenery, rock, shadows, DETAIL[ctx.quality]);
      plants = new Plants(scenery, shade, shadows, DETAIL[ctx.quality], KINDS);
      built = createBuilt(volume, shade, shadows);
      // Everything that stands in the water, without the water.
      const solid = withBuilt(createCollisionField(distances, -1000));
      const shore = createShore(solid);
      sea = createSea(volume, shade, sky, weather, shore, createSwell(weather.clock, shore));
      const spray = createSpray(solid, weather, volume, ctx.rng("ocean/spray"));
      rain = createRain(weather, volume, AIR[ctx.quality].drops, ctx.rng("ocean/rain"), solid);
      gulls = createGulls(weather, ctx.rng("ocean/gulls"));
      owned.push(volume, shade.texture, rock, shore.texture, spray);
      scene.add(land.group, plants.group, built.group, sea.mesh, spray.mesh, rain.group, gulls.mesh);
      collision = withBuilt(createCollisionField(distances, SEA));
      ctx.reportProgress(0.8, "Calling up the storm");

      const noise = await createNoiseVolume(ctx.rng("ocean/spray in the air"));
      const air = AIR[ctx.quality];
      fog = createFog(atmosphere, sky, noise, camera, { steps: air.steps, resolutionScale: air.scale, lightSamples: 1, skySample: false });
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
      weather?.update(time);
      fog?.update(time);
      land?.update(camera);
      plants?.update(camera);
      built?.update(time);
      sea?.update(camera);
      rain?.update(camera);
      gulls?.update(time);
      sun?.follow(camera);
    },

    debugInfo: () => ({ ...(land?.info() ?? {}), ...(plants?.info() ?? {}), collision: collision ? "on" : "off" }),

    dispose() {
      for (const part of [sun, land, plants, built, sea, rain, gulls, ...owned]) part?.dispose();
      owned.length = 0;
      if (context) context.scene.backgroundNode = null;
      land = plants = built = sea = rain = gulls = weather = fog = sun = context = null;
      collision = undefined;
    },
  };
};

export default createWorld;
