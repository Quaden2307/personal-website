import * as THREE from "three/webgpu";
import {
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  cos,
  dot,
  float,
  hash,
  instanceIndex,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  pow,
  sin,
  smoothstep,
  step,
  texture,
  transformDirection,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import { palette } from "./look";
import { FoliageLighting, canopyClumps, foliageKey, leafTransmission, type SceneLight } from "./materials";
import { noise3 } from "../../atmosphere/noise";

/**
 * Sprays of leaves on the crowns near the camera.
 *
 * The baked canopy is a smooth, lumpy skin: right from far away, but close up
 * it reads as moss. Real crowns have a ragged edge and a surface of separate
 * sprays that catch the light one by one. So the crowns within a few hundred
 * metres of a chosen spot are covered in small cards, each a picture of a
 * spray of leaves that always faces the camera, standing a little proud of the
 * skin and lit as the crown under it is lit.
 *
 * The cards are scattered when the world loads, from the canopy meshes
 * themselves, so they cost nothing to download.
 */

/** A canopy mesh to cover, and the transform that takes its vertices to world metres. */
export interface LeafSource {
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  /** Whether these leaves grow on rock (the plants on the pillars), which keeps the sun from shining through them from behind. */
  onRock?: boolean;
}

/**
 * Cards per square metre of crown and the width of a card in metres, by distance from the
 * centre: fewer, larger cards cover the crowns further away. Past the last distance there
 * are none.
 */
const COVER: readonly { distance: number; density: number; size: number }[] = [
  { distance: 0, density: 1.3, size: 1.0 },
  { distance: 100, density: 1.3, size: 1.1 },
  { distance: 320, density: 0.3, size: 2.2 },
  { distance: 640, density: 0.07, size: 3.6 },
];
const FAR = COVER[COVER.length - 1].distance;
/** Sizes are stored in a byte, as a fraction of this. */
const SIZE_LIMIT = 5;
/** Never more cards than this, whatever the area. */
const MAX_CARDS = 300_000;
/** Seen from further away than this, the cards shrink to nothing. */
const HIDE_START = 760;
const HIDE_END = 900;

/** Cards per square metre, and their width in metres, where the cover is full. */
export const FULL_DENSITY = COVER[0].density;
export const FULL_SIZE = COVER[0].size;

/** COVER's density at a distance from the centre, as a node: piecewise straight, 0 past the last distance. */
export function coverDensityNode(distance: FloatNode): FloatNode {
  let density: FloatNode = float(COVER[0].density);
  for (let i = 1; i < COVER.length; i++) {
    const from = COVER[i - 1];
    const to = COVER[i];
    density = density.add(clamp(distance.sub(from.distance).div(to.distance - from.distance), 0, 1).mul(to.density - from.density));
  }
  return density.mul(float(1).sub(step(FAR, distance)));
}

/**
 * The cover that follows the camera over the pillars' plants (see rockLeaves.ts): full
 * density out to `full` metres, then thinning with distance (see NEAR_THINNING) while the
 * cards grow to keep the plants covered; none past `range`.
 */
export interface NearCover {
  full: number;
  range: number;
}
/**
 * Toward the edge of a near cover the last cards shrink away one by one, each at its own
 * distance within this many metres short of it, over NEAR_STEP metres each, so that no ring
 * of cards changes at once ahead of the camera.
 */
export const NEAR_HANDOVER = 30;
export const NEAR_STEP = 8;
/**
 * Past a near cover's `full` distance its density falls as (full / distance) to this power,
 * and its cards widen as (distance / full) to half of it, so that they cover the plants as
 * fully as close up. At 2 each card would stay the same size on screen; a little less keeps
 * the far plants finer grained, as the cards around the viewpoint are (COVER), for a few more cards.
 */
export const NEAR_THINNING = 1.5;

/** The share of its cards that a patch of plants whose nearest point is this far away needs, 0 to 1. */
export function nearShare(distance: number, cover: NearCover): number {
  if (distance > cover.range) return 0;
  if (distance <= cover.full) return 1;
  return (cover.full / distance) ** NEAR_THINNING;
}

/**
 * A near cover's density at a distance from the camera, as a node. `full` is a node, as the
 * cover can draw it in when its cards run short (see RockLeaves); `jitter` (0 to 1) moves the
 * card's own edge in from the cover's edge.
 */
export function nearDensityNode(distance: FloatNode, full: FloatNode, range: number, jitter: FloatNode): FloatNode {
  const edge = float(range).sub(jitter.mul(NEAR_HANDOVER));
  const share = min(float(1), pow(full.div(max(distance, 0.001)), NEAR_THINNING));
  return share.mul(FULL_DENSITY).mul(float(1).sub(smoothstep(edge.sub(NEAR_STEP), edge, distance)));
}

/**
 * Where the cards around the viewpoint and those of a near cover meet on a pillar, each card
 * is drawn only where its own cover is the denser, with the line between them a little
 * different for each card (`spread`, 0 to 1) so that the change is a scatter, not an edge:
 * 1 where the viewpoint's cards should be drawn, 0 where the near cover's should.
 */
export function viewpointCoverWins(viewpointDensity: FloatNode, nearDensity: FloatNode, spread: FloatNode): FloatNode {
  const line = viewpointDensity.mul(spread.mul(0.5).add(1));
  return float(1).sub(smoothstep(line, line.mul(1.2).add(0.0001), nearDensity));
}

/** Density and size at a distance from the centre, read off COVER. */
function coverAt(distance: number): { density: number; size: number } {
  if (distance >= FAR) return { density: 0, size: 0 };
  let i = 1;
  while (COVER[i].distance < distance) i++;
  const from = COVER[i - 1];
  const to = COVER[i];
  const t = (distance - from.distance) / (to.distance - from.distance);
  return { density: from.density + (to.density - from.density) * t, size: from.size + (to.size - from.size) * t };
}

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** How brightly the cards glow where the sun shines through them toward the camera: the outer ones most, the inner ones, in the shade of the rest, barely. */
const CARD_GLOW = 5.5;
/** How much of that glow the leaves on the shaded side of a crown keep. */
const GLOW_IN_SHADE = 0.15;

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

/**
 * A picture of a clump of leaves: a few dozen small pointed leaves, crowded toward the
 * middle and thinning out toward the edge, each turned its own way. Seen from a little
 * way off it reads as leafy texture with a ragged outline, not as one star of leaves.
 * Red holds each leaf's brightness, green is 1 where there is a leaf.
 */
export function createLeafTexture(random: () => number): THREE.DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  const leaves = 46;
  for (let n = 0; n < leaves; n++) {
    // Where the leaf sits: most near the middle, a few out at the edge.
    const reach = 0.4 * Math.sqrt(random()) * (0.55 + 0.45 * random());
    const around = random() * Math.PI * 2;
    const cx = 0.5 + Math.cos(around) * reach;
    const cy = 0.5 + Math.sin(around) * reach;
    const length = 0.09 + random() * 0.09;
    const width = length * (0.38 + random() * 0.16);
    // Leaves point roughly outward from the twig, with plenty of scatter.
    const turn = around + (random() - 0.5) * 2.2;
    const ax = Math.cos(turn);
    const ay = Math.sin(turn);
    // Leaves drawn later lie on top: they are a little brighter, as the outer leaves of a clump are.
    const shade = 0.5 + 0.3 * random() + 0.2 * (n / leaves);
    const half = Math.ceil((length / 2 + 0.01) * size);
    const px = Math.round(cx * size);
    const py = Math.round(cy * size);
    for (let y = Math.max(0, py - half); y <= Math.min(size - 1, py + half); y++) {
      for (let x = Math.max(0, px - half); x <= Math.min(size - 1, px + half); x++) {
        const dx = (x + 0.5) / size - cx;
        const dy = (y + 0.5) / size - cy;
        // Along the leaf (-1 at the stalk, 1 at the tip) and across it.
        const along = (dx * ax + dy * ay) / (length / 2);
        const across = (-dx * ay + dy * ax) / (width / 2);
        if (Math.abs(along) >= 1) continue;
        // Widest a little behind the middle, drawn out to a point at the tip.
        const edge = Math.pow(1 - along * along, 0.7) * (1 - 0.25 * along);
        if (Math.abs(across) >= edge) continue;
        // A darker midrib, and one half of the leaf a little lighter than the other.
        const rib = Math.abs(across) < 0.12 ? 0.85 : 1;
        const i = (y * size + x) * 4;
        pixels[i] = Math.round(255 * Math.min(1, shade * rib * (0.92 + 0.1 * Math.sign(across))));
        pixels[i + 1] = 255;
        pixels[i + 2] = 0;
        pixels[i + 3] = 255;
      }
    }
  }
  const leafTexture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  leafTexture.generateMipmaps = true;
  leafTexture.minFilter = THREE.LinearMipmapLinearFilter;
  leafTexture.magFilter = THREE.LinearFilter;
  leafTexture.needsUpdate = true;
  return leafTexture;
}

