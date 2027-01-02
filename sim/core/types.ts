/**
 * Shared contract for the flight simulator. Every world and every part of the
 * simulator talks to the others through the types in this file.
 *
 * Conventions
 * - Units: metres, seconds, radians.
 * - Axes: +X east, +Y up, +Z south. A heading of 0 flies north (toward -Z) and
 *   a positive heading turns left (counter-clockwise seen from above).
 * - y = 0 is the valley-floor datum of a world.
 * - Import three.js classes from 'three/webgpu' and shader nodes from
 *   'three/tsl' everywhere under sim/. Never import plain 'three' there, so the
 *   renderer and the scene share one copy of every class.
 */
import type { Material, PerspectiveCamera, Scene, WebGPURenderer } from "three/webgpu";
import type { CloseCallRun } from "../flight/closeCall";
import type { RelicSet } from "../flight/relics";

export type QualityTier = "low" | "medium" | "high" | "ultra";

/** Which graphics API the renderer ended up on. */
export type BackendKind = "webgpu" | "webgl2";

export type Vec3Tuple = readonly [x: number, y: number, z: number];

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** Options read from the page URL. See sim/README.md for the query names. */
export interface SimParams {
  /** Id of the world to load. */
  world: string;
  /** Seed for everything random. The same seed gives the same world. */
  seed: number;
  /** World time in seconds to freeze the clock at, or null for a running clock. */
  fixedTime: number | null;
  /** Name of a camera bookmark to start at (flight is paused there), or null. */
  bookmark: string | null;
  /** Quality tier to force, or null to let the simulator choose. */
  quality: QualityTier | null;
  /** Show the debug overlay and expose window.__sim. Always on in development. */
  debug: boolean;
  /** Use the WebGL 2 backend even where WebGPU is available. */
  forceWebGL: boolean;
  /** False shows the world with no vehicle and no panels, for looking at it and for capturing frames. */
  flight: boolean;
  /**
   * Start the visit on foot where the world has a walk to the plane (WorldModule.walk). False starts in the air at
   * the world's spawn point, as do a frozen clock (`t=`) and the frame study, which are for stills and timings.
   */
  walk: boolean;
  /** Time each part of every frame, on the main thread and on the graphics chip (sim/core/perf.ts). Turns on debug. */
  perf: boolean;
  /** With `perf=study`: measure where the frame time goes, part by part, and show the results (sim/core/perf-study.ts). */
  perfStudy: boolean;
  /**
   * The views the frame study measures (`views=photo,walk-start`), by name: the world's camera bookmarks, the
   * views on foot (`walk-start`, `walk-gate`) and `flight` for the flying. Null measures the usual ones.
   */
  studyViews: readonly string[] | null;
  /** Smooth edges with multisampling, or not; null leaves it to the quality tier. */
  antialias: boolean | null;
  /** The most screen pixels per CSS pixel to draw; null leaves it to the quality tier. */
  pixelRatio: number | null;
}

/** What the simulator hands to a world. */
export interface SimContext {
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
  /** The one camera. A world may set near, far and fov in init(). */
  readonly camera: PerspectiveCamera;
  readonly params: Readonly<SimParams>;
  readonly backend: BackendKind;
  readonly quality: QualityTier;
  readonly debug: boolean;
  /**
   * A random stream for `label`, derived from the seed. The same seed and label
   * always give the same numbers, in [0, 1). Use this instead of Math.random()
   * so that frames can be reproduced.
   */
  rng(label: string): () => number;
  /** URL of a file under public/sim/, for example assetUrl("zhangjiajie/pillars.glb"). */
  assetUrl(path: string): string;
  /** Loading progress from 0 to 1, with a short label for the loading screen. */
  reportProgress(fraction: number, label?: string): void;
}

/** A named camera pose, used for still-frame checks and for debugging. */
export interface CameraBookmark {
  name: string;
  position: Vec3Tuple;
  target: Vec3Tuple;
  /** Vertical field of view in degrees. Defaults to the camera's own. */
  fov?: number;
  /** What this frame is for. */
  note?: string;
  /**
   * File name of the reference photo this frame is compared with. The photos
   * are stock images and are never committed; the check script is pointed at
   * a folder that holds them.
   */
  reference?: string;
}

