import * as THREE from "three/webgpu";
import { Fn, attribute, cameraViewMatrix, cos, cross, dFdx, dFdy, diffuseColor, dot, float, length, max, mix, normalize, positionLocal, positionView, sin, smoothstep, step, uniform, uv, vec2, vec3 } from "three/tsl";
import type { CollisionField } from "../../core/types";
import { sunlightAt } from "../../flight/lighting";
import { BOOTH_ROOF, CART, CART_ALONG, CART_FRONT, CENSER, FLOOR, PAVILION_ROOFS, PLAZA, SIGNPOST, STONE, WIND, floorAt, stairHeight, toWorld } from "./gate";
import type { RailPost } from "./gateMasonry";
import { lightPassage, offerStudy } from "./gateMaterials";

/**
 * What moves at the gate besides its people: the wish ribbons on the balustrades, the birds in the air,
 * and the pigeons on the plaza.
 *
 * The ribbons are strips of red and gold cloth knotted round the necks of the balustrades' posts, as
 * visitors leave them on the railings of such stairways: thick along the stairs, thinner round the plaza
 * and along the floor through the arch. All of them are one mesh, drawn once. Each is a band round its
 * post, a knot, and two tails, and every corner of a tail lies on the knot until the graphics chip puts
 * it where the wind has the tail just then: gusts cross the gate one after another, and a tail hangs
 * still, lifts and streams out as each passes, rippling along its length. A ribbon on the side of a
 * post the wind blows onto is pressed along the rail instead of streaming away from it.
 *
 * The birds are swifts that chase one another down the stairway, round over the plaza and back up into
 * the arch, and kites that wheel slowly in the sky beyond it, where they cross the low sun as seen from
 * the plaza. Each follows a closed path of its own, rolls into its turns as a bird must to make them,
 * and beats its wings in bursts between glides. They are a few triangles each, all in one mesh whose
 * corners are worked out again every frame.
 *
 * The pigeons walk about the plaza in two small flocks, bobbing their heads, pecking at the paving and
 * looking about. When the walker comes near, or one of the visitors walking the gate's round passes
 * (gateVisitors.ts), or the family's youngest runs at them (gateChaser.ts), the nearest take off, those
 * beside them follow, and they fly a round or two over the plaza together before gliding down, wings
 * raised, somewhere farther from the walker and off the visitors' way. The faster the walker comes at
 * them, the sooner they go.
 *
 * Everything is laid out in the gate's own frame (see gate.ts), with heights in world metres.
 */

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Past these distances from the gate the ribbons and the birds are too small to see and are not drawn, metres. */
const RIBBONS_SEEN = 450;
const BIRDS_SEEN = 1600;

/**
 * The shader's clock starts again after this many seconds, so that it stays exact however long the page
 * is open. Every rate below that the clock is multiplied by is a whole number of hundredths, and
 * 200π seconds is a whole number of turns of each of those, so nothing jumps when it does.
 */
const CLOCK_WRAP = 200 * Math.PI;

/** A ribbon's measures, metres. */
const RIBBON = {
  /** How far off the post's face the band lies, and how much farther each further ribbon on the same post. */
  off: 0.003,
  layer: 0.002,
  /** Half the band's height, and how far above the rail's top and below the post's cap it keeps. */
  bandHalf: 0.011,
  clear: 0.007,
  /** Half a tail's width, how many lengths it is drawn in, and the shortest and the longest. */
  halfWidth: 0.012,
  lengths: 8,
  shortest: 0.2,
  longest: 0.52,
  /** The knot may sit this far either side of the middle of the post's face. */
  aside: 0.05,
} as const;

/** The cloth's colours, in sRGB as written: reds, the most of them; golds; and reds the sun has faded. */
const REDS = [0xc4161c, 0xb01218, 0xd3271f, 0xa30f1a] as const;
const GOLDS = [0xe0a82e, 0xd9b44a] as const;
const FADED = [0xd96a58, 0xdf7b3c] as const;
/** How much of the sun's light on a ribbon's far side comes through the cloth, in its colour. */
const THROUGH = 0.55;

/**
 * The face's own normal in the camera's frame, from how the drawn point moves across the screen: the
 * ribbons' faces turn as they flutter and the birds' as they fly, so none can be stored with the corners.
 * It looks toward the camera from either side of a face.
 */
const faceNormal = (): Vec3Node => cross(dFdx(positionView), dFdy(positionView)).normalize();

/**
 * How many ribbons a post is likely to carry, 0 to 1: the most along the stairs and by their foot, where
 * everyone passes, fewer round the rest of the plaza and the deeper into the passage.
 */
function busy(post: RailPost): number {
  if (post.z > PLAZA.north) {
    const fromStairs = Math.hypot(Math.max(0, Math.abs(post.x) - 4.5), post.z - PLAZA.north);
    return 0.22 + 0.78 * (1 - smooth(4, 30, fromStairs));
  }
  if (post.z > FLOOR.south - 1) return 1;
  return 0.3 + 0.55 * smooth(FLOOR.south - 40, FLOOR.south, post.z);
}

/** The side of a post that looks toward where people walk (the plaza's middle, the stairs or the floor), as a unit vector across the balustrade. */
function inward(post: RailPost): [number, number] {
  const [x, z] = [-post.along[1], post.along[0]];
  const middle = post.z > PLAZA.north ? (PLAZA.north + PLAZA.south) / 2 : post.z < FLOOR.south ? (FLOOR.north + FLOOR.south) / 2 : post.z;
  return x * -post.x + z * (middle - post.z) >= 0 ? [x, z] : [-x, -z];
}

/**
 * One ribbon about a post that stands at the origin with its top `neck` above the band's middle: the band,
 * the knot on the face that looks along +x, and the two tails. `strip` says what each corner is: how far
 * down its tail it is (0 at the knot to 1 at the end), which edge of the tail (-1 or 1), which tail
 * (-1 the longer, 1 the shorter), and whether it moves with the knot (1) or is part of the band (0).
 */
