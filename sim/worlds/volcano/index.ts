import * as THREE from "three/webgpu";
import { Fn, normalWorldGeometry, normalize, smoothstep, uniform, vec3 } from "three/tsl";
import { createFog, type Fog } from "../../atmosphere/fog";
import { createNoise3Volume, volumeNoise } from "../../atmosphere/noise";
import { createNoiseVolume } from "../../atmosphere/noiseVolume";
import { createAtmospherePipeline } from "../../atmosphere/pipeline";
import { createSky, type Sky } from "../../atmosphere/sky";
import type { CollisionField, QualityTier, SimContext, WorldFactory } from "../../core/types";
import { DETAIL, Sunlight, load } from "../baked";
import { createCollisionField } from "../canyon/collision";
import { readDistances, readScenery } from "../canyon/data";
import { Land } from "../canyon/land";
import { createShade } from "../canyon/materials";
import { Plants } from "../canyon/plants";
import { warmAir, type Glow } from "./air";
import { createColumns } from "./columns";
import { BOUNDS, COURSES, NAME } from "./courses";
import { CLOSE_CALL, RELICS } from "./explore";
import { createLava } from "./lava";
import { atmosphere } from "./look";
import { createRock, flicker } from "./rock";
import { KINDS } from "./scrub";
import { createSea } from "./sea";
import { createEmbers, createSmoke, type Vent } from "./smoke";

/** The sea's height, metres (the bake's: tools/worldgen/volcano/shape.mjs). */
const SEA = 0;
/** Steps along each ray through the thin ash over the water, and the share of the frame's width it is traced at. */
const ASH: Record<QualityTier, { steps: number; scale: number; specks: number }> = {
  low: { steps: 8, scale: 0.34, specks: 250 },
  medium: { steps: 10, scale: 0.4, specks: 500 },
  high: { steps: 14, scale: 0.5, specks: 900 },
  ultra: { steps: 28, scale: 0.6, specks: 1400 },
};

/** Where lava runs into the sea: out of the valley, and out of the tube. */
const ENTRIES = [[10, 1476], [1064, 1088]] as const;
const VENTS: readonly Vent[] = [
  // The plume over the crater, leaning away downwind.
  { at: [0, 345, -250], spread: 95, from: 48, to: 250, climb: 820, life: 78, puffs: 64, drift: [620, -520], thick: 0.4, white: 0.12, glow: 1.5 },
  { at: [10, 2, 1482], spread: 24, from: 14, to: 74, climb: 190, life: 21, puffs: 34, drift: [95, -40], thick: 0.55, white: 1, glow: 1.3 },
  { at: [1066, 2, 1094], spread: 9, from: 7, to: 36, climb: 90, life: 15, puffs: 18, drift: [48, -20], thick: 0.5, white: 1, glow: 0.8 },
];
const GLOWS: readonly Glow[] = [
  [0, 350, -250, 130, 0.62],
  [34, 292, 110, 50, 0.34],
  [-30, 222, 400, 60, 0.26],
  [-20, 145, 640, 60, 0.24],
  [110, 95, 900, 60, 0.22],
  [40, 50, 1180, 60, 0.18],
  [8, 12, 1460, 55, 0.4],
  [1000, 92, 0, 45, 0.16],
  [1062, 10, 1084, 28, 0.25],
];

/** The sky with torn bands of ash and cloud across it, lit from under by the last of the sun. */
function dusk(sky: Sky, volume: THREE.Data3DTexture, clock: THREE.UniformNode<"float", number>) {
  const clear = sky.background();
  return Fn(() => {
    const d = normalize(normalWorldGeometry).toVar();
    // As on a level sheet overhead, so that the bands draw together toward the horizon.
    const at = d.xz.div(d.y.max(0).add(0.09)).toVar();
    const bands = volumeNoise(volume, vec3(at.x.mul(0.55).add(clock.mul(0.004)), 2.2, at.y.mul(0.3))).toVar();
    const torn = volumeNoise(volume, vec3(at.x.mul(1.7).add(bands.x), clock.mul(0.006), at.y.mul(1.1))).toVar();
    const shreds = volumeNoise(volume, vec3(at.x.mul(5.3).add(torn.x.mul(1.4)), 7.1, at.y.mul(3.7))).toVar();
    const cover = smoothstep(0.02, 0.5, bands.x.add(torn.x.mul(0.6)).add(torn.y.mul(0.3)).add(shreds.x.mul(0.3))).mul(smoothstep(0.01, 0.14, d.y)).mul(0.8).toVar();
    const sunward = sky.sunward(d);
    const thin = cover.oneMinus().mul(cover).mul(4);
    const cloud = vec3(0.04, 0.034, 0.06).add(vec3(0.62, 0.17, 0.065).mul(sunward.mul(thin.mul(0.7).add(0.25))));
    return clear.mul(cover.oneMinus()).add(cloud.mul(cover));
  })();
}

/**
 * The volcano: an island at dusk, its crater open, with a river of lava from it to the sea. The land is baked by
 * tools/worldgen/canyon/build.mjs --world volcano into public/sim/volcano/; this module loads it, lights it by the sun
 * and by the lava, and puts the lava, the sea, the smoke and the ash in.
 */
