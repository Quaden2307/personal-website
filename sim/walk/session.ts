/**
 * The visit, from the plaza to the air. It starts on foot: the visitor walks
 * a little person across the plaza, takes a ticket at the booth, climbs the
 * stairs to the gate and boards the plane waiting there, which then takes off
 * as the flight (sim/flight/session.ts). The world says where all of that is
 * (WalkToPlane in sim/core/types.ts); a world without it starts in the air.
 *
 * This is the simulator's pilot for the whole visit. While walking it steps
 * the walk and moves the camera itself, and has the flight draw the plane
 * waiting on its wheels. Boarding fades the view out, and by the time it
 * fades in again the flight has taken over and this only passes the frame
 * loop on to it. The page talks to this for the walk (prompts, the ticket,
 * starting again) and to the flight for everything about flying.
 */
import { LookAround } from "../camera/look";
import type { Pilot, Sim } from "../core/sim";
import type { Vec3Tuple, WalkToPlane } from "../core/types";
import type { FlightSession } from "../flight/session";
import type { LookInput } from "../input/controls";
import { WalkCamera } from "./camera";
import { createFloorPreview, type FloorPreview } from "./floor-preview";
import { createWalkState, placeWalker, stepWalk, WALK, within, wrapHeading, type WalkInput, type WalkState } from "./motion";
import { Walker, type WalkerPose } from "./walker";

/** On foot; boarding, while the view fades out; in the air. */
export type WalkStage = "walking" | "boarding" | "flying";

/** What the walker can do where they stand: take a ticket, board, or be told they need a ticket to board. */
export type WalkPrompt = "ticket" | "board" | "needTicket";

export type WalkEvent = "ticket" | "boarding" | "boarded" | "restart";

export interface WalkListener {
  onEvent?(event: WalkEvent): void;
}

/** What the page shows about the walk. */
export interface WalkReadout {
  stage: WalkStage;
  prompt: WalkPrompt | null;
  /** The walker has their ticket. */
  ticket: boolean;
  /** 0 to 1: how far the view should be faded out, around boarding and starting again. */
  fade: number;
}

/** Scripted walking, for checks and for the browser console: window.__sim.walk. */
export interface WalkDebugHandle {
  /** The stage, where the walker stands (heading in degrees), their speed, the ticket and what they can do here. */
  state(): Record<string, number | string | boolean | null>;
  /** Walks with these controls instead of the keys and the finger. Null hands control back. */
  setInput(input: Partial<WalkInput> | null): void;
  /** Puts the walker on the floor at (x, z), facing `heading` (radians: 0 north, positive left). Throws where there is no floor. */
  place(x: number, z: number, heading: number): void;
  /** What E does: takes the ticket at the booth, boards at the plane. */
  use(): void;
  /** Straight into the air from the gate, without the walk or the fade. */
  board(): void;
  /** Back to the plaza, on foot, without a ticket. */
  restart(): void;
  /** The walker's little jump for joy, as on taking the ticket. */
  hop(): void;
  /** Holds the view turned this far around the walker (degrees), as the mouse would; null lets it swing back. */
  setLook(angles: { yaw: number; pitch: number } | null): void;
  /** Draws the floor the walker may stand on as a chequered sheet and the landmark as a marker, to check them against the scenery (sim/walk/floor-preview.ts). */
  showFloor(on: boolean): void;
  /**
   * The walk as the world lays it out (where it starts, the ticket, the plane, the takeoff, and the landmark or
   * null), with the walker's own measures (WALK): what a script needs to find its own way to the plane.
   */
  route(): Pick<WalkToPlane, "start" | "ticket" | "plane" | "takeoff"> & { landmark: Vec3Tuple | null; walker: typeof WALK };
  /** The floor's height at (x, z), or null where the walker may not stand (WalkToPlane.floor). */
  floorAt(x: number, z: number): number | null;
}

/** Boarding: the view fades out, stays out while the walker goes and the flight begins, and fades in again (s). */
const FADE_OUT = 0.45;
const FADE_HOLD = 0.2;
const FADE_IN = 0.7;

