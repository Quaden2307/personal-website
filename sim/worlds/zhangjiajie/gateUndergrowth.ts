import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cos, float, floor, hash, instanceIndex, mix, sin, smoothstep, step, uniform, vec3 } from "three/tsl";
import { BALUSTRADE, CENTRE, FLIGHT_RUN, FLOOR, FOOT, HEADING, LANTERNS, LANTERN_HALF, PASSAGE, PAVILIONS, PAVILION_BASE, PLAZA, STAIRS, WIND, faceAt, slopeHeight, standingAt, toWorld } from "./gate";
import { blowAt } from "./gateLife";
import { offerStudy } from "./gateMaterials";
import { createCardMaterial, createLeafTexture } from "./leaves";
import { CUT_OUT_ORDER, type SceneLight } from "./materials";

/**
 * Low shrubs on the banks either side of the stairs. The forest is cleared from a strip along the stairs, so
 * that its crowns keep out of the walker's camera (see forest.clearing in gate.ts), and without these the
 * banks there read as bare moss all the way up. Each shrub is a low dome of leaf cards drawn as the leaves on
 * the pillars and the crowns are (createCardMaterial in leaves.ts), so the climb goes up between the same
 * leaves as the forest round it. They stand on the bank as gate.ts shapes it (slopeHeight), and they are not
 * solid: they are too low to hide the walker, and the camera goes through them as it goes through the people.
 *
 * They move in the breeze that lifts the ribbons on the balustrades and bends the incense smoke (blowAt in
 * gateLife.ts): each shrub leans a little downwind, over further as a gust comes through and back as it passes,
 * so the gusts can be seen rolling down the banks, and rocks gently about that; and its leaves flutter, each in
 * its own time, harder in a gust. The higher a leaf on its shrub and the taller the shrub, the further it goes.
 */

/**
 * Where they grow, in the gate's frame: beside the stairs out to `reach` metres from the axis, beside the paved
 * floor's end, and along the foot of the bank behind the plaza (`margin` metres deep, out to `wide` from the
 * axis), which is cleared of trees too.
 */
const BANKS = {
  /** Clear of the stairs' side walls and of the floor's. */
  stairs: STAIRS.halfWidth + 0.9,
  floor: FLOOR.halfWidth + 0.9,
  reach: 16,
  margin: 10,
  wide: PLAZA.halfWidth + 4,
  /** From a little up the bank past the top of the stairs down to just short of the plaza's wall. */
  top: FLOOR.south - 8,
  bottom: PLAZA.north - 1.2,
} as const;
/** Metres between the places a shrub may stand, and the share of them that have one. */
const SPACING = 1.7;
const FILL = 0.9;
/** Cards per square metre of a shrub's dome, and their width, metres, for the smallest and the largest shrubs. */
const CARDS_PER_M2 = 7;
const CARD_WIDTH = [0.45, 0.75] as const;
/** The shrubs' radius, metres, smallest and largest, and their height as a share of it. */
const RADIUS = [0.55, 1.6] as const;
const HEIGHT = [0.55, 1.05] as const;
/**
 * How far a shrub leans with the wind, metres for each metre of its height at its top (less further down, and
 * nothing at its foot): always a little, this much more in a full gust, and rocking this far either side.
 */
const LEAN = { still: 0.015, gust: 0.1, rock: 0.015 } as const;
/**
 * How far a card of leaves flutters, as a share of its width, and how far it turns, radians: a quarter of that in
 * still air, all of it in a full gust. Each flutters at one of four rates, `rate` radians a second and `step` more
 * for each, all whole hundredths so that nothing jumps when the shader's clock starts again (CLOCK_WRAP in
 * gateLife.ts).
 */
const FLUTTER = { shake: 0.03, turn: 0.1, rate: 9.5, step: 1.5 } as const;
/** Seen from further than this, metres, the cards shrink to nothing; past the second, none is drawn. */
const FADE_START = 240;
const FADE_END = 300;
const SEEN = 420;
/**
 * Cards narrower than `under` metres (the weeds' below) shrink to nothing by `per` times their width away instead, and
 * from four fifths of that: a few centimetres of leaves are under a pixel by then, and would only glitter.
 */
const SMALL_FADE = { under: 0.3, per: 300 } as const;