/** Where and how the vehicle starts. */
export interface SpawnPoint {
  position: Vec3Tuple;
  /** Radians. 0 flies north (toward -Z); positive turns left. */
  heading: number;
  /** Starting airspeed in m/s. Defaults to the vehicle's cruise speed. */
  speed?: number;
}

/** The flyable volume: a vertical cylinder. The flight model holds the vehicle inside it like a wall, without turning it. */
export interface WorldBounds {
  center: readonly [x: number, z: number];
  /**
   * Metres. The pilot is told to turn back from some way inside this
   * (EDGE_WARN in sim/flight/model.ts), so the spawn point belongs nearer the
   * centre than that.
   */
  radius: number;
  /** Highest altitude the vehicle may reach, in metres above the datum. */
  ceiling: number;
}

/** Solid geometry as a distance field, for collisions, the camera's clearance and the altitude readout. */
export interface CollisionField {
  /**
   * Signed distance in metres from the point to the nearest solid (rock or
   * ground): positive in open air, negative inside. Far from any surface it
   * may under-estimate, but it must never over-estimate.
   */
  distance(x: number, y: number, z: number): number;
  /** Unit vector pointing away from the nearest solid. Writes into `out` and returns it. */
  normal<T extends Vec3Like>(x: number, y: number, z: number, out: T): T;
  /** Height of the ground under (x, z), ignoring pillars. */
  groundHeight?(x: number, z: number): number;
}

/** A world that draws frames its own way, for example through a post-processing chain. */
export interface FramePipeline {
  /** Draw one frame of ctx.scene from ctx.camera to the canvas. */
  render(): void;
  dispose?(): void;
}

export interface WorldModule {
  readonly id: string;
  /** Name shown in menus. */
  readonly name: string;
  readonly spawn: SpawnPoint;
  readonly bounds: WorldBounds;
  readonly bookmarks: readonly CameraBookmark[];
  /** Build or load everything and add it to ctx.scene, lights and sky included. */
  init(ctx: SimContext): Promise<void>;
  /**
   * Called once per drawn frame. `dt` is the world time since the last drawn
   * frame and `time` is the world time now. With a frozen clock, `dt` is 0 and
   * `time` never changes, so the frame must depend on `time` alone.
   */
  update(dt: number, time: number): void;
  /** Leave undefined for a world that is only looked at. */
  readonly collision?: CollisionField;
  /**
   * Where red envelopes hang in the air for the run flown among them (sim/flight/envelopeRun.ts): world x, y, z,
   * each with clear air all round it. Leave undefined for a world without the game.
   */
  readonly airEnvelopes?: readonly Vec3Tuple[];
  /** The courses flown in this world, easiest first (sim/flight/course.ts). Leave undefined for a world with none. */
  readonly courses?: readonly Course[];
  /** What is hidden here for free flight to find (sim/flight/relics.ts), and the score run flown here (sim/flight/closeCall.ts). Leave undefined for a world without. */
  readonly relics?: RelicSet;
  readonly closeCall?: CloseCallRun;
  /** What is fired here at whoever flies free or a score run, by a clock that starts with each (Skirmish in sim/flight/course.ts). Leave undefined for a world at peace. */
  readonly battle?: readonly CourseHazard[];
  /** How much of the breeze is heard in the air here (SoundScene.breeze), 0 to 1: left out, none. */
  readonly breeze?: number;
  /** About how often ice is heard creaking far off in the air here (s): left out, never. */
  readonly creaks?: number;
  /** About how often guns are heard far off in the air here (s): left out, never. */
  readonly guns?: number;
  /** How the rings after the next one are drawn, for a world whose own colours they would be lost in: their colour (linear RGB) and the least of them that is solid, 0 to 1. Left out, as everywhere else: CourseView. */
  readonly rings?: { readonly waiting: readonly [number, number, number]; readonly solid: number };
  /** How high the sea stands as the flight feels it (m), for a world where a crash into it should be told as one. */
  readonly sea?: number;
  /** How much of the sun the sky lets through over a place on the map, 0 to 1, for a world with cloud over part of it: what is flown is lit by it. Left out, all of it everywhere. */
  sunlight?(x: number, z: number): number;
  /** For a world whose visit starts on foot: the walk up to the plane (see WalkToPlane). */
  readonly walk?: WalkToPlane;
  /** Leave undefined to have the simulator call renderer.render(scene, camera). */
  createPipeline?(ctx: SimContext): FramePipeline;
  /** Extra values to show in window.__sim.info(). */
  debugInfo?(): Record<string, unknown>;
  /** Frees everything init() made. It may be called after init() has failed part-way. */
  dispose(): void;
}

