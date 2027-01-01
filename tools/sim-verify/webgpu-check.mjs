#!/usr/bin/env node
// WebGPU check for the flight simulator, for machines without a GPU.
//
// Chrome on a Mac runs the simulator on WebGPU, but a headless browser in the
// cloud has no GPU. Chromium can still run WebGPU in software (SwiftShader),
// with one catch: presenting to a canvas there drops the WebGPU instance, and
// every frame after that comes out black. So this check hands the renderer an
// offscreen texture in place of the canvas's own, reads frames back from it,
// and saves them as pictures.
//
// Where the world has a walk to the plane it first walks a few steps and saves
// a frame of the walker, then boards. It flies each vehicle for a few seconds,
// saves a frame of each, records every WGSL shader the page creates, then
// compiles each shader again on a fresh device and reports any error or
// warning, with the line it points at.
// Software drawing is slow: a heavy world takes minutes at high quality, so
// start with --quality low.
//
//   npm run build && npx next start               (in one terminal)
//   node tools/sim-verify/webgpu-check.mjs --world zhangjiajie --quality low
//
// Options
//   --url <address>       Where the site is running        (http://localhost:3000)
//   --world <id>          World to load                    (the page's default)
//   --quality <tier>      low, medium, high or ultra       (the page's default)
//   --size <WxH>          Window size                      (640x360)
//   --vehicles <a,b>      Vehicles to fly, in turn         (plane,carpet,dragon)
//   --wait <seconds>      How long to fly each one         (8)
//   --out <folder>        Where to write the frames        (.sim-verify/webgpu)
//   --timeout <seconds>   How long to wait for the world to load (300)
//
// Exit code 0 when every shader compiled cleanly, every frame has a picture and
// the page reported no error, 1 when something went wrong, 2 when the check
// could not run at all (no WebGPU in this browser, or the site is not up).

import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    world: { type: "string" },
    quality: { type: "string" },
    size: { type: "string", default: "640x360" },
    vehicles: { type: "string", default: "plane,carpet,dragon" },
    wait: { type: "string", default: "8" },
    out: { type: "string", default: ".sim-verify/webgpu" },
    timeout: { type: "string", default: "300" },
  },
});

function fail(message) {
  console.error(message);
  process.exit(2);
}

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
  fail("Playwright is not installed. Install it with: npm install --no-save playwright");
}

const [width, height] = options.size.split("x").map(Number);
if (!Number.isInteger(width) || !Number.isInteger(height)) fail(`--size must look like 640x360, not "${options.size}".`);
const timeout = (Number(options.timeout) || 300) * 1000;
const wait = (Number(options.wait) || 8) * 1000;
const vehicles = options.vehicles.split(",").filter(Boolean);
const outDir = path.resolve(options.out);

// Software WebGPU through SwiftShader's Vulkan, with no window surface to present to.
const args = [
  "--enable-unsafe-webgpu",
  "--enable-features=Vulkan",
  "--use-vulkan=swiftshader",
  "--use-webgpu-adapter=swiftshader",
  "--disable-vulkan-surface",
  "--ignore-gpu-blocklist",
];

/**
 * Runs in the page before anything else. Records every shader module, and
 * swaps the canvas for an offscreen texture of the same size and format, which
 * __readFrame copies back into a PNG data URL.
 */
