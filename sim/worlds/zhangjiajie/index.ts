import * as THREE from "three/webgpu";
import { Fn, cos, interleavedGradientNoise, reference, renderGroup, screenCoordinate, sin, texture, vec2 } from "three/tsl";
import { createFog, type Fog } from "../../atmosphere/fog";
import { createNoise3Volume, createWorleyVolume } from "../../atmosphere/noise";
import { createNoiseVolume } from "../../atmosphere/noiseVolume";
import { createAtmospherePipeline } from "../../atmosphere/pipeline";
import { createSunShafts, type SunShafts } from "../../atmosphere/shafts";
import { foliageDirection, lightDirection, sunDirection } from "../../atmosphere/settings";
import { createSky } from "../../atmosphere/sky";
import { LeanShadowNode } from "../../core/shadows";
import type { CollisionField, QualityTier, SimContext, WorldFactory } from "../../core/types";
import { AIR_ENVELOPES } from "./airEnvelopes";
import { COURSES } from "./courses";
import { loadWorldAssets, type WorldAssets } from "./assets";
import { createCollisionField, GroundMesh } from "./collision";
import { CrownMap, canopyGrid, crownTopAt, type ChunkArea } from "./crownLayout";
import { CrownField } from "./crowns";
import { createWalk, forest as gateForest } from "./gate";
import { SHAFT_COLOUR, createGateGlow } from "./gateGlow";
import { createGateScene, type GateScene } from "./gateScene";
import { createGateShade } from "./gateShade";
import { LeafCards, type LeafSource, type NearCover } from "./leaves";
import { atmosphere } from "./look";
import { createCanopyMaterial, createRockMaterial } from "./materials";
import { crossfadeMask, PillarField, shadowLayers } from "./pillars";
import { RockLeaves } from "./rockLeaves";

/** The viewpoint on the spur of the south rim that the main reference photo is matched from. */
const VIEWPOINT: readonly [number, number, number] = [37, 352, 1896];

/**
 * Steps along each ray through the mist. At high, 36 rather than 48 draws the same mist within a
 * level or two almost everywhere and no more restless in flight (the jittered steps and the
 * smoothing at the small size hide the difference), for about a fifth less work in the mist.
 */
const MIST_STEPS: Record<QualityTier, number> = { low: 14, medium: 28, high: 36, ultra: 72 };
/** The mist is traced on a smaller image and enlarged: the fraction of the frame's width and height. */
const MIST_SCALE: Record<QualityTier, number> = { low: 0.34, medium: 0.5, high: 0.5, ultra: 0.75 };
/** How often each lit step of the mist looks toward the light for its own shadow, and whether it looks up for the shade of the mist above. */
const MIST_LIGHT: Record<QualityTier, { samples: number; sky: boolean }> = {
  low: { samples: 1, sky: false },
  medium: { samples: 2, sky: true },
  high: { samples: 3, sky: true },
  ultra: { samples: 4, sky: true },
};
const SHADOW_MAP: Record<QualityTier, number> = { low: 0, medium: 2048, high: 4096, ultra: 4096 };
/** Pillars within this distance of the viewpoint get sprays of leaves on their trees, metres. */
const LEAF_RANGE = 680;
/**
 * Sprays of leaves that follow the camera over the plants of every pillar (see rockLeaves.ts):
 * full out to `full` metres, thinning to nothing at `range`; and how many cards the buffer
 * for them holds. None on the lowest quality.
 */
const NEAR_LEAVES: Record<QualityTier, { cover: NearCover; capacity: number } | null> = {
  low: null,
  medium: { cover: { full: 35, range: 120 }, capacity: 98_304 },
  high: { cover: { full: 50, range: 260 }, capacity: 262_144 },
  ultra: { cover: { full: 65, range: 320 }, capacity: 393_216 },
};
/** Nothing in the world stands higher than this, metres. */
const CEILING = 900;
/** Half-width of the area around the camera that gets sun shadows, metres. */
const SHADOW_REACH = 950;
/**
 * The sun's shadow filter: three's own PCF filter (five hardware-filtered looks into the shadow
 * map on a Vogel disk, the disk turned by a different angle at every pixel so that the steps
 * along a shadow's edge do not band), with the five points of the disk worked out once, here.
 * three works out a sine and a cosine for each point at every pixel; turning the five fixed
 * points takes one of each and gives the same points, to the last bits of a float. So the
 * shadows come out the same, for less work at every pixel of everything that takes them.
 */