function ribbonGeometry(half: number): THREE.BufferGeometry {
  const face = half + RIBBON.off;
  const positions: number[] = [];
  const strip: number[] = [];
  const index: number[] = [];
  const corner = (x: number, y: number, z: number, hang = 0, edge = 0, which = 0, loose = 0): number => {
    positions.push(x, y, z);
    strip.push(hang, edge, which, loose);
    return positions.length / 3 - 1;
  };
  const quad = (a: number, b: number, c: number, d: number) => index.push(a, b, c, a, c, d);

  // The band, round the post.
  const ring = [
    [face, face],
    [-face, face],
    [-face, -face],
    [face, -face],
  ];
  const low = ring.map(([x, z]) => corner(x, -RIBBON.bandHalf, z));
  const high = ring.map(([x, z]) => corner(x, RIBBON.bandHalf, z));
  for (let i = 0; i < 4; i++) quad(low[i], low[(i + 1) % 4], high[(i + 1) % 4], high[i]);

  // The knot: a small lump on the band, narrower at its top.
  const foot = [
    [-0.013, -0.014],
    [-0.013, 0.014],
    [0.012, 0.014],
    [0.012, -0.014],
  ].map(([y, z]) => corner(face, y, z, 0, 0, 0, 1));
  const crown = [
    [-0.008, -0.008],
    [-0.008, 0.008],
    [0.007, 0.008],
    [0.007, -0.008],
  ].map(([y, z]) => corner(face + 0.011, y, z, 0, 0, 0, 1));
  for (let i = 0; i < 4; i++) quad(foot[i], foot[(i + 1) % 4], crown[(i + 1) % 4], crown[i]);
  quad(crown[0], crown[1], crown[2], crown[3]);

  // The tails: every corner on the knot's underside, to be moved along its tail when drawn. Each tail's
  // end is cut on the slant, the two of them opposite ways.
  for (const which of [-1, 1]) {
    let last: [number, number] | null = null;
    for (let j = 0; j <= RIBBON.lengths; j++) {
      const hang = j / RIBBON.lengths;
      const slant = j === RIBBON.lengths ? 0.07 : 0;
      const row: [number, number] = [
        corner(face + 0.006, -0.01, 0, hang - (which < 0 ? slant : 0), -1, which, 1),
        corner(face + 0.006, -0.01, 0, hang - (which < 0 ? 0 : slant), 1, which, 1),
      ];
      if (last) quad(last[0], last[1], row[1], row[0]);
      last = row;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  // Never read for the light (see faceNormal), but three.js draws a mesh without normals another way.
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(positions.flatMap((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute("strip", new THREE.Float32BufferAttribute(strip, 4));
  geometry.setIndex(index);
  return geometry;
}

/**
 * How hard the wind blows at (x, z) in the gate's frame, 0 (still) to 1, on the graphics chip: gusts some ninety
 * metres apart cross the gate at seven metres a second, their fronts bent, with quicker flurries in them, as `gust`
 * in gate.ts works it out. `clock` is the shader's clock (see CLOCK_WRAP) and `own` shifts the flurries, so that
 * things side by side need not flutter in step. The ribbons blow in it, and so do the shrubs on the banks beside
 * the stairs (gateUndergrowth.ts).
 */
export function blowAt(x: FloatNode, z: FloatNode, clock: FloatNode, own: FloatNode | number = 0): FloatNode {
  const downwind = x.mul(WIND[0]).add(z.mul(WIND[1]));
  const across = x.mul(WIND[1]).sub(z.mul(WIND[0]));
  const front = sin(clock.mul(0.5).sub(downwind.mul(0.07)).add(sin(across.mul(0.045).add(clock.mul(0.11))).mul(1.6)));
  const flurry = sin(clock.mul(1.7).sub(downwind.mul(0.35)).add(own)).mul(0.5).add(0.5);
  return smoothstep(-0.6, 0.9, front).mul(flurry.mul(0.35).add(0.65));
}

/**
 * What the ribbons are drawn with. Each ribbon's colour is its instance's. `flutter` is, for each: the way its
 * knot's face looks (x and z, a unit vector), its longer tail's length, and a number of its own from 0 to 2π.
 * `tie` is how far along the face its knot sits, and how much of the sun reaches it (0 to 1).
 */
function createRibbonMaterial(clock: FloatNode, toLight: Vec3Node, sunShine: THREE.Node<"color">): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0, side: THREE.DoubleSide });
  const strip = attribute<"vec4">("strip", "vec4");
  const flutter = attribute<"vec4">("flutter", "vec4");
  const tie = attribute<"vec2">("tie", "vec2");

  // In an instanced mesh `positionLocal` is where the corner stands in the gate's frame once its ribbon
  // is placed, and what is worked out here takes its place.
  material.positionNode = Fn(() => {
    const hang = strip.x;
    const edge = strip.y;
    const which = strip.z;
    const out = vec3(flutter.x, 0, flutter.y);
    const along = vec3(flutter.y.negate(), 0, flutter.x);
    const knot = positionLocal.add(along.mul(tie.x.mul(strip.w)));
    const own = flutter.w.add(which.mul(1.9));

    // The wind here and now, 0 (still) to 1, with a flurry of this ribbon's own.
    const blow = blowAt(knot.x, knot.z, clock, own);

    // The way this tail is blown, level: with the wind, but never back through the post or the rail it
    // hangs in front of. Where the wind blows onto the face it hangs from, rather than off it, it is pressed
    // along the rail, and less of the wind reaches it. The two tails part a little.
    const outward = out.x.mul(WIND[0]).add(out.z.mul(WIND[1]));
    const beside = along.x.mul(WIND[0]).add(along.z.mul(WIND[1]));
    const share = normalize(vec2(beside.add(which.mul(0.2)), max(outward, 0.2)));
    const blown = along.mul(share.x).add(out.mul(share.y));
    const reached = smoothstep(-0.9, 0.5, outward).mul(0.5).add(0.5);
    // How far from hanging straight down it leans, radians: a little always, swaying, and far in a gust.
    const lean = blow.mul(reached).add(0.07).add(sin(clock.mul(1.3).add(own)).mul(0.05));

    // Along the tail from the knot, metres; the shorter tail is four fifths of the longer.
    const run = hang.mul(flutter.z).mul(which.mul(-0.11).add(0.89));
    const up = vec3(0, 1, 0);
    const tangent = blown.mul(sin(lean)).sub(up.mul(cos(lean)));
    const lifted = blown.mul(cos(lean)).add(up.mul(sin(lean)));
    const sideways = vec3(blown.z, 0, blown.x.negate());
    // Ripples run down it, larger toward its free end and in a gust.
    const ripple = sin(run.mul(24).sub(clock.mul(9.5)).add(own)).mul(hang).mul(blow.mul(0.03).add(0.004));
    const weave = sin(run.mul(15).sub(clock.mul(7.1)).add(own.mul(1.7))).mul(hang).mul(blow.mul(0.018).add(0.003));
    const middle = knot.add(tangent.mul(run)).add(lifted.mul(ripple)).add(sideways.mul(weave));

    // Its width lies along the post's face where it leaves the knot, turned a little as it was tied, and
    // across the wind once it streams. It is pinched where it leaves the knot.
    const twist = sin(own.mul(3.1)).mul(0.5);
    const tied = along.mul(cos(twist)).add(out.mul(sin(twist)));
    const streaming = sideways.mul(step(0, dot(sideways, along)).mul(2).sub(1));
    const width = normalize(mix(tied, streaming, smoothstep(0, 0.4, hang).mul(smoothstep(0.12, 0.5, lean))));
    return middle.add(width.mul(edge).mul(smoothstep(0, 0.12, hang).mul(0.55).add(0.45).mul(RIBBON.halfWidth)));
  })();

  const normal = faceNormal();
  material.normalNode = normal;
  // Thin cloth: the sun on its far side shows through it, in its own colour.
  const behind = dot(normal, cameraViewMatrix.transformDirection(toLight)).negate().max(0);
  const through = diffuseColor.rgb.mul(sunShine).mul(behind.mul(tie.y).mul(THROUGH / Math.PI));
  lightPassage(material, diffuseColor.rgb, through, 0.8);
  return material;
}

/** The ribbons: their mesh, and what tells it the time and the light. */
function createRibbons(posts: readonly RailPost[], random: () => number, clock: FloatNode, toLight: Vec3Node, sunShine: THREE.Node<"color">) {
  // Which ribbons there are: for each, its post, the face its knot is on, and its own measures.
  const ties: { post: RailPost; out: [number, number]; y: number; scale: number; aside: number; length: number; own: number; tone: number }[] = [];
  for (const post of posts) {
    const crowd = busy(post);
    if (random() > 0.25 + 0.7 * crowd) continue;
    const count = 1 + Math.floor(random() ** 1.6 * (1.5 + 5.5 * crowd));
    const inside = inward(post);
    // The band keeps between the rail's top, which is higher against the post's uphill face where the balustrade climbs, and the post's cap.
    const lowest = post.y - post.neck + Math.abs(post.slope) * post.half + RIBBON.clear + RIBBON.bandHalf;
    const highest = post.y - RIBBON.clear - RIBBON.bandHalf;
    for (let k = 0; k < count; k++) {
      const out: [number, number] = random() < 0.68 ? inside : [-inside[0], -inside[1]];
      const pick = random();
      const tones = pick < 0.78 ? REDS : pick < 0.92 ? GOLDS : FADED;
      ties.push({
        post,
        out,
        y: lowest + (highest - lowest) * random(),
        scale: (post.half + RIBBON.off + k * RIBBON.layer) / (post.half + RIBBON.off),
        aside: (random() * 2 - 1) * RIBBON.aside,
        length: RIBBON.shortest + (RIBBON.longest - RIBBON.shortest) * random() ** 1.3,
        own: random() * Math.PI * 2,
        tone: tones[Math.floor(random() * tones.length)],
      });
    }
  }

  const geometry = ribbonGeometry(posts[0]?.half ?? 0.08);
  const flutter = new THREE.InstancedBufferAttribute(new Float32Array(ties.length * 4), 4);
  const tie = new THREE.InstancedBufferAttribute(new Float32Array(ties.length * 2), 2);
  geometry.setAttribute("flutter", flutter);
  geometry.setAttribute("tie", tie);
  const material = createRibbonMaterial(clock, toLight, sunShine);
  const mesh = new THREE.InstancedMesh(geometry, material, ties.length);
  mesh.name = "gate-ribbons";
  // The tails are drawn away from where their corners are stored, so three.js cannot tell whether the
  // ribbons are in view: they are all drawn, or none (see update).
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const colour = new THREE.Color();
  ties.forEach((each, i) => {
    // Turned so that the knot's face, which the geometry has looking along +x, looks along `out`.
    quaternion.setFromAxisAngle(up, Math.atan2(-each.out[1], each.out[0]));
    matrix.compose(position.set(each.post.x, each.y, each.post.z), quaternion, scale.set(each.scale, 1, each.scale));
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, colour.setHex(each.tone));
    flutter.setXYZW(i, each.out[0], each.out[1], each.length, each.own);
    tie.setXY(i, each.aside, 1);
  });

  return {
    mesh,
    material,
    /** Which ribbons the sun reaches: those under the mountain are in its shade. */
    shade(collision: CollisionField, ceiling: number, toLightWorld: THREE.Vector3): void {
      const at = new THREE.Vector3();
      const known = new Map<RailPost, number>();
      ties.forEach((each, i) => {
        let sunlit = known.get(each.post);
        if (sunlit === undefined) {
          const [x, z] = toWorld(each.post.x, each.post.z);
          sunlit = sunlightAt(collision, at.set(x, each.post.y, z), toLightWorld, 1, ceiling);
          known.set(each.post, sunlit);
        }
        tie.setY(i, sunlit);
      });
      tie.needsUpdate = true;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}

/** A kind of bird: its shape in its own frame (x to its right, y up, z the way it flies), metres, and how it beats its wings. */
interface BirdKind {
  /** The corners of the body and the tail, and their triangles. */
  body: readonly (readonly [number, number, number])[];
  bodyFaces: readonly number[];
  /** The corners of the right wing laid flat, x and z, and their triangles. The left wing is its mirror image. */
  wing: readonly (readonly [number, number])[];
  wingFaces: readonly number[];
  /** Where a wing hinges on the body: how far out and how high. */
  hinge: readonly [number, number];
  /** From the body's middle to a wing's tip. */
  halfSpan: number;
  /** Its colour, in sRGB as written: the body's and the wings'. */
  tones: readonly [number, number];
  /** Beats a second, how far a wing swings either way from level (radians), and where it is held in a glide (above level, radians). */
  beat: { rate: number; swing: number; glide: number };
  /** How fast it flies, metres a second: from the first to the second. */
  speed: readonly [number, number];
}

/** A swift: a small dark bird with long wings swept back like a sickle and a short forked tail. */
const SWIFT: BirdKind = {
  body: [
    [0, 0, 0.105],
    [0.026, 0, 0.03],
    [0, 0.022, 0.03],
    [-0.026, 0, 0.03],
    [0, -0.024, 0.03],
    [0, 0, -0.075],
    [-0.036, 0, -0.15],
    [0.036, 0, -0.15],
    [0, 0, -0.105],
  ],
  bodyFaces: [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1, 5, 2, 1, 5, 3, 2, 5, 4, 3, 5, 1, 4, 5, 7, 8, 5, 8, 6],
  wing: [
    [0.022, 0.06],
    [0.022, -0.008],
    [0.115, 0.055],
    [0.12, -0.02],
    [0.2, 0.012],
    [0.19, -0.05],
    [0.27, -0.09],
  ],
  wingFaces: [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6],
  hinge: [0.022, 0.004],
  halfSpan: 0.27,
  tones: [0x1f1b19, 0x27221f],
  beat: { rate: 8.5, swing: 0.75, glide: -0.1 },
  speed: [11.5, 15.5],
};

/** A kite: a brown bird of prey a metre and a half across, with broad wings fingered at their tips and a long tail, which soars more than it beats. */
const KITE: BirdKind = {
  body: [
    [0, 0, 0.27],
    [0.065, 0, 0.09],
    [0, 0.055, 0.09],
    [-0.065, 0, 0.09],
    [0, -0.06, 0.09],
    [0, 0, -0.2],
    [-0.11, 0, -0.45],
    [0.11, 0, -0.45],
    [0, 0, -0.4],
  ],
  bodyFaces: [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1, 5, 2, 1, 5, 3, 2, 5, 4, 3, 5, 1, 4, 5, 7, 8, 5, 8, 6],
  wing: [
    [0.055, 0.14],
    [0.055, -0.14],
    [0.36, 0.17],
    [0.38, -0.13],
    [0.62, 0.11],
    [0.6, -0.12],
    [0.8, 0.05],
    [0.67, 0.035],
    [0.79, -0.01],
    [0.665, -0.035],
    [0.75, -0.075],
  ],
  wingFaces: [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 9, 4, 9, 7, 4, 7, 6, 7, 9, 8, 9, 5, 10],
  hinge: [0.055, 0.01],
  halfSpan: 0.8,
  tones: [0x4a3423, 0x3d2c20],
  beat: { rate: 2.4, swing: 0.5, glide: 0.16 },
  speed: [8, 10],
};

/** A point a bird's path passes: across and along the gate, how high, and how far a bird may stray from it, metres. */
type Waypoint = readonly [x: number, z: number, height: number, room: number];

/**
 * The paths, each a closed round through its points in turn. The swifts' heights are above the walking line
 * (the plaza, the line of the steps' edges, the floor): low over the stairs, where they must keep between the
 * trees either side, and well over heads; higher where they turn, over the plaza, inside the arch's mouth, or
 * in the open beyond the arch. All keep clear of where the plane runs and leaves, low along the middle.
 */
const SWIFT_PATHS: readonly { birds: number; points: readonly Waypoint[] }[] = [
  {
    // Up the stairs, through the arch, round in the open beyond it, and back.
    birds: 5,
    points: [
      [11, 116, 15, 4],
      [0, 127, 17, 4],
      [-11, 116, 15, 4],
      [-2.6, 96, 10, 1.2],
      [-2, 70, 7, 0.8],
      [-2.2, 48, 9, 1],
      [-4.5, 22, 17, 3],
      [-5.5, -20, 21, 3],
      [-11, -52, 25, 4],
      [0, -68, 27, 5],
      [11, -52, 25, 4],
      [5.5, -20, 23, 3],
      [4.5, 22, 19, 3],
      [2.2, 48, 12, 1],
      [2, 70, 7.5, 0.8],
      [2.6, 96, 10, 1.2],
    ],
  },
  {
    // Up the stairs, round inside the arch's mouth, and back down to the plaza.
    birds: 5,
    points: [
      [15, 110, 12, 4],
      [0, 124, 14, 4],
      [-15, 110, 12, 4],
      [-2.8, 92, 9, 1.2],
      [-2, 68, 6.5, 0.8],
      [-2.4, 50, 9, 1],
      [-6.5, 33, 14, 1.5],
      [-7.5, 20, 18, 2],
      [0, 11, 20, 2.5],
      [7.5, 20, 18, 2],
      [6.5, 33, 14, 1.5],
      [2.4, 50, 10, 1],
      [2, 68, 7, 0.8],
      [2.8, 92, 9, 1.2],
    ],
  },
  {
    // Round over the plaza.
    birds: 4,
    points: [
      [-17, 98, 9, 3],
      [-22, 118, 8, 3],
      [-9, 134, 10, 3],
      [9, 131, 9, 3],
      [22, 116, 12, 3],
      [15, 97, 10, 3],
      [0, 93, 12, 2.5],
    ],
  },
];

/** The kites' circles: the middle of each, its radius, and its height in the world, metres. Two beyond the arch, seen through it from the plaza; one over the forest in front of the mountain. */
const KITE_CIRCLES: readonly { x: number; z: number; radius: number; y: number }[] = [
  { x: 5, z: -100, radius: 26, y: 399 },
  { x: -12, z: -150, radius: 36, y: 411 },
  { x: -32, z: 66, radius: 17, y: 395 },
];

/** A bird in the air: its kind, its path, where along it the bird is (0 to 1), and its own numbers. */
interface Bird {
  kind: BirdKind;
  path: THREE.CatmullRomCurve3;
  length: number;
  at: number;
  speed: number;
  own: number;
  /** The way its back faces, which turns more slowly than its path bends. */
  back: THREE.Vector3;
  /** Whether its path is clear of the rock (see shade). */
  clear: boolean;
}

/** The birds: their mesh, and what moves them. */
function createBirds(random: () => number) {
  const birds: Bird[] = [];
  const fly = (kind: BirdKind, points: THREE.Vector3[]) => {
    const path = new THREE.CatmullRomCurve3(points, true, "centripetal");
    path.arcLengthDivisions = 400;
    birds.push({ kind, path, length: path.getLength(), at: random(), speed: kind.speed[0] + (kind.speed[1] - kind.speed[0]) * random(), own: random() * Math.PI * 2, back: new THREE.Vector3(0, 1, 0), clear: true });
  };
  for (const route of SWIFT_PATHS) {
    for (let k = 0; k < route.birds; k++) {
      // Each bird's own round: the path's points, each moved within its room; a little higher or lower
      // than the others throughout; mirrored for some, and flown the other way round by some.
      const mirror = random() < 0.5 ? -1 : 1;
      const tier = random() * 2.4;
      const points = route.points.map(([x, z, height, room]) => {
        const px = mirror * x + (random() * 2 - 1) * room;
        const pz = z + (random() * 2 - 1) * room * 1.5;
        return new THREE.Vector3(px, stairHeight(pz) + height + (random() * 2 - 1) * room * 0.7 + tier * Math.min(1, room / 2), pz);
      });
      if (random() < 0.5) points.reverse();
      fly(SWIFT, points);
    }
  }
  for (const circle of KITE_CIRCLES) {
    const turn = random() < 0.5 ? -1 : 1;
    const tilt = random() * Math.PI * 2;
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < 10; i++) {
      const angle = (turn * i * Math.PI * 2) / 10;
      const radius = circle.radius * (1 + 0.12 * Math.sin(2 * angle + tilt));
      points.push(new THREE.Vector3(circle.x + radius * Math.cos(angle), circle.y + 3 * Math.sin(angle + tilt), circle.z + radius * Math.sin(angle)));
    }
    fly(KITE, points);
  }

  // One mesh for all of them: each bird's body, then its right wing, then its left.
  const corners = birds.reduce((sum, bird) => sum + bird.kind.body.length + 2 * bird.kind.wing.length, 0);
  const positions = new Float32Array(corners * 3);
  const colours = new Float32Array(corners * 3);
  const index: number[] = [];
  const colour = new THREE.Color();
  let first = 0;
  for (const bird of birds) {
    const { body, bodyFaces, wing, wingFaces, tones } = bird.kind;
    for (const corner of bodyFaces) index.push(first + corner);
    for (const side of [0, 1]) for (const corner of wingFaces) index.push(first + body.length + side * wing.length + corner);
    const count = body.length + 2 * wing.length;
    for (let i = 0; i < count; i++) {
      colour.setHex(tones[i < body.length ? 0 : 1]);
      colours.set([colour.r, colour.g, colour.b], (first + i) * 3);
    }
    first += count;
  }
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(positions, 3);
  position.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  // Never read for the light (see faceNormal), but three.js draws a mesh without normals another way.
  geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(corners * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setIndex(index);
  const material = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  material.normalNode = faceNormal();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "gate-birds";
  // Its corners move every frame: it is drawn whenever the gate is near enough (see update).
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  const before = new THREE.Vector3();
  const here = new THREE.Vector3();
  const after = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const bend = new THREE.Vector3();
  const lift = new THREE.Vector3();
  const right = new THREE.Vector3();
  let last: number | null = null;

  return {
    mesh,
    material,
    /** Moves every bird on along its path and puts its corners where it is now. */
    update(time: number): void {
      const dt = last === null ? 0 : clamp(time - last, 0, 0.1);
      const settle = last === null ? 1 : 1 - Math.exp(-dt / 0.18);
      last = time;
      let corner = 0;
      for (const bird of birds) {
        const { kind } = bird;
        const count = kind.body.length + 2 * kind.wing.length;
        if (!bird.clear) {
          positions.fill(0, corner * 3, (corner + count) * 3);
          corner += count;
          continue;
        }
        bird.at = (bird.at + (bird.speed * dt) / bird.length) % 1;
        // Where it is, and a little behind and ahead: the way it flies and how its path bends there.
        const reach = 1.5 / bird.length;
        bird.path.getPointAt((bird.at - reach + 1) % 1, before);
        bird.path.getPointAt(bird.at, here);
        bird.path.getPointAt((bird.at + reach) % 1, after);
        forward.subVectors(after, before).normalize();
        bend
          .copy(before)
          .add(after)
          .addScaledVector(here, -2)
          .multiplyScalar((bird.speed * bird.speed) / (1.5 * 1.5));
        // Its wings must carry it against gravity and into the turn: its back faces the way that pull is,
        // across the way it flies. It rolls there quickly, not at once.
        lift.set(bend.x, bend.y + 9.8, bend.z);
        lift.addScaledVector(forward, -lift.dot(forward)).normalize();
        bird.back.lerp(lift, settle).addScaledVector(forward, -bird.back.dot(forward)).normalize();
        right.crossVectors(forward, bird.back);

        // The wings: beating in bursts, more when it climbs and not when it sinks; held still between.
        const { rate, swing, glide } = kind.beat;
        const beating = kind === SWIFT ? smooth(-0.3, 0.3, Math.sin(time * 1.6 + bird.own) + 2.5 * forward.y) : smooth(0.8, 0.97, Math.sin(time * 0.31 + bird.own));
        const raised = beating * swing * Math.sin(time * rate * Math.PI * 2 + bird.own) + (1 - beating) * glide;

        const put = (x: number, y: number, z: number) => {
          positions[corner * 3] = here.x + right.x * x + bird.back.x * y + forward.x * z;
          positions[corner * 3 + 1] = here.y + right.y * x + bird.back.y * y + forward.y * z;
          positions[corner * 3 + 2] = here.z + right.z * x + bird.back.z * y + forward.z * z;
          corner++;
        };
        for (const [x, y, z] of kind.body) put(x, y, z);
        for (const side of [1, -1]) {
          for (const [x, z] of kind.wing) {
            // The wing turns about its hinge, and its outer part swings farther than its inner.
            const out = x - kind.hinge[0];
            const angle = raised * (0.75 + (0.5 * out) / (kind.halfSpan - kind.hinge[0]));
            put(side * (kind.hinge[0] + out * Math.cos(angle)), kind.hinge[1] + out * Math.sin(angle), z);
          }
        }
      }
      position.needsUpdate = true;
    },
    /** Leaves out any bird whose path would take it into the rock. */
    shade(collision: CollisionField): void {
      const at = new THREE.Vector3();
      for (const bird of birds) {
        bird.clear = true;
        for (let i = 0; i < 120 && bird.clear; i++) {
          bird.path.getPointAt(i / 120, at);
          const [x, z] = toWorld(at.x, at.z);
          if (collision.distance(x, at.y, z) < 0.8) bird.clear = false;
        }
      }
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}

// --- Pigeons ---------------------------------------------------------------------------------------

/** The two flocks the pigeons start in: the middle of each, how far about it they stand, and how many. On the way from the start to the booth, and from the booth to the stairs. */
const FLOCKS: readonly { x: number; z: number; spread: number; count: number }[] = [
  { x: 7.5, z: 125, spread: 2.6, count: 10 },
  { x: 3.5, z: 99.5, spread: 2.2, count: 8 },
];
/** The pigeons are drawn this much smaller than life, as the people are smaller than life. */
const PIGEON_SCALE = 0.8;
/** Past this distance from the gate the pigeons are too small to see: they are not drawn, and wait where they are. */
const PIGEONS_SEEN = 320;
/**
 * How near the walker may come before a pigeon takes off, metres: this near while the walker stands still,
 * this much farther for every metre a second they move, and this much farther while they jump.
 */
const FEAR = { still: 1.8, perSpeed: 0.55, jumping: 1.2 } as const;
/** How near a visitor walking past may come before a pigeon takes off, metres: as near as the walker at a stroll. */
const PASSER_FEAR = FEAR.still + FEAR.perSpeed * 1;
/** A pigeon this near one that takes off follows it up, a moment after, metres. */
const FOLLOW = 3.2;
/** How near the walker's cat may come before a pigeon takes off, metres: farther than a person, for it hunts them. */
const CAT_FEAR = 3.2;
/**
 * The child who chases them (gateChaser.ts): how near they may come before a pigeon takes off, metres, standing still
 * and for every metre a second they run (nearer than the walker: a small child is less of a fright, and gets close
 * before the flock goes up); and how far from them pigeons coming down keep where they can.
 */
const CHILD_FEAR = { still: 1.2, perSpeed: 0.4 } as const;
const CHILD_ROOM = 5;
/**
 * Paper planes: a pigeon takes off from one that swoops within `low` metres above it and `near` metres of it across
 * the ground, and from one that comes down within `landed` metres of it in the first `settling` seconds after landing.
 */
const PLANE_FEAR = { low: 2.2, near: 1.8, landed: 2.0, settling: 0.5 } as const;
/** In the air: speed (m/s); how high over the plaza they fly round (m), from the first to the second; how long they stay up (s). */
const FLIGHT = { speed: 7.5, low: 6.5, high: 9, shortest: 6, longest: 11 } as const;
/** On the ground: walking speed (m/s), and how far from one another they keep (m). */
const GROUND = { walk: 0.38, apart: 0.3 } as const;
/** Where a pigeon's wings join its body, in its own frame (x across, y up, z forward; metres at full size). */
const SHOULDER = [0.05, 0.135, 0.025] as const;
/** Where its head sits on its neck: standing, and stretched forward in flight. */
const HEAD_AT = [0, 0.2, 0.085] as const;
const HEAD_FLYING = [0, 0.168, 0.112] as const;
/** The pigeons' colours, in sRGB as written: blue-grey with dark bars, the most of them; darker, paler, white, red-brown and near black. */
const PIGEON_TONES = [0x8f96a6, 0x8f96a6, 0x8f96a6, 0x7c8392, 0xa9afba, 0xe9e7e2, 0x8c6c5c, 0x4b4e58] as const;

/**
 * What the booth, the pavilions, the inscribed stone, the censer, the seller's cart and the signpost are to a pigeon in
 * the air: their roofs' outlines (and a square round the stone, which stands turned, round the censer's bronze, the
 * cart and the signpost's boards) with room to spare, and how high to stay over them (world metres).
 */
const OBSTACLES = [
  ...[BOOTH_ROOF, ...PAVILION_ROOFS].map((roof) => ({ x: roof.x, z: roof.z, halfX: roof.halfX + 0.6, halfZ: roof.halfZ + 0.6, top: roof.eave + roof.rise + 0.9 })),
  { x: STONE.x, z: STONE.z, halfX: Math.hypot(STONE.halfWidth, STONE.halfDepth) + 0.6, halfZ: Math.hypot(STONE.halfWidth, STONE.halfDepth) + 0.6, top: PLAZA.y + STONE.height + 0.9 },
  { x: CENSER.x, z: CENSER.z, halfX: CENSER.reach + 0.6, halfZ: CENSER.reach + 0.6, top: PLAZA.y + CENSER.top + 0.9 },
  // The seller's cart, as the square round it: it is turned from the plaza's lines.
  (() => {
    const middle = (CART.handles - CART.back) / 2;
    const half = (CART.handles + CART.back) / 2;
    const reach = (k: number) => half * Math.abs(CART_ALONG[k]) + CART.half * Math.abs(CART_FRONT[k]) + 0.6;
    return { x: CART.x + CART_ALONG[0] * middle, z: CART.z + CART_ALONG[1] * middle, halfX: reach(0), halfZ: reach(1), top: PLAZA.y + CART.top + 0.9 };
  })(),
  // The signpost, as the square its boards reach to, whichever way they point.
  { x: SIGNPOST.x, z: SIGNPOST.z, halfX: SIGNPOST.half + SIGNPOST.length + 0.6, halfZ: SIGNPOST.half + SIGNPOST.length + 0.6, top: PLAZA.y + SIGNPOST.top + 0.9 },
];
const inObstacle = (x: number, y: number, z: number) => OBSTACLES.some((o) => Math.abs(x - o.x) < o.halfX && Math.abs(z - o.z) < o.halfZ && y < o.top);
const nearObstacle = (x: number, z: number, margin: number) => OBSTACLES.some((o) => Math.abs(x - o.x) < o.halfX + margin && Math.abs(z - o.z) < o.halfZ + margin);
/** Whether a pigeon may stand at (x, z): on the plaza's own level, where nothing and nobody stands. */
const onPlaza = (x: number, z: number) => {
  const floor = floorAt(x, z);
  return floor !== null && Math.abs(floor - PLAZA.y) < 1e-6;
};

/** A geometry with every corner coloured by `paint`, from where the corner is. */
export function painted(geometry: THREE.BufferGeometry, paint: (x: number, y: number, z: number) => readonly [number, number, number]): THREE.BufferGeometry {
  const position = geometry.getAttribute("position");
  const colours = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) colours.set(paint(position.getX(i), position.getY(i), position.getZ(i)), i * 3);
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  return geometry;
}

/** Geometries joined into one: each must have an index, positions, normals and colours. The parts are freed. */
export function joined(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colours: number[] = [];
  const index: number[] = [];
  for (const part of parts) {
    const offset = positions.length / 3;
    positions.push(...(part.getAttribute("position").array as Float32Array));
    normals.push(...(part.getAttribute("normal").array as Float32Array));
    colours.push(...(part.getAttribute("color").array as Float32Array));
    for (const i of part.getIndex()!.array) index.push(i + offset);
    part.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.setIndex(index);
  return geometry;
}

/**
 * A pigeon's body in its own frame, feet at the origin, metres at full size: a plump egg leaning back, its
 * breast and neck rising to where the head sits, and a fan of a tail. Its colours multiply each pigeon's own:
 * two dark bars across the folded wings, which are part of it (the wings drawn apart from it are only seen
 * while they open), a green and purple sheen on the neck, and a dark end to the tail.
 */
function pigeonBody(): THREE.BufferGeometry {
  const body = painted(new THREE.SphereGeometry(1, 18, 12).scale(0.06, 0.058, 0.115).rotateX(-0.28).translate(0, 0.098, -0.01), (x, y, z) => {
    const side = Math.abs(x) > 0.022 && y > 0.1;
    if (side && ((z > -0.058 && z < -0.042) || (z > -0.09 && z < -0.074))) return [0.3, 0.3, 0.32];
    if (z < -0.105 && y > 0.085) return [0.62, 0.62, 0.66];
    return y < 0.06 ? [1.05, 1.05, 1.05] : [1, 1, 1];
  });
  const neck = painted(new THREE.SphereGeometry(1, 14, 10).scale(0.043, 0.062, 0.05).translate(0, 0.152, 0.058), (x, y, z) => {
    // The sheen is on the sides of the neck: green below, purple above.
    if (Math.abs(x) > 0.016 && y > 0.135 && y < 0.2 && z > 0.03) return y > 0.172 ? [0.97, 0.9, 1.04] : [0.88, 1.04, 0.94];
    return [0.94, 0.95, 0.98];
  });
  // The tail, a little down from level and darker toward its end, both faces.
  const tail = new THREE.BufferGeometry();
  tail.setAttribute("position", new THREE.Float32BufferAttribute([-0.022, 0.092, -0.095, 0.022, 0.092, -0.095, 0.04, 0.074, -0.19, -0.04, 0.074, -0.19], 3));
  tail.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  tail.setAttribute("color", new THREE.Float32BufferAttribute([0.85, 0.85, 0.88, 0.85, 0.85, 0.88, 0.3, 0.3, 0.33, 0.3, 0.3, 0.33], 3));
  tail.setIndex([0, 2, 1, 0, 3, 2]);
  return joined([body, neck, tail]);
}

/** A pigeon's head about its own middle, looking along +z: a ball a little darker than its body, two black eyes, and a dark beak. */
function pigeonHead(): THREE.BufferGeometry {
  const head = painted(new THREE.SphereGeometry(0.032, 16, 12), () => [0.88, 0.9, 0.95]);
  const eyes = [-1, 1].map((side) => painted(new THREE.SphereGeometry(0.0062, 8, 6).translate(side * 0.0206, 0.0074, 0.0183), () => [0.02, 0.02, 0.02]));
  const beak = painted(new THREE.ConeGeometry(0.0075, 0.026, 8).rotateX(Math.PI / 2).translate(0, -0.003, 0.041), () => [0.5, 0.42, 0.42]);
  return joined([head, ...eyes, beak]);
}

/** A pigeon's right wing, flat, from where it joins the body (the origin) out along +x, its leading edge toward +z: pale, with dark flight feathers at its tip. */
function pigeonWing(): THREE.BufferGeometry {
  const corners: readonly (readonly [number, number, number])[] = [
    [0, 0.035, 1],
    [0, -0.075, 1],
    [0.14, 0.03, 1],
    [0.13, -0.09, 0.92],
    [0.27, -0.025, 0.55],
    [0.31, -0.1, 0.42],
    [0.22, -0.13, 0.5],
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(corners.flatMap(([x, z]) => [x, 0, z]), 3));
  // Never read for the light (see faceNormal), but three.js draws a mesh without normals another way.
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(corners.flatMap(() => [0, 1, 0]), 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(corners.flatMap(([, , shade]) => [shade, shade, shade]), 3));
  geometry.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 6, 4, 4, 6, 5]);
  return geometry;
}

/**
 * The soft dark patch under a pigeon, darker the nearer the pigeon is to the ground: the sun's shadows are far too
 * coarse for a bird (as for the people, see gateScene.ts). The ground under it is multiplied by its colour.
 */
export function createPatchMaterial(shadeTint: THREE.Node<"color">): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ depthWrite: false, transparent: true });
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.ZeroFactor;
  material.blendDst = THREE.SrcColorFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  material.opacityNode = float(1);
  // 0 at the patch's middle to 1 at its edge.
  const out = length(uv().sub(0.5)).mul(2);
  const dark = attribute<"float">("dark", "float").mul(float(1).sub(smoothstep(0.3, 1, out)));
  material.colorNode = mix(vec3(1, 1, 1), shadeTint, dark);
  return material;
}

