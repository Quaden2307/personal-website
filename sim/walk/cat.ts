/**
 * The walker's pet as it is drawn (sim/walk/pet.ts moves it): Caden's cat, a seal bicolour ragdoll, as on the site's
 * home page (components/Cat.tsx): white, with a fawn saddle down its back, a brown mask over its face with a white
 * upside-down V from between the eyes to the chin, dark brown ears, a big brown plume of a tail darkening to its
 * tip, and blue eyes. It is built round and simple to go with the gate's cone-and-ball people, and like them it has a
 * big head on a small body, as pets in Roblox games do.
 *
 * Its legs swing as it goes, in pairs at a trot and front and back together at a run, where its body rocks too; it
 * sits up on its haunches, its tail curled round on the floor beside it, and lies down with its paws tucked under; it
 * crouches low with its rump wiggling before a pounce, stretches out in a leap, and bats at a paper plane with a paw.
 * Its head turns to what it looks at, it blinks, and petted it shuts its eyes, holds its tail up and little hearts
 * rise over it.
 *
 * It is lit as the spot it stands on is (WalkToPlane.light, as the walker is), and its shadow is laid on the floor as
 * the paper planes' are (sim/walk/paperPlaneView.ts): a soft dark patch under it and a fainter one cast away from the
 * sun. Its body is one ball pushed out at the haunches and the chest, so it has no seams; its tail is a tube whose
 * rings are worked out afresh each frame on the processor.
 */
import * as THREE from "three/webgpu";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { float, instancedDynamicBufferAttribute, length, materialColor, mix, smoothstep, uniform, uv, vec3, vertexColor } from "three/tsl";
import type { WalkLight, WalkToPlane } from "../core/types";
import { PET, type PetState } from "./pet";

type Ground = WalkToPlane["floor"];

/**
 * The ragdoll's colours (sRGB), from the home page's cat: its white a little toned down, since the gate's sunlight
 * burns pure white out flat, and its fawn greyer, since that sunlight is golden and would turn it orange.
 */
export const CAT_COLOURS = {
  white: 0xebe5d9,
  saddle: 0xbcae9c,
  /** The mask, the tail and the backs of the ears: seal brown, and its darker tips. */
  seal: 0x7a5c43,
  sealDark: 0x3d2e21,
  /** The back of the head, between the saddle and the mask, and the insides of the ears. */
  nape: 0xa38d74,
  earIn: 0xc9a397,
  nose: 0xdf9f95,
  eye: 0x5b8fd6,
} as const;

/**
 * The cat's measures (m), in its own frame before it is drawn `size` times bigger: feet on the ground at the origin,
 * facing -Z. Its hips are `hip` up and `hipBack` behind the middle; its body hangs forward from them, and so does
 * everything but the legs and the tail.
 */
export const CAT = {
  size: 1.12,
  hip: 0.17,
  hipBack: 0.1,
  /** The body: a ball this big each way round its middle, `bodyAt` ahead of the hips, pushed out at the haunches and the chest. */
  body: { x: 0.1, y: 0.092, z: 0.155 },
  bodyAt: -0.085,
  haunch: 0.017,
  ruff: 0.014,
  /** The shoulders (where the front legs hang from) and the hips' sockets, from the hips. */
  shoulder: { x: 0.056, y: -0.03, z: -0.19 },
  socket: { x: 0.06, y: -0.03, z: -0.015 },
  /** From where a leg hangs to the bottom of its paw, and how thick it is. */
  leg: 0.14,
  legRadius: 0.029,
  paw: 0.034,
  /** Where the neck is on the body, and the middle of the head from it, and how big the head is each way. */
  neck: { y: 0.055, z: -0.21 },
  head: { y: 0.082, z: -0.035, x: 0.106, ry: 0.094, rz: 0.098 },
  /** The tail: how many rings along it, how far apart, how many sides each has, and where it starts on the body. */
  tailRings: 15,
  tailApart: 0.022,
  tailSides: 10,
  tailRoot: { y: 0.045, z: 0.05 },
} as const;

/** How quickly it eases from one way of standing to another (s). */
const POSE_EASE = 0.14;
/** How far it tips its body up to sit (radians). */
const SIT_PITCH = 0.62;
/** A trot's stride at its slowest and a run's (m), and the speeds where a trot gives way to a run (m/s). */
const STRIDE = { slow: 0.24, fast: 0.5 } as const;
const RUN_FROM = 4.2;
const RUN_FULL = 6.2;
/** How far a leg swings either way (radians) at a trot and at a run. */
const SWING = { trot: 0.5, run: 0.75 } as const;
/** How far its head turns to look at something (radians): either way, up and down. */
const LOOK = { yaw: 1.1, up: 0.42, down: 0.5 } as const;
/** Hearts while petted: one every `every` seconds, rising `rise` m/s for `life` seconds, each `size` across (m), and at most `most` up. */
const HEARTS = { every: 0.38, rise: 0.22, life: 1.3, size: 0.075, most: 6 } as const;
/** The shadow under it: how dark in the middle, how dark the part cast away from the sun, and the furthest that goes (m). */
const CONTACT_DARK = 0.42;
const CAST_DARK = 0.42;
const CAST_FURTHEST = 1.2;
/** The tail's rounded tip: how many rings it takes. */
const TAIL_CAP = 3;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const ease = (from: number, to: number, dt: number, time = POSE_EASE) => from + (to - from) * (dt > 0 ? 1 - Math.exp(-dt / time) : 1);
const wrap = (angle: number) => angle - Math.PI * 2 * Math.floor((angle + Math.PI) / (Math.PI * 2));

