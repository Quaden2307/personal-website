import * as THREE from "three/webgpu";
import { abs, dFdx, dFdy, float, max, mix, positionLocal, smoothstep, vec3 } from "three/tsl";
import { noise3 } from "../../atmosphere/noise";
import { BELL, EAVE_BELLS, WIND, gust, toWorld } from "./gate";
import type { GatePlane } from "./gateMonkeys";

/**
 * The bronze wind bells hung from the tips of the booth's and the pavilions' upturned eaves (EAVE_BELLS in gate.ts),
 * as on a temple's roof: a small bell, and on a thin rod down through it a clapper inside it and, under its mouth, a
 * bronze plate cut as a cloud, which catches the wind. In the breeze that lifts the ribbons and sways the shrubs
 * (`gust` in gate.ts) the bell rocks a little on its ring and the plate swings and flutters further, so that the
 * clapper strikes the inside of the bell's lip now and then, most of all in a gust. The walker's head, jumping
 * under one, and a paper plane flying into one knock it swinging, and its clapper rings against it as it swings back.
 *
 * Old bronze out of doors: dark brown, with verdigris streaked down from the crown, and the lip rubbed bright where
 * the clapper strikes it. Two instanced meshes in the gate's frame, the bells and the clappers with their plates,
 * placed on the CPU each frame: twelve of each, about seven thousand triangles in all.
 *
 * Each strike is noted for the frame it happens in on the group's userData (`strikes`, see BellStrike), where what
 * makes the sounds can hear it.
 */

/**
 * The bell, metres from where it hangs (y up, so all below 0): its outside from the crown's knob down to the lip,
 * then its inside back up, as [radius, height]. About twelve centimetres across at the mouth.
 */
const PROFILE: readonly (readonly [number, number])[] = [
  [0, -0.022],
  [0.011, -0.024],
  [0.013, -0.034],
  [0.026, -0.04],
  [0.038, -0.048],
  [0.043, -0.062],
  [0.044, -0.09],
  [0.046, -0.118],
  [0.05, -0.142],
  [0.056, -0.156],
  [0.06, -0.161],
  [0.059, -0.166],
  [0.054, -0.165],
  [0.05, -0.158],
  [0.044, -0.142],
  [0.04, -0.118],
  [0.038, -0.09],
  [0.037, -0.064],
  [0.032, -0.052],
  [0.02, -0.046],
  [0, -0.044],
];
/** The ring the bell hangs by, through a hole in the horn: its middle below the hook, its radius and its wire's, metres. */
const RING = { at: 0.012, radius: 0.012, wire: 0.003 } as const;
/**
 * The clapper, metres: its rod hangs from `pivot` below the hook, inside the bell's crown, down through the bell's
 * mouth; its ball is `ball` down the rod, `ballRadius` round; the plate hangs from `plateTop` to `plateFoot` down the
 * rod, `plateHalf` either side of it.
 */
const CLAPPER = { pivot: 0.045, rod: 0.0022, ball: 0.106, ballRadius: 0.011, plateTop: 0.215, plateFoot: BELL.drop - 0.045, plateHalf: 0.036 } as const;
/** How far the rod can swing from the bell's own line before the ball strikes the inside of the lip, radians. */
const STRIKE = 0.3;

/**
 * How far they swing, radians from hanging straight down, as [in still air, more in a full gust]. The bell: `lean`
 * downwind, held, and rocking along and across the wind at about a pendulum's pace for its ring and its body (the
 * square root of g over some 15 cm). The plate, which catches the wind: further downwind, swinging wider and slower
 * on its longer rod, a quick flutter on top of that, and turning about the rod as the wind takes it.
 */