type PigeonPhase = "ground" | "takeoff" | "flight" | "landing";
type GroundAct = "walk" | "peck" | "look";

/** A pigeon as others see it: where its feet are in the gate's frame, whether it is on the ground or in the air, and whether something has startled it into taking off (the time it goes), or null. */
export interface PigeonView {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly phase: PigeonPhase;
  readonly startled: number | null;
}

/** A round some pigeons fly together over the plaza: its middle, radius, height (world metres) and way round, when they go down, and where they land. */
interface FlightRound {
  cx: number;
  cz: number;
  radius: number;
  height: number;
  turn: number;
  formed: number;
  down: number;
  landing: { x: number; z: number } | null;
}

interface Pigeon {
  phase: PigeonPhase;
  act: GroundAct;
  /** When the present act ends, or the takeoff becomes flight (the sim's clock). */
  until: number;
  /** When it takes off, once something has startled it, and from where it was startled. */
  startled: number | null;
  from: [number, number];
  /** Its feet, in the gate's frame, its velocity, and which way it faces (radians: 0 along +z). */
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  /** Which way it leaves when it takes off (a unit vector along x and z). */
  away: [number, number];
  /** The way its back faces in the air, which turns more slowly than its path bends. */
  back: THREE.Vector3;
  round: FlightRound | null;
  /** Its place in the round: how far ahead or behind the others (radians), and how much higher or lower (metres). */
  slot: number;
  rise: number;
  spot: { x: number; z: number } | null;
  /** How far its wings are folded (0 spread, 1 folded), how far it leans forward to peck, and how far its head is turned (radians). */
  fold: number;
  pitch: number;
  look: number;
  /** A number of its own, 0 to 2π, so that no two move alike. */
  own: number;
}

