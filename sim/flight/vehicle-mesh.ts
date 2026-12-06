/**
 * What the vehicles look like. All three are built in code, so the site needs
 * no model files: a small high-wing plane (sim/flight/plane.ts), a flying
 * carpet that ripples as it goes (here), and a Chinese dragon (in
 * sim/flight/dragon/).
 *
 * A vehicle's nose points toward -Z, +Y is up and +X is its right side.
 */
import * as THREE from "three/webgpu";
import { createDragon } from "./dragon";
import { createPlane } from "./plane";
import type { FlightPath } from "./path";

/** The streaks a vehicle leaves in the air: where they start, in the vehicle's own coordinates, and how they look. */
export interface Streaks {
  readonly points: readonly Point[];
  readonly tint: number;
  /** How far behind the vehicle the streak has faded out (m). Keep it shorter than the camera's distance. */
  readonly length: number;
  /** Width where the streak leaves the vehicle, and where it ends (m). */
  readonly widthNear: number;
  readonly widthFar: number;
}

/** How the vehicle is moving this frame, for the parts that move by themselves. */
export interface MeshMotion {
  /** Seconds since the last drawn frame. */
  dt: number;
  /** Seconds flown. */
  time: number;
  /** Speed as a share of cruise speed. */
  pace: number;
  /** m/s */
  speed: number;
  /** 0 at cruise speed, 1 at full boost, below 0 when slower than cruise. */
  boost: number;
  /** Where the vehicle has flown lately, newest first. */
  path: FlightPath;
}

export interface VehicleMesh {
  /** Placed and turned to the vehicle's pose every frame. */
  readonly object: THREE.Object3D;
  /**
   * Parts drawn where they are in the world instead of riding on `object`,
   * such as the dragon's body, which follows the flown path. Added to the
   * scene beside `object`.
   */
  readonly loose?: THREE.Object3D;
  readonly streaks: Streaks;
  /** Moves the parts that move by themselves. Called after `object` has been placed for the frame. */
  update(motion: Readonly<MeshMotion>): void;
  /** Writes a sphere in world space that holds the whole vehicle this frame (after `update`), for the vehicle's own shadow. */
  bounds(sphere: THREE.Sphere): void;
  dispose(): void;
}

export type Point = readonly [x: number, y: number, z: number];

// ----- The carpet -------------------------------------------------------------

const CARPET_WIDTH = 2.8;
const CARPET_LENGTH = 4.2;

/** Paints the carpet's pattern: borders, a field, a medallion and a fringe at both ends. */
function paintCarpet(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 384;
  const pen = canvas.getContext("2d");
  if (!pen) return canvas;
  const { width, height } = canvas;
  const crimson = "#8c1c2b";
  const deep = "#5d1320";
  const gold = "#d8a544";
  const navy = "#1e2a47";
  const cream = "#efe2c4";

  // Fringe: the two short ends.
  pen.fillStyle = cream;
  pen.fillRect(0, 0, width, height);
  pen.fillStyle = "#b9a983";
  for (let x = 3; x < width; x += 8) {
    pen.fillRect(x, 0, 3, 16);
    pen.fillRect(x, height - 16, 3, 16);
  }

  // Borders, from the outside in.
  const frame = (inset: number, top: number, paint: string) => {
    pen.fillStyle = paint;
    pen.fillRect(inset, top, width - inset * 2, height - top * 2);
  };
  frame(0, 16, gold);
  frame(8, 24, navy);
  frame(22, 38, gold);
  frame(27, 43, crimson);

  // Small diamonds along the dark border.
  const diamond = (x: number, y: number, halfWidth: number, halfHeight: number, paint: string) => {
    pen.fillStyle = paint;
    pen.beginPath();
    pen.moveTo(x, y - halfHeight);
    pen.lineTo(x + halfWidth, y);
    pen.lineTo(x, y + halfHeight);
    pen.lineTo(x - halfWidth, y);
    pen.closePath();
    pen.fill();
  };
  for (let y = 46; y < height - 40; y += 22) {
    diamond(15, y, 4, 7, gold);
    diamond(width - 15, y, 4, 7, gold);
  }
  for (let x = 40; x < width - 30; x += 22) {
    diamond(x, 31, 7, 4, gold);
    diamond(x, height - 31, 7, 4, gold);
  }

  // The field: a darker lattice, then the medallion and four corner pieces.
  pen.save();
  pen.beginPath();
  pen.rect(27, 43, width - 54, height - 86);
  pen.clip();
  pen.strokeStyle = deep;
  pen.lineWidth = 2;
  const run = height - 86;
  for (let offset = -run; offset < width; offset += 26) {
    pen.beginPath();
    pen.moveTo(offset, 43);
    pen.lineTo(offset + run, height - 43);
    pen.moveTo(offset, height - 43);
    pen.lineTo(offset + run, 43);
    pen.stroke();
  }
  pen.restore();

  const centreX = width / 2;
  const centreY = height / 2;
  diamond(centreX, centreY, 62, 96, gold);
  diamond(centreX, centreY, 53, 84, navy);
  diamond(centreX, centreY, 38, 62, crimson);
  diamond(centreX, centreY, 20, 34, gold);
  diamond(centreX, centreY, 9, 16, navy);
  for (const [x, y] of [
    [50, 70],
    [width - 50, 70],
    [50, height - 70],
    [width - 50, height - 70],
  ]) {
    diamond(x, y, 15, 20, gold);
    diamond(x, y, 8, 11, navy);
  }
  return canvas;
}

