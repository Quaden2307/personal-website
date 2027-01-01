/**
 * Light for the vehicles that matches the world they fly through.
 *
 * The worlds light their scenery with a sun and a sky (a hemisphere light).
 * Glossy paint, glass and metal also need something to reflect, or they look
 * like plastic. So this paints a picture of that same sky all around the
 * vehicle (deeper overhead, bright and hazy toward the horizon, brightest
 * around the sun), with a skyline of far ridges standing pale in the haze and
 * land below the horizon that darkens to the ground's colour straight down,
 * and gives it to the vehicle's materials as their surroundings. The crisp
 * horizon and skyline are what make paint and glass read as glossy: they show
 * in the reflection as they would on a real aircraft. It takes the place of
 * the hemisphere light on the vehicle, so the sky is not counted twice.
 *
 * The sun on the vehicle is a light of its own that copies the world's sun.
 * That lets it do two things the world's sun cannot:
 * - Cast shadows from the vehicle onto itself (the wing on the cabin, the
 *   dragon's mane on its neck) from a small shadow map that follows the
 *   vehicle, sharp enough for parts a few centimetres across. Only the vehicle
 *   is drawn into it: the vehicle's parts are on an extra layer, and the
 *   shadow camera looks at that layer alone. The parts also cast into the
 *   world's own shadows, so the vehicle's shadow falls on rock and trees.
 * - Dim where rock or trees stand between the vehicle and the sun, so flying
 *   into a pillar's shadow darkens the vehicle. That is worked out on the CPU
 *   by stepping through the world's distance field toward the sun, which costs
 *   far less than drawing the scenery into a second shadow map, and gives a
 *   soft edge as wide as the vehicle.
 *
 * Where the world says a spot is lit otherwise than by its sun and its open
 * sky (`lightBy`: in the passage through Zhangjiajie's gate the mountain shuts
 * most of the sky out and lit gold air fills it from every side), the vehicle
 * there is lit as the walker and the people standing there are: less of the
 * sky in its surroundings, and that light from every side.
 *
 * Nothing here is specific to one world: it reads the colours and the sun's
 * direction from whatever lights the world has put in the scene.
 */
import * as THREE from "three/webgpu";
import { lights, uniform } from "three/tsl";
import { LeanShadowNode } from "../core/shadows";
import type { CollisionField, QualityTier, WalkLight } from "../core/types";

export interface VehicleLighting {
  /** Gives every lit material under `object` the sun and the sky's reflection, and lets its solid parts cast shadows. */
  applyTo(object: THREE.Object3D): void;
  /**
   * Once a frame, after the vehicle has been placed: `bounds` is a sphere in world space that holds the whole
   * vehicle. Keeps the vehicle's shadow map on it, dims its sun in the shade of the scenery, and follows the sun
   * if the world has moved it.
   */
  update(bounds: THREE.Sphere, dt: number): void;
  /**
   * True if the world's sun has moved since `update` last ran. A world may only place its sun when it first draws,
   * after the vehicle was first lit, so a view that is paused from the start asks this and lights the vehicle again.
   */
  sunMoved(): boolean;
  /**
   * A flat sheet, `size` metres square and centred on its origin, that shows nothing but the vehicle's own shadow,
   * for flat ground the vehicle stands on (the plane waiting at the gate). The scenery's sun draws its shadows too
   * coarsely to show a vehicle's. Lay it on the ground under the vehicle, inside the sphere given to `update`. Null
   * where the vehicle draws no shadow of its own (low quality).
   */
  groundShadow(size: number): GroundShadow | null;
  /**
   * How the world says a spot is lit beyond its sun and its open sky (as WalkToPlane.light): from the next `update`
   * the vehicle is lit so at the middle of the sphere it is given. Null: the sun and the sky are the whole of it.
   */
  lightBy(light: LocalLight | null): void;
  dispose(): void;
}