function installOffscreenCanvas() {
  window.__wgsl = [];
  const createShaderModule = GPUDevice.prototype.createShaderModule;
  GPUDevice.prototype.createShaderModule = function (descriptor) {
    window.__wgsl.push({ label: descriptor.label ?? "", code: descriptor.code });
    return createShaderModule.call(this, descriptor);
  };
  const configs = new WeakMap();
  let device = null;
  GPUCanvasContext.prototype.configure = function (config) {
    configs.set(this, { ...config, texture: configs.get(this)?.texture ?? null });
    device = config.device;
  };
  // Nothing is presented, so nothing holds the page back while the software renderer falls behind: frames would
  // pile up in the queue without end. Hold each animation frame until the work already sent has finished.
  const requestFrame = window.requestAnimationFrame.bind(window);
  const cancelFrame = window.cancelAnimationFrame.bind(window);
  const pending = new Map();
  let nextId = 1;
  window.requestAnimationFrame = (callback) => {
    if (!device) return requestFrame(callback);
    const id = -nextId++;
    pending.set(id, null);
    device.queue.onSubmittedWorkDone().then(() => {
      if (pending.has(id)) pending.set(id, requestFrame((time) => {
        pending.delete(id);
        callback(time);
      }));
    });
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (id >= 0) return cancelFrame(id);
    const real = pending.get(id);
    pending.delete(id);
    if (real !== null && real !== undefined) cancelFrame(real);
  };
  GPUCanvasContext.prototype.unconfigure = function () {
    configs.delete(this);
  };
  GPUCanvasContext.prototype.getConfiguration = function () {
    return configs.get(this) ?? null;
  };
  // Counts the frames drawn, so a frame is read only once the page has drawn a few with the vehicle just chosen.
  window.__framesDrawn = 0;
  GPUCanvasContext.prototype.getCurrentTexture = function () {
    window.__framesDrawn++;
    const config = configs.get(this);
    const w = Math.max(1, this.canvas.width);
    const h = Math.max(1, this.canvas.height);
    if (!config.texture || config.texture.width !== w || config.texture.height !== h) {
      config.texture?.destroy();
      config.texture = config.device.createTexture({
        size: [w, h],
        format: config.format,
        usage: (config.usage ?? 0) | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING,
      });
    }
    return config.texture;
  };
  window.__readFrame = async () => {
    const context = document.querySelector("canvas")?.getContext("webgpu");
    const config = context && configs.get(context);
    if (!config?.texture) return null;
    const { device, texture } = config;
    const w = texture.width;
    const h = texture.height;
    const bytesPerRow = Math.ceil((w * 4) / 256) * 256;
    const buffer = device.createBuffer({ size: bytesPerRow * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [w, h]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const source = new Uint8Array(buffer.getMappedRange());
    const pixels = new Uint8ClampedArray(w * h * 4);
    const bgra = config.format.startsWith("bgra");
    let sum = 0;
    let sumSquares = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const from = y * bytesPerRow + x * 4;
        const to = (y * w + x) * 4;
        pixels[to] = source[from + (bgra ? 2 : 0)];
        pixels[to + 1] = source[from + 1];
        pixels[to + 2] = source[from + (bgra ? 0 : 2)];
        pixels[to + 3] = 255;
        const grey = (pixels[to] + pixels[to + 1] + pixels[to + 2]) / 3;
        sum += grey;
        sumSquares += grey * grey;
      }
    }
    buffer.unmap();
    const count = w * h;
    const spread = Math.sqrt(Math.max(0, sumSquares / count - (sum / count) ** 2));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").putImageData(new ImageData(pixels, w, h), 0, 0);
    return { url: canvas.toDataURL("image/png"), spread };
  };
}

