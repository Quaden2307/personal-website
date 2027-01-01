import * as THREE from "three/webgpu";
import type { Scenery } from "./data";
import { readLevel } from "./data";

/** How far off each square steps down in detail, metres to its nearest edge: the near squares, those past the edge, and the far ones (always the one level). */
const STEPS: readonly (readonly number[])[] = [[620, 1700], [3400], []];
/** How much further off it must be to step down than to step back up, so that a square at the line does not flicker between the two. */
const SLACK = 40;

interface Square {
  box: THREE.Box3;
  steps: readonly number[];
  meshes: THREE.Mesh[];
  level: number;
}

/** The land as it is drawn: each square in the level of detail its distance asks for. */
export class Land {
  readonly group = new THREE.Group();
  private readonly squares: Square[] = [];
  private triangles = 0;

  constructor(scenery: Scenery, material: THREE.Material, shadows: boolean, private readonly stretch: number) {
    this.group.name = "land";
    for (const square of scenery.squares) {
      const meshes = square.levels.map((level, l) => {
        const { positions, normals, masks, indices } = readLevel(scenery, level);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(positions, 4, true));
        geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 4, true));
        geometry.setAttribute("light", new THREE.BufferAttribute(masks, 4, true));
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
        // The positions come out as shares of the most 16 bits hold.
        const scale = 32767 * square.unit;
        const half = square.size / 2 / scale;
        const [low, high] = [(level.low - scenery.level) / scale, (level.high - scenery.level) / scale];
        geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-half, low, -half), new THREE.Vector3(half, high, half));
        geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `land_${square.zone}_lod${l}`;
        mesh.position.set(square.x, scenery.level, square.z);
        mesh.scale.setScalar(scale);
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = shadows && square.zone < 2;
        mesh.receiveShadow = true;
        mesh.visible = false;
        this.triangles += level.corners / 3;
        this.group.add(mesh);
        return mesh;
      });
      const { low, high } = square.levels[0];
      const half = square.size / 2;
      this.squares.push({ box: new THREE.Box3(new THREE.Vector3(square.x - half, low, square.z - half), new THREE.Vector3(square.x + half, high, square.z + half)), steps: STEPS[square.zone], meshes, level: -1 });
    }
  }

  update(camera: THREE.Camera): void {
    for (const square of this.squares) {
      const away = square.box.distanceToPoint(camera.position);
      let level = 0;
      while (level < square.meshes.length - 1 && away > square.steps[level] * this.stretch + (square.level > level ? -SLACK : SLACK)) level++;
      if (level === square.level) continue;
      if (square.level >= 0) square.meshes[square.level].visible = false;
      square.meshes[level].visible = true;
      square.level = level;
    }
  }

  info() {
    return { landSquares: this.squares.length, landTriangles: this.triangles };
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const { meshes } of this.squares) for (const mesh of meshes) mesh.geometry.dispose();
  }
}
