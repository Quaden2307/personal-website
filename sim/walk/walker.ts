/**
 * The walker on screen: one of the little cone-and-ball people (figure.ts),
 * in a colour of their own, who bobs and waddles from foot to foot as they
 * walk, leans into a run, breathes while standing still, stretches going up
 * in a jump and squashes as they land, and gives a little jump for joy when
 * something good happens. They play Roblox's chat emotes too (emotes.ts): a
 * wave, a point, a cheer, a laugh and three dances. With the camera very close they fade away, and
 * seen through their own eyes they are not drawn at all; their shadow still
 * is. A tool taken out of the backpack (backpack.ts) they hold out in front of
 * them in a hand of their own, as a Roblox character holds one out: a paper
 * plane, which they throw with a flick, the ticket, which they hold up to
 * show, or a treat, which they bring up to their mouth to take a bite (treats.ts),
 * nodding into it. As in Roblox the tool never fades with them, so through their eyes it
 * is still there, low in the view on the right. They wear what their player
 * chose for them, as a Roblox avatar does (avatar.ts): a hat (hats.ts), a face
 * painted on the front of the head (faces.ts), a skin tone and a shirt colour.
 * Reset, they fall apart as a Roblox character does (wreck.ts): the head and
 * the hat come off into the world as pieces of their own and the body lies
 * where it toppled, each piece with a shadow of its own (wreckShadows.ts).
 * Back at the start they stand inside a ForceField for a while, as a Roblox
 * character does after spawning: a glow over them, brightest round their
 * edges, with bands of light climbing them.
 *
 * Their shadow is drawn by hand on the ground under them. The scenery's sun
 * draws shadows far too coarsely for something a metre tall, so the walker's
 * is worked out on a sheet laid on the ground at their feet: the shapes a
 * cone and a ball cast along the ground away from the sun, sharp at the feet
 * and softer at the head, and a soft dark patch right under them where little
 * light gets in. The cast part fades in the shade of rock (worked out the way
 * the vehicles' is, sim/flight/lighting.ts), where there is no sun to block. A
 * hat adds its own: the round shadow of its brim, and its crown's.
 * The sheet darkens the ground by multiplying it, toward the colour that
 * shade takes on under the sky, so it looks like the scenery's own shadows.
 */
import * as THREE from "three/webgpu";
import { abs, dot, float, Fn, length, materialColor, mix, normalView, positionLocal, positionViewDirection, positionWorld, select, sin, smoothstep, sqrt, uniform, vec2, vec3 } from "three/tsl";
import type { CollisionField, WalkLight, WalkToPlane, WalkTreat } from "../core/types";
import { sunlightAt } from "../flight/lighting";
import { colourOf, DEFAULT_AVATAR, SHIRT_COLOURS, SKIN_TONES, type Avatar, type FaceId } from "./avatar";
import type { ToolId } from "./backpack";
import { EmoteTrack, stillPose, type Emote, type EmotePose } from "./emotes";
import { drawFace, FACE_BOX } from "./faces";
import { createFigure, FIGURE, type FigureColours } from "./figure";
import { createHat, type Hat } from "./hats";
import { WALK } from "./motion";
import { IncenseSmoke } from "./incenseSmoke";
import type { WreckPose } from "./wreck";
import { WreckShadows } from "./wreckShadows";
import { createIncenseModel, createKiteReelModel, createPaperPlaneGeometry, createSweetPotatoModel, createTanghuluModel, createTicketModel, INCENSE_STICK, KITE_REEL, PAPER_COLOUR, PAPER_ROUGHNESS, TANGHULU } from "./toolModels";
import { BITE, raisedAt, TREAT_HAND, TREATS, type HeldTreat } from "./treats";

/** The walker's colours: a red body and a cream head, so they stand out among the people on the plaza. */
export const WALKER_COLOURS: FigureColours = { body: 0xd4503a, head: 0xf5e6d0 };

/** Where the walker is drawn this frame. */
export interface WalkerPose {
  /** The feet (m). */
  x: number;
  y: number;
  z: number;
  /** Radians: 0 faces north, positive turns left. */
  heading: number;
  /** Metres walked so far, which the steps follow. */
  stride: number;
  /** Height of what they stand on (m): below the feet in a jump. The floor, or the top of something standing on it. */
  ground: number;
  /** Their upward speed (m/s), and whether their feet are off the floor. */
  vy: number;
  aloft: boolean;
}

/** Metres from one footfall to the next: short steps at a stroll, longer ones the faster the walker goes. */
const STEP_LENGTH = 0.5;
const STEP_STRETCH = 0.09;
/** How high the body rises between footfalls (m), how far it rocks from side to side, and how far it leans into a run (radians). */
const BOB = 0.045;
const WADDLE = 0.075;
const LEAN = 0.1;
/** How much the body squashes as each foot lands, as a share of its height. */
const SQUASH = 0.035;
/** Turning on the spot steps round too: metres of stride per radian turned. */
const TURN_STRIDE = 0.22;
/** Speed (m/s) at which the walk is in full swing. */
const FULL_SWING = 1.2;
/** A footfall counts for its sound only with the walk at least this far into its swing (0 to 1): not a shuffle round on the spot. */
const FOOTFALL_SWING = 0.3;
/** A jump for joy: how high the feet leave the ground (m), how long it lasts (s), and how much taller the body stretches going up and squashes coming down. */
const HOP_HEIGHT = 0.3;
const HOP_TIME = 0.42;
const HOP_STRETCH = 0.1;
/** A real jump: how much taller the body stretches leaving the ground, how much it squashes on landing, and how quickly that squash springs back (s). */
const JUMP_STRETCH = 0.1;
const LAND_SQUASH = 0.2;
const LAND_TIME = 0.09;
/**
 * Sitting on a seat: how much shorter the body settles (a share of its height, some of it going into its width), how
 * far it leans back (radians), how much of a landing's squash it plops down with as it arrives, and the time scale of
 * settling in and of getting up again (s).
 */
const SIT = { settle: 0.07, lean: 0.07, plop: 0.55, ease: 0.08 } as const;
/**
 * Shaking the head, as Roblox's Click to Move has the character do where a click has no way to it: this far each way
 * (radians), this many times a second, for this long (s), dying away.
 */
const SHAKE = { turn: 0.5, often: 3.2, time: 0.8 } as const;

/** How fast a propeller on the walker's hat turns (radians a second): by itself, more for each m/s they go, and more in the air. */
const PROPELLER_IDLE = 2.5;
const PROPELLER_PACE = 3;
const PROPELLER_AIR = 14;
/** The canvas a face is painted on (pixels), as wide and tall as FACE_BOX is in degrees, and how far out from the head it lies (m). */
const FACE_PIXELS = { width: 512, height: Math.round((512 * FACE_BOX.height) / FACE_BOX.width) } as const;
const FACE_LIFT = 0.0015;
const DEGREE = Math.PI / 180;

/** The shadow sheet: how far it sits above the ground (m), and its size across and behind the feet. */
const SHADOW_LIFT = 0.02;
const SHADOW_WIDTH = 1.3;
const SHADOW_BEHIND = 0.55;
/** The cast shadow is not drawn with the sun lower than this (sine of its height): it would stretch too far to be right on uneven ground. */
const LOWEST_SUN = 0.12;
/** How dark the soft patch right under the feet is, 0 to 1. */
const CONTACT = 0.42;
/** How quickly the cast shadow fades in and out of the scenery's shade (s). */
const SHADE_TIME = 0.15;
/**
 * The shadow is drawn no further than the floor goes on, so that at the edge of a terrace none of it hangs in the
 * air beyond. The floor is looked at every SHADOW_STEP metres away from the feet; a stretch without floor no
 * longer than SHADOW_GAP is something standing on it; and the shadow may lie SHADOW_PAST beyond the last floor
 * the walker could stand on, where the paving usually goes on a little to a wall or a balustrade.
 */
const SHADOW_STEP = 0.4;
const SHADOW_GAP = 1.5;
const SHADOW_PAST = 0.8;
/**
 * Up on something that stands on the floor (a lantern, a table), or jumping over it, the walker is over no floor,
 * and their shadow lies on the floor round it instead: looked for this far off on every side (m), nearest first.
 */
const ROUND_FAR = [0.6, 0.9, 1.2, 1.5] as const;
const ROUND: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const);
/** Showing no more than this the walker is not drawn at all (their opacity, 0 to 1), and their fading in or out is not eased: Roblox's 95% see-through. */
const UNSEEN = 0.05;
/** The fastest the walker fades in or out as the camera comes and goes: this share of the whole a second. Roblox's. */
const FADE_RATE = 2.8;

/**
 * Where the walker holds a tool, in their own frame (m, facing -Z): out in front of them at chest height on their
 * right, as a Roblox character holds one out. Their hand is a ball this big.
 */
const HOLD = { x: 0.24, y: 0.6, z: -0.2 } as const;
const HAND_RADIUS = 0.055;
/**
 * Seen through the walker's own eyes a tool is held further out, low on the right of the view, as a tool is in
 * Roblox's first person: about a third of the way from the middle of the view to its right edge and half way down,
 * wherever that edge is. So where depends on how wide the view is, as the tangent of half its width (`wide`): in a
 * view as wide as a computer's window or wider, as HOLD_EYES_WIDE says; in one as narrow as a phone's held upright,
 * as HOLD_EYES_NARROW says, nearer the middle so that it is still in sight, and a little further off so that it
 * takes up less of the view; in between, in proportion. Each gives where the middle of the paper plane is from the
 * eyes (m), and how far it is turned in toward the middle of the view (radians, to the left), so that it points up
 * the view to about the middle, where it will be thrown.
 */