/**
 * Weeds in the cracks where few feet go, as the stone is damp and mossy there (see DAMP in gateMaterials.ts): tiny
 * tufts of the same leaves at the foot of the plaza's balustrades and of the floor's outside the arch, in the back
 * corners of the steps against the stairs' walls and along the landing's, and round the foot of the stone lanterns
 * and the pavilions' bases. `radius`, `height` (a share of the radius) and card `width` in metres, smallest and
 * largest; `apart`, metres along a balustrade between them on average; `steps`, the share of the steps' ends with
 * one; `gap`, how far a tuft's middle stands out from the foot of what it grows against, metres.
 */
const WEEDS = { radius: [0.07, 0.2], height: [0.45, 0.85], width: [0.07, 0.15], apart: 1.3, steps: 0.22, gap: [0.06, 0.14] } as const;
/** The inner face of a balustrade's kerb, from the line it stands on, metres (RAIL.kerbHalf in gateMasonry.ts). */
const KERB = 0.1;

export interface GateUndergrowth {
  /** The cards, placed in the world (it undoes the placing of the gate's group it is put in). */
  readonly mesh: THREE.Mesh;
  /** Once a frame: turns the cards to face the camera. */
  update(camera: THREE.Camera): void;
  dispose(): void;
}

/**
 * Makes the shrubs. `light` is the scene's, as the other leaf cards take it; `random` gives numbers from 0
 * up to 1, the same every time for the same seed; `clock` is the shader's clock the ribbons blow by
 * (GateLife.clock), so that the shrubs move in the same gusts. Without it they stand still.
 */