const VOGEL_DISK = [0, 1, 2, 3, 4].map((i) => {
  const radius = Math.sqrt((i + 0.5) / 5);
  const angle = i * 2.399963229728653;
  return [radius * Math.cos(angle), radius * Math.sin(angle)] as const;
});
const sunShadowFilter = Fn(({ depthTexture, shadowCoord, shadow }: { depthTexture: THREE.DepthTexture; shadowCoord: THREE.Node<"vec3">; shadow: THREE.LightShadow }) => {
  const mapSize = reference("mapSize", "vec2", shadow).setGroup(renderGroup);
  const radius = reference("radius", "float", shadow).setGroup(renderGroup);
  const spread = vec2(1).div(mapSize).mul(radius);
  const turn = interleavedGradientNoise(screenCoordinate.xy).mul(6.28318530718);
  const c = cos(turn).toVar();
  const s = sin(turn).toVar();
  const looks = VOGEL_DISK.map(([x, y]) => {
    const offset = vec2(c.mul(x).sub(s.mul(y)), s.mul(x).add(c.mul(y))).mul(spread);
    // A look into a depth texture gives one number, how lit; three's typings call it a vec4.
    return texture(depthTexture, shadowCoord.xy.add(offset)).compare(shadowCoord.z) as unknown as THREE.Node<"float">;
  });
  return looks.slice(1).reduce((sum, look) => sum.add(look), looks[0]).mul(1 / 5);
});

/** How far from the centre the ground is indexed for collisions: past the turn-back line with room to spare, metres. */
const COLLISION_RADIUS = 3000;

/**
 * Zhangjiajie: sandstone pillars in valley mist at golden hour. The scenery is
 * baked by tools/worldgen into public/sim/zhangjiajie/; this module loads it,
 * lights it, and lays the air over it.
 */
