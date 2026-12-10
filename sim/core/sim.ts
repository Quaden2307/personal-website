import * as THREE from "three/webgpu";
import { worlds } from "../worlds";
import { installDebugHandle } from "./debug";
import { FixedClock } from "./loop";
import { createOverlay, type Overlay } from "./overlay";
import { FrameProfiler, HIDDEN_LAYER, type DrawCount, type PerfReport } from "./perf";
import { runPerfStudy, type StudyView } from "./perf-study";
import { createRng } from "./rng";
import { measureRefresh, ResolutionGovernor } from "./resolution";
import { keepColourOutOfShadows } from "./shadows";
import { FrameStats, type FrameSummary } from "./stats";
import type {
  BackendKind,
  CameraBookmark,
  FramePipeline,
  QualityTier,
  SimContext,
  SimParams,
  Vec3Tuple,
  WorldModule,
} from "./types";

/** Whatever moves the camera: the flight session, or nothing while the camera sits at a bookmark. */
export interface Pilot {
  /** One fixed simulation step. */
  step(dt: number): void;
  /** Runs before each drawn frame. `blend` says how far between the last two steps the frame falls. */
  frame(blend: number, frameSeconds: number): void;
  /**
   * Runs on every animation frame while the simulation is paused, for what
   * still moves then, such as the view being looked around. Returns true if
   * the picture changed and must be drawn again.
   */
  whilePaused?(frameSeconds: number): boolean;
  /** Extra lines for the debug overlay. */
  describe?(): string[];
  /** Extra values for window.__sim.info(). */
  debugInfo?(): Record<string, unknown>;
  dispose(): void;
}

export interface SimCallbacks {
  onProgress?(fraction: number, label: string): void;
  /** The graphics device was lost and the simulator cannot continue. */
  onFailure?(message: string): void;
}

export interface SimInfo {
  world: string;
  seed: number;
  backend: BackendKind;
  gpu: string;
  quality: QualityTier;
  width: number;
  height: number;
  pixelRatio: number;
  /** World time in seconds. */
  time: number;
  /** Whether the world clock is frozen. */
  timeFrozen: boolean;
  paused: boolean;
  drawCalls: number;
  triangles: number;
  frame: FrameSummary;
  camera: { position: Vec3Tuple; target: Vec3Tuple; fov: number };
  worldInfo: Record<string, unknown>;
  pilotInfo: Record<string, unknown>;
}

const pixelRatioCap: Record<QualityTier, number> = { low: 1, medium: 1, high: 1.5, ultra: 2 };

// A paused view is not drawn over and over: an unchanged picture would cost a
// full frame of work sixty times a second behind the start card and the pause
// menu, and a script that asks for single frames would wait on frames it never
// asked for.
/** After anything changes, a paused view keeps being drawn for this long (ms): many frames on a fast machine, so effects that build up over frames can settle, and a single frame on a slow one. */
const SETTLE_TIME = 500;
/** After that it is drawn again this often (ms), in case something changed the picture without saying so, such as a texture that arrived late. */
const REFRESH_TIME = 1000;
/** But never so often that refreshing an unchanged view takes more than one part in this many of the machine's time. */
const REFRESH_SHARE = 50;