/** What every kind of course has. */
interface CourseBase {
  /** Never changes once published, as best times are kept under it: "zhangjiajie/valley-loop". */
  readonly id: string;
  /** Name shown in menus. */
  readonly name: string;
  /** What it is like to fly, in one line. */
  readonly description: string;
  /** 1 easy, 2 medium, 3 hard. */
  readonly difficulty: 1 | 2 | 3;
  /** Where the vehicle is put, at its cruise speed, when the course is chosen or begun again. Heading as SpawnPoint's. */
  readonly start: { readonly position: Vec3Tuple; readonly heading: number };
}

/**
 * How something in the air on a course goes round and round, for ever: an ellipse in the upright plane that faces its
 * heading, `across` metres to either side of its middle and `up` metres above and below it. With one of them 0 it sways
 * or bobs. Where it is depends on the course's clock and on nothing else (`placeAt` in sim/flight/course.ts).
 */
export interface CourseMotion {
  readonly across: number;
  readonly up: number;
  /** How long once round takes (s), and the share of the way round it is at as the clock starts (0 to 1). */
  readonly period: number;
  readonly phase: number;
}

/** A ring to be flown through. It stands upright. */
export interface CourseGate {
  /** The middle of the ring, or with `motion` the middle of the way it goes. */
  readonly position: Vec3Tuple;
  /** The way it is flown through (radians, as SpawnPoint's heading). Flown the other way it does not count. */
  readonly heading: number;
  /** Metres. */
  readonly radius: number;
  readonly motion?: CourseMotion;
  /** The way a vehicle put back here after a crash faces, where the gate's own would take it into rock with the controls let go. */
  readonly putBack?: number;
}

/**
 * A stretch of moving air: a box standing upright, turned to `heading`, `size` metres across, high and along. It
 * carries whatever flies in it with it, at `velocity` (m/s, in the world's axes) in its middle and less toward its
 * sides, and turns nothing.
 */
export interface CourseWind {
  readonly position: Vec3Tuple;
  readonly heading: number;
  readonly size: Vec3Tuple;
  readonly velocity: Vec3Tuple;
  /** A jet stream: a long river of air high up that blows the way it is turned, and so along the way it is flown, or against it. It is drawn as one (sim/flight/jetView.ts) and is a wind like any other. */
  readonly jet?: true;
}

/**
 * A skim strip: a lane just over the water, `size` metres across, high (from `position` up) and along, turned to
 * `heading`. It carries whatever flies in it along that heading, at a share of the vehicle's own top speed, and turns nothing.
 */
export interface CourseSkim {
  /** The middle of it, on the water. */
  readonly position: Vec3Tuple;
  readonly heading: number;
  readonly size: Vec3Tuple;
}

interface HazardBase {
  /** The middle of it, or with `motion` the middle of the way it goes, across its heading. */
  readonly position: Vec3Tuple;
  readonly heading: number;
  readonly radius: number;
  readonly motion?: CourseMotion;
}

/** A sky lantern, drifting. */
export interface CourseLantern extends HazardBase {
  readonly kind: "lantern";
}