/** A card of leaves, as nodes: see createCardMaterial. */
export interface CardNodes {
  /** Where the card's middle is, world metres. */
  centre: Vec3Node;
  /** The crown's outward normal under the card. */
  normal: Vec3Node;
  /** The card's width, metres: 0 hides it. */
  width: FloatNode;
  /** Its turn about the line of sight, radians. */
  spin: FloatNode;
  /** Its shade of green, 0 (darkest) to 1. */
  tone: FloatNode;
  /** How much light gets down to it, 0 to 1: low between crowns. */
  occlusion: FloatNode;
  /** 1 where the leaves grow on rock, which keeps the sun from shining through them from behind (by default 0). */
  onRock?: FloatNode;
  /** A number of the card's own, for the tilt of its leaves (by default, its instance's number). */
  seed?: THREE.Node<"uint">;
  /** On the baked canopy, its clumps of leaves under the card (see canopyClumps): over the shade between two clumps a card is shaded as the skin there is. */
  clumps?: FloatNode;
}

/**
 * The material of the cards of leaves, here around the viewpoint and on the crowns around
 * the camera (see crowns.ts). Each card faces the camera (right and up are the camera's
 * axes, kept up to date by the owner), turned by its own angle about the line of sight, and
 * is lit as the crown under it is lit, with each clump tilted a little its own way.
 */
