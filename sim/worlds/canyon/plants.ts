import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cameraViewMatrix, cos, dFdx, dFdy, dot, float, fract, max, mix, normalGeometry, normalize, positionGeometry, positionView, positionWorld, sin, smoothstep, transformDirection, varying, vec3 } from "three/tsl";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { noise3, noise3At } from "../../atmosphere/noise";
import { THINGS, readThings, type Scenery } from "./data";
import { palette } from "./look";
import { PLANTED, shadeByLand, type Shade } from "./materials";

type Vec3Node = THREE.Node<"vec3">;

/** The plants are gathered afresh round the camera each time it has gone this far, metres. */
const STRIDE = 24;

/**
 * What is drawn of each kind, from how far to how far off (metres, over the whole quality): the shape, and how far off it
 * shrinks away to nothing. Where a kind is drawn twice, the plain shape takes over from the full one.
 */
export interface Kind {
  thing: (typeof THINGS)[number];
  from: number;
  to: number;
  shape: () => THREE.BufferGeometry;
  low: readonly [number, number, number];
  high: readonly [number, number, number];
  /** The colour of the snow that lies on top of it, if any does. */
  snow?: readonly [number, number, number];
  /** The light that comes through it, if it is ice: without it a block in shadow is as dark as a rock. */
  glow?: readonly [number, number, number];
  casts: boolean;
}

/** One shape of several, which are used up. */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

/** A crown of several rough lumps, `detail` fine, on a short split trunk; a metre from foot to middle, so that an instance's size is about half its height. */
export function crown(lumps: readonly (readonly [number, number, number, number])[], detail: number, trunk: boolean, rough: number): THREE.BufferGeometry {
  const parts = lumps.map(([x, y, z, r], n) => {
    const ball = mergeVertices(new THREE.IcosahedronGeometry(1, detail).deleteAttribute("uv").deleteAttribute("normal"));
    const at = ball.getAttribute("position");
    for (let i = 0; i < at.count; i++) {
      const [px, py, pz] = [at.getX(i), at.getY(i), at.getZ(i)];
      const out = r * (1 + rough * noise3At(px * 2.3 + n * 7.1, py * 2.3, pz * 2.3) + rough * 0.7 * noise3At(px * 5.1, py * 5.1 + n * 3.3, pz * 5.1));
      // Flat underneath, as a crown is.
      at.setXYZ(i, x + px * out, y + Math.max(py, -0.55) * out * 0.9, z + pz * out);
    }
    ball.computeVertexNormals();
    return ball;
  });
  if (trunk) {
    const stem = new THREE.CylinderGeometry(0.06, 0.13, 0.9, 5, 1, true).deleteAttribute("uv");
    stem.translate(0, 0.35, 0);
    parts.push(mergeVertices(stem));
  }
  return merge(parts);
}

const JUNIPER = [
  [0, 1.1, 0, 0.56], [0.5, 0.82, 0.18, 0.4], [-0.46, 0.9, 0.26, 0.42], [0.08, 0.78, -0.54, 0.4], [-0.18, 1.6, -0.1, 0.36], [0.24, 0.62, 0.54, 0.36],
  [0.3, 1.38, -0.2, 0.34], [-0.52, 0.58, -0.28, 0.34], [0.12, 1.32, 0.34, 0.32], [0.06, 1.92, 0.02, 0.22],
] as const;
/** A rock with a few flat faces, half sunk. */
export function boulder(): THREE.BufferGeometry {
  const rock = mergeVertices(new THREE.IcosahedronGeometry(1, 1).deleteAttribute("uv").deleteAttribute("normal"));
  const at = rock.getAttribute("position");
  const v = new THREE.Vector3();
  const cuts = [[0.9, 0.2, 0.3], [-0.7, 0.5, 0.5], [0.1, 0.95, -0.2], [-0.3, 0.1, -0.95], [0.5, -0.3, -0.8], [-0.9, -0.1, -0.3]].map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize());
  for (let i = 0; i < at.count; i++) {
    v.fromBufferAttribute(at, i);
    for (const cut of cuts) v.addScaledVector(cut, -Math.max(0, v.dot(cut) - 0.68));
    at.setXYZ(i, v.x * 1.15, v.y * 0.85 + 0.18, v.z);
  }
  const flat = rock.toNonIndexed();
  rock.dispose();
  flat.computeVertexNormals();
  return flat;
}