/** A big kite, its face the way of its heading. Its line, to the ground at `tether`, and its streamers are only string and silk: they stop nothing. */
export interface CourseKite extends HazardBase {
  readonly kind: "kite";
  readonly tether: Vec3Tuple;
}

/** A condor soaring on rising air: round a circle that lies level, `along` metres ahead of its middle and behind it as well as `across`, facing the way it goes. */
export interface CourseCondor extends HazardBase {
  readonly kind: "condor";
  readonly motion: CourseMotion & { readonly along: number };
}

/**
 * A vent in the ground that erupts on the course's clock, round and round: quiet, then a warning, its glow growing all
 * the while, then a column of lava `height` metres tall over its mouth (`position`), which is what ends the attempt
 * (`eruptionAt` in sim/flight/course.ts). Before and after that there is nothing over it to touch.
 */
export interface CourseEruption extends HazardBase {
  readonly kind: "eruption";
  readonly motion?: undefined;
  readonly height: number;
  /** How long once round takes, the warning and the time it stands in it (s), and the share of the way round it is at as the clock starts (0 to 1, from the end of an eruption). */
  readonly cycle: { readonly period: number; readonly phase: number; readonly warning: number; readonly standing: number };
}

/**
 * Ice that breaks off a wall on the course's clock, round and round as an eruption does: quiet, then a warning, the
 * cracks over it lit and powder trickling down, then a fall of blocks from `height` metres over the place it comes down
 * on (`position`). What ends the attempt is the fall where it is: its front goes down, and its tail after it
 * (`icefallAt` in sim/flight/course.ts). Its heading is toward the wall behind it, which the land's bake hangs the lip on.
 */
export interface CourseIcefall extends HazardBase {
  readonly kind: "icefall";
  readonly motion?: undefined;
  readonly height: number;
  /** As an eruption's. `standing` is from when the first of it lets go until the last has come down. */
  readonly cycle: CourseEruption["cycle"];
}

/**
 * A waterspout: a column of cloud and spray from the water (`position`) up into the cloud `height` metres over it, which
 * wanders round a circle or an ellipse that lies level, as a condor does. `radius` is how wide it is in its middle
 * reaches; how it leans and how wide it is at each height is told by `spoutAt` in sim/flight/course.ts.
 */
export interface CourseWaterspout extends HazardBase {
  readonly kind: "waterspout";
  readonly motion: CourseMotion & { readonly up: 0; readonly along: number };
  readonly height: number;
}

/** Something in the air that ends the attempt as rock does, felt as a ball of `radius` metres (an eruption, an icefall and a waterspout as upright columns): as big as it is drawn. */
/** Water thrown up by a shell that has fallen: a column that stands and sinks as an eruption's does, `radius` across its half and `height` high, on its `cycle`. */
export interface CourseSplash extends HazardBase {
  readonly kind: "splash";
  readonly motion?: undefined;
  readonly height: number;
  readonly cycle: CourseEruption["cycle"];
}
/** Flak (sim/flight/battle.ts): shells that burst in a ball of sky, on its `cycle`. In the warning tracer climbs to it from `from`. */
export interface CourseFlak extends HazardBase {
  readonly kind: "flak";
  readonly motion?: undefined;
  readonly from: Vec3Tuple;
  readonly cycle: CourseEruption["cycle"];
}
/** A ship's big guns, fired on their `cycle` along a line from `position`, their muzzles, to `to`: nothing within `radius` of that line while they fire is safe. */
export interface CourseBroadside extends HazardBase {
  readonly kind: "broadside";
  readonly motion?: undefined;
  readonly to: Vec3Tuple;
  readonly cycle: CourseEruption["cycle"];
}
/**
 * A searchlight at `position`, its beam `long` metres and `radius` wide (half) at its end. It points up by `tilt` and sweeps by
 * `sweep` to either side of its heading (radians), once there and back in `period` seconds. To be caught in it is no crash: it costs time.
 */
