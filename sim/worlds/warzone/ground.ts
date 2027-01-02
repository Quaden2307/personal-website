import * as THREE from "three/webgpu";
import { attribute, cameraPosition, dFdx, dFdy, float, mix, normalWorldGeometry, positionView, positionWorld, smoothstep, vec3 } from "three/tsl";
import { bumpNormalUpTo } from "../../atmosphere/bump";
import { noise3, volumeNoise } from "../../atmosphere/noise";
import { shadeByLand, type Shade } from "../canyon/materials";
import { boulder, crown, type Kind } from "../canyon/plants";
import { hazeToward } from "./fires";
import { palette } from "./look";

type FloatNode = THREE.Node<"float">;

const falling = (low: number, high: number, x: FloatNode): FloatNode => smoothstep(low, high, x).oneMinus();
const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** The islands: coral sand at the sea's edge, jungle over nearly all of the rest, its crowns shown as light and dark lumps, dry grass on the ribs, and bare lava where it is too steep for any. */
export function createGround(volume: THREE.Data3DTexture, shade: Shade, toLight: THREE.Vector3): THREE.MeshLambertNodeMaterial {
  const material = new THREE.MeshLambertNodeMaterial();
  material.name = "islands";
  const p = positionWorld;
  const n = normalWorldGeometry;
  const light = attribute<"vec4">("light", "vec4");
  const grain = dFdx(positionView).length().mul(dFdy(positionView).length()).sqrt().toVar();
  const broad = volumeNoise(volume, p.mul(vec3(0.0085, 0.012, 0.0085))).toVar();
  const middling = volumeNoise(volume, p.mul(0.045).add(7.3)).toVar();
  const crowns = noise3(p.mul(0.17)).mul(falling(2.4, 7, grain)).toVar();
  const leaves = noise3(p.mul(0.62)).mul(falling(0.7, 2.2, grain)).toVar();
  const fine = noise3(p.mul(2.3)).mul(falling(0.15, 0.6, grain)).toVar();
  const proud = light.z.sub(0.5).mul(2).toVar();

  const steep = falling(0.3, 0.48, n.y.add(middling.z.mul(0.16)).add(broad.w.mul(0.08)).add(crowns.mul(0.09)).add(leaves.mul(0.07))).toVar();
  const green = mix(rgb(palette.jungle), rgb(palette.leaf), smoothstep(-0.45, 0.6, crowns.add(leaves.mul(0.55)).add(broad.y.mul(0.5))));
  const ribs = smoothstep(0.02, 0.5, proud.mul(0.9).add(broad.x.mul(0.6)).add(middling.y.mul(0.3))).mul(smoothstep(40, 130, p.y));
  const grown = mix(green, rgb(palette.grass).mul(leaves.mul(0.3).add(1)), ribs.mul(0.62));
  // Old flows lie one over the other in the bare rock, each with a dark foot.
  const beds = noise3(vec3(p.x.mul(0.02), p.y.mul(0.16), p.z.mul(0.02))).mul(falling(3, 9, grain)).toVar();
  const bare = mix(rgb(palette.rock), rgb(palette.clay), smoothstep(0, 0.9, broad.z.add(middling.x.mul(0.5)).add(crowns.mul(0.35)).add(leaves.mul(0.3)))).mul(fine.mul(0.3).add(leaves.mul(0.3)).add(middling.w.mul(0.35)).add(beds.mul(0.22)).add(1));
  const sandy = falling(4.4, 7.5, p.y.add(middling.x.mul(2.6)).add(leaves.mul(0.7)));
  const wet = falling(0.7, 2.1, p.y.add(middling.y.mul(0.5)));
  const sand = rgb(palette.sand).mul(fine.mul(0.1).add(leaves.mul(0.08)).add(1)).mul(mix(float(1), float(0.45), wet));
  const colour = mix(mix(grown, bare, steep), sand, sandy).mul(proud.mul(0.4).add(1).clamp(0.45, 1.3)).toVar();
  // What stands far off is given the haze's own colour before the haze is laid over it: along its edge against the sky, where a pixel is half of each, none is.
  const away = p.sub(cameraPosition).toVar();
  const lost = smoothstep(2600, 5200, away.length()).mul(0.9).toVar();
  material.colorNode = colour.mul(lost.oneMinus());
  const relief = crowns.mul(2.1).add(leaves.mul(0.7)).mul(steep.oneMinus()).mul(sandy.oneMinus()).add(middling.x.mul(1.4).add(beds.mul(1.3)).add(leaves.mul(0.5)).mul(steep)).add(fine.mul(0.08));
  material.normalNode = bumpNormalUpTo(relief, falling(0.3, 2.6, grain).mul(0.65).add(0.2));
  material.aoNode = light.x.mul(0.86).add(0.14).mul(proud.mul(0.35).add(1).clamp(0.45, 1));
  material.emissiveNode = mix(colour.mul(vec3(0.2, 0.15, 0.14)).mul(light.y.mul(0.8).add(0.12)), hazeToward(away), lost);
  shadeByLand(material, shade, smoothstep(0, 0.14, n.dot(vec3(toLight.x, toLight.y, toLight.z))));
  material.shadowSide = THREE.FrontSide;
  return material;
}

