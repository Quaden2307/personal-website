/**
 * The walker's kite as it is drawn (kite.ts flies it): a Beijing swallow kite, the kind flown in China for centuries,
 * painted on silk in bold colours with a black outline so that it reads from far below. A round head with big eyes,
 * wings swept out from it with a blue sweep under the spar and a row of round feathers along their edge, a longevity
 * peach on its belly, and a forked tail banded in colour, all on a sheet bowed back at the wing tips as the spar bends
 * in the wind. From behind, the painting shows faintly through the silk, crossed by the bamboo of the frame. Two red
 * streamers fly from the tips of its tail, rippling in the wind, and the line runs from the reel in the walker's hand
 * up to it, sagging a little, drawn the same few pixels wide however far off, as a thin line is seen.
 *
 * It is lit as the spot it flies in is lit (WalkToPlane.light: in the gold of the passage under the mountain, in the
 * open sky beyond it), and so are its line and streamers. Five draws in all: the kite's two faces, the streamers, the
 * line, and nothing at all while it is packed away.
 */
import * as THREE from "three/webgpu";
import { materialColor, texture, uniform, uv, vec3 } from "three/tsl";
import type { WalkLight, WalkToPlane } from "../core/types";
import type { Kite } from "./kite";
import { KITE } from "./kite";

/**
 * The painting: a canvas this many pixels square, laid over a sheet this wide and high (m), the kite in the middle
 * of it with a little room round. The painting's own lengths are metres on that sheet, from its middle, y up.
 */
export const PICTURE = 512;
export const SHEET = { w: 1.52, h: 1.62 } as const;
/** How far the wing tips bow back from the middle (m), as the spar across them bends in the wind. */
const BOW = 0.12;
/** Where the line is tied on, in front of the kite's face (m, the painting's), where its bridle meets. */
const BRIDLE = 0.18;
/**
 * How much the silk glows with the sky's light through it, as a share of the light falling on it: a kite seen
 * against the sky shows its colours even in shade. The streamers, of thicker cloth, a little less.
 */
export const SILK_GLOW = 0.3;
const CLOTH_GLOW = 0.18;
/**
 * The line: drawn LINE_PIXELS pixels of the page wide all along, near or far (a real thread so near the eye in first
 * person would be a bright bar across the view); this colour (a cream cotton thread), and as this many points from
 * the reel to the kite.
 */
const LINE_PIXELS = 1.3;
const LINE_COLOUR = 0xb9b1a2;
const LINE_POINTS = 25;
/**
 * The streamers: how wide where they are tied and at their ends (m), their colour, how far they flutter across
 * themselves at their ends (m), more in a strong wind, and the ripple running down them: how many waves to a metre
 * (radians) and how fast (radians a second).
 */
const STREAMER = { wide: 0.09, end: 0.045, colour: 0xc4282a, flutter: 0.06, flutterWind: 0.11, ripple: 1.1, rate: 13 } as const;

/** The swallow's colours: its ink outline, the silk (from in front and through it from behind), and its paints. */
const INK = "#15110f";
const SILK = "#f3ecdd";
const SILK_BEHIND = "#d9cdb8";
const RED = "#c4282a";
const BLUE = "#25529e";
const GREEN = "#2c8650";
const YELLOW = "#e7b52f";
const PINK = "#ee7f86";
const PEACH_PALE = "#fbd7c8";
const BAMBOO = "#6b4f2c";

type Point = readonly [number, number] | readonly [number, number, number, number] | readonly [number, number, number, number, number, number];

/**
 * Paints the swallow kite on `context`, `size` pixels square: from in front, or from `behind`, where the painting
 * shows faintly through the silk, the bamboo frame across it.
 */