export function createCardMaterial(card: CardNodes, view: { right: Vec3Node; up: Vec3Node }, leafTexture: THREE.Texture, light: SceneLight): THREE.MeshStandardNodeMaterial {
  // Matt: shinier, the cards on the sides of a crown, whose leaves are lit as the crown's
  // surface there and so meet the eye nearly edge on, caught white glints in clusters that
  // read as blossom. The glow of the sun through the leaves is what makes them bright.
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 });
  const key = foliageKey(light);
  const corner = positionGeometry.xy;
  const turned = vec2(corner.x.mul(cos(card.spin)).sub(corner.y.mul(sin(card.spin))), corner.x.mul(sin(card.spin)).add(corner.y.mul(cos(card.spin))));
  material.positionNode = card.centre.add(view.right.mul(turned.x).add(view.up.mul(turned.y)).mul(card.width));

  const seed = card.seed ?? instanceIndex;
  // Each card leans a little its own way: enough to break up the light, not so much that
  // neighbouring cards turn lit and dark at random, which reads as a carpet of bright dots
  // instead of a crown with a lit side and a shaded side.
  const tilt = vec3(hash(seed), hash(seed.add(7919)), hash(seed.add(104729))).sub(0.5);
  const leaning = varying(normalize(card.normal.add(tilt.mul(0.12)).add(vec3(0, 0.08, 0))));
  // The crown's own surface under the card, for what depends on the crown as a whole.
  const skin = varying(normalize(card.normal));
  material.normalNode = transformDirection(leaning, cameraViewMatrix);

  // On the baked canopy a card takes the tone and shade of the clump of leaves under it,
  // as the skin does (createCanopyMaterial), so cards over the shade between two clumps
  // stay dark there instead of standing out as bright specks from a few hundred metres.
  const clumps = card.clumps;
  const tone = varying(clumps ? card.tone.add(clumps.sub(0.45).mul(0.42)) : card.tone);
  // Down between two crowns little light arrives: the gaps go dark, which is what
  // separates one tree from the next.
  const occlusion = varying(clumps ? card.occlusion.mul(mix(float(0.4), float(1), smoothstep(0.1, 0.6, clumps))) : card.occlusion);
  const leaf = texture(leafTexture, uv());
  const color = mix(rgb(palette.sprayShade), rgb(palette.sprayLit), smoothstep(0.15, 0.9, tone)).mul(leaf.r);
  material.colorNode = color.mul(mix(float(0.25), float(1), occlusion));
  material.aoNode = mix(float(0.25), float(1), occlusion);
  material.emissiveNode = leafTransmission(color, leaning, light, occlusion);
  if (light.sun) {
    // Toward the low sun the leaves glow yellow-green with the light through them, as the
    // crowns do (see createCanopyMaterial): the brightest foliage in the photo is there.
    // The light arriving already carries the sun's strength, hence the division.
    const toCard = varying(normalize(card.centre.sub(cameraPosition)));
    const sun = uniform(light.sun);
    let toward: FloatNode = pow(clamp(dot(toCard, sun), 0, 1), 1.5);
    // The light has to reach a leaf before it can come through it: only leaves on the side of
    // a crown that faces the sun glow, and those on the side toward the eye, in the crown's own
    // shade, barely. So each crown shows a glowing rim on its sunward side, as in the photo,
    // instead of every leaf glowing alike. Leaves on a pillar wall have rock behind them: only
    // those on a wall that faces the sun get any sun at all.
    const sunward = smoothstep(-0.25, 0.55, dot(skin, sun));
    toward = toward.mul(mix(float(GLOW_IN_SHADE), float(1), sunward));
    if (card.onRock) toward = toward.mul(mix(float(1), smoothstep(-0.2, 0.5, dot(leaning, sun)), varying(card.onRock)));
    const through = rgb(palette.sprayLit).mul(toward.mul(occlusion).mul(occlusion).mul(CARD_GLOW / light.intensity)).mul(leaf.r);
    // Added to the direct light, which the sun's shadows have already dimmed, rather than as
    // emitted light: leaves on the shaded side of a pillar, or down in the shadow of a crown,
    // get no sun to let through and must not glow.
    material.setupLightingModel = () => new FoliageLighting(key, through);
  } else if (key) {
    material.setupLightingModel = () => new FoliageLighting(key);
  }
  // The leaves' outline. With multisampling each pixel on an edge is covered in proportion
  // to the soft edge of the picture, so the edges stay smooth as the cards move instead of
  // crawling and sparkling; without it, a hard cut at the same place.
  material.opacityNode = leaf.g;
  material.alphaTest = 0.35;
  material.alphaToCoverage = true;
  return material;
}

