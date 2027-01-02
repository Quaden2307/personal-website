/**
 * The visit, from the plaza to the air. It starts on foot: the visitor walks
 * a little person across the plaza, takes a ticket at the booth, climbs the
 * stairs to the gate and boards the plane waiting there, which then takes off
 * as the flight (sim/flight/session.ts). The world says where all of that is
 * (WalkToPlane in sim/core/types.ts); a world without it starts in the air.
 *
 * This is the simulator's pilot for the whole visit. While walking it steps
 * the walk and moves the camera itself, both the way Roblox does (motion.ts,
 * camera.ts): the keys move the walker against the view, the mouse turns the
 * view and the wheel zooms it. Meanwhile it has the flight draw the plane
 * waiting on its wheels. Boarding fades the view out, and by the time it
 * fades in again the flight has taken over and this only passes the frame
 * loop on to it. The page talks to this for the walk (prompts, the ticket,
 * starting again) and to the flight for everything about flying.
 *
 * Where the world has an incense burner on the way (WalkToPlane.incense), the
 * walker may offer incense there as visitors to a temple in China do: a
 * prompt over the burner that is held down, as a Roblox ProximityPrompt with
 * a HoldDuration is (hold.ts); then the walker raises three lit sticks,
 * turns to the burner and bows three times, and the sticks are planted.
 *
 * R, or Respawn in the pause menu, resets the walker as Roblox resets a
 * character (wreck.ts): they fall apart with an "oof", the camera following
 * their head as Roblox's does a dead character's; their cat comes over and
 * whoever is near says something; and Players.RespawnTime later they are
 * back at the start, inside a ForceField for SpawnLocation.Duration.
 */
import type { SoundScene } from "../audio/sound";
import type { Pilot, Sim } from "../core/sim";
import type { SolidBox, Vec3Tuple, WalkGame, WalkLight, WalkToPlane, WalkTreat } from "../core/types";
import type { FlightSession } from "../flight/session";
import type { LookInput, WalkKeys } from "../input/controls";
import { WalkCamera } from "./camera";
import { Vector3 } from "three/webgpu";
import { Backpack, type SlotView } from "./backpack";
import { insideBox, PaperPlanes, PLANE_REACTIONS, type PaperPlaneWorld, type PlaneEvent, type PlaneFlight, type PlaneVector } from "./paperPlane";
import { PaperPlaneView } from "./paperPlaneView";
import { Kite, KITE, type KiteEvent, type KiteState, type KiteWorld } from "./kite";
import { KiteView } from "./kiteView";
import { EnvelopeHunt, FIND_REACTIONS, type EnvelopeFind, type EnvelopeView as EnvelopeListing } from "./envelopes";
import { EnvelopeView } from "./envelopeView";
import { createFloorPreview, type FloorPreview } from "./floor-preview";
import { createWalkState, HEAD_MIDDLE, placeWalker, stepAmongSeats, STUD, WALK, walkingGround, within, wrapHeading, type WalkInput, type WalkState } from "./motion";
import { Seats, seatGap } from "./seats";
import { CLICK_TO_MOVE, clickedOn, findWay, LEAD, lineIntoBox, markerPose, pickWalk, trailDots, WayWalk, type Landing, type MarkerPose, type PickWorld, type WayPoint } from "./clickToMove";
import { WayView } from "./wayView";
import { BADGES_KEY, Badges, SPEEDRUN_TIME, type Badge, type BadgeId, type BadgeStore, type BadgeView } from "./badges";
import { loadAvatar, readAvatar, saveAvatar, type Avatar } from "./avatar";
import { Cat } from "./cat";
import { CAT_REACTIONS, Pet, PETTING, type PetEvent, type PetMode, type PetPlane, type PetWalker } from "./pet";
import { emoteCommand, EMOTES, type ChatEmote } from "./emotes";
import { PROMPT_REACH, PromptHold, ROOT_HEIGHT, type HoldPhase } from "./hold";
import { bubbleLook, Voices, WALKER } from "./voices";
import { Talk, type TalkView } from "./talk";
import { RedLight, type Light } from "./redLight";
import { SNATCHED, snatchCry, Treat, TREAT_HAND, TREAT_KINDS, TREAT_REACTIONS, type HeldTreat, type TreatStep } from "./treats";
import { Walker, type WalkerPose } from "./walker";
import { RESPAWN, Wreck, WRECK_REACTIONS, type WreckPose } from "./wreck";

/** On foot; boarding, while the view fades out; in the air. */
export type WalkStage = "walking" | "boarding" | "flying";

/**
 * What the walker can do where they stand: take a ticket, board, offer incense at a burner, talk to someone near, or
 * be told they need a ticket to board.
 */
export type WalkPrompt = "ticket" | "board" | "incense" | "talk" | "pet" | "needTicket";

/**
 * What happens on the walk that the page tells of. Besides the ticket, boarding, starting again and the walker falling
 * apart as they are reset (`respawn`, after which they come back with "restart"): someone was
 * clicked on to talk to from too far away, and a conversation ended because the walker walked away or did not reply
 * (sim/walk/talk.ts), each of which Roblox says in a note; the backpack changed (a tool taken out, put away or
 * given), for the page to draw its hotbar again (WalkSession.backpackView); and the walker sat down on a seat or got
 * up from it (sim/walk/seats.ts), for the page to say how to get up.
 */
export type WalkEvent = "ticket" | "boarding" | "boarded" | "restart" | "fallen" | "tooFarToTalk" | "walkedAway" | "noReply" | "backpack" | "seated" | "stood";

export interface WalkListener {
  onEvent?(event: WalkEvent): void;
  /** A badge has just been won (sim/walk/badges.ts), for the page to announce as Roblox does. */
  onBadge?(badge: Badge): void;
  /** A red envelope has just been found (sim/walk/envelopes.ts), for the page to show its blessing and the count. */
  onFind?(find: EnvelopeFind): void;
}

/** What the page shows about the walk. */
export interface WalkReadout {
  stage: WalkStage;
  prompt: WalkPrompt | null;
  /** The walker has their ticket. */
  ticket: boolean;
  /** 0 to 1: how far the view should be faded out, around boarding and starting again. */
  fade: number;
  /** With the prompt to talk: what the dialog calls whom it would talk to ("the ticket seller", WalkDialog.name), or null. */
  with: string | null;
  /** Goes up whenever a conversation starts, moves on or ends: the page then asks for it again (WalkSession.talkView). */
  talkTurn: number;
  /** The view is through the walker's own eyes (or on its way there). */
  firstPerson: boolean;
  /** Where on the view a click throws a paper plane (WalkSession.aimPoint): x and y from -1 to 1 across and up it. */
  aim: { x: number; y: number };
  /**
   * With the prompt to take the ticket, to board or to offer incense: where on the view it is drawn (x and y from -1
   * to 1 across and up it), and whether that is in front of the camera and near enough the view to draw
   * (WalkSession.promptPoint).
   */
  promptAt: { x: number; y: number; shown: boolean };
  /**
   * The prompt to offer incense is held down (hold.ts): how full the ring round its key is, 0 to 1, and whether its
   * key is up, held and filling the ring, or held on after the incense was offered.
   */
  hold: number;
  holdPhase: HoldPhase;
  /** The walker is in pieces, reset, until they come back at the start (WalkSession.respawn). */
  fallen: boolean;
  /** Roblox's Shift Lock is on and in force (WalkSession.toggleShiftLock): the page marks the middle of the view with its cursor. */
  shiftLock: boolean;
  /**
   * Roblox's Click to Move (WalkSession.clickToMove): the marker over where the walker is being led (`goal`), or over
   * where a click had no way to (`failed`), or null for none; `key`, new for each marker; where on the view its tip
   * touches (x and y from -1 to 1 across and up it) and whether that is in front of the camera; and how it is drawn
   * at this moment (clickToMove.ts markerPose), as the page draws it over everything, as Roblox's billboard is.
   */
  wayMark: { kind: "goal" | "failed" | null; key: number; x: number; y: number; shown: boolean; pose: MarkerPose };
  /** A round of red light, green light is on (sim/walk/redLight.ts): its light now, or null with none. */
  game: Light | null;
  /**
   * How the last round ended, for the page to say: `key` goes up with each round that ends, and `time` is how long
   * it ran (s). `kind` is null until one has.
   */
  gameEnd: { kind: "caught" | "won" | null; key: number; time: number };
}

/**
 * What a click or a tap with Roblox's Click to Move did (WalkSession.clickToMove): the walker is led along a way to
 * where it landed, it had no way to it, or it landed on nothing (the sky), or could not be acted on, and nothing
 * happened.
 */
export type ClickResult = "walking" | "failed" | null;

/**
 * A bubble over someone's head as the page should draw it this frame (WalkSession.showBubbles): what it says,
 * where the point its tail touches is on the screen (x and y from -1 to 1 across and up the view), how much of
 * it shows (0 to 1) and how big it is (1 when fully up). `id` is new for every bubble. A speaker's bubbles share
 * `voice` and the point, and stack: `stack` 0 is their newest, drawn at the point with the tail, and each older
 * one goes above the one after it. Far from the camera a speaker has one bubble, `minimized`, drawn as "...".
 * `away` is how far the point is from the camera (m): nearer bubbles are drawn over further ones.
 */
export interface BubbleView {
  id: number;
  voice: number;
  text: string;
  x: number;
  y: number;
  shown: number;
  size: number;
  stack: number;
  minimized: boolean;
  away: number;
}

/**
 * The bubble over someone the walker can talk to, as the page should draw it this frame (WalkSession.showBubbles),
 * as Roblox's NPC Dialog shows one: where the point its tail touches is on the screen (x and y from -1 to 1 across
 * and up the view), how many of those units up the view a metre there is (`unit`: it is as big as something its size
 * would be there), how much of it shows (0 to 1), what it shows and in what colour, how far from the camera it is (m),
 * and whether E would talk to them. The speaker's bubbles go above it.
 */
export interface MarkView {
  voice: number;
  x: number;
  y: number;
  unit: number;
  shown: number;
  purpose: "help" | "quest" | "shop";
  tone: "neutral" | "friendly" | "enemy";
  away: number;
  nearest: boolean;
}

/**
 * What a line sent in the chat did (WalkSession.say): said in a bubble (`said`, as it went up), played one of
 * Roblox's emotes ("/e dance"), asked for an emote there is none of (`unknown`, the name asked for), or nothing.
 */
export type ChatResult = { said: string } | { emote: ChatEmote } | { unknown: string } | null;

/** Scripted walking, for checks and for the browser console: window.__sim.walk. */
export interface WalkDebugHandle {
  /**
   * The stage, where the walker stands (heading in degrees), their speed, the ticket and what they can do here,
   * and the view: which way it looks (viewHeading, degrees as a heading), how far it is tilted down (viewTilt,
   * degrees), how far from the head the camera is and is asked to be (metres), whether it is through the
   * walker's eyes, and the emote the walker is playing, if any.
   */
  state(): Record<string, number | string | boolean | null>;
  /**
   * Walks with these controls instead of the keys and the finger: `forward` and `right` from -1 to 1, read
   * against the way the view looks, `run` and `jump`. Null hands control back.
   */
  setInput(input: Partial<WalkKeys> | null): void;
  /**
   * Puts the walker on the floor at (x, z), or on top of what stands there, facing `heading` (radians: 0 north,
   * positive left), with the view behind them as a visit starts with it. Throws where there is nothing to stand on.
   */
  place(x: number, z: number, heading: number): void;
  /**
   * What a press of E does: takes the ticket at the booth, boards at the plane, talks to whoever is near; at an incense
   * burner it begins the hold that offers incense, which lasts as long as E (or what stands in for it) is held.
   * `instant` offers the incense at once, as Enter on the prompt's button does.
   */
  use(instant?: boolean): void;
  /** Straight into the air from the gate, without the walk or the fade. */
  board(): void;
  /** Back to the plaza, on foot, without a ticket. */
  restart(): void;
  /** What R does on foot (WalkSession.respawn): the walker falls apart and comes back at the start RESPAWN.wait seconds later. */
  respawn(): boolean;
  /**
   * The walker in pieces, or null while whole: seconds since they fell apart, whether every piece lies still, and where
   * the head, the body and a hat are (wreck.ts).
   */
  pieces(): { time: number; settled: boolean; pose: WreckPose } | null;
  /** The walker's little jump for joy, as on taking the ticket. */
  hop(): void;
  /**
   * Turns the view as the mouse would: to look `yaw` degrees to the left of the way the walker faces and `pitch`
   * degrees downward. Null puts it back behind the walker as a visit starts with it.
   */
  setLook(angles: { yaw: number; pitch: number } | null): void;
  /** Puts the camera this many metres from the walker's head, as the wheel would; 0 is through their eyes. */
  setZoom(metres: number): void;
  /** Draws the floor the walker may stand on as a chequered sheet and the landmark as a marker, to check them against the scenery (sim/walk/floor-preview.ts). */
  showFloor(on: boolean): void;
  /**
   * The walk as the world lays it out (where it starts, the ticket, the plane, the takeoff, and the landmark or
   * null), with the walker's own measures (WALK): what a script needs to find its own way to the plane. And the
   * people about it with something to say: where each one's head is, their first line, whether they can be talked
   * to (WalkVoice.dialog) and what the prompt to talk to them calls them. And where the prompt to offer incense
   * hangs over the burner, or null without one.
   */
  route(): Pick<WalkToPlane, "start" | "ticket" | "plane" | "takeoff"> & {
    landmark: Vec3Tuple | null;
    incense: Vec3Tuple | null;
    walker: typeof WALK;
    people: { head: Vec3Tuple; line: string | null; talks: boolean; name: string | null }[];
  };
  /** The floor's height at (x, z), or null where the walker may not stand (WalkToPlane.floor). */
  floorAt(x: number, z: number): number | null;
  /** The height of the top of what stands on the floor at (x, z), if a jump can land on it, or null (WalkToPlane.top). */
  topAt(x: number, z: number): number | null;
  /** The bubbles up over people's heads: who says each (their place in the world's voices, or -1 for the walker), what, and for how long it has been up (s). */
  said(): { voice: number; text: string; age: number }[];
  /** What sending `text` in the chat does (WalkSession.say). */
  say(text: string): ChatResult;
  /** The conversation going on, as the page shows it (WalkSession.talkView), or null. */
  talk(): TalkView | null;
  /** What a click on the bubble over voice `voice` does (WalkSession.talkTo). */
  talkTo(voice: number): boolean;
  /** Picks choice `n` of a conversation, or the goodbye with `n` one past the last (WalkSession.pick). */
  pick(n: number): boolean;
  /** Every badge, won or not, and when (sim/walk/badges.ts). */
  badges(): BadgeView[];
  /** The red envelopes hidden about the walk (sim/walk/envelopes.ts): where each hangs, what the place is called, its blessing, and whether it is found. */
  envelopes(): EnvelopeListing[];
  /** Hides every red envelope again, as the pause menu does (WalkSession.hideEnvelopes). */
  hideEnvelopes(): void;
  /** Switches Roblox's Shift Lock on or off, as Shift does with the Shift Lock Switch on (WalkSession.toggleShiftLock). False if it is not to be had. */
  shiftLock(on: boolean): boolean;
  /** The hotbar as the page draws it: the tools in their slots, and which is held (WalkSession.backpackView). */
  backpack(): SlotView[];
  /** What the number key of slot `slot` does (0 is the first): its tool comes out, or goes away if held (WalkSession.selectSlot). */
  select(slot: number): void;
  /** What a shoulder button of a controller does: LB with `way` -1, RB with 1 (WalkSession.shoulder). */
  shoulder(way: 1 | -1): void;
  /** What a click of the held mouse, a tap at `at` (x and y from -1 to 1 across and up the view) or R2 does (WalkSession.activate). */
  activate(at?: { x: number; y: number } | null): void;
  /**
   * The treat the walker carries (sim/walk/treats.ts), or null: which, how many bites are left of how many, and how far
   * into a bite they are (s from its click, null with none under way).
   */
  treat(): { kind: WalkTreat; left: number; bites: number; biting: number | null } | null;
  /** Hands the walker treat `kind` as a conversation's choice does (WalkDialogChoice.gives): false with one still carried. */
  give(kind: WalkTreat): boolean;
  /** What the walker's hand shows the world of a treat held out (treats.ts HeldTreat), or null with none. */
  heldOut(): { kind: WalkTreat; left: number; bites: number } | null;
  /** Snatches the treat held out through the hand in the scene, as the world does (HeldTreat.snatch): false with none to take. */
  snatch(): boolean;
  /**
   * The paper planes about: where each is and where it was thrown from (m), how fast it goes (m/s), whether it is
   * gliding, falling or resting, how long since it was thrown (s), and how much of it shows (1, fading to 0).
   */
  planes(): { id: number; x: number; y: number; z: number; speed: number; flight: PlaneFlight; age: number; shown: number; from: PlaneVector }[];
  /**
   * The kite (sim/walk/kite.ts): where it is (packed, waiting, flying, returning or loose), its middle (m), how much
   * line is out (m), the wind it rides in (m/s) and how far that is toward a strong one (0 to 1), how high it is over
   * the reel (m), how far the line sags (m), and how much of it shows (0 to 1).
   */
  kite(): { state: KiteState; x: number; y: number; z: number; line: number; wind: number; lift: number; high: number; sag: number; shown: number };
  /** What the walker wears (sim/walk/avatar.ts). */
  avatar(): Avatar;
  /** Dresses the walker, changing what is given and keeping the rest, as the avatar editor does (WalkSession.setAvatar). */
  setAvatar(avatar: Partial<Avatar>): void;
  /** Opens the avatar editor's view of the walker, or with null closes it (WalkSession.dress). */
  dress(frame: AvatarFrame | null): void;
  /**
   * The cat that follows the walker (sim/walk/pet.ts): where its feet are (m), which way it faces (degrees as a
   * heading), how fast it goes (m/s), what it is up to (`mode`), how long it has stood still (s), whether it sits or
   * lies still as it must to be petted, how long it will purr yet (s), how far through a jump it is (0 to 1, or
   * null), and whether it is out at all (the avatar's pet, sim/walk/avatar.ts).
   */
  pet(): { x: number; y: number; z: number; heading: number; speed: number; mode: PetMode; idle: number; settled: boolean; petting: number; leap: number | null; shown: boolean };
  /**
   * The seats about the walk (WalkToPlane.seats, sim/walk/seats.ts): the middle of each one's top (m), the way a sitter
   * faces (degrees as a heading), its half size across and from front to back (m), whether the walker sits on it, and
   * for how long yet it lets them be after they got up from it (s).
   */
  seats(): { position: Vec3Tuple; heading: number; halfWidth: number; halfDepth: number; seated: boolean; cooling: number }[];
  /** What a right click on the view, or a tap with Tap to Move, at `at` does (WalkSession.clickToMove): x and y from -1 to 1 across and up the view. */
  clickToMove(at: { x: number; y: number }): ClickResult;
  /** Where a click at `at` on the view lands (clickToMove.ts pickWalk), without acting on it, or null on the sky. */
  landing(at: { x: number; y: number }): Landing | null;
  /**
   * The way Click to Move leads the walker along, or null: its waypoints (m), the one walked toward, the seat clicked
   * on that they are to walk into at the end, the head of whoever was clicked on, the waypoints with a dot of the
   * trail, how many times the way has been found again from where the walker had got stuck, and whether they are
   * walking on into the seat.
   */
  way(): { points: WayPoint[]; next: number; seat: number | null; person: Vec3Tuple | null; dots: number[]; again: number; into: boolean } | null;
  /** The marker Click to Move shows (WalkReadout.wayMark): what kind, where in the world (m), and how long it has been up (s); or null. */
  wayMark(): { kind: "goal" | "failed"; x: number; y: number; z: number; age: number } | null;
  /** Where on the view the world's point (x, y, z) is: x and y from -1 to 1 across and up it, and whether it is in front of the camera. */
  toView(x: number, y: number, z: number): { x: number; y: number; front: boolean };
}

