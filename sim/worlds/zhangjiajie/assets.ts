import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import type { SimContext } from "../../core/types";
import type { CollisionInfo } from "./collision";

/** One baked pillar shape, as listed in world.json. */
export interface ShapeInfo {
  id: string;
  kind: string;
  height: number;
  radius: number;
  skirtTop: number;
  rockLods: number;
  canopyLods: number;
  sites: { offset: number; count: number };
  /** Ground chunks only (kind "chunk"): [minX, minY, minZ, maxX, maxY, maxZ] in world space. */
  box?: number[];
  /** Ground chunks only: stretches the distances at which the chunk steps down in detail. */
  lodScale?: number;
  /** Where the shape's collision data lies in collision.bin. Missing from bakes made before there was any. */
  collision?: CollisionInfo;
}

/** world.json, written by tools/worldgen. */
export interface WorldData {
  seed: number;
  quality: string;
  viewpoint: { x: number; z: number; ground: number };
  shapes: ShapeInfo[];
  /** [shape index, x, y, z, turn, scale, vertical scale, tint] per pillar. */
  instances: number[][];
  counts: Record<string, number>;
}

/** A baked mesh and the transform that turns its quantized positions back into metres. */
export interface BakedMesh {
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  triangles: number;
}

export interface WorldAssets {
  data: WorldData;
  /** Meshes by name: rock_<shape>_lod<n>, canopy_<shape>_lod<n>, ground. */
  meshes: Map<string, BakedMesh>;
  /** collision.bin, unpacked, or null if it could not be loaded (the world is then flown without collisions). */
  collision: Uint8Array | null;
  dispose(): void;
}

async function loadMeshes(loader: GLTFLoader, url: string, into: Map<string, BakedMesh>): Promise<void> {
  const gltf = await loader.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry;
    into.set(mesh.name, { geometry, matrix: mesh.matrixWorld.clone(), triangles: (geometry.index?.count ?? 0) / 3 });
    // The loader's own materials are not used: the world supplies its own.
    const material = mesh.material;
    for (const item of Array.isArray(material) ? material : [material]) item.dispose();
  });
}

export async function loadWorldAssets(ctx: SimContext): Promise<WorldAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const meshes = new Map<string, BakedMesh>();

  const response = await fetch(ctx.assetUrl("zhangjiajie/world.json"));
  if (!response.ok) throw new Error(`Could not load the Zhangjiajie layout (${response.status}).`);
  const data = (await response.json()) as WorldData;
  ctx.reportProgress(0.1, "Loading the pillars");

  // The collision data comes down alongside the meshes: the flight needs it from the first second.
  const collision = loadCollision(ctx.assetUrl("zhangjiajie/collision.bin"));
  await loadMeshes(loader, ctx.assetUrl("zhangjiajie/pillars.glb"), meshes);
  ctx.reportProgress(0.7, "Loading the valley");
  await loadMeshes(loader, ctx.assetUrl("zhangjiajie/ground.glb"), meshes);
  ctx.reportProgress(0.85, "Raising the mist");

  return {
    data,
    meshes,
    collision: await collision,
    dispose() {
      for (const mesh of meshes.values()) mesh.geometry.dispose();
      meshes.clear();
    },
  };
}

/**
 * Fetches collision.bin and unpacks it. The bake gzips the file; a server may already have
 * unpacked it on the way, so it is only unpacked if it still starts with gzip's signature.
 * A missing or broken file is reported and leaves the world without collisions, rather than
 * stopping it from loading.
 */
async function loadCollision(url: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`status ${response.status}`);
    const packed = await response.arrayBuffer();
    const head = new Uint8Array(packed, 0, Math.min(2, packed.byteLength));
    if (head[0] !== 0x1f || head[1] !== 0x8b) return new Uint8Array(packed);
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (error) {
    console.warn(`Zhangjiajie: could not load the collision data (${(error as Error).message}); flying without collisions.`);
    return null;
  }
}
