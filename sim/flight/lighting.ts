/**
 * Light for the vehicles that matches the world they fly through.
 *
 * The worlds light their scenery with a sun and a sky (a hemisphere light).
 * Glossy paint, glass and metal also need something to reflect, or they look
 * like plastic. So this paints a small picture of that same sky all around the
 * vehicle (darker blue overhead, bright and hazy toward the horizon, brightest
 * around the sun, the ground's colour below) and gives it to the vehicle's
 * materials as their surroundings. It takes the place of the hemisphere light
 * on the vehicle, so the sky is not counted twice; the sun stays as it is and
 * gives the sharp highlights.
 *
 * Nothing here is specific to one world: it reads the colours and the sun's
 * direction from whatever lights the world has put in the scene.
 */
import * as THREE from "three/webgpu";
import { lights } from "three/tsl";

export interface VehicleLighting {
  /** Gives every lit material under `object` the sun and the sky's reflection. */
  applyTo(object: THREE.Object3D): void;
  /** Follows the sun if the world has moved it since the sky was painted. */
  update(): void;
  dispose(): void;
}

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

export function createVehicleLighting(scene: THREE.Scene): VehicleLighting {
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
  const lightsNode = sun ? lights([sun]) : null;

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

  return {
    applyTo(object) {
      object.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (!isLit(material) || lit.includes(material)) continue;
          material.envMap = texture;
          if (lightsNode) material.lightsNode = lightsNode;
          material.needsUpdate = true;
          lit.push(material);
        }
      });
    },
    update() {
      readSun();
      if (sunDirection.dot(painted) < SUN_MOVED) paint();
    },
    dispose() {
      for (const material of lit) {
        if (material.envMap === texture) material.envMap = null;
        if (material.lightsNode === lightsNode) material.lightsNode = null;
      }
      lit.length = 0;
      texture.dispose();
    },
  };
}
