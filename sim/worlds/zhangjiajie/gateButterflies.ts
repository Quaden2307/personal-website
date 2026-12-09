import * as THREE from "three/webgpu";
import { attribute, float, length, max, min, mix, smoothstep, step, vec2 } from "three/tsl";
import { FOOT, PLAZA, STAIRS, floorAt, slopeHeight } from "./gate";

/**
 * Butterflies over the shrubs on the banks beside the stairs and behind the plaza (see gateUndergrowth.ts):
 * each flits about a place of its own in loops that wander, bobbing with its wingbeats, now and then
 * gliding on still wings, and darts up and away when the walker comes near. They are a little larger than
 * life, as the pigeons are a little smaller, so that they read from the stairs.
 *
 * Each wing is a square hinged along the body, its outline (a pointed forewing and a rounder hindwing, with
 * a tail on a swallowtail's) and its markings worked out in the shader; the body is two crossed cards, one
 * seen from above and one from the side. The corners are put on the CPU each frame, in the gate's frame.
 */

/** How many on the banks beside the stairs, and on the bank behind the plaza. */
const BESIDE_STAIRS = 12;
const BEHIND_PLAZA = 4;
/** A wing's reach out from the body and its length along it, metres (a wingspan of 12 cm). */
const WING = { reach: 0.06, length: 0.055 } as const;
/** The body: its length, its width, and how far its middle sits ahead of the middle of the wings' hinge, metres. */
const BODY = { length: 0.044, width: 0.008, ahead: 0.004 } as const;
/** Beyond this, metres from the middle of the stairs, they are too small to see and are not drawn. */
const SEEN = 160;
/** The walker this near (metres, along the ground) sends a butterfly up and away. */
const SHY = 3.2;
/**
 * The kinds, in sRGB as written: the wings' colour, their margin's and the spots' colour, the body's colour;
 * how much dark margin runs along the wings' outer edges, how dark the forewing's tip is, how strong the
 * spots are, and whether the hindwing has a tail.
 */
const KINDS: readonly { base: number; edge: number; spot: number; body: number; margin: number; tips: number; spots: number; tail: number }[] = [
  // A cabbage white: black tips and a spot or two.
  { base: 0xf1efe4, edge: 0x3a3a38, spot: 0x2e2e2c, body: 0x2f2e2b, margin: 0, tips: 0.9, spots: 0.9, tail: 0 },
  // A brimstone: yellow all over, faint orange spots.
  { base: 0xf2d54c, edge: 0xc9a92c, spot: 0xd08a2a, body: 0x7a7440, margin: 0.25, tips: 0, spots: 0.25, tail: 0 },
  // An orange one with a dark margin and tips, and pale spots.
  { base: 0xea8a2e, edge: 0x2a1c14, spot: 0xf6e7c8, body: 0x2a1c14, margin: 0.9, tips: 0.6, spots: 0.55, tail: 0 },
  // A blue with a black margin.
  { base: 0x5a86de, edge: 0x15182a, spot: 0xdfe8f8, body: 0x23263a, margin: 0.75, tips: 0, spots: 0, tail: 0 },
  // A swallowtail: pale yellow with black borders and tips, grey spots, and tails.
  { base: 0xf3e8a4, edge: 0x1c1a16, spot: 0x1c1a16, body: 0x1c1a16, margin: 1, tips: 0.5, spots: 0.45, tail: 1 },
];

export interface GateButterflies {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshStandardNodeMaterial;
  /** Once a frame. `time` is the sim's clock, seconds; `walker` the walker's feet in the gate's frame, or null. */
  update(time: number, walker: { x: number; y: number; z: number } | null): void;
  dispose(): void;
}

interface Butterfly {
  /** The middle of its loops (gate frame; y world metres) and how far they reach either way. */
  home: THREE.Vector3;
  reachX: number;
  reachZ: number;
  /** Rates (radians a second) and phases of its loops, its bobbing, its jinks and its glides. */
  rate: [number, number, number, number];
  phase: [number, number, number, number, number, number];
  /** Wingbeats a second. */
  beat: number;
  /** Where the walker has pushed it to, smoothed. */
  away: THREE.Vector3;
}