/**
 * How high the hips must be for the body, tipped up `pitch` radians, to rest on the floor: its lowest point is
 * where the ball, turned, reaches furthest down, less how far tipping it raises its middle.
 */
function restingHip(pitch: number): number {
  const { y, z } = CAT.body;
  return Math.hypot(y * Math.cos(pitch), z * Math.sin(pitch)) + CAT.bodyAt * Math.sin(pitch) + 0.004;
}

/** A ball stretched to `r`, at `at`, its vertices coloured by `colour` from its direction out of its middle (before stretching). */
function ball(
  r: { x: number; y: number; z: number },
  at: readonly [number, number, number],
  colour: (nx: number, ny: number, nz: number, out: THREE.Color) => THREE.Color,
  wide = 24,
  tall = 16,
): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, wide, tall);
  const unit = geometry.getAttribute("position").clone();
  geometry.scale(r.x, r.y, r.z);
  geometry.translate(at[0], at[1], at[2]);
  return paint(geometry, (i, out) => colour(unit.getX(i), unit.getY(i), unit.getZ(i), out));
}

/** Gives `geometry` a colour at each vertex, from `colour` with its index. */
function paint(geometry: THREE.BufferGeometry, colour: (i: number, out: THREE.Color) => THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute("position").count;
  const colours = new Float32Array(count * 3);
  const each = new THREE.Color();
  for (let i = 0; i < count; i++) {
    colour(i, each);
    colours[i * 3] = each.r;
    colours[i * 3 + 1] = each.g;
    colours[i * 3 + 2] = each.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  return geometry;
}

/** One colour all over. */
const flat = (hex: number) => {
  const colour = new THREE.Color(hex);
  return (_i: number, out: THREE.Color) => out.copy(colour);
};

/**
 * The body, from the hips: one ball, stretched long, pushed out at the back on either side for the haunches and at
 * the front for the fluffy chest, so that it has no seams. White, with the fawn saddle along the top of the back
 * from behind the shoulders to the tail, over the tops of the haunches.
 */
function bodyGeometry(): THREE.BufferGeometry {
  const sphere = new THREE.SphereGeometry(1, 40, 28);
  sphere.deleteAttribute("uv");
  sphere.deleteAttribute("normal");
  // One vertex where the sphere's edges meet, so that the normals worked out below have no seam.
  const geometry = mergeVertices(sphere);
  sphere.dispose();
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const { x: rx, y: ry, z: rz } = CAT.body;
  const white = new THREE.Color(CAT_COLOURS.white);
  const saddle = new THREE.Color(CAT_COLOURS.saddle);
  const colour = new THREE.Color();
  const colours = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const nx = position.getX(i);
    const ny = position.getY(i);
    const nz = position.getZ(i);
    const haunch = Math.exp(-((Math.abs(nx) - 0.62) ** 2 + (nz - 0.55) ** 2 + (ny + 0.22) ** 2) / 0.1);
    const ruff = Math.exp(-((nz + 0.88) ** 2 + (ny + 0.1) ** 2 + nx * nx * 0.8) / 0.14);
    const out = CAT.haunch * haunch + CAT.ruff * ruff;
    position.setXYZ(i, nx * rx + nx * out, ny * ry + ny * out, nz * rz + nz * out + CAT.bodyAt);
    const back = smooth(0.18, 0.55, ny + 0.25 * haunch) * smooth(-0.62, -0.28, nz);
    colour.copy(white).lerp(saddle, back * (1 - 0.6 * ruff));
    colours[i * 3] = colour.r;
    colours[i * 3 + 1] = colour.g;
    colours[i * 3 + 2] = colour.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** A leg: a capsule hanging from its top at the origin, with a round paw at the bottom, `CAT.leg` down. */
function legGeometry(): THREE.BufferGeometry {
  const length = CAT.leg - CAT.paw - CAT.legRadius;
  const shin = new THREE.CapsuleGeometry(CAT.legRadius, length, 6, 12);
  shin.translate(0, -CAT.legRadius - length / 2, 0);
  const paw = new THREE.SphereGeometry(1, 14, 10);
  paw.scale(CAT.paw * 1.05, CAT.paw * 0.8, CAT.paw * 1.22);
  paw.translate(0, -CAT.leg + CAT.paw * 0.8, -CAT.paw * 0.32);
  for (const part of [shin, paw]) paint(part, flat(CAT_COLOURS.white));
  const merged = mergeGeometries([shin.toNonIndexed(), paw.toNonIndexed()]);
  shin.dispose();
  paw.dispose();
  return merged;
}

/**
 * The head, about its middle: the brown mask and crown, the white upside-down V down the face to the chin, white
 * cheeks either side of a pink nose, the back of the head paler, and the ears, dark brown with pinkish insides.
 */
function headGeometry(): THREE.BufferGeometry {
  const C = CAT_COLOURS;
  const { x, ry, rz } = CAT.head;
  const white = new THREE.Color(C.white);
  const seal = new THREE.Color(C.seal);
  const nape = new THREE.Color(C.nape);
  const skull = ball({ x, y: ry, z: rz }, [0, 0, 0], (nx, ny, nz, out) => {
    out.copy(seal).lerp(nape, smooth(0.0, 0.6, nz));
    const vee = smooth(-0.04, 0.05, 0.2 - 1.35 * Math.abs(nx) - ny) * smooth(0.05, -0.35, nz);
    const chin = smooth(-0.32, -0.58, ny);
    return out.lerp(white, Math.max(vee, chin));
  }, 32, 22);
  const cheeks = [-1, 1].map((side) => ball({ x: 0.027, y: 0.022, z: 0.024 }, [side * 0.021, -0.038, -0.075], (_nx, _ny, _nz, out) => out.copy(white)));
  const nose = ball({ x: 0.012, y: 0.008, z: 0.008 }, [0, -0.02, -0.1], (_nx, _ny, _nz, out) => out.setHex(C.nose), 10, 8);
  const ears = [-1, 1].flatMap((side) =>
    [false, true].map((inside) => {
      // A four-sided cone turned so that a flat face looks forward, leaning out and back a little; the inside a
      // smaller, flatter one laid on its front face.
      const ear = new THREE.ConeGeometry(inside ? 0.024 : 0.037, inside ? 0.05 : 0.07, 4, 1);
      ear.rotateY(Math.PI / 4);
      ear.scale(1, 1, inside ? 0.25 : 0.55);
      ear.translate(0, inside ? 0.027 : 0.035, inside ? -0.0105 : 0);
      ear.rotateZ(-side * 0.36);
      ear.rotateX(-0.14);
      ear.translate(side * 0.056, 0.062, 0.008);
      return paint(ear, flat(inside ? C.earIn : C.sealDark));
    }),
  );
  const parts = [skull, ...cheeks, nose, ...ears];
  const merged = mergeGeometries(parts.map((part) => part.toNonIndexed()));
  for (const part of parts) part.dispose();
  return merged;
}

/**
 * The eyes, laid on the face either side: big and blue, with a dark round pupil and a glint, each part as one
 * geometry for both eyes (the iris, the pupil and the glint are drawn in different materials).
 */
function eyeGeometries(): THREE.BufferGeometry[] {
  const { x, ry, rz } = CAT.head;
  const parts: [number, number, number, number, boolean][] = [
    // radius across, up and down, depth, out from the surface, nudged up and to the left as one faces the cat
    [0.0255, 0.027, 0.28, -0.002, false],
    [0.0125, 0.0165, 0.3, 0.0042, false],
    [0.006, 0.006, 0.3, 0.0085, true],
  ];
  return parts.map(([across, up, depth, out, nudged]) => {
    const both = [-1, 1].map((side) => {
      const direction = new THREE.Vector3(side * 0.42, 0.1, -0.9).normalize();
      const surface = new THREE.Vector3(direction.x * x, direction.y * ry, direction.z * rz);
      const facing = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), direction);
      const eye = new THREE.SphereGeometry(1, 16, 12);
      eye.scale(across, up, across * depth);
      eye.applyQuaternion(facing);
      const at = surface.addScaledVector(direction, out);
      if (nudged) at.add(new THREE.Vector3(0.0052, 0.0062, 0));
      eye.translate(at.x, at.y, at.z);
      return eye.toNonIndexed();
    });
    const merged = mergeGeometries(both);
    for (const part of both) part.dispose();
    return merged;
  });
}

