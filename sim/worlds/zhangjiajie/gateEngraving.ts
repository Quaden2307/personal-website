import * as THREE from "three/webgpu";
import { ENGRAVING, INTRODUCTION, INTRODUCTION_SLAB, PLAZA } from "./gate";

/**
 * The engraved slab before the stairs (ENGRAVING in gate.ts): an upright slab of grey stone on a low base, with
 * the picture from the first screen of cadensun.com cut into its face: Caden sitting by the water at sunset, the
 * figure, the tree and the far shore cut deep, and the sky and the water as an engraver's level lines, wider where
 * the picture is darker. Under it, the name.
 *
 * The picture is a file, public/sim/zhangjiajie/engraving.webp, made from the photo by tools/engraving/engrave.py
 * already in the stone's grey and lit from the upper left as a carving is. The slab's other faces and its base
 * take the plain stone of the picture's margin.
 *
 * Beside it stands a second slab with the few lines about Caden from the same page cut into it (INTRODUCTION in
 * gate.ts). Its face is painted here on a canvas, in the same grey with the same border, each letter dark where it
 * is cut and light along its lower right edge, as the picture's cuts are lit.
 */

const PICTURE = "/sim/zhangjiajie/engraving.webp";
/** A spot of plain stone in the picture's margin, as texture coordinates. */
const PLAIN: readonly [number, number] = [0.02, 0.985];
/** The stone's grey until the picture has loaded, and where there is no page to load it (Node). */
const STONE = 0x99968f;

/** The lettered slab's canvas, pixels: the picture's size, so the two faces match. */
const PAGE = { width: 768, height: 1024, margin: 46 } as const;
const LETTERS = 'Georgia, "Times New Roman", "Liberation Serif", "DejaVu Serif", serif';

/** Paints the lettered slab's face, or returns null where there is no page to paint on (Node). */
function paintWords(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = PAGE.width;
  canvas.height = PAGE.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const { width, height, margin } = PAGE;
  // The stone: the picture's grey, mottled in large and speckled in small. The numbers come from a fixed seed.
  g.fillStyle = "#9b9891";
  g.fillRect(0, 0, width, height);
  let seed = 7;
  const random = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 90; i++) {
    const x = random() * width;
    const y = random() * height;
    const r = 30 + random() * 70;
    const blot = g.createRadialGradient(x, y, 0, x, y, r);
    const tone = random() < 0.5 ? "255, 255, 255" : "0, 0, 0";
    blot.addColorStop(0, `rgba(${tone}, 0.05)`);
    blot.addColorStop(1, `rgba(${tone}, 0)`);
    g.fillStyle = blot;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const pixels = g.getImageData(0, 0, width, height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const speck = (random() - 0.5) * 18;
    pixels.data[i] += speck;
    pixels.data[i + 1] += speck;
    pixels.data[i + 2] += speck;
  }
  g.putImageData(pixels, 0, 0);
  // Cut into it: first the light on the cut's far edge, then the dark of the cut itself.
  const cut = (draw: (dx: number, dy: number) => void): void => {
    g.fillStyle = g.strokeStyle = "rgba(255, 255, 255, 0.5)";
    draw(1.6, 1.6);
    g.fillStyle = g.strokeStyle = "rgba(20, 18, 16, 0.5)";
    draw(-1.2, -1.2);
    g.fillStyle = g.strokeStyle = "#5d5a55";
    draw(0, 0);
  };
  g.lineWidth = 5;
  cut((dx, dy) => g.strokeRect(margin - 12 + dx, margin - 12 + dy, width - 2 * margin + 24, height - 2 * margin + 24));
  // The lines, as large as lets them all fit inside the border, a gap between paragraphs.
  const inside = width - 2 * margin - 70;
  const room = height - 2 * margin - 90;
  let size = 78;
  let rows: string[] = [];
  for (; size > 20; size -= 2) {
    g.font = `700 ${size}px ${LETTERS}`;
    rows = [];
    for (const paragraph of INTRODUCTION) {
      let row = "";
      for (const word of paragraph.split(" ")) {
        const longer = row ? `${row} ${word}` : word;
        if (row && g.measureText(longer).width > inside) {
          rows.push(row);
          row = word;
        } else row = longer;
      }
      rows.push(row, "");
    }
    rows.pop();
    const tall = rows.reduce((sum, row) => sum + (row ? size * 1.34 : size * 0.7), 0);
    if (tall <= room) break;
  }
  g.textAlign = "center";
  g.textBaseline = "middle";
  const tall = rows.reduce((sum, row) => sum + (row ? size * 1.34 : size * 0.7), 0);
  let y = (height - tall) / 2 + size * 0.67;
  for (const row of rows) {
    if (row) cut((dx, dy) => g.fillText(row, width / 2 + dx, y + dy));
    y += row ? size * 1.34 : size * 0.7;
  }
  return canvas;
}

