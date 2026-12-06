import type * as THREE from "three/webgpu";
import { HIDDEN_LAYER, type PassTime, type PerfReport } from "./perf";
import type { SpawnPoint, Vec3Tuple } from "./types";

/**
 * A frame study the page runs by itself (`?perf=study`), so that one visit on any computer says where its frame
 * time goes, with no tools to install. At each of a few camera bookmarks it measures the frame as drawn, then with
 * each heavy part of the scenery hidden in turn, then with half the pixels. Hiding a part shows what drawing it
 * costs (in the main view and in the sun's shadow); half the pixels shows how much of the time grows with the
 * size of the picture. The results stay on screen, with a button that copies them as text.
 *
 * While it runs the picture is drawn every frame at a fixed number of pixels: the resolution governor is held
 * off, so it cannot change the size of the picture between measurements. A part is hidden by moving its meshes
 * onto a layer no camera draws, not by `visible`, which the scenery sets again every frame on some of its meshes.
 * A measurement is taken again if the tab was out of sight while it ran, or if one frame took far longer than
 * the rest (a shader being compiled, say), since either says nothing about how fast the view draws.
 */

/** What the study needs from the simulator. */
export interface StudySubject {
  scene: THREE.Scene;
  host: HTMLElement;
  /** The world's camera bookmarks, by name. */
  views(): string[];
  /** Puts the camera at a bookmark. */
  goto(view: string): void;
  /** Where a flight starts, for the flying measurement. */
  spawn(): SpawnPoint;
  /** Puts the camera anywhere. */
  place(position: Vec3Tuple, target: Vec3Tuple, fov: number): void;
  /** Lets the world's clock run (fading between detail levels, drifting mist), or stops it. */
  run(on: boolean): void;
  /** While on, every frame is drawn, paused or not, and the governor leaves the pixel ratio alone. */
  hold(on: boolean): void;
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

/** The heavy parts of the scenery, by the names their meshes carry: "=" asks for the exact name, otherwise any name containing it. */
const PARTS: readonly { label: string; match: string }[] = [
  { label: "ground", match: "=ground" },
  { label: "rock", match: "rock_" },
  { label: "pillar plants", match: "canopy_" },
  { label: "leaf cards", match: "=leaf-cards" },
  { label: "rock leaf cards", match: "=rock-leaf-cards" },
  { label: "tree crowns", match: "crowns-" },
  { label: "crown sprays", match: "crown-sprays" },
];

/** Bookmarks measured, when the world has them: a wide view from the air and a low one among the pillars. */
const PREFERRED_VIEWS = ["photo", "among"];

/** How long to let the picture settle after a change (ms), and how long to measure (ms). */
const SETTLE = 1500;
const MEASURE = 2500;
const FIRST_SETTLE = 4000;
/** A measurement goes on past MEASURE until it has this many frames, up to MEASURE_MAX (ms). */
const MIN_FRAMES = 30;
const MEASURE_MAX = 12000;
/** A measurement is taken this many times at most while the tab is out of sight or a frame stalls. */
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

interface Measured {
  label: string;
  report: PerfReport;
}

interface FlightResult {
  report: PerfReport;
}

interface ViewResult {
  view: string;
  base: PerfReport;
  hidden: Measured[];
  /** With every part hidden at once: what the rest of the frame costs (the sky, the mist, the glow, the output). */
  bare: PerfReport | null;
  halfPixels: PerfReport | null;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

function passSummary(report: PerfReport): string {
  if (!chipTimed(report)) return "no graphics chip timings here";
  const groups = new Map<string, number>();
  for (const pass of report.passes) {
    const group = passGroup(pass);
    groups.set(group, (groups.get(group) ?? 0) + pass.ms);
  }
  return [...groups]
    .sort((a, b) => b[1] - a[1])
    .map(([group, ms]) => `${group} ${ms.toFixed(1)}`)
    .join(", ");
}

/** What hiding a part saved, or why there is no number. */
function saving(base: PerfReport, report: PerfReport): string {
  if (report.frames === 0) return "not measured (no frames)";
  if (chipTimed(base) !== chipTimed(report)) return "not measured (no chip timings)";
  return (frameCost(base) - frameCost(report)).toFixed(1) + (stalled(report) ? " (unsteady)" : "");
}

function viewLines(result: ViewResult): string[] {
  const { base } = result;
  const timed = chipTimed(base);
  if (base.frames === 0) return [`${result.view}: no frames were drawn while measuring`];
  const between = base.frameMedianMs;
  const lines = [
    `${result.view}: ${(1000 / between).toFixed(0)} fps (${between.toFixed(1)} ms between frames, longest ${base.frameMaxMs.toFixed(0)}), ` +
      (timed ? `graphics chip ${base.gpuMs.toFixed(1)} ms a frame` : "no graphics chip timings here") +
      `, main thread ${base.cpuMs.toFixed(1)} ms${stalled(base) ? " (unsteady)" : ""}`,
  ];
  if (timed) lines.push(`  passes: ${passSummary(base)}`);
  const savings = result.hidden.map(({ label, report }) => `${label} ${saving(base, report)}`);
  if (result.bare) savings.push(`all of them ${saving(base, result.bare)}`);
  if (savings.length > 0) lines.push(`  saved by hiding: ${savings.join(", ")}`);
  if (result.halfPixels) lines.push(`  with half the pixels: ${frameCost(result.halfPixels).toFixed(1)} ms`);
  return lines;
}

function flightLines(report: PerfReport): string[] {
  if (report.frames === 0) return ["flying: no frames were drawn while measuring"];
  const timed = chipTimed(report);
  const lines = [
    `flying from the start at ${FLIGHT_SPEED} m/s: ${(1000 / report.frameMedianMs).toFixed(0)} fps (${report.frameMedianMs.toFixed(1)} ms between frames, ` +
      `9 in 10 under ${report.frameP90Ms.toFixed(0)}, longest ${report.frameMaxMs.toFixed(0)}), ` +
      (timed ? `graphics chip ${report.gpuMs.toFixed(1)} ms a frame` : "no graphics chip timings here") +
      `, main thread ${report.cpuMs.toFixed(1)} ms`,
  ];
  if (timed) lines.push(`  passes: ${passSummary(report)}`);
  return lines;
}

/** A measurement in a few numbers, for the copied results. */
function brief(report: PerfReport | null) {
  if (!report) return null;
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    gpuMs: round(report.gpuMs),
    frameMedianMs: round(report.frameMedianMs),
    frameMaxMs: round(report.frameMaxMs),
    frames: report.frames,
    gpuFrames: report.gpuFrames,
  };
}

/** Runs the study and shows its results. Returns once the results are on screen (or the simulator is gone). */
export async function runPerfStudy(subject: StudySubject): Promise<void> {
  const panel = createPanel(subject.host);
  // Full size from the start, whatever the governor had done before.
  subject.hold(true);
  const fullRatio = subject.pixelRatio();
  subject.setPixelRatio(fullRatio);
  const heading = `Frame study: ${subject.describe()}`;
  const available = subject.views();
  const views = PREFERRED_VIEWS.filter((view) => available.includes(view));
  if (views.length === 0) views.push(...available.slice(0, 2));
  const stepsPerView = 1 + PARTS.length + 2;
  const steps = views.length * stepsPerView + 1;
  const seconds = Math.round(((steps - 1) * (SETTLE + MEASURE) + FIRST_SETTLE * views.length + FLIGHT_SETTLE + FLIGHT_MEASURE) / 1000);
  let step = 0;
  const results: ViewResult[] = [];
  let flight: FlightResult | null = null;

  // Out of sight, the browser stops drawing the tab: a measurement that overlaps that is taken again.
  let outOfSight = document.hidden;
  const onVisibility = () => {
    if (document.hidden) outOfSight = true;
  };
  document.addEventListener("visibilitychange", onVisibility);

  const measureOnce = async (what: string, settle: number, attempt: number, length = MEASURE): Promise<PerfReport | null> => {
    const again = attempt > 1 ? ` (again: ${outOfSight ? "please keep this tab in front" : "a frame stalled"})` : "";
    panel.show([heading, `Measuring, step ${step} of ${steps}: ${what}${again}.`, `This takes about ${seconds} seconds in all.`]);
    outOfSight = document.hidden;
    await sleep(settle);
    if (subject.disposed()) return null;
    subject.resetReport();
    const begun = performance.now();
    for (;;) {
      await sleep(250);
      if (subject.disposed()) return null;
      const report = subject.report();
      const elapsed = performance.now() - begun;
      const enough = report.frames >= MIN_FRAMES && (!report.gpuTimed || report.gpuFrames >= MIN_FRAMES / 2);
      if ((elapsed >= length && enough) || elapsed >= Math.max(length, MEASURE_MAX)) return report;
    }
  };

  const measure = async (what: string, settle = SETTLE): Promise<PerfReport | null> => {
    step++;
    let report: PerfReport | null = null;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      report = await measureOnce(what, attempt === 1 ? settle : SETTLE, attempt);
      if (!report || (!outOfSight && !stalled(report) && report.frames > 0)) break;
    }
    return report;
  };