const createWorld: WorldFactory = () => {
  let context: SimContext | null = null;
  let land: Land | null = null;
  let plants: Plants | null = null;
  let columns: ReturnType<typeof createColumns> | null = null;
  let lava: ReturnType<typeof createLava> | null = null;
  let sea: ReturnType<typeof createSea> | null = null;
  let smoke: ReturnType<typeof createSmoke> | null = null;
  let embers: ReturnType<typeof createEmbers> | null = null;
  let fog: Fog | null = null;
  let sun: Sunlight | null = null;
  let collision: CollisionField | undefined;
  const beat = flicker();
  const clock = uniform(0);
  const owned: { dispose(): void }[] = [];
  /** How near the camera is to where the air glows, 0 to 1: the embers go by it. */
  const warmth = ({ x, y, z }: THREE.Vector3) => {
    let most = 0;
    for (let i = 0; i < GLOWS.length; i++) {
      const glow = GLOWS[i];
      most = Math.max(most, 1 - Math.hypot(x - glow[0], (y - glow[1]) * 0.6, z - glow[2]) / (glow[3] * 4.5));
    }
    return most;
  };

  return {
    id: "volcano",
    name: NAME,
    spawn: { position: [535, 330, 1940], heading: 0.28 },
    bounds: BOUNDS,
    bookmarks: [
      { name: "overview", position: [1250, 620, 2500], target: [0, 190, -50], fov: 50, note: "The whole island from the south-east, over the sea" },
      { name: "arrival", position: [535, 330, 1940], target: [60, 230, 200], fov: 60, note: "In from the sea, as the visit starts" },
      { name: "crater", position: [-150, 560, -470], target: [30, 345, -160], fov: 64, note: "Over the crater's rim, down to the lake" },
      { name: "river", position: [60, 150, 800], target: [-60, 190, 480], fov: 62, note: "Up the valley, over the river of lava" },
      { name: "tube", position: [955, 128, -165], target: [1000, 112, 20], fov: 64, note: "In the lava tube, toward where its roof has fallen in" },
      { name: "pit", position: [1120, 230, 130], target: [985, 95, -20], fov: 60, note: "Down into the fallen roof of the tube" },
      { name: "coast", position: [-1790, 62, 470], target: [-1715, 48, 40], fov: 60, note: "Along the western cliffs to the sea's arch" },
      { name: "entry", position: [150, 62, 1680], target: [0, 45, 1400], fov: 58, note: "Where the lava runs into the sea" },
      { name: "sunset", position: [900, 420, 1100], target: [-500, 330, -350], fov: 56, note: "Toward the sun, past the cone" },
    ],

    courses: COURSES,
    relics: RELICS,
    closeCall: CLOSE_CALL,
    // A sea wind, and the low breath of the crater in it.
    breeze: 0.6,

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

      ctx.reportProgress(0.05, "Loading the island");
      const distances = load(ctx.assetUrl("volcano/collision.bin"));
      const scenery = readScenery(await load(ctx.assetUrl("volcano/scenery.bin")));
      if (!scenery.lava) throw new Error("The volcano's scenery has no lava in it. Re-run tools/worldgen/canyon/build.mjs --world volcano.");
      ctx.reportProgress(0.5, "Waking the volcano");

      const sky = createSky(atmosphere);
      const volume = await createNoise3Volume();
      scene.backgroundNode = dusk(sky, volume, clock);
      sun = new Sunlight(ctx, atmosphere, 420);
      const { toLight, shadows } = sun;
      const shade = createShade(scenery.maps[0], toLight);
      const rock = createRock(volume, shade, toLight, beat);
      owned.push(volume, shade.texture, rock);
      land = new Land(scenery, rock, shadows, DETAIL[ctx.quality]);
      columns = createColumns(scenery, shade, shadows);
      lava = createLava(scenery.lava, volume);
      sea = createSea(volume, shade, sky, ENTRIES);
      plants = new Plants(scenery, shade, shadows, DETAIL[ctx.quality], KINDS);
      smoke = createSmoke(VENTS, volume, ctx.rng("volcano/smoke"));
      embers = createEmbers(ASH[ctx.quality].specks, ctx.rng("volcano/embers"));
      scene.add(land.group, columns.mesh, lava.mesh, sea.mesh, plants.group, smoke.mesh, embers.mesh);
      ctx.reportProgress(0.8, "Raising the smoke");

      collision = createCollisionField(readDistances(await distances), SEA);

      const noise = await createNoiseVolume(ctx.rng("volcano/ash"));
      const ash = ASH[ctx.quality];
      fog = createFog(atmosphere, sky, noise, camera, { steps: ash.steps, resolutionScale: ash.scale, lightSamples: 1, skySample: false, glow: warmAir(GLOWS) });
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
      clock.value = time;
      beat.clock.value = time;
      fog?.update(time);
      land?.update(camera);
      plants?.update(camera);
      lava?.update(time);
      sea?.update(time);
      smoke?.update(time);
      embers?.update(time, warmth(camera.position));
      sun?.follow(camera);
    },

    debugInfo: () => ({ ...(land?.info() ?? {}), ...(plants?.info() ?? {}), columns: columns?.count ?? 0, collision: collision ? "on" : "off" }),

    dispose() {
      for (const part of [sun, land, plants, columns, lava, sea, smoke, embers, ...owned]) part?.dispose();
      owned.length = 0;
      if (context) context.scene.backgroundNode = null;
      land = plants = columns = lava = sea = smoke = embers = fog = sun = context = null;
      collision = undefined;
    },
  };
};

export default createWorld;