export function paintSwallow(context: CanvasRenderingContext2D, size: number, behind: boolean): void {
  const X = (x: number) => (x / SHEET.w + 0.5) * size;
  const Y = (y: number) => (0.5 - y / SHEET.h) * size;
  const M = size / SHEET.w;
  const silk = behind ? SILK_BEHIND : SILK;
  const path = (points: readonly Point[], close = true) => {
    context.beginPath();
    context.moveTo(X(points[0][0]), Y(points[0][1]));
    for (let i = 1; i < points.length; i++) {
      const p = points[i];
      if (p.length === 2) context.lineTo(X(p[0]), Y(p[1]));
      else if (p.length === 4) context.quadraticCurveTo(X(p[0]), Y(p[1]), X(p[2]), Y(p[3]));
      else context.bezierCurveTo(X(p[0]), Y(p[1]), X(p[2]), Y(p[3]), X(p[4]), Y(p[5]));
    }
    if (close) context.closePath();
  };
  const circle = (x: number, y: number, r: number) => {
    context.beginPath();
    context.arc(X(x), Y(y), r * M, 0, Math.PI * 2);
  };
  const ellipse = (x: number, y: number, rx: number, ry: number, turn: number) => {
    context.beginPath();
    context.ellipse(X(x), Y(y), rx * M, ry * M, turn, 0, Math.PI * 2);
  };
  const fill = (colour: string) => {
    context.fillStyle = colour;
    context.fill();
  };
  const ink = (width: number, colour = INK) => {
    context.lineWidth = width * M;
    context.strokeStyle = colour;
    context.stroke();
  };
  // One wing, on the side `s` (1 right of the picture, -1 left): out along the spar from the shoulder, round the
  // tip, and back along its curved edge to the waist. The spar alone, too.
  const spar = (s: number): Point[] => [
    [s * 0.1, 0.44],
    [s * 0.3, 0.52, s * 0.52, 0.52, s * 0.66, 0.44],
    [s * 0.71, 0.4, s * 0.71, 0.33, s * 0.66, 0.3],
  ];
  const wing = (s: number): Point[] => [...spar(s), [s * 0.56, 0.22, s * 0.44, 0.13, s * 0.36, 0.02], [s * 0.3, -0.04, s * 0.22, -0.04, s * 0.14, 0.0]];
  const body: Point[] = [
    [-0.1, 0.44],
    [0.1, 0.44],
    [0.24, 0.32, 0.26, 0.12, 0.12, -0.04],
    [0.05, -0.08, -0.05, -0.08, -0.12, -0.04],
    [-0.26, 0.12, -0.24, 0.32, -0.1, 0.44],
  ];
  const tail: Point[] = [
    [-0.1, -0.02],
    [-0.2, -0.24, -0.3, -0.5, -0.34, -0.74],
    [-0.22, -0.6, -0.1, -0.48, 0, -0.42],
    [0.1, -0.48, 0.22, -0.6, 0.34, -0.74],
    [0.3, -0.5, 0.2, -0.24, 0.1, -0.02],
  ];
  const head = () => circle(0, 0.54, 0.17);

  context.clearRect(0, 0, size, size);
  context.lineJoin = "round";
  context.lineCap = "round";
  // The silk, each part ringed in ink.
  for (const shape of [() => path(wing(1)), () => path(wing(-1)), () => path(tail), () => path(body), head]) {
    shape();
    fill(silk);
    ink(0.022);
  }
  // From behind, the painting shows only faintly through the silk.
  context.globalAlpha = behind ? 0.28 : 1;
  for (const s of [1, -1]) {
    context.save();
    path(wing(s));
    context.clip();
    // A blue sweep under the spar, with white coins along it.
    path([...spar(s).slice(0, 2), [s * 0.6, 0.38, s * 0.4, 0.38, s * 0.12, 0.3]]);
    fill(BLUE);
    for (let i = 0; i < 4; i++) {
      const t = (i + 0.7) / 4.6;
      circle(s * (0.18 + 0.42 * t), 0.43 + 0.04 * Math.sin(t * Math.PI) - 0.02 * t, 0.022);
      fill(silk);
      ink(0.008);
    }
    // Round feathers along the wing's edge, red, yellow, green and red from the tip in, each with a white line inside.
    const feathers = [RED, YELLOW, GREEN, RED];
    for (let i = feathers.length - 1; i >= 0; i--) {
      const t = i / (feathers.length - 1);
      const x = s * (0.6 - 0.4 * t);
      const y = 0.25 - 0.22 * t;
      const r = 0.12 - 0.015 * t;
      circle(x, y, r);
      fill(feathers[i]);
      ink(0.014);
      circle(x, y, r - 0.035);
      ink(0.008, silk);
    }
    // A red flower with a yellow heart in the middle of the wing.
    circle(s * 0.34, 0.33, 0.06);
    fill(RED);
    ink(0.01);
    circle(s * 0.34, 0.33, 0.022);
    fill(YELLOW);
    context.restore();
    // The spar, thick and black along the wing's front edge.
    path(spar(s), false);
    ink(0.05);
  }
  // The tail: bands of colour across it, inside a thick black edge.
  context.save();
  path(tail);
  context.clip();
  [RED, YELLOW, BLUE, RED].forEach((colour, i) => {
    context.fillStyle = colour;
    context.fillRect(X(-0.5), Y(-0.1 - i * 0.14), M, 0.07 * (size / SHEET.h));
  });
  context.restore();
  path(tail);
  ink(0.03);
  // On the belly, a longevity peach, pink deepening to red at its tip, with two green leaves.
  context.save();
  path(body);
  context.clip();
  const peach = context.createRadialGradient(X(0), Y(0.12), 0.02 * M, X(0), Y(0.18), 0.2 * M);
  peach.addColorStop(0, RED);
  peach.addColorStop(0.55, PINK);
  peach.addColorStop(1, PEACH_PALE);
  path([
    [0, 0.33],
    [0.2, 0.3, 0.2, 0.06, 0, 0],
    [-0.2, 0.06, -0.2, 0.3, 0, 0.33],
  ]);
  context.fillStyle = peach;
  context.fill();
  ink(0.012);
  for (const s of [1, -1]) {
    ellipse(s * 0.08, 0.33, 0.07, 0.03, s * 0.5);
    fill(GREEN);
    ink(0.012);
  }
  context.restore();
  // The head: a black cap over two big round eyes, and a little red beak.
  context.save();
  head();
  context.clip();
  path([[-0.2, 0.5], [-0.1, 0.6, 0.1, 0.6, 0.2, 0.5], [0.2, 0.8], [-0.2, 0.8]]);
  fill(INK);
  context.restore();
  for (const s of [1, -1]) {
    circle(s * 0.075, 0.53, 0.05);
    fill("#ffffff");
    ink(0.012);
    circle(s * 0.075, 0.53, 0.028);
    fill(INK);
  }
  path([[-0.035, 0.44], [0.035, 0.44], [0, 0.4]]);
  fill(RED);
  context.globalAlpha = 1;
  if (behind) {
    // The bamboo: the spar across the wings, the spine down the middle, and the two struts of the tail.
    path([[-0.66, 0.44], [-0.4, 0.52, 0.4, 0.52, 0.66, 0.44]], false);
    ink(0.02, BAMBOO);
    path([[0, 0.7], [0, -0.42]], false);
    ink(0.02, BAMBOO);
    path([[0, 0], [-0.3, -0.7]], false);
    ink(0.02, BAMBOO);
    path([[0, 0], [0.3, -0.7]], false);
    ink(0.02, BAMBOO);
  }
}

