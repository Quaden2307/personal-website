/**
 * The relics as they are drawn (relics.ts keeps which are found): a paper lantern, a cairn, an obsidian idol, a glass
 * float, a string of prayer flags or a ship's bell, each about as tall as a house so that a pilot can make it out, with a soft glow
 * round it that shows from a few hundred metres and is gone from across the map. A found one flares once and then stays,
 * dull and nearly without a glow, so that the place is remembered.
 *
 * Every relic is one instance of one mesh, and every glow one more of another: two draws however many there are. They are
 * painted with their own light rather than the world's, as the red envelopes are, so that one in a cave still reads.
 */
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cameraWorldMatrix, float, mix, normalWorld, positionWorld, smoothstep, uv, vec3, vec4 } from "three/tsl";
import { FOOT, RELIC, type RelicHunt, type RelicKind } from "./relics";

/** The vehicles' trails in a level whose relics are all found: the colour of what was found there. */
export const TRAIL: Record<RelicKind, number> = { lantern: 0xff7a3d, cairn: 0x4ff0e0, idol: 0xff5a1f, float: 0xa8ffcf, flags: 0xffb45c, bell: 0xffd36a };
/** The glow's colour, linear RGB. */
const GLOW: Record<RelicKind, readonly [number, number, number]> = { lantern: [1, 0.36, 0.1], cairn: [0.12, 0.9, 0.82], idol: [1, 0.25, 0.05], float: [0.45, 1, 0.84], flags: [1, 0.62, 0.24], bell: [1, 0.72, 0.28] };
/** How wide the glow is (m), how much it covers at its middle as it breathes, and what is left of it round a found one. */
const SHINE = { size: RELIC.reach * 2, least: 0.34, most: 0.5, time: 3.2, found: 0.07 } as const;
/** The glow is whole from as near as this, and gone from as far as that (m). `dot`: on the way out to `near` it gets this much stronger, as it is ever smaller to look at. */
const SEEN = { near: 550, far: 1000, dot: 2.2 } as const;
/** A find flares this much wider, over this long (s). */
const FLARE = { size: 2.4, time: 0.7 } as const;

type Rgb = readonly [number, number, number];

/** Puts solids together into one geometry with a colour and a share of light of its own for each. */
class Maker {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colours: number[] = [];
  private readonly lights: number[] = [];

  /** `light` is how far the part shines by itself, 0 to 1. `bend` moves each corner before it is placed. */
  add(shape: THREE.BufferGeometry, colour: Rgb, light: number, at: THREE.Matrix4, flat = false, bend?: (v: THREE.Vector3) => void): void {
    const whole = shape.index ? shape.toNonIndexed() : shape;
    if (bend) {
      const places = whole.getAttribute("position");
      const v = new THREE.Vector3();
      for (let i = 0; i < places.count; i++) {
        bend(v.fromBufferAttribute(places, i));
        places.setXYZ(i, v.x, v.y, v.z);
      }
    }
    whole.applyMatrix4(at);
    if (flat || bend) whole.computeVertexNormals();
    this.positions.push(...whole.getAttribute("position").array);
    this.normals.push(...whole.getAttribute("normal").array);
    for (let i = 0; i < whole.getAttribute("position").count; i++) {
      this.colours.push(...colour);
      this.lights.push(light);
    }
    whole.dispose();
    shape.dispose();
  }

  done(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("paint", new THREE.Float32BufferAttribute(this.colours, 3));
    geometry.setAttribute("light", new THREE.Float32BufferAttribute(this.lights, 1));
    return geometry;
  }
}

/** Where a part stands, how it is turned and how large it is. */
function put(x: number, y: number, z: number, turn: Rgb = [0, 0, 0], size: Rgb = [1, 1, 1]): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn, "YXZ")), new THREE.Vector3(...size));
}

