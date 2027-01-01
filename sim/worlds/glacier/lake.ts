import * as THREE from "three/webgpu";
import { Fn, If, cameraPosition, clamp, dFdx, dFdy, dot, float, max, mix, normalize, positionView, positionWorld, pow, reflect, smoothstep, vec2, vec3 } from "three/tsl";
import { volumeNoise, worley2Pair } from "../../atmosphere/noise";
import type { Sky } from "../../atmosphere/sky";
import type { Shade } from "../canyon/materials";
import type { Aurora } from "./aurora";
import { atmosphere, palette } from "./look";

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** The sheet: its middle and its sizes on the map, metres. All but the lake itself lies under the land. */
const SHEET = { x: 30, z: 1800, wide: 1900, long: 1800 } as const;
/** How far a reflection is followed over the land (m). */
const LOOKS = [18, 50, 110, 220, 400, 700] as const;

/** The frozen lake: clear black ice that mirrors the sky and the bergs, cracked white from side to side, with snow blown across it. Flat at `level`, as it is felt. */
export function createLake(level: number, volume: THREE.Data3DTexture, shade: Shade, sky: Sky, aurora: Aurora) {
  const geometry = new THREE.PlaneGeometry(SHEET.wide, SHEET.long).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicNodeMaterial();
  material.name = "lake";
  const p = positionWorld;
  material.colorNode = Fn(() => {
    const grain = dFdx(positionView).length().mul(dFdy(positionView).length()).sqrt().toVar();
    const near = smoothstep(0.5, 2.5, grain).oneMinus().toVar();
    const broad = volumeNoise(volume, vec3(p.x.mul(0.006), 2.2, p.z.mul(0.0085))).toVar();
    const middling = volumeNoise(volume, vec3(p.x.mul(0.04), 5.1, p.z.mul(0.06))).toVar();
    const fine = volumeNoise(volume, vec3(p.x.mul(0.3), 8.7, p.z.mul(0.55))).mul(near).toVar();
    // Cracks: long ones between great plates, and a web of small ones within.
    const bent = p.xz.add(middling.xy.mul(7)).toVar();
    const crack = (size: number, width: number) => {
      const cells = worley2Pair(bent.div(size));
      return smoothstep(0, grain.mul(1.2 / size).add(width / size), cells.y.sqrt().sub(cells.x.sqrt())).oneMinus();
    };
    const web = crack(13, 0.3).mul(smoothstep(0.35, 1.3, grain).oneMinus()).mul(smoothstep(-0.2, 0.35, broad.z));
    const cracks = max(crack(74, 1.1), web.mul(0.6)).mul(middling.z.mul(0.4).add(0.72)).toVar();
    // Snow in long drifts with the wind, and banked up against the shore and the bergs.
    const drift = volumeNoise(volume, vec3(p.x.mul(0.011), 9.4, p.z.mul(0.045))).x;
    const shore = smoothstep(-16, 3, shade.at(p.x, p.z).y.sub(level)).toVar();
    const snow = smoothstep(0.12, 0.42, drift.add(broad.x.mul(0.75)).add(middling.x.mul(0.3)).add(fine.x.mul(0.16)).add(shore.mul(0.75))).mul(0.94).toVar();
    const lit = shade.lit(vec3(p.x, p.y.add(2), p.z)).toVar();
    const moon = rgb(atmosphere.sun.color).mul(atmosphere.sun.intensity * 0.18).mul(lit);

    const n = normalize(vec3(middling.x.mul(0.014).add(fine.x.mul(0.02)), 1, middling.y.mul(0.014).add(fine.y.mul(0.02))));
    const toEye = normalize(cameraPosition.sub(p)).toVar();
    const mirrored = reflect(toEye.negate(), n).toVar();
    mirrored.y.assign(mirrored.y.abs().max(0.02));
    mirrored.assign(normalize(mirrored));
    const across = max(mirrored.xz.length(), 0.001);
    const slope = mirrored.y.div(across).toVar();
    const ahead = mirrored.xz.div(across).toVar();
    /** How much of the way is shut off by land, and by land how near. */
    const met = float(0).toVar();
    const high = float(0).toVar();
    If(p.sub(cameraPosition).length().lessThan(3600), () => {
      for (const look of LOOKS) {
        const spot = p.xz.add(ahead.mul(look));
        const land = shade.at(spot.x, spot.y).y.sub(level).toVar();
        const stands = smoothstep(-4, 9, land.sub(slope.mul(look)));
        high.assign(mix(high, smoothstep(30, 120, land), stands.mul(met.oneMinus())));
        met.assign(max(met, stands));
      }
    });
    const walls = mix(rgb(palette.pale).mul(0.3), vec3(0.03, 0.045, 0.07), high);
    const track = pow(max(dot(mirrored, sky.uniforms.sunDirection), 0), 220).mul(2.4).add(pow(max(dot(mirrored, sky.uniforms.sunDirection), 0), 24).mul(0.12));
    const reflection = mix(aurora.mirrored(mirrored), walls, met).add(rgb(atmosphere.sun.color).mul(track).mul(lit));
    const fresnel = pow(clamp(dot(n, toEye), 0, 1).oneMinus(), 4).mul(0.86).add(0.07);

    // Looked down into: dark and blue, with trapped bubbles in white stacks.
    const bubbles = smoothstep(0.28, 0.55, middling.w.add(fine.z.mul(0.7))).mul(0.16);
    const body = mix(rgb(palette.deep).mul(0.34), rgb(palette.blue).mul(0.4), smoothstep(-0.3, 0.5, broad.y)).mul(moon.add(0.35)).add(rgb(palette.pale).mul(bubbles).mul(moon.add(0.1)));
    const ice = mix(body, reflection, fresnel);
    const frost = rgb(palette.pale).mul(moon.add(vec3(0.1, 0.17, 0.25)));
    const white = rgb(palette.snow).mul(moon.mul(fine.x.mul(0.3).add(middling.x.mul(0.22)).add(1)).add(vec3(0.07, 0.125, 0.2)).add(aurora.shine(p).mul(0.17)));
    return mix(mix(ice, frost, cracks.mul(0.75)), white, snow);
  })();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "lake";
  mesh.position.set(SHEET.x, level, SHEET.z);
  return {
    mesh,
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