export class LeafCards {
  readonly mesh: THREE.Mesh;
  readonly count: number;
  private readonly right = uniform(new THREE.Vector3(1, 0, 0));
  private readonly up = uniform(new THREE.Vector3(0, 1, 0));
  private readonly leafTexture: THREE.DataTexture;
  private readonly centre: THREE.Vector3;
  private readonly camera = new THREE.Vector3();

  /**
   * @param sources The canopy meshes to cover.
   * @param centre  Where the cover is densest: the place the crowns are looked at from.
   * @param random  A seeded source of numbers in 0..1, so the same cards grow every time.
   * @param light   The sun, for the light that comes through the leaves from behind.
   * @param near    The cover that follows the camera over the pillars (see rockLeaves.ts), if
   *                there is one, with its full distance as a node: where it is the denser, the
   *                cards here on the pillars give way to it.
   */
  constructor(sources: LeafSource[], centre: THREE.Vector3, random: () => number, light: SceneLight, near?: { full: FloatNode; range: number }) {
    this.centre = centre.clone();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const cross = new THREE.Vector3();
    const na = new THREE.Vector3();
    const nb = new THREE.Vector3();
    const nc = new THREE.Vector3();
    const mid = new THREE.Vector3();

    // First pass: how many cards the area asks for, to thin them all alike if that is too many.
    let wanted = 0;
    const eachTriangle = (visit: (source: LeafSource, ia: number, ib: number, ic: number, area: number, density: number) => void) => {
      for (const source of sources) {
        const position = source.geometry.getAttribute("position");
        const index = source.geometry.getIndex();
        if (!index) continue;
        for (let t = 0; t < index.count; t += 3) {
          const ia = index.getX(t);
          const ib = index.getX(t + 1);
          const ic = index.getX(t + 2);
          a.fromBufferAttribute(position, ia).applyMatrix4(source.matrix);
          b.fromBufferAttribute(position, ib).applyMatrix4(source.matrix);
          c.fromBufferAttribute(position, ic).applyMatrix4(source.matrix);
          mid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
          const density = coverAt(mid.distanceTo(centre)).density;
          if (density <= 0) continue;
          const area = cross.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).length() / 2;
          visit(source, ia, ib, ic, area, density);
        }
      }
    };
    eachTriangle((_source, _ia, _ib, _ic, area, density) => {
      wanted += area * density;
    });
    const thin = Math.min(1, (MAX_CARDS * 0.97) / Math.max(1, wanted));

