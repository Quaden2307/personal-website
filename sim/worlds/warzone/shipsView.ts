import * as THREE from "three/webgpu";
import { attribute, cameraPosition, float, hash, max, mix, normalWorldGeometry, positionWorld, sin, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import { shadeByLand, type Shade } from "../canyon/materials";
import { FIRES } from "./look";
import { FLEET, PAINT } from "./ships";

/** The fleet, drawn from the very solids it is felt as (ships.ts): grey paint in plates, streaked with rust and salt, dark at the waterline, and lit by the fires near it. One draw. */
export function createShips(volume: THREE.Data3DTexture, shade: Shade, shadows: boolean) {
  const points: number[] = [];
  const paints: number[] = [];
  for (const { solids } of FLEET)
    for (const { triangles, colour, glow } of solids)
      for (let i = 0; i < triangles.length; i += 3) {
        points.push(triangles[i], triangles[i + 1], triangles[i + 2]);
        paints.push(...colour, glow);
      }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("paint", new THREE.Float32BufferAttribute(paints, 4));
  geometry.computeVertexNormals();
  const clock = uniform(0);
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.62, metalness: 0.15 });
  material.name = "ships";
  {
    const paint = attribute<"vec4">("paint", "vec4");
    const p = positionWorld;
    const upright = smoothstep(0.35, 0.6, normalWorldGeometry.y.abs()).oneMinus().toVar();
    const streak = volumeNoise(volume, vec3(p.x.mul(0.42), p.y.mul(0.035), p.z.mul(0.42))).toVar();
    const patch = volumeNoise(volume, p.mul(0.11).add(4.7)).toVar();
    const near = smoothstep(160, 620, p.sub(cameraPosition).length()).oneMinus().toVar();
    // The seams of her plates: long level ones, and short upright ones that step from course to course.
    const along = p.x.add(p.z).mul(0.72);
    const course = p.y.div(4.3);
    const seam = smoothstep(0.006, 0.03, course.fract().sub(0.5).abs()).oneMinus();
    const joint = smoothstep(0.002, 0.008, along.div(21).add(course.add(0.5).floor().mul(0.37)).fract().sub(0.5).abs()).oneMinus().mul(0.6);
    const plates = seam.max(joint).mul(near).mul(upright);
    // Portholes along her hull, some with a lamp still lit behind them.
    const [column, row] = [along.div(4.6), p.y.sub(7.4).div(3.4)];
    const hole = vec2(column.fract().sub(0.5).mul(4.6), row.fract().sub(0.5).mul(3.4)).length();
    const hull = smoothstep(0.004, 0.012, paint.xyz.sub(vec3(0.1, 0.115, 0.13)).abs().dot(vec3(1))).oneMinus().mul(smoothstep(6.5, 7.2, p.y)).mul(smoothstep(18, 19, p.y).oneMinus()).mul(upright);
    const portholes = smoothstep(0.3, 0.45, hole).oneMinus().mul(hull).mul(smoothstep(280, 760, p.sub(cameraPosition).length()).oneMinus()).toVar();
    const lamps = portholes.mul(hash(column.floor().add(row.floor().mul(57)).add(4000)).greaterThan(0.45).select(float(1), float(0)));
    // On deck, planks.
    const planks = smoothstep(0.1, 0.25, p.x.sub(p.z).div(1.7).fract().sub(0.5).abs()).oneMinus().mul(smoothstep(60, 240, p.sub(cameraPosition).length()).oneMinus()).mul(upright.oneMinus());
    const rust = smoothstep(0.12, 0.6, streak.x.add(patch.z.mul(0.6))).mul(smoothstep(2, 15, p.y).oneMinus().mul(0.6).add(0.14)).mul(upright);
    const boot = smoothstep(1.6, 2.1, p.y.add(patch.y.mul(0.3))).oneMinus();
    const salt = smoothstep(2, 5.5, p.y.add(streak.y.mul(2))).oneMinus().mul(smoothstep(1.9, 2.3, p.y)).mul(0.25);
    const weathered = mix(paint.xyz, vec3(0.15, 0.062, 0.028), rust).mul(patch.x.mul(0.28).add(streak.y.mul(0.3)).sub(plates.mul(0.2)).sub(portholes.mul(0.8)).sub(planks.mul(0.2)).add(1));
    // The wreck's sides, the only ones of this paint: blackened above where she burns, blistered to bare metal, and holed by shells.
    const burnt = smoothstep(0.004, 0.012, paint.xyz.sub(vec3(...PAINT.wreck)).abs().dot(vec3(1))).oneMinus().toVar();
    const [cell, tier] = [along.div(17), p.y.div(12)];
    const spot = hash(cell.floor().add(tier.floor().mul(91)).add(700)).toVar();
    const shot = vec2(cell.fract().sub(spot.mul(0.4).add(0.3)).mul(17), tier.fract().sub(hash(spot.mul(5000)).mul(0.4).add(0.3)).mul(12)).length().add(patch.y.mul(0.9)).sub(spot.mul(2.4)).toVar();
    const holed = smoothstep(0, 0.35, shot).oneMinus().mul(spot.greaterThan(0.5).select(float(1), float(0)));
    const torn = smoothstep(0.2, 3.2, shot).oneMinus().mul(spot.greaterThan(0.5).select(float(1), float(0)));
    const soot = smoothstep(-0.35, 0.5, volumeNoise(volume, vec3(p.x.mul(0.021), p.y.mul(0.03).sub(0.6), p.z.mul(0.021))).x.add(p.y.sub(4).mul(0.03)));
    const blister = smoothstep(0.1, 0.42, patch.z.add(streak.x.mul(0.5))).mul(0.55);
    const charred = mix(mix(weathered, vec3(0.13, 0.05, 0.024), max(blister, torn.mul(0.75))), vec3(0.016, 0.013, 0.012), max(soot.mul(0.9), holed));
    const colour = mix(mix(mix(weathered, charred, burnt), vec3(0.3, 0.3, 0.29), salt), vec3(0.03, 0.016, 0.014), boot.mul(0.85)).toVar();
    material.colorNode = colour;
    // What the fires throw on what is near them, never quite steady.
    let warm: THREE.Node<"vec3"> = vec3(0);
    FIRES.forEach(({ at, wide, high }, i) => {
      const off = p.sub(vec3(at[0], at[1] + high * 0.35, at[2])).toVar();
      const flicker = sin(clock.mul(9 + i)).mul(sin(clock.mul(5.3 + i * 0.7))).mul(0.16).add(1);
      warm = warm.add(vec3(1, 0.36, 0.08).mul(float(wide * wide * 1.3).div(off.dot(off).add(wide * wide * 0.4))).mul(flicker));
    });
    material.emissiveNode = vec3(1, 0.62, 0.3).mul(paint.w).mul(paint.xyz).mul(4.4).add(vec3(2.6, 1.35, 0.5).mul(lamps)).add(colour.mul(warm).mul(smoothstep(-330, 0, p.x).oneMinus())).add(colour.mul(vec3(0.05, 0.05, 0.065)));
  }
  shadeByLand(material, shade);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "ships";
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  return {
    mesh,
    update(time: number) {
      clock.value = time;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