export class Cat {
  readonly object = new THREE.Group();
  private readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly neck = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly eyes = new THREE.Group();
  private readonly legs: THREE.Group[] = [];
  /** Where each leg hangs from on the body, from the hips. */
  private readonly legTops: THREE.Vector3[] = [];
  private readonly tailGeometry: THREE.BufferGeometry;
  private readonly tailRadii: number[] = [];
  private readonly tailSpine: THREE.Vector3[] = [];
  private readonly shadows: THREE.InstancedMesh;
  private readonly dark: THREE.InstancedBufferAttribute;
  private readonly shadeTint = uniform(new THREE.Color(0.42, 0.46, 0.56));
  /** How the spot it stands on is lit beyond the sun and the sky (`light`), as the walker's is. */
  private readonly skyShare = uniform(1);
  private readonly glow = uniform(new THREE.Color(0, 0, 0));
  private readonly owned: { dispose(): void }[] = [];
  private readonly hearts: { sprite: THREE.Sprite; material: THREE.SpriteNodeMaterial; age: number; x: number; y: number; z: number; sway: number }[] = [];
  private readonly heartTexture: THREE.CanvasTexture | null;
  /** The parts not yet drawn once: drawn shrunk to nothing until they have been, so that their shaders are made as the visit starts. */
  private readonly unready = new Set<THREE.Object3D>();

  // How it stands, eased from one way to another.
  private sit = 0;
  private loaf = 0;
  private crouch = 0;
  private play = 0;
  private petted = 0;
  private phase = 0;
  private lastPaced: number | null = null;
  private pace = 0;
  private runShare = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private time = 0;
  private sinceHeart = 0;
  private blinkAt = 2;
  private heartTurn = 0;
  // Scratch, so that a frame allocates nothing.
  private readonly matrix = new THREE.Matrix4();
  private readonly turn = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly at = new THREE.Vector3();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly local = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly across = new THREE.Vector3();
  private readonly other = new THREE.Vector3();
  private readonly lightHere: WalkLight = { sky: 1, glow: [0, 0, 0] };

