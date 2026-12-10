import * as THREE from "three/webgpu";
import { boardWay, PLAZA, SIGN_BOARDS, SIGNPOST, SIGNPOST_FOOT } from "./gate";
import { groundShadow, ShadowBuilder, type Caster, type GateLight, type Point } from "./gateMasonry";

/**
 * The signpost near the foot of the stairs (SIGNPOST and SIGN_BOARDS in gate.ts), as every Chinese scenic area has
 * them: a dark post in a stone foot, and boards painted the brown of tourist signs, each lettered in white with a
 * place's name in Chinese over its name in English, and cut to a point at the end that points the way. Both faces of
 * a board are painted, so that it reads from either side.
 *
 * The boards' faces are painted on a canvas, one band of it each, with plain cells of the post's colour, the board's
 * brown and the stone's grey for everything else; the post, its foot and the boards are one mesh. Their shadows on the
 * paving are drawn, as the cart's are.
 */

/**
 * The canvas, pixels. Each board's face is painted twice, side by side: once with its point on the left, as the face
 * that has the point on the viewer's left is seen, and once with its point on the right for the other face, so that
 * both read the right way round. Below the bands are wide plain cells, so that they keep their colour in the
 * texture's smallest mip levels.
 */
const CANVAS = { width: 2048, height: 1024 } as const;
const COLUMN = 1024;
const BAND = { height: 296, gap: 16 } as const;
const CELLS_Y = 936;
const CELL = { width: 256, height: 88 } as const;
const POST_CELL = 0;
const BROWN_CELL = 1;
const STONE_CELL = 2;

/** Colours, as CSS: the brown of the boards, their lettering and border, the post, the stone of its foot. */
const PAINT = { brown: "#5b3920", white: "#f6f1e6", post: "#2d2621", stone: "#8f8b84" } as const;
const FACE = '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Zen Hei", sans-serif';
const LATIN = '"Helvetica Neue", "Arial", "Liberation Sans", sans-serif';

/** The point at a board's far end: how far back from its tip the board is cut to it, metres. */
const TIP = 0.13;
/** The stone foot the post stands in, how tall; the cap on the post's top, how far it overhangs and how tall. */
const FOOT_TALL = 0.1;
const CAP = { over: 0.012, tall: 0.04 } as const;

/** Paints the boards' faces and the plain cells, or returns null where there is no page to paint on (Node). */
function paint(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS.width;
  canvas.height = CANVAS.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = PAINT.brown;
  g.fillRect(0, 0, CANVAS.width, CANVAS.height);
  // Of the board's length, the last TIP is its point: the lettering is set in the rest, and the border follows the
  // point round.
  const square = (1 - TIP / SIGNPOST.length) * COLUMN;
  const inset = 16;
  SIGN_BOARDS.forEach((board, k) => {
    const top = k * (BAND.height + BAND.gap);
    const bottom = top + BAND.height;
    const middle = top + BAND.height / 2;
    for (const pointLeft of [true, false]) {
      // Across the column from its post end: x(0) is the post's end of the band, x(COLUMN) its point.
      const left = pointLeft ? 0 : COLUMN;
      const x = (fromPost: number): number => (pointLeft ? left + COLUMN - fromPost : left + fromPost);
      g.strokeStyle = PAINT.white;
      g.lineWidth = 6;
      g.lineJoin = "miter";
      g.beginPath();
      g.moveTo(x(inset), top + inset);
      g.lineTo(x(square - inset * 0.6), top + inset);
      g.lineTo(x(COLUMN - inset * 2.2), middle);
      g.lineTo(x(square - inset * 0.6), bottom - inset);
      g.lineTo(x(inset), bottom - inset);
      g.closePath();
      g.stroke();
      const centre = x(square / 2);
      g.fillStyle = PAINT.white;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `bold 118px ${FACE}`;
      g.fillText(board.chinese, centre, top + BAND.height * 0.4);
      g.font = `500 54px ${LATIN}`;
      g.fillText(board.english, centre, top + BAND.height * 0.76);
    }
    // Weather: a little dust down the faces, darker toward their feet.
    const dust = g.createLinearGradient(0, top, 0, bottom);
    dust.addColorStop(0, "rgba(30, 20, 10, 0)");
    dust.addColorStop(1, "rgba(30, 20, 10, 0.18)");
    g.fillStyle = dust;
    g.fillRect(0, top, CANVAS.width, BAND.height);
  });
  [PAINT.post, PAINT.brown, PAINT.stone].forEach((colour, i) => {
    g.fillStyle = colour;
    g.fillRect(i * CELL.width, CELLS_Y, CELL.width, CELL.height);
  });
  return canvas;
}

