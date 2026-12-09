import * as THREE from "three/webgpu";
import { HIDDEN_LAYER, type PassTime, type PerfReport } from "./perf";
import type { SpawnPoint, StudyVariants, Vec3Tuple } from "./types";

/**
 * A frame study the page runs by itself (`?perf=study`), so that one visit on any computer says where its frame
 * time goes, with no tools to install. It first times the screen's refresh. Then at each of a few views it measures
 * the frame as drawn, with parts of the scenery drawn other ways where the world offers them and then as drawn
 * again, with each heavy part of the scenery hidden in turn, with all of them hidden, with the opaque parts drawn
 * in one flat colour, and with half the pixels. Then it flies from the start: as drawn, with those parts drawn the
 * other ways and as drawn again, in flat colours and with half the pixels. Last, if the frame is multisampled, it
 * loads the page again without multisampling and measures the views and the flight as drawn once more. The
 * results stay on screen, with a button that copies them as text.
 *
 * The views are two of the world's camera bookmarks, seen from the air, and, where the visit starts on foot, the
 * places a visitor stands at on the walk to the plane (StudyView; sim/walk/views.ts works them out), which show
 * the gate from close by as no view from the air does. The address can ask for some of them only (`views=`), which
 * makes a short study of one place.
 *
 * What each change shows:
 * - Hiding a part: what drawing it costs, in the main view and in the sun's shadow, less what drawing whatever was
 *   behind it costs.
 * - A flat colour: what a part's shading costs, apart from its shape. The part keeps its triangles, placed the same
 *   way (the same vertex placement, the same pixels cut away while a pillar changes detail level), but each pixel
 *   is one colour with no light, shadow or noise worked out. Only opaque parts are drawn flat: a cut-out's shape
 *   is in its shading.
 * - A part drawn another way: a world's material can offer ways to draw its part that leave out one piece of its
 *   look, or work a piece out another way (StudyVariants in types.ts). The time each saves against the frame as
 *   drawn is what that piece costs. They are measured straight after the frame as drawn, so that the chip's clocks and warmth have moved as
 *   little as possible in between, and the frame as drawn is measured again after them, so that any drift shows.
 * - Half the pixels: how much of the time grows with the size of the picture.
 * - No multisampling: where triangles are about a pixel across, multisampling has a triangle shade every pixel
 *   any of its samples touches, which can multiply the shading. This needs the page loaded again: the scenery's
 *   shaders cannot be built a second time for a picture with another number of samples (three.js keeps the code of
 *   each TSL function with a layout from the first build, including the names it gave the textures it reads, and
 *   a second build may name them otherwise), so the first part's results wait in the tab's session storage.
 *
 * While it runs the picture is drawn every frame at a fixed number of pixels: the resolution governor is held
 * off, so it cannot change the size of the picture between measurements. A part is hidden by moving its meshes
 * onto a layer no camera draws, not by `visible`, which the scenery sets again every frame on some of its meshes.
 * The browser draws nothing while the tab is out of sight, so the study then waits for the tab to come back,
 * says so in its panel and in the tab's title, and takes the measurement it was on again from the start. A
 * measurement is also taken again if one frame took far longer than the rest (a shader being compiled, say), or
 * if no frames came, since neither says how fast the view draws.
 */

/** What the study needs from the simulator. */
export interface StudySubject {
  scene: THREE.Scene;
  host: HTMLElement;
  /** The world's camera bookmarks, by name. */
  views(): string[];
  /** The views a visitor on foot has (StudyView), by name: none where the visit does not start on foot. */
  standing(): string[];
  /** The views the address asks for (`views=`, with "flight" for the flying), or null for the usual ones. */
  asked(): readonly string[] | null;
  /** Puts the camera at a bookmark or at one of the views on foot. */
  goto(view: string): void;
  /** Where a flight starts, for the flying measurement. */
  spawn(): SpawnPoint;
  /** Puts the camera anywhere. */
  place(position: Vec3Tuple, target: Vec3Tuple, fov: number): void;
  /** Lets the world's clock run (fading between detail levels, drifting mist), or stops it. */
  run(on: boolean): void;
  /** While on, every frame is drawn, paused or not, and the governor leaves the pixel ratio alone. */
  hold(on: boolean): void;
  /** While on, nothing is drawn, though the browser still asks for frames: they then come at the screen's pace. */
  idle(on: boolean): void;
  /** Whether the frame is drawn with multisampling. */
  multisampled(): boolean;
  /** Draws with this pixel ratio, or as usual again with null. */
  setPixelRatio(ratio: number | null): void;
  pixelRatio(): number;
  /** Where the frames' time went since `resetReport`. */
  report(): PerfReport;
  resetReport(): void;
  /** Graphics API, chip, quality and size, for the heading. */
  describe(): string;
  disposed(): boolean;
}

/**
 * A view the study measures that is not one of the world's camera bookmarks: where a visitor on foot stands and
 * looks. Whoever knows such views offers them to the simulator (Sim.offerStudyViews).
 */
export interface StudyView {
  /** Its name in the results and in the address (`views=`). */
  name: string;
  /**
   * Where the camera stands and looks, in a picture `aspect` times as wide as it is tall, and from how near it
   * draws (m) if that is not the world's own setting: a view on foot draws from much nearer than one from the air.
   */
  pose(aspect: number): { position: Vec3Tuple; target: Vec3Tuple; fov: number; near?: number };
}

