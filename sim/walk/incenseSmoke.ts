/**
 * The smoke off the sticks of incense the walker holds up to offer (walker.ts), as the burning sticks in the gate's
 * censer send up: a thin thread from each glowing tip. Each thread follows the path its smoke has taken: smoke leaves
 * a tip and rises, wavering more the higher it gets, so the point of a thread that left its tip `age` seconds ago is
 * where that tip was then, risen and swayed. A hand that moves (in a bow) leaves the threads trailing behind it.
 *
 * A thread is a ribbon along those points, laid out here each frame in the world, and turned to face the camera by
 * its material: thickest down its middle and broken into strands, it widens and fades as it rises, and dims in
 * shade. It starts from nothing as the sticks are lit and grows to its full length, and goes with the sticks.
 */
import * as THREE from "three/webgpu";
import { abs, attribute, cameraPosition, cross, float, mix, normalize, positionLocal, sin, smoothstep, uniform, vec3 } from "three/tsl";

/**
 * The threads: how many points along each, how often the tips' places are kept (s), how fast the smoke rises at
 * first and once it has cooled (m/s, the difference dying away over `cool` s), how far it sways at its top (m), and
 * how wide a thread is at its tip and its top (half widths, m). The oldest point is POINTS × SAMPLE seconds old.
 */
const SMOKE = { points: 36, sample: 1 / 30, rise: 0.55, cooled: 0.3, cool: 0.5, sway: 0.035, thin: 0.0025, wide: 0.03 } as const;
/** The smoke's colour in full sun and how much of it shade takes away. Linear RGB. */
const SMOKE_COLOUR = new THREE.Color().setRGB(0.78, 0.8, 0.84, THREE.LinearSRGBColorSpace);
const SHADE = 0.45;

export class IncenseSmoke {
  readonly mesh: THREE.Mesh;
  private readonly tips: number;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicNodeMaterial;
  private readonly centres: THREE.BufferAttribute;
  private readonly tangents: THREE.BufferAttribute;
  /** Where each tip has been, newest first: points × 3 for each tip. */
  private readonly history: Float32Array;
  /** How many places are kept so far, and seconds since the newest. */
  private kept = 0;
  private since = 0;
  private time = 0;
  private readonly shownNode = uniform(0);
  private readonly sunNode = uniform(1);
  private readonly timeNode = uniform(0);
  private readonly point = new THREE.Vector3();
  private readonly next = new THREE.Vector3();

