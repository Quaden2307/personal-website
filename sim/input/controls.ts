/**
 * Keyboard, mouse, trackpad and touch, turned into the four numbers the flight
 * model reads. Keys are matched by position on the keyboard (event.code), so
 * W A S D sit where they should on any layout.
 *
 * The pointer works like a stick: its distance from the middle of the window
 * is how hard the vehicle turns and climbs. The stick is picked up by bringing
 * the pointer to the ring in the middle, so a pointer that happens to be far
 * out never jerks the vehicle around. A finger on a touch screen is a stick
 * that rests wherever it first touched. Whichever was used last, keys or
 * pointer, does the steering.
 */
import type { ControlInput } from "../flight/model";

/** One-off commands, as opposed to held controls. */
export type ControlAction = "pause" | "reset" | "vehicle" | "tuning";

export interface ControlOptions {
  /** Up on the keys and the pointer pushes the nose down, as on a real stick. */
  invertPitch: boolean;
  /** Whether moving the pointer steers. */
  pointerSteering: boolean;
}

/** Where the pointer "stick" is, for drawing it. Distances are in pixels and +y is up. */
export interface PointerStick {
  /** The pointer may steer: the option is on and no script is flying. */
  enabled: boolean;
  /** The pointer is steering now. */
  active: boolean;
  /** The pointer has just moved without steering, so the pilot may be looking for the ring. */
  seeking: boolean;
  /** Where the stick rests, measured from the middle of the window. */
  originX: number;
  originY: number;
  /** Where the pointer is, measured from where the stick rests. */
  x: number;
  y: number;
  /** Radius of the ring that picks the stick up. */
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
};

/** Pointer travel that gives full deflection, as a share of the window's shorter side: for a mouse, and for a finger. */
const REACH = 0.36;
const TOUCH_REACH = 0.2;
/** Shares of that travel: nothing happens inside the dead zone, and the ring picks the stick up. */
const DEAD_ZONE = 0.07;
const RING = 0.12;
/** Above 1, the middle of the stick's travel is gentler and the outside sharper. */
const CURVE = 1.5;
/** How long after a stray pointer movement the ring asks to be noticed (ms). */
const SEEK_TIME = 1600;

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

/** The simulator's own panels mark themselves with data-sim-ui; the pointer does not steer while it is over one. */
function overPanel(event: Event): boolean {
  return event.target instanceof Element && event.target.closest("[data-sim-ui]") !== null;
}

export class Controls {
  private readonly held = new Set<string>();
  private options: ControlOptions;
  private scripted: ControlInput | null = null;