/**
 * Where on the view the walker should stand while their avatar is chosen, clear of the avatar editor: the middle of
 * the space left, x and y from -1 to 1 across and up the view, and how much of the view's height that space takes.
 */
export interface AvatarFrame {
  x: number;
  y: number;
  tall: number;
}

/** Boarding: the view fades out, stays out while the walker goes and the flight begins, and fades in again (s). */
const FADE_OUT = 0.45;
const FADE_HOLD = 0.2;
const FADE_IN = 0.7;

const DEG = 180 / Math.PI;

/** Where the red envelopes found are kept in the browser, and what the walker wears. */
const ENVELOPES_KEY = "fly:envelopes";
const AVATAR_KEY = "fly:avatar";
/**
 * The avatar editor's view of the walker (WalkSession.dress): looking at their front, tilted down this far
 * (radians), the walker this tall with a hat on (m) filling this much of the space beside the editor, from no nearer
 * and no further than these (m), and the middle of what shows this far below the middle of their head (m).
 */
const DRESS_TILT = (8 * Math.PI) / 180;
const DRESS_TALL = 1.6;
const DRESS_FILL = 0.72;
const DRESS_NEAREST = 1.2;
const DRESS_FURTHEST = 6;
const DRESS_MIDDLE = 0.2;
/**
 * Where there is no room to see the walker's front from there (DRESS_ROOM of the distance clear, with floor all the
 * way out under the camera from DRESS_CLEAR_FROM metres off, nothing standing between), they turn to face the
 * nearest way round that has it, looked for in steps of DRESS_TURN either side.
 */
const DRESS_ROOM = 0.95;
const DRESS_CLEAR_FROM = 0.5;
const DRESS_TURN = (15 * Math.PI) / 180;
/** How fast the walker must go for the clock of "Speedrunner" to start (m/s): their first move. */
const SETTING_OFF = 0.1;

/**
 * Offering incense at a burner (WalkToPlane.incense). Its prompt shows within PROMPT_REACH of where it is drawn,
 * measured from the middle of the walker's body (ROOT_HEIGHT above their feet), as Roblox measures a
 * ProximityPrompt's MaxActivationDistance (hold.ts); and its key is held INCENSE_HOLD seconds (its HoldDuration).
 * The walker then turns to the burner, the turn easing with a time scale of OFFER_TURN_EASE (s) and never faster
 * than OFFER_TURN_MOST (rad/s).
 */
const INCENSE_HOLD = 1;
const OFFER_TURN_EASE = 0.1;
const OFFER_TURN_MOST = 9;

/** How fast the left and right arrows turn the view (rad/s), and I and O zoom it (clicks of the wheel a second): Roblox's. */
const KEY_TURN = (120 * Math.PI) / 180;
const KEY_ZOOM = 6;

/**
 * A step up, such as onto a pavilion's base, puts the walker's feet on it at once, and so does coming down in a
 * jump onto the top of something a little higher than the feet had got to (motion.ts lets them land within a
 * step of it, as a Roblox character's legs catch a ledge). Drawn like that, they and the view with them would
 * jolt, so what is drawn climbs it over a moment instead. A rise of more than STEP_NOTICED metres in one step of
 * the walk that ends with the feet on the ground is such a step (a stairway's ramp gives a tenth of that at a
 * run), and what is left to climb shrinks by 1/e every STEP_EASE seconds.
 */
const STEP_NOTICED = 0.08;
const STEP_EASE = 0.05;

/**
 * Sitting down on a seat (seats.ts) puts the walker's feet on the middle of its top and turns them to face its way
 * at once, as Roblox's seat welds a character to itself; what is drawn goes there over a moment instead, what is
 * left shrinking by 1/e every SIT_EASE seconds, so that neither they nor the view jolts. They come down on it with a
 * soft thump, this loud (0 to 1, as the thump of a respawn's body).
 */
const SIT_EASE = 0.06;
const SIT_THUMP = 0.3;

/**
 * A bubble's tail points at this far over the speaker's head (m). Nearer the camera than BUBBLE_NEAREST it is not
 * drawn (the camera is about inside them). As in Roblox's bubble chat, further from the camera than BUBBLE_MINIMIZE
 * (MinimizeDistance, 40 studs) a speaker's bubbles become one "..." bubble, and none is drawn beyond BUBBLE_FAR
 * (MaxDistance, 100 studs); they fade over the last BUBBLE_FADE rather than vanish.
 */
const BUBBLE_ABOVE = 0.25;
/** The point of the tail of the bubble over someone the walker can talk to is this far over their head (m). */
const MARK_ABOVE = 0.2;
const BUBBLE_NEAREST = 0.6;
const BUBBLE_MINIMIZE = 40 * STUD;
const BUBBLE_FAR = 100 * STUD;
const BUBBLE_FADE = 2;
/** A bubble turns to "..." this much beyond BUBBLE_MINIMIZE and back to its words this much within it (m), so it does not flicker between them as the camera sways. */
const BUBBLE_SWAP = 0.4;

/**
 * Steps are heard, as Roblox has it, while the walker goes faster than half a stud a second on the ground with the
 * stick or the keys pushed more than half way: not while they slow to a stop after letting go.
 */
const STEPS_FASTER = 0.5 * STUD;
const STEPS_PUSHED = 0.5;
/** Landing on their feet while walking makes a step at once; a drawn footfall within this long after it makes none (s). */
const STEP_QUIET = 0.15;

/** A paper plane counts as touching the rock within this distance of it (m). */
const ROCK_TOUCH = 0.04;
/** A throw is aimed at whatever is under the aim (`aimPoint`), or at a tapped spot, within this distance (m), or else this far off along the line. */
const AIM_FAR = 80;
/**
 * From behind the walker a click throws through a point this far to the right of their head across the view (m),
 * not through the middle of the view, which is their head: there the plane would go behind it, at the floor just
 * past them. Roblox's Shift Lock, which also turns the camera with the mouse held, moves the camera as far to the
 * right (MouseLockController's CAMERA_OFFSET_DEFAULT, 1.75 studs) and aims through the middle of the view; so does
 * the walk's, when it is on (`toggleShiftLock`).
 */
const AIM_SHOULDER = 1.75 * STUD;
/** Where the prompts to take the ticket and to board are drawn when the world does not say (WalkToPlane's `prompt`): this far above the ticket window's spot and the plane's wheels (m). */
const PROMPT_RAISE = { ticket: 1.8, board: 1.6 } as const;
/** The prompt to pet the cat hangs this far over the middle of its head (m). */
const PET_PROMPT_RAISE = 0.32;
/**
 * The prompt to pet the cat shows as soon as it sits beside or in front of the walker: no further round from the way
 * they face than this (the cosine of 100°). Sitting behind them, as it does whenever they stop, it shows once the cat
 * has sat PET_NOTICE seconds, so that it does not come up at every pause on the way.
 */
const PET_FACING = Math.cos((100 * Math.PI) / 180);
const PET_NOTICE = 1.5;
/**
 * A capture wins "Wish You Were Here" with the gate's opening (WalkToPlane.landmark) in the picture: in front of the
 * camera, no nearer the picture's edges than this share of the way out from its middle, and no further off than
 * this (m), from where the opening is still more than a hole in the cliff.
 */
const POSTCARD_FRAME = 0.9;
const POSTCARD_FARTHEST = 400;
/** A meow is heard at full strength within this far of the camera, and half as loud for each this much further (m). */
const MEOW_NEAR = 4;
const MEOW_FADE = 8;
/**
 * Wind bells about the walk ring as their clappers strike them. The world's group named BELLS (the gate's wind bells
 * under its eaves, gateBells.ts) keeps the strikes of the frame it last moved them in on its userData (`strikes`: where,
 * and how hard, 0 to 1), as the gate finds the walker by name. Each is heard at full strength within BELL_NEAR of the
 * camera, half as loud for each BELL_FADE further (m), not at all fainter than BELL_QUIET, and of a frame's strikes no
 * more than BELL_MOST, the loudest.
 */
const BELLS = "gate-bells";
const BELL_NEAR = 3;
const BELL_FADE = 7;
const BELL_QUIET = 0.04;
const BELL_MOST = 3;
/** Frames between looking for the world's bells while it has none to be found. */
const BELLS_LOOK = 60;
/** A paper plane coming down further from the camera than PAPER_NEAR (m) is heard more faintly, by half again every PAPER_FADE metres. */
const PAPER_NEAR = 3;
const PAPER_FADE = 5;
/** Someone struck by a paper plane is someone whose head is within this distance of it across the ground (m). */
const STRUCK_NEAR = 0.7;
/**
 * After the walker falls apart: the cat looks at their head this high over the floor it lies on (m), the middle of
 * it, and meows once it has sat by it CAT_CALL seconds; whoever is nearest says something WRECK_REACTIONS.after seconds
 * in. A bump of a piece is heard at full strength within MEOW_NEAR of the camera, as a meow is.
 */
const CAT_LOOK = 0.25;
const CAT_CALL = 0.6;
/** How far down at least the view looks while the walker is in pieces (radians), so that the camera stays above the head lying on the floor. */
const WRECK_TILT = (20 * Math.PI) / 180;
/** Standing still this long with their kite up (s), the walker turns to face it, as someone flying a kite does. */
const KITE_FACING = 0.6;
/**
 * What someone near says of the kite, once for each time it goes up: whoever's head is within `near` of the walker
 * across the ground (m), once the kite has `line` metres of its line out.
 */
const KITE_REACTIONS = {
  lines: ["What a lovely kite!", "A swallow kite! My grandfather made those.", "Look how high it flies!", "Hold on tight, it's pulling!"],
  near: 14,
  line: 15,
} as const;
/**
 * Where the world says nothing of its breeze (WalkToPlane.breeze), a kite flies in one of the walk's own: from the
 * plane toward the start, `speed` m/s and up to `gust` more, coming and going slowly.
 */
const KITE_BREEZE = { speed: 3.5, gust: 2.5 } as const;
/** How long after a treat is handed over the seller's box beeps, paid (s): the time it takes to hold a phone to the card. */
const PAY_BEEP = 0.9;

