/**
 * The Chinese dragon: a long, wingless body covered in scales that follows
 * the head along the path it has flown, four legs with spread claws, a ridge
 * of spines down the back, and hair that streams in the wind: the mane, the
 * whiskers, the beard and the tufts on the elbows and the tail.
 *
 * The head rides on the vehicle's own object, like the plane and the carpet.
 * Everything behind it is drawn in world space and rebuilt every frame from
 * the flown path (sim/flight/path.ts, sim/flight/dragon/body.ts).
 */
import * as THREE from "three/webgpu";
import type { MeshMotion, VehicleMesh } from "../vehicle-mesh";
import { BODY_END, BODY_START, BodyLine, RINGS, type HeadPose } from "./body";
import { buildHead, GOLD, headStrands, HEAD_FRAME, JAW_FRAME, JAW_HINGE, JAW_OPEN, RED } from "./head";
import { createCrestMaterial, createEyeMaterial, createHairMaterial, createScaleMaterial, createSkinMaterial, SCALES_AROUND } from "./materials";
import { cone, ellipsoid, MeshBuilder, mixRgb, rgb, tube, type Vec } from "./shapes";
import { StrandSet, type StrandSpec } from "./strands";

/** Points around each ring of the body. */
const SIDES = 24;
/** The head is modelled at a handy size (sim/flight/dragon/head.ts) and drawn this much larger, so it stands out against the body. */
const HEAD_SCALE = 1.3;

// ----- The ridge of spines down the back ---------------------------------------------------

const CREST_START = 1.5;
const CREST_END = 25.7;
/** Length of one spine along the back (m). */
const SPINE = 0.5;
const SPINES = Math.floor((CREST_END - CREST_START) / SPINE);

/** Rings up each spine, at these shares of its height, and points around each ring. */
const SPINE_HEIGHTS = [0, 0.28, 0.54, 0.78, 1];
const SPINE_RINGS = SPINE_HEIGHTS.length;
const SPINE_SIDES = 6;
/** How far a spine's point curls back toward the tail, as a share of its height. */
const SPINE_SWEEP = 0.55;

/** Height of the spines along the body (m): low at the neck, tallest over the shoulders, small toward the tail. */
function crestHeight(s: number): number {
  const rise = Math.min(1, (s - CREST_START) / 5);
  const fall = Math.max(0, Math.min(1, (CREST_END - s) / 9));
  return 0.14 + 0.36 * Math.sin((rise * Math.PI) / 2) * (0.35 + 0.65 * fall);
}

// ----- Legs -----------------------------------------------------------------------------

/** Where the legs join the body (m behind the head), which pair they are, and where they start in their stroke. */
const LEGS: readonly { s: number; side: 1 | -1; front: boolean; phase: number }[] = [
  { s: 5.6, side: 1, front: true, phase: 0 },
  { s: 5.6, side: -1, front: true, phase: Math.PI },
  { s: 15.4, side: 1, front: false, phase: Math.PI / 2 },
  { s: 15.4, side: -1, front: false, phase: (3 * Math.PI) / 2 },
];
/** Where on a leg the elbow is, in the leg's own frame (x out from the body, y up, z back). */
const ELBOW: Vec = [0.56, -0.5, -0.26];
/** The legs are modelled at a handy size and drawn this much larger. */
const LEG_SCALE = 1.4;

const CLAW = rgb(0xf3ead2);
const CLAW_TIP = rgb(0x6b5a40);
const LEG_RED = RED;
const LEG_ORANGE = rgb(0xc8462a);

