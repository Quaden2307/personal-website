import * as THREE from "three/webgpu";
import { Fn, If, attribute, cameraPosition, clamp, cos, dot, exp, float, max, mix, normalize, positionGeometry, positionWorld, pow, reflect, sin, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import { volumeNoise } from "../../atmosphere/noise";
import type { Sky } from "../../atmosphere/sky";
import type { CollisionField } from "../../core/types";
import type { Shade } from "../canyon/materials";
import { atmosphere, palette } from "./look";
import { LIFT, REACH, SHARP, WAVES, wave } from "./swell";
import type { Weather } from "./weather";

type Rgb = readonly [number, number, number];
/** The sun and the water's colours, where the sea is another world's; with `shelf`, how far down the bottom is counts over shallows: how many metres under it the water is as dark as the deep. */
interface SeaLook {
  atmosphere: { readonly sun: { readonly color: Rgb } };
  palette: Record<"deep" | "lit" | "shallow" | "foam", Rgb>;
  shelf?: number;
}
const OWN: SeaLook = { atmosphere, palette };

type FloatNode = THREE.Node<"float">;
type Vec2Node = THREE.Node<"vec2">;
type Vec3Node = THREE.Node<"vec3">;

const rgb = (value: readonly [number, number, number]) => vec3(value[0], value[1], value[2]);

/** The water's mesh goes with the camera: squares this wide for this far from it, then wider and wider to the horizon (m). */
const SQUARE = 7;
const EVEN = 560;
const WIDE = 15000;
/** The swell dies down to nothing from here to there from the camera (m), where it would show no height. */
const FLAT = [480, 1500] as const;

/** How far rock, or what is built, is from each place on the water, read once from what the flight feels: half the map's width, its texels a side, and the most it holds (m). Past the circle that is flown in there is only open water. */
const SHORE = { half: 2400, count: 800, most: 60 } as const;

/**
 * The map of how far off the nearest thing is that stands in the water. `solid` is the islands without the sea. With
 * `shoals` the bottom comes near the surface where nothing stands in it, and must not count as shore: only what is
 * within three metres of the surface is read, and the rest worked out from there.
 */
export function createShore(solid: CollisionField, shoals = false) {
  const { half, count, most } = SHORE;
  const data = new Uint16Array(count * count);
  const off = shoals ? new Float32Array(count * count).fill(most) : null;
  for (let k = 0; k < count; k++)
    for (let i = 0; i < count; i++) {
      const [x, z] = [i, k].map((n) => ((n + 0.5) / count) * 2 * half - half);
      const near = Math.hypot(x, z) > half ? most : Math.min(most, Math.max(-20, solid.distance(x, 0.5, z)));
      if (!off) data[k * count + i] = THREE.DataUtils.toHalfFloat(near);
      else if (near < 3) off[k * count + i] = near;
    }
  if (off) {
    // Once down the map and once up it, each place from those before it round it.
    const cell = (2 * half) / count;
    for (const way of [1, -1])
      for (let n = count + 1; n < count * (count - 1) - 1; n++) {
        const at = way > 0 ? n : count * count - 1 - n;
        off[at] = Math.min(off[at], off[at - way] + cell, off[at - way * count] + cell, off[at - way * (count + 1)] + cell * Math.SQRT2, off[at - way * (count - 1)] + cell * Math.SQRT2);
      }
    off.forEach((far, at) => (data[at] = THREE.DataUtils.toHalfFloat(far)));
  }
  const map = new THREE.DataTexture(data, count, count, THREE.RedFormat, THREE.HalfFloatType);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return {
    texture: map,
    at: (p: Vec2Node): FloatNode => {
      const inside = max(p.x.abs(), p.y.abs()).lessThan(half - 4);
      return inside.select(texture(map, p.div(2 * half).add(0.5)).level(float(0)).r, float(most));
    },
  };
}
export type Shore = ReturnType<typeof createShore>;

/** The swell for the shader: how high it is at a place (swellAt in swell.ts), and which way it leans there. `calm` is how much of it there is. */
export function createSwell(clock: FloatNode, shore: Shore) {
  /** Rock takes the height out of it. */
  const calm = (p: Vec2Node): FloatNode => smoothstep(0, 40, shore.at(p)).mul(0.55).add(0.45);
  const parts = (p: Vec2Node) =>
    WAVES.map((one) => {
      const { x, z, turn } = wave(one);
      const phase = p.x.mul(x).add(p.y.mul(z)).sub(clock.mul(turn));
      const risen = exp(sin(phase).sub(1)).toVar();
      return { high: risen.sub(SHARP.low).div(SHARP.whole).mul(2).sub(1).mul(one.high), lean: cos(phase).mul(risen).mul((2 * one.high) / SHARP.whole), x, z };
    });
  return {
    calm,
    /** Over its middle (m), from -REACH to REACH. */
    height: (p: Vec2Node): FloatNode => parts(p).reduce<FloatNode>((sum, { high }) => sum.add(high), float(0)),
    slope: (p: Vec2Node): Vec2Node => parts(p).reduce<Vec2Node>((sum, { lean, x, z }) => sum.add(vec2(x, z).mul(lean)), vec2(0, 0)),
  };
}
export type Swell = ReturnType<typeof createSwell>;

/** Where the sheet's lines lie, out from its middle: even near by and wider and wider further out. */
const LINE = [0];
while (LINE[LINE.length - 1] < WIDE) {
  const at = LINE[LINE.length - 1];
  LINE.push(at + (at < EVEN ? SQUARE : Math.max(SQUARE, (at - EVEN) * 0.16 + SQUARE)));
}
/** How far from under the eye the sea's straight edges lie (m). */
export const SEA_EDGE = LINE[LINE.length - 1];

/** A flat sheet round the middle. */
function sheet(): THREE.BufferGeometry {
  const all = [...LINE.slice(1).reverse().map((v) => -v), ...LINE];
  const n = all.length;
  const points = new Float32Array(n * n * 3);
  const index = new Uint32Array((n - 1) * (n - 1) * 6);
  let at = 0;
  for (let k = 0; k < n; k++)
    for (let i = 0; i < n; i++) {
      points.set([all[i], 0, all[k]], (k * n + i) * 3);
      if (i === n - 1 || k === n - 1) continue;
      const a = k * n + i;
      index.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], at);
      at += 6;
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(points, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

/** How far a reflection is followed over the land (m). */
const LOOKS = [25, 70, 150, 300, 560] as const;

/** The sea: a moving swell with the sky and the islands in it, dark under the storm and green where the sun gets into it, with foam on the reefs, along the rock and on its crests. */
export function createSea(noise: THREE.Data3DTexture, shade: Shade, sky: Sky, weather: Weather, shore: Shore, swell: Swell, { atmosphere, palette, shelf }: SeaLook = OWN) {
  const { clock, sunny } = weather;
  const geometry = sheet();
  const middle = uniform(new THREE.Vector2());
  const material = new THREE.MeshBasicNodeMaterial();
  material.name = "sea";
  {
    const at = positionGeometry.xz.add(middle).toVar();
    const far = at.sub(cameraPosition.xz).length();
    const high = swell.height(at).mul(swell.calm(at)).mul(smoothstep(FLAT[0], FLAT[1], far).oneMinus());
    material.positionNode = vec3(at.x, high.add(LIFT), at.y);
  }
  const p = positionWorld;
  material.colorNode = Fn(() => {
    const far = p.sub(cameraPosition).length().toVar();
    const off = shore.at(p.xz).toVar();
    const sun = sunny(p).toVar();
    const storm = sun.oneMinus().toVar();
    const calm = smoothstep(0, 40, off).mul(0.55).add(0.45).toVar();
    // The swell's own lean, then chop and ripples on it, each gone where a pixel would hold many.
    const lean = swell.slope(p.xz).mul(calm).mul(smoothstep(900, 4200, far).oneMinus().mul(0.85).add(0.15)).toVar();
    const gusts = volumeNoise(noise, vec3(p.x.mul(0.0041).sub(clock.mul(0.05)), clock.mul(0.03), p.z.mul(0.0052))).toVar();
    const chop = volumeNoise(noise, vec3(p.x.mul(0.06).sub(clock.mul(0.24)), clock.mul(0.17).add(5), p.z.mul(0.1))).mul(smoothstep(700, 2600, far).oneMinus()).toVar();
    const ripples = volumeNoise(noise, vec3(p.x.mul(0.3).sub(clock.mul(0.7)), clock.mul(0.45).add(9), p.z.mul(0.47))).mul(smoothstep(140, 620, far).oneMinus()).toVar();
    const sparkle = volumeNoise(noise, vec3(p.x.mul(1.05).sub(clock.mul(1.1)), clock.mul(0.8).add(3), p.z.mul(1.5).add(ripples.x))).mul(smoothstep(40, 210, far).oneMinus()).toVar();
    const rough = storm.mul(0.5).add(0.75).add(gusts.x.mul(0.5)).mul(calm).toVar();
    const tilt = lean.negate().add(chop.xy.mul(rough).mul(0.2)).add(ripples.xy.mul(rough).mul(0.1)).add(sparkle.xy.mul(rough).mul(0.075)).add(gusts.yz.mul(0.02));
    const n = normalize(vec3(tilt.x, 1, tilt.y)).toVar();
    const toEye = normalize(cameraPosition.sub(p)).toVar();
    const mirrored = reflect(toEye.negate(), n).toVar();
    mirrored.y.assign(mirrored.y.abs().max(0.035));
    mirrored.assign(normalize(mirrored));
    const level = max(mirrored.xz.length(), 0.001);
    const slope = mirrored.y.div(level).toVar();
    const ahead = mirrored.xz.div(level).toVar();
    const met = float(0).toVar();
    If(far.lessThan(4200), () => {
      for (const look of LOOKS) {
        const spot = p.xz.add(ahead.mul(look));
        met.assign(max(met, smoothstep(-5, 11, shade.at(spot.x, spot.y).y.sub(slope.mul(look))).mul(max(spot.x.abs(), spot.y.abs()).lessThan(4700).select(float(1), float(0)))));
      }
    });
    // The sun's own track on the water, as far as the sun gets to it.
    const lit = shade.lit(vec3(p.x, p.y.add(3), p.z)).mul(sun).toVar();
    const toSun = max(dot(mirrored, sky.uniforms.sunDirection), 0);
    const track = rgb(atmosphere.sun.color).mul(pow(toSun, 300).mul(9).add(pow(toSun, 46).mul(0.5))).mul(lit);
    const open = weather.mirrored(p, mirrored);
    const rocks = vec3(0.02, 0.022, 0.022).add(rgb(atmosphere.sun.color).mul(sun).mul(smoothstep(-0.3, 0.9, mirrored.x.negate())).mul(0.05));
    const reflection = mix(open, rocks, met).add(track);
    const fresnel = pow(clamp(dot(n, toEye), 0, 1).oneMinus(), 5).mul(0.9).add(0.025);

    // Looked down into: dark, green where the sun is in it, most through a crest that stands against it, and pale over rock.
    const high = swell.height(p.xz).mul(calm).div(REACH).toVar();
    const shallow = smoothstep(2, 30, off.add(gusts.w.mul(9))).oneMinus().toVar();
    const through = smoothstep(-0.1, 0.9, high.add(chop.w.mul(0.3))).mul(clamp(dot(toEye, sky.uniforms.sunDirection).negate().mul(0.6).add(0.55), 0, 1));
    const deep = mix(rgb(palette.deep), rgb(palette.lit), lit.mul(through.mul(1.1).add(0.38)));
    // Under the cloud there is no light to get into it: what shows the swell there is its own shade, dark in the trough.
    const shaded = deep.mul(high.mul(storm).mul(0.55).add(1));
    const pale = shelf ? max(shallow.mul(0.16), smoothstep(-shelf, -0.5, shade.at(p.x, p.z).y.add(chop.w.mul(1.2)).add(gusts.w.mul(2.5))).mul(0.95)) : shallow.mul(0.75);
    const body = mix(shaded, rgb(palette.shallow).mul(lit.mul(0.75).add(0.25)), pale);

    // Foam: thrown up against the rock and drawn back off it in lace; crests that break, most under the storm; and streaks the wind draws out of them.
    const surge = sin(clock.mul(0.75).add(gusts.z.mul(6)).add(off.mul(0.16))).mul(3.2);
    const wash = smoothstep(0, 9, off.add(surge).add(chop.z.mul(7))).oneMinus().toVar();
    const lace = smoothstep(-0.02, 0.5, chop.z.mul(0.7).add(ripples.z.mul(0.8)).add(sparkle.z.mul(0.5)).add(wash.mul(0.46)));
    const breaks = smoothstep(storm.mul(-0.4).add(0.72), storm.mul(-0.4).add(1.05), high.mul(0.75).add(chop.w.mul(0.55)).add(gusts.x.mul(0.6))).toVar();
    const crest = breaks.mul(smoothstep(-0.25, 0.3, ripples.w.add(chop.x.mul(0.4)).add(sparkle.w.mul(0.5)))).mul(smoothstep(2200, 5200, far).oneMinus());
    const wind = volumeNoise(noise, vec3(p.x.mul(0.032).sub(clock.mul(0.2)), 3.7, p.z.mul(0.19).add(gusts.y.mul(2)))).x;
    const streaks = smoothstep(0.2, 0.62, wind.add(gusts.x.mul(0.5))).mul(storm).mul(0.13).mul(smoothstep(200, 1100, far).oneMinus());
    const froth = clamp(wash.mul(lace).mul(gusts.w.mul(0.9).add(0.85).clamp(0.25, 1)).mul(sparkle.y.mul(0.5).add(ripples.y.mul(0.45)).add(0.72).clamp(0.3, 1)).add(crest.mul(0.85)).add(streaks), 0, 0.93);
    const white = rgb(palette.foam).mul(rgb(atmosphere.sun.color).mul(lit).mul(0.95).add(vec3(0.2, 0.25, 0.29)).add(vec3(0.3, 0.34, 0.46).mul(weather.flash).mul(0.5)));
    return mix(mix(body, reflection, fresnel), white, froth);
  })();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "sea";
  mesh.frustumCulled = false;
  return {
    mesh,
    /** Keeps the sheet under the camera, a whole square at a time, so that the swell does not swim on it. */
    update(camera: THREE.Camera) {
      middle.value.set(Math.round(camera.position.x / SQUARE) * SQUARE, Math.round(camera.position.z / SQUARE) * SQUARE);
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

/** Spray thrown up where the swell strikes: how many places, and how many puffs at each. */
const BURSTS = 110;
const PUFFS = 14;

/** White water going up where the sea strikes rock: in bursts, each place at its own time, and only seen. */
export function createSpray(solid: CollisionField, weather: Weather, noise: THREE.Data3DTexture, random: () => number, { atmosphere, palette }: SeaLook = OWN) {
  const spots: number[] = [];
  const own: number[] = [];
  const out = { x: 0, y: 0, z: 0 };
  // Where the swell runs against a face that stands up out of it: mostly from the west.
  for (let tries = 0; tries < 60000 && spots.length < BURSTS * PUFFS * 4; tries++) {
    const [x, z] = [(random() * 2 - 1) * 2050, (random() * 2 - 1) * 2050];
    const off = solid.distance(x, 3, z);
    if (off < 1 || off > 4) continue;
    solid.normal(x, 3, z, out);
    if (Math.hypot(out.x, out.z) < 0.6 || out.x > 0.35) continue;
    const [turn, size] = [random(), 0.6 + 0.8 * random()];
    for (let i = 0; i < PUFFS; i++) {
      // Strung out along the face, those in the middle going highest.
      const along = (random() + random() - 1) * 9 * size;
      spots.push(x + out.x * 1.5 - out.z * along, z + out.z * 1.5 + out.x * along, turn + random() * 0.03, size);
      own.push(out.x * 3 - out.z * along * 0.5, out.z * 3 + out.x * along * 0.5, (1.25 - Math.abs(along) / (9 * size)) * (0.35 + 0.75 * random()), random());
    }
  }
  const quad = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.setAttribute("spot", new THREE.InstancedBufferAttribute(Float32Array.from(spots), 4));
  geometry.setAttribute("own", new THREE.InstancedBufferAttribute(Float32Array.from(own), 4));
  geometry.instanceCount = spots.length / 4;
  const spot = attribute<"vec4">("spot", "vec4");
  const puff = attribute<"vec4">("own", "vec4");
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.name = "spray";
  // Up in a second and down again, then quiet until the next one.
  const age = weather.clock.div(spot.z.fract().mul(3).add(5.5)).add(spot.z).fract().mul(3.2).toVar();
  const gone = age.min(1).toVar();
  const rise = gone.mul(gone.oneMinus().mul(0.9).add(0.55)).mul(13).mul(spot.w).mul(puff.z);
  const at = vec3(spot.x.add(puff.x.mul(gone)).add(gone.mul(gone).mul(4)), rise.add(0.4), spot.y.add(puff.y.mul(gone))).toVar();
  const toEye = normalize(cameraPosition.sub(at));
  const right = normalize(vec3(toEye.z, 0, toEye.x.negate()));
  const size = gone.mul(2.6).add(0.9).mul(spot.w);
  material.positionNode = at.add(right.mul(positionGeometry.x.mul(size))).add(vec3(0, 1, 0).mul(positionGeometry.y.mul(size).mul(1.5)));
  {
    const corner = positionGeometry.xy.toVarying();
    const [on, mine] = [gone.toVarying(), puff.toVarying()];
    const lumps = volumeNoise(noise, vec3(corner.mul(1.9).add(mine.w.mul(9)), on.mul(1.4).add(mine.z.mul(5)))).x;
    const near = smoothstep(4, 24, cameraPosition.sub(at).length()).toVarying();
    material.opacityNode = smoothstep(0, 0.8, corner.length().oneMinus().sub(0.15).add(lumps.mul(0.8))).mul(smoothstep(0, 0.08, on)).mul(on.oneMinus()).mul(0.55).mul(near);
    material.colorNode = rgb(palette.foam).mul(rgb(atmosphere.sun.color).mul(weather.sunny(positionWorld)).mul(0.8).add(vec3(0.26, 0.31, 0.35)));
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "spray";
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return {
    mesh,
    dispose() {
      mesh.removeFromParent();
      quad.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
