import * as THREE from "three/webgpu";
import { attribute, cameraPosition, float, smoothstep, uniform } from "three/tsl";
import { CENTRE, FLOOR, FOOT, HEADING, PLAZA, STAIRS, faceAt, slopeHeight, toWorld } from "./gate";
import { offerStudy } from "./gateMaterials";
import { createCardMaterial, createLeafTexture } from "./leaves";
import { CUT_OUT_ORDER, type SceneLight } from "./materials";

/**
 * Low shrubs on the banks either side of the stairs. The forest is cleared from a strip along the stairs, so
 * that its crowns keep out of the walker's camera (see forest.clearing in gate.ts), and without these the
 * banks there read as bare moss all the way up. Each shrub is a low dome of leaf cards drawn as the leaves on
 * the pillars and the crowns are (createCardMaterial in leaves.ts), so the climb goes up between the same
 * leaves as the forest round it. They stand on the bank as gate.ts shapes it (slopeHeight), and they are not
 * solid: they are too low to hide the walker, and the camera goes through them as it goes through the people.
 */

/**
 * Where they grow, in the gate's frame: beside the stairs out to `reach` metres from the axis, beside the paved
 * floor's end, and along the foot of the bank behind the plaza (`margin` metres deep, out to `wide` from the
 * axis), which is cleared of trees too.
 */
const BANKS = {
  /** Clear of the stairs' side walls and of the floor's. */
  stairs: STAIRS.halfWidth + 0.9,
  floor: FLOOR.halfWidth + 0.9,
  reach: 16,
  margin: 10,
  wide: PLAZA.halfWidth + 4,
  /** From a little up the bank past the top of the stairs down to just short of the plaza's wall. */
  top: FLOOR.south - 8,
  bottom: PLAZA.north - 1.2,
} as const;
/** Metres between the places a shrub may stand, and the share of them that have one. */
const SPACING = 1.7;
const FILL = 0.9;
/** Cards per square metre of a shrub's dome, and their width, metres, for the smallest and the largest shrubs. */
const CARDS_PER_M2 = 7;
const CARD_WIDTH = [0.45, 0.75] as const;
/** The shrubs' radius, metres, smallest and largest, and their height as a share of it. */
const RADIUS = [0.55, 1.6] as const;
const HEIGHT = [0.55, 1.05] as const;
/** Seen from further than this, metres, the cards shrink to nothing; past the second, none is drawn. */
const FADE_START = 240;
const FADE_END = 300;
const SEEN = 420;

export interface GateUndergrowth {
  /** The cards, placed in the world (it undoes the placing of the gate's group it is put in). */
  readonly mesh: THREE.Mesh;
  /** Once a frame: turns the cards to face the camera. */
  update(camera: THREE.Camera): void;
  dispose(): void;
}

/**
 * Makes the shrubs. `light` is the scene's, as the other leaf cards take it; `random` gives numbers from 0
 * up to 1, the same every time for the same seed.
 */
