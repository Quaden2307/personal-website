/**
 * The red envelopes hidden about the walk, as they are drawn (envelopes.ts keeps the hunt): each a red paper envelope
 * printed in gold, a coin and 福 ("good fortune") in a diamond on its face and its flap sealed on its back, turning
 * slowly where it hangs and bobbing, lit as the spot it hangs in is lit (WalkToPlane.light). So that one catches the
 * eye from across the plaza, as a Roblox collectible does, a glint sweeps across its gold now and then, a soft glow
 * hangs round it and little stars twinkle about it. Taken, it flies up over the walker's head, spinning and growing,
 * and pops in a flash and a burst of stars.
 *
 * Every envelope is one instance of one mesh, and every star and glow a quad of one more, laid out facing the camera
 * each frame: two draws however many there are.
 */
import * as THREE from "three/webgpu";
import { abs, attribute, clamp, dot, exp, float, fract, instancedDynamicBufferAttribute, max, mix, smoothstep, texture, uniform, uv, vec3 } from "three/tsl";
import type { WalkLight, WalkToPlane } from "../core/types";
import { ENVELOPE, type EnvelopeHunt, type EnvelopePose } from "./envelopes";

/** The envelope's printing, a face this many pixels across and high; both faces side by side on one canvas. */
export const FACE = { w: 320, h: 512 } as const;
const RED = "#c8102e";
const RED_DEEP = "#a00b22";
const GOLD = "#f4c24c";
/** The glint: how often one crosses an envelope's face (s), and how much brighter it makes the gold. */
const GLINT_EVERY = 2.6;
const GLINT = 0.9;
/** How much the envelope glows by itself, as red paper does in low sun, so that it shows in shade too. */
const SELF_GLOW = 0.12;

/**
 * The stars about an envelope still to be found: STARS of them, each flashing for STAR_LIFE seconds once every 1.3
 * to 1.9 s somewhere within STAR_SPREAD of its middle (m), up to STAR_SIZE across at its brightest; and the glow
 * round it, GLOW_SIZE across, breathing between GLOW_LEAST and GLOW_MOST once every GLOW_TIME seconds.
 */
const STARS = 3;
const STAR_LIFE = 0.45;
const STAR_SPREAD = 0.24;
const STAR_SIZE = 0.16;
const GLOW_SIZE = 0.7;
const GLOW_LEAST = 0.1;
const GLOW_MOST = 0.2;
const GLOW_TIME = 2.2;
/**
 * The burst as one taken pops, at the top of its flight up (ENVELOPE.rise above its spot, ENVELOPE.rising seconds
 * after it was taken): BURST stars flying out at up to BURST_SPEED (m/s), slowing, gone after BURST_TIME (s), and a
 * flash of light FLASH_SIZE across that fades over FLASH_TIME. On its way up it leaves a trail of TRAIL stars.
 */
const BURST = 18;
const BURST_SPEED = 2.4;
const BURST_TIME = 0.8;
const BURST_SIZE = 0.2;
const FLASH_SIZE = 1.3;
const FLASH_TIME = 0.3;
const TRAIL = 4;
/** Room for this many quads of stars and glows at once. */
const MOST_QUADS = 128;

export class EnvelopeView {
  readonly object = new THREE.Group();
  private readonly hunt: EnvelopeHunt;
  private readonly envelopes: THREE.InstancedMesh;
  private readonly sparkles: THREE.Mesh;
  /** Per drawn envelope: the share of the sky's light on its spot and the light from every side there (WalkLight), and when its glint comes. */
  private readonly lit: THREE.InstancedBufferAttribute;
  private readonly glintAt: THREE.InstancedBufferAttribute;
  /** Each envelope's light where it hangs, worked out once: [sky, r, g, b]. */
  private readonly lightAt: [number, number, number, number][];
  private readonly clock = uniform(0);
  private readonly textures: THREE.Texture[] = [];
  private readonly positions: THREE.BufferAttribute;
  private readonly glows: THREE.BufferAttribute;
  private readonly shapes: THREE.BufferAttribute;
  private readonly pose: EnvelopePose = { x: 0, y: 0, z: 0, turn: 0, size: 1 };
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private quads = 0;
  /**
   * The two meshes not yet drawn once. Until they have been, one envelope and one star shrunk to nothing are drawn,
   * so that the renderer makes their shaders as the visit starts and not as the first comes into view.
   */
  private readonly unready = new Set<THREE.Object3D>();

