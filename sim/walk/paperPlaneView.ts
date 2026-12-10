/**
 * The paper planes the walker has thrown, as they are drawn (paperPlane.ts flies them): the same white dart as the
 * one in the walker's hand, lit as the spot each is in is lit (WalkToPlane.light: in the gold of the passage under
 * the mountain, in the open sun beyond it), fading away at the end, and with a shadow on the floor while it is low
 * over it or lying on it, darkened toward the colour of shade as the walker's own shadow is (walker.ts).
 *
 * All of them are drawn at once, as one instanced mesh for the planes and one for their shadows, so that a dozen
 * planes cost two draws and never a new shader.
 *
 * The planes drawn last are kept on the scene's object named "paper planes" as `userData.planes` (PaperPlane: where
 * each is in the world and how fast it goes, whether it flies or lies still and for how long), for a world to read:
 * the gate's pigeons and macaques take fright at a plane that comes near.
 */
import * as THREE from "three/webgpu";
import { float, instancedDynamicBufferAttribute, length, materialColor, mix, smoothstep, uniform, uv, vec3 } from "three/tsl";
import type { WalkLight, WalkToPlane } from "../core/types";
import { PAPER_PLANE, type PaperPlane } from "./paperPlane";
import { createPaperPlaneGeometry, PAPER_COLOUR, PAPER_ROUGHNESS } from "./toolModels";

/** A plane higher than this over the floor under it casts no shadow on it (m). */
const SHADOW_HIGH = 1.6;
/** How dark a plane's shadow is cast in full sun right under it, and how dark the patch where it lies on the floor. */
const SHADOW_DARK = 0.55;
const CONTACT_DARK = 0.35;
/** The shadow's size: a little larger than the dart, which it softens out from (m). */
const SHADOW_LENGTH = 0.36;
const SHADOW_WIDTH = 0.24;
/** The furthest a shadow is cast along the floor from under its plane (m), with the sun low. */
const SHADOW_FURTHEST = 2.5;

export class PaperPlaneView {
  readonly object = new THREE.Group();
  private readonly planes: THREE.InstancedMesh;
  private readonly shadows: THREE.InstancedMesh;
  /** Per plane: the share of the sky's light on it and the light from every side (WalkLight), and how much of it shows. */
  private readonly lit: THREE.InstancedBufferAttribute;
  private readonly shown: THREE.InstancedBufferAttribute;
  /** Per shadow: how dark it is. */
  private readonly dark: THREE.InstancedBufferAttribute;
  private readonly shadeTint = uniform(new THREE.Color(0.42, 0.46, 0.56));
  private readonly lightHere: WalkLight = { sky: 1, glow: [0, 0, 0] };
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly scale = new THREE.Vector3(1, 1, 1);
  /**
   * The two meshes not yet drawn once. Until they have been, one plane and one shadow shrunk to nothing are drawn,
   * so that the renderer makes their shaders as the visit starts and not at the first throw.
   */
  private readonly unready = new Set<THREE.Object3D>();

  constructor(
    scene: THREE.Scene,
    private readonly route: WalkToPlane,
  ) {
    const most = PAPER_PLANE.most;
    this.object.name = "paper planes";

    this.lit = new THREE.InstancedBufferAttribute(new Float32Array(most * 4).fill(1), 4);
    this.lit.setUsage(THREE.DynamicDrawUsage);
    this.shown = new THREE.InstancedBufferAttribute(new Float32Array(most).fill(1), 1);
    this.shown.setUsage(THREE.DynamicDrawUsage);
    const material = new THREE.MeshStandardNodeMaterial({ color: PAPER_COLOUR, roughness: PAPER_ROUGHNESS, metalness: 0, side: THREE.DoubleSide, transparent: true, vertexColors: true });
    const lit = instancedDynamicBufferAttribute<"vec4">(this.lit, "vec4");
    material.aoNode = lit.x;
    material.emissiveNode = materialColor.mul(lit.yzw);
    material.opacityNode = instancedDynamicBufferAttribute<"float">(this.shown, "float");
    this.planes = new THREE.InstancedMesh(createPaperPlaneGeometry(), material, most);
    this.planes.name = "paper planes thrown";
    this.planes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.planes.frustumCulled = false;
    this.planes.receiveShadow = true;
    this.planes.count = 0;

    this.dark = new THREE.InstancedBufferAttribute(new Float32Array(most), 1);
    this.dark.setUsage(THREE.DynamicDrawUsage);
    const shadowGeometry = new THREE.PlaneGeometry(1, 1);
    shadowGeometry.rotateX(-Math.PI / 2);
    this.shadows = new THREE.InstancedMesh(shadowGeometry, this.createShadowMaterial(), most);
    this.shadows.name = "paper plane shadows";
    this.shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shadows.frustumCulled = false;
    this.shadows.renderOrder = 1;
    this.shadows.count = 0;

    this.object.add(this.planes, this.shadows);
    scene.add(this.object);
    for (const mesh of [this.planes, this.shadows]) {
      this.unready.add(mesh);
      mesh.onAfterRender = () => {
        this.unready.delete(mesh);
        // Back to the do-nothing callback every object inherits.
        Reflect.deleteProperty(mesh, "onAfterRender");
      };
    }
  }

