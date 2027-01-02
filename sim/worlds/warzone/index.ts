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
import { createShade } from "../canyon/materials";
import { Plants } from "../canyon/plants";
import { withBuilt } from "../ocean/built";
import { createSea, createShore, createSpray, createSwell } from "../ocean/sea";
import type { Weather } from "../ocean/weather";
import { createEmbers, createSmoke } from "../volcano/smoke";
import { BATTLE, BOUNDS, COURSES, NAME } from "./courses";
import { CLOSE_CALL, RELICS } from "./explore";
import { SMOKES, createFires, inTheAir, throughAir } from "./fires";
import { KINDS, createGround } from "./ground";
import { FIRES, atmosphere, palette } from "./look";
import { FLEET } from "./ships";
import { createShips } from "./shipsView";
import { createBattleSky } from "./sky";

/** The sea's height as it is felt, metres (the bake's: tools/worldgen/warzone/shape.mjs). */
const SEA = 0;
/** Steps along each ray through the smoke over the water, the share of the frame's width it is traced at, and how many sparks and flakes of ash drift round the camera. */
const AIR: Record<QualityTier, { steps: number; scale: number; ash: number }> = {
  low: { steps: 8, scale: 0.34, ash: 200 },
  medium: { steps: 10, scale: 0.4, ash: 450 },
  high: { steps: 11, scale: 0.5, ash: 800 },
  ultra: { steps: 28, scale: 0.6, ash: 1300 },
};

/**
 * The warzone: a made-up sea battle of the 1940s in a wide sound between green islands, at last light. The land is
 * baked by tools/worldgen/canyon/build.mjs --world warzone into public/sim/warzone/; this module loads it and puts the
 * sea, the sky, the fleet, the fires and their smoke in. What is fired is drawn with the courses' hazards
 * (sim/flight/battleView.ts).
 */