/** A ribbed globe of oiled paper between two gilt caps, with a tassel. */
function lantern(make: Maker): void {
  const profile = Array.from({ length: 13 }, (_, i) => {
    const t = (i / 12) * 2 - 1;
    return new THREE.Vector2(1.1 + 2.3 * Math.sqrt(1 - t * t * 0.98) + (i % 2 ? 0.1 : -0.06), t * 2.5);
  });
  make.add(new THREE.LatheGeometry(profile, 20), [0.9, 0.06, 0.03], 0.9, put(0, 1, 0));
  const gilt: Rgb = [0.95, 0.55, 0.12];
  for (const y of [-1.65, 3.65]) make.add(new THREE.CylinderGeometry(1.35, 1.35, 0.5, 20), gilt, 0.35, put(0, y, 0));
  make.add(new THREE.TorusGeometry(0.7, 0.1, 6, 16), gilt, 0.35, put(0, 4.5, 0));
  make.add(new THREE.CylinderGeometry(0.16, 0.16, 1, 8), gilt, 0.35, put(0, -2.3, 0));
  make.add(new THREE.CylinderGeometry(0.28, 0.62, 2, 10), [0.95, 0.2, 0.04], 0.4, put(0, -3.6, 0));
}

/** Flat river stones piled by hand, the topmost one turquoise: the one colour the canyon has none of. */
function cairn(make: Maker): void {
  const stones: [width: number, height: number, tone: number][] = [[3.1, 1.25, 0.72], [2.6, 1.1, 1], [2.25, 1.05, 0.8], [1.75, 0.95, 1.1], [1.35, 0.85, 0.86], [0.85, 0.95, 2]];
  let y = -3.3;
  stones.forEach(([width, height, tone], n) => {
    y += height * 0.5;
    const last = n === stones.length - 1;
    make.add(
      new THREE.IcosahedronGeometry(1, 2),
      last ? [0.08, 0.72, 0.68] : [0.2 * tone, 0.13 * tone, 0.1 * tone],
      last ? 0.85 : 0.12,
      put(Math.sin(n * 2.4) * 0.28, y, Math.cos(n * 1.9) * 0.28, [Math.sin(n * 3.1) * 0.07, n * 1.3, Math.cos(n * 2.2) * 0.07], [width, height * 0.62, width * 0.84]),
      false,
      // Worn lumps, flat above and below, no two alike.
      (v) => {
        const lump = 1 + 0.09 * Math.sin(v.x * 3.1 + n * 1.7) * Math.cos(v.z * 2.7 + n) + 0.05 * Math.sin(v.y * 5 + n * 2.3);
        v.set(v.x * lump, Math.sign(v.y) * Math.abs(v.y) ** 0.8, v.z * lump);
      },
    );
    y += height * 0.5;
  });
}

/** A squat figure knapped out of black glass, with fire in its eyes, its mouth and a crack down its chest. */
function idol(make: Maker): void {
  const glass: Rgb = [0.045, 0.036, 0.06];
  const edge: Rgb = [0.09, 0.07, 0.12];
  const fire: Rgb = [1, 0.3, 0.05];
  const block = (wide: number, high: number, deep: number, y: number, top: number, colour = glass, z = 0) =>
    make.add(new THREE.CylinderGeometry(top * Math.SQRT1_2, Math.SQRT1_2, 1, 4, 1), colour, 0.05, put(0, y, z, [0, 0, 0], [wide, high, deep]).multiply(put(0, 0, 0, [0, Math.PI / 4, 0])), true);
  block(4.6, 0.9, 4.2, -2.75, 0.92, edge);
  block(3.9, 2.6, 3, -1, 0.72);
  block(4.5, 0.55, 2.5, 0.45, 0.86, edge);
  block(3.1, 2.3, 2.7, 1.8, 0.84);
  block(3.7, 0.7, 2.3, 3.2, 0.55, edge);
  for (const side of [-1, 1]) {
    make.add(new THREE.CylinderGeometry(0.42, 0.55, 2.3, 5), glass, 0.05, put(side * 1.95, -0.85, 0.75, [-0.35, 0, side * 0.16]), true);
    make.add(new THREE.BoxGeometry(0.72, 0.34, 0.3), fire, 1, put(side * 0.72, 2.25, 1.22, [-0.08, 0, side * 0.22]));
    make.add(new THREE.BoxGeometry(0.72, 0.34, 0.3), fire, 1, put(side * 0.72, 2.25, -1.22, [0.08, 0, side * 0.22]));
  }
  for (const face of [-1, 1]) {
    make.add(new THREE.BoxGeometry(1.5, 0.26, 0.3), fire, 1, put(0, 1.25, face * 1.32));
    for (const [x, y, lean] of [[0.1, -0.15, 0.3], [-0.12, -0.85, -0.35], [0.12, -1.5, 0.3]]) make.add(new THREE.BoxGeometry(0.16, 0.85, 0.3), fire, 1, put(x, y, face * (1.13 - y * 0.17), [0, 0, lean]));
  }
}