  constructor(scene: THREE.Scene, route: WalkToPlane, hunt: EnvelopeHunt) {
    this.hunt = hunt;
    this.object.name = "red envelopes";
    const spots = route.hidingSpots ?? [];
    const here: WalkLight = { sky: 1, glow: [0, 0, 0] };
    this.lightAt = spots.map(({ position: [x, y, z] }) => {
      const light = route.light ? route.light(x, y, z, here) : null;
      return light ? [light.sky, light.glow[0], light.glow[1], light.glow[2]] : [1, 0, 0, 0];
    });

    const most = Math.max(1, spots.length);
    this.lit = new THREE.InstancedBufferAttribute(new Float32Array(most * 4).fill(1), 4);
    this.lit.setUsage(THREE.DynamicDrawUsage);
    this.glintAt = new THREE.InstancedBufferAttribute(new Float32Array(most), 1);
    this.glintAt.setUsage(THREE.DynamicDrawUsage);
    this.envelopes = new THREE.InstancedMesh(createEnvelopeGeometry(), this.createEnvelopeMaterial(), most);
    this.envelopes.name = "red envelopes hidden";
    this.envelopes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.envelopes.frustumCulled = false;
    this.envelopes.receiveShadow = true;
    this.envelopes.count = 0;

    const geometry = new THREE.BufferGeometry();
    this.positions = new THREE.BufferAttribute(new Float32Array(MOST_QUADS * 4 * 3), 3);
    this.positions.setUsage(THREE.DynamicDrawUsage);
    this.glows = new THREE.BufferAttribute(new Float32Array(MOST_QUADS * 4), 1);
    this.glows.setUsage(THREE.DynamicDrawUsage);
    this.shapes = new THREE.BufferAttribute(new Float32Array(MOST_QUADS * 4), 1);
    this.shapes.setUsage(THREE.DynamicDrawUsage);
    const corners = new Float32Array(MOST_QUADS * 4 * 2);
    const index: number[] = [];
    for (let q = 0; q < MOST_QUADS; q++) {
      corners.set([0, 0, 1, 0, 1, 1, 0, 1], q * 8);
      const v = q * 4;
      index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    geometry.setAttribute("position", this.positions);
    geometry.setAttribute("uv", new THREE.BufferAttribute(corners, 2));
    geometry.setAttribute("sparkle", this.glows);
    geometry.setAttribute("shape", this.shapes);
    geometry.setIndex(index);
    geometry.setDrawRange(0, 0);
    this.sparkles = new THREE.Mesh(geometry, this.createSparkleMaterial());
    this.sparkles.name = "red envelope stars";
    this.sparkles.frustumCulled = false;
    this.sparkles.renderOrder = 3;

    this.object.add(this.envelopes, this.sparkles);
    scene.add(this.object);
    for (const mesh of [this.envelopes, this.sparkles]) {
      this.unready.add(mesh);
      mesh.onAfterRender = () => {
        this.unready.delete(mesh);
        // Back to the do-nothing callback every object inherits.
        Reflect.deleteProperty(mesh, "onAfterRender");
      };
    }
  }

  /** Draws the envelopes as they are at time `time` (s, the clock the hunt is given), the stars facing `camera`. */
  update(time: number, camera: THREE.Camera): void {
    this.clock.value = time;
    camera.updateMatrixWorld();
    this.right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    this.up.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    const hunt = this.hunt;
    let count = 0;
    this.quads = 0;
    for (let i = 0; i < hunt.total; i++) {
      const pose = hunt.pose(i, time, this.pose);
      if (pose) {
        // Turning, and rocking a little about its face as if hung on a breath of air.
        this.euler.set(0, pose.turn, 0.07 * Math.sin(time * 1.3 + i * 1.7), "YXZ");
        this.turn.setFromEuler(this.euler);
        this.matrix.compose(this.position.set(pose.x, pose.y, pose.z), this.turn, this.scale.setScalar(Math.max(1e-4, pose.size)));
        this.envelopes.setMatrixAt(count, this.matrix);
        const [sky, r, g, b] = this.lightAt[i] ?? [1, 0, 0, 0];
        this.lit.setXYZW(count, sky, r, g, b);
        this.glintAt.setX(count, (i * 0.37) % 1);
        count++;
      }
      const taken = hunt.takenFor(i, time);
      if (taken !== null) this.burst(i, taken);
      else if (pose) this.twinkle(i, pose, time);
    }
    if (this.unready.size > 0) {
      // Not drawn yet: one of each, shrunk to nothing, so that their shaders are made now (`unready`).
      if (count === 0) {
        this.matrix.makeScale(1e-6, 1e-6, 1e-6);
        this.envelopes.setMatrixAt(0, this.matrix);
        count = 1;
      }
      if (this.quads === 0) this.quad(0, 0, 0, 1e-6, 0, 0);
    }
    this.envelopes.count = count;
    this.envelopes.instanceMatrix.needsUpdate = true;
    this.lit.needsUpdate = true;
    this.glintAt.needsUpdate = true;
    this.sparkles.geometry.setDrawRange(0, this.quads * 6);
    this.positions.needsUpdate = true;
    this.glows.needsUpdate = true;
    this.shapes.needsUpdate = true;
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const mesh of [this.envelopes, this.sparkles]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.envelopes.dispose();
    for (const map of this.textures) map.dispose();
  }

  /** The glow round envelope `index` and the stars twinkling about it, each star in a new place every time it flashes. */
  private twinkle(index: number, pose: Readonly<EnvelopePose>, time: number): void {
    const breath = 0.5 - 0.5 * Math.cos(((time + index * 0.83) / GLOW_TIME) * Math.PI * 2);
    this.quad(pose.x, pose.y, pose.z, GLOW_SIZE * pose.size, GLOW_LEAST + (GLOW_MOST - GLOW_LEAST) * breath, 1);
    for (let j = 0; j < STARS; j++) {
      const period = 1.3 + 0.6 * hash(index * 7 + j);
      const shifted = time + hash(index * 13 + j * 5 + 3) * period;
      const cycle = Math.floor(shifted / period);
      const age = shifted - cycle * period;
      if (age >= STAR_LIFE) continue;
      const flash = Math.sin((age / STAR_LIFE) * Math.PI);
      const seed = index * 101 + j * 31 + cycle * 7;
      const x = pose.x + (hash(seed) * 2 - 1) * STAR_SPREAD;
      const y = pose.y + (hash(seed + 1) * 2 - 1) * STAR_SPREAD;
      const z = pose.z + (hash(seed + 2) * 2 - 1) * STAR_SPREAD;
      this.quad(x, y, z, STAR_SIZE * (0.5 + 0.5 * flash) * pose.size, flash * flash, 0);
    }
  }

  /**
   * The stars of envelope `index`, taken `age` seconds ago: a trail behind it as it flies up, and then a burst where
   * it pops, flying out, slowing and fading.
   */
  private burst(index: number, age: number): void {
    const [sx, sy, sz] = this.hunt.spotOf(index);
    if (age < ENVELOPE.rising) {
      for (let k = 0; k < TRAIL; k++) {
        // Each left where the envelope was a moment ago, fading as it falls behind.
        const back = Math.max(0, age - (k + 1) * 0.05);
        const up = 1 - (1 - back / ENVELOPE.rising) ** 3;
        const bright = 1 - (k + 1) / (TRAIL + 1);
        this.quad(sx + (hash(index + k) - 0.5) * 0.12, sy + ENVELOPE.rise * up, sz + (hash(index + k + 9) - 0.5) * 0.12, BURST_SIZE * bright, bright, 0);
      }
      return;
    }
    age -= ENVELOPE.rising;
    if (age >= BURST_TIME) return;
    const x = sx;
    const y = sy + ENVELOPE.rise;
    const z = sz;
    const fade = 1 - age / BURST_TIME;
    if (age < FLASH_TIME) {
      const flash = 1 - age / FLASH_TIME;
      this.quad(x, y, z, FLASH_SIZE * (1 - 0.4 * flash), 0.9 * flash * flash, 1);
    }
    // How far each has gone: fast at first, slowing to a stop.
    const out = (BURST_SPEED / 4) * (1 - Math.exp(-4 * age));
    for (let k = 0; k < BURST; k++) {
      // Spread evenly over a sphere, each a little faster or slower, and drifting up.
      const rise = 1 - (2 * (k + 0.5)) / BURST;
      const round = Math.sqrt(Math.max(0, 1 - rise * rise));
      const angle = k * 2.39996 + index;
      const speed = 0.6 + 0.4 * hash(index * 17 + k);
      this.quad(
        x + Math.cos(angle) * round * out * speed,
        y + rise * out * speed + 0.3 * age,
        z + Math.sin(angle) * round * out * speed,
        BURST_SIZE * (0.6 + 0.4 * fade),
        fade * fade,
        0,
      );
    }
  }

  /** Lays a quad `size` across facing the camera with its middle at (x, y, z), this bright, a star (`shape` 0) or a glow (1). */
  private quad(x: number, y: number, z: number, size: number, bright: number, shape: number): void {
    if (this.quads >= MOST_QUADS) return;
    const half = size / 2;
    const r = this.right;
    const u = this.up;
    const at = this.quads * 4;
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    corners.forEach(([a, b], c) => {
      this.positions.setXYZ(at + c, x + (r.x * a + u.x * b) * half, y + (r.y * a + u.y * b) * half, z + (r.z * a + u.z * b) * half);
      this.glows.setX(at + c, bright);
      this.shapes.setX(at + c, shape);
    });
    this.quads++;
  }

  private createEnvelopeMaterial(): THREE.MeshStandardNodeMaterial {
    const colour = document.createElement("canvas");
    const mask = document.createElement("canvas");
    for (const canvas of [colour, mask]) {
      canvas.width = FACE.w * 2;
      canvas.height = FACE.h;
      const context = canvas.getContext("2d");
      if (context) paintEnvelope(context, canvas === mask);
    }
    const colourMap = new THREE.CanvasTexture(colour);
    colourMap.colorSpace = THREE.SRGBColorSpace;
    colourMap.anisotropy = 4;
    const maskMap = new THREE.CanvasTexture(mask);
    this.textures.push(colourMap, maskMap);

    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0 });
    const paper = texture(colourMap, uv());
    const gold = texture(maskMap, uv()).r;
    const lit = instancedDynamicBufferAttribute<"vec4">(this.lit, "vec4");
    material.colorNode = paper.rgb;
    // Gold foil is smoother than the paper round it.
    material.roughnessNode = mix(float(0.62), float(0.32), gold);
    material.aoNode = lit.x;
    // The glint: a bright band slanting across the face (each face is half the printing's width), sweeping across
    // once every GLINT_EVERY seconds, each envelope in its own time.
    const across = fract(uv().x.mul(2)).mul(0.62).add(uv().y);
    const sweep = fract(this.clock.div(GLINT_EVERY).add(instancedDynamicBufferAttribute<"float">(this.glintAt, "float"))).mul(3.2).sub(0.6);
    const glint = smoothstep(0.16, 0, abs(across.sub(sweep)));
    material.emissiveNode = paper.rgb
      .mul(lit.yzw.add(SELF_GLOW))
      .add(vec3(1, 0.86, 0.55).mul(glint.mul(gold.mul(GLINT).add(0.12))));
    return material;
  }

  private createSparkleMaterial(): THREE.MeshBasicNodeMaterial {
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const p = uv().mul(2).sub(1);
    const a = abs(p);
    // A four-pointed star: a bright core with rays along the quad's sides.
    const core = exp(dot(p, p).mul(-20));
    const rays = exp(a.x.mul(-18))
      .mul(max(float(0), float(1).sub(a.y)))
      .add(exp(a.y.mul(-18)).mul(max(float(0), float(1).sub(a.x))));
    const star = clamp(core.add(rays.mul(0.8)), 0, 1);
    // A glow: soft all the way out to the quad's edge.
    const glow = exp(dot(p, p).mul(-4.5)).mul(float(1).sub(smoothstep(0.7, 1, dot(p, p).sqrt())));
    const shape = mix(star, glow, attribute<"float">("shape", "float"));
    material.colorNode = mix(vec3(1, 0.88, 0.55), vec3(1, 0.62, 0.32), attribute<"float">("shape", "float"));
    material.opacityNode = shape.mul(attribute<"float">("sparkle", "float"));
    return material;
  }
}