interface Part {
  label: string;
  /** The names its meshes carry: "=" asks for the exact name, otherwise any name containing it. */
  match: readonly string[];
  /** Opaque, so it can be drawn in a flat colour with the same shape. */
  opaque?: boolean;
}

/**
 * The heavy parts of the scenery, by the names their meshes carry. The rock includes the mountain the gate goes
 * through. The gate's stonework is its paving, steps, walls, railings, timber and roofs; the shadows drawn on its
 * paving and its sign are left in every measurement, being a few triangles. The gate's materials also offer
 * ways of their own (StudyVariants): the stonework flat and the people left out, which are measured twice over
 * then, and the air in the passage without its glow.
 */
const PARTS: readonly Part[] = [
  { label: "ground", match: ["=ground"], opaque: true },
  { label: "rock", match: ["rock_"], opaque: true },
  { label: "pillar plants", match: ["canopy_"], opaque: true },
  { label: "leaf cards", match: ["=leaf-cards"] },
  { label: "rock leaf cards", match: ["=rock-leaf-cards"] },
  { label: "tree crowns", match: ["crowns-"], opaque: true },
  { label: "crown sprays", match: ["crown-sprays"] },
  {
    label: "gate stonework",
    match: ["=gate-paving", "=gate-steps", "=gate-walls", "=gate-rails", "=gate-timber", "=gate-roofs"],
    opaque: true,
  },
  { label: "gate people", match: ["=gate-people"] },
];

/**
 * Whether a part is only seen from close by, on foot. The gate's are, and they all carry its name. From the air
 * and in flight they are out of sight and cost nothing worth timing, so they are measured from the views on foot
 * alone, whether the part is one of PARTS or one a material offers ways for.
 */
const onFootOnly = (part: string) => part.startsWith("gate");

/** What a material can carry for the study: other ways to draw it. */
interface VariantData {
  studyVariants?: StudyVariants;
}

/** The other ways a material offers to be drawn, if any. */
function variantsOf(material: THREE.Material): StudyVariants | null {
  const data = material.userData as VariantData;
  return data.studyVariants && typeof data.studyVariants.get === "function" ? data.studyVariants : null;
}

/** One way to draw one part, as measured: the part, the way's name and label. */
interface Way {
  part: string;
  name: string;
  label: string;
}

/** A measurement of a part drawn another way. */
interface MeasuredWay extends Way {
  report: PerfReport;
}

/** Bookmarks measured, when the world has them: a wide view from the air and a low one among the pillars. */
const PREFERRED_VIEWS = ["photo", "among"];
/** What the address calls the flying measurement, to ask for it among the views (`views=`). */
const FLIGHT_VIEW = "flight";

/** How long to let the picture settle after a change (ms), and how long to measure (ms). */
const SETTLE = 1500;
const MEASURE = 2500;
/** After moving to a view the first frames are slow. */
const FIRST_SETTLE = 4000;
/** A measurement goes on past MEASURE until it has this many frames, up to MEASURE_MAX (ms). */
const MIN_FRAMES = 30;
const MEASURE_MAX = 12000;
/** A measurement is taken this many times at most while a frame stalls or none come. Time out of sight does not count. */
const ATTEMPTS = 3;
/**
 * The flying measurement: the camera leaves the spawn point along its heading at the plane's cruise speed and
 * field of view (sim/flight/profile.ts), with the world's clock running, so that what only happens in flight
 * is counted too: pillars changing detail level, leaves filled in as pillars come near, the crowns' lists.
 */
const FLIGHT_SPEED = 50;
const FLIGHT_FOV = 62;
const FLIGHT_SETTLE = 2000;
const FLIGHT_MEASURE = 8000;
/** The flat colour: a mid grey-green, so that the mist and glow over it do about the same work as over the scenery. */
const FLAT_COLOR = 0x6b7466;
/** Frames timed while nothing is drawn, for the screen's refresh. */
const REFRESH_FRAMES = 60;
/** Where the first part's results wait while the page loads again without multisampling, and for how long (ms) they are good. */
const SAVED_KEY = "sim-perf-study";
const SAVED_FOR = 15 * 60 * 1000;
/** About how long the page takes to load again (s), for the time the study gives. */
const RELOAD_SECONDS = 15;

interface Measured {
  label: string;
  report: PerfReport;
}

interface ViewResult {
  view: string;
  base: PerfReport;
  hidden: Measured[];
  /** With every part hidden at once: what the rest of the frame costs (the sky, the mist, the glow, the output). */
  bare: PerfReport | null;
  /** With one opaque part, then all of them, in a flat colour. */
  flat: Measured[];
  allFlat: PerfReport | null;
  halfPixels: PerfReport | null;
  /** With each part drawn each other way it offers, then as drawn again. */
  ways: MeasuredWay[];
  again: PerfReport | null;
}

interface FlightResult {
  asDrawn: PerfReport;
  flat: PerfReport | null;
  halfPixels: PerfReport | null;
  ways: MeasuredWay[];
  again: PerfReport | null;
}

/** A measurement in a few numbers, as the copied results give it. */
type Brief = ReturnType<typeof brief>;

/** The first part's results, kept while the page loads again without multisampling. */
interface SavedStudy {
  at: number;
  /** The address the study was opened at, to go back to at the end. */
  href: string;
  steps: number;
  lines: string[];
  raw: Record<string, unknown> & {
    views: { view: string; base: Brief }[];
    flight: {
      asDrawn: Brief;
      flat: Brief | null;
      halfPixels: Brief | null;
      variants: Record<string, Record<string, Brief>>;
      asDrawnAgain: Brief | null;
    } | null;
  };
}