export interface CourseSearchlight extends HazardBase {
  readonly kind: "searchlight";
  readonly motion?: undefined;
  readonly long: number;
  readonly tilt: number;
  readonly sweep: number;
  readonly period: number;
  readonly phase: number;
}
/** A fighter that comes down on whoever is within `radius` of `position` as its warning begins, from `bearing` to the left of the way they fly (radians), and fires along a line that never moves after that (sim/flight/battle.ts). */
export interface CourseFighter extends HazardBase {
  readonly kind: "fighter";
  readonly motion?: undefined;
  readonly bearing: number;
  readonly cycle: CourseEruption["cycle"];
}
export type CourseHazard = CourseLantern | CourseKite | CourseCondor | CourseEruption | CourseIcefall | CourseWaterspout | CourseSplash | CourseFlak | CourseBroadside | CourseSearchlight | CourseFighter;

/** A course of rings taken in order against the clock, which starts at the first and stops at the last. */
export interface RingCourse extends CourseBase {
  readonly kind: "rings";
  readonly gates: readonly CourseGate[];
  /** The longest time that wins each medal, in seconds, for the plane. A slower vehicle is given more, in proportion. */
  readonly medals: { readonly gold: number; readonly silver: number; readonly bronze: number };
  /** Gold rings off the way, not in any order: each gives a surge of speed, once a run. */
  readonly boosts?: readonly CourseGate[];
  readonly winds?: readonly CourseWind[];
  /** A steady wind over the whole course, on top of its winds (m/s, in the world's axes). It carries as they do and turns nothing. */
  readonly crosswind?: Vec3Tuple;
  readonly skims?: readonly CourseSkim[];
  /** On a course with any, a crash puts the vehicle back at the last gate taken with time added, and not at the start. */
  readonly hazards?: readonly CourseHazard[];
  /** The parts a long course is in, in order: each with its name and the gate it begins after, from 0. */
  readonly acts?: readonly { readonly gate: number; readonly name: string }[];
  /** The one vehicle it is flown in, by its id, whichever the visitor had. Left out, any. */
  readonly vehicle?: string;
}

/** A course flown in a world. More kinds can join, each told apart by its `kind`. */
export type Course = RingCourse;

/** The default export of sim/worlds/<id>/index.ts. */
export type WorldFactory = () => WorldModule;

/** How a spot on the walk is lit where the world's sun and sky do not tell the whole of it (WalkToPlane.light). */
export interface WalkLight {
  /** The share of the sky's light that reaches the spot: 1 in the open, less under a mountain or a deep roof. */
  sky: number;
  /** Light that reaches the spot from every side instead, such as lit air, in linear RGB: what stands there gives off its own colour times this. */
  glow: [number, number, number];
}

/**
 * The walk to the plane, for a world whose visit starts on foot: where the walker starts, the ground
 * they can stand on, where they can get a ticket, and where the plane waits for them. The world draws
 * the place and the people in it; the simulator draws the walker and the plane, and moves them.
 */