const problems = [];
const browser = await chromium.launch({ headless: true, args: ["--mute-audio", ...args] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  const seen = new Map();
  page.on("console", (message) => {
    const text = message.text();
    // The page's font is fetched by a build step that may not have run here.
    if (message.type() !== "error" || /GingerInk|status of 404/.test(text)) return;
    seen.set(text.slice(0, 600), (seen.get(text.slice(0, 600)) ?? 0) + 1);
  });
  page.on("pageerror", (error) => seen.set(`page error: ${String(error).slice(0, 600)}`, 1));
  await page.addInitScript(installOffscreenCanvas);

  // On foot first, where the world has a walk to the plane, so the walker's shaders are checked too.
  const query = new URLSearchParams({ debug: "1", walk: "1" });
  if (options.world) query.set("world", options.world);
  if (options.quality) query.set("q", options.quality);
  try {
    await page.goto(`${options.url}/fly?${query}`, { waitUntil: "load", timeout });
  } catch (error) {
    fail(`Could not open ${options.url}/fly: ${error.message}. Is the site running?`);
  }
  const hasWebGpu = await page.evaluate(async () => Boolean(navigator.gpu && (await navigator.gpu.requestAdapter())));
  if (!hasWebGpu) fail("This browser offers no WebGPU adapter, so the check cannot run.");
  await page.waitForFunction(() => window.__sim?.flight, null, { timeout });
  await page.evaluate(() => window.__sim.ready);
  const info = await page.evaluate(() => window.__sim.info());
  console.log(`${info.world} on ${info.backend} (${info.gpu}), ${info.quality}, ${info.width}x${info.height}`);
  if (info.backend !== "webgpu") problems.push(`the page fell back to ${info.backend}`);
  await page.click("[data-sim-begin]", { timeout });

  await mkdir(outDir, { recursive: true });
  // Reads a frame back once the page has drawn a few more, and saves it.
  const capture = async (name, what) => {
    const drawnBefore = await page.evaluate(() => window.__framesDrawn);
    await page.waitForTimeout(wait);
    // A software renderer can take longer than the wait to draw the first frames with something it has just built.
    try {
      await page.waitForFunction((before) => window.__framesDrawn >= before + 3, drawnBefore, { timeout });
    } catch {
      problems.push(`the page drew fewer than 3 frames with ${what} in ${timeout / 1000} s`);
    }
    const frame = await page.evaluate(() => window.__readFrame());
    if (!frame) {
      problems.push(`no frame could be read back with ${what}`);
      return;
    }
    const file = path.join(outDir, `${info.world}-${name}.png`);
    await writeFile(file, Buffer.from(frame.url.split(",")[1], "base64"));
    // A frame with almost no variation is blank: all black, or all one colour.
    if (frame.spread < 2) problems.push(`the frame with ${what} is blank (${file})`);
    console.log(`${name}: frame saved to ${path.relative(process.cwd(), file)}`);
  };

  if (await page.evaluate(() => Boolean(window.__sim.walk))) {
    // A few steps forward on foot, then aboard: the vehicles below fly from the gate.
    try {
      await page.evaluate(() => window.__sim.walk.setInput({ forward: 1 }));
      await capture("walk", "the walker");
      const state = await page.evaluate(() => window.__sim.walk.state());
      const broken = Object.entries(state).filter(([, value]) => typeof value === "number" && !Number.isFinite(value));
      if (broken.length) problems.push(`the walker's state is not finite: ${broken.map(([key]) => key).join(", ")}`);
      if (state.stage !== "walking") problems.push(`the visit should still be on foot, but its stage is "${state.stage}"`);
      await page.evaluate(() => {
        window.__sim.walk.setInput(null);
        window.__sim.walk.board();
      });
      const stage = await page.evaluate(() => window.__sim.walk.state().stage);
      if (stage !== "flying") problems.push(`boarding left the visit at the stage "${stage}"`);
    } catch (error) {
      problems.push(`walking to the plane threw: ${String(error).split("\n")[0]}`);
    }
  }

  for (const vehicle of vehicles) {
    try {
      await page.evaluate((id) => window.__sim.flight.setVehicle(id), vehicle);
    } catch (error) {
      problems.push(`switching to the ${vehicle} threw: ${String(error).split("\n")[0]}`);
      continue;
    }
    await capture(vehicle, `the ${vehicle}`);
    const state = await page.evaluate(() => window.__sim.flight.state());
    const broken = Object.entries(state).filter(([, value]) => typeof value === "number" && !Number.isFinite(value));
    if (broken.length) problems.push(`the ${vehicle}'s flight state is not finite: ${broken.map(([key]) => key).join(", ")}`);
  }

  const modules = await page.evaluate(() => window.__wgsl);
  const unique = [...new Map(modules.map((module) => [module.code, module])).values()];
  for (const [text, count] of seen) problems.push(`${count > 1 ? `${count}× ` : ""}${text}`);

  // Compile every shader again on a device of its own, away from the page's state.
  const checker = await browser.newPage();
  await checker.goto(`${options.url}/robots.txt`).catch(() => {});
  const compiled = await checker.evaluate(async (list) => {
    const device = await (await navigator.gpu.requestAdapter()).requestDevice();
    const reports = [];
    for (const { label, code } of list) {
      const info = await device.createShaderModule({ code }).getCompilationInfo();
      for (const message of info.messages) {
        if (message.type === "info") continue;
        const line = (code.split("\n")[message.lineNum - 1] ?? "").trim().slice(0, 160);
        reports.push(`${message.type} in shader ${label || "(unlabelled)"} line ${message.lineNum}: ${message.message}\n    ${line}`);
      }
    }
    return reports;
  }, unique);
  problems.push(...compiled);
  console.log(`${unique.length} different shaders, ${compiled.length ? `${compiled.length} compile problems` : "all compiled cleanly"}`);
} finally {
  await browser.close();
}

if (problems.length) {
  console.log(`\n${problems.length} problem${problems.length === 1 ? "" : "s"}:`);
  for (const problem of problems) console.log(`- ${problem}`);
  process.exit(1);
}
console.log("No problems.");
