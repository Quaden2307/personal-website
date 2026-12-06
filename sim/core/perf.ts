import * as THREE from "three/webgpu";

/**
 * Where a frame's time goes, for pages opened with ?perf=1.
 *
 * On the graphics chip: the renderer is made with timestamp queries (WebGPU,
 * where the browser offers them), so the chip reports when each render pass
 * started and ended. Each pass is named here by what it draws and into what:
 * the scene, a shadow map, the mist, the bloom, the final picture. Apple's
 * chips start every pass of a frame at once (each pass's vertex work does not
 * wait for the pass before) and only the pixel work runs in turn, so a pass's
 * end less its own start counts the passes before it too. A pass's own time
 * is therefore counted from its start or the end of the pass before it,
 * whichever is later. On the main
 * thread: the simulator times its own parts of each frame (the flight steps,
 * the world's per-frame work, handing the frame to the renderer).
 *
 * Both are averaged over a window of frames that `reset` starts. The debug
 * overlay shows the last full second; window.__sim.perf() returns the window
 * so far, for scripts that fly a stretch and then read it.
 */

/**
 * The layer parts are moved to while measuring what they cost. No camera draws it (cameras draw layer 0, the
 * vehicles' own light layer 5, and shadow cameras copy the camera's layers), and the scenery leaves layers alone,
 * whereas it sets `visible` again every frame on some of its meshes.
 */
export const HIDDEN_LAYER = 31;

export interface PassTime {
  /** What the pass draws and into what, such as "scene → output 2268×1418 ×4" or "shadow DirectionalLight 4096". */
  name: string;
  /** Average milliseconds a frame on the graphics chip. */
  ms: number;
  /** How many times a frame the pass ran. */
  perFrame: number;
}

export interface PerfReport {
  /** Whether the graphics chip's timings are available (WebGPU with timestamp queries). */
  gpuTimed: boolean;
  /** Average milliseconds a frame on the graphics chip, and the frames that average is over. */
  gpuMs: number;
  gpuFrames: number;
  /** The render passes, slowest first. */
  passes: PassTime[];
  /** Average milliseconds a frame on the main thread, by part, and in all. */
  cpu: Record<string, number>;
  cpuMs: number;
  /** Average milliseconds a frame from the first pass's start to the last pass's end, which on Apple's chips is also the busy time. */
  gpuSpanMs: number;
  /** The passes' ends less their starts, added up, as the renderer counts them: more than the frame on Apple's chips. */
  gpuSummedMs: number;
  /** Frames drawn in the window, and the average time between them (ms). */
  frames: number;
  frameMs: number;
  /** The time between frames (ms): the middle one, the one 9 in 10 are shorter than, and the longest. One long stall moves the average but not these. */
  frameMedianMs: number;
  frameP90Ms: number;
  frameMaxMs: number;
}

/** One kind of object drawn in a frame: how many draw calls and triangles, by the pass it was drawn in. */
export interface DrawCount {
  pass: string;
  object: string;
  draws: number;
  triangles: number;
}

/** Names each render pass as it starts, keyed by the id the renderer gives its timestamp queries. */
class PassNamer extends THREE.InspectorBase {
  readonly names = new Map<string, string>();
  /** The passes being drawn now, innermost last: a shadow map is drawn in the middle of the scene that needs it. */
  private readonly open: string[] = [];

  /** The pass being drawn now. */
  get current(): string {
    return this.open[this.open.length - 1] ?? "";
  }
  /** Shadow cameras by the name of their light, found once and again when a new one turns up. */
  private shadowNames = new Map<THREE.Camera, string>();

  beginRender(uid: string, scene: THREE.Object3D, camera: THREE.Camera, target: THREE.RenderTarget | null): void {
    const name = this.describe(scene, camera, target);
    this.open.push(name);
    this.names.set(uid, name);
    // Ids carry the frame number, so old ones are never asked for again: keep only the most recent.
    if (this.names.size > 4096) {
      const oldest = this.names.keys().next().value;
      if (oldest !== undefined) this.names.delete(oldest);
    }
  }

  finishRender(): void {
    this.open.pop();
  }