/** A great blown ball of sea-green glass in a net of old rope. */
function glassFloat(make: Maker): void {
  make.add(new THREE.SphereGeometry(2.7, 28, 18), [0.05, 0.5, 0.42], 0.6, put(0, 0, 0));
  const rope: Rgb = [0.55, 0.4, 0.22];
  for (let i = 0; i < 4; i++) make.add(new THREE.TorusGeometry(2.76, 0.11, 6, 36), rope, 0.15, put(0, 0, 0, [0, (i * Math.PI) / 4, 0]));
  for (const [y, r] of [[-1.35, 2.42], [0, 2.78], [1.35, 2.42]]) make.add(new THREE.TorusGeometry(r, 0.11, 6, 36), rope, 0.15, put(0, y, 0, [Math.PI / 2, 0, 0]));
  make.add(new THREE.TorusGeometry(0.55, 0.15, 6, 16), rope, 0.15, put(0, 3.15, 0));
}

/** A pole with lines of flags from its top to the ground all round it, stiff with frost. */
function flags(make: Maker): void {
  const colours: Rgb[] = [[0.1, 0.25, 0.85], [0.85, 0.9, 0.95], [0.85, 0.09, 0.07], [0.08, 0.55, 0.22], [0.95, 0.7, 0.08]];
  make.add(new THREE.CylinderGeometry(0.13, 0.2, 9.5, 8), [0.3, 0.2, 0.13], 0.1, put(0, 0.5, 0));
  make.add(new THREE.ConeGeometry(0.45, 1, 8), [0.8, 0.92, 1], 0.8, put(0, 5.6, 0));
  const top = 4.9;
  const reach = 6.2;
  for (let line = 0; line < 5; line++) {
    const turn = (line / 5) * Math.PI * 2;
    // How far out along the line, and how high it hangs there: it sags.
    const out = (t: number): [number, number] => [reach * t, top - (top + 3.9) * t - 1.5 * Math.sin(t * Math.PI)];
    for (let k = 0; k < 7; k++) {
      const [r0, y0] = out((k + 0.18) / 7.4);
      const [r1, y1] = out((k + 1.02) / 7.4);
      const flag = new THREE.BufferGeometry();
      const hang = 1.15;
      // Two panels with a fold between them, each blown a little to one side.
      const blown = 0.28 * Math.sin(k * 2.1 + line);
      const middle: Rgb = [(r0 + r1) / 2, (y0 + y1) / 2, blown];
      const corners = [[r0, y0, 0], [r0, y0 - hang, blown * 0.6], middle, [middle[0], middle[1] - hang, blown * 1.7], [r1, y1, 0], [r1, y1 - hang, blown * 0.5]];
      flag.setAttribute("position", new THREE.Float32BufferAttribute([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5].flatMap((c) => corners[c]), 3));
      flag.computeVertexNormals();
      make.add(flag, colours[(k + line) % 5], 0.5, put(0, 0, 0, [0, turn, 0]));
    }
  }
}