const KINDS: readonly Kind[] = [
  { thing: "juniper", from: 0, to: 150, shape: () => crown(JUNIPER, 2, true, 0.55), low: [0.03, 0.037, 0.02], high: palette.juniperLit, casts: true },
  { thing: "juniper", from: 150, to: PLANTED[1], shape: () => crown([[0, 0.95, 0, 0.8], [0.1, 1.5, 0, 0.5]], 1, false, 0.6), low: [0.03, 0.037, 0.02], high: palette.juniperLit, casts: true },
  { thing: "sage", from: 0, to: 360, shape: () => crown([[0, 0.3, 0, 0.55], [0.4, 0.22, 0.2, 0.4], [-0.3, 0.24, 0.3, 0.42]], 0, false, 0.4), low: [0.13, 0.13, 0.09], high: palette.sage, casts: false },
  { thing: "bush", from: 0, to: 1000, shape: () => crown([[0, 0.8, 0, 0.75], [0.6, 0.55, 0.3, 0.55], [-0.5, 0.6, -0.3, 0.6]], 1, false, 0.45), low: [0.05, 0.08, 0.02], high: palette.bush, casts: true },
  { thing: "boulder", from: 0, to: 700, shape: boulder, low: [0.34, 0.16, 0.09], high: [0.62, 0.36, 0.22], casts: true },
];

/** The junipers, the sage, the bushes by the water and the boulders, drawn round the camera: one draw for each kind and shape. */
export class Plants {
  readonly group = new THREE.Group();
  private readonly things: { x: number; z: number; reach: number; kinds: Float32Array[] }[] = [];
  private readonly drawn: { kind: Kind; geometry: THREE.InstancedBufferGeometry; places: THREE.InstancedBufferAttribute }[] = [];
  private readonly last = new THREE.Vector3(Infinity, 0, 0);

