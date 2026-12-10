/**
 * The tools in the walker's backpack as they are drawn (sim/walk/backpack.ts): a paper dart folded from a sheet of
 * white paper, and the ticket, a card with a red stub. The walker holds them (walker.ts), and paper planes thrown
 * fly as the same dart (paperPlaneView.ts). Besides those, the three lit sticks of incense the walker holds up while
 * offering them at a burner.
 *
 * Each faces -Z with +Y up, like the vehicles and the figures, its middle at its origin.
 */
import * as THREE from "three/webgpu";
import { PAPER_PLANE } from "./paperPlane";

/**
 * The paper's colour, a little warm, and the ticket's card and stub. The paper is a little greyer than white
 * paper: in the gate's strong light whiter would burn out to one flat shape, with no fold or wing to be told apart.
 */
export const PAPER_COLOUR = 0xd8d4ca;
/** Paper is matte, as rough as a surface gets: any smoother and it shines toward a low sun seen across it. */
export const PAPER_ROUGHNESS = 1;
export const TICKET_COLOUR = 0xf3e7cf;
export const STUB_COLOUR = 0xc8432f;

/**
 * A paper dart, 28 cm from nose to tail and 16 cm across: two wings folded up a little from the middle, and the
 * fold hanging under them as a keel, its bottom PAPER_PLANE.keel below the middle. Flat triangles, to be drawn from
 * both sides, with colours to multiply the paper's by (`vertexColors`): darker down into the middle fold and in the
 * keel under the wings, where little light gets, so that the fold shows even where the sun burns the paper white.
 */