/**
 * The envelope's shape: a thin card ENVELOPE.width by ENVELOPE.height, its face toward +Z printed with the left half
 * of the printing and its back with the right half, its edges with the red at the printing's edge.
 */
export function createEnvelopeGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(ENVELOPE.width, ENVELOPE.height, ENVELOPE.thick);
  const uvs = geometry.getAttribute("uv") as THREE.BufferAttribute;
  // BoxGeometry lays its faces out as +X, -X, +Y, -Y, +Z, -Z, four corners each.
  for (let v = 0; v < uvs.count; v++) {
    const face = Math.floor(v / 4);
    if (face === 4) uvs.setX(v, uvs.getX(v) * 0.5);
    else if (face === 5) uvs.setX(v, 0.5 + uvs.getX(v) * 0.5);
    else uvs.setXY(v, 0.01, 0.5);
  }
  return geometry;
}

/**
 * Prints both faces of the envelope side by side: red paper with a gold double border; on the face a gold coin over
 * a diamond with 福 in it, on the back the flap with a gold seal. With `mask`, the gold is white and the rest black.
 */
export function paintEnvelope(context: CanvasRenderingContext2D, mask: boolean): void {
  const red = mask ? "#000" : RED;
  const deep = mask ? "#000" : RED_DEEP;
  const gold = mask ? "#fff" : GOLD;
  const { w, h } = FACE;
  for (const side of [0, 1]) {
    context.save();
    context.translate(side * w, 0);
    if (mask) {
      context.fillStyle = "#000";
      context.fillRect(0, 0, w, h);
    } else {
      const shade = context.createRadialGradient(w / 2, h * 0.55, 30, w / 2, h * 0.55, h * 0.7);
      shade.addColorStop(0, "#d5152f");
      shade.addColorStop(1, red);
      context.fillStyle = shade;
      context.fillRect(0, 0, w, h);
    }
    context.strokeStyle = gold;
    context.lineJoin = "round";
    context.lineCap = "round";
    context.lineWidth = 7;
    roundedRect(context, 16, 16, w - 32, h - 32, 12);
    context.stroke();
    context.lineWidth = 3;
    roundedRect(context, 29, 29, w - 58, h - 58, 7);
    context.stroke();
    if (side === 0) paintFace(context, deep, gold);
    else paintBack(context, deep, gold);
    context.restore();
  }
}