/** The highest of the bank, the walk's floor and the plaza under (x, z), world metres. */
function groundUnder(x: number, z: number): number {
  const floor = floorAt(x, z);
  return Math.max(FOOT + slopeHeight(x, z), floor ?? -Infinity, Math.abs(x) < PLAZA.halfWidth && z > PLAZA.north ? PLAZA.y : -Infinity);
}

/** Makes the butterflies. */
export function createButterflies(random: () => number): GateButterflies {
  const flock: Butterfly[] = [];
  const total = BESIDE_STAIRS + BEHIND_PLAZA;
  const kinds: number[] = [];
  for (let i = 0; i < total; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const besideStairs = i < BESIDE_STAIRS;
    const x = side * (besideStairs ? STAIRS.halfWidth + 2.5 + 7 * random() : 16 + 13 * random());
    const z = besideStairs ? 48 + 35 * random() : PLAZA.north - 2 - 6 * random();
    const home = new THREE.Vector3(x, groundUnder(x, z) + 1.4 + 0.8 * random(), z);
    flock.push({
      home,
      reachX: 1.6 + 2 * random(),
      reachZ: 1.6 + 2 * random(),
      rate: [0.28 + 0.25 * random(), 0.24 + 0.25 * random(), 0.9 + 0.8 * random(), 0.5 + 0.4 * random()],
      phase: [0, 0, 0, 0, 0, 0].map(() => random() * Math.PI * 2) as Butterfly["phase"],
      beat: 8 + 3 * random(),
      away: new THREE.Vector3(),
    });
    // Each kind in turn, so that every kind is on both banks.
    kinds.push((i * 2) % KINDS.length);
  }

  // --- Four cards a butterfly, four corners each: two wings, then the body seen from above and from the side ---
  const cards = total * 4;
  const corners = cards * 4;
  const positions = new Float32Array(corners * 3);
  const normals = new Float32Array(corners * 3);
  // u across the card (out from the body on a wing), v along the body from the back to the front, and 1 on the body's cards.
  const placement = new Float32Array(corners * 3);
  const base = new Float32Array(corners * 3);
  const edge = new Float32Array(corners * 3);
  const spot = new Float32Array(corners * 3);
  const marks = new Float32Array(corners * 4);
  const index: number[] = [];
  const colour = new THREE.Color();
  for (let q = 0; q < cards; q++) {
    const kind = KINDS[kinds[q >> 2]];
    const onBody = (q & 3) >= 2;
    for (let k = 0; k < 4; k++) {
      const c = q * 4 + k;
      placement.set([k === 1 || k === 2 ? 1 : 0, k < 2 ? 1 : 0, onBody ? 1 : 0], c * 3);
      // The body's cards are its colour all over: no margin, tips or spots.
      base.set(colour.set(onBody ? kind.body : kind.base).toArray(), c * 3);
      edge.set(colour.set(kind.edge).toArray(), c * 3);
      spot.set(colour.set(kind.spot).toArray(), c * 3);
      marks.set(onBody ? [0, 0, 0, 0] : [kind.margin, kind.tips, kind.spots, kind.tail], c * 4);
    }
    const a = q * 4;
    index.push(a, a + 1, a + 2, a, a + 2, a + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("wingPlace", new THREE.BufferAttribute(placement, 3));
  geometry.setAttribute("wingBase", new THREE.BufferAttribute(base, 3));
  geometry.setAttribute("wingEdge", new THREE.BufferAttribute(edge, 3));
  geometry.setAttribute("wingSpot", new THREE.BufferAttribute(spot, 3));
  geometry.setAttribute("wingMarks", new THREE.BufferAttribute(marks, 4));
  geometry.setIndex(index);

  const material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.65, metalness: 0 });
  material.name = "gate butterflies";
  {
    const place = attribute<"vec3">("wingPlace", "vec3");
    const p = place.xy;
    const onBody = place.z;
    const marks = attribute<"vec4">("wingMarks", "vec4");
    // Distances to the outlines in the card's units, below 0 inside. The forewing: a leading edge from the
    // root out to a pointed tip, an outer margin bowed a little out (an arc of a circle), an inner margin back
    // to the body.
    const costa = p.sub(vec2(0, 0.93)).dot(vec2(-0.0617, 0.998));
    const termen = length(p.sub(vec2(-0.194, 1.28))).sub(1.2);
    const dorsum = p.sub(vec2(0.62, 0.4)).dot(vec2(-0.19, -0.982));
    const fore = max(costa, max(termen, dorsum));
    // The hindwing, rounder, behind the forewing and partly under it; a tail on its back edge where the kind has one.
    const oval = length(p.sub(vec2(0.27, 0.4)).div(vec2(0.43, 0.3))).sub(1).mul(0.3);
    const fromRoot = p.sub(vec2(0.35, 0.17));
    const tailWay = vec2(0.1, -0.13);
    const tailAt = fromRoot.dot(tailWay).div(0.1 * 0.1 + 0.13 * 0.13).clamp(0, 1);
    const tail = length(fromRoot.sub(tailWay.mul(tailAt))).sub(0.035).add(float(1).sub(marks.w).mul(0.5));
    const hind = min(oval, tail);
    // The body: an oval, narrower toward the end of the abdomen.
    const across = place.x.sub(0.5).div(mix(float(0.28), float(0.5), smoothstep(0.1, 0.65, place.y)));
    const body = length(vec2(across, place.y.sub(0.5).mul(2))).sub(1).mul(0.1);
    const shape = mix(min(fore, hind), body, onBody);
    material.opacityNode = float(1).sub(smoothstep(-0.01, 0.01, shape));
    material.alphaTest = 0.5;
    material.alphaToCoverage = true;
    // The forewing lies over the hindwing, so its markings win where they meet.
    const inFore = step(fore, 0);
    // A dark margin along the outer edges (not the edges along the body), a dark tip, two spots on the
    // forewing and one on the hindwing.
    const margin = mix(smoothstep(-0.1, -0.025, hind).mul(smoothstep(0.12, 0.3, p.x)), smoothstep(-0.11, -0.025, termen), inFore);
    const tip = float(1).sub(smoothstep(0.24, 0.3, length(p.sub(vec2(0.97, 1))))).mul(inFore);
    const foreSpots = max(
      float(1).sub(smoothstep(0.045, 0.06, length(p.sub(vec2(0.58, 0.73))))),
      float(1).sub(smoothstep(0.035, 0.05, length(p.sub(vec2(0.47, 0.6))))),
    );
    const hindSpot = float(1).sub(smoothstep(0.03, 0.045, length(p.sub(vec2(0.36, 0.38)))));
    const spots = mix(hindSpot, foreSpots, inFore);
    let wing = mix(attribute<"vec3">("wingBase", "vec3"), attribute<"vec3">("wingEdge", "vec3"), max(margin.mul(marks.x), tip.mul(marks.y)));
    wing = mix(wing, attribute<"vec3">("wingSpot", "vec3"), spots.mul(marks.z));
    // Dark fur at the wings' roots.
    material.colorNode = wing.mul(mix(mix(float(0.35), float(1), smoothstep(0.02, 0.1, p.x)), float(1), onBody));
    // Light comes through thin wings: the side away from the sun still shows their colour.
    material.emissiveNode = wing.mul(mix(float(0.08), float(0), onBody));
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-butterflies";
  mesh.frustumCulled = false;

  const at = new THREE.Vector3();
  const before = new THREE.Vector3();
  const target = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const lift = new THREE.Vector3();
  const hinge = new THREE.Vector3();
  const out = new THREE.Vector3();
  const along = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const corner = new THREE.Vector3();
  const vertical = new THREE.Vector3(0, 1, 0);
  let last: number | null = null;

  /** Where a butterfly's loops have it at time t, before the walker pushes it. */
  const loop = (b: Butterfly, t: number, into: THREE.Vector3) => {
    const [r0, r1, r2] = b.rate;
    const [p0, p1, p2, p3, p4, p5] = b.phase;
    into.set(
      b.home.x + b.reachX * (Math.sin(r0 * t + p0) + 0.35 * Math.sin(2.3 * r0 * t + p3)) + 0.1 * Math.sin(7.3 * t + p4),
      b.home.y + 0.35 * Math.sin(r2 * t + p2) + 0.25 * Math.sin(0.37 * r2 * t + p5),
      b.home.z + b.reachZ * (Math.sin(r1 * t + p1) + 0.35 * Math.sin(1.9 * r1 * t + p4)) + 0.1 * Math.sin(6.1 * t + p5),
    );
    return into;
  };

  return {
    mesh,
    material,
    update(time, walker) {
      const dt = last === null ? 0 : Math.min(0.1, Math.max(0, time - last));
      last = time;
      // Quick to dart off, slow to drift back.
      const flee = 1 - Math.exp(-dt / 0.15);
      const settle = 1 - Math.exp(-dt / 0.9);
      for (let i = 0; i < total; i++) {
        const b = flock[i];
        loop(b, time, at);
        loop(b, time - 0.06, before);
        // The walker near sends it up and away; it drifts back once they have gone by.
        target.set(0, 0, 0);
        if (walker) {
          const dx = at.x - walker.x;
          const dz = at.z - walker.z;
          const d = Math.hypot(dx, dz);
          if (d < SHY && Math.abs(at.y - walker.y) < 3.5) {
            const push = (SHY - d) / SHY;
            target.set((dx / Math.max(d, 0.01)) * push * 2.4, push * 1.6, (dz / Math.max(d, 0.01)) * push * 2.4);
          }
        }
        b.away.lerp(target, target.lengthSq() > b.away.lengthSq() ? flee : settle);
        at.add(b.away);
        before.add(b.away);
        // Never down among the leaves or the people's heads.
        at.y = Math.max(at.y, groundUnder(at.x, at.z) + 1.1);
        // Facing the way it flies, nose a little up; the wings beat, or rest half open in a glide.
        forward.subVectors(at, before).setY(0);
        if (forward.lengthSq() < 1e-8) forward.set(0, 0, 1);
        forward.normalize();
        side.set(forward.z, 0, -forward.x);
        const pitch = 0.3;
        up.copy(vertical).multiplyScalar(Math.cos(pitch)).addScaledVector(forward, -Math.sin(pitch));
        forward.multiplyScalar(Math.cos(pitch)).addScaledVector(vertical, Math.sin(pitch));
        const glide = THREE.MathUtils.smoothstep(Math.sin(b.rate[3] * time + b.phase[3]), 0.6, 0.9);
        const flap = 0.25 + 0.95 * (0.5 + 0.5 * Math.sin(Math.PI * 2 * b.beat * time + b.phase[0]));
        const angle = flap + (0.35 + 0.05 * Math.sin(3 * time + b.phase[1]) - flap) * glide;
        // Each beat lifts the body a little.
        lift.copy(at).addScaledVector(vertical, 0.012 * Math.sin(Math.PI * 2 * b.beat * time + b.phase[0] + 1.2) * (1 - glide));
        for (let wing = 0; wing < 2; wing++) {
          const s = wing === 0 ? 1 : -1;
          // Hinged at the side of the body, so that the body shows between the wings from above.
          hinge.copy(lift).addScaledVector(side, s * BODY.width * 0.4);
          out.copy(side).multiplyScalar(s * Math.cos(angle)).addScaledVector(up, Math.sin(angle));
          along.copy(forward);
          normal.crossVectors(s > 0 ? along : out, s > 0 ? out : along).normalize();
          const q = i * 4 + wing;
          for (let k = 0; k < 4; k++) {
            const reach = k === 1 || k === 2 ? WING.reach : 0;
            const length = k < 2 ? WING.length / 2 : -WING.length / 2;
            corner.copy(hinge).addScaledVector(out, reach).addScaledVector(along, length);
            positions.set([corner.x, corner.y, corner.z], (q * 4 + k) * 3);
            normals.set([normal.x, normal.y, normal.z], (q * 4 + k) * 3);
          }
        }
        // The body: a card across it, facing up, and a card upright along it, facing the side.
        for (let card = 0; card < 2; card++) {
          const q = i * 4 + 2 + card;
          const width = card === 0 ? side : up;
          normal.copy(card === 0 ? up : side);
          for (let k = 0; k < 4; k++) {
            const across = k === 1 || k === 2 ? BODY.width / 2 : -BODY.width / 2;
            const length = BODY.ahead + (k < 2 ? BODY.length / 2 : -BODY.length / 2);
            corner.copy(lift).addScaledVector(width, across).addScaledVector(forward, length);
            positions.set([corner.x, corner.y, corner.z], (q * 4 + k) * 3);
            normals.set([normal.x, normal.y, normal.z], (q * 4 + k) * 3);
          }
        }
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.normal.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** Whether the butterflies are near enough the camera to see: within SEEN of the middle of the stairs (camera in the gate's frame). */
export function butterfliesSeen(cameraX: number, cameraZ: number): boolean {
  return Math.hypot(cameraX, cameraZ - 66) < SEEN;
}