export class WalkSession implements Pilot {
  private readonly walker: Walker;
  private readonly camera: WalkCamera;
  private readonly lookInput: LookInput = { held: false, yaw: 0, pitch: 0, fingerPitch: 0 };
  private readonly viewKeys = { turn: 0, zoom: 0 };
  private readonly input: WalkInput = { right: 0, forward: 0, view: 0, run: false, jump: false, faceView: false };
  /** What the walker is asked while boarding: nothing, so they come to a stop. */
  private readonly still: WalkInput = { right: 0, forward: 0, view: 0, run: false, jump: false, faceView: false };
  private readonly state: WalkState;
  /** What the walker walks on: the world's floor and the tops of what stands on it (walkingGround). */
  private readonly ground: WalkToPlane["floor"];
  /** Where the walker was one step ago, and where they are drawn this frame. */
  private readonly previous: WalkerPose = { x: 0, y: 0, z: 0, heading: 0, stride: 0, ground: 0, vy: 0, aloft: false };
  private readonly pose: WalkerPose = { x: 0, y: 0, z: 0, heading: 0, stride: 0, ground: 0, vy: 0, aloft: false };
  /** How the spot the walker stands on is lit, where the world has something to say about it. */
  private readonly lightHere: WalkLight = { sky: 1, glow: [0, 0, 0] };
  private stage: WalkStage = "walking";
  private ticket = false;
  /** Seconds since boarding began, while the view fades out and in around it; null otherwise. */
  private boarding: number | null = null;
  /** Seconds left of the view fading in after starting again on the plaza. */
  private arriving = 0;
  /** The walker was put somewhere rather than walked there, so nothing should be smoothed across the move. */
  private jumped = true;
  /** How far below their feet's true height the walker is drawn (m, zero or less) while what is drawn climbs a step they have just taken. */
  private climbing = 0;
  private listener: WalkListener = {};
  /** The walkable floor drawn for checking (WalkDebugHandle.showFloor). */
  private floorPreview: FloorPreview | null = null;
  /** What the people about the walk say (WalkToPlane.voices), and what the walker says in the chat. */
  private readonly voices: Voices;
  /** Conversations with those of them who have a dialog (sim/walk/talk.ts). */
  private readonly talk: Talk;
  /** Where the walker's head is, as the conversations measure from it. */
  private readonly head: [number, number, number] = [0, 0, 0];
  /** Badges won on visits to the gate (sim/walk/badges.ts), and how many people there can be talked with. */
  private readonly badges: Badges;
  private readonly talkers: number;
  /** Where what the walker wears is kept between visits (sim/walk/avatar.ts). */
  private readonly avatarStore = browserStore(AVATAR_KEY);
  /** While the avatar editor is open (`dress`): the view as it was before, to go back to, and where the walker stands on it. */
  private dressing: { heading: number; tilt: number; distance: number } | null = null;
  private dressFrame: AvatarFrame | null = null;
  /** The camera's arm for a way the walker might face in the avatar editor (`dressHeading`), for each metre out. */
  private readonly dressArm = { x: 0, y: 0, z: 0 };
  /** The key of the prompt to offer incense held down (hold.ts), and the offering under way: which way the walker turns to face the burner, or null. */
  private readonly incenseHold = new PromptHold(INCENSE_HOLD);
  private offering: { heading: number } | null = null;
  /**
   * The walker's pet (sim/walk/pet.ts moves it, sim/walk/cat.ts draws it), with the walker and the paper planes as it
   * sees them, and where it is drawn this frame. While it is petted the walker turns to it (`petTurn`, a heading).
   */
  private readonly pet = new Pet();
  private readonly cat: Cat;
  private readonly petWalker: PetWalker = { x: 0, z: 0, ground: 0, speed: 0, heading: 0 };
  private readonly petPlanes: PetPlane[] = [];
  private readonly petPlanePool: PetPlane[] = [];
  private readonly petPose = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly petHead = new Vector3();
  private petTurn: number | null = null;
  /** Who has said something about the cat and when (on the walk's clock), when anyone last did, and how many times in all. */
  private readonly catRemarks = new Map<number, number>();
  private lastCatRemark = -Infinity;
  private catRemarkCount = 0;
  /**
   * The walker in pieces after being reset (wreck.ts), or null; where the pieces are drawn this frame; how many times
   * it has happened (which picks the ways the pieces go); whether the cat has meowed at them and someone has said
   * something yet; and seconds left of the ForceField they come back inside.
   */
  private wreck: Wreck | null = null;
  private readonly wreckPose: WreckPose = { head: { x: 0, y: 0, z: 0, q: [0, 0, 0, 1], floor: 0 }, body: { x: 0, y: 0, z: 0, q: [0, 0, 0, 1], heading: 0, tilt: 0, floor: 0 }, hat: null };
  private wrecks = 0;
  /**
   * Red light, green light (redLight.ts): the round being played, how many have been started (which picks how long
   * its lights last), how the last one ended, and the walker's figure, which carries how far the watcher has turned
   * for the world to draw (WalkToPlane.redLight).
   */
  private game: RedLight | null = null;
  private games = 0;
  private readonly gameEnd: WalkReadout["gameEnd"] = { kind: null, key: 0, time: 0 };
  private gameFigure: { userData: Record<string, unknown> } | null = null;
  private catCalled = false;
  private wreckRemarked = false;
  private forceField = 0;
  /** What the camera follows while the walker is in pieces: their head, as Roblox's camera does a dead character's. */
  private readonly headView = { x: 0, y: 0, z: 0, ground: 0 };
  /** Seconds walked since the visit began or began again, and when in them the walker first moved (null until then): the clock for "Speedrunner". */
  private walkClock = 0;
  private setOffAt: number | null = null;
  /** The page's drawing of the bubbles, how many it was last given, and a point to work with. */
  private bubbleViewer: ((bubbles: readonly BubbleView[], marks: readonly MarkView[]) => void) | null = null;
  private bubblesPassed = 0;
  /** Per bubble drawn: whether it is drawn as "...", and how old it was when it last changed between that and its words (-1 if never). */
  private bubbleFar = new Map<number, { minimized: boolean; at: number }>();
  private readonly bubbleAt = new Vector3();
  /** The jumps, landings and drawn footfalls already heard, so that each makes its sound once. */
  private readonly heard = { jumps: 0, landings: 0, footfalls: 0 };
  /** The walker is being walked, by the keys or the stick pushed far enough for their steps to be heard. */
  private pushing = false;
  /** Seconds left in which a drawn footfall makes no sound (STEP_QUIET). */
  private stepQuiet = 0;
  /** On foot there is the breeze, and no wind. */
  private readonly walkingSound: Pick<SoundScene, "breeze" | "airspeed"> = { breeze: 1, airspeed: 0 };
  /** The walker's backpack (sim/walk/backpack.ts): a paper plane from the start, as Roblox's StarterPack gives a tool, and the ticket once taken. */
  private readonly backpack = new Backpack();
  /** The backpack as the walker, the controls and the page were last told of it (Backpack.turn). */
  private backpackSeen = -1;
  /** The paper planes thrown (paperPlane.ts), what they fly through, how they are drawn, and what happened to them this frame. */
  private readonly paperPlanes = new PaperPlanes();
  private readonly planeWorld: PaperPlaneWorld;
  private readonly planeView: PaperPlaneView;
  /** The red envelopes hidden about the walk (envelopes.ts) and how they are drawn, on a clock of their own that runs while the walk is drawn. */
  private readonly hunt: EnvelopeHunt;
  private readonly envelopeView: EnvelopeView;
  private huntClock = 0;
  /** Someone near is to remark on the envelope just found: when (on the hunt's clock), and where the walker found it; or null. */
  private findRemark: { at: number; x: number; z: number; line: string } | null = null;
  /** The treat the walker carries (treats.ts), one at a time, and how many treats have been remarked on so far. */
  private treat: Treat | null = null;
  private treatRemarks = 0;
  /** What the walker's hand carries for the world while the treat is held out (treats.ts HeldTreat, `offerTreat`): one, kept up to date. */
  private readonly heldOut: HeldTreat = { kind: "tanghulu", left: 0, bites: 0, snatch: () => this.snatchTreat() };
  /** Seconds until the seller's box beeps for a treat just handed over, paid for by scanning its card; null with none to come. */
  private payBeep: number | null = null;
  /** Roblox's Shift Lock was switched on (`toggleShiftLock`); `shiftLocked` says whether it is in force. */
  private shiftLock = false;
  /** How far over the walker's shoulder the camera was last asked to look from (m): Shift Lock's offset, or 0. */
  private shoulderAsked = 0;
  private readonly planeEvents: PlaneEvent[] = [];
  private readonly planeRandom: () => number;
  /** The walker's kite (kite.ts), what it flies in and through, how it is drawn, and what happened to it this frame. */
  private readonly kite = new Kite();
  private readonly kiteWorld: KiteWorld;
  private readonly kiteView: KiteView;
  private readonly kiteEvents: KiteEvent[] = [];
  private readonly reelAt = new Vector3();
  private readonly handMoving: PlaneVector = { x: 0, y: 0, z: 0 };
  /** How long the walker has stood still with the kite up (s), whether someone has said something of it since it last went up, and the clock its streamers ripple by. */
  private kiteStill = 0;
  private kiteRemarked = false;
  private kiteRemarks = 0;
  private kiteClock = 0;
  /** Planes thrown out through the arch already, for "Paper Pilot". */
  private readonly planesOut = new Set<number>();
  /** Who has cried out at a paper plane: when (on the walk's clock), and how many times. */
  private readonly outbursts = new Map<number, { at: number; count: number }>();
  private readonly planeFrom = new Vector3();
  private readonly aimFrom = new Vector3();
  private readonly aimTo = new Vector3();
  private readonly aimRight = new Vector3();
  private readonly aimHead = new Vector3();
  private readonly promptSpot = new Vector3();
  /** Where the gate's opening falls in a capture (`captured`). */
  private readonly captureSight = new Vector3();
  private readonly aimScreen = { x: 0, y: 0 };
  private readonly bumped: PlaneVector = { x: 0, y: 0, z: 0 };
  /** The seats about the walk, and which the walker sits on (seats.ts). */
  private readonly seats: Seats;
  /** The world's wind bells (BELLS), once found; frames until they are looked for again; the world's clock when their strikes were last heard; how loud this frame's are. */
  private bells: { parent: unknown; userData: Record<string, unknown> } | null = null;
  private bellsLook = 0;
  private bellsHeardAt = -1;
  private readonly bellsLoud: number[] = [];
  /**
   * How far from where they are the walker is drawn (m, and radians of heading) while what is drawn settles onto a
   * seat they have just sat down on (SIT_EASE).
   */
  private readonly settling = { x: 0, y: 0, z: 0, heading: 0 };
  /**
   * Roblox's Click to Move (`clickToMove`): the way the walker is led along, or null. `follower` leads them from
   * waypoint to waypoint; `goal` is where the click asked them to go, and `landing` where it landed; `seat` the seat
   * clicked on, which they walk on into once the way ends, for `into` seconds so far (null until then); `rise` that
   * they are to get up from the seat they sit on first; `slow` how long they have hardly moved; and `again` how many
   * times the way has been found again.
   */
  private way: { walk: WayWalk; landing: Landing; seat: number | null; person: Vec3Tuple | null } | null = null;
  /** The marker over where the walker is led, or over where a click had no way to, and how long it has been up (s); null without one. */
  private wayMark: { kind: "goal" | "failed"; key: number; x: number; y: number; z: number; age: number } | null = null;
  private wayMarks = 0;
  /** The trail of dots along the way (wayView.ts), and what a click can land on (clickToMove.ts PickWorld). */
  private readonly wayView: WayView;
  private readonly pickWorld: PickWorld;
  private readonly pickFrom = new Vector3();
  private readonly pickAlong = new Vector3();
  private readonly markSpot = new Vector3();

  constructor(
    private readonly sim: Sim,
    private readonly flight: FlightSession,
    private readonly route: WalkToPlane,
  ) {
    const world = sim.world;
    this.state = createWalkState(route.start);
    this.ground = walkingGround(route);
    this.walker = new Walker(sim.scene, world.collision, world.bounds.ceiling + 100);
    this.walker.setAvatar(loadAvatar(this.avatarStore));
    this.cat = new Cat(sim.scene);
    this.cat.visible = this.walker.avatar.pet !== "none";
    this.voices = new Voices(route.voices ?? []);
    this.talk = new Talk(
      this.voices,
      route.voices ?? [],
      (treat) => this.giveTreat(treat),
      (game) => this.startGame(game),
    );
    this.talkers = (route.voices ?? []).filter((voice) => voice.dialog && voice.dialog.prompt.trim().length > 0).length;
    this.badges = new Badges(browserStore(BADGES_KEY), (badge) => this.listener.onBadge?.(badge));
    this.backpack.add("paperPlane");
    this.backpack.add("kite");
    this.planeRandom = sim.ctx.rng("paper planes");
    this.planeWorld = this.createPlaneWorld();
    this.planeView = new PaperPlaneView(sim.scene, route);
    this.kiteWorld = this.createKiteWorld();
    this.kiteView = new KiteView(sim.scene, route);
    this.hunt = new EnvelopeHunt(route.hidingSpots ?? [], browserStore(ENVELOPES_KEY));
    this.envelopeView = new EnvelopeView(sim.scene, route, this.hunt);
    this.seats = new Seats(route.seats ?? [], WALK);
    this.wayView = new WayView(sim.scene);
    this.pickWorld = this.createPickWorld();
    this.camera = new WalkCamera(sim.camera, world.collision, route, HEAD_MIDDLE);
    flight.skipWalk = () => this.skipToAir();
    flight.park(route.plane);
    this.camera.avoid(flight.parkedPlane);
    this.camera.reset(this.state, this.state.heading);
    flight.controls.setOnFoot(true);
    this.refresh();
    if (sim.ctx.debug && window.__sim) window.__sim.walk = this.debugHandle();
  }

  /** Tells the page what happens on the walk. */
  listen(listener: WalkListener): void {
    this.listener = listener;
  }

  /**
   * The walker plays one of Roblox's chat emotes (sim/walk/emotes.ts), as "/e" and its name in the chat or a pick
   * from the emote wheel does. Only on foot, and not sitting; false if it was not played.
   */
  emote(emote: ChatEmote): boolean {
    // Not sitting: Roblox's Animate script plays emotes only standing.
    if (this.stage !== "walking" || this.wreck || this.seats.seated !== null) return false;
    this.walker.emote(emote);
    this.badges.played(emote, EMOTES.length);
    this.sim.requestFrame();
    return true;
  }

  /**
   * The walker says `text` in the chat, as in Roblox: it goes up in a bubble over their head, and whoever is near
   * answers a greeting, thanks or a goodbye. "/e" and the name of one of Roblox's emotes plays it instead
   * (sim/walk/emotes.ts), and nothing is said. Only on foot.
   */
  say(text: string): ChatResult {
    if (this.stage !== "walking") return null;
    const command = emoteCommand(text);
    if (command) {
      if ("emote" in command) this.emote(command.emote);
      return command;
    }
    const s = this.state;
    const said = this.voices.chat(text, s.x, s.y + WALK.height, s.z);
    if (said === null) return null;
    this.passBubbles();
    this.sim.requestFrame();
    return { said };
  }

  /**
   * Starts a conversation with voice `voice` (sim/walk/talk.ts), as a click on the bubble over their head does in
   * Roblox. From too far away the page is told so instead ("tooFarToTalk"). Only on foot; true if it started.
   */
  talkTo(voice: number): boolean {
    if (this.stage !== "walking" || this.wreck) return false;
    const started = this.talk.start(voice, this.headNow());
    if (started === "far") this.listener.onEvent?.("tooFarToTalk");
    if (started !== "started") return false;
    this.badges.talkedWith(voice, this.talkers);
    this.passBubbles();
    this.sim.requestFrame();
    return true;
  }

  /** The walker picks choice `n` of those offered in a conversation, or the goodbye after them with `n` one past the last. True if it was picked. */
  pick(n: number): boolean {
    if (this.stage !== "walking") return false;
    const s = this.state;
    if (!this.talk.pick(n, [s.x, s.y + WALK.height, s.z])) return false;
    this.passBubbles();
    this.sim.requestFrame();
    return true;
  }

  /** The conversation going on, as the page shows it: with whom, and the walker's choices while they may pick. Null with none. */
  talkView(): TalkView | null {
    return this.talk.view();
  }

  /** How many red envelopes are found, of how many are hidden about the walk (envelopes.ts). */
  envelopeCount(): { found: number; total: number } {
    return { found: this.hunt.count, total: this.hunt.total };
  }

  /** Hides every red envelope again, found or not, for the hunt to start over (the pause menu's "Hide them again"). */
  hideEnvelopes(): void {
    this.hunt.reset();
    this.findRemark = null;
    this.sim.requestFrame();
  }

  /** Awards a badge won in the air, which the page hears of. */
  award(badge: BadgeId): boolean {
    return this.badges.award(badge);
  }

  /** Every badge there is (sim/walk/badges.ts), won or not, as the pause menu lists them. */
  badgeList(): BadgeView[] {
    return this.badges.list();
  }

  /**
   * The page is taking a capture of the view as it is now, on foot or in the air (Roblox's Captures): with the
   * gate's opening in the picture, that wins "Wish You Were Here".
   */
  captured(): void {
    const landmark = this.route.landmark;
    if (!landmark) return;
    const camera = this.sim.camera;
    camera.updateMatrixWorld();
    const sight = this.captureSight.set(landmark[0], landmark[1], landmark[2]);
    if (sight.distanceTo(camera.position) > POSTCARD_FARTHEST) return;
    // Into the camera's own frame, where it looks along -z, and then onto the picture, -1 to 1 across and up it.
    sight.applyMatrix4(camera.matrixWorldInverse);
    if (sight.z >= -camera.near) return;
    sight.applyMatrix4(camera.projectionMatrix);
    if (Math.abs(sight.x) > POSTCARD_FRAME || Math.abs(sight.y) > POSTCARD_FRAME) return;
    this.badges.award("postcard");
  }

  /** What the walker wears (sim/walk/avatar.ts). */
  get avatar(): Readonly<Avatar> {
    return this.walker.avatar;
  }

  /** Dresses the walker as `avatar` says, and keeps it for later visits, as Roblox keeps an avatar on the account. */
  setAvatar(avatar: Readonly<Avatar>): void {
    const worn = readAvatar(avatar);
    this.walker.setAvatar(worn);
    saveAvatar(this.avatarStore, worn);
    // The pet comes or goes with it; one that comes appears beside the walker.
    const pet = worn.pet !== "none" && this.stage !== "flying";
    if (pet && !this.cat.visible) this.pet.reset(this.petSees(), this.ground);
    this.cat.visible = pet;
    if (pet) this.drawPet(1, 0);
    this.sim.requestFrame();
  }

  /** True while the avatar editor's view of the walker is up (`dress`). */
  get dressed(): boolean {
    return this.dressing !== null;
  }

  /**
   * Opens the avatar editor's view of the walker, or with null closes it. Open, the camera swings round to their
   * front and has them stand where `frame` says, beside the editor, at a distance that has them fill most of the
   * space there; the walker stands still, the view can still be turned and zoomed, and any conversation ends.
   * Closed, the view swings back to where it was. Called again while open, it moves them to a new `frame` (the
   * window changed size, say).
   */
  dress(frame: AvatarFrame | null): void {
    const camera = this.camera;
    if (frame) {
      if (this.stage !== "walking") return;
      // A walker in pieces is put back together at the start at once, to be dressed.
      if (this.wreck) this.comeBack();
      const opening = !this.dressing;
      if (opening) {
        this.dressing = { heading: camera.heading, tilt: camera.tiltDown, distance: camera.wanted };
        this.walker.emote(null);
        this.stopWay();
        this.talk.stop();
        this.passBubbles();
      }
      this.dressFrame = { ...frame };
      // From as far as has the walker, hat and all, fill DRESS_FILL of the space beside the editor.
      const tanUp = Math.tan((this.sim.camera.fov * Math.PI) / 360);
      const distance = Math.min(DRESS_FURTHEST, Math.max(DRESS_NEAREST, DRESS_TALL / (DRESS_FILL * Math.max(0.2, frame.tall) * 2 * tanUp)));
      camera.setZoomRange([DRESS_NEAREST, DRESS_FURTHEST]);
      camera.setDistance(distance);
      camera.setSubject(frame.x, frame.y, DRESS_MIDDLE);
      if (opening) {
        // A walker on a seat keeps facing its way; one standing turns, if need be, to where they can be seen from.
        if (this.seats.seated === null) this.state.heading = this.dressHeading(distance);
        camera.swingTo(this.state.heading + Math.PI, DRESS_TILT);
      }
    } else if (this.dressing) {
      const was = this.dressing;
      this.dressing = null;
      this.dressFrame = null;
      camera.setZoomRange(null);
      camera.swingTo(was.heading, was.tilt);
      camera.setDistance(was.distance);
      camera.setSubject(0, 0, 0);
    }
    this.sim.requestFrame();
  }

  /**
   * Which way the walker should face for the avatar editor to see their front from `distance` (as the camera counts
   * it): the way they face, if the camera has room there (DRESS_ROOM of it, nothing built in the way) with floor all
   * the way out under it, so that nobody and nothing stands between; or else the nearest way round that has, looked
   * for DRESS_TURN at a time either side; or, if none has, the way with the most room.
   */
  private dressHeading(distance: number): number {
    const s = this.state;
    const arm = this.dressArm;
    let best = s.heading;
    let most = -1;
    for (let i = 0; i <= Math.round(Math.PI / DRESS_TURN) * 2; i++) {
      const heading = s.heading + (i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2) * DRESS_TURN;
      let room = this.camera.roomFor(s.x, s.y + HEAD_MIDDLE, s.z, heading + Math.PI, DRESS_TILT, distance, arm);
      // Out across the floor under the camera: where there is none, something stands between (or the floor ends).
      const across = Math.hypot(arm.x, arm.z);
      if (across > 1e-6) {
        for (let along = DRESS_CLEAR_FROM; along < room * across; along += 0.1) {
          if (this.route.floor(s.x + (arm.x / across) * along, s.z + (arm.z / across) * along) === null) {
            room = along / across;
            break;
          }
        }
      }
      if (room >= DRESS_ROOM * distance) return heading;
      if (room > most) {
        most = room;
        best = heading;
      }
    }
    return best;
  }

  /** The hotbar: the tools in the walker's backpack, in their slots, and which is held (sim/walk/backpack.ts). */
  backpackView(): SlotView[] {
    return this.backpack.views();
  }

  /** Slot `slot` of the hotbar picked (0 is the first), by its number key or a click or a tap on it: its tool comes out, or goes away if held. Only on foot. */
  selectSlot(slot: number): void {
    if (this.stage !== "walking" || this.wreck) return;
    this.backpack.select(slot);
    this.backpackChanged();
  }