/** A name for the graphics chip, as far as the browser will tell. */
function describeGpu(renderer: THREE.WebGPURenderer, backend: BackendKind): string {
  try {
    if (backend === "webgpu") {
      const device = (renderer.backend as unknown as { device?: { adapterInfo?: Record<string, string> } }).device;
      const info = device?.adapterInfo;
      if (!info) return "unknown";
      const parts = [info.vendor, info.architecture, info.device, info.description].filter(Boolean);
      return parts.length > 0 ? parts.join(" ") : "unknown";
    }
    const gl = (renderer.backend as unknown as { gl?: WebGL2RenderingContext }).gl;
    if (!gl) return "unknown";
    const extension = gl.getExtension("WEBGL_debug_renderer_info");
    return String(gl.getParameter(extension ? extension.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  } catch {
    return "unknown";
  }
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

interface SimParts {
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  world: WorldModule;
  ctx: SimContext;
  gpu: string;
}

export class Sim {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly world: WorldModule;
  readonly ctx: SimContext;
  readonly params: Readonly<SimParams>;
  readonly backend: BackendKind;
  readonly quality: QualityTier;
  readonly gpu: string;
  /** Resolves once the first frame is on screen. */
  readonly ready: Promise<void>;

  private readonly host: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly clock = new FixedClock();
  private readonly stats = new FrameStats();
  private readonly cameraTarget = new THREE.Vector3();
  private readonly resizeObserver: ResizeObserver;
  private readonly overlay: Overlay | null;
  private readonly uninstallDebug: (() => void) | null;
  private pipeline: FramePipeline | null = null;
  private pilot: Pilot | null = null;
  private markReady: () => void = () => {};
  private lastFrameAt: number | null = null;
  private lastOverlayAt = 0;
  /** The picture on screen is out of date. Only matters while paused: a running simulation draws every frame. */
  private stale = true;
  /** While paused, the view is drawn until this time (ms). */
  private settleUntil = 0;
  /** When the view was last drawn (ms), whether the frame before this one was drawn, and how long a drawn frame takes to come back (ms). */
  private lastDrawAt = -Infinity;
  private drewLastFrame = false;
  private frameCost = 0;
  /** A script is asking for single frames with renderOnce(), so the paused view is never refreshed on its own. */
  private scripted = false;
  private worldTime: number;
  private fixedTime: number | null;
  private paused = false;
  private disposed = false;
  /** Draws fewer pixels when the computer falls behind. Off for still pictures (a fixed time or a bookmark), which must come out the same every time. */
  private readonly governor: ResolutionGovernor | null;
  /** The time between the screen's refreshes (s), timed as the page started; 0 when not timed. */
  private screenRefresh = 0;
  private drawCalls = 0;
  private triangles = 0;
  /** With ?perf=1: times each part of every frame. */
  private readonly profiler: FrameProfiler | null;
  /** While the frame study runs (?perf=study): every frame is drawn, and the governor leaves the pixel ratio alone. */
  private holding = false;
  /** Objects perfSet has hidden, with the layers they had. */
  private readonly perfHidden = new Map<THREE.Object3D, number>();
  /** The pixel ratio the frame study asks for, or null for the usual one. */
  private studyRatio: number | null = null;
  /** While the frame study times the screen's refresh: nothing is drawn, though the browser's frames still come. */
  private idling = false;
  /** Views the frame study measures besides the world's bookmarks: where a visitor on foot stands (offerStudyViews). */
  private readonly studyViews: StudyView[] = [];
  /** How near the camera draws from as the world set it up (m), to put back after a view that draws from nearer. */
  private worldNear = 1;
  /** Pictures of the view asked for (capture), taken as the next frame is drawn. */
  private readonly captures: { type: string; quality: number; done: (image: Blob | null) => void }[] = [];

  private constructor(parts: SimParts) {
    this.host = parts.host;
    this.canvas = parts.canvas;
    this.renderer = parts.renderer;
    this.scene = parts.scene;
    this.camera = parts.camera;
    this.world = parts.world;
    this.ctx = parts.ctx;
    this.params = parts.ctx.params;
    this.backend = parts.ctx.backend;
    this.quality = parts.ctx.quality;
    this.gpu = parts.gpu;
    this.fixedTime = this.params.fixedTime;
    this.worldTime = this.params.fixedTime ?? 0;
    this.governor = this.params.fixedTime === null && this.params.bookmark === null ? new ResolutionGovernor() : null;
    this.ready = new Promise((resolve) => (this.markReady = resolve));
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.host);
    this.overlay = this.ctx.debug ? createOverlay(this.host) : null;
    this.profiler = this.params.perf ? new FrameProfiler(this.renderer) : null;
    this.uninstallDebug = this.ctx.debug ? installDebugHandle(this) : null;
  }

  /** Starts the renderer, loads the world and begins drawing into a new canvas inside `host`. */
  static async create(host: HTMLElement, params: SimParams, callbacks: SimCallbacks = {}): Promise<Sim> {
    const loadWorld = worlds[params.world];
    if (!loadWorld) {
      throw new Error(`There is no world called "${params.world}". Known worlds: ${Object.keys(worlds).join(", ")}.`);
    }

    const quality: QualityTier = params.quality ?? "high";
    const canvas = document.createElement("canvas");
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.dataset.simCanvas = "";
    host.prepend(canvas);

    let renderer: THREE.WebGPURenderer | null = null;
    let world: WorldModule | null = null;
    let sim: Sim | null = null;
    try {
      renderer = new THREE.WebGPURenderer({
        canvas,
        // Every frame covers the whole canvas with an opaque picture, so the canvas is opaque: the
        // browser then need not blend it over the page behind it each time it puts it on screen.
        alpha: false,
        antialias: params.antialias ?? (quality === "high" || quality === "ultra"),
        forceWebGL: params.forceWebGL,
        powerPreference: "high-performance",
        trackTimestamp: params.perf,
      });
      await renderer.init();
      keepColourOutOfShadows(renderer);

      const backend: BackendKind =
        (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend === true ? "webgpu" : "webgl2";
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(60, 1, 1, 20000);
      const ctx: SimContext = {
        renderer,
        scene,
        camera,
        params,
        backend,
        quality,
        debug: params.debug,
        rng: (label) => createRng(params.seed, label),
        assetUrl: (path) => `/sim/${path.replace(/^\/+/, "")}`,
        reportProgress: (fraction, label = "") => callbacks.onProgress?.(Math.min(1, Math.max(0, fraction)), label),
      };
      renderer.onDeviceLost = (info) => {
        callbacks.onFailure?.(
          `The graphics device was lost (${info.api}: ${info.message || info.reason || "no reason given"}).`,
        );
      };

      world = (await loadWorld()).default();
      const started = new Sim({ host, canvas, renderer, scene, camera, world, ctx, gpu: describeGpu(renderer, backend) });
      sim = started;
      started.resize();
      ctx.reportProgress(0, "Loading the world");
      await world.init(ctx);
      started.worldNear = camera.near;
      started.pipeline = world.createPipeline?.(ctx) ?? null;
      started.placeCameraAtStart();
      if (started.governor) {
        // Time the screen's refresh while nothing is drawn yet: on a screen faster than 60 Hz the
        // governor draws a few fewer pixels, so that frames can keep up with it (sim/core/resolution.ts).
        started.screenRefresh = await measureRefresh();
        started.governor.setRefresh(started.screenRefresh, params.pixelRatio !== null);
        started.resize();
      }
      ctx.reportProgress(1, "Ready");
      await renderer.setAnimationLoop((now: number) => started.frame(now));
      // The study starts once the page has finished setting up (the flight, if any, is added after this returns).
      if (params.perfStudy && started.profiler) setTimeout(() => void started.runStudy(), 1500);
      return started;
    } catch (error) {
      try {
        if (sim) {
          sim.dispose();
        } else {
          world?.dispose();
          renderer?.dispose();
        }
      } catch {
        // Nothing useful can be done if cleaning up a failed start also fails.
      }
      canvas.remove();
      throw error;
    }
  }

  /** Hands the camera to a pilot (the flight session), or takes it back with null. */
  setPilot(pilot: Pilot | null): void {
    this.pilot?.dispose();
    this.pilot = pilot;
    this.stale = true;
  }

  /**
   * Says that the picture has changed and should be drawn again. A running
   * simulation draws every frame anyway; this is for changes made while it is
   * paused, such as a different vehicle chosen in the pause menu.
   */
  requestFrame(): void {
    this.stale = true;
  }

  // ----- Camera -----------------------------------------------------------

  private placeCameraAtStart(): void {
    if (this.params.bookmark !== null) {
      this.gotoBookmark(this.params.bookmark);
      return;
    }
    // No bookmark: stand at the spawn point and look the way the vehicle will fly.
    const { position, heading } = this.world.spawn;
    const [x, y, z] = position;
    this.setCamera(position, [x - Math.sin(heading) * 100, y - 12, z - Math.cos(heading) * 100]);
  }

  bookmarks(): CameraBookmark[] {
    return [...this.world.bookmarks];
  }

  /** Puts the camera at a named bookmark and pauses the simulation there. */
  gotoBookmark(name: string): void {
    const bookmark = this.world.bookmarks.find((candidate) => candidate.name === name);
    if (!bookmark) {
      const known = this.world.bookmarks.map((candidate) => candidate.name).join(", ") || "none";
      throw new Error(`The world "${this.world.id}" has no bookmark called "${name}". Known bookmarks: ${known}.`);
    }
    this.paused = true;
    this.setNear(this.worldNear);
    this.setCamera(bookmark.position, bookmark.target, bookmark.fov);
  }

  /** From how near the camera draws (m). */
  private setNear(near: number): void {
    if (this.camera.near === near) return;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
    this.stale = true;
  }

  setCamera(position: Vec3Tuple, target: Vec3Tuple, fov?: number): void {
    this.camera.position.set(position[0], position[1], position[2]);
    this.cameraTarget.set(target[0], target[1], target[2]);
    this.camera.lookAt(this.cameraTarget);
    if (fov !== undefined && fov !== this.camera.fov) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.stale = true;
  }

  // ----- Clock ------------------------------------------------------------

  pause(): void {
    this.paused = true;
    // Keep drawing for a moment, so that effects that build up over frames settle on the still view.
    this.stale = true;
  }

  resume(): void {
    this.paused = false;
    this.scripted = false;
    this.lastFrameAt = null;
    this.governor?.restart(performance.now());
  }

  /** The world's clock now (s): the time the world's update is given, running or frozen (`t=`). */
  get worldClock(): number {
    return this.fixedTime ?? this.worldTime;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** Freezes the world clock at `seconds`, or lets it run again with null. */
  setTime(seconds: number | null): void {
    this.fixedTime = seconds;
    if (seconds !== null) this.worldTime = seconds;
    this.stale = true;
  }

  /** Advances the simulation by exactly this much time in fixed steps, paused or not. */
  step(seconds: number): void {
    this.clock.run(seconds, (dt) => this.pilot?.step(dt));
    this.pilot?.frame(1, seconds);
    if (this.fixedTime === null) this.worldTime += seconds;
    this.stale = true;
  }

  // ----- Frames -----------------------------------------------------------

  private frame(now: number): void {
    if (this.disposed) return;
    const profiler = this.profiler;
    const frameStart = profiler ? performance.now() : 0;
    const frameSeconds = this.lastFrameAt === null ? 0 : Math.max(0, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;
    // Only the time a drawn frame took says anything about the frame rate.
    if (this.drewLastFrame && frameSeconds > 0) {
      this.stats.record(frameSeconds);
      this.frameCost = frameSeconds * 1000;
    }

    // Back from a hidden tab the first frame can be a minute long. Nothing that animates should try to catch up on
    // all of it at once, so the vehicle's moving parts and the world's animation see at most a tenth of a second.
    const animateSeconds = Math.min(frameSeconds, 0.1);
    let worldDt = 0;
    if (!this.paused) {
      const blend = profiler
        ? profiler.time("flight", () => this.clock.advance(frameSeconds, (dt) => this.pilot?.step(dt)))
        : this.clock.advance(frameSeconds, (dt) => this.pilot?.step(dt));
      if (profiler) profiler.time("vehicle", () => this.pilot?.frame(blend, animateSeconds));
      else this.pilot?.frame(blend, animateSeconds);
      if (this.fixedTime === null) {
        worldDt = animateSeconds;
        this.worldTime += worldDt;
      }
    } else if (this.pilot?.whilePaused?.(animateSeconds)) {
      this.stale = true;
    }
    this.drewLastFrame = this.shouldDraw(now);
    if (this.drewLastFrame) {
      if (profiler) {
        profiler.time("world", () => this.world.update(worldDt, this.fixedTime ?? this.worldTime));
        profiler.time("render", () => this.draw());
      } else {
        this.world.update(worldDt, this.fixedTime ?? this.worldTime);
        this.draw();
      }
      this.lastDrawAt = now;
    }
    // Fewer pixels when the computer falls behind, more when it has time to spare (sim/core/resolution.ts).
    if (!this.paused && !this.holding && this.drewLastFrame && this.governor?.update(frameSeconds, now)) this.resize();

    if (profiler && this.drewLastFrame) {
      profiler.add("frame", performance.now() - frameStart);
      profiler.endFrame(frameSeconds);
    }

    if (this.overlay && now - this.lastOverlayAt > 250) {
      this.lastOverlayAt = now;
      this.overlay.set(this.overlayLines());
    }
    this.markReady();
  }

  /** A running simulation draws every frame. A paused one draws while something has just changed, and now and then after that, and when a picture of it is asked for. */
  private shouldDraw(now: number): boolean {
    if (this.idling) return false;
    if (!this.paused || this.holding || this.captures.length > 0) return true;
    if (this.stale) {
      this.stale = false;
      this.settleUntil = now + SETTLE_TIME;
    }
    if (now <= this.settleUntil) return true;
    if (this.scripted) return false;
    return now - this.lastDrawAt >= Math.max(REFRESH_TIME, REFRESH_SHARE * this.frameCost);
  }

  private draw(): void {
    if (this.pipeline) this.pipeline.render();
    else this.renderer.render(this.scene, this.camera);
    this.drawCalls = this.renderer.info.render.drawCalls;
    this.triangles = this.renderer.info.render.triangles;
    if (this.captures.length > 0) this.takeCaptures();
  }

  /**
   * A picture of the view as the next frame draws it, as an image file (a JPEG unless asked otherwise), for the
   * page's captures as Roblox takes them: what the page draws over the canvas, its buttons, bubbles and prompts, is
   * not in it. That frame is drawn whether the simulation is running or paused. Null if the browser could not make
   * the file, or the simulator is gone before the frame is drawn.
   */
  capture(type = "image/jpeg", quality = 0.92): Promise<Blob | null> {
    if (this.disposed) return Promise.resolve(null);
    return new Promise((done) => this.captures.push({ type, quality, done }));
  }

  /**
   * Reads the canvas for the pictures asked for, straight after a frame is drawn and in the same task: a WebGPU
   * canvas, and a WebGL one that does not keep its drawing buffer, is cleared once the browser has shown the frame.
   * The browser copies the picture here and makes the file from the copy later.
   */
  private takeCaptures(): void {
    for (const { type, quality, done } of this.captures.splice(0)) {
      try {
        this.canvas.toBlob(done, type, quality);
      } catch {
        done(null);
      }
    }
  }

  /**
   * Draws one frame with the current state and waits until the browser has
   * shown it. Whoever calls this decides when the view is drawn: until the
   * simulation is resumed, a paused view is then drawn only when asked, or
   * when something changes.
   */
  async renderOnce(): Promise<void> {
    if (this.disposed) return;
    this.world.update(0, this.fixedTime ?? this.worldTime);
    this.draw();
    this.scripted = true;
    this.stale = false;
    this.settleUntil = 0;
    this.lastDrawAt = performance.now();
    await nextFrame();
    await nextFrame();
  }

  private resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, Math.floor(this.host.clientWidth));
    const height = Math.max(1, Math.floor(this.host.clientHeight));
    const fullRatio = this.fullPixelRatio();
    this.governor?.setFullRatio(fullRatio);
    this.renderer.setPixelRatio(this.studyRatio ?? fullRatio * (this.governor?.scale ?? 1));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    // Changing the size clears the canvas.
    this.stale = true;
  }

  /** The most screen pixels per CSS pixel drawn, before the governor takes any away. */
  private fullPixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, this.params.pixelRatio ?? pixelRatioCap[this.quality]);
  }

  /**
   * Gives the frame study (?perf=study) views to measure besides the world's bookmarks: where a visitor on foot
   * stands and looks (sim/walk/views.ts). The study begins a moment after the simulator has started, so whoever
   * started it offers them straight away.
   */
  offerStudyViews(views: readonly StudyView[]): void {
    this.studyViews.push(...views);
  }

  /** Puts the camera at one of the study's own views, or at the bookmark of that name, and pauses the simulation there. */
  private gotoStudyView(name: string): void {
    const view = this.studyViews.find((candidate) => candidate.name === name);
    if (!view) {
      this.gotoBookmark(name);
      return;
    }
    this.paused = true;
    const { position, target, fov, near } = view.pose(this.camera.aspect);
    this.setNear(near ?? this.worldNear);
    this.setCamera(position, target, fov);
  }

  /** With ?perf=study: measures where the frame time goes, part by part, and shows the results. */
  private async runStudy(): Promise<void> {
    const profiler = this.profiler;
    if (!profiler || this.disposed) return;
    await runPerfStudy({
      scene: this.scene,
      host: this.host,
      views: () => this.world.bookmarks.map((bookmark) => bookmark.name),
      standing: () => this.studyViews.map((view) => view.name),
      asked: () => this.params.studyViews,
      goto: (view) => this.gotoStudyView(view),
      spawn: () => this.world.spawn,
      place: (position, target, fov) => {
        this.setNear(this.worldNear);
        this.setCamera(position, target, fov);
      },
      run: (on) => (on ? this.resume() : this.pause()),
      hold: (on) => {
        this.holding = on;
        this.governor?.restart(performance.now());
      },
      idle: (on) => {
        this.idling = on;
      },
      multisampled: () => this.renderer.samples > 0,
      setPixelRatio: (ratio) => {
        this.studyRatio = ratio;
        this.resize();
      },
      pixelRatio: () => this.fullPixelRatio(),
      report: () => profiler.report(),
      resetReport: () => profiler.reset(),
      describe: () => {
        const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
        return `${this.backend}, ${this.gpu}, ${this.quality}, ${size.x}x${size.y}`;
      },
      disposed: () => this.disposed,
    });
  }

  // ----- Read-outs --------------------------------------------------------

  info(): SimInfo {
    const size = this.renderer.getSize(new THREE.Vector2());
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const position = this.camera.position;
    return {
      world: this.world.id,
      seed: this.params.seed,
      backend: this.backend,
      gpu: this.gpu,
      quality: this.quality,
      width: size.x,
      height: size.y,
      pixelRatio: this.renderer.getPixelRatio(),
      time: this.fixedTime ?? this.worldTime,
      timeFrozen: this.fixedTime !== null,
      paused: this.paused,
      drawCalls: this.drawCalls,
      triangles: Math.round(this.triangles),
      frame: this.stats.summary(),
      camera: {
        position: [position.x, position.y, position.z],
        target: [position.x + forward.x * 100, position.y + forward.y * 100, position.z + forward.z * 100],
        fov: this.camera.fov,
      },
      worldInfo: this.world.debugInfo?.() ?? {},
      pilotInfo: this.pilot?.debugInfo?.() ?? {},
    };
  }

  private overlayLines(): string[] {
    const frame = this.stats.summary();
    const size = this.renderer.getSize(new THREE.Vector2());
    const ratio = this.renderer.getPixelRatio();
    // How many pixels are drawn, against the screen's own: the governor's share shows when it is drawing fewer to keep up.
    const screen = window.devicePixelRatio || 1;
    const refresh = this.screenRefresh > 0 ? ` at ${Math.round(1 / this.screenRefresh)} Hz` : "";
    const scale = this.governor?.scale ?? 1;
    const lowered = scale < 0.999 ? `, lowered to ${Math.round(scale * 100)}% to keep up` : "";
    return [
      `${frame.fps.toFixed(0)} fps   ${frame.averageMs.toFixed(1)} ms avg   ${frame.p95Ms.toFixed(1)} ms p95${this.paused ? "   (paused)" : ""}`,
      `${this.drawCalls} draws   ${(this.triangles / 1000).toFixed(0)}k triangles`,
      `${this.backend}   ${this.gpu}`,
      `${this.world.id}   seed ${this.params.seed}   ${this.quality}   ${Math.round(size.x * ratio)}x${Math.round(size.y * ratio)}`,
      `pixel ratio ${ratio.toFixed(2)} (screen ${screen.toFixed(2)}${refresh}${lowered})`,
      ...(this.pilot?.describe?.() ?? []),
      ...(this.profiler?.lines() ?? []),
    ];
  }

  /** With ?perf=1: where the frames' time went since `perfReset`. */
  perfReport(): PerfReport | null {
    return this.profiler?.report() ?? null;
  }

  perfReset(): void {
    this.profiler?.reset();
  }

  /**
   * With ?perf=1: hides (or shows again) every object whose name contains `pattern`, or only stops (or starts)
   * them casting shadows, to measure what they cost. Returns the names of the objects changed.
   */
  perfSet(pattern: string, change: { visible?: boolean; castShadow?: boolean }): string[] | null {
    if (!this.profiler) return null;
    const changed: string[] = [];
    this.scene.traverse((object) => {
      if (!object.name.includes(pattern)) return;
      // Hidden by moving onto a layer no camera draws (see HIDDEN_LAYER), with each mesh's layers kept to put back.
      if (change.visible === false) {
        object.traverse((part) => {
          if (this.perfHidden.has(part)) return;
          this.perfHidden.set(part, part.layers.mask);
          part.layers.set(HIDDEN_LAYER);
        });
      } else if (change.visible === true) {
        object.traverse((part) => {
          const mask = this.perfHidden.get(part);
          if (mask === undefined) return;
          part.layers.mask = mask;
          this.perfHidden.delete(part);
        });
      }
      if (change.castShadow !== undefined) object.castShadow = change.castShadow;
      changed.push(object.name);
    });
    this.stale = true;
    return changed;
  }

  /** With ?perf=1: the draw calls and triangles of the next frame, by pass and object. */
  perfDraws(): Promise<DrawCount[]> | null {
    if (!this.profiler) return null;
    this.stale = true;
    return this.profiler.countDraws();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.markReady();
    for (const { done } of this.captures.splice(0)) done(null);
    this.resizeObserver.disconnect();
    void this.renderer.setAnimationLoop(null);
    this.uninstallDebug?.();
    this.overlay?.dispose();
    this.pilot?.dispose();
    this.pilot = null;
    this.pipeline?.dispose?.();
    this.world.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
