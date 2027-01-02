/**
 * One flight: the controls, the flight model, the vehicle on screen and the
 * camera behind it, stepped and drawn by the simulator's frame loop. The page
 * around the canvas talks to this class and to nothing below it.
 */
import { Box3, Sphere, Vector3, type Material, type Mesh, type Object3D } from "three/webgpu";
import { ChaseCamera, type VehiclePose } from "../camera/chase";
import { LookAround } from "../camera/look";
import { keep, kept } from "../core/kept";
import { STEP } from "../core/loop";
import type { Pilot, Sim } from "../core/sim";
import type { Course, CourseHazard, SolidBox, SpawnPoint, Vec3Tuple } from "../core/types";
import { Controls, LOOK_SPEEDS, type ControlAction, type ControlOptions, type LookInput, type TouchStick } from "../input/controls";
import { PATH_LENGTH } from "./dragon/body";
import {
  CRASH_FADE,
  EDGE_WARN,
  RESPAWN_GRACE,
  crash,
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
import { courseProfile, tunables, vehicles, type TunableKey, type VehicleProfile } from "./profile";
import { Trail } from "./trails";
import { createVehicleMesh, type MeshMotion, type VehicleMesh } from "./vehicle-mesh";
import { createVehicleLighting, type GroundShadow, type VehicleLighting } from "./lighting";
import { airSway, type Sway } from "./air";
import { Settle } from "./settle";
import { emptyMoment, planTakeoff, takeoffAt, type TakeoffRun } from "./takeoff";
import { createContactShadow } from "./contact";
import { EnvelopeRun, type RunResult, type RunStore } from "./envelopeRun";
import { EnvelopeRunView } from "./envelopeRunView";
import { clearWay } from "./battle";
import { CourseRun, NO_MEDALS, Skirmish, bestKey, courseStore, loadBest, medalFor, medalTimes, placeAt, type CourseFinish, type Medal, type Report } from "./course";
import { CourseView } from "./courseView";
import { CloseCall, loadScore, scoreKey, type CloseCallRun, type Feature, type ScoreResult } from "./closeCall";
import { RelicHunt, relicsKey, type RelicSet } from "./relics";
import { RelicView, TRAIL } from "./relicView";
import { GhostRecorder, type Ghost } from "./ghost";
import { GhostView } from "./ghostView";
import { markOnView, type ViewMark } from "./viewMark";
import { PLANE_FOOTPRINT } from "./plane";
import { renderSound, Sound, SOUND_NAMES, type SoundName, type SoundScene } from "../audio/sound";

export interface FlightOptions extends ControlOptions {
  /** Which vehicle is flown: a key of `vehicles`. */
  vehicle: string;
  /** Whether there is sound (sim/audio/sound.ts). */
  sound: boolean;
}

/** What the page's menus can change: everything in FlightOptions but the vehicle, which `setVehicle` changes. */
export type FlightSettings = Omit<FlightOptions, "vehicle">;

/**
 * Besides what happens to the vehicle: a red envelope of the run in the air was caught ("envelope"), or the run ended
 * ("runOver"); a course was begun, begun again or left ("course"), or its last gate was taken ("finish", within the step
 * that took it, while `courseReadout` still says how it went); a relic was found ("relic"); a score run was begun, begun
 * again or left ("score"), or its time was up ("scored", while `scoreReadout` still says how it went).
 */
export type FlightEvent = "graze" | "crash" | "respawn" | "reset" | "vehicle" | "envelope" | "runOver" | "course" | "closed" | "finish" | "relic" | "score" | "scored";

export interface FlightListener {
  /** A one-off key was pressed: pause, reset, next vehicle, tuning panel. */
  onAction?(action: ControlAction): void;
  onEvent?(event: FlightEvent): void;
  /** Whether a course may be begun, or begun again, now: a day's challenge only on its day. One that may not is left ("closed"). */
  mayBegin?(course: Course): boolean;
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
  /** 0 to 1: how near the edge of the world the vehicle is while it heads outward (the notice shows above 0.2). */
  edge: number;
}

/** The run a course is raced against, and whose it is: a pilot's name, or null for the visitor's own. */
export interface Rival {
  readonly ghost: Ghost;
  readonly name: string | null;
}

/** What the page shows about the course being flown (course.ts). */
export interface CourseReadout extends ViewMark {
  /** How many times a course has been begun, or begun again, in this visit: a new number for every try. */
  attempt: number;
  state: CourseRun["state"];
  /** How many gates have been taken, and seconds since the last was. */
  taken: number;
  since: number;
  /** Seconds on the clock. */
  time: number;
  /** The time at the last gate taken (ms), and how far behind the best run's that was, or null with nothing to compare. */
  splitMs: number;
  gapMs: number | null;
  /** Whose ghost is raced, or null for none, and how far behind it the last gate was taken (ms; null before the first). */
  rival: Rival | null;
  rivalGapMs: number | null;
  /** How many times the next gate has been passed outside its ring on this run. */
  misses: number;
  /** How many boosts have been taken, how many times a crash put the vehicle back at a gate, and what it hit the last time. */
  boosts: number;
  setbacks: number;
  struck: CourseHazard["kind"] | "rock" | "sea";
  /** How many times a searchlight has caught it, each of which put BATTLE.light.cost on the clock. */
  lit: number;
  /** How the run went, once finished. */
  finish: CourseFinish | null;
  /** How far the next gate is (m), or -1 with none left. */
  distance: number;
}

/** What the page shows about the score run being flown (closeCall.ts). */
export interface ScoreReadout {
  /** How many times one has been begun, or begun again, in this visit. */
  attempt: number;
  score: number;
  multiplier: number;
  /** How far the multiplier is on its way to the next, 0 to 1. */
  growth: number;
  /** Whether rock is near enough to count right now, and whether it is but was flown over before in this run. */
  near: boolean;
  flown: boolean;
  /** Seconds left. */
  left: number;
  /** How many bonuses it has had, the last of them, how often a multiplier was lost, and how often to a searchlight. */
  features: number;
  through: Feature | null;
  losses: number;
  lit: number;
  result: ScoreResult | null;
}

/** What the page shows about a fighter that has taken aim at the vehicle (battle.ts): a number that is new for each, which side it comes from, and whether it fires yet. */
export interface AttackReadout {
  key: number;
  from: "ahead" | "left" | "right" | "behind";
  firing: boolean;
}

/** What the page shows about the relics hidden here (relics.ts): never where one is that is not found. */
export interface RelicReadout {
  set: RelicSet;
  found: number;
  total: number;
  /** The one found last on this visit, as its place in the set, or -1. */
  last: number;
}

/** What the page shows about the red envelope run in the air (envelopeRun.ts). */
export interface RunReadout extends ViewMark {
  state: "waiting" | "running" | "over";
  found: number;
  total: number;
  /** Seconds left on the clock while a run is on. */
  left: number;
  /** The most caught in one run on record, 0 for none yet, and how long that run took (s). */
  best: number;
  bestTime: number;
  /** How the last run went, until the next begins, and a number that is new for each run. */
  result: RunResult | null;
  runs: number;
  /**
   * Where the nearest envelope still hanging is: how far (m, -1 if none hangs), how far round to the right of
   * the way the vehicle points (radians, negative to the left), and how far above the vehicle (m).
   */
  distance: number;
  bearing: number;
  rise: number;
}

/** Scripted flying, for checks and for the browser console: window.__sim.flight. */
export interface FlightDebugHandle {
  /** Position, attitude, speed, how close rock and the edge are, and where the view is turned. Angles in degrees. */
  state(): Record<string, number>;
  /** Flies with these controls instead of the keys and the finger. Null hands control back. */
  setInput(input: Partial<ControlInput> | null): void;
  /** Puts the vehicle somewhere, level, at cruise speed. Yaw in radians: 0 north, positive left. */
  place(x: number, y: number, z: number, yaw: number): void;
  reset(): void;
  /** The red envelope run in the air as the page is shown it, with where each envelope hangs; null in a world without it, and on a course. */
  envelopeRun(): (RunReadout & { spots: readonly Vec3Tuple[] }) | null;
  /** The world's courses. */
  courses(): readonly Course[];
  /** Begins a course as the page's menu does; null leaves the one being flown. Returns false for a course there is none of. */
  startCourse(id: string | null): boolean;
  /** The course being flown as the page is shown it, with the times at the gates so far; null in free flight. */
  course(): (CourseReadout & { id: string; splitsMs: readonly number[] }) | null;
  /** Begins a score run as the page's menu does; false leaves it. And the one being flown as the page is shown it, or null. */
  startScore(on?: boolean): boolean;
  score(): ScoreReadout | null;
  /** How many relics are found, and where each is: for scripts, as the page is never told. */
  relics(): (RelicReadout & { spots: RelicSet["spots"] }) | null;
  /** The last course finished, as recorded, or null; and races one, as the page does with the one the visitor chose. */
  recording(): Ghost | null;
  race(rival: Rival | null): void;
  /** The vehicle being flown, which a course may have lent. */
  vehicle(): string;
  setVehicle(id: string): void;
  setTuning(key: string, value: number): void;
  /**
   * Holds the view turned away from straight behind, as the mouse does: yaw
   * in degrees, positive to the left; pitch in degrees, positive looking down
   * from above. Null lets go, and the view swings back.
   */
  setLook(angles: { yaw: number; pitch: number } | null): void;
}

/** The sound, for checks and for the browser console: window.__sim.sound. */
export interface SoundDebugHandle {
  /** Whether it is unlocked and running, muted or paused, what the steady sounds are asked to do, and how many times each one-off sound has been heard. */
  state(): ReturnType<Sound["state"]>;
  /** How loud what is coming out is over the last 43 ms, or null before it is unlocked. */
  meter(): { rms: number; peak: number } | null;
  /** The one-off sounds' names. */
  names(): readonly SoundName[];
  /**
   * One sound with `value` (see SoundName), or `seconds` of the steady sounds in a scene, made away from the
   * speakers: the samples at 48 kHz as little-endian 32-bit floats, in base64, for a script to look at.
   */
  render(what: SoundName | SoundScene, seconds: number, value?: number): Promise<string>;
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
    return JSON.parse(kept(key) ?? "null");
  } catch {
    // What is in the storage can be anything.
    return null;
  }
}

