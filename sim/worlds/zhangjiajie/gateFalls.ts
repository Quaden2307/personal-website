import * as THREE from "three/webgpu";
import { abs, attribute, float, mix, mx_noise_float, positionLocal, sin, smoothstep, sqrt, uniform, vec3 } from "three/tsl";
import type { CollisionField } from "../../core/types";
import { FALLS_OUTLET, FOOT, faceAt, slopeHeight, toWorld } from "./gate";
import { offerStudy } from "./gateMaterials";

/**
 * A waterfall on the gate's cliff, left of the stairs, as in Caden's picture of the place: water comes out of
 * a crack in the face and falls down it into the trees on the bank below, in a veil that breaks into strands
 * as it falls, with spray drifting up from where it goes into the treetops.
 *
 * The veil hangs a little way out from the rock, following the face down: where the face juts out below, the
 * water is pushed out over it and churns white; where it falls back, the water falls straight on. Where it
 * reaches the treetops on the bank it falls on among them, straight down to the bank, and fades; a ledge that
 * comes out past it ends it there instead. Where the face, the treetops and the bank are comes from the
 * world's collision data, once they are known (see shade); until then nothing is drawn.
 *
 * Its pattern moves with the water: a mark on the veil at a height is where the water that left the crack a
 * given time ago has fallen to, so the marks speed up and stretch out on the way down, as falling water does.
 * The spray is a few soft puffs facing the camera, each rising and spreading as it fades.
 */

/** Where the water comes out (gate frame x; world y), and the veil's shape. */
const FALLS = {
  x: FALLS_OUTLET.x,
  lip: FOOT + FALLS_OUTLET.height,
  /** How wide the veil is at the crack, metres, and how much wider it grows for each metre it falls. */
  width: 2.6,
  spread: 0.1,
  /**
   * Where the veil hangs: where the collision data say the rock is this far away, metres. They put the rock
   * nearer than it is drawn (along this line by 1.5 to 3.3 m, measured on the bake of 2026-12-09), so at 0
   * the veil never goes into the rock and stays about 2 m out from it.
   */
  standoff: 0,
  /** The crack: where the collision data are this far inside the rock at the lip, about half a metre out from the rock as drawn. */
  crack: -1.5,
  /** How far the water falls on its way out from the crack to where the veil hangs, metres. */
  arc: 2.5,
  /** A face that comes out more than this past the veil from one row to the next, metres, is a ledge the water lands on. */
  ledge: 0.9,
} as const;
/** Metres between the rows of the veil's mesh, and the number of corners across it. */
const ROW = 1;
const ACROSS = 9;
/** Spray puffs, and how long each lasts, seconds. */
const PUFFS = 14;
const PUFF_LIFE = 7;
/** Beyond this, metres from the gate's middle, the waterfall is not drawn. */
const FALLS_SEEN = 2500;
/** The world's clock wraps at this many seconds, so that it keeps its precision on the graphics chip. */
const CLOCK_WRAP = 600;

export interface GateFallsOptions {
  /** Random numbers from 0 up to 1, the same every time for the same seed. */
  random: () => number;
}

export interface GateFalls {
  /** The veil and its spray, in the gate's frame. */
  readonly group: THREE.Group;
  /** Once the world's collisions are known: hangs the veil down the face. */
  shade(collision: CollisionField): void;
  /** Once a frame. `time` is the sim's clock, seconds; `camera` is the camera's place in the gate's frame (y in world metres). */
  update(time: number, camera: { x: number; y: number; z: number }): void;
  dispose(): void;
}

/** Half the veil's width this far below the crack, metres. */
function halfWidth(fallen: number): number {
  return (FALLS.width + FALLS.spread * fallen) / 2;
}