  private describe(scene: THREE.Object3D, camera: THREE.Camera, target: THREE.RenderTarget | null): string {
    const renderer = this.getRenderer() as THREE.WebGPURenderer | null;
    const size = target ? `${target.width}×${target.height}` : sizeOf(renderer);
    const samples = target && target.samples > 1 ? ` ×${target.samples}` : "";
    if (target && (target.texture.name === "ShadowMap" || target.depthTexture?.name === "ShadowDepthTexture")) {
      return `shadow ${this.lightOf(scene, camera)} ${target.width}`;
    }
    const into = target ? target.texture.name || "target" : "canvas";
    if ((scene as THREE.Scene).isScene) return `scene → ${into} ${size}${samples}`;
    // A full-screen pass: a quad with a material of its own.
    const material = (scene as THREE.Mesh).material as THREE.Material | undefined;
    const what = material?.name || scene.name || scene.type;
    return `${what} → ${into} ${size}${samples}`;
  }

  private lightOf(scene: THREE.Object3D, camera: THREE.Camera): string {
    let name = this.shadowNames.get(camera);
    if (name === undefined) {
      scene.traverse((object) => {
        const light = object as THREE.DirectionalLight;
        if (light.isLight && light.shadow?.camera) this.shadowNames.set(light.shadow.camera, light.name || light.type);
      });
      name = this.shadowNames.get(camera) ?? "light";
    }
    return name;
  }
}

/** A name for something drawn: its own, its material's, or the nearest named group it is part of, with its kind. */
function objectName(object: THREE.Object3D): string {
  const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
  const materialName = Array.isArray(material) ? material[0]?.name : material?.name;
  let named = "";
  for (let parent = object.parent; parent && !(parent as THREE.Scene).isScene && !named; parent = parent.parent) named = parent.name;
  const own = object.name || materialName || named || "unnamed";
  return `${own} (${object.type})`;
}

function sizeOf(renderer: THREE.WebGPURenderer | null): string {
  if (!renderer) return "";
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  return `${size.x}×${size.y}`;
}

/** What the profiler uses of three.js's WebGPU timestamp pool (WebGPUTimestampQueryPool, r187). */
interface TimestampPool {
  /** Each pass's end less its start (ms), by query id, from the last time the pool was read. */
  timestamps: Map<string, number>;
  queryOffsets?: Map<string, number>;
  resultBuffer?: { getMappedRange(offset?: number, size?: number): ArrayBuffer };
  _resolveQueries?: () => Promise<number>;
  /** Added by keepRawTimes: each pass's start and end on the chip's clock (ns), by the same ids. */
  raw?: Map<string, [number, number]>;
}

/**
 * Makes the pool keep each pass's start and end, not just the difference. The pool reads them all from one
 * mapped buffer, by the query offsets it hands out; a copy is taken of both as it does.
 */
function keepRawTimes(pool: TimestampPool): void {
  const resolve = pool._resolveQueries;
  const buffer = pool.resultBuffer;
  if (pool.raw || typeof resolve !== "function" || !buffer || !(pool.queryOffsets instanceof Map)) return;
  const raw = new Map<string, [number, number]>();
  pool.raw = raw;
  const read: { times: BigUint64Array | null } = { times: null };
  const getMappedRange = buffer.getMappedRange.bind(buffer);
  buffer.getMappedRange = (offset?: number, size?: number) => {
    const range = getMappedRange(offset, size);
    read.times = new BigUint64Array(range.slice(0));
    return range;
  };
  pool._resolveQueries = async function (this: TimestampPool): Promise<number> {
    const offsets = new Map(this.queryOffsets);
    read.times = null;
    const result = await resolve.call(this);
    // Set by getMappedRange while the pool read the buffer.
    const times = read.times as BigUint64Array | null;
    if (times) {
      for (const [uid, base] of offsets) {
        if (base + 1 < times.length) raw.set(uid, [Number(times[base]), Number(times[base + 1])]);
      }
    }
    return result;
  };
}

/** The middle of a list of numbers, or the value `share` of the way up it. */
function quantile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

/** The sums a window of frames builds up. */
class Window {
  /** The first frame (by the renderer's count) whose graphics chip timings belong to this window. */
  since = 0;
  frames = 0;
  frameTime = 0;
  /** The time between frames (ms), for the median: the first few thousand frames of the window are plenty. */
  intervals: number[] = [];
  cpu = new Map<string, number>();
  cpuFrames = 0;
  gpuFrames = new Set<number>();
  passes = new Map<string, { ms: number; calls: number }>();
  gpuSpan = 0;
  gpuSummed = 0;