export interface WalkToPlane {
  /** Where the walker stands at the start, feet on the ground, and which way they face (radians, as SpawnPoint's heading). */
  start: { position: Vec3Tuple; heading: number };
  /**
   * Height of the ground the walker can stand on at (x, z), or null where they may not go (a wall, a
   * railing, a drop, a person standing there). Up a flight of stairs it rises smoothly, along the line
   * of the steps' front edges, so a walker carried at this height climbs without bumping.
   */
  floor(x: number, z: number): number | null;
  /**
   * Height of the top of something standing on the floor at (x, z) that a jump can land on, where `floor` is
   * null for it: a lantern, a table, a person's head. Null where nothing stands, or where what stands there is
   * too tall to get on top of (a wall, a column, the plane). The walker takes a top for floor, as a Roblox
   * character does a part: too high to step up onto, but a jump carries them over it or onto it, and from it they
   * walk off and drop. The walk's camera and the plane's run from the gate go by `floor` alone.
   */
  top?(x: number, z: number): number | null;
  /**
   * The ticket booth's window: where it is, and how near the walker must come to be served. `prompt` is where the
   * prompt to take a ticket is drawn, as Roblox draws a ProximityPrompt over the part it is on; left out, 1.8 m above
   * `position`.
   */
  ticket: { position: Vec3Tuple; reach: number; prompt?: Vec3Tuple };
  /**
   * Where the plane waits, wheels on the ground, which way it faces, and how near the walker must come to board it.
   * `prompt` is where the prompt to board is drawn; left out, 1.6 m above `position`.
   */
  plane: { position: Vec3Tuple; heading: number; reach: number; prompt?: Vec3Tuple };
  /** Where the flight starts once the walker is aboard: the plane leaves the gate along this. */
  takeoff: SpawnPoint;
  /**
   * The sight the walk leads up to, if it is something to look up at: the middle of the gate's opening. The
   * visit's first view is tilted to have it in the picture; after that the view is the visitor's to turn.
   */
  landmark?: Vec3Tuple;
  /**
   * Built things the view should not look out from inside of, or see straight through: a booth, a pavilion's
   * roof, a thick wall. The walk's camera comes in closer to the walker rather than pass into one. The walker is
   * kept out of them by `floor`, not by these; rock is in the world's collision field and needs no box.
   */
  solids?: readonly SolidBox[];
  /**
   * The clear height above what the walker would stand on at (x, z), in metres: the floor, or the top of what
   * stands on it (`top`). Given where something hangs over it: a roof, an awning, a lintel. Null under the open
   * sky. A jump stops there instead of going through it.
   */
  headroom?(x: number, z: number): number | null;
  /**
   * The height of the top of a low wall at (x, z), in metres: a balustrade, the wall beside a flight of stairs. Null
   * where there is none, at the open edge of a floor too. The walker is kept off it by `floor`; what the walker
   * throws (a paper plane, sim/walk/paperPlane.ts) strikes it lower down and passes over it higher up. Left out,
   * what is thrown passes over every edge of the floor.
   */
  walls?(x: number, z: number): number | null;
  /**
   * The height of the ground at (x, z) round the walk, where `floor` and `top` are null: what something thrown over a
   * wall or off the floor's edge comes down on, such as the cleared slope either side of a flight of stairs. The
   * world's collision field is made for the flight, which it must keep clear of rock and trees, so it may put them
   * some metres nearer than they are (the forest in blocks that reach out over a clearing): near the walk that is too
   * coarse for a paper plane to come down on. Where this gives a height, what the walker throws comes down there and
   * asks the collision field only 12 m above it, so give one only where nothing nearer stands that it should strike:
   * not under trees, nor at the foot of a cliff. Null elsewhere. Left out, the collision field is asked everywhere
   * off the floor.
   */
  ground?(x: number, z: number): number | null;
  /**
   * How what stands or passes at (x, y, z) is lit, where the sun and the sky are not all there is to it: in a
   * passage under a mountain, say, that the sky hardly reaches and lit air fills. The walker is lit by it, and so
   * are the plane waiting at the gate and any vehicle flown through, so it must say the sun and the sky are the
   * whole of it (sky 1, no glow) wherever else (x, y, z) may be, the air included. Writes into `out` and returns
   * it. Left out, everything takes the world's lights as they are everywhere.
   */
  light?(x: number, y: number, z: number, out: WalkLight): WalkLight;
  /**
   * The people about the walk who have something to say to a walker who comes near, said in a bubble over their
   * heads as Roblox's characters chat. Left out, nobody says anything.
   */
  voices?: readonly WalkVoice[];
  /**
   * Red light, green light (sim/walk/redLight.ts), where someone's dialog starts a round (WalkDialogChoice.starts):
   * `finish` is the height of the ground the walker must get up to, metres. While a round runs the walk says how far
   * round its watcher has turned as `userData.redLight` on the walker's figure (0 with their back turned, 1
   * looking), for the world to turn whoever watches. Left out, no round can start.
   */
  redLight?: { finish: number };
  /**
   * An incense burner on the way, where the walker may offer incense as visitors to a temple in China do, planting
   * three lit sticks in its ash: `prompt` is where the prompt to offer is drawn, over the burner, as Roblox draws a
   * ProximityPrompt over the part it is on; `light()` plants three burning sticks there, which send up smoke of their
   * own and burn down over a few minutes, and may be called again while earlier ones still burn. Left out, there is
   * no burner to offer at.
   */
  incense?: { prompt: Vec3Tuple; light(): void };
  /**
   * Spots about the walk where something is hidden for the visitor to find, as in Roblox's "Find the..." games: the
   * walk hangs a red envelope at each, turning slowly, and the walker takes it by touching it. Left out, nothing is
   * hidden.
   */
  hidingSpots?: readonly WalkHidingSpot[];
  /**
   * How the air moves at (x, y, z) at `time` (the world's clock, seconds, as WorldModule.update is given it), for
   * what the walker flies on it, such as a kite: its velocity, metres a second in world space, written into `out` and
   * returned. Its gusts should be those that the world's own things move in (ribbons, smoke, leaves), so that what
   * the walker flies tugs as they lift. Left out, the walk flies things in a steady breeze of its own.
   */
  breeze?(x: number, y: number, z: number, time: number, out: WalkBreeze): WalkBreeze;
  /**
   * Seats about the walk, as Roblox's Seat parts are: a walker who touches one, walking into it or coming down on it
   * in a jump, sits on it, facing the way it faces, until a jump gets them up again, and then it lets them be for a
   * few seconds. Each holds one sitter. The world keeps the walker out of what a seat stands on and in, by `floor`,
   * as it does anything else standing on the floor, and may give a seat's top as a `top`, so that a walker who jumps
   * up out of it lands back on it standing. Left out, there is nowhere to sit.
   */
  seats?: readonly WalkSeat[];
}

