import type * as THREE from "three/webgpu";
import type { PassTime, PerfReport } from "./perf";

/**
 * A frame study the page runs by itself (`?perf=study`), so that one visit on any computer says where its frame
 * time goes, with no tools to install. At each of a few camera bookmarks it measures the frame as drawn, then with
 * each heavy part of the scenery hidden in turn, then with half the pixels. Hiding a part shows what drawing it
 * costs (in the main view and in the sun's shadow); half the pixels shows how much of the time grows with the
 * size of the picture. The results stay on screen, with a button that copies them as text.
 *
 * While it runs the picture is drawn every frame at a fixed number of pixels: the resolution governor is held
 * off, so it cannot change the size of the picture between measurements.
 */

/** What the study needs from the simulator. */
export interface StudySubject {
  scene: THREE.Scene;
  host: HTMLElement;
  /** The world's camera bookmarks, by name. */
  views(): string[];
  /** Puts the camera at a bookmark. */
  goto(view: string): void;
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

interface Measured {
  label: string;
  report: PerfReport;
}

interface ViewResult {
  view: string;
  base: PerfReport;
  hidden: Measured[];
  halfPixels: PerfReport | null;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The time of a frame as the study counts it: the graphics chip's when it is timed, else the time between frames. */
function frameCost(report: PerfReport): number {
  return report.gpuTimed && report.gpuFrames > 0 ? report.gpuMs : report.frameMs;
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
  if (!report.gpuTimed || report.gpuFrames === 0) return "no graphics chip timings here";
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

function viewLines(result: ViewResult): string[] {
  const base = frameCost(result.base);
  const timed = result.base.gpuTimed && result.base.gpuFrames > 0;
  if (result.base.frames === 0) return [`${result.view}: no frames were drawn while measuring`];
  const lines = [
    `${result.view}: ${(1000 / result.base.frameMs).toFixed(0)} fps, ` +
      `${base.toFixed(1)} ms a frame ${timed ? "on the graphics chip" : "between frames (no graphics chip timings here)"}` +
      `, main thread ${result.base.cpuMs.toFixed(1)} ms`,
  ];
  if (timed) lines.push(`  passes: ${passSummary(result.base)}`);
  const savings = result.hidden
    .map(({ label, report }) => `${label} ${(base - frameCost(report)).toFixed(1)}`)
    .join(", ");
  if (savings) lines.push(`  saved by hiding: ${savings}`);
  if (result.halfPixels) lines.push(`  with half the pixels: ${frameCost(result.halfPixels).toFixed(1)} ms`);
  return lines;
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
  const stepsPerView = 1 + PARTS.length + 1;
  const steps = views.length * stepsPerView;
  const seconds = Math.round((steps * (SETTLE + MEASURE) + FIRST_SETTLE * views.length) / 1000);
  let step = 0;
  const results: ViewResult[] = [];

  const measure = async (what: string, settle = SETTLE): Promise<PerfReport | null> => {
    step++;
    panel.show([heading, `Measuring, step ${step} of ${steps}: ${what}.`, `This takes about ${seconds} seconds in all.`]);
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
      if ((elapsed >= MEASURE && enough) || elapsed >= MEASURE_MAX) return report;
    }
  };

  const setHidden = (match: string, hidden: boolean): number => {
    const exact = match.startsWith("=") ? match.slice(1) : null;
    let changed = 0;
    subject.scene.traverse((object) => {
      if (exact !== null ? object.name !== exact : !object.name.includes(match)) return;
      object.visible = !hidden;
      changed++;
    });
    return changed;
  };

  try {
    for (const view of views) {
      subject.goto(view);
      const base = await measure(`the ${view} view as drawn`, FIRST_SETTLE);
      if (!base) return;
      const result: ViewResult = { view, base, hidden: [], halfPixels: null };
      for (const part of PARTS) {
        if (setHidden(part.match, true) === 0) {
          step++;
          continue;
        }
        const report = await measure(`the ${view} view without the ${part.label}`);
        setHidden(part.match, false);
        if (!report) return;
        result.hidden.push({ label: part.label, report });
      }
      subject.setPixelRatio(fullRatio * Math.SQRT1_2);
      result.halfPixels = await measure(`the ${view} view with half the pixels`);
      subject.setPixelRatio(fullRatio);
      if (!result.halfPixels) return;
      results.push(result);
    }
  } finally {
    subject.setPixelRatio(null);
    subject.hold(false);
  }

  const lines = [heading, `at ${fullRatio.toFixed(2)} pixels per CSS pixel; times are averages, in ms`];
  for (const result of results) lines.push(...viewLines(result));
  const raw = results.map((result) => ({
    view: result.view,
    base: result.base,
    hidden: Object.fromEntries(result.hidden.map(({ label, report }) => [label, frameCost(report)])),
    halfPixels: result.halfPixels ? frameCost(result.halfPixels) : null,
  }));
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
