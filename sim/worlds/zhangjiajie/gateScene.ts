import * as THREE from "three/webgpu";
import { Fn, abs, attribute, dot, float, length, mix, positionGeometry, select, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import type { Sky } from "../../atmosphere/sky";
import type { CollisionField } from "../../core/types";
import { sunlightAt } from "../../flight/lighting";
import { stillPose, type EmoteTrack } from "../../walk/emotes";
import { FIGURE } from "../../walk/figure";
import type { PaperPlane } from "../../walk/paperPlane";
import { TREAT_HAND, type HeldTreat } from "../../walk/treats";
import { BOOTH, CART, CENTRE, DEPARTURES, feetOf, FLOOR, gust, HEADING, PAVILIONS, PEOPLE, PERSON_RADIUS, PLAZA, SIGNPOST, STAIRS, stairHeight, STOOL, toLocal, toWorld, WIND } from "./gate";
import { createGateBells } from "./gateBells";
import { createBoothSigns } from "./gateBoothSign";
import { butterfliesSeen, createButterflies } from "./gateButterflies";
import { buildCart, createCartSigns } from "./gateCart";
import { createCartSmoke } from "./gateCartSmoke";
import { createGateCenser } from "./gateCenser";
import { createGateChess } from "./gateChess";
import { createGateFalls } from "./gateFalls";
import { createGateLanterns } from "./gateLanterns";
import { createGateLeaves } from "./gateLeaves";
import { createGateLife, joined as joinedGeometry, painted } from "./gateLife";
import { createGateMonkeys, type GatePlane, type GateTreat } from "./gateMonkeys";
import { createGateSignpost } from "./gateSignpost";
import { createGateDepartures } from "./gateDepartures";
import { createGateStone } from "./gateStone";
import { createGateUndergrowth } from "./gateUndergrowth";
import { createTreeSway, type TreeSway } from "./gateBreeze";
import { GateSweeper, SWEEPER_HAND, SweeperBroom, sweeperHatGeometry, sweptTo } from "./gateSweeper";
import { GateChaser } from "./gateChaser";
import { GateVisitors } from "./gateVisitors";
import { buildGate } from "./gateMasonry";
import { createFigureMaterial, createGrain, createMultiplyMaterial, createPavingMaterial, createRoofMaterial, createStepsMaterial, createTimberMaterial, createWallMaterial, offerStudy } from "./gateMaterials";
import type { SceneLight } from "./materials";

/**
 * What is built at the gate, put in the world: the plaza, the stairway, the paved floor through the
 * arch, the ticket booth, the pavilions and the lanterns (their shapes are in gateMasonry.ts, what they
 * are drawn with in gateMaterials.ts), the signs over the booth's window (gateBoothSign.ts), the inscribed stone on the plaza
 * (gateStone.ts), the people, and the ribbons on the balustrades, the birds in the air and the pigeons on
 * the plaza (gateLife.ts), the waterfall on the cliff left of the stairs (gateFalls.ts), the shrubs on the
 * banks beside the stairs (gateUndergrowth.ts), the butterflies over them (gateButterflies.ts), and the
 * bronze incense burner on the plaza and its smoke (gateCenser.ts; its plinth is part of the masonry), the
 * monkeys on the balustrades (gateMonkeys.ts), the paper lanterns that swing under the eaves (gateLanterns.ts), the
 * fallen leaves the breeze blows about the plaza and down the stairs (gateLeaves.ts), the sweeper who sweeps them
 * up on the plaza (gateSweeper.ts), the game of chess in the right pavilion (gateChess.ts), the street seller's
 * handcart (gateCart.ts), and the signpost at the foot of the stairs that points the way (gateSignpost.ts).
 * The mountain, its arch and the forested slope are baked with the rest of the scenery
 * (tools/worldgen/lib/gate.mjs).
 *
 * Everything is laid out in the gate's own frame (see gate.ts) with heights in world metres, and the
 * group that holds it is turned and moved to where the gate stands.
 *
 * The people are the walker's kind (sim/walk/figure.ts): a cone, a ball and two black dots, each drawn
 * once for all of them: those who stand about the gate (gate.ts, PEOPLE), and the visitors who walk its
 * round, up the stairs and down again (gateVisitors.ts), the sweeper (gateSweeper.ts), and the family's youngest, who runs
 * at the pigeons now and then while their mother watches (gateChaser.ts). They breathe, sway, blink and look about, the small ones bounce, and whoever
 * the camera's view passes close to turns their head to look. Near the walker they join in when the
 * walker waves, cheers or dances (Roblox's chat emotes, sim/walk/emotes.ts). Their shadows are drawn the way the
 * walker's is (sim/walk/walker.ts): the scenery's sun draws shadows too coarsely for someone a metre
 * tall, so each has a sheet on the ground at their feet that darkens it in the shapes a cone and a
 * ball cast. The lantern posts and the pavilions' columns are too fine for the sun's shadows as well:
 * theirs are worked out where the masonry is built and drawn on the paving the same way. Whoever the
 * camera's near plane would cut open shrinks away to nothing, shadow and all, and grows back as it
 * moves on: from about three metres off in the air, and only from inside them on foot, when the camera
 * draws from a hand's breadth off and the walker can come right up to them.
 */

/** The people's heads: a few pale tones, in sRGB as written. (Deeper ones turn orange in the evening sun.) */
const HEADS = [0xf5e6d0, 0xf3e0cc, 0xeed8c0, 0xe6ccb4, 0xd9bca4] as const;
/** The eyes' colour. */
const EYES = 0x0b0b0d;

/** The shadow sheets: how far above the ground they lie, how wide they are and how far they reach behind the feet, at a figure's full size, metres. */
const SHADOW_LIFT = 0.02;
const SHADOW_WIDTH = 1.3;
const SHADOW_BEHIND = 0.55;
/** How dark the soft patch right under the feet is, 0 to 1. */
const CONTACT = 0.42;

/** Past this distance from the gate the people are too small to see and are not drawn, metres. */
const PEOPLE_SEEN = 700;
/** Who watches a round of red light, green light (PEOPLE, `watches`), or -1. */
const WATCHER = PEOPLE.findIndex((person) => person.watches);
/** Past this distance from the seller's cart, metres, it is too small to see and is not drawn; the signpost likewise. */
const CART_SEEN = 400;
const SIGNPOST_SEEN = 400;
/**
 * The camera draws nothing nearer than its near plane, so someone it passes closer to than that would show cut
 * open. They shrink away to nothing instead. The plane's corners are the farthest of it from the camera: someone
 * is all there while their middle is farther off than the first of these times that distance, and gone at the
 * second. The plane is a couple of metres off in the air (3.1 and 2.3 m in a window twice as wide as tall) and
 * a hand's breadth off on foot (sim/walk/camera.ts), when the walker can come right up to someone and see
 * them whole.
 */
const DUCK_FROM = 1.03;
const DUCK_TO = 0.77;
/**
 * However near the camera draws, nobody is drawn round a camera that is inside them: all there while their middle
 * is farther off than the first of these times their size, gone at the second. Looking through the walker's own
 * eyes the camera never comes this near: the walker keeps 0.7 m off the middle of anyone their own size.
 */
const INSIDE_FROM = 0.62;
const INSIDE_TO = 0.4;
/** Someone turns to look when the middle of the camera's view passes this near them, metres; the staff from farther off. */
const NOTICE = 8;
const STAFF_NOTICE = 14;
/** How far the vehicle is in front of the camera that follows it, roughly, metres. */
const VIEW_AHEAD = 5.5;
/** What the simulator names the walker's figure in the scene (sim/walk/walker.ts). */
const WALKER = "walker";
/**
 * What the walk names the walker's pet cat (a group, shown while the cat is out) and the part of it at its feet, and
 * the paper planes thrown on foot, whose `userData.planes` lists each plane's place and flight in world space.
 */
const PET = "pet cat";
const PET_FEET = "cat";
const PAPER_PLANES = "paper planes";
/** The tour group's caps, and the guide's flag: its pole's colour, the pennant's, and where the pole stands at the guide's side, from where to where up it (their own frame, metres at full size); the pennant's length along the wind and depth down the pole, and the pieces it is drawn in. */
const CAP_COLOUR = 0xf2c21b;
const FLAG_POLE = 0xb8bcc2;
const FLAG_COLOUR = 0xd2321e;
const FLAG = { x: 0.2, z: -0.05, bottom: 0.28, top: 2.05, length: 0.5, hoist: 0.32, pieces: 8 } as const;
/**
 * The air at the flag, metres a second: the breeze in a lull and in a gust; and the speed of the air past it over
 * which the pennant lifts from hanging down the pole toward streaming out level (it is most of the way at twice this).
 */
const FLAG_AIR = { lull: 0.9, gusting: 3.2, lift: 1.3 } as const;
/** In the air, someone the middle of the view rests on, within the first of these of them (metres), looks back at the camera; from the second off, at what it follows. */
const MEETS_EYES = 0.6;
const LOOKS_PAST = 1.6;
/** How quickly someone settles into holding still when the walker jumps up onto their head, and out of it again (s). */
const HOLD_TIME = 0.05;
/** The most a head turns from the way its body faces (radians), and how much of that turn the body follows. */
const MOST_TURN = 1.35;
const BODY_FOLLOWS = 0.35;
/**
 * People within this of the walker (metres) join in when the walker waves, cheers or dances (sim/walk/emotes.ts),
 * each a beat after them (JOIN_LAG, more for some than others), and come into reach of it or out of it over
 * JOIN_TIME (s).
 */
const JOIN_REACH = 8;
const JOIN_LAG = 0.25;
const JOIN_TIME = 0.3;
/** The sweeper's broom is drawn only from nearer than this, metres: farther off its pole is thinner than a pixel. */
const BROOM_SEEN = 60;

export interface GateSceneOptions {
  /** Whether the world's sun casts shadows. */
  castShadow: boolean;
  /** Toward the source of the scenery's direct light, in the world: a unit vector. */
  toLight: THREE.Vector3;
  /** The world's sun and the light of its sky, for the colour of shade. */
  sun: THREE.DirectionalLight;
  ambient: THREE.HemisphereLight;
  /** The sky, which the paving and the roof tiles mirror. */
  sky: Sky;
  /** The camera's near plane as the world sets it, metres: what it is in the air. On foot the walk's camera draws from far nearer. */
  near: number;
  /** Random numbers from 0 up to 1, the same every time for the same seed: for the grain of the stone and the timber. */
  random: () => number;
  /** The light the leaf cards are lit by, where the quality draws them: the banks beside the stairs then get their shrubs. */
  leaves?: SceneLight;
}

export interface GateScene {
  /** Everything built at the gate, placed in the world. */
  readonly group: THREE.Group;
  /** Once the world's collisions are known: leaves the people's cast shadows out where the scenery already shades them. */
  shade(collision: CollisionField, ceiling: number): void;
  /** Once a frame: the people shift and look about. `time` is the sim's clock, seconds. */
  update(time: number, camera: THREE.PerspectiveCamera): void;
  /** The walker offers incense at the censer: three lit sticks go into its ash (WalkToPlane.incense). */
  lightIncense(): void;
  /** How the breeze at the gate moves the trees round it, for the forest's crowns (CrownField in crowns.ts). */
  readonly treeSway: TreeSway;
  dispose(): void;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Keeps an angle within -π to π. */
const wrap = (angle: number) => angle - Math.PI * 2 * Math.floor((angle + Math.PI) / (Math.PI * 2));

/** Whether a person stands under a roof: in the booth or in a pavilion. */
function underRoof(x: number, z: number): boolean {
  if (Math.abs(x - BOOTH.x) < BOOTH.halfWidth && Math.abs(z - BOOTH.z) < BOOTH.halfDepth) return true;
  return PAVILIONS.some((p) => Math.abs(x - p.x) < p.half + 0.6 && Math.abs(z - p.z) < p.half + 0.6);
}

/** Builds the gate's masonry and people. */
export function createGateScene(options: GateSceneOptions): GateScene {
  const group = new THREE.Group();
  group.name = "gate";
  group.position.set(CENTRE[0], 0, CENTRE[1]);
  group.rotation.y = HEADING;
  const owned: { dispose(): void }[] = [];

  // Toward the light in the gate's own frame.
  const cosH = Math.cos(HEADING);
  const sinH = Math.sin(HEADING);
  const light = new THREE.Vector3(options.toLight.x * cosH - options.toLight.z * sinH, options.toLight.y, options.toLight.x * sinH + options.toLight.z * cosH).normalize();

  // --- The masonry -----------------------------------------------------------------------------
  // How the sun's shadow map reads what it shades (see SunShadow): its normal bias, and its depth bias in metres
  // across the shadow camera's depth.
  const shadowCamera = options.sun.shadow.camera as THREE.OrthographicCamera;
  const built = buildGate(light, { lift: options.sun.shadow.normalBias, depth: Math.abs(options.sun.shadow.bias) * (shadowCamera.far - shadowCamera.near) });
  const grain = createGrain(options.random);
  const stone = createWallMaterial(grain);
  const materials = { paving: createPavingMaterial(options.sky, grain), steps: createStepsMaterial(options.sky, grain), walls: stone, rails: stone, timber: createTimberMaterial(grain), roofs: createRoofMaterial(options.sky) };
  owned.push(grain, materials.paving, materials.steps, stone, materials.timber, materials.roofs);
  // The frame study can draw all of it in one flat colour, to time what its patterns and its light cost.
  offerStudy("gate stonework", "flat", [materials.paving, materials.steps, stone, materials.timber, materials.roofs]);
  // The paving and the steps lie flat on what they are built on, and a balustrade's posts are far finer
  // than the texels of the sun's shadows: none of them is drawn into those.
  const casts = { paving: false, steps: false, walls: true, rails: false, timber: true, roofs: true };
  for (const part of ["paving", "steps", "walls", "rails", "timber", "roofs"] as const) {
    const mesh = new THREE.Mesh(built[part], materials[part]);
    mesh.name = `gate-${part}`;
    mesh.castShadow = options.castShadow && casts[part];
    mesh.receiveShadow = true;
    group.add(mesh);
    owned.push(built[part]);
  }
  // The paper lanterns under the eaves of the booth and the pavilions, which swing in the breeze.
  const lanterns = createGateLanterns(materials.timber);
  group.add(lanterns.mesh);
  owned.push(lanterns);
  // The bronze wind bells at the tips of the same roofs' upturned corners, which ring in the breeze.
  const bells = createGateBells();
  group.add(bells.group);
  owned.push(bells);
  // A game of Chinese chess on the table in the right pavilion, between the two playing it.
  const chess = createGateChess();
  group.add(chess.mesh);
  owned.push(chess);

  // The shadows of the lantern posts and the pavilions' columns, drawn on the paving (see gateMasonry.ts).
  const shadeTint = uniform(new THREE.Color(0.42, 0.46, 0.56));
  const drawnMaterial = createMultiplyMaterial();
  drawnMaterial.side = THREE.DoubleSide;
  drawnMaterial.colorNode = mix(vec3(1, 1, 1), shadeTint, attribute<"float">("shade", "float"));
  const drawn = new THREE.Mesh(built.shadows, drawnMaterial);
  drawn.name = "gate-shadows";
  drawn.renderOrder = 1;
  drawn.visible = options.castShadow;
  group.add(drawn);
  owned.push(built.shadows, drawnMaterial);

  // The street seller's handcart near the foot of the stairs: its wood, steel, straw and fruit drawn as the gate's
  // timber is, its painted board and card, and its shadow drawn on the paving as the stools' are (gateCart.ts). It is
  // far too small for the sun's coarse shadows, so it casts none of those.
  const cartBuilt = buildCart(light);
  const cart = new THREE.Group();
  cart.name = "gate-cart";
  const cartBody = new THREE.Mesh(cartBuilt.timber, materials.timber);
  cartBody.name = "gate-cart-body";
  cartBody.receiveShadow = true;
  const cartShadow = new THREE.Mesh(cartBuilt.shadows, drawnMaterial);
  cartShadow.name = "gate-cart-shadow";
  cartShadow.renderOrder = 1;
  cartShadow.visible = options.castShadow;
  const cartSigns = createCartSigns();
  // And the thin wisp of smoke from its chimney (gateCartSmoke.ts).
  const cartSmoke = createCartSmoke({ light: options.sun, toLight: options.toLight, ambient: options.ambient });
  cart.add(cartBody, cartShadow, cartSigns.signs, cartSmoke.mesh);
  group.add(cart);
  owned.push(cartBuilt.timber, cartBuilt.shadows, cartSigns, cartSmoke);

  // The signpost at the foot of the stairs, its boards pointing the way through the arch, to the ticket office and
  // out (gateSignpost.ts). Its shadow is drawn on the paving too.
  const signpostBuilt = createGateSignpost(light);
  const signpost = new THREE.Group();
  signpost.name = "gate-signpost-group";
  const signpostShadow = new THREE.Mesh(signpostBuilt.shadow, drawnMaterial);
  signpostShadow.name = "gate-signpost-shadow";
  signpostShadow.renderOrder = 1;
  signpostShadow.visible = options.castShadow;
  signpost.add(signpostBuilt.mesh, signpostShadow);
  group.add(signpost);
  owned.push(signpostBuilt);

  // The departures board near the start, which lists where Caden has worked as flights (gateDepartures.ts), and its
  // shadow drawn on the paving.
  const departuresBuilt = createGateDepartures(light);
  const departures = new THREE.Group();
  departures.name = "gate-departures-group";
  const departuresShadow = new THREE.Mesh(departuresBuilt.shadow, drawnMaterial);
  departuresShadow.name = "gate-departures-shadow";
  departuresShadow.renderOrder = 1;
  departuresShadow.visible = options.castShadow;
  departures.add(departuresBuilt.mesh, departuresShadow);
  group.add(departures);
  owned.push(departuresBuilt);

  // The signs over the booth's window: the board that names it, and the strip of red lights over that (gateBoothSign.ts).
  const boothSigns = createBoothSigns();
  if (boothSigns) {
    group.add(boothSigns.group);
    owned.push(boothSigns);
  }

  // --- The inscribed stone on the plaza ---------------------------------------------------------
  const inscribed = createGateStone(options.castShadow);
  group.add(inscribed.group);
  owned.push(inscribed);
  offerStudy("gate stonework", "flat", [inscribed.material]);

  // --- The ribbons, the birds and the pigeons --------------------------------------------------
  // The visitors who walk the round are drawn with the people (below); the pigeons keep off their way.
  const visitors = new GateVisitors();
  const sweeper = new GateSweeper();
  const chaser = new GateChaser((x, z, margin) => visitors.offRound(x, z, margin));
  const life = createGateLife({ posts: built.posts, toLight: options.toLight, sun: options.sun, random: options.random, shadeTint, offRound: (x, z) => visitors.offRound(x, z, 2.5) });
  group.add(life.group);
  owned.push(life);
  // --- The waterfall on the cliff ----------------------------------------------------------------
  const falls = createGateFalls({ random: options.random });
  group.add(falls.group);
  owned.push(falls);
  // --- Low shrubs on the banks beside the stairs, where leaf cards are drawn ------------------------
  const undergrowth = options.leaves ? createGateUndergrowth(options.leaves, options.random, life.clock) : null;
  if (undergrowth) {
    group.add(undergrowth.mesh);
    owned.push(undergrowth);
  }
  // --- Butterflies over the shrubs (made last, so that their random numbers move nothing made before them) ---
  const butterflies = createButterflies(options.random);
  group.add(butterflies.mesh);
  owned.push(butterflies);
  offerStudy("gate life", "hidden", [butterflies.material]);
  // --- The censer on the plaza and its smoke (made after the butterflies, so that its random numbers move nothing before it) ---
  const censer = createGateCenser({
    castShadow: options.castShadow,
    sky: options.sky,
    sun: options.sky.uniforms.sunDirection.value,
    light: options.sun,
    toLight: options.toLight,
    ambient: options.ambient,
    random: options.random,
  });
  group.add(censer.group);
  owned.push(censer);
  offerStudy("gate stonework", "flat", [censer.bronze]);
  // --- The monkeys on the balustrades (made after the censer, so that their random numbers move nothing before them) ---
  const monkeys = createGateMonkeys({ posts: built.posts, random: options.random, shadeTint });
  group.add(monkeys.group);
  owned.push(monkeys);
  // --- Fallen leaves blown about the plaza and the stairs (they take no random numbers of the scene's), and swept ---
  const leaves = createGateLeaves(sweptTo);
  group.add(leaves.mesh);
  owned.push(leaves);
  offerStudy("gate life", "hidden", [leaves.material]);
  const flutter = (time: number, cameraX: number, cameraZ: number, feet: { x: number; y: number; z: number } | null) => {
    butterflies.mesh.visible = butterfliesSeen(cameraX, cameraZ);
    if (butterflies.mesh.visible) butterflies.update(time, feet);
  };

  // --- The people ------------------------------------------------------------------------------
  // Those who stand about, then the visitors who walk the round, then the sweeper, then the child who chases the pigeons.
  const standing = PEOPLE.length;
  const sweeping = standing + visitors.count;
  const chasing = sweeping + sweeper.count;
  const count = chasing + chaser.count;
  const people = new THREE.Group();
  people.name = "gate-people";
  group.add(people);
  const colour = new THREE.Color();

  const bodyGeometry = new THREE.ConeGeometry(FIGURE.bodyRadius, FIGURE.bodyHeight, 40, 1).translate(0, FIGURE.bodyHeight / 2, 0);
  const bodyMaterial = createFigureMaterial(0.72);
  const bodies = new THREE.InstancedMesh(bodyGeometry, bodyMaterial, count);
  // As round as the walker's own head and eyes (sim/walk/figure.ts): through the walker's eyes they are seen from
  // under a metre, where coarser ones show their corners.
  const headGeometry = new THREE.SphereGeometry(FIGURE.headRadius, 40, 28);
  const headMaterial = createFigureMaterial(0.6);
  const heads = new THREE.InstancedMesh(headGeometry, headMaterial, count);
  const eyeGeometry = new THREE.SphereGeometry(FIGURE.eyeRadius, 16, 12);
  const eyeMaterial = new THREE.MeshBasicNodeMaterial({ color: EYES });
  const eyes = new THREE.InstancedMesh(eyeGeometry, eyeMaterial, count * 2);
  for (let i = 0; i < count; i++) {
    const body = i < standing ? PEOPLE[i].colour : i < sweeping ? visitors.colour[i - standing] : i < chasing ? sweeper.colour[i - sweeping] : chaser.colour[i - chasing];
    bodies.setColorAt(i, colour.setRGB(body[0], body[1], body[2]));
    heads.setColorAt(i, colour.setHex(HEADS[(i * 3) % HEADS.length]));
  }

  // Where each one is, which way they face, how big they are, and how high their feet are. Those who stand about stay
  // where they are (the ticket seller on the booth's floor); the visitors are moved on every frame.
  const placeX = new Float32Array(count);
  const placeZ = new Float32Array(count);
  const facing = new Float32Array(count);
  const sizes = new Float32Array(count);
  const feet = new Float32Array(count);
  // How far over the ground under them their feet are: on a stool, its height (their shadow lies on the ground).
  const seated = new Float32Array(count);
  PEOPLE.forEach((person, i) => {
    placeX[i] = person.x;
    placeZ[i] = person.z;
    facing[i] = person.facing;
    sizes[i] = person.size;
    feet[i] = feetOf(person);
    if (person.sits !== undefined) seated[i] = STOOL.height;
  });
  sizes.set(visitors.size, standing);
  sizes.set(sweeper.size, sweeping);
  sizes.set(chaser.size, chasing);

  // Their shadows: a sheet for each on the ground at their feet, pointing away from the light.
  const high = Math.max(light.y, 0.12);
  const along = Math.sqrt(1 - high * high) / high;
  const reach = (FIGURE.headHeight + 0.05) * along + FIGURE.headRadius / high + 0.15;
  const shadowGeometry = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const sunlit = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
  sunlit.setUsage(THREE.DynamicDrawUsage);
  shadowGeometry.setAttribute("sunlit", sunlit);
  // How much of each person is there: 1, or less while they shrink out of the camera's way.
  const present = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
  present.setUsage(THREE.DynamicDrawUsage);
  shadowGeometry.setAttribute("present", present);
  const shadowMaterial = createShadowMaterial(along, reach, shadeTint);
  const shadows = new THREE.InstancedMesh(shadowGeometry, shadowMaterial, count);
  shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shadows.renderOrder = 1;
  const placeShadow = (() => {
    const matrix = new THREE.Matrix4();
    const normal = new THREE.Vector3();
    const away = new THREE.Vector3();
    const across = new THREE.Vector3();
    const origin = new THREE.Vector3();
    const level = Math.hypot(light.x, light.z) || 1;
    return (i: number) => {
      const x = placeX[i];
      const z = placeZ[i];
      const size = sizes[i];
      // On a flight of the stairs the sheet lies along the line of the steps' edges, as the walker's does.
      const onStairs = z > FLOOR.south && z < PLAZA.north;
      const slope = onStairs ? (stairHeight(z + 0.3) - stairHeight(z - 0.3)) / 0.6 : 0;
      const ground = onStairs && Math.abs(slope) > 0.05 ? stairHeight(z) : feet[i] - seated[i];
      normal.set(0, 1, -slope).normalize();
      const awayX = -light.x / level;
      const awayZ = -light.z / level;
      away.set(awayX, slope * awayZ, awayZ).normalize();
      across.crossVectors(away, normal).normalize();
      origin.set(x, ground, z).addScaledVector(normal, SHADOW_LIFT).addScaledVector(away, -SHADOW_BEHIND * size);
      matrix.makeBasis(across.multiplyScalar(SHADOW_WIDTH * size), away.multiplyScalar((reach + SHADOW_BEHIND) * size), normal);
      matrix.setPosition(origin);
      shadows.setMatrixAt(i, matrix);
    };
  })();
  for (let i = 0; i < standing; i++) {
    placeShadow(i);
    // Under a roof there is no sun to block: only the dark patch under the feet is left.
    if (underRoof(placeX[i], placeZ[i])) sunlit.setX(i, 0);
  }

  // The frame study can leave the people out, shadows and all, to time what drawing them costs.
  offerStudy("gate people", "hidden", [bodyMaterial, headMaterial, eyeMaterial, shadowMaterial]);

  bodies.name = "gate-bodies";
  heads.name = "gate-heads";
  eyes.name = "gate-eyes";
  shadows.name = "gate-people-shadows";
  for (const mesh of [bodies, heads, eyes, shadows]) {
    // They stand within a few dozen metres of one another: all are drawn, or none (see update).
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = mesh === bodies || mesh === heads;
    people.add(mesh);
    owned.push(mesh.geometry, mesh.material as THREE.Material);
  }

  // The tour group's gear (gateVisitors.ts): the group's yellow caps, a dome over the crown with a peak in front and a
  // button on top, each placed as its wearer's head is; and the guide's flag, a light pole held up at their side with
  // a red pennant flying from its top.
  const gearMaterial = createFigureMaterial(0.68);
  gearMaterial.vertexColors = true;
  gearMaterial.side = THREE.DoubleSide;
  const capOf = new Int32Array(visitors.count).fill(-1);
  visitors.capped.forEach((j, k) => (capOf[j] = k));
  const capGeometry = (() => {
    const radius = FIGURE.headRadius + 0.012;
    const down = 0.39 * Math.PI;
    const edge = radius * Math.cos(down);
    const front = radius * Math.sin(down);
    const yellow = new THREE.Color(CAP_COLOUR);
    const deeper = yellow.clone().multiplyScalar(0.78);
    const tone = (c: THREE.Color) => () => [c.r, c.g, c.b] as [number, number, number];
    const dome = painted(new THREE.SphereGeometry(radius, 32, 12, 0, Math.PI * 2, 0, down), tone(yellow));
    // The peak, a flat sector round the head, hinged where it meets the front of the dome's edge and tipped down a
    // little from there: it comes out of the cap itself, with the eyes below it. It stands out a hand's breadth, so
    // that the eyes still show under it from a little above.
    const peak = painted(
      new THREE.CylinderGeometry(0.35, 0.35, 0.014, 32, 1, false, Math.PI - 0.9, 1.8).translate(0, 0, front).rotateX(-0.1).translate(0, edge - 0.003, -front),
      tone(deeper),
    );
    const button = painted(new THREE.SphereGeometry(0.022, 10, 6).translate(0, radius, 0), tone(yellow));
    for (const part of [dome, peak, button]) part.deleteAttribute("uv");
    return joinedGeometry([dome, peak, button]);
  })();
  const caps = new THREE.InstancedMesh(capGeometry, gearMaterial, Math.max(1, visitors.capped.length));
  caps.name = "gate-tour-caps";
  caps.count = visitors.capped.length;
  caps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // The pole is an instanced mesh of one, as the people are, so that the passage's light (lightPassage) measures where
  // it stands in the gate's frame and not along the pole's own.
  const flagPole = new THREE.InstancedMesh(
    painted(new THREE.CylinderGeometry(0.011, 0.013, FLAG.top - FLAG.bottom, 8).translate(FLAG.x, (FLAG.top + FLAG.bottom) / 2, FLAG.z), () => {
      const c = new THREE.Color(FLAG_POLE);
      return [c.r, c.g, c.b];
    }),
    gearMaterial,
    1,
  );
  flagPole.name = "gate-tour-flag-pole";
  flagPole.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // The pennant: a strip from the hoist at the pole to its point, its corners worked out in the gate's frame each frame.
  const pennantGeometry = new THREE.BufferGeometry();
  const pennantCorners = new Float32Array((FLAG.pieces + 1) * 2 * 3);
  const pennantPosition = new THREE.BufferAttribute(pennantCorners, 3);
  pennantPosition.setUsage(THREE.DynamicDrawUsage);
  pennantGeometry.setAttribute("position", pennantPosition);
  const pennantTone = new THREE.Color(FLAG_COLOUR);
  pennantGeometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array((FLAG.pieces + 1) * 2 * 3).map((_, k) => [pennantTone.r, pennantTone.g, pennantTone.b][k % 3]), 3));
  const pennantIndex: number[] = [];
  for (let k = 0; k < FLAG.pieces; k++) pennantIndex.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 1, 2 * k + 3, 2 * k + 2);
  pennantGeometry.setIndex(pennantIndex);
  const pennant = new THREE.Mesh(pennantGeometry, gearMaterial);
  pennant.name = "gate-tour-flag";
  for (const mesh of [caps, flagPole, pennant]) {
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    people.add(mesh);
  }
  flagPole.visible = pennant.visible = visitors.guide >= 0;
  owned.push(capGeometry, flagPole.geometry, pennantGeometry, gearMaterial);
  // The sweeper's straw hat, placed as their head is, and their broom, laid out each frame from where its twigs are
  // and where the sweeper holds it (gateSweeper.ts).
  const hat = new THREE.InstancedMesh(sweeperHatGeometry(painted, joinedGeometry), gearMaterial, 1);
  hat.name = "gate-sweeper-hat";
  hat.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const broom = new SweeperBroom(gearMaterial);
  for (const mesh of [hat, broom.mesh]) {
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    people.add(mesh);
  }
  owned.push(hat.geometry, broom);
  const hand = new THREE.Vector3();
  const broomTips = new THREE.Vector3();
  const poleTop = new THREE.Vector3();
  const poleUp = new THREE.Vector3();
  const flagTurn = new THREE.Quaternion();
  const flagWave = new THREE.Quaternion();
  const flagAxis = new THREE.Vector3(0, 0, 1);
  /**
   * Lays the pennant out from the top of the pole (`poleTop`, the pole's way up `poleUp`, the flag's size `size`) in
   * the air going past it: the breeze, less the guide's own going (`goX`, `goZ`, metres a second in the gate's frame).
   * Walking into the wind, or in a gust, it streams out and flutters; walking with the wind in a lull, it hangs.
   */
  const flyPennant = (time: number, size: number, goX: number, goZ: number) => {
    const blow = gust(poleTop.x, poleTop.z, time);
    const breeze = FLAG_AIR.lull + (FLAG_AIR.gusting - FLAG_AIR.lull) * blow;
    let airX = WIND[0] * breeze - goX;
    let airZ = WIND[1] * breeze - goZ;
    const air = Math.hypot(airX, airZ);
    airX = air > 1e-3 ? airX / air : WIND[0];
    airZ = air > 1e-3 ? airZ / air : WIND[1];
    // How far the air lifts it, 0 hanging to 1 level. It never hangs all the way down the pole, where it would be seen
    // edge on: it stays most of a right angle from it, as a hanging pennant's loose corner swings out.
    const lifted = 1 - Math.exp(-air / FLAG_AIR.lift);
    const droop = 0.12 + 0.98 * (1 - lifted);
    const outX = airX * Math.cos(droop);
    const outY = -Math.sin(droop);
    const outZ = airZ * Math.cos(droop);
    // Across the pennant, the way it ripples: level and square to the air, faster and wider the harder it blows.
    const sideX = -airZ;
    const sideZ = airX;
    const wave = 0.03 + 0.08 * lifted;
    const speed = 5 + 10 * lifted;
    for (let k = 0; k <= FLAG.pieces; k++) {
      const u = k / FLAG.pieces;
      const along = FLAG.length * size * u;
      const ripple = wave * size * u * Math.sin(time * speed - u * 7);
      const half = (FLAG.hoist * size * (1 - u)) / 2;
      // The middle of the strip here, then its two edges up and down the pole's way.
      const mx = poleTop.x - poleUp.x * (FLAG.hoist * size) / 2 + outX * along + sideX * ripple;
      const my = poleTop.y - poleUp.y * (FLAG.hoist * size) / 2 + outY * along;
      const mz = poleTop.z - poleUp.z * (FLAG.hoist * size) / 2 + outZ * along + sideZ * ripple;
      const at = 6 * k;
      pennantCorners[at] = mx + poleUp.x * half;
      pennantCorners[at + 1] = my + poleUp.y * half;
      pennantCorners[at + 2] = mz + poleUp.z * half;
      pennantCorners[at + 3] = mx - poleUp.x * half;
      pennantCorners[at + 4] = my - poleUp.y * half;
      pennantCorners[at + 5] = mz - poleUp.z * half;
    }
    pennantPosition.needsUpdate = true;
    pennantGeometry.computeVertexNormals();
  };

  // How each one's head is turned from the way they face just now, how still they hold for a walker standing on
  // their head (0 to 1), and the clock at the last frame.
  const turned = new Float32Array(count);
  const held = new Float32Array(count);
  // How far each joins in with the walker's emotes (0 to 1): all the way near them, not at all far off. What they
  // do comes from the walker's own track of emotes, a beat behind, so they ease out of one as the walker does.
  const joined = new Float32Array(count);
  const joinPose = stillPose();
  const headEuler = new THREE.Euler(0, 0, 0, "YXZ");
  let lastTime: number | null = null;
  // The walker's figure, looked for in the scene now and then until it is found (see update).
  let walker: THREE.Object3D | null = null;
  let frames = 0;
  const walkerAt = new THREE.Vector3();
  const feetWorld = new THREE.Vector3();
  // The walker's cat and the paper planes, looked for the same way; what the monkeys and the pigeons make of them, in
  // the gate's frame, kept from frame to frame.
  let pet: THREE.Object3D | null = null;
  let petFeet: THREE.Object3D | null = null;
  let thrown: THREE.Object3D | null = null;
  let searches = 0;
  const petWorld = new THREE.Vector3();
  const catAt = { x: 0, y: 0, z: 0 };
  const planesAt: GatePlane[] = [];
  const headingCos = Math.cos(HEADING);
  const headingSin = Math.sin(HEADING);
  /** The walker's cat's feet in the gate's frame, or null while it is not out. */
  const catNow = (onFoot: boolean): { x: number; y: number; z: number } | null => {
    if (!onFoot || !pet?.parent || !petFeet || !shown(pet)) return null;
    const feet = petFeet.getWorldPosition(petWorld);
    const [x, z] = toLocal(feet.x, feet.z);
    catAt.x = x;
    catAt.y = feet.y;
    catAt.z = z;
    return catAt;
  };
  /** The paper planes thrown, in the gate's frame. */
  const planesNow = (onFoot: boolean): readonly GatePlane[] => {
    const list = onFoot && thrown?.parent ? (thrown.userData.planes as readonly PaperPlane[] | undefined) : undefined;
    const n = list ? list.length : 0;
    for (let i = planesAt.length; i < n; i++) planesAt.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, resting: false, still: 0 });
    planesAt.length = n;
    for (let i = 0; i < n; i++) {
      const plane = list![i];
      const at = planesAt[i];
      const [x, z] = toLocal(plane.x, plane.z);
      at.x = x;
      at.y = plane.y;
      at.z = z;
      // Its velocity turned into the gate's frame, as toLocal turns a place.
      at.vx = plane.vx * headingCos - plane.vz * headingSin;
      at.vy = plane.vy;
      at.vz = plane.vx * headingSin + plane.vz * headingCos;
      at.resting = plane.flight === "resting";
      at.still = plane.still;
    }
    return planesAt;
  };
  // A treat the walker holds out (sim/walk/treats.ts), which the monkeys may snatch: what the walker's hand carries,
  // and where the hand is, in the gate's frame. Taking it goes through to whatever the hand carries at the time.
  let walkerHand: THREE.Object3D | null = null;
  let walkerHandOf: THREE.Object3D | null = null;
  let heldOut: HeldTreat | null = null;
  const handWorld = new THREE.Vector3();
  const treatAt: GateTreat = { x: 0, y: 0, z: 0, kind: "tanghulu", left: 0, bites: 0, snatch: () => heldOut?.snatch() ?? false };
  const treatNow = (onFoot: boolean): GateTreat | null => {
    heldOut = null;
    if (!onFoot || !walker?.parent) return null;
    if (walkerHandOf !== walker) {
      walkerHand = walker.getObjectByName(TREAT_HAND) ?? null;
      walkerHandOf = walker;
    }
    heldOut = (walkerHand?.userData.treat as HeldTreat | undefined) ?? null;
    if (!walkerHand || !heldOut) return null;
    const at = walkerHand.getWorldPosition(handWorld);
    const [x, z] = toLocal(at.x, at.z);
    treatAt.x = x;
    treatAt.y = at.y;
    treatAt.z = z;
    treatAt.kind = heldOut.kind;
    treatAt.left = heldOut.left;
    treatAt.bites = heldOut.bites;
    return treatAt;
  };
  // Whether something is shown: it and all it hangs from.
  const shown = (object: THREE.Object3D): boolean => {
    for (let each: THREE.Object3D | null = object; each; each = each.parent) if (!each.visible) return false;
    return true;
  };
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const headTurn = new THREE.Quaternion();
  const eyeTurn = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const outward = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const eyeOffset = new THREE.Vector3();
  const headOffset = new THREE.Vector3();
  const toward = new THREE.Vector3(0, 0, 1);

  function update(time: number, camera: THREE.PerspectiveCamera): void {
    const [cameraX, cameraZ] = toLocal(camera.position.x, camera.position.z);
    const cameraY = camera.position.y;
    falls.update(time, { x: cameraX, y: cameraY, z: cameraZ });
    censer.update(time, { x: cameraX, y: cameraY, z: cameraZ });
    lanterns.update(time);
    undergrowth?.update(camera);
    people.visible = Math.hypot(cameraX, cameraZ - 60) < PEOPLE_SEEN;
    cart.visible = Math.hypot(cameraX - CART.x, cameraZ - CART.z) < CART_SEEN;
    if (cart.visible) cartSmoke.update(time, { x: cameraX, y: cameraY, z: cameraZ });
    boothSigns?.update(time);
    signpost.visible = Math.hypot(cameraX - SIGNPOST.x, cameraZ - SIGNPOST.z) < SIGNPOST_SEEN;
    departures.visible = Math.hypot(cameraX - DEPARTURES.x, cameraZ - DEPARTURES.z) < SIGNPOST_SEEN;
    if (!people.visible) {
      life.update(time, cameraX, cameraZ, null);
      monkeys.update(time, cameraX, cameraZ, null);
      leaves.update(time, { x: cameraX, z: cameraZ }, null);
      bells.update(time, { head: null, planes: [] });
      flutter(time, cameraX, cameraZ, null);
      return;
    }
    let ducked = false;
    const dt = lastTime === null ? 0 : clamp(time - lastTime, 0, 0.1);
    const settle = lastTime === null ? 1 : 1 - Math.exp(-dt / 0.22);
    const holdSettle = lastTime === null ? 1 : 1 - Math.exp(-dt / HOLD_TIME);
    lastTime = time;
    // How far from the camera the corners of its near plane are: nothing nearer than that is sure to be drawn whole.
    const slope = Math.tan((camera.getEffectiveFOV() * Math.PI) / 360);
    const cut = camera.near * Math.sqrt(1 + slope * slope * (1 + camera.aspect * camera.aspect));
    // Who the people look at, in the gate's frame. In the air, the vehicle: some way in front of the camera. On
    // foot, the walker, wherever the camera stands; or the camera itself while the walker is not drawn, as when it
    // looks through the walker's eyes. The near plane tells the air from the ground: on foot the walk's camera
    // draws from a hand's breadth off (sim/walk/camera.ts).
    const onFoot = camera.near < options.near / 2;
    if (onFoot && (!walker || !walker.parent) && frames++ % 30 === 0) walker = group.parent?.getObjectByName(WALKER) ?? null;
    if (onFoot && (!pet?.parent || !thrown?.parent) && searches++ % 30 === 0) {
      if (!pet?.parent) {
        pet = group.parent?.getObjectByName(PET) ?? null;
        petFeet = pet?.getObjectByName(PET_FEET) ?? null;
      }
      if (!thrown?.parent) thrown = group.parent?.getObjectByName(PAPER_PLANES) ?? null;
    }
    const visitor = onFoot && walker?.parent && shown(walker) ? walker.getWorldPosition(walkerAt) : null;
    // Where the walker's feet are in the gate's frame, drawn or not.
    const walkerFeet = onFoot && walker?.parent ? walker.getWorldPosition(feetWorld) : null;
    const feetAt = walkerFeet ? [...toLocal(walkerFeet.x, walkerFeet.z), walkerFeet.y] : null;
    const visitorFeet = feetAt ? { x: feetAt[0], y: feetAt[2], z: feetAt[1] } : null;
    flutter(time, cameraX, cameraZ, visitorFeet);
    // The walker's emotes, which people near them join in with where they are catching ones.
    const emotes = onFoot && walker?.parent ? (walker.userData.emotes as EmoteTrack | undefined) : undefined;
    // A round of red light, green light: whoever watches it turns round as far as the walk says (WalkToPlane.redLight).
    const round = onFoot && walker?.parent ? (walker.userData.redLight as number | undefined) : undefined;
    if (WATCHER >= 0) facing[WATCHER] = PEOPLE[WATCHER].facing + (round ?? 0) * Math.PI;
    const joinSettle = lastTime === null ? 1 : 1 - Math.exp(-dt / JOIN_TIME);
    const ahead = onFoot ? 0 : VIEW_AHEAD;
    camera.getWorldDirection(forward);
    const [lookX, lookZ] = visitor ? toLocal(visitor.x, visitor.z) : toLocal(camera.position.x + forward.x * ahead, camera.position.z + forward.z * ahead);
    const lookY = visitor ? visitor.y + FIGURE.headHeight : camera.position.y + forward.y * ahead;

    // The visitors walk on round: aside out of the walker's way, and stopping to join in with the walker's emotes.
    visitors.update(time, dt, feetAt ? { x: feetAt[0], z: feetAt[1] } : null, (j) => joined[standing + j] > 0.5);
    for (let j = 0; j < visitors.count; j++) {
      const i = standing + j;
      placeX[i] = visitors.x[j];
      placeZ[i] = visitors.z[j];
      facing[i] = visitors.facing[j];
      feet[i] = visitors.y[j];
      sunlit.setX(i, visitors.sunlit[j]);
      placeShadow(i);
    }
    // The sweeper sweeps on, and stops for a walker who comes near or for an emote they join in with.
    sweeper.update(time, feetAt ? { x: feetAt[0], z: feetAt[1] } : null, joined[sweeping] > 0.5);
    placeX[sweeping] = sweeper.x[0];
    placeZ[sweeping] = sweeper.z[0];
    facing[sweeping] = sweeper.facing[0];
    feet[sweeping] = sweeper.y[0];
    sunlit.setX(sweeping, sweeper.sunlit[0]);
    placeShadow(sweeping);
    // The family's youngest waits by their mother and runs at the pigeons now and then, as the last frame left the
    // pigeons; they too stop for an emote they join in with.
    chaser.update(time, feetAt ? { x: feetAt[0], z: feetAt[1] } : null, life.pigeons, { x: sweeper.x[0], z: sweeper.z[0] }, joined[chasing] > 0.5);
    placeX[chasing] = chaser.x[0];
    placeZ[chasing] = chaser.z[0];
    facing[chasing] = chaser.facing[0];
    feet[chasing] = chaser.y[0];
    sunlit.setX(chasing, chaser.sunlit[0]);
    placeShadow(chasing);
    // The ribbons, the birds and the pigeons, which the walker, the visitors walking past, the walker's cat, the paper
    // planes and the child who chases them put up; and the monkeys on the balustrades, which bound off from the walker
    // and the planes, watch the cat, and snatch a treat the walker holds out near them.
    const around = { cat: catNow(onFoot), planes: planesNow(onFoot), child: chaser.passing(), treat: treatNow(onFoot) };
    const passers = visitors.passers();
    const passing = sweeper.passing();
    if (passing) passers.push(passing);
    life.update(time, cameraX, cameraZ, visitorFeet, passers, around);
    monkeys.update(time, cameraX, cameraZ, visitorFeet, around);
    // The fallen leaves, which the walker running through scatters and the sweeper's broom pushes along.
    leaves.update(time, { x: cameraX, z: cameraZ }, visitorFeet, sweeper.broom);
    // The wind bells, which the walker's head knocks jumping under one, and a paper plane flying into one.
    const head = visitorFeet ? { x: visitorFeet.x, y: visitorFeet.y + FIGURE.headHeight, z: visitorFeet.z, radius: FIGURE.headRadius } : null;
    bells.update(time, { head, planes: around.planes });

    for (let i = 0; i < count; i++) {
      // Which visitor this is, from 0: less than 0 for those who stand about. The visitors, the sweeper and the child
      // who chases the pigeons move about, and say how they hold themselves; those who stand about do not.
      const j = i - standing;
      const crowd = j < 0 ? null : i < sweeping ? visitors : i < chasing ? sweeper : chaser;
      const m = i < sweeping ? j : i < chasing ? i - sweeping : i - chasing;
      const x = placeX[i];
      const z = placeZ[i];
      const own = sizes[i];
      const phase = i * 1.7;
      const small = own < 0.8;
      // How far into their walk a visitor is: walking, their body keeps to the way they go.
      const walking = crowd ? crowd.walking[m] : 0;
      // Looking about: slowly from side to side; the mother of the child who chases the pigeons at the child, while
      // they are off. Whoever the view passes near looks at it instead.
      const watching = i === chaser.parent && chaser.away();
      const idle = crowd
        ? crowd.look[m]
        : watching
          ? clamp(wrap(Math.atan2(-(chaser.x[0] - x), -(chaser.z[0] - z)) - facing[i]), -MOST_TURN, MOST_TURN)
          : 0.5 * Math.sin(time * 0.45 + phase * 2.3) + 0.18 * Math.sin(time * 1.3 + phase);
      const dx = lookX - x;
      const dz = lookZ - z;
      const off = Math.hypot(dx, dz);
      const range = i === 0 || i === standing - 1 ? STAFF_NOTICE : NOTICE;
      // Nobody turns to look at a walker who has jumped up onto their head: nothing there to turn to.
      const noticed = (1 - smooth(range * 0.55, range, off)) * (1 - smooth(4, 9, Math.abs(lookY - feet[i] - 1))) * (onFoot ? smooth(0.3, 0.6, off) : 1) * (crowd ? crowd.heed[m] : 1);
      // In the air, someone the middle of the view rests on has nothing beside them to turn to: they look back at the camera.
      const back = onFoot ? 0 : 1 - smooth(MEETS_EYES, LOOKS_PAST, off);
      const toLook = clamp(wrap(Math.atan2(-(dx + (cameraX - lookX) * back), -(dz + (cameraZ - lookZ) * back)) - facing[i]), -MOST_TURN, MOST_TURN);
      turned[i] += (idle + (toLook - idle) * noticed - turned[i]) * settle;
      // The watcher of a round looks straight ahead, wherever the walker is.
      if (i === WATCHER && round !== undefined) turned[i] = 0;

      // Someone the walker has jumped up onto holds still under them (gate.ts has the walker stand on the top of a
      // head at rest): over them and higher than their middle.
      const under = feetAt !== null && Math.hypot(feetAt[0] - x, feetAt[1] - z) < PERSON_RADIUS * own + 0.12 && feetAt[2] > feet[i] + 0.5 * own;
      held[i] += ((under ? 1 : 0) - held[i]) * holdSettle;
      // Breathing: a little taller and thinner, then shorter and wider; harder for a visitor resting on the landing.
      // Swaying. The small ones bounce on their toes, a visitor's child only where the party stops. A visitor walking
      // bobs, rocks and squashes at each step instead (gateVisitors.ts).
      const breath = Math.sin(time * 2.1 + phase) * (1 - held[i]) * (crowd ? crowd.breath[m] * (1 - walking) : 1);
      const squash = crowd ? crowd.squash[m] : 0;
      const tall = 1 + 0.022 * breath - squash;
      const wide = 1 - 0.011 * breath + squash / 2;
      const hop = small ? 0.09 * Math.max(0, Math.sin(time * 3.3 + phase)) ** 2 * (1 - held[i]) * (crowd ? crowd.bounce[m] : 1) : 0;
      const sway = 0.035 * Math.sin(time * 0.9 + phase * 1.3) * (1 - walking);
      const roll = crowd ? crowd.roll[m] : 0;
      const lean = crowd ? crowd.lean[m] : 0;
      const nod = crowd ? crowd.nod[m] : 0;
      // Joining in with the walker's wave, cheer or dance: near them, not under them, a beat behind.
      const near = feetAt !== null && Math.hypot(feetAt[0] - x, feetAt[1] - z) < JOIN_REACH;
      joined[i] += ((emotes && near && held[i] < 0.5 ? 1 : 0) - joined[i]) * joinSettle;
      const join = emotes && joined[i] > 0.001 ? emotes.poseAt(emotes.clock - JOIN_LAG * (1 + (i % 3)), joinPose, true) : stillPose(joinPose);
      const along = joined[i] * own;
      const y = feet[i] + hop + (crowd ? crowd.bob[m] : 0) + join.rise * along;
      // Out of the camera's way: down to nothing where it would cut them open.
      const there = smooth(Math.max(cut * DUCK_TO, own * INSIDE_TO), Math.max(cut * DUCK_FROM, own * INSIDE_FROM), Math.hypot(x - cameraX, feet[i] + 0.6 * own - cameraY, z - cameraZ));
      if (present.getX(i) !== there) {
        present.setX(i, there);
        ducked = true;
      }
      const size = own * there;
      euler.set(-lean - join.lean * joined[i], facing[i] + turned[i] * BODY_FOLLOWS * (1 - walking) + join.yaw * joined[i], roll + sway - join.roll * joined[i]);
      quaternion.setFromEuler(euler);
      const stretch = join.stretch * joined[i];
      matrix.compose(position.set(x, y, z), quaternion, scale.set(size * (wide - stretch / 2), size * (tall + stretch), size * (wide - stretch / 2)));
      bodies.setMatrixAt(i, matrix);
      if (crowd === visitors && j === visitors.guide) {
        // The guide's flag: held up at their side, waved a little as they talk to the group.
        flagTurn.copy(quaternion).multiply(flagWave.setFromAxisAngle(flagAxis, -0.1 * (1 - walking) * Math.sin(time * 1.7)));
        flagPole.setMatrixAt(0, matrix.compose(position.set(x, y, z), flagTurn, scale.setScalar(size)));
        flagPole.instanceMatrix.needsUpdate = true;
        poleUp.set(0, 1, 0).applyQuaternion(flagTurn);
        poleTop.set(FLAG.x, FLAG.top, FLAG.z).applyQuaternion(flagTurn).multiplyScalar(size).add(position);
        // The guide's own going, which the pennant streams back from.
        const going = visitors.speed[j];
        flyPennant(time, size, -Math.sin(facing[i]) * going, -Math.cos(facing[i]) * going);
      }
      if (i === sweeping) {
        // The broom, held against their right side as their body turns and bobs, its twigs where the sweeper has them
        // (and drawn in toward their feet as they shrink out of the camera's way).
        // Far off it is too thin to see, and not laid out.
        broom.mesh.visible = Math.hypot(x - cameraX, z - cameraZ) < BROOM_SEEN;
        if (broom.mesh.visible) {
          hand.set(SWEEPER_HAND.x, SWEEPER_HAND.y, SWEEPER_HAND.z).multiplyScalar(size).applyQuaternion(quaternion).add(position);
          broomTips.set(x + (sweeper.tips.x - x) * there, feet[i] + (sweeper.tips.y - feet[i]) * there, z + (sweeper.tips.z - z) * there);
          broom.lay(broomTips, hand, sweeper.face, sweeper.drag, size, feet[i]);
        }
      }
      // The head rides on the body as it sways.
      // A visitor's head tips with their body as they lean, by half as much again, and rocks with it a little less, as
      // the walker's does (sim/walk/walker.ts).
      headOffset.set(0, FIGURE.headHeight * size * (tall + stretch), 0).applyQuaternion(quaternion);
      const headX = x + headOffset.x;
      const headY = y + headOffset.y;
      const headZ = z + headOffset.z;
      headTurn.setFromEuler(headEuler.set(-nod - lean * 0.5 - join.headNod * joined[i], facing[i] + turned[i] + join.yaw * joined[i], roll * 0.6 - join.headRoll * joined[i]));
      matrix.compose(position.set(headX, headY, headZ), headTurn, scale.setScalar(size));
      heads.setMatrixAt(i, matrix);
      if (crowd === visitors && capOf[j] >= 0) caps.setMatrixAt(capOf[j], matrix);
      if (i === sweeping) hat.setMatrixAt(0, matrix);
      // The eyes: two dots pressed flat on the front of the head, which close for a moment every few seconds.
      const every = 3.1 + 2.6 * ((i * 0.618) % 1);
      const since = (time + phase * 1.9) % every;
      const open = since < 0.14 ? Math.max(0.1, Math.abs(since / 0.07 - 1)) : 1;
      for (const side of [-1, 1]) {
        const ex = (side * FIGURE.eyeSpacing) / 2;
        const ey = FIGURE.eyeRaise;
        eyeOffset.set(ex, ey, -Math.sqrt(FIGURE.headRadius ** 2 - ex * ex - ey * ey) + 0.004);
        eyeTurn.setFromUnitVectors(toward, outward.copy(eyeOffset).normalize()).premultiply(headTurn);
        eyeOffset.multiplyScalar(size).applyQuaternion(headTurn);
        matrix.compose(position.set(headX + eyeOffset.x, headY + eyeOffset.y, headZ + eyeOffset.z), eyeTurn, scale.set(size, size * open, size * 0.4));
        eyes.setMatrixAt(i * 2 + (side < 0 ? 0 : 1), matrix);
      }
    }
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    eyes.instanceMatrix.needsUpdate = true;
    caps.instanceMatrix.needsUpdate = true;
    hat.instanceMatrix.needsUpdate = true;
    shadows.instanceMatrix.needsUpdate = true;
    sunlit.needsUpdate = true;
    if (ducked) present.needsUpdate = true;
  }

  return {
    group,
    treeSway: createTreeSway(life.clock),
    shade(collision, ceiling) {
      // The colour shade takes on under the sky, against ground in full sun (as the walker's shadow has it).
      const { sun, ambient } = options;
      const direct = sun.intensity * Math.max(0, options.toLight.y);
      const sky = [ambient.color.r * ambient.intensity, ambient.color.g * ambient.intensity, ambient.color.b * ambient.intensity];
      shadeTint.value.setRGB(sky[0] / Math.max(1e-4, sky[0] + sun.color.r * direct), sky[1] / Math.max(1e-4, sky[1] + sun.color.g * direct), sky[2] / Math.max(1e-4, sky[2] + sun.color.b * direct));
      const centre = new THREE.Vector3();
      PEOPLE.forEach((person, i) => {
        if (underRoof(person.x, person.z)) return;
        const [x, z] = toWorld(person.x, person.z);
        sunlit.setX(i, sunlightAt(collision, centre.set(x, feet[i] + 0.7 * person.size, z), options.toLight, 1, ceiling));
      });
      sunlit.needsUpdate = true;
      // And along the visitors' round, for them to take as they pass.
      const along = visitors.sunPoints().map((point) => {
        const [x, z] = toWorld(point.x, point.z);
        return sunlightAt(collision, centre.set(x, point.y, z), options.toLight, 1, ceiling);
      });
      visitors.light(Float32Array.from(along));
      // And over the corner the sweeper works.
      const swept = sweeper.sunPoints().map((point) => {
        const [x, z] = toWorld(point.x, point.z);
        return sunlightAt(collision, centre.set(x, point.y, z), options.toLight, 1, ceiling);
      });
      sweeper.light(Float32Array.from(swept));
      // And over where the child runs after the pigeons.
      const chased = chaser.sunPoints().map((point) => {
        const [x, z] = toWorld(point.x, point.z);
        return sunlightAt(collision, centre.set(x, point.y, z), options.toLight, 1, ceiling);
      });
      chaser.light(Float32Array.from(chased));
      life.shade(collision, ceiling);
      falls.shade(collision);
    },
    update,
    lightIncense() {
      censer.light();
    },
    dispose() {
      group.removeFromParent();
      for (const item of owned) item.dispose();
    },
  };
}