  /**
   * Flies the camera from the spawn point for the settling time and the measurement. Hitches are part of what
   * flying costs, so a stall does not start it again; only the tab going out of sight does.
   */
  const measureFlight = async (): Promise<PerfReport | null> => {
    step++;
    const { position, heading } = subject.spawn();
    const forward = [-Math.sin(heading), -Math.cos(heading)];
    let report: PerfReport | null = null;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const begun = performance.now();
      let flying = true;
      const move = () => {
        if (!flying || subject.disposed()) return;
        const along = ((performance.now() - begun) / 1000) * FLIGHT_SPEED;
        const x = position[0] + forward[0] * along;
        const z = position[2] + forward[1] * along;
        subject.place([x, position[1], z], [x + forward[0] * 100, position[1] - 12, z + forward[1] * 100], FLIGHT_FOV);
        requestAnimationFrame(move);
      };
      subject.run(true);
      move();
      try {
        report = await measureOnce("flying from the start", FLIGHT_SETTLE, attempt, FLIGHT_MEASURE);
      } finally {
        flying = false;
        subject.run(false);
      }
      if (!report || (!outOfSight && report.frames > 0)) break;
    }
    return report;
  };

  /** Moves every mesh of the parts matching `match` onto the hidden layer; returns how to put them back, or null if none matched. */
  const hide = (matches: readonly string[]): (() => void) | null => {
    const saved = new Map<THREE.Object3D, number>();
    subject.scene.traverse((object) => {
      const named = matches.some((match) => (match.startsWith("=") ? object.name === match.slice(1) : object.name.includes(match)));
      if (!named) return;
      object.traverse((part) => {
        if (saved.has(part)) return;
        saved.set(part, part.layers.mask);
        part.layers.set(HIDDEN_LAYER);
      });
    });
    if (saved.size === 0) return null;
    return () => {
      for (const [part, mask] of saved) part.layers.mask = mask;
    };
  };

  try {
    for (const view of views) {
      subject.goto(view);
      const base = await measure(`the ${view} view as drawn`, FIRST_SETTLE);
      if (!base) return;
      const result: ViewResult = { view, base, hidden: [], bare: null, halfPixels: null };
      for (const part of PARTS) {
        const show = hide([part.match]);
        if (!show) {
          step++;
          continue;
        }
        const report = await measure(`the ${view} view without the ${part.label}`);
        show();
        if (!report) return;
        result.hidden.push({ label: part.label, report });
      }
      const showAll = hide(PARTS.map((part) => part.match));
      if (showAll) {
        result.bare = await measure(`the ${view} view without any of them`);
        showAll();
        if (!result.bare) return;
      } else step++;
      subject.setPixelRatio(fullRatio * Math.SQRT1_2);
      result.halfPixels = await measure(`the ${view} view with half the pixels`);
      subject.setPixelRatio(fullRatio);
      if (!result.halfPixels) return;
      results.push(result);
    }
    const flown = await measureFlight();
    if (!flown) return;
    flight = { report: flown };
  } finally {
    document.removeEventListener("visibilitychange", onVisibility);
    subject.setPixelRatio(null);
    subject.hold(false);
  }

  const lines = [
    heading,
    `at ${fullRatio.toFixed(2)} pixels per CSS pixel; times in ms: the graphics chip's busy time a frame, averaged, and the middle time between frames`,
  ];
  for (const result of results) lines.push(...viewLines(result));
  if (flight) lines.push(...flightLines(flight.report));
  const raw = {
    views: results.map((result) => ({
      view: result.view,
      base: result.base,
      hidden: Object.fromEntries(result.hidden.map(({ label, report }) => [label, brief(report)])),
      bare: brief(result.bare),
      halfPixels: brief(result.halfPixels),
    })),
    flight: flight?.report ?? null,
  };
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