function createCarpet(): VehicleMesh {
  const geometry = new THREE.PlaneGeometry(CARPET_WIDTH, CARPET_LENGTH, 12, 20);
  // Lay it flat, with the top of the pattern toward the nose.
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  position.setUsage(THREE.DynamicDrawUsage);
  const rest = Float32Array.from(position.array);

  const texture = new THREE.CanvasTexture(paintCarpet());
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshStandardNodeMaterial({ map: texture, side: THREE.DoubleSide, roughness: 0.95, metalness: 0 });
  const cloth = new THREE.Mesh(geometry, material);
  const object = new THREE.Group();
  object.add(cloth);

  let phase = 0;
  const ripple = (pace: number) => {
    const array = position.array as Float32Array;
    // Faster flight means a quicker, shallower ripple; at a hover the cloth rolls slowly.
    const height = 0.2 - 0.07 * Math.min(pace, 1.5);
    for (let i = 0; i < array.length; i += 3) {
      const x = rest[i];
      const z = rest[i + 2];
      // 0 at the leading edge, 1 at the trailing edge: the ripple grows as it runs back.
      const along = (z + CARPET_LENGTH / 2) / CARPET_LENGTH;
      const edge = Math.abs(x) / (CARPET_WIDTH / 2);
      const wave = Math.sin(z * 2.1 - phase) * height * (0.3 + 0.7 * along);
      const flutter = Math.sin(z * 4.6 - phase * 1.7 + x * 2.3) * 0.035 * along;
      const curl = edge * edge * (0.05 + 0.06 * Math.sin(phase * 0.6 + z * 1.4 + Math.sign(x)));
      array[i + 1] = wave + flutter + curl;
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
  };
  ripple(0);

  return {
    object,
    // From the two trailing corners.
    streaks: {
      points: [
        [-CARPET_WIDTH / 2, 0, CARPET_LENGTH / 2],
        [CARPET_WIDTH / 2, 0, CARPET_LENGTH / 2],
      ],
      tint: 0xffdf9a,
      length: 5,
      widthNear: 0.05,
      widthFar: 0.14,
    },
    update({ dt, pace }) {
      phase += dt * (3.2 + 5 * Math.min(pace, 2));
      ripple(pace);
    },
    bounds(sphere) {
      sphere.center.copy(object.position);
      sphere.radius = 3.2;
    },
    dispose() {
      object.removeFromParent();
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}

export function createVehicleMesh(id: string): VehicleMesh {
  if (id === "carpet") return createCarpet();
  if (id === "dragon") return createDragon();
  return createPlane();
}