const HOLD_EYES_WIDE = { wide: 1.25, x: 0.3, y: -0.25, z: -0.7, turn: 0.5 } as const;
const HOLD_EYES_NARROW = { wide: 0.4, x: 0.12, y: -0.3, z: -0.85, turn: 0.6 } as const;
/** Where the hand holds the ticket up to show it: in front of the face, a little to the right. */
const SHOW_AT = { x: 0.12, y: 0.98, z: -0.36 } as const;
/**
 * Where the hand holds up the sticks of an offering of incense (`offer`): in the middle, in front of the face, the
 * sticks standing up before the eyes, as incense is raised level with the brows to bow with it; their smoke then
 * rises over the head, where it shows from behind. Through the walker's own eyes, low in the middle of the view.
 * Raising them takes OFFER_RAISE and lowering the hand again once they are planted OFFER_LOWER (s).
 */
const OFFER_AT = { x: 0, y: 0.86, z: -0.34 } as const;
const OFFER_EYES = { x: 0.04, y: 0.6, z: -0.62 } as const;
const OFFER_RAISE = 0.3;
const OFFER_LOWER = 0.25;
/** Showing the ticket: how long it is held up, and how long raising it and lowering it again take (s). */
const SHOW_TIME = 1.4;
const SHOW_RAISE = 0.18;
/** A throw: how long the flick of the hand takes (s), how far it draws back and then goes forward (m), and how far the body leans into it (radians). */
const THROW_TIME = 0.3;
const THROW_BACK = 0.07;
const THROW_REACH = 0.2;
const THROW_LEAN = 0.12;
/** How long after a throw the next paper plane is in the hand (s), and how long it takes to unfold into view. */
export const RELOAD_TIME = 0.6;
const RELOAD_GROW = 0.12;
/**
 * Where a held paper plane sits on the hand, and how far its nose is tipped up (radians). Through the walker's own
 * eyes it is also turned in toward the middle of the view (HOLD_EYES_WIDE), tipped up a little further and banked
 * with its right wing up, all toward the eyes, so that they see it from above and from its left side: the top of
 * both wings, the fold down its middle and the keel under it, the dart it is. Seen from straight behind, as it
 * would be held pointing the way the walker faces or away from the eyes, it shows only as a pale wedge.
 */
const PLANE_ON_HAND = { y: HAND_RADIUS + 0.012, z: 0.02, tilt: 0.12, tiltEyes: 0.25, bankEyes: 0.5 } as const;
/** Where the kite's reel sits on the hand: its spool beside the hand toward the walker's middle, the hand on the end of its axle. */
const REEL_ON_HAND = { x: -0.06, y: 0.005, z: -0.01 } as const;
/**
 * A bite of a treat (treats.ts): the hand brings it up in front of the face, tipped back toward it by `tilt` radians,
 * until the bite point (the top of what is left of it) is at the mouth, `mouth` (m, the walker's frame), low on the
 * front of the head, a little right of the middle; through the walker's own eyes, to `mouthEyes`, low in the middle of
 * the view and close. The head nods into the bite by `nod` radians and comes back over `nodTime` (s), then chews: small
 * nods `chew` radians deep every `chewTime` until the treat goes back down.
 */
const EAT = {
  mouth: { x: 0.03, y: FIGURE.headHeight - 0.08, z: -FIGURE.headRadius + 0.01 },
  mouthEyes: { x: 0.01, y: FIGURE.headHeight - 0.13, z: -0.3 },
  tilt: 0.35,
  tiltEyes: 0.45,
  nod: 0.14,
  nodTime: 0.2,
  chew: 0.035,
  chewTime: 0.16,
} as const;
/**
 * The head turned to watch something (`watch`, the kite): at most this far round either side of the way the body
 * faces and this far up or down (radians), easing there by 1/e every LOOK_EASE seconds.
 */
const LOOK = { round: 1.0, up: 0.55, down: 0.25 } as const;
const LOOK_EASE = 0.3;

/**
 * The ForceField: its shells are this much larger than the cone and the head, it shows in this colour, and it comes
 * up over SHIELD_RISE and goes over SHIELD_FADE (s), as the last of its time runs out.
 */
