import * as THREE from "three/webgpu";
import { ENGRAVING, PLAZA } from "./gate";

/**
 * The engraved slab before the stairs (ENGRAVING in gate.ts): an upright slab of grey stone on a low base, with
 * the picture from the first screen of cadensun.com cut into its face: Caden sitting by the water at sunset, the
 * figure, the tree and the far shore cut deep, and the sky and the water as an engraver's level lines, wider where
 * the picture is darker. Under it, the name.
 *
 * The picture is a file, public/sim/zhangjiajie/engraving.webp, made from the photo by tools/engraving/engrave.py
 * already in the stone's grey and lit from the upper left as a carving is. The slab's other faces and its base
 * take the plain stone of the picture's margin.
 */

const PICTURE = "/sim/zhangjiajie/engraving.webp";
/** A spot of plain stone in the picture's margin, as texture coordinates. */
const PLAIN: readonly [number, number] = [0.02, 0.985];
/** The stone's grey until the picture has loaded, and where there is no page to load it (Node). */
const STONE = 0x99968f;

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
  const object = new THREE.Group();
  object.name = "gate-engraving";
  for (const mesh of [slab, plinth]) {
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
    },
  };
}
