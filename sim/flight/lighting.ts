/**
 * Light for the vehicles that matches the world they fly through.
 *
 * The worlds light their scenery with a sun and a sky (a hemisphere light).
 * Glossy paint, glass and metal also need something to reflect, or they look
 * like plastic. So this paints a small picture of that same sky all around the
 * vehicle (darker blue overhead, bright and hazy toward the horizon, brightest
 * around the sun, the ground's colour below) and gives it to the vehicle's
 * materials as their surroundings. It takes the place of the hemisphere light
 * on the vehicle, so the sky is not counted twice.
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
 * Nothing here is specific to one world: it reads the colours and the sun's
 * direction from whatever lights the world has put in the scene.
 */
import * as THREE from "three/webgpu";
import { lights, uniform } from "three/tsl";
import type { CollisionField, QualityTier } from "../core/types";

export interface VehicleLighting {
  /** Gives every lit material under `object` the sun and the sky's reflection, and lets its solid parts cast shadows. */
  applyTo(object: THREE.Object3D): void;
  /**
   * Once a frame, after the vehicle has been placed: `bounds` is a sphere in world space that holds the whole
   * vehicle. Keeps the vehicle's shadow map on it, dims its sun in the shade of the scenery, and follows the sun
   * if the world has moved it.
   */
  update(bounds: THREE.Sphere, dt: number): void;
  dispose(): void;
}

export interface VehicleLightingOptions {
  renderer: THREE.WebGPURenderer;
  quality: QualityTier;
  /** The world's solid ground and rock, for the shade of the scenery. Without it the vehicle is always in sun. */
  collision?: CollisionField | null;
  /** Nothing in the world stands higher than this, metres: the search for shade stops above it. */
  ceiling: number;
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
/** How much wider the soft edge of the scenery's shade gets for each metre between the vehicle and the rock that casts it. */
const PENUMBRA_SPREAD = 0.01;
/** How quickly the vehicle's light follows a change of shade, seconds. */
const SHADE_TIME = 0.12;

const WIDTH = 128;
const HEIGHT = 64;
/** The sky is painted again when the sun has moved more than this (cosine of the angle). */
const SUN_MOVED = Math.cos((2 * Math.PI) / 180);

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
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

  const data = new Float32Array(WIDTH * HEIGHT * 4);
  const texture = new THREE.DataTexture(data, WIDTH, HEIGHT, THREE.RGBAFormat, THREE.FloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const sunDirection = new THREE.Vector3(0.3, 0.6, 0.4).normalize();
  const painted = new THREE.Vector3(0, 0, 0);
  const lit: THREE.MeshStandardNodeMaterial[] = [];

  // The vehicle's own sun. It is only on the vehicle layer, so the scene's other materials, which take every light
  // the camera can see, never pick it up: only the vehicle's materials have it, by name, in their lights.
  const own = new THREE.DirectionalLight();
  own.layers.set(VEHICLE_LAYER);
  const shadowSize = sun ? SHADOW_MAP[options.quality] : 0;
  if (shadowSize > 0) {
    own.castShadow = true;
    own.shadow.mapSize.set(shadowSize, shadowSize);
    own.shadow.camera.layers.set(VEHICLE_LAYER);
    own.shadow.bias = -0.0004;
    own.shadow.normalBias = 0.02;
    options.renderer.shadowMap.enabled = true;
  }
  scene.add(own, own.target);
  const lightsNode = sun ? lights([own]) : null;
  let shade = 1;
  let reach = 0;
  const sunBrightness = new THREE.Color(1, 0.95, 0.85);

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
    surroundings.sky.value.copy(skyColour);
    surroundings.ground.value.copy(groundColour);
    sunBrightness.copy(sunColour);
    // Overhead the sky is deeper; toward the horizon it is brighter and takes on a little of the sun's colour, as haze does.
    const zenith = skyColour.clone().multiplyScalar(0.8);
    const sunTint = sunColour.clone().multiplyScalar(1 / Math.max(1e-6, Math.max(sunColour.r, sunColour.g, sunColour.b)));
    const skyBrightness = 0.2126 * skyColour.r + 0.7152 * skyColour.g + 0.0722 * skyColour.b;
    const horizon = skyColour.clone().multiplyScalar(1.25).lerp(sunTint.multiplyScalar(skyBrightness * 1.6), 0.3);
    const { x: sx, y: sy, z: sz } = sunDirection;
    const colour = new THREE.Color();
    for (let j = 0; j < HEIGHT; j++) {
      // Rows run from straight down (v = 0) to straight up, as three.js reads an equirectangular picture.
      const elevation = ((j + 0.5) / HEIGHT - 0.5) * Math.PI;
      const dy = Math.sin(elevation);
      const across = Math.cos(elevation);
      const high = Math.sqrt(Math.max(0, dy));
      const skyShare = smoothstep(-0.05, 0.08, dy);
      for (let i = 0; i < WIDTH; i++) {
        const azimuth = ((i + 0.5) / WIDTH - 0.5) * Math.PI * 2;
        const dx = across * Math.cos(azimuth);
        const dz = across * Math.sin(azimuth);
        colour.copy(horizon).lerp(zenith, high);
        // Below the horizon: the ground's colour, a little darker straight down, with the haze over it near the horizon.
        const below = groundColour.clone().multiplyScalar(0.8 + 0.2 * (1 + dy));
        colour.lerp(below, 1 - skyShare);
        // A bright haze around the sun.
        const toSun = Math.max(0, dx * sx + dy * sy + dz * sz);
        const glow = 0.035 * toSun ** 6 + 0.3 * toSun ** 48;
        const k = (j * WIDTH + i) * 4;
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
          if (lightsNode) material.lightsNode = lightsNode;
          material.needsUpdate = true;
          lit.push(material);
        }
      });
    },
    update(bounds, dt) {
      readSun();
      if (sunDirection.dot(painted) < SUN_MOVED) paint();
      if (!sun) return;
      const { center, radius } = bounds;
      const sunlit = options.collision ? sunlightAt(options.collision, center, sunDirection, radius, options.ceiling) : 1;
      shade += (sunlit - shade) * (1 - Math.exp(-dt / SHADE_TIME));
      own.color.copy(sun.color);
      own.intensity = sun.intensity * shade;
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
    dispose() {
      for (const material of lit) {
        if (material.envMap === texture) material.envMap = null;
        if (material.lightsNode === lightsNode) material.lightsNode = null;
      }
      lit.length = 0;
      texture.dispose();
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
function sunlightAt(field: CollisionField, center: THREE.Vector3, toSun: THREE.Vector3, size: number, ceiling: number): number {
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