  /** A shoulder button on a controller: LB (`way` -1) or RB (1) steps along the hotbar, and both at once put the tool away, as in Roblox. Only on foot. */
  shoulder(way: 1 | -1): void {
    if (this.stage !== "walking" || this.wreck) return;
    this.backpack.shoulder(way, performance.now() / 1000);
    this.sim.requestFrame();
  }

  /**
   * What a click of the held mouse, a tap on the view or R2 does, as with a Roblox tool: with the paper plane held
   * it is thrown, at whatever is in the middle of the view or where the finger tapped (`at`: x and y from -1 to 1
   * across and up the view); with the kite held its line is tugged; with the ticket held it is shown; with a treat
   * held a bite is taken (treats.ts). With nothing
   * held a click is what E does (`use`), and a tap nothing. Only on foot, and not while the walker is offering
   * incense, with the sticks in their hand.
   */
  activate(at: { x: number; y: number } | null = null): void {
    if (this.stage !== "walking" || this.dressing || this.offering || this.wreck) return;
    const held = this.backpack.held;
    if (held === "paperPlane") this.throwPlane(at);
    else if (held === "kite") this.tugKite();
    else if (held === "ticket") this.showTicket();
    else if (held === "tanghulu" || held === "sweetPotato") this.biteTreat();
    else if (at === null) this.use();
  }

  /**
   * What a right click on the view does with Roblox's Click to Move on, or a tap with Tap to Move
   * (ControlOptions.clickToMove), as its ClickToMoveController does: looks along the view through `at` (x and y from
   * -1 to 1 across and up it) for where it lands (clickToMove.ts pickWalk), finds a way across the floor to there
   * (findWay), and leads the walker along it, with a trail of dots and a marker bobbing over its end. A click on a
   * wall goes to the floor in front of it; on a table, a lantern or someone, to the floor beside them, and on someone
   * what the walker holds is used at them once there, as Roblox's activates the tool held on reaching a character
   * clicked on (a paper plane is thrown at their head); on a seat, the walker walks on into it at the end, and sits.
   * Sitting, they get up first. Where there is no way, a marker shakes where the click landed and the walker shakes
   * their head, as Roblox's plays its failure animation; on the sky nothing happens. Only on foot, and not while
   * bowing at the burner, in the avatar editor or in pieces.
   */
  clickToMove(at: { x: number; y: number }): ClickResult {
    if (this.stage !== "walking" || this.dressing || this.offering || this.wreck) return null;
    const landing = this.landing(at);
    if (!landing) return null;
    const seat = landing.kind === "top" ? this.seatAt(landing.x, landing.z) : null;
    // The seat they sit on already: nothing to do.
    if (seat !== null && seat === this.seats.seated) return null;
    this.stopWay();
    const s = this.state;
    const goal = landing.goal;
    const points = goal ? findWay(this.route, WALK, s.x, s.z, goal.x, goal.z) : null;
    const end = points?.[points.length - 1];
    // To a seat, the way must end near enough it to walk on into it.
    if (!goal || !points || !end || (seat !== null && seatGap(this.seats.seats[seat], end.x, end.z) > LEAD.seatReach)) {
      this.failWay(landing);
      return "failed";
    }
    const middle = seat !== null ? this.seats.seats[seat].position : null;
    const voices = this.route.voices ?? [];
    const person = seat === null ? (voices[clickedOn(voices, landing)]?.head ?? null) : null;
    this.way = {
      walk: new WayWalk(points, goal, middle && { x: middle[0], y: middle[1], z: middle[2] }, this.seats.seated !== null),
      landing,
      seat,
      person,
    };
    this.wayView.show(points, trailDots(points));
    this.wayView.mark(null);
    // The marker stands over the way's end, or over the seat to be sat on.
    const over = seat !== null ? this.seats.seats[seat].position : null;
    this.wayMark = over
      ? { kind: "goal", key: ++this.wayMarks, x: over[0], y: over[1], z: over[2], age: 0 }
      : { kind: "goal", key: ++this.wayMarks, x: end.x, y: end.y, z: end.z, age: 0 };
    this.sim.requestFrame();
    return "walking";
  }

  /** Stops Click to Move leading the walker, if it is, and takes its trail and marker away, as Roblox's CleanupPath does. */
  stopWay(): void {
    if (!this.way) return;
    this.way = null;
    this.wayView.clear();
    if (this.wayMark?.kind === "goal") this.wayMark = null;
    this.sim.requestFrame();
  }

  /**
   * Has the page draw the bubbles over people's heads, and over those the walker can talk to the bubble that says
   * so: `viewer` is told where they are on the screen each frame the view is drawn while there are any, and once
   * more with none when the last goes. Null stops it.
   */
  showBubbles(viewer: ((bubbles: readonly BubbleView[], marks: readonly MarkView[]) => void) | null): void {
    this.bubbleViewer = viewer;
    this.bubblesPassed = -1;
    this.passBubbles();
  }

  // ----- The frame loop (Pilot) -------------------------------------------

  step(dt: number): void {
    if (this.stage === "flying") {
      this.flight.step(dt);
      return;
    }
    if (this.forceField > 0) this.forceField = Math.max(0, this.forceField - dt);
    if (this.wreck) {
      this.stepWreck(dt);
      return;
    }
    this.copyState(this.previous);
    let input = this.still;
    // While the avatar editor is up the walker stands still for their portrait.
    if (this.stage === "walking" && !this.dressing) {
      // The keys are read against the way the view looks; through the walker's own eyes they face that way too.
      input = this.flight.controls.readWalk(this.input);
      input.view = this.camera.heading;
      // In Shift Lock, as through their own eyes, they face the way the view looks (Roblox's CameraRelative rotation).
      input.faceView = this.camera.firstPerson || this.shiftLocked();
      // Click to Move leads the walker along its way, unless the keys take over.
      this.leadWay(input);
      // Moving or jumping stops an emote, as in Roblox.
      if (input.forward !== 0 || input.right !== 0 || input.jump) this.walker.emote(null);
    }
    // The prompt to offer incense, held down: held long enough with the walker in reach, the incense is offered.
    const atBurner = this.stage === "walking" && !this.dressing && this.prompt() === "incense";
    if (this.incenseHold.step(dt, this.stage === "walking" && !this.dressing && this.flight.controls.useHeld, atBurner)) this.offerIncense();
    const s = this.state;
    const from = s.y;
    const rising = s.vy;
    const wasSeated = this.seats.seated !== null;
    // Sitting, the keys move nothing and only a jump gets the walker up; walking into a seat, or coming down on one,
    // sits them on it. Not while bowing at the burner, nor while the avatar editor is up.
    const free = this.stage === "walking" && !this.dressing && !this.offering && input !== this.still;
    const sat = stepAmongSeats(this.seats, s, input, this.ground, dt, this.route.headroom, free);
    this.pushing = this.seats.seated === null && Math.hypot(input.right, input.forward) > STEPS_PUSHED;
    if (wasSeated && this.seats.seated === null) this.listener.onEvent?.("stood");
    this.followWay(dt);
    // Offering, and standing still, the walker turns to face the burner (through their own eyes they face the view);
    // petting the cat, to face the cat.
    if (this.petTurn !== null && (this.pet.state.petting <= 0 || input.forward !== 0 || input.right !== 0)) this.petTurn = null;
    // Standing still a moment with the kite up, to face the kite.
    this.kiteStill = this.kite.flying && input.forward === 0 && input.right === 0 && !input.jump ? this.kiteStill + dt : 0;
    const facing = this.offering?.heading ?? this.petTurn ?? (this.kiteStill >= KITE_FACING ? Math.atan2(-(this.kite.at.x - s.x), -(this.kite.at.z - s.z)) : null);
    if (facing !== null && this.seats.seated === null && input !== this.still && !input.faceView && input.forward === 0 && input.right === 0) {
      const off = wrapHeading(facing - s.heading);
      const most = OFFER_TURN_MOST * dt;
      s.heading = wrapHeading(s.heading + Math.min(most, Math.max(-most, off * (1 - Math.exp(-dt / OFFER_TURN_EASE)))));
    }
    const rise = s.y - from;
    if (sat !== null) {
      this.satDown();
    } else if (s.grounded && rise > STEP_NOTICED) {
      // Up a step, or onto something in a jump: the feet are on it, and what is drawn starts from where they were.
      this.previous.y += rise;
      this.climbing -= rise;
    }
    this.hearJumps(rising, dt);
    if (this.stage === "walking" && !this.dressing) this.findEnvelope();
    if (this.cat.visible) this.stepPet(dt);
  }

  /**
   * The walker has just sat down on a seat (stepAmongSeats put them on it): what is drawn starts from where they were
   * and settles onto it (SIT_EASE), and any emote stops, as Roblox's play only standing.
   */
  private satDown(): void {
    const s = this.state;
    const from = this.previous;
    const settling = this.settling;
    settling.x += from.x - s.x;
    settling.y += from.y - s.y;
    settling.z += from.z - s.z;
    settling.heading += wrapHeading(from.heading - s.heading);
    this.copyState(from);
    this.walker.emote(null);
    this.flight.sound.play("thump", SIT_THUMP);
    this.listener.onEvent?.("seated");
  }

  frame(blend: number, frameSeconds: number): void {
    this.fadeOn(frameSeconds);
    if (this.stage === "flying") {
      this.flight.frame(blend, frameSeconds);
      if (this.flight.profile.id === "dragon") this.badges.award("dragon");
      if (this.flight.runReadout()?.result?.all) this.badges.award("luckyrun");
      return;
    }
    this.flight.frameParked(frameSeconds);
    if (this.wreck) {
      this.drawWreck(blend, frameSeconds);
      return;
    }
    const settling = this.settling;
    this.walker.seated = this.seats.seated !== null;
    if (this.jumped) {
      this.copyState(this.previous);
      this.walker.snap();
      this.climbing = 0;
      settling.x = settling.y = settling.z = settling.heading = 0;
      this.jumped = false;
      // The walker was put somewhere: so is the cat, beside them.
      this.pet.reset(this.petSees(), this.ground);
    }
    if (settling.x !== 0 || settling.y !== 0 || settling.z !== 0 || settling.heading !== 0) {
      const keep = Math.exp(-frameSeconds / SIT_EASE);
      settling.x *= keep;
      settling.y *= keep;
      settling.z *= keep;
      settling.heading *= keep;
      if (Math.abs(settling.x) + Math.abs(settling.y) + Math.abs(settling.z) < 0.002 && Math.abs(settling.heading) < 0.002) settling.x = settling.y = settling.z = settling.heading = 0;
    }
    if (this.climbing !== 0) {
      this.climbing *= Math.exp(-frameSeconds / STEP_EASE);
      if (this.climbing > -0.002) this.climbing = 0;
    }
    // Draw the walker between the last two steps, so motion is smooth at any refresh rate.
    const s = this.state;
    const from = this.previous;
    const pose = this.pose;
    pose.x = from.x + (s.x - from.x) * blend + settling.x;
    pose.y = from.y + (s.y - from.y) * blend + this.climbing + settling.y;
    pose.z = from.z + (s.z - from.z) * blend + settling.z;
    pose.heading = from.heading + wrapHeading(s.heading - from.heading) * blend + settling.heading;
    pose.stride = from.stride + (s.stride - from.stride) * blend;
    pose.ground = from.ground + (s.ground - from.ground) * blend;
    pose.vy = s.vy;
    pose.aloft = !s.grounded;

    this.turnView(frameSeconds);
    // With a finger the camera follows the walker round, as Roblox's does on a touch screen.
    this.camera.follow = this.flight.controls.byFinger;
    this.camera.update(pose, frameSeconds);
    this.walker.fade(this.camera.walkerShown, frameSeconds);
    // Through the walker's own eyes, how wide the view is says where they hold a tool.
    const view = this.sim.camera;
    this.walker.viewWidth(Math.tan((view.fov * Math.PI) / 360) * view.aspect);
    if (this.route.light) this.walker.light(this.route.light(pose.x, pose.y + HEAD_MIDDLE / 2, pose.z, this.lightHere));
    // A shoulder button pressed a moment ago, unless the other came with it (Backpack.shoulder).
    this.backpack.tick(performance.now() / 1000);
    if (this.backpack.turn !== this.backpackSeen) this.backpackChanged();
    this.eatTreat(frameSeconds);
    this.offerTreat();
    this.walker.update(pose, this.route.floor, frameSeconds);
    this.walker.shield(this.forceField, frameSeconds);
    // The sticks are planted once the bows are done, or as soon as they stop (the walker moving or jumping, say).
    if (this.offering && this.walker.emoteNow !== "bow") this.plantIncense(true);
    this.flyKite(frameSeconds);
    this.flyPlanes(frameSeconds);
    this.drawEnvelopes(frameSeconds);
    this.drawWay(frameSeconds);
    if (this.cat.visible) this.drawPet(blend, frameSeconds);
    this.ringBells();

    // A step heard as each drawn foot comes down, unless it came down with a landing just now, which was heard.
    const footfalls = this.walker.footfalls;
    if (footfalls !== this.heard.footfalls) {
      this.heard.footfalls = footfalls;
      if (this.stepQuiet === 0 && this.stepsHeard()) this.flight.sound.play("step", this.pace());
    }
    this.stepQuiet = Math.max(0, this.stepQuiet - frameSeconds);
    this.flight.sound.setScene(this.walkingSound);

    this.stepGame(frameSeconds);
    // Whoever the walker comes near says something, and a conversation moves on.
    if (this.stage === "walking") {
      this.voices.update(s.x, s.z, this.ticket, frameSeconds);
      const ended = this.talk.update(this.headNow(), frameSeconds);
      if (ended === "walkedAway" || ended === "noReply") this.listener.onEvent?.(ended);
      this.awardWalking(frameSeconds);
      this.remarkOnCat();
    }
    this.passBubbles();
  }

  /** While paused the walker stands still, but the view can still be looked around. */
  whilePaused(frameSeconds: number): boolean {
    if (this.stage === "flying") return this.flight.whilePaused(frameSeconds);
    // The view fades in after starting again from the pause menu, whether or not the walk has been resumed yet.
    if (this.arriving > 0) this.arriving = Math.max(0, this.arriving - frameSeconds);
    let changed = this.flight.warmUp();
    // A world may only place its sun as it first draws: the plane's light and the walker's shadow follow it.
    if (this.flight.relight()) changed = true;
    if (this.walker.sunMoved()) {
      if (this.wreck) this.walker.drawWreck(this.wreckPose, this.ground, 0);
      else this.walker.update(this.pose, this.route.floor, 0);
      changed = true;
    }
    const moved = this.turnView(frameSeconds);
    if (!moved && !this.camera.settling && !this.walker.fading) return changed;
    this.camera.update(this.wreck ? this.headView : this.pose, frameSeconds);
    this.walker.fade(this.camera.walkerShown, frameSeconds);
    this.envelopeView.update(this.huntClock, this.sim.camera);
    // The trail's dots are sized for how far they are from the camera, which has moved.
    this.drawWay(0);
    // The kite's line and streamers are laid out facing the camera, which has moved.
    this.kiteView.update(this.kite, this.walker.reelPoint(this.reelAt), this.sim.camera, this.pageHeight(), this.kiteClock);
    this.passBubbles();
    return true;
  }

  describe(): string[] {
    if (this.stage === "flying") return this.flight.describe();
    const s = this.state;
    const camera = this.camera;
    return [
      `on foot at ${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}   heading ${Math.round((((-s.heading * DEG) % 360) + 360) % 360)}°   ${s.speed.toFixed(1)} m/s${s.grounded ? "" : "   in the air"}${this.seats.seated === null ? "" : `   sitting on seat ${this.seats.seated}`}`,
      `view ${camera.firstPerson ? "through their eyes" : `${camera.arm.toFixed(1)} m back`}   tilted ${Math.round(camera.tiltDown * DEG)}° down   ${this.flight.controls.mouseCaptured ? "mouse held" : "mouse free"}`,
      `${this.stage}   ticket ${this.ticket ? "yes" : "no"}   ${this.prompt() ?? "nothing to do here"}${this.talk.with === null ? "" : `   talking with voice ${this.talk.with}`}`,
      ...(this.wreck ? [`in pieces: back at the start in ${Math.max(0, RESPAWN.wait - this.wreck.time).toFixed(1)} s`] : this.forceField > 0 ? [`ForceField for ${this.forceField.toFixed(1)} s`] : []),
      ...(this.kite.out ? [`kite ${this.kite.state}   ${this.kite.line.toFixed(1)} m of line out   in ${this.kite.wind.toFixed(1)} m/s of wind`] : []),
    ];
  }

  debugInfo(): Record<string, unknown> {
    return { stage: this.stage, ticket: this.ticket, ...this.flight.debugInfo() };
  }

  dispose(): void {
    if (window.__sim?.walk) delete window.__sim.walk;
    this.listener = {};
    this.floorPreview?.dispose();
    this.floorPreview = null;
    this.walker.dispose();
    this.cat.dispose();
    this.planeView.dispose();
    this.envelopeView.dispose();
    this.wayView.dispose();
    this.flight.controls.setOnFoot(false);
    this.camera.release();
    this.flight.dispose();
  }

  // ----- What the page can ask and change -------------------------------------

  /** How many seats the walk has to sit on (WalkToPlane.seats), for the page to say how to sit where there are any. */
  get seatCount(): number {
    return this.seats.seats.length;
  }

