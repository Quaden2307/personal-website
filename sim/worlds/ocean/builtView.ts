import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cross, dot, max, mix, normalWorldGeometry, normalize, positionGeometry, positionWorld, smoothstep, uniform, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import { shadeByLand, type Shade } from "../canyon/materials";
import { BUILT, LIGHT } from "./built";

/** How long the lighthouse's lamp takes to go round (s), how far its two beams reach, and how wide they are at the lamp and by their end (m). */
const BEAM = { round: 16, long: 900, from: 2.2, to: 46 } as const;

/** What people built, drawn from the very solids it is felt as (built.ts), and the lighthouse's beams. Two draws. */
export function createBuilt(volume: THREE.Data3DTexture, shade: Shade, shadows: boolean) {
  const group = new THREE.Group();
  group.name = "built";
  const points: number[] = [];
  const paints: number[] = [];
  for (const { solids } of BUILT)
    for (const { triangles, colour, glow } of solids)
      for (let i = 0; i < triangles.length; i += 3) {
        points.push(triangles[i], triangles[i + 1], triangles[i + 2]);
        paints.push(...colour, glow);
      }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("paint", new THREE.Float32BufferAttribute(paints, 4));
  geometry.computeVertexNormals();
  const material = new THREE.MeshLambertNodeMaterial();
  material.name = "built";
  {
    const paint = attribute<"vec4">("paint", "vec4");
    const p = positionWorld;
    const upright = smoothstep(0.35, 0.6, normalWorldGeometry.y.abs()).oneMinus();
    // Weathered: streaked down its walls, patched, and with the lines of its planks, courses or plates.
    const streak = volumeNoise(volume, vec3(p.x.mul(0.5), p.y.mul(0.05), p.z.mul(0.5))).toVar();
    const patch = volumeNoise(volume, p.mul(0.16).add(4.7)).toVar();
    const near = smoothstep(130, 420, p.sub(cameraPosition).length()).oneMinus();
    const lines = smoothstep(0.03, 0.1, p.y.div(1.1).fract().sub(0.5).abs()).oneMinus().mul(near).mul(upright);
    const rust = smoothstep(0.05, 0.5, streak.x.add(patch.z.mul(0.7))).mul(0.4).mul(upright);
    const wet = smoothstep(0.8, 4.5, p.y.add(patch.y.mul(1.5))).mul(0.55).add(0.45);
    const colour = mix(paint.xyz, paint.xyz.mul(0.45).add(vec3(0.05, 0.022, 0.008)), rust).mul(patch.x.mul(0.3).add(streak.y.mul(0.3)).sub(lines.mul(0.3)).add(1)).mul(wet).toVar();
    material.colorNode = colour;
    material.emissiveNode = vec3(1, 0.7, 0.34).mul(paint.w).mul(5).add(colour.mul(0.03));
  }
  shadeByLand(material, shade);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "built";
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;

  // Two beams, the one behind the other, each a strip turned to the eye: bright by the lamp and gone by their end.
  const turn = uniform(new THREE.Vector2(1, 0));
  const strips = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1, 1, 12);
  strips.setIndex(quad.index);
  strips.setAttribute("position", quad.getAttribute("position"));
  strips.setAttribute("side", new THREE.InstancedBufferAttribute(Float32Array.of(1, -1), 1));
  strips.instanceCount = 2;
  const light = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  light.name = "built: beams";
  {
    const way = vec3(turn.x, -0.012, turn.y).mul(attribute<"float">("side", "float"));
    const out = positionGeometry.y.add(0.5);
    const lamp = vec3(LIGHT.x, LIGHT.lamp, LIGHT.z);
    const at = lamp.add(way.mul(out.mul(BEAM.long)));
    const toEye = normalize(cameraPosition.sub(at));
    const across = normalize(cross(way, toEye).add(vec3(0, 1e-4, 0)));
    light.positionNode = at.add(across.mul(positionGeometry.x.mul(mix(BEAM.from, BEAM.to, out)).mul(2)));
    const far = out.toVarying();
    const side = positionGeometry.x.abs().mul(2).toVarying();
    // Seen best nearly along it, as light in mist is.
    const along = max(dot(normalize(way), toEye), 0).pow(6).mul(2.4).add(0.35).toVarying();
    light.colorNode = vec3(1, 0.86, 0.6).mul(side.oneMinus().pow(1.6)).mul(far.oneMinus().pow(2)).mul(along).mul(0.34);
  }
  const beams = new THREE.Mesh(strips, light);
  beams.name = "built: beams";
  beams.frustumCulled = false;
  beams.renderOrder = 4;
  group.add(mesh, beams);
  return {
    group,
    update(time: number) {
      const angle = (time / BEAM.round) * 2 * Math.PI;
      turn.value.set(Math.cos(angle), Math.sin(angle));
    },
    dispose() {
      group.removeFromParent();
      quad.dispose();
      for (const part of [geometry, material, strips, light]) part.dispose();
    },
  };
}
