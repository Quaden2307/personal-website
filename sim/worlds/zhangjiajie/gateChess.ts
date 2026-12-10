import * as THREE from "three/webgpu";
import { CHESS, CHESS_ALONG, PAVILION_BASE, PAVILIONS, PLAZA, TABLE_HEIGHT } from "./gate";

/**
 * A game of Chinese chess (xiangqi) under way on the stone table in one of the pavilions (CHESS in gate.ts), between
 * the two old friends sitting at it: a wooden board with its nine files and ten ranks, the river across its middle
 * lettered 楚河 and 漢界, the palaces' diagonals and the marks where the cannons and soldiers start, and the round
 * wooden pieces of a game half played, red's lettered in red upright to the red player and black's in black upright
 * to the black player, and the few each has taken lying by their side of the board.
 *
 * The lines and the letters are painted on a canvas: the board on most of it, and down its right side a cell for
 * each kind of piece's face and two of plain wood for the edges. The board and the pieces are one mesh, lit by the
 * scenery's sun and sky as the bells are, and shaded by the roof's shadow.
 */

/** The canvas, pixels: the board on the left `board` wide, the cells `cell` across in two columns to its right. */
const CANVAS = 1024;
const BOARD_WIDTH = 768;
const CELL = 128;
/** A piece's face fills this much of its cell's width, so that the next cell's colours stay out of it as it is drawn smaller. */
const FACE_SHARE = 0.9;

/** Colours, as CSS: the board, its lines and its edges; the pieces' faces and sides; red's letters and black's. */
const COLOURS = {
  board: "#cfb183",
  grain: "#ad8c5c",
  lines: "#3b2414",
  edge: "#9a7649",
  face: "#e8d5ad",
  side: "#cbab7a",
  red: "#a51f19",
  black: "#1b1714",
} as const;

/**
 * Fonts to letter the pieces and the river in, the brush-like regular script first, as on most sets, then the
 * Song faces, then whatever Chinese the computer has.
 */
const FONTS = '"Kaiti SC", "STKaiti", "KaiTi", "BiauKai", "Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", "Source Han Serif SC", "WenQuanYi Zen Hei", serif';

/** Each side's pieces, in the order of the cells: general, advisor, elephant, chariot, horse, cannon, soldier. */
const RED = ["帥", "仕", "相", "俥", "傌", "炮", "兵"] as const;
const BLACK = ["將", "士", "象", "車", "馬", "砲", "卒"] as const;
const GENERAL = 0;
const ADVISOR = 1;
const ELEPHANT = 2;
const CHARIOT = 3;
const HORSE = 4;
const CANNON = 5;
const SOLDIER = 6;

/** A piece where it stands: which side, which kind (RED and BLACK), and its file (0 to 8, from red's left) and rank (0 to 9, from red's side). */
interface Placed {
  red: boolean;
  kind: number;
  file: number;
  rank: number;
}

/**
 * The game as it stands, some twenty moves in: red has crossed the river with a chariot and brought a cannon to the
 * middle, black has a chariot out on the left; red has taken two of black's soldiers, black one of red's.
 */
const GAME: readonly Placed[] = [
  ...[
    [GENERAL, 4, 0],
    [ADVISOR, 3, 0],
    [ADVISOR, 4, 1],
    [ELEPHANT, 2, 0],
    [ELEPHANT, 4, 2],
    [CHARIOT, 0, 0],
    [CHARIOT, 7, 5],
    [HORSE, 2, 2],
    [HORSE, 6, 4],
    [CANNON, 1, 2],
    [CANNON, 4, 4],
    [SOLDIER, 0, 3],
    [SOLDIER, 2, 3],
    [SOLDIER, 6, 3],
    [SOLDIER, 8, 3],
  ].map(([kind, file, rank]) => ({ red: true, kind, file, rank })),
  ...[
    [GENERAL, 4, 9],
    [ADVISOR, 3, 9],
    [ADVISOR, 5, 9],
    [ELEPHANT, 2, 9],
    [ELEPHANT, 4, 7],
    [CHARIOT, 8, 9],
    [CHARIOT, 1, 6],
    [HORSE, 2, 7],
    [HORSE, 7, 7],
    [CANNON, 1, 7],
    [CANNON, 7, 8],
    [SOLDIER, 0, 6],
    [SOLDIER, 4, 6],
    [SOLDIER, 8, 6],
  ].map(([kind, file, rank]) => ({ red: false, kind, file, rank })),
];

