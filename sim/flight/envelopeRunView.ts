/**
 * The red envelopes of the run in the air, as they are drawn (envelopeRun.ts keeps the game): each the envelope
 * of the hunt on foot (sim/walk/envelopeView.ts paints it) made as tall as a house, turning slowly where it
 * hangs, with a soft orange glow round it so that it shows from across the valley. The paper is drawn as bright as
 * it is painted whatever the light, as a lantern is, so that one in a pillar's shade reads as well as one in the
 * sun. A caught one shrinks away in a flash of its glow.
 *
 * Every envelope is one instance of one mesh, and every glow one more of another: two draws however many there are.
 */
import * as THREE from "three/webgpu";
import { attribute, float, smoothstep, texture, uv, vec3 } from "three/tsl";
import { ENVELOPE } from "../walk/envelopes";
import { FACE, createEnvelopeGeometry, paintEnvelope } from "../walk/envelopeView";
import type { EnvelopeRun } from "./envelopeRun";

/** How tall an envelope hangs, metres; how fast it turns (radians a second) and how far and how slowly it bobs. */
const TALL = 18;
const SPIN = 0.8;
const BOB = { height: 1.2, time: 3.1 } as const;
/** How much brighter than its paint the paper is drawn, so that it holds its red against a bright sky. */
const BRIGHT = 1.25;
/**
 * The glow round one: how wide (m), its colour, and how much of what is behind it it covers at its middle as it
 * breathes. It is laid over the view and not added to it, so that it shows against the bright haze as well.
 */
const GLOW = { size: 64, colour: [1, 0.5, 0.12] as const, least: 0.42, most: 0.6, time: 2.4 } as const;
/** A caught envelope shrinks to nothing over POP seconds, so as not to fill the view, as its glow flashes this much wider and brighter. */
const POP = 0.3;
const FLASH = { size: 2.2, bright: 0.5 } as const;

export class EnvelopeRunView {
  readonly object = new THREE.Group();
  private readonly run: EnvelopeRun;
  private readonly envelopes: THREE.InstancedMesh;
  private readonly glows: THREE.Mesh;
  /** Per glow: its middle and size (xyz, w), and how bright it is. */
  private readonly places: THREE.InstancedBufferAttribute;
  private readonly brights: THREE.InstancedBufferAttribute;
  private readonly textures: THREE.Texture[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly scale = new THREE.Vector3();
  /** For each envelope, the time on this view's clock when it was first drawn caught, or -1 while it hangs. */
  private readonly caughtAt: number[];

  constructor(scene: THREE.Scene, run: EnvelopeRun) {
    this.run = run;
    this.object.name = "red envelopes in the air";
    const count = run.spots.length;
    this.caughtAt = run.spots.map(() => -1);

    const canvas = document.createElement("canvas");
    canvas.width = FACE.w * 2;
    canvas.height = FACE.h;
    const context = canvas.getContext("2d");
    if (context) paintEnvelope(context, false);
    const paper = new THREE.CanvasTexture(canvas);
    paper.colorSpace = THREE.SRGBColorSpace;
    paper.anisotropy = 4;
    this.textures.push(paper);
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = texture(paper, uv()).rgb.mul(BRIGHT);
    this.envelopes = new THREE.InstancedMesh(createEnvelopeGeometry(), material, count);
    this.envelopes.name = "red envelopes in the air: paper";
    this.envelopes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.envelopes.frustumCulled = false;

    // The glows: one square each, laid out facing the camera by the shader, brightest in its middle.
    const square = new THREE.InstancedBufferGeometry();
    square.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    square.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    square.setIndex([0, 1, 2, 0, 2, 3]);
    this.places = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.places.setUsage(THREE.DynamicDrawUsage);
    this.brights = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    this.brights.setUsage(THREE.DynamicDrawUsage);
    square.setAttribute("place", this.places);
    square.setAttribute("bright", this.brights);
    square.instanceCount = count;
    const glow = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const place = attribute("place", "vec4");
    glow.positionNode = place.xyz;
    glow.scaleNode = place.w;
    const fromMiddle = uv().sub(0.5).length().mul(2);
    const soft = float(1).sub(smoothstep(0, 1, fromMiddle));
    glow.colorNode = vec3(GLOW.colour[0], GLOW.colour[1], GLOW.colour[2]);
    glow.opacityNode = soft.mul(soft).mul(attribute("bright", "float")).min(1);
    this.glows = new THREE.Mesh(square, glow);
    this.glows.name = "red envelopes in the air: glow";
    this.glows.frustumCulled = false;
    this.glows.renderOrder = 3;

    this.object.add(this.envelopes, this.glows);
    scene.add(this.object);
  }

  /** Draws the envelopes as they are at `time` (s, a clock that only runs while the sim does). */
  update(time: number): void {
    const run = this.run;
    const places = this.places.array as Float32Array;
    const brights = this.brights.array as Float32Array;
    const grow = TALL / ENVELOPE.height;
    for (let i = 0; i < run.spots.length; i++) {
      const [x, y, z] = run.spots[i];
      const caught = run.caughtAt[i];
      // How far through its pop a caught one is: 0 still hanging, 1 gone.
      if (caught < 0) this.caughtAt[i] = -1;
      else if (this.caughtAt[i] < 0) this.caughtAt[i] = time;
      const gone = caught < 0 ? 0 : Math.min(1, (time - this.caughtAt[i]) / POP);
      const lift = Math.sin(((time + i * 0.77) / BOB.time) * Math.PI * 2) * BOB.height;
      const size = grow * (1 - gone) ** 2;
      this.position.set(x, y + lift, z);
      this.euler.set(0, time * SPIN + i * 1.3, 0);
      this.turn.setFromEuler(this.euler);
      this.scale.set(size, size, size);
      this.envelopes.setMatrixAt(i, this.matrix.compose(this.position, this.turn, this.scale));
      const breath = 0.5 - 0.5 * Math.cos(((time + i * 0.83) / GLOW.time) * Math.PI * 2);
      const flash = Math.sin(gone * Math.PI);
      places[i * 4] = x;
      places[i * 4 + 1] = y + lift;
      places[i * 4 + 2] = z;
      places[i * 4 + 3] = gone >= 1 ? 0 : GLOW.size * (1 + (FLASH.size - 1) * flash);
      brights[i] = gone >= 1 ? 0 : (GLOW.least + (GLOW.most - GLOW.least) * breath) * (1 - gone) + FLASH.bright * flash;
    }
    this.envelopes.instanceMatrix.needsUpdate = true;
    this.places.needsUpdate = true;
    this.brights.needsUpdate = true;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.envelopes.geometry.dispose();
    (this.envelopes.material as THREE.Material).dispose();
    this.envelopes.dispose();
    this.glows.geometry.dispose();
    (this.glows.material as THREE.Material).dispose();
    for (const map of this.textures) map.dispose();
  }
}
