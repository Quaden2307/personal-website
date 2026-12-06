/**
 * One flight: the controls, the flight model, the vehicle on screen and the
 * camera behind it, stepped and drawn by the simulator's frame loop. The page
 * around the canvas talks to this class and to nothing below it.
 */
import { Sphere, Vector3 } from "three/webgpu";
import { ChaseCamera, type VehiclePose } from "../camera/chase";
import { LookAround } from "../camera/look";
import type { Pilot, Sim } from "../core/sim";
import { Controls, type ControlAction, type ControlOptions, type LookInput, type TouchStick } from "../input/controls";
import { PATH_LENGTH } from "./dragon/body";
import {
  CRASH_FADE,
  EDGE_START,
  createFlightState,
  resetFlight,
  stepFlight,
  wrapAngle,
  type ControlInput,
  type FlightEnvironment,
  type FlightStart,
  type FlightState,
} from "./model";
import { FlightPath, pullShare } from "./path";
import { tunables, vehicles, type TunableKey, type VehicleProfile } from "./profile";
import { Trail } from "./trails";
import { createVehicleMesh, type MeshMotion, type VehicleMesh } from "./vehicle-mesh";
import { createVehicleLighting, type VehicleLighting } from "./lighting";
import { airSway, type Sway } from "./air";

export interface FlightOptions extends ControlOptions {
  /** Which vehicle is flown: a key of `vehicles`. */
  vehicle: string;
}

export type FlightEvent = "graze" | "crash" | "respawn" | "reset" | "vehicle";

export interface FlightListener {
  /** A one-off key was pressed: pause, reset, next vehicle, tuning panel. */
  onAction?(action: ControlAction): void;
  onEvent?(event: FlightEvent): void;
}

/** What the page shows about the flight. */
export interface FlightReadout {
  /** m/s */
  speed: number;
  /** Metres above the ground below. */
  altitude: number;
  /** Compass heading in degrees: 0 north, 90 east. */
  heading: number;
  /** -1 slowing, 0 cruising, 1 boosting. */
  throttle: number;
  /** 0 to 1: how far the view should be faded out around a crash. */
  fade: number;
  /** 0 to 1 and beyond: how hard the edge of the world is turning the vehicle back. */
  edge: number;
}

/** Scripted flying, for checks and for the browser console: window.__sim.flight. */
export interface FlightDebugHandle {
  /** Position, attitude, speed, what the assists are doing and where the view is turned. Angles in degrees. */
  state(): Record<string, number>;
  /** Flies with these controls instead of the keys and the finger. Null hands control back. */
  setInput(input: Partial<ControlInput> | null): void;
  /** Puts the vehicle somewhere, level, at cruise speed. Yaw in radians: 0 north, positive left. */
  place(x: number, y: number, z: number, yaw: number): void;
  reset(): void;
  setVehicle(id: string): void;
  setTuning(key: string, value: number): void;
  /**
   * Holds the view turned away from straight behind, as the mouse does: yaw
   * in degrees, positive to the left; pitch in degrees, positive looking down
   * from above. Null lets go, and the view swings back.
   */
  setLook(angles: { yaw: number; pitch: number } | null): void;
}

const OPTIONS_KEY = "fly:options";
const tuningKey = (vehicle: string) => `fly:tuning:${vehicle}`;
const DEG = 180 / Math.PI;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smooth(from: number, to: number, value: number): number {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

function load(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    // Storage can be switched off, and what is in it can be anything.
    return null;
  }
}

function save(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Without storage the choice simply lasts until the page is closed.
  }
}

function loadOptions(): FlightOptions {
  const options: FlightOptions = { vehicle: "plane", invertPitch: false };
  const saved = load(OPTIONS_KEY);
  if (saved !== null && typeof saved === "object") {
    const record = saved as Record<string, unknown>;
    if (typeof record.vehicle === "string" && record.vehicle in vehicles) options.vehicle = record.vehicle;
    if (typeof record.invertPitch === "boolean") options.invertPitch = record.invertPitch;
  }
  return options;
}

