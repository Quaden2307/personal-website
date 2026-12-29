import * as THREE from "three/webgpu";
import { FLOOR, PASSAGE, PLAQUE } from "./gate";

/**
 * The name board over the arch (PLAQUE in gate.ts), as a Chinese gate carries its name over its opening: a dark
 * lacquered board in a gold frame with a red line inside it, and the place's name on it in gold letters. It faces
 * the plaza and the stairs, hung on the mountain's front above the arch's crown, and is thick enough to stand out
 * of the uneven rock.
 *
 * The sun sets behind the arch, so the board's face is in the mountain's shade: its gold gives off a little light
 * of its own, as gilt does in the glow off the plaza, so that the name reads from the foot of the stairs.
 *
 * The face is painted on a canvas; the board's other sides take the dark of the board from a plain spot of it.
 */

const CANVAS = { width: 2048, height: 512 } as const;
const PAINT = { board: "#14110f", gold: "#e9b949", goldDeep: "#b98a2c", red: "#9d1b22" } as const;
const LETTERS = '"Songti SC", "Noto Serif CJK SC", Georgia, "Times New Roman", "Liberation Serif", "DejaVu Serif", serif';
/** How much of its own colour the board gives off, so that the gold reads in the shade. */
const GLOW = 0.55;

/** Paints the board's face, or returns null where there is no page to paint on (Node). */
function paint(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS.width;
  canvas.height = CANVAS.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const { width, height } = CANVAS;
  // The frame: gold to the edge, a red line, and the dark board inside.
  const gold = g.createLinearGradient(0, 0, 0, height);
  gold.addColorStop(0, PAINT.gold);
  gold.addColorStop(1, PAINT.goldDeep);
  g.fillStyle = gold;
  g.fillRect(0, 0, width, height);
  g.fillStyle = PAINT.red;
  g.fillRect(34, 34, width - 68, height - 68);
  g.fillStyle = PAINT.board;
  g.fillRect(48, 48, width - 96, height - 96);
  // The name, as large as fits the board, with a little dark under it as carved letters have.
  g.textAlign = "center";
  g.textBaseline = "middle";
  let size = 300;
  do {
    size -= 6;
    g.font = `700 ${size}px ${LETTERS}`;
  } while (size > 60 && g.measureText(PLAQUE.text).width > width - 260);
  g.fillStyle = "rgba(0, 0, 0, 0.7)";
  g.fillText(PLAQUE.text, width / 2 + 5, height / 2 + 13);
  g.fillStyle = gold;
  g.fillText(PLAQUE.text, width / 2, height / 2 + 6);
  return canvas;
}

export interface GatePlaque {
  /** The board, in the gate's frame. */
  readonly mesh: THREE.Mesh;
  dispose(): void;
}

export function createGatePlaque(): GatePlaque {
  const depth = PLAQUE.deep;
  const geometry = new THREE.BoxGeometry(PLAQUE.width, PLAQUE.height, depth);
  // BoxGeometry lays its faces out as +X, -X, +Y, -Y, +Z, -Z, four corners each: the face toward the plaza (+Z)
  // takes the whole painting, and the rest a spot of the dark board, as the sides of a thick lacquered plank.
  const uvs = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let v = 0; v < uvs.count; v++) {
    if (Math.floor(v / 4) !== 4) uvs.setXY(v, 0.032, 0.5);
  }
  const canvas = paint();
  const texture = canvas ? new THREE.CanvasTexture<HTMLCanvasElement>(canvas) : null;
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
  }
  const material = new THREE.MeshStandardNodeMaterial({
    map: texture,
    emissiveMap: texture,
    emissive: texture ? 0xffffff : 0x000000,
    emissiveIntensity: GLOW,
    color: texture ? 0xffffff : 0x14110f,
    roughness: 0.45,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-plaque";
  const crown = FLOOR.y + PASSAGE.wall + PASSAGE.top;
  mesh.position.set(0, crown + PLAQUE.over + PLAQUE.height / 2, PLAQUE.front - depth / 2);
  // Leaning forward: its top comes out toward the plaza.
  mesh.rotation.x = PLAQUE.lean;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return {
    mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
      texture?.dispose();
    },
  };
}