/** How a world says a spot is lit beyond its sun and its open sky: writes into `out` and returns it. */
export type LocalLight = (x: number, y: number, z: number, out: WalkLight) => WalkLight;

/** The vehicle's shadow on flat ground (VehicleLighting.groundShadow). */
export interface GroundShadow {
  /** The sheet the shadow is drawn on: lay it on the ground under the vehicle. */
  readonly sheet: THREE.Mesh;
  /** How much of the shadow shows, 0 to 1: all of it on the ground, less as the vehicle leaves the ground. */
  show(share: number): void;
}

export interface VehicleLightingOptions {
  renderer: THREE.WebGPURenderer;
  quality: QualityTier;
  /** The world's solid ground and rock, for the shade of the scenery. Without it the vehicle is always in sun. */
  collision?: CollisionField | null;
  /** Nothing in the world stands higher than this, metres: the search for shade stops above it. */
  ceiling: number;
  /** How much of the sun the sky lets through over a place (WorldModule.sunlight). */
  sunlight?: (x: number, z: number) => number;
}

/** The layer the vehicle's parts are on as well as the default one, so its own shadow map can see them alone. */
export const VEHICLE_LAYER = 5;

/**
 * The light around the vehicle, for shaders that light something no light in the scene reaches, such as the inside
 * of the plane's cabin seen through its windows (sim/flight/cabin.ts): the brightness of the sky, of the ground and
 * of the sun (dimmed in the shade of the scenery), and the direction toward the sun in world space. The sky and the
 * ground are as bright as a surface they light fully; a surface facing the sun gets `sun` from it. Kept up to date
 * by the vehicle lighting below.
 */
export const surroundings = {
  sky: uniform(new THREE.Color(0.25, 0.3, 0.36)),
  ground: uniform(new THREE.Color(0.12, 0.11, 0.09)),
  sun: uniform(new THREE.Color(1, 0.95, 0.85)),
  toSun: uniform(new THREE.Vector3(0.3, 0.6, 0.4).normalize()),
};

/** Size of the vehicle's own shadow map by quality, in texels a side (0: no shadows from the vehicle). */
const SHADOW_MAP: Record<QualityTier, number> = { low: 0, medium: 1024, high: 2048, ultra: 2048 };
/** How dark the vehicle's shadow on the ground is in full sun, 0 to 1, where only the sky lights the ground. */
const GROUND_SHADOW = 0.58;
/** How much wider the soft edge of the scenery's shade gets for each metre between the vehicle and the rock that casts it. */
const PENUMBRA_SPREAD = 0.01;
/** How quickly the vehicle's light follows a change of shade, seconds. */
const SHADE_TIME = 0.12;

/**
 * Width of the picture of the surroundings by quality, in pixels (it is half as tall). three.js turns it into a cube
 * a quarter as wide for the reflections, so 512 gives faces of 128 pixels, under a degree each: sharp enough for the
 * horizon to show crisply in gloss paint, glass and the dragon's eyes. 128 blurred every reflection by about 3°.
 */