/** Somewhere about the walk to sit (WalkToPlane.seats). */
export interface WalkSeat {
  /** The middle of the seat's top, where the sitter rests (m, world space): their feet are put here. */
  position: Vec3Tuple;
  /** Which way someone sitting there faces (radians, as SpawnPoint's heading). */
  heading: number;
  /**
   * Half the seat's size across and from front to back (m), about `position` and turned with `heading`: the
   * walker touches the seat, and sits, where their body comes within a few centimetres of that rectangle, no higher
   * than its top.
   */
  halfWidth: number;
  halfDepth: number;
}

/** The air's velocity at a spot on the walk (WalkToPlane.breeze), metres a second, world space. */
export interface WalkBreeze {
  x: number;
  y: number;
  z: number;
}

/** A spot about the walk where something is hidden for the visitor to find (WalkToPlane.hidingSpots). */
export interface WalkHidingSpot {
  /**
   * The middle of what hangs there (m, world space): about 0.7 m above the floor or the top of what stands under
   * it, clear of anything solid, and within a touch of somewhere the walker can stand or jump onto.
   */
  position: Vec3Tuple;
  /** Where it is, in a few words, as it is named when found: "On a stone lantern", "Behind the ticket booth". */
  name: string;
}

/** Someone about the walk with something to say to a walker who comes near (WalkToPlane.voices). */
export interface WalkVoice {
  /** The top of their head (m, world space): the bubble's tail points down at it from a little above. */
  head: Vec3Tuple;
  /** What they say as the walker comes near: a line each time, in turn. Short, so a bubble holds it on a line or two. */
  lines: readonly string[];
  /** What they say instead once the walker has their ticket, and straight away if they are near as it is taken. Left out, `lines`. */
  ticketLines?: readonly string[];
  /** How near the walker must come, along the ground (m). Left out, a few metres. */
  reach?: number;
  /** How long after the walker comes near they speak (s), so that one of two can answer the other. Left out, at once. */
  after?: number;
  /**
   * A conversation the walker can have with them, as with Roblox's NPC Dialog (sim/walk/talk.ts): a bubble over
   * their head shows there is one, and the walker starts it from near enough. Left out, they only say their lines.
   */
  dialog?: WalkDialog;
}