/** The vehicle as shipped, with the changes made in the tuning panel on top. */
function loadProfile(defaults: VehicleProfile): VehicleProfile {
  const profile = { ...defaults };
  const saved = load(tuningKey(defaults.id));
  if (saved !== null && typeof saved === "object") {
    const record = saved as Record<string, unknown>;
    for (const { key, min, max } of tunables) {
      const value = record[key];
      if (typeof value === "number" && Number.isFinite(value)) profile[key] = clamp(value, min, max);
    }
  }
  return profile;
}

const emptyPose = (): VehiclePose => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, shake: 0, time: 0 });

export class FlightSession implements Pilot {
  readonly controls: Controls;

  private readonly sim: Sim;
  private readonly start: FlightStart;
  private readonly env: FlightEnvironment;
  private readonly state: FlightState;
  private readonly chase: ChaseCamera;
  private readonly look = new LookAround();
  private readonly lookInput: LookInput = { held: false, yaw: 0, pitch: 0 };
  /** Where the vehicle has flown lately, which the dragon's body follows. Kept for every vehicle, so a switch to the dragon finds it ready. */
  private readonly path = new FlightPath(PATH_LENGTH);
  private readonly profiles: Record<string, VehicleProfile> = {};
  private readonly input: ControlInput = { pitch: 0, turn: 0, throttle: 0, strafe: 0 };
  /** Where the vehicle was one step ago, and where it is drawn this frame. */
  private readonly previous = emptyPose();
  private readonly pose = emptyPose();
  private readonly tip = new Vector3();
  private readonly motion: MeshMotion;
  private trails: Trail[] = [];
  private currentOptions: FlightOptions;
  private currentProfile: VehicleProfile;
  private mesh: VehicleMesh;
  /** The sun and the sky's reflection on the vehicle, read from the world's lights. */
  private lighting: VehicleLighting | null = null;
  /** The sphere that holds the vehicle this frame. */
  private readonly reach = new Sphere();
  private listener: FlightListener = {};
  /** The vehicle was moved by something other than flying, so nothing should be smoothed across the move. */
  private jumped = true;
  /** How the drawn vehicle rides the air this frame (sim/flight/air.ts). */
  private readonly sway: Sway = { lift: 0, pitch: 0, roll: 0, yaw: 0 };
  /** The system asks for less motion: no shake and no swaying in the air. */
  private readonly calm: boolean;

  constructor(sim: Sim, host: HTMLElement) {
    this.sim = sim;
    const world = sim.world;
    const [x, y, z] = world.spawn.position;
    this.start = { x, y, z, yaw: world.spawn.heading };
    this.env = { collision: world.collision, bounds: world.bounds, start: this.start };

    // A start beyond the turn-back line would have the vehicle steered against the pilot from the first second.
    const fromCentre = Math.hypot(x - world.bounds.center[0], z - world.bounds.center[1]);
    const turnBack = world.bounds.radius * EDGE_START;
    if (fromCentre > turnBack) {
      console.warn(
        `The world "${world.id}" starts the vehicle ${Math.round(fromCentre)} m from its centre, but the flight turns ` +
          `it back from ${Math.round(turnBack)} m. Move the spawn point in or give the world a larger radius.`,
      );
    }

    this.currentOptions = loadOptions();
    for (const [id, defaults] of Object.entries(vehicles)) this.profiles[id] = loadProfile(defaults);
    this.currentProfile = this.profiles[this.currentOptions.vehicle];

    this.controls = new Controls(host, this.currentOptions, (action) => this.listener.onAction?.(action));
    this.state = createFlightState(this.start, this.currentProfile);
    this.applySpawnSpeed();
    this.path.reset(x, y, z, world.spawn.heading);
    this.motion = { dt: 0, time: 0, pace: 0, speed: 0, boost: 0, path: this.path };
    this.mesh = this.showVehicle(this.currentProfile.id);
    this.calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.chase = new ChaseCamera(sim.camera, world.collision, this.calm);
    this.refresh();

    if (sim.ctx.debug && window.__sim) window.__sim.flight = this.debugHandle();
  }

  /** Tells the page about one-off keys and about what happens to the flight. */
  listen(listener: FlightListener): void {
    this.listener = listener;
  }

  // ----- The frame loop (Pilot) -------------------------------------------