/** One leg, the right-hand one, from the shoulder at the origin: upper leg, elbow, forearm, a palm and four claws. */
function buildLeg(): THREE.BufferGeometry {
  const builder = new MeshBuilder();
  tube(builder, [[-0.1, 0.05, 0.02], [0.3, -0.16, -0.08], ELBOW], (t) => 0.27 - 0.11 * t, (t) => mixRgb(LEG_RED, LEG_ORANGE, t * 0.4), {
    segments: 10,
    sides: 12,
  });
  ellipsoid(builder, ELBOW, [0.16, 0.16, 0.18], () => mixRgb(LEG_RED, LEG_ORANGE, 0.4), { rings: 8, sides: 12 });
  const wrist: Vec = [0.63, -1.04, -0.84];
  tube(builder, [ELBOW, [0.64, -0.8, -0.54], wrist], (t) => 0.155 - 0.05 * t, (t) => mixRgb(LEG_ORANGE, GOLD, t * 0.5), {
    segments: 10,
    sides: 12,
  });
  const palm: Vec = [0.63, -1.1, -0.94];
  ellipsoid(builder, palm, [0.15, 0.085, 0.17], () => mixRgb(GOLD, LEG_ORANGE, 0.35), { rings: 8, sides: 12 });
  // Three claws forward, spread like a hawk's, and one behind.
  const fingers: { angle: number; length: number; back?: boolean }[] = [
    { angle: -0.55, length: 0.2 },
    { angle: 0, length: 0.24 },
    { angle: 0.55, length: 0.2 },
    { angle: Math.PI - 0.3, length: 0.14, back: true },
  ];
  for (const finger of fingers) {
    const dx = Math.sin(finger.angle);
    const dz = -Math.cos(finger.angle);
    const knuckle: Vec = [palm[0] + dx * 0.12, palm[1] - 0.01, palm[2] + dz * 0.12];
    const end: Vec = [knuckle[0] + dx * finger.length, knuckle[1] - 0.05, knuckle[2] + dz * finger.length];
    tube(builder, [knuckle, [knuckle[0] + dx * finger.length * 0.5, knuckle[1] + 0.02, knuckle[2] + dz * finger.length * 0.5], end], () => 0.05, () => mixRgb(GOLD, LEG_ORANGE, 0.3), {
      segments: 4,
      sides: 7,
    });
    // The claw hooks down from the end of the finger.
    const tip: Vec = [end[0] + dx * 0.12, end[1] - 0.2, end[2] + dz * 0.12];
    cone(builder, end, tip, 0.05, (t) => mixRgb(CLAW, CLAW_TIP, t * t), [dx * 0.07, 0.04, dz * 0.07]);
  }
  return builder.build();
}

/** A copy of a geometry mirrored left for right, with its faces turned to keep facing out. */
function mirrored(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const copy = geometry.clone();
  copy.scale(-1, 1, 1);
  const index = copy.getIndex();
  if (index) {
    const array = index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < array.length; i += 3) {
      const swap = array[i + 1];
      array[i + 1] = array[i + 2];
      array[i + 2] = swap;
    }
    index.needsUpdate = true;
  }
  copy.computeVertexNormals();
  return copy;
}

// ----- Hair on the legs and the tail ------------------------------------------------------------

const TAIL_FRAME = 2;
const FIRST_LEG_FRAME = 3;
/** Where the tuft on the tail grows from (m behind the head). */
const TAIL_TUFT = 25.6;

