import * as THREE from "three/webgpu";
import { createFog, type Fog } from "../../atmosphere/fog";
import { createNoise3Volume } from "../../atmosphere/noise";
import { createNoiseVolume } from "../../atmosphere/noiseVolume";
import { createAtmospherePipeline } from "../../atmosphere/pipeline";
import { createSky } from "../../atmosphere/sky";
import type { CollisionField, QualityTier, SimContext, WorldFactory } from "../../core/types";
import { DETAIL, Sunlight, load } from "../baked";
import { createCollisionField } from "../canyon/collision";
import { readDistances, readScenery, type HeightMap } from "../canyon/data";
import { Land } from "../canyon/land";
import { createShade } from "../canyon/materials";
import { Plants } from "../canyon/plants";
import { createEmbers, createSmoke, type Vent } from "../volcano/smoke";
import { createAurora } from "./aurora";
import { BOUNDS, COURSES, NAME } from "./courses";
import { CLOSE_CALL, RELICS } from "./explore";
import { KINDS, createIce } from "./ice";
import { createLake } from "./lake";
import { atmosphere, palette } from "./look";

/** The height of the frozen lake, as it is drawn and as it is felt, metres (the bake's: tools/worldgen/glacier/shape.mjs). */
const LAKE = 8;
/** Steps along each ray through the cold air, the share of the frame's width it is traced at, and how many flakes drift round the camera. */
const AIR: Record<QualityTier, { steps: number; scale: number; flakes: number }> = {
  low: { steps: 8, scale: 0.34, flakes: 300 },
  medium: { steps: 10, scale: 0.4, flakes: 600 },
  high: { steps: 14, scale: 0.5, flakes: 1100 },
  ultra: { steps: 28, scale: 0.6, flakes: 1800 },
};
/** Snow blows off crests higher than this (m), and off no two nearer to each other than that. */
const PLUMES = { above: 455, apart: 330, most: 26 } as const;

/** The places snow is blown off: the highest first, as the map of heights has them. */
function crests({ half, count, heights }: HeightMap): Vent[] {
  const cell = (2 * half) / count;
  const found: { x: number; z: number; y: number }[] = [];
  for (let k = 2; k < count - 2; k += 2)
    for (let i = 2; i < count - 2; i += 2) {
      const y = heights[k * count + i];
      const [x, z] = [(i + 0.5) * cell - half, (k + 0.5) * cell - half];
      if (y > PLUMES.above && Math.hypot(x, z) < 3000) found.push({ x, z, y });
    }
  found.sort((a, b) => b.y - a.y);
  const kept: typeof found = [];
  for (const spot of found) {
    if (kept.length === PLUMES.most) break;
    if (kept.every((other) => Math.hypot(other.x - spot.x, other.z - spot.z) > PLUMES.apart)) kept.push(spot);
  }
  return kept.map(({ x, y, z }) => ({ at: [x + 10, y - 4, z], spread: 26, from: 9, to: 62, climb: 26, life: 15, puffs: 15, drift: [330, 50], thick: 0.34, white: 1, glow: 0 }));
}

/**
 * The glacier: a river of ice between black peaks on a clear night, with the moon on it and the aurora over it.
 * The land is baked by tools/worldgen/canyon/build.mjs --world glacier into public/sim/glacier/; this module loads it
 * and puts the sky, the frozen lake and the blown snow in.
 */