/** Makes the waterfall. */
export function createGateFalls(options: GateFallsOptions): GateFalls {
  const group = new THREE.Group();
  group.name = "gate-falls";
  group.visible = false;
  const clock = uniform(0);
  // Enough rows to reach the bank well out from the foot of the face; shade() draws only those it needs.
  const bottom = FOOT + slopeHeight(FALLS.x, faceAt(FALLS.x) + 20) - 1;
  const rows = Math.max(2, Math.ceil((FALLS.lip - bottom) / ROW) + 1);

  // --- The veil ---------------------------------------------------------------------------------
  const veilGeometry = new THREE.BufferGeometry();
  const positions = new Float32Array(rows * ACROSS * 3);
  const fallen = new Float32Array(rows * ACROSS);
  const across = new Float32Array(rows * ACROSS);
  const churn = new Float32Array(rows * ACROSS);
  const normals = new Float32Array(rows * ACROSS * 3);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < ACROSS; c++) {
      const i = r * ACROSS + c;
      fallen[i] = r * ROW;
      across[i] = (c / (ACROSS - 1)) * 2 - 1;
      normals[i * 3 + 2] = 1;
    }
  }
  const index: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < ACROSS - 1; c++) {
      const a = r * ACROSS + c;
      index.push(a, a + ACROSS, a + 1, a + 1, a + ACROSS, a + ACROSS + 1);
    }
  }
  veilGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  veilGeometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  veilGeometry.setAttribute("fallen", new THREE.BufferAttribute(fallen, 1));
  veilGeometry.setAttribute("across", new THREE.BufferAttribute(across, 1));
  veilGeometry.setAttribute("churn", new THREE.BufferAttribute(churn, 1));
  veilGeometry.setIndex(index);

  /** Where the veil fades out at its foot, metres below the crack: from the first to the second. */
  const fadeFrom = uniform(rows * ROW);
  const fadeTo = uniform(rows * ROW);
  const veilMaterial = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, metalness: 0 });
  veilMaterial.name = "gate falls";
  {
    const drop = attribute<"float">("fallen", "float");
    const side = attribute<"float">("across", "float");
    const white = attribute<"float">("churn", "float");
    // It sways a little across the face, more the farther it has fallen, as the breeze along the cliff takes it.
    const sway = sin(clock.mul(0.45).add(drop.mul(0.05))).add(sin(clock.mul(1.1).add(drop.mul(0.13))).mul(0.35));
    veilMaterial.positionNode = positionLocal.add(vec3(sway.mul(smoothstep(4, 60, drop).mul(0.45)), 0, 0));
    // How long the water at this height has been falling, seconds: the pattern is laid out by that, less the
    // clock, so each mark falls as the water does, faster the farther down.
    const flight = sqrt(drop.add(0.8).mul(2 / 9.81));
    const along = flight.sub(clock);
    // Strands of water, long and narrow, that spread apart as the veil widens; finer streaks in them; and a
    // slower wobble that frays the veil's edges.
    const strands = mx_noise_float(vec3(side.mul(5.5), along.mul(2.2), 0.5)).mul(0.5).add(0.5);
    const fine = mx_noise_float(vec3(side.mul(16), along.mul(6.5), 3.7)).mul(0.5).add(0.5);
    const fray = mx_noise_float(vec3(side.mul(2.1), along.mul(1.3), 7.1));
    // Smooth and glassy where it leaves the crack, in strands with gaps between lower down.
    const broken = smoothstep(3, 30, drop);
    const rope = smoothstep(0.4, 0.7, strands);
    const edge = abs(side).add(fray.mul(mix(float(0.18), float(0.45), broken)));
    const body = float(1).sub(smoothstep(0.62, 1, edge));
    const mist = mix(float(0.6), float(0.2), broken);
    const thick = mist.add(rope.mul(float(1).sub(mist))).mul(fine.mul(0.4).add(0.72));
    const ends = smoothstep(0, 1.2, drop).mul(float(1).sub(smoothstep(fadeFrom, fadeTo, drop)));
    veilMaterial.opacityNode = body.mul(thick).mul(ends).clamp(0, 0.95);
    // Grey-blue and clear where it is a thin sheet, white in its strands and where it churns over a jut of the face.
    const froth = rope.mul(0.55).add(broken.mul(0.3)).add(white).add(fine.mul(0.15)).clamp(0, 1);
    veilMaterial.colorNode = mix(vec3(0.6, 0.66, 0.7), vec3(0.94, 0.96, 0.97), froth);
    veilMaterial.roughnessNode = mix(float(0.2), float(0.75), froth);
    // Spray and foam scatter the sky's light every way: in the cliff's shade the water is still brighter than the rock.
    veilMaterial.emissiveNode = vec3(0.1, 0.105, 0.11).mul(froth.add(0.35));
  }
  const veil = new THREE.Mesh(veilGeometry, veilMaterial);
  veil.name = "gate-falls-veil";
  veil.renderOrder = 2;
  group.add(veil);

  // --- The spray ---------------------------------------------------------------------------------
  // Each puff is a square facing the camera, its corners put on the CPU each frame.
  const sprayGeometry = new THREE.BufferGeometry();
  const sprayPositions = new Float32Array(PUFFS * 4 * 3);
  const sprayNormals = new Float32Array(PUFFS * 4 * 3);
  const sprayUv = new Float32Array(PUFFS * 4 * 2);
  const sprayFade = new Float32Array(PUFFS * 4);
  const sprayIndex: number[] = [];
  for (let p = 0; p < PUFFS; p++) {
    sprayUv.set([0, 0, 1, 0, 1, 1, 0, 1], p * 8);
    const a = p * 4;
    sprayIndex.push(a, a + 1, a + 2, a, a + 2, a + 3);
  }
  sprayGeometry.setAttribute("position", new THREE.BufferAttribute(sprayPositions, 3));
  sprayGeometry.setAttribute("normal", new THREE.BufferAttribute(sprayNormals, 3));
  sprayGeometry.setAttribute("uv", new THREE.BufferAttribute(sprayUv, 2));
  sprayGeometry.setAttribute("fade", new THREE.BufferAttribute(sprayFade, 1));
  sprayGeometry.setIndex(sprayIndex);
  const sprayMaterial = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, roughness: 1, metalness: 0 });
  sprayMaterial.name = "gate falls spray";
  {
    const uv = attribute<"vec2">("uv", "vec2");
    const fade = attribute<"float">("fade", "float");
    const off = uv.sub(0.5).length().mul(2);
    const wisps = mx_noise_float(vec3(uv.mul(3.1), fade.mul(1.7).add(clock.mul(0.05)))).mul(0.5).add(0.5);
    sprayMaterial.opacityNode = float(1).sub(smoothstep(0.2, 1, off)).mul(wisps.mul(0.6).add(0.4)).mul(fade).mul(0.3);
    sprayMaterial.colorNode = vec3(0.94, 0.95, 0.96);
    sprayMaterial.emissiveNode = vec3(0.08, 0.085, 0.09);
  }
  const spray = new THREE.Mesh(sprayGeometry, sprayMaterial);
  spray.name = "gate-falls-spray";
  spray.renderOrder = 3;
  group.add(spray);
  const puffs = Array.from({ length: PUFFS }, () => ({
    phase: options.random() * PUFF_LIFE,
    /** Across the veil's foot, -1 to 1 of its half width. */
    x: options.random() * 2 - 1,
    /** Out from the veil toward the plaza, metres. */
    z: options.random() * 2,
    size: 3 + options.random() * 3,
    rise: 4 + options.random() * 5,
  }));
  /** Where the spray rises from: the veil's middle where it goes into the treetops (or lands on a ledge), gate frame. */
  const foot = new THREE.Vector3();
  let footHalf = 1;

  offerStudy("gate life", "hidden", [veilMaterial, sprayMaterial]);

  const toCamera = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const vertical = new THREE.Vector3(0, 1, 0);

  return {
    group,
    shade(collision) {
      const x = FALLS.x;
      const inmost = faceAt(x) - 40;
      const distance = (y: number, z: number): number => {
        const [wx, wz] = toWorld(x, z);
        return collision.distance(wx, y, wz);
      };
      /** The z where, marching in toward the rock at height y from z = `from`, the collision data first come within `standoff` of a solid. */
      const march = (y: number, from: number, standoff: number): number => {
        let z = from;
        while (z > inmost && distance(y, z) >= standoff) z -= 0.25;
        return z;
      };
      /** The highest the treetops (or the ground) reach under a row of the veil, world y, or -Infinity if the data do not say. */
      const treetops = (z: number, half: number): number => {
        if (!collision.groundHeight) return -Infinity;
        let top = -Infinity;
        for (let k = -2; k <= 2; k++) {
          const [wx, wz] = toWorld(x + (k / 2) * half, z);
          top = Math.max(top, collision.groundHeight(wx, wz));
        }
        return top;
      };

      // Down the face, row by row: where the rock is behind the veil (marching in from a little past the
      // veil's row above, so that a tree or a ledge out in front is not taken for the face), until the water
      // reaches the treetops or a ledge comes out past it.
      const faceZ = new Float32Array(rows);
      const hang = new Float32Array(rows);
      let landed = rows;
      let inTrees = false;
      let reach = -Infinity;
      for (let r = 0; r < rows; r++) {
        const y = FALLS.lip - r * ROW;
        // (The first two rows always fall: the crack is there.)
        if (r > 1 && y <= treetops(reach, halfWidth(r * ROW))) {
          landed = r;
          inTrees = true;
          break;
        }
        if (r > 1 && distance(y, reach + FALLS.ledge) < FALLS.standoff) {
          landed = r;
          break;
        }
        faceZ[r] = march(y, r === 0 ? faceAt(x) + 40 : reach + FALLS.ledge, FALLS.standoff);
        // The water never goes back in toward the rock as it falls: past a jut it falls straight on.
        reach = Math.max(reach, faceZ[r]);
        hang[r] = reach;
      }
      // Out from the crack over the first few metres, as water thrown out level falls: out by the square root of the drop.
      const crack = march(FALLS.lip, faceZ[0], FALLS.crack);
      for (let r = 0; r * ROW < FALLS.arc && r < landed; r++) hang[r] = crack + (hang[r] - crack) * Math.sqrt((r * ROW) / FALLS.arc);
      // Among the trees it falls on straight down to the bank, hidden but for the gaps between them; on a ledge it ends.
      const open = landed - 1;
      let end = open;
      if (inTrees) {
        const bank = FOOT + slopeHeight(x, hang[open]) + 0.3;
        while (end + 1 < rows && FALLS.lip - (end + 1) * ROW >= bank) hang[++end] = hang[open];
      }
      fadeFrom.value = Math.min(landed + 1, end - 3) * ROW;
      fadeTo.value = end * ROW;

      // (Rows past the end are not drawn; they repeat the last, so that the veil's bounds are only what is drawn.)
      for (let row = 0; row < rows; row++) {
        const r = Math.min(row, end);
        // Churning white where the face has just pushed it out, fading over the next few metres, and among the branches.
        const pushed = r > 0 && r < landed && r * ROW > FALLS.arc ? Math.max(0, faceZ[r] - hang[r - 1]) : 0;
        const before = r > 0 ? churn[(r - 1) * ACROSS] * 0.82 : 0;
        const branches = r >= landed ? (r - landed + 1) * 0.3 : 0;
        const white = Math.min(1, Math.max(before, pushed * 0.9, branches));
        const y = FALLS.lip - r * ROW;
        const half = halfWidth(r * ROW);
        for (let c = 0; c < ACROSS; c++) {
          const i = row * ACROSS + c;
          const u = across[i];
          // A little bowed out at its middle, as falling water gathers.
          positions.set([x + u * half, y, hang[r] + (1 - u * u) * 0.25 * Math.min(1, half / 2)], i * 3);
          churn[i] = white;
        }
      }
      veilGeometry.setDrawRange(0, end * (ACROSS - 1) * 6);
      veilGeometry.attributes.position.needsUpdate = true;
      veilGeometry.attributes.churn.needsUpdate = true;
      // Out of view, neither is drawn: the veil's bounds take in its sway, the spray's every puff at its biggest.
      veilGeometry.computeBoundingSphere();
      veilGeometry.boundingSphere!.radius += 1;
      const footY = inTrees ? Math.max(treetops(hang[open], halfWidth(landed * ROW)), FOOT + slopeHeight(x, hang[open])) : FALLS.lip - landed * ROW;
      foot.set(x, footY, hang[open] + 1.5);
      footHalf = halfWidth(landed * ROW);
      sprayGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(foot.x, foot.y + 6, foot.z + 1), footHalf * 1.5 + 12);
      group.visible = true;
    },
    update(time, camera) {
      const shown = Math.hypot(camera.x, camera.z) < FALLS_SEEN;
      veil.visible = shown;
      spray.visible = shown;
      if (!shown) return;
      clock.value = time % CLOCK_WRAP;
      for (let p = 0; p < PUFFS; p++) {
        const puff = puffs[p];
        const age = ((time + puff.phase) % PUFF_LIFE) / PUFF_LIFE;
        // Each puff starts just over the treetops and rises and spreads as it fades.
        centre.set(foot.x + puff.x * footHalf * (0.5 + age), foot.y + 1 + puff.rise * age, foot.z + puff.z);
        toCamera.set(camera.x - centre.x, camera.y - centre.y, camera.z - centre.z).normalize();
        right.crossVectors(vertical, toCamera).normalize();
        up.crossVectors(toCamera, right);
        const size = (puff.size * (0.55 + age)) / 2;
        const fade = Math.sin(age * Math.PI) ** 1.5;
        for (let k = 0; k < 4; k++) {
          const sx = k === 0 || k === 3 ? -1 : 1;
          const sy = k < 2 ? -1 : 1;
          const at = (p * 4 + k) * 3;
          sprayPositions[at] = centre.x + (right.x * sx + up.x * sy) * size;
          sprayPositions[at + 1] = centre.y + (right.y * sx + up.y * sy) * size;
          sprayPositions[at + 2] = centre.z + (right.z * sx + up.z * sy) * size;
          sprayNormals.set([toCamera.x, toCamera.y, toCamera.z], at);
          sprayFade[p * 4 + k] = fade;
        }
      }
      sprayGeometry.attributes.position.needsUpdate = true;
      sprayGeometry.attributes.normal.needsUpdate = true;
      sprayGeometry.attributes.fade.needsUpdate = true;
    },
    dispose() {
      veilGeometry.dispose();
      veilMaterial.dispose();
      sprayGeometry.dispose();
      sprayMaterial.dispose();
    },
  };
}