const createWorld: WorldFactory = () => {
  let context: SimContext | null = null;
  let collision: CollisionField | undefined;
  let fog: Fog | null = null;
  let sun: Sunlight | null = null;
  let land: Land | null = null;
  let plants: Plants | null = null;
  let weather: Weather | null = null;
  let sea: ReturnType<typeof createSea> | null = null;
  let ships: ReturnType<typeof createShips> | null = null;
  let smokeDepth: THREE.Mesh | null = null;
  let fires: ReturnType<typeof createFires> | null = null;
  let smoke: ReturnType<typeof createSmoke> | null = null;
  let ash: ReturnType<typeof createEmbers> | null = null;
  const owned: { dispose(): void }[] = [];

  return {
    id: "warzone",
    name: NAME,
    spawn: { position: [310, 120, 1980], heading: 0.14 },
    bounds: BOUNDS,
    bookmarks: [
      { name: "overview", position: [760, 330, 1900], target: [-60, 20, 100], fov: 54, note: "Over the sound from the south-east, the battle line and the wreck beyond it" },
      { name: "arrival", position: [310, 120, 1980], target: [150, 60, 900], fov: 60, note: "In from the sea, as the visit starts" },
      { name: "lane", position: [20, 30, 1180], target: [-10, 34, 300], fov: 62, note: "Up the lane between the two lines" },
      { name: "line", position: [-20, 46, 700], target: [-190, 30, 900], fov: 58, note: "A battleship of the line from her quarter" },
      { name: "carrier", position: [-880, 84, 1010], target: [-1060, 32, 680], fov: 58, note: "The carrier from off her stern" },
      { name: "hangar", position: [-1060, 22, 866], target: [-1060, 23, 500], fov: 68, note: "In at the stern end of her hangar" },
      { name: "wreck", position: [-470, 40, -180], target: [-640, 30, -430], fov: 60, note: "The wreck on the reef, and the hole through her" },
      { name: "flagship", position: [-170, 60, -950], target: [250, 42, -1230], fov: 58, note: "The flagship off her port bow" },
      { name: "barrels", position: [70, 15, -1165], target: [380, 30, -1172], fov: 66, note: "Along the flagship's side, under her guns" },
      { name: "pickets", position: [520, 90, 1660], target: [960, 60, 1050], fov: 60, note: "Destroyers and balloons off the ring of low islands" },
      { name: "atoll", position: [1420, 60, 1500], target: [1120, 4, 700], fov: 62, note: "Over the reef into the lagoon" },
      { name: "arch", position: [-1420, 24, 1200], target: [-1500, 40, 980], fov: 62, note: "Toward the western arch" },
    ],

    courses: COURSES,
    battle: BATTLE,
    relics: RELICS,
    closeCall: CLOSE_CALL,
    // Guns beyond the islands, every ten seconds or so.
    guns: 10,
    // The wind off the sea.
    breeze: 1,

    get collision() {
      return collision;
    },
    sea: SEA,

    async init(ctx: SimContext) {
      context = ctx;
      const { scene, camera, renderer } = ctx;
      camera.near = 2;
      camera.far = 24000;
      camera.updateProjectionMatrix();
      renderer.toneMapping = THREE.NoToneMapping;

      ctx.reportProgress(0.05, "Loading the islands");
      const baked = load(ctx.assetUrl("warzone/collision.bin"));
      const scenery = readScenery(await load(ctx.assetUrl("warzone/scenery.bin")));
      const distances = readDistances(await baked);
      ctx.reportProgress(0.5, "Sounding the lagoon");

      const sky = createSky(atmosphere);
      const volume = await createNoise3Volume();
      weather = createBattleSky(sky, volume);
      scene.backgroundNode = weather.background();
      sun = new Sunlight(ctx, atmosphere, 300);
      const { toLight, shadows } = sun;
      const shade = createShade(scenery.maps[0], toLight);
      const ground = createGround(volume, shade, toLight);
      land = new Land(scenery, ground, shadows, DETAIL[ctx.quality]);
      plants = new Plants(scenery, shade, shadows, DETAIL[ctx.quality], KINDS);
      ships = createShips(volume, shade, shadows);
      // Everything that stands in the water, without the water.
      const solid = withBuilt(createCollisionField(distances, -1000), FLEET);
      const shore = createShore(solid, true);
      const look = { atmosphere, palette, shelf: 11 };
      sea = createSea(volume, shade, sky, weather, shore, createSwell(weather.clock, shore), look);
      const spray = createSpray(solid, weather, volume, ctx.rng("warzone/spray"), look);
      smoke = createSmoke(SMOKES, volume, ctx.rng("warzone/smoke"), { smoke: palette.oil, steam: palette.powder, sun: atmosphere.sun.color, air: throughAir });
      smokeDepth = inTheAir(smoke.mesh);
      fires = createFires(volume, ctx.rng("warzone/fires"));
      ash = createEmbers(AIR[ctx.quality].ash, ctx.rng("warzone/ash"), [0.07, 0.06, 0.065]);
      owned.push(volume, shade.texture, ground, shore.texture, spray);
      scene.add(land.group, plants.group, ships.mesh, sea.mesh, spray.mesh, smoke.mesh, smokeDepth, fires.mesh, ash.mesh);
      collision = withBuilt(createCollisionField(distances, SEA), FLEET);
      ctx.reportProgress(0.8, "Lighting the fires");

      const noise = await createNoiseVolume(ctx.rng("warzone/smoke in the air"));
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
      ships?.update(time);
      sea?.update(camera);
      smoke?.update(time);
      fires?.update(time);
      // Sparks among the ash near a fire.
      let warmth = 0;
      for (const { at } of FIRES) warmth = Math.max(warmth, 1 - Math.hypot(camera.position.x - at[0], camera.position.y - at[1], camera.position.z - at[2]) / 420);
      ash?.update(time, Math.max(0, warmth));
      sun?.follow(camera);
    },

    debugInfo: () => ({ ...(land?.info() ?? {}), ...(plants?.info() ?? {}), collision: collision ? "on" : "off" }),

    dispose() {
      for (const part of [sun, land, plants, ships, sea, smoke, fires, ash, ...owned]) part?.dispose();
      owned.length = 0;
      smokeDepth?.removeFromParent();
      (smokeDepth?.material as THREE.Material | undefined)?.dispose();
      if (context) context.scene.backgroundNode = null;
      land = plants = ships = sea = smoke = smokeDepth = fires = ash = weather = fog = sun = context = null;
      collision = undefined;
    },
  };
};

export default createWorld;