/** One measurement: what it is, how long to let it settle and measure, and what to start and stop around it. */
interface Plan {
  what: string;
  settle?: number;
  length?: number;
  /** Whether one far longer frame makes it worth taking again. Hitches are part of what flying costs. */
  steadyOnly?: boolean;
  begin?: () => void;
  end?: () => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** The time of the browser's next frame. Out of sight it comes once the tab is back. */
const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

/** Resolves once the tab is in sight. */
function visibleAgain(): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", check);
      resolve();
    };
    document.addEventListener("visibilitychange", check);
    check();
  });
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Whether the graphics chip timed the frames of a measurement. */
function chipTimed(report: PerfReport): boolean {
  return report.gpuTimed && report.gpuFrames > 0;
}

/** The time of a frame as the study counts it: the graphics chip's when it is timed, else the time between frames. */
function frameCost(report: PerfReport): number {
  return chipTimed(report) ? report.gpuMs : report.frameMedianMs;
}

/** A frame far longer than the rest: the measurement says more about a stall than about the view. */
function stalled(report: PerfReport): boolean {
  return report.frameMaxMs > 500 && report.frameMaxMs > 4 * report.frameMedianMs;
}

/** Sorts render passes into the parts of the frame a reader knows. */
function passGroup(pass: PassTime): string {
  const name = pass.name;
  if (name.startsWith("scene")) return "scene";
  if (name.startsWith("shadow")) return name.replace("shadow DirectionalLight", "shadow");
  if (name.startsWith("RTT")) return "mist";
  if (name.startsWith("Bloom")) return "bloom";
  if (name.startsWith("RenderPipeline")) return "output";
  return "other";
}

/** Each group's milliseconds a frame, slowest first. */
function passGroups(report: PerfReport): [string, number][] {
  const groups = new Map<string, number>();
  for (const pass of report.passes) {
    const group = passGroup(pass);
    groups.set(group, (groups.get(group) ?? 0) + pass.ms);
  }
  return [...groups].sort((a, b) => b[1] - a[1]);
}

function passSummary(report: PerfReport): string {
  if (!chipTimed(report)) return "no graphics chip timings here";
  return passGroups(report)
    .map(([group, ms]) => `${group} ${ms.toFixed(1)}`)
    .join(", ");
}

function passTime(report: PerfReport, group: string): number {
  return passGroups(report).find(([name]) => name === group)?.[1] ?? 0;
}

/** A measurement's frame time, or why there is none. */
function cost(report: PerfReport | null): string {
  if (!report || report.frames === 0) return "not measured (no frames)";
  return frameCost(report).toFixed(1) + (stalled(report) ? " (unsteady)" : "");
}

/** What a change saved against the frame as drawn, or why there is no number. */
function saving(base: PerfReport, report: PerfReport | null): string {
  if (!report || report.frames === 0) return "not measured (no frames)";
  if (chipTimed(base) !== chipTimed(report)) return "not measured (no chip timings)";
  return (frameCost(base) - frameCost(report)).toFixed(1) + (stalled(report) ? " (unsteady)" : "");
}

/** How fast frames came and what the graphics chip and main thread spent on each. */
function rateLine(report: PerfReport): string {
  const between = report.frameMedianMs;
  return (
    `${(1000 / between).toFixed(0)} fps (${between.toFixed(1)} ms between frames, 9 in 10 under ${report.frameP90Ms.toFixed(0)}, ` +
    `longest ${report.frameMaxMs.toFixed(0)}), ` +
    (chipTimed(report) ? `graphics chip ${report.gpuMs.toFixed(1)} ms a frame` : "no graphics chip timings here") +
    `, main thread ${report.cpuMs.toFixed(1)} ms${stalled(report) ? " (unsteady)" : ""}`
  );
}

function viewLines(result: ViewResult): string[] {
  const { base } = result;
  if (base.frames === 0) {
    // Without the frame as drawn there is nothing to take the others from: their own times, then.
    const steps = [
      ...result.hidden.map(({ label, report }) => `without the ${label} ${cost(report)}`),
      `without any of them ${cost(result.bare)}`,
      ...result.flat.map(({ label, report }) => `${label} flat ${cost(report)}`),
      `all flat ${cost(result.allFlat)}`,
      `half the pixels ${cost(result.halfPixels)}`,
      ...result.ways.map((way) => `${way.part}: ${way.label} ${cost(way.report)}`),
      ...(result.again ? [`as drawn again ${cost(result.again)}`] : []),
    ];
    return [`${result.view}: no frames as drawn; each step's own time: ${steps.join(", ")}`];
  }
  const lines = [`${result.view}: ${rateLine(base)}`];
  if (chipTimed(base)) lines.push(`  passes: ${passSummary(base)}`);
  lines.push(...waysLines(base, result.ways, result.again));
  const hidden = result.hidden.map(({ label, report }) => `${label} ${saving(base, report)}`);
  if (result.bare) hidden.push(`all of them ${saving(base, result.bare)}`);
  if (hidden.length > 0) lines.push(`  saved by hiding: ${hidden.join(", ")}`);
  const flat = result.flat.map(({ label, report }) => `${label} ${saving(base, report)}`);
  if (result.allFlat) flat.push(`all ${result.flat.length} ${saving(base, result.allFlat)}`);
  if (flat.length > 0) lines.push(`  saved by one flat colour (same shapes, no shading): ${flat.join(", ")}`);
  if (result.halfPixels) lines.push(`  with half the pixels: ${cost(result.halfPixels)}`);
  return lines;
}

