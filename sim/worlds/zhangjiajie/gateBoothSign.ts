import * as THREE from "three/webgpu";
import { abs, dFdx, dFdy, float, floor, fract, length, log2, max, mix, smoothstep, step, texture, uniform, uv, vec2, vec3 } from "three/tsl";
import { BOOTH, PLAZA } from "./gate";

/**
 * The ticket booth's signs, as ticket offices in China have them: over its window the board that names it, 售票处 in
 * gold on black lacquer over "Ticket Office", and on the end that faces the plaza, over its paper window and toward
 * where visitors arrive, a strip of red lights running a greeting and the queue's rules along it. The strip is the
 * kind built of the common outdoor panels, lights a centimetre apart in sixteen rows, and the text steps along it one
 * light at a time, as theirs does.
 *
 * Both are lettered on canvases, so they are made only where there is a page (not in Node).
 */

/** The board: its middle above the plaza, how far out from the wall, its size, and how far its top leans out, metres and radians. */
const BOARD = { up: 2.31, out: 0.05, width: 2.0, height: 0.4, lean: 0.1 } as const;
/** The board's canvas, pixels: five times as wide as tall, as the board is. */
const BOARD_CANVAS = { width: 1280, height: 256 } as const;
const SERIF_CJK = '"Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", "Source Han Serif SC", "WenQuanYi Zen Hei", serif';
const SANS_CJK = '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Zen Hei", sans-serif';

/**
 * The strip of lights: rows and columns of them, how far apart, metres; the black case round them, how wide its rim
 * and how deep; and the height of its foot above the plaza, between the frame of the paper window under it and the
 * beam under the eave over it.
 */
const STRIP = { rows: 16, columns: 192, pitch: 0.01, rim: 0.015, depth: 0.03, foot: 2.24 } as const;
/** How many lights along the text steps in a second. */
const STEPS_PER_SECOND = 22;
/** A light's radius, as a share of the pitch, and the share of the strip's face that its lights cover. */
const LIGHT_RADIUS = 0.36;
const COVER = Math.PI * LIGHT_RADIUS * LIGHT_RADIUS;
/** A light that is on, linear RGB, as it glows; one that is off, and the black of the case, as they take the light. */
const ON = vec3(1.0, 0.03, 0.012).mul(2.6);
const OFF = vec3(0.05, 0.008, 0.006);
const CASE = vec3(0.012, 0.012, 0.013);

/** What the strip says, over and over: a greeting, and the queue's rules. */
const MESSAGE = "天门山欢迎您！     Welcome to Tianmen Mountain!     请排队购票     Please queue for your tickets     文明旅游     Please travel responsibly     ";

/** The board's face: 售票处 in gold on black lacquer in a gold rule, and "Ticket Office" under it. */
function paintBoard(): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas");
  canvas.width = BOARD_CANVAS.width;
  canvas.height = BOARD_CANVAS.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const { width, height } = BOARD_CANVAS;
  // Lacquer, a little worn toward its edges.
  const lacquer = g.createRadialGradient(width / 2, height / 2, height * 0.3, width / 2, height / 2, width * 0.55);
  lacquer.addColorStop(0, "#1f100b");
  lacquer.addColorStop(1, "#160a07");
  g.fillStyle = lacquer;
  g.fillRect(0, 0, width, height);
  g.strokeStyle = "#c99a3e";
  g.lineWidth = 7;
  g.strokeRect(13, 13, width - 26, height - 26);
  g.lineWidth = 2;
  g.strokeRect(25, 25, width - 50, height - 50);
  // The name, its three characters spaced out across the board.
  const gold = g.createLinearGradient(0, 40, 0, 190);
  gold.addColorStop(0, "#f0c868");
  gold.addColorStop(0.55, "#d9a443");
  gold.addColorStop(1, "#b9852e");
  g.fillStyle = gold;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `bold 136px ${SERIF_CJK}`;
  const name = "售票处";
  for (let k = 0; k < name.length; k++) g.fillText(name[k], width / 2 + (k - 1) * 205, 104);
  g.font = `600 34px Georgia, "Times New Roman", serif`;
  g.fillStyle = "#d4a24a";
  const english = "TICKET  OFFICE";
  // Spaced out a little, as such lettering is.
  const spacing = 6;
  const letters = [...english];
  const total = letters.reduce((sum, letter) => sum + g.measureText(letter).width + spacing, -spacing);
  let at = width / 2 - total / 2;
  g.textAlign = "left";
  for (const letter of letters) {
    g.fillText(letter, at, 205);
    at += g.measureText(letter).width + spacing;
  }
  return canvas;
}