const SWING = {
  bell: { lean: [0.03, 0.1], sway: [0.015, 0.06], across: [0.012, 0.045], rate: 8.1, acrossRate: 7.4, twist: [0.03, 0.12], twistRate: 0.7 },
  plate: { lean: [0.05, 0.42], sway: [0.025, 0.22], across: [0.02, 0.16], rate: 6.3, acrossRate: 5.8, flutter: [0.006, 0.07], flutterRate: 15.7, twist: [0.2, 0.9], twistRate: 1.3 },
} as const;
/**
 * A knock sets a bell swinging away from what knocked it, `bell` radians at the first (the plate `plate`, and a beat
 * behind it), at `rate` radians a second, dying away over `fade` seconds; nothing more after `last`. The walker's
 * head knocks it `head` times that hard, and a paper plane by its speed, `plane` for each metre a second; a bell
 * just knocked is not knocked again for `rest` seconds. A head or a plane knocks what comes within `reach` of the
 * bell's body or its plate; a plane reaches `wings` round its middle.
 */
const KNOCK = { bell: 0.45, plate: 0.7, lag: 0.9, rate: 7.6, fade: 1.3, last: 6, head: 1, plane: 0.09, rest: 0.6, reach: 0.02, wings: 0.1 } as const;
/** How far round a part of the bell reaches for a knock: the body from its middle, the plate from its middle, metres. */
const BODY = { at: 0.1, radius: 0.06 } as const;
const PLATE = { at: CLAPPER.plateTop + (CLAPPER.plateFoot - CLAPPER.plateTop) / 2, radius: 0.05 } as const;

/** Old bronze out of doors (linear RGB): dark brown, its verdigris, and the bright metal where it is rubbed. */
const PATINA = vec3(0.055, 0.035, 0.022);
const VERDIGRIS = vec3(0.07, 0.15, 0.115);
const BRONZE = vec3(0.6, 0.41, 0.2);

/** A clapper striking its bell, for what makes the sound: where, in the world, and how hard, 0 to 1. */
export interface BellStrike {
  x: number;
  y: number;
  z: number;
  strength: number;
}

/** What else at the gate knocks the bells: the walker's head (its middle, in the gate's frame, and its radius), and the paper planes. */
export interface BellKnockers {
  head: { x: number; y: number; z: number; radius: number } | null;
  planes: readonly GatePlane[];
}

export interface GateBells {
  /** The bells and their clappers, in the gate's frame. */
  readonly group: THREE.Group;
  /** Once a frame: they swing to where the wind and anything that knocked them have them. `time` is the sim's clock, seconds. */
  update(time: number, knockers: BellKnockers): void;
  dispose(): void;
}

/** The bell's body and its ring, hanging from the origin. */
function bellGeometry(): THREE.BufferGeometry {
  const body = new THREE.LatheGeometry(
    PROFILE.map(([r, y]) => new THREE.Vector2(r, y)),
    14,
  );
  const ring = new THREE.TorusGeometry(RING.radius, RING.wire, 5, 10);
  ring.translate(0, -RING.at, 0);
  const merged = mergeGeometries([body, ring]);
  body.dispose();
  ring.dispose();
  return merged;
}

/** The clapper: its rod, its ball and the plate under the bell, hanging from the origin (the pivot inside the crown). */
function clapperGeometry(): THREE.BufferGeometry {
  const rod = new THREE.CylinderGeometry(CLAPPER.rod, CLAPPER.rod, CLAPPER.plateTop + 0.01, 4, 1, true);
  rod.translate(0, -(CLAPPER.plateTop + 0.01) / 2, 0);
  const ball = new THREE.SphereGeometry(CLAPPER.ballRadius, 8, 6);
  ball.translate(0, -CLAPPER.ball, 0);
  // The plate: a cloud's head, two lobes either side over a rounded foot that comes to a point, as wind bells' sails
  // are cut. Flat; drawn from both sides.
  const half = CLAPPER.plateHalf;
  const top = -CLAPPER.plateTop;
  const foot = -CLAPPER.plateFoot;
  const tall = top - foot;
  const shape = new THREE.Shape();
  shape.moveTo(0, top);
  shape.quadraticCurveTo(-half * 0.55, top + tall * 0.02, -half * 0.75, top - tall * 0.16);
  shape.quadraticCurveTo(-half * 1.15, top - tall * 0.2, -half, top - tall * 0.42);
  shape.quadraticCurveTo(-half * 0.9, top - tall * 0.72, 0, foot);
  shape.quadraticCurveTo(half * 0.9, top - tall * 0.72, half, top - tall * 0.42);
  shape.quadraticCurveTo(half * 1.15, top - tall * 0.2, half * 0.75, top - tall * 0.16);
  shape.quadraticCurveTo(half * 0.55, top + tall * 0.02, 0, top);
  const plate = new THREE.ShapeGeometry(shape, 4);
  const merged = mergeGeometries([rod, ball, plate]);
  rod.dispose();
  ball.dispose();
  plate.dispose();
  return merged;
}