  constructor(scene: THREE.Scene) {
    this.object.name = "pet cat";
    this.root.name = "cat";
    this.root.rotation.order = "YXZ";
    this.object.add(this.root);

    const fur = this.keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0, vertexColors: true }));
    fur.aoNode = this.skyShare;
    fur.emissiveNode = vertexColor().mul(this.glow);

    this.body.position.set(0, CAT.hip, CAT.hipBack);
    this.body.rotation.order = "YXZ";
    this.root.add(this.body);
    const bodyMesh = new THREE.Mesh(this.keep(bodyGeometry()), fur);
    bodyMesh.name = "cat body";
    this.body.add(bodyMesh);

    // The legs, white to the toes, hung from the shoulders and the hips.
    const leg = this.keep(legGeometry());
    for (const [x, y, z] of [
      [-CAT.shoulder.x, CAT.shoulder.y, CAT.shoulder.z],
      [CAT.shoulder.x, CAT.shoulder.y, CAT.shoulder.z],
      [-CAT.socket.x, CAT.socket.y, CAT.socket.z],
      [CAT.socket.x, CAT.socket.y, CAT.socket.z],
    ]) {
      const group = new THREE.Group();
      group.position.set(x, y, z);
      group.add(new THREE.Mesh(leg, fur));
      this.legs.push(group);
      this.legTops.push(new THREE.Vector3(x, y, z));
      this.body.add(group);
    }

    this.neck.position.set(0, CAT.neck.y, CAT.neck.z);
    this.neck.rotation.order = "YXZ";
    this.body.add(this.neck);
    this.headGroup.position.set(0, CAT.head.y, CAT.head.z);
    this.neck.add(this.headGroup);
    const headMesh = new THREE.Mesh(this.keep(headGeometry()), fur);
    headMesh.name = "cat head";
    this.headGroup.add(headMesh);

    // The eyes close by squashing up and down.
    this.headGroup.add(this.eyes);
    const iris = this.keep(new THREE.MeshStandardNodeMaterial({ color: CAT_COLOURS.eye, roughness: 0.3, metalness: 0 }));
    iris.aoNode = this.skyShare;
    iris.emissiveNode = materialColor.mul(this.glow);
    const pupil = this.keep(new THREE.MeshBasicNodeMaterial({ color: 0x15100c }));
    const glint = this.keep(new THREE.MeshBasicNodeMaterial({ color: 0xf6f3ec }));
    const [irises, pupils, glints] = eyeGeometries().map((geometry) => this.keep(geometry));
    this.eyes.add(new THREE.Mesh(irises, iris), new THREE.Mesh(pupils, pupil), new THREE.Mesh(glints, glint));

    // The tail: rings round a line worked out each frame (`placeTail`), fuller in the middle like a plume, brown going
    // dark toward the tip, which is rounded off.
    this.tailGeometry = this.keep(this.createTailGeometry());
    const tail = new THREE.Mesh(this.tailGeometry, fur);
    tail.name = "cat tail";
    tail.frustumCulled = false;
    this.root.add(tail);

    this.root.traverse((part) => {
      if ((part as THREE.Mesh).isMesh) {
        part.castShadow = false;
        part.receiveShadow = true;
      }
    });

    // Its shadow: a soft patch under it, and one cast away from the sun.
    this.dark = new THREE.InstancedBufferAttribute(new Float32Array(2), 1);
    this.dark.setUsage(THREE.DynamicDrawUsage);
    const shadowGeometry = this.keep(new THREE.PlaneGeometry(1, 1));
    shadowGeometry.rotateX(-Math.PI / 2);
    this.shadows = new THREE.InstancedMesh(shadowGeometry, this.keep(this.createShadowMaterial()), 2);
    this.shadows.name = "cat shadow";
    this.shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shadows.frustumCulled = false;
    this.shadows.renderOrder = 1;
    this.object.add(this.shadows);

    // Hearts, drawn on a canvas once.
    this.heartTexture = this.createHeartTexture();
    if (this.heartTexture) {
      this.keep(this.heartTexture);
      for (let i = 0; i < HEARTS.most; i++) {
        const material = this.keep(new THREE.SpriteNodeMaterial({ map: this.heartTexture, transparent: true, depthWrite: false }));
        const sprite = new THREE.Sprite(material);
        sprite.name = "cat heart";
        sprite.visible = false;
        sprite.renderOrder = 4;
        this.object.add(sprite);
        this.hearts.push({ sprite, material, age: Infinity, x: 0, y: 0, z: 0, sway: 0 });
      }
      const first = this.hearts[0].sprite;
      this.unready.add(first);
      first.onAfterRender = () => {
        this.unready.delete(first);
        Reflect.deleteProperty(first, "onAfterRender");
      };
    }
    scene.add(this.object);
  }

  set visible(visible: boolean) {
    this.object.visible = visible;
  }

  get visible(): boolean {
    return this.object.visible;
  }

  /** Lights the cat as the spot it stands on is lit (WalkToPlane.light), as the walker is. */
  light(at: Readonly<WalkLight>): void {
    this.skyShare.value = at.sky;
    this.glow.value.setRGB(at.glow[0], at.glow[1], at.glow[2]);
  }

  /** Where the middle of its head is (m), as last drawn: where the prompt to pet it hangs over. Writes into `out` and returns it. */
  headPoint(out: THREE.Vector3): THREE.Vector3 {
    this.headGroup.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(this.headGroup.matrixWorld);
  }

  /** The light at a point, for the session to light the cat with. */
  lightAt(route: WalkToPlane, x: number, y: number, z: number): void {
    if (route.light) this.light(route.light(x, y, z, this.lightHere));
  }

  /**
   * Draws the cat at `pose` (its feet and heading, between the last two steps), doing what `state` says, `dt` seconds
   * on. `ground` is the floor and what stands on it, for its shadow; `toSun`, `shade` and `sunlit` are as the walker's
   * shadow has them (Walker.sunDirection, Walker.shadeColour, Walker.sunlitNow).
   */
  update(
    pose: Readonly<{ x: number; y: number; z: number; heading: number }>,
    state: Readonly<PetState>,
    dt: number,
    ground: Ground,
    toSun: Readonly<THREE.Vector3>,
    shade: Readonly<THREE.Color>,
    sunlit: number,
  ): void {
    this.time += dt;
    const s = state;
    // How fast it is going, from how far its legs have gone, in its own measures.
    if (this.lastPaced === null) this.lastPaced = s.paced;
    const moved = Math.max(0, s.paced - this.lastPaced) / CAT.size;
    this.lastPaced = s.paced;
    if (dt > 0) this.pace = ease(this.pace, (moved * CAT.size) / dt, dt, 0.08);
    const pace = s.leap !== null ? 0 : this.pace;
    const stride = STRIDE.slow + (STRIDE.fast - STRIDE.slow) * smooth(1.5, RUN_FULL, pace);
    this.phase = (this.phase + (moved / stride) * Math.PI * 2) % (Math.PI * 2 * 1000);
    this.runShare = ease(this.runShare, smooth(RUN_FROM, RUN_FULL, pace), dt, 0.12);
    const going = smooth(0.04, 0.6, pace);

    // Which way of standing it eases toward.
    const still = s.leap === null && s.mode === "follow" && s.speed < 0.05;
    const sitting = still && s.idle >= PET.sitAfter;
    const lying = sitting && s.idle >= PET.loafAfter && s.petting <= 0;
    this.sit = ease(this.sit, (sitting && !lying) || s.mode === "play" ? 1 : 0, dt);
    this.loaf = ease(this.loaf, lying ? 1 : 0, dt, 0.4);
    this.crouch = ease(this.crouch, s.mode === "stalk" ? 1 : 0, dt, 0.1);
    this.play = ease(this.play, s.mode === "play" ? 1 : 0, dt, 0.1);
    this.petted = ease(this.petted, s.petting > 0 ? 1 : 0, dt, 0.2);

    // The legs: in diagonal pairs at a trot, front and back pairs together at a run.
    const run = this.runShare;
    const swing = (SWING.trot + (SWING.run - SWING.trot) * run) * going;
    const p = this.phase;
    const trot = [Math.sin(p), Math.sin(p + Math.PI), Math.sin(p + Math.PI), Math.sin(p)];
    const gallop = [Math.sin(p), Math.sin(p + 0.45), Math.sin(p + Math.PI), Math.sin(p + Math.PI + 0.45)];

    // The body: standing, sitting up on its haunches, lying with its belly on the floor, or crouched. Sitting and
    // lying, the hips are as low as lets the body rest on the floor at the tip it has.
    const sit = this.sit * (1 - this.loaf);
    const loaf = this.loaf;
    const crouch = this.crouch;
    // Batting at a plane it leans forward from sitting.
    let pitch = (SIT_PITCH - 0.22 * this.play) * sit + 0.02 * loaf - 0.1 * crouch;
    let hip = CAT.hip + (restingHip(pitch) - CAT.hip) * Math.max(sit, loaf);
    hip += (0.12 - hip) * crouch;
    // Rocking at a run, bobbing at a trot.
    pitch += 0.13 * Math.sin(p + Math.PI / 2) * run * going;
    let bob = 0.01 * Math.abs(Math.sin(p)) * (1 - run) * going + 0.028 * (0.5 + 0.5 * Math.sin(p - 0.6)) * run * going;
    // A leap: nose up going up, down coming down, a little stretch.
    let leapStretch = 0;
    if (s.leap !== null) {
      pitch = 0.32 * Math.cos(Math.PI * s.leap);
      leapStretch = Math.sin(Math.PI * s.leap);
      bob = 0;
    }
    // The rump wiggles from side to side, crouched before a pounce.
    const wiggle = crouch * Math.sin(this.time * 26) * 0.012 * smooth(0.15, 0.45, s.doing);
    this.root.position.set(pose.x, pose.y, pose.z);
    this.root.rotation.set(0, pose.heading, 0);
    this.root.scale.setScalar(CAT.size);
    this.body.position.set(wiggle, hip + bob, CAT.hipBack);
    this.body.rotation.set(pitch, 0, -wiggle * 3);
    this.body.scale.set(1 - 0.04 * leapStretch, 1 - 0.04 * leapStretch, 1 + 0.1 * leapStretch);

    // Each leg from its shoulder or hip toward the floor, as long as it takes to reach it: swinging as it goes,
    // upright under the chest and folded forward along the floor from the haunches sitting, tucked under lying,
    // stretched out in a leap. Angles are worked out as seen from the side of the world (positive swings the paw
    // forward), then made the body's.
    const cos = Math.cos(pitch);
    const sin = Math.sin(pitch);
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const top = this.legTops[i];
      const high = Math.max(0.01, hip + bob + top.y * cos - top.z * sin);
      const reach = high / CAT.leg;
      // Walking or running.
      let angle = (trot[i] + (gallop[i] - trot[i]) * run) * swing;
      let long = clamp(reach, 0.45, 1.4);
      if (front) {
        // Sitting: straight down under the chest, paws a little ahead.
        angle += (0.06 - angle) * sit;
        long += (clamp(reach / Math.cos(0.06), 0.45, 1.45) - long) * sit;
        // Crouched: paws reaching ahead.
        angle += 0.18 * crouch;
        // Batting at the plane with the right paw.
        if (i === 1 && this.play > 0.01) {
          const bat = Math.max(0, Math.sin(this.time * 10.5));
          angle += (0.95 + 0.6 * bat) * this.play;
          long *= 1 - 0.22 * this.play;
        }
        // Lying: tucked back under the chest.
        angle += (pitch - 1.45 - angle) * loaf;
        long += (0.55 - long) * loaf;
      } else {
        // Sitting: shortened and folded forward until the paw is on the floor.
        const folded = 0.62;
        angle += (Math.acos(clamp(high / (CAT.leg * folded), 0, 1)) - angle) * sit;
        long += (folded - long) * sit;
        angle -= 0.15 * crouch;
        // Lying: tucked forward under the belly.
        angle += (pitch + 1.35 - angle) * loaf;
        long += (0.55 - long) * loaf;
      }
      if (s.leap !== null) {
        const t = s.leap;
        // Reaching forward to land with the front paws, pushing off behind.
        angle = front ? 0.5 * t + 0.35 * Math.sin(Math.PI * t) : -0.7 + 0.5 * t;
        long = 1;
      }
      this.legs[i].rotation.set(angle - pitch, 0, 0);
      this.legs[i].scale.set(1, long, 1);
    }

    // The head stays level as the body tips and turns to what it looks at; at a run it looks ahead.
    this.root.updateMatrixWorld(true);
    this.headGroup.getWorldPosition(this.at);
    const dx = s.lookX - this.at.x;
    const dz = s.lookZ - this.at.z;
    const level = Math.hypot(dx, dz);
    let yaw = wrap(Math.atan2(-dx, -dz) - pose.heading);
    let up = Math.atan2(s.lookY - this.at.y, Math.max(level, 0.05));
    const ahead = smooth(1.2, 2.5, pace) * (s.mode === "follow" || s.mode === "back" ? 1 : 0);
    yaw = clamp(yaw, -LOOK.yaw, LOOK.yaw) * (1 - ahead);
    up = clamp(up, -LOOK.down, LOOK.up) * (1 - ahead);
    if (lying) {
      yaw *= 0.4;
      up = Math.min(up, 0) - 0.08;
    }
    this.lookYaw = ease(this.lookYaw, yaw, dt, 0.12);
    this.lookPitch = ease(this.lookPitch, up + 0.15 * this.petted, dt, 0.12);
    this.neck.rotation.set(-pitch + this.lookPitch, this.lookYaw, 0);

    // Blinks every few seconds; eyes half shut lying, shut while petted.
    if (this.time > this.blinkAt + 0.13) this.blinkAt = this.time + 2.2 + 2.8 * (0.5 + 0.5 * Math.sin(this.time * 12.9898));
    const blink = this.time > this.blinkAt ? 1 : 0;
    const open = Math.min(1 - blink * 0.88, 1 - 0.45 * loaf, 1 - 0.85 * this.petted);
    this.eyes.scale.set(1, Math.max(0.1, open), 1);

    this.placeTail(sit, loaf, crouch, run * going, going, s.leap);
    this.placeShadow(pose, s, ground, toSun, shade, sunlit, sit, loaf);
    this.moveHearts(s.petting > 0, dt);
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const thing of this.owned) thing.dispose();
    this.shadows.dispose();
  }

  private keep<T extends { dispose(): void }>(thing: T): T {
    this.owned.push(thing);
    return thing;
  }

  /**
   * The tail's tube: `CAT.tailRings` rings of `CAT.tailSides` vertices, then a few smaller ones and a point rounding
   * off its tip. The triangles between them stay the same; `placeTail` moves the vertices.
   */
  private createTailGeometry(): THREE.BufferGeometry {
    const rings = CAT.tailRings + TAIL_CAP;
    const sides = CAT.tailSides;
    const count = rings * sides + 1;
    const seal = new THREE.Color(CAT_COLOURS.seal);
    const sealDark = new THREE.Color(CAT_COLOURS.sealDark);
    const colour = new THREE.Color();
    const colours = new Float32Array(count * 3);
    for (let k = 0; k < CAT.tailRings; k++) {
      const along = k / (CAT.tailRings - 1);
      // A plume: fuller in the middle than at the root or the tip.
      this.tailRadii.push(0.025 + 0.019 * Math.sin(Math.PI * (0.1 + 0.8 * along)));
      this.tailSpine.push(new THREE.Vector3());
    }
    for (let ring = 0; ring < rings; ring++) {
      const along = Math.min(1, ring / (CAT.tailRings - 1));
      colour.copy(seal).lerp(sealDark, smooth(0.55, 0.95, along));
      for (let side = 0; side < sides; side++) colour.toArray(colours, (ring * sides + side) * 3);
    }
    sealDark.toArray(colours, (count - 1) * 3);
    const index: number[] = [];
    for (let ring = 0; ring < rings - 1; ring++) {
      for (let side = 0; side < sides; side++) {
        const a = ring * sides + side;
        const b = ring * sides + ((side + 1) % sides);
        const c = a + sides;
        const d = b + sides;
        index.push(a, b, c, b, d, c);
      }
    }
    const last = (rings - 1) * sides;
    for (let side = 0; side < sides; side++) index.push(last + side, last + ((side + 1) % sides), count - 1);
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    const normal = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    position.setUsage(THREE.DynamicDrawUsage);
    normal.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", position);
    geometry.setAttribute("normal", normal);
    geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
    geometry.setIndex(index);
    return geometry;
  }

  /**
   * The tail, ring by ring from its root on the rump: held up and swaying as the cat walks, streaming out behind at a
   * run, curled round on the floor beside it sitting and lying, low with its tip flicking crouched, and up like a
   * question mark while petted. Worked out level with the ground, so that none of it goes below.
   */
  private placeTail(sit: number, loaf: number, crouch: number, run: number, going: number, leap: number | null): void {
    const t = this.time;
    // The root, on the rump as the body is tipped.
    this.local.set(0, CAT.tailRoot.y, CAT.tailRoot.z);
    this.body.updateMatrix();
    this.local.applyMatrix4(this.body.matrix);
    // How it rises from the rump (radians up from straight back), bends as it goes (per 3.1 cm), and sways.
    const standing = 1 - Math.max(sit, loaf, crouch);
    let rise = 0.55 * standing + 1.15 * going * standing;
    let bend = -0.07 * standing - 0.04 * going * standing;
    let swayBy = 0.22 + 0.15 * going;
    let swayRate = 1.5 + 1.8 * going;
    let curl = 0;
    // At a run, out behind.
    rise -= 0.75 * run * standing;
    bend += 0.05 * run * standing;
    // Sitting or lying: down off the rump, then round along the floor to the front.
    rise += -0.75 * sit - 0.55 * loaf;
    bend += 0.24 * sit + 0.2 * loaf;
    curl += 0.22 * sit + 0.28 * loaf;
    swayBy *= 1 - 0.75 * Math.max(sit, loaf);
    // Crouched: low and straight out, the tip flicking.
    rise += 0.05 * crouch;
    swayRate += 6 * crouch;
    // Petted: up, the tip bent over.
    rise += 0.95 * this.petted * (1 - loaf);
    bend += -0.12 * this.petted * (1 - loaf);
    if (leap !== null) {
      rise = 0.35;
      bend = -0.02;
      swayBy = 0.05;
    }
    const count = CAT.tailRings;
    const step = CAT.tailApart / 0.031;
    // Sitting or lying it lies along the floor once it gets there, rather than curling up off it again.
    const most = 3 - 2.85 * Math.max(sit, loaf);
    let px = this.local.x;
    let py = this.local.y;
    let pz = this.local.z;
    for (let k = 0; k < count; k++) {
      const along = k / (count - 1);
      const u = k * step;
      const pitch = Math.min(rise + bend * u, most);
      const yaw = curl * u + swayBy * along * Math.sin(t * swayRate - u * 0.45) * (crouch > 0.5 ? along * along * 2 : 1);
      if (k > 0) {
        // Straight back is +Z in the cat's frame.
        px += Math.cos(pitch) * Math.sin(yaw) * CAT.tailApart;
        py += Math.sin(pitch) * CAT.tailApart;
        pz += Math.cos(pitch) * Math.cos(yaw) * CAT.tailApart;
      }
      // Resting on the floor rather than in it.
      py = Math.max(py, this.tailRadii[k] * 0.9);
      this.tailSpine[k].set(px, py, pz);
    }

    // The rings, each square to the line there, turned along it as little as it can be so that the tube does not twist.
    const position = this.tailGeometry.getAttribute("position") as THREE.BufferAttribute;
    const normal = this.tailGeometry.getAttribute("normal") as THREE.BufferAttribute;
    const positions = position.array as Float32Array;
    const normals = normal.array as Float32Array;
    const sides = CAT.tailSides;
    const spine = this.tailSpine;
    const T = this.tangent;
    const N = this.across;
    const B = this.other;
    let o = 0;
    const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
      positions[o] = x;
      positions[o + 1] = y;
      positions[o + 2] = z;
      normals[o] = nx;
      normals[o + 1] = ny;
      normals[o + 2] = nz;
      o += 3;
    };
    for (let k = 0; k < count; k++) {
      T.subVectors(spine[Math.min(count - 1, k + 1)], spine[Math.max(0, k - 1)]).normalize();
      if (k === 0) {
        N.set(1, 0, 0);
        if (Math.abs(N.dot(T)) > 0.9) N.set(0, 1, 0);
      }
      N.addScaledVector(T, -N.dot(T)).normalize();
      B.crossVectors(T, N);
      const r = this.tailRadii[k];
      const c = spine[k];
      for (let side = 0; side < sides; side++) {
        const a = (side / sides) * Math.PI * 2;
        const nx = Math.cos(a) * N.x + Math.sin(a) * B.x;
        const ny = Math.cos(a) * N.y + Math.sin(a) * B.y;
        const nz = Math.cos(a) * N.z + Math.sin(a) * B.z;
        put(c.x + nx * r, c.y + ny * r, c.z + nz * r, nx, ny, nz);
      }
    }
    // The tip: rings shrinking round it like the end of a ball, and its point.
    const tip = spine[count - 1];
    const r = this.tailRadii[count - 1];
    for (let j = 1; j <= TAIL_CAP; j++) {
      const angle = (j / (TAIL_CAP + 1)) * (Math.PI / 2);
      const out = Math.cos(angle);
      const on = Math.sin(angle);
      for (let side = 0; side < sides; side++) {
        const a = (side / sides) * Math.PI * 2;
        const nx = (Math.cos(a) * N.x + Math.sin(a) * B.x) * out + T.x * on;
        const ny = (Math.cos(a) * N.y + Math.sin(a) * B.y) * out + T.y * on;
        const nz = (Math.cos(a) * N.z + Math.sin(a) * B.z) * out + T.z * on;
        put(tip.x + nx * r, tip.y + ny * r, tip.z + nz * r, nx, ny, nz);
      }
    }
    put(tip.x + T.x * r, tip.y + T.y * r, tip.z + T.z * r, T.x, T.y, T.z);
    position.needsUpdate = true;
    normal.needsUpdate = true;
  }

  /** The soft patch under the cat, and its shadow cast along the floor away from the sun. */
  private placeShadow(
    pose: Readonly<{ x: number; y: number; z: number; heading: number }>,
    s: Readonly<PetState>,
    ground: Ground,
    toSun: Readonly<THREE.Vector3>,
    shade: Readonly<THREE.Color>,
    sunlit: number,
    sit: number,
    loaf: number,
  ): void {
    this.shadeTint.value.copy(shade);
    const under = s.leap !== null ? (ground(pose.x, pose.z) ?? pose.y) : pose.y;
    const high = Math.max(0, pose.y - under);
    const fade = Math.max(0, 1 - high / 1.2);
    // The middle of the body, a little behind the feet' origin while sitting.
    const back = (0.02 + 0.06 * sit) * CAT.size;
    const cx = pose.x + Math.sin(pose.heading) * back;
    const cz = pose.z + Math.cos(pose.heading) * back;
    const long = (0.52 - 0.18 * sit - 0.04 * loaf) * CAT.size;
    this.euler.set(0, pose.heading, 0, "YXZ");
    this.turn.setFromEuler(this.euler);
    this.matrix.compose(this.at.set(cx, under + 0.011, cz), this.turn, this.scale.set((0.32 + 0.04 * loaf) * CAT.size, 1, long));
    this.shadows.setMatrixAt(0, this.matrix);
    this.dark.setX(0, CONTACT_DARK * fade);
    // Cast away from the sun by as far as the middle of the cat stands above the floor for the sun's height.
    const tall = (0.2 + 0.1 * sit - 0.08 * loaf) * CAT.size + high;
    const upward = Math.max(0.08, toSun.y);
    const off = Math.min(CAST_FURTHEST, (tall * 0.6) / upward);
    const flat = Math.hypot(toSun.x, toSun.z) || 1;
    const sx = cx - (toSun.x / flat) * off;
    const sz = cz - (toSun.z / flat) * off;
    const there = ground(sx, sz);
    const cast = there !== null && Math.abs(there - under) < 0.25 ? CAST_DARK * sunlit * fade : 0;
    this.euler.set(0, Math.atan2(-(sx - cx), -(sz - cz)), 0, "YXZ");
    this.turn.setFromEuler(this.euler);
    this.matrix.compose(this.at.set(sx, (there ?? under) + 0.012, sz), this.turn, this.scale.set(0.3 * CAT.size, 1, 0.3 * CAT.size + off * 1.1));
    this.shadows.setMatrixAt(1, this.matrix);
    this.dark.setX(1, cast);
    this.shadows.instanceMatrix.needsUpdate = true;
    this.dark.needsUpdate = true;
  }

  /** While petted, hearts rise over its head one after another and fade; afterwards the last of them finish rising. */
  private moveHearts(petting: boolean, dt: number): void {
    if (this.hearts.length === 0) return;
    this.sinceHeart += dt;
    if (petting && this.sinceHeart >= HEARTS.every) {
      this.sinceHeart = 0;
      const free = this.hearts.find((heart) => heart.age >= HEARTS.life);
      if (free) {
        this.headPoint(this.at);
        this.heartTurn = (this.heartTurn + 2.399) % (Math.PI * 2);
        free.age = 0;
        free.x = this.at.x + Math.cos(this.heartTurn) * 0.05;
        free.y = this.at.y + 0.1;
        free.z = this.at.z + Math.sin(this.heartTurn) * 0.05;
        free.sway = this.heartTurn;
      }
    }
    for (const heart of this.hearts) {
      if (heart.age >= HEARTS.life) {
        heart.sprite.visible = false;
        continue;
      }
      heart.age += dt;
      const t = heart.age / HEARTS.life;
      heart.sprite.visible = t < 1;
      heart.sprite.position.set(heart.x + Math.sin(heart.age * 5 + heart.sway) * 0.03, heart.y + HEARTS.rise * heart.age, heart.z);
      const size = HEARTS.size * Math.min(1, heart.age / 0.15) * (1 + 0.15 * t);
      heart.sprite.scale.set(size, size, 1);
      heart.material.opacity = 1 - smooth(0.6, 1, t);
    }
    // Until one has been drawn, one is drawn shrunk to nothing, so that its shader is made now.
    if (this.unready.size > 0) {
      const first = this.hearts[0];
      if (!first.sprite.visible) {
        first.sprite.visible = true;
        first.sprite.scale.set(1e-5, 1e-5, 1);
        first.sprite.position.copy(this.root.position);
      }
    }
  }

  private createShadowMaterial(): THREE.MeshBasicNodeMaterial {
    const material = new THREE.MeshBasicNodeMaterial({ depthWrite: false, transparent: true });
    // As the walker's shadow: the floor under it is multiplied by its colour, so white leaves the floor as it is.
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.ZeroFactor;
    material.blendDst = THREE.SrcColorFactor;
    material.blendSrcAlpha = THREE.ZeroFactor;
    material.blendDstAlpha = THREE.OneFactor;
    material.polygonOffset = true;
    material.polygonOffsetFactor = -2;
    material.polygonOffsetUnits = -2;
    const middle = float(1).sub(smoothstep(0.1, 0.5, length(uv().sub(0.5))));
    const dark = instancedDynamicBufferAttribute<"float">(this.dark, "float").mul(middle);
    material.colorNode = mix(vec3(1, 1, 1), this.shadeTint, dark);
    material.opacityNode = float(1);
    return material;
  }

  /** A pink heart with a darker edge and a shine, on a small canvas. Null where there is no canvas to draw on (the checks). */
  private createHeartTexture(): THREE.CanvasTexture | null {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const heart = new Path2D("M32 56 C 18 46, 6 36, 6 22 C 6 12, 14 6, 22 6 C 27 6, 30 9, 32 13 C 34 9, 37 6, 42 6 C 50 6, 58 12, 58 22 C 58 36, 46 46, 32 56 Z");
    context.fillStyle = "#ff5f8a";
    context.fill(heart);
    context.lineWidth = 4;
    context.strokeStyle = "#d6336c";
    context.stroke(heart);
    context.fillStyle = "rgba(255, 255, 255, 0.75)";
    context.beginPath();
    context.ellipse(20, 18, 6, 4, -0.6, 0, Math.PI * 2);
    context.fill();
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }
}