/** A ship's brass bell hung in a frame of two posts, its rope hanging from the clapper. */
function bell(make: Maker): void {
  const brass: Rgb = [0.92, 0.58, 0.16];
  const wood: Rgb = [0.16, 0.085, 0.05];
  for (const side of [-1, 1]) {
    make.add(new THREE.BoxGeometry(0.55, 7.2, 0.6), wood, 0.12, put(side * 2.75, 0.3, 0, [0, 0, side * 0.05]));
    make.add(new THREE.BoxGeometry(0.6, 0.55, 3.4), wood, 0.12, put(side * 2.9, -3, 0));
    for (const end of [-1, 1]) make.add(new THREE.BoxGeometry(0.34, 2.7, 0.34), wood, 0.12, put(side * 2.86, -1.9, end * 0.82, [end * 0.62, 0, 0]));
  }
  make.add(new THREE.BoxGeometry(7, 0.62, 0.72), wood, 0.12, put(0, 3.75, 0));
  const shape: [number, number][] = [[0.02, 2.55], [0.75, 2.5], [1.08, 2.2], [1.2, 1.5], [1.34, 0.5], [1.62, -0.45], [2.05, -1.1], [2.16, -1.42], [1.95, -1.5], [1.6, -0.8]];
  make.add(new THREE.LatheGeometry(shape.map(([r, y]) => new THREE.Vector2(r, y)).reverse(), 28), brass, 0.72, put(0, 0.35, 0));
  for (const [y, r] of [[1.95, 1.2], [0.75, 1.38], [-0.55, 1.95]]) make.add(new THREE.TorusGeometry(r, 0.07, 6, 30), [1, 0.74, 0.3], 0.9, put(0, y, 0, [Math.PI / 2, 0, 0]));
  make.add(new THREE.TorusGeometry(0.4, 0.13, 8, 16), brass, 0.6, put(0, 3.15, 0));
  make.add(new THREE.SphereGeometry(0.42, 12, 8), brass, 0.5, put(0, -1.25, 0));
  make.add(new THREE.CylinderGeometry(0.1, 0.16, 1.5, 7), [0.75, 0.68, 0.52], 0.3, put(0, -2.1, 0));
}

const MAKE: Record<RelicKind, (make: Maker) => void> = { lantern, cairn, idol, float: glassFloat, flags, bell };
/** How each kind moves where it is: how far up and down (m), how far it leans (radians), and how fast it turns (radians a second). */
const MOVES: Record<RelicKind, { bob: number; lean: number; spin: number }> = {
  lantern: { bob: 0.7, lean: 0.07, spin: 0.25 },
  cairn: { bob: 0, lean: 0, spin: 0 },
  idol: { bob: 0, lean: 0, spin: 0 },
  float: { bob: 0.45, lean: 0.16, spin: 0.1 },
  flags: { bob: 0, lean: 0, spin: 0 },
  bell: { bob: 0, lean: 0, spin: 0 },
};

export class RelicView {
  readonly object = new THREE.Group();
  private readonly hunt: RelicHunt;
  private readonly things: THREE.InstancedMesh;
  private readonly glows: THREE.Mesh;
  /** Per relic: how far it is lit, 1 to be found and 0 found. Per glow: its middle and size (xyz, w), and how bright it is. */
  private readonly lit: THREE.InstancedBufferAttribute;
  private readonly places: THREE.InstancedBufferAttribute;
  private readonly brights: THREE.InstancedBufferAttribute;
  /** When each was first drawn found, on this view's clock: long ago for one found on another visit, -1 for one that is not. */
  private readonly foundAt: number[];
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly scale = new THREE.Vector3(1, 1, 1);

