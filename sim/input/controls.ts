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
 * One-off commands, as opposed to held controls. "use" is E or Enter, or on foot a click while the page holds the
 * mouse: take the ticket, board the plane. "freed" is not a key of ours: the browser gave the mouse back while it
 * was looking around on foot (Esc does that, and so does leaving the window), which the page takes as a pause.
 */
export type ControlAction = "pause" | "reset" | "vehicle" | "tuning" | "use" | "freed";

export interface ControlOptions {
  /** Up on the keys pushes the nose down, as on a real stick. */
  invertPitch: boolean;
  /** On foot: how fast the mouse or a finger turns the view, as a multiple of Roblox's own speed. */
  lookSpeed: number;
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
  Enter: "use",
  NumpadEnter: "use",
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

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function shaped(value: number): number {
  const size = Math.abs(value);
  if (size <= DEAD_ZONE) return 0;
  return Math.sign(value) * Math.pow((size - DEAD_ZONE) / (1 - DEAD_ZONE), CURVE);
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
  if (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement) return activates;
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
  }

  setOptions(options: ControlOptions): void {
    this.options = { ...options };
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
    out.turn = turn;
    out.pitch = this.options.invertPitch ? -pitch : pitch;
    const buttons = (this.fasterButton ? 1 : 0) - (this.slowerButton ? 1 : 0);
    out.throttle = Math.max(-1, Math.min(1, down("ShiftLeft", "ShiftRight") - down("Space") + buttons));
    out.strafe = down("KeyE") - down("KeyQ");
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
    let run = held.has("ShiftLeft") || held.has("ShiftRight");
    if (right === 0 && forward === 0 && this.touchId !== null) {
      right = shaped(this.stickX);
      forward = shaped(this.stickY);
      // A finger pushed all the way runs.
      run = Math.hypot(this.stickX, this.stickY) > RUN_FROM;
    }
    out.right = right;
    out.forward = forward;
    out.run = run;
    out.jump = held.has("Space") || this.jumpButton;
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

  /** The page's jump button, for a touch screen: held or let go. */
  setJump(held: boolean): void {
    this.jumpButton = held && this.onFoot;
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
    out.held = this.lookPointer !== null;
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
    if (this.askLater !== null) window.clearTimeout(this.askLater);
    this.askLater = null;
    if (document.pointerLockElement === this.host) document.exitPointerLock();
  }

  // ----- Keys -------------------------------------------------------------

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (keyBelongsToPage(event)) return;
    const action = ACTION_KEYS[event.code];
    if (action) {
      event.preventDefault();
      // Esc makes the browser give the mouse back, which is passed on as "freed". Where the browser also lets the
      // page see that press, it is the same press and must not count again.
      if (event.code === "Escape" && performance.now() - this.freedAt < SAME_ESCAPE) return;
      if (!event.repeat) this.onAction(action);
      return;
    }
    if (!HELD_KEYS.has(event.code)) return;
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

  /** Whether the page should be holding the mouse now: on foot, under way, not being played with a finger, and in a browser that can hold one at all. */
  private wantsMouse(): boolean {
    if (!this.onFoot || !this.active || this.scriptedWalk !== null) return false;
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
    if (overPanel(event)) return;
    if (event.pointerType === "touch") {
      if (this.onFoot) {
        // The first finger on the lower left is the stick; any other looks around, and two of those pinch.
        if (this.touchId === null && this.inStickZone(event)) {
          this.touchId = event.pointerId;
          const at = this.locate(event);
          this.originX = at.x;
          this.originY = at.y;
          this.moveStick(at.x, at.y);
        } else if (this.lookFingers.size < 2) {
          this.lookFingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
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
      // With the mouse held there is no arrow to press the prompt's button with, so a click anywhere is that press.
      if (this.onFoot && event.button === 0) this.onAction("use");
      return;
    }
    // A click on the view takes hold of the mouse where the walk wants it held and the browser has not yet agreed.
    if (this.wantsMouse()) this.askForMouse();
    // Until it does, or in the air, a drag with the button held looks around: the left button, and on foot the right as well, as in Roblox.
    if ((event.button !== 0 && !(this.onFoot && event.button === 2)) || this.lookPointer !== null) return;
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
    if (event.pointerType === "touch") {
      if (event.pointerId === this.touchId) {
        this.touchId = null;
        this.stickX = 0;
        this.stickY = 0;
      }
      this.lookFingers.delete(event.pointerId);
      return;
    }
    if (event.pointerId === this.lookPointer && (event.type !== "pointerup" || event.button === 0 || event.button === 2)) this.endLook();
  };

  private readonly onContextMenu = (event: Event): void => {
    // A menu popping up over the view would only get in the way of flying.
    if (!overPanel(event)) event.preventDefault();
  };
}
