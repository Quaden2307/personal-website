import * as THREE from "three/webgpu";
import { abs, color, float, fract, fwidth, max, min, mix, positionWorld, smoothstep } from "three/tsl";
import type { CollisionField, SimContext, WorldFactory } from "../../core/types";
import { buildLayout, createCollision, SPAWN, TAPER, type GreyboxLayout } from "./layout";

type Scalar = THREE.Node<"float">;

/** 1 on a line of a grid with this spacing, 0 between lines, smoothed to about one pixel. */
function gridLine(coordinate: Scalar, spacing: number): Scalar {
  const scaled = coordinate.div(spacing);
  const pixels = fwidth(scaled);
  const toLine = abs(fract(scaled.sub(0.5)).sub(0.5)).div(pixels);
  // Lines closer together than a pixel would shimmer, so they fade out instead.
  const visible = float(1).sub(smoothstep(0.2, 0.7, pixels));
  return float(1).sub(min(toLine, 1)).mul(visible);
}

const SKY = 0xc9d6e0;

/**
 * Test valley: plain columns on a flat, gridded floor. It exists to tune how
 * the plane flies, so everything in it is a cue for speed, height or distance:
 * the floor grid is 50 m with heavier lines every 500 m, and the columns carry
 * a band every 25 m of height.
 */
const createWorld: WorldFactory = () => {
  let layout: GreyboxLayout | null = null;
  let collision: CollisionField | undefined;
  const owned: { dispose(): void }[] = [];
  const added: THREE.Object3D[] = [];
  let scene: THREE.Scene | null = null;

  return {
    id: "greybox",
    name: "Test valley",
    spawn: { position: [SPAWN.x, SPAWN.y, SPAWN.z], heading: 0 },
    bounds: { center: [0, 0], radius: 2600, ceiling: 900 },
    bookmarks: [
      { name: "spawn", position: [0, 290, 1640], target: [0, 200, 900], note: "The view just behind the starting point" },
      { name: "overview", position: [1500, 900, 2300], target: [0, 60, 0], note: "The whole valley from above" },
      { name: "between", position: [140, 110, 520], target: [-60, 130, -200], note: "Low down between the pillars" },
    ],

    get collision() {
      return collision;
    },

    async init(ctx: SimContext) {
      scene = ctx.scene;
      layout = buildLayout(ctx.rng("greybox/layout"));
      collision = createCollision(layout);

      ctx.renderer.toneMapping = THREE.NeutralToneMapping;
      scene.background = new THREE.Color(SKY);
      scene.fog = new THREE.Fog(SKY, 700, 6500);

      const sun = new THREE.DirectionalLight(0xffe3bd, 3.2);
      sun.position.set(-0.78, 0.36, 0.52);
      const sky = new THREE.HemisphereLight(0xc4d7ea, 0x6d655a, 1.4);
      scene.add(sun, sky);
      added.push(sun, sky);

      // Floor
      const floorMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
      const minor = max(gridLine(positionWorld.x, 50), gridLine(positionWorld.z, 50));
      const major = max(gridLine(positionWorld.x, 500), gridLine(positionWorld.z, 500));
      floorMaterial.colorNode = mix(mix(color(0x66735f), color(0x4c5848), minor.mul(0.7)), color(0x2c352d), major.mul(0.85));
      const floorGeometry = new THREE.PlaneGeometry(16000, 16000);
      floorGeometry.rotateX(-Math.PI / 2);
      const floor = new THREE.Mesh(floorGeometry, floorMaterial);
      scene.add(floor);
      added.push(floor);
      owned.push(floorGeometry, floorMaterial);

      // Pillars: one instanced mesh, scaled per pillar.
      const tint = ctx.rng("greybox/tint");
      const pillarMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
      const band = gridLine(positionWorld.y, 25);
      pillarMaterial.colorNode = mix(color(0xb5a892), color(0x6f6557), band.mul(0.75));
      // A unit frustum with its base on y = 0, scaled to each pillar's radius and height.
      const pillarGeometry = new THREE.CylinderGeometry(TAPER, 1, 1, 24, 1);
      pillarGeometry.translate(0, 0.5, 0);
      const pillars = new THREE.InstancedMesh(pillarGeometry, pillarMaterial, layout.pillars.length);
      // Tops: a darker cap, standing in for the trees that crown the real pillars.
      const capMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x56684a, roughness: 1, metalness: 0 });
      const capGeometry = new THREE.CylinderGeometry(1, 1, 1, 24, 1);
      capGeometry.translate(0, 0.5, 0);
      const caps = new THREE.InstancedMesh(capGeometry, capMaterial, layout.pillars.length);

      const matrix = new THREE.Matrix4();
      const shade = new THREE.Color();
      layout.pillars.forEach((pillar, index) => {
        matrix.makeScale(pillar.baseRadius, pillar.height, pillar.baseRadius).setPosition(pillar.x, 0, pillar.z);
        pillars.setMatrixAt(index, matrix);
        pillars.setColorAt(index, shade.setScalar(0.82 + 0.3 * tint()));
        matrix.makeScale(pillar.topRadius * 1.04, 7, pillar.topRadius * 1.04).setPosition(pillar.x, pillar.height - 1, pillar.z);
        caps.setMatrixAt(index, matrix);
      });
      pillars.instanceMatrix.needsUpdate = true;
      if (pillars.instanceColor) pillars.instanceColor.needsUpdate = true;
      caps.instanceMatrix.needsUpdate = true;
      // Instances are spread over the whole valley, so the meshes are never out of view as a whole.
      pillars.frustumCulled = false;
      caps.frustumCulled = false;
      scene.add(pillars, caps);
      added.push(pillars, caps);
      owned.push(pillarGeometry, pillarMaterial, capGeometry, capMaterial, pillars, caps);
    },

    update() {},

    debugInfo() {
      return { pillars: layout?.pillars.length ?? 0 };
    },

    dispose() {
      for (const object of added) object.removeFromParent();
      for (const item of owned) item.dispose();
      added.length = 0;
      owned.length = 0;
      if (scene) {
        scene.fog = null;
        scene.background = null;
      }
    },
  };
};

export default createWorld;