export function createPaperPlaneGeometry(): THREE.BufferGeometry {
  const nose = [0, 0.004, -0.16];
  const left = [-0.08, 0.016, 0.12];
  const right = [0.08, 0.016, 0.12];
  const middle = [0, -0.002, 0.12];
  const keel = [0, -PAPER_PLANE.keel, 0.12];
  // Each wing in two, with a crease along it, so that the light falls on it in two shades as on folded paper: the
  // halves next to the middle fold rise more steeply from it than the outer halves, so that the fold shows as a line.
  const leftCrease = [-0.035, 0.009, 0.12];
  const rightCrease = [0.035, 0.009, 0.12];
  const triangles = [
    [nose, left, leftCrease],
    [nose, leftCrease, middle],
    [nose, middle, rightCrease],
    [nose, rightCrease, right],
    [nose, keel, middle],
  ];
  // How much light each corner of each triangle gets, as the triangles above.
  const shades = [
    [1, 1, 0.94],
    [0.96, 0.94, 0.7],
    [0.96, 0.7, 0.94],
    [1, 0.94, 1],
    [0.8, 0.6, 0.66],
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(triangles.flat(2), 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(shades.flat().flatMap((shade) => [shade, shade, shade]), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The ticket: a card 15 cm by 7.5 cm with its stub at the left end, standing upright and facing -Z. */
export function createTicketModel(owned: { dispose(): void }[]): THREE.Group {
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    owned.push(thing);
    return thing;
  };
  const group = new THREE.Group();
  group.name = "ticket";
  const card = new THREE.Mesh(keep(new THREE.BoxGeometry(0.115, 0.075, 0.004)), keep(new THREE.MeshStandardNodeMaterial({ color: TICKET_COLOUR, roughness: 0.8, metalness: 0 })));
  card.position.x = 0.0175;
  const stub = new THREE.Mesh(keep(new THREE.BoxGeometry(0.035, 0.075, 0.0042)), keep(new THREE.MeshStandardNodeMaterial({ color: STUB_COLOUR, roughness: 0.75, metalness: 0 })));
  stub.position.x = -0.0575;
  group.add(card, stub);
  return group;
}

/**
 * Three sticks of incense, lit, as the walker holds them up to offer them: each a red stem and brown incense above
 * it, coloured as the sticks burning in the gate's censer, with an ember at its tip that glows by itself (an unlit
 * material, so it shows as bright in shade as in sun). The sticks stand side by side and fan out a little, their feet
 * together at the origin, where the hand holds them, and their tips INCENSE_STICK.length above it. They are thicker
 * than real ones, as everything the cone-and-ball figure holds is, so that they show from behind the walker.
 */
export const INCENSE_STICK = { length: 0.25, stem: 0.07, radius: 0.0045, ember: 0.0075, apart: 0.013, fan: 0.07 } as const;

export function createIncenseModel(owned: { dispose(): void }[]): THREE.Group {
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    owned.push(thing);
    return thing;
  };
  const { length, stem, radius, ember, apart, fan } = INCENSE_STICK;
  const linear = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
  const stemMaterial = keep(new THREE.MeshStandardNodeMaterial({ color: linear(0.36, 0.022, 0.016), roughness: 0.7, metalness: 0 }));
  const incenseMaterial = keep(new THREE.MeshStandardNodeMaterial({ color: linear(0.16, 0.085, 0.04), roughness: 0.95, metalness: 0 }));
  const emberMaterial = keep(new THREE.MeshBasicNodeMaterial({ color: linear(1, 0.32, 0.06) }));
  const stemShape = keep(new THREE.CylinderGeometry(radius, radius, stem, 6).translate(0, stem / 2, 0));
  const incenseShape = keep(new THREE.CylinderGeometry(radius * 1.1, radius * 1.1, length - stem, 6).translate(0, stem + (length - stem) / 2, 0));
  const emberShape = keep(new THREE.SphereGeometry(ember, 10, 6).translate(0, length, 0));
  const group = new THREE.Group();
  group.name = "incense";
  for (const side of [-1, 0, 1]) {
    const stick = new THREE.Group();
    stick.position.x = side * apart;
    stick.rotation.z = -side * fan;
    stick.add(new THREE.Mesh(stemShape, stemMaterial), new THREE.Mesh(incenseShape, incenseMaterial), new THREE.Mesh(emberShape, emberMaterial));
    group.add(stick);
  }
  return group;
}

/**
 * The kite's reel, as kite flyers in China wind their line on: a wooden spool between two rims lacquered red, its
 * axle across the hand that holds it, the line wound round it in cream. The line leaves it from the top of the wound
 * line, KITE_REEL.wound above its middle; turning the spool (`spool`) about its axle winds the line on or off.
 */
export const KITE_REEL = { rim: 0.058, wound: 0.04, hub: 0.014, width: 0.075, rimThick: 0.009 } as const;

export function createKiteReelModel(owned: { dispose(): void }[]): { reel: THREE.Group; spool: THREE.Group } {
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    owned.push(thing);
    return thing;
  };
  const { rim, wound, hub, width, rimThick } = KITE_REEL;
  const lacquer = keep(new THREE.MeshStandardNodeMaterial({ color: 0x9e1f1a, roughness: 0.45, metalness: 0 }));
  const wood = keep(new THREE.MeshStandardNodeMaterial({ color: 0x8a6239, roughness: 0.7, metalness: 0 }));
  const thread = keep(new THREE.MeshStandardNodeMaterial({ color: 0xe6dccb, roughness: 1, metalness: 0 }));
  // Cylinders stand along +Y: laid along X, the axle across the hand.
  const along = (geometry: THREE.CylinderGeometry) => keep(geometry.rotateZ(Math.PI / 2));
  const reel = new THREE.Group();
  reel.name = "kite reel";
  const spool = new THREE.Group();
  spool.name = "kite reel spool";
  const rimShape = along(new THREE.CylinderGeometry(rim, rim, rimThick, 20));
  for (const side of [-1, 1]) {
    const disc = new THREE.Mesh(rimShape, lacquer);
    disc.position.x = (side * (width - rimThick)) / 2;
    spool.add(disc);
  }
  spool.add(new THREE.Mesh(along(new THREE.CylinderGeometry(wound, wound, width - rimThick * 2, 18)), thread));
  // A bar across the rims, so that the spool is seen to turn.
  const bar = new THREE.Mesh(keep(new THREE.BoxGeometry(width - rimThick * 2, 0.008, 0.008)), wood);
  bar.position.y = (rim + wound) / 2;
  spool.add(bar);
  reel.add(spool);
  // The axle, out through the rims to the hand.
  const axle = new THREE.Mesh(along(new THREE.CylinderGeometry(hub / 2, hub / 2, width + 0.05, 8)), wood);
  axle.position.x = 0.025;
  reel.add(axle);
  return { reel, spool };
}

/**
 * A tanghulu (糖葫芦), as the walker holds it: six hawthorns on a bamboo stick, glossy red under hardened sugar. The
 * stick stands up along +Y from the hand at the origin, its foot TANGHULU.foot below it; the lowest hawthorn sits
 * just clear of the hand and the others go up the stick, each `spacing` above the last. As everything the cone-and-ball
 * figure holds, it is larger than life: real hawthorns are about 2.5 cm across. Eaten from the top, a hawthorn a bite
 * (treats.ts): `berries` lists them from the bottom, for the walker to hide those eaten.
 */
export const TANGHULU = { radius: 0.021, first: 0.085, spacing: 0.04, berries: 6, stick: 0.0035, foot: 0.07, over: 0.014 } as const;

export function createTanghuluModel(owned: { dispose(): void }[]): { model: THREE.Group; berries: THREE.Mesh[] } {
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    owned.push(thing);
    return thing;
  };
  const { radius, first, spacing, berries: count, stick, foot, over } = TANGHULU;
  const model = new THREE.Group();
  model.name = "tanghulu";
  const top = first + spacing * (count - 1) + radius + over;
  const bamboo = keep(new THREE.MeshStandardNodeMaterial({ color: 0xd8c08a, roughness: 0.75, metalness: 0 }));
  const stem = new THREE.Mesh(keep(new THREE.CylinderGeometry(stick, stick, top + foot, 6).translate(0, (top - foot) / 2, 0)), bamboo);
  model.add(stem);
  // Deep red under a glassy coat of sugar: smooth, so that the sun shines off each one.
  const candied = keep(new THREE.MeshStandardNodeMaterial({ color: 0xa8101a, roughness: 0.16, metalness: 0 }));
  // A hawthorn is a little wider than it is tall, with a dimple where its flower was.
  const shape = keep(new THREE.SphereGeometry(radius, 16, 12).scale(1, 0.88, 1));
  const berries: THREE.Mesh[] = [];
  for (let i = 0; i < count; i++) {
    const berry = new THREE.Mesh(shape, candied);
    berry.position.y = first + spacing * i;
    // Each turned a little differently, as they are pushed onto the stick.
    berry.rotation.set(0.3 * Math.sin(i * 2.1), i * 1.3, 0.25 * Math.cos(i * 1.7));
    berries.push(berry);
    model.add(berry);
  }
  return { model, berries };
}

