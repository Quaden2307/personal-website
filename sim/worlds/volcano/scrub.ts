import * as THREE from "three/webgpu";
import { boulder, crown, merge, type Kind } from "../canyon/plants";

/** A charred trunk with a few stubs of branches, its foot in the ground: about two metres for a size of one. */
function snag(): THREE.BufferGeometry {
  const limbs = [
    // foot, length, thickness at the foot and at the end, lean, and the way it leans
    [[0, -0.1, 0], 2.1, 0.11, 0.035, 0.09, 0.4],
    [[0.03, 0.85, 0.02], 0.8, 0.05, 0.015, 0.85, 1.1],
    [[0.05, 1.15, 0.03], 0.62, 0.042, 0.012, 1.0, 3.6],
    [[0.09, 1.5, 0.05], 0.45, 0.03, 0.01, 0.75, 5.3],
  ] as const;
  return merge(limbs.map(([[x, y, z], length, wide, thin, lean, way]) => {
    const limb = new THREE.CylinderGeometry(thin, wide, length, 5, 1).deleteAttribute("uv");
    return limb.translate(0, length / 2, 0).rotateZ(-lean).rotateY(way).translate(x, y, z);
  }));
}

/** What stands and lies on the volcano, in the places the scenery keeps for junipers, sage and boulders (THINGS in ../canyon/data.ts). */
export const KINDS: readonly Kind[] = [
  { thing: "juniper", from: 0, to: 900, shape: snag, low: [0.02, 0.018, 0.018], high: [0.075, 0.066, 0.062], casts: true },
  { thing: "sage", from: 0, to: 620, shape: () => crown([[0, 0.3, 0, 0.55], [0.45, 0.24, 0.2, 0.42], [-0.3, 0.26, 0.34, 0.45], [0.05, 0.22, -0.45, 0.4]], 1, false, 0.5), low: [0.03, 0.042, 0.014], high: [0.15, 0.17, 0.05], casts: true },
  { thing: "boulder", from: 0, to: 700, shape: boulder, low: [0.04, 0.037, 0.04], high: [0.17, 0.15, 0.145], casts: true },
];