/** The pigeons: their meshes, and what moves them. `offRound` tells where they may come down out of the visitors' way. */
function createPigeons(random: () => number, shadeTint: THREE.Node<"color">, offRound: (x: number, z: number) => boolean) {
  // Decisions made while the page runs take their own random numbers, so that they cannot change what is made from `random` after them.
  let seed = Math.floor(random() * 2 ** 31) || 1;
  const chance = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };

  const pigeons: Pigeon[] = [];
  for (const flock of FLOCKS) {
    for (let k = 0, tries = 0; k < flock.count && tries < 400; tries++) {
      const angle = random() * Math.PI * 2;
      const off = flock.spread * Math.sqrt(random());
      const x = flock.x + off * Math.cos(angle);
      const z = flock.z + off * Math.sin(angle);
      if (!onPlaza(x, z) || pigeons.some((p) => Math.hypot(p.x - x, p.z - z) < GROUND.apart * 1.5)) continue;
      pigeons.push({
        phase: "ground",
        act: "look",
        until: random() * 2,
        startled: null,
        from: [x, z],
        x,
        y: PLAZA.y,
        z,
        vx: 0,
        vy: 0,
        vz: 0,
        heading: random() * Math.PI * 2,
        away: [0, 1],
        back: new THREE.Vector3(0, 1, 0),
        round: null,
        slot: 0,
        rise: 0,
        spot: null,
        fold: 1,
        pitch: 0,
        look: 0,
        own: random() * Math.PI * 2,
      });
      k++;
    }
  }
  const count = pigeons.length;

  const bodyGeometry = pigeonBody();
  const headGeometry = pigeonHead();
  const wingGeometry = pigeonWing();
  const patchGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const dark = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  dark.setUsage(THREE.DynamicDrawUsage);
  patchGeometry.setAttribute("dark", dark);
  const featherMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0, vertexColors: true });
  const wingMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, vertexColors: true, side: THREE.DoubleSide });
  // A wing turns every way as it beats and folds: its light comes from the face it shows (see faceNormal).
  wingMaterial.normalNode = faceNormal();
  const patchMaterial = createPatchMaterial(shadeTint);
  const bodies = new THREE.InstancedMesh(bodyGeometry, featherMaterial, count);
  const heads = new THREE.InstancedMesh(headGeometry, featherMaterial, count);
  const wings = new THREE.InstancedMesh(wingGeometry, wingMaterial, count * 2);
  const patches = new THREE.InstancedMesh(patchGeometry, patchMaterial, count);
  bodies.name = "gate-pigeons";
  heads.name = "gate-pigeon-heads";
  wings.name = "gate-pigeon-wings";
  patches.name = "gate-pigeon-shadows";
  patches.renderOrder = 1;
  const colour = new THREE.Color();
  pigeons.forEach((pigeon, i) => {
    colour.setHex(PIGEON_TONES[Math.floor(random() * PIGEON_TONES.length)]);
    bodies.setColorAt(i, colour);
    heads.setColorAt(i, colour);
    wings.setColorAt(i * 2, colour);
    wings.setColorAt(i * 2 + 1, colour);
    pigeon.until = random() * 2;
  });
  const meshes = [bodies, heads, wings, patches];
  for (const mesh of meshes) {
    // They move every frame and fly well away from where they start: all are drawn, or none (see update).
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = mesh !== patches;
  }

  // The way a wing folds, as a turn from how it is spread: its span toward the tail, its leading edge up along the back. It
  // shrinks into the body as it folds, whose shape and colours show the folded wings.
  const folded = new THREE.Quaternion();
  {
    const span = new THREE.Vector3(0.12, 0.1, -0.99).normalize();
    const lead = new THREE.Vector3(-0.38, 0.92, 0);
    lead.addScaledVector(span, -lead.dot(span)).normalize();
    const flat = new THREE.Vector3().crossVectors(lead, span);
    folded.setFromRotationMatrix(new THREE.Matrix4().makeBasis(span, flat, lead));
  }

  const rounds: FlightRound[] = [];
  /** A round for a pigeon that has just taken off: the one its fellows took up a moment ago, or a new one. */
  const roundFor = (pigeon: Pigeon, now: number): FlightRound => {
    const recent = rounds.find((round) => now - round.formed < 2 && round.landing === null);
    if (recent) return recent;
    const radius = 7 + chance() * 4;
    // Over the plaza, clear of the trees past its balustrade.
    const reachX = PLAZA.halfWidth - 7 - radius;
    const round: FlightRound = {
      cx: clamp(pigeon.x + (chance() * 2 - 1) * 6, -reachX, reachX),
      cz: clamp(pigeon.z + (chance() * 2 - 1) * 6, PLAZA.north + 6 + radius, PLAZA.south - 6 - radius),
      radius,
      height: PLAZA.y + FLIGHT.low + chance() * (FLIGHT.high - FLIGHT.low),
      turn: chance() < 0.5 ? -1 : 1,
      formed: now,
      down: now + FLIGHT.shortest + chance() * (FLIGHT.longest - FLIGHT.shortest),
      landing: null,
    };
    rounds.push(round);
    return round;
  };

  /** The walker's cat's feet this frame, or null while it is not out; and the child who chases them, or null. */
  let cat: { x: number; y: number; z: number } | null = null;
  let child: { x: number; z: number; speed: number } | null = null;

  /** What else puts a pigeon on the ground up: the walker's cat or the child who chases them coming near, or a paper plane swooping low over it or landing beside it. */
  const frightFrom = (pigeon: Pigeon, around: LifeNeighbours): { x: number; z: number } | null => {
    if (around.cat && Math.abs(around.cat.y - pigeon.y) < 1.5 && Math.hypot(around.cat.x - pigeon.x, around.cat.z - pigeon.z) < CAT_FEAR) return around.cat;
    if (around.child && Math.hypot(around.child.x - pigeon.x, around.child.z - pigeon.z) < CHILD_FEAR.still + CHILD_FEAR.perSpeed * Math.min(around.child.speed, 6)) return around.child;
    for (const plane of around.planes) {
      const across = Math.hypot(plane.x - pigeon.x, plane.z - pigeon.z);
      const above = plane.y - pigeon.y;
      if (plane.resting ? plane.still < PLANE_FEAR.settling && across < PLANE_FEAR.landed && Math.abs(above) < 1.5 : above < PLANE_FEAR.low && above > -0.5 && across < PLANE_FEAR.near) {
        return plane;
      }
    }
    return null;
  };

  /** Somewhere for a round's pigeons to come down: open plaza, well clear of the booth, the pavilions, the walker and the walker's cat. */
  const landingFor = (round: FlightRound, walker: { x: number; z: number } | null): { x: number; z: number } => {
    let best = { x: round.cx, z: round.cz };
    let bestScore = -Infinity;
    for (let k = 0; k < 40; k++) {
      const x = (chance() * 2 - 1) * (PLAZA.halfWidth - 4);
      const z = PLAZA.north + 4 + chance() * (PLAZA.south - PLAZA.north - 8);
      if (!onPlaza(x, z) || nearObstacle(x, z, 6)) continue;
      const fromWalker = Math.min(walker ? Math.hypot(x - walker.x, z - walker.z) : 20, cat ? Math.hypot(x - cat.x, z - cat.z) : 20);
      // As far from the walker as can be, up to a point, not too far from where they fly round, and off the
      // visitors' way, where they would only be put up again. Not right by the child who chased them up, but not
      // kept as far from them as from the walker either: pigeons soon come back to where a child plays.
      const byChild = child !== null && Math.hypot(x - child.x, z - child.z) < CHILD_ROOM;
      const score = Math.min(fromWalker, 14) - 0.15 * Math.hypot(x - round.cx, z - round.cz) - (offRound(x, z) ? 0 : 8) - (byChild ? 6 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
    return best;
  };

  /** Where one pigeon comes down near its round's landing place: open plaza, and not where another means to. */
  const spotFor = (pigeon: Pigeon, centre: { x: number; z: number }): { x: number; z: number } => {
    for (let k = 0; k < 30; k++) {
      const angle = chance() * Math.PI * 2;
      const off = 2.4 * Math.sqrt(chance());
      const x = centre.x + off * Math.cos(angle);
      const z = centre.z + off * Math.sin(angle);
      if (onPlaza(x, z) && !pigeons.some((other) => other !== pigeon && other.spot && Math.hypot(other.spot.x - x, other.spot.z - z) < GROUND.apart * 1.5)) return { x, z };
    }
    return centre;
  };

  /** Into the air: away from what startled it, clear of the booth and the pavilions; and the pigeons beside it follow. */
  const takeOff = (pigeon: Pigeon, now: number) => {
    let awayX = pigeon.x - pigeon.from[0];
    let awayZ = pigeon.z - pigeon.from[1];
    if (Math.hypot(awayX, awayZ) < 1e-3) [awayX, awayZ] = [Math.sin(pigeon.heading), Math.cos(pigeon.heading)];
    const base = Math.atan2(awayX, awayZ) + (chance() * 2 - 1) * 0.5;
    let angle = base;
    for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.5, -2.5, Math.PI]) {
      const a = base + turn;
      let clear = true;
      for (let t = 0.2; t <= 1.6 && clear; t += 0.2) {
        const x = pigeon.x + Math.sin(a) * 4.2 * t;
        const z = pigeon.z + Math.cos(a) * 4.2 * t;
        clear = !inObstacle(x, PLAZA.y + 0.1 + 2.6 * t, z) && Math.abs(x) < PLAZA.halfWidth + 4 && z > PLAZA.north - 4 && z < PLAZA.south + 4;
      }
      if (clear) {
        angle = a;
        break;
      }
    }
    pigeon.phase = "takeoff";
    pigeon.until = now + 0.75;
    pigeon.startled = null;
    pigeon.away = [Math.sin(angle), Math.cos(angle)];
    pigeon.heading = angle;
    pigeon.back.set(0, 1, 0);
    pigeon.round = roundFor(pigeon, now);
    pigeon.slot = (chance() * 2 - 1) * 0.45;
    pigeon.rise = (chance() * 2 - 1) * 0.9;
    for (const other of pigeons) {
      if (other.phase === "ground" && other.startled === null && Math.hypot(other.x - pigeon.x, other.z - pigeon.z) < FOLLOW) {
        other.startled = now + 0.1 + chance() * 0.35;
        other.from = [pigeon.x, pigeon.z];
      }
    }
  };

  /** A step on the ground: walking about, pecking, looking round. */
  const onGround = (pigeon: Pigeon, now: number, dt: number) => {
    if (now >= pigeon.until) {
      const pick = chance();
      pigeon.act = pick < 0.45 ? "walk" : pick < 0.8 ? "peck" : "look";
      pigeon.until = now + (pigeon.act === "walk" ? 0.6 + chance() * 2.2 : pigeon.act === "peck" ? 0.8 + chance() * 2 : 0.6 + chance() * 1.6);
      if (pigeon.act === "walk") pigeon.heading += (chance() * 2 - 1) * 1.2;
    }
    if (pigeon.act === "walk") {
      // A step at a time, as a pigeon walks: quick, then a moment's pause.
      const stride = 0.55 + 0.45 * Math.sin((now * 2.6 + pigeon.own) * Math.PI * 2);
      const x = pigeon.x + Math.sin(pigeon.heading) * GROUND.walk * stride * dt;
      const z = pigeon.z + Math.cos(pigeon.heading) * GROUND.walk * stride * dt;
      const crowded = pigeons.some((other) => other !== pigeon && other.phase === "ground" && Math.hypot(other.x - x, other.z - z) < GROUND.apart && Math.hypot(other.x - pigeon.x, other.z - pigeon.z) >= Math.hypot(other.x - x, other.z - z));
      if (!onPlaza(x, z) || crowded) {
        pigeon.heading += (chance() < 0.5 ? -1 : 1) * (0.8 + chance());
        pigeon.act = "look";
        pigeon.until = now + 0.4 + chance() * 0.8;
      } else {
        pigeon.x = x;
        pigeon.z = z;
        pigeon.heading += Math.sin(now * 0.7 + pigeon.own * 3) * 0.6 * dt;
      }
    }
  };

  /** A step in the air: taking off, flying round with the others, or coming down. */
  const inAir = (pigeon: Pigeon, now: number, dt: number, walker: { x: number; z: number } | null, fear: number) => {
    let wantX = 0;
    let wantY = 0;
    let wantZ = 0;
    let most = 10;
    if (pigeon.phase === "takeoff") {
      wantX = pigeon.away[0] * 4.5;
      wantZ = pigeon.away[1] * 4.5;
      wantY = 3;
      most = 16;
      if (now >= pigeon.until) pigeon.phase = "flight";
    } else if (pigeon.phase === "flight") {
      const round = pigeon.round!;
      if (now >= round.down) {
        round.landing ??= landingFor(round, walker);
        pigeon.spot = spotFor(pigeon, round.landing);
        pigeon.phase = "landing";
      }
      const angle = Math.atan2(pigeon.z - round.cz, pigeon.x - round.cx) + round.turn * 0.55 + pigeon.slot;
      const dx = round.cx + round.radius * Math.cos(angle) - pigeon.x;
      const dz = round.cz + round.radius * Math.sin(angle) - pigeon.z;
      const d = Math.hypot(dx, dz) || 1;
      wantX = (dx / d) * FLIGHT.speed;
      wantZ = (dz / d) * FLIGHT.speed;
      wantY = clamp((round.height + pigeon.rise - pigeon.y) * 1.2, -2, 2.5);
    }
    if (pigeon.phase === "landing") {
      const spot = pigeon.spot!;
      const dx = spot.x - pigeon.x;
      const dz = spot.z - pigeon.z;
      const d = Math.hypot(dx, dz);
      // Slower the nearer it comes, down a slope of about one in two, to stop on its spot.
      const speed = clamp(d * 0.9, 0.4, FLIGHT.speed);
      const glide = PLAZA.y + Math.min(FLIGHT.high, d * 0.55);
      wantX = d > 1e-3 ? (dx / d) * speed : 0;
      wantZ = d > 1e-3 ? (dz / d) * speed : 0;
      wantY = clamp((glide - pigeon.y) * 2.2, -3, 1.5);
      most = 9;
      if (
        (walker && Math.hypot(walker.x - spot.x, walker.z - spot.z) < fear + 1.5) ||
        (cat && Math.hypot(cat.x - spot.x, cat.z - spot.z) < CAT_FEAR + 1) ||
        (child && Math.hypot(child.x - spot.x, child.z - spot.z) < CHILD_FEAR.still + CHILD_FEAR.perSpeed * child.speed + 1.5)
      ) {
        // The walker, the cat or the child has come to where it meant to land: round again.
        pigeon.phase = "flight";
        pigeon.spot = null;
        pigeon.round = roundFor(pigeon, now);
      } else if (d < 0.2 && pigeon.y - PLAZA.y < 0.1) {
        pigeon.phase = "ground";
        pigeon.act = "look";
        pigeon.until = now + 0.8 + chance() * 0.8;
        pigeon.y = PLAZA.y;
        pigeon.vx = pigeon.vy = pigeon.vz = 0;
        pigeon.round = null;
        pigeon.spot = null;
        return;
      }
    }
    // Toward the velocity it wants, as quickly as its wings allow.
    let ax = (wantX - pigeon.vx) * 3;
    let ay = (wantY - pigeon.vy) * 3;
    let az = (wantZ - pigeon.vz) * 3;
    const pull = Math.hypot(ax, ay, az);
    if (pull > most) {
      ax *= most / pull;
      ay *= most / pull;
      az *= most / pull;
    }
    pigeon.vx += ax * dt;
    pigeon.vy += ay * dt;
    pigeon.vz += az * dt;
    pigeon.x += pigeon.vx * dt;
    pigeon.y = Math.max(PLAZA.y, pigeon.y + pigeon.vy * dt);
    pigeon.z += pigeon.vz * dt;
    if (Math.hypot(pigeon.vx, pigeon.vz) > 0.3) pigeon.heading = Math.atan2(pigeon.vx, pigeon.vz);
    // Its back faces away from the pull its wings give (against gravity and into its turn), across the way it flies.
    forward.set(pigeon.vx, pigeon.vy, pigeon.vz);
    if (forward.lengthSq() < 0.25) forward.set(Math.sin(pigeon.heading), 0, Math.cos(pigeon.heading));
    forward.normalize();
    lift.set(ax, ay + 9.8, az);
    lift.addScaledVector(forward, -lift.dot(forward)).normalize();
    pigeon.back.lerp(lift, 1 - Math.exp(-dt / 0.15));
    pigeon.back.addScaledVector(forward, -pigeon.back.dot(forward)).normalize();
  };

  const forward = new THREE.Vector3();
  const lift = new THREE.Vector3();
  const right = new THREE.Vector3();
  const base = new THREE.Matrix4();
  const part = new THREE.Matrix4();
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const spread = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const mirror = new THREE.Matrix4().makeScale(-1, 1, 1);
  const zAxis = new THREE.Vector3(0, 0, 1);
  let last: number | null = null;
  let walkerLast: { x: number; y: number; z: number; time: number } | null = null;
  let walkerSpeed = 0;
  let walkerRising = 0;

  return {
    meshes,
    materials: [featherMaterial, wingMaterial, patchMaterial],
    flock: pigeons as readonly PigeonView[],
    /**
     * Moves every pigeon on, and draws them where they are. `walker` is the walker's feet in the gate's frame, or null;
     * `passers` the visitors walking past on the plaza, in the gate's frame.
     */
    update(time: number, walker: { x: number; y: number; z: number } | null, passers: readonly { x: number; z: number }[], around: LifeNeighbours | null): void {
      cat = around?.cat ?? null;
      child = around?.child ?? null;
      const dt = last === null ? 0 : clamp(time - last, 0, 0.1);
      last = time;
      // How fast the walker moves along the ground and up, smoothed over a few frames.
      if (walker && walkerLast && time > walkerLast.time) {
        const step = time - walkerLast.time;
        const settle = 1 - Math.exp(-step / 0.15);
        walkerSpeed += (Math.hypot(walker.x - walkerLast.x, walker.z - walkerLast.z) / step - walkerSpeed) * settle;
        walkerRising += (Math.abs(walker.y - walkerLast.y) / step - walkerRising) * settle;
      }
      walkerLast = walker ? { ...walker, time } : null;
      const fear = FEAR.still + FEAR.perSpeed * Math.min(walkerSpeed, 12) + (walkerRising > 0.8 ? FEAR.jumping : 0);
      for (let i = rounds.length - 1; i >= 0; i--) if (!pigeons.some((p) => p.round === rounds[i])) rounds.splice(i, 1);

      pigeons.forEach((pigeon, i) => {
        if (pigeon.phase === "ground") {
          if (pigeon.startled === null && walker && Math.abs(walker.y - pigeon.y) < 3 && Math.hypot(walker.x - pigeon.x, walker.z - pigeon.z) < fear) {
            pigeon.startled = time + chance() * 0.12;
            pigeon.from = [walker.x, walker.z];
          }
          if (pigeon.startled === null) {
            const passer = passers.find((one) => Math.hypot(one.x - pigeon.x, one.z - pigeon.z) < PASSER_FEAR);
            if (passer) {
              pigeon.startled = time + chance() * 0.12;
              pigeon.from = [passer.x, passer.z];
            }
          }
          if (pigeon.startled === null && around) {
            const from = frightFrom(pigeon, around);
            if (from) {
              pigeon.startled = time + chance() * 0.1;
              pigeon.from = [from.x, from.z];
            }
          }
          if (pigeon.startled !== null && time >= pigeon.startled) takeOff(pigeon, time);
          else onGround(pigeon, time, dt);
        }
        if (pigeon.phase !== "ground") inAir(pigeon, time, dt, walker, fear);

        const grounded = pigeon.phase === "ground";
        const settle = 1 - Math.exp(-dt / 0.12);
        pigeon.fold += ((grounded ? 1 : 0) - pigeon.fold) * (1 - Math.exp(-dt / (grounded ? 0.18 : 0.06)));
        pigeon.pitch += ((grounded && pigeon.act === "peck" ? 0.42 : 0) - pigeon.pitch) * settle;
        const glance = pigeon.act === "look" ? 0.75 * Math.sin(time * 1.9 + pigeon.own) : 0.2 * Math.sin(time * 0.8 + pigeon.own);
        pigeon.look += ((grounded ? glance : 0) - pigeon.look) * settle;

        // The body: standing, leaning to peck and rocking from foot to foot as it walks; or flying, rolled into its turns.
        if (grounded) {
          const rock = pigeon.act === "walk" ? 0.07 * Math.sin((time * 2.6 + pigeon.own) * Math.PI * 2) : 0;
          euler.set(pigeon.pitch, pigeon.heading, rock);
          turn.setFromEuler(euler);
          base.compose(position.set(pigeon.x, pigeon.y, pigeon.z), turn, scale.setScalar(PIGEON_SCALE));
        } else {
          forward.set(pigeon.vx, pigeon.vy, pigeon.vz);
          if (forward.lengthSq() < 0.25) forward.set(Math.sin(pigeon.heading), 0, Math.cos(pigeon.heading));
          forward.normalize();
          right.crossVectors(pigeon.back, forward).normalize();
          base.makeBasis(right.multiplyScalar(PIGEON_SCALE), lift.crossVectors(forward, right).normalize().multiplyScalar(PIGEON_SCALE), forward.multiplyScalar(PIGEON_SCALE));
          base.setPosition(pigeon.x, pigeon.y, pigeon.z);
        }
        bodies.setMatrixAt(i, base);

        // The head: bobbing forward with each step, down to the paving to peck, turned to look about; stretched forward in flight.
        const bob = pigeon.act === "walk" && grounded ? (((time * 2.6 + pigeon.own) % 1) < 0.3 ? ((time * 2.6 + pigeon.own) % 1) / 0.3 : 1 - (((time * 2.6 + pigeon.own) % 1) - 0.3) / 0.7) * 0.026 - 0.013 : 0;
        const peck = grounded && pigeon.act === "peck" ? Math.max(0, Math.sin(time * 15 + pigeon.own)) ** 2 : 0;
        const air = 1 - pigeon.fold;
        euler.set(0.5 * peck, pigeon.look, 0);
        turn.setFromEuler(euler);
        position.set(
          0,
          HEAD_AT[1] + (HEAD_FLYING[1] - HEAD_AT[1]) * air - 0.085 * peck,
          HEAD_AT[2] + (HEAD_FLYING[2] - HEAD_AT[2]) * air + bob + 0.03 * peck,
        );
        part.compose(position, turn, scale.setScalar(1));
        heads.setMatrixAt(i, matrix.multiplyMatrices(base, part));

        // The wings: beating hard to take off, in bursts between glides in flight, held up in a V to land; folded on the back on the ground.
        let raised = 0;
        const beat = time * Math.PI * 2;
        if (pigeon.phase === "takeoff") raised = 0.25 + 1.15 * Math.sin(beat * 8.5 + pigeon.own);
        else if (pigeon.phase === "flight") {
          const flapping = Math.max(smooth(-0.2, 0.4, Math.sin(time * 0.9 + pigeon.own)), pigeon.vy > 0.6 ? 1 : 0);
          raised = 0.18 + flapping * 0.85 * Math.sin(beat * 6 + pigeon.own);
        } else if (pigeon.phase === "landing") {
          const near = pigeon.spot ? 1 - smooth(1.5, 4, Math.hypot(pigeon.spot.x - pigeon.x, pigeon.spot.z - pigeon.z)) : 0;
          raised = 0.15 + near * (0.5 + 0.35 * Math.sin(beat * 9 + pigeon.own)) + (1 - near) * 0.5 * Math.sin(beat * 5 + pigeon.own) * smooth(-0.3, 0.3, Math.sin(time * 1.3 + pigeon.own));
        }
        spread.setFromAxisAngle(zAxis, raised);
        turn.slerpQuaternions(spread, folded, pigeon.fold);
        const open = Math.max(1e-3, Math.min(1, (1 - pigeon.fold) * 1.6));
        scale.set(open, 1, open);
        part.compose(position.set(SHOULDER[0], SHOULDER[1], SHOULDER[2]), turn, scale);
        wings.setMatrixAt(i * 2, matrix.multiplyMatrices(base, part));
        // The left wing is the right one seen in a mirror across the body's middle (hence faceNormal and both sides drawn).
        part.premultiply(mirror);
        wings.setMatrixAt(i * 2 + 1, matrix.multiplyMatrices(base, part));

        // The patch under it, fainter and wider the higher it flies.
        const height = pigeon.y - PLAZA.y;
        dark.setX(i, 0.5 * (1 - smooth(0.2, 5.5, height)));
        const size = (0.3 + Math.min(height, 6) * 0.05) * PIGEON_SCALE;
        matrix.makeScale(size, 1, size).setPosition(pigeon.x, PLAZA.y + 0.012, pigeon.z);
        patches.setMatrixAt(i, matrix);
      });
      for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true;
      dark.needsUpdate = true;
    },
    dispose(): void {
      for (const mesh of meshes) mesh.dispose();
      bodyGeometry.dispose();
      headGeometry.dispose();
      wingGeometry.dispose();
      patchGeometry.dispose();
      featherMaterial.dispose();
      wingMaterial.dispose();
      patchMaterial.dispose();
    },
  };
}

