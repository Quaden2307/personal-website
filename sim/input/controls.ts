/**
 * Keyboard, mouse, trackpad and touch, turned into what the flight model, the
 * walk and the camera read. Keys are matched by position on the keyboard
 * (event.code), so W A S D sit where they should on any layout.
 *
 * The keys fly the vehicle, and before that walk the visitor to it: the same
 * keys, read with `readWalk` instead of `read`. The mouse only looks around:
 * holding the left button and moving the mouse turns the view around the
 * vehicle or the walker, and letting go brings the view back behind them
 * (sim/camera/look.ts). On a touch screen, where there are no keys, a finger
 * is a stick that rests wherever it first touched.
 */
import type { ControlInput } from "../flight/model";
import type { WalkInput } from "../walk/motion";

/** One-off commands, as opposed to held controls. "use" is E or Enter: take the ticket, board the plane. */
export type ControlAction = "pause" | "reset" | "vehicle" | "tuning" | "use";

export interface ControlOptions {
  /** Up on the keys pushes the nose down, as on a real stick. */
  invertPitch: boolean;
}

/** How far the mouse has asked the view to turn since it was last asked, and whether it is still being held. */
export interface LookInput {
  /** The left button is down over the view: the view stays where the mouse puts it. */
  held: boolean;
  /** Radians. Positive turns the view left, as yaw does everywhere in the simulator. */
  yaw: number;
  /** Radians. Positive tilts the view down, raising the camera above the vehicle. */
  pitch: number;
}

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
const HELD_KEYS: ReadonlySet<string> = new Set([...STEER_KEYS, "ShiftLeft", "ShiftRight", "Space", "KeyQ", "KeyE"]);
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

/** How far the view turns for a drag across the full height of the window (radians), so it feels the same in any window. */
const LOOK_PER_HEIGHT = 1.4 * Math.PI;

