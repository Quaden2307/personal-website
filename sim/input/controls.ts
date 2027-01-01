/**
 * Keyboard, mouse, trackpad and touch, turned into what the flight model, the
 * walk and the cameras read. Keys are matched by position on the keyboard
 * (event.code), so W A S D sit where they should on any layout.
 *
 * In the air the keys fly the vehicle (`read`) and the mouse only looks
 * around: holding the left button and moving the mouse turns the view around
 * the vehicle, and letting go brings it back behind (sim/camera/look.ts). On
 * a touch screen a finger is a stick that rests wherever it first touched, and
 * the page's own buttons say when faster or slower is held (`setSpeedButton`).
 *
 * On foot the controls are Roblox's (`readWalk`, `takeLook`, `takeZoom`). The
 * keys move the walker against the view and Space jumps. The mouse looks
 * around without any button held: the page takes hold of it (pointer lock),
 * so that it can turn the view for as long as it is moved, and Esc gives it
 * back. The browser only grants that on a click or a key press, so until it
 * does, and whenever it refuses, dragging with a button held looks around
 * instead and the next click on the view asks again. The wheel zooms, the
 * left and right arrows turn the view, and I and O zoom. On a touch screen a
 * finger on the lower left is the stick, a finger anywhere else looks
 * around, two fingers pinch to zoom, and the page's own jump button says when
 * it is held (`setJump`).
 */
import type { ControlInput } from "../flight/model";
import type { WalkInput } from "../walk/motion";

/**
 * One-off commands, as opposed to held controls. "use" is E or Enter: take the ticket, board the plane, talk, or
 * begin offering incense, which is held (`useHeld`).
 * "activate" uses the tool in the walker's hand, as Roblox's Tool.Activated: on foot a click while the page holds
 * the mouse, a tap on the view (where it tapped: `takeTap`), or R2 with a tool held; with no tool held the page
 * takes a click for "use". "slot-0" to "slot-9" are the number keys 1 to 9 and 0 on foot, which pick a slot of the
 * backpack's hotbar, and "tools-back" and "tools-on" the shoulder buttons LB and RB on foot, which step along it.
 * "mute" is M: sound off or on. "freed" is not a key of ours: the browser gave the mouse back while it was looking
 * around on foot (Esc does that, and so does leaving the window), which the page takes as a pause. The "menu-" ones
 * come from a game controller while a card is up (the start card or the pause menu): move to the next button on
 * the card, press the one picked (A), close the pause menu (B). "emotes" is "." (Roblox's key for its emote wheel),
 * or Y on a controller on foot. "capture" is C, on foot and in the air: a picture of the view for the page's
 * captures, as Roblox's capture button takes one. "move-to" is a right click on the view, or a tap on it, with Roblox's
 * Click to Move on (ControlOptions.clickToMove): the walker walks to where it landed (`takeMoveAt`).
 */
export type ControlAction =
  | "pause"
  | "reset"
  | "vehicle"
  | "tuning"
  | "use"
  | "activate"
  | SlotAction
  | "tools-back"
  | "tools-on"
  | "freed"
  | "mute"
  | "emotes"
  | "shift-lock"
  | "capture"
  | "move-to"
  | MenuAction;