/** Joins geometries' positions and normals (and their indices) into one, for one draw. */
function mergeGeometries(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const part of parts) {
    const base = positions.length / 3;
    const position = part.getAttribute("position");
    const normal = part.getAttribute("normal");
    for (let i = 0; i < position.count; i++) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
    }
    const index = part.getIndex();
    if (index) for (let i = 0; i < index.count; i++) indices.push(base + index.getX(i));
    else for (let i = 0; i < position.count; i++) indices.push(base + i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Old bronze: dark brown, verdigris streaked down from the top (more toward the crown, where rain sits longest), and
 * bright metal where it is rubbed, from `rubbed[0]` to `rubbed[1]` metres below where it hangs: a bell's lip, inside
 * and out, and the clapper's ball where it strikes. The scene has nothing for metal to mirror, so even the rubbed
 * metal keeps much of its colour as a matt surface would.
 */
function createBronzeMaterial(rubbed: readonly [number, number], sides: THREE.Side): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ side: sides });
  const p = positionLocal;
  const depth = p.y.negate();
  // Streaks: noise drawn out up and down, about a centimetre across; where a pixel spans more than a few millimetres,
  // the share of verdigris they come to on average.
  const pixel = max(abs(dFdx(p.x)).add(abs(dFdy(p.x))), abs(dFdx(p.y)).add(abs(dFdy(p.y))));
  const streaks = noise3(vec3(p.x.mul(90), p.y.mul(22), p.z.mul(90)));
  const crown = float(1).sub(smoothstep(0.05, 0.13, depth));
  const streaked = smoothstep(0.18, 0.5, streaks.add(crown.mul(0.22)));
  const verdigris = mix(streaked, crown.mul(0.18).add(0.1), smoothstep(0.004, 0.016, pixel)).mul(0.6);
  const shine = smoothstep(rubbed[0] - 0.006, rubbed[0], depth).mul(float(1).sub(smoothstep(rubbed[1], rubbed[1] + 0.006, depth)));
  material.colorNode = mix(mix(PATINA, VERDIGRIS, verdigris), BRONZE, shine.mul(0.7));
  material.metalnessNode = mix(float(0.2), float(0.45), shine);
  material.roughnessNode = mix(float(0.62).sub(verdigris.mul(0.1)), float(0.34), shine);
  return material;
}