export function createGateUndergrowth(light: SceneLight, random: () => number, clock?: THREE.Node<"float">): GateUndergrowth {
  // --- Where the shrubs stand, and their cards -----------------------------------------------------
  const cards: number[] = [];
  const around = new THREE.Vector3();
  const [cos, sin] = [Math.cos(HEADING), Math.sin(HEADING)];
  /** A direction in the gate's frame, turned into the world's. */
  const turn = (x: number, y: number, z: number) => around.set(x * cos + z * sin, y, -x * sin + z * cos);
  for (let z = BANKS.top; z <= BANKS.bottom; z += SPACING) {
    for (let x = -BANKS.wide; x <= BANKS.wide; x += SPACING) {
      const take = random();
      const sx = x + (random() - 0.5) * SPACING * 0.9;
      const sz = z + (random() - 0.5) * SPACING * 0.9;
      const size = random() ** 1.6;
      const tone = 0.12 + 0.62 * random();
      if (take > FILL) continue;
      const off = Math.abs(sx);
      // Off the stairs and the floor, on the bank, and out of the mountain.
      if (off < BANKS.stairs || off > BANKS.wide || sz > BANKS.bottom || sz < BANKS.top) continue;
      if (off > BANKS.reach && sz < BANKS.bottom - BANKS.margin) continue;
      if (sz < FLOOR.south + 1 && off < BANKS.floor) continue;
      if (sz < faceAt(sx) + 1.5) continue;
      const ground = FOOT + slopeHeight(sx, sz);
      const radius = RADIUS[0] + (RADIUS[1] - RADIUS[0]) * size;
      const height = radius * (HEIGHT[0] + (HEIGHT[1] - HEIGHT[0]) * random());
      const width = CARD_WIDTH[0] + (CARD_WIDTH[1] - CARD_WIDTH[0]) * size;
      // A dome: cards spread evenly over it from its top down to a little below its rim, each facing out
      // from it (for its light), a little inside it, and none below the bank where it slopes away.
      const count = Math.max(8, Math.round(2 * Math.PI * radius * radius * CARDS_PER_M2 * (0.6 + 0.4 * height / radius)));
      for (let n = 0; n < count; n++) {
        const up = 1 - 1.2 * ((n + random()) / count);
        const across = Math.sqrt(Math.max(0, 1 - up * up));
        const angle = n * 2.39996 + random() * 0.6;
        const depth = 0.72 + 0.28 * Math.sqrt(random());
        const lx = Math.cos(angle) * across * radius * depth;
        const lz = Math.sin(angle) * across * radius * depth;
        const cx = sx + lx;
        const cz = sz + lz;
        const floor = FOOT + slopeHeight(cx, cz) + width * 0.3;
        const cy = Math.max(floor, ground - 0.15 + up * height * depth);
        const [wx, wz] = toWorld(cx, cz);
        turn(Math.cos(angle) * across / radius, up / height, Math.sin(angle) * across / radius).normalize();
        // Darker low down and deep in, where less light gets in.
        const occlusion = Math.min(0.85, 0.28 + 0.5 * Math.max(0, up + 0.2) + 0.5 * (depth - 0.72));
        // How far it goes as the shrub leans, metres for each unit of lean: from nothing at the dome's foot to
        // its height at the top, along a curve, as a stem bends more toward its tip; less deep inside it.
        const give = (Math.max(0, up + 0.2) / 1.2) * depth;
        cards.push(wx, cy, wz, width, around.x, around.y, around.z, Math.min(1, Math.max(0, tone + (random() - 0.5) * 0.18)), occlusion, random() * Math.PI * 2, give * give * height);
      }
    }
  }
  // The leaves' texture takes the next numbers, as it did before there were weeds, so the shrubs stay as they were.
  const leafTexture = createLeafTexture(random);

  // --- Weeds in the cracks ------------------------------------------------------------------------------
  /** A tuft at (x, z) in the gate's frame, on the paving or a step there: a tiny dome of cards, as a shrub is. */
  const tuft = (x: number, z: number, ground: number) => {
    const size = random() ** 1.3;
    const radius = WEEDS.radius[0] + (WEEDS.radius[1] - WEEDS.radius[0]) * size;
    const height = radius * (WEEDS.height[0] + (WEEDS.height[1] - WEEDS.height[0]) * random());
    const width = WEEDS.width[0] + (WEEDS.width[1] - WEEDS.width[0]) * size;
    const tone = 0.3 + 0.5 * random();
    const count = 5 + Math.round(4 * size);
    for (let n = 0; n < count; n++) {
      const up = 1 - 1.1 * ((n + random()) / count);
      const across = Math.sqrt(Math.max(0, 1 - up * up));
      const angle = n * 2.39996 + random() * 0.8;
      const depth = 0.6 + 0.4 * Math.sqrt(random());
      const cx = x + Math.cos(angle) * across * radius * depth;
      const cz = z + Math.sin(angle) * across * radius * depth;
      const cy = ground + width * 0.32 + Math.max(0, up) * height * depth;
      const [wx, wz] = toWorld(cx, cz);
      turn(Math.cos(angle) * across / radius, Math.max(0.3, up) / height, Math.sin(angle) * across / radius).normalize();
      const occlusion = Math.min(0.8, 0.3 + 0.45 * Math.max(0, up + 0.1));
      cards.push(wx, cy, wz, width, around.x, around.y, around.z, Math.min(1, Math.max(0, tone + (random() - 0.5) * 0.16)), occlusion, random() * Math.PI * 2, 0.6 * height * Math.max(0, up));
    }
  };
  const gap = () => WEEDS.gap[0] + (WEEDS.gap[1] - WEEDS.gap[0]) * random();
  /**
   * Tufts now and then along the foot of a balustrade or a wall standing on the line from (x0, z0) to (x1, z1), its
   * face `face` metres from that line toward `inward` (a unit step in x or z).
   */
  const along = (x0: number, z0: number, x1: number, z1: number, inward: readonly [number, number], ground: (x: number, z: number) => number, face = KERB) => {
    const length = Math.hypot(x1 - x0, z1 - z0);
    for (let d = random() * WEEDS.apart; d < length; d += WEEDS.apart * (0.35 + 1.3 * random())) {
      const t = d / length;
      const out = face + gap();
      const x = x0 + (x1 - x0) * t + inward[0] * out;
      const z = z0 + (z1 - z0) * t + inward[1] * out;
      tuft(x, z, ground(x, z));
      // Now and then a second beside it: weeds come in clumps.
      if (random() < 0.4) {
        const step = (random() - 0.5) * 0.5;
        const dx = x1 === x0 ? 0 : step;
        const dz = x1 === x0 ? step : 0;
        tuft(x + dx, z + dz, ground(x + dx, z + dz));
      }
    }
  };
  const plaza = () => PLAZA.y;
  const rail = PLAZA.halfWidth - BALUSTRADE.inset;
  const besideStairs = STAIRS.halfWidth + 0.7;
  // The plaza's balustrades: its sides, its back, and its front either side of the stairs.
  along(-rail, PLAZA.north + 0.5, -rail, PLAZA.south - 0.5, [1, 0], plaza);
  along(rail, PLAZA.north + 0.5, rail, PLAZA.south - 0.5, [-1, 0], plaza);
  along(-rail + 0.5, PLAZA.south - BALUSTRADE.inset, rail - 0.5, PLAZA.south - BALUSTRADE.inset, [0, -1], plaza);
  for (const side of [-1, 1]) along(side * besideStairs, PLAZA.north + BALUSTRADE.inset, side * (rail - 0.5), PLAZA.north + BALUSTRADE.inset, [0, 1], plaza);
  // The floor's balustrades outside the arch, along its sides and its front either side of the stairs.
  const floorRail = FLOOR.halfWidth - BALUSTRADE.inset;
  const level = () => FLOOR.y;
  for (const side of [-1, 1]) {
    along(side * floorRail, PASSAGE.south + 1, side * floorRail, FLOOR.south - 0.5, [-side, 0], level);
    along(side * besideStairs, FLOOR.south - BALUSTRADE.inset, side * (floorRail - 0.4), FLOOR.south - BALUSTRADE.inset, [0, -1], level);
  }
  // The back corners of the steps against the stairs' walls, and the landing's foot along them.
  for (const flight of [0, 1]) {
    const start = PLAZA.north - flight * (FLIGHT_RUN + STAIRS.landing);
    for (let k = 1; k < STAIRS.stepsPerFlight; k++) {
      for (const side of [-1, 1]) {
        if (random() > WEEDS.steps) continue;
        const z = start - k * STAIRS.run + 0.05 + 0.04 * random();
        const x = side * (STAIRS.halfWidth - gap());
        tuft(x, z, standingAt(x, z));
      }
    }
  }
  for (const side of [-1, 1]) {
    const near = PLAZA.north - FLIGHT_RUN - 0.3;
    along(side * STAIRS.halfWidth, near, side * STAIRS.halfWidth, near - STAIRS.landing + 0.6, [-side, 0], standingAt, 0);
  }
  // Round the foot of the stone lanterns, on the side away from the way up the middle, and of the pavilions' bases.
  for (const lantern of LANTERNS) {
    if (lantern.z < PASSAGE.south) continue;
    const outward = Math.sign(lantern.x);
    for (let n = 0; n < 1 + Math.floor(random() * 2.2); n++) {
      const x = lantern.x + outward * (LANTERN_HALF + gap() - 0.06);
      const z = lantern.z + (random() - 0.5) * 2 * LANTERN_HALF;
      tuft(x, z, standingAt(x, z));
    }
  }
  for (const pavilion of PAVILIONS) {
    const half = pavilion.half + PAVILION_BASE.margin;
    for (let n = 0; n < 6; n++) {
      if (random() > 0.6) continue;
      // Along one of its four sides, keeping off the corners' columns' line where the walker steps up.
      const side = Math.floor(random() * 4);
      const t = (random() - 0.5) * 2 * (half - 0.3);
      const out = half + gap() - 0.04;
      const [x, z] = side === 0 ? [pavilion.x + t, pavilion.z - out] : side === 1 ? [pavilion.x + t, pavilion.z + out] : side === 2 ? [pavilion.x - out, pavilion.z + t] : [pavilion.x + out, pavilion.z + t];
      tuft(x, z, PLAZA.y);
    }
  }

  const EACH = 11;
  const total = cards.length / EACH;
  const centres = new Float32Array(total * 4);
  const normals = new Float32Array(total * 4);
  const data = new Float32Array(total * 3);
  const middle = new THREE.Vector3();
  let reachMost = 0;
  for (let i = 0; i < total; i++) {
    const at = i * EACH;
    centres.set([cards[at], cards[at + 1], cards[at + 2], cards[at + 3]], i * 4);
    normals.set([cards[at + 4], cards[at + 5], cards[at + 6], cards[at + 7]], i * 4);
    data.set([cards[at + 8], cards[at + 9], cards[at + 10]], i * 3);
    reachMost = Math.max(reachMost, cards[at + 10]);
    middle.x += cards[at];
    middle.y += cards[at + 1];
    middle.z += cards[at + 2];
  }
  middle.divideScalar(Math.max(1, total));
  let radius = 0;
  for (let i = 0; i < total; i++) radius = Math.max(radius, Math.hypot(cards[i * EACH] - middle.x, cards[i * EACH + 1] - middle.y, cards[i * EACH + 2] - middle.z));

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute("shrubCardCentre", new THREE.InstancedBufferAttribute(centres, 4));
  geometry.setAttribute("shrubCardNormal", new THREE.InstancedBufferAttribute(normals, 4));
  geometry.setAttribute("shrubCardData", new THREE.InstancedBufferAttribute(data, 3));
  geometry.instanceCount = total;
  // Wide enough to take in the cards wherever the wind has them.
  const blownMost = reachMost * (LEAN.still + LEAN.gust + LEAN.rock) + CARD_WIDTH[1] * FLUTTER.shake;
  geometry.boundingSphere = new THREE.Sphere(middle, radius + CARD_WIDTH[1] + blownMost);

  // --- How they are drawn ------------------------------------------------------------------------------
  const right = uniform(new THREE.Vector3(1, 0, 0));
  const up = uniform(new THREE.Vector3(0, 1, 0));
  const centre = attribute<"vec4">("shrubCardCentre", "vec4");
  const normal = attribute<"vec4">("shrubCardNormal", "vec4");
  const extra = attribute<"vec3">("shrubCardData", "vec3");
  const far = centre.xyz.sub(cameraPosition).length();
  // The weeds' cards fade out far nearer than the shrubs' (see SMALL_FADE); the shrubs' are not touched.
  const fadeEnd = mix(centre.w.mul(SMALL_FADE.per), float(FADE_END * 2), step(SMALL_FADE.under, centre.w));
  const { place, spin } = clock ? blown(centre.xyz, centre.w, extra.y, extra.z, clock) : { place: centre.xyz, spin: extra.y };
  const material = createCardMaterial(
    {
      centre: place,
      normal: normal.xyz,
      width: centre.w.mul(float(1).sub(smoothstep(fadeEnd.mul(0.8), fadeEnd, far)).mul(float(1).sub(smoothstep(FADE_START, FADE_END, far)))),
      spin,
      tone: normal.w,
      occlusion: extra.x,
    },
    { right, up },
    leafTexture,
    light,
  );
  material.name = "gate undergrowth";
  offerStudy("gate undergrowth", "hidden", [material]);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-undergrowth";
  mesh.renderOrder = CUT_OUT_ORDER;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  // The cards' places are in the world, as the other leaf cards' are (their light is worked out there), so
  // the mesh undoes the placing of the gate's group: its matrix is the inverse of the group's.
  mesh.matrixAutoUpdate = false;
  mesh.matrix.compose(new THREE.Vector3(CENTRE[0], 0, CENTRE[1]), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), HEADING), new THREE.Vector3(1, 1, 1)).invert();
  const camera = new THREE.Vector3();

  return {
    mesh,
    update(view) {
      camera.setFromMatrixPosition(view.matrixWorld);
      mesh.visible = camera.distanceTo(middle) < SEEN + radius;
      if (!mesh.visible) return;
      right.value.setFromMatrixColumn(view.matrixWorld, 0);
      up.value.setFromMatrixColumn(view.matrixWorld, 1);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      leafTexture.dispose();
    },
  };
}