export interface GateEngraving {
  /** The slab and its base, in the gate's frame. */
  readonly object: THREE.Group;
  dispose(): void;
}

/** A box whose face toward +z takes the whole picture (if `pictured`), every other face plain stone. */
function box(width: number, height: number, depth: number, pictured: boolean): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  // BoxGeometry lays its faces out as +X, -X, +Y, -Y, +Z, -Z, four corners each.
  const uvs = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let v = 0; v < uvs.count; v++) {
    if (!pictured || Math.floor(v / 4) !== 4) uvs.setXY(v, PLAIN[0], PLAIN[1]);
  }
  return geometry;
}

export function createGateEngraving(): GateEngraving {
  const { x, z, halfWidth, half, height, base, foot } = ENGRAVING;
  const material = new THREE.MeshStandardNodeMaterial({ color: STONE, roughness: 0.9, metalness: 0 });
  let texture: THREE.Texture | null = null;
  let disposed = false;
  if (typeof document !== "undefined") {
    new THREE.TextureLoader().load(PICTURE, (loaded) => {
      if (disposed) {
        loaded.dispose();
        return;
      }
      texture = loaded;
      loaded.colorSpace = THREE.SRGBColorSpace;
      loaded.anisotropy = 8;
      material.map = loaded;
      material.color.set(0xffffff);
      material.needsUpdate = true;
    });
  }
  const slab = new THREE.Mesh(box(halfWidth * 2, height - base, half * 2, true), material);
  slab.name = "gate-engraving-slab";
  slab.position.set(x, PLAZA.y + base + (height - base) / 2, z);
  const plinth = new THREE.Mesh(box((halfWidth + foot) * 2, base, (half + foot) * 2, false), material);
  plinth.name = "gate-engraving-base";
  plinth.position.set(x, PLAZA.y + base / 2, z);
  // The lettered slab beside it, on a base of its own.
  const words = paintWords();
  const wordsTexture = words ? new THREE.CanvasTexture<HTMLCanvasElement>(words) : null;
  if (wordsTexture) {
    wordsTexture.colorSpace = THREE.SRGBColorSpace;
    wordsTexture.anisotropy = 8;
  }
  const wordsMaterial = new THREE.MeshStandardNodeMaterial({ map: wordsTexture, color: wordsTexture ? 0xffffff : STONE, roughness: 0.9, metalness: 0 });
  const lettered = new THREE.Mesh(slab.geometry, wordsMaterial);
  lettered.name = "gate-introduction-slab";
  lettered.position.copy(slab.position);
  lettered.position.x += INTRODUCTION_SLAB.beside;
  const letteredPlinth = new THREE.Mesh(plinth.geometry, wordsMaterial);
  letteredPlinth.name = "gate-introduction-base";
  letteredPlinth.position.copy(plinth.position);
  letteredPlinth.position.x += INTRODUCTION_SLAB.beside;
  const object = new THREE.Group();
  object.name = "gate-engraving";
  for (const mesh of [slab, plinth, lettered, letteredPlinth]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    object.add(mesh);
  }
  return {
    object,
    dispose() {
      disposed = true;
      slab.geometry.dispose();
      plinth.geometry.dispose();
      material.dispose();
      texture?.dispose();
      wordsMaterial.dispose();
      wordsTexture?.dispose();
    },
  };
}
