import * as THREE from "three/webgpu";
import { createFog, type Fog } from "../../atmosphere/fog";
import { createNoiseVolume } from "../../atmosphere/noiseVolume";
import { createAtmospherePipeline } from "../../atmosphere/pipeline";
import { sunDirection } from "../../atmosphere/settings";
import { createSky } from "../../atmosphere/sky";
import type { QualityTier, SimContext, WorldFactory } from "../../core/types";
import { loadWorldAssets, type WorldAssets } from "./assets";
import { atmosphere } from "./look";
import { createCanopyMaterial, createRockMaterial } from "./materials";
import { PillarField } from "./pillars";

/** The viewpoint on the spur of the south rim that the main reference photo is matched from. */
const VIEWPOINT: readonly [number, number, number] = [37, 352, 1896];

/** Steps along each ray through the mist. */
const MIST_STEPS: Record<QualityTier, number> = { low: 12, medium: 24, high: 40, ultra: 64 };
/** The mist is traced on a smaller image and enlarged: the fraction of the frame's width and height. */
const MIST_SCALE: Record<QualityTier, number> = { low: 0.34, medium: 0.5, high: 0.5, ultra: 0.75 };
const SHADOW_MAP: Record<QualityTier, number> = { low: 0, medium: 2048, high: 4096, ultra: 4096 };
/** Half-width of the area around the camera that gets sun shadows, metres. */
const SHADOW_REACH = 950;

/**
 * Zhangjiajie: sandstone pillars in valley mist at golden hour. The scenery is
 * baked by tools/worldgen into public/sim/zhangjiajie/; this module loads it,
 * lights it, and lays the air over it.
 */