  // The pointer, as a stick: -1 to 1 on each axis, +y up.
  private stickX = 0;
  private stickY = 0;
  private stickActive = false;
  // The same in pixels: where the stick rests (from the middle of the window) and where the pointer is (from there).
  private originX = 0;
  private originY = 0;
  private offsetX = 0;
  private offsetY = 0;
  private reach = 1;
  private strayedAt = -Infinity;
  private boostButton = false;
  private slowButton = false;
  private touchId: number | null = null;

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
    host.addEventListener("contextmenu", this.onContextMenu);
    document.documentElement.addEventListener("mouseleave", this.onLeave);
  }

  setOptions(options: ControlOptions): void {
    this.options = { ...options };
    if (!options.pointerSteering) this.centreStick();
  }

  /** Replaces the keys and the pointer with fixed values, for scripted checks. Null hands control back. */
  setScripted(input: Partial<ControlInput> | null): void {
    this.scripted = input === null ? null : { pitch: 0, turn: 0, throttle: 0, strafe: 0, ...input };
  }

  /** Writes the present controls into `out`. */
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
    if (turn === 0 && pitch === 0 && this.options.pointerSteering && this.stickActive) {
      turn = shaped(this.stickX);
      pitch = shaped(this.stickY);
    }
    out.turn = turn;
    out.pitch = this.options.invertPitch ? -pitch : pitch;
    const boost = down("ShiftLeft", "ShiftRight") || this.boostButton ? 1 : 0;
    const slow = down("Space") || this.slowButton ? 1 : 0;
    out.throttle = boost - slow;
    out.strafe = down("KeyE") - down("KeyQ");
    return out;
  }

  pointerStick(): PointerStick {
    const enabled = this.options.pointerSteering && this.scripted === null;
    const active = enabled && this.stickActive;
    return {
      enabled,
      active,
      seeking: enabled && !active && performance.now() - this.strayedAt < SEEK_TIME,
      originX: this.originX,
      originY: this.originY,
      x: this.offsetX,
      y: this.offsetY,
      ring: this.reach * RING,
    };
  }

  /** Lets go of every key and button, and centres the pointer stick. */
  readonly releaseAll = (): void => {
    this.held.clear();
    this.boostButton = false;
    this.slowButton = false;
    this.touchId = null;
    this.centreStick();
  };

  dispose(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.releaseAll);
    this.host.removeEventListener("pointermove", this.onPointerMove);
    this.host.removeEventListener("pointerdown", this.onPointerDown);
    this.host.removeEventListener("pointerup", this.onPointerUp);
    this.host.removeEventListener("pointercancel", this.onPointerUp);
    this.host.removeEventListener("contextmenu", this.onContextMenu);
    document.documentElement.removeEventListener("mouseleave", this.onLeave);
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
    // The keys take over. The pointer steers again once it is brought back to the ring.
    if (STEER_KEYS.has(event.code) && this.touchId === null) this.centreStick();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  // ----- Pointer ----------------------------------------------------------

  private centreStick(): void {
    this.stickX = 0;
    this.stickY = 0;
    this.stickActive = false;
    this.strayedAt = -Infinity;
  }

  /** Where the pointer is, in pixels from the middle of the window, and how far a full deflection reaches. */
  private locate(event: PointerEvent, reachShare: number): { x: number; y: number } {
    const box = this.host.getBoundingClientRect();
    this.reach = Math.max(1, Math.min(box.width, box.height) * reachShare);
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
      const at = this.locate(event, TOUCH_REACH);
      this.moveStick(at.x, at.y);
      return;
    }
    if (this.touchId !== null) return;
    if (overPanel(event)) {
      // Over a panel the pointer is busy with the panel: fly straight meanwhile.
      this.centreStick();
      return;
    }
    const at = this.locate(event, REACH);
    this.originX = 0;
    this.originY = 0;
    if (!this.stickActive) {
      if (Math.hypot(at.x, at.y) > this.reach * RING) {
        this.offsetX = at.x;
        this.offsetY = at.y;
        this.strayedAt = performance.now();
        return;
      }
      this.stickActive = true;
    }
    this.moveStick(at.x, at.y);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (overPanel(event)) return;
    if (event.pointerType === "touch") {
      // The first finger steers for as long as it stays down, from wherever it landed.
      if (this.touchId !== null) return;
      this.touchId = event.pointerId;
      const at = this.locate(event, TOUCH_REACH);
      this.originX = at.x;
      this.originY = at.y;
      this.stickActive = true;
      this.moveStick(at.x, at.y);
      return;
    }
    if (event.button === 0) this.boostButton = true;
    else if (event.button === 2) this.slowButton = true;
    else return;
    try {
      // So that the button's release is heard even if it happens outside the window.
      (event.target as Element).setPointerCapture(event.pointerId);
    } catch {
      // Not every pointer can be captured; the worst case is a boost that lasts until the next click.
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerType === "touch") {
      if (event.pointerId !== this.touchId) return;
      this.touchId = null;
      this.centreStick();
      return;
    }
    if (event.type === "pointercancel") {
      this.boostButton = false;
      this.slowButton = false;
    } else if (event.button === 0) this.boostButton = false;
    else if (event.button === 2) this.slowButton = false;
  };

  private readonly onContextMenu = (event: Event): void => {
    // The right button slows the vehicle, so it must not open a menu over the view.
    if (!overPanel(event)) event.preventDefault();
  };

  private readonly onLeave = (): void => {
    // The pointer left the window: without this the vehicle would keep the last turn for ever.
    if (this.touchId === null) this.centreStick();
  };
}
