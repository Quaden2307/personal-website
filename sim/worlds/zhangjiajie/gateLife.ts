import * as THREE from "three/webgpu";
import { Fn, attribute, cameraViewMatrix, cos, cross, dFdx, dFdy, diffuseColor, dot, max, mix, normalize, positionLocal, positionView, sin, smoothstep, step, uniform, vec2, vec3 } from "three/tsl";
import type { CollisionField } from "../../core/types";
import { sunlightAt } from "../../flight/lighting";
import { FLOOR, PLAZA, stairHeight, toWorld } from "./gate";
import type { RailPost } from "./gateMasonry";
import { lightPassage, offerStudy } from "./gateMaterials";

/**
 * What moves at the gate besides its people: the wish ribbons on the balustrades, and the birds.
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

/** The way the wind blows, in the gate's frame (across it, and toward the plaza): out of the arch and down the stairs, a little across them. A unit vector. */
const WIND: readonly [number, number] = [Math.sin(0.4), Math.cos(0.4)];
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

    // The wind here and now, 0 (still) to 1: gusts some ninety metres apart cross the gate at seven metres
    // a second, their fronts bent, with quicker flurries in them.
    const downwind = knot.x.mul(WIND[0]).add(knot.z.mul(WIND[1]));
    const across = knot.x.mul(WIND[1]).sub(knot.z.mul(WIND[0]));
    const front = sin(clock.mul(0.5).sub(downwind.mul(0.07)).add(sin(across.mul(0.045).add(clock.mul(0.11))).mul(1.6)));
    const flurry = sin(clock.mul(1.7).sub(downwind.mul(0.35)).add(own)).mul(0.5).add(0.5);
    const blow = smoothstep(-0.6, 0.9, front).mul(flurry.mul(0.35).add(0.65));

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

export interface GateLifeOptions {
  /** The balustrades' posts, for the ribbons (see buildGate in gateMasonry.ts). */
  posts: readonly RailPost[];
  /** Toward the source of the scenery's direct light, in the world: a unit vector. */
  toLight: THREE.Vector3;
  /** The world's sun, for the light that comes through a ribbon. */
  sun: THREE.DirectionalLight;
  /** Random numbers from 0 up to 1, the same every time for the same seed. */
  random: () => number;
}

export interface GateLife {
  /** The ribbons and the birds, in the gate's frame. */
  readonly group: THREE.Group;
  /** Once the world's collisions are known: which ribbons stand in the mountain's shade, and which birds' paths are clear of the rock. */
  shade(collision: CollisionField, ceiling: number): void;
  /** Once a frame. `time` is the sim's clock, seconds; the camera's place is in the gate's frame. */
  update(time: number, cameraX: number, cameraZ: number): void;
  dispose(): void;
}

/** Makes the ribbons and the birds. */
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
  group.add(ribbons.mesh, birds.mesh);
  // The frame study can leave them out, to time what drawing them costs.
  offerStudy("gate life", "hidden", [ribbons.material, birds.material]);

  return {
    group,
    shade(collision, ceiling) {
      lightUp();
      ribbons.shade(collision, ceiling, options.toLight);
      birds.shade(collision);
    },
    update(time, cameraX, cameraZ) {
      const off = Math.hypot(cameraX, cameraZ - 60);
      ribbons.mesh.visible = off < RIBBONS_SEEN;
      birds.mesh.visible = off < BIRDS_SEEN;
      clock.value = time % CLOCK_WRAP;
      if (birds.mesh.visible) birds.update(time);
    },
    dispose() {
      ribbons.dispose();
      birds.dispose();
    },
  };
}