  constructor(scene: THREE.Scene, hunt: RelicHunt) {
    this.hunt = hunt;
    const { kind, spots } = hunt.set;
    const count = spots.length;
    this.object.name = "relics";
    this.foundAt = hunt.found.map((found) => (found ? -100 : -1));

    const make = new Maker();
    MAKE[kind](make);
    const geometry = make.done();
    this.lit = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    this.lit.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("lit", this.lit);
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    const paint = attribute<"vec3">("paint", "vec3");
    const light = attribute<"float">("light", "float");
    const lit = attribute<"float">("lit", "float");
    // Light from the sky over it and a little from one side, so that its shape shows; along its rim, the glow of what it is.
    const day = normalWorld.y.mul(0.3).add(0.55).add(normalWorld.x.mul(0.35).add(normalWorld.z.mul(0.25)).max(0));
    const toEye = cameraPosition.sub(positionWorld).normalize();
    const rim = float(1).sub(normalWorld.dot(toEye).abs()).pow(3);
    const shaded = paint.mul(day);
    const shining = mix(shaded, paint.mul(1.6), light).add(vec3(...GLOW[kind]).mul(rim).mul(0.45));
    const dull = mix(shaded, vec3(shaded.dot(vec3(0.3, 0.55, 0.15))), 0.55).mul(0.6);
    material.colorNode = mix(dull, shining, lit);
    this.things = new THREE.InstancedMesh(geometry, material, count);
    this.things.name = "relics: what they are";
    this.things.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.things.frustumCulled = false;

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
    const place = attribute<"vec4">("place", "vec4");
    glow.positionNode = place.xyz;
    glow.scaleNode = place.w;
    const soft = float(1).sub(smoothstep(0, 1, uv().sub(0.5).length().mul(2)));
    glow.colorNode = vec3(...GLOW[kind]);
    // How high a point of the square is over the ground: it lies along the camera's own right and up.
    const aside = uv().sub(0.5).mul(place.w);
    // It ends at the ground softly, and not in a cut.
    const over = cameraWorldMatrix.mul(vec4(aside, 0, 0)).y.add(FOOT[kind]);
    const clear = FOOT[kind] === Infinity ? float(1) : smoothstep(0, 7, over);
    glow.opacityNode = soft.mul(soft).mul(attribute<"float">("bright", "float")).mul(clear).min(1);
    this.glows = new THREE.Mesh(square, glow);
    this.glows.name = "relics: glow";
    this.glows.frustumCulled = false;
    this.glows.renderOrder = 3;

    this.object.add(this.things, this.glows);
    scene.add(this.object);
  }

  /** Draws the relics as they are at `time` (s, a clock that only runs while the sim does), seen from `eye`. */
  update(time: number, eye: THREE.Vector3): void {
    const { set, found } = this.hunt;
    const places = this.places.array as Float32Array;
    const brights = this.brights.array as Float32Array;
    const { bob, lean, spin } = MOVES[set.kind];
    for (let i = 0; i < set.spots.length; i++) {
      const at = set.spots[i].position;
      const x = at[0];
      const y = at[1];
      const z = at[2];
      if (found[i] && this.foundAt[i] === -1) this.foundAt[i] = time;
      // How far through its flare a found one is: 0 still hidden, 1 dull for good.
      const gone = found[i] ? Math.min(1, (time - this.foundAt[i]) / FLARE.time) : 0;
      const lift = y + Math.sin(time * 1.1 + i * 2.3) * bob;
      this.position.set(x, lift, z);
      this.euler.set(Math.sin(time * 0.8 + i) * lean, time * spin + i * 1.3, Math.cos(time * 0.67 + i * 1.7) * lean);
      this.things.setMatrixAt(i, this.matrix.compose(this.position, this.turn.setFromEuler(this.euler), this.scale));
      this.lit.array[i] = 1 - gone;
      const away = Math.sqrt((x - eye.x) ** 2 + (lift - eye.y) ** 2 + (z - eye.z) ** 2);
      const near = Math.min(1, Math.max(0, (SEEN.far - away) / (SEEN.far - SEEN.near)));
      const dot = 1 + (SEEN.dot - 1) * Math.min(1, away / SEEN.near);
      const breath = 0.5 - 0.5 * Math.cos((time / SHINE.time + i * 0.27) * Math.PI * 2);
      const flash = Math.sin(gone * Math.PI);
      places[i * 4] = x;
      places[i * 4 + 1] = lift;
      places[i * 4 + 2] = z;
      places[i * 4 + 3] = SHINE.size * (1 + (FLARE.size - 1) * flash);
      brights[i] = near * ((SHINE.least + (SHINE.most - SHINE.least) * breath) * dot * (1 - gone) + SHINE.found * gone + 0.4 * flash);
    }
    this.things.instanceMatrix.needsUpdate = true;
    this.lit.needsUpdate = true;
    this.places.needsUpdate = true;
    this.brights.needsUpdate = true;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.things.geometry.dispose();
    (this.things.material as THREE.Material).dispose();
    this.things.dispose();
    this.glows.geometry.dispose();
    (this.glows.material as THREE.Material).dispose();
  }
}