/** The pieces taken, lying on the table to the right of whoever took them: across from the board's edge and along from their end of it, metres; and how many lie stacked under each. */
const TAKEN: readonly { red: boolean; kind: number; across: number; along: number; under: number }[] = [
  // Two of black's soldiers, taken by red, one on the other.
  { red: false, kind: SOLDIER, across: 0.045, along: 0.05, under: 0 },
  { red: false, kind: SOLDIER, across: 0.046, along: 0.049, under: 1 },
  // One of red's soldiers, taken by black.
  { red: true, kind: SOLDIER, across: 0.05, along: 0.06, under: 0 },
];

/** Random numbers from a piece's number, the same every time: how far off its point and how far turned it stands. */
function hash(n: number, which: number): number {
  let h = Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(which + 7, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** How much a piece stands off its point, metres, and turned from square, radians, at most. */
const OFF = 0.0025;
const TURN = 0.25;

/** Where on the canvas the board's point (across, along) is, metres from its middle, pixels. */
function boardPixel(across: number, along: number): [number, number] {
  const perMetre = BOARD_WIDTH / (2 * CHESS.half);
  const height = 2 * CHESS.long * perMetre;
  return [BOARD_WIDTH / 2 + across * perMetre, height / 2 - along * perMetre];
}

/** Where the point of file `file` and rank `rank` is on the board, metres from its middle across and along. */
function boardPoint(file: number, rank: number): [number, number] {
  return [(file - 4) * CHESS.square, (rank - 4.5) * CHESS.square];
}

/** The cell of a kind of piece's face on the canvas: its middle, pixels. */
function cellMiddle(red: boolean, kind: number): [number, number] {
  return [BOARD_WIDTH + (red ? 0 : CELL) + CELL / 2, kind * CELL + CELL / 2];
}

/** The two cells of plain wood under the faces: the pieces' sides and the board's edges. */
const SIDE_CELL: [number, number] = [BOARD_WIDTH + CELL / 2, 7 * CELL + CELL / 2];
const EDGE_CELL: [number, number] = [BOARD_WIDTH + CELL + CELL / 2, 7 * CELL + CELL / 2];

/** Paints the board, the faces and the plain wood (see CANVAS). Null where there is no canvas to paint on. */
function paint(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS;
  canvas.height = CANVAS;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const perMetre = BOARD_WIDTH / (2 * CHESS.half);

  // The board's wood, its grain running along it, a little darker in streaks.
  context.fillStyle = COLOURS.board;
  context.fillRect(0, 0, CANVAS, CANVAS);
  context.strokeStyle = COLOURS.grain;
  for (let k = 0; k < 140; k++) {
    const x = hash(k, 1) * BOARD_WIDTH;
    context.globalAlpha = 0.08 + 0.18 * hash(k, 2);
    context.lineWidth = 1 + 3 * hash(k, 3);
    context.beginPath();
    context.moveTo(x, 0);
    // Gently wavering down the board.
    for (let y = 0; y <= CANVAS; y += 64) context.lineTo(x + 6 * Math.sin(y * 0.004 + 9 * hash(k, 4)), y);
    context.stroke();
  }
  context.globalAlpha = 1;

  // The lines: the ranks right across, the files across both halves at the edges but stopping at the river between.
  const at = (file: number, rank: number) => boardPixel(...boardPoint(file, rank));
  const line = (a: [number, number], b: [number, number]) => {
    context.beginPath();
    context.moveTo(a[0], a[1]);
    context.lineTo(b[0], b[1]);
    context.stroke();
  };
  context.strokeStyle = COLOURS.lines;
  context.lineCap = "square";
  context.lineWidth = 2.6;
  for (let rank = 0; rank <= 9; rank++) line(at(0, rank), at(8, rank));
  for (let file = 0; file <= 8; file++) {
    if (file === 0 || file === 8) line(at(file, 0), at(file, 9));
    else {
      line(at(file, 0), at(file, 4));
      line(at(file, 5), at(file, 9));
    }
  }
  // The palaces' diagonals.
  line(at(3, 0), at(5, 2));
  line(at(5, 0), at(3, 2));
  line(at(3, 7), at(5, 9));
  line(at(5, 7), at(3, 9));
  // The border round it all, a little out from the lines.
  context.lineWidth = 4.5;
  const out = 0.007 * perMetre;
  const [left, bottom] = at(0, 0);
  const [right, top] = at(8, 9);
  context.strokeRect(left - out, top - out, right - left + 2 * out, bottom - top + 2 * out);
  // The marks where the cannons and the soldiers start: a corner on each side of the point, but beyond the board's edge.
  context.lineWidth = 2;
  const gap = 0.0025 * perMetre;
  const arm = 0.0065 * perMetre;
  const marks = [
    [1, 2],
    [7, 2],
    [1, 7],
    [7, 7],
    ...[0, 2, 4, 6, 8].flatMap((file) => [
      [file, 3],
      [file, 6],
    ]),
  ];
  for (const [file, rank] of marks) {
    const [x, y] = at(file, rank);
    for (const sx of [-1, 1]) {
      if (file + sx < 0 || file + sx > 8) continue;
      for (const sy of [-1, 1]) {
        context.beginPath();
        context.moveTo(x + sx * (gap + arm), y + sy * gap);
        context.lineTo(x + sx * gap, y + sy * gap);
        context.lineTo(x + sx * gap, y + sy * (gap + arm));
        context.stroke();
      }
    }
  }
  // The river: 楚河 upright to red on the left, 漢界 upright to black on the right.
  context.fillStyle = COLOURS.lines;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `${Math.round(0.024 * perMetre)}px ${FONTS}`;
  const river = (text: string, file: number, turned: boolean) => {
    const [x, y] = at(file, 4.5);
    context.save();
    context.translate(x, y);
    if (turned) context.rotate(Math.PI);
    context.fillText(text, 0, 0);
    context.restore();
  };
  river("楚  河", 2, false);
  river("漢  界", 6, true);

  // The faces: a disc of pale wood with a ring cut round it near its edge and the letter in the middle, in the
  // side's colour, upright in the cell.
  const radius = (CELL / 2) * FACE_SHARE;
  for (const red of [true, false]) {
    for (let kind = 0; kind < 7; kind++) {
      const [x, y] = cellMiddle(red, kind);
      context.fillStyle = COLOURS.face;
      context.fillRect(x - CELL / 2, y - CELL / 2, CELL, CELL);
      const ink = red ? COLOURS.red : COLOURS.black;
      context.strokeStyle = ink;
      context.lineWidth = 3;
      context.beginPath();
      context.arc(x, y, radius * 0.8, 0, Math.PI * 2);
      context.stroke();
      context.fillStyle = ink;
      context.font = `${Math.round(radius * 1.05)}px ${FONTS}`;
      context.fillText((red ? RED : BLACK)[kind], x, y + radius * 0.03);
    }
  }
  context.fillStyle = COLOURS.side;
  context.fillRect(SIDE_CELL[0] - CELL / 2, SIDE_CELL[1] - CELL / 2, CELL, CELL);
  context.fillStyle = COLOURS.edge;
  context.fillRect(EDGE_CELL[0] - CELL / 2, EDGE_CELL[1] - CELL / 2, CELL, CELL);
  return canvas;
}

/** Collects the board's and the pieces' faces, each corner with the way it faces and where on the canvas it is. */
class Mesh {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];

  vertex(p: readonly [number, number, number], n: readonly [number, number, number], pixel: readonly [number, number]): number {
    const index = this.positions.length / 3;
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.uvs.push(pixel[0] / CANVAS, 1 - pixel[1] / CANVAS);
    return index;
  }

  /** A triangle, turned to face `n`. */
  triangle(a: number, b: number, c: number, n: readonly [number, number, number]): void {
    const p = (i: number) => [this.positions[3 * i], this.positions[3 * i + 1], this.positions[3 * i + 2]];
    const [pa, pb, pc] = [p(a), p(b), p(c)];
    const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const v = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const facing = (u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2];
    if (facing >= 0) this.indices.push(a, b, c);
    else this.indices.push(a, c, b);
  }

  /** Two triangles, a b c and a c d, turned to face `n`. */
  quad(a: number, b: number, c: number, d: number, n: readonly [number, number, number]): void {
    this.triangle(a, b, c, n);
    this.triangle(a, c, d, n);
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Around a piece, the corners of its outline; and its shape from its foot up: radius and height, metres. */
const PIECE_SIDES = 20;
const PIECE_PROFILE: readonly (readonly [number, number])[] = [
  [CHESS.piece - 0.0008, 0],
  [CHESS.piece, 0.0012],
  [CHESS.piece, CHESS.tall - 0.0016],
  [CHESS.piece - 0.0006, CHESS.tall - 0.0004],
  [CHESS.piece - 0.0016, CHESS.tall],
];

/**
 * Builds the board and the pieces, in the gate's frame: the board on the middle of the table, its ranks running
 * from the red player toward the black.
 */
function build(): THREE.BufferGeometry {
  const pavilion = PAVILIONS[CHESS.pavilion];
  const top = PLAZA.y + PAVILION_BASE.height + TABLE_HEIGHT;
  // Along the board, from red toward black, and across it, to red's right.
  const along = CHESS_ALONG;
  const across: [number, number] = [-along[1], along[0]];
  const place = (a: number, l: number, y: number): [number, number, number] => [pavilion.x + across[0] * a + along[0] * l, y, pavilion.z + across[1] * a + along[1] * l];
  const mesh = new Mesh();

  // The board: its top painted, its edges and its underside plain.
  const { half, long, thick } = CHESS;
  const boardTop = top + thick;
  const corners: [number, number][] = [
    [-half, -long],
    [half, -long],
    [half, long],
    [-half, long],
  ];
  const up: [number, number, number] = [0, 1, 0];
  const topCorners = corners.map(([a, l]) => mesh.vertex(place(a, l, boardTop), up, boardPixel(a, l)));
  mesh.quad(topCorners[0], topCorners[1], topCorners[2], topCorners[3], up);
  for (let k = 0; k < 4; k++) {
    const [a0, l0] = corners[k];
    const [a1, l1] = corners[(k + 1) % 4];
    const out = [(a0 + a1) / 2, (l0 + l1) / 2];
    const n: [number, number, number] = [across[0] * Math.sign(out[0]) + along[0] * Math.sign(out[1]), 0, across[1] * Math.sign(out[0]) + along[1] * Math.sign(out[1])];
    const quad = [place(a0, l0, top), place(a1, l1, top), place(a1, l1, boardTop), place(a0, l0, boardTop)].map((p) => mesh.vertex(p, n, EDGE_CELL));
    mesh.quad(quad[0], quad[1], quad[2], quad[3], n);
  }

  // The pieces: on the board at their points, a little off them and turned as a hand leaves them; the taken ones by
  // the board. Each letter is upright to its own side's player.
  const pieces = [
    ...GAME.map((piece) => {
      const [a, l] = boardPoint(piece.file, piece.rank);
      return { red: piece.red, kind: piece.kind, a, l, y: boardTop };
    }),
    ...TAKEN.map((piece) => {
      // To the right of whoever took it, by their end of the board.
      const side = piece.red ? -1 : 1;
      return { red: piece.red, kind: piece.kind, a: side * (half + piece.across), l: side * (piece.along - long), y: top + piece.under * CHESS.tall };
    }),
  ];
  pieces.forEach((piece, n) => {
    const a = piece.a + OFF * (2 * hash(n, 11) - 1);
    const l = piece.l + OFF * (2 * hash(n, 12) - 1);
    const turn = TURN * (2 * hash(n, 13) - 1);
    // The letter's up, across the board and along it: toward the far side from its own player.
    const facing = (piece.red ? 0 : Math.PI) + turn;
    const upA = Math.sin(facing);
    const upL = Math.cos(facing);
    const [cx, cz] = [pavilion.x + across[0] * a + along[0] * l, pavilion.z + across[1] * a + along[1] * l];
    // Round its side.
    const rings = PIECE_PROFILE.map(([radius, height], j) => {
      const before = PIECE_PROFILE[Math.max(j - 1, 0)];
      const after = PIECE_PROFILE[Math.min(j + 1, PIECE_PROFILE.length - 1)];
      const dr = after[0] - before[0];
      const dh = after[1] - before[1];
      const size = Math.hypot(dr, dh) || 1;
      const outward = dh / size;
      const upward = -dr / size;
      const ring: number[] = [];
      for (let i = 0; i < PIECE_SIDES; i++) {
        const angle = (i / PIECE_SIDES) * Math.PI * 2;
        const ox = Math.cos(angle);
        const oz = Math.sin(angle);
        ring.push(mesh.vertex([cx + ox * radius, piece.y + height, cz + oz * radius], [ox * outward, upward, oz * outward], SIDE_CELL));
      }
      return ring;
    });
    for (let j = 0; j + 1 < rings.length; j++) {
      for (let i = 0; i < PIECE_SIDES; i++) {
        const k = (i + 1) % PIECE_SIDES;
        const angle = ((i + 0.5) / PIECE_SIDES) * Math.PI * 2;
        mesh.quad(rings[j][i], rings[j][k], rings[j + 1][k], rings[j + 1][i], [Math.cos(angle), 0.3, Math.sin(angle)]);
      }
    }
    // Its face, a fan from the middle, painted with its letter.
    const [mx, my] = cellMiddle(piece.red, piece.kind);
    const perMetre = ((CELL / 2) * FACE_SHARE) / PIECE_PROFILE[PIECE_PROFILE.length - 1][0];
    const faceAt = (ox: number, oz: number, radius: number) => {
      // The point's place across and along the board from the piece's middle, and so in the letter's frame.
      const dA = (ox * across[0] + oz * across[1]) * radius;
      const dL = (ox * along[0] + oz * along[1]) * radius;
      const right = dA * upL - dL * upA;
      const upward = dA * upA + dL * upL;
      return [mx + right * perMetre, my - upward * perMetre] as [number, number];
    };
    const [faceRadius, faceHeight] = PIECE_PROFILE[PIECE_PROFILE.length - 1];
    const middle = mesh.vertex([cx, piece.y + faceHeight, cz], up, [mx, my]);
    const rim: number[] = [];
    for (let i = 0; i < PIECE_SIDES; i++) {
      const angle = (i / PIECE_SIDES) * Math.PI * 2;
      const ox = Math.cos(angle);
      const oz = Math.sin(angle);
      rim.push(mesh.vertex([cx + ox * faceRadius, piece.y + faceHeight, cz + oz * faceRadius], up, faceAt(ox, oz, faceRadius)));
    }
    for (let i = 0; i < PIECE_SIDES; i++) mesh.triangle(middle, rim[i], rim[(i + 1) % PIECE_SIDES], up);
  });
  return mesh.build();
}

export interface GateChess {
  /** The board and its pieces, in the gate's frame. */
  readonly mesh: THREE.Mesh;
  dispose(): void;
}

/** Builds the game on the table. */
export function createGateChess(): GateChess {
  const geometry = build();
  const canvas = paint();
  const texture = canvas ? new THREE.CanvasTexture<HTMLCanvasElement>(canvas) : null;
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
  }
  const material = new THREE.MeshStandardNodeMaterial({ map: texture, color: texture ? 0xffffff : 0xcfb183, roughness: 0.62, metalness: 0 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-chess";
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return {
    mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
      texture?.dispose();
    },
  };
}