/**
 * A roast sweet potato (烤红薯), as the walker holds it: its foot in a sleeve of brown paper, the rest standing up out
 * of it in its roasted skin, dark purple-brown and charred in patches. The sleeve's middle is at the hand, at the
 * origin; the potato stands along +Y. Eaten from the top (treats.ts): `bitten(left, total)` cuts it down to what is
 * left, the cut showing its golden flesh, and with nothing left only the sleeve is there.
 */
export const SWEET_POTATO = { bottom: -0.05, top: 0.16, widest: 0.034, sleeve: 0.075, sleeveTop: 0.037, sleeveFoot: 0.03, sleeveMiddle: -0.02 } as const;

export function createSweetPotatoModel(owned: { dispose(): void }[], bites: number): { model: THREE.Group; bitten(left: number): void; top(left: number): number } {
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    owned.push(thing);
    return thing;
  };
  const { bottom, top, widest, sleeve, sleeveTop, sleeveFoot, sleeveMiddle } = SWEET_POTATO;
  const model = new THREE.Group();
  model.name = "sweet potato";
  // How wide the potato is at height y: a spindle, blunt at both ends.
  const span = top - bottom;
  const radiusAt = (y: number) => widest * Math.pow(Math.max(0, Math.sin((Math.PI * (y - bottom + 0.01)) / (span + 0.02))), 0.6);
  // Where it is cut down to with `left` bites of `bites` left: from its top down to the sleeve's rim with none left.
  const rim = sleeveMiddle + sleeve / 2;
  const cutAt = (left: number) => rim + (top - rim) * (left / bites);
  // Its skin, reddish purple-brown: a hash of each point picks a few charred patches, and streaks run along it.
  const skinColour = (x: number, y: number, z: number, out: THREE.Color) => {
    const n = Math.sin(x * 431.7 + y * 913.3 + z * 271.9) * 43758.5453;
    const patch = n - Math.floor(n);
    const m = Math.sin(y * 61.1 + Math.atan2(z, x) * 5.1) * 0.5 + 0.5;
    out.setRGB(0.19 + 0.07 * m, 0.045 + 0.015 * m, 0.04 + 0.025 * m, THREE.LinearSRGBColorSpace);
    if (patch > 0.8) out.multiplyScalar(0.4);
    return out;
  };
  const skin = keep(new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, vertexColors: true }));
  // Its flesh, roasted soft and golden, a little sticky and shining.
  const flesh = keep(new THREE.MeshStandardNodeMaterial({ color: 0xf0982e, roughness: 0.42, metalness: 0 }));
  // The potato cut down to each number of bites left, made once: its skin round the side and, but for the whole one, its flesh across the cut.
  const shapes: { side: THREE.BufferGeometry; cut: THREE.BufferGeometry | null }[] = [];
  const colour = new THREE.Color();
  for (let left = 0; left <= bites; left++) {
    const upTo = cutAt(left);
    const points: THREE.Vector2[] = [];
    const rings = 14;
    for (let i = 0; i <= rings; i++) {
      const y = bottom + ((upTo - bottom) * i) / rings;
      // Closed at the foot; the whole one closed at its top too.
      const r = i === 0 || (left === bites && i === rings) ? 0.0005 : radiusAt(y);
      points.push(new THREE.Vector2(r, y));
    }
    const side = keep(new THREE.LatheGeometry(points, 18));
    const position = side.getAttribute("position");
    const colours = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      skinColour(position.getX(i), position.getY(i), position.getZ(i), colour);
      colours[i * 3] = colour.r;
      colours[i * 3 + 1] = colour.g;
      colours[i * 3 + 2] = colour.b;
    }
    side.setAttribute("color", new THREE.BufferAttribute(colours, 3));
    // The cut: flesh across where the last bite was, a little domed, its edge in two bites' arcs, one higher than the other.
    const cut = left === bites ? null : keep(biteCut(radiusAt(upTo) * 0.97, upTo));
    shapes.push({ side, cut });
  }
  const side = new THREE.Mesh(shapes[bites].side, skin);
  const cut = new THREE.Mesh(shapes[0].cut ?? undefined, flesh);
  cut.visible = false;
  // The paper sleeve: brown, open at the top, seen from inside and out.
  const kraft = keep(new THREE.MeshStandardNodeMaterial({ color: 0xb08a5c, roughness: 1, metalness: 0, side: THREE.DoubleSide }));
  const paper = new THREE.Mesh(keep(new THREE.CylinderGeometry(sleeveTop, sleeveFoot, sleeve, 18, 1, true).translate(0, sleeveMiddle, 0)), kraft);
  const base = new THREE.Mesh(keep(new THREE.CircleGeometry(sleeveFoot, 18).rotateX(Math.PI / 2).translate(0, sleeveMiddle - sleeve / 2, 0)), kraft);
  model.add(side, cut, paper, base);
  const bitten = (left: number) => {
    const n = Math.max(0, Math.min(bites, Math.round(left)));
    side.geometry = shapes[n].side;
    side.visible = n > 0;
    const shape = shapes[n].cut;
    cut.visible = shape !== null && n > 0;
    if (shape) cut.geometry = shape;
  };
  return { model, bitten, top: cutAt };
}