  report(gpuTimed: boolean): PerfReport {
    const gpuFrames = this.gpuFrames.size;
    const passes: PassTime[] = [];
    let gpuMs = 0;
    for (const [name, { ms, calls }] of this.passes) {
      const average = gpuFrames > 0 ? ms / gpuFrames : 0;
      gpuMs += average;
      passes.push({ name, ms: average, perFrame: gpuFrames > 0 ? calls / gpuFrames : 0 });
    }
    passes.sort((a, b) => b.ms - a.ms);
    const cpu: Record<string, number> = {};
    let cpuMs = 0;
    for (const [part, ms] of this.cpu) {
      const average = this.cpuFrames > 0 ? ms / this.cpuFrames : 0;
      cpu[part] = average;
      if (part !== "frame") cpuMs += average;
    }
    return {
      gpuTimed,
      gpuMs,
      gpuFrames,
      passes,
      cpu,
      cpuMs: cpu.frame ?? cpuMs,
      gpuSpanMs: gpuFrames > 0 ? this.gpuSpan / gpuFrames : 0,
      gpuSummedMs: gpuFrames > 0 ? this.gpuSummed / gpuFrames : 0,
      frames: this.frames,
      frameMs: this.frames > 0 ? this.frameTime / this.frames : 0,
      frameMedianMs: quantile(this.intervals, 0.5),
      frameP90Ms: quantile(this.intervals, 0.9),
      frameMaxMs: this.intervals.length > 0 ? Math.max(...this.intervals) : 0,
    };
  }
}

export class FrameProfiler {
  private readonly renderer: THREE.WebGPURenderer;
  private readonly namer = new PassNamer();
  private window = new Window();
  /** The last full second, for the overlay. */
  private shown: PerfReport | null = null;
  private second = new Window();
  private secondStarted = performance.now();
  private resolving = false;
  /** The end of the last pass counted (ns on the chip's clock): the next pass's own time starts no earlier. */
  private lastEnd = -Infinity;
  /** The main thread's parts of the frame being drawn. */
  private readonly parts = new Map<string, number>();
  /** While counting draws for `countDraws`: what has been drawn so far this frame. */
  private counting: Map<string, DrawCount> | null = null;
  private counted: ((counts: DrawCount[]) => void) | null = null;

  constructor(renderer: THREE.WebGPURenderer) {
    this.renderer = renderer;
    renderer.inspector = this.namer;
    // Every draw call passes through the renderer's tally; count them by object while asked to.
    const info = renderer.info;
    const update = info.update.bind(info);
    info.update = (object: THREE.Object3D, count: number, instanceCount: number) => {
      update(object, count, instanceCount);
      if (this.counting) {
        const name = objectName(object);
        const key = `${this.namer.current}|${name}`;
        const entry = this.counting.get(key) ?? { pass: this.namer.current, object: name, draws: 0, triangles: 0 };
        entry.draws++;
        if ((object as THREE.Mesh).isMesh) entry.triangles += instanceCount * (count / 3);
        this.counting.set(key, entry);
      }
    };
  }

  /** Counts the draw calls and triangles of the next frame drawn, by pass and object, most triangles first. */
  countDraws(): Promise<DrawCount[]> {
    return new Promise((resolve) => {
      this.counting = new Map();
      this.counted = resolve;
    });
  }

  /** Whether the graphics chip's timings are coming in. */
  get gpuTimed(): boolean {
    const backend = this.renderer.backend as unknown as { trackTimestamp?: boolean; isWebGPUBackend?: boolean };
    return backend.isWebGPUBackend === true && backend.trackTimestamp === true;
  }

  /** Adds `ms` of main-thread time to `part` of the frame being drawn. */
  add(part: string, ms: number): void {
    this.parts.set(part, (this.parts.get(part) ?? 0) + ms);
  }

  /** Runs `work` and counts its time toward `part`. */
  time<T>(part: string, work: () => T): T {
    const start = performance.now();
    try {
      return work();
    } finally {
      this.add(part, performance.now() - start);
    }
  }

  /** Once a drawn frame is done: `frameSeconds` is the time since the frame before it. */
  endFrame(frameSeconds: number): void {
    if (this.counting && this.counted) {
      const counts = [...this.counting.values()].sort((a, b) => b.triangles - a.triangles);
      this.counted(counts);
      this.counting = null;
      this.counted = null;
    }
    for (const window of [this.window, this.second]) {
      window.frames++;
      window.frameTime += frameSeconds * 1000;
      if (window.intervals.length < 4096) window.intervals.push(frameSeconds * 1000);
      window.cpuFrames++;
      for (const [part, ms] of this.parts) window.cpu.set(part, (window.cpu.get(part) ?? 0) + ms);
    }
    this.parts.clear();
    this.collect();
    const now = performance.now();
    if (now - this.secondStarted >= 1000) {
      this.shown = this.second.report(this.gpuTimed);
      this.second = new Window();
      this.secondStarted = now;
    }
  }