  constructor(scenery: Scenery, shade: Shade, shadows: boolean, private readonly stretch: number, private readonly kinds: readonly Kind[] = KINDS) {
    this.group.name = "plants";
    const totals = THINGS.map(() => 0);
    for (const square of scenery.squares) {
      if (!square.things) continue;
      const all = readThings(scenery, square);
      let from = 0;
      const kinds = square.things.kinds.map((count, k) => {
        totals[k] += count;
        return all.subarray(from * 4, (from += count) * 4);
      });
      this.things.push({ x: square.x, z: square.z, reach: square.size * Math.SQRT1_2, kinds });
    }
    for (const kind of kinds) {
      const shape = kind.shape();
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.setIndex(shape.index);
      for (const name of ["position", "normal"]) geometry.setAttribute(name, shape.getAttribute(name));
      const places = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, totals[THINGS.indexOf(kind.thing)]) * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
      geometry.setAttribute("place", places);
      geometry.instanceCount = 0;
      const mesh = new THREE.Mesh(geometry, this.material(kind, shade));
      mesh.name = `plants: ${kind.thing}`;
      mesh.frustumCulled = false;
      mesh.castShadow = shadows && kind.casts;
      mesh.receiveShadow = true;
      this.drawn.push({ kind, geometry, places });
      this.group.add(mesh);
    }
  }

  private material(kind: Kind, shade: Shade): THREE.MeshLambertNodeMaterial {
    const material = new THREE.MeshLambertNodeMaterial();
    const place = attribute("place", "vec4");
    // Each its own turn, lean and shade, told by where it stands.
    const own = fract(sin(dot(place.xz, vec3(12.9898, 78.233, 0).xy)).mul(43758.5453));
    const turn = own.mul(6.2832);
    const [c, s] = [cos(turn), sin(turn)];
    const turned = (v: Vec3Node): Vec3Node => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
    const away = place.xyz.sub(cameraPosition).length();
    // Comes up out of the ground as it comes within reach, unless a plainer shape of it already stands there.
    const end = kind.to * this.stretch;
    const last = !this.kinds.some((other) => other.thing === kind.thing && other.from === kind.to);
    const grown = last ? smoothstep(end * 0.82, end, away).oneMinus() : float(1);
    const squat = fract(own.mul(7.31)).mul(0.35).add(0.82);
    material.positionNode = place.xyz.add(turned(positionGeometry.mul(vec3(1, squat, 1))).mul(place.w.mul(grown)));
    const normal = varying(turned(normalGeometry));
    const p = positionWorld;
    const pixel = max(dFdx(positionView).length(), dFdy(positionView).length());
    const near = smoothstep(0.1, 0.5, pixel).oneMinus();
    const tone = varying(own);
    const high = varying(positionGeometry.y.clamp(0, 1.8).div(1.8));
    const rock = kind.thing === "boulder";
    const grain = noise3(p.mul(rock ? 1.7 : 3.4)).mul(near);
    const lit = high.mul(0.55).add(tone.mul(0.3)).add(grain.mul(rock ? 0.2 : 0.5)).add(0.08).clamp(0, 1);
    const bare = mix(vec3(...kind.low), vec3(...kind.high), lit);
    material.colorNode = kind.snow ? mix(bare, vec3(...kind.snow), smoothstep(0.45, 0.62, normal.y.add(grain.mul(0.25)).add(tone.mul(0.3)).sub(0.15))) : bare;
    if (kind.glow) material.emissiveNode = vec3(...kind.glow).mul(grain.mul(0.4).add(tone.mul(0.5)).add(0.75));
    // A crown's leaves face every way: its light is broken up by more than its lumps.
    const leaves = rock ? vec3(0) : vec3(noise3(p.mul(5.3)), noise3(p.mul(5.3).add(19.7)), noise3(p.mul(5.3).add(41.3))).mul(near.mul(0.9));
    material.normalNode = transformDirection(normalize(normal.add(leaves)), cameraViewMatrix);
    material.aoNode = high.mul(0.6).add(0.3);
    shadeByLand(material, shade);
    return material;
  }

  update(camera: THREE.Camera): void {
    const eye = camera.position;
    if (this.last.distanceToSquared(eye) < STRIDE * STRIDE) return;
    this.last.copy(eye);
    for (const { kind, geometry, places } of this.drawn) {
      const k = THINGS.indexOf(kind.thing);
      const last = !this.kinds.some((other) => other.thing === kind.thing && other.from === kind.to);
      const to = kind.to * this.stretch + (last ? STRIDE : 0);
      const from = Math.max(0, kind.from * this.stretch);
      let count = 0;
      for (const { x, z, reach, kinds } of this.things) {
        const middle = Math.hypot(x - eye.x, z - eye.z);
        if (middle - reach > to || middle + reach < from - 500) continue;
        const list = kinds[k];
        for (let i = 0; i < list.length; i += 4) {
          const away = Math.hypot(list[i] - eye.x, list[i + 1] - eye.y, list[i + 2] - eye.z);
          if (away < from || away > to) continue;
          places.array[count * 4] = list[i];
          places.array[count * 4 + 1] = list[i + 1];
          places.array[count * 4 + 2] = list[i + 2];
          places.array[count * 4 + 3] = list[i + 3];
          count++;
        }
      }
      geometry.instanceCount = count;
      places.clearUpdateRanges();
      places.addUpdateRange(0, count * 4);
      places.needsUpdate = true;
    }
  }

  info() {
    return { plants: this.drawn.map(({ kind, geometry }) => `${kind.thing} ${geometry.instanceCount}`).join(", ") };
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const child of this.group.children as THREE.Mesh[]) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
  }
}