const createWorld: WorldFactory = () => {
  let context: SimContext | null = null;
  let assets: WorldAssets | null = null;
  let pillars: PillarField | null = null;
  let leaves: LeafCards | null = null;
  let rockLeaves: RockLeaves | null = null;
  let crowns: CrownField | null = null;
  let gate: GateScene | null = null;
  let fog: Fog | null = null;
  let shafts: SunShafts | null = null;
  let sun: THREE.DirectionalLight | null = null;
  let collision: (CollisionField & { pillarCount: number }) | undefined;
  /**
   * The height of the plain's ground as drawn at world x and z, or of the top of a tree's crown standing over it, once
   * loaded with the collision data: what the walker throws comes down on it round the gate (see createWalk).
   */
  let around: ((x: number, z: number) => number) | null = null;
  /** Toward the source of the direct light, and toward the sun's place in the sky (see the settings: they can differ). */
  const lightVector = new THREE.Vector3(...lightDirection(atmosphere));
  const sunVector = new THREE.Vector3(...sunDirection(atmosphere));
  const foliageVector = new THREE.Vector3(...foliageDirection(atmosphere));
  const forward = new THREE.Vector3();
  const frameSize = new THREE.Vector2();
  const cssSize = new THREE.Vector2();
  /** The frame height the pillars choose their detail for (see update), and the canvas height it was found at. */
  let detailHeight = 0;
  let detailCssHeight = -1;
  const focus = new THREE.Vector3();
  /** Across and up the shadow map, as the sun's shadow camera sees the world (it looks along -lightVector with the world's up). */
  const shadowAcross = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), lightVector).normalize();
  const shadowUp = new THREE.Vector3().crossVectors(lightVector, shadowAcross);
  /** The size of one texel of the shadow map, measured across the light, in metres; 0 without shadows. */
  let shadowTexel = 0;
  const owned: { dispose(): void }[] = [];
  const added: THREE.Object3D[] = [];

  return {
    id: "zhangjiajie",
    name: "Zhangjiajie",
    spawn: { position: [40, 380, 1700], heading: 0 },
    // The flight holds a vehicle inside this radius like a soft wall and tells the pilot to
    // turn back from 85% of it, about 2,040 m out, near the rim (2,080 m) and well outside the
    // spawn, which is 1,700 m from the centre.
    bounds: { center: [0, 0], radius: 2400, ceiling: CEILING },
    airEnvelopes: AIR_ENVELOPES,
    courses: COURSES,
    // The visit starts on foot at the gate on the plateau behind the viewpoint (see gate.ts). Incense offered at its
    // censer is lit by the gate's scene, once it is built, and what is thrown off the walk comes down on the plain and
    // the trees as they are drawn, once they are loaded.
    walk: createWalk(
      () => gate?.lightIncense(),
      (x, z) => {
        const height = around ? around(x, z) : -Infinity;
        return height > -Infinity ? height : null;
      },
    ),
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

    get collision() {
      return collision;
    },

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
        shadowTexel = (2 * SHADOW_REACH) / shadowSize;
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
        // three takes a light's own shadow filter and shadow node where they are given (not in its typings).
        const own = sun.shadow as THREE.LightShadow & { filterNode?: typeof sunShadowFilter; shadowNode?: THREE.ShadowNode };
        own.filterNode = sunShadowFilter;
        // The shadow map written out in fewer bytes (see LeanShadowNode): its 16-bit depths step every
        // 8 cm across the shadow camera's 5,150 m, against a bias of about 3 m.
        own.shadowNode = new LeanShadowNode(sun, sun.shadow);
      }
      const ambient = new THREE.HemisphereLight(
        new THREE.Color().setRGB(...atmosphere.sky.ambient),
        new THREE.Color().setRGB(...atmosphere.sky.bounce),
        atmosphere.sky.ambientIntensity,
      );
      scene.add(sun, sun.target, ambient);
      added.push(sun, sun.target, ambient);

      // Scenery. The rock and the forest read much of their noise from two volumes (see createRockMaterial and createCanopyMaterial).
      const sceneryNoise = { volume: await createNoise3Volume(), worley: await createWorleyVolume() };
      owned.push(sceneryNoise.volume, sceneryNoise.worley);
      const rock = createRockMaterial(sceneryNoise);
      // At the gate the mountain hides the low sun from the leaves round about, but for the beam through the arch.
      const light = { direction: lightVector, color: sunColor, intensity: atmosphere.sun.intensity, sun: sunVector, foliage: foliageVector, shade: createGateShade(sunVector) };
      const canopy = createCanopyMaterial(sceneryNoise, sunVector, sunColor, light, { study: "pillar plants" });
      // The same again for pillars part way through changing detail level, drawn in a share of the pixels.
      const fading = { rock: createRockMaterial(sceneryNoise), canopy: createCanopyMaterial(sceneryNoise, sunVector, sunColor, light, { study: "pillar plants" }) };
      fading.rock.maskNode = crossfadeMask();
      fading.canopy.maskNode = crossfadeMask();
      owned.push(rock, canopy, fading.rock, fading.canopy);

      pillars = new PillarField(assets, rock, canopy, fading, shadowSize > 0);
      scene.add(pillars.group);

      // What is built at the gate, on the mountain and the slope baked with the pillars: the plaza, the
      // stairs, the paved floor through the arch, the ticket booth and the people; and, where leaf cards
      // are drawn, the shrubs on the banks beside the stairs, lit as the other leaves are.
      gate = createGateScene({ castShadow: shadowSize > 0, toLight: lightVector, sun, ambient, sky, near: camera.near, random: ctx.rng("zhangjiajie/gate"), leaves: ctx.quality !== "low" ? light : undefined });
      scene.add(gate.group);

      // Sprays of leaves on the crowns around the viewpoint: the ground there, and the
      // pillars that stand in it. The cliff blocks of the rim are left out: they are mostly
      // behind the viewpoint. Skipped on the lowest quality.
      const near = NEAR_LEAVES[ctx.quality];
      if (ctx.quality !== "low") {
        const viewpoint = new THREE.Vector3(...VIEWPOINT);
        const sources: LeafSource[] = [];
        /** The pillars, by their number in world.json, that get these cards. */
        const covered = new Set<number>();
        const up = new THREE.Vector3(0, 1, 0);
        for (const [index, [shapeIndex, x, y, z, turn, s, sy]] of assets.data.instances.entries()) {
          const shape = assets.data.shapes[shapeIndex];
          // The gate's mountain is left to the sprays that follow the camera (below): it stands behind the
          // viewpoint, and its forest would take cards from the crowns the photo is matched on.
          if (shape.kind === "massif" || shape.kind === "gate") continue;
          const baked = assets.meshes.get(`canopy_${shape.id}_lod0`);
          if (!baked) continue;
          const matrix = new THREE.Matrix4();
          if (!shape.box) {
            if (Math.hypot(x - viewpoint.x, z - viewpoint.z) > LEAF_RANGE) continue;
            matrix.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(up, turn), new THREE.Vector3(s, sy, s));
            covered.add(index);
          }
          sources.push({ geometry: baked.geometry, matrix: matrix.multiply(baked.matrix), onRock: !shape.box });
        }
        // And on the plants of every pillar near the camera, wherever it flies: flying past
        // a wall, the baked shrubs alone show as faceted lumps.
        if (near) {
          rockLeaves = new RockLeaves(assets, near.cover, near.capacity, (index) => covered.has(index), viewpoint, ctx.rng("zhangjiajie/rock-leaves"), light);
          scene.add(rockLeaves.mesh);
        }
        leaves = new LeafCards(sources, viewpoint, ctx.rng("zhangjiajie/leaves"), light, rockLeaves && near ? { full: rockLeaves.full, range: near.cover.range } : undefined);
        scene.add(leaves.group);
      }

      const groundBaked = assets.meshes.get("ground");
      if (!groundBaked) throw new Error("The baked scenery is missing the ground. Re-run tools/worldgen.");
      const groundIndex = groundBaked.geometry.getIndex();
      if (!groundIndex) throw new Error("The baked ground has no triangles. Re-run tools/worldgen.");
      const groundPosition = groundBaked.geometry.getAttribute("position");
      const groundPoints = new Float32Array(groundPosition.count * 3);
      const point = new THREE.Vector3();
      for (let i = 0; i < groundPosition.count; i++) {
        point.fromBufferAttribute(groundPosition, i).applyMatrix4(groundBaked.matrix);
        groundPoints.set([point.x, point.y, point.z], i * 3);
      }

      // Crowns standing on the plain ground around the camera, everywhere but in the chunks,
      // which have their own trees. At the gate they keep off what is built and climb the slope
      // at the mountain's foot.
      const chunks: ChunkArea[] = [];
      for (const shape of assets.data.shapes) if (shape.box) chunks.push([shape.box[0], shape.box[2], shape.box[3], shape.box[5]]);
      const crownMap = new CrownMap(groundPoints, groundIndex.array, chunks, gateForest);
      crowns = new CrownField(crownMap, { direction: sunVector, color: sunColor }, light, {
        detail: ctx.quality !== "low",
        sprays: ctx.quality === "high" || ctx.quality === "ultra",
        castShadow: shadowSize > 0,
        random: ctx.rng("zhangjiajie/crowns"),
        noise: sceneryNoise,
        // Near the gate the trees sway in its breeze.
        sway: gate?.treeSway,
      });
      owned.push(crowns);
      scene.add(crowns.group);

      const forest = createCanopyMaterial(sceneryNoise, sunVector, sunColor, light, { ground: true, study: "ground", under: crowns.groundCover(), painted: crowns.paintedCanopy(foliageVector) });
      owned.push(forest);
      const ground = new THREE.Mesh(groundBaked.geometry, forest);
      ground.name = "ground";
      ground.matrixAutoUpdate = false;
      ground.matrix.copy(groundBaked.matrix);
      ground.receiveShadow = true;
      ground.frustumCulled = false;
      scene.add(ground);
      added.push(ground);

      // Collisions: the pillars from their baked distance grids, the ground from the mesh just
      // drawn and the crowns standing on it, so the plane meets them where they are seen.
      if (assets.collision) {
        const groundMesh = new GroundMesh(groundPoints, groundIndex.array, COLLISION_RADIUS);
        const sample = new Float64Array(2);
        around = (x, z) => Math.max(groundMesh.sample(x, z, sample)[0], crownTopAt(crownMap, x, z));
        collision = createCollisionField({
          shapes: assets.data.shapes,
          instances: assets.data.instances,
          bytes: assets.collision,
          ground: groundMesh,
          canopy: canopyGrid(crownMap),
        });
        gate.shade(collision, CEILING + 100);
      }

      // Air.
      const noise = await createNoiseVolume(ctx.rng("zhangjiajie/mist"));
      owned.push(noise);
      // The low sun's beam through the gate lights the air in its passage.
      const gateGlow = createGateGlow(sky.uniforms.sunDirection, camera);
      scene.add(gateGlow.study);
      fog = createFog(atmosphere, sky, noise, camera, {
        steps: MIST_STEPS[ctx.quality],
        resolutionScale: MIST_SCALE[ctx.quality],
        lightSamples: MIST_LIGHT[ctx.quality].samples,
        skySample: MIST_LIGHT[ctx.quality].sky,
        glow: gateGlow.light,
      });
      owned.push(fog, gateGlow);
      // And from the plaza, the stairs and the floor, where the sun is seen through the arch, its shafts fan out from the opening.
      shafts = createSunShafts(camera, sky, { strength: gateGlow.shafts, beams: gateGlow.beams, colour: SHAFT_COLOUR });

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
      return createAtmospherePipeline(ctx, atmosphere, fog, shafts ?? undefined);
    },

    update(_dt: number, time: number) {
      if (!context) return;
      const camera = context.camera;
      fog?.update(time);
      // The pillars choose their detail for the frame at its full resolution. When the sim draws
      // fewer pixels for a while to keep up the frame rate, they keep it, rather than all
      // stepping down a level at once and back up when the pixels return.
      const canvasHeight = context.renderer.getSize(cssSize).y;
      const drawnHeight = context.renderer.getDrawingBufferSize(frameSize).y;
      detailHeight = canvasHeight === detailCssHeight ? Math.max(detailHeight, drawnHeight) : drawnHeight;
      detailCssHeight = canvasHeight;
      pillars?.update(camera, detailHeight);
      leaves?.update(camera);
      rockLeaves?.update(camera);
      crowns?.update(camera);
      gate?.update(time, camera);

      // Sun shadows follow the camera: the lit area sits a little ahead of it.
      if (sun?.castShadow) {
        // Its shadow camera draws what the camera does, and the pillars drawn only for their shadows.
        sun.shadow.camera.layers.mask = shadowLayers(camera);
        camera.getWorldDirection(forward);
        forward.y = 0;
        if (forward.lengthSq() > 1e-6) forward.normalize();
        focus.copy(camera.position).addScaledVector(forward, SHADOW_REACH * 0.55);
        focus.y = 150;
        // Move only in whole texels of the shadow map, measured across and up the map, so that
        // each shadow edge stays on the same texels as the camera moves instead of crawling or
        // jumping. (Steps measured on the ground would not line up with the texels, which the
        // slanting light lays out across the ground at an angle.)
        const across = Math.round(focus.dot(shadowAcross) / shadowTexel) * shadowTexel;
        const up = Math.round(focus.dot(shadowUp) / shadowTexel) * shadowTexel;
        const along = focus.dot(lightVector);
        focus.copy(shadowAcross).multiplyScalar(across).addScaledVector(shadowUp, up).addScaledVector(lightVector, along);
        sun.target.position.copy(focus);
        sun.position.copy(focus).addScaledVector(lightVector, 2600);
        sun.target.updateMatrixWorld();
      }
    },

    debugInfo() {
      return {
        ...(pillars?.info() ?? {}),
        leafCards: leaves?.count ?? 0,
        rockLeafCards: rockLeaves?.count ?? 0,
        rockLeafPatchesShort: rockLeaves?.shortOfRoom ?? 0,
        rockLeafFull: rockLeaves ? Math.round(rockLeaves.fullDistance) : 0,
        crowns: crowns ? "on" : "off",
        bake: assets?.data.quality ?? "none",
        collision: collision ? `${collision.pillarCount} pillars` : "off",
      };
    },

    dispose() {
      for (const object of added) object.removeFromParent();
      added.length = 0;
      pillars?.dispose();
      pillars = null;
      leaves?.dispose();
      leaves = null;
      rockLeaves?.dispose();
      rockLeaves = null;
      crowns = null;
      gate?.dispose();
      gate = null;
      for (const item of owned) item.dispose();
      owned.length = 0;
      assets?.dispose();
      assets = null;
      if (context) context.scene.backgroundNode = null;
      fog = null;
      sun = null;
      collision = undefined;
      around = null;
      context = null;
    },
  };
};

export default createWorld;
