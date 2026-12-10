import * as THREE from "three/webgpu";
import { HUNG_LANTERNS, PAPER_LANTERN, WIND, gust } from "./gate";
import { paperLanternGeometry } from "./gateMasonry";

/**
 * The red paper lanterns under the eaves, the booth's two either side of its window and one under each corner of
 * each pavilion's roof (HUNG_LANTERNS in gate.ts), swinging in the breeze that lifts the ribbons on the balustrades
 * and sways the shrubs and the trees (`gust` in gate.ts): each hangs a little downwind always, swings out further as
 * a gust comes through and back as it passes, rocks to and fro on its cord at a pendulum's pace, and turns slowly
 * one way and the other. Their paper glows as the masonry's lanterns' does: they are drawn with its timber.
 *
 * One instanced mesh in the gate's frame, its lanterns' places worked out on the CPU each frame: ten of them.
 */

/**
 * How far a lantern swings, radians from hanging straight down, as [in still air, more in a full gust]: `lean`
 * downwind, held; `sway` to and fro along the wind and `across` it, at `rate` and `acrossRate` radians a second
 * (a pendulum the length of the cord and half the body swings at about the square root of g over that length);
 * and `twist` about its cord, at `twistRate`.
 */
const SWING = {
  lean: [0.04, 0.2],
  sway: [0.02, 0.06],
  across: [0.015, 0.045],
  rate: 4.6,
  acrossRate: 4.1,
  twist: [0.1, 0.35],
  twistRate: 0.6,
} as const;

export interface GateLanterns {
  /** The lanterns, in the gate's frame. */
  readonly mesh: THREE.InstancedMesh;
  /** Once a frame: they swing to where the wind has them. `time` is the sim's clock, seconds. */
  update(time: number): void;
  dispose(): void;
}

/** Makes the lanterns, drawn with `timber`, the masonry's timber material (createTimberMaterial in gateMaterials.ts). */
export function createGateLanterns(timber: THREE.Material): GateLanterns {
  const geometry = paperLanternGeometry();
  const mesh = new THREE.InstancedMesh(geometry, timber, HUNG_LANTERNS.length);
  mesh.name = "gate-lanterns";
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // Too small for the sun's shadow map to show their shadows; they take the shade of the eaves over them.
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  // A sphere round all their hooks, wide enough for them to swing in: their places change every frame.
  const middle = new THREE.Vector3();
  for (const hook of HUNG_LANTERNS) middle.add(new THREE.Vector3(hook.x, hook.y, hook.z));
  middle.divideScalar(HUNG_LANTERNS.length);
  let radius = 0;
  for (const hook of HUNG_LANTERNS) radius = Math.max(radius, middle.distanceTo(new THREE.Vector3(hook.x, hook.y, hook.z)));
  mesh.boundingSphere = new THREE.Sphere(middle, radius + PAPER_LANTERN.drop + 0.4);

  // Each lantern's own times to swing and turn at, so that no two move in step.
  const phases = HUNG_LANTERNS.map((_, i) => [i * 2.39996 + 0.7, i * 1.61803 + 2.1, i * 0.9 + 4.3] as const);
  // A lantern's foot goes downwind as it turns about `along` (the wind turned a quarter round, level), and across
  // the wind as it turns about `back` (against the wind).
  const along = new THREE.Vector3(-WIND[1], 0, WIND[0]);
  const back = new THREE.Vector3(-WIND[0], 0, -WIND[1]);
  const up = new THREE.Vector3(0, 1, 0);
  const tilt = new THREE.Quaternion();
  const side = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);
  const between = (range: readonly [number, number], blow: number) => range[0] + range[1] * blow;

  const update = (time: number) => {
    HUNG_LANTERNS.forEach((hook, i) => {
      const blow = gust(hook.x, hook.z, time);
      const [first, second, third] = phases[i];
      const downwind = between(SWING.lean, blow) + between(SWING.sway, blow) * Math.sin(time * SWING.rate + first);
      const across = between(SWING.across, blow) * Math.sin(time * SWING.acrossRate + second);
      const twist = between(SWING.twist, blow) * Math.sin(time * SWING.twistRate + third);
      tilt.setFromAxisAngle(along, downwind);
      side.setFromAxisAngle(back, across);
      turn.setFromAxisAngle(up, twist);
      tilt.multiply(side).multiply(turn);
      mesh.setMatrixAt(i, matrix.compose(at.set(hook.x, hook.y, hook.z), tilt, scale));
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);

  return {
    mesh,
    update,
    dispose() {
      geometry.dispose();
    },
  };
}
