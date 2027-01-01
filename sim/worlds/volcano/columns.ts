import * as THREE from "three/webgpu";
import { attribute, dFdx, dFdy, dot, float, fract, max, normalWorldGeometry, positionGeometry, positionView, positionWorld, sin, smoothstep, vec2, vec3 } from "three/tsl";
import { noise3 } from "../../atmosphere/noise";
import { readColumns, type Scenery } from "../canyon/data";
import { shadeByLand, type Shade } from "../canyon/materials";
import { columnColour } from "./rock";

/** How far down a column's foot is drawn: under the water, metres. */
const FOOT = -8;

/** The basalt columns along the coast: six-sided, packed close, each to its own height. One draw. */
export function createColumns(scenery: Scenery, shade: Shade, shadows: boolean) {
  const list = readColumns(scenery);
  const count = list.length / 3;
  const radius = scenery.columns?.radius ?? 1;
  // A metre tall and one wide, standing on its foot; its edge is worn off at the top. Without a floor, which nothing sees.
  const rings = [[0, 1], [0.985, 1], [1, 0.9]] as const;
  const points: number[] = [];
  const normals: number[] = [];
  const corner = (e: number, r: number) => [Math.sin((e * Math.PI) / 3) * r, Math.cos((e * Math.PI) / 3) * r];
  const quad = (e: number, [y0, r0]: readonly [number, number], [y1, r1]: readonly [number, number], up: number) => {
    const [a, b, c, d] = [corner(e, r0), corner(e + 1, r0), corner(e + 1, r1), corner(e, r1)];
    points.push(a[0], y0, a[1], b[0], y0, b[1], c[0], y1, c[1], a[0], y0, a[1], c[0], y1, c[1], d[0], y1, d[1]);
    const out = corner(e + 0.5, Math.sqrt(1 - up * up));
    for (let i = 0; i < 6; i++) normals.push(out[0], up, out[1]);
  };
  for (let e = 0; e < 6; e++) {
    quad(e, rings[0], rings[1], 0);
    quad(e, rings[1], rings[2], 0.7);
    const [a, b] = [corner(e, 0.9), corner(e + 1, 0.9)];
    points.push(0, 1, 0, a[0], 1, a[1], b[0], 1, b[1]);
    for (let i = 0; i < 3; i++) normals.push(0, 1, 0);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("column", new THREE.InstancedBufferAttribute(list, 3));
  geometry.instanceCount = count;

  const material = new THREE.MeshLambertNodeMaterial();
  material.name = "columns";
  const column = attribute("column", "vec3");
  const high = column.z.sub(FOOT);
  // The worn edge keeps its size however tall the column is.
  const y = positionGeometry.y.greaterThan(0.5).select(high.sub(positionGeometry.y.oneMinus().mul(40)), float(0));
  material.positionNode = vec3(column.x.add(positionGeometry.x.mul(radius)), y.add(FOOT), column.y.add(positionGeometry.z.mul(radius)));
  const p = positionWorld;
  const own = fract(sin(dot(column.xy, vec2(12.9898, 78.233))).mul(43758.5453)).toVarying();
  const pixel = dFdx(positionView).length().mul(dFdy(positionView).length()).sqrt();
  const grit = noise3(p.mul(vec3(1.1, 0.7, 1.1))).mul(smoothstep(0.4, 1.4, pixel).oneMinus());
  // Each is cracked across, every metre or two.
  const across = smoothstep(0.0, 0.1, p.y.div(own.mul(0.9).add(1.3)).add(own.mul(7)).fract().sub(0.5).abs()).oneMinus().mul(smoothstep(0.1, 0.5, max(dFdx(p.y).abs(), dFdy(p.y).abs())).oneMinus()).mul(normalWorldGeometry.y.oneMinus());
  material.colorNode = columnColour(own, p, grit).mul(across.mul(-0.5).add(1));
  // Down between them it is dark.
  const sunk = column.z.sub(p.y).toVarying();
  material.aoNode = smoothstep(0, 9, sunk).oneMinus().mul(0.72).add(0.24);
  shadeByLand(material, shade);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "columns";
  mesh.frustumCulled = false;
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  return {
    mesh,
    count,
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