const createWorld: WorldFactory = () => {
  let context: SimContext | null = null;
  let collision: CollisionField | undefined;
  let fog: Fog | null = null;
  let moon: Sunlight | null = null;
  let land: Land | null = null;
  let plants: Plants | null = null;
  let aurora: ReturnType<typeof createAurora> | null = null;
  let plumes: ReturnType<typeof createSmoke> | null = null;
  let flakes: ReturnType<typeof createEmbers> | null = null;
  const owned: { dispose(): void }[] = [];

  return {
    id: "glacier",
    name: NAME,
    spawn: { position: [420, 150, 1960], heading: 0.28 },
    bounds: BOUNDS,
    bookmarks: [
      { name: "overview", position: [330, 400, 2250], target: [-20, 170, 300], fov: 56, note: "Up the river of ice from over the lake, the aurora beyond it" },
      { name: "arrival", position: [420, 150, 1960], target: [60, 110, 800], fov: 60, note: "In over the lake, as the visit starts" },
      { name: "lake", position: [520, 30, 1830], target: [-60, 46, 1180], fov: 60, note: "Low over the lake to the cliff the ice ends in" },
      { name: "arch", position: [430, 34, 1850], target: [330, 44, 1610], fov: 62, note: "Toward the berg with a hole through it" },
      { name: "mouth", position: [-290, 40, 1260], target: [-250, 40, 1000], fov: 62, note: "Into the ice cave from the lake" },
      { name: "cave", position: [-205, 44, 860], target: [-120, 56, 640], fov: 72, note: "In the cave, by the first shaft in its roof" },
      { name: "crevasse", position: [102, 100, 200], target: [30, 128, -60], fov: 68, note: "Up the crevasse from the cave's upper end" },
      { name: "seracs", position: [300, 150, 940], target: [520, 250, 480], fov: 62, note: "Under the ice that hangs off the east wall" },
      { name: "icefall", position: [-60, 300, 160], target: [40, 250, -420], fov: 60, note: "The icefall from below" },
      { name: "snowfield", position: [-150, 470, -1500], target: [60, 300, -300], fov: 58, note: "Down the river from the snowfield it comes from" },
      { name: "dark", position: [-330, 230, 420], target: [-700, 260, -250], fov: 62, note: "The darkest place flown: the west wall, in its own shadow" },
    ],

    courses: COURSES,
    relics: RELICS,
    closeCall: CLOSE_CALL,
    // Wind over the ice.
    breeze: 1,
    // And the ice itself.
    creaks: 11,
    // The waiting rings' blue is the ice's own: here they are as pale as the moon, and solid.
    rings: { waiting: [1.15, 1.25, 1.5], solid: 0.55 },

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

      ctx.reportProgress(0.05, "Loading the glacier");
      const baked = load(ctx.assetUrl("glacier/collision.bin"));
      const scenery = readScenery(await load(ctx.assetUrl("glacier/scenery.bin")));
      const distances = readDistances(await baked);
      ctx.reportProgress(0.5, "Freezing the lake");

      const sky = createSky(atmosphere);
      const volume = await createNoise3Volume();
      aurora = createAurora(sky, volume);
      scene.backgroundNode = aurora.background();
      moon = new Sunlight(ctx, atmosphere, 420);
      const { toLight, shadows } = moon;
      const shade = createShade(scenery.maps[0], toLight);
      const ice = createIce(volume, shade, toLight, aurora);
      land = new Land(scenery, ice, shadows, DETAIL[ctx.quality]);
      plants = new Plants(scenery, shade, shadows, DETAIL[ctx.quality], KINDS);
      const lake = createLake(LAKE, volume, shade, sky, aurora);
      plumes = createSmoke(crests(scenery.maps[0]), volume, ctx.rng("glacier/plumes"), { smoke: palette.plume, steam: palette.blown, sun: atmosphere.sun.color });
      flakes = createEmbers(AIR[ctx.quality].flakes, ctx.rng("glacier/flakes"), [0.55, 0.66, 0.8], (x, z) => shade.at(x, z).y);
      owned.push(volume, shade.texture, ice, lake);
      scene.add(land.group, plants.group, lake.mesh, plumes.mesh, flakes.mesh);
      collision = createCollisionField(distances, LAKE);
      ctx.reportProgress(0.8, "Lighting the sky");

      const noise = await createNoiseVolume(ctx.rng("glacier/cold air"));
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
      aurora?.update(time);
      fog?.update(time);
      land?.update(camera);
      plants?.update(camera);
      plumes?.update(time);
      flakes?.update(time, 0);
      moon?.follow(camera);
    },

    debugInfo: () => ({ ...(land?.info() ?? {}), ...(plants?.info() ?? {}), collision: collision ? "on" : "off" }),

    dispose() {
      for (const part of [moon, land, plants, plumes, flakes, ...owned]) part?.dispose();
      owned.length = 0;
      if (context) context.scene.backgroundNode = null;
      land = plants = aurora = plumes = flakes = fog = moon = context = null;
      collision = undefined;
    },
  };
};

export default createWorld;