function limbStrands(): StrandSpec[] {
  const strands: StrandSpec[] = [];
  const colours = [rgb(0xf2b13e), rgb(0xea7a2b), rgb(0xc9311e)] as const;
  // Flames off each elbow, sweeping back.
  LEGS.forEach((_, leg) => {
    for (let i = 0; i < 3; i++) {
      const lift = 0.06 * i;
      strands.push({
        anchor: FIRST_LEG_FRAME + leg,
        points: [
          [0.02, 0.04 + lift, 0.02],
          [0.16, 0.12 + lift * 1.5, 0.3],
          [0.24, 0.16 + lift * 2, 0.6 - i * 0.04],
          [0.28, 0.3 + lift * 2.4, 0.86 - i * 0.08],
        ],
        radius: 0.07,
        flatten: 0.42,
        thin: [1, 0, 0],
        colours,
        sway: 0.08,
        swayRate: 3.4 + i * 0.3,
        phase: leg * 1.3 + i,
        stream: 0.2,
      });
    }
  });
  // A flame-shaped tuft at the end of the tail: a fan up and down, and a pair to each side.
  for (let i = 0; i < 7; i++) {
    const angle = -1.05 + (2.1 * i) / 6;
    const length = 1.55 + 0.45 * Math.cos(angle * 1.4);
    const up = Math.sin(angle);
    const root: Vec = [0, up * 0.06, 0.12 * Math.abs(up)];
    strands.push({
      anchor: TAIL_FRAME,
      points: [
        root,
        [0, up * 0.32, 0.45 * length],
        [0, up * 0.62 + 0.06, 0.78 * length],
        [0, up * 0.75 + 0.2, length],
      ],
      radius: 0.12 - 0.02 * Math.abs(up),
      flatten: 0.4,
      thin: [1, 0, 0],
      colours,
      sway: 0.2,
      swayRate: 2.6,
      phase: i * 0.8,
      stream: 0.2,
    });
  }
  for (const side of [-1, 1]) {
    strands.push({
      anchor: TAIL_FRAME,
      points: [
        [0, 0, 0.1],
        [side * 0.3, 0.05, 0.6],
        [side * 0.55, 0.12, 1.05],
        [side * 0.68, 0.3, 1.35],
      ],
      radius: 0.09,
      flatten: 0.4,
      thin: [0, 1, 0],
      colours,
      sway: 0.18,
      swayRate: 2.9,
      phase: side,
      stream: 0.2,
    });
  }
  return strands;
}

// ----- The dragon -------------------------------------------------------------------------------

/** How far the mane, legs and spines reach out from the line through the head and the body's rings, metres. */
const BOUNDS_ROOM = 3;

