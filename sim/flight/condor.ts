import * as THREE from "three/webgpu";
import { attribute, float, frontFacing, mix } from "three/tsl";

type Spot = readonly [x: number, y: number, z: number];
type Colour = readonly [number, number, number];

/** Linear RGB: its feathers, the longest of them where the light comes through, the white under its wings, its bare head and its beak. */
const FEATHERS: Colour = [0.022, 0.019, 0.018];
const PALE: Colour = [0.075, 0.066, 0.06];
const LINING: Colour = [0.62, 0.59, 0.54];
const HEAD: Colour = [0.62, 0.2, 0.09];
const BEAK: Colour = [0.6, 0.55, 0.45];
/** The long feathers at each wing tip, spread like fingers. */
const FINGERS = 7;

/** A condor soaring, its head to -Z, 1 from its middle to each wing tip: the wings a little raised, a white lining under them. */
function condorGeometry(): THREE.BufferGeometry {
  const position: number[] = [];
  const above: number[] = [];
  const below: number[] = [];
  const face = (spots: readonly Spot[], top: Colour, under: Colour) => {
    for (let i = 2; i < spots.length; i++) {
      for (const spot of [spots[0], spots[i - 1], spots[i]]) {
        position.push(...spot);
        above.push(...top);
        below.push(...under);
      }
    }
  };
  /** The wing's height at `x` along it: up from the shoulder, and more toward the tip. */
  const rise = (x: number) => 0.03 + 0.06 * x + 0.1 * x * x;
  for (const side of [1, -1]) {
    // Every face is listed so that it is seen from above on both wings.
    const wing = (spots: readonly (readonly [x: number, z: number])[], top: Colour, under: Colour) => {
      const list = spots.map(([x, z]): Spot => [x * side, rise(x), z]);
      face(side > 0 ? list : list.reverse(), top, under);
    };
    const joints = [[0.06, -0.15, -0.03, 0.17], [0.3, -0.23, -0.08, 0.2], [0.52, -0.22, -0.08, 0.19], [0.7, -0.19, -0.07, 0.15]] as const;
    for (let i = 1; i < joints.length; i++) {
      const [x0, lead0, mid0, trail0] = joints[i - 1];
      const [x1, lead1, mid1, trail1] = joints[i];
      wing([[x0, mid0], [x1, mid1], [x1, lead1], [x0, lead0]], FEATHERS, LINING);
      wing([[x0, trail0], [x1, trail1], [x1, mid1], [x0, mid0]], PALE, FEATHERS);
    }
    for (let n = 0; n < FINGERS; n++) {
      const t = n / (FINGERS - 1);
      const root = -0.19 + 0.34 * t;
      const angle = -0.18 + 0.95 * t;
      const long = 0.3 - 0.07 * t;
      const [ax, az] = [Math.cos(angle), Math.sin(angle)];
      wing([[0.69, root + 0.03], [0.7 + ax * long * 0.6, root + az * long * 0.6 + 0.022], [0.7 + ax * long, root + az * long], [0.7 + ax * long * 0.6, root + az * long * 0.6 - 0.018], [0.69, root - 0.03]], FEATHERS, PALE);
    }
  }
  face([[-0.05, 0.02, 0.18], [-0.13, 0.02, 0.44], [0, 0.02, 0.47], [0.13, 0.02, 0.44], [0.05, 0.02, 0.18]], FEATHERS, PALE);
  // Its body, ruff, head and beak.
  for (const [[x, y, z], [wide, high, long], colour] of [
    [[0, 0.015, 0.02], [0.085, 0.07, 0.27], FEATHERS],
    [[0, 0.01, -0.24], [0.055, 0.045, 0.04], LINING],
    [[0, 0, -0.3], [0.034, 0.036, 0.06], HEAD],
    [[0, -0.012, -0.365], [0.014, 0.018, 0.03], BEAK],
  ] as const) {
    const ball = new THREE.IcosahedronGeometry(1, 1).getAttribute("position");
    for (let i = 0; i < ball.count; i++) {
      position.push(x + ball.getX(i) * wide, y + ball.getY(i) * high, z + ball.getZ(i) * long);
      above.push(...colour);
      below.push(...colour);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("above", new THREE.Float32BufferAttribute(above, 3));
  geometry.setAttribute("below", new THREE.Float32BufferAttribute(below, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Room for `count` condors, one draw for them all: each placed by its matrix, its size half its span. */
export function createCondors(count: number): THREE.InstancedMesh {
  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  material.colorNode = mix(attribute("below", "vec3"), attribute("above", "vec3"), float(frontFacing));
  const mesh = new THREE.InstancedMesh(condorGeometry(), material, count);
  mesh.name = "course hazards: condors";
  return mesh;
}