  /**
   * Draws `planes` where they are now. `toSun` points toward the sun (a unit vector) and `shade` is the colour shade
   * takes on, both as the walker's own shadow has them (Walker.sunDirection, Walker.shadeColour).
   */
  update(planes: readonly PaperPlane[], toSun: Readonly<THREE.Vector3>, shade: Readonly<THREE.Color>): void {
    this.object.userData.planes = planes;
    this.shadeTint.value.copy(shade);
    let count = Math.min(planes.length, PAPER_PLANE.most);
    let shadows = 0;
    for (let i = 0; i < count; i++) {
      const plane = planes[i];
      this.euler.set(plane.pitch, plane.heading, -plane.roll, "YXZ");
      this.turn.setFromEuler(this.euler);
      this.matrix.compose(this.position.set(plane.x, plane.y, plane.z), this.turn, this.scale.set(1, 1, 1));
      this.planes.setMatrixAt(i, this.matrix);
      const light = this.route.light ? this.route.light(plane.x, plane.y, plane.z, this.lightHere) : null;
      this.lit.setXYZW(i, light ? light.sky : 1, light ? light.glow[0] : 0, light ? light.glow[1] : 0, light ? light.glow[2] : 0);
      this.shown.setX(i, plane.shown);
      if (this.placeShadow(plane, shadows, toSun, light ? light.sky : 1)) shadows++;
    }
    if (this.unready.size > 0) {
      // Not drawn yet: one of each, shrunk to nothing, so that their shaders are made now (`unready`).
      this.matrix.makeScale(1e-6, 1e-6, 1e-6);
      if (count === 0) {
        this.planes.setMatrixAt(0, this.matrix);
        this.shown.setX(0, 0);
        count = 1;
      }
      if (shadows === 0) {
        this.shadows.setMatrixAt(0, this.matrix);
        this.dark.setX(0, 0);
        shadows = 1;
      }
    }
    this.planes.count = count;
    this.shadows.count = shadows;
    this.planes.instanceMatrix.needsUpdate = true;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.lit.needsUpdate = true;
    this.shown.needsUpdate = true;
    this.dark.needsUpdate = true;
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const mesh of [this.planes, this.shadows]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }

  /**
   * Lays shadow `index` on the floor under `plane`, cast away from the sun, if the plane is low enough over the floor
   * for one. In the shade (`sky` well under 1: under the mountain) only the patch where it lies is left. True if laid.
   */
  private placeShadow(plane: PaperPlane, index: number, toSun: Readonly<THREE.Vector3>, sky: number): boolean {
    const floor = this.route.floor;
    const top = this.route.top;
    const under = floor(plane.x, plane.z) ?? top?.(plane.x, plane.z) ?? null;
    if (under === null) return false;
    const high = plane.y - plane.above - under;
    if (high > SHADOW_HIGH || high < -0.05) return false;
    // Away from the sun along the floor, by as far as the plane is above it for the sun's height.
    const up = Math.max(0.05, toSun.y);
    const off = Math.min(SHADOW_FURTHEST, Math.max(0, high) / up);
    const level = Math.hypot(toSun.x, toSun.z) || 1;
    const x = plane.x - (toSun.x / level) * off;
    const z = plane.z - (toSun.z / level) * off;
    const ground = floor(x, z) ?? top?.(x, z) ?? null;
    if (ground === null || Math.abs(ground - under) > 0.3) return false;
    const sunlit = Math.min(1, Math.max(0, (sky - 0.4) / 0.5));
    const cast = SHADOW_DARK * (1 - Math.max(0, high) / SHADOW_HIGH) * sunlit;
    const contact = CONTACT_DARK * Math.max(0, 1 - Math.max(0, high) / 0.3);
    const dark = Math.max(cast, contact) * plane.shown;
    if (dark < 0.01) return false;
    this.euler.set(0, plane.heading, 0, "YXZ");
    this.turn.setFromEuler(this.euler);
    this.matrix.compose(this.position.set(x, ground + 0.012, z), this.turn, this.scale.set(SHADOW_WIDTH, 1, SHADOW_LENGTH));
    this.shadows.setMatrixAt(index, this.matrix);
    this.dark.setX(index, dark);
    return true;
  }

  private createShadowMaterial(): THREE.MeshBasicNodeMaterial {
    const material = new THREE.MeshBasicNodeMaterial({ depthWrite: false, transparent: true });
    // As the walker's shadow: the floor under it is multiplied by its colour, so white leaves the floor as it is.
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.ZeroFactor;
    material.blendDst = THREE.SrcColorFactor;
    material.blendSrcAlpha = THREE.ZeroFactor;
    material.blendDstAlpha = THREE.OneFactor;
    material.polygonOffset = true;
    material.polygonOffsetFactor = -2;
    material.polygonOffsetUnits = -2;
    // A soft oval, darkest in the middle.
    const middle = float(1).sub(smoothstep(0.12, 0.5, length(uv().sub(0.5))));
    const dark = instancedDynamicBufferAttribute<"float">(this.dark, "float").mul(middle);
    material.colorNode = mix(vec3(1, 1, 1), this.shadeTint, dark);
    material.opacityNode = float(1);
    return material;
  }
}