    const capacity = Math.min(MAX_CARDS, Math.ceil(wanted * thin * 1.05) + 16);
    const centres = new Float32Array(capacity * 3);
    const normals = new Int8Array(capacity * 4);
    const data = new Uint8Array(capacity * 4);
    let count = 0;
    eachTriangle((source, ia, ib, ic, area, density) => {
      const expected = area * density * thin;
      let cards = Math.floor(expected);
      if (random() < expected - cards) cards++;
      if (cards === 0 || count + cards > capacity) return;
      const normal = source.geometry.getAttribute("normal");
      const color = source.geometry.getAttribute("color");
      na.fromBufferAttribute(normal, ia).transformDirection(source.matrix);
      nb.fromBufferAttribute(normal, ib).transformDirection(source.matrix);
      nc.fromBufferAttribute(normal, ic).transformDirection(source.matrix);
      for (let n = 0; n < cards; n++) {
        let u = random();
        let v = random();
        if (u + v > 1) {
          u = 1 - u;
          v = 1 - v;
        }
        const w = 1 - u - v;
        mid.set(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v);
        cross.set(na.x * w + nb.x * u + nc.x * v, na.y * w + nb.y * u + nc.y * v, na.z * w + nb.z * u + nc.z * v).normalize();
        const size = coverAt(mid.distanceTo(centre)).size * (0.75 + 0.5 * random());
        // The card stands a little proud of the crown's skin, so its edge breaks the outline.
        mid.addScaledVector(cross, size * 0.18);
        centres[count * 3] = mid.x;
        centres[count * 3 + 1] = mid.y;
        centres[count * 3 + 2] = mid.z;
        normals[count * 4] = Math.round(cross.x * 127);
        normals[count * 4 + 1] = Math.round(cross.y * 127);
        normals[count * 4 + 2] = Math.round(cross.z * 127);
        normals[count * 4 + 3] = source.onRock ? 127 : 0;
        // Baked vertex colours: ambient occlusion in red, the tree's own shade of green in blue.
        const occlusion = color ? color.getX(ia) * w + color.getX(ib) * u + color.getX(ic) * v : 1;
        const hue = color ? color.getZ(ia) * w + color.getZ(ib) * u + color.getZ(ic) * v : 0.5;
        data[count * 4] = Math.round(Math.min(1, size / SIZE_LIMIT) * 255);
        data[count * 4 + 1] = Math.round(Math.min(1, Math.max(0, occlusion)) * 255);
        data[count * 4 + 2] = Math.round(Math.min(1, Math.max(0, hue)) * 255);
        data[count * 4 + 3] = Math.floor(random() * 256);
        count++;
      }
    });
    this.count = count;

    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.setAttribute("cardCentre", new THREE.InstancedBufferAttribute(centres.subarray(0, count * 3), 3));
    geometry.setAttribute("cardNormal", new THREE.InstancedBufferAttribute(normals.subarray(0, count * 4), 4, true));
    geometry.setAttribute("cardData", new THREE.InstancedBufferAttribute(data.subarray(0, count * 4), 4, true));
    geometry.instanceCount = count;
    // The quad itself says nothing about where the cards are: they lie within FAR of the centre.
    geometry.boundingSphere = new THREE.Sphere(centre.clone(), FAR + SIZE_LIMIT);