/**
 * The text as lights, a pixel to each, white where a light is on: drawn four times over size and each light's square
 * averaged, which keeps the strokes of the characters better than drawing them at the lights' own size does. Placed
 * from the font's own measure of how far its letters reach above and below their middle line, so that none of them
 * is cut off at the top or the foot.
 */
function paintMessage(): HTMLCanvasElement | null {
  const scale = 4;
  const size = 15;
  const big = document.createElement("canvas");
  const g = big.getContext("2d");
  if (!g) return null;
  const font = `${size * scale}px ${SANS_CJK}`;
  g.font = font;
  const measure = g.measureText(MESSAGE);
  const columns = Math.ceil(measure.width / scale);
  big.width = columns * scale;
  big.height = STRIP.rows * scale;
  g.fillStyle = "#000";
  g.fillRect(0, 0, big.width, big.height);
  g.fillStyle = "#fff";
  g.font = font;
  g.textBaseline = "alphabetic";
  const ascent = measure.actualBoundingBoxAscent;
  const descent = measure.actualBoundingBoxDescent;
  const baseline = (big.height - (ascent + descent)) / 2 + ascent;
  g.fillText(MESSAGE, 0, baseline);
  const data = g.getImageData(0, 0, big.width, big.height).data;
  const canvas = document.createElement("canvas");
  canvas.width = columns;
  canvas.height = STRIP.rows;
  const out = canvas.getContext("2d");
  if (!out) return null;
  const lights = out.createImageData(columns, STRIP.rows);
  for (let y = 0; y < STRIP.rows; y++) {
    for (let x = 0; x < columns; x++) {
      let sum = 0;
      for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) sum += data[((y * scale + j) * big.width + x * scale + i) * 4];
      const on = sum / (scale * scale * 255) > 0.35 ? 255 : 0;
      const k = (y * columns + x) * 4;
      lights.data[k] = on;
      lights.data[k + 1] = on;
      lights.data[k + 2] = on;
      lights.data[k + 3] = 255;
    }
  }
  out.putImageData(lights, 0, 0);
  return canvas;
}

/**
 * The strip's case and face, in the gate's frame, flat on the booth's end toward the plaza's far side (+z) and facing
 * out from it. The face carries texture coordinates that run 0 to 1 over the lights, from the strip's left as one
 * faces it and from its foot; its rim and the case's sides lie outside that, and are drawn as the case.
 */
function stripGeometry(): THREE.BufferGeometry {
  const wall = BOOTH.z + BOOTH.halfDepth;
  const width = STRIP.columns * STRIP.pitch;
  const height = STRIP.rows * STRIP.pitch;
  const back = wall + 0.002;
  const front = wall + 0.002 + STRIP.depth;
  const x0 = BOOTH.x - width / 2 - STRIP.rim;
  const x1 = BOOTH.x + width / 2 + STRIP.rim;
  const y0 = PLAZA.y + STRIP.foot;
  const y1 = y0 + height + 2 * STRIP.rim;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const quad = (corners: readonly (readonly [number, number, number])[], normal: readonly [number, number, number], coords: readonly (readonly [number, number])[]) => {
    const first = positions.length / 3;
    corners.forEach((p, k) => {
      positions.push(...p);
      normals.push(...normal);
      uvs.push(...coords[k]);
    });
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };
  // Facing out from the wall, toward +z: one's right is +x.
  const u = (x: number) => (x - (BOOTH.x - width / 2)) / width;
  const v = (y: number) => (y - (y0 + STRIP.rim)) / height;
  quad(
    [
      [x0, y0, front],
      [x1, y0, front],
      [x1, y1, front],
      [x0, y1, front],
    ],
    [0, 0, 1],
    [
      [u(x0), v(y0)],
      [u(x1), v(y0)],
      [u(x1), v(y1)],
      [u(x0), v(y1)],
    ],
  );
  // The case's top, foot and ends, wound to face out.
  const outside: readonly [number, number][] = [
    [-1, -1],
    [-1, -1],
    [-1, -1],
    [-1, -1],
  ];
  quad(
    [
      [x0, y1, front],
      [x1, y1, front],
      [x1, y1, back],
      [x0, y1, back],
    ],
    [0, 1, 0],
    outside,
  );
  quad(
    [
      [x0, y0, back],
      [x1, y0, back],
      [x1, y0, front],
      [x0, y0, front],
    ],
    [0, -1, 0],
    outside,
  );
  quad(
    [
      [x0, y0, back],
      [x0, y0, front],
      [x0, y1, front],
      [x0, y1, back],
    ],
    [-1, 0, 0],
    outside,
  );
  quad(
    [
      [x1, y0, front],
      [x1, y0, back],
      [x1, y1, back],
      [x1, y1, front],
    ],
    [1, 0, 0],
    outside,
  );
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * The strip's material. Near, each light is drawn as a round dot, lit or dark as the text has it where the strip has
 * stepped to; farther off, where the lights are smaller than a couple of pixels, as their average over the text, so
 * that they neither flicker nor draw lines across one another.
 */
function stripMaterial(message: THREE.Texture, columns: number, offset: THREE.UniformNode<"float", number>): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0 });
  const at = uv();
  const cells = at.mul(vec2(STRIP.columns, STRIP.rows));
  const inside = step0(at.x).mul(step0(at.x.oneMinus())).mul(step0(at.y)).mul(step0(at.y.oneMinus()));
  // How many lights one pixel spans.
  const pixel = max(abs(dFdx(cells.x)).add(abs(dFdy(cells.x))), abs(dFdx(cells.y)).add(abs(dFdy(cells.y))));
  const far = smoothstep(0.45, 1.1, pixel);
  // Near: the light this point lies in, read at its own pixel of the text, and its round edge, softened over a pixel.
  const light = floor(cells);
  const centre = vec2(light.x.add(offset).add(0.5).div(columns), light.y.add(0.5).div(STRIP.rows));
  const on = texture(message, centre).level(float(0)).r;
  const off = length(fract(cells).sub(0.5));
  const soft = pixel.mul(0.5).add(0.02);
  const round = float(1).sub(smoothstep(float(LIGHT_RADIUS).sub(soft), float(LIGHT_RADIUS).add(soft), off));
  // Far: the text's average over what the pixel covers.
  const along = vec2(cells.x.add(offset).div(columns), cells.y.div(STRIP.rows));
  const average = texture(message, along).level(max(log2(pixel), float(0))).r;
  const lit = mix(on.mul(round), average.mul(COVER), far).mul(inside);
  const lights = mix(round, float(COVER), far).mul(inside);
  material.colorNode = mix(CASE, OFF, lights);
  material.emissiveNode = ON.mul(lit);
  return material;
}

