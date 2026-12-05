import * as THREE from "three/webgpu";
import {
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  cos,
  float,
  hash,
  instanceIndex,
  mix,
  mx_noise_float,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  texture,
  transformDirection,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import { palette } from "./look";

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

/**
 * A picture of a spray of leaves: a dozen pointed leaves fanned around a twig.
 * Red holds each leaf's brightness, green is 1 where there is a leaf.
 */
function createLeafTexture(random: () => number): THREE.DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  const leaves = 15;
  for (let n = 0; n < leaves; n++) {
    // Leaves start near the middle and point outward, the later ones over the earlier.
    const angle = (n / leaves) * Math.PI * 2 + (random() - 0.5) * 0.9;
    const start = 0.04 + random() * 0.16;
    const length = 0.2 + random() * 0.13;
    const width = length * (0.36 + random() * 0.14);
    const cx = 0.5 + Math.cos(angle) * (start + length / 2);
    const cy = 0.5 + Math.sin(angle) * (start + length / 2);
    const turn = angle + (random() - 0.5) * 0.7;
    const ax = Math.cos(turn);
    const ay = Math.sin(turn);
    const shade = 0.62 + random() * 0.38;
    const reach = Math.ceil((length / 2 + 0.01) * size);
    const px = Math.round(cx * size);
    const py = Math.round(cy * size);
    for (let y = Math.max(0, py - reach); y <= Math.min(size - 1, py + reach); y++) {
      for (let x = Math.max(0, px - reach); x <= Math.min(size - 1, px + reach); x++) {
        const dx = (x + 0.5) / size - cx;
        const dy = (y + 0.5) / size - cy;
        // Along the leaf (-1 at the stalk, 1 at the tip) and across it.
        const along = (dx * ax + dy * ay) / (length / 2);
        const across = (-dx * ay + dy * ax) / (width / 2);
        if (Math.abs(along) >= 1) continue;
        // Widest a little behind the middle, drawn out to a point at the tip.
        const half = Math.pow(1 - along * along, 0.7) * (1 - 0.25 * along);
        if (Math.abs(across) >= half) continue;
        // A darker midrib, and a little lighter toward the edge on one side.
        const rib = Math.abs(across) < 0.1 ? 0.82 : 1;
        const i = (y * size + x) * 4;
        pixels[i] = Math.round(255 * Math.min(1, shade * rib * (0.9 + 0.12 * across)));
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

export class LeafCards {
  readonly mesh: THREE.Mesh;
  readonly count: number;
  private readonly right = uniform(new THREE.Vector3(1, 0, 0));
  private readonly up = uniform(new THREE.Vector3(0, 1, 0));
  private readonly leafTexture: THREE.DataTexture;

  /**
   * @param sources The canopy meshes to cover.
   * @param centre  Where the cover is densest: the place the crowns are looked at from.
   * @param random  A seeded source of numbers in 0..1, so the same cards grow every time.
   */
  constructor(sources: LeafSource[], centre: THREE.Vector3, random: () => number) {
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
    const normals = new Int8Array(capacity * 3);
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
        normals[count * 3] = Math.round(cross.x * 127);
        normals[count * 3 + 1] = Math.round(cross.y * 127);
        normals[count * 3 + 2] = Math.round(cross.z * 127);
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
    geometry.setAttribute("cardNormal", new THREE.InstancedBufferAttribute(normals.subarray(0, count * 3), 3, true));
    geometry.setAttribute("cardData", new THREE.InstancedBufferAttribute(data.subarray(0, count * 4), 4, true));
    geometry.instanceCount = count;
    // The quad itself says nothing about where the cards are: they lie within FAR of the centre.
    geometry.boundingSphere = new THREE.Sphere(centre.clone(), FAR + SIZE_LIMIT);

    this.leafTexture = createLeafTexture(random);
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0 });
    const cardCentre = attribute("cardCentre", "vec3");
    const cardNormal = attribute("cardNormal", "vec3");
    const cardData = attribute("cardData", "vec4");

    // Each card faces the camera, turned by its own angle about the line of sight.
    const spin = cardData.w.mul(Math.PI * 2);
    const corner = positionGeometry.xy;
    const turned = vec2(corner.x.mul(cos(spin)).sub(corner.y.mul(sin(spin))), corner.x.mul(sin(spin)).add(corner.y.mul(cos(spin))));
    const range = cardCentre.sub(cameraPosition).length();
    const width = cardData.x.mul(SIZE_LIMIT).mul(float(1).sub(smoothstep(HIDE_START, HIDE_END, range)));
    material.positionNode = cardCentre.add(vec3(this.right).mul(turned.x).add(vec3(this.up).mul(turned.y)).mul(width));

    // Lit as the crown under it, with each spray tilted its own way so that some catch
    // the sun and some do not.
    const tilt = vec3(hash(instanceIndex), hash(instanceIndex.add(7919)), hash(instanceIndex.add(104729))).sub(0.5);
    const leaning = varying(normalize(cardNormal.add(tilt.mul(0.5)).add(vec3(0, 0.2, 0))));
    material.normalNode = transformDirection(leaning, cameraViewMatrix);

    // Outer leaves are the bright ones, each tree and each spray its own shade. Conifers
    // (the lowest values of the baked shade) stay dark.
    const stand = mx_noise_float(cardCentre.mul(0.018)).mul(0.5).add(0.5);
    const tone = varying(clamp(cardData.z.mul(0.75).add(stand.mul(0.25)).add(hash(instanceIndex.add(31337)).sub(0.5).mul(0.16)).sub(0.05), 0, 1));
    // Down between two crowns little light arrives: the gaps go dark, which is what
    // separates one tree from the next.
    const occlusion = varying(smoothstep(0.15, 0.8, cardData.y));
    const leaf = texture(this.leafTexture, uv());
    const color = mix(rgb(palette.sprayShade), rgb(palette.sprayLit), smoothstep(0.15, 0.9, tone)).mul(leaf.r);
    material.colorNode = color.mul(mix(float(0.4), float(1), occlusion));
    material.aoNode = mix(float(0.4), float(1), occlusion);
    material.maskNode = leaf.g.greaterThan(0.35);

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = "leaf-cards";
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
  }

  /** Turns the cards to face the camera. Call once a frame. */
  update(camera: THREE.Camera): void {
    this.right.value.setFromMatrixColumn(camera.matrixWorld, 0);
    this.up.value.setFromMatrixColumn(camera.matrixWorld, 1);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.leafTexture.dispose();
  }
}
