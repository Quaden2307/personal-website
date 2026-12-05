import * as THREE from "three/webgpu";
import { worlds } from "../worlds";
import { installDebugHandle } from "./debug";
import { FixedClock } from "./loop";
import { createOverlay, type Overlay } from "./overlay";
import { createRng } from "./rng";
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
  private worldTime: number;
  private fixedTime: number | null;
  private paused = false;
  private disposed = false;
  private drawCalls = 0;
  private triangles = 0;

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
    this.ready = new Promise((resolve) => (this.markReady = resolve));
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.host);
    this.overlay = this.ctx.debug ? createOverlay(this.host) : null;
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
        antialias: quality === "high" || quality === "ultra",
        forceWebGL: params.forceWebGL,
        powerPreference: "high-performance",
      });
      await renderer.init();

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
      started.pipeline = world.createPipeline?.(ctx) ?? null;
      started.placeCameraAtStart();
      ctx.reportProgress(1, "Ready");
      await renderer.setAnimationLoop((now: number) => started.frame(now));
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
    this.setCamera(bookmark.position, bookmark.target, bookmark.fov);
  }

  setCamera(position: Vec3Tuple, target: Vec3Tuple, fov?: number): void {
    this.camera.position.set(position[0], position[1], position[2]);
    this.cameraTarget.set(target[0], target[1], target[2]);
    this.camera.lookAt(this.cameraTarget);
    if (fov !== undefined && fov !== this.camera.fov) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  // ----- Clock ------------------------------------------------------------

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.lastFrameAt = null;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** Freezes the world clock at `seconds`, or lets it run again with null. */
  setTime(seconds: number | null): void {
    this.fixedTime = seconds;
    if (seconds !== null) this.worldTime = seconds;
  }

  /** Advances the simulation by exactly this much time in fixed steps, paused or not. */
  step(seconds: number): void {
    this.clock.run(seconds, (dt) => this.pilot?.step(dt));
    this.pilot?.frame(1, seconds);
    if (this.fixedTime === null) this.worldTime += seconds;
  }

  // ----- Frames -----------------------------------------------------------

  private frame(now: number): void {
    if (this.disposed) return;
    const frameSeconds = this.lastFrameAt === null ? 0 : Math.max(0, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;
    this.stats.record(frameSeconds);

    let worldDt = 0;
    if (!this.paused) {
      const blend = this.clock.advance(frameSeconds, (dt) => this.pilot?.step(dt));
      this.pilot?.frame(blend, frameSeconds);
      if (this.fixedTime === null) {
        worldDt = Math.min(frameSeconds, 0.1);
        this.worldTime += worldDt;
      }
    }
    this.world.update(worldDt, this.fixedTime ?? this.worldTime);
    this.draw();

    if (this.overlay && now - this.lastOverlayAt > 250) {
      this.lastOverlayAt = now;
      this.overlay.set(this.overlayLines());
    }
    this.markReady();
  }

  private draw(): void {
    if (this.pipeline) this.pipeline.render();
    else this.renderer.render(this.scene, this.camera);
    this.drawCalls = this.renderer.info.render.drawCalls;
    this.triangles = this.renderer.info.render.triangles;
  }

  /** Draws one frame with the current state and waits until the browser has shown it. */
  async renderOnce(): Promise<void> {
    if (this.disposed) return;
    this.world.update(0, this.fixedTime ?? this.worldTime);
    this.draw();
    await nextFrame();
    await nextFrame();
  }

  private resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, Math.floor(this.host.clientWidth));
    const height = Math.max(1, Math.floor(this.host.clientHeight));
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pixelRatioCap[this.quality]));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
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
    return [
      `${frame.fps.toFixed(0)} fps   ${frame.averageMs.toFixed(1)} ms avg   ${frame.p95Ms.toFixed(1)} ms p95`,
      `${this.drawCalls} draws   ${(this.triangles / 1000).toFixed(0)}k triangles`,
      `${this.backend}   ${this.gpu}`,
      `${this.world.id}   seed ${this.params.seed}   ${this.quality}   ${Math.round(size.x * ratio)}x${Math.round(size.y * ratio)}`,
      ...(this.pilot?.describe?.() ?? []),
    ];
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.markReady();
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