/** Makes the bells. */
export function createGateBells(): GateBells {
  const group = new THREE.Group();
  group.name = "gate-bells";
  const strikes: BellStrike[] = [];
  group.userData.strikes = strikes;

  const bellShape = bellGeometry();
  const clapperShape = clapperGeometry();
  const bellMaterial = createBronzeMaterial([0.152, 0.2], THREE.FrontSide);
  // The clapper's ball is rubbed bright round its middle, where it strikes; its plate is flat, seen from both sides.
  const clapperMaterial = createBronzeMaterial([CLAPPER.ball - CLAPPER.ballRadius * 0.4, CLAPPER.ball + CLAPPER.ballRadius * 0.4], THREE.DoubleSide);
  const count = EAVE_BELLS.length;
  const bells = new THREE.InstancedMesh(bellShape, bellMaterial, count);
  const clappers = new THREE.InstancedMesh(clapperShape, clapperMaterial, count);
  bells.name = "gate-bell-bodies";
  clappers.name = "gate-bell-clappers";
  // A sphere round all their hooks, wide enough for them to swing in: their places change every frame.
  const middle = new THREE.Vector3();
  for (const hook of EAVE_BELLS) middle.add(new THREE.Vector3(hook.x, hook.y, hook.z));
  middle.divideScalar(count);
  let radius = 0;
  for (const hook of EAVE_BELLS) radius = Math.max(radius, middle.distanceTo(new THREE.Vector3(hook.x, hook.y, hook.z)));
  for (const mesh of [bells, clappers]) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Far too small for the sun's shadow map to show their shadows.
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.boundingSphere = new THREE.Sphere(middle.clone(), radius + BELL.drop + 0.2);
    group.add(mesh);
  }

  // Each bell's own times to swing and turn at, so that no two move in step.
  const phases = EAVE_BELLS.map((_, i) => [0, 1, 2, 3, 4, 5, 6].map((k) => (i * (2.39996 + k * 0.61803) + k * 1.7) % (Math.PI * 2)));
  // The last knock on each: when, which way (a unit step in the gate's x and z), and how hard (a share of KNOCK's).
  const knockTime = new Float64Array(count).fill(-1e9);
  const knockX = new Float32Array(count);
  const knockZ = new Float32Array(count);
  const knockStrength = new Float32Array(count);
  // Whether each clapper lay against its bell last frame, and how far out it swung from the bell's line.
  const touching = new Uint8Array(count);
  const swungLast = new Float32Array(count);
  let lastTime: number | null = null;
  const lastHead = new THREE.Vector3();
  let hadHead = false;

  const tilt = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const matrix = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const pivot = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);
  const body = new THREE.Vector3();
  const plate = new THREE.Vector3();
  const between = (range: readonly [number, number], blow: number) => range[0] + range[1] * blow;
  /** Turns `into` to tip what hangs straight down so that its foot goes `tx` toward +x and `tz` toward +z (radians), then turns it `twist` about its own line. */
  const hang = (into: THREE.Quaternion, tx: number, tz: number, twist: number) => {
    const angle = Math.hypot(tx, tz);
    if (angle > 1e-6) into.setFromAxisAngle(axis.set(-tz / angle, 0, tx / angle), angle);
    else into.identity();
    return into.multiply(turn.setFromAxisAngle(up, twist));
  };
  /** The point `down` metres along the line of what hangs from `from` turned by `turned`. */
  const along = (into: THREE.Vector3, from: THREE.Vector3, turned: THREE.Quaternion, down: number) => into.set(0, -down, 0).applyQuaternion(turned).add(from);

  const update = (time: number, knockers: BellKnockers) => {
    strikes.length = 0;
    // A clock that jumped back (the page's clock started again) forgets the knocks.
    const back = lastTime !== null && time < lastTime;
    if (back) knockTime.fill(-1e9);
    const dt = lastTime === null || back ? 0 : Math.min(time - lastTime, 0.1);
    lastTime = time;
    const head = knockers.head;
    const headSpeed = head && hadHead && dt > 0 ? Math.hypot(head.x - lastHead.x, head.y - lastHead.y, head.z - lastHead.z) / dt : 0;
    if (head) lastHead.set(head.x, head.y, head.z);
    hadHead = head !== null;

    for (let i = 0; i < count; i++) {
      const hook = EAVE_BELLS[i];
      const blow = gust(hook.x, hook.z, time);
      const phase = phases[i];
      const { bell: b, plate: c } = SWING;
      // In the wind's own frame: along it and across it.
      const bellDown = between(b.lean, blow) + between(b.sway, blow) * Math.sin(time * b.rate + phase[0]);
      const bellAcross = between(b.across, blow) * Math.sin(time * b.acrossRate + phase[1]);
      const plateDown = between(c.lean, blow) + between(c.sway, blow) * Math.sin(time * c.rate + phase[2]) + between(c.flutter, blow) * Math.sin(time * c.flutterRate + phase[3]);
      const plateAcross = between(c.across, blow) * Math.sin(time * c.acrossRate + phase[4]);
      // A knock: a swing away from what knocked it, dying away, the plate a beat behind the bell.
      const since = time - knockTime[i];
      const knocked = since >= 0 && since < KNOCK.last ? knockStrength[i] * Math.exp(-since / KNOCK.fade) : 0;
      const bellKnock = knocked * KNOCK.bell * Math.sin(since * KNOCK.rate);
      const plateKnock = knocked * KNOCK.plate * Math.sin(since * KNOCK.rate - KNOCK.lag);
      const bellX = bellDown * WIND[0] - bellAcross * WIND[1] + bellKnock * knockX[i];
      const bellZ = bellDown * WIND[1] + bellAcross * WIND[0] + bellKnock * knockZ[i];
      let plateX = plateDown * WIND[0] - plateAcross * WIND[1] + plateKnock * knockX[i];
      let plateZ = plateDown * WIND[1] + plateAcross * WIND[0] + plateKnock * knockZ[i];
      // The clapper swings no further from the bell's line than its ball can before it strikes the lip.
      const awayX = plateX - bellX;
      const awayZ = plateZ - bellZ;
      const away = Math.hypot(awayX, awayZ);
      const against = away >= STRIKE;
      if (against) {
        plateX = bellX + (awayX / away) * STRIKE;
        plateZ = bellZ + (awayZ / away) * STRIKE;
        if (!touching[i] && dt > 0) {
          // It strikes as hard as the ball was moving toward the lip, about a metre a second at most.
          const closing = (Math.min(away, STRIKE * 1.6) - swungLast[i]) / dt;
          const strength = Math.min(1, Math.max(0.05, (closing * CLAPPER.ball) / 0.6));
          const [wx, wz] = toWorld(hook.x, hook.z);
          strikes.push({ x: wx, y: hook.y - CLAPPER.pivot - CLAPPER.ball, z: wz, strength });
        }
      }
      touching[i] = against ? 1 : 0;
      swungLast[i] = Math.min(away, STRIKE * 1.6);

      at.set(hook.x, hook.y, hook.z);
      hang(tilt, bellX, bellZ, between(b.twist, blow) * Math.sin(time * b.twistRate + phase[5]));
      bells.setMatrixAt(i, matrix.compose(at, tilt, scale));
      along(pivot, at, tilt, CLAPPER.pivot);
      along(body, at, tilt, BODY.at);
      hang(tilt, plateX, plateZ, between(c.twist, blow) * Math.sin(time * c.twistRate + phase[6]));
      clappers.setMatrixAt(i, matrix.compose(pivot, tilt, scale));
      along(plate, pivot, tilt, PLATE.at);

      // Knocks, by the walker's head or a paper plane: not again so soon after the last.
      if (since < KNOCK.rest) continue;
      const knock = (fromX: number, fromZ: number, strength: number) => {
        const length = Math.hypot(fromX, fromZ);
        knockX[i] = length > 1e-4 ? fromX / length : WIND[0];
        knockZ[i] = length > 1e-4 ? fromZ / length : WIND[1];
        knockStrength[i] = Math.min(1, strength);
        knockTime[i] = time;
      };
      const reaches = (x: number, y: number, z: number, radius: number) =>
        Math.hypot(x - body.x, y - body.y, z - body.z) < radius + BODY.radius + KNOCK.reach || Math.hypot(x - plate.x, y - plate.y, z - plate.z) < radius + PLATE.radius + KNOCK.reach;
      if (head && reaches(head.x, head.y, head.z, head.radius)) {
        // Pushed away from the head's middle, as hard as the head came on (a jump comes up at several metres a second).
        knock(body.x - head.x, body.z - head.z, KNOCK.head * Math.min(1, 0.45 + headSpeed * 0.12));
        continue;
      }
      for (const thrown of knockers.planes) {
        if (thrown.resting || !reaches(thrown.x, thrown.y, thrown.z, KNOCK.wings)) continue;
        knock(thrown.vx, thrown.vz, Math.hypot(thrown.vx, thrown.vy, thrown.vz) * KNOCK.plane);
        break;
      }
    }
    bells.instanceMatrix.needsUpdate = true;
    clappers.instanceMatrix.needsUpdate = true;
  };
  update(0, { head: null, planes: [] });

  return {
    group,
    update,
    dispose() {
      bellShape.dispose();
      clapperShape.dispose();
      bellMaterial.dispose();
      clapperMaterial.dispose();
    },
  };
}