/** The kite's sheet: facing -Z with +Y up toward its head and +X toward its right wing, bowed back at the wing tips. */
export function createSheet(): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(SHEET.w, SHEET.h, 12, 6);
  // A plane faces +Z: turned round to face -Z, as everything does, which also lays the painting the right way round
  // for someone in front of it.
  geometry.rotateY(Math.PI);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const across = position.getX(i) / (SHEET.w / 2);
    position.setZ(i, BOW * across * across);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** A strip of `points` quads drawn as a ribbon, two corners to a point: its normals all up, so that it takes the light as level ground does. */
function createStrip(points: number, strips = 1): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const corners = points * 2 * strips;
  const position = new THREE.BufferAttribute(new Float32Array(corners * 3), 3);
  position.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", position);
  geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(corners * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  const index: number[] = [];
  for (let strip = 0; strip < strips; strip++) {
    const first = strip * points * 2;
    for (let i = 0; i < points - 1; i++) {
      const a = first + i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  geometry.setIndex(index);
  // Drawn wherever it is: its corners move every frame, so its bounds would never be right.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  return geometry;
}

export class KiteView {
  readonly object = new THREE.Group();
  private readonly kite = new THREE.Group();
  private readonly line: THREE.Mesh;
  private readonly streamers: THREE.Mesh;
  private readonly owned: { dispose(): void }[] = [];
  /** How the spot the kite flies in is lit (WalkToPlane.light): the share of the sky's light, and the light from every side. */
  private readonly sky = uniform(1);
  private readonly glow = uniform(new THREE.Vector3(0, 0, 0));
  private readonly lightHere: WalkLight = { sky: 1, glow: [0, 0, 0] };
  private readonly basis = new THREE.Matrix4();
  private readonly points = Array.from({ length: Math.max(LINE_POINTS, KITE.tailPoints) }, () => new THREE.Vector3());
  private readonly widths = new Float32Array(Math.max(LINE_POINTS, KITE.tailPoints));
  private readonly toCamera = new THREE.Vector3();
  private readonly along = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly size = new THREE.Vector3();
  private readonly bridle = new THREE.Vector3();
  /** The meshes not yet drawn once: until they have been, they are drawn shrunk to nothing, so that their shaders are made as the visit starts. */
  private readonly unready = new Set<THREE.Object3D>();

  constructor(
    scene: THREE.Scene,
    private readonly route: WalkToPlane,
  ) {
    this.object.name = "kite";
    this.kite.name = "kite sheet";
    this.kite.matrixAutoUpdate = false;
    const sheet = this.keep(createSheet());
    for (const behind of [false, true]) {
      const canvas = document.createElement("canvas");
      canvas.width = PICTURE;
      canvas.height = PICTURE;
      const context = canvas.getContext("2d");
      if (context) paintSwallow(context, PICTURE, behind);
      const painting = this.keep(new THREE.CanvasTexture(canvas));
      painting.colorSpace = THREE.SRGBColorSpace;
      painting.anisotropy = 4;
      const material = this.keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, side: behind ? THREE.BackSide : THREE.FrontSide, alphaTest: 0.4 }));
      const colour = texture(painting, uv());
      material.colorNode = colour.rgb;
      material.opacityNode = colour.a;
      this.light(material, colour.rgb, SILK_GLOW);
      const face = new THREE.Mesh(sheet, material);
      face.name = behind ? "kite back" : "kite face";
      face.receiveShadow = true;
      this.kite.add(face);
    }

    const lineMaterial = this.keep(new THREE.MeshStandardNodeMaterial({ color: LINE_COLOUR, roughness: 1, metalness: 0, side: THREE.DoubleSide }));
    this.light(lineMaterial);
    this.line = new THREE.Mesh(this.keep(createStrip(LINE_POINTS)), lineMaterial);
    this.line.name = "kite line";
    this.line.frustumCulled = false;

    const streamerMaterial = this.keep(new THREE.MeshStandardNodeMaterial({ color: STREAMER.colour, roughness: 0.7, metalness: 0, side: THREE.DoubleSide }));
    this.light(streamerMaterial, vec3(materialColor), CLOTH_GLOW);
    this.streamers = new THREE.Mesh(this.keep(createStrip(KITE.tailPoints, 2)), streamerMaterial);
    this.streamers.name = "kite streamers";
    this.streamers.frustumCulled = false;

    this.object.add(this.kite, this.line, this.streamers);
    scene.add(this.object);
    for (const mesh of [...this.kite.children, this.line, this.streamers]) {
      this.unready.add(mesh);
      mesh.onAfterRender = () => {
        this.unready.delete(mesh);
        // Back to the do-nothing callback every object inherits.
        Reflect.deleteProperty(mesh, "onAfterRender");
      };
    }
  }

  /**
   * Draws `kite` where it is now, its line from `reel` (where it leaves the reel in the walker's hand, m) and its
   * line and streamers facing `camera` in a page `pageHeight` pixels high. `time` (s) runs the streamers' ripple.
   */
  update(kite: Kite, reel: Readonly<THREE.Vector3>, camera: THREE.PerspectiveCamera, pageHeight: number, time: number): void {
    const flying = kite.state === "flying" || kite.state === "returning" || kite.state === "loose";
    const shown = flying ? kite.shown : 0;
    const warming = this.unready.size > 0;
    this.object.visible = shown > 0.01 || warming;
    if (!this.object.visible) return;
    const scale = Math.max(1e-4, shown);
    const { at, right, up, face } = kite;
    if (this.route.light) {
      const light = this.route.light(at.x, at.y, at.z, this.lightHere);
      this.sky.value = light.sky;
      this.glow.value.set(light.glow[0], light.glow[1], light.glow[2]);
    }
    this.basis.set(right.x, up.x, -face.x, at.x, right.y, up.y, -face.y, at.y, right.z, up.z, -face.z, at.z, 0, 0, 0, 1);
    this.kite.matrix.copy(this.basis).scale(this.size.setScalar(shown > 0.01 ? scale * KITE.scale : 1e-4));
    this.kite.matrixWorldNeedsUpdate = true;

    const eye = camera.position;
    // A pixel of the page, as an angle at the camera.
    const pixel = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, pageHeight);

    // The line, from the reel to the bridle in front of the kite's face, sagging; none once it has parted.
    const hasLine = shown > 0.01 && kite.state !== "loose";
    this.line.visible = hasLine || warming;
    if (hasLine) {
      const bridle = BRIDLE * KITE.scale * scale;
      const end = this.bridle.set(at.x + face.x * bridle, at.y + face.y * bridle, at.z + face.z * bridle);
      for (let i = 0; i < LINE_POINTS; i++) {
        const t = i / (LINE_POINTS - 1);
        const sag = kite.sag * 4 * t * (1 - t);
        const point = this.points[i].set(
          reel.x + (end.x - reel.x) * t + kite.sagWay.x * sag,
          reel.y + (end.y - reel.y) * t + kite.sagWay.y * sag,
          reel.z + (end.z - reel.z) * t + kite.sagWay.z * sag,
        );
        this.widths[i] = (LINE_PIXELS * point.distanceTo(eye) * pixel) / 2;
      }
      this.lay(this.line, 0, LINE_POINTS, eye, 0, 0);
    } else if (warming) this.collapse(this.line);

    // The streamers, from the kite's own points, rippling across themselves.
    const hasStreamers = shown > 0.01;
    this.streamers.visible = hasStreamers || warming;
    if (hasStreamers) {
      const flutter = (STREAMER.flutter + STREAMER.flutterWind * kite.lift) * scale;
      for (let side = 0; side < 2; side++) {
        const tail = kite.tails[side];
        for (let i = 0; i < KITE.tailPoints; i++) {
          const t = i / (KITE.tailPoints - 1);
          this.points[i].set(tail[i].x, tail[i].y, tail[i].z);
          this.widths[i] = ((STREAMER.wide + (STREAMER.end - STREAMER.wide) * t) * scale * KITE.scale) / 2;
        }
        this.lay(this.streamers, side * KITE.tailPoints * 2, KITE.tailPoints, eye, flutter, time * STREAMER.rate + side * 2.1);
      }
    } else if (warming) this.collapse(this.streamers);
    if (warming && shown <= 0.01) this.kite.matrix.copy(this.basis).scale(this.size.setScalar(1e-4));
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const thing of this.owned) thing.dispose();
  }

  /**
   * Lays `count` of the view's points as a ribbon into `mesh`'s corners from corner `first` on, each `widths` wide
   * either side, facing the camera at `eye`; with `flutter`, each point but the first is swung across the ribbon by up
   * to that much at its end, as a wave rippling down it at phase `phase`.
   */
  private lay(mesh: THREE.Mesh, first: number, count: number, eye: THREE.Vector3, flutter: number, phase: number): void {
    const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const points = this.points;
    for (let i = 0; i < count; i++) {
      const point = points[i];
      const before = points[Math.max(0, i - 1)];
      const after = points[Math.min(count - 1, i + 1)];
      this.along.subVectors(after, before);
      this.toCamera.subVectors(eye, point);
      this.side.crossVectors(this.along, this.toCamera);
      if (this.side.lengthSq() < 1e-12) this.side.set(1, 0, 0);
      this.side.normalize();
      let x = point.x;
      let y = point.y;
      let z = point.z;
      if (flutter > 0 && i > 0) {
        const swing = flutter * (i / (count - 1)) * Math.sin(i * STREAMER.ripple - phase);
        x += this.side.x * swing;
        y += this.side.y * swing;
        z += this.side.z * swing;
      }
      const w = this.widths[i];
      const corner = first + i * 2;
      position.setXYZ(corner, x - this.side.x * w, y - this.side.y * w, z - this.side.z * w);
      position.setXYZ(corner + 1, x + this.side.x * w, y + this.side.y * w, z + this.side.z * w);
    }
    position.needsUpdate = true;
  }

  /** Every corner of `mesh` at one point, so that it is drawn as nothing (made ready, `unready`). */
  private collapse(mesh: THREE.Mesh): void {
    const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    (position.array as Float32Array).fill(0);
    position.needsUpdate = true;
  }

  /** `material` takes the light of the spot the kite is in, as the paper planes do: the sky's share of it, and light from every side. */
  private light(material: THREE.MeshStandardNodeMaterial, colour: THREE.Node<"vec3"> = vec3(materialColor), glows = 0): void {
    material.aoNode = this.sky;
    material.emissiveNode = colour.mul(this.glow.add(this.sky.mul(glows)));
  }

  private keep<T extends { dispose(): void }>(thing: T): T {
    this.owned.push(thing);
    return thing;
  }
}
