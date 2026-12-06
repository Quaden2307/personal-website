/**
 * What the vehicles look like. All three are built in code from simple
 * shapes, so the prototype needs no model files: a small high-wing plane, a
 * flying carpet that ripples as it goes, and a Chinese dragon (in
 * sim/flight/dragon/, since it is much the largest).
 *
 * A vehicle's nose points toward -Z, +Y is up and +X is its right side.
 */
import * as THREE from "three/webgpu";
import { color, dot, float, mix, pow, smoothstep, uv, vec2 } from "three/tsl";
import { createDragon } from "./dragon";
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
  dispose(): void;
}

export type Point = readonly [x: number, y: number, z: number];

interface Part {
  geometry: THREE.BufferGeometry;
  color: number;
}

// ----- Shapes ---------------------------------------------------------------

/**
 * A solid between two four-cornered sections, such as a tapered wing panel.
 * Both sections list their corners in the same order around the edge. The
 * faces are flat and always face outward, whichever way the corners run.
 */
function panel(a: readonly Point[], b: readonly Point[]): THREE.BufferGeometry {
  const quads: Point[][] = [
    [a[0], a[1], a[2], a[3]],
    [b[0], b[1], b[2], b[3]],
  ];
  for (let i = 0; i < 4; i++) quads.push([a[i], a[(i + 1) % 4], b[(i + 1) % 4], b[i]]);

  const centre = new THREE.Vector3();
  for (const point of [...a, ...b]) centre.add(new THREE.Vector3(...point));
  centre.divideScalar(8);

  const positions: number[] = [];
  const normals: number[] = [];
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const normal = new THREE.Vector3();
  const edge = new THREE.Vector3();
  const middle = new THREE.Vector3();
  for (const quad of quads) {
    quad.forEach((point, index) => p[index].set(point[0], point[1], point[2]));
    normal.subVectors(p[1], p[0]).cross(edge.subVectors(p[2], p[0])).normalize();
    middle.copy(p[0]).add(p[1]).add(p[2]).add(p[3]).multiplyScalar(0.25);
    const order = normal.dot(middle.sub(centre)) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    if (order[1] === 2) normal.negate();
    for (const index of order) {
      positions.push(p[index].x, p[index].y, p[index].z);
      normals.push(normal.x, normal.y, normal.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

/** A round bar from one point to another. */
function rod(from: Point, to: Point, radius: number, sides = 8): THREE.BufferGeometry {
  const start = new THREE.Vector3(...from);
  const direction = new THREE.Vector3(...to).sub(start);
  const length = direction.length();
  const geometry = new THREE.CylinderGeometry(radius, radius, length, sides);
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  geometry.applyMatrix4(
    new THREE.Matrix4().compose(start.addScaledVector(direction, length / 2), turn, new THREE.Vector3(1, 1, 1)),
  );
  return geometry;
}

/** A wheel standing upright, rolling along Z. */
function wheel(at: Point, radius: number, width: number): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(radius, radius, width, 14);
  geometry.rotateZ(Math.PI / 2);
  geometry.translate(at[0], at[1], at[2]);
  return geometry;
}

/** A shape turned on a lathe around the vehicle's long axis. Points are [radius, distance toward the nose]. */
function turned(profile: readonly (readonly [radius: number, forward: number])[], tall = 1): THREE.BufferGeometry {
  const geometry = new THREE.LatheGeometry(
    profile.map(([radius, forward]) => new THREE.Vector2(radius, forward)),
    18,
  );
  // The lathe's axis is +Y; lay it down so that it points toward the nose (-Z).
  geometry.rotateX(-Math.PI / 2);
  geometry.scale(1, tall, 1);
  return geometry;
}

/** Joins the parts into one mesh's worth of geometry, each part painted in its own colour. */
function join(parts: readonly Part[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const paint = new THREE.Color();
  for (const part of parts) {
    const flat = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
    const position = flat.getAttribute("position");
    const normal = flat.getAttribute("normal");
    paint.set(part.color);
    for (let i = 0; i < position.count; i++) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      colors.push(paint.r, paint.g, paint.b);
    }
    if (flat !== part.geometry) flat.dispose();
    part.geometry.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

// ----- The plane --------------------------------------------------------------

const CREAM = 0xf3ede0;
const RED = 0xd4452b;
const GLASS = 0x1f2c38;
const DARK = 0x23272c;
const STEEL = 0x8d949a;

/** A wing section at one place along the span: thick at the front, thin at the back. */
function wingSection(x: number, y: number, leading: number, chord: number, thickness: number): Point[] {
  return [
    [x, y + thickness * 0.5, leading],
    [x, y + thickness * 0.16, leading + chord],
    [x, y - thickness * 0.16, leading + chord],
    [x, y - thickness * 0.5, leading],
  ];
}

/** A section of an upright surface (the fin) at one height. */
function finSection(y: number, leading: number, chord: number, thickness: number): Point[] {
  return [
    [-thickness / 2, y, leading],
    [-thickness / 2, y, leading + chord],
    [thickness / 2, y, leading + chord],
    [thickness / 2, y, leading],
  ];
}

/** A section across the cabin at one place along the body. */
function cabinSection(z: number, bottom: number, top: number, halfBottom: number, halfTop: number): Point[] {
  return [
    [-halfBottom, bottom, z],
    [-halfTop, top, z],
    [halfTop, top, z],
    [halfBottom, bottom, z],
  ];
}

function createPlane(): VehicleMesh {
  const parts: Part[] = [];
  const add = (geometry: THREE.BufferGeometry, paint: number) => parts.push({ geometry, color: paint });

  // Body: one turned shape from the tail to the engine cowl, a little taller than it is wide.
  add(
    turned(
      [
        [0.02, -4.25],
        [0.15, -4.08],
        [0.33, -2.7],
        [0.53, -1.2],
        [0.66, 0.1],
        [0.68, 1.2],
        [0.66, 2.05],
      ],
      1.05,
    ),
    CREAM,
  );
  add(
    turned(
      [
        [0.66, 2.05],
        [0.62, 2.5],
        [0.5, 2.92],
        [0.4, 3.02],
        [0.22, 3.02],
      ],
      1.05,
    ),
    RED,
  );
  add(
    turned([
      [0.23, 3.0],
      [0.2, 3.2],
      [0.11, 3.42],
      [0.01, 3.52],
    ]),
    STEEL,
  );

  // Cabin: a glasshouse under the wing, with the windscreen sloping down to the cowl.
  const screenFoot = cabinSection(-2.1, 0.25, 0.5, 0.52, 0.42);
  const screenTop = cabinSection(-1.25, 0.25, 1.06, 0.64, 0.46);
  const cabinBack = cabinSection(0.55, 0.25, 1.06, 0.62, 0.44);
  const fairingEnd = cabinSection(2.0, 0.15, 0.42, 0.3, 0.16);
  add(panel(screenFoot, screenTop), GLASS);
  add(panel(screenTop, cabinBack), GLASS);
  add(panel(cabinBack, fairingEnd), CREAM);

  // Wing: sits on the cabin roof, tapering toward red tips that sweep up a little.
  for (const side of [-1, 1]) {
    const root = wingSection(0, 1.14, -1.3, 1.62, 0.2);
    const outer = wingSection(side * 3.95, 1.26, -1.17, 1.36, 0.16);
    const tip = wingSection(side * 5.25, 1.33, -0.96, 0.95, 0.09);
    add(panel(root, outer), CREAM);
    add(panel(outer, tip), RED);
    // The strut that braces the wing against the body.
    add(rod([side * 0.6, -0.3, -0.55], [side * 2.55, 1.13, -0.5], 0.05), STEEL);

    // Tailplane
    add(panel(wingSection(0, 0.14, 3.1, 1.02, 0.1), wingSection(side * 1.8, 0.14, 3.42, 0.62, 0.06)), CREAM);

    // Main wheels on their legs
    add(rod([side * 0.4, -0.5, -0.62], [side * 1.18, -1.22, -0.58], 0.065), STEEL);
    add(wheel([side * 1.25, -1.3, -0.58], 0.28, 0.17), DARK);
  }

  // Fin: cream below, red above.
  add(panel(finSection(0.12, 2.72, 1.5, 0.1), finSection(1.0, 3.25, 1.0, 0.08)), CREAM);
  add(panel(finSection(1.0, 3.25, 1.0, 0.08), finSection(1.68, 3.66, 0.66, 0.06)), RED);

  // Nose wheel
  add(rod([0, -0.55, -2.3], [0, -1.26, -2.42], 0.055), STEEL);
  add(wheel([0, -1.33, -2.42], 0.23, 0.15), DARK);

  const bodyGeometry = join(parts);
  const bodyMaterial = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05 });
  const body = new THREE.Mesh(bodyGeometry, bodyMaterial);

  // The propeller turns too fast to see, so it is drawn as the blur it leaves: a faint disc with two soft blades.
  const discGeometry = new THREE.CircleGeometry(1.08, 40);
  const discMaterial = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const fromHub = uv().sub(vec2(0.5, 0.5)).mul(2);
  const radius = fromHub.length();
  const blades = pow(fromHub.x.mul(fromHub.x).div(dot(fromHub, fromHub).max(0.0001)), 5);
  const rim = smoothstep(0.95, 1, radius).oneMinus();
  const tips = smoothstep(0.84, 0.9, radius).mul(rim);
  discMaterial.colorNode = mix(color(0x2a2c2e), color(0xe8c15a), tips);
  discMaterial.opacityNode = mix(float(0.07), float(0.3), blades)
    .add(tips.mul(0.16))
    .mul(smoothstep(0.16, 0.24, radius))
    .mul(rim);
  const disc = new THREE.Mesh(discGeometry, discMaterial);
  disc.position.set(0, 0, -3.24);
  disc.renderOrder = 2;

  const object = new THREE.Group();
  object.add(body, disc);

  return {
    object,
    // From the trailing corner of each wing tip.
    streaks: {
      points: [
        [-5.2, 1.33, -0.1],
        [5.2, 1.33, -0.1],
      ],
      tint: 0xffffff,
      length: 13,
      widthNear: 0.05,
      widthFar: 0.26,
    },
    update({ dt, pace }) {
      // Not the real speed of the propeller, only what the eye would catch of it.
      disc.rotation.z -= dt * (5 + 6 * Math.min(pace, 2));
    },
    dispose() {
      object.removeFromParent();
      bodyGeometry.dispose();
      bodyMaterial.dispose();
      discGeometry.dispose();
      discMaterial.dispose();
    },
  };
}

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