/**
 * Where the wind has a card of leaves now, and how far it is turned: `centre` is where it stands in still air, in
 * the world, `width` its width, `spin` its turn in still air, `reach` how far it goes for each unit of lean (see
 * where the cards are made) and `clock` the shader's clock.
 */
function blown(centre: THREE.Node<"vec3">, width: THREE.Node<"float">, spin: THREE.Node<"float">, reach: THREE.Node<"float">, clock: THREE.Node<"float">) {
  const [cos0, sin0] = [Math.cos(HEADING), Math.sin(HEADING)];
  // Into the gate's frame, where the wind is worked out (as toLocal in gate.ts turns a place).
  const x = centre.x.sub(CENTRE[0]);
  const z = centre.z.sub(CENTRE[1]);
  const across = x.mul(cos0).sub(z.mul(sin0));
  const along = x.mul(sin0).add(z.mul(cos0));
  const blow = blowAt(across, along, clock);
  // The wind's way, and the way across it, in the world (as the cards' places are turned there, above).
  const [windX, windZ] = [WIND[0] * cos0 + WIND[1] * sin0, -WIND[0] * sin0 + WIND[1] * cos0];
  const downwind = vec3(windX, 0, windZ);
  const beside = vec3(-windZ, 0, windX);
  // The shrub leans downwind, and rocks slowly about that: in step with its neighbours, a little behind those upwind.
  const rock = sin(clock.mul(1.3).add(across.mul(0.37)).add(along.mul(0.29)));
  const lean = reach.mul(blow.mul(LEAN.gust).add(LEAN.still).add(rock.mul(LEAN.rock)));
  // Each card flutters at a rate and a time of its own.
  const own = hash(instanceIndex);
  const rate = floor(hash(instanceIndex.add(7919)).mul(4)).mul(FLUTTER.step).add(FLUTTER.rate);
  const phase = clock.mul(rate).add(own.mul(Math.PI * 2));
  const strength = blow.mul(0.75).add(0.25);
  const shake = width.mul(FLUTTER.shake).mul(strength);
  const place = centre
    .add(downwind.mul(lean))
    .add(beside.mul(sin(phase).mul(shake)))
    .add(vec3(0, cos(phase).mul(shake).mul(0.5), 0));
  return { place, spin: spin.add(sin(phase.add(1.1)).mul(FLUTTER.turn).mul(strength)) };
}