  step(dt: number): void {
    this.copyState(this.previous);
    const s = this.state;
    const events = stepFlight(s, this.controls.read(this.input), this.currentProfile, this.env, dt);
    if (events.respawned) {
      this.jumped = true;
      this.path.reset(s.x, s.y, s.z, s.yaw);
      this.listener.onEvent?.("respawn");
    } else {
      this.path.record(s.x, s.y, s.z, s.yaw, s.pitch, s.roll);
      // Slow or hovering, the vehicle drags its path round behind it, so the dragon's body swings after a turn on the spot.
      const share = pullShare(s.speed, this.currentProfile.cruiseSpeed);
      if (share > 0) this.path.pullBehind(s.x, s.y, s.z, s.yaw, s.pitch, s.roll, share, dt);
    }
    if (events.crashed) this.listener.onEvent?.("crash");
    if (events.grazed) this.listener.onEvent?.("graze");
  }

  frame(blend: number, frameSeconds: number): void {
    const s = this.state;
    const from = this.previous;
    const pose = this.pose;
    if (this.jumped) {
      this.copyState(from);
      this.chase.snap();
      this.look.reset();
      for (const trail of this.trails) trail.clear();
      this.jumped = false;
    }
    // Draw the vehicle between the last two steps, so motion is smooth at any refresh rate.
    pose.x = from.x + (s.x - from.x) * blend;
    pose.y = from.y + (s.y - from.y) * blend;
    pose.z = from.z + (s.z - from.z) * blend;
    pose.yaw = from.yaw + wrapAngle(s.yaw - from.yaw) * blend;
    pose.pitch = from.pitch + (s.pitch - from.pitch) * blend;
    pose.roll = from.roll + (s.roll - from.roll) * blend;
    pose.speed = s.speed;
    pose.shake = s.shake;
    pose.time = s.time;

    const p = this.currentProfile;
    const pace = s.speed / Math.max(1, p.cruiseSpeed);
    // The vehicle is drawn riding a little unsteady air; the camera keeps to the smooth path.
    const sway = this.calm ? this.sway : airSway(p.id, s.time, pace, s.proximity, p.minSpeed <= 0, this.sway);
    const object = this.mesh.object;
    object.position.set(pose.x, pose.y + sway.lift, pose.z);
    object.rotation.set(pose.pitch + sway.pitch, pose.yaw + sway.yaw, -pose.roll - sway.roll);
    object.updateMatrixWorld();
    const motion = this.motion;
    motion.dt = frameSeconds;
    motion.time = s.time;
    motion.speed = s.speed;
    motion.pace = pace;
    motion.boost = clamp((s.speed - p.cruiseSpeed) / Math.max(1, p.boostSpeed - p.cruiseSpeed), -1, 1.5);
    this.mesh.update(motion);
    this.mesh.bounds(this.reach);
    this.lighting?.update(this.reach, frameSeconds);

    // The view: behind the vehicle, turned by however far the mouse has looked around.
    this.look.apply(this.controls.takeLook(this.lookInput));
    this.look.update(frameSeconds);
    this.chase.update(pose, p, frameSeconds, this.look);

    // The streaks start where the tips are now, and turn to face the camera.
    const strength = s.crash > 0 ? 0 : this.streakStrength(pose);
    const points = this.mesh.streaks.points;
    for (let i = 0; i < this.trails.length; i++) {
      this.tip.set(points[i][0], points[i][1], points[i][2]).applyMatrix4(object.matrixWorld);
      this.trails[i].update(this.tip, strength, s.time, this.sim.camera.position);
    }
  }

  /** While paused the vehicle hangs still, but the view can still be looked around. */
  whilePaused(frameSeconds: number): boolean {
    const input = this.controls.takeLook(this.lookInput);
    const moved = input.yaw !== 0 || input.pitch !== 0;
    this.look.apply(input);
    const swung = this.look.update(frameSeconds);
    if (!moved && !swung) return false;
    this.chase.update(this.pose, this.currentProfile, frameSeconds, this.look);
    return true;
  }

  describe(): string[] {
    const s = this.state;
    const input = this.input;
    return [
      `${(Math.hypot(s.vx, s.vy, s.vz) * 3.6).toFixed(0)} km/h   ${this.altitude().toFixed(0)} m up   heading ${this.heading().toFixed(0)}°`,
      `pitch ${(s.pitch * DEG).toFixed(0)}°   bank ${(s.roll * DEG).toFixed(0)}°   rock ${s.proximity.toFixed(2)}   edge ${s.edge.toFixed(2)}`,
      `turn ${input.turn.toFixed(2)}   pitch ${input.pitch.toFixed(2)}   throttle ${input.throttle.toFixed(0)}   ${this.currentProfile.name}`,
    ];
  }