  readout(out: WalkReadout): WalkReadout {
    out.stage = this.stage;
    out.prompt = this.prompt();
    out.ticket = this.ticket;
    out.fade = this.fade();
    const near = out.prompt === "talk" ? this.talk.nearest(this.headNow()) : null;
    out.with = near === null ? null : this.talk.name(near);
    out.talkTurn = this.talk.turn;
    out.firstPerson = this.camera.firstPerson;
    this.aimPoint(out.aim);
    this.promptPoint(out.prompt, out.promptAt);
    out.hold = this.incenseHold.ring;
    out.holdPhase = this.incenseHold.phase;
    out.fallen = this.wreck !== null;
    out.shiftLock = this.shiftLocked();
    out.game = this.game ? this.game.light : null;
    out.gameEnd.kind = this.gameEnd.kind;
    out.gameEnd.key = this.gameEnd.key;
    out.gameEnd.time = this.gameEnd.time;
    this.markPoint(out.wayMark);
    return out;
  }

  /** Where Click to Move's marker is on the view, and how it is drawn now (WalkReadout.wayMark). */
  private markPoint(out: WalkReadout["wayMark"]): void {
    const mark = this.wayMark;
    out.kind = null;
    out.shown = false;
    if (!mark || this.stage !== "walking" || this.wreck) return;
    out.kind = mark.kind;
    out.key = mark.key;
    markerPose(mark.kind, mark.age, out.pose);
    const camera = this.sim.camera;
    camera.updateMatrixWorld();
    const at = this.markSpot.set(mark.x, mark.y, mark.z).project(camera);
    out.x = at.x;
    out.y = at.y;
    out.shown = at.z < 1 && Math.abs(at.x) < 1.5 && Math.abs(at.y) < 1.5;
  }

  /**
   * Shift with Roblox's Shift Lock Switch on (ControlOptions.shiftLockSwitch): switches Shift Lock on or off, as
   * Roblox's MouseLockController does. While it is on, the walker faces the way the view looks and steps sideways
   * and back without turning, and the camera looks from over their right shoulder (WalkCamera.setShoulder). As in
   * Roblox, it is for the keys and the mouse only, and not with Click to Move. Returns whether it is on now.
   */
  toggleShiftLock(): boolean {
    const controls = this.flight.controls;
    if (this.stage !== "walking" || !this.flight.options.shiftLockSwitch || this.flight.options.clickToMove || controls.byFinger || controls.usingPad) return false;
    this.shiftLock = !this.shiftLock;
    this.sim.requestFrame();
    return this.shiftLock;
  }

  /**
   * Shift Lock is on and in force: on foot and walking, played with the keys and the mouse with its switch on, and
   * not in the avatar editor or in pieces. A finger or a controller, the switch turned off, or Click to Move turned
   * on (with which Roblox's MouseLockController offers no Shift Lock) turns it off, as Roblox's does when it stops
   * being had.
   */
  private shiftLocked(): boolean {
    if (!this.shiftLock) return false;
    const controls = this.flight.controls;
    if (!this.flight.options.shiftLockSwitch || this.flight.options.clickToMove || controls.byFinger || controls.usingPad) {
      this.shiftLock = false;
      return false;
    }
    return this.stage === "walking" && this.dressing === null && this.wreck === null;
  }

  /**
   * What E, Enter or a tap on the prompt does: takes the ticket at the booth, boards at the plane, talks to whoever is
   * near. At an incense burner it begins the hold that offers incense, which goes on while what pressed it is held
   * (Controls.useHeld); `instant` offers it at once, as Enter on the prompt's button does where there is no holding it.
   * Nothing while an offering is under way: the walker is bowing, and none of this should cut in; nor while they are in
   * pieces.
   */
  use(instant = false): void {
    if (this.stage !== "walking" || this.dressing || this.offering || this.wreck) return;
    const prompt = this.prompt();
    if (prompt === "incense") {
      if (instant) this.offerIncense();
      else this.incenseHold.begin();
    } else if (prompt === "talk") {
      const voice = this.talk.nearest(this.headNow());
      if (voice !== null) this.talkTo(voice);
    } else if (prompt === "pet") {
      this.petCat();
    } else if (prompt === "ticket") {
      this.ticket = true;
      // The ticket goes into the backpack, as a tool given in a Roblox game goes into the lowest empty slot.
      this.backpack.add("ticket");
      this.backpackChanged();
      this.badges.award("ticket");
      this.walker.hop();
      this.flight.sound.play("chime");
      this.voices.ticketTaken(this.state.x, this.state.z);
      this.listener.onEvent?.("ticket");
    } else if (prompt === "board") {
      this.badges.award("aboard");
      if (this.setOffAt !== null && this.walkClock - this.setOffAt <= SPEEDRUN_TIME) this.badges.award("speedrun");
      this.stage = "boarding";
      this.boarding = 0;
      this.arriving = 0;
      // Nothing is held out to the world from the plane.
      this.offerTreat();
      this.stopWay();
      this.seats.rise();
      // The kite comes down: there is no flying it from a seat in the plane.
      this.kite.pack();
      this.walker.hop();
      this.walker.emote(null);
      this.flight.sound.play("rush");
      // Talk stops as the walker boards.
      this.talk.stop();
      this.voices.hush();
      this.passBubbles();
      // From here the walker is not theirs to walk, and the mouse is given back for the flight.
      this.flight.controls.setOnFoot(false);
      this.listener.onEvent?.("boarding");
    }
  }

  /** Straight into the air from the gate, without the rest of the walk or the fade, as for a course chosen on the start card. */
  skipToAir(): void {
    if (this.stage === "flying") return;
    this.dress(null);
    this.ticket = true;
    this.boarding = null;
    this.arriving = 0;
    this.takeOff(false);
  }

  /** Back to the plaza, on foot and without a ticket, with the plane waiting at the gate again. */
  restart(): void {
    // In pieces, put back together.
    if (this.wreck) {
      this.wreck = null;
      this.walker.mend();
    }
    this.forceField = 0;
    this.endGame(null);
    if (this.dressing) {
      // Straight back to the visit's own first view, not to the one before the avatar editor opened.
      this.dressing = null;
      this.dressFrame = null;
      this.camera.setZoomRange(null);
      this.camera.setSubject(0, 0, 0);
    }
    this.flight.park(this.route.plane);
    this.camera.avoid(this.flight.parkedPlane);
    this.seats.reset();
    this.stopWay();
    this.wayMark = null;
    this.wayView.mark(null);
    placeWalker(this.state, this.route.start.position, this.route.start.heading);
    this.camera.reset(this.state, this.state.heading);
    // An offering under way is dropped, sticks and all.
    this.plantIncense(false);
    this.incenseHold.clear();
    this.voices.reset();
    this.talk.reset();
    this.walkClock = 0;
    this.setOffAt = null;
    this.stage = "walking";
    this.ticket = false;
    // As a Roblox character comes back with what the StarterPack gives, and nothing in hand: no ticket, no treat.
    this.backpack.remove("ticket");
    if (this.treat) this.backpack.remove(this.treat.kind);
    this.treat = null;
    this.payBeep = null;
    this.backpack.putAway();
    this.backpackChanged();
    this.paperPlanes.clear();
    this.planesOut.clear();
    this.planeView.object.visible = true;
    // A kite still drifting off from a fall stays gone; a new one is in the backpack.
    this.kite.pack();
    this.kiteRemarked = false;
    this.envelopeView.object.visible = true;
    this.findRemark = null;
    this.pet.forgetPlanes();
    this.petTurn = null;
    this.catRemarks.clear();
    this.cat.visible = this.walker.avatar.pet !== "none";
    this.boarding = null;
    this.arriving = FADE_IN;
    this.walker.visible = true;
    this.jumped = true;
    this.flight.controls.setOnFoot(true);
    this.refresh();
    this.listener.onEvent?.("restart");
  }

  /**
   * Resets the walker as Roblox resets a character from its menu (Humanoid.Health set to 0): they fall apart where
   * they stand with an "oof", their head knocked off and their hat with it (wreck.ts), dropping whatever they held and
   * leaving any conversation or offering; the camera follows the head, as Roblox's follows a dead character's. Their
   * cat comes over to the head and meows at it, and whoever is near says something. RESPAWN.wait seconds later
   * (Players.RespawnTime) they are back at the start (`restart`), with no fade, inside a ForceField for
   * RESPAWN.forceField seconds (SpawnLocation.Duration). Only on foot and not while boarding, already in pieces or
   * being dressed in the avatar editor. True if it happened.
   */
  respawn(): boolean {
    if (this.stage !== "walking" || this.wreck || this.dressing) return false;
    const s = this.state;
    this.walker.emote(null);
    // Roblox's Died ends a path, and with it the trail and the marker.
    this.stopWay();
    this.wayMark = null;
    this.wayView.mark(null);
    // Off any seat, which the pieces fall from.
    if (this.seats.seated !== null) {
      this.seats.rise();
      this.listener.onEvent?.("stood");
    }
    this.plantIncense(false);
    this.incenseHold.clear();
    this.talk.stop();
    this.petTurn = null;
    // A kite in the air flies off as the line parts.
    this.kite.part(this.kiteEvents);
    this.backpack.putAway();
    this.backpackChanged();
    this.wrecks++;
    this.wreck = new Wreck({ x: s.x, y: s.y, z: s.z, heading: s.heading, vx: s.vx, vy: s.vy, vz: s.vz }, this.ground, 0x5eed + this.wrecks * 7919, this.walker.hatLow);
    this.wreck.pose(1, this.wreckPose);
    // The camera follows the head down to the floor; looking level or up at it, it would go under the floor and be
    // pulled into the head, so it swings up to look down on the pieces.
    if (!this.camera.firstPerson && this.camera.tiltDown < WRECK_TILT) this.camera.swingTo(this.camera.heading, WRECK_TILT);
    this.walker.fallApart();
    this.forceField = 0;
    this.catCalled = false;
    this.wreckRemarked = false;
    this.flight.sound.play("oof");
    this.passBubbles();
    this.listener.onEvent?.("fallen");
    this.sim.requestFrame();
    return true;
  }

  /** The walker is back at the start after falling apart, whole again, inside a ForceField; the view cuts straight there, as Roblox's does. */
  private comeBack(): void {
    this.restart();
    this.arriving = 0;
    this.forceField = RESPAWN.forceField;
    this.walker.shield(this.forceField, 0);
  }

  /** Moves the pieces on by `dt` seconds, with their sounds, and the cat after the head; once RESPAWN.wait is up, back to the start. */
  private stepWreck(dt: number): void {
    const wreck = this.wreck;
    if (!wreck) return;
    wreck.step(dt);
    const pieces = wreck.pose(1, this.wreckPose);
    for (const event of wreck.events) {
      const at = event.what === "head" ? pieces.head : event.what === "hat" && pieces.hat ? pieces.hat : pieces.body;
      const camera = this.sim.camera.position;
      const away = Math.hypot(at.x - camera.x, at.y - camera.y, at.z - camera.z);
      const near = 0.5 ** (Math.max(0, away - MEOW_NEAR) / MEOW_FADE);
      if (event.what === "head") this.flight.sound.play("bonk", event.strength * near);
      else this.flight.sound.play("thump", event.strength * near * (event.what === "hat" ? 0.35 : 1));
    }
    if (this.cat.visible) this.stepPet(dt);
    if (wreck.time >= RESPAWN.wait) this.comeBack();
  }

  /** Draws the walker in pieces between the last two steps, the camera following their head; the paper planes and the cat go on as ever. */
  private drawWreck(blend: number, frameSeconds: number): void {
    const wreck = this.wreck;
    if (!wreck) return;
    const pieces = wreck.pose(blend, this.wreckPose);
    const view = this.headView;
    view.x = pieces.head.x;
    view.y = pieces.head.y - HEAD_MIDDLE;
    view.z = pieces.head.z;
    view.ground = pieces.head.floor;
    this.turnView(frameSeconds);
    this.camera.follow = this.flight.controls.byFinger;
    this.camera.update(view, frameSeconds);
    this.walker.fade(this.camera.walkerShown, frameSeconds);
    if (this.route.light) this.walker.light(this.route.light(pieces.body.x, pieces.body.floor + 0.3, pieces.body.z, this.lightHere));
    this.walker.drawWreck(pieces, this.ground, frameSeconds);
    this.walker.shield(0, frameSeconds);
    this.backpack.tick(performance.now() / 1000);
    if (this.backpack.turn !== this.backpackSeen) this.backpackChanged();
    this.flyKite(frameSeconds);
    this.flyPlanes(frameSeconds);
    this.drawEnvelopes(frameSeconds);
    if (this.cat.visible) this.drawPet(blend, frameSeconds);
    this.ringBells();
    this.flight.sound.setScene(this.walkingSound);
    if (this.stage === "walking") {
      this.voices.update(this.state.x, this.state.z, this.ticket, frameSeconds);
      this.remarkOnWreck();
    }
    this.passBubbles();
  }

  /**
   * The walker touches a red envelope still hidden (envelopes.ts): it is found, with its chime, the page is told so
   * that it shows the blessing in it and the count, the last of them wins "Good Fortune", and a moment later whoever
   * is near says something.
   */
  private findEnvelope(): void {
    const s = this.state;
    const find = this.hunt.touch(s.x, s.y, s.z, this.huntClock, WALK.radius, WALK.height);
    if (!find) return;
    this.flight.sound.play("find");
    this.listener.onFind?.(find);
    if (find.count >= find.total) this.badges.award("fortune");
    const lines = FIND_REACTIONS.lines;
    this.findRemark = { at: this.huntClock + FIND_REACTIONS.after, x: s.x, z: s.z, line: lines[(find.count - 1) % lines.length] };
    this.sim.requestFrame();
  }

  /** Moves the hunt's clock on and draws the envelopes; and says the remark on one just found when its moment comes. */
  private drawEnvelopes(frameSeconds: number): void {
    this.huntClock += frameSeconds;
    this.envelopeView.update(this.huntClock, this.sim.camera);
    const remark = this.findRemark;
    if (!remark || this.huntClock < remark.at) return;
    this.findRemark = null;
    if (this.stage !== "walking") return;
    const voices = this.route.voices ?? [];
    let nearest = -1;
    let best: number = FIND_REACTIONS.near;
    for (let i = 0; i < voices.length; i++) {
      const head = voices[i].head;
      const away = Math.hypot(head[0] - remark.x, head[2] - remark.z);
      if (away < best) {
        best = away;
        nearest = i;
      }
    }
    if (nearest < 0) return;
    this.voices.speak(nearest, remark.line);
    this.passBubbles();
  }

  /** Whoever is nearest where the walker fell apart, within WRECK_REACTIONS.near, says something, once, a moment after. */
  private remarkOnWreck(): void {
    const wreck = this.wreck;
    if (!wreck || this.wreckRemarked || wreck.time < WRECK_REACTIONS.after) return;
    this.wreckRemarked = true;
    const voices = this.route.voices ?? [];
    const body = this.wreckPose.body;
    let nearest = -1;
    let best: number = WRECK_REACTIONS.near;
    for (let i = 0; i < voices.length; i++) {
      const head = voices[i].head;
      const away = Math.hypot(head[0] - body.x, head[2] - body.z);
      if (away < best) {
        best = away;
        nearest = i;
      }
    }
    if (nearest < 0) return;
    const lines = WRECK_REACTIONS.lines;
    this.voices.speak(nearest, lines[(this.wrecks - 1) % lines.length]);
    this.passBubbles();
  }

  // ----- Inside -----------------------------------------------------------------

  /**
   * The sounds of the walker leaving the ground in a jump and coming down again, as Roblox's: a jump's sound each
   * time; on landing, a thud only from a long fall (sim/audio/sound.ts, LANDING), and a step if they come down
   * walking. `rising` is their upward speed before this step of `dt` seconds.
   */
  private hearJumps(rising: number, dt: number): void {
    const s = this.state;
    const sound = this.flight.sound;
    if (s.jumps !== this.heard.jumps) {
      this.heard.jumps = s.jumps;
      sound.play("jump");
    }
    if (s.landings !== this.heard.landings) {
      this.heard.landings = s.landings;
      // As fast as they were coming down when the feet met the ground: gravity's pull over this step added in.
      sound.play("land", WALK.gravity * dt - rising);
      if (this.stepsHeard()) {
        sound.play("step", this.pace());
        this.stepQuiet = STEP_QUIET;
      }
    }
  }

  /** Whether the walker's steps are heard now (STEPS_FASTER, STEPS_PUSHED). */
  private stepsHeard(): boolean {
    const s = this.state;
    return this.stage === "walking" && s.grounded && s.speed > STEPS_FASTER && this.pushing;
  }

  /**
   * Starts a round of red light, green light, as someone's answer in a conversation does (WalkDialogChoice.starts),
   * where the world has somewhere to play it (WalkToPlane.redLight). A round already on starts again.
   */
  private startGame(game: WalkGame): void {
    const course = this.route.redLight;
    if (game !== "redLight" || !course || this.stage !== "walking" || this.wreck) return;
    this.games++;
    this.game = new RedLight(course.finish, 0x9e37 + this.games * 7919);
    this.flight.sound.play("chime");
  }

  /** Ends the round, if one is on, and has the watcher turn their back again. */
  private endGame(kind: "caught" | "won" | null): void {
    const game = this.game;
    if (!game) return;
    this.game = null;
    if (this.gameFigure) delete this.gameFigure.userData.redLight;
    if (kind === null) return;
    this.gameEnd.kind = kind;
    this.gameEnd.key++;
    this.gameEnd.time = game.time;
  }