    this.leafTexture = createLeafTexture(random);
    const cardCentre = attribute("cardCentre", "vec3");
    // The skin's normal under the card, and in w whether the leaves grow on rock.
    const cardNormal = attribute("cardNormal", "vec4");
    const cardData = attribute("cardData", "vec4");
    const range = cardCentre.sub(cameraPosition).length();
    // Each tree and each clump its own shade, from the same range as the crown under it, a
    // little brighter, as the outer leaves are. Conifers (the lowest values of the baked
    // shade) stay dark.
    const stand = noise3(cardCentre.mul(0.018)).mul(0.5).add(0.5);
    let width: FloatNode = cardData.x.mul(SIZE_LIMIT).mul(float(1).sub(smoothstep(HIDE_START, HIDE_END, range)));
    if (near) {
      // On the pillars, the cards around the camera take over wherever they are the denser:
      // close to a pillar far from here, where these are few and large.
      const ours = coverDensityNode(cardCentre.sub(uniform(centre.clone())).length());
      const theirs = nearDensityNode(range, near.full, near.range, hash(instanceIndex.add(977)));
      width = width.mul(mix(float(1), viewpointCoverWins(ours, theirs, hash(instanceIndex.add(4242))), cardNormal.w));
    }
    const material = createCardMaterial(
      {
        centre: cardCentre,
        normal: cardNormal.xyz,
        width,
        spin: cardData.w.mul(Math.PI * 2),
        tone: clamp(cardData.z.mul(0.75).add(stand.mul(0.25)).add(hash(instanceIndex.add(31337)).sub(0.5).mul(0.16)).sub(0.05), 0, 1),
        occlusion: smoothstep(0.15, 0.8, cardData.y),
        onRock: cardNormal.w,
        clumps: canopyClumps(cardCentre),
      },
      { right: this.right, up: this.up },
      this.leafTexture,
      light,
    );

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = "leaf-cards";
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
  }

  /** Turns the cards to face the camera. Call once a frame. */
  update(camera: THREE.Camera): void {
    this.right.value.setFromMatrixColumn(camera.matrixWorld, 0);
    this.up.value.setFromMatrixColumn(camera.matrixWorld, 1);
    // All the cards lie within FAR of the centre and shrink to nothing HIDE_END from the
    // camera: from further away than both, skip them rather than work out each one to hide it.
    this.mesh.visible = this.camera.setFromMatrixPosition(camera.matrixWorld).distanceTo(this.centre) < FAR + HIDE_END + SIZE_LIMIT;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.leafTexture.dispose();
  }
}