export function createDragon(): VehicleMesh {
  const scaleMaterial = createScaleMaterial();
  const skinMaterial = createSkinMaterial();
  const hairMaterial = createHairMaterial();
  const crestMaterial = createCrestMaterial();
  const eyeMaterial = createEyeMaterial();

  // ----- The head, riding on the vehicle's object ---------------------------------------------------
  const head = buildHead();
  const object = new THREE.Group();
  object.name = "dragon";
  // The head is modelled at a handy size and drawn larger, inside a group of its own so the vehicle's object keeps its unit scale.
  const headParts = new THREE.Group();
  headParts.scale.setScalar(HEAD_SCALE);
  const skull = new THREE.Mesh(head.skin, skinMaterial);
  const eyes = new THREE.Mesh(head.eyes, eyeMaterial);
  const jaw = new THREE.Group();
  jaw.position.set(JAW_HINGE[0], JAW_HINGE[1], JAW_HINGE[2]);
  jaw.add(new THREE.Mesh(head.jaw, skinMaterial));
  headParts.add(skull, eyes, jaw);
  object.add(headParts);

  // ----- Everything behind the head, in world space -----------------------------------------------------
  const loose = new THREE.Group();
  const line = new BodyLine();

  // The body: rings of SIDES points plus a seam point (so the scales wrap without a smear), and a point closing the tail.
  const bodyGeometry = new THREE.BufferGeometry();
  const ringVertices = SIDES + 1;
  const bodyVertices = RINGS * ringVertices + 1;
  const bodyPosition = new THREE.BufferAttribute(new Float32Array(bodyVertices * 3), 3);
  const bodyNormal = new THREE.BufferAttribute(new Float32Array(bodyVertices * 3), 3);
  bodyPosition.setUsage(THREE.DynamicDrawUsage);
  bodyNormal.setUsage(THREE.DynamicDrawUsage);
  const bodyUv = new Float32Array(bodyVertices * 2);
  // Along the body the scales are counted in their own widths, which shrink with the radius.
  const slope = new Float64Array(RINGS);
  let scaleRows = 0;
  for (let i = 0; i < RINGS; i++) {
    if (i > 0) {
      const ds = line.s[i] - line.s[i - 1];
      const width = (Math.PI * (line.radius[i] + line.radius[i - 1])) / SCALES_AROUND;
      scaleRows += ds / width;
    }
    const ahead = Math.max(0, i - 1);
    const behind = Math.min(RINGS - 1, i + 1);
    slope[i] = (line.radius[behind] - line.radius[ahead]) / (line.s[behind] - line.s[ahead]);
    for (let j = 0; j <= SIDES; j++) {
      bodyUv[(i * ringVertices + j) * 2] = j / SIDES;
      bodyUv[(i * ringVertices + j) * 2 + 1] = scaleRows;
    }
  }
  bodyUv[(bodyVertices - 1) * 2] = 0.5;
  bodyUv[(bodyVertices - 1) * 2 + 1] = scaleRows + 0.5;
  const bodyIndex: number[] = [];
  for (let i = 0; i < RINGS - 1; i++) {
    for (let j = 0; j < SIDES; j++) {
      const a = i * ringVertices + j;
      const b = a + 1;
      const c = a + ringVertices + 1;
      const d = a + ringVertices;
      // Seen from outside, going around to the right and back toward the tail.
      bodyIndex.push(a, d, b, b, d, c);
    }
  }
  const tail = bodyVertices - 1;
  for (let j = 0; j < SIDES; j++) {
    const a = (RINGS - 1) * ringVertices + j;
    bodyIndex.push(a, tail, a + 1);
  }
  bodyGeometry.setAttribute("position", bodyPosition);
  bodyGeometry.setAttribute("normal", bodyNormal);
  bodyGeometry.setAttribute("uv", new THREE.BufferAttribute(bodyUv, 2));
  bodyGeometry.setIndex(bodyIndex);
  const body = new THREE.Mesh(bodyGeometry, scaleMaterial);
  body.frustumCulled = false;
  loose.add(body);

  // The ridge of spines: each spine a curved thorn, oval across, sweeping back toward the tail and narrowing to a
  // point, built from rings up its height and smooth-shaded.
  const crestGeometry = new THREE.BufferGeometry();
  const crestVertices = SPINES * SPINE_RINGS * SPINE_SIDES;
  const crestPosition = new THREE.BufferAttribute(new Float32Array(crestVertices * 3), 3);
  const crestNormal = new THREE.BufferAttribute(new Float32Array(crestVertices * 3), 3);
  crestPosition.setUsage(THREE.DynamicDrawUsage);
  crestNormal.setUsage(THREE.DynamicDrawUsage);
  const crestTip = new Float32Array(crestVertices);
  const crestIndex: number[] = [];
  for (let k = 0; k < SPINES; k++) {
    const first = k * SPINE_RINGS * SPINE_SIDES;
    for (let r = 0; r < SPINE_RINGS; r++) {
      for (let j = 0; j < SPINE_SIDES; j++) crestTip[first + r * SPINE_SIDES + j] = SPINE_HEIGHTS[r];
      if (r === SPINE_RINGS - 1) break;
      for (let j = 0; j < SPINE_SIDES; j++) {
        const a = first + r * SPINE_SIDES + j;
        const b = first + r * SPINE_SIDES + ((j + 1) % SPINE_SIDES);
        const c = a + SPINE_SIDES;
        const d = b + SPINE_SIDES;
        crestIndex.push(a, b, c, b, d, c);
      }
    }
  }
  crestGeometry.setAttribute("position", crestPosition);
  crestGeometry.setAttribute("normal", crestNormal);
  crestGeometry.setAttribute("tip", new THREE.BufferAttribute(crestTip, 1));
  crestGeometry.setIndex(crestIndex);
  const crest = new THREE.Mesh(crestGeometry, crestMaterial);
  crest.frustumCulled = false;
  loose.add(crest);

  // Legs: one geometry for the right side, its mirror image for the left.
  const rightLeg = buildLeg();
  const leftLeg = mirrored(rightLeg);
  const legs = LEGS.map((leg) => {
    const mesh = new THREE.Mesh(leg.side > 0 ? rightLeg : leftLeg, skinMaterial);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    loose.add(mesh);
    return mesh;
  });

  // Hair: on the head (riding on the object's frame and the jaw's), and on the legs and the tail.
  const strands = new StrandSet([...headStrands(), ...limbStrands()], hairMaterial);
  loose.add(strands.mesh);
  const frames: THREE.Matrix4[] = [];
  frames[HEAD_FRAME] = headParts.matrixWorld;
  frames[JAW_FRAME] = jaw.matrixWorld;
  frames[TAIL_FRAME] = new THREE.Matrix4();
  LEGS.forEach((_, index) => (frames[FIRST_LEG_FRAME + index] = new THREE.Matrix4()));

  // ----- Per frame -------------------------------------------------------------------------------------
  const headPose: HeadPose = { x: 0, y: 0, z: 0, forwardX: 0, forwardY: 0, forwardZ: -1, upX: 0, upY: 1, upZ: 0 };
  const ringAt = { cx: 0, cy: 0, cz: 0, ux: 0, uy: 1, uz: 0, rx: 1, ry: 0, rz: 0, fx: 0, fy: 0, fz: -1, radius: 0 };
  const basis = new THREE.Matrix4();
  const swing = new THREE.Matrix4();
  const splay = new THREE.Matrix4();
  const shift = new THREE.Matrix4();
  const flip = new THREE.Matrix4().makeScale(-1, 1, 1);
  const grow = new THREE.Matrix4().makeScale(LEG_SCALE, LEG_SCALE, LEG_SCALE);
  const axisX = new THREE.Vector3();
  const axisY = new THREE.Vector3();
  const axisZ = new THREE.Vector3();

  /** The body's centre, facing and radius at `s` metres behind the head, between the two nearest rings. */
  const sample = (s: number) => {
    const share = Math.min(Math.max((s - BODY_START) / (BODY_END - BODY_START), 0), 1) * (RINGS - 1);
    const i = Math.min(RINGS - 2, Math.floor(share));
    const t = share - i;
    const a = i * 3;
    const b = a + 3;
    const mix = (array: Float64Array, k: number) => array[a + k] + (array[b + k] - array[a + k]) * t;
    ringAt.cx = mix(line.centre, 0);
    ringAt.cy = mix(line.centre, 1);
    ringAt.cz = mix(line.centre, 2);
    ringAt.ux = mix(line.up, 0);
    ringAt.uy = mix(line.up, 1);
    ringAt.uz = mix(line.up, 2);
    ringAt.rx = mix(line.right, 0);
    ringAt.ry = mix(line.right, 1);
    ringAt.rz = mix(line.right, 2);
    ringAt.fx = mix(line.forward, 0);
    ringAt.fy = mix(line.forward, 1);
    ringAt.fz = mix(line.forward, 2);
    ringAt.radius = line.radius[i] + (line.radius[i + 1] - line.radius[i]) * t;
    return ringAt;
  };

  /** A world matrix for the body at `s`: x to the body's right, y up its back, z toward the tail. */
  const frameAt = (s: number, out: THREE.Matrix4) => {
    const at = sample(s);
    axisX.set(at.rx, at.ry, at.rz).normalize();
    axisY.set(at.ux, at.uy, at.uz).normalize();
    axisZ.set(-at.fx, -at.fy, -at.fz).normalize();
    out.makeBasis(axisX, axisY, axisZ).setPosition(at.cx, at.cy, at.cz);
    return at;
  };

  const writeBody = () => {
    const positions = bodyPosition.array as Float32Array;
    const normals = bodyNormal.array as Float32Array;
    const { centre, up, right, forward, radius } = line;
    for (let i = 0; i < RINGS; i++) {
      const at = i * 3;
      const r = radius[i];
      const lean = slope[i];
      for (let j = 0; j <= SIDES; j++) {
        const angle = (j / SIDES) * Math.PI * 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        // Around the ring from the top of the back toward the right side.
        const dx = up[at] * c + right[at] * s;
        const dy = up[at + 1] * c + right[at + 1] * s;
        const dz = up[at + 2] * c + right[at + 2] * s;
        const out = (i * ringVertices + j) * 3;
        positions[out] = centre[at] + dx * r;
        positions[out + 1] = centre[at + 1] + dy * r;
        positions[out + 2] = centre[at + 2] + dz * r;
        // Where the body narrows, its surface faces a little toward the tail.
        let nx = dx + forward[at] * lean;
        let ny = dy + forward[at + 1] * lean;
        let nz = dz + forward[at + 2] * lean;
        const length = Math.hypot(nx, ny, nz) || 1;
        nx /= length;
        ny /= length;
        nz /= length;
        normals[out] = nx;
        normals[out + 1] = ny;
        normals[out + 2] = nz;
      }
    }
    const last = (RINGS - 1) * 3;
    const out = tail * 3;
    positions[out] = centre[last] - forward[last] * 0.08;
    positions[out + 1] = centre[last + 1] - forward[last + 1] * 0.08;
    positions[out + 2] = centre[last + 2] - forward[last + 2] * 0.08;
    normals[out] = -forward[last];
    normals[out + 1] = -forward[last + 1];
    normals[out + 2] = -forward[last + 2];
    bodyPosition.needsUpdate = true;
    bodyNormal.needsUpdate = true;
  };

  const writeCrest = () => {
    const positions = crestPosition.array as Float32Array;
    let out = 0;
    for (let k = 0; k < SPINES; k++) {
      const front = CREST_START + k * SPINE;
      const height = crestHeight(front + SPINE * 0.5);
      // Half the base's length along the back and half its width across it.
      const halfLength = SPINE * 0.44;
      const halfWidth = 0.03 + height * 0.09;
      const at = sample(front + SPINE * 0.42);
      // Sunk a little into the back, so no gap shows round the root.
      const lift = at.radius * 0.92;
      const baseX = at.cx + at.ux * lift;
      const baseY = at.cy + at.uy * lift;
      const baseZ = at.cz + at.uz * lift;
      const { ux, uy, uz, rx, ry, rz } = at;
      // Toward the tail.
      const bx = -at.fx;
      const by = -at.fy;
      const bz = -at.fz;
      for (let r = 0; r < SPINE_RINGS; r++) {
        const h = SPINE_HEIGHTS[r];
        // The thorn's middle rises and curls back, more and more toward the point.
        const up = height * h;
        const sweep = height * SPINE_SWEEP * Math.pow(h, 1.7);
        const cx = baseX + ux * up + bx * sweep;
        const cy = baseY + uy * up + by * sweep;
        const cz = baseZ + uz * up + bz * sweep;
        const narrow = Math.pow(1 - h, 0.85);
        const along = halfLength * narrow;
        const across = halfWidth * narrow;
        for (let j = 0; j < SPINE_SIDES; j++) {
          const angle = (j / SPINE_SIDES) * Math.PI * 2;
          const c = Math.cos(angle) * along;
          const sn = Math.sin(angle) * across;
          positions[out * 3] = cx + bx * c + rx * sn;
          positions[out * 3 + 1] = cy + by * c + ry * sn;
          positions[out * 3 + 2] = cz + bz * c + rz * sn;
          out++;
        }
      }
    }
    crestPosition.needsUpdate = true;
    // The thorns bend with the body every frame, so their shading is worked out afresh from the new shape.
    crestGeometry.computeVertexNormals();
  };

  const writeLegs = (time: number, pace: number, boost: number) => {
    const rate = 1.7 + 0.9 * Math.min(pace, 1.5);
    LEGS.forEach((leg, index) => {
      const at = frameAt(leg.s, basis);
      // From the middle of the body out to its side, a little below halfway down, and sunk in a little.
      const angle = leg.side * 1.78;
      const out = at.radius * 0.72;
      const sideX = at.ux * Math.cos(angle) + at.rx * Math.sin(angle);
      const sideY = at.uy * Math.cos(angle) + at.ry * Math.sin(angle);
      const sideZ = at.uz * Math.cos(angle) + at.rz * Math.sin(angle);
      basis.setPosition(at.cx + sideX * out, at.cy + sideY * out, at.cz + sideZ * out);
      // Front legs reach forward, back legs trail; both paddle slowly, and fold back at speed.
      const stroke = Math.sin(time * rate + leg.phase);
      const reach = (leg.front ? 0.3 : -0.4) - 0.55 * boost + stroke * (leg.front ? 0.32 : 0.26);
      swing.makeRotationX(reach);
      splay.makeRotationZ(leg.side * (0.18 + 0.08 * Math.sin(time * rate * 0.5 + leg.phase)));
      const mesh = legs[index];
      mesh.matrix.copy(basis).multiply(splay).multiply(swing).multiply(grow);
      mesh.matrixWorld.copy(mesh.matrix);
      // The elbow tuft hangs from a frame whose x points away from the body on either side.
      const frame = frames[FIRST_LEG_FRAME + index];
      frame.copy(mesh.matrix);
      if (leg.side < 0) frame.multiply(flip);
      frame.multiply(shift.makeTranslation(ELBOW[0], ELBOW[1], ELBOW[2]));
    });
  };

  let breath = 0;
  return {
    object,
    loose,
    // The dragon leaves no streaks: its body already draws its path through the air.
    streaks: { points: [], tint: 0xffffff, length: 1, widthNear: 0, widthFar: 0 },
    update(motion: Readonly<MeshMotion>) {
      const { dt, time, pace, boost } = motion;
      // The jaw opens and closes a little, as if breathing.
      breath += dt;
      jaw.rotation.x = -(JAW_OPEN + 0.07 * Math.sin(breath * 1.3));
      jaw.updateMatrixWorld();

      const matrix = object.matrixWorld.elements;
      headPose.x = matrix[12];
      headPose.y = matrix[13];
      headPose.z = matrix[14];
      headPose.forwardX = -matrix[8];
      headPose.forwardY = -matrix[9];
      headPose.forwardZ = -matrix[10];
      headPose.upX = matrix[4];
      headPose.upY = matrix[5];
      headPose.upZ = matrix[6];
      line.update(headPose, motion.path, { dt, speed: motion.speed, boost });

      writeBody();
      writeCrest();
      writeLegs(time, pace, Math.max(0, boost));
      frameAt(TAIL_TUFT, frames[TAIL_FRAME]);
      strands.update(frames, { time, pace });
    },
    keepOut(point, margin, side) {
      return line.keepOut(point, margin, side);
    },
    hides(from, to, margin, across, side, aside) {
      line.hides(from, to, margin, across, side, aside);
    },
    bounds(sphere) {
      // Round the head and every ring of the body, with room for the mane, the legs and the spines.
      let minX = headPose.x;
      let minY = headPose.y;
      let minZ = headPose.z;
      let maxX = minX;
      let maxY = minY;
      let maxZ = minZ;
      const centre = line.centre;
      for (let i = 0; i < centre.length; i += 3) {
        minX = Math.min(minX, centre[i]);
        maxX = Math.max(maxX, centre[i]);
        minY = Math.min(minY, centre[i + 1]);
        maxY = Math.max(maxY, centre[i + 1]);
        minZ = Math.min(minZ, centre[i + 2]);
        maxZ = Math.max(maxZ, centre[i + 2]);
      }
      sphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
      sphere.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 + BOUNDS_ROOM;
    },
    dispose() {
      object.removeFromParent();
      loose.removeFromParent();
      head.skin.dispose();
      head.jaw.dispose();
      head.eyes.dispose();
      bodyGeometry.dispose();
      crestGeometry.dispose();
      rightLeg.dispose();
      leftLeg.dispose();
      strands.dispose();
      for (const material of [scaleMaterial, skinMaterial, hairMaterial, crestMaterial, eyeMaterial]) material.dispose();
    },
  };
}