  /**
   * Moves a round of red light, green light on: a bell as the light goes red, a chime as it goes green; a walker
   * seen moving falls apart and comes back at the start, as one reset does; one who gets to the top has won, and
   * wins its badge. Boarding, or being reset some other way, ends the round with nothing said.
   */
  private stepGame(frameSeconds: number): void {
    const game = this.game;
    if (!game) return;
    if (this.stage !== "walking" || this.wreck) return this.endGame(null);
    const s = this.state;
    const event = game.step(frameSeconds, this.seats.seated === null ? s.speed : 0, s.grounded ? s.y : null);
    this.gameFigure ??= this.sim.scene.getObjectByName("walker") ?? null;
    if (this.gameFigure) this.gameFigure.userData.redLight = game.look;
    if (event === "red") this.flight.sound.play("bell", 0.8);
    else if (event === "green") this.flight.sound.play("chime");
    else if (event === "caught") {
      this.endGame("caught");
      this.respawn();
    } else if (event === "won") {
      this.endGame("won");
      this.badges.award("redlight");
      this.flight.sound.play("find");
    }
  }

  /** How fast the walker goes, 0 at a walk to 1 at a run, for how their steps sound. */
  private pace(): number {
    return Math.min(1, Math.max(0, (this.state.speed - WALK.walk) / (WALK.run - WALK.walk)));
  }

  /**
   * The badges a frame of walking may win: "Welcome to Heaven's Gate" with the walker's first move (the walk is drawn
   * behind the start card too, before the visit has begun), "High Ground" standing on something where there is no
   * floor, and "Making Friends" once someone has said hello back. It also runs the clock for "Speedrunner", from
   * that first move.
   */
  private awardWalking(frameSeconds: number): void {
    const s = this.state;
    this.walkClock += frameSeconds;
    if (this.setOffAt === null && s.speed > SETTING_OFF) {
      this.setOffAt = this.walkClock;
      this.badges.award("welcome");
    }
    // Standing on top of something, not sitting on a seat (which stands on the floor too).
    if (s.grounded && this.seats.seated === null && this.route.floor(s.x, s.z) === null) this.badges.award("highground");
    if (this.voices.greeted > 0) this.badges.award("friends");
  }

  /** Tells the walker, the controls and the page what the backpack now holds and which tool is in hand. */
  private backpackChanged(): void {
    this.backpackSeen = this.backpack.turn;
    const held = this.backpack.held;
    this.walker.hold(held);
    this.kite.hold(held === "kite" && this.stage === "walking" && !this.wreck);
    this.flight.controls.setHolding(held !== null);
    this.offerTreat();
    this.listener.onEvent?.("backpack");
    this.sim.requestFrame();
  }

  /**
   * Throws the paper plane in the walker's hand, if there is one in it yet, at whatever is in the middle of the view,
   * at `at` on the screen (x and y from -1 to 1), or at the world's point `toward`: the walker turns that way, the plane
   * leaves their hand, and the next comes into it a moment later.
   */
  private throwPlane(at: { x: number; y: number } | null, toward: Vector3 | null = null): void {
    if (!this.walker.planeReady) return;
    const s = this.state;
    const target = toward ?? this.aimAt(at, this.aimTo);
    if (Math.hypot(target.x - s.x, target.z - s.z) > 0.3) s.heading = Math.atan2(-(target.x - s.x), -(target.z - s.z));
    const from = this.walker.releasePoint(s.x, s.y, s.z, s.heading, this.planeFrom);
    let aimX = target.x - from.x;
    let aimY = target.y - from.y;
    let aimZ = target.z - from.z;
    if (Math.hypot(aimX, aimY, aimZ) < 0.5) {
      // Something right at the hand: straight on the way the walker faces.
      aimX = -Math.sin(s.heading);
      aimY = 0;
      aimZ = -Math.cos(s.heading);
    }
    this.paperPlanes.throw(from, { x: aimX, y: aimY, z: aimZ }, { x: s.vx, y: s.grounded ? 0 : s.vy, z: s.vz }, this.planeRandom);
    this.walker.flick();
    this.walker.emote(null);
    this.flight.sound.play("toss");
    this.sim.requestFrame();
  }

  /** The walker holds up the ticket to show it, and those near who have something to say about a ticket say it. */
  private showTicket(): void {
    this.walker.showTicket();
    this.voices.ticketTaken(this.state.x, this.state.z);
    this.passBubbles();
    this.sim.requestFrame();
  }

  /**
   * A treat handed over in a conversation (WalkDialogChoice.gives, as a Roblox shop hands over a tool on
   * DialogChoiceSelected): it goes into the lowest empty slot of the backpack, and into the walker's hand if that is
   * empty, as a game hands a tool straight to the hand with Humanoid:EquipTool; the seller's box beeps a moment later,
   * paid. False with a treat still carried, one at a time, or nowhere to put it.
   */
  private giveTreat(kind: WalkTreat): boolean {
    if (this.stage !== "walking" || this.wreck || this.treat !== null) return false;
    if (!this.backpack.add(kind)) return false;
    this.treat = new Treat(kind);
    if (this.backpack.held === null) this.backpack.equip(kind);
    this.walker.eat(this.treat.remaining, null);
    this.backpackChanged();
    this.payBeep = PAY_BEEP;
    return true;
  }

  /** A click with a treat in hand: a bite begins, if the last is over (Treat.bite), and any dance stops for it. */
  private biteTreat(): void {
    const treat = this.treat;
    if (!treat || this.backpack.held !== treat.kind || !treat.bite()) return;
    this.walker.emote(null);
    this.sim.requestFrame();
  }

  /**
   * The treat carried, each frame: the bite under way moves on, heard as it is taken (a crunch of sugar, or the soft
   * bite of a sweet potato), and the first bite of each treat remarked on by someone near; once the last is eaten and
   * the hand back down, the treat is gone from the backpack, as a food tool is Destroyed. A treat put away mid-bite
   * leaves the bite where it was. And the seller's box beeps once a treat has been paid for.
   */
  private eatTreat(dt: number): void {
    if (this.payBeep !== null) {
      this.payBeep -= dt;
      if (this.payBeep <= 0) {
        this.payBeep = null;
        this.flight.sound.play("paid");
      }
    }
    const treat = this.treat;
    if (!treat) return;
    let step: TreatStep;
    if (this.backpack.held === treat.kind) step = treat.step(dt);
    else step = treat.cancel();
    if (step === "bitten") {
      this.flight.sound.play(treat.kind === "tanghulu" ? "crunch" : "munch", treat.remaining / treat.bites);
      if (treat.remaining === treat.bites - 1) this.remarkOnTreat();
      this.sim.requestFrame();
    } else if (step === "finished") {
      this.treat = null;
      this.backpack.remove(treat.kind);
      this.backpackChanged();
      this.badges.ate(treat.kind, TREAT_KINDS.length);
      return;
    }
    this.walker.eat(treat.remaining, treat.biteTime);
    if (treat.biteTime !== null) this.sim.requestFrame();
  }

  /**
   * Whoever is nearest the walker, within `near` metres and not talking with them, says one of `lines`, in turn: of
   * the treat they have started on (TREAT_REACTIONS), or of the one just snatched from them (SNATCHED).
   */
  private remarkOnTreat({ lines, near }: { lines: readonly string[]; near: number } = TREAT_REACTIONS): void {
    const voices = this.route.voices ?? [];
    const s = this.state;
    let nearest = -1;
    let best: number = near;
    for (let i = 0; i < voices.length; i++) {
      if (this.talk.with === i) continue;
      const head = voices[i].head;
      const away = Math.hypot(head[0] - s.x, head[2] - s.z);
      if (away < best) {
        best = away;
        nearest = i;
      }
    }
    if (nearest < 0) return;
    this.voices.speak(nearest, lines[this.treatRemarks++ % lines.length]);
    this.passBubbles();
  }

  /**
   * Shows the world the treat in the walker's hand, as `userData.treat` on the hand (treats.ts HeldTreat), while one
   * is held out on foot, and takes it down otherwise: in the plane, in pieces, in the avatar editor, or with the
   * treat put away, eaten or taken.
   */
  private offerTreat(): void {
    const treat = this.treat;
    const out = treat !== null && this.backpack.held === treat.kind && this.stage === "walking" && !this.wreck && !this.dressing;
    if (out) {
      this.heldOut.kind = treat.kind;
      this.heldOut.left = treat.remaining;
      this.heldOut.bites = treat.bites;
    }
    this.walker.holdOut(out ? this.heldOut : null);
  }

  /**
   * The treat held out is snatched (HeldTreat.snatch, by the world: one of the gate's macaques grabbing it): it is
   * gone from the walker's hand and backpack for good, a bite under way and all, as a food tool is Destroyed. The
   * walker cries out after it, shaking their head, the grab is heard, someone near says something, and the walker
   * wins "Monkey Business". False if there is no treat held out to take.
   */
  private snatchTreat(): boolean {
    const treat = this.treat;
    if (treat === null || this.backpack.held !== treat.kind || this.stage !== "walking" || this.wreck || this.dressing) return false;
    this.treat = null;
    this.backpack.remove(treat.kind);
    this.backpackChanged();
    this.walker.emote(null);
    this.walker.shakeHead();
    this.voices.walkerSays(snatchCry(treat.kind), this.headNow());
    this.remarkOnTreat(SNATCHED);
    this.flight.sound.play("snatch");
    this.badges.award("monkeybusiness");
    this.sim.requestFrame();
    return true;
  }

  /**
   * Where on the view a click, a controller's R2 or anything else without a spot of its own throws a paper plane (x
   * and y from -1 to 1 across and up it): through the walker's eyes the middle of the view, and from behind them
   * AIM_SHOULDER to the right of their head, wherever the camera is. Writes into `out` and returns it.
   */
  aimPoint(out: { x: number; y: number }): { x: number; y: number } {
    out.x = 0;
    out.y = 0;
    // Through the walker's eyes, and in Shift Lock, whose camera stands that far right already, the middle of the view.
    if (this.camera.firstPerson || this.shiftLocked() || this.stage !== "walking") return out;
    const camera = this.sim.camera;
    camera.updateMatrixWorld();
    const right = this.aimRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    const s = this.state;
    const point = this.aimHead.set(s.x, s.y + HEAD_MIDDLE, s.z).addScaledVector(right, AIM_SHOULDER).project(camera);
    // Only while the head is in front of the camera; it always is from behind the walker.
    if (point.z < 1) {
      out.x = point.x;
      out.y = point.y;
    }
    return out;
  }

  /**
   * Where on the view the prompt to take the ticket, to board or to offer incense is drawn, as Roblox draws a
   * ProximityPrompt: on its spot in the world (WalkToPlane's `prompt`, or above the window's spot or the plane; the
   * burner's own), whatever is in front of it. Not `shown` for any other prompt, or with the spot behind the camera or
   * well off the view. Writes into `out`.
   */
  promptPoint(prompt: WalkPrompt | null, out: { x: number; y: number; shown: boolean }): { x: number; y: number; shown: boolean } {
    out.shown = false;
    let at: Vector3;
    if (prompt === "incense" && this.route.incense) {
      const spot = this.route.incense.prompt;
      at = this.promptSpot.set(spot[0], spot[1], spot[2]);
    } else if (prompt === "pet") {
      at = this.cat.headPoint(this.promptSpot);
      at.y += PET_PROMPT_RAISE;
    } else if (prompt === "ticket" || prompt === "board") {
      const spot = prompt === "ticket" ? this.route.ticket : this.route.plane;
      at = spot.prompt
        ? this.promptSpot.set(spot.prompt[0], spot.prompt[1], spot.prompt[2])
        : this.promptSpot.set(spot.position[0], spot.position[1] + PROMPT_RAISE[prompt], spot.position[2]);
    } else {
      return out;
    }
    const camera = this.sim.camera;
    camera.updateMatrixWorld();
    at.project(camera);
    if (at.z < 1 && Math.abs(at.x) < 1.5 && Math.abs(at.y) < 1.5) {
      out.x = at.x;
      out.y = at.y;
      out.shown = true;
    }
    return out;
  }

  /**
   * What a throw is aimed at, from the camera through `at` on the screen (x and y from -1 to 1), or without one
   * through the aim (`aimPoint`): the first floor, top, built thing or rock along that line within AIM_FAR, or else
   * the point that far along it. Writes into `out` and returns it.
   */
  private aimAt(at: { x: number; y: number } | null, out: Vector3): Vector3 {
    const camera = this.sim.camera;
    camera.updateMatrixWorld();
    const from = this.aimFrom.setFromMatrixPosition(camera.matrixWorld);
    const spot = at ?? this.aimPoint(this.aimScreen);
    const way = out.set(spot.x, spot.y, 0.5).unproject(camera).sub(from).normalize();
    const { floor, top } = this.route;
    const collision = this.sim.world.collision;
    let along = 0.3;
    for (; along < AIM_FAR; along += Math.max(0.15, along * 0.02)) {
      const x = from.x + way.x * along;
      const y = from.y + way.y * along;
      const z = from.z + way.z * along;
      const ground = floor(x, z) ?? top?.(x, z) ?? null;
      if (ground !== null && y <= ground) break;
      if (this.planeWorld.solid?.(x, y, z, this.bumped)) break;
      if (collision && (ground === null || y > ground + 2) && collision.distance(x, y, z) < 0.1) break;
    }
    return out.multiplyScalar(Math.min(along, AIM_FAR)).add(from);
  }

  // ----- Click to Move ---------------------------------------------------------

  /** Where a click at `at` on the view (x and y from -1 to 1 across and up it) lands on the walk, looking from the camera (clickToMove.ts pickWalk); null on the sky. */
  private landing(at: { x: number; y: number }): Landing | null {
    const camera = this.sim.camera;
    camera.updateMatrixWorld();
    const from = this.pickFrom.setFromMatrixPosition(camera.matrixWorld);
    const along = this.pickAlong.set(at.x, at.y, 0.5).unproject(camera).sub(from).normalize();
    return pickWalk(this.pickWorld, from.x, from.y, from.z, along.x, along.y, along.z, WALK.maxStep);
  }

  /** The seat whose top is at (x, z), give or take a few centimetres, or null. */
  private seatAt(x: number, z: number): number | null {
    const seats = this.seats.seats;
    let best: number | null = null;
    let nearest = 0.05;
    for (let i = 0; i < seats.length; i++) {
      const gap = seatGap(seats[i], x, z);
      if (gap <= nearest) {
        best = i;
        nearest = gap;
      }
    }
    return best;
  }

  /**
   * A click with no way to where it landed, or a way given up on: any way walked stops, the walker shakes their head,
   * as Roblox's plays its failure animation, and a marker shakes over the spot, with a dot under it, as Roblox's
   * FailureWaypoint does. Roblox puts these on whatever its ray finds from 2.5 studs over the spot to 10 studs under
   * that; where it finds nothing (high up a cliff, say), there are none.
   */
  private failWay(landing: Landing): void {
    this.stopWay();
    this.walker.shakeHead();
    // A spot on a wall is looked down from just in front of it.
    const back = landing.kind === "wall" ? 0.1 : 0;
    const across = Math.hypot(this.pickAlong.x, this.pickAlong.z) || 1;
    const x = landing.x - (this.pickAlong.x / across) * back;
    const z = landing.z - (this.pickAlong.z / across) * back;
    const route = this.route;
    const under = route.floor(x, z) ?? route.top?.(x, z) ?? route.ground?.(x, z) ?? null;
    const from = landing.y + 2.5 * STUD;
    if (under !== null && under <= from + 1e-6 && under >= from - 10 * STUD) {
      this.wayMark = { kind: "failed", key: ++this.wayMarks, x, y: under, z, age: 0 };
      this.wayView.mark({ x, y: under, z });
    } else {
      this.wayMark = null;
      this.wayView.mark(null);
    }
    this.sim.requestFrame();
  }

  /**
   * Click to Move, before a step: the walker is led along the way (clickToMove.ts WayWalk.lead). The keys that move
   * (W, A, S, D, the up and down arrows, a stick) let go of the way, as in Roblox; a jump does not.
   */
  private leadWay(input: WalkInput): void {
    const way = this.way;
    if (!way) return;
    if (input.forward !== 0 || input.right !== 0 || this.offering) {
      this.stopWay();
      return;
    }
    way.walk.lead(this.state.x, this.state.z, input.view, this.seats.seated !== null, input);
  }

  /**
   * Click to Move, after a step (clickToMove.ts WayWalk.follow): at the end of the way it stops, and if the click
   * landed on someone, whatever the walker holds is used at them, as Roblox's activates the tool held on reaching a
   * character clicked on (a paper plane is thrown at their head); sitting down ends it; a waypoint not reached in time,
   * or no way found again from where the walker got stuck, ends it as a click with no way.
   */
  private followWay(dt: number): void {
    const way = this.way;
    if (!way) return;
    const s = this.state;
    const step = way.walk.follow(s, this.seats.seated !== null, dt, () => findWay(this.route, WALK, s.x, s.z, way.walk.goal.x, way.walk.goal.z));
    if (step === "walking") return;
    if (step === "rerouted") {
      this.wayView.show(way.walk.follower.points, trailDots(way.walk.follower.points));
      return;
    }
    if (step === "failed") {
      this.failWay(way.landing);
      return;
    }
    this.stopWay();
    if (step === "arrived" && way.person) this.useAt(way.person);
  }

  /** What a click of a tool does (`activate`), aimed at the world's point `at` rather than at a spot on the view: a paper plane is thrown at it. */
  private useAt(at: Vec3Tuple): void {
    if (this.stage !== "walking" || this.dressing || this.offering || this.wreck) return;
    const held = this.backpack.held;
    if (held === "paperPlane") this.throwPlane(null, this.aimTo.set(at[0], at[1], at[2]));
    else if (held === "kite") this.tugKite();
    else if (held === "ticket") this.showTicket();
    else if (held === "tanghulu" || held === "sweetPotato") this.biteTreat();
  }

