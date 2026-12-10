/**
 * The tools in the walker's backpack as they are drawn (sim/walk/backpack.ts): a paper dart folded from a sheet of
 * white paper, and the ticket, a card with a red stub. The walker holds them (walker.ts), and paper planes thrown
 * fly as the same dart (paperPlaneView.ts).
 *
 * Each faces -Z with +Y up, like the vehicles and the figures, its middle at its origin.
 */
import * as THREE from "three/webgpu";
import { PAPER_PLANE } from "./paperPlane";

/**
 * The paper's colour, a little warm, and the ticket's card and stub. The paper is a little greyer than white
 * paper: in the gate's strong light whiter would burn out to one flat shape, with no fold or wing to be told apart.
 */
export const PAPER_COLOUR = 0xd8d4ca;
/** Paper is matte, as rough as a surface gets: any smoother and it shines toward a low sun seen across it. */
export const PAPER_ROUGHNESS = 1;
export const TICKET_COLOUR = 0xf3e7cf;
export const STUB_COLOUR = 0xc8432f;

/**
 * A paper dart, 28 cm from nose to tail and 16 cm across: two wings folded up a little from the middle, and the
 * fold hanging under them as a keel, its bottom PAPER_PLANE.keel below the middle. Flat triangles, to be drawn from
 * both sides, with colours to multiply the paper's by (`vertexColors`): darker down into the middle fold and in the
 * keel under the wings, where little light gets, so that the fold shows even where the sun burns the paper white.
 */
export function createPaperPlaneGeometry(): THREE.BufferGeometry {
  const nose = [0, 0.004, -0.16];
  const left = [-0.08, 0.016, 0.12];
  const right = [0.08, 0.016, 0.12];
  const middle = [0, -0.002, 0.12];
  const keel = [0, -PAPER_PLANE.keel, 0.12];
  // Each wing in two, with a crease along it, so that the light falls on it in two shades as on folded paper: the
  // halves next to the middle fold rise more steeply from it than the outer halves, so that the fold shows as a line.
  const leftCrease = [-0.035, 0.009, 0.12];
  const rightCrease = [0.035, 0.009, 0.12];
  const triangles = [
    [nose, left, leftCrease],
    [nose, leftCrease, middle],
    [nose, middle, rightCrease],
    [nose, rightCrease, right],
    [nose, keel, middle],
  ];
  // How much light each corner of each triangle gets, as the triangles above.
  const shades = [
    [1, 1, 0.94],
    [0.96, 0.94, 0.7],
    [0.96, 0.7, 0.94],
    [1, 0.94, 1],
    [0.8, 0.6, 0.66],
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(triangles.flat(2), 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(shades.flat().flatMap((shade) => [shade, shade, shade]), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The ticket: a card 15 cm by 7.5 cm with its stub at the left end, standing upright and facing -Z. */
export function createTicketModel(owned: { dispose(): void }[]): THREE.Group {
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    owned.push(thing);
    return thing;
  };
  const group = new THREE.Group();
  group.name = "ticket";
  const card = new THREE.Mesh(keep(new THREE.BoxGeometry(0.115, 0.075, 0.004)), keep(new THREE.MeshStandardNodeMaterial({ color: TICKET_COLOUR, roughness: 0.8, metalness: 0 })));
  card.position.x = 0.0175;
  const stub = new THREE.Mesh(keep(new THREE.BoxGeometry(0.035, 0.075, 0.0042)), keep(new THREE.MeshStandardNodeMaterial({ color: STUB_COLOUR, roughness: 0.75, metalness: 0 })));
  stub.position.x = -0.0575;
  group.add(card, stub);
  return group;
}