const createWorld: WorldFactory = () => {
  let context: SimContext | null = null;
  let assets: WorldAssets | null = null;
  let pillars: PillarField | null = null;
  let fog: Fog | null = null;
  let sun: THREE.DirectionalLight | null = null;
  const sunVector = new THREE.Vector3(...sunDirection(atmosphere));
  const forward = new THREE.Vector3();
  const frameSize = new THREE.Vector2();
  const focus = new THREE.Vector3();
  const owned: { dispose(): void }[] = [];
  const added: THREE.Object3D[] = [];

  return {
    id: "zhangjiajie",
    name: "Zhangjiajie",
    spawn: { position: [40, 380, 1700], heading: 0 },
    bounds: { center: [0, 0], radius: 1900, ceiling: 900 },
    bookmarks: [
      {
        name: "photo",
        position: VIEWPOINT,
        target: [VIEWPOINT[0], VIEWPOINT[1] - 287, VIEWPOINT[2] - 961],
        fov: 40,
        note: "The main reference photo: pillars rising out of the mist, seen from the rim",
        reference: "zhangjiajie-reference.webp",
      },
      {
        name: "hazy-sun",
        position: VIEWPOINT,
        target: [VIEWPOINT[0] - 690, VIEWPOINT[1] + 20, VIEWPOINT[2] - 579],
        fov: 52,
        note: "Toward the sun: layers of pillars fading into the haze",
        reference: "zhangjiajie-reference-3-hazy-sun.webp",
      },
      {
        name: "sunset",
        position: [-520, 372, 1560],
        target: [-250, 150, 300],
        fov: 46,
        note: "Across the valley from further along the rim",
        reference: "zhangjiajie-reference-2-sunset.jpg",
      },
      {
        name: "among",
        position: [150, 232, 1500],
        target: [20, 212, 1220],
        fov: 55,
        note: "At tower height among the hero pillars, as the plane will see them",
      },
      {
        name: "overview",
        position: [900, 1250, 2900],
        target: [0, 120, 300],
        fov: 45,
        note: "The whole valley from above",
      },
    ],

    async init(ctx: SimContext) {
      context = ctx;
      const { scene, camera, renderer } = ctx;
      camera.near = 2;
      camera.far = 24000;
      camera.updateProjectionMatrix();
      // Tone mapping happens inside the frame pipeline, where the grade can follow it.
      renderer.toneMapping = THREE.NoToneMapping;

      assets = await loadWorldAssets(ctx);

      // Sky and light.
      const sky = createSky(atmosphere);
      scene.backgroundNode = sky.background();

      const sunColor = new THREE.Color().setRGB(...atmosphere.sun.color);
      sun = new THREE.DirectionalLight(sunColor, atmosphere.sun.intensity);
      const shadowSize = SHADOW_MAP[ctx.quality];
      if (shadowSize > 0) {
        renderer.shadowMap.enabled = true;
        sun.castShadow = true;
        sun.shadow.mapSize.set(shadowSize, shadowSize);
        const shadowCamera = sun.shadow.camera;
        shadowCamera.left = -SHADOW_REACH;
        shadowCamera.right = SHADOW_REACH;
        shadowCamera.top = SHADOW_REACH;
        shadowCamera.bottom = -SHADOW_REACH;
        shadowCamera.near = 50;
        shadowCamera.far = 5200;
        shadowCamera.updateProjectionMatrix();
        sun.shadow.bias = -0.0006;
        sun.shadow.normalBias = 1.2;
      }
      const ambient = new THREE.HemisphereLight(
        new THREE.Color().setRGB(...atmosphere.sky.ambient),
        new THREE.Color().setRGB(...atmosphere.sky.bounce),
        atmosphere.sky.ambientIntensity,
      );
      scene.add(sun, sun.target, ambient);
      added.push(sun, sun.target, ambient);

      // Scenery.
      const rock = createRockMaterial();
      const canopy = createCanopyMaterial(sunVector, sunColor);
      const forest = createCanopyMaterial(sunVector, sunColor, { ground: true });
      owned.push(rock, canopy, forest);

      pillars = new PillarField(assets, rock, canopy, shadowSize > 0);
      scene.add(pillars.group);

      const groundBaked = assets.meshes.get("ground");
      if (!groundBaked) throw new Error("The baked scenery is missing the ground. Re-run tools/worldgen.");
      const ground = new THREE.Mesh(groundBaked.geometry, forest);
      ground.matrixAutoUpdate = false;
      ground.matrix.copy(groundBaked.matrix);
      ground.receiveShadow = true;
      ground.frustumCulled = false;
      scene.add(ground);
      added.push(ground);

      // Air.
      const noise = createNoiseVolume(ctx.rng("zhangjiajie/mist"));
      owned.push(noise);
      fog = createFog(atmosphere, sky, noise, camera, { steps: MIST_STEPS[ctx.quality], resolutionScale: MIST_SCALE[ctx.quality] });

      if (ctx.debug) {
        const { x, z } = assets.data.viewpoint;
        if (Math.hypot(x - VIEWPOINT[0], z - VIEWPOINT[2]) > 2) {
          console.warn(`Zhangjiajie: the baked viewpoint (${x}, ${z}) no longer matches the "photo" bookmark.`);
        }
      }
      ctx.reportProgress(0.95, "Almost there");
    },

    createPipeline(ctx: SimContext) {
      if (!fog) throw new Error("createPipeline() was called before init().");
      return createAtmospherePipeline(ctx, atmosphere, fog);
    },

    update(_dt: number, time: number) {
      if (!context) return;
      const camera = context.camera;
      fog?.update(time);
      pillars?.update(camera, context.renderer.getDrawingBufferSize(frameSize).y);

      // Sun shadows follow the camera: the lit area sits a little ahead of it.
      if (sun?.castShadow) {
        camera.getWorldDirection(forward);
        forward.y = 0;
        if (forward.lengthSq() > 1e-6) forward.normalize();
        focus.copy(camera.position).addScaledVector(forward, SHADOW_REACH * 0.55);
        focus.y = 150;
        // Move in whole steps, so shadow edges do not crawl as the camera moves.
        const step = 16;
        focus.x = Math.round(focus.x / step) * step;
        focus.z = Math.round(focus.z / step) * step;
        sun.target.position.copy(focus);
        sun.position.copy(focus).addScaledVector(sunVector, 2600);
        sun.target.updateMatrixWorld();
      }
    },

    debugInfo() {
      return { ...(pillars?.info() ?? {}), bake: assets?.data.quality ?? "none" };
    },

    dispose() {
      for (const object of added) object.removeFromParent();
      added.length = 0;
      pillars?.dispose();
      pillars = null;
      for (const item of owned) item.dispose();
      owned.length = 0;
      assets?.dispose();
      assets = null;
      if (context) context.scene.backgroundNode = null;
      fog = null;
      sun = null;
      context = null;
    },
  };
};

export default createWorld;