  /** Click to Move, each frame: the trail's dots, sized for how far they are from the camera, and the marker's clock. */
  private drawWay(frameSeconds: number): void {
    this.wayView.update(this.way ? this.way.walk.follower.next : 0, this.sim.camera);
    const mark = this.wayMark;
    if (!mark) return;
    mark.age += frameSeconds;
    if (mark.kind === "failed" && mark.age >= CLICK_TO_MOVE.failed) {
      this.wayMark = null;
      this.wayView.mark(null);
    }
  }

  /** What a click can land on: the walk's floor, the tops of what stands on it, its low walls, the ground about it, what is built, the waiting plane and the world's rock. */
  private createPickWorld(): PickWorld {
    const route = this.route;
    const collision = this.sim.world.collision;
    return {
      floor: route.floor,
      top: route.top,
      walls: route.walls,
      ground: route.ground,
      solids: route.solids,
      rock: collision ? (x, y, z) => collision.distance(x, y, z) : undefined,
      other: (ox, oy, oz, dx, dy, dz) => {
        const plane = this.flight.parkedPlane;
        if (!plane) return Infinity;
        // Round the plane's box first, then its parts: a click past the wings goes through.
        const outer = lineIntoBox(plane, ox, oy, oz, dx, dy, dz);
        if (outer === Infinity && !insideBox(plane, ox, oy, oz, 0, this.bumped)) return Infinity;
        let nearest = Infinity;
        for (const part of this.flight.parkedParts) nearest = Math.min(nearest, lineIntoBox(part, ox, oy, oz, dx, dy, dz));
        return nearest;
      },
    };
  }

  /**
   * What the kite flies in and through: the world's breeze, or else one of the walk's own; the walk's floor and what
   * stands on it, its walls, roofs and booth, the waiting plane, and the world's rock.
   */
  private createKiteWorld(): KiteWorld {
    const route = this.route;
    const collision = this.sim.world.collision;
    const solids: readonly SolidBox[] = route.solids ?? [];
    const normal = new Vector3();
    const breeze = route.breeze?.bind(route);
    const [startX, , startZ] = route.start.position;
    const [planeX, , planeZ] = route.plane.position;
    const apart = Math.hypot(startX - planeX, startZ - planeZ) || 1;
    const wayX = (startX - planeX) / apart;
    const wayZ = (startZ - planeZ) / apart;
    return {
      floor: route.floor,
      top: route.top,
      walls: route.walls,
      solid: (x, y, z, margin, out) => {
        for (const box of solids) if (insideBox(box, x, y, z, margin, out)) return true;
        const plane = this.flight.parkedPlane;
        if (!plane || !insideBox(plane, x, y, z, margin + 0.05, out)) return false;
        for (const part of this.flight.parkedParts) if (insideBox(part, x, y, z, margin, out)) return true;
        return false;
      },
      rock: collision
        ? (x, y, z, out) => {
            const distance = collision.distance(x, y, z);
            if (distance < KITE.rockClear * 3) {
              collision.normal(x, y, z, normal);
              out.x = normal.x;
              out.y = normal.y;
              out.z = normal.z;
            }
            return distance;
          }
        : undefined,
      air: (x, y, z, out) => {
        const time = this.sim.worldClock;
        if (breeze) return breeze(x, y, z, time, out);
        const speed = KITE_BREEZE.speed + KITE_BREEZE.gust * (0.5 + 0.5 * Math.sin(time * 0.37) * Math.sin(time * 0.11 + 1.3));
        out.x = wayX * speed;
        out.y = 0;
        out.z = wayZ * speed;
        return out;
      },
    };
  }

  /**
   * Flies the kite on by a frame from the reel in the walker's hand, and draws it: the reel turns as its line runs,
   * what happens to it is heard, the walker's head turns up to watch it, it wins "High Flyer" riding high enough over
   * the hand, and someone near says something of it.
   */
  private flyKite(frameSeconds: number): void {
    const reel = this.walker.reelPoint(this.reelAt);
    const s = this.state;
    this.handMoving.x = s.vx;
    this.handMoving.y = s.grounded ? 0 : s.vy;
    this.handMoving.z = s.vz;
    const events = this.kiteEvents;
    if (frameSeconds > 0) this.kite.step(Math.min(frameSeconds, 0.1), reel, this.handMoving, this.kiteWorld, events);
    this.walker.spinReel(this.kite.reeling * frameSeconds);
    for (const event of events) this.kiteEvent(event);
    events.length = 0;
    const kite = this.kite;
    this.walker.watch(kite.flying && !this.wreck ? kite.at : null);
    if (kite.flying && !this.wreck && this.stage === "walking") {
      if (kite.at.y - reel.y >= KITE.highFlyer) this.badges.award("kite");
      if (!this.kiteRemarked && kite.line >= KITE_REACTIONS.line) this.remarkOnKite();
    }
    this.kiteClock += frameSeconds;
    this.kiteView.update(kite, reel, this.sim.camera, this.pageHeight(), this.kiteClock);
  }

  /** A tug on the kite's line, as a click with the kite held does: heard as the line twangs. */
  private tugKite(): void {
    if (this.kite.tug(this.kiteEvents)) this.sim.requestFrame();
  }

  /** What happened to the kite, heard: the reel's clicks as the line runs off or is wound in, the line's twang at a tug or as it parts. */
  private kiteEvent(event: KiteEvent): void {
    if (event === "launched") {
      this.flight.sound.play("reel", 1);
      this.kiteRemarked = false;
    } else if (event === "reeled" || event === "snagged") this.flight.sound.play("reel", 0.2);
    else if (event === "tugged" || event === "parted") this.flight.sound.play("tug");
  }

  /** Whoever is nearest the walker, within KITE_REACTIONS.near, says something of the kite, once for each time it goes up. */
  private remarkOnKite(): void {
    this.kiteRemarked = true;
    const voices = this.route.voices ?? [];
    const s = this.state;
    let nearest = -1;
    let best: number = KITE_REACTIONS.near;
    for (let i = 0; i < voices.length; i++) {
      if (this.talk.with === i) continue;
      const head = voices[i].head;
      const away = Math.hypot(head[0] - s.x, head[2] - s.z);
      if (away < best) {
        best = away;
        nearest = i;
      }
    }
    if (nearest < 0) return;
    const lines = KITE_REACTIONS.lines;
    this.voices.speak(nearest, lines[this.kiteRemarks++ % lines.length]);
    this.passBubbles();
  }

  /** The page's height (CSS pixels), for what is drawn a few pixels wide. */
  private pageHeight(): number {
    return this.sim.renderer.domElement.clientHeight || window.innerHeight;
  }

  /** What the paper planes fly through: the walk's floor and what stands on it, its walls and roofs, the booth and the waiting plane, and the world's rock. */
  private createPlaneWorld(): PaperPlaneWorld {
    const route = this.route;
    const collision = this.sim.world.collision;
    const solids: readonly SolidBox[] = route.solids ?? [];
    const normal = new Vector3();
    return {
      floor: route.floor,
      top: route.top,
      walls: route.walls,
      headroom: route.headroom,
      ground: route.ground,
      solid: (x, y, z, out) => {
        for (const box of solids) if (insideBox(box, x, y, z, 0.02, out)) return true;
        const plane = this.flight.parkedPlane;
        if (!plane || !insideBox(plane, x, y, z, 0.05, out)) return false;
        for (const part of this.flight.parkedParts) if (insideBox(part, x, y, z, 0.03, out)) return true;
        return false;
      },
      rock: collision
        ? (x, y, z, out) => {
            if (collision.distance(x, y, z) > ROCK_TOUCH) return false;
            collision.normal(x, y, z, normal);
            out.x = normal.x;
            out.y = normal.y;
            out.z = normal.z;
            return true;
          }
        : undefined,
    };
  }

  /**
   * Moves the paper planes on by a frame and draws them: each one that comes down or strikes something is heard, a
   * person struck cries out, and one thrown out through the arch, past where the plane takes off, wins "Paper Pilot".
   */
  private flyPlanes(frameSeconds: number): void {
    const planes = this.paperPlanes.planes;
    const events = this.planeEvents;
    events.length = 0;
    if (frameSeconds > 0 && planes.length > 0) this.paperPlanes.step(Math.min(frameSeconds, 0.1), this.planeWorld, events);
    for (const event of events) this.planeEvent(event);
    const takeoff = this.route.takeoff;
    const outX = -Math.sin(takeoff.heading);
    const outZ = -Math.cos(takeoff.heading);
    const [tx, , tz] = takeoff.position;
    for (const plane of planes) {
      if (this.planesOut.has(plane.id)) continue;
      const past = (plane.x - tx) * outX + (plane.z - tz) * outZ;
      const thrownFrom = (plane.from.x - tx) * outX + (plane.from.z - tz) * outZ;
      if (past > 0 && thrownFrom < 0) {
        this.planesOut.add(plane.id);
        this.badges.award("paperpilot");
      }
    }
    this.planeView.update(planes, this.walker.sunDirection, this.walker.shadeColour);
  }

  /** A paper plane came down or struck something: it is heard, fainter the further off, and someone it struck cries out. */
  private planeEvent(event: PlaneEvent): void {
    const camera = this.sim.camera.position;
    const away = Math.hypot(event.x - camera.x, event.y - camera.y, event.z - camera.z);
    const strength = Math.min(1, event.speed / 7) * 0.5 ** (Math.max(0, away - PAPER_NEAR) / PAPER_FADE);
    if (strength > 0.04) this.flight.sound.play("paper", strength);
    if (event.on !== "top" || this.stage !== "walking") return;
    // Someone's head is what it struck or came down on, if one is that near.
    const voices = this.route.voices ?? [];
    let who = -1;
    let nearest = STRUCK_NEAR;
    for (let i = 0; i < voices.length; i++) {
      const head = voices[i].head;
      const off = Math.hypot(head[0] - event.x, head[2] - event.z);
      if (off < nearest && event.y < head[1] + 0.3 && event.y > head[1] - 1.6) {
        nearest = off;
        who = i;
      }
    }
    if (who < 0 || this.talk.with === who) return;
    const before = this.outbursts.get(who);
    if (before && this.walkClock - before.at < PLANE_REACTIONS.wait) return;
    const lines = event.what === "landed" ? PLANE_REACTIONS.onHead : PLANE_REACTIONS.struck;
    const count = before?.count ?? 0;
    this.outbursts.set(who, { at: this.walkClock, count: count + 1 });
    this.voices.speak(who, lines[count % lines.length]);
    this.passBubbles();
  }

  /**
   * What the walker can do where they stand: the ticket and boarding come before offering incense, that before talking,
   * talking before being told they need a ticket, and that before petting the cat, so that a walker at the plane without
   * a ticket is always told why they cannot board.
   */
  private prompt(): WalkPrompt | null {
    if (this.stage !== "walking" || this.wreck) return null;
    const { ticket, plane } = this.route;
    if (!this.ticket && within(this.state, ticket.position, ticket.reach)) return "ticket";
    const atPlane = within(this.state, plane.position, plane.reach);
    if (atPlane && this.ticket) return "board";
    // Offering bows and petting the cat bends down to it, neither of which is done sitting.
    const seated = this.seats.seated !== null;
    if (!seated && this.atBurner()) return "incense";
    if (this.talk.nearest(this.headNow()) !== null) return "talk";
    if (atPlane) return "needTicket";
    return !seated && this.nearPet() ? "pet" : null;
  }

  /** The walker as the cat sees them: in pieces, their head, which it goes to. */
  private petSees(): PetWalker {
    const s = this.state;
    const seen = this.petWalker;
    const head = this.wreck ? this.wreckPose.head : null;
    seen.x = head ? head.x : s.x;
    seen.z = head ? head.z : s.z;
    seen.ground = head ? head.floor : s.ground;
    seen.speed = head ? 0 : s.speed;
    seen.heading = s.heading;
    return seen;
  }

  /** Moves the cat on by `dt` seconds after the walker, with the paper planes about for it to go after. */
  private stepPet(dt: number): void {
    const planes = this.petPlanes;
    planes.length = 0;
    for (const plane of this.paperPlanes.planes) {
      const seen = this.petPlanePool[planes.length] ?? (this.petPlanePool[planes.length] = { id: 0, x: 0, y: 0, z: 0, above: 0, resting: false, still: 0 });
      seen.id = plane.id;
      seen.x = plane.x;
      seen.y = plane.y;
      seen.z = plane.z;
      seen.above = plane.above;
      seen.resting = plane.flight === "resting";
      seen.still = plane.still;
      planes.push(seen);
    }
    this.pet.step(dt, this.petSees(), this.ground, planes, this.wreck ? CAT_LOOK : WALK.height);
    // Sat by the head of a walker in pieces, it meows at it, once.
    if (this.wreck && !this.catCalled && this.pet.settled && this.wreck.time >= CAT_CALL) {
      this.catCalled = true;
      this.pet.call();
    }
    for (const event of this.pet.events) this.petEvent(event);
  }

  /**
   * The wind bells about the walk ring as their clappers strike them (BELLS): the strikes of the frame the world last
   * moved its bells in, each once, fainter the further from the camera.
   */
  private ringBells(): void {
    if (!this.bells?.parent) {
      this.bells = null;
      if (this.bellsLook-- > 0) return;
      this.bellsLook = BELLS_LOOK;
      this.bells = this.sim.scene.getObjectByName(BELLS) ?? null;
      if (!this.bells) return;
    }
    // The world moves its bells once a frame as its clock goes on; with the clock still they have not struck again.
    const clock = this.sim.worldClock;
    if (clock === this.bellsHeardAt) return;
    this.bellsHeardAt = clock;
    const strikes = this.bells.userData.strikes as readonly { x: number; y: number; z: number; strength: number }[] | undefined;
    if (!strikes?.length) return;
    const camera = this.sim.camera.position;
    const loud = this.bellsLoud;
    loud.length = 0;
    for (const strike of strikes) {
      const away = Math.hypot(strike.x - camera.x, strike.y - camera.y, strike.z - camera.z);
      const heard = Math.min(1, Math.max(0, strike.strength)) * 0.5 ** (Math.max(0, away - BELL_NEAR) / BELL_FADE);
      if (heard >= BELL_QUIET) loud.push(heard);
    }
    loud.sort((a, b) => b - a);
    for (let i = 0; i < Math.min(BELL_MOST, loud.length); i++) this.flight.sound.play("bell", loud[i]);
  }

  /** Something the cat did, heard: a meow, fainter the further off; the paper of a plane it pounced on. */
  private petEvent(event: PetEvent): void {
    const s = this.pet.state;
    const camera = this.sim.camera.position;
    const away = Math.hypot(s.x - camera.x, s.y - camera.y, s.z - camera.z);
    const near = 0.5 ** (Math.max(0, away - MEOW_NEAR) / MEOW_FADE);
    if (event === "meow") this.flight.sound.play("meow", near);
    else if (event === "caught") this.flight.sound.play("paper", 0.45 * near);
  }

  /** Draws the cat between its last two steps, lit as the spot it is on is lit. */
  private drawPet(blend: number, frameSeconds: number): void {
    if (!this.pet.ready) this.pet.reset(this.petSees(), this.ground);
    const from = this.pet.previous;
    const to = this.pet.state;
    const pose = this.petPose;
    pose.x = from.x + (to.x - from.x) * blend;
    pose.y = from.y + (to.y - from.y) * blend;
    pose.z = from.z + (to.z - from.z) * blend;
    pose.heading = from.heading + wrapHeading(to.heading - from.heading) * blend;
    this.cat.lightAt(this.route, pose.x, pose.y + 0.2, pose.z);
    this.cat.update(pose, to, frameSeconds, this.ground, this.walker.sunDirection, this.walker.shadeColour, this.walker.sunlitNow);
  }

  /**
   * Whether the prompt to pet the cat shows: it sits or lies still, not purring already, beside or in front of the
   * walker (PET_FACING) or sat a while (PET_NOTICE), with the middle of the walker's body within PETTING.reach of the
   * middle of its.
   */
  private nearPet(): boolean {
    if (!this.cat.visible || !this.pet.settled || this.pet.state.petting > 0) return false;
    const s = this.state;
    const c = this.pet.state;
    const dx = c.x - s.x;
    const dz = c.z - s.z;
    const across = Math.hypot(dx, dz);
    // The walker faces (-sin, -cos) of their heading.
    const behind = across > 0.05 && (-Math.sin(s.heading) * dx - Math.cos(s.heading) * dz) / across < PET_FACING;
    if (behind && c.idle < PET_NOTICE) return false;
    return Math.hypot(dx, s.y + ROOT_HEIGHT - (c.y + 0.2), dz) <= PETTING.reach;
  }

  /**
   * The walker pets the cat: it purrs a while with its eyes shut and hearts rising over it, the walker turned to it and
   * bent down to stroke it (the "pet" emote, sim/walk/emotes.ts), which wins "Purrfect Friends".
   */
  private petCat(): void {
    if (!this.pet.pet()) return;
    const s = this.state;
    const c = this.pet.state;
    this.petTurn = Math.atan2(-(c.x - s.x), -(c.z - s.z));
    this.walker.emote("pet");
    this.flight.sound.play("purr");
    this.badges.award("petcat");
    this.sim.requestFrame();
  }

  /** Someone the cat comes near says something about it, now and then, as people do to a cat. */
  private remarkOnCat(): void {
    if (!this.cat.visible || this.walkClock - this.lastCatRemark < CAT_REACTIONS.between) return;
    const voices = this.route.voices ?? [];
    const c = this.pet.state;
    for (let i = 0; i < voices.length; i++) {
      const head = voices[i].head;
      if (this.talk.with === i || Math.hypot(head[0] - c.x, head[2] - c.z) > CAT_REACTIONS.near) continue;
      const before = this.catRemarks.get(i);
      if (before !== undefined && this.walkClock - before < CAT_REACTIONS.again) continue;
      this.catRemarks.set(i, this.walkClock);
      this.lastCatRemark = this.walkClock;
      this.voices.speak(i, CAT_REACTIONS.lines[this.catRemarkCount++ % CAT_REACTIONS.lines.length]);
      this.passBubbles();
      return;
    }
  }