const DEG = 180 / Math.PI;

export class WalkSession implements Pilot {
  private readonly walker: Walker;
  private readonly camera: WalkCamera;
  private readonly look = new LookAround();
  private readonly lookInput: LookInput = { held: false, yaw: 0, pitch: 0 };
  private readonly input: WalkInput = { forward: 0, turn: 0, run: false };
  /** What the walker is asked while boarding: nothing, so they come to a stop. */
  private readonly still: WalkInput = { forward: 0, turn: 0, run: false };
  private readonly state: WalkState;
  /** Where the walker was one step ago, and where they are drawn this frame. */
  private readonly previous: WalkerPose = { x: 0, y: 0, z: 0, heading: 0, stride: 0 };
  private readonly pose: WalkerPose = { x: 0, y: 0, z: 0, heading: 0, stride: 0 };
  private stage: WalkStage = "walking";
  private ticket = false;
  /** Seconds since boarding began, while the view fades out and in around it; null otherwise. */
  private boarding: number | null = null;
  /** Seconds left of the view fading in after starting again on the plaza. */
  private arriving = 0;
  /** The walker was put somewhere rather than walked there, so nothing should be smoothed across the move. */
  private jumped = true;
  private listener: WalkListener = {};
  /** The walkable floor drawn for checking (WalkDebugHandle.showFloor). */
  private floorPreview: FloorPreview | null = null;

  constructor(
    private readonly sim: Sim,
    private readonly flight: FlightSession,
    private readonly route: WalkToPlane,
  ) {
    const world = sim.world;
    this.state = createWalkState(route.start);
    this.walker = new Walker(sim.scene, world.collision, world.bounds.ceiling + 100);
    this.camera = new WalkCamera(sim.camera, world.collision, route.floor, route.landmark);
    flight.park(route.plane);
    this.camera.avoid(flight.parkedPlane);
    this.refresh();
    if (sim.ctx.debug && window.__sim) window.__sim.walk = this.debugHandle();
  }

  /** Tells the page what happens on the walk. */
  listen(listener: WalkListener): void {
    this.listener = listener;
  }

  // ----- The frame loop (Pilot) -------------------------------------------

  step(dt: number): void {
    if (this.stage === "flying") {
      this.flight.step(dt);
      return;
    }
    this.copyState(this.previous);
    const input = this.stage === "walking" ? this.flight.controls.readWalk(this.input) : this.still;
    stepWalk(this.state, input, this.route.floor, dt);
  }