function flightLines(flight: FlightResult): string[] {
  const report = flight.asDrawn;
  if (report.frames === 0) return ["flying: no frames were drawn while measuring"];
  const lines = [`flying from the start at ${FLIGHT_SPEED} m/s: ${rateLine(report)}`];
  if (chipTimed(report)) lines.push(`  passes: ${passSummary(report)}`);
  lines.push(...waysLines(report, flight.ways, flight.again));
  if (flight.flat) {
    const scene = flight.flat.frames > 0 && chipTimed(flight.flat) ? ` (scene ${passTime(flight.flat, "scene").toFixed(1)})` : "";
    lines.push(`  in one flat colour (same shapes, no shading): ${cost(flight.flat)}${scene}`);
  }
  if (flight.halfPixels) lines.push(`  with half the pixels: ${cost(flight.halfPixels)}`);
  return lines;
}

/** What drawing each part each other way saved against the frame as drawn (below 0, that way costs more), and the frame as drawn again. */
function waysLines(base: PerfReport, ways: readonly MeasuredWay[], again: PerfReport | null): string[] {
  const lines: string[] = [];
  const parts = [...new Set(ways.map((way) => way.part))];
  for (const part of parts) {
    const savings = ways.filter((way) => way.part === part).map((way) => `${way.label} ${saving(base, way.report)}`);
    lines.push(`  saved by drawing the ${part} another way (below 0 costs more): ${savings.join(", ")}`);
  }
  if (again) lines.push(`  as drawn again after those: ${cost(again)}`);
  return lines;
}

/** Each part's ways as measured, for the copied results: part, then way, then the measurement. */
function waysBrief(ways: readonly MeasuredWay[]): Record<string, Record<string, Brief>> {
  const out: Record<string, Record<string, Brief>> = {};
  for (const way of ways) (out[way.part] ??= {})[way.name] = brief(way.report);
  return out;
}

/** One measurement without multisampling against the same one with it, from the first part. */
function withoutLine(what: string, report: PerfReport | null, before: Brief | undefined): string {
  if (!report || report.frames === 0) return `  ${what}: not measured (no frames)`;
  if (!chipTimed(report)) return `  ${what}: ${rateLine(report)}`;
  const was = before && before.frames > 0 && before.gpuFrames > 0 ? before : null;
  const scene = passTime(report, "scene");
  const sceneWas = was?.passes.scene;
  return (
    `  ${what}: graphics chip ${report.gpuMs.toFixed(1)} ms a frame${was ? ` (with it ${was.gpuMs.toFixed(1)})` : ""}, ` +
    `scene pass ${scene.toFixed(1)}${sceneWas !== undefined ? ` (with it ${sceneWas.toFixed(1)})` : ""}; passes: ${passSummary(report)}; ` +
    `${(1000 / report.frameMedianMs).toFixed(0)} fps`
  );
}

/** A measurement in a few numbers, for the copied results. */
function brief(report: PerfReport) {
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    gpuMs: round(report.gpuMs),
    passes: Object.fromEntries(passGroups(report).map(([group, ms]) => [group, round(ms)])) as Record<string, number>,
    frameMedianMs: round(report.frameMedianMs),
    frameMeanMs: round(report.frameMs),
    frameP90Ms: round(report.frameP90Ms),
    frameMaxMs: round(report.frameMaxMs),
    frames: report.frames,
    gpuFrames: report.gpuFrames,
    cpuMs: round(report.cpuMs),
  };
}

const briefOf = (report: PerfReport | null) => (report ? brief(report) : null);

/** The first part's results, if the page was loaded again for the second part a short while ago. */
function readSaved(): SavedStudy | null {
  try {
    const text = sessionStorage.getItem(SAVED_KEY);
    if (!text) return null;
    const saved = JSON.parse(text) as SavedStudy;
    return Date.now() - saved.at < SAVED_FOR ? saved : null;
  } catch {
    return null;
  }
}

function forgetSaved(): void {
  try {
    sessionStorage.removeItem(SAVED_KEY);
  } catch {
    // Without session storage there is nothing to forget.
  }
}

