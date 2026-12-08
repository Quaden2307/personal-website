/**
 * The floor the walker may stand on, drawn as a pale chequered sheet, and the
 * sight the camera tips up toward (WalkToPlane.landmark), drawn as a bright
 * marker. It is only for checking: where the scenery of the walk is not drawn
 * yet it shows what there is to walk on, and where it is drawn it shows
 * whether the drawn plaza, stairs and gate sit where the walk says they do.
 * Shown with `__sim.walk.showFloor(true)`.
 */
import * as THREE from "three/webgpu";
import { float, mix, mod, positionWorld, vec3 } from "three/tsl";
import type { WalkToPlane } from "../core/types";

/** Distance between the points the floor is read at (m), and how far around the walk's own places it is looked for (m). */
const SPACING = 0.5;
const MARGIN = 45;
/** How far above the floor the sheet is drawn (m), so it shows over drawn ground at the same height. */
const LIFT = 0.03;
/** A square of the sheet is left out where the floor steps by more than this across it (m): a wall or a drop. */
const MOST_STEP = 0.45;
/** The landmark's marker is this far across (m): it is seen from a hundred metres and more. */
const MARKER_SIZE = 3;

export interface FloorPreview {
  readonly object: THREE.Object3D;
  dispose(): void;
}

export function createFloorPreview(route: WalkToPlane): FloorPreview {
  // The walk's own places say roughly where its floor is.
  const places = [route.start.position, route.ticket.position, route.plane.position, route.takeoff.position];
  const x0 = Math.floor(Math.min(...places.map((place) => place[0])) - MARGIN);
  const x1 = Math.ceil(Math.max(...places.map((place) => place[0])) + MARGIN);
  const z0 = Math.floor(Math.min(...places.map((place) => place[2])) - MARGIN);
  const z1 = Math.ceil(Math.max(...places.map((place) => place[2])) + MARGIN);
  const columns = Math.round((x1 - x0) / SPACING) + 1;
  const rows = Math.round((z1 - z0) / SPACING) + 1;

  const heights = new Float32Array(columns * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) heights[j * columns + i] = route.floor(x0 + i * SPACING, z0 + j * SPACING) ?? NaN;
  }
  const positions: number[] = [];
  for (let j = 0; j + 1 < rows; j++) {
    for (let i = 0; i + 1 < columns; i++) {
      const a = heights[j * columns + i];
      const b = heights[j * columns + i + 1];
      const c = heights[(j + 1) * columns + i];
      const d = heights[(j + 1) * columns + i + 1];
      if (Number.isNaN(a + b + c + d) || Math.max(a, b, c, d) - Math.min(a, b, c, d) > MOST_STEP) continue;
      const x = x0 + i * SPACING;
      const z = z0 + j * SPACING;
      // Two triangles, facing up.
      positions.push(x, a + LIFT, z, x, c + LIFT, z + SPACING, x + SPACING, b + LIFT, z);
      positions.push(x + SPACING, b + LIFT, z, x, c + LIFT, z + SPACING, x + SPACING, d + LIFT, z + SPACING);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  // One-metre squares, alternately lighter and darker, with every fifth metre of height a shade warmer.
  const square = mod(positionWorld.x.floor().add(positionWorld.z.floor()), 2);
  const band = mod(positionWorld.y.div(5).floor(), 2);
  material.colorNode = mix(vec3(0.62, 0.68, 0.72), vec3(0.8, 0.84, 0.86), square).mul(mix(vec3(1, 1, 1), vec3(1.08, 1.0, 0.9), band));
  material.opacityNode = float(0.72);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "walk floor preview";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  const owned: { dispose(): void }[] = [geometry, material];

  if (route.landmark) {
    const markerGeometry = new THREE.OctahedronGeometry(MARKER_SIZE / 2);
    const markerMaterial = new THREE.MeshBasicNodeMaterial({ color: 0xff3df2, depthTest: false, transparent: true });
    const marker = new THREE.Mesh(markerGeometry, markerMaterial);
    marker.name = "walk landmark";
    marker.position.set(...route.landmark);
    marker.renderOrder = 2;
    marker.castShadow = false;
    marker.receiveShadow = false;
    mesh.add(marker);
    owned.push(markerGeometry, markerMaterial);
  }

  return {
    object: mesh,
    dispose() {
      mesh.removeFromParent();
      for (const thing of owned) thing.dispose();
    },
  };
}