  frame(blend: number, frameSeconds: number): void {
    this.fadeOn(frameSeconds);
    if (this.stage === "flying") {
      this.flight.frame(blend, frameSeconds);
      return;
    }
    this.flight.frameParked(frameSeconds);
    if (this.jumped) {
      this.copyState(this.previous);
      this.camera.snap();
      this.look.reset();
      this.walker.snap();
      this.jumped = false;
    }
    // Draw the walker between the last two steps, so motion is smooth at any refresh rate.
    const s = this.state;
    const from = this.previous;
    const pose = this.pose;
    pose.x = from.x + (s.x - from.x) * blend;
    pose.y = from.y + (s.y - from.y) * blend;
    pose.z = from.z + (s.z - from.z) * blend;
    pose.heading = from.heading + wrapHeading(s.heading - from.heading) * blend;
    pose.stride = from.stride + (s.stride - from.stride) * blend;
    this.walker.update(pose, this.route.floor, frameSeconds);

    this.look.apply(this.flight.controls.takeLook(this.lookInput));
    this.look.update(frameSeconds);
    this.camera.update(pose, this.look, frameSeconds);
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
      this.walker.update(this.pose, this.route.floor, 0);
      changed = true;
    }
    const input = this.flight.controls.takeLook(this.lookInput);
    const moved = input.yaw !== 0 || input.pitch !== 0;
    this.look.apply(input);
    const swung = this.look.update(frameSeconds);
    if (!moved && !swung) return changed;
    this.camera.update(this.pose, this.look, frameSeconds);
    return true;
  }

  describe(): string[] {
    if (this.stage === "flying") return this.flight.describe();
    const s = this.state;
    return [
      `on foot at ${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}   heading ${Math.round((((-s.heading * DEG) % 360) + 360) % 360)}°   ${s.speed.toFixed(1)} m/s`,
      `${this.stage}   ticket ${this.ticket ? "yes" : "no"}   ${this.prompt() ?? "nothing to do here"}`,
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
    this.flight.dispose();
  }

  // ----- What the page can ask and change -------------------------------------

  readout(out: WalkReadout): WalkReadout {
    out.stage = this.stage;
    out.prompt = this.prompt();
    out.ticket = this.ticket;
    out.fade = this.fade();
    return out;
  }

  /** What E, Enter or a tap on the prompt does: takes the ticket at the booth, boards at the plane. */
  use(): void {
    if (this.stage !== "walking") return;
    const prompt = this.prompt();
    if (prompt === "ticket") {
      this.ticket = true;
      this.walker.hop();
      this.listener.onEvent?.("ticket");
    } else if (prompt === "board") {
      this.stage = "boarding";
      this.boarding = 0;
      this.arriving = 0;
      this.walker.hop();
      this.listener.onEvent?.("boarding");
    }
  }

  /** Back to the plaza, on foot and without a ticket, with the plane waiting at the gate again. */
  restart(): void {
    this.flight.park(this.route.plane);
    this.camera.avoid(this.flight.parkedPlane);
    placeWalker(this.state, this.route.start.position, this.route.start.heading);
    this.stage = "walking";
    this.ticket = false;
    this.boarding = null;
    this.arriving = FADE_IN;
    this.walker.visible = true;
    this.jumped = true;
    this.refresh();
    this.listener.onEvent?.("restart");
  }

  // ----- Inside -----------------------------------------------------------------

  /** What the walker can do where they stand. */
  private prompt(): WalkPrompt | null {
    if (this.stage !== "walking") return null;
    const { ticket, plane } = this.route;
    if (!this.ticket && within(this.state, ticket.position, ticket.reach)) return "ticket";
    if (within(this.state, plane.position, plane.reach)) return this.ticket ? "board" : "needTicket";
    return null;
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
    this.walker.visible = false;
    this.stage = "flying";
    this.flight.depart(this.route.takeoff, run ? this.route.floor : undefined);
    this.listener.onEvent?.("boarded");
  }

  /** Puts the walker and the camera where the walk now says they are and has the view drawn again. */
  private refresh(): void {
    this.frame(1, 0);
    this.sim.requestFrame();
  }

  private copyState(to: WalkerPose): void {
    const s = this.state;
    to.x = s.x;
    to.y = s.y;
    to.z = s.z;
    to.heading = s.heading;
    to.stride = s.stride;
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
          ticket: this.ticket,
          prompt: this.prompt(),
          fade: this.fade(),
          lookYaw: this.look.yaw * DEG,
          lookPitch: this.look.pitch * DEG,
        };
      },
      setInput: (input) => this.flight.controls.setScriptedWalk(input),
      place: (x, z, heading) => {
        const y = this.route.floor(x, z);
        if (y === null) throw new Error(`There is no floor to stand on at ${x}, ${z}.`);
        if (this.stage !== "walking") this.restart();
        placeWalker(this.state, [x, y, z], heading);
        this.jumped = true;
        this.refresh();
      },
      use: () => this.use(),
      board: () => {
        if (this.stage === "flying") return;
        this.ticket = true;
        this.boarding = null;
        this.arriving = 0;
        this.takeOff(false);
      },
      restart: () => this.restart(),
      hop: () => this.walker.hop(),
      setLook: (angles) => {
        this.look.pin(angles === null ? null : { yaw: angles.yaw / DEG, pitch: angles.pitch / DEG });
        if (this.stage !== "flying") this.camera.update(this.pose, this.look, 0);
        this.sim.requestFrame();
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
        const { start, ticket, plane, takeoff, landmark } = this.route;
        return { start, ticket, plane, takeoff, landmark: landmark ?? null, walker: WALK };
      },
      floorAt: (x, z) => this.route.floor(x, z),
    };
  }
}