/** A slot of the hotbar picked by its number key: "slot-0" is the first (key 1) and "slot-9" the tenth (key 0). */
export type SlotAction = `slot-${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;
export type MenuAction = MenuWay | "menu-select" | "menu-back";
/** The way the D-pad or the left stick of a controller is pushed while a card or a menu is up. */
type MenuWay = "menu-up" | "menu-down" | "menu-left" | "menu-right";

export interface ControlOptions {
  /** Up on the keys pushes the nose down, as on a real stick. */
  invertPitch: boolean;
  /** On foot: how fast the mouse or a finger turns the view, as a multiple of Roblox's own speed. */
  lookSpeed: number;
  /**
   * On foot, Roblox's "Shift Lock Switch" setting: Shift switches Shift Lock on and off (action "shift-lock"), as it
   * does in Roblox, rather than running. In the air Shift is the throttle either way.
   */
  shiftLockSwitch: boolean;
  /**
   * On foot, Roblox's "Movement Mode: Click to Move" ("Tap to Move" on a touch screen): a right click on the view, or a
   * tap, walks the walker there (action "move-to", where: `takeMoveAt`), as Roblox's ClickToMoveController does. The
   * page does not hold the mouse then: a drag with either button turns the view, and the keys still walk. On a touch
   * screen there is no stick: a finger anywhere looks round, and two fingers tapped together use the tool held. Shift
   * Lock is not to be had with it, as in Roblox.
   */
  clickToMove: boolean;
}

/** The slowest and the fastest the view may be set to turn on foot, as multiples of Roblox's own speed. */
export const LOOK_SPEEDS = { least: 0.2, most: 3 } as const;

/** How far the mouse or a finger has asked the view to turn since it was last asked, and whether it is still being held. */
export interface LookInput {
  /** The left button is down over the view: the view stays where the mouse puts it. */
  held: boolean;
  /** Radians. Positive turns the view left, as yaw does everywhere in the simulator. */
  yaw: number;
  /** Radians. Positive tilts the view down, raising the camera above the vehicle. */
  pitch: number;
  /** Radians, on foot only: the tilt a finger dragged over a touch screen asked for, kept apart from `pitch` because the walk's camera takes it more gently the further it is tilted already. */
  fingerPitch: number;
}

/**
 * A menu over the walk that the held mouse and a controller point into while it is open (the emote wheel, the
 * choices in a conversation), instead of turning the view and walking: the mouse moves a pointer by as much as it
 * moves, the left stick points the way it is pushed or the D-pad and the stick step through it, and a click or A
 * picks what is pointed at. Keys and fingers are left to the page.
 */
export interface PointingMenu {
  /** The held mouse moved this many pixels: +x right, +y down. */
  nudge(dx: number, dy: number): void;
  /** The left stick of a controller, each way from -1 to 1 (+x right, +y down), once a frame while it is in use. */
  point(x: number, y: number): void;
  /**
   * For a menu stepped through rather than pointed into: the D-pad or the left stick was pushed this way, and again
   * and again while it is held, as between the buttons of a card. Left out, they only point (`point`).
   */
  step?(way: "up" | "down" | "left" | "right"): void;
  /** A click of the held mouse, or A. */
  pick(): void;
  /** B, or Y again: close it. */
  back(): void;
}

/** What the keys and a finger's stick ask of the walker; which way the view looks is the walk's own to add. */
export type WalkKeys = Pick<WalkInput, "right" | "forward" | "run" | "jump">;

/** Where a finger's stick is, for drawing it. Distances are in pixels from the middle of the window, and +y is up. */
export interface TouchStick {
  /** A finger is down and steering. */
  active: boolean;
  /** Where the stick rests: where the finger first touched. */
  originX: number;
  originY: number;
  /** Where the finger is now, measured from where the stick rests. */
  x: number;
  y: number;
  /** Radius of the ring drawn where the stick rests. */
  ring: number;
}

const STEER_KEYS: ReadonlySet<string> = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowLeft",
  "ArrowDown",
  "ArrowRight",
]);
const HELD_KEYS: ReadonlySet<string> = new Set([...STEER_KEYS, "ShiftLeft", "ShiftRight", "Space", "KeyQ", "KeyE", "KeyI", "KeyO"]);
const ACTION_KEYS: Readonly<Record<string, ControlAction>> = {
  Escape: "pause",
  KeyP: "pause",
  KeyR: "reset",
  KeyV: "vehicle",
  KeyT: "tuning",
  KeyM: "mute",
  Enter: "use",
  NumpadEnter: "use",
  Period: "emotes",
  KeyC: "capture",
};
/** E also means "use" on foot. In the air it is still held to slide sideways, so it is both. */
const USE_KEY = "KeyE";

/** In the air: how far the view turns for a drag across the full height of the window (radians), so it feels the same in any window. */
const LOOK_PER_HEIGHT = 1.4 * Math.PI;
/** On foot: how far the view turns for each pixel the mouse moves, across and up and down (radians). Roblox's own: half a degree, and 0.77 of that. */
const MOUSE_TURN = (0.5 * Math.PI) / 180;
const MOUSE_TILT = MOUSE_TURN * 0.77;
/** The same for a finger dragged across a touch screen: a degree, and 0.66 of one. */
const FINGER_TURN = Math.PI / 180;
const FINGER_TILT = FINGER_TURN * 0.66;
/** No single movement of the mouse turns the view further than this many pixels' worth: some browsers report a wild jump now and then while they hold the mouse. */
const WILDEST_MOVE = 400;
/** The wheel's travel that counts as one click (pixels), and the most clicks one movement of it may give. */
const WHEEL_CLICK = 100;
const WHEEL_MOST = 3;
/** A line and a page of wheel travel, where a browser counts in those (pixels). */
const WHEEL_LINE = 100 / 3;
const WHEEL_PAGE = 300;
/**
 * A Mac reports one notch of a mouse's wheel as exactly this much travel (pixels), and several notches rolled
 * quickly as a whole multiple of it, where a trackpad reports whole pixels. Travel of this kind is counted as
 * one click a movement, whatever its size: taken by its length, a notch would be a twenty-fifth of a click.
 */
const MAC_NOTCH = 4.000244140625;
/** Pinching on a trackpad arrives as wheel travel with Ctrl held: this much of it (pixels) is one click of the wheel. */
const PINCH_CLICK = 30;
/** Two fingers on a touch screen: clicks of the wheel for each pixel they move apart. Roblox's own. */
const SPREAD_CLICKS = 0.04;
/** A Mac, where Ctrl and a click is a right click. */
const MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
/** After the browser has given the mouse back, an Escape within this long (ms) is the press that made it do so, not a second one. */
const SAME_ESCAPE = 400;
/**
 * A browser that has just given the mouse back on Esc refuses to hold it again for a little while, even on a click
 * (Chrome: a second and a quarter). Asking is put off until this long (ms) after the mouse came back.
 */
const AFTER_ESCAPE = 1300;

/** On foot a finger that lands in this much of the window from the left, and below this much of it from the top, is the stick. Roblox's own shares. */
const STICK_ZONE_WIDE = 0.4;
const STICK_ZONE_TOP = 1 / 3;
/** Finger travel that gives full deflection, as a share of the window's shorter side. */
const TOUCH_REACH = 0.2;
/** Share of that travel inside which a finger does nothing, and the size of the ring drawn under it. */
const DEAD_ZONE = 0.07;
const RING = 0.12;
/** Above 1, the middle of the stick's travel is gentler and the outside sharper. */
const CURVE = 1.5;
/** A finger's stick pushed further out than this share of its travel runs. */
const RUN_FROM = 0.92;
/**
 * A finger on the view that comes up within this long (ms) and has moved less than this (px) is a tap, which uses the
 * tool held; so is such a click where the browser cannot hold the mouse, and the mouse looks around by dragging.
 */
const TAP_TIME = 300;
const TAP_SLOP = 10;
/**
 * With Click to Move, a right click that walks: down and up again within this long (ms), moving less than this (px).
 * Longer, or further, it turns the view. Roblox's own (ClickToMoveController.lua).
 */
const MOVE_CLICK_TIME = 250;
const MOVE_CLICK_SLOP = 5;

/**
 * A game controller, read in the browser's standard layout: the number of each button. A is the bottom face button
 * (Cross on a PlayStation controller), B the right, X the left and Y the top; L2 and R2 are the triggers, L3 and R3
 * the sticks pressed in.
 */
const PAD = { a: 0, b: 1, x: 2, y: 3, l1: 4, r1: 5, l2: 6, r2: 7, back: 8, start: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15 } as const;
/** On foot the left stick walks as Roblox's does: nothing until it is pushed a fifth of the way, then as far as it is pushed. */
const PAD_WALK_DEAD = 0.2;
/**
 * On foot the right stick turns the view as Roblox's does: nothing within a tenth of the middle, and from there a
 * curve, (e^(2x) - 1) / (e^2 - 1) of the rest, up to 240 degrees a second across at full tilt and 0.77 of that up
 * and down.
 */
const PAD_LOOK_DEAD = 0.1;
const PAD_LOOK_CURVE = 2;
const PAD_TURN = (240 * Math.PI) / 180;
const PAD_TILT = PAD_TURN * 0.77;
/** In the air: inside this much of the middle a stick does nothing (a worn one rests a little off it), and the right stick turns the view round the vehicle this fast at full tilt (rad/s). */
const PAD_AIR_DEAD = 0.15;
const PAD_AIR_LOOK = (150 * Math.PI) / 180;
/** A trigger pressed further than this counts as held. */
const PAD_TRIGGER = 0.4;
/** Polls further apart than this (s), as after the page was hidden, count as this long. */
const PAD_LONGEST_POLL = 0.1;
/** On a card, the left stick points a way once pushed this far, and goes back to the middle under this. */
const MENU_STICK = 0.5;
const MENU_STICK_BACK = 0.3;
/** On a card, a way held on the D-pad or the stick moves again after this long (s), then this often. */
const MENU_REPEAT_AFTER = 0.4;
const MENU_REPEAT_EVERY = 0.12;
/** Which way each of the D-pad's and the stick's pushes steps a menu over the walk (PointingMenu.step). */
const STEPS = { "menu-up": "up", "menu-down": "down", "menu-left": "left", "menu-right": "right" } as const satisfies Record<MenuWay, string>;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function shaped(value: number, dead = DEAD_ZONE): number {
  const size = Math.abs(value);
  if (size <= dead) return 0;
  return Math.sign(value) * Math.pow(Math.min(1, (size - dead) / (1 - dead)), CURVE);
}

/** Roblox's curve for a stick that turns the view (PAD_LOOK_DEAD, PAD_LOOK_CURVE): -1 to 1 in, -1 to 1 out. */
function padLookCurve(value: number): number {
  const past = (Math.abs(value) - PAD_LOOK_DEAD) / (1 - PAD_LOOK_DEAD);
  const curved = (Math.exp(PAD_LOOK_CURVE * past) - 1) / (Math.exp(PAD_LOOK_CURVE) - 1);
  return Math.sign(value) * clamp(curved, 0, 1);
}

/** True when the key means something to the page element that has the focus, so flying must leave it alone. */
function keyBelongsToPage(event: KeyboardEvent): boolean {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  const code = event.code;
  const activates = code === "Space" || code === "Enter";
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    if (target.type === "range") {
      return code.startsWith("Arrow") || code === "Home" || code === "End" || code === "PageUp" || code === "PageDown";
    }
    if (target.type === "checkbox" || target.type === "radio" || target.type === "button") return activates;
    return true;
  }
  if (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement || target.tagName === "SUMMARY") return activates;
  return false;
}

/** The simulator's own panels mark themselves with data-sim-ui; a press on one belongs to the panel, not to the view. */
function overPanel(event: Event): boolean {
  return event.target instanceof Element && event.target.closest("[data-sim-ui]") !== null;
}

export class Controls {
  private readonly held = new Set<string>();
  private options: ControlOptions;
  private scripted: ControlInput | null = null;
  private scriptedWalk: WalkKeys | null = null;

  // Looking around with a button held: which pointer holds the view, where it was last, and the turn not yet taken.
  private lookPointer: number | null = null;
  private lookX = 0;
  private lookY = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private fingerPitch = 0;

  // On foot: whether the walker is being walked at all, whether the walk is under way (not paused, not behind a
  // card), and the zoom not yet taken.
  private onFoot = false;
  private active = false;
  private zoomClicks = 0;
  /** The page's jump button is held (a touch screen has no Space). */
  private jumpButton = false;
  /** The prompt drawn on the page is pressed by a finger or the mouse (`setPromptHeld`), and the mouse's left button is down while the page holds the mouse. */
  private promptPressed = false;
  private lockedPress = false;
  /** In the air, the page's faster and slower buttons are held (a touch screen has no Shift or Space). */
  private fasterButton = false;
  private slowerButton = false;

  // The mouse, held by the page to look around on foot.
  /** The page holds the mouse. */
  private mouseHeld = false;
  /** The page itself has asked the browser to take the mouse back, so its going is no news. */
  private lettingGo = false;
  /** When the browser last took the mouse back unasked (ms). */
  private freedAt = -Infinity;
  /** The timer of an asking put off until the browser will listen again, or null. */
  private askLater: number | null = null;
  /** What the last press on the page was made with: a finger wants no mouse held. */
  private lastPointer: string | null = null;
  /** Matches on a device whose only pointer is a finger (a phone, a tablet): asked once, read when nothing has been pressed yet. */
  private readonly touchOnly = typeof window.matchMedia === "function" ? window.matchMedia("(hover: none) and (pointer: coarse)") : null;

  // A finger as a stick: -1 to 1 on each axis, +y up, and the same in pixels for drawing it.
  private touchId: number | null = null;
  private stickX = 0;
  private stickY = 0;
  private originX = 0;
  private originY = 0;
  private offsetX = 0;
  private offsetY = 0;
  private reach = 1;
  /** On foot: the fingers that look around, each with where it was last (client pixels). Two of them pinch. */
  private readonly lookFingers = new Map<number, { x: number; y: number }>();
  /** Each finger looking around: when it came down and how far it has moved since (px), to tell a tap from a drag. */
  private readonly fingerDown = new Map<number, { at: number; moved: number }>();
  /** The walker holds a tool (`setHolding`), and where the last tap that used it was, until taken (`takeTap`). */
  private holding = false;
  private tap: { x: number; y: number } | null = null;
  /** A press of the mouse on the view on foot that the browser does not hold: which button, when, and how far it has moved since (px), to tell a click from a drag. */
  private clickDown: { button: number; at: number; moved: number } | null = null;
  /** With Click to Move: where the last click or tap that walks was, until taken (`takeMoveAt`). */
  private moveAt: { x: number; y: number } | null = null;
  /** Two fingers down on the view together: when the second came, and how far both have moved since (px), to tell a tap of the two from a pinch. */
  private pair: { at: number; moved: number } | null = null;

  // A game controller, read once a frame while one is connected (`pollPad`).
  private padFrame: number | null = null;
  /** When it was last read (ms, the animation frame's clock), or null before the first reading. */
  private padTime: number | null = null;
  /** The left stick as it is to be used (on foot with Roblox's dead zone, in the air shaped as a finger's stick is), +y up. */
  private padX = 0;
  private padY = 0;
  /** The left stick has been a card's: it steers only once let back to its middle. */
  private padStickSpent = false;
  /** The triggers, 0 to 1, and the shoulder buttons as a slide: R1 right, L1 left. */
  private padFaster = 0;
  private padSlower = 0;
  private padSlide = 0;
  /** On foot, L2: it runs, as R2 does while the walker holds no tool. */
  private padRunLeft = 0;
  private padJump = false;
  /** A held while a menu was closed with it: it jumps only once let go and pressed again. */
  private padJumpSpent = false;
  /** In the air, the right stick is off its middle: the view is held turned, as with the mouse button down. */
  private padLooking = false;
  /** Presses of R3 not yet taken (`takePadZoom`). */
  private padZoomPresses = 0;
  /** Which buttons were down at the last reading, to tell a press from a hold. */
  private padDown: boolean[] = [];
  /** On a card: the way the D-pad or the left stick is held, and the time until it moves again (s). */
  private menuWay: MenuWay | null = null;
  private menuRepeat = 0;
  /** A menu has just been opened (`setMenu`): the way the D-pad or the stick is held already does not step it. */
  private menuFresh = false;
  /** The controller was the last thing used, rather than the keys, the mouse or a finger. */
  private padUsed = false;
  /** A menu the held mouse and the controller point into, while one is open (`setMenu`). */
  private menu: PointingMenu | null = null;
  private onDevice: ((pad: boolean) => void) | null = null;

  constructor(
    private readonly host: HTMLElement,
    options: ControlOptions,
    private readonly onAction: (action: ControlAction) => void,
  ) {
    this.options = { ...options };
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.releaseAll);
    document.addEventListener("pointerlockchange", this.onMouseHeldChange);
    document.addEventListener("mousemove", this.onHeldMouseMove);
    host.addEventListener("pointermove", this.onPointerMove);
    host.addEventListener("pointerdown", this.onPointerDown);
    host.addEventListener("pointerup", this.onPointerUp);
    host.addEventListener("pointercancel", this.onPointerUp);
    host.addEventListener("lostpointercapture", this.onPointerUp);
    host.addEventListener("contextmenu", this.onContextMenu);
    host.addEventListener("wheel", this.onWheel, { passive: false });
    // A browser shows the page a controller only once a button on it has been pressed: that is the connected event.
    window.addEventListener("gamepadconnected", this.onPadConnected);
    window.addEventListener("gamepaddisconnected", this.onPadConnected);
    this.onPadConnected();
  }

  setOptions(options: ControlOptions): void {
    const switched = options.clickToMove !== this.options.clickToMove;
    this.options = { ...options };
    // Click to Move switched on or off: the page lets go of the mouse, or takes it again.
    if (switched) this.holdMouse();
  }

  /** Roblox's Shift Lock Switch is on and may be had: not with Click to Move, as in Roblox. */
  private get shiftLockSwitch(): boolean {
    return this.options.shiftLockSwitch && !this.options.clickToMove;
  }

  /**
   * Where on the view the right click or the tap behind the last "move-to" was (x and y from -1 to 1 across and up
   * it), once.
   */
  takeMoveAt(): { x: number; y: number } | null {
    const at = this.moveAt;
    this.moveAt = null;
    return at;
  }

  /**
   * Opens a menu over the walk that the held mouse and the controller point into instead of looking around and
   * walking (PointingMenu), or with null closes it.
   */
  setMenu(menu: PointingMenu | null): void {
    this.menu = menu;
    if (menu) {
      // What the controller was walking with stops now; A held from here on is no jump.
      this.padX = 0;
      this.padY = 0;
      this.padJump = false;
      this.padJumpSpent = true;
      this.menuFresh = true;
    }
  }

  /**
   * Says whether the walker holds a tool (sim/walk/backpack.ts): then R2 uses it rather than running (L2 still
   * runs), as Roblox's R2 does, and a tap on the view uses it.
   */
  setHolding(holding: boolean): void {
    this.holding = holding;
  }

  /**
   * Where on the view the tap behind the last "activate" was (x and y from -1 to 1, across and up), once; null for a
   * click of the held mouse or R2, which aim at the middle of the view.
   */
  takeTap(): { x: number; y: number } | null {
    const tap = this.tap;
    this.tap = null;
    return tap;
  }

  /** Replaces the keys and the finger with fixed values, for scripted checks. Null hands control back. */
  setScripted(input: Partial<ControlInput> | null): void {
    this.scripted = input === null ? null : { pitch: 0, turn: 0, throttle: 0, strafe: 0, ...input };
  }

  /** Writes the present flight controls into `out`. */
  read(out: ControlInput): ControlInput {
    if (this.scripted) {
      out.pitch = this.scripted.pitch;
      out.turn = this.scripted.turn;
      out.throttle = this.scripted.throttle;
      out.strafe = this.scripted.strafe;
      return out;
    }
    const held = this.held;
    const down = (a: string, b?: string) => (held.has(a) || (b !== undefined && held.has(b)) ? 1 : 0);
    let turn = down("KeyD", "ArrowRight") - down("KeyA", "ArrowLeft");
    let pitch = down("KeyW", "ArrowUp") - down("KeyS", "ArrowDown");
    if (turn === 0 && pitch === 0 && this.touchId !== null) {
      turn = shaped(this.stickX);
      pitch = shaped(this.stickY);
    }
    if (turn === 0 && pitch === 0) {
      turn = this.padX;
      pitch = this.padY;
    }
    out.turn = turn;
    out.pitch = this.options.invertPitch ? -pitch : pitch;
    const buttons = (this.fasterButton ? 1 : 0) - (this.slowerButton ? 1 : 0) + this.padFaster - this.padSlower;
    out.throttle = Math.max(-1, Math.min(1, down("ShiftLeft", "ShiftRight") - down("Space") + buttons));
    out.strafe = Math.max(-1, Math.min(1, down("KeyE") - down("KeyQ") + this.padSlide));
    return out;
  }

  // ----- On foot ------------------------------------------------------------------

  /**
   * Says whether a walker is being walked (not flown, and not on their way aboard). While one is, and the walk is
   * under way (`setActive`), the page holds the mouse to look around, the wheel zooms, and fingers are read the
   * way Roblox reads them.
   */
  setOnFoot(on: boolean): void {
    if (this.onFoot === on) return;
    this.onFoot = on;
    // What was half done in one way of reading the fingers and the mouse means nothing in the other.
    this.endLook();
    this.endTouches();
    this.zoomClicks = 0;
    this.jumpButton = false;
    this.fasterButton = false;
    this.slowerButton = false;
    this.holdMouse();
  }

  /** Says whether the visit is under way, as opposed to paused or waiting behind a card. Call it from the click or key press that starts it: only then may the page take hold of the mouse. */
  setActive(on: boolean): void {
    this.active = on;
    this.holdMouse();
  }

  /** True while the page holds the mouse, so that moving it looks around. */
  get mouseCaptured(): boolean {
    return this.mouseHeld;
  }

  /** True while the walk is under way with a mouse the page would hold but does not: a click on the view will take it. */
  get mouseWanted(): boolean {
    return this.wantsMouse() && !this.mouseHeld;
  }

  /**
   * True while the simulator is being played with a finger rather than a mouse: the last press on the page was a
   * touch, or nothing has been pressed yet on a device whose only pointer is a finger. The walk's camera then
   * follows the walker, as Roblox's does on a touch screen.
   */
  get byFinger(): boolean {
    if (this.padUsed) return false;
    if (this.lastPointer !== null) return this.lastPointer === "touch";
    return this.touchOnly?.matches ?? false;
  }

  /** Replaces the keys and the finger with fixed values while walking, for scripted checks. Null hands control back. */
  setScriptedWalk(input: Partial<WalkKeys> | null): void {
    this.scriptedWalk = input === null ? null : { right: 0, forward: 0, run: false, jump: false, ...input };
  }

  /** Writes what the keys or a finger's stick ask of the walker into `out`, and leaves the rest of it alone. */
  readWalk<T extends WalkKeys>(out: T): T {
    if (this.scriptedWalk) {
      out.right = this.scriptedWalk.right;
      out.forward = this.scriptedWalk.forward;
      out.run = this.scriptedWalk.run;
      out.jump = this.scriptedWalk.jump;
      return out;
    }
    const held = this.held;
    const down = (a: string) => (held.has(a) ? 1 : 0);
    // The left and right arrows turn the view (`viewKeys`), as they do in Roblox: only A and D step sideways.
    let right = down("KeyD") - down("KeyA");
    let forward = Math.min(1, down("KeyW") + down("ArrowUp")) - Math.min(1, down("KeyS") + down("ArrowDown"));
    // With Roblox's Shift Lock Switch on, Shift is Shift Lock's on foot, and the keys do not run.
    let run = !this.shiftLockSwitch && (held.has("ShiftLeft") || held.has("ShiftRight"));
    if (right === 0 && forward === 0 && this.touchId !== null) {
      right = shaped(this.stickX);
      forward = shaped(this.stickY);
      // A finger pushed all the way runs.
      run = Math.hypot(this.stickX, this.stickY) > RUN_FROM;
    }
    if (right === 0 && forward === 0) {
      right = this.padX;
      forward = this.padY;
    }
    out.right = right;
    out.forward = forward;
    // On a controller R2 runs, unless a tool is held, when it is the tool's (L2 runs as well): full tilt of the stick is Roblox's walk.
    out.run = run || (this.holding ? 0 : this.padFaster) > PAD_TRIGGER || this.padRunLeft > PAD_TRIGGER;
    out.jump = held.has("Space") || this.jumpButton || this.padJump;
    return out;
  }

  /** What the keys ask of the view on foot: -1 to 1 turning it left (the arrows), and -1 to 1 zooming in (I, and O for out). */
  viewKeys(out: { turn: number; zoom: number }): { turn: number; zoom: number } {
    const held = this.held;
    const scripted = this.scriptedWalk !== null;
    out.turn = scripted ? 0 : (held.has("ArrowLeft") ? 1 : 0) - (held.has("ArrowRight") ? 1 : 0);
    out.zoom = scripted ? 0 : (held.has("KeyI") ? 1 : 0) - (held.has("KeyO") ? 1 : 0);
    return out;
  }

  /**
   * Hands over what the wheel and two fingers have asked of the zoom on foot since the last call: clicks of the
   * wheel toward the walker (negative: away). A trackpad and a pinch give fractions of a click.
   */
  takeZoom(): number {
    const clicks = this.zoomClicks;
    this.zoomClicks = 0;
    return clicks;
  }

  /** Hands over how many times R3 on a controller has been pressed since the last call: each moves the zoom on, as in Roblox. */
  takePadZoom(): number {
    const presses = this.padZoomPresses;
    this.padZoomPresses = 0;
    return presses;
  }

  /** True while a controller was the last thing used to play, rather than the keys, the mouse or a finger. */
  get usingPad(): boolean {
    return this.padUsed;
  }

  /** Tells the page when play moves to a controller or away from it, so it can name the controller's buttons. */
  listenDevice(listener: ((pad: boolean) => void) | null): void {
    this.onDevice = listener;
  }

  /**
   * Shakes the controller being played with, where the browser can: `strong` and `weak` 0 to 1 (its heavy and
   * light motors), for `seconds`. Nothing while the keys, the mouse or a finger are being used instead.
   */
  rumble(strong: number, weak: number, seconds: number): void {
    if (!this.padUsed) return;
    const actuator = this.findPad()?.vibrationActuator;
    actuator?.playEffect?.("dual-rumble", { startDelay: 0, duration: seconds * 1000, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
  }

  /** The page's jump button, for a touch screen: held or let go. */
  setJump(held: boolean): void {
    this.jumpButton = held && this.onFoot;
  }

  /** The prompt drawn on the page is pressed (by a finger or the mouse) or let go: while pressed, "use" is held (`useHeld`). */
  setPromptHeld(held: boolean): void {
    this.promptPressed = held && this.onFoot;
  }

  /**
   * Whatever pressed "use" is still held down, as a prompt that must be held asks (Roblox's HoldDuration): E or
   * Enter, X on a controller, the mouse's left button while the page holds the mouse, or the prompt on the page.
   */
  get useHeld(): boolean {
    const held = this.held;
    return held.has(USE_KEY) || held.has("Enter") || held.has("NumpadEnter") || (this.padDown[PAD.x] ?? false) || this.lockedPress || this.promptPressed;
  }

  /** The page's faster or slower button, for a touch screen in the air: held or let go. They do what Shift and Space do. */
  setSpeedButton(which: "faster" | "slower", held: boolean): void {
    const on = held && !this.onFoot;
    if (which === "faster") this.fasterButton = on;
    else this.slowerButton = on;
  }

  // ----- Looking around --------------------------------------------------------------

  /** True while a held button holds the view. */
  get looking(): boolean {
    return this.lookPointer !== null;
  }

  /** Hands over the turn the mouse or a finger has asked for since the last call, and whether a button is still held. */
  takeLook(out: LookInput): LookInput {
    out.held = this.lookPointer !== null || this.padLooking;
    out.yaw = this.lookYaw;
    out.pitch = this.lookPitch;
    out.fingerPitch = this.fingerPitch;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.fingerPitch = 0;
    return out;
  }

  touchStick(): TouchStick {
    return {
      active: this.touchId !== null && this.scripted === null && this.scriptedWalk === null,
      originX: this.originX,
      originY: this.originY,
      x: this.offsetX,
      y: this.offsetY,
      ring: this.reach * RING,
    };
  }

  /** Lets go of every key, the mouse button and the fingers. */
  readonly releaseAll = (): void => {
    this.held.clear();
    this.endLook();
    this.endTouches();
    this.jumpButton = false;
    this.promptPressed = false;
    this.lockedPress = false;
    this.fasterButton = false;
    this.slowerButton = false;
  };

  dispose(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.releaseAll);
    document.removeEventListener("pointerlockchange", this.onMouseHeldChange);
    document.removeEventListener("mousemove", this.onHeldMouseMove);
    this.host.removeEventListener("pointermove", this.onPointerMove);
    this.host.removeEventListener("pointerdown", this.onPointerDown);
    this.host.removeEventListener("pointerup", this.onPointerUp);
    this.host.removeEventListener("pointercancel", this.onPointerUp);
    this.host.removeEventListener("lostpointercapture", this.onPointerUp);
    this.host.removeEventListener("contextmenu", this.onContextMenu);
    this.host.removeEventListener("wheel", this.onWheel);
    window.removeEventListener("gamepadconnected", this.onPadConnected);
    window.removeEventListener("gamepaddisconnected", this.onPadConnected);
    if (this.padFrame !== null) window.cancelAnimationFrame(this.padFrame);
    this.padFrame = null;
    this.onDevice = null;
    if (this.askLater !== null) window.clearTimeout(this.askLater);
    this.askLater = null;
    if (document.pointerLockElement === this.host) document.exitPointerLock();
  }

  // ----- Keys -------------------------------------------------------------

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (keyBelongsToPage(event)) return;
    this.usePad(false);
    // On foot the number keys pick slots of the backpack's hotbar, 1 to 9 and then 0, as in Roblox.
    const digit = /^Digit([0-9])$/.exec(event.code);
    if (digit && this.onFoot) {
      event.preventDefault();
      const key = Number(digit[1]);
      if (!event.repeat) this.onAction(`slot-${key === 0 ? 9 : key - 1}` as SlotAction);
      return;
    }
    const action = ACTION_KEYS[event.code];
    if (action) {
      event.preventDefault();
      // Esc makes the browser give the mouse back, which is passed on as "freed". Where the browser also lets the
      // page see that press, it is the same press and must not count again.
      if (event.code === "Escape" && performance.now() - this.freedAt < SAME_ESCAPE) return;
      // Enter is "use", which may be held (`useHeld`).
      if (action === "use") this.held.add(event.code);
      if (!event.repeat) this.onAction(action);
      return;
    }
    if (!HELD_KEYS.has(event.code)) return;
    // On foot with Roblox's Shift Lock Switch on, Shift switches Shift Lock on or off, as Roblox's MouseLockController does.
    if (this.onFoot && this.shiftLockSwitch && (event.code === "ShiftLeft" || event.code === "ShiftRight")) {
      event.preventDefault();
      if (!event.repeat) this.onAction("shift-lock");
      return;
    }
    // Space and the arrows would otherwise scroll or press whatever has the focus.
    event.preventDefault();
    if (event.repeat) return;
    this.held.add(event.code);
    if (event.code === USE_KEY) this.onAction("use");
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  // ----- The mouse, held by the page to look around on foot ---------------------------

  /**
   * Whether the page should be holding the mouse now: on foot, under way, not being played with a finger, and in a
   * browser that can hold one at all; and not with Click to Move, where the mouse points at where to walk.
   */
  private wantsMouse(): boolean {
    if (!this.onFoot || !this.active || this.scriptedWalk !== null || this.options.clickToMove) return false;
    if (typeof (this.host as { requestPointerLock?: unknown }).requestPointerLock !== "function") return false;
    // A finger has no mouse to hold: nor has a device with only a touch screen, where a key started this.
    return !this.byFinger;
  }

  /** Takes hold of the mouse or lets go of it, whichever `wantsMouse` now says. */
  private holdMouse(): void {
    const held = document.pointerLockElement === this.host;
    if (this.wantsMouse()) {
      if (!held) this.askForMouse();
    } else if (held) {
      this.lettingGo = true;
      document.exitPointerLock();
    }
  }

  /**
   * Asks the browser for the mouse. It may say no (no click or key press behind the asking): then a drag looks
   * around, and the next click on the view asks again. Too soon after Esc it would say no whatever is behind the
   * asking, so the asking waits until it will listen; the click or key press behind it still counts for some
   * seconds.
   */
  private askForMouse(): void {
    const host = this.host as HTMLElement & { requestPointerLock?: () => Promise<void> | void };
    if (typeof host.requestPointerLock !== "function") return;
    const wait = this.freedAt + AFTER_ESCAPE - performance.now();
    if (wait > 0) {
      if (this.askLater === null) {
        this.askLater = window.setTimeout(() => {
          this.askLater = null;
          if (this.wantsMouse() && document.pointerLockElement !== this.host) this.askForMouse();
        }, wait);
      }
      return;
    }
    try {
      const asked = host.requestPointerLock();
      if (asked && typeof asked.catch === "function") asked.catch(() => {});
    } catch {
      // Refused: nothing to do but carry on without it.
    }
  }

  private readonly onMouseHeldChange = (): void => {
    const held = document.pointerLockElement === this.host;
    if (held === this.mouseHeld) return;
    this.mouseHeld = held;
    this.lockedPress = false;
    if (held) {
      // A drag that was looking around meanwhile is over: the mouse now looks around by itself.
      this.endLook();
      if (!this.wantsMouse()) {
        // It was granted after it had stopped being wanted.
        this.lettingGo = true;
        document.exitPointerLock();
      }
      return;
    }
    if (this.lettingGo) {
      this.lettingGo = false;
      return;
    }
    if (this.wantsMouse()) {
      this.freedAt = performance.now();
      this.onAction("freed");
    }
  };

  private readonly onHeldMouseMove = (event: MouseEvent): void => {
    if (!this.mouseHeld) return;
    if (this.menu) {
      this.menu.nudge(clamp(event.movementX, -WILDEST_MOVE, WILDEST_MOVE), clamp(event.movementY, -WILDEST_MOVE, WILDEST_MOVE));
      return;
    }
    // Moving the mouse right turns the view right (a negative yaw); moving it down tilts the view down.
    const speed = this.options.lookSpeed;
    this.lookYaw -= clamp(event.movementX, -WILDEST_MOVE, WILDEST_MOVE) * MOUSE_TURN * speed;
    this.lookPitch += clamp(event.movementY, -WILDEST_MOVE, WILDEST_MOVE) * MOUSE_TILT * speed;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.onFoot || overPanel(event)) return;
    // The page behind the view should not scroll or zoom instead.
    event.preventDefault();
    if (this.scriptedWalk !== null) return;
    const travel = event.deltaMode === 1 ? event.deltaY * WHEEL_LINE : event.deltaMode === 2 ? event.deltaY * WHEEL_PAGE : event.deltaY;
    if (travel === 0) return;
    if (event.ctrlKey) {
      // Two fingers pinching on a trackpad: spreading them (travel upward) brings the camera in.
      this.zoomClicks += clamp(-travel / PINCH_CLICK, -WHEEL_MOST, WHEEL_MOST);
      return;
    }
    // Rolling the wheel away from oneself (travel upward, a negative number) zooms in.
    const notch = event.deltaMode === 0 && Math.abs(travel) % MAC_NOTCH === 0;
    this.zoomClicks += notch ? -Math.sign(travel) : clamp(-travel / WHEEL_CLICK, -WHEEL_MOST, WHEEL_MOST);
  };

  // ----- A held button: looking around -------------------------------------------------

  private endLook(): void {
    this.lookPointer = null;
  }

  // ----- Pointer ----------------------------------------------------------------

  /** Where (clientX, clientY) is on the view: x and y from -1 to 1 across and up it. */
  private viewPoint(clientX: number, clientY: number): { x: number; y: number } {
    const box = this.host.getBoundingClientRect();
    return { x: ((clientX - box.left) / box.width) * 2 - 1, y: 1 - ((clientY - box.top) / box.height) * 2 };
  }

  /** Where the pointer is, in pixels from the middle of the window, and how far a finger's full deflection reaches. */
  private locate(event: PointerEvent): { x: number; y: number } {
    const box = this.host.getBoundingClientRect();
    this.reach = Math.max(1, Math.min(box.width, box.height) * TOUCH_REACH);
    return { x: event.clientX - (box.left + box.width / 2), y: box.top + box.height / 2 - event.clientY };
  }

  /** On foot: whether a finger landing here is the stick, by Roblox's rule: the left of the window, below its top third. */
  private inStickZone(event: PointerEvent): boolean {
    const box = this.host.getBoundingClientRect();
    return event.clientX - box.left < box.width * STICK_ZONE_WIDE && event.clientY - box.top > box.height * STICK_ZONE_TOP;
  }

  private moveStick(x: number, y: number): void {
    this.offsetX = x - this.originX;
    this.offsetY = y - this.originY;
    this.stickX = clamp(this.offsetX / this.reach, -1, 1);
    this.stickY = clamp(this.offsetY / this.reach, -1, 1);
  }

  private endTouches(): void {
    this.touchId = null;
    this.stickX = 0;
    this.stickY = 0;
    this.lookFingers.clear();
    this.fingerDown.clear();
    this.pair = null;
  }

  /** How far apart the two fingers that look around are (pixels), or 0 unless there are exactly two. */
  private fingerSpread(): number {
    if (this.lookFingers.size !== 2) return 0;
    const [a, b] = [...this.lookFingers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === "touch") {
      if (event.pointerId === this.touchId) {
        const at = this.locate(event);
        this.moveStick(at.x, at.y);
        return;
      }
      const finger = this.lookFingers.get(event.pointerId);
      if (!finger) return;
      const before = this.fingerSpread();
      const dx = event.clientX - finger.x;
      const dy = event.clientY - finger.y;
      finger.x = event.clientX;
      finger.y = event.clientY;
      const down = this.fingerDown.get(event.pointerId);
      if (down) down.moved += Math.hypot(dx, dy);
      if (this.pair) this.pair.moved += Math.hypot(dx, dy);
      if (this.lookFingers.size === 1) {
        // One finger drags the view round, the way the mouse does.
        this.lookYaw -= dx * FINGER_TURN * this.options.lookSpeed;
        this.fingerPitch += dy * FINGER_TILT * this.options.lookSpeed;
      } else if (before > 0) {
        // Two pinch: moving apart brings the camera in, as the wheel does.
        this.zoomClicks += (this.fingerSpread() - before) * SPREAD_CLICKS;
      }
      return;
    }
    if (this.mouseHeld || event.pointerId !== this.lookPointer) return;
    const dx = event.clientX - this.lookX;
    const dy = event.clientY - this.lookY;
    this.lookX = event.clientX;
    this.lookY = event.clientY;
    if (dx === 0 && dy === 0) return;
    if (this.clickDown) this.clickDown.moved += Math.hypot(dx, dy);
    // Moving the mouse right turns the view right (a negative yaw); moving it down tilts the view down.
    if (this.onFoot) {
      this.lookYaw -= dx * MOUSE_TURN * this.options.lookSpeed;
      this.lookPitch += dy * MOUSE_TILT * this.options.lookSpeed;
    } else {
      const perPixel = LOOK_PER_HEIGHT / Math.max(200, this.host.clientHeight);
      this.lookYaw -= dx * perPixel;
      this.lookPitch += dy * perPixel;
    }
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.lastPointer = event.pointerType;
    this.usePad(false);
    if (overPanel(event)) return;
    if (event.pointerType === "touch") {
      if (this.onFoot) {
        // The first finger on the lower left is the stick; any other looks around, and two of those pinch. While a
        // menu is open there is no stick (Roblox hides it under the choices of a conversation), nor until the walk is
        // under way: behind a card or the avatar editor every finger looks around.
        // With Tap to Move there is no stick, as in Roblox: every finger looks around, and a tap walks.
        if (this.touchId === null && this.menu === null && this.active && !this.options.clickToMove && this.inStickZone(event)) {
          this.touchId = event.pointerId;
          const at = this.locate(event);
          this.originX = at.x;
          this.originY = at.y;
          this.moveStick(at.x, at.y);
        } else if (this.lookFingers.size < 2) {
          this.lookFingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
          this.fingerDown.set(event.pointerId, { at: performance.now(), moved: 0 });
          // Two fingers pinch: neither is a tap. Together, both down and up again at once, they may be a tap of two.
          if (this.lookFingers.size === 2) {
            for (const finger of this.fingerDown.values()) finger.moved = Infinity;
            this.pair = { at: performance.now(), moved: 0 };
          }
        }
        return;
      }
      // In the air the first finger steers for as long as it stays down, from wherever it landed.
      if (this.touchId !== null) return;
      this.touchId = event.pointerId;
      const at = this.locate(event);
      this.originX = at.x;
      this.originY = at.y;
      this.moveStick(at.x, at.y);
      return;
    }
    if (this.mouseHeld) {
      // With the mouse held there is no arrow to press the prompt's button with, so a click anywhere uses the tool
      // held, as in Roblox, or else is that press; or picks what the pointer points at in a menu that is open.
      if (this.onFoot && event.button === 0) {
        if (this.menu) this.menu.pick();
        else {
          this.tap = null;
          // Held on, it holds the prompt pressed (`useHeld`).
          this.lockedPress = true;
          this.onAction("activate");
        }
      }
      return;
    }
    // A click on the view takes hold of the mouse where the walk wants it held and the browser has not yet agreed.
    const asking = this.wantsMouse();
    if (asking) this.askForMouse();
    // Until it does, or in the air, a drag with the button held looks around: the left button, and on foot the right as well, as in Roblox.
    if ((event.button !== 0 && !(this.onFoot && event.button === 2)) || this.lookPointer !== null) return;
    // Where the browser will not hold the mouse, a click on foot uses the tool held there, as a tap does; with Click to
    // Move a right click (Ctrl and a click on a Mac) walks there.
    const button = event.button === 0 && event.ctrlKey && this.options.clickToMove && MAC ? 2 : event.button;
    this.clickDown = this.onFoot && !asking && (button === 0 || (button === 2 && this.options.clickToMove)) ? { button, at: performance.now(), moved: 0 } : null;
    this.lookPointer = event.pointerId;
    this.lookX = event.clientX;
    this.lookY = event.clientY;
    try {
      // So that the drag keeps turning the view, and its end is heard, even outside the window.
      this.host.setPointerCapture(event.pointerId);
    } catch {
      // Not every pointer can be captured; the view then stops turning when the pointer leaves the window.
    }
    // No text selection or image dragging starts from a drag over the view.
    event.preventDefault();
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerType !== "touch" && (event.type !== "pointerup" || event.button === 0)) this.lockedPress = false;
    if (event.pointerType === "touch") {
      if (event.pointerId === this.touchId) {
        this.touchId = null;
        this.stickX = 0;
        this.stickY = 0;
      }
      // A finger that came down on the view and up again without dragging is a tap: it uses the tool held, there; with
      // Tap to Move it walks there instead, and two fingers tapped together use the tool, as in Roblox.
      const down = this.fingerDown.get(event.pointerId);
      this.fingerDown.delete(event.pointerId);
      const tapped = down && event.type === "pointerup" && performance.now() - down.at < TAP_TIME && down.moved < TAP_SLOP;
      const playing = this.onFoot && this.active && this.menu === null;
      const pair = this.pair;
      if (this.lookFingers.size === 2) this.pair = null;
      if (tapped && this.lookFingers.size === 1 && playing && this.options.clickToMove) {
        this.moveAt = this.viewPoint(event.clientX, event.clientY);
        this.onAction("move-to");
      } else if (tapped && this.lookFingers.size === 1 && playing && this.holding) {
        this.tap = this.viewPoint(event.clientX, event.clientY);
        this.onAction("activate");
      } else if (pair && this.lookFingers.size === 2 && event.type === "pointerup" && playing && this.holding && this.options.clickToMove) {
        const other = [...this.lookFingers.entries()].find(([id]) => id !== event.pointerId)?.[1];
        if (other && performance.now() - pair.at < TAP_TIME && pair.moved < TAP_SLOP * 2) {
          this.tap = this.viewPoint((event.clientX + other.x) / 2, (event.clientY + other.y) / 2);
          this.onAction("activate");
        }
      }
      this.lookFingers.delete(event.pointerId);
      return;
    }
    if (event.pointerId === this.lookPointer && (event.type !== "pointerup" || event.button === 0 || event.button === 2)) {
      const down = this.clickDown;
      this.clickDown = null;
      const held = down ? performance.now() - down.at : Infinity;
      const playing = this.onFoot && this.active && this.menu === null;
      const clicked = down && down.button === 0 && event.type === "pointerup" && event.button === 0 && held < TAP_TIME && down.moved < TAP_SLOP;
      const moved = down && down.button === 2 && event.type === "pointerup" && held < MOVE_CLICK_TIME && down.moved < MOVE_CLICK_SLOP;
      if (clicked && playing && this.holding) {
        this.tap = this.viewPoint(event.clientX, event.clientY);
        this.onAction("activate");
      } else if (moved && playing && this.options.clickToMove) {
        this.moveAt = this.viewPoint(event.clientX, event.clientY);
        this.onAction("move-to");
      }
      this.endLook();
    }
  };

  // ----- A game controller -------------------------------------------------------------

  private readonly onPadConnected = (): void => {
    if (this.findPad()) this.schedulePad();
    else this.clearPad();
  };

  /** The controller to read: the first connected one in the standard layout, else the first connected at all. */
  private findPad(): Gamepad | null {
    const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
    let any: Gamepad | null = null;
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      if (pad.mapping === "standard") return pad;
      any ??= pad;
    }
    return any;
  }

  private schedulePad(): void {
    if (this.padFrame === null) this.padFrame = window.requestAnimationFrame(this.pollPad);
  }

  /** Lets go of everything the controller was holding. */
  private clearPad(): void {
    this.padX = 0;
    this.padY = 0;
    this.padFaster = 0;
    this.padSlower = 0;
    this.padSlide = 0;
    this.padRunLeft = 0;
    this.padJump = false;
    this.padLooking = false;
    this.padDown = [];
    this.padTime = null;
    this.menuWay = null;
  }

  private usePad(on: boolean): void {
    if (this.padUsed === on) return;
    this.padUsed = on;
    this.onDevice?.(on);
  }

  /**
   * Reads the controller once a frame for as long as one is connected: its sticks and triggers into what `read`,
   * `readWalk` and `takeLook` hand over, and its presses as one-off actions. On foot as in Roblox: the left stick
   * walks, the right stick turns the view, A jumps, X uses what is in reach (Roblox's button for a prompt), R3
   * moves the zoom on, Y opens the emote wheel (where the left stick points, A picks and B closes it), LB and RB
   * step along the backpack's hotbar and R2 uses the tool held (Roblox's); and R2 runs while none is held, L2 always.
   * In the air the left stick steers, the right stick looks round the vehicle, R2 and L2 are faster and slower, R1
   * and L1 slide, and Y changes the vehicle. Start pauses and Back starts again.
   * While a card is up (the start card or the pause menu) the D-pad and the left stick move between its buttons, A
   * presses the one picked, and B closes the pause menu.
   */
  private readonly pollPad = (time: number): void => {
    this.padFrame = null;
    const pad = this.findPad();
    if (!pad) {
      this.clearPad();
      return;
    }
    const seconds = this.padTime === null ? 0 : Math.min(PAD_LONGEST_POLL, (time - this.padTime) / 1000);
    this.padTime = time;
    const axis = (i: number) => pad.axes[i] ?? 0;
    const button = (i: number) => pad.buttons[i]?.value ?? 0;
    const down = pad.buttons.map((b) => b.pressed);
    // A press is a button down now that was up at the last reading.
    const before = this.padDown;
    const pressed = (i: number) => (down[i] ?? false) && !(before[i] ?? false);
    this.padDown = down;

    // Sticks: +x right; the browser's +y is down, turned here to +y up for the left stick.
    const leftX = axis(0);
    const leftY = -axis(1);
    const rightX = axis(2);
    const rightY = axis(3);
    if (this.onFoot && this.menu) {
      // A menu is open: the left stick points into it rather than walking.
      this.padX = 0;
      this.padY = 0;
      this.menu.point(clamp(leftX, -1, 1), clamp(-leftY, -1, 1));
      const speed = this.options.lookSpeed;
      this.lookYaw -= padLookCurve(rightX) * PAD_TURN * speed * seconds;
      this.lookPitch += padLookCurve(rightY) * PAD_TILT * speed * seconds;
      this.padLooking = false;
    } else if (this.onFoot) {
      const tilt = Math.hypot(leftX, leftY);
      this.padX = tilt > PAD_WALK_DEAD ? clamp(leftX, -1, 1) : 0;
      this.padY = tilt > PAD_WALK_DEAD ? clamp(leftY, -1, 1) : 0;
      // Pushing the right stick right turns the view right (a negative yaw), and pushing it down tilts it down.
      const speed = this.options.lookSpeed;
      this.lookYaw -= padLookCurve(rightX) * PAD_TURN * speed * seconds;
      this.lookPitch += padLookCurve(rightY) * PAD_TILT * speed * seconds;
      this.padLooking = false;
    } else {
      this.padX = shaped(leftX, PAD_AIR_DEAD);
      this.padY = shaped(leftY, PAD_AIR_DEAD);
      const lookX = shaped(rightX, PAD_AIR_DEAD);
      const lookY = shaped(rightY, PAD_AIR_DEAD);
      this.padLooking = lookX !== 0 || lookY !== 0;
      this.lookYaw -= lookX * PAD_AIR_LOOK * seconds;
      this.lookPitch += lookY * PAD_AIR_LOOK * seconds;
    }
    if (!this.active) this.padStickSpent = true;
    else if (this.padX === 0 && this.padY === 0) this.padStickSpent = false;
    if (this.padStickSpent) this.padX = this.padY = 0;
    this.padFaster = button(PAD.r2);
    this.padSlower = this.onFoot ? 0 : button(PAD.l2);
    this.padRunLeft = this.onFoot ? button(PAD.l2) : 0;
    this.padSlide = this.onFoot ? 0 : (down[PAD.r1] ? 1 : 0) - (down[PAD.l1] ? 1 : 0);
    if (!down[PAD.a]) this.padJumpSpent = false;
    this.padJump = this.onFoot && this.active && this.menu === null && (down[PAD.a] ?? false) && !this.padJumpSpent;

    const used =
      down.some((b) => b) || Math.hypot(leftX, leftY) > PAD_WALK_DEAD || Math.hypot(rightX, rightY) > PAD_AIR_DEAD || this.padFaster > 0.1 || button(PAD.l2) > 0.1;
    if (used) this.usePad(true);

    if (pressed(PAD.start)) this.onAction("pause");
    // The way the D-pad or the left stick is pushed, again and again while held: between the buttons of a card that is
    // up, and through a menu over the walk that is stepped through (PointingMenu.step).
    const stepping = !this.active || (this.onFoot && this.menu?.step !== undefined);
    const way = stepping ? this.menuWayHeld(down, leftX, leftY) : null;
    let stepped: MenuWay | null = null;
    if (this.menuFresh && this.active) {
      // Held already as the menu opened, as when walking with the stick: it steps once let go and pushed again.
      this.menuWay = way;
      this.menuFresh = false;
    } else if (way !== this.menuWay) {
      this.menuWay = way;
      this.menuRepeat = MENU_REPEAT_AFTER;
      stepped = way;
    } else if (way !== null) {
      this.menuRepeat -= seconds;
      if (this.menuRepeat <= 0) {
        this.menuRepeat += MENU_REPEAT_EVERY;
        stepped = way;
      }
    }
    if (this.active) {
      if (stepped !== null && this.onFoot) this.menu?.step?.(STEPS[stepped]);
    } else {
      // A card is up: the D-pad or the left stick moves between its buttons, A presses the one picked (held on once
      // the walk is under way, it is no jump) and B closes the pause menu.
      if (stepped !== null) this.onAction(stepped);
      if (pressed(PAD.a)) {
        this.padJumpSpent = true;
        this.onAction("menu-select");
      } else if (pressed(PAD.b)) {
        this.onAction("menu-back");
      }
    }
    if (this.menu && this.active && this.onFoot) {
      // A menu is open over the walk: A picks, B or Y again closes it.
      if (pressed(PAD.a)) {
        this.padJumpSpent = true;
        this.menu?.pick();
      } else if (pressed(PAD.b) || pressed(PAD.y)) {
        this.menu?.back();
      }
    } else if (pressed(PAD.y)) {
      // Y changes the vehicle in the air and opens the emote wheel on foot.
      this.onAction(this.onFoot ? "emotes" : "vehicle");
    }
    if (pressed(PAD.x)) this.onAction("use");
    if (this.onFoot && this.active && this.menu === null) {
      // The backpack, as Roblox's: the shoulder buttons step along the hotbar, and R2 uses the tool held.
      if (pressed(PAD.l1)) this.onAction("tools-back");
      if (pressed(PAD.r1)) this.onAction("tools-on");
      if (pressed(PAD.r2) && this.holding) {
        this.tap = null;
        this.onAction("activate");
      }
    }
    if (pressed(PAD.back)) this.onAction("reset");
    if (pressed(PAD.r3) && this.onFoot) this.padZoomPresses++;
    this.schedulePad();
  };

  /**
   * The way the D-pad or the left stick points while a card is up, or null. The stick points once pushed past
   * MENU_STICK and goes on pointing until it comes back under MENU_STICK_BACK, so a stick held near the line does
   * not flicker.
   */
  private menuWayHeld(down: readonly boolean[], x: number, y: number): MenuWay | null {
    if (down[PAD.up]) return "menu-up";
    if (down[PAD.down]) return "menu-down";
    if (down[PAD.left]) return "menu-left";
    if (down[PAD.right]) return "menu-right";
    if (Math.hypot(x, y) < (this.menuWay === null ? MENU_STICK : MENU_STICK_BACK)) return null;
    // Here +y is up.
    if (Math.abs(y) >= Math.abs(x)) return y > 0 ? "menu-up" : "menu-down";
    return x > 0 ? "menu-right" : "menu-left";
  }

  private readonly onContextMenu = (event: Event): void => {
    // A menu popping up over the view would only get in the way of flying.
    if (!overPanel(event)) event.preventDefault();
  };
}