const SURROUNDINGS_WIDTH: Record<QualityTier, number> = { low: 256, medium: 512, high: 512, ultra: 512 };
/** The sky is painted again when the sun has moved more than this (cosine of the angle). */
const SUN_MOVED = Math.cos((2 * Math.PI) / 180);

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** A number from 0 to 1 that looks random but is always the same for the same two whole numbers. */
function hash(ix: number, iy: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise from 0 to 1 over a grid of cells, repeating every `period` cells along x so it joins up all the way round. */
function noise(x: number, y: number, period: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const a = hash(x0, iy);
  const b = hash(x1, iy);
  const c = hash(x0, iy + 1);
  const d = hash(x1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * The height of the far skyline all the way round, as the sine of its elevation, for each column of the picture:
 * ridges between about 0.7° and 3° above the horizon, as hills and far rock stand when seen from the air. Waves of
 * whole numbers of cycles round the circle, so the skyline meets itself behind the vehicle without a step.
 */
function skylineHeights(width: number): Float32Array {
  const heights = new Float32Array(width);
  for (let i = 0; i < width; i++) {
    const a = ((i + 0.5) / width) * Math.PI * 2;
    const wave =
      0.5 * Math.sin(3 * a + 1.3) +
      0.3 * Math.sin(7 * a + 4.1) +
      0.18 * Math.sin(13 * a + 2.2) +
      0.12 * Math.abs(Math.sin(29 * a + 0.7)) +
      0.06 * Math.sin(53 * a + 5.3);
    heights[i] = 0.012 + 0.04 * clamp((wave + 1.04) / 2.2, 0, 1);
  }
  return heights;
}

/** Materials that take light: the standard and physical node materials, and anything built on them. */
function isLit(material: THREE.Material): material is THREE.MeshStandardNodeMaterial {
  return (material as THREE.MeshStandardNodeMaterial).isMeshStandardNodeMaterial === true;
}

export function createVehicleLighting(scene: THREE.Scene, options: VehicleLightingOptions): VehicleLighting {
  const found: { sun: THREE.DirectionalLight | null; sky: THREE.HemisphereLight | null } = { sun: null, sky: null };
  scene.traverse((object) => {
    if (!found.sun && (object as THREE.DirectionalLight).isDirectionalLight) found.sun = object as THREE.DirectionalLight;
    if (!found.sky && (object as THREE.HemisphereLight).isHemisphereLight) found.sky = object as THREE.HemisphereLight;
  });
  const { sun, sky } = found;

  const width = SURROUNDINGS_WIDTH[options.quality];
  const height = width / 2;
  const skyline = skylineHeights(width);
  const data = new Float32Array(width * height * 4);
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const sunDirection = new THREE.Vector3(0.3, 0.6, 0.4).normalize();
  /** Where the sun was when the vehicle was last lit (see sunMoved). */
  const litFrom = new THREE.Vector3(0, 0, 0);
  const painted = new THREE.Vector3(0, 0, 0);
  const lit: THREE.MeshStandardNodeMaterial[] = [];

  // The vehicle's own sun. It is only on the vehicle layer, so the scene's other materials, which take every light
  // the camera can see, never pick it up: only the vehicle's materials have it, by name, in their lights.
  const own = new THREE.DirectionalLight();
  own.layers.set(VEHICLE_LAYER);
  const shadowSize = sun ? SHADOW_MAP[options.quality] : 0;
  let shadowNode: LeanShadowNode | null = null;
  if (shadowSize > 0) {
    own.castShadow = true;
    own.shadow.mapSize.set(shadowSize, shadowSize);
    own.shadow.camera.layers.set(VEHICLE_LAYER);
    own.shadow.bias = -0.0004;
    own.shadow.normalBias = 0.02;
    // Written out in fewer bytes each frame. The shadow camera is only as deep as the vehicle (see
    // update), so a 16-bit depth steps a fraction of a millimetre, and the bias is 26 of those steps.
    shadowNode = new LeanShadowNode(own, own.shadow);
    (own.shadow as THREE.LightShadow & { shadowNode?: THREE.ShadowNode }).shadowNode = shadowNode;
    options.renderer.shadowMap.enabled = true;
  }
  scene.add(own, own.target);
  // The light from every side where the world says there is some (lightBy). An ambient light of intensity pi has
  // a surface give off its own colour times the light's colour, as the world's own stonework does in that light.
  const fill = new THREE.AmbientLight(0x000000, Math.PI);
  fill.layers.set(VEHICLE_LAYER);
  const lightsNode = sun ? lights([own, fill]) : null;
  /** How dark the sheets from groundShadow draw the vehicle's shadow: less in the scenery's shade, where there is no sun to block. */
  const groundDarkness = uniform(GROUND_SHADOW);
  const sheets: THREE.Mesh[] = [];
  let shade = 1;
  let reach = 0;
  const sunBrightness = new THREE.Color(1, 0.95, 0.85);
  /** The sky and the ground as paint() found them, before any share of them is shut out (lightBy). */
  const skyLight = new THREE.Color(0.25, 0.3, 0.36);
  const groundLight = new THREE.Color(0.12, 0.11, 0.09);
  /** How the world says the vehicle's spot is lit, if it says (lightBy), what it said last, and how strongly each material reflected its surroundings as it came. */
  let localLight: LocalLight | null = null;
  const here: WalkLight = { sky: 1, glow: [0, 0, 0] };
  let skyShare = 1;
  const envStrength = new Map<THREE.Material, number>();

  function readSun(): void {
    if (!sun) return;
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    const from = new THREE.Vector3().setFromMatrixPosition(sun.matrixWorld);
    const to = new THREE.Vector3().setFromMatrixPosition(sun.target.matrixWorld);
    const direction = from.sub(to);
    if (direction.lengthSq() > 1e-8) sunDirection.copy(direction.normalize());
  }

  function paint(): void {
    // The hemisphere light's colours, as the brightness of the sky itself. A hemisphere light of
    // colour c and intensity i lights an upward face as much as a whole sky of brightness c * i / pi.
    const skyColour = sky ? sky.color.clone().multiplyScalar(sky.intensity / Math.PI) : new THREE.Color(0.25, 0.3, 0.36);
    const groundColour = sky ? sky.groundColor.clone().multiplyScalar(sky.intensity / Math.PI) : new THREE.Color(0.12, 0.11, 0.09);
    const sunColour = sun ? sun.color.clone().multiplyScalar(sun.intensity / Math.PI) : new THREE.Color(1, 0.95, 0.85);
    skyLight.copy(skyColour);
    groundLight.copy(groundColour);
    lightSurroundings();
    sunBrightness.copy(sunColour);
    // Overhead the sky is deeper; toward the horizon it is brighter and takes on a little of the sun's colour, as haze does.
    const zenith = skyColour.clone().multiplyScalar(0.8);
    const sunTint = sunColour.clone().multiplyScalar(1 / Math.max(1e-6, Math.max(sunColour.r, sunColour.g, sunColour.b)));
    const skyBrightness = 0.2126 * skyColour.r + 0.7152 * skyColour.g + 0.0722 * skyColour.b;
    const horizon = skyColour.clone().multiplyScalar(1.25).lerp(sunTint.multiplyScalar(skyBrightness * 1.6), 0.3);
    // Far ridges stand pale in the haze, darker than the sky behind them; land just below the horizon is seen through
    // some of that haze, and darkens to the ground's own colour looking more steeply down. The land stays well
    // darker than the sky at the horizon, as it is from the air, so the horizon shows as a line in gloss paint.
    const ridge = horizon.clone().lerp(groundColour, 0.4);
    const { x: sx, y: sy, z: sz } = sunDirection;
    const colour = new THREE.Color();
    const below = new THREE.Color();
    // Edges a pixel wide, so the horizon and skyline are as crisp as the picture allows.
    const pixel = Math.PI / height;
    for (let j = 0; j < height; j++) {
      // Rows run from straight down (v = 0) to straight up, as three.js reads an equirectangular picture.
      const elevation = ((j + 0.5) / height - 0.5) * Math.PI;
      const dy = Math.sin(elevation);
      const across = Math.cos(elevation);
      const high = Math.sqrt(Math.max(0, dy));
      const skyShare = smoothstep(-pixel, pixel, dy);
      const down = Math.max(0, -elevation);
      const depth = smoothstep(0, 0.3, down);
      for (let i = 0; i < width; i++) {
        const azimuth = ((i + 0.5) / width - 0.5) * Math.PI * 2;
        const dx = across * Math.cos(azimuth);
        const dz = across * Math.sin(azimuth);
        colour.copy(horizon).lerp(zenith, high);
        colour.lerp(ridge, smoothstep(-pixel, pixel, skyline[i] - dy));
        if (skyShare < 1) {
          // The land: patches of lighter and darker ground (clearings, rock, mist, forest), drawn closer together
          // toward the horizon as distance foreshortens them, and fading into the haze there.
          const u = (i / width) * 48;
          const v = 3 / (down + 0.15);
          const patches = 0.65 * noise(u, v, 48) + 0.35 * noise(u * 2, v * 2, 96) - 0.5;
          const patchiness = 0.44 * smoothstep(0, 0.15, down);
          below.copy(groundColour).multiplyScalar((0.82 + 0.18 * (1 + dy)) * (1 + patchiness * patches));
          below.lerp(ridge, (1 - depth) * 0.5);
          colour.lerp(below, 1 - skyShare);
        }
        // A bright haze around the sun.
        const toSun = Math.max(0, dx * sx + dy * sy + dz * sz);
        const glow = 0.035 * toSun ** 6 + 0.3 * toSun ** 48;
        const k = (j * width + i) * 4;
        data[k] = colour.r + sunColour.r * glow;
        data[k + 1] = colour.g + sunColour.g * glow;
        data[k + 2] = colour.b + sunColour.b * glow;
        data[k + 3] = 1;
      }
    }
    texture.needsUpdate = true;
    texture.needsPMREMUpdate = true;
    painted.copy(sunDirection);
  }

  /** The sky and the ground around the vehicle for shaders that light what no light reaches (`surroundings`), less what the world shuts out, with its light from every side. */
  function lightSurroundings(): void {
    const [r, g, b] = here.glow;
    surroundings.sky.value.copy(skyLight).multiplyScalar(here.sky);
    surroundings.ground.value.copy(groundLight).multiplyScalar(here.sky);
    surroundings.sky.value.r += r;
    surroundings.sky.value.g += g;
    surroundings.sky.value.b += b;
    surroundings.ground.value.r += r;
    surroundings.ground.value.g += g;
    surroundings.ground.value.b += b;
  }

  /** Lights the vehicle as `here` says: its reflection of the sky dimmed by the share shut out, and the light from every side. */
  function lightHere(): void {
    if (here.sky !== skyShare) {
      skyShare = here.sky;
      for (const material of lit) material.envMapIntensity = (envStrength.get(material) ?? 1) * skyShare;
    }
    fill.color.setRGB(here.glow[0], here.glow[1], here.glow[2]);
    lightSurroundings();
  }

  readSun();
  paint();
  surroundings.sun.value.copy(sunBrightness);
  surroundings.toSun.value.copy(sunDirection);

  return {
    applyTo(object) {
      object.traverse((child) => {
        child.layers.enable(VEHICLE_LAYER);
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        // See-through parts (a propeller's blur, glows) cast no shadow.
        const solid = materials.every((material) => !material.transparent);
        mesh.castShadow = solid;
        mesh.receiveShadow = true;
        for (const material of materials) {
          if (!isLit(material) || lit.includes(material)) continue;
          material.envMap = texture;
          envStrength.set(material, material.envMapIntensity);
          material.envMapIntensity *= skyShare;
          if (lightsNode) material.lightsNode = lightsNode;
          material.needsUpdate = true;
          lit.push(material);
        }
      });
    },
    sunMoved() {
      readSun();
      return sunDirection.dot(litFrom) < 1 - 1e-7;
    },
    update(bounds, dt) {
      readSun();
      litFrom.copy(sunDirection);
      if (sunDirection.dot(painted) < SUN_MOVED) paint();
      const { center, radius } = bounds;
      if (localLight) {
        localLight(center.x, center.y, center.z, here);
        lightHere();
      }
      if (!sun) return;
      const sunlit = (options.collision ? sunlightAt(options.collision, center, sunDirection, radius, options.ceiling) : 1) * (options.sunlight?.(center.x, center.z) ?? 1);
      shade += (sunlit - shade) * (1 - Math.exp(-dt / SHADE_TIME));
      own.color.copy(sun.color);
      own.intensity = sun.intensity * shade;
      groundDarkness.value = GROUND_SHADOW * shade;
      surroundings.sun.value.copy(sunBrightness).multiplyScalar(shade);
      surroundings.toSun.value.copy(sunDirection);
      // The shadow camera looks down the sun's rays at the vehicle, just wide and deep enough to hold it.
      const distance = radius + 20;
      own.position.copy(center).addScaledVector(sunDirection, distance);
      own.target.position.copy(center);
      own.updateMatrixWorld();
      own.target.updateMatrixWorld();
      if (own.castShadow && Math.abs(radius - reach) > 0.01) {
        reach = radius;
        const camera = own.shadow.camera;
        camera.left = -radius;
        camera.right = radius;
        camera.top = radius;
        camera.bottom = -radius;
        camera.near = Math.max(0.1, distance - radius - 1);
        camera.far = distance + radius + 1;
        camera.updateProjectionMatrix();
      }
    },
    lightBy(light) {
      localLight = light;
      if (light) return;
      here.sky = 1;
      here.glow[0] = here.glow[1] = here.glow[2] = 0;
      lightHere();
    },
    groundShadow(size) {
      if (!lightsNode || !own.castShadow) return null;
      const geometry = new THREE.PlaneGeometry(size, size);
      geometry.rotateX(-Math.PI / 2);
      // Black, as much as the sky's own light on the ground leaves of it; drawn over the ground it lies on.
      const material = new THREE.ShadowNodeMaterial({ color: 0x0a0e18, depthWrite: false });
      const shown = uniform(1);
      material.opacityNode = groundDarkness.mul(shown);
      material.lightsNode = lightsNode;
      material.polygonOffset = true;
      material.polygonOffsetFactor = -2;
      material.polygonOffsetUnits = -2;
      const sheet = new THREE.Mesh(geometry, material);
      sheet.name = "vehicle ground shadow";
      sheet.receiveShadow = true;
      sheet.castShadow = false;
      sheets.push(sheet);
      return {
        sheet,
        show(share) {
          shown.value = Math.min(1, Math.max(0, share));
        },
      };
    },
    dispose() {
      for (const sheet of sheets) {
        sheet.removeFromParent();
        sheet.geometry.dispose();
        (sheet.material as THREE.Material).dispose();
      }
      sheets.length = 0;
      for (const material of lit) {
        if (material.envMap === texture) material.envMap = null;
        if (material.lightsNode === lightsNode) material.lightsNode = null;
        material.envMapIntensity = envStrength.get(material) ?? material.envMapIntensity;
      }
      lit.length = 0;
      envStrength.clear();
      texture.dispose();
      shadowNode?.dispose();
      own.shadow.dispose();
      scene.remove(own, own.target);
    },
  };
}

/**
 * How much of the sun reaches a vehicle at `center`, 1 in full sun to 0 in full shade. Steps from the vehicle
 * toward the sun through the world's distance field, keeping the narrowest gap it passes as a share of the soft
 * edge's width there: the edge is as wide as the vehicle where the rock is close, and wider the farther away
 * the rock is, as a real shadow's edge is.
 */
export function sunlightAt(field: CollisionField, center: THREE.Vector3, toSun: THREE.Vector3, size: number, ceiling: number): number {
  if (toSun.y <= 0.02) return 1;
  const half = Math.max(1, size * 0.5);
  let travelled = half;
  let narrowest = Infinity;
  for (let step = 0; step < 120 && travelled < 1500; step++) {
    const y = center.y + toSun.y * travelled;
    if (y > ceiling) break;
    const gap = field.distance(center.x + toSun.x * travelled, y, center.z + toSun.z * travelled);
    narrowest = Math.min(narrowest, gap / (half + travelled * PENUMBRA_SPREAD));
    if (narrowest <= -1) break;
    travelled += clamp(Math.abs(gap), 1, 60);
  }
  return narrowest === Infinity ? 1 : smoothstep(-1, 1, narrowest);
}