/** A point on the canvas, pixels, as texture coordinates. */
const uv = (x: number, y: number): [number, number] => [x / CANVAS.width, 1 - y / CANVAS.height];
/** The middle of a plain cell, as texture coordinates. */
const cell = (i: number): [number, number] => uv((i + 0.5) * CELL.width, CELLS_Y + CELL.height / 2);

class Mesh {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];

  /** A flat face through `corners` (three or more, going round it), looking `n`, with texture coordinates for each. */
  face(corners: readonly Point[], n: Point, coords: readonly (readonly [number, number])[]): void {
    const first = this.positions.length / 3;
    corners.forEach((p, k) => {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(n[0], n[1], n[2]);
      this.uvs.push(coords[k][0], coords[k][1]);
    });
    const [a, b, c] = corners;
    const cross = [
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ];
    const forward = cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] >= 0;
    for (let k = 1; k + 1 < corners.length; k++) {
      if (forward) this.indices.push(first, first + k, first + k + 1);
      else this.indices.push(first, first + k + 1, first + k);
    }
  }

  /** A box square to the gate's frame, all one plain cell. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, colour: number): void {
    const c = cell(colour);
    const all = [c, c, c, c];
    this.face([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, -1], all);
    this.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], all);
    this.face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], all);
    this.face([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [1, 0, 0], all);
    this.face([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0], all);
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

/** The post in its foot, its cap, and the boards, in the gate's frame. */
function build(): THREE.BufferGeometry {
  const mesh = new Mesh();
  const { x, z, half } = SIGNPOST;
  const y = PLAZA.y;
  mesh.box(x - SIGNPOST_FOOT, y, z - SIGNPOST_FOOT, x + SIGNPOST_FOOT, y + FOOT_TALL, z + SIGNPOST_FOOT, STONE_CELL);
  mesh.box(x - half, y + FOOT_TALL, z - half, x + half, y + SIGNPOST.top, z + half, POST_CELL);
  // A low pyramid capping the post.
  const capHalf = half + CAP.over;
  const capFoot = y + SIGNPOST.top;
  const capTip: Point = [x, capFoot + CAP.tall, z];
  const c = cell(POST_CELL);
  const corners: Point[] = [
    [x - capHalf, capFoot, z - capHalf],
    [x + capHalf, capFoot, z - capHalf],
    [x + capHalf, capFoot, z + capHalf],
    [x - capHalf, capFoot, z + capHalf],
  ];
  for (let k = 0; k < 4; k++) {
    const a = corners[k];
    const b = corners[(k + 1) % 4];
    const out: Point = [(a[0] + b[0]) / 2 - x, CAP.tall, (a[2] + b[2]) / 2 - z];
    const length = Math.hypot(out[0], out[1], out[2]);
    mesh.face([a, b, capTip], [out[0] / length, out[1] / length, out[2] / length], [c, c, c]);
  }
  mesh.face([corners[3], corners[2], corners[1], corners[0]], [0, -1, 0], [c, c, c, c]);

  // The boards: each from the post's face out along its way, cut to a point at its far end.
  SIGN_BOARDS.forEach((board, k) => {
    const [wx, wz] = boardWay(board);
    // Across the board, to its right as it points.
    const ax = -wz;
    const az = wx;
    const at = (along: number, across: number, up: number): Point => [x + wx * along + ax * across, y + up, z + wz * along + az * across];
    const near = half;
    const square = half + SIGNPOST.length - TIP;
    const far = half + SIGNPOST.length;
    const low = board.under;
    const high = board.under + SIGNPOST.tall;
    const middle = (low + high) / 2;
    const t = SIGNPOST.thick / 2;
    // The face's outline, from the post round by the point: along it and up it.
    const outline: [number, number][] = [
      [near, low],
      [square, low],
      [far, middle],
      [square, high],
      [near, high],
    ];
    const top = k * (BAND.height + BAND.gap);
    for (const side of [-1, 1]) {
      // Seen from its left (side -1) a board has its point on the viewer's left, and that face takes the band painted
      // with the point on the left; seen from its right the point is on the viewer's right, and the face takes the
      // band beside it, painted the other way round.
      const coords = (along: number, up: number): [number, number] => {
        const fromPost = (along - near) / SIGNPOST.length;
        const x = side < 0 ? (1 - fromPost) * COLUMN : COLUMN + fromPost * COLUMN;
        return uv(x, top + (1 - (up - low) / SIGNPOST.tall) * BAND.height);
      };
      mesh.face(
        outline.map(([along, up]) => at(along, side * t, up)),
        [ax * side, 0, az * side],
        outline.map(([along, up]) => coords(along, up)),
      );
    }
    // Its edges, in the board's brown.
    const brown = cell(BROWN_CELL);
    for (let e = 0; e < outline.length; e++) {
      const [a0, u0] = outline[e];
      const [a1, u1] = outline[(e + 1) % outline.length];
      // Square to the edge, outward from the face's middle.
      const ex = a1 - a0;
      const ey = u1 - u0;
      const length = Math.hypot(ex, ey) || 1;
      let nAlong = ey / length;
      let nUp = -ex / length;
      const centreAlong = (near + square) / 2;
      if (nAlong * ((a0 + a1) / 2 - centreAlong) + nUp * ((u0 + u1) / 2 - middle) < 0) {
        nAlong = -nAlong;
        nUp = -nUp;
      }
      const n: Point = [wx * nAlong, nUp, wz * nAlong];
      mesh.face([at(a0, -t, u0), at(a1, -t, u1), at(a1, t, u1), at(a0, t, u0)], n, [brown, brown, brown, brown]);
    }
  });
  return mesh.build();
}