  /** Whether the prompt to offer incense shows: the world has a burner, the middle of the walker's body is within PROMPT_REACH of the prompt, and no offering is under way. */
  private atBurner(): boolean {
    const incense = this.route.incense;
    if (!incense || this.offering) return false;
    const s = this.state;
    const [x, y, z] = incense.prompt;
    return Math.hypot(s.x - x, s.y + ROOT_HEIGHT - y, s.z - z) <= PROMPT_REACH;
  }

  /**
   * The walker offers incense at the burner, as its prompt held through asks: three lit sticks come into their hand
   * as the flame catches, and they turn to the burner and bow three times (the "bow" emote, sim/walk/emotes.ts);
   * once the bows are done, or as soon as they stop, the sticks are planted (`plantIncense`).
   */
  private offerIncense(): void {
    const incense = this.route.incense;
    if (!incense || this.offering || this.stage !== "walking") return;
    const s = this.state;
    const [x, , z] = incense.prompt;
    this.offering = { heading: Math.atan2(-(x - s.x), -(z - s.z)) };
    this.walker.offer();
    this.walker.emote("bow");
    this.flight.sound.play("light");
    this.sim.requestFrame();
  }

  /**
   * Ends the offering under way, if one is: the sticks leave the walker's hand and, with `planted`, stand burning in
   * the burner (WalkToPlane.incense.light) as it rings, which wins "Incense Offering".
   */
  private plantIncense(planted: boolean): void {
    if (!this.offering) return;
    this.offering = null;
    this.walker.plant();
    if (!planted) return;
    this.route.incense?.light();
    this.flight.sound.play("bowl");
    this.badges.award("incense");
    this.sim.requestFrame();
  }

  /** Where the walker's head is now, as the conversations measure from it (not kept: the next call moves it). */
  private headNow(): readonly [number, number, number] {
    const s = this.state;
    this.head[0] = s.x;
    this.head[1] = s.y + WALK.height;
    this.head[2] = s.z;
    return this.head;
  }

  private fade(): number {
    const t = this.boarding;
    if (t !== null) {
      if (t < FADE_OUT) return t / FADE_OUT;
      if (t < FADE_OUT + FADE_HOLD) return 1;
      return Math.max(0, 1 - (t - FADE_OUT - FADE_HOLD) / FADE_IN);
    }
    return this.arriving > 0 ? this.arriving / FADE_IN : 0;
  }

  /** Moves the fades on by a frame, and boards the plane once the view is out. */
  private fadeOn(frameSeconds: number): void {
    if (this.arriving > 0) this.arriving = Math.max(0, this.arriving - frameSeconds);
    if (this.boarding === null) return;
    this.boarding += frameSeconds;
    if (this.stage === "boarding" && this.boarding >= FADE_OUT + FADE_HOLD / 2) this.takeOff(true);
    if (this.boarding >= FADE_OUT + FADE_HOLD + FADE_IN) this.boarding = null;
  }

  /**
   * The walker is aboard: they go from the view, and the plane leaves the gate for its takeoff point, along the
   * ground if `run` is asked for and the gate has room for it (FlightSession.depart), else from the takeoff point
   * at once.
   */
  private takeOff(run: boolean): void {
    if (this.wreck) {
      this.wreck = null;
      this.walker.mend();
    }
    this.forceField = 0;
    this.walker.shield(0, 0);
    this.talk.stop();
    this.walker.visible = false;
    this.planeView.object.visible = false;
    this.envelopeView.object.visible = false;
    this.kite.pack();
    this.kiteView.object.visible = false;
    this.cat.visible = false;
    this.stage = "flying";
    // Nobody at the gate is drawn a bubble or a marker from the air: those on the page now are taken off it.
    this.bubbleViewer?.([], []);
    this.offerTreat();
    this.flight.controls.setOnFoot(false);
    // The flight draws from as near as the world set the camera up to.
    this.camera.release();
    this.flight.depart(this.route.takeoff, run ? this.route.floor : undefined);
    this.listener.onEvent?.("boarded");
  }

  /**
   * Tells the page where the bubbles over people's heads are on the screen, from the camera as it is about to be
   * drawn, so that they keep to the heads as the view turns, and where the bubbles over those the walker can talk
   * to are. Once the last of them has gone, it is told so once.
   */
  private passBubbles(): void {
    const viewer = this.bubbleViewer;
    if (!viewer) return;
    const views: BubbleView[] = [];
    const marks: MarkView[] = [];
    if (this.stage === "walking") {
      const camera = this.sim.camera;
      camera.updateMatrixWorld();
      const bubbles = this.voices.bubbles;
      const far = new Map<number, { minimized: boolean; at: number }>();
      for (let i = 0; i < bubbles.length; i++) {
        const bubble = bubbles[i];
        // The walker's own bubbles keep over their head as drawn, wherever they have gone since.
        const piece = this.wreck ? this.wreckPose.head : null;
        const at =
          bubble.voice !== WALKER
            ? this.bubbleAt.set(bubble.head[0], bubble.head[1] + BUBBLE_ABOVE, bubble.head[2])
            : piece
              ? this.bubbleAt.set(piece.x, piece.y + WALK.headRadius + BUBBLE_ABOVE, piece.z)
              : this.bubbleAt.set(this.pose.x, this.pose.y + WALK.height + BUBBLE_ABOVE, this.pose.z);
        at.applyMatrix4(camera.matrixWorldInverse);
        // Not behind the camera, nor with the camera all but inside the speaker, nor too far off.
        const depth = -at.z;
        const away = at.length();
        if (depth < BUBBLE_NEAREST || away >= BUBBLE_FAR) continue;
        // Words or "...", and when it last changed between them: it swells again then, as when it came up.
        const before = this.bubbleFar.get(bubble.id);
        const minimized = before ? away > BUBBLE_MINIMIZE + (before.minimized ? -BUBBLE_SWAP : BUBBLE_SWAP) : away > BUBBLE_MINIMIZE;
        const swapped = before && before.minimized !== minimized ? bubble.age : (before?.at ?? -1);
        far.set(bubble.id, { minimized, at: swapped });
        // How many of the speaker's bubbles are newer (the list is oldest first). Far off only the newest is drawn.
        let stack = 0;
        for (let j = i + 1; j < bubbles.length; j++) if (bubbles[j].voice === bubble.voice) stack++;
        if (minimized && stack > 0) continue;
        at.applyMatrix4(camera.projectionMatrix);
        const look = bubbleLook(bubble.age);
        const size = swapped >= 0 ? Math.min(look.size, bubbleLook(bubble.age - swapped).size) : look.size;
        const fade = Math.min(1, (BUBBLE_FAR - away) / BUBBLE_FADE);
        views.push({ id: bubble.id, voice: bubble.voice, text: bubble.text, x: at.x, y: at.y, shown: look.shown * fade, size, stack, minimized, away });
      }
      this.bubbleFar = far;
      // Over whoever the walker can talk to, a bubble that says so, as far off as a bubble is drawn.
      const people = this.route.voices ?? [];
      const nearest = this.talk.nearest(this.headNow());
      for (let i = 0; i < people.length; i++) {
        // Nobody is talked to while the avatar editor is up.
        if (!this.talk.marked(i) || this.dressing) continue;
        const head = people[i].head;
        const at = this.bubbleAt.set(head[0], head[1] + MARK_ABOVE, head[2]).applyMatrix4(camera.matrixWorldInverse);
        const depth = -at.z;
        const away = at.length();
        if (depth < BUBBLE_NEAREST || away >= BUBBLE_FAR) continue;
        at.applyMatrix4(camera.projectionMatrix);
        const dialog = people[i].dialog!;
        marks.push({
          voice: i,
          x: at.x,
          y: at.y,
          unit: camera.projectionMatrix.elements[5] / depth,
          shown: Math.min(1, (BUBBLE_FAR - away) / BUBBLE_FADE),
          purpose: dialog.purpose ?? "help",
          tone: dialog.tone ?? "neutral",
          away,
          nearest: i === nearest,
        });
      }
    }
    if (views.length === 0 && marks.length === 0 && this.bubblesPassed === 0) return;
    this.bubblesPassed = views.length + marks.length;
    viewer(views, marks);
  }

  /** Puts the walker and the camera where the walk now says they are and has the view drawn again. */
  private refresh(): void {
    this.frame(1, 0);
    this.sim.requestFrame();
  }

  /**
   * Turns and zooms the view by what the mouse, the fingers, the wheel and the keys have asked since the last
   * frame. True if they asked for anything.
   */
  private turnView(frameSeconds: number): boolean {
    const controls = this.flight.controls;
    const look = controls.takeLook(this.lookInput);
    const wheel = controls.takeZoom();
    const presses = controls.takePadZoom();
    const keys = controls.viewKeys(this.viewKeys);
    // In Shift Lock the camera looks from over the walker's right shoulder, as Roblox's does.
    const shoulder = this.shiftLocked() ? AIM_SHOULDER : 0;
    const shifted = shoulder !== this.shoulderAsked;
    this.shoulderAsked = shoulder;
    this.camera.setShoulder(shoulder);
    // Nothing turns the view while the walker is on their way aboard.
    if (this.stage !== "walking") return shifted;
    const yaw = look.yaw + keys.turn * KEY_TURN * frameSeconds;
    const clicks = wheel + keys.zoom * KEY_ZOOM * frameSeconds;
    if (yaw === 0 && look.pitch === 0 && look.fingerPitch === 0 && clicks === 0 && presses === 0) return shifted;
    this.camera.turn(yaw, look.pitch);
    this.camera.tiltByFinger(look.fingerPitch);
    this.camera.zoomBy(clicks);
    for (let i = 0; i < presses; i++) this.camera.padZoom();
    return true;
  }

  private copyState(to: WalkerPose): void {
    const s = this.state;
    to.x = s.x;
    to.y = s.y;
    to.z = s.z;
    to.heading = s.heading;
    to.stride = s.stride;
    to.ground = s.ground;
  }

  private debugHandle(): WalkDebugHandle {
    return {
      state: () => {
        const s = this.state;
        return {
          stage: this.stage,
          x: s.x,
          y: s.y,
          z: s.z,
          heading: s.heading * DEG,
          speed: s.speed,
          stride: s.stride,
          grounded: s.grounded,
          ground: s.ground,
          jumps: s.jumps,
          ticket: this.ticket,
          prompt: this.prompt(),
          fade: this.fade(),
          viewHeading: this.camera.heading * DEG,
          viewTilt: this.camera.tiltDown * DEG,
          viewDistance: this.camera.arm,
          viewWanted: this.camera.wanted,
          firstPerson: this.camera.firstPerson,
          mouseHeld: this.flight.controls.mouseCaptured,
          emote: this.walker.emoteNow,
          talkingWith: this.talk.with,
          holding: this.backpack.held,
          planeReady: this.walker.planeReady,
          dressing: this.dressing !== null,
          offering: this.offering !== null,
          hold: this.incenseHold.ring,
          holdPhase: this.incenseHold.phase,
          fallen: this.wreck !== null,
          respawnIn: this.wreck ? Math.max(0, RESPAWN.wait - this.wreck.time) : null,
          forceField: this.forceField,
          shiftLock: this.shiftLocked(),
          shoulder: this.camera.shoulderOffset,
          seated: this.seats.seated,
          game: this.game ? this.game.light : null,
        };
      },
      setInput: (input) => this.flight.controls.setScriptedWalk(input),
      place: (x, z, heading) => {
        const y = this.ground(x, z);
        if (y === null) throw new Error(`There is no floor to stand on at ${x}, ${z}.`);
        if (this.stage !== "walking" || this.wreck) this.restart();
        if (this.seats.seated !== null) {
          this.seats.rise();
          this.listener.onEvent?.("stood");
        }
        // Put somewhere else, as Roblox's Pather ends on its character being moved.
        this.stopWay();
        placeWalker(this.state, [x, y, z], heading);
        this.camera.reset(this.state, this.state.heading);
        this.jumped = true;
        this.refresh();
      },
      use: (instant) => this.use(instant ?? false),
      board: () => this.skipToAir(),
      restart: () => this.restart(),
      respawn: () => this.respawn(),
      pieces: () => {
        const wreck = this.wreck;
        if (!wreck) return null;
        const pose = wreck.pose(1);
        return { time: wreck.time, settled: wreck.settled, pose };
      },
      hop: () => this.walker.hop(),
      setLook: (angles) => {
        if (angles === null) this.camera.reset(this.state, this.state.heading);
        else this.camera.look(this.state.heading + angles.yaw / DEG, angles.pitch / DEG);
        if (this.stage !== "flying") this.refresh();
      },
      setZoom: (metres) => {
        this.camera.setDistance(metres);
        // A script asks for where the camera ends up, not for the way there.
        this.camera.arrive();
        if (this.stage !== "flying") this.refresh();
      },
      showFloor: (on) => {
        if (on) {
          this.floorPreview ??= createFloorPreview(this.route);
          this.sim.scene.add(this.floorPreview.object);
        } else {
          this.floorPreview?.object.removeFromParent();
        }
        this.sim.requestFrame();
      },
      route: () => {
        const { start, ticket, plane, takeoff, landmark, voices } = this.route;
        const people = (voices ?? []).map((voice) => ({ head: voice.head, line: voice.lines[0] ?? null, talks: voice.dialog !== undefined, name: voice.dialog?.name ?? null }));
        return { start, ticket, plane, takeoff, landmark: landmark ?? null, incense: this.route.incense?.prompt ?? null, walker: WALK, people };
      },
      floorAt: (x, z) => this.route.floor(x, z),
      topAt: (x, z) => this.route.top?.(x, z) ?? null,
      said: () => this.voices.bubbles.map(({ voice, text, age }) => ({ voice, text, age })),
      say: (text) => this.say(text),
      talk: () => this.talk.view(),
      badges: () => this.badges.list(),
      envelopes: () => this.hunt.list(),
      hideEnvelopes: () => this.hideEnvelopes(),
      shiftLock: (on) => {
        if (on !== this.shiftLock) this.toggleShiftLock();
        return this.shiftLocked();
      },
      talkTo: (voice) => this.talkTo(voice),
      pick: (n) => this.pick(n),
      backpack: () => this.backpackView(),
      select: (slot) => this.selectSlot(slot),
      shoulder: (way) => this.shoulder(way),
      activate: (at) => this.activate(at ?? null),
      treat: () => (this.treat ? { kind: this.treat.kind, left: this.treat.remaining, bites: this.treat.bites, biting: this.treat.biteTime } : null),
      give: (kind) => this.giveTreat(kind),
      heldOut: () => {
        const held = this.sim.scene.getObjectByName(TREAT_HAND)?.userData.treat as HeldTreat | undefined;
        return held ? { kind: held.kind, left: held.left, bites: held.bites } : null;
      },
      snatch: () => (this.sim.scene.getObjectByName(TREAT_HAND)?.userData.treat as HeldTreat | undefined)?.snatch() ?? false,
      planes: () =>
        this.paperPlanes.planes.map(({ id, x, y, z, vx, vy, vz, flight, age, shown, from }) => ({
          id,
          x,
          y,
          z,
          speed: Math.hypot(vx, vy, vz),
          flight,
          age,
          shown,
          from: { ...from },
        })),
      kite: () => {
        const { state, at, line, wind, lift, sag, shown } = this.kite;
        const reel = this.walker.reelPoint(this.reelAt);
        return { state, x: at.x, y: at.y, z: at.z, line, wind, lift, high: at.y - reel.y, sag, shown };
      },
      avatar: () => ({ ...this.walker.avatar }),
      setAvatar: (avatar) => this.setAvatar({ ...this.walker.avatar, ...avatar }),
      dress: (frame) => this.dress(frame),
      pet: () => {
        const { x, y, z, heading, speed, mode, idle, petting, leap } = this.pet.state;
        return { x, y, z, heading: heading * DEG, speed, mode, idle, settled: this.pet.settled, petting, leap, shown: this.cat.visible };
      },
      seats: () =>
        this.seats.seats.map((seat, index) => ({
          position: seat.position,
          heading: seat.heading * DEG,
          halfWidth: seat.halfWidth,
          halfDepth: seat.halfDepth,
          seated: this.seats.seated === index,
          cooling: this.seats.coolingFor(index),
        })),
      clickToMove: (at) => this.clickToMove(at),
      landing: (at) => this.landing(at),
      way: () => {
        const way = this.way;
        if (!way) return null;
        const { follower, again, into } = way.walk;
        const points = follower.points.map((point) => ({ ...point }));
        return { points, next: follower.next, seat: way.seat, person: way.person && [...way.person], dots: trailDots(points), again, into: into !== null };
      },
      wayMark: () => (this.wayMark ? { kind: this.wayMark.kind, x: this.wayMark.x, y: this.wayMark.y, z: this.wayMark.z, age: this.wayMark.age } : null),
      toView: (x, y, z) => {
        const camera = this.sim.camera;
        camera.updateMatrixWorld();
        const at = this.markSpot.set(x, y, z).project(camera);
        return { x: at.x, y: at.y, front: at.z < 1 };
      },
    };
  }
}

/** The browser's storage under `key`, or null where the browser keeps nothing. */
function browserStore(key: string): BadgeStore | null {
  try {
    const storage = window.localStorage;
    return { load: () => storage.getItem(key), save: (text) => storage.setItem(key, text) };
  } catch {
    return null;
  }
}