const SHIELD_SIZE = 1.13;
const SHIELD_COLOUR = new THREE.Color(0.42, 0.74, 1);
const SHIELD_RISE = 0.15;
const SHIELD_FADE = 0.6;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstepJs(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

type Floor = WalkToPlane["floor"];

export class Walker {
  readonly object = new THREE.Group();

  private readonly figure = createFigure(WALKER_COLOURS);
  private readonly shadow: THREE.Mesh;
  private readonly shadowGeometry: THREE.BufferGeometry;
  private readonly shadowMaterial: THREE.MeshBasicNodeMaterial;
  /** Metres along the ground away from the sun for each metre of height above it (1 / tan of the sun's height). */
  private readonly along = uniform(1);
  /** The length of the sheet behind the feet (m). */
  private readonly reach = uniform(2);
  /** How much of the sun reaches the walker, 0 to 1. */
  private readonly sunlit = uniform(1);
  /** How high the head's centre is above the feet this frame (m), so its shadow bobs with it. */
  private readonly headHeight = uniform(FIGURE.headHeight);
  /** How high the feet are off the ground this frame (m), in a jump: the shadow moves away from them and the dark under them goes. */
  private readonly lifted = uniform(0);
  /** How far from the feet, away from the sun, the ground to lay the shadow on goes (m). */
  private readonly floorEnd = uniform(1000);
  /** The colour shade takes on under the sky, relative to ground in full sun. */
  private readonly shadeTint = uniform(new THREE.Color(0.42, 0.46, 0.56));
  /** How the spot the walker stands on is lit beyond the sun and the sky (`light`): the share of the sky's light that reaches them, and the light from every side that they give back in their own colour. */
  private readonly skyShare = uniform(1);
  private readonly glow = uniform(new THREE.Color(0, 0, 0));
  /** The hat's shadow (HatShadow in hats.ts): its brim's radius and height over the middle of the head, and its crown's r0, h0, r1, h1. A radius of -1 is none. */
  private readonly hatBrim = uniform(new THREE.Vector2(-1, 0));
  private readonly hatCrown = uniform(new THREE.Vector4(-1, 0, -1, 0));
  /** What the walker wears (avatar.ts), the hat on their head, and the face painted on it (made the first time a face other than the dots is worn). */
  private worn: Avatar = { ...DEFAULT_AVATAR };
  private hat: Hat | null = null;
  private face: { mesh: THREE.Mesh; context: CanvasRenderingContext2D; texture: THREE.CanvasTexture; owned: { dispose(): void }[] } | null = null;

  private sun: THREE.DirectionalLight | null = null;
  private sky: THREE.HemisphereLight | null = null;
  private readonly toSun = new THREE.Vector3(0.3, 0.7, 0.4).normalize();
  private readonly centre = new THREE.Vector3();
  // Scratch vectors, so that a frame allocates nothing.
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly away = new THREE.Vector3();
  private readonly across = new THREE.Vector3();
  private readonly origin = new THREE.Vector3();
  private readonly colour = new THREE.Color();
  private lastStride: number | null = null;
  private lastHeading = 0;
  private turnStride = 0;
  /** How far through their steps the walker is (radians): one footfall every π. */
  private phase = 0;
  /** How many times a drawn foot has come down on the ground while walking, for the sound of each step. */
  private footfallCount = 0;
  private pace = 0;
  private swing = 0;
  private time = 0;
  private shade = 1;
  private shadeKnown = false;
  /** Seconds into a jump for joy, or null on the ground. */
  private hopping: number | null = null;
  /** Seconds into a shake of the head, or null. */
  private shaking: number | null = null;
  /** The emotes played over the last moments, and where they have the figure now. */
  private readonly emotes = new EmoteTrack();
  private readonly emoted = stillPose();
  /** The feet were off the floor last frame, and how much of the squash of landing is left, 1 to 0. */
  private wasAloft = false;
  private landing = 0;
  /** The walker is sitting on a seat (`seated`), and how far they have settled into it, 0 to 1. */
  private sitting = false;
  private sat = 0;
  /** The figure's materials, to fade it with, how much of it shows now, 0 to 1, and how much it is asked to. */
  private readonly materials: THREE.Material[] = [];
  private shown = 1;
  private wanted = 1;
  /** The hand that holds a tool, which fades with the walker, and the tools it can hold, which do not (`hold`). */
  private readonly hand: THREE.Mesh;
  private readonly tools = new THREE.Group();
  private readonly heldPlane: THREE.Mesh;
  private readonly heldTicket: THREE.Group;
  private readonly heldIncense: THREE.Group;
  /** The kite's reel, and its spool, which turns as the line runs off it or onto it. */
  private readonly heldReel: THREE.Group;
  private readonly reelSpool: THREE.Group;
  /** The treats (treats.ts): the tanghulu and its hawthorns, and the sweet potato, cut down as it is eaten. */
  private readonly heldTanghulu: THREE.Group;
  private readonly hawthorns: THREE.Mesh[];
  private readonly heldPotato: { model: THREE.Group; bitten(left: number): void; top(left: number): number };
  /** The treat held: bites left, and seconds into the bite under way (null with none), as `eat` last said. */
  private treatLeft = 0;
  private biteSince: number | null = null;
  /** How far the head is nodded into a bite now (radians). */
  private biteNod = 0;
  private readonly mouthAt = new THREE.Vector3();
  private readonly toolsOwned: { dispose(): void }[] = [];
  /** What the head turns to watch, if anything (`watch`), and how far round and up it is turned (radians). */
  private watching = false;
  private readonly watchAt = new THREE.Vector3();
  private lookRound = 0;
  private lookUp = 0;
  private holding: ToolId | null = null;
  /** Seconds since sticks of incense were raised to offer (`offer`), or null with none in the hand; and seconds since the last were planted. */
  private offering: number | null = null;
  private sincePlanted = Infinity;
  /** The smoke off the sticks' tips, and where the tips are: in the tools' own frame, and in the world this frame. */
  private readonly smoke = new IncenseSmoke(3);
  private readonly tipsHeld: THREE.Vector3[] = [];
  private readonly tips = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  /** The tools are drawn this frame only to be made ready (`unready`). */
  private warmingTools = false;
  /** Seconds since the last throw (the flick, then the next plane coming into the hand), and into showing the ticket, or null. */
  private sinceThrow = Infinity;
  private showing: number | null = null;
  private readonly handLocal = new THREE.Vector3();
  private readonly showAt = new THREE.Vector3(SHOW_AT.x, SHOW_AT.y, SHOW_AT.z);
  private readonly offerAt = new THREE.Vector3(OFFER_AT.x, OFFER_AT.y, OFFER_AT.z);
  private readonly offerEyes = new THREE.Vector3(OFFER_EYES.x, OFFER_EYES.y, OFFER_EYES.z);
  /** Where the hand holds a tool through the walker's own eyes, and how far a paper plane in it is turned in, for a view as wide as `viewWide` (`viewWidth`). */
  private readonly eyesHold = new THREE.Vector3();
  private eyesTurn = 0;
  private viewWide = Number.NaN;
  private readonly toolMatrix = new THREE.Matrix4();
  private readonly offsetMatrix = new THREE.Matrix4();
  private readonly unitScale = new THREE.Vector3(1, 1, 1);
  private readonly offsetScale = new THREE.Vector3();
  /**
   * The hand and the tools not yet drawn once. Until they all have been, they are drawn shrunk to nothing while
   * nothing is held, so that the renderer makes their shaders as the visit starts and not as the first is taken out.
   */
  private readonly unready = new Set<THREE.Object3D>();
  /** The walker is in pieces (`fallApart`), the shadows of the pieces, and the hat that came off their head, if any. */
  private wrecked = false;
  private readonly wreckShadows: WreckShadows;
  private hatOff: Hat | null = null;
  /** How far the bottom of the hat worn is above the middle of the head (m): what it lands on, come off. */
  private hatLowest = 0;
  /** The ForceField (`shield`): how strongly it shows (0 to 1), the clock its light moves by, and its shells. */
  private readonly shieldShown = uniform(0);
  private readonly shieldClock = uniform(0);
  private readonly shieldMaterial: THREE.MeshBasicNodeMaterial;
  private readonly shieldParts: THREE.Mesh[] = [];
  /** Seconds since the ForceField came up. */
  private shieldAge = 0;
  /** Drawn but not yet shown once, so that the renderer makes their shaders as the visit starts: the ForceField's shells and the pieces' shadows. */
  private readonly warming = new Set<THREE.Object3D>();

  constructor(
    scene: THREE.Scene,
    private readonly collision: CollisionField | undefined,
    /** Nothing in the world stands higher than this (m): the search for shade stops above it. */
    private readonly ceiling: number,
  ) {
    this.object.name = "walker and shadow";
    // A world finds the walker by this name to have its people look at them: the figure itself, which stands
    // where the walker stands and is hidden (`visible`) while the view is through their eyes. Its `userData.emote`
    // names the emote playing, and `userData.emotes` is the walker's EmoteTrack (emotes.ts), for people to join in.
    this.figure.object.name = "walker";
    this.figure.object.rotation.order = "YXZ";
    this.object.add(this.figure.object);
    // The hand is part of the figure, in the head's colour, and fades and hides with it as an arm would in Roblox.
    this.hand = new THREE.Mesh(new THREE.SphereGeometry(HAND_RADIUS, 20, 14), new THREE.MeshStandardNodeMaterial({ color: WALKER_COLOURS.head, roughness: 0.6, metalness: 0 }));
    // Found by this name by the world, which may take a treat from it (treats.ts TREAT_HAND, `holdOut`).
    this.hand.name = TREAT_HAND;
    this.hand.visible = false;
    this.hand.receiveShadow = true;
    this.figure.object.add(this.hand);
    // The ForceField's shells, over the cone and the head, which fade with the figure.
    this.shieldMaterial = this.createShieldMaterial();
    const shellHeight = FIGURE.bodyHeight * SHIELD_SIZE;
    const shellCone = new THREE.ConeGeometry(FIGURE.bodyRadius * SHIELD_SIZE, shellHeight, 40, 1);
    shellCone.translate(0, shellHeight / 2 - 0.03, 0);
    const shellHead = new THREE.SphereGeometry(FIGURE.headRadius * SHIELD_SIZE, 32, 20);
    const bodyShell = new THREE.Mesh(shellCone, this.shieldMaterial);
    const headShell = new THREE.Mesh(shellHead, this.shieldMaterial);
    bodyShell.name = "walker forcefield";
    headShell.name = "walker forcefield";
    this.figure.object.add(bodyShell);
    this.figure.head.add(headShell);
    for (const shell of [bodyShell, headShell]) {
      shell.castShadow = false;
      shell.receiveShadow = false;
      shell.renderOrder = 2;
      this.shieldParts.push(shell);
    }
    // The figure can fade (see `fade`). Its materials are see-through kinds from the start, at full strength,
    // so that the first fade does not have the renderer build new shaders for them in the middle of a zoom.
    this.figure.object.traverse((part) => {
      const material = (part as THREE.Mesh).material as THREE.Material | undefined;
      if (material) this.fadeWith(material);
    });

    // The tools are drawn beside the figure rather than in it, so that they never fade with it (Roblox's
    // TransparencyController leaves out whatever is part of a tool). They take the light of the spot all the same.
    const paper = new THREE.MeshStandardNodeMaterial({ color: PAPER_COLOUR, roughness: PAPER_ROUGHNESS, metalness: 0, side: THREE.DoubleSide, vertexColors: true });
    const planeGeometry = createPaperPlaneGeometry();
    this.toolsOwned.push(paper, planeGeometry);
    this.heldPlane = new THREE.Mesh(planeGeometry, paper);
    this.heldPlane.name = "held paper plane";
    this.heldPlane.position.set(0, PLANE_ON_HAND.y, PLANE_ON_HAND.z);
    // Banked, tipped up, then turned.
    this.heldPlane.rotation.order = "YXZ";
    this.heldPlane.rotation.x = PLANE_ON_HAND.tilt;
    this.viewWidth(HOLD_EYES_WIDE.wide);
    this.heldTicket = createTicketModel(this.toolsOwned);
    this.heldTicket.position.set(0, HAND_RADIUS + 0.03, -0.01);
    // The sticks' feet just below the middle of the hand, so that it closes round their stems.
    this.heldIncense = createIncenseModel(this.toolsOwned);
    this.heldIncense.position.set(0, -0.035, -0.012);
    // Each stick's tip in the tools' frame: the sticks fan out from their feet (toolModels.ts).
    const { length, apart, fan } = INCENSE_STICK;
    for (const side of [-1, 0, 1]) {
      this.tipsHeld.push(this.heldIncense.position.clone().add(new THREE.Vector3(side * apart + length * Math.sin(side * fan), length * Math.cos(fan * side), 0)));
    }
    this.tools.name = "walker tools";
    this.tools.matrixAutoUpdate = false;
    this.tools.visible = false;
    const { reel, spool } = createKiteReelModel(this.toolsOwned);
    this.heldReel = reel;
    this.reelSpool = spool;
    this.heldReel.position.set(REEL_ON_HAND.x, REEL_ON_HAND.y, REEL_ON_HAND.z);
    const tanghulu = createTanghuluModel(this.toolsOwned);
    this.heldTanghulu = tanghulu.model;
    this.hawthorns = tanghulu.berries;
    this.heldPotato = createSweetPotatoModel(this.toolsOwned, TREATS.sweetPotato.bites);
    // Each treat turns about the hand as it is brought up to the mouth: about the origin of its own group.
    this.heldTanghulu.rotation.order = "YXZ";
    this.heldPotato.model.rotation.order = "YXZ";
    this.tools.add(this.heldPlane, this.heldTicket, this.heldIncense, this.heldReel, this.heldTanghulu, this.heldPotato.model);
    this.tools.traverse((part) => {
      const lit = (part as THREE.Mesh).material as THREE.MeshStandardNodeMaterial | undefined;
      if (!lit?.isMeshStandardNodeMaterial) return;
      lit.aoNode = this.skyShare;
      lit.emissiveNode = materialColor.mul(this.glow);
      (part as THREE.Mesh).receiveShadow = true;
    });
    this.object.add(this.tools);
    const sticks: THREE.Object3D[] = [];
    this.heldIncense.traverse((part) => {
      if ((part as THREE.Mesh).isMesh) sticks.push(part);
    });
    this.object.add(this.smoke.mesh);
    const reelParts: THREE.Object3D[] = [];
    this.heldReel.traverse((part) => {
      if ((part as THREE.Mesh).isMesh) reelParts.push(part);
    });
    const treatParts: THREE.Object3D[] = [];
    for (const treat of [this.heldTanghulu, this.heldPotato.model]) {
      treat.traverse((part) => {
        if ((part as THREE.Mesh).isMesh) treatParts.push(part);
      });
    }
    for (const part of [this.hand, this.heldPlane, ...this.heldTicket.children, ...sticks, ...reelParts, ...treatParts, this.smoke.mesh]) {
      this.unready.add(part);
      part.onAfterRender = () => {
        this.unready.delete(part);
        // Back to the do-nothing callback every object inherits.
        Reflect.deleteProperty(part, "onAfterRender");
      };
    }

    scene.traverse((object) => {
      // The world's sun is on the default layer. A vehicle's own sun, on a layer of its own (sim/flight/lighting.ts), is not it.
      if (!this.sun && (object as THREE.DirectionalLight).isDirectionalLight && object.layers.isEnabled(0)) this.sun = object as THREE.DirectionalLight;
      if (!this.sky && (object as THREE.HemisphereLight).isHemisphereLight) this.sky = object as THREE.HemisphereLight;
    });

    this.shadowGeometry = new THREE.PlaneGeometry(1, 1);
    // Across the feet from -0.5 to 0.5, and from the back of the sheet (0) to its far end (1), away from the sun.
    this.shadowGeometry.translate(0, 0.5, 0);
    this.shadowMaterial = this.createShadowMaterial();
    this.shadow = new THREE.Mesh(this.shadowGeometry, this.shadowMaterial);
    this.shadow.name = "walker shadow";
    this.shadow.matrixAutoUpdate = false;
    this.shadow.frustumCulled = false;
    this.shadow.castShadow = false;
    this.shadow.receiveShadow = false;
    this.shadow.renderOrder = 1;
    this.object.add(this.shadow);
    this.wreckShadows = new WreckShadows(this.sunlit, this.shadeTint);
    this.object.add(this.wreckShadows.object);
    // The ForceField and the pieces' shadows are drawn once as the visit starts, showing nothing (the ForceField at no
    // strength, the shadows as white, which leaves the ground as it is), so that their shaders are ready for later.
    this.wreckShadows.visible = true;
    for (const part of [...this.shieldParts, ...this.wreckShadows.object.children]) {
      this.warming.add(part);
      part.onAfterRender = () => {
        this.warming.delete(part);
        Reflect.deleteProperty(part, "onAfterRender");
      };
    }
    scene.add(this.object);
  }

  set visible(visible: boolean) {
    this.object.visible = visible;
  }

  /**
   * Has `material` fade with the walker (`fade`): a see-through kind from the start, at full strength, so that the
   * first fade does not have the renderer build new shaders for it in the middle of a zoom. Lit materials take the
   * light of the spot the walker stands on (`light`); the eyes and a painted face are flat anyway.
   */
  private fadeWith(material: THREE.Material): void {
    if (this.materials.includes(material)) return;
    material.transparent = true;
    material.opacity = this.shown;
    this.materials.push(material);
    const lit = material as THREE.MeshStandardNodeMaterial;
    if (lit.isMeshStandardNodeMaterial) {
      lit.aoNode = this.skyShare;
      lit.emissiveNode = materialColor.mul(this.glow);
    }
  }

  /** What the walker wears now. */
  get avatar(): Readonly<Avatar> {
    return this.worn;
  }

  /** Dresses the walker as `avatar` says (avatar.ts): their shirt and skin, their face, their hat. */
  setAvatar(avatar: Readonly<Avatar>): void {
    const skin = colourOf(SKIN_TONES, avatar.skin);
    this.figure.body.color.setHex(colourOf(SHIRT_COLOURS, avatar.shirt));
    this.figure.skin.color.setHex(skin);
    (this.hand.material as THREE.MeshStandardNodeMaterial).color.setHex(skin);
    if (avatar.face !== this.worn.face || (avatar.face !== "dots" && !this.face)) this.wearFace(avatar.face);
    if (avatar.hat !== this.worn.hat) this.wearHat(avatar);
    this.worn = { ...avatar };
  }

  /** Paints face `face` on the walker's head, or for the gate's own dots shows the two balls for eyes instead. */
  private wearFace(face: FaceId): void {
    const dots = face === "dots";
    for (const eye of this.figure.eyes) eye.visible = dots;
    if (dots) {
      if (this.face) this.face.mesh.visible = false;
      return;
    }
    const painted = this.face ?? this.createFace();
    drawFace(painted.context, face, FACE_PIXELS.width, FACE_PIXELS.height);
    painted.texture.needsUpdate = true;
    painted.mesh.visible = true;
  }

  /**
   * The face's canvas and the patch of the head it is worn on: the front of a ball a hair larger than the head,
   * FACE_BOX across and down in degrees round it, with a degree of the canvas on each degree of the head.
   */
  private createFace(): NonNullable<Walker["face"]> {
    const canvas = document.createElement("canvas");
    canvas.width = FACE_PIXELS.width;
    canvas.height = FACE_PIXELS.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot paint the walker's face: no 2D canvas.");
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    // Over the head, and never hiding it: drawn after it, writing no depth, nudged toward the camera.
    const material = new THREE.MeshBasicNodeMaterial({ map: texture, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
    // The face looks toward -Z, which a ball's angle round from +X reaches at three quarters of a turn. Its left edge
    // (as the viewer sees it) is the figure's right, +X, where three's ball begins.
    const geometry = new THREE.SphereGeometry(
      FIGURE.headRadius + FACE_LIFT,
      40,
      36,
      1.5 * Math.PI + FACE_BOX.left * DEGREE,
      FACE_BOX.width * DEGREE,
      (90 + FACE_BOX.top) * DEGREE,
      FACE_BOX.height * DEGREE,
    );
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = "walker face";
    mesh.receiveShadow = false;
    this.figure.head.add(mesh);
    this.fadeWith(material);
    this.face = { mesh, context, texture, owned: [texture, material, geometry] };
    return this.face;
  }

  /** Puts the hat `avatar` names on the walker's head, taking off the one there, and has it cast its shadow. */
  private wearHat(avatar: Readonly<Avatar>): void {
    if (this.hat) {
      for (const material of this.hat.materials) {
        const at = this.materials.indexOf(material);
        if (at >= 0) this.materials.splice(at, 1);
      }
      this.hat.dispose();
      this.hat = null;
    }
    const hat = createHat(avatar.hat);
    const brim = hat?.shadow.brim ?? null;
    const crown = hat?.shadow.crown ?? null;
    this.hatBrim.value.set(brim ? brim[0] : -1, brim ? brim[1] : 0);
    this.hatCrown.value.set(crown ? crown[0] : -1, crown ? crown[1] : 0, crown ? crown[2] : -1, crown ? crown[3] : 0);
    if (!hat) return;
    for (const material of hat.materials) this.fadeWith(material);
    this.figure.head.add(hat.object);
    this.hat = hat;
    this.hatLowest = lowestPoint(hat.object);
  }

  /** How far the bottom of the hat worn is above the middle of the head (m), or null with none: for it to come down on, come off. */
  get hatLow(): number | null {
    return this.hat ? this.hatLowest : null;
  }

  /**
   * The walker falls apart, as a Roblox character does when reset (wreck.ts): the head comes off the body into the
   * world, and the hat off the head; nothing is held any more. From now until `mend`, `drawWreck` places the pieces
   * in place of `update`.
   */
  fallApart(): void {
    if (this.wrecked) return;
    this.wrecked = true;
    this.emotes.clear();
    this.hopping = null;
    this.offering = null;
    this.showing = null;
    this.object.add(this.figure.head);
    this.hatOff = this.hat;
    if (this.hatOff) this.object.add(this.hatOff.object);
    this.hand.visible = false;
    this.tools.visible = false;
    this.shadow.visible = false;
    this.wreckShadows.visible = true;
    this.figure.object.userData.emote = undefined;
    this.showFigure();
  }

  /** The walker is whole again: the head back on the body and the hat back on the head. */
  mend(): void {
    if (!this.wrecked) return;
    this.wrecked = false;
    const head = this.figure.head;
    this.figure.object.add(head);
    head.position.set(0, FIGURE.headHeight, 0);
    head.quaternion.identity();
    if (this.hatOff && this.hatOff === this.hat) {
      head.add(this.hatOff.object);
      this.hatOff.object.position.set(0, 0, 0);
      this.hatOff.object.rotation.set(0, 0, 0);
      this.hatOff.object.visible = true;
    }
    this.hatOff = null;
    this.shadow.visible = true;
    this.wreckShadows.visible = this.warming.size > 0;
    this.showFigure();
    this.snap();
  }

  /** True while the walker is in pieces. */
  get inPieces(): boolean {
    return this.wrecked;
  }

  /**
   * Draws the walker in pieces where `pose` has them (wreck.ts), each with its shadow on the floor it lies over,
   * `ground` being the floor and what stands on it; `dt` seconds since the last frame.
   */
  drawWreck(pose: Readonly<WreckPose>, ground: Floor, dt: number): void {
    if (!this.wrecked) return;
    this.time += dt;
    const body = this.figure.object;
    body.position.set(pose.body.x, pose.body.y, pose.body.z);
    body.quaternion.set(pose.body.q[0], pose.body.q[1], pose.body.q[2], pose.body.q[3]);
    body.scale.set(1, 1, 1);
    const head = this.figure.head;
    head.position.set(pose.head.x, pose.head.y, pose.head.z);
    head.quaternion.set(pose.head.q[0], pose.head.q[1], pose.head.q[2], pose.head.q[3]);
    const hat = this.hatOff;
    const hatHere = hat !== null && hat === this.hat && pose.hat !== null;
    if (hatHere && pose.hat) {
      hat.object.position.set(pose.hat.x, pose.hat.y, pose.hat.z);
      hat.object.quaternion.set(pose.hat.q[0], pose.hat.q[1], pose.hat.q[2], pose.hat.q[3]);
    }
    this.hand.visible = false;
    this.tools.visible = false;
    this.smoke.update(this.tips, dt, false, this.sunlit.value, false);
    // The sun as it falls where the body lies, and the pieces' shadows from it.
    this.followSun(pose.body.x, pose.body.floor + 0.3, pose.body.z, dt);
    this.wreckShadows.update(pose, { head: pose.head.floor, body: pose.body.floor, hat: pose.hat?.floor ?? 0 }, ground, this.toSun, this.along.value, hatHere ? (this.hat?.shadow ?? null) : null);
  }

  /**
   * Shows the ForceField a walker stands inside after coming back (`left`: seconds of it left, 0 for none): a glow
   * over them, brightest round their edges, with bands of light climbing them. Moves its light on by `dt` seconds.
   */
  shield(left: number, dt: number): void {
    const time = this.shieldClock.value + Math.max(0, dt);
    this.shieldClock.value = time % 1000;
    const on = left > 0 ? smoothstepJs(0, SHIELD_FADE, left) * smoothstepJs(0, SHIELD_RISE, this.shieldAge) : 0;
    this.shieldAge = left > 0 ? this.shieldAge + Math.max(0, dt) : 0;
    this.shieldShown.value = on;
    const show = on > 0 || this.warming.size > 0;
    for (const part of this.shieldParts) part.visible = show;
  }

  /** The ForceField's own glow: brightest where its shells are seen edge on, with bands climbing it and a fine shimmer running round it. */
  private createShieldMaterial(): THREE.MeshBasicNodeMaterial {
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.blending = THREE.AdditiveBlending;
    const clock = this.shieldClock;
    const facing = abs(dot(normalView, positionViewDirection)).clamp(0, 1);
    const rim = float(1).sub(facing).pow(2.4);
    const bands = sin(positionWorld.y.mul(24).sub(clock.mul(5))).mul(0.5).add(0.5).pow(8);
    const shimmer = sin(positionWorld.x.mul(43).add(positionWorld.z.mul(37)).add(positionWorld.y.mul(11)).add(clock.mul(8))).mul(0.5).add(0.5).pow(14);
    const glow = rim.mul(1.15).add(bands.mul(rim.add(0.25)).mul(0.45)).add(shimmer.mul(0.3)).add(0.05);
    material.colorNode = vec3(SHIELD_COLOUR.r, SHIELD_COLOUR.g, SHIELD_COLOUR.b).mul(glow).mul(this.shieldShown);
    return material;
  }

  /**
   * Says how wide the view is, as the tangent of half its width: through the walker's own eyes that decides where
   * they hold a tool, so that it is in sight however narrow the view (HOLD_EYES_WIDE, HOLD_EYES_NARROW).
   */
  viewWidth(wide: number): void {
    if (wide === this.viewWide) return;
    this.viewWide = wide;
    const narrow = HOLD_EYES_NARROW;
    const widest = HOLD_EYES_WIDE;
    const share = clamp((wide - narrow.wide) / (widest.wide - narrow.wide), 0, 1);
    const between = (a: number, b: number): number => a + (b - a) * share;
    // The hand, under the middle of the plane on it; the eyes are in the middle of the head.
    this.eyesHold.set(
      between(narrow.x, widest.x),
      FIGURE.headHeight + between(narrow.y, widest.y) - PLANE_ON_HAND.y,
      between(narrow.z, widest.z) - PLANE_ON_HAND.z,
    );
    this.eyesTurn = between(narrow.turn, widest.turn);
  }

  /**
   * Says how much of the walker should show, 1 (all of them) to 0 (nothing, though their shadow stays): they fade
   * as the camera comes right up to them and are gone when it looks through their own eyes. The change is eased
   * over `dt` seconds at FADE_RATE, as in Roblox, so that a camera pushed in close by a wall does not make them
   * blink. Going out of sight altogether and coming back from it are not eased: the view through their eyes
   * must never have their own head in it.
   */
  fade(shown: number, dt: number): void {
    const wanted = clamp(shown, 0, 1);
    this.wanted = wanted;
    let next = wanted;
    if (dt > 0 && wanted > 0 && this.shown > UNSEEN) next = this.shown + clamp(wanted - this.shown, -FADE_RATE * dt, FADE_RATE * dt);
    if (next === this.shown) return;
    this.shown = next;
    this.showFigure();
    for (const material of this.materials) material.opacity = next;
  }

  /** Shows the figure or hides it, as `shown` says: the head and a hat apart from it too, with the walker in pieces. */
  private showFigure(): void {
    const seen = this.shown > UNSEEN;
    this.figure.object.visible = seen;
    this.figure.head.visible = seen;
    if (this.hatOff) this.hatOff.object.visible = seen;
  }

  /**
   * Lights the walker as the spot they stand on is lit, where the world says the sun and the sky are not the whole
   * of it (WalkToPlane.light): in the passage under the mountain they stand in its gold, as the people and the
   * stone around them do.
   */
  light(at: Readonly<WalkLight>): void {
    this.skyShare.value = at.sky;
    this.glow.value.setRGB(at.glow[0], at.glow[1], at.glow[2]);
  }

  /** True while the walker is still fading toward what `fade` last asked for: a paused view should go on being drawn. */
  get fading(): boolean {
    return this.shown !== this.wanted;
  }

  /**
   * Plays one of Roblox's chat emotes from its start, or with null stops the one playing; the figure eases out of
   * whatever it was doing. An emote stops by itself at its end, or as the walker leaves the floor; the walk session
   * stops it when they move.
   */
  emote(emote: Emote | null): void {
    this.emotes.play(emote);
  }

  /** The emote playing, or null. */
  get emoteNow(): Emote | null {
    return this.emotes.now();
  }

  /** How many times a drawn foot has come down on the ground in the walk so far: one more at each step. */
  get footfalls(): number {
    return this.footfallCount;
  }

  /** Forget how the walker was moving, after they have been put somewhere rather than walked there. */
  snap(): void {
    this.emotes.clear();
    this.lastStride = null;
    this.pace = 0;
    this.swing = 0;
    this.shadeKnown = false;
    this.hopping = null;
    this.wasAloft = false;
    this.landing = 0;
    this.sat = this.sitting ? 1 : 0;
  }

  /**
   * Whether the walker sits on a seat (sim/walk/seats.ts), with their base on its top: they settle onto it, a little
   * shorter and rounder as a sitter's weight comes down, leaning back a touch, and plop down as they arrive. Set each
   * frame; nothing comes of setting it to what it is.
   */
  set seated(on: boolean) {
    if (on && !this.sitting) this.landing = Math.max(this.landing, SIT.plop);
    this.sitting = on;
  }

  /** A little jump for joy, wherever the walker is and whatever they are doing. */
  hop(): void {
    if (this.hopping === null) this.hopping = 0;
  }

  /** A shake of the head, "no", as Roblox's Click to Move plays where a click has no way to it (SHAKE). */
  shakeHead(): void {
    this.shaking = 0;
  }

  /** Takes tool `tool` into the walker's hand, or with null puts away the one held (backpack.ts). */
  hold(tool: ToolId | null): void {
    if (tool === this.holding) return;
    this.holding = tool;
    this.showing = null;
    this.sinceThrow = Infinity;
    this.biteSince = null;
  }

  /**
   * Says how much is left of the treat in the walker's hand, `left` bites, and how far into a bite they are, `since`
   * seconds from its click (null with none under way), as treats.ts keeps them: the walker draws what is left, and
   * brings it up to the mouth through the bite.
   */
  eat(left: number, since: number | null): void {
    if (left !== this.treatLeft) {
      this.treatLeft = left;
      this.hawthorns.forEach((berry, i) => (berry.visible = i < left));
      this.heldPotato.bitten(left);
    }
    this.biteSince = since;
  }

  /**
   * What the walker's hand carries for the world while a treat is held out in it, as `userData.treat` (treats.ts
   * HeldTreat, TREAT_HAND), or with null nothing.
   */
  holdOut(treat: HeldTreat | null): void {
    if (treat) this.hand.userData.treat = treat;
    else delete this.hand.userData.treat;
  }

  /** The walker throws the paper plane in their hand: the hand flicks forward, and the next plane comes into it RELOAD_TIME later. */
  flick(): void {
    this.sinceThrow = 0;
  }

  /** True while the walker has a paper plane in their hand to throw: not while they hold up incense instead. */
  get planeReady(): boolean {
    return this.holding === "paperPlane" && this.sinceThrow >= RELOAD_TIME && this.offering === null;
  }

  /** The walker holds the ticket up in front of their face for a moment, to show it. */
  showTicket(): void {
    if (this.holding === "ticket") this.showing = 0;
  }

  /**
   * The walker raises three lit sticks of incense in their hand and holds them up before their face to offer them,
   * in place of any tool they hold, until `plant`.
   */
  offer(): void {
    this.offering ??= 0;
  }

  /** The sticks of incense leave the walker's hand, planted in the burner; the hand goes back to the tool held, if any. */
  plant(): void {
    if (this.offering === null) return;
    this.offering = null;
    this.sincePlanted = 0;
  }

  /** True while the walker holds up sticks of incense to offer. */
  get offeringNow(): boolean {
    return this.offering !== null;
  }

  /**
   * Where a paper plane leaves the walker's hand (m, world space) with their feet at (x, y, z) facing `heading`:
   * where the plane sits in the hand as they hold it out, or through their own eyes where it is held then. Writes
   * into `out` and returns it.
   */
  releasePoint(x: number, y: number, z: number, heading: number, out: THREE.Vector3): THREE.Vector3 {
    const hold = this.shown > UNSEEN ? HOLD : this.eyesHold;
    const along = hold.z + PLANE_ON_HAND.z;
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    return out.set(x + hold.x * cos + along * sin, y + hold.y + PLANE_ON_HAND.y, z - hold.x * sin + along * cos);
  }

  /**
   * Where the kite's line leaves the reel in the walker's hand (m, world space), as the hand was last placed: the top
   * of the line wound on it. Writes into `out` and returns it.
   */
  reelPoint(out: THREE.Vector3): THREE.Vector3 {
    out.set(this.heldReel.position.x, this.heldReel.position.y + KITE_REEL.wound, this.heldReel.position.z);
    if (!this.tools.visible) {
      // No tool in the hand: where it would be, out in front of the body.
      const body = this.figure.object;
      body.updateMatrix();
      return out.add(this.handLocal.set(HOLD.x, HOLD.y, HOLD.z)).applyMatrix4(body.matrix);
    }
    return out.applyMatrix4(this.tools.matrix);
  }

  /** Turns the reel's spool as `metres` of line run off it (or onto it, less than 0). */
  spinReel(metres: number): void {
    this.reelSpool.rotation.x = (this.reelSpool.rotation.x - metres / KITE_REEL.wound) % (Math.PI * 2);
  }

  /** The head turns to watch the point (x, y, z) (m, world space), as far as a neck goes; with null, it turns back to the front. */
  watch(at: { x: number; y: number; z: number } | null): void {
    this.watching = at !== null;
    if (at) this.watchAt.set(at.x, at.y, at.z);
  }

  /** Toward the sun from the walker (a unit vector), as their shadow was last laid out: for the shadows of what they throw. */
  get sunDirection(): Readonly<THREE.Vector3> {
    return this.toSun;
  }

  /** How much of the sun reaches the walker, 0 to 1, as their shadow was last laid out: for the shadows of what is near them. */
  get sunlitNow(): number {
    return this.sunlit.value;
  }

  /** The colour shade takes on under the sky, relative to ground in full sun, as the walker's own shadow is drawn. */
  get shadeColour(): Readonly<THREE.Color> {
    return this.shadeTint.value;
  }

  /** True if the world's sun has moved since the walker's shadow was last laid out, so a paused view should lay it out again. */
  sunMoved(): boolean {
    const sun = this.sun;
    if (!sun) return false;
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    const direction = this.from.setFromMatrixPosition(sun.matrixWorld).sub(this.to.setFromMatrixPosition(sun.target.matrixWorld));
    return direction.lengthSq() > 1e-8 && direction.normalize().dot(this.toSun) < 1 - 1e-7;
  }

  update(pose: Readonly<WalkerPose>, floor: Floor, dt: number): void {
    this.time += dt;
    // How fast the walker is really going, from how far they got: pushing against a wall moves no feet.
    let stride = pose.stride;
    if (this.lastStride === null) {
      this.lastStride = stride;
      this.lastHeading = pose.heading;
    }
    let turned = pose.heading - this.lastHeading;
    turned -= Math.PI * 2 * Math.round(turned / (Math.PI * 2));
    this.turnStride += Math.abs(turned) * TURN_STRIDE;
    this.lastHeading = pose.heading;
    stride += this.turnStride;
    const moved = stride - this.lastStride;
    this.lastStride = stride;
    if (dt > 0) {
      const speed = moved / dt;
      this.pace += (speed - this.pace) * (1 - Math.exp(-dt / 0.12));
    }
    const swingNow = smoothstepJs(0.1, FULL_SWING, this.pace);
    this.swing += (swingNow - this.swing) * (dt > 0 ? 1 - Math.exp(-dt / 0.1) : 1);
    const swing = this.swing;

    // One footfall every step length: rising between them, rocking onto each foot in turn, squashing a little as it lands.
    const stepsBefore = Math.floor(this.phase / Math.PI);
    this.phase += (Math.max(0, moved) / (STEP_LENGTH + STEP_STRETCH * Math.max(0, this.pace))) * Math.PI;
    if (!pose.aloft && swing > FOOTFALL_SWING && Math.floor(this.phase / Math.PI) > stepsBefore) this.footfallCount++;
    const phase = this.phase;
    const lift = Math.abs(Math.sin(phase));
    const landing = (1 - lift) ** 3;
    const breathing = Math.sin(this.time * 2.2) * 0.012 * (1 - swing);
    const squash = SQUASH * landing * swing;
    // A jump for joy: up and down again, stretching on the way up and squashing on the way down.
    let hop = 0;
    let stretch = 0;
    if (this.hopping !== null) {
      this.hopping += dt;
      const through = this.hopping / HOP_TIME;
      if (through >= 1) {
        this.hopping = null;
      } else {
        hop = 4 * HOP_HEIGHT * through * (1 - through);
        stretch = HOP_STRETCH * Math.sin(through * Math.PI * 2);
      }
    }
    // A real jump: taller and thinner while rising, and a squash as the feet meet the floor again, which springs back.
    if (this.wasAloft && !pose.aloft) this.landing = 1;
    this.wasAloft = pose.aloft;
    if (dt > 0) this.landing *= Math.exp(-dt / LAND_TIME);
    if (pose.aloft) stretch += JUMP_STRETCH * clamp(pose.vy / WALK.jump, -0.5, 1);
    stretch -= LAND_SQUASH * this.landing;
    // Sitting: settled down onto the seat, leaning back a touch.
    if (dt > 0) this.sat += ((this.sitting ? 1 : 0) - this.sat) * (1 - Math.exp(-dt / SIT.ease));
    const settled = SIT.settle * this.sat;
    // An emote, on top of all that.
    const emoted = this.playEmote(pose.aloft, dt);
    const toolLean = this.moveTools(dt);
    const base = this.floorUnder(pose, floor);
    this.lifted.value = hop + emoted.rise + Math.max(0, pose.y - base);
    const body = this.figure.object;
    body.position.set(pose.x, pose.y + BOB * lift * swing + hop + emoted.rise, pose.z);
    body.rotation.set(-LEAN * clamp(this.pace / WALK.run, 0, 1) * swing - emoted.lean - toolLean + SIT.lean * this.sat, pose.heading + emoted.yaw, WADDLE * Math.sin(phase) * swing - emoted.roll);
    const tall = 1 - squash + breathing + stretch + emoted.stretch - settled;
    const wide = 1 + squash * 0.5 - (stretch + emoted.stretch) * 0.5 + settled * 0.5;
    body.scale.set(wide, tall, wide);
    // The head rocks a little less than the body, as if balancing, and turns to watch what it is asked to: round
    // first, then up (the order the head's turn is put together in).
    this.lookAt(pose, dt);
    let shake = 0;
    if (this.shaking !== null) {
      this.shaking += dt;
      const through = this.shaking / SHAKE.time;
      if (through >= 1) this.shaking = null;
      else shake = SHAKE.turn * Math.sin(this.shaking * SHAKE.often * Math.PI * 2) * (1 - through);
    }
    this.figure.head.rotation.set(-emoted.headNod - this.biteNod + this.lookUp, this.lookRound + shake, -0.4 * WADDLE * Math.sin(phase) * swing - emoted.headRoll, "YXZ");
    this.headHeight.value = (FIGURE.headHeight + BOB * lift * swing) * body.scale.y + emoted.rise;
    const spinner = this.hat?.spinner;
    if (spinner) {
      const spin = PROPELLER_IDLE + PROPELLER_PACE * Math.max(0, this.pace) + (pose.aloft ? PROPELLER_AIR : 0);
      spinner.rotation.y = (spinner.rotation.y + spin * dt) % (Math.PI * 2);
    }
    this.placeTools();
    // Smoke off the tips of the incense held up, from where they are now that the hand is placed.
    if (this.offering !== null || this.warmingTools) for (let i = 0; i < 3; i++) this.tips[i].copy(this.tipsHeld[i]).applyMatrix4(this.tools.matrix);
    this.smoke.update(this.tips, dt, this.offering !== null, this.sunlit.value, this.warmingTools);

    this.placeShadow(pose, base, floor, dt);
    // The pieces' shadows, drawn as the visit starts only to be made ready.
    this.wreckShadows.visible = this.warming.size > 0;
  }

  /**
   * Moves the hand on by `dt` seconds: where it holds the tool, out in front, flicking forward in a throw or raised
   * to show the ticket, and which tool shows in it. Returns how far the body leans into a throw (radians).
   */
  private moveTools(dt: number): number {
    const holding = this.holding;
    if (this.offering !== null) this.offering += dt;
    this.sincePlanted += dt;
    const offering = this.offering !== null;
    // Not yet drawn once, and nothing held: drawn all the same, shrunk to nothing (`unready`).
    const warming = holding === null && !offering && this.unready.size > 0;
    this.warmingTools = warming;
    const busy = holding !== null || offering;
    this.hand.visible = busy || warming;
    this.tools.visible = busy || warming;
    this.hand.scale.setScalar(warming ? 1e-4 : 1);
    this.heldIncense.visible = offering || warming;
    if (!busy) {
      this.heldPlane.visible = warming;
      this.heldTicket.visible = warming;
      this.heldReel.visible = warming;
      this.heldTanghulu.visible = warming;
      this.heldPotato.model.visible = warming;
      this.biteNod = 0;
      if (warming) this.hand.position.set(HOLD.x, HOLD.y, HOLD.z);
      return 0;
    }
    this.sinceThrow += dt;
    // Through the walker's own eyes the tool is held where those eyes can see it.
    const eyes = this.shown <= UNSEEN;
    const hold = eyes ? this.eyesHold : HOLD;
    const hand = this.handLocal.set(hold.x, hold.y, hold.z);
    let lean = 0;
    if (holding === "paperPlane" && this.sinceThrow < THROW_TIME) {
      // Drawn back a little, then forward and up past where it rests, and back to rest.
      const t = this.sinceThrow / THROW_TIME;
      const back = t < 0.3 ? Math.sin((t / 0.3) * Math.PI) : 0;
      const forward = t >= 0.3 ? Math.sin(((t - 0.3) / 0.7) * Math.PI) : 0;
      hand.z += back * THROW_BACK - forward * THROW_REACH;
      hand.y += back * 0.03 + forward * 0.06;
      lean = (forward - back * 0.3) * THROW_LEAN;
    }
    if (this.showing !== null) {
      this.showing += dt;
      const t = this.showing;
      if (t >= SHOW_TIME) this.showing = null;
      else {
        const up = smoothstepJs(0, SHOW_RAISE, t) * (1 - smoothstepJs(SHOW_TIME - SHOW_RAISE * 1.4, SHOW_TIME, t));
        hand.lerp(this.showAt, up);
      }
    }
    // A treat up to the mouth for a bite, tipped back toward the face, and the head nodding into it.
    const kind: WalkTreat | null = holding === "tanghulu" || holding === "sweetPotato" ? holding : null;
    const treat = kind === "tanghulu" ? this.heldTanghulu : kind === "sweetPotato" ? this.heldPotato.model : null;
    this.biteNod = 0;
    if (kind && treat) {
      const up = offering ? 0 : raisedAt(this.biteSince);
      const full = eyes ? EAT.tiltEyes : EAT.tilt;
      treat.rotation.set(full * up, 0, 0);
      if (up > 0) {
        // Where the hand must be for the top of what is left to be at the mouth, tipped as it is there.
        const reach = this.biteReach(kind);
        const mouth = eyes ? EAT.mouthEyes : EAT.mouth;
        this.mouthAt.set(mouth.x, mouth.y - reach * Math.cos(full), mouth.z - reach * Math.sin(full));
        hand.lerp(this.mouthAt, up);
      }
      const since = this.biteSince;
      if (since !== null && since >= BITE.at && !eyes) {
        const after = since - BITE.at;
        const nod = after < EAT.nodTime ? Math.sin((after / EAT.nodTime) * Math.PI) : 0;
        const chewing = after >= EAT.nodTime && since < BITE.lower ? Math.max(0, Math.sin(((after - EAT.nodTime) / EAT.chewTime) * Math.PI * 2)) : 0;
        this.biteNod = EAT.nod * nod + EAT.chew * chewing;
      }
    }
    // Up with the sticks of an offering, from where the tool is held (or from there with nothing held), and back
    // down to the tool once they are planted.
    const raised = offering ? smoothstepJs(0, OFFER_RAISE, this.offering ?? 0) : 1 - smoothstepJs(0, OFFER_LOWER, this.sincePlanted);
    if (raised > 0) hand.lerp(eyes ? this.offerEyes : this.offerAt, raised);
    this.hand.position.copy(hand);
    // The plane in the hand goes with the throw, and the next unfolds into it a moment later.
    const grown = holding === "paperPlane" ? smoothstepJs(RELOAD_TIME, RELOAD_TIME + RELOAD_GROW, this.sinceThrow) : 0;
    this.heldPlane.visible = !offering && holding === "paperPlane" && grown > 0;
    this.heldPlane.scale.setScalar(Math.max(0.001, grown));
    if (eyes) this.heldPlane.rotation.set(PLANE_ON_HAND.tiltEyes, this.eyesTurn, PLANE_ON_HAND.bankEyes);
    else this.heldPlane.rotation.set(PLANE_ON_HAND.tilt, 0, 0);
    this.heldTicket.visible = !offering && holding === "ticket";
    this.heldReel.visible = !offering && holding === "kite";
    this.heldTanghulu.visible = !offering && holding === "tanghulu";
    this.heldPotato.model.visible = !offering && holding === "sweetPotato";
    return lean;
  }

  /** How far the bite point of the treat in hand is from the hand, along it (m): the top of the highest hawthorn left, or the cut. */
  private biteReach(treat: WalkTreat): number {
    const left = Math.max(1, this.treatLeft);
    if (treat === "tanghulu") return TANGHULU.first + TANGHULU.spacing * (Math.min(left, TANGHULU.berries) - 1) + TANGHULU.radius * 0.88;
    return this.heldPotato.top(left);
  }

  /** Puts the tools where the hand is, turned with the walker but never squashed or stretched with them. */
  private placeTools(): void {
    if (!this.tools.visible) return;
    const body = this.figure.object;
    body.updateMatrix();
    // The hand's place, squashed and stretched with the body as the hand is, then the body's turn without its scale.
    const at = this.handLocal.copy(this.hand.position).multiply(body.scale);
    this.toolMatrix.compose(body.position, body.quaternion, this.unitScale);
    this.offsetMatrix.makeTranslation(at.x, at.y, at.z);
    this.tools.matrix.multiplyMatrices(this.toolMatrix, this.offsetMatrix);
    // Drawn only to be made ready (`unready`): shrunk to nothing.
    if (this.holding === null && this.offering === null) this.tools.matrix.scale(this.offsetScale.setScalar(1e-4));
    this.tools.matrixWorldNeedsUpdate = true;
  }

  /** Eases the head round and up toward what it watches (`watch`), as far as LOOK lets it, or back to the front. */
  private lookAt(pose: Readonly<WalkerPose>, dt: number): void {
    let round = 0;
    let up = 0;
    if (this.watching) {
      const dx = this.watchAt.x - pose.x;
      const dz = this.watchAt.z - pose.z;
      const dy = this.watchAt.y - (pose.y + FIGURE.headHeight);
      let off = Math.atan2(-dx, -dz) - pose.heading;
      off -= Math.PI * 2 * Math.round(off / (Math.PI * 2));
      round = clamp(off, -LOOK.round, LOOK.round);
      up = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -LOOK.down, LOOK.up);
    }
    const k = dt > 0 ? 1 - Math.exp(-dt / LOOK_EASE) : 0;
    this.lookRound += (round - this.lookRound) * k;
    this.lookUp += (up - this.lookUp) * k;
  }

  /** Moves the emotes on by `dt` seconds and says where they have the figure. */
  private playEmote(aloft: boolean, dt: number): EmotePose {
    this.emotes.advance(dt);
    // Leaving the floor stops an emote, as in Roblox.
    if (aloft) this.emotes.play(null);
    const data = this.figure.object.userData;
    data.emote = this.emotes.now() ?? undefined;
    data.emotes = this.emotes;
    return this.emotes.poseAt(this.emotes.clock, this.emoted);
  }

  /** Height of the floor under the walker (m), where their shadow lies: round what they stand on, if that is not the floor. */
  private floorUnder(pose: Readonly<WalkerPose>, floor: Floor): number {
    const here = floor(pose.x, pose.z);
    if (here !== null) return here;
    for (const far of ROUND_FAR) {
      let sum = 0;
      let count = 0;
      for (const [ox, oz] of ROUND) {
        const height = floor(pose.x + ox * far, pose.z + oz * far);
        if (height === null) continue;
        sum += height;
        count++;
      }
      if (count > 0) return sum / count;
    }
    return pose.ground;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.hat?.dispose();
    for (const thing of this.face?.owned ?? []) thing.dispose();
    this.figure.dispose();
    this.hand.geometry.dispose();
    (this.hand.material as THREE.Material).dispose();
    for (const thing of this.toolsOwned) thing.dispose();
    this.smoke.dispose();
    this.shadowGeometry.dispose();
    this.shadowMaterial.dispose();
    this.wreckShadows.dispose();
    this.shieldMaterial.dispose();
    for (const shell of this.shieldParts) shell.geometry.dispose();
  }

  /**
   * Where the sun is and how it falls at (x, y, z): the way toward it, the colour of shade, how far along the ground
   * a shadow goes for each metre of height (`along`), and how much of the sun gets past the scenery's rock to there
   * (`sunlit`), eased over `dt` seconds. Returns the sine of the sun's height, no lower than LOWEST_SUN.
   */
  private followSun(x: number, y: number, z: number, dt: number): number {
    const sun = this.sun;
    if (sun) {
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
      const direction = this.from.setFromMatrixPosition(sun.matrixWorld).sub(this.to.setFromMatrixPosition(sun.target.matrixWorld));
      if (direction.lengthSq() > 1e-8) this.toSun.copy(direction.normalize());
      this.shadeTint.value.copy(this.tint(this.colour));
    }
    const toSun = this.toSun;
    const high = Math.max(toSun.y, LOWEST_SUN);
    this.along.value = Math.sqrt(1 - high * high) / high;
    // In the scenery's shade the sun casts nothing, so the walker's own cast shadow goes too.
    if (this.collision && sun && toSun.y > LOWEST_SUN) {
      this.centre.set(x, y, z);
      const sunlit = sunlightAt(this.collision, this.centre, toSun, 1, this.ceiling);
      this.shade = this.shadeKnown ? this.shade + (sunlit - this.shade) * (dt > 0 ? 1 - Math.exp(-dt / SHADE_TIME) : 0) : sunlit;
      this.shadeKnown = true;
    } else {
      this.shade = sun && toSun.y > LOWEST_SUN ? 1 : 0;
    }
    this.sunlit.value = this.shade;
    return high;
  }

  /** Lays the shadow sheet on the floor under the feet, at height `base`, pointing away from the sun, tilted with the floor. */
  private placeShadow(pose: Readonly<WalkerPose>, base: number, floor: Floor, dt: number): void {
    const high = this.followSun(pose.x, pose.y + 0.7, pose.z, dt);
    const toSun = this.toSun;
    const along = this.along.value;
    // Far enough to hold the head's shadow at the top of a jump: its middle falls `along` metres away for each metre
    // of the head's height, and it is stretched away from the sun by one over the sine of the sun's height.
    const air = Math.max(HOP_HEIGHT, pose.y - base + (this.hopping === null ? 0 : HOP_HEIGHT));
    const reach = (FIGURE.headHeight * (1 + HOP_STRETCH) + BOB + air) * along + FIGURE.headRadius / high + 0.15;
    this.reach.value = reach;

    // The slope of the ground under the feet, from the walkable floor around them.
    const here = base;
    const probe = 0.3;
    const height = (x: number, z: number) => floor(x, z) ?? here;
    const slopeX = (height(pose.x + probe, pose.z) - height(pose.x - probe, pose.z)) / (2 * probe);
    const slopeZ = (height(pose.x, pose.z + probe) - height(pose.x, pose.z - probe)) / (2 * probe);
    const normal = this.normal.set(-slopeX, 1, -slopeZ).normalize();
    // Away from the sun along the ground, and across.
    let awayX = -toSun.x;
    let awayZ = -toSun.z;
    const level = Math.hypot(awayX, awayZ);
    if (level < 1e-4) {
      awayX = 0;
      awayZ = 1;
    } else {
      awayX /= level;
      awayZ /= level;
    }
    const away = this.away.set(awayX, slopeX * awayX + slopeZ * awayZ, awayZ).normalize();
    const across = this.across.crossVectors(away, normal).normalize();
    const length = reach + SHADOW_BEHIND;
    const origin = this.origin.set(pose.x, here, pose.z).addScaledVector(normal, SHADOW_LIFT).addScaledVector(away, -SHADOW_BEHIND);
    // How far that way the floor goes on, for the shadow to lie on.
    let end = 0;
    for (let far = SHADOW_STEP; far - end <= SHADOW_GAP && far <= reach; far += SHADOW_STEP) {
      if (floor(pose.x + awayX * far, pose.z + awayZ * far) !== null) end = far;
    }
    this.floorEnd.value = end + SHADOW_STEP > reach ? 1000 : end + SHADOW_PAST;
    this.shadow.matrix.makeBasis(across.multiplyScalar(SHADOW_WIDTH), away.multiplyScalar(length), normal);
    this.shadow.matrix.setPosition(origin);
    this.shadow.matrixWorldNeedsUpdate = true;
  }

  /**
   * The colour of shade relative to sunlight on level ground: the sky's light alone against the sky's and the
   * sun's together, colour by colour. Bluish under a golden sun.
   */
  private tint(out: THREE.Color): THREE.Color {
    const sun = this.sun;
    const sky = this.sky;
    if (!sun) return out.setRGB(0.42, 0.46, 0.56);
    const skyR = sky ? sky.color.r * sky.intensity : 0.3;
    const skyG = sky ? sky.color.g * sky.intensity : 0.33;
    const skyB = sky ? sky.color.b * sky.intensity : 0.4;
    const sunShare = sun.intensity * Math.max(0, this.toSun.y);
    return out.setRGB(
      skyR / Math.max(1e-4, skyR + sun.color.r * sunShare),
      skyG / Math.max(1e-4, skyG + sun.color.g * sunShare),
      skyB / Math.max(1e-4, skyB + sun.color.b * sunShare),
    );
  }

  private createShadowMaterial(): THREE.MeshBasicNodeMaterial {
    const material = new THREE.MeshBasicNodeMaterial({ depthWrite: false, transparent: true });
    // The ground under the sheet is multiplied by the sheet's colour: white leaves it as it is.
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.ZeroFactor;
    material.blendDst = THREE.SrcColorFactor;
    material.blendSrcAlpha = THREE.ZeroFactor;
    material.blendDstAlpha = THREE.OneFactor;
    material.polygonOffset = true;
    material.polygonOffsetFactor = -2;
    material.polygonOffsetUnits = -2;

    const along = this.along;
    const reach = this.reach;
    const headHeight = this.headHeight;
    const lifted = this.lifted;
    // Metres on the ground: across the feet, and away from the sun from the feet.
    const across = positionLocal.x.mul(SHADOW_WIDTH);
    const away = positionLocal.y.mul(reach.add(SHADOW_BEHIND)).sub(SHADOW_BEHIND);
    const ground = vec2(across, away);
    // In a jump everything the walker casts moves away from the sun by as much as the feet are off the ground.
    const point = vec2(across, away.sub(lifted.mul(along)));

    // The cone's shadow: from its round base at the feet to where its neck meets the head, as a capsule that narrows.
    const neckHeight = FIGURE.headHeight - FIGURE.headRadius * 0.9;
    const neckRadius = FIGURE.bodyRadius * (1 - neckHeight / FIGURE.bodyHeight);
    const cone = Fn(() => {
      const length_ = along.mul(neckHeight).max(0.01);
      const b = float(FIGURE.bodyRadius - neckRadius).div(length_).clamp(-0.99, 0.99);
      const a = sqrt(float(1).sub(b.mul(b)));
      const q = vec2(abs(point.x), point.y);
      const k = dot(q, vec2(b.negate(), a));
      const toBase = length(q).sub(FIGURE.bodyRadius);
      const toNeck = length(q.sub(vec2(0, length_))).sub(neckRadius);
      const toSide = dot(q, vec2(a, b)).sub(FIGURE.bodyRadius);
      return select(k.lessThan(0), toBase, select(k.greaterThan(a.mul(length_)), toNeck, toSide));
    })();
    // The head's shadow: a ball's, an ellipse stretched away from the sun.
    const high = float(1).div(sqrt(float(1).add(along.mul(along))));
    const headAt = vec2(0, along.mul(headHeight));
    const radii = vec2(FIGURE.headRadius, float(FIGURE.headRadius).div(high));
    const head = length(point.sub(headAt).div(radii)).sub(1).mul(FIGURE.headRadius);
    // A hat's (hats.ts): a flat brim casts a circle as wide as itself, and a crown standing up from the head a shape
    // like the cone's, from a round at its foot to one at its top, both carried away from the sun by their height.
    const brim = length(point.sub(vec2(0, along.mul(headHeight.add(this.hatBrim.y))))).sub(this.hatBrim.x);
    const crown = Fn(() => {
      const crownShape = this.hatCrown;
      const foot = point.sub(vec2(0, along.mul(headHeight.add(crownShape.y))));
      const length_ = along.mul(crownShape.w.sub(crownShape.y)).max(0.01);
      const b = crownShape.x.sub(crownShape.z).div(length_).clamp(-0.99, 0.99);
      const a = sqrt(float(1).sub(b.mul(b)));
      const q = vec2(abs(foot.x), foot.y);
      const k = dot(q, vec2(b.negate(), a));
      const toFoot = length(q).sub(crownShape.x);
      const toTop = length(q.sub(vec2(0, length_))).sub(crownShape.z);
      const toSide = dot(q, vec2(a, b)).sub(crownShape.x);
      return select(k.lessThan(0), toFoot, select(k.greaterThan(a.mul(length_)), toTop, toSide));
    })();
    // The edge is softer the higher the part that casts it: sharp at the feet, softest at the top of the head.
    const height = point.y.div(along.max(0.05)).add(lifted);
    const edge = mix(float(0.025), float(0.09), height.div(FIGURE.headHeight + FIGURE.headRadius).clamp(0, 1));
    const cast_ = cone.min(head).min(brim).min(crown);
    // Nothing is cast past where the ground to lay it on ends.
    const onGround = float(1).sub(smoothstep(this.floorEnd.sub(0.3), this.floorEnd, away));
    const cast = float(1).sub(smoothstep(edge.negate(), edge, cast_)).mul(this.sunlit).mul(onGround);
    // Where little light gets in, right under the walker while they stand on the ground.
    const grounded = float(1).sub(smoothstep(0.0, 0.25, lifted));
    const contact = float(1).sub(smoothstep(0.0, 0.48, length(ground))).pow(1.6).mul(CONTACT).mul(grounded);
    const colour = mix(vec3(1, 1, 1), this.shadeTint, cast).mul(mix(float(1), float(0.55), contact));
    material.colorNode = colour;
    material.opacityNode = float(1);
    return material;
  }
}

/** How low the lowest point of `object` goes in its own frame (m): the least height of any of its meshes' corners. */
function lowestPoint(object: THREE.Object3D): number {
  object.updateMatrixWorld(true);
  const toObject = new THREE.Matrix4().copy(object.matrixWorld).invert();
  const local = new THREE.Matrix4();
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;
    if (!bounds) return;
    part.copy(bounds).applyMatrix4(local.multiplyMatrices(toObject, mesh.matrixWorld));
    box.union(part);
  });
  return box.isEmpty() ? 0 : box.min.y;
}