/** Finger travel that gives full deflection, as a share of the window's shorter side. */
const TOUCH_REACH = 0.2;
/** Share of that travel inside which a finger does nothing, and the size of the ring drawn under it. */
const DEAD_ZONE = 0.07;
const RING = 0.12;
/** Above 1, the middle of the stick's travel is gentler and the outside sharper. */
const CURVE = 1.5;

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
  private scriptedWalk: WalkInput | null = null;

  // Looking around with the mouse: which pointer holds the view, where it was last, and the turn not yet taken.
  private lookPointer: number | null = null;
  private lookX = 0;
  private lookY = 0;
  private lookYaw = 0;
  private lookPitch = 0;

  // A finger as a stick: -1 to 1 on each axis, +y up, and the same in pixels for drawing it.
  private touchId: number | null = null;
  private stickX = 0;
  private stickY = 0;
  private originX = 0;
  private originY = 0;
  private offsetX = 0;
  private offsetY = 0;
  private reach = 1;

  constructor(
    private readonly host: HTMLElement,
    options: ControlOptions,
    private readonly onAction: (action: ControlAction) => void,
  ) {
    this.options = { ...options };
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.releaseAll);
    host.addEventListener("pointermove", this.onPointerMove);
    host.addEventListener("pointerdown", this.onPointerDown);
    host.addEventListener("pointerup", this.onPointerUp);
    host.addEventListener("pointercancel", this.onPointerUp);
    host.addEventListener("lostpointercapture", this.onPointerUp);
    host.addEventListener("contextmenu", this.onContextMenu);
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
    out.throttle = down("ShiftLeft", "ShiftRight") - down("Space");
    out.strafe = down("KeyE") - down("KeyQ");
    return out;
  }

  /** Replaces the keys and the finger with fixed values while walking, for scripted checks. Null hands control back. */
  setScriptedWalk(input: Partial<WalkInput> | null): void {
    this.scriptedWalk = input === null ? null : { forward: 0, turn: 0, run: false, ...input };
  }

  /** Writes the present walking controls into `out`: the same keys as flying, W and S for forward and back. */
  readWalk(out: WalkInput): WalkInput {
    if (this.scriptedWalk) {
      out.forward = this.scriptedWalk.forward;
      out.turn = this.scriptedWalk.turn;
      out.run = this.scriptedWalk.run;
      return out;
    }
    const held = this.held;
    const down = (a: string, b?: string) => (held.has(a) || (b !== undefined && held.has(b)) ? 1 : 0);
    let turn = down("KeyD", "ArrowRight") - down("KeyA", "ArrowLeft");
    let forward = down("KeyW", "ArrowUp") - down("KeyS", "ArrowDown");
    let run = held.has("ShiftLeft") || held.has("ShiftRight");
    if (turn === 0 && forward === 0 && this.touchId !== null) {
      turn = shaped(this.stickX);
      forward = shaped(this.stickY);
      // A finger pushed all the way runs.
      run = Math.hypot(this.stickX, this.stickY) > 0.92;
    }
    out.turn = turn;
    out.forward = forward;
    out.run = run;
    return out;
  }

  /** True while the left button holds the view. */
  get looking(): boolean {
    return this.lookPointer !== null;
  }

  /** Hands over the turn the mouse has asked for since the last call, and whether the button is still held. */
  takeLook(out: LookInput): LookInput {
    out.held = this.lookPointer !== null;
    out.yaw = this.lookYaw;
    out.pitch = this.lookPitch;
    this.lookYaw = 0;
    this.lookPitch = 0;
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

  /** Lets go of every key, the mouse and the finger. */
  readonly releaseAll = (): void => {
    this.held.clear();
    this.endLook();
    this.touchId = null;
    this.stickX = 0;
    this.stickY = 0;
  };

  dispose(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.releaseAll);
    this.host.removeEventListener("pointermove", this.onPointerMove);
    this.host.removeEventListener("pointerdown", this.onPointerDown);
    this.host.removeEventListener("pointerup", this.onPointerUp);
    this.host.removeEventListener("pointercancel", this.onPointerUp);
    this.host.removeEventListener("lostpointercapture", this.onPointerUp);
    this.host.removeEventListener("contextmenu", this.onContextMenu);
  }

  // ----- Keys -------------------------------------------------------------

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (keyBelongsToPage(event)) return;
    const action = ACTION_KEYS[event.code];
    if (action) {
      event.preventDefault();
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

  // ----- Mouse: looking around -----------------------------------------------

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

  private moveStick(x: number, y: number): void {
    this.offsetX = x - this.originX;
    this.offsetY = y - this.originY;
    this.stickX = clamp(this.offsetX / this.reach, -1, 1);
    this.stickY = clamp(this.offsetY / this.reach, -1, 1);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === "touch") {
      if (event.pointerId !== this.touchId) return;
      const at = this.locate(event);
      this.moveStick(at.x, at.y);
      return;
    }
    if (event.pointerId !== this.lookPointer) return;
    const dx = event.clientX - this.lookX;
    const dy = event.clientY - this.lookY;
    this.lookX = event.clientX;
    this.lookY = event.clientY;
    if (dx === 0 && dy === 0) return;
    const perPixel = LOOK_PER_HEIGHT / Math.max(200, this.host.clientHeight);
    // Moving the mouse right turns the view right (a negative yaw); moving it down tilts the view down.
    this.lookYaw -= dx * perPixel;
    this.lookPitch += dy * perPixel;
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (overPanel(event)) return;
    if (event.pointerType === "touch") {
      // The first finger steers for as long as it stays down, from wherever it landed.
      if (this.touchId !== null) return;
      this.touchId = event.pointerId;
      const at = this.locate(event);
      this.originX = at.x;
      this.originY = at.y;
      this.moveStick(at.x, at.y);
      return;
    }
    if (event.button !== 0 || this.lookPointer !== null) return;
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
      if (event.pointerId !== this.touchId) return;
      this.touchId = null;
      this.stickX = 0;
      this.stickY = 0;
      return;
    }
    if (event.pointerId === this.lookPointer && (event.type !== "pointerup" || event.button === 0)) this.endLook();
  };

  private readonly onContextMenu = (event: Event): void => {
    // A menu popping up over the view would only get in the way of flying.
    if (!overPanel(event)) event.preventDefault();
  };
}