  constructor(tips: number) {
    this.tips = tips;
    const { points } = SMOKE;
    const vertices = tips * points * 2;
    this.history = new Float32Array(tips * points * 3);
    this.geometry = new THREE.BufferGeometry();
    this.centres = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3);
    this.centres.setUsage(THREE.DynamicDrawUsage);
    this.tangents = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3);
    this.tangents.setUsage(THREE.DynamicDrawUsage);
    const side = new Float32Array(vertices);
    const along = new Float32Array(vertices);
    const seed = new Float32Array(vertices);
    const index: number[] = [];
    for (let t = 0; t < tips; t++) {
      for (let k = 0; k < points; k++) {
        const a = (t * points + k) * 2;
        side.set([-1, 1], a);
        along.set([k / (points - 1), k / (points - 1)], a);
        seed.set([t * 2.39, t * 2.39], a);
        if (k + 1 < points) index.push(a, a + 2, a + 3, a, a + 3, a + 1);
      }
    }
    this.geometry.setAttribute("position", this.centres);
    this.geometry.setAttribute("smokeTangent", this.tangents);
    this.geometry.setAttribute("smokeSide", new THREE.BufferAttribute(side, 1));
    this.geometry.setAttribute("smokeAlong", new THREE.BufferAttribute(along, 1));
    this.geometry.setAttribute("smokeSeed", new THREE.BufferAttribute(seed, 1));
    this.geometry.setIndex(index);

    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    material.name = "walker incense smoke";
    const sideAttr = attribute<"float">("smokeSide", "float");
    const alongAttr = attribute<"float">("smokeAlong", "float");
    const seedAttr = attribute<"float">("smokeSeed", "float");
    const tangent = attribute<"vec3">("smokeTangent", "vec3");
    // Out to either side of the thread, square to it and to the line to the camera, so that it faces the camera.
    const across = normalize(cross(tangent, cameraPosition.sub(positionLocal)));
    const width = mix(float(SMOKE.thin), float(SMOKE.wide), alongAttr);
    material.positionNode = positionLocal.add(across.mul(sideAttr.mul(width)));
    // Thickest down the middle, broken into strands that run up the thread, in from nothing just off the tip, and
    // thinning as it spreads, so that it is a crisp line by the tip and a haze higher up, gone by its top.
    const middle = float(1).sub(abs(sideAttr));
    const strands = sin(alongAttr.mul(31).sub(this.timeNode.mul(7)).add(seedAttr)).mul(0.25).add(0.75);
    const ends = smoothstep(0, 0.05, alongAttr).mul(float(1).sub(smoothstep(0.4, 1, alongAttr)));
    const spread = mix(float(1), float(0.4), alongAttr);
    material.opacityNode = middle.mul(middle).mul(strands).mul(ends).mul(spread).mul(0.75).mul(this.shownNode);
    material.colorNode = vec3(SMOKE_COLOUR.r, SMOKE_COLOUR.g, SMOKE_COLOUR.b).mul(float(1 - SHADE).add(this.sunNode.mul(SHADE)));
    this.material = material;

    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = "walker incense smoke";
    // Laid out in the world each frame, wherever the walker is.
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  /**
   * Moves the smoke on by `dt` seconds with the sticks' tips at `tips` (world space): `burning` while they are held
   * up lit; `sun` is how much of the sun reaches the walker, 0 to 1. Not burning, the threads go and start again
   * from nothing the next time. `warming` draws it unseen, so that its shader is made before it is first needed.
   */
  update(tips: readonly THREE.Vector3[], dt: number, burning: boolean, sun: number, warming: boolean): void {
    this.mesh.visible = burning || warming;
    this.shownNode.value = burning ? 1 : 0;
    this.sunNode.value = sun;
    if (!burning) {
      this.kept = 0;
      this.since = 0;
      if (warming) this.layOut(tips);
      return;
    }
    this.time += dt;
    this.timeNode.value = this.time;
    // Keep where the tips are now, every SMOKE.sample seconds, newest first.
    this.since += dt;
    if (this.kept === 0 || this.since >= SMOKE.sample) {
      this.since = this.kept === 0 ? 0 : this.since % SMOKE.sample;
      const { points } = SMOKE;
      const history = this.history;
      for (let t = 0; t < this.tips; t++) {
        const base = t * points * 3;
        history.copyWithin(base + 3, base, base + (points - 1) * 3);
        history[base] = tips[t].x;
        history[base + 1] = tips[t].y;
        history[base + 2] = tips[t].z;
      }
      this.kept = Math.min(points, this.kept + 1);
    }
    this.layOut(tips);
  }

  /** Lays the threads out from where the tips have been, the first point of each at its tip now. */
  private layOut(tips: readonly THREE.Vector3[]): void {
    const { points, sample, rise, cooled, cool, sway } = SMOKE;
    const centres = this.centres.array as Float32Array;
    const tangents = this.tangents.array as Float32Array;
    const history = this.history;
    for (let t = 0; t < this.tips; t++) {
      const base = t * points * 3;
      for (let k = 0; k < points; k++) {
        // A point no older than what has been kept; the rest of the thread waits at its end, unseen.
        const kept = Math.max(0, Math.min(k, this.kept - 1));
        const age = k === 0 ? 0 : (kept + Math.min(1, this.since / sample)) * sample;
        const from = k === 0 || this.kept === 0 ? tips[t] : this.point.fromArray(history, base + kept * 3);
        // Risen: fast off the tip, slowing as it cools.
        const up = cooled * age + (rise - cooled) * cool * (1 - Math.exp(-age / cool));
        const wave = sway * Math.min(1, age / (points * sample));
        const phase = this.time * 2.1 + t * 2.39 - age * 9;
        const x = from.x + wave * Math.sin(phase);
        const y = from.y + up;
        const z = from.z + wave * Math.cos(phase * 0.8 + 1.3);
        const a = (t * points + k) * 2 * 3;
        centres[a] = centres[a + 3] = x;
        centres[a + 1] = centres[a + 4] = y;
        centres[a + 2] = centres[a + 5] = z;
      }
      // Along the thread at each point, from the points either side of it.
      for (let k = 0; k < points; k++) {
        const before = (t * points + Math.max(0, k - 1)) * 6;
        const after = (t * points + Math.min(points - 1, k + 1)) * 6;
        this.next.set(centres[after] - centres[before], centres[after + 1] - centres[before + 1], centres[after + 2] - centres[before + 2]);
        if (this.next.lengthSq() < 1e-12) this.next.set(0, 1, 0);
        this.next.normalize();
        const a = (t * points + k) * 6;
        tangents[a] = tangents[a + 3] = this.next.x;
        tangents[a + 1] = tangents[a + 4] = this.next.y;
        tangents[a + 2] = tangents[a + 5] = this.next.z;
      }
    }
    this.centres.needsUpdate = true;
    this.tangents.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