function save(key: string, value: unknown): void {
  keep(key, JSON.stringify(value));
}

/** A place in the browser's storage for a best run. */
function storeAt(key: string): RunStore {
  return {
    load: () => {
      const best = load(key);
      return best === null ? null : JSON.stringify(best);
    },
    save: (text) => save(key, JSON.parse(text)),
  };
}

function loadOptions(): FlightOptions {
  const options: FlightOptions = { vehicle: "plane", invertPitch: false, lookSpeed: 1, shiftLockSwitch: false, clickToMove: false, sound: true };
  const saved = load(OPTIONS_KEY);
  if (saved !== null && typeof saved === "object") {
    const record = saved as Record<string, unknown>;
    if (typeof record.vehicle === "string" && record.vehicle in vehicles) options.vehicle = record.vehicle;
    if (typeof record.invertPitch === "boolean") options.invertPitch = record.invertPitch;
    if (typeof record.sound === "boolean") options.sound = record.sound;
    if (typeof record.shiftLockSwitch === "boolean") options.shiftLockSwitch = record.shiftLockSwitch;
    if (typeof record.clickToMove === "boolean") options.clickToMove = record.clickToMove;
    if (typeof record.lookSpeed === "number" && Number.isFinite(record.lookSpeed)) {
      options.lookSpeed = clamp(record.lookSpeed, LOOK_SPEEDS.least, LOOK_SPEEDS.most);
    }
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

/** A vehicle once built: its parts and its streaks, kept for the next time it is flown. */
interface BuiltVehicle {
  readonly mesh: VehicleMesh;
  readonly trails: Trail[];
}

/** The vehicles being drawn out of sight once to get them ready (see `prepare`), and what was changed on them to do it. */
interface Preparing {
  readonly parts: { part: Object3D; position: Vector3; culled: Map<Mesh, boolean> }[];
  /** Their streaks, which draw nothing until flown but still have shaders to compile. */
  readonly trails: Trail[];
  /** The renderer has drawn them. */
  drawn: boolean;
}

/** How small the vehicles not being flown are drawn while their shaders are prepared (see `prepare`): out of sight. */
const SHRUNK = 1e-5;

/**
 * While the plane waits on the ground (see `park`): the sphere its light's shadow camera holds, which takes in its
 * shadow on the ground around it (m), and the size of the sheet that shows that shadow.
 */
const PARKED_REACH = 9.5;
const PARKED_SHADOW_SIZE = 26;
/** The plane stands for this long after boarding before its run begins (s), while the view comes back. */
const RUN_WAIT = 0.4;
/**
 * On its run the plane's shadow has gone by the time the plane is this far (m) short of where the level ground ends,
 * having faded over this much (m) before that, so that none of it is drawn out past the edge, on the air.
 */
const SHADOW_GONE = 6;
const SHADOW_FADE = 7;
/** How far ahead of the plane's origin its main wheels stand (m, along its own -Z): what it turns about as its nose comes up on the ground. */
const MAIN_WHEELS_AHEAD = -Math.max(...PLANE_FOOTPRINT.wheels.map((wheel) => wheel.z));
/** Sliding along rock scrapes, and shakes a controller, at most this often (s): a graze can come in step after step. */
const BUMP_EVERY = 0.2;

/**
 * How much of the waiting plane's engine reaches the camera (SoundScene.engine): all of it within ENGINE_NEAR metres
 * of the plane, and beyond that less and less: half at twice that, a tenth at ten times. Once it leaves the gate the
 * camera follows it, and all of it is heard.
 */
const ENGINE_NEAR = 8;
/** How hard the plane's engine works in the air (SoundScene.power): cruising, and how far the throttle moves that either way. */
const POWER_CRUISE = 0.6;
const POWER_THROTTLE = 0.35;

/**
 * The box around a vehicle's solid parts in its own frame, standing level at its origin (m): +X to its right, +Y up,
 * -Z the way it faces. Its underside is where the wheels touch the ground.
 */
function standingBox(object: Object3D): Box3 {
  const position = object.position.clone();
  const quaternion = object.quaternion.clone();
  const scale = object.scale.clone();
  object.position.set(0, 0, 0);
  object.quaternion.identity();
  object.scale.setScalar(1);
  object.updateMatrixWorld(true);
  const box = new Box3();
  object.traverse((child) => {
    const solid = child as Mesh;
    if (!solid.isMesh) return;
    const materials = Array.isArray(solid.material) ? solid.material : [solid.material];
    // A propeller's blur and other see-through parts do not stand on anything.
    if (materials.some((material) => material.transparent)) return;
    solid.geometry.computeBoundingBox();
    const part = solid.geometry.boundingBox;
    if (part) box.union(part.clone().applyMatrix4(solid.matrixWorld));
  });
  object.position.copy(position);
  object.quaternion.copy(quaternion);
  object.scale.copy(scale);
  object.updateMatrixWorld(true);
  if (box.isEmpty()) box.set(new Vector3(0, 0, 0), new Vector3(0, 0, 0));
  return box;
}

/** The box around each solid part of a vehicle (see standingBox), in its own frame: a closer outline of it than one box round the whole. */
function partBoxes(object: Object3D): Box3[] {
  const position = object.position.clone();
  const quaternion = object.quaternion.clone();
  const scale = object.scale.clone();
  object.position.set(0, 0, 0);
  object.quaternion.identity();
  object.scale.setScalar(1);
  object.updateMatrixWorld(true);
  const boxes: Box3[] = [];
  object.traverse((child) => {
    const solid = child as Mesh;
    if (!solid.isMesh) return;
    const materials = Array.isArray(solid.material) ? solid.material : [solid.material];
    if (materials.some((material) => material.transparent)) return;
    solid.geometry.computeBoundingBox();
    const part = solid.geometry.boundingBox;
    if (part && !part.isEmpty()) boxes.push(part.clone().applyMatrix4(solid.matrixWorld));
  });
  object.position.copy(position);
  object.quaternion.copy(quaternion);
  object.scale.copy(scale);
  object.updateMatrixWorld(true);
  return boxes;
}

/** The plane waiting on the ground, for whatever must keep clear of it: where it stands and the box around it. */
export interface ParkedPlane {
  /** The plane's origin (m) and its heading (radians: 0 north, positive left). */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** The box around its solid parts in its own frame: +X to its right, +Y up, -Z the way it faces. */
  min: Vec3Tuple;
  max: Vec3Tuple;
}

export class FlightSession implements Pilot {
  readonly controls: Controls;
  /** How long until the ice is next heard far off (s), in a world with any, and how many times it has been. */
  private creakIn = 4;
  private creaked = 0;
  /** The visit's sounds, the walk's included (sim/audio/sound.ts). Silent until the page unlocks it from a click or a key press. */
  readonly sound: Sound;

  private readonly sim: Sim;
  private readonly start: FlightStart;
  private readonly env: FlightEnvironment;
  /** The same on a score run, where a crash with no safe way back puts the vehicle at the world's start, wherever the pilot took off. */
  private readonly scoreEnv: FlightEnvironment;
  private readonly state: FlightState;
  private readonly chase: ChaseCamera;
  private readonly look = new LookAround();
  private readonly lookInput: LookInput = { held: false, yaw: 0, pitch: 0, fingerPitch: 0 };
  /** Where the vehicle has flown lately, which the dragon's body follows. Kept for every vehicle, so a switch to the dragon finds it ready. */
  private readonly path = new FlightPath(PATH_LENGTH);
  private readonly profiles: Record<string, VehicleProfile> = {};
  private readonly input: ControlInput = { pitch: 0, turn: 0, throttle: 0, strafe: 0 };
  /** Where the vehicle was one step ago, and where it is drawn this frame. */
  private readonly previous = emptyPose();
  private readonly pose = emptyPose();
  /** What is left of a sudden turn from a bounce off rock, which the drawn vehicle and view make smoothly. */
  private readonly settle = new Settle();
  private readonly tip = new Vector3();
  private readonly motion: MeshMotion;
  private trails: Trail[] = [];
  /** Every vehicle built so far, so that switching back to one costs nothing. */
  private readonly built = new Map<string, BuiltVehicle>();
  private preparing: Preparing | null = null;
  private prepared = false;
  private currentOptions: FlightOptions;
  private currentProfile: VehicleProfile;
  private mesh: VehicleMesh;
  /** The sun and the sky's reflection on the vehicle, read from the world's lights. */
  private lighting: VehicleLighting | null = null;
  /** The sphere that holds the vehicle this frame. */
  private readonly reach = new Sphere();
  private listener: FlightListener = {};
  /** The red envelope run in the air, where the world hangs envelopes for one: its rules, how it is drawn, and the clock it is drawn by. */
  private readonly envelopes: EnvelopeRun | null = null;
  private readonly envelopesView: EnvelopeRunView | null = null;
  private envelopesClock = 0;
  private readonly runOut: RunReadout = { state: "waiting", found: 0, total: 0, left: 0, best: 0, bestTime: 0, result: null, runs: 0, distance: -1, bearing: 0, rise: 0, markX: 0, markY: 0, markEdge: false, markTurn: 0 };
  private readonly markSpot = new Vector3();
  private readonly gateSpot = new Vector3();
  /** The course being flown, or null in free flight, and how the world's courses are drawn. */
  private courseRun: CourseRun | null = null;
  private readonly courseView: CourseView | null = null;
  private courseClock = 0;
  /** What is fired here at whoever flies with no course, or null in a world at peace; and what the page is told of a fighter. */
  private readonly skirmish: Skirmish | null = null;
  private readonly attackOut: AttackReadout = { key: 0, from: "ahead", firing: false };
  private attackAt = -1;
  /** The run being flown as it is written down, the last one finished, and the one raced against with how it is drawn (built when first wanted). */
  private readonly recorder = new GhostRecorder();
  private recorded: Ghost | null = null;
  private rival: Rival | null = null;
  private ghostView: GhostView | null = null;
  /** The score run being flown, or null, and what the page is told of it. A course and a score run are never flown at once. */
  private scoreRun: CloseCall | null = null;
  private readonly scoreOut: ScoreReadout = { attempt: 0, score: 0, multiplier: 1, growth: 0, near: false, flown: false, left: 0, features: 0, through: null, losses: 0, lit: 0, result: null };
  /** The relics hidden here, how they are drawn and by what clock, and what the page is told of them. */
  private readonly relics: RelicHunt | null = null;
  private readonly relicView: RelicView | null = null;
  private relicsClock = 0;
  private readonly relicOut: RelicReadout | null = null;
  /** Seconds until a relic near by is heard again. */
  private hearIn = 0;
  /** The speed a boost added over the last step (m/s), and what the vehicle last crashed into. */
  private surge = 0;
  private struck: CourseReadout["struck"] = "rock";
  /** The best runs of this visit, by vehicle and then by course. */
  private readonly visitBests = new Map<string, Map<string, string>>();
  private readonly courseOut: CourseReadout = { attempt: 0, state: "ready", taken: 0, since: 0, time: 0, splitMs: 0, gapMs: null, rival: null, rivalGapMs: null, misses: 0, boosts: 0, setbacks: 0, struck: "rock", lit: 0, finish: null, distance: -1, markX: 0, markY: 0, markEdge: false, markTurn: 0 };
  /** The vehicle was moved by something other than flying, so nothing should be smoothed across the move. */
  private jumped = true;
  /** How the drawn vehicle rides the air this frame (sim/flight/air.ts). */
  private readonly sway: Sway = { lift: 0, pitch: 0, roll: 0, yaw: 0 };
  /** The system asks for less motion: no shake and no swaying in the air. */
  private readonly calm: boolean;
  /** The speed a flight starts at (m/s), from the world's spawn point or the gate's takeoff; the vehicle's cruise speed if not given. */
  private spawnSpeed: number | undefined;
  /** Takes whoever is still on foot straight into the air; the walk sets it (WalkSession.skipToAir). Aloft already, it does nothing. */
  skipWalk: (() => void) | null = null;
  /**
   * Where the plane waits on the ground for the walker, its origin raised by its wheels above the `ground` there
   * (see `park`); null while flying.
   */
  private parked: { x: number; y: number; z: number; heading: number; ground: number } | null = null;
  /** The waiting plane's shadow on the ground (VehicleLighting.groundShadow). */
  private parkedShadow: GroundShadow | null = null;
  /** The dark patch under the waiting plane, where its wheels touch and its body hangs low (sim/flight/contact.ts). */
  private parkedContact: GroundShadow | null = null;
  /**
   * The plane's run from the gate into the air (sim/flight/takeoff.ts): the run as laid out, the seconds since it
   * began (below zero while the plane still stands), and the height of the ground it runs along. Null while the
   * plane waits and once the flight is the pilot's.
   */
  private run: { plan: TakeoffRun; time: number; ground: number } | null = null;
  /** Where the run has the plane now. */
  private readonly runMoment = emptyMoment();
  /** Why the last departure from the gate had no run along the ground, in a few words; empty if it had one. */
  private noRun = "the plane has not left a gate";
  /** Seconds the plane has waited, for its blinking lights and turning propeller. */
  private parkedTime = 0;
  /** The box around the plane's solid parts in its own frame, worked out once: its underside is where the wheels stand. */
  private planeBox: Box3 | null = null;
  /** The boxes round each of its solid parts, in its own frame, and where they stand while it waits (`parkedParts`). */
  private planeParts: Box3[] | null = null;
  private parkedBoxes: SolidBox[] = [];
  /** Seconds until rock may scrape and shake the controller again (BUMP_EVERY). */
  private bumpWait = 0;
  /** What the engine and the wind should sound like this frame, in the air and while the plane waits. */
  private readonly flyingSound: SoundScene = { engine: 0, power: 0, airspeed: 0, breeze: 0, rumble: 0 };
  private readonly waitingSound: Pick<SoundScene, "engine" | "power"> = { engine: 0, power: 0 };

  constructor(sim: Sim, host: HTMLElement) {
    this.sim = sim;
    const world = sim.world;
    const [x, y, z] = world.spawn.position;
    this.start = { x, y, z, yaw: world.spawn.heading };
    this.env = { collision: world.collision, bounds: world.bounds, start: this.start, calm: this.unopposed };
    this.scoreEnv = { ...this.env, start: { ...this.start } };

    // A start this near the edge would greet the pilot with the notice to turn back.
    const fromCentre = Math.hypot(x - world.bounds.center[0], z - world.bounds.center[1]);
    const warn = world.bounds.radius * EDGE_WARN;
    if (fromCentre > warn) {
      console.warn(
        `The world "${world.id}" starts the vehicle ${Math.round(fromCentre)} m from its centre, but the pilot is told ` +
          `to turn back from ${Math.round(warn)} m. Move the spawn point in or give the world a larger radius.`,
      );
    }

    this.currentOptions = loadOptions();
    this.sound = new Sound(!this.currentOptions.sound, sim.ctx.rng("sound"));
    for (const [id, defaults] of Object.entries(vehicles)) this.profiles[id] = loadProfile(defaults);
    this.currentProfile = this.profiles[this.currentOptions.vehicle];

    this.controls = new Controls(host, this.currentOptions, (action) => this.listener.onAction?.(action));
    this.state = createFlightState(this.start, this.currentProfile);
    this.spawnSpeed = world.spawn.speed;
    this.applySpawnSpeed();
    this.path.reset(x, y, z, world.spawn.heading);
    this.motion = { dt: 0, time: 0, pace: 0, speed: 0, boost: 0, path: this.path };
    if (world.relics) {
      this.relics = new RelicHunt(world.relics, storeAt(relicsKey(world.id)));
      this.relicOut = { set: world.relics, found: 0, total: 0, last: -1 };
    }
    this.mesh = this.showVehicle(this.currentProfile.id);
    this.calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.chase = new ChaseCamera(sim.camera, world.collision, this.calm);
    if (world.airEnvelopes?.length) {
      const key = `sim.envelopeRun.${world.id}`;
      this.envelopes = new EnvelopeRun(world.airEnvelopes, storeAt(key));
      this.envelopesView = new EnvelopeRunView(sim.scene, this.envelopes);
      this.envelopesView.update(0);
    }
    if (this.relics) this.relicView = new RelicView(sim.scene, this.relics);
    if (world.battle) this.skirmish = new Skirmish(world.battle, this.clearBetween);
    if (world.courses?.length) this.courseView = new CourseView(sim.scene, world.courses, world.rings, world.battle);
    this.refresh();

    if (sim.ctx.debug && window.__sim) {
      window.__sim.flight = this.debugHandle();
      window.__sim.sound = this.soundHandle();
    }
  }

  /** Tells the page about one-off keys and about what happens to the flight. */
  listen(listener: FlightListener): void {
    this.listener = listener;
  }

  // ----- The frame loop (Pilot) -------------------------------------------

  step(dt: number): void {
    this.copyState(this.previous);
    if (this.run) {
      this.stepRun(dt);
      return;
    }
    const s = this.state;
    const events = stepFlight(s, this.controls.read(this.input), this.currentProfile, this.scoreRun ? this.scoreEnv : this.env, dt, this.courseRun?.air(s.x, s.y, s.z));
    this.surge = events.surge;
    if (events.crashed) this.struck = s.y - this.currentProfile.radius < (this.sim.world.sea ?? -Infinity) + 1 ? "sea" : "rock";
    if (events.respawned) {
      this.jumped = true;
      this.path.reset(s.x, s.y, s.z, s.yaw);
      this.listener.onEvent?.("respawn");
      // A crash on a course begins it again, or where there are hazards puts the vehicle back at the last gate. After
      // the finish the vehicle is only put back, as in free flight.
      const run = this.courseRun;
      if (run && run.state !== "finished") {
        const gate = run.setBack(dt);
        if (gate) {
          placeAt(gate, run.clock, this.gateSpot);
          this.putVehicle(this.gateSpot, gate.putBack ?? gate.heading);
          this.recorder.step(run, dt, this.previous, s, true);
        } else if (!this.closes(run.course)) this.beginCourse(run);
        // As after any crash: the view fades back in, and a hit straight away is not another crash.
        s.grace = RESPAWN_GRACE;
      }
      this.skirmish?.spare();
      // The clock of a score run goes on, from where the vehicle is now.
      this.stepScore(dt, s, true);
    } else {
      // Slow or hovering, the vehicle takes its path with it as it rises, sinks or slides, and drags it round behind
      // it as it turns, so the dragon's body follows without crumpling or folding.
      const share = pullShare(s.speed, this.currentProfile.cruiseSpeed);
      const from = this.previous;
      this.path.carry(s.x - from.x, s.y - from.y, s.z - from.z, share);
      this.path.record(s.x, s.y, s.z, s.yaw, s.pitch, s.roll);
      if (share > 0) this.path.pullBehind(s.x, s.y, s.z, s.yaw, s.pitch, s.roll, share, dt);
      if (this.courseRun) {
        this.stepCourse(this.courseRun, dt);
        if (this.shotDown(this.courseRun)) events.crashed = true;
      } else {
        if (this.skirmish) {
          const { lit } = this.skirmish;
          this.skirmish.down = s.crash > 0;
          this.skirmish.reach = this.currentProfile.radius;
          this.skirmish.step(dt, from.x, from.y, from.z, s.x, s.y, s.z);
          this.skirmish.reports(s, this.report);
          if (this.skirmish.lit > lit) this.caught();
          if (this.shotDown(this.skirmish)) events.crashed = true;
        }
        if (!this.scoreRun) this.stepEnvelopes(dt);
        this.stepRelics();
        this.stepScore(dt, from, events.grazed || events.crashed);
      }
    }
    if (events.grazed && !events.respawned) {
      // A bounce turns the heading within this step. Drawn from where it pointed before, the vehicle turns smoothly.
      this.settle.kick(wrapAngle(s.yaw - this.previous.yaw), s.pitch - this.previous.pitch);
      this.previous.yaw = s.yaw;
      this.previous.pitch = s.pitch;
    }
    // Rock is heard, and a controller being played with shakes: hard in a crash, a short buzz on a graze.
    this.bumpWait = Math.max(0, this.bumpWait - dt);
    if (events.crashed) {
      this.sound.play("crash", s.speed);
      this.controls.rumble(1, 0.7, 0.45);
      this.listener.onEvent?.("crash");
    }
    if (events.grazed) {
      if (this.bumpWait === 0) {
        this.sound.play("scrape", s.speed);
        this.controls.rumble(0.3, 0.8, 0.15);
      }
      this.bumpWait = BUMP_EVERY;
      this.listener.onEvent?.("graze");
    }
  }

  /** Whether something in the air of a run was hit in the step just made, and if so what a crash there does. */
  private shotDown(run: CourseRun): boolean {
    const s = this.state;
    const from = this.previous;
    const hazard = s.crash === 0 && s.grace <= 0 ? run.hit(from.x, from.y, from.z, s.x, s.y, s.z) : null;
    if (!hazard) return false;
    crash(s);
    this.surge = 0;
    this.struck = hazard.kind;
    return true;
  }

  /** A searchlight has found the vehicle: on a score run the multiplier is lost. */
  private caught(): void {
    this.sound.play("bell", 0.7);
    this.controls.rumble(0.2, 0.4, 0.2);
    if (!this.scoreRun || this.scoreRun.result || !this.scoreRun.lose()) return;
    this.scoreOut.losses++;
    this.scoreOut.lit++;
  }

  private readonly report = (name: Report, loud: number): void => {
    this.sound.play(name, loud);
  };

  /** Whether a fighter would have a clear way from one place to another: no rock and no ship too near it. */
  private readonly clearBetween = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean => clearWay(this.sim.world.collision, ax, ay, az, bx, by, bz);

  /** Whether nothing of the battle hits whoever is put back at a place in free flight or on a score run, and flies straight on. On a course it is the gates that are put back at. */
  private readonly unopposed = (point: FlightStart, speed: number): boolean => !this.skirmish || this.courseRun !== null || this.skirmish.calm(point, speed, this.currentProfile.radius);

  /** Whether there is a battle in this world. */
  get fought(): boolean {
    return this.skirmish !== null;
  }

  /** The fighter that has taken aim at the vehicle, as the page shows it, or null for none. The same object every time. */
  attackReadout(): AttackReadout | null {
    const run = this.courseRun ?? this.skirmish;
    const i = run && !this.run && !this.parked ? run.attacker : -1;
    const aim = run?.aims[i];
    if (!run || !aim || this.state.crash > 0) return null;
    const out = this.attackOut;
    if (aim.at !== this.attackAt) {
      this.attackAt = aim.at;
      out.key++;
    }
    const side = Math.abs(wrapAngle(aim.from));
    out.from = side < 0.6 ? "ahead" : side > 2.5 ? "behind" : wrapAngle(aim.from) > 0 ? "left" : "right";
    const hazard = run.course.hazards![i];
    out.firing = hazard.kind === "fighter" && run.clock >= aim.at + hazard.cycle.warning;
    return out;
  }

  frame(blend: number, frameSeconds: number): void {
    this.prepare();
    // On a course the envelopes are out of sight, and wait as they were.
    if (!this.courseRun && !this.scoreRun) this.envelopesView?.update((this.envelopesClock += frameSeconds));
    if (!this.courseRun) this.relicView?.update((this.relicsClock += frameSeconds), this.sim.camera.position);
    // What moves on a course is drawn where it was at the moment the vehicle is drawn at, between the last two steps.
    this.courseView?.update(this.courseRun, (this.courseClock += frameSeconds), Math.max(0, ((this.courseRun ?? this.skirmish)?.clock ?? 0) - (1 - blend) * STEP), this.skirmish);
    this.drawGhost(blend, frameSeconds);
    const s = this.state;
    const from = this.previous;
    const pose = this.pose;
    if (this.jumped) {
      this.copyState(from);
      this.chase.snap();
      this.look.reset();
      for (const trail of this.trails) trail.clear();
      this.settle.reset();
      this.jumped = false;
    }
    // Draw the vehicle between the last two steps, so motion is smooth at any refresh rate.
    this.settle.update(frameSeconds);
    pose.x = from.x + (s.x - from.x) * blend;
    pose.y = from.y + (s.y - from.y) * blend;
    pose.z = from.z + (s.z - from.z) * blend;
    pose.yaw = from.yaw + wrapAngle(s.yaw - from.yaw) * blend + this.settle.yaw;
    pose.pitch = from.pitch + (s.pitch - from.pitch) * blend + this.settle.pitch;
    pose.roll = from.roll + (s.roll - from.roll) * blend;
    // A boost is seen and heard as speed.
    const speed = s.speed + this.surge;
    pose.speed = speed;
    pose.shake = s.shake;
    pose.time = s.time;

    const p = this.currentProfile;
    const pace = speed / Math.max(1, p.cruiseSpeed);
    // The vehicle is drawn riding a little unsteady air; the camera keeps to the smooth path. On its run at the gate
    // nothing rocks the plane while its wheels are on the ground: the air comes in as it leaves the ground.
    const run = this.run;
    const aloft = run ? this.runMoment.airborne : 1;
    const sway = this.calm ? this.sway : airSway(p.id, s.time, pace, s.proximity, p.minSpeed <= 0, this.sway);
    const object = this.mesh.object;
    object.position.set(pose.x, pose.y + sway.lift * aloft, pose.z);
    object.rotation.set(pose.pitch + sway.pitch * aloft, pose.yaw + sway.yaw * aloft, -pose.roll - sway.roll * aloft);
    object.updateMatrixWorld();
    const motion = this.motion;
    motion.dt = frameSeconds;
    motion.time = s.time;
    motion.speed = speed;
    motion.pace = pace;
    motion.boost = clamp((speed - p.cruiseSpeed) / Math.max(1, p.boostSpeed - p.cruiseSpeed), -1, 1.5);
    this.mesh.update(motion);
    this.mesh.bounds(this.reach);
    if (run) {
      // Still at the gate: the plane's shadow goes along the ground under it and fades as it leaves the ground, and
      // the light takes in the plane and the ground around it, as while it waited.
      const plan = run.plan;
      const along = Math.hypot(pose.x - plan.from.x, pose.z - plan.from.z);
      const gone = plan.groundLength - SHADOW_GONE;
      const shown = Math.min(1 - smooth(0, 0.6, aloft), 1 - smooth(gone - SHADOW_FADE, gone, along));
      if (this.parkedShadow) {
        this.parkedShadow.sheet.position.set(pose.x, run.ground + 0.015, pose.z);
        this.parkedShadow.show(shown);
      }
      if (this.parkedContact) {
        // The dark under the wheels and the body goes sooner: it is only there while they are right over the ground.
        this.parkedContact.sheet.position.set(pose.x, run.ground + 0.012, pose.z);
        this.parkedContact.sheet.rotation.y = pose.yaw;
        this.parkedContact.show(Math.min(shown, 1 - smooth(0, 0.12, aloft)));
      }
      this.reach.center.set(pose.x, pose.y - 0.7, pose.z);
      this.reach.radius = PARKED_REACH;
    }
    this.lighting?.update(this.reach, frameSeconds);

    // The view: behind the vehicle, turned by however far the mouse has looked around.
    this.look.apply(this.controls.takeLook(this.lookInput));
    this.look.update(frameSeconds);
    this.chase.update(pose, p, frameSeconds, this.look, this.mesh);

    // The streaks start where the tips are now, and turn to face the camera.
    const strength = s.crash > 0 ? 0 : this.streakStrength(pose);
    const points = this.mesh.streaks.points;
    for (let i = 0; i < this.trails.length; i++) {
      this.tip.set(points[i][0], points[i][1], points[i][2]).applyMatrix4(object.matrixWorld);
      this.trails[i].update(this.tip, strength, s.time, this.sim.camera.position);
    }

    // The engine runs up while the plane stands at the start of its run, and in the air works with the throttle. A
    // crash stops it and the wind until the vehicle is put back.
    const heard = this.flyingSound;
    const crashed = s.crash > 0;
    heard.engine = p.id === "plane" && !crashed ? 1 : 0;
    heard.power = run ? smooth(-RUN_WAIT, 0, run.time) : clamp(POWER_CRUISE + POWER_THROTTLE * this.input.throttle, 0, 1);
    heard.airspeed = crashed ? 0 : run ? this.runMoment.speed : speed;
    heard.breeze = this.sim.world.breeze ?? 0;
    heard.rumble = this.courseRun && !crashed ? this.courseRun.rumble(s) : 0;
    this.sound.setScene(heard);
    this.hearRelics(frameSeconds, crashed);
    const { creaks, guns } = this.sim.world;
    const every = creaks ?? guns;
    if (every && (this.creakIn -= frameSeconds) < 0) {
      // Between half as often and half as often again, in no order that shows, from near and far.
      const turn = (++this.creaked * 0.618034) % 1;
      this.creakIn = every * (0.5 + turn);
      this.sound.play(creaks ? "creak" : "far guns", 0.12 + 0.2 * ((this.creaked * 0.754878) % 1));
    }
  }

  /** While paused the vehicle hangs still, but the view can still be looked around. */
  whilePaused(frameSeconds: number): boolean {
    const preparing = this.prepare();
    const relit = this.relight();
    const input = this.controls.takeLook(this.lookInput);
    const moved = input.yaw !== 0 || input.pitch !== 0;
    this.look.apply(input);
    const swung = this.look.update(frameSeconds);
    if (!moved && !swung) return preparing || relit;
    this.chase.update(this.pose, this.currentProfile, frameSeconds, this.look, this.mesh);
    return true;
  }

  /**
   * Lights the vehicle again if the world's sun has moved since it was last lit, which a paused view would otherwise
   * not notice: a world may only place its sun when it first draws, after the vehicle was built and lit. Returns
   * true if it did.
   */
  relight(): boolean {
    if (!this.lighting?.sunMoved()) return false;
    if (this.parked) this.frameParked(0);
    else this.lighting.update(this.reach, 0);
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
    return { vehicle: this.currentProfile.id, takeoffRun: this.noRun === "" ? "yes" : `no: ${this.noRun}`, ...this.numbers() };
  }

  dispose(): void {
    if (window.__sim?.flight) delete window.__sim.flight;
    if (window.__sim?.sound) delete window.__sim.sound;
    this.sound.dispose();
    this.envelopesView?.dispose();
    this.relicView?.dispose();
    this.courseView?.dispose();
    this.ghostView?.dispose();
    this.liftShadows();
    this.parkedShadow = null;
    if (this.parkedContact) {
      this.parkedContact.sheet.geometry.dispose();
      (this.parkedContact.sheet.material as Material).dispose();
      this.parkedContact = null;
    }
    this.controls.dispose();
    this.finishPreparing();
    this.hideVehicle();
    for (const { mesh, trails } of this.built.values()) {
      for (const trail of trails) trail.dispose();
      mesh.dispose();
    }
    this.built.clear();
    this.lighting?.dispose();
    this.lighting = null;
    this.listener = {};
  }

  // ----- What the page can ask and change -------------------------------------

  get options(): Readonly<FlightOptions> {
    return this.currentOptions;
  }

  /** The vehicle being flown, with any tuning applied; on a course, as shipped. */
  get profile(): Readonly<VehicleProfile> {
    return this.currentProfile;
  }

  setOptions(change: Partial<FlightSettings>): void {
    this.currentOptions = { ...this.currentOptions, ...change };
    this.controls.setOptions(this.currentOptions);
    this.sound.setMuted(!this.currentOptions.sound);
    save(OPTIONS_KEY, this.currentOptions);
  }

  setVehicle(id: string): void {
    // The plane waiting at the gate stays a plane until it has taken off, and a course flown in one vehicle keeps to it.
    if (this.parked || this.run || this.courseRun?.course.vehicle) return;
    if (!(id in this.profiles) || id === this.currentProfile.id) return;
    this.currentOptions = { ...this.currentOptions, vehicle: id };
    save(OPTIONS_KEY, this.currentOptions);
    this.swapVehicle(id);
    // A course is flown in one vehicle from start to finish: another one begins it again.
    if (this.courseRun) this.startCourse(this.courseRun.course);
    else if (this.scoreRun) this.startScore();
  }

  /** Another vehicle in this one's place, if it is another. What the visitor chose stays as it was. */
  private swapVehicle(id: string): void {
    if (id === this.currentProfile.id) return;
    this.currentProfile = this.profiles[id];
    // A vehicle still shrunk out of sight for its first drawing would be taken out of the scene after it.
    this.finishPreparing();
    this.hideVehicle();
    this.mesh = this.showVehicle(id);
    // Carry on from the same place and heading, at a speed the new vehicle can fly.
    const s = this.state;
    s.speed = clamp(s.speed, this.currentProfile.minSpeed, this.currentProfile.maxSpeed);
    this.refresh();
    this.listener.onEvent?.("vehicle");
  }

  // ----- Courses ----------------------------------------------------------------

  /** The courses there are to fly here. */
  get courses(): readonly Course[] {
    return this.sim.world.courses ?? [];
  }

  /** Everything there is a leaderboard of here: the courses, and the score run. The same list every time. */
  get contests(): readonly (Course | CloseCallRun)[] {
    return (this.contestList ??= [...this.courses, ...(this.closeCall ? [this.closeCall] : [])]);
  }
  private contestList: readonly (Course | CloseCallRun)[] | null = null;

  /** The course being flown, or null in free flight. */
  get course(): Course | null {
    return this.courseRun?.course ?? null;
  }

  /** Where the best run of a vehicle on a course is kept: the browser's storage, and this session in case that fails. */
  private bestStore(course: Course, vehicle: string): RunStore {
    let visit = this.visitBests.get(vehicle);
    if (!visit) this.visitBests.set(vehicle, (visit = new Map()));
    // A lesson's or a day's challenge's lasts for the visit: neither is a best to come back to.
    return courseStore(course, course.medals === NO_MEDALS ? { load: () => null, save: () => {} } : storeAt(bestKey(course, vehicle)), visit);
  }

  /** The vehicle a course is flown in when it is begun: its own, or the one the visitor chose, whatever a course has lent them meanwhile. */
  vehicleFor(course: Course): string {
    return course.vehicle ?? this.currentOptions.vehicle;
  }

  /** The best time on a course in the vehicle it would be flown in, and the medal it wins, or null for none yet. */
  courseBest(course: Course): { timeMs: number; medal: Medal | null } | null {
    const id = this.vehicleFor(course);
    const best = loadBest(course, this.bestStore(course, id));
    return best && { timeMs: best.timeMs, medal: medalFor(best.timeMs, medalTimes(course, vehicles[id].boostSpeed)) };
  }

  /**
   * Begins a course: the vehicle is put at its start, at cruise speed, and flown from there by the pilot alone. The
   * red envelopes are put away until the course is left. On foot, the rest of the walk to the plane is skipped.
   * Returns false for a course there is none of. One that is not among the world's own, a lesson or the day's challenge,
   * is given whole: it must need no more of anything than one of those has, as they are what is drawn with.
   */
  startCourse(which: string | Course): boolean {
    const course = typeof which === "string" ? this.courses.find((candidate) => candidate.id === which) : which;
    if (!course || this.closes(course)) return false;
    this.skipWalk?.();
    this.endRun();
    this.leaveScore();
    const vehicle = this.vehicleFor(course);
    this.swapVehicle(vehicle);
    this.hideEnvelopes();
    if (this.relicView) this.relicView.object.visible = false;
    // Flown, and timed for its medals, as shipped.
    this.currentProfile = courseProfile(this.profiles[vehicle]);
    this.beginCourse(new CourseRun(course, vehicle, vehicles[vehicle].boostSpeed, this.bestStore(course, vehicle), vehicles[vehicle].radius, this.clearBetween));
    return true;
  }

  /** The vehicle as it flies, for a lesson to go by (school.ts). */
  get flying(): Readonly<FlightState> {
    return this.state;
  }

  /** The last course finished, for the page to keep as a ghost; null if it was too long to record. */
  get recording(): Ghost | null {
    return this.recorded;
  }

  /**
   * Flies a ghost beside the vehicle on the course being flown, until it is begun again or left: a run of the same
   * course in the same vehicle. It is only drawn and timed against, and may come after the start. Null for none.
   */
  race(rival: Rival | null): void {
    this.rival = this.courseRun && rival;
    if (this.rival && this.ghostView?.vehicle !== this.currentProfile.id) {
      this.ghostView?.dispose();
      this.ghostView = new GhostView(this.sim.scene, this.currentProfile.id);
    }
    this.drawGhost(1, 0);
    this.sim.requestFrame();
  }

  /** The ghost where it was on the run's clock, penalties and all, at the moment the vehicle is drawn at. */
  private drawGhost(blend: number, frameSeconds: number): void {
    const run = this.courseRun;
    // The clock stops at the finish, but not for a ghost still on its way there.
    const time = !run || run.state === "ready" ? 0 : run.time + (run.finish ? run.since : 0) - (1 - blend) * STEP;
    this.ghostView?.update(this.rival?.ghost ?? null, time, frameSeconds);
  }

  // ----- Close Call ---------------------------------------------------------------

  /** The score run there is to fly here, or null. */
  get closeCall(): CloseCallRun | null {
    return this.sim.world.closeCall ?? null;
  }

  /** The best score here in the vehicle that is flown, 0 for none yet. */
  get bestScore(): number {
    const run = this.closeCall;
    return run ? loadScore(kept(scoreKey(run, this.currentOptions.vehicle))) : 0;
  }

  /**
   * Begins a score run, or begins it again: free flight from the world's start, as shipped, against the clock. The
   * relics stay where they are; the red envelopes are put away until it is left. False in a world without one.
   */
  startScore(): boolean {
    const run = this.closeCall;
    if (!run) return false;
    this.skipWalk?.();
    this.endRun();
    this.leaveCourse();
    this.hideEnvelopes();
    const id = this.currentOptions.vehicle;
    this.currentProfile = courseProfile(this.profiles[id]);
    this.scoreRun = new CloseCall(run, vehicles[id], storeAt(scoreKey(run, id)));
    this.scoreOut.attempt++;
    this.scoreOut.losses = 0;
    this.scoreOut.lit = 0;
    // Every score run is fought the same.
    this.skirmish?.restart();
    const { position, heading } = this.sim.world.spawn;
    this.putVehicle(this.gateSpot.set(position[0], position[1], position[2]), heading);
    this.listener.onEvent?.("score");
    return true;
  }

  /** Back to free flight from a score run, from where the vehicle is. */
  private leaveScore(): void {
    if (!this.scoreRun) return;
    this.scoreRun = null;
    this.ownAgain();
    this.listener.onEvent?.("score");
  }

  /** The score run: what this step was worth, heard and passed on to the page. `touched`: it scraped or hit rock, or was put back. */
  private stepScore(dt: number, from: { readonly x: number; readonly y: number; readonly z: number }, touched: boolean): void {
    const run = this.scoreRun;
    if (!run || run.result) return;
    const { multiplier } = run;
    const event = run.step(dt, from.x, from.y, from.z, this.state, touched);
    if (event === "lost") this.scoreOut.losses++;
    // The end before all else: the multiplier may go up on the same step, and the page must hear that the run is over.
    if (event === "over") {
      this.sound.play("bell", 1);
      this.controls.rumble(0.4, 0.7, 0.3);
      this.listener.onEvent?.("scored");
    } else if (event === "through") {
      this.sound.play("chime");
      this.controls.rumble(0.2, 0.5, 0.12);
    } else if (run.multiplier > multiplier) this.sound.play("bell", 0.3 + 0.1 * run.multiplier);
  }

  /** The score run being flown as the page shows it, or null. The same object every time. */
  scoreReadout(): ScoreReadout | null {
    const run = this.scoreRun;
    if (!run) return null;
    const out = this.scoreOut;
    out.score = Math.floor(run.points);
    out.multiplier = run.multiplier;
    out.growth = run.growth;
    out.near = run.near;
    out.flown = run.flown;
    out.left = run.left;
    out.features = run.features;
    out.through = run.through;
    out.result = run.result;
    return out;
  }

  // ----- Relics -------------------------------------------------------------------

  /** The relics hidden here as the page shows them, or null in a world with none. The same object every time. */
  relicReadout(): RelicReadout | null {
    const out = this.relicOut;
    if (!out || !this.relics) return null;
    out.found = this.relics.count;
    out.total = this.relics.found.length;
    return out;
  }

  /** What the vehicle's path over this step found. */
  private stepRelics(): void {
    const from = this.previous;
    const s = this.state;
    const at = s.crash > 0 ? -1 : (this.relics?.step(from.x, from.y, from.z, s.x, s.y, s.z) ?? -1);
    if (at < 0 || !this.relics || !this.relicOut) return;
    this.relicOut.last = at;
    this.sound.play(this.relics.complete ? "chime" : "find", this.relics.count / this.relics.found.length);
    this.controls.rumble(0.3, 0.6, 0.2);
    if (this.relics.complete) this.tintTrails();
    this.listener.onEvent?.("relic");
  }

  /** One not found yet rings faintly now and then while it is near: louder and sooner again the nearer it is, from no side. */
  private hearRelics(frameSeconds: number, crashed: boolean): void {
    if (!this.relics || this.courseRun || this.run || crashed || (this.hearIn -= frameSeconds) > 0) return;
    const s = this.state;
    const near = this.relics.nearness(s.x, s.y, s.z);
    if (near <= 0) return;
    this.sound.play("bell", 0.08 + 0.5 * near * near);
    this.hearIn = 2.4 - 1.5 * near;
  }

  /** With all of a level's relics found, the vehicles' trails there are the relics' colour. */
  private tintTrails(): void {
    if (!this.relics?.complete) return;
    const tint = TRAIL[this.relics.set.kind];
    for (const { trails } of this.built.values()) for (const trail of trails) trail.tint.value.setHex(tint);
  }

  /** The red envelopes are out of sight, and back where they were, until `ownAgain`. */
  private hideEnvelopes(): void {
    this.envelopes?.abandon();
    if (this.envelopesView) this.envelopesView.object.visible = false;
  }

  /** Free flight again, after a course or a score run: what is only there in free flight, and the visitor's own tuning. */
  private ownAgain(): void {
    if (this.envelopesView) this.envelopesView.object.visible = true;
    if (this.relicView) this.relicView.object.visible = true;
    this.currentProfile = this.profiles[this.currentProfile.id];
    this.swapVehicle(this.currentOptions.vehicle);
    this.state.speed = clamp(this.state.speed, this.currentProfile.minSpeed, this.currentProfile.maxSpeed);
    this.sim.requestFrame();
  }

  /** Back to free flight from a course or a score run, from where the vehicle is. */
  leaveCourse(): void {
    this.leaveScore();
    if (!this.courseRun) return;
    this.courseRun = null;
    this.race(null);
    this.surge = 0;
    this.courseView?.update(null, this.courseClock);
    // The visitor's own tuning is back, and their own vehicle.
    this.ownAgain();
    this.skirmish?.restart();
    this.listener.onEvent?.("course");
  }

  /** A course that may not be begun any more: if it is the one being flown it is left, and the page is told. */
  private closes(course: Course): boolean {
    if (this.listener.mayBegin?.(course) !== false) return false;
    if (this.courseRun?.course === course) this.leaveCourse();
    this.listener.onEvent?.("closed");
    return true;
  }

  /** The vehicle at the start of a course, with the clock cleared. */
  private beginCourse(run: CourseRun): void {
    this.courseRun = run;
    this.courseOut.attempt++;
    run.restart();
    this.rival = null;
    const { position, heading } = run.course.start;
    this.putVehicle(this.gateSpot.set(position[0], position[1], position[2]), heading);
    this.listener.onEvent?.("course");
  }

  /** Puts the vehicle somewhere on a course, level, at cruise speed. */
  private putVehicle({ x, y, z }: Vector3, yaw: number): void {
    this.surge = 0;
    resetFlight(this.state, { x, y, z, yaw }, this.currentProfile);
    this.path.reset(x, y, z, yaw);
    this.jumped = true;
    this.refresh();
  }

  /** The course: what the vehicle's path over this step did on it, heard and felt. */
  private stepCourse(run: CourseRun, dt: number): void {
    const from = this.previous;
    const s = this.state;
    const { misses, boosts, lit } = run;
    run.down = s.crash > 0;
    const event = run.step(dt, from.x, from.y, from.z, s.x, s.y, s.z);
    this.recorder.step(run, dt, from, s, s.crash > 0);
    if (event === "gate") {
      // Each gate rings a little higher than the last.
      this.sound.play("find", run.taken / run.course.gates.length);
      this.controls.rumble(0.2, 0.5, 0.12);
    } else if (event === "finish") {
      this.recorded = run.finish && this.recorder.take(run.finish.result);
      this.sound.play("chime");
      this.controls.rumble(0.4, 0.7, 0.3);
      this.listener.onEvent?.("finish");
    }
    if (run.boosts > boosts) {
      this.sound.play("rush");
      this.controls.rumble(0.5, 0.3, 0.35);
    }
    if (run.misses > misses) this.sound.play("bell", 0.5);
    const cracks = run.cracks(s);
    if (cracks > 0) this.sound.play("creak", cracks);
    run.reports(s, this.report);
    if (run.lit > lit) this.caught();
  }

  /** The course being flown as the page shows it, or null in free flight. The same object every time. */
  courseReadout(): CourseReadout | null {
    const run = this.courseRun;
    if (!run) return null;
    const out = this.courseOut;
    out.state = run.state;
    out.taken = run.taken;
    out.since = run.since;
    out.time = run.time;
    out.splitMs = run.splitsMs[run.taken - 1] ?? 0;
    out.gapMs = run.gapMs;
    out.rival = this.rival;
    out.rivalGapMs = this.rival && run.taken > 0 ? out.splitMs - this.rival.ghost.splitsMs[run.taken - 1] : null;
    out.misses = run.misses;
    out.boosts = run.boosts;
    out.setbacks = run.setbacks;
    out.struck = this.struck;
    out.lit = run.lit;
    out.finish = run.finish;
    const next = run.course.gates[run.taken];
    if (!next) out.distance = -1;
    else {
      const { x, y, z } = placeAt(next, run.clock, this.gateSpot);
      const s = this.state;
      out.distance = Math.hypot(x - s.x, y - s.y, z - s.z);
      this.mark(x, y, z, out);
    }
    return out;
  }

  // ----- Waiting at the gate --------------------------------------------------

  /** Where the waiting plane stands and the box around it, for the walk's camera to keep out of; null while flying. */
  get parkedPlane(): ParkedPlane | null {
    const at = this.parked;
    const box = this.planeBox;
    if (!at || !box) return null;
    return { x: at.x, y: at.y, z: at.z, heading: at.heading, min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
  }

  /**
   * The boxes round each solid part of the waiting plane (its body, each wing, the tail, each wheel), standing where
   * it stands: a closer outline of it than `parkedPlane`'s one box, for what the walker throws (sim/walk/paperPlane.ts).
   * Empty while flying.
   */
  get parkedParts(): readonly SolidBox[] {
    return this.parked ? this.parkedBoxes : [];
  }

  /**
   * Puts the plane on the ground to wait for the walker (sim/walk/session.ts): at `at.position` with its wheels on
   * the ground there, facing `at.heading`, its engine idling. Nothing flies it until `depart`; the walk draws it
   * each frame with `frameParked`. Whatever was flown last, the gate's is the plane, though the vehicle saved in
   * the menu is left as it was.
   */
  park(at: { position: Vec3Tuple; heading: number }): void {
    this.endRun();
    this.leaveCourse();
    if (this.currentProfile.id !== "plane") {
      this.currentOptions = { ...this.currentOptions, vehicle: "plane" };
      this.currentProfile = this.profiles.plane;
      this.finishPreparing();
      this.hideVehicle();
      this.mesh = this.showVehicle("plane");
      this.listener.onEvent?.("vehicle");
    }
    this.planeBox ??= standingBox(this.mesh.object);
    this.planeParts ??= partBoxes(this.mesh.object);
    const [x, ground, z] = at.position;
    const y = ground + Math.max(0, -this.planeBox.min.y);
    this.parked = { x, y, z, heading: at.heading, ground };
    this.parkedBoxes = this.planeParts.map((part) => ({ x, y, z, heading: at.heading, min: [part.min.x, part.min.y, part.min.z], max: [part.max.x, part.max.y, part.max.z] }));
    resetFlight(this.state, { x, y, z, yaw: at.heading }, this.currentProfile);
    const s = this.state;
    s.speed = 0;
    s.vx = 0;
    s.vz = 0;
    this.path.reset(x, y, z, at.heading);
    this.jumped = true;
    for (const trail of this.trails) trail.clear();
    this.parkedShadow ??= this.lighting?.groundShadow(PARKED_SHADOW_SIZE) ?? null;
    if (this.parkedShadow) {
      // A finger's width above the ground it lies on, so the two never flicker through each other.
      this.parkedShadow.sheet.position.set(x, ground + 0.015, z);
      this.parkedShadow.show(1);
      this.sim.scene.add(this.parkedShadow.sheet);
    }
    // Under it, the dark where its wheels touch and its body hangs low: there in the shade too, and at every quality.
    this.parkedContact ??= createContactShadow(PLANE_FOOTPRINT);
    this.parkedContact.sheet.position.set(x, ground + 0.012, z);
    this.parkedContact.sheet.rotation.y = at.heading;
    this.parkedContact.show(1);
    this.sim.scene.add(this.parkedContact.sheet);
    this.frameParked(0);
    this.sim.requestFrame();
  }

  /** Draws the waiting plane for this frame: standing still on its wheels, propeller turning, lights blinking. */
  frameParked(frameSeconds: number): void {
    this.prepare();
    this.envelopesView?.update((this.envelopesClock += frameSeconds));
    this.relicView?.update((this.relicsClock += frameSeconds), this.sim.camera.position);
    this.courseView?.update(null, (this.courseClock += frameSeconds));
    const at = this.parked;
    if (!at) return;
    if (this.jumped) {
      this.copyState(this.previous);
      this.settle.reset();
      this.look.reset();
      this.jumped = false;
    }
    const s = this.state;
    s.pitch = 0;
    s.roll = 0;
    this.copyState(this.pose);
    this.pose.speed = 0;
    this.pose.shake = 0;
    this.pose.time = this.parkedTime;
    const object = this.mesh.object;
    object.position.set(at.x, at.y, at.z);
    object.rotation.set(0, at.heading, 0);
    object.updateMatrixWorld();
    this.parkedTime += frameSeconds;
    const motion = this.motion;
    motion.dt = frameSeconds;
    motion.time = this.parkedTime;
    motion.speed = 0;
    motion.pace = 0;
    motion.boost = -1;
    this.mesh.update(motion);
    // The light's shadow camera takes in the plane and its shadow on the ground around it.
    this.reach.center.set(at.x, at.y - 0.7, at.z);
    this.reach.radius = PARKED_REACH;
    this.lighting?.update(this.reach, frameSeconds);
    // Its engine idles, heard from wherever the camera is: faintly from the plaza, filling the gate near it.
    this.waitingSound.engine = this.engineHeard(at.x, at.y, at.z);
    this.waitingSound.power = 0;
    this.sound.setScene(this.waitingSound);
  }

  /**
   * The plane takes off from the gate, with the camera behind it. Given the `floor` it stands on, and where the gate
   * allows it (sim/flight/takeoff.ts), it runs along the ground from where it waits to `from`, gathering speed and
   * lifting off, and the pilot has it from there. Otherwise it flies from `from` at once, at its speed.
   */
  depart(from: SpawnPoint, floor?: (x: number, z: number) => number | null): void {
    const waiting = this.parked;
    this.parked = null;
    this.endRun();
    const [x, y, z] = from.position;
    // From now on, starting again starts here.
    this.start.x = x;
    this.start.y = y;
    this.start.z = z;
    this.start.yaw = from.heading;
    this.spawnSpeed = from.speed;
    const p = this.currentProfile;
    const box = this.planeBox;
    const plan =
      waiting && floor
        ? planTakeoff({
            parked: waiting,
            ground: waiting.ground,
            takeoff: from,
            cruiseSpeed: p.cruiseSpeed,
            slowestSpeed: p.minSpeed,
            halfSpan: box ? Math.max(-box.min.x, box.max.x) : 5.5,
            floor,
            collision: this.env.collision,
          })
        : "it was not asked for";
    if (typeof plan === "string") {
      this.noRun = plan;
      this.liftShadows();
      resetFlight(this.state, this.start, p);
      this.applySpawnSpeed();
      this.path.reset(x, y, z, from.heading);
    } else {
      // Standing at the start of the run, engine running: `stepRun` takes it from here.
      this.noRun = "";
      this.run = { plan, time: -RUN_WAIT, ground: waiting ? waiting.ground : plan.from.y };
      this.chase.onGround = true;
      resetFlight(this.state, { x: plan.from.x, y: plan.from.y, z: plan.from.z, yaw: plan.heading }, p);
      const s = this.state;
      s.speed = 0;
      s.vx = 0;
      s.vz = 0;
      takeoffAt(plan, 0, this.runMoment);
      this.path.reset(plan.from.x, plan.from.y, plan.from.z, plan.heading);
    }
    this.jumped = true;
    this.refresh();
  }

  /**
   * One step of the run from the gate. The plane goes where the run has it at this moment; when the run is over it
   * is at the takeoff point, at speed and nose up, and from the next step it is flown like any other flight.
   */
  private stepRun(dt: number): void {
    const run = this.run;
    if (!run) return;
    const s = this.state;
    run.time += dt;
    s.time += dt;
    const now = takeoffAt(run.plan, run.time, this.runMoment);
    // The nose raised above the path turns the plane about its main wheels, not its origin, so that they stay on
    // the ground until the path leaves it: the origin is lowered by as much as turning about it would lift them.
    const raised = now.pitch - now.climb;
    const wheelsBelow = this.planeBox ? -this.planeBox.min.y : 0;
    s.x = now.x;
    s.y = now.y - wheelsBelow * (1 - Math.cos(raised)) - MAIN_WHEELS_AHEAD * Math.sin(raised);
    s.z = now.z;
    s.yaw = now.yaw;
    s.pitch = now.pitch;
    s.roll = 0;
    // The speed along the path that gives the run's speed across the ground, and the velocity that goes with it.
    s.speed = now.speed / Math.cos(now.climb);
    s.vx = -Math.sin(run.plan.heading) * now.speed;
    s.vy = Math.tan(now.climb) * now.speed;
    s.vz = -Math.cos(run.plan.heading) * now.speed;
    this.path.record(s.x, s.y, s.z, s.yaw, s.pitch, s.roll);
    if (now.done >= 1) this.endRun();
  }

  /** The run from the gate is over, or is called off: the plane's shadow on the gate's ground goes with it. */
  private endRun(): void {
    if (!this.run) return;
    this.run = null;
    this.chase.onGround = false;
    this.liftShadows();
  }

  /** The plane has left the gate's ground: its shadow and the dark patch under it are no longer drawn there. */
  private liftShadows(): void {
    this.parkedShadow?.sheet.removeFromParent();
    this.parkedContact?.sheet.removeFromParent();
  }

  /**
   * Gets the vehicles not being flown ready (see `prepare`) while the visit starts on foot, when nothing else draws
   * the flight. Returns true while a frame still has to be drawn for it.
   */
  warmUp(): boolean {
    return this.prepare();
  }

  /** Back to the world's starting point, or on a course to the start of that. */
  reset(): void {
    if (this.courseRun) {
      if (this.closes(this.courseRun.course)) return;
      this.beginCourse(this.courseRun);
      this.listener.onEvent?.("reset");
      return;
    }
    if (this.scoreRun) {
      this.startScore();
      this.listener.onEvent?.("reset");
      return;
    }
    this.endRun();
    // The battle begins again with the flight, as on a course.
    this.skirmish?.restart();
    resetFlight(this.state, this.start, this.currentProfile);
    this.applySpawnSpeed();
    this.path.reset(this.start.x, this.start.y, this.start.z, this.start.yaw);
    this.jumped = true;
    this.envelopes?.abandon();
    this.refresh();
    this.listener.onEvent?.("reset");
  }

  /** On a course or a score run this does nothing, as the vehicle is flown as shipped; nor does `resetTuning`. */
  setTuning(key: TunableKey, value: number): void {
    if (this.courseRun || this.scoreRun) return;
    const tunable = tunables.find((candidate) => candidate.key === key);
    if (!tunable || !Number.isFinite(value)) return;
    this.currentProfile[key] = clamp(value, tunable.min, tunable.max);
    save(tuningKey(this.currentProfile.id), this.tuningChanges());
    // So that a change to the camera shows at once, even while paused.
    this.refresh();
  }

  resetTuning(): void {
    if (this.courseRun || this.scoreRun) return;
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
    out.speed = Math.hypot(s.vx, s.vy, s.vz) + this.surge;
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
    if (this.parked) this.frameParked(0);
    else this.frame(1, 0);
    this.sim.requestFrame();
  }

  private showVehicle(id: string): VehicleMesh {
    const { mesh, trails } = this.build(id);
    this.sim.scene.add(mesh.object);
    if (mesh.loose) this.sim.scene.add(mesh.loose);
    for (const trail of trails) {
      trail.clear();
      this.sim.scene.add(trail.mesh);
    }
    this.trails = trails;
    return mesh;
  }

  private hideVehicle(): void {
    this.mesh.object.removeFromParent();
    this.mesh.loose?.removeFromParent();
    for (const trail of this.trails) trail.mesh.removeFromParent();
    this.trails = [];
  }

  /** Builds a vehicle the first time it is wanted, and keeps it. */
  private build(id: string): BuiltVehicle {
    const known = this.built.get(id);
    if (known) return known;
    const mesh = createVehicleMesh(id);
    // Yaw, then pitch, then roll: the order in which an aircraft's attitude is read.
    mesh.object.rotation.order = "YXZ";
    // The world has put its lights in the scene by now; the vehicle takes its sun and sky from them.
    if (!this.lighting) {
      this.lighting = createVehicleLighting(this.sim.scene, {
        renderer: this.sim.renderer,
        quality: this.sim.quality,
        collision: this.env.collision,
        ceiling: this.env.bounds.ceiling + 100,
        sunlight: this.sim.world.sunlight,
      });
      // Where the world's walk says a spot is lit beyond its sun and sky (the gold passage through Zhangjiajie's
      // gate), the plane waiting there, and any vehicle flown through, is lit so too, as the walker is.
      const walk = this.sim.world.walk;
      if (walk?.light) this.lighting.lightBy((x, y, z, out) => walk.light!(x, y, z, out));
    }
    this.lighting.applyTo(mesh.object);
    if (mesh.loose) this.lighting.applyTo(mesh.loose);
    const { tint, length, widthNear, widthFar, look } = mesh.streaks;
    const vehicle = { mesh, trails: mesh.streaks.points.map(() => new Trail(tint, length, widthNear, widthFar, look)) };
    this.built.set(id, vehicle);
    this.tintTrails();
    return vehicle;
  }

  /**
   * Gets the vehicles not being flown ready while the start screen is up, so the first switch to each one does not
   * stall. Building a vehicle takes up to a tenth of a second, and the first frame that draws it waits while its
   * shaders are compiled and its pictures sent to the graphics card. So on the first frame each of the others is
   * built and drawn once, shrunk to nothing where the camera stands, where it cannot be seen; after that frame has
   * been drawn they are taken out again. Returns true while a frame still has to be drawn for it.
   */
  private prepare(): boolean {
    if (this.prepared) return false;
    if (this.preparing) {
      // They have not been drawn since they went in: wait for the next frame.
      if (!this.preparing.drawn) return true;
      this.finishPreparing();
      return false;
    }
    const preparing: Preparing = { parts: [], trails: [], drawn: false };
    // Called by the renderer after it draws a part. The whole frame has been drawn by the time `prepare` runs again.
    const drawn = () => {
      preparing.drawn = true;
    };
    for (const id of Object.keys(this.profiles)) {
      if (id === this.currentProfile.id) continue;
      const { mesh, trails } = this.build(id);
      // Lay out the parts that move by themselves once, as the first flying frame would.
      mesh.update(this.motion);
      for (const trail of trails) {
        trail.clear();
        this.sim.scene.add(trail.mesh);
        preparing.trails.push(trail);
      }
      for (const part of [mesh.object, mesh.loose]) {
        if (!part) continue;
        const culled = new Map<Mesh, boolean>();
        // Drawn whatever the camera can see, so that every pass that would draw it compiles its shaders now.
        part.traverse((child) => {
          const solid = child as Mesh;
          if (!solid.isMesh) return;
          culled.set(solid, solid.frustumCulled);
          solid.frustumCulled = false;
          solid.onAfterRender = drawn;
        });
        preparing.parts.push({ part, position: part.position.clone(), culled });
        part.position.copy(this.sim.camera.position);
        part.scale.setScalar(SHRUNK);
        this.sim.scene.add(part);
      }
    }
    this.preparing = preparing;
    return true;
  }

  private finishPreparing(): void {
    if (!this.preparing) return;
    for (const trail of this.preparing.trails) trail.mesh.removeFromParent();
    for (const { part, position, culled } of this.preparing.parts) {
      part.removeFromParent();
      part.position.copy(position);
      part.scale.setScalar(1);
      for (const [solid, wasCulled] of culled) {
        solid.frustumCulled = wasCulled;
        // Back to the do-nothing callback every object inherits.
        Reflect.deleteProperty(solid, "onAfterRender");
      }
    }
    this.preparing = null;
    this.prepared = true;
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
    const speed = this.spawnSpeed;
    if (speed === undefined) return;
    const s = this.state;
    s.speed = clamp(speed, this.currentProfile.minSpeed, this.currentProfile.maxSpeed);
    s.vx = -Math.sin(s.yaw) * s.speed;
    s.vz = -Math.cos(s.yaw) * s.speed;
  }

  /** How much of the plane's engine reaches the camera from (x, y, z): see ENGINE_NEAR. */
  private engineHeard(x: number, y: number, z: number): number {
    const camera = this.sim.camera.position;
    const beyond = Math.max(0, Math.hypot(camera.x - x, camera.y - y, camera.z - z) - ENGINE_NEAR);
    return 1 / (1 + beyond / ENGINE_NEAR);
  }

  private soundHandle(): SoundDebugHandle {
    return {
      state: () => this.sound.state(),
      meter: () => this.sound.meter(),
      names: () => SOUND_NAMES,
      render: async (what, seconds, value = 0) => {
        const samples = await renderSound(what, seconds, value);
        const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
        let text = "";
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
      },
    };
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

  /** The red envelope run: what the vehicle's path over this step caught, heard and passed on to the page. */
  private stepEnvelopes(dt: number): void {
    const run = this.envelopes;
    if (!run) return;
    const from = this.previous;
    const s = this.state;
    const found = run.found;
    const event = run.step(dt, from.x, from.y, from.z, s.x, s.y, s.z, this.currentProfile.boostSpeed);
    if (run.found > found) {
      // Each catch rings a little higher than the last.
      this.sound.play("find", run.found / run.spots.length);
      this.controls.rumble(0.2, 0.5, 0.12);
      this.listener.onEvent?.("envelope");
    }
    if (event === "all") this.sound.play("chime");
    else if (event === "timeUp") this.sound.play("bell", 0.8);
    if (event === "all" || event === "timeUp") this.listener.onEvent?.("runOver");
  }

  /** Where (x, y, z) is on the view: see ViewMark. */
  private mark(x: number, y: number, z: number, out: ViewMark): void {
    const { matrixWorldInverse, projectionMatrix } = this.sim.camera;
    const at = this.markSpot.set(x, y, z).applyMatrix4(matrixWorldInverse);
    markOnView(at.x, at.y, -at.z, projectionMatrix.elements[0], projectionMatrix.elements[5], out);
  }

  /** The red envelope run as the page shows it, or null in a world without one, on a course and on a score run. The same object every time. */
  runReadout(): RunReadout | null {
    const run = this.envelopes;
    if (!run || this.courseRun || this.scoreRun) return null;
    const out = this.runOut;
    const s = this.state;
    out.state = run.state;
    out.found = run.found;
    out.total = run.spots.length;
    out.left = run.left;
    out.best = run.best?.found ?? 0;
    out.bestTime = run.best?.time ?? 0;
    out.result = run.result;
    out.runs = run.runs;
    const nearest = run.nearest(s.x, s.y, s.z);
    if (nearest < 0) {
      out.distance = -1;
      out.bearing = 0;
      out.rise = 0;
    } else {
      const [x, y, z] = run.spots[nearest];
      const dx = x - s.x;
      const dz = z - s.z;
      out.distance = Math.hypot(dx, y - s.y, dz);
      // The vehicle points along (-sin yaw, -cos yaw), and its right is (cos yaw, -sin yaw).
      out.bearing = Math.atan2(dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw), -dx * Math.sin(s.yaw) - dz * Math.cos(s.yaw));
      out.rise = y - s.y;
      this.mark(x, y, z, out);
    }
    return out;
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
      // The share of the run from the gate that is done: 1 when the flight is the pilot's.
      takeoff: this.run ? this.runMoment.done : 1,
      lookYaw: this.look.yaw * DEG,
      lookPitch: this.look.pitch * DEG,
    };
  }

  private debugHandle(): FlightDebugHandle {
    return {
      state: () => this.numbers(),
      setInput: (input) => this.controls.setScripted(input),
      place: (x, y, z, yaw) => {
        this.endRun();
        resetFlight(this.state, { x, y, z, yaw }, this.currentProfile);
        this.path.reset(x, y, z, yaw);
        this.jumped = true;
        this.refresh();
      },
      reset: () => this.reset(),
      envelopeRun: () => {
        const readout = this.runReadout();
        return readout && this.envelopes ? { ...readout, spots: this.envelopes.spots } : null;
      },
      courses: () => this.courses,
      startCourse: (id) => {
        if (id !== null) return this.startCourse(id);
        this.leaveCourse();
        return true;
      },
      course: () => {
        const readout = this.courseReadout();
        return readout && this.courseRun ? { ...readout, id: this.courseRun.course.id, splitsMs: this.courseRun.splitsMs } : null;
      },
      startScore: (on = true) => {
        if (on) return this.startScore();
        this.leaveScore();
        return true;
      },
      score: () => this.scoreReadout(),
      relics: () => {
        const readout = this.relicReadout();
        return readout && { ...readout, spots: readout.set.spots };
      },
      recording: () => this.recorded,
      race: (rival) => this.race(rival),
      vehicle: () => this.currentProfile.id,
      setVehicle: (id) => this.setVehicle(id),
      setTuning: (key, value) => this.setTuning(key as TunableKey, value),
      setLook: (angles) => {
        this.look.pin(angles === null ? null : { yaw: angles.yaw / DEG, pitch: angles.pitch / DEG });
        this.chase.update(this.pose, this.currentProfile, 0, this.look, this.mesh);
        this.sim.requestFrame();
      },
    };
  }
}
