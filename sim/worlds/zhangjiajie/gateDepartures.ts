import * as THREE from "three/webgpu";
import { DEPARTURES, FLIGHTS, PLAZA } from "./gate";
import { groundShadow, ShadowBuilder, type Caster, type GateLight } from "./gateMasonry";

/**
 * The departures board near where the visit starts (DEPARTURES and FLIGHTS in gate.ts): a dark board on two posts,
 * lettered in amber as an airport's board is, that lists where Caden has studied and worked as flights: when each
 * left, its number, where it went, as what, and how it stands now. The last row is the visitor's own flight, from the
 * gate. The person standing by it can say more of each (gate.ts, PEOPLE).
 *
 * The face is painted on a canvas and lit a little from within, as a board of lamps would be; the posts, the frame
 * and the back take a plain cell of the same canvas. Its shadow on the paving is drawn, as the signpost's is.
 */

/** The canvas, pixels: the face, and under it a strip of the frame's plain colour. */
const FACE = { width: 2048, height: 1228 } as const;
const STRIP = 52;
const CANVAS = { width: FACE.width, height: FACE.height + STRIP } as const;

const PAINT = { board: "#11151a", row: "#181d24", frame: "#23272d", amber: "#ffb52e", dim: "#b98a3a", green: "#6fe08a", white: "#f1ece0" } as const;
const LATIN = '"DejaVu Sans Mono", "Menlo", "Consolas", "Liberation Mono", monospace';
const HAN = '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Zen Hei", sans-serif';

/** Where each column starts across the face, pixels, and its heading. */
const COLUMNS = [
  { x: 56, title: "LEFT" },
  { x: 390, title: "FLIGHT" },
  { x: 700, title: "TO / AS" },
  { x: 1992, title: "STATUS" },
] as const;

/** The visitor's own flight, the board's last row. */
const YOURS = { left: "NOW", flight: "HG 001", to: "HEAVEN'S GATE", as: "PILOT: YOU", status: "BOARDING" } as const;

/** Paints the face and the plain strip, or returns null where there is no page to paint on (Node). */
function paint(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS.width;
  canvas.height = CANVAS.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = PAINT.board;
  g.fillRect(0, 0, FACE.width, FACE.height);
  g.fillStyle = PAINT.frame;
  g.fillRect(0, FACE.height, CANVAS.width, STRIP);

  // The heading: a plane taking off, "DEPARTURES" and 出发, and whose flights these are.
  g.textBaseline = "middle";
  g.fillStyle = PAINT.amber;
  g.fillRect(0, 0, FACE.width, 150);
  g.fillStyle = PAINT.board;
  g.font = `700 92px ${LATIN}`;
  g.fillText("DEPARTURES", 56, 80);
  g.font = `700 84px ${HAN}`;
  g.fillText("出发", 700, 78);
  g.font = `700 54px ${LATIN}`;
  g.textAlign = "right";
  g.fillText("CADEN SUN: FLIGHTS SO FAR", FACE.width - 56, 80);
  g.textAlign = "left";

  // The last column is set from the right, as its lines are.
  g.font = `700 44px ${LATIN}`;
  g.fillStyle = PAINT.dim;
  COLUMNS.forEach((column, k) => {
    g.textAlign = k === COLUMNS.length - 1 ? "right" : "left";
    g.fillText(column.title, column.x, 200);
  });
  g.textAlign = "left";

  // The rows: two lines each, where it goes over what as.
  const rows = [...FLIGHTS, { ...YOURS, live: true }];
  const top = 240;
  const tall = (FACE.height - top - 76) / rows.length;
  rows.forEach((row, k) => {
    const y = top + k * tall;
    g.fillStyle = k % 2 === 0 ? PAINT.row : PAINT.board;
    g.fillRect(24, y, FACE.width - 48, tall - 10);
    const first = y + tall * 0.33;
    const second = y + tall * 0.71;
    g.fillStyle = PAINT.amber;
    g.font = `700 60px ${LATIN}`;
    g.fillText(row.left, COLUMNS[0].x, first);
    g.fillText(row.flight, COLUMNS[1].x, first);
    g.fillStyle = PAINT.white;
    g.fillText(row.to, COLUMNS[2].x, first);
    g.font = `400 42px ${LATIN}`;
    g.fillStyle = PAINT.dim;
    g.fillText(row.as, COLUMNS[2].x, second);
    // How it stands, under the flight's line and set from the right, with a lamp before it: green while it is in
    // the air, amber once landed.
    g.fillStyle = row.live ? PAINT.green : PAINT.amber;
    g.font = `700 48px ${LATIN}`;
    g.textAlign = "right";
    g.fillText(row.status, COLUMNS[3].x, second);
    const lamp = COLUMNS[3].x - g.measureText(row.status).width - 34;
    g.textAlign = "left";
    g.beginPath();
    g.arc(lamp, second, 15, 0, Math.PI * 2);
    g.fill();
  });

  g.font = `400 44px ${LATIN}`;
  g.fillStyle = PAINT.dim;
  g.fillText("ASK THE PERSON BY THE BOARD ABOUT ANY FLIGHT", 56, FACE.height - 40);
  return canvas;
}