export interface GateLifeOptions {
  /** The balustrades' posts, for the ribbons (see buildGate in gateMasonry.ts). */
  posts: readonly RailPost[];
  /** Toward the source of the scenery's direct light, in the world: a unit vector. */
  toLight: THREE.Vector3;
  /** The world's sun, for the light that comes through a ribbon. */
  sun: THREE.DirectionalLight;
  /** Random numbers from 0 up to 1, the same every time for the same seed. */
  random: () => number;
  /** The colour of shade on the ground, against sunlight (see gateScene.ts), for the patches under the pigeons. */
  shadeTint: THREE.Node<"color">;
  /** Whether (x, z) in the gate's frame lies clear of the way the visitors walk round the plaza (gateVisitors.ts): the pigeons come down there if they can. */
  offRound?: (x: number, z: number) => boolean;
}

/**
 * The walker's cat (its feet, or null while it is not out) and the paper planes thrown, in the gate's frame (see
 * GatePlane in gateMonkeys.ts); and the child who chases the pigeons (gateChaser.ts), with how fast they go (m/s).
 */
export interface LifeNeighbours {
  cat: { x: number; y: number; z: number } | null;
  planes: readonly { x: number; y: number; z: number; resting: boolean; still: number }[];
  child?: { x: number; z: number; speed: number } | null;
}