  debugInfo(): Record<string, unknown> {
    return { vehicle: this.currentProfile.id, ...this.numbers() };
  }

  dispose(): void {
    if (window.__sim?.flight) delete window.__sim.flight;
    this.controls.dispose();
    this.hideVehicle();
    this.lighting?.dispose();
    this.lighting = null;
    this.listener = {};
  }

  // ----- What the page can ask and change -------------------------------------

  get options(): Readonly<FlightOptions> {
    return this.currentOptions;
  }

  /** The vehicle being flown, with any tuning applied. */
  get profile(): Readonly<VehicleProfile> {
    return this.currentProfile;
  }

  setOptions(change: Partial<ControlOptions>): void {
    this.currentOptions = { ...this.currentOptions, ...change };
    this.controls.setOptions(this.currentOptions);
    save(OPTIONS_KEY, this.currentOptions);
  }

  setVehicle(id: string): void {
    if (!(id in this.profiles) || id === this.currentProfile.id) return;
    this.currentOptions = { ...this.currentOptions, vehicle: id };
    save(OPTIONS_KEY, this.currentOptions);
    this.currentProfile = this.profiles[id];
    this.hideVehicle();
    this.mesh = this.showVehicle(id);
    // Carry on from the same place and heading, at a speed the new vehicle can fly.
    const s = this.state;
    s.speed = clamp(s.speed, this.currentProfile.minSpeed, this.currentProfile.maxSpeed);
    this.refresh();
    this.listener.onEvent?.("vehicle");
  }

  /** Back to the world's starting point. */
  reset(): void {
    resetFlight(this.state, this.start, this.currentProfile);
    this.applySpawnSpeed();
    this.path.reset(this.start.x, this.start.y, this.start.z, this.start.yaw);
    this.jumped = true;
    this.refresh();
    this.listener.onEvent?.("reset");
  }

  setTuning(key: TunableKey, value: number): void {
    const tunable = tunables.find((candidate) => candidate.key === key);
    if (!tunable || !Number.isFinite(value)) return;
    this.currentProfile[key] = clamp(value, tunable.min, tunable.max);
    save(tuningKey(this.currentProfile.id), this.tuningChanges());
    // So that a change to the camera shows at once, even while paused.
    this.refresh();
  }

  resetTuning(): void {
    const defaults = vehicles[this.currentProfile.id];
    for (const { key } of tunables) this.currentProfile[key] = defaults[key];
    save(tuningKey(this.currentProfile.id), {});
    this.refresh();
  }

  /** The values that differ from the vehicle as shipped. */
  tuningChanges(): Partial<Record<TunableKey, number>> {
    const defaults = vehicles[this.currentProfile.id];
    const changes: Partial<Record<TunableKey, number>> = {};
    for (const { key } of tunables) {
      if (this.currentProfile[key] !== defaults[key]) changes[key] = this.currentProfile[key];
    }
    return changes;
  }

  readout(out: FlightReadout): FlightReadout {
    const s = this.state;
    out.speed = Math.hypot(s.vx, s.vy, s.vz);
    out.altitude = this.altitude();
    out.heading = this.heading();
    out.throttle = this.input.throttle;
    out.fade = s.crash > 0 ? 1 - s.crash / CRASH_FADE : clamp((s.grace - 1) / 0.5, 0, 1);
    out.edge = s.edge;
    return out;
  }

  touchStick(): TouchStick {
    return this.controls.touchStick();
  }

  // ----- Inside -----------------------------------------------------------------

  /**
   * Puts the vehicle and the camera where the flight now says they are and has
   * the view drawn again. For changes made outside the frame loop, which while
   * paused would otherwise not show.
   */
  private refresh(): void {
    this.frame(1, 0);
    this.sim.requestFrame();
  }