/** The signpost's shadow on the paving: its foot, its post and its boards. */
function buildShadow(light: GateLight): THREE.BufferGeometry {
  const shadows = new ShadowBuilder();
  const { x, z, half } = SIGNPOST;
  const casters: Caster[] = [
    { x, z, low: 0, high: FOOT_TALL, along: [1, 0], half: SIGNPOST_FOOT, depth: SIGNPOST_FOOT },
    { x, z, low: FOOT_TALL, high: SIGNPOST.top + CAP.tall, along: [1, 0], half, depth: half },
    ...SIGN_BOARDS.map((board): Caster => {
      const [wx, wz] = boardWay(board);
      const out = half + SIGNPOST.length / 2;
      return { x: x + wx * out, z: z + wz * out, low: board.under, high: board.under + SIGNPOST.tall, along: [wx, wz], half: SIGNPOST.length / 2, depth: SIGNPOST.thick / 2 };
    }),
  ];
  groundShadow(shadows, light, PLAZA.y, casters);
  return shadows.build();
}

export interface GateSignpost {
  /** The post and its boards, and their shadow drawn on the paving, in the gate's frame. */
  readonly mesh: THREE.Mesh;
  readonly shadow: THREE.BufferGeometry;
  dispose(): void;
}

/** Builds the signpost; `light` is toward the scenery's light in the gate's frame, for its shadow. */
export function createGateSignpost(light: GateLight): GateSignpost {
  const geometry = build();
  const shadow = buildShadow(light);
  const canvas = paint();
  const texture = canvas ? new THREE.CanvasTexture<HTMLCanvasElement>(canvas) : null;
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
  }
  const material = new THREE.MeshStandardNodeMaterial({ map: texture, color: texture ? 0xffffff : 0x5b3920, roughness: 0.6, metalness: 0 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-signpost";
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