export interface GateLife {
  /** The ribbons, the birds and the pigeons, in the gate's frame. */
  readonly group: THREE.Group;
  /** The shader's clock the ribbons blow by (see blowAt and CLOCK_WRAP), kept up by update: for whatever else should move in the same gusts. */
  readonly clock: FloatNode;
  /** The pigeons as the last update left them, for the child who chases them (gateChaser.ts). */
  readonly pigeons: readonly PigeonView[];
  /** Once the world's collisions are known: which ribbons stand in the mountain's shade, and which birds' paths are clear of the rock. */
  shade(collision: CollisionField, ceiling: number): void;
  /**
   * Once a frame. `time` is the sim's clock, seconds; the camera's place is in the gate's frame, and so are
   * `walker`, the walker's feet, or null while nobody walks, `passers`, the visitors walking past on the plaza,
   * who put the pigeons up as the walker does, and `around`, the walker's cat, the paper planes thrown and the
   * child who chases them, which put them up too.
   */
  update(
    time: number,
    cameraX: number,
    cameraZ: number,
    walker: { x: number; y: number; z: number } | null,
    passers?: readonly { x: number; z: number }[],
    around?: LifeNeighbours,
  ): void;
  dispose(): void;
}

/** Makes the ribbons, the birds and the pigeons. */
export function createGateLife(options: GateLifeOptions): GateLife {
  const group = new THREE.Group();
  group.name = "gate-life";
  const clock = uniform(0);
  const toLight = uniform(options.toLight.clone());
  const sunShine = uniform(new THREE.Color());
  const lightUp = () => sunShine.value.copy(options.sun.color).multiplyScalar(options.sun.intensity);
  lightUp();

  const ribbons = createRibbons(options.posts, options.random, clock, toLight, sunShine);
  const birds = createBirds(options.random);
  const pigeons = createPigeons(options.random, options.shadeTint, options.offRound ?? (() => true));
  group.add(ribbons.mesh, birds.mesh, ...pigeons.meshes);
  // The frame study can leave them out, to time what drawing them costs.
  offerStudy("gate life", "hidden", [ribbons.material, birds.material, ...pigeons.materials]);

  return {
    group,
    clock,
    pigeons: pigeons.flock,
    shade(collision, ceiling) {
      lightUp();
      ribbons.shade(collision, ceiling, options.toLight);
      birds.shade(collision);
    },
    update(time, cameraX, cameraZ, walker, passers = [], around) {
      const off = Math.hypot(cameraX, cameraZ - 60);
      ribbons.mesh.visible = off < RIBBONS_SEEN;
      birds.mesh.visible = off < BIRDS_SEEN;
      const pigeonsSeen = Math.hypot(cameraX, cameraZ - (PLAZA.north + PLAZA.south) / 2) < PIGEONS_SEEN;
      for (const mesh of pigeons.meshes) mesh.visible = pigeonsSeen;
      clock.value = time % CLOCK_WRAP;
      if (birds.mesh.visible) birds.update(time);
      if (pigeonsSeen) pigeons.update(time, walker, passers, around ?? null);
    },
    dispose() {
      ribbons.dispose();
      birds.dispose();
      pigeons.dispose();
    },
  };
}
