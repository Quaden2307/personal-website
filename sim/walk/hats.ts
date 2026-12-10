/**
 * The hats the walker can wear (sim/walk/avatar.ts), each a few simple solids in the figure's own plain style
 * (sim/walk/figure.ts), as a Roblox accessory sits on its character's head: it goes where the head goes, through
 * jumps, emotes and turns, and stands through roofs as an accessory does, being no part of what the walker bumps
 * into.
 *
 * Each is built round the middle of the head (the figure's head group), facing -Z as the figure does, for a head
 * FIGURE.headRadius across. With each comes the shadow it casts (HatShadow), which the walker adds to its own drawn
 * shadow (sim/walk/walker.ts): a flat brim casts a round shadow as wide as itself, and a crown standing up from the
 * head a long one, as a cone's does.
 */
import * as THREE from "three/webgpu";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import type { HatId } from "./avatar";
import { FIGURE } from "./figure";

/**
 * The shadow a hat casts, in metres above the middle of the head: a flat round brim (its radius, its height), and a
 * crown standing on the head, from a round of radius r0 at height h0 to one of r1 at h1. Null for either is none.
 */
export interface HatShadow {
  readonly brim: readonly [radius: number, height: number] | null;
  readonly crown: readonly [r0: number, h0: number, r1: number, h1: number] | null;
}

export interface Hat {
  /** On the middle of the head, facing -Z. */
  readonly object: THREE.Group;
  /** Every material it is drawn with, for the walker to fade and light as it does its own. */
  readonly materials: readonly THREE.MeshStandardNodeMaterial[];
  /** A part that spins about its own up, as a propeller does, or null. */
  readonly spinner: THREE.Object3D | null;
  readonly shadow: HatShadow;
  dispose(): void;
}

const R = FIGURE.headRadius;

/**
 * A cap's peak: a crescent `thick` deep, from just inside the foot of the crown (`foot`, the crown's radius there) out
 * to `reach`, `half` radians either side of the front (-Z), its top at `top` where it meets the crown and tipped down
 * from there by `tip` radians all along its curve, as a real peak is sewn round its crown: so it meets the crown
 * everywhere, with no forehead showing between them and nothing standing up at its sides.
 */
function capPeak(foot: number, reach: number, half: number, thick: number, tip: number, top: number): THREE.BufferGeometry {
  const outline = new THREE.Shape();
  outline.absarc(0, 0, reach, Math.PI / 2 - half, Math.PI / 2 + half, false);
  outline.absarc(0, 0, foot - 0.004, Math.PI / 2 + half, Math.PI / 2 - half, true);
  const flat = new THREE.ExtrudeGeometry(outline, { depth: thick, bevelEnabled: false, curveSegments: 48 });
  // Laid flat, the front toward -Z and the depth going up.
  flat.rotateX(-Math.PI / 2);
  const at = flat.getAttribute("position");
  const slope = Math.tan(tip);
  for (let i = 0; i < at.count; i++) {
    const r = Math.hypot(at.getX(i), at.getZ(i));
    at.setY(i, at.getY(i) - thick + top - Math.max(0, r - foot) * slope);
  }
  // Smooth over the top and underneath, the edges kept sharp (their corners have texture coordinates of their own).
  flat.deleteAttribute("normal");
  const peak = mergeVertices(flat);
  flat.dispose();
  peak.computeVertexNormals();
  return peak;
}

