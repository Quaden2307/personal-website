/**
 * The faces the walker can wear (sim/walk/avatar.ts), drawn as Roblox's faces are: black marks painted on the front
 * of the head. Each is a few shapes in the face's own units, which are degrees round the head from the middle of the
 * face (x across it, positive to the viewer's right, y down it), so that the same shapes draw the face on the head
 * (`drawFace`, onto the canvas the walker's head wears in sim/walk/walker.ts) and on the avatar editor's tiles
 * (components/sim/AvatarEditor.tsx, as SVG). "dots" is the gate's own two dots, which the head has as small balls
 * instead (sim/walk/figure.ts); its shapes here are for the tile.
 *
 * Plain data and canvas drawing: it imports nothing at run time.
 */
import type { FaceId } from "./avatar";

/** One shape of a face: filled or stroked, in the face's units. */
export type FacePart =
  | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number; fill: string }
  | { kind: "rect"; x: number; y: number; width: number; height: number; r: number; fill: string }
  | { kind: "path"; d: string; fill?: string; stroke?: string; width?: number; opacity?: number };

/**
 * The part of the head the face is painted on, in the face's units: from 55 degrees to the viewer's left of the
 * middle to 55 to their right, and from 50 degrees above the middle of the face to 45 below it.
 */
export const FACE_BOX = { left: -55, top: -50, width: 110, height: 95 } as const;

const INK = "#0b0b0d";
const MOUTH = "#2a1212";
const TONGUE = "#d9534f";
const SHINE = "#ffffff";
/** How thick a drawn line is (degrees): a mouth, a closed eye, a brow. */
const LINE = 3.6;

export const FACE_PARTS: Readonly<Record<FaceId, readonly FacePart[]>> = {
  // The gate's own: a round black dot for each eye, as small as the balls on the head.
  dots: [
    { kind: "ellipse", cx: -20, cy: -7, rx: 6.2, ry: 6.2, fill: INK },
    { kind: "ellipse", cx: 20, cy: -7, rx: 6.2, ry: 6.2, fill: INK },
  ],
  // Roblox's own default face: two tall black eyes and a thin smile.
  smile: [
    { kind: "ellipse", cx: -15, cy: -8, rx: 4.2, ry: 7.5, fill: INK },
    { kind: "ellipse", cx: 15, cy: -8, rx: 4.2, ry: 7.5, fill: INK },
    { kind: "path", d: "M -18 9 Q 0 27 18 9", stroke: INK, width: LINE },
  ],
  // Eyes shut tight with joy, and a grin wide open.
  happy: [
    { kind: "path", d: "M -24 -5 Q -16 -17 -8 -5", stroke: INK, width: LINE },
    { kind: "path", d: "M 8 -5 Q 16 -17 24 -5", stroke: INK, width: LINE },
    { kind: "path", d: "M -17 6 Q 0 9 17 6 Q 14 25 0 25 Q -14 25 -17 6 Z", fill: MOUTH },
    { kind: "path", d: "M -8.5 19.5 Q 0 13.5 8.5 19.5 Q 6 24.6 0 24.6 Q -6 24.6 -8.5 19.5 Z", fill: TONGUE },
  ],
  // One eye open, one shut, and a smile up one side.
  wink: [
    { kind: "ellipse", cx: -15, cy: -8, rx: 4.2, ry: 7.5, fill: INK },
    { kind: "path", d: "M 8.5 -6 Q 15 -13 21.5 -6", stroke: INK, width: LINE },
    { kind: "path", d: "M -14 10 Q 2 22 17 6", stroke: INK, width: LINE },
  ],
  // Dark glasses and a smirk.
  cool: [
    { kind: "rect", x: -29, y: -15, width: 21, height: 13, r: 5, fill: INK },
    { kind: "rect", x: 8, y: -15, width: 21, height: 13, r: 5, fill: INK },
    { kind: "path", d: "M -9 -11 Q 0 -14.5 9 -11", stroke: INK, width: 2.6 },
    { kind: "path", d: "M -25 -12 L -19 -12", stroke: SHINE, width: 1.6, opacity: 0.55 },
    { kind: "path", d: "M 12 -12 L 18 -12", stroke: SHINE, width: 1.6, opacity: 0.55 },
    { kind: "path", d: "M -10 12 Q 4 18 14 8", stroke: INK, width: LINE },
  ],
  // Round eyes, brows raised, and a mouth fallen open.
  surprised: [
    { kind: "path", d: "M -21 -21 Q -15 -26 -9 -21", stroke: INK, width: 2.6 },
    { kind: "path", d: "M 9 -21 Q 15 -26 21 -21", stroke: INK, width: 2.6 },
    { kind: "ellipse", cx: -15, cy: -8, rx: 6.5, ry: 6.5, fill: INK },
    { kind: "ellipse", cx: 15, cy: -8, rx: 6.5, ry: 6.5, fill: INK },
    { kind: "ellipse", cx: -13, cy: -10.5, rx: 2, ry: 2, fill: SHINE },
    { kind: "ellipse", cx: 17, cy: -10.5, rx: 2, ry: 2, fill: SHINE },
    { kind: "ellipse", cx: 0, cy: 14, rx: 5, ry: 6.5, fill: MOUTH },
  ],
};

/**
 * Paints face `face` over the whole of a `width` by `height` canvas, which stands for FACE_BOX: the walker's head
 * wears it stretched round its front, a degree of the box to a degree of the head (sim/walk/walker.ts). The rest of
 * the canvas is left see-through.
 */
export function drawFace(context: CanvasRenderingContext2D, face: FaceId, width: number, height: number): void {
  context.save();
  context.clearRect(0, 0, width, height);
  context.setTransform(width / FACE_BOX.width, 0, 0, height / FACE_BOX.height, (-FACE_BOX.left * width) / FACE_BOX.width, (-FACE_BOX.top * height) / FACE_BOX.height);
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const part of FACE_PARTS[face]) {
    context.globalAlpha = part.kind === "path" ? (part.opacity ?? 1) : 1;
    if (part.kind === "ellipse") {
      context.beginPath();
      context.ellipse(part.cx, part.cy, part.rx, part.ry, 0, 0, Math.PI * 2);
      context.fillStyle = part.fill;
      context.fill();
    } else if (part.kind === "rect") {
      context.beginPath();
      context.roundRect(part.x, part.y, part.width, part.height, part.r);
      context.fillStyle = part.fill;
      context.fill();
    } else {
      const path = new Path2D(part.d);
      if (part.fill) {
        context.fillStyle = part.fill;
        context.fill(path);
      }
      if (part.stroke) {
        context.strokeStyle = part.stroke;
        context.lineWidth = part.width ?? LINE;
        context.stroke(path);
      }
    }
  }
  context.restore();
}