/** The face: a gold coin with its square hole, and under it 福 in gold in a diamond of deeper red rimmed in gold. */
function paintFace(context: CanvasRenderingContext2D, deep: string, gold: string): void {
  const { w } = FACE;
  const coin = { x: w / 2, y: 112, r: 34 };
  context.lineWidth = 7;
  context.beginPath();
  context.arc(coin.x, coin.y, coin.r, 0, Math.PI * 2);
  context.stroke();
  context.lineWidth = 5;
  context.strokeRect(coin.x - 11, coin.y - 11, 22, 22);
  context.fillStyle = gold;
  for (const side of [-1, 1]) {
    context.beginPath();
    context.arc(coin.x + side * 22, coin.y, 4.5, 0, Math.PI * 2);
    context.fill();
  }
  const diamond = { x: w / 2, y: 300, r: 112 };
  context.beginPath();
  context.moveTo(diamond.x, diamond.y - diamond.r);
  context.lineTo(diamond.x + diamond.r, diamond.y);
  context.lineTo(diamond.x, diamond.y + diamond.r);
  context.lineTo(diamond.x - diamond.r, diamond.y);
  context.closePath();
  context.fillStyle = deep;
  context.fill();
  context.lineWidth = 7;
  context.stroke();
  // 福, in strokes laid out in a box 100 across: 礻 on the left, 畐 on the right.
  const size = 1.16;
  const left = diamond.x - 50 * size;
  const top = diamond.y - 50 * size;
  const at = (x: number, y: number): [number, number] => [left + x * size, top + y * size];
  const strokes: [number, number][][] = [
    [
      [24, 6],
      [31, 16],
    ],
    [
      [9, 29],
      [35, 29],
      [12, 58],
    ],
    [
      [24, 44],
      [24, 96],
    ],
    [
      [28, 56],
      [37, 66],
    ],
    [
      [46, 9],
      [93, 9],
    ],
    [
      [54, 19],
      [54, 39],
    ],
    [
      [54, 19],
      [85, 19],
      [85, 39],
    ],
    [
      [54, 39],
      [85, 39],
    ],
    [
      [46, 49],
      [46, 96],
    ],
    [
      [46, 49],
      [93, 49],
      [93, 96],
    ],
    [
      [69.5, 49],
      [69.5, 96],
    ],
    [
      [46, 72.5],
      [93, 72.5],
    ],
    [
      [46, 96],
      [93, 96],
    ],
  ];
  context.lineWidth = 8.5;
  for (const stroke of strokes) {
    context.beginPath();
    stroke.forEach(([x, y], i) => {
      const [px, py] = at(x, y);
      if (i === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    });
    context.stroke();
  }
}

/** The back: the flap, a point of deeper red rimmed in gold coming down from the top, sealed with a gold disc. */
function paintBack(context: CanvasRenderingContext2D, deep: string, gold: string): void {
  const { w } = FACE;
  const tip = { x: w / 2, y: 206 };
  context.beginPath();
  context.moveTo(29, 29);
  context.lineTo(tip.x, tip.y);
  context.lineTo(w - 29, 29);
  context.closePath();
  context.fillStyle = deep;
  context.fill();
  context.lineWidth = 5;
  context.stroke();
  context.fillStyle = gold;
  context.beginPath();
  context.arc(tip.x, tip.y, 27, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = deep;
  context.lineWidth = 3;
  context.beginPath();
  context.arc(tip.x, tip.y, 18, 0, Math.PI * 2);
  context.stroke();
}

function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
}

/** A number from 0 to 1 that looks random, the same for the same `n`. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