/**
 * A conversation with someone about the walk (WalkVoice.dialog), as Roblox's Dialog: they open with `prompt`, the
 * walker picks what to say back from `choices`, they answer it, and so on until the walker says goodbye, a choice
 * leads nowhere further, or the walker walks away.
 */
export interface WalkDialog {
  /** Who they are, as the page tells a screen reader there is someone to talk to: "Talk to the ticket seller". Left out, it says "Talk". */
  name?: string;
  /** What they open with (Roblox's InitialPrompt). Short, so a bubble holds it on a line or two. */
  prompt: string;
  /** What the walker may say first: four at most, as Roblox shows them, with the goodbye after them. */
  choices: readonly WalkDialogChoice[];
  /** What the last choice says, which ends the conversation (Roblox's GoodbyeDialog). Left out, "Goodbye!". */
  goodbye?: string;
  /** What the bubble over their head shows (Roblox's DialogPurpose): a question mark (help, the default), an exclamation mark (a quest) or a dollar sign (a shop). */
  purpose?: "help" | "quest" | "shop";
  /** The colour of that bubble and of the walker's choices (Roblox's DialogTone): blue (neutral, the default), green (friendly) or red (enemy). */
  tone?: "neutral" | "friendly" | "enemy";
}

/** One thing the walker may say in a conversation (Roblox's DialogChoice), and what it leads to. */
export interface WalkDialogChoice {
  /** What the walker says (UserDialog). */
  say: string;
  /** What they answer (ResponseDialog). */
  answer: string;
  /** What the walker may say next, four at most. Left out or empty, the conversation ends with the answer, as in Roblox. */
  choices?: readonly WalkDialogChoice[];
  /** What the goodbye offered with those next choices says. Left out, the goodbye offered before it (Roblox would say "Goodbye!"). */
  goodbye?: string;
  /**
   * Something the one talked with hands the walker as they answer, as a Roblox game hands a player a tool when a
   * shop's DialogChoiceSelected fires: a treat, which goes into the walker's backpack (sim/walk/treats.ts). The walker
   * carries one treat at a time; with one not yet eaten they are told to finish it first, in place of `answer`, and
   * the conversation ends there. Left out, nothing is handed over.
   */
  gives?: WalkTreat;
  /**
   * A game the one talked with starts as they answer (sim/walk/redLight.ts): a round of red light, green light,
   * which the walker wins by getting up to WalkToPlane.redLight.finish without being seen moving. Left out, none.
   */
  starts?: WalkGame;
}

/** A game someone about the walk can start (WalkDialogChoice.starts). */
export type WalkGame = "redLight";

/**
 * A treat someone about the walk can hand the walker (WalkDialogChoice.gives), as sold from a street seller's cart
 * at any scenic spot in China: a tanghulu, candied hawthorns on a bamboo stick, or a roast sweet potato.
 */
export type WalkTreat = "tanghulu" | "sweetPotato";

/** A solid thing as a box turned about the vertical: the waiting plane, a booth, a roof. */
export interface SolidBox {
  /** The box's own origin (m), and how it is turned (radians, as a heading: 0 faces north, positive turns left). */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** The box in its own frame: +X to its right, +Y up, -Z the way it faces. */
  min: Vec3Tuple;
  max: Vec3Tuple;
}

/**
 * Other ways to draw one part of a world's scenery, for the frame study (`?perf=study`) to time it by its
 * parts. A material offers them as `material.userData.studyVariants`. The study draws every mesh whose
 * material offers ways for the same part the chosen way at once (each with its own `get`, so a copy of the
 * material made for some meshes, such as one for pillars changing detail level, can keep what it adds), and
 * the time each way saves against the frame as drawn is what the part of the look it leaves out costs.
 */
export interface StudyVariants {
  /** The part's name in the study's results, such as "rock" or "ground". */
  part: string;
  /** Each way: its name, the key in the copied results, and what the study's panel calls it. */
  ways: readonly { name: string; label: string }[];
  /** This material drawn that way (made when first asked for, and kept), or undefined if it has no such way. */
  get(name: string): Material | undefined;
}