  private showVehicle(id: string): VehicleMesh {
    const mesh = createVehicleMesh(id);
    // Yaw, then pitch, then roll: the order in which an aircraft's attitude is read.
    mesh.object.rotation.order = "YXZ";
    this.sim.scene.add(mesh.object);
    if (mesh.loose) this.sim.scene.add(mesh.loose);
    // The world has put its lights in the scene by now; the vehicle takes its sun and sky from them.
    this.lighting ??= createVehicleLighting(this.sim.scene, {
      renderer: this.sim.renderer,
      quality: this.sim.quality,
      collision: this.env.collision,
      ceiling: this.env.bounds.ceiling + 100,
    });
    this.lighting.applyTo(mesh.object);
    if (mesh.loose) this.lighting.applyTo(mesh.loose);
    const { tint, length, widthNear, widthFar, look } = mesh.streaks;
    this.trails = mesh.streaks.points.map(() => new Trail(tint, length, widthNear, widthFar, look));
    for (const trail of this.trails) this.sim.scene.add(trail.mesh);
    return mesh;
  }

  private hideVehicle(): void {
    for (const trail of this.trails) trail.dispose();
    this.trails = [];
    this.mesh.dispose();
  }

  /** How visible the streaks are right now, 0 to 1. */
  private streakStrength(pose: VehiclePose): number {
    const p = this.currentProfile;
    const boost = smooth(0.2, 0.9, (pose.speed - p.cruiseSpeed) / Math.max(1, p.boostSpeed - p.cruiseSpeed));
    if (p.minSpeed === 0) {
      // A vehicle that can hover is a magic one: it always leaves a little shimmer, more as it speeds up.
      return Math.min(1, 0.16 + 0.3 * smooth(0.1, 1, pose.speed / Math.max(1, p.cruiseSpeed)) + 0.25 * boost);
    }
    // A plane's wing tips streak in hard turns and at speed.
    const bank = smooth(0.35, 0.9, Math.abs(pose.roll) / Math.max(0.01, p.maxBank / DEG));
    return 0.42 * Math.max(bank, boost);
  }

  private applySpawnSpeed(): void {
    const speed = this.sim.world.spawn.speed;
    if (speed === undefined) return;
    const s = this.state;
    s.speed = clamp(speed, this.currentProfile.minSpeed, this.currentProfile.maxSpeed);
    s.vx = -Math.sin(s.yaw) * s.speed;
    s.vz = -Math.cos(s.yaw) * s.speed;
  }

  private copyState(to: VehiclePose): void {
    const s = this.state;
    to.x = s.x;
    to.y = s.y;
    to.z = s.z;
    to.yaw = s.yaw;
    to.pitch = s.pitch;
    to.roll = s.roll;
  }

  private altitude(): number {
    const s = this.state;
    return s.y - (this.env.collision?.groundHeight?.(s.x, s.z) ?? 0);
  }

  private heading(): number {
    return (((-this.state.yaw * DEG) % 360) + 360) % 360;
  }

  private numbers(): Record<string, number> {
    const s = this.state;
    return {
      x: s.x,
      y: s.y,
      z: s.z,
      yaw: s.yaw * DEG,
      pitch: s.pitch * DEG,
      roll: s.roll * DEG,
      speed: s.speed,
      altitude: this.altitude(),
      heading: this.heading(),
      proximity: s.proximity,
      edge: s.edge,
      crash: s.crash,
      shake: s.shake,
      time: s.time,
      lookYaw: this.look.yaw * DEG,
      lookPitch: this.look.pitch * DEG,
    };
  }

  private debugHandle(): FlightDebugHandle {
    return {
      state: () => this.numbers(),
      setInput: (input) => this.controls.setScripted(input),
      place: (x, y, z, yaw) => {
        resetFlight(this.state, { x, y, z, yaw }, this.currentProfile);
        this.path.reset(x, y, z, yaw);
        this.jumped = true;
        this.refresh();
      },
      reset: () => this.reset(),
      setVehicle: (id) => this.setVehicle(id),
      setTuning: (key, value) => this.setTuning(key as TunableKey, value),
      setLook: (angles) => {
        this.look.pin(angles === null ? null : { yaw: angles.yaw / DEG, pitch: angles.pitch / DEG });
        this.chase.update(this.pose, this.currentProfile, 0, this.look);
        this.sim.requestFrame();
      },
    };
  }
}