/** Builds hat `id` for the walker's head, or null for none. */
export function createHat(id: HatId): Hat | null {
  if (id === "none") return null;
  const owned: { dispose(): void }[] = [];
  const materials: THREE.MeshStandardNodeMaterial[] = [];
  const object = new THREE.Group();
  object.name = `hat: ${id}`;
  // Metal is kept to a touch: with no surroundings for it to mirror (the world gives no environment map), a metal
  // shows only the sun's glint and is dark everywhere else, so gold is mostly the colour of gold.
  const material = (colour: number, roughness: number, metalness = 0, side: THREE.Side = THREE.FrontSide) => {
    const made = new THREE.MeshStandardNodeMaterial({ color: colour, roughness, metalness, side });
    owned.push(made);
    materials.push(made);
    return made;
  };
  const add = (geometry: THREE.BufferGeometry, made: THREE.Material, parent: THREE.Object3D = object): THREE.Mesh => {
    owned.push(geometry);
    const mesh = new THREE.Mesh(geometry, made);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  let spinner: THREE.Object3D | null = null;
  let shadow: HatShadow = { brim: null, crown: null };

  if (id === "straw") {
    // A bamboo hat as worn on the terraces of Hunan: a wide, shallow cone resting on the crown of the head, its
    // underside clear of the head everywhere (it would touch where the head's slope matches its own).
    const straw = material(0xd8b46a, 0.85, 0, THREE.DoubleSide);
    const darker = material(0xa98545, 0.85);
    const rim = 0.43;
    const rise = 0.2;
    const apex = 0.28;
    const cone = new THREE.ConeGeometry(rim, rise, 64, 1, true);
    cone.translate(0, apex - rise / 2, 0);
    add(cone, straw);
    // The rim bound round, and rings of the weave stepping up to a knot at the top.
    const edge = new THREE.TorusGeometry(rim, 0.011, 8, 72);
    edge.rotateX(Math.PI / 2);
    edge.translate(0, apex - rise, 0);
    add(edge, darker);
    for (const across of [0.13, 0.25, 0.36]) {
      const ring = new THREE.TorusGeometry(across, 0.0045, 6, 64);
      ring.rotateX(Math.PI / 2);
      ring.translate(0, apex - (across / rim) * rise + 0.003, 0);
      add(ring, darker);
    }
    const knot = new THREE.SphereGeometry(0.024, 12, 8);
    knot.translate(0, apex + 0.004, 0);
    add(knot, darker);
    shadow = { brim: [rim, apex - rise * 0.55], crown: null };
  } else if (id === "cap") {
    // A red baseball cap: a dome down to just above the eyes, a peak out in front, a button on top.
    const red = material(0xc4281c, 0.7, 0, THREE.DoubleSide);
    const deep = material(0x9b1f16, 0.7, 0, THREE.DoubleSide);
    const down = 0.42 * Math.PI;
    const dome = new THREE.SphereGeometry(R + 0.012, 48, 16, 0, Math.PI * 2, 0, down);
    add(dome, red);
    const edgeHeight = (R + 0.012) * Math.cos(down);
    // The peak, tipped down a little from the dome's edge.
    add(capPeak((R + 0.012) * Math.sin(down), 0.42, 0.9, 0.014, 0.12, edgeHeight + 0.003), deep);
    const button = new THREE.SphereGeometry(0.022, 12, 8);
    button.translate(0, R + 0.012, 0);
    add(button, red);
    shadow = { brim: [0.3, edgeHeight], crown: null };
  } else if (id === "cone") {
    // A traffic cone worn as a hat, as Roblox's famous one is: orange, two white bands, on a square foot.
    const orange = material(0xf26b1d, 0.55);
    const white = material(0xf0f0ec, 0.5);
    const foot = 0.247;
    const base = new THREE.BoxGeometry(0.34, 0.03, 0.34);
    base.translate(0, foot + 0.015, 0);
    add(base, orange);
    const bottom = foot + 0.03;
    const radius = 0.15;
    const tall = 0.4;
    const body = new THREE.ConeGeometry(radius, tall, 48, 1);
    body.translate(0, bottom + tall / 2, 0);
    add(body, orange);
    // Each band hugs the cone between two heights, given as shares of the way up it.
    for (const [from, to] of [
      [0.35, 0.47],
      [0.62, 0.7],
    ]) {
      const band = new THREE.CylinderGeometry(radius * (1 - to) + 0.002, radius * (1 - from) + 0.002, tall * (to - from), 48, 1, true);
      band.translate(0, bottom + (tall * (from + to)) / 2, 0);
      add(band, white);
    }
    shadow = { brim: [0.19, foot + 0.015], crown: [radius, bottom, 0, bottom + tall] };
  } else if (id === "topHat") {
    // A black top hat with a red band, its crown widening a little to the top.
    const black = material(0x1d1d22, 0.45);
    const band = material(0x7a1a1a, 0.6);
    const seat = 0.205;
    const brim = new THREE.CylinderGeometry(0.28, 0.28, 0.016, 64);
    brim.translate(0, seat, 0);
    add(brim, black);
    const tall = 0.3;
    const crown = new THREE.CylinderGeometry(0.165, 0.155, tall, 48);
    crown.translate(0, seat + tall / 2, 0);
    add(crown, black);
    const ribbon = new THREE.CylinderGeometry(0.1585, 0.1575, 0.05, 48, 1, true);
    ribbon.translate(0, seat + 0.008 + 0.025, 0);
    add(ribbon, band);
    shadow = { brim: [0.28, seat], crown: [0.155, seat, 0.165, seat + tall] };
  } else if (id === "crown") {
    // A gold crown of eight points, with a ball on each point and a jewel under it, red and blue in turn.
    const gold = material(0xf0b838, 0.38, 0.25, THREE.DoubleSide);
    const ruby = material(0xd01c2c, 0.25, 0.1);
    const sapphire = material(0x2a5bd7, 0.25, 0.1);
    const seat = 0.19;
    const high = 0.09;
    const points = 8;
    const spike = 0.075;
    const band = new THREE.CylinderGeometry(0.175, 0.17, high, 96, 1, true);
    // Raise the top edge into points: highest at each point, down to the band between them.
    const position = band.getAttribute("position");
    for (let i = 0; i < position.count; i++) {
      if (position.getY(i) <= 0) continue;
      const turn = (Math.atan2(position.getX(i), position.getZ(i)) / (Math.PI * 2)) * points;
      const share = turn - Math.floor(turn);
      position.setY(i, position.getY(i) + spike * (1 - Math.abs(2 * share - 1)));
    }
    band.computeVertexNormals();
    band.translate(0, seat + high / 2, 0);
    add(band, gold);
    for (let i = 0; i < points; i++) {
      // The points stand where the band's angle is half a step past each multiple of a step.
      const angle = ((i + 0.5) / points) * Math.PI * 2;
      const tip = new THREE.SphereGeometry(0.014, 10, 8);
      tip.translate(Math.sin(angle) * 0.174, seat + high + spike, Math.cos(angle) * 0.174);
      add(tip, gold);
      const jewel = new THREE.SphereGeometry(0.016, 12, 8);
      jewel.scale(1, 1, 0.6);
      jewel.rotateY(angle);
      jewel.translate(Math.sin(angle) * 0.176, seat + high * 0.45, Math.cos(angle) * 0.176);
      add(jewel, i % 2 === 0 ? ruby : sapphire);
    }
    shadow = { brim: null, crown: [0.17, seat, 0.175, seat + high + spike * 0.5] };
  } else if (id === "pilot") {
    // An airline pilot's peaked cap: a dark band, a white top wider than it, a shiny black peak and a gold badge.
    const navy = material(0x1a2238, 0.6);
    const white = material(0xf2f2ee, 0.65);
    const peakMaterial = material(0x111214, 0.25, 0, THREE.DoubleSide);
    const gold = material(0xe0b23c, 0.4, 0.25);
    const seat = 0.16;
    const bandHigh = 0.065;
    const band = new THREE.CylinderGeometry(0.236, 0.232, bandHigh, 48);
    band.translate(0, seat + bandHigh / 2, 0);
    add(band, navy);
    const topHigh = 0.05;
    const top = new THREE.CylinderGeometry(0.285, 0.236, topHigh, 48);
    top.translate(0, seat + bandHigh + topHigh / 2, 0);
    add(top, white);
    // The peak, tipped well down from the foot of the band.
    add(capPeak(0.232, 0.36, 0.75, 0.012, 0.35, seat + 0.01), peakMaterial);
    // The badge on the front of the band: a gold boss with a wing either side.
    const front = -0.236;
    const boss = new THREE.SphereGeometry(0.018, 12, 8);
    boss.scale(1, 1, 0.45);
    boss.translate(0, seat + bandHigh * 0.55, front - 0.004);
    add(boss, gold);
    for (const side of [-1, 1]) {
      const wing = new THREE.BoxGeometry(0.05, 0.011, 0.004);
      wing.translate(side * 0.036, 0, 0);
      wing.rotateZ(side * 0.22);
      wing.translate(0, seat + bandHigh * 0.55, front - 0.003);
      add(wing, gold);
    }
    const cord = new THREE.TorusGeometry(0.2335, 0.0045, 6, 64, Math.PI * 0.55);
    cord.rotateX(Math.PI / 2);
    // The arc runs from +X round toward +Z; turned so that its middle faces the front (-Z).
    cord.rotateY(Math.PI / 2 + Math.PI * 0.275);
    cord.translate(0, seat + 0.012, 0);
    add(cord, gold);
    shadow = { brim: [0.285, seat + bandHigh + topHigh / 2], crown: null };
  } else if (id === "propeller") {
    // A propeller beanie: a dome in four colours, a band round its edge, and a little propeller on top that spins.
    const colours = [0xd8342c, 0xf5cd30, 0x2f6fd6, 0x3e9b4f];
    const down = 0.4 * Math.PI;
    colours.forEach((colour, i) => {
      const quarter = new THREE.SphereGeometry(R + 0.012, 12, 14, (i * Math.PI) / 2, Math.PI / 2, 0, down);
      add(quarter, material(colour, 0.75, 0, THREE.DoubleSide));
    });
    const edge = new THREE.TorusGeometry((R + 0.012) * Math.sin(down), 0.011, 8, 64);
    edge.rotateX(Math.PI / 2);
    edge.translate(0, (R + 0.012) * Math.cos(down), 0);
    add(edge, material(0xf5cd30, 0.75));
    const stemMaterial = material(0x9a9aa0, 0.45, 0.2);
    const stem = new THREE.CylinderGeometry(0.009, 0.012, 0.05, 10);
    stem.translate(0, R + 0.012 + 0.022, 0);
    add(stem, stemMaterial);
    const propeller = new THREE.Group();
    propeller.position.y = R + 0.012 + 0.05;
    object.add(propeller);
    const hub = new THREE.SphereGeometry(0.017, 12, 8);
    add(hub, material(0xf5cd30, 0.5), propeller);
    const bladeMaterial = material(0xd8342c, 0.55, 0, THREE.DoubleSide);
    for (const side of [-1, 1]) {
      const blade = new THREE.BoxGeometry(0.11, 0.005, 0.034);
      // Pitched as a propeller's blades are, each the opposite way about its own length.
      blade.rotateX(side * 0.3);
      blade.translate(side * 0.068, 0, 0);
      add(blade, bladeMaterial, propeller);
    }
    spinner = propeller;
  }

  return {
    object,
    materials,
    spinner,
    shadow,
    dispose() {
      object.removeFromParent();
      for (const thing of owned) thing.dispose();
    },
  };
}