  /** Starts a new window. */
  reset(): void {
    this.window = new Window();
    // Timings still on their way for frames drawn before now belong to the window before.
    this.window.since = this.renderer.info.frame + 1;
  }

  report(): PerfReport {
    return this.window.report(this.gpuTimed);
  }

  /** Lines for the debug overlay: the last full second. */
  lines(): string[] {
    const report = this.shown;
    if (!report) return ["perf: measuring"];
    const parts = Object.entries(report.cpu)
      .filter(([part]) => part !== "frame")
      .map(([part, ms]) => `${part} ${ms.toFixed(1)}`)
      .join("  ");
    const lines = [`cpu ${report.cpuMs.toFixed(1)} ms   ${parts}`];
    if (!report.gpuTimed) {
      lines.push("gpu: no timings here (needs WebGPU with timestamp queries)");
      return lines;
    }
    lines.push(`gpu ${report.gpuMs.toFixed(1)} ms`);
    for (const pass of report.passes.slice(0, 8)) {
      const times = pass.perFrame > 1.05 ? ` (${pass.perFrame.toFixed(0)}×)` : "";
      lines.push(`  ${pass.ms.toFixed(2).padStart(6)}  ${pass.name}${times}`);
    }
    return lines;
  }

  /** The renderer's pool of render pass timestamps, once it has made one. */
  private get pool(): TimestampPool | null {
    const pools = (this.renderer.backend as unknown as { timestampQueryPool?: Record<string, TimestampPool | null> }).timestampQueryPool;
    return pools?.render ?? null;
  }

  /** Asks the renderer for the timings of the frames drawn since it last answered, and adds them to the windows. */
  private collect(): void {
    if (!this.gpuTimed || this.resolving) return;
    this.resolving = true;
    const before = this.pool;
    if (before) keepRawTimes(before);
    void this.renderer
      .resolveTimestampsAsync("render")
      .then(() => {
        const pool = this.pool;
        if (!pool) return;
        const passes: { name: string; frame: number; ms: number; start: number; end: number }[] = [];
        let raw = pool.raw !== undefined;
        for (const [uid, ms] of pool.timestamps) {
          const name = this.namer.names.get(uid) ?? "unnamed";
          this.namer.names.delete(uid);
          const frame = Number(uid.slice(uid.lastIndexOf(":f") + 2));
          const times = pool.raw?.get(uid);
          if (!times) raw = false;
          passes.push({ name, frame, ms, start: times?.[0] ?? 0, end: times?.[1] ?? 0 });
        }
        pool.timestamps.clear();
        pool.raw?.clear();
        // In the order the chip finished them, each pass's own time starts at its start or at the end of the pass
        // before, whichever is later (see the note at the top). Without the starts and ends, the differences are all there is.
        if (raw) passes.sort((a, b) => a.end - b.end);
        const spans = new Map<number, { start: number; end: number; summed: number }>();
        for (const pass of passes) {
          let own = pass.ms;
          if (raw) {
            own = Math.max(0, pass.end - Math.max(pass.start, this.lastEnd)) / 1e6;
            this.lastEnd = Math.max(this.lastEnd, pass.end);
          }
          const span = spans.get(pass.frame) ?? { start: Infinity, end: -Infinity, summed: 0 };
          span.start = Math.min(span.start, raw ? pass.start : 0);
          span.end = Math.max(span.end, raw ? pass.end : 0);
          span.summed += pass.ms;
          spans.set(pass.frame, span);
          for (const window of [this.window, this.second]) {
            if (pass.frame < window.since) continue;
            window.gpuFrames.add(pass.frame);
            const sum = window.passes.get(pass.name) ?? { ms: 0, calls: 0 };
            sum.ms += own;
            sum.calls++;
            window.passes.set(pass.name, sum);
          }
        }
        for (const [frame, span] of spans) {
          for (const window of [this.window, this.second]) {
            if (frame < window.since) continue;
            window.gpuSpan += raw ? (span.end - span.start) / 1e6 : span.summed;
            window.gpuSummed += span.summed;
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        this.resolving = false;
      });
  }
}