/** A box square to the gate's frame, each face given the same texture coordinates `at`. */
function box(positions: number[], normals: number[], uvs: number[], indices: number[], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, at: readonly [number, number]): void {
  const faces: [number[][], number[]][] = [
    [[[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]], [0, 0, -1]],
    [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]],
    [[[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0]],
    [[[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0]],
    [[[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0]],
    [[[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0]],
  ];
  for (const [corners, n] of faces) {
    const first = positions.length / 3;
    for (const p of corners) {
      positions.push(p[0], p[1], p[2]);
      normals.push(n[0], n[1], n[2]);
      uvs.push(at[0], at[1]);
    }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
}

/** How far the frame stands out round the face, metres, and how far the face is set forward of the board's middle. */
const FRAME = 0.05;

/** The posts, the board with its frame, and the lettered face on its side toward the start, in the gate's frame. */
function build(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const { x, z, halfWidth, half, foot, top, post } = DEPARTURES;
  const y = PLAZA.y;
  const plain: [number, number] = [0.5, 1 - (FACE.height + STRIP / 2) / CANVAS.height];
  for (const side of [-1, 1]) {
    const px = x + side * (halfWidth - 0.35);
    box(positions, normals, uvs, indices, px - post, y, z - post, px + post, y + foot + 0.02, z + post, plain);
  }
  box(positions, normals, uvs, indices, x - halfWidth, y + foot, z - half, x + halfWidth, y + top, z + half, plain);
  // The face, just proud of the board, looking toward the start (+z). Seen from there, -x is on the viewer's left.
  const first = positions.length / 3;
  const zf = z + half + 0.004;
  const x0 = x - halfWidth + FRAME;
  const x1 = x + halfWidth - FRAME;
  const bottom = 1 - FACE.height / CANVAS.height;
  positions.push(x0, y + foot + FRAME, zf, x1, y + foot + FRAME, zf, x1, y + top - FRAME, zf, x0, y + top - FRAME, zf);
  normals.push(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1);
  uvs.push(0, bottom, 1, bottom, 1, 1, 0, 1);
  indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/** The board's shadow on the paving: its posts and the board. */
function buildShadow(light: GateLight): THREE.BufferGeometry {
  const shadows = new ShadowBuilder();
  const { x, z, halfWidth, half, foot, top, post } = DEPARTURES;
  const casters: Caster[] = [
    ...[-1, 1].map((side): Caster => ({ x: x + side * (halfWidth - 0.35), z, low: 0, high: foot, along: [1, 0], half: post, depth: post })),
    { x, z, low: foot, high: top, along: [1, 0], half: halfWidth, depth: half },
  ];
  groundShadow(shadows, light, PLAZA.y, casters);
  return shadows.build();
}

export interface GateDepartures {
  /** The board on its posts, and its shadow drawn on the paving, in the gate's frame. */
  readonly mesh: THREE.Mesh;
  readonly shadow: THREE.BufferGeometry;
  dispose(): void;
}

/** Builds the departures board; `light` is toward the scenery's light in the gate's frame, for its shadow. */
export function createGateDepartures(light: GateLight): GateDepartures {
  const geometry = build();
  const shadow = buildShadow(light);
  const canvas = paint();
  const texture = canvas ? new THREE.CanvasTexture<HTMLCanvasElement>(canvas) : null;
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
  }
  // Lit a little from within by its own lettering, so that it reads in the mountain's shade.
  const material = new THREE.MeshStandardNodeMaterial({
    map: texture,
    color: texture ? 0xffffff : 0x11151a,
    emissive: texture ? 0xffffff : 0x000000,
    emissiveMap: texture,
    emissiveIntensity: 0.55,
    roughness: 0.55,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-departures";
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return {
    mesh,
    shadow,
    dispose() {
      geometry.dispose();
      shadow.dispose();
      material.dispose();
      texture?.dispose();
    },
  };
}