export function createGateUndergrowth(light: SceneLight, random: () => number): GateUndergrowth {
  // --- Where the shrubs stand, and their cards -----------------------------------------------------
  const cards: number[] = [];
  const around = new THREE.Vector3();
  const [cos, sin] = [Math.cos(HEADING), Math.sin(HEADING)];
  /** A direction in the gate's frame, turned into the world's. */
  const turn = (x: number, y: number, z: number) => around.set(x * cos + z * sin, y, -x * sin + z * cos);
  for (let z = BANKS.top; z <= BANKS.bottom; z += SPACING) {
    for (let x = -BANKS.wide; x <= BANKS.wide; x += SPACING) {
      const take = random();
      const sx = x + (random() - 0.5) * SPACING * 0.9;
      const sz = z + (random() - 0.5) * SPACING * 0.9;
      const size = random() ** 1.6;
      const tone = 0.12 + 0.62 * random();
      if (take > FILL) continue;
      const off = Math.abs(sx);
      // Off the stairs and the floor, on the bank, and out of the mountain.
      if (off < BANKS.stairs || off > BANKS.wide || sz > BANKS.bottom || sz < BANKS.top) continue;
      if (off > BANKS.reach && sz < BANKS.bottom - BANKS.margin) continue;
      if (sz < FLOOR.south + 1 && off < BANKS.floor) continue;
      if (sz < faceAt(sx) + 1.5) continue;
      const ground = FOOT + slopeHeight(sx, sz);
      const radius = RADIUS[0] + (RADIUS[1] - RADIUS[0]) * size;
      const height = radius * (HEIGHT[0] + (HEIGHT[1] - HEIGHT[0]) * random());
      const width = CARD_WIDTH[0] + (CARD_WIDTH[1] - CARD_WIDTH[0]) * size;
      // A dome: cards spread evenly over it from its top down to a little below its rim, each facing out
      // from it (for its light), a little inside it, and none below the bank where it slopes away.
      const count = Math.max(8, Math.round(2 * Math.PI * radius * radius * CARDS_PER_M2 * (0.6 + 0.4 * height / radius)));
      for (let n = 0; n < count; n++) {
        const up = 1 - 1.2 * ((n + random()) / count);
        const across = Math.sqrt(Math.max(0, 1 - up * up));
        const angle = n * 2.39996 + random() * 0.6;
        const depth = 0.72 + 0.28 * Math.sqrt(random());
        const lx = Math.cos(angle) * across * radius * depth;
        const lz = Math.sin(angle) * across * radius * depth;
        const cx = sx + lx;
        const cz = sz + lz;
        const floor = FOOT + slopeHeight(cx, cz) + width * 0.3;
        const cy = Math.max(floor, ground - 0.15 + up * height * depth);
        const [wx, wz] = toWorld(cx, cz);
        turn(Math.cos(angle) * across / radius, up / height, Math.sin(angle) * across / radius).normalize();
        // Darker low down and deep in, where less light gets in.
        const occlusion = Math.min(0.85, 0.28 + 0.5 * Math.max(0, up + 0.2) + 0.5 * (depth - 0.72));
        cards.push(wx, cy, wz, width, around.x, around.y, around.z, Math.min(1, Math.max(0, tone + (random() - 0.5) * 0.18)), occlusion, random() * Math.PI * 2);
      }
    }
  }
  const total = cards.length / 10;
  const centres = new Float32Array(total * 4);
  const normals = new Float32Array(total * 4);
  const data = new Float32Array(total * 2);
  const middle = new THREE.Vector3();
  for (let i = 0; i < total; i++) {
    centres.set([cards[i * 10], cards[i * 10 + 1], cards[i * 10 + 2], cards[i * 10 + 3]], i * 4);
    normals.set([cards[i * 10 + 4], cards[i * 10 + 5], cards[i * 10 + 6], cards[i * 10 + 7]], i * 4);
    data.set([cards[i * 10 + 8], cards[i * 10 + 9]], i * 2);
    middle.x += cards[i * 10];
    middle.y += cards[i * 10 + 1];
    middle.z += cards[i * 10 + 2];
  }
  middle.divideScalar(Math.max(1, total));
  let radius = 0;
  for (let i = 0; i < total; i++) radius = Math.max(radius, Math.hypot(cards[i * 10] - middle.x, cards[i * 10 + 1] - middle.y, cards[i * 10 + 2] - middle.z));

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute("shrubCardCentre", new THREE.InstancedBufferAttribute(centres, 4));
  geometry.setAttribute("shrubCardNormal", new THREE.InstancedBufferAttribute(normals, 4));
  geometry.setAttribute("shrubCardData", new THREE.InstancedBufferAttribute(data, 2));
  geometry.instanceCount = total;
  geometry.boundingSphere = new THREE.Sphere(middle, radius + CARD_WIDTH[1]);

  // --- How they are drawn ------------------------------------------------------------------------------
  const right = uniform(new THREE.Vector3(1, 0, 0));
  const up = uniform(new THREE.Vector3(0, 1, 0));
  const leafTexture = createLeafTexture(random);
  const centre = attribute<"vec4">("shrubCardCentre", "vec4");
  const normal = attribute<"vec4">("shrubCardNormal", "vec4");
  const extra = attribute<"vec2">("shrubCardData", "vec2");
  const far = centre.xyz.sub(cameraPosition).length();
  const material = createCardMaterial(
    {
      centre: centre.xyz,
      normal: normal.xyz,
      width: centre.w.mul(float(1).sub(smoothstep(FADE_START, FADE_END, far))),
      spin: extra.y,
      tone: normal.w,
      occlusion: extra.x,
    },
    { right, up },
    leafTexture,
    light,
  );
  material.name = "gate undergrowth";
  offerStudy("gate undergrowth", "hidden", [material]);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-undergrowth";
  mesh.renderOrder = CUT_OUT_ORDER;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  // The cards' places are in the world, as the other leaf cards' are (their light is worked out there), so
  // the mesh undoes the placing of the gate's group: its matrix is the inverse of the group's.
  mesh.matrixAutoUpdate = false;
  mesh.matrix.compose(new THREE.Vector3(CENTRE[0], 0, CENTRE[1]), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), HEADING), new THREE.Vector3(1, 1, 1)).invert();
  const camera = new THREE.Vector3();

  return {
    mesh,
    update(view) {
      camera.setFromMatrixPosition(view.matrixWorld);
      mesh.visible = camera.distanceTo(middle) < SEEN + radius;
      if (!mesh.visible) return;
      right.value.setFromMatrixColumn(view.matrixWorld, 0);
      up.value.setFromMatrixColumn(view.matrixWorld, 1);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      leafTexture.dispose();
    },
  };
}