/**
 * The flesh across a bite out of the sweet potato at height `at`, `radius` across: a low dome whose rim rises and
 * falls round it in two arcs, as two teeth-marks side by side, the flesh between them standing a little proud.
 */
function biteCut(radius: number, at: number): THREE.BufferGeometry {
  const around = 20;
  const rings = 4;
  const positions: number[] = [];
  const indices: number[] = [];
  positions.push(0, at + radius * 0.3, 0);
  for (let ring = 1; ring <= rings; ring++) {
    const out = ring / rings;
    for (let i = 0; i < around; i++) {
      const angle = (i / around) * Math.PI * 2;
      // Two arcs: the rim highest at the bite's two ends and lowest in the middle of each.
      const arcs = Math.abs(Math.sin(angle)) * 0.012;
      const dome = radius * 0.3 * (1 - out * out);
      positions.push(Math.cos(angle) * radius * out, at + dome + arcs * out - 0.004 * out, Math.sin(angle) * radius * out);
    }
  }
  for (let i = 0; i < around; i++) indices.push(0, 1 + ((i + 1) % around), 1 + i);
  for (let ring = 1; ring < rings; ring++) {
    const inner = 1 + (ring - 1) * around;
    const outer = 1 + ring * around;
    for (let i = 0; i < around; i++) {
      const j = (i + 1) % around;
      indices.push(inner + i, inner + j, outer + i, inner + j, outer + j, outer + i);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