/** 1 where x is 0 or more, else 0. */
const step0 = (x: THREE.Node<"float">) => step(float(0), x);

export interface BoothSigns {
  /** The board and the strip of lights, in the gate's frame. */
  readonly group: THREE.Group;
  /** Once a frame, with the sim's clock in seconds: steps the strip's text along. */
  update(time: number): void;
  dispose(): void;
}

/** Builds the booth's signs; null where there is no page to letter them on. */
export function createBoothSigns(): BoothSigns | null {
  if (typeof document === "undefined") return null;
  const boardCanvas = paintBoard();
  const messageCanvas = paintMessage();
  if (!boardCanvas || !messageCanvas) return null;
  const group = new THREE.Group();
  group.name = "gate-booth-signs";

  const boardTexture = new THREE.CanvasTexture<HTMLCanvasElement>(boardCanvas);
  boardTexture.colorSpace = THREE.SRGBColorSpace;
  boardTexture.anisotropy = 8;
  const boardMaterial = new THREE.MeshStandardNodeMaterial({ map: boardTexture, roughness: 0.45, metalness: 0 });
  const boardGeometry = new THREE.PlaneGeometry(BOARD.width, BOARD.height);
  const board = new THREE.Mesh(boardGeometry, boardMaterial);
  board.name = "gate-sign";
  board.receiveShadow = true;
  // Over the window, its top leaning out from the wall as such boards do.
  board.position.set(BOOTH.x - BOOTH.halfWidth - BOARD.out, PLAZA.y + BOARD.up, BOOTH.z);
  board.rotation.set(BOARD.lean, -Math.PI / 2, 0, "YXZ");
  group.add(board);

  const messageTexture = new THREE.CanvasTexture<HTMLCanvasElement>(messageCanvas);
  messageTexture.colorSpace = THREE.NoColorSpace;
  messageTexture.wrapS = THREE.RepeatWrapping;
  messageTexture.minFilter = THREE.LinearMipmapLinearFilter;
  messageTexture.magFilter = THREE.LinearFilter;
  const columns = messageCanvas.width;
  const offset = uniform(0);
  const stripGeometryBuilt = stripGeometry();
  const material = stripMaterial(messageTexture, columns, offset);
  const strip = new THREE.Mesh(stripGeometryBuilt, material);
  strip.name = "gate-booth-lights";
  strip.receiveShadow = true;
  group.add(strip);

  return {
    group,
    update(time: number) {
      // Whole lights only, and kept within the text's length so that the number stays exact however long the page is open.
      offset.value = Math.floor(time * STEPS_PER_SECOND) % columns;
    },
    dispose() {
      boardGeometry.dispose();
      boardMaterial.dispose();
      boardTexture.dispose();
      stripGeometryBuilt.dispose();
      material.dispose();
      messageTexture.dispose();
    },
  };
}