/**
 * What the people's shadow sheets are drawn with. A sheet runs across the feet from -0.5 to 0.5 and from
 * its back (0) to its far end (1), away from the light; `along` is how many metres a shadow runs along
 * the ground for each metre of height, `reach` how far the sheet reaches past the feet at a figure's
 * full size. The ground under the sheet is multiplied by its colour: white leaves it as it is.
 */
function createShadowMaterial(along: number, reach: number, shadeTint: THREE.Node<"color">): THREE.MeshBasicNodeMaterial {
  const material = createMultiplyMaterial();

  // Metres on the ground at a figure's full size: across the feet, and away from the light from the feet. Read
  // from the sheet's own corners: each person's sheet is one copy of it, placed and stretched for them.
  const point = vec2(positionGeometry.x.mul(SHADOW_WIDTH), positionGeometry.y.mul(reach + SHADOW_BEHIND).sub(SHADOW_BEHIND));
  // The cone's shadow: from its round base at the feet to where its neck meets the head, a capsule that narrows.
  const neckHeight = FIGURE.headHeight - FIGURE.headRadius * 0.9;
  const neckRadius = FIGURE.bodyRadius * (1 - neckHeight / FIGURE.bodyHeight);
  const span = Math.max(0.01, along * neckHeight);
  const b = Math.min(0.99, Math.max(-0.99, (FIGURE.bodyRadius - neckRadius) / span));
  const a = Math.sqrt(1 - b * b);
  const cone = Fn(() => {
    const q = vec2(abs(point.x), point.y);
    const k = dot(q, vec2(-b, a));
    const toBase = length(q).sub(FIGURE.bodyRadius);
    const toNeck = length(q.sub(vec2(0, span))).sub(neckRadius);
    const toSide = dot(q, vec2(a, b)).sub(FIGURE.bodyRadius);
    return select(k.lessThan(0), toBase, select(k.greaterThan(a * span), toNeck, toSide));
  })();
  // The head's shadow: a ball's, an ellipse stretched away from the light.
  const high = 1 / Math.sqrt(1 + along * along);
  const head = length(point.sub(vec2(0, along * FIGURE.headHeight)).div(vec2(FIGURE.headRadius, FIGURE.headRadius / high)))
    .sub(1)
    .mul(FIGURE.headRadius);
  const edge = mix(float(0.025), float(0.09), point.y.div(reach).clamp(0, 1));
  const present = attribute<"float">("present", "float");
  const cast = float(1).sub(smoothstep(edge.negate(), edge, cone.min(head))).mul(attribute<"float">("sunlit", "float")).mul(present);
  // Where little light gets in, right under them.
  const contact = float(1).sub(smoothstep(0.0, 0.48, length(point))).pow(1.6).mul(CONTACT).mul(present);
  material.colorNode = mix(vec3(1, 1, 1), shadeTint, cast).mul(mix(float(1), float(0.55), contact));
  return material;
}