/** A palm: a leaning stem and a head of fronds that arch over and hang, each of `joints` pieces, seen from both its sides. A metre from foot to middle, as the others. */
function palm(fronds: number, joints: number): THREE.BufferGeometry {
  const points: number[] = [];
  const quad = (a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[]) => points.push(...a, ...b, ...c, ...a, ...c, ...d);
  const bend = (t: number): [number, number] => [0.3 * t * t, 1.5 * t];
  const sides = 5;
  for (let j = 0; j < joints; j++)
    for (let i = 0; i < sides; i++) {
      const at = (k: number, s: number) => {
        const [x, y] = bend(k / joints);
        const r = 0.055 - 0.022 * (k / joints);
        return [x + r * Math.cos((s / sides) * 6.2832), y, r * Math.sin((s / sides) * 6.2832)];
      };
      quad(at(j, i + 1), at(j, i), at(j + 1, i), at(j + 1, i + 1));
    }
  for (let f = 0; f < fronds; f++) {
    const turn = (f / fronds) * 6.2832 + (f % 2) * 0.25;
    const lift = f % 3 === 0 ? 0.5 : 0.24;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const edge = (k: number, side: number) => {
      const t = k / joints;
      const out = 0.92 * t;
      const wide = 0.15 * Math.sin(Math.PI * Math.min(0.98, t * 0.86 + 0.12)) * side;
      // Folded down along its middle, as a frond is.
      return [0.3 + c * out - s * wide, 1.5 + lift * Math.sin(t * 2.5) - 0.62 * t * t - Math.abs(wide) * 0.5, s * out + c * wide];
    };
    for (let k = 0; k < joints; k++)
      for (const side of [-1, 1]) {
        const [a, b, d, e] = [edge(k, 0), edge(k, side), edge(k + 1, side), edge(k + 1, 0)];
        quad(a, b, d, e);
        quad(a, e, d, b);
      }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** What stands on the islands, in the places the scenery keeps for junipers, sage, bushes and boulders (THINGS in ../canyon/data.ts). */
export const KINDS: readonly Kind[] = [
  { thing: "juniper", from: 0, to: 340, shape: () => palm(9, 4), low: [0.05, 0.042, 0.024], high: [0.12, 0.2, 0.045], casts: true },
  { thing: "juniper", from: 340, to: 1700, shape: () => palm(6, 2), low: [0.05, 0.042, 0.024], high: [0.1, 0.17, 0.04], casts: true },
  { thing: "sage", from: 0, to: 420, shape: () => crown([[0, 0.25, 0, 0.5], [0.4, 0.2, 0.2, 0.36], [-0.3, 0.2, 0.3, 0.38]], 0, false, 0.6), low: [0.03, 0.06, 0.015], high: [0.1, 0.17, 0.04], casts: false },
  { thing: "bush", from: 0, to: 1000, shape: () => crown([[0, 0.9, 0, 0.72], [0.6, 0.7, 0.3, 0.5], [-0.5, 0.75, -0.3, 0.56]], 1, false, 0.5), low: [0.02, 0.04, 0.012], high: [0.085, 0.16, 0.035], casts: true },
  { thing: "boulder", from: 0, to: 600, shape: boulder, low: [0.05, 0.046, 0.042], high: [0.2, 0.17, 0.15], casts: true },
];