/** Runs the study and shows its results. Returns once the results are on screen (or the simulator is gone). */
export async function runPerfStudy(subject: StudySubject): Promise<void> {
  const saved = readSaved();
  forgetSaved();
  const second = saved !== null && !subject.multisampled();
  const panel = createPanel(subject.host);
  // Full size from the start, whatever the governor had done before.
  subject.hold(true);
  const fullRatio = subject.pixelRatio();
  subject.setPixelRatio(fullRatio);
  const heading = `Frame study: ${subject.describe()}`;
  // The usual views: two of the world's bookmarks, then where a visitor on foot stands, then the flying.
  const bookmarks = subject.views();
  const standing = subject.standing();
  const usual = PREFERRED_VIEWS.filter((view) => bookmarks.includes(view));
  if (usual.length === 0) usual.push(...bookmarks.slice(0, 2));
  usual.push(...standing);
  // The address may ask for some only: any bookmark or view on foot by name, and "flight" for the flying. Names
  // this world does not have are left out and said so in the results; with none left, the usual ones are measured.
  const asked = [...new Set(subject.asked() ?? [])];
  const known = asked.filter((name) => name === FLIGHT_VIEW || bookmarks.includes(name) || standing.includes(name));
  const unknown = asked.filter((name) => !known.includes(name));
  const chosen = known.length > 0;
  const views = chosen ? known.filter((name) => name !== FLIGHT_VIEW) : usual;
  const flies = chosen ? known.includes(FLIGHT_VIEW) : true;
  // The other ways the scenery's parts offer to be drawn, in the order first met, each way once.
  const ways: Way[] = [];
  subject.scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const offer = variantsOf(mesh.material);
    if (!offer) return;
    for (const { name, label } of offer.ways) {
      if (!ways.some((way) => way.part === offer.part && way.name === name)) ways.push({ part: offer.part, name, label });
    }
  });
  // What is measured from a view on foot is everything; from the air and in flight, all but the parts only seen on foot.
  const onFoot = (view: string) => standing.includes(view);
  const partsAt = (foot: boolean) => (foot ? PARTS : PARTS.filter((part) => !onFootOnly(part.label)));
  const waysAt = (foot: boolean) => (foot ? ways : ways.filter((way) => !onFootOnly(way.part)));
  // With any ways, the frame as drawn is measured again after them.
  const waySteps = (foot: boolean) => (waysAt(foot).length > 0 ? waysAt(foot).length + 1 : 0);
  // A view: as drawn, each part each other way and as drawn again, each part hidden, all hidden, each opaque part
  // flat, all flat, half the pixels.
  const stepsAt = (foot: boolean) => {
    const parts = partsAt(foot);
    return 1 + waySteps(foot) + parts.length + 1 + parts.filter((part) => part.opaque).length + 1 + 1;
  };
  // The flight: as drawn, each other way and as drawn again, flat, half the pixels.
  const flightSteps = flies ? 3 + waySteps(false) : 0;
  const firstSteps = views.reduce((sum, view) => sum + stepsAt(onFoot(view)), 0) + flightSteps;
  const secondSteps = views.length + (flies ? 1 : 0);
  const reloads = subject.multisampled();
  const steps = second ? saved.steps : firstSteps + (reloads ? secondSteps : 0);
  const secondSeconds = (views.length * (FIRST_SETTLE + MEASURE) + (flies ? FLIGHT_SETTLE + FLIGHT_MEASURE : 0)) / 1000;
  // The first time a way is drawn it settles for longer, while its shaders are built (see `built` below).
  const counted = new Set<Way>();
  let building = 0;
  for (const view of views) {
    for (const way of waysAt(onFoot(view))) {
      if (!counted.has(way)) building += FIRST_SETTLE - SETTLE;
      counted.add(way);
    }
  }
  if (flies) building += waysAt(false).filter((way) => !counted.has(way)).length * (FIRST_SETTLE - FLIGHT_SETTLE);
  const viewsTime = views.reduce((sum, view) => sum + stepsAt(onFoot(view)) * (SETTLE + MEASURE) + FIRST_SETTLE - SETTLE, 0);
  const seconds = second
    ? secondSeconds
    : (viewsTime + building + flightSteps * (FLIGHT_SETTLE + FLIGHT_MEASURE)) / 1000 + (reloads ? RELOAD_SECONDS + secondSeconds : 0);
  const minutes = Math.max(1, Math.round(seconds / 60));
  let step = second ? firstSteps : 0;

  // Out of sight, the browser stops drawing the tab. Each time it goes out of sight is counted, so that a
  // measurement it went out of sight during is taken again, even if it is back by the time anyone looks.
  let hides = 0;
  const onVisibility = () => {
    if (document.hidden) hides++;
  };
  document.addEventListener("visibilitychange", onVisibility);

  /** Waits `ms`; false if the tab went out of sight meanwhile. */
  const waitInSight = async (ms: number): Promise<boolean> => {
    const before = hides;
    const until = performance.now() + ms;
    for (;;) {
      const left = until - performance.now();
      if (left <= 0 || subject.disposed()) return true;
      await sleep(Math.min(250, left));
      if (hides !== before || document.hidden) return false;
    }
  };

  /** Until the tab is in sight and the browser draws it again; says so meanwhile. */
  const backInSight = async (): Promise<void> => {
    if (!document.hidden) return;
    panel.show([
      heading,
      `Paused at step ${step} of ${steps}: the browser draws nothing while this tab is out of sight.`,
      "It carries on by itself once the tab is back in front.",
    ]);
    document.title = "Frame study paused";
    while (!subject.disposed()) {
      await visibleAgain();
      await nextFrame();
      await nextFrame();
      if (!document.hidden) return;
    }
  };

  const measure = async (plan: Plan): Promise<PerfReport | null> => {
    step++;
    const { what, settle = SETTLE, length = MEASURE, steadyOnly = true } = plan;
    let again = "";
    for (let attempt = 1; ; ) {
      await backInSight();
      if (subject.disposed()) return null;
      panel.show([
        heading,
        `Measuring, step ${step} of ${steps}: ${what}${again}.`,
        `Please keep this tab in front. The whole study takes about ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      ]);
      document.title = `Frame study ${step}/${steps}`;
      plan.begin?.();
      let report: PerfReport | null = null;
      let inSight = await waitInSight(settle);
      if (inSight && !subject.disposed()) {
        subject.resetReport();
        const begun = performance.now();
        for (;;) {
          inSight = await waitInSight(250);
          if (!inSight || subject.disposed()) break;
          const current = subject.report();
          const elapsed = performance.now() - begun;
          const enough = current.frames >= MIN_FRAMES && (!current.gpuTimed || current.gpuFrames >= MIN_FRAMES / 2);
          if ((elapsed >= length && enough) || elapsed >= Math.max(length, MEASURE_MAX)) {
            report = current;
            break;
          }
        }
      }
      plan.end?.();
      if (subject.disposed()) return null;
      if (!inSight || !report) {
        // Not the view's fault: taken again, and not counted as an attempt.
        again = " (again: the tab was out of sight)";
        continue;
      }
      if ((report.frames > 0 && !(steadyOnly && stalled(report))) || attempt >= ATTEMPTS) return report;
      attempt++;
      again = report.frames === 0 ? " (again: no frames came)" : " (again: a frame stalled)";
    }
  };

  /** Measures with a change in place, then undoes it. Skipped (undefined) when the change found nothing to change. */
  const measureWith = async (undo: (() => void) | null, plan: Plan): Promise<PerfReport | null | undefined> => {
    if (!undo) {
      step++;
      return undefined;
    }
    try {
      return await measure(plan);
    } finally {
      undo();
    }
  };

  /** The time between the screen's refreshes (ms): the pace of the browser's frames while nothing is drawn. */
  const timeRefresh = async (): Promise<number> => {
    for (;;) {
      await backInSight();
      if (subject.disposed()) return 0;
      panel.show([heading, "Timing the screen's refresh."]);
      const before = hides;
      const times: number[] = [];
      subject.idle(true);
      try {
        // The last drawn frame first finishes.
        await sleep(250);
        while (times.length <= REFRESH_FRAMES && hides === before && !subject.disposed()) times.push(await nextFrame());
      } finally {
        subject.idle(false);
      }
      if (hides === before || subject.disposed()) return median(times.slice(1).map((time, index) => time - times[index]));
    }
  };

  const named = (object: THREE.Object3D, matches: readonly string[]) =>
    matches.some((match) => (match.startsWith("=") ? object.name === match.slice(1) : object.name.includes(match)));

  /** Moves every mesh of the parts matching `matches` onto the hidden layer; returns how to put them back, or null if none matched. */
  const hide = (matches: readonly string[]): (() => void) | null => {
    const layers = new Map<THREE.Object3D, number>();
    subject.scene.traverse((object) => {
      if (!named(object, matches)) return;
      object.traverse((part) => {
        if (layers.has(part)) return;
        layers.set(part, part.layers.mask);
        part.layers.set(HIDDEN_LAYER);
      });
    });
    if (layers.size === 0) return null;
    return () => {
      for (const [part, mask] of layers) part.layers.mask = mask;
    };
  };

  /** Flat copies of the scenery's materials, one for each, made when first needed. */
  const flats = new Map<THREE.Material, THREE.Material>();
  const flatOf = (material: THREE.Material): THREE.Material => {
    let flat = flats.get(material);
    if (!flat) {
      const source = material as THREE.NodeMaterial;
      const plain = new THREE.MeshBasicNodeMaterial({ color: FLAT_COLOR });
      plain.name = `${source.name || source.type} (flat)`;
      // The same shape: the vertices placed the same way, and the same pixels cut away while a pillar changes detail level.
      plain.positionNode = source.positionNode ?? null;
      plain.maskNode = source.maskNode ?? null;
      plain.side = source.side;
      plain.depthTest = source.depthTest;
      plain.depthWrite = source.depthWrite;
      flat = plain;
      flats.set(material, flat);
    }
    return flat;
  };

  /** Draws every mesh of the parts matching `matches` in the flat colour; returns how to put their materials back, or null if none matched. */
  const flatten = (matches: readonly string[]): (() => void) | null => {
    const materials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    subject.scene.traverse((object) => {
      if (!named(object, matches)) return;
      object.traverse((part) => {
        const mesh = part as THREE.Mesh;
        if (!mesh.isMesh || materials.has(mesh)) return;
        materials.set(mesh, mesh.material);
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(flatOf) : flatOf(mesh.material);
      });
    });
    if (materials.size === 0) return null;
    return () => {
      for (const [mesh, material] of materials) mesh.material = material;
    };
  };

  /** Draws a part the given way on every mesh whose material offers it; returns how to put the materials back, or null if none does. */
  const drawnAs = (way: Way): (() => void) | null => {
    const materials = new Map<THREE.Mesh, THREE.Material>();
    subject.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const offer = variantsOf(mesh.material);
      if (!offer || offer.part !== way.part) return;
      const other = offer.get(way.name);
      if (!other) return;
      materials.set(mesh, mesh.material);
      mesh.material = other;
    });
    if (materials.size === 0) return null;
    return () => {
      for (const [mesh, material] of materials) mesh.material = material;
    };
  };

  const halfPixels = (): (() => void) => {
    subject.setPixelRatio(fullRatio * Math.SQRT1_2);
    return () => subject.setPixelRatio(fullRatio);
  };

  /**
   * Flies the camera from the spawn point, from the start of each attempt's settling to the end of its measurement.
   * It settles for `settle` ms first: longer where shaders are built meanwhile.
   */
  const flightPlan = (what: string, settle = FLIGHT_SETTLE): Plan => {
    const { position, heading: bearing } = subject.spawn();
    const forward = [-Math.sin(bearing), -Math.cos(bearing)];
    let flying = false;
    let begun = 0;
    const move = () => {
      if (!flying || subject.disposed()) return;
      const along = ((performance.now() - begun) / 1000) * FLIGHT_SPEED;
      const x = position[0] + forward[0] * along;
      const z = position[2] + forward[1] * along;
      subject.place([x, position[1], z], [x + forward[0] * 100, position[1] - 12, z + forward[1] * 100], FLIGHT_FOV);
      requestAnimationFrame(move);
    };
    return {
      what,
      settle,
      length: FLIGHT_MEASURE,
      steadyOnly: false,
      begin: () => {
        begun = performance.now();
        flying = true;
        subject.run(true);
        move();
      },
      end: () => {
        flying = false;
        subject.run(false);
      },
    };
  };

  /** The second part: the views and the flight as drawn, on a page loaded without multisampling. */
  const secondPart = async (first: SavedStudy): Promise<string[] | null> => {
    const lines = ["without multisampling (the page loaded again with aa=0), against the same with it:"];
    const reports: Record<string, Brief | null> = {};
    for (const view of views) {
      subject.goto(view);
      const report = await measure({ what: `the ${view} view as drawn, without multisampling`, settle: FIRST_SETTLE });
      if (!report) return null;
      reports[view] = briefOf(report);
      lines.push(withoutLine(view, report, first.raw.views.find((result) => result.view === view)?.base));
    }
    if (flies) {
      const flown = await measure(flightPlan("flying from the start, without multisampling"));
      if (!flown) return null;
      reports.flight = briefOf(flown);
      lines.push(withoutLine("flying", flown, first.raw.flight?.asDrawn));
    }
    first.raw.withoutMultisampling = reports;
    return lines;
  };

  /** The ways drawn so far: the first time, a way's shaders are built while it settles, which takes longer. */
  const built = new Set<Way>();
  const firstTime = (way: Way): boolean => {
    const first = !built.has(way);
    built.add(way);
    return first;
  };
  const results: ViewResult[] = [];
  let flight: FlightResult | null = null;
  let refresh = 0;
  let secondLines: string[] | null = null;

  try {
    if (second) {
      panel.show([...saved.lines, "", "Last part: measuring without multisampling."]);
      secondLines = await secondPart(saved);
      if (!secondLines) return;
    } else {
      refresh = await timeRefresh();
      for (const view of views) {
        subject.goto(view);
        const base = await measure({ what: `the ${view} view as drawn`, settle: FIRST_SETTLE });
        if (!base) return;
        const result: ViewResult = { view, base, hidden: [], bare: null, flat: [], allFlat: null, halfPixels: null, ways: [], again: null };
        const offered = waysAt(onFoot(view));
        const parts = partsAt(onFoot(view));
        const opaque = parts.filter((part) => part.opaque);
        for (const way of offered) {
          const settle = firstTime(way) ? FIRST_SETTLE : SETTLE;
          const report = await measureWith(drawnAs(way), { what: `the ${view} view with the ${way.part} drawn another way: ${way.label}`, settle });
          if (report === null) return;
          if (report) result.ways.push({ ...way, report });
        }
        if (offered.length > 0) {
          const again = await measure({ what: `the ${view} view as drawn, again` });
          if (!again) return;
          result.again = again;
        }
        for (const part of parts) {
          const report = await measureWith(hide(part.match), { what: `the ${view} view without the ${part.label}` });
          if (report === null) return;
          if (report) result.hidden.push({ label: part.label, report });
        }
        const bare = await measureWith(hide(parts.flatMap((part) => part.match)), { what: `the ${view} view without any of them` });
        if (bare === null) return;
        result.bare = bare ?? null;
        for (const part of opaque) {
          const report = await measureWith(flatten(part.match), { what: `the ${view} view with the ${part.label} in one flat colour` });
          if (report === null) return;
          if (report) result.flat.push({ label: part.label, report });
        }
        const allFlat = await measureWith(flatten(opaque.flatMap((part) => part.match)), { what: `the ${view} view with all of those in one flat colour` });
        if (allFlat === null) return;
        result.allFlat = allFlat ?? null;
        const half = await measureWith(halfPixels(), { what: `the ${view} view with half the pixels` });
        if (half === null) return;
        result.halfPixels = half ?? null;
        results.push(result);
      }
      if (flies) {
        const asDrawn = await measure(flightPlan("flying from the start"));
        if (!asDrawn) return;
        const flown: MeasuredWay[] = [];
        const offered = waysAt(false);
        const opaque = partsAt(false).filter((part) => part.opaque);
        for (const way of offered) {
          const settle = firstTime(way) ? FIRST_SETTLE : FLIGHT_SETTLE;
          const report = await measureWith(
            drawnAs(way),
            flightPlan(`flying from the start, with the ${way.part} drawn another way: ${way.label}`, settle),
          );
          if (report === null) return;
          if (report) flown.push({ ...way, report });
        }
        let flownAgain: PerfReport | null = null;
        if (offered.length > 0) {
          flownAgain = await measure(flightPlan("flying from the start as drawn, again"));
          if (!flownAgain) return;
        }
        const flat = await measureWith(flatten(opaque.flatMap((part) => part.match)), flightPlan("flying from the start, in flat colours"));
        if (flat === null) return;
        const half = await measureWith(halfPixels(), flightPlan("flying from the start, with half the pixels"));
        if (half === null) return;
        flight = { asDrawn, flat: flat ?? null, halfPixels: half ?? null, ways: flown, again: flownAgain };
      }
    }
  } finally {
    document.removeEventListener("visibilitychange", onVisibility);
    subject.idle(false);
    subject.setPixelRatio(null);
    subject.hold(false);
    for (const flat of flats.values()) flat.dispose();
  }

  if (second) {
    const lines = [...saved.lines, ...(secondLines ?? [])];
    document.title = "Frame study done";
    // Back to the address the study was opened at, so that loading the page again starts the study afresh.
    history.replaceState(history.state, "", saved.href);
    panel.show(lines, `${lines.join("\n")}\n\n${JSON.stringify(saved.raw)}`);
    return;
  }

  const refreshLine = refresh > 0 ? `the screen refreshes ${(1000 / refresh).toFixed(0)} times a second (every ${refresh.toFixed(1)} ms); ` : "";
  const lines = [
    heading,
    `${refreshLine}at ${fullRatio.toFixed(2)} pixels per CSS pixel; times in ms: the graphics chip's busy time a frame, averaged, and the middle time between frames`,
  ];
  if (unknown.length > 0) {
    const names = [...new Set([...bookmarks, ...standing, FLIGHT_VIEW])].join(", ");
    lines.push(`not measured, as this world has no view called ${unknown.join(" or ")} (it has ${names})`);
  }
  for (const result of results) lines.push(...viewLines(result));
  if (flight) lines.push(...flightLines(flight));
  const raw: SavedStudy["raw"] = {
    refreshMs: Math.round(refresh * 100) / 100,
    pixelRatio: fullRatio,
    multisampled: subject.multisampled(),
    views: results.map((result) => ({
      view: result.view,
      base: brief(result.base),
      hidden: Object.fromEntries(result.hidden.map(({ label, report }) => [label, brief(report)])),
      bare: briefOf(result.bare),
      flat: Object.fromEntries(result.flat.map(({ label, report }) => [label, brief(report)])),
      allFlat: briefOf(result.allFlat),
      halfPixels: briefOf(result.halfPixels),
      variants: waysBrief(result.ways),
      asDrawnAgain: briefOf(result.again),
    })),
    flight: flight && {
      asDrawn: brief(flight.asDrawn),
      flat: briefOf(flight.flat),
      halfPixels: briefOf(flight.halfPixels),
      variants: waysBrief(flight.ways),
      asDrawnAgain: briefOf(flight.again),
    },
  };

  if (reloads && !subject.disposed()) {
    const keep: SavedStudy = { at: Date.now(), href: location.href, steps, lines, raw };
    try {
      sessionStorage.setItem(SAVED_KEY, JSON.stringify(keep));
      panel.show([heading, `Step ${step} of ${steps} done. Loading the page again without multisampling for the last steps.`, "Please keep this tab in front."]);
      document.title = "Frame study: loading again";
      await sleep(1500);
      const address = new URL(location.href);
      address.searchParams.set("aa", "0");
      location.replace(address.toString());
      return;
    } catch {
      // Without session storage the results stay here, without the last part.
      lines.push("without multisampling: not measured (this tab cannot keep the results while the page loads again)");
    }
  }
  document.title = "Frame study done";
  panel.show(lines, `${lines.join("\n")}\n\n${JSON.stringify(raw)}`);
}

interface Panel {
  show(lines: readonly string[], copyText?: string): void;
}

/** A box in the top right corner with the study's progress, then its results and a copy button. */
function createPanel(host: HTMLElement): Panel {
  const box = document.createElement("div");
  box.dataset.simStudy = "";
  Object.assign(box.style, {
    position: "absolute",
    top: "8px",
    right: "8px",
    zIndex: "4",
    maxWidth: "min(46rem, calc(100% - 16px))",
    maxHeight: "calc(100% - 16px)",
    overflowY: "auto",
    padding: "10px 12px",
    font: "12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    color: "#e8eef2",
    background: "rgba(8, 12, 16, 0.82)",
    borderRadius: "6px",
  } satisfies Partial<CSSStyleDeclaration>);
  const text = document.createElement("pre");
  Object.assign(text.style, { margin: "0", whiteSpace: "pre-wrap" } satisfies Partial<CSSStyleDeclaration>);
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Copy results";
  Object.assign(button.style, {
    display: "none",
    marginTop: "8px",
    padding: "4px 10px",
    font: "inherit",
    color: "#0c1014",
    background: "#e8eef2",
    border: "0",
    borderRadius: "4px",
    cursor: "pointer",
  } satisfies Partial<CSSStyleDeclaration>);
  box.append(text, button);
  host.appendChild(box);

  let copyText = "";
  button.addEventListener("click", () => {
    const done = () => (button.textContent = "Copied");
    navigator.clipboard?.writeText(copyText).then(done, () => {
      // Without clipboard access, select the text so it can be copied by hand.
      const range = document.createRange();
      range.selectNodeContents(text);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
  });
  // Clicks on the panel are for the panel, not for steering or looking around.
  box.addEventListener("pointerdown", (event) => event.stopPropagation());

  return {
    show(lines, copy) {
      text.textContent = lines.join("\n");
      if (copy !== undefined) {
        copyText = copy;
        button.style.display = "inline-block";
      }
    },
  };
}
